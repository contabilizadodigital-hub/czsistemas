import type { DatabaseSync } from "node:sqlite";
import { naArea, naAreaOuGeral } from "./financeiro.ts";
import { avaliarRisco, type Atividade } from "./risco.ts";
import { diferencaMeses, valorMensal } from "./util.ts";
import { normalizarDocumento } from "./formatos.ts";

/**
 * Indicações: quem indicou quem (cliente ou parceiro de fora), quanto cada indicador trouxe de honorário,
 * quem falta agradecer e a quem pedir indicação. Tudo manual: você registra, agradece e pede; a Central
 * só organiza e monta as mensagens.
 */

type DB = DatabaseSync;

export const SCHEMA_INDICACOES = `
CREATE TABLE IF NOT EXISTS indicacoes (
  id INTEGER PRIMARY KEY,
  indicador_cliente_id INTEGER REFERENCES clientes(id) ON DELETE SET NULL,
  indicador_nome TEXT,
  indicado_cliente_id INTEGER REFERENCES clientes(id) ON DELETE SET NULL,
  indicado_nome TEXT,
  indicado_telefone TEXT,
  data TEXT NOT NULL,
  situacao TEXT NOT NULL DEFAULT 'em_conversa' CHECK (situacao IN ('em_conversa','virou_cliente','nao_fechou')),
  observacao TEXT,
  usuario_nome TEXT,
  criado_em TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE TABLE IF NOT EXISTS indicacoes_agradecimentos (
  id INTEGER PRIMARY KEY,
  indicador_cliente_id INTEGER REFERENCES clientes(id) ON DELETE CASCADE,
  indicador_nome TEXT,
  forma TEXT NOT NULL,
  observacao TEXT,
  usuario_nome TEXT,
  criado_em TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE TABLE IF NOT EXISTS indicacoes_pedidos (
  id INTEGER PRIMARY KEY,
  cliente_id INTEGER NOT NULL REFERENCES clientes(id) ON DELETE CASCADE,
  usuario_nome TEXT,
  criado_em TEXT NOT NULL DEFAULT (datetime('now'))
);
`;

export function prepararIndicacoes(db: DB) {
  db.exec(SCHEMA_INDICACOES);
}

export const SITUACOES: Record<string, string> = { em_conversa: "Em conversa", virou_cliente: "Virou cliente", nao_fechou: "Não fechou" };
export const FORMAS: Record<string, string> = { mensagem: "Mensagem de agradecimento", desconto: "Desconto no honorário", presente: "Presente / brinde", outro: "Outro" };

/** Chave do indicador: cliente (c:12) ou parceiro de fora pelo nome (p:joao do banco). */
export const chaveIndicador = (clienteId: number | null, nome: string | null) =>
  clienteId ? `c:${clienteId}` : `p:${(nome ?? "").trim().toLowerCase()}`;

export type Indicacao = {
  id: number; indicador_cliente_id: number | null; indicador: string; indicado_cliente_id: number | null; indicado: string;
  indicado_telefone: string | null; data: string; situacao: string; observacao: string | null; mensal: number;
};

export function listarIndicacoes(db: DB): Indicacao[] {
  const rows = db.prepare(`
    SELECT i.*, COALESCE(ci.nome, i.indicador_nome, '?') AS indicador, COALESCE(cd.nome, i.indicado_nome, '?') AS indicado
    FROM indicacoes i LEFT JOIN clientes ci ON ci.id = i.indicador_cliente_id LEFT JOIN clientes cd ON cd.id = i.indicado_cliente_id
    ORDER BY i.data DESC, i.id DESC`).all() as Omit<Indicacao, "mensal">[];
  const mensal = db.prepare(`SELECT valor_centavos, ciclo FROM assinaturas WHERE cliente_id = ? AND status = 'ativa' AND ${naArea("escritorio")}`);
  return rows.map((r) => ({
    ...r,
    mensal: r.indicado_cliente_id ? (mensal.all(r.indicado_cliente_id) as { valor_centavos: number; ciclo: string }[]).reduce((t, a) => t + valorMensal(a), 0) : 0,
  }));
}

