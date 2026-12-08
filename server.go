package main

import (
	"embed"
	"fmt"
	"io"
	"io/fs"
	"net/http"
	"net/url"
	"os"
	"path/filepath"
	"regexp"
	"strconv"
	"strings"
	"sync"
)

//go:embed web/*
var embeddedWeb embed.FS

type App struct {
	mu      sync.Mutex
	cfg     Config
	assets  *Assets
	verbose bool
}

func NewApp(cfg Config, verbose bool) *App { return &App{cfg: normalizeConfig(cfg), verbose: verbose} }

func (a *App) routes() http.Handler {
	mux := http.NewServeMux()
	mux.HandleFunc("/", a.handle)
	return mux
}

func (a *App) warmAssets() {
	a.mu.Lock()
	cfg := a.cfg
	a.mu.Unlock()
	_, _ = loadAssets(cfg.GameDir)
}

func (a *App) getConfig() Config { a.mu.Lock(); defer a.mu.Unlock(); return a.cfg }
func (a *App) setConfig(cfg Config) {
	a.mu.Lock()
	a.cfg = normalizeConfig(cfg)
	a.assets = nil
	a.mu.Unlock()
}
func (a *App) getAssets() (*Assets, error) {
	a.mu.Lock()
	assets := a.assets
	cfg := a.cfg
	a.mu.Unlock()
	if assets != nil {
		return assets, nil
	}
	loaded, err := loadAssets(cfg.GameDir)
	if err != nil {
		return nil, err
	}
	a.mu.Lock()
	a.assets = loaded
	a.mu.Unlock()
	fmt.Printf("· фонов %d, CG %d, спрайтов %d, музыки %d, звуков %d, видео %d\n", len(loaded.BGFiles), len(loaded.CGFiles), len(loaded.SpriteNames), len(loaded.MusicFiles), len(loaded.SFXFiles), len(loaded.VideoFiles))
	return loaded, nil
}

func (a *App) handle(w http.ResponseWriter, r *http.Request) {
	if !a.guard(w, r) {
		return
	}
	path := r.URL.Path
	if strings.HasPrefix(path, "/api/") {
		if r.Method == http.MethodGet {
			a.apiGet(w, r)
			return
		}
		if r.Method == http.MethodPost {
			a.apiPost(w, r)
			return
		}
		if r.Method == http.MethodOptions {
			w.Header().Set("Allow", "GET, POST, OPTIONS")
			w.WriteHeader(204)
			return
		}
		writeErr(w, 405, "метод не поддерживается")
		return
	}
	if r.Method != http.MethodGet {
		writeErr(w, 405, "метод не поддерживается")
		return
	}
	a.serveStatic(w, r)
}

var localHosts = map[string]bool{"127.0.0.1": true, "localhost": true, "::1": true}

func (a *App) localOrigin(header string) bool {
	raw := strings.TrimSpace(strings.ToLower(header))
	if raw == "" {
		return false
	}
	if strings.HasPrefix(raw, "http://") || strings.HasPrefix(raw, "https://") {
		u, err := url.Parse(raw)
		if err != nil {
			return false
		}
		host := u.Hostname()
		return localHosts[host]
	}
	host := raw
	if strings.HasPrefix(host, "[") {
		if i := strings.Index(host, "]"); i >= 0 {
			host = host[1:i]
		}
	} else if i := strings.Index(host, ":"); i >= 0 {
		host = host[:i]
	}
	return localHosts[host]
}

func (a *App) guard(w http.ResponseWriter, r *http.Request) bool {
	if !a.localOrigin(r.Host) {
		writeErr(w, 403, "доступ только с локального адреса")
		return false
	}
	origin := r.Header.Get("Origin")
	if origin != "" && !a.localOrigin(origin) {
		writeErr(w, 403, "доступ только с локального адреса")
		return false
	}
	return true
}

