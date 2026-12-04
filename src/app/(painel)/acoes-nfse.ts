"use server";

import { exigirPermissao } from "@/lib/auth";
import { getDb } from "@/lib/db";
import { cancelarNota, destravarNotas, emitirNota, ondeCorrigir, previaNota, type Previa } from "@/lib/nfse/servico";
import type { ErroSefin } from "@/lib/nfse/tipos";
import { auditar } from "@/lib/usuarios";

/**
 * Ações da NFS-e chamadas pelos botões do Faturamento. Cada emissão ou cancelamento só acontece
 * depois do clique em "Confirmar" no modal; nada aqui é chamado sozinho.
 * Não chamam revalidatePath: a tela recarrega quando o modal é fechado, para o resultado não sumir.
 */

export type ErroTela = { texto: string; link: string | null };
export type PreviaTela = Omit<Previa, "tomador"> & { cliente: string; documento: string; clienteId: number | null };

const tela = (e: ErroSefin[]): ErroTela[] => e.map(ondeCorrigir);

export async function previaNotaAcao(faturaId: number): Promise<PreviaTela | { erro: string }> {
  await exigirPermissao("financeiro.editar");
  const db = getDb();
  destravarNotas(db);
  const p = await previaNota(db, Number(faturaId));
  if (!p) return { erro: "Fatura não encontrada." };
  const cli = db.prepare(`SELECT cliente_id FROM faturas WHERE id = ?`).get(p.faturaId) as { cliente_id: number } | undefined;
  const { tomador, ...resto } = p;
  return { ...resto, cliente: tomador.nome, documento: tomador.documento, clienteId: cli?.cliente_id ?? null };
}

export async function previasLoteAcao(ids: number[]): Promise<(PreviaTela | { erro: string })[]> {
  await exigirPermissao("financeiro.editar");
  const out: (PreviaTela | { erro: string })[] = [];
  for (const id of ids.slice(0, 100)) out.push(await previaNotaAcao(id));
  return out;
}

export type ResultadoTela = { faturaId: number; ok: boolean; numero?: string | null; erros: ErroTela[]; aviso?: string };

export async function emitirNotaAcao(faturaId: number): Promise<ResultadoTela> {
  const u = await exigirPermissao("financeiro.editar");
  const db = getDb();
  const r = await emitirNota(db, Number(faturaId), u.email);
  auditar(db, "nfse_emitir", { usuarioId: u.id, email: u.email, detalhe: `fatura ${faturaId}: ${r.ok ? "emitida" : "não emitida"}` });
  if (r.ok) return { faturaId, ok: true, numero: r.numero, erros: [], aviso: r.recuperada ? "A nota já tinha sido gerada na Sefin; a Central buscou os dados sem reenviar." : undefined };
  return { faturaId, ok: false, erros: tela(r.erros) };
}

/** Emissão em lote: uma por vez, na ordem, depois da confirmação da lista inteira. */
export async function emitirLoteAcao(ids: number[]): Promise<ResultadoTela[]> {
  await exigirPermissao("financeiro.editar");
  const out: ResultadoTela[] = [];
  for (const id of ids.slice(0, 100)) out.push(await emitirNotaAcao(id));
  return out;
}

export async function cancelarNotaAcao(notaId: number, motivo: string, texto: string): Promise<{ ok: boolean; erros: ErroTela[] }> {
  const u = await exigirPermissao("financeiro.editar");
  const db = getDb();
  const m = (["1", "2", "9"].includes(motivo) ? motivo : "") as "1" | "2" | "9";
  const r = await cancelarNota(db, Number(notaId), m, String(texto ?? ""), u.email);
  auditar(db, "nfse_cancelar", { usuarioId: u.id, email: u.email, detalhe: `nota ${notaId}: ${r.ok ? "cancelada" : "não cancelada"}` });
  return { ok: r.ok, erros: tela(r.erros) };
}
