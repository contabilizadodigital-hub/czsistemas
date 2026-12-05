import crypto from "node:crypto";
import https from "node:https";

/**
 * Cliente da API Cobrança (Boleto com Pix) v3 do Banco Inter.
 * Tudo aqui segue a especificação oficial em docs/inter/swagger-cobranca-bolepix.yaml e docs/inter/swagger-token.yaml
 * (baixadas de developers.inter.co). Toda chamada usa o certificado da integração (mTLS) + token OAuth.
 * Nada é chamado sozinho: só a partir de um clique na Central.
 */

export type AmbienteInter = "sandbox" | "producao";

export const HOSTS: Record<AmbienteInter, string> = {
  producao: "https://cdpj.partners.bancointer.com.br",
  sandbox: "https://cdpj-sandbox.partners.uatinter.co",
};

/** Escopos usados (os mesmos que precisam estar marcados na integração, no Internet Banking). */
export const ESCOPOS = "boleto-cobranca.read boleto-cobranca.write";

export type PedidoHttp = { metodo: "GET" | "POST" | "PUT" | "PATCH" | "DELETE"; url: string; cabecalhos: Record<string, string>; corpo?: string };
export type RespostaHttp = { status: number; corpo: string };
export type Transporte = (p: PedidoHttp) => Promise<RespostaHttp>;

/** Transporte real: HTTPS com o certificado e a chave da integração (mTLS). */
export function transporteMtls(certPem: string, chavePem: string, timeoutMs = 30_000): Transporte {
  const agente = new https.Agent({ cert: certPem, key: chavePem, keepAlive: false });
  return (p) => new Promise((resolve, reject) => {
    const req = https.request(p.url, { method: p.metodo, agent: agente, headers: p.cabecalhos, timeout: timeoutMs }, (res) => {
      const partes: Buffer[] = [];
      res.on("data", (c: Buffer) => partes.push(c));
      res.on("end", () => resolve({ status: res.statusCode ?? 0, corpo: Buffer.concat(partes).toString("utf8") }));
    });
    req.on("timeout", () => req.destroy(new Error("O Banco Inter não respondeu a tempo.")));
    req.on("error", reject);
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
  private token: { valor: string; ate: number } | null = null;
  private readonly o: OpcoesInter;

  constructor(o: OpcoesInter) { this.o = o; }

  private agora() { return this.o.agora ? this.o.agora() : Date.now(); }
  /** Chave do token compartilhado: ambiente + Client ID + hash do segredo (troca de credencial = token novo). */
  private get chaveToken() {
    return `${this.o.ambiente}|${this.o.clientId}|${crypto.createHash("sha256").update(this.o.clientSecret).digest("hex")}`;
  }
  private get base() { return HOSTS[this.o.ambiente]; }

  /** POST /oauth/v2/token (client_credentials). O token vale 1 hora; renovamos 1 minuto antes. */
  async obterToken(): Promise<string> {
    if (!this.token && this.o.compartilharToken) this.token = tokensEmMemoria.get(this.chaveToken) ?? null;
    if (this.token && this.token.ate > this.agora()) return this.token.valor;
    const corpo = new URLSearchParams({
      client_id: this.o.clientId, client_secret: this.o.clientSecret, grant_type: "client_credentials", scope: ESCOPOS,
    }).toString();
    const r = await this.o.transporte({
      metodo: "POST", url: `${this.base}/oauth/v2/token`,
      cabecalhos: { "Content-Type": "application/x-www-form-urlencoded", Accept: "application/json" }, corpo,
    });
    if (r.status !== 200) throw new ErroInter(mensagemDoProblema(r.status, r.corpo), r.status);
    const j = JSON.parse(r.corpo) as { access_token?: string; expires_in?: number };
    if (!j.access_token) throw new ErroInter("O Inter não devolveu o token.", r.status);
    this.token = { valor: j.access_token, ate: this.agora() + Math.max(60, Number(j.expires_in) || 3600) * 1000 - 60_000 };
    if (this.o.compartilharToken) tokensEmMemoria.set(this.chaveToken, this.token);
    return j.access_token;
  }

  private async chamar(metodo: PedidoHttp["metodo"], caminho: string, corpo?: unknown): Promise<RespostaHttp> {
    const token = await this.obterToken();
    const cabecalhos: Record<string, string> = { Authorization: `Bearer ${token}`, Accept: "application/json" };
    if (corpo !== undefined) cabecalhos["Content-Type"] = "application/json";
    const conta = (this.o.contaCorrente ?? "").replace(/\D/g, "").replace(/^0+/, "");
    if (conta) cabecalhos["x-conta-corrente"] = conta;
    const r = await this.o.transporte({ metodo, url: `${this.base}/cobranca/v3${caminho}`, cabecalhos, corpo: corpo === undefined ? undefined : JSON.stringify(corpo) });
    if (r.status === 401) { this.token = null; if (this.o.compartilharToken) tokensEmMemoria.delete(this.chaveToken); }
    if (r.status < 200 || r.status >= 300) throw new ErroInter(mensagemDoProblema(r.status, r.corpo), r.status);
    return r;
  }

  /** POST /cobrancas → { codigoSolicitacao }. A emissão é assíncrona: os dados do boleto/Pix vêm depois, na consulta. */
  async emitir(c: EmitirCobranca): Promise<string> {
    const r = await this.chamar("POST", "/cobrancas", c);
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
