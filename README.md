# 🤖 wa-bot — Bot de WhatsApp con GPT

Bot personal de WhatsApp que obedece tus órdenes **desde un grupo privado** donde estás tú solo: conversa con GPT, **redacta y envía mensajes a tus contactos** (al momento o programados) y **vigila que la conexión con WhatsApp no se quede colgada**.
Corre en tu VPS (Contabo) como un servicio de EasyPanel y usa **Evolution API** (Baileys) para hablar con WhatsApp.

> ⚠️ **Vía no oficial.** Evolution API/Baileys simulan WhatsApp Web. WhatsApp no lo permite en sus términos y **puede banear el número**. Para reducir el riesgo: nada de envíos masivos, nada de escribir a gente que no te tiene agendado.

---

## 1. Chuleta de comandos

Todo se escribe en el grupo **"🤖 Bot pruebas"**. Las respuestas del bot empiezan siempre por 🤖.

| Escribes | Qué hace |
|---|---|
| `✏️ dile a mi mamá que la quiero` | Redacta el mensaje con GPT y **se lo envía ya** a "mamá". Te confirma en el grupo qué envió. |
| `✏️ dile a mamá que no olvide la cita, envíaselo mañana a las 10` | Lo redacta y lo **programa** para mañana a las 10:00 (hora de Colombia). |
| `📇 mamá 573001234567` | Guarda a "mamá" en la agenda del bot (número con código de país, sin `+`). |
| `🗑️ mamá` | Borra a "mamá" de la agenda (no toca los mensajes ya programados para ella). |
| `📋` | Lista los mensajes programados (numerados) y la agenda. |
| `❌ 2` | Cancela el programado número 2 de la lista. |
| `❓` o `ayuda` | Muestra esta lista de comandos en el propio WhatsApp. |
| Cualquier otra cosa | Conversa con GPT (pregunta-respuesta). |

> El ✏️ vale con o sin el "variation selector" (`✏️` o `✏`): basta con que el mensaje **empiece** por el lápiz.

---

## 2. Qué hace el bot, exactamente

### 2.1 Filtro de entrada (vale para todos los comandos)
Evolution API manda al bot **todos** los eventos de tu WhatsApp. El bot solo actúa si el mensaje cumple **todo** esto; si no, lo ignora (pero lo reenvía a n8n, ver 2.6):
- es un mensaje nuevo (`messages.upsert`),
- viene del grupo configurado (`GROUP_JID`),
- lo enviaste **tú** (`fromMe = true`),
- es texto (no foto, audio, sticker…),
- **no** empieza por 🤖 (para no responderse a sí mismo),
- tiene **menos de 2 minutos** de antigüedad (para que, al reconectar, los mensajes viejos que WhatsApp reenvía **no vuelvan a ejecutar** un ✏️),
- no lo ha procesado ya (se recuerda el ID de cada mensaje mientras el bot está encendido).

### 2.2 ✏️ Redactar y enviar
1. Tu instrucción va a OpenAI, que devuelve tres cosas: **para** (a quién, tal como lo dijiste: "mamá"), **mensaje** (ya redactado, en primera persona, natural, cálido, breve, sin firma ni "soy un asistente") y **cuándo** (fecha/hora si pediste enviarlo más tarde, o nada).
2. El bot busca el destinatario:
   - si escribiste un **número** (`✏️ dile al 573001234567 que…`), usa ese;
   - si no, lo busca en la **agenda** (`📇`). La búsqueda ignora mayúsculas, tildes y "mi/el/la/al" → "Mi Mamá" = "mamá" = "mama".
   - **Si no lo encuentra, NO adivina**: te pide que lo guardes con `📇`. En cuanto lo guardes, envía (o programa) ese mismo mensaje pendiente, sin tener que repetirlo.
   - ¿Por qué no busca en tus contactos de WhatsApp? Evolution solo conoce el nombre que **cada persona se puso a sí misma**, no cómo la tienes guardada tú. Adivinar con eso podría mandar el mensaje a la persona equivocada.
