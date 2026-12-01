// WhatsApp bot: Evolution API webhook -> OpenAI -> reply. No dependencies (Node 22).
import http from 'node:http';
import fs from 'node:fs';

const {
  EVO_URL = 'http://n8n_evolution-api:8080',
  EVO_KEY,
  INSTANCE = 'abi',
  GROUP_JID,          // only this chat accepts commands
  OPENAI_API_KEY,
  MODEL = 'gpt-4o-mini',
  FORWARD_URL,        // keeps the old n8n webhook receiving everything
  DATA_DIR = '/data', // persistent volume: aliases + scheduled messages
  PORT = 3000,
} = process.env;

const PREFIX = '🤖 '; // marks bot replies so it never answers itself
const SILENCE_MS = 90 * 60e3; // watchdog: no inbound messages for this long = suspicious
const MAX_AGE_S = 120;        // ignore replayed/backlog messages older than this

// ---------- pure helpers (covered by the self-test) ----------

export const norm = (s) => s.normalize('NFD').replace(/\p{Diacritic}/gu, '').toLowerCase()
  .replace(/^(a\s+)?(mi|mis|al|a la|la|el)\s+/, '').trim();

export function incoming(body, now = Date.now() / 1000) {
  if (body?.event !== 'messages.upsert') return null;
  const d = body.data ?? {};
  if (d.key?.remoteJid !== GROUP_JID || !d.key?.fromMe) return null;
  if (d.messageTimestamp && now - Number(d.messageTimestamp) > MAX_AGE_S) return null;
  const text = d.message?.conversation ?? d.message?.extendedTextMessage?.text;
  if (!text || text.startsWith(PREFIX.trim())) return null;
  return { id: d.key.id, text: text.trim() };
}

export function command(text) {
  if (text.startsWith('✏')) return { cmd: 'write', arg: text.replace(/^✏\uFE0F?\s*/, '') };
  if (text.startsWith('📇')) {
    const m = text.match(/^📇\s*(.+?)\s+\+?([\d\s-]{8,})$/u);
    return m ? { cmd: 'alias', name: norm(m[1]), number: m[2].replace(/\D/g, '') } : { cmd: 'alias' };
  }
  if (text.startsWith('📋')) return { cmd: 'list' };
  if (text.startsWith('❓') || /^ayuda$/i.test(text)) return { cmd: 'help' };
  if (text.startsWith('🗑')) return { cmd: 'unalias', name: norm(text.replace(/^🗑️?\s*/u, '')) };
  const c = text.match(/^❌\s*(\d+)/u);
  if (c) return { cmd: 'cancel', n: Number(c[1]) };
  return { cmd: 'chat', arg: text };
}

export function resolve(para, aliases) {
  const digits = para.replace(/\D/g, '');
  if (digits.length >= 8 && /^[\d\s+()-]+$/.test(para)) return digits;
  return aliases[norm(para)] ?? null;
}

export function isDaytime(date = new Date()) { const h = date.getHours(); return h >= 7 && h < 23; }

// ---------- state on disk ----------

const FILE = `${DATA_DIR}/state.json`;
let state = { aliases: {}, jobs: [] };
const load = () => { try { state = JSON.parse(fs.readFileSync(FILE, 'utf8')); } catch {} };
const save = () => { fs.writeFileSync(`${FILE}.tmp`, JSON.stringify(state, null, 2)); fs.renameSync(`${FILE}.tmp`, FILE); };

// ---------- I/O ----------

async function openai(messages, json = false) {
  const r = await fetch('https://api.openai.com/v1/chat/completions', {
    method: 'POST',
    headers: { 'content-type': 'application/json', authorization: `Bearer ${OPENAI_API_KEY}` },
    body: JSON.stringify({ model: MODEL, messages, ...(json && { response_format: { type: 'json_object' } }) }),
  });
  const j = await r.json();
  if (!r.ok) throw new Error(`OpenAI ${r.status}: ${j.error?.message}`);
  const out = j.choices[0].message.content;
  return json ? JSON.parse(out) : out;
}

async function evo(path, body) {
  const r = await fetch(`${EVO_URL}${path}`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', apikey: EVO_KEY },
    body: body && JSON.stringify(body),
  });
  if (!r.ok) throw new Error(`Evolution ${r.status}: ${await r.text()}`);
}

