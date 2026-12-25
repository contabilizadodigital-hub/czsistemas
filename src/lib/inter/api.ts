import crypto from "node:crypto";
import https from "node:https";
import { causaDaRede, pedidoNaoSaiu } from "../erro-rede.ts";

/**
 * Cliente da API Cobrança (Boleto com Pix) v3 do Banco Inter.
 * Tudo aqui segue a especificação oficial em docs/inter/swagger-cobranca-bolepix.yaml e docs/inter/swagger-token.yaml
 * (baixadas de developers.inter.co). Toda chamada usa o certificado da integração (mTLS) + token OAuth.
 * Nada é chamado sozinho: só a partir de um clique na Central.
 */

export type AmbienteInter = "sandbox" | "producao";
export const NOME_AMBIENTE_INTER: Record<AmbienteInter, string> = { sandbox: "ambiente de teste, sandbox", producao: "ambiente de produção" };

export const HOSTS: Record<AmbienteInter, string> = {
  producao: "https://cdpj.partners.bancointer.com.br",
  sandbox: "https://cdpj-sandbox.partners.uatinter.co",
};

/** Escopos usados (os mesmos que precisam estar marcados na integração, no Internet Banking). */
export const ESCOPOS = "boleto-cobranca.read boleto-cobranca.write";
/** Saldo (API Banking, docs/inter/swagger-banking.yaml): pedido num token separado, para não quebrar a cobrança de quem não liberou o extrato. */
export const ESCOPO_SALDO = "extrato.read";

export type PedidoHttp = { metodo: "GET" | "POST" | "PUT" | "PATCH" | "DELETE"; url: string; cabecalhos: Record<string, string>; corpo?: string };
export type RespostaHttp = { status: number; corpo: string };
export type Transporte = (p: PedidoHttp) => Promise<RespostaHttp>;

/** Transporte real: HTTPS com o certificado e a chave da integração (mTLS). */
export function transporteMtls(certPem: string, chavePem: string, timeoutMs = 30_000): Transporte {
  const agente = new https.Agent({ cert: certPem, key: chavePem, keepAlive: false });
  return (p) => new Promise((resolve, reject) => {
    const falhou = (e: Error) => reject(new Error(causaDaRede(e, "o servidor do Inter"), { cause: e }));
    const req = https.request(p.url, { method: p.metodo, agent: agente, headers: p.cabecalhos, timeout: timeoutMs,
      // o padrão do Node desiste de cada IP em 250 ms: numa internet lenta isso virava falha com o servidor no ar
      autoSelectFamilyAttemptTimeout: 5_000 } as https.RequestOptions, (res) => {
      const partes: Buffer[] = [];
      res.on("error", falhou); // conexão cortada no meio da resposta
      res.on("data", (c: Buffer) => partes.push(c));
      res.on("end", () => resolve({ status: res.statusCode ?? 0, corpo: Buffer.concat(partes).toString("utf8") }));
    });
    req.on("timeout", () => req.destroy(Object.assign(new Error("O Banco Inter não respondeu a tempo."), { code: "ETIMEDOUT" })));
    req.on("error", falhou);
    if (p.corpo) req.write(p.corpo);
    req.end();
  });
}

/* ------------------------------ tipos da API ------------------------------ */

export type SituacaoInter =
  | "RECEBIDO" | "A_RECEBER" | "MARCADO_RECEBIDO" | "ATRASADO" | "CANCELADO" | "EXPIRADO" | "FALHA_EMISSAO" | "EM_PROCESSAMENTO" | "PROTESTO";

export type PagadorInter = {
  cpfCnpj: string; tipoPessoa: "FISICA" | "JURIDICA"; nome: string; endereco: string; numero?: string; complemento?: string;
  bairro?: string; cidade: string; uf: string; cep: string; email?: string; ddd?: string; telefone?: string;
};

export type EmitirCobranca = {
  seuNumero: string; valorNominal: number; dataVencimento: string; numDiasAgenda: number; pagador: PagadorInter;
  mensagem?: { linha1?: string };
};

/** Item de GET /cobrancas e corpo de GET /cobrancas/{codigoSolicitacao}. */
export type CobrancaInter = {
  cobranca: {
    codigoSolicitacao: string; seuNumero?: string; situacao: SituacaoInter; dataSituacao?: string; dataVencimento?: string;
    valorNominal?: string | number; valorTotalRecebido?: string; origemRecebimento?: "BOLETO" | "PIX"; motivoCancelamento?: string;
  };
  boleto?: { nossoNumero?: string; linhaDigitavel?: string; codigoBarras?: string };
  pix?: { txid?: string; pixCopiaECola?: string };
};

type Problema = { title?: string; detail?: string; violacoes?: { razao?: string; propriedade?: string; valor?: string }[] };

