package management

import (
	"context"
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"strings"
	"sync/atomic"
	"testing"
	"time"

	"github.com/gin-gonic/gin"
	"github.com/google/uuid"
	"github.com/router-for-me/CLIProxyAPI/v8/internal/config"
	coreauth "github.com/router-for-me/CLIProxyAPI/v8/sdk/cliproxy/auth"
)

func TestResetCreditDiscovery(t *testing.T) {
	now := time.Date(2026, 11, 30, 12, 0, 0, 0, time.UTC)
	codex := parseCodexResetCredits([]byte(`{"credits":[
 {"id":"later","status":"available","reset_type":"codex_rate_limits","expires_at":"2026-12-03T00:00:00Z"},
 {"id":"first","status":"available","reset_type":"codex_rate_limits","expires_at":"2026-12-01T00:00:00Z"},
 {"id":"first","status":"available","reset_type":"codex_rate_limits","expires_at":"2026-12-01T00:00:00Z"},
 {"id":"old","status":"available","reset_type":"codex_rate_limits","expires_at":"2026-11-29T00:00:00Z"},
 {"id":"used","status":"redeemed","reset_type":"codex_rate_limits","expires_at":"2026-12-01T00:00:00Z"},
 {"id":"other","status":"available","reset_type":"other","expires_at":"2026-12-01T00:00:00Z"},
 {"id":"bad","status":"available","reset_type":"codex_rate_limits","expires_at":"nope"}]}`), now)
	if codex.Error != nil || codex.AvailableCount != 2 || codex.Credits[0].ID != "first" {
		t.Fatalf("codex = %+v", codex)
	}
	if result := parseCodexResetCredits([]byte(`{}`), now); result.Error == nil {
		t.Fatal("missing credits must be unknown, not zero")
	}
	claude := parseClaudeResetCredits([]byte(`{"cedar_ember":{"eligible":true,"next_grant_id":"grant_a","grants":[
 {"id":"grant_b","resets_left":2,"usable_now":true},
 {"id":"grant_a","resets_left":3,"usable_now":true,"ends_at":"2026-12-01T00:00:00Z"},
 {"id":"paused","resets_left":1,"usable_now":true,"paused":true},
 {"id":"bad","resets_left":1,"usable_now":true,"ends_at":"bad"},
 {"id":"expired","resets_left":1,"usable_now":true,"ends_at":"2026-11-30T12:00:00Z"},
 {"id":"blocked","resets_left":1,"usable_now":false}]}}`), now)
	if claude.Error != nil || claude.AvailableCount != 5 || claude.Credits[0].ID != "grant_a" || claude.Credits[1].ExpiresAt != nil {
		t.Fatalf("claude = %+v", claude)
	}
	if parseClaudeResetCredits([]byte(`{}`), now) != nil {
		t.Fatal("omitted capability should remain unknown")
	}
	result := parseClaudeResetCredits([]byte(`{"cedar_ember":{"eligible":true,"grants":[{"id":"g","resets_left":3,"usable_now":true}]}}`), now)
	if result.AvailableCount != 0 {
		t.Fatal("Claude requires a valid next grant")
	}
}

