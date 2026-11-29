package service

import (
	"fmt"
	"html"
	"strings"
)

// Names used by every platform.
const (
	// UnitName is the systemd user unit (Linux).
	UnitName = "cription-router.service"
	// LaunchdLabel is the launchd agent label (macOS).
	LaunchdLabel = "io.github.dauwt.cription-router"
	// RunValueName is the HKCU Run entry (Windows).
	RunValueName = "Cription Router"
	// WindowlessExe is the GUI-subsystem build used for background runs on Windows.
	WindowlessExe = "cription-routerw.exe"
)

// Spec is what a service definition needs: the binary and its config.
type Spec struct {
	Executable string
	ConfigPath string
	// LogPath receives stdout/stderr where the platform doesn't collect it (macOS).
	LogPath string
}

// SystemdUnit is the user unit installed under ~/.config/systemd/user.
func SystemdUnit(spec Spec) string {
	return fmt.Sprintf(`# Installed by "cription-router service install". Remove with "cription-router service uninstall".
[Unit]
Description=Cription Router
Documentation=https://github.com/Dauwt/cription-router
After=network-online.target
Wants=network-online.target

[Service]
ExecStart=%s -config %s
Restart=on-failure
RestartSec=3

[Install]
WantedBy=default.target
`, systemdQuote(spec.Executable), systemdQuote(spec.ConfigPath))
}

// systemdQuote quotes a path for ExecStart (spaces, quotes, backslashes and % are escaped).
func systemdQuote(s string) string {
	r := strings.NewReplacer(`\`, `\\`, `"`, `\"`, `%`, `%%`)
	return `"` + r.Replace(s) + `"`
}

// LaunchdPlist is the agent installed under ~/Library/LaunchAgents. KeepAlive restarts the
// router if it exits with an error; a clean exit (service stop) stays stopped.
func LaunchdPlist(spec Spec) string {
	x := html.EscapeString
	return fmt.Sprintf(`<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<!-- Installed by "cription-router service install". Remove with "cription-router service uninstall". -->
<plist version="1.0">
<dict>
	<key>Label</key>
	<string>%s</string>
	<key>ProgramArguments</key>
	<array>
		<string>%s</string>
		<string>-config</string>
		<string>%s</string>
	</array>
	<key>RunAtLoad</key>
	<true/>
	<key>KeepAlive</key>
	<dict>
		<key>SuccessfulExit</key>
		<false/>
	</dict>
	<key>ThrottleInterval</key>
	<integer>5</integer>
	<key>StandardOutPath</key>
	<string>%s</string>
	<key>StandardErrorPath</key>
	<string>%s</string>
</dict>
</plist>
`, LaunchdLabel, x(spec.Executable), x(spec.ConfigPath), x(spec.LogPath), x(spec.LogPath))
}

// WindowsRunCommand is the HKCU Run value: the windowless build supervises the router.
func WindowsRunCommand(spec Spec) string {
	return fmt.Sprintf(`%s service run -config %s`, windowsQuote(spec.Executable), windowsQuote(spec.ConfigPath))
}

func windowsQuote(s string) string {
	return `"` + strings.ReplaceAll(s, `"`, `\"`) + `"`
}
