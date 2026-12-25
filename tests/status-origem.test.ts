import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { spawnSync } from "node:child_process";
import { abrirBanco } from "../src/lib/db.ts";
import { aplicarEvento, competenciaValida, dataValida, sincronizar, statusDeOrigem, STATUS_ORIGEM_FATURA } from "../src/lib/integracoes.ts";
import { aplicarMigracoes, desfazerMigracao, MIGRACOES_REVERSIVEIS } from "../src/lib/migracoes.ts";
import type { Sistema } from "../src/lib/financeiro.ts";

import { candidatos, conciliar, desfazer } from "../src/lib/conciliacao.ts";
import { mesAtual, somarMeses } from "../src/lib/util.ts";

const novo = () => abrirBanco(":memory:");
const ate = (id: string) => MIGRACOES_REVERSIVEIS.slice(0, MIGRACOES_REVERSIVEIS.findIndex((m) => m.id.startsWith(id)) + 1);
const portal = (db: ReturnType<typeof novo>) => {
  db.prepare("UPDATE sistemas SET api_url='http://portal/api', api_token='t' WHERE slug='portal'").run();
  return db.prepare("SELECT * FROM sistemas WHERE slug='portal'").get() as unknown as Sistema;
};
const api = (dados: Record<string, unknown[]>) => async (url: string) =>
  new Response(JSON.stringify({ data: dados[url.split("/central/")[1]] ?? [] }));
const fat = (db: ReturnType<typeof novo>, id: string) =>
  ({ ...(db.prepare("SELECT status, status_origem, pago_em, competencia FROM faturas WHERE externo_id = ?").get(id) as Record<string, unknown>) });
const desp = (db: ReturnType<typeof novo>, id: string) =>
  ({ ...(db.prepare("SELECT status, status_origem, pago_em FROM despesas WHERE externo_id = ?").get(id) as Record<string, unknown>) });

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