func (a *App) serveStatic(w http.ResponseWriter, r *http.Request) {
	p := r.URL.Path
	rel := strings.TrimPrefix(p, "/")
	if rel == "" {
		rel = "index.html"
	}
	if strings.HasPrefix(rel, "static/") {
		rel = strings.TrimPrefix(rel, "static/")
	}
	if rel == "favicon.ico" {
		writeBytes(w, 200, "image/svg+xml", []byte("<svg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 32 32'><rect width='32' height='32' rx='7' fill='#7aa2c8'/><text x='16' y='22' font-family='sans-serif' font-size='13' font-weight='700' text-anchor='middle' fill='#1f252b'>BL</text></svg>"), false)
		return
	}
	// Prefer external web/ next to binary for local hacking, fallback to embedded.
	fullDisk := filepath.Join(ideDir(), "web", filepath.FromSlash(rel))
	var b []byte
	var err error
	if fileExists(fullDisk) {
		b, err = os.ReadFile(fullDisk)
	} else {
		b, err = fs.ReadFile(embeddedWeb, "web/"+rel)
	}
	if err != nil {
		writeErr(w, 404, "не найдено: "+rel)
		return
	}
	cache := true
	ext := strings.ToLower(filepath.Ext(rel))
	if ext == ".html" || ext == ".js" || ext == ".css" {
		cache = false
	}
	writeBytes(w, 200, fileMIME(rel), b, cache)
}

func query(r *http.Request, key string) string { return r.URL.Query().Get(key) }

func (a *App) apiGet(w http.ResponseWriter, r *http.Request) {
	switch r.URL.Path {
	case "/api/config":
		cfg := a.getConfig()
		projects, _ := listProjects(cfg.ProjectsRoot)
		disc := discoverPaths()
		docsRoot := discoverDocsRoot(cfg)
		docsSrc := currentDocsSource(cfg)
		writeJSON(w, 200, map[string]any{
			"game_dir": cfg.GameDir, "workshop_dir": cfg.WorkshopDir, "projects_root": cfg.ProjectsRoot,
			"docs_dir": cfg.DocsDir, "host": cfg.Host, "port": cfg.Port, "lint_command": cfg.LintCommand,
			"projects": projects, "game_ok": validateGameDir(cfg.GameDir), "docs_ok": true, "docs_root": docsSrc.rootLabel(), "docs_root_external": docsRoot,
			"discovery": disc,
		})
	case "/api/docs":
		writeJSON(w, 200, docsIndex(a.getConfig()))
	case "/api/docs/article":
		art, err := docsArticle(query(r, "name"), a.getConfig())
		if err != nil {
			writeErr(w, 404, err.Error())
			return
		}
		writeJSON(w, 200, art)
	case "/api/docs/search":
		limit, _ := strconv.Atoi(query(r, "limit"))
		if limit <= 0 {
			limit = 40
		}
		if limit > 80 {
			limit = 80
		}
		writeJSON(w, 200, docsSearch(query(r, "q"), a.getConfig(), limit))
	case "/api/docs/img", "/api/docs/download":
		kind := "img"
		if strings.HasSuffix(r.URL.Path, "download") {
			kind = "download"
		}
		p, err := docsAssetPath(query(r, "path"), a.getConfig(), kind)
		if err != nil {
			writeErr(w, 404, err.Error())
			return
		}
		var b []byte
		if strings.HasPrefix(p, "embed:") {
			b, err = fs.ReadFile(embeddedDocs, strings.TrimPrefix(p, "embed:"))
		} else {
			b, err = os.ReadFile(p)
		}
		if err != nil {
			writeErr(w, 404, err.Error())
			return
		}
		name := filepath.Base(strings.TrimPrefix(p, "embed:"))
		mimeType := fileMIME(name)
		if kind == "download" {
			w.Header().Set("Content-Disposition", "attachment; filename*=UTF-8''"+url.PathEscape(name))
		}
		writeBytes(w, 200, mimeType, b, true)
	case "/api/discover":
		writeJSON(w, 200, discoverPaths())
	case "/api/projects":
		projects, _ := listProjects(a.getConfig().ProjectsRoot)
		writeJSON(w, 200, map[string]any{"projects": projects})
	case "/api/project":
		projectPath, err := projectByName(a.getConfig(), query(r, "name"))
		if err != nil {
			writeErr(w, 404, "не найдено")
			return
		}
		info, err := projectInfo(projectPath)
		if err != nil {
			writeErr(w, 500, err.Error())
			return
		}
		tree, _ := projectTree(projectPath)
		assets, _ := a.getAssets()
		meta := projectMeta(projectPath, assets)
		writeJSON(w, 200, map[string]any{"name": info.Name, "path": info.Path, "mod_id": info.ModID, "title": info.Title, "size": info.Size, "counts": info.Counts, "tree": tree, "meta": meta})
	case "/api/file":
		projectPath, err := projectByName(a.getConfig(), query(r, "project"))
		if err != nil {
			writeErr(w, 404, "не найдено")
			return
		}
		res, err := readProjectFile(projectPath, query(r, "path"))
		if err != nil {
			writeErr(w, 404, err.Error())
			return
		}
		writeJSON(w, 200, res)
	case "/api/history":
		projectPath, err := projectByName(a.getConfig(), query(r, "project"))
		if err != nil {
			writeErr(w, 404, "не найдено")
			return
		}
		items, err := listHistory(projectPath, query(r, "path"))
		if err != nil {
			writeErr(w, 500, err.Error())
			return
		}
		writeJSON(w, 200, map[string]any{"path": query(r, "path"), "items": items})
	case "/api/history/read":
		projectPath, err := projectByName(a.getConfig(), query(r, "project"))
		if err != nil {
			writeErr(w, 404, "не найдено")
			return
		}
		content, err := readHistory(projectPath, query(r, "path"), query(r, "snap"))
		if err != nil {
			writeErr(w, 404, err.Error())
			return
		}
		writeJSON(w, 200, map[string]any{"path": query(r, "path"), "content": content})
	case "/api/assets":
		assets, err := a.getAssets()
		if err != nil {
			writeErr(w, 500, err.Error())
			return
		}
		writeJSON(w, 200, assets.catalog(a.getConfig()))
	case "/api/raw", "/api/thumb", "/api/sprite", "/api/video-thumb":
		a.serveAsset(w, r)
	case "/api/search":
		a.search(w, r)
	default:
		writeErr(w, 404, "неизвестный API-метод")
	}
}

