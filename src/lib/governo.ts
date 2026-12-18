import type { DB } from "./db.ts";
import { transacao } from "./db.ts";
import { lerConfig } from "./config.ts";

/**
 * Obrigações › Governo: controle MANUAL das caixas postais (e-CAC, DTE da SEFAZ-ES, domicílio eletrônico da prefeitura).
 * A Central não entra em nenhum portal: você confere lá e registra aqui ("Conferido, nada novo" ou "Registrar mensagem").
 */

export type Orgao = "ecac" | "dte_es" | "prefeitura";
export const ORGAOS: Record<Orgao, string> = { ecac: "e-CAC (Receita)", dte_es: "DTE SEFAZ-ES", prefeitura: "Prefeitura" };
export const ehOrgao = (v: unknown): v is Orgao => typeof v === "string" && v in ORGAOS;

const DIA = 86400000;
const dias = (de: string, ate: string) => Math.round((Date.parse(ate + "T00:00:00Z") - Date.parse(de.slice(0, 10) + "T00:00:00Z")) / DIA);

/** Frequência (dias) por órgão, da configuração; 1 a 90, padrão 7 (semanal). */
export function frequencias(db: DB): Record<Orgao, number> {
  const f = lerConfig(db, "governo_frequencia") ?? {};
  const v = (o: Orgao) => { const n = Math.round(Number(f[o] ?? 7)); return n >= 1 && n <= 90 ? n : 7; };
  return { ecac: v("ecac"), dte_es: v("dte_es"), prefeitura: v("prefeitura") };
}

export type Caixa = {
  cliente_id: number; cliente: string; orgao: Orgao; ultima_conferencia: string | null; ultima_por: string | null;
  /** dias desde a última conferência (null = nunca) */
  dias: number | null; atrasada: boolean; frequencia: number;
};

/** Caixas ligadas (clientes ativos), com a situação de cada uma. */
export function caixas(db: DB, hojeISO: string): Caixa[] {
  const freq = frequencias(db);
  const rows = db.prepare(`SELECT g.cliente_id, c.nome AS cliente, g.orgao, g.ultima_conferencia, g.ultima_por
    FROM governo_caixas g JOIN clientes c ON c.id = g.cliente_id WHERE c.ativo = 1 ORDER BY c.nome, g.orgao`).all() as
    Omit<Caixa, "dias" | "atrasada" | "frequencia">[];
  return rows.map((r) => {
    const d = r.ultima_conferencia ? dias(r.ultima_conferencia, hojeISO) : null;
    return { ...r, dias: d, frequencia: freq[r.orgao], atrasada: d === null || d >= freq[r.orgao] };
  });
}

/** Liga/desliga as caixas de cada cliente. `marcadas` = "clienteId:orgao". Mantém a data das que continuam ligadas. */
export function definirCaixas(db: DB, clienteIds: number[], marcadas: string[]) {
  const set = new Set(marcadas);
  transacao(db, () => {
    for (const id of clienteIds) {
      for (const o of Object.keys(ORGAOS) as Orgao[]) {
        if (set.has(`${id}:${o}`)) db.prepare(`INSERT OR IGNORE INTO governo_caixas (cliente_id, orgao) VALUES (?, ?)`).run(id, o);
        else db.prepare(`DELETE FROM governo_caixas WHERE cliente_id = ? AND orgao = ?`).run(id, o);
      }
    }
  });
}

/** "Conferido, nada novo": grava a data de hoje (e quem). Só para caixa ligada. */
export function marcarConferido(db: DB, clienteId: number, orgao: Orgao, quem: string, hojeISO: string): boolean {
  return Number(db.prepare(`UPDATE governo_caixas SET ultima_conferencia = ?, ultima_por = ? WHERE cliente_id = ? AND orgao = ?`)
    .run(hojeISO, quem, clienteId, orgao).changes) > 0;
}

/* ------------------------------ mensagens ------------------------------ */

export const LIMITE_ANEXO = 3 * 1024 * 1024;

/** Tipo do anexo pelo conteúdo (não pelo nome): só PDF, PNG e JPEG. */
export function tipoDoAnexo(b: Uint8Array): string | null {
  if (b.length >= 5 && Buffer.from(b.subarray(0, 5)).toString("latin1") === "%PDF-") return "application/pdf";
  if (b.length >= 8 && b[0] === 0x89 && b[1] === 0x50 && b[2] === 0x4e && b[3] === 0x47) return "image/png";
  if (b.length >= 3 && b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff) return "image/jpeg";
  return null;
}

export type NovaMensagem = {
  cliente_id: number; orgao: Orgao; assunto: string; recebida_em: string; prazo: string | null; observacao: string | null;
  anexo?: { nome: string; dados: Uint8Array } | null;
};

/**
 * Registra a mensagem. Registrar também vale como conferência daquela caixa (se ela estiver ligada).
 * Devolve o id ou lança erro com a mensagem para a tela.
 */
