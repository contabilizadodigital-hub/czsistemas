import crypto from "node:crypto";
import type { DatabaseSync } from "node:sqlite";
import { lerConfig } from "./config.ts";
import { transacao } from "./db.ts";
import { naAreaOuGeral } from "./financeiro.ts";

type DB = DatabaseSync;

/**
 * Satisfação (NPS): uma pergunta por trimestre ("de 0 a 10, quanto você recomendaria...").
 * Você prepara o lote, confere e confirma o envio. O cliente responde por um link só dele (sem login).
 * Nota de 0 a 6 vira sinal em Clientes em risco. Nada é enviado sozinho.
 * NPS = % de promotores (9 e 10) − % de detratores (0 a 6).
 */

export const PERGUNTA = "De 0 a 10, quanto você recomendaria o nosso escritório para um amigo ou colega?";

/** "2026-T4" */
export function trimestreDe(hojeISO: string): string {
  const [a, m] = hojeISO.slice(0, 7).split("-").map(Number);
  return `${a}-T${Math.floor((m - 1) / 3) + 1}`;
}
export function trimestreAnterior(t: string): string {
  const [a, q] = [Number(t.slice(0, 4)), Number(t.slice(6))];
  return q === 1 ? `${a - 1}-T4` : `${a}-T${q - 1}`;
}
export const nomeTrimestre = (t: string) => `${t.slice(6)}º trimestre de ${t.slice(0, 4)}`;

export type Pesquisa = {
  id: number; cliente_id: number; cliente: string; telefone: string | null; documento: string | null; trimestre: string; token: string;
  enviada_em: string | null; enviada_como: "zapflow" | "whatsapp" | null; nota: number | null; comentario: string | null;
  respondida_em: string | null; resposta_por: "link" | "manual" | null;
  /** Quando o link foi publicado no site do escritório. */
  link_publicado_em: string | null;
};

const SEL = `SELECT n.*, c.nome AS cliente, c.telefone, c.documento FROM nps_pesquisas n JOIN clientes c ON c.id = n.cliente_id`;

/** Clientes ativos com honorário do escritório que ainda não têm a pesquisa do trimestre. */
export function candidatosNps(db: DB, trimestre: string): { id: number; nome: string; telefone: string | null }[] {
  return db.prepare(`SELECT c.id, c.nome, c.telefone FROM clientes c
      WHERE c.ativo = 1 AND ${naAreaOuGeral("escritorio", "c.sistema_origem_id")}
        AND EXISTS (SELECT 1 FROM assinaturas a WHERE a.cliente_id = c.id AND a.status = 'ativa')
        AND NOT EXISTS (SELECT 1 FROM nps_pesquisas n WHERE n.cliente_id = c.id AND n.trimestre = ?)
      ORDER BY c.nome`).all(trimestre) as { id: number; nome: string; telefone: string | null }[];
}

/** Prepara o lote do trimestre (não envia nada). Devolve quantas pesquisas foram criadas. */
export function prepararLote(db: DB, trimestre: string, quem: string | null): number {
  if (!/^\d{4}-T[1-4]$/.test(trimestre)) throw new Error("Trimestre inválido.");
  return transacao(db, () => {
    const ins = db.prepare(`INSERT OR IGNORE INTO nps_pesquisas (cliente_id, trimestre, token, criado_por) VALUES (?, ?, ?, ?)`);
    let n = 0;
    for (const c of candidatosNps(db, trimestre)) n += Number(ins.run(c.id, trimestre, crypto.randomBytes(18).toString("base64url"), quem).changes);
    return n;
  });
}

export function pesquisasDo(db: DB, trimestre: string): Pesquisa[] {
  return db.prepare(`${SEL} WHERE n.trimestre = ? ORDER BY c.nome`).all(trimestre) as Pesquisa[];
}

/** Tira do lote uma pesquisa ainda não enviada (ex.: cliente que você não quer perguntar agora). */
export function tirarDoLote(db: DB, id: number) {
  const r = db.prepare(`DELETE FROM nps_pesquisas WHERE id = ? AND enviada_em IS NULL AND nota IS NULL`).run(id);
  if (!r.changes) throw new Error("Só dá para tirar do lote uma pesquisa ainda não enviada.");
}

/** prefixo: começo do link (pelo site ou local, ver prefixoLink); o token vai no fim. */
export function mensagemNps(db: DB, p: Pick<Pesquisa, "cliente" | "token">, prefixo: string): string {
  const esc = lerConfig(db, "escritorio_nome");
  const primeiro = p.cliente.split(/\s+/)[0];
  return `Olá, ${primeiro}! Aqui é do ${esc}. Uma pergunta rápida: ${PERGUNTA.charAt(0).toLowerCase()}${PERGUNTA.slice(1)} `
    + `Responda com um toque: ${prefixo}${p.token}`;
}

