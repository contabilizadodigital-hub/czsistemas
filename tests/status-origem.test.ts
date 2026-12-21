import { test } from "node:test";
import assert from "node:assert/strict";
import { abrirBanco } from "../src/lib/db.ts";
import { aplicarEvento, competenciaValida, dataValida, sincronizar, statusDeOrigem, STATUS_ORIGEM_FATURA } from "../src/lib/integracoes.ts";
import { aplicarMigracoes, desfazerMigracao } from "../src/lib/migracoes.ts";
import type { Sistema } from "../src/lib/financeiro.ts";

const novo = () => abrirBanco(":memory:");
const portal = (db: ReturnType<typeof novo>) => {
  db.prepare("UPDATE sistemas SET api_url='http://portal/api', api_token='t' WHERE slug='portal'").run();
  return db.prepare("SELECT * FROM sistemas WHERE slug='portal'").get() as unknown as Sistema;
};
const api = (dados: Record<string, unknown[]>) => async (url: string) =>
  new Response(JSON.stringify({ data: dados[url.split("/central/")[1]] ?? [] }));
const fat = (db: ReturnType<typeof novo>, id: string) =>
  ({ ...(db.prepare("SELECT status, status_origem, pago_em, competencia FROM faturas WHERE externo_id = ?").get(id) as Record<string, unknown>) });
const desp = (db: ReturnType<typeof novo>, id: string) =>
  ({ ...(db.prepare("SELECT status, status_origem, pago_em FROM despesas WHERE externo_id = ?").get(id) as object) });

test("status de origem: só os nomes do contrato; o resto é sem informação", () => {
  assert.equal(statusDeOrigem("Paga", STATUS_ORIGEM_FATURA), "paga");
  assert.equal(statusDeOrigem("estornada", STATUS_ORIGEM_FATURA), "estornada");
  assert.equal(statusDeOrigem("pago", STATUS_ORIGEM_FATURA), "sem_informacao");
  assert.equal(statusDeOrigem(undefined, STATUS_ORIGEM_FATURA), "sem_informacao");
});

test("competência e datas: formato validado, nada cortado à força", () => {
  assert.equal(competenciaValida("2026-11", "2026-12-10"), "2026-11");
  assert.equal(competenciaValida("2026-11-01", "2026-12-10"), "2026-11");
  assert.equal(competenciaValida(null, "2026-12-10"), "2026-12");
  for (const c of ["11/2026", "2026-13", "2026-1", "202611", "2026-11-31"]) assert.throws(() => competenciaValida(c, "2026-12-10"), /competencia inválida|inválido/, c);
  assert.equal(dataValida("2026-12-04T10:00:00Z", "x"), "2026-12-04");
  assert.equal(dataValida("", "x"), null);
  for (const d of ["04/12/2026", "2026-02-30", "2026-12-04lixo"]) assert.throws(() => dataValida(d, "pago_em"), /pago_em inválido/, d);
});

test("faturas: estornada/dispensada saem da cobrança, sem informação não muda o que está na Central", async () => {
  const db = novo();
  const s = portal(db);
  const base = { cliente_id: "1", valor: 100, vencimento: "2026-11-10", competencia: "2026-11" };
  const dados = {
    clientes: [{ id: "1", nome: "A" }],
    faturas: [
      { ...base, id: "F1", status: "paga", pago_em: "2026-11-09" },
      { ...base, id: "F2", status: "paga" },                       // paga sem data: fica sem data (não usa o vencimento)
      { ...base, id: "F3", status: "estornada" },
      { ...base, id: "F4", status: "dispensada" },
      { ...base, id: "F5", status: "qualquer" },
      { ...base, id: "F6", competencia: "11/2026" },                  // inválida: não grava
    ],
  };
  const r = await sincronizar(db, s, api(dados));
  assert.equal(r.contagem.faturas.ok, 5);
  assert.equal(r.contagem.faturas.erro, 1);
  assert.equal(r.contagem.faturas.sem_informacao, 1);
  assert.match(r.erros[0], /F6: competencia inválida/);
  assert.deepEqual(fat(db, "F1"), { status: "paga", status_origem: "paga", pago_em: "2026-11-09", competencia: "2026-11" });
  assert.deepEqual(fat(db, "F2"), { status: "paga", status_origem: "paga", pago_em: null, competencia: "2026-11" });
  assert.deepEqual(fat(db, "F3"), { status: "cancelada", status_origem: "estornada", pago_em: null, competencia: "2026-11" });
  assert.deepEqual(fat(db, "F4"), { status: "cancelada", status_origem: "dispensada", pago_em: null, competencia: "2026-11" });
  assert.deepEqual(fat(db, "F5"), { status: "pendente", status_origem: "sem_informacao", pago_em: null, competencia: "2026-11" });

  // baixa feita na Central (ex.: conciliação) não é desfeita por um envio sem informação
  db.prepare("UPDATE faturas SET status='paga', pago_em='2026-11-12' WHERE externo_id='F5'").run();
  await sincronizar(db, s, api(dados));
  assert.deepEqual(fat(db, "F5"), { status: "paga", status_origem: "sem_informacao", pago_em: "2026-11-12", competencia: "2026-11" });
});

