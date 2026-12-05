import { test } from "node:test";
import assert from "node:assert/strict";
import crypto from "node:crypto";

process.env.NFSE_CHAVE = crypto.randomBytes(32).toString("hex"); // criptografia dos segredos sem arquivo de chave

import { abrirBanco } from "../src/lib/db.ts";
import { InterApi, mensagemDoProblema, type PedidoHttp, type RespostaHttp } from "../src/lib/inter/api.ts";
import {
  apiInter, atualizarCobrancasInter, boletosAbertosSemFatura, cancelarCobrancaInter, confirmadosPeloBanco, darBaixaConfirmada, gerarCobrancaInter,
  gravarInter, guardarCredenciaisInter, infoCredenciaisInter, INTER_PADRAO, lerInter, montarCobranca,
} from "../src/lib/inter/servico.ts";
import { pfxDeTeste } from "./nfse/certificado-teste.ts";

const cert = pfxDeTeste();
const CODIGO_PADRAO = "5f6e8a9c-0b1d-4e2f-9a3b-7c8d9e0f1a2b";
const CODIGO = CODIGO_PADRAO;

/** Banco Inter falso: responde como a especificação oficial e guarda as chamadas. */
function interFalso(situacao = "A_RECEBER", extra: Record<string, unknown> = {}, CODIGO = CODIGO_PADRAO) {
  const chamadas: PedidoHttp[] = [];
  let sit = situacao;
  const cob = () => ({
    cobranca: { codigoSolicitacao: CODIGO, seuNumero: "1", situacao: sit, dataSituacao: "2026-12-05", valorNominal: "450.00", ...extra },
    boleto: { nossoNumero: "12345678901", linhaDigitavel: "0".repeat(47), codigoBarras: "1".repeat(44) },
    pix: { txid: "a".repeat(30), pixCopiaECola: "00020101021226PIXINTER" },
  });
  const transporte = async (p: PedidoHttp): Promise<RespostaHttp> => {
    chamadas.push(p);
    const u = new URL(p.url);
    if (u.pathname === "/oauth/v2/token") return { status: 200, corpo: JSON.stringify({ access_token: "tk", token_type: "Bearer", expires_in: 3600, scope: "x" }) };
    if (p.metodo === "POST" && u.pathname === "/cobranca/v3/cobrancas") return { status: 200, corpo: JSON.stringify({ codigoSolicitacao: CODIGO }) };
    if (p.metodo === "GET" && u.pathname === `/cobranca/v3/cobrancas/${CODIGO}`) return { status: 200, corpo: JSON.stringify(cob()) };
    if (p.metodo === "GET" && u.pathname === "/cobranca/v3/cobrancas") return { status: 200, corpo: JSON.stringify({ cobrancas: [cob()], ultimaPagina: true, totalPaginas: 1 }) };
    if (p.metodo === "POST" && u.pathname === `/cobranca/v3/cobrancas/${CODIGO}/cancelar`) { sit = "CANCELADO"; return { status: 202, corpo: "" }; }
    return { status: 404, corpo: "" };
  };
  return { chamadas, transporte, pagar: (s = "RECEBIDO") => { sit = s; } };
}

function banco(cliente: Partial<Record<string, string>> = {}) {
  const db = abrirBanco(":memory:");
  const c = { nome: "Cliente Teste Ltda", documento: "11222333000181", cep: "29000000", logradouro: "Rua A", numero: "10", bairro: "Centro",
    municipio: "Vitória", uf: "ES", telefone: "(27) 99999-8888", email: "a@b.com", ...cliente };
  const cid = db.prepare(`INSERT INTO clientes (nome, documento, cep, logradouro, numero, bairro, municipio, uf, telefone, email) VALUES (?,?,?,?,?,?,?,?,?,?)`)
    .run(c.nome!, c.documento!, c.cep!, c.logradouro!, c.numero!, c.bairro!, c.municipio!, c.uf!, c.telefone!, c.email!).lastInsertRowid;
  const fid = Number(db.prepare(`INSERT INTO faturas (cliente_id, sistema_id, descricao, competencia, valor_centavos, vencimento) VALUES (?, 1, 'Honorários', '2026-12', 45000, '2026-12-10')`)
    .run(cid).lastInsertRowid);
  guardarCredenciaisInter(db, { clientId: "cid", clientSecret: "segredo", certPem: cert.certPem, chavePem: cert.chavePem });
  return { db, fid };
}

