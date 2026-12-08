//go:build !nativeui

package main

func runNativeGUI(_ *App) {
	// Native Fyne GUI is experimental and requires building with: go build -tags nativeui
	// Default build uses the web UI + server mode.
}
