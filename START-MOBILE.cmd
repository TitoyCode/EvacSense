@echo off
cd /d "%~dp0"
powershell.exe -NoProfile -File "%~dp0tools\start-mobile.ps1" %*
if errorlevel 1 pause
