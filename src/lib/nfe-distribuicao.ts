import fs from "node:fs";
import https from "node:https";
import zlib from "node:zlib";
import type { DatabaseSync } from "node:sqlite";
import { abrirPfx, cifrar, decifrar, type CertificadoAberto } from "./nfse/certificado.ts";
import { normalizarDocumento } from "./formatos.ts";
import { lerConfig } from "./config.ts";
import { marcarItem } from "./documentos.ts";

type DB = DatabaseSync;

/**
 * NF-e dos clientes pela Distribuição DF-e do Ambiente Nacional (NT 2014.002 v1.40, docs/fontes).
 * - Só para clientes que deram o certificado A1 (guardado criptografado, como o do escritório). Sem certificado: segue manual, sem erro.
 * - Só busca no clique. Respeita o ultNSU e a espera de 1 hora pedida pela SEFAZ (cStat 137, 656, ou ultNSU = maxNSU).
 * - Começa em homologação (tpAmb 2). A troca para produção é só sua, em Configurações › Fiscal, com confirmação.
 * - O certificado e a senha nunca vão para a tela nem para os logs.
 */

export const URLS_DIST: Record<"1" | "2", string> = {
  // Portal Nacional da NF-e › Serviços › Relação de Serviços Web, Ambiente Nacional (AN), NFeDistribuicaoDFe 1.00
  "1": "https://www1.nfe.fazenda.gov.br/NFeDistribuicaoDFe/NFeDistribuicaoDFe.asmx",
  "2": "https://hom1.nfe.fazenda.gov.br/NFeDistribuicaoDFe/NFeDistribuicaoDFe.asmx",
};
export const NOME_AMBIENTE_NFE: Record<"1" | "2", string> = { "1": "Produção", "2": "Homologação (testes)" };
const NS_WSDL = "http://www.portalfiscal.inf.br/nfe/wsdl/NFeDistribuicaoDFe";
/** SOAP 1.1 do .asmx: namespace do WSDL + operação. Conferir na homologação (a NT não traz o cabeçalho). */
const SOAP_ACTION = `${NS_WSDL}/nfeDistDFeInteresse`;

/** Código IBGE da UF (cUFAutor, opcional no pedido). */
export const UF_IBGE: Record<string, string> = {
  RO: "11", AC: "12", AM: "13", RR: "14", PA: "15", AP: "16", TO: "17", MA: "21", PI: "22", CE: "23", RN: "24", PB: "25", PE: "26",
  AL: "27", SE: "28", BA: "29", MG: "31", ES: "32", RJ: "33", SP: "35", PR: "41", SC: "42", RS: "43", MS: "50", MT: "51", GO: "52", DF: "53",
};

export const ESPERA_MS = 60 * 60 * 1000;   // NT: aguardar 1 hora após 137 / 656 / ultNSU = maxNSU
const MAX_PAGINAS = 20;                    // até 50 documentos por página (NT)

/* ------------------------------ certificado do cliente ------------------------------ */

export type InfoCertCliente = { titular: string; documento: string | null; validoDe: string; validoAte: string; emissor: string | null; enviadoEm: string };