func (a *App) apiPost(w http.ResponseWriter, r *http.Request) {
	switch r.URL.Path {
	case "/api/config":
		var data map[string]any
		if err := decodeBodyJSON(r, &data); err != nil {
			writeErr(w, 400, err.Error())
			return
		}
		cfg := a.getConfig()
		oldGame := cfg.GameDir
		if v, ok := data["game_dir"].(string); ok {
			cfg.GameDir = v
		}
		if v, ok := data["workshop_dir"].(string); ok {
			cfg.WorkshopDir = v
		}
		if v, ok := data["projects_root"].(string); ok {
			cfg.ProjectsRoot = v
		}
		if v, ok := data["docs_dir"].(string); ok {
			cfg.DocsDir = v
		}
		if v, ok := data["host"].(string); ok {
			cfg.Host = v
		}
		if v, ok := data["lint_command"].(string); ok {
			cfg.LintCommand = v
		}
		if v, ok := data["port"].(float64); ok {
			cfg.Port = int(v)
		}
		if err := saveConfig(cfg); err != nil {
			writeErr(w, 500, err.Error())
			return
		}
		a.setConfig(cfg)
		if cfg.GameDir != oldGame {
			a.mu.Lock()
			a.assets = nil
			a.mu.Unlock()
		}
		docsSrc := currentDocsSource(a.getConfig())
		writeJSON(w, 200, map[string]any{"ok": true, "config": a.getConfig(), "game_ok": validateGameDir(cfg.GameDir), "docs_ok": true, "docs_root": docsSrc.rootLabel()})
	case "/api/projects":
		var data map[string]string
		if err := decodeBodyJSON(r, &data); err != nil {
			writeErr(w, 400, err.Error())
			return
		}
		info, err := createProject(a.getConfig().ProjectsRoot, data["name"], data["title"], data["subtitle"], data["mod_id"])
		if err != nil {
			status := 500
			if os.IsExist(err) {
				status = 409
			}
			writeErr(w, status, err.Error())
			return
		}
		writeJSON(w, 200, map[string]any{"ok": true, "project": info})
	case "/api/file":
		var data map[string]any
		if err := decodeBodyJSON(r, &data); err != nil {
			writeErr(w, 400, err.Error())
			return
		}
		projectPath, err := projectByName(a.getConfig(), strOr(data["project"]))
		if err != nil {
			writeErr(w, 404, "не найдено")
			return
		}
		backup := true
		if v, ok := data["backup"].(bool); ok {
			backup = v
		}
		res, err := writeProjectFile(projectPath, strOr(data["path"]), strOr(data["content"]), backup)
		if err != nil {
			writeErr(w, 400, err.Error())
			return
		}
		res["ok"] = true
		writeJSON(w, 200, res)
	case "/api/file/create":
		var data map[string]string
		if err := decodeBodyJSON(r, &data); err != nil {
			writeErr(w, 400, err.Error())
			return
		}
		projectPath, err := projectByName(a.getConfig(), data["project"])
		if err != nil {
			writeErr(w, 404, "не найдено")
			return
		}
		res, err := createProjectFile(projectPath, data["path"])
		if err != nil {
			status := 400
			if os.IsExist(err) {
				status = 409
			}
			writeErr(w, status, err.Error())
			return
		}
		res["ok"] = true
		writeJSON(w, 200, res)
	case "/api/history/restore":
		var data map[string]string
		if err := decodeBodyJSON(r, &data); err != nil {
			writeErr(w, 400, err.Error())
			return
		}
		projectPath, err := projectByName(a.getConfig(), data["project"])
		if err != nil {
			writeErr(w, 404, "не найдено")
			return
		}
		res, err := restoreHistory(projectPath, data["path"], data["snap"])
		if err != nil {
			writeErr(w, 404, err.Error())
			return
		}
		res["ok"] = true
		writeJSON(w, 200, res)
	case "/api/lint":
		var data map[string]string
		if err := decodeBodyJSON(r, &data); err != nil {
			writeErr(w, 400, err.Error())
			return
		}
		projectPath, err := projectByName(a.getConfig(), data["project"])
		if err != nil {
			writeErr(w, 404, "не найдено")
			return
		}
		assets, _ := a.getAssets()
		writeJSON(w, 200, lintProject(projectPath, assets))
	case "/api/install":
		var data map[string]string
		if err := decodeBodyJSON(r, &data); err != nil {
			writeErr(w, 400, err.Error())
			return
		}
		projectPath, err := projectByName(a.getConfig(), data["project"])
		if err != nil {
			writeErr(w, 404, "не найдено")
			return
		}
		ws := data["workshop_dir"]
		if strings.TrimSpace(ws) == "" {
			ws = a.getConfig().WorkshopDir
		}
		res := installProject(projectPath, ws, data["dest"])
		res["ok"] = fmt.Sprint(res["code"]) == "0"
		writeJSON(w, 200, res)
	case "/api/upload":
		project := r.Header.Get("X-Project")
		kind, _ := url.PathUnescape(r.Header.Get("X-Kind"))
		filename, _ := url.PathUnescape(r.Header.Get("X-Filename"))
		if kind == "" {
			kind = "other"
		}
		if filename == "" {
			filename = "file.bin"
		}
		projectPath, err := projectByName(a.getConfig(), project)
		if err != nil {
			writeErr(w, 404, "не найдено")
			return
		}
		b, err := io.ReadAll(io.LimitReader(r.Body, 64*1024*1024+1))
		if err != nil {
			writeErr(w, 400, err.Error())
			return
		}
		res, err := importAsset(projectPath, filename, b, kind, "", "")
		if err != nil {
			writeErr(w, 400, err.Error())
			return
		}
		res["ok"] = true
		writeJSON(w, 200, res)
	case "/api/import/base":
		a.importFromBase(w, r)
	case "/api/import/sprite":
		a.importSpriteFromBase(w, r)
	case "/api/reload":
		a.mu.Lock()
		a.assets = nil
		a.mu.Unlock()
		writeJSON(w, 200, map[string]any{"ok": true})
	default:
		writeErr(w, 404, "неизвестный API-метод")
	}
}

