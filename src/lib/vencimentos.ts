import type { DatabaseSync } from "node:sqlite";
import { listaReajustes } from "./reajuste.ts";

type DB = DatabaseSync;

/**
 * Vencimentos: uma lista única por data. Vem de dois lugares:
 * - cadastrados por você (certificado do cliente, procurações, alvarás, licenças, certidões, contratos);
 * - o que a Central já sabe: certificados do escritório (NFS-e e Banco Inter) e reajustes chegando.
 * Nada é renovado sozinho: a Central avisa em 30, 15 e 7 dias e você registra a renovação.
 */

export const TIPOS_VENCIMENTO = {
  certificado: "Certificado digital",
  procuracao: "Procuração",
  alvara: "Alvará",
  licenca: "Licença",
  certidao: "Certidão (CND/CRF)",
  contrato: "Contrato e reajuste",
  outro: "Outro",
} as const;
export type TipoVencimento = keyof typeof TIPOS_VENCIMENTO;

export const AVISOS_DIAS = [30, 15, 7] as const;

export type Vencimento = {
  chave: string;              // "v12" (cadastrado), "nfse-cert", "inter-cert", "r34" (reajuste)
  id: number | null;          // só os cadastrados
  tipo: TipoVencimento;
  cliente_id: number | null;  // null = escritório
  cliente: string | null;
  descricao: string;
  orgao: string | null;
  vence_em: string;           // AAAA-MM-DD
  dias: number;               // negativos = vencido
  faixa: "vencido" | 7 | 15 | 30 | null; // em que aviso está
  origem: "cadastro" | "automatico";
  href: string;
  observacao: string | null;
};

const DIA = 86_400_000;
export function diasAte(data: string, hojeISO: string): number {
  return Math.round((Date.parse(`${data.slice(0, 10)}T00:00:00Z`) - Date.parse(`${hojeISO}T00:00:00Z`)) / DIA);
}
export function faixaDe(dias: number): Vencimento["faixa"] {
  if (dias < 0) return "vencido";
  for (const d of [...AVISOS_DIAS].reverse()) if (dias <= d) return d;
  return null;
}

/** Data em que o reajuste completa 12 meses (primeiro dia do mês em que fica devido). */
function aniversario(desde: string): string {
  const [a, m] = desde.slice(0, 7).split("-").map(Number);
  return `${a + 1}-${String(m).padStart(2, "0")}-01`;
}

