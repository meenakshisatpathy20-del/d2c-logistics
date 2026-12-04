#!/usr/bin/env sh
# D2C Logistics WhatsApp bridge (Mac / Linux). Needs Node.js 20+.
cd "$(dirname "$0")"
[ -z "$ECOMNEXT_URL" ] && printf 'Your D2C Logistics link: ' && read -r ECOMNEXT_URL
[ -z "$AGENT_INBOUND_TOKEN" ] && printf 'Bridge token (AGENT_INBOUND_TOKEN): ' && read -r AGENT_INBOUND_TOKEN
export ECOMNEXT_URL AGENT_INBOUND_TOKEN
[ -d node_modules ] || npm install --silent
node index.mjs
