import { test } from "node:test";
import assert from "node:assert/strict";
import crypto from "node:crypto";
import https from "node:https";
import type { AddressInfo } from "node:net";
import zlib from "node:zlib";
import forge from "node-forge";

process.env.NFSE_CHAVE = crypto.randomBytes(32).toString("hex"); // nunca usa o arquivo .chave-nfse nos testes

import { abrirBanco } from "../src/lib/db.ts";
import { assinarXml, assinaturaValida } from "../src/lib/nfse/assinatura.ts";
import { abrirPfx, certificadoGuardado, cifrar, decifrar, guardarCertificado, infoCertificado } from "../src/lib/nfse/certificado.ts";
import { conferirDados, idDps, montarDps } from "../src/lib/nfse/dps.ts";
import { montarPedidoCancelamento } from "../src/lib/nfse/evento.ts";
import { SefinNacionalProvider, gzipB64, deGzipB64 } from "../src/lib/nfse/sefin.ts";
import {
  cancelarNota, dataCompetencia, descricaoDaNota, emitirNota, faltasFiscais, filaParaEmitir, gravarFiscal, lerFiscal,
  notasPorFatura, previaNota, resumoNotas, destravarNotas,
} from "../src/lib/nfse/servico.ts";
import { FISCAL_PADRAO, type ConfigFiscal, type DadosDps, type ProvedorNfse, type RespostaEmissao } from "../src/lib/nfse/tipos.ts";
import { validarXsd } from "../src/lib/nfse/xsd.ts";
import { pfxDeTeste } from "./nfse/certificado-teste.ts";

const CNPJ_ESC = "11222333000181";
const CNPJ_CLI = "11444777000161";
const cert = pfxDeTeste(CNPJ_ESC, "senha-do-pfx");

const FISCAL: ConfigFiscal = {
  ...FISCAL_PADRAO, cnpj: CNPJ_ESC, razao_social: "Escritório Teste Ltda", municipio_ibge: "3205309", municipio_nome: "Vitória", uf: "ES",
  op_simples: "3", reg_ap_trib_sn: "1", c_trib_nac: "171901", c_nbs: "113032100", p_tot_trib_sn: "6,00", ibscbs_cst: "000", ibscbs_cclass: "000001",
  ibscbs_cindop: "030101", ibscbs_indfinal: "0", ambiente: "2", serie: "1",
};

function dadosBase(leiaute: "rtc" | "atual"): DadosDps {
  return {
    ambiente: leiaute === "rtc" ? "2" : "1", leiaute, emissao: new Date("2026-11-20T15:00:00Z"), competencia: "2026-10-31", serie: "1", numero: 1,
    prestador: FISCAL, verAplic: "teste", descricao: "Honorários contábeis de outubro/2026", valorCentavos: 45000,
    tomador: { documento: CNPJ_CLI, nome: "Cliente Teste Ltda", email: "c@teste.com", telefone: "27999998888", cep: "29000000",
      logradouro: "Rua A", numero: "10", complemento: null, bairro: "Centro", municipio_ibge: "3205309" },
  };
}

function banco() {
  const db = abrirBanco(":memory:");
  gravarFiscal(db, FISCAL);
  guardarCertificado(db, cert.pfx, cert.senha, CNPJ_ESC);
  const c = db.prepare(`INSERT INTO clientes (nome, documento, cep, logradouro, numero, bairro, municipio, uf, municipio_ibge)
    VALUES ('Cliente Teste Ltda', ?, '29000000', 'Rua A', '10', 'Centro', 'Vitória', 'ES', '3205309')`).run(CNPJ_CLI);
  const f = (comp: string, status = "paga") => Number(db.prepare(`INSERT INTO faturas (cliente_id, sistema_id, descricao, competencia, valor_centavos, vencimento, status)
    VALUES (?, 1, 'Honorários', ?, 45000, ?, ?)`).run(c.lastInsertRowid, comp, `${comp}-10`, status).lastInsertRowid);
  return { db, clienteId: Number(c.lastInsertRowid), fatura: f };
}

