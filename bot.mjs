// =============================================================================
//  wa-bot — Bot personal de WhatsApp (agente con herramientas)
// =============================================================================
//  Cómo funciona, en una frase:
//    Evolution API (que está conectada a tu WhatsApp) le avisa a este programa
//    cada vez que pasa algo. Si es un mensaje tuyo en el grupo "Mensajes
//    programados", se lo pasa a un AGENTE de OpenAI que entiende lenguaje
//    natural ("agrega a Jaramillo…", "muéstrame los programados") y que puede
//    usar HERRAMIENTAS (guardar contactos, enviar o programar mensajes…).
//
//  Este archivo es TODO el bot. No usa librerías externas: solo lo que trae
//  Node.js 22 de serie (servidor web, archivos, fetch para llamar a APIs).
//
//  Índice del archivo:
//    1. Configuración (variables de entorno y constantes)
//    2. Funciones "puras" (solo calculan; son las que comprueba el autotest)
//    3. Memoria en disco (agenda de contactos + mensajes programados)
//    4. Hablar con el exterior (OpenAI y Evolution API)
//    5. Las herramientas del agente (qué puede HACER)
//    6. El agente (cómo DECIDE qué hacer)
//    7. Tareas en segundo plano (enviar programados + vigilante de conexión)
//    8. Arranque: autotest  ó  servidor web que recibe los avisos de Evolution
// =============================================================================

import http from 'node:http'; // para montar el pequeño servidor web que recibe los avisos
import fs from 'node:fs';     // para leer y guardar el archivo de memoria en disco
import os from 'node:os';     // solo para la carpeta temporal del autotest

const TEST = process.argv[2] === 'test'; // ¿estamos en modo autotest? (ver sección 8)

// -----------------------------------------------------------------------------
// 1. CONFIGURACIÓN
// -----------------------------------------------------------------------------
// Todo lo configurable viene de "variables de entorno": valores que se ponen en
// EasyPanel (servicio bot → Entorno) y que el programa lee al arrancar.
// Así no hay claves escritas dentro del código. Lo que va después de "=" es el
// valor por defecto si la variable no existe.
const {
  EVO_URL = 'http://n8n_evolution-api:8080', // dirección interna de Evolution dentro del VPS
  EVO_KEY,                                    // clave para que Evolution nos obedezca (secreta)
  INSTANCE = 'abi',                           // nombre de tu WhatsApp dentro de Evolution
  GROUP_JID,                                  // ID del grupo "Mensajes programados": único chat que acepta órdenes
  OPENAI_API_KEY,                             // tu clave de OpenAI (secreta)
  MODEL = 'gpt-4o-mini',                      // modelo de OpenAI que se usa
  TRANSCRIBE_MODEL = 'whisper-1',             // modelo de OpenAI que pasa tus audios a texto
  FORWARD_URL,                                // webhook de n8n: le reenviamos copia de todo
  // carpeta que no se borra al reiniciar (volumen). En el autotest, una temporal para no tocar tus datos.
  DATA_DIR = TEST ? fs.mkdtempSync(`${os.tmpdir()}/wabot-`) : '/data',
  PORT = 3000,                                // puerto donde escucha el bot dentro del VPS
} = process.env;

// Todas las respuestas del bot empiezan por "🤖 ". Como el bot escribe con TU
// número, sus mensajes también le llegan como si fueran tuyos; gracias a este
// prefijo sabe que son suyos y no se responde a sí mismo en bucle.
const PREFIX = '🤖 ';

// Vigilante: si en 90 minutos (90 × 60.000 ms) no te llega ningún mensaje de
// nadie, sospechamos que la conexión con WhatsApp se ha quedado colgada.
const SILENCE_MS = 90 * 60e3;

// Al reconectar, WhatsApp reenvía mensajes antiguos. Los que tengan más de
// 120 segundos se ignoran, para no volver a ejecutar una orden de hace horas.
const MAX_AGE_S = 120;

// Memoria de conversación: el agente recuerda tus últimos 10 intercambios
// (20 mensajes) para entender cosas como "sí, guárdalo" o "su número es…".
// Más memoria = más tokens por mensaje; 10 es suficiente para órdenes cortas.
const HISTORY_MAX = 20;

// -----------------------------------------------------------------------------
// 2. FUNCIONES PURAS
// -----------------------------------------------------------------------------
// "Puras" = reciben datos y devuelven un resultado, sin enviar nada.
// Por eso se pueden probar fácilmente (ver autotest al final).
// "export" solo significa que otros archivos podrían usarlas.