3. Si no hay "cuándo" (o es dentro de menos de 1 minuto) → **envía ya** y te confirma: `🤖 ✅ Enviado a mamá: «…»`.
4. Si hay "cuándo" → lo **programa** y te confirma la fecha y el texto exacto.

### 2.3 🗓️ Mensajes programados
- Se guardan en el disco del VPS (`/data/state.json`, volumen persistente `data`), así que **sobreviven a reinicios y redespliegues**.
- Cada 30 segundos el bot mira si hay alguno vencido y lo envía. Te avisa en el grupo: `🤖 ✅ Enviado (programado) a mamá: «…»`.
- Si el bot estuvo apagado a la hora prevista, lo envía en cuanto vuelve a arrancar.
- Primero lo borra de la lista y luego lo envía: si algo falla a mitad, **prefiere no enviar a enviar dos veces**. Si falla, te avisa con `⚠️`.
- Horas siempre en **hora de Colombia** (`TZ=America/Bogota`).

### 2.4 💬 Conversación
Cualquier mensaje que no sea un comando va a OpenAI con la instrucción *"Eres un asistente útil en WhatsApp. Responde breve y en español."* y la respuesta vuelve al grupo. Sin memoria: cada mensaje se responde por separado.

### 2.5 🩺 Vigilante de conexión (watchdog)
Problema real que tuvimos: la conexión con WhatsApp puede quedarse **"zombi"** — Evolution dice *conectado*, puede enviar, pero **no recibe nada**.
El bot lo detecta así:
1. Apunta la hora de cada mensaje que **te llega de cualquier persona** (en cualquier chat).
2. Cada 5 minutos, **solo de 7:00 a 23:00**, si llevas **90 min sin recibir nada** → **reinicia la conexión** de `abi` en silencio (normalmente lo arregla y no te enteras).
3. Si **90 min después** sigue sin llegar nada → te escribe en el grupo: `⚠️ Llevo N min sin recibir mensajes… hay que volver a escanear el QR`. Avisa una sola vez por episodio.
4. En cuanto vuelve a llegar un mensaje, todo se resetea.

¿Por qué 90 min? Medimos tus últimos 7 días: de día, pasar más de 60 min sin recibir nada ocurre ~6 veces/semana y más de 120 min, ~2. Con 90 min hay pocos reinicios innecesarios (inofensivos) y los cuelgues se detectan rápido. De noche no actúa porque el silencio es normal.

Límite honesto: **no puede re-escanear el QR por ti**. Si WhatsApp desvincula el dispositivo, solo puede avisarte.

### 2.6 Reenvío a n8n
El webhook de Evolution solo admite **una URL** por instancia. Antes apuntaba a n8n; ahora apunta al bot.
Para no romper nada, **el bot reenvía cada evento, tal cual, a la URL antigua de n8n** (`FORWARD_URL`).
Consecuencia: **si el bot se cae, n8n deja de recibir mensajes de `abi`.**

### 2.7 Errores
Si algo falla (OpenAI sin saldo, key mala, Evolution caída…), el bot escribe en el grupo **"🤖 ⚠️ <error>"** para que lo veas en el móvil.

### Lo que el bot NO hace
- ❌ No obedece órdenes desde ningún otro chat, ni de otras personas (aunque las añadas al grupo).
- ❌ No adivina destinatarios: o número, o agenda `📇`.
- ❌ No tiene memoria de conversación.
- ❌ No procesa audios, imágenes ni documentos.
- ❌ No envía mensajes repetidos/recurrentes (solo una vez por programación).

### Reenvío a n8n
El webhook de Evolution solo admite **una URL** por instancia. Antes apuntaba a n8n; ahora apunta al bot.
Para no romper nada, **el bot reenvía cada evento, tal cual, a la URL antigua de n8n** (`FORWARD_URL`).
Consecuencia: **si el bot se cae, n8n deja de recibir mensajes de `abi`.**

