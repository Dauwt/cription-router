//go:build !windows

package service

import (
	"fmt"
	"io"
	"runtime"
)

func newPlatform() platform {
	switch runtime.GOOS {
	case "linux":
		return newSystemd()
	case "darwin":
		return newLaunchd()
	}
	return unsupportedPlatform{}
}

// runSupervised is only used by the Windows log-on entry; systemd and launchd restart the
// router themselves.
func runSupervised(string, io.Writer) int {
	fmt.Println("service run is only used on Windows; start the router with: cription-router service start")
	return 2
}

type unsupportedPlatform struct{}

func (unsupportedPlatform) install(Spec, bool) error   { return errUnsupported }
func (unsupportedPlatform) uninstall() error           { return errUnsupported }
func (unsupportedPlatform) start() error               { return errUnsupported }
func (unsupportedPlatform) stop() error                { return errUnsupported }
func (unsupportedPlatform) state() (bool, bool, error) { return false, false, errUnsupported }
func (unsupportedPlatform) describe() string           { return "unsupported" }
