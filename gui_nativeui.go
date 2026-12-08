//go:build nativeui

package main

import (
	"fmt"
	"io"
	"image/color"
	"os"
	"os/exec"
	"path/filepath"
	"runtime"
	"sort"
	"strings"
	"time"

	"fyne.io/fyne/v2"
	"fyne.io/fyne/v2/app"
	"fyne.io/fyne/v2/canvas"
	"fyne.io/fyne/v2/container"
	"fyne.io/fyne/v2/dialog"
	"fyne.io/fyne/v2/driver/desktop"
	"fyne.io/fyne/v2/storage"
	"fyne.io/fyne/v2/theme"
	"fyne.io/fyne/v2/widget"
)

type guiState struct {
	app    *App
	fyne   fyne.App
	win    fyne.Window
	status *widget.Label
	cursorLabel *widget.Label

	projectName string
	projectPath string
	projectInfo ProjectInfo

	treeData    map[string][]string
	treeLabels  map[string]string
	treeIsDir   map[string]bool
	tree        *widget.Tree
	selectedPath string

	openTabs    []openFileTab
	activeTab   int
	openPath    string
	editor      *widget.Entry
	fileLabel   *widget.Label
	tabsBar     *fyne.Container
	previewRT   *widget.RichText
	previewBox  *fyne.Container
	showPreview bool

	dirty       bool
	ignoreEdit  bool

	lintList    *widget.List
	lintIssues  []LintIssue
	lintStatus  *widget.Label

	searchEntry *widget.Entry
	searchList  *widget.List
	searchHits  []SearchHit

	historyList *widget.List
	history     []FileVersion

	assetsInfo   *widget.Label
	assetKind    *widget.Select
	assetFilter  *widget.Entry
	assetList    *widget.List
	assetItems   []assetItem
	allAssets    *Assets
	assetPreview *widget.Label
	assetImage   *canvas.Image

	docsList      *widget.List
	docView       *widget.RichText
	docSearch     *widget.Entry
	docItems     []map[string]any
	docFiltered  []map[string]any
	docBodyQuery  *widget.Entry

	projectSelect *widget.Select
	currentAsset  *assetItem
	suppressTreeSelect bool
	bottomTabs *container.AppTabs
}

type openFileTab struct {
	Path    string
	Content string
	Dirty   bool
}

type SearchHit struct {
	File    string
	Line    int
	Snippet string
}

type assetItem struct {
	Name string
	Path string
	Kind string
}

func runNativeGUI(a *App) {
	cfg := a.getConfig()
	fmt.Println("BL Mod IDE native GUI")
	fmt.Println("  config:", configPath())
	fmt.Println("  projects_root:", cfg.ProjectsRoot)
	fmt.Println("  game_dir:", cfg.GameDir)

	fa := app.New()
	fa.Settings().SetTheme(&zedLikeTheme{})
	w := fa.NewWindow("BL Mod IDE (Native)")
	w.Resize(fyne.NewSize(1400, 900))

	g := &guiState{app: a, fyne: fa, win: w, status: widget.NewLabel("Готово"), activeTab: -1}

	g.buildUI()
	g.refreshProjects()
	// Assets are loaded on demand (button in Assets tab) to keep startup responsive/stable.
	g.assetsInfo.SetText("Ассеты не загружены (нажмите «Загрузить/обновить»)")
	w.ShowAndRun()
}

type zedLikeTheme struct{}

func (z *zedLikeTheme) Color(name fyne.ThemeColorName, variant fyne.ThemeVariant) color.Color {
	switch name {
	case theme.ColorNameBackground:
		return color.NRGBA{R: 30, G: 32, B: 35, A: 255}
	case theme.ColorNameButton:
		return color.NRGBA{R: 42, G: 45, B: 50, A: 255}
	case theme.ColorNameDisabledButton:
		return color.NRGBA{R: 38, G: 40, B: 44, A: 255}
	case theme.ColorNameDisabled:
		return color.NRGBA{R: 120, G: 126, B: 134, A: 255}
	case theme.ColorNameForeground:
		return color.NRGBA{R: 212, G: 215, B: 220, A: 255}
	case theme.ColorNameHover:
		return color.NRGBA{R: 52, G: 58, B: 66, A: 255}
	case theme.ColorNameInputBackground:
		return color.NRGBA{R: 37, G: 40, B: 45, A: 255}
	case theme.ColorNameMenuBackground:
		return color.NRGBA{R: 37, G: 40, B: 45, A: 255}
	case theme.ColorNameOverlayBackground:
		return color.NRGBA{R: 37, G: 40, B: 45, A: 255}
	case theme.ColorNamePlaceHolder:
		return color.NRGBA{R: 120, G: 126, B: 134, A: 255}
	case theme.ColorNamePrimary:
		return color.NRGBA{R: 122, G: 162, B: 200, A: 255}
	case theme.ColorNameFocus:
		return color.NRGBA{R: 122, G: 162, B: 200, A: 120}
	case theme.ColorNameScrollBar:
		return color.NRGBA{R: 90, G: 96, B: 104, A: 255}
	case theme.ColorNameSeparator:
		return color.NRGBA{R: 54, G: 58, B: 64, A: 255}
	case theme.ColorNameShadow:
		return color.NRGBA{A: 60}
	case theme.ColorNameSuccess:
		return color.NRGBA{R: 138, G: 196, B: 154, A: 255}
	case theme.ColorNameWarning:
		return color.NRGBA{R: 216, G: 192, B: 122, A: 255}
	case theme.ColorNameError:
		return color.NRGBA{R: 224, G: 108, B: 117, A: 255}
	}
	return theme.DefaultTheme().Color(name, theme.VariantDark)
}
func (z *zedLikeTheme) Font(style fyne.TextStyle) fyne.Resource {
	return theme.DefaultTheme().Font(style)
}
func (z *zedLikeTheme) Icon(name fyne.ThemeIconName) fyne.Resource {
	return theme.DefaultTheme().Icon(name)
}
func (z *zedLikeTheme) Size(name fyne.ThemeSizeName) float32 {
	switch name {
	case theme.SizeNameText:
		return 13
	case theme.SizeNameInlineIcon:
		return 16
	case theme.SizeNamePadding:
		return 3
	case theme.SizeNameInnerPadding:
		return 6
	case theme.SizeNameScrollBar:
		return 10
	}
	return theme.DefaultTheme().Size(name)
}


func (g *guiState) reloadCurrentFile() {
	if g.projectPath == "" || g.openPath == "" { return }
	if g.dirty {
		dialog.NewConfirm("Перечитать файл", "Есть несохранённые изменения. Перечитать файл с диска?", func(ok bool){
			if !ok { return }
			g.doReloadCurrentFile()
		}, g.win).Show()
		return
	}
	g.doReloadCurrentFile()
}

func (g *guiState) doReloadCurrentFile() {
	rel := g.openPath
	res, err := readProjectFile(g.projectPath, rel)
	if err != nil { dialog.ShowError(err, g.win); return }
	content, _ := res["content"].(string)
	g.ignoreEdit = true
	g.editor.SetText(content)
	g.ignoreEdit = false
	g.dirty = false
	if g.activeTab >= 0 && g.activeTab < len(g.openTabs) {
		g.openTabs[g.activeTab].Content = content
		g.openTabs[g.activeTab].Dirty = false
	}
	g.updateFileLabel()
	g.refreshTabsBar()
	g.refreshPreview()
	g.setStatus("Перечитано: " + rel)
}

func (g *guiState) installCurrentProject() {
	if g.projectPath == "" { dialog.ShowError(fmt.Errorf("сначала откройте проект"), g.win); return }
	cfg := g.app.getConfig()
	res := installProject(g.projectPath, cfg.WorkshopDir, "")
	code, _ := res["code"].(int)
	out := fmt.Sprint(res["out"])
	if code != 0 {
		dialog.ShowError(fmt.Errorf(out), g.win)
		g.setStatus("Ошибка установки")
		return
	}
	dialog.ShowInformation("Установка", out, g.win)
	g.setStatus("Проект установлен")
}
func (g *guiState) setStatus(s string) {
	if g.status != nil {
		g.status.SetText(s)
	}
}

func (g *guiState) updateCursorLabel() {
	if g.cursorLabel == nil || g.editor == nil { return }
	// approximate cursor position from row/col
	row := g.editor.CursorRow + 1
	col := g.editor.CursorColumn + 1
	g.cursorLabel.SetText(fmt.Sprintf("Стр. %d, кол. %d", row, col))
}

func (g *guiState) togglePreview() {
	if g.openPath == "" { g.setStatus("Нет открытого файла для превью"); return }
	g.showPreview = !g.showPreview
	g.refreshPreview()
	if g.showPreview { g.setStatus("Превью включено") } else { g.setStatus("Превью выключено") }
}

