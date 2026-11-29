package usagehistory

import (
	"context"
	"encoding/json"
	"fmt"
	"path/filepath"
	"strings"
	"testing"
	"time"

	"github.com/router-for-me/CLIProxyAPI/v8/internal/kvstore"
	"github.com/router-for-me/CLIProxyAPI/v8/internal/runtime/executor/helps"
	"github.com/router-for-me/CLIProxyAPI/v8/sdk/cliproxy/usage"
)

func boltRecorder(t *testing.T, path string) (*Recorder, *kvstore.BoltStore) {
	t.Helper()
	db, err := kvstore.OpenBoltStore(path)
	if err != nil {
		t.Fatal(err)
	}
	return New(func() (store, bool) { return db, true }), db
}

func TestHistorySurvivesRestartAndBucketsByHour(t *testing.T) {
	ctx := context.Background()
	path := filepath.Join(t.TempDir(), "kv.db")
	base := time.Now().UTC().Truncate(time.Hour).Add(-3 * time.Hour)

	rec, db := boltRecorder(t, path)
	record := func(auth string, at time.Time, failed bool, in, out int64) {
		rec.HandleUsage(ctx, usage.Record{Provider: strings.SplitN(auth, "-", 2)[0], AuthID: auth, RequestedAt: at, Failed: failed, Detail: usage.Detail{InputTokens: in, OutputTokens: out, CacheReadTokens: 5}})
	}
	record("claude-a.json", base.Add(10*time.Minute), false, 100, 20)
	record("claude-a.json", base.Add(50*time.Minute), true, 50, 0)
	record("claude-a.json", base.Add(2*time.Hour+5*time.Minute), false, 10, 1)
	record("codex-b.json", base.Add(1*time.Hour), false, 7, 3)
	record("", base, false, 1, 1) // no account: ignored
	if err := rec.Flush(ctx); err != nil {
		t.Fatal(err)
	}
	// A second flush with new data must add to, not overwrite, stored buckets.
	record("claude-a.json", base.Add(15*time.Minute), false, 1, 1)
	if err := rec.Flush(ctx); err != nil {
		t.Fatal(err)
	}
	if err := db.Close(); err != nil {
		t.Fatal(err)
	}

	// "Restart": a fresh recorder on the same file, which doesn't know any accounts yet.
	rec2, db2 := boltRecorder(t, path)
	defer db2.Close()
	result, err := rec2.Query(ctx, base, base.Add(4*time.Hour), time.Hour, nil)
	if err != nil {
		t.Fatal(err)
	}
	if !result.Persisted || len(result.Buckets) != 4 || len(result.Accounts) != 2 {
		t.Fatalf("result = %+v", result)
	}
	a := result.Accounts[0]
	if a.AuthID != "claude-a.json" {
		t.Fatalf("accounts not sorted: %s", a.AuthID)
	}
	if got := a.Buckets[0]; got.Requests != 3 || got.Failed != 1 || got.Input != 166 || got.Output != 21 || got.Cached != 15 {
		t.Fatalf("hour 0 = %+v", got)
	}
	if a.Buckets[1].Requests != 0 || a.Buckets[2].Requests != 1 {
		t.Fatalf("buckets = %+v", a.Buckets)
	}
	if a.Total.Requests != 4 || result.Accounts[1].Total.Requests != 1 {
		t.Fatalf("totals = %+v / %+v", a.Total, result.Accounts[1].Total)
	}

	// Wider buckets aggregate several hours.
	wide, err := rec2.Query(ctx, base, base.Add(4*time.Hour), 2*time.Hour, []string{"never-used.json"})
	if err != nil {
		t.Fatal(err)
	}
	if len(wide.Buckets) != 2 || wide.Accounts[0].Buckets[0].Requests != 3 || wide.Accounts[0].Buckets[1].Requests != 1 {
		t.Fatalf("2h buckets = %+v", wide.Accounts[0].Buckets)
	}
	if len(wide.Accounts) != 3 || wide.Accounts[2].AuthID != "never-used.json" || wide.Accounts[2].Total.Requests != 0 {
		t.Fatalf("requested accounts must be included even without history: %+v", wide.Accounts)
	}
}

func TestHistoryFallsBackToMemory(t *testing.T) {
	ctx := context.Background()
	rec := New(func() (store, bool) { return nil, false })
	now := time.Now().UTC().Truncate(time.Hour)
	rec.HandleUsage(ctx, usage.Record{AuthID: "x.json", RequestedAt: now})
	result, err := rec.Query(ctx, now, now.Add(time.Hour), time.Hour, nil)
	if err != nil {
		t.Fatal(err)
	}
	if result.Persisted || result.Accounts[0].Total.Requests != 1 {
		t.Fatalf("memory fallback = %+v", result)
	}
	if _, err := rec.Query(ctx, now, now, time.Hour, nil); err == nil {
		t.Fatal("empty range must be rejected")
	}
}

