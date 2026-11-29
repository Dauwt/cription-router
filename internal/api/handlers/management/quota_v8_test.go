package management

import (
	"context"
	"net/http"
	"net/http/httptest"
	"strings"
	"sync/atomic"
	"testing"
	"time"

	"github.com/MoeForge/moego/json"
	"github.com/gin-gonic/gin"
	"github.com/router-for-me/CLIProxyAPI/v8/internal/config"
	coreauth "github.com/router-for-me/CLIProxyAPI/v8/sdk/cliproxy/auth"
)

func TestQuotaV8FetchesNormalisesAndCaches(t *testing.T) {
	t.Setenv("MANAGEMENT_PASSWORD", "")
	gin.SetMode(gin.TestMode)

	var usageCalls atomic.Int32
	provider := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.Header.Get("Authorization") != "Bearer claude-token" || r.Header.Get("anthropic-beta") != "oauth-2025-04-20" {
			w.WriteHeader(http.StatusUnauthorized)
			return
		}
		switch r.URL.Path {
		case "/usage":
			usageCalls.Add(1)
			_, _ = w.Write([]byte(`{"five_hour":{"utilization":38,"resets_at":"2026-11-29T16:40:00Z"},"seven_day":{"utilization":19,"resets_at":"2026-12-02T09:00:00Z"}}`))
		case "/profile":
			_, _ = w.Write([]byte(`{"account":{"has_claude_max":true,"has_claude_pro":false},"organization":{}}`))
		}
	}))
	defer provider.Close()

	prevUsage, prevProfile := claudeUsageURL, claudeProfileURL
	claudeUsageURL, claudeProfileURL = provider.URL+"/usage", provider.URL+"/profile"
	accountQuotaCache = &quotaStore{entries: map[string]AccountQuota{}, inflight: map[string]chan struct{}{}}
	t.Cleanup(func() {
		claudeUsageURL, claudeProfileURL = prevUsage, prevProfile
		accountQuotaCache = &quotaStore{entries: map[string]AccountQuota{}, inflight: map[string]chan struct{}{}}
	})

	manager := coreauth.NewManager(nil, nil, nil)
	for _, a := range []*coreauth.Auth{
		{ID: "claude-a.json", FileName: "claude-a.json", Provider: "claude", Metadata: map[string]any{"access_token": "claude-token"}},
		{ID: "copilot-b.json", FileName: "copilot-b.json", Provider: "copilot", Metadata: map[string]any{"access_token": "x"}},
	} {
		if _, err := manager.Register(context.Background(), a); err != nil {
			t.Fatal(err)
		}
	}
	h := NewHandlerWithoutConfigFilePath(&config.Config{}, manager)

	call := func(method string) []AccountQuota {
		t.Helper()
		rec := httptest.NewRecorder()
		ctx, _ := gin.CreateTestContext(rec)
		ctx.Request = httptest.NewRequest(method, "/v8/management/quota", strings.NewReader(""))
		if method == http.MethodPost {
			h.RefreshQuotaV8(ctx)
		} else {
			h.GetQuotaV8(ctx)
		}
		var body struct {
			Accounts []AccountQuota `json:"accounts"`
		}
		if rec.Code != http.StatusOK || json.Unmarshal(rec.Body.Bytes(), &body) != nil {
			t.Fatalf("%s quota: %d %s", method, rec.Code, rec.Body)
		}
		return body.Accounts
	}

	accounts := call(http.MethodGet)
	byID := map[string]AccountQuota{}
	for _, a := range accounts {
		byID[a.AuthID] = a
	}
	claude := byID["claude-a.json"]
	if claude.Error != nil || claude.Plan != "Max" || len(claude.Windows) != 2 || *claude.Windows[0].UsedPercent != 38 {
		t.Fatalf("claude quota = %+v (error %+v)", claude, claude.Error)
	}
	if copilot := byID["copilot-b.json"]; copilot.Supported || copilot.Error == nil || copilot.Error.Kind != "unsupported" {
		t.Fatalf("copilot should be unsupported: %+v", copilot)
	}

	call(http.MethodGet)
	call(http.MethodPost) // within 30 s of the last fetch: served from cache
	if got := usageCalls.Load(); got != 1 {
		t.Fatalf("usage endpoint called %d times, want 1 (cached)", got)
	}

	// An execution failure checks usage before the normal five-minute cache expires.
	auth, _ := manager.GetByID("claude-a.json")
	auth.Status = coreauth.StatusError
	auth.Unavailable = true
	if _, err := manager.Update(context.Background(), auth); err != nil {
		t.Fatal(err)
	}
	cached, _ := accountQuotaCache.get(auth.ID)
	checked := time.Now().Add(-time.Minute)
	cached.ObservedAt = &checked
	accountQuotaCache.mu.Lock()
	accountQuotaCache.entries[auth.ID] = cached
	accountQuotaCache.mu.Unlock()
	call(http.MethodGet)
	call(http.MethodGet) // still respects the minimum interval during failures
	if got := usageCalls.Load(); got != 2 {
		t.Fatalf("usage endpoint called %d times after failure, want 2", got)
	}
}

func TestQuotaV8ReportsRejectedSignIn(t *testing.T) {
	t.Setenv("MANAGEMENT_PASSWORD", "")
	gin.SetMode(gin.TestMode)
	provider := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, _ *http.Request) {
		w.WriteHeader(http.StatusUnauthorized)
	}))
	defer provider.Close()
	prev := codexUsageURL
	codexUsageURL = provider.URL
	accountQuotaCache = &quotaStore{entries: map[string]AccountQuota{}, inflight: map[string]chan struct{}{}}
	t.Cleanup(func() { codexUsageURL = prev })

	manager := coreauth.NewManager(nil, nil, nil)
	if _, err := manager.Register(context.Background(), &coreauth.Auth{ID: "codex.json", FileName: "codex.json", Provider: "codex", Metadata: map[string]any{"access_token": "t", "account_id": "acct"}}); err != nil {
		t.Fatal(err)
	}
	h := NewHandlerWithoutConfigFilePath(&config.Config{}, manager)
	rec := httptest.NewRecorder()
	ctx, _ := gin.CreateTestContext(rec)
	ctx.Request = httptest.NewRequest(http.MethodGet, "/v8/management/quota", nil)
	h.GetQuotaV8(ctx)
	if !strings.Contains(rec.Body.String(), `"kind":"reconnect"`) || strings.Contains(rec.Body.String(), `"t"`) {
		t.Fatalf("expected a reconnect error without leaking the token: %s", rec.Body)
	}
}

func TestQuotaHTTPFailuresOnlyRequestSignInForUnauthorized(t *testing.T) {
	for _, tc := range []struct {
		status int
		kind   string
	}{
		{http.StatusUnauthorized, "reconnect"},
		{http.StatusForbidden, "forbidden"},
		{http.StatusTooManyRequests, "failed"},
		{http.StatusServiceUnavailable, "failed"},
	} {
		if got := providerHTTPError("Codex", tc.status, nil); got.Kind != tc.kind {
			t.Errorf("HTTP %d: got %s, want %s", tc.status, got.Kind, tc.kind)
		}
	}
}
