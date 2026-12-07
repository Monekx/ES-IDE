package main

import (
	"fmt"
	"os"
	"path/filepath"
	"regexp"
	"sort"
	"strings"
	"time"
)

type ProjectInfo struct {
	Name   string         `json:"name"`
	Path   string         `json:"path"`
	ModID  string         `json:"mod_id"`
	Title  string         `json:"title"`
	Size   int64          `json:"size"`
	Counts map[string]int `json:"counts"`
}

type FileNode struct {
	Type     string     `json:"type"`
	Name     string     `json:"name"`
	Path     string     `json:"path"`
	Ext      string     `json:"ext,omitempty"`
	Size     int64      `json:"size,omitempty"`
	Kind     string     `json:"kind,omitempty"`
	Children []FileNode `json:"children,omitempty"`
}

func projectByName(cfg Config, name string) (string, error) {
	root, err := filepath.Abs(expandHome(cfg.ProjectsRoot))
	if err != nil {
		return "", err
	}
	p, err := filepath.Abs(filepath.Join(root, name))
	if err != nil {
		return "", err
	}
	if p != root && !strings.HasPrefix(p, root+string(os.PathSeparator)) {
		return "", fmt.Errorf("проект вне корня")
	}
	if !dirExists(filepath.Join(p, "game")) {
		return "", os.ErrNotExist
	}
	return p, nil
}

func listProjects(root string) ([]ProjectInfo, error) {
	root = expandHome(root)
	entries, err := os.ReadDir(root)
	if err != nil {
		if os.IsNotExist(err) {
			return []ProjectInfo{}, nil
		}
		return nil, err
	}
	out := []ProjectInfo{}
	for _, e := range entries {
		if !e.IsDir() {
			continue
		}
		p := filepath.Join(root, e.Name())
		game := filepath.Join(p, "game")
		if !dirExists(game) {
			continue
		}
		hasRpy := false
		_ = filepath.WalkDir(game, func(path string, d os.DirEntry, err error) error {
			if err != nil || d.IsDir() {
				return nil
			}
			if strings.ToLower(filepath.Ext(d.Name())) == ".rpy" {
				hasRpy = true
				return filepath.SkipAll
			}
			return nil
		})
		if !hasRpy {
			continue
		}
		info, err := projectInfo(p)
		if err == nil {
			out = append(out, info)
		}
	}
	sort.Slice(out, func(i, j int) bool { return strings.ToLower(out[i].Name) < strings.ToLower(out[j].Name) })
	return out, nil
}

func projectInfo(projectPath string) (ProjectInfo, error) {
	game := filepath.Join(projectPath, "game")
	name := filepath.Base(projectPath)
	modID, title := findTitle(game, name)
	var size int64
	counts := map[string]int{"images": 0, "audio": 0, "video": 0, "rpy": 0}
	if dirExists(game) {
		_ = filepath.WalkDir(game, func(path string, d os.DirEntry, err error) error {
			if err != nil || d.IsDir() {
				return nil
			}
			info, err := d.Info()
			if err == nil {
				size += info.Size()
			}
			ext := strings.ToLower(filepath.Ext(d.Name()))
			switch {
			case imageExts[ext]:
				counts["images"]++
			case audioExts[ext]:
				counts["audio"]++
			case videoExts[ext]:
				counts["video"]++
			case ext == ".rpy":
				counts["rpy"]++
			}
			return nil
		})
	}
	if modID == "" {
		modID = name
	}
	if title == "" {
		title = name
	}
	return ProjectInfo{Name: name, Path: projectPath, ModID: modID, Title: title, Size: size, Counts: counts}, nil
}

var reModsTitle = regexp.MustCompile(`mods\[\s*["']([^"']+)["']\s*\]\s*=\s*u?["']([^"']*)["']`)
var reModsID = regexp.MustCompile(`mods\[\s*["']([^"']+)["']\s*\]`)

func findTitle(gameDir, fallback string) (string, string) {
	for _, p := range rpyFiles(gameDir) {
		b, err := os.ReadFile(p)
		if err != nil {
			continue
		}
		m := reModsTitle.FindStringSubmatch(string(b))
		if len(m) == 3 {
			return m[1], m[2]
		}
	}
	return fallback, fallback
}

func findModID(gameDir, fallback string) string {
	for _, p := range rpyFiles(gameDir) {
		b, err := os.ReadFile(p)
		if err != nil {
			continue
		}
		m := reModsID.FindStringSubmatch(string(b))
		if len(m) == 2 {
			return m[1]
		}
	}
	return fallback
}

