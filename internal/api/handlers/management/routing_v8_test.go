package management

import (
	"context"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"strings"
	"testing"

	"github.com/MoeForge/moego/json"
	"github.com/gin-gonic/gin"
	"github.com/router-for-me/CLIProxyAPI/v8/internal/config"
	fileauth "github.com/router-for-me/CLIProxyAPI/v8/sdk/auth"
	coreauth "github.com/router-for-me/CLIProxyAPI/v8/sdk/cliproxy/auth"
)

func newRoutingTestHandler(t *testing.T) (*Handler, string, string) {
	t.Helper()
	t.Setenv("MANAGEMENT_PASSWORD", "")
	gin.SetMode(gin.TestMode)
	dir := t.TempDir()
	authDir := filepath.Join(dir, "auths")
	if err := os.MkdirAll(authDir, 0o700); err != nil {
		t.Fatal(err)
	}
	configPath := filepath.Join(dir, "config.yaml")
	if err := os.WriteFile(configPath, []byte("# routing test\nrouting:\n  strategy: round-robin\n"), 0o600); err != nil {
		t.Fatal(err)
	}
	store := fileauth.NewFileTokenStore()
	store.SetBaseDir(authDir)
	manager := coreauth.NewManager(store, nil, nil)
	for _, name := range []string{"claude-a.json", "claude-b.json"} {
		path := filepath.Join(authDir, name)
		if err := os.WriteFile(path, []byte(`{"type":"claude"}`), 0o600); err != nil {
			t.Fatal(err)
		}
		if _, err := manager.Register(context.Background(), &coreauth.Auth{
			ID: name, FileName: name, Provider: "claude",
			Attributes: map[string]string{"path": path},
			Metadata:   map[string]any{"type": "claude"},
		}); err != nil {
			t.Fatal(err)
		}
	}
	cfg := &config.Config{AuthDir: authDir}
	cfg.Routing.Strategy = "round-robin"
	return NewHandler(cfg, configPath, manager), configPath, authDir
}

func routingRequest(t *testing.T, h *Handler, method, body string) *httptest.ResponseRecorder {
	t.Helper()
	rec := httptest.NewRecorder()
	ctx, _ := gin.CreateTestContext(rec)
	ctx.Request = httptest.NewRequest(method, "/v8/management/routing", strings.NewReader(body))
	ctx.Request.Header.Set("Content-Type", "application/json")
	if method == http.MethodGet {
		h.GetRoutingV8(ctx)
	} else {
		h.PutRoutingV8(ctx)
	}
	return rec
}

func readAuthFile(t *testing.T, authDir, name string) map[string]any {
	t.Helper()
	raw, err := os.ReadFile(filepath.Join(authDir, name))
	if err != nil {
		t.Fatal(err)
	}
	var data map[string]any
	if err := json.Unmarshal(raw, &data); err != nil {
		t.Fatal(err)
	}
	return data
}

func TestRoutingV8AppliesDraft(t *testing.T) {
	h, configPath, authDir := newRoutingTestHandler(t)

	rec := routingRequest(t, h, http.MethodPut, `{"strategy":"fill-first","session_affinity":true,
		"accounts":[{"name":"claude-a.json","priority":2,"weight":3},{"name":"claude-b.json","priority":1}]}`)
	if rec.Code != http.StatusOK {
		t.Fatalf("apply: %d %s", rec.Code, rec.Body)
	}

	cfgText, _ := os.ReadFile(configPath)
	// Session affinity is on by default, so true needs no key of its own.
	if parsed, err := config.ParseConfigBytes(cfgText); err != nil || !strings.Contains(string(cfgText), "fill-first") || !parsed.Routing.SessionAffinity || !strings.Contains(string(cfgText), "# routing test") {
		t.Fatalf("config.yaml after apply:\n%s", cfgText)
	}
	a := readAuthFile(t, authDir, "claude-a.json")
	if a["priority"] != float64(2) || a["weight"] != float64(3) {
		t.Fatalf("claude-a.json = %v", a)
	}
	if got, _ := h.authManager.GetByID("claude-a.json"); got == nil || got.Attributes["priority"] != "2" {
		t.Fatalf("runtime priority not synced: %+v", got)
	}

	get := routingRequest(t, h, http.MethodGet, "")
	if !strings.Contains(get.Body.String(), `"strategy":"fill-first"`) || !strings.Contains(get.Body.String(), `"session_affinity":true`) {
		t.Fatalf("get: %s", get.Body)
	}
}

func TestRoutingV8RejectsWholeDraftOnAnyError(t *testing.T) {
	for _, tc := range []struct {
		name, body string
		status     int
	}{
		{"weight too large", `{"strategy":"fill-first","accounts":[{"name":"claude-a.json","priority":5},{"name":"claude-b.json","weight":2000000}]}`, http.StatusBadRequest},
		{"unknown account", `{"strategy":"fill-first","accounts":[{"name":"claude-a.json","priority":5},{"name":"nope.json","priority":1}]}`, http.StatusNotFound},
		{"bad strategy", `{"strategy":"random","accounts":[{"name":"claude-a.json","priority":5}]}`, http.StatusBadRequest},
		{"duplicate account", `{"accounts":[{"name":"claude-a.json","priority":5},{"name":"claude-a.json","priority":1}]}`, http.StatusBadRequest},
	} {
		t.Run(tc.name, func(t *testing.T) {
			h, configPath, authDir := newRoutingTestHandler(t)
			rec := routingRequest(t, h, http.MethodPut, tc.body)
			if rec.Code != tc.status {
				t.Fatalf("status = %d, want %d: %s", rec.Code, tc.status, rec.Body)
			}
			cfgText, _ := os.ReadFile(configPath)
			if strings.Contains(string(cfgText), "fill-first") {
				t.Fatalf("config changed despite rejected draft:\n%s", cfgText)
			}
			if _, ok := readAuthFile(t, authDir, "claude-a.json")["priority"]; ok {
				t.Fatal("claude-a.json changed despite rejected draft")
			}
		})
	}
}

func TestRoutingQuotaDistributionPersistence(t *testing.T) {
	h, path, _ := newRoutingTestHandler(t)
	for _, window := range []string{"5h", "weekly", "both", ""} {
		rec := routingRequest(t, h, http.MethodPut, `{"quota_weight_window":"`+window+`"}`)
		if rec.Code != 200 {
			t.Fatalf("%d %s", rec.Code, rec.Body)
		}
		saved, err := config.LoadConfig(path)
		if err != nil || saved.Routing.QuotaWeightWindow != window {
			t.Fatalf("%v %v", saved, err)
		}
		rec = routingRequest(t, h, http.MethodGet, "")
		var body map[string]any
		if err := json.Unmarshal(rec.Body.Bytes(), &body); err != nil || body["quota_weight_window"] != window {
			t.Fatal(rec.Body)
		}
	}
	before, _ := os.ReadFile(path)
	rec := routingRequest(t, h, http.MethodPut, `{"quota_weight_window":"monthly","strategy":"fill-first"}`)
	after, _ := os.ReadFile(path)
	if rec.Code != 400 || string(before) != string(after) {
		t.Fatalf("invalid draft persisted: %d", rec.Code)
	}
}
