package main

import (
	"fmt"
	"os"
	"path/filepath"
	"regexp"
	"sort"
	"strings"
)

type LintIssue struct {
	Kind     string `json:"kind"`
	Severity string `json:"severity"`
	File     string `json:"file"`
	Line     int    `json:"line"`
	Message  string `json:"message"`
}

var (
	reLabel       = regexp.MustCompile(`^(\s*)label\s+([A-Za-z_]\w*)\s*(?:\([^)]*\))?\s*:`)
	reImage       = regexp.MustCompile(`^(\s*)image\s+([^=]+?)\s*=\s*(.+)$`)
	reDefine      = regexp.MustCompile(`^(\s*)define\s+([A-Za-z_]\w*)\s*=\s*Character\s*\(`)
	reDefault     = regexp.MustCompile(`^(\s*)default\s+([A-Za-z_]\w*)\s*=`)
	reAssign      = regexp.MustCompile(`^(\s*)\$?\s*([A-Za-z_]\w*)\s*=`)
	reJump        = regexp.MustCompile(`^(\s*)(?:jump|call(?:\s+screen|\s+expression)?)\s+([A-Za-z_]\w*)\b`)
	reJumpSimple  = regexp.MustCompile(`^(\s*)(jump|call)\s+([A-Za-z_]\w*)\s*$`)
	reSceneShow   = regexp.MustCompile(`^(\s*)(scene|show)\s+([^#]+?)(?:\s+\b(?:at|with|as|zorder|behind|onlayer)\b.*)?$`)
	reHide        = regexp.MustCompile(`^(\s*)hide\s+([A-Za-z0-9_ ]+?)(?:\s+\b(?:with|onlayer)\b.*)?$`)
	rePlayMusic   = regexp.MustCompile(`\bplay\s+music\b.*music_list\s*\[\s*["']([^"']+)["']\s*\]`)
	rePlaySfx     = regexp.MustCompile(`\bplay\s+(?:sound|ambience)\b.*?(?:sfx|ambience)_([A-Za-z0-9_]+)|\bplay\s+(?:sound|ambience)\b.*["']([^"']+)["']`)
	reString      = regexp.MustCompile(`"([^"\\]*(?:\\.[^"\\]*)*)"|'([^'\\]*(?:\\.[^'\\]*)*)'`)
	reSpeaker     = regexp.MustCompile(`^(\s*)([A-Za-z_]\w*)\s+"`)
	reCondition   = regexp.MustCompile(`\bif\b\s+(.+?):`)
	builtinVars   = map[string]bool{"True": true, "False": true, "None": true}
	builtinImages = map[string]bool{"black": true, "white": true, "bg": true, "cg": true, "text": true}
)

func projectMeta(projectPath string, assets *Assets) map[string]any {
	labels := []string{}
	labelSet := map[string]bool{}
	images := []string{}
	imageSet := map[string]bool{}
	vars := []string{}
	varSet := map[string]bool{}
	speakers := []string{}
	speakerSet := map[string]bool{}
	aliases := map[string]string{}

	for _, p := range rpyFiles(filepath.Join(projectPath, "game")) {
		b, err := os.ReadFile(p)
		if err != nil {
			continue
		}
		for _, raw := range strings.Split(string(b), "\n") {
			line := strings.TrimRight(raw, "\r")
			if m := reLabel.FindStringSubmatch(line); len(m) == 3 {
				name := m[2]
				if !labelSet[name] {
					labelSet[name] = true
					labels = append(labels, name)
				}
			}
			if m := reImage.FindStringSubmatch(line); len(m) == 4 {
				name := strings.TrimSpace(m[2])
				value := strings.TrimSpace(m[3])
				if name != "" && !imageSet[name] {
					imageSet[name] = true
					images = append(images, name)
				}
				// alias path: image foo = "images/bg/foo.jpg"
				if s := extractQuoted(value); s != "" {
					aliases[name] = s
				}
			}
			if m := reDefine.FindStringSubmatch(line); len(m) == 3 {
				name := m[2]
				if !speakerSet[name] {
					speakerSet[name] = true
					speakers = append(speakers, name)
				}
			}
			if m := reDefault.FindStringSubmatch(line); len(m) == 3 {
				name := m[2]
				if !varSet[name] {
					varSet[name] = true
					vars = append(vars, name)
				}
			}
		}
	}
	sort.Strings(labels)
	sort.Strings(images)
	sort.Strings(vars)
	sort.Strings(speakers)
	return map[string]any{
		"labels":   labels,
		"images":   images,
		"vars":     vars,
		"speakers": speakers,
		"aliases":  aliases,
		"music":    assetKeys(assets, "music"),
		"sfx":      assetKeys(assets, "sfx"),
		"ambience": assetKeys(assets, "ambience"),
	}
}

