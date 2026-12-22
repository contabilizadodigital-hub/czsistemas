"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { exigirPermissao } from "@/lib/auth";
import { getDb } from "@/lib/db";
import { canalDoSite, siteConectado } from "@/lib/links-publicos";
import {
  guardarDocEmpresa, guiasParaAvisar, marcarGuiaPaga, mensagemAviso, portalDoCliente, publicarGuias, publicarPortais, registrarAviso,
  removerDocEmpresa, tirarDoAr, trocarToken,
} from "@/lib/portal-cliente";
import { auditar } from "@/lib/usuarios";
import { brl, dataBR, hoje, plural } from "@/lib/util";

/**
 * Portal do cliente (C4): tudo no clique. Publicar no site, trocar o link, tirar do ar, documentos da empresa,
 * guias publicadas/pagas e avisos de vencimento (enviados pelo ZapFlow só depois da sua confirmação).
 */

const txt = (f: FormData, k: string) => String(f.get(k) ?? "").trim();
const ids = (f: FormData, k: string) => f.getAll(k).map(Number).filter((n) => Number.isInteger(n) && n > 0);

function voltar(caminho: string, msg: string): never {
  revalidatePath("/", "layout");
  const sep = caminho.includes("?") ? "&" : "?";
  const [base, ancora] = caminho.split("#");
  redirect(`${base}${sep}msg=${encodeURIComponent(msg.slice(0, 900))}${ancora ? `#${ancora}` : ""}`);
}
const daFicha = (id: number) => `/clientes?id=${id}#portal`;
const caminhoSeguro = (v: string, padrao: string) => (v.startsWith("/") && !v.startsWith("//") ? v : padrao);

export async function publicarPortalAcao(f: FormData) {
  const u = await exigirPermissao("cadastros.editar");
  const db = getDb();
  const id = Number(f.get("cliente_id"));
  let msg: string;
  try {
    const r = await publicarPortais(db, canalDoSite(db), [id], hoje());
    msg = r.erros.length ? `Erro: ${r.erros.join("; ")}` : "Portal publicado no site.";
    auditar(db, "portal_publicado", { usuarioId: u.id, email: u.email, detalhe: `cliente ${id}` });
  } catch (e) { msg = `Erro: ${(e as Error).message}`; }
  voltar(daFicha(id), msg);
}

export async function trocarLinkPortalAcao(f: FormData) {
  const u = await exigirPermissao("cadastros.editar");
  const db = getDb();
  const id = Number(f.get("cliente_id"));
  let msg: string;
  try {
    const canal = canalDoSite(db);
    const { antigo } = trocarToken(db, id);
    if (canal && antigo) await canal.remover([antigo]);
    const r = await publicarPortais(db, canal, [id], hoje());
    msg = r.erros.length ? `Link trocado, mas não publiquei: ${r.erros.join("; ")}` : "Link trocado. O antigo não abre mais; mande o novo ao cliente.";
    auditar(db, "portal_link_trocado", { usuarioId: u.id, email: u.email, detalhe: `cliente ${id}` });
  } catch (e) { msg = `Erro: ${(e as Error).message}`; }
  voltar(daFicha(id), msg);
}

export async function tirarPortalAcao(f: FormData) {
  const u = await exigirPermissao("cadastros.editar");
  const db = getDb();
  const id = Number(f.get("cliente_id"));
  let msg = "Portal tirado do ar. O link não abre mais.";
  try { await tirarDoAr(db, canalDoSite(db), id); auditar(db, "portal_tirado", { usuarioId: u.id, email: u.email, detalhe: `cliente ${id}` }); }
  catch (e) { msg = `Erro: ${(e as Error).message}`; }
  voltar(daFicha(id), msg);
}

export async function docEmpresaAcao(f: FormData) {
  const u = await exigirPermissao("cadastros.editar");
  const db = getDb();
  const id = Number(f.get("cliente_id"));
  const a = f.get("arquivo");
  let msg: string;
  try {
    if (!(a instanceof File) || !a.size) throw new Error("Escolha o arquivo.");
    guardarDocEmpresa(db, { cliente_id: id, tipo: txt(f, "tipo"), nome: a.name, mime: a.type, conteudo: Buffer.from(await a.arrayBuffer()), validade: txt(f, "validade") || null }, u.nome);
    msg = portalDoCliente(db, id)?.publicado_em ? "Documento guardado. Clique em Publicar para ele aparecer no Portal." : "Documento guardado.";
  } catch (e) { msg = `Erro: ${(e as Error).message}`; }
  voltar(daFicha(id), msg);
}

export async function removerDocEmpresaAcao(f: FormData) {
  await exigirPermissao("cadastros.editar");
  const db = getDb();
  removerDocEmpresa(db, Number(f.get("id")));
  voltar(daFicha(Number(f.get("cliente_id"))), "Documento removido. Publique de novo para tirar do Portal.");
}

/** Publica no Portal as guias marcadas (lote) ou uma só. */
export async function publicarGuiasAcao(f: FormData) {
  const u = await exigirPermissao("obrigacoes.editar");
  const db = getDb();
  const lista = [...ids(f, "pub"), ...ids(f, "id")];
  const aqui = caminhoSeguro(txt(f, "voltar"), "/obrigacoes?aba=guias");
  if (!lista.length) voltar(aqui, "Erro: marque pelo menos uma guia.");
  let msg: string;
  try {
    const r = await publicarGuias(db, canalDoSite(db), lista, u.nome, hoje());
    msg = `${plural(lista.length, "guia publicada")} no Portal de ${plural(r.publicados, "cliente")}.${r.erros.length ? ` Erro: ${r.erros.join("; ")}` : ""}`;
    auditar(db, "guias_publicadas", { usuarioId: u.id, email: u.email, detalhe: `${plural(lista.length, "guia")}` });
  } catch (e) { msg = `Erro: ${(e as Error).message}`; }
  voltar(aqui, msg);
}

export async function guiaPagaAcao(f: FormData) {
  const u = await exigirPermissao("obrigacoes.editar");
  const db = getDb();
  const id = Number(f.get("id"));
  const desfazer = txt(f, "desfazer") === "1";
  marcarGuiaPaga(db, id, u.nome, desfazer);
  const aqui = caminhoSeguro(txt(f, "voltar"), "/obrigacoes?aba=guias");
  // se a guia está no Portal, a página do cliente passa a mostrar "Paga"
  const pub = db.prepare(`SELECT g.cliente_id FROM guias g JOIN guias_portal gp ON gp.guia_id = g.id WHERE g.id = ? AND gp.publicada_em IS NOT NULL`).get(id) as { cliente_id: number } | undefined;
  let extra = "";
  if (pub && siteConectado(db)) {
    try { await publicarPortais(db, canalDoSite(db), [pub.cliente_id], hoje()); extra = " Portal atualizado."; }
    catch (e) { extra = ` Não consegui atualizar o Portal: ${(e as Error).message}`; }
  }
  voltar(aqui, `${desfazer ? "Guia voltou para “a pagar”." : "Guia marcada como paga."}${extra}`);
}

/** Avisos de vencimento: envia pelo ZapFlow só as guias marcadas, depois da confirmação na tela. */
export async function enviarAvisosAcao(f: FormData) {
  const u = await exigirPermissao("obrigacoes.editar");
  const db = getDb();
  const { enviarPeloZapflow, dadosDoEnvio, tipoDaOrigem } = await import("@/lib/zapflow-envio");
  const marcadas = new Set(ids(f, "aviso"));
  const aqui = caminhoSeguro(txt(f, "voltar"), "/obrigacoes?aba=guias");
  if (!marcadas.size) voltar(aqui, "Erro: marque pelo menos uma guia.");
  const d = hoje();
  const site = siteConectado(db);
  let ok = 0;
  const erros: string[] = [];
  for (const g of guiasParaAvisar(db, d).filter((x) => marcadas.has(x.id))) {
    const link = g.publicada && site ? `${site.site}/api/link.php?t=${portalDoCliente(db, g.cliente_id)?.token ?? ""}` : null;
    const r = await enviarPeloZapflow(db, {
      telefone: g.telefone, documento: g.documento, texto: mensagemAviso(g, brl, dataBR, link, d), chave: `aviso-guia-${g.id}-${d}`,
      arquivo: null, tipo: tipoDaOrigem("guias", false), dados: dadosDoEnvio(db, { clienteId: g.cliente_id, guiaId: g.id }),
    });
    if (r.ok) { registrarAviso(db, g.id); ok++; } else erros.push(`${g.cliente}: ${r.erro}`);
  }
  auditar(db, "avisos_guias", { usuarioId: u.id, email: u.email, detalhe: `${plural(ok, "aviso")}` });
  voltar(aqui, `${plural(ok, "aviso enviado")} pelo ZapFlow.${erros.length ? ` Erro: ${erros.join("; ")}` : ""}`);
}
