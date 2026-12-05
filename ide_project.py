# -*- coding: utf-8 -*-
"""Проекты модов: поиск, создание, файлы, история, установка."""
import hashlib
import json
import os
import re
import shutil
import time
from pathlib import Path

import ide_paths
import ide_state
from ide_assets import AUDIO_EXTS, IMAGE_EXTS, VIDEO_EXTS, safe_join

IDE_DIR = Path(__file__).resolve().parent
LEGACY_CONFIG_PATH = IDE_DIR / "config.json"
CONFIG_PATH = ide_state.config_path()

TEXT_EXTS = {".rpy", ".txt", ".md", ".json", ".sh", ".py", ".yml", ".yaml",
             ".css", ".js", ".html", ".ini", ".cfg"}
IGNORE_DIRS = {".ide", ".git", "__pycache__", "cache", "saves", "tmp"}

TEXT_IMPORT_EXTS = {".rpy", ".txt", ".md", ".json", ".csv", ".ini", ".cfg"}

# Куда в проекте кладётся каждый тип ассета и что в него можно загружать.
# None в поле расширений — принимать любой файл.
IMPORT_KINDS = {
    "bg": ("images/bg", IMAGE_EXTS),
    "cg": ("images/cg", IMAGE_EXTS),
    "sprite": ("images/chars", IMAGE_EXTS),
    "gui": ("images/gui", IMAGE_EXTS),
    "image": ("images", IMAGE_EXTS),
    "music": ("audio/music", AUDIO_EXTS),
    "sfx": ("audio/sfx", AUDIO_EXTS),
    "ambience": ("audio/ambience", AUDIO_EXTS),
    "voice": ("audio/voice", AUDIO_EXTS),
    "video": ("video", VIDEO_EXTS),
    "script": ("", {".rpy"}),
    "text": ("", TEXT_IMPORT_EXTS),
    "other": ("files", None),
}

# Категории картинок из архива -> папка проекта.
BASE_IMAGE_DESTS = {
    "bg": "images/bg",
    "cg": "images/cg",
    "gui": "images/gui",
    "avatars": "images/avatars",
    "cards": "images/cards",
    "maps": "images/maps",
    "misc": "images/misc",
    "anim": "images/anim",
}

DEFAULT_PROJECT = '''# -*- coding: utf-8 -*-
# {title}
init:
    $ mods["{mod_id}"] = u"{title}"
    $ mod_tags["{mod_id}"] = ["gameplay:kinetic", "length:short", "humor:absurd"]

    # Свои картинки объявляй так:
    # image my_bg = "images/bg/my_bg.jpg"
    # image my_char = "images/chars/my_char.png"

define my_narrator = Character(u"Рассказчик", color="#c9a227")

label {mod_id}:
    $ day_time()
    $ backdrop = "days"
    $ new_chapter(1, u"Глава 1. Начало")

    scene black with fade
    play music music_list["everlasting_summer"] fadein 2.0
    centered "{title}\\n\\n{subtitle}"

    my_narrator "Здесь начинается твой мод."
    me "Привет. Это Семён."
    my_narrator "Открой скрипт и замени этот текст на что-нибудь абсурдное."

    return
'''

INSTALL_SH = '''#!/usr/bin/env bash
set -euo pipefail
HERE="$(cd "$(dirname "${{BASH_SOURCE[0]}}")" && pwd)"
BASE="${{BL_WORKSHOP_DIR:-$HOME/.local/share/Steam/steamapps/workshop/content/331470}}"
DEST="${{1:-$BASE/{mod_id}}}"
mkdir -p "$DEST"
cp -r "$HERE/game/." "$DEST/"
echo "Установлено в $DEST"
'''

README_TPL = '''# {title}

{subtitle}

## Установка

Проще всего — кнопка «Установить» в IDE: она копирует `game/` в
`…/steamapps/workshop/content/331470/{mod_id}/` на Linux и Windows.

На Linux можно и вручную:

```bash
./install.sh
```

## Структура

- `game/{mod_id}.rpy` — основной скрипт;
- `game/images/` — фоны, спрайты, UI.

## Заметки

- Все свои переменные и картинки называй с префиксом `{prefix}_`.
- Спрайты и фоны проверяй через IDE (кнопка «Линт»).
'''


