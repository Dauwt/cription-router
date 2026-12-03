package auth

import (
	"context"
	"math"
	"sort"
	"strconv"
	"strings"
	"sync"
	"time"

	internalconfig "github.com/router-for-me/CLIProxyAPI/v8/internal/config"
)

// Quota rules (Cription Router).
//
// A quota rule gives an account more traffic while it has quota left in a window that resets
// soon. Rules only reshape traffic between accounts that can already serve the request: the
// candidates they see have passed the normal availability checks (disabled, cooling down,
// needs reconnect, out of quota). With no rule active for a pick, selection runs unchanged.
//
// Under round-robin each account counts 1, under weighted-round-robin its weight; an active
// rule multiplies that by its multiplier. Under fill-first an active rule makes the account the
// one used first. A rule that ignores priority also lets the account serve alongside the top
// ready tier. Sessions that are already bound (session affinity) stay on their account.

// QuotaRuleStaleAfter is how old quota data may be before a rule stops trusting it.
const QuotaRuleStaleAfter = 15 * time.Minute

// QuotaWindowSnapshot is one quota window as last observed.
type QuotaWindowSnapshot struct {
	// Kind is "5h", "weekly", or another kind that rules ignore.
	Kind string
	// UsedPercent is 0–100.
	UsedPercent float64
	ResetsAt    time.Time
	ObservedAt  time.Time
	// Source is "headers" (recorded from a response) or "poll" (read from the provider's usage API).
	Source string
}

// QuotaWindowSource supplies polled quota windows for an account. The server registers one
// (backed by the management quota cache) so this package doesn't depend on the API layer.
type QuotaWindowSource interface {
	QuotaWindows(authID string) []QuotaWindowSnapshot
}

type quotaRuleRuntime struct {
	mu     sync.Mutex
	source QuotaWindowSource
	// current holds smooth weighted round-robin credits per route.
	current map[string]map[string]int64
	totals  map[string]int64
}

// SetQuotaWindowSource registers where polled quota data comes from.
func (m *Manager) SetQuotaWindowSource(source QuotaWindowSource) {
	if m == nil {
		return
	}
	m.quotaRules.mu.Lock()
	m.quotaRules.source = source
	m.quotaRules.mu.Unlock()
}

func (m *Manager) quotaWindowSource() QuotaWindowSource {
	m.quotaRules.mu.Lock()
	defer m.quotaRules.mu.Unlock()
	return m.quotaRules.source
}

// QuotaRules returns the valid quota rules from the runtime config.
func (m *Manager) QuotaRules() []internalconfig.QuotaRule {
	if m == nil {
		return nil
	}
	cfg, _ := m.runtimeConfig.Load().(*internalconfig.Config)
	if cfg == nil || len(cfg.Routing.QuotaRules) == 0 {
		return nil
	}
	rules := make([]internalconfig.QuotaRule, 0, len(cfg.Routing.QuotaRules))
	for _, rule := range cfg.Routing.QuotaRules {
		if rule.Validate() == nil {
			rules = append(rules, rule)
		}
	}
	return rules
}

// QuotaRuleMatchesAuth reports whether a rule targets the account.
func QuotaRuleMatchesAuth(rule internalconfig.QuotaRule, auth *Auth) bool {
	if auth == nil {
		return false
	}
	switch rule.Target {
	case internalconfig.QuotaRuleTargetAny:
		return true
	case internalconfig.QuotaRuleTargetProvider:
		return strings.EqualFold(strings.TrimSpace(rule.Provider), strings.TrimSpace(auth.Provider))
	case internalconfig.QuotaRuleTargetAccount:
		return rule.Account == auth.ID
	}
	return false
}