// norm: deja un nombre "limpio" para poder compararlo.
//   "Mi Mamá" → "mama"   ·   "al Señor Pérez" → "senor perez"
//   1) separa las tildes de las letras (NFD) y las borra,
//   2) pasa a minúsculas,
//   3) quita al principio "mi", "mis", "al", "a la", "la", "el" (y un "a" opcional),
//   4) quita espacios sobrantes.
export const norm = (s) => s.normalize('NFD').replace(/\p{Diacritic}/gu, '').toLowerCase()
  .replace(/^(a\s+)?(mi|mis|al|a la|la|el)\s+/, '').trim();

// incoming: recibe el aviso que manda Evolution y decide si es una orden tuya.
// Devuelve null si hay que ignorarlo, o:
//   { id, text }              → si escribiste texto
//   { id, key, audio: true, base64 } → si mandaste un audio (nota de voz).
//      base64 = el audio ya incluido en el aviso, o null si hay que pedírselo a Evolution.
// "now" es la hora actual en segundos (se puede pasar otra en el autotest).
export function incoming(body, now = Date.now() / 1000) {
  // Solo mensajes nuevos. Evolution manda otros eventos (actualizaciones, historial...).
  if (body?.event !== 'messages.upsert') return null;
  const d = body.data ?? {};
  // Solo del grupo de órdenes y escritos por ti (fromMe = "lo envió mi número").
  if (d.key?.remoteJid !== GROUP_JID || !d.key?.fromMe) return null;
  // Nada de mensajes viejos reenviados al reconectar.
  if (d.messageTimestamp && now - Number(d.messageTimestamp) > MAX_AGE_S) return null;
  // ¿Es un audio? Lo marcamos; se transcribe después (ver transcribe(), sección 4).
  if (d.message?.audioMessage) return { id: d.key.id, key: d.key, audio: true, base64: d.message.base64 ?? null };
  // El texto puede venir en dos sitios según cómo lo escribió WhatsApp
  // (mensaje simple o "extendido", p. ej. si lleva un enlace).
  const text = d.message?.conversation ?? d.message?.extendedTextMessage?.text;
  // Sin texto (foto, sticker, documento...) o respuesta del propio bot → ignorar.
  if (!text || text.startsWith(PREFIX.trim())) return null;
  return { id: d.key.id, text: text.trim() };
}

// resolve: convierte "a quién" en un número de teléfono.
//   - Si ya es un número ("+57 300 123 4567"), se usan sus dígitos.
//   - Si no, se busca el nombre limpio en la agenda.
//   - Si no está, devuelve null (el agente te preguntará el número; NUNCA adivina).
export function resolve(para, aliases) {
  if (/@g\.us$/.test(para)) return para;                                    // ya es el ID de un grupo
  const digits = para.replace(/\D/g, '');                                   // solo los dígitos
  if (digits.length >= 8 && /^[\d\s+()-]+$/.test(para)) return digits;      // ¿era un número?
  return aliases[norm(para)] ?? null;                                       // si no, la agenda
}

// isDaytime: ¿es de día (7:00 a 22:59)? El vigilante solo actúa de día,
// porque de noche es normal pasar horas sin recibir mensajes.
export function isDaytime(date = new Date()) { const h = date.getHours(); return h >= 7 && h < 23; }

// -----------------------------------------------------------------------------
// 3. MEMORIA EN DISCO
// -----------------------------------------------------------------------------
// Todo lo que el bot tiene que recordar está en UN archivo: /data/state.json
//   {
//     "aliases": { "mama": "573001234567", ... },          ← agenda de contactos
//     "jobs": [ { id, para, number, mensaje, at }, ... ]   ← mensajes programados
//   }
// /data es un "volumen": una carpeta del VPS que NO se borra al reiniciar
// o redesplegar el bot. "at" es la hora de envío en milisegundos; "id" es un
// número fijo para cada programado (sirve para cancelarlo sin confusiones).
const FILE = `${DATA_DIR}/state.json`;
let state = { aliases: {}, jobs: [] }; // valor inicial si el archivo aún no existe

// load: lee el archivo al arrancar. Si no existe o está roto, sigue con la memoria vacía.
const load = () => { try { state = JSON.parse(fs.readFileSync(FILE, 'utf8')); } catch {} };

// save: guarda la memoria. Primero escribe un archivo temporal y luego lo
// renombra: así, si el VPS se apaga justo a mitad, el archivo bueno no se corrompe.
const save = () => { fs.writeFileSync(`${FILE}.tmp`, JSON.stringify(state, null, 2)); fs.renameSync(`${FILE}.tmp`, FILE); };