const sendTo = (number, text) => evo(`/message/sendText/${INSTANCE}`, { number, text });
const reply = (text) => sendTo(GROUP_JID, PREFIX + text);
const when = (ms) => new Date(ms).toLocaleString('es-CO', { weekday: 'short', day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' });

// ---------- commands ----------

const HELP = `Comandos:
✏️ dile a mamá que la quiero → redacta y envía ya
✏️ … envíaselo mañana a las 10 → lo programa
📇 mamá 573001234567 → guarda contacto
🗑️ mamá → borra contacto
📋 → programados y contactos
❌ 1 → cancela el programado 1
❓ o ayuda → esta lista
Cualquier otra cosa → hablo contigo con GPT`;

let pending = null; // draft waiting for an alias: { para, mensaje, at }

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

async function deliver({ para, mensaje, at }) {
  const number = resolve(para, state.aliases);
  if (!number) {
    pending = { para, mensaje, at };
    return reply(`No sé quién es «${para}». Guárdalo así y lo envío:\n📇 ${norm(para)} 573001234567`);
  }
  if (at && at > Date.now() + 60e3) {
    state.jobs.push({ id: Date.now(), para, number, mensaje, at });
    state.jobs.sort((a, b) => a.at - b.at);
    save();
    return reply(`🗓️ Programado para ${when(at)} → ${para}:\n«${mensaje}»\n\n📋 para ver pendientes · ❌ N para cancelar`);
  }
  await sendTo(number, mensaje);
  return reply(`✅ Enviado a ${para}:\n«${mensaje}»`);
}

async function handle(text) {
  const c = command(text);
  if (c.cmd === 'write') {
    const d = await draft(c.arg);
    const at = d.cuando ? new Date(d.cuando).getTime() : null;
    if (d.cuando && Number.isNaN(at)) return reply(`No entendí la hora «${d.cuando}». Prueba de nuevo.`);
    return deliver({ para: d.para, mensaje: d.mensaje, at });
  }
  if (c.cmd === 'alias') {
    if (!c.name) return reply('Formato: 📇 nombre 573001234567 (con código de país)');
    state.aliases[c.name] = c.number;
    save();
    await reply(`📇 Guardado: ${c.name} → +${c.number}`);
    if (pending && norm(pending.para) === c.name) { const p = pending; pending = null; return deliver(p); }
    return;
  }
  if (c.cmd === 'help') return reply(HELP);
  if (c.cmd === 'unalias') {
    if (!(c.name in state.aliases)) return reply(`No tengo a «${c.name}» en la agenda. Mírala con 📋`);
    delete state.aliases[c.name];
    save();
    return reply(`🗑️ Borrado de la agenda: ${c.name}`);
  }
  if (c.cmd === 'list') {
    const jobs = state.jobs.map((j, i) => `${i + 1}. ${when(j.at)} → ${j.para}: «${j.mensaje.slice(0, 60)}»`);
    const al = Object.entries(state.aliases).map(([k, v]) => `${k} → +${v}`);
    return reply(`🗓️ Programados:\n${jobs.join('\n') || '(ninguno)'}\n\n📇 Contactos:\n${al.join('\n') || '(ninguno)'}`);
  }
  if (c.cmd === 'cancel') {
    const [j] = state.jobs.splice(c.n - 1, 1);
    if (!j) return reply(`No hay programado número ${c.n}. Mira la lista con 📋`);
    save();
    return reply(`❌ Cancelado: ${when(j.at)} → ${j.para}`);
  }
  return reply(await openai([
    { role: 'system', content: 'Eres un asistente útil en WhatsApp. Responde breve y en español.' },
    { role: 'user', content: c.arg },
  ]));
}

// ---------- background loops ----------

async function runDueJobs() {
  for (const j of state.jobs.filter((j) => j.at <= Date.now())) {
    state.jobs = state.jobs.filter((x) => x !== j);
    save(); // remove first: a crash must never cause a double send
    try { await sendTo(j.number, j.mensaje); await reply(`✅ Enviado (programado) a ${j.para}:\n«${j.mensaje}»`); }
    catch (e) { await reply(`⚠️ No pude enviar a ${j.para}: ${e.message}`).catch(() => {}); }
  }
}

let lastInbound = Date.now();
let restartedAt = 0;
let alerted = false;
async function watchdog() {
  const quiet = Date.now() - lastInbound;
  if (quiet < SILENCE_MS || !isDaytime()) return;
  if (!restartedAt) {
    restartedAt = Date.now();
    console.log('watchdog: no inbound messages, restarting instance');
    return evo(`/instance/restart/${INSTANCE}`).catch((e) => console.error(e.message));
  }
  if (!alerted && Date.now() - restartedAt > SILENCE_MS) {
    alerted = true;
    return reply(`⚠️ Llevo ${Math.round(quiet / 60e3)} min sin recibir mensajes y reiniciar no lo arregló. Probablemente hay que volver a escanear el QR de «${INSTANCE}».`).catch(() => {});
  }
}

// ---------- self-test / server ----------

if (process.argv[2] === 'test') {
  const assert = (await import('node:assert')).default;
  const now = 1_800_000_000;
  const msg = (jid, fromMe, text, ts = now) => ({ event: 'messages.upsert', data: { key: { id: 'x', remoteJid: jid, fromMe }, messageTimestamp: ts, message: { conversation: text } } });
  assert.equal(incoming(msg(GROUP_JID, true, 'hola'), now).text, 'hola');
  assert.equal(incoming(msg(GROUP_JID, true, '🤖 respuesta'), now), null);
  assert.equal(incoming(msg('otro@g.us', true, 'hola'), now), null);
  assert.equal(incoming(msg(GROUP_JID, false, 'hola'), now), null);
  assert.equal(incoming(msg(GROUP_JID, true, 'viejo', now - 600), now), null);
  assert.equal(incoming({ event: 'send.message' }), null);
  assert.deepEqual(command('✏️ dile a mi mamá que la quiero'), { cmd: 'write', arg: 'dile a mi mamá que la quiero' });
  assert.deepEqual(command('✏ hola'), { cmd: 'write', arg: 'hola' });
  assert.deepEqual(command('📇 Mamá 57 300 123 4567'), { cmd: 'alias', name: 'mama', number: '573001234567' });
  assert.deepEqual(command('📇 mamá'), { cmd: 'alias' });
  assert.deepEqual(command('❌ 2'), { cmd: 'cancel', n: 2 });
  assert.deepEqual(command('📋'), { cmd: 'list' });
  assert.deepEqual(command('🗑️ Mi Mamá'), { cmd: 'unalias', name: 'mama' });
  assert.deepEqual(command('❓'), { cmd: 'help' });
  assert.deepEqual(command('Ayuda'), { cmd: 'help' });
  assert.equal(command('qué hora es').cmd, 'chat');
  assert.equal(norm('mi Mamá'), 'mama');
  assert.equal(resolve('mi mamá', { mama: '57300' }), '57300');
  assert.equal(resolve('+57 300 123 4567', {}), '573001234567');
  assert.equal(resolve('Juan', {}), null);
  assert.equal(isDaytime(new Date(2026, 0, 1, 3)), false);
  assert.equal(isDaytime(new Date(2026, 0, 1, 10)), true);
  console.log('ok');
} else {
  load();
  const seen = new Set();
  setInterval(() => runDueJobs().catch((e) => console.error(e.message)), 30e3);
  setInterval(() => watchdog().catch((e) => console.error(e.message)), 5 * 60e3);
  http.createServer((req, res) => {
    let raw = '';
    req.on('data', (c) => (raw += c));
    req.on('end', async () => {
      res.end('ok');
      if (FORWARD_URL) fetch(FORWARD_URL, { method: 'POST', headers: { 'content-type': 'application/json' }, body: raw }).catch(() => {});
      let body;
      try { body = JSON.parse(raw); } catch { return; }
      if (body.event === 'messages.upsert' && !body.data?.key?.fromMe) { lastInbound = Date.now(); restartedAt = 0; alerted = false; }
      const m = incoming(body);
      if (!m || seen.has(m.id)) return;
      seen.add(m.id);
      try { await handle(m.text); } catch (e) { console.error(e.message); reply(`⚠️ ${e.message}`).catch(() => {}); }
    });
  }).listen(PORT, () => console.log(`bot on :${PORT}`));
}
