import { test } from "node:test";
import assert from "node:assert/strict";
import crypto from "node:crypto";
import { abrirBanco } from "../src/lib/db.ts";
import { aplicarEventoCz } from "../src/lib/fechamento.ts";
import { buscarRespostas, type CanalLinks, type ItemPublico, type RespostaSite } from "../src/lib/links-publicos.ts";
import {
  dadosPortal, guardarDocEmpresa, guiasParaAvisar, marcarGuiaPaga, mensagemAviso, portalDoCliente, publicarGuias, publicarPortais, registrarAviso,
  situacaoGuia, tirarDoAr, trocarToken,
} from "../src/lib/portal-cliente.ts";
import { arquivosParaConferir } from "../src/lib/arquivos-recebidos.ts";

const HOJE = "2026-12-19";
const PDF = (s: string) => Buffer.from(`%PDF-1.4\n${s}\n%%EOF`);

class SiteFalso implements CanalLinks {
  publicados: ItemPublico[] = [];
  removidos: string[] = [];
  fila: RespostaSite[] = [];
  confirmados: number[] = [];
  async publicar(itens: ItemPublico[]) { this.publicados.push(...itens); }
  async remover(t: string[]) { this.removidos.push(...t); }
  async respostas() { return this.fila; }
  async confirmar(ids: number[]) { this.confirmados.push(...ids); this.fila = this.fila.filter((r) => !ids.includes(r.id)); }
}

function preparar() {
  const db = abrirBanco(":memory:");
  const cli = Number(db.prepare(`INSERT INTO clientes (nome, documento, telefone) VALUES ('Padaria Pão Dourado', '11444777000161', '(27) 99999-0000')`).run().lastInsertRowid);
  const outro = Number(db.prepare(`INSERT INTO clientes (nome, documento) VALUES ('Oficina', '34028316000103')`).run().lastInsertRowid);
  const tipo = Number(db.prepare(`INSERT INTO documentos_tipos (nome) VALUES ('Extratos bancários')`).run().lastInsertRowid);
  db.prepare(`INSERT INTO documentos_itens (cliente_id, tipo_id, mes, referencia) VALUES (?, ?, '2026-12', '2026-11')`).run(cli, tipo);
  const guia = (cliente: number, venc: string, valor: number) => Number(db.prepare(`INSERT INTO guias (cliente_id, tipo, competencia, valor_centavos, vencimento, linha_digitavel, pix, arquivo_nome, pdf, sha256, status)
    VALUES (?, 'DAS', '2026-11', ?, ?, '85800000001234567890123456789012345678901234', '00020126PIX', 'das.pdf', ?, ?, 'confirmada')`)
    .run(cliente, valor, venc, PDF(`${cliente}${venc}`), crypto.randomBytes(8).toString("hex")).lastInsertRowid);
  return { db, cli, outro, g1: guia(cli, "2026-12-20", 15000), g2: guia(cli, "2026-12-10", 9000), g3: guia(outro, "2026-12-21", 5000) };
}

test("portal: situação da guia", () => {
  assert.equal(situacaoGuia("2026-12-20", null, HOJE), "a_pagar");
  assert.equal(situacaoGuia("2026-12-19", null, HOJE), "vence_hoje");
  assert.equal(situacaoGuia("2026-12-10", null, HOJE), "vencida");
  assert.equal(situacaoGuia("2026-12-10", "2026-12-11", HOJE), "paga");
});

