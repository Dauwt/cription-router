package management

import (
	"context"
	"net/http"
	"net/http/httptest"
	"os"
	"strings"
	"sync/atomic"
	"testing"
	"time"

	"github.com/MoeForge/moego/json"
	"github.com/gin-gonic/gin"
	"github.com/router-for-me/CLIProxyAPI/v8/internal/config"
	coreauth "github.com/router-for-me/CLIProxyAPI/v8/sdk/cliproxy/auth"
)

const testRuleJSON = `{"id":"r1","target":"provider","provider":"Claude","window":"5h","min_left_percent":30,"resets_within_minutes":30,"multiplier":3,"ignore_priority":true}`

func resetQuotaCache(t *testing.T) {
	accountQuotaCache = &quotaStore{entries: map[string]AccountQuota{}, inflight: map[string]chan struct{}{}}
	t.Cleanup(func() {
		accountQuotaCache = &quotaStore{entries: map[string]AccountQuota{}, inflight: map[string]chan struct{}{}}
	})
}

func explainRequest(t *testing.T, h *Handler, body string) (int, coreauth.QuotaRulesExplanation) {
	t.Helper()
	rec := httptest.NewRecorder()
	ctx, _ := gin.CreateTestContext(rec)
	method := http.MethodPost
	if body == "" {
		method = http.MethodGet
	}
	ctx.Request = httptest.NewRequest(method, "/v8/management/routing/explain", strings.NewReader(body))
	ctx.Request.Header.Set("Content-Type", "application/json")
	if method == http.MethodGet {
		h.GetRoutingExplainV8(ctx)
	} else {
		h.PostRoutingExplainV8(ctx)
	}
	var out coreauth.QuotaRulesExplanation
	if rec.Code == http.StatusOK {
		if err := json.Unmarshal(rec.Body.Bytes(), &out); err != nil {
			t.Fatal(err)
		}
	}
	return rec.Code, out
}

func TestRoutingV8SavesAndReturnsQuotaRules(t *testing.T) {
	h, configPath, _ := newRoutingTestHandler(t)
	rec := routingRequest(t, h, http.MethodPut, `{"quota_rules":[`+testRuleJSON+`,{"id":"r2","target":"account","account":"claude-b.json","window":"5h","min_left_percent":20,"resets_within_minutes":1440,"multiplier":2,"ignore_priority":false,"also_window":"weekly","also_min_left_percent":40}]}`)
	if rec.Code != http.StatusOK {
		t.Fatalf("PUT: %d %s", rec.Code, rec.Body)
	}
	raw, _ := os.ReadFile(configPath)
	for _, want := range []string{"quota-rules:", "id: r1", "provider: claude", "ignore-priority: true", "account: claude-b.json", "resets-within-minutes: 1440", "also-window: weekly", "also-min-left-percent: 40"} {
		if !strings.Contains(string(raw), want) {
			t.Fatalf("config is missing %q:\n%s", want, raw)
		}
	}
	rec = routingRequest(t, h, http.MethodGet, "")
	var got struct {
		QuotaRules []routingQuotaRule `json:"quota_rules"`
	}
	if err := json.Unmarshal(rec.Body.Bytes(), &got); err != nil || len(got.QuotaRules) != 2 || got.QuotaRules[0].Provider != "claude" || !got.QuotaRules[0].IgnorePriority || got.QuotaRules[1].Account != "claude-b.json" || got.QuotaRules[1].AlsoWindow != "weekly" || got.QuotaRules[1].AlsoMinLeftPercent != 40 || got.QuotaRules[0].AlsoWindow != "" {
		t.Fatalf("GET quota rules: %s", rec.Body)
	}

	// An empty list removes every rule.
	if rec := routingRequest(t, h, http.MethodPut, `{"quota_rules":[]}`); rec.Code != http.StatusOK {
		t.Fatalf("clear: %d %s", rec.Code, rec.Body)
	}
	raw, _ = os.ReadFile(configPath)
	if strings.Contains(string(raw), "quota-rules") {
		t.Fatalf("rules should be gone:\n%s", raw)
	}
}

func TestRoutingV8RejectsBadQuotaRulesWithoutWriting(t *testing.T) {
	h, configPath, _ := newRoutingTestHandler(t)
	before, _ := os.ReadFile(configPath)
	for name, body := range map[string]string{
		"multiplier":      `{"strategy":"fill-first","quota_rules":[{"id":"r","target":"any","window":"5h","min_left_percent":30,"resets_within_minutes":30,"multiplier":1}]}`,
		"unknown account": `{"strategy":"fill-first","quota_rules":[{"id":"r","target":"account","account":"nope.json","window":"5h","min_left_percent":30,"resets_within_minutes":30,"multiplier":3}]}`,
		"duplicate id":    `{"strategy":"fill-first","quota_rules":[` + testRuleJSON + `,` + testRuleJSON + `]}`,
		"bad window":      `{"strategy":"fill-first","quota_rules":[{"id":"r","target":"any","window":"daily","min_left_percent":30,"resets_within_minutes":30,"multiplier":3}]}`,
	} {
		rec := routingRequest(t, h, http.MethodPut, body)
		if rec.Code != http.StatusBadRequest {
			t.Fatalf("%s: got %d %s", name, rec.Code, rec.Body)
		}
	}
	after, _ := os.ReadFile(configPath)
	if string(before) != string(after) {
		t.Fatalf("a rejected draft changed the config:\n%s", after)
	}
}

