"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { exigirPermissao } from "@/lib/auth";
import { buscarCrescimento, PERIODOS } from "@/lib/crescimento";
import { getDb } from "@/lib/db";

/** Busca agora no Painel de crescimento do site (sem esperar a cópia guardada vencer). */
export async function atualizarCrescimento(f: FormData) {
  await exigirPermissao("financeiro.ver");
  const p = String(f.get("p") ?? "30d");
  const periodo = p in PERIODOS ? p : "30d";
  const aba = String(f.get("aba") ?? "visao").replace(/[^a-z]/g, "") || "visao";
  const r = await buscarCrescimento(getDb(), periodo);
  revalidatePath("/marketing/crescimento");
  const msg = r.erro ? `Falha ao ler o painel: ${r.erro}` : !r.configurado ? "Conecte o site primeiro (Configurações → Integrações e site)." : "Números atualizados.";
  redirect(`/marketing/crescimento?p=${periodo}&aba=${aba}&msg=${encodeURIComponent(msg)}`);
}
