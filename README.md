# BL Mod IDE

Локальная IDE для модов «Бесконечного Лета» (Ren'Py).

- Бэкенд: Go (стандартная библиотека), один бинарник.
- UI: существующий Web UI (`web/`) в оболочке **Electron** (desktop-окно).
- Также сохранён режим запуска web UI в браузере/`--app` окне Chromium.

## Запуск (Electron, рекомендуемый)

### Linux / macOS

```bash
./run-electron.sh
```

Скрипт:
- собирает `./bl_mod_ide` (Go backend), если нужно;
- запускает backend (`--server`);
- открывает Web UI в Electron.

Переменные:

```bash
BL_PORT=9000 ./run-electron.sh
BL_HOST=127.0.0.1 ./run-electron.sh
ELECTRON_BIN=/usr/lib/electron43/electron ./run-electron.sh
```

### Windows

```bat
run-electron.bat
```

Нужен установленный Electron (`electron` в PATH) или переменная `ELECTRON_BIN`.

## Запуск без Electron (fallback)

### Linux / macOS

```bash
./run.sh
```

По умолчанию открывает web UI в отдельном окне браузера в `--app` режиме (если найден Chromium/Chrome/Edge/Brave), иначе в обычном браузере.

Только сервер:

```bash
BL_NO_WINDOW=1 ./run.sh
```

### Windows

```bat
run.bat
```

## Сборка backend вручную

```bash
go build -o bl_mod_ide .
./bl_mod_ide --server --host 127.0.0.1 --port 8765
```

После этого можно открыть `http://127.0.0.1:8765/` или запустить Electron-оболочку.

## Экспериментальный нативный GUI (Fyne)

В репозитории есть экспериментальный нативный UI, но он не основной.
Сборка (требует CGO + Fyne deps):

```bash
go build -tags nativeui -o bl_mod_ide_native .
./bl_mod_ide_native --gui
```

## Примечания

- Первый запуск может индексировать `archive.rpa` (занимает немного времени).
- Пути к игре ищутся автоматически, но их можно задать в настройках UI.
- Для превью видео желателен `ffmpeg` (опционально).
