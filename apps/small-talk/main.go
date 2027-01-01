// Small talk is a small chat with the AI that a person already has.
package main

import (
	"embed"
	"io/fs"

	"github.com/limulidae/anyowl-sample-apps/apps/window"
)

//go:embed page
var files embed.FS

func main() {
	page, _ := fs.Sub(files, "page")
	window.Run(window.App{
		Name:     "Small talk",
		About:    "A small chat, to show how an app uses AnyOwl",
		Page:     page,
		System:   "You are a friendly partner in a small chat. Answer briefly, in the language you are spoken to. Write plain text without Markdown. If you searched the web, end with the full address of each page you used.",
		Remember: true,
		Web:      true,
		Choose:   true,
	})
}
