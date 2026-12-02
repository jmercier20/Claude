@echo off
rem Ollama Studio - start the app on http://localhost:9000 (its own port and data folder).
cd /d "%~dp0"
title Ollama Studio (port 9000)
if "%PORT%"=="" set PORT=9000
netstat -ano | findstr /R /C:":%PORT% .*LISTENING" >nul
if not errorlevel 1 (
  echo Port %PORT% is already in use. Ollama Studio may already be running.
  echo Open http://localhost:%PORT% in your browser.
  start "" http://localhost:%PORT%
  pause
  exit /b 0
)
set PY=python
if exist ".venv\Scripts\python.exe" set PY=.venv\Scripts\python.exe
start "" cmd /c "timeout /t 2 >nul & start http://localhost:%PORT%"
%PY% server.py
pause