func strOr(v any) string { s, _ := v.(string); return s }

func (a *App) search(w http.ResponseWriter, r *http.Request) {
	needle := strings.TrimSpace(query(r, "q"))
	project := query(r, "project")
	if needle == "" {
		writeJSON(w, 200, map[string]any{"items": []any{}, "total": 0})
		return
	}
	projectPath, err := projectByName(a.getConfig(), project)
	if err != nil {
		writeErr(w, 404, "не найдено")
		return
	}
	re, err := regexp.Compile("(?i)" + regexp.QuoteMeta(needle))
	if err != nil {
		re = regexp.MustCompile(regexp.QuoteMeta(needle))
	}
	items := []map[string]any{}
	_ = filepath.WalkDir(projectPath, func(path string, d os.DirEntry, err error) error {
		if err != nil {
			return nil
		}
		name := d.Name()
		if d.IsDir() {
			if ignoreDirs[name] || strings.HasPrefix(name, ".") {
				return filepath.SkipDir
			}
			return nil
		}
		ext := strings.ToLower(filepath.Ext(name))
		if !textExts[ext] {
			return nil
		}
		b, err := os.ReadFile(path)
		if err != nil {
			return nil
		}
		rel, _ := filepath.Rel(projectPath, path)
		lines := strings.Split(string(b), "\n")
		for i, line := range lines {
			if re.MatchString(line) {
				items = append(items, map[string]any{"file": filepath.ToSlash(rel), "line": i + 1, "text": truncateRunes(strings.TrimSpace(line), 240)})
				if len(items) >= 300 {
					return filepath.SkipAll
				}
			}
		}
		return nil
	})
	writeJSON(w, 200, map[string]any{"items": items, "total": len(items)})
}

