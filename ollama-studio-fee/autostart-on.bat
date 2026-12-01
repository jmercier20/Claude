@echo off
rem Start Fee Studio automatically (in the background) every time you log in to Windows.
cd /d "%~dp0"
powershell -NoProfile -ExecutionPolicy Bypass -File "%~dp0install-autostart.ps1"
