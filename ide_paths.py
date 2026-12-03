# -*- coding: utf-8 -*-
"""Поиск игры, Steam и workshop на Linux, Windows и macOS.

Никаких путей «для этой машины»: всё, что можно, находится автоматически.
Явные пути можно задать переменными окружения:

    BL_GAME_DIR       — папка игры (та, где лежит game/archive.rpa)
    BL_WORKSHOP_DIR   — папка workshop/content/331470
    BL_STEAM_ROOT     — корень Steam (где лежит steamapps)
"""
import os
import re
import sys
import time
from pathlib import Path

APP_ID = "331470"
GAME_NAMES = (
    "Everlasting Summer",
    "EverlastingSummer",
    "Everlasting_Summer",
    "Everlasting Summer 2",
    "Бесконечное лето",
    "Бесконечное Лето",
)

IS_WINDOWS = os.name == "nt"
IS_MAC = sys.platform == "darwin"

_CACHE_TTL = 60.0
_CACHE = {"at": 0.0, "data": None}


# ------------------------------------------------------------------ helpers

def _env_path(name):
    value = (os.environ.get(name) or "").strip().strip('"').strip("'")
    return Path(value).expanduser() if value else None


def _norm(path):
    try:
        return os.path.normcase(os.path.abspath(str(path)))
    except OSError:
        return str(path)


def _dedupe(paths):
    out, seen = [], set()
    for p in paths:
        if not p:
            continue
        p = Path(p).expanduser()
        key = _norm(p)
        if key in seen:
            continue
        seen.add(key)
        out.append(p)
    return out


def _read_text(path, limit=2_000_000):
    try:
        data = Path(path).read_bytes()
    except OSError:
        return ""
    return data[:limit].decode("utf-8", errors="replace")


def _child_dirs(path, limit=80):
    try:
        items = []
        with os.scandir(path) as it:
            for entry in it:
                if len(items) >= limit:
                    break
                try:
                    if entry.is_dir():
                        items.append(Path(entry.path))
                except OSError:
                    continue
        return items
    except OSError:
        return []


def looks_like_game(path):
    """Игра узнаётся по game/archive.rpa — так не спутать с чем-то ещё."""
    try:
        p = Path(path)
        return (p / "game" / "archive.rpa").is_file()
    except OSError:
        return False


# --------------------------------------------------------------- Steam roots

def _windows_steam_roots():
    out = []
    try:
        import winreg
    except ImportError:
        winreg = None

    if winreg:
        checks = (
            (winreg.HKEY_CURRENT_USER, r"Software\Valve\Steam", ("SteamPath",)),
            (winreg.HKEY_LOCAL_MACHINE, r"SOFTWARE\WOW6432Node\Valve\Steam", ("InstallPath",)),
            (winreg.HKEY_LOCAL_MACHINE, r"SOFTWARE\Valve\Steam", ("InstallPath",)),
        )
        for hive, key, names in checks:
            try:
                with winreg.OpenKey(hive, key) as reg:
                    for name in names:
                        try:
                            value, _ = winreg.QueryValueEx(reg, name)
                        except OSError:
                            continue
                        if value:
                            out.append(Path(value))
            except OSError:
                continue

    for env in ("ProgramFiles(x86)", "ProgramFiles"):
        base = os.environ.get(env)
        if base:
            out.append(Path(base) / "Steam")

    drive = os.environ.get("SystemDrive", "C:")
    out.append(Path(drive + "/") / "Steam")

    for letter in "CDEFGHIJKLMNOPQRSTUVWXYZ":
        root = Path(letter + ":/")
        try:
            if not root.exists():
                continue
        except OSError:
            continue
        out.extend((root / "Steam", root / "SteamLibrary", root / "Games" / "Steam"))
    return out


