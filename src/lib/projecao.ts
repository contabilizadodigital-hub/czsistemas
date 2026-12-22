import type { DB } from "./db.ts";
import { ultimoSaldoExtrato } from "./conciliacao.ts";
import { CATEGORIA_RETIRADA, todasConfig, type Cenario } from "./config.ts";
import { naArea, naAreaOuGeral, saldoRealizado, type Assinatura, type DespesaRecorrente } from "./financeiro.ts";
import { valorNaCompetencia } from "./reajuste.ts";
import { cobraNoMes, dentroDoPeriodo, hoje, mesAtual, somarMeses, valorMensal, plural } from "./util.ts";

/**
 * Projeção de caixa do escritório (tela Análises › Projeção, Painel).
 * Só lê e calcula: nada é gravado, gerado ou enviado daqui.
 *
 * Cascata de cada mês:
 *   honorários previstos → (−) inadimplência → (−) imposto sobre o faturamento → (−) despesas → (−) retirada do dono = resultado
 */

const n = (v: unknown) => Number(v ?? 0);
const um = (v: number) => Math.round(v * 10) / 10;

/* ------------------------------------------------------------------ inadimplência (uma só, em toda a Central) */

/** Janela usada na inadimplência e nas premissas do histórico. */
export const MESES_INADIMPLENCIA = 6;

/**
 * Inadimplência: % dos honorários com vencimento nos últimos 6 meses que estão vencidos há mais de 5 dias, sem baixa.
 * É o mesmo número no diagnóstico, na previsão do mês e na Projeção.
 */
export function inadimplencia(db: DB, ref = hoje()): number {
  const r = db.prepare(`SELECT COALESCE(SUM(valor_centavos),0) tot,
      COALESCE(SUM(CASE WHEN status='pendente' AND vencimento < date(?, '-5 days') THEN valor_centavos END),0) atr
    FROM faturas WHERE status != 'cancelada' AND vencimento BETWEEN date(?, '-${MESES_INADIMPLENCIA} months') AND ? AND ${naArea("escritorio")}`)
    .get(ref, ref, ref) as { tot: number; atr: number };
  return n(r.tot) ? (n(r.atr) / n(r.tot)) * 100 : 0;
}

/* ------------------------------------------------------------------ premissas do histórico */

export type Historico = { meses: number; crescimento: number; churn: number; inadimplencia: number };

/**
 * Crescimento (assinaturas novas) e cancelamento, em % ao mês sobre a receita recorrente do começo de cada mês,
 * pelos últimos meses fechados (até 12). Meses do começo sem nenhuma assinatura não contam.
 */
export function premissasDoHistorico(db: DB, maxMeses = 12, ref = mesAtual()): Historico {
  const ass = db.prepare(`SELECT ciclo, valor_centavos, inicio, fim, status FROM assinaturas WHERE status IN ('ativa','cancelada') AND ${naArea("escritorio")}`)
    .all() as { ciclo: string; valor_centavos: number; inicio: string; fim: string | null; status: string }[];
  let meses = 0, base = 0, novos = 0, saidas = 0;
  for (let i = maxMeses; i >= 1; i--) {
    const m = somarMeses(ref, -i);
    let mrr = 0, nv = 0, sd = 0;
    for (const a of ass) {
      const ini = a.inicio.slice(0, 7), fim = a.fim ? a.fim.slice(0, 7) : null;
      const v = valorMensal(a);
      if (ini < m && (!fim || fim >= m)) mrr += v;
      if (ini === m) nv += v;
      if (a.status === "cancelada" && fim === m) sd += v;
    }
    if (!meses && !mrr && !nv) continue; // começo sem movimento
    meses++; base += mrr; novos += nv; saidas += sd;
  }
  return {
    meses,
    crescimento: base ? um((novos / base) * 100) : 0,
    churn: base ? um((saidas / base) * 100) : 0,
    inadimplencia: um(inadimplencia(db)),
  };
}

