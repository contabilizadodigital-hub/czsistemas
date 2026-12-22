"use server";

import { revalidatePath } from "next/cache";
import { headers } from "next/headers";
import { redirect } from "next/navigation";
import { exigirPermissao } from "@/lib/auth";
import { getDb } from "@/lib/db";
import { marcarEnviada, mensagemNps, pesquisasDo, prepararLote, registrarNota, tirarDoLote, trimestreDe } from "@/lib/nps";
import { auditar } from "@/lib/usuarios";
import { hoje, plural } from "@/lib/util";
import { dadosDoEnvio, enviarPeloZapflow } from "@/lib/zapflow-envio";
import { canalDoSite, prefixoLink, publicarPesquisas } from "@/lib/links-publicos";

/** Satisfação: preparar o lote não envia nada; o envio é um clique seu, com confirmação. */

const PAG = "/relacionamento/satisfacao";
const txt = (f: FormData, k: string, max = 200) => String(f.get(k) ?? "").trim().slice(0, max);

function voltar(msg: string, ancora = ""): never {
  revalidatePath("/", "layout");
  redirect(`${PAG}?msg=${encodeURIComponent(msg)}${ancora ? `#${ancora}` : ""}`);
}

export async function prepararLoteAcao() {
  const u = await exigirPermissao("cadastros.editar");
  const db = getDb();
  const t = trimestreDe(hoje());
  const n = prepararLote(db, t, u.nome);
  auditar(db, "nps", { usuarioId: u.id, email: u.email, detalhe: `lote ${t} preparado: ${n}` });
  const site = await publicarNoSite(db, t);
  voltar((n ? `Lote preparado: ${plural(n, "pesquisa")}. Nada foi enviado ao cliente; confira e envie.` : "Todos os clientes já estão no lote deste trimestre.") + site, "lote");
}

/** Publica no site os links do lote ainda não publicados. Devolve um aviso curto (vazio se deu certo ou sem site). */
async function publicarNoSite(db: ReturnType<typeof getDb>, trimestre: string): Promise<string> {
  const canal = canalDoSite(db);
  if (!canal) return "";
  const ids = pesquisasDo(db, trimestre).filter((p) => p.nota === null && !p.link_publicado_em).map((p) => p.id);
  try { await publicarPesquisas(db, canal, ids); return ""; } catch (e) { return ` Atenção: os links não foram publicados no site (${(e as Error).message}).`; }
}

/** Envia pelo ZapFlow as pesquisas do lote ainda não enviadas (uma mensagem por cliente). */
export async function enviarLoteAcao() {
  const u = await exigirPermissao("cadastros.editar");
  const db = getDb();
  const h = await headers();
  const { prefixo } = prefixoLink(db, "s", `${h.get("x-forwarded-proto") ?? "http"}://${h.get("x-forwarded-host") ?? h.get("host")}`);
  // com o site conectado, só envia links que já estão no ar
  const aviso = await publicarNoSite(db, trimestreDe(hoje()));
  if (aviso) voltar(`Nada foi enviado.${aviso}`, "lote");
  const pend = pesquisasDo(db, trimestreDe(hoje())).filter((p) => !p.enviada_em && p.nota === null && p.telefone);
  let ok = 0;
  const falhas: string[] = [];
  for (const p of pend) {
    const r = await enviarPeloZapflow(db, {
      telefone: p.telefone, documento: p.documento, texto: mensagemNps(db, p, prefixo), chave: `nps-${p.id}`,
      tipo: "satisfacao", dados: dadosDoEnvio(db, { nome: p.cliente, link: `${prefixo}${p.token}` }),
    });
    if (r.ok) { marcarEnviada(db, p.id, "zapflow", u.nome); ok++; } else falhas.push(`${p.cliente}: ${r.erro}`);
    if (falhas.length >= 3 && ok === 0) break; // ZapFlow fora: para logo
  }
  auditar(db, "nps", { usuarioId: u.id, email: u.email, detalhe: `lote enviado pelo ZapFlow: ${ok} ok, ${falhas.length} com erro` });
  voltar(falhas.length ? `${plural(ok, "enviada")}. Erro em ${falhas.length}: ${falhas.slice(0, 2).join(" · ")}` : `${plural(ok, "pesquisa enviada")} pelo ZapFlow.`, "lote");
}

export async function publicarLoteAcao() {
  const u = await exigirPermissao("cadastros.editar");
  const db = getDb();
  const aviso = await publicarNoSite(db, trimestreDe(hoje()));
  auditar(db, "nps", { usuarioId: u.id, email: u.email, detalhe: `links do lote publicados no site${aviso ? " (com erro)" : ""}` });
  voltar(aviso ? `Erro:${aviso}` : "Links publicados no site.", "lote");
}

export async function marcarEnviadaAcao(f: FormData) {
  const u = await exigirPermissao("cadastros.editar");
  marcarEnviada(getDb(), Number(txt(f, "id")), "whatsapp", u.nome);
  voltar("Marcada como enviada.", "lote");
}

export async function tirarDoLoteAcao(f: FormData) {
  const u = await exigirPermissao("cadastros.editar");
  const db = getDb();
  try { tirarDoLote(db, Number(txt(f, "id"))); } catch (e) { voltar(`Erro: ${(e as Error).message}`, "lote"); }
  auditar(db, "nps", { usuarioId: u.id, email: u.email, detalhe: `tirada do lote #${txt(f, "id")}` });
  voltar("Tirada do lote.", "lote");
}

export async function registrarNotaAcao(f: FormData) {
  const u = await exigirPermissao("cadastros.editar");
  const db = getDb();
  const nota = txt(f, "nota") === "" ? NaN : Number(txt(f, "nota"));
  try { registrarNota(db, Number(txt(f, "id")), nota, txt(f, "comentario", 1000) || null); } catch (e) { voltar(`Erro: ${(e as Error).message}`, "lote"); }
  auditar(db, "nps", { usuarioId: u.id, email: u.email, detalhe: `nota registrada #${txt(f, "id")}` });
  voltar("Nota registrada.", "lote");
}
