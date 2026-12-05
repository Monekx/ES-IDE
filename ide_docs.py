# -*- coding: utf-8 -*-
"""Документация по моддингу «Бесконечного Лета» для IDE.

Основной источник — встроенная копия рядом с IDE: ``es-doc-assets/``
(папки ``docs/`` и ``materials/``). Если её нет, ищем внешний репозиторий
``es-doc-assets``. Статьи лежат в ``docs/*.md``, иерархия — в
``docs/tree.yaml``; браузеру отдаём уже разобранное дерево, текст статьи
и результаты поиска.
"""
import os
import re
import threading
from pathlib import Path

try:  # PyYAML есть почти везде, но IDE должна работать и без него.
    import yaml
except Exception:  # pragma: no cover - зависит от окружения
    yaml = None

IDE_DIR = Path(__file__).resolve().parent
BUNDLED_DIR = IDE_DIR / "es-doc-assets"

STATUS_BANNERS = {
    "stub": ("Заготовка", "Статья ещё не написана — здесь только план."),
    "wip": ("В работе", "Статья переписывается, содержание может измениться."),
    "outdated": ("Устарела", "Статья не соответствует текущим стандартам."),
    "old": ("Старая", "Возможны неточности, но статья ещё полезна."),
}

_STATUS_RE = re.compile(r"^:::(stub|wip|outdated|old)\s*$", re.M)
_TITLE_RE = re.compile(r"^#\s+(.+?)\s*$", re.M)
_HEADING_RE = re.compile(r"^(#{1,6})\s+(.+?)\s*$", re.M)
_WORD_RE = re.compile(r"[\wА-Яа-яЁё]+", re.UNICODE)

_CACHE = {"root": None, "tree_sig": None, "tree": None, "articles": None,
          "articles_sig": None}
_LOCK = threading.RLock()


def _p(value):
    if not value:
        return None
    try:
        return Path(str(value)).expanduser()
    except (OSError, ValueError):
        return None


def _looks_like_root(path):
    """Есть ли в папке docs/tree.yaml (или это сама папка docs)."""
    if not path:
        return False
    try:
        if (path / "docs" / "tree.yaml").is_file() or (
                (path / "tree.yaml").is_file() and (path / "docs").is_dir()):
            return True
        return path.name == "docs" and path.is_dir()
    except OSError:
        return False


def discover_root(cfg=None):
    """Сначала встроенная копия рядом с IDE, затем внешние пути."""
    if _looks_like_root(BUNDLED_DIR):
        return BUNDLED_DIR.resolve()

    candidates = []
    env = (os.environ.get("BL_DOCS_DIR") or "").strip().strip('"').strip("'")
    if env:
        candidates.append(_p(env))
    if cfg:
        candidates.append(_p(cfg.get("docs_dir")))
    home = Path.home()
    candidates.extend([
        home / "Projects" / "es-doc-assets",
        home / "projects" / "es-doc-assets",
        home / "es-doc-assets",
        IDE_DIR.parent / "es-doc-assets",
        IDE_DIR / "docs",
    ])
    for c in candidates:
        if not _looks_like_root(c):
            continue
        if c.name == "docs" and not (c / "docs").is_dir():
            return c.parent.resolve()
        return c.resolve()
    return None


def _docs_dir(root):
    root = Path(root)
    return root / "docs" if (root / "docs").is_dir() else root


def _read(path, limit=4_000_000):
    try:
        data = path.read_bytes()
    except OSError:
        return ""
    if len(data) > limit:
        data = data[:limit]
    return data.decode("utf-8", errors="replace")


def _sig(root):
    d = _docs_dir(root)
    try:
        st = (d / "tree.yaml").stat()
        return (str(root), st.st_mtime_ns, st.st_size)
    except OSError:
        return (str(root), 0, 0)


# --------------------------------------------------------------- дерево

def _fallback_tree(text):
    """Крошечный парсер под формат tree.yaml — на случай отсутствия PyYAML."""
    lines = []
    for raw in text.splitlines():
        if not raw.strip() or raw.lstrip().startswith("#"):
            continue
        if raw.strip() == "tree:" or raw.strip() == "tree: #":
            continue
        lines.append(raw)

    def parse(pos, indent):
        out = []
        while pos < len(lines):
            line = lines[pos]
            cur = len(line) - len(line.lstrip(" "))
            if cur < indent:
                break
            if cur > indent:
                pos += 1
                continue
            body = line.strip()
            pos += 1
            if body.startswith("- "):
                body = body[2:].strip()
            if body == "---":
                out.append({"type": "sep"})
            elif body.startswith("heading:"):
                title = body[len("heading:"):].strip().strip('"\'')
                node = {"type": "heading", "title": title}
                # следующие строки с большим отступом — children
                child = []
                while pos < len(lines):
                    nxt = lines[pos]
                    nind = len(nxt) - len(nxt.lstrip(" "))
                    if nind <= cur:
                        break
                    if nxt.strip().startswith("children:"):
                        pos += 1
                        child, pos = parse(pos, nind + 1)
                        break
                    pos += 1
                node["children"] = child
                out.append(node)
            elif body.startswith("doc:"):
                name = body[len("doc:"):].strip().strip('"\'')
                node = {"type": "doc", "name": name}
                child = []
                while pos < len(lines):
                    nxt = lines[pos]
                    nind = len(nxt) - len(nxt.lstrip(" "))
                    if nind <= cur:
                        break
                    if nxt.strip().startswith("children:"):
                        pos += 1
                        child, pos = parse(pos, nind + 1)
                        break
                    pos += 1
                node["children"] = child
                out.append(node)
            elif body.startswith("children:"):
                continue
            else:
                out.append({"type": "article", "name": body.strip('"\'')})
        return out, pos

    parsed, _ = parse(0, 0)
    return {"tree": parsed}


