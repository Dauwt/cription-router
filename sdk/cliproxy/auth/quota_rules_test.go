package auth

import (
	"fmt"
	"net/http"
	"strconv"
	"sync"
	"testing"
	"time"

	internalconfig "github.com/router-for-me/CLIProxyAPI/v8/internal/config"
	"github.com/router-for-me/CLIProxyAPI/v8/internal/registry"
	cliproxyexecutor "github.com/router-for-me/CLIProxyAPI/v8/sdk/cliproxy/executor"
)

type fakeQuotaSource struct {
	mu      sync.Mutex
	windows map[string][]QuotaWindowSnapshot
}

func (f *fakeQuotaSource) QuotaWindows(authID string) []QuotaWindowSnapshot {
	f.mu.Lock()
	defer f.mu.Unlock()
	return f.windows[authID]
}

func (f *fakeQuotaSource) set(authID string, windows ...QuotaWindowSnapshot) {
	f.mu.Lock()
	defer f.mu.Unlock()
	if f.windows == nil {
		f.windows = map[string][]QuotaWindowSnapshot{}
	}
	f.windows[authID] = windows
}

func fiveHour(used float64, resetsIn time.Duration) QuotaWindowSnapshot {
	now := time.Now()
	return QuotaWindowSnapshot{Kind: "5h", UsedPercent: used, ResetsAt: now.Add(resetsIn), ObservedAt: now, Source: "poll"}
}

func soonRule(id string) internalconfig.QuotaRule {
	return internalconfig.QuotaRule{ID: id, Target: "provider", Provider: "claude", Window: "5h", MinLeftPercent: 30, ResetsWithinMinutes: 30, Multiplier: 3}
}

type ruleFixture struct {
	t       *testing.T
	manager *Manager
	source  *fakeQuotaSource
	model   string
	ids     []string
}

// newRuleFixture registers claude accounts named <test>-<suffix> with the given priorities.
func newRuleFixture(t *testing.T, selector Selector, priorities map[string]int) *ruleFixture {
	t.Helper()
	manager := NewManager(nil, selector, nil)
	manager.RegisterExecutor(schedulerTestExecutor{provider: "claude"})
	f := &ruleFixture{t: t, manager: manager, source: &fakeQuotaSource{}, model: "rule-model-" + t.Name()}
	manager.SetQuotaWindowSource(f.source)
	for _, suffix := range []string{"a", "b", "c"} {
		priority, ok := priorities[suffix]
		if !ok {
			continue
		}
		auth := &Auth{ID: t.Name() + "-" + suffix, Provider: "claude", Attributes: map[string]string{"priority": strconv.Itoa(priority)}}
		registry.GetGlobalRegistry().RegisterClient(auth.ID, "claude", []*registry.ModelInfo{{ID: f.model}})
		t.Cleanup(func() { registry.GetGlobalRegistry().UnregisterClient(auth.ID) })
		if _, err := manager.Register(WithSkipPersist(t.Context()), auth); err != nil {
			t.Fatal(err)
		}
		f.ids = append(f.ids, auth.ID)
	}
	return f
}

func (f *ruleFixture) id(suffix string) string { return f.t.Name() + "-" + suffix }

func (f *ruleFixture) setRules(rules ...internalconfig.QuotaRule) {
	cfg := &internalconfig.Config{}
	cfg.Routing.QuotaRules = rules
	f.manager.SetConfig(cfg)
}

func (f *ruleFixture) counts(n int, opts func(i int) cliproxyexecutor.Options) map[string]int {
	f.t.Helper()
	counts := map[string]int{}
	for i := range n {
		o := cliproxyexecutor.Options{}
		if opts != nil {
			o = opts(i)
		}
		auth, _, err := f.manager.pickNext(f.t.Context(), "claude", f.model, o, nil)
		if err != nil || auth == nil {
			f.t.Fatalf("pick %d failed: %v", i, err)
		}
		counts[auth.ID]++
	}
	return counts
}

