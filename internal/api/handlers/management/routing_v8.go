package management

import (
	"errors"
	"fmt"
	"net/http"
	"strconv"
	"strings"

	"github.com/MoeForge/moego/json"
	"github.com/gin-gonic/gin"
	"github.com/router-for-me/CLIProxyAPI/v8/internal/config"
	coreauth "github.com/router-for-me/CLIProxyAPI/v8/sdk/cliproxy/auth"
)

// Routing settings for the Cription Router UI.
//
// GET  /v8/management/routing  → {"strategy": "...", "session_affinity": bool, "quota_rules": [...]}
// PUT  /v8/management/routing  ← {"strategy"?: "...", "session_affinity"?: bool,
//                                 "accounts"?: [{"name": "...", "priority"?: int, "weight"?: int}],
//                                 "quota_rules"?: [...] (replaces the whole list; see quota_rules_v8.go)}
//
// The PUT applies a whole draft from the Routing page. Everything is validated before
// anything is written, so a bad value or an unknown account never leaves routing half-changed.
// Priority: higher numbers are preferred (same as the scheduler). Weight: 0–1,000,000.

const routingPriorityLimit = 1_000_000

type routingAccountChange struct {
	Name     string `json:"name"`
	Priority *int   `json:"priority"`
	Weight   *int   `json:"weight"`
}

type routingUpdate struct {
	QuotaWeightWindow *string                `json:"quota_weight_window"`
	Strategy          *string                `json:"strategy"`
	SessionAffinity   *bool                  `json:"session_affinity"`
	Accounts          []routingAccountChange `json:"accounts"`
	QuotaRules        *[]routingQuotaRule    `json:"quota_rules"`
}

// GetRoutingV8 returns the global routing settings. Per-account priority and weight are in the credential list.
func (h *Handler) GetRoutingV8(c *gin.Context) {
	if h == nil || h.cfg == nil {
		c.JSON(http.StatusServiceUnavailable, gin.H{"error": "configuration unavailable"})
		return
	}
	h.mu.Lock()
	strategy := strings.TrimSpace(h.cfg.Routing.Strategy)
	window := h.cfg.Routing.QuotaWeightWindow
	affinity := h.cfg.Routing.SessionAffinity
	rules := quotaRulesToAPI(h.cfg.Routing.QuotaRules)
	h.mu.Unlock()
	if normalized, ok := normalizeRoutingStrategy(strategy); ok {
		strategy = normalized
	}
	c.JSON(http.StatusOK, gin.H{"strategy": strategy, "session_affinity": affinity, "quota_rules": rules, "quota_weight_window": window})
}

type plannedAccountChange struct {
	auth   *coreauth.Auth
	fields map[string]json.RawMessage
}

