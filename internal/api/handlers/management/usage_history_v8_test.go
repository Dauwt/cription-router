package management

import (
	"testing"
	"time"
)

func TestUsageWindow(t *testing.T) {
	now := time.Date(2026, 11, 29, 14, 37, 0, 0, time.UTC)

	from, to, step, ok := usageWindow("24h", now, 0)
	if !ok || step != time.Hour || !to.Equal(time.Date(2026, 11, 29, 15, 0, 0, 0, time.UTC)) || to.Sub(from) != 24*time.Hour {
		t.Fatalf("24h: %v → %v step %v", from, to, step)
	}

	// UTC+01:00: the local day ends at 23:00 UTC.
	from, to, step, ok = usageWindow("30d", now, time.Hour)
	if !ok || step != 24*time.Hour || !to.Equal(time.Date(2026, 11, 29, 23, 0, 0, 0, time.UTC)) || to.Sub(from) != 30*24*time.Hour {
		t.Fatalf("30d: %v → %v step %v", from, to, step)
	}

	// UTC-05:00 at 02:00 UTC is still the previous local day (ends 05:00 UTC on the 29th).
	_, to, _, _ = usageWindow("7d", time.Date(2026, 11, 29, 2, 0, 0, 0, time.UTC), -5*time.Hour)
	if !to.Equal(time.Date(2026, 11, 29, 5, 0, 0, 0, time.UTC)) {
		t.Fatalf("7d negative offset end = %v", to)
	}

	if _, _, _, ok := usageWindow("1y", now, 0); ok {
		t.Fatal("unknown range accepted")
	}
}