const xmlNfse = (chave: string, n: string) => `<NFSe xmlns="http://www.sped.fazenda.gov.br/nfse"><infNFSe Id="NFS${chave}"><nNFSe>${n}</nNFSe></infNFSe></NFSe>`;
const CHAVE = "32053092211222333000181000000000000126110000000016"; // 50 posições

/** Provedor falso em memória: conta chamadas e responde conforme o roteiro. */
function provedorFalso(roteiro: Partial<{ emitir: (xml: string) => Promise<RespostaEmissao> }> = {}) {
  const chamadas = { emitir: 0, consultarDps: 0, cancelar: 0 };
  const emitidas = new Map<string, string>(); // idDps -> chave
  const p: ProvedorNfse = {
    async emitir(xml) {
      chamadas.emitir++;
      assert.ok(assinaturaValida(xml, cert.certPem), "DPS chega assinada");
      const id = /Id="(DPS\d+)"/.exec(xml)![1];
      if (roteiro.emitir) return roteiro.emitir(xml);
      emitidas.set(id, CHAVE);
      return { ok: true, chaveAcesso: CHAVE, numeroNfse: "16", xmlNfse: xmlNfse(CHAVE, "16"), idDps: id, alertas: [], bruto: {} };
    },
    async consultar(chave) { return { ok: true, status: 200, xmlNfse: xmlNfse(chave, "16"), erros: [] }; },
    async consultarDps(id) {
      chamadas.consultarDps++;
      const ch = emitidas.get(id);
      return ch ? { ok: true, status: 200, chaveAcesso: ch, erros: [] } : { ok: false, status: 404, erros: [] };
    },
    async cancelar(_ch, xml) {
      chamadas.cancelar++;
      assert.ok(assinaturaValida(xml, cert.certPem));
      return { ok: true, status: 201, xmlEvento: "<evento/>", erros: [] };
    },
    async consultarCancelamento() { return { ok: false, status: 404, erros: [] }; },
    async baixarDanfse() { return { ok: true, status: 200, pdf: Buffer.from("%PDF-1.4 teste"), erros: [] }; },
  };
  return { p, chamadas, emitidas };
}

test("NFS-e: DPS nos dois leiautes passa no XSD oficial antes e depois de assinar", async () => {
  for (const l of ["rtc", "atual"] as const) {
    const d = dadosBase(l);
    assert.deepEqual(conferirDados(d), []);
    const { xml, id } = montarDps(d);
    assert.equal(id.length, 45);
    assert.equal(id, idDps("3205309", CNPJ_ESC, "1", 1));
    assert.ok(!/xmlns:\w+=/.test(xml), "sem prefixo de namespace (E1228)");
    assert.equal((await validarXsd(xml, d.ambiente)).valido, true, `${l} antes`);
    const ass = assinarXml(xml, "infDPS", cert.chavePem, cert.certPem);
    assert.ok(assinaturaValida(ass, cert.certPem));
    const v = await validarXsd(ass, d.ambiente);
    assert.equal(v.valido, true, `${l} depois: ${v.erros.join("; ")}`);
    if (l === "rtc") assert.match(xml, /<IBSCBS>.*<CST>000<\/CST><cClassTrib>000001<\/cClassTrib>/);
    else assert.doesNotMatch(xml, /IBSCBS/);
    assert.match(xml, /<pTotTribSN>6.00<\/pTotTribSN>/);
  }
  // assinatura adulterada não confere
  const ass = assinarXml(montarDps(dadosBase("rtc")).xml, "infDPS", cert.chavePem, cert.certPem);
  assert.equal(assinaturaValida(ass.replace("45000", "4500").replace("450.00", "45.00"), cert.certPem), false);
});

