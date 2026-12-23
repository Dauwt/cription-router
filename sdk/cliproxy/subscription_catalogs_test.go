package cliproxy

import (
	"context"
	"errors"
	"io"
	"net/http"
	"slices"
	"strings"
	"testing"
	"time"

	"github.com/router-for-me/CLIProxyAPI/v8/internal/modeldiscovery"
	"github.com/router-for-me/CLIProxyAPI/v8/internal/registry"
	coreauth "github.com/router-for-me/CLIProxyAPI/v8/sdk/cliproxy/auth"
	"github.com/router-for-me/CLIProxyAPI/v8/sdk/config"
)

type subscriptionTestTransport func(*http.Request) (*http.Response, error)

func (f subscriptionTestTransport) RoundTrip(req *http.Request) (*http.Response, error) {
	return f(req)
}

func TestSubscriptionCatalogPublishesOpus56ForEntitledAccount(t *testing.T) {
	ctx := coreauth.WithSkipPersist(t.Context())
	settings := &config.Config{}
	manager := coreauth.NewManager(nil, nil, nil)
	s := &Service{cfg: settings, coreManager: manager}
	reg := registry.GetGlobalRegistry()
	register := func(id, organization string) *coreauth.Auth {
		t.Helper()
		auth, err := manager.Register(ctx, &coreauth.Auth{ID: id, Provider: "claude", Status: coreauth.StatusActive, Metadata: map[string]any{
			"access_token": "fixture-" + id, "organization_uuid": organization,
		}})
		if err != nil {
			t.Fatal(err)
		}
		t.Cleanup(func() { reg.UnregisterClient(id) })
		s.completeModelRegistrationForAuth(ctx, auth)
		return auth
	}
	opus := "claude-opus-5-6"
	haiku := "claude-haiku-4-5-20251001"
	a := register(t.Name()+"-a", "01234567-89ab-cdef-0123-456789abcdef")
	b := register(t.Name()+"-b", "00000000-89ab-cdef-0123-456789abcdef")
	transport := subscriptionTestTransport(func(req *http.Request) (*http.Response, error) {
		models := `{"id":"claude-haiku-4-5-20251001"}`
		if strings.Contains(req.URL.Path, "01234567") {
			models += `,{"id":"claude-opus-5-6","name":"Opus 5.6","runtime":{"max_input_tokens":1000000}}`
		}
		return &http.Response{StatusCode: http.StatusOK,
			Body: io.NopCloser(strings.NewReader(`{"model_selector_config":[{"models":[` + models + `]}]}`))}, nil
	})
	r := &subscriptionCatalogRefresher{service: s, fetch: func(ctx context.Context, _ *config.Config, auth *coreauth.Auth) (*modeldiscovery.Catalog, error) {
		return modeldiscovery.FetchClaude(ctx, &http.Client{Transport: transport}, "test-token", auth.Metadata["organization_uuid"].(string))
	}}
	delay := time.Minute
	manager.MarkResult(ctx, coreauth.Result{
		AuthID: a.ID, Provider: a.Provider, Model: haiku, RetryAfter: &delay,
		Error: &coreauth.Error{HTTPStatus: http.StatusTooManyRequests, Message: "rate limited"},
	})
	if !reg.IsModelQuotaExceededForClient(a.ID, haiku) {
		t.Fatal("fixture did not record a model quota limit")
	}
	for _, auth := range []*coreauth.Auth{a, b} {
		if err := r.refresh(ctx, settings, auth); err != nil {
			t.Fatal(err)
		}
	}
	if !reg.ClientSupportsModel(a.ID, opus) || reg.ClientSupportsModel(b.ID, opus) {
		t.Fatal("Opus should be routable only through the account offering it")
	}
	if !reg.IsModelQuotaExceededForClient(a.ID, haiku) {
		t.Fatal("discovery cleared quota state for a route that remained available")
	}
	if !slices.ContainsFunc(reg.GetAvailableModels("claude"), func(m map[string]any) bool { return m["id"] == opus }) {
		t.Fatal("Opus is absent from the model list")
	}
	// A temporary upstream error keeps the previous account catalog.
	r.fetch = func(context.Context, *config.Config, *coreauth.Auth) (*modeldiscovery.Catalog, error) {
		return nil, errors.New("temporary failure")
	}
	if err := r.refresh(ctx, settings, a); err == nil || !reg.ClientSupportsModel(a.ID, opus) {
		t.Fatal("a temporary failure should keep the last successful model list")
	}
	// An explicit custom source uses the provider catalog in place of discovery.
	custom := *settings
	custom.Models.ClaudeCatalog = "/catalogs/claude.json"
	if subscriptionDiscoveryEnabled(&custom, a) {
		t.Fatal("custom Claude source should disable first-party discovery")
	}
}

