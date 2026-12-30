package main

import (
	"os"
	"os/exec"
	"os/signal"
)

func browse(address string) error {
	if os.Getenv("SMALL_TALK_NO_BROWSER") != "" {
		return os.ErrInvalid
	}
	return exec.Command("rundll32", "url.dll,FileProtocolHandler", address).Start()
}

func detach() bool { return false }

func onSignal(stop func()) {
	c := make(chan os.Signal, 1)
	signal.Notify(c, os.Interrupt)
	<-c
	stop()
}
