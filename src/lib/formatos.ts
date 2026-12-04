/**
 * Validação e máscaras de dados brasileiros (CPF/CNPJ, telefone, CEP).
 * Sem dependências de servidor: usado tanto nas telas (componentes de cliente) quanto nas ações.
 */

export const soDigitos = (v: unknown) => String(v ?? "").replace(/\D/g, "");

export function cpfValido(v: string): boolean {
  const d = soDigitos(v);
  if (d.length !== 11 || /^(\d)\1{10}$/.test(d)) return false;
  for (const n of [9, 10]) {
    let s = 0;
    for (let i = 0; i < n; i++) s += Number(d[i]) * (n + 1 - i);
    const dv = ((s * 10) % 11) % 10;
    if (dv !== Number(d[n])) return false;
  }
  return true;
}

export function cnpjValido(v: string): boolean {
  const d = soDigitos(v);
  if (d.length !== 14 || /^(\d)\1{13}$/.test(d)) return false;
  const calc = (n: number) => {
    const pesos = n === 12 ? [5, 4, 3, 2, 9, 8, 7, 6, 5, 4, 3, 2] : [6, 5, 4, 3, 2, 9, 8, 7, 6, 5, 4, 3, 2];
    const s = pesos.reduce((t, p, i) => t + Number(d[i]) * p, 0);
    const r = s % 11;
    return r < 2 ? 0 : 11 - r;
  };
  return calc(12) === Number(d[12]) && calc(13) === Number(d[13]);
}

/** "cpf" | "cnpj" quando o número é válido; null quando vazio ou inválido. */
export function tipoDocumento(v: string | null | undefined): "cpf" | "cnpj" | null {
  const d = soDigitos(v);
  if (d.length === 11) return cpfValido(d) ? "cpf" : null;
  if (d.length === 14) return cnpjValido(d) ? "cnpj" : null;
  return null;
}

export function formatarDocumento(v: string | null | undefined): string {
  const d = soDigitos(v);
  if (d.length === 11) return d.replace(/(\d{3})(\d{3})(\d{3})(\d{2})/, "$1.$2.$3-$4");
  if (d.length === 14) return d.replace(/(\d{2})(\d{3})(\d{3})(\d{4})(\d{2})/, "$1.$2.$3/$4-$5");
  return String(v ?? "");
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