export type Indicador = {
  chave: string; cliente_id: number | null; nome: string; telefone: string | null; documento: string | null;
  indicacoes: number; viraram: number; mensal: number; ultima: string;
  agradecidoEm: string | null; agradecidoForma: string | null; aAgradecer: number; indicados: string[];
};

/** Ranking de quem indica, com o que trouxe e o que falta agradecer (clientes que entraram depois do último agradecimento). */
export function rankingIndicadores(db: DB): Indicador[] {
  const ind = listarIndicacoes(db);
  const agr = db.prepare(`SELECT indicador_cliente_id, indicador_nome, forma, criado_em FROM indicacoes_agradecimentos ORDER BY id DESC`).all() as
    { indicador_cliente_id: number | null; indicador_nome: string | null; forma: string; criado_em: string }[];
  const cli = db.prepare(`SELECT telefone, documento FROM clientes WHERE id = ?`);
  const m = new Map<string, Indicador>();
  for (const i of ind) {
    const k = chaveIndicador(i.indicador_cliente_id, i.indicador);
    const c = i.indicador_cliente_id ? (cli.get(i.indicador_cliente_id) as { telefone: string | null; documento: string | null } | undefined) : undefined;
    const x = m.get(k) ?? { chave: k, cliente_id: i.indicador_cliente_id, nome: i.indicador, telefone: c?.telefone ?? null, documento: c?.documento ?? null,
      indicacoes: 0, viraram: 0, mensal: 0, ultima: i.data, agradecidoEm: null, agradecidoForma: null, aAgradecer: 0, indicados: [] };
    x.indicacoes++;
    if (i.situacao === "virou_cliente") { x.viraram++; x.mensal += i.mensal; }
    if (i.data > x.ultima) x.ultima = i.data;
    x.indicados.push(i.indicado);
    m.set(k, x);
  }
  for (const x of m.values()) {
    const a = agr.find((g) => chaveIndicador(g.indicador_cliente_id, g.indicador_nome) === x.chave);
    x.agradecidoEm = a?.criado_em ?? null;
    x.agradecidoForma = a?.forma ?? null;
    x.aAgradecer = ind.filter((i) => chaveIndicador(i.indicador_cliente_id, i.indicador) === x.chave && i.situacao === "virou_cliente"
      && (!a || i.data > a.criado_em.slice(0, 10))).length;
  }
  return [...m.values()].sort((a, b) => b.mensal - a.mensal || b.viraram - a.viraram || b.indicacoes - a.indicacoes);
}

export type NovaIndicacao = {
  indicadorClienteId: number | null; indicadorNome: string | null; indicadoClienteId: number | null; indicadoNome: string | null;
  indicadoTelefone: string | null; data: string; situacao: string; observacao: string | null; usuario: string | null;
};

export function registrarIndicacao(db: DB, d: NovaIndicacao): number {
  if (!d.indicadorClienteId && !d.indicadorNome?.trim()) throw new Error("Informe quem indicou.");
  if (!d.indicadoClienteId && !d.indicadoNome?.trim()) throw new Error("Informe quem foi indicado.");
  if (d.indicadorClienteId && d.indicadorClienteId === d.indicadoClienteId) throw new Error("O cliente não pode indicar a si mesmo.");
  if (!(d.situacao in SITUACOES)) throw new Error("Situação inválida.");
  // indicado que já é cliente: virou cliente
  const situacao = d.indicadoClienteId && d.situacao === "em_conversa" ? "virou_cliente" : d.situacao;
  return Number(db.prepare(`INSERT INTO indicacoes (indicador_cliente_id, indicador_nome, indicado_cliente_id, indicado_nome, indicado_telefone, data, situacao, observacao, usuario_nome)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`).run(d.indicadorClienteId, d.indicadorClienteId ? null : d.indicadorNome!.trim(), d.indicadoClienteId,
      d.indicadoClienteId ? null : d.indicadoNome!.trim(), d.indicadoTelefone, d.data, situacao, d.observacao, d.usuario).lastInsertRowid);
}

/** Atualiza a situação e, se virou cliente, liga ao cadastro. */
export function atualizarIndicacao(db: DB, id: number, situacao: string, indicadoClienteId: number | null) {
  if (!(situacao in SITUACOES)) throw new Error("Situação inválida.");
  db.prepare(`UPDATE indicacoes SET situacao = ?, indicado_cliente_id = COALESCE(?, indicado_cliente_id) WHERE id = ?`).run(situacao, indicadoClienteId, id);
}