func (f *ruleFixture) sequence(n int) []string {
	f.t.Helper()
	out := make([]string, 0, n)
	for range n {
		auth, _, err := f.manager.pickNext(f.t.Context(), "claude", f.model, cliproxyexecutor.Options{}, nil)
		if err != nil {
			f.t.Fatal(err)
		}
		out = append(out, auth.ID)
	}
	return out
}

func TestEvaluateQuotaRuleReasons(t *testing.T) {
	now := time.Now()
	rule := soonRule("r")
	cases := []struct {
		name    string
		windows []QuotaWindowSnapshot
		want    string
	}{
		{"active", []QuotaWindowSnapshot{{Kind: "5h", UsedPercent: 40, ResetsAt: now.Add(20 * time.Minute), ObservedAt: now}}, QuotaRuleActive},
		{"no data", nil, QuotaRuleNoData},
		{"other window only", []QuotaWindowSnapshot{{Kind: "weekly", UsedPercent: 0, ResetsAt: now.Add(time.Minute), ObservedAt: now}}, QuotaRuleNoData},
		{"not enough left", []QuotaWindowSnapshot{{Kind: "5h", UsedPercent: 75, ResetsAt: now.Add(20 * time.Minute), ObservedAt: now}}, QuotaRuleNotEnoughLeft},
		{"resets later", []QuotaWindowSnapshot{{Kind: "5h", UsedPercent: 10, ResetsAt: now.Add(2 * time.Hour), ObservedAt: now}}, QuotaRuleResetsLater},
		{"stale", []QuotaWindowSnapshot{{Kind: "5h", UsedPercent: 10, ResetsAt: now.Add(20 * time.Minute), ObservedAt: now.Add(-20 * time.Minute)}}, QuotaRuleStale},
		{"reset passed", []QuotaWindowSnapshot{{Kind: "5h", UsedPercent: 10, ResetsAt: now.Add(-time.Minute), ObservedAt: now}}, QuotaRuleResetPassed},
		{"tightest window decides", []QuotaWindowSnapshot{
			{Kind: "5h", UsedPercent: 10, ResetsAt: now.Add(20 * time.Minute), ObservedAt: now},
			{Kind: "5h", UsedPercent: 90, ResetsAt: now.Add(20 * time.Minute), ObservedAt: now},
		}, QuotaRuleNotEnoughLeft},
	}
	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			got := EvaluateQuotaRule(rule, "a", tc.windows, now)
			if got.Reason != tc.want || got.Active != (tc.want == QuotaRuleActive) {
				t.Fatalf("got %+v, want %s", got, tc.want)
			}
		})
	}

	anyRule := rule
	anyRule.Window = "any"
	got := EvaluateQuotaRule(anyRule, "a", []QuotaWindowSnapshot{
		{Kind: "5h", UsedPercent: 10, ResetsAt: now.Add(3 * time.Hour), ObservedAt: now},
		{Kind: "weekly", UsedPercent: 20, ResetsAt: now.Add(10 * time.Minute), ObservedAt: now},
	}, now)
	if !got.Active || got.Window != "weekly" {
		t.Fatalf("any window: got %+v, want active via weekly", got)
	}
	got = EvaluateQuotaRule(anyRule, "a", []QuotaWindowSnapshot{
		{Kind: "5h", UsedPercent: 10, ResetsAt: now.Add(3 * time.Hour), ObservedAt: now},
		{Kind: "weekly", UsedPercent: 90, ResetsAt: now.Add(10 * time.Minute), ObservedAt: now},
	}, now)
	if got.Active || got.Reason != QuotaRuleResetsLater || got.Window != "5h" {
		t.Fatalf("any window: got %+v, want the closest reason (5h resets later)", got)
	}
}