func (g *guiState) refreshPreview() {
	if g.previewBox == nil || g.previewRT == nil { return }
	if !g.showPreview {
		g.previewBox.Hide()
		g.editor.Show()
		return
	}
	ext := strings.ToLower(filepath.Ext(g.openPath))
	text := g.editor.Text
	switch ext {
	case ".md":
		g.previewRT.ParseMarkdown(text)
	case ".rpy":
		g.previewRT.Segments = buildRPYPreviewSegments(text)
		g.previewRT.Refresh()
	case ".txt", ".json", ".cfg", ".ini", ".yaml", ".yml":
		safe := strings.ReplaceAll(text, "```", "'''")
		g.previewRT.ParseMarkdown("```text\n" + safe + "\n```")
	default:
		g.previewRT.ParseMarkdown("Превью для этого типа файла не поддерживается.")
	}
	g.editor.Hide()
	g.previewBox.Show()
	g.previewBox.Refresh()
}

func buildRPYPreviewSegments(src string) []widget.RichTextSegment {
	// Lightweight Ren'Py-ish syntax highlighting for preview mode.
	keywords := map[string]bool{
		"label": true, "scene": true, "show": true, "hide": true, "with": true, "play": true, "stop": true,
		"menu": true, "if": true, "elif": true, "else": true, "return": true, "jump": true, "call": true,
		"define": true, "default": true, "init": true, "python": true, "image": true, "transform": true,
		"screen": true, "use": true, "style": true, "pause": true, "nvl": true, "window": true, "voice": true,
		"music": true, "sound": true, "ambience": true, "at": true, "as": true, "zorder": true, "behind": true,
	}
	styles := map[string]widget.RichTextStyle{
		"plain":   {TextStyle: fyne.TextStyle{Monospace: true}},
		"comment": {TextStyle: fyne.TextStyle{Monospace: true, Italic: true}, ColorName: theme.ColorNameDisabled},
		"string":  {TextStyle: fyne.TextStyle{Monospace: true}, ColorName: theme.ColorNameSuccess},
		"keyword": {TextStyle: fyne.TextStyle{Monospace: true, Bold: true}, ColorName: theme.ColorNamePrimary},
		"label":   {TextStyle: fyne.TextStyle{Monospace: true, Bold: true}, ColorName: theme.ColorNameWarning},
		"number":  {TextStyle: fyne.TextStyle{Monospace: true}, ColorName: theme.ColorNameWarning},
		"call":    {TextStyle: fyne.TextStyle{Monospace: true}, ColorName: theme.ColorNamePrimary},
	}
	var segs []widget.RichTextSegment
	add := func(kind, text string) {
		if text == "" { return }
		st := styles[kind]
		segs = append(segs, &widget.TextSegment{Text: text, Style: st})
	}
	flushPlain := func(s string) {
		if s == "" { return }
		// split by simple tokens to color keywords/numbers/labels
		runes := []rune(s)
		for i := 0; i < len(runes); {
			r := runes[i]
			// word
			if isIdentStart(r) {
				j := i+1
				for j < len(runes) && isIdentPart(runes[j]) { j++ }
				word := string(runes[i:j])
				if keywords[word] {
					kind := "keyword"
					if word == "label" || word == "define" || word == "default" || word == "image" || word == "screen" || word == "transform" { kind = "label" }
					add(kind, word)
				} else {
					add("plain", word)
				}
				i = j
				continue
			}
			// number
			if r >= '0' && r <= '9' {
				j := i+1
				for j < len(runes) && ((runes[j] >= '0' && runes[j] <= '9') || runes[j]=='.') { j++ }
				add("number", string(runes[i:j]))
				i = j
				continue
			}
			// $ python line marker / special
			if r == '$' {
				add("call", "$")
				i++
				continue
			}
			add("plain", string(r))
			i++
		}
	}

	lines := strings.SplitAfter(src, "\n")
	if len(lines) == 0 { lines = []string{src} }
	for _, line := range lines {
		// keep line endings as-is
		// comment
		commentIdx := -1
		inStr := rune(0)
		esc := false
		for i, r := range line {
			if inStr != 0 {
				if esc { esc = false; continue }
				if r == '\\' { esc = true; continue }
				if r == inStr { inStr = 0 }
				continue
			}
			if r == '"' || r == '\'' {
				inStr = r
				continue
			}
			if r == '#' {
				commentIdx = i
				break
			}
		}
		code := line
		comment := ""
		if commentIdx >= 0 {
			code = line[:commentIdx]
			comment = line[commentIdx:]
		}
		// strings inside code
		runes := []rune(code)
		for i := 0; i < len(runes); {
			r := runes[i]
			if r == '"' || r == '\'' {
				q := r
				j := i+1
				esc2 := false
				for j < len(runes) {
					rr := runes[j]
					if esc2 { esc2 = false; j++; continue }
					if rr == '\\' { esc2 = true; j++; continue }
					j++
					if rr == q { break }
				}
				add("string", string(runes[i:j]))
				i = j
				continue
			}
			// accumulate plain chunk until next string
			j := i
			for j < len(runes) && runes[j] != '"' && runes[j] != '\'' { j++ }
			flushPlain(string(runes[i:j]))
			i = j
		}
		if comment != "" { add("comment", comment) }
	}
	if len(segs) == 0 { add("plain", "") }
	return segs
}

func isIdentStart(r rune) bool { return r == '_' || (r >= 'a' && r <= 'z') || (r >= 'A' && r <= 'Z') || r > 127 }
func isIdentPart(r rune) bool { return isIdentStart(r) || (r >= '0' && r <= '9') }

