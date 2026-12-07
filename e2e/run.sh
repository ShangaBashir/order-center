#!/usr/bin/env bash
# Order Center end-to-end suite: one command.
#
#   e2e/run.sh [path-to-checkout] [extra playwright args...]
#
# Builds the backend and frontend of the checkout (default: the repo this e2e folder lives in) in a
# temporary copy, starts a throwaway in-memory MongoDB, the backend production-like, and a static
# server that proxies /api like frontend/nginx.conf. Runs the Playwright tests against it, then
# shuts everything down, also on failure or Ctrl-C.
#
# Nothing is built or written inside the checkout itself and no real database is ever used.
# Environment:
#   E2E_WORK_DIR   folder for the build copy, logs and reports (default: a new mktemp folder)
#   E2E_KEEP_WORK  1 = keep the work folder afterwards (it is kept anyway when tests fail)
#   CHROME_PATH    Chrome binary (default: the installed Google Chrome)
set -uo pipefail

E2E_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
DEFAULT_TARGET="$(cd "$E2E_DIR/.." && pwd)"

TARGET="$DEFAULT_TARGET"
if [[ $# -gt 0 && "$1" != -* ]]; then
  TARGET="$1"
  shift
fi
TARGET="$(cd "$TARGET" 2>/dev/null && pwd)" || { echo "e2e: checkout not found: $TARGET" >&2; exit 2; }
[[ -d "$TARGET/backend/src" && -d "$TARGET/frontend/src" ]] || { echo "e2e: $TARGET has no backend/ and frontend/" >&2; exit 2; }

if [[ -n "${E2E_BASE_URL:-}" && "$E2E_BASE_URL" == *ordercenteriq.com* ]]; then
  echo "e2e: refusing to run against the production site ($E2E_BASE_URL)" >&2
  exit 3
fi

WORK="${E2E_WORK_DIR:-$(mktemp -d "${TMPDIR:-/tmp}/oc-e2e.XXXXXX")}"
mkdir -p "$WORK"
APP="$WORK/app"
LOGS="$WORK/logs"
rm -rf "$APP"
mkdir -p "$APP" "$LOGS"

PIDS=()
cleanup() {
  local code=$?
  for pid in "${PIDS[@]:-}"; do
    [[ -n "$pid" ]] && kill "$pid" 2>/dev/null
  done
  sleep 1
  for pid in "${PIDS[@]:-}"; do
    [[ -n "$pid" ]] && kill -9 "$pid" 2>/dev/null
  done
  if [[ "${E2E_KEEP_WORK:-0}" != "1" && $code -eq 0 ]]; then
    rm -rf "$APP"
  fi
  echo "e2e: stopped all servers. Logs and report: $WORK"
  exit $code
}
trap cleanup EXIT
trap 'exit 130' INT TERM

log() { echo "e2e: $*"; }

# Fast copy (APFS clone on macOS), plain copy elsewhere
clone() { cp -Rc "$1" "$2" 2>/dev/null || cp -R "$1" "$2"; }

log "checkout: $TARGET ($(git -C "$TARGET" rev-parse --short HEAD 2>/dev/null || echo 'no git'))"
log "work dir: $WORK"

# 1. Copy sources. Secrets (.env) and the dev demo data folder are left out, like the Docker image.
rsync -a --exclude node_modules --exclude dist --exclude '/data' --exclude '.env*' "$TARGET/backend/" "$APP/backend/"
rsync -a --exclude node_modules --exclude dist --exclude '.env*' "$TARGET/frontend/" "$APP/frontend/"

install_deps() { # $1 = backend|frontend
  if [[ -d "$TARGET/$1/node_modules" ]]; then
    clone "$TARGET/$1/node_modules" "$APP/$1/node_modules"
  else
    (cd "$APP/$1" && npm ci --no-audit --no-fund >"$LOGS/npm-$1.log" 2>&1) || { log "npm ci failed for $1 (see $LOGS/npm-$1.log)"; exit 4; }
  fi
}

# 2. Build (backend: tsc, frontend: vite build with VITE_API_URL=/api, as docker/*.Dockerfile do)
log "building backend..."
install_deps backend
(cd "$APP/backend" && npx tsc >"$LOGS/build-backend.log" 2>&1) || { log "backend build FAILED (see $LOGS/build-backend.log)"; tail -20 "$LOGS/build-backend.log"; exit 5; }
log "building frontend..."
install_deps frontend
(cd "$APP/frontend" && VITE_API_URL=/api npx vite build >"$LOGS/build-frontend.log" 2>&1) || { log "frontend build FAILED (see $LOGS/build-frontend.log)"; tail -20 "$LOGS/build-frontend.log"; exit 6; }

# 3. e2e dependencies
if [[ ! -d "$E2E_DIR/node_modules/@playwright/test" || ! -d "$E2E_DIR/node_modules/mongodb-memory-server" ]]; then
  log "installing e2e dependencies..."
  (cd "$E2E_DIR" && PLAYWRIGHT_SKIP_BROWSER_DOWNLOAD=1 npm install --no-audit --no-fund >"$LOGS/npm-e2e.log" 2>&1) || { log "npm install failed in e2e/"; exit 7; }
fi

# 4. Throwaway in-memory MongoDB
if [[ -z "${MONGOMS_VERSION:-}" ]] && ls "$HOME/.cache/mongodb-binaries/"mongod-*-8.2.6 >/dev/null 2>&1; then
  export MONGOMS_VERSION=8.2.6
  export MONGOMS_DOWNLOAD_DIR="$HOME/.cache/mongodb-binaries"
fi
URI_FILE="$WORK/mongo-uri.txt"
rm -f "$URI_FILE"
node "$E2E_DIR/scripts/mongo.mjs" "$URI_FILE" >"$LOGS/mongo.log" 2>&1 &
PIDS+=($!)
for _ in $(seq 1 120); do [[ -s "$URI_FILE" ]] && break; sleep 0.5; done
[[ -s "$URI_FILE" ]] || { log "MongoDB did not start (see $LOGS/mongo.log)"; tail -20 "$LOGS/mongo.log"; exit 8; }
MONGO_URI="$(cat "$URI_FILE")"
log "mongo: $MONGO_URI"

# 5. Backend, production-like
BACKEND_PORT="$(node "$E2E_DIR/scripts/free-port.mjs")"
(
  cd "$APP/backend" &&
  exec env -u SMTP_PASS -u EMAIL_PASS -u SMTP_USER -u EMAIL_USER -u SMTP_HOST -u SMTP_PORT -u SMTP_FROM -u EMAIL_FROM \
    NODE_ENV=production \
    MONGO_URI="$MONGO_URI" \
    JWT_SECRET=test-secret-123 \
    ADMIN_EMAIL=admin@test.local \
    ADMIN_PASSWORD=AdminPass123 \
    PORT="$BACKEND_PORT" \
    node dist/index.js
) >"$LOGS/backend.log" 2>&1 &
PIDS+=($!)
for _ in $(seq 1 120); do
  curl -fsS "http://127.0.0.1:$BACKEND_PORT/api/health" >/dev/null 2>&1 && break
  sleep 0.5
done
curl -fsS "http://127.0.0.1:$BACKEND_PORT/api/health" >/dev/null 2>&1 || { log "backend did not start (see $LOGS/backend.log)"; tail -30 "$LOGS/backend.log"; exit 9; }
log "backend: http://127.0.0.1:$BACKEND_PORT"

# 6. Static website + /api proxy (nginx.conf behaviour)
WEB_PORT="$(node "$E2E_DIR/scripts/free-port.mjs")"
node "$E2E_DIR/scripts/serve.mjs" --dist "$APP/frontend/dist" --port "$WEB_PORT" --api "http://127.0.0.1:$BACKEND_PORT" >"$LOGS/web.log" 2>&1 &
PIDS+=($!)
for _ in $(seq 1 40); do curl -fsS "http://127.0.0.1:$WEB_PORT/" >/dev/null 2>&1 && break; sleep 0.25; done
curl -fsS "http://127.0.0.1:$WEB_PORT/api/health" >/dev/null 2>&1 || { log "web server/proxy did not start (see $LOGS/web.log)"; exit 10; }
log "website: http://127.0.0.1:$WEB_PORT"

# 7. Tests
export E2E_BASE_URL="http://127.0.0.1:$WEB_PORT"
export E2E_ADMIN_EMAIL=admin@test.local
export E2E_ADMIN_PASSWORD=AdminPass123
export E2E_REPORT_DIR="$WORK/report"
export E2E_TARGET="$TARGET"
# The throwaway test database (data-export tests compare the ZIP with it, read only)
export E2E_MONGO_URI="$MONGO_URI"
cd "$E2E_DIR"
npx playwright test "$@"
STATUS=$?
log "playwright exit code: $STATUS (json report: $E2E_REPORT_DIR/results.json, html: $E2E_REPORT_DIR/html)"
exit $STATUS