export function guardarCertificadoCliente(db: DB, clienteId: number, pfx: Buffer, senha: string, quem: string | null): InfoCertCliente {
  const cli = db.prepare(`SELECT documento FROM clientes WHERE id = ?`).get(clienteId) as { documento: string | null } | undefined;
  if (!cli) throw new Error("Cliente não encontrado.");
  const doc = normalizarDocumento(cli.documento);
  if (!doc) throw new Error("Cadastre o CPF/CNPJ do cliente antes de enviar o certificado.");
  const c = abrirPfx(pfx, senha);
  if (Date.parse(c.validoAte) < Date.now()) throw new Error("Este certificado já está vencido.");
  // A SEFAZ recusa (cStat 593) quando o CNPJ base do certificado é diferente do consultado
  const base = (d: string) => (d.length === 14 ? d.slice(0, 8) : d);
  if (c.documento && base(c.documento) !== base(doc)) throw new Error("O certificado é de outro CPF/CNPJ. Use o certificado A1 do próprio cliente.");
  db.prepare(`INSERT INTO clientes_certificados (cliente_id, pfx_cifrado, senha_cifrada, titular, documento, valido_de, valido_ate, emissor, enviado_em, enviado_por)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, datetime('now'), ?)
      ON CONFLICT(cliente_id) DO UPDATE SET pfx_cifrado = excluded.pfx_cifrado, senha_cifrada = excluded.senha_cifrada, titular = excluded.titular,
        documento = excluded.documento, valido_de = excluded.valido_de, valido_ate = excluded.valido_ate, emissor = excluded.emissor,
        enviado_em = excluded.enviado_em, enviado_por = excluded.enviado_por`)
    .run(clienteId, cifrar(pfx), cifrar(Buffer.from(senha, "utf8")), c.titular, c.documento, c.validoDe, c.validoAte, c.emissor, quem);
  return infoCertificadoCliente(db, clienteId)!;
}

export function infoCertificadoCliente(db: DB, clienteId: number): InfoCertCliente | null {
  const r = db.prepare(`SELECT titular, documento, valido_de, valido_ate, emissor, enviado_em FROM clientes_certificados WHERE cliente_id = ?`).get(clienteId) as Record<string, string> | undefined;
  return r ? { titular: r.titular, documento: r.documento, validoDe: r.valido_de, validoAte: r.valido_ate, emissor: r.emissor, enviadoEm: r.enviado_em } : null;
}

export function removerCertificadoCliente(db: DB, clienteId: number) {
  db.prepare(`DELETE FROM clientes_certificados WHERE cliente_id = ?`).run(clienteId);
}

function certificadoDoCliente(db: DB, clienteId: number): CertificadoAberto | null {
  const r = db.prepare(`SELECT pfx_cifrado, senha_cifrada FROM clientes_certificados WHERE cliente_id = ?`).get(clienteId) as { pfx_cifrado: Uint8Array; senha_cifrada: Uint8Array } | undefined;
  if (!r) return null;
  return abrirPfx(decifrar(Buffer.from(r.pfx_cifrado)), decifrar(Buffer.from(r.senha_cifrada)).toString("utf8"));
}

/** Clientes ativos com certificado guardado (para a busca em lote). */
export function clientesComCertificado(db: DB) {
  return db.prepare(`SELECT c.id, c.nome, c.documento, cc.valido_ate FROM clientes_certificados cc JOIN clientes c ON c.id = cc.cliente_id
    WHERE c.ativo = 1 ORDER BY c.nome`).all() as { id: number; nome: string; documento: string; valido_ate: string }[];
}

/* ------------------------------ pedido e resposta (NT 2014.002) ------------------------------ */

export function montarPedido(o: { ambiente: "1" | "2"; documento: string; uf?: string | null; ultNSU: string }): string {
  const doc = normalizarDocumento(o.documento) ?? "";
  const tagDoc = doc.length === 11 ? `<CPF>${doc}</CPF>` : `<CNPJ>${doc}</CNPJ>`;
  const cuf = o.uf && UF_IBGE[o.uf.toUpperCase()] ? `<cUFAutor>${UF_IBGE[o.uf.toUpperCase()]}</cUFAutor>` : "";
  const dist = `<distDFeInt xmlns="http://www.portalfiscal.inf.br/nfe" versao="1.01"><tpAmb>${o.ambiente}</tpAmb>${cuf}${tagDoc}` +
    `<distNSU><ultNSU>${o.ultNSU.padStart(15, "0")}</ultNSU></distNSU></distDFeInt>`;
  return `<?xml version="1.0" encoding="UTF-8"?><soap:Envelope xmlns:soap="http://schemas.xmlsoap.org/soap/envelope/" ` +
    `xmlns:xsd="http://www.w3.org/2001/XMLSchema" xmlns:xsi="http://www.w3.org/2001/XMLSchema-instance"><soap:Body>` +
    `<nfeDistDFeInteresse xmlns="${NS_WSDL}"><nfeDadosMsg xmlns="${NS_WSDL}">${dist}</nfeDadosMsg></nfeDistDFeInteresse></soap:Body></soap:Envelope>`;
}

