package main

import (
	"bytes"
	"compress/zlib"
	"encoding/binary"
	"fmt"
	"image"
	"image/jpeg"
	"image/png"
	"io"
	"net/http"
	"os"
	"path/filepath"
	"regexp"
	"sort"
	"strconv"
	"strings"

	_ "image/gif"
	_ "image/jpeg"
)

type RPA struct {
	Path    string
	Entries map[string][2]int64
}

func openRPA(path string) *RPA {
	r := &RPA{Path: path, Entries: map[string][2]int64{}}
	f, err := os.Open(path)
	if err != nil {
		return r
	}
	defer f.Close()
	head := make([]byte, 40)
	n, err := f.Read(head)
	if err != nil || n < 40 || !bytes.HasPrefix(head, []byte("RPA-3.0 ")) {
		return r
	}
	// RPA-3.0 <offset:16> <key:8>
	offHex := strings.TrimSpace(string(head[8:24]))
	keyHex := strings.TrimSpace(string(head[25:33]))
	var offset, key uint64
	fmt.Sscanf(offHex, "%x", &offset)
	fmt.Sscanf(keyHex, "%x", &key)
	if _, err := f.Seek(int64(offset), io.SeekStart); err != nil {
		return r
	}
	zb, err := io.ReadAll(f)
	if err != nil {
		return r
	}
	zr, err := zlib.NewReader(bytes.NewReader(zb))
	if err != nil {
		return r
	}
	defer zr.Close()
	raw, err := io.ReadAll(zr)
	if err != nil {
		return r
	}
	// Minimal pickle parser for dict of string -> [(offset,length,start?)]
	// We'll extract by scanning for BINUNICODE/SHORT_BINUNICODE keys and following tuples.
	pairs := parseRPAPickle(raw)
	for name, v := range pairs {
		r.Entries[name] = [2]int64{int64(v[0] ^ key), int64(v[1] ^ key)}
	}
	return r
}

