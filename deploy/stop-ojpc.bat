@echo off
rem Stops the OJPC Application Prep Tool. Your collected cases are kept.

cd /d "%~dp0"

echo Stopping the OJPC Application Prep Tool...
docker compose down
echo.
echo Stopped. The cases you looked up are still saved for next time.
echo To delete them permanently, run:  docker volume rm ojpc_ojpc-data
echo.
pause
