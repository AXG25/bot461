# 🤖 wa-bot — Bot de WhatsApp con GPT

Bot personal de WhatsApp que responde con OpenAI (GPT) **solo en un grupo de pruebas** donde estás tú solo.
Corre en tu VPS (Contabo) como un servicio de EasyPanel y usa **Evolution API** (Baileys) para hablar con WhatsApp.

> ⚠️ **Vía no oficial.** Evolution API/Baileys simulan WhatsApp Web. WhatsApp no lo permite en sus términos y **puede banear el número**. Para reducir el riesgo: nada de envíos masivos, nada de escribir a gente que no te tiene agendado.

---

## 1. Qué hace el bot, exactamente

1. Tú escribes un mensaje de texto en el grupo **"🤖 Bot pruebas"** desde tu WhatsApp (número de la instancia `abi`).
2. WhatsApp → **Evolution API** recibe el mensaje y lo manda por webhook al bot.
3. El bot comprueba que el mensaje cumple **todas** estas condiciones (si no, lo ignora):
   - es un mensaje nuevo (`messages.upsert`),
   - viene del grupo configurado (`GROUP_JID`),
   - lo enviaste **tú** (`fromMe = true`),
   - es texto (no foto, audio, sticker…),
   - **no** empieza por 🤖 (para no responderse a sí mismo).
4. Manda el texto a **OpenAI** (`MODEL`, por defecto `gpt-4o-mini`) con la instrucción: *"Eres un asistente útil en WhatsApp. Responde breve y en español."*
5. Envía la respuesta al grupo a través de Evolution API, **empezando con 🤖**.
6. Si algo falla (OpenAI sin saldo, key mala, Evolution caída…), manda al grupo **"🤖 ⚠️ <error>"** para que lo veas en el móvil.

### Lo que el bot NO hace
- ❌ No lee ni responde ningún otro chat ni grupo. Todo lo demás se ignora.
- ❌ No responde a mensajes de otras personas (aunque las añadas al grupo, solo reacciona a los tuyos).
- ❌ No tiene memoria: cada mensaje se responde por separado, sin contexto de los anteriores.
- ❌ No procesa audios, imágenes ni documentos.
- ❌ No guarda nada: no tiene base de datos. (Evolution API sí guarda el historial de WhatsApp en su Postgres, como antes.)

### Reenvío a n8n
El webhook de Evolution solo admite **una URL** por instancia. Antes apuntaba a n8n; ahora apunta al bot.
Para no romper nada, **el bot reenvía cada evento, tal cual, a la URL antigua de n8n** (`FORWARD_URL`).
Consecuencia: **si el bot se cae, n8n deja de recibir mensajes de `abi`.**

---

## 2. Arquitectura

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

## 3. Archivos

| Archivo | Para qué |
|---|---|
| `bot.mjs` | Todo el bot (~70 líneas, sin dependencias). Servidor HTTP en el puerto 3000. |
| `deploy.sh` | Sube `bot.mjs` a EasyPanel y redespliega. Antes ejecuta el autotest. |
| `README.md` | Esto. |

### Cómo está desplegado (por qué hay una variable `BOT_B64`)
La API de EasyPanel no permite subir archivos a un servicio, así que el código va **dentro de una variable de entorno**:

- `BOT_B64` = el contenido de `bot.mjs` en base64.
- Comando de arranque: `sh -c 'echo "$BOT_B64" | base64 -d > /tmp/bot.mjs && exec node /tmp/bot.mjs'`

Es decir: al arrancar, el contenedor decodifica el código y lo ejecuta. No se compila ni se instala nada.

---

## 4. Variables de entorno (EasyPanel → `n8n` → `bot` → Entorno)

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
| `PORT` | `3000` (por defecto) | Puerto interno |

> 🔐 Las variables van **en el servicio `bot`**, no en las variables del proyecto `n8n`: el bot no lee las del proyecto.

---

## 5. Uso diario

- **Probar:** escribe en el grupo "🤖 Bot pruebas". Respuesta en 2–5 segundos.
- **Ver logs:** EasyPanel → `n8n` → `bot` → *Registros*. Verás `bot on :3000` al arrancar y los errores.
- **Apagar el bot:** EasyPanel → `bot` → botón ⏹. ⚠️ n8n dejará de recibir los eventos de `abi` mientras esté apagado.
  Para devolverle los eventos a n8n directamente, en Evolution: webhook de `abi` → URL de n8n.
- **Cambiar el modelo o el tono:** el modelo en `MODEL`; el tono está en `bot.mjs` (el mensaje `system`). Cambia y ejecuta `deploy.sh`.

## 6. Cambiar el código y desplegar

```bash
node bot.mjs test                       # autotest (debe imprimir "ok")
EASYPANEL_TOKEN=xxxx ./deploy.sh        # test + subir + redesplegar
```
Requisitos: `node` 22+, `curl`, `jq`. El token se crea en EasyPanel → Settings → Users → *Generate API token*.
`deploy.sh` **solo cambia `BOT_B64`**; las keys y demás variables se conservan.

---

## 7. Costes

| Cosa | Coste |
|---|---|
| VPS, EasyPanel, Evolution API, bot | 0 € extra (ya los tenías) |
| OpenAI `gpt-4o-mini` | Céntimos: miles de mensajes cortos ≈ menos de 1 USD |

Recomendado: pon un **límite de gasto** en tu cuenta de OpenAI.

## 8. Seguridad

- El bot no está expuesto a internet; solo Evolution (dentro del VPS) le habla.
- Keys solo en variables del servicio `bot`. Nunca en el repo (`.gitignore` excluye `.env`).
- Si una key se filtra: créala de nuevo en OpenAI / Evolution, actualiza la variable y pulsa *Implementar*.

## 9. Problemas comunes

| Síntoma | Causa probable | Solución |
|---|---|---|
| `🤖 ⚠️ OpenAI 401` en el grupo | `OPENAI_API_KEY` vacía o mala | Ponla en el **servicio** `bot`, Guardar, Implementar |
| `🤖 ⚠️ OpenAI 429` | Sin saldo o límite de OpenAI | Recarga créditos / sube el límite |
| `🤖 ⚠️ OpenAI 404 model` | El modelo ya no existe | Cambia `MODEL` |
| No responde nada | Bot apagado, webhook cambiado o `abi` desconectado | Mira *Registros* del bot; en Evolution, que `abi` esté *open* y su webhook sea `http://n8n_bot:3000` |
| No responde y en Evolution no aparecen tus mensajes nuevos, aunque `abi` dice *open* | Sesión "zombi" de Baileys: parece conectada pero no recibe | 1) Evolution → `abi` → *Restart*. 2) Si sigue igual: *Logout* y volver a escanear el QR (WhatsApp → Dispositivos vinculados). El historial no se pierde |
| Responde en bucle | Alguien quitó el prefijo 🤖 | Restaura `PREFIX` en `bot.mjs` |

## 10. Historial de cambios

- **2026-12-01** — Versión inicial: respuestas GPT en el grupo de pruebas, reenvío a n8n, errores visibles en el grupo. Instancia `misheru` eliminada.
- **2026-12-01** — `abi` revinculado por QR tras quedarse sin recibir mensajes. Probado de punta a punta desde el móvil.
