// Package accountappearance defines the saved account appearance contract. The UI imports
// the same catalog, so adding a preset does not require a second API allowlist.
package accountappearance

import (
	"bytes"
	_ "embed"
	"encoding/json"
	"fmt"
	"slices"
)

//go:embed presets.json
var presetJSON []byte

type preset struct {
	ID        string   `json:"id"`
	Providers []string `json:"providers"`
	Shared    bool     `json:"shared"`
}

type presets struct {
	Icons       []preset `json:"icons"`
	Accents     []preset `json:"accents"`
	Backgrounds []preset `json:"backgrounds"`
	Foregrounds []preset `json:"foregrounds"`
}

var catalog = func() presets {
	var c presets
	if err := json.Unmarshal(presetJSON, &c); err != nil {
		panic(err)
	}
	return c
}()

// Appearance stores preset IDs only. Null removes an override and restores defaults.
// Treat the object as one value; nested metadata patches are deliberately rejected.
type Appearance struct {
	Icon       string `json:"icon"`
	Accent     string `json:"accent"`
	Background string `json:"background"`
	Foreground string `json:"foreground"`
}

func contains(options []preset, id string) bool {
	return slices.ContainsFunc(options, func(p preset) bool { return p.ID == id })
}

// Decode validates a complete appearance against the catalog and the credential's provider.
func Decode(raw []byte, provider string) (*Appearance, error) {
	if bytes.Equal(bytes.TrimSpace(raw), []byte("null")) {
		return nil, nil
	}
	var a Appearance
	decoder := json.NewDecoder(bytes.NewReader(raw))
	decoder.DisallowUnknownFields()
	if err := decoder.Decode(&a); err != nil {
		return nil, fmt.Errorf("appearance must be a complete preset object or null")
	}
	validIcon := slices.ContainsFunc(catalog.Icons, func(p preset) bool {
		return p.ID == a.Icon && (p.ID == "provider" || p.Shared || slices.Contains(p.Providers, provider))
	})
	if !validIcon {
		return nil, fmt.Errorf("appearance.icon is not available for this provider")
	}
	for _, field := range []struct {
		name, value string
		options     []preset
	}{
		{"accent", a.Accent, catalog.Accents},
		{"background", a.Background, catalog.Backgrounds},
		{"foreground", a.Foreground, catalog.Foregrounds},
	} {
		if !contains(field.options, field.value) {
			return nil, fmt.Errorf("appearance.%s must be a preset ID", field.name)
		}
	}
	return &a, nil
}

// FromMetadata ignores malformed or obsolete overrides in imported credential files.
func FromMetadata(value any, provider string) *Appearance {
	raw, err := json.Marshal(value)
	if err != nil {
		return nil
	}
	appearance, _ := Decode(raw, provider)
	return appearance
}
