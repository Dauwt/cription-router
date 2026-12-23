package cliproxy

import (
	"context"
	"errors"
	"strings"
	"sync"
	"time"

	"github.com/router-for-me/CLIProxyAPI/v8/internal/auth/copilot"
	"github.com/router-for-me/CLIProxyAPI/v8/internal/registry"
	coreauth "github.com/router-for-me/CLIProxyAPI/v8/sdk/cliproxy/auth"
	log "github.com/sirupsen/logrus"
	"golang.org/x/sync/errgroup"
)

const providerModelsRefreshTimeout = 20 * time.Second

var (
	errModelsRefreshSignIn      = errors.New("the account's sign-in has expired")
	errModelsRefreshUnavailable = errors.New("the provider did not return a model list")
	errModelsRefreshBusy        = errors.New("the account changed during the refresh")
)

// refreshProviderModels reloads the provider's catalog, then the model list of
// each enabled account. Failed accounts keep their last successful list.
func (s *Service) refreshProviderModels(ctx context.Context, provider string) (registry.ProviderModelsRefresh, error) {
	provider = strings.ToLower(strings.TrimSpace(provider))
	result := registry.ProviderModelsRefresh{Provider: provider}
	if s == nil || s.coreManager == nil {
		return result, errors.New("core auth manager unavailable")
	}
	cfg := s.currentConfig()
	if cfg != nil && cfg.Home.Enabled {
		return result, errors.New("models are managed by Home")
	}
	if len(registry.GetStaticModelDefinitionsByChannel(provider)) == 0 {
		return result, errors.New("this provider does not support refreshing models")
	}
	// A closed browser tab must not leave a new catalog committed but unpublished.
	ctx = context.WithoutCancel(ctx)

	// Copilot and Antigravity match account models against the shared catalog,
	// so it must be current before their accounts are refreshed.
	catalogCtx, cancel := context.WithTimeout(ctx, providerModelsRefreshTimeout)
	catalogs, errCatalogs := registry.RefreshModelCatalogs(catalogCtx)
	cancel()
	if errCatalogs != nil {
		log.WithError(errCatalogs).Debug("model catalog refresh was incomplete")
	}
	catalogSkipped, errCatalog := providerCatalogOutcome(catalogs, provider)

	var mu sync.Mutex
	var firstErr error
	var group errgroup.Group
	group.SetLimit(subscriptionCatalogWorkers)
	for _, id := range s.coreManager.IDsByProvider(provider) {
		auth, ok := s.coreManager.GetByID(id)
		if !ok || auth.Disabled || auth.Status == coreauth.StatusDisabled {
			continue
		}
		result.Accounts++
		group.Go(func() error {
			err := s.refreshAccountModels(ctx, id, catalogSkipped, errCatalog)
			mu.Lock()
			defer mu.Unlock()
			if err == nil {
				result.Refreshed++
				return nil
			}
			log.WithField("provider", provider).WithError(err).Warn("account model refresh failed")
			if firstErr == nil {
				firstErr = err
			}
			return nil
		})
	}
	_ = group.Wait()
	if result.Accounts == 0 {
		return result, errors.New("no enabled accounts to refresh")
	}
	if result.Refreshed == 0 {
		return result, firstErr
	}
	return result, nil
}

// providerCatalogOutcome picks the catalog that supplies the provider's models.
func providerCatalogOutcome(result registry.CatalogRefreshResult, provider string) (skipped bool, err error) {
	name := map[string]string{"claude": "claude-catalog", "codex": "codex-routing-catalog", "devin": "devin-catalog"}[provider]
	status, ok := result.Catalogs[name]
	if !ok || (status.Skipped && provider != "devin") {
		status = result.Catalogs["catalog"]
	}
	switch {
	case status.Error != "":
		return false, errors.New("the model catalog could not be loaded")
	case !status.Refreshed && !status.Skipped:
		return false, errModelsRefreshUnavailable
	}
	return status.Skipped, nil
}

func (s *Service) refreshAccountModels(ctx context.Context, id string, catalogSkipped bool, errCatalog error) error {
	auth, ok := s.coreManager.GetByID(id)
	if !ok {
		return errModelsRefreshBusy
	}
	switch {
	case subscriptionDiscoveryEnabled(s.currentConfig(), auth):
		return s.refreshSubscriptionModels(ctx, id)
	case auth.Provider == copilot.Provider && !s.copilotPluginExecutes():
		if errCatalog != nil {
			return errCatalog
		}
		return s.refreshCopilotModels(ctx, auth)
	case auth.Provider == "antigravity":
		if errCatalog != nil {
			return errCatalog
		}
		return s.refreshAntigravityAccountModels(ctx, auth)
	case errCatalog != nil:
		return errCatalog
	case catalogSkipped:
		return errors.New("online model catalogs are turned off")
	}
	// A periodic refresh may have loaded this catalog and still be publishing it.
	return s.publishAccountModels(ctx, id)
}

