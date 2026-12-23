package cliproxy

import (
	"context"
	"errors"
	"io"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"strings"
	"testing"

	"github.com/MoeForge/moego/ojson"
	"github.com/router-for-me/CLIProxyAPI/v8/internal/auth/copilot"
	"github.com/router-for-me/CLIProxyAPI/v8/internal/modeldiscovery"
	"github.com/router-for-me/CLIProxyAPI/v8/internal/registry"
	coreauth "github.com/router-for-me/CLIProxyAPI/v8/sdk/cliproxy/auth"
	"github.com/router-for-me/CLIProxyAPI/v8/sdk/config"
)

// newModelsRefreshService reads shared catalogs from local files. The returned
// function adds a model to a provider's section, as a newer release would.
func newModelsRefreshService(t *testing.T) (*Service, func(provider, id string)) {
	t.Helper()
	dir, err := filepath.Abs(filepath.Join("..", "..", "internal", "registry", "models"))
	if err != nil {
		t.Fatal(err)
	}
	original := registry.CatalogSources{Catalog: filepath.Join(dir, "models.json"), CodexCatalog: filepath.Join(dir, "codex_client_models.json"), DevinCatalog: filepath.Join(dir, "devin_models.json")}
	raw, err := os.ReadFile(original.Catalog)
	if err != nil {
		t.Fatal(err)
	}
	sources := original
	sources.Catalog = filepath.Join(t.TempDir(), "models.json")
	if err := os.WriteFile(sources.Catalog, raw, 0o600); err != nil {
		t.Fatal(err)
	}
	ctx, cancel := context.WithCancel(context.Background())
	registry.StartModelCatalogUpdaters(ctx, sources, false)
	s := &Service{cfg: &config.Config{}, coreManager: coreauth.NewManager(nil, nil, nil)}
	s.registerModelRefreshCallback()
	t.Cleanup(func() {
		registry.SetModelRefreshCallback(nil)
		cancel()
		if _, err := registry.RefreshModelCatalogsWithPolicy(context.Background(), original, false); err != nil {
			t.Error(err)
		}
	})
	return s, func(provider, id string) {
		t.Helper()
		doc := ojson.NewDoc(raw)
		models := append(registry.GetStaticModelDefinitionsByChannel(provider), &registry.ModelInfo{ID: id})
		if err := doc.Set(provider, models); err != nil {
			t.Fatal(err)
		}
		if err := os.WriteFile(sources.Catalog, doc.Bytes(), 0o600); err != nil {
			t.Fatal(err)
		}
	}
}

func registerModelsRefreshAuth(t *testing.T, s *Service, auth *coreauth.Auth) *coreauth.Auth {
	t.Helper()
	ctx := coreauth.WithSkipPersist(t.Context())
	registered, err := s.coreManager.Register(ctx, auth)
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { registry.GetGlobalRegistry().UnregisterClient(auth.ID) })
	return registered
}

func TestRefreshProviderModelsUpdatesEveryEnabledClaudeAccount(t *testing.T) {
	s, _ := newModelsRefreshService(t)
	const model = "claude-refresh-test-9"
	failing := map[string]bool{}
	s.subscriptionCatalogFetch = func(ctx context.Context, _ *config.Config, auth *coreauth.Auth) (*modeldiscovery.Catalog, error) {
		if failing[auth.ID] {
			return nil, errors.New("temporary failure")
		}
		return modeldiscovery.FetchClaude(ctx, &http.Client{Transport: subscriptionTestTransport(func(*http.Request) (*http.Response, error) {
			return &http.Response{StatusCode: http.StatusOK, Body: io.NopCloser(strings.NewReader(
				`{"model_selector_config":[{"models":[{"id":"` + model + `"}]}]}`))}, nil
		})}, "test-token", "")
	}
	ids := map[string]string{}
	for _, name := range []string{"a", "b", "off"} {
		ids[name] = t.Name() + "-" + name
		registerModelsRefreshAuth(t, s, &coreauth.Auth{ID: ids[name], Provider: "claude", Status: coreauth.StatusActive,
			Disabled: name == "off", Metadata: map[string]any{"access_token": "fixture-" + name}})
	}
	reg := registry.GetGlobalRegistry()
	failing[ids["b"]] = true
	result, err := s.refreshProviderModels(t.Context(), "claude")
	if err != nil || result.Accounts != 2 || result.Refreshed != 1 {
		t.Fatalf("partial refresh = %+v, %v", result, err)
	}
	if !reg.ClientSupportsModel(ids["a"], model) || reg.ClientSupportsModel(ids["b"], model) || reg.ClientSupportsModel(ids["off"], model) {
		t.Fatal("only the account that answered should offer the new model")
	}

	// A closed page cannot interrupt publication.
	failing[ids["b"]] = false
	closed, cancel := context.WithCancel(t.Context())
	cancel()
	if result, err = s.refreshProviderModels(closed, "claude"); err != nil || result.Refreshed != 2 || !reg.ClientSupportsModel(ids["b"], model) {
		t.Fatalf("full refresh = %+v, %v", result, err)
	}

	failing[ids["a"]], failing[ids["b"]] = true, true
	if _, err = s.refreshProviderModels(t.Context(), "claude"); err == nil || !reg.ClientSupportsModel(ids["a"], model) {
		t.Fatalf("a failed refresh must report the error and keep the list: %v", err)
	}
}