// quotaRulesTargetProvider reports whether any rule could apply to accounts of a provider.
func (m *Manager) quotaRulesTargetProviders(providers []string) bool {
	rules := m.QuotaRules()
	if m.QuotaWeightWindow() != "" {
		return true
	}
	if len(rules) == 0 {
		return false
	}
	want := make(map[string]struct{}, len(providers))
	for _, p := range providers {
		want[canonicalSchedulingProvider(p)] = struct{}{}
	}
	m.mu.RLock()
	defer m.mu.RUnlock()
	for _, rule := range rules {
		if rule.Target == internalconfig.QuotaRuleTargetAny {
			return true
		}
		for _, auth := range m.auths {
			if !QuotaRuleMatchesAuth(rule, auth) {
				continue
			}
			if _, ok := want[canonicalSchedulingProvider(executorKeyFromAuth(auth))]; ok {
				return true
			}
		}
	}
	return false
}

// ---- Quota windows ---------------------------------------------------------------

// QuotaWindowsForAuth merges passive header signals with polled data, keeping the newest
// observation for each window kind.
func (m *Manager) QuotaWindowsForAuth(auth *Auth) []QuotaWindowSnapshot {
	if auth == nil {
		return nil
	}
	windows := passiveQuotaWindows(auth)
	if source := m.quotaWindowSource(); source != nil {
		windows = mergeQuotaWindows(windows, source.QuotaWindows(auth.ID))
	}
	return windows
}

// mergeQuotaWindows keeps, for each window kind, every window from whichever source observed
// that kind most recently (ties go to a). A kind can have several windows, such as Claude's
// general weekly limit and its per-model weekly limits.
func mergeQuotaWindows(a, b []QuotaWindowSnapshot) []QuotaWindowSnapshot {
	newestA, newestB := newestByKind(a), newestByKind(b)
	out := make([]QuotaWindowSnapshot, 0, len(a)+len(b))
	for _, w := range a {
		if !newestB[w.Kind].After(newestA[w.Kind]) {
			out = append(out, w)
		}
	}
	for _, w := range b {
		if newestB[w.Kind].After(newestA[w.Kind]) {
			out = append(out, w)
		}
	}
	return out
}

func newestByKind(list []QuotaWindowSnapshot) map[string]time.Time {
	newest := make(map[string]time.Time, 2)
	for _, w := range list {
		if w.ObservedAt.After(newest[w.Kind]) {
			newest[w.Kind] = w.ObservedAt
		}
	}
	return newest
}

// PassiveQuotaWindows returns the windows recorded from the account's latest response headers.
func PassiveQuotaWindows(auth *Auth) []QuotaWindowSnapshot {
	if auth == nil {
		return nil
	}
	return passiveQuotaWindows(auth)
}

