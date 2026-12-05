# -*- coding: utf-8 -*-
"""Разбор и проверка .rpy без запуска Ren'Py."""
import re
from pathlib import Path

BUILTIN_SPEAKERS = {
    "me", "th", "sl", "dv", "un", "us", "sh", "mz", "mt", "cs", "el",
    "nvl", "centered", "extend", "voice", "hide", "show", "scene",
    "play", "stop", "queue", "pause", "with", "call", "jump", "return",
    "menu", "if", "elif", "else", "while", "for", "python", "init",
    "image", "define", "default", "transform", "style", "screen",
    "label", "window", "narrator", "think", "name", "renpy", "text",
}
BUILTIN_IMAGES = {
    "black", "white", "logo", "text", "frame", "button", "window",
    "bar", "vbar", "imagebutton", "textbutton", "mm", "mc", "splashscreen",
    "main_menu", "game_menu", "blur", "grey", "gray", "transparent",
}

RE_LABEL = re.compile(r"^(\s*)label\s+([A-Za-z_]\w*)\s*(?:\([^)]*\))?\s*:")
RE_IMAGE = re.compile(r"^(\s*)image\s+([^=]+?)\s*=\s*(.+)$")
RE_DEFINE = re.compile(r"^(\s*)define\s+([A-Za-z_]\w*)\s*=\s*Character\s*\(")
RE_JUMP = re.compile(r"^(\s*)(jump|call)\s+([A-Za-z_]\w*)")
RE_SCENE = re.compile(r"^(\s*)(scene|show)\s+([^\"'].*?)\s*(?:\bwith\b.*|\bat\b.*)?$")
RE_HIDE = re.compile(r"^(\s*)hide\s+([\w ]+?)\s*(?:\bwith\b.*)?$")
RE_MUSIC = re.compile(r"music_list\[\s*[\"']([^\"']+)[\"']\s*\]")
RE_PLAY = re.compile(r"^(\s*)play\s+(music|sound|ambience|voice)\s+(.+)$")
RE_VIDEO = re.compile(
    r'(?:movie_cutscene\s*\(\s*|Movie\s*\(\s*(?:play\s*=\s*)?'
    r'|play\s+movie\s+)["\']([^"\']+)["\']')
RE_SPEAKER = re.compile(r"^(\s+)([A-Za-z_]\w*)((?:\s+[A-Za-z_]\w*)*)\s+([\"'])")
RE_STRING = re.compile(r"^(\s*)([\"'])")
RE_MENU = re.compile(r"^(\s*)menu\s*:")
RE_TRANSFORM = re.compile(r"^(\s*)transform\s+([A-Za-z_]\w*)")
RE_SCREEN = re.compile(r"^(\s*)screen\s+([A-Za-z_]\w*)")
RE_VARIABLE = re.compile(
    r"^(\s*)(?:define|default)\s+([A-Za-z_]\w*(?:\.[A-Za-z_]\w*)*)\s*(?:[+\-*/%|&^]?=|$)")
RE_PY_ASSIGN = re.compile(
    r"^(\s*)\$?\s*([A-Za-z_]\w*(?:\.[A-Za-z_]\w*)*)\s*(?:[+\-*/%|&^]?=)(?!=)")

TEXT_KEYWORDS = {
    "centered", "extend", "nvl", "voice", "pause", "window", "show", "hide",
    "scene", "play", "stop", "queue", "with", "call", "jump", "return",
    "menu", "if", "elif", "else", "while", "for", "python", "init",
    "image", "define", "default", "transform", "style", "screen", "label",
    "$", "pass", "at", "expression", "behind", "onlayer", "as", "zorder",
}


class Issue:
    __slots__ = ("severity", "file", "line", "message", "code")

    def __init__(self, severity, file, line, message, code=""):
        self.severity = severity
        self.file = file
        self.line = line
        self.message = message
        self.code = code

    def dict(self):
        return {
            "severity": self.severity,
            "file": self.file,
            "line": self.line,
            "message": self.message,
            "code": self.code,
        }


