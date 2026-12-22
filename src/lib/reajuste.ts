import type { DatabaseSync } from "node:sqlite";
import { transacao } from "./db.ts";
import { brl, diferencaMeses, somarMeses } from "./util.ts";
import { normalizarDocumento } from "./formatos.ts";

/**
 * Reajuste anual dos honorários. Tudo manual: a Central mostra quem está há 12+ meses sem reajuste e o valor
 * pelo índice; você avisa o cliente (mensagem pronta), e clica em "Aplicar" escolhendo a partir de que mês vale.
 * Faturas de meses anteriores ao "a partir de" continuam com o valor antigo. Pode adiar e desfazer.
 *
 * Assinaturas sincronizadas do site (externo_id) não são alteradas aqui (a sincronização sobrescreveria):
 * o reajuste é registrado e o valor muda no admin do site.
 */

type DB = DatabaseSync;

export const SCHEMA_REAJUSTES = `
CREATE TABLE IF NOT EXISTS reajustes (
  id INTEGER PRIMARY KEY,
  assinatura_id INTEGER NOT NULL REFERENCES assinaturas(id) ON DELETE CASCADE,
  situacao TEXT NOT NULL CHECK (situacao IN ('aplicado','avisado','adiado')),
  valor_anterior INTEGER NOT NULL,
  valor_novo INTEGER,
  indice TEXT,
  aplicar_em TEXT,
  ate TEXT,
  observacao TEXT,
  usuario_nome TEXT,
  criado_em TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX IF NOT EXISTS idx_reajustes_assinatura ON reajustes(assinatura_id);
`;

export function prepararReajustes(db: DB) {
  db.exec(SCHEMA_REAJUSTES);
}

export type LinhaReajuste = {
  assinatura_id: number; cliente_id: number; cliente: string; documento: string | null; telefone: string | null;
  plano: string; sistema: string; ciclo: string; valor: number; externo: boolean;
  desde: string; meses: number; sugerido: number;
  avisadoEm: string | null; adiadoAte: string | null; adiadoMotivo: string | null;
  situacao: "reajustar" | "adiado" | "em_dia";
};

/** Desde quando o valor está igual: último reajuste aplicado, última mudança de valor nas faturas, ou o início. */
export function valorDesde(db: DB, a: { id: number; inicio: string }): string {
  const r = db.prepare(`SELECT MAX(aplicar_em) AS m FROM reajustes WHERE assinatura_id = ? AND situacao = 'aplicado'`).get(a.id) as { m: string | null };
  const fat = db.prepare(`SELECT competencia, valor_centavos FROM faturas WHERE assinatura_id = ? AND status != 'cancelada' ORDER BY competencia`).all(a.id) as
    { competencia: string; valor_centavos: number }[];
  let desde = a.inicio.slice(0, 7);
  for (let i = 1; i < fat.length; i++) if (fat[i].valor_centavos !== fat[i - 1].valor_centavos) desde = fat[i].competencia;
  return r.m && r.m > desde ? r.m : desde;
}

/** Valor sugerido: atual + índice; a partir de R$ 100 arredonda para o real mais próximo (abaixo disso, centavos). */
export function valorSugerido(valor: number, indicePct: number): number {
  if (!(indicePct > 0)) return valor;
  const v = valor * (1 + indicePct / 100);
  return valor >= 10000 ? Math.round(v / 100) * 100 : Math.round(v);
}