export function registrarMensagem(db: DB, m: NovaMensagem, quem: string, hojeISO: string): number {
  if (!ehOrgao(m.orgao)) throw new Error("Órgão inválido.");
  const assunto = m.assunto.trim().slice(0, 200);
  if (!assunto) throw new Error("Informe o assunto da mensagem.");
  if (!/^\d{4}-\d{2}-\d{2}$/.test(m.recebida_em)) throw new Error("Data de recebimento inválida.");
  if (m.prazo && !/^\d{4}-\d{2}-\d{2}$/.test(m.prazo)) throw new Error("Prazo inválido.");
  if (!db.prepare(`SELECT 1 FROM clientes WHERE id = ?`).get(m.cliente_id)) throw new Error("Cliente não encontrado.");
  let anexo: { nome: string; tipo: string; dados: Uint8Array } | null = null;
  if (m.anexo && m.anexo.dados.length) {
    if (m.anexo.dados.length > LIMITE_ANEXO) throw new Error("Anexo grande demais (máximo de 3 MB).");
    const tipo = tipoDoAnexo(m.anexo.dados);
    if (!tipo) throw new Error("Anexo precisa ser PDF, PNG ou JPG.");
    anexo = { nome: m.anexo.nome.replace(/[^\w .()\-À-ÿ]/g, "_").slice(0, 120) || "anexo", tipo, dados: m.anexo.dados };
  }
  return transacao(db, () => {
    const r = db.prepare(`INSERT INTO governo_mensagens (cliente_id, orgao, assunto, recebida_em, prazo, observacao, anexo_nome, anexo_tipo, anexo, criado_por)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`).run(m.cliente_id, m.orgao, assunto, m.recebida_em, m.prazo || null, m.observacao?.trim().slice(0, 1000) || null,
      anexo?.nome ?? null, anexo?.tipo ?? null, anexo?.dados ?? null, quem);
    marcarConferido(db, m.cliente_id, m.orgao, quem, hojeISO);
    return Number(r.lastInsertRowid);
  });
}

export type Mensagem = {
  id: number; cliente_id: number; cliente: string; orgao: Orgao; assunto: string; recebida_em: string; prazo: string | null;
  observacao: string | null; anexo_nome: string | null; status: "aberta" | "resolvida"; criado_por: string | null;
  resolvida_em: string | null; resolvida_por: string | null;
  /** dias até o prazo (negativo = passou); null sem prazo */
  dias: number | null;
};

export function mensagens(db: DB, hojeISO: string, ver: "abertas" | "todas" = "abertas"): Mensagem[] {
  const rows = db.prepare(`SELECT m.id, m.cliente_id, c.nome AS cliente, m.orgao, m.assunto, m.recebida_em, m.prazo, m.observacao, m.anexo_nome,
      m.status, m.criado_por, m.resolvida_em, m.resolvida_por
    FROM governo_mensagens m JOIN clientes c ON c.id = m.cliente_id
    ${ver === "abertas" ? "WHERE m.status = 'aberta'" : ""}
    ORDER BY m.status, m.prazo IS NULL, m.prazo, m.recebida_em DESC`).all() as Omit<Mensagem, "dias">[];
  return rows.map((r) => ({ ...r, dias: r.prazo ? dias(hojeISO, r.prazo) : null }));
}

export function resolverMensagem(db: DB, id: number, quem: string): boolean {
  return Number(db.prepare(`UPDATE governo_mensagens SET status = 'resolvida', resolvida_por = ?, resolvida_em = datetime('now') WHERE id = ? AND status = 'aberta'`)
    .run(quem, id).changes) > 0;
}

export function reabrirMensagem(db: DB, id: number): boolean {
  return Number(db.prepare(`UPDATE governo_mensagens SET status = 'aberta', resolvida_por = NULL, resolvida_em = NULL WHERE id = ?`).run(id).changes) > 0;
}

export const excluirMensagem = (db: DB, id: number) => Number(db.prepare(`DELETE FROM governo_mensagens WHERE id = ?`).run(id).changes) > 0;

export const anexoDaMensagem = (db: DB, id: number) =>
  db.prepare(`SELECT anexo_nome AS nome, anexo_tipo AS tipo, anexo AS dados FROM governo_mensagens WHERE id = ? AND anexo IS NOT NULL`).get(id) as
    { nome: string; tipo: string; dados: Uint8Array } | undefined;

/* ------------------------------ Meu dia ------------------------------ */

/** Mensagens abertas com prazo em até 7 dias (ou vencido) e, por órgão, quantas caixas estão atrasadas. */
export function alertasGoverno(db: DB, hojeISO: string) {
  const prazos = mensagens(db, hojeISO).filter((m) => m.dias !== null && m.dias <= 7);
  const atrasadas = caixas(db, hojeISO).filter((c) => c.atrasada);
  const porOrgao = (Object.keys(ORGAOS) as Orgao[]).map((o) => ({ orgao: o, lista: atrasadas.filter((c) => c.orgao === o) })).filter((x) => x.lista.length);
  return { prazos, porOrgao };
}
