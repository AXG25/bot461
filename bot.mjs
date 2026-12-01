// WhatsApp bot: Evolution API webhook -> OpenAI -> reply. No dependencies (Node 22).
import http from 'node:http';

const {
  EVO_URL = 'http://n8n_evolution-api:8080',
  EVO_KEY,
  INSTANCE = 'abi',
  GROUP_JID,          // only this chat triggers the bot
  OPENAI_API_KEY,
  MODEL = 'gpt-4o-mini',
  FORWARD_URL,        // keeps the old n8n webhook receiving everything
  PORT = 3000,
} = process.env;

const PREFIX = '🤖 '; // marks bot replies so it never answers itself

export function textToAnswer(body) {
  if (body?.event !== 'messages.upsert') return null;
  const d = body.data ?? {};
  if (d.key?.remoteJid !== GROUP_JID || !d.key?.fromMe) return null;
  const text = d.message?.conversation ?? d.message?.extendedTextMessage?.text;
  if (!text || text.startsWith(PREFIX.trim())) return null;
  return text;
}

async function ask(text) {
  const r = await fetch('https://api.openai.com/v1/chat/completions', {
    method: 'POST',
    headers: { 'content-type': 'application/json', authorization: `Bearer ${OPENAI_API_KEY}` },
    body: JSON.stringify({ model: MODEL, messages: [
      { role: 'system', content: 'Eres un asistente útil en WhatsApp. Responde breve y en español.' },
      { role: 'user', content: text },
    ] }),
  });
  const j = await r.json();
  if (!r.ok) throw new Error(`OpenAI ${r.status}: ${j.error?.message}`);
  return j.choices[0].message.content;
}

async function send(text) {
  const r = await fetch(`${EVO_URL}/message/sendText/${INSTANCE}`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', apikey: EVO_KEY },
    body: JSON.stringify({ number: GROUP_JID, text: PREFIX + text }),
  });
  if (!r.ok) throw new Error(`Evolution ${r.status}: ${await r.text()}`);
}

if (process.argv[2] === 'test') {
  const assert = (await import('node:assert')).default;
  const msg = (jid, fromMe, text) => ({ event: 'messages.upsert', data: { key: { remoteJid: jid, fromMe }, message: { conversation: text } } });
  assert.equal(textToAnswer(msg(GROUP_JID, true, 'hola')), 'hola');
  assert.equal(textToAnswer(msg(GROUP_JID, true, '🤖 respuesta')), null);
  assert.equal(textToAnswer(msg('otro@g.us', true, 'hola')), null);
  assert.equal(textToAnswer(msg(GROUP_JID, false, 'hola')), null);
  assert.equal(textToAnswer({ event: 'send.message' }), null);
  console.log('ok');
} else {
  http.createServer((req, res) => {
    let raw = '';
    req.on('data', (c) => (raw += c));
    req.on('end', async () => {
      res.end('ok');
      if (FORWARD_URL) fetch(FORWARD_URL, { method: 'POST', headers: { 'content-type': 'application/json' }, body: raw }).catch(() => {});
      let body;
      try { body = JSON.parse(raw); } catch { return; }
      const text = textToAnswer(body);
      if (!text) return;
      try { await send(await ask(text)); } catch (e) { console.error(e.message); send(`⚠️ ${e.message}`).catch(() => {}); }
    });
  }).listen(PORT, () => console.log(`bot on :${PORT}`));
}
