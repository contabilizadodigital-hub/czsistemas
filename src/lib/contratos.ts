import { plural } from "./util.ts";
import type { DB } from "./db.ts";

/**
 * Contratos dos clientes: cada assinatura é um contrato. Data de assinatura, vigência, renovação,
 * aniversário (para o reajuste anual), tempo de casa e quanto o cliente já pagou.
 * Só leitura e cálculo; a edição fica na ficha do cliente.
 */

export type BaseContrato = {
  inicio: string; fim: string | null; status: string; contrato_data: string | null;
  vigencia_meses: number | null; renova_auto: number;
};
export type SituacaoContrato = {
  rot: string; tom: "ok" | "warn" | "bad" | "info" | "inativo";
  /** fim da vigência atual (null = prazo indeterminado) */ venceEm: string | null;
  dias: number | null; aniversario: string; atencao: boolean;
};

const DIA = 86_400_000;
const t = (iso: string) => Date.parse(`${iso}T12:00:00Z`);
export const diasEntre = (de: string, ate: string) => Math.round((t(ate) - t(de)) / DIA);

/** Soma meses a uma data (31/01 + 1 mês = 28/02 ou 29/02). */
export function somarMesesData(iso: string, n: number): string {
  const [a, m, d] = iso.slice(0, 10).split("-").map(Number);
  const tot = a * 12 + (m - 1) + n;
  const ano = Math.floor(tot / 12), mes = tot % 12;
  const ult = new Date(Date.UTC(ano, mes + 1, 0)).getUTCDate();
  return `${ano}-${String(mes + 1).padStart(2, "0")}-${String(Math.min(d, ult)).padStart(2, "0")}`;
}

/** Meses completos entre duas datas. */
export function mesesEntre(de: string, ate: string): number {
  let m = (Number(ate.slice(0, 4)) - Number(de.slice(0, 4))) * 12 + Number(ate.slice(5, 7)) - Number(de.slice(5, 7));
  if (Number(ate.slice(8, 10)) < Number(de.slice(8, 10))) m--;
  return Math.max(0, m);
}

/** Próximo aniversário do contrato a partir de hoje (inclusive). */
export function proximoAniversario(base: string, hoje: string): string {
  let n = Math.max(1, Number(hoje.slice(0, 4)) - Number(base.slice(0, 4)) - 1);
  while (somarMesesData(base, 12 * n) < hoje) n++;
  return somarMesesData(base, 12 * n);
}

export const AVISO_DIAS = 60;

export function situacaoContrato(c: BaseContrato, hoje: string): SituacaoContrato {
  const base = c.contrato_data ?? c.inicio;
  const aniversario = proximoAniversario(base, hoje);
  if (c.status === "cancelada") return { rot: "Encerrado", tom: "inativo", venceEm: c.fim, dias: null, aniversario, atencao: false };
  if (!c.vigencia_meses) {
    return c.contrato_data
      ? { rot: "Prazo indeterminado", tom: "ok", venceEm: null, dias: null, aniversario, atencao: false }
      : { rot: "Sem data de contrato", tom: "warn", venceEm: null, dias: null, aniversario, atencao: true };
  }
  let fim = somarMesesData(base, c.vigencia_meses);
  if (c.renova_auto) {
    let k = 1;
    while (fim < hoje) fim = somarMesesData(base, c.vigencia_meses * ++k);
    const dias = diasEntre(hoje, fim);
    return dias <= 30 ? { rot: `Renova em ${plural(dias, "dia")}`, tom: "warn", venceEm: fim, dias, aniversario, atencao: true }
      : { rot: "Vigente", tom: "ok", venceEm: fim, dias, aniversario, atencao: false };
  }
  const dias = diasEntre(hoje, fim);
  if (dias < 0) return { rot: `Vencido há ${plural(-dias, "dia")}`, tom: "bad", venceEm: fim, dias, aniversario, atencao: true };
  if (dias <= AVISO_DIAS) return { rot: `Vence em ${plural(dias, "dia")}`, tom: "warn", venceEm: fim, dias, aniversario, atencao: true };
  return { rot: "Vigente", tom: "ok", venceEm: fim, dias, aniversario, atencao: false };
}

export type LinhaContrato = BaseContrato & {
  id: number; cliente_id: number; cliente: string; plano: string; valor_centavos: number; ciclo: string;
  mensal_centavos: number; meses_casa: number; pago_centavos: number; proposta_id: number | null; situacao: SituacaoContrato;
};

const MENSAL: Record<string, number> = { mensal: 1, trimestral: 3, anual: 12 };
export const valorMensal = (valor: number, ciclo: string) => Math.round(valor / (MENSAL[ciclo] ?? 1));

/** Contratos do escritório (assinaturas dos sistemas da área escritório). */
export function listarContratos(db: DB, hoje: string): LinhaContrato[] {
  const rows = db.prepare(`SELECT a.id, a.cliente_id, c.nome AS cliente, a.plano, a.valor_centavos, a.ciclo, a.inicio, a.fim, a.status,
      a.contrato_data, a.vigencia_meses, a.renova_auto, a.proposta_id,
      (SELECT COALESCE(SUM(f.valor_centavos), 0) FROM faturas f WHERE f.cliente_id = a.cliente_id AND f.sistema_id = a.sistema_id AND f.status = 'paga') AS pago_centavos
    FROM assinaturas a JOIN clientes c ON c.id = a.cliente_id JOIN sistemas s ON s.id = a.sistema_id
    WHERE s.area = 'escritorio' ORDER BY a.status = 'cancelada', c.nome`).all() as Omit<LinhaContrato, "mensal_centavos" | "meses_casa" | "situacao">[];
  return rows.map((r) => ({
    ...r, mensal_centavos: valorMensal(r.valor_centavos, r.ciclo),
    meses_casa: mesesEntre(r.inicio, r.status === "cancelada" && r.fim ? r.fim : hoje),
    situacao: situacaoContrato(r, hoje),
  }));
}

export type ResumoContratos = {
  ativos: number; mrr: number; atencao: number; semData: number; vencendo: number; tempoMedioMeses: number;
  ticketMedio: number; ltvMedio: number;
};

export function resumoContratos(lista: LinhaContrato[]): ResumoContratos {
  const at = lista.filter((l) => l.status === "ativa");
  const mrr = at.reduce((s, l) => s + l.mensal_centavos, 0);
  const porCliente = new Map<number, number>();
  for (const l of lista) porCliente.set(l.cliente_id, (porCliente.get(l.cliente_id) ?? 0) + l.pago_centavos);
  return {
    ativos: at.length, mrr,
    atencao: at.filter((l) => l.situacao.atencao).length,
    semData: at.filter((l) => !l.contrato_data).length,
    vencendo: at.filter((l) => l.situacao.dias !== null && l.situacao.dias <= AVISO_DIAS).length,
    tempoMedioMeses: at.length ? Math.round(at.reduce((s, l) => s + l.meses_casa, 0) / at.length) : 0,
    ticketMedio: at.length ? Math.round(mrr / at.length) : 0,
    ltvMedio: porCliente.size ? Math.round([...porCliente.values()].reduce((s, v) => s + v, 0) / porCliente.size) : 0,
  };
}