func assetKeys(assets *Assets, kind string) []string {
	if assets == nil {
		return []string{}
	}
	out := []string{}
	switch kind {
	case "music":
		for k := range assets.MusicKeys {
			out = append(out, k)
		}
	case "sfx":
		for k := range assets.SFXNames {
			out = append(out, k)
		}
	case "ambience":
		for k := range assets.AmbNames {
			out = append(out, k)
		}
	}
	sort.Strings(out)
	return out
}

func extractQuoted(s string) string {
	m := reString.FindStringSubmatch(s)
	if len(m) == 0 {
		return ""
	}
	if m[1] != "" {
		return m[1]
	}
	return m[2]
}

func lintProject(projectPath string, assets *Assets) map[string]any {
	issues := []LintIssue{}
	labels := map[string]LintIssue{} // name->def (for dup)
	labelNames := map[string]bool{}
	references := map[string]bool{} // labels referenced by jump/call
	definedImages := map[string]bool{}
	files := rpyFiles(filepath.Join(projectPath, "game"))
	stats := map[string]int{"files": len(files), "errors": 0, "warnings": 0}

	// pass 1: collect labels/images/defines
	fileLines := map[string][]string{}
	for _, p := range files {
		b, err := os.ReadFile(p)
		if err != nil {
			continue
		}
		rel, _ := filepath.Rel(projectPath, p)
		rel = filepath.ToSlash(rel)
		lines := strings.Split(strings.ReplaceAll(string(b), "\r\n", "\n"), "\n")
		fileLines[rel] = lines
		for i, line := range lines {
			if m := reLabel.FindStringSubmatch(line); len(m) == 3 {
				name := m[2]
				if _, exists := labelNames[name]; exists {
					issues = append(issues, LintIssue{Kind: "duplicate-label", Severity: "error", File: rel, Line: i + 1, Message: "метка «" + name + "» объявлена повторно"})
				} else {
					labelNames[name] = true
					labels[name] = LintIssue{File: rel, Line: i + 1}
				}
			}
			if m := reImage.FindStringSubmatch(line); len(m) == 4 {
				definedImages[strings.TrimSpace(m[2])] = true
			}
		}
	}

	// pass 2: checks
	for _, rel := range sortedMapKeys(fileLines) {
		lines := fileLines[rel]
		for i, raw := range lines {
			line := strings.TrimRight(raw, "\r")
			trimmed := strings.TrimSpace(line)
			if trimmed == "" || strings.HasPrefix(trimmed, "#") {
				continue
			}
			indent := len(line) - len(strings.TrimLeft(line, " "))
			if strings.HasPrefix(line, "\t") {
				issues = append(issues, LintIssue{Kind: "indent", Severity: "warning", File: rel, Line: i + 1, Message: "используется табуляция, в Ren'Py лучше 4 пробела"})
			} else if indent%4 != 0 && indent%2 != 0 && indent > 0 {
				issues = append(issues, LintIssue{Kind: "indent", Severity: "warning", File: rel, Line: i + 1, Message: fmt.Sprintf("необычный отступ: %d пробела", indent)})
			}

			// unclosed quotes (simple heuristic)
			if hasUnclosedQuote(line) {
				issues = append(issues, LintIssue{Kind: "quotes", Severity: "error", File: rel, Line: i + 1, Message: "незакрытая кавычка"})
			}

			if m := reJumpSimple.FindStringSubmatch(line); len(m) == 4 {
				target := m[3]
				references[target] = true
				if !labelNames[target] {
					kind := "missing-label"
					sev := "error"
					msg := fmt.Sprintf("переход на несуществующую метку «%s»", target)
					if m[2] == "call" {
						msg = fmt.Sprintf("вызов несуществующей метки «%s»", target)
					}
					issues = append(issues, LintIssue{Kind: kind, Severity: sev, File: rel, Line: i + 1, Message: msg})
				}
			}

			if m := reSceneShow.FindStringSubmatch(line); len(m) == 4 {
				cmd := m[2]
				name := strings.TrimSpace(m[3])
				name = strings.Trim(name, "\"'")
				// rebuild name without keywords handled by regex; name is first token sequence
				full := strings.TrimSpace(m[3])
				full = strings.Trim(full, "\"'")
				// take image token(s) before 'at/with/as/onlayer/behind/zorder/expression'
				toks := strings.Fields(full)
				imgParts := []string{}
				stop := map[string]bool{"at": true, "with": true, "as": true, "onlayer": true, "behind": true, "zorder": true, "expression": true}
				for _, t := range toks {
					if stop[t] {
						break
					}
					imgParts = append(imgParts, t)
				}
				img := strings.Join(imgParts, " ")
				if img != "" && !isKnownImage(img, definedImages, assets, projectPath) {
					issues = append(issues, LintIssue{Kind: "unknown-image", Severity: "warning", File: rel, Line: i + 1, Message: fmt.Sprintf("%s использует неизвестное изображение «%s»", cmd, img)})
				}
				_ = cmd
			}

			if m := rePlayMusic.FindStringSubmatch(line); len(m) == 2 {
				key := m[1]
				if assets != nil && len(assets.MusicKeys) > 0 && !assets.MusicKeys[key] {
					issues = append(issues, LintIssue{Kind: "unknown-music", Severity: "warning", File: rel, Line: i + 1, Message: fmt.Sprintf("неизвестный трек music_list[\"%s\"]", key)})
				}
			}
		}
	}

	// unused labels
	entries := map[string]bool{"start": true, "splashscreen": true, "after_load": true, "before_main_menu": true, "main_menu": true, "game_menu": true, filepath.Base(projectPath): true}
	for _, rel := range sortedMapKeys(fileLines) {
		text := strings.Join(fileLines[rel], "\n")
		for _, m := range regexp.MustCompile(`mods\[\s*["']([^"']+)["']\s*\]\s*=`).FindAllStringSubmatch(text, -1) {
			entries[m[1]] = true
		}
		for _, m := range regexp.MustCompile(`\b(?:Jump|Call)\s*\(\s*["']([A-Za-z_]\w*)["']`).FindAllStringSubmatch(text, -1) {
			references[m[1]] = true
		}
	}
	first := ""
	for _, rel := range sortedMapKeys(fileLines) {
		for _, line := range fileLines[rel] {
			if m := reLabel.FindStringSubmatch(line); len(m) == 3 {
				first = m[2]
				break
			}
		}
		if first != "" {
			break
		}
	}
	if first != "" {
		entries[first] = true
	}
	for name, def := range labels {
		if entries[name] || references[name] {
			continue
		}
		issues = append(issues, LintIssue{Kind: "unused-label", Severity: "warning", File: def.File, Line: def.Line, Message: fmt.Sprintf("метка «%s» нигде не вызывается (jump/call)", name)})
	}

	sort.Slice(issues, func(i, j int) bool {
		if issues[i].File != issues[j].File {
			return issues[i].File < issues[j].File
		}
		if issues[i].Line != issues[j].Line {
			return issues[i].Line < issues[j].Line
		}
		return issues[i].Kind < issues[j].Kind
	})
	for _, is := range issues {
		if is.Severity == "error" {
			stats["errors"]++
		} else {
			stats["warnings"]++
		}
	}
	ok := stats["errors"] == 0
	return map[string]any{"ok": ok, "issues": issues, "stats": stats}
}