export function listaReajustes(db: DB, hojeISO: string, indicePct: number): LinhaReajuste[] {
  const mes = hojeISO.slice(0, 7);
  const ass = db.prepare(`
    SELECT a.id, a.cliente_id, a.plano, a.ciclo, a.valor_centavos, a.inicio, a.externo_id, c.nome AS cliente, c.documento, c.telefone, s.nome AS sistema
    FROM assinaturas a JOIN clientes c ON c.id = a.cliente_id JOIN sistemas s ON s.id = a.sistema_id
    WHERE a.status = 'ativa' AND s.area = 'escritorio' ORDER BY c.nome`).all() as
    { id: number; cliente_id: number; plano: string; ciclo: string; valor_centavos: number; inicio: string; externo_id: string | null; cliente: string; documento: string | null; telefone: string | null; sistema: string }[];
  const ultimo = db.prepare(`SELECT situacao, criado_em, ate, observacao FROM reajustes WHERE assinatura_id = ? AND situacao IN ('avisado','adiado') ORDER BY id DESC LIMIT 1`);
  return ass.map((a) => {
    const desde = valorDesde(db, a);
    const meses = Math.max(0, diferencaMeses(desde, mes));
    const u = ultimo.get(a.id) as { situacao: string; criado_em: string; ate: string | null; observacao: string | null } | undefined;
    // aviso/adiamento só contam se são deste ciclo (depois do último reajuste)
    const vale = u && u.criado_em.slice(0, 7) >= desde;
    const adiadoAte = vale && u!.situacao === "adiado" && u!.ate && u!.ate > mes ? u!.ate : null;
    return {
      assinatura_id: a.id, cliente_id: a.cliente_id, cliente: a.cliente, documento: a.documento, telefone: a.telefone,
      plano: a.plano, sistema: a.sistema, ciclo: a.ciclo, valor: a.valor_centavos, externo: !!a.externo_id,
      desde, meses, sugerido: valorSugerido(a.valor_centavos, indicePct),
      avisadoEm: vale && u!.situacao === "avisado" ? u!.criado_em : null,
      adiadoAte, adiadoMotivo: adiadoAte ? u!.observacao : null,
      situacao: adiadoAte ? "adiado" : meses >= 12 ? "reajustar" : "em_dia",
    };
  });
}

export function historico(db: DB, limite = 50) {
  return db.prepare(`SELECT r.*, c.nome AS cliente, a.plano, a.externo_id FROM reajustes r JOIN assinaturas a ON a.id = r.assinatura_id JOIN clientes c ON c.id = a.cliente_id
    WHERE r.situacao = 'aplicado' ORDER BY r.id DESC LIMIT ?`).all(limite) as
    { id: number; assinatura_id: number; cliente: string; plano: string; externo_id: string | null; valor_anterior: number; valor_novo: number; indice: string | null; aplicar_em: string; usuario_nome: string | null; criado_em: string }[];
}

/** Valor de uma assinatura numa competência, respeitando reajustes com "a partir de" no futuro. */
export function valorNaCompetencia(db: DB, a: { id: number; valor_centavos: number }, competencia: string): number {
  const r = db.prepare(`SELECT valor_anterior FROM reajustes WHERE assinatura_id = ? AND situacao = 'aplicado' AND aplicar_em > ? ORDER BY aplicar_em, id LIMIT 1`)
    .get(a.id, competencia) as { valor_anterior: number } | undefined;
  return r ? r.valor_anterior : a.valor_centavos;
}

const assinatura = (db: DB, id: number) => {
  const a = db.prepare(`SELECT id, valor_centavos, externo_id, status FROM assinaturas WHERE id = ?`).get(id) as
    { id: number; valor_centavos: number; externo_id: string | null; status: string } | undefined;
  if (!a) throw new Error("Assinatura não encontrada.");
  return a;
};

/**
 * Aplica o reajuste a partir da competência `aplicarEm` ("2027-01"). Assinatura daqui: muda o valor e as faturas
 * ainda pendentes dessa competência em diante. Assinatura do site: só registra (o valor muda no admin do site).
 */
export function aplicarReajuste(db: DB, assinaturaId: number, valorNovo: number, aplicarEm: string, indice: string | null, usuario: string | null) {
  if (!(valorNovo > 0)) throw new Error("Informe o valor novo.");
  if (!/^\d{4}-\d{2}$/.test(aplicarEm)) throw new Error("Informe a partir de que mês vale.");
  return transacao(db, () => {
    const a = assinatura(db, assinaturaId);
    if (a.status !== "ativa") throw new Error("A assinatura não está ativa.");
    if (valorNovo === a.valor_centavos) throw new Error("O valor novo é igual ao atual.");
    const id = Number(db.prepare(`INSERT INTO reajustes (assinatura_id, situacao, valor_anterior, valor_novo, indice, aplicar_em, usuario_nome) VALUES (?, 'aplicado', ?, ?, ?, ?, ?)`)
      .run(a.id, a.valor_centavos, valorNovo, indice, aplicarEm, usuario).lastInsertRowid);
    let faturas = 0;
    if (!a.externo_id) {
      db.prepare(`UPDATE assinaturas SET valor_centavos = ? WHERE id = ?`).run(valorNovo, a.id);
      faturas = Number(db.prepare(`UPDATE faturas SET valor_centavos = ? WHERE assinatura_id = ? AND status = 'pendente' AND competencia >= ? AND externo_id IS NULL`)
        .run(valorNovo, a.id, aplicarEm).changes);
    }
    return { id, alterouValor: !a.externo_id, faturas };
  });
}

