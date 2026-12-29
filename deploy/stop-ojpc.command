#!/bin/bash
# Stops the OJPC Application Prep Tool. Your collected cases are kept.

set -euo pipefail
cd "$(dirname "$0")"

echo "Stopping the OJPC Application Prep Tool..."
docker compose down
echo
echo "Stopped. The cases you looked up are still saved for next time."
echo "To delete them permanently, run:  docker volume rm ojpc_ojpc-data"
echo
read -r -p "Press Return to close this window. "
