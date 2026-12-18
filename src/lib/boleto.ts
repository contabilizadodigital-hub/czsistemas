/**
 * Boleto e guia de arrecadação: confere a linha digitável (47 ou 48 dígitos) e o código de barras (44),
 * converte entre os dois e lê o valor (e, no boleto bancário, o vencimento pelo fator).
 * Layout e algoritmos da FEBRABAN, conforme a skill boleto-linha-digitavel (references/layout-boleto.md).
 * DV certo prova só que o código está bem digitado/lido, não que a guia é verdadeira.
 */

const digitos = (s: string) => String(s ?? "").replace(/\D/g, "");

export function mod10(num: string): number {
  let soma = 0, peso = 2;
  for (let i = num.length - 1; i >= 0; i--) {
    const p = Number(num[i]) * peso;
    soma += Math.floor(p / 10) + (p % 10);
    peso = peso === 2 ? 1 : 2;
  }
  return (10 - (soma % 10)) % 10;
}

function somaMod11(num: string): number {
  let soma = 0, peso = 2;
  for (let i = num.length - 1; i >= 0; i--) { soma += Number(num[i]) * peso; peso = peso === 9 ? 2 : peso + 1; }
  return soma;
}
/** DV geral do boleto bancário: 0, 10 e 11 viram 1. */
export const mod11Bancario = (num: string) => { const dv = 11 - (somaMod11(num) % 11); return dv === 0 || dv === 10 || dv === 11 ? 1 : dv; };
/** Arrecadação (identificador 8 ou 9): resto 0 ou 1 vira 0. */
export const mod11Arrecadacao = (num: string) => { const r = somaMod11(num) % 11; return r <= 1 ? 0 : 11 - r; };

const BASE_ANTIGA = Date.UTC(1997, 9, 7);
const BASE_NOVA = Date.UTC(2025, 1, 22); // fator recomeça em 1000 (FEBRABAN)
const DIA = 86400000;
const iso = (ms: number) => new Date(ms).toISOString().slice(0, 10);

/** Fator de vencimento → data. O mesmo fator vale para duas datas (antes e depois de 22/02/2025): fica a mais perto de hoje. */
export function dataDoFator(fator: number, hojeISO: string): string | null {
  if (!fator) return null;
  const h = Date.parse(hojeISO + "T00:00:00Z");
  const cand = [BASE_ANTIGA + fator * DIA];
  if (fator >= 1000) cand.push(BASE_NOVA + (fator - 1000) * DIA);
  return iso(cand.reduce((a, b) => (Math.abs(b - h) < Math.abs(a - h) ? b : a)));
}

export const SEGMENTOS: Record<string, string> = {
  "1": "Prefeituras", "2": "Saneamento", "3": "Energia elétrica e gás", "4": "Telecomunicações",
  "5": "Órgãos governamentais", "6": "Carnês e assemelhados", "7": "Multas de trânsito", "9": "Uso exclusivo do banco",
};

export type BoletoLido = {
  ok: boolean; problemas: string[];
  tipo: "bancario" | "arrecadacao" | null;
  barras: string | null; linha: string | null;
  /** null quando o código não traz valor em reais (arrecadação com identificador 7 ou 9) */
  valorCentavos: number | null;
  /** só no bancário, pelo fator; a data impressa prevalece */
  vencimento: string | null;
  banco: string | null; segmento: string | null;
};

function linhaBancario(b: string): string {
  const c1 = b.slice(0, 4) + b.slice(19, 24), c2 = b.slice(24, 34), c3 = b.slice(34, 44);
  const f = (c: string) => c + mod10(c);
  const [x, y, z] = [f(c1), f(c2), f(c3)];
  return `${x.slice(0, 5)}.${x.slice(5)} ${y.slice(0, 5)}.${y.slice(5)} ${z.slice(0, 5)}.${z.slice(5)} ${b[4]} ${b.slice(5, 19)}`;
}

const modArrecadacao = (id: string) => (id === "6" || id === "7" ? mod10 : id === "8" || id === "9" ? mod11Arrecadacao : null);

function linhaArrecadacao(b: string): string | null {
  const f = modArrecadacao(b[2]);
  if (!f) return null;
  return [0, 1, 2, 3].map((i) => { const x = b.slice(i * 11, i * 11 + 11); return `${x}-${f(x)}`; }).join(" ");
}

/** Lê uma linha digitável (47/48) ou código de barras (44), com ou sem pontos e espaços. */
export function lerBoleto(entrada: string, hojeISO: string): BoletoLido {
  const r: BoletoLido = { ok: false, problemas: [], tipo: null, barras: null, linha: null, valorCentavos: null, vencimento: null, banco: null, segmento: null };
  const d = digitos(entrada);
  const p = (m: string) => r.problemas.push(m);
  let barras: string | null = null;
  if (d.length === 48 && d[0] === "8") {
    const f = modArrecadacao(d[2]);
    if (!f) { p(`identificador de valor ${d[2]} inválido (esperado 6, 7, 8 ou 9)`); return r; }
    const blocos = [0, 1, 2, 3].map((i) => d.slice(i * 12, i * 12 + 12));
    blocos.forEach((bl, i) => { if (f(bl.slice(0, 11)) !== Number(bl[11])) p(`dígito do bloco ${i + 1} não confere`); });
    barras = blocos.map((bl) => bl.slice(0, 11)).join("");
  } else if (d.length === 47) {
    const campos: [string, string][] = [[d.slice(0, 9), d[9]], [d.slice(10, 20), d[20]], [d.slice(21, 31), d[31]]];
    campos.forEach(([c, dv], i) => { if (mod10(c) !== Number(dv)) p(`dígito do campo ${i + 1} não confere`); });
    barras = d.slice(0, 4) + d[32] + d.slice(33, 47) + d.slice(4, 9) + d.slice(10, 20) + d.slice(21, 31);
  } else if (d.length === 44) {
    barras = d;
  } else {
    p(d.length ? `tem ${d.length} números; a linha digitável tem 47 ou 48 e o código de barras 44` : "vazio");
    return r;
  }
  r.barras = barras;
  if (barras[0] === "8") {
    r.tipo = "arrecadacao";
    const f = modArrecadacao(barras[2]);
    if (!f) { p(`identificador de valor ${barras[2]} inválido (esperado 6, 7, 8 ou 9)`); return r; }
    if (f(barras.slice(0, 3) + barras.slice(4)) !== Number(barras[3])) p("dígito geral do código de barras não confere");
    r.linha = linhaArrecadacao(barras);
    r.segmento = SEGMENTOS[barras[1]] ?? null;
    // 6 e 8: valor em reais; 7 e 9: referência (não é o valor a pagar)
    if (barras[2] === "6" || barras[2] === "8") r.valorCentavos = Number(barras.slice(4, 15)) || null;
  } else {
    r.tipo = "bancario";
    if (mod11Bancario(barras.slice(0, 4) + barras.slice(5)) !== Number(barras[4])) p("dígito geral do código de barras não confere");
    if (barras[3] !== "9") p(`moeda ${barras[3]} (esperado 9 = real)`);
    r.linha = linhaBancario(barras);
    r.banco = barras.slice(0, 3);
    r.valorCentavos = Number(barras.slice(9, 19)) || null;
    r.vencimento = dataDoFator(Number(barras.slice(5, 9)), hojeISO);
  }
  r.ok = r.problemas.length === 0;
  return r;
}