func TestResetCreditsRedemption(t *testing.T) {
	gin.SetMode(gin.TestMode)
	for _, provider := range []string{"codex", "claude"} {
		t.Run(provider, func(t *testing.T) {
			var calls atomic.Int32
			var requests []map[string]string
			outcome := "reset"
			server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
				if r.Header.Get("Authorization") != "Bearer secret-token" {
					t.Error("missing provider auth")
				}
				switch {
				case r.Method == "POST":
					calls.Add(1)
					var body map[string]string
					_ = json.NewDecoder(r.Body).Decode(&body)
					requests = append(requests, body)
					if provider == "codex" {
						if r.URL.Path != "/credits/consume" || r.Header.Get("Chatgpt-Account-Id") != "workspace" || body["credit_id"] != "grant_a" {
							t.Error("incorrect Codex request")
						}
						_, _ = w.Write([]byte(`{"code":"` + outcome + `"}`))
					} else {
						if r.URL.Path != "/api/organizations/org-a/reset_rate_limits" || body["program"] != "cedar_ember" || body["grant_id"] != "grant_a" || r.Header.Get("anthropic-beta") == "" {
							t.Error("incorrect Claude request")
						}
						_, _ = w.Write([]byte(`{"result":"` + outcome + `"}`))
					}
				case r.URL.Path == "/credits":
					_, _ = w.Write([]byte(`{"credits":[]}`))
				case r.URL.Path == "/profile":
					_, _ = w.Write([]byte(`{"organization":{"uuid":"org-a"}}`))
				default:
					_, _ = w.Write([]byte(`{"rate_limit":{"primary_window":{"used_percent":0}},"five_hour":{"utilization":0,"resets_at":null},"cedar_ember":{"eligible":true,"grants":[]}}`))
				}
			}))
			defer server.Close()
			oldCredits, oldUsage, oldClaude, oldProfile, oldBase := codexResetCreditsURL, codexUsageURL, claudeUsageURL, claudeProfileURL, claudeResetBaseURL
			codexResetCreditsURL, codexUsageURL = server.URL+"/credits", server.URL+"/usage"
			claudeUsageURL, claudeProfileURL, claudeResetBaseURL = server.URL+"/usage", server.URL+"/profile", server.URL
			accountQuotaCache = &quotaStore{entries: map[string]AccountQuota{}, inflight: map[string]chan struct{}{}}
			t.Cleanup(func() {
				codexResetCreditsURL, codexUsageURL, claudeUsageURL, claudeProfileURL, claudeResetBaseURL = oldCredits, oldUsage, oldClaude, oldProfile, oldBase
				accountQuotaCache = &quotaStore{entries: map[string]AccountQuota{}, inflight: map[string]chan struct{}{}}
			})
			manager := coreauth.NewManager(nil, nil, nil)
			_, err := manager.Register(context.Background(), &coreauth.Auth{ID: "a", FileName: "a.json", Provider: provider, Metadata: map[string]any{"access_token": "secret-token", "account_id": "workspace"}, Quota: coreauth.QuotaState{Exceeded: true, NextRecoverAt: time.Now().Add(time.Hour)}})
			if err != nil {
				t.Fatal(err)
			}
			h := NewHandlerWithoutConfigFilePath(&config.Config{}, manager)
			requestID := uuid.NewString()
			call := func(confirmed bool) *httptest.ResponseRecorder {
				body, _ := json.Marshal(map[string]any{"auth_id": "a", "credit_id": "grant_a", "request_id": requestID, "confirmed": confirmed})
				rec := httptest.NewRecorder()
				c, _ := gin.CreateTestContext(rec)
				c.Request = httptest.NewRequest("POST", "/quota/reset-credits/consume", strings.NewReader(string(body)))
				h.ConsumeResetCreditV8(c)
				return rec
			}
			if r := call(false); r.Code != 400 || calls.Load() != 0 {
				t.Fatal("unconfirmed request reached provider")
			}
			r := call(true)
			if r.Code != 200 {
				t.Fatalf("consume: %d %s", r.Code, r.Body)
			}
			auth, _ := manager.GetByID("a")
			if auth.Quota.Exceeded {
				t.Fatal("successful reset left routing blocked")
			}
			if cached, ok := accountQuotaCache.get("a"); !ok || cached.ResetCredits == nil {
				t.Fatal("quota not refreshed after reset")
			}
			if provider == "codex" {
				outcome = "already_redeemed"
			} else {
				outcome = "already_used"
			}
			if r = call(true); r.Code != 200 {
				t.Fatalf("retry: %d %s", r.Code, r.Body)
			}
			key := "redeem_request_id"
			if provider == "claude" {
				key = "request_id"
			}
			if requests[0][key] == "" || requests[0][key] != requests[1][key] {
				t.Fatal("retry changed idempotency key")
			}
			// A known refusal must leave routing blocked, even after an earlier reset.
			auth, _ = manager.GetByID("a")
			auth.Quota.Exceeded = true
			auth.Quota.NextRecoverAt = time.Now().Add(time.Hour)
			_, _ = manager.Update(context.Background(), auth)
			outcome = "no_credit"
			if provider == "claude" {
				outcome = "ineligible"
			}
			if r = call(true); r.Code != 200 || !strings.Contains(r.Body.String(), `"outcome":"no_credit"`) {
				t.Fatalf("refusal: %d %s", r.Code, r.Body)
			}
			auth, _ = manager.GetByID("a")
			if !auth.Quota.Exceeded {
				t.Fatal("refusal cleared routing cooldown")
			}
			if provider == "claude" {
				outcome = "cooldown"
				if r = call(true); r.Code != 409 || !strings.Contains(r.Body.String(), `"retry_same_request":false`) {
					t.Fatalf("cooldown: %d %s", r.Code, r.Body)
				}
			}
			outcome = "unexpected"
			if r = call(true); r.Code != 502 {
				t.Fatal("unknown response reported success")
			}
			if _, ok := accountQuotaCache.get("a"); ok {
				t.Fatal("uncertain reset left stale cache")
			}
			auth, _ = manager.GetByID("a")
			auth.Disabled = true
			_, _ = manager.Update(context.Background(), auth)
			before := calls.Load()
			if r = call(true); r.Code != 409 || calls.Load() != before {
				t.Fatal("disabled account spent a reset")
			}
		})
	}
}

func TestResetQuotaCacheSerializesReadsAndMutation(t *testing.T) {
	s := &quotaStore{entries: map[string]AccountQuota{}, inflight: map[string]chan struct{}{}}
	started, finish, readDone := make(chan struct{}), make(chan struct{}), make(chan struct{})
	go func() {
		s.fetchOnce("a", func() AccountQuota { close(started); <-finish; return AccountQuota{Plan: "old"} })
		close(readDone)
	}()
	<-started
	ctx, cancel := context.WithCancel(context.Background())
	cancel()
	if _, err := s.exclusive(ctx, "a"); err == nil {
		t.Fatal("cancelled wait should fail")
	}
	close(finish)
	<-readDone
	release, err := s.exclusive(context.Background(), "a")
	if err != nil {
		t.Fatal(err)
	}
	release(&AccountQuota{Plan: "new"})
	cached, _ := s.get("a")
	if cached.Plan != "new" {
		t.Fatal("old read overwrote new state")
	}
}
