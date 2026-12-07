package main

import (
	"fmt"
	"os"
	"path/filepath"
	"regexp"
	"sort"
	"strings"
	"sync"
	"unicode/utf8"
)

type DocsArticle struct {
	Name     string   `json:"name"`
	Title    string   `json:"title"`
	Status   string   `json:"status"`
	Words    int      `json:"words"`
	Minutes  int      `json:"minutes"`
	Missing  bool     `json:"missing"`
	Group    []string `json:"group,omitempty"`
	Children []any    `json:"children,omitempty"`
	Type     string   `json:"type,omitempty"`
}

var (
	statusBanners = map[string][2]string{
		"stub":     {"Заготовка", "Статья ещё не написана — здесь только план."},
		"wip":      {"В работе", "Статья переписывается, содержание может измениться."},
		"outdated": {"Устарела", "Статья не соответствует текущим стандартам."},
		"old":      {"Старая", "Возможны неточности, но статья ещё полезна."},
	}
	statusRE  = regexp.MustCompile(`(?m)^:::(stub|wip|outdated|old)\s*$`)
	titleRE   = regexp.MustCompile(`(?m)^#\s+(.+?)\s*$`)
	wordRE    = regexp.MustCompile(`[\p{L}\p{N}_]+`)
	cleanLink = regexp.MustCompile(`\[([^\]]+)\]\([^)]+\)`)
	cleanFmt  = regexp.MustCompile("[`*_]")
)

var docsMu sync.Mutex
var docsCache struct {
	root string
	sig  string
	idx  map[string]any
	ok   bool
}

func bundledDocsDir() string { return filepath.Join(ideDir(), "es-doc-assets") }

func looksLikeDocsRoot(path string) bool {
	if !dirExists(path) {
		return false
	}
	if fileExists(filepath.Join(path, "docs", "tree.yaml")) {
		return true
	}
	if fileExists(filepath.Join(path, "tree.yaml")) && dirExists(filepath.Join(path, "docs")) {
		return true
	}
	return filepath.Base(path) == "docs" && dirExists(path)
}

func discoverDocsRoot(cfg Config) string {
	if p := strings.TrimSpace(cfg.DocsDir); p != "" {
		p = expandHome(p)
		if looksLikeDocsRoot(p) {
			if filepath.Base(p) == "docs" && !dirExists(filepath.Join(p, "docs")) {
				return filepath.Clean(filepath.Dir(p))
			}
			return filepath.Clean(p)
		}
	}
	if p := envPath("BL_DOCS_DIR"); p != "" && looksLikeDocsRoot(p) {
		if filepath.Base(p) == "docs" && !dirExists(filepath.Join(p, "docs")) {
			return filepath.Clean(filepath.Dir(p))
		}
		return filepath.Clean(p)
	}
	b := bundledDocsDir()
	if looksLikeDocsRoot(b) {
		return b
	}
	for _, p := range []string{
		filepath.Join(filepath.Dir(ideDir()), "es-doc-assets"),
		filepath.Join(homeDir(), "Projects", "es-doc-assets"),
		filepath.Join(homeDir(), "projects", "es-doc-assets"),
		filepath.Join(homeDir(), "es-doc-assets"),
		filepath.Join(ideDir(), "docs"),
	} {
		if looksLikeDocsRoot(p) {
			if filepath.Base(p) == "docs" && !dirExists(filepath.Join(p, "docs")) {
				return filepath.Clean(filepath.Dir(p))
			}
			return filepath.Clean(p)
		}
	}
	return ""
}

func docsDir(root string) string {
	if dirExists(filepath.Join(root, "docs")) {
		return filepath.Join(root, "docs")
	}
	return root
}

func docsSig(root string) string {
	d := docsDir(root)
	st, err := os.Stat(filepath.Join(d, "tree.yaml"))
	if err != nil {
		return root + "|0|0"
	}
	return fmt.Sprintf("%s|%d|%d", root, st.ModTime().UnixNano(), st.Size())
}