CONFIG_KEYS = (
    "game_dir", "workshop_dir", "projects_root", "docs_dir",
    "host", "port", "lint_command",
)


def _default_docs_dir():
    try:
        import ide_docs
        root = ide_docs.discover_root()
        return str(root) if root else ""
    except Exception:
        return ""


def default_config():
    found = ide_paths.discover()
    return {
        "game_dir": found.get("game", ""),
        "workshop_dir": found.get("workshop", ""),
        "projects_root": str(Path.home() / "Projects"),
        "docs_dir": _default_docs_dir(),
        "host": "127.0.0.1",
        "port": 8765,
        "lint_command": "",
    }


def _read_config(path):
    try:
        data = json.loads(path.read_text(encoding="utf-8"))
        return data if isinstance(data, dict) else None
    except Exception:
        return None


def load_config():
    cfg = default_config()
    data = _read_config(CONFIG_PATH) if CONFIG_PATH.is_file() else None
    migrate = False
    if data is None and LEGACY_CONFIG_PATH.is_file():
        data = _read_config(LEGACY_CONFIG_PATH)
        migrate = data is not None
    if data is not None:
        cfg.update({k: v for k, v in data.items() if k in CONFIG_KEYS})
    if migrate:
        try:
            save_config(cfg)
            LEGACY_CONFIG_PATH.unlink()
        except OSError:
            pass
    return cfg


def save_config(cfg):
    defaults = default_config()
    clean = {k: cfg.get(k, defaults.get(k, "")) for k in CONFIG_KEYS}
    ide_state.ensure_dir(CONFIG_PATH.parent)
    CONFIG_PATH.write_text(json.dumps(clean, ensure_ascii=False, indent=2), encoding="utf-8")
    return clean


def _read_text(p, limit=2_000_000):
    data = p.read_bytes()
    if len(data) > limit:
        raise ValueError("файл слишком большой")
    return data.decode("utf-8", errors="replace")


def find_title(game_dir, fallback):
    mods_re = re.compile(r'mods\[\s*["\']([^"\']+)["\']\s*\]\s*=\s*u?["\']([^"\']*)["\']')
    for p in sorted(Path(game_dir).rglob("*.rpy")):
        try:
            text = _read_text(p)
        except Exception:
            continue
        m = mods_re.search(text)
        if m:
            return m.group(1), m.group(2)
    return fallback, fallback


def find_mod_id(game_dir, fallback):
    mods_re = re.compile(r'mods\[\s*["\']([^"\']+)["\']\s*\]')
    for p in sorted(Path(game_dir).rglob("*.rpy")):
        try:
            text = _read_text(p)
        except Exception:
            continue
        m = mods_re.search(text)
        if m:
            return m.group(1)
    return fallback


def _children(d, rel=""):
    out = []
    try:
        items = sorted(d.iterdir(), key=lambda p: (p.is_file(), p.name.lower()))
    except OSError:
        return out
    for p in items:
        if p.is_dir():
            if p.name in IGNORE_DIRS or p.name.startswith("."):
                continue
            out.append({
                "type": "dir", "name": p.name, "path": f"{rel}{p.name}",
                "children": _children(p, f"{rel}{p.name}/"),
            })
        else:
            ext = p.suffix.lower()
            if ext in (".rpyc", ".pyc"):
                continue
            try:
                st = p.stat()
            except OSError:
                continue
            out.append({
                "type": "file", "name": p.name, "path": f"{rel}{p.name}",
                "ext": ext, "size": st.st_size,
                "kind": ("code" if ext == ".rpy" else
                         "image" if ext in IMAGE_EXTS else
                         "audio" if ext in AUDIO_EXTS else
                         "video" if ext in VIDEO_EXTS else
                         "text" if ext in TEXT_EXTS else "other"),
            })
    return out


