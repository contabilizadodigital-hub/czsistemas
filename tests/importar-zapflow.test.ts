/** Importação única do ZapFlow (dados\zapflow\crm.sqlite) para o WhatsApp da Central. Tudo com dados fictícios. */
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";
import { abrirBanco, type DB } from "../src/lib/db.ts";
import { arquivosParaConferir } from "../src/lib/arquivos-recebidos.ts";
import { buscarPedidos } from "../src/lib/autoatendimento.ts";
import { fazerBackup, gravarConfigBackup, listarBackups, desempacotar } from "../src/lib/backup.ts";
import { buscarFechados } from "../src/lib/fechados.ts";
import { aplicarLids, conversas, esperandoResposta, mensagens, registrarHistorico, registrarMensagem, type NovaMensagem } from "../src/lib/whatsapp/contatos.ts";
import { copiarAntesDeImportar, importarZapflow, resumoDaImportacao } from "../src/lib/whatsapp/importar-zapflow.ts";
import { lerLids } from "../src/lib/whatsapp/mensagens.ts";

/** Mesmas tabelas do crm.sqlite da 0.4.0. */
function crm(base: string) {
  fs.mkdirSync(path.join(base, "zapflow", "auth"), { recursive: true });
  fs.writeFileSync(path.join(base, "zapflow", "auth", "creds.json"), "{}");
  const z = new DatabaseSync(path.join(base, "zapflow", "crm.sqlite"));
  z.exec(`PRAGMA journal_mode = WAL;
    CREATE TABLE contacts (id TEXT PRIMARY KEY, name TEXT NOT NULL, phone TEXT NOT NULL UNIQUE, stage TEXT NOT NULL DEFAULT 'novo', niche TEXT NOT NULL DEFAULT 'geral', deal_value REAL NOT NULL DEFAULT 0,
      dossier_json TEXT NOT NULL DEFAULT '{}', recommended_product_id TEXT, last_message_at TEXT, created_at TEXT NOT NULL, email TEXT NOT NULL DEFAULT '', doc TEXT NOT NULL DEFAULT '', city TEXT NOT NULL DEFAULT '',
      notes TEXT NOT NULL DEFAULT '', origin_source TEXT NOT NULL DEFAULT '', origin_medium TEXT NOT NULL DEFAULT '', origin_campaign TEXT NOT NULL DEFAULT '', origin_content TEXT NOT NULL DEFAULT '',
      origin_term TEXT NOT NULL DEFAULT '', origin_gclid TEXT NOT NULL DEFAULT '', origin_ref TEXT NOT NULL DEFAULT '', origin_at TEXT NOT NULL DEFAULT '');
    CREATE TABLE messages (id TEXT PRIMARY KEY, contact_id TEXT NOT NULL, sender TEXT NOT NULL, agent_name TEXT, body TEXT NOT NULL, meta_json TEXT NOT NULL DEFAULT '{}', created_at TEXT NOT NULL);
    CREATE TABLE kanban_history (id TEXT PRIMARY KEY, entity_id TEXT, to_stage TEXT, created_at TEXT);
    CREATE TABLE central_arquivos (id TEXT PRIMARY KEY, phone TEXT, nome TEXT, mime TEXT, dados BLOB, legenda TEXT, recebido_em TEXT, entregue_em TEXT);`);
  const ct = z.prepare(`INSERT INTO contacts (id, name, phone, stage, deal_value, doc, email, notes, origin_source, origin_campaign, created_at, last_message_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`);
  const c = (id: string, nome: string, tel: string, etapa: string, x: { valor?: number; doc?: string; email?: string; notas?: string; fonte?: string; campanha?: string } = {}) =>
    ct.run(id, nome, tel, etapa, x.valor ?? 0, x.doc ?? "", x.email ?? "", x.notas ?? "", x.fonte ?? "", x.campanha ?? "", "2026-10-01T12:00:00.000Z", "2026-12-01T12:00:00.000Z");
  c("c1", "Padaria (pelo CNPJ)", "5511900000001", "fechado", { doc: "12.345.678/0001-95" });
  c("c2", "Oficina (pelo telefone)", "5527999110101", "proposta");
  c("c3", "Lead novo", "5527999220202", "novo", { fonte: "google", campanha: "contador-vix" });
  c("c4", "Em análise", "5527999330303", "qualificacao", { valor: 450.5, email: "a@exemplo.test", notas: "quer abrir empresa" });
  c("c5", "Reunião", "5527999440404", "reuniao");
  c("c6", "Fechou ontem", "5527999550505", "fechado", { valor: 300 });
  c("c7", "Etapa inventada", "5527999660606", "vip");
  c("c8", "Número oculto", "123456789012345", "novo");
  c("c9", "Grupo da família", "120363041234567890@g.us", "novo");
  z.prepare(`INSERT INTO kanban_history VALUES ('h1', 'c6', 'fechado', '2026-12-05T15:00:00.000Z')`).run();
  const m = z.prepare(`INSERT INTO messages VALUES (?, ?, ?, ?, ?, ?, ?)`);
  m.run("m1", "c2", "client", null, "me manda o boleto", JSON.stringify({ waId: "WA-1" }), "2026-11-20T10:00:00.000Z");
  m.run("m2", "c2", "human", "Ana", "📎 boleto-12.pdf\nSegue o boleto", "{}", "2026-11-20T10:05:00.000Z");
  m.run("m3", "c2", "ai", null, "Olá! Como posso ajudar?", "{}", "2026-11-20 10:06:00");
  m.run("m4", "c2", "client", null, "obrigado", JSON.stringify({ waId: "WA-4" }), "2026-11-20T10:07:00.000Z");
  m.run("m5", "c2", "system", null, "Contato movido para Proposta", "{}", "2026-11-20T10:08:00.000Z");
  m.run("m6", "c9", "client", null, "bom dia família", "{}", "2026-11-20T10:08:00.000Z");
  m.run("m7", "sumiu", "client", null, "oi", "{}", "2026-11-20T10:08:00.000Z");
  m.run("m8", "c8", "client", null, "sou eu", JSON.stringify({ waId: "WA-8" }), "2026-11-20T10:08:00.000Z");
  const a = z.prepare(`INSERT INTO central_arquivos VALUES (?, ?, ?, ?, ?, NULL, '2026-12-01T10:00:00.000Z', ?)`);
  a.run("a1", "5527999110101", "extrato.pdf", "application/pdf", Buffer.from("%PDF-1.4 extrato"), null);
  a.run("a2", "5527999110101", "ja-entregue.pdf", "application/pdf", null, "2026-12-01T11:00:00.000Z");
  return z;
}