func readDocText(path string) string {
	b, err := os.ReadFile(path)
	if err != nil {
		return ""
	}
	if len(b) > 4000000 {
		b = b[:4000000]
	}
	return string(b)
}

func docsStatus(text string) string {
	m := statusRE.FindStringSubmatch(text)
	if len(m) == 2 {
		return m[1]
	}
	return ""
}

func docsTitle(text, fallback string) string {
	m := titleRE.FindStringSubmatch(text)
	if len(m) != 2 {
		return fallback
	}
	title := cleanFmt.ReplaceAllString(strings.TrimSpace(m[1]), "")
	title = strings.TrimSpace(title)
	if title == "" {
		return fallback
	}
	return title
}

func wordCount(text string) int { return len(wordRE.FindAllString(text, -1)) }

func articleMeta(d, name string) map[string]any {
	path := filepath.Join(d, name+".md")
	text := ""
	missing := true
	if b, err := os.ReadFile(path); err == nil {
		missing = false
		if len(b) > 4000000 {
			b = b[:4000000]
		}
		text = string(b)
	}
	words := wordCount(text)
	minutes := words / 170
	if minutes < 1 {
		minutes = 1
	}
	if words == 0 {
		minutes = 1
	}
	if words > 0 {
		minutes = int((float64(words) / 170.0) + 0.5)
		if minutes < 1 {
			minutes = 1
		}
	}
	return map[string]any{
		"name":    name,
		"title":   docsTitle(text, name),
		"status":  docsStatus(text),
		"words":   words,
		"minutes": minutes,
		"missing": missing,
	}
}

// --- tiny YAML parser for tree.yaml format used by es-doc-assets ---
type yamlNode any

func parseYAMLTree(text string) []any {
	lines := []string{}
	for _, raw := range strings.Split(strings.ReplaceAll(text, "\r\n", "\n"), "\n") {
		trimmed := strings.TrimSpace(raw)
		if trimmed == "" || strings.HasPrefix(trimmed, "#") {
			continue
		}
		if strings.HasPrefix(trimmed, "tree:") {
			continue
		}
		lines = append(lines, strings.TrimRight(raw, "\r"))
	}
	indent := 0
	for _, l := range lines {
		if strings.HasPrefix(strings.TrimSpace(l), "-") {
			indent = indentOf(l)
			break
		}
	}
	items, _ := parseYAMLItems(lines, 0, indent)
	return items
}

func indentOf(s string) int { return len(s) - len(strings.TrimLeft(s, " ")) }

