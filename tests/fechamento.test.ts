import { test } from "node:test";
import assert from "node:assert/strict";
import { abrirBanco } from "../src/lib/db.ts";
import { assinar, processarWebhook, sincronizar } from "../src/lib/integracoes.ts";
import type { Sistema } from "../src/lib/financeiro.ts";
import { confirmarGuias, guiasParaConferir } from "../src/lib/guias.ts";
import { entregaDa, fechamentoDoMes, marcarEtapa, registrarEnvioGuia, reciboDa } from "../src/lib/fechamento.ts";
import { mudarStatus } from "../src/lib/obrigacoes.ts";
import { MIGRACOES_REVERSIVEIS, desfazerMigracao, aplicarMigracoes } from "../src/lib/migracoes.ts";
import { pdfDeMarkdown } from "../src/lib/pdf-simples.ts";

const HOJE = "2026-12-19";
const LINHA_DAS = "85860000001-2 23450328001-9 23456789012-8 34567890123-5";
const b64 = (t: string) => Buffer.from(pdfDeMarkdown(t)).toString("base64");

function preparar() {
  const db = abrirBanco(":memory:");
  db.prepare("UPDATE sistemas SET webhook_secret='cz', api_url='http://cz/api' WHERE slug='contabil'").run();
  db.prepare("UPDATE sistemas SET webhook_secret='pt' WHERE slug='portal'").run();
  const cz = db.prepare("SELECT * FROM sistemas WHERE slug='contabil'").get() as unknown as Sistema;
  const portal = db.prepare("SELECT * FROM sistemas WHERE slug='portal'").get() as unknown as Sistema;
  const cli = Number(db.prepare(`INSERT INTO clientes (nome, documento) VALUES ('Padaria Bom Pão', '12345678000195')`).run().lastInsertRowid);
  const tipo = (s: string) => (db.prepare(`SELECT id FROM obrigacoes_tipos WHERE sigla = ?`).get(s) as { id: number }).id;
  const das = Number(db.prepare(`INSERT INTO obrigacoes (cliente_id, tipo_id, competencia, prazo) VALUES (?, ?, '2026-11', '2026-12-20')`).run(cli, tipo("PGDAS-D")).lastInsertRowid);
  const folha = Number(db.prepare(`INSERT INTO obrigacoes (cliente_id, tipo_id, competencia, prazo) VALUES (?, ?, '2026-11', '2026-12-05')`).run(cli, tipo("Folha")).lastInsertRowid);
  const dt = Number(db.prepare(`INSERT INTO documentos_tipos (nome) VALUES ('Extrato')`).run().lastInsertRowid);
  db.prepare(`INSERT INTO documentos_itens (cliente_id, tipo_id, mes, referencia) VALUES (?, ?, '2026-12', '2026-11')`).run(cli, dt);
  const ev = (s: Sistema, segredo: string, eventos: unknown[]) => { const c = JSON.stringify({ eventos }); return processarWebhook(db, s, c, assinar(segredo, c)); };
  return { db, cz, portal, cli, das, folha, czEv: (e: unknown[]) => ev(cz, "cz", e), ptEv: (e: unknown[]) => ev(portal, "pt", e) };
}

