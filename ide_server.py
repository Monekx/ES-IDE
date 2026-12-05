# -*- coding: utf-8 -*-
"""BL Mod IDE — локальный сервер.

Запуск:  python3 ide_server.py [--port 8765] [--host 127.0.0.1] [--open]
"""
import argparse
import json
import mimetypes
import re
import sys
import threading
import traceback
import urllib.parse
import webbrowser
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path

import ide_assets as A
import ide_docs as DOC
import ide_paths as D
import ide_project as P
import ide_rpy as R

IDE_DIR = Path(__file__).resolve().parent
if str(IDE_DIR) not in sys.path:
    sys.path.insert(0, str(IDE_DIR))
WEB_DIR = IDE_DIR / "web"

MIME = {
    ".html": "text/html; charset=utf-8",
    ".js": "text/javascript; charset=utf-8",
    ".css": "text/css; charset=utf-8",
    ".json": "application/json; charset=utf-8",
    ".png": "image/png", ".jpg": "image/jpeg", ".jpeg": "image/jpeg",
    ".webp": "image/webp", ".gif": "image/gif", ".svg": "image/svg+xml",
    ".ogg": "audio/ogg", ".mp3": "audio/mpeg", ".wav": "audio/wav",
    ".opus": "audio/opus", ".woff2": "font/woff2", ".ttf": "font/ttf",
    ".webm": "video/webm", ".mp4": "video/mp4", ".m4v": "video/mp4",
    ".mkv": "video/x-matroska", ".ogv": "video/ogg", ".mov": "video/quicktime",
    ".avi": "video/x-msvideo",
    ".rpy": "text/plain; charset=utf-8", ".txt": "text/plain; charset=utf-8",
    ".md": "text/markdown; charset=utf-8",
}

STATE = {
    "config": P.load_config(),
    "assets": None,
    "assets_lock": threading.Lock(),
}


def get_assets():
    with STATE["assets_lock"]:
        if STATE["assets"] is None:
            cfg = STATE["config"]
            print("· индексирую базовые ассеты…", flush=True)
            STATE["assets"] = A.BaseAssets(cfg["game_dir"])
            a = STATE["assets"]
            print(f"· фонов {len(a.bg_files)}, CG {len(a.cg_files)}, "
                  f"спрайтов {len(a.sprite_names)}, музыки {len(a.music_files)}, "
                  f"звуков {len(a.sfx_files)}, видео {len(a.video_files)}", flush=True)
        return STATE["assets"]


def project_by_name(name):
    cfg = STATE["config"]
    root = Path(cfg["projects_root"]).resolve()
    p = (root / name).resolve()
    if root not in p.parents:
        raise ValueError("проект вне корня")
    if not (p / "game").is_dir():
        raise FileNotFoundError(name)
    return P.Project(p)