test("NFS-e: conferência de dados aponta o que falta em português", () => {
  const d = dadosBase("rtc");
  d.prestador = { ...FISCAL, cnpj: "", p_tot_trib_sn: "", ibscbs_cst: "" };
  d.tomador = { ...d.tomador, documento: CNPJ_CLI, logradouro: null };
  const e = conferirDados(d).join(" | ");
  assert.match(e, /CNPJ do escritório/);
  assert.match(e, /tributos do Simples/);
  assert.match(e, /IBS\/CBS/);
  assert.match(e, /endereço completo do cliente/);
  const x = dadosBase("rtc"); x.tomador = { ...x.tomador, documento: "12345678900" };
  assert.match(conferirDados(x).join(), /CPF\/CNPJ válido/);
  // Anexo I v1.02: cClassTrib começa pelo CST (E0959) e NBS obrigatório com IBS/CBS (E0322)
  const y = dadosBase("rtc"); y.prestador = { ...FISCAL, ibscbs_cclass: "200001", c_nbs: "" };
  const ey = conferirDados(y).join(" | ");
  assert.match(ey, /comece pelo CST/);
  assert.match(ey, /código NBS/);
  // versão do leiaute: 1.02 na produção restrita, 1.01 na produção
  assert.match(montarDps(dadosBase("rtc")).xml, /versao="1\.02"/);
  assert.match(montarDps(dadosBase("atual")).xml, /versao="1\.01"/);
});

test("NFS-e: pedido de cancelamento passa no XSD e é assinado", async () => {
  const p = montarPedidoCancelamento({ ambiente: "2", chaveAcesso: CHAVE, cnpjAutor: CNPJ_ESC, motivo: "1", descricao: "Valor emitido errado na nota", quando: new Date(), verAplic: "t" });
  assert.equal(p.id.length, 59);
  assert.equal((await validarXsd(p.xml, "2", "pedRegEvento")).valido, true);
  const ass = assinarXml(p.xml, "infPedReg", cert.chavePem, cert.certPem);
  assert.ok(assinaturaValida(ass, cert.certPem));
  assert.equal((await validarXsd(ass, "2", "pedRegEvento")).valido, true);
  // NT 009 item 2.17: a chave da 1.02 tem série da DPS + 4 caracteres alfanuméricos
  const nova = `${CHAVE.slice(0, 40)}00001A9Z1${CHAVE.slice(-1)}`;
  const q = montarPedidoCancelamento({ ambiente: "2", chaveAcesso: nova, cnpjAutor: CNPJ_ESC, motivo: "1", descricao: "Valor emitido errado na nota", quando: new Date(), verAplic: "t" });
  assert.match(q.xml, /versao="1\.02"/);
  assert.equal((await validarXsd(q.xml, "2", "pedRegEvento")).valido, true);
});

test("NFS-e: certificado fica cifrado, sem senha em claro, e mostra validade", () => {
  const db = abrirBanco(":memory:");
  assert.throws(() => abrirPfx(cert.pfx, "errada"), /senha/i);
  const info = guardarCertificado(db, cert.pfx, cert.senha, CNPJ_ESC);
  assert.equal(info.documento, CNPJ_ESC);
  assert.equal(info.aviso, undefined);
  const linha = db.prepare("SELECT * FROM nfse_certificado").get() as { pfx_cifrado: Uint8Array; senha_cifrada: Uint8Array };
  assert.ok(!Buffer.from(linha.senha_cifrada).includes(Buffer.from(cert.senha)), "senha não fica em claro");
  assert.ok(!Buffer.from(linha.pfx_cifrado).equals(cert.pfx), "pfx não fica em claro");
  const i = infoCertificado(db)!;
  assert.ok(i.diasParaVencer >= 363 && i.diasParaVencer <= 366);
  assert.equal(certificadoGuardado(db)!.certPem.replace(/\r/g, "").trim(), cert.certPem.replace(/\r/g, "").trim());
  // chave errada não decifra (GCM autentica)
  assert.throws(() => decifrar(cifrar(Buffer.from("x")), crypto.randomBytes(32)));
  // CNPJ diferente gera aviso
  assert.match(guardarCertificado(db, cert.pfx, cert.senha, "99888777000100").aviso ?? "", /CNPJ/);
});