export function marcarEnviada(db: DB, id: number, como: "zapflow" | "whatsapp", quem: string | null) {
  db.prepare(`UPDATE nps_pesquisas SET enviada_em = COALESCE(enviada_em, datetime('now')), enviada_por = COALESCE(enviada_por, ?), enviada_como = COALESCE(enviada_como, ?) WHERE id = ?`)
    .run(quem, como, id);
}

const notaOk = (n: number) => Number.isInteger(n) && n >= 0 && n <= 10;
const tokenOk = (t: string) => /^[\w-]{20,40}$/.test(t);

/** Página pública: o que o cliente vê (só o nome do escritório e se já respondeu). */
export function pesquisaPublica(db: DB, token: string): { escritorio: string; respondida: boolean; nota: number | null } | null {
  if (!tokenOk(token)) return null;
  const r = db.prepare(`SELECT nota FROM nps_pesquisas WHERE token = ?`).get(token) as { nota: number | null } | undefined;
  if (!r) return null;
  return { escritorio: lerConfig(db, "escritorio_nome"), respondida: r.nota !== null, nota: r.nota };
}

/** O cliente responde pelo link (uma vez). */
export function responderPorLink(db: DB, token: string, nota: number, comentario: string | null): void {
  if (!tokenOk(token)) throw new Error("Pesquisa não encontrada.");
  if (!notaOk(nota)) throw new Error("Escolha uma nota de 0 a 10.");
  const p = db.prepare(`SELECT id, nota FROM nps_pesquisas WHERE token = ?`).get(token) as { id: number; nota: number | null } | undefined;
  if (!p) throw new Error("Pesquisa não encontrada.");
  if (p.nota !== null) throw new Error("Esta pesquisa já foi respondida. Obrigado!");
  db.prepare(`UPDATE nps_pesquisas SET nota = ?, comentario = ?, respondida_em = datetime('now'), resposta_por = 'link' WHERE id = ? AND nota IS NULL`)
    .run(nota, comentario?.trim().slice(0, 1000) || null, p.id);
}

/** Você registra a nota que o cliente respondeu por outro meio (ex.: escreveu no WhatsApp). */
export function registrarNota(db: DB, id: number, nota: number, comentario: string | null) {
  if (!notaOk(nota)) throw new Error("Escolha uma nota de 0 a 10.");
  const r = db.prepare(`UPDATE nps_pesquisas SET nota = ?, comentario = COALESCE(?, comentario), respondida_em = COALESCE(respondida_em, datetime('now')),
      resposta_por = COALESCE(resposta_por, 'manual') WHERE id = ?`).run(nota, comentario?.trim().slice(0, 1000) || null, id);
  if (!r.changes) throw new Error("Pesquisa não encontrada.");
}

export const categoria = (nota: number) => (nota >= 9 ? "promotor" : nota >= 7 ? "neutro" : "detrator");

export type Resultado = { trimestre: string; enviadas: number; respostas: number; promotores: number; neutros: number; detratores: number; nps: number | null };

export function resultado(db: DB, trimestre: string): Resultado {
  const ps = db.prepare(`SELECT enviada_em, nota FROM nps_pesquisas WHERE trimestre = ?`).all(trimestre) as { enviada_em: string | null; nota: number | null }[];
  const notas = ps.filter((p) => p.nota !== null).map((p) => p.nota!);
  const promotores = notas.filter((n) => n >= 9).length, detratores = notas.filter((n) => n <= 6).length;
  return {
    trimestre, enviadas: ps.filter((p) => p.enviada_em || p.nota !== null).length, respostas: notas.length,
    promotores, neutros: notas.length - promotores - detratores, detratores,
    nps: notas.length ? Math.round(((promotores - detratores) / notas.length) * 100) : null,
  };
}

/** Os últimos N trimestres (do mais antigo ao atual), para a evolução. */
export function evolucao(db: DB, hojeISO: string, n = 4): Resultado[] {
  const ts: string[] = [trimestreDe(hojeISO)];
  while (ts.length < n) ts.unshift(trimestreAnterior(ts[0]));
  return ts.map((t) => resultado(db, t));
}

/** Nota baixa (0 a 6) nos últimos dois trimestres, por cliente: a mais recente. Usado em Clientes em risco. */
export function notasBaixas(db: DB, hojeISO: string): Map<number, { nota: number; trimestre: string; comentario: string | null }> {
  const atual = trimestreDe(hojeISO);
  let rs: { cliente_id: number; nota: number; trimestre: string; comentario: string | null }[] = [];
  try {
    rs = db.prepare(`SELECT cliente_id, nota, trimestre, comentario FROM nps_pesquisas WHERE nota IS NOT NULL AND trimestre IN (?, ?) ORDER BY trimestre DESC`)
      .all(atual, trimestreAnterior(atual)) as typeof rs;
  } catch { return new Map(); }
  const out = new Map<number, { nota: number; trimestre: string; comentario: string | null }>();
  for (const r of rs) if (!out.has(r.cliente_id)) out.set(r.cliente_id, r); // a mais recente decide
  for (const [k, v] of out) if (v.nota > 6) out.delete(k);
  return out;
}