func parseRPAPickle(raw []byte) map[string][3]uint64 {
	out := map[string][3]uint64{}
	type tok struct {
		s     string
		i     uint64
		isStr bool
		isInt bool
	}
	toks := []tok{}
	for i := 0; i < len(raw); {
		op := raw[i]
		i++
		switch op {
		case 0x80: // PROTO
			if i >= len(raw) {
				return out
			}
			i++
		case 0x95: // FRAME
			if i+8 > len(raw) {
				return out
			}
			i += 8
		case 0x7d, 0x28, 0x5d, 0x29, 0x2e: // EMPTY_DICT, MARK, EMPTY_LIST, EMPTY_TUPLE, STOP
			if op == 0x2e { /* stop */
			}
		case 0x94: // MEMOIZE
		case 0x71: // BINPUT
			if i >= len(raw) {
				return out
			}
			i++
		case 0x72: // LONG_BINPUT
			if i+4 > len(raw) {
				return out
			}
			i += 4
		case 0x68: // BINGET
			if i >= len(raw) {
				return out
			}
			i++
		case 0x6a: // LONG_BINGET
			if i+4 > len(raw) {
				return out
			}
			i += 4
		case 0x88: // NEWTRUE
			toks = append(toks, tok{i: 1, isInt: true})
		case 0x89: // NEWFALSE
			toks = append(toks, tok{i: 0, isInt: true})
		case 0x4b: // BININT1
			if i >= len(raw) {
				return out
			}
			toks = append(toks, tok{i: uint64(raw[i]), isInt: true})
			i++
		case 0x4d: // BININT2
			if i+2 > len(raw) {
				return out
			}
			toks = append(toks, tok{i: uint64(binary.LittleEndian.Uint16(raw[i : i+2])), isInt: true})
			i += 2
		case 0x4a: // BININT
			if i+4 > len(raw) {
				return out
			}
			v := int32(binary.LittleEndian.Uint32(raw[i : i+4]))
			toks = append(toks, tok{i: uint64(uint32(v)), isInt: true})
			i += 4
		case 0x8a: // LONG1
			if i >= len(raw) {
				return out
			}
			n := int(raw[i])
			i++
			if i+n > len(raw) {
				return out
			}
			toks = append(toks, tok{i: readLittleUint(raw[i : i+n]), isInt: true})
			i += n
		case 0x8b: // LONG4
			if i+4 > len(raw) {
				return out
			}
			n := int(binary.LittleEndian.Uint32(raw[i : i+4]))
			i += 4
			if i+n > len(raw) {
				return out
			}
			toks = append(toks, tok{i: readLittleUint(raw[i : i+n]), isInt: true})
			i += n
		case 0x8c: // SHORT_BINUNICODE
			if i >= len(raw) {
				return out
			}
			n := int(raw[i])
			i++
			if i+n > len(raw) {
				return out
			}
			toks = append(toks, tok{s: string(raw[i : i+n]), isStr: true})
			i += n
		case 0x58: // BINUNICODE
			if i+4 > len(raw) {
				return out
			}
			n := int(binary.LittleEndian.Uint32(raw[i : i+4]))
			i += 4
			if i+n > len(raw) {
				return out
			}
			toks = append(toks, tok{s: string(raw[i : i+n]), isStr: true})
			i += n
		case 0x55: // SHORT_BINSTRING
			if i >= len(raw) {
				return out
			}
			n := int(raw[i])
			i++
			if i+n > len(raw) {
				return out
			}
			toks = append(toks, tok{s: string(raw[i : i+n]), isStr: true})
			i += n
		case 0x54: // BINSTRING
			if i+4 > len(raw) {
				return out
			}
			n := int(binary.LittleEndian.Uint32(raw[i : i+4]))
			i += 4
			if i+n > len(raw) {
				return out
			}
			toks = append(toks, tok{s: string(raw[i : i+n]), isStr: true})
			i += n
		case 0x43: // SHORT_BINBYTES
			if i >= len(raw) {
				return out
			}
			n := int(raw[i])
			i++
			if i+n > len(raw) {
				return out
			}
			toks = append(toks, tok{s: string(raw[i : i+n]), isStr: true})
			i += n
		case 0x42: // BINBYTES
			if i+4 > len(raw) {
				return out
			}
			n := int(binary.LittleEndian.Uint32(raw[i : i+4]))
			i += 4
			if i+n > len(raw) {
				return out
			}
			toks = append(toks, tok{s: string(raw[i : i+n]), isStr: true})
			i += n
		case 0x8d: // BINUNICODE8
			if i+8 > len(raw) {
				return out
			}
			n := int(binary.LittleEndian.Uint64(raw[i : i+8]))
			i += 8
			if i+n > len(raw) {
				return out
			}
			toks = append(toks, tok{s: string(raw[i : i+n]), isStr: true})
			i += n
		case 0x8e: // BINBYTES8
			if i+8 > len(raw) {
				return out
			}
			n := int(binary.LittleEndian.Uint64(raw[i : i+8]))
			i += 8
			if i+n > len(raw) {
				return out
			}
			toks = append(toks, tok{s: string(raw[i : i+n]), isStr: true})
			i += n
		case 0x85, 0x86, 0x87, 0x90, 0x75, 0x61, 0x65, 0x73, 0x81:
			// TUPLE1/2/3, ADDITEMS, SETITEMS, APPEND, APPENDS, SETITEM, NEWOBJ
		default:
			// Unknown opcode: can't safely advance variable-length payload; stop.
			goto done
		}
		if op == 0x2e {
			break
		}
	}
done:
	for i := 0; i+3 < len(toks); i++ {
		if !toks[i].isStr {
			continue
		}
		name := toks[i].s
		if !strings.Contains(name, ".") && !strings.Contains(name, "/") {
			continue
		}
		ints := []uint64{}
		for j := i + 1; j < len(toks) && len(ints) < 3; j++ {
			if toks[j].isStr {
				break
			}
			if toks[j].isInt {
				ints = append(ints, toks[j].i)
			}
		}
		if len(ints) >= 2 {
			ent := [3]uint64{ints[0], ints[1], 0}
			if len(ints) >= 3 {
				ent[2] = ints[2]
			}
			out[name] = ent
		}
	}
	return out
}