// passiveQuotaWindows reads the 5-hour and weekly windows from the quota headers recorded on
// the account's latest response (Claude and Codex).
func passiveQuotaWindows(auth *Auth) []QuotaWindowSnapshot {
	signals := auth.Quota.Signals
	observed := auth.Quota.ObservedAt
	if len(signals) == 0 || observed.IsZero() {
		return nil
	}
	get := func(name string) (string, bool) {
		for key, value := range signals {
			if strings.EqualFold(key, name) {
				return value, true
			}
		}
		return "", false
	}
	var out []QuotaWindowSnapshot
	switch strings.ToLower(strings.TrimSpace(auth.Provider)) {
	case "claude":
		for _, w := range []struct{ key, kind string }{{"5h", internalconfig.QuotaRuleWindowFiveHour}, {"7d", internalconfig.QuotaRuleWindowWeekly}} {
			rawUsed, okUsed := get("Anthropic-Ratelimit-Unified-" + w.key + "-Utilization")
			rawReset, okReset := get("Anthropic-Ratelimit-Unified-" + w.key + "-Reset")
			if !okUsed || !okReset {
				continue
			}
			used, errUsed := strconv.ParseFloat(strings.TrimSpace(rawUsed), 64)
			reset, okTime := parseUnixSignal(rawReset)
			if errUsed != nil || !okTime || math.IsNaN(used) {
				continue
			}
			out = append(out, QuotaWindowSnapshot{Kind: w.kind, UsedPercent: clampPercent(used * 100), ResetsAt: reset, ObservedAt: observed, Source: "headers"})
		}
	case "codex":
		for _, w := range []struct{ key, kind string }{{"primary", internalconfig.QuotaRuleWindowFiveHour}, {"secondary", internalconfig.QuotaRuleWindowWeekly}} {
			rawUsed, okUsed := get("X-Codex-" + w.key + "-Used-Percent")
			if !okUsed {
				continue
			}
			used, errUsed := strconv.ParseFloat(strings.TrimSpace(rawUsed), 64)
			if errUsed != nil || math.IsNaN(used) {
				continue
			}
			var reset time.Time
			if raw, ok := get("X-Codex-" + w.key + "-Reset-At"); ok {
				reset, _ = parseUnixSignal(raw)
			}
			if reset.IsZero() {
				if raw, ok := get("X-Codex-" + w.key + "-Reset-After-Seconds"); ok {
					if secs, err := strconv.ParseFloat(strings.TrimSpace(raw), 64); err == nil && secs >= 0 {
						reset = observed.Add(time.Duration(secs * float64(time.Second)))
					}
				}
			}
			if reset.IsZero() {
				continue
			}
			kind := w.kind
			if raw, ok := get("X-Codex-" + w.key + "-Window-Minutes"); ok {
				if minutes, err := strconv.Atoi(strings.TrimSpace(raw)); err == nil {
					switch {
					case minutes > 0 && minutes <= 6*60:
						kind = internalconfig.QuotaRuleWindowFiveHour
					case minutes >= 6*24*60 && minutes <= 8*24*60:
						kind = internalconfig.QuotaRuleWindowWeekly
					case minutes > 0:
						kind = "other"
					}
				}
			}
			out = append(out, QuotaWindowSnapshot{Kind: kind, UsedPercent: clampPercent(used), ResetsAt: reset, ObservedAt: observed, Source: "headers"})
		}
	}
	return out
}

func parseUnixSignal(raw string) (time.Time, bool) {
	value, err := strconv.ParseFloat(strings.TrimSpace(raw), 64)
	if err != nil || value <= 0 || math.IsNaN(value) || math.IsInf(value, 0) {
		return time.Time{}, false
	}
	return time.Unix(int64(value), 0), true
}

func clampPercent(v float64) float64 {
	return math.Max(0, math.Min(100, v))
}

// ---- Evaluation -----------------------------------------------------------------

// Reasons a rule is or isn't active for an account.
const (
	QuotaRuleActive         = "active"
	QuotaRuleNoData         = "no_data"
	QuotaRuleStale          = "stale"
	QuotaRuleResetPassed    = "reset_passed"
	QuotaRuleNotEnoughLeft  = "not_enough_left"
	QuotaRuleResetsLater    = "resets_later"
	QuotaRuleAccountUnready = "account_unavailable"
	// The rule's extra condition ("and its weekly window has at least 40% left") failed.
	QuotaRuleAlsoNotEnoughLeft = "also_not_enough_left"
	QuotaRuleAlsoNoData        = "also_no_data"
	QuotaRuleAlsoStale         = "also_stale"
)

// QuotaRuleEvaluation explains one rule for one account.
type QuotaRuleEvaluation struct {
	RuleID string `json:"rule_id"`
	AuthID string `json:"auth_id"`
	Active bool   `json:"active"`
	// Reason is one of the QuotaRule* reason constants.
	Reason      string   `json:"reason"`
	Window      string   `json:"window,omitempty"`
	LeftPercent *float64 `json:"left_percent,omitempty"`
	// AlsoLeftPercent is what's left in the rule's extra-condition window, when known.
	AlsoLeftPercent *float64   `json:"also_left_percent,omitempty"`
	ResetsAt        *time.Time `json:"resets_at,omitempty"`
	ObservedAt      *time.Time `json:"observed_at,omitempty"`
}

