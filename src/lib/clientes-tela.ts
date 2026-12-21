import { FALTAS, type Falta } from "./cadastro.ts";

/**
 * Situação e próximo passo de um cliente na lista de Clientes. Só lê; não muda nada.
 * Ordem: em atraso > em risco > cadastro incompleto > em dia. Inativo fica cinza.
 */
export type SituacaoCliente = { rot: string; tom: "ok" | "warn" | "bad" | "inativo"; passo: string | null; href: string | null; atencao: boolean };

export function situacaoCliente(c: { id: number; ativo: number | boolean; atraso: number; fatura_atrasada?: number | null; faltas: Falta[]; emRisco: boolean }): SituacaoCliente {
  if (!c.ativo) return { rot: "Inativo", tom: "inativo", passo: null, href: null, atencao: false };
  if (c.atraso > 0) return { rot: "Em atraso", tom: "bad", passo: "Cobrar", href: c.fatura_atrasada ? `/cobranca?f=${c.fatura_atrasada}` : "/cobranca", atencao: true };
  if (c.emRisco) return { rot: "Em risco", tom: "warn", passo: "Ver sinais", href: "/relacionamento/risco", atencao: true };
  if (c.faltas.length) {
    return { rot: "Cadastro incompleto", tom: "warn", passo: c.faltas.length > 1 ? `Completar (${c.faltas.length})` : `Completar ${FALTAS[c.faltas[0]].curto}`, href: `/clientes?id=${c.id}#cadastro`, atencao: true };
  }
  return { rot: "Em dia", tom: "ok", passo: null, href: null, atencao: false };
}
