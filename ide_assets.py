# -*- coding: utf-8 -*-
"""Ассеты Everlasting Summer для BL Mod IDE.

Всё берётся из самой игры:
  * картинки и звуки — из game/archive.rpa (RPA-3.0);
  * имена фонов, CG, спрайтов и ключи музыки — из .rpyc/.rpy самой игры.

Никаких внешних шпаргалок и папок «для мододела» не требуется.
"""
import hashlib
import io
import json
import os
import pickle
import pickletools
import re
import shutil
import struct
import subprocess
import threading
import zlib
from pathlib import Path

from PIL import Image

IMAGE_EXTS = {".png", ".jpg", ".jpeg", ".webp", ".gif", ".bmp"}
AUDIO_EXTS = {".ogg", ".mp3", ".wav", ".opus", ".flac"}
VIDEO_EXTS = {".webm", ".mp4", ".mkv", ".ogv", ".mov", ".avi", ".m4v"}

if os.name == "nt":
    _CACHE_HOME = Path(os.environ.get("LOCALAPPDATA") or Path.home())
else:
    _CACHE_HOME = Path(os.environ.get("XDG_CACHE_HOME") or (Path.home() / ".cache"))
CACHE_DIR = _CACHE_HOME / "bl-mod-ide"
CACHE_DIR.mkdir(parents=True, exist_ok=True)

# Геометрия спрайтов в базовой игре.
SPRITE_SIZES = {"normal": (900, 1080), "close": (1050, 1080), "far": (630, 1080)}
POSITIONS = {"left": 0.28, "center": 0.5, "right": 0.72}

# Подписи персонажей. Имена тегов — часть игры, а не внешний справочник.
KNOWN_TAGS = {
    "cs": "Виола", "dv": "Алиса", "el": "Электроник", "mi": "Мику",
    "mt": "Ольга", "mz": "Женя", "pi": "Пионер", "sh": "Шурик",
    "sl": "Славя", "un": "Лена", "us": "Ульяна", "uv": "Юля",
}

_OUTFITS = {"pioneer", "pioneer2", "dress", "sport", "swim", "coat"}


def safe_join(root, rel):
    root = Path(root).resolve()
    p = (root / rel).resolve()
    if p != root and root not in p.parents:
        raise ValueError("path escapes root")
    return p


class Rpa:
    """Минимальный читатель Ren'Py RPA-3.0."""

    def __init__(self, path):
        self.path = Path(path)
        self.entries = {}
        self._lock = threading.Lock()
        if not self.path.is_file():
            return
        with open(self.path, "rb") as f:
            head = f.read(40)
            if not head.startswith(b"RPA-3.0 "):
                return
            offset = int(head[8:24], 16)
            key = int(head[25:33], 16)
            f.seek(offset)
            index = pickle.loads(zlib.decompress(f.read()))
        for name, lst in index.items():
            if not lst:
                continue
            off, dlen = lst[0][0] ^ key, lst[0][1] ^ key
            self.entries[name] = (off, dlen)

    def names(self, prefix=""):
        return sorted(n for n in self.entries if n.startswith(prefix))

    def read(self, name):
        ent = self.entries.get(name)
        if not ent:
            return None
        off, dlen = ent
        with self._lock, open(self.path, "rb") as f:
            f.seek(off)
            return f.read(dlen)


# ------------------------------------------------------------------- .rpyc

def rpyc_strings(path):
    """Достаёт строки из скомпилированного Ren'Py-файла (RPC2 + pickle).

    Полноценно распаковывать AST не нужно: имена картинок и ключи музыки
    лежат в текстовых константах, а порядок опкодов pickle стабилен.
    """
    try:
        data = Path(path).read_bytes()
    except OSError:
        return []
    if not data.startswith(b"RENPY RPC2"):
        return []
    pos = 10
    while pos + 12 <= len(data):
        try:
            slot, start, length = struct.unpack("<III", data[pos:pos + 12])
        except struct.error:
            return []
        pos += 12
        if slot == 0:
            break
        try:
            raw = zlib.decompress(data[start:start + length])
        except zlib.error:
            continue
        out = []
        try:
            for op, arg, _ in pickletools.genops(raw):
                if op.name in ("BINUNICODE", "SHORT_BINUNICODE", "UNICODE",
                               "BINSTRING", "SHORT_BINSTRING"):
                    if isinstance(arg, bytes):
                        try:
                            out.append(arg.decode("utf-8", "replace"))
                        except Exception:
                            continue
                    elif isinstance(arg, str):
                        out.append(arg)
        except Exception:
            pass
        return out
    return []