class Project:
    def __init__(self, path):
        self.path = Path(path).resolve()

    @property
    def name(self):
        return self.path.name

    @property
    def game_dir(self):
        return self.path / "game"

    def info(self):
        game = self.game_dir
        mod_id, title = find_title(game, self.name) if game.is_dir() else (self.name, self.name)
        size = 0
        images = audio = rpy = videos = 0
        for p in game.rglob("*") if game.is_dir() else []:
            if p.is_file():
                try:
                    size += p.stat().st_size
                except OSError:
                    pass
                ext = p.suffix.lower()
                if ext in IMAGE_EXTS:
                    images += 1
                elif ext in AUDIO_EXTS:
                    audio += 1
                elif ext in VIDEO_EXTS:
                    videos += 1
                elif ext == ".rpy":
                    rpy += 1
        return {
            "name": self.name,
            "path": str(self.path),
            "mod_id": mod_id,
            "title": title,
            "size": size,
            "counts": {"images": images, "audio": audio, "video": videos, "rpy": rpy},
        }

    # ---------- файлы ----------
    def tree(self):
        return _children(self.path, "")

    def read(self, rel):
        p = safe_join(self.path, rel)
        if not p.is_file():
            raise FileNotFoundError(rel)
        if p.suffix.lower() not in TEXT_EXTS and p.suffix.lower() != "":
            raise ValueError("не текстовый файл")
        st = p.stat()
        return {
            "path": rel,
            "content": _read_text(p),
            "mtime": int(st.st_mtime),
            "size": st.st_size,
        }

    def write(self, rel, content, backup=True):
        p = safe_join(self.path, rel)
        if p.suffix.lower() not in TEXT_EXTS:
            raise ValueError("редактировать можно только текстовые файлы")
        p.parent.mkdir(parents=True, exist_ok=True)
        if backup and p.is_file():
            self.snapshot(rel, p.read_text(encoding="utf-8", errors="replace"))
        p.write_text(content, encoding="utf-8", newline="\n")
        return {"path": rel, "mtime": int(p.stat().st_mtime), "size": p.stat().st_size}

    def create_file(self, rel):
        p = safe_join(self.path, rel)
        if p.exists():
            raise FileExistsError(rel)
        p.parent.mkdir(parents=True, exist_ok=True)
        p.write_text("", encoding="utf-8", newline="\n")
        return {"path": rel}

    # ---------- история ----------
    def history_root(self):
        key = hashlib.sha1(str(self.path).encode("utf-8")).hexdigest()[:16]
        return ide_state.data_dir() / "history" / key

    def history_dir(self, rel):
        rel_path = Path(str(rel))
        if rel_path.is_absolute() or ".." in rel_path.parts:
            raise ValueError("некорректный путь истории")
        target = self.history_root() / rel_path
        legacy = self.path / ".ide" / "history" / rel_path
        if not target.exists() and legacy.is_dir():
            try:
                target.parent.mkdir(parents=True, exist_ok=True)
                shutil.move(str(legacy), str(target))
                d = legacy.parent
                while d != self.path and self.path in d.parents:
                    try:
                        d.rmdir()
                    except OSError:
                        break
                    d = d.parent
            except OSError:
                pass
        return target

    def snapshot(self, rel, content):
        d = self.history_dir(rel)
        d.mkdir(parents=True, exist_ok=True)
        ts = time.strftime("%Y%m%d-%H%M%S") + f"-{int(time.time() * 1000) % 1000:03d}"
        (d / f"{ts}.bak").write_text(content, encoding="utf-8")
        files = sorted(d.glob("*.bak"))
        for old in files[:-40]:
            try:
                old.unlink()
            except OSError:
                pass

    def history(self, rel):
        d = self.history_dir(rel)
        out = []
        if d.is_dir():
            for p in sorted(d.glob("*.bak"), reverse=True):
                st = p.stat()
                out.append({"id": p.stem, "ts": int(st.st_mtime), "size": st.st_size})
        return out

    def history_read(self, rel, snap):
        d = self.history_dir(rel)
        p = d / f"{snap}.bak"
        if not p.is_file():
            raise FileNotFoundError(snap)
        return p.read_text(encoding="utf-8", errors="replace")

    def history_restore(self, rel, snap):
        content = self.history_read(rel, snap)
        self.write(rel, content, backup=True)
        return {"path": rel, "restored": snap}

    # ---------- установка ----------
    def mod_id(self):
        return find_mod_id(self.game_dir, self.name)

    def install(self, workshop_dir, dest_dir=""):
        """Копирует game/ в workshop. Работает одинаково на Linux и Windows."""
        if not str(workshop_dir or "").strip():
            return {"code": 1, "out": "Не указана папка workshop (Настройки → Папка workshop)."}
        if not self.game_dir.is_dir():
            return {"code": 1, "out": "В проекте нет папки game/."}
        base = Path(workshop_dir).expanduser()
        dest = Path(dest_dir).expanduser() if str(dest_dir or "").strip() \
            else base / self.mod_id()
        try:
            dest.mkdir(parents=True, exist_ok=True)
        except OSError as e:
            return {"code": 1, "out": f"Не удалось создать {dest}: {e}"}
        copied = 0
        try:
            for item in self.game_dir.iterdir():
                if item.name in IGNORE_DIRS or item.name.startswith("."):
                    continue
                target = dest / item.name
                if item.is_dir():
                    shutil.copytree(item, target, dirs_exist_ok=True)
                    copied += sum(1 for p in item.rglob("*") if p.is_file())
                else:
                    shutil.copy2(item, target)
                    copied += 1
        except OSError as e:
            return {"code": 1, "out": f"Ошибка копирования в {dest}: {e}", "dest": str(dest)}
        return {
            "code": 0,
            "out": f"Скопировано файлов: {copied}\nКуда: {dest}",
            "dest": str(dest),
        }

    def import_asset(self, filename, data, kind="other", dest_dir="", name=""):
        """Импорт одного файла в папку проекта, соответствующую типу."""
        kind = (kind or "other").strip().lower()
        if kind not in IMPORT_KINDS:
            raise ValueError(f"неизвестный тип ассета: {kind}")
        default_dest, allowed = IMPORT_KINDS[kind]
        target = str(dest_dir or default_dest)
        raw_name = re.split(r"[\\/]", str(name or filename))[-1]
        safe_name = re.sub(r"[^0-9A-Za-zА-Яа-яЁё._ -]+", "_", raw_name).strip()
        if not safe_name or safe_name in (".", ".."):
            raise ValueError("пустое имя файла")
        ext = Path(safe_name).suffix.lower()
        if allowed is not None and ext not in allowed:
            raise ValueError(
                f"для типа «{kind}» нельзя загрузить {ext or 'файл без расширения'}")
        dest = safe_join(self.path / "game", str(Path(target) / safe_name))
        dest.parent.mkdir(parents=True, exist_ok=True)
        n = 1
        base, suf = dest.stem, dest.suffix
        while dest.exists():
            dest = dest.with_name(f"{base}_{n}{suf}")
            n += 1
        dest.write_bytes(data)
        return {
            "path": str(dest.relative_to(self.path)),
            "rel": str(dest.relative_to(self.game_dir)),
            "kind": kind,
            "size": len(data),
        }