func parseYAMLItems(lines []string, pos, indent int) ([]any, int) {
	out := []any{}
	for pos < len(lines) {
		line := lines[pos]
		cur := indentOf(line)
		trimmed := strings.TrimSpace(line)
		if trimmed == "" {
			pos++
			continue
		}
		if cur < indent {
			break
		}
		if !strings.HasPrefix(trimmed, "-") {
			// handle "children:" line
			if strings.HasPrefix(trimmed, "children:") && cur >= indent-2 {
				pos++
				// parse child items at deeper indent
				childIndent := indent + 2
				for k := pos; k < len(lines); k++ {
					t := strings.TrimSpace(lines[k])
					if t == "" {
						continue
					}
					if strings.HasPrefix(t, "-") {
						childIndent = indentOf(lines[k])
						break
					}
				}
				children, npos := parseYAMLItems(lines, pos, childIndent)
				out = append(out, children...)
				pos = npos
				continue
			}
			pos++
			continue
		}
		if cur > indent {
			// nested items belong to previous element's children; caller should have handled
			break
		}
		body := strings.TrimSpace(strings.TrimPrefix(trimmed, "-"))
		pos++
		if body == "---" {
			out = append(out, "---")
			continue
		}
		if strings.HasPrefix(body, "heading:") {
			title := trimYamlString(strings.TrimSpace(strings.TrimPrefix(body, "heading:")))
			node := map[string]any{"heading": title}
			// look for children:
			for pos < len(lines) {
				nxt := lines[pos]
				nind := indentOf(nxt)
				nb := strings.TrimSpace(nxt)
				if nb == "" {
					pos++
					continue
				}
				if nind <= cur {
					break
				}
				if strings.HasPrefix(nb, "children:") {
					pos++
					childIndent := nind + 2
					for k := pos; k < len(lines); k++ {
						t := strings.TrimSpace(lines[k])
						if t == "" {
							continue
						}
						if strings.HasPrefix(t, "-") {
							childIndent = indentOf(lines[k])
							break
						}
					}
					children, npos := parseYAMLItems(lines, pos, childIndent)
					node["children"] = children
					pos = npos
					continue
				}
				break
			}
			out = append(out, node)
			continue
		}
		if strings.HasPrefix(body, "doc:") {
			name := trimYamlString(strings.TrimSpace(strings.TrimPrefix(body, "doc:")))
			node := map[string]any{"doc": name}
			for pos < len(lines) {
				nxt := lines[pos]
				nind := indentOf(nxt)
				nb := strings.TrimSpace(nxt)
				if nb == "" {
					pos++
					continue
				}
				if nind <= cur {
					break
				}
				if strings.HasPrefix(nb, "children:") {
					pos++
					childIndent := nind + 2
					for k := pos; k < len(lines); k++ {
						t := strings.TrimSpace(lines[k])
						if t == "" {
							continue
						}
						if strings.HasPrefix(t, "-") {
							childIndent = indentOf(lines[k])
							break
						}
					}
					children, npos := parseYAMLItems(lines, pos, childIndent)
					node["children"] = children
					pos = npos
					continue
				}
				break
			}
			out = append(out, node)
			continue
		}
		out = append(out, trimYamlString(body))
	}
	return out, pos
}

func trimYamlString(s string) string {
	s = strings.TrimSpace(s)
	if len(s) >= 2 {
		if (s[0] == '"' && s[len(s)-1] == '"') || (s[0] == '\'' && s[len(s)-1] == '\'') {
			return s[1 : len(s)-1]
		}
	}
	return s
}

func normalizeDocs(items []any, d string, group []string, out *[]map[string]any, seen map[string]bool) []any {
	result := []any{}
	for _, item := range items {
		switch v := item.(type) {
		case string:
			if strings.TrimSpace(v) == "---" {
				result = append(result, map[string]any{"type": "sep"})
				continue
			}
			name := strings.TrimSpace(v)
			if name == "" || seen[name] {
				continue
			}
			meta := articleMeta(d, name)
			if meta["missing"].(bool) {
				continue
			}
			seen[name] = true
			node := map[string]any{"type": "article", "name": meta["name"], "title": meta["title"], "status": meta["status"], "words": meta["words"], "minutes": meta["minutes"], "missing": meta["missing"], "group": append([]string{}, group...)}
			*out = append(*out, node)
			result = append(result, node)
		case map[string]any:
			if h, ok := v["heading"]; ok {
				title := fmt.Sprint(h)
				childrenRaw, _ := v["children"].([]any)
				children := normalizeDocs(childrenRaw, d, append(append([]string{}, group...), title), out, seen)
				if len(children) > 0 {
					result = append(result, map[string]any{"type": "heading", "title": title, "children": children})
				}
				continue
			}
			if doc, ok := v["doc"]; ok {
				name := fmt.Sprint(doc)
				if name == "" {
					continue
				}
				meta := articleMeta(d, name)
				var node map[string]any
				if meta["missing"].(bool) {
					node = map[string]any{"type": "doc", "name": name, "title": name, "status": "", "words": 0, "minutes": 1, "group": append([]string{}, group...), "children": []any{}}
				} else {
					seen[name] = true
					node = map[string]any{"type": "doc", "name": meta["name"], "title": meta["title"], "status": meta["status"], "words": meta["words"], "minutes": meta["minutes"], "missing": meta["missing"], "group": append([]string{}, group...), "children": []any{}}
					*out = append(*out, node)
				}
				childrenRaw, _ := v["children"].([]any)
				node["children"] = normalizeDocs(childrenRaw, d, append(append([]string{}, group...), fmt.Sprint(node["title"])), out, seen)
				result = append(result, node)
			}
		}
	}
	return result
}