func readLittleUint(b []byte) uint64 {
	var v uint64
	for i := len(b) - 1; i >= 0; i-- {
		v = (v << 8) | uint64(b[i])
	}
	return v
}

func (r *RPA) Names(prefix string) []string {
	out := []string{}
	for n := range r.Entries {
		if strings.HasPrefix(n, prefix) {
			out = append(out, n)
		}
	}
	sort.Strings(out)
	return out
}

func (r *RPA) Read(name string) ([]byte, error) {
	ent, ok := r.Entries[name]
	if !ok {
		return nil, os.ErrNotExist
	}
	f, err := os.Open(r.Path)
	if err != nil {
		return nil, err
	}
	defer f.Close()
	b := make([]byte, ent[1])
	if _, err := f.ReadAt(b, ent[0]); err != nil && err != io.EOF {
		return nil, err
	}
	return b, nil
}

type Assets struct {
	GameDir       string
	RPA           *RPA
	BGFiles       map[string]string
	BGNames       map[string]bool
	CGFiles       map[string]string
	CGNames       map[string]bool
	MusicFiles    map[string]string
	MusicKeys     map[string]bool
	SFXFiles      map[string]string
	SFXNames      map[string]bool
	AmbFiles      map[string]string
	AmbNames      map[string]bool
	VideoFiles    map[string]string
	BGEntries     []map[string]any
	CGEntries     []map[string]any
	MusicEntries  []map[string]any
	SFXEntries    []map[string]any
	AmbEntries    []map[string]any
	VideoEntries  []map[string]any
	SpriteNames   map[string]bool
	SpriteEntries []map[string]any
	Sprites       map[string]map[string]map[string]map[string]string // tag->dir->pose->attr->path
	TagLabels     map[string]string
	ImageGroups   map[string][]map[string]string
}

func loadAssets(gameDir string) (*Assets, error) {
	a := &Assets{GameDir: gameDir, RPA: openRPA(filepath.Join(gameDir, "game", "archive.rpa"))}
	a.BGFiles, a.BGNames = map[string]string{}, map[string]bool{}
	a.CGFiles, a.CGNames = map[string]string{}, map[string]bool{}
	a.MusicFiles, a.MusicKeys = map[string]string{}, map[string]bool{}
	a.SFXFiles, a.SFXNames = map[string]string{}, map[string]bool{}
	a.AmbFiles, a.AmbNames = map[string]string{}, map[string]bool{}
	a.VideoFiles = map[string]string{}
	a.SpriteNames = map[string]bool{}
	a.Sprites = map[string]map[string]map[string]map[string]string{}
	a.TagLabels = map[string]string{"cs": "Виола", "dv": "Алиса", "el": "Электроник", "mi": "Мику", "mt": "Ольга", "mz": "Женя", "pi": "Пионер", "sh": "Шурик", "sl": "Славя", "un": "Лена", "us": "Ульяна", "uv": "Юля"}
	a.ImageGroups = map[string][]map[string]string{}
	a.indexArchive()
	a.indexSprites()
	a.buildEntries()
	return a, nil
}