export type Cenarios = { pessimista: Cenario; base: Cenario; otimista: Cenario };
export type FonteCenarios = { modo: "historico" | "manual"; meses: number; motivo: string };

/** Mínimo de meses de histórico para o Base sair do histórico (abaixo disso, vale o valor fixo de Configurações). */
export const MIN_MESES_HISTORICO = 3;

/** Base pelo histórico real (ou fixo, se você escolher em Configurações); pessimista e otimista variam em torno dele. */
export function cenariosDaProjecao(db: DB): { cenarios: Cenarios; fonte: FonteCenarios; historico: Historico } {
  const cfg = todasConfig(db);
  const h = premissasDoHistorico(db);
  if (cfg.projecao_modo === "manual" || h.meses < MIN_MESES_HISTORICO) {
    return {
      cenarios: cfg.cenarios, historico: h,
      fonte: { modo: "manual", meses: h.meses, motivo: cfg.projecao_modo === "manual" ? "valores fixos de Configurações" : `só ${plural(h.meses, "mês")} de histórico: valores fixos de Configurações` },
    };
  }
  const base: Cenario = { crescimento: h.crescimento, churn: h.churn, inadimplencia: h.inadimplencia, reajusteDespesas: cfg.cenarios.base.reajusteDespesas };
  const v = Math.min(100, Math.max(0, cfg.projecao_variacao_pct)) / 100;
  const mais = (x: number) => um(x * (1 + v)), menos = (x: number) => um(Math.max(0, x * (1 - v)));
  return {
    historico: h,
    fonte: { modo: "historico", meses: h.meses, motivo: `baseado em ${plural(h.meses, "mês")} reais` },
    cenarios: {
      base,
      pessimista: { crescimento: menos(base.crescimento), churn: mais(base.churn), inadimplencia: mais(base.inadimplencia), reajusteDespesas: mais(base.reajusteDespesas) },
      otimista: { crescimento: mais(base.crescimento), churn: menos(base.churn), inadimplencia: menos(base.inadimplencia), reajusteDespesas: menos(base.reajusteDespesas) },
    },
  };
}

/* ------------------------------------------------------------------ saldo de hoje */

export type SaldoBanco = { valor: number; fonte: "inter" | "extrato"; data: string; detalhe: string };

/**
 * Saldo de hoje: o do banco quando houver (consulta ao Inter ou saldo final do último extrato importado, o mais recente),
 * senão o da Central (tudo recebido − tudo pago já registrado).
 */
export function saldoDeHoje(db: DB): { central: number; banco: SaldoBanco | null; valor: number; diferenca: number } {
  const central = saldoRealizado(db);
  const cfg = todasConfig(db);
  const op: SaldoBanco[] = [];
  if (cfg.saldo_inter) {
    const d = cfg.saldo_inter.data_referencia ?? cfg.saldo_inter.consultado_em.slice(0, 10);
    op.push({ valor: cfg.saldo_inter.valor_centavos, fonte: "inter", data: d, detalhe: "consulta ao Banco Inter" });
  }
  const ex = ultimoSaldoExtrato(db);
  if (ex) op.push({ valor: ex.centavos, fonte: "extrato", data: ex.data, detalhe: `extrato ${ex.arquivo ?? "importado"}` });
  op.sort((a, b) => (a.data < b.data ? 1 : a.data > b.data ? -1 : a.fonte === "inter" ? -1 : 1));
  const banco = op[0] ?? null;
  return { central, banco, valor: banco ? banco.valor : central, diferenca: banco ? banco.valor - central : 0 };
}

/* ------------------------------------------------------------------ lançamentos anuais */

export type LancamentoAnual = { id: number; tipo: "receita" | "despesa"; descricao: string; categoria: string | null; mes: number; valor_centavos: number; ativo: number };

export function lancamentosAnuais(db: DB): LancamentoAnual[] {
  return db.prepare(`SELECT id, tipo, descricao, categoria, mes, valor_centavos, ativo FROM lancamentos_anuais ORDER BY mes, tipo, descricao`).all() as unknown as LancamentoAnual[];
}