test("despesas: no Portal só entra o que já foi pago; nos outros sistemas, sem informação fica a pagar", async () => {
  const db = novo();
  const s = portal(db);
  const base = { descricao: "Aluguel", valor: 100, vencimento: "2020-01-01", competencia: "2020-01" };
  const futuro = somarMeses(mesAtual(), 1);
  await sincronizar(db, s, api({ despesas: [{ ...base, id: "d1" }, { ...base, id: "d2", status: "paga", pago_em: "2020-01-05" },
    { ...base, id: "d3", competencia: futuro, vencimento: `${futuro}-01` }] }));
  assert.deepEqual(desp(db, "d1"), { status: "paga", status_origem: "paga", pago_em: null });
  assert.deepEqual(desp(db, "d2"), { status: "paga", status_origem: "paga", pago_em: "2020-01-05" });
  assert.deepEqual(desp(db, "d3"), { status: "a_pagar", status_origem: "a_pagar", pago_em: null });
  const cz = db.prepare("SELECT id FROM sistemas WHERE slug='contabil'").get() as { id: number };
  aplicarEvento(db, cz.id, "despesa.upsert", { ...base, id: "x1" });
  assert.deepEqual(desp(db, "x1"), { status: "a_pagar", status_origem: "sem_informacao", pago_em: null });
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
  aplicarMigracoes(db, ate("023"));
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

test("Portal com o arquivo antigo: fica paga, mas a data inventada do dia 1º não entra nem apaga a real", async () => {
  const db = novo();
  const s = portal(db);
  const base = { descricao: "Aluguel", valor: 100, vencimento: "2026-10-01", competencia: "2026-10", status: "paga", pago_em: "2026-10-01" };
  const dados = { despesas: [{ ...base, id: "d1" }, { ...base, id: "d2" }, { ...base, id: "d3", baixa_registrada: true }] };
  await sincronizar(db, s, api(dados));
  assert.deepEqual(desp(db, "d1"), { status: "paga", status_origem: "paga", pago_em: null });
  assert.equal(desp(db, "d3").pago_em, "2026-10-01");
  db.prepare("UPDATE despesas SET pago_em='2026-10-08' WHERE externo_id='d2'").run();
  await sincronizar(db, s, api(dados));
  assert.equal(desp(db, "d2").pago_em, "2026-10-08");
});

test("conciliação: despesa paga sem data recebe a data do extrato, e desfazer só tira a data", async () => {
  const db = novo();
  const s = portal(db);
  await sincronizar(db, s, api({ despesas: [{ id: "d1", descricao: "Internet", valor: 100, vencimento: "2026-10-01", competencia: "2026-10" }] }));
  const l = Number(db.prepare("INSERT INTO extrato_lancamentos (chave, data, valor_centavos, descricao) VALUES ('k', '2026-10-15', -10000, 'PIX INTERNET')").run().lastInsertRowid);
  const [c] = candidatos(db, { data: "2026-10-15", valor_centavos: -10000, descricao: "PIX INTERNET" });
  assert.equal(c.jaPaga, true);
  assert.deepEqual(conciliar(db, l, c, "Ana"), { baixou: false });
  assert.deepEqual(desp(db, "d1"), { status: "paga", status_origem: "paga", pago_em: "2026-10-15" });
  desfazer(db, l);
  assert.deepEqual(desp(db, "d1"), { status: "paga", status_origem: "paga", pago_em: null });
});

test("honorário pago sem data no site não apaga a data que a Central já tem", async () => {
  const db = novo();
  const s = portal(db);
  const f = { id: "m1", cliente_id: "1", valor: 100, vencimento: "2026-11-10", competencia: "2026-11", status: "paga" };
  const clientes = [{ id: "1", nome: "A" }];
  await sincronizar(db, s, api({ clientes, faturas: [{ ...f, pago_em: "2026-11-12" }] }));
  await sincronizar(db, s, api({ clientes, faturas: [f] }));
  assert.equal(fat(db, "m1").pago_em, "2026-11-12");
  await sincronizar(db, s, api({ clientes, faturas: [{ ...f, status: "pendente" }] }));
  assert.deepEqual(fat(db, "m1"), { status: "pendente", status_origem: "pendente", pago_em: null, competencia: "2026-11" });
});

test("migração 029: conserta o que o site remarcou depois da 023 e desfaz voltando os valores", () => {
  const db = novo();
  const s = portal(db);
  desfazerMigracao(db, "029-despesas-portal");
  const ins = db.prepare(`INSERT INTO despesas (sistema_id, categoria, descricao, competencia, valor_centavos, vencimento, status, pago_em, externo_id, status_origem)
    VALUES (?, 'Outros', ?, '2026-10', 100, '2026-10-01', 'paga', ?, ?, ?)`);
  ins.run(s.id, "remarcada", "2026-10-01", "d1", "paga");
  ins.run(s.id, "baixa manual no dia 1", "2026-10-01", "d2", "sem_informacao");
  ins.run(s.id, "data real", "2026-10-07", "d3", "paga");
  const c = Number(ins.run(s.id, "conciliada", "2026-10-01", "d4", "paga").lastInsertRowid);
  ins.run(null, "lançada na Central", "2026-10-01", null, null);
  db.prepare("INSERT INTO extrato_lancamentos (chave, data, valor_centavos, descricao, situacao, despesa_id) VALUES ('k', '2026-10-05', -100, 'PIX', 'conciliado', ?)").run(c);
  const ver = () => db.prepare("SELECT status, pago_em FROM despesas ORDER BY id").all().map((r) => Object.values(r).join(" "));
  const antes = ver();
  aplicarMigracoes(db, ate("029"));
  assert.deepEqual(ver(), ["a_pagar ", "paga 2026-10-01", "paga 2026-10-07", "paga 2026-10-05", "paga 2026-10-01"]);
  // 030: o escritório só lança o que já pagou, então a remarcada volta a ficar paga, sem a data inventada
  aplicarMigracoes(db);
  assert.deepEqual(ver(), ["paga ", "paga 2026-10-01", "paga 2026-10-07", "paga 2026-10-05", "paga 2026-10-01"]);
  desfazerMigracao(db, "030-despesas-portal-pagas");
  assert.equal(ver()[0], "a_pagar ");
  desfazerMigracao(db, "029-despesas-portal");
  assert.deepEqual(ver(), antes);
});

const temPhp = spawnSync("php", ["-v"]).status === 0;
test("central-escritorio.php corrigido: só manda paga com registro, e a Central aceita", { skip: !temPhp && "sem PHP" }, async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "site-"));
  fs.copyFileSync(new URL("../site/api/central-escritorio.php", import.meta.url), path.join(dir, "central-escritorio.php"));
  fs.writeFileSync(path.join(dir, "central-config.php"), "<?php define('CENTRAL_TOKEN', 'tok ');");
  fs.writeFileSync(path.join(dir, "config.php"), `<?php function getDB() { static $d; if ($d) return $d; $d = new PDO('sqlite::memory:');
    $d->setAttribute(PDO::ATTR_ERRMODE, PDO::ERRMODE_EXCEPTION); $d->setAttribute(PDO::ATTR_DEFAULT_FETCH_MODE, PDO::FETCH_ASSOC);
    $d->exec("CREATE TABLE usuarios (id INTEGER, nome TEXT, empresa TEXT, cnpj TEXT, email TEXT, telefone TEXT, status TEXT);
      INSERT INTO usuarios VALUES (1, 'Ana', 'Ana Ltda', '', '', '', 'ativo');
      CREATE TABLE mensalidades (id INTEGER, usuario_id INTEGER, competencia TEXT, valor REAL, vencimento TEXT, status TEXT);
      INSERT INTO mensalidades VALUES (1,1,'2026-08-01',100,'2026-08-10','pago'),(2,1,'2026-09-01',100,'2026-09-10','pago'),
        (3,1,'2026-10-01',100,'2026-10-10','atrasado'),(4,1,'2026-11-01',100,'2026-11-10','cancelado');
      CREATE TABLE cobranca_eventos (mensalidade_id INTEGER, tipo TEXT, criado_em TEXT); INSERT INTO cobranca_eventos VALUES (1,'pago','2026-08-12 10:00:00');
      CREATE TABLE despesas_escritorio (id INTEGER, nome TEXT, categoria TEXT, competencia TEXT, valor REAL); INSERT INTO despesas_escritorio VALUES (7,'Internet','infraestrutura','2026-08-01',99.9);"); return $d; }`);
  const pedir = (recurso: string, token = "tok") => spawnSync("php", ["-r",
    `$_GET=['sistema'=>'portal','recurso'=>$argv[1]]; $_SERVER['HTTP_AUTHORIZATION']='Bearer '.$argv[2]; require $argv[3];`,
    "--", recurso, token, path.join(dir, "central-escritorio.php")], { encoding: "utf8" }).stdout;
  try {
    assert.match(pedir("clientes", "errado"), /Não autorizado/);
    const db = novo();
    const s = portal(db);
    const r = await sincronizar(db, s, async (url: string) => new Response(pedir(url.split("/central/")[1])));
    assert.deepEqual(r.erros, []);
    assert.deepEqual(["m1", "m2", "m3", "m4"].map((i) => { const f = fat(db, i); return `${f.status} ${f.pago_em}`; }),
      ["paga 2026-08-12", "paga null", "pendente null", "cancelada null"]);
    assert.deepEqual(desp(db, "d7"), { status: "paga", status_origem: "paga", pago_em: null });
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});
