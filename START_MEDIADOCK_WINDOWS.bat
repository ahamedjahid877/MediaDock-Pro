@echo off
setlocal EnableExtensions
cd /d "%~dp0"
title MediaDock Pro 6.0 - Local engine
echo.
echo   MediaDock Pro   /   Local engine   /   6.0
echo   ----------------------------------------
echo.
if not exist "backend\requirements.txt" (
  echo Extract the entire ZIP and run this file from the extracted folder.
  goto :fail
)
set "RUNPY=backend\.venv\Scripts\python.exe"
if exist "%RUNPY%" goto :validate
set "PY="
py -3 -c "import sys;sys.exit(int(sys.version_info[:2] < (3,11)))" >nul 2>&1
if not errorlevel 1 set "PY=py -3"
if defined PY goto :create
python -c "import sys;sys.exit(int(sys.version_info[:2] < (3,11)))" >nul 2>&1
if not errorlevel 1 set "PY=python"
if not defined PY (
  echo Install Python 3.11 or later from python.org and enable Add Python to PATH.
  goto :fail
)
:create
echo   [1/3] Creating a private Python environment...
%PY% -m venv backend\.venv
if errorlevel 1 goto :fail
:validate
"%RUNPY%" -c "import sys;sys.exit(int(sys.version_info[:2] < (3,11)))" >nul 2>&1
if errorlevel 1 (
  echo Python environment is unavailable. Extract a fresh copy and try again.
  goto :fail
)
if exist "backend\.venv\.ready-6" goto :check
:install
echo   [2/3] Installing dependencies. First setup requires internet.
"%RUNPY%" -m pip install --disable-pip-version-check -r "backend\requirements.txt"
if errorlevel 1 goto :fail
:check
"%RUNPY%" -c "import flask, requests, yt_dlp, cryptography, imageio_ffmpeg; imageio_ffmpeg.get_ffmpeg_exe()"
if errorlevel 1 (
  if exist "backend\.venv\.ready-6" (
    del "backend\.venv\.ready-6"
    goto :install
  )
  echo Check the network connection and Python installation.
  goto :fail
)
echo ready>"backend\.venv\.ready-6"
echo   [3/3] Starting MediaDock at http://127.0.0.1:8765
echo   Leave this window open. Press Ctrl+C to stop.
echo.
"%RUNPY%" backend\app.py
if errorlevel 1 goto :fail
exit /b 0
:fail
echo.
echo MediaDock could not start. See QUICK_START_BN.txt for troubleshooting.
pause
exit /b 1