/* ------------------------------------------------------------------ projeção */

export type PremissasProjecao = Cenario & {
  meses: number;
  saldoInicial: number;   // centavos
  imposto: number;        // % sobre os honorários faturados
  retirada: number;       // centavos por mês (0 = usa as despesas da categoria Retirada/pró-labore)
  inicio?: string;        // competência inicial (padrão: mês atual)
  semRetirada?: boolean;  // projeta sem nenhuma retirada (cálculo da retirada possível)
};

export type MesProjetado = {
  competencia: string;
  recorrentes: number;     // assinaturas (com crescimento e cancelamentos) ou faturas em aberto, no 1º mês
  previstasSemFatura: number; // 1º mês: assinaturas ativas que ainda não têm fatura gerada
  qtdSemFatura: number;
  avulsas: number;         // faturas avulsas em aberto
  receitasAnuais: number;  // receitas anuais/sazonais previstas
  honorarios: number;      // soma das entradas brutas
  inadimplencia: number;
  imposto: number;
  despesas: number;        // recorrentes + a pagar + anuais (sem Impostos quando o imposto vem da alíquota, e sem a retirada)
  despesasAnuais: number;
  retirada: number;        // a planejada em Configurações ou, se não houver, as despesas da categoria Retirada/pró-labore
  resultado: number;
  saldo: number;
};

const doMes = (c: string) => Number(c.slice(5, 7));

