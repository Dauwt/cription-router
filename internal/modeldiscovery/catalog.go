package modeldiscovery

import (
	"reflect"
	"slices"

	"github.com/router-for-me/CLIProxyAPI/v8/internal/registry"
)

// Catalog is an immutable snapshot of the models a provider offered to one
// subscription. A nil catalog means discovery has not succeeded.
type Catalog struct {
	models []model
}

type model struct {
	id, name, description      string
	contextLength, outputLimit int
	modalities, effortLevels   []string
	adaptive, rejectsDisabled  bool
	webSearch                  *bool
	hidden                     bool
}

func (c *Catalog) Equal(other *Catalog) bool {
	return c == other || (c != nil && other != nil && reflect.DeepEqual(c.models, other.models))
}

// Resolve uses the shared catalog for metadata on matching IDs. The discovered
// list determines membership. Known hidden Codex models remain available for
// internal client flows such as review.
func (c *Catalog) Resolve(provider string, fallback []*registry.ModelInfo) []*registry.ModelInfo {
	if c == nil {
		return fallback
	}
	known := make(map[string]*registry.ModelInfo, len(fallback))
	for _, info := range fallback {
		if info != nil {
			known[info.ID] = info
		}
	}
	out := make([]*registry.ModelInfo, 0, len(c.models))
	for _, row := range c.models {
		base := known[row.id]
		if row.hidden && base == nil {
			continue
		}
		info := &registry.ModelInfo{ID: row.id, Object: "model", Type: "openai", OwnedBy: "openai", Version: row.id}
		if provider == "claude" {
			info.Type, info.OwnedBy = "claude", "anthropic"
		}
		if base != nil {
			*info = *base
		}
		if row.name != "" {
			info.DisplayName = row.name
		}
		if row.description != "" {
			info.Description = row.description
		}
		if row.contextLength > 0 {
			info.ContextLength = row.contextLength
		}
		if row.outputLimit > 0 {
			info.MaxCompletionTokens = row.outputLimit
		}
		if len(row.modalities) > 0 {
			info.SupportedInputModalities = slices.Clone(row.modalities)
		}
		if len(row.effortLevels) > 0 || row.adaptive || row.rejectsDisabled {
			thinking := registry.ThinkingSupport{}
			if info.Thinking != nil {
				thinking = *info.Thinking
			}
			if len(row.effortLevels) > 0 {
				thinking.Levels = slices.Clone(row.effortLevels)
			}
			if row.adaptive {
				thinking.DynamicAllowed = true
			}
			if row.rejectsDisabled {
				thinking.ZeroAllowed = false
				thinking.DisableType = ""
			}
			info.Thinking = &thinking
		}
		if row.webSearch != nil {
			capabilities := registry.NativeCapabilities{}
			if info.NativeCapabilities != nil {
				capabilities = *info.NativeCapabilities
			}
			supported := *row.webSearch
			capabilities.WebSearch = &supported
			info.NativeCapabilities = &capabilities
		}
		out = append(out, info)
	}
	return out
}
