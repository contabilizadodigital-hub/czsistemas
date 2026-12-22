import type { DatabaseSync } from "node:sqlite";
import type { TipoObrigacao } from "./obrigacoes.ts";

/**
 * Dia útil e prazos oficiais. Conferido com a Agenda Tributária 2026 da Receita Federal
 * (www.gov.br/receitafederal › Agenda Tributária): fev, mar, mai, jun, ago, nov e dez/2026.
 * A Central só sugere: o cadastro de prazos muda quando a pessoa clica em "Usar estes prazos".
 */

/** O que fazer quando o prazo cai em fim de semana ou feriado. "dia_util" = o número do dia é o n-ésimo dia útil do mês. */
export type Ajuste = "nenhum" | "anterior" | "posterior" | "dia_util";
export const AJUSTES: Record<Ajuste, string> = {
  nenhum: "Mantém a data", anterior: "Antecipa", posterior: "Vai para o próximo", dia_util: "Conta dias úteis",
};
export const lerAjuste = (v: unknown): Ajuste => (String(v) in AJUSTES ? (String(v) as Ajuste) : "nenhum");

const mais = (iso: string, n: number) => new Date(Date.parse(`${iso}T00:00:00Z`) + n * 86_400_000).toISOString().slice(0, 10);

function pascoa(ano: number): string {
  const a = ano % 19, b = Math.floor(ano / 100), c = ano % 100, d = Math.floor(b / 4), e = b % 4;
  const f = Math.floor((b + 8) / 25), g = Math.floor((b - f + 1) / 3), h = (19 * a + b - d - g + 15) % 30;
  const i = Math.floor(c / 4), k = c % 4, l = (32 + 2 * e + 2 * i - h - k) % 7, m = Math.floor((a + 11 * h + 22 * l) / 451);
  const mes = Math.floor((h + l - 7 * m + 114) / 31), dia = ((h + l - 7 * m + 114) % 31) + 1;
  return `${ano}-${String(mes).padStart(2, "0")}-${String(dia).padStart(2, "0")}`;
}

/** Feriados nacionais e dias sem expediente bancário (Carnaval, Corpus Christi e 31/12), como a Receita considera na agenda. */
export function feriadosDe(ano: number): Set<string> {
  const p = pascoa(ano);
  return new Set([...["01-01", "04-21", "05-01", "09-07", "10-12", "11-02", "11-15", "11-20", "12-25", "12-31"].map((d) => `${ano}-${d}`),
    mais(p, -48), mais(p, -47), mais(p, -2), mais(p, 60)]);
}

export function diaUtil(iso: string): boolean {
  const semana = new Date(`${iso}T00:00:00Z`).getUTCDay();
  return semana !== 0 && semana !== 6 && !feriadosDe(Number(iso.slice(0, 4))).has(iso);
}

/** Aplica o ajuste numa data. Em "dia_util", `dia` diz qual dia útil do mês (10 = 10º dia útil). */
export function ajustarPrazo(iso: string, ajuste: Ajuste, dia = 1): string {
  if (ajuste === "nenhum") return iso;
  if (ajuste === "dia_util") {
    let d = `${iso.slice(0, 7)}-01`, ultimo = d;
    for (let n = 0; d.slice(0, 7) === iso.slice(0, 7); d = mais(d, 1)) if (diaUtil(d)) { ultimo = d; if (++n === dia) return d; }
    return ultimo;
  }
  let d = iso;
  while (!diaUtil(d)) d = mais(d, ajuste === "anterior" ? -1 : 1);
  return d;
}

type Regra = Pick<TipoObrigacao, "dia_prazo" | "mes_prazo" | "deslocamento"> & { ajuste: Ajuste; regra: string };
/** Só o que foi conferido em fonte oficial. Folha, DEFIS, DASN-SIMEI e IRPF ficam como estão no cadastro. */
export const PRAZOS_OFICIAIS: Record<string, Regra> = {
  "DAS-MEI": { dia_prazo: 20, mes_prazo: null, deslocamento: 1, ajuste: "posterior", regra: "dia 20; sem expediente bancário, vai para o próximo dia útil" },
  "PGDAS-D": { dia_prazo: 20, mes_prazo: null, deslocamento: 1, ajuste: "posterior", regra: "dia 20; sem expediente bancário, vai para o próximo dia útil" },
  "FGTS": { dia_prazo: 20, mes_prazo: null, deslocamento: 1, ajuste: "anterior", regra: "dia 20; em dia não útil, antecipa" },
  "DCTFWeb": { dia_prazo: 20, mes_prazo: null, deslocamento: 1, ajuste: "anterior", regra: "guia no dia 20, antecipa em dia não útil (a declaração vai até o último dia útil do mês)" },
  "Reinf": { dia_prazo: 15, mes_prazo: null, deslocamento: 1, ajuste: "posterior", regra: "dia 15; em dia não útil, vai para o próximo dia útil" },
  "PIS/COFINS": { dia_prazo: 25, mes_prazo: null, deslocamento: 1, ajuste: "anterior", regra: "dia 25; em dia não útil, antecipa" },
  "EFD-Contrib": { dia_prazo: 10, mes_prazo: null, deslocamento: 2, ajuste: "dia_util", regra: "10º dia útil do segundo mês seguinte" },
  "IRPJ/CSLL": { dia_prazo: 31, mes_prazo: null, deslocamento: 1, ajuste: "anterior", regra: "último dia útil do mês seguinte ao trimestre" },
  "ECD": { dia_prazo: 30, mes_prazo: 6, deslocamento: 0, ajuste: "anterior", regra: "último dia útil de junho" },
  "ECF": { dia_prazo: 31, mes_prazo: 7, deslocamento: 0, ajuste: "anterior", regra: "último dia útil de julho" },
};

const igual = (t: TipoObrigacao, r: Regra) => t.dia_prazo === r.dia_prazo && lerAjuste(t.ajuste) === r.ajuste
  && (t.periodicidade === "anual" ? t.mes_prazo === r.mes_prazo : t.deslocamento === r.deslocamento);

/** Obrigações cujo prazo cadastrado difere do oficial. */
export function prazosDiferentes(ts: TipoObrigacao[]): { t: TipoObrigacao; regra: Regra }[] {
  return ts.filter((t) => t.ativo && PRAZOS_OFICIAIS[t.sigla] && !igual(t, PRAZOS_OFICIAIS[t.sigla])).map((t) => ({ t, regra: PRAZOS_OFICIAIS[t.sigla] }));
}

/** O tipo com o prazo oficial (para o que vai a público, como os lembretes do Guia). */
export function comPrazoOficial<T extends TipoObrigacao>(t: T): T {
  const r = PRAZOS_OFICIAIS[t.sigla];
  return r ? { ...t, dia_prazo: r.dia_prazo, mes_prazo: r.mes_prazo, deslocamento: r.deslocamento, ajuste: r.ajuste } : t;
}

/** Só no clique. Vale para as próximas tarefas geradas; as que já existem não mudam. */
export function usarPrazosOficiais(db: DatabaseSync, ts: TipoObrigacao[]): number {
  const up = db.prepare(`UPDATE obrigacoes_tipos SET dia_prazo = ?, mes_prazo = ?, deslocamento = ?, ajuste = ? WHERE id = ?`);
  const l = prazosDiferentes(ts);
  for (const { t, regra } of l) up.run(regra.dia_prazo, regra.mes_prazo, regra.deslocamento, regra.ajuste, t.id);
  return l.length;
}
