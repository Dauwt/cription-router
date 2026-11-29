package management

import (
	"math"
	"strconv"
	"strings"
	"time"

	"github.com/MoeForge/moego/json"
)

// Provider quota parsers for the Cription Router UI. Each turns one provider's usage
// response into normalised windows. Ported from the CLIProxyAPI Management Center, which
// did this in the browser. Pure functions: no I/O, so they're unit-tested with sample bodies.

// QuotaWindow is one usage window (for example Claude's 5-hour limit).
type QuotaWindow struct {
	ID    string `json:"id"`
	Label string `json:"label"`
	// Kind groups windows for the UI: "5h", "weekly", "monthly", "daily" or "other".
	Kind string `json:"kind"`
	// UsedPercent is 0–100. Nil when the provider didn't report usage for this window.
	UsedPercent *float64   `json:"used_percent"`
	ResetsAt    *time.Time `json:"resets_at"`
	// WindowSeconds is the window length; 0 when unknown.
	WindowSeconds int64 `json:"window_seconds"`
}

const (
	fiveHourSeconds = 5 * 3600
	weekSeconds     = 7 * 24 * 3600
	daySeconds      = 24 * 3600
)

func percentPtr(v float64) *float64 {
	v = math.Max(0, math.Min(100, v))
	return &v
}

// parseQuotaTime accepts ISO 8601 strings, epoch seconds or epoch milliseconds.
func parseQuotaTime(raw any) *time.Time {
	switch v := raw.(type) {
	case string:
		s := strings.TrimSpace(v)
		if s == "" {
			return nil
		}
		for _, layout := range []string{time.RFC3339Nano, time.RFC3339, "2006-01-02T15:04:05.999999999", "2006-01-02 15:04:05"} {
			if t, err := time.Parse(layout, s); err == nil {
				t = t.UTC()
				return &t
			}
		}
		if f, err := strconv.ParseFloat(s, 64); err == nil {
			return parseQuotaTime(f)
		}
	case float64:
		if v <= 0 || math.IsNaN(v) || math.IsInf(v, 0) {
			return nil
		}
		ms := v
		if v < 1e11 {
			ms = v * 1000
		}
		t := time.UnixMilli(int64(ms)).UTC()
		return &t
	case json.Number:
		if f, err := v.Float64(); err == nil {
			return parseQuotaTime(f)
		}
	}
	return nil
}

func asMap(v any) map[string]any {
	m, _ := v.(map[string]any)
	return m
}

func asFloat(v any) (float64, bool) {
	switch n := v.(type) {
	case float64:
		return n, true
	case json.Number:
		f, err := n.Float64()
		return f, err == nil
	case string:
		f, err := strconv.ParseFloat(strings.TrimSuffix(strings.TrimSpace(n), "%"), 64)
		return f, err == nil
	}
	return 0, false
}

func asString(v any) string {
	s, _ := v.(string)
	return strings.TrimSpace(s)
}

func decodeObject(body []byte) (map[string]any, bool) {
	var out map[string]any
	if err := json.Unmarshal(body, &out); err != nil {
		return nil, false
	}
	return out, true
}

// ---- Claude -------------------------------------------------------------------

var claudeWindowKeys = []struct{ key, id, label, kind string }{
	{"five_hour", "five-hour", "5-hour", "5h"},
	{"seven_day", "weekly", "Weekly", "weekly"},
	{"seven_day_opus", "weekly-opus", "Weekly Opus", "weekly"},
	{"seven_day_sonnet", "weekly-sonnet", "Weekly Sonnet", "weekly"},
	{"seven_day_oauth_apps", "weekly-oauth-apps", "Weekly OAuth apps", "weekly"},
	{"seven_day_cowork", "weekly-cowork", "Weekly Cowork", "weekly"},
}

// parseClaudeUsage reads GET https://api.anthropic.com/api/oauth/usage.
// Each window is {"utilization": percent used 0–100, "resets_at": ISO time}.
func parseClaudeUsage(body []byte) ([]QuotaWindow, bool) {
	data, ok := decodeObject(body)
	if !ok {
		return nil, false
	}
	windows := make([]QuotaWindow, 0, 2)
	for _, k := range claudeWindowKeys {
		entry := asMap(data[k.key])
		if entry == nil {
			continue
		}
		used, ok := asFloat(entry["utilization"])
		if !ok {
			continue
		}
		length := int64(weekSeconds)
		if k.kind == "5h" {
			length = fiveHourSeconds
		}
		windows = append(windows, QuotaWindow{
			ID: k.id, Label: k.label, Kind: k.kind,
			UsedPercent: percentPtr(used), ResetsAt: parseQuotaTime(entry["resets_at"]), WindowSeconds: length,
		})
	}
	return windows, true
}

