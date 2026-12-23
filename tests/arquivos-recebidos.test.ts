import { test } from "node:test";
import assert from "node:assert/strict";
import { abrirBanco } from "../src/lib/db.ts";
import { arquivosParaConferir, buscarArquivosWhatsApp, confirmarArquivos, descartarArquivos, extratosParaCz, marcarExtratosNoCz, receberArquivo, sugerirTipo } from "../src/lib/arquivos-recebidos.ts";
import { assinar, processarWebhook } from "../src/lib/integracoes.ts";
import type { Sistema } from "../src/lib/financeiro.ts";
import { guiasParaConferir } from "../src/lib/guias.ts";
import { MIGRACOES_REVERSIVEIS, desfazerMigracao, aplicarMigracoes } from "../src/lib/migracoes.ts";
import { pdfDeMarkdown } from "../src/lib/pdf-simples.ts";

const HOJE = "2026-12-19", MES = "2026-12";

function preparar() {
  const db = abrirBanco(":memory:");
  const cli = Number(db.prepare(`INSERT INTO clientes (nome, documento, telefone) VALUES ('Padaria', '11444777000161', '(27) 99999-0000')`).run().lastInsertRowid);
  const ins = (nome: string) => Number(db.prepare(`INSERT INTO documentos_tipos (nome) VALUES (?)`).run(nome).lastInsertRowid);
  const tExtrato = ins("Extrato bancário"), tNotas = ins("Notas fiscais de compra");
  const item = (t: number) => Number(db.prepare(`INSERT INTO documentos_itens (cliente_id, tipo_id, mes, referencia) VALUES (?, ?, ?, '2026-11')`).run(cli, t, MES).lastInsertRowid);
  return { db, cli, iExtrato: item(tExtrato), iNotas: item(tNotas) };
}

test("arquivos recebidos: sugestões de tipo", () => {
  const b = (s: string) => Buffer.from(s);
  assert.equal(sugerirTipo("x.ofx", "application/octet-stream", null, b("OFXHEADER:100")), "extrato");
  assert.equal(sugerirTipo("doc.xml", "text/xml", null, b('<?xml version="1.0"?><nfeProc versao="4.00">')), "nota");
  assert.equal(sugerirTipo("holerite nov.pdf", "application/pdf", null, b("%PDF-")), "folha");
  assert.equal(sugerirTipo("arquivo.pdf", "application/pdf", "segue o DAS", b("%PDF-")), "guia");
  assert.equal(sugerirTipo("IMG_001.jpg", "image/jpeg", null, b("ÿØ")), "outro");
});

test("arquivos recebidos: fila, confirmação em lote, checklist, guia e extrato para o Cz", async () => {
  const { db, cli, iExtrato, iNotas } = preparar();
  const ofx = Buffer.from("OFXHEADER:100\n<OFX></OFX>");
  const r1 = receberArquivo(db, { origem: "zapflow", nome: "extrato-nov.ofx", mime: "application/x-ofx", conteudo: ofx, telefone: "5527999990000" }, MES);
  assert.equal(r1.ok, true);
  assert.equal(receberArquivo(db, { origem: "zapflow", nome: "de novo.ofx", mime: "application/x-ofx", conteudo: ofx }, MES).repetido, true);
  assert.equal(receberArquivo(db, { origem: "portal", nome: "v.exe", mime: "application/x-msdownload", conteudo: Buffer.from("MZ") }, MES).ok, false);
  const das = pdfDeMarkdown("Documento de Arrecadação do Simples Nacional\n\nCNPJ 11.444.777/0001-61");
  const r2 = receberArquivo(db, { origem: "portal", nome: "DAS novembro.pdf", mime: "application/pdf", conteudo: das, documento: "11.444.777/0001-61" }, MES);
  const r3 = receberArquivo(db, { origem: "portal", nome: "foto.jpg", mime: "image/jpeg", conteudo: Buffer.from("ÿØÿ foto") }, MES);
  const fila = arquivosParaConferir(db);
  assert.equal(fila.length, 3);
  const a1 = fila.find((a) => a.id === r1.id)!;
  assert.deepEqual([a1.cliente_id, a1.tipo, a1.item_id], [cli, "extrato", iExtrato]); // cliente pelo telefone, item do checklist sugerido
  const a2 = fila.find((a) => a.id === r2.id)!;
  assert.deepEqual([a2.cliente_id, a2.tipo], [cli, "guia"]);
  // foto sem cliente: não confirma
  const r = await confirmarArquivos(db, [
    { id: r1.id!, cliente_id: cli, tipo: "extrato", item_id: iExtrato },
    { id: r2.id!, cliente_id: cli, tipo: "guia", item_id: null },
    { id: r3.id!, cliente_id: null, tipo: "outro", item_id: iNotas },
  ], "ana", HOJE);
  assert.deepEqual([r.feitos, r.guias], [2, 1]);
  assert.match(r.problemas.join(), /foto.jpg: falta cliente/);
  assert.equal((db.prepare(`SELECT status, recebido_por FROM documentos_itens WHERE id = ?`).get(iExtrato) as { status: string }).status, "recebido");
  assert.equal(guiasParaConferir(db).length, 1);
  // extrato para o Cz
  const ex = extratosParaCz(db);
  assert.equal(ex.length, 1);
  assert.equal(Buffer.from(ex[0].base64, "base64").toString(), ofx.toString());
  assert.equal(marcarExtratosNoCz(db, [ex[0].id]), 1);
  assert.equal(extratosParaCz(db).length, 0);
  assert.equal(descartarArquivos(db, [r3.id!, r1.id!]), 1); // só o que está para conferir
});

