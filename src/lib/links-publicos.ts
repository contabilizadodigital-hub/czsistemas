import { plural } from "./util.ts";
import type { DatabaseSync } from "node:sqlite";
import { CORES_DESTAQUE, lerConfig } from "./config.ts";
import { registrarEvento } from "./integracoes.ts";
import { responderPorLink } from "./nps.ts";
import { receberArquivo } from "./arquivos-recebidos.ts";
import { clienteDoToken } from "./portal-cliente.ts";
import {
  NOME_CICLO, aceitarProposta, pdfContratoPublico, pedirAjudaContrato, proposta, propostaPublica, receberContratoAssinado, recusarPropostaPublica,
} from "./propostas.ts";

type DB = DatabaseSync;

/**
 * Links públicos (proposta, contrato pelo gov.br e pesquisa de satisfação) pelo site do escritório.
 *
 * A Central roda no computador do escritório e não fica exposta na internet. Por isso:
 * - no clique que cria a proposta, gera o contrato ou prepara a pesquisa, a Central publica no site
 *   só o que o cliente pode ver (e o PDF do contrato);
 * - o cliente abre {site}/api/link.php?t=TOKEN, mesmo com o computador da Central desligado;
 * - as respostas (aceite, recusa, contrato assinado, nota) ficam no site até a Central buscar,
 *   na sincronização ou no botão "Buscar respostas". Depois de gravadas aqui, saem do site.
 * Sem o site conectado, os links continuam abrindo só neste computador (como antes).
 */

export type ItemPublico = {
  token: string; tipo: "proposta" | "nps" | "portal"; dados: Record<string, unknown>; pdf?: Buffer | null;
  /** Portal: todos os arquivos da página (os que não vierem saem do site). */
  arquivos?: { chave: string; nome: string; mime: string; conteudo: Buffer }[];
};
export type RespostaSite = {
  id: number; token: string; tipo: "aceite" | "recusa" | "contrato" | "contrato_ajuda" | "nps" | string;
  dados: Record<string, unknown>; arquivo: Buffer | null; ip: string | null; criado: string;
};

/** Provedor do canal público (o site em PHP; nos testes, um site simulado). */
export interface CanalLinks {
  publicar(itens: ItemPublico[]): Promise<void>;
  remover(tokens: string[]): Promise<void>;
  respostas(): Promise<RespostaSite[]>;
  confirmar(ids: number[]): Promise<void>;
}

export type Fetcher = (url: string, init: RequestInit) => Promise<Response>;

/** O site do escritório (api/central-links-api.php, arquivo próprio), com o mesmo token da sincronização. */
export class SiteLinks implements CanalLinks {
  readonly api: string;
  readonly token: string;
  readonly f: Fetcher;
  constructor(o: { api: string; token: string; fetcher?: Fetcher }) {
    this.api = o.api; this.token = o.token; this.f = o.fetcher ?? fetch;
  }
  private async chamar(acao: string, corpo?: unknown): Promise<unknown> {
    const res = await this.f(`${this.api}?acao=${acao}`, {
      method: corpo === undefined ? "GET" : "POST",
      headers: { Authorization: `Bearer ${this.token}`, Accept: "application/json", ...(corpo === undefined ? {} : { "Content-Type": "application/json" }) },
      body: corpo === undefined ? undefined : JSON.stringify(corpo),
      signal: AbortSignal.timeout(30_000),
    });
    if (res.status === 401) throw new Error("O site recusou o token. Baixe de novo o central-config.php em Integrações e envie para a pasta api/ do site.");
    if (res.status === 503) throw new Error("Falta o central-config.php na pasta api/ do site. Baixe em Integrações e envie.");
    if (res.status === 404) throw new Error("Falta o api/central-links-api.php no site. Envie os arquivos do subir-no-site.zip.");
    if (res.status === 400) throw new Error("O site não reconheceu a ação. Envie de novo o api/central-links-api.php do subir-no-site.zip.");
    if (!res.ok) throw new Error(`O site respondeu ${res.status}.`);
    return res.json();
  }
  async publicar(itens: ItemPublico[]) {
    if (!itens.length) return;
    await this.chamar("links-publicar", {
      itens: itens.map((i) => ({ token: i.token, tipo: i.tipo, dados: i.dados, ...(i.pdf === undefined ? {} : { pdf: i.pdf ? i.pdf.toString("base64") : null }),
        ...(i.arquivos ? { arquivos: i.arquivos.map((a) => ({ chave: a.chave, nome: a.nome, mime: a.mime, base64: a.conteudo.toString("base64") })) } : {}) })),
    });
  }
  async remover(tokens: string[]) { if (tokens.length) await this.chamar("links-remover", { tokens }); }
  async respostas(): Promise<RespostaSite[]> {
    const j = (await this.chamar("links-respostas")) as { data?: (Omit<RespostaSite, "arquivo"> & { arquivo: string | null })[] };
    if (!Array.isArray(j.data)) throw new Error("Resposta do site sem lista.");
    return j.data.map((r) => ({ ...r, id: Number(r.id), arquivo: r.arquivo ? Buffer.from(r.arquivo, "base64") : null }));
  }
  async confirmar(ids: number[]) { if (ids.length) await this.chamar("links-confirmar", { ids }); }
}

