package auth

import (
	"math"
	"time"

	internalconfig "github.com/router-for-me/CLIProxyAPI/v8/internal/config"
)

// QuotaWeightWindow returns the active quota distribution input. It deliberately
// applies only to round-robin; changing strategy leaves the saved preference dormant.
func (m *Manager) QuotaWeightWindow() string {
	if m == nil {
		return ""
	}
	cfg, _ := m.runtimeConfig.Load().(*internalconfig.Config)
	if cfg == nil || !internalconfig.ValidQuotaWeightWindow(cfg.Routing.QuotaWeightWindow) {
		return ""
	}
	strategy, ok := internalconfig.NormalizeRoutingStrategy(cfg.Routing.Strategy)
	if !ok || strategy != "round-robin" {
		return ""
	}
	return cfg.Routing.QuotaWeightWindow
}

// QuotaDistributionWeights returns hundredths of remaining percentage as integer
// weights. Both uses the tightest remaining percentage across both window kinds.
// A pool must have complete, current observations to compare accounts fairly.
// All-zero pools fall back too: quota telemetry alone must not strand traffic.
func (m *Manager) QuotaDistributionWeights(window string, pool []*Auth, now time.Time) (map[string]int64, string) {
	if window == "" {
		return nil, "disabled"
	}
	if !internalconfig.ValidQuotaWeightWindow(window) {
		return nil, "invalid_window"
	}
	kinds := []string{window}
	if window == "both" {
		kinds = []string{"5h", "weekly"}
	}
	weights := make(map[string]int64, len(pool))
	var total int64
	for _, auth := range pool {
		left := 100.0
		windows := m.QuotaWindowsForAuth(auth)
		for _, kind := range kinds {
			found := false
			for _, w := range windows {
				if w.Kind != kind {
					continue
				}
				found = true
				if math.IsNaN(w.UsedPercent) || math.IsInf(w.UsedPercent, 0) || w.UsedPercent < 0 || w.UsedPercent > 100 {
					return nil, "invalid_data"
				}
				if w.ObservedAt.IsZero() || w.ObservedAt.After(now) || now.Sub(w.ObservedAt) > QuotaRuleStaleAfter {
					return nil, "stale"
				}
				if !w.ResetsAt.After(now) {
					return nil, "reset_passed"
				}
				left = math.Min(left, 100-w.UsedPercent)
			}
			if !found {
				return nil, "no_data"
			}
		}
		weight := int64(math.Round(left * 100))
		weights[auth.ID] = weight
		total += weight
	}
	if total == 0 {
		return nil, "no_remaining_quota"
	}
	return weights, "active"
}
