"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { exigirPermissao } from "@/lib/auth";
import { getDb } from "@/lib/db";
import { marcarTudoCerto, registrarConversa, voltarParaLista } from "@/lib/risco";

const txt = (f: FormData, k: string) => String(f.get(k) ?? "").trim();
function voltar(f: FormData, msg: string): never {
  revalidatePath("/relacionamento/risco");
  const v = txt(f, "voltar").startsWith("/relacionamento/risco") ? txt(f, "voltar") : "/relacionamento/risco";
  redirect(`${v}${v.includes("?") ? "&" : "?"}msg=${encodeURIComponent(msg)}`);
}

export async function registrarConversaRisco(f: FormData) {
  const u = await exigirPermissao("cadastros.editar");
  registrarConversa(getDb(), Number(txt(f, "cliente_id")), txt(f, "observacao").slice(0, 300) || null, u.nome);
  voltar(f, "Conversa registrada.");
}

export async function tudoCertoRisco(f: FormData) {
  const u = await exigirPermissao("cadastros.editar");
  try { marcarTudoCerto(getDb(), Number(txt(f, "cliente_id")), txt(f, "ate"), txt(f, "observacao").slice(0, 300) || null, u.nome); }
  catch (e) { voltar(f, (e as Error).message); }
  voltar(f, "Marcado como tudo certo: sai da lista até a data escolhida.");
}

export async function voltarParaListaRisco(f: FormData) {
  await exigirPermissao("cadastros.editar");
  voltarParaLista(getDb(), Number(txt(f, "cliente_id")));
  voltar(f, "O cliente voltou para a lista.");
}