// PutRoutingV8 validates and applies a routing draft.
func (h *Handler) PutRoutingV8(c *gin.Context) {
	if h == nil || h.cfg == nil {
		c.JSON(http.StatusServiceUnavailable, gin.H{"error": "configuration unavailable"})
		return
	}
	var body routingUpdate
	if err := c.ShouldBindJSON(&body); err != nil {
		c.JSON(http.StatusBadRequest, gin.H{"error": "invalid body"})
		return
	}

	// ---- Validate everything first.
	if body.QuotaWeightWindow != nil && !config.ValidQuotaWeightWindow(*body.QuotaWeightWindow) {
		c.JSON(http.StatusBadRequest, gin.H{"error": "invalid quota weight window"})
		return
	}
	var strategy string
	if body.Strategy != nil {
		normalized, ok := normalizeRoutingStrategy(*body.Strategy)
		if !ok {
			c.JSON(http.StatusBadRequest, gin.H{"error": "invalid strategy"})
			return
		}
		strategy = normalized
	}
	var quotaRules []config.QuotaRule
	if body.QuotaRules != nil {
		if h.authManager == nil {
			c.JSON(http.StatusServiceUnavailable, gin.H{"error": "core auth manager unavailable"})
			return
		}
		validated, err := h.validateQuotaRules(*body.QuotaRules)
		if err != nil {
			c.JSON(http.StatusBadRequest, gin.H{"error": err.Error()})
			return
		}
		quotaRules = validated
	}
	if len(body.Accounts) > 0 && h.authManager == nil {
		c.JSON(http.StatusServiceUnavailable, gin.H{"error": "core auth manager unavailable"})
		return
	}

	planned := make([]plannedAccountChange, 0, len(body.Accounts))
	seen := make(map[string]struct{}, len(body.Accounts))
	for _, change := range body.Accounts {
		name := strings.TrimSpace(change.Name)
		if name == "" {
			c.JSON(http.StatusBadRequest, gin.H{"error": "account name is required"})
			return
		}
		auth := h.findRoutableAuth(name)
		if auth == nil {
			c.JSON(http.StatusNotFound, gin.H{"error": fmt.Sprintf("account %q not found", name)})
			return
		}
		if _, dup := seen[auth.ID]; dup {
			c.JSON(http.StatusBadRequest, gin.H{"error": fmt.Sprintf("account %q listed twice", name)})
			return
		}
		seen[auth.ID] = struct{}{}

		fields := make(map[string]json.RawMessage, 2)
		if change.Priority != nil {
			if *change.Priority < -routingPriorityLimit || *change.Priority > routingPriorityLimit {
				c.JSON(http.StatusBadRequest, gin.H{"error": fmt.Sprintf("priority for %q is out of range", name)})
				return
			}
			fields["priority"] = json.RawMessage(strconv.Itoa(*change.Priority))
		}
		if change.Weight != nil {
			fields["weight"] = json.RawMessage(strconv.Itoa(*change.Weight))
		}
		if len(fields) == 0 {
			continue
		}
		// Same normalisation and validation as PATCH .../credentials/fields (weight range etc.).
		normalized, err := normalizeAuthFilePatchFields(fields)
		if err != nil {
			c.JSON(http.StatusBadRequest, gin.H{"error": fmt.Sprintf("%s: %v", name, err)})
			return
		}
		if err := validateRoutingFields(normalized); err != nil {
			c.JSON(http.StatusBadRequest, gin.H{"error": fmt.Sprintf("%s: %v", name, err)})
			return
		}
		planned = append(planned, plannedAccountChange{auth: auth, fields: normalized})
	}

	// ---- Apply: config first, then accounts.
	if body.Strategy != nil || body.SessionAffinity != nil || body.QuotaRules != nil || body.QuotaWeightWindow != nil {
		if err := h.saveRoutingConfig(c, body, strategy, quotaRules); err != nil {
			c.JSON(http.StatusInternalServerError, gin.H{"error": fmt.Sprintf("failed to save config: %v", err)})
			return
		}
	}

	ctx := c.Request.Context()
	updated := make([]string, 0, len(planned))
	for _, change := range planned {
		fields := change.fields
		updatedAuth, committed, err := h.authManager.Modify(ctx, change.auth.ID, change.auth.RegistrationEpoch, func(current *coreauth.Auth) error {
			return applyAuthFileFieldsPatch(current, fields, authFileRequestRetryPatch{})
		})
		if err == nil && (!committed || updatedAuth == nil) {
			err = errors.New("account changed while saving; reload and try again")
		}
		if err == nil && h.postAuthPersistHook != nil {
			err = h.postAuthPersistHook(ctx, updatedAuth)
		}
		if err != nil {
			// Only I/O or a concurrent change can fail here; report exactly what was saved.
			c.JSON(http.StatusInternalServerError, gin.H{
				"error":   fmt.Sprintf("failed to update %s: %v", change.auth.ID, err),
				"updated": updated,
			})
			return
		}
		updated = append(updated, change.auth.ID)
	}

	c.JSON(http.StatusOK, gin.H{"status": "ok", "updated": updated})
}

// validateRoutingFields runs the field patch against a throwaway copy, so value errors
// (for example a weight above the limit) surface before anything is persisted.
func validateRoutingFields(fields map[string]json.RawMessage) error {
	probe := &coreauth.Auth{Metadata: map[string]any{}, Attributes: map[string]string{}}
	err := applyAuthFileFieldsPatch(probe, fields, authFileRequestRetryPatch{})
	var patchErr *authFileFieldPatchError
	if errors.As(err, &patchErr) {
		return errors.New(patchErr.message)
	}
	return err
}

func (h *Handler) findRoutableAuth(name string) *coreauth.Auth {
	if h.authManager == nil {
		return nil
	}
	var target *coreauth.Auth
	if auth, ok := h.authManager.GetByID(name); ok {
		target = auth
	} else {
		for _, auth := range h.authManager.List() {
			if auth.FileName == name {
				target = auth
				break
			}
		}
	}
	if target == nil || target.AuthSourceKind() == coreauth.AuthSourceConfig || coreauth.IsPluginVirtualAuth(target) {
		return nil
	}
	return target
}

// saveRoutingConfig mirrors persistLocked without writing the HTTP response.
func (h *Handler) saveRoutingConfig(c *gin.Context, update routingUpdate, strategy string, rules []config.QuotaRule) error {
	h.mu.Lock()
	defer h.mu.Unlock()
	previous := h.cfg.Routing
	previous.QuotaRules = append([]config.QuotaRule(nil), h.cfg.Routing.QuotaRules...)
	if update.QuotaWeightWindow != nil {
		h.cfg.Routing.QuotaWeightWindow = *update.QuotaWeightWindow
	}
	if update.Strategy != nil {
		h.cfg.Routing.Strategy = strategy
	}
	if update.SessionAffinity != nil {
		h.cfg.Routing.SessionAffinity = *update.SessionAffinity
	}
	if update.QuotaRules != nil {
		h.cfg.Routing.QuotaRules = rules
	}
	if err := config.SaveConfigPreserveComments(h.configFilePath, h.cfg, c.GetBool(ConfigV8ContextKey)); err != nil {
		h.cfg.Routing = previous
		return err
	}
	snapshot := h.reloadSnapshotConfigLocked()
	h.reloadConfigAfterManagementSaveAsync(c.Request.Context(), snapshot)
	return nil
}
