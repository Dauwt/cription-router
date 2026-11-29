// Package usagehistory keeps per-account request and token counts in hourly buckets for the
// Cription Router UI's Activity page. Buckets are stored in the router's key-value store
// (bbolt by default) so history survives restarts, and expire on their own after 92 days.
package usagehistory

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"sort"
	"strconv"
	"strings"
	"sync"
	"sync/atomic"
	"time"

	"github.com/router-for-me/CLIProxyAPI/v8/internal/kvstore"
	"github.com/router-for-me/CLIProxyAPI/v8/sdk/cliproxy/usage"
	log "github.com/sirupsen/logrus"
)

const (
	keyPrefix     = "cription:usage:v1:"
	indexKey      = keyPrefix + "accounts"
	accountingKey = keyPrefix + "accounting-since"
	bucketVersion = 2
	retention     = 92 * 24 * time.Hour
	flushInterval = 30 * time.Second
	mgetChunk     = 512
)

// Counts is one bucket's totals. Input includes cache reads and writes, and
// Output includes reasoning. Total also includes any unclassified tokens.
// Short JSON keys keep thousands of stored buckets small.
type Counts struct {
	Requests     int64 `json:"r"`
	Failed       int64 `json:"f"`
	Input        int64 `json:"i"`
	Output       int64 `json:"o"`
	Cached       int64 `json:"c"`
	CacheWrite   int64 `json:"w"`
	Total        int64 `json:"t"`
	Unclassified int64 `json:"u"`
	// Partial counts requests whose token accounting is incomplete, including legacy history.
	Partial int64 `json:"p"`
}

func (c *Counts) add(o Counts) {
	c.Requests += o.Requests
	c.Failed += o.Failed
	c.Input += o.Input
	c.Output += o.Output
	c.Cached += o.Cached
	c.CacheWrite += o.CacheWrite
	c.Total += o.Total
	c.Unclassified += o.Unclassified
	c.Partial += o.Partial
}

// Keep the existing keys so upgrades retain history. Version the stored value instead.
type storedCounts struct {
	Version int `json:"version"`
	Counts
}

func decodeCounts(raw []byte) (Counts, error) {
	var stored storedCounts
	if err := json.Unmarshal(raw, &stored); err != nil {
		return Counts{}, err
	}
	switch stored.Version {
	case bucketVersion:
		return stored.Counts, nil
	case 0:
		// Old cache counts can overlap input, or refer to cache creation instead
		// of reads. max is a safe lower bound for both independent and subset
		// protocols; adding cache would double-count Codex input.
		c := stored.Counts
		c.Input = max(c.Input, c.Cached)
		c.Total = c.Input + c.Output
		c.Partial = c.Requests
		return c, nil
	default:
		return Counts{}, fmt.Errorf("unsupported usage history version %d", stored.Version)
	}
}

// store is the slice of the KV contract the recorder needs.
type store interface {
	KVMGet(ctx context.Context, keys ...string) ([][]byte, []bool, error)
	KVSet(ctx context.Context, key string, value []byte, opts kvstore.KVSetOptions) (bool, error)
	KVGet(ctx context.Context, key string) ([]byte, bool, error)
}

type bucketKey struct {
	hour   int64 // unix seconds, start of the UTC hour
	authID string
}

// Recorder receives usage records and keeps hourly totals per account.
type Recorder struct {
	mu      sync.Mutex
	pending map[bucketKey]Counts
	known   map[string]struct{}

	flushMu    sync.Mutex
	indexDirty bool // guarded by flushMu; retained after failed index writes
	store      func() (store, bool)
	memory     *memoryStore
	now        func() time.Time
	startedAt  time.Time
	startOnce  sync.Once
	stopOnce   sync.Once
	stop       chan struct{}
	done       chan struct{}
}