// EvaluateQuotaRule checks a rule's quota condition against an account's windows. It doesn't
// check whether the account can serve; callers only pass ready accounts to selection.
func EvaluateQuotaRule(rule internalconfig.QuotaRule, authID string, windows []QuotaWindowSnapshot, now time.Time) QuotaRuleEvaluation {
	result := QuotaRuleEvaluation{RuleID: rule.ID, AuthID: authID, Reason: QuotaRuleNoData}
	kinds := []string{rule.Window}
	if rule.Window == internalconfig.QuotaRuleWindowAny {
		kinds = []string{internalconfig.QuotaRuleWindowFiveHour, internalconfig.QuotaRuleWindowWeekly}
	}
	// Reasons rank how close a window came to activating the rule, so the explanation names
	// the most relevant one when several windows are checked.
	rank := map[string]int{QuotaRuleNoData: 0, QuotaRuleStale: 1, QuotaRuleResetPassed: 2, QuotaRuleNotEnoughLeft: 3, QuotaRuleResetsLater: 4, QuotaRuleActive: 5}
	for _, kind := range kinds {
		w, ok := tightestWindow(windows, kind)
		if !ok {
			continue
		}
		candidate := QuotaRuleEvaluation{RuleID: rule.ID, AuthID: authID, Window: kind}
		left := 100 - w.UsedPercent
		resets := w.ResetsAt
		observed := w.ObservedAt
		candidate.LeftPercent, candidate.ResetsAt, candidate.ObservedAt = &left, &resets, &observed
		switch {
		case now.Sub(w.ObservedAt) > QuotaRuleStaleAfter:
			candidate.Reason = QuotaRuleStale
		case !w.ResetsAt.After(now):
			candidate.Reason = QuotaRuleResetPassed
		case left < float64(rule.MinLeftPercent) || left <= 0:
			candidate.Reason = QuotaRuleNotEnoughLeft
		case w.ResetsAt.Sub(now) > time.Duration(rule.ResetsWithinMinutes)*time.Minute:
			candidate.Reason = QuotaRuleResetsLater
		default:
			candidate.Reason = QuotaRuleActive
			candidate.Active = true
		}
		if rank[candidate.Reason] > rank[result.Reason] || (candidate.Reason == result.Reason && result.Window == "") {
			result = candidate
		}
		if result.Active {
			break
		}
	}
	if result.Active && rule.AlsoWindow != "" {
		applyAlsoCondition(rule, windows, now, &result)
	}
	return result
}

// applyAlsoCondition checks the rule's extra condition on an otherwise active result. Missing
// or outdated data for that window keeps the rule off: it's never assumed to be fine.
func applyAlsoCondition(rule internalconfig.QuotaRule, windows []QuotaWindowSnapshot, now time.Time, result *QuotaRuleEvaluation) {
	w, ok := tightestWindow(windows, rule.AlsoWindow)
	if !ok {
		result.Active, result.Reason = false, QuotaRuleAlsoNoData
		return
	}
	left := 100 - w.UsedPercent
	result.AlsoLeftPercent = &left
	switch {
	case now.Sub(w.ObservedAt) > QuotaRuleStaleAfter || !w.ResetsAt.After(now):
		result.Active, result.Reason = false, QuotaRuleAlsoStale
	case left < float64(rule.AlsoMinLeftPercent):
		result.Active, result.Reason = false, QuotaRuleAlsoNotEnoughLeft
	}
}

// tightestWindow returns the window of a kind with the least quota left (Claude reports a
// general weekly limit and per-model weekly limits; the strictest one decides).
func tightestWindow(windows []QuotaWindowSnapshot, kind string) (QuotaWindowSnapshot, bool) {
	var best QuotaWindowSnapshot
	found := false
	for _, w := range windows {
		if w.Kind != kind {
			continue
		}
		if !found || w.UsedPercent > best.UsedPercent {
			best, found = w, true
		}
	}
	return best, found
}

// quotaBoost is the combined effect of the active rules on one account.
type quotaBoost struct {
	multiplier     int64
	ignorePriority bool
}

