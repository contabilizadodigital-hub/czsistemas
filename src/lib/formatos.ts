/**
 * Validação e máscaras de dados brasileiros (CPF/CNPJ, telefone, CEP).
 * Sem dependências de servidor: usado tanto nas telas (componentes de cliente) quanto nas ações.
 */

export const soDigitos = (v: unknown) => String(v ?? "").replace(/\D/g, "");

/**
 * CPF/CNPJ sem máscara: maiúsculas, só 0-9 e A-Z.
 * O CNPJ pode ter letras nas 12 primeiras posições (IN RFB 2.229/2024, novas inscrições desde julho de 2026);
 * os 2 dígitos verificadores são sempre números. Guarde sempre neste formato.
 */
export const normalizarDocumento = (v: unknown) => String(v ?? "").toUpperCase().replace(/[^0-9A-Z]/g, "");

export function cpfValido(v: string): boolean {
  const d = normalizarDocumento(v);
  if (!/^\d{11}$/.test(d) || /^(\d)\1{10}$/.test(d)) return false;
  for (const n of [9, 10]) {
    let s = 0;
    for (let i = 0; i < n; i++) s += Number(d[i]) * (n + 1 - i);
    const dv = ((s * 10) % 11) % 10;
    if (dv !== Number(d[n])) return false;
  }
  return true;
}

/** Dígitos verificadores do CNPJ (numérico ou alfanumérico): cada caractere vale o código ASCII − 48. */
export function dvCnpj(base12: string): string {
  const b = normalizarDocumento(base12);
  if (!/^[0-9A-Z]{12}$/.test(b)) return "";
  const calc = (txt: string, pesos: number[]) => {
    const s = pesos.reduce((t, p, i) => t + (txt.charCodeAt(i) - 48) * p, 0);
    const r = s % 11;
    return r < 2 ? 0 : 11 - r;
  };
  const dv1 = calc(b, [5, 4, 3, 2, 9, 8, 7, 6, 5, 4, 3, 2]);
  const dv2 = calc(b + dv1, [6, 5, 4, 3, 2, 9, 8, 7, 6, 5, 4, 3, 2]);
  return `${dv1}${dv2}`;
}

export function cnpjValido(v: string): boolean {
  const d = normalizarDocumento(v);
  if (!/^[0-9A-Z]{12}\d{2}$/.test(d) || /^(.)\1{13}$/.test(d)) return false;
  return dvCnpj(d.slice(0, 12)) === d.slice(12);
}

/** "cpf" | "cnpj" quando o número é válido; null quando vazio ou inválido. */
export function tipoDocumento(v: string | null | undefined): "cpf" | "cnpj" | null {
  const d = normalizarDocumento(v);
  if (d.length === 11) return cpfValido(d) ? "cpf" : null;
  if (d.length === 14) return cnpjValido(d) ? "cnpj" : null;
  return null;
}

/** Mensagem única para CPF/CNPJ, igual em todas as telas. null = vazio ou válido. */
export function avisoDocumento(v: string | null | undefined): string | null {
  const d = normalizarDocumento(v);
  if (!d || tipoDocumento(d)) return null;
  if (d.length < 11 || (d.length > 11 && d.length < 14)) return "CPF/CNPJ incompleto";
  return "CPF/CNPJ não confere. Confira o número.";
}

export function formatarDocumento(v: string | null | undefined): string {
  const d = normalizarDocumento(v);
  if (/^\d{11}$/.test(d)) return d.replace(/(\d{3})(\d{3})(\d{3})(\d{2})/, "$1.$2.$3-$4");
  if (d.length === 14) return `${d.slice(0, 2)}.${d.slice(2, 5)}.${d.slice(5, 8)}/${d.slice(8, 12)}-${d.slice(12)}`;
  return String(v ?? "");
}

/** CEP: 8 dígitos (o formato é tudo o que dá para conferir sem consultar os Correios). */
export function cepValido(v: string | null | undefined): boolean {
  const d = soDigitos(v);
  return d.length === 8 && d !== "00000000";
}

export function avisoCep(v: string | null | undefined): string | null {
  const d = soDigitos(v);
  return !d || cepValido(d) ? null : "CEP deve ter 8 números";
}

/** Máscara enquanto digita: (27) 99999-9999 ou (27) 3333-4444. Aceita +55 na frente. */
export function mascaraTelefone(v: string): string {
  let d = soDigitos(v);
  if (d.length > 11 && d.startsWith("55")) d = d.slice(2);
  d = d.slice(0, 11);
  if (d.length <= 2) return d.length ? `(${d}` : "";
  const ddd = d.slice(0, 2), resto = d.slice(2);
  if (resto.length <= 4) return `(${ddd}) ${resto}`;
  const corte = resto.length === 9 ? 5 : 4;
  return `(${ddd}) ${resto.slice(0, corte)}-${resto.slice(corte)}`;
}

export function mascaraCep(v: string): string {
  const d = soDigitos(v).slice(0, 8);
  return d.length > 5 ? `${d.slice(0, 5)}-${d.slice(5)}` : d;
}

/** Telefone que abre no WhatsApp: celular/fixo brasileiro com DDD (10 ou 11 dígitos) ou com DDI. */
export function telefoneValido(v: string | null | undefined): boolean {
  const d = soDigitos(v).replace(/^0+/, "");
  return d.length === 10 || d.length === 11 || ((d.length === 12 || d.length === 13) && d.startsWith("55")) || (d.length >= 12 && d.length <= 15);
}
