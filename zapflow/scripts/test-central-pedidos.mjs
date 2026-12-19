// Teste dos pedidos padrão (autoatendimento em modo sugestão): rode com  ZAPFLOW_DATA_DIR=$(mktemp -d) node scripts/test-central-pedidos.mjs
import assert from 'node:assert/strict';
const { db } = await import('../server/db.mjs');
const { listarPedidos, PEDIDO_PADRAO } = await import('../server/central-bridge.mjs');
const t = (min) => new Date(Date.now() - min * 60000).toISOString();
db.prepare(`INSERT OR REPLACE INTO contacts (id, name, phone, stage, created_at) VALUES ('ct1','Padaria','+55 27 99999-0000','novo',?)`).run(t(100));
try { db.exec('ALTER TABLE contacts ADD COLUMN doc TEXT'); } catch {}
db.prepare(`UPDATE contacts SET doc = '11.444.777/0001-61' WHERE id = 'ct1'`).run();
const msg = db.prepare('INSERT INTO messages (id, contact_id, sender, body, created_at) VALUES (?,?,?,?,?)');
msg.run('m1', 'ct1', 'client', 'bom dia, me manda a 2ª via do boleto?', t(50));
msg.run('m2', 'ct1', 'client', 'obrigado!', t(40));
msg.run('m3', 'ct1', 'ai', 'segue o boleto', t(30));
msg.run('m4', 'ct1', 'client', 'preciso da certidão negativa', t(20));
msg.run('m5', 'ct1', 'client', 'qual a guia do mês?', t(12000)); // mais antiga que 7 dias
for (const s of ['segunda via', 'DAS de novembro', 'informe de rendimentos', 'quais documentos faltam', 'CND']) assert.ok(PEDIDO_PADRAO.test(s), s);
assert.ok(!PEDIDO_PADRAO.test('oi tudo bem'));
let l = listarPedidos();
assert.deepEqual(l.map((p) => p.id), ['m1', 'm4']);
assert.deepEqual([l[0].telefone, l[0].documento, l[0].contato_nome], ['5527999990000', '11444777000161', 'Padaria']);
l = listarPedidos(t(30));
assert.deepEqual(l.map((p) => p.id), ['m4']);
console.log('ok: pedidos padrão');
