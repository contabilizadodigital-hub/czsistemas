/**
 * "Abrir o mês": as quatro gerações do começo do mês num clique só (faturas, despesas recorrentes,
 * tarefas de obrigações e lista de documentos). Cada uma já é idempotente; aqui só juntamos.
 * A prévia roda tudo numa transação desfeita no fim, para contar exatamente o que seria criado.
 */
import { plural } from "./util.ts";
import type { DatabaseSync } from "node:sqlite";
import { gerarFaturasDoMes, lancarDespesasDoMes } from "./financeiro.ts";
import { gerarTarefasDoMes } from "./obrigacoes.ts";
import { gerarListaDoMes } from "./documentos.ts";
import { lerFiscal } from "./nfse/servico.ts";
import { transacao } from "./db.ts";

export type PartesMes = { financeiro: boolean; obrigacoes: boolean };
export type ResultadoMes = {
  faturas: number; despesas: number; tarefas: number; documentos: number;
  /** clientes que recebem lista de documentos */
  clientesDocumentos: number;
  /** faturas novas que entram na fila "Notas para emitir" (só com Configurações › Fiscal em "ao gerar") */
  notasNaFila: number;
};

function executar(db: DatabaseSync, mes: string, partes: PartesMes, responsavel: number | null): ResultadoMes {
  const antes = (db.prepare(`SELECT COALESCE(MAX(id), 0) AS m FROM documentos_itens`).get() as { m: number }).m;
  const faturas = partes.financeiro ? gerarFaturasDoMes(db, mes) : 0;
  const despesas = partes.financeiro ? lancarDespesasDoMes(db, mes) : 0;
  const tarefas = partes.obrigacoes ? gerarTarefasDoMes(db, mes, responsavel) : 0;
  const documentos = partes.obrigacoes ? gerarListaDoMes(db, mes) : 0;
  const clientesDocumentos = documentos
    ? (db.prepare(`SELECT COUNT(DISTINCT cliente_id) AS n FROM documentos_itens WHERE id > ? AND mes = ?`).get(antes, mes) as { n: number }).n : 0;
  const notasNaFila = faturas && lerFiscal(db).emissao_auto === "ao_gerar" ? faturas : 0;
  return { faturas, despesas, tarefas, documentos, clientesDocumentos, notasNaFila };
}

const vazio = (r: ResultadoMes) => !r.faturas && !r.despesas && !r.tarefas && !r.documentos;

/** O que "Abrir o mês" criaria agora. Não grava nada. */
export function previaAbrirMes(db: DatabaseSync, mes: string, partes: PartesMes): ResultadoMes & { nada: boolean } {
  db.exec("BEGIN");
  try {
    const r = executar(db, mes, partes, null);
    return { ...r, nada: vazio(r) };
  } finally {
    db.exec("ROLLBACK");
  }
}

/** Cria tudo de uma vez (ou nada, se algo falhar). Rodar de novo não duplica. */
export function abrirMes(db: DatabaseSync, mes: string, partes: PartesMes, responsavel: number | null): ResultadoMes {
  if (!/^\d{4}-\d{2}$/.test(mes)) throw new Error("Mês inválido.");
  return transacao(db, () => executar(db, mes, partes, responsavel));
}

export function textoResultado(r: ResultadoMes): string {
  const p = [
    r.faturas && `${plural(r.faturas, "fatura")}`, r.despesas && `${plural(r.despesas, "despesa recorrente")}`,
    r.tarefas && `${plural(r.tarefas, "tarefa")} de obrigações`, r.documentos && `lista de documentos de ${plural(r.clientesDocumentos, "cliente")}`,
  ].filter(Boolean);
  return p.length ? `Mês aberto: ${p.join(", ")}.${r.notasNaFila ? ` ${plural(r.notasNaFila, "nota")} ${r.notasNaFila === 1 ? "entrou" : "entraram"} na fila para você emitir.` : ""}` : "Nada novo: o mês já estava aberto.";
}
