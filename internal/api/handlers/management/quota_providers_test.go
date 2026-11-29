package management

import (
	"testing"
	"time"
)

func usedOf(t *testing.T, w QuotaWindow) float64 {
	t.Helper()
	if w.UsedPercent == nil {
		t.Fatalf("window %s has no used percent", w.ID)
	}
	return *w.UsedPercent
}

func TestParseClaudeUsage(t *testing.T) {
	body := []byte(`{
		"five_hour": {"utilization": 38.0, "resets_at": "2026-11-29T16:40:00.123456+00:00"},
		"seven_day": {"utilization": 19, "resets_at": "2026-12-02T09:00:00Z"},
		"seven_day_opus": null,
		"seven_day_sonnet": {"utilization": 4, "resets_at": null},
		"extra_usage": {"is_enabled": false}
	}`)
	windows, ok := parseClaudeUsage(body)
	if !ok || len(windows) != 3 {
		t.Fatalf("windows = %+v", windows)
	}
	if windows[0].ID != "five-hour" || windows[0].Kind != "5h" || usedOf(t, windows[0]) != 38 || windows[0].WindowSeconds != 5*3600 {
		t.Fatalf("five-hour = %+v", windows[0])
	}
	if got := windows[0].ResetsAt.Format(time.RFC3339); got != "2026-11-29T16:40:00Z" {
		t.Fatalf("five-hour reset = %s", got)
	}
	if windows[1].ID != "weekly" || usedOf(t, windows[1]) != 19 {
		t.Fatalf("weekly = %+v", windows[1])
	}
	if windows[2].ResetsAt != nil {
		t.Fatal("null resets_at must stay unknown")
	}
	if _, ok := parseClaudeUsage([]byte("not json")); ok {
		t.Fatal("invalid body must fail")
	}
}

func TestClaudePlan(t *testing.T) {
	cases := map[string]string{
		`{"organization":{"organization_type":"claude_team","subscription_status":"active"}}`: "Team",
		`{"organization":{"rate_limit_tier":"default_claude_max_20x"},"account":{}}`:          "Max 20×",
		`{"organization":{},"account":{"has_claude_max":true,"has_claude_pro":false}}`:        "Max",
		`{"organization":{},"account":{"has_claude_max":false,"has_claude_pro":true}}`:        "Pro",
		`{"organization":{},"account":{"has_claude_max":false,"has_claude_pro":false}}`:       "Free",
		`{"organization":{},"account":{}}`:                                                    "",
	}
	for body, want := range cases {
		if got := claudePlan([]byte(body)); got != want {
			t.Errorf("claudePlan(%s) = %q, want %q", body, got, want)
		}
	}
}

func TestParseCodexUsage(t *testing.T) {
	now := time.Date(2026, 11, 29, 14, 0, 0, 0, time.UTC)
	body := []byte(`{
		"plan_type": "plus",
		"rate_limit": {
			"allowed": true,
			"primary_window": {"used_percent": 19, "limit_window_seconds": 18000, "reset_after_seconds": 13920},
			"secondary_window": {"used_percent": 72, "limit_window_seconds": 604800, "reset_at": 1764490200}
		},
		"code_review_rate_limit": {
			"limit_reached": true,
			"primary_window": {"limit_window_seconds": 604800, "reset_at": 1764490200}
		}
	}`)
	windows, plan, ok := parseCodexUsage(body, now)
	if !ok || plan != "Plus" || len(windows) != 3 {
		t.Fatalf("plan=%q windows=%+v", plan, windows)
	}
	if windows[0].ID != "five-hour" || usedOf(t, windows[0]) != 19 || !windows[0].ResetsAt.Equal(now.Add(13920*time.Second)) {
		t.Fatalf("five-hour = %+v", windows[0])
	}
	if windows[1].ID != "weekly" || windows[1].ResetsAt.Unix() != 1764490200 {
		t.Fatalf("weekly = %+v", windows[1])
	}
	// The window length wins over position: a 7-day "primary" window is weekly.
	if windows[2].ID != "code-review-weekly" || windows[2].Label != "Code review weekly" || usedOf(t, windows[2]) != 100 {
		t.Fatalf("code review = %+v", windows[2])
	}
}