---

## 3. Arquitectura

```
 Tu móvil (WhatsApp)
        │
        ▼
 ┌──────────────────┐  webhook (MESSAGES_UPSERT/UPDATE/SET)   ┌──────────────┐
 │  evolution-api   │ ───────────────────────────────────────▶│     bot      │
 │  (Baileys)       │◀─────────── POST /message/sendText ─────│  (Node 22)   │
 └──────────────────┘     http://n8n_evolution-api:8080       └──────┬───────┘
   │ Postgres + Redis                                                │
                                                     ┌───────────────┼────────────────┐
                                                     ▼                                ▼
                                           api.openai.com                  n8n (FORWARD_URL)
                                           (chat completions)              copia de cada evento
```

Todo vive en el VPS, en EasyPanel, proyecto **`n8n`** (es solo una carpeta; cada servicio es un contenedor aparte):

| Servicio | Qué es |
|---|---|
| `evolution-api` | Conexión con WhatsApp. Panel: `https://evolution.axg25.com/manager` |
| `evolution-api-db` / `evolution-api-redis` | Base de datos y caché de Evolution |
| `bot` | **Este repo.** Imagen `node:22-alpine`, ~20–60 MB de RAM |
| `n8n` | Tu n8n (`n9n.axg25.com`), sigue recibiendo los eventos vía reenvío |

Los servicios se hablan por la **red interna** de Docker (`n8n_evolution-api`, `n8n_bot`), sin salir a internet. El bot **no tiene dominio público**: nadie de fuera puede llamarlo.

---

## 4. Archivos

| Archivo | Para qué |
|---|---|
| `bot.mjs` | Todo el bot (~230 líneas, sin dependencias). Servidor HTTP en el puerto 3000 + autotest (`node bot.mjs test`). |
| `deploy.sh` | Sube `bot.mjs` a EasyPanel y redespliega. Antes ejecuta el autotest. |
| `README.md` | Esto. |

### Cómo está desplegado (por qué hay una variable `BOT_B64`)
La API de EasyPanel no permite subir archivos a un servicio, así que el código va **dentro de una variable de entorno**:

- `BOT_B64` = el contenido de `bot.mjs` en base64.
- Comando de arranque: `sh -c 'echo "$BOT_B64" | base64 -d > /tmp/bot.mjs && exec node /tmp/bot.mjs'`

Es decir: al arrancar, el contenedor decodifica el código y lo ejecuta. No se compila ni se instala nada.

---

## 5. Variables de entorno (EasyPanel → `n8n` → `bot` → Entorno)

| Variable | Valor | Qué hace |
|---|---|---|
| `EVO_URL` | `http://n8n_evolution-api:8080` | Dirección interna de Evolution API |
| `EVO_KEY` | *(secreto)* | API key global de Evolution (la misma que `AUTHENTICATION_API_KEY` del servicio `evolution-api`) |
| `INSTANCE` | `abi` | Instancia de WhatsApp que usa el bot |
| `GROUP_JID` | `120363432107942486@g.us` | ID del grupo "🤖 Bot pruebas". **Único chat donde responde** |
| `OPENAI_API_KEY` | *(secreto)* | Tu key de OpenAI |
| `MODEL` | `gpt-4o-mini` | Modelo de OpenAI. Cámbialo aquí si quieres otro |
| `FORWARD_URL` | URL del webhook de n8n | Adónde se reenvía cada evento. Vacía = no reenvía |
| `BOT_B64` | *(código en base64)* | El propio bot. Lo actualiza `deploy.sh` |
| `TZ` | `America/Bogota` | Zona horaria para "mañana a las 10", el vigilante y las fechas que muestra |
| `DATA_DIR` | `/data` (por defecto) | Carpeta del volumen persistente (`state.json`: agenda + programados) |
| `PORT` | `3000` (por defecto) | Puerto interno |

**Volumen:** el servicio `bot` tiene un volumen `data` montado en `/data` (EasyPanel → `bot` → *Montajes*). Si lo borras, se pierden la agenda y los programados.