test("NFS-e: competência, descrição e o que falta na configuração", () => {
  const agora = new Date("2026-12-04T15:00:00Z");
  assert.equal(dataCompetencia("2026-12", agora), "2026-12-04");
  assert.equal(dataCompetencia("2026-11", agora), "2026-11-30");
  assert.equal(dataCompetencia("2026-02", agora), "2026-02-28");
  const f = { competencia: "2026-11", cliente_nome: "Ana", descricao: "Honorários" };
  assert.equal(descricaoDaNota({ ...f, desc_assinatura: null, desc_cliente: null }, "Serviços de {competencia}"), "Serviços de novembro/2026");
  assert.equal(descricaoDaNota({ ...f, desc_assinatura: null, desc_cliente: "Do cliente" }, "x"), "Do cliente");
  assert.equal(descricaoDaNota({ ...f, desc_assinatura: "Da assinatura", desc_cliente: "Do cliente" }, "x"), "Da assinatura");
  const db = abrirBanco(":memory:");
  assert.deepEqual(lerFiscal(db).ambiente, "2", "padrão é produção restrita");
  assert.ok(faltasFiscais(db).includes("certificado A1"));
  const { db: ok } = banco();
  assert.deepEqual(faltasFiscais(ok), []);
});

test("NFS-e: emite, não duplica, numeração sem pular e cancela", async () => {
  const { db, fatura, clienteId } = banco();
  const f1 = fatura("2026-10"), f2 = fatura("2026-11");
  const { p, chamadas } = provedorFalso();

  const pr = await previaNota(db, f1);
  assert.deepEqual(pr!.problemas, []);
  assert.deepEqual(pr!.xsdErros, []);
  assert.equal(pr!.testes, true);
  assert.equal(pr!.numero, 1);

  // dois cliques ao mesmo tempo: só um envio
  const [a, b] = await Promise.all([emitirNota(db, f1, "eu", p), emitirNota(db, f1, "eu", p)]);
  assert.equal([a, b].filter((r) => r.ok).length, 1);
  assert.equal(chamadas.emitir, 1);
  const r3 = await emitirNota(db, f1, "eu", p);
  assert.equal(r3.ok, false);
  assert.equal(chamadas.emitir, 1, "fatura com nota emitida não reenvia");

  await emitirNota(db, f2, "eu", p);
  const nums = (db.prepare("SELECT numero_dps FROM nfse_notas ORDER BY id").all() as { numero_dps: number }[]).map((x) => x.numero_dps);
  assert.deepEqual(nums, [1, 2]);
  assert.equal(notasPorFatura(db, [f1, f2]).get(f1)!.status, "emitida");

  // cancelamento
  const id1 = notasPorFatura(db, [f1]).get(f1)!.id;
  assert.equal((await cancelarNota(db, id1, "1", "curto", "eu", p)).ok, false, "motivo curto");
  assert.equal(chamadas.cancelar, 0);
  const c = await cancelarNota(db, id1, "1", "Valor da nota emitido errado", "eu", p);
  assert.equal(c.ok, true);
  assert.equal((await cancelarNota(db, id1, "1", "Valor da nota emitido errado", "eu", p)).ok, false, "não cancela duas vezes");
  assert.equal(chamadas.cancelar, 1);
  // depois de cancelada, a fatura pode ter nova nota com número novo
  const r4 = await emitirNota(db, f1, "eu", p);
  assert.equal(r4.ok, true);
  assert.equal((db.prepare("SELECT MAX(numero_dps) AS n FROM nfse_notas").get() as { n: number }).n, 3);
  // registro de eventos sem XML, certificado ou senha
  const log = (db.prepare("SELECT payload FROM eventos_integracao WHERE tipo LIKE 'nfse.%'").all() as { payload: string }[]).map((x) => x.payload).join();
  assert.ok(log.length > 0);
  assert.ok(!/<DPS|BEGIN|PRIVATE|senha-do-pfx|Signature/.test(log));
  assert.equal(clienteId > 0, true);
});

