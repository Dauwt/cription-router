package auth

import (
	"fmt"
	"math"
	"net/http"
	"testing"
	"time"

	internalconfig "github.com/router-for-me/CLIProxyAPI/v8/internal/config"
	"github.com/router-for-me/CLIProxyAPI/v8/internal/registry"
	cliproxyexecutor "github.com/router-for-me/CLIProxyAPI/v8/sdk/cliproxy/executor"
)

func TestQuotaDistributionSelection(t *testing.T) {
	for _, window := range []string{"5h", "weekly", "both"} {
		t.Run(window, func(t *testing.T) {
			f := newRuleFixture(t, &RoundRobinSelector{}, map[string]int{"a": 1, "b": 1, "c": 0})
			cfg := &internalconfig.Config{}
			cfg.Routing.QuotaWeightWindow = window
			f.manager.SetConfig(cfg)
			for _, kind := range []string{"5h", "weekly"} {
				a, b := fiveHour(20, time.Hour), fiveHour(60, time.Hour)
				a.Kind, b.Kind = kind, kind
				if f.source.windows == nil {
					f.source.windows = map[string][]QuotaWindowSnapshot{}
				}
				f.source.windows[f.id("a")] = append(f.source.windows[f.id("a")], a)
				f.source.windows[f.id("b")] = append(f.source.windows[f.id("b")], b)
			}
			counts := f.counts(300, nil)
			if counts[f.id("a")] != 200 || counts[f.id("b")] != 100 || counts[f.id("c")] != 0 {
				t.Fatal(counts)
			}
			f.source.set(f.id("b"))
			counts = f.counts(100, nil)
			if counts[f.id("a")] != 50 || counts[f.id("b")] != 50 {
				t.Fatal(counts)
			}
		})
	}
}

func TestQuotaDistributionRejectsUntrustworthyData(t *testing.T) {
	now := time.Now()
	valid := fiveHour(20, time.Hour)
	cases := map[string]QuotaWindowSnapshot{
		"stale": valid, "reset": valid, "future": valid, "nan": valid, "infinite": valid, "negative": valid, "over100": valid,
	}
	w := cases["stale"]
	w.ObservedAt = now.Add(-16 * time.Minute)
	cases["stale"] = w
	w = cases["reset"]
	w.ResetsAt = now.Add(-time.Second)
	cases["reset"] = w
	w = cases["future"]
	w.ObservedAt = now.Add(time.Hour)
	cases["future"] = w
	w = cases["nan"]
	w.UsedPercent = math.NaN()
	cases["nan"] = w
	w = cases["infinite"]
	w.UsedPercent = math.Inf(1)
	cases["infinite"] = w
	w = cases["negative"]
	w.UsedPercent = -1
	cases["negative"] = w
	w = cases["over100"]
	w.UsedPercent = 101
	cases["over100"] = w
	for name, w := range cases {
		t.Run(name, func(t *testing.T) {
			f := newRuleFixture(t, &RoundRobinSelector{}, map[string]int{"a": 1})
			f.source.set(f.id("a"), w)
			weights, reason := f.manager.QuotaDistributionWeights("5h", f.manager.List(), time.Now())
			if weights != nil || reason == "active" {
				t.Fatalf("%v %s", weights, reason)
			}
		})
	}
}

func TestQuotaDistributionBothAndBoosts(t *testing.T) {
	f := newRuleFixture(t, &RoundRobinSelector{}, map[string]int{"a": 1, "b": 1})
	cfg := &internalconfig.Config{}
	cfg.Routing.QuotaWeightWindow = "both"
	cfg.Routing.QuotaRules = []internalconfig.QuotaRule{soonRule("boost")}
	f.manager.SetConfig(cfg)
	a, b := fiveHour(20, 20*time.Minute), fiveHour(60, time.Hour)
	aw, bw := fiveHour(80, time.Hour), fiveHour(60, time.Hour)
	aw.Kind, bw.Kind = "weekly", "weekly"
	f.source.set(f.id("a"), a, aw)
	f.source.set(f.id("b"), b, bw)
	// A has min(80,20)=20, boosted 3x; B has min(40,40)=40.
	counts := f.counts(100, nil)
	if counts[f.id("a")] != 60 || counts[f.id("b")] != 40 {
		t.Fatal(counts)
	}
}

