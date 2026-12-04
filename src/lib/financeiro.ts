import type { DB } from "./db.ts";
import { valorNaCompetencia } from "./reajuste.ts";
import { transacao } from "./db.ts";
import {
  cobraNoMes, dentroDoPeriodo, hoje, somarMeses, valorMensal, vencimentoNoMes,
} from "./util.ts";

export type Assinatura = {
  id: number; cliente_id: number; sistema_id: number; plano: string; valor_centavos: number;
  ciclo: string; dia_vencimento: number; inicio: string; fim: string | null; status: string;
};
export type DespesaRecorrente = {
  id: number; sistema_id: number | null; categoria: string; descricao: string; fornecedor: string | null;
  valor_centavos: number; dia_vencimento: number; inicio: string; fim: string | null; ativa: number;
};
export type Sistema = {
  id: number; slug: string; nome: string; status: string; descricao: string | null; cor: string;
  app_url: string | null; sso: number; sso_endpoint: string | null; area: string; api_url: string | null; api_token: string | null; webhook_secret: string | null; ultima_sync: string | null;
};

const n = (v: unknown) => Number(v ?? 0);

/**
 * A Central separa o ESCRITÓRIO (Portal, Contábil, Minhas Finanças e lançamentos gerais) do ZAPFLOW.
 * Todas as telas do escritório usam area = "escritorio"; o Dashboard ZapFlow usa area = "zapflow".
 * Lançamentos sem sistema (despesas gerais, clientes cadastrados à mão) são do escritório.
 */
export type Area = "escritorio" | "zapflow";
const SIS = (area: Area) => `(SELECT id FROM sistemas WHERE area = '${area === "zapflow" ? "zapflow" : "escritorio"}')`;
/** filtro para tabelas cujo sistema_id é obrigatório (faturas, assinaturas) */
export const naArea = (area: Area, col = "sistema_id") => `${col} IN ${SIS(area)}`;
/** filtro para tabelas em que sistema vazio = geral do escritório (despesas, recorrentes, clientes) */
export const naAreaOuGeral = (area: Area, col = "sistema_id") =>
  area === "escritorio" ? `(${col} IS NULL OR ${col} IN ${SIS(area)})` : `${col} IN ${SIS(area)}`;

/* ------------------------------------------------------------------ */
/* Geração mensal                                                       */
/* ------------------------------------------------------------------ */

/** Cria as faturas da competência a partir das assinaturas ativas. Idempotente. */
export function gerarFaturasDoMes(db: DB, competencia: string): number {
  // só o escritório: o ZapFlow gera as próprias cobranças
  const ass = db.prepare(
    `SELECT a.*, s.nome AS sistema_nome FROM assinaturas a JOIN sistemas s ON s.id = a.sistema_id WHERE s.area = 'escritorio'`
  ).all() as unknown as (Assinatura & { sistema_nome: string })[];
  const ins = db.prepare(
    `INSERT OR IGNORE INTO faturas
      (cliente_id, sistema_id, assinatura_id, descricao, competencia, valor_centavos, vencimento)
     VALUES (?, ?, ?, ?, ?, ?, ?)`
  );
  let criadas = 0;
  transacao(db, () => {
    for (const a of ass) {
      if (!cobraNoMes(a, competencia)) continue;
      const r = ins.run(
        a.cliente_id, a.sistema_id, a.id, `${a.sistema_nome} — ${a.plano}`,
        competencia, valorNaCompetencia(db, a, competencia), vencimentoNoMes(competencia, a.dia_vencimento)
      );
      criadas += Number(r.changes);
    }
  });
  return criadas;
}

/** Lança as despesas recorrentes da competência. Idempotente. */
export function lancarDespesasDoMes(db: DB, competencia: string): number {
  const recs = db.prepare(`SELECT * FROM despesas_recorrentes WHERE ativa = 1 AND ${naAreaOuGeral("escritorio")}`).all() as unknown as DespesaRecorrente[];
  const ins = db.prepare(
    `INSERT OR IGNORE INTO despesas
      (sistema_id, recorrente_id, categoria, descricao, fornecedor, competencia, valor_centavos, vencimento)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?)`
  );
  let criadas = 0;
  transacao(db, () => {
    for (const r of recs) {
      if (!dentroDoPeriodo(r.inicio, r.fim, competencia)) continue;
      const res = ins.run(
        r.sistema_id, r.id, r.categoria, r.descricao, r.fornecedor, competencia,
        r.valor_centavos, vencimentoNoMes(competencia, r.dia_vencimento)
      );
      criadas += Number(res.changes);
    }
  });
  return criadas;
}

/* ------------------------------------------------------------------ */
/* Indicadores                                                          */
/* ------------------------------------------------------------------ */

