import type { DatabaseSync } from "node:sqlite";
import type { Fetcher } from "./integracoes.ts";
import { sistemaZapflow } from "./fechados.ts";
import { valorMensal } from "./util.ts";

/**
 * Relatório de origem dos clientes: de qual canal vêm os leads que fecham e quanto de receita mensal cada canal trouxe.
 * Lê do ZapFlow a origem de cada lead (primeiro toque) e o gasto com anúncios; junta com os clientes cadastrados aqui
 * a partir dos fechados (tela "Fechados no ZapFlow"). Só leitura: não altera nada em nenhum dos dois.
 */

type DB = DatabaseSync;

export const CANAIS: Record<string, string> = {
  google_ads: "Google Ads", google_organic: "Google (orgânico)", meta_ads: "Meta Ads (Face/Insta)", instagram: "Instagram (orgânico)",
  facebook: "Facebook (orgânico)", tiktok: "TikTok", youtube: "YouTube", referral: "Indicação / parceria", email: "E-mail",
  site: "Site", other: "Outros", direct: "Sem origem registrada",
};
export const nomeCanal = (c: string) => CANAIS[c] ?? c;

export type LeadOrigem = {
  id: string; canal: string; fonte: string | null; meio: string | null; campanha: string | null;
  etapa: string; criado_em: string | null; fechado_em: string | null; valor_centavos: number;
};
export type DadosOrigem = { leads: LeadOrigem[]; gastos: { canal: string; gasto_centavos: number }[] };

export async function buscarOrigens(db: DB, de: string | null, f: Fetcher = fetch): Promise<DadosOrigem> {
  const sis = sistemaZapflow(db);
  if (!sis) throw new Error("ZapFlow não conectado: configure a URL e o token em Integrações.");
  const base = sis.api_url!.includes("{recurso}") ? sis.api_url!.replace("{recurso}", "origens") : `${sis.api_url!.replace(/\/+$/, "")}/central/origens`;
  const url = de ? `${base}${base.includes("?") ? "&" : "?"}de=${encodeURIComponent(de)}` : base;
  const res = await f(url, { headers: { Authorization: `Bearer ${sis.api_token ?? ""}`, Accept: "application/json" }, signal: AbortSignal.timeout(20000) });
  if (res.status === 404) throw new Error("Esta versão do ZapFlow não tem o relatório de origem. Atualize o ZapFlow.");
  if (!res.ok) throw new Error(`O ZapFlow respondeu ${res.status}.`);
  const json = (await res.json()) as { data?: DadosOrigem };
  const d = json.data;
  if (!d || !Array.isArray(d.leads)) throw new Error("Resposta do ZapFlow sem a lista de leads.");
  return { leads: d.leads, gastos: Array.isArray(d.gastos) ? d.gastos : [] };
}

export type LinhaOrigem = {
  chave: string; canal: string; campanha?: string | null;
  leads: number; avancaram: number; fechados: number; perdidos: number;
  cadastrados: number; receitaMensal: number; receitaEstimada: number; gasto: number; diasAteFechar: number | null;
};

const AVANCOU = new Set(["reuniao", "proposta", "fechado"]);

/** Receita mensal das assinaturas ativas de cada cliente que veio de um lead do ZapFlow. */
function receitaPorContato(db: DB): Map<string, number> {
  const rows = db.prepare(`
    SELECT l.contato_id, a.valor_centavos, a.ciclo FROM leads_zapflow l
    JOIN assinaturas a ON a.cliente_id = l.cliente_id AND a.status = 'ativa'
    WHERE l.situacao = 'cadastrado'`).all() as { contato_id: string; valor_centavos: number; ciclo: string }[];
  const m = new Map<string, number>();
  for (const r of rows) m.set(r.contato_id, (m.get(r.contato_id) ?? 0) + valorMensal(r));
  return m;
}