test("NFS-e: rejeição reaproveita o número; sem resposta consulta antes de reenviar", async () => {
  const { db, fatura } = banco();
  const f1 = fatura("2026-10"), f2 = fatura("2026-11");
  let modo: "rejeita" | "timeout" | "ok" = "rejeita";
  const falso = provedorFalso({
    async emitir(xml) {
      const id = /Id="(DPS\d+)"/.exec(xml)![1];
      if (modo === "rejeita") return { ok: false, status: 400, erros: [{ codigo: "E0312", descricao: "Tomador não encontrado" }], bruto: {} };
      falso.emitidas.set(id, CHAVE); // a Sefin gerou a nota...
      if (modo === "timeout") throw new Error("Tempo esgotado"); // ...mas a resposta não chegou
      return { ok: true, chaveAcesso: CHAVE, numeroNfse: "16", xmlNfse: xmlNfse(CHAVE, "16"), idDps: id, alertas: [], bruto: {} };
    },
  });
  const r1 = await emitirNota(db, f1, "eu", falso.p);
  assert.equal(r1.ok, false);
  assert.equal(!r1.ok && r1.tipo, "rejeitada");
  modo = "ok";
  const r2 = await emitirNota(db, f1, "eu", falso.p); // "Tentar novamente"
  assert.equal(r2.ok, true);
  assert.equal((db.prepare("SELECT COUNT(*) AS n, MAX(numero_dps) AS m FROM nfse_notas").get() as { n: number; m: number }).m, 1, "mesmo número");

  modo = "timeout";
  const r3 = await emitirNota(db, f2, "eu", falso.p);
  assert.equal(!r3.ok && r3.tipo, "sem_resposta");
  assert.equal(resumoNotas(db).semResposta, 1);
  const antes = falso.chamadas.emitir;
  modo = "ok";
  const r4 = await emitirNota(db, f2, "eu", falso.p);
  assert.equal(r4.ok && r4.recuperada, true, "achou a nota pela consulta da DPS");
  assert.equal(falso.chamadas.emitir, antes, "não reenviou");

  // nota presa em "emitindo" (servidor caiu) é destravada para consulta
  db.prepare("UPDATE nfse_notas SET status = 'emitindo', atualizado_em = datetime('now','-10 minutes') WHERE id = 1").run();
  destravarNotas(db);
  assert.equal((db.prepare("SELECT status FROM nfse_notas WHERE id = 1").get() as { status: string }).status, "erro");
});

test("NFS-e: fila 'Notas para emitir' só sugere e respeita a opção", async () => {
  const { db, fatura } = banco();
  fatura("2026-11", "paga"); fatura("2026-11", "pendente"); fatura("2026-09", "paga");
  assert.equal(filaParaEmitir(db).length, 0, "padrão: desligado");
  gravarFiscal(db, { ...FISCAL, emissao_auto: "ao_baixar", fila_desde: "2026-10" });
  assert.equal(filaParaEmitir(db).length, 1);
  gravarFiscal(db, { ...FISCAL, emissao_auto: "ao_gerar", fila_desde: "2026-10" });
  assert.equal(filaParaEmitir(db).length, 2);
  assert.equal(db.prepare("SELECT COUNT(*) AS n FROM nfse_notas").get()!.n, 0, "nada foi emitido sozinho");
});