def _raw_tree(root):
    d = _docs_dir(root)
    path = d / "tree.yaml"
    text = _read(path)
    if yaml is not None:
        try:
            data = yaml.safe_load(text) or {}
            if isinstance(data, dict) and isinstance(data.get("tree"), list):
                return data["tree"]
        except Exception:
            pass
    return _fallback_tree(text).get("tree", [])


def _status(text):
    m = _STATUS_RE.search(text[:1500])
    return m.group(1) if m else ""


def _title(text, fallback):
    m = _TITLE_RE.search(text)
    if not m:
        return fallback
    title = re.sub(r"[`*_]", "", m.group(1)).strip()
    return title or fallback


def _words(text):
    return len(_WORD_RE.findall(text))


def _article_meta(d, name):
    path = d / (name + ".md")
    text = _read(path) if path.is_file() else ""
    return {
        "name": name,
        "title": _title(text, name),
        "status": _status(text),
        "words": _words(text),
        "minutes": max(1, round(_words(text) / 170)),
        "missing": not path.is_file(),
    }


def _normalize(items, d, group, out, seen):
    result = []
    for item in items or []:
        if isinstance(item, str):
            if item.strip() == "---":
                result.append({"type": "sep"})
            else:
                name = item.strip()
                if not name or name in seen:
                    continue
                meta = _article_meta(d, name)
                if meta["missing"]:
                    continue
                seen.add(name)
                node = {"type": "article", **meta, "group": list(group)}
                out.append(node)
                result.append(node)
            continue
        if not isinstance(item, dict):
            continue
        if "heading" in item:
            title = str(item.get("heading") or "").strip()
            children = _normalize(item.get("children") or [], d,
                                 group + [title], out, seen)
            if children:
                result.append({"type": "heading", "title": title,
                               "children": children})
            continue
        if "doc" in item:
            name = str(item.get("doc") or "").strip()
            if not name:
                continue
            meta = _article_meta(d, name)
            if meta["missing"]:
                # Всё равно показываем подстатьи, даже если шапка не найдена.
                node = {"type": "doc", "name": name, "title": name,
                        "status": "", "words": 0, "minutes": 1,
                        "group": list(group), "children": []}
            else:
                seen.add(name)
                node = {"type": "doc", **meta, "group": list(group),
                        "children": []}
                out.append(node)
            node["children"] = _normalize(
                item.get("children") or [], d, group + [node["title"]], out, seen)
            result.append(node)
    return result


def index(cfg=None):
    """Дерево + плоский список статей. Без тяжёлого кэша: 30 файлов."""
    root = discover_root(cfg)
    if not root:
        return {"ok": False, "root": "", "tree": [], "articles": [],
                "groups": [], "counts": {"articles": 0, "words": 0}}
    d = _docs_dir(root)
    out = []
    seen = set()
    tree = _normalize(_raw_tree(root), d, [], out, seen)

    extras = []
    hidden_extras = {"dev"}
    for p in sorted(d.glob("*.md")):
        name = p.stem
        if name in seen or name.startswith(".") or name in hidden_extras:
            continue
        meta = _article_meta(d, name)
        if meta["missing"]:
            continue
        meta["group"] = ["Прочее"]
        extras.append(meta)
        out.append(meta)

    groups = []
    for node in tree:
        if node.get("type") == "heading":
            groups.append({
                "title": node.get("title", ""),
                "count": _count_articles(node),
            })

    return {
        "ok": True,
        "root": str(root),
        "docs_dir": str(d),
        "tree": tree,
        "articles": out,
        "extras": extras,
        "groups": groups,
        "counts": {
            "articles": len(out),
            "words": sum(a.get("words", 0) for a in out),
        },
    }


def _count_articles(node):
    n = 0
    for child in node.get("children") or []:
        if child.get("type") in ("article", "doc"):
            n += 1
        if child.get("children"):
            n += _count_articles(child)
    return n


