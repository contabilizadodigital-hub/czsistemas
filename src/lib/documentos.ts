import type { DatabaseSync } from "node:sqlite";
import { naAreaOuGeral } from "./financeiro.ts";
import { dataBR, somarMeses, vencimentoNoMes } from "./util.ts";
import { normalizarDocumento } from "./formatos.ts";

/**
 * Pendências de documentos: o que cada cliente precisa mandar no mês (notas, extratos, movimento da folha…).
 * Tudo é manual: você marca quais documentos cada cliente manda, clica em "Gerar lista do mês",
 * envia o pedido pelo WhatsApp (a Central só monta o texto) e marca o que chegou.
 *
 * Mês do pedido: o mês em que você pede (ex.: dez/26). Os mensais se referem ao mês anterior (nov/26);
 * os anuais aparecem só no mês escolhido no tipo e se referem ao ano anterior.
 */

type DB = DatabaseSync;

export const SCHEMA_DOCUMENTOS = `
CREATE TABLE IF NOT EXISTS documentos_tipos (
  id INTEGER PRIMARY KEY,
  nome TEXT NOT NULL,
  detalhe TEXT,
  periodicidade TEXT NOT NULL DEFAULT 'mensal' CHECK (periodicidade IN ('mensal','anual')),
  mes INTEGER,
  regimes TEXT NOT NULL DEFAULT '',
  ativo INTEGER NOT NULL DEFAULT 1,
  ordem INTEGER NOT NULL DEFAULT 100
);
CREATE TABLE IF NOT EXISTS documentos_cliente (
  cliente_id INTEGER NOT NULL REFERENCES clientes(id) ON DELETE CASCADE,
  tipo_id INTEGER NOT NULL REFERENCES documentos_tipos(id) ON DELETE CASCADE,
  PRIMARY KEY (cliente_id, tipo_id)
);
CREATE TABLE IF NOT EXISTS documentos_itens (
  id INTEGER PRIMARY KEY,
  cliente_id INTEGER NOT NULL REFERENCES clientes(id) ON DELETE CASCADE,
  tipo_id INTEGER NOT NULL REFERENCES documentos_tipos(id) ON DELETE CASCADE,
  mes TEXT NOT NULL,
  referencia TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'pendente' CHECK (status IN ('pendente','recebido','dispensado')),
  recebido_em TEXT,
  recebido_por TEXT,
  observacao TEXT,
  UNIQUE (cliente_id, tipo_id, mes)
);
CREATE INDEX IF NOT EXISTS idx_documentos_mes ON documentos_itens(mes);
CREATE TABLE IF NOT EXISTS documentos_pedidos (
  id INTEGER PRIMARY KEY,
  cliente_id INTEGER NOT NULL REFERENCES clientes(id) ON DELETE CASCADE,
  mes TEXT NOT NULL,
  canal TEXT NOT NULL DEFAULT 'whatsapp',
  usuario_nome TEXT,
  criado_em TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX IF NOT EXISTS idx_documentos_pedidos ON documentos_pedidos(cliente_id, mes);
`;

export type TipoDocumento = { id: number; nome: string; detalhe: string | null; periodicidade: "mensal" | "anual"; mes: number | null; regimes: string; ativo: number; ordem: number };

/** Catálogo inicial (editável na tela). */
const TIPOS_PADRAO: Omit<TipoDocumento, "id" | "ativo">[] = [
  { nome: "Notas fiscais de venda / serviço", detalhe: "XML ou PDF das notas emitidas no mês", periodicidade: "mensal", mes: null, regimes: "sn,lp,lr", ordem: 10 },
  { nome: "Notas fiscais de compra", detalhe: "notas de fornecedores recebidas no mês", periodicidade: "mensal", mes: null, regimes: "sn,lp,lr", ordem: 20 },
  { nome: "Extratos bancários", detalhe: "de todas as contas da empresa, do mês inteiro", periodicidade: "mensal", mes: null, regimes: "sn,lp,lr", ordem: 30 },
  { nome: "Movimento dos funcionários", detalhe: "admissões, demissões, férias, faltas e horas extras", periodicidade: "mensal", mes: null, regimes: "sn,lp,lr", ordem: 40 },
  { nome: "Vendas no cartão / maquininha", detalhe: "relatório do mês da operadora", periodicidade: "mensal", mes: null, regimes: "sn", ordem: 50 },
  { nome: "Comprovantes de despesas", detalhe: "boletos pagos, recibos e contas de consumo", periodicidade: "mensal", mes: null, regimes: "lp,lr", ordem: 60 },
  { nome: "Faturamento do mês", detalhe: "total vendido no mês (para o relatório do MEI)", periodicidade: "mensal", mes: null, regimes: "mei", ordem: 70 },
  { nome: "Inventário de estoque", detalhe: "posição do estoque em 31/12", periodicidade: "anual", mes: 1, regimes: "sn,lp,lr", ordem: 80 },
  { nome: "Documentos do Imposto de Renda", detalhe: "informes de rendimentos, recibos médicos e de educação, bens", periodicidade: "anual", mes: 3, regimes: "pf", ordem: 90 },
];