class Handler(BaseHTTPRequestHandler):
    protocol_version = "HTTP/1.1"
    server_version = "BLModIDE/1.0"

    # ---------- инфраструктура ----------
    def log_message(self, fmt, *args):
        if "--verbose" in sys.argv:
            sys.stderr.write("%s - %s\n" % (self.address_string(), fmt % args))

    # ---------- защита локального сервера ----------
    HOSTS = {"127.0.0.1", "localhost", "::1"}

    def _local_origin(self, header):
        """Origin/Host вида «127.0.0.1:8765» (или «[::1]:8765») — это мы же."""
        raw = (header or "").strip().lower()
        m = re.match(r"^(?:(?:https?)://)?(\[[^\]]+\]|[^:/\s]+)(?::(\d+))?$", raw)
        if not m:
            return False
        name = m.group(1).strip("[]")
        port = int(m.group(2)) if m.group(2) else 80
        return name in self.HOSTS and port == self.server.server_address[1]

    def guard(self):
        """Отсекает чужие веб-страницы (CSRF) и DNS rebinding.

        Браузер всегда шлёт Origin для POST, поэтому страница со стороннего
        сайта не сможет писать файлы через локальный порт. Host сверяется,
        чтобы имя, указывающее на 127.0.0.1 через DNS, тоже не прошло.
        """
        if not self._local_origin(self.headers.get("Host")):
            self.error(403, "доступ только с локального адреса")
            return False
        origin = self.headers.get("Origin")
        if origin and not self._local_origin(origin):
            self.error(403, "доступ только с локального адреса")
            return False
        return True

    def send_bytes(self, data, mime="application/octet-stream", code=200, cache=True):
        self.send_response(code)
        self.send_header("Content-Type", mime)
        self.send_header("Content-Length", str(len(data)))
        if cache:
            self.send_header("Cache-Control", "public, max-age=86400")
        self.end_headers()
        self.wfile.write(data)

    def send_json(self, obj, code=200):
        data = json.dumps(obj, ensure_ascii=False).encode("utf-8")
        self.send_bytes(data, "application/json; charset=utf-8", code, cache=False)

    def error(self, code, message):
        self.send_json({"error": message}, code)

    def body(self):
        n = int(self.headers.get("Content-Length") or 0)
        if n > 64 * 1024 * 1024:
            self.close_connection = True
            raise ValueError("тело запроса слишком большое")
        return self.rfile.read(n) if n else b""

    def body_json(self):
        raw = self.body()
        if not raw:
            return {}
        return json.loads(raw.decode("utf-8"))

    def query(self):
        q = urllib.parse.urlparse(self.path).query
        return {k: v[0] for k, v in urllib.parse.parse_qs(q).items()}

    # ---------- HTTP ----------
    def do_OPTIONS(self):
        if not self.guard():
            return
        self.send_response(204)
        self.send_header("Allow", "GET, POST, OPTIONS")
        self.send_header("Content-Length", "0")
        self.end_headers()

    def do_GET(self):
        path = urllib.parse.urlparse(self.path).path
        if not self.guard():
            return
        try:
            if path.startswith("/api/"):
                return self.api_get(path)
            return self.static(path)
        except (BrokenPipeError, ConnectionResetError):
            return
        except FileNotFoundError as e:
            self.error(404, f"не найдено: {e}")
        except PermissionError as e:
            self.error(403, str(e))
        except Exception as e:
            traceback.print_exc()
            try:
                self.error(500, str(e))
            except (BrokenPipeError, ConnectionResetError):
                pass

    def do_POST(self):
        path = urllib.parse.urlparse(self.path).path
        if not self.guard():
            return
        try:
            return self.api_post(path)
        except (BrokenPipeError, ConnectionResetError):
            return
        except FileNotFoundError as e:
            self.error(404, f"не найдено: {e}")
        except FileExistsError as e:
            self.error(409, f"уже существует: {e}")
        except ValueError as e:
            self.error(400, str(e))
        except Exception as e:
            traceback.print_exc()
            try:
                self.error(500, str(e))
            except (BrokenPipeError, ConnectionResetError):
                pass

    def static(self, path):
        rel = "index.html" if path in ("/", "") else path.lstrip("/")
        if rel.startswith("static/"):
            rel = rel[len("static/"):]
        if rel == "favicon.ico":
            return self.send_bytes(
                b"<svg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 32 32'>"
                b"<rect width='32' height='32' rx='7' fill='#e0a45a'/></svg>",
                "image/svg+xml", cache=True)
        p = A.safe_join(WEB_DIR, rel)
        if not p.is_file():
            raise FileNotFoundError(rel)
        mime = MIME.get(p.suffix.lower()) or mimetypes.guess_type(str(p))[0] or "application/octet-stream"
        self.send_bytes(p.read_bytes(), mime,
                        cache=p.suffix.lower() not in (".html", ".js", ".css"))

    # ---------- GET API ----------
    def api_get(self, path):
        q = self.query()
        if path == "/api/config":
            cfg = dict(STATE["config"])
            cfg["projects"] = P.list_projects(cfg["projects_root"])
            cfg["game_ok"] = D.validate_game_dir(cfg.get("game_dir"))
            docs_root = DOC.discover_root(cfg)
            cfg["docs_ok"] = bool(docs_root)
            cfg["docs_root"] = str(docs_root) if docs_root else ""
            try:
                cfg["discovery"] = D.discover()
            except Exception:
                cfg["discovery"] = {}
            return self.send_json(cfg)

        if path == "/api/docs":
            return self.send_json(DOC.index(STATE["config"]))

        if path == "/api/docs/article":
            return self.send_json(DOC.article(q.get("name", ""), STATE["config"]))

        if path == "/api/docs/search":
            return self.send_json(DOC.search(
                q.get("q", ""), STATE["config"],
                limit=max(1, min(80, int(q.get("limit") or 40)))))

        if path in ("/api/docs/img", "/api/docs/download"):
            kind = "download" if path.endswith("download") else "img"
            p = DOC.asset_path(q.get("path", ""), STATE["config"], kind)
            mime = MIME.get(p.suffix.lower()) or mimetypes.guess_type(str(p))[0] \
                or "application/octet-stream"
            if kind == "download":
                name = urllib.parse.quote(p.name)
                self.send_response(200)
                self.send_header("Content-Type", mime)
                self.send_header("Content-Disposition",
                                 f"attachment; filename*=UTF-8''{name}")
                self.send_header("Content-Length", str(p.stat().st_size))
                self.send_header("Cache-Control", "public, max-age=3600")
                self.end_headers()
                with p.open("rb") as fh:
                    while True:
                        chunk = fh.read(65536)
                        if not chunk:
                            break
                        self.wfile.write(chunk)
                return None
            return self.send_bytes(p.read_bytes(), mime, cache=True)

        if path == "/api/discover":
            return self.send_json(D.discover(refresh=q.get("refresh") == "1"))

        if path == "/api/projects":
            return self.send_json({"projects": P.list_projects(STATE["config"]["projects_root"])})

        if path == "/api/project":
            pr = project_by_name(q.get("name", ""))
            assets = get_assets()
            info = pr.info()
            info["tree"] = pr.tree()
            info["meta"] = R.project_meta(pr.path, assets)
            return self.send_json(info)

        if path == "/api/file":
            pr = project_by_name(q.get("project", ""))
            return self.send_json(pr.read(q.get("path", "")))

        if path == "/api/history":
            pr = project_by_name(q.get("project", ""))
            rel = q.get("path", "")
            return self.send_json({
                "path": rel,
                "items": pr.history(rel),
            })

        if path == "/api/history/read":
            pr = project_by_name(q.get("project", ""))
            return self.send_json({
                "path": q.get("path", ""),
                "content": pr.history_read(q.get("path", ""), q.get("snap", "")),
            })

        if path == "/api/assets":
            assets = get_assets()
            backgrounds = [dict(e, path=assets.bg_files.get(e["key"]))
                           for e in assets.bg_entries]
            cg = [dict(e, path=assets.cg_files.get(e["key"]))
                  for e in assets.cg_entries]
            music = [dict(e, path=assets.music_files.get(e["key"]))
                     for e in assets.music_entries]
            sfx = [dict(e, path=assets.sfx_files.get(e["name"]))
                   for e in assets.sfx_entries]
            ambience = [dict(e, path=assets.amb_files.get(e["name"]))
                        for e in assets.amb_entries]
            images = {group: entries
                      for group, entries in assets.image_groups.items()}
            return self.send_json({
                "game_ok": D.validate_game_dir(STATE["config"].get("game_dir")),
                "game_dir": STATE["config"].get("game_dir", ""),
                "backgrounds": backgrounds,
                "cg": cg,
                "images": images,
                "sprites": assets.sprite_catalog(),
                "sprite_entries": assets.sprite_entries,
                "music": music,
                "sfx": sfx,
                "ambience": ambience,
                "videos": assets.video_entries,
                "counts": {
                    "backgrounds": len(assets.bg_files),
                    "cg": len(assets.cg_files),
                    "images": sum(len(v) for v in images.values()),
                    "sprites": len(assets.sprite_entries),
                    "music": len(assets.music_files),
                    "sfx": len(assets.sfx_files),
                    "ambience": len(assets.amb_files),
                    "videos": len(assets.video_files),
                },
            })

        if path == "/api/video-thumb":
            return self.serve_video_thumb(q)

        if path in ("/api/raw", "/api/thumb", "/api/sprite"):
            return self.serve_asset(path, q)

        if path == "/api/search":
            return self.search(q)

        return self.error(404, "неизвестный API-метод")

    def serve_asset(self, endpoint, q):
        src = q.get("src", "base")
        rel = q.get("path", "")
        project = q.get("project", "")
        width = int(q.get("w") or 240)

        if endpoint == "/api/sprite":
            return self.serve_sprite(q)

        mime = MIME.get(Path(rel).suffix.lower()) or mimetypes.guess_type(rel)[0] \
            or "application/octet-stream"

        if src == "project":
            pr = project_by_name(project)
            p = A.safe_join(pr.path, rel)
            if not p.is_file():
                # допускаем путь относительно game/
                p = A.safe_join(pr.game_dir, rel)
            if not p.is_file():
                raise FileNotFoundError(rel)
            if endpoint == "/api/raw" and p.suffix.lower() in A.VIDEO_EXTS:
                return self.stream_file(p, mime)
            data = p.read_bytes()
            key = ("raw", src, str(p), p.stat().st_mtime)
        elif src == "base":
            assets = get_assets()
            data = assets.rpa.read(rel)
            if data is None:
                raise FileNotFoundError(rel)
            key = ("raw", src, rel)
        else:
            raise ValueError("неизвестный источник")

        if endpoint == "/api/thumb":
            out, mime = A.cached(("thumb",) + key + (width,),
                                 lambda: A.make_thumb(data, width))
            if out is None:
                return self.error(415, "не изображение")
            return self.send_bytes(out, mime)
        self.send_media(data, mime)

    def send_media(self, data, mime):
        """Отдаёт файл с поддержкой Range (нужно для <video> и перемотки)."""
        size = len(data)
        rng = (self.headers.get("Range") or "").strip()
        m = re.match(r"bytes=(\d*)-(\d*)$", rng)
        if m and (m.group(1) or m.group(2)) and size > 0:
            if m.group(1):
                start = int(m.group(1))
                end = int(m.group(2)) if m.group(2) else size - 1
            else:
                start = max(0, size - int(m.group(2)))
                end = size - 1
            start = min(start, max(0, size - 1))
            end = min(end, size - 1)
            if start > end:
                self.send_response(416)
                self.send_header("Content-Range", f"bytes */{size}")
                self.end_headers()
                return
            chunk = data[start:end + 1]
            self.send_response(206)
            self.send_header("Content-Range", f"bytes {start}-{end}/{size}")
        else:
            chunk = data
            self.send_response(200)
        self.send_header("Content-Type", mime)
        self.send_header("Content-Length", str(len(chunk)))
        self.send_header("Accept-Ranges", "bytes")
        self.send_header("Cache-Control", "public, max-age=86400")
        self.end_headers()
        self.wfile.write(chunk)

    def stream_file(self, p, mime):
        """Потоковая отдача большого файла (видео) с Range."""
        size = p.stat().st_size
        rng = (self.headers.get("Range") or "").strip()
        m = re.match(r"bytes=(\d*)-(\d*)$", rng)
        start, end, partial = 0, max(0, size - 1), False
        if m and (m.group(1) or m.group(2)) and size > 0:
            if m.group(1):
                start = int(m.group(1))
                end = int(m.group(2)) if m.group(2) else size - 1
            else:
                start = max(0, size - int(m.group(2)))
            start = min(start, size - 1)
            end = min(end, size - 1)
            if start > end:
                self.send_response(416)
                self.send_header("Content-Range", f"bytes */{size}")
                self.end_headers()
                return
            partial = True
        length = end - start + 1
        self.send_response(206 if partial else 200)
        self.send_header("Content-Type", mime)
        self.send_header("Content-Length", str(length))
        self.send_header("Accept-Ranges", "bytes")
        if partial:
            self.send_header("Content-Range", f"bytes {start}-{end}/{size}")
        self.send_header("Cache-Control", "public, max-age=86400")
        self.end_headers()
        with p.open("rb") as fh:
            fh.seek(start)
            left = length
            while left > 0:
                chunk = fh.read(min(65536, left))
                if not chunk:
                    break
                self.wfile.write(chunk)
                left -= len(chunk)

    def serve_video_thumb(self, q):
        src = q.get("src", "project")
        rel = q.get("path", "")
        width = int(q.get("w") or 320)
        if src == "base":
            assets = get_assets()
            data = assets.rpa.read(rel)
            if data is None:
                raise FileNotFoundError(rel)
            suffix = Path(rel).suffix.lower() or ".bin"
            srcfile = A.CACHE_DIR / "video-src" / (A._digest(("base", rel)) + suffix)
            if not srcfile.is_file():
                srcfile.parent.mkdir(parents=True, exist_ok=True)
                srcfile.write_bytes(data)
            p, mtime = srcfile, 0
        else:
            pr = project_by_name(q.get("project", ""))
            p = A.safe_join(pr.path, rel)
            if not p.is_file():
                p = A.safe_join(pr.game_dir, rel)
            if not p.is_file():
                raise FileNotFoundError(rel)
            mtime = p.stat().st_mtime
        out, mime = A.cached(("vthumb", str(p), mtime, width),
                             lambda: A.video_thumb(p, width))
        if not out:
            return self.error(415, "ffmpeg не смог прочитать видео")
        self.send_bytes(out, mime)

    def serve_sprite(self, q):
        assets = get_assets()
        name = q.get("name", "").strip()
        width = int(q.get("w") or 320)
        project = q.get("project", "")
        alias = None
        if project:
            try:
                pr = project_by_name(project)
                meta = R.project_meta(pr.path, assets)
                alias = meta["aliases"].get(name)
            except Exception:
                alias = None

        if alias:
            p = A.safe_join(project_by_name(project).game_dir, alias)
            if not p.is_file():
                return self.error(404, f"нет файла {alias}")
            data = p.read_bytes()
            spec = {"w": 900, "h": 1080, "layers": [], "kind": "project"}
            layers = [data]
            key = ("sprite-project", str(p), p.stat().st_mtime)
        else:
            spec = assets.resolve_sprite(name)
            if not spec:
                return self.error(404, f"неизвестный спрайт «{name}»")
            layers = [assets.rpa.read(l["path"]) for l in spec["layers"]]
            layers = [x for x in layers if x]
            key = ("sprite-base", name, spec["w"], spec["h"])

        def build():
            return A.composite_layers(layers, spec["w"], spec["h"], width)

        out, mime = A.cached(key + (width,), build)
        if out is None:
            return self.error(415, "не удалось собрать спрайт")
        self.send_bytes(out, mime)

    def import_from_base(self):
        data = self.body_json()
        pr = project_by_name(data.get("project", ""))
        assets = get_assets()
        path = (data.get("path") or "").strip()
        group = (data.get("group") or "").strip().lower()
        if path not in assets.rpa.entries:
            raise FileNotFoundError(path)
        blob = assets.rpa.read(path)
        if blob is None:
            raise FileNotFoundError(path)
        name = Path(path).name
        if group in ("music", "sfx", "ambience", "voice", "video"):
            res = pr.import_asset(name, blob, kind=group)
        else:
            dest = P.BASE_IMAGE_DESTS.get(group, "images")
            res = pr.import_asset(name, blob, kind="image", dest_dir=dest)
        return self.send_json({"ok": True, **res})

    def import_sprite_from_base(self):
        data = self.body_json()
        pr = project_by_name(data.get("project", ""))
        assets = get_assets()
        name = (data.get("name") or "").strip()
        png = A.render_sprite_png(assets, name)
        if not png:
            return self.error(404, f"не удалось собрать спрайт «{name}»")
        filename = re.sub(r"[^0-9A-Za-z_]+", "_", name).strip("_") + ".png"
        res = pr.import_asset(filename, png, kind="sprite")
        return self.send_json({"ok": True, **res})

    def search(self, q):
        needle = (q.get("q") or "").strip()
        project = q.get("project", "")
        if not needle:
            return self.send_json({"items": [], "total": 0})
        pr = project_by_name(project)
        try:
            rx = re.compile(needle, re.IGNORECASE)
        except re.error:
            rx = re.compile(re.escape(needle), re.IGNORECASE)
        items = []
        for p in sorted(pr.path.rglob("*")):
            if not p.is_file() or p.suffix.lower() not in P.TEXT_EXTS:
                continue
            if any(part in P.IGNORE_DIRS or part.startswith(".") for part in p.parts):
                continue
            try:
                text = p.read_text(encoding="utf-8", errors="replace")
            except OSError:
                continue
            rel = str(p.relative_to(pr.path))
            for i, line in enumerate(text.splitlines(), 1):
                if rx.search(line):
                    items.append({
                        "file": rel, "line": i, "text": line.strip()[:240],
                    })
                    if len(items) >= 300:
                        break
            if len(items) >= 300:
                break
        self.send_json({"items": items, "total": len(items)})

    # ---------- POST API ----------
    def api_post(self, path):
        if path == "/api/config":
            data = self.body_json()
            cfg = dict(STATE["config"])
            old_game = cfg.get("game_dir", "")
            for k in P.CONFIG_KEYS:
                if k in data:
                    cfg[k] = data[k]
            STATE["config"] = P.save_config(cfg)
            if STATE["config"].get("game_dir") != old_game:
                STATE["assets"] = None
            return self.send_json({
                "ok": True,
                "config": STATE["config"],
                "game_ok": D.validate_game_dir(STATE["config"].get("game_dir")),
            })

        if path == "/api/projects":
            data = self.body_json()
            info = P.create_project(
                STATE["config"]["projects_root"],
                data.get("name", ""),
                data.get("title", ""),
                data.get("subtitle", ""),
                data.get("mod_id", ""),
            )
            return self.send_json({"ok": True, "project": info})

        if path == "/api/file":
            data = self.body_json()
            pr = project_by_name(data.get("project", ""))
            res = pr.write(data.get("path", ""), data.get("content", ""),
                           backup=data.get("backup", True))
            return self.send_json({"ok": True, **res})

        if path == "/api/file/create":
            data = self.body_json()
            pr = project_by_name(data.get("project", ""))
            return self.send_json({"ok": True, **pr.create_file(data.get("path", ""))})

        if path == "/api/history/restore":
            data = self.body_json()
            pr = project_by_name(data.get("project", ""))
            return self.send_json({"ok": True, **pr.history_restore(
                data.get("path", ""), data.get("snap", ""))})

        if path == "/api/lint":
            data = self.body_json()
            pr = project_by_name(data.get("project", ""))
            return self.send_json(R.lint_project(pr.path, get_assets()))

        if path == "/api/install":
            data = self.body_json()
            pr = project_by_name(data.get("project", ""))
            res = pr.install(
                data.get("workshop_dir") or STATE["config"].get("workshop_dir", ""),
                data.get("dest", ""),
            )
            return self.send_json({"ok": res["code"] == 0, **res})

        if path == "/api/upload":
            project = self.headers.get("X-Project", "")
            kind = urllib.parse.unquote(self.headers.get("X-Kind", "other"))
            filename = urllib.parse.unquote(self.headers.get("X-Filename", "file.bin"))
            pr = project_by_name(project)
            res = pr.import_asset(filename, self.body(), kind)
            return self.send_json({"ok": True, **res})

        if path == "/api/import/base":
            return self.import_from_base()

        if path == "/api/import/sprite":
            return self.import_sprite_from_base()

        if path == "/api/reload":
            STATE["assets"] = None
            return self.send_json({"ok": True})

        return self.error(404, "неизвестный API-метод")


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--host", default=None)
    ap.add_argument("--port", type=int, default=None)
    ap.add_argument("--open", action="store_true",
                    help="открыть IDE в браузере по умолчанию")
    ap.add_argument("--window", action="store_true",
                    help="открыть отдельное окно WebView (без Electron)")
    ap.add_argument("--verbose", action="store_true")
    args = ap.parse_args()

    cfg = STATE["config"]
    host = args.host or cfg.get("host", "127.0.0.1")
    port = args.port or int(cfg.get("port", 8765))

    httpd = None
    for attempt in range(20):
        try:
            httpd = ThreadingHTTPServer((host, port + attempt), Handler)
            port = port + attempt
            break
        except OSError:
            continue
    if httpd is None:
        print("Не удалось занять порт", file=sys.stderr)
        return 1

    url = f"http://{host}:{port}/"
    print(f"\n  BL Mod IDE  →  {url}\n  Ctrl+C — остановить\n", flush=True)

    if args.window:
        import ide_webview

        if not ide_webview.has_display():
            print("  Графическое окружение не найдено — окно не открываю.", flush=True)
            print(f"  Открой вручную: {url}\n", flush=True)
            try:
                httpd.serve_forever()
            except KeyboardInterrupt:
                print("\nПока.")
            return 0

        server_thread = threading.Thread(target=httpd.serve_forever, daemon=True)
        server_thread.start()
        try:
            shown = ide_webview.open_window(url)
        except KeyboardInterrupt:
            shown = True
        except Exception as exc:
            print(f"  Не удалось открыть окно: {exc}", flush=True)
            shown = False
        if not shown:
            print("  Открыто в браузере. Ctrl+C — остановить.\n", flush=True)
            try:
                while True:
                    threading.Event().wait(0.5)
            except KeyboardInterrupt:
                pass
        httpd.shutdown()
        print("\nПока.")
        return 0

    if args.open:
        threading.Timer(0.6, lambda: webbrowser.open(url)).start()
    try:
        httpd.serve_forever()
    except KeyboardInterrupt:
        print("\nПока.")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
