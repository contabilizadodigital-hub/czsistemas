import https from "node:https";
import zlib from "node:zlib";
import type { Ambiente, ErroSefin, ProvedorNfse, RespostaEmissao } from "./tipos.ts";

/**
 * Provedor Sefin Nacional NFS-e (Emissor Público Nacional – API), com autenticação mútua (mTLS) pelo certificado A1.
 *
 * Rotas (Manual dos Contribuintes – Emissor Público API, item 1.3 a 1.5):
 *   POST /nfse                          recepção da DPS (geração síncrona da NFS-e)
 *   GET  /nfse/{chaveAcesso}            consulta da NFS-e
 *   GET  /dps/{id}                      chave de acesso a partir do identificador da DPS
 *   POST /nfse/{chaveAcesso}/eventos    pedido de registro de evento (cancelamento)
 * Endereços (página "APIs - Prod. Restrita e Produção" do portal): Swagger da produção restrita em
 * https://sefin.producaorestrita.nfse.gov.br/API/SefinNacional/docs/index e da produção em https://sefin.nfse.gov.br/SefinNacional/docs/index.
 * DANFSe pelo ADN: https://adn[.producaorestrita].nfse.gov.br/danfse/...
 *
 * A área de dados vai compactada em GZip e codificada em Base64 dentro de um JSON (regras E1225/E1226 da recepção).
 * Os nomes das propriedades do JSON estão no Swagger, que só abre com certificado; ver CAMPOS abaixo.
 */

export const URLS: Record<Ambiente, { sefin: string; adn: string }> = {
  "2": { sefin: "https://sefin.producaorestrita.nfse.gov.br/API/SefinNacional", adn: "https://adn.producaorestrita.nfse.gov.br" },
  "1": { sefin: "https://sefin.nfse.gov.br/SefinNacional", adn: "https://adn.nfse.gov.br" },
};

/** Propriedades do JSON da API. Confirmadas no primeiro teste em produção restrita (Configurações › Fiscal › Testar). */
export const CAMPOS = {
  dps: "dpsXmlGZipB64",
  evento: "pedidoRegistroEventoXmlGZipB64",
  nfseResposta: "nfseXmlGZipB64",
  eventoResposta: "eventoXmlGZipB64",
};

export const gzipB64 = (xml: string) => zlib.gzipSync(Buffer.from(xml, "utf8")).toString("base64");
export const deGzipB64 = (b64: string) => zlib.gunzipSync(Buffer.from(b64, "base64")).toString("utf8");

type Resp = { status: number; corpo: Buffer; tipo: string };

/** Lê uma propriedade sem diferenciar maiúsculas (a API devolve "erros"/"Erros", "codigo"/"Codigo"). */
function campo(o: unknown, nome: string): unknown {
  if (!o || typeof o !== "object") return undefined;
  const k = Object.keys(o).find((x) => x.toLowerCase() === nome.toLowerCase());
  return k ? (o as Record<string, unknown>)[k] : undefined;
}

export function errosDe(json: unknown): ErroSefin[] {
  const lista = (campo(json, "erros") ?? campo(json, "erro") ?? campo(json, "alertas")) as unknown;
  const arr = Array.isArray(lista) ? lista : lista ? [lista] : [];
  const out: ErroSefin[] = arr.map((e) => ({
    codigo: String(campo(e, "codigo") ?? campo(e, "code") ?? ""),
    descricao: String(campo(e, "descricao") ?? campo(e, "mensagem") ?? campo(e, "message") ?? ""),
    complemento: campo(e, "complemento") ? String(campo(e, "complemento")) : undefined,
  })).filter((e) => e.codigo || e.descricao);
  if (!out.length && json && typeof json === "object") {
    const msg = campo(json, "mensagem") ?? campo(json, "message") ?? campo(json, "title");
    if (msg) out.push({ codigo: String(campo(json, "status") ?? ""), descricao: String(msg) });
  }
  return out;
}

export class SefinNacionalProvider implements ProvedorNfse {
  private agente: https.Agent;
  private base: { sefin: string; adn: string };
  constructor(opts: { ambiente: Ambiente; chavePem: string; certPem: string; timeoutMs?: number; urls?: { sefin: string; adn: string }; ca?: string }) {
    this.base = opts.urls ?? {
      sefin: process.env.NFSE_SEFIN_URL || URLS[opts.ambiente].sefin,
      adn: process.env.NFSE_ADN_URL || URLS[opts.ambiente].adn,
    };
    this.agente = new https.Agent({ key: opts.chavePem, cert: opts.certPem, keepAlive: false, ...(opts.ca || process.env.NFSE_CA ? { ca: opts.ca ?? process.env.NFSE_CA } : {}) });
    this.timeout = opts.timeoutMs ?? 60_000;
  }
  private timeout: number;

  private pedir(metodo: string, url: string, corpo?: unknown): Promise<Resp> {
    return new Promise((resolve, reject) => {
      const dados = corpo === undefined ? undefined : Buffer.from(JSON.stringify(corpo));
      const req = https.request(url, {
        method: metodo, agent: this.agente, timeout: this.timeout,
        headers: { Accept: "application/json, application/pdf, */*", ...(dados ? { "Content-Type": "application/json", "Content-Length": dados.length } : {}) },
      }, (res) => {
        const partes: Buffer[] = [];
        res.on("data", (c) => partes.push(c));
        res.on("end", () => resolve({ status: res.statusCode ?? 0, corpo: Buffer.concat(partes), tipo: String(res.headers["content-type"] ?? "") }));
      });
      req.on("timeout", () => req.destroy(Object.assign(new Error("Tempo esgotado esperando a Sefin Nacional."), { code: "ETIMEDOUT" })));
      req.on("error", reject);
      if (dados) req.write(dados);
      req.end();
    });
  }