func hasUnclosedQuote(line string) bool {
	// ignore comments
	inSingle, inDouble := false, false
	escaped := false
	for i := 0; i < len(line); i++ {
		c := line[i]
		if escaped {
			escaped = false
			continue
		}
		if c == '\\' {
			escaped = true
			continue
		}
		if c == '#' && !inSingle && !inDouble {
			break
		}
		if c == '"' && !inSingle {
			inDouble = !inDouble
		} else if c == '\'' && !inDouble {
			inSingle = !inSingle
		}
		_ = i
	}
	return inSingle || inDouble
}

func isKnownImage(name string, defined map[string]bool, assets *Assets, projectPath string) bool {
	if name == "" {
		return true
	}
	base := strings.Fields(name)
	if len(base) == 0 {
		return true
	}
	first := base[0]
	if first == "black" || first == "white" || first == "text" {
		return true
	}
	if defined[name] || defined[first] {
		return true
	}
	for k := range defined {
		if name == k || strings.HasPrefix(name, k+" ") {
			return true
		}
	}
	if strings.Contains(first, "/") {
		p := filepath.Join(projectPath, "game", first)
		if fileExists(p) {
			return true
		}
	}
	if assets != nil {
		// scene/show bg <name>
		if first == "bg" {
			if len(base) == 1 {
				return true
			}
			rest := strings.Join(base[1:], " ")
			if assets.BGNames[rest] || assets.BGNames[base[1]] || defined["bg "+rest] || defined["bg "+base[1]] {
				return true
			}
			// if we have no asset index loaded, don't false-positive
			if len(assets.BGNames) == 0 {
				return true
			}
			return false
		}
		if first == "cg" {
			if len(base) == 1 {
				return true
			}
			rest := strings.Join(base[1:], " ")
			if assets.CGNames[rest] || assets.CGNames[base[1]] || defined["cg "+rest] || defined["cg "+base[1]] {
				return true
			}
			if len(assets.CGNames) == 0 {
				return true
			}
			return false
		}
		if assets.BGNames[first] || assets.CGNames[first] {
			return true
		}
		if _, ok := assets.Sprites[first]; ok {
			return true
		}
		if assets.SpriteNames[name] {
			return true
		}
	}
	if strings.HasPrefix(name, "expression ") || strings.Contains(name, "[") {
		return true
	}
	// If we have no game assets loaded, avoid noisy false positives.
	if assets == nil || (len(assets.BGNames) == 0 && len(assets.CGNames) == 0 && len(assets.Sprites) == 0) {
		return true
	}
	return false
}
