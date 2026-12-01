// =============================================================================
//  wa-bot — Bot personal de WhatsApp
// =============================================================================
//  Cómo funciona, en una frase:
//    Evolution API (que está conectada a tu WhatsApp) le avisa a este programa
//    cada vez que pasa algo (llega o sale un mensaje). Si es una orden tuya en
//    el grupo "Mensajes programados", el bot la ejecuta (con ayuda de OpenAI cuando
//    hace falta) y contesta en el mismo grupo.
//
//  Este archivo es TODO el bot. No usa librerías externas: solo lo que trae
//  Node.js 22 de serie (servidor web, archivos, fetch para llamar a APIs).
//
//  Índice del archivo:
//    1. Configuración (variables de entorno y constantes)
//    2. Funciones "puras" (solo calculan; son las que comprueba el autotest)
//    3. Memoria en disco (agenda de contactos + mensajes programados)
//    4. Hablar con el exterior (OpenAI y Evolution API)
//    5. Los comandos (qué hace cada emoji)
//    6. Tareas en segundo plano (enviar programados + vigilante de conexión)
//    7. Arranque: autotest  ó  servidor web que recibe los avisos de Evolution
// =============================================================================

import http from 'node:http'; // para montar el pequeño servidor web que recibe los avisos
import fs from 'node:fs';     // para leer y guardar el archivo de memoria en disco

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
  FORWARD_URL,                                // webhook de n8n: le reenviamos copia de todo
  DATA_DIR = '/data',                         // carpeta que no se borra al reiniciar (volumen)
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
// 120 segundos se ignoran, para no volver a ejecutar un ✏️ de hace horas.
const MAX_AGE_S = 120;

// -----------------------------------------------------------------------------
// 2. FUNCIONES PURAS
// -----------------------------------------------------------------------------
// "Puras" = reciben datos y devuelven un resultado, sin enviar nada ni tocar
// el disco. Por eso se pueden probar fácilmente (ver autotest al final).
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
// Devuelve { id, text } si hay que hacerle caso, o null si hay que ignorarlo.
// "now" es la hora actual en segundos (se puede pasar otra en el autotest).
export function incoming(body, now = Date.now() / 1000) {
  // Solo mensajes nuevos. Evolution manda otros eventos (actualizaciones, historial...).
  if (body?.event !== 'messages.upsert') return null;
  const d = body.data ?? {};
  // Solo del grupo de órdenes y escritos por ti (fromMe = "lo envió mi número").
  if (d.key?.remoteJid !== GROUP_JID || !d.key?.fromMe) return null;
  // Nada de mensajes viejos reenviados al reconectar.
  if (d.messageTimestamp && now - Number(d.messageTimestamp) > MAX_AGE_S) return null;
  // El texto puede venir en dos sitios según cómo lo escribió WhatsApp
  // (mensaje simple o "extendido", p. ej. si lleva un enlace).
  const text = d.message?.conversation ?? d.message?.extendedTextMessage?.text;
  // Sin texto (foto, audio, sticker...) o respuesta del propio bot → ignorar.
  if (!text || text.startsWith(PREFIX.trim())) return null;
  return { id: d.key.id, text: text.trim() };
}

// command: mira con qué emoji empieza tu mensaje y lo traduce a una orden.
// Devuelve un objeto tipo { cmd: 'write', arg: '...' } que luego usa handle().
export function command(text) {
  // ✏️ → redactar y enviar. Quitamos el lápiz (con o sin el "\uFE0F", un
  // carácter invisible que a veces va pegado a los emojis) y nos quedamos con la instrucción.
  if (text.startsWith('✏')) return { cmd: 'write', arg: text.replace(/^✏\uFE0F?\s*/, '') };
  // 📇 nombre número → guardar contacto. La expresión regular separa:
  //   (.+?)          el nombre (lo más corto posible)
  //   \+?([\d\s-]{8,}) el número: al menos 8 caracteres entre dígitos, espacios y guiones
  // Si el formato no encaja, devolvemos { cmd: 'alias' } sin datos → mensaje de ayuda.
  if (text.startsWith('📇')) {
    const m = text.match(/^📇\s*(.+?)\s+\+?([\d\s-]{8,})$/u);
    return m ? { cmd: 'alias', name: norm(m[1]), number: m[2].replace(/\D/g, '') } : { cmd: 'alias' };
  }
  if (text.startsWith('📋')) return { cmd: 'list' };                                  // 📋 → ver lista
  if (text.startsWith('❓') || /^ayuda$/i.test(text)) return { cmd: 'help' };          // ❓ o "ayuda"
  if (text.startsWith('🗑')) return { cmd: 'unalias', name: norm(text.replace(/^🗑\uFE0F?\s*/u, '')) }; // 🗑️ → borrar contacto
  const c = text.match(/^❌\s*(\d+)/u);                                               // ❌ 2 → cancelar el 2
  if (c) return { cmd: 'cancel', n: Number(c[1]) };
  return { cmd: 'chat', arg: text };                                                  // cualquier otra cosa → charlar con GPT
}

