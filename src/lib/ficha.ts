import type { DatabaseSync } from "node:sqlite";
import { sistemaZapflow } from "./fechados.ts";
import type { Fetcher } from "./integracoes.ts";
import { naArea } from "./financeiro.ts";
import { brl, valorMensal } from "./util.ts";

/**
 * Ficha única do cliente: junta numa tela o cadastro, o financeiro, a cobrança, as obrigações e o atendimento no ZapFlow.
 * Só leitura (as alterações continuam nas ações de cada módulo).
 */

type DB = DatabaseSync;

export type Evento = { quando: string; tipo: "cadastro" | "assinatura" | "pagamento" | "cobranca" | "obrigacao" | "documento" | "indicacao" | "zapflow"; texto: string };

export function resumoFinanceiro(db: DB, clienteId: number, hojeISO: string) {
  const ass = db.prepare(`SELECT a.ciclo, a.valor_centavos, a.inicio FROM assinaturas a WHERE a.cliente_id = ? AND a.status = 'ativa' AND ${naArea("escritorio", "a.sistema_id")}`)
    .all(clienteId) as { ciclo: string; valor_centavos: number; inicio: string }[];
  const atraso = db.prepare(`SELECT COUNT(*) AS n, COALESCE(SUM(valor_centavos), 0) AS v, MIN(vencimento) AS desde FROM faturas
    WHERE cliente_id = ? AND status = 'pendente' AND vencimento < ? AND ${naArea("escritorio")}`).get(clienteId, hojeISO) as { n: number; v: number; desde: string | null };
  const umAno = `${Number(hojeISO.slice(0, 4)) - 1}${hojeISO.slice(4)}`;
  const pago = db.prepare(`SELECT COALESCE(SUM(valor_centavos), 0) AS v, COUNT(*) AS n FROM faturas WHERE cliente_id = ? AND status = 'paga' AND pago_em >= ? AND ${naArea("escritorio")}`)
    .get(clienteId, umAno) as { v: number; n: number };
  // pontualidade: faturas pagas até o vencimento, nos últimos 12 meses
  const pontual = db.prepare(`SELECT COUNT(*) AS n FROM faturas WHERE cliente_id = ? AND status = 'paga' AND pago_em >= ? AND pago_em <= vencimento AND ${naArea("escritorio")}`)
    .get(clienteId, umAno) as { n: number };
  const desde = db.prepare(`SELECT MIN(inicio) AS d FROM assinaturas WHERE cliente_id = ?`).get(clienteId) as { d: string | null };
  return {
    mensal: ass.reduce((t, a) => t + valorMensal(a), 0),
    assinaturasAtivas: ass.length,
    atraso: atraso.v, faturasAtrasadas: atraso.n, atrasoDesde: atraso.desde,
    pago12m: pago.v, pagas12m: pago.n, pontualidade: pago.n ? Math.round((pontual.n / pago.n) * 100) : null,
    clienteDesde: desde.d,
  };
}

export function obrigacoesDoCliente(db: DB, clienteId: number) {
  const abertas = db.prepare(`
    SELECT o.id, o.prazo, o.status, o.competencia, o.observacao, t.sigla, t.nome AS tipo, u.nome AS responsavel
    FROM obrigacoes o JOIN obrigacoes_tipos t ON t.id = o.tipo_id LEFT JOIN usuarios u ON u.id = o.responsavel_id
    WHERE o.cliente_id = ? AND o.status IN ('pendente','andamento') ORDER BY o.prazo LIMIT 30`).all(clienteId) as
    { id: number; prazo: string; status: string; competencia: string; observacao: string | null; sigla: string; tipo: string; responsavel: string | null }[];
  const tipos = db.prepare(`SELECT t.sigla FROM obrigacoes_cliente oc JOIN obrigacoes_tipos t ON t.id = oc.tipo_id WHERE oc.cliente_id = ? AND t.ativo = 1 ORDER BY t.ordem`)
    .all(clienteId) as { sigla: string }[];
  return { abertas, tipos: tipos.map((t) => t.sigla) };
}

