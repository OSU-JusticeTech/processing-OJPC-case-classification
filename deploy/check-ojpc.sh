#!/bin/bash
# Confirms a running install actually works, end to end.
#
# For whoever sets the tool up, not for day-to-day use. Run it after the first
# successful start. On macOS use Terminal; on Windows use Git Bash or a WSL
# shell, both of which ship with Docker Desktop's prerequisites.
#
#   bash deploy/check-ojpc.sh
#
# Every check is read-only except the Clerk search, which looks up the public
# demo case the repository already uses in its own examples.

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
check "Processing owns /api/processing" 200 "$(status "$BASE/api/processing/cases")"
check "Submission owns /api/upload"  405 "$(status "$BASE/api/upload")"

echo
echo "Production profile, not dev"
check "PDF demo endpoint absent"     404 "$(status "$BASE/api/pdf-demo/common-pleas")"
check "case preview endpoint absent" 404 "$(status "$BASE/api/cases/preview")"

echo
echo "Upload size limit above Spring's 1MB default"
tmp="$(mktemp -t ojpccheck).xlsx"
dd if=/dev/zero of="$tmp" bs=1024 count=2048 2>/dev/null
big="$(curl -s -o /dev/null -w '%{http_code}' -m 60 -X POST -F "file=@$tmp" "$BASE/api/upload")"
rm -f "$tmp"
if [ "$big" = "413" ]; then
  printf '  FAIL  %-46s 413: the prod profile is not active\n' "2MB upload accepted"
  fail=$((fail + 1))
else
  printf '  PASS  %-46s %s (not 413)\n' "2MB upload accepted" "$big"
  pass=$((pass + 1))
fi

echo
echo "Live Clerk lookup (public demo case $DEMO_CASE)"
search="$(curl -s -m 120 -X POST "$BASE/api/processing/search" \
  -H 'Content-Type: application/json' \
  --data-binary "{\"case_number\":\"$DEMO_CASE\",\"force_refresh\":false}")"
if printf '%s' "$search" | grep -q '"case_number"'; then
  src="$(printf '%s' "$search" | sed -n 's/.*"source"[[:space:]]*:[[:space:]]*"\([^"]*\)".*/\1/p')"
  printf '  PASS  %-46s source=%s\n' "case retrieved" "${src:-unknown}"
  pass=$((pass + 1))
else
  printf '  FAIL  %-46s %s\n' "case retrieved" "$(printf '%s' "$search" | head -c 160)"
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
integrity="$(curl -s -m 120 "$BASE/api/processing/cases/integrity")"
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
