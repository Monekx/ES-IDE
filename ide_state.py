# -*- coding: utf-8 -*-
"""Стандартные каталоги BL Mod IDE: конфиг, кэш и данные.

Linux/BSD:
  конфиг  $XDG_CONFIG_HOME/bl-mod-ide  (~/.config/bl-mod-ide)
  кэш     $XDG_CACHE_HOME/bl-mod-ide   (~/.cache/bl-mod-ide)
  данные  $XDG_DATA_HOME/bl-mod-ide    (~/.local/share/bl-mod-ide)

Windows:
  конфиг  %APPDATA%\\bl-mod-ide
  кэш     %LOCALAPPDATA%\\bl-mod-ide
  данные  %LOCALAPPDATA%\\bl-mod-ide

macOS:
  конфиг  ~/Library/Application Support/bl-mod-ide
  кэш     ~/Library/Caches/bl-mod-ide
  данные  ~/Library/Application Support/bl-mod-ide

Пути можно переопределить переменными BL_CONFIG_DIR, BL_CACHE_DIR и
BL_DATA_DIR (указываются полные каталоги приложения).
"""
from __future__ import annotations

import os
import sys
from pathlib import Path

APP = "bl-mod-ide"


def _path(value):
    """Абсолютный путь из переменной окружения или None."""
    if not value:
        return None
    try:
        p = Path(str(value)).expanduser()
    except (OSError, ValueError):
        return None
    return p if p.is_absolute() else None


def _env(name):
    return _path(os.environ.get(name))


def _home():
    return Path.home()


def _windows_local():
    return _env("LOCALAPPDATA") or _home() / "AppData" / "Local"


def _windows_roaming():
    return _env("APPDATA") or _windows_local()


def _config_home():
    if os.name == "nt":
        return _windows_roaming()
    if sys.platform == "darwin":
        return _home() / "Library" / "Application Support"
    return _env("XDG_CONFIG_HOME") or _home() / ".config"


def _cache_home():
    if os.name == "nt":
        return _windows_local()
    if sys.platform == "darwin":
        return _home() / "Library" / "Caches"
    return _env("XDG_CACHE_HOME") or _home() / ".cache"


def _data_home():
    if os.name == "nt":
        return _windows_local()
    if sys.platform == "darwin":
        return _home() / "Library" / "Application Support"
    return _env("XDG_DATA_HOME") or _home() / ".local" / "share"


def _app_dir(override, home):
    return _env(override) or (home / APP)


def config_dir():
    return _app_dir("BL_CONFIG_DIR", _config_home())


def cache_dir():
    return _app_dir("BL_CACHE_DIR", _cache_home())


def data_dir():
    return _app_dir("BL_DATA_DIR", _data_home())


def config_path():
    return config_dir() / "config.json"


def ensure_dir(path):
    p = Path(path)
    p.mkdir(parents=True, exist_ok=True)
    return p
