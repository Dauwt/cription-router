package service

import (
	"errors"
	"fmt"
	"os"
	"path/filepath"
	"strconv"
	"strings"
)

// launchdPlatform installs a per-user launchd agent (macOS).
type launchdPlatform struct {
	home string
	uid  int
}

func newLaunchd() *launchdPlatform {
	home, _ := os.UserHomeDir()
	return &launchdPlatform{home: home, uid: os.Getuid()}
}

func (l *launchdPlatform) plistPath() string {
	return filepath.Join(l.home, "Library", "LaunchAgents", LaunchdLabel+".plist")
}

func (l *launchdPlatform) domain() string   { return "gui/" + strconv.Itoa(l.uid) }
func (l *launchdPlatform) target() string   { return l.domain() + "/" + LaunchdLabel }
func (l *launchdPlatform) describe() string { return "launchd agent " + LaunchdLabel }

func (l *launchdPlatform) loaded() bool {
	_, err := runCommand("launchctl", "print", l.target())
	return err == nil
}

func (l *launchdPlatform) install(spec Spec, _ bool) error {
	if err := os.MkdirAll(filepath.Dir(l.plistPath()), 0o755); err != nil {
		return err
	}
	if err := os.WriteFile(l.plistPath(), []byte(LaunchdPlist(spec)), 0o644); err != nil {
		return fmt.Errorf("write %s: %w", l.plistPath(), err)
	}
	// Reinstalling (updates) reloads the agent so the new binary runs.
	if l.loaded() {
		_, _ = runCommand("launchctl", "bootout", l.target())
	}
	_, _ = runCommand("launchctl", "enable", l.target())
	_, err := runCommand("launchctl", "bootstrap", l.domain(), l.plistPath())
	return err
}

func (l *launchdPlatform) uninstall() error {
	if _, err := os.Stat(l.plistPath()); errors.Is(err, os.ErrNotExist) {
		return nil
	}
	if l.loaded() {
		_, _ = runCommand("launchctl", "bootout", l.target())
	}
	return os.Remove(l.plistPath())
}

func (l *launchdPlatform) start() error {
	if _, err := os.Stat(l.plistPath()); err != nil {
		return errNotInstalled
	}
	if !l.loaded() {
		_, err := runCommand("launchctl", "bootstrap", l.domain(), l.plistPath())
		return err
	}
	_, err := runCommand("launchctl", "kickstart", l.target())
	return err
}

// stop unloads the agent; it loads again at the next log-in (RunAtLoad).
func (l *launchdPlatform) stop() error {
	if _, err := os.Stat(l.plistPath()); err != nil {
		return errNotInstalled
	}
	if !l.loaded() {
		return nil
	}
	_, err := runCommand("launchctl", "bootout", l.target())
	return err
}

func (l *launchdPlatform) state() (bool, bool, error) {
	if _, err := os.Stat(l.plistPath()); err != nil {
		return false, false, nil
	}
	out, err := runCommand("launchctl", "print", l.target())
	if err != nil {
		return true, false, nil
	}
	return true, strings.Contains(out, "state = running"), nil
}
