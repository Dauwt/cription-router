package service

import (
	"encoding/xml"
	"errors"
	"os"
	"path/filepath"
	"strings"
	"testing"
)

type fakeRunner struct {
	calls   []string
	results map[string]string // command line → output; prefix "ERR:" fails
}

func (f *fakeRunner) run(name string, args ...string) (string, error) {
	line := strings.TrimSpace(name + " " + strings.Join(args, " "))
	f.calls = append(f.calls, line)
	if out, ok := f.results[line]; ok {
		if strings.HasPrefix(out, "ERR:") {
			return "", errors.New(strings.TrimPrefix(out, "ERR:"))
		}
		return out, nil
	}
	return "", nil
}

func useFake(t *testing.T, results map[string]string) *fakeRunner {
	t.Helper()
	f := &fakeRunner{results: results}
	previous := runCommand
	runCommand = f.run
	t.Cleanup(func() { runCommand = previous })
	return f
}

var spec = Spec{
	Executable: `/home/a b/.local/bin/cription-router`,
	ConfigPath: `/home/a b/.config/cription-router/config.yaml`,
	LogPath:    `/home/a b/Library/Application Support/Cription Router/service.log`,
}

func TestSystemdUnitQuotesPaths(t *testing.T) {
	unit := SystemdUnit(spec)
	want := `ExecStart="/home/a b/.local/bin/cription-router" -config "/home/a b/.config/cription-router/config.yaml"`
	if !strings.Contains(unit, want) || !strings.Contains(unit, "Restart=on-failure") || !strings.Contains(unit, "WantedBy=default.target") {
		t.Fatalf("unit:\n%s", unit)
	}
	if got := systemdQuote(`/x/50%"\`); got != `"/x/50%%\"\\"` {
		t.Fatalf("quote: %s", got)
	}
}

func TestLaunchdPlistIsValidXML(t *testing.T) {
	s := spec
	s.Executable = `/Users/me & co/bin/cription-router`
	plist := LaunchdPlist(s)
	decoder := xml.NewDecoder(strings.NewReader(plist))
	decoder.Strict = false
	for {
		if _, err := decoder.Token(); err != nil {
			if err.Error() == "EOF" {
				break
			}
			t.Fatalf("plist isn't valid XML: %v\n%s", err, plist)
		}
	}
	for _, want := range []string{"<string>" + LaunchdLabel + "</string>", "/Users/me &amp; co/bin/cription-router", "<key>RunAtLoad</key>", "<key>SuccessfulExit</key>"} {
		if !strings.Contains(plist, want) {
			t.Fatalf("plist missing %q:\n%s", want, plist)
		}
	}
}

func TestWindowsRunCommandRoundTrips(t *testing.T) {
	s := Spec{Executable: `C:\Users\Ana Maria\AppData\Local\Programs\Cription Router\cription-routerw.exe`, ConfigPath: `C:\Users\Ana Maria\AppData\Roaming\Cription Router\config.yaml`}
	cmd := WindowsRunCommand(s)
	exe, cfg, ok := parseRunCommand(cmd)
	if !ok || exe != s.Executable || cfg != s.ConfigPath {
		t.Fatalf("round trip: %q → %q %q %v", cmd, exe, cfg, ok)
	}
	if _, _, ok := parseRunCommand(`"C:\other.exe" --flag`); ok {
		t.Fatal("foreign entries must not parse")
	}
}

func TestWindowlessSiblingAndPIDFile(t *testing.T) {
	dir := t.TempDir()
	console := filepath.Join(dir, "cription-router.exe")
	if got, ok := windowlessSibling(console); ok || got != console {
		t.Fatalf("no sibling yet: %q %v", got, ok)
	}
	_ = os.WriteFile(filepath.Join(dir, WindowlessExe), nil, 0o755)
	if got, ok := windowlessSibling(console); !ok || got != filepath.Join(dir, WindowlessExe) {
		t.Fatalf("sibling: %q %v", got, ok)
	}
	cfg := filepath.Join(dir, "config.yaml")
	if err := writePIDs(cfg, 41, 42); err != nil {
		t.Fatal(err)
	}
	if pids := readPIDs(cfg); len(pids) != 2 || pids[0] != 41 || pids[1] != 42 {
		t.Fatalf("pids: %v", pids)
	}
}

func TestSystemdInstallLifecycle(t *testing.T) {
	fake := useFake(t, map[string]string{"systemctl --user is-active " + UnitName: "active"})
	s := &systemdPlatform{configDir: t.TempDir()}
	if installed, _, _ := s.state(); installed {
		t.Fatal("nothing installed yet")
	}
	if err := s.start(); !errors.Is(err, errNotInstalled) {
		t.Fatalf("start before install: %v", err)
	}
	if err := s.install(spec, true); err != nil {
		t.Fatal(err)
	}
	if raw, err := os.ReadFile(s.unitPath()); err != nil || !strings.Contains(string(raw), "cription-router") {
		t.Fatalf("unit file: %v", err)
	}
	wantCalls := []string{
		"systemctl --user show-environment",
		"systemctl --user daemon-reload",
		"systemctl --user enable " + UnitName,
		"systemctl --user restart " + UnitName,
	}
	for i, want := range wantCalls {
		if fake.calls[i] != want {
			t.Fatalf("call %d: %q, want %q (all: %v)", i, fake.calls[i], want, fake.calls)
		}
	}
	if !strings.HasPrefix(fake.calls[4], "loginctl enable-linger ") {
		t.Fatalf("keep-running should enable linger: %v", fake.calls)
	}
	if installed, running, _ := s.state(); !installed || !running {
		t.Fatalf("state: %v %v", installed, running)
	}
	if err := s.uninstall(); err != nil {
		t.Fatal(err)
	}
	if _, err := os.Stat(s.unitPath()); !errors.Is(err, os.ErrNotExist) {
		t.Fatal("unit file should be removed")
	}
	if err := s.uninstall(); err != nil {
		t.Fatalf("uninstalling twice: %v", err)
	}
}

func TestSystemdInstallExplainsMissingSession(t *testing.T) {
	useFake(t, map[string]string{"systemctl --user show-environment": "ERR:Failed to connect to bus"})
	err := (&systemdPlatform{configDir: t.TempDir()}).install(spec, false)
	if err == nil || !strings.Contains(err.Error(), "no systemd user session") {
		t.Fatalf("got %v", err)
	}
}

func TestLaunchdInstallReloadsOnUpdate(t *testing.T) {
	home := t.TempDir()
	l := &launchdPlatform{home: home, uid: 501}
	target := "gui/501/" + LaunchdLabel
	fake := useFake(t, map[string]string{"launchctl print " + target: "state = running"})
	if err := l.install(spec, false); err != nil {
		t.Fatal(err)
	}
	joined := strings.Join(fake.calls, "\n")
	for _, want := range []string{"launchctl bootout " + target, "launchctl bootstrap gui/501 " + l.plistPath()} {
		if !strings.Contains(joined, want) {
			t.Fatalf("missing %q in:\n%s", want, joined)
		}
	}
	if installed, running, _ := l.state(); !installed || !running {
		t.Fatalf("state: %v %v", installed, running)
	}
	if err := l.uninstall(); err != nil {
		t.Fatal(err)
	}
	if _, err := os.Stat(l.plistPath()); !errors.Is(err, os.ErrNotExist) {
		t.Fatal("plist should be removed")
	}
}

func TestURLReadsPortFromConfig(t *testing.T) {
	path := filepath.Join(t.TempDir(), "config.yaml")
	_ = os.WriteFile(path, []byte("config-version: 8\nserver:\n  port: 8421\n"), 0o600)
	if url, err := URL(path); err != nil || url != "http://localhost:8421/ui/" {
		t.Fatalf("%q %v", url, err)
	}
}
