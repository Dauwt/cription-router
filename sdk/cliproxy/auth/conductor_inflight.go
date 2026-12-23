package auth

import (
	"context"
	"sync"
	"time"

	"github.com/router-for-me/CLIProxyAPI/v8/sdk/cliproxy/accountactivity"
	cliproxyexecutor "github.com/router-for-me/CLIProxyAPI/v8/sdk/cliproxy/executor"
)

// InFlightSnapshot is an immutable view of standalone in-flight executions.
type InFlightSnapshot struct {
	InFlight           int64
	OldestStartedAt    time.Time
	ByProvider         map[string]int64
	ByCredential       map[string]int64
	RecentByCredential map[string]time.Time
}

// inFlightTracker counts in-flight local executions for standalone instances.
// It stays disabled while Home mode is active because the execution registry
// already tracks Home-dispatched executions for that lifetime.
type inFlightTracker struct {
	recent         accountactivity.Recent
	mu             sync.Mutex
	count          int64
	oldestStarted  time.Time
	byProvider     map[string]int64
	inflightScopes map[*inFlightScope]time.Time
}

func newInFlightTracker() *inFlightTracker {
	return &inFlightTracker{
		byProvider:     make(map[string]int64),
		inflightScopes: make(map[*inFlightScope]time.Time),
	}
}

// inFlightScope represents one tracked execution until its end is called.
type inFlightScope struct {
	tracker      *inFlightTracker
	provider     string
	credentialID string
	done         sync.Once
}

// setProvider updates the provider attribution of an in-flight scope without
// changing the total count or its start time.
func (s *inFlightScope) setProvider(provider string) {
	if s == nil || s.tracker == nil {
		return
	}
	t := s.tracker
	t.mu.Lock()
	defer t.mu.Unlock()
	if _, ok := t.inflightScopes[s]; !ok || s.provider == provider {
		return
	}
	if next := t.byProvider[s.provider] - 1; next > 0 {
		t.byProvider[s.provider] = next
	} else {
		delete(t.byProvider, s.provider)
	}
	s.provider = provider
	t.byProvider[provider]++
}

// setCredential attributes a request to its current account. An empty ID clears
// attribution between attempts, so retry waits do not mark an account as busy.
func (s *inFlightScope) setCredential(id string) {
	if s == nil || s.tracker == nil {
		return
	}
	s.tracker.mu.Lock()
	defer s.tracker.mu.Unlock()
	if _, ok := s.tracker.inflightScopes[s]; ok {
		if s.credentialID != id {
			s.tracker.recent.Touch(s.credentialID, time.Now())
		}
		s.credentialID = id
	}
}

func updateInFlightScopeCredential(ctx context.Context, id string) {
	if ctx == nil {
		return
	}
	scope, _ := ctx.Value(inFlightScopeContextKey{}).(*inFlightScope)
	scope.setCredential(id)
}

// end releases the scope exactly once.
func (s *inFlightScope) end() {
	if s == nil || s.tracker == nil {
		return
	}
	s.done.Do(func() {
		t := s.tracker
		t.mu.Lock()
		defer t.mu.Unlock()
		startedAt, ok := t.inflightScopes[s]
		if !ok {
			return
		}
		t.recent.Touch(s.credentialID, time.Now())
		delete(t.inflightScopes, s)
		t.count--
		if next := t.byProvider[s.provider] - 1; next > 0 {
			t.byProvider[s.provider] = next
		} else {
			delete(t.byProvider, s.provider)
		}
		if t.count == 0 {
			t.oldestStarted = time.Time{}
		} else if startedAt.Equal(t.oldestStarted) {
			t.recomputeOldestLocked()
		}
	})
}

func (t *inFlightTracker) recomputeOldestLocked() {
	var oldest time.Time
	for _, startedAt := range t.inflightScopes {
		if oldest.IsZero() || startedAt.Before(oldest) {
			oldest = startedAt
		}
	}
	t.oldestStarted = oldest
}

// begin tracks a new execution. The returned scope must be ended exactly once.
func (t *inFlightTracker) begin(provider string) *inFlightScope {
	if t == nil {
		return nil
	}
	scope := &inFlightScope{tracker: t, provider: provider}
	t.mu.Lock()
	defer t.mu.Unlock()
	now := time.Now()
	t.inflightScopes[scope] = now
	t.count++
	t.byProvider[provider]++
	if t.oldestStarted.IsZero() || now.Before(t.oldestStarted) {
		t.oldestStarted = now
	}
	return scope
}