def game_script_strings(game_dir):
    """Строки из верхнеуровневых скриптов игры (или .rpy, если они есть)."""
    gd = Path(game_dir) / "game"
    if not gd.is_dir():
        return []
    out = []
    for p in sorted(gd.glob("*.rpyc")):
        out.extend(rpyc_strings(p))
    for p in sorted(gd.glob("*.rpy")):
        try:
            out.append(p.read_text(encoding="utf-8", errors="replace"))
        except OSError:
            pass
    return out


_META_STRINGS = {
    "version", "key", "unlocked", "name", "next", "priority", "linenumber",
    "filename", "block", "code", "eval", "atl", "imgname",
}
_TOKEN_RE = re.compile(r"^[a-z][a-z0-9_]*$")


def _skip_meta(strings, i):
    while i < len(strings):
        s = strings[i]
        if (s in _META_STRINGS
                or s.startswith(("game/", "renpy.", "im.", "ConditionSwitch(", '"images/'))
                or s.endswith(".rpy")):
            i += 1
            continue
        break
    return i


def parse_image_decls(strings, kind):
    """[(имя без префикса kind, путь в архиве)] из строк .rpyc."""
    out, seen = [], set()
    prefix = f'"images/{kind}/'
    for i, s in enumerate(strings):
        if not isinstance(s, str) or not s.startswith(prefix):
            continue
        rel = s.strip('"')
        j = _skip_meta(strings, i + 1)
        parts = []
        while j < len(strings) and _TOKEN_RE.match(strings[j]) and strings[j] not in _META_STRINGS:
            parts.append(strings[j])
            j += 1
        if not parts or parts[0] != kind:
            continue
        name = " ".join(parts[1:])
        if not name or name in seen:
            continue
        seen.add(name)
        out.append((name, rel))
    return out


def parse_sprite_decls(strings, valid_tags):
    """Точные имена спрайтов, объявленные в sprites.rpyc."""
    names = set()
    for i, s in enumerate(strings):
        if not isinstance(s, str) or not s.startswith("ConditionSwitch("):
            continue
        j = _skip_meta(strings, i + 1)
        parts = []
        while j < len(strings) and _TOKEN_RE.match(strings[j]) and strings[j] not in _META_STRINGS:
            parts.append(strings[j])
            j += 1
        if len(parts) >= 2 and parts[0] in valid_tags:
            names.add(" ".join(parts))
    return names


def parse_audio_decls(strings):
    text = "\n".join(s for s in strings if isinstance(s, str))
    music, sfx, amb = {}, {}, {}
    for key, path in re.findall(
            r'music_list\[\s*["\']([^"\']+)["\']\s*\]\s*=\s*["\']([^"\']+)["\']', text):
        music[key] = path
    for name, path in re.findall(
            r'(?m)^\s*(sfx_\w+)\s*=\s*["\']([^"\']+\.(?:ogg|mp3|wav|opus|flac))["\']', text):
        sfx[name] = path
    for name, path in re.findall(
            r'(?m)^\s*(ambience_\w+)\s*=\s*["\']([^"\']+\.(?:ogg|mp3|wav|opus|flac))["\']', text):
        amb[name] = path
    return music, sfx, amb


def _dragged(paths, prefixes, exts):
    out = {}
    for name in paths:
        suffix = Path(name).suffix.lower()
        if suffix not in exts:
            continue
        for prefix in prefixes:
            if name.startswith(prefix):
                out.setdefault(Path(name).stem, name)
                break
    return out


# ------------------------------------------------------------ базовые ассеты