func TestRoutingV8ExplainDraftRules(t *testing.T) {
	h, _, _ := newRoutingTestHandler(t)
	resetQuotaCache(t)
	now := time.Now().UTC()
	used, resets := 40.0, now.Add(20*time.Minute)
	accountQuotaCache.entries["claude-a.json"] = AccountQuota{AuthID: "claude-a.json", Provider: "claude", Supported: true, ObservedAt: &now,
		Windows: []QuotaWindow{{ID: "five_hour", Kind: "5h", UsedPercent: &used, ResetsAt: &resets}}}

	code, out := explainRequest(t, h, `{"quota_rules":[`+testRuleJSON+`]}`)
	if code != http.StatusOK || len(out.Rules) != 1 || !out.Rules[0].Active || len(out.Rules[0].Accounts) != 2 {
		t.Fatalf("explain: %d %+v", code, out)
	}
	reasons := map[string]string{}
	for _, eval := range out.Rules[0].Accounts {
		reasons[eval.AuthID] = eval.Reason
	}
	if reasons["claude-a.json"] != coreauth.QuotaRuleActive || reasons["claude-b.json"] != coreauth.QuotaRuleNoData {
		t.Fatalf("reasons: %v", reasons)
	}
	if len(out.Boosts) != 1 || out.Boosts[0].AuthID != "claude-a.json" || out.Boosts[0].Multiplier != 3 || !out.Boosts[0].IgnorePriority {
		t.Fatalf("boosts: %+v", out.Boosts)
	}
	if code, _ := explainRequest(t, h, `{"quota_rules":[{"id":"x","target":"any"}]}`); code != http.StatusBadRequest {
		t.Fatalf("invalid draft: got %d", code)
	}
	// GET explains the saved rules, of which there are none yet.
	if code, out := explainRequest(t, h, ""); code != http.StatusOK || len(out.Rules) != 0 {
		t.Fatalf("saved explain: %d %+v", code, out)
	}
}

func TestQuotaRulePollerOnlyReadsTargetedStaleAccounts(t *testing.T) {
	t.Setenv("MANAGEMENT_PASSWORD", "")
	resetQuotaCache(t)
	var calls atomic.Int32
	provider := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.URL.Path == "/usage" {
			calls.Add(1)
		}
		_, _ = w.Write([]byte(`{"five_hour":{"utilization":10,"resets_at":"2030-01-01T00:00:00Z"}}`))
	}))
	defer provider.Close()
	prevUsage, prevProfile := claudeUsageURL, claudeProfileURL
	claudeUsageURL, claudeProfileURL = provider.URL+"/usage", provider.URL+"/profile"
	t.Cleanup(func() { claudeUsageURL, claudeProfileURL = prevUsage, prevProfile })

	manager := coreauth.NewManager(nil, nil, nil)
	for _, a := range []*coreauth.Auth{
		{ID: "claude-a.json", FileName: "claude-a.json", Provider: "claude", Metadata: map[string]any{"access_token": "t"}},
		{ID: "codex-b.json", FileName: "codex-b.json", Provider: "codex", Metadata: map[string]any{"access_token": "t"}},
	} {
		if _, err := manager.Register(context.Background(), a); err != nil {
			t.Fatal(err)
		}
	}
	h := NewHandlerWithoutConfigFilePath(&config.Config{}, manager)
	if n := h.pollQuotaForRules(context.Background(), time.Now()); n != 0 {
		t.Fatalf("no rules: polled %d accounts", n)
	}
	cfg := &config.Config{}
	cfg.Routing.QuotaRules = []config.QuotaRule{{ID: "r", Target: "provider", Provider: "claude", Window: "5h", MinLeftPercent: 30, ResetsWithinMinutes: 30, Multiplier: 3}}
	manager.SetConfig(cfg)
	if n := h.pollQuotaForRules(context.Background(), time.Now()); n != 1 || calls.Load() != 1 {
		t.Fatalf("first poll: polled %d, usage calls %d", n, calls.Load())
	}
	// Fresh cache: nothing to do.
	if n := h.pollQuotaForRules(context.Background(), time.Now()); n != 0 {
		t.Fatalf("second poll: polled %d", n)
	}
	if windows := (quotaCacheSource{}).QuotaWindows("claude-a.json"); len(windows) != 1 || windows[0].Kind != "5h" || windows[0].UsedPercent != 10 {
		t.Fatalf("cache source: %+v", windows)
	}
}

