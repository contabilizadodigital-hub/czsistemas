import type { DatabaseSync } from "node:sqlite";
import { naAreaOuGeral } from "./financeiro.ts";
import { sugeridosPara } from "./obrigacoes.ts";
import { telefoneValido, tipoDocumento } from "./formatos.ts";

/**
 * O que falta no cadastro dos clientes para as telas funcionarem (Obrigações, Cobrança, Rentabilidade e,
 * mais adiante, a nota fiscal). Só aponta e prepara: quem preenche e aplica é a pessoa.
 */

type DB = DatabaseSync;

export const REGIMES_VALIDOS = ["mei", "sn", "lp", "lr", "pf"] as const;

export type Falta = "regime" | "whatsapp" | "obrigacoes" | "horas" | "nota";

export const FALTAS: Record<Falta, { rotulo: string; curto: string }> = {
  regime: { rotulo: "sem regime tributário", curto: "regime" },
  whatsapp: { rotulo: "sem WhatsApp", curto: "WhatsApp" },
  obrigacoes: { rotulo: "sem obrigações", curto: "obrigações" },
  horas: { rotulo: "sem horas informadas", curto: "horas" },
  nota: { rotulo: "sem dados para nota (CPF/CNPJ, endereço, e-mail)", curto: "dados p/ nota" },
};

export type ClienteCadastro = {
  id: number; nome: string; documento: string | null; email: string | null; telefone: string | null;
  regime: string | null; horas_mes: number | null; cep: string | null; logradouro: string | null; numero: string | null;
  bairro: string | null; municipio_ibge: string | null; obrigacoes: number;
};

/** Campos que faltam para emitir a nota a um cliente (vazio = completo). */
export function faltaParaNota(c: Pick<ClienteCadastro, "documento" | "email" | "cep" | "logradouro" | "numero" | "bairro" | "municipio_ibge">): string[] {
  const f: string[] = [];
  if (!tipoDocumento(c.documento)) f.push("CPF/CNPJ válido");
  if (!c.email) f.push("e-mail");
  if (!c.cep || !c.logradouro || !c.numero || !c.bairro || !c.municipio_ibge) f.push("endereço completo");
  return f;
}

export function faltasDoCliente(c: ClienteCadastro, horasPadrao: Record<string, number>): Falta[] {
  const f: Falta[] = [];
  if (!c.regime) f.push("regime");
  if (!telefoneValido(c.telefone)) f.push("whatsapp");
  if (!c.obrigacoes) f.push("obrigacoes");
  if (!(c.horas_mes && c.horas_mes > 0) && !(c.regime && (horasPadrao[c.regime] ?? 0) > 0)) f.push("horas");
  if (faltaParaNota(c).length) f.push("nota");
  return f;
}

/** Clientes ativos do escritório com o que falta em cada um. */
export function clientesComFaltas(db: DB, horasPadrao: Record<string, number>) {
  const cs = db.prepare(`SELECT c.id, c.nome, c.documento, c.email, c.telefone, c.regime, c.horas_mes, c.cep, c.logradouro, c.numero,
      c.bairro, c.municipio_ibge, (SELECT COUNT(*) FROM obrigacoes_cliente o WHERE o.cliente_id = c.id) AS obrigacoes
    FROM clientes c WHERE c.ativo = 1 AND ${naAreaOuGeral("escritorio", "c.sistema_origem_id")} ORDER BY c.nome`).all() as unknown as ClienteCadastro[];
  return cs.map((c) => ({ ...c, faltas: faltasDoCliente(c, horasPadrao) }));
}

/** Contagens para o card "Completar cadastro" do Dashboard (só os itens com algo faltando). */
export function pendenciasCadastro(db: DB, horasPadrao: Record<string, number>) {
  const cs = clientesComFaltas(db, horasPadrao);
  return (Object.keys(FALTAS) as Falta[])
    .map((k) => ({ chave: k, rotulo: FALTAS[k].rotulo, qtd: cs.filter((c) => c.faltas.includes(k)).length, href: `/clientes?falta=${k}` }))
    .filter((i) => i.qtd > 0);
}

/* --------------------------- ações em lote --------------------------- */

export function definirRegime(db: DB, ids: number[], regime: string): number {
  if (!(REGIMES_VALIDOS as readonly string[]).includes(regime)) throw new Error("Regime inválido.");
  const up = db.prepare(`UPDATE clientes SET regime = ? WHERE id = ?`);
  let n = 0;
  for (const id of ids) n += Number(up.run(regime, id).changes);
  return n;
}

export function definirHoras(db: DB, ids: number[], horas: number | null): number {
  const h = horas === null ? null : Math.min(744, Math.max(0, horas)) || null;
  const up = db.prepare(`UPDATE clientes SET horas_mes = ? WHERE id = ?`);
  let n = 0;
  for (const id of ids) n += Number(up.run(h, id).changes);
  return n;
}

/**
 * Acrescenta as obrigações sugeridas para o regime de cada cliente, sem duplicar e sem tirar as que ele já tem.
 * Devolve quantas obrigações foram acrescentadas e quantos clientes ficaram de fora por não ter regime.
 */
export function aplicarObrigacoesPadrao(db: DB, ids: number[]): { acrescentadas: number; semRegime: number } {
  const reg = db.prepare(`SELECT regime FROM clientes WHERE id = ?`);
  const ins = db.prepare(`INSERT OR IGNORE INTO obrigacoes_cliente (cliente_id, tipo_id) VALUES (?, ?)`);
  let acrescentadas = 0, semRegime = 0;
  db.exec("BEGIN");
  try {
    for (const id of ids) {
      const r = (reg.get(id) as { regime: string | null } | undefined)?.regime ?? null;
      if (!r) { semRegime++; continue; }
      for (const t of sugeridosPara(db, r)) acrescentadas += Number(ins.run(id, t).changes);
    }
    db.exec("COMMIT");
  } catch (e) { db.exec("ROLLBACK"); throw e; }
  return { acrescentadas, semRegime };
}