func (a *Assets) indexArchive() {
	for _, name := range a.RPA.Names("images/bg/") {
		if !imageExts[lowerExt(name)] {
			continue
		}
		stem := strings.TrimSuffix(filepath.Base(name), filepath.Ext(name))
		a.BGFiles[stem] = name
	}
	for _, name := range a.RPA.Names("images/cg/") {
		if !imageExts[lowerExt(name)] {
			continue
		}
		stem := strings.TrimSuffix(filepath.Base(name), filepath.Ext(name))
		a.CGFiles[stem] = name
	}
	for _, name := range a.RPA.Names("sound/music/") {
		if !audioExts[lowerExt(name)] {
			continue
		}
		stem := strings.TrimSuffix(filepath.Base(name), filepath.Ext(name))
		a.MusicFiles[stem] = name
	}
	for _, name := range a.RPA.Names("sound/sfx/") {
		if !audioExts[lowerExt(name)] {
			continue
		}
		stem := strings.TrimSuffix(filepath.Base(name), filepath.Ext(name))
		a.SFXFiles["sfx_"+stem] = name
	}
	for _, name := range a.RPA.Names("sound/ambiences/") {
		if !audioExts[lowerExt(name)] {
			continue
		}
		stem := strings.TrimSuffix(filepath.Base(name), filepath.Ext(name))
		a.AmbFiles["ambience_"+stem] = name
	}
	for name := range a.RPA.Entries {
		if videoExts[lowerExt(name)] {
			a.VideoFiles[filepath.Base(name)] = name
		}
	}
	for _, name := range a.RPA.Names("images/") {
		if !imageExts[lowerExt(name)] {
			continue
		}
		parts := strings.Split(name, "/")
		if len(parts) < 3 || parts[1] == "sprites" {
			continue
		}
		group := parts[1]
		a.ImageGroups[group] = append(a.ImageGroups[group], map[string]string{"key": strings.Join(parts[2:], "/"), "path": name, "name": filepath.Base(name)})
	}
	for k := range a.ImageGroups {
		sort.Slice(a.ImageGroups[k], func(i, j int) bool { return a.ImageGroups[k][i]["key"] < a.ImageGroups[k][j]["key"] })
	}
}

func (a *Assets) indexSprites() {
	re := regexp.MustCompile(`^([^_]+)_(\d+)_(.+)\.png$`)
	for _, name := range a.RPA.Names("images/sprites/") {
		parts := strings.Split(name, "/")
		if len(parts) != 5 {
			continue
		}
		dir, tag, fn := parts[2], parts[3], parts[4]
		m := re.FindStringSubmatch(fn)
		if len(m) != 4 {
			continue
		}
		pose, attr := m[2], m[3]
		if _, ok := a.Sprites[tag]; !ok {
			a.Sprites[tag] = map[string]map[string]map[string]string{}
		}
		if _, ok := a.Sprites[tag][dir]; !ok {
			a.Sprites[tag][dir] = map[string]map[string]string{}
		}
		if _, ok := a.Sprites[tag][dir][pose]; !ok {
			a.Sprites[tag][dir][pose] = map[string]string{}
		}
		a.Sprites[tag][dir][pose][attr] = name
	}
	// infer sprite names from available attrs
	for tag, dirs := range a.Sprites {
		normal := dirs["normal"]
		for _, poseMap := range normal {
			attrs := []string{}
			for attr := range poseMap {
				if attr != "body" {
					attrs = append(attrs, attr)
				}
			}
			sort.Strings(attrs)
			for _, attr := range attrs {
				a.SpriteNames[tag+" "+attr] = true
			}
		}
	}
}

func (a *Assets) buildEntries() {
	for _, k := range sortedMapKeys(a.BGFiles) {
		a.BGNames[k] = true
		a.BGEntries = append(a.BGEntries, map[string]any{"key": k, "path": a.BGFiles[k]})
	}
	for _, k := range sortedMapKeys(a.CGFiles) {
		a.CGNames[k] = true
		a.CGEntries = append(a.CGEntries, map[string]any{"key": k, "path": a.CGFiles[k]})
	}
	for _, k := range sortedMapKeys(a.MusicFiles) {
		a.MusicKeys[k] = true
		a.MusicEntries = append(a.MusicEntries, map[string]any{"key": k, "path": a.MusicFiles[k], "desc": ""})
	}
	for _, k := range sortedMapKeys(a.SFXFiles) {
		a.SFXNames[k] = true
		a.SFXEntries = append(a.SFXEntries, map[string]any{"name": k, "path": a.SFXFiles[k], "desc": ""})
	}
	for _, k := range sortedMapKeys(a.AmbFiles) {
		a.AmbNames[k] = true
		a.AmbEntries = append(a.AmbEntries, map[string]any{"name": k, "path": a.AmbFiles[k], "desc": ""})
	}
	for _, name := range sortedMapKeys(a.VideoFiles) {
		p := a.VideoFiles[name]
		a.VideoEntries = append(a.VideoEntries, map[string]any{"key": name, "name": filepath.Base(p), "desc": "", "path": p})
	}
	for _, n := range sortedMapKeysBool(a.SpriteNames) {
		a.SpriteEntries = append(a.SpriteEntries, map[string]any{"name": n, "desc": ""})
	}
	a.ImageGroups["bg"] = nil
	for _, e := range a.BGEntries {
		a.ImageGroups["bg"] = append(a.ImageGroups["bg"], map[string]string{"key": fmt.Sprint(e["key"]), "path": fmt.Sprint(e["path"]), "name": fmt.Sprint(e["key"])})
	}
	a.ImageGroups["cg"] = nil
	for _, e := range a.CGEntries {
		a.ImageGroups["cg"] = append(a.ImageGroups["cg"], map[string]string{"key": fmt.Sprint(e["key"]), "path": fmt.Sprint(e["path"]), "name": fmt.Sprint(e["key"])})
	}
}

