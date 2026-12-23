package management

import (
	"errors"
	"fmt"
	"net/http"
	"strings"

	"github.com/gin-gonic/gin"
	"github.com/router-for-me/CLIProxyAPI/v8/internal/config"
)

// Router settings for the Cription Router UI's Settings page.
//
// GET   /v8/management/settings           → all settings at once
// PATCH /v8/management/settings           ← any subset of the same fields; validated, saved in one write
// POST  /v8/management/settings/password  ← {"current": "...", "new": "..."}
//
// The legacy per-field endpoints under /v0/management stay as they are.

type routerSettings struct {
	APIKeys             []string `json:"api_keys"`
	AllowRemote         bool     `json:"allow_remote"`
	ProxyURL            string   `json:"proxy_url"`
	ClaudeCatalog       string   `json:"claude_catalog"`
	CodexRoutingCatalog string   `json:"codex_routing_catalog"`
	RequestRetry        int      `json:"request_retry"`
	MaxRetryCredentials int      `json:"max_retry_credentials"`
	MaxRetryInterval    int      `json:"max_retry_interval"`
	Debug               bool     `json:"debug"`
	LoggingToFile       bool     `json:"logging_to_file"`
	LogsMaxTotalSizeMB  int      `json:"logs_max_total_size_mb"`
	RequestLog          bool     `json:"request_log"`
}

type routerSettingsPatch struct {
	APIKeys             *[]string `json:"api_keys"`
	AllowRemote         *bool     `json:"allow_remote"`
	ProxyURL            *string   `json:"proxy_url"`
	ClaudeCatalog       *string   `json:"claude_catalog"`
	CodexRoutingCatalog *string   `json:"codex_routing_catalog"`
	RequestRetry        *int      `json:"request_retry"`
	MaxRetryCredentials *int      `json:"max_retry_credentials"`
	MaxRetryInterval    *int      `json:"max_retry_interval"`
	Debug               *bool     `json:"debug"`
	LoggingToFile       *bool     `json:"logging_to_file"`
	LogsMaxTotalSizeMB  *int      `json:"logs_max_total_size_mb"`
	RequestLog          *bool     `json:"request_log"`
}

const (
	minManagementPassword = 8
	maxManagementPassword = 72 // bcrypt ignores bytes beyond 72
	maxRetryValue         = 100
	maxRetryIntervalSecs  = 3600
	maxLogsSizeMB         = 1 << 20
)

func (h *Handler) settingsSnapshotLocked() routerSettings {
	keys := append([]string{}, h.cfg.APIKeys...)
	return routerSettings{
		APIKeys:             keys,
		AllowRemote:         h.cfg.RemoteManagement.AllowRemote,
		ProxyURL:            h.cfg.ProxyURL,
		ClaudeCatalog:       h.cfg.Models.ClaudeCatalog,
		CodexRoutingCatalog: h.cfg.Models.CodexRoutingCatalog,
		RequestRetry:        h.cfg.RequestRetry,
		MaxRetryCredentials: h.cfg.MaxRetryCredentials,
		MaxRetryInterval:    h.cfg.MaxRetryInterval,
		Debug:               h.cfg.Debug,
		LoggingToFile:       h.cfg.LoggingToFile,
		LogsMaxTotalSizeMB:  h.cfg.LogsMaxTotalSizeMB,
		RequestLog:          h.cfg.RequestLog,
	}
}

func (h *Handler) settingsResponseLocked() gin.H {
	return gin.H{
		"settings": h.settingsSnapshotLocked(),
		// MANAGEMENT_PASSWORD always allows remote management and is accepted as a password,
		// so the UI explains that instead of offering a switch that has no effect.
		"env_password":     h.envSecret != "",
		"remote_forced":    h.allowRemoteOverride,
		"password_in_file": h.cfg.RemoteManagement.SecretKey != "",
	}
}

func (h *Handler) GetSettingsV8(c *gin.Context) {
	if h == nil || h.cfg == nil {
		c.JSON(http.StatusServiceUnavailable, gin.H{"error": "configuration unavailable"})
		return
	}
	h.mu.Lock()
	defer h.mu.Unlock()
	c.JSON(http.StatusOK, h.settingsResponseLocked())
}

func validateSettingsPatch(p routerSettingsPatch) (routerSettingsPatch, error) {
	inRange := func(name string, v *int, max int) error {
		if v != nil && (*v < 0 || *v > max) {
			return fmt.Errorf("%s must be between 0 and %d", name, max)
		}
		return nil
	}
	for _, check := range []error{
		inRange("request_retry", p.RequestRetry, maxRetryValue),
		inRange("max_retry_credentials", p.MaxRetryCredentials, maxRetryValue),
		inRange("max_retry_interval", p.MaxRetryInterval, maxRetryIntervalSecs),
		inRange("logs_max_total_size_mb", p.LogsMaxTotalSizeMB, maxLogsSizeMB),
	} {
		if check != nil {
			return p, check
		}
	}
	if p.ProxyURL != nil {
		normalized, err := validateOAuthSessionProxyURL(*p.ProxyURL)
		if err != nil {
			return p, errors.New("proxy_url must be an http, https, socks5 or socks5h URL with a host (socks5 needs a port), or empty")
		}
		p.ProxyURL = &normalized
	}
	var catalogs config.ModelCatalogs
	if p.ClaudeCatalog != nil {
		catalogs.ClaudeCatalog = strings.TrimSpace(*p.ClaudeCatalog)
		p.ClaudeCatalog = &catalogs.ClaudeCatalog
	}
	if p.CodexRoutingCatalog != nil {
		catalogs.CodexRoutingCatalog = strings.TrimSpace(*p.CodexRoutingCatalog)
		p.CodexRoutingCatalog = &catalogs.CodexRoutingCatalog
	}
	if err := catalogs.Validate(); err != nil {
		return p, err
	}
	if p.APIKeys != nil {
		seen := map[string]bool{}
		keys := make([]string, 0, len(*p.APIKeys))
		for _, raw := range *p.APIKeys {
			key := strings.TrimSpace(raw)
			if key == "" {
				continue
			}
			if len(key) < 8 {
				return p, errors.New("client API keys must be at least 8 characters")
			}
			if seen[key] {
				return p, errors.New("client API keys must be unique")
			}
			seen[key] = true
			keys = append(keys, key)
		}
		p.APIKeys = &keys
	}
	return p, nil
}