export function excluirIndicacao(db: DB, id: number) {
  db.prepare(`DELETE FROM indicacoes WHERE id = ?`).run(id);
}

export function registrarAgradecimento(db: DB, chave: string, forma: string, observacao: string | null, usuario: string | null) {
  if (!(forma in FORMAS)) throw new Error("Forma inválida.");
  const [tipo, resto] = [chave.slice(0, 2), chave.slice(2)];
  if (tipo === "c:") db.prepare(`INSERT INTO indicacoes_agradecimentos (indicador_cliente_id, forma, observacao, usuario_nome) VALUES (?, ?, ?, ?)`).run(Number(resto), forma, observacao, usuario);
  else {
    // guarda o nome como foi escrito na indicação
    const n = db.prepare(`SELECT indicador_nome FROM indicacoes WHERE indicador_cliente_id IS NULL AND lower(trim(indicador_nome)) = ? LIMIT 1`).get(resto) as { indicador_nome: string } | undefined;
    db.prepare(`INSERT INTO indicacoes_agradecimentos (indicador_nome, forma, observacao, usuario_nome) VALUES (?, ?, ?, ?)`).run(n?.indicador_nome ?? resto, forma, observacao, usuario);
  }
}

/* ------------------------------------------------------------------ pedir indicação */

export type Candidato = { id: number; nome: string; documento: string | null; telefone: string | null; meses: number; mensal: number; pedidoEm: string | null; jaIndicou: number };

/**
 * A quem pedir indicação: clientes ativos há 6+ meses, sem sinal de risco (pagamento, documentos, plano)
 * e sem pedido nos últimos 6 meses. Os que já indicaram vêm primeiro.
 */
export function candidatosAPedir(db: DB, hojeISO: string, atividade: Atividade[] | null = null): Candidato[] {
  const risco = new Map(avaliarRisco(db, hojeISO, atividade).map((r) => [r.id, r]));
  const rows = db.prepare(`
    SELECT c.id, c.nome, c.documento, c.telefone,
      (SELECT MIN(a.inicio) FROM assinaturas a WHERE a.cliente_id = c.id) AS inicio,
      (SELECT MAX(p.criado_em) FROM indicacoes_pedidos p WHERE p.cliente_id = c.id) AS pedido,
      (SELECT COUNT(*) FROM indicacoes i WHERE i.indicador_cliente_id = c.id) AS ja
    FROM clientes c WHERE c.ativo = 1 AND ${naAreaOuGeral("escritorio", "c.sistema_origem_id")}`).all() as
    { id: number; nome: string; documento: string | null; telefone: string | null; inicio: string | null; pedido: string | null; ja: number }[];
  const out: Candidato[] = [];
  for (const r of rows) {
    const rk = risco.get(r.id);
    if (!rk || rk.mensal <= 0 || rk.pontos > 0 || !r.inicio) continue;
    const meses = diferencaMeses(r.inicio, hojeISO);
    if (meses < 6) continue;
    if (r.pedido && diferencaMeses(r.pedido, hojeISO) < 6) continue;
    out.push({ id: r.id, nome: r.nome, documento: r.documento, telefone: r.telefone, meses, mensal: rk.mensal, pedidoEm: r.pedido, jaIndicou: r.ja });
  }
  return out.sort((a, b) => b.jaIndicou - a.jaIndicou || b.meses - a.meses);
}

export function registrarPedidoIndicacao(db: DB, clienteId: number, usuario: string | null) {
  db.prepare(`INSERT INTO indicacoes_pedidos (cliente_id, usuario_nome) VALUES (?, ?)`).run(clienteId, usuario);
}

const primeiroNome = (nome: string, documento: string | null) => (normalizarDocumento(documento).length === 11 ? nome.split(" ")[0] : nome);

export function mensagemAgradecimento(x: Pick<Indicador, "nome" | "documento" | "indicados">): string {
  const quem = x.indicados.length === 1 ? x.indicados[0] : "os clientes que você me indicou";
  return `Olá, ${primeiroNome(x.nome, x.documento)}! Tudo bem? Passando para agradecer de coração pela indicação de ${quem}. A confiança de quem já conhece o meu trabalho é o que mais faz o escritório crescer. Muito obrigado!`;
}

