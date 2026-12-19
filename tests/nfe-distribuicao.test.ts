import { test } from "node:test";
import assert from "node:assert/strict";
import crypto from "node:crypto";
import https from "node:https";
import type { AddressInfo } from "node:net";
import zlib from "node:zlib";
import forge from "node-forge";
import { abrirBanco } from "../src/lib/db.ts";
import { gravarConfig } from "../src/lib/config.ts";
import {
  buscarNfeCliente, clientesComCertificado, guardarCertificadoCliente, infoCertificadoCliente, lerDocumento, lerResposta, marcarNotasNoCz,
  montarPedido, notasDoMes, notasParaCz, removerCertificadoCliente, transportePadrao, type Transporte,
} from "../src/lib/nfe-distribuicao.ts";
import { listaVencimentos } from "../src/lib/vencimentos.ts";
import { pfxDeTeste } from "./nfse/certificado-teste.ts";

process.env.NFSE_CHAVE ??= crypto.randomBytes(32).toString("base64");

const CNPJ = "11444777000161";
const cert = pfxDeTeste(CNPJ, "senha-cliente");
const CHAVE_REC = "32261299888777000166550010000012341000012345";
const CHAVE_EMI = "32261211444777000161550010000000011000000011";

const gz = (xml: string) => zlib.gzipSync(Buffer.from(xml, "utf8")).toString("base64");
const resNFe = (chave: string, cnpjEmit: string, nome: string, valor: string, sit = "1") =>
  `<resNFe xmlns="http://www.portalfiscal.inf.br/nfe" versao="1.00"><chNFe>${chave}</chNFe><CNPJ>${cnpjEmit}</CNPJ><xNome>${nome}</xNome><IE>123</IE>` +
  `<dhEmi>2026-11-10T10:00:00-03:00</dhEmi><tpNF>1</tpNF><vNF>${valor}</vNF><digVal>x</digVal><dhRecbto>2026-11-10T10:00:01-03:00</dhRecbto><nProt>1</nProt><cSitNFe>${sit}</cSitNFe></resNFe>`;
const evento = (chave: string) => `<resEvento xmlns="http://www.portalfiscal.inf.br/nfe" versao="1.00"><cOrgao>91</cOrgao><CNPJ>${CNPJ}</CNPJ><chNFe>${chave}</chNFe>` +
  `<dhEvento>2026-11-11T09:00:00-03:00</dhEvento><tpEvento>110111</tpEvento><nSeqEvento>1</nSeqEvento><xEvento>Cancelamento</xEvento></resEvento>`;
const resposta = (cStat: string, motivo: string, ult: string, max: string, docs: { nsu: string; schema: string; xml: string }[] = []) =>
  `<?xml version="1.0" encoding="utf-8"?><soap:Envelope xmlns:soap="http://schemas.xmlsoap.org/soap/envelope/"><soap:Body>` +
  `<nfeDistDFeInteresseResponse xmlns="http://www.portalfiscal.inf.br/nfe/wsdl/NFeDistribuicaoDFe"><nfeDistDFeInteresseResult>` +
  `<retDistDFeInt xmlns="http://www.portalfiscal.inf.br/nfe" versao="1.01"><tpAmb>2</tpAmb><verAplic>1.4.0</verAplic><cStat>${cStat}</cStat><xMotivo>${motivo}</xMotivo>` +
  `<dhResp>2026-12-19T10:00:00-03:00</dhResp><ultNSU>${ult}</ultNSU><maxNSU>${max}</maxNSU>` +
  (docs.length ? `<loteDistDFeInt>${docs.map((d) => `<docZip NSU="${d.nsu}" schema="${d.schema}">${gz(d.xml)}</docZip>`).join("")}</loteDistDFeInt>` : "") +
  `</retDistDFeInt></nfeDistDFeInteresseResult></nfeDistDFeInteresseResponse></soap:Body></soap:Envelope>`;

function preparar() {
  const db = abrirBanco(":memory:");
  const cli = Number(db.prepare(`INSERT INTO clientes (nome, documento, uf) VALUES ('Padaria', ?, 'ES')`).run(CNPJ).lastInsertRowid);
  const tipo = (n: string) => Number(db.prepare(`INSERT INTO documentos_tipos (nome) VALUES (?)`).run(n).lastInsertRowid);
  const tCompra = tipo("Notas fiscais de compra"), tVenda = tipo("Notas fiscais de venda / serviço");
  const item = (t: number) => Number(db.prepare(`INSERT INTO documentos_itens (cliente_id, tipo_id, mes, referencia) VALUES (?, ?, '2026-12', '2026-11')`).run(cli, t).lastInsertRowid);
  return { db, cli, iCompra: item(tCompra), iVenda: item(tVenda) };
}