func (a *App) importFromBase(w http.ResponseWriter, r *http.Request) {
	var data map[string]any
	if err := decodeBodyJSON(r, &data); err != nil {
		writeErr(w, 400, err.Error())
		return
	}
	projectPath, err := projectByName(a.getConfig(), strOr(data["project"]))
	if err != nil {
		writeErr(w, 404, "не найдено")
		return
	}
	assets, err := a.getAssets()
	if err != nil {
		writeErr(w, 500, err.Error())
		return
	}
	path := strings.TrimSpace(strOr(data["path"]))
	group := strings.ToLower(strings.TrimSpace(strOr(data["group"])))
	blob, err := assets.RPA.Read(path)
	if err != nil {
		writeErr(w, 404, "не найдено: "+path)
		return
	}
	name := filepath.Base(path)
	var res map[string]any
	switch group {
	case "music", "sfx", "ambience", "voice", "video":
		res, err = importAsset(projectPath, name, blob, group, "", "")
	default:
		dest := "images"
		switch group {
		case "bg":
			dest = "images/bg"
		case "cg":
			dest = "images/cg"
		case "sprite", "chars":
			dest = "images/chars"
		case "gui":
			dest = "images/gui"
		}
		res, err = importAsset(projectPath, name, blob, "image", dest, "")
	}
	if err != nil {
		writeErr(w, 400, err.Error())
		return
	}
	res["ok"] = true
	writeJSON(w, 200, res)
}

func (a *App) importSpriteFromBase(w http.ResponseWriter, r *http.Request) {
	var data map[string]any
	if err := decodeBodyJSON(r, &data); err != nil {
		writeErr(w, 400, err.Error())
		return
	}
	projectPath, err := projectByName(a.getConfig(), strOr(data["project"]))
	if err != nil {
		writeErr(w, 404, "не найдено")
		return
	}
	assets, err := a.getAssets()
	if err != nil {
		writeErr(w, 500, err.Error())
		return
	}
	name := strings.TrimSpace(strOr(data["name"]))
	png, err := assets.renderSpritePNG(name)
	if err != nil || len(png) == 0 {
		writeErr(w, 400, "не удалось собрать спрайт")
		return
	}
	safe := strings.ReplaceAll(name, " ", "_") + ".png"
	res, err := importAsset(projectPath, safe, png, "sprite", "images/chars", safe)
	if err != nil {
		writeErr(w, 400, err.Error())
		return
	}
	res["ok"] = true
	res["name"] = name
	writeJSON(w, 200, res)
}
