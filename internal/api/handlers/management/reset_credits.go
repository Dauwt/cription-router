package management

// Provider reset contracts follow T3 Code's claudeResetCredits.ts and cliproxyApi.ts.
// Keep these separate from scheduled window resets and purchased usage balances.
import (
	"context"
	"encoding/json"
	"net/http"
	"net/url"
	"regexp"
	"sort"
	"strings"
	"time"

	"github.com/gin-gonic/gin"
	"github.com/google/uuid"
	coreauth "github.com/router-for-me/CLIProxyAPI/v8/sdk/cliproxy/auth"
)

var (
	codexResetCreditsURL = "https://chatgpt.com/backend-api/wham/rate-limit-reset-credits"
	claudeResetBaseURL   = "https://api.anthropic.com"
	claudeGrantID        = regexp.MustCompile(`^[a-z0-9_-]{1,40}$`)
)

type ResetCredit struct {
	ID        string     `json:"id"`
	Remaining int        `json:"remaining"` // A Claude grant can contain multiple resets.
	ExpiresAt *time.Time `json:"expires_at"`
}

type ResetCredits struct {
	AvailableCount int           `json:"available_count"`
	Credits        []ResetCredit `json:"credits"`
	Error          *QuotaError   `json:"error,omitempty"`
}

func creditsUnavailable(message string) *ResetCredits {
	return &ResetCredits{Credits: []ResetCredit{}, Error: &QuotaError{Kind: "failed", Message: message}}
}

func sortResetCredits(result *ResetCredits) *ResetCredits {
	sort.SliceStable(result.Credits, func(i, j int) bool {
		a, b := result.Credits[i].ExpiresAt, result.Credits[j].ExpiresAt
		return a != nil && (b == nil || a.Before(*b))
	})
	for _, c := range result.Credits {
		result.AvailableCount += c.Remaining
	}
	return result
}

func claudeCreditsUsageURL() string {
	u, _ := url.Parse(claudeUsageURL)
	query := u.Query()
	query.Set("cedar_ember", "1")
	u.RawQuery = query.Encode()
	return u.String()
}

func parseClaudeResetCredits(body []byte, now time.Time) *ResetCredits {
	var response struct {
		Block json.RawMessage `json:"cedar_ember"`
	}
	if json.Unmarshal(body, &response) != nil {
		return creditsUnavailable("Claude returned unreadable reset data.")
	}
	// Omission means this account/API has not supplied the capability, not a zero balance.
	if len(response.Block) == 0 || string(response.Block) == "null" {
		return nil
	}
	var block struct {
		Eligible *bool             `json:"eligible"`
		Next     string            `json:"next_grant_id"`
		Grants   []json.RawMessage `json:"grants"`
	}
	if json.Unmarshal(response.Block, &block) != nil || block.Eligible == nil {
		return creditsUnavailable("Claude returned unreadable reset data.")
	}
	result := &ResetCredits{Credits: []ResetCredit{}}
	if !*block.Eligible {
		return result
	}
	hasNext := false
	seen := map[string]bool{}
	for _, raw := range block.Grants {
		var grant struct {
			ID     string  `json:"id"`
			Left   int     `json:"resets_left"`
			Ends   *string `json:"ends_at"`
			Paused bool    `json:"paused"`
			Usable bool    `json:"usable_now"`
		}
		if json.Unmarshal(raw, &grant) != nil || !claudeGrantID.MatchString(grant.ID) || grant.Left <= 0 || seen[grant.ID] || grant.Paused || !grant.Usable {
			continue
		}
		var expires *time.Time
		if grant.Ends != nil {
			t, err := time.Parse(time.RFC3339Nano, *grant.Ends)
			if err != nil || !t.After(now) {
				continue
			}
			expires = &t
		}
		seen[grant.ID] = true
		if grant.ID == block.Next {
			hasNext = true
		}
		result.Credits = append(result.Credits, ResetCredit{ID: grant.ID, Remaining: grant.Left, ExpiresAt: expires})
	}
	// Claude only enables redemption when it supplies a usable next grant.
	if !hasNext {
		result.Credits = []ResetCredit{}
	}
	return sortResetCredits(result)
}

func codexQuotaHeaders(auth *coreauth.Auth) map[string]string {
	headers := map[string]string{"Authorization": "Bearer $TOKEN$", "Content-Type": "application/json", "User-Agent": "codex-tui/0.149.1 (Mac OS 26.5.2; arm64) iTerm.app/3.6.11 (codex-tui; 0.149.1)"}
	accountID, _ := auth.Metadata["account_id"].(string)
	if strings.TrimSpace(accountID) == "" {
		accountID, _ = extractCodexIDTokenClaims(auth)["chatgpt_account_id"].(string)
	}
	if strings.TrimSpace(accountID) != "" {
		headers["Chatgpt-Account-Id"] = strings.TrimSpace(accountID)
	}
	return headers
}

