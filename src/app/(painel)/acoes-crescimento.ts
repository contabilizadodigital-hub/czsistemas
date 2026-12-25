"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { exigirPermissao } from "@/lib/auth";
import { gravarConfig } from "@/lib/config";
import { buscarCrescimento, painelLigado, PERIODOS } from "@/lib/crescimento";
import { getDb } from "@/lib/db";
import { auditar } from "@/lib/usuarios";
import { detalheVisitas, periodoDe } from "@/lib/visitas-site";
import { hoje } from "@/lib/util";

/** Busca agora no Painel de crescimento do site (sem esperar a cópia guardada vencer). */
export async function atualizarCrescimento(f: FormData) {
  await exigirPermissao("financeiro.ver");
  const p = String(f.get("p") ?? "30d");
  const periodo = p in PERIODOS ? p : "30d";
  const aba = String(f.get("aba") ?? "visao").replace(/[^a-z]/g, "") || "visao";
  if (!painelLigado(getDb())) redirect("/marketing/crescimento");
  const r = await buscarCrescimento(getDb(), periodo);
  revalidatePath("/marketing/crescimento");
  // com erro, quem mostra é a própria tela (uma vez só)
  if (r.erro) redirect(`/marketing/crescimento?p=${periodo}&aba=${aba}&falhou=1`);
  const msg = !r.configurado ? "Conecte o site primeiro (Configurações → Integrações e site)." : "Números atualizados.";
  redirect(`/marketing/crescimento?p=${periodo}&aba=${aba}&msg=${encodeURIComponent(msg)}`);
}

/** Métricas do site › Atualizar agora: lê de novo o contador do site no período da tela. */
export async function atualizarVisitas(f: FormData) {
  await exigirPermissao("financeiro.ver");
  const p = periodoDe(String(f.get("p") ?? ""), hoje()).p;
  const d = await detalheVisitas(getDb(), p, { maxMin: 0 });
  revalidatePath("/marketing/crescimento");
  // com erro, quem mostra é a própria tela (uma vez só)
  redirect(`/marketing/crescimento?p=${p}&${d.erro ? "falhou=1" : `msg=${encodeURIComponent("Números atualizados.")}`}`);
}

/** Integrações › Painel de marketing: liga ou desliga a leitura do painel do site (opcional). Não apaga nada. */
export async function ligarPainelMarketing(f: FormData) {
  const u = await exigirPermissao("integracoes");
  const ligado = f.get("ligado") === "1";
  const db = getDb();
  gravarConfig(db, "painel_marketing", ligado);
  auditar(db, "painel_marketing", { usuarioId: u.id, email: u.email, detalhe: ligado ? "ligado" : "desligado" });
  revalidatePath("/", "layout");
  redirect(`/integracoes?msg=${encodeURIComponent(ligado ? "Painel de marketing ligado. As redes ficam em Marketing › Métricas do site › Redes e Google." : "Painel de marketing desligado.")}`);
}