func countArticles(node map[string]any) int {
	n := 0
	children, _ := node["children"].([]any)
	for _, ch := range children {
		m, ok := ch.(map[string]any)
		if !ok {
			continue
		}
		t, _ := m["type"].(string)
		if t == "article" || t == "doc" {
			n++
		}
		if _, ok := m["children"]; ok {
			n += countArticles(m)
		}
	}
	return n
}

func buildDocsIndex(root string) map[string]any {
	d := docsDir(root)
	rawTree := parseYAMLTree(readDocText(filepath.Join(d, "tree.yaml")))
	out := []map[string]any{}
	seen := map[string]bool{}
	tree := normalizeDocs(rawTree, d, []string{}, &out, seen)

	extras := []map[string]any{}
	hidden := map[string]bool{"dev": true}
	entries, _ := os.ReadDir(d)
	sort.Slice(entries, func(i, j int) bool { return entries[i].Name() < entries[j].Name() })
	for _, e := range entries {
		if e.IsDir() || strings.ToLower(filepath.Ext(e.Name())) != ".md" {
			continue
		}
		name := strings.TrimSuffix(e.Name(), ".md")
		if seen[name] || strings.HasPrefix(name, ".") || hidden[name] {
			continue
		}
		meta := articleMeta(d, name)
		if meta["missing"].(bool) {
			continue
		}
		meta["group"] = []string{"Прочее"}
		extras = append(extras, meta)
		out = append(out, meta)
	}
	groups := []map[string]any{}
	for _, n := range tree {
		m, ok := n.(map[string]any)
		if !ok {
			continue
		}
		if m["type"] == "heading" {
			groups = append(groups, map[string]any{"title": m["title"], "count": countArticles(m)})
		}
	}
	words := 0
	for _, a := range out {
		if w, ok := a["words"].(int); ok {
			words += w
		}
	}
	return map[string]any{
		"ok":       true,
		"root":     root,
		"docs_dir": d,
		"tree":     tree,
		"articles": out,
		"extras":   extras,
		"groups":   groups,
		"counts":   map[string]any{"articles": len(out), "words": words},
	}
}

func docsIndex(cfg Config) map[string]any {
	root := discoverDocsRoot(cfg)
	if root == "" {
		return map[string]any{"ok": false, "root": "", "docs_dir": "", "tree": []any{}, "articles": []any{}, "extras": []any{}, "groups": []any{}, "counts": map[string]any{"articles": 0, "words": 0}}
	}
	sig := docsSig(root)
	docsMu.Lock()
	if docsCache.ok && docsCache.root == root && docsCache.sig == sig {
		idx := docsCache.idx
		docsMu.Unlock()
		return idx
	}
	docsMu.Unlock()
	idx := buildDocsIndex(root)
	docsMu.Lock()
	docsCache.root, docsCache.sig, docsCache.idx, docsCache.ok = root, sig, idx, true
	docsMu.Unlock()
	return idx
}

func flatNames(tree []any) []string {
	names := []string{}
	var walk func([]any)
	walk = func(nodes []any) {
		for _, n := range nodes {
			m, ok := n.(map[string]any)
			if !ok {
				continue
			}
			t, _ := m["type"].(string)
			name, _ := m["name"].(string)
			if (t == "article" || t == "doc") && name != "" {
				exists := false
				for _, x := range names {
					if x == name {
						exists = true
						break
					}
				}
				if !exists {
					names = append(names, name)
				}
			}
			if ch, ok := m["children"].([]any); ok {
				walk(ch)
			}
		}
	}
	walk(tree)
	return names
}

