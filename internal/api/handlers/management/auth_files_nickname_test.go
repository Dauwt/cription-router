package management

import (
	"context"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"strings"
	"testing"

	"github.com/MoeForge/moego/json"
	"github.com/gin-gonic/gin"
	"github.com/router-for-me/CLIProxyAPI/v8/internal/config"
	fileauth "github.com/router-for-me/CLIProxyAPI/v8/sdk/auth"
	coreauth "github.com/router-for-me/CLIProxyAPI/v8/sdk/cliproxy/auth"
)

// The Cription Router UI stores an account nickname in the auth file metadata and reads it
// back from the credential list; the email-derived label must not be used as a nickname.
func TestNicknamePersistsAndAppearsInCredentialList(t *testing.T) {
	t.Setenv("MANAGEMENT_PASSWORD", "")
	gin.SetMode(gin.TestMode)

	authDir := t.TempDir()
	fileName := "claude-me@example.com.json"
	filePath := filepath.Join(authDir, fileName)
	store := fileauth.NewFileTokenStore()
	store.SetBaseDir(authDir)
	manager := coreauth.NewManager(store, nil, nil)
	if _, err := manager.Register(context.Background(), &coreauth.Auth{
		ID:         fileName,
		FileName:   fileName,
		Provider:   "claude",
		Label:      "me@example.com",
		Attributes: map[string]string{"path": filePath},
		Metadata:   map[string]any{"type": "claude", "email": "me@example.com"},
	}); err != nil {
		t.Fatalf("register: %v", err)
	}
	h := NewHandlerWithoutConfigFilePath(&config.Config{AuthDir: authDir}, manager)

	listNickname := func() (string, bool) {
		t.Helper()
		rec := httptest.NewRecorder()
		ctx, _ := gin.CreateTestContext(rec)
		ctx.Request = httptest.NewRequest(http.MethodGet, "/v8/management/credentials", nil)
		h.ListAuthFiles(ctx)
		var body struct {
			Files []map[string]any `json:"files"`
		}
		if rec.Code != http.StatusOK || json.Unmarshal(rec.Body.Bytes(), &body) != nil || len(body.Files) != 1 {
			t.Fatalf("list: %d %s", rec.Code, rec.Body)
		}
		nickname, ok := body.Files[0]["nickname"].(string)
		return nickname, ok
	}

	if _, ok := listNickname(); ok {
		t.Fatal("nickname must be absent until set (the email label is not a nickname)")
	}

	rec := httptest.NewRecorder()
	ctx, _ := gin.CreateTestContext(rec)
	ctx.Request = httptest.NewRequest(http.MethodPatch, "/v8/management/credentials/fields",
		strings.NewReader(`{"name":"`+fileName+`","nickname":"  Personal  "}`))
	ctx.Request.Header.Set("Content-Type", "application/json")
	h.PatchAuthFileFields(ctx)
	if rec.Code != http.StatusOK {
		t.Fatalf("patch: %d %s", rec.Code, rec.Body)
	}

	if got, ok := listNickname(); !ok || got != "Personal" {
		t.Fatalf("nickname in list = %q, %v; want Personal", got, ok)
	}
	raw, err := os.ReadFile(filePath)
	if err != nil {
		t.Fatal(err)
	}
	var data map[string]any
	if err := json.Unmarshal(raw, &data); err != nil || strings.TrimSpace(data["nickname"].(string)) != "Personal" {
		t.Fatalf("auth file after patch: %s", raw)
	}
}