func TestPassiveQuotaWindowsFromHeaders(t *testing.T) {
	observed := time.Unix(1_787_290_000, 0)
	claude := &Auth{Provider: "claude", Quota: QuotaState{ObservedAt: observed, Signals: map[string]string{
		"Anthropic-Ratelimit-Unified-5h-Utilization": "0.25",
		"Anthropic-Ratelimit-Unified-5h-Reset":       "1787296800",
		"Anthropic-Ratelimit-Unified-7d-Utilization": "0.53",
		"Anthropic-Ratelimit-Unified-7d-Reset":       "1787695200",
	}}}
	windows := passiveQuotaWindows(claude)
	if len(windows) != 2 || windows[0].Kind != "5h" || windows[0].UsedPercent != 25 || windows[0].ResetsAt.Unix() != 1787296800 || windows[1].Kind != "weekly" || windows[1].UsedPercent != 53 {
		t.Fatalf("claude windows: %+v", windows)
	}
	codex := &Auth{Provider: "codex", Quota: QuotaState{ObservedAt: observed, Signals: map[string]string{
		"X-Codex-Primary-Used-Percent":           "81",
		"X-Codex-Primary-Reset-After-Seconds":    "600",
		"X-Codex-Primary-Window-Minutes":         "300",
		"X-Codex-Secondary-Used-Percent":         "12",
		"X-Codex-Secondary-Reset-At":             "1787588999",
		"X-Codex-Secondary-Window-Minutes":       "10080",
		"X-Codex-Bengalfox-Primary-Used-Percent": "99",
	}}}
	windows = passiveQuotaWindows(codex)
	if len(windows) != 2 || windows[0].Kind != "5h" || windows[0].UsedPercent != 81 || !windows[0].ResetsAt.Equal(observed.Add(10*time.Minute)) || windows[1].Kind != "weekly" || windows[1].ResetsAt.Unix() != 1787588999 {
		t.Fatalf("codex windows: %+v", windows)
	}
	if got := passiveQuotaWindows(&Auth{Provider: "antigravity", Quota: QuotaState{ObservedAt: observed, Signals: map[string]string{"X": "1"}}}); len(got) != 0 {
		t.Fatalf("antigravity has no passive windows, got %+v", got)
	}
}

func TestMergeQuotaWindowsKeepsNewestPerKind(t *testing.T) {
	old, fresh := time.Unix(100, 0), time.Unix(200, 0)
	headers := []QuotaWindowSnapshot{{Kind: "5h", UsedPercent: 10, ObservedAt: fresh, Source: "headers"}, {Kind: "weekly", UsedPercent: 10, ObservedAt: old, Source: "headers"}}
	poll := []QuotaWindowSnapshot{
		{Kind: "5h", UsedPercent: 50, ObservedAt: old, Source: "poll"},
		{Kind: "weekly", UsedPercent: 30, ObservedAt: fresh, Source: "poll"},
		{Kind: "weekly", UsedPercent: 60, ObservedAt: fresh, Source: "poll"},
	}
	got := mergeQuotaWindows(headers, poll)
	if len(got) != 3 || got[0].Source != "headers" || got[0].Kind != "5h" || got[1].UsedPercent != 30 || got[2].UsedPercent != 60 {
		t.Fatalf("merged: %+v", got)
	}
}

func TestQuotaRulesNoRulesKeepsSchedulerBehaviour(t *testing.T) {
	plain := newRuleFixture(t, &RoundRobinSelector{}, map[string]int{"a": 0, "b": 0})
	if plain.manager.quotaRulesTargetProviders([]string{"claude"}) {
		t.Fatal("no rules configured, yet the fast path would be skipped")
	}
	plain.setRules()
	want := plain.sequence(6)

	// Same setup with quota data present but no rules: picks are identical.
	t.Run("with data", func(t *testing.T) {
		withData := newRuleFixture(t, &RoundRobinSelector{}, map[string]int{"a": 0, "b": 0})
		withData.source.set(withData.id("a"), fiveHour(10, 10*time.Minute))
		got := withData.sequence(6)
		for i := range got {
			if got[i][len(got[i])-1] != want[i][len(want[i])-1] {
				t.Fatalf("pick %d: got %s, want suffix of %s", i, got[i], want[i])
			}
		}
	})
}