func sortedMapKeysBool(m map[string]bool) []string {
	out := make([]string, 0, len(m))
	for k, v := range m {
		if v {
			out = append(out, k)
		}
	}
	sort.Strings(out)
	return out
}

func (a *Assets) catalog(cfg Config) map[string]any {
	return map[string]any{
		"game_ok": validateGameDir(cfg.GameDir), "game_dir": cfg.GameDir,
		"backgrounds": a.BGEntries, "cg": a.CGEntries, "images": a.ImageGroups,
		"sprites": a.spriteCatalog(), "sprite_entries": a.SpriteEntries,
		"music": a.MusicEntries, "sfx": a.SFXEntries, "ambience": a.AmbEntries, "videos": a.VideoEntries,
		"counts": map[string]int{"backgrounds": len(a.BGFiles), "cg": len(a.CGFiles), "images": countImageGroups(a.ImageGroups), "sprites": len(a.SpriteEntries), "music": len(a.MusicFiles), "sfx": len(a.SFXFiles), "ambience": len(a.AmbFiles), "videos": len(a.VideoFiles)},
	}
}

func countImageGroups(m map[string][]map[string]string) int {
	n := 0
	for _, v := range m {
		n += len(v)
	}
	return n
}

func (a *Assets) spriteCatalog() []map[string]any {
	out := []map[string]any{}
	for _, tag := range sortedMapKeys(a.Sprites) {
		dirs := a.Sprites[tag]
		attrs := map[string]bool{}
		for _, poseMap := range dirs["normal"] {
			for attr := range poseMap {
				if attr != "body" {
					attrs[attr] = true
				}
			}
		}
		names := []string{}
		for n := range a.SpriteNames {
			if strings.HasPrefix(n, tag+" ") {
				names = append(names, n)
			}
		}
		sort.Strings(names)
		var sample any
		if len(names) > 0 {
			sample = names[0]
		} else {
			sample = nil
		}
		out = append(out, map[string]any{"tag": tag, "label": a.TagLabels[tag], "attrs": sortedMapKeysBool(attrs), "directions": sortedMapKeys(dirs), "sample": sample, "poses": posesByDir(dirs)})
	}
	return out
}

func posesByDir(dirs map[string]map[string]map[string]string) map[string][]string {
	out := map[string][]string{}
	for dir, poses := range dirs {
		out[dir] = sortedMapKeys(poses)
	}
	return out
}

