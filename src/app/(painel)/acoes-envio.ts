"use server";

import { exigirLogin } from "@/lib/auth";
import { registrarContato } from "@/lib/cobranca";
import { getDb } from "@/lib/db";
import { apiInter, cobrancasPorFatura } from "@/lib/inter/servico";
import { danfse } from "@/lib/nfse/servico";
import { auditar, pode } from "@/lib/usuarios";
import type { ResultadoWa } from "@/lib/whatsapp/conexao";
import { enviarPeloWhatsApp } from "@/lib/whatsapp/envio";

const ORIGENS = ["cobranca", "documentos", "risco", "reajustes", "indicacoes", "nota", "oportunidades", "orcamentos", "propostas", "resumo", "guias"] as const;

export type Anexo = { tipo: "boleto" | "danfse" | "guia"; id: number };

/** O PDF é sempre buscado aqui no servidor (Inter ou ADN), nunca recebido do navegador. */
async function pdfDoAnexo(a: Anexo): Promise<{ nome: string; pdf: Buffer } | { erro: string }> {
  const db = getDb();
  const id = Number(a.id);
  if (a.tipo === "boleto") {
    const c = cobrancasPorFatura(db, [id]).get(id);
    const api = apiInter(db);
    if (!c || !api) return { erro: "Esta fatura não tem boleto no Inter." };
    try { return { nome: `boleto-${id}.pdf`, pdf: await api.pdf(c.codigo_solicitacao) }; }
    catch (e) { return { erro: `Não foi possível baixar o boleto no Inter: ${(e as Error).message}` }; }
  }
  if (a.tipo === "danfse") {
    const r = await danfse(db, id);
    return r.ok ? { nome: `DANFSe-${id}.pdf`, pdf: r.pdf } : { erro: `Não foi possível baixar o DANFSe: ${r.erro}` };
  }
  if (a.tipo === "guia") {
    const { pdfDaGuia } = await import("@/lib/guias");
    const g = pdfDaGuia(db, id);
    return g ? { nome: g.nome.toLowerCase().endsWith(".pdf") ? g.nome : `${g.nome}.pdf`, pdf: Buffer.from(g.pdf) } : { erro: "Guia não encontrada." };
  }
  return { erro: "Anexo desconhecido." };
}

/**
 * Envia pelo WhatsApp da Central a mensagem que a pessoa conferiu na janela de confirmação. Uma chamada = uma mensagem.
 * Na Cobrança, registra o contato na fatura (como o "Registrar contato").
 */
export async function enviarMensagemAcao(d: {
  telefone: string | null; nome?: string | null; texto: string; chave: string;
  origem: string; clienteId?: number | null; faturaId?: number | null; anexo?: Anexo | null;
}): Promise<ResultadoWa> {
  const u = await exigirLogin();
  if (!pode(u, "cadastros.ver") && !pode(u, "financeiro.ver")) return { ok: false, erro: "Sem permissão para enviar mensagens." };
  const origem = (ORIGENS as readonly string[]).includes(d.origem) ? d.origem : "outro";
  const db = getDb();
  let arquivo: { nome: string; mime: string; conteudo: Buffer } | null = null;
  if (d.anexo) {
    if (!pode(u, d.anexo.tipo === "guia" ? "obrigacoes.ver" : "financeiro.ver")) return { ok: false, erro: "Sem permissão para enviar este arquivo." };
    const a = await pdfDoAnexo(d.anexo);
    if ("erro" in a) return { ok: false, erro: `${a.erro} Nada foi enviado.` };
    arquivo = { nome: a.nome, mime: "application/pdf", conteudo: a.pdf };
  }
  const chave = String(d.chave ?? "").slice(0, 80);
  if (!chave) return { ok: false, erro: "Envio sem identificação. Atualize a página." };
  const repetida = Boolean(db.prepare(`SELECT 1 FROM wa_mensagens WHERE chave = ? AND situacao <> 'falhou'`).get(chave));
  const r = await enviarPeloWhatsApp(db, { telefone: d.telefone, nome: origem === "resumo" ? null : d.nome, clienteId: Number(d.clienteId) || null, texto: String(d.texto ?? ""), chave, arquivo, por: u.nome, proposta: origem === "propostas" });
  if (r.ok && !repetida) {
    const como = arquivo ? `enviado pelo WhatsApp com ${arquivo.nome}` : "enviado pelo WhatsApp";
    if (origem === "cobranca" && d.faturaId && pode(u, "financeiro.editar")) registrarContato(db, Number(d.faturaId), u, "whatsapp", como);
    if (d.anexo?.tipo === "guia") {
      const { registrarEnvioGuia } = await import("@/lib/fechamento");
      try { registrarEnvioGuia(db, Number(d.anexo.id), "zapflow", u.nome); } catch { /* guia apagada no meio do caminho: o envio já foi feito */ }
    }
    auditar(db, "mensagem_whatsapp", { usuarioId: u.id, email: u.email, detalhe: `${origem}${d.clienteId ? ` · cliente ${Number(d.clienteId)}` : ""}${arquivo ? ` · ${arquivo.nome}` : ""}` });
  }
  return r;
}