func (g *guiState) buildUI() {
	g.fileLabel = widget.NewLabel("Файл не выбран")
	g.cursorLabel = widget.NewLabel("Стр. 1, кол. 1")
	g.editor = widget.NewMultiLineEntry()
	g.editor.TextStyle = fyne.TextStyle{Monospace: true}
	g.editor.Wrapping = fyne.TextWrapOff
	g.editor.SetPlaceHolder("Откройте .rpy файл из дерева проекта...")
	g.editor.OnChanged = func(string) {
		if g.ignoreEdit { return }
		g.updateCursorLabel()
		if g.openPath != "" {
			g.dirty = true
			g.syncActiveTabContent()
			g.fileLabel.SetText(g.openPath + "  •  изменён")
			g.refreshTabsBar()
			g.refreshPreview()
		}
	}
	g.editor.OnCursorChanged = func() { g.updateCursorLabel() }

	g.projectSelect = widget.NewSelect([]string{}, func(name string) {
		if name == "" || name == g.projectName {
			return
		}
		g.loadProject(name)
	})
	g.projectSelect.PlaceHolder = "Выберите проект"

	newProjectBtn := widget.NewButtonWithIcon("Новый проект", theme.ContentAddIcon(), g.showNewProjectDialog)
	refreshBtn := widget.NewButtonWithIcon("Обновить", theme.ViewRefreshIcon(), func() { g.refreshProjects(); g.reloadProject() })
	settingsBtn := widget.NewButtonWithIcon("Настройки", theme.SettingsIcon(), g.showSettings)
	saveBtn := widget.NewButtonWithIcon("Сохранить", theme.DocumentSaveIcon(), func() { g.saveFile(false) })
	lintBtn := widget.NewButtonWithIcon("Линт", theme.ConfirmIcon(), g.runLint)
	openFolderBtn := widget.NewButtonWithIcon("Папка", theme.FolderOpenIcon(), g.openProjectFolder)
	newFileBtn := widget.NewButtonWithIcon("Новый файл", theme.DocumentCreateIcon(), g.showNewFileDialog)
	newFolderBtn := widget.NewButtonWithIcon("Папка+", theme.FolderNewIcon(), g.showNewFolderDialog)
	deleteBtn := widget.NewButtonWithIcon("Удалить", theme.DeleteIcon(), g.deleteSelectedPath)
	previewBtn := widget.NewButtonWithIcon("Превью", theme.VisibilityIcon(), g.togglePreview)
	reloadBtn := widget.NewButtonWithIcon("Перечитать", theme.ViewRefreshIcon(), g.reloadCurrentFile)
	installBtn := widget.NewButtonWithIcon("Установить", theme.DownloadIcon(), g.installCurrentProject)

	top := container.NewVBox(
		container.NewBorder(nil, nil,
			container.NewHBox(widget.NewLabelWithStyle("BL Mod IDE", fyne.TextAlignLeading, fyne.TextStyle{Bold: true}), widget.NewLabel("нативный UI")),
			container.NewHBox(saveBtn, reloadBtn, newFileBtn, newFolderBtn, deleteBtn, lintBtn, previewBtn, installBtn, openFolderBtn, settingsBtn),
			container.NewHBox(g.projectSelect, newProjectBtn, refreshBtn),
		),
		widget.NewSeparator(),
	)

	// Tree
	g.treeLabels = map[string]string{}
	g.treeIsDir = map[string]bool{}
	g.treeData = map[string][]string{}
	g.tree = widget.NewTree(
		func(uid widget.TreeNodeID) []widget.TreeNodeID { return g.treeData[uid] },
		func(uid widget.TreeNodeID) bool { return g.treeIsDir[uid] },
		func(branch bool) fyne.CanvasObject {
			icon := widget.NewIcon(theme.DocumentIcon())
			lbl := widget.NewLabel("item")
			return container.NewHBox(icon, lbl)
		},
		func(uid widget.TreeNodeID, branch bool, obj fyne.CanvasObject) {
			box := obj.(*fyne.Container)
			icon := box.Objects[0].(*widget.Icon)
			lbl := box.Objects[1].(*widget.Label)
			if branch {
				icon.SetResource(theme.FolderIcon())
			} else {
				icon.SetResource(theme.DocumentIcon())
			}
			name := g.treeLabels[uid]
			if name == "" {
				name = uid
			}
			lbl.SetText(name)
		},
	)
	g.tree.OnSelected = func(uid widget.TreeNodeID) {
		g.selectedPath = uid
		if g.suppressTreeSelect { return }
		if uid == "" || g.treeIsDir[uid] {
			return
		}
		g.openFile(uid)
	}

	left := container.NewBorder(widget.NewLabelWithStyle("Проект", fyne.TextAlignLeading, fyne.TextStyle{Bold: true}), nil, nil, nil, g.tree)

	g.tabsBar = container.NewHBox()
	g.previewRT = widget.NewRichTextFromMarkdown("Превью: откройте `.rpy` или `.md` файл и нажмите «Превью».")
	g.previewRT.Wrapping = fyne.TextWrapWord
	g.previewBox = container.NewMax(container.NewVScroll(g.previewRT))
	g.previewBox.Hide()

	// Lint tab
	g.lintStatus = widget.NewLabel("Линтер не запускался")
	g.lintIssues = []LintIssue{}
	g.lintList = widget.NewList(
		func() int { return len(g.lintIssues) },
		func() fyne.CanvasObject { return widget.NewLabel("issue") },
		func(id widget.ListItemID, obj fyne.CanvasObject) {
			if id < 0 || id >= len(g.lintIssues) {
				return
			}
			it := g.lintIssues[id]
			obj.(*widget.Label).SetText(fmt.Sprintf("[%s] %s:%d  %s", it.Severity, it.File, it.Line, it.Message))
		},
	)
	g.lintList.OnSelected = func(id widget.ListItemID) {
		if id < 0 || id >= len(g.lintIssues) {
			return
		}
		it := g.lintIssues[id]
		g.openFile(it.File)
		// simple line jump: place cursor near line start
		g.gotoLine(it.Line)
	}

	// Search tab
	g.searchEntry = widget.NewEntry()
	g.searchEntry.SetPlaceHolder("Поиск по проекту (Enter)")
	g.searchHits = []SearchHit{}
	g.searchList = widget.NewList(
		func() int { return len(g.searchHits) },
		func() fyne.CanvasObject { return widget.NewLabel("hit") },
		func(id widget.ListItemID, obj fyne.CanvasObject) {
			h := g.searchHits[id]
			obj.(*widget.Label).SetText(fmt.Sprintf("%s:%d  %s", h.File, h.Line, h.Snippet))
		},
	)
	g.searchList.OnSelected = func(id widget.ListItemID) {
		if id < 0 || id >= len(g.searchHits) {
			return
		}
		h := g.searchHits[id]
		g.openFile(h.File)
		g.gotoLine(h.Line)
	}
	g.searchEntry.OnSubmitted = func(string) { g.runSearch() }
	searchTab := container.NewBorder(container.NewGridWithColumns(2, g.searchEntry, widget.NewButton("Найти", g.runSearch)), nil, nil, nil, g.searchList)

	// History tab
	g.history = []FileVersion{}
	g.historyList = widget.NewList(
		func() int { return len(g.history) },
		func() fyne.CanvasObject { return widget.NewLabel("history") },
		func(id widget.ListItemID, obj fyne.CanvasObject) {
			h := g.history[id]
			obj.(*widget.Label).SetText(fmt.Sprintf("%s  %s  (%d байт)", h.ID, h.Time, h.Size))
		},
	)
	restoreBtn := widget.NewButton("Восстановить выбранный снимок", func() { g.restoreSelectedHistory() })
	refreshHistoryBtn := widget.NewButton("Обновить историю", g.loadHistory)
	historyTab := container.NewBorder(container.NewHBox(refreshHistoryBtn, restoreBtn), nil, nil, nil, g.historyList)

	// Assets tab
	g.assetsInfo = widget.NewLabel("Ассеты не загружены")
	g.assetKind = widget.NewSelect([]string{"bg", "cg", "sprites", "music", "sfx", "ambience", "video"}, func(string) { g.refreshAssetList() })
	g.assetKind.SetSelected("bg")
	g.assetFilter = widget.NewEntry()
	g.assetFilter.SetPlaceHolder("Фильтр по имени")
	g.assetFilter.OnChanged = func(string) { g.refreshAssetList() }
	g.assetItems = []assetItem{}
	g.assetList = widget.NewList(
		func() int { return len(g.assetItems) },
		func() fyne.CanvasObject { return widget.NewLabel("asset") },
		func(id widget.ListItemID, obj fyne.CanvasObject) {
			it := g.assetItems[id]
			obj.(*widget.Label).SetText(it.Name)
		},
	)
	g.assetList.OnSelected = func(id widget.ListItemID) {
		if id>=0 && id < len(g.assetItems) { it := g.assetItems[id]; g.currentAsset = &it; g.updateAssetPreview() }
	}
	importAssetBtn := widget.NewButton("Импортировать в проект", g.importSelectedAsset)
	insertAssetBtn := widget.NewButton("Вставить имя в редактор", g.insertSelectedAsset)
	openAssetSourceBtn := widget.NewButton("Открыть исходник", g.openSelectedAssetSource)
	importLocalBtn := widget.NewButton("Импорт файла с диска...", g.importLocalAssetFile)
	g.assetPreview = widget.NewLabel("Выберите ассет для превью")
	g.assetPreview.Wrapping = fyne.TextWrapWord
	g.assetImage = &canvas.Image{FillMode: canvas.ImageFillContain}
	g.assetImage.SetMinSize(fyne.NewSize(280, 220))
	previewPane := container.NewBorder(widget.NewLabelWithStyle("Превью", fyne.TextAlignLeading, fyne.TextStyle{Bold: true}), nil, nil, nil, container.NewMax(g.assetImage))
	assetsTop := container.NewVBox(g.assetsInfo, container.NewGridWithColumns(3, g.assetKind, g.assetFilter, widget.NewButton("Загрузить/обновить", func() { g.loadAssets(true) })))
	assetSplit := container.NewHSplit(g.assetList, container.NewBorder(g.assetPreview, nil, nil, nil, previewPane))
	assetSplit.Offset = 0.55
	assetsTab := container.NewBorder(assetsTop, container.NewHBox(importAssetBtn, insertAssetBtn, openAssetSourceBtn, importLocalBtn), nil, nil, assetSplit)

	// Docs tab
	g.docView = widget.NewRichTextFromMarkdown("Выберите статью документации.")
	g.docView.Wrapping = fyne.TextWrapWord
	g.docItems = []map[string]any{}
	g.docFiltered = []map[string]any{}
	g.docsList = widget.NewList(
		func() int { return len(g.docFiltered) },
		func() fyne.CanvasObject { return widget.NewLabel("doc") },
		func(id widget.ListItemID, obj fyne.CanvasObject) {
			m := g.docFiltered[id]
			obj.(*widget.Label).SetText(fmt.Sprint(m["title"]))
		},
	)
	g.docsList.OnSelected = func(id widget.ListItemID) {
		if id < 0 || id >= len(g.docFiltered) {
			return
		}
		g.openDoc(fmt.Sprint(g.docFiltered[id]["name"]))
	}
	g.docSearch = widget.NewEntry()
	g.docSearch.SetPlaceHolder("Фильтр по названию статьи")
	g.docSearch.OnChanged = func(string) { g.filterDocs() }
	g.docBodyQuery = widget.NewEntry()
	g.docBodyQuery.SetPlaceHolder("Поиск по содержимому docs (Enter)")
	g.docBodyQuery.OnSubmitted = func(string) { g.searchDocsBody() }
	docSearchBtn := widget.NewButton("Искать", g.searchDocsBody)
	docsLeft := container.NewBorder(container.NewVBox(g.docSearch, container.NewGridWithColumns(2, g.docBodyQuery, docSearchBtn)), nil, nil, nil, g.docsList)
	docsTab := container.NewHSplit(docsLeft, container.NewScroll(g.docView))
	docsTab.Offset = 0.35

	// Settings tab
	settingsTab := g.buildSettingsTab()

	bottomTabs := container.NewAppTabs(
		container.NewTabItem("Линтер", container.NewBorder(g.lintStatus, nil, nil, nil, g.lintList)),
		container.NewTabItem("Поиск", searchTab),
		container.NewTabItem("История", historyTab),
		container.NewTabItem("Ассеты", assetsTab),
		container.NewTabItem("Документация", docsTab),
		container.NewTabItem("Настройки", settingsTab),
	)
	bottomTabs.SetTabLocation(container.TabLocationTop)
	g.bottomTabs = bottomTabs
	bottomTabs.OnSelected = func(ti *container.TabItem) {
		if ti == nil { return }
		if ti.Text == "Ассеты" && g.allAssets == nil {
			g.loadAssets(false)
		}
		if ti.Text == "Документация" && (g.docItems == nil || len(g.docItems) == 0) {
			g.loadDocsIndex()
		}
	}

	editorTop := container.NewVBox(
		container.NewBorder(nil, nil, widget.NewLabelWithStyle("Редактор", fyne.TextAlignLeading, fyne.TextStyle{Bold: true}), g.cursorLabel, nil),
		container.NewHScroll(g.tabsBar),
		g.fileLabel,
		widget.NewSeparator(),
	)
	editorStack := container.NewMax(g.editor, g.previewBox)
	editorArea := container.NewBorder(editorTop, nil, nil, nil, editorStack)
	centerSplit := container.NewVSplit(editorArea, bottomTabs)
	centerSplit.Offset = 0.68

	mainSplit := container.NewHSplit(left, centerSplit)
	mainSplit.Offset = 0.22

	g.win.SetContent(container.NewBorder(top, container.NewVBox(widget.NewSeparator(), container.NewHBox(g.status)), nil, nil, mainSplit))

	// Shortcuts
	g.win.Canvas().AddShortcut(&desktop.CustomShortcut{KeyName: fyne.KeyS, Modifier: fyne.KeyModifierControl}, func(fyne.Shortcut) { g.saveFile(false) })
	g.win.Canvas().AddShortcut(&desktop.CustomShortcut{KeyName: fyne.KeyF, Modifier: fyne.KeyModifierControl}, func(fyne.Shortcut) {
		g.win.Canvas().Focus(g.searchEntry)
		bottomTabs.SelectIndex(1)
	})
	g.win.Canvas().AddShortcut(&desktop.CustomShortcut{KeyName: fyne.KeyL, Modifier: fyne.KeyModifierControl}, func(fyne.Shortcut) { g.runLint(); bottomTabs.SelectIndex(0) })
	g.win.Canvas().AddShortcut(&desktop.CustomShortcut{KeyName: fyne.KeyO, Modifier: fyne.KeyModifierControl}, func(fyne.Shortcut) { g.refreshProjects() })
	g.win.Canvas().AddShortcut(&desktop.CustomShortcut{KeyName: fyne.KeyComma, Modifier: fyne.KeyModifierControl}, func(fyne.Shortcut) { bottomTabs.SelectIndex(5) })

	g.loadDocsIndex()
}

