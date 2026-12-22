"use server";

import { plural } from "@/lib/util";
import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { exigirPermissao } from "@/lib/auth";
import { getDb } from "@/lib/db";
import { buscarPedidosZapflow, pedido, resolverPedido, vincularCliente } from "@/lib/autoatendimento";
import { auditar } from "@/lib/usuarios";

/**
 * Pedidos do WhatsApp (C5, modo sugestão): buscar os pedidos no ZapFlow, enviar a resposta conferida
 * (só depois do "Enviar" na janela de confirmação) ou descartar. Nada é respondido sozinho.
 */

const AQUI = "/relacionamento/pedidos";
function voltar(msg: string): never {
  revalidatePath("/", "layout");
  redirect(`${AQUI}?msg=${encodeURIComponent(msg.slice(0, 900))}`);
}

export async function buscarPedidosAcao() {
  await exigirPermissao("cadastros.editar");
  let msg: string;
  try {
    const r = await buscarPedidosZapflow(getDb());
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
  const { enviarPeloZapflow, dadosDoEnvio } = await import("@/lib/zapflow-envio");
  const doc = p.cliente_id ? (db.prepare(`SELECT documento FROM clientes WHERE id = ?`).get(p.cliente_id) as { documento: string | null } | undefined)?.documento ?? null : p.documento;
  const r = await enviarPeloZapflow(db, {
    telefone: p.telefone, documento: doc, texto, chave: `pedido-${p.id}`, arquivo: null, tipo: "geral",
    dados: dadosDoEnvio(db, { clienteId: p.cliente_id, nome: p.contato_nome }),
  });
  if (!r.ok) voltar(`Erro: ${r.erro}`);
  resolverPedido(db, id, "enviado", u.email);
  auditar(db, "pedido_whatsapp_respondido", { usuarioId: u.id, email: u.email, detalhe: `pedido ${id} (${p.intencao})` });
  voltar("Resposta enviada pelo ZapFlow.");
}
