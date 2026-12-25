import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { spawn, spawnSync } from "node:child_process";
import { DatabaseSync } from "node:sqlite";
import { abrirBanco } from "../src/lib/db.ts";
import { lerAnalise } from "../src/lib/analise-crescimento.ts";
import { gravarConfig } from "../src/lib/config.ts";
import { sincronizar } from "../src/lib/integracoes.ts";
import { desfazerMigracao, aplicarMigracoes } from "../src/lib/migracoes.ts";
import { hoje } from "../src/lib/util.ts";
import { detalheVisitas, estadoVisitas, FALTA_ARQUIVO, periodoDe, resumoVisitas, serieDias, sincronizarVisitas, somarDias, totais } from "../src/lib/visitas-site.ts";

const H = "2026-12-25";
type D = { dia: string; views?: number; entradas?: number; whatsapp?: number };
const comSite = (url = "https://site.test/api/central.php?sistema=portal&recurso={recurso}", token = "t") => {
  const db = abrirBanco(":memory:");
  db.prepare("UPDATE sistemas SET api_url=?, api_token=? WHERE slug='portal'").run(url, token);
  return db;
};
/** Site de mentira: responde só os dias pedidos e anota os pedidos. */
const site = (dias: D[], desde: string | null, idas: string[] = []) => async (u: string) => {
  const q = new URL(u).searchParams, de = q.get("de")!, ate = q.get("ate")!;
  idas.push(`${de}..${ate}`);
  return Response.json({ data: { de, ate, desde, por_dia: dias.filter((d) => d.dia >= de && d.dia <= ate), paginas: [{ pagina: "/mei", views: 20, entradas: 9, whatsapp: 2 }], origens: [{ origem: "google", n: 10 }], botoes: [{ botao: "Falar agora", pagina: "/mei", n: 2 }] } });
};
const erros = (db: ReturnType<typeof comSite>) => (db.prepare("SELECT mensagem FROM eventos_integracao WHERE tipo='visitas'").all() as { mensagem: string }[]).map((x) => x.mensagem);

test("visitas: 400 dias na primeira vez, 7 depois; repetir troca os dias, não soma", async () => {
  const db = comSite(), idas: string[] = [];
  const dias: D[] = [{ dia: "2026-12-10", entradas: 5, views: 9 }, { dia: "2026-12-24", entradas: 7, views: 20, whatsapp: 2 }, { dia: H, entradas: 1, views: 1 }];
  for (let i = 0; i < 3; i++) assert.deepEqual(await sincronizarVisitas(db, site(dias, "2026-07-10", idas), H), { feito: true, erro: null });
  assert.deepEqual(idas, ["2025-11-21..2026-12-25", "2026-12-19..2026-12-25", "2026-12-19..2026-12-25"]);
  assert.equal(totais(db, "2026-12-01", H)!.entradas, 13);
  // o dia mudou no site (mais visitas hoje, um dia apagado): vale o que o site diz agora
  await sincronizarVisitas(db, site([{ dia: H, entradas: 4, views: 6 }], "2026-07-10"), H);
  assert.equal(totais(db, "2026-12-01", H)!.entradas, 9);
  // Central parada por 20 dias: busca desde o último dia lido, sem deixar buraco
  await sincronizarVisitas(db, site(dias, "2026-07-10", idas), "2027-01-14");
  assert.equal(idas.at(-1), "2026-12-25..2027-01-14");
});

test("visitas: zero é diferente de sem dados, e só compara com o anterior inteiro depois do começo", async () => {
  const db = comSite();
  assert.equal(totais(db, "2026-12-01", H), null);
  await sincronizarVisitas(db, site([{ dia: "2026-11-20", entradas: 3, views: 3 }, { dia: "2026-12-20", entradas: 8, views: 10 }], "2026-11-20"), H);
  assert.equal(totais(db, "2026-11-25", "2026-12-01")!.entradas, 0, "depois de desde, sem linha = zero");
  assert.equal(totais(db, "2026-10-01", "2026-11-19"), null, "antes de desde = sem dados");
  assert.equal(totais(db, "2026-12-26", "2026-12-30"), null, "ainda não lido = sem dados");
  assert.equal(serieDias(db, "2026-11-18", "2026-11-22")[0].dia, "2026-11-20");
  assert.equal(serieDias(db, "2026-11-18", "2026-11-22").length, 3);
  assert.equal(resumoVisitas(db, "7d", H).anterior!.entradas, 0);
  assert.equal(resumoVisitas(db, "30d", H).atual!.entradas, 8);
  assert.equal(resumoVisitas(db, "30d", H).anterior, null, "o anterior começa antes de desde");
  // sem sincronizar há 2 dias: o período ainda não está completo, então não compara
  assert.equal(resumoVisitas(db, "7d", "2026-12-27").anterior, null);
});