type FileVersion struct { ID string; Time string; Size int64 }

func (g *guiState) refreshProjects() {
	cfg := g.app.getConfig()
	root := expandHome(cfg.ProjectsRoot)
	projects, err := listProjects(root)
	if err != nil {
		msg := "Ошибка чтения проектов: " + err.Error() + " (root: " + root + ")"
		g.setStatus(msg)
		dialog.ShowError(fmt.Errorf(msg), g.win)
		return
	}
	names := make([]string,0,len(projects))
	for _,p := range projects { names = append(names, p.Name) }
	sort.Strings(names)
	g.projectSelect.Options = names
	g.projectSelect.Refresh()

	selected := ""
	if g.projectName != "" {
		for _,n := range names { if n==g.projectName { selected = n; break } }
	}
	if selected == "" && len(names) > 0 {
		selected = names[0]
	}

	if selected != "" {
		// Ensure the UI shows selection.
		if g.projectSelect.Selected != selected {
			g.projectSelect.SetSelected(selected) // triggers loadProject via OnChanged
		}
		// Fallback if callback didn't fire / project not loaded.
		if g.projectName != selected || g.projectPath == "" {
			g.loadProject(selected)
		}
	} else {
		g.projectName = ""
		g.projectPath = ""
		g.setStatus(fmt.Sprintf("Проекты не найдены. Папка проектов: %s (можно изменить во вкладке Настройки)", root))
	}

	if len(names) > 0 {
		g.setStatus(fmt.Sprintf("Проектов: %d | Папка: %s | Игра: %s", len(names), root, cfg.GameDir))
	}
	fmt.Println("[gui] projects_root=", root, "count=", len(names), "game_dir=", cfg.GameDir)
}

func (g *guiState) reloadProject() {
	if g.projectName=="" { g.refreshProjects(); return }
	g.loadProject(g.projectName)
}

func (g *guiState) saveAllDirtyTabs() {
	g.syncActiveTabContent()
	for i := range g.openTabs {
		t := g.openTabs[i]
		if !t.Dirty || g.projectPath == "" { continue }
		_, err := writeProjectFile(g.projectPath, t.Path, t.Content, true)
		if err == nil {
			g.openTabs[i].Dirty = false
			if g.openPath == t.Path { g.dirty = false }
		}
	}
}

func (g *guiState) loadProject(name string) {
	// Save dirty work before switching projects.
	g.saveAllDirtyTabs()
	cfg := g.app.getConfig()
	p, err := projectByName(cfg, name)
	if err != nil { g.setStatus("Ошибка открытия проекта: " + err.Error()); dialog.ShowError(err, g.win); return }
	info, err := projectInfo(p)
	if err != nil { g.setStatus("Ошибка чтения проекта: " + err.Error()); dialog.ShowError(err, g.win); return }
	// reset open tabs/editor
	g.openTabs = nil
	g.activeTab = -1
	g.openPath = ""
	g.dirty = false
	g.ignoreEdit = true
	g.editor.SetText("")
	g.ignoreEdit = false
	g.fileLabel.SetText("Файл не выбран")
	g.refreshTabsBar()
	if g.previewBox != nil { g.previewBox.Hide() }
	if g.editor != nil { g.editor.Show() }
	g.showPreview=false

	g.projectName = name
	g.projectPath = p
	g.projectInfo = info
	g.buildTree(info.Path)
	g.setStatus(fmt.Sprintf("Открыт проект: %s (%s)", name, info.Path))
	fmt.Println("[gui] opened project:", name, "path:", info.Path)

	// Auto-open main script for immediate feedback.
	if main := g.findMainScript(); main != "" {
		g.openFile(main)
	} else {
		g.loadHistory()
	}
}

func (g *guiState) findMainScript() string {
	if g.projectPath == "" { return "" }
	candidates := []string{}
	// common names
	for _, name := range []string{"script.rpy", "main.rpy"} {
		p := filepath.ToSlash(filepath.Join("game", name))
		if fileExists(filepath.Join(g.projectPath, filepath.FromSlash(p))) { candidates = append(candidates, p) }
	}
	// any rpy in game/
	gameDir := filepath.Join(g.projectPath, "game")
	_ = filepath.WalkDir(gameDir, func(path string, d os.DirEntry, err error) error {
		if err != nil || d.IsDir() { return nil }
		if strings.ToLower(filepath.Ext(d.Name())) == ".rpy" {
			rel, _ := filepath.Rel(g.projectPath, path)
			candidates = append(candidates, filepath.ToSlash(rel))
		}
		return nil
	})
	if len(candidates) == 0 { return "" }
	// prefer file containing "label start" or mods[...] definition
	for _, rel := range candidates {
		b, err := os.ReadFile(filepath.Join(g.projectPath, filepath.FromSlash(rel)))
		if err != nil { continue }
		s := string(b)
		if strings.Contains(s, "label start") || strings.Contains(s, "mods[") {
			return rel
		}
	}
	return candidates[0]
}