func docsArticle(name string, cfg Config) (map[string]any, error) {
	root := discoverDocsRoot(cfg)
	if root == "" {
		return nil, fmt.Errorf("документация не найдена")
	}
	name = regexp.MustCompile(`\.md$`).ReplaceAllString(strings.TrimSpace(name), "")
	if ok, _ := regexp.MatchString(`^[A-Za-z0-9_\-]+$`, name); !ok {
		return nil, fmt.Errorf("некорректное имя статьи")
	}
	d := docsDir(root)
	path := filepath.Join(d, name+".md")
	b, err := os.ReadFile(path)
	if err != nil {
		return nil, os.ErrNotExist
	}
	text := string(b)
	meta := articleMeta(d, name)
	idx := docsIndex(cfg)
	tree, _ := idx["tree"].([]any)
	names := flatNames(tree)
	found := false
	for _, n := range names {
		if n == name {
			found = true
			break
		}
	}
	if !found {
		names = append(names, name)
	}
	pos := -1
	for i, n := range names {
		if n == name {
			pos = i
			break
		}
	}
	var prevName, nextName string
	if pos > 0 {
		prevName = names[pos-1]
	}
	if pos >= 0 && pos+1 < len(names) {
		nextName = names[pos+1]
	}
	titles := map[string]string{}
	if arts, ok := idx["articles"].([]map[string]any); ok {
		for _, a := range arts {
			titles[fmt.Sprint(a["name"])] = fmt.Sprint(a["title"])
		}
	} else if arts2, ok := idx["articles"].([]any); ok {
		for _, a := range arts2 {
			if m, ok := a.(map[string]any); ok {
				titles[fmt.Sprint(m["name"])] = fmt.Sprint(m["title"])
			}
		}
	}
	nav := func(n string) any {
		if n == "" {
			return nil
		}
		t := titles[n]
		if t == "" {
			t = n
		}
		return map[string]any{"name": n, "title": t}
	}
	group := []string{"Прочее"}
	if arts2, ok := idx["articles"].([]any); ok {
		for _, a := range arts2 {
			if m, ok := a.(map[string]any); ok && fmt.Sprint(m["name"]) == name {
				if g, ok := m["group"].([]string); ok {
					group = g
				} else if g2, ok := m["group"].([]any); ok {
					group = group
					group = []string{}
					for _, x := range g2 {
						group = append(group, fmt.Sprint(x))
					}
				}
				break
			}
		}
	}
	status, _ := meta["status"].(string)
	banner := statusBanners[status]
	return map[string]any{
		"name":         name,
		"title":        meta["title"],
		"status":       status,
		"status_title": banner[0],
		"status_text":  banner[1],
		"words":        meta["words"],
		"minutes":      meta["minutes"],
		"group":        group,
		"path":         path,
		"markdown":     text,
		"prev":         nav(prevName),
		"next":         nav(nextName),
	}, nil
}

func cleanForSearch(text string) string {
	reCode := regexp.MustCompile("(?s)```.*?```")
	text = reCode.ReplaceAllString(text, " ")
	text = regexp.MustCompile(`!\[[^\]]*\]\([^)]*\)`).ReplaceAllString(text, " ")
	text = regexp.MustCompile(`\[([^\]]*)\]\([^)]*\)`).ReplaceAllString(text, "$1")
	text = regexp.MustCompile(`<[^>]+>`).ReplaceAllString(text, " ")
	text = regexp.MustCompile(`(?m)^:::[A-Za-z0-9_-]*\s*$`).ReplaceAllString(text, " ")
	text = regexp.MustCompile(`(?m)^---+$`).ReplaceAllString(text, " ")
	text = regexp.MustCompile(`(?m)^\d+\^\s+`).ReplaceAllString(text, " ")
	text = regexp.MustCompile("[`*_>#|]").ReplaceAllString(text, " ")
	return text
}