test("NF-e: pedido segue a NT 2014.002 e a resposta é lida", () => {
  const p = montarPedido({ ambiente: "2", documento: CNPJ, uf: "ES", ultNSU: "12" });
  assert.match(p, /<nfeDistDFeInteresse xmlns="http:\/\/www.portalfiscal.inf.br\/nfe\/wsdl\/NFeDistribuicaoDFe"><nfeDadosMsg/);
  assert.match(p, /<distDFeInt xmlns="http:\/\/www.portalfiscal.inf.br\/nfe" versao="1.01"><tpAmb>2<\/tpAmb><cUFAutor>32<\/cUFAutor><CNPJ>11444777000161<\/CNPJ><distNSU><ultNSU>000000000000012<\/ultNSU><\/distNSU><\/distDFeInt>/);
  assert.match(montarPedido({ ambiente: "1", documento: "529.982.247-25", ultNSU: "0" }), /<tpAmb>1<\/tpAmb><CPF>52998224725<\/CPF>/);

  const r = lerResposta(resposta("138", "Documento localizado", "000000000000002", "000000000000002", [
    { nsu: "000000000000001", schema: "resNFe_v1.01.xsd", xml: resNFe(CHAVE_REC, "99888777000166", "Fornecedor SA", "1234.56") },
    { nsu: "000000000000002", schema: "resEvento_v1.01.xsd", xml: evento(CHAVE_REC) },
  ]));
  assert.equal(r.cStat, "138");
  assert.equal(r.docs.length, 2);
  const d = lerDocumento(r.docs[0]);
  assert.deepEqual([d.tipo, d.chave, d.emitenteNome, d.valorCentavos, d.situacao], ["resumo", CHAVE_REC, "Fornecedor SA", 123456, "autorizada"]);
  assert.equal(lerDocumento(r.docs[1]).tipo, "evento");
  assert.throws(() => lerResposta("<html>erro</html>"), /Resposta inesperada/);
});

test("NF-e: certificado do cliente guardado criptografado, vencimento e recusa de outro CNPJ", () => {
  const { db, cli } = preparar();
  assert.throws(() => guardarCertificadoCliente(db, cli, cert.pfx, "errada", "eu"), /Senha/);
  const outro = pfxDeTeste("99888777000166", "x");
  assert.throws(() => guardarCertificadoCliente(db, cli, outro.pfx, "x", "eu"), /outro CPF\/CNPJ/);
  const info = guardarCertificadoCliente(db, cli, cert.pfx, "senha-cliente", "eu");
  assert.equal(info.documento, CNPJ);
  const bruto = db.prepare(`SELECT pfx_cifrado, senha_cifrada FROM clientes_certificados`).get() as { pfx_cifrado: Uint8Array; senha_cifrada: Uint8Array };
  assert.ok(!Buffer.from(bruto.senha_cifrada).includes(Buffer.from("senha-cliente")), "senha não fica em texto");
  assert.ok(!Buffer.from(bruto.pfx_cifrado).equals(cert.pfx));
  assert.deepEqual(clientesComCertificado(db).map((c) => c.id), [cli]);
  const v = listaVencimentos(db, "2026-12-19").find((x) => x.chave === `cc${cli}`);
  assert.ok(v && v.tipo === "certificado" && v.cliente === "Padaria");
  removerCertificadoCliente(db, cli);
  assert.equal(infoCertificadoCliente(db, cli), null);
});