function preparar() {
  const base = fs.mkdtempSync(path.join(os.tmpdir(), "imp-")), arq = path.join(base, "central.db");
  const db = abrirBanco(arq);
  const cli = (nome: string, doc: string | null, tel: string | null) => Number(db.prepare(`INSERT INTO clientes (nome, documento, telefone) VALUES (?, ?, ?)`).run(nome, doc, tel).lastInsertRowid);
  return { base, arq, db, padaria: cli("Padaria Ltda", "12345678000195", null), oficina: cli("Oficina ME", null, "(27) 9911-0101") };
}
const fim = (db: DB, base: string) => { db.close(); fs.rmSync(base, { recursive: true, force: true }); };
const por = (db: DB, id: string) => db.prepare(`SELECT * FROM wa_contatos WHERE zapflow_id = ?`).get(id) as Record<string, any>;
const total = (db: DB, t: string) => (db.prepare(`SELECT COUNT(*) AS n FROM ${t}`).get() as { n: number }).n;

test("importação: contatos, etapas, clientes, mensagens e arquivos; nada vira aviso; dados\\zapflow fica igual", () => {
  const { base, arq, db, padaria, oficina } = preparar();
  const z = crm(base); // aberto, como se o ZapFlow não tivesse fechado direito
  const antes = fs.readFileSync(path.join(base, "zapflow", "crm.sqlite"));
  const copia = copiarAntesDeImportar(arq, new Date("2026-12-23T12:00:00Z"));
  assert.equal(copia, "antes-da-importacao-2026-12-23");
  for (const f of ["central.db", "zapflow/crm.sqlite", "zapflow/auth/creds.json"]) assert.ok(fs.existsSync(path.join(base, copia!, f)), f);
  const r = importarZapflow(db, base, copia)!;
  assert.deepEqual(r.contatos, { lidos: 9, novos: 8, juntados: 0, clientes: 2 });
  assert.deepEqual(r.mensagens, { lidas: 8, entraram: 5, repetidas: 0 });
  assert.deepEqual(r.fora.map((f) => [f.o_que, f.quantos]).sort(), [["contato", 1], ["mensagem", 1], ["mensagem", 2]]);
  assert.deepEqual([r.arquivos.entraram, arquivosParaConferir(db)[0].cliente_id], [1, oficina]);
  assert.deepEqual(["c1", "c2", "c3", "c4", "c5", "c6", "c7"].map((i) => por(db, i).etapa), ["fechado", "proposta", "novo", "conversa", "conversa", "fechado", "conversa"]);
  assert.deepEqual([por(db, "c1").cliente_id, por(db, "c1").tipo, por(db, "c2").cliente_id, por(db, "c2").tipo, por(db, "c3").tipo], [padaria, "cliente", oficina, "cliente", "novo"]);
  assert.deepEqual([por(db, "c4").valor_centavos, por(db, "c4").email, por(db, "c4").anotacoes], [45050, "a@exemplo.test", "quer abrir empresa"]);
  assert.deepEqual([por(db, "c3").origem_campanha, por(db, "c6").fechado_em], ["contador-vix", "2026-12-05T15:00:00.000Z"]);
  assert.match(r.avisos.join("|"), /vip/); assert.match(r.avisos.join("|"), /Número oculto/);

  const ms = mensagens(db, por(db, "c2").id);
  assert.deepEqual(ms.map((m) => [m.de, m.por, m.texto, m.arquivo_nome, m.em]), [
    ["contato", null, "me manda o boleto", null, "2026-11-20T10:00:00.000Z"], ["escritorio", "Ana", "Segue o boleto", "boleto-12.pdf", "2026-11-20T10:05:00.000Z"],
    ["escritorio", "Resposta automática", "Olá! Como posso ajudar?", null, "2026-11-20T10:06:00.000Z"], ["contato", null, "obrigado", null, "2026-11-20T10:07:00.000Z"]]);
  assert.deepEqual([esperandoResposta(db), conversas(db).reduce((t, c) => t + c.nao_lidas, 0), buscarPedidos(db).novos], [0, 0, 0]);
  assert.deepEqual(buscarFechados(db).leads.map((l) => l.nome), ["Fechou ontem"]);                 // a Padaria já é cliente
  assert.deepEqual([resumoDaImportacao(db)!.contatos.novos, resumoDaImportacao(db)!.vista], [8, false]);
  assert.ok(fs.readFileSync(path.join(base, "zapflow", "crm.sqlite")).equals(antes));
  z.close(); fim(db, base);
});