export function listaVencimentos(db: DB, hojeISO: string, o: { tipo?: TipoVencimento; dias?: number; indicePct?: number } = {}): Vencimento[] {
  const out: Vencimento[] = [];
  const add = (v: Omit<Vencimento, "dias" | "faixa">) => {
    const dias = diasAte(v.vence_em, hojeISO);
    out.push({ ...v, dias, faixa: faixaDe(dias) });
  };
  const cad = db.prepare(`SELECT v.*, c.nome AS cliente FROM vencimentos v LEFT JOIN clientes c ON c.id = v.cliente_id WHERE v.ativo = 1`).all() as
    { id: number; tipo: TipoVencimento; cliente_id: number | null; cliente: string | null; descricao: string; orgao: string | null; vence_em: string; observacao: string | null }[];
  for (const r of cad) add({ chave: `v${r.id}`, id: r.id, tipo: r.tipo, cliente_id: r.cliente_id, cliente: r.cliente, descricao: r.descricao, orgao: r.orgao,
    vence_em: r.vence_em, origem: "cadastro", href: `/obrigacoes?aba=vencimentos&v=${r.id}`, observacao: r.observacao });

  // certificados do escritório que a Central já guarda
  const cert = (sql: string) => { try { return (db.prepare(sql).get() as { v: string | null } | undefined)?.v ?? null; } catch { return null; } };
  const nfse = cert(`SELECT valido_ate AS v FROM nfse_certificado WHERE id = 1`);
  if (nfse) add({ chave: "nfse-cert", id: null, tipo: "certificado", cliente_id: null, cliente: null, descricao: "Certificado A1 do escritório (nota fiscal)", orgao: null,
    vence_em: nfse.slice(0, 10), origem: "automatico", href: "/configuracoes#fiscal", observacao: null });
  const inter = cert(`SELECT cert_valido_ate AS v FROM inter_credenciais WHERE id = 1`);
  if (inter) add({ chave: "inter-cert", id: null, tipo: "certificado", cliente_id: null, cliente: null, descricao: "Certificado da integração do Banco Inter", orgao: "Banco Inter",
    vence_em: inter.slice(0, 10), origem: "automatico", href: "/configuracoes#inter", observacao: null });

  // certificado A1 que o cliente deu à Central (NF-e na SEFAZ)
  let certs: { cliente_id: number; cliente: string; valido_ate: string }[] = [];
  try { certs = db.prepare(`SELECT cc.cliente_id, c.nome AS cliente, cc.valido_ate FROM clientes_certificados cc JOIN clientes c ON c.id = cc.cliente_id WHERE c.ativo = 1`).all() as typeof certs; } catch { /* antes da migração 020 */ }
  for (const r of certs) add({ chave: `cc${r.cliente_id}`, id: null, tipo: "certificado", cliente_id: r.cliente_id, cliente: r.cliente, descricao: "Certificado A1 do cliente (guardado na Central)",
    orgao: null, vence_em: r.valido_ate.slice(0, 10), origem: "automatico", href: `/clientes?id=${r.cliente_id}#certificado`, observacao: null });

  // reajustes: quando a assinatura completa 12 meses no mesmo valor
  for (const l of listaReajustes(db, hojeISO, o.indicePct ?? 0)) {
    if (l.situacao === "adiado") continue;
    add({ chave: `r${l.assinatura_id}`, id: null, tipo: "contrato", cliente_id: l.cliente_id, cliente: l.cliente, descricao: `Reajuste anual (${l.plano})`, orgao: null,
      vence_em: aniversario(l.desde), origem: "automatico", href: `/analises/reajuste?a=${l.assinatura_id}`, observacao: l.avisadoEm ? "cliente já avisado" : null });
  }

  return out
    .filter((v) => (!o.tipo || v.tipo === o.tipo) && (o.dias === undefined || v.dias <= o.dias))
    .sort((a, b) => a.vence_em.localeCompare(b.vence_em) || (a.cliente ?? "").localeCompare(b.cliente ?? ""));
}

export type NovoVencimento = { cliente_id: number | null; tipo: TipoVencimento; descricao: string; orgao?: string | null; vence_em: string; observacao?: string | null };

export function validarVencimento(v: NovoVencimento): string | null {
  if (!(v.tipo in TIPOS_VENCIMENTO)) return "Escolha o tipo.";
  if (!v.descricao.trim()) return "Informe a descrição.";
  if (!/^\d{4}-\d{2}-\d{2}$/.test(v.vence_em) || Number.isNaN(Date.parse(v.vence_em))) return "Informe a data de vencimento.";
  return null;
}

export function incluirVencimento(db: DB, v: NovoVencimento, quem: string | null): number {
  const erro = validarVencimento(v);
  if (erro) throw new Error(erro);
  return Number(db.prepare(`INSERT INTO vencimentos (cliente_id, tipo, descricao, orgao, vence_em, observacao, criado_por) VALUES (?, ?, ?, ?, ?, ?, ?)`)
    .run(v.cliente_id, v.tipo, v.descricao.trim().slice(0, 120), v.orgao?.trim().slice(0, 60) || null, v.vence_em, v.observacao?.trim().slice(0, 300) || null, quem).lastInsertRowid);
}

/** Renovar = nova data de vencimento; guarda quando e quem renovou. */
export function renovarVencimento(db: DB, id: number, novaData: string, quem: string | null) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(novaData) || Number.isNaN(Date.parse(novaData))) throw new Error("Informe a nova data de vencimento.");
  const r = db.prepare(`UPDATE vencimentos SET vence_em = ?, renovado_em = datetime('now'), renovado_por = ? WHERE id = ? AND ativo = 1`).run(novaData, quem, id);
  if (!r.changes) throw new Error("Vencimento não encontrado.");
}

/** Remover tira da lista (não apaga: fica inativo, para o histórico). */
export function removerVencimento(db: DB, id: number) {
  db.prepare(`UPDATE vencimentos SET ativo = 0 WHERE id = ?`).run(id);
}