test("visitas: contador sem nenhum registro ou zerado no Portal é sem dados", async () => {
  const db = comSite();
  await sincronizarVisitas(db, site([], null), H);
  assert.equal(estadoVisitas(db).erro, null);
  assert.equal(resumoVisitas(db, "30d", H).atual, null);
  const outro = comSite();
  await sincronizarVisitas(outro, site([{ dia: "2026-12-01", entradas: 50 }], "2026-12-01"), H);
  await sincronizarVisitas(outro, site([{ dia: H, entradas: 2 }], H), H);
  assert.equal(resumoVisitas(outro, "30d", H).atual!.entradas, 2, "os dias de antes de zerar não contam mais");
});

test("visitas: períodos iguais aos do admin e virada do dia em Brasília", () => {
  const p = (k: string, h = H) => { const x = periodoDe(k, h); return [x.de, x.ate, x.deAnt, x.ateAnt]; };
  assert.deepEqual(p("7d"), ["2026-12-19", H, "2026-12-12", "2026-12-18"]);
  assert.deepEqual(p("30d"), ["2026-11-26", H, "2026-10-27", "2026-11-25"]);
  assert.deepEqual(p("mes"), ["2026-12-01", H, "2026-11-01", "2026-11-25"]);
  assert.deepEqual(p("mes_ant"), ["2026-11-01", "2026-11-30", "2026-10-01", "2026-10-31"]);
  assert.deepEqual(p("mes", "2026-03-31"), ["2026-03-01", "2026-03-31", "2026-02-01", "2026-02-28"]);
  assert.equal(periodoDe("constructor", H).p, "30d");
  assert.equal(hoje(new Date("2026-12-26T02:59:00Z")), H);
  assert.equal(hoje(new Date("2026-12-26T03:00:00Z")), "2026-12-26");
  assert.equal(somarDias("2026-12-31", 1), "2027-01-01");
});

test("visitas: falha mantém os números, registra o erro uma vez e não trava a sincronização do Portal", async () => {
  const db = comSite();
  await sincronizarVisitas(db, site([{ dia: H, entradas: 4 }], "2026-12-01"), H);
  const velho = async () => Response.json({ error: "Recurso não disponível" }, { status: 404 });
  for (let i = 0; i < 3; i++) assert.equal((await sincronizarVisitas(db, velho, H)).erro, FALTA_ARQUIVO);
  assert.deepEqual(erros(db), ["Visitas do site: Falta atualizar o arquivo do site"]);
  assert.equal(resumoVisitas(db, "7d", H).atual!.entradas, 4);
  assert.equal((await sincronizarVisitas(db, async () => { throw new TypeError("fetch failed"); }, H)).erro, "O site não respondeu");
  assert.match((await sincronizarVisitas(db, async () => new Response("<html>"), H)).erro!, /formato inesperado/);
  // clientes, faturas e despesas entram do mesmo jeito com o site respondendo 404 às visitas
  const f = async (u: string) => u.includes("recurso=clientes") ? Response.json({ data: [{ id: "1", nome: "Cliente fictício" }] }) : u.includes("visitas") ? velho() : Response.json({ data: [] });
  const s = db.prepare("SELECT * FROM sistemas WHERE slug='portal'").get() as never;
  assert.equal((await sincronizar(db, s, f)).erros.length, 0);
  assert.equal((await sincronizarVisitas(db, f, H)).erro, FALTA_ARQUIVO);
  assert.equal((db.prepare("SELECT COUNT(*) n FROM clientes").get() as { n: number }).n, 1);
  await sincronizarVisitas(db, site([], "2026-12-01"), H);
  assert.equal(estadoVisitas(db).erro, null);
});