func TestRefreshProviderModelsUsesSharedCatalog(t *testing.T) {
	s, release := newModelsRefreshService(t)
	auth := registerModelsRefreshAuth(t, s, &coreauth.Auth{ID: t.Name(), Provider: "xai", Status: coreauth.StatusActive,
		Metadata: map[string]any{"access_token": "fixture"}})
	release("xai", "grok-refresh-test-9")
	result, err := s.refreshProviderModels(t.Context(), "xai")
	if err != nil || result.Refreshed != 1 || !registry.GetGlobalRegistry().ClientSupportsModel(auth.ID, "grok-refresh-test-9") {
		t.Fatalf("refresh = %+v, %v", result, err)
	}
	if _, err := s.refreshProviderModels(t.Context(), "unknown"); err == nil {
		t.Fatal("an unknown provider should not report success")
	}
}

func TestRefreshProviderModelsRefreshesCopilotAccount(t *testing.T) {
	s, release := newModelsRefreshService(t)
	status := http.StatusOK
	s.coreManager.SetRoundTripperProvider(copilotAccountTransport(func(*coreauth.Auth) http.RoundTripper {
		return copilotCatalogTransport(func(req *http.Request) (*http.Response, error) {
			body := `{"data":[{"id":"copilot-refresh-9","model_picker_enabled":true,"policy":{"state":"enabled"},"capabilities":{"type":"chat"},"supported_endpoints":["/chat/completions"]}]}`
			return &http.Response{StatusCode: status, Header: make(http.Header), Body: io.NopCloser(strings.NewReader(body)), Request: req}, nil
		})
	}))
	auth := registerModelsRefreshAuth(t, s, &coreauth.Auth{ID: t.Name(), Provider: copilot.Provider, Status: coreauth.StatusActive,
		Metadata: map[string]any{"access_token": "ok", "base_url": "https://api.business.githubcopilot.com"}})
	release("copilot", "copilot-refresh-9")
	result, err := s.refreshProviderModels(t.Context(), copilot.Provider)
	if err != nil || result.Refreshed != 1 || !registry.GetGlobalRegistry().ClientSupportsModel(auth.ID, "copilot/copilot-refresh-9") {
		t.Fatalf("refresh = %+v, %v", result, err)
	}
	status = http.StatusServiceUnavailable
	if _, err := s.refreshProviderModels(t.Context(), copilot.Provider); err == nil {
		t.Fatal("an upstream failure should be reported")
	}
}

func TestRefreshProviderModelsBypassesFreshAntigravityCache(t *testing.T) {
	resetAntigravityCapabilityCache()
	t.Cleanup(resetAntigravityCapabilityCache)
	s, release := newModelsRefreshService(t)
	const model = "gemini-refresh-test-9"
	body := `{"models":{"other":{}}}`
	server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, _ *http.Request) {
		if body == "" {
			w.WriteHeader(http.StatusServiceUnavailable)
			return
		}
		_, _ = w.Write([]byte(body))
	}))
	t.Cleanup(server.Close)
	auth := registerModelsRefreshAuth(t, s, antigravityTestAuth(t.Name(), server.URL))
	t.Cleanup(s.WaitAntigravityProbes)
	s.completeModelRegistrationForAuth(t.Context(), auth)
	s.WaitAntigravityProbes()

	body = `{"models":{"` + model + `":{}}}`
	release("antigravity", model)
	result, err := s.refreshProviderModels(t.Context(), "antigravity")
	if err != nil || result.Refreshed != 1 || !registry.GetGlobalRegistry().ClientSupportsModel(auth.ID, model) {
		t.Fatalf("refresh = %+v, %v", result, err)
	}
	s.WaitAntigravityProbes()
	body = ""
	if _, err := s.refreshProviderModels(t.Context(), "antigravity"); err == nil || !registry.GetGlobalRegistry().ClientSupportsModel(auth.ID, model) {
		t.Fatalf("a failed probe must be reported and keep the list: %v", err)
	}
}