func TestQuotaRuleRoundRobinMultiplier(t *testing.T) {
	f := newRuleFixture(t, &RoundRobinSelector{}, map[string]int{"a": 0, "b": 0})
	f.setRules(soonRule("soon"))
	f.source.set(f.id("a"), fiveHour(40, 20*time.Minute))
	f.source.set(f.id("b"), fiveHour(40, 3*time.Hour))
	counts := f.counts(40, nil)
	if counts[f.id("a")] != 30 || counts[f.id("b")] != 10 {
		t.Fatalf("3× rule should split 75/25, got %v", counts)
	}

	// The rule stops applying once data goes stale: back to an even split.
	f.source.set(f.id("a"), QuotaWindowSnapshot{Kind: "5h", UsedPercent: 40, ResetsAt: time.Now().Add(20 * time.Minute), ObservedAt: time.Now().Add(-time.Hour)})
	counts = f.counts(40, nil)
	if counts[f.id("a")] != 20 || counts[f.id("b")] != 20 {
		t.Fatalf("stale data must not boost, got %v", counts)
	}
}

func TestQuotaRuleWeightedMultiplier(t *testing.T) {
	f := newRuleFixture(t, &WeightedRoundRobinSelector{}, map[string]int{"a": 0, "b": 0})
	for _, id := range []string{f.id("a"), f.id("b")} {
		auth, _ := f.manager.GetByID(id)
		auth.Attributes[AttributeWeight] = map[string]string{f.id("a"): "1", f.id("b"): "2"}[id]
		if _, err := f.manager.Update(WithSkipPersist(t.Context()), auth); err != nil {
			t.Fatal(err)
		}
	}
	rule := soonRule("soon")
	rule.Multiplier = 4
	f.setRules(rule)
	f.source.set(f.id("a"), fiveHour(40, 20*time.Minute))
	counts := f.counts(60, nil)
	// weights 1×4 : 2 → 2/3 : 1/3
	if counts[f.id("a")] != 40 || counts[f.id("b")] != 20 {
		t.Fatalf("weighted boost should split 40/20, got %v", counts)
	}
}

func TestQuotaRulePriorityScope(t *testing.T) {
	t.Run("within tier does not lift a backup", func(t *testing.T) {
		f := newRuleFixture(t, &RoundRobinSelector{}, map[string]int{"a": 2, "b": 1})
		f.setRules(soonRule("soon"))
		f.source.set(f.id("b"), fiveHour(10, 10*time.Minute))
		counts := f.counts(10, nil)
		if counts[f.id("a")] != 10 {
			t.Fatalf("backup must stay unused, got %v", counts)
		}
	})
	t.Run("ignore priority joins the top tier", func(t *testing.T) {
		f := newRuleFixture(t, &RoundRobinSelector{}, map[string]int{"a": 2, "b": 1, "c": 0})
		rule := soonRule("soon")
		rule.IgnorePriority = true
		f.setRules(rule)
		f.source.set(f.id("c"), fiveHour(10, 10*time.Minute))
		counts := f.counts(40, nil)
		if counts[f.id("a")] != 10 || counts[f.id("c")] != 30 || counts[f.id("b")] != 0 {
			t.Fatalf("lifted account should take 75%% next to the top tier, got %v", counts)
		}
	})
	t.Run("fill-first uses the boosted account first", func(t *testing.T) {
		f := newRuleFixture(t, &FillFirstSelector{}, map[string]int{"a": 2, "b": 1})
		rule := soonRule("soon")
		rule.IgnorePriority = true
		f.setRules(rule)
		f.source.set(f.id("b"), fiveHour(10, 10*time.Minute))
		counts := f.counts(5, nil)
		if counts[f.id("b")] != 5 {
			t.Fatalf("fill-first should use the boosted backup first, got %v", counts)
		}
	})
}

