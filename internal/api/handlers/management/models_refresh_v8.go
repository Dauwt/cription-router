package management

import (
	"net/http"
	"strings"

	"github.com/gin-gonic/gin"
)

// RefreshProviderModelsV8 reloads the model lists of every enabled account of a provider.
// POST /v8/management/credentials/models/refresh ← {"provider"} → {"provider", "accounts", "refreshed"}
func (h *Handler) RefreshProviderModelsV8(c *gin.Context) {
	var body struct {
		Provider string `json:"provider"`
	}
	if err := c.ShouldBindJSON(&body); err != nil || strings.TrimSpace(body.Provider) == "" {
		c.JSON(http.StatusBadRequest, gin.H{"error": "provider is required"})
		return
	}
	h.mu.Lock()
	refresh := h.providerModelsRefresh
	h.mu.Unlock()
	if refresh == nil {
		c.JSON(http.StatusServiceUnavailable, gin.H{"error": "model refresh unavailable"})
		return
	}
	result, err := refresh(c.Request.Context(), body.Provider)
	if err != nil {
		c.JSON(http.StatusBadGateway, gin.H{"error": err.Error()})
		return
	}
	c.JSON(http.StatusOK, result)
}
