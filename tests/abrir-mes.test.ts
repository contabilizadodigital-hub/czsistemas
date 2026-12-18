import { test } from "node:test";
import assert from "node:assert/strict";
import { abrirBanco, transacao } from "../src/lib/db.ts";
import { abrirMes, previaAbrirMes, textoResultado } from "../src/lib/abrir-mes.ts";
import { definirObrigacoesDoCliente, sugeridosPara } from "../src/lib/obrigacoes.ts";
import { gravarFiscal, lerFiscal } from "../src/lib/nfse/servico.ts";
import { definirDocumentosDoCliente, sugeridosDocs } from "../src/lib/documentos.ts";

const MES = "2026-12";
const tudo = { financeiro: true, obrigacoes: true };
const contar = (db: ReturnType<typeof abrirBanco>, t: string) => (db.prepare(`SELECT COUNT(*) AS n FROM ${t}`).get() as { n: number }).n;

function base() {
  const db = abrirBanco(":memory:");
  const c = Number(db.prepare("INSERT INTO clientes (nome, documento, regime) VALUES ('Padaria', '12345678000195', 'sn')").run().lastInsertRowid);
  db.prepare("INSERT INTO assinaturas (cliente_id, sistema_id, plano, valor_centavos, inicio) VALUES (?, 1, 'P', 10000, '2026-01-01')").run(c);
  db.prepare("INSERT INTO despesas_recorrentes (categoria, descricao, valor_centavos, inicio) VALUES ('Infra','VPS',3000,'2026-01-01')").run();
  definirObrigacoesDoCliente(db, c, sugeridosPara(db, "sn"));
  definirDocumentosDoCliente(db, c, sugeridosDocs(db, "sn"));
  return db;
}

test("abrir o mês: a prévia conta e não grava nada", () => {
  const db = base();
  const p = previaAbrirMes(db, MES, tudo);
  assert.equal(p.faturas, 1);
  assert.equal(p.despesas, 1);
  assert.ok(p.tarefas > 0);
  assert.ok(p.documentos > 0);
  assert.equal(p.clientesDocumentos, 1);
  assert.equal(p.notasNaFila, 0, "fila só com Fiscal em 'ao gerar'");
  assert.equal(p.nada, false);
  for (const t of ["faturas", "despesas", "obrigacoes", "documentos_itens"]) assert.equal(contar(db, t), 0, `${t} ficou vazio`);
});

test("abrir o mês: cria os quatro de uma vez, igual à prévia, e não duplica", () => {
  const db = base();
  const p = previaAbrirMes(db, MES, tudo);
  const r = abrirMes(db, MES, tudo, null);
  assert.deepEqual({ ...r }, { faturas: p.faturas, despesas: p.despesas, tarefas: p.tarefas, documentos: p.documentos, clientesDocumentos: 1, notasNaFila: 0 });
  assert.equal(contar(db, "faturas"), 1);
  assert.equal(contar(db, "despesas"), 1);
  assert.equal(contar(db, "obrigacoes"), p.tarefas);
  assert.equal(contar(db, "documentos_itens"), p.documentos);
  assert.match(textoResultado(r), /^Mês aberto: 1 fatura\(s\), 1 despesa\(s\) recorrente\(s\), \d+ tarefa\(s\) de obrigações, lista de documentos de 1 cliente\(s\)\.$/);
  // de novo: nada novo, e o card some
  const r2 = abrirMes(db, MES, tudo, null);
  assert.equal(textoResultado(r2), "Nada novo: o mês já estava aberto.");
  assert.equal(previaAbrirMes(db, MES, tudo).nada, true);
});

test("abrir o mês: só a parte que o perfil pode e notas na fila com 'ao gerar'", () => {
  const db = base();
  const so = abrirMes(db, MES, { financeiro: false, obrigacoes: true }, null);
  assert.equal(so.faturas, 0);
  assert.equal(contar(db, "faturas"), 0);
  assert.ok(so.tarefas > 0);
  gravarFiscal(db, { ...lerFiscal(db), emissao_auto: "ao_gerar" });
  const p = previaAbrirMes(db, MES, tudo);
  assert.equal(p.faturas, 1);
  assert.equal(p.notasNaFila, 1);
  assert.match(textoResultado(abrirMes(db, MES, tudo, null)), /1 nota\(s\) entraram na fila para você emitir/);
});

test("transação dentro de transação vira savepoint e desfaz só a parte que falhou", () => {
  const db = abrirBanco(":memory:");
  transacao(db, () => {
    db.prepare("INSERT INTO despesas_recorrentes (categoria, descricao, valor_centavos, inicio) VALUES ('A','a',1,'2026-01-01')").run();
    assert.throws(() => transacao(db, () => {
      db.prepare("INSERT INTO despesas_recorrentes (categoria, descricao, valor_centavos, inicio) VALUES ('B','b',1,'2026-01-01')").run();
      throw new Error("falhou");
    }));
  });
  assert.equal(contar(db, "despesas_recorrentes"), 1);
});