export class ErroInter extends Error {
  readonly status: number;
  constructor(msg: string, status: number) { super(msg); this.status = status; }
}

/** Mensagem em português a partir do "Problema" da API (title, detail, violacoes). */
export function mensagemDoProblema(status: number, corpo: string): string {
  let p: Problema = {};
  try { p = JSON.parse(corpo) as Problema; } catch { /* corpo não é JSON */ }
  const viol = (p.violacoes ?? []).map((v) => [v.propriedade, v.razao].filter(Boolean).join(": ")).filter(Boolean);
  const base = p.detail || p.title;
  if (base || viol.length) return [base, ...viol].filter(Boolean).join(" · ").slice(0, 500);
  if (status === 401) return "O Inter recusou as credenciais: confira o Client ID, o Client Secret e se o certificado é o da mesma integração.";
  if (status === 403) return "O Inter negou o acesso: confira se a integração tem as permissões de Cobrança (leitura e escrita).";
  if (status === 429) return "Muitas consultas seguidas ao Inter. Espere um minuto e tente de novo.";
  return `O Inter respondeu ${status}.`;
}

/* ------------------------------ cliente ------------------------------ */

type OpcoesInter = {
  ambiente: AmbienteInter; clientId: string; clientSecret: string; transporte: Transporte; contaCorrente?: string | null; agora?: () => number;
  /** Reaproveita o token entre cliques (o Inter limita a 5 pedidos de token por minuto). Só em memória, nunca em disco ou log. */
  compartilharToken?: boolean;
};

const tokensEmMemoria = new Map<string, { valor: string; ate: number }>();

export class InterApi {
  private tokens = new Map<string, { valor: string; ate: number }>();
  private readonly o: OpcoesInter;

  constructor(o: OpcoesInter) { this.o = o; }

  private agora() { return this.o.agora ? this.o.agora() : Date.now(); }
  /** Chave do token compartilhado: ambiente + Client ID + hash do segredo (troca de credencial = token novo). */
  private chaveToken(escopos: string) {
    return `${this.o.ambiente}|${this.o.clientId}|${crypto.createHash("sha256").update(this.o.clientSecret).digest("hex")}|${escopos}`;
  }
  private get base() { return HOSTS[this.o.ambiente]; }

  /** POST /oauth/v2/token (client_credentials). O token vale 1 hora; renovamos 1 minuto antes. Um token por conjunto de escopos. */
  async obterToken(escopos: string = ESCOPOS): Promise<string> {
    const chave = this.chaveToken(escopos);
    let t = this.tokens.get(escopos) ?? null;
    if (!t && this.o.compartilharToken) t = tokensEmMemoria.get(chave) ?? null;
    if (t && t.ate > this.agora()) return t.valor;
    const corpo = new URLSearchParams({
      client_id: this.o.clientId, client_secret: this.o.clientSecret, grant_type: "client_credentials", scope: escopos,
    }).toString();
    const r = await this.o.transporte({
      metodo: "POST", url: `${this.base}/oauth/v2/token`,
      cabecalhos: { "Content-Type": "application/x-www-form-urlencoded", Accept: "application/json" }, corpo,
    });
    if (r.status !== 200) throw new ErroInter(mensagemDoProblema(r.status, r.corpo), r.status);
    const j = JSON.parse(r.corpo) as { access_token?: string; expires_in?: number };
    if (!j.access_token) throw new ErroInter("O Inter não devolveu o token.", r.status);
    t = { valor: j.access_token, ate: this.agora() + Math.max(60, Number(j.expires_in) || 3600) * 1000 - 60_000 };
    this.tokens.set(escopos, t);
    if (this.o.compartilharToken) tokensEmMemoria.set(chave, t);
    return j.access_token;
  }

  private async pedir(metodo: PedidoHttp["metodo"], url: string, escopos: string, corpo?: unknown): Promise<RespostaHttp> {
    const token = await this.obterToken(escopos);
    const cabecalhos: Record<string, string> = { Authorization: `Bearer ${token}`, Accept: "application/json" };
    if (corpo !== undefined) cabecalhos["Content-Type"] = "application/json";
    const conta = (this.o.contaCorrente ?? "").replace(/\D/g, "").replace(/^0+/, "");
    if (conta) cabecalhos["x-conta-corrente"] = conta;
    const r = await this.o.transporte({ metodo, url, cabecalhos, corpo: corpo === undefined ? undefined : JSON.stringify(corpo) });
    if (r.status === 401) { this.tokens.delete(escopos); if (this.o.compartilharToken) tokensEmMemoria.delete(this.chaveToken(escopos)); }
    if (r.status < 200 || r.status >= 300) throw new ErroInter(mensagemDoProblema(r.status, r.corpo), r.status);
    return r;
  }

