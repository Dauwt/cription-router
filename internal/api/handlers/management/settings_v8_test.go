package management

import (
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"strings"
	"testing"

	"github.com/gin-gonic/gin"
	"github.com/router-for-me/CLIProxyAPI/v8/internal/config"
)

func newSettingsHandler(t *testing.T, secret string) (*Handler, string) {
	t.Helper()
	t.Setenv("MANAGEMENT_PASSWORD", "")
	gin.SetMode(gin.TestMode)
	path := filepath.Join(t.TempDir(), "config.yaml")
	if err := os.WriteFile(path, []byte("# settings test\nport: 8317\nmanagement:\n  secret-key: \""+secret+"\"\n"), 0o600); err != nil {
		t.Fatal(err)
	}
	cfg := &config.Config{}
	cfg.Port = 8317
	cfg.RemoteManagement.SecretKey = secret
	return NewHandler(cfg, path, nil), path
}

func settingsCall(t *testing.T, h *Handler, method, path, body string) *httptest.ResponseRecorder {
	t.Helper()
	rec := httptest.NewRecorder()
	ctx, _ := gin.CreateTestContext(rec)
	ctx.Request = httptest.NewRequest(method, path, strings.NewReader(body))
	ctx.Request.Header.Set("Content-Type", "application/json")
	switch {
	case strings.HasSuffix(path, "/password"):
		h.PostPasswordV8(ctx)
	case method == http.MethodPatch:
		h.PatchSettingsV8(ctx)
	default:
		h.GetSettingsV8(ctx)
	}
	return rec
}

func TestSettingsV8PatchSavesAndValidates(t *testing.T) {
	h, path := newSettingsHandler(t, "")

	rec := settingsCall(t, h, http.MethodPatch, "/v8/management/settings",
		`{"api_keys":["  sk-client-0001 ",""],"proxy_url":"socks5://127.0.0.1:1080","request_retry":3,"allow_remote":true,"debug":true,"claude_catalog":" https://example.com/claude.json ","codex_routing_catalog":"/catalogs/codex.json"}`)
	if rec.Code != http.StatusOK {
		t.Fatalf("patch: %d %s", rec.Code, rec.Body)
	}
	saved, _ := os.ReadFile(path)
	for _, want := range []string{
		"# settings test", "sk-client-0001", "socks5://127.0.0.1:1080", "request-retry: 3", "allow-remote: true", "debug: true",
		"claude-catalog: https://example.com/claude.json", "codex-routing-catalog: /catalogs/codex.json",
	} {
		if !strings.Contains(string(saved), want) {
			t.Errorf("config.yaml missing %q:\n%s", want, saved)
		}
	}
	got := settingsCall(t, h, http.MethodGet, "/v8/management/settings", "").Body.String()
	for _, want := range []string{`"api_keys":["sk-client-0001"]`, `"claude_catalog":"https://example.com/claude.json"`, `"codex_routing_catalog":"/catalogs/codex.json"`} {
		if !strings.Contains(got, want) {
			t.Fatalf("get missing %s: %s", want, got)
		}
	}

	for _, bad := range []string{
		`{"proxy_url":"ftp://example.com"}`,
		`{"claude_catalog":"file:///catalogs/models.json"}`,
		`{"codex_routing_catalog":"relative.json"}`,
		`{"request_retry":-1}`,
		`{"max_retry_interval":99999}`,
		`{"api_keys":["short"]}`,
		`{"api_keys":["sk-client-0002","sk-client-0002"]}`,
	} {
		before, _ := os.ReadFile(path)
		if rec := settingsCall(t, h, http.MethodPatch, "/v8/management/settings", bad); rec.Code != http.StatusBadRequest {
			t.Errorf("%s: status %d, want 400", bad, rec.Code)
		}
		if after, _ := os.ReadFile(path); string(after) != string(before) {
			t.Errorf("%s: config changed despite rejection", bad)
		}
	}
}

func TestSettingsV8PasswordChange(t *testing.T) {
	hashed, err := config.HashManagementSecret("old-password")
	if err != nil {
		t.Fatal(err)
	}
	h, path := newSettingsHandler(t, hashed)

	if rec := settingsCall(t, h, http.MethodPost, "/v8/management/settings/password", `{"current":"wrong-one","new":"new-password-1"}`); rec.Code != http.StatusForbidden {
		t.Fatalf("wrong current password: %d", rec.Code)
	}
	if rec := settingsCall(t, h, http.MethodPost, "/v8/management/settings/password", `{"current":"old-password","new":"short"}`); rec.Code != http.StatusBadRequest {
		t.Fatalf("short new password: %d", rec.Code)
	}
	if rec := settingsCall(t, h, http.MethodPost, "/v8/management/settings/password", `{"current":"old-password","new":"new-password-1"}`); rec.Code != http.StatusOK {
		t.Fatalf("change: %d %s", rec.Code, rec.Body)
	}

	saved, _ := os.ReadFile(path)
	if strings.Contains(string(saved), hashed) || strings.Contains(string(saved), "new-password-1") || !strings.Contains(string(saved), "$2") {
		t.Fatalf("config.yaml should hold a new bcrypt hash only:\n%s", saved)
	}
	stored := h.cfg.RemoteManagement.SecretKey
	if !h.authCache.verify(stored, "new-password-1") || h.authCache.verify(stored, "old-password") {
		t.Fatal("new password must work and the old one must not")
	}
}

func TestSettingsV8PasswordWithoutStoredSecret(t *testing.T) {
	h, _ := newSettingsHandler(t, "")
	if rec := settingsCall(t, h, http.MethodPost, "/v8/management/settings/password", `{"current":"x","new":"new-password-1"}`); rec.Code != http.StatusConflict {
		t.Fatalf("expected 409 when only MANAGEMENT_PASSWORD is in use, got %d", rec.Code)
	}
}
