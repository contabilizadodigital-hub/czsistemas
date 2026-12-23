import { test } from "node:test";
import assert from "node:assert/strict";
import { abrirBanco, type DB } from "../src/lib/db.ts";
import { desconectarWhatsApp, fecharEnviosInterrompidos, gerarQr } from "../src/lib/whatsapp/conexao.ts";
import { conversas, mensagens } from "../src/lib/whatsapp/contatos.ts";
import { enviarPeloWhatsApp } from "../src/lib/whatsapp/envio.ts";
import { enviarLote, intervalo, type LinhaLote } from "../src/lib/whatsapp/lote.ts";
import type { Eventos, Fabrica } from "../src/lib/whatsapp/motor.ts";

process.env.NFSE_CHAVE = "ab".repeat(32);

/** WhatsApp falso: guarda o que sairia. Nenhum teste fala com o WhatsApp de verdade. */
async function ligado(db: DB) {
  await desconectarWhatsApp(db);
  const f = { ev: null as Eventos | null, enviados: [] as { jid: string; texto: string; arquivo?: string }[], falhar: false };
  let n = 0;
  const fabrica: Fabrica = async (_db, ev) => {
    f.ev = ev;
    return { novoId: () => `E${++n}`, endereco: async (t) => `${t}@s.whatsapp.net`, sair: async () => {}, fechar: () => {},
      enviar: async (jid, m) => { if (f.falhar) throw new Error("Connection Closed"); f.enviados.push({ jid, texto: m.texto, arquivo: m.arquivo?.nome }); } };
  };
  await gerarQr(db, fabrica);
  f.ev!.aberto("5527999990001", "Escritório");
  return f;
}
const cliente = (db: DB, nome: string, tel: string) => Number(db.prepare(`INSERT INTO clientes (nome, telefone) VALUES (?, ?)`).run(nome, tel).lastInsertRowid);
const PDF = { nome: "das.pdf", mime: "application/pdf", conteudo: Buffer.from("%PDF-1.4 teste") };

test("envio: texto e arquivo saem pela Central e aparecem na conversa do cliente, com a situação", async () => {
  const db = abrirBanco(":memory:"), f = await ligado(db);
  const c = cliente(db, "Padaria", "(27) 99911-0101");
  const p = { telefone: "(27) 99911-0101", nome: "Padaria", clienteId: c, por: "Ana" };
  assert.ok((await enviarPeloWhatsApp(db, { ...p, texto: " Segue a cobrança ", chave: "a" })).ok);
  assert.ok((await enviarPeloWhatsApp(db, { ...p, texto: "Segue a guia", chave: "b", arquivo: PDF })).ok);
  assert.ok((await enviarPeloWhatsApp(db, { ...p, texto: "Segue a guia", chave: "b", arquivo: PDF })).ok);            // mesmo clique: não sai de novo
  assert.deepEqual(f.enviados.map((x) => [x.texto, x.arquivo]), [["Segue a cobrança", undefined], ["Segue a guia", "das.pdf"]]);
  const [conv] = conversas(db);
  assert.deepEqual([conversas(db).length, conv.cliente?.id], [1, c]);
  f.ev!.situacao("E1", "entregue"); f.ev!.situacao("E2", "lida");
  assert.deepEqual(mensagens(db, conv.id).map((m) => [m.tipo, m.situacao, m.por, m.arquivo_nome]), [["texto", "entregue", "Ana", null], ["arquivo", "lida", "Ana", "das.pdf"]]);
});

