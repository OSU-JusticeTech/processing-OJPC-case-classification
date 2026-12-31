@echo off
rem Double-click to run the app without Microsoft sign-in. Keep this window open while you use it.
cd /d "%~dp0"
if not exist local\get-node.ps1 (
  echo Unzip the whole folder first, then double-click this file in the unzipped copy.
  pause
  exit /b 1
)
set "NODE_DIR="
for /f "usebackq delims=" %%d in (`powershell -NoProfile -ExecutionPolicy Bypass -File local\get-node.ps1`) do set "NODE_DIR=%%d"
if not defined NODE_DIR (
  echo.
  echo The app did not start. The reason is above.
  pause
  exit /b 1
)
set "PATH=%NODE_DIR%;%PATH%"
node local\start.mjs %*
echo.
pause