test("Inter: credenciais conferidas e guardadas criptografadas", () => {
  const db = abrirBanco(":memory:");
  assert.throws(() => guardarCredenciaisInter(db, { clientId: "a", clientSecret: "b", certPem: "lixo", chavePem: cert.chavePem }), /certificado/);
  const outro = pfxDeTeste("99888777000166");
  assert.throws(() => guardarCredenciaisInter(db, { clientId: "a", clientSecret: "b", certPem: cert.certPem, chavePem: outro.chavePem }), /mesmo certificado/);
  guardarCredenciaisInter(db, { clientId: "cid", clientSecret: "segredo-xyz", certPem: cert.certPem, chavePem: cert.chavePem });
  const bruto = db.prepare(`SELECT * FROM inter_credenciais`).get() as Record<string, unknown>;
  assert.ok(!Buffer.from(bruto.secret_cifrado as Uint8Array).toString("utf8").includes("segredo-xyz"));
  assert.ok(!Buffer.from(bruto.chave_cifrada as Uint8Array).toString("utf8").includes("PRIVATE KEY"));
  assert.equal(infoCredenciaisInter(db)?.clientId, "cid");
  assert.equal(lerInter(db).ambiente, "sandbox"); // começa no sandbox
});

test("Inter: token OAuth com client_credentials e escopos de cobrança, reaproveitado por 1 hora", async () => {
  const f = interFalso();
  let agora = 0;
  const api = new InterApi({ ambiente: "sandbox", clientId: "cid", clientSecret: "sec", transporte: f.transporte, contaCorrente: "0012345", agora: () => agora });
  await api.recuperar(CODIGO);
  await api.recuperar(CODIGO);
  const tok = f.chamadas.filter((c) => c.url.endsWith("/oauth/v2/token"));
  assert.equal(tok.length, 1);
  assert.equal(tok[0].url, "https://cdpj-sandbox.partners.uatinter.co/oauth/v2/token");
  const corpo = new URLSearchParams(tok[0].corpo);
  assert.equal(corpo.get("grant_type"), "client_credentials");
  assert.equal(corpo.get("scope"), "boleto-cobranca.read boleto-cobranca.write");
  const get = f.chamadas.find((c) => c.url.includes("/cobranca/v3/"))!;
  assert.equal(get.cabecalhos.Authorization, "Bearer tk");
  assert.equal(get.cabecalhos["x-conta-corrente"], "12345"); // sem zeros à esquerda
  agora = 3600 * 1000; // expirou
  await api.recuperar(CODIGO);
  assert.equal(f.chamadas.filter((c) => c.url.endsWith("/oauth/v2/token")).length, 2);
});

test("Inter: corpo da cobrança segue o EmitirCobrancaRequestBody", () => {
  const { db, fid } = banco();
  gravarInter(db, { ...INTER_PADRAO, dias_agenda: 15, mensagem: "Honorários contábeis" });
  const c = montarCobranca(db, fid);
  assert.deepEqual(c, {
    seuNumero: String(fid), valorNominal: 450, dataVencimento: "2026-12-10", numDiasAgenda: 15,
    pagador: { cpfCnpj: "11222333000181", tipoPessoa: "JURIDICA", nome: "Cliente Teste Ltda", endereco: "Rua A", numero: "10", complemento: undefined,
      bairro: "Centro", cidade: "Vitória", uf: "ES", cep: "29000000", email: "a@b.com", ddd: "27", telefone: "999998888" },
    mensagem: { linha1: "Honorários contábeis" },
  });
  const sem = banco({ cep: "", logradouro: "" });
  assert.throws(() => montarCobranca(sem.db, sem.fid), /falta endereço, CEP/);
});

