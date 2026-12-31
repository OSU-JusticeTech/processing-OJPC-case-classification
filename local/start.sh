#!/bin/bash
# Run the app on this computer without Microsoft sign-in.
# Usage: ./local/start.sh [admin|attorney|rule_editor|staff]
# start.mjs does the work. This only makes sure there is a Node.js to run it.
set -euo pipefail
cd "$(dirname "$0")/.."

new_enough='const [a, b] = process.versions.node.split(".").map(Number); process.exit(a > 22 || (a === 22 && b >= 12) || (a === 20 && b >= 19) ? 0 : 1)'
if ! node -e "$new_enough" >/dev/null 2>&1; then
  case "$(uname -m)" in arm64) build=darwin-arm64 ;; *) build=darwin-x64 ;; esac
  read -r _ sum url < <(grep "^$build " local/node-builds.txt)
  folder="tools.local/$(basename "$url" .tar.gz)"
  if [ ! -x "$folder/bin/node" ]; then
    echo "Downloading Node.js (about 50 MB)..."
    mkdir -p tools.local
    if ! curl -fL --retry 3 --progress-bar -o tools.local/node.download "$url"; then
      echo "Node.js could not be downloaded. Check the internet connection. A company network may be blocking nodejs.org." >&2
      exit 1
    fi
    if ! echo "$sum  tools.local/node.download" | shasum -a 256 -c - >/dev/null 2>&1; then
      rm -f tools.local/node.download
      echo "The Node.js download was damaged or changed on the way, so it was not used. Try again." >&2
      exit 1
    fi
    rm -rf tools.local/node.unpacking
    mkdir tools.local/node.unpacking
    tar -xzf tools.local/node.download -C tools.local/node.unpacking --strip-components=1
    mv tools.local/node.unpacking "$folder"
    rm -f tools.local/node.download
  fi
  PATH="$PWD/$folder/bin:$PATH"
  export PATH
fi
exec node local/start.mjs "$@"
