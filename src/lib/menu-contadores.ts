import type { DB } from "./db.ts";
import { naArea } from "./financeiro.ts";

/**
 * Números ao lado dos itens do menu: só o que precisa de atenção (vermelho = vencido).
 * Consultas simples, uma por item, para o menu continuar leve.
 */
export type Contadores = { cobranca: number; obrigacoes: number };

export function contadoresMenu(db: DB, hojeISO: string): Contadores {
  const cobranca = (db.prepare(`SELECT COUNT(*) AS n FROM faturas WHERE status = 'pendente' AND vencimento < ? AND ${naArea("escritorio")}`)
    .get(hojeISO) as { n: number }).n;
  const obrigacoes = (db.prepare(`SELECT COUNT(*) AS n FROM obrigacoes WHERE status IN ('pendente','andamento') AND prazo < ?`)
    .get(hojeISO) as { n: number }).n;
  return { cobranca, obrigacoes };
}
