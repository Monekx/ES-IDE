@echo off
setlocal EnableExtensions
title BL Mod IDE (Electron)
cd /d "%~dp0"

set "PORT=%BL_PORT%"
if "%PORT%"=="" set "PORT=8765"
set "HOST=%BL_HOST%"
if "%HOST%"=="" set "HOST=127.0.0.1"

where go >nul 2>&1
if errorlevel 1 (
  if exist "%~dp0bl_mod_ide.exe" goto run
  echo [ERROR] Go не найден и bl_mod_ide.exe отсутствует.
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
echo [INFO] Сборка BL Mod IDE (Go backend)...
go build -o "%~dp0bl_mod_ide.exe" .
if errorlevel 1 (
  echo [ERROR] Сборка backend не удалась.
  pause
  exit /b 1
)

:run
set "BL_HOST=%HOST%"
set "BL_PORT=%PORT%"
if not "%ELECTRON_BIN%"=="" (
  "%ELECTRON_BIN%" "%~dp0desktop\electron"
) else (
  where electron >nul 2>&1
  if errorlevel 1 (
    echo [ERROR] Electron не найден. Установи Electron или задай ELECTRON_BIN.
    pause
    exit /b 1
  )
  electron "%~dp0desktop\electron"
)
set "RC=%ERRORLEVEL%"
exit /b %RC%