// publishAccountModels registers the account's current models. A concurrent
// background registration can supersede an attempt, so retry from fresh state:
// success must mean that the new list is in use.
func (s *Service) publishAccountModels(ctx context.Context, id string) error {
	for range 5 {
		auth, ok := s.latestAuthForModelRegistration(id)
		if !ok || auth.Disabled {
			return errModelsRefreshBusy
		}
		if s.registerModelsForAuthWithCache(ctx, auth, nil) {
			s.reconcileRegisteredModelStates(ctx, auth)
			s.coreManager.RefreshSchedulerEntry(id)
			return nil
		}
	}
	return errModelsRefreshBusy
}

func (s *Service) refreshSubscriptionModels(ctx context.Context, id string) error {
	r := &subscriptionCatalogRefresher{service: s, fetch: s.fetchSubscriptionCatalog}
	if s.subscriptionCatalogFetch != nil {
		r.fetch = s.subscriptionCatalogFetch
	}
	// A token rotation can overtake the request; retry once with the new token.
	for range 2 {
		auth, ok := s.coreManager.GetByID(id)
		if !ok {
			return errModelsRefreshBusy
		}
		if !canFetchSubscriptionCatalog(auth, time.Now()) {
			return errModelsRefreshSignIn
		}
		err := r.refresh(ctx, s.currentConfig(), auth)
		if err == nil {
			return s.publishAccountModels(ctx, id)
		}
		if !errors.Is(err, errSubscriptionCatalogSuperseded) {
			return err
		}
	}
	return errModelsRefreshBusy
}

func (s *Service) refreshCopilotModels(ctx context.Context, auth *coreauth.Auth) error {
	identity := copilotCatalogIdentityFor(auth)
	if !auth.HasValidAccessToken(time.Now()) || !copilot.TrustedAPI(identity.base) {
		return errModelsRefreshSignIn
	}
	fetchCtx, cancel := context.WithTimeout(ctx, providerModelsRefreshTimeout)
	defer cancel()
	r := &copilotCatalogRefresher{service: s}
	err := r.fetch(&copilotCatalogJob{ctx: fetchCtx, cancel: cancel, auth: auth, identity: identity})
	if err != nil && !errors.Is(err, errCopilotCatalogSuperseded) {
		return err
	}
	current, ok := s.coreManager.GetByID(auth.ID)
	if !ok {
		return errModelsRefreshBusy
	}
	// Superseded is also reported when the background refresher committed first.
	if err != nil && current.CopilotCatalog == auth.CopilotCatalog {
		return errModelsRefreshBusy
	}
	if err := s.publishAccountModels(ctx, auth.ID); err != nil {
		return err
	}
	if current.ActiveCopilotCatalog(time.Now()) == nil {
		return errModelsRefreshUnavailable
	}
	return nil
}

// refreshAntigravityAccountModels expires the cached list and probes again.
// Failure backoff still applies, so repeated clicks cannot hammer an account.
func (s *Service) refreshAntigravityAccountModels(ctx context.Context, auth *coreauth.Auth) error {
	if shouldSkipAntigravityModelProbe(auth, antigravityNowFunc()) {
		return errModelsRefreshSignIn
	}
	s.cachedAntigravityHints(auth) // Seed persisted hints before expiring them.
	key := s.antigravityCapabilityKey(auth)
	antigravityCapabilityMu.Lock()
	entry := antigravityCapabilityCache[key]
	previous := entry.hints.revision
	entry.expiresAt, entry.lastUsed = time.Time{}, antigravityNowFunc()
	antigravityCapabilityCache[key] = entry
	antigravityCapabilityMu.Unlock()

	request := &antigravityModelRefreshRequest{
		ctx: ctx, auth: auth.Clone(), provider: "antigravity",
		registryEpoch: GlobalModelRegistry().ClientRegistrationEpoch(auth.ID),
	}
	done := make(chan struct{})
	s.antigravityProbeMu.Lock()
	s.antigravityProbeWg.Add(1)
	s.antigravityProbeMu.Unlock()
	go func() {
		defer s.antigravityProbeWg.Done()
		defer close(done)
		s.executeAntigravityModelRefresh(request)
	}()
	timer := time.NewTimer(providerModelsRefreshTimeout)
	defer timer.Stop()
	select {
	case <-done:
	case <-timer.C:
		return context.DeadlineExceeded
	}
	// A background registration can advance the registry epoch while the probe
	// runs, which fences out its publication. Publish the new list again then.
	for range 5 {
		epoch := GlobalModelRegistry().ClientRegistrationEpoch(auth.ID)
		antigravityCapabilityMu.RLock()
		entry := antigravityCapabilityCache[key]
		hints := entry.hints.clone()
		antigravityCapabilityMu.RUnlock()
		if hints.revision <= previous {
			return errModelsRefreshUnavailable
		}
		if entry.appliedRevision == hints.revision && entry.appliedEpoch == epoch {
			return nil
		}
		current, ok := s.coreManager.GetByID(auth.ID)
		if !ok {
			return errModelsRefreshBusy
		}
		s.applyAntigravityModelHints(ctx, current, "antigravity", hints, key, current.RegistrationEpoch, epoch)
	}
	return errModelsRefreshBusy
}
