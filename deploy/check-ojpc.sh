#!/bin/bash
# Confirms a running install actually works, end to end.
#
# For whoever sets the tool up, not for day-to-day use. Run it after the first
# successful start. On macOS use Terminal; on Windows use Git Bash or a WSL
# shell, both of which ship with Docker Desktop's prerequisites.
#
#   bash deploy/check-ojpc.sh
#
# Every check is read-only. The Clerk search looks up the public demo case the
# repository already uses in its own examples, and stores nothing. No check
# signs in, so the ones that need client data run inside the containers.

set -uo pipefail

BASE="${OJPC_BASE_URL:-http://127.0.0.1:3000}"
DEMO_CASE="${OJPC_DEMO_CASE:-B 2602699-A}"
pass=0
fail=0

check() {
  local label="$1" expected="$2" actual="$3"
  if [ "$actual" = "$expected" ]; then
    printf '  PASS  %-46s %s\n' "$label" "$actual"
    pass=$((pass + 1))
  else
    printf '  FAIL  %-46s got %s, wanted %s\n' "$label" "$actual" "$expected"
    fail=$((fail + 1))
  fi
}

compose() { docker compose -f "$(dirname "$0")/docker-compose.yml" "$@"; }
status() { curl -s -o /dev/null -w '%{http_code}' -m 30 "$1"; }

echo "Checking $BASE"
echo

echo "Serving the app"
check "UI loads"                    200 "$(status "$BASE/")"
check "client route falls back to the app" 200 "$(status "$BASE/dashboard")"

echo
echo "Both APIs, through the one origin"
check "Processing API health"        200 "$(status "$BASE/api/processing/health")"
check "Submission API health"        200 "$(status "$BASE/api/health")"

echo
echo "Client data is closed to anyone who has not signed in"
check "Processing API refuses"       401 "$(status "$BASE/api/processing/cases")"
check "Submission API refuses"       401 "$(status "$BASE/api/auth/me")"

echo
echo "Production profile, not dev"
# The profile carries the 10MB upload limit and leaves out the demo endpoints.
# Neither shows from outside without signing in, so read the startup log.
if compose logs submission 2>/dev/null | grep -q 'profile is active: "prod"'; then
  check "Submission API profile" prod prod
else
  check "Submission API profile" prod "something else"
fi

echo
echo "Microsoft sign-in"
# Names what is missing without printing any value.
missing="$(compose exec -T processing python - 2>/dev/null <<'PY'
from api.auth import AuthConfigurationError, AuthSettings
try:
    AuthSettings.from_environment()
    print("ready")
except AuthConfigurationError:
    print("not set up")
PY
)"
check "Processing API identifiers"   ready "${missing:-not readable}"
submission_ids="$(compose exec -T submission bash -c '
  id="^[0-9a-fA-F]{8}(-[0-9a-fA-F]{4}){3}-[0-9a-fA-F]{12}$"
  for v in "$AUTH_OJPC_TENANT_ID" "$AUTH_OSU_TENANT_ID" "$AUTH_SPA_CLIENT_ID" "$SUBMISSION_API_AUDIENCE"; do
    [[ "$v" =~ $id ]] || { echo "not set up"; exit; }
  done
  echo ready' 2>/dev/null)"
check "Submission API identifiers"   ready "${submission_ids:-not readable}"
if [ "$missing" != "ready" ] || [ "$submission_ids" != "ready" ]; then
  echo "        Nobody can sign in until deploy/.env is filled in. See SETUP.md."
fi

echo
echo "Live Clerk lookup (public demo case $DEMO_CASE)"
# Runs inside the container, because the web address now needs a signed-in user.
# Nothing is stored.
search="$(compose exec -T -e DEMO_CASE="$DEMO_CASE" processing python - 2>&1 <<'PY'
import json, os
from scraper.hamilton_clerk import search_case_by_number
result = search_case_by_number(os.environ["DEMO_CASE"], timeout=60)
print(json.dumps({"status": result.status, "message": result.message}))
PY
)"
if printf '%s' "$search" | grep -q '"status": "found"'; then
  printf '  PASS  %-46s found\n' "case retrieved"
  pass=$((pass + 1))
else
  printf '  FAIL  %-46s %s\n' "case retrieved" "$(printf '%s' "$search" | tail -c 160)"
  echo "        If this is the only failure, the Clerk site may be down or its"
  echo "        page layout may have changed. Everything else still works."
  fail=$((fail + 1))
fi

echo
echo "Stored records against the pages they came from"
# The reparse harness, which CI cannot run: the database it checks never
# leaves this machine. Read-only -- nothing is rewritten on the strength of
# a reparse, because a parser that has got worse would otherwise overwrite
# good records with its own mistake.
integrity="$(compose exec -T processing python - 2>&1 <<'PY'
import json, os, sqlite3
from db.reparse import reparse_all
connection = sqlite3.connect(f"file:{os.environ['OJPC_DB_PATH']}?mode=ro", uri=True)
connection.row_factory = sqlite3.Row
report = reparse_all(connection, limit=200)
print(json.dumps({
    "checked": len(report.results),
    "ok": report.ok,
    "findings": [r.stored_case_number or r.parsed_case_number for r in report.flagged],
}))
PY
)"
checked="$(printf '%s' "$integrity" | sed -n 's/.*"checked"[[:space:]]*:[[:space:]]*\([0-9]*\).*/\1/p')"
if printf '%s' "$integrity" | grep -q '"ok"[[:space:]]*:[[:space:]]*true'; then
  printf '  PASS  %-46s %s checked\n' "every stored record still matches" "${checked:-0}"
  pass=$((pass + 1))
elif printf '%s' "$integrity" | grep -q '"findings"'; then
  printf '  FAIL  %-46s %s\n' "stored records no longer match" \
    "$(printf '%s' "$integrity" | head -c 200)"
  echo "        The Clerk has most likely changed its pages. Nothing has been"
  echo "        rewritten; check the cases listed against the Clerk's own site."
  fail=$((fail + 1))
else
  printf '  FAIL  %-46s %s\n' "stored records could not be checked" \
    "$(printf '%s' "$integrity" | head -c 160)"
  fail=$((fail + 1))
fi

echo
echo "-----------------------------------------------"
printf '%d passed, %d failed\n' "$pass" "$fail"
[ "$fail" -eq 0 ] || exit 1