func docsSearch(query string, cfg Config, limit int) map[string]any {
	q := strings.TrimSpace(query)
	if utf8.RuneCountInString(q) < 2 {
		return map[string]any{"items": []any{}, "total": 0, "query": q}
	}
	root := discoverDocsRoot(cfg)
	if root == "" {
		return map[string]any{"items": []any{}, "total": 0, "query": q}
	}
	d := docsDir(root)
	idx := docsIndex(cfg)
	ql := strings.ToLower(q)
	rx := regexp.MustCompile(`(?i)` + regexp.QuoteMeta(q))
	items := []map[string]any{}
	arts, _ := idx["articles"].([]any)
	for _, a := range arts {
		meta, ok := a.(map[string]any)
		if !ok {
			continue
		}
		name := fmt.Sprint(meta["name"])
		b, err := os.ReadFile(filepath.Join(d, name+".md"))
		if err != nil {
			continue
		}
		raw := string(b)
		title := fmt.Sprint(meta["title"])
		clean := cleanForSearch(raw)
		titleHit := strings.Contains(strings.ToLower(title), ql)
		hits := len(rx.FindAllStringIndex(clean, -1))
		if hits == 0 && !titleHit {
			continue
		}
		snippet := ""
		line := 0
		loc := rx.FindStringIndex(clean)
		if loc != nil {
			before := clean[:loc[0]]
			line = strings.Count(before, "\n") + 1
			start := loc[0] - 90
			if start < 0 {
				start = 0
			}
			end := loc[1] + 110
			if end > len(clean) {
				end = len(clean)
			}
			snippet = strings.TrimSpace(regexp.MustCompile(`\s+`).ReplaceAllString(clean[start:end], " "))
		}
		score := hits
		if titleHit {
			score += 120
		}
		group := []string{}
		if g, ok := meta["group"].([]string); ok {
			group = g
		} else if g2, ok := meta["group"].([]any); ok {
			for _, x := range g2 {
				group = append(group, fmt.Sprint(x))
			}
		}
		items = append(items, map[string]any{"name": name, "title": title, "group": group, "status": meta["status"], "line": line, "snippet": snippet, "score": score})
	}
	sort.Slice(items, func(i, j int) bool {
		si, _ := items[i]["score"].(int)
		sj, _ := items[j]["score"].(int)
		if si != sj {
			return si > sj
		}
		return strings.ToLower(fmt.Sprint(items[i]["title"])) < strings.ToLower(fmt.Sprint(items[j]["title"]))
	})
	total := len(items)
	if limit > 0 && len(items) > limit {
		items = items[:limit]
	}
	out := make([]any, 0, len(items))
	for _, it := range items {
		out = append(out, it)
	}
	return map[string]any{"items": out, "total": total, "query": q}
}

func docsAssetPath(rel string, cfg Config, kind string) (string, error) {
	root := discoverDocsRoot(cfg)
	if root == "" {
		return "", os.ErrNotExist
	}
	rel = strings.TrimPrefix(strings.ReplaceAll(strings.TrimSpace(rel), "\\", "/"), "/")
	if rel == "" {
		return "", os.ErrNotExist
	}
	clean := rel
	var base string
	if kind == "download" {
		base = filepath.Join(root, "materials", "articles")
		clean = regexp.MustCompile(`^(docs/)?download/`).ReplaceAllString(clean, "")
	} else {
		base = docsDir(root)
		clean = strings.TrimPrefix(clean, "docs/")
	}
	p := filepath.Clean(filepath.Join(base, filepath.FromSlash(clean)))
	baseClean := filepath.Clean(base)
	if p != baseClean && !strings.HasPrefix(p, baseClean+string(os.PathSeparator)) {
		return "", fmt.Errorf("путь вне документации")
	}
	if fileExists(p) {
		return p, nil
	}
	alt := filepath.Clean(filepath.Join(docsDir(root), "img", filepath.Base(clean)))
	if fileExists(alt) {
		return alt, nil
	}
	return "", os.ErrNotExist
}