func fetchCodexResetCredits(ctx context.Context, q *quotaClient) *ResetCredits {
	status, body, err := q.do(ctx, http.MethodGet, codexResetCreditsURL, codexQuotaHeaders(q.auth), nil)
	if err != nil || !isSuccess(status) {
		result := creditsUnavailable("Couldn't read Codex reset credits. Try refreshing.")
		if err == nil && status == http.StatusUnauthorized {
			result.Error = &QuotaError{Kind: "reconnect", Message: "Reconnect this account to read reset credits."}
		}
		return result
	}
	return parseCodexResetCredits(body, time.Now())
}

func parseCodexResetCredits(body []byte, now time.Time) *ResetCredits {
	var response struct {
		Credits *[]json.RawMessage `json:"credits"`
	}
	if json.Unmarshal(body, &response) != nil || response.Credits == nil {
		return creditsUnavailable("Codex returned unreadable reset data.")
	}
	result := &ResetCredits{Credits: []ResetCredit{}}
	seen := map[string]bool{}
	for _, raw := range *response.Credits {
		var credit struct {
			ID      string    `json:"id"`
			Status  string    `json:"status"`
			Type    string    `json:"reset_type"`
			Expires time.Time `json:"expires_at"`
		}
		if json.Unmarshal(raw, &credit) != nil || credit.ID == "" || seen[credit.ID] || credit.Status != "available" || credit.Type != "codex_rate_limits" || !credit.Expires.After(now) {
			continue
		}
		seen[credit.ID] = true
		result.Credits = append(result.Credits, ResetCredit{ID: credit.ID, Remaining: 1, ExpiresAt: &credit.Expires})
	}
	return sortResetCredits(result)
}

// exclusive reserves the existing per-account quota flight, waiting for an older read
// before a mutation. A pre-reset fetch can never overwrite the post-reset cache.
func (s *quotaStore) exclusive(ctx context.Context, id string) (func(*AccountQuota), error) {
	for {
		s.mu.Lock()
		if done, busy := s.inflight[id]; busy {
			s.mu.Unlock()
			select {
			case <-done:
				continue
			case <-ctx.Done():
				return nil, ctx.Err()
			}
		}
		done := make(chan struct{})
		s.inflight[id] = done
		s.mu.Unlock()
		return func(result *AccountQuota) {
			s.mu.Lock()
			if result != nil {
				s.entries[id] = *result
			} else {
				delete(s.entries, id)
			}
			delete(s.inflight, id)
			close(done)
			s.mu.Unlock()
		}, nil
	}
}

func (h *Handler) resetAccount(c *gin.Context, id string) *coreauth.Auth {
	if h == nil || h.authManager == nil {
		c.JSON(503, gin.H{"error": "Account manager unavailable."})
		return nil
	}
	auth, ok := h.authManager.GetByID(id)
	if !ok || auth.AuthSourceKind() == coreauth.AuthSourceConfig || coreauth.IsPluginVirtualAuth(auth) {
		c.JSON(404, gin.H{"error": "Account not found."})
		return nil
	}
	if auth.Provider != "codex" && auth.Provider != "claude" {
		c.JSON(400, gin.H{"error": "This provider does not support reset credits."})
		return nil
	}
	return auth
}

func (h *Handler) GetResetCreditsV8(c *gin.Context) {
	auth := h.resetAccount(c, c.Query("auth_id"))
	if auth == nil {
		return
	}
	release, err := accountQuotaCache.exclusive(c.Request.Context(), auth.ID)
	if err != nil {
		return
	}
	result := h.fetchAccountQuota(c.Request.Context(), auth)
	release(&result)
	c.JSON(200, result)
}

