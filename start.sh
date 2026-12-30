#!/bin/sh
# Starts the whole app on any host (Docker, a VM, Azure, Railway, Fly...):
# database migrations, base data, then the API (port 4000, internal) and the
# website (the host's PORT, default 8080). Run with: sh start.sh
set -e
cd "$(dirname "$0")"
bin() { node -e "console.log(require.resolve(process.argv[1], { paths: [process.argv[2]] }))" "$1" "$2"; }
PRISMA=$(bin prisma/build/index.js apps/api)
TSX=$(bin tsx/cli apps/api)
NEXT=$(bin next/dist/bin/next apps/web)
cd apps/api
# GO_LIVE=true with a demo setting still in place: stop before touching the database.
node dist/go-live-check.js
# Azure stops the container with SIGTERM: pass it to both servers so requests finish and jobs stop cleanly.
API_PID=""; WEB_PID=""
trap 'echo "Stopping"; kill -TERM $API_PID $WEB_PID 2>/dev/null; wait; exit 0' TERM INT
# A new or sleeping database can take a moment to accept connections: try for up to 2 minutes.
n=0
until node "$PRISMA" migrate deploy; do
  n=$((n+1)); [ "$n" -ge 12 ] && echo "Database not reachable" && exit 1
  echo "Database not ready, retrying in 10 s ($n/12)"; sleep 10
done
# Base data. Safe to repeat; with two copies starting at once one may clash, which must not stop the boot.
# SKIP_SEED=true skips it once the database is set up.
if [ "${SKIP_SEED:-false}" != "true" ]; then
  node "$TSX" prisma/seed.ts || echo "Seed did not finish (another copy may be running it); continuing"
fi
API_PORT=4000 node dist/main &
API_PID=$!
# The website starts once the API answers, so the first visitors never see a 502.
n=0
until node -e "fetch('http://localhost:4000/api/health').then(r=>process.exit(r.ok?0:1)).catch(()=>process.exit(1))"; do
  n=$((n+1)); [ "$n" -ge 60 ] && echo "API did not start" && exit 1
  kill -0 "$API_PID" 2>/dev/null || { echo "API stopped while starting"; exit 1; }
  sleep 1
done
cd ../web
API_INTERNAL_URL="${API_INTERNAL_URL:-http://localhost:4000}" node "$NEXT" start -p "${PORT:-8080}" &
WEB_PID=$!
# If either stops, the container stops too, so the host restarts it instead of serving half an app.
# "sleep & wait" so a SIGTERM is handled at once, not after the sleep.
while kill -0 "$API_PID" 2>/dev/null && kill -0 "$WEB_PID" 2>/dev/null; do sleep 5 & wait $!; done
echo "API or website stopped; exiting so the host restarts the app"
kill "$API_PID" "$WEB_PID" 2>/dev/null || true
exit 1
