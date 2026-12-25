import type { DatabaseSync } from "node:sqlite";
import { valorMensal, plural } from "./util.ts";
import { canalDe, nomeCanal } from "./whatsapp/canais.ts";
import { indiceClientes, leadDoContato, type Contato } from "./whatsapp/contatos.ts";

/**
 * Relatório de origem dos clientes: de qual canal vêm os contatos que fecham e quanto de receita mensal cada canal trouxe.
 * Lê o funil do WhatsApp da Central ("De onde veio") e as assinaturas dos que viraram cliente. Só leitura.
 */

type DB = DatabaseSync;
export { CANAIS, nomeCanal } from "./whatsapp/canais.ts";

export type LeadOrigem = {
  id: string; canal: string; campanha: string | null; etapa: string; criado_em: string | null; fechado_em: string | null; valor_centavos: number;
  /** cliente que este contato virou */ cliente_id: number | null;
};

/** Contatos do funil criados no período (`de`: AAAA-MM-DD; null = todos). Quem já era cliente antes de escrever não é venda e fica de fora. */
export function buscarOrigens(db: DB, de: string | null, ate: string | null = null): LeadOrigem[] {
  const ix = indiceClientes(db);
  const cadastrados = new Set((db.prepare(`SELECT contato_id FROM leads_zapflow WHERE situacao = 'cadastrado'`).all() as { contato_id: string }[]).map((r) => r.contato_id));
  return (db.prepare(`SELECT * FROM wa_contatos WHERE tipo <> 'ignorado' AND (? IS NULL OR substr(criado_em, 1, 10) >= ?) AND (? IS NULL OR substr(criado_em, 1, 10) <= ?)`).all(de, de, ate, ate) as Contato[])
    .filter((c) => c.tipo === "novo" || c.etapa !== "novo" && c.etapa !== "conversa" || cadastrados.has(leadDoContato(c.id)) || (c.tipo === "cliente" && Boolean(c.origem)))
    .map((c) => ({ id: leadDoContato(c.id), canal: c.origem_canal ?? canalDe({ fonte: c.origem }), campanha: c.origem_campanha, etapa: c.etapa, criado_em: c.criado_em, fechado_em: c.fechado_em,
      valor_centavos: c.valor_centavos, cliente_id: c.tipo === "cliente" || c.cliente_id ? ix.doContato(c)?.id ?? c.cliente_id : null }));
}

export type LinhaOrigem = {
  chave: string; canal: string; campanha?: string | null;
  leads: number; avancaram: number; fechados: number; perdidos: number;
  cadastrados: number; receitaMensal: number; receitaEstimada: number; diasAteFechar: number | null;
};

const AVANCOU = new Set(["proposta", "fechado"]);

function agrupar(leads: LeadOrigem[], chave: (l: LeadOrigem) => string, receita: (cliente: number) => number) {
  const g = new Map<string, LinhaOrigem & { _dias: number[]; _clientes: Set<number> }>();
  for (const l of leads) {
    const k = chave(l);
    const x = g.get(k) ?? { chave: k, canal: l.canal, campanha: l.campanha, leads: 0, avancaram: 0, fechados: 0, perdidos: 0, cadastrados: 0, receitaMensal: 0, receitaEstimada: 0, diasAteFechar: null, _dias: [], _clientes: new Set<number>() };
    x.leads++;
    if (AVANCOU.has(l.etapa)) x.avancaram++;
    if (l.etapa === "perdido") x.perdidos++;
    if (l.etapa === "fechado" || l.cliente_id) {
      x.fechados++;
      // cadastrado aqui: conta a assinatura ativa (0 se já cancelou), uma vez por cliente; ainda não cadastrado: valor combinado no funil
      if (l.cliente_id) { x.cadastrados++; if (!x._clientes.has(l.cliente_id)) { x._clientes.add(l.cliente_id); x.receitaMensal += receita(l.cliente_id); } }
      else x.receitaEstimada += l.valor_centavos;
      if (l.criado_em && l.fechado_em) x._dias.push(Math.max(0, Math.round((Date.parse(l.fechado_em) - Date.parse(l.criado_em)) / 86400000)));
    }
    g.set(k, x);
  }
  return [...g.values()].map(({ _dias, _clientes, ...x }) => ({
    ...x, diasAteFechar: _dias.length ? Math.round(_dias.reduce((a, b) => a + b, 0) / _dias.length) : null,
  }));
}

export function montarRelatorio(db: DB, leads: LeadOrigem[]) {
  const q = db.prepare(`SELECT valor_centavos, ciclo FROM assinaturas WHERE cliente_id = ? AND status = 'ativa'`);
  const receita = (cliente: number) => (q.all(cliente) as { valor_centavos: number; ciclo: string }[]).reduce((t, a) => t + valorMensal(a), 0);
  const ordem = (a: LinhaOrigem, b: LinhaOrigem) => b.receitaMensal - a.receitaMensal || b.fechados - a.fechados || b.leads - a.leads;
  const canais = agrupar(leads, (l) => l.canal, receita).sort(ordem);
  const campanhas = agrupar(leads.filter((l) => l.campanha), (l) => `${l.canal}|${l.campanha}`, receita).sort(ordem);
  const total = canais.reduce((t, c) => ({
    leads: t.leads + c.leads, avancaram: t.avancaram + c.avancaram, fechados: t.fechados + c.fechados, perdidos: t.perdidos + c.perdidos,
    cadastrados: t.cadastrados + c.cadastrados, receitaMensal: t.receitaMensal + c.receitaMensal, receitaEstimada: t.receitaEstimada + c.receitaEstimada,
  }), { leads: 0, avancaram: 0, fechados: 0, perdidos: 0, cadastrados: 0, receitaMensal: 0, receitaEstimada: 0 });
  return { canais, campanhas, total, semOrigem: canais.find((c) => c.canal === "direct")?.leads ?? 0 };
}

/** Frases curtas tiradas só dos números (sem adivinhar causa). */
export function leituras(r: ReturnType<typeof montarRelatorio>): string[] {
  const out: string[] = [];
  const comOrigem = r.canais.filter((c) => c.canal !== "direct");
  const maisReceita = comOrigem.filter((c) => c.receitaMensal > 0)[0];
  if (maisReceita) out.push(`${nomeCanal(maisReceita.canal)} é o canal que mais trouxe receita mensal no período.`);
  const conv = comOrigem.filter((c) => c.leads >= 5 && c.fechados > 0).sort((a, b) => b.fechados / b.leads - a.fechados / a.leads)[0];
  if (conv) out.push(`${nomeCanal(conv.canal)} tem a maior conversão de lead em cliente (${Math.round((conv.fechados / conv.leads) * 100)}%, com pelo menos 5 leads).`);
  if (r.total.leads && r.semOrigem / r.total.leads >= 0.3)
    out.push(`${Math.round((r.semOrigem / r.total.leads) * 100)}% dos contatos estão sem origem. Preencha “De onde veio” na conversa para medir melhor.`);
  const semCadastro = r.total.fechados - r.total.cadastrados;
  if (semCadastro > 0) out.push(`${plural(semCadastro, "lead fechado")} ainda sem assinatura aqui: a receita entra como estimativa (valor combinado no funil) até o cadastro em “Fechados”.`);
  return out;
}