def strip_comment(line):
    """Убирает #-комментарий, не трогая строки в кавычках."""
    out, quote, esc = [], None, False
    for ch in line:
        if esc:
            out.append(ch)
            esc = False
            continue
        if ch == "\\" and quote:
            out.append(ch)
            esc = True
            continue
        if ch in "\"'":
            if quote == ch:
                quote = None
            elif quote is None:
                quote = ch
        if ch == "#" and quote is None:
            break
        out.append(ch)
    return "".join(out).rstrip()


def bracket_balance(line):
    """Проверяет (), [] и {} вне строк. Возвращает текст проблемы или ''."""
    closers = {")": "(", "]": "[", "}": "{"}
    stack, quote, esc = [], None, False
    for ch in line:
        if esc:
            esc = False
            continue
        if quote:
            if ch == "\\":
                esc = True
            elif ch == quote:
                quote = None
            continue
        if ch in "\"'":
            quote = ch
        elif ch in "([{":
            stack.append(ch)
        elif ch in closers:
            if stack and stack[-1] == closers[ch]:
                stack.pop()
            else:
                return f"лишняя «{ch}»"
    if quote:
        return "не закрыта кавычка"
    if stack:
        return "не закрыта «" + "".join(stack) + "»"
    return ""


def parse_image_aliases(text):
    """image <name> = "path" -> {name: path}."""
    out = {}
    for line in text.splitlines():
        m = RE_IMAGE.match(strip_comment(line))
        if not m:
            continue
        name = " ".join(m.group(2).split())
        expr = m.group(3).strip()
        q = re.match(r'^["\']([^"\']+)["\']', expr)
        if q and not name.startswith("_"):
            out[name] = q.group(1)
    return out


def image_path(project_dir, rel):
    return Path(project_dir) / "game" / rel


