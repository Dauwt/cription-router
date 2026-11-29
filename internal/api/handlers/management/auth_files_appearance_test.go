package management

import (
	"context"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"reflect"
	"strings"
	"testing"

	"github.com/MoeForge/moego/json"
	"github.com/gin-gonic/gin"
	"github.com/router-for-me/CLIProxyAPI/v8/internal/config"
	fileauth "github.com/router-for-me/CLIProxyAPI/v8/sdk/auth"
	coreauth "github.com/router-for-me/CLIProxyAPI/v8/sdk/cliproxy/auth"
)

func TestAccountAppearancePersistenceValidationAndReset(t *testing.T) {
	gin.SetMode(gin.TestMode)
	dir := t.TempDir()
	store := fileauth.NewFileTokenStore()
	store.SetBaseDir(dir)
	manager := coreauth.NewManager(store, nil, nil)
	const name = "claude-personal.json"
	path := filepath.Join(dir, name)
	if _, err := manager.Register(context.Background(), &coreauth.Auth{
		ID: name, FileName: name, Provider: "claude", Attributes: map[string]string{"path": path},
		Metadata: map[string]any{"type": "claude", "nickname": "Personal", "access_token": "keep-token", "priority": 2},
	}); err != nil {
		t.Fatal(err)
	}
	h := NewHandlerWithoutConfigFilePath(&config.Config{AuthDir: dir}, manager)
	patch := func(fields string, status int) {
		t.Helper()
		rec := httptest.NewRecorder()
		ctx, _ := gin.CreateTestContext(rec)
		ctx.Request = httptest.NewRequest(http.MethodPatch, "/v8/management/credentials/fields", strings.NewReader(`{"name":"`+name+`",`+fields+`}`))
		h.PatchAuthFileFields(ctx)
		if rec.Code != status {
			t.Fatalf("patch %s: %d %s", fields, rec.Code, rec.Body)
		}
	}
	const appearance = `{"icon":"claude-logo","accent":"teal","background":"plum","foreground":"cream"}`
	patch(`"appearance":`+appearance, http.StatusOK)
	readDisk := func() map[string]any {
		t.Helper()
		raw, err := os.ReadFile(path)
		if err != nil {
			t.Fatal(err)
		}
		var meta map[string]any
		if err := json.Unmarshal(raw, &meta); err != nil {
			t.Fatal(err)
		}
		return meta
	}
	before := readDisk()
	for _, invalid := range []string{
		`"appearance":{"icon":"chatgpt-logo","accent":"blue","background":"clay","foreground":"cream"}`,
		`"appearance":{"icon":"leaf","accent":"#ffffff","background":"clay","foreground":"cream"}`,
		`"appearance":{"icon":"leaf","accent":"blue","background":"url(evil)","foreground":"cream"}`,
		`"appearance":{"icon":"leaf","accent":"blue","background":"clay","foreground":"unknown"}`,
		`"appearance":{"icon":"<svg/>","accent":"blue","background":"clay","foreground":"cream"}`,
		`"appearance":{"icon":"leaf","accent":"blue","background":"clay","foreground":"cream","extra":true}`,
		`"appearance":{"accent":"teal"}`, `"appearance":[]`, `"appearance":"blue"`,
		`"appearance.icon":"leaf"`, `"appearance . accent":"rose"`,
	} {
		patch(`"nickname":"Must not commit",`+invalid, http.StatusBadRequest)
		if !reflect.DeepEqual(readDisk(), before) {
			t.Fatalf("invalid patch changed disk: %s", invalid)
		}
		auth, _ := manager.GetByID(name)
		if auth.Metadata["nickname"] != "Personal" {
			t.Fatal("invalid patch changed runtime metadata")
		}
	}
	// A new manager loading the same file represents a router restart.
	reloaded := coreauth.NewManager(store, nil, nil)
	if err := reloaded.Load(context.Background()); err != nil {
		t.Fatal(err)
	}
	h = NewHandlerWithoutConfigFilePath(&config.Config{AuthDir: dir}, reloaded)
	rec := httptest.NewRecorder()
	ctx, _ := gin.CreateTestContext(rec)
	ctx.Request = httptest.NewRequest(http.MethodGet, "/v8/management/credentials", nil)
	h.ListAuthFiles(ctx)
	var list struct {
		Files []map[string]any `json:"files"`
	}
	if rec.Code != http.StatusOK || json.Unmarshal(rec.Body.Bytes(), &list) != nil || len(list.Files) != 1 {
		t.Fatalf("list after reload: %d %s", rec.Code, rec.Body)
	}
	if !reflect.DeepEqual(list.Files[0]["appearance"], before["appearance"]) {
		t.Fatalf("appearance not round-tripped: %s", rec.Body)
	}
	if _, exists := list.Files[0]["access_token"]; exists {
		t.Fatal("list leaked token")
	}
	patch(`"appearance":null`, http.StatusOK)
	after := readDisk()
	if _, exists := after["appearance"]; exists {
		t.Fatal("reset must remove appearance metadata")
	}
	for _, key := range []string{"nickname", "access_token", "priority"} {
		if !reflect.DeepEqual(after[key], before[key]) {
			t.Fatalf("reset changed %s", key)
		}
	}
}