export function mensagemPedido(c: Pick<Candidato, "nome" | "documento">): string {
  return `Olá, ${primeiroNome(c.nome, c.documento)}! Tudo bem? Obrigado por mais um tempo de parceria. Se você conhece alguém (empresa, MEI ou pessoa física) que precise de contador, vou ficar muito feliz com a indicação: pode me passar o contato ou mandar o meu número. Obrigado!`;
}

/** Indicações ligadas a um cliente (para a ficha). */
export function indicacoesDoCliente(db: DB, clienteId: number) {
  const por = db.prepare(`SELECT COALESCE(c.nome, i.indicador_nome) AS nome, i.indicador_cliente_id AS id, i.data FROM indicacoes i LEFT JOIN clientes c ON c.id = i.indicador_cliente_id
    WHERE i.indicado_cliente_id = ? ORDER BY i.data DESC LIMIT 1`).get(clienteId) as { nome: string; id: number | null; data: string } | undefined;
  const indicou = db.prepare(`SELECT COALESCE(c.nome, i.indicado_nome) AS nome, i.indicado_cliente_id AS id, i.situacao, i.data FROM indicacoes i LEFT JOIN clientes c ON c.id = i.indicado_cliente_id
    WHERE i.indicador_cliente_id = ? ORDER BY i.data DESC`).all(clienteId) as { nome: string; id: number | null; situacao: string; data: string }[];
  return { indicadoPor: por ?? null, indicou };
}

/* ------------------------------------------------------------------ recompensa: desconto na próxima fatura */

/**
 * Próxima fatura em aberto do cliente que pode receber desconto: pendente, ainda não vencida,
 * sem boleto vivo no Inter e sem nota fiscal (mudar o valor depois disso deixaria banco e nota diferentes).
 */
export function faturaParaDesconto(db: DB, clienteId: number, hojeISO: string): { id: number; descricao: string; valor_centavos: number; vencimento: string } | null {
  const tem = (t: string) => Boolean(db.prepare(`SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = ?`).get(t));
  const semInter = tem("inter_cobrancas") ? `AND NOT EXISTS (SELECT 1 FROM inter_cobrancas ic WHERE ic.fatura_id = f.id AND ic.situacao NOT IN ('CANCELADO','EXPIRADO','FALHA_EMISSAO'))` : "";
  const semNota = tem("nfse_notas") ? `AND NOT EXISTS (SELECT 1 FROM nfse_notas n WHERE n.fatura_id = f.id AND n.status NOT IN ('rejeitada','erro','cancelada'))` : "";
  return (db.prepare(`SELECT f.id, f.descricao, f.valor_centavos, f.vencimento FROM faturas f
    WHERE f.cliente_id = ? AND f.status = 'pendente' AND f.vencimento >= ? ${semInter} ${semNota} ORDER BY f.vencimento, f.id LIMIT 1`).get(clienteId, hojeISO) as
    { id: number; descricao: string; valor_centavos: number; vencimento: string } | undefined) ?? null;
}

/** Aplica o desconto (você confirma na tela). O valor da fatura nunca fica zerado nem negativo. */
export function aplicarDescontoIndicacao(db: DB, clienteId: number, descontoCentavos: number, hojeISO: string): { faturaId: number; novoValor: number } {
  const f = faturaParaDesconto(db, clienteId, hojeISO);
  if (!f) throw new Error("O cliente não tem fatura em aberto que possa receber desconto (sem boleto no Inter e sem nota).");
  if (!(descontoCentavos > 0)) throw new Error("Informe o valor do desconto.");
  if (descontoCentavos >= f.valor_centavos) throw new Error("O desconto não pode ser igual ou maior que a fatura.");
  const novo = f.valor_centavos - descontoCentavos;
  db.prepare(`UPDATE faturas SET valor_centavos = ?, descricao = ? WHERE id = ? AND status = 'pendente'`)
    .run(novo, `${f.descricao} (desconto por indicação)`.slice(0, 200), f.id);
  return { faturaId: f.id, novoValor: novo };
}
