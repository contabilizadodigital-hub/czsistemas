import { test } from "node:test";
import assert from "node:assert/strict";
import { abrirBanco } from "../src/lib/db.ts";
import { gravarConfig } from "../src/lib/config.ts";
import { buscarCrescimento, lerCrescimento, mostrarMetricasDoSite, painelLigado, sincronizarPainel } from "../src/lib/crescimento.ts";
import { gruposMenu } from "../src/lib/menu-grupos.ts";

const comSite = () => {
  const db = abrirBanco(":memory:");
  db.prepare("UPDATE sistemas SET api_url='https://site.test/api/central.php?sistema=portal&recurso={recurso}', api_token='t' WHERE slug='portal'").run();
  return db;
};
const menu = (site: boolean) => gruposMenu({ pode: () => true, fiscal: false, site, conversas: true, cont: { obrigacoes: 0, cobranca: 0, notas: 0 } })
  .find((g) => g.id === "marketing")!.abas.map((a) => a.rot);
const site404 = async () => new Response("<html>Not Found</html>", { status: 404 });

test("painel de marketing vem desligado: não consulta o site, não dá erro, e não vai para o log", async () => {
  const db = comSite();
  let idas = 0; const log: string[] = [];
  const f = async () => { idas++; return site404(); };
  assert.equal(painelLigado(db), false);
  await sincronizarPainel(db, f, (m) => log.push(m));
  assert.equal((await buscarCrescimento(db, "30d", f)).erro, null);
  assert.equal((await lerCrescimento(db)).erro, null);
  assert.equal(idas, 0);
  assert.deepEqual(log, []);
  assert.equal((db.prepare("SELECT COUNT(*) n FROM eventos_integracao").get() as { n: number }).n, 0);
  assert.equal(mostrarMetricasDoSite(db), true); // a tela agora usa o contador do próprio site
  assert.deepEqual(menu(false), ["Análise", "Guia", "Origem dos clientes"]);
});

test("ligado e com 404: diz que falta instalar e registra o mesmo erro uma vez só", async () => {
  const db = comSite();
  gravarConfig(db, "painel_marketing", true);
  assert.equal(mostrarMetricasDoSite(db), true);
  assert.deepEqual(menu(true), ["Análise", "Guia", "Métricas do site", "Origem dos clientes"]);
  const r = await buscarCrescimento(db, "30d", site404);
  assert.equal(r.semPainel, true);
  assert.match(r.erro!, /não está em https:\/\/site\.test\/painel\/ \(HTTP 404\)/);
  const log: string[] = [];
  for (let i = 0; i < 3; i++) await sincronizarPainel(db, site404, (m) => log.push(m));
  assert.equal(log.length, 1);
  await sincronizarPainel(db, async () => new Response("erro", { status: 500 }), (m) => log.push(m));
  assert.equal(log.length, 2);
});

test("ligado e respondendo: guarda a cópia; ao desligar, para de usar e não apaga", async () => {
  const db = comSite();
  gravarConfig(db, "painel_marketing", true);
  const r = await buscarCrescimento(db, "30d", async () => Response.json({ versao: 1, atual: {} }));
  assert.equal(r.erro, null);
  assert.equal((await lerCrescimento(db)).dados?.versao, 1);
  gravarConfig(db, "painel_marketing", false);
  assert.equal((await lerCrescimento(db)).dados, null);
  assert.equal((db.prepare("SELECT COUNT(*) n FROM crescimento_cache").get() as { n: number }).n, 1);
});

test("ligado sem site conectado: não aparece no menu", () => {
  const db = abrirBanco(":memory:");
  gravarConfig(db, "painel_marketing", true);
  assert.equal(mostrarMetricasDoSite(db), false);
});