func TestQuotaRuleNeverPicksUnavailableAccount(t *testing.T) {
	f := newRuleFixture(t, &RoundRobinSelector{}, map[string]int{"a": 1, "b": 0})
	rule := soonRule("soon")
	rule.IgnorePriority = true
	f.setRules(rule)
	f.source.set(f.id("b"), fiveHour(10, 10*time.Minute))

	auth, _ := f.manager.GetByID(f.id("b"))
	auth.Unavailable = true
	auth.NextRetryAfter = time.Now().Add(time.Hour)
	auth.Quota = QuotaState{Exceeded: true, NextRecoverAt: time.Now().Add(time.Hour)}
	if _, err := f.manager.Update(WithSkipPersist(t.Context()), auth); err != nil {
		t.Fatal(err)
	}
	counts := f.counts(10, nil)
	if counts[f.id("b")] != 0 {
		t.Fatalf("cooling account must never be picked, got %v", counts)
	}

	auth, _ = f.manager.GetByID(f.id("b"))
	auth.Unavailable, auth.NextRetryAfter, auth.Quota = false, time.Time{}, QuotaState{}
	auth.Disabled = true
	if _, err := f.manager.Update(WithSkipPersist(t.Context()), auth); err != nil {
		t.Fatal(err)
	}
	if counts := f.counts(10, nil); counts[f.id("b")] != 0 {
		t.Fatalf("disabled account must never be picked, got %v", counts)
	}
	explained := f.manager.ExplainQuotaRules([]internalconfig.QuotaRule{rule}, time.Now())
	for _, eval := range explained.Rules[0].Accounts {
		if eval.AuthID == f.id("b") && (eval.Active || eval.Reason != QuotaRuleAccountUnready) {
			t.Fatalf("explain should report the disabled account as unavailable, got %+v", eval)
		}
	}
	if len(explained.Boosts) != 0 {
		t.Fatalf("no boosts expected, got %+v", explained.Boosts)
	}
}

func TestQuotaRuleSessionAffinityKeepsBoundSessions(t *testing.T) {
	selector := NewSessionAffinitySelectorWithConfig(SessionAffinityConfig{Fallback: &RoundRobinSelector{}, TTL: time.Hour})
	t.Cleanup(selector.Stop)
	f := newRuleFixture(t, selector, map[string]int{"a": 0, "b": 0})
	session := func(name string) func(int) cliproxyexecutor.Options {
		return func(int) cliproxyexecutor.Options {
			return cliproxyexecutor.Options{Headers: http.Header{"X-Session-Id": []string{name}}}
		}
	}
	// Bind a session before any rule exists.
	first := f.counts(1, session("existing"))
	var bound string
	for id := range first {
		bound = id
	}
	other := f.id("a")
	if bound == other {
		other = f.id("b")
	}
	rule := soonRule("soon")
	rule.Multiplier = 10
	f.setRules(rule)
	f.source.set(other, fiveHour(10, 10*time.Minute))

	if counts := f.counts(5, session("existing")); counts[bound] != 5 {
		t.Fatalf("bound session moved: %v", counts)
	}
	// New sessions follow the rule: 10× → 10 of 11.
	fresh := map[string]int{}
	for i := range 11 {
		for id, n := range f.counts(1, session(fmt.Sprintf("new-%d", i))) {
			fresh[id] += n
		}
	}
	if fresh[other] != 10 {
		t.Fatalf("new sessions should follow the rule, got %v", fresh)
	}
}

func TestQuotaRuleValidation(t *testing.T) {
	valid := soonRule("x")
	if err := valid.Validate(); err != nil {
		t.Fatal(err)
	}
	for name, mutate := range map[string]func(*internalconfig.QuotaRule){
		"no id":         func(r *internalconfig.QuotaRule) { r.ID = "" },
		"bad target":    func(r *internalconfig.QuotaRule) { r.Target = "team" },
		"no provider":   func(r *internalconfig.QuotaRule) { r.Provider = "" },
		"no account":    func(r *internalconfig.QuotaRule) { r.Target = "account" },
		"bad window":    func(r *internalconfig.QuotaRule) { r.Window = "daily" },
		"left > 100":    func(r *internalconfig.QuotaRule) { r.MinLeftPercent = 101 },
		"within 0":      func(r *internalconfig.QuotaRule) { r.ResetsWithinMinutes = 0 },
		"within 8 days": func(r *internalconfig.QuotaRule) { r.ResetsWithinMinutes = 8 * 24 * 60 },
		"multiplier 1":  func(r *internalconfig.QuotaRule) { r.Multiplier = 1 },
		"multiplier 11": func(r *internalconfig.QuotaRule) { r.Multiplier = 11 },
	} {
		r := valid
		mutate(&r)
		if r.Validate() == nil {
			t.Errorf("%s: expected an error", name)
		}
	}
}

