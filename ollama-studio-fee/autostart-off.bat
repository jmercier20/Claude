@echo off
rem Stop Fee Studio from starting automatically. Your data is not touched.
cd /d "%~dp0"
powershell -NoProfile -ExecutionPolicy Bypass -File "%~dp0uninstall-autostart.ps1"