// quotaBoostsFor evaluates every rule against the given accounts. The strongest active
// multiplier wins (multipliers don't stack); ignoring priority applies if any active rule asks.
func (m *Manager) quotaBoostsFor(rules []internalconfig.QuotaRule, auths []*Auth, now time.Time) map[string]quotaBoost {
	if len(rules) == 0 || len(auths) == 0 {
		return nil
	}
	var boosts map[string]quotaBoost
	for _, auth := range auths {
		var windows []QuotaWindowSnapshot
		loaded := false
		for _, rule := range rules {
			if !QuotaRuleMatchesAuth(rule, auth) {
				continue
			}
			if !loaded {
				windows, loaded = m.QuotaWindowsForAuth(auth), true
			}
			if !EvaluateQuotaRule(rule, auth.ID, windows, now).Active {
				continue
			}
			if boosts == nil {
				boosts = make(map[string]quotaBoost)
			}
			b := boosts[auth.ID]
			if int64(rule.Multiplier) > b.multiplier {
				b.multiplier = int64(rule.Multiplier)
			}
			b.ignorePriority = b.ignorePriority || rule.IgnorePriority
			boosts[auth.ID] = b
		}
	}
	return boosts
}

// ---- Selection -------------------------------------------------------------------

// quotaRulePickerKey carries a quotaRulePicker to selectors in the request context.
type quotaRulePickerKey struct{}

type quotaRulePicker struct {
	m        *Manager
	strategy schedulerStrategy
	route    string
	rules    []internalconfig.QuotaRule
	window   string
}

func withQuotaRulePicker(ctx context.Context, picker *quotaRulePicker) context.Context {
	if picker == nil {
		return ctx
	}
	if ctx == nil {
		ctx = context.Background()
	}
	return context.WithValue(ctx, quotaRulePickerKey{}, picker)
}

func quotaRulePickerFrom(ctx context.Context) *quotaRulePicker {
	if ctx == nil {
		return nil
	}
	picker, _ := ctx.Value(quotaRulePickerKey{}).(*quotaRulePicker)
	return picker
}

// baseStrategyForSelector names the built-in strategy behind a selector (looking through
// session affinity). Custom selectors return false: rules don't override them.
func baseStrategyForSelector(selector Selector) (schedulerStrategy, bool) {
	if affinity, ok := selector.(*SessionAffinitySelector); ok && affinity != nil {
		selector = affinity.fallback
	}
	switch selector.(type) {
	case *FillFirstSelector:
		return schedulerStrategyFillFirst, true
	case *WeightedRoundRobinSelector:
		return schedulerStrategyWeightedRoundRobin, true
	case *RoundRobinSelector:
		return schedulerStrategyRoundRobin, true
	}
	return schedulerStrategyCustom, false
}

// newQuotaRulePicker returns a picker when rules exist and the selector is built in.
func (m *Manager) newQuotaRulePicker(selector Selector, route string) *quotaRulePicker {
	rules := m.QuotaRules()
	window := m.QuotaWeightWindow()
	if len(rules) == 0 && window == "" {
		return nil
	}
	strategy, ok := baseStrategyForSelector(selector)
	if !ok {
		return nil
	}
	return &quotaRulePicker{m: m, strategy: strategy, route: route, rules: rules, window: window}
}

