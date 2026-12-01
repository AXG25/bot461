# Contexto para Claude (léelo antes de tocar nada)

Bot personal de WhatsApp del usuario. **El código de este repo es lo que corre en producción en su VPS.**
Un cambio no está terminado hasta que está **desplegado en el VPS, verificado y subido a GitHub**.
El usuario no es programador y quiere que lo hagas tú todo. Háblale en español y en lenguaje sencillo.

## Qué es
- `bot.mjs`: todo el bot, sin dependencias (Node 22). Es un agente de OpenAI con herramientas (contactos, enviar y programar mensajes) y entiende notas de voz (Whisper). Está comentado en español: **mantén ese estilo de comentarios** en el código nuevo.
- `deploy.sh`: autotest + subir `bot.mjs` a EasyPanel + redesplegar.
- `README.md`: documentación para el usuario. **Actualízala en cada cambio**, incluida la sección "Historial de cambios".

## Infraestructura
- VPS Contabo con EasyPanel en `https://panel.axg25.com`, proyecto `n8n`.
- Servicio `bot`: imagen `node:22-alpine`. El código va en la variable `BOT_B64` (base64 de `bot.mjs`) y tiene un volumen `/data` con `state.json` (agenda y programados).
- Servicio `evolution-api`: Evolution API v2 (Baileys), instancia `abi` (número personal del usuario), webhook → `http://n8n_bot:3000`. Su clave global es `AUTHENTICATION_API_KEY` en las variables del servicio `evolution-api`.
- Grupos: herramienta `buscar_grupo` (GET `/group/fetchAllGroups/abi`); los grupos se guardan en la agenda con su ID `…@g.us` y `enviar_mensaje` exige `confirmado="si"`.
- Grupo de órdenes "Mensajes programados": `120363432107942486@g.us` (`GROUP_JID`).
- El bot reenvía cada evento al webhook de n8n (`FORWARD_URL`). No lo rompas.

## Cómo desplegar (sesión de Claude Code en la nube)
El token de EasyPanel está guardado como **secreto de red** del entorno de Claude Code para el host `panel.axg25.com`: el proxy lo inyecta. Nunca lo verás ni hace falta.
```bash
GROUP_JID=x EASYPANEL_TOKEN=proxy-injected ./deploy.sh
```
- Si la API del panel responde 401/403 o "no rule allows host", el secreto no está en ese entorno: pídeselo al usuario con `request_credential` (host `panel.axg25.com`, tipo bearer). Lo genera en EasyPanel → Settings → Users → Generate API token.
- Para comprobar que lo desplegado coincide con el repo, decodifica `BOT_B64` de `services.app.inspectService` y compáralo con `bot.mjs`.
- Las variables nuevas se añaden con `services.app.updateEnv`, que **reemplaza todas**: lee primero las existentes y conserva las demás. Van en el **servicio** `bot`, nunca en el proyecto.

API de EasyPanel (tRPC, `https://panel.axg25.com/api/trpc/<ruta>`):
- GET con `?input=<json url-encoded {"json":{…}}>`; POST con cuerpo `{"json":{…}}`.
- Rutas útiles:
  - `projects.listProjectsAndServices`
  - `services.app.inspectService` / `updateEnv` / `updateDeploy` / `deployService` / `restartService`
  - `domains.listDomains` / `createDomain` (requiere `id`) / `deleteDomain`
  - `mounts.listMounts` / `createMount`
  - `projects.inspectProject` / `updateProjectEnv`

## Cómo probar de punta a punta

> ⛔ **Incidente del 2026-12-01:** una prueba de Claude enviada al agente real coincidió con el usuario usando el grupo. Como el agente comparte la memoria de conversación del grupo, mezcló ambas cosas y **envió un mensaje real a un contacto del usuario (Dany)**. Por eso:
> - **NUNCA mandes órdenes de prueba en lenguaje natural al agente real** (paso 3 con texto tipo "dile a…") sin avisar antes al usuario y confirmar que no está usando el grupo.
> - Para probar **redacción, tono o reglas del agente**, usa `dry-run.mjs`: misma lógica, cero WhatsApp:
>   `OPENAI_API_KEY=<leída del servicio bot> NODE_USE_ENV_PROXY=1 NODE_EXTRA_CA_CERTS=/root/.ccr/ca-bundle.crt node dry-run.mjs "dile a mamá que…"`.
>   Las dos variables de proxy son necesarias en la nube de Claude Code: el `fetch` de Node no usa el proxy por defecto.
> - El paso 3 con webhooks falsos sirve para la **tubería** (que llega, se transcribe, responde). Usa órdenes de **solo lectura** ("muéstrame los contactos") y solo cuando el usuario sepa que vas a probar.

1. `node bot.mjs test` (autotest; usa una carpeta temporal y no toca `/data`).
2. Prueba real: el bot no tiene dominio público. Crea una ruta **temporal** con `domains.createDomain`:
   `{"id":"bottest01","host":"evolution.axg25.com","path":"/bot-test","https":true,"middlewares":[],"certificateResolver":"","wildcard":false,"destinationType":"service","serviceDestination":{"protocol":"http","port":3000,"path":"/","projectName":"n8n","serviceName":"bot"}}`
3. Envía a `https://evolution.axg25.com/bot-test` un webhook falso:
   `{"event":"messages.upsert","data":{"key":{"id":"<único>","remoteJid":"120363432107942486@g.us","fromMe":true},"messageTimestamp":<ahora en s>,"message":{"conversation":"…"}}}`
   Para un audio: `"message":{"audioMessage":{},"base64":"<ogg en base64>"}`.
4. Lee la respuesta en el grupo con Evolution: `POST /chat/findMessages/abi`, cuerpo `{"where":{"key":{"remoteJid":"120363432107942486@g.us"}},"limit":3}`, cabecera `apikey`.
5. **Borra siempre la ruta temporal** (`domains.listDomains` del servicio `bot` → `deleteDomain`). Debe quedar en 0.

**Reglas de prueba (obligatorias):**
- Envíos de prueba **solo al número del propio usuario: 573025479797**. Nunca a contactos reales de la agenda (mamá, Jaramillo…).
- No modifiques ni borres la agenda ni los programados del usuario. Lo que crees para probar, bórralo después.
- Nunca imprimas claves (Evolution, OpenAI, EasyPanel): léelas a variables de shell sin mostrarlas.

## Git
- Rama `main` de `AXG25/bot461`. Haz commit y push tras cada cambio desplegado.
- Autor: `axg25 <axg25@users.noreply.github.com>`. Un hook de privacidad bloquea usar su email real.

## Problemas conocidos
- **Conexión "zombi" de Baileys**: `abi` aparece *open* pero no recibe mensajes. El watchdog del bot reinicia la instancia tras 90 min de silencio diurno. Si no basta, hay que hacer logout + QR: `GET /instance/connect/abi` devuelve el QR en base64; mándaselo al usuario como imagen para que lo escanee.
- Las notas de voz llegan con `webhookBase64: true` (campo `data.message.base64`). Si no viene, el bot lo descarga con `/chat/getBase64FromMediaMessage`.