const tag = (xml: string, nome: string) => new RegExp(`<(?:\\w+:)?${nome}(?:\\s[^>]*)?>([^<]*)</(?:\\w+:)?${nome}>`).exec(xml)?.[1]?.trim() ?? null;
const bloco = (xml: string, nome: string) => new RegExp(`<(?:\\w+:)?${nome}(?:\\s[^>]*)?>([\\s\\S]*?)</(?:\\w+:)?${nome}>`).exec(xml)?.[1] ?? null;

export type DocZip = { nsu: string; schema: string; xml: string };
export type RespostaDist = { cStat: string; motivo: string; ultNSU: string | null; maxNSU: string | null; docs: DocZip[] };

export function lerResposta(xml: string): RespostaDist {
  const ret = bloco(xml, "retDistDFeInt");
  if (!ret) {
    const falha = tag(xml, "faultstring") ?? tag(xml, "Text") ?? xml.replace(/<[^>]+>/g, " ").replace(/\s+/g, " ").trim().slice(0, 200);
    throw new Error(`Resposta inesperada da SEFAZ: ${falha || "vazia"}`);
  }
  const docs: DocZip[] = [];
  for (const m of ret.matchAll(/<(?:\w+:)?docZip\s([^>]*)>([^<]*)<\/(?:\w+:)?docZip>/g)) {
    const nsu = /NSU="(\d+)"/.exec(m[1])?.[1];
    const schema = /schema="([^"]+)"/.exec(m[1])?.[1];
    if (!nsu || !schema) continue;
    docs.push({ nsu, schema, xml: zlib.gunzipSync(Buffer.from(m[2].trim(), "base64")).toString("utf8") });
  }
  return { cStat: tag(ret, "cStat") ?? "", motivo: tag(ret, "xMotivo") ?? "", ultNSU: tag(ret, "ultNSU"), maxNSU: tag(ret, "maxNSU"), docs };
}

const SITUACAO: Record<string, string> = { "1": "autorizada", "2": "denegada", "3": "cancelada" };

export type DocLido = {
  tipo: "resumo" | "completa" | "evento" | "outro"; chave: string | null; emitenteDoc: string | null; emitenteNome: string | null;
  emitidaEm: string | null; valorCentavos: number | null; situacao: string | null;
};

/** Lê o que interessa de cada documento (resNFe, procNFe, resEvento, procEventoNFe). */
export function lerDocumento(d: DocZip): DocLido {
  const x = d.xml;
  const centavos = (v: string | null) => (v && /^\d+(\.\d+)?$/.test(v) ? Math.round(Number(v) * 100) : null);
  if (/^resNFe/i.test(d.schema)) {
    return { tipo: "resumo", chave: tag(x, "chNFe"), emitenteDoc: tag(x, "CNPJ") ?? tag(x, "CPF"), emitenteNome: tag(x, "xNome"),
      emitidaEm: tag(x, "dhEmi"), valorCentavos: centavos(tag(x, "vNF")), situacao: SITUACAO[tag(x, "cSitNFe") ?? ""] ?? null };
  }
  if (/^procNFe/i.test(d.schema)) {
    const emit = bloco(x, "emit") ?? "";
    const id = /<(?:\w+:)?infNFe[^>]*\sId="NFe(\d{44})"/.exec(x)?.[1] ?? tag(x, "chNFe");
    return { tipo: "completa", chave: id, emitenteDoc: tag(emit, "CNPJ") ?? tag(emit, "CPF"), emitenteNome: tag(emit, "xNome"),
      emitidaEm: tag(x, "dhEmi"), valorCentavos: centavos(tag(bloco(x, "ICMSTot") ?? "", "vNF")), situacao: "autorizada" };
  }
  if (/evento/i.test(d.schema)) {
    return { tipo: "evento", chave: tag(x, "chNFe"), emitenteDoc: tag(x, "CNPJ") ?? tag(x, "CPF"), emitenteNome: null,
      emitidaEm: tag(x, "dhEvento"), valorCentavos: null, situacao: tag(x, "xEvento") ?? tag(x, "descEvento") };
  }
  return { tipo: "outro", chave: null, emitenteDoc: null, emitenteNome: null, emitidaEm: null, valorCentavos: null, situacao: null };
}