func TestParseAntigravitySummary(t *testing.T) {
	body := []byte(`{"groups":[{"displayName":"Gemini","buckets":[
		{"bucketId":"gemini-5h","displayName":"5 hour limit","window":"5h","remainingFraction":0.75,"resetTime":"2026-11-29T18:00:00Z"},
		{"bucketId":"gemini-week","displayName":"Weekly limit","window":"weekly","remainingFraction":"40%"},
		{"displayName":"no id","remainingFraction":1}
	]}]}`)
	windows, ok := parseAntigravitySummary(body)
	if !ok || len(windows) != 2 {
		t.Fatalf("windows = %+v", windows)
	}
	if windows[0].Kind != "5h" || usedOf(t, windows[0]) != 25 || windows[0].Label != "Gemini · 5 hour limit" {
		t.Fatalf("5h bucket = %+v", windows[0])
	}
	if windows[1].Kind != "weekly" || usedOf(t, windows[1]) != 60 {
		t.Fatalf("weekly bucket = %+v", windows[1])
	}
}

func TestAntigravityHelpers(t *testing.T) {
	verify := []byte(`{"error":{"code":403,"details":[{"reason":"VALIDATION_REQUIRED","metadata":{"validation_url":"https://accounts.google.com/signin/continue?x=1"}}]}}`)
	if got := antigravityValidationURL(verify); got != "https://accounts.google.com/signin/continue?x=1" {
		t.Fatalf("validation url = %q", got)
	}
	if got := antigravityValidationURL([]byte(`{"error":{"details":[{"reason":"VALIDATION_REQUIRED","metadata":{"validation_url":"https://evil.example"}}]}}`)); got != "" {
		t.Fatalf("non-Google validation url must be ignored, got %q", got)
	}
	if got := antigravityPlan([]byte(`{"currentTier":{"id":"free-tier"},"paidTier":{"id":"g1-pro-tier"}}`)); got != "Pro" {
		t.Fatalf("plan = %q", got)
	}
}

func TestParseXAIBilling(t *testing.T) {
	w, ok := parseXAIBilling([]byte(`{"config":{"creditUsagePercent":42.5,"currentPeriod":{"type":"WEEKLY","start":"2026-11-24T00:00:00Z","end":"2026-12-01T00:00:00Z"}}}`))
	if !ok || w.Kind != "weekly" || usedOf(t, w) != 42.5 || w.WindowSeconds != 7*24*3600 || w.ResetsAt.Format(time.RFC3339) != "2026-12-01T00:00:00Z" {
		t.Fatalf("xai window = %+v", w)
	}
	if _, ok := parseXAIBilling([]byte(`{"config":{}}`)); ok {
		t.Fatal("billing without usage must not produce a window")
	}
	if got := xaiPlan([]byte(`{"subscription_tier_display":"SuperGrok"}`)); got != "SuperGrok" {
		t.Fatalf("xai plan = %q", got)
	}
}

func TestParseQuotaTime(t *testing.T) {
	const want = 1795963080 // 2026-11-29T14:38:00Z
	for _, raw := range []any{"2026-11-29T14:38:00Z", "2026-11-29T14:38:00.000000+00:00", float64(want), float64(want) * 1000, "1795963080"} {
		if got := parseQuotaTime(raw); got == nil || got.Unix() != want {
			t.Errorf("parseQuotaTime(%v) = %v, want %d", raw, got, want)
		}
	}
	if parseQuotaTime("") != nil || parseQuotaTime(0.0) != nil {
		t.Error("empty and zero must be unknown")
	}
}