def _unix_steam_roots():
    home = Path.home()
    out = [
        home / ".steam" / "steam",
        home / ".steam" / "root",
        home / ".local" / "share" / "Steam",
        home / ".var" / "app" / "com.valvesoftware.Steam" / ".local" / "share" / "Steam",
        home / "snap" / "steam" / "common" / ".local" / "share" / "Steam",
        home / "snap" / "steam" / "common" / ".steam" / "steam",
    ]
    if IS_MAC:
        out.append(home / "Library" / "Application Support" / "Steam")

    # Steam в Wine/Proton-префиксах
    wine_bases = [home / ".wine", home / ".local" / "share" / "wineprefixes"]
    try:
        wine_bases += [p for p in home.glob(".wine*") if p.is_dir()]
    except OSError:
        pass
    for base in _dedupe(wine_bases):
        if not base.is_dir():
            continue
        prefixes = [base] if (base / "drive_c").is_dir() else _child_dirs(base)
        for prefix in prefixes:
            drive_c = prefix / "drive_c"
            if not drive_c.is_dir():
                continue
            out.extend((
                drive_c / "Program Files (x86)" / "Steam",
                drive_c / "Program Files" / "Steam",
                drive_c / "Steam",
            ))
    return out


def steam_roots():
    """Все известные корни Steam, которые реально существуют."""
    roots = []
    for env in ("BL_STEAM_ROOT", "STEAM_ROOT"):
        p = _env_path(env)
        if p:
            roots.append(p)
    roots += _windows_steam_roots() if IS_WINDOWS else _unix_steam_roots()
    return _dedupe(p for p in roots if (Path(p) / "steamapps").is_dir())


# ----------------------------------------------------------- Steam libraries

def _vdf_paths(text):
    out = []
    for m in re.finditer(r'"path"\s+"([^"]+)"', text):
        out.append(Path(m.group(1).replace("\\\\", "\\")))
    # старый формат libraryfolders.vdf
    for m in re.finditer(r'"BaseInstallFolder_\d+"\s+"([^"]+)"', text):
        out.append(Path(m.group(1).replace("\\\\", "\\")))
    return out


def steam_libraries(roots=None):
    roots = steam_roots() if roots is None else roots
    libraries = []
    for root in roots:
        root = Path(root)
        if not (root / "steamapps").is_dir():
            continue
        libraries.append(root)
        for vdf in (root / "steamapps" / "libraryfolders.vdf",
                    root / "config" / "libraryfolders.vdf"):
            if vdf.is_file():
                libraries += [p for p in _vdf_paths(_read_text(vdf, 200_000))
                              if (p / "steamapps").is_dir()]
    return _dedupe(libraries)


def _steam_installdir(library):
    acf = Path(library) / "steamapps" / f"appmanifest_{APP_ID}.acf"
    if not acf.is_file():
        return None
    m = re.search(r'"installdir"\s+"([^"]+)"', _read_text(acf, 200_000))
    return m.group(1).replace("\\\\", "\\") if m else None


# ------------------------------------------------------------ game scanning

def _extra_game_bases():
    """Места, где игра может лежать вне Steam (портативная копия и т.п.)."""
    home = Path.home()
    bases = [
        home / "Games", home / "games", home / "Games" / "Steam",
        home, Path("/opt"), Path("/usr/local/games"), Path("/usr/games"),
    ]
    if IS_WINDOWS:
        for letter in "CDEFGHIJKLMNOPQRSTUVWXYZ":
            root = Path(letter + ":/")
            try:
                if not root.exists():
                    continue
            except OSError:
                continue
            bases += [root, root / "Games", root / "Game", root / "Program Files",
                      root / "Program Files (x86)"]
    else:
        for top in (Path("/mnt"), Path("/media"), Path("/run/media")):
            for one in _child_dirs(top):
                bases.append(one)
                for two in _child_dirs(one, limit=40):
                    bases.append(two)
        if IS_MAC:
            bases += [home / "Applications", Path("/Applications")]
    return _dedupe(b for b in bases if b and b.is_dir())