func rpyFiles(root string) []string {
	var out []string
	if !dirExists(root) {
		return out
	}
	_ = filepath.WalkDir(root, func(path string, d os.DirEntry, err error) error {
		if err != nil {
			return nil
		}
		if d.IsDir() {
			name := d.Name()
			if ignoreDirs[name] || strings.HasPrefix(name, ".") {
				return filepath.SkipDir
			}
			return nil
		}
		if strings.ToLower(filepath.Ext(d.Name())) == ".rpy" {
			out = append(out, path)
		}
		return nil
	})
	sort.Strings(out)
	return out
}

func projectTree(projectPath string) ([]FileNode, error) {
	return readChildren(projectPath, "")
}

func readChildren(absDir, rel string) ([]FileNode, error) {
	entries, err := os.ReadDir(absDir)
	if err != nil {
		return []FileNode{}, nil
	}
	sort.Slice(entries, func(i, j int) bool {
		fi := !entries[i].IsDir()
		fj := !entries[j].IsDir()
		if fi != fj {
			return !fi
		}
		return strings.ToLower(entries[i].Name()) < strings.ToLower(entries[j].Name())
	})
	out := []FileNode{}
	for _, e := range entries {
		name := e.Name()
		if e.IsDir() {
			if ignoreDirs[name] || strings.HasPrefix(name, ".") {
				continue
			}
			childRel := rel + name
			children, _ := readChildren(filepath.Join(absDir, name), childRel+"/")
			out = append(out, FileNode{Type: "dir", Name: name, Path: childRel, Children: children})
		} else {
			ext := strings.ToLower(filepath.Ext(name))
			if ext == ".rpyc" || ext == ".pyc" {
				continue
			}
			info, err := e.Info()
			if err != nil {
				continue
			}
			kind := "other"
			switch {
			case ext == ".rpy":
				kind = "code"
			case imageExts[ext]:
				kind = "image"
			case audioExts[ext]:
				kind = "audio"
			case videoExts[ext]:
				kind = "video"
			case textExts[ext]:
				kind = "text"
			}
			out = append(out, FileNode{Type: "file", Name: name, Path: rel + name, Ext: ext, Size: info.Size(), Kind: kind})
		}
	}
	return out, nil
}

func readProjectFile(projectPath, rel string) (map[string]any, error) {
	p, err := safeJoin(projectPath, rel)
	if err != nil {
		return nil, err
	}
	st, err := os.Stat(p)
	if err != nil {
		return nil, err
	}
	if st.IsDir() {
		return nil, fmt.Errorf("не файл")
	}
	ext := strings.ToLower(filepath.Ext(p))
	if ext != "" && !isTextExt(ext) {
		return nil, fmt.Errorf("не текстовый файл")
	}
	content, err := readTextFileLimit(p, 2_000_000)
	if err != nil {
		return nil, err
	}
	return map[string]any{"path": rel, "content": content, "mtime": st.ModTime().Unix(), "size": st.Size()}, nil
}

func writeProjectFile(projectPath, rel, content string, backup bool) (map[string]any, error) {
	p, err := safeJoin(projectPath, rel)
	if err != nil {
		return nil, err
	}
	ext := strings.ToLower(filepath.Ext(p))
	if !isTextExt(ext) {
		return nil, fmt.Errorf("редактировать можно только текстовые файлы")
	}
	if err := os.MkdirAll(filepath.Dir(p), 0o755); err != nil {
		return nil, err
	}
	if backup {
		if b, err := os.ReadFile(p); err == nil {
			_ = snapshotFile(projectPath, rel, string(b))
		}
	}
	if err := os.WriteFile(p, []byte(content), 0o644); err != nil {
		return nil, err
	}
	st, _ := os.Stat(p)
	return map[string]any{"path": rel, "mtime": st.ModTime().Unix(), "size": st.Size()}, nil
}

func createProjectFile(projectPath, rel string) (map[string]any, error) {
	p, err := safeJoin(projectPath, rel)
	if err != nil {
		return nil, err
	}
	if _, err := os.Stat(p); err == nil {
		return nil, os.ErrExist
	}
	if err := os.MkdirAll(filepath.Dir(p), 0o755); err != nil {
		return nil, err
	}
	if err := os.WriteFile(p, []byte(""), 0o644); err != nil {
		return nil, err
	}
	return map[string]any{"path": rel}, nil
}

