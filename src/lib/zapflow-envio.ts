import type { DB } from "./db.ts";
import { sistemaZapflow } from "./fechados.ts";
import type { Fetcher } from "./integracoes.ts";
import { lerConfig } from "./config.ts";
import { brl, dataBR } from "./util.ts";

const MESES = ["janeiro", "fevereiro", "março", "abril", "maio", "junho", "julho", "agosto", "setembro", "outubro", "novembro", "dezembro"];
const mesLongo = (c: string) => `${MESES[Number(c.slice(5, 7)) - 1] ?? c.slice(5, 7)} de ${c.slice(0, 4)}`;

/** Tipo de envio: o ZapFlow usa para escolher o modelo (template) da Meta quando a janela de 24 h está fechada. */
export type TipoEnvio = "cobranca" | "boleto" | "nota" | "guia" | "documentos" | "proposta" | "satisfacao" | "geral";
/** Dados para as variáveis do modelo. Só texto curto, nunca segredo. */
export type DadosModelo = { nome?: string; escritorio?: string; competencia?: string; valor?: string; vencimento?: string; link?: string };

export type PedidoEnvio = {
  telefone: string | null; documento?: string | null; texto: string; chave: string; arquivo?: { nome: string; pdf: Buffer } | null;
  tipo?: TipoEnvio; dados?: DadosModelo;
};

/** Origem da tela da Central → tipo de envio. Cobrança com PDF é boleto. */
export function tipoDaOrigem(origem: string, comPdf = false): TipoEnvio {
  if (origem === "cobranca") return comPdf ? "boleto" : "cobranca";
  if (origem === "nota") return "nota";
  if (origem === "guias") return "guia";
  if (origem === "documentos") return "documentos";
  if (origem === "propostas" || origem === "orcamentos") return "proposta";
  if (origem === "nps") return "satisfacao";
  return "geral";
}

/**
 * Dados do modelo buscados aqui no servidor (nunca do navegador): nome do cliente e do escritório e,
 * quando houver fatura ou nota, competência, valor e vencimento.
 */
export function dadosDoEnvio(db: DB, p: { clienteId?: number | null; faturaId?: number | null; notaId?: number | null; guiaId?: number | null; nome?: string | null; link?: string | null }): DadosModelo {
  const d: DadosModelo = { escritorio: lerConfig(db, "escritorio_nome") };
  const cli = p.clienteId ? db.prepare("SELECT nome FROM clientes WHERE id = ?").get(Number(p.clienteId)) as { nome: string } | undefined : undefined;
  if (cli?.nome) d.nome = cli.nome; else if (p.nome) d.nome = p.nome;
  let faturaId = p.faturaId ? Number(p.faturaId) : null;
  if (!faturaId && p.notaId) {
    const n = db.prepare("SELECT fatura_id FROM nfse_notas WHERE id = ?").get(Number(p.notaId)) as { fatura_id: number } | undefined;
    faturaId = n?.fatura_id ?? null;
  }
  if (faturaId) {
    const f = db.prepare("SELECT competencia, valor_centavos, vencimento FROM faturas WHERE id = ?").get(faturaId) as { competencia: string; valor_centavos: number; vencimento: string } | undefined;
    if (f) { d.competencia = mesLongo(f.competencia); d.valor = brl(f.valor_centavos); d.vencimento = dataBR(f.vencimento); }
  }
  if (p.guiaId) {
    const g = db.prepare("SELECT competencia, valor_centavos, vencimento FROM guias WHERE id = ?").get(Number(p.guiaId)) as { competencia: string | null; valor_centavos: number | null; vencimento: string | null } | undefined;
    if (g?.competencia) d.competencia = mesLongo(g.competencia);
    if (g?.valor_centavos) d.valor = brl(g.valor_centavos);
    if (g?.vencimento) d.vencimento = dataBR(g.vencimento);
  }
  if (p.link) d.link = p.link;
  return d;
}
export type ResultadoEnvio = { ok: true } | { ok: false; erro: string };

/**
 * Envia UMA mensagem pelo ZapFlow (POST /central/enviar) ou, com arquivo, UM PDF com a mensagem como legenda
 * (POST /central/enviar-arquivo). Só é chamado depois do "Enviar" na janela de confirmação.
 * Sem ZapFlow conectado, não envia nada. O texto não vai para nenhum log.
 */
export async function enviarPeloZapflow(db: DB, p: PedidoEnvio, f: Fetcher = fetch): Promise<ResultadoEnvio> {
  const sis = sistemaZapflow(db);
  if (!sis) return { ok: false, erro: "ZapFlow não conectado: configure a URL e o token em Integrações." };
  const texto = p.texto.trim();
  const arq = p.arquivo ?? null;
  if (!texto && !arq) return { ok: false, erro: "Mensagem vazia." };
  const limite = arq ? 1024 : 4096;
  if (texto.length > limite) return { ok: false, erro: `Mensagem longa demais${arq ? " para ir junto com o arquivo" : ""} (máximo de ${limite} caracteres).` };
  if (arq && arq.pdf.length > 5 * 1024 * 1024) return { ok: false, erro: "Arquivo grande demais para enviar (máximo de 5 MB)." };
  const recurso = arq ? "enviar-arquivo" : "enviar";
  const url = sis.api_url!.includes("{recurso}")
    ? sis.api_url!.replace("{recurso}", recurso)
    : `${sis.api_url!.replace(/\/+$/, "")}/central/${recurso}`;
  const corpo: Record<string, unknown> = { telefone: p.telefone ?? "", documento: p.documento ?? "", texto, chave: p.chave.slice(0, 80), tipo: p.tipo ?? "geral" };
  if (p.dados) corpo.dados = p.dados;
  if (arq) corpo.arquivo = { nome: arq.nome, tipo: "application/pdf", base64: arq.pdf.toString("base64") };
  let res: Response;
  try {
    res = await f(url, {
      method: "POST",
      headers: { Authorization: `Bearer ${sis.api_token ?? ""}`, "Content-Type": "application/json", Accept: "application/json" },
      body: JSON.stringify(corpo),
      signal: AbortSignal.timeout(arq ? 60000 : 20000),
    });
  } catch {
    return { ok: false, erro: "O ZapFlow não respondeu. Confira se ele está aberto." };
  }
  if (res.ok) return { ok: true };
  if (res.status === 404) return { ok: false, erro: arq
    ? "Esta versão do ZapFlow não envia arquivos pela Central. Atualize o ZapFlow. Nada foi enviado."
    : "Esta versão do ZapFlow não envia mensagens pela Central. Atualize o ZapFlow." };
  if (res.status === 401 || res.status === 403) return { ok: false, erro: "O ZapFlow recusou o token. Confira em Integrações." };
  const j = (await res.json().catch(() => ({}))) as { error?: string };
  return { ok: false, erro: j.error ? String(j.error).slice(0, 200) : `O ZapFlow respondeu ${res.status}.` };
}