export function projetarCaixa(db: DB, p: PremissasProjecao): MesProjetado[] {
  const ini = p.inicio ?? mesAtual();
  const ass = db.prepare(`SELECT * FROM assinaturas WHERE status = 'ativa' AND ${naArea("escritorio")}`).all() as unknown as Assinatura[];
  const recsTodas = db.prepare(`SELECT * FROM despesas_recorrentes WHERE ativa = 1 AND ${naAreaOuGeral("escritorio")}`).all() as unknown as DespesaRecorrente[];
  // imposto pela alíquota: tira a categoria "Impostos" das despesas para não contar duas vezes
  const contaCategoria = (c: string | null) => !(p.imposto > 0 && c === "Impostos");
  // retirada do dono: nunca entra em "despesas"; vai para a linha Retirada (só uma vez)
  const ehRet = (c: string | null) => c === CATEGORIA_RETIRADA;
  const recs = recsTodas.filter((r) => contaCategoria(r.categoria) && !ehRet(r.categoria));
  const recsRet = recsTodas.filter((r) => ehRet(r.categoria));
  const fatPend = db.prepare(`SELECT assinatura_id, competencia, substr(vencimento,1,7) AS mv, valor_centavos FROM faturas WHERE status = 'pendente' AND ${naArea("escritorio")}`)
    .all() as { assinatura_id: number | null; competencia: string; mv: string; valor_centavos: number }[];
  const despPendTodas = (db.prepare(`SELECT recorrente_id, categoria, competencia, substr(vencimento,1,7) AS mv, valor_centavos FROM despesas WHERE status = 'a_pagar' AND ${naAreaOuGeral("escritorio")}`)
    .all() as { recorrente_id: number | null; categoria: string; competencia: string; mv: string; valor_centavos: number }[]).filter((d) => contaCategoria(d.categoria));
  const despPend = despPendTodas.filter((d) => !ehRet(d.categoria));
  const pendRet = despPendTodas.filter((d) => ehRet(d.categoria));
  const comFatura = new Set((db.prepare(`SELECT assinatura_id FROM faturas WHERE competencia = ? AND assinatura_id IS NOT NULL`).all(ini) as { assinatura_id: number }[]).map((r) => r.assinatura_id));
  const despLancadas = new Set((db.prepare(`SELECT recorrente_id FROM despesas WHERE competencia = ? AND recorrente_id IS NOT NULL`).all(ini) as { recorrente_id: number }[]).map((r) => r.recorrente_id));
  const anuais = lancamentosAnuais(db).filter((a) => a.ativo && (a.tipo === "receita" || (contaCategoria(a.categoria) && !ehRet(a.categoria))));
  // quando o lançamento anual já foi lançado de verdade no mês (mesma descrição), o real substitui o previsto
  const jaLancado = (tipo: "receita" | "despesa", c: string, desc: string) => {
    const t = tipo === "receita" ? "faturas" : "despesas";
    const r = db.prepare(`SELECT 1 FROM ${t} WHERE competencia = ? AND status != 'cancelada' AND lower(trim(descricao)) = lower(trim(?)) LIMIT 1`).get(c, desc);
    return Boolean(r);
  };

  const fator = (1 + p.crescimento / 100) * (1 - p.churn / 100);
  const linhas: MesProjetado[] = [];
  let saldo = p.saldoInicial;
  for (let i = 0; i < p.meses; i++) {
    const c = somarMeses(ini, i);
    let recorrentes = 0, previstasSemFatura = 0, qtdSemFatura = 0, avulsas = 0, despesas = 0, retCat = 0;
    if (i === 0) {
      // o que já está faturado e em aberto (inclusive atrasado) + assinaturas ativas sem fatura gerada neste mês
      for (const f of fatPend) {
        if (f.assinatura_id === null) { if (f.mv <= c) avulsas += n(f.valor_centavos); }
        else if (f.competencia <= c) recorrentes += n(f.valor_centavos);
      }
      for (const a of ass) {
        if (!cobraNoMes(a, c) || comFatura.has(a.id)) continue;
        previstasSemFatura += valorNaCompetencia(db, a, c);
        qtdSemFatura++;
      }
      for (const d of despPend) if (d.competencia <= c || (d.recorrente_id === null && d.mv <= c)) despesas += n(d.valor_centavos);
      for (const r of recs) if (dentroDoPeriodo(r.inicio, r.fim, c) && !despLancadas.has(r.id)) despesas += n(r.valor_centavos);
      for (const d of pendRet) if (d.competencia <= c || (d.recorrente_id === null && d.mv <= c)) retCat += n(d.valor_centavos);
      for (const r of recsRet) if (dentroDoPeriodo(r.inicio, r.fim, c) && !despLancadas.has(r.id)) retCat += n(r.valor_centavos);
    } else {
      const mult = Math.pow(fator, i);
      for (const a of ass) if (cobraNoMes(a, c)) recorrentes += Math.round(valorNaCompetencia(db, a, c) * mult);
      for (const f of fatPend) if (f.assinatura_id === null && f.mv === c) avulsas += n(f.valor_centavos);
      const multDesp = Math.pow(1 + p.reajusteDespesas / 100, i);
      for (const r of recs) if (dentroDoPeriodo(r.inicio, r.fim, c)) despesas += Math.round(n(r.valor_centavos) * multDesp);
      for (const d of despPend) if (d.recorrente_id === null && d.mv === c && d.competencia > ini) despesas += n(d.valor_centavos);
      for (const r of recsRet) if (dentroDoPeriodo(r.inicio, r.fim, c)) retCat += n(r.valor_centavos);
      for (const d of pendRet) if (d.recorrente_id === null && d.mv === c && d.competencia > ini) retCat += n(d.valor_centavos);
    }
    let receitasAnuais = 0, despesasAnuais = 0;
    for (const a of anuais) {
      if (a.mes !== doMes(c) || jaLancado(a.tipo, c, a.descricao)) continue;
      if (a.tipo === "receita") receitasAnuais += a.valor_centavos; else despesasAnuais += a.valor_centavos;
    }
    despesas += despesasAnuais;
    const honorarios = recorrentes + previstasSemFatura + avulsas + receitasAnuais;
    const inad = Math.round(honorarios * (p.inadimplencia / 100));
    const imposto = Math.round(honorarios * (p.imposto / 100));
    // planejada em Configurações vale no lugar da lançada como despesa (nunca as duas)
    const retirada = p.semRetirada ? 0 : p.retirada > 0 ? p.retirada : retCat;
    const resultado = honorarios - inad - imposto - despesas - retirada;
    saldo += resultado;
    linhas.push({
      competencia: c, recorrentes, previstasSemFatura, qtdSemFatura, avulsas, receitasAnuais, honorarios,
      inadimplencia: inad, imposto, despesas, despesasAnuais, retirada, resultado, saldo,
    });
  }
  return linhas;
}

