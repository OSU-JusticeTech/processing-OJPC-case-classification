#!/bin/bash
# Double-click in Finder to run the app without Microsoft sign-in.
cd "$(dirname "$0")" || exit 1
trap : INT
./local/start.sh "$@" || { echo; echo "The app is not running. The reason is above."; }
