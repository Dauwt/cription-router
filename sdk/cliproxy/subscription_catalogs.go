package cliproxy

import (
	"context"
	"errors"
	"strings"
	"sync"
	"time"

	"github.com/router-for-me/CLIProxyAPI/v8/internal/modeldiscovery"
	"github.com/router-for-me/CLIProxyAPI/v8/internal/registry"
	"github.com/router-for-me/CLIProxyAPI/v8/internal/runtime/executor/helps"
	coreauth "github.com/router-for-me/CLIProxyAPI/v8/sdk/cliproxy/auth"
	"github.com/router-for-me/CLIProxyAPI/v8/sdk/config"
	log "github.com/sirupsen/logrus"
	"golang.org/x/sync/errgroup"
)

const subscriptionCatalogWorkers = 4

// Failed discovery backs off from a short first retry, so an account recovers
// quickly when the router starts before the network is up.
var (
	subscriptionCatalogRetryMin = 30 * time.Second
	subscriptionCatalogRetryMax = 5 * time.Minute
)

var errSubscriptionCatalogSuperseded = errors.New("subscription catalog refresh superseded")

type subscriptionCatalogRefresher struct {
	coreauth.NoopHook
	service *Service
	cancel  context.CancelFunc
	done    chan struct{}
	wake    chan struct{}
	fetch   func(context.Context, *config.Config, *coreauth.Auth) (*modeldiscovery.Catalog, error)
}

type subscriptionCatalogAttempt struct {
	epoch, version uint64
	proxyURL       string
	next           time.Time
	failures       int
}

func (s *Service) startSubscriptionCatalogs(ctx context.Context) {
	if s.coreManager == nil || registry.LocalModelCatalogs() {
		return
	}
	ctx, cancel := context.WithCancel(ctx)
	r := &subscriptionCatalogRefresher{
		service: s, cancel: cancel, done: make(chan struct{}), wake: make(chan struct{}, 1),
		fetch: s.fetchSubscriptionCatalog,
	}
	removeHook := s.coreManager.AddHook(r)
	s.cfgMu.Lock()
	s.subscriptionCatalogs = r
	s.cfgMu.Unlock()
	go func() {
		defer close(r.done)
		defer removeHook()
		r.run(ctx)
	}()
}

func (r *subscriptionCatalogRefresher) signal() {
	select {
	case r.wake <- struct{}{}:
	default:
	}
}

func (s *Service) signalSubscriptionCatalogs() {
	s.cfgMu.RLock()
	r := s.subscriptionCatalogs
	s.cfgMu.RUnlock()
	if r != nil {
		r.signal()
	}
}

func (r *subscriptionCatalogRefresher) OnAuthRegistered(ctx context.Context, auth *coreauth.Auth) {
	r.OnAuthUpdated(ctx, auth)
}

func (r *subscriptionCatalogRefresher) OnAuthUpdated(_ context.Context, auth *coreauth.Auth) {
	if auth != nil && (auth.Provider == "claude" || auth.Provider == "codex") {
		r.signal()
	}
}

func (r *subscriptionCatalogRefresher) run(ctx context.Context) {
	ticker := time.NewTicker(time.Minute)
	defer ticker.Stop()
	attempts := make(map[string]subscriptionCatalogAttempt)
	for ctx.Err() == nil {
		r.refreshDue(ctx, attempts)
		select {
		case <-ctx.Done():
			return
		case <-r.wake:
		case <-ticker.C:
		}
	}
}

// A batch has bounded concurrency and each HTTP request has its own deadline.
// Hooks coalesce during a batch, and manager updates never wait for the network.
func (r *subscriptionCatalogRefresher) refreshDue(ctx context.Context, attempts map[string]subscriptionCatalogAttempt) {
	cfg := r.service.currentConfig()
	now := time.Now()
	seen := make(map[string]bool)
	type job struct {
		auth    *coreauth.Auth
		attempt subscriptionCatalogAttempt
	}
	var jobs []job
	for _, provider := range []string{"claude", "codex"} {
		for _, id := range r.service.coreManager.IDsByProvider(provider) {
			auth, exists := r.service.coreManager.GetByID(id)
			if !exists || !subscriptionDiscoveryEnabled(cfg, auth) || !canFetchSubscriptionCatalog(auth, now) {
				continue
			}
			seen[id] = true
			attempt := subscriptionCatalogAttempt{
				epoch: auth.RegistrationEpoch, version: auth.CredentialVersion, proxyURL: subscriptionCatalogProxy(cfg, auth),
			}
			previous := attempts[id]
			if previous.epoch == attempt.epoch && previous.version == attempt.version &&
				previous.proxyURL == attempt.proxyURL {
				if now.Before(previous.next) {
					continue
				}
				attempt.failures = previous.failures
			}
			jobs = append(jobs, job{auth, attempt})
		}
	}
	for id := range attempts {
		if !seen[id] {
			delete(attempts, id)
		}
	}
	var group errgroup.Group
	group.SetLimit(subscriptionCatalogWorkers)
	var resultsMu sync.Mutex
	for _, job := range jobs {
		if ctx.Err() != nil {
			break
		}
		group.Go(func() error {
			if ctx.Err() != nil {
				return nil
			}
			delay := registry.ModelsRefreshInterval
			err := r.refresh(ctx, cfg, job.auth)
			switch {
			case errors.Is(err, errSubscriptionCatalogSuperseded):
				// The next pass must use the current account and configuration.
				r.signal()
				return nil
			case err != nil:
				delay = subscriptionCatalogRetryDelay(job.attempt.failures)
				job.attempt.failures++
				log.WithField("provider", job.auth.Provider).WithError(err).Debug("subscription model discovery failed")
			default:
				job.attempt.failures = 0
			}
			job.attempt.next = time.Now().Add(delay)
			resultsMu.Lock()
			attempts[job.auth.ID] = job.attempt
			resultsMu.Unlock()
			return nil
		})
	}
	_ = group.Wait()
}