test("visitas: listas guardadas por período; falhou, mostra a última cópia com o erro", async () => {
  const db = comSite(), idas: string[] = [], f = site([{ dia: H, entradas: 4 }], "2026-12-01", idas);
  const d = await detalheVisitas(db, "7d", { f, hojeISO: H });
  assert.equal(d.listas!.paginas[0].pagina, "/mei");
  assert.deepEqual(idas, ["2025-11-21..2026-12-25", "2026-12-19..2026-12-25"], "a primeira abertura traz o histórico antes");
  await detalheVisitas(db, "7d", { f, hojeISO: H });
  assert.equal(idas.length, 2, "cópia recente não consulta de novo");
  await detalheVisitas(db, "mes", { f, hojeISO: H });
  assert.equal((db.prepare("SELECT COUNT(*) n FROM visitas_periodo").get() as { n: number }).n, 2);
  const falhou = await detalheVisitas(db, "7d", { f: async () => new Response("", { status: 404 }), hojeISO: H, maxMin: 0 });
  assert.equal(falhou.erro, FALTA_ARQUIVO);
  assert.equal(falhou.listas!.botoes[0].n, 2);
});

test("análise: visitas e cliques só do site, sem alcance com o painel desligado; ligado, não soma duas vezes", async () => {
  const db = comSite();
  await sincronizarVisitas(db, site([{ dia: "2026-12-05", entradas: 100, views: 300, whatsapp: 1 }, { dia: "2026-11-05", entradas: 300, views: 500, whatsapp: 9 }], "2026-07-10"), H);
  const a = await lerAnalise(db, H, "30d");
  assert.deepEqual(a.funil.slice(0, 2).map((e) => [e.rot, e.valor, e.anterior]), [["Visitas ao site", 100, 300], ["Cliques no WhatsApp", 1, 9]]);
  assert.ok(a.alertas.some((x) => x.titulo === "Visitas ao site caíram 66,7%"));
  assert.ok(a.alertas.some((x) => x.titulo.startsWith("O site quase não leva ao WhatsApp")));
  assert.equal(a.temSite, true);
  assert.equal((await lerAnalise(db, H, "mes_ant")).funil[0].valor, 300);
  gravarConfig(db, "painel_marketing", true);
  const num = { alcance_ig: 4000, views_tt: 500, sessoes: 999, wa: 77, novos_posts: 10 };
  db.exec("CREATE TABLE IF NOT EXISTS crescimento_cache (periodo TEXT PRIMARY KEY, json TEXT NOT NULL, buscado_em TEXT NOT NULL DEFAULT (datetime('now')))");
  db.prepare("INSERT INTO crescimento_cache (periodo, json) VALUES ('30d', ?)").run(JSON.stringify({ versao: 1, periodo: { nome: "x", de: "2026-01-01", ate: "2026-01-02" }, atual: num, anterior: num,
    diagnostico: [{ area: "Site e WhatsApp", nota: 0, itens: [{ nome: "Visita → WhatsApp", status: "ruim", valor: "9%", porque: "", acao: "" }] }] }));
  const b = await lerAnalise(db, H, "30d");
  assert.deepEqual(b.funil.slice(0, 3).map((e) => e.valor), [4500, 100, 1]);
  assert.ok(!b.alertas.some((x) => x.titulo === "Visita → WhatsApp"));
});

test("visitas: a migração só cria tabelas e volta atrás", () => {
  const db = abrirBanco(":memory:");
  const tabelas = () => (db.prepare("SELECT name FROM sqlite_master WHERE type='table' ORDER BY name").all() as { name: string }[]).map((t) => t.name);
  const com = tabelas();
  assert.deepEqual(desfazerMigracao(db, "031-visitas-do-site"), ["031-visitas-do-site"]);
  assert.deepEqual(com.filter((t) => !tabelas().includes(t)), ["visitas_dia", "visitas_estado", "visitas_periodo"]);
  aplicarMigracoes(db);
  assert.deepEqual(tabelas(), com);
});