/** O que aconteceu com o cliente, do mais recente para o mais antigo. */
export function linhaDoTempo(db: DB, clienteId: number, limite = 25, comNomes = true): Evento[] {
  const ev: Evento[] = [];
  const quem = (n: string | null, antes: string, depois = "") => (comNomes && n ? `${antes}${n}${depois}` : "");
  const c = db.prepare(`SELECT criado_em FROM clientes WHERE id = ?`).get(clienteId) as { criado_em: string } | undefined;
  if (c) ev.push({ quando: c.criado_em, tipo: "cadastro", texto: "Cliente cadastrado na Central" });
  for (const a of db.prepare(`SELECT plano, valor_centavos, inicio, fim, status FROM assinaturas WHERE cliente_id = ?`).all(clienteId) as
    { plano: string; valor_centavos: number; inicio: string; fim: string | null; status: string }[]) {
    ev.push({ quando: a.inicio, tipo: "assinatura", texto: `Início da assinatura ${a.plano} (${brl(a.valor_centavos)})` });
    if (a.status === "cancelada" && a.fim) ev.push({ quando: a.fim, tipo: "assinatura", texto: `Assinatura ${a.plano} cancelada` });
  }
  for (const f of db.prepare(`SELECT descricao, valor_centavos, pago_em, vencimento, forma_pagamento FROM faturas WHERE cliente_id = ? AND status = 'paga' AND pago_em IS NOT NULL ORDER BY pago_em DESC LIMIT 24`)
    .all(clienteId) as { descricao: string; valor_centavos: number; pago_em: string; vencimento: string; forma_pagamento: string | null }[]) {
    const atraso = f.pago_em.slice(0, 10) > f.vencimento ? " (após o vencimento)" : "";
    ev.push({ quando: f.pago_em, tipo: "pagamento", texto: `Pagou ${f.descricao}: ${brl(f.valor_centavos)}${f.forma_pagamento ? ` via ${f.forma_pagamento}` : ""}${atraso}` });
  }
  for (const k of db.prepare(`SELECT k.criado_em, k.canal, k.usuario_nome, k.observacao, f.descricao FROM cobranca_contatos k JOIN faturas f ON f.id = k.fatura_id
    WHERE f.cliente_id = ? ORDER BY k.criado_em DESC LIMIT 24`).all(clienteId) as { criado_em: string; canal: string; usuario_nome: string | null; observacao: string | null; descricao: string }[]) {
    ev.push({ quando: k.criado_em, tipo: "cobranca", texto: `Cobrança de ${k.descricao} por ${k.canal}${quem(k.usuario_nome, " (", ")")}${k.observacao ? `: ${k.observacao}` : ""}` });
  }
  for (const o of db.prepare(`SELECT o.concluida_em, o.concluida_por, o.competencia, t.sigla FROM obrigacoes o JOIN obrigacoes_tipos t ON t.id = o.tipo_id
    WHERE o.cliente_id = ? AND o.status = 'concluida' AND o.concluida_em IS NOT NULL ORDER BY o.concluida_em DESC LIMIT 24`).all(clienteId) as
    { concluida_em: string; concluida_por: string | null; competencia: string; sigla: string }[]) {
    ev.push({ quando: o.concluida_em, tipo: "obrigacao", texto: `${o.sigla} (${o.competencia}) concluída${quem(o.concluida_por, " por ")}` });
  }
  for (const d of db.prepare(`SELECT i.recebido_em, i.recebido_por, i.referencia, t.nome FROM documentos_itens i JOIN documentos_tipos t ON t.id = i.tipo_id
    WHERE i.cliente_id = ? AND i.status = 'recebido' AND i.recebido_em IS NOT NULL ORDER BY i.recebido_em DESC LIMIT 24`).all(clienteId) as
    { recebido_em: string; recebido_por: string | null; referencia: string; nome: string }[]) {
    ev.push({ quando: d.recebido_em, tipo: "documento", texto: `Recebido: ${d.nome} (${d.referencia})${quem(d.recebido_por, ", por ")}` });
  }
  for (const p of db.prepare(`SELECT criado_em, canal, usuario_nome, mes FROM documentos_pedidos WHERE cliente_id = ? ORDER BY criado_em DESC LIMIT 12`).all(clienteId) as
    { criado_em: string; canal: string; usuario_nome: string | null; mes: string }[]) {
    ev.push({ quando: p.criado_em, tipo: "documento", texto: `Pedido de documentos de ${p.mes} por ${p.canal}${quem(p.usuario_nome, " (", ")")}` });
  }
  for (const i of db.prepare(`SELECT i.data, i.indicador_cliente_id, i.indicado_cliente_id, i.situacao, COALESCE(a.nome, i.indicador_nome) AS indicador,
      COALESCE(b.nome, i.indicado_nome) AS indicado FROM indicacoes i LEFT JOIN clientes a ON a.id = i.indicador_cliente_id LEFT JOIN clientes b ON b.id = i.indicado_cliente_id
    WHERE i.indicador_cliente_id = ? OR i.indicado_cliente_id = ?`).all(clienteId, clienteId) as
    { data: string; indicador_cliente_id: number | null; indicado_cliente_id: number | null; situacao: string; indicador: string; indicado: string }[]) {
    ev.push(i.indicado_cliente_id === clienteId
      ? { quando: i.data, tipo: "indicacao", texto: `Veio por indicação de ${i.indicador}` }
      : { quando: i.data, tipo: "indicacao", texto: `Indicou ${i.indicado}${i.situacao === "virou_cliente" ? " (virou cliente)" : i.situacao === "nao_fechou" ? " (não fechou)" : ""}` });
  }
  for (const a of db.prepare(`SELECT criado_em, forma, observacao FROM indicacoes_agradecimentos WHERE indicador_cliente_id = ?`).all(clienteId) as
    { criado_em: string; forma: string; observacao: string | null }[]) {
    ev.push({ quando: a.criado_em, tipo: "indicacao", texto: `Agradecido pela indicação (${a.forma})${a.observacao ? `: ${a.observacao}` : ""}` });
  }
  for (const l of db.prepare(`SELECT criado_em, usuario_nome FROM leads_zapflow WHERE cliente_id = ? AND situacao = 'cadastrado'`).all(clienteId) as { criado_em: string; usuario_nome: string | null }[]) {
    ev.push({ quando: l.criado_em, tipo: "zapflow", texto: `Veio de um lead fechado no ZapFlow${quem(l.usuario_nome, " (cadastrado por ", ")")}` });
  }
  return ev.sort((a, b) => b.quando.localeCompare(a.quando)).slice(0, limite);
}