// -----------------------------------------------------------------------------
// 4. HABLAR CON EL EXTERIOR
// -----------------------------------------------------------------------------

// openai: manda una conversación a OpenAI y devuelve el mensaje que contesta.
//   messages: lista de mensajes { role, content }. "system" = instrucciones
//             para la IA; "user" = lo que dices tú; "assistant" = lo que
//             contestó; "tool" = el resultado de una herramienta.
//   tools:    la lista de herramientas que la IA puede pedir usar (sección 5).
// El mensaje devuelto trae o bien texto (content) o bien una petición de usar
// herramientas (tool_calls). Si OpenAI da error (sin saldo, clave mala...),
// lanzamos un error que acaba en el grupo como "🤖 ⚠️ OpenAI 401: ...".
async function openai(messages, tools) {
  const r = await fetch('https://api.openai.com/v1/chat/completions', {
    method: 'POST',
    headers: { 'content-type': 'application/json', authorization: `Bearer ${OPENAI_API_KEY}` },
    body: JSON.stringify({ model: MODEL, messages, tools }),
  });
  const j = await r.json();
  if (!r.ok) throw new Error(`OpenAI ${r.status}: ${j.error?.message}`);
  return j.choices[0].message;
}

// evo: llama a la API de Evolution (la que controla tu WhatsApp).
//   path: qué acción, p. ej. "/message/sendText/abi" (enviar texto) o
//         "/instance/restart/abi" (reiniciar la conexión).
//   body: los datos de esa acción (opcional).
// Devuelve la respuesta de Evolution ya convertida en objeto (o null si no trae datos).
async function evo(path, body) {
  const r = await fetch(`${EVO_URL}${path}`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', apikey: EVO_KEY },
    body: body && JSON.stringify(body),
  });
  if (!r.ok) throw new Error(`Evolution ${r.status}: ${await r.text()}`);
  return r.json().catch(() => null);
}

// transcribe: convierte tu nota de voz en texto.
//   1) Si el audio no venía dentro del aviso, se lo pedimos a Evolution
//      (/chat/getBase64FromMediaMessage), que lo descarga de WhatsApp.
//   2) El audio viene en "base64" (texto); lo convertimos a bytes (Buffer).
//   3) Se lo mandamos a OpenAI (/audio/transcriptions) como si subiéramos un
//      archivo "audio.ogg" (el formato de las notas de voz de WhatsApp).
//   4) OpenAI devuelve el texto de lo que dijiste.
async function transcribe({ key, base64 }) {
  const b64 = base64 ?? (await evo(`/chat/getBase64FromMediaMessage/${INSTANCE}`, { message: { key } }))?.base64;
  if (!b64) throw new Error('no pude descargar el audio');
  const form = new FormData();
  form.append('file', new Blob([Buffer.from(b64, 'base64')], { type: 'audio/ogg' }), 'audio.ogg');
  form.append('model', TRANSCRIBE_MODEL);
  form.append('language', 'es'); // ayuda a que entienda mejor el español
  const r = await fetch('https://api.openai.com/v1/audio/transcriptions', {
    method: 'POST',
    headers: { authorization: `Bearer ${OPENAI_API_KEY}` },
    body: form,
  });
  const j = await r.json();
  if (!r.ok) throw new Error(`OpenAI audio ${r.status}: ${j.error?.message}`);
  return j.text.trim();
}

