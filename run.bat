@echo off
setlocal EnableExtensions
cd /d "%~dp0"

set "PY_CMD="
set "PY_VERSION=3.12.8"
set "PY_DIR=%~dp0.python"
set "PY_ZIP=%TEMP%\python-%PY_VERSION%-embed-amd64.zip"
set "GET_PIP=%TEMP%\get-pip.py"

rem --- 1. Local portable Python next to this script ---
if exist "%PY_DIR%\python.exe" (
    "%PY_DIR%\python.exe" -c "import sys" >nul 2>&1
    if not errorlevel 1 set "PY_CMD="%PY_DIR%\python.exe""
)

rem --- 2. py launcher ---
if not defined PY_CMD (
    py -3 -c "import sys" >nul 2>&1
    if not errorlevel 1 set "PY_CMD=py -3"
)

rem --- 3. python on PATH ---
if not defined PY_CMD (
    python -c "import sys" >nul 2>&1
    if not errorlevel 1 set "PY_CMD=python"
)

rem --- 4. Standard per-user installation ---
if not defined PY_CMD (
    for /d %%D in ("%LocalAppData%\Programs\Python\Python3*") do (
        if not defined PY_CMD if exist "%%~fD\python.exe" (
            "%%~fD\python.exe" -c "import sys" >nul 2>&1
            if not errorlevel 1 set "PY_CMD="%%~fD\python.exe""
        )
    )
)

if defined PY_CMD goto check_pillow

rem --- Portable Python 3.12 Embeddable Package ---
:install_portable
echo [INFO] Python 3 not found - installing portable Python %PY_VERSION%...
if not exist "%PY_DIR%" mkdir "%PY_DIR%"

echo [INFO] Downloading Python %PY_VERSION%...
curl -L -o "%PY_ZIP%" "https://www.python.org/ftp/python/%PY_VERSION%/python-%PY_VERSION%-embed-amd64.zip"
if errorlevel 1 goto bootstrap_failed

echo [INFO] Extracting Python...
tar -xf "%PY_ZIP%" -C "%PY_DIR%"
if errorlevel 1 goto bootstrap_failed
if exist "%PY_ZIP%" del "%PY_ZIP%" >nul 2>&1

echo [INFO] Enabling site-packages...
powershell -NoProfile -ExecutionPolicy Bypass -Command "$p = Get-ChildItem -LiteralPath '%PY_DIR%' -Filter 'python*._pth' | Select-Object -First 1; if ($p) { $t = Get-Content -LiteralPath $p.FullName; $t = $t -replace '^#\s*import site', 'import site'; Set-Content -LiteralPath $p.FullName -Value $t -Encoding ASCII }"
if errorlevel 1 goto bootstrap_failed

set "PY_CMD="%PY_DIR%\python.exe""
if not exist "%PY_DIR%\python.exe" goto bootstrap_failed

echo [INFO] Installing pip...
curl -L -o "%GET_PIP%" "https://bootstrap.pypa.io/get-pip.py"
if errorlevel 1 goto bootstrap_failed
%PY_CMD% "%GET_PIP%" --no-warn-script-location
if errorlevel 1 goto bootstrap_failed
if exist "%GET_PIP%" del "%GET_PIP%" >nul 2>&1

:check_pillow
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
%PY_CMD% ide_server.py --window %*
if not errorlevel 1 exit /b 0

set "RC=%errorlevel%"
echo.
echo [ERROR] Server exited with code %RC%.
pause
exit /b %RC%

:bootstrap_failed
echo.
echo [ERROR] Failed to set up portable Python.
echo         Check your internet connection and try again.
if exist "%PY_ZIP%" del "%PY_ZIP%" >nul 2>&1
if exist "%GET_PIP%" del "%GET_PIP%" >nul 2>&1
pause
exit /b 1
