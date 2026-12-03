package config

import "testing"

func TestNormalizeRoutingStrategy(t *testing.T) {
	for _, group := range []struct {
		want  string
		names []string
	}{
		{"round-robin", []string{"", "round-robin", "roundrobin", "rr", " RR ", " Round-Robin "}},
		{"weighted-round-robin", []string{"weighted-round-robin", "weightedroundrobin", "wrr", " WRR "}},
		{"fill-first", []string{"fill-first", "fillfirst", "ff", " FF "}},
	} {
		for _, name := range group.names {
			if got, ok := NormalizeRoutingStrategy(name); !ok || got != group.want {
				t.Errorf("%q: got %q, %t; want %q", name, got, ok, group.want)
			}
		}
	}
	if _, ok := NormalizeRoutingStrategy("unknown"); ok {
		t.Fatal("unknown strategy accepted")
	}
}
