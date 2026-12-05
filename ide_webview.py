# -*- coding: utf-8 -*-
"""Отдельное окно для BL Mod IDE без Electron.

Порядок выбора:
1. нативный WebView (Linux: GTK3 + WebKit2 4.1);
2. Chromium/Chrome/Edge/Brave в режиме ``--app`` — отдельное окно без вкладок;
3. обычный браузер по умолчанию.

Модуль не обязателен для работы сервера: если ничего не найдено, IDE просто
откроется в браузере.
"""
from __future__ import annotations

import os
import shutil
import subprocess
import sys
import webbrowser
from pathlib import Path
from urllib.parse import urlparse

import ide_state

TITLE = "BL Mod IDE"
WINDOW_SIZE = (1440, 920)


def has_display() -> bool:
    """Есть ли графическая сессия (для Linux)."""
    if sys.platform.startswith("linux"):
        return bool(os.environ.get("DISPLAY") or os.environ.get("WAYLAND_DISPLAY"))
    return True


def _native_backend():
    """Возвращает (Gtk, WebKit2) или None, если GTK/WebKit недоступны."""
    if not sys.platform.startswith("linux"):
        return None
    try:
        import gi

        gi.require_version("Gtk", "3.0")
        gi.require_version("WebKit2", "4.1")
        from gi.repository import Gtk, WebKit2
    except Exception:
        return None
    return Gtk, WebKit2


def _same_origin(a: str, b: str) -> bool:
    try:
        pa, pb = urlparse(a), urlparse(b)
        return pa.scheme in ("http", "https") and pa.netloc == pb.netloc
    except Exception:
        return False


def _state_dirs() -> tuple[Path, Path]:
    return ide_state.data_dir() / "webview", ide_state.cache_dir() / "webview"


def _make_view(WebKit2):
    """WebView с постоянным профилем, чтобы не терять localStorage."""
    try:
        data_dir, cache_dir = _state_dirs()
        data_dir.mkdir(parents=True, exist_ok=True)
        cache_dir.mkdir(parents=True, exist_ok=True)
        manager = WebKit2.WebsiteDataManager(
            base_data_directory=str(data_dir),
            base_cache_directory=str(cache_dir),
        )
        context = WebKit2.WebContext.new_with_website_data_manager(manager)
        return WebKit2.WebView.new_with_context(context)
    except Exception:
        return WebKit2.WebView()


def open_native(url: str) -> bool:
    backend = _native_backend()
    if not backend:
        return False
    Gtk, WebKit2 = backend

    window = Gtk.Window(title=TITLE)
    window.set_default_size(*WINDOW_SIZE)
    window.set_position(Gtk.WindowPosition.CENTER)
    window.connect("destroy", Gtk.main_quit)

    view = _make_view(WebKit2)
    settings = view.get_settings()
    for prop, value in (
        ("enable-developer-extras", True),
        ("enable-media-stream", True),
        ("enable-webaudio", True),
        ("enable-mediasource", True),
        ("javascript-can-open-windows-automatically", False),
    ):
        try:
            settings.set_property(prop, value)
        except Exception:
            pass
    # Внешние ссылки открываем в системном браузере, IDE остаётся на месте.
    def on_decide(_view, decision, decision_type):
        try:
            if decision_type != WebKit2.PolicyDecisionType.NAVIGATION_ACTION:
                return False
            action = decision.get_navigation_action()
            if action.get_navigation_type() != WebKit2.NavigationType.LINK_CLICKED:
                return False
            uri = action.get_request().get_uri() or ""
            if uri and not _same_origin(uri, url):
                webbrowser.open(uri)
                decision.ignore()
                return True
        except Exception:
            pass
        return False

    try:
        view.connect("decide-policy", on_decide)
    except Exception:
        pass

    # F11 — полноэкранный режим.
    def on_key(_window, event):
        try:
            if event.keyval == 0xFFC8:  # F11
                if _window.get_window() is not None:
                    state = _window.get_window().get_state()
                    if state & 0x00000040:  # GDK_WINDOW_STATE_FULLSCREEN
                        _window.unfullscreen()
                    else:
                        _window.fullscreen()
                return True
        except Exception:
            pass
        return False

    try:
        window.connect("key-press-event", on_key)
    except Exception:
        pass

    view.load_uri(url)
    window.add(view)
    window.show_all()
    Gtk.main()
    return True


def _browser_candidates() -> list[str]:
    found: list[str] = []
    names = (
        "chromium",
        "chromium-browser",
        "google-chrome",
        "google-chrome-stable",
        "brave-browser",
        "brave",
        "microsoft-edge",
        "microsoft-edge-stable",
    )
    for name in names:
        path = shutil.which(name)
        if path:
            found.append(path)

    if sys.platform.startswith("win"):
        roots = [
            os.environ.get("PROGRAMFILES", r"C:\Program Files"),
            os.environ.get("PROGRAMFILES(X86)", r"C:\Program Files (x86)"),
            os.environ.get("LOCALAPPDATA", ""),
        ]
        rels = (
            r"Google\Chrome\Application\chrome.exe",
            r"Microsoft\Edge\Application\msedge.exe",
            r"BraveSoftware\Brave-Browser\Application\brave.exe",
        )
        for root in roots:
            if not root:
                continue
            for rel in rels:
                path = Path(root) / rel
                if path.is_file():
                    found.append(str(path))
    elif sys.platform == "darwin":
        for rel in (
            "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome",
            "/Applications/Microsoft Edge.app/Contents/MacOS/Microsoft Edge",
            "/Applications/Brave Browser.app/Contents/MacOS/Brave Browser",
        ):
            if Path(rel).is_file():
                found.append(rel)
    return found


def open_browser_app(url: str) -> bool:
    exe = next(iter(_browser_candidates()), None)
    if not exe:
        return False
    profile = ide_state.data_dir() / "browser"
    try:
        profile.mkdir(parents=True, exist_ok=True)
    except OSError:
        return False
    args = [
        exe,
        f"--app={url}",
        f"--window-size={WINDOW_SIZE[0]},{WINDOW_SIZE[1]}",
        f"--user-data-dir={profile}",
        "--no-first-run",
        "--no-default-browser-check",
        "--disable-features=Translate",
    ]
    if sys.platform.startswith("linux"):
        args.append("--class=BLModIDE")
    try:
        proc = subprocess.Popen(
            args,
            stdout=subprocess.DEVNULL,
            stderr=subprocess.DEVNULL,
        )
        code = proc.wait()
        return code == 0
    except Exception:
        return False


def open_window(url: str, prefer_native: bool = True) -> bool:
    """Открывает окно. True — окно было показано (нативно или браузером-приложением)."""
    if prefer_native:
        try:
            if open_native(url):
                return True
        except Exception as exc:  # pragma: no cover - зависит от окружения
            print(f"· нативное окно недоступно: {exc}", flush=True)

    if open_browser_app(url):
        return True

    try:
        webbrowser.open(url)
    except Exception:
        pass
    return False


if __name__ == "__main__":
    if len(sys.argv) < 2:
        print("usage: python3 ide_webview.py URL")
        raise SystemExit(2)
    raise SystemExit(0 if open_window(sys.argv[1]) else 1)