func (a *Assets) resolveSprite(name string) (map[string]any, []string) {
	name = strings.TrimSpace(name)
	if name == "" {
		return nil, nil
	}
	tokens := strings.Fields(name)
	tag := tokens[0]
	direction := "normal"
	attrs := []string{}
	for _, t := range tokens[1:] {
		if t == "close" || t == "far" {
			direction = t
			continue
		}
		if t == "at" {
			continue
		}
		attrs = append(attrs, t)
	}
	variants := a.Sprites[tag][direction]
	if len(variants) == 0 {
		return nil, nil
	}
	// pick pose with max attr matches
	bestPose := ""
	bestMatched := -1
	for pose, files := range variants {
		matched := 0
		for _, at := range attrs {
			if _, ok := files[at]; ok {
				matched++
			}
		}
		if matched > bestMatched {
			bestMatched = matched
			bestPose = pose
		}
	}
	files := variants[bestPose]
	layers := []string{}
	if p, ok := files["body"]; ok {
		layers = append(layers, p)
	}
	for _, at := range attrs {
		if p, ok := files[at]; ok && at != "body" {
			layers = append(layers, p)
		}
	}
	if len(layers) == 0 {
		for _, p := range files {
			layers = append(layers, p)
			break
		}
	}
	spec := map[string]any{"kind": "base", "name": name, "tag": tag, "direction": direction, "pose": bestPose, "missing": []string{}, "layers": layers, "w": 900, "h": 1080}
	return spec, layers
}

func (a *Assets) renderSpritePNG(name string) ([]byte, error) {
	_, layers := a.resolveSprite(name)
	if len(layers) == 0 {
		return nil, fmt.Errorf("не найдено")
	}
	var imgs []image.Image
	for _, p := range layers {
		b, err := a.RPA.Read(p)
		if err != nil {
			continue
		}
		img, _, err := image.Decode(bytes.NewReader(b))
		if err != nil {
			continue
		}
		imgs = append(imgs, img)
	}
	if len(imgs) == 0 {
		return nil, fmt.Errorf("не удалось собрать спрайт")
	}
	// composite
	bounds := imgs[0].Bounds()
	dst := image.NewRGBA(bounds)
	for _, img := range imgs {
		drawOver(dst, img)
	}
	var out bytes.Buffer
	if err := png.Encode(&out, dst); err != nil {
		return nil, err
	}
	return out.Bytes(), nil
}

func drawOver(dst *image.RGBA, src image.Image) {
	b := dst.Bounds()
	sb := src.Bounds()
	minX := b.Min.X
	minY := b.Min.Y
	maxX := b.Max.X
	maxY := b.Max.Y
	for y := minY; y < maxY; y++ {
		sy := sb.Min.Y + (y - minY)
		if sy < sb.Min.Y || sy >= sb.Max.Y {
			continue
		}
		for x := minX; x < maxX; x++ {
			sx := sb.Min.X + (x - minX)
			if sx < sb.Min.X || sx >= sb.Max.X {
				continue
			}
			sr, sg, sbc, sa := src.At(sx, sy).RGBA()
			if sa == 0 {
				continue
			}
			dr, dg, db, da := dst.At(x, y).RGBA()
			// premultiplied-ish blend
			invA := 0xffff - sa
			outR := sr + (dr*invA)/0xffff
			outG := sg + (dg*invA)/0xffff
			outB := sbc + (db*invA)/0xffff
			outA := sa + (da*invA)/0xffff
			off := dst.PixOffset(x, y)
			dst.Pix[off+0] = uint8(outR >> 8)
			dst.Pix[off+1] = uint8(outG >> 8)
			dst.Pix[off+2] = uint8(outB >> 8)
			dst.Pix[off+3] = uint8(outA >> 8)
		}
	}
}

func makeThumb(data []byte, width int) ([]byte, string, error) {
	img, format, err := image.Decode(bytes.NewReader(data))
	if err != nil {
		return nil, "", err
	}
	b := img.Bounds()
	w := b.Dx()
	h := b.Dy()
	if w <= 0 || h <= 0 {
		return nil, "", fmt.Errorf("bad image")
	}
	if width <= 0 {
		width = 240
	}
	if width > w {
		width = w
	}
	nh := max(1, h*width/w)
	dst := image.NewRGBA(image.Rect(0, 0, width, nh))
	// nearest-neighbor scale (stdlib-only, no deps)
	for y := 0; y < nh; y++ {
		sy := b.Min.Y + y*h/nh
		for x := 0; x < width; x++ {
			sx := b.Min.X + x*w/width
			r, g, bb, a := img.At(sx, sy).RGBA()
			off := dst.PixOffset(x, y)
			dst.Pix[off+0] = uint8(r >> 8)
			dst.Pix[off+1] = uint8(g >> 8)
			dst.Pix[off+2] = uint8(bb >> 8)
			dst.Pix[off+3] = uint8(a >> 8)
		}
	}
	var out bytes.Buffer
	if format == "jpeg" || format == "jpg" {
		if err := jpeg.Encode(&out, dst, &jpeg.Options{Quality: 82}); err != nil {
			return nil, "", err
		}
		return out.Bytes(), "image/jpeg", nil
	}
	if err := png.Encode(&out, dst); err != nil {
		return nil, "", err
	}
	return out.Bytes(), "image/png", nil
}

