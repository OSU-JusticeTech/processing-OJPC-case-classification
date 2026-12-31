#!/bin/bash
# Double-click in Finder to get the latest main, then run the app.
cd "$(dirname "$0")" || exit 1
main() {
  if curl -s -o /dev/null http://localhost:8000 || curl -s -o /dev/null http://localhost:5173; then
    echo "The app is running. Stop it with Ctrl+C in its own window, then try again."
    exit 1
  fi
  ./local/use.sh || { echo; echo "The update did not work, so nothing was started."; exit 1; }
  exec "./Start OJPC.command"
}
main
exit
