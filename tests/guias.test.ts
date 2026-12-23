import { test } from "node:test";
import assert from "node:assert/strict";
import { abrirBanco } from "../src/lib/db.ts";
import { lerBoleto, dataDoFator } from "../src/lib/boleto.ts";
import { confirmarGuias, excluirGuias, guiasConfirmadas, guiasParaConferir, lerGuia, mensagemDaGuia, receberGuia, textoDoPdf } from "../src/lib/guias.ts";
import { MIGRACOES_REVERSIVEIS, desfazerMigracao, aplicarMigracoes } from "../src/lib/migracoes.ts";
import { pdfDeMarkdown } from "../src/lib/pdf-simples.ts";
import { gerarPix } from "../src/lib/pix.ts";

const HOJE = "2026-12-18";
// Arrecadação (segmento 5, órgãos governamentais, identificador 8 = valor em reais, módulo 11), R$ 123,45.
// Conferido com o script da skill boleto-linha-digitavel (scripts/boleto.py): válido.
const LINHA_DAS = "85860000001-2 23450328001-9 23456789012-8 34567890123-5";
const BARRAS_DAS = "85860000001234503280012345678901234567890123";

test("boleto: linhas reais da referência da skill (Itaú e Caixa)", () => {
  const itau = lerBoleto("34191.09008 72564.898723 32408.290008 1 10010000082831", HOJE);
  assert.equal(itau.ok, true);
  assert.equal(itau.valorCentavos, 82831);
  assert.equal(itau.vencimento, "2025-02-23"); // fator 1001 depois do reinício
  assert.equal(itau.barras, "34191100100000828311090072564898723240829000");
  const caixa = lerBoleto("10499.00127 00200.001287 70000.000128 1 10990000016000", HOJE);
  assert.equal(caixa.ok, true);
  assert.equal(caixa.valorCentavos, 16000);
  assert.equal(dataDoFator(0, HOJE), null);
});

test("boleto: arrecadação (guia de tributo), conversão e dígitos errados", () => {
  const a = lerBoleto(LINHA_DAS, HOJE);
  assert.equal(a.ok, true, a.problemas.join());
  assert.equal(a.tipo, "arrecadacao");
  assert.equal(a.barras, BARRAS_DAS);
  assert.equal(a.valorCentavos, 12345);
  assert.equal(a.segmento, "Órgãos governamentais");
  assert.equal(lerBoleto(BARRAS_DAS, HOJE).linha, LINHA_DAS);
  assert.match(lerBoleto(LINHA_DAS.replace(/5$/, "4"), HOJE).problemas.join(), /bloco 4/);
  assert.match(lerBoleto("34191.09008 72564.898723 32408.290008 2 10010000082831", HOJE).problemas.join(), /dígito geral/);
  assert.match(lerBoleto("123", HOJE).problemas.join(), /tem 3 números/);
});

const textoDas = (extra = "") => `Documento de Arrecadação do Simples Nacional
CNPJ Razão Social
12.345.678/0001-95 PADARIA BOM PÃO LTDA
Período de Apuração Data de Vencimento Número do Documento
Novembro/2026 22/12/2026 07.20.26334.1234567-8
Pagar este documento até 22/12/2026
Valor Total do Documento
123,45
${LINHA_DAS.replace(/-/g, " ")}
${extra}`;

test("guias: lê o texto e sugere sem inventar", () => {
  const s = lerGuia(textoDas(), HOJE);
  assert.equal(s.tipo, "DAS");
  assert.deepEqual(s.documentos, ["12345678000195"]);
  assert.equal(s.competencia, "2026-11");
  assert.equal(s.vencimento, "2026-12-22");
  assert.equal(s.valorCentavos, 12345);
  assert.equal(s.linha, LINHA_DAS);
  assert.deepEqual(s.avisos, []);
  // sem nada reconhecível: tudo em branco
  const v = lerGuia("Recibo de entrega\nqualquer coisa", HOJE);
  assert.deepEqual([v.tipo, v.competencia, v.valorCentavos, v.vencimento, v.linha, v.pix], [null, null, null, null, null, null]);
  assert.match(v.avisos.join(), /não achei a linha digitável/);
  // valor impresso diferente do código: avisa e fica o do código
  const d = lerGuia(textoDas().replace("123,45", "124,45"), HOJE);
  assert.equal(d.valorCentavos, 12345);
  assert.match(d.avisos.join(), /valor impresso é diferente/);
});

test("guias: DARF com período em data, MEI, FGTS e Pix quebrado em linhas", () => {
  const darf = lerGuia("Documento de Arrecadação de Receitas Federais\nPeríodo de Apuração 30/11/2026\nData de Vencimento 19/12/2026\nValor Total 1.234,56", HOJE);
  assert.deepEqual([darf.tipo, darf.competencia, darf.vencimento, darf.valorCentavos], ["DARF", "2026-11", "2026-12-19", 123456]);
  assert.equal(lerGuia("DAS - Simples Nacional - MEI (SIMEI)", HOJE).tipo, "DAS-MEI");
  const pix = gerarPix({ chave: "12.345.678/0001-95", nome: "Caixa Economica Federal", cidade: "Brasilia", valorCentavos: 50000, txid: "GFD123" });
  const fgts = lerGuia(`Guia do FGTS Digital\nCompetência 11/2026\nPagar até 20/12/2026\nPix copia e cola\n${pix.slice(0, 50)}\n${pix.slice(50)}`, HOJE);
  assert.deepEqual([fgts.tipo, fgts.competencia, fgts.vencimento, fgts.valorCentavos, fgts.pix], ["FGTS", "2026-11", "2026-12-20", 50000, pix]);
});

