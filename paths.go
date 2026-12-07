package main

import (
	"os"
	"path/filepath"
	"runtime"
	"strings"
)

type NamedPath struct {
	Path   string `json:"path"`
	Source string `json:"source"`
	Exists bool   `json:"exists"`
}

type DiscoverResult struct {
	Game               string      `json:"game"`
	Workshop           string      `json:"workshop"`
	Roots              []string    `json:"roots"`
	GameCandidates     []NamedPath `json:"game_candidates"`
	WorkshopCandidates []NamedPath `json:"workshop_candidates"`
}

func looksLikeGame(path string) bool {
	if !dirExists(path) {
		return false
	}
	if dirExists(filepath.Join(path, "game")) {
		return true
	}
	for _, n := range []string{"Everlasting Summer.exe", "Everlasting Summer.sh", "Everlasting Summer.py"} {
		if fileExists(filepath.Join(path, n)) {
			return true
		}
	}
	return false
}

func steamRoots() []string {
	var out []string
	add := func(p string) {
		p = strings.TrimSpace(expandHome(p))
		if p == "" {
			return
		}
		p = filepath.Clean(p)
		for _, e := range out {
			if strings.EqualFold(e, p) {
				return
			}
		}
		out = append(out, p)
	}
	if p := envPath("BL_STEAM_ROOT"); p != "" {
		add(p)
	}
	home := homeDir()
	if runtime.GOOS == "windows" {
		for _, p := range []string{
			filepath.Join(os.Getenv("ProgramFiles(x86)"), "Steam"),
			filepath.Join(os.Getenv("ProgramFiles"), "Steam"),
			filepath.Join(os.Getenv("LOCALAPPDATA"), "Steam"),
			filepath.Join(home, "Steam"),
		} {
			add(p)
		}
	} else {
		for _, p := range []string{
			filepath.Join(home, ".local/share/Steam"),
			filepath.Join(home, ".steam/steam"),
			filepath.Join(home, ".steam/root"),
			filepath.Join(home, ".steam/debian-installation"),
			filepath.Join(home, ".var/app/com.valvesoftware.Steam/.local/share/Steam"),
			filepath.Join(home, ".var/app/com.valvesoftware.Steam/.steam/steam"),
			filepath.Join(home, "snap/steam/common/.local/share/Steam"),
			filepath.Join(home, "Library/Application Support/Steam"),
		} {
			add(p)
		}
	}
	return out
}

func steamLibraries(roots []string) []string {
	seen := map[string]bool{}
	var out []string
	add := func(p string) {
		p = filepath.Clean(expandHome(p))
		if p == "" {
			return
		}
		k := strings.ToLower(p)
		if seen[k] || !dirExists(p) {
			return
		}
		seen[k] = true
		out = append(out, p)
	}
	for _, root := range roots {
		add(root)
		for _, name := range []string{"steamapps/libraryfolders.vdf", "config/libraryfolders.vdf"} {
			b, err := os.ReadFile(filepath.Join(root, name))
			if err != nil {
				continue
			}
			text := string(b)
			for _, field := range []string{"\"path\"", "\"Path\""} {
				idx := 0
				for {
					j := strings.Index(text[idx:], field)
					if j < 0 {
						break
					}
					j += idx + len(field)
					q1 := strings.Index(text[j:], "\"")
					if q1 < 0 {
						idx = j
						break
					}
					q1 += j + 1
					q2 := strings.Index(text[q1:], "\"")
					if q2 < 0 {
						idx = q1
						break
					}
					val := strings.ReplaceAll(text[q1:q1+q2], `\\`, `\`)
					add(val)
					idx = q1 + q2
				}
			}
		}
	}
	return out
}

func gameCandidates(libs []string) []NamedPath {
	seen := map[string]bool{}
	var out []NamedPath
	add := func(path, source string) {
		path = filepath.Clean(expandHome(path))
		if path == "" {
			return
		}
		k := strings.ToLower(path)
		if seen[k] || !looksLikeGame(path) {
			return
		}
		seen[k] = true
		out = append(out, NamedPath{Path: path, Source: source, Exists: true})
	}
	for _, lib := range libs {
		add(filepath.Join(lib, "steamapps", "common", "Everlasting Summer"), "steam-library")
		compat := filepath.Join(lib, "steamapps", "compatdata", "331470", "pfx", "drive_c")
		if dirExists(compat) {
			_ = filepath.WalkDir(compat, func(path string, d os.DirEntry, err error) error {
				if err != nil {
					return nil
				}
				if d.IsDir() {
					base := strings.ToLower(d.Name())
					if strings.Contains(base, "everlasting") {
						add(path, "proton-prefix")
					}
					rel, _ := filepath.Rel(compat, path)
					if strings.Count(rel, string(os.PathSeparator)) > 5 {
						return filepath.SkipDir
					}
				}
				return nil
			})
		}
	}
	for _, p := range []string{filepath.Join(homeDir(), "Games", "Everlasting Summer"), "/usr/share/everlasting-summer"} {
		add(p, "system")
	}
	return out
}

func workshopCandidates(libs []string, games []NamedPath) []NamedPath {
	seen := map[string]bool{}
	var out []NamedPath
	add := func(path, source string) {
		path = filepath.Clean(expandHome(path))
		k := strings.ToLower(path)
		if path == "" || seen[k] {
			return
		}
		seen[k] = true
		out = append(out, NamedPath{Path: path, Source: source, Exists: dirExists(path)})
	}
	for _, lib := range libs {
		add(filepath.Join(lib, "steamapps", "workshop", "content", "331470"), "steam-library")
	}
	for _, g := range games {
		p := g.Path
		for i := 0; i < 6; i++ {
			parent := filepath.Dir(p)
			if parent == p {
				break
			}
			cand := filepath.Join(parent, "workshop", "content", "331470")
			if dirExists(cand) {
				add(cand, "near-game")
			}
			p = parent
		}
	}
	add(filepath.Join(homeDir(), ".local", "share", "Steam", "steamapps", "workshop", "content", "331470"), "default")
	return out
}

func discoverPaths() DiscoverResult {
	roots := steamRoots()
	libs := steamLibraries(roots)
	games := gameCandidates(libs)
	workshops := workshopCandidates(libs, games)
	res := DiscoverResult{Roots: roots, GameCandidates: games, WorkshopCandidates: workshops}
	if len(games) > 0 {
		res.Game = games[0].Path
	}
	if len(workshops) > 0 {
		res.Workshop = workshops[0].Path
	}
	if p := envPath("BL_GAME_DIR"); p != "" {
		res.Game = p
	}
	if p := envPath("BL_WORKSHOP_DIR"); p != "" {
		res.Workshop = p
	}
	return res
}

func validateGameDir(path string) bool { return looksLikeGame(expandHome(path)) }
func validateWorkshopDir(path string) bool {
	p := expandHome(strings.TrimSpace(path))
	return p != "" && dirExists(p)
}
