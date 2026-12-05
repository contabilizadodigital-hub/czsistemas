"use server";

import { redirect } from "next/navigation";
import { getDb } from "@/lib/db";
import { responderPorLink } from "@/lib/nps";

/** Página pública da pesquisa (sem login): grava a nota daquele link, uma vez. */
export async function responderAcao(f: FormData) {
  const t = String(f.get("token") ?? "").slice(0, 40);
  const nota = Number(f.get("nota"));
  try { responderPorLink(getDb(), t, nota, String(f.get("comentario") ?? "").slice(0, 1000) || null); }
  catch (e) { redirect(`/s/${encodeURIComponent(t)}?erro=${encodeURIComponent((e as Error).message)}`); }
  redirect(`/s/${encodeURIComponent(t)}?ok=1`);
}
