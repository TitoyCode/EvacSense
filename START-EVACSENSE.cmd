@echo off
cd /d "%~dp0"
where node >nul 2>nul
if errorlevel 1 (
  echo Install Node.js and reopen this launcher.
  pause
  exit /b 1
)
node tools\start-local.cjs %*
if errorlevel 1 pause