// Atajos para no repetir código:
// sendTo: envía un texto a un número ("573001234567") o a un grupo ("...@g.us").
const sendTo = (number, text) => evo(`/message/sendText/${INSTANCE}`, { number, text });
// reply: contesta en el grupo de órdenes, siempre con el prefijo 🤖.
const reply = (text) => sendTo(GROUP_JID, PREFIX + text);
// when: convierte una hora en milisegundos en texto legible: "mié, 2 de dic, 10:00 a. m."
const when = (ms) => new Date(ms).toLocaleString('es-CO', { weekday: 'short', day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' });

// -----------------------------------------------------------------------------
// 5. LAS HERRAMIENTAS DEL AGENTE
// -----------------------------------------------------------------------------
// Cada herramienta tiene:
//   description → le explica a la IA para qué sirve (la IA la lee para decidir)
//   params      → qué datos necesita; "?" al final = opcional
//   run         → el código que se ejecuta de verdad. Devuelve un texto que
//                 la IA lee para saber qué pasó y contártelo.
// Las herramientas NUNCA lanzan error por un problema "normal" (contacto que no
// existe, hora mal escrita…): devuelven "ERROR: …" para que la IA te lo explique.
//
// Para añadir una herramienta nueva basta con añadir otra entrada aquí.
export const TOOLS = {
  guardar_contacto: {
    description: 'Guarda o actualiza un contacto en la agenda del bot.',
    params: { nombre: 'Nombre o apodo, ej. "mamá", "Jaramillo", "familia"', numero: 'Teléfono con código de país (ej. 573001234567) o ID de grupo (…@g.us)' },
    run: ({ nombre, numero }) => {
      // Un grupo se guarda con su ID ("…@g.us", sale de buscar_grupo); una persona, con su número.
      if (/@g\.us$/.test(numero)) { state.aliases[norm(nombre)] = numero; save(); return `Guardado grupo: ${norm(nombre)} → ${numero}`; }
      const n = String(numero).replace(/\D/g, '');
      if (n.length < 8) return 'ERROR: número inválido; debe llevar código de país, ej. 573001234567';
      state.aliases[norm(nombre)] = n;
      save();
      return `Guardado: ${norm(nombre)} → +${n}`;
    },
  },
  borrar_contacto: {
    description: 'Borra un contacto de la agenda. Los mensajes ya programados para él se mantienen.',
    params: { nombre: 'Nombre del contacto' },
    run: ({ nombre }) => {
      if (!(norm(nombre) in state.aliases)) return `ERROR: «${nombre}» no está en la agenda`;
      delete state.aliases[norm(nombre)];
      save();
      return `Borrado: ${norm(nombre)}`;
    },
  },
  listar_contactos: {
    description: 'Devuelve todos los contactos de la agenda.',
    params: {},
    run: () => Object.entries(state.aliases).map(([k, v]) => `${k} → +${v}`).join('\n') || '(agenda vacía)',
  },
  enviar_mensaje: {
    description: 'Envía un mensaje de WhatsApp a un contacto de la agenda o a un número, ya o programado. Úsala SOLO si el usuario pide claramente enviar algo.',
    params: {
      para: 'Nombre del contacto en la agenda, o número con código de país',
      mensaje: 'Texto final EXACTO que recibirá la persona',
      'cuando?': 'Si es para más tarde: fecha y hora local "YYYY-MM-DDTHH:mm". Omitir para enviar ya.',
      'confirmado?': '"si" SOLO cuando el usuario ya confirmó explícitamente el envío a un GRUPO',
    },
    run: async ({ para, mensaje, cuando, confirmado }) => {
      const number = resolve(para, state.aliases);
      if (!number) return `ERROR: «${para}» no está en la agenda. Pregúntale al usuario su número y guárdalo antes de enviar.`;
      // Grupos: un error lo lee mucha gente, así que exigimos confirmación explícita.
      if (number.endsWith('@g.us') && confirmado !== 'si') return `CONFIRMAR: es un grupo. Muéstrale al usuario el texto «${mensaje}» y pregúntale si lo envía a «${para}». Solo si dice que sí, vuelve a llamar con confirmado="si".`;
      const at = cuando ? new Date(cuando).getTime() : null; // sin zona = hora local (TZ del contenedor)
      if (cuando && Number.isNaN(at)) return `ERROR: no entendí la fecha «${cuando}»`;
      if (at && at > Date.now() + 60e3) {
        const id = Date.now();
        state.jobs.push({ id, para, number, mensaje, at });
        state.jobs.sort((a, b) => a.at - b.at);
        save();
        return `Programado (id ${id}) para ${when(at)} → ${para}: «${mensaje}»`;
      }
      await sendTo(number, mensaje);
      return `Enviado ya a ${para} (+${number}): «${mensaje}»`;
    },
  },
  buscar_grupo: {
    description: 'Busca entre los grupos de WhatsApp del usuario por nombre y devuelve su ID (…@g.us) para guardarlo o enviarle.',
    params: { nombre: 'Parte del nombre del grupo' },
    run: async ({ nombre }) => {
      const r = await fetch(`${EVO_URL}/group/fetchAllGroups/${INSTANCE}?getParticipants=false`, { headers: { apikey: EVO_KEY } });
      if (!r.ok) return `ERROR: Evolution ${r.status}`;
      const hits = (await r.json()).filter((g) => norm(g.subject ?? '').includes(norm(nombre)));
      return hits.map((g) => `${g.subject} → ${g.id}`).join('\n') || `No encontré grupos con «${nombre}»`;
    },
  },
  listar_programados: {
    description: 'Devuelve los mensajes programados pendientes, con su id.',
    params: {},
    run: () => state.jobs.map((j) => `id ${j.id} · ${when(j.at)} → ${j.para}: «${j.mensaje}»`).join('\n') || '(no hay programados)',
  },
  cancelar_programado: {
    description: 'Cancela un mensaje programado por su id (míralo antes con listar_programados).',
    params: { id: 'El id del programado' },
    run: ({ id }) => {
      const j = state.jobs.find((x) => String(x.id) === String(id));
      if (!j) return `ERROR: no hay programado con id ${id}`;
      state.jobs = state.jobs.filter((x) => x !== j);
      save();
      return `Cancelado: ${when(j.at)} → ${j.para}: «${j.mensaje}»`;
    },
  },
};

// toolSchema: traduce TOOLS al formato que pide la API de OpenAI
// (JSON Schema). Todos los parámetros son texto; los que acaban en "?" son opcionales.
export const toolSchema = () => Object.entries(TOOLS).map(([name, t]) => ({
  type: 'function',
  function: {
    name,
    description: t.description,
    parameters: {
      type: 'object',
      properties: Object.fromEntries(Object.entries(t.params).map(([k, d]) => [k.replace('?', ''), { type: 'string', description: d }])),
      required: Object.keys(t.params).filter((k) => !k.endsWith('?')),
    },
  },
}));

// -----------------------------------------------------------------------------
// 6. EL AGENTE
// -----------------------------------------------------------------------------

// Las instrucciones fijas del agente. Se le añade la fecha/hora actual en cada
// mensaje para que entienda "mañana", "el viernes a las 8", etc.
const SYSTEM = `Eres el asistente personal de WhatsApp del usuario. Hablas con él en un grupo privado. Responde breve, en español y en tono cercano.
Puedes gestionar su agenda de contactos y enviar o programar mensajes de WhatsApp en su nombre usando las herramientas.
Reglas:
- Usa enviar_mensaje SOLO si el usuario pide claramente enviar o programar un mensaje.
- Si el usuario da el texto literal ("envíale este mensaje: …"), envíalo tal cual. Si pide algo como "dile que la quiero", redáctalo tú: en primera persona, como si lo escribiera él; lo más natural, cálido y amable posible, como le escribiría por WhatsApp una persona cercana: de 1 a 3 frases, con algún detalle afectuoso que suene humano (un saludo, un buen deseo), sin exagerar ni sonar a tarjeta. Respeta lo que quiere decir: NO inventes hechos que él no dijo (ni "estuvo delicioso", ni planes, ni detalles) y conserva sus palabras clave (si dice "te quiero", no lo cambies por "te aprecio"). SIN emojis, sin firma y sin decir que eres un asistente. Ejemplo: "dile a mi mamá que la quiero" → "Hola, ma. Solo pasaba a decirte que te quiero mucho. Que tengas un día bonito."
- No pidas confirmación antes de enviar: envía directamente (el usuario lo quiere así) y luego confirma qué enviaste.
- Si el contacto no está en la agenda, pregunta su número. Cuando te lo dé, guárdalo y entonces envía.
- Nunca inventes números de teléfono.
- Grupos: para escribir a un grupo, búscalo con buscar_grupo (si hay varios, pregunta cuál) y guárdalo en la agenda con su ID. Antes de enviar a un grupo SIEMPRE muestra el texto y pide confirmación; solo tras un "sí" usa confirmado="si".
- NUNCA digas que enviaste o programaste algo si en ese momento no llamaste a enviar_mensaje. Si el usuario responde "sí" a un texto que le mostraste, llama a enviar_mensaje con ese texto.
- Tras enviar o programar, confirma a quién, cuándo y el texto exacto entre «».
- Para cancelar, mira primero los programados y cancela por id. No le muestres los id al usuario.
- Si pregunta qué puedes hacer, explícaselo con ejemplos.
- Si no es una orden, simplemente conversa.
- Formato de WhatsApp: *negrita* con UN asterisco, _cursiva_ con guion bajo, listas con "-". Nunca Markdown (nada de **, # ni tablas).`;

// Memoria corta de la conversación del grupo (solo en RAM: se borra al reiniciar).
// Guarda solo tus mensajes y las respuestas finales del bot, no los pasos internos.
let history = [];

// agent: el cerebro. Recibe tu mensaje y repite hasta 5 veces:
//   1) le manda a OpenAI: instrucciones + historial + herramientas disponibles,
//   2) si OpenAI pide usar herramientas → las ejecutamos y le devolvemos el resultado,
//   3) si OpenAI contesta con texto → esa es la respuesta final: la enviamos al grupo.
// El límite de 5 vueltas evita que se quede en bucle gastando tokens.
// "heard" = la orden vino de un audio: la respuesta empieza mostrando lo que
// entendió (🎤 «…»), para que puedas comprobar que lo oyó bien.
// claimsSent: ¿el texto dice que ya se envió/programó algo? Sirve para pillar al modelo
// cuando "dice" que envió pero no llamó a la herramienta (pasó el 2026-12-01 con Salomé).
const claimsSent = (t) => /(he enviado|ya (se |lo |le |la )?envi|envi[ée] (el|tu|un)|enviado a|mensaje enviado|he programado|qued[óo] programado)/i.test(t ?? '');

async function agent(text, heard = false) {
  const said = heard ? `🎤 «${text}»\n\n` : '';
  history.push({ role: 'user', content: text });
  const now = new Date().toLocaleString('es-CO', { dateStyle: 'full', timeStyle: 'short', hour12: false });
  const messages = [
    { role: 'system', content: `${SYSTEM}\nAhora es ${now} (hora local del usuario; usa esta hora local para "cuando").` },
    ...history,
  ];
  let sent = false, nudged = false;                    // ¿se envió algo de verdad en este turno?
  for (let i = 0; i < 5; i++) {
    const msg = await openai(messages, toolSchema());
    messages.push(msg);
    // Salvaguarda: dice "enviado" sin haber enviado nada → se lo hacemos corregir una vez.
    if (!msg.tool_calls?.length && !sent && !nudged && claimsSent(msg.content)) {
      nudged = true;
      messages.push({ role: 'system', content: 'En este turno NO llamaste a enviar_mensaje, así que NO se envió nada. Si el usuario quiere enviarlo, llama ahora a enviar_mensaje. Si no, no digas que lo enviaste.' });
      continue;
    }
    if (!msg.tool_calls?.length) {                     // respuesta final en texto
      history.push({ role: 'assistant', content: msg.content });
      history = history.slice(-HISTORY_MAX);           // recortar la memoria
      return reply(said + msg.content);
    }
    for (const call of msg.tool_calls) {               // ejecutar cada herramienta pedida
      const tool = TOOLS[call.function.name];
      let result;
      try { result = tool ? await tool.run(JSON.parse(call.function.arguments || '{}')) : 'ERROR: herramienta desconocida'; }
      catch (e) { result = `ERROR: ${e.message}`; }   // p. ej. Evolution caída al enviar
      if (call.function.name === 'enviar_mensaje' && !/^(ERROR|CONFIRMAR)/.test(String(result))) sent = true;
      console.log(`tool ${call.function.name} → ${String(result).slice(0, 120)}`);
      messages.push({ role: 'tool', tool_call_id: call.id, content: String(result) });
    }
  }
  return reply(`${said}⚠️ Me lié con esa petición. ¿Me la repites de otra forma?`);
}

// -----------------------------------------------------------------------------
// 7. TAREAS EN SEGUNDO PLANO
// -----------------------------------------------------------------------------

// runDueJobs: se ejecuta cada 30 segundos. Envía los programados cuya hora ya llegó.
// No usa OpenAI: el texto ya quedó redactado al programarlo.
async function runDueJobs() {
  for (const j of state.jobs.filter((j) => j.at <= Date.now())) {
    // Primero lo quitamos de la lista y guardamos, DESPUÉS enviamos.
    // Si el bot se cae justo en medio, el mensaje no se envía,
    // pero nunca se envía dos veces a tu contacto.
    state.jobs = state.jobs.filter((x) => x !== j);
    save();
    try { await sendTo(j.number, j.mensaje); await reply(`✅ Enviado (programado) a ${j.para}:\n«${j.mensaje}»`); }
    catch (e) { await reply(`⚠️ No pude enviar a ${j.para}: ${e.message}`).catch(() => {}); }
  }
}

// Vigilante de conexión ("watchdog").
// Problema que resuelve: a veces la conexión con WhatsApp se queda "zombi":
// Evolution dice que está conectada, pero no le llega ningún mensaje.
//   lastInbound → hora del último mensaje que te llegó de cualquier persona
//   restartedAt → hora en que el vigilante reinició la conexión (0 = no lo ha hecho)
//   alerted     → si ya te avisó en el grupo (para no avisarte cada 5 minutos)
let lastInbound = Date.now();
let restartedAt = 0;
let alerted = false;

// Se ejecuta cada 5 minutos. No usa OpenAI.
async function watchdog() {
  const quiet = Date.now() - lastInbound;               // cuánto tiempo llevas sin recibir nada
  if (quiet < SILENCE_MS || !isDaytime()) return;       // menos de 90 min, o es de noche → todo normal
  // Paso 1: primera vez que salta → reiniciar la conexión en silencio.
  if (!restartedAt) {
    restartedAt = Date.now();
    console.log('watchdog: no inbound messages, restarting instance');
    return evo(`/instance/restart/${INSTANCE}`).catch((e) => console.error(e.message));
  }
  // Paso 2: si 90 min después del reinicio sigue sin llegar nada → avisarte (una sola vez).
  if (!alerted && Date.now() - restartedAt > SILENCE_MS) {
    alerted = true;
    return reply(`⚠️ Llevo ${Math.round(quiet / 60e3)} min sin recibir mensajes y reiniciar no lo arregló. Probablemente hay que volver a escanear el QR de «${INSTANCE}».`).catch(() => {});
  }
  // (Cuando vuelve a llegar un mensaje, el servidor de abajo pone todo a cero.)
}

// -----------------------------------------------------------------------------
// 8. ARRANQUE
// -----------------------------------------------------------------------------
// El archivo se puede ejecutar de dos formas:
//   node bot.mjs test  → AUTOTEST: comprueba las piezas y termina ("ok").
//   node bot.mjs       → MODO NORMAL: arranca el servidor y se queda escuchando.

if (TEST) {
  // ---- AUTOTEST ----
  // assert.equal(a, b) revienta con un error si a y b no son iguales.
  // Si todo coincide, al final imprime "ok". deploy.sh no despliega si esto falla.
  // Usa una carpeta temporal en vez de /data (ver DATA_DIR), así no toca tus datos reales.
  const assert = (await import('node:assert')).default;
  const now = 1_800_000_000; // una hora fija inventada, para que la prueba sea siempre igual
  // msg(): fabrica un aviso de Evolution de mentira, para probar incoming().
  const msg = (jid, fromMe, text, ts = now) => ({ event: 'messages.upsert', data: { key: { id: 'x', remoteJid: jid, fromMe }, messageTimestamp: ts, message: { conversation: text } } });
  // incoming(): qué mensajes se aceptan y cuáles se ignoran
  assert.equal(incoming(msg(GROUP_JID, true, 'hola'), now).text, 'hola');         // tuyo en el grupo → sí
  assert.equal(incoming(msg(GROUP_JID, true, '🤖 respuesta'), now), null);        // del propio bot → no
  assert.equal(incoming(msg('otro@g.us', true, 'hola'), now), null);             // otro grupo → no
  assert.equal(incoming(msg(GROUP_JID, false, 'hola'), now), null);              // de otra persona → no
  assert.equal(incoming(msg(GROUP_JID, true, 'viejo', now - 600), now), null);   // de hace 10 min → no
  assert.equal(incoming({ event: 'send.message' }), null);                        // otro tipo de evento → no
  // audios: se aceptan (y se marcan como audio), con o sin el base64 incluido
  const voz = (b64) => ({ event: 'messages.upsert', data: { key: { id: 'a', remoteJid: GROUP_JID, fromMe: true }, messageTimestamp: now, message: { audioMessage: {}, ...(b64 && { base64: b64 }) } } });
  assert.deepEqual(incoming(voz('QUJD'), now), { id: 'a', key: { id: 'a', remoteJid: GROUP_JID, fromMe: true }, audio: true, base64: 'QUJD' });
  assert.equal(incoming(voz(), now).base64, null);
  // norm() y resolve(): nombres y números
  assert.equal(norm('mi Mamá'), 'mama');
  assert.equal(resolve('mi mamá', { mama: '57300' }), '57300');
  assert.equal(resolve('+57 300 123 4567', {}), '573001234567');
  assert.equal(resolve('Juan', {}), null);                                         // desconocido → null, no adivina
  // isDaytime(): 3 de la mañana no, 10 de la mañana sí
  assert.equal(isDaytime(new Date(2026, 0, 1, 3)), false);
  assert.equal(isDaytime(new Date(2026, 0, 1, 10)), true);
  // Herramientas (sin enviar nada de verdad: solo programamos a futuro)
  assert.match(TOOLS.guardar_contacto.run({ nombre: 'Jaramillo', numero: '+57 300 111 2222' }), /jaramillo → \+573001112222/);
  assert.match(TOOLS.guardar_contacto.run({ nombre: 'x', numero: '123' }), /^ERROR/);
  assert.match(TOOLS.listar_contactos.run(), /jaramillo/);
  assert.match(await TOOLS.enviar_mensaje.run({ para: 'Pérez', mensaje: 'hola' }), /^ERROR.*agenda/);   // no adivina
  assert.match(await TOOLS.enviar_mensaje.run({ para: 'jaramillo', mensaje: 'hola', cuando: 'mañana' }), /^ERROR.*fecha/);
  const prog = await TOOLS.enviar_mensaje.run({ para: 'Jaramillo', mensaje: 'Buenos días', cuando: '2099-01-01T08:00' });
  const id = prog.match(/id (\d+)/)[1];
  assert.match(TOOLS.listar_programados.run(), new RegExp(`id ${id}.*Buenos días`));
  assert.match(TOOLS.cancelar_programado.run({ id }), /^Cancelado/);
  assert.match(TOOLS.cancelar_programado.run({ id }), /^ERROR/);                                         // ya no existe
  assert.match(TOOLS.borrar_contacto.run({ nombre: 'jaramillo' }), /^Borrado/);
  // Grupos: se guardan por ID y no se envían sin confirmación
  assert.match(TOOLS.guardar_contacto.run({ nombre: 'Familia', numero: '123@g.us' }), /grupo: familia → 123@g\.us/);
  assert.equal(resolve('la familia', state.aliases), '123@g.us');
  assert.match(await TOOLS.enviar_mensaje.run({ para: 'familia', mensaje: 'hola' }), /^CONFIRMAR/);
  const progGrupo = await TOOLS.enviar_mensaje.run({ para: 'familia', mensaje: 'hola', cuando: '2099-01-01T08:00', confirmado: 'si' });
  assert.match(progGrupo, /^Programado/);
  // Salvaguarda "dice que envió pero no envió"
  assert.ok(claimsSent('He enviado el mensaje a Salomé Calle: «Hola»'));
  assert.ok(claimsSent('Listo, ya le envié tu mensaje'));
  assert.ok(!claimsSent('Aquí tienes el mensaje para Salomé. ¿Lo envío?'));
  assert.ok(!claimsSent('Tienes 2 mensajes programados'));
  // El esquema que se manda a OpenAI: 6 herramientas, "cuando" opcional
  const schema = toolSchema();
  assert.equal(schema.length, 7);
  assert.deepEqual(schema.find((t) => t.function.name === 'enviar_mensaje').function.parameters.required, ['para', 'mensaje']);
  console.log('ok');
} else {
  // ---- MODO NORMAL ----
  load(); // recuperar agenda y programados del disco

  // IDs de mensajes ya procesados, para no ejecutar dos veces la misma orden
  // si Evolution manda el mismo aviso repetido.
  const seen = new Set();

  // Relojes: cada 30 s mirar programados; cada 5 min pasar el vigilante.
  setInterval(() => runDueJobs().catch((e) => console.error(e.message)), 30e3);
  setInterval(() => watchdog().catch((e) => console.error(e.message)), 5 * 60e3);

  // Servidor web: Evolution le manda aquí (http://n8n_bot:3000) un aviso por
  // cada cosa que pasa en tu WhatsApp. A esto se le llama "webhook".
  http.createServer((req, res) => {
    let raw = '';
    req.on('data', (c) => (raw += c));      // el aviso llega en trozos; los juntamos
    req.on('end', async () => {
      res.end('ok');                        // contestamos enseguida a Evolution: "recibido"

      // Copia del aviso para n8n (para que lo que tengas allí siga funcionando).
      if (FORWARD_URL) fetch(FORWARD_URL, { method: 'POST', headers: { 'content-type': 'application/json' }, body: raw }).catch(() => {});

      // El aviso viene en formato JSON (texto) → lo convertimos en objeto.
      let body;
      try { body = JSON.parse(raw); } catch { return; }

      // ¿Te llegó un mensaje de otra persona (en cualquier chat)? → la conexión
      // funciona: reseteamos el vigilante.
      if (body.event === 'messages.upsert' && !body.data?.key?.fromMe) { lastInbound = Date.now(); restartedAt = 0; alerted = false; }

      // ¿Es una orden tuya en el grupo, y no la hemos procesado ya?
      const m = incoming(body);
      if (!m || seen.has(m.id)) return;
      seen.add(m.id);

      // Pasársela al agente (si es audio, primero se transcribe a texto).
      // Si algo falla, te lo contamos en el grupo con ⚠️.
      try {
        if (!m.audio) return await agent(m.text);
        const text = await transcribe(m);
        if (!text) return await reply('🎤 No entendí nada en el audio. ¿Lo repites?');
        await agent(text, true);
      } catch (e) { console.error(e.message); reply(`⚠️ ${e.message}`).catch(() => {}); }
    });
  }).listen(PORT, () => console.log(`bot on :${PORT}`));
}