func TestQuotaDistributionStickyChats(t *testing.T) {
	selector := NewSessionAffinitySelectorWithConfig(SessionAffinityConfig{Fallback: &RoundRobinSelector{}, TTL: time.Hour})
	t.Cleanup(selector.Stop)
	f := newRuleFixture(t, selector, map[string]int{"a": 0, "b": 0})
	opts := func(name string) func(int) cliproxyexecutor.Options {
		return func(int) cliproxyexecutor.Options {
			return cliproxyexecutor.Options{Headers: http.Header{"X-Session-Id": []string{name}}}
		}
	}
	first := f.counts(1, opts("bound"))
	cfg := &internalconfig.Config{}
	cfg.Routing.QuotaWeightWindow = "5h"
	f.manager.SetConfig(cfg)
	f.source.set(f.id("a"), fiveHour(20, time.Hour))
	f.source.set(f.id("b"), fiveHour(60, time.Hour))
	for id := range first {
		if got := f.counts(20, opts("bound")); got[id] != 20 {
			t.Fatal(got)
		}
	}
	fresh := map[string]int{}
	for i := range 30 {
		for id, n := range f.counts(1, opts(fmt.Sprintf("fresh-%d", i))) {
			fresh[id] += n
		}
	}
	if fresh[f.id("a")] != 20 || fresh[f.id("b")] != 10 {
		t.Fatal(fresh)
	}
}

func TestQuotaDistributionChangingWeightScalePreservesFairness(t *testing.T) {
	r := &quotaRuleRuntime{}
	r.pickSmooth("route", map[string]int64{"a": 8000, "b": 4000})
	counts := map[string]int{}
	for range 100 {
		counts[r.pickSmooth("route", map[string]int64{"a": 1, "b": 1})]++
	}
	if counts["a"] != 50 || counts["b"] != 50 {
		t.Fatal(counts)
	}
}

func TestQuotaDistributionZeroAndIncompleteWindows(t *testing.T) {
	f := newRuleFixture(t, &RoundRobinSelector{}, map[string]int{"a": 1, "b": 1})
	cfg := &internalconfig.Config{}
	cfg.Routing.QuotaWeightWindow = "5h"
	f.manager.SetConfig(cfg)
	f.source.set(f.id("a"), fiveHour(100, time.Hour))
	f.source.set(f.id("b"), fiveHour(50, time.Hour))
	if counts := f.counts(20, nil); counts[f.id("b")] != 20 {
		t.Fatal(counts)
	}
	f.source.set(f.id("b"), fiveHour(100, time.Hour))
	if counts := f.counts(20, nil); counts[f.id("a")] != 10 || counts[f.id("b")] != 10 {
		t.Fatal(counts)
	}
	cfg.Routing.QuotaWeightWindow = "both"
	f.manager.SetConfig(cfg)
	if counts := f.counts(20, nil); counts[f.id("a")] != 10 || counts[f.id("b")] != 10 {
		t.Fatal(counts)
	}
}

func TestQuotaDistributionStrategyAliases(t *testing.T) {
	for _, strategy := range []string{"", "round-robin", "roundrobin", "rr", " RR ", " Round-Robin "} {
		t.Run(strategy, func(t *testing.T) {
			f := newRuleFixture(t, &RoundRobinSelector{}, map[string]int{"a": 1, "b": 1})
			cfg := &internalconfig.Config{}
			cfg.Routing.Strategy = strategy
			cfg.Routing.QuotaWeightWindow = "5h"
			f.manager.SetConfig(cfg)
			if f.manager.QuotaWeightWindow() != "5h" || !f.manager.quotaRulesTargetProviders([]string{"claude"}) {
				t.Fatal("alias disabled quota selection or polling")
			}
			f.source.set(f.id("a"), fiveHour(20, time.Hour))
			f.source.set(f.id("b"), fiveHour(60, time.Hour))
			counts := f.counts(30, nil)
			if counts[f.id("a")] != 20 || counts[f.id("b")] != 10 {
				t.Fatal(counts)
			}
		})
	}
	for _, strategy := range []string{"wrr", " WRR ", "ff", " FILLFIRST ", "unknown"} {
		f := newRuleFixture(t, &RoundRobinSelector{}, map[string]int{"a": 1})
		cfg := &internalconfig.Config{}
		cfg.Routing.Strategy = strategy
		cfg.Routing.QuotaWeightWindow = "5h"
		f.manager.SetConfig(cfg)
		if f.manager.QuotaWeightWindow() != "" {
			t.Fatalf("quota weighting active for %q", strategy)
		}
	}
}