func historyRoot(projectPath string) string {
	key := sha1hex(projectPath)[:16]
	return filepath.Join(dataDir(), "history", key)
}

func historyDir(projectPath, rel string) (string, error) {
	cleanRel := filepath.Clean(rel)
	if filepath.IsAbs(cleanRel) || cleanRel == ".." || strings.HasPrefix(cleanRel, ".."+string(os.PathSeparator)) {
		return "", fmt.Errorf("некорректный путь истории")
	}
	target := filepath.Join(historyRoot(projectPath), cleanRel)
	legacy := filepath.Join(projectPath, ".ide", "history", cleanRel)
	if !dirExists(target) && dirExists(legacy) {
		_ = os.MkdirAll(filepath.Dir(target), 0o755)
		_ = os.Rename(legacy, target)
	}
	return target, nil
}

func snapshotFile(projectPath, rel, content string) error {
	d, err := historyDir(projectPath, rel)
	if err != nil {
		return err
	}
	if err := os.MkdirAll(d, 0o755); err != nil {
		return err
	}
	name := time.Now().Format("20060102-150405") + fmt.Sprintf("-%03d", time.Now().UnixMilli()%1000) + ".bak"
	if err := os.WriteFile(filepath.Join(d, name), []byte(content), 0o644); err != nil {
		return err
	}
	entries, _ := os.ReadDir(d)
	var files []string
	for _, e := range entries {
		if !e.IsDir() && strings.HasSuffix(e.Name(), ".bak") {
			files = append(files, filepath.Join(d, e.Name()))
		}
	}
	sort.Strings(files)
	if len(files) > 40 {
		for _, p := range files[:len(files)-40] {
			_ = os.Remove(p)
		}
	}
	return nil
}

func listHistory(projectPath, rel string) ([]map[string]any, error) {
	d, err := historyDir(projectPath, rel)
	if err != nil {
		return nil, err
	}
	entries, err := os.ReadDir(d)
	if err != nil {
		return []map[string]any{}, nil
	}
	type item struct {
		name string
		mod  int64
		size int64
	}
	items := []item{}
	for _, e := range entries {
		if e.IsDir() || !strings.HasSuffix(e.Name(), ".bak") {
			continue
		}
		info, err := e.Info()
		if err != nil {
			continue
		}
		items = append(items, item{name: strings.TrimSuffix(e.Name(), ".bak"), mod: info.ModTime().Unix(), size: info.Size()})
	}
	sort.Slice(items, func(i, j int) bool { return items[i].name > items[j].name })
	out := make([]map[string]any, 0, len(items))
	for _, it := range items {
		out = append(out, map[string]any{"id": it.name, "ts": it.mod, "size": it.size})
	}
	return out, nil
}

func readHistory(projectPath, rel, snap string) (string, error) {
	d, err := historyDir(projectPath, rel)
	if err != nil {
		return "", err
	}
	p := filepath.Join(d, filepath.Base(snap)+".bak")
	b, err := os.ReadFile(p)
	if err != nil {
		return "", err
	}
	return string(b), nil
}

func restoreHistory(projectPath, rel, snap string) (map[string]any, error) {
	content, err := readHistory(projectPath, rel, snap)
	if err != nil {
		return nil, err
	}
	_, err = writeProjectFile(projectPath, rel, content, true)
	if err != nil {
		return nil, err
	}
	return map[string]any{"path": rel, "restored": snap}, nil
}

