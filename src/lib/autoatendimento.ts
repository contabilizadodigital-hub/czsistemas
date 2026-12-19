import type { DB } from "./db.ts";
import { sugerirCliente } from "./arquivos-recebidos.ts";
import { sistemaZapflow } from "./fechados.ts";
import { cobrancasPorFatura } from "./inter/servico.ts";
import type { Fetcher } from "./integracoes.ts";
import { prefixoLink } from "./links-publicos.ts";
import { nomeGuia, portalDoCliente } from "./portal-cliente.ts";
import { TIPOS_CERTIDAO } from "./certidoes.ts";
import { brl, dataBR } from "./util.ts";

/**
 * C5: autoatendimento no WhatsApp, em MODO SUGESTÃO. O ZapFlow só entrega as mensagens que parecem um pedido padrão
 * (2ª via do boleto, guia do mês, documentos que faltam, certidão, informe de rendimentos). A Central monta a resposta
 * com o que já tem (só informação, nada é emitido nem gerado) e você confere, edita se quiser e clica em Enviar.
 * Nada é respondido sozinho.
 */

export type Intencao = "boleto" | "guia" | "documentos" | "certidao" | "informe";
export const INTENCOES: Record<Intencao, string> = {
  boleto: "2ª via do boleto", guia: "Guia do mês", documentos: "Documentos que faltam", certidao: "Certidão", informe: "Informe de rendimentos",
};

const semAcento = (s: string) => s.normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase();

/** Qual pedido padrão é. A ordem importa: "boleto do DAS" é guia; "informe" vence "documento". Nada claro: null. */
export function classificar(texto: string): Intencao | null {
  const t = semAcento(texto);
  if (/informe|rendimento/.test(t)) return "informe";
  if (/certid|\bcnd\b|\bcndt\b|\bcrf\b|negativa/.test(t)) return "certidao";
  if (/\b(guia|das|darf|dae|gps|fgts|imposto)\b/.test(t)) return "guia";
  if (/boleto|segunda via|2 ?(a|ª)? ?via|mensalidade|honorario|fatura/.test(t)) return "boleto";
  if (/documento|falta|pendente|mandar|enviar/.test(t)) return "documentos";
  return null;
}

export type Pedido = {
  id: number; externo_id: string; cliente_id: number | null; cliente: string | null; contato_nome: string | null; telefone: string | null; documento: string | null;
  texto: string; intencao: Intencao; status: "sugerido" | "enviado" | "descartado"; recebido_em: string; resolvido_em: string | null;
};
const SELECT = `SELECT p.*, c.nome AS cliente FROM pedidos_whatsapp p LEFT JOIN clientes c ON c.id = p.cliente_id`;
export const pedidosParaResponder = (db: DB) => db.prepare(`${SELECT} WHERE p.status = 'sugerido' ORDER BY p.recebido_em`).all() as Pedido[];
export const pedido = (db: DB, id: number) => db.prepare(`${SELECT} WHERE p.id = ?`).get(id) as Pedido | undefined;

const primeiro = (nome: string | null) => (nome ?? "").trim().split(/\s+/)[0] ?? "";
const ola = (nome: string | null) => `Olá${primeiro(nome) ? `, ${primeiro(nome)}` : ""}!`;

function linkPortal(db: DB, clienteId: number): string | null {
  const p = portalDoCliente(db, clienteId);
  if (!p?.publicado_em) return null;
  const { prefixo, externo } = prefixoLink(db, "p", "");
  return externo ? `${prefixo}${p.token}` : null;
}

/**
 * Resposta sugerida, montada AGORA com os dados da Central (sempre atual). Só informação. Sem cliente identificado,
 * ou sem o dado pedido, a sugestão diz que o escritório vai verificar, e você completa antes de enviar.
 */