/** Despesa fixa mensal: despesas recorrentes ativas hoje, sem a retirada do dono (base da reserva mínima). */
export function despesaFixaMensal(db: DB, ref = mesAtual()): number {
  return (db.prepare(`SELECT valor_centavos, inicio, fim FROM despesas_recorrentes WHERE ativa = 1 AND COALESCE(categoria,'') != ? AND ${naAreaOuGeral("escritorio")}`)
    .all(CATEGORIA_RETIRADA) as { valor_centavos: number; inicio: string; fim: string | null }[])
    .filter((r) => dentroDoPeriodo(r.inicio, r.fim, ref)).reduce((t, r) => t + n(r.valor_centavos), 0);
}

/**
 * Quanto dá para retirar por mês, todo mês, sem o saldo ficar abaixo da reserva em nenhum mês.
 * Recebe a projeção SEM retirada: com retirada R, o saldo do mês i cai R × (i + 1).
 */
export function retiradaPossivel(semRetirada: MesProjetado[], reserva: number): number {
  if (!semRetirada.length) return 0;
  const r = Math.min(...semRetirada.map((l, i) => (l.saldo - reserva) / (i + 1)));
  return Math.max(0, Math.floor(r / 100) * 100); // em reais inteiros
}

export type ResumoProjecao = {
  premissas: PremissasProjecao;
  cenario: keyof Cenarios;
  cenarios: Cenarios;
  fonte: FonteCenarios;
  historico: Historico;
  saldo: ReturnType<typeof saldoDeHoje>;
  linhas: MesProjetado[];
  reserva: number;
  despesaFixa: number;
  retiradaPossivel: number;
  menor: { valor: number; competencia: string };
  final: number;
  abaixoReserva: MesProjetado | null;
  negativo: MesProjetado | null;
  /** retirada planejada em Configurações E despesa recorrente na categoria Retirada: a Projeção usa só a planejada */
  retiradaDupla: { planejada: number; lancada: number } | null;
};

/** Tudo o que a Projeção e o Painel mostram, num cálculo só. `ajustes` = premissas mudadas na tela (não são salvas). */
export function resumoProjecao(db: DB, cenario: keyof Cenarios = "base", ajustes: Partial<PremissasProjecao> = {}): ResumoProjecao {
  const cfg = todasConfig(db);
  const { cenarios, fonte, historico } = cenariosDaProjecao(db);
  const saldo = saldoDeHoje(db);
  const premissas: PremissasProjecao = {
    meses: 12, saldoInicial: saldo.valor, imposto: cfg.aliquota_imposto || 0, retirada: cfg.retirada_mensal || 0,
    ...cenarios[cenario], ...ajustes,
  };
  premissas.meses = Math.min(36, Math.max(1, Math.round(premissas.meses)));
  const linhas = projetarCaixa(db, premissas);
  const semRetirada = linhas.some((l) => l.retirada) ? projetarCaixa(db, { ...premissas, semRetirada: true }) : linhas;
  const lancada = (db.prepare(`SELECT valor_centavos, inicio, fim FROM despesas_recorrentes WHERE ativa = 1 AND categoria = ? AND ${naAreaOuGeral("escritorio")}`)
    .all(CATEGORIA_RETIRADA) as { valor_centavos: number; inicio: string; fim: string | null }[])
    .filter((r) => dentroDoPeriodo(r.inicio, r.fim, mesAtual())).reduce((t, r) => t + n(r.valor_centavos), 0);
  const despesaFixa = despesaFixaMensal(db);
  const reserva = Math.round(Math.max(0, cfg.reserva_meses) * despesaFixa);
  const menorL = linhas.reduce((m, l) => (l.saldo < m.saldo ? l : m), linhas[0]);
  return {
    premissas, cenario, cenarios, fonte, historico, saldo, linhas, reserva, despesaFixa,
    retiradaPossivel: retiradaPossivel(semRetirada, reserva),
    menor: { valor: menorL.saldo, competencia: menorL.competencia },
    final: linhas.at(-1)!.saldo,
    abaixoReserva: reserva > 0 ? linhas.find((l) => l.saldo < reserva) ?? null : null,
    negativo: linhas.find((l) => l.saldo < 0) ?? null,
    retiradaDupla: premissas.retirada > 0 && lancada > 0 ? { planejada: premissas.retirada, lancada } : null,
  };
}