test("Cz: pronta, guia, entregue com recibo e o Fechamento andando", () => {
  const { db, cli, das, folha, czEv, ptEv } = preparar();
  let [l] = fechamentoDoMes(db, "2026-12", HOJE);
  assert.deepEqual([l.atual, l.dias, l.travado], ["documentos", 18, true]);

  assert.equal(czEv([{ evento: "fechamento.etapa", dados: { documento: "12.345.678/0001-95", competencia: "2026-11", etapa: "lancado", em: "2026-12-10" } }]).status, 200);
  [l] = fechamentoDoMes(db, "2026-12", HOJE);
  assert.deepEqual([l.etapas[0].estado, l.atual, l.dias], ["feito", "apurado", 9]); // lançado puxa "documentos"

  const r = czEv([
    { evento: "obrigacao.pronta", dados: { documento: "12345678000195", obrigacao: "pgdas-d", competencia: "2026-11", arquivo: "pgdas-112026.txt" } },
    { evento: "guia.gerada", dados: { documento: "12345678000195", tipo: "DAS", competencia: "2026-11", valor: "123,45", vencimento: "2026-12-22",
      linha_digitavel: LINHA_DAS, pdf: { nome: "DAS-112026.pdf", base64: b64("Documento de Arrecadação do Simples Nacional") } } },
  ]);
  assert.equal(r.status, 200, JSON.stringify(r));
  assert.equal((db.prepare(`SELECT status FROM obrigacoes WHERE id = ?`).get(das) as { status: string }).status, "andamento");
  assert.equal(entregaDa(db, das)?.situacao, "pronta");
  const [g] = guiasParaConferir(db);
  assert.deepEqual([g.cliente_id, g.obrigacao_id, g.valor_centavos, g.linha_digitavel, g.status], [cli, das, 12345, LINHA_DAS, "conferir"]);
  assert.match(g.avisos.join(), /Cz Sistemas/);
  // o log não guarda o PDF
  const log = (db.prepare(`SELECT payload FROM eventos_integracao WHERE tipo = 'guia.gerada'`).get() as { payload: string }).payload;
  assert.match(log, /\[\d+ KB\]/);
  assert.ok(!log.includes("JVBERi"));
  // reenviar a mesma guia não duplica
  czEv([{ evento: "guia.gerada", dados: { documento: "12345678000195", pdf: { nome: "DAS-112026.pdf", base64: b64("Documento de Arrecadação do Simples Nacional") } } }]);
  assert.equal(guiasParaConferir(db).length, 1);
  // só o sistema contábil manda esses eventos
  assert.match(JSON.stringify(ptEv([{ evento: "obrigacao.pronta", dados: { documento: "12345678000195", obrigacao: "PGDAS-D", competencia: "2026-11" } }])), /só é aceito do sistema contábil/);

  marcarEtapa(db, cli, "2026-11", "apurado", "2026-12-12", "manual", "ana");
  [l] = fechamentoDoMes(db, "2026-12", HOJE);
  assert.equal(l.atual, "guias");
  assert.match(l.etapas[3].detalhe ?? "", /PGDAS-D/);
  confirmarGuias(db, [{ id: g.id, cliente_id: cli, tipo: "DAS", competencia: "2026-11", valor_centavos: 12345, vencimento: "2026-12-22", linha_digitavel: LINHA_DAS, obrigacao_id: das }], "ana", HOJE);
  [l] = fechamentoDoMes(db, "2026-12", HOJE);
  assert.equal(l.atual, "enviadas");
  registrarEnvioGuia(db, g.id, "manual", "ana");
  [l] = fechamentoDoMes(db, "2026-12", HOJE);
  assert.equal(l.atual, "concluido");

  // entregue: exige recibo; com recibo conclui e guarda o PDF
  assert.match(JSON.stringify(czEv([{ evento: "obrigacao.entregue", dados: { documento: "12345678000195", obrigacao: "PGDAS-D", competencia: "2026-11" } }])), /recibo/);
  assert.match(JSON.stringify(czEv([{ evento: "obrigacao.entregue", dados: { documento: "12345678000195", obrigacao: "DEFIS", competencia: "2026-11", recibo: "1" } }])), /não existe/);
  assert.equal(czEv([{ evento: "obrigacao.entregue", dados: { documento: "12345678000195", obrigacao: "PGDAS-D", competencia: "2026-11", recibo: "07.20.26334.1234567-8",
    entregue_em: "2026-12-15", recibo_pdf: { nome: "recibo.pdf", base64: b64("Recibo de entrega") } } }]).status, 200);
  const o = db.prepare(`SELECT status, concluida_por, concluida_em FROM obrigacoes WHERE id = ?`).get(das) as Record<string, string>;
  assert.deepEqual({ ...o }, { status: "concluida", concluida_por: "Cz Sistemas (recibo)", concluida_em: "2026-12-15" });
  assert.equal(entregaDa(db, das)?.recibo, "07.20.26334.1234567-8");
  assert.ok(reciboDa(db, das));
  // "pronta" depois de entregue não volta atrás
  czEv([{ evento: "obrigacao.pronta", dados: { documento: "12345678000195", obrigacao: "PGDAS-D", competencia: "2026-11" } }]);
  assert.equal(entregaDa(db, das)?.situacao, "entregue");
  // a folha (manual) fecha o mês
  mudarStatus(db, folha, "concluida", "ana");
  [l] = fechamentoDoMes(db, "2026-12", HOJE);
  assert.deepEqual([l.atual, l.travado], [null, false]);
});