/** Endereço do site e da API dos links, a partir da conexão do Portal (Integrações › Conectar site). */
export function siteConectado(db: DB): { site: string; api: string; token: string } | null {
  const r = db.prepare(`SELECT api_url, api_token FROM sistemas WHERE slug = 'portal'`).get() as { api_url: string | null; api_token: string | null } | undefined;
  const m = r?.api_url && r.api_token ? /^(https?:\/\/[^?#]+?)\/api\/central\.php/.exec(r.api_url) : null;
  return m ? { site: m[1], api: `${m[1]}/api/central-links-api.php`, token: r!.api_token! } : null;
}

export function canalDoSite(db: DB, fetcher?: Fetcher): CanalLinks | null {
  const s = siteConectado(db);
  return s ? new SiteLinks({ api: s.api, token: s.token, fetcher }) : null;
}

/** Começo do link público: pelo site (se conectado) ou, sem site, só neste computador. O token vai no fim. */
export function prefixoLink(db: DB, tipo: "p" | "s", baseLocal: string): { prefixo: string; externo: boolean } {
  const s = siteConectado(db);
  if (s) return { prefixo: `${s.site}/api/link.php?t=`, externo: true };
  return { prefixo: `${baseLocal.replace(/\/+$/, "")}/${tipo}/`, externo: false };
}

/* ------------------------------ o que vai para o site ------------------------------ */

const corDestaque = (db: DB) => CORES_DESTAQUE[lerConfig(db, "cor_destaque")]?.cor ?? null;

/** O que o cliente vê da proposta (sem CPF/CNPJ, e-mail, telefone ou dados internos). */
export function itemProposta(db: DB, id: number, hojeISO: string): ItemPublico | null {
  const p = proposta(db, id);
  if (!p) return null;
  const pub = propostaPublica(db, p.token_publico, hojeISO);
  if (!pub) return null;
  const situacao = p.status === "aberta" ? "aberta" : p.status === "aceita" || p.status === "convertida" ? "aceita" : "encerrada";
  const pdf = pub.contrato === "assinar" ? pdfContratoPublico(db, p.token_publico)?.pdf ?? null : null;
  return {
    token: p.token_publico, tipo: "proposta",
    dados: {
      escritorio: pub.escritorio, cor: corDestaque(db), nome: pub.nome, plano: pub.plano, valor_centavos: pub.valor_centavos,
      ciclo_texto: NOME_CICLO[pub.ciclo], dia_vencimento: pub.dia_vencimento, escopo: pub.escopo, valida_ate: pub.valida_ate,
      situacao, aceita_em: pub.aceita_em?.slice(0, 10) ?? null, contrato: pub.contrato, ajuda: pub.ajuda,
    },
    pdf, // null tira o PDF do site (contrato assinado, cancelado ou proposta encerrada)
  };
}

export function itemNps(db: DB, pesquisaId: number): ItemPublico | null {
  const r = db.prepare(`SELECT n.token, n.nota, c.nome FROM nps_pesquisas n JOIN clientes c ON c.id = n.cliente_id WHERE n.id = ?`).get(pesquisaId) as
    { token: string; nota: number | null; nome: string } | undefined;
  if (!r) return null;
  return { token: r.token, tipo: "nps", dados: { escritorio: lerConfig(db, "escritorio_nome"), cor: corDestaque(db), respondida: r.nota !== null } };
}

/** Publica (ou atualiza) propostas no site e anota quando. Sem site conectado, não faz nada. */
export async function publicarPropostas(db: DB, canal: CanalLinks | null, ids: number[], hojeISO: string): Promise<number> {
  if (!canal) return 0;
  const itens = ids.map((id) => itemProposta(db, id, hojeISO)).filter((x): x is ItemPublico => Boolean(x));
  await canal.publicar(itens);
  const up = db.prepare(`UPDATE propostas SET link_publicado_em = datetime('now') WHERE token_publico = ?`);
  for (const i of itens) up.run(i.token);
  return itens.length;
}

export async function publicarPesquisas(db: DB, canal: CanalLinks | null, ids: number[]): Promise<number> {
  if (!canal) return 0;
  const itens = ids.map((id) => itemNps(db, id)).filter((x): x is ItemPublico => Boolean(x));
  for (let i = 0; i < itens.length; i += 100) await canal.publicar(itens.slice(i, i + 100));
  const up = db.prepare(`UPDATE nps_pesquisas SET link_publicado_em = datetime('now') WHERE token = ?`);
  for (const i of itens) up.run(i.token);
  return itens.length;
}

/* ------------------------------ respostas que voltam do site ------------------------------ */

export type ResultadoRespostas = { aplicadas: number; erros: string[]; propostas: number[] };

/**
 * Busca no site o que os clientes responderam e grava aqui (aceite, recusa, contrato assinado, nota).
 * O contrato assinado continua esperando a SUA conferência. Cada resposta lida é confirmada ao site
 * (e sai de lá), mesmo quando não pôde ser aplicada (ex.: proposta cancelada): o motivo fica no registro.
 */
export async function buscarRespostas(db: DB, canal: CanalLinks, hojeISO: string): Promise<ResultadoRespostas> {
  const lista = await canal.respostas();
  const out: ResultadoRespostas = { aplicadas: 0, erros: [], propostas: [] };
  const lidas: number[] = [];
  for (const r of lista) {
    try {
      const dia = /^\d{4}-\d{2}-\d{2}/.test(r.criado) ? r.criado.slice(0, 10) : hojeISO;
      if (r.tipo === "aceite") out.propostas.push(aceitarProposta(db, r.token, String(r.dados.nome ?? ""), r.ip, dia).id);
      else if (r.tipo === "recusa") { recusarPropostaPublica(db, r.token); out.propostas.push(idDoToken(db, r.token)); }
      else if (r.tipo === "contrato") {
        if (!r.arquivo) throw new Error("contrato sem arquivo");
        out.propostas.push(receberContratoAssinado(db, r.token, r.arquivo).id);
      } else if (r.tipo === "contrato_ajuda") {
        const quando = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}Z$/.test(r.criado) ? r.criado.slice(0, 19).replace("T", " ") : undefined;
        out.propostas.push(pedirAjudaContrato(db, r.token, String(r.dados.motivo ?? ""), r.dados.comentario ? String(r.dados.comentario) : null, quando).id);
      } else if (r.tipo === "nps") {
        const nota = Number(r.dados.nota);
        responderPorLink(db, r.token, nota, r.dados.comentario ? String(r.dados.comentario) : null);
      } else if (r.tipo === "arquivo") {
        // enviado pelo cliente no Portal: entra em Documentos › Arquivos recebidos, para conferir
        const cli = clienteDoToken(db, r.token);
        if (!cli) throw new Error("portal sem cliente (link trocado?)");
        if (!r.arquivo) throw new Error("arquivo vazio");
        const doc = (db.prepare(`SELECT documento FROM clientes WHERE id = ?`).get(cli) as { documento: string | null }).documento;
        const res = receberArquivo(db, { origem: "portal", externo_id: `site-${r.id}`, nome: String(r.dados.nome ?? "arquivo"), mime: String(r.dados.mime ?? ""),
          conteudo: r.arquivo, documento: doc, legenda: r.dados.item ? `para: ${String(r.dados.item).slice(0, 200)}` : null, recebido_em: r.criado }, hojeISO.slice(0, 7));
        if (!res.ok) throw new Error(res.motivo ?? "arquivo recusado");
        if (res.id) db.prepare(`UPDATE arquivos_recebidos SET cliente_id = ? WHERE id = ? AND cliente_id IS NULL`).run(cli, res.id);
      } else throw new Error(`tipo desconhecido (${r.tipo})`);
      out.aplicadas++;
      registrarEvento(db, null, "entrada", `link-${r.tipo}`, "ok", `resposta pelo site (${r.token.slice(0, 6)}…)`);
    } catch (e) {
      const m = (e as Error).message;
      out.erros.push(`${r.tipo}: ${m}`);
      registrarEvento(db, null, "entrada", `link-${r.tipo}`, "erro", m);
      const id = idDoToken(db, r.token);
      if (id) out.propostas.push(id);
    }
    lidas.push(r.id);
  }
  await canal.confirmar(lidas);
  // o site passa a mostrar o que vale aqui (ex.: aceite recusado porque a proposta foi cancelada)
  const ids = [...new Set(out.propostas.filter(Boolean))];
  if (ids.length) await publicarPropostas(db, canal, ids, hojeISO);
  out.propostas = ids;
  return out;
}

function idDoToken(db: DB, token: string): number {
  return (db.prepare(`SELECT id FROM propostas WHERE token_publico = ?`).get(token) as { id: number } | undefined)?.id ?? 0;
}

/** Quando foi a última busca de respostas (para mostrar na tela). */
export function ultimaBusca(db: DB): string | null {
  return (db.prepare(`SELECT MAX(criado_em) AS em FROM eventos_integracao WHERE tipo = 'links-respostas' AND status = 'ok'`).get() as { em: string | null }).em;
}

/** Busca e registra o resultado (usado na sincronização e no botão). */
export async function buscarERegistrar(db: DB, canal: CanalLinks, hojeISO: string): Promise<ResultadoRespostas> {
  try {
    const r = await buscarRespostas(db, canal, hojeISO);
    registrarEvento(db, null, "sync", "links-respostas", "ok", `${plural(r.aplicadas, "resposta")} do site${r.erros.length ? `, ${r.erros.length} sem aplicar` : ""}`);
    return r;
  } catch (e) {
    registrarEvento(db, null, "sync", "links-respostas", "erro", (e as Error).message);
    throw e;
  }
}
