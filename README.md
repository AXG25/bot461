# 🤖 wa-bot — Tu asistente personal de WhatsApp

Un **agente de IA** que vive en tu VPS y al que le hablas **con lenguaje normal** desde un grupo privado de WhatsApp (donde estás tú solo). Puede:

- 📇 **Gestionar tu agenda:** "agrega a Jaramillo, su número es 573001234567", "muéstrame mis contactos".
- ✉️ **Redactar y enviar mensajes** a tus contactos: "dile a mi mamá que la quiero".
- 🗓️ **Programarlos:** "envíale a Jaramillo mañana a las 8 de la mañana que llego tarde".
- 📋 **Ver y cancelar programados:** "muéstrame los mensajes programados", "cancela el de mi mamá".
- 🎤 **Entender tus notas de voz:** le hablas por audio igual que por texto.
- 💬 **Conversar** contigo como un ChatGPT.
- 🩺 **Vigilar** que la conexión con WhatsApp no se quede colgada, y arreglarla sola.

> ⚠️ **Importante:** usa una vía **no oficial** (Evolution API / Baileys, que imitan WhatsApp Web). A WhatsApp no le gusta y **podría banear el número**. Para reducir el riesgo: mensajes puntuales, nunca masivos, y solo a gente que te conoce.

---

## Índice

