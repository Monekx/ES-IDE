@echo off
setlocal EnableExtensions
title BL Mod IDE
cd /d "%~dp0"

set "PORT=%BL_PORT%"
if "%PORT%"=="" set "PORT=8765"
set "HOST=%BL_HOST%"
if "%HOST%"=="" set "HOST=127.0.0.1"
set "NO_WINDOW=%BL_NO_WINDOW%"

where go >nul 2>&1
if errorlevel 1 (
  if exist "%~dp0bl_mod_ide.exe" goto run
  echo [ERROR] Go не найден и bl_mod_ide.exe отсутствует.
  echo Установите Go 1.22+ или положите bl_mod_ide.exe рядом с run.bat.
  pause
  exit /b 1
)

if not exist "%~dp0bl_mod_ide.exe" goto build
for %%F in ("%~dp0*.go") do (
  for %%B in ("%~dp0bl_mod_ide.exe") do (
    if "%%~tF" GTR "%%~tB" goto build
  )
)
goto run

:build
echo [INFO] Сборка BL Mod IDE (Go backend + web UI)...
go build -o "%~dp0bl_mod_ide.exe" .
if errorlevel 1 (
  echo [ERROR] Сборка не удалась.
  pause
  exit /b 1
)

:run
echo [INFO] Запуск BL Mod IDE...
if "%NO_WINDOW%"=="1" (
  "%~dp0bl_mod_ide.exe" --host "%HOST%" --port "%PORT%" --server %*
) else (
  "%~dp0bl_mod_ide.exe" --host "%HOST%" --port "%PORT%" --window %*
)
set "RC=%ERRORLEVEL%"
echo.
if "%RC%"=="0" (
  echo [INFO] Приложение закрыто.
) else (
  echo [ERROR] Приложение завершилось с кодом %RC%.
)
pause
exit /b %RC%
