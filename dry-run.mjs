// =============================================================================
//  dry-run.mjs — Probar cómo REDACTA el agente sin enviar NADA por WhatsApp
// =============================================================================
//  Usa exactamente las mismas reglas (SYSTEM) que bot.mjs, llama a OpenAI y
//  muestra el texto que el agente enviaría. No toca Evolution, ni la agenda,
//  ni la memoria de conversación del bot real. Es la forma segura de probar
//  cambios de redacción/tono.
//
//  Uso:
//    OPENAI_API_KEY=sk-... node dry-run.mjs "dile a mamá que la quiero" "dile a Juan que llego tarde"
// =============================================================================
import fs from 'node:fs';

const src = fs.readFileSync(new URL('./bot.mjs', import.meta.url), 'utf8');
const SYSTEM = src.match(/const SYSTEM = `([\s\S]*?)`;/)[1]; // las reglas del agente, tal cual
const MODEL = process.env.MODEL ?? 'gpt-4o-mini';

// Solo le damos la herramienta de enviar, para ver qué "mensaje" pondría.
const tools = [{ type: 'function', function: {
  name: 'enviar_mensaje', description: 'Envía un mensaje de WhatsApp',
  parameters: { type: 'object', properties: { para: { type: 'string' }, mensaje: { type: 'string', description: 'Texto final EXACTO que recibirá la persona' }, cuando: { type: 'string' } }, required: ['para', 'mensaje'] },
} }];

for (const ask of process.argv.slice(2)) {
  const r = await fetch('https://api.openai.com/v1/chat/completions', {
    method: 'POST',
    headers: { 'content-type': 'application/json', authorization: `Bearer ${process.env.OPENAI_API_KEY}` },
    body: JSON.stringify({ model: MODEL, tools, messages: [
      { role: 'system', content: `${SYSTEM}\nAhora es ${new Date().toLocaleString('es-CO', { dateStyle: 'full', timeStyle: 'short' })}.` },
      { role: 'user', content: ask },
    ] }),
  });
  const j = await r.json();
  if (!r.ok) { console.error(`OpenAI ${r.status}: ${j.error?.message}`); process.exit(1); }
  const m = j.choices[0].message;
  const out = m.tool_calls ? JSON.parse(m.tool_calls[0].function.arguments).mensaje : `(respondería en el grupo) ${m.content}`;
  console.log(`«${ask}»\n   → ${out}\n`);
}
