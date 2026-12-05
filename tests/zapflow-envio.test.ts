import { test } from "node:test";
import assert from "node:assert/strict";
import { abrirBanco } from "../src/lib/db.ts";
import { enviarPeloZapflow } from "../src/lib/zapflow-envio.ts";

function banco(conectado = true) {
  const db = abrirBanco(":memory:");
  if (conectado) db.prepare(`UPDATE sistemas SET api_url = 'http://zap.local/api', api_token = 'tok' WHERE slug = 'zapflow'`).run();
  return db;
}

test("envio pelo ZapFlow: um POST com token, telefone, texto e chave", async () => {
  const db = banco();
  const chamadas: { url: string; init: RequestInit }[] = [];
  const r = await enviarPeloZapflow(db, { telefone: "5511988887777", texto: " Olá ", chave: "abc" }, async (url, init) => {
    chamadas.push({ url, init });
    return new Response(JSON.stringify({ ok: true }), { status: 200 });
  });
  assert.deepEqual(r, { ok: true });
  assert.equal(chamadas.length, 1);
  assert.equal(chamadas[0].url, "http://zap.local/api/central/enviar");
  assert.equal(chamadas[0].init.method, "POST");
  assert.equal((chamadas[0].init.headers as Record<string, string>).Authorization, "Bearer tok");
  assert.deepEqual(JSON.parse(String(chamadas[0].init.body)), { telefone: "5511988887777", documento: "", texto: "Olá", chave: "abc" });
});

test("envio pelo ZapFlow: sem conexão ou sem texto não chama nada", async () => {
  let chamou = false;
  const f = async () => { chamou = true; return new Response("{}"); };
  assert.equal((await enviarPeloZapflow(banco(false), { telefone: "5511988887777", texto: "Oi", chave: "k" }, f)).ok, false);
  assert.equal((await enviarPeloZapflow(banco(), { telefone: "5511988887777", texto: "  ", chave: "k" }, f)).ok, false);
  assert.equal(chamou, false);
});

test("envio pelo ZapFlow: erros viram mensagem em português", async () => {
  const db = banco();
  const com = (status: number, corpo = "{}") => async () => new Response(corpo, { status });
  const erro = async (st: number, corpo?: string) => {
    const r = await enviarPeloZapflow(db, { telefone: "5511988887777", texto: "Oi", chave: "k" }, com(st, corpo));
    return r.ok ? "" : r.erro;
  };
  assert.match(await erro(404), /Atualize o ZapFlow/);
  assert.match(await erro(401), /token/);
  assert.match(await erro(409, JSON.stringify({ error: "Esta mensagem já foi enviada." })), /já foi enviada/);
  assert.match(await erro(502, JSON.stringify({ error: "WhatsApp desconectado" })), /desconectado/);
  const r = await enviarPeloZapflow(db, { telefone: "1", texto: "Oi", chave: "k" }, async () => { throw new Error("ECONNREFUSED"); });
  assert.equal(r.ok, false);
  assert.match(r.ok ? "" : r.erro, /não respondeu/);
});
