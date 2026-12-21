package modeldiscovery

import (
	"context"
	"errors"
	"net/http"
	"slices"
	"strings"

	"github.com/google/uuid"
)

const claudeAPI = "https://api.anthropic.com"

type claudeCatalogResponse struct {
	Config []struct {
		Models []struct {
			ID           string `json:"id"`
			Name         string `json:"name"`
			Description  string `json:"description"`
			Disabled     bool   `json:"disabled"`
			Capabilities struct {
				Images    *bool `json:"mm_images"`
				WebSearch *bool `json:"web_search"`
			} `json:"capabilities"`
			Runtime struct {
				MaxInputTokens  int      `json:"max_input_tokens"`
				MaxOutputTokens int      `json:"max_output_tokens"`
				EffortLevels    []string `json:"effort_levels"`
				Capabilities    []string `json:"capabilities"`
			} `json:"runtime"`
		} `json:"models"`
	} `json:"model_selector_config"`
}

// FetchClaude reads the selector offered to a signed-in Claude Code account.
// Older credentials without an organization UUID use Anthropic's self-resolving route.
func FetchClaude(ctx context.Context, client *http.Client, token, organization string) (*Catalog, error) {
	endpoint := claudeAPI + "/api/model_selector/cc"
	if organization != "" {
		id, err := uuid.Parse(organization)
		if err != nil {
			return nil, errors.New("invalid Claude organization UUID")
		}
		endpoint = claudeAPI + "/api/organizations/" + id.String() + "/model_selector/cc"
	}
	var payload claudeCatalogResponse
	headers := http.Header{"Anthropic-Beta": {"oauth-2025-04-20"}}
	if err := fetch(ctx, client, endpoint, token, headers, &payload); err != nil {
		return nil, err
	}
	if len(payload.Config) != 1 || payload.Config[0].Models == nil {
		return nil, errors.New("Claude did not return a model selector")
	}

	out := &Catalog{}
	seen := make(map[string]bool)
	for _, entry := range payload.Config[0].Models {
		id := strings.TrimSpace(entry.ID)
		if err := addModelID(seen, id); err != nil {
			return nil, err
		}
		if entry.Disabled || !strings.HasPrefix(id, "claude-") {
			continue
		}
		var modalities []string
		if entry.Capabilities.Images != nil {
			modalities = []string{"text"}
			if *entry.Capabilities.Images {
				modalities = append(modalities, "image")
			}
		}
		out.models = append(out.models, model{
			id: id, name: entry.Name, description: entry.Description,
			contextLength: entry.Runtime.MaxInputTokens, outputLimit: entry.Runtime.MaxOutputTokens,
			modalities: modalities, effortLevels: entry.Runtime.EffortLevels,
			adaptive:        slices.Contains(entry.Runtime.Capabilities, "adaptive_thinking"),
			rejectsDisabled: slices.Contains(entry.Runtime.Capabilities, "rejects_disabled_thinking"),
			webSearch:       entry.Capabilities.WebSearch,
		})
	}
	return out, nil
}
