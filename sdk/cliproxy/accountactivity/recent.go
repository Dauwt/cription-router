// Package accountactivity retains a short, transient activity window between tool calls.
package accountactivity

import (
	"sync"
	"time"
)

// GracePeriod bridges ordinary pauses in agent loops without claiming a permanent session.
const GracePeriod = time.Minute

// Recent records completion times independently of request counts. The zero value is usable.
type Recent struct {
	mu    sync.Mutex
	until map[string]time.Time
}

// Touch keeps an account in use for one grace period after its request finishes.
func (r *Recent) Touch(id string, now time.Time) {
	if id == "" {
		return
	}
	r.mu.Lock()
	defer r.mu.Unlock()
	if r.until == nil {
		r.until = make(map[string]time.Time)
	}
	r.prune(now)
	deadline := now.Add(GracePeriod)
	if deadline.After(r.until[id]) {
		r.until[id] = deadline
	}
}

// Snapshot copies unexpired deadlines. It never renews activity just because the UI polls.
func (r *Recent) Snapshot(now time.Time) map[string]time.Time {
	r.mu.Lock()
	defer r.mu.Unlock()
	r.prune(now)
	result := make(map[string]time.Time, len(r.until))
	for id, deadline := range r.until {
		result[id] = deadline
	}
	return result
}

func (r *Recent) prune(now time.Time) {
	for id, deadline := range r.until {
		if !deadline.After(now) {
			delete(r.until, id)
		}
	}
}
