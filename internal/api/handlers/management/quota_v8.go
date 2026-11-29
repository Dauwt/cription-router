package management

import (
	"bytes"
	"context"
	"fmt"
	"io"
	"net/http"
	"strings"
	"sync"
	"time"

	"github.com/gin-gonic/gin"
	coreauth "github.com/router-for-me/CLIProxyAPI/v8/sdk/cliproxy/auth"
)

// Account quota for the Cription Router UI.
//
// GET  /v8/management/quota          → {"accounts": [AccountQuota...]}; fetches entries older than 5 minutes.
// POST /v8/management/quota/refresh  ← {"names"?: [...]} → same shape; refetches (at most every 30 s per account).
//
// The router calls each provider's usage API with the account's own token, so the browser
// never sees tokens and every provider's response is normalised into QuotaWindow values.

// Provider endpoints. Variables so tests can point them at a fake server.
var (
	claudeUsageURL           = "https://api.anthropic.com/api/oauth/usage"
	claudeProfileURL         = "https://api.anthropic.com/api/oauth/profile"
	codexUsageURL            = "https://chatgpt.com/backend-api/wham/usage"
	antigravityQuotaURLs     = []string{"https://daily-cloudcode-pa.googleapis.com/v1internal:retrieveUserQuotaSummary", "https://daily-cloudcode-pa.sandbox.googleapis.com/v1internal:retrieveUserQuotaSummary", "https://cloudcode-pa.googleapis.com/v1internal:retrieveUserQuotaSummary"}
	antigravityLoadAssistURL = "https://daily-cloudcode-pa.googleapis.com/v1internal:loadCodeAssist"
	xaiBillingURLs           = []string{"https://cli-chat-proxy.grok.com/v1/billing?format=credits", "https://cli-chat-proxy.grok.com/v1/billing"}
	xaiSettingsURL           = "https://cli-chat-proxy.grok.com/v1/settings"
)

const (
	quotaStaleAfter       = 5 * time.Minute
	quotaMinRefresh       = 30 * time.Second
	quotaRequestTimeout   = 20 * time.Second
	quotaFetchConcurrency = 4
	quotaMaxBody          = 2 << 20
)

type QuotaError struct {
	// Kind: "reconnect" (sign-in rejected), "verify" (provider wants the user to verify; see URL),
	// "forbidden" (access denied), "unsupported" (no quota reader for this provider yet), "no_data" or "failed".
	Kind    string `json:"kind"`
	Message string `json:"message"`
	URL     string `json:"url,omitempty"`
}

type AccountQuota struct {
	AuthID     string        `json:"auth_id"`
	Name       string        `json:"name"`
	Provider   string        `json:"provider"`
	Supported  bool          `json:"supported"`
	Plan       string        `json:"plan,omitempty"`
	Windows    []QuotaWindow `json:"windows"`
	ObservedAt *time.Time    `json:"observed_at"`
	Error      *QuotaError   `json:"error,omitempty"`
}

var quotaProviders = map[string]bool{"claude": true, "codex": true, "antigravity": true, "xai": true}

type quotaStore struct {
	mu       sync.Mutex
	entries  map[string]AccountQuota
	inflight map[string]chan struct{}
}

var accountQuotaCache = &quotaStore{entries: map[string]AccountQuota{}, inflight: map[string]chan struct{}{}}

func (h *Handler) GetQuotaV8(c *gin.Context) {
	h.respondQuota(c, nil, false)
}

func (h *Handler) RefreshQuotaV8(c *gin.Context) {
	var body struct {
		Names []string `json:"names"`
	}
	if c.Request.ContentLength > 0 {
		if err := c.ShouldBindJSON(&body); err != nil {
			c.JSON(http.StatusBadRequest, gin.H{"error": "invalid body"})
			return
		}
	}
	h.respondQuota(c, body.Names, true)
}