func (h *Handler) ConsumeResetCreditV8(c *gin.Context) {
	var req struct {
		AuthID    string `json:"auth_id"`
		CreditID  string `json:"credit_id"`
		RequestID string `json:"request_id"`
		Confirmed bool   `json:"confirmed"`
	}
	if c.ShouldBindJSON(&req) != nil || !req.Confirmed || req.CreditID == "" || len(req.CreditID) > 256 {
		c.JSON(400, gin.H{"error": "Choose a credit and confirm using it."})
		return
	}
	requestID, err := uuid.Parse(req.RequestID)
	if err != nil {
		c.JSON(400, gin.H{"error": "A valid reset request ID is required."})
		return
	}
	auth := h.resetAccount(c, req.AuthID)
	if auth == nil {
		return
	}
	// Switched-off accounts may inspect credits, but cannot accidentally spend one.
	if auth.Disabled {
		c.JSON(409, gin.H{"error": "Switch this account on before using a reset."})
		return
	}
	release, err := accountQuotaCache.exclusive(c.Request.Context(), auth.ID)
	if err != nil {
		return
	}
	var result *AccountQuota
	defer func() { release(result) }()
	ctx, cancel := context.WithTimeout(context.WithoutCancel(c.Request.Context()), 3*quotaRequestTimeout)
	defer cancel()
	if !auth.HasValidAccessToken(time.Now().Add(time.Minute)) {
		if refreshed, e := h.authManager.ForceRefreshAuth(ctx, auth.ID); e == nil && refreshed != nil {
			auth = refreshed
		}
	}
	token, err := h.resolveTokenForAuth(ctx, auth, "")
	if err != nil || strings.TrimSpace(token) == "" {
		c.JSON(409, gin.H{"error": "Reconnect this account before using a reset."})
		return
	}
	q := &quotaClient{h: h, auth: auth, token: token}
	var endpoint string
	var payload any
	var headers map[string]string
	if auth.Provider == "codex" {
		headers = codexQuotaHeaders(auth)
		// Same UUIDv5 namespace as T3 Code: retries across tools address the same credit.
		ns := uuid.MustParse("6f1c2a9e-2d4b-4c1e-9a7f-3b8d5e0c1a42")
		identity := headers["Chatgpt-Account-Id"]
		if identity == "" {
			identity = auth.ID
		}
		endpoint = codexResetCreditsURL + "/consume"
		payload = map[string]string{"credit_id": req.CreditID, "redeem_request_id": uuid.NewSHA1(ns, []byte(identity+":"+req.CreditID)).String()}
	} else {
		if !claudeGrantID.MatchString(req.CreditID) {
			c.JSON(400, gin.H{"error": "Invalid Claude reset grant."})
			return
		}
		headers = map[string]string{"Authorization": "Bearer $TOKEN$", "anthropic-beta": "oauth-2025-04-20", "User-Agent": "claude-cli/2.1.280 (external, cli)", "Content-Type": "application/json"}
		org, _ := auth.Metadata["organization_uuid"].(string)
		if org == "" {
			status, body, e := q.do(ctx, http.MethodGet, claudeProfileURL, headers, nil)
			if e == nil && isSuccess(status) {
				data, _ := decodeObject(body)
				org = asString(asMap(data["organization"])["uuid"])
			}
		}
		if org == "" {
			c.JSON(409, gin.H{"error": "Reconnect this Claude account to identify its organization."})
			return
		}
		endpoint = claudeResetBaseURL + "/api/organizations/" + url.PathEscape(org) + "/reset_rate_limits"
		payload = map[string]string{"program": "cedar_ember", "grant_id": req.CreditID, "request_id": requestID.String()}
	}
	body, _ := json.Marshal(payload)
	status, response, err := q.do(ctx, http.MethodPost, endpoint, headers, body)
	if err != nil || !isSuccess(status) {
		// Do not return raw provider bodies or transport errors, which can contain credentials.
		message := "The provider couldn't confirm the reset. Retry to check the same request."
		if status == 401 || status == 403 {
			message = "The provider rejected this sign-in. Reconnect the account."
		}
		if status == 429 {
			message = "The provider is rate limiting resets. Try again shortly."
		}
		c.JSON(502, gin.H{"error": message, "retry_same_request": err != nil || status >= 500})
		return
	}
	data, ok := decodeObject(response)
	if !ok {
		c.JSON(502, gin.H{"error": "The provider returned unreadable reset data. Retry to check the same request.", "retry_same_request": true})
		return
	}
	outcome := asString(data["code"])
	if auth.Provider == "claude" {
		outcome = asString(data["result"])
	}
	switch outcome {
	case "reset", "already_redeemed", "nothing_to_reset", "no_credit":
	case "already_used":
		outcome = "already_redeemed"
	case "not_limited":
		outcome = "nothing_to_reset"
	case "ineligible":
		outcome = "no_credit"
	case "cooldown":
		c.JSON(409, gin.H{"error": "Claude resets are cooling down. Try again later.", "retry_same_request": false})
		return
	default:
		c.JSON(502, gin.H{"error": "The provider couldn't confirm the reset. Retry to check the same request."})
		return
	}
	warning := ""
	if outcome == "reset" || outcome == "already_redeemed" {
		if _, _, err := h.authManager.ResetQuota(ctx, auth.ID); err != nil {
			warning = "Reset confirmed, but Cription couldn't clear its routing cooldown. Refresh the account before retrying traffic."
		}
	}
	refreshed := h.fetchAccountQuota(ctx, auth)
	result = &refreshed
	c.JSON(200, gin.H{"outcome": outcome, "account": result, "warning": warning})
}
