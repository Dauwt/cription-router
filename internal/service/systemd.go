package service

import (
	"errors"
	"fmt"
	"os"
	"os/user"
	"path/filepath"
)

// systemdPlatform installs a systemd user unit (Linux).
type systemdPlatform struct {
	// configDir is $XDG_CONFIG_HOME (or ~/.config); tests point it elsewhere.
	configDir string
}

func newSystemd() *systemdPlatform {
	dir, _ := os.UserConfigDir()
	return &systemdPlatform{configDir: dir}
}

func (s *systemdPlatform) unitPath() string {
	return filepath.Join(s.configDir, "systemd", "user", UnitName)
}

func (s *systemdPlatform) describe() string { return "systemd user service " + UnitName }

func (s *systemdPlatform) systemctl(args ...string) (string, error) {
	return runCommand("systemctl", append([]string{"--user"}, args...)...)
}

func (s *systemdPlatform) install(spec Spec, keepRunning bool) error {
	if _, err := s.systemctl("show-environment"); err != nil {
		return fmt.Errorf("no systemd user session is available (%v). Run cription-router in a terminal, or use Docker", err)
	}
	if err := os.MkdirAll(filepath.Dir(s.unitPath()), 0o755); err != nil {
		return err
	}
	if err := os.WriteFile(s.unitPath(), []byte(SystemdUnit(spec)), 0o644); err != nil {
		return fmt.Errorf("write %s: %w", s.unitPath(), err)
	}
	for _, args := range [][]string{{"daemon-reload"}, {"enable", UnitName}, {"restart", UnitName}} {
		if _, err := s.systemctl(args...); err != nil {
			return err
		}
	}
	if keepRunning {
		name := os.Getenv("USER")
		if u, err := user.Current(); err == nil {
			name = u.Username
		}
		if _, err := runCommand("loginctl", "enable-linger", name); err != nil {
			return fmt.Errorf("installed, but couldn't keep it running after log-out: %w", err)
		}
	}
	return nil
}

func (s *systemdPlatform) uninstall() error {
	if _, err := os.Stat(s.unitPath()); errors.Is(err, os.ErrNotExist) {
		return nil
	}
	_, _ = s.systemctl("disable", "--now", UnitName)
	if err := os.Remove(s.unitPath()); err != nil {
		return err
	}
	_, err := s.systemctl("daemon-reload")
	return err
}

func (s *systemdPlatform) start() error {
	if _, err := os.Stat(s.unitPath()); err != nil {
		return errNotInstalled
	}
	_, err := s.systemctl("start", UnitName)
	return err
}

func (s *systemdPlatform) stop() error {
	if _, err := os.Stat(s.unitPath()); err != nil {
		return errNotInstalled
	}
	_, err := s.systemctl("stop", UnitName)
	return err
}

func (s *systemdPlatform) state() (bool, bool, error) {
	if _, err := os.Stat(s.unitPath()); err != nil {
		return false, false, nil
	}
	out, _ := s.systemctl("is-active", UnitName) // non-zero exit when inactive
	return true, out == "active", nil
}

var errNotInstalled = errors.New("not installed as a background service yet; run: cription-router service install")