test("Inter: gerar, buscar pagamentos e dar baixa só no clique", async () => {
  const { db, fid } = banco();
  const f = interFalso();
  const api = apiInter(db, f.transporte)!;
  const c = await gerarCobrancaInter(db, fid, api, "Eu");
  assert.equal(c.codigo_solicitacao, CODIGO);
  assert.equal(c.situacao, "A_RECEBER");
  assert.equal(c.linha_digitavel, "0".repeat(47));
  assert.equal(c.pix_copia_e_cola, "00020101021226PIXINTER");
  await assert.rejects(gerarCobrancaInter(db, fid, api, "Eu"), /já tem uma cobrança/);

  f.pagar(); // cliente pagou no banco
  const r = await atualizarCobrancasInter(db, apiInter(db, f.transporte)!);
  const lista = new URL(f.chamadas.find((c) => c.metodo === "GET" && new URL(c.url).pathname === "/cobranca/v3/cobrancas")!.url).searchParams;
  assert.equal(lista.get("filtrarDataPor"), "EMISSAO");
  assert.equal(lista.get("paginacao.itensPorPagina"), "1000"); // nome do parâmetro na especificação
  assert.equal(lista.get("paginacao.paginaAtual"), "0");
  assert.equal(r.recebidas, 1);
  const fat = () => (db.prepare(`SELECT status, pago_em, forma_pagamento FROM faturas WHERE id = ?`).get(fid) as Record<string, string>);
  assert.equal(fat().status, "pendente"); // buscar NÃO dá baixa
  assert.equal(confirmadosPeloBanco(db).length, 1);
  assert.deepEqual(darBaixaConfirmada(db, fid), { ok: true });
  assert.deepEqual({ ...fat() }, { status: "paga", pago_em: "2026-12-05", forma_pagamento: "boleto" });
  assert.equal(confirmadosPeloBanco(db).length, 0);
});

test("Inter: valor recebido menor que a fatura não vira baixa de um clique", async () => {
  const { db, fid } = banco();
  const f = interFalso("A_RECEBER", { valorTotalRecebido: "400.00", origemRecebimento: "PIX" });
  await gerarCobrancaInter(db, fid, apiInter(db, f.transporte)!, null);
  f.pagar();
  const r = await atualizarCobrancasInter(db, apiInter(db, f.transporte)!);
  assert.equal(r.recebidas, 1);
  const [c] = confirmadosPeloBanco(db);
  assert.equal(c.divergente, true);
  assert.equal(c.recebido_centavos, 40000);
  const b = darBaixaConfirmada(db, fid);
  assert.equal(b.ok, false);
});

test("Inter: cancelar no banco não mexe na fatura; erros em português", async () => {
  const { db, fid } = banco();
  const f = interFalso();
  await gerarCobrancaInter(db, fid, apiInter(db, f.transporte)!, null);
  await cancelarCobrancaInter(db, fid, "Cliente pagou em dinheiro", apiInter(db, f.transporte)!);
  const canc = f.chamadas.find((c) => c.url.endsWith("/cancelar"))!;
  assert.deepEqual(JSON.parse(canc.corpo!), { motivoCancelamento: "Cliente pagou em dinheiro" });
  assert.equal((db.prepare(`SELECT status FROM faturas WHERE id = ?`).get(fid) as { status: string }).status, "pendente");
  // depois de cancelada, pode gerar outra
  const nova = await gerarCobrancaInter(db, fid, apiInter(db, interFalso("A_RECEBER", {}, "outro-codigo-0001").transporte)!, null);
  assert.equal(nova.codigo_solicitacao, "outro-codigo-0001");

  assert.equal(mensagemDoProblema(400, JSON.stringify({ title: "Requisição inválida", violacoes: [{ propriedade: "pagador.cep", razao: "CEP inválido" }] })),
    "Requisição inválida · pagador.cep: CEP inválido");
  assert.match(mensagemDoProblema(401, ""), /credenciais/);
});