test("envio: WhatsApp desconectado não envia, não cria conversa e avisa a tela", async () => {
  const db = abrirBanco(":memory:");
  await desconectarWhatsApp(db);
  const r = await enviarPeloWhatsApp(db, { telefone: "27999110101", texto: "oi", chave: "k", por: "Ana" });
  assert.deepEqual([r.ok, !r.ok && r.desconectado, conversas(db).length], [false, true, 0]);
  // conectou: o mesmo clique agora sai
  const f = await ligado(db);
  assert.ok((await enviarPeloWhatsApp(db, { telefone: "27999110101", texto: "oi", chave: "k", por: "Ana" })).ok);
  assert.equal(f.enviados.length, 1);
  assert.match((await enviarPeloWhatsApp(db, { telefone: "123", texto: "oi", chave: "z", por: "Ana" }) as { erro: string }).erro, /Telefone inválido/);
});

test("envio: o que falhou pode ser tentado de novo e a falha fica registrada", async () => {
  const db = abrirBanco(":memory:"), f = await ligado(db);
  const p = { telefone: "27999110101", texto: "oi", chave: "k", por: "Ana" };
  f.falhar = true;
  assert.equal((await enviarPeloWhatsApp(db, p)).ok, false);
  f.falhar = false;
  assert.ok((await enviarPeloWhatsApp(db, p)).ok);
  assert.ok((await enviarPeloWhatsApp(db, p)).ok);
  assert.equal(f.enviados.length, 1);
  assert.deepEqual(mensagens(db, conversas(db)[0].id).map((m) => m.situacao), ["falhou", "enviada"]);
  // a Central fechou no meio de um envio: não fica "enviando" para sempre nem sai sozinha depois
  db.prepare(`UPDATE wa_mensagens SET situacao = 'enviando' WHERE chave = 'k'`).run();
  assert.equal(fecharEnviosInterrompidos(db), 1);
  assert.equal(f.enviados.length, 1);
});

test("lote: falha no meio não para os outros; repetir manda só o que não saiu", async () => {
  const db = abrirBanco(":memory:"), f = await ligado(db);
  const itens = [1, 2, 3].map((id) => ({ id, rotulo: `Cliente ${id}` }));
  const passos: string[] = [], esperas: number[] = [];
  let ruim = 2;
  const enviar = async (id: number) => {
    f.falhar = id === ruim;
    return enviarPeloWhatsApp(db, { telefone: `2799911010${id}`, texto: `aviso ${id}`, chave: `lote:${id}`, por: "Ana" });
  };
  const op = { enviar, parar: () => false, esperar: async (ms: number) => { esperas.push(ms); }, mudou: (l: LinhaLote[]) => { passos.push(l.map((x) => x.situacao).join(",")); } };
  const r = await enviarLote(itens, op);
  assert.deepEqual(r.linhas.map((l) => l.situacao), ["enviada", "falhou", "enviada"]);
  assert.match(r.linhas[1].erro!, /falhou no envio/);
  assert.deepEqual([esperas.length, esperas.every((x) => x >= 8000 && x <= 15000), passos[1]], [2, true, "enviando,esperando,esperando"]);
  assert.deepEqual([intervalo(0), intervalo(1)], [8000, 15000]);
  ruim = 0;
  await enviarLote(itens, op);
  assert.deepEqual(f.enviados.map((x) => x.texto), ["aviso 1", "aviso 3", "aviso 2"]);
});

test("lote: caiu a conexão, para tudo; e a pessoa pode parar", async () => {
  const itens = [1, 2, 3].map((id) => ({ id, rotulo: String(id) }));
  const base = { mudou: () => {}, esperar: async () => {} };
  const r = await enviarLote(itens, { ...base, parar: () => false, enviar: async (id) => (id === 2 ? { ok: false, erro: "x", desconectado: true } : { ok: true }) });
  assert.deepEqual([r.desconectado, r.linhas.map((l) => l.situacao)], [true, ["enviada", "falhou", "parada"]]);
  let n = 0;
  const p = await enviarLote(itens, { ...base, parar: () => n >= 1, enviar: async () => { n++; return { ok: true }; } });
  assert.deepEqual([n, p.linhas.map((l) => l.situacao)], [1, ["enviada", "parada", "parada"]]);
});
