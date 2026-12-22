import type { DB } from "../db.ts";
import { listaParaCobrar, montarMensagem, pixCopiaECola, registrarContato } from "../cobranca.ts";
import { lerConfig, todasConfig } from "../config.ts";
import { listaDoMes, montarPedido, registrarPedido } from "../documentos.ts";
import { registrarEnvioGuia } from "../fechamento.ts";
import { mensagemDaGuia, TIPOS_GUIA, type Guia } from "../guias.ts";
import { NOME_CICLO } from "../propostas.ts";
import { brl, dataBR, plural } from "../util.ts";
import { listaVencimentos } from "../vencimentos.ts";
import { leadDoContato, propostaEnviada } from "./contatos.ts";

/**
 * Painel "Quem é": o que está pendente com o cliente e a mensagem já preparada. O botão só põe o texto na conversa;
 * a pessoa confere e envia. O registro (cobrança feita, documentos pedidos, guia enviada) só acontece depois do envio.
 */
export type Preparo = { tipo: "cobrar" | "pedir" | "guia" | "avisar" | "proposta"; ids: number[] };
export type Pendencia = { chave: string; tom: "bad" | "warn" | "info"; titulo: string; detalhe: string; botao: string; texto: string; preparo: Preparo; anexo: string | null };

const primeiro = (n: string) => n.trim().split(/\s+/)[0];

export function pendenciasDoCliente(db: DB, clienteId: number, nomeContato: string | null, hojeISO: string, ver: { financeiro: boolean }): Pendencia[] {
  const cfg = todasConfig(db), out: Pendencia[] = [], mes = hojeISO.slice(0, 7);
  const cliente = (db.prepare(`SELECT nome FROM clientes WHERE id = ?`).get(clienteId) as { nome: string } | undefined)?.nome ?? "";
  const ola = `Olá, ${nomeContato ? primeiro(nomeContato) : cliente}!`;

  if (ver.financeiro) {
    const fs = listaParaCobrar(db, hojeISO, 0).filter((f) => f.cliente_id === clienteId && f.situacao === "atraso");
    if (fs.length) {
      const total = fs.reduce((t, f) => t + f.valor_centavos, 0);
      let pix: string | null = null;
      if (cfg.pix_chave.trim()) try {
        pix = pixCopiaECola({ chave: cfg.pix_chave, nome: cfg.pix_nome, cidade: cfg.pix_cidade, valorCentavos: total, txid: fs.length === 1 ? `FAT${fs[0].id}` : `CLI${clienteId}` });
      } catch { /* chave Pix inválida: a mensagem vai sem Pix */ }
      const ultimo = fs.map((f) => f.ultimo_contato ?? "").sort().at(-1);
      const texto = fs.length === 1 ? montarMensagem(cfg.cobranca_modelos.atraso, fs[0], pix)
        : `${ola} Tudo bem? Não identificamos o pagamento destas faturas:\n\n${fs.map((f) => `• ${f.descricao}: ${brl(f.valor_centavos)}, venceu em ${dataBR(f.vencimento)}`).join("\n")}\n\nTotal: ${brl(total)}${pix ? `\n\nPix copia e cola:\n${pix}` : ""}\n\nSe já pagou, pode me enviar o comprovante? Obrigado!`;
      out.push({ chave: "cobrar", tom: "bad", titulo: `${plural(fs.length, "fatura")} em atraso`, detalhe: `${brl(total)} · ${plural(fs[0].dias, "dia")}${ultimo ? ` · cobrado em ${dataBR(ultimo).slice(0, 5)}` : ""}`, botao: "Cobrar", texto,
        preparo: { tipo: "cobrar", ids: fs.map((f) => f.id) }, anexo: null });
    }
  }

  const docs = listaDoMes(db, mes).find((d) => d.cliente_id === clienteId);
  if (docs?.pendentes) {
    const faltam = docs.itens.filter((i) => i.status === "pendente");
    out.push({ chave: "pedir", tom: "warn", titulo: faltam.length === 1 ? faltam[0].nome : `${plural(faltam.length, "documento")} faltando`,
      detalhe: faltam.length === 1 ? "documento faltando" : faltam.map((i) => i.nome).join(", "), botao: "Pedir",
      texto: montarPedido(cfg.documentos_modelo, docs, mes, cfg.documentos_prazo_dia), preparo: { tipo: "pedir", ids: [clienteId] }, anexo: null });
  }

  const guias = db.prepare(`SELECT g.id, g.tipo, g.competencia, g.valor_centavos, g.vencimento, g.linha_digitavel, g.pix, g.arquivo_nome, c.nome AS cliente FROM guias g JOIN clientes c ON c.id = g.cliente_id
    WHERE g.cliente_id = ? AND g.status = 'confirmada' AND NOT EXISTS (SELECT 1 FROM guias_envios e WHERE e.guia_id = g.id) ORDER BY g.vencimento LIMIT 3`).all(clienteId) as
    (Pick<Guia, "id" | "tipo" | "competencia" | "valor_centavos" | "vencimento" | "linha_digitavel" | "pix" | "cliente"> & { arquivo_nome: string })[];
  for (const x of guias) out.push({ chave: `guia${x.id}`, tom: "info", titulo: `Guia ${TIPOS_GUIA[x.tipo ?? ""] ?? ""}`.trim(), detalhe: x.vencimento ? `pronta · vence em ${dataBR(x.vencimento)}` : "pronta", botao: "Enviar",
    texto: mensagemDaGuia({ ...x, cliente: nomeContato ?? x.cliente }, brl, dataBR), preparo: { tipo: "guia", ids: [x.id] }, anexo: x.arquivo_nome });

  for (const v of listaVencimentos(db, hojeISO, { dias: 30 }).filter((x) => x.cliente_id === clienteId && x.tipo !== "contrato").slice(0, 3)) {
    const quando = v.dias < 0 ? `venceu em ${dataBR(v.vence_em)}` : v.dias === 0 ? "vence hoje" : `vence em ${plural(v.dias, "dia")}`;
    out.push({ chave: `v${v.chave}`, tom: v.dias < 0 ? "bad" : "warn", titulo: v.descricao, detalhe: quando, botao: "Avisar",
      texto: `${ola} Tudo bem? Passando para avisar: ${v.descricao}${v.orgao ? ` (${v.orgao})` : ""} ${v.dias < 0 ? quando : `${quando}, no dia ${dataBR(v.vence_em)}`}. Podemos dar entrada na renovação?`, preparo: { tipo: "avisar", ids: [] }, anexo: null });
  }
  return out;
}