func (g *guiState) buildTree(projectPath string) {
	g.treeData = map[string][]string{"": {}}
	g.treeLabels = map[string]string{}
	g.treeIsDir = map[string]bool{}
	var walk func(abs, rel, parent string)
	walk = func(abs, rel, parent string) {
		entries, err := os.ReadDir(abs)
		if err != nil { return }
		sort.Slice(entries, func(i,j int) bool {
			di, dj := entries[i].IsDir(), entries[j].IsDir()
			if di!=dj { return di }
			return strings.ToLower(entries[i].Name()) < strings.ToLower(entries[j].Name())
		})
		for _,e := range entries {
			name := e.Name()
			if strings.HasPrefix(name, ".") || name == "__pycache__" || name == ".ide" { continue }
			childRel := name
			if rel != "" { childRel = filepath.ToSlash(filepath.Join(rel, name)) }
			g.treeLabels[childRel] = name
			g.treeIsDir[childRel] = e.IsDir()
			g.treeData[parent] = append(g.treeData[parent], childRel)
			if e.IsDir() {
				if _,ok := g.treeData[childRel]; !ok { g.treeData[childRel] = []string{} }
				walk(filepath.Join(abs,name), childRel, childRel)
			}
		}
	}
	// show game/ as root-level folder contents with full relative paths from project root
	gameRoot := filepath.Join(projectPath, "game")
	g.treeLabels["game"] = "game"
	g.treeIsDir["game"] = true
	g.treeData[""] = append(g.treeData[""], "game")
	g.treeData["game"] = []string{}
	walk(gameRoot, "game", "game")
	// add root-level useful files
	for _,extra := range []string{"README.md", "project.json"} {
		p := filepath.Join(projectPath, extra)
		if st, err := os.Stat(p); err==nil && !st.IsDir() {
			g.treeLabels[extra]=extra; g.treeIsDir[extra]=false; g.treeData[""]=append(g.treeData[""], extra)
		}
	}
	g.tree.Refresh()
}

func (g *guiState) openFile(rel string) {
	if g.projectPath == "" || rel == "" { return }
	// If already open, just switch
	for i, t := range g.openTabs {
		if t.Path == rel {
			g.setActiveTab(i)
			return
		}
	}
	res, err := readProjectFile(g.projectPath, rel)
	if err != nil { dialog.ShowError(err, g.win); return }
	content, _ := res["content"].(string)
	g.openTabs = append(g.openTabs, openFileTab{Path: rel, Content: content, Dirty: false})
	g.setActiveTab(len(g.openTabs)-1)
}

func (g *guiState) setActiveTab(i int) {
	if i < 0 || i >= len(g.openTabs) { return }
	// store current editor content into current tab before switching
	g.syncActiveTabContent()
	g.activeTab = i
	t := g.openTabs[i]
	g.ignoreEdit = true
	g.openPath = t.Path
	g.editor.SetText(t.Content)
	g.ignoreEdit = false
	g.dirty = t.Dirty
	g.updateFileLabel()
	g.refreshTabsBar()
	g.updateCursorLabel()
	g.loadHistory()
	g.refreshPreview()
	if g.tree != nil { g.suppressTreeSelect = true; g.tree.Select(t.Path); g.suppressTreeSelect = false }
}

func (g *guiState) syncActiveTabContent() {
	if g.activeTab < 0 || g.activeTab >= len(g.openTabs) { return }
	g.openTabs[g.activeTab].Content = g.editor.Text
	g.openTabs[g.activeTab].Dirty = g.dirty
}

func (g *guiState) updateFileLabel() {
	if g.openPath == "" { g.fileLabel.SetText("Файл не выбран"); return }
	if g.dirty { g.fileLabel.SetText(g.openPath + "  •  изменён") } else { g.fileLabel.SetText(g.openPath) }
}

func (g *guiState) refreshTabsBar() {
	if g.tabsBar == nil { return }
	g.tabsBar.Objects = nil
	for i, t := range g.openTabs {
		idx := i
		title := filepath.Base(t.Path)
		if t.Dirty { title = "● " + title }
		btn := widget.NewButton(title, func() { g.setActiveTab(idx) })
		if i == g.activeTab {
			btn.Importance = widget.HighImportance
		} else {
			btn.Importance = widget.MediumImportance
		}
		closeBtn := widget.NewButtonWithIcon("", theme.CancelIcon(), func() { g.closeTab(idx) })
		closeBtn.Importance = widget.LowImportance
		g.tabsBar.Add(container.NewHBox(btn, closeBtn))
	}
	g.tabsBar.Refresh()
}

func (g *guiState) closeTab(i int) {
	if i < 0 || i >= len(g.openTabs) { return }
	if i == g.activeTab {
		g.syncActiveTabContent()
	}
	tab := g.openTabs[i]
	if tab.Dirty {
		dialog.NewConfirm("Несохранённые изменения", "Сохранить файл перед закрытием?\n"+tab.Path, func(save bool) {
			if save {
				// switch to tab and save
				g.setActiveTab(i)
				g.saveFile(true)
			}
			g.forceCloseTab(i)
		}, g.win).Show()
		return
	}
	g.forceCloseTab(i)
}

func (g *guiState) forceCloseTab(i int) {
	if i < 0 || i >= len(g.openTabs) { return }
	g.openTabs = append(g.openTabs[:i], g.openTabs[i+1:]...)
	if len(g.openTabs) == 0 {
		g.activeTab = -1
		g.openPath = ""
		g.dirty = false
		g.ignoreEdit = true
		g.editor.SetText("")
		g.ignoreEdit = false
		g.fileLabel.SetText("Файл не выбран")
		g.refreshTabsBar()
		g.refreshPreview()
		g.loadHistory()
		return
	}
	if g.activeTab == i {
		newIdx := i
		if newIdx >= len(g.openTabs) { newIdx = len(g.openTabs)-1 }
		g.activeTab = -1 // force setActiveTab to load
		g.setActiveTab(newIdx)
	} else if g.activeTab > i {
		g.activeTab--
		g.refreshTabsBar()
	}
}

func (g *guiState) saveFile(force bool) {
	if g.projectPath == "" || g.openPath == "" { g.setStatus("Нет открытого файла"); return }
	g.syncActiveTabContent()
	if !g.dirty && !force { g.setStatus("Изменений нет"); return }
	_, err := writeProjectFile(g.projectPath, g.openPath, g.editor.Text, true)
	if err != nil { dialog.ShowError(err, g.win); return }
	g.dirty = false
	if g.activeTab >= 0 && g.activeTab < len(g.openTabs) {
		g.openTabs[g.activeTab].Dirty = false
		g.openTabs[g.activeTab].Content = g.editor.Text
	}
	g.updateFileLabel()
	g.refreshTabsBar()
	g.setStatus("Сохранено: " + g.openPath)
	g.loadHistory()
}

func (g *guiState) gotoLine(line int) {
	if line <= 1 { g.editor.CursorRow = 0; g.editor.CursorColumn = 0; g.editor.Refresh(); return }
	// count runes by lines
	text := g.editor.Text
	row := 0; col := 0
	curLine := 1
	for _, r := range text {
		if curLine == line { break }
		if r == '\n' { curLine++; row++; col=0 } else { col++ }
	}
	g.editor.CursorRow = row
	g.editor.CursorColumn = 0
	g.editor.Refresh()
	// Fyne Entry doesn't expose scroll-to-cursor publicly; best effort focus
	g.win.Canvas().Focus(g.editor)
}

func (g *guiState) runLint() {
	if g.projectPath=="" { g.setStatus("Сначала откройте проект"); return }
	g.setStatus("Линтер: проверка...")
	assets, _ := g.app.getAssets()
	res := lintProject(g.projectPath, assets)
	var issues []LintIssue
	if v, ok := res["issues"].([]LintIssue); ok { issues = v }
	errCount, _ := res["errors"].(int)
	warnCount, _ := res["warnings"].(int)
	files := res["files"]
	g.lintIssues = issues
	g.lintStatus.SetText(fmt.Sprintf("Ошибок: %d, предупреждений: %d, файлов: %v", errCount, warnCount, files))
	g.lintList.Refresh()
	g.setStatus("Линтер завершён")

}

func (g *guiState) runSearch() {
	if g.projectPath=="" { return }
	q := strings.TrimSpace(g.searchEntry.Text)
	if q=="" { g.searchHits=nil; g.searchList.Refresh(); return }
	g.setStatus("Поиск...")
	hits := searchProject(g.projectPath, q, 200)
	g.searchHits = hits
	g.searchList.Refresh()
	g.setStatus(fmt.Sprintf("Найдено: %d", len(hits)))

}

func searchProject(projectPath, q string, limit int) []SearchHit {
	qLower := strings.ToLower(q)
	out := []SearchHit{}
	root := filepath.Join(projectPath, "game")
	_ = filepath.WalkDir(root, func(path string, d os.DirEntry, err error) error {
		if err != nil || len(out) >= limit { return nil }
		if d.IsDir() { if strings.HasPrefix(d.Name(), ".") { return filepath.SkipDir }; return nil }
		name := d.Name()
		ext := strings.ToLower(filepath.Ext(name))
		if ext != ".rpy" && ext != ".txt" && ext != ".md" && ext != ".json" { return nil }
		b, err := os.ReadFile(path)
		if err != nil { return nil }
		rel, _ := filepath.Rel(projectPath, path)
		rel = filepath.ToSlash(rel)
		lines := strings.Split(string(b), "\n")
		for i, line := range lines {
			if strings.Contains(strings.ToLower(line), qLower) {
				sn := strings.TrimSpace(line)
				if len(sn) > 160 { sn = sn[:160]+"..." }
				out = append(out, SearchHit{File: rel, Line: i+1, Snippet: sn})
				if len(out) >= limit { return nil }
			}
		}
		return nil
	})
	return out
}

