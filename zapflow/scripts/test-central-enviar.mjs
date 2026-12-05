// Teste do envio pela Central: rode com  ZAPFLOW_DATA_DIR=$(mktemp -d) node scripts/test-central-enviar.mjs
import assert from 'node:assert/strict';
const { db } = await import('../server/db.mjs');
const { enviarPelaCentral } = await import('../server/central-bridge.mjs');
const now = new Date().toISOString();
db.prepare(`INSERT OR REPLACE INTO contacts (id, name, phone, stage, created_at) VALUES ('ct1','Ana','+55 11 98888-7777','novo',?)`).run(now);
const envios = [];
const ok = async (tel, t) => { envios.push([tel, t]); return { sent: true, provider: 'teste' }; };
let r = await enviarPelaCentral({ tel: '11988887777', texto: 'Olá', chave: 'k1' }, ok);
assert.equal(r.status, 200); assert.equal(r.contato, 'ct1'); assert.equal(envios[0][0], '5511988887777');
r = await enviarPelaCentral({ tel: '11988887777', texto: 'Olá', chave: 'k1' }, ok);
assert.equal(r.status, 409); assert.equal(envios.length, 1);
r = await enviarPelaCentral({ tel: '119', texto: 'Olá' }, ok); assert.equal(r.status, 400);
r = await enviarPelaCentral({ tel: '11988887777', texto: '  ' }, ok); assert.equal(r.status, 400);
r = await enviarPelaCentral({ tel: '11988887777', texto: 'x', chave: 'k2' }, async () => ({ sent: false, reason: 'WhatsApp desconectado' }));
assert.equal(r.status, 502); assert.match(r.error, /desconectado/);
r = await enviarPelaCentral({ tel: '11988887777', texto: 'x', chave: 'k2' }, ok); assert.equal(r.status, 200); // falhou antes: pode repetir
const m = db.prepare(`SELECT agent_name FROM messages WHERE contact_id='ct1'`).all(); assert.equal(m.length, 2); assert.equal(m[0].agent_name, 'Central do Escritório');
console.log('zapflow enviar: ok');
