#!/bin/bash
# Starts the OJPC Application Prep Tool and opens it in the browser.
# Double-click this file. Leave the window open while you use the tool.

set -euo pipefail
cd "$(dirname "$0")"

URL="http://127.0.0.1:3000"

echo "Starting the OJPC Application Prep Tool..."
echo

if ! command -v docker > /dev/null 2>&1; then
  echo "Docker Desktop does not appear to be installed."
  echo "Install it first, then run this again:"
  echo "    https://www.docker.com/products/docker-desktop/"
  echo
  read -r -p "Press Return to close this window. "
  exit 1
fi

# Docker Desktop may be installed but not running yet.
if ! docker info > /dev/null 2>&1; then
  echo "Starting Docker Desktop. This takes about a minute the first time."
  open -a Docker || true
  tries=0
  until docker info > /dev/null 2>&1; do
    tries=$((tries + 1))
    if [ "$tries" -gt 90 ]; then
      echo
      echo "Docker Desktop did not finish starting."
      echo "Open Docker Desktop yourself, wait for it to say 'Engine running',"
      echo "then run this file again."
      echo
      read -r -p "Press Return to close this window. "
      exit 1
    fi
    sleep 2
  done
fi

echo "Building the app. The first run downloads a lot and can take"
echo "10-15 minutes. Later runs start in a few seconds."
echo
docker compose up -d --build

echo
echo "Waiting for the app to be ready..."
tries=0
until curl -fsS "$URL" > /dev/null 2>&1; do
  tries=$((tries + 1))
  if [ "$tries" -gt 90 ]; then
    echo
    echo "The app did not come up. To see what went wrong, run:"
    echo "    docker compose logs"
    echo
    read -r -p "Press Return to close this window. "
    exit 1
  fi
  sleep 2
done

echo "Ready. Opening $URL"
open "$URL"

echo
echo "The tool is running. Sign in with any email and password."
echo
echo "When you are finished, double-click stop-ojpc.command."
echo
read -r -p "Press Return to close this window. "