// New builds a recorder. When storeFn reports no store, history is kept in memory only.
func New(storeFn func() (store, bool)) *Recorder {
	return &Recorder{
		pending:   map[bucketKey]Counts{},
		known:     map[string]struct{}{},
		store:     storeFn,
		memory:    newMemoryStore(),
		now:       time.Now,
		startedAt: time.Now(),
		stop:      make(chan struct{}),
		done:      make(chan struct{}),
	}
}

var (
	defaultOnce sync.Once
	defaultRec  atomic.Pointer[Recorder]
)

// Default returns the process-wide recorder, registering it as a usage plugin and starting
// its periodic flush on first use.
func Default() *Recorder {
	defaultOnce.Do(func() {
		recorder := New(func() (store, bool) {
			client, ok, err := kvstore.CurrentKVClient()
			if err != nil || !ok || client == nil {
				return nil, false
			}
			return client, true
		})
		usage.RegisterPlugin(recorder)
		recorder.Start()
		defaultRec.Store(recorder)
	})
	return defaultRec.Load()
}

// Start begins periodic persistence. Calling it repeatedly is safe.
func (r *Recorder) Start() {
	r.startOnce.Do(func() {
		go func() {
			defer close(r.done)
			ticker := time.NewTicker(flushInterval)
			defer ticker.Stop()
			for {
				select {
				case <-r.stop:
					return
				case <-ticker.C:
					if err := r.Flush(context.Background()); err != nil {
						log.WithError(err).Warn("usage history flush failed")
					}
				}
			}
		}()
	})
}

// Shutdown stops periodic persistence and writes the final batch. Drain the usage
// dispatcher before calling this, and keep the KV store open until it returns.
func (r *Recorder) Shutdown(ctx context.Context) error {
	r.Start()
	r.stopOnce.Do(func() { close(r.stop) })
	select {
	case <-r.done:
		return r.Flush(ctx)
	case <-ctx.Done():
		return ctx.Err()
	}
}

func ShutdownDefault(ctx context.Context) error {
	// Shutdown must not create workers when the management UI was never started.
	if recorder := defaultRec.Load(); recorder != nil {
		return recorder.Shutdown(ctx)
	}
	return nil
}

// HandleUsage implements usage.Plugin.
func (r *Recorder) HandleUsage(_ context.Context, record usage.Record) {
	authID := strings.TrimSpace(record.AuthID)
	if authID == "" {
		return
	}
	at := record.RequestedAt
	if at.IsZero() {
		at = r.now()
	}
	breakdown := usage.EnsureTokenBreakdownForProvider(record.Detail, record.Provider, record.ExecutorType).TokenBreakdown
	delta := Counts{
		Requests:     1,
		Input:        breakdown.Input.TotalTokens,
		Output:       breakdown.Output.TotalTokens,
		Cached:       breakdown.Input.CacheReadTokens,
		CacheWrite:   breakdown.Input.CacheWriteTokens,
		Total:        breakdown.TotalTokens,
		Unclassified: breakdown.UnclassifiedTokens,
	}
	if breakdown.Quality != usage.TokenAccountingQualityComplete {
		delta.Partial = 1
	}
	if record.Failed {
		delta.Failed = 1
	}
	key := bucketKey{hour: at.UTC().Truncate(time.Hour).Unix(), authID: authID}
	r.mu.Lock()
	c := r.pending[key]
	c.add(delta)
	r.pending[key] = c
	r.mu.Unlock()
}

func bucketStoreKey(hour int64, authID string) string {
	return keyPrefix + strconv.FormatInt(hour, 10) + ":" + authID
}

func (r *Recorder) activeStore() (store, bool) {
	if r.store != nil {
		if s, ok := r.store(); ok {
			return s, true
		}
	}
	return r.memory, false
}

// Persisted reports whether history is written to durable storage.
func (r *Recorder) Persisted() bool {
	_, ok := r.activeStore()
	return ok
}

