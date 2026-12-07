#!/bin/sh
# Azure App Service start: database migrations, demo data, then the API (port 4000)
# and the website (Azure's PORT) in one service. Run with: sh azure-start.sh
set -e
cd "$(dirname "$0")"
bin() { node -e "console.log(require.resolve(process.argv[1], { paths: [process.argv[2]] }))" "$1" "$2"; }
PRISMA=$(bin prisma/build/index.js apps/api)
TSX=$(bin tsx/cli apps/api)
NEXT=$(bin next/dist/bin/next apps/web)
cd apps/api
# A sleeping Neon database can take a moment to wake: try for up to 2 minutes.
n=0
until node "$PRISMA" migrate deploy; do
  n=$((n+1)); [ "$n" -ge 12 ] && echo "Database not reachable" && exit 1
  echo "Database not ready, retrying in 10 s ($n/12)"; sleep 10
done
node "$TSX" prisma/seed.ts
API_PORT=4000 node dist/main &
cd ../web
exec node "$NEXT" start -p "${PORT:-8080}"