/** Desfaz um reajuste aplicado: volta o valor (se foi mudado aqui) e as faturas pendentes que ele mudou. */
export function desfazerReajuste(db: DB, reajusteId: number) {
  transacao(db, () => {
    const r = db.prepare(`SELECT * FROM reajustes WHERE id = ? AND situacao = 'aplicado'`).get(reajusteId) as
      { assinatura_id: number; valor_anterior: number; valor_novo: number; aplicar_em: string } | undefined;
    if (!r) throw new Error("Reajuste não encontrado.");
    const a = assinatura(db, r.assinatura_id);
    if (!a.externo_id && a.valor_centavos === r.valor_novo) {
      db.prepare(`UPDATE assinaturas SET valor_centavos = ? WHERE id = ?`).run(r.valor_anterior, a.id);
      db.prepare(`UPDATE faturas SET valor_centavos = ? WHERE assinatura_id = ? AND status = 'pendente' AND competencia >= ? AND valor_centavos = ? AND externo_id IS NULL`)
        .run(r.valor_anterior, a.id, r.aplicar_em, r.valor_novo);
    }
    db.prepare(`DELETE FROM reajustes WHERE id = ?`).run(reajusteId);
  });
}

export function registrarAviso(db: DB, assinaturaId: number, valorNovo: number | null, usuario: string | null) {
  const a = assinatura(db, assinaturaId);
  db.prepare(`INSERT INTO reajustes (assinatura_id, situacao, valor_anterior, valor_novo, usuario_nome) VALUES (?, 'avisado', ?, ?, ?)`).run(a.id, a.valor_centavos, valorNovo, usuario);
}

/** Adia: some da lista "para reajustar" até o mês `ate` ("2027-04"). */
export function adiarReajuste(db: DB, assinaturaId: number, ate: string, motivo: string | null, usuario: string | null) {
  if (!/^\d{4}-\d{2}$/.test(ate)) throw new Error("Informe até quando adiar.");
  const a = assinatura(db, assinaturaId);
  db.prepare(`INSERT INTO reajustes (assinatura_id, situacao, valor_anterior, ate, observacao, usuario_nome) VALUES (?, 'adiado', ?, ?, ?, ?)`).run(a.id, a.valor_centavos, ate, motivo, usuario);
}

/** Tira o adiamento (volta para a lista). */
export function cancelarAdiamento(db: DB, assinaturaId: number) {
  db.prepare(`DELETE FROM reajustes WHERE assinatura_id = ? AND situacao = 'adiado'`).run(assinaturaId);
}

const MESES = ["janeiro", "fevereiro", "março", "abril", "maio", "junho", "julho", "agosto", "setembro", "outubro", "novembro", "dezembro"];
const nomeMesLongo = (c: string) => `${MESES[Number(c.slice(5, 7)) - 1]} de ${c.slice(0, 4)}`;

export function montarAviso(modelo: string, l: Pick<LinhaReajuste, "cliente" | "documento" | "plano" | "valor">, novo: number, aplicarEm: string, indice: string, indicePct: number): string {
  const doc = normalizarDocumento(l.documento);
  const pct = l.valor ? ((novo - l.valor) / l.valor) * 100 : 0;
  return modelo
    .replaceAll("{nome}", doc.length === 11 ? l.cliente.split(" ")[0] : l.cliente)
    .replaceAll("{plano}", l.plano)
    .replaceAll("{indice}", indice)
    // o índice, se o valor escolhido é o do índice (arredondado); senão, o aumento de fato
    .replaceAll("{percentual}", `${(indicePct > 0 && Math.abs(pct - indicePct) < 0.5 ? indicePct : Math.round(pct * 100) / 100).toLocaleString("pt-BR", { maximumFractionDigits: 2 })}%`)
    .replaceAll("{valor_atual}", brl(l.valor))
    .replaceAll("{valor_novo}", brl(novo))
    .replaceAll("{mes}", nomeMesLongo(aplicarEm));
}

/** "A partir de" padrão: o mês que vem. */
export const proximoMes = (hojeISO: string) => somarMeses(hojeISO.slice(0, 7), 1);