/* ------------------------------ transporte (mTLS com o A1 do cliente) ------------------------------ */

export type Transporte = (url: string, corpo: string, cert: { chavePem: string; certPem: string }) => Promise<{ status: number; corpo: string }>;

function caExtra(): string | undefined {
  const v = process.env.NFE_CA?.trim();
  if (!v) return undefined;
  return v.includes("BEGIN CERTIFICATE") ? v : fs.readFileSync(v, "utf8");
}

export const transportePadrao: Transporte = (url, corpo, cert) => new Promise((resolve, reject) => {
  const dados = Buffer.from(corpo, "utf8");
  const ca = caExtra();
  const req = https.request(url, {
    method: "POST", timeout: 60_000,
    agent: new https.Agent({ key: cert.chavePem, cert: cert.certPem, keepAlive: false, ...(ca ? { ca } : {}) }),
    headers: { "Content-Type": "text/xml; charset=utf-8", SOAPAction: `"${SOAP_ACTION}"`, "Content-Length": dados.length },
  }, (res) => {
    const partes: Buffer[] = [];
    res.on("data", (c) => partes.push(c));
    res.on("end", () => resolve({ status: res.statusCode ?? 0, corpo: Buffer.concat(partes).toString("utf8") }));
  });
  req.on("timeout", () => req.destroy(new Error("Tempo esgotado esperando a SEFAZ.")));
  req.on("error", reject);
  req.write(dados);
  req.end();
});

/* ------------------------------ buscar (no clique) ------------------------------ */

export type ResultadoBusca = { clienteId: number; novas: number; cStat: string | null; motivo: string; esperaAte: string | null; erro?: string };

function urlDist(amb: "1" | "2") {
  return process.env.NFE_DIST_URL || URLS_DIST[amb];
}