test("arquivos recebidos: busca nas conversas do WhatsApp e webhook do Portal", () => {
  const { db, cli } = preparar();
  db.prepare(`UPDATE sistemas SET webhook_secret = 'pt' WHERE slug = 'portal'`).run();
  const ct = Number(db.prepare(`INSERT INTO wa_contatos (chave, telefone, cliente_id, tipo) VALUES ('k', '5527999990000', ?, 'cliente')`).run(cli).lastInsertRowid);
  const m = db.prepare(`INSERT INTO wa_mensagens (contato_id, de, tipo, texto, arquivo_nome, mime, conteudo, situacao, em) VALUES (?, ?, 'arquivo', '', ?, ?, ?, 'recebida', '2026-12-18T10:00:00.000Z')`);
  const e = m.run(ct, "contato", "extrato.pdf", "application/pdf", Buffer.from("%PDF-1.4 extrato")).lastInsertRowid;
  m.run(ct, "contato", "x.exe", "application/x-msdownload", Buffer.from("MZ"));
  m.run(ct, "escritorio", "enviado.pdf", "application/pdf", Buffer.from("%PDF-1.4 nosso")); // o que saiu daqui não é documento recebido
  assert.equal(buscarArquivosWhatsApp(db, MES).novos, 1);
  assert.equal(buscarArquivosWhatsApp(db, MES).novos, 0);
  const [a] = arquivosParaConferir(db);
  assert.deepEqual([a.cliente_id, a.nome, (db.prepare(`SELECT arquivo_id FROM wa_mensagens WHERE id = ?`).get(e) as { arquivo_id: number }).arquivo_id], [cli, "extrato.pdf", a.id]);
  // Portal empurra pelo webhook
  const portal = db.prepare("SELECT * FROM sistemas WHERE slug='portal'").get() as unknown as Sistema;
  const corpo = JSON.stringify({ evento: "arquivo.recebido", dados: { id: "p1", nome: "notas.xml", mime: "text/xml", documento: "11444777000161", base64: Buffer.from("<nfeProc/>").toString("base64") } });
  assert.equal(processarWebhook(db, portal, corpo, assinar("pt", corpo)).status, 200);
  assert.equal(arquivosParaConferir(db).length, 2);
  const log = (db.prepare(`SELECT payload FROM eventos_integracao WHERE tipo = 'arquivo.recebido'`).get() as { payload: string }).payload;
  assert.ok(!log.includes("PG5mZVByb2Mv"));
  // do sistema contábil não
  db.prepare(`UPDATE sistemas SET webhook_secret = 'cz' WHERE slug = 'contabil'`).run();
  const cz = db.prepare("SELECT * FROM sistemas WHERE slug='contabil'").get() as unknown as Sistema;
  assert.equal(processarWebhook(db, cz, corpo, assinar("cz", corpo)).status, 422);
});

test("arquivos recebidos: migração 019 desfaz e refaz", () => {
  const db = abrirBanco(":memory:");
  desfazerMigracao(db, "019-arquivos-recebidos");
  assert.equal(db.prepare(`SELECT name FROM sqlite_master WHERE name = 'arquivos_recebidos'`).get(), undefined);
  aplicarMigracoes(db, MIGRACOES_REVERSIVEIS);
  assert.ok(db.prepare(`SELECT name FROM sqlite_master WHERE name = 'arquivos_recebidos'`).get());
});