class BaseAssets:
    """Каталог базовой игры: RPA + имена из её же скриптов."""

    def __init__(self, game_dir):
        self.game_dir = Path(game_dir)
        self.rpa = Rpa(self.game_dir / "game" / "archive.rpa")

        self.sprites = {}          # tag -> direction -> pose -> attr -> (path, size)
        self.sprite_names = set()
        self.sprite_entries = []
        self.tag_labels = dict(KNOWN_TAGS)
        self.bg_files = {}         # key -> rpa path
        self.bg_names = set()
        self.bg_entries = []
        self.cg_files = {}         # key -> rpa path
        self.cg_names = set()
        self.cg_entries = []
        self.image_groups = {}     # группа images/<group>/ -> [{"key", "path", "name"}]
        self.music_keys = set()
        self.music_entries = []
        self.music_files = {}      # key -> rpa path
        self.sfx_names = set()
        self.sfx_entries = []
        self.sfx_files = {}        # "sfx_x" -> rpa path
        self.amb_names = set()
        self.amb_entries = []
        self.amb_files = {}        # "ambience_x" -> rpa path
        self.video_files = {}      # имя файла -> rpa path
        self.video_entries = []
        self._load()

    # ---------- загрузка ----------
    def _load(self):
        # 1. Файлы в архиве.
        self.bg_files = _dragged(self.rpa.names("images/bg/"), ("images/bg/",), IMAGE_EXTS)
        self.cg_files = _dragged(self.rpa.names("images/cg/"), ("images/cg/",), IMAGE_EXTS)
        for name in self.rpa.names("sound/music/"):
            if Path(name).suffix.lower() in AUDIO_EXTS:
                self.music_files.setdefault(Path(name).stem, name)
        for name in self.rpa.names("sound/sfx/"):
            if Path(name).suffix.lower() in AUDIO_EXTS:
                self.sfx_files.setdefault("sfx_" + Path(name).stem, name)
        for name in self.rpa.names("sound/ambiences/"):
            if Path(name).suffix.lower() in AUDIO_EXTS:
                self.amb_files.setdefault("ambience_" + Path(name).stem, name)
        for name in self.rpa.names(""):
            if Path(name).suffix.lower() in VIDEO_EXTS:
                self.video_files.setdefault(Path(name).name, name)

        # 2. Имена из скриптов игры.
        strings = game_script_strings(self.game_dir)
        bg_decls = parse_image_decls(strings, "bg")
        cg_decls = parse_image_decls(strings, "cg")
        music_decls, sfx_decls, amb_decls = parse_audio_decls(strings)

        # 3. Спрайты из архива (для сборки слоёв).
        for name in self.rpa.names("images/sprites/"):
            if not name.endswith(".png"):
                continue
            parts = name.split("/")
            if len(parts) != 5:
                continue
            _, _, direction, tag, fn = parts
            m = re.match(rf"^{re.escape(tag)}_(\d+)_(.+)\.png$", fn)
            if not m:
                continue
            pose, attr = m.group(1), m.group(2)
            self.sprites.setdefault(tag, {}).setdefault(direction, {}) \
                .setdefault(pose, {})[attr] = (name, self.rpa.entries[name][1])

        valid_tags = set(self.sprites) | set(KNOWN_TAGS)
        self.sprite_names = parse_sprite_decls(strings, valid_tags)
        if not self.sprite_names:
            self.sprite_names = self._fallback_sprite_names()

        # 4. Собираем каталоги.
        self.bg_entries = self._image_entries(bg_decls, self.bg_files, "bg")
        self.cg_entries = self._image_entries(cg_decls, self.cg_files, "cg")
        self.bg_names = {e["key"] for e in self.bg_entries}
        self.cg_names = {e["key"] for e in self.cg_entries}
        self.bg_files = {e["key"]: e["path"] for e in self.bg_entries if e["path"]}
        self.cg_files = {e["key"]: e["path"] for e in self.cg_entries if e["path"]}

        self.music_files = self._audio_files(music_decls, self.music_files)
        self.sfx_files = self._audio_files(sfx_decls, self.sfx_files)
        self.amb_files = self._audio_files(amb_decls, self.amb_files)
        self.music_keys = set(self.music_files)
        self.sfx_names = set(self.sfx_files)
        self.amb_names = set(self.amb_files)

        self.music_entries = [{"key": k, "desc": ""} for k in sorted(self.music_files)]
        self.sfx_entries = [{"name": k, "desc": ""} for k in sorted(self.sfx_files)]
        self.amb_entries = [{"name": k, "desc": ""} for k in sorted(self.amb_files)]
        self.sprite_entries = [{"name": n, "desc": ""} for n in sorted(self.sprite_names)]
        self.video_entries = [
            {"key": name, "name": Path(name).name, "desc": "", "path": name}
            for name in sorted(self.video_files.values())
        ]

        # 5. Все картинки архива по категориям (gui, avatars, cards, maps, …).
        self.image_groups = self._build_image_groups()
        self.image_groups["bg"] = [
            {"key": e["key"], "path": e["path"], "name": e["key"]}
            for e in self.bg_entries
        ]
        self.image_groups["cg"] = [
            {"key": e["key"], "path": e["path"], "name": e["key"]}
            for e in self.cg_entries
        ]

        # подписи персонажей из известных тегов
        for e in self.sprite_entries:
            tag = e["name"].split()[0]
            if tag not in self.tag_labels and tag in self.sprites:
                self.tag_labels[tag] = tag

    def _image_entries(self, decls, files_by_stem, kind):
        out, seen = [], set()
        for name, rel in decls:
            if name in seen:
                continue
            seen.add(name)
            if rel not in self.rpa.entries:
                rel = files_by_stem.get(name) or files_by_stem.get(name.split()[-1])
                if rel and rel not in self.rpa.entries:
                    rel = None
            out.append({"key": name, "desc": "", "path": rel})
        # файлы, которых нет в объявлениях (на всякий случай)
        for stem, rel in files_by_stem.items():
            if stem not in seen:
                seen.add(stem)
                out.append({"key": stem, "desc": "", "path": rel})
        out.sort(key=lambda e: e["key"])
        return out

    def _build_image_groups(self):
        groups = {}
        for name in self.rpa.names("images/"):
            if Path(name).suffix.lower() not in IMAGE_EXTS:
                continue
            parts = name.split("/")
            if len(parts) < 3:
                continue
            group = parts[1]
            if group == "sprites":
                continue
            key = "/".join(parts[2:])
            groups.setdefault(group, []).append({
                "key": key, "path": name, "name": Path(key).name,
            })
        for entries in groups.values():
            entries.sort(key=lambda e: e["key"])
        return groups

    @staticmethod
    def _audio_files(decls, fallback):
        paths = dict(fallback)
        for key, rel in decls.items():
            paths[key] = rel if rel else paths.get(key)
        return {k: v for k, v in paths.items() if v}

    def _fallback_sprite_names(self):
        names = set()
        for tag, dirs in self.sprites.items():
            for direction, poses in dirs.items():
                suffix = "" if direction == "normal" else " " + direction
                for pose, files in poses.items():
                    attrs = [a for a in files if a != "body"]
                    if "body" not in files:
                        for a in attrs:
                            names.add(f"{tag} {a}{suffix}")
                        continue
                    outfits = [a for a in attrs if a in _OUTFITS]
                    faces = [a for a in attrs if a not in _OUTFITS]
                    for face in faces:
                        names.add(f"{tag} {face}{suffix}")
                        for outfit in outfits:
                            names.add(f"{tag} {face} {outfit}{suffix}")
        return names

    # ---------- фоны / звук ----------
    def bg_path(self, key):
        return self.bg_files.get((key or "").strip())

    def cg_path(self, key):
        return self.cg_files.get((key or "").strip())

    def audio_path(self, kind, name):
        name = (name or "").strip()
        if kind == "music":
            return self.music_files.get(name)
        if kind == "sfx":
            return self.sfx_files.get(name)
        if kind == "ambience":
            return self.amb_files.get(name)
        return None

    # ---------- спрайты ----------
    def sprite_catalog(self):
        """Данные для панели ассетов: персонажи, направления, эмоции."""
        tags = sorted(set(self.sprites) | {n.split()[0] for n in self.sprite_names})
        out = []
        for tag in tags:
            dirs = self.sprites.get(tag, {})
            normal = dirs.get("normal", {})
            attrs = set()
            for poses in normal.values():
                attrs |= set(poses) - {"body"}
            names = [n for n in self.sprite_names if n.split()[0] == tag]
            plain = [n for n in names if not n.endswith((" close", " far"))]
            sample = (plain or names or [None])[0]
            out.append({
                "tag": tag,
                "label": self.tag_labels.get(tag, tag),
                "attrs": sorted(attrs),
                "directions": sorted(dirs),
                "sample": sample,
                "poses": {d: sorted(ps) for d, ps in dirs.items()},
            })
        return out

    def resolve_sprite(self, name):
        """Собирает слои для show <name> из файлов базовой игры."""
        name = (name or "").strip()
        if not name:
            return None
        tokens = name.split()
        tag = tokens[0]
        direction = "normal"
        if "close" in tokens:
            direction = "close"
        elif "far" in tokens:
            direction = "far"
        attrs = [t for t in tokens[1:] if t not in ("close", "far", "at")]
        variants = self.sprites.get(tag, {}).get(direction, {})
        if not variants:
            return None

        best = None
        for pose, files in variants.items():
            matched = [a for a in attrs if a in files]
            missing = [a for a in attrs if a not in files]
            score = (not missing, len(matched), -int(pose) if pose.isdigit() else 0)
            if best is None or score > best[0]:
                best = (score, pose, files, matched, missing)

        if best is None:
            return None
        _, pose, files, matched, missing = best

        if "body" in files:
            layers = [files["body"]]
            rest = [a for a in matched if a != "body"]
            rest.sort(key=lambda a: -files[a][1])  # одежда крупнее лица
            layers += [files[a] for a in rest]
        else:
            # цельная картинка без слоёв: берём наиболее подходящий вариант
            pick = next((a for a in matched if a in _OUTFITS), None)
            if pick is None:
                pick = next((a for a in files if any(t in a for t in attrs)), None)
            if pick is None:
                pick = matched[0] if matched else sorted(files)[0]
            layers = [files[pick]]
            missing = [a for a in attrs if a not in files]
        w, h = SPRITE_SIZES.get(direction, (900, 1080))
        return {
            "kind": "base",
            "name": name,
            "tag": tag,
            "direction": direction,
            "pose": pose,
            "missing": missing,
            "layers": [{"src": "base", "path": x[0]} for x in layers],
            "w": w,
            "h": h,
        }


