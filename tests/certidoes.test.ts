import { test } from "node:test";
import assert from "node:assert/strict";
import { abrirBanco } from "../src/lib/db.ts";
import { certidoesParaConferir, descartarCertidoes, lerCertidao, pdfsDosVencimentos, receberCertidao, salvarCertidoes } from "../src/lib/certidoes.ts";
import { MIGRACOES_REVERSIVEIS, desfazerMigracao, aplicarMigracoes } from "../src/lib/migracoes.ts";
import { pdfDeMarkdown } from "../src/lib/pdf-simples.ts";
import { listaVencimentos } from "../src/lib/vencimentos.ts";

const HOJE = "2026-12-18";
// Textos sintéticos no formato das certidões oficiais (dados fictícios). Validar com PDFs reais na homologação (§17).
const FEDERAL = `MINISTÉRIO DA FAZENDA
Secretaria da Receita Federal do Brasil
Procuradoria-Geral da Fazenda Nacional
CERTIDÃO NEGATIVA DE DÉBITOS RELATIVOS AOS TRIBUTOS FEDERAIS E À DÍVIDA ATIVA DA UNIÃO
Nome: PADARIA BOM PAO LTDA
CNPJ: 12.345.678/0001-95
Certidão emitida gratuitamente com base na Portaria Conjunta RFB/PGFN nº 1.751, de 2/10/2014.
Emitida às 10:21:15 do dia 01/12/2026 <hora e data de Brasília>.
Válida até 30/05/2027.
Código de controle da certidão: ABCD.1234.EF56.7890`;
const CRF = `Certificado de Regularidade do FGTS - CRF
Inscrição: 12.345.678/0001-95
Razão Social: PADARIA BOM PAO LTDA
A CAIXA ECONÔMICA FEDERAL certifica que, nesta data, a empresa acima identificada encontra-se em situação regular perante o FGTS.
Validade: 01/12/2026 a 30/12/2026
Informação obtida em 01/12/2026 10:00:00`;
const CNDT = `PODER JUDICIÁRIO
JUSTIÇA DO TRABALHO
CERTIDÃO NEGATIVA DE DÉBITOS TRABALHISTAS
CNPJ: 12.345.678/0001-95
Expedição: 01/12/2026, às 10:00:00
Validade: 30/05/2027 - 180 (cento e oitenta) dias, contados da data de sua expedição.
Banco Nacional de Devedores Trabalhistas`;

test("certidões: federal, CRF, CNDT, positiva, municipal e relatório", () => {
  const f = lerCertidao(FEDERAL, HOJE);
  assert.deepEqual([f.tipo, f.situacao, f.emitida_em, f.validade, f.documentos], ["federal", "negativa", "2026-12-01", "2027-05-30", ["12345678000195"]]);
  assert.deepEqual(f.avisos, []);
  const c = lerCertidao(CRF, HOJE);
  assert.deepEqual([c.tipo, c.emitida_em, c.validade], ["fgts", "2026-12-01", "2026-12-30"]);
  const t = lerCertidao(CNDT, HOJE);
  assert.deepEqual([t.tipo, t.emitida_em, t.validade], ["trabalhista", "2026-12-01", "2027-05-30"]);
  const p = lerCertidao(FEDERAL.replace("CERTIDÃO NEGATIVA", "CERTIDÃO POSITIVA COM EFEITOS DE NEGATIVA"), HOJE);
  assert.equal(p.situacao, "positiva_efeito_negativa");
  const pos = lerCertidao(FEDERAL.replace("CERTIDÃO NEGATIVA", "CERTIDÃO POSITIVA"), HOJE);
  assert.match(pos.avisos.join(), /POSITIVA/);
  const m = lerCertidao(`PREFEITURA MUNICIPAL DE VITÓRIA - ESTADO DO ESPÍRITO SANTO\nCertidão Negativa de Débitos\nCNPJ 12.345.678/0001-95\nData de emissão: 10/12/2026\nVálida por 60 (sessenta) dias`, HOJE);
  assert.deepEqual([m.tipo, m.validade], ["municipal", "2027-02-08"]);
  assert.match(m.avisos.join(), /validade calculada/);
  const e = lerCertidao(`GOVERNO DO ESTADO DO ESPÍRITO SANTO\nSecretaria de Estado da Fazenda\nCertidão Negativa de Débitos para com a Fazenda Pública Estadual\nCNPJ 12.345.678/0001-95\nVálida até 08/03/2027`, HOJE);
  assert.deepEqual([e.tipo, e.validade], ["estadual", "2027-03-08"]);
  const r = lerCertidao(`Relatório de Situação Fiscal\nCNPJ: 12.345.678/0001-95\nPendência - Débito (SIEF)\nData: 15/12/2026`, HOJE);
  assert.deepEqual([r.tipo, r.validade], ["situacao", null]);
  assert.match(r.avisos.join(), /não tem validade/);
  assert.match(r.avisos.join(), /pendências/);
  // nunca inventa: sem data, fica em branco
  const nada = lerCertidao("Um PDF qualquer", HOJE);
  assert.deepEqual([nada.tipo, nada.validade, nada.emitida_em], [null, null, null]);
  assert.match(nada.avisos.join(), /não achei a validade/);
  assert.match(lerCertidao(FEDERAL.replace("01/12/2026", "01/06/2026").replace("30/05/2027", "30/11/2026"), HOJE).avisos.join(), /já está vencida/);
});