func (h *Handler) respondQuota(c *gin.Context, names []string, force bool) {
	if h == nil || h.authManager == nil {
		c.JSON(http.StatusServiceUnavailable, gin.H{"error": "core auth manager unavailable"})
		return
	}
	wanted := map[string]bool{}
	for _, n := range names {
		if n = strings.TrimSpace(n); n != "" {
			wanted[n] = true
		}
	}

	var auths []*coreauth.Auth
	for _, auth := range h.authManager.List() {
		if auth == nil || auth.AuthSourceKind() == coreauth.AuthSourceConfig || coreauth.IsPluginVirtualAuth(auth) {
			continue
		}
		auths = append(auths, auth)
	}

	now := time.Now()
	sem := make(chan struct{}, quotaFetchConcurrency)
	var wg sync.WaitGroup
	for _, auth := range auths {
		if !quotaProviders[strings.ToLower(auth.Provider)] {
			continue
		}
		selected := len(wanted) == 0 || wanted[auth.ID] || wanted[auth.FileName]
		cached, ok := accountQuotaCache.get(auth.ID)
		age := time.Duration(1 << 62)
		if ok && cached.ObservedAt != nil {
			age = now.Sub(*cached.ObservedAt)
		}
		needs := !ok || age > quotaStaleAfter || ((force && selected || auth.Status == coreauth.StatusError || auth.Unavailable) && age > quotaMinRefresh)
		if !needs {
			continue
		}
		wg.Add(1)
		go func(auth *coreauth.Auth) {
			defer wg.Done()
			sem <- struct{}{}
			defer func() { <-sem }()
			accountQuotaCache.fetchOnce(auth.ID, func() AccountQuota {
				ctx, cancel := context.WithTimeout(context.WithoutCancel(c.Request.Context()), 2*quotaRequestTimeout)
				defer cancel()
				return h.fetchAccountQuota(ctx, auth)
			})
		}(auth)
	}
	wg.Wait()

	out := make([]AccountQuota, 0, len(auths))
	for _, auth := range auths {
		entry, ok := accountQuotaCache.get(auth.ID)
		if !ok {
			entry = AccountQuota{
				AuthID: auth.ID, Name: auth.FileName, Provider: auth.Provider, Windows: []QuotaWindow{},
				Error: &QuotaError{Kind: "unsupported", Message: "Cription Router can't read quota for this provider yet."},
			}
		}
		out = append(out, entry)
	}
	c.JSON(http.StatusOK, gin.H{"accounts": out})
}

func (s *quotaStore) get(id string) (AccountQuota, bool) {
	s.mu.Lock()
	defer s.mu.Unlock()
	entry, ok := s.entries[id]
	return entry, ok
}

// fetchOnce runs fetch unless another request is already fetching this account, in which case it waits for that result.
func (s *quotaStore) fetchOnce(id string, fetch func() AccountQuota) {
	s.mu.Lock()
	if done, busy := s.inflight[id]; busy {
		s.mu.Unlock()
		<-done
		return
	}
	done := make(chan struct{})
	s.inflight[id] = done
	s.mu.Unlock()

	result := fetch()

	s.mu.Lock()
	s.entries[id] = result
	delete(s.inflight, id)
	s.mu.Unlock()
	close(done)
}

// ---- fetching ---------------------------------------------------------------------

type quotaClient struct {
	h     *Handler
	auth  *coreauth.Auth
	token string
}

func (q *quotaClient) do(ctx context.Context, method, url string, headers map[string]string, body []byte) (int, []byte, error) {
	reqCtx, cancel := context.WithTimeout(ctx, quotaRequestTimeout)
	defer cancel()
	var reader io.Reader
	if body != nil {
		reader = bytes.NewReader(body)
	}
	req, err := http.NewRequestWithContext(reqCtx, method, url, reader)
	if err != nil {
		return 0, nil, err
	}
	for k, v := range headers {
		req.Header.Set(k, strings.ReplaceAll(v, "$TOKEN$", q.token))
	}
	client := &http.Client{Timeout: quotaRequestTimeout, Transport: q.h.apiCallTransport(q.auth, "")}
	resp, err := client.Do(req)
	if err != nil {
		return 0, nil, err
	}
	defer func() { _ = resp.Body.Close() }()
	data, err := io.ReadAll(io.LimitReader(resp.Body, quotaMaxBody))
	return resp.StatusCode, data, err
}

