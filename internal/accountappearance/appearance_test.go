package accountappearance

import (
	"fmt"
	"testing"
)

func TestProviderAndSharedIconChoices(t *testing.T) {
	for _, tc := range []struct {
		provider, icon string
		valid          bool
	}{
		{"claude", "provider", true}, {"claude", "claude-logo", true}, {"claude", "chatgpt-logo", false},
		{"codex", "chatgpt-logo", true}, {"codex", "claude-logo", false}, {"unknown", "orbit", true},
		{"unknown", "provider", true}, {"unknown", "leaf", true}, {"codex", "bolt", true}, {"claude", "summit", true},
	} {
		t.Run(tc.provider+"/"+tc.icon, func(t *testing.T) {
			a, err := Decode([]byte(fmt.Sprintf(`{"icon":%q,"accent":"rose","background":"provider","foreground":"provider"}`, tc.icon)), tc.provider)
			if (err == nil) != tc.valid || (a != nil) != tc.valid {
				t.Fatalf("Decode = %v, %v", a, err)
			}
		})
	}
	if a, err := Decode([]byte("null"), "claude"); a != nil || err != nil {
		t.Fatalf("reset = %v %v", a, err)
	}
	if a := FromMetadata(map[string]any{"icon": "obsolete"}, "claude"); a != nil {
		t.Fatal("invalid imported appearance should use defaults")
	}
}