def _flat_names(tree):
    names = []

    def walk(nodes):
        for n in nodes:
            if n.get("type") in ("article", "doc") and n.get("name"):
                if n.get("name") not in names:
                    names.append(n["name"])
            walk(n.get("children") or [])

    walk(tree)
    return names


def article(name, cfg=None):
    root = discover_root(cfg)
    if not root:
        raise FileNotFoundError("документация не найдена")
    name = re.sub(r"\.md$", "", (name or "").strip())
    if not re.fullmatch(r"[A-Za-z0-9_\-]+", name or ""):
        raise ValueError("некорректное имя статьи")
    d = _docs_dir(root)
    path = d / (name + ".md")
    if not path.is_file():
        raise FileNotFoundError(name)
    text = _read(path)
    meta = _article_meta(d, name)
    idx = index(cfg)
    names = _flat_names(idx["tree"])
    if name not in names:
        names.append(name)
    try:
        pos = names.index(name)
        prev_name = names[pos - 1] if pos > 0 else None
        next_name = names[pos + 1] if pos + 1 < len(names) else None
    except ValueError:
        prev_name = next_name = None

    titles = {a["name"]: a["title"] for a in idx["articles"]}

    def nav(n):
        return {"name": n, "title": titles.get(n, n)} if n else None

    group = next((a.get("group") for a in idx["articles"]
                  if a["name"] == name), ["Прочее"])
    return {
        "name": name,
        "title": meta["title"],
        "status": meta["status"],
        "status_title": STATUS_BANNERS.get(meta["status"], ("", ""))[0],
        "status_text": STATUS_BANNERS.get(meta["status"], ("", ""))[1],
        "words": meta["words"],
        "minutes": meta["minutes"],
        "group": group,
        "path": str(path),
        "markdown": text,
        "prev": nav(prev_name),
        "next": nav(next_name),
    }


def _clean_for_search(text):
    text = re.sub(r"```.*?```", " ", text, flags=re.S)
    text = re.sub(r"!\[[^\]]*\]\([^)]*\)", " ", text)
    text = re.sub(r"\[([^\]]*)\]\([^)]*\)", r"\1", text)
    text = re.sub(r"<[^>]+>", " ", text)
    text = re.sub(r"(?m)^:::[A-Za-z0-9_-]*\s*$", " ", text)
    text = re.sub(r"(?m)^---+$", " ", text)
    text = re.sub(r"(?m)^\d+\^\s+", " ", text)
    text = re.sub(r"[`*_>#|]", " ", text)
    return text


def search(query, cfg=None, limit=40):
    q = (query or "").strip()
    if len(q) < 2:
        return {"items": [], "total": 0, "query": q}
    root = discover_root(cfg)
    if not root:
        return {"items": [], "total": 0, "query": q}
    d = _docs_dir(root)
    idx = index(cfg)
    ql = q.lower()
    rx = re.compile(re.escape(q), re.IGNORECASE)
    items = []
    for meta in idx["articles"]:
        path = d / (meta["name"] + ".md")
        raw = _read(path)
        if not raw:
            continue
        title = meta["title"]
        clean = _clean_for_search(raw)
        low = clean.lower()
        title_hit = ql in title.lower()
        hits = len(rx.findall(clean))
        if not hits and not title_hit:
            continue
        m = rx.search(clean)
        snippet = ""
        line = 0
        if m:
            before = clean[:m.start()]
            line = before.count("\n") + 1
            start = max(0, m.start() - 90)
            end = min(len(clean), m.end() + 110)
            snippet = re.sub(r"\s+", " ", clean[start:end]).strip()
        score = hits + (120 if title_hit else 0)
        items.append({
            "name": meta["name"], "title": title,
            "group": meta.get("group") or [],
            "status": meta.get("status", ""),
            "line": line, "snippet": snippet, "score": score,
        })
    items.sort(key=lambda x: (-x["score"], x["title"].lower()))
    total = len(items)
    return {"items": items[:limit], "total": total, "query": q}


# --------------------------------------------------------------- файлы

def asset_path(rel, cfg=None, kind="img"):
    root = discover_root(cfg)
    if not root:
        raise FileNotFoundError("документация не найдена")
    root = root.resolve()
    rel = (rel or "").replace("\\", "/").lstrip("/")
    if kind == "download":
        base = root / "materials" / "articles"
        rel = re.sub(r"^(docs/)?download/", "", rel)
    else:
        base = _docs_dir(root)
        rel = re.sub(r"^docs/", "", rel)
    p = (base / rel).resolve()
    if base.resolve() not in p.parents and p != base.resolve():
        raise PermissionError("путь вне документации")
    if not p.is_file():
        # Иногда картинки лежат прямо в docs/img, а ссылка относительная.
        alt = (_docs_dir(root) / "img" / Path(rel).name).resolve()
        if alt.is_file():
            return alt
        raise FileNotFoundError(rel)
    return p
