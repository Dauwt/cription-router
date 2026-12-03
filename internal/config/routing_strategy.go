package config

import "strings"

// NormalizeRoutingStrategy is the shared strategy-name contract for management,
// selector construction, and routing features that depend on the selected strategy.
// Unknown names return false so API callers can reject invalid settings; runtime
// callers may retain their existing default behavior.
func NormalizeRoutingStrategy(strategy string) (string, bool) {
	switch strings.ToLower(strings.TrimSpace(strategy)) {
	case "", "round-robin", "roundrobin", "rr":
		return "round-robin", true
	case "weighted-round-robin", "weightedroundrobin", "wrr":
		return "weighted-round-robin", true
	case "fill-first", "fillfirst", "ff":
		return "fill-first", true
	default:
		return "", false
	}
}