test("NFS-e: migração 002 desce e sobe sem perder o resto", async () => {
  const { desfazerMigracao, aplicarMigracoes } = await import("../src/lib/migracoes.ts");
  const { db } = banco();
  desfazerMigracao(db, "002-nfse");
  assert.equal(db.prepare("SELECT name FROM sqlite_master WHERE name = 'nfse_notas'").get(), undefined);
  assert.ok(db.prepare("SELECT COUNT(*) AS n FROM faturas").get());
  aplicarMigracoes(db);
  assert.ok(db.prepare("SELECT name FROM sqlite_master WHERE name = 'nfse_notas'").get());
});

/* ---------------------- Sefin falsa com mTLS de verdade ---------------------- */

function certServidor() {
  const k = forge.pki.rsa.generateKeyPair(2048);
  const c = forge.pki.createCertificate();
  c.publicKey = k.publicKey; c.serialNumber = "02";
  c.validity.notBefore = new Date(Date.now() - 86_400_000); c.validity.notAfter = new Date(Date.now() + 86_400_000);
  const n = [{ name: "commonName", value: "localhost" }];
  c.setSubject(n); c.setIssuer(n);
  c.setExtensions([{ name: "subjectAltName", altNames: [{ type: 2, value: "localhost" }, { type: 7, ip: "127.0.0.1" }] }]);
  c.sign(k.privateKey, forge.md.sha256.create());
  return { cert: forge.pki.certificateToPem(c), key: forge.pki.privateKeyToPem(k.privateKey) };
}

test("NFS-e: provedor fala com a Sefin por mTLS (servidor falso)", async () => {
  const srv = certServidor();
  const pedidos: string[] = [];
  const server = https.createServer({ ...srv, requestCert: true, rejectUnauthorized: true, ca: cert.certPem }, (req, res) => {
    let corpo = "";
    req.on("data", (c) => (corpo += c));
    req.on("end", () => {
      pedidos.push(`${req.method} ${req.url}`);
      res.setHeader("Content-Type", "application/json");
      if (req.method === "POST" && req.url === "/nfse") {
        const dps = deGzipB64(JSON.parse(corpo).dpsXmlGZipB64);
        if (!assinaturaValida(dps, cert.certPem)) { res.statusCode = 400; return res.end(JSON.stringify({ erros: [{ Codigo: "E1235", Descricao: "Assinatura inválida" }] })); }
        res.statusCode = 201;
        return res.end(JSON.stringify({ chaveAcesso: CHAVE, idDps: /Id="(DPS\d+)"/.exec(dps)![1], nfseXmlGZipB64: gzipB64(xmlNfse(CHAVE, "16")) }));
      }
      if (req.method === "GET" && req.url === `/nfse/${CHAVE}`) return res.end(JSON.stringify({ chaveAcesso: CHAVE, nfseXmlGZipB64: gzipB64(xmlNfse(CHAVE, "16")) }));
      if (req.method === "POST" && req.url === `/nfse/${CHAVE}/eventos`) { res.statusCode = 201; return res.end(JSON.stringify({ eventoXmlGZipB64: gzipB64("<evento/>") })); }
      if (req.url === `/danfse/${CHAVE}`) { res.setHeader("Content-Type", "application/pdf"); return res.end("%PDF-1.4"); }
      if (req.url?.startsWith("/parametros_municipais/")) return res.end("{}");
      res.statusCode = 404; res.end(JSON.stringify({ erros: [{ codigo: "E404", descricao: "Não encontrado" }] }));
    });
  });
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
  const base = `https://127.0.0.1:${(server.address() as AddressInfo).port}`;
  try {
    const prov = new SefinNacionalProvider({ ambiente: "2", chavePem: cert.chavePem, certPem: cert.certPem, urls: { sefin: base, adn: base }, ca: srv.cert });
    const ass = assinarXml(montarDps(dadosBase("rtc")).xml, "infDPS", cert.chavePem, cert.certPem);
    const r = await prov.emitir(ass);
    assert.equal(r.ok, true);
    assert.equal(r.ok && r.numeroNfse, "16");
    assert.equal((await prov.consultar(CHAVE)).ok, true);
    assert.equal((await prov.consultarDps("DPS1")).ok, false);
    assert.equal((await prov.cancelar(CHAVE, "<x/>")).ok, true);
    assert.equal((await prov.baixarDanfse(CHAVE)).pdf?.toString(), "%PDF-1.4");
    assert.equal((await prov.testarConexao("3205309")).ok, true);
    // assinatura adulterada volta como rejeição com código
    const ruim = await prov.emitir(ass.replace("<vServ>450.00</vServ>", "<vServ>1.00</vServ>"));
    assert.equal(ruim.ok, false);
    assert.equal(!ruim.ok && ruim.erros[0].codigo, "E1235");
    // sem certificado de cliente o servidor recusa a conexão
    const outro = pfxDeTeste("11222333000181", "x");
    const semAcesso = new SefinNacionalProvider({ ambiente: "2", chavePem: outro.chavePem, certPem: outro.certPem, urls: { sefin: base, adn: base }, ca: srv.cert });
    await assert.rejects(() => semAcesso.emitir(ass));
    assert.ok(pedidos.includes("POST /nfse"));
  } finally {
    server.close();
  }
});