> 🔐 Las variables van **en el servicio `bot`**, no en las variables del proyecto `n8n`: el bot no lee las del proyecto.

---

## 6. Uso diario

- **Probar:** escribe en el grupo "🤖 Bot pruebas". Respuesta en 2–5 segundos.
- **Ver logs:** EasyPanel → `n8n` → `bot` → *Registros*. Verás `bot on :3000` al arrancar y los errores.
- **Apagar el bot:** EasyPanel → `bot` → botón ⏹. ⚠️ n8n dejará de recibir los eventos de `abi` mientras esté apagado.
  Para devolverle los eventos a n8n directamente, en Evolution: webhook de `abi` → URL de n8n.
- **Cambiar el modelo o el tono:** el modelo en `MODEL`; el tono está en `bot.mjs` (el mensaje `system`). Cambia y ejecuta `deploy.sh`.

## 7. Cambiar el código y desplegar

```bash
node bot.mjs test                       # autotest (debe imprimir "ok")
EASYPANEL_TOKEN=xxxx ./deploy.sh        # test + subir + redesplegar
```
Requisitos: `node` 22+, `curl`, `jq`. El token se crea en EasyPanel → Settings → Users → *Generate API token*.
`deploy.sh` **solo cambia `BOT_B64`**; las keys y demás variables se conservan.

---

## 8. Costes

| Cosa | Coste |
|---|---|
| VPS, EasyPanel, Evolution API, bot | 0 € extra (ya los tenías) |
| OpenAI `gpt-4o-mini` | Céntimos: miles de mensajes cortos ≈ menos de 1 USD |

Recomendado: pon un **límite de gasto** en tu cuenta de OpenAI.

## 9. Seguridad

- El bot no está expuesto a internet; solo Evolution (dentro del VPS) le habla.
- Keys solo en variables del servicio `bot`. Nunca en el repo (`.gitignore` excluye `.env`).
- Si una key se filtra: créala de nuevo en OpenAI / Evolution, actualiza la variable y pulsa *Implementar*.

## 10. Problemas comunes

| Síntoma | Causa probable | Solución |
|---|---|---|
| `🤖 ⚠️ OpenAI 401` en el grupo | `OPENAI_API_KEY` vacía o mala | Ponla en el **servicio** `bot`, Guardar, Implementar |
| `🤖 ⚠️ OpenAI 429` | Sin saldo o límite de OpenAI | Recarga créditos / sube el límite |
| `🤖 ⚠️ OpenAI 404 model` | El modelo ya no existe | Cambia `MODEL` |
| No responde nada | Bot apagado, webhook cambiado o `abi` desconectado | Mira *Registros* del bot; en Evolution, que `abi` esté *open* y su webhook sea `http://n8n_bot:3000` |
| No responde y en Evolution no aparecen tus mensajes nuevos, aunque `abi` dice *open* | Sesión "zombi" de Baileys: parece conectada pero no recibe | 1) Evolution → `abi` → *Restart*. 2) Si sigue igual: *Logout* y volver a escanear el QR (WhatsApp → Dispositivos vinculados). El historial no se pierde |
| Responde en bucle | Alguien quitó el prefijo 🤖 | Restaura `PREFIX` en `bot.mjs` |

## 11. Historial de cambios

- **2026-12-01** — Versión inicial: respuestas GPT en el grupo de pruebas, reenvío a n8n, errores visibles en el grupo. Instancia `misheru` eliminada.
- **2026-12-01** — `abi` revinculado por QR tras quedarse sin recibir mensajes. Probado de punta a punta desde el móvil.
- **2026-12-01** — ✏️ redactar y enviar, 🗓️ programados persistentes, 📇 agenda, 📋 lista, ❌ cancelar, 🩺 vigilante de conexión, filtro anti-mensajes-viejos. Probado: envío inmediato, alias pendiente, programado que se envía a su hora tras reiniciar el bot.
