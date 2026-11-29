package api

import (
	"net/http"
	"net/http/httptest"
	"os"
	"strings"
	"testing"

	"github.com/MoeForge/moego/json"
	proxyconfig "github.com/router-for-me/CLIProxyAPI/v8/internal/config"
)

func doWebUIRequest(t *testing.T, s *Server, method, path, body, remote, origin, key string) *httptest.ResponseRecorder {
	t.Helper()
	req := httptest.NewRequest(method, path, strings.NewReader(body))
	req.RemoteAddr = remote
	if body != "" {
		req.Header.Set("Content-Type", "application/json")
	}
	if origin != "" {
		req.Header.Set("Origin", origin)
	}
	if key != "" {
		req.Header.Set("Authorization", "Bearer "+key)
	}
	resp := httptest.NewRecorder()
	s.engine.ServeHTTP(resp, req)
	return resp
}

func TestManagementFirstRunSetup(t *testing.T) {
	t.Setenv("MANAGEMENT_PASSWORD", "")
	s := newTestServerWithConfig(t, &proxyconfig.Config{})
	initial := []byte("# keep me\nport: 0\n")
	if err := os.WriteFile(s.configFilePath, initial, 0o600); err != nil {
		t.Fatal(err)
	}
	// Like a real startup: the running config remembers which file version it was parsed from.
	// The management handler rejects configs whose hash no longer matches the file.
	running := s.cfg.CloneForRuntime()
	running.SourceHash = proxyconfig.ComputeSourceHash(initial)
	s.cfg = running
	s.mgmt.SetConfig(running)
	const local = "127.0.0.1:5000"

	resp := doWebUIRequest(t, s, http.MethodGet, managementSetupPath, "", local, "", "")
	var status managementSetupStatus
	if resp.Code != http.StatusOK || json.Unmarshal(resp.Body.Bytes(), &status) != nil || !status.SetupRequired || !status.LocalClient {
		t.Fatalf("initial status: %d %s", resp.Code, resp.Body)
	}
	if resp := doWebUIRequest(t, s, http.MethodGet, "/v8/management/server/server-id", "", local, "", "whatever"); resp.Code != http.StatusNotFound {
		t.Fatalf("management API should be off before setup, got %d", resp.Code)
	}

	for _, tc := range []struct {
		name, body, remote, origin string
		want                       int
	}{
		{"remote client", `{"password":"correct-horse"}`, "192.0.2.4:5000", "", http.StatusForbidden},
		{"cross-site page", `{"password":"correct-horse"}`, local, "https://evil.example", http.StatusForbidden},
		{"short password", `{"password":"short"}`, local, "", http.StatusBadRequest},
		{"not json", `password=correct-horse`, local, "", http.StatusBadRequest},
	} {
		t.Run(tc.name, func(t *testing.T) {
			if resp := doWebUIRequest(t, s, http.MethodPost, managementSetupPath, tc.body, tc.remote, tc.origin, ""); resp.Code != tc.want {
				t.Fatalf("status = %d, want %d: %s", resp.Code, tc.want, resp.Body)
			}
		})
	}

	resp = doWebUIRequest(t, s, http.MethodPost, managementSetupPath, `{"password":"correct-horse"}`, local, "http://example.com", "")
	if resp.Code != http.StatusOK || json.Unmarshal(resp.Body.Bytes(), &status) != nil || !status.ManagementEnabled || status.SetupRequired {
		t.Fatalf("setup: %d %s", resp.Code, resp.Body)
	}

	written, err := os.ReadFile(s.configFilePath)
	if err != nil {
		t.Fatal(err)
	}
	if text := string(written); !strings.Contains(text, "# keep me") || !strings.Contains(text, "secret-key: $2") || strings.Contains(text, "correct-horse") {
		t.Fatalf("config.yaml after setup:\n%s", text)
	}

	if resp := doWebUIRequest(t, s, http.MethodGet, "/v8/management/server/server-id", "", local, "", "correct-horse"); resp.Code != http.StatusOK {
		t.Fatalf("management API with new password: %d %s", resp.Code, resp.Body)
	}
	if resp := doWebUIRequest(t, s, http.MethodGet, "/v8/management/server/server-id", "", local, "", "wrong-password"); resp.Code != http.StatusUnauthorized {
		t.Fatalf("management API with wrong password: %d", resp.Code)
	}
	resp = doWebUIRequest(t, s, http.MethodGet, "/v8/management/server/info", "", local, "", "correct-horse")
	var info struct {
		Version   string `json:"version"`
		StartedAt string `json:"started_at"`
	}
	if resp.Code != http.StatusOK || json.Unmarshal(resp.Body.Bytes(), &info) != nil || info.Version == "" || info.StartedAt == "" {
		t.Fatalf("server info: %d %s", resp.Code, resp.Body)
	}
	if resp := doWebUIRequest(t, s, http.MethodGet, "/v8/management/server/info", "", local, "", ""); resp.Code != http.StatusUnauthorized {
		t.Fatalf("server info must require the management key, got %d", resp.Code)
	}
	if resp := doWebUIRequest(t, s, http.MethodPost, managementSetupPath, `{"password":"another-pass"}`, local, "", ""); resp.Code != http.StatusConflict {
		t.Fatalf("second setup should conflict, got %d", resp.Code)
	}
}

func TestWebUIRoutes(t *testing.T) {
	s := newTestServer(t)
	if resp := doWebUIRequest(t, s, http.MethodGet, "/ui", "", "127.0.0.1:1", "", ""); resp.Code != http.StatusMovedPermanently || resp.Header().Get("Location") != "/ui/" {
		t.Fatalf("/ui redirect: %d %v", resp.Code, resp.Header())
	}
	for _, path := range []string{"/ui/", "/ui/accounts", "/ui/routing/rules"} {
		resp := doWebUIRequest(t, s, http.MethodGet, path, "", "127.0.0.1:1", "", "")
		if resp.Code != http.StatusOK || !strings.Contains(resp.Header().Get("Content-Type"), "text/html") {
			t.Fatalf("%s: %d %v", path, resp.Code, resp.Header())
		}
	}
	if resp := doWebUIRequest(t, s, http.MethodGet, "/ui/assets/missing.js", "", "127.0.0.1:1", "", ""); resp.Code != http.StatusNotFound {
		t.Fatalf("missing asset: %d", resp.Code)
	}

	cfg := s.cfg.CloneForRuntime()
	cfg.RemoteManagement.DisableControlPanel = true
	s.cfg = cfg
	if resp := doWebUIRequest(t, s, http.MethodGet, "/ui/", "", "127.0.0.1:1", "", ""); resp.Code != http.StatusNotFound {
		t.Fatalf("disable-control-panel should hide /ui/, got %d", resp.Code)
	}
}
