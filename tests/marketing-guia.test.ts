import { test } from "node:test";
import assert from "node:assert/strict";
import { abrirBanco } from "../src/lib/db.ts";
import { arteSvg, ideiasArtigo, lerMetricas, marcarPostado, prazosProximos, proximasPostagens } from "../src/lib/marketing-guia.ts";
import { abaAtual, gruposMenu } from "../src/lib/menu-grupos.ts";
import type { Snapshot } from "../src/lib/crescimento.ts";

test("menu enxuto: 8 itens e cada tela antiga continua alcançável por uma aba", () => {
  const g = gruposMenu({ pode: () => true, fiscal: true, site: true, zap: true, cont: { obrigacoes: 2, cobranca: 1, notas: 1 } });
  assert.deepEqual(g.map((x) => x.rot), ["Painel", "Clientes", "Rotina", "Financeiro", "Vendas", "Marketing", "Análises", "Configurações"]);
  const todas = g.flatMap((x) => x.abas.map((a) => a.href));
  for (const r of ["/clientes", "/obrigacoes", "/documentos", "/faturamento", "/cobranca", "/conciliacao", "/despesas", "/nfse",
    "/oportunidades/sugestoes", "/oportunidades/propostas", "/oportunidades/avulsos", "/oportunidades/fechados",
    "/relacionamento/risco", "/relacionamento/indicacoes", "/relacionamento/satisfacao", "/relacionamento/pedidos",
    "/marketing/crescimento", "/marketing/origem", "/analises/projecao", "/analises/dre", "/analises/rentabilidade", "/analises/reajuste",
    "/integracoes", "/configuracoes", "/usuarios", "/zapflow"]) assert.ok(todas.includes(r), r);
  assert.equal(g.find((x) => x.id === "financeiro")!.cont, 2);
  assert.equal(abaAtual(g, "/relacionamento/risco")!.grupo.id, "clientes");
  assert.equal(abaAtual(g, "/clientes")!.aba.href, "/clientes");
  assert.equal(abaAtual(g, "/")!.grupo.id, "painel");
});

test("menu enxuto: integração não ligada não aparece; sem permissão o item some", () => {
  const g = gruposMenu({ pode: (p) => p !== "financeiro.ver", fiscal: false, site: false, zap: false, cont: { obrigacoes: 0, cobranca: 0, notas: 0 } });
  const todas = g.flatMap((x) => x.abas.map((a) => a.href));
  assert.ok(!todas.includes("/nfse") && !todas.includes("/zapflow") && !todas.includes("/marketing/crescimento"));
  assert.ok(!g.some((x) => x.id === "financeiro" || x.id === "marketing"));
  assert.equal(g[0].rot, "Início");
});

test("guia: lembretes saem dos prazos reais, 3 dias antes, e marcar postado some da lista", () => {
  const db = abrirBanco(":memory:");
  const p = prazosProximos(db, "2026-12-01", 30);
  assert.ok(p.some((x) => x.sigla === "PGDAS-D" && x.prazo === "2026-12-20"), JSON.stringify(p.slice(0, 5)));
  const posts = proximasPostagens(db, "2026-12-01", "Escritório X", null);
  const dia20 = posts.find((x) => x.chave.startsWith("prazo:2026-12-20"))!;
  assert.equal(dia20.data, "2026-12-17");
  assert.match(dia20.legenda, /20\/12\/2026/);
  assert.ok(dia20.legenda.includes("Escritório X"));
  marcarPostado(db, dia20.chave, "instagram", dia20.titulo);
  assert.ok(proximasPostagens(db, "2026-12-01", "Escritório X", null).find((x) => x.chave === dia20.chave)!.postadoEm);
});

test("guia: pautas do site viram posts e artigos; métricas resumidas", () => {
  const db = abrirBanco(":memory:");
  const snap = {
    periodo: { nome: "Últimos 30 dias" }, insights: [{ tipo: "bom", texto: "Mais visitas" }, { tipo: "ruim", texto: "x" }],
    posts: [{ legenda: "A", alcance: 10, views: 0 }, { legenda: "B", alcance: 50, views: 0 }],
    diagnostico: [{ area: "Site", nota: 5, itens: [{ nome: "Velocidade", status: "ruim", valor: "", porque: "lento", acao: "Comprimir imagens" }, { nome: "Ok", status: "bom", valor: "", porque: "", acao: "" }] }],
    pautas: [{ termo: "abrir mei", semente: "mei", novo: true }, { termo: "Abrir MEI", semente: "mei", novo: false }],
    oportunidades: { quase: [{ termo: "contador online", cliques: 1, impr: 100, pos: 11, ctr: 1 }], ctr: [], alta: [] },
    calendario: [{ data: "2026-12-10", titulo: "Como abrir MEI", pauta: "abrir mei" }, { data: "2026-11-01", titulo: "velho", pauta: "x" }],
  } as unknown as Snapshot;
  const posts = proximasPostagens(db, "2026-12-01", "E", snap);
  assert.ok(posts.some((x) => x.origem === "pauta" && x.titulo === "Como abrir MEI"));
  assert.ok(!posts.some((x) => x.titulo === "velho"));
  assert.deepEqual(ideiasArtigo(db, snap).map((a) => a.titulo), ["Abrir mei", "Contador online"]);
  const l = lerMetricas(snap)!;
  assert.deepEqual(l.bons, ["Mais visitas"]);
  assert.equal(l.atencao[0].acao, "Comprimir imagens");
  assert.equal(l.melhorPost!.legenda, "B");
  assert.equal(lerMetricas(null), null);
});

test("arte: SVG escapa o texto", () => {
  const s = arteSvg({ topo: "A", titulo: "<script>", rodape: "x & y" }, "#f00", "E");
  assert.ok(!s.includes("<script>") && s.includes("&lt;script&gt;") && s.includes("x &amp; y"));
});