class Linter:
    def __init__(self, project_dir, assets):
        self.project_dir = Path(project_dir)
        self.assets = assets
        self.game_dir = self.project_dir / "game"
        self.issues = []
        self.labels = {}       # name -> (file, line)
        self.aliases = {}      # "gv_x attr" -> (file, line, path)
        self.speakers = set(BUILTIN_SPEAKERS)
        self.shown = {}        # file -> set(tag) (для предупреждений)
        self.references = set()  # лейблы из jump/call и экранных Jump/Call

    # ---------- helpers ----------
    def add(self, severity, file, line, message, code=""):
        self.issues.append(Issue(severity, file, line, message, code))

    def files(self):
        if not self.game_dir.is_dir():
            return []
        out = []
        for p in sorted(self.game_dir.rglob("*.rpy")):
            if ".ide" in p.parts:
                continue
            out.append(p)
        return out

    def sprite_ok(self, name):
        """Проверяет имя спрайта по каталогу базовой игры."""
        name = " ".join(name.split())
        if name in self.assets.sprite_names:
            return "ok"
        tokens = name.split()
        if not tokens:
            return "error"
        tag = tokens[0]
        if tag not in self.assets.sprites:
            return "unknown-tag"
        direction = "normal"
        if "close" in tokens:
            direction = "close"
        elif "far" in tokens:
            direction = "far"
        attrs = [t for t in tokens[1:] if t not in ("close", "far", "at")]
        variants = self.assets.sprites[tag].get(direction, {})
        for pose, files in variants.items():
            if all(a in files for a in attrs):
                return "ok"
        return "partial"

    def video_ok(self, path):
        path = path.strip()
        if not path or path.startswith(("http://", "https://")):
            return True
        if (self.game_dir / path).is_file():
            return True
        if (self.assets.game_dir / "game" / path).is_file():
            return True
        if path in self.assets.rpa.entries:
            return True
        return Path(path).name in self.assets.video_files

    def image_ok(self, name):
        name = " ".join(name.split())
        if name in BUILTIN_IMAGES:
            return "ok"
        if name.startswith("bg "):
            key = name[3:].strip()
            if key in self.assets.bg_names or key in self.assets.bg_files:
                return "ok"
        if name.startswith("cg "):
            key = name[3:].strip()
            if key in self.assets.cg_names or key in self.assets.cg_files:
                return "ok"
        if name in self.assets.cg_names:
            return "ok"
        if name in self.aliases:
            path = image_path(self.project_dir, self.aliases[name][2])
            return "ok" if path.is_file() else "missing-file"
        tokens = name.split()
        if tokens and tokens[0] in self.aliases:
            return "ok"
        if name in self.assets.bg_names:
            return "ok"
        if tokens and tokens[0] in self.assets.bg_files:
            return "ok"
        verdict = self.sprite_ok(name)
        if verdict == "ok":
            return "ok"
        if verdict == "partial":
            return "partial"
        return "unknown"

    # ---------- проходы ----------
    def collect(self):
        texts = {}
        for p in self.files():
            rel = str(p.relative_to(self.project_dir))
            try:
                text = p.read_text(encoding="utf-8")
            except UnicodeDecodeError:
                text = p.read_text(encoding="utf-8", errors="replace")
                self.add("warning", rel, 1, "Файл не в UTF-8 — Ren'Py может не прочитать кириллицу.")
            texts[rel] = text
            for i, raw in enumerate(text.splitlines(), 1):
                line = strip_comment(raw)
                m = RE_LABEL.match(line)
                if m:
                    label = m.group(2)
                    if label in self.labels:
                        f0, l0 = self.labels[label]
                        self.add("warning", rel, i,
                                 f"Лейбл «{label}» уже объявлен в {f0}:{l0}.", "dup-label")
                    else:
                        self.labels[label] = (rel, i)
                m = RE_IMAGE.match(line)
                if m:
                    name = " ".join(m.group(2).split())
                    expr = m.group(3).strip()
                    q = re.match(r'^["\']([^"\']+)["\']', expr)
                    if q:
                        self.aliases[name] = (rel, i, q.group(1))
                    else:
                        mv = RE_VIDEO.search(expr)
                        if mv:
                            self.aliases[name] = (rel, i, mv.group(1))
                m = RE_DEFINE.match(line)
                if m:
                    self.speakers.add(m.group(2))
        return texts

    def check_alias_files(self):
        for name, (rel, line, path) in self.aliases.items():
            if not image_path(self.project_dir, path).is_file():
                # файл может лежать в подпапке игры/ или быть в архиве
                alt = Path(self.project_dir) / "game" / path
                if not alt.is_file():
                    self.add("error", rel, line,
                             f" image {name} = \"{path}\" — файл не найден в game/.",
                             "missing-asset")

    def check_content(self, texts):
        for rel, text in texts.items():
            in_python = False
            py_indent = -1
            for i, raw in enumerate(text.splitlines(), 1):
                if "\t" in raw[:len(raw) - len(raw.lstrip())]:
                    self.add("error", rel, i, "Табуляция в отступе — Ren'Py это не переварит.",
                             "tabs")
                indent = len(raw) - len(raw.lstrip(" "))
                if indent % 4 != 0 and raw.strip():
                    self.add("warning", rel, i, "Отступ не кратен 4 пробелам.", "indent")
                if in_python:
                    if indent <= py_indent and raw.strip():
                        in_python = False
                    else:
                        continue
                line = strip_comment(raw)
                if not line.strip():
                    continue

                # видео: cutscene / Movie(...) / play movie
                for vm in RE_VIDEO.finditer(line):
                    if not self.video_ok(vm.group(1)):
                        self.add("error", rel, i,
                                 f"Видео {vm.group(1)} не найдено в game/. "
                                 "Импортируй его во вкладке «Ассеты» → «Видео».",
                                 "missing-video")

                if (re.match(r"^\s*show\s+expression\b", line)
                        and re.search(r"\bMovie\s*\(", line)
                        and not re.search(r"\bchannel\s*=", line)):
                    self.add("error", rel, i,
                             "show expression Movie(...) падает в Ren'Py 7.4: "
                             "канал регистрируется вне init. Объяви "
                             "image <имя> = Movie(...) и делай show <имя>, "
                             "либо используй renpy.movie_cutscene.",
                             "movie-runtime-channel")

                if re.match(r"^\s*(init\s+)?python\s*:", line):
                    in_python = True
                    py_indent = indent
                    continue
                if re.match(r"^\s*\$\s", line):
                    bad = bracket_balance(line)
                    if bad:
                        self.add("error", rel, i,
                                 f"$ {raw.strip()[1:].strip()[:70]} — {bad}.",
                                 "brackets")
                    continue

                # кавычки
                if line.count('"') % 2 == 1 and not line.rstrip().endswith("\\"):
                    self.add("warning", rel, i, "Нечётное число двойных кавычек.", "quotes")

                # jump / call
                m = RE_JUMP.match(line)
                if m:
                    target = m.group(3)
                    self.references.add(target)
                    if target not in self.labels and target not in (
                            "quit", "start", "splashscreen", "after_load",
                            "before_main_menu", "main_menu", "game_menu"):
                        self.add("error", rel, i,
                                 f"{m.group(2)} {target}: такого лейбла нет.", "missing-label")
                    continue

                # scene / show / hide
                m = RE_SCENE.match(line)
                if m and not line.lstrip().startswith(
                        ("show screen", "hide screen", "show expression",
                         "scene expression")):
                    stmt, rest = m.group(2), m.group(3).strip()
                    # отрезаем with/at и служебные слова
                    rest = re.split(r"\s+(?:with|at|behind|onlayer|as|zorder)\s+", rest)[0]
                    if rest and not rest.startswith(("screen ", "layer ")):
                        verdict = self.image_ok(rest)
                        if verdict == "unknown":
                            self.add("error", rel, i,
                                     f"{stmt} {rest}: неизвестное изображение. "
                                     "Проверь имя во вкладке «Ассеты» или объяви image.",
                                     "unknown-image")
                        elif verdict == "missing-file":
                            self.add("error", rel, i,
                                     f"{stmt} {rest}: алиас указывает на отсутствующий файл.",
                                     "missing-asset")
                        elif verdict == "partial":
                            self.add("warning", rel, i,
                                     f"{stmt} {rest}: точного спрайта нет, соберётся из частей.",
                                     "sprite-partial")
                    continue
                m = RE_HIDE.match(line)
                if m:
                    continue

                # play music/sound/ambience
                m = RE_PLAY.match(line)
                if m:
                    kind, arg = m.group(2), m.group(3).strip()
                    if kind == "music":
                        mm = RE_MUSIC.search(arg)
                        if mm:
                            key = mm.group(1)
                            if key not in self.assets.music_keys and key not in self.assets.music_files:
                                self.add("error", rel, i,
                                         f"music_list[\"{key}\"] — такой музыки нет.",
                                         "unknown-music")
                        else:
                            qm = re.match(r'^["\']([^"\']+)["\']', arg)
                            if qm:
                                path = qm.group(1)
                                if not (self.game_dir / path).is_file() and not (
                                        self.assets.game_dir / "game" / path).is_file():
                                    self.add("error", rel, i,
                                             f"Файл музыки {path} не найден.", "missing-audio")
                    elif kind in ("sound", "ambience"):
                        qm = re.match(r'^["\']([^"\']+)["\']', arg)
                        if qm:
                            path = qm.group(1)
                            if not (self.game_dir / path).is_file() and not (
                                    self.assets.game_dir / "game" / path).is_file():
                                self.add("error", rel, i,
                                         f"Аудиофайл {path} не найден.", "missing-audio")
                        else:
                            tok = arg.split()[0].strip("\"'")
                            if kind == "sound" and tok.startswith("sfx_") and tok not in self.assets.sfx_names:
                                self.add("error", rel, i,
                                         f"{tok} — такого звука нет в архиве игры.",
                                         "unknown-sfx")
                            elif kind == "ambience" and tok.startswith("ambience_") and tok not in self.assets.amb_names:
                                self.add("error", rel, i,
                                         f"{tok} — такого амбиенса нет в архиве игры.",
                                         "unknown-ambience")
                    continue

                # реплики
                if line.lstrip().startswith(("\"", "'")):
                    continue
                m = RE_SPEAKER.match(line)
                if m and indent > 0:
                    var = m.group(2)
                    if var in TEXT_KEYWORDS or var in ("screen", "python"):
                        continue
                    if var not in self.speakers:
                        self.add("error", rel, i,
                                 f"Персонаж «{var}» не объявлен (define {var} = Character(...)).",
                                 "unknown-speaker")

            # меню без вариантов
            lines = text.splitlines()
            for i, raw in enumerate(lines, 1):
                if RE_MENU.match(strip_comment(raw)):
                    j = i
                    found = False
                    base = len(raw) - len(raw.lstrip(" "))
                    while j < len(lines):
                        nxt = strip_comment(lines[j])
                        if nxt.strip() and (len(nxt) - len(nxt.lstrip(" "))) <= base:
                            break
                        if re.match(r"\s*[\"'].*[\"']\s*:", nxt):
                            found = True
                        j += 1
                    if not found:
                        self.add("warning", rel, i, "menu: без вариантов выбора.", "empty-menu")

    def check_unused_labels(self, texts):
        """Предупреждает о лейблах, на которые никто не переходит.

        Точками входа считаются лейблы из mods[...], первый лейбл проекта,
        имя папки проекта и стандартные служебные лейблы Ren'Py. Ссылки
        собираются из jump/call, а также из screen action Jump/Call.
        """
        entries = {
            "start", "splashscreen", "after_load", "before_main_menu",
            "main_menu", "game_menu", self.project_dir.name,
        }
        for text in texts.values():
            for m in re.finditer(
                    r'mods\[\s*["\']([^"\']+)["\']\s*\]\s*=', text):
                entries.add(m.group(1))
            for m in re.finditer(
                    r'\b(?:Jump|Call|jump|call)\s*\(\s*["\']([A-Za-z_]\w*)["\']',
                    text):
                self.references.add(m.group(1))
        first = next(iter(self.labels), None)
        if first:
            entries.add(first)
        for name, (rel, line) in self.labels.items():
            if name in entries or name in self.references:
                continue
            self.add("warning", rel, line,
                     f"Лейбл «{name}» нигде не вызывается — висячая метка. "
                     "Добавь переход на неё или удали.",
                     "unused-label")

    def run(self):
        texts = self.collect()
        self.check_alias_files()
        self.check_content(texts)
        self.check_unused_labels(texts)
        # стабильный порядок и дедуп
        seen, out = set(), []
        order = {"error": 0, "warning": 1, "info": 2}
        for it in self.issues:
            key = (it.file, it.line, it.code, it.message)
            if key in seen:
                continue
            seen.add(key)
            out.append(it)
        out.sort(key=lambda x: (x.file, x.line, order.get(x.severity, 3)))
        return {
            "ok": not any(i.severity == "error" for i in out),
            "issues": [i.dict() for i in out],
            "labels": self.labels,
            "aliases": {k: v[2] for k, v in self.aliases.items()},
            "files": sorted(texts),
        }