func TestQuotaDistributionCodexWebsocketPreference(t *testing.T) {
	for _, mixed := range []bool{false, true} {
		for _, sticky := range []bool{false, true} {
			for _, knownQuota := range []bool{false, true} {
				t.Run(fmt.Sprintf("mixed=%t/sticky=%t/quota=%t", mixed, sticky, knownQuota), func(t *testing.T) {
					var selector Selector = &RoundRobinSelector{}
					if sticky {
						affinity := NewSessionAffinitySelector(selector)
						t.Cleanup(affinity.Stop)
						selector = affinity
					}
					manager := NewManager(nil, selector, nil)
					manager.RegisterExecutor(schedulerTestExecutor{provider: "codex"})
					source := &fakeQuotaSource{}
					manager.SetQuotaWindowSource(source)
					cfg := &internalconfig.Config{}
					cfg.Routing.QuotaWeightWindow = "weekly"
					manager.SetConfig(cfg)
					model := "quota-ws-model-" + t.Name()
					httpID, wsID := t.Name()+"-a-http", t.Name()+"-b-ws"
					for _, auth := range []*Auth{
						{ID: httpID, Provider: "codex", Attributes: map[string]string{"priority": "0"}},
						{ID: wsID, Provider: "codex", Attributes: map[string]string{"priority": "0", "websockets": "true"}},
					} {
						registry.GetGlobalRegistry().RegisterClient(auth.ID, "codex", []*registry.ModelInfo{{ID: model}})
						t.Cleanup(func() { registry.GetGlobalRegistry().UnregisterClient(auth.ID) })
						if _, err := manager.Register(WithSkipPersist(t.Context()), auth); err != nil {
							t.Fatal(err)
						}
						if knownQuota {
							w := fiveHour(20, time.Hour)
							w.Kind = "weekly"
							if auth.ID == wsID {
								w.UsedPercent = 60
							}
							source.set(auth.ID, w)
						}
					}
					pick := func(websocket bool, i int) *Auth {
						ctx := t.Context()
						if websocket {
							ctx = cliproxyexecutor.WithDownstreamWebsocket(ctx)
						}
						opts := cliproxyexecutor.Options{Headers: http.Header{"X-Session-Id": []string{fmt.Sprintf("ws=%t/chat=%d", websocket, i)}}}
						var auth *Auth
						var err error
						if mixed {
							auth, _, _, err = manager.pickNextMixed(ctx, []string{"codex"}, model, opts, nil)
						} else {
							auth, _, err = manager.pickNext(ctx, "codex", model, opts, nil)
						}
						if err != nil || auth == nil {
							t.Fatalf("pick failed: %v", err)
						}
						return auth
					}
					for i := range 12 {
						if got := pick(true, i); got.ID != wsID {
							t.Fatalf("websocket selected HTTP-only auth %q", got.ID)
						}
					}
					// Ordinary HTTP clients retain the normal distribution across both accounts.
					counts := map[string]int{}
					for i := range 12 {
						counts[pick(false, i).ID]++
					}
					wantHTTP := 6
					if knownQuota {
						wantHTTP = 8
					}
					if counts[httpID] != wantHTTP || counts[wsID] != 12-wantHTTP {
						t.Fatal(counts)
					}
					// Once the websocket account cannot serve this attempt, HTTP remains a fallback.
					ctx := cliproxyexecutor.WithDownstreamWebsocket(t.Context())
					opts := cliproxyexecutor.Options{Headers: http.Header{"X-Session-Id": []string{"fallback-chat"}}}
					tried := map[string]struct{}{wsID: {}}
					var fallback *Auth
					var err error
					if mixed {
						fallback, _, _, err = manager.pickNextMixed(ctx, []string{"codex"}, model, opts, tried)
					} else {
						fallback, _, err = manager.pickNext(ctx, "codex", model, opts, tried)
					}
					if err != nil || fallback == nil || fallback.ID != httpID {
						t.Fatalf("HTTP fallback failed: %v %v", fallback, err)
					}

				})
			}
		}
	}
}

func TestQuotaDistributionMixedProvidersKeepTheirShares(t *testing.T) {
	manager := NewManager(nil, &RoundRobinSelector{}, nil)
	cfg := &internalconfig.Config{}
	cfg.Routing.QuotaWeightWindow = "weekly"
	manager.SetConfig(cfg)
	for _, provider := range []string{"claude", "codex"} {
		manager.RegisterExecutor(schedulerTestExecutor{provider: provider})
	}
	model := "quota-mixed-transport-" + t.Name()
	for _, auth := range []*Auth{
		{ID: "mixed-claude", Provider: "claude"},
		{ID: "mixed-codex-http", Provider: "codex"},
		{ID: "mixed-codex-ws", Provider: "codex", Attributes: map[string]string{"websockets": "true"}},
	} {
		registry.GetGlobalRegistry().RegisterClient(auth.ID, auth.Provider, []*registry.ModelInfo{{ID: model}})
		t.Cleanup(func() { registry.GetGlobalRegistry().UnregisterClient(auth.ID) })
		if _, err := manager.Register(WithSkipPersist(t.Context()), auth); err != nil {
			t.Fatal(err)
		}
	}
	counts := map[string]int{}
	for range 30 {
		auth, _, _, err := manager.pickNextMixed(cliproxyexecutor.WithDownstreamWebsocket(t.Context()), []string{"claude", "codex"}, model, cliproxyexecutor.Options{}, nil)
		if err != nil || auth == nil {
			t.Fatalf("pick failed: %v", err)
		}
		counts[auth.ID]++
	}
	if counts["mixed-claude"] != 10 || counts["mixed-codex-http"] != 10 || counts["mixed-codex-ws"] != 10 {
		t.Fatal(counts)
	}
}
