package modeldiscovery

import (
	"io"
	"net/http"
	"strings"
	"testing"

	"github.com/router-for-me/CLIProxyAPI/v8/internal/registry"
)

type roundTripFunc func(*http.Request) (*http.Response, error)

func (f roundTripFunc) RoundTrip(req *http.Request) (*http.Response, error) {
	return f(req)
}

func TestFetchClaudeOpus56(t *testing.T) {
	const org = "01234567-89ab-cdef-0123-456789abcdef"
	client := &http.Client{Transport: roundTripFunc(func(req *http.Request) (*http.Response, error) {
		if req.URL.String() != "https://api.anthropic.com/api/organizations/"+org+"/model_selector/cc" ||
			req.Header.Get("Authorization") != "Bearer test-token" || req.Header.Get("Anthropic-Beta") != "oauth-2025-04-20" {
			t.Fatalf("unexpected Claude request: %s", req.URL)
		}
		return &http.Response{StatusCode: http.StatusOK, Body: io.NopCloser(strings.NewReader(`{
			"model_selector_config":[{"models":[
				{"id":"claude-opus-5-6","name":"Opus 5.6","capabilities":{"mm_images":true,"web_search":true},"runtime":{
					"max_input_tokens":1000000,"max_output_tokens":128000,"effort_levels":["low","max"],
					"capabilities":["adaptive_thinking","rejects_disabled_thinking"]}},
				{"id":"claude-sonnet-4-6","disabled":true}
			]}]
		}`))}, nil
	})}
	catalog, err := FetchClaude(t.Context(), client, "test-token", org)
	if err != nil {
		t.Fatal(err)
	}
	models := catalog.Resolve("claude", []*registry.ModelInfo{{ID: "claude-sonnet-4-6"}})
	if len(models) != 1 || models[0].ID != "claude-opus-5-6" || models[0].ContextLength != 1000000 ||
		models[0].MaxCompletionTokens != 128000 || !models[0].Thinking.DynamicAllowed || models[0].Thinking.ZeroAllowed ||
		!*models[0].NativeCapabilities.WebSearch {
		t.Fatalf("unexpected Claude models: %+v", models)
	}
}

func TestFetchCodexRespectsAvailability(t *testing.T) {
	client := &http.Client{Transport: roundTripFunc(func(req *http.Request) (*http.Response, error) {
		if req.URL.Host != "chatgpt.com" || req.URL.Path != "/backend-api/codex/models" ||
			req.URL.Query().Get("client_version") == "" || req.Header.Get("Chatgpt-Account-Id") != "workspace" {
			t.Fatalf("unexpected Codex request: %s", req.URL)
		}
		return &http.Response{StatusCode: http.StatusOK, Body: io.NopCloser(strings.NewReader(`{"models":[
			{"slug":"gpt-new","visibility":"list","supported_in_api":true},
			{"slug":"gpt-no","supported_in_api":false},
			{"slug":"codex-auto-review","visibility":"hide"},
			{"slug":"gpt-hidden","visibility":"hide"},
			{"slug":"gpt-cloud","allow_only_codex_cloud_agent_orchestrator":true}
		]}`))}, nil
	})}
	catalog, err := FetchCodex(t.Context(), client, "test-token", "workspace")
	if err != nil {
		t.Fatal(err)
	}
	models := catalog.Resolve("codex", []*registry.ModelInfo{{ID: "codex-auto-review", MaxCompletionTokens: 1024}})
	if len(models) != 2 || models[0].ID != "gpt-new" || models[1].ID != "codex-auto-review" ||
		models[1].MaxCompletionTokens != 1024 {
		t.Fatalf("unexpected Codex models: %+v", models)
	}
}

func TestFetchRejectsRedirect(t *testing.T) {
	calls := 0
	client := &http.Client{Transport: roundTripFunc(func(req *http.Request) (*http.Response, error) {
		calls++
		return &http.Response{StatusCode: http.StatusTemporaryRedirect, Header: http.Header{
			"Location": {"https://example.com/models"},
		}, Body: http.NoBody}, nil
	})}
	if _, err := FetchClaude(t.Context(), client, "test-token", ""); err == nil || calls != 1 {
		t.Fatalf("redirect was accepted: calls=%d, error=%v", calls, err)
	}
}
