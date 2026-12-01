@echo off
rem Fee Studio - one-time install. Creates a private Python environment (.venv) inside this folder.
cd /d "%~dp0"
echo.
echo === Installing Fee Studio ===
set PY=python
where py >nul 2>nul && set PY=py -3
%PY% --version || (echo Python 3.9+ is required. Install it from https://www.python.org/downloads/ and tick "Add python.exe to PATH". & pause & exit /b 1)
if not exist ".venv\Scripts\python.exe" %PY% -m venv .venv || (echo Could not create .venv & pause & exit /b 1)
".venv\Scripts\python.exe" -m pip install --upgrade pip >nul
".venv\Scripts\python.exe" -m pip install -r requirements.txt || (echo Installing requirements failed & pause & exit /b 1)
echo.
choice /M "Also install offline speech recognition (Whisper, about 300 MB download)"
if errorlevel 2 goto skipvoice
".venv\Scripts\python.exe" -m pip install -r requirements-voice.txt
:skipvoice
if not exist data mkdir data
rem Only you (and Windows itself) can open the data folder.
icacls data /inheritance:r /grant:r "%USERNAME%:(OI)(CI)F" "SYSTEM:(OI)(CI)F" >nul
echo.
echo Done. Double-click start.bat to run Fee Studio.
echo To start it automatically when you log in, right-click install-autostart.ps1 and choose "Run with PowerShell".
pause