func TestQueryWithoutAccountsReturnsEmptyList(t *testing.T) {
	r, db := boltRecorder(t, filepath.Join(t.TempDir(), "kv.db"))
	defer db.Close()
	from := time.Date(2026, 1, 1, 0, 0, 0, 0, time.UTC)
	result, err := r.Query(context.Background(), from, from.Add(24*time.Hour), time.Hour, nil)
	if err != nil {
		t.Fatal(err)
	}
	raw, _ := json.Marshal(result)
	if !strings.Contains(string(raw), `"accounts":[]`) {
		t.Fatalf("accounts must encode as [], got %s", raw)
	}
}

func TestCanonicalAccountingAcrossProviders(t *testing.T) {
	tests := []struct {
		name, provider string
		detail         usage.Detail
		want           Counts
	}{
		{"claude cache and thinking", "claude", helps.ParseClaudeUsage([]byte(`{"usage":{"input_tokens":3,"cache_read_input_tokens":100000,"cache_creation_input_tokens":1000,"output_tokens":100,"output_tokens_details":{"thinking_tokens":30}}}`)), Counts{Requests: 1, Input: 101003, Output: 100, Cached: 100000, CacheWrite: 1000, Total: 101103}},
		{"codex cache and thinking subsets", "codex", usage.Detail{InputTokens: 1000, CacheReadTokens: 900, OutputTokens: 100, ReasoningTokens: 30}, Counts{Requests: 1, Input: 1000, Output: 100, Cached: 900, Total: 1100}},
		{"unknown authoritative total", "custom", usage.Detail{TotalTokens: 91}, Counts{Requests: 1, Total: 91, Unclassified: 91, Partial: 1}},
		{"canonical breakdown is authoritative", "custom", usage.Detail{InputTokens: 999, TokenBreakdown: usage.NewIndependentTokenBreakdown(2, 100, 10, 5, 3, 120)}, Counts{Requests: 1, Input: 112, Output: 8, Cached: 100, CacheWrite: 10, Total: 120}},
	}
	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			r := New(nil)
			now := time.Now().UTC().Truncate(time.Hour)
			r.HandleUsage(context.Background(), usage.Record{Provider: tt.provider, AuthID: "account", RequestedAt: now, Detail: tt.detail})
			result, err := r.Query(context.Background(), now, now.Add(time.Hour), time.Hour, nil)
			if err != nil {
				t.Fatal(err)
			}
			if got := result.Accounts[0].Total; got != tt.want {
				t.Fatalf("got %+v, want %+v", got, tt.want)
			}
		})
	}
}

func TestLegacyHistoryMergesWithoutInventingTokens(t *testing.T) {
	ctx := context.Background()
	path := filepath.Join(t.TempDir(), "kv.db")
	r, db := boltRecorder(t, path)
	hour := time.Now().UTC().Truncate(time.Hour)
	// Legacy Claude input excludes cache, whereas legacy Codex input includes it.
	for id, raw := range map[string]string{
		"claude": `{"r":2,"f":1,"i":10,"o":20,"c":1000}`,
		"codex":  `{"r":1,"f":0,"i":200,"o":20,"c":100}`,
	} {
		if _, err := db.KVSet(ctx, bucketStoreKey(hour.Unix(), id), []byte(raw), kvstore.KVSetOptions{}); err != nil {
			t.Fatal(err)
		}
	}
	for _, id := range []string{"claude", "codex"} {
		r.HandleUsage(ctx, usage.Record{AuthID: id, Provider: id, RequestedAt: hour, Detail: usage.Detail{InputTokens: 10, OutputTokens: 5, CacheReadTokens: 3}})
	}
	result, err := r.Query(ctx, hour, hour.Add(time.Hour), time.Hour, nil)
	if err != nil {
		t.Fatal(err)
	}
	if got := result.Accounts[0].Total; got.Total != 1038 || got.Requests != 3 || got.Failed != 1 || got.Partial != 2 {
		t.Fatalf("Claude: %+v", got)
	}
	if got := result.Accounts[1].Total; got.Total != 235 || got.Requests != 2 || got.Partial != 1 {
		t.Fatalf("Codex: %+v", got)
	}
	since := result.AccountingSince
	if since == 0 {
		t.Fatal("missing accounting start")
	}
	if err := db.Close(); err != nil {
		t.Fatal(err)
	}
	r2, db2 := boltRecorder(t, path)
	defer db2.Close()
	after, err := r2.Query(ctx, hour, hour.Add(time.Hour), time.Hour, nil)
	if err != nil {
		t.Fatal(err)
	}
	if after.AccountingSince != since || after.Accounts[0].Total != result.Accounts[0].Total || after.Accounts[1].Total != result.Accounts[1].Total {
		t.Fatalf("restart changed migrated history: %+v", after)
	}
}

type failingStore struct {
	*memoryStore
	failKey string
}

func (s *failingStore) KVSet(ctx context.Context, key string, value []byte, opts kvstore.KVSetOptions) (bool, error) {
	if key == s.failKey {
		s.failKey = ""
		return false, fmt.Errorf("injected write failure")
	}
	return s.memoryStore.KVSet(ctx, key, value, opts)
}