func createProject(root, name, title, subtitle, modID string) (ProjectInfo, error) {
	root = expandHome(root)
	title = strings.TrimSpace(title)
	if title == "" {
		title = strings.TrimSpace(name)
	}
	subtitle = strings.TrimSpace(subtitle)
	if subtitle == "" {
		subtitle = "новый мод для «Бесконечного Лета»"
	}
	modID = strings.TrimSpace(modID)
	if modID == "" {
		modID = strings.TrimSpace(name)
	}
	re := regexp.MustCompile(`[^0-9A-Za-z_]`)
	modID = re.ReplaceAllString(modID, "_")
	if modID == "" || (modID[0] >= '0' && modID[0] <= '9') {
		modID = "mod_" + modID
	}
	project := filepath.Join(root, name)
	if st, err := os.Stat(project); err == nil && st.IsDir() {
		entries, _ := os.ReadDir(project)
		if len(entries) > 0 {
			return ProjectInfo{}, os.ErrExist
		}
	}
	game := filepath.Join(project, "game")
	for _, d := range []string{filepath.Join(game, "images", "bg"), filepath.Join(game, "images", "chars")} {
		if err := os.MkdirAll(d, 0o755); err != nil {
			return ProjectInfo{}, err
		}
	}
	prefix := modID
	if i := strings.Index(prefix, "_"); i >= 0 {
		prefix = prefix[:i]
	}
	if len(prefix) > 4 {
		prefix = prefix[:4]
	}
	if prefix == "" {
		prefix = "my"
	}
	rpy := strings.NewReplacer("{title}", title, "{subtitle}", subtitle, "{mod_id}", modID).Replace(defaultProjectRpy)
	if err := os.WriteFile(filepath.Join(game, modID+".rpy"), []byte(rpy), 0o644); err != nil {
		return ProjectInfo{}, err
	}
	readme := strings.NewReplacer("{title}", title, "{subtitle}", subtitle, "{mod_id}", modID, "{prefix}", prefix).Replace(defaultReadme)
	if err := os.WriteFile(filepath.Join(project, "README.md"), []byte(readme), 0o644); err != nil {
		return ProjectInfo{}, err
	}
	install := strings.ReplaceAll(defaultInstallSh, "{mod_id}", modID)
	if err := os.WriteFile(filepath.Join(project, "install.sh"), []byte(install), 0o755); err != nil {
		return ProjectInfo{}, err
	}
	return projectInfo(project)
}

func installProject(projectPath, workshopDir, destDir string) map[string]any {
	if strings.TrimSpace(workshopDir) == "" {
		return map[string]any{"code": 1, "out": "Не указана папка workshop (Настройки → Папка workshop)."}
	}
	gameDir := filepath.Join(projectPath, "game")
	if !dirExists(gameDir) {
		return map[string]any{"code": 1, "out": "В проекте нет папки game/."}
	}
	base := expandHome(workshopDir)
	dest := filepath.Join(base, findModID(gameDir, filepath.Base(projectPath)))
	if strings.TrimSpace(destDir) != "" {
		dest = expandHome(destDir)
	}
	if err := os.MkdirAll(dest, 0o755); err != nil {
		return map[string]any{"code": 1, "out": fmt.Sprintf("Не удалось создать %s: %v", dest, err)}
	}
	copied := 0
	entries, err := os.ReadDir(gameDir)
	if err != nil {
		return map[string]any{"code": 1, "out": err.Error()}
	}
	for _, e := range entries {
		name := e.Name()
		if ignoreDirs[name] || strings.HasPrefix(name, ".") {
			continue
		}
		src := filepath.Join(gameDir, name)
		target := filepath.Join(dest, name)
		if e.IsDir() {
			n, err := copyTree(src, target)
			if err != nil {
				return map[string]any{"code": 1, "out": fmt.Sprintf("Ошибка копирования в %s: %v", dest, err), "dest": dest}
			}
			copied += n
		} else {
			if err := copyFile(src, target); err != nil {
				return map[string]any{"code": 1, "out": fmt.Sprintf("Ошибка копирования в %s: %v", dest, err), "dest": dest}
			}
			copied++
		}
	}
	return map[string]any{"code": 0, "out": fmt.Sprintf("Скопировано файлов: %d\nКуда: %s", copied, dest), "dest": dest}
}

type importSpec struct {
	dir  string
	exts map[string]bool
}

var importKinds = map[string]importSpec{
	"bg":       {dir: "images/bg", exts: imageExts},
	"cg":       {dir: "images/cg", exts: imageExts},
	"sprite":   {dir: "images/chars", exts: imageExts},
	"gui":      {dir: "images/gui", exts: imageExts},
	"image":    {dir: "images", exts: imageExts},
	"music":    {dir: "audio/music", exts: audioExts},
	"sfx":      {dir: "audio/sfx", exts: audioExts},
	"ambience": {dir: "audio/ambience", exts: audioExts},
	"voice":    {dir: "audio/voice", exts: audioExts},
	"video":    {dir: "video", exts: videoExts},
	"script":   {dir: "", exts: map[string]bool{".rpy": true}},
	"text":     {dir: "", exts: map[string]bool{".rpy": true, ".txt": true, ".md": true, ".json": true, ".csv": true, ".ini": true, ".cfg": true}},
	"other":    {dir: "files", exts: nil},
}