func (g *guiState) loadHistory() {
	if g.projectPath=="" || g.openPath=="" { g.history=nil; g.historyList.Refresh(); return }
	items, err := listHistory(g.projectPath, g.openPath)
	if err != nil { return }
	out := []FileVersion{}
	for _,m := range items {
		id,_ := m["id"].(string)
		ts,_ := m["ts"].(int64)
		size,_ := m["size"].(int64)
		t := time.Unix(ts,0).Format("2006-01-02 15:04:05")
		out = append(out, FileVersion{ID:id, Time:t, Size:size})
	}
	g.history = out
	g.historyList.Refresh()
}

func (g *guiState) restoreSelectedHistory() {
	if g.projectPath=="" || g.openPath=="" { return }
	// no direct selected index from List in Fyne easily without storing; use dialog prompt
	if len(g.history)==0 { g.setStatus("Нет снимков истории"); return }
	// restore latest selected via manual choice: simple dialog with select
	ids := make([]string,0,len(g.history))
	for _,h := range g.history { ids = append(ids, h.ID+"  ("+h.Time+")") }
	sel := widget.NewSelect(ids, nil)
	sel.PlaceHolder = "Выберите снимок"
	d := dialog.NewCustomConfirm("Восстановить снимок", "Восстановить", "Отмена", sel, func(ok bool) {
		if !ok || sel.Selected=="" { return }
		// extract id (before double space)
		id := sel.Selected
		if i := strings.Index(id, "  ("); i>=0 { id = id[:i] }
		_, err := restoreHistory(g.projectPath, g.openPath, id)
		if err != nil { dialog.ShowError(err,g.win); return }
		g.openFile(g.openPath)
		g.setStatus("Восстановлено: "+id)
	}, g.win)
	d.Show()
}

func (g *guiState) warmAssets() {
	g.loadAssets(false)
}

func (g *guiState) loadAssets(force bool) {
	cfg := g.app.getConfig()
	g.setStatus("Загружаю ассеты...")
	if g.assetsInfo != nil { g.assetsInfo.SetText("Загрузка ассетов...") }
	if force {
		g.app.mu.Lock(); g.app.assets = nil; g.app.mu.Unlock()
	}
	assets, err := g.app.getAssets()
	if err != nil {
		msg := "Ошибка: " + err.Error()
		g.assetsInfo.SetText(msg)
		g.setStatus("Ошибка загрузки ассетов")
		return
	}
	cat := assets.catalog(cfg)
	counts, _ := cat["counts"].(map[string]int)
	msg := fmt.Sprintf("Ассеты: bg=%d cg=%d sprites=%d music=%d sfx=%d amb=%d video=%d", counts["backgrounds"], counts["cg"], counts["sprites"], counts["music"], counts["sfx"], counts["ambience"], counts["videos"])
	g.allAssets = assets
	g.assetsInfo.SetText(msg)
	g.refreshAssetList()
	g.setStatus("Ассеты загружены")
}


func (g *guiState) updateAssetPreview() {
	if g.assetPreview == nil || g.assetImage == nil { return }
	if g.currentAsset == nil {
		g.assetPreview.SetText("Выберите ассет для превью")
		g.assetImage.Resource = nil
		g.assetImage.Refresh()
		return
	}
	it := g.currentAsset
	g.assetPreview.SetText(fmt.Sprintf("Тип: %s\nИмя: %s", it.Kind, it.Name))

	// Only images/sprites can be previewed as images.
	if g.allAssets == nil {
		g.assetImage.Resource = nil; g.assetImage.Refresh(); return
	}
	var data []byte
	var err error
	switch it.Kind {
	case "bg":
		data, err = g.readAssetBytesByKeys([]string{"images/bg/" + it.Name + ".jpg", "images/bg/" + it.Name + ".png"})
	case "cg":
		data, err = g.readAssetBytesByKeys([]string{"images/cg/" + it.Name + ".jpg", "images/cg/" + it.Name + ".png"})
	case "sprites":
		data, err = g.allAssets.renderSpritePNG(it.Name)
	default:
		g.assetImage.Resource = nil
		g.assetImage.Refresh()
		if it.Kind == "video" {
			g.assetPreview.SetText(fmt.Sprintf("Тип: %s\nИмя: %s\n\nПревью видео в нативном UI пока не поддерживается.", it.Kind, it.Name))
		} else {
			g.assetPreview.SetText(fmt.Sprintf("Тип: %s\nИмя: %s\n\nДля этого типа доступен импорт/вставка имени.", it.Kind, it.Name))
		}
		return
	}
	if err != nil || len(data) == 0 {
		g.assetImage.Resource = nil
		g.assetImage.Refresh()
		g.assetPreview.SetText(fmt.Sprintf("Тип: %s\nИмя: %s\n\nНе удалось загрузить превью: %v", it.Kind, it.Name, err))
		return
	}
	res := fyne.NewStaticResource(it.Name, data)
	g.assetImage.Resource = res
	g.assetImage.Refresh()
}

func (g *guiState) readAssetBytesByKeys(keys []string) ([]byte, error) {
	if g.allAssets == nil { return nil, fmt.Errorf("ассеты не загружены") }
	var lastErr error
	for _, k := range keys {
		b, err := g.allAssets.RPA.Read(k)
		if err == nil { return b, nil }
		lastErr = err
	}
	if lastErr == nil { lastErr = fmt.Errorf("не найдено") }
	return nil, lastErr
}

func (g *guiState) openSelectedAssetSource() {
	if g.currentAsset == nil || g.allAssets == nil { return }
	key := g.assetKeyForCurrent()
	if key == "" { g.setStatus("Для этого ассета нет исходного пути"); return }
	p := filepath.Join(g.allAssets.GameDir, "game", filepath.FromSlash(key))
	// RPA-packed assets may not exist as files; show path/key
	msg := "Ключ в архиве: " + key
	if fileExists(p) {
		msg += "\nФайл: " + p
	} else {
		msg += "\nФайл на диске не найден (ресурс внутри archive.rpa)."
	}
	dialog.ShowInformation("Исходник ассета", msg, g.win)
}

func (g *guiState) assetKeyForCurrent() string {
	it := g.currentAsset
	if it == nil || g.allAssets == nil { return "" }
	switch it.Kind {
	case "bg":
		if p, ok := g.allAssets.BGFiles[it.Name]; ok { return p }
		return "images/bg/" + it.Name + ".jpg"
	case "cg":
		if p, ok := g.allAssets.CGFiles[it.Name]; ok { return p }
		return "images/cg/" + it.Name + ".jpg"
	case "music":
		if p,ok := g.allAssets.MusicFiles[it.Name]; ok { return p }
		return "sound/music/" + it.Name + ".ogg"
	case "sfx":
		if p,ok := g.allAssets.SFXFiles[it.Name]; ok { return p }
		return "sound/sfx/" + it.Name + ".ogg"
	case "ambience":
		if p,ok := g.allAssets.AmbFiles[it.Name]; ok { return p }
		return "sound/ambience/" + it.Name + ".ogg"
	case "video":
		if p,ok := g.allAssets.VideoFiles[it.Name]; ok { return p }
		return "videos/" + it.Name + ".webm"
	case "sprites":
		for k := range g.allAssets.RPA.Entries {
			lk := strings.ToLower(k)
			if strings.Contains(lk, "sprites/") && strings.HasSuffix(lk, strings.ToLower(it.Name)+".png") { return k }
		}
	}
	return ""
}

func (g *guiState) importLocalAssetFile() {
	if g.projectPath == "" { dialog.ShowError(fmt.Errorf("сначала откройте проект"), g.win); return }
	fd := dialog.NewFileOpen(func(rc fyne.URIReadCloser, err error) {
		if err != nil || rc == nil { return }
		defer rc.Close()
		name := rc.URI().Name()
		b, err := io.ReadAll(rc)
		if err != nil { dialog.ShowError(err, g.win); return }
		kind := guessImportKindByExt(strings.ToLower(filepath.Ext(name)))
		res, err := importAsset(g.projectPath, name, b, kind, "", name)
		if err != nil { dialog.ShowError(err, g.win); return }
		g.buildTree(g.projectPath)
		g.setStatus("Импортирован файл: " + fmt.Sprint(res["path"]))
	}, g.win)
	fd.SetFilter(storage.NewExtensionFileFilter([]string{".png", ".jpg", ".jpeg", ".webp", ".ogg", ".mp3", ".wav", ".opus", ".webm", ".mp4", ".rpy", ".txt", ".md", ".json"}))
	fd.Show()
}