func subscriptionCatalogRetryDelay(failures int) time.Duration {
	delay := subscriptionCatalogRetryMin
	for i := 0; i < failures && delay < subscriptionCatalogRetryMax; i++ {
		delay *= 2
	}
	return min(delay, subscriptionCatalogRetryMax)
}

func subscriptionDiscoveryEnabled(cfg *config.Config, auth *coreauth.Auth) bool {
	if auth == nil || auth.AuthKind() != coreauth.AuthKindOAuth || registry.LocalModelCatalogs() ||
		(cfg != nil && cfg.Home.Enabled) || strings.TrimSpace(auth.Attributes[coreauth.AttributeAPIKey]) != "" {
		return false
	}
	base := strings.TrimRight(strings.TrimSpace(auth.Attributes["base_url"]), "/")
	switch auth.Provider {
	case "claude":
		return (cfg == nil || cfg.Models.ClaudeCatalog == "") && (base == "" || base == "https://api.anthropic.com")
	case "codex":
		return !coreauth.IsCodexUseSIWC(auth) && (cfg == nil || cfg.Models.CodexRoutingCatalog == "") &&
			(base == "" || base == "https://chatgpt.com/backend-api/codex")
	}
	return false
}

func canFetchSubscriptionCatalog(auth *coreauth.Auth, now time.Time) bool {
	if auth == nil || auth.Disabled || auth.Status == coreauth.StatusDisabled || !auth.HasValidAccessToken(now) {
		return false
	}
	token, _ := auth.Metadata["access_token"].(string)
	return strings.TrimSpace(token) != "" && auth.RejectedAccessToken != token
}

func subscriptionCatalogProxy(cfg *config.Config, auth *coreauth.Auth) string {
	if auth.ProxyURL != "" || cfg == nil {
		return auth.ProxyURL
	}
	return cfg.ProxyURL
}

func (s *Service) fetchSubscriptionCatalog(ctx context.Context, cfg *config.Config, auth *coreauth.Auth) (*modeldiscovery.Catalog, error) {
	ctx = s.coreManager.WithAuthTransport(ctx, auth)
	client := helps.NewProxyAwareHTTPClient(ctx, cfg, auth, 0)
	token, _ := auth.Metadata["access_token"].(string)
	switch auth.Provider {
	case "claude":
		organization, _ := auth.Metadata["organization_uuid"].(string)
		return modeldiscovery.FetchClaude(ctx, client, strings.TrimSpace(token), strings.TrimSpace(organization))
	case "codex":
		account, _ := auth.Metadata["account_id"].(string)
		return modeldiscovery.FetchCodex(ctx, client, strings.TrimSpace(token), strings.TrimSpace(account))
	default:
		return nil, errors.New("provider does not support subscription model discovery")
	}
}

func (r *subscriptionCatalogRefresher) refresh(ctx context.Context, cfg *config.Config, auth *coreauth.Auth) error {
	catalog, err := r.fetch(ctx, cfg, auth)
	if err != nil {
		return err
	}
	var unchanged bool
	s := r.service
	updated, committed, err := s.coreManager.Modify(coreauth.WithSkipPersist(ctx), auth.ID, auth.RegistrationEpoch, func(current *coreauth.Auth) error {
		currentConfig := s.currentConfig()
		if ctx.Err() != nil || current.CredentialVersion != auth.CredentialVersion ||
			subscriptionCatalogProxy(currentConfig, current) != subscriptionCatalogProxy(cfg, auth) ||
			!current.SameSubscriptionAccount(auth) || !canFetchSubscriptionCatalog(current, time.Now()) ||
			!subscriptionDiscoveryEnabled(currentConfig, current) {
			return errSubscriptionCatalogSuperseded
		}
		if current.SubscriptionCatalog.Equal(catalog) {
			unchanged = true
			return errSubscriptionCatalogSuperseded
		}
		current.SubscriptionCatalog = catalog
		return nil
	})
	if unchanged {
		return nil
	}
	if err != nil {
		return err
	}
	if !committed {
		return errSubscriptionCatalogSuperseded
	}
	s.completeModelRegistrationForAuth(ctx, updated)
	return nil
}