// resolve: convierte "a quién" en un número de teléfono.
//   - Si lo que te dijo OpenAI ya es un número ("+57 300 123 4567"), se usan sus dígitos.
//   - Si no, se busca el nombre limpio en la agenda (📇).
//   - Si no está, devuelve null (y el bot te pedirá que lo guardes; NUNCA adivina).
export function resolve(para, aliases) {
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
//     "aliases": { "mama": "573001234567", ... },          ← agenda (📇)
//     "jobs": [ { id, para, number, mensaje, at }, ... ]   ← programados (🗓️)
//   }
// /data es un "volumen": una carpeta del VPS que NO se borra al reiniciar
// o redesplegar el bot. "at" es la hora de envío en milisegundos.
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

// openai: manda una conversación a OpenAI y devuelve su respuesta.
//   messages: lista de mensajes { role, content }. "system" = instrucciones
//             para la IA; "user" = lo que dices tú.
//   json:     si es true, le obligamos a contestar en formato JSON (datos
//             estructurados) y lo convertimos en un objeto de JavaScript.
// Si OpenAI responde con error (sin saldo, clave mala...), lanzamos un error
// que acaba apareciendo en el grupo como "🤖 ⚠️ OpenAI 401: ...".
async function openai(messages, json = false) {
  const r = await fetch('https://api.openai.com/v1/chat/completions', {
    method: 'POST',
    headers: { 'content-type': 'application/json', authorization: `Bearer ${OPENAI_API_KEY}` },
    body: JSON.stringify({ model: MODEL, messages, ...(json && { response_format: { type: 'json_object' } }) }),
  });
  const j = await r.json();
  if (!r.ok) throw new Error(`OpenAI ${r.status}: ${j.error?.message}`);
  const out = j.choices[0].message.content; // el texto que contestó la IA
  return json ? JSON.parse(out) : out;
}

// evo: llama a la API de Evolution (la que controla tu WhatsApp).
//   path: qué acción, p. ej. "/message/sendText/abi" (enviar texto) o
//         "/instance/restart/abi" (reiniciar la conexión).
//   body: los datos de esa acción (opcional).
async function evo(path, body) {
  const r = await fetch(`${EVO_URL}${path}`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', apikey: EVO_KEY },
    body: body && JSON.stringify(body),
  });
  if (!r.ok) throw new Error(`Evolution ${r.status}: ${await r.text()}`);
}

