package main

import (
	"crypto/sha1"
	"encoding/hex"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"io/fs"
	"mime"
	"net/http"
	"os"
	"path/filepath"
	"regexp"
	"runtime"
	"sort"
	"strconv"
	"strings"
	"time"
)

var (
	imageExts  = map[string]bool{".png": true, ".jpg": true, ".jpeg": true, ".webp": true, ".gif": true, ".bmp": true}
	audioExts  = map[string]bool{".ogg": true, ".mp3": true, ".wav": true, ".opus": true, ".flac": true}
	videoExts  = map[string]bool{".webm": true, ".mp4": true, ".mkv": true, ".ogv": true, ".mov": true, ".avi": true, ".m4v": true}
	textExts   = map[string]bool{".rpy": true, ".txt": true, ".md": true, ".json": true, ".sh": true, ".py": true, ".yml": true, ".yaml": true, ".css": true, ".js": true, ".html": true, ".ini": true, ".cfg": true}
	ignoreDirs = map[string]bool{".ide": true, ".git": true, "__pycache__": true, "cache": true, "saves": true, "tmp": true}
)

func envPath(name string) string {
	v := strings.TrimSpace(os.Getenv(name))
	if v == "" {
		return ""
	}
	p := expandHome(v)
	if !filepath.IsAbs(p) {
		return ""
	}
	return filepath.Clean(p)
}

func expandHome(p string) string {
	if p == "~" {
		h, _ := os.UserHomeDir()
		return h
	}
	if strings.HasPrefix(p, "~/") || strings.HasPrefix(p, "~\\") {
		h, _ := os.UserHomeDir()
		return filepath.Join(h, p[2:])
	}
	return p
}

func homeDir() string { h, _ := os.UserHomeDir(); return h }

func configDir() string {
	if p := envPath("BL_CONFIG_DIR"); p != "" {
		return p
	}
	if runtime.GOOS == "windows" {
		base := os.Getenv("APPDATA")
		if base == "" {
			base = filepath.Join(homeDir(), "AppData", "Roaming")
		}
		return filepath.Join(base, "bl-mod-ide")
	}
	if runtime.GOOS == "darwin" {
		return filepath.Join(homeDir(), "Library", "Application Support", "bl-mod-ide")
	}
	base := os.Getenv("XDG_CONFIG_HOME")
	if base == "" {
		base = filepath.Join(homeDir(), ".config")
	}
	return filepath.Join(base, "bl-mod-ide")
}

func cacheDir() string {
	if p := envPath("BL_CACHE_DIR"); p != "" {
		return p
	}
	if runtime.GOOS == "windows" {
		base := os.Getenv("LOCALAPPDATA")
		if base == "" {
			base = filepath.Join(homeDir(), "AppData", "Local")
		}
		return filepath.Join(base, "bl-mod-ide")
	}
	if runtime.GOOS == "darwin" {
		return filepath.Join(homeDir(), "Library", "Caches", "bl-mod-ide")
	}
	base := os.Getenv("XDG_CACHE_HOME")
	if base == "" {
		base = filepath.Join(homeDir(), ".cache")
	}
	return filepath.Join(base, "bl-mod-ide")
}

func dataDir() string {
	if p := envPath("BL_DATA_DIR"); p != "" {
		return p
	}
	if runtime.GOOS == "windows" {
		base := os.Getenv("LOCALAPPDATA")
		if base == "" {
			base = filepath.Join(homeDir(), "AppData", "Local")
		}
		return filepath.Join(base, "bl-mod-ide")
	}
	if runtime.GOOS == "darwin" {
		return filepath.Join(homeDir(), "Library", "Application Support", "bl-mod-ide")
	}
	base := os.Getenv("XDG_DATA_HOME")
	if base == "" {
		base = filepath.Join(homeDir(), ".local", "share")
	}
	return filepath.Join(base, "bl-mod-ide")
}

func configPath() string       { return filepath.Join(configDir(), "config.json") }
func ensureDir(p string) error { return os.MkdirAll(p, 0o755) }
func fileExists(p string) bool { st, err := os.Stat(p); return err == nil && !st.IsDir() }
func dirExists(p string) bool  { st, err := os.Stat(p); return err == nil && st.IsDir() }

func readTextFileLimit(p string, limit int64) (string, error) {
	b, err := os.ReadFile(p)
	if err != nil {
		return "", err
	}
	if int64(len(b)) > limit {
		return "", fmt.Errorf("файл слишком большой")
	}
	return string(b), nil
}

func writeJSON(w http.ResponseWriter, code int, v any) {
	b, err := json.Marshal(v)
	if err != nil {
		http.Error(w, err.Error(), 500)
		return
	}
	w.Header().Set("Content-Type", "application/json; charset=utf-8")
	w.Header().Set("Content-Length", strconv.Itoa(len(b)))
	w.WriteHeader(code)
	_, _ = w.Write(b)
}

func writeErr(w http.ResponseWriter, code int, msg string) {
	writeJSON(w, code, map[string]string{"error": msg})
}

