@echo off
setlocal
cd /d "%~dp0"
title MediaDock Suno Diagnostics
if not exist "backend\.venv\Scripts\python.exe" (
  echo First start START_MEDIADOCK_WINDOWS.bat once to install packages.
  pause
  exit /b 1
)
"backend\.venv\Scripts\python.exe" "backend\diagnose_suno.py"
echo.
pause