func guessImportKindByExt(ext string) string {
	switch ext {
	case ".png", ".jpg", ".jpeg", ".webp":
		return "image"
	case ".ogg", ".mp3", ".wav", ".opus":
		return "music"
	case ".webm", ".mp4", ".avi", ".mkv":
		return "video"
	case ".rpy":
		return "script"
	case ".txt", ".md", ".json", ".csv", ".ini", ".cfg":
		return "text"
	default:
		return "other"
	}
}
func (g *guiState) refreshAssetList() {
	g.assetItems = nil
	if g.allAssets == nil { if g.assetList!=nil { g.assetList.Refresh() }; return }
	kind := g.assetKind.Selected
	filter := strings.ToLower(strings.TrimSpace(g.assetFilter.Text))
	cat := g.allAssets.catalog(g.app.getConfig())
	add := func(name string) {
		if name == "" { return }
		if filter != "" && !strings.Contains(strings.ToLower(name), filter) { return }
		g.assetItems = append(g.assetItems, assetItem{Name:name, Kind:kind})
	}
	addEntries := func(key, field string) {
		v := cat[key]
		arr, ok := v.([]map[string]any)
		if !ok {
			if a2, ok2 := v.([]any); ok2 {
				for _,it := range a2 { if m,ok := it.(map[string]any); ok { arr = append(arr,m) } }
			}
		}
		for _,m := range arr { add(fmt.Sprint(m[field])) }
	}
	switch kind {
	case "bg":
		addEntries("backgrounds", "key")
	case "cg":
		addEntries("cg", "key")
	case "music":
		addEntries("music", "key")
	case "sfx":
		addEntries("sfx", "name")
	case "ambience":
		addEntries("ambience", "name")
	case "video":
		addEntries("videos", "key")
	case "sprites":
		for _,n := range g.allAssets.spriteNames() { add(n) }
	}
	sort.Slice(g.assetItems, func(i,j int) bool { return g.assetItems[i].Name < g.assetItems[j].Name })
	g.assetList.Refresh()
}

func (a *Assets) spriteNames() []string {
	// try to derive names from entries: images/sprites/...
	seen := map[string]bool{}
	out := []string{}
	for k := range a.RPA.Entries {
		if strings.Contains(k, "sprites/") && strings.HasSuffix(strings.ToLower(k), ".png") {
			base := strings.TrimSuffix(filepath.Base(k), filepath.Ext(k))
			if !seen[base] { seen[base]=true; out=append(out, base) }
		}
	}
	sort.Strings(out)
	return out
}

func (g *guiState) selectedAsset() *assetItem {
	// Fyne List doesn't expose selection index directly; use a simple workaround by tracking OnSelected
	return g.currentAsset
}

var _ = (*guiState).selectedAsset // silence if unused in build variants

func (g *guiState) importSelectedAsset() {
	if g.projectPath=="" { g.setStatus("Сначала откройте проект"); return }
	if g.currentAsset==nil { g.setStatus("Выберите ассет"); return }
	kind := g.currentAsset.Kind
	name := g.currentAsset.Name
	assets, err := g.app.getAssets()
	if err != nil { dialog.ShowError(err,g.win); return }
	res, err := g.importAssetByKind(assets, kind, name)
	if err != nil { dialog.ShowError(err,g.win); return }
	g.setStatus("Импортировано: " + fmt.Sprint(res["path"]))
	g.buildTree(g.projectPath)
}

func (g *guiState) importAssetByKind(assets *Assets, kind, name string) (map[string]any, error) {
	var key, dest, outName string
	switch kind {
	case "bg": key = "images/bg/" + name + ".jpg"; dest = "images/bg"; outName = name+".jpg"
	case "cg": key = "images/cg/" + name + ".jpg"; dest = "images/cg"; outName = name+".jpg"
	case "music": key = "sounds/music/" + name + ".ogg"; dest = "music"; outName = name+".ogg"
	case "sfx": key = "sounds/sfx/" + name + ".ogg"; dest = "sfx"; outName = name+".ogg"
	case "ambience": key = "sounds/ambience/" + name + ".ogg"; dest = "ambience"; outName = name+".ogg"
	case "video": key = "videos/" + name + ".webm"; dest = "video"; outName = name+".webm"
	case "sprites":
		return g.importSpriteByName(assets, name)
	default:
		return nil, fmt.Errorf("неизвестный тип: %s", kind)
	}
	// try alternate ext for images
	data, err := assets.RPA.Read(key)
	if err != nil {
		// try png for bg/cg
		if strings.HasSuffix(key, ".jpg") {
			key2 := strings.TrimSuffix(key, ".jpg")+".png"
			data, err = assets.RPA.Read(key2)
			if err == nil { outName = name+".png" }
		}
	}
	if err != nil { return nil, err }
	return importAsset(g.projectPath, outName, data, kind, dest, outName)
}

func (g *guiState) importSpriteByName(assets *Assets, name string) (map[string]any, error) {
	// Find a matching sprite entry; prefer exact .../name.png
	var key string
	for k := range assets.RPA.Entries {
		lk := strings.ToLower(k)
		if strings.Contains(lk, "sprites/") && strings.HasSuffix(lk, "/"+strings.ToLower(name)+".png") { key = k; break }
	}
	if key=="" {
		for k := range assets.RPA.Entries {
			lk := strings.ToLower(k)
			if strings.Contains(lk, "sprites/") && strings.HasSuffix(lk, strings.ToLower(name)+".png") { key=k; break }
		}
	}
	if key=="" { return nil, fmt.Errorf("спрайт не найден: %s", name) }
	b, err := assets.RPA.Read(key)
	if err != nil { return nil, err }
	// keep relative structure after sprites/
	rel := key
	if i := strings.Index(strings.ToLower(rel), "sprites/"); i>=0 { rel = rel[i+len("sprites/"):] }
	rel = filepath.ToSlash(rel)
	outPath := filepath.Join(g.projectPath, "game", "images", "sprites", filepath.FromSlash(rel))
	if err := os.MkdirAll(filepath.Dir(outPath), 0o755); err != nil { return nil, err }
	if err := os.WriteFile(outPath, b, 0o644); err != nil { return nil, err }
	return map[string]any{"path": filepath.ToSlash(filepath.Join("game/images/sprites", rel))}, nil
}

func (g *guiState) insertSelectedAsset() {
	if g.currentAsset==nil { return }
	text := g.currentAsset.Name
	// insert at cursor
	g.editor.SetText(g.editor.Text + text)
	g.dirty = true
	g.fileLabel.SetText(g.openPath + "  •  изменён")
}

func (g *guiState) buildSettingsTab() fyne.CanvasObject {
	cfg := g.app.getConfig()
	gameEntry := widget.NewEntry(); gameEntry.SetText(cfg.GameDir)
	projectsEntry := widget.NewEntry(); projectsEntry.SetText(cfg.ProjectsRoot)
	docsEntry := widget.NewEntry(); docsEntry.SetText(cfg.DocsDir)
	workshopEntry := widget.NewEntry(); workshopEntry.SetText(cfg.WorkshopDir)
	status := widget.NewLabel("")

	saveBtn := widget.NewButton("Сохранить настройки", func() {
		cfg := g.app.getConfig()
		cfg.GameDir = strings.TrimSpace(gameEntry.Text)
		cfg.ProjectsRoot = strings.TrimSpace(projectsEntry.Text)
		cfg.DocsDir = strings.TrimSpace(docsEntry.Text)
		cfg.WorkshopDir = strings.TrimSpace(workshopEntry.Text)
		g.app.setConfig(cfg)
		if err := saveConfig(cfg); err != nil { dialog.ShowError(err, g.win); return }
		status.SetText("Сохранено")
		g.setStatus("Настройки сохранены")
		g.refreshProjects()
		go g.loadAssets(true)
		g.loadDocsIndex()
	})
	pickGame := widget.NewButton("Выбрать...", func() {
		dialog.NewFolderOpen(func(u fyne.ListableURI, err error) {
			if err != nil || u == nil { return }
			gameEntry.SetText(u.Path())
		}, g.win).Show()
	})
	pickProjects := widget.NewButton("Выбрать...", func() {
		dialog.NewFolderOpen(func(u fyne.ListableURI, err error) {
			if err != nil || u == nil { return }
			projectsEntry.SetText(u.Path())
		}, g.win).Show()
	})
	pickDocs := widget.NewButton("Выбрать...", func() {
		dialog.NewFolderOpen(func(u fyne.ListableURI, err error) {
			if err != nil || u == nil { return }
			docsEntry.SetText(u.Path())
		}, g.win).Show()
	})

	diag := widget.NewLabel("")
	refreshDiag := widget.NewButton("Проверить пути", func() {
		cfg := g.app.getConfig()
		root := expandHome(cfg.ProjectsRoot)
		projects, err := listProjects(root)
		if err != nil {
			diag.SetText("Ошибка чтения проектов: " + err.Error())
			return
		}
		diag.SetText(fmt.Sprintf("config: %s\nprojects_root: %s\nпроектов найдено: %d\ngame_dir: %s", configPath(), root, len(projects), cfg.GameDir))
	})
	form := container.NewVBox(
		widget.NewLabelWithStyle("Настройки", fyne.TextAlignLeading, fyne.TextStyle{Bold: true}),
		widget.NewLabel("Папка игры (Everlasting Summer)"), container.NewBorder(nil,nil,nil,pickGame, gameEntry),
		widget.NewLabel("Папка проектов модов"), container.NewBorder(nil,nil,nil,pickProjects, projectsEntry),
		widget.NewLabel("Папка документации (опционально)"), container.NewBorder(nil,nil,nil,pickDocs, docsEntry),
		widget.NewLabel("Workshop (опционально)"), workshopEntry,
		container.NewHBox(saveBtn, status),
		widget.NewSeparator(),
		widget.NewLabelWithStyle("Диагностика", fyne.TextAlignLeading, fyne.TextStyle{Bold: true}),
		refreshDiag,
		diag,
		widget.NewSeparator(),
		widget.NewLabel("Нативный GUI по умолчанию. Для старого web-режима: --server / --window"),
	)
	return container.NewVScroll(form)
}