test("despesas: mês passado não é paga; sem informação entra a pagar", async () => {
  const db = novo();
  const s = portal(db);
  const base = { descricao: "Aluguel", valor: 100, vencimento: "2020-01-01", competencia: "2020-01" };
  await sincronizar(db, s, api({ despesas: [{ ...base, id: "d1" }, { ...base, id: "d2", status: "paga", pago_em: "2020-01-05" }] }));
  assert.deepEqual(desp(db, "d1"), { status: "a_pagar", status_origem: "sem_informacao", pago_em: null });
  assert.deepEqual(desp(db, "d2"), { status: "paga", status_origem: "paga", pago_em: "2020-01-05" });
});

test("eventos fatura.paga e despesa.paga exigem a data do pagamento", () => {
  const db = novo();
  const s = portal(db);
  aplicarEvento(db, s.id, "cliente.upsert", { id: "1", nome: "A" });
  aplicarEvento(db, s.id, "fatura.upsert", { id: "F1", cliente_id: "1", valor: 1, vencimento: "2026-11-10", status: "pendente" });
  assert.throws(() => aplicarEvento(db, s.id, "fatura.paga", { id: "F1" }), /pago_em/);
  assert.equal(fat(db, "F1").status, "pendente");
  aplicarEvento(db, s.id, "fatura.paga", { id: "F1", pago_em: "2026-11-11" });
  assert.deepEqual(fat(db, "F1"), { status: "paga", status_origem: "paga", pago_em: "2026-11-11", competencia: "2026-11" });
  aplicarEvento(db, s.id, "despesa.upsert", { id: "d1", descricao: "X", valor: 1, vencimento: "2026-11-10", status: "a_pagar" });
  assert.throws(() => aplicarEvento(db, s.id, "despesa.paga", { id: "d1" }), /pago_em/);
});

test("migração 023: corrige só as despesas do Portal pagas por suposição e desfaz voltando os valores", () => {
  const db = novo();
  const s = portal(db);
  desfazerMigracao(db, "023-status-de-origem");
  const ins = db.prepare(`INSERT INTO despesas (sistema_id, categoria, descricao, competencia, valor_centavos, vencimento, status, pago_em, externo_id)
    VALUES (?, 'Outros', ?, '2026-10', 100, '2026-10-01', ?, ?, ?)`);
  ins.run(s.id, "suposta", "paga", "2026-10-01", "d1");        // o jeito antigo do Portal: dia 1 da competência
  ins.run(s.id, "data real", "paga", "2026-10-07", "d2");      // baixa com data real: não mexe
  ins.run(s.id, "a pagar", "a_pagar", null, "d3");
  ins.run(null, "manual", "paga", "2026-10-01", null);         // lançada na Central: não mexe
  aplicarMigracoes(db);
  const todas = () => db.prepare("SELECT descricao, status, pago_em FROM despesas ORDER BY id").all().map((r) => ({ ...r }));
  assert.deepEqual(todas(), [
    { descricao: "suposta", status: "a_pagar", pago_em: null },
    { descricao: "data real", status: "paga", pago_em: "2026-10-07" },
    { descricao: "a pagar", status: "a_pagar", pago_em: null },
    { descricao: "manual", status: "paga", pago_em: "2026-10-01" },
  ]);
  desfazerMigracao(db, "023-status-de-origem");
  assert.deepEqual(todas()[0], { descricao: "suposta", status: "paga", pago_em: "2026-10-01" });
  aplicarMigracoes(db);
});
