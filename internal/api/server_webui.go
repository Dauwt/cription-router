package api

import (
	"errors"
	"net/http"
	"net/url"
	"os"
	"strings"
	"time"

	"github.com/gin-gonic/gin"
	"github.com/router-for-me/CLIProxyAPI/v8/internal/buildinfo"
	"github.com/router-for-me/CLIProxyAPI/v8/internal/config"
	"github.com/router-for-me/CLIProxyAPI/v8/internal/usagehistory"
	"github.com/router-for-me/CLIProxyAPI/v8/internal/webui"
	log "github.com/sirupsen/logrus"
)

const (
	managementSetupPath       = "/v8/management/setup"
	managementSetupMinLength  = 8
	managementSetupMaxLength  = 72 // bcrypt ignores bytes beyond 72
	managementSetupBodyLimit  = 4 << 10
	webUIRedirectFromBarePath = "/ui"
)

// registerWebUIRoutes serves the embedded Cription Router UI and its first-run setup endpoint.
// Both are registered unconditionally so the UI is reachable whenever the server is running,
// even before a management secret exists.
func (s *Server) registerWebUIRoutes() {
	s.webUI = webui.New()
	// Start recording per-account usage history for the Activity page (once per process).
	usagehistory.Default()
	redirect := func(c *gin.Context) { c.Redirect(http.StatusMovedPermanently, webui.BasePath) }
	s.engine.GET(webUIRedirectFromBarePath, redirect)
	s.engine.HEAD(webUIRedirectFromBarePath, redirect)
	s.engine.GET(webui.BasePath+"*filepath", s.serveWebUI)
	s.engine.HEAD(webui.BasePath+"*filepath", s.serveWebUI)

	s.engine.GET(managementSetupPath, s.getManagementSetup)
	s.engine.POST(managementSetupPath, s.postManagementSetup)
}

func (s *Server) webUIAvailable() bool {
	cfg := s.getConfig()
	return cfg != nil && !cfg.Home.Enabled && !cfg.RemoteManagement.DisableControlPanel && s.webUI != nil
}

func (s *Server) serveWebUI(c *gin.Context) {
	if !s.webUIAvailable() {
		c.AbortWithStatus(http.StatusNotFound)
		return
	}
	s.webUI.ServeHTTP(c.Writer, c.Request)
}

func isLoopbackClient(c *gin.Context) bool {
	ip := c.ClientIP()
	return ip == "127.0.0.1" || ip == "::1"
}

// sameOriginRequest rejects cross-site browser requests. The server sends
// Access-Control-Allow-Origin: *, so an unauthenticated write must check Origin itself.
func sameOriginRequest(r *http.Request) bool {
	origin := strings.TrimSpace(r.Header.Get("Origin"))
	if origin == "" {
		// Non-browser clients (curl, scripts) do not send Origin.
		return true
	}
	parsed, err := url.Parse(origin)
	if err != nil {
		return false
	}
	return strings.EqualFold(parsed.Host, r.Host)
}

type managementSetupStatus struct {
	SetupRequired     bool `json:"setup_required"`
	ManagementEnabled bool `json:"management_enabled"`
	LocalClient       bool `json:"local_client"`
	RemoteAllowed     bool `json:"remote_allowed"`
}

func (s *Server) managementSetupState(c *gin.Context) managementSetupStatus {
	cfg := s.getConfig()
	enabled := s.managementRoutesEnabled.Load()
	return managementSetupStatus{
		SetupRequired:     !enabled,
		ManagementEnabled: enabled,
		LocalClient:       isLoopbackClient(c),
		RemoteAllowed:     cfg != nil && cfg.RemoteManagement.AllowRemote,
	}
}

func (s *Server) getManagementSetup(c *gin.Context) {
	if !s.webUIAvailable() {
		c.AbortWithStatus(http.StatusNotFound)
		return
	}
	c.Header("Cache-Control", "no-store")
	c.JSON(http.StatusOK, s.managementSetupState(c))
}

// postManagementSetup sets the first management password. It only works from localhost,
// only while no management secret is configured, and writes a bcrypt hash to config.yaml.
func (s *Server) postManagementSetup(c *gin.Context) {
	if !s.webUIAvailable() {
		c.AbortWithStatus(http.StatusNotFound)
		return
	}
	c.Header("Cache-Control", "no-store")
	if !isLoopbackClient(c) {
		c.JSON(http.StatusForbidden, gin.H{"error": "first-run setup is only available from localhost"})
		return
	}
	if !sameOriginRequest(c.Request) {
		c.JSON(http.StatusForbidden, gin.H{"error": "cross-origin setup requests are not allowed"})
		return
	}

	var body struct {
		Password string `json:"password"`
	}
	c.Request.Body = http.MaxBytesReader(c.Writer, c.Request.Body, managementSetupBodyLimit)
	if err := c.ShouldBindJSON(&body); err != nil {
		c.JSON(http.StatusBadRequest, gin.H{"error": "expected JSON body with a password field"})
		return
	}
	if n := len(body.Password); n < managementSetupMinLength || n > managementSetupMaxLength {
		c.JSON(http.StatusBadRequest, gin.H{"error": "password must be between 8 and 72 bytes"})
		return
	}

	s.setupMu.Lock()
	defer s.setupMu.Unlock()
	if s.managementRoutesEnabled.Load() {
		c.JSON(http.StatusConflict, gin.H{"error": "management is already configured"})
		return
	}

	hashed, err := config.HashManagementSecret(body.Password)
	if err != nil {
		c.JSON(http.StatusInternalServerError, gin.H{"error": "failed to hash password"})
		return
	}
	if err = config.SaveManagementSecretHash(s.configFilePath, hashed); err != nil {
		log.WithError(err).Error("first-run setup: failed to save management secret")
		msg := "failed to save config.yaml"
		if errors.Is(err, os.ErrNotExist) {
			msg = "config.yaml does not exist; create it before running setup"
		}
		c.JSON(http.StatusInternalServerError, gin.H{"error": msg})
		return
	}

	// Apply immediately instead of waiting for the file watcher, so the UI can sign in right away.
	// The config must carry the hash of the file just written: the management handler ignores
	// configs whose SourceHash is older than the file on disk.
	next := s.getConfig().CloneForRuntime()
	next.RemoteManagement.SecretKey = hashed
	if written, errRead := config.ReadConfigFile(s.configFilePath); errRead == nil {
		next.SourceHash = config.ComputeSourceHash(written)
	} else {
		log.WithError(errRead).Warn("first-run setup: could not re-read config.yaml; waiting for the file watcher to apply it")
	}
	s.UpdateClients(next)
	log.Info("management password configured through first-run setup")

	c.JSON(http.StatusOK, s.managementSetupState(c))
}

// getServerInfo reports build and runtime details shown in the UI sidebar.
// It is registered inside the authenticated /v8/management group.
func (s *Server) getServerInfo(c *gin.Context) {
	cfg := s.getConfig()
	port := 0
	if cfg != nil {
		port = cfg.Port
	}
	c.JSON(http.StatusOK, gin.H{
		"version":        buildinfo.Version,
		"commit":         buildinfo.Commit,
		"build_date":     buildinfo.BuildDate,
		"port":           port,
		"started_at":     s.startedAt.UTC().Format(time.RFC3339),
		"uptime_seconds": int64(time.Since(s.startedAt).Seconds()),
	})
}