/** Anexo da mensagem preparada: sempre buscado aqui no servidor. */
export function anexoDoPreparo(db: DB, p: Preparo): { nome: string; mime: string; conteudo: Buffer } | null {
  if (p.tipo !== "guia") return null;
  const r = db.prepare(`SELECT arquivo_nome AS nome, pdf FROM guias WHERE id = ? AND status = 'confirmada'`).get(p.ids[0]) as { nome: string; pdf: Uint8Array } | undefined;
  if (!r) throw new Error("Guia não encontrada.");
  return { nome: /\.pdf$/i.test(r.nome) ? r.nome : `${r.nome}.pdf`, mime: "application/pdf", conteudo: Buffer.from(r.pdf) };
}

/** O preparo é mesmo deste cliente? (nada de registrar cobrança ou mandar guia de outro) */
export function preparoConfere(db: DB, p: Preparo, clienteId: number | null, contatoId?: number): boolean {
  if (!Array.isArray(p.ids) || !p.ids.every(Number.isInteger)) return false;
  if (p.tipo === "proposta") return Boolean(contatoId && p.ids.length === 1 && db.prepare(`SELECT 1 FROM propostas WHERE id = ? AND lead_zapflow = ?`).get(p.ids[0], leadDoContato(contatoId)));
  if (!clienteId) return false;
  if (p.tipo === "avisar") return true;
  if (!p.ids.length) return false;
  if (p.tipo === "pedir") return p.ids.length === 1 && p.ids[0] === clienteId;
  const q = db.prepare(`SELECT 1 FROM ${p.tipo === "guia" ? "guias" : "faturas"} WHERE id = ? AND cliente_id = ?`);
  return p.ids.every((id) => q.get(id, clienteId));
}

/** Depois que a mensagem saiu: registra onde as outras telas já registram. */
export function registrarPreparo(db: DB, p: Preparo, u: { id: number; nome: string }, hojeISO: string) {
  if (p.tipo === "cobrar") for (const id of p.ids) registrarContato(db, id, u, "whatsapp", "enviado pela tela de WhatsApp");
  if (p.tipo === "pedir") registrarPedido(db, p.ids[0], hojeISO.slice(0, 7), "whatsapp", u.nome);
  if (p.tipo === "proposta") propostaEnviada(db, (db.prepare(`SELECT lead_zapflow AS l FROM propostas WHERE id = ?`).get(p.ids[0]) as { l: string } | undefined)?.l ?? null);
  if (p.tipo === "guia") registrarEnvioGuia(db, p.ids[0], "manual", u.nome);
}

export type ContratoResumo = { plano: string; valor: string | null; desde: string }[];
export function contratoDoCliente(db: DB, clienteId: number, comValor: boolean): ContratoResumo {
  return (db.prepare(`SELECT plano, valor_centavos, ciclo, inicio FROM assinaturas WHERE cliente_id = ? AND status = 'ativa' ORDER BY inicio LIMIT 3`).all(clienteId) as
    { plano: string; valor_centavos: number; ciclo: keyof typeof NOME_CICLO; inicio: string }[])
    .map((a) => ({ plano: a.plano, valor: comValor ? `${brl(a.valor_centavos)} ${NOME_CICLO[a.ciclo] ?? ""}`.trim() : null, desde: dataBR(a.inicio) }));
}

export const retomarProposta = (nome: string | null, escritorio: string, plano: string, link: string) =>
  `Olá${nome ? `, ${primeiro(nome)}` : ""}! Aqui é da ${escritorio}. Conseguiu ver a proposta de ${plano}? Se ficou alguma dúvida, me conta que eu explico.\n\n${link}`;
export const nomeEscritorio = (db: DB) => lerConfig(db, "escritorio_nome");