const temPhp = spawnSync("php", ["-r", "echo extension_loaded('pdo_sqlite') ? 1 : 0;"], { encoding: "utf8" }).stdout === "1";
test("visitas: central-escritorio.php de verdade, com as contas do admin do Portal", { skip: !temPhp && "sem PHP" }, async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "visitas-")), api = path.join(dir, "api"); fs.mkdirSync(api);
  fs.copyFileSync("site/api/central-escritorio.php", path.join(api, "central-escritorio.php"));
  fs.writeFileSync(path.join(api, "config.php"), `<?php function getDB(){ static $d; if(!$d){ $d = new PDO('sqlite:${dir}/site.db'); $d->setAttribute(PDO::ATTR_ERRMODE, PDO::ERRMODE_EXCEPTION); $d->setAttribute(PDO::ATTR_DEFAULT_FETCH_MODE, PDO::FETCH_ASSOC);} return $d; }`);
  fs.writeFileSync(path.join(api, "central-config.php"), `<?php define('CENTRAL_TOKEN','tok-site-123');`);
  const porta = 8300 + (process.pid % 500), B = `http://127.0.0.1:${porta}/api/central-escritorio.php?sistema=portal&recurso={recurso}`;
  const php = spawn("php", ["-S", `127.0.0.1:${porta}`, "-t", dir], { stdio: "ignore" });
  try {
    for (let i = 0; i < 50; i++) { try { await fetch(B); break; } catch { await new Promise((r) => setTimeout(r, 100)); } }
    const h = hoje(), db = comSite(B, "tok-site-123");
    assert.equal((await sincronizarVisitas(comSite(B, "errado"), fetch, h)).erro, "O site recusou o token");
    assert.match((await sincronizarVisitas(db, fetch, h)).erro!, /ainda não tem o contador/);
    const s = new DatabaseSync(path.join(dir, "site.db"));
    s.exec("CREATE TABLE site_visitas (id INTEGER PRIMARY KEY, dia DATE NOT NULL, hora SMALLINT NOT NULL DEFAULT 0, path VARCHAR(160) NOT NULL, origem VARCHAR(20) NOT NULL, disp VARCHAR(10) NOT NULL, evento VARCHAR(20) NOT NULL DEFAULT 'view', alvo VARCHAR(80) NOT NULL DEFAULT '')");
    await sincronizarVisitas(db, fetch, h);
    assert.equal(resumoVisitas(db, "30d", h).atual, null, "nenhum registro");
    const ins = s.prepare("INSERT INTO site_visitas (dia, path, origem, disp, evento, alvo) VALUES (?, ?, ?, 'celular', ?, ?)");
    for (let i = 0; i < 900; i++) {
      const ev = i % 11 === 0 ? "whatsapp" : i % 17 === 0 ? "calculadora" : "view";
      ins.run(somarDias(h, -((i * 7) % 75)), ["/", "/mei", "/planos"][i % 3], i % 2 ? "interno" : ["google", "direto"][i % 4 ? 1 : 0], ev, ev === "whatsapp" ? "Falar agora" : "");
    }
    await sincronizarVisitas(db, fetch, h); await sincronizarVisitas(db, fetch, h);
    assert.equal(totais(db, somarDias(h, -74), h)!.views, (s.prepare("SELECT COUNT(*) n FROM site_visitas WHERE evento='view'").get() as { n: number }).n, "histórico inteiro, sem somar duas vezes");
    const admin = s.prepare(`SELECT SUM(CASE WHEN evento='view' THEN 1 ELSE 0 END) AS views, SUM(CASE WHEN evento='view' AND origem<>'interno' THEN 1 ELSE 0 END) AS entradas,
      SUM(CASE WHEN evento='whatsapp' THEN 1 ELSE 0 END) AS whatsapp FROM site_visitas WHERE dia BETWEEN ? AND ?`);
    for (const p of ["7d", "30d", "90d", "mes", "mes_ant"]) {
      const d = await detalheVisitas(db, p, { hojeISO: h }), { periodo: x, atual } = resumoVisitas(db, p, h);
      const a = admin.get(x.de, x.ate) as { views: number; entradas: number; whatsapp: number };
      assert.deepEqual([atual!.views, atual!.entradas, atual!.whatsapp], [a.views, a.entradas, a.whatsapp], p);
      assert.equal(d.listas!.origens.reduce((t, o) => t + o.n, 0), a.entradas);
      assert.equal(d.listas!.botoes.reduce((t, o) => t + o.n, 0), a.whatsapp);
    }
    const st = async (q: string) => (await fetch(B.replace("{recurso}", "visitas") + q, { headers: { Authorization: "Bearer tok-site-123" } })).status;
    assert.deepEqual([await st("&de=2026-02-30&ate=2026-03-01"), await st("&de=2026-03-02&ate=2026-03-01"), await st("&de=2024-01-01&ate=2026-03-01"), await st("&de=2026-01-01&ate=2026-03-01")], [400, 400, 400, 200]);
    s.close();
  } finally { php.kill(); fs.rmSync(dir, { recursive: true, force: true }); }
});