// Atajos para no repetir código:
// sendTo: envía un texto a un número ("573001234567") o a un grupo ("...@g.us").
const sendTo = (number, text) => evo(`/message/sendText/${INSTANCE}`, { number, text });
// reply: contesta en el grupo de órdenes, siempre con el prefijo 🤖.
const reply = (text) => sendTo(GROUP_JID, PREFIX + text);
// when: convierte una hora en milisegundos en texto legible: "mié, 2 de dic, 10:00 a. m."
const when = (ms) => new Date(ms).toLocaleString('es-CO', { weekday: 'short', day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' });

// -----------------------------------------------------------------------------
// 5. LOS COMANDOS
// -----------------------------------------------------------------------------

// Texto que se muestra con ❓ o "ayuda". Si añades un comando, añádelo aquí también.
const HELP = `Comandos:
✏️ dile a mamá que la quiero → redacta y envía ya
✏️ … envíaselo mañana a las 10 → lo programa
📇 mamá 573001234567 → guarda contacto
🗑️ mamá → borra contacto
📋 → programados y contactos
❌ 1 → cancela el programado 1
❓ o ayuda → esta lista
Cualquier otra cosa → hablo contigo con GPT`;

// Si pides "✏️ dile a Juan..." y Juan no está en la agenda, el mensaje ya
// redactado se queda aquí esperando. Cuando guardas a Juan con 📇, se envía solo.
// Vive en memoria: si el bot se reinicia antes de que guardes el contacto, se pierde.
let pending = null; // { para, mensaje, at }

// draft: le pide a OpenAI que entienda tu instrucción ✏️ y devuelva 3 datos:
//   para    → a quién ("mamá", "Juan" o un número)
//   mensaje → el texto ya redactado como si lo escribieras tú
//   cuando  → "2026-12-02T10:00" si pediste enviarlo más tarde, o null
// Le decimos la fecha y hora actuales para que entienda "mañana", "el viernes", etc.
async function draft(instruction) {
  const now = new Date();
  return openai([
    { role: 'system', content: `Eres el asistente personal del usuario. Te pide que mandes un mensaje de WhatsApp a alguien.
Devuelve SOLO JSON: {"para": string, "mensaje": string, "cuando": string|null}
- "para": a quién, tal como lo nombra el usuario (ej. "mamá", "Juan", o un número).
- "mensaje": el mensaje ya redactado, en primera persona como si lo escribiera el usuario, natural, cálido, breve, en español. Sin comillas, sin firma, sin mencionar que eres un asistente.
- "cuando": si pide enviarlo en un momento futuro, la fecha/hora local en formato "YYYY-MM-DDTHH:mm"; si no, null.
Ahora es ${now.toLocaleString('es-CO', { dateStyle: 'full', timeStyle: 'short', hour12: false })} (hora local del usuario; "cuando" también va en hora local).` },
    { role: 'user', content: instruction },
  ], true);
}

// deliver: con el mensaje ya redactado, decide qué hacer:
//   1) ¿sé quién es? Si no → lo deja pendiente y te pide el contacto.
//   2) ¿es para más tarde (más de 1 minuto)? → lo guarda en programados.
//   3) si no → lo envía ya.
async function deliver({ para, mensaje, at }) {
  const number = resolve(para, state.aliases);
  if (!number) {
    pending = { para, mensaje, at };
    return reply(`No sé quién es «${para}». Guárdalo así y lo envío:\n📇 ${norm(para)} 573001234567`);
  }
  if (at && at > Date.now() + 60e3) {
    state.jobs.push({ id: Date.now(), para, number, mensaje, at });
    state.jobs.sort((a, b) => a.at - b.at); // ordenados por hora: así el "1" de 📋 es el más próximo
    save();
    return reply(`🗓️ Programado para ${when(at)} → ${para}:\n«${mensaje}»\n\n📋 para ver pendientes · ❌ N para cancelar`);
  }
  await sendTo(number, mensaje);
  return reply(`✅ Enviado a ${para}:\n«${mensaje}»`);
}

// handle: el "director". Recibe tu mensaje, averigua qué comando es y lo ejecuta.
async function handle(text) {
  const c = command(text);

  // ✏️ Redactar → OpenAI redacta → convertimos la hora a milisegundos → deliver().
  if (c.cmd === 'write') {
    const d = await draft(c.arg);
    const at = d.cuando ? new Date(d.cuando).getTime() : null; // sin zona = hora local (TZ del contenedor)
    if (d.cuando && Number.isNaN(at)) return reply(`No entendí la hora «${d.cuando}». Prueba de nuevo.`);
    return deliver({ para: d.para, mensaje: d.mensaje, at });
  }

  // 📇 Guardar contacto. Si había un mensaje esperando por ese contacto, se envía ahora.
  if (c.cmd === 'alias') {
    if (!c.name) return reply('Formato: 📇 nombre 573001234567 (con código de país)');
    state.aliases[c.name] = c.number;
    save();
    await reply(`📇 Guardado: ${c.name} → +${c.number}`);
    if (pending && norm(pending.para) === c.name) { const p = pending; pending = null; return deliver(p); }
    return;
  }

  // ❓ Ayuda.
  if (c.cmd === 'help') return reply(HELP);

  // 🗑️ Borrar contacto (no toca los mensajes ya programados para él).
  if (c.cmd === 'unalias') {
    if (!(c.name in state.aliases)) return reply(`No tengo a «${c.name}» en la agenda. Mírala con 📋`);
    delete state.aliases[c.name];
    save();
    return reply(`🗑️ Borrado de la agenda: ${c.name}`);
  }

  // 📋 Lista de programados (numerados desde 1) y de contactos.
  if (c.cmd === 'list') {
    const jobs = state.jobs.map((j, i) => `${i + 1}. ${when(j.at)} → ${j.para}: «${j.mensaje.slice(0, 60)}»`);
    const al = Object.entries(state.aliases).map(([k, v]) => `${k} → +${v}`);
    return reply(`🗓️ Programados:\n${jobs.join('\n') || '(ninguno)'}\n\n📇 Contactos:\n${al.join('\n') || '(ninguno)'}`);
  }

  // ❌ Cancelar el programado número N (el mismo número que muestra 📋).
  if (c.cmd === 'cancel') {
    const [j] = state.jobs.splice(c.n - 1, 1); // splice saca el elemento de la lista
    if (!j) return reply(`No hay programado número ${c.n}. Mira la lista con 📋`);
    save();
    return reply(`❌ Cancelado: ${when(j.at)} → ${j.para}`);
  }

  // 💬 Nada de lo anterior → charla normal con GPT (sin memoria de mensajes anteriores).
  return reply(await openai([
    { role: 'system', content: 'Eres un asistente útil en WhatsApp. Responde breve y en español.' },
    { role: 'user', content: c.arg },
  ]));
}

// -----------------------------------------------------------------------------
// 6. TAREAS EN SEGUNDO PLANO
// -----------------------------------------------------------------------------

// runDueJobs: se ejecuta cada 30 segundos. Envía los programados cuya hora ya llegó.
async function runDueJobs() {
  for (const j of state.jobs.filter((j) => j.at <= Date.now())) {
    // Primero lo quitamos de la lista y guardamos, DESPUÉS enviamos.
    // Si el bot se cae justo en medio, el mensaje no se envía (y lo ves en 📋 que ya no está),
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

// Se ejecuta cada 5 minutos.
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
// 7. ARRANQUE
// -----------------------------------------------------------------------------
// El archivo se puede ejecutar de dos formas:
//   node bot.mjs test  → AUTOTEST: comprueba las funciones puras y termina ("ok").
//   node bot.mjs       → MODO NORMAL: arranca el servidor y se queda escuchando.

if (process.argv[2] === 'test') {
  // ---- AUTOTEST ----
  // assert.equal(a, b) revienta con un error si a y b no son iguales.
  // Si todo coincide, al final imprime "ok". deploy.sh no despliega si esto falla.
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
  // command(): cada emoji se traduce a su orden
  assert.deepEqual(command('✏️ dile a mi mamá que la quiero'), { cmd: 'write', arg: 'dile a mi mamá que la quiero' });
  assert.deepEqual(command('✏ hola'), { cmd: 'write', arg: 'hola' });
  assert.deepEqual(command('📇 Mamá 57 300 123 4567'), { cmd: 'alias', name: 'mama', number: '573001234567' });
  assert.deepEqual(command('📇 mamá'), { cmd: 'alias' });                         // sin número → formato incorrecto
  assert.deepEqual(command('❌ 2'), { cmd: 'cancel', n: 2 });
  assert.deepEqual(command('📋'), { cmd: 'list' });
  assert.deepEqual(command('🗑️ Mi Mamá'), { cmd: 'unalias', name: 'mama' });
  assert.deepEqual(command('❓'), { cmd: 'help' });
  assert.deepEqual(command('Ayuda'), { cmd: 'help' });
  assert.equal(command('qué hora es').cmd, 'chat');
  // norm() y resolve(): nombres y números
  assert.equal(norm('mi Mamá'), 'mama');
  assert.equal(resolve('mi mamá', { mama: '57300' }), '57300');
  assert.equal(resolve('+57 300 123 4567', {}), '573001234567');
  assert.equal(resolve('Juan', {}), null);                                         // desconocido → null, no adivina
  // isDaytime(): 3 de la mañana no, 10 de la mañana sí
  assert.equal(isDaytime(new Date(2026, 0, 1, 3)), false);
  assert.equal(isDaytime(new Date(2026, 0, 1, 10)), true);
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

      // Ejecutarla. Si algo falla, te lo contamos en el grupo con ⚠️.
      try { await handle(m.text); } catch (e) { console.error(e.message); reply(`⚠️ ${e.message}`).catch(() => {}); }
    });
  }).listen(PORT, () => console.log(`bot on :${PORT}`));
}