test("importação: rodar de novo não duplica, nem se o registro de que já importou se perder", () => {
  const { base, arq, db } = preparar(); crm(base).close();
  importarZapflow(db, base, copiarAntesDeImportar(arq));
  const n = [total(db, "wa_contatos"), total(db, "wa_mensagens"), total(db, "arquivos_recebidos")];
  assert.equal(copiarAntesDeImportar(arq), null);                                                    // já importou: nem copia
  db.exec(`DELETE FROM wa_importacao`);
  const r = importarZapflow(db, base, copiarAntesDeImportar(arq))!;
  assert.deepEqual([total(db, "wa_contatos"), total(db, "wa_mensagens"), total(db, "arquivos_recebidos")], n);
  assert.deepEqual([r.contatos.novos, r.contatos.juntados, r.mensagens.entraram, r.mensagens.repetidas], [0, 8, 0, 5]);
  fim(db, base);
});

test("importação: junta com quem já conversou pela Central e não repete a mesma mensagem", () => {
  const { base, arq, db } = preparar(); crm(base).close();
  registrarMensagem(db, { waId: "WA-4", jid: "5527999110101@s.whatsapp.net", lid: null, telefone: "5527999110101", nome: "Zé", minha: false, tipo: "texto", texto: "obrigado", em: "2026-11-20T10:07:00.000Z" });
  const r = importarZapflow(db, base, copiarAntesDeImportar(arq))!;
  assert.deepEqual([r.contatos.novos, r.contatos.juntados, r.mensagens.entraram, r.mensagens.repetidas], [7, 1, 4, 1]);
  assert.equal(por(db, "c2").nome, "Zé");                                                            // o que já estava na Central vale
  fim(db, base);
});

test("importação: erro no meio desfaz tudo e dá para tentar de novo; sem ZapFlow não faz nada", () => {
  const { base, arq, db } = preparar();
  assert.deepEqual([copiarAntesDeImportar(arq), importarZapflow(db, base, null)], [null, null]);
  crm(base).close();
  db.exec(`CREATE TRIGGER quebra BEFORE INSERT ON wa_mensagens WHEN NEW.texto = 'obrigado' BEGIN SELECT RAISE(ABORT, 'disco cheio'); END`);
  const copia = copiarAntesDeImportar(arq);
  assert.throws(() => importarZapflow(db, base, copia), /disco cheio/);
  assert.deepEqual([total(db, "wa_contatos"), total(db, "wa_mensagens"), total(db, "wa_importacao")], [0, 0, 0]);
  db.exec(`DROP TRIGGER quebra`);
  assert.equal(copiarAntesDeImportar(arq), copia);                                                   // aproveita a mesma cópia
  assert.equal(importarZapflow(db, base, copia)!.contatos.novos, 8);
  // arquivo do ZapFlow estragado: avisa e não muda nada
  const outro = preparar();
  fs.mkdirSync(path.join(outro.base, "zapflow")); fs.writeFileSync(path.join(outro.base, "zapflow", "crm.sqlite"), "isto não é um banco de dados, é só um texto qualquer".repeat(50));
  assert.throws(() => importarZapflow(outro.db, outro.base, copiarAntesDeImportar(outro.arq)));
  assert.equal(total(outro.db, "wa_contatos"), 0);
  fim(db, base); fim(outro.db, outro.base);
});