func (g *guiState) showSettings() {
	// switch to settings tab is handled by tab index; easier to just show dialog summary
	cfg := g.app.getConfig()
	msg := fmt.Sprintf("game_dir: %s\nprojects_root: %s\ndocs_dir: %s", cfg.GameDir, cfg.ProjectsRoot, cfg.DocsDir)
	dialog.ShowInformation("Настройки", msg+"\n\nПолные настройки — во вкладке 'Настройки' внизу.", g.win)
}



func (g *guiState) showNewFolderDialog() {
	if g.projectPath == "" { dialog.ShowError(fmt.Errorf("сначала откройте проект"), g.win); return }
	name := widget.NewEntry()
	name.SetPlaceHolder("game/images/bg")
	items := []*widget.FormItem{widget.NewFormItem("Путь папки", name)}
	dialog.NewForm("Новая папка", "Создать", "Отмена", items, func(ok bool){
		if !ok { return }
		rel := strings.TrimSpace(name.Text)
		if rel == "" { return }
		rel = strings.TrimPrefix(filepath.ToSlash(rel), "/")
		abs, err := safeJoin(g.projectPath, rel)
		if err != nil { dialog.ShowError(err, g.win); return }
		if err := os.MkdirAll(abs, 0o755); err != nil { dialog.ShowError(err, g.win); return }
		g.buildTree(g.projectPath)
		g.setStatus("Создана папка: " + rel)
	}, g.win).Show()
}

func (g *guiState) deleteSelectedPath() {
	if g.projectPath == "" || g.selectedPath == "" {
		g.setStatus("Выберите файл/папку в дереве")
		return
	}
	rel := g.selectedPath
	dialog.NewConfirm("Удалить", "Удалить '"+rel+"'?\n(папка удалится рекурсивно)", func(ok bool){
		if !ok { return }
		abs, err := safeJoin(g.projectPath, rel)
		if err != nil { dialog.ShowError(err, g.win); return }
		// close open tabs under this path
		prefix := rel + "/"
		keep := []openFileTab{}
		activePath := g.openPath
		for _,t := range g.openTabs {
			if t.Path == rel || strings.HasPrefix(t.Path, prefix) { continue }
			keep = append(keep, t)
		}
		if err := os.RemoveAll(abs); err != nil { dialog.ShowError(err, g.win); return }
		if len(keep) != len(g.openTabs) {
			g.openTabs = keep
			g.activeTab = -1
			g.openPath = ""
			g.dirty = false
			g.ignoreEdit = true
			g.editor.SetText("")
			g.ignoreEdit = false
			g.fileLabel.SetText("Файл не выбран")
			// reopen previously active tab if it survived, else first tab
			next := 0
			for i,t := range g.openTabs { if t.Path == activePath { next = i; break } }
			g.refreshTabsBar()
			if len(g.openTabs) > 0 { g.setActiveTab(next) } else { g.refreshPreview(); g.loadHistory() }
		}
		g.buildTree(g.projectPath)
		g.setStatus("Удалено: " + rel)
	}, g.win).Show()
}
func (g *guiState) showNewFileDialog() {
	if g.projectPath == "" { dialog.ShowError(fmt.Errorf("сначала откройте проект"), g.win); return }
	name := widget.NewEntry()
	name.SetPlaceHolder("game/script_new.rpy")
	items := []*widget.FormItem{widget.NewFormItem("Путь файла", name)}
	dialog.NewForm("Новый файл", "Создать", "Отмена", items, func(ok bool){
		if !ok { return }
		rel := strings.TrimSpace(name.Text)
		if rel == "" { return }
		rel = strings.TrimPrefix(filepath.ToSlash(rel), "/")
		_, err := createProjectFile(g.projectPath, rel)
		if err != nil { dialog.ShowError(err, g.win); return }
		g.buildTree(g.projectPath)
		g.openFile(rel)
		g.setStatus("Создан файл: " + rel)
	}, g.win).Show()
}
func (g *guiState) showNewProjectDialog() {
	name := widget.NewEntry(); name.SetPlaceHolder("my_mod")
	title := widget.NewEntry(); title.SetPlaceHolder("Мой мод")
	modID := widget.NewEntry(); modID.SetPlaceHolder("my_mod")
	items := []*widget.FormItem{
		widget.NewFormItem("Имя папки", name),
		widget.NewFormItem("Название", title),
		widget.NewFormItem("mod_id", modID),
	}
	d := dialog.NewForm("Новый проект", "Создать", "Отмена", items, func(ok bool) {
		if !ok { return }
		cfg := g.app.getConfig()
		n := strings.TrimSpace(name.Text)
		if n=="" { dialog.ShowError(fmt.Errorf("укажите имя"), g.win); return }
		m := strings.TrimSpace(modID.Text)
		if m=="" { m = n }
		info, err := createProject(cfg.ProjectsRoot, n, strings.TrimSpace(title.Text), "", m)
		if err != nil { dialog.ShowError(err, g.win); return }
		g.refreshProjects()
		g.loadProject(info.Name)
	}, g.win)
	d.Resize(fyne.NewSize(420, 260))
	d.Show()
}

func (g *guiState) openProjectFolder() {
	if g.projectPath=="" { return }
	openFolder(g.projectPath)
}

func openFolder(path string) {
	var cmd *exec.Cmd
	switch runtime.GOOS {
	case "windows":
		cmd = exec.Command("explorer", path)
	case "darwin":
		cmd = exec.Command("open", path)
	default:
		cmd = exec.Command("xdg-open", path)
	}
	_ = cmd.Start()
}

func (g *guiState) loadDocsIndex() {
	idx := docsIndex(g.app.getConfig())
	arts, _ := idx["articles"].([]any)
	items := []map[string]any{}
	for _, a := range arts {
		if m, ok := a.(map[string]any); ok { items = append(items, m) }
	}
	g.docItems = items
	g.filterDocs()
}

func (g *guiState) filterDocs() {
	q := strings.ToLower(strings.TrimSpace(g.docSearch.Text))
	g.docFiltered = g.docFiltered[:0]
	for _,m := range g.docItems {
		title := strings.ToLower(fmt.Sprint(m["title"]))
		name := strings.ToLower(fmt.Sprint(m["name"]))
		if q=="" || strings.Contains(title,q) || strings.Contains(name,q) {
			g.docFiltered = append(g.docFiltered, m)
		}
	}
	if g.docsList != nil { g.docsList.Refresh() }
}

func (g *guiState) searchDocsBody() {
	q := strings.TrimSpace(g.docBodyQuery.Text)
	if q == "" { g.filterDocs(); return }
	res := docsSearch(q, g.app.getConfig(), 100)
	items, _ := res["items"].([]any)
	filtered := []map[string]any{}
	for _, it := range items {
		m, ok := it.(map[string]any)
		if !ok { continue }
		title := fmt.Sprint(m["title"])
		snippet := strings.TrimSpace(fmt.Sprint(m["snippet"]))
		if snippet != "" {
			m["title"] = title + " — " + snippet
		}
		filtered = append(filtered, m)
	}
	g.docFiltered = filtered
	g.docsList.Refresh()
	g.setStatus(fmt.Sprintf("Docs: найдено %d", len(filtered)))
}

func (g *guiState) openDoc(name string) {
	art, err := docsArticle(name, g.app.getConfig())
	if err != nil { dialog.ShowError(err,g.win); return }
	md, _ := art["markdown"].(string)
	g.docView.ParseMarkdown(md)
}


func layoutSpacer() fyne.CanvasObject { return widget.NewLabel("") }