func (h *Handler) fetchAccountQuota(ctx context.Context, auth *coreauth.Auth) AccountQuota {
	now := time.Now().UTC()
	result := AccountQuota{AuthID: auth.ID, Name: auth.FileName, Provider: auth.Provider, Supported: true, Windows: []QuotaWindow{}, ObservedAt: &now}

	// Claude and Codex tokens aren't refreshed by the shared token resolver, so refresh expired ones here.
	if !auth.HasValidAccessToken(time.Now().Add(time.Minute)) {
		if refreshed, err := h.authManager.ForceRefreshAuth(ctx, auth.ID); err == nil && refreshed != nil {
			auth = refreshed
		}
	}
	token, err := h.resolveTokenForAuth(ctx, auth, "")
	if err != nil || strings.TrimSpace(token) == "" {
		result.Error = &QuotaError{Kind: "reconnect", Message: "This account has no usable sign-in. Reconnect it to read its quota."}
		return result
	}
	q := &quotaClient{h: h, auth: auth, token: token}

	switch strings.ToLower(auth.Provider) {
	case "claude":
		h.fetchClaudeQuota(ctx, q, &result)
	case "codex":
		h.fetchCodexQuota(ctx, q, &result, now)
	case "antigravity":
		h.fetchAntigravityQuota(ctx, q, &result)
	case "xai":
		h.fetchXAIQuota(ctx, q, &result)
	}
	return result
}

func providerHTTPError(provider string, status int, err error) *QuotaError {
	switch {
	case err != nil:
		return &QuotaError{Kind: "failed", Message: fmt.Sprintf("Couldn't reach %s: %v", provider, err)}
	case status == http.StatusUnauthorized:
		return &QuotaError{Kind: "reconnect", Message: fmt.Sprintf("%s rejected this account's sign-in (HTTP %d). Reconnect it.", provider, status)}
	case status == http.StatusForbidden:
		return &QuotaError{Kind: "forbidden", Message: fmt.Sprintf("%s denied access to quota data (HTTP 403). Check account permissions or provider restrictions.", provider)}
	case status == http.StatusTooManyRequests:
		return &QuotaError{Kind: "failed", Message: fmt.Sprintf("%s is rate limiting quota checks. Try again in a minute.", provider)}
	default:
		return &QuotaError{Kind: "failed", Message: fmt.Sprintf("%s returned HTTP %d for the quota request.", provider, status)}
	}
}

func isSuccess(status int) bool { return status >= 200 && status < 300 }

func (h *Handler) fetchClaudeQuota(ctx context.Context, q *quotaClient, result *AccountQuota) {
	headers := map[string]string{
		"Authorization":  "Bearer $TOKEN$",
		"anthropic-beta": "oauth-2025-04-20",
		"User-Agent":     "claude-cli/2.1.280 (external, cli)",
		"Accept":         "application/json",
	}
	status, body, err := q.do(ctx, http.MethodGet, claudeUsageURL, headers, nil)
	if err != nil || !isSuccess(status) {
		result.Error = providerHTTPError("Claude", status, err)
		return
	}
	windows, ok := parseClaudeUsage(body)
	if !ok {
		result.Error = &QuotaError{Kind: "failed", Message: "Claude returned a quota response Cription Router couldn't read."}
		return
	}
	result.Windows = windows
	if status, body, err := q.do(ctx, http.MethodGet, claudeProfileURL, headers, nil); err == nil && isSuccess(status) {
		result.Plan = claudePlan(body)
	}
}

func (h *Handler) fetchCodexQuota(ctx context.Context, q *quotaClient, result *AccountQuota, now time.Time) {
	headers := map[string]string{
		"Authorization": "Bearer $TOKEN$",
		"Content-Type":  "application/json",
		"User-Agent":    "codex-tui/0.149.1 (Mac OS 26.5.2; arm64) iTerm.app/3.6.11 (codex-tui; 0.149.1)",
	}
	accountID := strings.TrimSpace(fmt.Sprint(q.auth.Metadata["account_id"]))
	if accountID == "" || accountID == "<nil>" {
		accountID = strings.TrimSpace(fmt.Sprint(extractCodexIDTokenClaims(q.auth)["chatgpt_account_id"]))
	}
	if accountID != "" && accountID != "<nil>" {
		headers["Chatgpt-Account-Id"] = accountID
	}
	status, body, err := q.do(ctx, http.MethodGet, codexUsageURL, headers, nil)
	if err != nil || !isSuccess(status) {
		result.Error = providerHTTPError("Codex", status, err)
		return
	}
	windows, plan, ok := parseCodexUsage(body, now)
	if !ok {
		result.Error = &QuotaError{Kind: "failed", Message: "Codex returned a quota response Cription Router couldn't read."}
		return
	}
	result.Windows = windows
	result.Plan = plan
	if result.Plan == "" {
		result.Plan = codexPlanName(fmt.Sprint(extractCodexIDTokenClaims(q.auth)["plan_type"]))
	}
}