  private chamar(metodo: PedidoHttp["metodo"], caminho: string, corpo?: unknown): Promise<RespostaHttp> {
    return this.pedir(metodo, `${this.base}/cobranca/v3${caminho}`, ESCOPOS, corpo);
  }

  /** GET /banking/v2/saldo (sem dataSaldo: saldo atual). Devolve o "disponivel" em centavos. */
  async saldo(): Promise<{ disponivel_centavos: number; data_referencia: string | null }> {
    let r: RespostaHttp;
    try {
      r = await this.pedir("GET", `${this.base}/banking/v2/saldo`, ESCOPO_SALDO);
    } catch (e) {
      if (e instanceof ErroInter && e.status === 403) throw new ErroInter("O Inter negou o saldo: marque a permissão de Extrato (consulta) na integração, no Internet Banking.", 403);
      throw e;
    }
    const j = JSON.parse(r.corpo) as { disponivel?: number | string; dataReferencia?: string };
    const v = Number(j.disponivel);
    if (j.disponivel === undefined || !Number.isFinite(v)) throw new ErroInter("O Inter não devolveu o saldo disponível.", r.status);
    const ref = j.dataReferencia && /^\d{2}\/\d{2}\/\d{4}$/.test(j.dataReferencia) ? j.dataReferencia.split("/").reverse().join("-") : null;
    return { disponivel_centavos: Math.round(v * 100), data_referencia: ref };
  }

  /** POST /cobrancas → { codigoSolicitacao }. A emissão é assíncrona: os dados do boleto/Pix vêm depois, na consulta. */
  async emitir(c: EmitirCobranca): Promise<string> {
    await this.obterToken(); // falha aqui = nada foi pedido ainda
    let r: RespostaHttp;
    try {
      r = await this.chamar("POST", "/cobrancas", c);
    } catch (e) {
      // sem resposta depois do pedido: o boleto pode existir no banco. Não sugerir repetir, para não cobrar o cliente duas vezes.
      if (e instanceof ErroInter || pedidoNaoSaiu(e)) throw e;
      throw new Error("o Inter não confirmou se criou o boleto. Antes de gerar de novo, confira no Internet Banking se ele já existe, para não cobrar duas vezes.", { cause: e });
    }
    const j = JSON.parse(r.corpo) as { codigoSolicitacao?: string };
    if (!j.codigoSolicitacao) throw new ErroInter("O Inter não devolveu o código da cobrança.", r.status);
    return j.codigoSolicitacao;
  }

  /** GET /cobrancas/{codigoSolicitacao} */
  async recuperar(codigo: string): Promise<CobrancaInter> {
    const r = await this.chamar("GET", `/cobrancas/${encodeURIComponent(codigo)}`);
    return JSON.parse(r.corpo) as CobrancaInter;
  }

  /** GET /cobrancas (paginado, até 1000 por página), filtrando pela data de emissão. */
  async listarPorEmissao(dataInicial: string, dataFinal: string): Promise<CobrancaInter[]> {
    const todas: CobrancaInter[] = [];
    for (let pagina = 0; pagina < 50; pagina++) {
      // nomes conforme components.parameters da especificação: paginacao.itensPorPagina e paginacao.paginaAtual
      const q = new URLSearchParams({
        dataInicial, dataFinal, filtrarDataPor: "EMISSAO", "paginacao.itensPorPagina": "1000", "paginacao.paginaAtual": String(pagina),
      });
      const r = await this.chamar("GET", `/cobrancas?${q}`);
      const j = JSON.parse(r.corpo) as { cobrancas?: CobrancaInter[]; ultimaPagina?: boolean; totalPaginas?: number };
      todas.push(...(j.cobrancas ?? []));
      if (j.ultimaPagina !== false || (j.totalPaginas !== undefined && pagina + 1 >= j.totalPaginas)) break;
    }
    return todas;
  }

  /** POST /cobrancas/{codigoSolicitacao}/cancelar { motivoCancelamento } (máximo de 50 caracteres). */
  async cancelar(codigo: string, motivo: string): Promise<void> {
    await this.chamar("POST", `/cobrancas/${encodeURIComponent(codigo)}/cancelar`, { motivoCancelamento: motivo.slice(0, 50) });
  }

  /** GET /cobrancas/{codigoSolicitacao}/pdf → { pdf: base64 } */
  async pdf(codigo: string): Promise<Buffer> {
    const r = await this.chamar("GET", `/cobrancas/${encodeURIComponent(codigo)}/pdf`);
    const j = JSON.parse(r.corpo) as { pdf?: string };
    if (!j.pdf) throw new ErroInter("O Inter não devolveu o PDF.", r.status);
    return Buffer.from(j.pdf, "base64");
  }
}