// Flush merges pending totals into the store.
func (r *Recorder) Flush(ctx context.Context) error {
	r.flushMu.Lock()
	defer r.flushMu.Unlock()

	r.mu.Lock()
	pending := r.pending
	r.pending = map[bucketKey]Counts{}
	r.mu.Unlock()
	s, _ := r.activeStore()
	if _, err := s.KVSet(ctx, accountingKey, []byte(strconv.FormatInt(r.startedAt.Unix(), 10)), kvstore.KVSetOptions{NX: true}); err != nil {
		r.requeue(pending)
		return fmt.Errorf("save usage accounting start: %w", err)
	}
	if err := r.loadIndex(ctx, s); err != nil {
		r.requeue(pending)
		return err
	}
	var flushErrors []error
	for key, delta := range pending {
		storeKey := bucketStoreKey(key.hour, key.authID)
		var current Counts
		if raw, ok, err := s.KVGet(ctx, storeKey); err != nil {
			r.requeue(map[bucketKey]Counts{key: delta})
			flushErrors = append(flushErrors, err)
			continue
		} else if ok {
			current, err = decodeCounts(raw)
			if err != nil {
				r.requeue(map[bucketKey]Counts{key: delta})
				flushErrors = append(flushErrors, err)
				continue
			}
		}
		current.add(delta)
		encoded, _ := json.Marshal(storedCounts{Version: bucketVersion, Counts: current})
		ttl := time.Until(time.Unix(key.hour, 0).Add(retention))
		if ttl <= 0 {
			continue
		}
		if _, err := s.KVSet(ctx, storeKey, encoded, kvstore.KVSetOptions{EX: ttl}); err != nil {
			r.requeue(map[bucketKey]Counts{key: delta})
			flushErrors = append(flushErrors, err)
			continue
		}
		r.mu.Lock()
		if _, seen := r.known[key.authID]; !seen {
			r.known[key.authID] = struct{}{}
			r.indexDirty = true
		}
		r.mu.Unlock()
	}
	// Retry failed index writes even with no pending data, without replaying
	// buckets that were already persisted.
	if r.indexDirty {
		r.mu.Lock()
		ids := make([]string, 0, len(r.known))
		for id := range r.known {
			ids = append(ids, id)
		}
		r.mu.Unlock()
		sort.Strings(ids)
		encoded, _ := json.Marshal(ids)
		if _, err := s.KVSet(ctx, indexKey, encoded, kvstore.KVSetOptions{}); err != nil {
			flushErrors = append(flushErrors, fmt.Errorf("save usage history index: %w", err))
		} else {
			r.indexDirty = false
		}
	}
	return errors.Join(flushErrors...)
}

func (r *Recorder) requeue(items map[bucketKey]Counts) {
	r.mu.Lock()
	defer r.mu.Unlock()
	for key, delta := range items {
		c := r.pending[key]
		c.add(delta)
		r.pending[key] = c
	}
}

func (r *Recorder) loadIndex(ctx context.Context, s store) error {
	raw, ok, err := s.KVGet(ctx, indexKey)
	if err != nil {
		return err
	}
	if !ok {
		return nil
	}
	var ids []string
	if err := json.Unmarshal(raw, &ids); err != nil {
		return fmt.Errorf("read usage history index: %w", err)
	}
	r.mu.Lock()
	for _, id := range ids {
		r.known[id] = struct{}{}
	}
	r.mu.Unlock()
	return nil
}

// Series is one account's totals per bucket in a query.
type Series struct {
	AuthID  string   `json:"auth_id"`
	Buckets []Counts `json:"buckets"`
	Total   Counts   `json:"total"`
}

// Result is a history query: bucket start times (unix seconds) and a series per account.
type Result struct {
	Start           int64    `json:"start"`
	BucketSeconds   int64    `json:"bucket_seconds"`
	Buckets         []int64  `json:"buckets"`
	Accounts        []Series `json:"accounts"`
	Persisted       bool     `json:"persisted"`
	AccountingSince int64    `json:"accounting_since"`
}