# ------------------------------------------------------------------ превью

def _open_image(data):
    im = Image.open(io.BytesIO(data))
    im.load()
    return im


def make_thumb(data, width=240):
    im = _open_image(data)
    im.thumbnail((width, width), Image.LANCZOS)
    buf = io.BytesIO()
    if im.mode in ("RGBA", "LA", "P"):
        im = im.convert("RGBA")
        im.save(buf, format="PNG", optimize=True)
        return buf.getvalue(), "image/png"
    im = im.convert("RGB")
    im.save(buf, format="JPEG", quality=82, optimize=True)
    return buf.getvalue(), "image/jpeg"


def composite_layers(layers, w, h, width=None):
    """layers: [bytes]; все масштабируются под (w,h)."""
    canvas = Image.new("RGBA", (w, h), (0, 0, 0, 0))
    for data in layers:
        im = _open_image(data).convert("RGBA")
        if im.size != (w, h):
            im = im.resize((w, h), Image.LANCZOS)
        canvas.alpha_composite(im)
    if width and width < w:
        nh = max(1, round(h * width / w))
        canvas = canvas.resize((width, nh), Image.LANCZOS)
    buf = io.BytesIO()
    canvas.save(buf, format="PNG", optimize=True)
    return buf.getvalue(), "image/png"


