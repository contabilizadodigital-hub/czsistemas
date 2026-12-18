"use server";

import { redirect } from "next/navigation";
import { ipDaRequisicao } from "@/lib/auth";
import { getDb } from "@/lib/db";
import { aceitarProposta, pedirAjudaContrato, recusarPropostaPublica } from "@/lib/propostas";
import { auditar } from "@/lib/usuarios";
import { hoje } from "@/lib/util";

/** Página pública da proposta (sem login): o interessado aceita ou recusa. Só muda a proposta daquele link. */

const tok = (f: FormData) => String(f.get("token") ?? "").slice(0, 64);
const volta = (t: string, q: string): never => redirect(`/p/${encodeURIComponent(t)}?${q}`);

export async function aceitarPropostaPublicaAcao(f: FormData) {
  const t = tok(f);
  if (f.get("concordo") !== "sim") volta(t, `erro=${encodeURIComponent("Marque que leu e concorda com a proposta.")}`);
  const db = getDb();
  const ip = await ipDaRequisicao();
  try {
    const { id } = aceitarProposta(db, t, String(f.get("nome") ?? ""), ip || null, hoje());
    auditar(db, "proposta", { detalhe: `aceita pelo link #${id}`, ip });
  } catch (e) { volta(t, `erro=${encodeURIComponent((e as Error).message)}`); }
  volta(t, "ok=1");
}

export async function recusarPropostaPublicaAcao(f: FormData) {
  const t = tok(f);
  const db = getDb();
  try {
    recusarPropostaPublica(db, t);
    auditar(db, "proposta", { detalhe: "recusada pelo link", ip: await ipDaRequisicao() });
  } catch (e) { volta(t, `erro=${encodeURIComponent((e as Error).message)}`); }
  volta(t, "recusou=1");
}

/** "Tive dificuldade / prefiro assinar de outro jeito": só registra o pedido (vira item no Meu dia do escritório). */
export async function pedirAjudaContratoAcao(f: FormData) {
  const t = tok(f);
  const db = getDb();
  try {
    const { id } = pedirAjudaContrato(db, t, String(f.get("motivo") ?? ""), String(f.get("comentario") ?? ""));
    auditar(db, "proposta", { detalhe: `pedido de ajuda no contrato pelo link #${id}`, ip: await ipDaRequisicao() });
  } catch (e) { volta(t, `erro=${encodeURIComponent((e as Error).message)}`); }
  volta(t, "ajuda=1");
}
