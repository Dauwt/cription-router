package service

import (
	"fmt"
	"os"
	"path/filepath"
	"strconv"
	"strings"
)

// Shared by the Windows log-on entry and its tests (no Windows APIs here).

const pidFileName = "service.pid"

// parseRunCommand reads back WindowsRunCommand: `"exe" service run -config "cfg"`.
func parseRunCommand(cmd string) (exe, configPath string, ok bool) {
	parts := splitQuoted(cmd)
	if len(parts) != 5 || parts[1] != "service" || parts[2] != "run" || parts[3] != "-config" {
		return "", "", false
	}
	return parts[0], parts[4], true
}

func splitQuoted(s string) []string {
	var parts []string
	var cur strings.Builder
	inQuotes, has := false, false
	for i := 0; i < len(s); i++ {
		c := s[i]
		switch {
		case c == '\\' && inQuotes && i+1 < len(s) && s[i+1] == '"':
			cur.WriteByte('"')
			i++
		case c == '"':
			inQuotes, has = !inQuotes, true
		case c == ' ' && !inQuotes:
			if has || cur.Len() > 0 {
				parts = append(parts, cur.String())
				cur.Reset()
				has = false
			}
		default:
			cur.WriteByte(c)
		}
	}
	if has || cur.Len() > 0 {
		parts = append(parts, cur.String())
	}
	return parts
}

// windowlessSibling returns cription-routerw.exe next to exe, or exe when it isn't there.
func windowlessSibling(exe string) (string, bool) {
	candidate := filepath.Join(filepath.Dir(exe), WindowlessExe)
	if strings.EqualFold(filepath.Base(exe), WindowlessExe) {
		return exe, true
	}
	if _, err := os.Stat(candidate); err == nil {
		return candidate, true
	}
	return exe, false
}

// pidFile records "supervisorPID childPID" next to the config.
func pidFilePath(configPath string) string {
	return filepath.Join(filepath.Dir(configPath), pidFileName)
}

func writePIDs(configPath string, pids ...int) error {
	text := make([]string, len(pids))
	for i, pid := range pids {
		text[i] = strconv.Itoa(pid)
	}
	return os.WriteFile(pidFilePath(configPath), []byte(strings.Join(text, " ")+"\n"), 0o600)
}

func readPIDs(configPath string) []int {
	raw, err := os.ReadFile(pidFilePath(configPath))
	if err != nil {
		return nil
	}
	var pids []int
	for _, field := range strings.Fields(string(raw)) {
		if pid, errAtoi := strconv.Atoi(field); errAtoi == nil && pid > 0 {
			pids = append(pids, pid)
		}
	}
	return pids
}

func describeWindows() string {
	return fmt.Sprintf("log-on entry %q", RunValueName)
}