def render_sprite_png(assets, name, width=None):
    """Собирает спрайт в один PNG (для импорта в проект)."""
    spec = assets.resolve_sprite(name)
    if not spec:
        return None
    layers = [assets.rpa.read(layer["path"]) for layer in spec["layers"]]
    layers = [x for x in layers if x]
    if not layers:
        return None
    data, _ = composite_layers(layers, spec["w"], spec["h"], width)
    return data


def video_thumb(path, width=320, at=0.5):
    """Кадр из видео через ffmpeg. None, если ffmpeg нет или файл не читается."""
    ffmpeg = shutil.which("ffmpeg")
    if not ffmpeg:
        return None
    try:
        proc = subprocess.run(
            [ffmpeg, "-v", "error", "-ss", f"{max(0.0, float(at)):.2f}",
             "-i", str(path), "-frames:v", "1",
             "-vf", f"scale={max(64, int(width))}:-1",
             "-f", "image2pipe", "-vcodec", "png", "-"],
            capture_output=True, timeout=25,
        )
    except (OSError, subprocess.TimeoutExpired, ValueError):
        return None
    if proc.returncode != 0 or not proc.stdout.startswith(b"\x89PNG"):
        return None
    return proc.stdout, "image/png"


def _digest(key):
    return hashlib.sha1(str(key).encode("utf-8", "replace")).hexdigest()


def cached(key, builder, ext=".bin"):
    """Кэш бинарных ответов на диске."""
    path = CACHE_DIR / "thumbs" / (_digest(key) + ext)
    meta = path.with_suffix(".json")
    if path.is_file() and meta.is_file():
        try:
            return path.read_bytes(), json.loads(meta.read_text())["mime"]
        except Exception:
            pass
    out = builder()
    if out is None:
        return None, None
    data, mime = out
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_bytes(data)
    meta.write_text(json.dumps({"mime": mime, "key": str(key)}))
    return data, mime