// pick chooses from available (ready accounts across all priority tiers) when at least one
// active rule changes the outcome. It returns nil to leave the pick to the normal selector.
func (p *quotaRulePicker) pick(ctx context.Context, provider string, available []*Auth) *Auth {
	if p == nil || len(available) == 0 {
		return nil
	}
	now := time.Now()
	boosts := p.m.quotaBoostsFor(p.rules, available, now)
	if len(boosts) == 0 && p.window == "" {
		return nil
	}
	top := 0
	for i, auth := range available {
		if prio := authPriority(auth); i == 0 || prio > top {
			top = prio
		}
	}
	pool := make([]*Auth, 0, len(available))
	boostedInPool := false
	for _, auth := range available {
		boost, boosted := boosts[auth.ID]
		inTop := authPriority(auth) == top
		if !inTop && !boost.ignorePriority {
			continue
		}
		if p.strategy == schedulerStrategyWeightedRoundRobin && authWeight(auth) <= 0 {
			continue
		}
		pool = append(pool, auth)
		boostedInPool = boostedInPool || boosted
	}
	if !boostedInPool && p.window == "" {
		return nil
	}
	sort.Slice(pool, func(i, j int) bool { return pool[i].ID < pool[j].ID })

	if p.strategy == schedulerStrategyFillFirst {
		// "Use it first": the boosted account in the best tier, then by account id.
		var first *Auth
		for _, auth := range pool {
			if _, boosted := boosts[auth.ID]; !boosted {
				continue
			}
			if first == nil || authPriority(auth) > authPriority(first) {
				first = auth
			}
		}
		return first
	}

	// Match the normal selector's transport preference inside the serving pool.
	// Mixed-provider routes only prefer a transport when the pool has one provider,
	// so a Codex websocket account cannot displace another provider's accounts.
	transportProvider := provider
	if provider == "mixed" && len(pool) > 0 {
		transportProvider = executorKeyFromAuth(pool[0])
		for _, auth := range pool[1:] {
			if executorKeyFromAuth(auth) != transportProvider {
				transportProvider = "mixed"
				break
			}
		}
	}
	pool = preferCodexWebsocketAuths(ctx, transportProvider, pool)
	quotaWeights, _ := p.m.QuotaDistributionWeights(p.window, pool, now)
	weights := make(map[string]int64, len(pool))
	for _, auth := range pool {
		weight := int64(1)
		if quotaWeights != nil {
			weight = quotaWeights[auth.ID]
		}
		if p.strategy == schedulerStrategyWeightedRoundRobin {
			weight = authWeight(auth)
		}
		if boost, boosted := boosts[auth.ID]; boosted {
			weight = saturatingMulInt64(weight, boost.multiplier)
		}
		weights[auth.ID] = weight
	}
	id := p.m.quotaRules.pickSmooth(p.route, weights)
	for _, auth := range pool {
		if auth.ID == id {
			return auth
		}
	}
	return nil
}

// pickSmooth runs one step of smooth weighted round-robin for a route.
func (r *quotaRuleRuntime) pickSmooth(route string, weights map[string]int64) string {
	r.mu.Lock()
	defer r.mu.Unlock()
	if r.current == nil {
		r.current = make(map[string]map[string]int64)
	}
	if r.totals == nil {
		r.totals = make(map[string]int64)
	}
	current := r.current[route]
	if current == nil || len(r.current) > 4096 {
		if len(r.current) > 4096 {
			clear(r.current)
			clear(r.totals)
		}
		current = make(map[string]int64, len(weights))
		r.current[route] = current
	}
	for id := range current {
		if _, ok := weights[id]; !ok {
			delete(current, id)
		}
	}
	ids := make([]string, 0, len(weights))
	var total int64
	for id, weight := range weights {
		if weight <= 0 {
			delete(current, id)
			continue
		}
		ids = append(ids, id)
		total = saturatingAddInt64(total, weight)
	}

	// Credits are measured in weight units. Preserve the rotation phase when quota
	// data changes scale, especially when falling back from percentage weights to 1.
	// Without rescaling, stale-data fallback can favor one account for thousands of picks.
	if previous := r.totals[route]; previous > 0 && previous != total {
		for id, credit := range current {
			scaled := float64(credit) / float64(previous) * float64(total)
			current[id] = int64(math.Round(math.Max(-float64(total), math.Min(float64(total), scaled))))
		}
	}
	r.totals[route] = total
	sort.Strings(ids)
	best := ""
	for _, id := range ids {
		current[id] = saturatingAddInt64(current[id], weights[id])
		if best == "" || current[id] > current[best] {
			best = id
		}
	}
	if best != "" {
		current[best] = saturatingAddInt64(current[best], -total)
	}
	return best
}

