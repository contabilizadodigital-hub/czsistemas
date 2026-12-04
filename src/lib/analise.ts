import type { DatabaseSync } from "node:sqlite";
import { naArea, naAreaOuGeral } from "./financeiro.ts";
import { diferencaMeses, hoje, valorMensal } from "./util.ts";

/**
 * Análises do escritório (só a área "escritorio"; o ZapFlow nunca entra aqui).
 * Pensadas para um escritório contábil pequeno: equilíbrio do mês, atrasos por idade,
 * concentração da carteira, regime tributário, entradas/saídas e rentabilidade por hora.
 */

type DB = DatabaseSync;
const n = (v: unknown) => Number(v ?? 0);

export const REGIMES: Record<string, string> = { mei: "MEI", sn: "Simples Nacional", lp: "Lucro Presumido", lr: "Lucro Real" };

/* ------------------------- ponto de equilíbrio ------------------------- */

export function equilibrio(db: DB, competencia: string) {
  const custos = n((db.prepare(`SELECT COALESCE(SUM(valor_centavos),0) v FROM despesas
    WHERE competencia = ? AND status != 'cancelada' AND ${naAreaOuGeral("escritorio")}`).get(competencia) as { v: number }).v);
  const fat = db.prepare(`SELECT COALESCE(SUM(CASE WHEN status != 'cancelada' THEN valor_centavos END),0) faturado,
      COALESCE(SUM(CASE WHEN status = 'paga' THEN valor_centavos END),0) recebido
    FROM faturas WHERE competencia = ? AND ${naArea("escritorio")}`).get(competencia) as { faturado: number; recebido: number };
  // dia em que o que entrou no caixa cobriu os custos do mês
  const pagos = db.prepare(`SELECT pago_em, valor_centavos FROM faturas
    WHERE status = 'paga' AND pago_em IS NOT NULL AND substr(pago_em,1,7) = ? AND ${naArea("escritorio")} ORDER BY pago_em`)
    .all(competencia) as { pago_em: string; valor_centavos: number }[];
  let acumulado = 0; let diaCoberto: string | null = null;
  for (const p of pagos) {
    acumulado += p.valor_centavos;
    if (!diaCoberto && custos > 0 && acumulado >= custos) diaCoberto = p.pago_em.slice(0, 10);
  }
  const faturado = n(fat.faturado), recebido = n(fat.recebido);
  return {
    custos, faturado, recebido,
    falta: Math.max(0, custos - faturado),
    margem: faturado ? (faturado - custos) / faturado : 0,
    cobertura: custos ? Math.min(1, recebido / custos) : 1,
    diaCoberto,
  };
}

/* ------------------------ inadimplência por idade ------------------------ */

export const FAIXAS = [
  { id: "1-15", nome: "1 a 15 dias", de: 1, ate: 15 },
  { id: "16-30", nome: "16 a 30 dias", de: 16, ate: 30 },
  { id: "31-60", nome: "31 a 60 dias", de: 31, ate: 60 },
  { id: "60+", nome: "Mais de 60 dias", de: 61, ate: 99999 },
];

export function inadimplenciaPorIdade(db: DB) {
  const d = hoje();
  const rows = db.prepare(`SELECT f.valor_centavos, f.vencimento, c.id cliente_id, c.nome FROM faturas f JOIN clientes c ON c.id = f.cliente_id
    WHERE f.status = 'pendente' AND f.vencimento < ? AND ${naArea("escritorio", "f.sistema_id")}`).all(d) as
    { valor_centavos: number; vencimento: string; cliente_id: number; nome: string }[];
  const dias = (v: string) => Math.round((Date.parse(d) - Date.parse(v)) / 86400000);
  const faixas = FAIXAS.map((f) => {
    const itens = rows.filter((r) => dias(r.vencimento) >= f.de && dias(r.vencimento) <= f.ate);
    return { ...f, valor: itens.reduce((t, r) => t + r.valor_centavos, 0), quantidade: itens.length };
  });
  const porCliente = new Map<number, { cliente_id: number; nome: string; valor: number; maisAntigo: string; faturas: number }>();
  for (const r of rows) {
    const x = porCliente.get(r.cliente_id) ?? { cliente_id: r.cliente_id, nome: r.nome, valor: 0, maisAntigo: r.vencimento, faturas: 0 };
    x.valor += r.valor_centavos; x.faturas++; if (r.vencimento < x.maisAntigo) x.maisAntigo = r.vencimento;
    porCliente.set(r.cliente_id, x);
  }
  const clientes = [...porCliente.values()].map((c) => ({ ...c, dias: dias(c.maisAntigo) })).sort((a, b) => b.dias - a.dias);
  return { faixas, clientes, total: rows.reduce((t, r) => t + r.valor_centavos, 0) };
}

