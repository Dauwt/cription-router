// Package service installs Cription Router as a per-user background service, using what each
// operating system already provides: a systemd user unit (Linux), a launchd agent (macOS), or
// a log-on entry running the windowless build (Windows). No administrator rights are needed.
//
//	cription-router service install [-keep-running] [-no-open]
//	cription-router service uninstall | start | stop | restart | status
//	cription-router open
package service

import (
	"context"
	"errors"
	"flag"
	"fmt"
	"io"
	"net/http"
	"os"
	"os/exec"
	"path/filepath"
	"strings"
	"time"

	"github.com/router-for-me/CLIProxyAPI/v8/internal/appdata"
	"github.com/router-for-me/CLIProxyAPI/v8/internal/browser"
	"github.com/router-for-me/CLIProxyAPI/v8/internal/config"
)

// platform is implemented once per operating system.
type platform interface {
	install(spec Spec, keepRunning bool) error
	uninstall() error
	start() error
	stop() error
	// state reports whether the service is installed and whether its process is running.
	state() (installed, running bool, err error)
	// describe names where the definition lives, for status output.
	describe() string
}

// runCommand runs a system tool; tests replace it.
var runCommand = func(name string, args ...string) (string, error) {
	out, err := exec.Command(name, args...).CombinedOutput()
	text := strings.TrimSpace(string(out))
	if err != nil && text != "" {
		return text, fmt.Errorf("%s %s: %w: %s", name, strings.Join(args, " "), err, text)
	}
	return text, err
}

// Main runs "cription-router service ..." and returns the process exit code.
func Main(args []string, out io.Writer) int {
	if len(args) == 0 {
		usage(out)
		return 2
	}
	command, rest := args[0], args[1:]
	flags := flag.NewFlagSet("service "+command, flag.ContinueOnError)
	flags.SetOutput(out)
	keepRunning := flags.Bool("keep-running", false, "Linux: keep running after you log out (for always-on machines)")
	noOpen := flags.Bool("no-open", false, "don't open the web UI after installing")
	configFlag := flags.String("config", "", "config file (default: the Cription Router data folder)")
	if err := flags.Parse(rest); err != nil {
		return 2
	}

	if command == "run" {
		return runSupervised(*configFlag, out)
	}

	p := newPlatform()
	var err error
	switch command {
	case "install":
		err = install(p, *configFlag, *keepRunning, !*noOpen, out)
	case "uninstall":
		err = p.uninstall()
		if err == nil {
			dir, _ := appdata.Dir()
			fmt.Fprintf(out, "Cription Router no longer starts automatically.\nYour accounts and settings are kept in %s\n", dir)
		}
	case "start":
		err = p.start()
		if err == nil {
			err = reportRunning(*configFlag, out)
		}
	case "stop":
		err = p.stop()
		if err == nil {
			fmt.Fprintln(out, "Cription Router stopped. It starts again the next time you log in (or run: cription-router service start).")
		}
	case "restart":
		_ = p.stop()
		err = p.start()
		if err == nil {
			err = reportRunning(*configFlag, out)
		}
	case "status":
		return status(p, *configFlag, out)
	default:
		usage(out)
		return 2
	}
	if err != nil {
		fmt.Fprintf(out, "Error: %v\n", err)
		return 1
	}
	return 0
}

func usage(out io.Writer) {
	fmt.Fprint(out, `Usage: cription-router service <command>

  install     start Cription Router now and every time you log in
              -keep-running  (Linux) keep it running after you log out
              -no-open       don't open the web UI afterwards
  uninstall   stop it and don't start it automatically any more (keeps your data)
  start | stop | restart
  status      show whether it's installed and running, and its address
`)
}

// configPathFor returns the config to use: the flag, or the data folder's (created if needed).
func configPathFor(flagValue string) (string, error) {
	if strings.TrimSpace(flagValue) != "" {
		return filepath.Abs(flagValue)
	}
	dir, err := appdata.Dir()
	if err != nil {
		return "", err
	}
	path, _, err := appdata.EnsureConfig(dir)
	return path, err
}

// URL is the web UI address for a config.
func URL(configPath string) (string, error) {
	raw, err := os.ReadFile(configPath)
	if err != nil {
		return "", err
	}
	cfg, err := config.ParseConfigBytes(raw)
	if err != nil {
		return "", err
	}
	port := cfg.Port
	if port == 0 {
		port = appdata.DefaultPort
	}
	return fmt.Sprintf("http://localhost:%d/ui/", port), nil
}

