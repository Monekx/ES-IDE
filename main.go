package main

import (
	"flag"
	"fmt"
	"log"
	"net"
	"net/http"
	"os"
	"os/exec"
	"path/filepath"
	"runtime"
	"strconv"
	"strings"
	"time"
)

func main() {
	host := flag.String("host", "", "host")
	port := flag.Int("port", 0, "port")
	openBrowser := flag.Bool("open", false, "open in default browser")
	window := flag.Bool("window", false, "open app window (browser app mode)")
	serverMode := flag.Bool("server", true, "run HTTP server + web UI (default)")
	guiMode := flag.Bool("gui", false, "run experimental native GUI (requires -tags nativeui build)")
	verbose := flag.Bool("verbose", false, "verbose")
	flag.Parse()

	cfg := loadConfig()
	h := *host
	if h == "" {
		h = cfg.Host
		if h == "" {
			h = "127.0.0.1"
		}
	}
	p := *port
	if p == 0 {
		p = cfg.Port
		if p == 0 {
			p = 8765
		}
	}

	app := NewApp(cfg, *verbose)

	// Experimental native GUI mode (only when explicitly requested).
	if *guiMode {
		if hasDisplay() {
			runNativeGUI(app)
			return
		}
		fmt.Println("  Графическое окружение не найдено — запускаю серверный режим.")
	}
	_ = serverMode

	var ln net.Listener
	var err error
	for i := 0; i < 20; i++ {
		addr := net.JoinHostPort(h, strconv.Itoa(p+i))
		ln, err = net.Listen("tcp", addr)
		if err == nil {
			p = p + i
			break
		}
	}
	if ln == nil {
		fmt.Fprintln(os.Stderr, "Не удалось занять порт")
		os.Exit(1)
	}

	url := fmt.Sprintf("http://%s:%d/", displayHost(h), p)
	fmt.Printf("\n  BL Mod IDE  →  %s\n  Ctrl+C — остановить\n\n", url)

	srv := &http.Server{Handler: app.routes()}
	go func() {
		// warm assets index in background like python
		app.warmAssets()
	}()

	if *window {
		if !hasDisplay() {
			fmt.Println("  Графическое окружение не найдено — окно не открываю.")
			fmt.Printf("  Открой вручную: %s\n\n", url)
			log.Fatal(srv.Serve(ln))
		}
		go func() { _ = srv.Serve(ln) }()
		shown := openWindow(url)
		if !shown {
			fmt.Println("  Открыто в браузере. Ctrl+C — остановить.")
			select {}
		}
		return
	}

	if *openBrowser {
		go func() {
			time.Sleep(600 * time.Millisecond)
			_ = openDefaultBrowser(url)
		}()
	}
	log.Fatal(srv.Serve(ln))
}

func displayHost(h string) string {
	if h == "" || h == "0.0.0.0" {
		return "127.0.0.1"
	}
	return h
}

func hasDisplay() bool {
	if runtime.GOOS != "linux" {
		return true
	}
	return os.Getenv("DISPLAY") != "" || os.Getenv("WAYLAND_DISPLAY") != ""
}

func openDefaultBrowser(url string) error {
	var cmd *exec.Cmd
	switch runtime.GOOS {
	case "windows":
		cmd = exec.Command("rundll32", "url.dll,FileProtocolHandler", url)
	case "darwin":
		cmd = exec.Command("open", url)
	default:
		cmd = exec.Command("xdg-open", url)
	}
	return cmd.Start()
}

func openWindow(url string) bool {
	// Try Chromium/Chrome/Edge/Brave --app mode (same fallback as python version).
	exe := findBrowser()
	if exe != "" {
		profile := filepath.Join(dataDir(), "browser")
		_ = os.MkdirAll(profile, 0o755)
		args := []string{
			"--app=" + url,
			"--window-size=1440,920",
			"--user-data-dir=" + profile,
			"--no-first-run",
			"--no-default-browser-check",
			"--disable-features=Translate",
		}
		if runtime.GOOS == "linux" {
			args = append(args, "--class=BLModIDE")
		}
		cmd := exec.Command(exe, args...)
		cmd.Stdout = nil
		cmd.Stderr = nil
		if err := cmd.Start(); err == nil {
			// Wait so the app feels like a window mode when launched via run.sh
			_ = cmd.Wait()
			return true
		}
	}
	_ = openDefaultBrowser(url)
	return false
}

func findBrowser() string {
	names := []string{"chromium", "chromium-browser", "google-chrome", "google-chrome-stable", "brave-browser", "brave", "microsoft-edge", "microsoft-edge-stable"}
	for _, n := range names {
		if p, err := exec.LookPath(n); err == nil {
			return p
		}
	}
	if runtime.GOOS == "windows" {
		roots := []string{os.Getenv("PROGRAMFILES"), os.Getenv("PROGRAMFILES(X86)"), os.Getenv("LOCALAPPDATA")}
		rels := []string{`Google\Chrome\Application\chrome.exe`, `Microsoft\Edge\Application\msedge.exe`, `BraveSoftware\Brave-Browser\Application\brave.exe`}
		for _, r := range roots {
			if strings.TrimSpace(r) == "" {
				continue
			}
			for _, rel := range rels {
				p := filepath.Join(r, rel)
				if st, err := os.Stat(p); err == nil && !st.IsDir() {
					return p
				}
			}
		}
	}
	if runtime.GOOS == "darwin" {
		for _, p := range []string{
			"/Applications/Google Chrome.app/Contents/MacOS/Google Chrome",
			"/Applications/Microsoft Edge.app/Contents/MacOS/Microsoft Edge",
			"/Applications/Brave Browser.app/Contents/MacOS/Brave Browser",
		} {
			if st, err := os.Stat(p); err == nil && !st.IsDir() {
				return p
			}
		}
	}
	return ""
}
