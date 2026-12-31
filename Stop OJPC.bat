@echo off
rem Double-click to stop the app that "Start OJPC.bat" is running.
cd /d "%~dp0"
echo stop> local\stop.local
echo Stopping the app...
set /a tries=0
:wait
ping -n 2 127.0.0.1 >nul
if not exist local\stop.local goto stopped
set /a tries+=1
if %tries% LSS 10 goto wait
del local\stop.local
echo The app was not running.
pause
exit /b 0
:stopped
echo The app has stopped.
ping -n 4 127.0.0.1 >nul
