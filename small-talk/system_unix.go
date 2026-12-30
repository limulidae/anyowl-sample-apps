//go:build !windows

package main

import (
	"os"
	"os/exec"
	"os/signal"
	"runtime"
	"strings"
	"syscall"
)

func browse(address string) error {
	if os.Getenv("SMALL_TALK_NO_BROWSER") != "" {
		return os.ErrInvalid
	}
	if runtime.GOOS == "darwin" {
		return exec.Command("/usr/bin/open", address).Run()
	}
	if os.Getenv("DISPLAY") == "" && os.Getenv("WAYLAND_DISPLAY") == "" {
		return os.ErrInvalid
	}
	return exec.Command("xdg-open", address).Start()
}

// detach starts Small talk again on its own, if it was opened as an application on a Mac. A Mac opens an application only once at a time:
// without this, nothing would happen when the person opens it again after they lost its page.
func detach() bool {
	me, err := os.Executable()
	if err != nil || !strings.Contains(me, ".app/Contents/MacOS/") || os.Getenv("SMALL_TALK_ALONE") != "" {
		return false
	}
	c := exec.Command(me)
	c.Env = append(os.Environ(), "SMALL_TALK_ALONE=1")
	c.SysProcAttr = &syscall.SysProcAttr{Setsid: true}
	return c.Start() == nil
}

func onSignal(stop func()) {
	c := make(chan os.Signal, 1)
	signal.Notify(c, os.Interrupt, syscall.SIGTERM, syscall.SIGHUP)
	<-c
	stop()
}