test("guias: texto de um PDF de verdade (pdf.js)", async () => {
  const pdf = pdfDeMarkdown(textoDas().split("\n").join("\n\n"));
  const t = await textoDoPdf(pdf);
  assert.match(t, /Simples Nacional/);
  const s = lerGuia(t, HOJE);
  assert.equal(s.linha, LINHA_DAS);
  assert.equal(s.vencimento, "2026-12-22");
  await assert.rejects(textoDoPdf(Buffer.from("não é pdf")), /não é um PDF/);
});

function preparar() {
  const db = abrirBanco(":memory:");
  const cli = Number(db.prepare(`INSERT INTO clientes (nome, documento, telefone) VALUES ('Padaria Bom Pão', '12.345.678/0001-95', '27999990000')`).run().lastInsertRowid);
  const outro = Number(db.prepare(`INSERT INTO clientes (nome, documento) VALUES ('Outro', '11.222.333/0001-81')`).run().lastInsertRowid);
  const tipo = (db.prepare(`SELECT id FROM obrigacoes_tipos WHERE sigla = 'PGDAS-D'`).get() as { id: number }).id;
  const obrig = Number(db.prepare(`INSERT INTO obrigacoes (cliente_id, tipo_id, competencia, prazo) VALUES (?, ?, '2026-11', '2026-12-20')`).run(cli, tipo).lastInsertRowid);
  return { db, cli, outro, obrig };
}

test("guias: envio, conferência em lote e obrigação com guia gerada", async () => {
  const { db, cli, obrig } = preparar();
  const pdf = pdfDeMarkdown(textoDas().split("\n").join("\n\n"));
  const r = await receberGuia(db, { nome: "DAS nov.pdf", pdf }, "ana", HOJE);
  assert.equal(r.ok, true);
  assert.equal((await receberGuia(db, { nome: "de novo.pdf", pdf }, "ana", HOJE)).motivo, "este arquivo já foi enviado");
  const ruim = await receberGuia(db, { nome: "x.pdf", pdf: Buffer.from("texto") }, "ana", HOJE);
  assert.match(ruim.motivo!, /não consegui ler/);

  const [g] = guiasParaConferir(db);
  assert.equal(g.cliente_id, cli);
  assert.equal(g.obrigacao_id, obrig);
  assert.equal(g.obrigacao, "PGDAS-D 2026-11");
  assert.equal(g.valor_centavos, 12345);

  // sem vencimento não confirma; linha errada não confirma
  let c = confirmarGuias(db, [{ ...g, vencimento: null }], "ana", HOJE);
  assert.deepEqual([c.feitas, c.problemas], [0, ["DAS nov.pdf: falta vencimento"]]);
  c = confirmarGuias(db, [{ ...g, linha_digitavel: LINHA_DAS.replace(/5$/, "4") }], "ana", HOJE);
  assert.match(c.problemas[0], /não confere/);
  c = confirmarGuias(db, [g], "ana", HOJE);
  assert.equal(c.feitas, 1);
  assert.equal((db.prepare(`SELECT status FROM obrigacoes WHERE id = ?`).get(obrig) as { status: string }).status, "andamento");
  const [conf] = guiasConfirmadas(db, "2026-12");
  assert.equal(conf.status, "confirmada");
  assert.equal(guiasParaConferir(db).length, 0);
  const msg = mensagemDaGuia(conf, (v) => `R$ ${(v / 100).toFixed(2)}`, (d) => d.split("-").reverse().join("/"));
  assert.match(msg, /Olá, Padaria! Segue a guia DAS \(Simples\) de 11\/2026, no valor de R\$ 123.45, com vencimento em 22\/12\/2026\./);
  assert.match(msg, /85860000001-2/);
  assert.equal(excluirGuias(db, [conf.id]), 1);
});

test("guias: cliente escolhido na ficha e CNPJ de outro cliente", async () => {
  const { db, outro } = preparar();
  const pdf = pdfDeMarkdown(textoDas().split("\n").join("\n\n"));
  await receberGuia(db, { nome: "a.pdf", pdf }, "ana", HOJE, outro);
  const [g] = guiasParaConferir(db);
  assert.equal(g.cliente_id, outro);
  assert.equal(g.obrigacao_id, null);
  assert.match(g.avisos.join(), /não é o deste cliente/);
});

test("guias: migração 015 desfaz e refaz", () => {
  const db = abrirBanco(":memory:");
  desfazerMigracao(db, "015-guias");
  assert.equal(db.prepare(`SELECT name FROM sqlite_master WHERE name = 'guias'`).get(), undefined);
  aplicarMigracoes(db, MIGRACOES_REVERSIVEIS);
  assert.ok(db.prepare(`SELECT name FROM sqlite_master WHERE name = 'guias'`).get());
});

test("guias: o PDF enviado pelo WhatsApp é o guardado, e o envio fica registrado na guia", async () => {
  const { pdfDaGuia } = await import("../src/lib/guias.ts");
  const { registrarEnvioGuia } = await import("../src/lib/fechamento.ts");
  const { db } = preparar();
  const pdf = pdfDeMarkdown(textoDas().split("\n").join("\n\n"));
  const r = await receberGuia(db, { nome: "das.pdf", pdf }, "ana", HOJE);
  assert.ok(Buffer.from(pdfDaGuia(db, r.id!)!.pdf).equals(Buffer.from(pdf)));
  assert.throws(() => registrarEnvioGuia(db, r.id!, "zapflow", "ana"), /ainda não confirmada/);
  db.prepare(`UPDATE guias SET status = 'confirmada' WHERE id = ?`).run(r.id!);
  registrarEnvioGuia(db, r.id!, "zapflow", "ana");
  assert.equal((db.prepare(`SELECT COUNT(*) AS n FROM guias_envios WHERE guia_id = ?`).get(r.id!) as { n: number }).n, 1);
});