/* ------------------- carteira: receita por cliente ------------------- */

type ClienteCarteira = {
  id: number; nome: string; regime: string | null; horas_mes: number | null;
  mensal: number; inicio: string | null; assinaturas: { id: number; inicio: string }[];
};

function carteira(db: DB): ClienteCarteira[] {
  const ass = db.prepare(`SELECT a.id, a.cliente_id, a.valor_centavos, a.ciclo, a.inicio FROM assinaturas a
    WHERE a.status = 'ativa' AND ${naArea("escritorio", "a.sistema_id")}`).all() as
    { id: number; cliente_id: number; valor_centavos: number; ciclo: string; inicio: string }[];
  const clientes = db.prepare(`SELECT id, nome, regime, horas_mes FROM clientes WHERE ativo = 1 AND ${naAreaOuGeral("escritorio", "sistema_origem_id")}`)
    .all() as { id: number; nome: string; regime: string | null; horas_mes: number | null }[];
  return clientes.map((c) => {
    const minhas = ass.filter((a) => a.cliente_id === c.id);
    const inicio = minhas.map((a) => a.inicio).sort()[0] ?? null;
    return { ...c, mensal: minhas.reduce((t, a) => t + valorMensal(a), 0), inicio, assinaturas: minhas.map((a) => ({ id: a.id, inicio: a.inicio })) };
  }).filter((c) => c.mensal > 0).sort((a, b) => b.mensal - a.mensal);
}

export function concentracao(db: DB) {
  const cs = carteira(db);
  const total = cs.reduce((t, c) => t + c.mensal, 0);
  const lista = cs.map((c) => ({ id: c.id, nome: c.nome, mensal: c.mensal, parte: total ? c.mensal / total : 0 }));
  const top1 = lista[0]?.parte ?? 0;
  const top3 = lista.slice(0, 3).reduce((t, c) => t + c.parte, 0);
  const alerta = top1 > 0.25 ? `${lista[0].nome} sozinho é ${Math.round(top1 * 100)}% da receita: perder esse cliente pesa muito no mês.`
    : top3 > 0.5 ? `Os 3 maiores clientes somam ${Math.round(top3 * 100)}% da receita: perder um deles pesa muito no mês.` : null;
  return { total, clientes: lista, top1, top3, alerta, media: lista.length ? Math.round(total / lista.length) : 0 };
}

export function carteiraPorRegime(db: DB) {
  const cs = carteira(db);
  const grupos = new Map<string, { regime: string; nome: string; clientes: number; mensal: number }>();
  for (const c of cs) {
    const k = c.regime && REGIMES[c.regime] ? c.regime : "nd";
    const g = grupos.get(k) ?? { regime: k, nome: REGIMES[k] ?? "Não informado", clientes: 0, mensal: 0 };
    g.clientes++; g.mensal += c.mensal; grupos.set(k, g);
  }
  return [...grupos.values()].sort((a, b) => b.mensal - a.mensal);
}

/* ---------------------- entradas e saídas de clientes ---------------------- */

