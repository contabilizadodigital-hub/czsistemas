import { test } from "node:test";
import assert from "node:assert/strict";
import { createRequire } from "node:module";
const require = createRequire(import.meta.url);
void require;
import { abrirBanco } from "../src/lib/db.ts";
import { ajustarPrazo, diaUtil, prazosDiferentes, usarPrazosOficiais } from "../src/lib/prazos.ts";
import { prazoDe, tipos } from "../src/lib/obrigacoes.ts";
import { acertarPlurais, hoje, plural } from "../src/lib/util.ts";

test("plural: concorda o substantivo e o adjetivo, sem '(s)'", () => {
  assert.equal(plural(1, "fatura paga"), "1 fatura paga");
  assert.equal(plural(3, "fatura paga"), "3 faturas pagas");
  assert.equal(plural(0, "dia"), "0 dias");
  assert.equal(plural(2, "certidão"), "2 certidões");
  assert.equal(plural(2, "mensagem"), "2 mensagens");
  assert.equal(plural(2, "mês"), "2 meses");
  assert.equal(acertarPlurais("há 1 dia(s) e 12 dia(s)"), "há 1 dia e 12 dias");
});

test("hoje: o dia só vira à meia-noite de Brasília", () => {
  assert.equal(hoje(new Date("2026-12-11T01:30:00Z")), "2026-12-10"); // 22h30 em Brasília
  assert.equal(hoje(new Date("2026-12-11T03:00:00Z")), "2026-12-11");
});

test("prazos: datas da Agenda Tributária 2026 da Receita", () => {
  // Reinf e DAS: dia não útil passa para o próximo dia útil
  assert.equal(ajustarPrazo("2026-08-15", "posterior"), "2026-08-17");
  assert.equal(ajustarPrazo("2026-11-15", "posterior"), "2026-11-16");
  assert.equal(ajustarPrazo("2026-02-15", "posterior"), "2026-02-18"); // carnaval
  assert.equal(ajustarPrazo("2026-06-20", "posterior"), "2026-06-22");
  assert.equal(ajustarPrazo("2026-11-20", "posterior"), "2026-11-23"); // Consciência Negra
  // INSS (dia 20) e PIS/Cofins (dia 25): antecipam
  assert.equal(ajustarPrazo("2026-12-20", "anterior"), "2026-12-18");
  assert.equal(ajustarPrazo("2026-12-25", "anterior"), "2026-12-24");
  // EFD-Contribuições: 10º dia útil do mês
  for (const [mes, dia] of [["02", "13"], ["03", "13"], ["05", "15"], ["06", "15"], ["08", "14"], ["11", "16"], ["12", "14"]])
    assert.equal(ajustarPrazo(`2026-${mes}-01`, "dia_util", 10), `2026-${mes}-${dia}`);
  assert.equal(diaUtil("2026-12-31"), false); // sem expediente bancário
  assert.equal(diaUtil("2026-12-25"), false);
});

test("prazos: a regra oficial só entra quando você aplica, e aplicar de novo não muda nada", () => {
  const db = abrirBanco(":memory:");
  const antes = tipos(db);
  assert.ok(antes.every((t) => (t.ajuste ?? "nenhum") === "nenhum"), "a migração não muda prazo nenhum");
  const dif = prazosDiferentes(antes);
  assert.ok(dif.length > 0);
  assert.ok(usarPrazosOficiais(db, antes) > 0);
  const depois = tipos(db);
  assert.equal(prazosDiferentes(depois).length, 0);
  assert.equal(prazoDe(depois.find((t) => t.sigla === "PGDAS-D")!, "2026-11"), "2026-12-21");
  assert.equal(usarPrazosOficiais(db, depois), 0);
});
