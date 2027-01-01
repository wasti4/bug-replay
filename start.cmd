@echo off
rem Bug Replay: one-click start for Windows (installs dependencies on first run).
cd /d "%~dp0"
where node >nul 2>nul
if errorlevel 1 (
  echo Node.js 20+ is required. Download it from https://nodejs.org and run this file again.
  pause
  exit /b 1
)
if not exist node_modules (
  echo Installing dependencies, this takes a minute the first time...
  call npm install
  if errorlevel 1 (
    pause
    exit /b 1
  )
)
echo.
echo Bug Replay is starting at http://localhost:5173  (close this window or press Ctrl+C to stop)
echo.
start "" cmd /c "timeout /t 4 >nul & start http://localhost:5173"
call npm run dev
pause