// Query returns totals in buckets of `step` covering [from, to), for the given accounts plus
// any account with stored history. Buckets start at `from`; pass a `from` aligned to the
// desired boundary (e.g. local midnight for daily buckets). `step` must be a whole number of hours.
func (r *Recorder) Query(ctx context.Context, from, to time.Time, step time.Duration, accountIDs []string) (Result, error) {
	if step < time.Hour || step%time.Hour != 0 || !to.After(from) {
		return Result{}, fmt.Errorf("invalid range")
	}
	if err := r.Flush(ctx); err != nil {
		return Result{}, err
	}
	s, persisted := r.activeStore()
	if err := r.loadIndex(ctx, s); err != nil {
		return Result{}, err
	}

	ids := map[string]struct{}{}
	for _, id := range accountIDs {
		if id = strings.TrimSpace(id); id != "" {
			ids[id] = struct{}{}
		}
	}
	r.mu.Lock()
	for id := range r.known {
		ids[id] = struct{}{}
	}
	r.mu.Unlock()
	sortedIDs := make([]string, 0, len(ids))
	for id := range ids {
		sortedIDs = append(sortedIDs, id)
	}
	sort.Strings(sortedIDs)

	count := int((to.Sub(from) + step - 1) / step)
	result := Result{Start: from.Unix(), BucketSeconds: int64(step / time.Second), Buckets: make([]int64, count), Accounts: []Series{}, Persisted: persisted}
	if raw, ok, err := s.KVGet(ctx, accountingKey); err != nil {
		return Result{}, err
	} else if ok {
		result.AccountingSince, err = strconv.ParseInt(string(raw), 10, 64)
		if err != nil {
			return Result{}, fmt.Errorf("read usage accounting start: %w", err)
		}
	}
	for i := range result.Buckets {
		result.Buckets[i] = from.Add(time.Duration(i) * step).Unix()
	}

	firstHour := from.UTC().Truncate(time.Hour)
	for _, id := range sortedIDs {
		series := Series{AuthID: id, Buckets: make([]Counts, count)}
		var keys []string
		var hours []time.Time
		for h := firstHour; h.Before(to); h = h.Add(time.Hour) {
			keys = append(keys, bucketStoreKey(h.Unix(), id))
			hours = append(hours, h)
		}
		for start := 0; start < len(keys); start += mgetChunk {
			end := min(start+mgetChunk, len(keys))
			values, found, err := s.KVMGet(ctx, keys[start:end]...)
			if err != nil {
				return Result{}, err
			}
			for i := range values {
				if !found[i] {
					continue
				}
				c, err := decodeCounts(values[i])
				if err != nil {
					return Result{}, err
				}
				h := hours[start+i]
				if h.Before(from) {
					continue
				}
				idx := int(h.Sub(from) / step)
				if idx >= 0 && idx < count {
					series.Buckets[idx].add(c)
					series.Total.add(c)
				}
			}
		}
		result.Accounts = append(result.Accounts, series)
	}
	return result, nil
}

// ---- in-memory fallback -------------------------------------------------------------

type memoryStore struct {
	mu   sync.Mutex
	data map[string][]byte
}

func newMemoryStore() *memoryStore { return &memoryStore{data: map[string][]byte{}} }

func (m *memoryStore) KVGet(_ context.Context, key string) ([]byte, bool, error) {
	m.mu.Lock()
	defer m.mu.Unlock()
	v, ok := m.data[key]
	return v, ok, nil
}

func (m *memoryStore) KVSet(_ context.Context, key string, value []byte, opts kvstore.KVSetOptions) (bool, error) {
	m.mu.Lock()
	defer m.mu.Unlock()
	if _, exists := m.data[key]; (opts.NX && exists) || (opts.XX && !exists) {
		return false, nil
	}
	m.data[key] = append([]byte(nil), value...)
	return true, nil
}

func (m *memoryStore) KVMGet(_ context.Context, keys ...string) ([][]byte, []bool, error) {
	m.mu.Lock()
	defer m.mu.Unlock()
	values := make([][]byte, len(keys))
	found := make([]bool, len(keys))
	for i, k := range keys {
		values[i], found[i] = m.data[k]
	}
	return values, found, nil
}