test("NF-e: busca no clique, guarda, marca o checklist, respeita a espera e entrega ao Cz", async () => {
  const { db, cli, iCompra, iVenda } = preparar();
  // sem certificado: não consulta, sem erro grave
  const sem = await buscarNfeCliente(db, cli, { transporte: async () => { throw new Error("não devia chamar"); } });
  assert.match(sem.erro ?? "", /sem certificado/);

  guardarCertificadoCliente(db, cli, cert.pfx, "senha-cliente", "eu");
  const pedidos: string[] = [];
  const paginas = [
    resposta("138", "Documento localizado", "000000000000002", "000000000000003", [
      { nsu: "000000000000001", schema: "resNFe_v1.01.xsd", xml: resNFe(CHAVE_REC, "99888777000166", "Fornecedor SA", "1234.56") },
      { nsu: "000000000000002", schema: "resNFe_v1.01.xsd", xml: resNFe(CHAVE_EMI, CNPJ, "Padaria", "50.00") },
    ]),
    resposta("138", "Documento localizado", "000000000000003", "000000000000003", [
      { nsu: "000000000000003", schema: "resEvento_v1.01.xsd", xml: evento(CHAVE_REC) },
    ]),
  ];
  const falsa: Transporte = async (url, corpo, c) => {
    assert.match(c.certPem, /BEGIN CERTIFICATE/);
    assert.match(url, /hom1\.nfe\.fazenda\.gov\.br/, "começa em homologação");
    pedidos.push(/<ultNSU>(\d+)<\/ultNSU>/.exec(corpo)![1]);
    return { status: 200, corpo: paginas.shift() ?? resposta("137", "Nenhum documento localizado", "000000000000003", "000000000000003") };
  };
  const agora = new Date("2026-12-19T13:00:00Z");
  const r = await buscarNfeCliente(db, cli, { transporte: falsa, agora });
  assert.equal(r.novas, 3);
  assert.deepEqual(pedidos, ["000000000000000", "000000000000002"], "continua do ultNSU até o maxNSU");
  assert.ok(r.esperaAte && Date.parse(r.esperaAte) === agora.getTime() + 3_600_000, "chegou ao fim: espera 1 hora");
  const st = (id: number) => (db.prepare(`SELECT status FROM documentos_itens WHERE id = ?`).get(id) as { status: string }).status;
  assert.equal(st(iCompra), "recebido");
  assert.equal(st(iVenda), "recebido");
  const notas = notasDoMes(db, "2026-11", cli);
  assert.deepEqual(notas.map((n) => n.direcao).sort(), ["emitida", "recebida"]);

  // dentro da hora: não consulta
  const cedo = await buscarNfeCliente(db, cli, { transporte: async () => { throw new Error("não devia chamar"); }, agora: new Date("2026-12-19T13:30:00Z") });
  assert.equal(cedo.novas, 0);
  assert.ok(cedo.esperaAte);
  // depois da hora: 137, nada novo, nova espera
  const depois = await buscarNfeCliente(db, cli, { transporte: falsa, agora: new Date("2026-12-19T14:01:00Z") });
  assert.equal(depois.cStat, "137");
  assert.equal(depois.erro, undefined);
  assert.equal(pedidos.at(-1), "000000000000003");

  // homologação não vai para o Cz; produção sim
  assert.equal(notasParaCz(db).length, 0);
  gravarConfig(db, "nfe_dist_ambiente", "1");
  const prod: Transporte = async (url) => {
    assert.match(url, /www1\.nfe\.fazenda\.gov\.br/);
    return { status: 200, corpo: resposta("138", "ok", "000000000000009", "000000000000009", [
      { nsu: "000000000000009", schema: "resNFe_v1.01.xsd", xml: resNFe(CHAVE_REC, "99888777000166", "Fornecedor SA", "10.00") }]) };
  };
  assert.equal((await buscarNfeCliente(db, cli, { transporte: prod, agora })).novas, 1);
  const cz = notasParaCz(db);
  assert.equal(cz.length, 1);
  assert.equal(cz[0].cliente_documento, CNPJ);
  assert.equal(marcarNotasNoCz(db, [Number(cz[0].id)]), 1);
  assert.equal(notasParaCz(db).length, 0);

  // 656 (consumo indevido) também espera 1 hora e aparece como erro
  gravarConfig(db, "nfe_dist_ambiente", "2");
  db.prepare(`UPDATE nfe_dist_estado SET espera_ate = NULL`).run();
  const r656 = await buscarNfeCliente(db, cli, { transporte: async () => ({ status: 200, corpo: resposta("656", "Rejeicao: Consumo Indevido", "000000000000003", "000000000000003") }), agora });
  assert.match(r656.erro ?? "", /656/);
  assert.ok(r656.esperaAte);
});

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

test("NF-e: transporte fala SOAP por mTLS com o A1 do cliente (servidor falso)", async () => {
  const srv = certServidor();
  let visto: { action?: string; tipo?: string; corpo: string } | null = null;
  const server = https.createServer({ ...srv, requestCert: true, rejectUnauthorized: true, ca: cert.certPem }, (req, res) => {
    let corpo = "";
    req.on("data", (c) => (corpo += c));
    req.on("end", () => {
      visto = { action: String(req.headers.soapaction), tipo: String(req.headers["content-type"]), corpo };
      res.setHeader("Content-Type", "text/xml; charset=utf-8");
      res.end(resposta("137", "Nenhum documento localizado", "000000000000000", "000000000000000"));
    });
  });
  await new Promise<void>((ok) => server.listen(0, "127.0.0.1", ok));
  const porta = (server.address() as AddressInfo).port;
  process.env.NFE_CA = srv.cert;
  try {
    const r = await transportePadrao(`https://127.0.0.1:${porta}/NFeDistribuicaoDFe/NFeDistribuicaoDFe.asmx`, montarPedido({ ambiente: "2", documento: CNPJ, ultNSU: "0" }), cert);
    assert.equal(lerResposta(r.corpo).cStat, "137");
    assert.equal(visto!.action, '"http://www.portalfiscal.inf.br/nfe/wsdl/NFeDistribuicaoDFe/nfeDistDFeInteresse"');
    assert.match(visto!.tipo!, /text\/xml/);
    // sem o certificado do cliente o servidor recusa
    await assert.rejects(transportePadrao(`https://127.0.0.1:${porta}/x`, "<a/>", { chavePem: srv.key, certPem: srv.cert }));
  } finally {
    delete process.env.NFE_CA;
    server.close();
  }
});
