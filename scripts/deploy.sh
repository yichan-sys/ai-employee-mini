#!/usr/bin/env bash
# Local demo of a safe release: backup -> migrate -> start new version -> poll /health -> rollback on failure.
#
#   scripts/deploy.sh <version>
#
# Env: DEPLOY_ROOT (default ./deploy-demo)  PORT (default 4300)
#      HEALTH_RETRIES (default 15)          HEALTH_INTERVAL seconds (default 1)
#      MIGRATE_CMD   optional command run with DATA_DIR set, after the backup and before start
#      FORCE_UNHEALTHY=1  makes the NEW version report 503 on /health (to exercise rollback)
set -euo pipefail

VERSION="${1:?usage: deploy.sh <version>}"
SRC="$(cd "$(dirname "$0")/.." && pwd)"
ROOT="$(mkdir -p "${DEPLOY_ROOT:-$SRC/deploy-demo}" && cd "${DEPLOY_ROOT:-$SRC/deploy-demo}" && pwd)"
PORT="${PORT:-4300}"
RETRIES="${HEALTH_RETRIES:-15}"
INTERVAL="${HEALTH_INTERVAL:-1}"
DATA="$ROOT/data"
mkdir -p "$ROOT/releases" "$ROOT/backups" "$DATA"

log() { echo "[deploy] $*"; }

stop_server() {
  [ -f "$ROOT/server.pid" ] || return 0
  local pid
  pid="$(cat "$ROOT/server.pid")"
  if kill -0 "$pid" 2>/dev/null; then
    kill "$pid"
    for _ in $(seq 1 50); do kill -0 "$pid" 2>/dev/null || break; sleep 0.1; done
  fi
  rm -f "$ROOT/server.pid"
}

# start_server <release-dir> <version> [extra env assignments...]
start_server() {
  local dir="$1" version="$2"
  shift 2
  (
    cd "$dir"
    env -u FORCE_UNHEALTHY PORT="$PORT" DATA_DIR="$DATA" VERSION="$version" "$@" \
      nohup node --import tsx src/server/main.ts >>"$ROOT/server.log" 2>&1 &
    echo $! >"$ROOT/server.pid"
  )
}

wait_healthy() {
  local version="$1"
  for i in $(seq 1 "$RETRIES"); do
    if curl -fsS "http://127.0.0.1:$PORT/health" 2>/dev/null | grep -q "\"version\":\"$version\""; then
      log "health ok for $version (attempt $i)"
      return 0
    fi
    sleep "$INTERVAL"
  done
  return 1
}

PREVIOUS=""
[ -L "$ROOT/current" ] && PREVIOUS="$(basename "$(readlink "$ROOT/current")")"

# 1. back up data
BACKUP="$ROOT/backups/data-$VERSION-$(date +%Y%m%d%H%M%S).tgz"
tar -czf "$BACKUP" -C "$ROOT" data
log "backup: $BACKUP"

# 2. build the new release directory
REL="$ROOT/releases/$VERSION"
rm -rf "$REL"
mkdir -p "$REL"
cp -R "$SRC/src" "$SRC/public" "$SRC/fixtures" "$SRC/package.json" "$REL/"
ln -s "$SRC/node_modules" "$REL/node_modules"

# 3. optional data migration (the step that can damage data, hence the backup)
if [ -n "${MIGRATE_CMD:-}" ]; then
  log "migrate: $MIGRATE_CMD"
  DATA_DIR="$DATA" bash -c "$MIGRATE_CMD"
fi

# 4. switch over and start the new version
stop_server
ln -sfn "$REL" "$ROOT/current"
log "starting $VERSION on port $PORT"
start_server "$REL" "$VERSION" ${FORCE_UNHEALTHY:+FORCE_UNHEALTHY=$FORCE_UNHEALTHY}

# 5. health check, rollback on failure
if wait_healthy "$VERSION"; then
  log "deployed $VERSION"
  exit 0
fi

log "health check FAILED for $VERSION, rolling back"
stop_server
rm -rf "$DATA"
tar -xzf "$BACKUP" -C "$ROOT"
log "data restored from $BACKUP"
if [ -z "$PREVIOUS" ]; then
  log "no previous release to roll back to; server left stopped"
  exit 1
fi
ln -sfn "$ROOT/releases/$PREVIOUS" "$ROOT/current"
start_server "$ROOT/releases/$PREVIOUS" "$PREVIOUS"
if wait_healthy "$PREVIOUS"; then
  log "rolled back to $PREVIOUS"
else
  log "ROLLBACK ALSO UNHEALTHY, manual action needed"
fi
exit 1
