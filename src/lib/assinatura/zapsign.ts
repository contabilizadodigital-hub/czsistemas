import type { AmbienteAssinatura, ContratoCriado, DetalheContrato, NovoContrato, ProvedorAssinatura, SituacaoContrato } from "./provedor.ts";
import { ErroAssinatura } from "./provedor.ts";

/**
 * Cliente da API da ZapSign. Só os endpoints da documentação oficial (cópia em docs/zapsign/):
 * - POST /docs/          criar documento (markdown_text)          documentos_criar-documento.md
 * - GET  /docs/{token}/  detalhar documento                      documentos_detalhar-documento.md
 * - POST /refuse/        cancelar documento                      documentos_cancelar-documentos.md
 * Autenticação: "Authorization: Bearer <token>" (autenticacao_autenticacao.md).
 * Sandbox e produção têm hosts e tokens diferentes (ambiente-de-testes.md).
 * Nenhum envio automático pela ZapSign: e-mails e WhatsApp dela ficam desligados; o link é você quem manda.
 */

export const HOSTS_ZAPSIGN: Record<AmbienteAssinatura, string> = {
  sandbox: "https://sandbox.api.zapsign.com.br/api/v1",
  producao: "https://api.zapsign.com.br/api/v1",
};

export type PedidoHttp = { metodo: "GET" | "POST"; url: string; cabecalhos: Record<string, string>; corpo?: string };
export type RespostaHttp = { status: number; corpo: string };
export type Transporte = (p: PedidoHttp) => Promise<RespostaHttp>;

export const transporteFetch: Transporte = async (p) => {
  const r = await fetch(p.url, { method: p.metodo, headers: p.cabecalhos, body: p.corpo, signal: AbortSignal.timeout(30_000) });
  return { status: r.status, corpo: await r.text() };
};

/** Mensagens dos erros listados em status-de-erros.md. */
const ERROS: Record<number, string> = {
  400: "A ZapSign recusou os dados enviados.",
  401: "A ZapSign não aceitou o token. Confira o token em Configurações.",
  402: "A conta ZapSign não tem plano de API (obrigatório em produção).",
  403: "A ZapSign negou o acesso. Confira se o token é do ambiente escolhido (sandbox ou produção).",
  404: "A ZapSign não encontrou o documento.",
  406: "A ZapSign não aceitou o formato do pedido.",
  429: "Muitos pedidos seguidos à ZapSign. Tente de novo em instantes.",
};

/** Códigos de erro do cancelamento (documentos_cancelar-documentos.md). */
const ERROS_CANCELAR: Record<string, string> = {
  document_already_signed: "O contrato já foi assinado e não pode mais ser cancelado.",
  document_already_refused: "O contrato já estava cancelado na ZapSign.",
};

function situacaoDoc(s: unknown): SituacaoContrato {
  if (s === "pending") return "pendente";
  if (s === "signed") return "assinado";
  if (s === "refused") return "cancelado";
  return "desconhecido";
}

type SignerZ = { token?: string; status?: string; sign_url?: string; signed_at?: string | null };
type DocZ = { token?: string; status?: string; signed_file?: string | null; signers?: SignerZ[] };

/** Só os dígitos do celular brasileiro, sem o 55 (a ZapSign pede o país em phone_country). */
export function telefoneZapsign(tel: string | null): string | null {
  let d = (tel ?? "").replace(/\D/g, "");
  if (d.length >= 12 && d.startsWith("55")) d = d.slice(2);
  return d.length >= 10 && d.length <= 11 ? d : null;
}

export class ZapSign implements ProvedorAssinatura {
  readonly nome = "ZapSign";
  private o: { ambiente: AmbienteAssinatura; token: string; transporte?: Transporte };
  constructor(o: { ambiente: AmbienteAssinatura; token: string; transporte?: Transporte }) { this.o = o; }

  /** ZAPSIGN_SANDBOX_URL: só para testes com servidor falso, e só no sandbox (produção é sempre o host oficial). */
  private get base() {
    const teste = process.env.ZAPSIGN_SANDBOX_URL?.trim();
    return this.o.ambiente === "sandbox" && teste ? teste.replace(/\/+$/, "") : HOSTS_ZAPSIGN[this.o.ambiente];
  }

  private async chamar(metodo: "GET" | "POST", caminho: string, corpo?: unknown): Promise<unknown> {
    const t = this.o.transporte ?? transporteFetch;
    let r: RespostaHttp;
    try {
      r = await t({
        metodo, url: `${this.base}${caminho}`,
        cabecalhos: { Authorization: `Bearer ${this.o.token}`, "Content-Type": "application/json", Accept: "application/json", "User-Agent": "CentralEscritorio/1.0" },
        corpo: corpo === undefined ? undefined : JSON.stringify(corpo),
      });
    } catch {
      throw new ErroAssinatura("Não foi possível falar com a ZapSign agora. Tente de novo.");
    }
    let json: unknown = null;
    try { json = r.corpo ? JSON.parse(r.corpo) : null; } catch { /* corpo não-JSON */ }
    if (r.status < 200 || r.status >= 300) {
      const texto = r.corpo ?? "";
      const cod = Object.keys(ERROS_CANCELAR).find((k) => texto.includes(k));
      throw new ErroAssinatura(cod ? ERROS_CANCELAR[cod] : ERROS[r.status] ?? `A ZapSign respondeu com erro ${r.status}.`, r.status);
    }
    return json;
  }

  async criar(c: NovoContrato): Promise<ContratoCriado> {
    const tel = telefoneZapsign(c.signatario.telefone);
    const signer: Record<string, unknown> = {
      name: c.signatario.nome.slice(0, 255),
      lock_name: true,
      send_automatic_email: false,
      send_automatic_whatsapp: false,
      external_id: c.idExterno,
    };
    if (c.signatario.email) signer.email = c.signatario.email;
    if (tel) { signer.phone_country = "55"; signer.phone_number = tel; }
    const corpo: Record<string, unknown> = {
      name: c.titulo.slice(0, 255),
      markdown_text: c.markdown,
      lang: "pt-br",
      disable_signer_emails: true,
      external_id: c.idExterno,
      signers: [signer],
    };
    if (c.limite) corpo.date_limit_to_sign = c.limite;
    const d = (await this.chamar("POST", "/docs/", corpo)) as DocZ | null;
    if (!d?.token) throw new ErroAssinatura("A ZapSign não devolveu o documento criado.");
    return { token: d.token, situacao: situacaoDoc(d.status), linkAssinatura: d.signers?.[0]?.sign_url ?? null };
  }

  async detalhar(token: string): Promise<DetalheContrato> {
    if (!/^[\w-]{6,80}$/.test(token)) throw new ErroAssinatura("Token de documento inválido.");
    const d = (await this.chamar("GET", `/docs/${encodeURIComponent(token)}/`)) as DocZ | null;
    const s = d?.signers?.[0];
    return {
      token, situacao: situacaoDoc(d?.status),
      signatario: s ? { situacao: s.status ?? "", assinadoEm: s.signed_at ?? null, linkAssinatura: s.sign_url ?? null } : null,
      arquivoAssinado: d?.signed_file ?? null,
    };
  }

  async cancelar(token: string, motivo: string): Promise<void> {
    await this.chamar("POST", "/refuse/", { doc_token: token, rejected_reason: motivo.trim().slice(0, 300) || "Cancelado pelo escritório", notify_signer: false });
  }
}
