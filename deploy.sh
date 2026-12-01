#!/usr/bin/env bash
# Sube bot.mjs al servicio "bot" de EasyPanel y lo redespliega.
# Uso: EASYPANEL_TOKEN=xxx ./deploy.sh
# Solo reemplaza la variable BOT_B64; el resto de variables (keys incluidas) se conservan.
set -euo pipefail
PANEL=${PANEL:-https://panel.axg25.com}
PROJECT=${PROJECT:-n8n}
SERVICE=${SERVICE:-bot}
: "${EASYPANEL_TOKEN:?Falta EASYPANEL_TOKEN}"
H="Authorization: Bearer $EASYPANEL_TOKEN"
cd "$(dirname "$0")"

node bot.mjs test   # no despliega si el autotest falla

ID=$(jq -cn --arg p "$PROJECT" --arg s "$SERVICE" '{json:{projectName:$p,serviceName:$s}}')
ENV=$(curl -fsS -H "$H" "$PANEL/api/trpc/services.app.inspectService?input=$(jq -rn --arg i "$ID" '$i|@uri')" | jq -r '.json.env')
NEW=$(printf '%s\n' "$ENV" | grep -v '^BOT_B64='; echo "BOT_B64=$(base64 -w0 bot.mjs)")

jq -n --arg e "$NEW" --argjson id "$ID" '{json:($id.json+{env:$e})}' \
  | curl -fsS -X POST -H "$H" -H 'content-type: application/json' "$PANEL/api/trpc/services.app.updateEnv" -d @- >/dev/null
curl -fsS -X POST -H "$H" -H 'content-type: application/json' "$PANEL/api/trpc/services.app.deployService" -d "$ID" >/dev/null
echo "Desplegado $PROJECT/$SERVICE"
