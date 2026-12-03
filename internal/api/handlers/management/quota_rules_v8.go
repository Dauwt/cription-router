package management

import (
	"context"
	"fmt"
	"net/http"
	"strings"
	"time"

	"github.com/gin-gonic/gin"
	"github.com/router-for-me/CLIProxyAPI/v8/internal/config"
	coreauth "github.com/router-for-me/CLIProxyAPI/v8/sdk/cliproxy/auth"
)

// Quota rules for the Cription Router UI.
//
// Rules are part of the routing draft: GET /v8/management/routing returns them as
// "quota_rules" and PUT replaces the whole list. Explain reports what they do right now:
//
// GET  /v8/management/routing/explain  → explanation of the saved rules
// POST /v8/management/routing/explain  ← {"quota_rules": [...]} → explanation of a draft
//
// While at least one rule exists, the router reads quota in the background for the accounts
// the rules target (see startQuotaRulePoller), so idle backup accounts have current data.

type routingQuotaRule struct {
	ID                  string `json:"id"`
	Target              string `json:"target"`
	Provider            string `json:"provider,omitempty"`
	Account             string `json:"account,omitempty"`
	Window              string `json:"window"`
	MinLeftPercent      int    `json:"min_left_percent"`
	ResetsWithinMinutes int    `json:"resets_within_minutes"`
	Multiplier          int    `json:"multiplier"`
	IgnorePriority      bool   `json:"ignore_priority"`
	AlsoWindow          string `json:"also_window,omitempty"`
	AlsoMinLeftPercent  int    `json:"also_min_left_percent,omitempty"`
}

func quotaRulesToAPI(rules []config.QuotaRule) []routingQuotaRule {
	out := make([]routingQuotaRule, 0, len(rules))
	for _, r := range rules {
		out = append(out, routingQuotaRule{
			ID: r.ID, Target: r.Target, Provider: r.Provider, Account: r.Account, Window: r.Window,
			MinLeftPercent: r.MinLeftPercent, ResetsWithinMinutes: r.ResetsWithinMinutes,
			Multiplier: r.Multiplier, IgnorePriority: r.IgnorePriority,
			AlsoWindow: r.AlsoWindow, AlsoMinLeftPercent: r.AlsoMinLeftPercent,
		})
	}
	return out
}

// validateQuotaRules checks a whole rule list and resolves account targets to auth IDs.
func (h *Handler) validateQuotaRules(in []routingQuotaRule) ([]config.QuotaRule, error) {
	if len(in) > config.QuotaRuleMaxRules {
		return nil, fmt.Errorf("at most %d quota rules are allowed", config.QuotaRuleMaxRules)
	}
	out := make([]config.QuotaRule, 0, len(in))
	seen := make(map[string]struct{}, len(in))
	for i, r := range in {
		rule := config.QuotaRule{
			ID:             strings.TrimSpace(r.ID),
			Target:         strings.ToLower(strings.TrimSpace(r.Target)),
			Window:         strings.ToLower(strings.TrimSpace(r.Window)),
			MinLeftPercent: r.MinLeftPercent, ResetsWithinMinutes: r.ResetsWithinMinutes,
			Multiplier: r.Multiplier, IgnorePriority: r.IgnorePriority,
			AlsoWindow: strings.ToLower(strings.TrimSpace(r.AlsoWindow)), AlsoMinLeftPercent: r.AlsoMinLeftPercent,
		}
		switch rule.Target {
		case config.QuotaRuleTargetProvider:
			rule.Provider = strings.ToLower(strings.TrimSpace(r.Provider))
		case config.QuotaRuleTargetAccount:
			rule.Account = strings.TrimSpace(r.Account)
		}
		if err := rule.Validate(); err != nil {
			return nil, fmt.Errorf("rule %d: %v", i+1, err)
		}
		if _, dup := seen[rule.ID]; dup {
			return nil, fmt.Errorf("rule %d: id %q is used twice", i+1, rule.ID)
		}
		seen[rule.ID] = struct{}{}
		if rule.Target == config.QuotaRuleTargetAccount {
			auth := h.findRoutableAuth(rule.Account)
			if auth == nil {
				return nil, fmt.Errorf("rule %d: account not found", i+1)
			}
			rule.Account = auth.ID
		}
		out = append(out, rule)
	}
	return out, nil
}

// GetRoutingExplainV8 explains the saved rules.
func (h *Handler) GetRoutingExplainV8(c *gin.Context) {
	if h == nil || h.cfg == nil || h.authManager == nil {
		c.JSON(http.StatusServiceUnavailable, gin.H{"error": "core auth manager unavailable"})
		return
	}
	h.mu.Lock()
	window := h.cfg.Routing.QuotaWeightWindow
	rules := append([]config.QuotaRule(nil), h.cfg.Routing.QuotaRules...)
	h.mu.Unlock()
	h.respondRoutingExplanation(c, rules, window)
}