func executable() (string, error) {
	exe, err := os.Executable()
	if err != nil {
		return "", err
	}
	if resolved, errEval := filepath.EvalSymlinks(exe); errEval == nil {
		exe = resolved
	}
	return filepath.Abs(exe)
}

func install(p platform, configFlag string, keepRunning, open bool, out io.Writer) error {
	exe, err := executable()
	if err != nil {
		return fmt.Errorf("find this program: %w", err)
	}
	configPath, err := configPathFor(configFlag)
	if err != nil {
		return err
	}
	spec := Spec{Executable: exe, ConfigPath: configPath, LogPath: filepath.Join(filepath.Dir(configPath), "service.log")}
	if err = p.install(spec, keepRunning); err != nil {
		return err
	}
	fmt.Fprintf(out, "Installed: Cription Router now starts when you log in (%s).\n", p.describe())
	url, err := URL(configPath)
	if err != nil {
		return err
	}
	if !waitHealthy(url, 20*time.Second) {
		return fmt.Errorf("the service was installed but didn't answer at %s yet; check: cription-router service status", url)
	}
	fmt.Fprintf(out, "Running at %s\nSettings and accounts: %s\n", url, filepath.Dir(configPath))
	if open {
		if errOpen := browser.OpenURL(url); errOpen != nil {
			fmt.Fprintf(out, "Open %s in your browser to finish setting up.\n", url)
		}
	}
	return nil
}

func reportRunning(configFlag string, out io.Writer) error {
	configPath, err := configPathFor(configFlag)
	if err != nil {
		return err
	}
	url, err := URL(configPath)
	if err != nil {
		return err
	}
	if !waitHealthy(url, 20*time.Second) {
		return fmt.Errorf("started, but nothing answers at %s yet; check: cription-router service status", url)
	}
	fmt.Fprintf(out, "Running at %s\n", url)
	return nil
}

func status(p platform, configFlag string, out io.Writer) int {
	installed, running, err := p.state()
	configPath, errCfg := configPathFor(configFlag)
	url := ""
	if errCfg == nil {
		url, _ = URL(configPath)
	}
	answering := url != "" && waitHealthy(url, time.Second)
	switch {
	case err != nil:
		fmt.Fprintf(out, "Couldn't read the service state: %v\n", err)
	case !installed:
		fmt.Fprintln(out, "Not installed as a background service. Install with: cription-router service install")
	case running:
		fmt.Fprintf(out, "Installed and running (%s).\n", p.describe())
	default:
		fmt.Fprintf(out, "Installed but not running (%s). Start with: cription-router service start\n", p.describe())
	}
	if answering {
		fmt.Fprintf(out, "Web UI: %s\n", url)
	} else if url != "" {
		fmt.Fprintf(out, "Nothing answers at %s right now.\n", url)
	}
	if errCfg == nil {
		fmt.Fprintf(out, "Settings and accounts: %s\n", filepath.Dir(configPath))
	}
	if err != nil || !answering {
		return 1
	}
	return 0
}

// Open opens the web UI ("cription-router open").
func Open(out io.Writer) int {
	configPath, err := configPathFor("")
	if err == nil {
		var url string
		if url, err = URL(configPath); err == nil {
			if !waitHealthy(url, time.Second) {
				fmt.Fprintf(out, "Cription Router isn't running. Start it with: cription-router service start\n")
				return 1
			}
			if errOpen := browser.OpenURL(url); errOpen != nil {
				fmt.Fprintf(out, "Open %s in your browser.\n", url)
			}
			return 0
		}
	}
	fmt.Fprintf(out, "Error: %v\n", err)
	return 1
}

// waitHealthy polls the web UI until it answers or the timeout passes.
func waitHealthy(url string, timeout time.Duration) bool {
	client := &http.Client{Timeout: 2 * time.Second}
	deadline := time.Now().Add(timeout)
	for {
		ctx, cancel := context.WithTimeout(context.Background(), 2*time.Second)
		req, _ := http.NewRequestWithContext(ctx, http.MethodGet, url, nil)
		resp, err := client.Do(req)
		cancel()
		if err == nil {
			_ = resp.Body.Close()
			if resp.StatusCode < 500 {
				return true
			}
		}
		if time.Now().After(deadline) {
			return false
		}
		time.Sleep(300 * time.Millisecond)
	}
}

var errUnsupported = errors.New("background services aren't supported on this system; run cription-router in a terminal or use Docker")
