import { test } from "node:test";
import assert from "node:assert/strict";
import { abrirBanco } from "../src/lib/db.ts";
import { buscarRespostas, itemProposta, type CanalLinks, type RespostaSite } from "../src/lib/links-publicos.ts";
import { itensMeuDia } from "../src/lib/meu-dia.ts";
import { MIGRACOES_REVERSIVEIS, desfazerMigracao, aplicarMigracoes } from "../src/lib/migracoes.ts";
import {
  aceitarProposta, ajudaAtendida, cancelarContratoGovbr, criarProposta, diasSemRetorno, etapaProposta, gerarContratoGovbr, mensagemLembreteContrato,
  pdfDoContrato, pedirAjudaContrato, proposta, propostaPublica, receberContratoAssinado,
} from "../src/lib/propostas.ts";

process.env.NFSE_CHAVE = "ab".repeat(32);

function preparar() {
  const db = abrirBanco(":memory:");
  const sis = (db.prepare(`SELECT id FROM sistemas WHERE area = 'escritorio' ORDER BY id LIMIT 1`).get() as { id: number }).id;
  const p = criarProposta(db, { nome: "Maria Souza", documento: "12.345.678/0001-95", email: null, telefone: "(27) 99999-0000", regime: "sn",
    sistema_id: sis, plano: "Simples", valor_centavos: 45000, ciclo: "mensal", dia_vencimento: 10, escopo: null, valida_ate: "2099-12-31" }, "Ana");
  aceitarProposta(db, p.token, "Maria Souza", null, "2026-12-01");
  gerarContratoGovbr(db, p.id);
  db.prepare(`UPDATE propostas SET contrato_enviado_em = '2026-12-10 14:00:00' WHERE id = ?`).run(p.id);
  return { db, ...p };
}
const assinar = (pdf: Buffer) => Buffer.concat([pdf, Buffer.from("\n<< /Type /Sig /Filter /Adobe.PPKLite /ByteRange [0 1 2 3] >>\n%%EOF\n", "latin1")]);

test("contrato: dias sem retorno, etapa e lembrete pronto", () => {
  const { db, id } = preparar();
  const p = proposta(db, id)!;
  assert.equal(diasSemRetorno(p, "2026-12-10"), 0);
  assert.equal(diasSemRetorno(p, "2026-12-18"), 8);
  assert.equal(etapaProposta(p, "2026-12-18"), "Aguardando o contrato assinado há 8 dias");
  assert.equal(etapaProposta(p, "2026-12-11"), "Aguardando o contrato assinado há 1 dia");
  const m = mensagemLembreteContrato(p, "Escritório X", "https://site.test/p/abc");
  assert.match(m, /^Olá, Maria! Passando para lembrar do contrato do Escritório X/);
  assert.match(m, /https:\/\/site\.test\/p\/abc/);
  assert.match(m, /Tive dificuldade/);
  // devolvido: não conta mais
  receberContratoAssinado(db, p.token_publico, assinar(pdfDoContrato(db, id, "original")!));
  assert.equal(diasSemRetorno(proposta(db, id)!, "2026-12-18"), null);
});

test("contrato: pedido de ajuda vira item no Meu dia e sai quando atendido", () => {
  const { db, id, token } = preparar();
  assert.throws(() => pedirAjudaContrato(db, token, "qualquer", null), /Escolha o motivo/);
  assert.throws(() => pedirAjudaContrato(db, "z".repeat(30), "conta", null), /não está mais aguardando/);
  pedirAjudaContrato(db, token, "dificuldade", "  não recebi   o código \n no app ", "2026-12-12 09:30:00");
  const p = proposta(db, id)!;
  assert.equal(p.contrato_ajuda_em, "2026-12-12 09:30:00");
  assert.equal(p.contrato_ajuda_motivo, "Tive dificuldade com o gov.br: não recebi o código no app");
  assert.equal(etapaProposta(p, "2026-12-18"), "Pediu ajuda para assinar");
  assert.equal(propostaPublica(db, token, "2026-12-18")!.ajuda, true);
  assert.equal(itemProposta(db, id, "2026-12-18")!.dados.ajuda, true);
  const it = itensMeuDia(db, "2026-12-18").find((i) => i.chave === `ajuda${id}`)!;
  assert.equal(it.href, `/oportunidades/propostas?p=${id}`);
  assert.match(it.motivo, /pediu ajuda para assinar · Tive dificuldade/);
  assert.equal(it.urgencia, -6);

  ajudaAtendida(db, id);
  assert.equal(proposta(db, id)!.contrato_ajuda_em, null);
  assert.ok(!itensMeuDia(db, "2026-12-18").some((i) => i.chave === `ajuda${id}`));
  assert.throws(() => ajudaAtendida(db, id), /Não há pedido/);

  // gerar outro contrato limpa o pedido antigo; contrato cancelado não aceita pedido
  pedirAjudaContrato(db, token, "outro", null);
  cancelarContratoGovbr(db, id);
  assert.ok(!itensMeuDia(db, "2026-12-18").some((i) => i.chave === `ajuda${id}`));
  assert.throws(() => pedirAjudaContrato(db, token, "outro", null), /não está mais aguardando/);
  gerarContratoGovbr(db, id);
  assert.equal(proposta(db, id)!.contrato_ajuda_em, null);
});

test("contrato: o pedido de ajuda volta do site com a data em que o cliente pediu", async () => {
  const { db, id, token } = preparar();
  const respostas: RespostaSite[] = [
    { id: 1, token, tipo: "contrato_ajuda", dados: { motivo: "conta", comentario: "" }, arquivo: null, ip: "200.1.2.3", criado: "2026-12-14T11:05:00Z" },
    { id: 2, token, tipo: "contrato_ajuda", dados: { motivo: "<script>" }, arquivo: null, ip: null, criado: "2026-12-14T11:06:00Z" },
  ];
  const publicados: unknown[] = [];
  const canal: CanalLinks = {
    async publicar(i) { publicados.push(...i); }, async remover() {}, async respostas() { return respostas; }, async confirmar() {},
  };
  const r = await buscarRespostas(db, canal, "2026-12-18");
  assert.equal(r.aplicadas, 1);
  assert.match(r.erros[0], /Escolha o motivo/);
  assert.equal(proposta(db, id)!.contrato_ajuda_em, "2026-12-14 11:05:00");
  assert.equal(proposta(db, id)!.contrato_ajuda_motivo, "Não tenho conta gov.br prata ou ouro");
  assert.equal(publicados.length, 1); // o site passa a mostrar "recebemos seu pedido"
});

test("migração 014: sobe e desce sem perder as propostas", () => {
  const { db, id } = preparar();
  desfazerMigracao(db, "014-contrato-ajuda");
  const cols = () => (db.prepare(`PRAGMA table_info(propostas)`).all() as { name: string }[]).map((c) => c.name);
  assert.ok(!cols().includes("contrato_ajuda_em"));
  assert.equal((db.prepare(`SELECT nome FROM propostas WHERE id = ?`).get(id) as { nome: string }).nome, "Maria Souza");
  aplicarMigracoes(db, MIGRACOES_REVERSIVEIS);
  assert.ok(cols().includes("contrato_ajuda_em") && cols().includes("contrato_ajuda_motivo"));
});