def _scan_bases(bases):
    found = []
    for base in bases:
        direct = [base] + [base / name for name in GAME_NAMES]
        children = _child_dirs(base, limit=120)
        for child in children:
            direct.append(child)
            direct.extend(child / name for name in GAME_NAMES)
        for candidate in direct:
            if looks_like_game(candidate):
                found.append(candidate)
    return found


def _game_candidates(libraries):
    """[(path, source)] — сначала Steam (appmanifest + common), затем обычный поиск."""
    out, seen = [], set()

    def add(path, source):
        key = _norm(path)
        if key in seen or not looks_like_game(path):
            return
        seen.add(key)
        out.append({"path": str(Path(path)), "source": source})

    for lib in libraries:
        common = Path(lib) / "steamapps" / "common"
        names = []
        installdir = _steam_installdir(lib)
        if installdir:
            names.append(installdir)
        names.extend(GAME_NAMES)
        for name in names:
            add(common / name, f"Steam: {lib}")
        for child in _child_dirs(common, limit=400):
            add(child, f"Steam: {lib}")

    extra = _env_path("BL_GAME_DIR")
    if extra:
        add(extra, "переменная BL_GAME_DIR")

    for p in _scan_bases(_extra_game_bases()):
        add(p, "поиск по дискам")
    return out


def _workshop_candidates(libraries, games):
    out, seen = [], set()

    def add(path, source, exists):
        path = Path(path)
        key = _norm(path)
        if key in seen:
            return
        seen.add(key)
        out.append({"path": str(path), "source": source, "exists": bool(exists)})

    for lib in libraries:
        p = Path(lib) / "steamapps" / "workshop" / "content" / APP_ID
        add(p, f"Steam: {lib}", p.is_dir())

    for game in games:
        for parent in Path(game["path"]).parents:
            if (parent / "steamapps").is_dir():
                p = parent / "steamapps" / "workshop" / "content" / APP_ID
                add(p, f"рядом с игрой: {parent}", p.is_dir())
                break

    env = _env_path("BL_WORKSHOP_DIR")
    if env:
        add(env, "переменная BL_WORKSHOP_DIR", env.is_dir())

    if not out:
        # Steam не найден, но папку всё равно предлагаем — установка создаст её.
        home = Path.home()
        if IS_WINDOWS:
            program = os.environ.get("ProgramFiles(x86)") or os.environ.get("ProgramFiles")
            if program:
                add(Path(program) / "Steam" / "steamapps" / "workshop" / "content" / APP_ID,
                    "по умолчанию", False)
        else:
            add(home / ".local" / "share" / "Steam" / "steamapps" / "workshop" / "content" / APP_ID,
                "по умолчанию", False)
            add(home / ".steam" / "steam" / "steamapps" / "workshop" / "content" / APP_ID,
                "по умолчанию", False)
    return out


# ------------------------------------------------------------------ public

def discover(refresh=False):
    """Полная картина: где игра, где workshop, какие Steam-библиотеки есть."""
    now = time.time()
    if not refresh and _CACHE["data"] and now - _CACHE["at"] < _CACHE_TTL:
        return _CACHE["data"]

    roots = steam_roots()
    libraries = steam_libraries(roots)
    games = _game_candidates(libraries)
    workshops = _workshop_candidates(libraries, games)
    data = {
        "platform": "windows" if IS_WINDOWS else "macos" if IS_MAC else "linux",
        "steam_roots": [str(p) for p in roots],
        "libraries": [str(p) for p in libraries],
        "games": games,
        "workshops": workshops,
        "game": games[0]["path"] if games else "",
        "workshop": next((w["path"] for w in workshops if w["exists"]),
                         workshops[0]["path"] if workshops else ""),
    }
    _CACHE["at"] = now
    _CACHE["data"] = data
    return data


def validate_game_dir(path):
    return looks_like_game(Path(path).expanduser()) if str(path or "").strip() else False


def validate_workshop_dir(path):
    """Папка может ещё не существовать — установка её создаст."""
    return bool(str(path or "").strip())