1. [Cómo hablarle (ejemplos)](#1-cómo-hablarle-ejemplos)
2. [Cómo se hacen las cosas (paso a paso)](#2-cómo-se-hacen-las-cosas-paso-a-paso)
3. [Qué hace el bot por dentro](#3-qué-hace-el-bot-por-dentro)
4. [Dónde vive y cómo se conecta todo](#4-dónde-vive-y-cómo-se-conecta-todo)
5. [Guía del código (`bot.mjs`)](#5-guía-del-código-botmjs)
6. [Configuración (variables de entorno)](#6-configuración-variables-de-entorno)
7. [Mantenimiento](#7-mantenimiento)
8. [Problemas comunes](#8-problemas-comunes)
9. [Costes y seguridad](#9-costes-y-seguridad)
10. [Glosario](#10-glosario)
11. [Historial de cambios](#11-historial-de-cambios)

---

## 1. Cómo hablarle (ejemplos)

Escribe **o mándale una nota de voz** en el grupo "Mensajes programados", como le hablarías a una persona. Sus respuestas empiezan siempre por 🤖.
No hay comandos que memorizar. Estos son solo ejemplos:

| Quieres… | Puedes escribir, por ejemplo |
|---|---|
| Guardar un contacto | "agrega a Jaramillo, su número es 57 300 123 4567" |
| Cambiar un número | "el número de mi mamá ahora es 573009999999" |
| Ver tus contactos | "muéstrame la lista de contactos" |
| Borrar un contacto | "borra a Jaramillo de los contactos" |
| Enviar algo ya, redactado por el bot | "dile a mi mamá que la quiero" |
| Enviar un texto exacto | "envíale a Jaramillo este mensaje: nos vemos a las 3" |
| Programar | "mándale a Jaramillo mañana a las 8 de la mañana que llego tarde" |
| Ver programados | "muéstrame los mensajes programados" |
| Cancelar | "cancela el mensaje de Jaramillo" / "cancélalo" |
| Escribir a un grupo | "busca el grupo de la familia y guárdalo como familia", luego "dile a la familia que llego a las 7" (pide confirmación) |
| Saber qué puede hacer | "¿qué puedes hacer?" |
| Cualquier otra cosa | Se pone a conversar contigo |

**Audios:** mándale una nota de voz con cualquiera de estas órdenes. Te responde empezando con 🎤 «lo que entendió», para que compruebes que lo oyó bien.

**Recuerda la conversación** reciente: puedes decir "cancélalo" justo después de programar algo, o pasarle el número cuando te lo pida.

---

## 2. Cómo se hacen las cosas (paso a paso)

### Mandarle un mensaje a alguien por primera vez
1. Guarda el contacto una sola vez: "agrega a mamá, su número es 573001234567".
   - El número va con el **código de país** delante (57 para Colombia). El `+`, los espacios y los guiones dan igual.
   - Para sacarlo: abre el chat de esa persona en tu móvil → su nombre → mira el número.
2. Pide el mensaje: "dile a mi mamá que la quiero mucho".
3. El bot lo envía **directamente** y te confirma a quién y el **texto exacto** entre «».

> 💡 Si te saltas el paso 1, el bot te preguntará el número. Contéstale con el número, lo guarda y envía el mensaje.
> También puedes usar el número directamente: "dile al 573001234567 que llego tarde".

### ¿Lo redacta él o lo manda tal cual?
- **"Dile que…"** → **lo redacta él**: en primera persona, como si lo escribieras tú; lo más natural, cálido y amable posible (de 1 a 3 frases, con un saludo o un buen deseo), **sin emojis**, sin firma y **sin inventar nada** que no hayas dicho. Ejemplo: "dile a mamá que gracias por el almuerzo" → "Hola, mamá. Solo quería agradecerte por el almuerzo de hoy."
- **"Envíale este mensaje: …"** → lo manda **tal cual**, palabra por palabra.

### Programar un mensaje
1. Di cuándo, con tus palabras: "felicita a Juan por su cumpleaños el sábado a las 8 de la mañana".
2. Te confirma la fecha y el texto. **Revisa que la fecha sea la que querías.**
3. A esa hora (±30 segundos) lo envía y te avisa con `🤖 ✅ Enviado (programado) a Juan: «…»`.

### Ver y cancelar programados
- "muéstrame los programados" → te lista fecha, destinatario y texto.
- "cancela el de Juan" → lo busca y lo cancela. Si hay varios para Juan, di cuál: "el del sábado".

### Comprobar si un mensaje le llegó a alguien
Míralo en tu propio WhatsApp. El mensaje aparece en el chat de esa persona, **con sus chulitos** (✓ enviado, ✓✓ entregado, ✓✓ azul leído), porque sale de **tu** número.

---

## 3. Qué hace el bot por dentro

### 3.1 El recorrido de una orden
```
 1. Escribes "dile a mi mamá que la quiero" en el grupo
 2. WhatsApp → Evolution API lo recibe (tu número está vinculado allí, como un WhatsApp Web)
 3. Evolution avisa al bot  (POST http://n8n_bot:3000  ← esto es el "webhook")
 4. El bot comprueba que es una orden tuya en el grupo       → incoming()
 5. Se la pasa al AGENTE (OpenAI) junto con sus HERRAMIENTAS  → agent()
 6. El agente decide: "uso enviar_mensaje(para: mamá, mensaje: …)"
 7. El bot ejecuta esa herramienta de verdad                 → TOOLS.enviar_mensaje.run()
       └─ busca a "mamá" en la agenda → envía por Evolution
 8. Le devuelve el resultado al agente ("Enviado a mamá: «…»")
 9. El agente te contesta en el grupo con "🤖 …"              → reply()
```

### 3.2 ¿Qué es un "agente con herramientas"?
La IA (OpenAI) **no puede hacer nada por sí sola**: solo escribe texto. Lo que hace el bot es darle una lista de **herramientas**, cada una con su descripción, y la IA responde con algo como *"quiero usar `guardar_contacto` con nombre=Jaramillo y número=573…"*. El **código del bot** es el que la ejecuta de verdad y le cuenta a la IA el resultado. Así la IA solo puede hacer lo que permiten estas 6 herramientas:

| Herramienta | Qué hace |
|---|---|
| `guardar_contacto` | Guarda o actualiza un nombre → número en la agenda |
| `borrar_contacto` | Borra un contacto (sus programados se mantienen) |
| `listar_contactos` | Devuelve la agenda |
| `enviar_mensaje` | Envía ya o programa un mensaje. **Solo** a un contacto de la agenda o a un número que tú le des |
| `listar_programados` | Devuelve los programados pendientes |
| `cancelar_programado` | Cancela un programado por su ID fijo |

**Reglas que le damos al agente** (están en `SYSTEM`, en `bot.mjs`):
- Enviar solo si le pides **claramente** que envíe o programe algo.
- Enviar directamente, sin pedir confirmación, y después confirmarte el texto exacto.
- **Nunca inventar números.** Si el contacto no está, te pregunta el número.
- Usar el formato de WhatsApp (`*negrita*`), no Markdown.

### 3.3 Qué mensajes obedece (y cuáles ignora)
Evolution le manda al bot **todo** lo que pasa en tu WhatsApp, y el bot lo filtra. Solo obedece un mensaje si cumple **todo** esto:

| Condición | Por qué |
|---|---|
| Es un mensaje nuevo | Evolution también manda actualizaciones (leído, entregado…), que no son órdenes. |
| Está en el grupo "Mensajes programados" | Ningún otro chat puede darle órdenes. |
| Lo escribiste **tú** | Aunque metas a alguien en el grupo, no podrá controlar el bot. |
| Es texto **o nota de voz** | Fotos, stickers y documentos se ignoran. |
| **No** empieza por 🤖 | Las respuestas del bot salen de tu número; sin esta regla se respondería a sí mismo en bucle. |
| Tiene menos de 2 minutos | Al reconectar, WhatsApp reenvía mensajes viejos; así una orden de hace horas no se vuelve a ejecutar. |
| No lo procesó ya | Por si Evolution manda el mismo aviso dos veces. |

### 3.4 🎤 Notas de voz
1. Evolution manda el audio dentro del aviso (en base64). Si no viene, el bot se lo pide con `/chat/getBase64FromMediaMessage`.
2. El bot se lo manda a OpenAI (**Whisper**, variable `TRANSCRIBE_MODEL`) en español, y recibe el texto.
3. Ese texto va al agente **exactamente igual que si lo hubieras escrito**.
4. La respuesta empieza con `🎤 «lo que entendió»`. Si oyó mal, verás el error antes que nada. Ojo: si oyó mal una orden de envío, el envío ya se hizo, así que para mensajes importantes revisa el 🎤.

### 3.5 Memoria de conversación
- El agente recuerda tus **últimos 10 intercambios** (tus mensajes y sus respuestas finales). Por eso entiende "cancélalo" o "sí, ese número".
- Esa memoria vive **solo en RAM**: se borra al reiniciar o redesplegar el bot. La **agenda y los programados no se borran**, porque están en disco (3.6).
- Más memoria significaría más tokens por mensaje; 10 intercambios es suficiente para órdenes cortas.

### 3.6 🗓️ Cómo funcionan los programados
- Se guardan en el archivo `/data/state.json` del VPS. Esa carpeta es un volumen que **no se borra al reiniciar ni al redesplegar**.
- Cada programado tiene un **ID fijo**, así que cancelar nunca se confunde de mensaje.
- Cada **30 segundos** el bot mira si alguno ya debe enviarse. **No vuelve a llamar a OpenAI**: el texto quedó redactado al programarlo.
- Si el bot estaba apagado a la hora prevista, lo envía **en cuanto vuelve a arrancar**.
- Primero lo quita de la lista y después lo envía. Si algo falla justo en ese momento, **prefiere no enviarlo a enviarlo dos veces**, y te avisa con ⚠️.
- Todas las horas están en **hora de Colombia** (`TZ=America/Bogota`).

### 3.7 🩺 El vigilante de conexión
**El problema:** a veces la conexión con WhatsApp se queda "zombi". Evolution dice que está conectada y puede enviar, pero **no le llega ningún mensaje**. Ya nos pasó el 1 de diciembre.

**La solución automática** (no usa OpenAI):
1. El bot apunta la hora de cada mensaje que **te llega de cualquier persona**, en cualquier chat.
2. Cada 5 minutos, **solo de 7:00 a 23:00**, comprueba si llevas **90 minutos sin recibir nada**. Si es así, **reinicia la conexión** en silencio. Casi siempre lo arregla y no te enteras.
3. Si **90 minutos después** sigue sin llegar nada, te escribe en el grupo: *"⚠️ … hay que volver a escanear el QR"*. Solo te avisa una vez.
4. En cuanto vuelve a llegar cualquier mensaje, todo se pone a cero.

**¿Por qué 90 minutos?** Se midieron tus últimos 7 días. De día, pasar más de 60 minutos sin recibir nada ocurre unas 6 veces por semana, y más de 120 minutos unas 2. Con 90 minutos hay pocos reinicios innecesarios, que además son inofensivos. De noche no actúa, porque el silencio es normal.

**Lo que no puede hacer:** volver a escanear el QR por ti (ver [Revincular WhatsApp](#revincular-whatsapp-escanear-el-qr)).

### 3.8 Copia para n8n
Cada instancia de Evolution solo puede avisar a **una dirección**. Antes avisaba a tu n8n; ahora avisa al bot, y el bot **le reenvía a n8n una copia de cada aviso, tal cual**. Así lo que tengas en n8n sigue funcionando.
⚠️ Consecuencia: **si el bot está apagado, n8n tampoco recibe nada** de ese número.

### 3.9 Lo que el bot NO hace
- ❌ No obedece a nadie más ni desde otro chat.
- ❌ No inventa números: o la agenda, o un número que tú le des.
- ❌ No entiende fotos ni documentos (los audios sí).
- ❌ No envía mensajes repetitivos (por ejemplo, "todos los lunes"): cada programado sale una vez.
- ❌ No te dice si el mensaje fue leído; míralo en tu WhatsApp.
- ❌ No lee tus otros chats para responder por ti.

---

## 4. Dónde vive y cómo se conecta todo

```
   Tu móvil (WhatsApp)
          │  (tu número está "vinculado" a Evolution, como un WhatsApp Web)
          ▼
 ┌────────────────────┐   1. aviso (webhook)     ┌────────────────┐   2. "¿qué hago?" + tools  ┌──────────────┐
 │   evolution-api    │ ───────────────────────▶ │      bot       │ ─────────────────────────▶ │    OpenAI    │
 │ (conexión WhatsApp)│ ◀─────────────────────── │   (bot.mjs)    │ ◀───────────────────────── │  (internet)  │
 └────────────────────┘   3. "envía este texto"  └───────┬────────┘   "usa enviar_mensaje(…)"   └──────────────┘
    │ guarda historial en                                 │ copia del aviso
    ▼ evolution-api-db (Postgres)                         ▼
                                                   n8n (tus flujos)
```

Todo corre en tu **VPS de Contabo**, gestionado con **EasyPanel** (`https://panel.axg25.com`), dentro del proyecto **`n8n`**. Un proyecto es solo una carpeta: cada servicio es un contenedor independiente.

| Servicio | Qué es | ¿Se ve desde internet? |
|---|---|---|
| `evolution-api` | La conexión con WhatsApp. Tiene un panel en `https://evolution.axg25.com/manager` | Sí |
| `evolution-api-db` / `evolution-api-redis` | La base de datos y la caché de Evolution | No |
| `bot` | **Este proyecto.** Usa Node.js 22, gasta unos 20–60 MB de RAM y tiene un volumen `/data` | **No** (más seguro) |
| `n8n` | Tu n8n en `https://n9n.axg25.com` | Sí |

Los servicios se comunican por la **red interna** del VPS, con nombres como `n8n_evolution-api` o `n8n_bot`. Esos mensajes no salen a internet.

---

## 5. Guía del código (`bot.mjs`)

Todo el bot está en **un archivo** de unas 300 líneas, **comentado en español línea a línea**. No usa librerías externas, solo lo que trae Node.js. Está dividido en 8 bloques, en este orden:

| Bloque | Qué contiene | Piezas clave |
|---|---|---|
| 1. Configuración | Variables de entorno y constantes (`PREFIX`, 90 min, 2 min, memoria de 20 mensajes) | — |
| 2. Funciones puras | Solo calculan, sin enviar nada. Las comprueba el autotest | `norm` (limpia nombres), `incoming` (¿es una orden?), `resolve` (¿qué número?), `isDaytime` |
| 3. Memoria en disco | Lee y guarda `/data/state.json` (agenda y programados) | `load`, `save` |
| 4. Exterior | Llamadas a OpenAI y a Evolution, y transcripción de audios | `openai`, `evo`, `transcribe`, `sendTo`, `reply`, `when` |
| 5. Herramientas | Lo que el agente **puede hacer** | `TOOLS` (las 6 herramientas), `toolSchema` (las traduce al formato de OpenAI) |
| 6. Agente | Cómo **decide** | `SYSTEM` (sus reglas), `history` (memoria), `agent` (el bucle pensar → usar herramienta → responder) |
| 7. Segundo plano | Tareas con reloj | `runDueJobs` (cada 30 s), `watchdog` (cada 5 min) |
| 8. Arranque | Autotest **o** servidor web que recibe los avisos de Evolution | — |

**Para darle una habilidad nueva al agente**, por ejemplo "enviar a un grupo":
1. Añade una entrada en `TOOLS` con `description`, `params` y `run`.
2. Si hace falta, añade una regla en `SYSTEM`.
3. Añade una prueba en el autotest.
4. Despliega (sección 7).

No hay que tocar nada más: `toolSchema` y `agent` la recogen automáticamente.

**Para cambiar su personalidad o sus reglas:** edita el texto `SYSTEM` en el bloque 6.

---

## 6. Configuración (variables de entorno)

Están en **EasyPanel → proyecto `n8n` → servicio `bot` → Entorno**.
> 🔐 Tienen que ir en el **servicio `bot`**, no en las variables del **proyecto** `n8n`, porque el bot no lee las del proyecto. Este error ya nos pasó con la key de OpenAI.

| Variable | Valor actual | Para qué |
|---|---|---|
| `EVO_URL` | `http://n8n_evolution-api:8080` | Dirección interna de Evolution |
| `EVO_KEY` | *(secreto)* | Clave de Evolution. Es la misma que `AUTHENTICATION_API_KEY` del servicio `evolution-api` |
| `INSTANCE` | `abi` | Tu WhatsApp dentro de Evolution |
| `GROUP_JID` | `120363432107942486@g.us` | ID del grupo "Mensajes programados", el único que acepta órdenes. Cambiarle el nombre al grupo no afecta |
| `OPENAI_API_KEY` | *(secreto)* | Tu key de OpenAI |
| `MODEL` | `gpt-4o-mini` | Modelo de OpenAI. Tiene que admitir herramientas ("tools") |
| `TRANSCRIBE_MODEL` | `whisper-1` (por defecto) | Modelo que pasa tus audios a texto. Alternativa más barata: `gpt-4o-mini-transcribe` |
| `FORWARD_URL` | URL del webhook de n8n | Adónde se reenvía la copia. Si la dejas vacía, no se reenvía |
| `TZ` | `America/Bogota` | Zona horaria: "mañana a las 8", el vigilante y las fechas que muestra |
| `BOT_B64` | *(el código)* | El propio `bot.mjs`, codificado. **No lo toques a mano**; lo actualiza `deploy.sh` |
| `DATA_DIR` | `/data` (por defecto) | Dónde está `state.json` |
| `PORT` | `3000` (por defecto) | Puerto interno |

**Volumen:** EasyPanel → `bot` → *Montajes* → volumen `data` en `/data`. Si lo borras, **pierdes la agenda y los programados**.

**¿Por qué el código está dentro de una variable (`BOT_B64`)?** Así no hace falta construir una imagen de Docker ni conectar GitHub a EasyPanel. El servicio usa la imagen estándar `node:22-alpine` y al arrancar ejecuta:
```
sh -c 'echo "$BOT_B64" | base64 -d > /tmp/bot.mjs && exec node /tmp/bot.mjs'
```
Es decir, convierte la variable de vuelta en el archivo `bot.mjs` y lo ejecuta.

---

## 7. Mantenimiento

### Cambiar algo sencillo (sin tocar código)
| Quiero… | Dónde |
|---|---|
| Usar otro modelo de OpenAI | Variable `MODEL` → **Guardar** → **Implementar** |
| Cambiar la key de OpenAI | Variable `OPENAI_API_KEY` → **Guardar** → **Implementar** |
| Que deje de reenviar a n8n | Vacía `FORWARD_URL` → **Guardar** → **Implementar** |

> En EasyPanel, **Guardar** no basta: hasta que pulsas **Implementar**, el bot sigue usando los valores viejos.

### Cambiar el código y desplegarlo
Desde un ordenador con `node` 22+, `curl` y `jq`, dentro de la carpeta del repo:
```bash
node bot.mjs test
```
```bash
EASYPANEL_TOKEN=tu_token ./deploy.sh
```
- El primero es el **autotest**: tiene que imprimir `ok`. Usa una carpeta temporal, así que no toca tus contactos reales.
- El segundo vuelve a pasar el autotest, sube `bot.mjs` a la variable `BOT_B64` y redespliega. **No toca las demás variables** (keys incluidas).
- El token se crea en EasyPanel → *Settings* → *Users* → *Generate API token*.

### Seguir trabajando con Claude en otra sesión
No hace falta usar siempre la misma conversación. Abre una **sesión nueva de Claude Code con este repo** (`AXG25/bot461`) en el mismo entorno de la nube y pídele lo que quieras.
- El archivo **`CLAUDE.md`** del repo le explica a Claude todo el contexto: que los cambios se despliegan en tu VPS, cómo desplegar y probar sin escribir a tus contactos, y qué no debe tocar.
- El token de EasyPanel está guardado en el entorno de Claude Code (no en el repo), así que la nueva sesión ya puede desplegar. Si usas otro entorno, te pedirá el token con un formulario seguro.

### Ver qué está haciendo el bot (logs)
EasyPanel → `n8n` → `bot` → *Registros*. Verás `bot on :3000` al arrancar, una línea `tool … → …` cada vez que el agente usa una herramienta, los errores y los reinicios del vigilante.

### Apagar el bot
EasyPanel → `bot` → botón ⏹. ⚠️ Mientras esté apagado, n8n tampoco recibe los mensajes de `abi`. Si lo vas a dejar apagado mucho tiempo, en el panel de Evolution cambia el webhook de `abi` a la URL de n8n.

### Revincular WhatsApp (escanear el QR)
Hace falta si el vigilante te avisa, o si en el panel de Evolution `abi` aparece desconectado.
1. Entra en `https://evolution.axg25.com/manager` (te pide la clave global de Evolution).
2. Abre la instancia `abi` y pulsa **Logout** y después **Connect**. Aparece un QR.
3. En tu móvil ve a WhatsApp → *Ajustes* → *Dispositivos vinculados* → *Vincular dispositivo* y escanea el QR. Caduca en unos 40 segundos; si caduca, vuelve a pulsar Connect.
4. El historial **no se pierde** y el webhook se mantiene. Prueba escribiendo "hola" en el grupo.

---

## 8. Problemas comunes

| Síntoma | Causa probable | Qué hacer |
|---|---|---|
| `🤖 ⚠️ OpenAI 401` | Key de OpenAI vacía o mala | Ponla en el **servicio** `bot` → Guardar → Implementar |
| `🤖 ⚠️ OpenAI 429` | Sin saldo o has llegado al límite de OpenAI | Recarga créditos o sube el límite en OpenAI |
| `🤖 ⚠️ OpenAI 404 … model` | Ese modelo ya no existe | Cambia `MODEL` |
| El bot no contesta nada | Está apagado, el webhook cambió o `abi` está desconectado | 1) *Registros* del bot. 2) En Evolution: `abi` en *open* y webhook `http://n8n_bot:3000` |
| No contesta, y en Evolution no aparecen tus mensajes nuevos aunque `abi` dice *open* | Conexión "zombi" | Evolution → `abi` → **Restart**. Si sigue igual: [revincular con QR](#revincular-whatsapp-escanear-el-qr) |
| Te pregunta el número de alguien | No está en la agenda | Dáselo; lo guarda y continúa |
| Programó a una hora rara | Entendió mal la fecha | "cancélalo" y vuelve a pedirlo con la fecha más clara ("el 5 de diciembre a las 10:00") |
| "⚠️ Me lié con esa petición" | El agente dio más de 5 vueltas sin terminar | Pídelo más simple o en dos pasos |
| No se acuerda de lo que hablamos | El bot se reinició y la memoria de conversación está solo en RAM | Repite el contexto. La agenda y los programados no se pierden |
| El 🎤 muestra algo distinto a lo que dijiste | Ruido, audio muy corto o mala pronunciación | Repítelo más claro, o escríbelo. Si pasa a menudo, prueba `TRANSCRIBE_MODEL=gpt-4o-mini-transcribe` |
| `⚠️ OpenAI audio …` | Error al transcribir | Mira el mensaje; suele ser saldo o key |
| Se responde a sí mismo en bucle | Alguien quitó el prefijo 🤖 del código | Restaura `PREFIX` en `bot.mjs` |

---

## 9. Costes y seguridad

**Costes** (`gpt-4o-mini`, estimación)

| Qué | Llamadas a OpenAI | Coste aprox. |
|---|---|---|
| Cualquier orden (guardar, listar, enviar, programar, cancelar) | 2 a 3 (decidir → herramienta → responder) | ~0,0003 USD |
| Charla | 1 | ~0,0002 USD |
| Nota de voz | + transcripción | ~0,006 USD por minuto de audio (Whisper) |
| Envío de programados y vigilante | 0 | 0 |

En la práctica, **1.000 órdenes ≈ 0,30 USD**. Cada mensaje cuesta un poco más que con la versión de emojis, porque cada llamada incluye las reglas, las herramientas y los últimos 10 intercambios, pero sigue siendo muy barato. Recomendado: pon un **límite de gasto** en tu cuenta de OpenAI.

**Seguridad**
- El bot **no está expuesto a internet**: solo Evolution le habla, desde dentro del VPS.
- La IA solo puede hacer lo que permiten las 6 herramientas: no puede leer tus chats ni escribir a nadie que no esté en la agenda o cuyo número no le hayas dado tú.
- Las keys solo están en las variables del servicio `bot`, **nunca en este repo** (`.gitignore` excluye `.env`).
- Si una key se filtra, genera una nueva (en OpenAI o en Evolution), cambia la variable y pulsa **Implementar**.
- El grupo es el "mando a distancia" del bot: **no metas a nadie**. Aunque el bot no obedecería a otra persona, vería tus órdenes y las respuestas.

---

## 10. Glosario

| Palabra | Qué significa aquí |
|---|---|
| **Agente** | Una IA que, además de hablar, puede **decidir usar herramientas** para hacer cosas |
| **Herramienta (tool)** | Una acción concreta que el código le permite pedir a la IA (guardar contacto, enviar mensaje…) |
| **Prompt / `SYSTEM`** | Las instrucciones fijas que recibe la IA antes de tu mensaje: sus reglas y su personalidad |
| **Token** | La unidad en que OpenAI mide (y cobra) el texto; aproximadamente ¾ de palabra |
| **VPS** | Tu servidor alquilado en Contabo, encendido 24/7 |
| **EasyPanel** | La web (`panel.axg25.com`) para gestionar los programas del VPS sin usar la terminal |
| **Servicio / contenedor** | Cada programa que corre en EasyPanel (bot, n8n, evolution-api…), aislado de los demás |
| **Volumen** | Carpeta del VPS que sobrevive a reinicios (`/data` del bot) |
| **Evolution API** | Programa que conecta tu número de WhatsApp (como un WhatsApp Web) y permite enviar y recibir por código |
| **Instancia** | Un número de WhatsApp conectado a Evolution. La tuya se llama `abi` |
| **Baileys** | La librería que usa Evolution por dentro para hablar con WhatsApp |
| **Webhook** | Un "avísame aquí": Evolution llama a una dirección web cada vez que pasa algo |
| **JID** | El ID interno de un chat en WhatsApp. Personas: `573001234567@s.whatsapp.net`; grupos: `…@g.us` |
| **API key** | Una contraseña para que un programa use un servicio (OpenAI, Evolution) |
| **Variable de entorno** | Un ajuste que se le da al programa desde fuera (en EasyPanel) en vez de escribirlo en el código |
| **base64** | Una forma de convertir un archivo en texto para guardarlo en una variable (`BOT_B64`) |
| **Autotest** | `node bot.mjs test`: comprueba automáticamente que las piezas del bot funcionan |

---

## 11. Historial de cambios

- **2026-12-01**: Versión inicial. Respuestas con GPT en el grupo de pruebas, reenvío a n8n y errores visibles en el grupo. Se eliminó la instancia `misheru`.
- **2026-12-01**: Se revinculó `abi` con QR porque se quedó sin recibir mensajes. Probado de punta a punta desde el móvil.
- **2026-12-01**: Redactar y enviar, programados persistentes, agenda, lista, cancelar, vigilante de conexión y filtro de mensajes viejos (versión con emojis).
- **2026-12-01**: Borrar contactos y ayuda; código comentado en español; README con guías paso a paso; el grupo pasa a llamarse "Mensajes programados".
- **2026-12-01**: **Agente con herramientas:** se acabaron los emojis y ahora se le habla con lenguaje natural. Tiene memoria corta de conversación, programados con ID fijo (cancelar ya no se confunde), envío directo sin pedir confirmación y formato propio de WhatsApp. Probado: guardar, listar, enviar, programar, listar programados, cancelar ("cancélalo") y borrar contacto.
- **2026-12-01**: 🎤 **Notas de voz** (transcripción con Whisper; la respuesta muestra lo que entendió) y `CLAUDE.md` con el contexto para futuras sesiones de Claude. Probado con una nota de voz sintética de punta a punta.
- **2026-12-01**: Redacción más natural, cálida y amable, **sin emojis** y sin inventar hechos. Nuevo `dry-run.mjs` para probar la redacción sin enviar nada (tras un incidente: una prueba se mezcló con el uso real y le llegó un mensaje a un contacto).
- **2026-12-01**: 👥 **Grupos:** "busca el grupo de la familia y guárdalo como familia", luego "dile a la familia que…". A los grupos **siempre pide confirmación** antes de enviar.
- **2026-12-02**: 🛡️ **Arreglo:** el bot decía "He enviado…" sin haber enviado nada (el modelo respondía con texto en vez de usar la herramienta, sobre todo tras un "sí"). Ahora, si dice que envió y no envió, el propio código lo obliga a enviarlo de verdad o a decir que no se envió.
