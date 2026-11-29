//go:build windows

package service

import (
	"errors"
	"fmt"
	"io"
	"os"
	"os/exec"
	"syscall"
	"time"

	"golang.org/x/sys/windows"
	"golang.org/x/sys/windows/registry"
)

const runKeyPath = `Software\Microsoft\Windows\CurrentVersion\Run`

type windowsPlatform struct{}

func newPlatform() platform { return windowsPlatform{} }

func (windowsPlatform) describe() string { return describeWindows() }

func readRunValue() (string, bool) {
	key, err := registry.OpenKey(registry.CURRENT_USER, runKeyPath, registry.QUERY_VALUE)
	if err != nil {
		return "", false
	}
	defer key.Close()
	value, _, err := key.GetStringValue(RunValueName)
	return value, err == nil
}

func (w windowsPlatform) install(spec Spec, _ bool) error {
	exe, windowless := windowlessSibling(spec.Executable)
	if !windowless {
		fmt.Fprintf(os.Stderr, "Note: %s wasn't found next to %s, so a console window will stay open while the router runs.\n", WindowlessExe, spec.Executable)
	}
	key, _, err := registry.CreateKey(registry.CURRENT_USER, runKeyPath, registry.SET_VALUE|registry.QUERY_VALUE)
	if err != nil {
		return fmt.Errorf("open the log-on entries: %w", err)
	}
	defer key.Close()
	spec.Executable = exe
	if err = key.SetStringValue(RunValueName, WindowsRunCommand(spec)); err != nil {
		return fmt.Errorf("add the log-on entry: %w", err)
	}
	_ = w.stop() // reinstall/update: replace a running copy
	return w.start()
}

func (w windowsPlatform) uninstall() error {
	_ = w.stop()
	key, err := registry.OpenKey(registry.CURRENT_USER, runKeyPath, registry.SET_VALUE)
	if err != nil {
		return nil
	}
	defer key.Close()
	if err = key.DeleteValue(RunValueName); err != nil && !errors.Is(err, registry.ErrNotExist) {
		return err
	}
	return nil
}

func (w windowsPlatform) start() error {
	value, ok := readRunValue()
	if !ok {
		return errNotInstalled
	}
	exe, configPath, ok := parseRunCommand(value)
	if !ok {
		return fmt.Errorf("the log-on entry %q isn't one Cription Router wrote; reinstall with: cription-router service install", RunValueName)
	}
	if _, running, _ := w.state(); running {
		return nil
	}
	cmd := exec.Command(exe, "service", "run", "-config", configPath)
	cmd.SysProcAttr = &syscall.SysProcAttr{HideWindow: true, CreationFlags: windows.DETACHED_PROCESS | windows.CREATE_NEW_PROCESS_GROUP}
	if err := cmd.Start(); err != nil {
		return err
	}
	return cmd.Process.Release()
}

// stop ends the supervisor first (so it can't restart the router), then the router.
func (windowsPlatform) stop() error {
	value, ok := readRunValue()
	if !ok {
		return errNotInstalled
	}
	_, configPath, ok := parseRunCommand(value)
	if !ok {
		return nil
	}
	for _, pid := range readPIDs(configPath) {
		if process, err := os.FindProcess(pid); err == nil && alive(pid) {
			_ = process.Kill()
		}
	}
	_ = os.Remove(pidFilePath(configPath))
	return nil
}

func (windowsPlatform) state() (bool, bool, error) {
	value, ok := readRunValue()
	if !ok {
		return false, false, nil
	}
	_, configPath, ok := parseRunCommand(value)
	if !ok {
		return true, false, nil
	}
	pids := readPIDs(configPath)
	return true, len(pids) > 0 && alive(pids[0]), nil
}

func alive(pid int) bool {
	handle, err := windows.OpenProcess(windows.PROCESS_QUERY_LIMITED_INFORMATION, false, uint32(pid))
	if err != nil {
		return false
	}
	defer windows.CloseHandle(handle)
	var code uint32
	if windows.GetExitCodeProcess(handle, &code) != nil {
		return false
	}
	return code == 259 // STILL_ACTIVE
}

// runSupervised keeps the router running in the background, restarting it after a crash.
// A clean exit (code 0) ends supervision.
func runSupervised(configFlag string, out io.Writer) int {
	configPath, err := configPathFor(configFlag)
	if err != nil {
		fmt.Fprintf(out, "Error: %v\n", err)
		return 1
	}
	self, err := executable()
	if err != nil {
		return 1
	}
	backoff := 3 * time.Second
	for {
		child := exec.Command(self, "-config", configPath)
		child.SysProcAttr = &syscall.SysProcAttr{HideWindow: true, CreationFlags: windows.CREATE_NO_WINDOW}
		started := time.Now()
		if err = child.Start(); err != nil {
			return 1
		}
		_ = writePIDs(configPath, os.Getpid(), child.Process.Pid)
		err = child.Wait()
		if err == nil {
			_ = os.Remove(pidFilePath(configPath))
			return 0
		}
		if time.Since(started) > time.Minute {
			backoff = 3 * time.Second
		}
		time.Sleep(backoff)
		if backoff < time.Minute {
			backoff *= 2
		}
	}
}