func TestQuotaRuleAlsoCondition(t *testing.T) {
	now := time.Now()
	rule := soonRule("r")
	rule.AlsoWindow, rule.AlsoMinLeftPercent = "weekly", 40
	fiveHourSoon := QuotaWindowSnapshot{Kind: "5h", UsedPercent: 20, ResetsAt: now.Add(10 * time.Minute), ObservedAt: now}
	weekly := func(used float64, observed time.Time) QuotaWindowSnapshot {
		return QuotaWindowSnapshot{Kind: "weekly", UsedPercent: used, ResetsAt: now.Add(72 * time.Hour), ObservedAt: observed}
	}
	cases := []struct {
		name    string
		windows []QuotaWindowSnapshot
		want    string
	}{
		{"weekly has room", []QuotaWindowSnapshot{fiveHourSoon, weekly(50, now)}, QuotaRuleActive},
		{"weekly too low", []QuotaWindowSnapshot{fiveHourSoon, weekly(70, now)}, QuotaRuleAlsoNotEnoughLeft},
		{"weekly missing", []QuotaWindowSnapshot{fiveHourSoon}, QuotaRuleAlsoNoData},
		{"weekly stale", []QuotaWindowSnapshot{fiveHourSoon, weekly(10, now.Add(-time.Hour))}, QuotaRuleAlsoStale},
		{"main condition decides first", []QuotaWindowSnapshot{{Kind: "5h", UsedPercent: 20, ResetsAt: now.Add(3 * time.Hour), ObservedAt: now}, weekly(70, now)}, QuotaRuleResetsLater},
	}
	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			got := EvaluateQuotaRule(rule, "a", tc.windows, now)
			if got.Reason != tc.want || got.Active != (tc.want == QuotaRuleActive) {
				t.Fatalf("got %+v, want %s", got, tc.want)
			}
		})
	}
	if got := EvaluateQuotaRule(rule, "a", []QuotaWindowSnapshot{fiveHourSoon, weekly(70, now)}, now); got.AlsoLeftPercent == nil || *got.AlsoLeftPercent != 30 {
		t.Fatalf("also_left_percent: %+v", got)
	}

	// Selection follows it: the weekly guard keeps a low account from being boosted.
	f := newRuleFixture(t, &RoundRobinSelector{}, map[string]int{"a": 0, "b": 0})
	f.setRules(rule)
	f.source.set(f.id("a"), fiveHourSoon, weekly(70, now))
	if counts := f.counts(20, nil); counts[f.id("a")] != 10 {
		t.Fatalf("guarded rule must not boost, got %v", counts)
	}
	f.source.set(f.id("a"), fiveHourSoon, weekly(50, now))
	if counts := f.counts(20, nil); counts[f.id("a")] != 15 {
		t.Fatalf("rule with weekly room should boost 3×, got %v", counts)
	}

	for name, mutate := range map[string]func(*internalconfig.QuotaRule){
		"same window":       func(r *internalconfig.QuotaRule) { r.AlsoWindow = "5h" },
		"percent 0":         func(r *internalconfig.QuotaRule) { r.AlsoMinLeftPercent = 0 },
		"percent no window": func(r *internalconfig.QuotaRule) { r.AlsoWindow = "" },
		"bad window":        func(r *internalconfig.QuotaRule) { r.AlsoWindow = "daily" },
	} {
		r := rule
		mutate(&r)
		if r.Validate() == nil {
			t.Errorf("%s: expected a validation error", name)
		}
	}
}