func (a *App) serveAsset(w http.ResponseWriter, r *http.Request) {
	q := r.URL.Query()
	endpoint := r.URL.Path
	src := q.Get("src")
	if src == "" {
		src = "base"
	}
	rel := q.Get("path")
	project := q.Get("project")
	width, _ := strconv.Atoi(q.Get("w"))
	if width <= 0 {
		width = 240
	}
	assets, err := a.getAssets()
	if err != nil {
		writeErr(w, 500, err.Error())
		return
	}

	if endpoint == "/api/sprite" {
		name := strings.TrimSpace(q.Get("name"))
		projectPath := ""
		if project != "" {
			projectPath, _ = projectByName(a.getConfig(), project)
		}
		if projectPath != "" {
			meta := projectMeta(projectPath, assets)
			aliases, _ := meta["aliases"].(map[string]string)
			if aliases != nil {
				if ap, ok := aliases[name]; ok {
					p, err := safeJoin(filepath.Join(projectPath, "game"), ap)
					if err == nil {
						b, err := os.ReadFile(p)
						if err == nil {
							writeBytes(w, 200, fileMIME(p), b, true)
							return
						}
					}
				}
			}
		}
		png, err := assets.renderSpritePNG(name)
		if err != nil {
			writeErr(w, 404, "неизвестный спрайт «"+name+"»")
			return
		}
		writeBytes(w, 200, "image/png", png, true)
		return
	}
	if endpoint == "/api/video-thumb" {
		a.serveVideoThumb(w, r)
		return
	}

	mimeType := fileMIME(rel)
	var data []byte
	if src == "project" {
		projectPath, err := projectByName(a.getConfig(), project)
		if err != nil {
			writeErr(w, 404, "проект не найден")
			return
		}
		p, err := safeJoin(projectPath, rel)
		if err != nil {
			writeErr(w, 400, err.Error())
			return
		}
		if !fileExists(p) {
			p, err = safeJoin(filepath.Join(projectPath, "game"), rel)
			if err != nil {
				writeErr(w, 400, err.Error())
				return
			}
		}
		if !fileExists(p) {
			writeErr(w, 404, "не найдено: "+rel)
			return
		}
		if endpoint == "/api/raw" && videoExts[lowerExt(p)] {
			http.ServeFile(w, r, p)
			return
		}
		data, err = os.ReadFile(p)
		if err != nil {
			writeErr(w, 404, err.Error())
			return
		}
	} else if src == "base" {
		b, err := assets.RPA.Read(rel)
		if err != nil {
			writeErr(w, 404, "не найдено: "+rel)
			return
		}
		data = b
	} else {
		writeErr(w, 400, "неизвестный источник")
		return
	}
	if endpoint == "/api/thumb" {
		out, m, err := makeThumb(data, width)
		if err != nil {
			// fallback to raw bytes
			writeBytes(w, 200, mimeType, data, true)
			return
		}
		writeBytes(w, 200, m, out, true)
		return
	}
	w.Header().Set("Accept-Ranges", "bytes")
	writeBytes(w, 200, mimeType, data, true)
}

func (a *App) serveVideoThumb(w http.ResponseWriter, r *http.Request) {
	// stdlib-only: no ffmpeg dependency; return 415 so frontend can fallback icon.
	writeErr(w, 415, "превью видео недоступно")
}
