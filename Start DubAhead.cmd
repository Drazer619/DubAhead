@echo off
setlocal
cd /d "%~dp0"
if not exist ".venv\Scripts\python.exe" (
  echo Run the setup commands in README.md first.
  pause
  exit /b 1
)
".venv\Scripts\python.exe" -B app.py --open
if errorlevel 1 pause
