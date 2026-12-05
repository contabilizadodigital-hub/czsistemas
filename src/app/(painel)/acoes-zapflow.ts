"use server";

import { exigirLogin } from "@/lib/auth";
import { registrarContato } from "@/lib/cobranca";
import { getDb } from "@/lib/db";
import { auditar, pode } from "@/lib/usuarios";
import { enviarPeloZapflow, type ResultadoEnvio } from "@/lib/zapflow-envio";

const ORIGENS = ["cobranca", "documentos", "risco", "reajustes", "indicacoes", "nota"] as const;

/**
 * Envia pelo ZapFlow a mensagem que a pessoa conferiu na janela de confirmação. Uma chamada = uma mensagem.
 * Na Cobrança, registra o contato na fatura (como o "Registrar contato").
 */
export async function enviarMensagemZapflow(d: {
  telefone: string | null; documento?: string | null; texto: string; chave: string;
  origem: string; clienteId?: number | null; faturaId?: number | null;
}): Promise<ResultadoEnvio> {
  const u = await exigirLogin();
  if (!pode(u, "cadastros.ver") && !pode(u, "financeiro.ver")) return { ok: false, erro: "Sem permissão para enviar mensagens." };
  const origem = (ORIGENS as readonly string[]).includes(d.origem) ? d.origem : "outro";
  const db = getDb();
  const r = await enviarPeloZapflow(db, { telefone: d.telefone, documento: d.documento, texto: String(d.texto ?? ""), chave: String(d.chave ?? "") });
  if (r.ok) {
    if (origem === "cobranca" && d.faturaId && pode(u, "financeiro.editar")) registrarContato(db, Number(d.faturaId), u, "whatsapp", "enviado pelo ZapFlow");
    auditar(db, "mensagem_zapflow", { usuarioId: u.id, email: u.email, detalhe: `${origem}${d.clienteId ? ` · cliente ${Number(d.clienteId)}` : ""}` });
  }
  return r;
}