test("Inter: token reaproveitado entre cliques (limite de 5 pedidos por minuto) e descartado no 401", async () => {
  const f = interFalso();
  const opcoes = { ambiente: "sandbox" as const, clientId: "cid-compart", clientSecret: "s1", transporte: f.transporte, compartilharToken: true };
  await new InterApi(opcoes).recuperar(CODIGO);
  await new InterApi(opcoes).recuperar(CODIGO); // outro clique, outra instância
  const tokens = () => f.chamadas.filter((c) => c.url.endsWith("/oauth/v2/token")).length;
  assert.equal(tokens(), 1);
  await new InterApi({ ...opcoes, clientSecret: "s2" }).recuperar(CODIGO); // credencial trocada: token novo
  assert.equal(tokens(), 2);
  const negado = async (p: PedidoHttp): Promise<RespostaHttp> => (p.url.endsWith("/oauth/v2/token") ? f.transporte(p) : { status: 401, corpo: "" });
  await assert.rejects(new InterApi({ ...opcoes, transporte: negado }).recuperar(CODIGO), /credenciais/);
  await new InterApi(opcoes).recuperar(CODIGO);
  assert.equal(tokens(), 3); // depois do 401, pediu outro
});

test("Inter: fatura paga por outro meio com boleto ainda aberto aparece para cancelar (sem cancelar sozinho)", async () => {
  const { db, fid } = banco();
  const f = interFalso();
  await gerarCobrancaInter(db, fid, apiInter(db, f.transporte)!, null);
  assert.equal(boletosAbertosSemFatura(db).length, 0); // pendente: normal
  db.prepare(`UPDATE faturas SET status = 'paga', pago_em = '2026-12-05', forma_pagamento = 'dinheiro' WHERE id = ?`).run(fid);
  const [b] = boletosAbertosSemFatura(db);
  assert.equal(b.fatura_id, fid);
  assert.equal(b.status_fatura, "paga");
  assert.equal(f.chamadas.filter((c) => c.url.endsWith("/cancelar")).length, 0); // nada foi cancelado
  await cancelarCobrancaInter(db, fid, "Fatura paga por outro meio", apiInter(db, f.transporte)!);
  assert.equal(boletosAbertosSemFatura(db).length, 0);
});

test("Inter: saldo usa o escopo de extrato (token separado da cobrança) e guarda o valor", async () => {
  const chamadas: PedidoHttp[] = [];
  const transporte = async (p: PedidoHttp): Promise<RespostaHttp> => {
    chamadas.push(p);
    if (p.url.endsWith("/oauth/v2/token")) return { status: 200, corpo: JSON.stringify({ access_token: "tk-" + new URLSearchParams(p.corpo).get("scope"), expires_in: 3600 }) };
    if (p.url.endsWith("/banking/v2/saldo")) return { status: 200, corpo: JSON.stringify({ disponivel: 1234.56, dataReferencia: "06/12/2026" }) };
    return { status: 404, corpo: "" };
  };
  const api = new InterApi({ ambiente: "sandbox", clientId: "cid-saldo", clientSecret: "s", transporte });
  const s = await api.saldo();
  assert.deepEqual(s, { disponivel_centavos: 123456, data_referencia: "2026-12-06" });
  const tok = chamadas.find((c) => c.url.endsWith("/oauth/v2/token"))!;
  assert.equal(new URLSearchParams(tok.corpo).get("scope"), "extrato.read");
  assert.equal(chamadas.at(-1)!.metodo, "GET");
  const negado = async (p: PedidoHttp): Promise<RespostaHttp> => (p.url.endsWith("/oauth/v2/token") ? transporte(p) : { status: 403, corpo: "" });
  await assert.rejects(new InterApi({ ambiente: "sandbox", clientId: "cid-saldo2", clientSecret: "s", transporte: negado }).saldo(), /Extrato/);
  const db = abrirBanco(":memory:");
  const { atualizarSaldoInter } = await import("../src/lib/inter/servico.ts");
  await atualizarSaldoInter(db, api);
  const v = JSON.parse((db.prepare("SELECT valor FROM configuracoes WHERE chave='saldo_inter'").get() as { valor: string }).valor);
  assert.equal(v.valor_centavos, 123456);
});
