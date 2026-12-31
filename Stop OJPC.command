#!/bin/bash
# Double-click in Finder to stop the app that "Start OJPC.command" is running.
cd "$(dirname "$0")" || exit 1
# The running app sees this file, stops, and removes it.
echo stop > local/stop.local
for _ in 1 2 3 4 5 6 7 8 9 10; do
  sleep 1
  [ -e local/stop.local ] || { echo "The app has stopped. You can close this window."; exit 0; }
done
rm -f local/stop.local
echo "The app is not running. You can close this window."