// snapshot copies the current in-flight state into an immutable view.
func (t *inFlightTracker) snapshot() InFlightSnapshot {
	if t == nil {
		return InFlightSnapshot{ByProvider: map[string]int64{}}
	}
	t.mu.Lock()
	defer t.mu.Unlock()
	byProvider := make(map[string]int64, len(t.byProvider))
	for provider, count := range t.byProvider {
		byProvider[provider] = count
	}
	byCredential := make(map[string]int64)
	for scope := range t.inflightScopes {
		if scope.credentialID != "" {
			byCredential[scope.credentialID]++
		}
	}
	return InFlightSnapshot{
		ByCredential:       byCredential,
		RecentByCredential: t.recent.Snapshot(time.Now()),
		InFlight:           t.count,
		OldestStartedAt:    t.oldestStarted,
		ByProvider:         byProvider,
	}
}

// InFlightSnapshot returns the current standalone in-flight execution counts.
// It reports an empty snapshot while Home mode is enabled, where the execution
// registry is the authoritative in-flight source instead.
func (m *Manager) InFlightSnapshot() InFlightSnapshot {
	if m == nil || m.inFlightTracker == nil || m.HomeEnabled() {
		return InFlightSnapshot{ByProvider: map[string]int64{}}
	}
	return m.inFlightTracker.snapshot()
}

// beginInFlight starts tracking one local execution. The returned scope must be
// ended exactly once; it is nil-safe and ends as a no-op in Home mode.
func (m *Manager) beginInFlight(provider string) *inFlightScope {
	if m == nil || m.inFlightTracker == nil || m.HomeEnabled() {
		return nil
	}
	return m.inFlightTracker.begin(provider)
}

// wrapInFlightStreamResult extends an in-flight scope until the returned
// stream finishes or ctx is canceled, whichever comes first.
func wrapInFlightStreamResult(result *cliproxyexecutor.StreamResult, scope *inFlightScope, ctx context.Context) *cliproxyexecutor.StreamResult {
	if result == nil || scope == nil {
		if scope != nil {
			scope.end()
		}
		return result
	}
	out := make(chan cliproxyexecutor.StreamChunk)
	go func() {
		// Release the in-flight scope as soon as forwarding stops (stream end
		// or cancellation). The output channel closes only after the inner
		// channel is fully drained so callers keep the original happens-before
		// between stream end and upstream result bookkeeping.
		defer scope.end()
		if result.Chunks == nil {
			close(out)
			return
		}
		forward := true
		for forward {
			select {
			case <-ctx.Done():
				forward = false
			case chunk, ok := <-result.Chunks:
				if !ok {
					close(out)
					return
				}
				select {
				case <-ctx.Done():
					forward = false
				case out <- chunk:
				}
			}
		}
		// After cancellation, drain the inner channel on the same goroutine so
		// the inner stream wrapper finishes its bookkeeping before out closes.
		// The scope is released explicitly here before the drain can block;
		// the deferred end above remains as the safety net for other exits.
		scope.end()
		for range result.Chunks {
		}
		close(out)
	}()
	return &cliproxyexecutor.StreamResult{Headers: result.Headers, Chunks: out}
}

// inFlightScopeContextKey carries the request in-flight scope to inner
// selection code so the provider attribution can be corrected after pick.
type inFlightScopeContextKey struct{}

// contextWithInFlightScope returns a context carrying the scope, or ctx when
// scope is nil.
func contextWithInFlightScope(ctx context.Context, scope *inFlightScope) context.Context {
	if ctx == nil || scope == nil {
		return ctx
	}
	return context.WithValue(ctx, inFlightScopeContextKey{}, scope)
}

// updateInFlightScopeProvider re-attributes the request scope to the actually
// selected provider after auth selection. It is a no-op without a scope.
func updateInFlightScopeProvider(ctx context.Context, provider string) {
	if ctx == nil {
		return
	}
	scope, _ := ctx.Value(inFlightScopeContextKey{}).(*inFlightScope)
	scope.setProvider(provider)
}

// CredentialInFlightSnapshot returns local account activity using the authoritative
// tracker for the current mode. Counts are transient and never stored in credentials.
func (m *Manager) CredentialInFlightSnapshot() map[string]int64 {
	counts := make(map[string]int64)
	if m == nil {
		return counts
	}
	if m.HomeEnabled() {
		if bundle := m.HomeDispatchBundle(); bundle != nil && bundle.registry != nil {
			for _, execution := range bundle.registry.FreezeInFlight(time.Now()).Executions {
				if execution.CredentialID != "" {
					counts[execution.CredentialID]++
				}
			}
		}
		return counts
	}
	if m.inFlightTracker != nil {
		return m.inFlightTracker.snapshot().ByCredential
	}
	return counts
}

// RecentCredentialActivity returns completion grace deadlines for the current Home lifetime.
// Standalone callers should use InFlightSnapshot for a consistent view of counts and deadlines.
func (m *Manager) RecentCredentialActivity() map[string]time.Time {
	if m != nil && m.HomeEnabled() {
		if bundle := m.HomeDispatchBundle(); bundle != nil && bundle.registry != nil {
			return bundle.registry.RecentAccountActivity(time.Now())
		}
	}
	return map[string]time.Time{}
}