function agrupar(leads: LeadOrigem[], chave: (l: LeadOrigem) => string, receita: Map<string, number>, cadastrados: Set<string>) {
  const g = new Map<string, LinhaOrigem & { _dias: number[] }>();
  for (const l of leads) {
    const k = chave(l);
    const x = g.get(k) ?? { chave: k, canal: l.canal, campanha: l.campanha, leads: 0, avancaram: 0, fechados: 0, perdidos: 0,
      cadastrados: 0, receitaMensal: 0, receitaEstimada: 0, gasto: 0, diasAteFechar: null, _dias: [] };
    x.leads++;
    if (AVANCOU.has(l.etapa)) x.avancaram++;
    if (l.etapa === "perdido") x.perdidos++;
    if (l.etapa === "fechado" || cadastrados.has(l.id)) {
      x.fechados++;
      // cadastrado aqui: conta a assinatura ativa (0 se já cancelou); ainda não cadastrado: valor do negócio no ZapFlow
      if (cadastrados.has(l.id)) { x.cadastrados++; x.receitaMensal += receita.get(l.id) ?? 0; }
      else x.receitaEstimada += l.valor_centavos;
      if (l.criado_em && l.fechado_em) x._dias.push(Math.max(0, Math.round((Date.parse(l.fechado_em) - Date.parse(l.criado_em)) / 86400000)));
    }
    g.set(k, x);
  }
  return [...g.values()].map(({ _dias, ...x }) => ({
    ...x, diasAteFechar: _dias.length ? Math.round(_dias.reduce((a, b) => a + b, 0) / _dias.length) : null,
  }));
}

export function montarRelatorio(db: DB, dados: DadosOrigem) {
  const receita = receitaPorContato(db);
  const cadastrados = new Set((db.prepare(`SELECT contato_id FROM leads_zapflow WHERE situacao = 'cadastrado'`).all() as { contato_id: string }[]).map((r) => r.contato_id));
  const canais = agrupar(dados.leads, (l) => l.canal, receita, cadastrados);
  // canal que só gastou (sem nenhum lead) também aparece
  for (const g of dados.gastos) {
    if (!canais.some((c) => c.canal === g.canal) && g.gasto_centavos > 0) {
      canais.push({ chave: g.canal, canal: g.canal, leads: 0, avancaram: 0, fechados: 0, perdidos: 0, cadastrados: 0, receitaMensal: 0, receitaEstimada: 0, gasto: 0, diasAteFechar: null });
    }
  }
  for (const c of canais) c.gasto = dados.gastos.filter((g) => g.canal === c.canal).reduce((t, g) => t + g.gasto_centavos, 0);
  const ordem = (a: LinhaOrigem, b: LinhaOrigem) => b.receitaMensal - a.receitaMensal || b.fechados - a.fechados || b.leads - a.leads;
  canais.sort(ordem);
  const campanhas = agrupar(dados.leads.filter((l) => l.campanha), (l) => `${l.canal}|${l.campanha}`, receita, cadastrados).sort(ordem);

  const total = canais.reduce((t, c) => ({
    leads: t.leads + c.leads, avancaram: t.avancaram + c.avancaram, fechados: t.fechados + c.fechados, perdidos: t.perdidos + c.perdidos,
    cadastrados: t.cadastrados + c.cadastrados, receitaMensal: t.receitaMensal + c.receitaMensal, receitaEstimada: t.receitaEstimada + c.receitaEstimada, gasto: t.gasto + c.gasto,
  }), { leads: 0, avancaram: 0, fechados: 0, perdidos: 0, cadastrados: 0, receitaMensal: 0, receitaEstimada: 0, gasto: 0 });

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
  for (const c of r.canais.filter((x) => x.gasto > 0 && x.fechados === 0)) out.push(`${nomeCanal(c.canal)} teve gasto com anúncios e nenhum cliente fechado no período.`);
  if (r.total.leads && r.semOrigem / r.total.leads >= 0.3)
    out.push(`${Math.round((r.semOrigem / r.total.leads) * 100)}% dos leads estão sem origem registrada. Use os links rastreados do ZapFlow (Rastreamento) nos anúncios, no site e na bio para medir melhor.`);
  const semCadastro = r.total.fechados - r.total.cadastrados;
  if (semCadastro > 0) out.push(`${semCadastro} lead(s) fechado(s) ainda sem assinatura aqui: a receita deles entra como estimativa (valor do negócio no ZapFlow) até serem cadastrados em “Fechados no ZapFlow”.`);
  return out;
}