export async function buscarNfeCliente(db: DB, clienteId: number, o: { agora?: Date; transporte?: Transporte; quem?: string | null } = {}): Promise<ResultadoBusca> {
  const agora = o.agora ?? new Date();
  const amb = lerConfig(db, "nfe_dist_ambiente") === "1" ? "1" : "2";
  const cli = db.prepare(`SELECT id, documento, uf FROM clientes WHERE id = ?`).get(clienteId) as { id: number; documento: string | null; uf: string | null } | undefined;
  if (!cli?.documento) return { clienteId, novas: 0, cStat: null, motivo: "", esperaAte: null, erro: "Cliente sem CPF/CNPJ." };
  const est = db.prepare(`SELECT ult_nsu, espera_ate FROM nfe_dist_estado WHERE cliente_id = ? AND ambiente = ?`).get(clienteId, amb) as { ult_nsu: string; espera_ate: string | null } | undefined;
  if (est?.espera_ate && Date.parse(est.espera_ate) > agora.getTime()) {
    return { clienteId, novas: 0, cStat: null, motivo: "A SEFAZ pede para esperar antes de consultar de novo.", esperaAte: est.espera_ate };
  }
  let cert: CertificadoAberto | null;
  try { cert = certificadoDoCliente(db, clienteId); } catch { return { clienteId, novas: 0, cStat: null, motivo: "", esperaAte: null, erro: "Não consegui abrir o certificado guardado. Envie de novo." }; }
  if (!cert) return { clienteId, novas: 0, cStat: null, motivo: "", esperaAte: null, erro: "Cliente sem certificado A1." };
  if (Date.parse(cert.validoAte) < agora.getTime()) return { clienteId, novas: 0, cStat: null, motivo: "", esperaAte: null, erro: "O certificado do cliente venceu." };

  const enviar = o.transporte ?? transportePadrao;
  let ult = est?.ult_nsu ?? "000000000000000";
  let novas = 0, ultimo: RespostaDist | null = null, espera: string | null = null, erro: string | undefined;
  const ins = db.prepare(`INSERT OR IGNORE INTO nfe_recebidas (cliente_id, ambiente, nsu, schema_xml, tipo, chave, direcao, emitente_doc, emitente_nome, emitida_em, valor_centavos, situacao, xml)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`);
  const docCli = normalizarDocumento(cli.documento)!;
  const base = (d: string | null) => (d && d.length === 14 ? d.slice(0, 8) : d);

  for (let pag = 0; pag < MAX_PAGINAS; pag++) {
    let r: { status: number; corpo: string };
    try {
      r = await enviar(urlDist(amb), montarPedido({ ambiente: amb, documento: docCli, uf: cli.uf, ultNSU: ult }), cert);
      ultimo = lerResposta(r.corpo);
    } catch (e) {
      erro = (e as Error).message.slice(0, 300);
      break;
    }
    if (ultimo.cStat === "138") {
      for (const d of ultimo.docs) {
        const l = lerDocumento(d);
        const direcao = l.tipo === "evento" || l.tipo === "outro" ? null : base(normalizarDocumento(l.emitenteDoc)) === base(docCli) ? "emitida" : "recebida";
        novas += Number(ins.run(clienteId, amb, d.nsu, d.schema, l.tipo, l.chave, direcao, l.emitenteDoc, l.emitenteNome, l.emitidaEm, l.valorCentavos, l.situacao, d.xml).changes);
      }
    }
    if (ultimo.ultNSU && /^\d+$/.test(ultimo.ultNSU)) ult = ultimo.ultNSU;
    // 137 = nada novo; 656 = consumo indevido; ultNSU = maxNSU = chegou ao fim. Em todos: esperar 1 hora.
    const fim = ultimo.cStat !== "138" || !ultimo.maxNSU || Number(ult) >= Number(ultimo.maxNSU);
    if (fim) {
      if (["137", "138", "656"].includes(ultimo.cStat)) espera = new Date(agora.getTime() + ESPERA_MS).toISOString();
      break;
    }
  }

  db.prepare(`INSERT INTO nfe_dist_estado (cliente_id, ambiente, ult_nsu, max_nsu, consultado_em, espera_ate, cstat, motivo) VALUES (?, ?, ?, ?, ?, ?, ?, ?)
    ON CONFLICT(cliente_id, ambiente) DO UPDATE SET ult_nsu = excluded.ult_nsu, max_nsu = excluded.max_nsu, consultado_em = excluded.consultado_em,
      espera_ate = excluded.espera_ate, cstat = excluded.cstat, motivo = excluded.motivo`)
    .run(clienteId, amb, ult, ultimo?.maxNSU ?? null, agora.toISOString(), espera, ultimo?.cStat ?? null, erro ?? ultimo?.motivo ?? null);
  if (novas) marcarChecklistNotas(db, clienteId, o.quem ?? "SEFAZ (NF-e)");
  return { clienteId, novas, cStat: ultimo?.cStat ?? null, motivo: ultimo?.motivo ?? "", esperaAte: espera, ...(erro ? { erro } : !ultimo || ["137", "138"].includes(ultimo.cStat) ? {} : { erro: `${ultimo.cStat} ${ultimo.motivo}` }) };
}

/**
 * Marca no checklist de Documentos o item de notas do mês da nota (referência = mês de emissão):
 * recebidas → item com "compra"; emitidas → item com "venda"/"serviço". Só itens pendentes.
 */
