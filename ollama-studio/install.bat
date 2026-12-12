@echo off
rem Ollama Studio - one-time install. Creates a private Python environment (.venv) inside this folder.
cd /d "%~dp0"
echo.
echo === Installing Ollama Studio ===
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
echo Downloading the speech model now, so voice works offline afterwards...
".venv\Scripts\python.exe" -c "from faster_whisper import WhisperModel; WhisperModel('base', device='cpu', compute_type='int8'); print('Speech model ready.')"
:skipvoice
echo.
choice /M "Also install CAD tools (PDF to DXF converter for LibreCAD, about 60 MB download)"
if errorlevel 2 goto skipcad
".venv\Scripts\python.exe" -m pip install -r requirements-cad.txt
:skipcad
echo.
choice /M "Also install Excel tools (create and edit spreadsheets, about 1 MB)"
if errorlevel 2 goto skipexcel
".venv\Scripts\python.exe" -m pip install -r requirements-excel.txt
:skipexcel
if not exist data mkdir data
rem Only you (and Windows itself) can open the data folder.
icacls data /inheritance:r /grant:r "%USERNAME%:(OI)(CI)F" "SYSTEM:(OI)(CI)F" >nul
echo.
echo Done. Double-click start.bat to run Ollama Studio.
echo To start it automatically when you log in, double-click autostart-on.bat.
pause