func TestSessionAffinityDefaultsOn(t *testing.T) {
	cfg, err := config.ParseConfigBytes([]byte("routing:\n  strategy: round-robin\n"))
	if err != nil {
		t.Fatal(err)
	}
	if !cfg.Routing.SessionAffinity {
		t.Fatal("session affinity should default to on")
	}
	cfg, err = config.ParseConfigBytes([]byte("routing:\n  session-affinity: false\n"))
	if err != nil || cfg.Routing.SessionAffinity {
		t.Fatalf("an explicit false must stay false: %v", err)
	}

	// Turning it off from the UI writes an explicit false, so it survives a reload.
	h, configPath, _ := newRoutingTestHandler(t)
	if rec := routingRequest(t, h, http.MethodPut, `{"session_affinity":false}`); rec.Code != http.StatusOK {
		t.Fatalf("PUT: %d %s", rec.Code, rec.Body)
	}
	raw, _ := os.ReadFile(configPath)
	reloaded, err := config.ParseConfigBytes(raw)
	if err != nil || reloaded.Routing.SessionAffinity {
		t.Fatalf("saved false didn't survive:\n%s", raw)
	}
}

func TestRoutingV8QuotaRulesV8LayoutAndShrink(t *testing.T) {
	h, configPath, authDir := newRoutingTestHandler(t)
	v8 := "# v8 file\nconfig-version: 8\nrouting:\n  strategy: round-robin\n  cooldown:\n    disable-cooling: false\noauth:\n  auth-dir: \"" + authDir + "\"\n"
	if err := os.WriteFile(configPath, []byte(v8), 0o600); err != nil {
		t.Fatal(err)
	}
	put := func(body string) {
		t.Helper()
		rec := httptest.NewRecorder()
		ctx, _ := gin.CreateTestContext(rec)
		ctx.Set(ConfigV8ContextKey, true)
		ctx.Request = httptest.NewRequest(http.MethodPut, "/v8/management/routing", strings.NewReader(body))
		ctx.Request.Header.Set("Content-Type", "application/json")
		h.PutRoutingV8(ctx)
		if rec.Code != http.StatusOK {
			t.Fatalf("PUT %s: %d %s", body, rec.Code, rec.Body)
		}
	}
	second := strings.Replace(strings.Replace(testRuleJSON, `"r1"`, `"r2"`, 1), `"multiplier":3`, `"multiplier":5`, 1)
	put(`{"quota_rules":[` + testRuleJSON + `,` + second + `]}`)
	put(`{"quota_rules":[` + second + `]}`)
	raw, _ := os.ReadFile(configPath)
	cfg, err := config.ParseConfigBytes(raw)
	if err != nil {
		t.Fatal(err)
	}
	if len(cfg.Routing.QuotaRules) != 1 || cfg.Routing.QuotaRules[0].ID != "r2" || cfg.Routing.QuotaRules[0].Multiplier != 5 {
		t.Fatalf("after shrinking: %+v\n%s", cfg.Routing.QuotaRules, raw)
	}
	if !strings.Contains(string(raw), "disable-cooling") || !strings.Contains(string(raw), "# v8 file") {
		t.Fatalf("v8 layout or comments lost:\n%s", raw)
	}
}

func TestQuotaDistributionPollsWithoutRulesAndWithPartialHeaders(t *testing.T) {
	resetQuotaCache(t)
	var calls atomic.Int32
	provider := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.URL.Path == "/usage" {
			calls.Add(1)
		}
		_, _ = w.Write([]byte(`{"five_hour":{"utilization":10,"resets_at":"2030-01-01T00:00:00Z"},"seven_day":{"utilization":20,"resets_at":"2030-01-01T00:00:00Z"}}`))
	}))
	defer provider.Close()
	previousUsage, previousProfile := claudeUsageURL, claudeProfileURL
	claudeUsageURL, claudeProfileURL = provider.URL+"/usage", provider.URL+"/profile"
	t.Cleanup(func() { claudeUsageURL, claudeProfileURL = previousUsage, previousProfile })
	manager := coreauth.NewManager(nil, nil, nil)
	now := time.Now()
	auth := &coreauth.Auth{ID: "distribution-poll", Provider: "claude", Metadata: map[string]any{"access_token": "test"}}
	auth.Quota.ObservedAt = now
	auth.Quota.Signals = map[string]string{"Anthropic-Ratelimit-Unified-5h-Utilization": "0.1", "Anthropic-Ratelimit-Unified-5h-Reset": "1893456000"}
	if _, err := manager.Register(context.Background(), auth); err != nil {
		t.Fatal(err)
	}
	cfg := &config.Config{}
	cfg.Routing.QuotaWeightWindow = "weekly"
	manager.SetConfig(cfg)
	h := NewHandlerWithoutConfigFilePath(cfg, manager)
	if n := h.pollQuotaForRules(context.Background(), now); n != 1 || calls.Load() != 1 {
		t.Fatalf("weekly data not polled despite partial headers: %d %d", n, calls.Load())
	}
	if n := h.pollQuotaForRules(context.Background(), now); n != 0 {
		t.Fatalf("fresh cache polled again: %d", n)
	}
}