export function marcarChecklistNotas(db: DB, clienteId: number, quem: string): number {
  const meses = db.prepare(`SELECT DISTINCT substr(emitida_em, 1, 7) AS ref, direcao FROM nfe_recebidas
    WHERE cliente_id = ? AND direcao IS NOT NULL AND emitida_em IS NOT NULL`).all(clienteId) as { ref: string; direcao: "emitida" | "recebida" }[];
  let n = 0;
  for (const m of meses) {
    const itens = db.prepare(`SELECT i.id, t.nome FROM documentos_itens i JOIN documentos_tipos t ON t.id = i.tipo_id
      WHERE i.cliente_id = ? AND i.referencia = ? AND i.status = 'pendente'`).all(clienteId, m.ref) as { id: number; nome: string }[];
    const re = m.direcao === "recebida" ? /compra|entrada/i : /venda|servi|sa[ií]da|emitid/i;
    const alvo = itens.filter((i) => /nota/i.test(i.nome) && re.test(i.nome));
    if (alvo.length === 1) { marcarItem(db, alvo[0].id, "recebido", quem); n++; }
  }
  return n;
}

/* ------------------------------ telas e Cz ------------------------------ */

export function estadoDist(db: DB, clienteId: number) {
  const amb = lerConfig(db, "nfe_dist_ambiente") === "1" ? "1" : "2";
  return db.prepare(`SELECT consultado_em, espera_ate, cstat, motivo FROM nfe_dist_estado WHERE cliente_id = ? AND ambiente = ?`).get(clienteId, amb) as
    { consultado_em: string | null; espera_ate: string | null; cstat: string | null; motivo: string | null } | undefined;
}

export type NotaBaixada = { id: number; cliente_id: number; cliente: string; tipo: string; direcao: string | null; chave: string | null; emitente_nome: string | null;
  emitente_doc: string | null; emitida_em: string | null; valor_centavos: number | null; situacao: string | null; ambiente: string };

/** Notas do mês de referência (AAAA-MM), mais recentes primeiro. Eventos ficam de fora. */
export function notasDoMes(db: DB, referencia: string, clienteId?: number): NotaBaixada[] {
  return db.prepare(`SELECT n.id, n.cliente_id, c.nome AS cliente, n.tipo, n.direcao, n.chave, n.emitente_nome, n.emitente_doc, n.emitida_em, n.valor_centavos, n.situacao, n.ambiente
    FROM nfe_recebidas n JOIN clientes c ON c.id = n.cliente_id
    WHERE n.tipo IN ('resumo','completa') AND substr(n.emitida_em, 1, 7) = ? ${clienteId ? "AND n.cliente_id = ?" : ""}
    ORDER BY n.emitida_em DESC LIMIT 300`).all(...(clienteId ? [referencia, clienteId] : [referencia])) as NotaBaixada[];
}

/** Para o Cz (docs/INTEGRACAO.md §6): só notas de produção, ainda não confirmadas. XML como veio da SEFAZ. */
export function notasParaCz(db: DB) {
  return db.prepare(`SELECT n.id, c.documento AS cliente_documento, c.nome AS cliente, n.tipo, n.direcao, n.chave, n.emitida_em, n.valor_centavos, n.situacao, n.schema_xml, n.xml
    FROM nfe_recebidas n JOIN clientes c ON c.id = n.cliente_id
    WHERE n.ambiente = '1' AND n.enviado_cz_em IS NULL ORDER BY n.id LIMIT 50`).all() as Record<string, unknown>[];
}

export function marcarNotasNoCz(db: DB, ids: number[]): number {
  let n = 0;
  for (const id of ids.slice(0, 200)) n += Number(db.prepare(`UPDATE nfe_recebidas SET enviado_cz_em = datetime('now') WHERE id = ? AND enviado_cz_em IS NULL`).run(id).changes);
  return n;
}
