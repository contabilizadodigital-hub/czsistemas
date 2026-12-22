/** Utilitários de dinheiro e datas (sem dependências). */

export function brl(centavos: number): string {
  return (centavos / 100).toLocaleString("pt-BR", { style: "currency", currency: "BRL" });
}

/** "1.234,56" | "1234.56" | "1234" -> centavos */
export function paraCentavos(valor: string | number | null | undefined): number {
  if (valor === null || valor === undefined || valor === "") return 0;
  if (typeof valor === "number") return Math.round(valor * 100);
  let s = valor.trim().replace(/[R$\s]/g, "");
  if (s.includes(",")) s = s.replace(/\./g, "").replace(",", ".");
  const n = Number(s);
  if (!Number.isFinite(n)) throw new Error(`Valor inválido: ${valor}`);
  return Math.round(n * 100);
}

/** Data de hoje no fuso de Brasília (UTC-3, sem horário de verão). Em UTC, depois das 21h já seria "amanhã". */
export function hoje(agora: Date = new Date()): string {
  return new Date(agora.getTime() - 3 * 3600_000).toISOString().slice(0, 10);
}

export function mesAtual(): string {
  return hoje().slice(0, 7);
}

/** "2026-11" + n meses */
export function somarMeses(competencia: string, n: number): string {
  const [a, m] = competencia.split("-").map(Number);
  const d = new Date(Date.UTC(a, m - 1 + n, 1));
  return d.toISOString().slice(0, 7);
}

export function diferencaMeses(de: string, ate: string): number {
  const [a1, m1] = de.slice(0, 7).split("-").map(Number);
  const [a2, m2] = ate.slice(0, 7).split("-").map(Number);
  return (a2 - a1) * 12 + (m2 - m1);
}

/** Data de vencimento numa competência, respeitando meses curtos. */
export function vencimentoNoMes(competencia: string, dia: number): string {
  const [a, m] = competencia.split("-").map(Number);
  const ultimo = new Date(Date.UTC(a, m, 0)).getUTCDate();
  const d = Math.min(Math.max(1, dia), ultimo);
  return `${competencia}-${String(d).padStart(2, "0")}`;
}

const MESES = ["jan", "fev", "mar", "abr", "mai", "jun", "jul", "ago", "set", "out", "nov", "dez"];
const MESES_LONGOS = ["janeiro", "fevereiro", "março", "abril", "maio", "junho", "julho", "agosto", "setembro", "outubro", "novembro", "dezembro"];
/** "2026-12" → "dezembro de 2026" */
export function mesPorExtenso(competencia: string): string {
  const [a, m] = competencia.split("-");
  return `${MESES_LONGOS[Number(m) - 1]} de ${a}`;
}

export function nomeMes(competencia: string): string {
  const [a, m] = competencia.split("-");
  return `${MESES[Number(m) - 1]}/${a.slice(2)}`;
}

export function dataBR(iso: string | null | undefined): string {
  if (!iso) return "—";
  const [a, m, d] = iso.slice(0, 10).split("-");
  return `${d}/${m}/${a}`;
}

/** Uma assinatura gera cobrança nesta competência? */
export function cobraNoMes(
  a: { ciclo: string; inicio: string; fim: string | null; status: string },
  competencia: string
): boolean {
  if (a.status !== "ativa") return false;
  const ini = a.inicio.slice(0, 7);
  if (competencia < ini) return false;
  if (a.fim && competencia > a.fim.slice(0, 7)) return false;
  const passo = a.ciclo === "anual" ? 12 : a.ciclo === "trimestral" ? 3 : 1;
  return diferencaMeses(ini, competencia) % passo === 0;
}

/** Valor mensal equivalente (para MRR). */
export function valorMensal(a: { ciclo: string; valor_centavos: number }): number {
  const div = a.ciclo === "anual" ? 12 : a.ciclo === "trimestral" ? 3 : 1;
  return Math.round(a.valor_centavos / div);
}

export function dentroDoPeriodo(inicio: string, fim: string | null, competencia: string): boolean {
  if (competencia < inicio.slice(0, 7)) return false;
  if (fim && competencia > fim.slice(0, 7)) return false;
  return true;
}

const REGRAS_PLURAL: [RegExp, string][] = [[/ão$/, "ões"], [/ês$/, "eses"], [/m$/, "ns"], [/([rz])$/, "$1es"], [/s$/, "s"], [/$/, "s"]];
/** plural(1, "fatura paga") → "1 fatura paga"; plural(3, "fatura paga") → "3 faturas pagas". */
export function plural(n: number | string, palavras: string): string {
  if (Math.abs(Number(n)) === 1) return `${n} ${palavras}`;
  return `${n} ${palavras.split(" ").map((p) => { const [de, para] = REGRAS_PLURAL.find(([r]) => r.test(p))!; return p.replace(de, para); }).join(" ")}`;
}
/** Acerta os "dia(s)" de textos que vêm de modelos: "5 dia(s)" → "5 dias". */
export function acertarPlurais(texto: string): string {
  return texto.replace(/(\d+) ([A-Za-zÀ-ú]+(?:\((?:s|es|ões)\))(?: [A-Za-zÀ-ú]+\((?:s|es|ões)\))*)/g, (_, n: string, p: string) => plural(n, p.replace(/\((?:s|es|ões)\)/g, "")));
}