export function prepararDocumentos(db: DB) {
  db.exec(SCHEMA_DOCUMENTOS);
  if ((db.prepare(`SELECT COUNT(*) AS n FROM documentos_tipos`).get() as { n: number }).n > 0) return;
  const ins = db.prepare(`INSERT INTO documentos_tipos (nome, detalhe, periodicidade, mes, regimes, ordem) VALUES (?, ?, ?, ?, ?, ?)`);
  for (const t of TIPOS_PADRAO) ins.run(t.nome, t.detalhe, t.periodicidade, t.mes, t.regimes, t.ordem);
}

export function tiposDocumento(db: DB, soAtivos = false): TipoDocumento[] {
  return db.prepare(`SELECT * FROM documentos_tipos ${soAtivos ? "WHERE ativo = 1" : ""} ORDER BY ordem, nome`).all() as unknown as TipoDocumento[];
}

/** Referência do documento pedido no mês `mes`; null = esse tipo não é pedido nesse mês. */
export function referenciaEm(t: Pick<TipoDocumento, "periodicidade" | "mes">, mes: string): string | null {
  if (t.periodicidade === "mensal") return somarMeses(mes, -1);
  return Number(mes.slice(5, 7)) === (t.mes ?? 0) ? String(Number(mes.slice(0, 4)) - 1) : null;
}

const MESES = ["janeiro", "fevereiro", "março", "abril", "maio", "junho", "julho", "agosto", "setembro", "outubro", "novembro", "dezembro"];
export const nomeReferencia = (r: string) => (/^\d{4}$/.test(r) ? r : `${MESES[Number(r.slice(5, 7)) - 1]} de ${r.slice(0, 4)}`);

export function sugeridosDocs(db: DB, regime: string | null): number[] {
  if (!regime) return [];
  return tiposDocumento(db, true).filter((t) => t.regimes.split(",").includes(regime)).map((t) => t.id);
}

export function definirDocumentosDoCliente(db: DB, clienteId: number, tipoIds: number[]) {
  db.exec("BEGIN");
  try {
    db.prepare(`DELETE FROM documentos_cliente WHERE cliente_id = ?`).run(clienteId);
    const ins = db.prepare(`INSERT OR IGNORE INTO documentos_cliente (cliente_id, tipo_id) VALUES (?, ?)`);
    for (const t of tipoIds) ins.run(clienteId, t);
    db.exec("COMMIT");
  } catch (e) { db.exec("ROLLBACK"); throw e; }
}

/** Cria os itens do mês para os clientes ativos. Só no clique; não duplica nem mexe no que já existe. */
export function gerarListaDoMes(db: DB, mes: string): number {
  const ts = new Map(tiposDocumento(db, true).map((t) => [t.id, t]));
  const pares = db.prepare(`SELECT dc.cliente_id, dc.tipo_id FROM documentos_cliente dc JOIN clientes c ON c.id = dc.cliente_id
    WHERE c.ativo = 1 AND ${naAreaOuGeral("escritorio", "c.sistema_origem_id")}`).all() as { cliente_id: number; tipo_id: number }[];
  const ins = db.prepare(`INSERT OR IGNORE INTO documentos_itens (cliente_id, tipo_id, mes, referencia) VALUES (?, ?, ?, ?)`);
  let n = 0;
  for (const p of pares) {
    const t = ts.get(p.tipo_id);
    const ref = t ? referenciaEm(t, mes) : null;
    if (ref) n += Number(ins.run(p.cliente_id, p.tipo_id, mes, ref).changes);
  }
  return n;
}

export type ItemDoc = { id: number; tipo_id: number; nome: string; detalhe: string | null; referencia: string; status: "pendente" | "recebido" | "dispensado"; recebido_em: string | null; recebido_por: string | null; observacao: string | null };
export type ClienteDocs = {
  cliente_id: number; nome: string; documento: string | null; telefone: string | null;
  itens: ItemDoc[]; pendentes: number; pedidos: number; ultimoPedido: string | null;
};