func TestFlushRetriesWithoutDuplicatingPersistedBuckets(t *testing.T) {
	for _, target := range []string{"bucket", "index"} {
		t.Run(target, func(t *testing.T) {
			ctx := context.Background()
			hour := time.Now().UTC().Truncate(time.Hour)
			s := &failingStore{memoryStore: newMemoryStore(), failKey: indexKey}
			if target == "bucket" {
				s.failKey = bucketStoreKey(hour.Unix(), "a")
			}
			r := New(func() (store, bool) { return s, true })
			r.HandleUsage(ctx, usage.Record{AuthID: "a", Provider: "claude", RequestedAt: hour, Detail: usage.Detail{InputTokens: 2, OutputTokens: 3}})
			if err := r.Flush(ctx); err == nil {
				t.Fatal("write failure was hidden")
			}
			result, err := r.Query(ctx, hour, hour.Add(time.Hour), time.Hour, nil)
			if err != nil {
				t.Fatal(err)
			}
			if len(result.Accounts) != 1 || result.Accounts[0].Total.Requests != 1 || result.Accounts[0].Total.Total != 5 {
				t.Fatalf("retry lost or duplicated usage: %+v", result)
			}
		})
	}
}

func TestCorruptOrFutureHistoryIsNotOverwritten(t *testing.T) {
	for _, raw := range []string{`broken`, `{"version":999,"r":1}`} {
		t.Run(raw, func(t *testing.T) {
			ctx := context.Background()
			s := newMemoryStore()
			hour := time.Now().UTC().Truncate(time.Hour)
			key := bucketStoreKey(hour.Unix(), "a")
			_, _ = s.KVSet(ctx, key, []byte(raw), kvstore.KVSetOptions{})
			r := New(func() (store, bool) { return s, true })
			r.HandleUsage(ctx, usage.Record{AuthID: "a", RequestedAt: hour})
			if _, err := r.Query(ctx, hour, hour.Add(time.Hour), time.Hour, []string{"a"}); err == nil {
				t.Fatal("corruption was hidden")
			}
			saved, _, _ := s.KVGet(ctx, key)
			if string(saved) != raw {
				t.Fatal("existing history was overwritten")
			}
		})
	}
}

func TestShutdownPersistsQueuedRecordsBeforeDatabaseCloses(t *testing.T) {
	ctx := context.Background()
	path := filepath.Join(t.TempDir(), "kv.db")
	r, db := boltRecorder(t, path)
	r.Start()
	manager := usage.NewManager(512)
	manager.Register(r)
	hour := time.Now().UTC().Truncate(time.Hour)
	for i := 0; i < 500; i++ {
		manager.Publish(ctx, usage.Record{AuthID: "a", Provider: "claude", RequestedAt: hour, Failed: i%10 == 0, Detail: usage.Detail{InputTokens: 2, OutputTokens: 3, CacheReadTokens: 100}})
	}
	if err := manager.StopAndWait(ctx); err != nil {
		t.Fatal(err)
	}
	if err := r.Shutdown(ctx); err != nil {
		t.Fatal(err)
	}
	if err := r.Shutdown(ctx); err != nil {
		t.Fatal(err)
	}
	if err := db.Close(); err != nil {
		t.Fatal(err)
	}
	r2, db2 := boltRecorder(t, path)
	defer db2.Close()
	result, err := r2.Query(ctx, hour, hour.Add(time.Hour), time.Hour, nil)
	if err != nil {
		t.Fatal(err)
	}
	if got := result.Accounts[0].Total; got.Requests != 500 || got.Failed != 50 || got.Total != 52500 {
		t.Fatalf("shutdown lost or duplicated usage: %+v", got)
	}
}

func TestStreamingSnapshotsAreCountedOnceWithCacheAndThinking(t *testing.T) {
	ctx := context.Background()
	var buffer helps.StreamUsageBuffer
	start := []byte(`data: {"type":"message_start","message":{"usage":{"input_tokens":2,"cache_read_input_tokens":1000,"cache_creation_input_tokens":100,"output_tokens":0}}}`)
	delta := []byte(`data: {"type":"message_delta","usage":{"output_tokens":30,"output_tokens_details":{"thinking_tokens":10}}}`)
	// Repeated cumulative snapshots replace or merge fields; they must not add usage.
	buffer.ObserveClaudeStream(start)
	buffer.ObserveClaudeStream(delta)
	buffer.ObserveClaudeStream(delta)
	detail, ok := buffer.Detail()
	if !ok {
		t.Fatal("no stream usage")
	}
	r := New(nil)
	hour := time.Now().UTC().Truncate(time.Hour)
	// Each retry is a distinct attempt, even if the first attempt was interrupted.
	for _, failed := range []bool{true, false} {
		r.HandleUsage(ctx, usage.Record{AuthID: "a", Provider: "claude", RequestedAt: hour, Failed: failed, Detail: detail})
	}
	result, err := r.Query(ctx, hour, hour.Add(time.Hour), time.Hour, nil)
	if err != nil {
		t.Fatal(err)
	}
	want := Counts{Requests: 2, Failed: 1, Input: 2204, Output: 60, Cached: 2000, CacheWrite: 200, Total: 2264}
	if got := result.Accounts[0].Total; got != want {
		t.Fatalf("got %+v, want %+v", got, want)
	}
}