export function mrrPorSistema(db: DB, area: Area = "escritorio") {
  const sistemas = db.prepare(`SELECT * FROM sistemas WHERE area = ? ORDER BY id`).all(area) as unknown as Sistema[];
  const ass = db.prepare(`SELECT * FROM assinaturas WHERE status = 'ativa'`).all() as unknown as Assinatura[];
  const d = hoje();
  return sistemas.map((s) => {
    const doSistema = ass.filter((a) => a.sistema_id === s.id && (!a.fim || a.fim >= d));
    return {
      ...s,
      mrr: doSistema.reduce((t, a) => t + valorMensal(a), 0),
      assinaturas: doSistema.length,
    };
  });
}

export function resumoDoMes(db: DB, competencia: string, area: Area = "escritorio") {
  const d = hoje();
  const f = db.prepare(`
    SELECT
      COALESCE(SUM(CASE WHEN status='paga' THEN valor_centavos END),0) AS recebido,
      COALESCE(SUM(CASE WHEN status='pendente' AND vencimento >= ? THEN valor_centavos END),0) AS a_receber,
      COALESCE(SUM(CASE WHEN status='pendente' AND vencimento < ? THEN valor_centavos END),0) AS atrasado,
      COALESCE(SUM(CASE WHEN status!='cancelada' THEN valor_centavos END),0) AS faturado
    FROM faturas WHERE competencia = ? AND ${naArea(area)}`).get(d, d, competencia) as Record<string, number>;
  const atrasadoTotal = db.prepare(
    `SELECT COALESCE(SUM(valor_centavos),0) AS v, COUNT(*) AS q FROM faturas WHERE status='pendente' AND vencimento < ? AND ${naArea(area)}`
  ).get(d) as Record<string, number>;
  const desp = db.prepare(`
    SELECT
      COALESCE(SUM(CASE WHEN status='paga' THEN valor_centavos END),0) AS pago,
      COALESCE(SUM(CASE WHEN status='a_pagar' THEN valor_centavos END),0) AS a_pagar,
      COALESCE(SUM(CASE WHEN status!='cancelada' THEN valor_centavos END),0) AS total
    FROM despesas WHERE competencia = ? AND ${naAreaOuGeral(area)}`).get(competencia) as Record<string, number>;
  const clientes = db.prepare(`SELECT COUNT(*) AS q FROM clientes WHERE ativo = 1 AND ${naAreaOuGeral(area, "sistema_origem_id")}`).get() as Record<string, number>;
  const sistemas = mrrPorSistema(db, area);
  return {
    faturado: n(f.faturado), recebido: n(f.recebido), aReceber: n(f.a_receber), atrasadoMes: n(f.atrasado),
    atrasadoTotal: n(atrasadoTotal.v), faturasAtrasadas: n(atrasadoTotal.q),
    despesasTotal: n(desp.total), despesasPagas: n(desp.pago), despesasAPagar: n(desp.a_pagar),
    resultado: n(f.faturado) - n(desp.total),
    caixaDoMes: n(f.recebido) - n(desp.pago),
    clientesAtivos: n(clientes.q),
    mrr: sistemas.reduce((t, s) => t + s.mrr, 0),
    sistemas,
  };
}

/** Receita (faturas não canceladas) x despesas por competência, por sistema. */
export function historico(db: DB, ate: string, meses: number, area: Area = "escritorio") {
  const de = somarMeses(ate, -(meses - 1));
  const rec = db.prepare(
    `SELECT competencia, sistema_id, SUM(valor_centavos) AS v FROM faturas
     WHERE status != 'cancelada' AND competencia BETWEEN ? AND ? AND ${naArea(area)} GROUP BY 1,2`
  ).all(de, ate) as { competencia: string; sistema_id: number; v: number }[];
  const des = db.prepare(
    `SELECT competencia, SUM(valor_centavos) AS v FROM despesas
     WHERE status != 'cancelada' AND competencia BETWEEN ? AND ? AND ${naAreaOuGeral(area)} GROUP BY 1`
  ).all(de, ate) as { competencia: string; v: number }[];
  const linhas = [];
  for (let i = 0; i < meses; i++) {
    const c = somarMeses(de, i);
    const porSistema: Record<number, number> = {};
    for (const r of rec.filter((x) => x.competencia === c)) porSistema[r.sistema_id] = n(r.v);
    linhas.push({
      competencia: c,
      receita: Object.values(porSistema).reduce((a, b) => a + b, 0),
      porSistema,
      despesa: n(des.find((x) => x.competencia === c)?.v),
    });
  }
  return linhas;
}

/* ------------------------------------------------------------------ */
/* Projeção                                                             */
/* ------------------------------------------------------------------ */

