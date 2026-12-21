/**
 * Faturamento: a ação principal de cada linha e o filtro "Precisa de atenção".
 * Uma ação por linha (o resto fica no ⋯). Nada aqui age sozinho: só decide qual botão aparece.
 */
export type LinhaFatura = { status: string; vencimento: string; status_origem?: string | null };
export type EstadoNota = { nfse: boolean; viva: boolean; problema: boolean };
export type AcaoPrincipal = "cobrar" | "baixa" | "emitir" | null;

export function acaoPrincipal(f: LinhaFatura, n: EstadoNota, hojeISO: string): AcaoPrincipal {
  if (f.status === "pendente") return f.vencimento < hojeISO ? "cobrar" : "baixa";
  if (f.status === "paga" && n.nfse && !n.viva) return "emitir";
  return null;
}

export function precisaAtencao(f: LinhaFatura, n: EstadoNota, hojeISO: string): boolean {
  return (f.status === "pendente" && f.vencimento < hojeISO)
    || (f.status === "paga" && n.nfse && !n.viva)
    || n.problema
    || f.status_origem === "sem_informacao";
}

/** Rótulo e cor da situação, com o status de origem (estornada, dispensada, sem informação). */
export function situacaoFatura(f: LinhaFatura, hojeISO: string): { rotulo: string; tom: "ok" | "warn" | "bad" | "info" | "inativo" } {
  if (f.status === "cancelada") {
    return { rotulo: f.status_origem === "estornada" ? "Estornada" : f.status_origem === "dispensada" ? "Dispensada" : "Cancelada", tom: "inativo" };
  }
  if (f.status === "paga") return { rotulo: "Paga", tom: "ok" };
  if (f.vencimento < hojeISO) {
    const dias = Math.round((Date.parse(`${hojeISO}T00:00:00Z`) - Date.parse(`${f.vencimento.slice(0, 10)}T00:00:00Z`)) / 86_400_000);
    return { rotulo: `Atrasada ${dias} ${dias === 1 ? "dia" : "dias"}`, tom: "bad" };
  }
  return { rotulo: "Pendente", tom: "info" };
}