def list_projects(root):
    root = Path(root)
    out = []
    if not root.is_dir():
        return out
    for p in sorted(root.iterdir(), key=lambda x: x.name.lower()):
        if not p.is_dir():
            continue
        if (p / "game").is_dir() and any((p / "game").rglob("*.rpy")):
            out.append(Project(p).info())
    return out


def create_project(root, name, title="", subtitle="", mod_id=""):
    root = Path(root)
    title = (title or name).strip()
    subtitle = (subtitle or "новый мод для «Бесконечного Лета»").strip()
    mod_id = re.sub(r"[^0-9A-Za-z_]", "_", (mod_id or name).strip())
    if not mod_id or mod_id[0].isdigit():
        mod_id = "mod_" + mod_id
    project = root / name
    if project.exists() and any(project.iterdir()):
        raise FileExistsError(f"{project} уже существует")
    game = project / "game"
    (game / "images" / "bg").mkdir(parents=True, exist_ok=True)
    (game / "images" / "chars").mkdir(parents=True, exist_ok=True)
    prefix = mod_id.split("_")[0][:4] or "my"
    (game / f"{mod_id}.rpy").write_text(
        DEFAULT_PROJECT.format(title=title, subtitle=subtitle, mod_id=mod_id),
        encoding="utf-8")
    (project / "README.md").write_text(
        README_TPL.format(title=title, subtitle=subtitle, mod_id=mod_id, prefix=prefix),
        encoding="utf-8")
    script = project / "install.sh"
    script.write_text(INSTALL_SH.format(mod_id=mod_id), encoding="utf-8")
    os.chmod(script, 0o755)
    return Project(project).info()
