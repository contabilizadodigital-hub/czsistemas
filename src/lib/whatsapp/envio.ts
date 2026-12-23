import type { DB } from "../db.ts";
import { telefoneWhatsApp } from "../cobranca.ts";
import { enviarWhatsApp, situacaoWhatsApp, type ResultadoWa } from "./conexao.ts";
import { acharContato, contato, ligarAoCliente, propostaEnviada, voltarIgnorado } from "./contatos.ts";
import { leadDoContato } from "./lead.ts";
import type { ArquivoEnvio } from "./motor.ts";

/**
 * Porta única de saída das outras telas (Cobrança, Guias, Notas, Documentos, Satisfação, Propostas…).
 * UMA mensagem por chamada, só depois do "Enviar" da pessoa. O envio entra na conversa do cliente, com a situação.
 */
export type PedidoEnvio = {
  telefone: string | null; nome?: string | null; clienteId?: number | null; texto: string;
  /** a mesma chave não manda duas vezes; se a anterior falhou, tenta de novo */ chave: string;
  arquivo?: ArquivoEnvio | null; por: string; proposta?: boolean;
};

export async function enviarPeloWhatsApp(db: DB, p: PedidoEnvio): Promise<ResultadoWa> {
  const tel = telefoneWhatsApp(p.telefone);
  if (!tel) return { ok: false, erro: "Telefone inválido ou em branco. Corrija na ficha do cliente." };
  const ja = db.prepare(`SELECT id, situacao FROM wa_mensagens WHERE chave = ?`).get(p.chave) as { id: number; situacao: string } | undefined;
  if (ja && ja.situacao !== "falhou") return { ok: true, id: ja.id };
  // antes de criar a conversa: desconectado não deixa rastro, e o texto continua na tela de quem mandou
  if (situacaoWhatsApp(db).status !== "conectado") return { ok: false, erro: "O WhatsApp está desconectado. Nada foi enviado.", desconectado: true };
  // a tentativa que falhou fica na conversa; a nova assume a chave
  if (ja) db.prepare(`UPDATE wa_mensagens SET chave = ? WHERE id = ?`).run(`${p.chave}~${ja.id}`, ja.id);

  let c = acharContato(db, { telefone: tel, jid: "", lid: null, nome: null });
  if (c.tipo === "ignorado") voltarIgnorado(db, c.id);
  // o mesmo telefone pode ser de mais de uma empresa: só liga se ainda não estava ligado
  if (p.clienteId && !c.cliente_id && c.tipo !== "novo") ligarAoCliente(db, c.id, p.clienteId);
  else if (!p.clienteId && !c.cliente_id && p.nome && !c.nome) db.prepare(`UPDATE wa_contatos SET nome = ? WHERE id = ?`).run(p.nome.slice(0, 80), c.id);
  c = contato(db, c.id)!;
  const r = await enviarWhatsApp(db, { contatoId: c.id, texto: p.texto, chave: p.chave, arquivo: p.arquivo, por: p.por });
  if (r.ok && p.proposta && !c.cliente_id && ["novo", "conversa"].includes(c.etapa)) propostaEnviada(db, leadDoContato(c.id));
  return r;
}