export type ParametrosProjecao = {
  inicio: string;          // competência inicial (YYYY-MM)
  meses: number;           // horizonte
  saldoInicial: number;    // centavos
  crescimento: number;     // % ao mês sobre a receita recorrente (novos clientes)
  churn: number;           // % ao mês de cancelamento
  inadimplencia: number;   // % da receita que não entra no caixa
  reajusteDespesas: number;// % ao mês sobre despesas recorrentes
};

export type LinhaProjecao = {
  competencia: string;
  receitaPorSistema: Record<number, number>;
  receitaRecorrente: number;
  receitaAvulsa: number;
  receitaLiquida: number;
  despesaRecorrente: number;
  despesaAvulsa: number;
  resultado: number;
  saldo: number;
};

export function projetar(db: DB, p: ParametrosProjecao, area: Area = "escritorio"): LinhaProjecao[] {
  const ass = db.prepare(`SELECT * FROM assinaturas WHERE status = 'ativa' AND ${naArea(area)}`).all() as unknown as Assinatura[];
  const recs = db.prepare(`SELECT * FROM despesas_recorrentes WHERE ativa = 1 AND ${naAreaOuGeral(area)}`).all() as unknown as DespesaRecorrente[];
  // Faturas/despesas avulsas já lançadas e ainda em aberto (sem vínculo recorrente)
  const fatAvulsas = db.prepare(
    `SELECT substr(vencimento,1,7) AS c, SUM(valor_centavos) AS v FROM faturas
     WHERE status='pendente' AND assinatura_id IS NULL AND ${naArea(area)} GROUP BY 1`
  ).all() as { c: string; v: number }[];
  const despAvulsas = db.prepare(
    `SELECT substr(vencimento,1,7) AS c, SUM(valor_centavos) AS v FROM despesas
     WHERE status='a_pagar' AND recorrente_id IS NULL AND ${naAreaOuGeral(area)} GROUP BY 1`
  ).all() as { c: string; v: number }[];

  const fator = (1 + p.crescimento / 100) * (1 - p.churn / 100);
  const linhas: LinhaProjecao[] = [];
  let saldo = p.saldoInicial;

  for (let i = 0; i < p.meses; i++) {
    const c = somarMeses(p.inicio, i);
    const mult = Math.pow(fator, i);
    const receitaPorSistema: Record<number, number> = {};
    for (const a of ass) {
      if (!cobraNoMes(a, c)) continue;
      receitaPorSistema[a.sistema_id] = (receitaPorSistema[a.sistema_id] ?? 0) + Math.round(a.valor_centavos * mult);
    }
    const receitaRecorrente = Object.values(receitaPorSistema).reduce((x, y) => x + y, 0);
    // Avulsas vencidas entram no primeiro mês da projeção
    const receitaAvulsa = fatAvulsas
      .filter((x) => (i === 0 ? x.c <= c : x.c === c))
      .reduce((t, x) => t + n(x.v), 0);
    const receitaLiquida = Math.round((receitaRecorrente + receitaAvulsa) * (1 - p.inadimplencia / 100));
    const multDesp = Math.pow(1 + p.reajusteDespesas / 100, i);
    const despesaRecorrente = recs
      .filter((r) => dentroDoPeriodo(r.inicio, r.fim, c))
      .reduce((t, r) => t + Math.round(r.valor_centavos * multDesp), 0);
    const despesaAvulsa = despAvulsas
      .filter((x) => (i === 0 ? x.c <= c : x.c === c))
      .reduce((t, x) => t + n(x.v), 0);
    const resultado = receitaLiquida - despesaRecorrente - despesaAvulsa;
    saldo += resultado;
    linhas.push({
      competencia: c, receitaPorSistema, receitaRecorrente, receitaAvulsa, receitaLiquida,
      despesaRecorrente, despesaAvulsa, resultado, saldo,
    });
  }
  return linhas;
}

export const CENARIOS = {
  pessimista: { crescimento: 0, churn: 3, inadimplencia: 10, reajusteDespesas: 1 },
  base: { crescimento: 2, churn: 1.5, inadimplencia: 5, reajusteDespesas: 0.5 },
  otimista: { crescimento: 5, churn: 1, inadimplencia: 3, reajusteDespesas: 0.3 },
} as const;

/** Saldo de caixa realizado: tudo que foi recebido menos tudo que foi pago. */
export function saldoRealizado(db: DB, area: Area = "escritorio"): number {
  const r = db.prepare(`SELECT COALESCE(SUM(valor_centavos),0) AS v FROM faturas WHERE status='paga' AND ${naArea(area)}`).get() as { v: number };
  const d = db.prepare(`SELECT COALESCE(SUM(valor_centavos),0) AS v FROM despesas WHERE status='paga' AND ${naAreaOuGeral(area)}`).get() as { v: number };
  return n(r.v) - n(d.v);
}