export function sugerirResposta(db: DB, p: Pick<Pedido, "cliente_id" | "intencao" | "contato_nome">, hojeISO: string): string {
  const cli = p.cliente_id ? db.prepare(`SELECT nome FROM clientes WHERE id = ?`).get(p.cliente_id) as { nome: string } | undefined : undefined;
  const oi = ola(cli?.nome ?? p.contato_nome);
  const verificar = `${oi} Recebemos o seu pedido (${INTENCOES[p.intencao].toLowerCase()}). Vamos verificar e já retornamos.`;
  if (!p.cliente_id || !cli) return verificar;
  const portal = linkPortal(db, p.cliente_id);
  const noPortal = portal ? `Também está tudo no seu portal: ${portal}` : null;
  const juntar = (...partes: (string | null)[]) => partes.filter(Boolean).join("\n\n");

  if (p.intencao === "boleto") {
    const fs = db.prepare(`SELECT id, descricao, competencia, valor_centavos, vencimento FROM faturas WHERE cliente_id = ? AND status = 'pendente' ORDER BY vencimento LIMIT 3`)
      .all(p.cliente_id) as { id: number; descricao: string; competencia: string; valor_centavos: number; vencimento: string }[];
    if (!fs.length) return `${oi} Não encontramos nenhum boleto em aberto no seu nome. Se precisar de algo, é só chamar.`;
    const cob = cobrancasPorFatura(db, fs.map((f) => f.id));
    return juntar(oi, ...fs.map((f) => {
      const c = cob.get(f.id);
      const viva = c && !["CANCELADO", "EXPIRADO", "FALHA_EMISSAO", "RECEBIDO", "MARCADO_RECEBIDO"].includes(c.situacao) ? c : null;
      return [`${f.descricao}: ${brl(f.valor_centavos)}, vencimento em ${dataBR(f.vencimento)}${f.vencimento < hojeISO ? " (vencido)" : ""}.`,
        viva?.pix_copia_e_cola ? `Pix copia e cola:\n${viva.pix_copia_e_cola}` : null,
        viva?.linha_digitavel ? `Código de barras:\n${viva.linha_digitavel}` : null,
        !viva ? "O boleto atualizado segue em seguida." : null].filter(Boolean).join("\n");
    }), "Se já pagou, desconsidere.");
  }

  if (p.intencao === "guia") {
    const gs = db.prepare(`SELECT g.tipo, g.competencia, g.valor_centavos, g.vencimento, g.linha_digitavel, g.pix FROM guias g LEFT JOIN guias_portal gp ON gp.guia_id = g.id
        WHERE g.cliente_id = ? AND g.status = 'confirmada' AND gp.paga_em IS NULL AND COALESCE(g.vencimento, '') >= ? ORDER BY g.vencimento LIMIT 3`)
      .all(p.cliente_id, hojeISO) as { tipo: string | null; competencia: string | null; valor_centavos: number | null; vencimento: string | null; linha_digitavel: string | null; pix: string | null }[];
    if (!gs.length) return `${oi} A guia deste mês ainda não está pronta. Assim que estiver, enviamos para você.`;
    return juntar(oi, ...gs.map((g) => [
      `Guia ${nomeGuia(g)}${g.valor_centavos ? `: ${brl(g.valor_centavos)}` : ""}${g.vencimento ? `, vencimento em ${dataBR(g.vencimento)}` : ""}.`,
      g.pix ? `Pix copia e cola:\n${g.pix}` : g.linha_digitavel ? `Código de barras:\n${g.linha_digitavel}` : null,
    ].filter(Boolean).join("\n")), noPortal);
  }

  if (p.intencao === "documentos") {
    const mes = hojeISO.slice(0, 7);
    const faltam = (db.prepare(`SELECT t.nome FROM documentos_itens i JOIN documentos_tipos t ON t.id = i.tipo_id
      WHERE i.cliente_id = ? AND i.mes = ? AND i.status = 'pendente' ORDER BY t.ordem, t.nome`).all(p.cliente_id, mes) as { nome: string }[]).map((r) => r.nome);
    if (!faltam.length) return `${oi} Está tudo certo: não falta nenhum documento deste mês. Obrigado!`;
    return juntar(`${oi} Para fechar o mês, ainda faltam:`, faltam.map((n) => `• ${n}`).join("\n"), "Pode mandar por aqui mesmo.", noPortal);
  }

  if (p.intencao === "certidao") {
    const cs = db.prepare(`SELECT tipo, validade FROM certidoes c WHERE cliente_id = ? AND status = 'salva'
        AND id = (SELECT id FROM certidoes c2 WHERE c2.cliente_id = c.cliente_id AND c2.status = 'salva' AND COALESCE(c2.tipo, '') = COALESCE(c.tipo, '') ORDER BY COALESCE(c2.validade, '') DESC, c2.id DESC LIMIT 1)
        ORDER BY tipo`).all(p.cliente_id) as { tipo: string | null; validade: string | null }[];
    const validas = cs.filter((c) => !c.validade || c.validade >= hojeISO);
    if (!validas.length) return `${oi} Não temos uma certidão válida guardada agora. Vamos emitir e já enviamos.`;
    return juntar(`${oi} Estas são as certidões válidas que temos:`,
      validas.map((c) => `• ${TIPOS_CERTIDAO[c.tipo ?? ""]?.nome ?? "Certidão"}${c.validade ? `, válida até ${dataBR(c.validade)}` : ""}`).join("\n"),
      portal ? `Você baixa pelo seu portal: ${portal}` : "Enviamos o PDF em seguida.");
  }

  return `${oi} Recebemos o seu pedido do informe de rendimentos. Vamos separar e enviamos por aqui.`;
}