// claudePlan reads GET https://api.anthropic.com/api/oauth/profile.
func claudePlan(body []byte) string {
	data, ok := decodeObject(body)
	if !ok {
		return ""
	}
	org := asMap(data["organization"])
	account := asMap(data["account"])
	if asString(org["organization_type"]) == "claude_team" && asString(org["subscription_status"]) == "active" {
		return "Team"
	}
	tier := asString(org["rate_limit_tier"])
	switch {
	case strings.HasSuffix(tier, "claude_max_20x"):
		return "Max 20×"
	case strings.HasSuffix(tier, "claude_max_5x"):
		return "Max 5×"
	}
	maxPlan, hasMax := account["has_claude_max"].(bool)
	proPlan, hasPro := account["has_claude_pro"].(bool)
	switch {
	case hasMax && maxPlan:
		return "Max"
	case hasPro && proPlan:
		return "Pro"
	case hasMax && hasPro:
		return "Free"
	}
	return ""
}

// ---- Codex --------------------------------------------------------------------

// parseCodexUsage reads GET https://chatgpt.com/backend-api/wham/usage.
// Windows: {"used_percent": 0–100, "reset_at": epoch seconds, "reset_after_seconds", "limit_window_seconds"}.
func parseCodexUsage(body []byte, now time.Time) ([]QuotaWindow, string, bool) {
	data, ok := decodeObject(body)
	if !ok {
		return nil, "", false
	}
	windows := codexGroupWindows(asMap(data["rate_limit"]), "", "", now)
	windows = append(windows, codexGroupWindows(asMap(data["code_review_rate_limit"]), "code-review-", "Code review ", now)...)
	return windows, codexPlanName(asString(data["plan_type"])), true
}

// codexWindowNames maps a window kind to its label and id.
var codexWindowNames = map[string][2]string{
	"5h":      {"5-hour", "five-hour"},
	"weekly":  {"Weekly", "weekly"},
	"monthly": {"Monthly", "monthly"},
}

func codexGroupWindows(group map[string]any, idPrefix, labelPrefix string, now time.Time) []QuotaWindow {
	if group == nil {
		return nil
	}
	exhausted := group["limit_reached"] == true || group["allowed"] == false
	out := make([]QuotaWindow, 0, 2)
	for i, key := range []string{"primary_window", "secondary_window"} {
		w := asMap(group[key])
		if w == nil {
			continue
		}
		length := int64(0)
		if f, ok := asFloat(w["limit_window_seconds"]); ok {
			length = int64(f)
		}
		kind := "5h"
		if i == 1 {
			kind = "weekly"
		}
		switch {
		case length == fiveHourSeconds:
			kind = "5h"
		case length == weekSeconds:
			kind = "weekly"
		case length >= 28*daySeconds && length <= 31*daySeconds:
			kind = "monthly"
		}
		if length == 0 {
			length = map[string]int64{"5h": fiveHourSeconds, "weekly": weekSeconds}[kind]
		}
		label, id := codexWindowNames[kind][0], codexWindowNames[kind][1]
		if labelPrefix != "" {
			label = labelPrefix + strings.ToLower(label[:1]) + label[1:]
		}
		window := QuotaWindow{ID: idPrefix + id, Label: label, Kind: kind, WindowSeconds: length}
		if used, ok := asFloat(w["used_percent"]); ok {
			window.UsedPercent = percentPtr(used)
		} else if exhausted {
			window.UsedPercent = percentPtr(100)
		}
		window.ResetsAt = parseQuotaTime(w["reset_at"])
		if window.ResetsAt == nil {
			if after, ok := asFloat(w["reset_after_seconds"]); ok && after >= 0 {
				t := now.Add(time.Duration(after) * time.Second).UTC()
				window.ResetsAt = &t
			}
		}
		out = append(out, window)
	}
	return out
}

func codexPlanName(raw string) string {
	switch strings.ToLower(strings.TrimSpace(raw)) {
	case "":
		return ""
	case "promax", "pro-max", "pro_max":
		return "Pro Max"
	case "prolite":
		return "Pro Lite"
	case "self_serve_business_prolite":
		return "Business Pro Lite"
	default:
		r := strings.ReplaceAll(strings.TrimSpace(raw), "_", " ")
		return strings.ToUpper(r[:1]) + r[1:]
	}
}

// ---- Antigravity ----------------------------------------------------------------

