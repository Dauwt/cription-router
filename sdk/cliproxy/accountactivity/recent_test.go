package accountactivity

import (
	"testing"
	"time"
)

func TestGracePeriod(t *testing.T) {
	var recent Recent
	now := time.Unix(100, 0)
	recent.Touch("a", now)
	recent.Touch("", now)
	first := recent.Snapshot(now.Add(20 * time.Second))
	if len(first) != 1 || !first["a"].Equal(now.Add(time.Minute)) {
		t.Fatalf("unexpected deadlines: %v", first)
	}
	// Polling must not renew the deadline, and the exact boundary expires.
	if len(recent.Snapshot(now.Add(time.Minute))) != 0 {
		t.Fatal("activity never expired")
	}
	if len(first) != 1 {
		t.Fatal("snapshot was mutated")
	}
}

func TestNewRequestRenewsOnlyItsAccount(t *testing.T) {
	var recent Recent
	now := time.Unix(100, 0)
	recent.Touch("a", now)
	recent.Touch("b", now)
	recent.Touch("a", now.Add(50*time.Second))
	// A late completion timestamp cannot shorten the existing deadline.
	recent.Touch("a", now.Add(10*time.Second))
	counts := recent.Snapshot(now.Add(70 * time.Second))
	if len(counts) != 1 || !counts["a"].Equal(now.Add(110*time.Second)) {
		t.Fatalf("deadlines: %v", counts)
	}
}