func writeBytes(w http.ResponseWriter, code int, mimeType string, b []byte, cache bool) {
	if mimeType == "" {
		mimeType = "application/octet-stream"
	}
	w.Header().Set("Content-Type", mimeType)
	w.Header().Set("Content-Length", strconv.Itoa(len(b)))
	if cache {
		w.Header().Set("Cache-Control", "public, max-age=86400")
	}
	w.WriteHeader(code)
	_, _ = w.Write(b)
}

func safeJoin(root, rel string) (string, error) {
	rootAbs, err := filepath.Abs(root)
	if err != nil {
		return "", err
	}
	rootAbs = filepath.Clean(rootAbs)
	p := filepath.Clean(filepath.Join(rootAbs, rel))
	if p != rootAbs && !strings.HasPrefix(p, rootAbs+string(os.PathSeparator)) {
		return "", fmt.Errorf("path escapes root")
	}
	return p, nil
}

func isTextExt(ext string) bool   { return textExts[strings.ToLower(ext)] }
func lowerExt(name string) string { return strings.ToLower(filepath.Ext(name)) }

func fileMIME(name string) string {
	ext := strings.ToLower(filepath.Ext(name))
	switch ext {
	case ".html":
		return "text/html; charset=utf-8"
	case ".js":
		return "text/javascript; charset=utf-8"
	case ".css":
		return "text/css; charset=utf-8"
	case ".json":
		return "application/json; charset=utf-8"
	case ".png":
		return "image/png"
	case ".jpg", ".jpeg":
		return "image/jpeg"
	case ".webp":
		return "image/webp"
	case ".gif":
		return "image/gif"
	case ".svg":
		return "image/svg+xml"
	case ".ogg":
		return "audio/ogg"
	case ".mp3":
		return "audio/mpeg"
	case ".wav":
		return "audio/wav"
	case ".opus":
		return "audio/opus"
	case ".woff2":
		return "font/woff2"
	case ".ttf":
		return "font/ttf"
	case ".webm":
		return "video/webm"
	case ".mp4", ".m4v":
		return "video/mp4"
	case ".mkv":
		return "video/x-matroska"
	case ".ogv":
		return "video/ogg"
	case ".mov":
		return "video/quicktime"
	case ".avi":
		return "video/x-msvideo"
	case ".rpy", ".txt":
		return "text/plain; charset=utf-8"
	case ".md":
		return "text/markdown; charset=utf-8"
	}
	if m := mime.TypeByExtension(ext); m != "" {
		return m
	}
	return "application/octet-stream"
}

func sha1hex(s string) string { h := sha1.Sum([]byte(s)); return hex.EncodeToString(h[:]) }

func decodeBodyJSON(r *http.Request, dst any) error {
	b, err := io.ReadAll(io.LimitReader(r.Body, 64*1024*1024+1))
	if err != nil {
		return err
	}
	if int64(len(b)) > 64*1024*1024 {
		return fmt.Errorf("тело запроса слишком большое")
	}
	if len(strings.TrimSpace(string(b))) == 0 {
		return nil
	}
	return json.Unmarshal(b, dst)
}

func sanitizeName(name string) string {
	name = strings.ReplaceAll(name, "\\", "/")
	parts := strings.Split(name, "/")
	name = parts[len(parts)-1]
	re := regexp.MustCompile(`[^0-9A-Za-zА-Яа-яЁё._ -]+`)
	name = strings.TrimSpace(re.ReplaceAllString(name, "_"))
	if name == "" || name == "." || name == ".." {
		return ""
	}
	return name
}

func copyFile(src, dst string) error {
	in, err := os.Open(src)
	if err != nil {
		return err
	}
	defer in.Close()
	if err := os.MkdirAll(filepath.Dir(dst), 0o755); err != nil {
		return err
	}
	out, err := os.Create(dst)
	if err != nil {
		return err
	}
	if _, err := io.Copy(out, in); err != nil {
		out.Close()
		return err
	}
	return out.Close()
}

func copyTree(src, dst string) (int, error) {
	copied := 0
	err := filepath.WalkDir(src, func(path string, d fs.DirEntry, err error) error {
		if err != nil {
			return err
		}
		rel, err := filepath.Rel(src, path)
		if err != nil {
			return err
		}
		target := filepath.Join(dst, rel)
		if d.IsDir() {
			return os.MkdirAll(target, 0o755)
		}
		if err := copyFile(path, target); err != nil {
			return err
		}
		copied++
		return nil
	})
	return copied, err
}

func sortedMapKeys[V any](m map[string]V) []string {
	out := make([]string, 0, len(m))
	for k := range m {
		out = append(out, k)
	}
	sort.Strings(out)
	return out
}

func modTimeUnix(path string) int64 {
	st, err := os.Stat(path)
	if err != nil {
		return 0
	}
	return st.ModTime().Unix()
}
func fileSize(path string) int64 {
	st, err := os.Stat(path)
	if err != nil {
		return 0
	}
	return st.Size()
}
func nowStamp() string {
	return time.Now().Format("20060102-150405") + fmt.Sprintf("-%03d", time.Now().UnixMilli()%1000)
}

func cleanRelSlash(p string) string { return filepath.ToSlash(filepath.Clean(p)) }

var errNotFound = errors.New("not found")

func truncateRunes(s string, n int) string {
	r := []rune(s)
	if len(r) <= n {
		return s
	}
	return string(r[:n])
}