func saturatingMulInt64(a, b int64) int64 {
	if a == 0 || b == 0 {
		return 0
	}
	if a > math.MaxInt64/b {
		return math.MaxInt64
	}
	return a * b
}

// ---- Explain ---------------------------------------------------------------------

// QuotaRuleBoost describes an account whose share is currently changed by rules.
type QuotaRuleBoost struct {
	AuthID         string   `json:"auth_id"`
	Multiplier     int      `json:"multiplier"`
	IgnorePriority bool     `json:"ignore_priority"`
	RuleIDs        []string `json:"rule_ids"`
}

// QuotaRuleExplanation is a rule's state for each account it targets.
type QuotaRuleExplanation struct {
	RuleID   string                `json:"rule_id"`
	Active   bool                  `json:"active"`
	Accounts []QuotaRuleEvaluation `json:"accounts"`
}

// QuotaRulesExplanation is what the rules do right now.
type QuotaRulesExplanation struct {
	At     time.Time              `json:"at"`
	Rules  []QuotaRuleExplanation `json:"rules"`
	Boosts []QuotaRuleBoost       `json:"boosts"`
}

// ExplainQuotaRules evaluates rules (for example an unsaved draft) against every account now.
// An account that can't serve is reported as account_unavailable and never boosted.
func (m *Manager) ExplainQuotaRules(rules []internalconfig.QuotaRule, now time.Time) QuotaRulesExplanation {
	out := QuotaRulesExplanation{At: now, Rules: []QuotaRuleExplanation{}, Boosts: []QuotaRuleBoost{}}
	if m == nil {
		return out
	}
	auths := m.List()
	sort.Slice(auths, func(i, j int) bool { return auths[i].ID < auths[j].ID })
	boosts := map[string]*QuotaRuleBoost{}
	windowsByID := map[string][]QuotaWindowSnapshot{}
	for _, rule := range rules {
		explanation := QuotaRuleExplanation{RuleID: rule.ID, Accounts: []QuotaRuleEvaluation{}}
		if rule.Validate() != nil {
			out.Rules = append(out.Rules, explanation)
			continue
		}
		for _, auth := range auths {
			if auth.AuthSourceKind() == AuthSourceConfig || IsPluginVirtualAuth(auth) || !QuotaRuleMatchesAuth(rule, auth) {
				continue
			}
			windows, ok := windowsByID[auth.ID]
			if !ok {
				windows = m.QuotaWindowsForAuth(auth)
				windowsByID[auth.ID] = windows
			}
			eval := EvaluateQuotaRule(rule, auth.ID, windows, now)
			if eval.Active && !authCanServeNow(auth, now) {
				eval.Active = false
				eval.Reason = QuotaRuleAccountUnready
			}
			if eval.Active {
				explanation.Active = true
				boost := boosts[auth.ID]
				if boost == nil {
					boost = &QuotaRuleBoost{AuthID: auth.ID}
					boosts[auth.ID] = boost
				}
				if rule.Multiplier > boost.Multiplier {
					boost.Multiplier = rule.Multiplier
				}
				boost.IgnorePriority = boost.IgnorePriority || rule.IgnorePriority
				boost.RuleIDs = append(boost.RuleIDs, rule.ID)
			}
			explanation.Accounts = append(explanation.Accounts, eval)
		}
		out.Rules = append(out.Rules, explanation)
	}
	ids := make([]string, 0, len(boosts))
	for id := range boosts {
		ids = append(ids, id)
	}
	sort.Strings(ids)
	for _, id := range ids {
		out.Boosts = append(out.Boosts, *boosts[id])
	}
	return out
}

// authCanServeNow is the account-level part of availability: on, not cooling down as a whole,
// not waiting for reconnect. Per-model cooldowns are left to request-time selection.
func authCanServeNow(auth *Auth, now time.Time) bool {
	if auth == nil || isAuthDisabled(auth) {
		return false
	}
	blocked, _, _ := isAuthBlockedForModel(auth, "", now)
	return !blocked
}