test("backup antigo com a pasta do ZapFlow abre, e os dados dele são importados depois de restaurar", () => {
  const { base, arq, db } = preparar(); crm(base).close();
  const destino = fs.mkdtempSync(path.join(os.tmpdir(), "bk-"));
  gravarConfigBackup(db, { ligado: true, hora: "12:00", pasta: destino, pendrive: "", manter: 5 }, "senhaforte123");
  assert.ok(fazerBackup(db, "manual", new Date(), base).ok);
  const itens = desempacotar(fs.readFileSync(listarBackups(destino)[0].arquivo), "senhaforte123");
  const nova = fs.mkdtempSync(path.join(os.tmpdir(), "rest-"));
  for (const i of itens) { const f = path.join(nova, i.nome); fs.mkdirSync(path.dirname(f), { recursive: true }); fs.writeFileSync(f, i.dados); }
  const d2 = abrirBanco(path.join(nova, "central.db"));
  assert.equal(importarZapflow(d2, nova, copiarAntesDeImportar(path.join(nova, "central.db")))!.contatos.novos, 8);
  fim(d2, nova); fim(db, base); fs.rmSync(destino, { recursive: true, force: true }); void arq;
});

const oculta = (x: Partial<NovaMensagem>): NovaMensagem => ({ waId: "L1", jid: "77@lid", lid: "77@lid", telefone: null, nome: null, minha: false, tipo: "texto", texto: "oi", em: new Date().toISOString(), ...x });

test("@lid: o mapa vem do histórico e junta a conversa oculta com a do telefone", () => {
  assert.deepEqual(lerLids({ phoneNumberToLidMappings: [{ pnJid: "5527999110101@s.whatsapp.net", lidJid: "77@lid" }], conversations: [{ id: "88@lid", pnJid: "5527999220202@s.whatsapp.net" }, { id: "1@g.us" }] }),
    [{ lid: "77@lid", telefone: "5527999110101" }, { lid: "88@lid", telefone: "5527999220202" }]);
  const db = abrirBanco(":memory:");
  const cli = Number(db.prepare(`INSERT INTO clientes (nome, telefone) VALUES ('Oficina', '27999110101')`).run().lastInsertRowid);
  registrarMensagem(db, oculta({}));                                                                  // guardada mesmo sem saber de quem é
  assert.equal(conversas(db)[0].telefone, null);
  registrarMensagem(db, oculta({ waId: "L2", jid: "5527999110101@s.whatsapp.net", lid: null, telefone: "5527999110101", texto: "pelo número" }));
  assert.equal(conversas(db).length, 2);
  assert.equal(aplicarLids(db, [{ lid: "77@lid", telefone: "5527999110101" }]), 1);
  const [c, ...resto] = conversas(db);
  assert.deepEqual([resto.length, c.telefone, c.lid, c.cliente?.id, mensagens(db, c.id).length], [0, "5527999110101", "77@lid", cli, 2]);
  registrarMensagem(db, oculta({ waId: "L3" }));                                                      // as próximas já caem no lugar certo
  assert.deepEqual([conversas(db).length, mensagens(db, c.id).length], [1, 3]);
});

test("@lid: contato importado sem número é resolvido quando o mapa chega", () => {
  const { base, arq, db } = preparar(); crm(base).close();
  importarZapflow(db, base, copiarAntesDeImportar(arq));
  assert.deepEqual([por(db, "c8").telefone, por(db, "c8").lid], [null, "123456789012345@lid"]);
  aplicarLids(db, [{ lid: "123456789012345@lid", telefone: "5527999770707" }]);
  assert.deepEqual([por(db, "c8").telefone, mensagens(db, por(db, "c8").id).length], ["5527999770707", 1]);
  fim(db, base);
});

test("histórico ao conectar: guarda 30 dias, sem contar como nova, sem repetir e sem voltar a pedir resposta", () => {
  const db = abrirBanco(":memory:"), agora = Date.parse("2026-12-23T12:00:00Z"), dia = (n: number) => new Date(agora - n * 86_400_000).toISOString();
  const m = (waId: string, em: string) => ({ ...oculta({ waId, jid: "5527999110101@s.whatsapp.net", lid: null, telefone: "5527999110101", texto: "manda o boleto" }), em });
  assert.equal(registrarHistorico(db, [m("H1", dia(40)), m("H2", dia(20)), m("H3", dia(1))], 30, agora), 2);
  assert.equal(registrarHistorico(db, [m("H2", dia(20)), m("H3", dia(1))], 30, agora), 0);
  assert.deepEqual([esperandoResposta(db), conversas(db)[0].nao_lidas, buscarPedidos(db).novos], [0, 0, 0]);
});