def lint_project(project_dir, assets):
    return Linter(project_dir, assets).run()


def project_meta(project_dir, assets):
    """Лейблы, персонажи, image-алиасы, трансформации — для панели и подсказок."""
    project_dir = Path(project_dir)
    labels, aliases, characters = [], {}, []
    transforms, screens, variables = [], [], []
    seen_labels, seen_transforms, seen_screens, seen_vars = set(), set(), set(), set()
    for p in sorted((project_dir / "game").rglob("*.rpy")):
        if ".ide" in p.parts:
            continue
        try:
            text = p.read_text(encoding="utf-8", errors="replace")
        except OSError:
            continue
        rel = str(p.relative_to(project_dir))
        for i, raw in enumerate(text.splitlines(), 1):
            line = strip_comment(raw)
            m = RE_LABEL.match(line)
            if m and m.group(2) not in seen_labels:
                seen_labels.add(m.group(2))
                labels.append({"name": m.group(2), "file": rel, "line": i})
            m = RE_DEFINE.match(line)
            if m:
                name = m.group(2)
                nm = re.search(r'Character\s*\(\s*u?["\']([^"\']*)', line)
                characters.append({"var": name, "label": nm.group(1) if nm else name})
            m = RE_TRANSFORM.match(line)
            if m and m.group(2) not in seen_transforms:
                seen_transforms.add(m.group(2))
                transforms.append({"name": m.group(2), "file": rel, "line": i})
            m = RE_SCREEN.match(line)
            if m and m.group(2) not in seen_screens:
                seen_screens.add(m.group(2))
                screens.append({"name": m.group(2), "file": rel, "line": i})
            for rx in (RE_VARIABLE, RE_PY_ASSIGN):
                m = rx.match(line)
                if m and m.group(2) not in seen_vars:
                    seen_vars.add(m.group(2))
                    variables.append({"name": m.group(2), "file": rel, "line": i})
        aliases.update(parse_image_aliases(text))
    return {
        "labels": labels,
        "aliases": aliases,
        "characters": characters,
        "transforms": transforms,
        "screens": screens,
        "variables": variables,
    }