type ItemZap = { id: string; texto?: string; recebido_em?: string; contato_nome?: string | null; telefone?: string | null; documento?: string | null };

/** Busca no ZapFlow os pedidos padrão recebidos desde o último guardado. Não responde nada. */
export async function buscarPedidosZapflow(db: DB, f: Fetcher = fetch): Promise<{ novos: number; ignorados: number }> {
  const sis = sistemaZapflow(db);
  if (!sis) throw new Error("ZapFlow não conectado: configure a URL e o token em Integrações.");
  const ult = (db.prepare(`SELECT MAX(recebido_em) AS m FROM pedidos_whatsapp`).get() as { m: string | null }).m;
  const base = sis.api_url!.includes("{recurso}") ? sis.api_url!.replace("{recurso}", "pedidos") : `${sis.api_url!.replace(/\/+$/, "")}/central/pedidos`;
  const url = ult ? `${base}${base.includes("?") ? "&" : "?"}desde=${encodeURIComponent(ult)}` : base;
  const res = await f(url, { headers: { Authorization: `Bearer ${sis.api_token ?? ""}`, Accept: "application/json" }, signal: AbortSignal.timeout(30_000) });
  if (res.status === 404) throw new Error("Esta versão do ZapFlow ainda não entrega os pedidos. Atualize o ZapFlow.");
  if (!res.ok) throw new Error(`O ZapFlow respondeu ${res.status}.`);
  const j = (await res.json()) as { data?: ItemZap[] };
  let novos = 0, ignorados = 0;
  const ins = db.prepare(`INSERT OR IGNORE INTO pedidos_whatsapp (externo_id, cliente_id, contato_nome, telefone, documento, texto, intencao, recebido_em)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?)`);
  for (const it of Array.isArray(j.data) ? j.data : []) {
    const texto = String(it.texto ?? "").slice(0, 1000);
    const intencao = classificar(texto);
    if (!it.id || !intencao) { ignorados++; continue; }
    const tel = String(it.telefone ?? "").replace(/\D/g, "") || null;
    const doc = it.documento ? String(it.documento) : null;
    const r = ins.run(String(it.id), sugerirCliente(db, doc, tel), it.contato_nome ?? null, tel, doc, texto, intencao,
      it.recebido_em && !Number.isNaN(Date.parse(it.recebido_em)) ? new Date(it.recebido_em).toISOString() : new Date().toISOString());
    if (r.changes) novos++;
  }
  return { novos, ignorados };
}

export function resolverPedido(db: DB, id: number, status: "enviado" | "descartado", quem: string | null) {
  return db.prepare(`UPDATE pedidos_whatsapp SET status = ?, resolvido_em = datetime('now'), resolvido_por = ? WHERE id = ? AND status = 'sugerido'`).run(status, quem, id).changes;
}

/** Troca o cliente de um pedido (quando o telefone não identificou, ou identificou errado). */
export function vincularCliente(db: DB, id: number, clienteId: number | null) {
  db.prepare(`UPDATE pedidos_whatsapp SET cliente_id = ? WHERE id = ? AND status = 'sugerido'`).run(clienteId, id);
}
