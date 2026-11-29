package usagehistory

import (
	"context"
	"encoding/json"
	"path/filepath"
	"strings"
	"testing"
	"time"

	"github.com/router-for-me/CLIProxyAPI/v8/internal/kvstore"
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
		rec.HandleUsage(ctx, usage.Record{AuthID: auth, RequestedAt: at, Failed: failed, Detail: usage.Detail{InputTokens: in, OutputTokens: out, CacheReadTokens: 5}})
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
	if got := a.Buckets[0]; got.Requests != 3 || got.Failed != 1 || got.Input != 151 || got.Output != 21 || got.Cached != 15 {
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