export type ContatoZapflow = {
  id: string; nome: string; telefone: string | null; etapa: string; etapa_nome: string; canal: string; campanha: string | null;
  criado_em: string | null; ultima_mensagem_em: string | null; mensagens: number; recebidas: number;
  ultima_mensagem: { de: string; texto: string; em: string } | null;
  /** Só com a API oficial da Meta: situação da última mensagem enviada (sent/delivered/read/failed). */
  ultima_entrega?: { status: string; erro: string | null; em: string } | null;
  agenda: { titulo: string; quando: string; status: string }[];
  propostas: { titulo: string; valor_centavos: number; status: string; em: string | null }[];
};

/** Busca o contato no ZapFlow (pelo lead que originou o cliente, pelo CPF/CNPJ ou pelo telefone). null = não achou ou ZapFlow fora. */
export async function contatoNoZapflow(db: DB, c: { id: number; documento: string | null; telefone: string | null }, f: Fetcher = fetch):
  Promise<{ contato: ContatoZapflow | null; erro: string | null; conectado: boolean }> {
  const sis = sistemaZapflow(db);
  if (!sis) return { contato: null, erro: null, conectado: false };
  const lead = db.prepare(`SELECT contato_id FROM leads_zapflow WHERE cliente_id = ? AND situacao = 'cadastrado' ORDER BY criado_em DESC LIMIT 1`).get(c.id) as { contato_id: string } | undefined;
  const q = new URLSearchParams();
  if (lead) q.set("id", lead.contato_id);
  if (c.documento) q.set("doc", c.documento);
  if (c.telefone) q.set("tel", c.telefone);
  if (![...q.keys()].length) return { contato: null, erro: null, conectado: true };
  const base = sis.api_url!.includes("{recurso}") ? sis.api_url!.replace("{recurso}", "contato") : `${sis.api_url!.replace(/\/+$/, "")}/central/contato`;
  try {
    const res = await f(`${base}${base.includes("?") ? "&" : "?"}${q}`, {
      headers: { Authorization: `Bearer ${sis.api_token ?? ""}`, Accept: "application/json" }, signal: AbortSignal.timeout(8000),
    });
    if (res.status === 404) return { contato: null, erro: null, conectado: true };
    if (!res.ok) return { contato: null, erro: `O ZapFlow respondeu ${res.status}.`, conectado: true };
    const j = (await res.json()) as { data?: ContatoZapflow };
    return { contato: j.data ?? null, erro: null, conectado: true };
  } catch (e) {
    return { contato: null, erro: (e as Error).message, conectado: true };
  }
}