func TestSubscriptionCatalogDiscardsReplacedCredentials(t *testing.T) {
	ctx := coreauth.WithSkipPersist(t.Context())
	manager := coreauth.NewManager(nil, nil, nil)
	s := &Service{cfg: &config.Config{}, coreManager: manager}
	a, err := manager.Register(ctx, &coreauth.Auth{ID: t.Name(), Provider: "claude", Status: coreauth.StatusActive,
		Metadata: map[string]any{"access_token": "before", "account_uuid": "account-a"}})
	if err != nil {
		t.Fatal(err)
	}
	r := &subscriptionCatalogRefresher{service: s, fetch: func(context.Context, *config.Config, *coreauth.Auth) (*modeldiscovery.Catalog, error) {
		_, _, err := manager.Modify(ctx, a.ID, a.RegistrationEpoch, func(current *coreauth.Auth) error {
			current.Metadata["access_token"] = "after"
			current.Metadata["account_uuid"] = "account-b"
			return nil
		})
		return nil, err
	}}
	if err := r.refresh(ctx, s.currentConfig(), a); !errors.Is(err, errSubscriptionCatalogSuperseded) {
		t.Fatalf("want superseded discovery, got %v", err)
	}
	current, _ := manager.GetByID(a.ID)
	if current.SubscriptionCatalog != nil || !canFetchSubscriptionCatalog(current, time.Now()) {
		t.Fatal("new credential inherited the stale catalog or is no longer eligible")
	}
}

func TestSubscriptionCatalogRetryDelayBacksOff(t *testing.T) {
	for failures, want := range []time.Duration{30 * time.Second, time.Minute, 2 * time.Minute, 4 * time.Minute, 5 * time.Minute, 5 * time.Minute} {
		if got := subscriptionCatalogRetryDelay(failures); got != want {
			t.Fatalf("failures=%d: delay %s, want %s", failures, got, want)
		}
	}
	if got := subscriptionCatalogRetryDelay(1000); got != subscriptionCatalogRetryMax {
		t.Fatalf("delay is not capped: %s", got)
	}
}

func TestSubscriptionCatalogRetriesFailedDiscoverySoon(t *testing.T) {
	ctx := coreauth.WithSkipPersist(t.Context())
	settings := &config.Config{}
	manager := coreauth.NewManager(nil, nil, nil)
	s := &Service{cfg: settings, coreManager: manager}
	id := t.Name()
	if _, err := manager.Register(ctx, &coreauth.Auth{ID: id, Provider: "claude", Status: coreauth.StatusActive,
		Metadata: map[string]any{"access_token": "fixture-" + id}}); err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { registry.GetGlobalRegistry().UnregisterClient(id) })
	fail := true
	r := &subscriptionCatalogRefresher{service: s, wake: make(chan struct{}, 1),
		fetch: func(context.Context, *config.Config, *coreauth.Auth) (*modeldiscovery.Catalog, error) {
			if fail {
				return nil, errors.New("network is unreachable")
			}
			return modeldiscovery.FetchClaude(ctx, &http.Client{Transport: subscriptionTestTransport(func(*http.Request) (*http.Response, error) {
				return &http.Response{StatusCode: http.StatusOK, Body: io.NopCloser(strings.NewReader(
					`{"model_selector_config":[{"models":[{"id":"claude-opus-5-6"}]}]}`))}, nil
			})}, "test-token", "")
		}}
	attempts := make(map[string]subscriptionCatalogAttempt)
	for want := 1; want <= 2; want++ {
		before := time.Now()
		r.refreshDue(ctx, attempts)
		attempt := attempts[id]
		if attempt.failures != want || attempt.next.Sub(before) > subscriptionCatalogRetryDelay(want-1)+time.Second {
			t.Fatalf("attempt %d: failures=%d next in %s", want, attempt.failures, attempt.next.Sub(before))
		}
		attempt.next = time.Time{}
		attempts[id] = attempt
	}
	fail = false
	r.refreshDue(ctx, attempts)
	if attempts[id].failures != 0 || !registry.GetGlobalRegistry().ClientSupportsModel(id, "claude-opus-5-6") {
		t.Fatal("successful discovery should reset the backoff and publish the account catalog")
	}
}
