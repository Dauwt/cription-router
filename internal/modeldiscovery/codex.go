package modeldiscovery

import (
	"context"
	"errors"
	"net/http"
	"strings"
)

const (
	codexAPI = "https://chatgpt.com/backend-api/codex"
	// CodexClientVersion is the model catalog protocol version used by both
	// subscription discovery and the offline catalog fetcher.
	CodexClientVersion = "0.169.0"
)

type codexCatalogResponse struct {
	Models []struct {
		Slug            string   `json:"slug"`
		DisplayName     string   `json:"display_name"`
		Description     string   `json:"description"`
		ContextWindow   int      `json:"context_window"`
		InputModalities []string `json:"input_modalities"`
		Visibility      string   `json:"visibility"`
		SupportedInAPI  *bool    `json:"supported_in_api"`
		WorkspaceOnly   bool     `json:"allow_only_chatgpt_workspace_executor"`
		CloudOnly       bool     `json:"allow_only_codex_cloud_agent_orchestrator"`
		ReasoningLevels []struct {
			Effort string `json:"effort"`
		} `json:"supported_reasoning_levels"`
	} `json:"models"`
}

func FetchCodex(ctx context.Context, client *http.Client, token, account string) (*Catalog, error) {
	headers := make(http.Header)
	headers.Set("Originator", "codex_cli_rs")
	headers.Set("User-Agent", "codex_cli_rs/"+CodexClientVersion)
	if account != "" {
		headers.Set("Chatgpt-Account-Id", account)
	}
	var payload codexCatalogResponse
	if err := fetch(ctx, client, codexAPI+"/models?client_version="+CodexClientVersion, token, headers, &payload); err != nil {
		return nil, err
	}
	if payload.Models == nil {
		return nil, errors.New("Codex did not return a models list")
	}

	out := &Catalog{}
	seen := make(map[string]bool)
	for _, entry := range payload.Models {
		id := strings.TrimSpace(entry.Slug)
		if err := addModelID(seen, id); err != nil {
			return nil, err
		}
		if entry.CloudOnly || entry.WorkspaceOnly || (entry.SupportedInAPI != nil && !*entry.SupportedInAPI) {
			continue
		}
		levels := make([]string, 0, len(entry.ReasoningLevels))
		for _, level := range entry.ReasoningLevels {
			if level.Effort != "" {
				levels = append(levels, level.Effort)
			}
		}
		out.models = append(out.models, model{
			id: id, name: entry.DisplayName, description: entry.Description,
			contextLength: entry.ContextWindow, modalities: entry.InputModalities,
			effortLevels: levels, hidden: entry.Visibility != "" && entry.Visibility != "list",
		})
	}
	return out, nil
}
