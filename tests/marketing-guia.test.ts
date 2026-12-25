import { test } from "node:test";
import assert from "node:assert/strict";
import { abrirBanco } from "../src/lib/db.ts";
import { arteSvg, ideiasArtigo, lerMetricas, marcarPostado, prazosProximos, proximasPostagens } from "../src/lib/marketing-guia.ts";
import { abaAtual, gruposMenu } from "../src/lib/menu-grupos.ts";
import type { Snapshot } from "../src/lib/crescimento.ts";

test("menu enxuto: 8 itens e cada tela antiga continua alcançável por uma aba", () => {
  const g = gruposMenu({ pode: () => true, fiscal: true, site: true, conversas: true, cont: { obrigacoes: 2, cobranca: 1, notas: 1 } });
  assert.deepEqual(g.map((x) => x.rot), ["Painel", "Clientes", "Rotina", "Financeiro", "Vendas", "Marketing", "Análises", "Configurações"]);
  const todas = g.flatMap((x) => x.abas.map((a) => a.href));
  for (const r of ["/clientes", "/obrigacoes", "/documentos", "/faturamento", "/cobranca", "/conciliacao", "/despesas", "/nfse",
    "/oportunidades/sugestoes", "/oportunidades/propostas", "/oportunidades/avulsos", "/whatsapp/fechados",
    "/relacionamento/risco", "/relacionamento/indicacoes", "/relacionamento/satisfacao", "/relacionamento/pedidos",
    "/marketing/crescimento", "/marketing/origem", "/analises/projecao", "/analises/dre", "/analises/rentabilidade", "/analises/reajuste",
    "/integracoes", "/configuracoes", "/usuarios"]) assert.ok(todas.includes(r), r);
  assert.equal(g.find((x) => x.id === "financeiro")!.cont, 2);
  assert.equal(abaAtual(g, "/relacionamento/risco")!.grupo.id, "clientes");
  assert.equal(abaAtual(g, "/clientes")!.aba.href, "/clientes");
  assert.equal(abaAtual(g, "/")!.grupo.id, "painel");
});

test("menu enxuto: integração não ligada não aparece; sem permissão o item some", () => {
  const g = gruposMenu({ pode: (p) => p !== "financeiro.ver", fiscal: false, site: false, conversas: false, cont: { obrigacoes: 0, cobranca: 0, notas: 0 } });
  const todas = g.flatMap((x) => x.abas.map((a) => a.href));
  assert.ok(!todas.includes("/nfse") && !todas.includes("/whatsapp/fechados") && !todas.includes("/marketing/crescimento"));
  assert.ok(!g.some((x) => x.id === "financeiro" || x.id === "marketing"));
  assert.equal(g[0].rot, "Início");
});

