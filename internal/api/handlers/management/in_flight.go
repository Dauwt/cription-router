package management

import (
	"net/http"
	"time"

	"github.com/gin-gonic/gin"
)

// inFlightResponse is the read-only payload for local request activity. It intentionally exposes counts only: no request
// bodies, prompts, or client addresses. Account IDs match the credential list.
type inFlightResponse struct {
	InFlight           int64                `json:"in_flight"`
	OldestStartedAt    *time.Time           `json:"oldest_started_at,omitempty"`
	ObservedAt         time.Time            `json:"observed_at"`
	RecentByCredential map[string]time.Time `json:"recent_by_credential"`
	ByCredential       map[string]int64     `json:"by_credential"`
	ByProvider         map[string]int64     `json:"by_provider"`
}

// GetInFlightRequests reports local account activity in both modes. The legacy
// total and provider counts remain standalone-only; Home account counts come
// from its authoritative execution registry.
func (h *Handler) GetInFlightRequests(c *gin.Context) {
	if h == nil {
		c.JSON(http.StatusInternalServerError, gin.H{"error": "handler unavailable"})
		return
	}
	c.Header("Cache-Control", "no-store")
	resp := inFlightResponse{ObservedAt: time.Now().UTC(), RecentByCredential: map[string]time.Time{}, ByProvider: map[string]int64{}, ByCredential: map[string]int64{}}
	if h.authManager != nil {
		snapshot := h.authManager.InFlightSnapshot()
		if h.authManager.HomeEnabled() {
			resp.ByCredential = h.authManager.CredentialInFlightSnapshot()
			resp.RecentByCredential = h.authManager.RecentCredentialActivity()
		} else if snapshot.ByCredential != nil {
			resp.ByCredential = snapshot.ByCredential
			resp.RecentByCredential = snapshot.RecentByCredential
		}
		resp.InFlight = snapshot.InFlight
		if !snapshot.OldestStartedAt.IsZero() {
			oldest := snapshot.OldestStartedAt.UTC()
			resp.OldestStartedAt = &oldest
		}
		if len(snapshot.ByProvider) > 0 {
			resp.ByProvider = snapshot.ByProvider
		}
	}
	c.JSON(http.StatusOK, resp)
}
