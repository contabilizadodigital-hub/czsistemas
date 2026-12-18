import { test } from "node:test";
import assert from "node:assert/strict";
import { abrirBanco } from "../src/lib/db.ts";
import { gravarConfig, lerConfig } from "../src/lib/config.ts";
import { acumular, atualizarIndices, lerSerie, SERIES_BCB } from "../src/lib/indices-bcb.ts";

const serie = (vals: number[], ultimoMes = "11/2026") => {
  const [m, a] = ultimoMes.split("/").map(Number);
  return vals.map((v, i) => {
    const d = new Date(Date.UTC(a, m - 1 - (vals.length - 1 - i), 1));
    return { data: `01/${String(d.getUTCMonth() + 1).padStart(2, "0")}/${d.getUTCFullYear()}`, valor: v.toFixed(2) };
  });
};
const doze = (v: number) => Array(12).fill(v);

/** fetch falso: responde como a API do SGS e guarda as URLs pedidas */
function bcbFalso(por: Record<number, unknown>, status = 200) {
  const urls: string[] = [];
  const f = (async (u: string) => {
    urls.push(String(u));
    const cod = Number(/bcdata\.sgs\.(\d+)\//.exec(String(u))?.[1]);
    return new Response(JSON.stringify(por[cod] ?? []), { status, headers: { "Content-Type": "application/json" } });
  }) as unknown as typeof fetch;
  return { f, urls };
}

test("acumulado de 12 meses é o produto das variações, não a soma", () => {
  assert.equal(acumular([1, 1]), 2.01);
  assert.equal(acumular(doze(0.5)), 6.17);
  assert.equal(acumular([0.18, 0.33, 0.33, 0.7, 0.88, 0.67, 0.58, 0.16, -0.1, 0.2, 0.3, 0.4]), 4.73);
  assert.deepEqual(lerSerie(serie(doze(0.5))), { pct: 6.17, ate: "2026-11" });
  assert.throws(() => lerSerie(serie([0.5, 0.5])), /formato inesperado/);
  assert.throws(() => lerSerie([{ data: "x", valor: "1" }, ...serie(doze(1)).slice(1)]), /formato inesperado/);
});

test("Banco Central: séries oficiais, endereço da documentação e índice escolhido no cálculo", async () => {
  assert.deepEqual(SERIES_BCB, { IPCA: 433, INPC: 188, "IGP-M": 189 });
  const db = abrirBanco(":memory:");
  gravarConfig(db, "indice_reajuste_nome", "igp-m");
  const { f, urls } = bcbFalso({ 433: serie(doze(0.5)), 188: serie(doze(0.4)), 189: serie(doze(-0.1)) });
  const r = await atualizarIndices(db, f, new Date("2026-12-18T12:00:00Z"));
  assert.ok(r.ok);
  assert.deepEqual(urls, [433, 188, 189].map((c) => `https://api.bcb.gov.br/dados/serie/bcdata.sgs.${c}/dados/ultimos/12?formato=json`));
  assert.equal(lerConfig(db, "indice_reajuste_pct"), -1.19, "IGP-M negativo também vale");
  const salvo = lerConfig(db, "indices_bcb")!;
  assert.equal(salvo.consultado_em, "2026-12-18T12:00:00.000Z");
  assert.deepEqual(salvo.indices.IPCA, { pct: 6.17, ate: "2026-11" });
  assert.equal(salvo.indices.INPC.pct, 4.91);

  // índice que não é do Banco Central: consulta, mas não mexe no percentual digitado
  gravarConfig(db, "indice_reajuste_nome", "Contrato");
  gravarConfig(db, "indice_reajuste_pct", 7);
  const r2 = await atualizarIndices(db, f);
  assert.ok(r2.ok && r2.aplicado === null);
  assert.equal(lerConfig(db, "indice_reajuste_pct"), 7);
});

test("Banco Central fora do ar: mantém o último valor e avisa", async () => {
  const db = abrirBanco(":memory:");
  const ok = bcbFalso({ 433: serie(doze(0.5)), 188: serie(doze(0.4)), 189: serie(doze(0.3)) });
  await atualizarIndices(db, ok.f, new Date("2026-11-10T12:00:00Z"));
  assert.equal(lerConfig(db, "indice_reajuste_pct"), 6.17);

  const caiu = bcbFalso({}, 503);
  const r = await atualizarIndices(db, caiu.f, new Date("2026-12-18T12:00:00Z"));
  assert.ok(!r.ok);
  assert.match(r.erro, /respondeu 503/);
  assert.equal(lerConfig(db, "indice_reajuste_pct"), 6.17, "percentual não muda");
  const salvo = lerConfig(db, "indices_bcb")!;
  assert.equal(salvo.indices.IPCA.pct, 6.17);
  assert.equal(salvo.consultado_em, "2026-11-10T12:00:00.000Z");
  assert.equal(salvo.erro, "o Banco Central respondeu 503");

  // sem rede
  const semRede = (async () => { throw new TypeError("fetch failed"); }) as unknown as typeof fetch;
  const r3 = await atualizarIndices(db, semRede);
  assert.ok(!r3.ok && r3.erro === "sem conexão com o Banco Central");

  // uma série veio quebrada: não grava nenhuma
  const meia = bcbFalso({ 433: serie(doze(1)), 188: [{ data: "01/11/2026" }], 189: serie(doze(1)) });
  assert.ok(!(await atualizarIndices(db, meia.f)).ok);
  assert.equal(lerConfig(db, "indices_bcb")!.indices.IPCA.pct, 6.17);
});
