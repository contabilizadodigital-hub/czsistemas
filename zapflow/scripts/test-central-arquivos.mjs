// Teste dos arquivos recebidos pelo WhatsApp: rode com  ZAPFLOW_DATA_DIR=$(mktemp -d) node scripts/test-central-arquivos.mjs
import assert from 'node:assert/strict';
const { db } = await import('../server/db.mjs');
const { guardarArquivoRecebido, listarArquivosRecebidos, marcarArquivosEntregues, LIMITE_ARQUIVO } = await import('../server/central-bridge.mjs');
const now = new Date().toISOString();
db.prepare(`INSERT OR REPLACE INTO contacts (id, name, phone, stage, created_at) VALUES ('ct9','Padaria','+55 27 99999-0000','novo',?)`).run(now);
try { db.exec('ALTER TABLE contacts ADD COLUMN doc TEXT'); } catch {}
db.prepare(`UPDATE contacts SET doc = '11.444.777/0001-61' WHERE id = 'ct9'`).run();
const pdf = Buffer.from('%PDF-1.4\n%extrato\n');
let r = guardarArquivoRecebido({ phone: '5527999990000', nome: 'extrato nov/26.pdf', mime: 'application/pdf', dados: pdf, legenda: 'extrato de novembro' });
assert.equal(r.ok, true);
assert.equal(guardarArquivoRecebido({ phone: '1', nome: 'x.exe', mime: 'application/x-msdownload', dados: Buffer.from('MZ') }).ok, false);
assert.equal(guardarArquivoRecebido({ phone: '1', nome: 'grande.pdf', mime: 'application/pdf', dados: Buffer.alloc(LIMITE_ARQUIVO + 1) }).motivo, 'maior que 5 MB');
const l = listarArquivosRecebidos();
assert.equal(l.length, 1);
assert.deepEqual([l[0].nome, l[0].contato, l[0].documento, l[0].legenda], ['extrato nov_26.pdf', 'ct9', '11444777000161', 'extrato de novembro']);
assert.equal(Buffer.from(l[0].base64, 'base64').toString(), pdf.toString());
assert.equal(marcarArquivosEntregues([l[0].id, 'nao-existe']), 1);
assert.equal(listarArquivosRecebidos().length, 0);
assert.equal(db.prepare('SELECT dados FROM central_arquivos').get().dados, null); // conteúdo apagado depois de entregue
console.log('ok: arquivos recebidos');