// parseAntigravitySummary reads POST .../v1internal:retrieveUserQuotaSummary.
// Buckets: {"remainingFraction": 0–1 (or "NN%"), "window": "5h"|"weekly", "resetTime": ISO}.
// Returns windows keyed by bucket id so several endpoints can be merged.
func parseAntigravitySummary(body []byte) ([]QuotaWindow, bool) {
	data, ok := decodeObject(body)
	if !ok {
		return nil, false
	}
	groups, _ := data["groups"].([]any)
	out := make([]QuotaWindow, 0, len(groups))
	for _, rawGroup := range groups {
		group := asMap(rawGroup)
		groupName := firstNonEmpty(asString(group["displayName"]), asString(group["display_name"]))
		buckets, _ := group["buckets"].([]any)
		for _, rawBucket := range buckets {
			bucket := asMap(rawBucket)
			id := firstNonEmpty(asString(bucket["bucketId"]), asString(bucket["bucket_id"]))
			remaining, ok := asFloat(firstPresent(bucket, "remainingFraction", "remaining_fraction"))
			if id == "" || !ok {
				continue
			}
			if s, isString := firstPresent(bucket, "remainingFraction", "remaining_fraction").(string); isString && strings.HasSuffix(strings.TrimSpace(s), "%") {
				remaining /= 100
			}
			kind, length := "other", int64(0)
			switch strings.ToLower(strings.TrimSpace(asString(bucket["window"]))) {
			case "5h", "five-hour", "five_hour":
				kind, length = "5h", fiveHourSeconds
			case "weekly", "week":
				kind, length = "weekly", weekSeconds
			}
			label := firstNonEmpty(asString(bucket["displayName"]), asString(bucket["display_name"]), id)
			if groupName != "" && !strings.Contains(strings.ToLower(label), strings.ToLower(groupName)) {
				label = groupName + " · " + label
			}
			out = append(out, QuotaWindow{
				ID: id, Label: label, Kind: kind, WindowSeconds: length,
				UsedPercent: percentPtr((1 - remaining) * 100),
				ResetsAt:    parseQuotaTime(firstPresent(bucket, "resetTime", "reset_time")),
			})
		}
	}
	return out, true
}

// antigravityValidationURL detects Google's "verify your account" 403.
func antigravityValidationURL(body []byte) string {
	data, ok := decodeObject(body)
	if !ok {
		return ""
	}
	details, _ := asMap(data["error"])["details"].([]any)
	for _, raw := range details {
		detail := asMap(raw)
		if asString(detail["reason"]) == "VALIDATION_REQUIRED" {
			if u := asString(asMap(detail["metadata"])["validation_url"]); strings.HasPrefix(u, "https://accounts.google.com/") {
				return u
			}
		}
	}
	return ""
}

// antigravityPlan reads POST .../v1internal:loadCodeAssist.
func antigravityPlan(body []byte) string {
	data, ok := decodeObject(body)
	if !ok {
		return ""
	}
	tier := asMap(data["paidTier"])
	if tier == nil {
		tier = asMap(data["currentTier"])
	}
	switch asString(tier["id"]) {
	case "free-tier":
		return "Free"
	case "g1-pro-tier":
		return "Pro"
	case "g1-ultra-tier":
		return "Ultra"
	case "g1-ultra-lite-tier":
		return "Ultra Lite"
	}
	return asString(tier["name"])
}

// ---- xAI ------------------------------------------------------------------------

// parseXAIBilling reads GET https://cli-chat-proxy.grok.com/v1/billing[?format=credits].
// The body's "config" has currentPeriod{type,start,end} and creditUsagePercent (percent used).
func parseXAIBilling(body []byte) (QuotaWindow, bool) {
	data, ok := decodeObject(body)
	if !ok {
		return QuotaWindow{}, false
	}
	cfg := asMap(data["config"])
	if cfg == nil {
		cfg = data
	}
	used, ok := asFloat(cfg["creditUsagePercent"])
	if !ok {
		return QuotaWindow{}, false
	}
	period := asMap(cfg["currentPeriod"])
	start := parseQuotaTime(firstPresent(period, "start"))
	end := parseQuotaTime(firstPresent(period, "end"))
	if end == nil {
		end = parseQuotaTime(cfg["billingPeriodEnd"])
	}
	kind, label := "weekly", "Weekly credits"
	if strings.Contains(strings.ToLower(asString(period["type"])), "month") {
		kind, label = "monthly", "Monthly credits"
	}
	length := int64(weekSeconds)
	if kind == "monthly" {
		length = 30 * daySeconds
	}
	if start != nil && end != nil && end.After(*start) {
		length = int64(end.Sub(*start).Seconds())
	}
	return QuotaWindow{ID: "credits", Label: label, Kind: kind, UsedPercent: percentPtr(used), ResetsAt: end, WindowSeconds: length}, true
}

func xaiPlan(body []byte) string {
	data, ok := decodeObject(body)
	if !ok {
		return ""
	}
	return firstNonEmpty(asString(data["subscription_tier_display"]), asString(asMap(data["settings"])["subscription_tier_display"]))
}

// ---- helpers ----------------------------------------------------------------------

func firstPresent(m map[string]any, keys ...string) any {
	for _, k := range keys {
		if v, ok := m[k]; ok && v != nil {
			return v
		}
	}
	return nil
}
