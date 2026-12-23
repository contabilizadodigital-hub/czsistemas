"use server";

import { plural } from "@/lib/util";
import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { exigirPermissao } from "@/lib/auth";
import { getDb } from "@/lib/db";
import { buscarPedidos, guardarResposta, pedido, resolverPedido, vincularCliente } from "@/lib/autoatendimento";
import { auditar } from "@/lib/usuarios";

/**
 * Pedidos do WhatsApp (C5, modo sugestão): buscar os pedidos nas conversas, enviar a resposta conferida
 * (só depois do "Enviar" na janela de confirmação) ou descartar. Nada é respondido sozinho.
 */

const AQUI = "/relacionamento/pedidos";
function voltar(msg: string, conectar = false): never {
  revalidatePath("/", "layout");
  redirect(`${AQUI}?msg=${encodeURIComponent(msg.slice(0, 900))}${conectar ? "&conectar=1" : ""}`);
}

export async function buscarPedidosAcao() {
  await exigirPermissao("cadastros.editar");
  let msg: string;
  try {
    const r = buscarPedidos(getDb());
    msg = r.novos ? `${plural(r.novos, "pedido novo")} para responder.` : "Nenhum pedido novo no WhatsApp.";
  } catch (e) { msg = `Erro: ${(e as Error).message}`; }
  voltar(msg);
}

export async function responderPedidoAcao(f: FormData) {
  const u = await exigirPermissao("cadastros.editar");
  const db = getDb();
  const id = Number(f.get("id"));
  const p = pedido(db, id);
  if (!p || p.status !== "sugerido") voltar("Erro: pedido não encontrado ou já resolvido.");
  const acao = String(f.get("acao") ?? "");
  if (acao === "cliente") {
    const c = Number(f.get("cliente_id"));
    vincularCliente(db, id, Number.isInteger(c) && c > 0 ? c : null);
    voltar("Cliente do pedido atualizado. Confira a resposta sugerida.");
  }
  if (acao === "descartar") {
    resolverPedido(db, id, "descartado", u.email);
    auditar(db, "pedido_whatsapp_descartado", { usuarioId: u.id, email: u.email, detalhe: `pedido ${id}` });
    voltar("Pedido descartado. Nada foi enviado.");
  }
  const texto = String(f.get("texto") ?? "").replace(/\r\n/g, "\n").trim();
  if (!texto) voltar("Erro: a resposta está vazia.");
  const { enviarPeloWhatsApp } = await import("@/lib/whatsapp/envio");
  const r = await enviarPeloWhatsApp(db, { telefone: p.telefone, nome: p.contato_nome, clienteId: p.cliente_id, texto, chave: `pedido-${p.id}`, por: u.nome });
  if (!r.ok) {
    // o texto que a pessoa escreveu volta para a caixa
    guardarResposta(db, id, texto);
    voltar(`Erro: ${r.erro}${r.desconectado ? " Seu texto ficou guardado." : ""}`, r.desconectado);
  }
  resolverPedido(db, id, "enviado", u.email);
  auditar(db, "pedido_whatsapp_respondido", { usuarioId: u.id, email: u.email, detalhe: `pedido ${id} (${p.intencao})` });
  voltar("Resposta enviada pelo WhatsApp.");
}
