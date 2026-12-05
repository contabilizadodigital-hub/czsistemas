/**
 * Assinatura eletrônica atrás de uma interface: a Central não depende do provedor.
 * Hoje há um provedor (ZapSign, em zapsign.ts). Nada é enviado sozinho: só no clique, com confirmação.
 */

export type AmbienteAssinatura = "sandbox" | "producao";

export type Signatario = { nome: string; email: string | null; telefone: string | null };

export type NovoContrato = {
  titulo: string;
  /** Texto do contrato em Markdown (o provedor gera o PDF). */
  markdown: string;
  signatario: Signatario;
  /** Identificador na Central (ex.: "proposta-12"). */
  idExterno: string;
  /** AAAA-MM-DD: depois disso o link não assina mais. */
  limite?: string | null;
};

export type SituacaoContrato = "pendente" | "assinado" | "cancelado" | "desconhecido";

export type ContratoCriado = { token: string; situacao: SituacaoContrato; linkAssinatura: string | null };

export type DetalheContrato = {
  token: string;
  situacao: SituacaoContrato;
  /** Situação do signatário (abriu o link, assinou...). */
  signatario: { situacao: string; assinadoEm: string | null; linkAssinatura: string | null } | null;
  /** Link temporário (o provedor expira) do PDF assinado. Não é guardado. */
  arquivoAssinado: string | null;
};

export interface ProvedorAssinatura {
  readonly nome: string;
  criar(c: NovoContrato): Promise<ContratoCriado>;
  detalhar(token: string): Promise<DetalheContrato>;
  cancelar(token: string, motivo: string): Promise<void>;
}

export class ErroAssinatura extends Error {
  status: number;
  constructor(msg: string, status = 0) { super(msg); this.status = status; }
}