// PostRoutingExplainV8 explains a draft rule list without saving it.
func (h *Handler) PostRoutingExplainV8(c *gin.Context) {
	if h == nil || h.authManager == nil {
		c.JSON(http.StatusServiceUnavailable, gin.H{"error": "core auth manager unavailable"})
		return
	}
	var body struct {
		QuotaRules []routingQuotaRule `json:"quota_rules"`
		Window     string             `json:"quota_weight_window"`
	}
	if err := c.ShouldBindJSON(&body); err != nil {
		c.JSON(http.StatusBadRequest, gin.H{"error": "invalid body"})
		return
	}
	if !config.ValidQuotaWeightWindow(body.Window) {
		c.JSON(http.StatusBadRequest, gin.H{"error": "invalid quota weight window"})
		return
	}
	rules, err := h.validateQuotaRules(body.QuotaRules)
	if err != nil {
		c.JSON(http.StatusBadRequest, gin.H{"error": err.Error()})
		return
	}
	h.respondRoutingExplanation(c, rules, body.Window)
}

// ---- Quota data for the scheduler ------------------------------------------------

// quotaCacheSource exposes the quota cache to the scheduler's quota rules.
type quotaCacheSource struct{}

func (quotaCacheSource) QuotaWindows(authID string) []coreauth.QuotaWindowSnapshot {
	entry, ok := accountQuotaCache.get(authID)
	if !ok || entry.ObservedAt == nil || entry.Error != nil {
		return nil
	}
	out := make([]coreauth.QuotaWindowSnapshot, 0, len(entry.Windows))
	for _, w := range entry.Windows {
		if w.UsedPercent == nil || w.ResetsAt == nil {
			continue
		}
		out = append(out, coreauth.QuotaWindowSnapshot{
			Kind: w.Kind, UsedPercent: *w.UsedPercent, ResetsAt: *w.ResetsAt, ObservedAt: *entry.ObservedAt, Source: "poll",
		})
	}
	return out
}

const quotaRulePollInterval = time.Minute

// startQuotaRulePoller keeps quota current for accounts that rules target. It does nothing
// while there are no rules. Usage endpoints don't spend model quota.
func (h *Handler) startQuotaRulePoller() {
	go func() {
		ticker := time.NewTicker(quotaRulePollInterval)
		defer ticker.Stop()
		for range ticker.C {
			h.pollQuotaForRules(context.Background(), time.Now())
		}
	}()
}

// pollQuotaForRules refreshes stale quota for targeted accounts. Accounts that recently
// reported quota in response headers are skipped.
func (h *Handler) pollQuotaForRules(ctx context.Context, now time.Time) int {
	h.mu.Lock()
	manager := h.authManager
	h.mu.Unlock()
	if manager == nil {
		return 0
	}
	rules := manager.QuotaRules()
	if len(rules) == 0 && manager.QuotaWeightWindow() == "" {
		return 0
	}
	fetched := 0
	sem := make(chan struct{}, quotaFetchConcurrency)
	done := make(chan struct{})
	pending := 0
	for _, auth := range manager.List() {
		if auth == nil || auth.Disabled || !quotaProviders[strings.ToLower(auth.Provider)] ||
			auth.AuthSourceKind() == coreauth.AuthSourceConfig || coreauth.IsPluginVirtualAuth(auth) {
			continue
		}
		targeted := manager.QuotaWeightWindow() != ""
		for _, rule := range rules {
			if coreauth.QuotaRuleMatchesAuth(rule, auth) {
				targeted = true
				break
			}
		}
		if !targeted {
			continue
		}
		// A fresh 5-hour header alone must not suppress polling for weekly distribution.
		window := manager.QuotaWeightWindow()
		_, distributionReason := manager.QuotaDistributionWeights(window, []*coreauth.Auth{auth}, now)
		distributionKnown := window == "" || distributionReason == "active" || distributionReason == "no_remaining_quota"
		if distributionKnown && !auth.Quota.ObservedAt.IsZero() && now.Sub(auth.Quota.ObservedAt) < quotaStaleAfter && len(coreauth.PassiveQuotaWindows(auth)) > 0 {
			continue
		}
		if cached, ok := accountQuotaCache.get(auth.ID); ok && cached.ObservedAt != nil && now.Sub(*cached.ObservedAt) < quotaStaleAfter {
			continue
		}
		fetched++
		pending++
		go func(auth *coreauth.Auth) {
			defer func() { done <- struct{}{} }()
			sem <- struct{}{}
			defer func() { <-sem }()
			accountQuotaCache.fetchOnce(auth.ID, func() AccountQuota {
				fetchCtx, cancel := context.WithTimeout(ctx, 2*quotaRequestTimeout)
				defer cancel()
				return h.fetchAccountQuota(fetchCtx, auth)
			})
		}(auth)
	}
	for ; pending > 0; pending-- {
		<-done
	}
	return fetched
}

// respondRoutingExplanation exposes the same integer quota inputs used by selection.
// The UI composes these with its unsaved priority and reset-rule draft.
func (h *Handler) respondRoutingExplanation(c *gin.Context, rules []config.QuotaRule, window string) {
	now := time.Now()
	explanation := h.authManager.ExplainQuotaRules(rules, now)
	weights := map[string]int64{}
	for _, auth := range h.authManager.List() {
		w, reason := h.authManager.QuotaDistributionWeights(window, []*coreauth.Auth{auth}, now)
		if reason == "active" {
			weights[auth.ID] = w[auth.ID]
		}
		if reason == "no_remaining_quota" {
			weights[auth.ID] = 0
		}
	}
	c.JSON(http.StatusOK, struct {
		coreauth.QuotaRulesExplanation
		Weights map[string]int64 `json:"quota_weights"`
	}{explanation, weights})
}
