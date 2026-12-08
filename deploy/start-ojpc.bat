@echo off
rem Starts the OJPC Application Prep Tool and opens it in the browser.
rem Double-click this file. Leave the window open while you use the tool.

setlocal enabledelayedexpansion
cd /d "%~dp0"
set "URL=http://127.0.0.1:3000"

echo Starting the OJPC Application Prep Tool...
echo.

where docker >nul 2>&1 || goto nodocker

rem Docker Desktop may be installed but not running yet.
docker info >nul 2>&1 && goto dockerready
echo Starting Docker Desktop. This takes about a minute the first time.
start "" "%ProgramFiles%\Docker\Docker\Docker Desktop.exe"
set /a tries=0
:waitdocker
timeout /t 2 /nobreak >nul
docker info >nul 2>&1 && goto dockerready
set /a tries+=1
if !tries! GTR 90 goto dockerfail
goto waitdocker

:dockerready
echo Building the app. The first run downloads a lot and can take
echo 10-15 minutes. Later runs start in a few seconds.
echo.
docker compose up -d --build
if errorlevel 1 goto buildfail

echo.
echo Waiting for the app to be ready...
set /a tries=0
:waitapp
curl -fsS "%URL%" >nul 2>&1 && goto appready
timeout /t 2 /nobreak >nul
set /a tries+=1
if !tries! GTR 90 goto appfail
goto waitapp

:appready
echo Ready. Opening %URL%
start "" "%URL%"
echo.
echo The tool is running. Sign in with any email and password.
echo.
echo When you are finished, double-click stop-ojpc.bat.
echo.
pause
exit /b 0

:nodocker
echo Docker Desktop does not appear to be installed.
echo Install it first, then run this again:
echo     https://www.docker.com/products/docker-desktop/
echo.
pause
exit /b 1

:dockerfail
echo.
echo Docker Desktop did not finish starting.
echo Open Docker Desktop yourself, wait for it to say "Engine running",
echo then run this file again.
echo.
pause
exit /b 1

:buildfail
echo.
echo The app could not be built. To see what went wrong, run:
echo     docker compose logs
echo.
pause
exit /b 1

:appfail
echo.
echo The app did not come up. To see what went wrong, run:
echo     docker compose logs
echo.
pause
exit /b 1