/* ------------------------------------------------------------------ DRE simples */

export type BaseDre = "caixa" | "competencia";
/** resultado = operacional (receita − despesas, sem a retirada); aposRetirada = resultado − retirada do dono. */
export type MesDre = {
  honorarios: number; avulsos: number; receita: number; categorias: Record<string, number>; despesas: number; resultado: number;
  retirada: number; aposRetirada: number;
};

/** DRE do mês: por caixa (pelo dia do pagamento) ou por competência (pelo mês de referência). */
export function dreDoMes(db: DB, c: string, base: BaseDre): MesDre {
  const fat = base === "caixa"
    ? `status = 'paga' AND substr(COALESCE(pago_em, vencimento),1,7) = ?`
    : `status != 'cancelada' AND competencia = ?`;
  const desp = base === "caixa"
    ? `status = 'paga' AND substr(COALESCE(pago_em, vencimento),1,7) = ?`
    : `status != 'cancelada' AND competencia = ?`;
  const f = db.prepare(`SELECT COALESCE(SUM(CASE WHEN assinatura_id IS NOT NULL THEN valor_centavos END),0) h,
      COALESCE(SUM(CASE WHEN assinatura_id IS NULL THEN valor_centavos END),0) a FROM faturas WHERE ${fat} AND ${naArea("escritorio")}`).get(c) as { h: number; a: number };
  const cats = db.prepare(`SELECT categoria, SUM(valor_centavos) v FROM despesas WHERE ${desp} AND ${naAreaOuGeral("escritorio")} GROUP BY categoria`).all(c) as { categoria: string; v: number }[];
  const categorias: Record<string, number> = {};
  let retirada = 0;
  for (const r of cats) {
    if (r.categoria === CATEGORIA_RETIRADA) retirada += n(r.v);
    else categorias[r.categoria] = n(r.v);
  }
  const despesas = Object.values(categorias).reduce((t, v) => t + v, 0);
  const receita = n(f.h) + n(f.a);
  const resultado = receita - despesas;
  return { honorarios: n(f.h), avulsos: n(f.a), receita, categorias, despesas, resultado, retirada, aposRetirada: resultado - retirada };
}

/** O mês, o anterior e a média dos 3 meses antes dele. */
export function dreComparativo(db: DB, c: string, base: BaseDre) {
  const atual = dreDoMes(db, c, base);
  const anterior = dreDoMes(db, somarMeses(c, -1), base);
  const tres = [1, 2, 3].map((i) => dreDoMes(db, somarMeses(c, -i), base));
  const med = (f: (m: MesDre) => number) => Math.round(tres.reduce((t, m) => t + f(m), 0) / 3);
  const nomes = [...new Set([atual, anterior, ...tres].flatMap((m) => Object.keys(m.categorias)))].sort((a, b) => (atual.categorias[b] ?? 0) - (atual.categorias[a] ?? 0));
  const media: MesDre = {
    honorarios: med((m) => m.honorarios), avulsos: med((m) => m.avulsos), receita: med((m) => m.receita),
    categorias: Object.fromEntries(nomes.map((k) => [k, med((m) => m.categorias[k] ?? 0)])), despesas: med((m) => m.despesas), resultado: med((m) => m.resultado),
    retirada: med((m) => m.retirada), aposRetirada: med((m) => m.aposRetirada),
  };
  return { atual, anterior, media, categorias: nomes };
}
