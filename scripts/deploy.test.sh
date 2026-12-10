#!/usr/bin/env bash
# Proves the deploy script rolls back (code + data) when the new version is unhealthy.
set -uo pipefail

SRC="$(cd "$(dirname "$0")/.." && pwd)"
export DEPLOY_ROOT="$(mktemp -d)"
export PORT="${PORT:-4391}"
export HEALTH_RETRIES=8
export HEALTH_INTERVAL=0.5
FAILS=0

cleanup() {
  [ -f "$DEPLOY_ROOT/server.pid" ] && kill "$(cat "$DEPLOY_ROOT/server.pid")" 2>/dev/null
  rm -rf "$DEPLOY_ROOT"
}
trap cleanup EXIT

check() { # check <description> <command...>
  local desc="$1"
  shift
  if "$@"; then echo "ok   - $desc"; else echo "FAIL - $desc"; FAILS=$((FAILS + 1)); fi
}
served_version() { curl -fsS "http://127.0.0.1:$PORT/health" | sed -n 's/.*"version":"\([^"]*\)".*/\1/p'; }
is_version() { [ "$(served_version)" = "$1" ]; }
marker_is() { [ "$(cat "$DEPLOY_ROOT/data/marker.txt")" = "$1" ]; }

echo "# deploy v1 (healthy)"
bash "$SRC/scripts/deploy.sh" v1 >/dev/null
check "v1 deploy exits 0" test $? -eq 0
check "v1 is serving" is_version v1
echo "before" >"$DEPLOY_ROOT/data/marker.txt"

echo "# deploy v2 with FORCE_UNHEALTHY=1 and a migration that corrupts data"
FORCE_UNHEALTHY=1 MIGRATE_CMD='echo corrupted > "$DATA_DIR/marker.txt"' bash "$SRC/scripts/deploy.sh" v2 >"$DEPLOY_ROOT/v2.out" 2>&1
check "unhealthy deploy exits non-zero" test $? -ne 0
check "output says rolling back" grep -q "rolling back" "$DEPLOY_ROOT/v2.out"
check "v1 is serving again after rollback" is_version v1
check "data restored from backup" marker_is before
check "current points at v1" test "$(basename "$(readlink "$DEPLOY_ROOT/current")")" = v1

echo "# deploy v3 (healthy)"
bash "$SRC/scripts/deploy.sh" v3 >/dev/null
check "v3 deploy exits 0" test $? -eq 0
check "v3 is serving" is_version v3

if [ "$FAILS" -ne 0 ]; then echo "$FAILS check(s) failed"; exit 1; fi
echo "all deploy checks passed"
