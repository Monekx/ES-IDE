@echo off
setlocal EnableExtensions
title Liner IDE
cd /d "%~dp0"

set "PY_CMD="
set "PY_VERSION=3.12.8"
set "PY_DIR=%~dp0.python"
set "PY_ZIP=%TEMP%\python-%PY_VERSION%-embed-amd64.zip"
set "GET_PIP=%TEMP%\get-pip.py"

rem --- 1. Local portable Python next to this script ---
if exist "%PY_DIR%\python.exe" (
    "%PY_DIR%\python.exe" -m pip --version >nul 2>&1
    if not errorlevel 1 set "PY_CMD="%PY_DIR%\python.exe""
)

rem --- 2. py launcher (must have working pip) ---
if not defined PY_CMD (
    py -3 -m pip --version >nul 2>&1
    if not errorlevel 1 set "PY_CMD=py -3"
)

rem --- 3. python on PATH (skips WindowsApps stub & broken installs) ---
if not defined PY_CMD (
    python -m pip --version >nul 2>&1
    if not errorlevel 1 set "PY_CMD=python"
)

rem --- 4. Standard per-user installation ---
if not defined PY_CMD (
    for /d %%D in ("%LocalAppData%\Programs\Python\Python3*") do (
        if not defined PY_CMD if exist "%%~fD\python.exe" (
            "%%~fD\python.exe" -m pip --version >nul 2>&1
            if not errorlevel 1 set "PY_CMD="%%~fD\python.exe""
        )
    )
)

if defined PY_CMD goto check_deps

rem --- Portable Python 3.12 Embeddable Package ---
:install_portable
echo [INFO] Working Python 3 not found - installing portable Python %PY_VERSION%...
if exist "%PY_DIR%" rmdir /s /q "%PY_DIR%" >nul 2>&1
mkdir "%PY_DIR%"

echo [INFO] Downloading Python %PY_VERSION%...
curl -fL --retry 3 -o "%PY_ZIP%" "https://www.python.org/ftp/python/%PY_VERSION%/python-%PY_VERSION%-embed-amd64.zip"
if errorlevel 1 goto bootstrap_failed

echo [INFO] Extracting Python...
tar -xf "%PY_ZIP%" -C "%PY_DIR%"
if errorlevel 1 goto bootstrap_failed
if exist "%PY_ZIP%" del /f /q "%PY_ZIP%" >nul 2>&1

echo [INFO] Enabling site-packages...
for %%F in ("%PY_DIR%\python*._pth") do (
    echo.>> "%%~fF"
    echo ..>> "%%~fF"
    echo Lib\site-packages>> "%%~fF"
    echo import site>> "%%~fF"
)

set "PY_CMD="%PY_DIR%\python.exe""
if not exist "%PY_DIR%\python.exe" goto bootstrap_failed

echo [INFO] Installing pip...
curl -fL --retry 3 -o "%GET_PIP%" "https://bootstrap.pypa.io/get-pip.py"
if errorlevel 1 goto bootstrap_failed
%PY_CMD% "%GET_PIP%" --no-warn-script-location
if errorlevel 1 goto bootstrap_failed
if exist "%GET_PIP%" del /f /q "%GET_PIP%" >nul 2>&1

:check_deps
%PY_CMD% -c "import PIL" >nul 2>&1
if not errorlevel 1 goto run_ide

echo [INFO] Installing dependencies...
%PY_CMD% -m pip install -r requirements.txt --no-warn-script-location
if errorlevel 1 (
    echo.
    echo [ERROR] Failed to install dependencies from requirements.txt.
    pause
    exit /b 1
)

:run_ide
echo [INFO] Starting Liner IDE...
%PY_CMD% ide_server.py %*
set "RC=%errorlevel%"
echo.
if "%RC%"=="0" (
    echo [INFO] Server stopped normally.
) else (
    echo [ERROR] Server exited with code %RC%.
)
pause
exit /b %RC%

:bootstrap_failed
echo.
echo [ERROR] Failed to set up portable Python.
echo         Check your internet connection or antivirus and try again.
if exist "%PY_ZIP%" del /f /q "%PY_ZIP%" >nul 2>&1
if exist "%GET_PIP%" del /f /q "%GET_PIP%" >nul 2>&1
pause
exit /b 1
