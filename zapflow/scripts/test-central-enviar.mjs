// Teste do envio pela Central: rode com  ZAPFLOW_DATA_DIR=$(mktemp -d) node scripts/test-central-enviar.mjs
import assert from 'node:assert/strict';
const { db } = await import('../server/db.mjs');
const { enviarPelaCentral, enviarArquivoPelaCentral } = await import('../server/central-bridge.mjs');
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
// Baileys responde sentViaWhatsApp (sem "sent"): também é sucesso
r = await enviarPelaCentral({ tel: '11988887777', texto: 'y', chave: 'k3' }, async () => ({ sentViaWhatsApp: true })); assert.equal(r.status, 200);

// Arquivo (só PDF)
const arqs = [];
const okArq = async (tel, buf, o) => { arqs.push([tel, buf, o]); return { sent: true, provider: 'teste' }; };
const pdf = Buffer.from('%PDF-1.4\n%teste\n').toString('base64');
r = await enviarArquivoPelaCentral({ tel: '11988887777', texto: 'Segue o boleto', chave: 'a1', arquivo: { nome: 'boleto 12', tipo: 'application/pdf', base64: pdf } }, okArq);
assert.equal(r.status, 200); assert.equal(arqs[0][2].fileName, 'boleto 12.pdf'); assert.equal(arqs[0][2].caption, 'Segue o boleto');
assert.equal(arqs[0][1].subarray(0, 5).toString(), '%PDF-');
r = await enviarArquivoPelaCentral({ tel: '11988887777', texto: 'x', chave: 'a1', arquivo: { nome: 'b', tipo: 'application/pdf', base64: pdf } }, okArq);
assert.equal(r.status, 409); assert.equal(arqs.length, 1);
r = await enviarArquivoPelaCentral({ tel: '11988887777', arquivo: { nome: 'x', tipo: 'image/png', base64: pdf } }, okArq); assert.equal(r.status, 400);
r = await enviarArquivoPelaCentral({ tel: '11988887777', arquivo: { nome: 'x', tipo: 'application/pdf', base64: Buffer.from('MZ fake').toString('base64') } }, okArq);
assert.equal(r.status, 400); assert.match(r.error, /não é um PDF/);
r = await enviarArquivoPelaCentral({ tel: '11988887777', chave: 'a2', arquivo: { nome: '../../etc', tipo: 'application/pdf', base64: pdf } }, async () => ({ sent: false, reason: 'Envio de arquivo pela Central só funciona com o WhatsApp conectado por QR Code' }));
assert.equal(r.status, 502); assert.match(r.error, /QR Code/);
r = await enviarArquivoPelaCentral({ tel: '11988887777', chave: 'a2', arquivo: { nome: '../../etc', tipo: 'application/pdf', base64: pdf } }, okArq);
assert.equal(r.status, 200); // nome sem barras
assert.ok(!arqs[1][2].fileName.includes('/'));
console.log('zapflow enviar: ok');
