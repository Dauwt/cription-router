package appdata

import (
	"net"
	"os"
	"path/filepath"
	"strings"
	"testing"

	"github.com/router-for-me/CLIProxyAPI/v8/internal/config"
)

func TestEnsureConfigCreatesAWorkingConfigOnce(t *testing.T) {
	dir := filepath.Join(t.TempDir(), "Cription Router")
	path, created, err := EnsureConfig(dir)
	if err != nil || !created {
		t.Fatalf("first run: created=%v err=%v", created, err)
	}
	raw, err := os.ReadFile(path)
	if err != nil {
		t.Fatal(err)
	}
	cfg, err := config.ParseConfigBytes(raw)
	if err != nil {
		t.Fatalf("generated config doesn't parse: %v\n%s", err, raw)
	}
	if cfg.Host != "127.0.0.1" || cfg.Port < DefaultPort || cfg.AuthDir != AccountsDir(dir) || !cfg.LoggingToFile {
		t.Fatalf("unexpected config: host=%q port=%d auth=%q logs=%v", cfg.Host, cfg.Port, cfg.AuthDir, cfg.LoggingToFile)
	}
	if len(cfg.APIKeys) != 1 || !strings.HasPrefix(cfg.APIKeys[0], "cr-") || len(cfg.APIKeys[0]) != 43 {
		t.Fatalf("client key: %v", cfg.APIKeys)
	}
	if !cfg.Routing.SessionAffinity {
		t.Fatal("session stickiness should be on")
	}
	if info, err := os.Stat(AccountsDir(dir)); err != nil || !info.IsDir() {
		t.Fatalf("accounts folder: %v", err)
	}

	// An existing config is left alone.
	if err := os.WriteFile(path, []byte("# mine\n"), 0o600); err != nil {
		t.Fatal(err)
	}
	if _, created, err := EnsureConfig(dir); err != nil || created {
		t.Fatalf("second run: created=%v err=%v", created, err)
	}
	if raw, _ := os.ReadFile(path); string(raw) != "# mine\n" {
		t.Fatalf("existing config was changed: %q", raw)
	}
}

func TestEnsureConfigListenAllForContainers(t *testing.T) {
	t.Setenv(ListenAllEnv, "1")
	path, _, err := EnsureConfig(t.TempDir())
	if err != nil {
		t.Fatal(err)
	}
	raw, _ := os.ReadFile(path)
	cfg, err := config.ParseConfigBytes(raw)
	if err != nil || cfg.Host != "" || cfg.Port != DefaultPort {
		t.Fatalf("container config: host=%q port=%d err=%v", cfg.Host, cfg.Port, err)
	}
}

func TestFreePortSkipsBusyPorts(t *testing.T) {
	listener, err := net.Listen("tcp", "127.0.0.1:0")
	if err != nil {
		t.Fatal(err)
	}
	defer listener.Close()
	busy := listener.Addr().(*net.TCPAddr).Port
	if got := FreePort(busy); got == busy {
		t.Fatalf("FreePort returned the busy port %d", busy)
	}
}

func TestDirHonoursOverrideAndOSNames(t *testing.T) {
	t.Setenv(HomeEnv, "relative/dir")
	dir, err := Dir()
	if err != nil || !filepath.IsAbs(dir) || !strings.HasSuffix(dir, filepath.Join("relative", "dir")) {
		t.Fatalf("override: %q %v", dir, err)
	}
	for goos, want := range map[string]string{"linux": "cription-router", "darwin": "Cription Router", "windows": "Cription Router", "freebsd": "cription-router"} {
		if got := folderName(goos); got != want {
			t.Errorf("%s: %q", goos, got)
		}
	}
}
