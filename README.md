# 🤖 wa-bot — Tu asistente personal de WhatsApp

Un bot que vive en tu VPS y **obedece las órdenes que le escribes en un grupo privado de WhatsApp** (donde estás tú solo). Puede:

- ✏️ **Redactar y enviar mensajes** a tus contactos ("dile a mi mamá que la quiero").
- 🗓️ **Programarlos** para más tarde ("…envíaselo mañana a las 10").
- 💬 **Conversar** contigo usando GPT.
- 🩺 **Vigilar** que la conexión con WhatsApp no se quede colgada, y arreglarla sola.

> ⚠️ **Importante:** usa una vía **no oficial** (Evolution API / Baileys, que imitan WhatsApp Web). A WhatsApp no le gusta y **podría banear el número**. Para reducir el riesgo: mensajes puntuales, nunca masivos, y solo a gente que te conoce.

---

## Índice

1. [Chuleta de comandos](#1-chuleta-de-comandos)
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

## 1. Chuleta de comandos

Se escriben **en el grupo "Mensajes programados"**. Las respuestas del bot empiezan siempre por 🤖.
¿No te acuerdas? Escribe **`❓`** o **`ayuda`** y el bot te manda esta lista.

| Escribes | Qué pasa |
|---|---|
| `✏️ dile a mi mamá que la quiero` | Redacta el mensaje y **se lo envía ya**. Te confirma qué envió. |
| `✏️ dile a mamá que no olvide la cita, envíaselo mañana a las 10` | Lo redacta y lo **programa** (hora de Colombia). |
| `📇 mamá 573001234567` | **Guarda** a "mamá" en la agenda del bot. |
| `🗑️ mamá` | **Borra** a "mamá" de la agenda. |
| `📋` | **Lista** los mensajes programados (numerados) y la agenda. |
| `❌ 2` | **Cancela** el programado número 2 de la lista. |
| `❓` o `ayuda` | Muestra los comandos. |
| Cualquier otra cosa | **Charla** con GPT. |

Para que funcione:
- El mensaje tiene que **empezar** por el emoji.
- Mayúsculas y tildes dan igual ("Mamá" = "mama").
- "mi", "el", "la" y "al" se ignoran ("mi mamá" = "mamá").

---

## 2. Cómo se hacen las cosas (paso a paso)

### Mandarle un mensaje a alguien por primera vez
1. Guarda el contacto **una sola vez**: `📇 mamá 573001234567`.
   - El número va con el **código de país** delante (57 para Colombia), sin `+`. Los espacios y guiones dan igual.
   - Para sacarlo: abre el chat de esa persona en tu móvil → su nombre → mira el número.
2. Pide el mensaje: `✏️ dile a mamá que la quiero mucho`.
3. El bot contesta `🤖 ✅ Enviado a mamá: «…»` con el texto **exacto** que envió.

> 💡 Si haces el paso 2 sin haber hecho el 1, el bot te dirá *"No sé quién es «mamá»"*. Guárdala con 📇 y **el mensaje pendiente se envía solo**, sin repetirlo.
> También puedes saltarte la agenda y poner el número directamente: `✏️ dile al 573001234567 que llego tarde`.

### Programar un mensaje
1. Añade cuándo, con tus palabras: `✏️ felicita a Juan por su cumpleaños, mándaselo el sábado a las 8 de la mañana`.
2. El bot contesta `🗓️ Programado para sáb, 5 de dic, 08:00 a. m. → Juan: «…»`. **Revisa que la fecha sea la que querías.**
3. A esa hora (±30 segundos) lo envía y te avisa con `✅ Enviado (programado) a Juan`.

### Ver y cancelar programados
1. `📋` → muestra algo como:
   ```
   🗓️ Programados:
   1. sáb, 5 de dic, 08:00 a. m. → Juan: «¡Feliz cumpleaños…»
   2. lun, 7 de dic, 10:00 a. m. → mamá: «No olvides…»
   ```
2. `❌ 1` → cancela el de Juan. **Ojo:** después de cancelar, los números se recolocan (el que era 2 pasa a ser 1). Mira `📋` otra vez antes de cancelar otro.

### Cambiar o borrar un contacto
- **Cambiar el número:** vuelve a guardarlo con el nombre de siempre, `📇 mamá 573009999999`, y el nuevo sustituye al viejo.
- **Borrarlo:** `🗑️ mamá`. Los mensajes que ya estuvieran programados para ella **se envían igual**; si no quieres que salgan, cancélalos con `❌`.

### Comprobar si un mensaje le llegó a alguien
El bot no te lo dice (todavía). Míralo en tu propio WhatsApp: el mensaje aparece en el chat de esa persona, **con sus chulitos** (✓ enviado, ✓✓ entregado, ✓✓ azul leído), porque sale de **tu** número.

---

## 3. Qué hace el bot por dentro

### 3.1 El recorrido de una orden
```
 1. Escribes "✏️ dile a mamá que la quiero" en el grupo
 2. WhatsApp → Evolution API lo recibe (porque tu número está vinculado allí, como un WhatsApp Web)
 3. Evolution avisa al bot  (POST http://n8n_bot:3000  ← esto es el "webhook")
 4. El bot comprueba que es una orden tuya            → incoming()
 5. Mira el emoji y decide qué comando es             → command()
 6. Le pide a OpenAI que redacte y diga a quién/cuándo → draft()
 7. Busca el número en la agenda                      → resolve()
 8. Envía (o programa) a través de Evolution          → deliver()
 9. Te confirma en el grupo con "🤖 ✅ …"              → reply()
```

### 3.2 Qué mensajes obedece (y cuáles ignora)
Evolution le manda al bot **todo** lo que pasa en tu WhatsApp, y el bot lo filtra. Solo obedece un mensaje si cumple **todo** esto:

| Condición | Por qué |
|---|---|
| Es un mensaje nuevo | Evolution también manda actualizaciones (leído, entregado…), que no son órdenes. |
| Está en el grupo "Mensajes programados" | Ningún otro chat puede darle órdenes. |
| Lo escribiste **tú** | Aunque metas a alguien en el grupo, no podrá controlar el bot. |
| Es texto | Fotos, audios y stickers se ignoran. |
| **No** empieza por 🤖 | Las respuestas del bot salen de tu número; sin esta regla se respondería a sí mismo en bucle. |
| Tiene menos de 2 minutos | Al reconectar, WhatsApp reenvía mensajes viejos; así un ✏️ de hace horas no se vuelve a enviar. |
| No lo procesó ya | Por si Evolution manda el mismo aviso dos veces. |

### 3.3 ✏️ Cómo redacta
OpenAI recibe tu instrucción y la fecha y hora actuales, y devuelve tres datos:
- **para**: a quién, tal como lo dijiste ("mamá").
- **mensaje**: el texto redactado **en primera persona, como si lo escribieras tú**. Es natural, cálido y breve, sin firma y sin decir que es un bot.
- **cuando**: la fecha y hora, solo si pediste enviarlo más tarde.

Si `cuando` es dentro de menos de 1 minuto o no existe, el mensaje se envía ya. Si no, se programa.

**¿Por qué no busca a "mamá" en tus contactos de WhatsApp?** Evolution solo conoce el nombre que **cada persona se puso a sí misma**, no cómo la tienes guardada tú. Adivinar con eso podría mandar el mensaje a la persona equivocada. Por eso existe la agenda 📇: es explícita y segura.

### 3.4 🗓️ Cómo funcionan los programados
- Se guardan en el archivo `/data/state.json` del VPS. Esa carpeta es un volumen que **no se borra al reiniciar ni al redesplegar**.
- Cada **30 segundos** el bot mira si alguno ya debe enviarse.
- Si el bot estaba apagado a la hora prevista, lo envía **en cuanto vuelve a arrancar**.
- Primero lo quita de la lista y después lo envía. Si algo falla justo en ese momento, **prefiere no enviarlo a enviarlo dos veces**, y te avisa con ⚠️.
- Todas las horas están en **hora de Colombia** (`TZ=America/Bogota`).

### 3.5 🩺 El vigilante de conexión
**El problema:** a veces la conexión con WhatsApp se queda "zombi". Evolution dice que está conectada y puede enviar, pero **no le llega ningún mensaje**. Ya nos pasó el 1 de diciembre.

**La solución automática:**
1. El bot apunta la hora de cada mensaje que **te llega de cualquier persona**, en cualquier chat.
2. Cada 5 minutos, **solo de 7:00 a 23:00**, comprueba si llevas **90 minutos sin recibir nada**. Si es así, **reinicia la conexión** en silencio. Casi siempre lo arregla y no te enteras.
3. Si **90 minutos después** sigue sin llegar nada, te escribe en el grupo: *"⚠️ … hay que volver a escanear el QR"*. Solo te avisa una vez.
4. En cuanto vuelve a llegar cualquier mensaje, todo se pone a cero.

**¿Por qué 90 minutos?** Se midieron tus últimos 7 días. De día, pasar más de 60 minutos sin recibir nada ocurre unas 6 veces por semana, y más de 120 minutos unas 2. Con 90 minutos hay pocos reinicios innecesarios, que además son inofensivos. De noche el vigilante no actúa, porque el silencio es normal.

**Lo que no puede hacer:** volver a escanear el QR por ti. Si WhatsApp desvincula el dispositivo, solo puede avisarte (ver [Revincular WhatsApp](#revincular-whatsapp-escanear-el-qr)).

### 3.6 Copia para n8n
Cada instancia de Evolution solo puede avisar a **una dirección**. Antes avisaba a tu n8n; ahora avisa al bot, y el bot **le reenvía a n8n una copia de cada aviso, tal cual**. Así lo que tengas en n8n sigue funcionando.
⚠️ Consecuencia: **si el bot está apagado, n8n tampoco recibe nada** de ese número.

### 3.7 Lo que el bot NO hace
- ❌ No obedece a nadie más ni desde otro chat.
- ❌ No adivina destinatarios: o un número, o la agenda 📇.
- ❌ No recuerda la conversación: cada mensaje de charla se responde por separado.
- ❌ No entiende audios, fotos ni documentos.
- ❌ No envía mensajes repetitivos (por ejemplo, "todos los lunes"): cada programado sale una vez.
- ❌ No te dice si el mensaje fue leído; míralo en tu WhatsApp.

---

## 4. Dónde vive y cómo se conecta todo

```
   Tu móvil (WhatsApp)
          │  (tu número está "vinculado" a Evolution, como un WhatsApp Web)
          ▼
 ┌────────────────────┐   1. aviso (webhook)     ┌────────────────┐   3. "redáctame esto"   ┌──────────────┐
 │   evolution-api    │ ───────────────────────▶ │      bot       │ ──────────────────────▶ │    OpenAI    │
 │ (conexión WhatsApp)│ ◀─────────────────────── │   (bot.mjs)    │ ◀────────────────────── │  (internet)  │
 └────────────────────┘   4. "envía este texto"  └───────┬────────┘                         └──────────────┘
    │ guarda historial en                                 │ 2. copia del aviso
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

Todo el bot está en **un archivo** de unas 250 líneas, **muy comentado**. No usa librerías externas, solo lo que trae Node.js. Está dividido en 7 bloques, en este orden:

| Bloque | Qué contiene | Funciones clave |
|---|---|---|
| 1. Configuración | Lee las variables de entorno y define constantes (`PREFIX`, 90 minutos, 2 minutos) | — |
| 2. Funciones puras | Solo calculan, sin enviar nada. Las comprueba el autotest | `norm` (limpia nombres), `incoming` (¿es una orden?), `command` (¿qué emoji?), `resolve` (¿qué número?), `isDaytime` |
| 3. Memoria en disco | Lee y guarda `/data/state.json` (agenda y programados) | `load`, `save` |
| 4. Exterior | Llamadas a OpenAI y a Evolution | `openai`, `evo`, `sendTo`, `reply`, `when` |
| 5. Comandos | Qué hace cada emoji | `draft` (pide la redacción), `deliver` (envía o programa), `handle` (el "director") |
| 6. Segundo plano | Tareas con reloj | `runDueJobs` (cada 30 s), `watchdog` (cada 5 min) |
| 7. Arranque | Autotest **o** servidor web que recibe los avisos de Evolution | — |

**Para añadir un comando nuevo**, por ejemplo `🔔`:
1. En `command()`, añade una línea: `if (text.startsWith('🔔')) return { cmd: 'loquesea' };`.
2. En `handle()`, añade el bloque `if (c.cmd === 'loquesea') { … }`.
3. Añádelo a `HELP` y a la chuleta de este README.
4. Añade una línea `assert` al autotest.
5. Despliega (sección 7).

---

## 6. Configuración (variables de entorno)

Están en **EasyPanel → proyecto `n8n` → servicio `bot` → Entorno**.
> 🔐 Tienen que ir en el **servicio `bot`**, no en las variables del **proyecto** `n8n`, porque el bot no lee las del proyecto. Este error ya nos pasó con la key de OpenAI.

| Variable | Valor actual | Para qué |
|---|---|---|
| `EVO_URL` | `http://n8n_evolution-api:8080` | Dirección interna de Evolution |
| `EVO_KEY` | *(secreto)* | Clave de Evolution. Es la misma que `AUTHENTICATION_API_KEY` del servicio `evolution-api` |
| `INSTANCE` | `abi` | Tu WhatsApp dentro de Evolution |
| `GROUP_JID` | `120363432107942486@g.us` | ID del grupo "Mensajes programados", el único que acepta órdenes |
| `OPENAI_API_KEY` | *(secreto)* | Tu key de OpenAI |
| `MODEL` | `gpt-4o-mini` | Modelo de OpenAI |
| `FORWARD_URL` | URL del webhook de n8n | Adónde se reenvía la copia. Si la dejas vacía, no se reenvía |
| `TZ` | `America/Bogota` | Zona horaria: "mañana a las 10", el vigilante y las fechas que muestra |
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
- El primero es el **autotest**: tiene que imprimir `ok`.
- El segundo vuelve a pasar el autotest, sube `bot.mjs` a la variable `BOT_B64` y redespliega. **No toca las demás variables** (keys incluidas).
- El token se crea en EasyPanel → *Settings* → *Users* → *Generate API token*.

### Ver qué está haciendo el bot (logs)
EasyPanel → `n8n` → `bot` → *Registros*. Al arrancar verás `bot on :3000`, y ahí aparecen los errores y los reinicios del vigilante.

### Apagar el bot
EasyPanel → `bot` → botón ⏹. ⚠️ Mientras esté apagado, n8n tampoco recibe los mensajes de `abi`. Si lo vas a dejar apagado mucho tiempo, en el panel de Evolution cambia el webhook de `abi` a la URL de n8n.

### Revincular WhatsApp (escanear el QR)
Hace falta si el vigilante te avisa, o si en el panel de Evolution `abi` aparece desconectado.
1. Entra en `https://evolution.axg25.com/manager` (te pide la clave global de Evolution).
2. Abre la instancia `abi` y pulsa **Logout** y después **Connect**. Aparece un QR.
3. En tu móvil ve a WhatsApp → *Ajustes* → *Dispositivos vinculados* → *Vincular dispositivo* y escanea el QR. Caduca en unos 40 segundos; si caduca, vuelve a pulsar Connect.
4. El historial **no se pierde** y el webhook se mantiene. Prueba escribiendo `❓` en el grupo.

---

## 8. Problemas comunes

| Síntoma | Causa probable | Qué hacer |
|---|---|---|
| `🤖 ⚠️ OpenAI 401` | Key de OpenAI vacía o mala | Ponla en el **servicio** `bot` → Guardar → Implementar |
| `🤖 ⚠️ OpenAI 429` | Sin saldo o has llegado al límite de OpenAI | Recarga créditos o sube el límite en OpenAI |
| `🤖 ⚠️ OpenAI 404 … model` | Ese modelo ya no existe | Cambia `MODEL` |
| El bot no contesta nada | Está apagado, el webhook cambió o `abi` está desconectado | 1) *Registros* del bot. 2) En Evolution: `abi` en *open* y webhook `http://n8n_bot:3000` |
| No contesta, y en Evolution no aparecen tus mensajes nuevos aunque `abi` dice *open* | Conexión "zombi" | Evolution → `abi` → **Restart**. Si sigue igual: [revincular con QR](#revincular-whatsapp-escanear-el-qr) |
| "No sé quién es «X»" | X no está en la agenda | `📇 X 57…` |
| Programó a una hora rara | OpenAI entendió mal la fecha | `❌ N` y vuelve a pedirlo con la fecha más clara ("el 5 de diciembre a las 10:00") |
| Se responde a sí mismo en bucle | Alguien quitó el prefijo 🤖 del código | Restaura `PREFIX` en `bot.mjs` |

---

## 9. Costes y seguridad

**Costes**

| Cosa | Coste |
|---|---|
| VPS, EasyPanel, Evolution, bot | 0 extra (ya los tenías) |
| OpenAI `gpt-4o-mini` | Céntimos: miles de mensajes cortos cuestan menos de 1 USD |

Recomendado: pon un **límite de gasto** en tu cuenta de OpenAI.

**Seguridad**
- El bot **no está expuesto a internet**: solo Evolution le habla, desde dentro del VPS.
- Las keys solo están en las variables del servicio `bot`, **nunca en este repo** (`.gitignore` excluye `.env`).
- Si una key se filtra, genera una nueva (en OpenAI o en Evolution), cambia la variable y pulsa **Implementar**.
- El grupo es el "mando a distancia" del bot: **no metas a nadie**. Aunque el bot no obedecería a otra persona, vería tus órdenes y las respuestas.

---

## 10. Glosario

| Palabra | Qué significa aquí |
|---|---|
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
- **2026-12-01**: ✏️ redactar y enviar, 🗓️ programados persistentes, 📇 agenda, 📋 lista, ❌ cancelar, 🩺 vigilante de conexión y filtro de mensajes viejos. Probado: envío inmediato, contacto pendiente y programado que se envía a su hora tras reiniciar el bot.
- **2026-12-01**: 🗑️ borrar contactos y ❓ ayuda.
- **2026-12-01**: Código comentado entero en español; README reescrito con guías paso a paso y glosario.
- **2026-12-01**: El grupo de órdenes pasa a llamarse "Mensajes programados" (mismo grupo, mismo ID; el bot no cambia).
