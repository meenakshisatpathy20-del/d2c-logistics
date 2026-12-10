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
# A new or sleeping database can take a moment to accept connections: try for up to 2 minutes.
n=0
until node "$PRISMA" migrate deploy; do
  n=$((n+1)); [ "$n" -ge 12 ] && echo "Database not reachable" && exit 1
  echo "Database not ready, retrying in 10 s ($n/12)"; sleep 10
done
node "$TSX" prisma/seed.ts
API_PORT=4000 node dist/main &
cd ../web
API_INTERNAL_URL="${API_INTERNAL_URL:-http://localhost:4000}" exec node "$NEXT" start -p "${PORT:-8080}"