test("Cz: leitura pela Central (GET /central/andamento) e cliente pelo id do Cz", async () => {
  const { db, cz, das } = preparar();
  db.prepare(`UPDATE clientes SET sistema_origem_id = ?, externo_id = 'C9'`).run(cz.id);
  const dados: Record<string, unknown[]> = {
    clientes: [], assinaturas: [], faturas: [],
    andamento: [{ evento: "obrigacao.pronta", dados: { cliente_id: "C9", obrigacao: "PGDAS-D", competencia: "2026-11" } }, { evento: "cliente.upsert", dados: {} }],
  };
  const f = async (url: string) => (url.includes("/despesas") ? new Response("", { status: 404 }) : new Response(JSON.stringify({ data: dados[url.split("/central/")[1]] })));
  const r = await sincronizar(db, cz, f);
  assert.deepEqual(r.contagem.andamento, { ok: 1, erro: 1 });
  assert.equal(entregaDa(db, das)?.situacao, "pronta");
});

test("fechamento: migração 018 desfaz e refaz", () => {
  const db = abrirBanco(":memory:");
  desfazerMigracao(db, "018-fechamento");
  assert.equal(db.prepare(`SELECT name FROM sqlite_master WHERE name = 'fechamento_etapas'`).get(), undefined);
  aplicarMigracoes(db, MIGRACOES_REVERSIVEIS);
  assert.ok(db.prepare(`SELECT name FROM sqlite_master WHERE name = 'guias_envios'`).get());
});

test("Fechamento: só itens anuais não cobram lançado/apurado; travado amarelo de 5 a 9 dias e vermelho a partir de 10", () => {
  const db = abrirBanco(":memory:");
  const cli = Number(db.prepare(`INSERT INTO clientes (nome) VALUES ('Só Anual')`).run().lastInsertRowid);
  const anual = Number(db.prepare(`INSERT INTO obrigacoes_tipos (sigla, nome, periodicidade) VALUES ('DEFIS-T', 'Declaração anual', 'anual')`).run().lastInsertRowid);
  db.prepare(`INSERT INTO obrigacoes (cliente_id, tipo_id, competencia, prazo) VALUES (?, ?, '2026-11', '2026-12-28')`).run(cli, anual);
  let [l] = fechamentoDoMes(db, "2026-12", "2026-12-07");
  assert.deepEqual(l.etapas.map((e) => e.estado), ["na", "na", "na", "na", "na", "falta"]);
  assert.equal(l.atual, "concluido");
  assert.deepEqual([l.dias, l.travado, l.grave], [6, true, false]);
  [l] = fechamentoDoMes(db, "2026-12", "2026-12-11");
  assert.deepEqual([l.dias, l.travado, l.grave], [10, true, true]);
  [l] = fechamentoDoMes(db, "2026-12", "2026-12-04");
  assert.deepEqual([l.travado, l.grave], [false, false]);
  // marcado à mão continua valendo mesmo sem rotina mensal
  marcarEtapa(db, cli, "2026-11", "lancado", "2026-12-03", "manual", null);
  [l] = fechamentoDoMes(db, "2026-12", "2026-12-04");
  assert.equal(l.etapas[1].estado, "feito");
});