func (h *Handler) PatchSettingsV8(c *gin.Context) {
	if h == nil || h.cfg == nil {
		c.JSON(http.StatusServiceUnavailable, gin.H{"error": "configuration unavailable"})
		return
	}
	var patch routerSettingsPatch
	if err := c.ShouldBindJSON(&patch); err != nil {
		c.JSON(http.StatusBadRequest, gin.H{"error": "invalid body"})
		return
	}
	patch, err := validateSettingsPatch(patch)
	if err != nil {
		c.JSON(http.StatusBadRequest, gin.H{"error": err.Error()})
		return
	}

	h.mu.Lock()
	defer h.mu.Unlock()
	previous := *h.cfg
	previous.APIKeys = append([]string(nil), h.cfg.APIKeys...)
	if patch.APIKeys != nil {
		h.cfg.APIKeys = *patch.APIKeys
	}
	if patch.AllowRemote != nil {
		h.cfg.RemoteManagement.AllowRemote = *patch.AllowRemote
	}
	if patch.ProxyURL != nil {
		h.cfg.ProxyURL = *patch.ProxyURL
	}
	if patch.ClaudeCatalog != nil {
		h.cfg.Models.ClaudeCatalog = *patch.ClaudeCatalog
	}
	if patch.CodexRoutingCatalog != nil {
		h.cfg.Models.CodexRoutingCatalog = *patch.CodexRoutingCatalog
	}
	if patch.RequestRetry != nil {
		h.cfg.RequestRetry = *patch.RequestRetry
	}
	if patch.MaxRetryCredentials != nil {
		h.cfg.MaxRetryCredentials = *patch.MaxRetryCredentials
	}
	if patch.MaxRetryInterval != nil {
		h.cfg.MaxRetryInterval = *patch.MaxRetryInterval
	}
	if patch.Debug != nil {
		h.cfg.Debug = *patch.Debug
	}
	if patch.LoggingToFile != nil {
		h.cfg.LoggingToFile = *patch.LoggingToFile
	}
	if patch.LogsMaxTotalSizeMB != nil {
		h.cfg.LogsMaxTotalSizeMB = *patch.LogsMaxTotalSizeMB
	}
	if patch.RequestLog != nil {
		h.cfg.RequestLog = *patch.RequestLog
	}
	if err := config.SaveConfigPreserveComments(h.configFilePath, h.cfg, c.GetBool(ConfigV8ContextKey)); err != nil {
		*h.cfg = previous
		c.JSON(http.StatusInternalServerError, gin.H{"error": fmt.Sprintf("failed to save config: %v", err)})
		return
	}
	snapshot := h.reloadSnapshotConfigLocked()
	h.reloadConfigAfterManagementSaveAsync(c.Request.Context(), snapshot)
	c.JSON(http.StatusOK, h.settingsResponseLocked())
}

// PostPasswordV8 changes the management password stored (hashed) in config.yaml.
// The current password must be re-entered, even though the request is already authenticated.
func (h *Handler) PostPasswordV8(c *gin.Context) {
	if h == nil || h.cfg == nil {
		c.JSON(http.StatusServiceUnavailable, gin.H{"error": "configuration unavailable"})
		return
	}
	var body struct {
		Current string `json:"current"`
		New     string `json:"new"`
	}
	if err := c.ShouldBindJSON(&body); err != nil {
		c.JSON(http.StatusBadRequest, gin.H{"error": "invalid body"})
		return
	}
	if n := len(body.New); n < minManagementPassword || n > maxManagementPassword {
		c.JSON(http.StatusBadRequest, gin.H{"error": "new password must be between 8 and 72 bytes"})
		return
	}

	h.mu.Lock()
	defer h.mu.Unlock()
	current := h.cfg.RemoteManagement.SecretKey
	if current == "" {
		c.JSON(http.StatusConflict, gin.H{"error": "no password is stored in config.yaml; the router is using MANAGEMENT_PASSWORD, which is changed where the router is started"})
		return
	}
	// Same check the management middleware uses for sign-in.
	if body.Current == "" || !h.authCache.verify(current, body.Current) {
		c.JSON(http.StatusForbidden, gin.H{"error": "current password is incorrect"})
		return
	}
	hashed, err := config.HashManagementSecret(body.New)
	if err != nil {
		c.JSON(http.StatusInternalServerError, gin.H{"error": "failed to hash password"})
		return
	}
	if err := config.SaveManagementSecretHash(h.configFilePath, hashed); err != nil {
		c.JSON(http.StatusInternalServerError, gin.H{"error": fmt.Sprintf("failed to save config: %v", err)})
		return
	}
	// Apply now; the file watcher's reload of the same file is then a no-op for this field.
	h.cfg.RemoteManagement.SecretKey = hashed
	h.authCache.invalidate()
	c.JSON(http.StatusOK, gin.H{"status": "ok"})
}
