// Package appdata locates Cription Router's per-user data folder and creates a working
// configuration on first run, so a fresh install starts without any hand-editing.
//
// Data folder (override with CRIPTION_ROUTER_HOME):
//
//	Linux:   ~/.config/cription-router
//	macOS:   ~/Library/Application Support/Cription Router
//	Windows: %APPDATA%\Cription Router
package appdata

import (
	"crypto/rand"
	"errors"
	"fmt"
	"math/big"
	"net"
	"os"
	"path/filepath"
	"runtime"
	"strconv"
	"strings"
)

// HomeEnv overrides the data folder (used by Docker and tests).
const HomeEnv = "CRIPTION_ROUTER_HOME"

// ListenAllEnv makes a generated config listen on every interface instead of localhost only.
// The Docker image sets it, because the port is published from inside a container.
const ListenAllEnv = "CRIPTION_ROUTER_LISTEN_ALL"

// DefaultPort is tried first; when it's taken the next free port is used.
const DefaultPort = 8317

const portSearchLimit = 100

// Dir returns the data folder for the current user.
func Dir() (string, error) {
	if home := strings.TrimSpace(os.Getenv(HomeEnv)); home != "" {
		return filepath.Abs(home)
	}
	base, err := os.UserConfigDir()
	if err != nil {
		return "", fmt.Errorf("find the user config folder: %w", err)
	}
	return filepath.Join(base, folderName(runtime.GOOS)), nil
}

func folderName(goos string) string {
	if goos == "darwin" || goos == "windows" {
		return "Cription Router"
	}
	return "cription-router"
}

// ConfigPath is the config file inside the data folder.
func ConfigPath(dir string) string { return filepath.Join(dir, "config.yaml") }

// AccountsDir holds connected accounts (and, by default, the usage database and logs).
func AccountsDir(dir string) string { return filepath.Join(dir, "accounts") }

// EnsureConfig creates the data folder and a first-run config when none exists, and returns
// the config path. An existing config is never touched.
func EnsureConfig(dir string) (path string, created bool, err error) {
	path = ConfigPath(dir)
	if _, errStat := os.Stat(path); errStat == nil {
		return path, false, nil
	} else if !errors.Is(errStat, os.ErrNotExist) {
		return "", false, errStat
	}
	if err = os.MkdirAll(AccountsDir(dir), 0o700); err != nil {
		return "", false, fmt.Errorf("create the data folder: %w", err)
	}
	key, err := NewClientKey()
	if err != nil {
		return "", false, err
	}
	listenAll := os.Getenv(ListenAllEnv) != ""
	port := DefaultPort
	if !listenAll {
		port = FreePort(DefaultPort)
	}
	content := FirstRunConfig(AccountsDir(dir), port, listenAll, key)
	// O_EXCL: if two processes race on first run, the second keeps the first one's file.
	file, err := os.OpenFile(path, os.O_WRONLY|os.O_CREATE|os.O_EXCL, 0o600)
	if errors.Is(err, os.ErrExist) {
		return path, false, nil
	}
	if err != nil {
		return "", false, fmt.Errorf("create the config: %w", err)
	}
	if _, err = file.WriteString(content); err != nil {
		_ = file.Close()
		_ = os.Remove(path)
		return "", false, fmt.Errorf("write the config: %w", err)
	}
	return path, true, file.Close()
}

// FirstRunConfig is a minimal v8 config: localhost only (unless listenAll), one client key
// so only tools you set up can use your subscriptions, accounts in the data folder.
func FirstRunConfig(accountsDir string, port int, listenAll bool, clientKey string) string {
	host := "127.0.0.1"
	hostNote := "only this computer can reach the router"
	if listenAll {
		host = ""
		hostNote = "listens on every interface (set for containers)"
	}
	return fmt.Sprintf(`# Cription Router configuration, created on first run.
# Most settings are easier to change in the web UI: http://localhost:%[2]d/ui/
config-version: 8

server:
  # %[3]s
  host: %[1]s
  port: %[2]d

access:
  # Tools use this key to reach the router (see "Use with your tools" in the UI).
  api-keys:
    - %[4]s

oauth:
  # Connected accounts. Keep this folder private.
  auth-dir: %[5]s

observability:
  logs:
    # Write logs to files in the accounts folder, since the router runs in the background.
    logging-to-file: true
    logs-max-total-size-mb: 50
`, strconv.Quote(host), port, hostNote, clientKey, strconv.Quote(accountsDir))
}

// FreePort returns the first port from start that can be bound on localhost, or start.
func FreePort(start int) int {
	for port := start; port < start+portSearchLimit; port++ {
		listener, err := net.Listen("tcp", net.JoinHostPort("127.0.0.1", strconv.Itoa(port)))
		if err == nil {
			_ = listener.Close()
			return port
		}
	}
	return start
}

const keyAlphabet = "0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz"

// NewClientKey returns "cr-" + 40 random base62 characters, the same format the UI creates.
func NewClientKey() (string, error) {
	var b strings.Builder
	b.WriteString("cr-")
	max := big.NewInt(int64(len(keyAlphabet)))
	for range 40 {
		n, err := rand.Int(rand.Reader, max)
		if err != nil {
			return "", fmt.Errorf("generate a client key: %w", err)
		}
		b.WriteByte(keyAlphabet[n.Int64()])
	}
	return b.String(), nil
}