test("certidões: envio, salvar em Vencimentos, renovação e descarte", async () => {
  const db = abrirBanco(":memory:");
  const cli = Number(db.prepare(`INSERT INTO clientes (nome, documento) VALUES ('Padaria Bom Pão', '12.345.678/0001-95')`).run().lastInsertRowid);
  const pdf = pdfDeMarkdown(FEDERAL.split("\n").join("\n\n"));
  const r = await receberCertidao(db, { nome: "cnd.pdf", pdf }, "ana", HOJE);
  assert.equal(r.ok, true);
  assert.equal((await receberCertidao(db, { nome: "cnd.pdf", pdf }, "ana", HOJE)).motivo, "este arquivo já foi enviado");
  const [c] = certidoesParaConferir(db);
  assert.deepEqual([c.cliente_id, c.tipo, c.validade], [cli, "federal", "2027-05-30"]);
  // falta a data: não salva
  assert.match(salvarCertidoes(db, [{ id: c.id, cliente_id: cli, tipo: "federal", validade: null }], "ana").problemas.join(), /falta validade/);
  const s = salvarCertidoes(db, [{ id: c.id, cliente_id: cli, tipo: "federal", validade: c.validade }], "ana");
  assert.deepEqual([s.feitas, s.renovadas], [1, 0]);
  const v = listaVencimentos(db, HOJE).find((x) => x.tipo === "certidao")!;
  assert.deepEqual([v.descricao, v.orgao, v.vence_em, v.cliente_id], ["CND Federal", "Receita Federal / PGFN", "2027-05-30", cli]);
  assert.equal(pdfsDosVencimentos(db).get(v.id!), c.id);
  // a nova CND do mesmo cliente renova o mesmo vencimento (não duplica)
  const pdf2 = pdfDeMarkdown(FEDERAL.replace("CERTIDÃO NEGATIVA", "CERTIDÃO POSITIVA COM EFEITOS DE NEGATIVA").replace("30/05/2027", "15/06/2027").split("\n").join("\n\n"));
  const r2 = await receberCertidao(db, { nome: "cnd2.pdf", pdf: pdf2 }, "ana", HOJE);
  const s2 = salvarCertidoes(db, [{ id: r2.id!, cliente_id: cli, tipo: "federal", validade: "2027-06-15" }], "ana");
  assert.deepEqual([s2.feitas, s2.renovadas], [1, 1]);
  const vs = listaVencimentos(db, HOJE).filter((x) => x.tipo === "certidao");
  assert.equal(vs.length, 1);
  assert.deepEqual([vs[0].descricao, vs[0].vence_em], ["CND Federal (positiva com efeitos de negativa)", "2027-06-15"]);
  assert.equal(pdfsDosVencimentos(db).get(vs[0].id!), r2.id);
  // descarte só do que ainda está para conferir
  const r3 = await receberCertidao(db, { nome: "x.pdf", pdf: pdfDeMarkdown("Relatório de Situação Fiscal\n\nCNPJ: 12.345.678/0001-95") }, "ana", HOJE);
  assert.equal(descartarCertidoes(db, [r3.id!, c.id]), 1);
  assert.equal(certidoesParaConferir(db).length, 0);
});

test("certidões: migração 017 desfaz e refaz", () => {
  const db = abrirBanco(":memory:");
  desfazerMigracao(db, "017-certidoes");
  assert.equal(db.prepare(`SELECT name FROM sqlite_master WHERE name = 'certidoes'`).get(), undefined);
  aplicarMigracoes(db, MIGRACOES_REVERSIVEIS);
  assert.ok(db.prepare(`SELECT name FROM sqlite_master WHERE name = 'certidoes'`).get());
});