func importAsset(projectPath, filename string, data []byte, kind, destDir, name string) (map[string]any, error) {
	kind = strings.ToLower(strings.TrimSpace(kind))
	if kind == "" {
		kind = "other"
	}
	spec, ok := importKinds[kind]
	if !ok {
		return nil, fmt.Errorf("неизвестный тип ассета: %s", kind)
	}
	target := spec.dir
	if strings.TrimSpace(destDir) != "" {
		target = destDir
	}
	rawName := name
	if strings.TrimSpace(rawName) == "" {
		rawName = filename
	}
	safe := sanitizeName(rawName)
	if safe == "" {
		return nil, fmt.Errorf("пустое имя файла")
	}
	ext := strings.ToLower(filepath.Ext(safe))
	if spec.exts != nil && !spec.exts[ext] {
		e := ext
		if e == "" {
			e = "файл без расширения"
		}
		return nil, fmt.Errorf("для типа «%s» нельзя загрузить %s", kind, e)
	}
	dest, err := safeJoin(filepath.Join(projectPath, "game"), filepath.Join(target, safe))
	if err != nil {
		return nil, err
	}
	if err := os.MkdirAll(filepath.Dir(dest), 0o755); err != nil {
		return nil, err
	}
	base := strings.TrimSuffix(filepath.Base(dest), filepath.Ext(dest))
	suf := filepath.Ext(dest)
	n := 1
	for {
		if _, err := os.Stat(dest); os.IsNotExist(err) {
			break
		}
		dest = filepath.Join(filepath.Dir(dest), fmt.Sprintf("%s_%d%s", base, n, suf))
		n++
	}
	if err := os.WriteFile(dest, data, 0o644); err != nil {
		return nil, err
	}
	relToProject, _ := filepath.Rel(projectPath, dest)
	relToGame, _ := filepath.Rel(filepath.Join(projectPath, "game"), dest)
	return map[string]any{"path": filepath.ToSlash(relToProject), "rel": filepath.ToSlash(relToGame), "kind": kind, "size": len(data)}, nil
}

var defaultProjectRpy = "# -*- coding: utf-8 -*-\n# {title}\ninit:\n    $ mods[\"{mod_id}\"] = u\"{title}\"\n    $ mod_tags[\"{mod_id}\"] = [\"gameplay:kinetic\", \"length:short\", \"humor:absurd\"]\n\n    # Свои картинки объявляй так:\n    # image my_bg = \"images/bg/my_bg.jpg\"\n    # image my_char = \"images/chars/my_char.png\"\n\ndefine my_narrator = Character(u\"Рассказчик\", color=\"#c9a227\")\n\nlabel {mod_id}:\n    $ day_time()\n    $ backdrop = \"days\"\n    $ new_chapter(1, u\"Глава 1. Начало\")\n\n    scene black with fade\n    play music music_list[\"everlasting_summer\"] fadein 2.0\n    centered \"{title}\\n\\n{subtitle}\"\n\n    my_narrator \"Здесь начинается твой мод.\"\n    me \"Привет. Это Семён.\"\n    my_narrator \"Открой скрипт и замени этот текст на что-нибудь абсурдное.\"\n\n    return\n"

var defaultReadme = "# {title}\n\n{subtitle}\n\n## Установка\n\nПроще всего — кнопка «Установить» в IDE: она копирует `game/` в\n`…/steamapps/workshop/content/331470/{mod_id}/` на Linux и Windows.\n\nНа Linux можно и вручную:\n\n```bash\n./install.sh\n```\n\n## Структура\n\n- `game/{mod_id}.rpy` — основной скрипт;\n- `game/images/` — фоны, спрайты, UI.\n\n## Заметки\n\n- Все свои переменные и картинки называй с префиксом `{prefix}_`.\n- Спрайты и фоны проверяй через IDE (кнопка «Линт»).\n"

var defaultInstallSh = "#!/usr/bin/env bash\nset -euo pipefail\nHERE=\"$(cd \"$(dirname \"${BASH_SOURCE[0]}\")\" && pwd)\"\nBASE=\"${BL_WORKSHOP_DIR:-$HOME/.local/share/Steam/steamapps/workshop/content/331470}\"\nDEST=\"${1:-$BASE/{mod_id}}\"\nmkdir -p \"$DEST\"\ncp -r \"$HERE/game/.\" \"$DEST/\"\necho \"Установлено в $DEST\"\n"