test("portal: publica só no clique, só o que é do cliente, com guias, documentos e resumo do Cz", async () => {
  const { db, cli, outro, g1, g2, g3 } = preparar();
  const site = new SiteFalso();
  await assert.rejects(publicarPortais(db, null, [cli], HOJE), /Conecte o site/);

  // sem guia publicada: o Portal não mostra guia nenhuma
  let p = dadosPortal(db, cli, HOJE)!;
  assert.deepEqual(p.dados.guias, []);
  assert.deepEqual((p.dados.a_fazer as { documentos: string[] }).documentos, ["Extratos bancários"]);

  const r = await publicarGuias(db, site, [g1, g2, g3], "eu", HOJE);
  assert.equal(r.publicados, 2, "uma página por cliente");
  const doCli = site.publicados.find((i) => i.token === portalDoCliente(db, cli)!.token)!;
  assert.equal(doCli.tipo, "portal");
  const guias = doCli.dados.guias as { chave: string; situacao: string; pix: string }[];
  assert.deepEqual(guias.map((g) => [g.chave, g.situacao]), [[`g${g2}`, "vencida"], [`g${g1}`, "a_pagar"]]);
  assert.ok(!JSON.stringify(doCli.dados).includes("34028316000103"), "nada do outro cliente");
  assert.ok(!JSON.stringify(doCli.dados).includes("11444777000161"), "sem CNPJ na página");
  assert.deepEqual(doCli.arquivos!.map((a) => a.chave).sort(), [`g${g1}`, `g${g2}`].sort());
  assert.ok(!doCli.arquivos!.some((a) => a.chave === `g${g3}`));
  void outro;

  // paga: some do "o que fazer"
  marcarGuiaPaga(db, g2, "eu");
  p = dadosPortal(db, cli, HOJE)!;
  assert.deepEqual((p.dados.a_fazer as { guias: string[] }).guias, [`g${g1}`]);
  assert.equal((p.dados.guias as { chave: string; situacao: string }[]).find((g) => g.chave === `g${g2}`)!.situacao, "paga");

  // documentos da empresa: só PDF/JPG/PNG
  assert.throws(() => guardarDocEmpresa(db, { cliente_id: cli, tipo: "contrato_social", nome: "x.exe", mime: "x", conteudo: Buffer.from("MZ...") }, "eu"), /PDF, JPG ou PNG/);
  const d = guardarDocEmpresa(db, { cliente_id: cli, tipo: "cartao_cnpj", nome: "cartao.pdf", mime: "application/pdf", conteudo: PDF("cnpj"), validade: "2027-01-31" }, "eu");
  // resumo do Cz (evento resumo.mes) com comparação
  const sis = (db.prepare(`SELECT id FROM sistemas WHERE slug = 'contabil'`).get() as { id: number } | undefined)?.id ?? 0;
  aplicarEventoCz(db, sis, "resumo.mes", { documento: "11444777000161", competencia: "2026-10", faturamento_centavos: 4000000, impostos_centavos: 240000, lucro_centavos: 900000 }, HOJE);
  aplicarEventoCz(db, sis, "resumo.mes", { documento: "11444777000161", competencia: "2026-11", faturamento_centavos: 5000000, impostos_centavos: 300000, lucro_centavos: 1200000 }, HOJE);
  assert.throws(() => aplicarEventoCz(db, sis, "resumo.mes", { documento: "11444777000161", competencia: "nov" }, HOJE), /competencia/);
  p = dadosPortal(db, cli, HOJE)!;
  const res = p.dados.resumo as { competencia: string; faturamento: number; anterior: { faturamento: number } };
  assert.equal(res.competencia, "2026-11");
  assert.equal(res.faturamento, 5000000);
  assert.equal(res.anterior.faturamento, 4000000);
  assert.ok((p.dados.documentos as { chave: string }[]).some((x) => x.chave === `d${d}`));
  assert.ok(p.arquivos.some((a) => a.chave === `d${d}`));

  // trocar o link e tirar do ar
  const antes = portalDoCliente(db, cli)!.token;
  const t = trocarToken(db, cli);
  assert.equal(t.antigo, antes);
  assert.notEqual(t.novo, antes);
  await tirarDoAr(db, site, cli);
  assert.deepEqual(site.removidos, [t.novo]);
});

test("portal: arquivo enviado pelo cliente entra na fila de Arquivos recebidos", async () => {
  const { db, cli } = preparar();
  const site = new SiteFalso();
  await publicarPortais(db, site, [cli], HOJE);
  const token = portalDoCliente(db, cli)!.token;
  site.fila = [
    { id: 7, token, tipo: "arquivo", dados: { nome: "extrato-nov.ofx", mime: "application/x-ofx", item: "Extratos bancários" }, arquivo: Buffer.from("OFXHEADER:100\n<OFX></OFX>"), ip: null, criado: "2026-12-18T10:00:00Z" },
    { id: 8, token, tipo: "arquivo", dados: { nome: "virus.exe", mime: "application/x-msdownload" }, arquivo: Buffer.from("MZ"), ip: null, criado: "2026-12-18T10:00:00Z" },
    { id: 9, token: "x".repeat(32), tipo: "arquivo", dados: { nome: "a.pdf", mime: "application/pdf" }, arquivo: PDF("a"), ip: null, criado: "2026-12-18T10:00:00Z" },
  ];
  const r = await buscarRespostas(db, site, HOJE);
  assert.equal(r.aplicadas, 1);
  assert.equal(r.erros.length, 2);
  assert.deepEqual(site.confirmados.sort(), [7, 8, 9], "tudo lido sai do site");
  const fila = arquivosParaConferir(db);
  assert.equal(fila.length, 1);
  assert.equal(fila[0].cliente_id, cli);
  assert.equal(fila[0].origem, "portal");
  assert.equal(fila[0].tipo, "extrato");
  assert.match(fila[0].legenda ?? "", /Extratos/);
});

test("portal: avisos de vencimento preparados em lote", () => {
  const { db, cli, g1, g3 } = preparar();
  const lista = guiasParaAvisar(db, HOJE);
  assert.deepEqual(lista.map((g) => g.id), [g1, g3], "vencem até 3 dias, não pagas; a vencida fica de fora");
  const m = mensagemAviso(lista[0], (c) => `R$ ${(c / 100).toFixed(2)}`, (x) => x.split("-").reverse().join("/"), "https://site/api/link.php?t=abc", HOJE);
  assert.match(m, /Olá, Padaria!/);
  assert.match(m, /vence em 20\/12\/2026/);
  assert.match(m, /00020126PIX/);
  assert.match(m, /portal: https:\/\/site/);
  registrarAviso(db, g1);
  assert.ok(guiasParaAvisar(db, HOJE).find((g) => g.id === g1)!.aviso_em);
  marcarGuiaPaga(db, g1, "eu");
  assert.ok(!guiasParaAvisar(db, HOJE).some((g) => g.id === g1));
  void cli;
});