  private json(r: Resp): unknown {
    try { return JSON.parse(r.corpo.toString("utf8")); } catch { return { mensagem: r.corpo.toString("utf8").slice(0, 500) || `HTTP ${r.status}` }; }
  }

  async emitir(dpsAssinada: string): Promise<RespostaEmissao> {
    const r = await this.pedir("POST", `${this.base.sefin}/nfse`, { [CAMPOS.dps]: gzipB64(dpsAssinada) });
    const j = this.json(r);
    const chave = campo(j, "chaveAcesso");
    const nfse = campo(j, CAMPOS.nfseResposta);
    if (r.status >= 200 && r.status < 300 && chave && nfse) {
      const xml = deGzipB64(String(nfse));
      return { ok: true, chaveAcesso: String(chave), numeroNfse: /<nNFSe>(\d+)<\/nNFSe>/.exec(xml)?.[1] ?? null, xmlNfse: xml,
        idDps: campo(j, "idDps") ? String(campo(j, "idDps")) : null, alertas: errosDe({ erros: campo(j, "alertas") }), bruto: semXml(j) };
    }
    return { ok: false, status: r.status, erros: errosDe(j).length ? errosDe(j) : [{ codigo: `HTTP ${r.status}`, descricao: "Resposta inesperada da Sefin Nacional." }], bruto: semXml(j) };
  }

  async consultar(chaveAcesso: string) {
    const r = await this.pedir("GET", `${this.base.sefin}/nfse/${encodeURIComponent(chaveAcesso)}`);
    const j = this.json(r);
    const nfse = campo(j, CAMPOS.nfseResposta);
    return { ok: r.status === 200 && !!nfse, status: r.status, xmlNfse: nfse ? deGzipB64(String(nfse)) : undefined, erros: errosDe(j) };
  }

  async consultarDps(idDps: string) {
    const r = await this.pedir("GET", `${this.base.sefin}/dps/${encodeURIComponent(idDps)}`);
    const j = this.json(r);
    const chave = campo(j, "chaveAcesso");
    return { ok: r.status === 200 && !!chave, status: r.status, chaveAcesso: chave ? String(chave) : undefined, erros: errosDe(j) };
  }

  async cancelar(chaveAcesso: string, pedidoAssinado: string) {
    const r = await this.pedir("POST", `${this.base.sefin}/nfse/${encodeURIComponent(chaveAcesso)}/eventos`, { [CAMPOS.evento]: gzipB64(pedidoAssinado) });
    const j = this.json(r);
    const ev = campo(j, CAMPOS.eventoResposta);
    return { ok: r.status >= 200 && r.status < 300 && !!ev, status: r.status, xmlEvento: ev ? deGzipB64(String(ev)) : undefined, erros: errosDe(j) };
  }

  /** Consulta o evento de cancelamento (GET /nfse/{chave}/eventos/101101/1, item 1.5 d do manual). */
  async consultarCancelamento(chaveAcesso: string) {
    const r = await this.pedir("GET", `${this.base.sefin}/nfse/${encodeURIComponent(chaveAcesso)}/eventos/101101/1`);
    const j = this.json(r);
    const ev = campo(j, CAMPOS.eventoResposta);
    return { ok: r.status === 200 && !!ev, status: r.status, xmlEvento: ev ? deGzipB64(String(ev)) : undefined, erros: errosDe(j) };
  }

  async baixarDanfse(chaveAcesso: string) {
    const r = await this.pedir("GET", `${this.base.adn}/danfse/${encodeURIComponent(chaveAcesso)}`);
    if (r.status === 200 && (r.tipo.includes("pdf") || r.corpo.subarray(0, 4).toString() === "%PDF")) return { ok: true, status: 200, pdf: r.corpo, erros: [] };
    return { ok: false, status: r.status, erros: errosDe(this.json(r)) };
  }

  /** Teste de conexão: consulta os parâmetros do convênio do município (documentado no item 1.2.1 do manual). */
  async testarConexao(municipioIbge: string): Promise<{ ok: boolean; status: number; mensagem: string; erros: ErroSefin[] }> {
    const r = await this.pedir("GET", `${this.base.sefin}/parametros_municipais/${encodeURIComponent(municipioIbge)}/convenio`);
    const j = this.json(r);
    const erros = errosDe(j);
    if (r.status === 200) return { ok: true, status: 200, mensagem: "Conexão com certificado funcionando e município encontrado no Sistema Nacional.", erros: [] };
    if (r.status === 404) return { ok: true, status: 404, mensagem: "Conexão com certificado funcionando, mas o município não foi encontrado no convênio. Confira o código IBGE.", erros };
    if (r.status === 401 || r.status === 403) return { ok: false, status: r.status, mensagem: "A Sefin Nacional recusou o certificado (sem acesso).", erros };
    return { ok: false, status: r.status, mensagem: `Resposta HTTP ${r.status} da Sefin Nacional.`, erros };
  }
}

/** Tira os XMLs grandes antes de guardar a resposta no registro de eventos. */
function semXml(j: unknown) {
  if (!j || typeof j !== "object") return j;
  const o: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(j)) o[k] = /xml/i.test(k) ? "(xml)" : v;
  return o;
}
