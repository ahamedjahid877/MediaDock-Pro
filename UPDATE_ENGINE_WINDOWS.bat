@echo off
setlocal
cd /d "%~dp0"
if not exist "backend\.venv\Scripts\python.exe" (
  echo Run START_MEDIADOCK_WINDOWS.bat once before updating.
  pause
  exit /b 1
)
"backend\.venv\Scripts\python.exe" -m pip install -U -r "backend\requirements.txt" yt-dlp
if errorlevel 1 (
 echo Update failed.
) else (
 echo Engine updated. Restart START_MEDIADOCK_WINDOWS.bat.
)
pause