test("emissão com 2 minutos de margem: dhEmi nunca no futuro e competência nunca depois dela (E0008)", async () => {
  const { conferirDados, dataHoraBrasilia, montarDps } = await import("../src/lib/nfse/dps.ts");
  assert.equal(dataHoraBrasilia(new Date("2026-12-23T15:00:00Z")), "2026-12-23T11:58:00-03:00");
  // meia-noite: 00:01 do dia 24 em Brasília sai como 23:59 do dia 23
  assert.equal(dataHoraBrasilia(new Date("2026-12-24T03:01:00Z")), "2026-12-23T23:59:00-03:00");
  assert.equal(dataHoraBrasilia(new Date("2026-12-24T03:02:00Z")), "2026-12-24T00:00:00-03:00");
  // virada do ano
  assert.equal(dataHoraBrasilia(new Date("2027-01-01T03:00:30Z")), "2026-12-31T23:58:30-03:00");

  const d = (emissao: string, competencia: string) => ({ ...dadosBase("atual"), emissao: new Date(emissao), competencia });
  const { xml } = montarDps(d("2026-12-24T03:01:00Z", "2026-12-23"));
  assert.match(xml, /<dhEmi>2026-12-23T23:59:00-03:00<\/dhEmi>/); assert.match(xml, /<dCompet>2026-12-23<\/dCompet>/);
  assert.equal(conferirDados(d("2026-12-24T03:01:00Z", "2026-12-23")).length, 0);
  assert.match(conferirDados(d("2027-01-01T03:01:00Z", "2027-01-01")).join(), /esperar 2 minutos/);   // mês acabou de virar
  assert.equal(conferirDados(d("2027-01-01T03:02:00Z", "2027-01-01")).length, 0);
  assert.match(conferirDados(d("2026-12-24T15:00:00Z", "2026-12-25")).join(), /competência no futuro/);
});

test("emissão perto da meia-noite: a nota do mês sai com a competência no dia da emissão", async () => {
  for (const [agora, dia] of [["2026-12-24T03:01:00Z", "2026-12-23"], ["2026-12-24T03:03:00Z", "2026-12-24"]] as const) {
    const { db, fatura } = banco();
    let xml = "";
    const p = provedorFalso({ emitir: async (x) => { xml = x; return { tipo: "erro", mensagem: "parou aqui" } as unknown as RespostaEmissao; } });
    await emitirNota(db, fatura("2026-12"), "Ana", p.p, new Date(agora)).catch(() => {});
    const comp = /<dCompet>([\d-]+)</.exec(xml)?.[1], emi = /<dhEmi>([\d-]{10})T/.exec(xml)?.[1];
    assert.equal(emi, dia); assert.ok(comp! <= emi!, `${comp} > ${emi}`);
  }
});