export function movimento(db: DB, competencia: string) {
  const novos = db.prepare(`SELECT c.nome, a.valor_centavos, a.ciclo FROM assinaturas a JOIN clientes c ON c.id = a.cliente_id
    WHERE substr(a.inicio,1,7) = ? AND ${naArea("escritorio", "a.sistema_id")}`).all(competencia) as { nome: string; valor_centavos: number; ciclo: string }[];
  const saidas = db.prepare(`SELECT c.nome, a.valor_centavos, a.ciclo FROM assinaturas a JOIN clientes c ON c.id = a.cliente_id
    WHERE a.status = 'cancelada' AND substr(a.fim,1,7) = ? AND ${naArea("escritorio", "a.sistema_id")}`).all(competencia) as { nome: string; valor_centavos: number; ciclo: string }[];
  return {
    novos: novos.map((x) => ({ nome: x.nome, mensal: valorMensal(x) })),
    saidas: saidas.map((x) => ({ nome: x.nome, mensal: valorMensal(x) })),
  };
}

/* -------------------- rentabilidade e reajuste por cliente -------------------- */

/** Meses desde a última mudança de valor nas faturas das assinaturas do cliente (null = sem histórico). */
function mesesSemReajuste(db: DB, assinaturaIds: number[]): { meses: number; desde: string } | null {
  if (!assinaturaIds.length) return null;
  const ph = assinaturaIds.map(() => "?").join(",");
  const fat = db.prepare(`SELECT competencia, valor_centavos FROM faturas WHERE assinatura_id IN (${ph}) AND status != 'cancelada' ORDER BY competencia`)
    .all(...assinaturaIds) as { competencia: string; valor_centavos: number }[];
  if (!fat.length) return null;
  let desde = fat[0].competencia;
  for (let i = 1; i < fat.length; i++) if (fat[i].valor_centavos !== fat[i - 1].valor_centavos) desde = fat[i].competencia;
  return { meses: diferencaMeses(desde, hoje().slice(0, 7)), desde };
}

export function rentabilidade(db: DB, opts: { valorHoraMeta: number; indicePct: number; horasPadrao?: Record<string, number> }) {
  const cs = carteira(db);
  const total = cs.reduce((t, c) => t + c.mensal, 0);
  const linhas = cs.map((c) => {
    const proprias = c.horas_mes && c.horas_mes > 0 ? c.horas_mes : null;
    const padrao = c.regime ? opts.horasPadrao?.[c.regime] ?? 0 : 0;
    const horas = proprias ?? (padrao > 0 ? padrao : null);
    const porHora = horas ? Math.round(c.mensal / horas) : null;
    const semReajuste = mesesSemReajuste(db, c.assinaturas.map((a) => a.id));
    const meta = opts.valorHoraMeta > 0 && horas ? Math.round(opts.valorHoraMeta * 100 * horas) : null;
    return {
      id: c.id, nome: c.nome, regime: c.regime ? REGIMES[c.regime] ?? c.regime : null,
      mensal: c.mensal, parte: total ? c.mensal / total : 0, horas, porHora,
      horasProprias: proprias, horasEstimadas: !proprias && horas !== null, horasPadrao: padrao > 0 ? padrao : null,
      abaixoDaMeta: meta !== null && c.mensal < meta, honorarioMeta: meta,
      mesesDeCasa: c.inicio ? diferencaMeses(c.inicio, hoje()) : null,
      semReajuste,
      reajustar: semReajuste !== null && semReajuste.meses >= 12,
      sugerido: opts.indicePct > 0 ? Math.round(c.mensal * (1 + opts.indicePct / 100)) : null,
    };
  });
  const comHoras = linhas.filter((l) => l.horas);
  const horasTotal = comHoras.reduce((t, l) => t + (l.horas ?? 0), 0);
  return {
    linhas, total,
    horasTotal,
    porHoraMedio: horasTotal ? Math.round(comHoras.reduce((t, l) => t + l.mensal, 0) / horasTotal) : null,
    paraReajustar: linhas.filter((l) => l.reajustar).length,
    ganhoReajuste: opts.indicePct > 0 ? linhas.filter((l) => l.reajustar).reduce((t, l) => t + ((l.sugerido ?? l.mensal) - l.mensal), 0) : 0,
  };
}