test("guia: lembretes saem dos prazos reais, 3 dias antes, e marcar postado some da lista", () => {
  const db = abrirBanco(":memory:");
  const p = prazosProximos(db, "2026-12-01", 30);
  assert.ok(p.some((x) => x.sigla === "PGDAS-D" && x.prazo === "2026-12-21"), JSON.stringify(p.slice(0, 5)));
  const posts = proximasPostagens(db, "2026-12-01", "Escritório X", null);
  const dia20 = posts.find((x) => x.chave.startsWith("prazo:2026-12-21"))!;
  assert.equal(dia20.data, "2026-12-18");
  assert.match(dia20.legenda, /21\/12\/2026/);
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

test("contratos: vigência, renovação, vencido, sem data e aniversário", async () => {
  const { situacaoContrato, somarMesesData, mesesEntre, proximoAniversario } = await import("../src/lib/contratos.ts");
  assert.equal(somarMesesData("2026-01-31", 1), "2026-02-28");
  assert.equal(somarMesesData("2027-12-15", 3), "2028-03-15");
  assert.equal(mesesEntre("2025-03-10", "2026-03-09"), 11);
  assert.equal(mesesEntre("2025-03-10", "2026-03-10"), 12);
  assert.equal(proximoAniversario("2024-03-10", "2026-12-22"), "2027-03-10");
  assert.equal(proximoAniversario("2024-12-22", "2026-12-22"), "2026-12-22");
  const b = { inicio: "2025-01-10", fim: null, status: "ativa", contrato_data: "2025-01-10", vigencia_meses: 12, renova_auto: 1 };
  assert.deepEqual([situacaoContrato(b, "2026-12-22").rot, situacaoContrato(b, "2026-12-22").venceEm], ["Renova em 19 dias", "2027-01-10"]);
  assert.equal(situacaoContrato({ ...b, renova_auto: 0 }, "2026-12-22").tom, "bad");
  assert.equal(situacaoContrato({ ...b, renova_auto: 0 }, "2025-12-01").rot, "Vence em 40 dias");
  assert.equal(situacaoContrato({ ...b, vigencia_meses: null }, "2026-12-22").rot, "Prazo indeterminado");
  assert.equal(situacaoContrato({ ...b, vigencia_meses: null, contrato_data: null }, "2026-12-22").atencao, true);
  assert.equal(situacaoContrato({ ...b, status: "cancelada" }, "2026-12-22").tom, "inativo");
});

test("contratos: migração 025 e conversão da proposta gravam a data do contrato", async () => {
  const { listarContratos, resumoContratos } = await import("../src/lib/contratos.ts");
  const db = abrirBanco(":memory:");
  const sis = (db.prepare("SELECT id FROM sistemas WHERE area='escritorio' LIMIT 1").get() as { id: number }).id;
  const cli = Number(db.prepare("INSERT INTO clientes (nome) VALUES ('Padaria')").run().lastInsertRowid);
  db.prepare("INSERT INTO assinaturas (cliente_id, sistema_id, plano, valor_centavos, ciclo, inicio, vigencia_meses, contrato_data) VALUES (?, ?, 'Plano', 30000, 'trimestral', '2025-06-01', 12, '2025-05-28')").run(cli, sis);
  const l = listarContratos(db, "2026-12-22");
  assert.equal(l[0].mensal_centavos, 10000);
  assert.equal(l[0].meses_casa, 18);
  const r = resumoContratos(l);
  assert.equal(r.mrr, 10000);
  assert.equal(r.semData, 0);
});

test("análise: funil com taxas, vermelho no que está ruim, nota e saldo", async () => {
  const { analisar, notaGeral } = await import("../src/lib/analise-crescimento.ts");
  const num = (o: Record<string, number>) => ({ seg_ig: 0, seg_tt: 0, alcance_ig: 0, views_tt: 0, interacoes: 0, visitas_perfil: 0, cliques_bio: 0, wa: 0, sessoes: 0,
    usuarios_novos: 0, busca_cliques: 0, busca_impr: 0, busca_pos: 0, gmb_impr: 0, gmb_acoes: 0, ads_gasto: 0, ads_leads: 0, ads_cliques: 0, ads_cpl: 0, novos_posts: 0, ...o });
  const snap = { periodo: { nome: "Últimos 30 dias", de: "2026-11-22", ate: "2026-12-21" }, atual: num({ alcance_ig: 4000, sessoes: 1000, wa: 5, novos_posts: 3, ads_gasto: 200, ads_leads: 0 }),
    anterior: num({ alcance_ig: 10000, sessoes: 1100, wa: 20, novos_posts: 10 }), diagnostico: [{ area: "Site", nota: 3, itens: [{ nome: "Velocidade", status: "ruim", valor: "8s", porque: "lento", acao: "Comprimir" }] }] } as never;
  const local = { propostasCriadas: 6, propostasAceitas: 1, propostasRecusadas: 5, propostasSemResposta: 2, novos: { clientes: 1, mrr: 30000 }, perdidos: { clientes: 2, mrr: 50000 }, ticketMedio: 40000 };
  const origem = { canais: [{ chave: "meta_ads", canal: "meta_ads", leads: 8, avancaram: 2, fechados: 0, perdidos: 3, cadastrados: 0, receitaMensal: 0, receitaEstimada: 0, diasAteFechar: null },
    { chave: "instagram", canal: "instagram", leads: 12, avancaram: 6, fechados: 3, perdidos: 1, cadastrados: 3, receitaMensal: 90000, receitaEstimada: 0, diasAteFechar: 9 }],
    total: { leads: 20, avancaram: 8, fechados: 3, perdidos: 4, cadastrados: 3, receitaMensal: 90000, receitaEstimada: 0 }, semOrigem: 0 };
  // visitas e cliques vêm do contador do site, não do painel
  const v = (entradas: number, whatsapp: number) => ({ views: 0, entradas, whatsapp, telefone: 0, contratar: 0, calculadora: 0 });
  const a = analisar({ snap, origem: origem as never, local, visitas: { atual: v(1000, 5), anterior: v(1100, 20) } });
  assert.deepEqual(a.funil.map((e) => e.valor), [4000, 1000, 5, 20, 6, 3]);
  assert.equal(a.funil[1].taxa, 0.25);
  assert.equal(a.funil[5].taxa, 0.5);
  const t = a.alertas.map((x) => `${x.nivel}:${x.titulo}`);
  for (const esperado of ["bad:Alcance no Instagram caiu 60%", "bad:Cliques no WhatsApp caíram 75%", "bad:O site quase não leva ao WhatsApp (0,5%)", "warn:Poucos posts (3)",
    "bad:Anúncio gastando sem trazer contato", "bad:Velocidade", "bad:Propostas quase não fecham (16,7%)",
    "warn:2 propostas sem resposta há mais de 5 dias", "bad:O escritório encolheu no período"]) assert.ok(t.includes(esperado), `${esperado}\n${t.join("\n")}`);
  assert.ok(!t.some((x) => x.includes("Visitas ao site")), "queda de 9% não é alerta");
  assert.equal(a.alertas[0].nivel, "bad");
  assert.equal(a.saldo.mrr, -20000);
  // o custo por canal só existia no ZapFlow; o gasto total com anúncios continua vindo do site
  assert.ok(a.canais.some((c) => c.canal.startsWith("Meta")));
  assert.equal(a.nota, notaGeral(a.alertas));
  assert.equal(notaGeral([]), 10);
});

test("análise: sem site e sem WhatsApp, funciona só com propostas e contratos", async () => {
  const { analisar, dadosLocais } = await import("../src/lib/analise-crescimento.ts");
  const db = abrirBanco(":memory:");
  const local = dadosLocais(db, "2026-11-22", "2026-12-21", "2026-12-22");
  const a = analisar({ snap: null, origem: null, local });
  assert.equal(a.funil[0].valor, null);
  assert.equal(a.funil[4].valor, 0);
  assert.ok(a.alertas.some((x) => x.titulo === "Nenhum cliente novo no período"));
});