export function listaDoMes(db: DB, mes: string): ClienteDocs[] {
  const rows = db.prepare(`
    SELECT i.id, i.cliente_id, i.tipo_id, i.referencia, i.status, i.recebido_em, i.recebido_por, i.observacao, t.nome, t.detalhe,
      c.nome AS cliente, c.documento, c.telefone
    FROM documentos_itens i JOIN documentos_tipos t ON t.id = i.tipo_id JOIN clientes c ON c.id = i.cliente_id
    WHERE i.mes = ? ORDER BY c.nome, t.ordem`).all(mes) as (ItemDoc & { cliente_id: number; cliente: string; documento: string | null; telefone: string | null })[];
  const ped = new Map((db.prepare(`SELECT cliente_id, COUNT(*) AS n, MAX(criado_em) AS ultimo FROM documentos_pedidos WHERE mes = ? GROUP BY cliente_id`).all(mes) as
    { cliente_id: number; n: number; ultimo: string }[]).map((r) => [r.cliente_id, r]));
  const m = new Map<number, ClienteDocs>();
  for (const r of rows) {
    const c = m.get(r.cliente_id) ?? { cliente_id: r.cliente_id, nome: r.cliente, documento: r.documento, telefone: r.telefone, itens: [], pendentes: 0,
      pedidos: ped.get(r.cliente_id)?.n ?? 0, ultimoPedido: ped.get(r.cliente_id)?.ultimo ?? null };
    c.itens.push({ id: r.id, tipo_id: r.tipo_id, nome: r.nome, detalhe: r.detalhe, referencia: r.referencia, status: r.status, recebido_em: r.recebido_em, recebido_por: r.recebido_por, observacao: r.observacao });
    if (r.status === "pendente") c.pendentes++;
    m.set(r.cliente_id, c);
  }
  return [...m.values()];
}

/** Pendências de meses anteriores que ficaram para trás. */
export function pendentesAntesDe(db: DB, mes: string): number {
  return (db.prepare(`SELECT COUNT(*) AS n FROM documentos_itens WHERE status = 'pendente' AND mes < ?`).get(mes) as { n: number }).n;
}

export function marcarItem(db: DB, id: number, status: "pendente" | "recebido" | "dispensado", quem: string | null) {
  db.prepare(`UPDATE documentos_itens SET status = ?, recebido_em = CASE WHEN ? = 'recebido' THEN datetime('now') END, recebido_por = CASE WHEN ? = 'pendente' THEN NULL ELSE ? END WHERE id = ?`)
    .run(status, status, status, quem, id);
}

export function marcarTudoRecebido(db: DB, clienteId: number, mes: string, quem: string | null): number {
  return Number(db.prepare(`UPDATE documentos_itens SET status = 'recebido', recebido_em = datetime('now'), recebido_por = ? WHERE cliente_id = ? AND mes = ? AND status = 'pendente'`)
    .run(quem, clienteId, mes).changes);
}

export function registrarPedido(db: DB, clienteId: number, mes: string, canal: string, quem: string | null) {
  db.prepare(`INSERT INTO documentos_pedidos (cliente_id, mes, canal, usuario_nome) VALUES (?, ?, ?, ?)`).run(clienteId, mes, canal, quem);
}

/** Texto do pedido: só os documentos ainda pendentes. */
export function montarPedido(modelo: string, c: Pick<ClienteDocs, "nome" | "documento" | "itens">, mes: string, prazoDia: number): string {
  const pend = c.itens.filter((i) => i.status === "pendente");
  const doc = normalizarDocumento(c.documento);
  const nome = doc.length === 11 ? c.nome.split(" ")[0] : c.nome;
  const refs = [...new Set(pend.map((i) => i.referencia))];
  const lista = pend.map((i) => `• ${i.nome}${i.detalhe ? ` (${i.detalhe})` : ""}${refs.length > 1 ? ` — ${nomeReferencia(i.referencia)}` : ""}`).join("\n");
  return modelo
    .replaceAll("{nome}", nome)
    .replaceAll("{referencia}", refs.length ? refs.map(nomeReferencia).join(" e ") : nomeReferencia(somarMeses(mes, -1)))
    .replaceAll("{prazo}", dataBR(vencimentoNoMes(mes, prazoDia)))
    .replaceAll("{lista}", lista);
}