func (h *Handler) fetchAntigravityQuota(ctx context.Context, q *quotaClient, result *AccountQuota) {
	project := ""
	if v, ok := q.auth.Metadata["project_id"].(string); ok {
		project = strings.TrimSpace(v)
	}
	if project == "" {
		result.Error = &QuotaError{Kind: "reconnect", Message: "No Google Cloud project is stored for this account. Reconnect it."}
		return
	}
	headers := map[string]string{
		"Authorization": "Bearer $TOKEN$",
		"Content-Type":  "application/json",
		"User-Agent":    "antigravity/hub/2.23.0 darwin/arm64",
	}
	payload := []byte(fmt.Sprintf(`{"project":%q}`, project))
	merged := map[string]int{}
	var lastErr *QuotaError
	for _, url := range antigravityQuotaURLs {
		status, body, err := q.do(ctx, http.MethodPost, url, headers, payload)
		if err == nil && status == http.StatusForbidden {
			if verify := antigravityValidationURL(body); verify != "" {
				result.Error = &QuotaError{Kind: "verify", Message: "Google wants you to verify this account before it can be used.", URL: verify}
				return
			}
		}
		if err != nil || !isSuccess(status) {
			lastErr = providerHTTPError("Antigravity", status, err)
			continue
		}
		windows, ok := parseAntigravitySummary(body)
		if !ok {
			continue
		}
		gemini := false
		for _, w := range windows {
			if i, seen := merged[w.ID]; seen {
				result.Windows[i] = w
			} else {
				merged[w.ID] = len(result.Windows)
				result.Windows = append(result.Windows, w)
			}
			gemini = gemini || strings.HasPrefix(w.ID, "gemini-")
		}
		if gemini {
			break
		}
	}
	if len(result.Windows) == 0 && lastErr != nil {
		result.Error = lastErr
		return
	}
	if status, body, err := q.do(ctx, http.MethodPost, antigravityLoadAssistURL, headers, []byte(`{"metadata":{"ideType":"ANTIGRAVITY"}}`)); err == nil && isSuccess(status) {
		result.Plan = antigravityPlan(body)
	}
	if len(result.Windows) == 0 {
		result.Error = &QuotaError{Kind: "no_data", Message: "Antigravity didn't report any quota for this account."}
	}
}

func (h *Handler) fetchXAIQuota(ctx context.Context, q *quotaClient, result *AccountQuota) {
	headers := map[string]string{
		"Authorization":         "Bearer $TOKEN$",
		"x-xai-token-auth":      "xai-grok-cli",
		"x-grok-client-version": "1.0.70",
		"accept":                "*/*",
		"user-agent":            "grok-pager/1.0.70 grok-shell/1.0.70 (macos; aarch64)",
	}
	if sub, ok := q.auth.Metadata["sub"].(string); ok && strings.TrimSpace(sub) != "" {
		headers["x-userid"] = strings.TrimSpace(sub)
	}
	var lastErr *QuotaError
	for _, url := range xaiBillingURLs {
		status, body, err := q.do(ctx, http.MethodGet, url, headers, nil)
		if err != nil || !isSuccess(status) {
			lastErr = providerHTTPError("xAI", status, err)
			continue
		}
		if window, ok := parseXAIBilling(body); ok {
			result.Windows = []QuotaWindow{window}
			break
		}
	}
	if status, body, err := q.do(ctx, http.MethodGet, xaiSettingsURL, headers, nil); err == nil && isSuccess(status) {
		result.Plan = xaiPlan(body)
	}
	if len(result.Windows) == 0 {
		if lastErr != nil && lastErr.Kind == "reconnect" {
			result.Error = lastErr
			return
		}
		result.Error = &QuotaError{Kind: "no_data", Message: "xAI doesn't report quota totals for this account."}
	}
}
