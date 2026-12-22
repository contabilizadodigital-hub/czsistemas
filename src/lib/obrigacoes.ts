import type { DatabaseSync } from "node:sqlite";
import { naAreaOuGeral } from "./financeiro.ts";
import { ajustarPrazo, lerAjuste } from "./prazos.ts";
import { somarMeses, vencimentoNoMes } from "./util.ts";

/**
 * Quadro de obrigações por cliente. Tudo é manual: você escolhe quais obrigações cada cliente tem,
 * clica em "Gerar tarefas do mês" e marca o andamento. Nada é transmitido, enviado ou concluído sozinho.
 *
 * Prazos: cada tipo tem um dia de prazo e um "deslocamento" (em quantos meses depois da competência vence).
 * Os prazos que vêm de fábrica são uma referência e podem ser ajustados na tela; o "ajuste" de cada tipo
 * diz o que fazer quando a data cai em fim de semana ou feriado (src/lib/prazos.ts).
 */

type DB = DatabaseSync;

export type Periodicidade = "mensal" | "trimestral" | "anual";
export type StatusTarefa = "pendente" | "andamento" | "concluida" | "dispensada";

export const STATUS_TAREFA: Record<StatusTarefa, string> = {
  pendente: "A fazer", andamento: "Em andamento", concluida: "Concluída", dispensada: "Dispensada",
};

export const REGIMES_OBRIG: Record<string, string> = { mei: "MEI", sn: "Simples", lp: "Presumido", lr: "Real", pf: "Pessoa física" };

export type TipoObrigacao = {
  id: number; sigla: string; nome: string; periodicidade: Periodicidade; dia_prazo: number;
  mes_prazo: number | null; deslocamento: number; regimes: string; ativo: number; ordem: number;
  /** o que fazer quando cai em dia não útil (src/lib/prazos.ts) */ ajuste?: string;
};

export const SCHEMA_OBRIGACOES = `
CREATE TABLE IF NOT EXISTS obrigacoes_tipos (
  id INTEGER PRIMARY KEY,
  sigla TEXT NOT NULL,
  nome TEXT NOT NULL,
  periodicidade TEXT NOT NULL DEFAULT 'mensal' CHECK (periodicidade IN ('mensal','trimestral','anual')),
  dia_prazo INTEGER NOT NULL DEFAULT 20,
  mes_prazo INTEGER,
  deslocamento INTEGER NOT NULL DEFAULT 1,
  regimes TEXT NOT NULL DEFAULT '',
  ativo INTEGER NOT NULL DEFAULT 1,
  ordem INTEGER NOT NULL DEFAULT 100
);

CREATE TABLE IF NOT EXISTS obrigacoes_cliente (
  cliente_id INTEGER NOT NULL REFERENCES clientes(id) ON DELETE CASCADE,
  tipo_id INTEGER NOT NULL REFERENCES obrigacoes_tipos(id) ON DELETE CASCADE,
  PRIMARY KEY (cliente_id, tipo_id)
);

CREATE TABLE IF NOT EXISTS obrigacoes (
  id INTEGER PRIMARY KEY,
  cliente_id INTEGER NOT NULL REFERENCES clientes(id) ON DELETE CASCADE,
  tipo_id INTEGER NOT NULL REFERENCES obrigacoes_tipos(id) ON DELETE CASCADE,
  competencia TEXT NOT NULL,
  prazo TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'pendente' CHECK (status IN ('pendente','andamento','concluida','dispensada')),
  responsavel_id INTEGER REFERENCES usuarios(id) ON DELETE SET NULL,
  observacao TEXT,
  concluida_em TEXT,
  concluida_por TEXT,
  criado_em TEXT NOT NULL DEFAULT (datetime('now')),
  UNIQUE (cliente_id, tipo_id, competencia)
);
CREATE INDEX IF NOT EXISTS idx_obrigacoes_prazo ON obrigacoes(prazo);
`;

/** Catálogo inicial (editável na tela). Referência comum; confira os prazos do seu escritório. */
const TIPOS_PADRAO: Omit<TipoObrigacao, "id" | "ativo" | "ajuste">[] = [
  { sigla: "DAS-MEI", nome: "Guia do MEI (DAS)", periodicidade: "mensal", dia_prazo: 20, mes_prazo: null, deslocamento: 1, regimes: "mei", ordem: 10 },
  { sigla: "DASN-SIMEI", nome: "Declaração anual do MEI", periodicidade: "anual", dia_prazo: 31, mes_prazo: 5, deslocamento: 0, regimes: "mei", ordem: 11 },
  { sigla: "PGDAS-D", nome: "Apuração do Simples e guia DAS", periodicidade: "mensal", dia_prazo: 20, mes_prazo: null, deslocamento: 1, regimes: "sn", ordem: 20 },
  { sigla: "DEFIS", nome: "Declaração anual do Simples", periodicidade: "anual", dia_prazo: 31, mes_prazo: 3, deslocamento: 0, regimes: "sn", ordem: 21 },
  { sigla: "Folha", nome: "Folha de pagamento e eSocial", periodicidade: "mensal", dia_prazo: 15, mes_prazo: null, deslocamento: 1, regimes: "sn,lp,lr", ordem: 30 },
  { sigla: "FGTS", nome: "FGTS Digital", periodicidade: "mensal", dia_prazo: 20, mes_prazo: null, deslocamento: 1, regimes: "sn,lp,lr", ordem: 31 },
  { sigla: "DCTFWeb", nome: "DCTFWeb (INSS e retenções)", periodicidade: "mensal", dia_prazo: 20, mes_prazo: null, deslocamento: 1, regimes: "sn,lp,lr", ordem: 32 },
  { sigla: "Reinf", nome: "EFD-Reinf", periodicidade: "mensal", dia_prazo: 15, mes_prazo: null, deslocamento: 1, regimes: "lp,lr", ordem: 33 },
  { sigla: "PIS/COFINS", nome: "Apuração e guia de PIS/COFINS", periodicidade: "mensal", dia_prazo: 25, mes_prazo: null, deslocamento: 1, regimes: "lp,lr", ordem: 40 },
  { sigla: "EFD-Contrib", nome: "EFD-Contribuições", periodicidade: "mensal", dia_prazo: 14, mes_prazo: null, deslocamento: 2, regimes: "lp,lr", ordem: 41 },
  { sigla: "IRPJ/CSLL", nome: "Apuração trimestral de IRPJ e CSLL", periodicidade: "trimestral", dia_prazo: 31, mes_prazo: null, deslocamento: 1, regimes: "lp,lr", ordem: 42 },
  { sigla: "ECD", nome: "Escrituração Contábil Digital", periodicidade: "anual", dia_prazo: 31, mes_prazo: 5, deslocamento: 0, regimes: "lp,lr", ordem: 50 },
  { sigla: "ECF", nome: "Escrituração Contábil Fiscal", periodicidade: "anual", dia_prazo: 31, mes_prazo: 7, deslocamento: 0, regimes: "lp,lr", ordem: 51 },
  { sigla: "IRPF", nome: "Declaração de Imposto de Renda PF", periodicidade: "anual", dia_prazo: 31, mes_prazo: 5, deslocamento: 0, regimes: "pf", ordem: 60 },
];

/** Cria as tabelas e, só na primeira vez (catálogo vazio), o catálogo inicial. */
export function prepararObrigacoes(db: DB) {
  db.exec(SCHEMA_OBRIGACOES);
  const n = (db.prepare(`SELECT COUNT(*) AS n FROM obrigacoes_tipos`).get() as { n: number }).n;
  if (n > 0) return;
  const ins = db.prepare(`INSERT INTO obrigacoes_tipos (sigla, nome, periodicidade, dia_prazo, mes_prazo, deslocamento, regimes, ordem) VALUES (?, ?, ?, ?, ?, ?, ?, ?)`);
  for (const t of TIPOS_PADRAO) ins.run(t.sigla, t.nome, t.periodicidade, t.dia_prazo, t.mes_prazo, t.deslocamento, t.regimes, t.ordem);
}

/* ------------------------------------------------------------------ */
/* Prazos                                                               */
/* ------------------------------------------------------------------ */

/**
 * Qual competência de um tipo tem prazo no mês `mes` ("2026-12")? null = esse tipo não vence nesse mês.
 * Competência: mensal "2026-11", trimestral "2026-T3", anual "2025".
 */
export function competenciaComPrazoEm(t: Pick<TipoObrigacao, "periodicidade" | "deslocamento" | "mes_prazo">, mes: string): string | null {
  if (t.periodicidade === "mensal") return somarMeses(mes, -t.deslocamento);
  if (t.periodicidade === "trimestral") {
    const fim = somarMeses(mes, -t.deslocamento);
    const m = Number(fim.slice(5, 7));
    return m % 3 === 0 ? `${fim.slice(0, 4)}-T${m / 3}` : null;
  }
  const m = Number(mes.slice(5, 7));
  return m === (t.mes_prazo ?? 0) ? String(Number(mes.slice(0, 4)) - 1) : null;
}

/** Data do prazo de uma competência, já com o ajuste de dia não útil. */
export function prazoDe(t: Pick<TipoObrigacao, "periodicidade" | "deslocamento" | "dia_prazo" | "mes_prazo" | "ajuste">, competencia: string): string {
  return ajustarPrazo(dataBase(t, competencia), lerAjuste(t.ajuste), t.dia_prazo);
}

function dataBase(t: Pick<TipoObrigacao, "periodicidade" | "deslocamento" | "dia_prazo" | "mes_prazo">, competencia: string): string {
  if (t.periodicidade === "mensal") return vencimentoNoMes(somarMeses(competencia, t.deslocamento), t.dia_prazo);
  if (t.periodicidade === "trimestral") {
    const [ano, q] = competencia.split("-T");
    const fim = `${ano}-${String(Number(q) * 3).padStart(2, "0")}`;
    return vencimentoNoMes(somarMeses(fim, t.deslocamento), t.dia_prazo);
  }
  const mes = `${Number(competencia) + 1}-${String(t.mes_prazo ?? 12).padStart(2, "0")}`;
  return vencimentoNoMes(mes, t.dia_prazo);
}

export function nomeCompetencia(c: string): string {
  if (/^\d{4}-T\d$/.test(c)) return `${c.slice(-1)}º tri/${c.slice(2, 4)}`;
  if (/^\d{4}$/.test(c)) return `ano ${c}`;
  const m = ["jan", "fev", "mar", "abr", "mai", "jun", "jul", "ago", "set", "out", "nov", "dez"][Number(c.slice(5, 7)) - 1];
  return `${m}/${c.slice(2, 4)}`;
}

/* ------------------------------------------------------------------ */
/* Cadastro de quem tem o quê                                           */
/* ------------------------------------------------------------------ */

export function tipos(db: DB, soAtivos = false): TipoObrigacao[] {
  return db.prepare(`SELECT * FROM obrigacoes_tipos ${soAtivos ? "WHERE ativo = 1" : ""} ORDER BY ordem, sigla`).all() as unknown as TipoObrigacao[];
}

/** Tipos sugeridos para um regime (só sugestão: aplica quando a pessoa clica). */
export function sugeridosPara(db: DB, regime: string | null): number[] {
  if (!regime) return [];
  return tipos(db, true).filter((t) => t.regimes.split(",").map((s) => s.trim()).includes(regime)).map((t) => t.id);
}

export function definirObrigacoesDoCliente(db: DB, clienteId: number, tipoIds: number[]) {
  db.exec("BEGIN");
  try {
    db.prepare(`DELETE FROM obrigacoes_cliente WHERE cliente_id = ?`).run(clienteId);
    const ins = db.prepare(`INSERT OR IGNORE INTO obrigacoes_cliente (cliente_id, tipo_id) VALUES (?, ?)`);
    for (const t of tipoIds) ins.run(clienteId, t);
    db.exec("COMMIT");
  } catch (e) { db.exec("ROLLBACK"); throw e; }
}

/**
 * Cria as tarefas com prazo no mês para os clientes ativos, conforme o cadastro.
 * Só roda quando a pessoa clica. Pode rodar de novo sem duplicar; não mexe nas tarefas que já existem.
 */
export function gerarTarefasDoMes(db: DB, mes: string, responsavelPadrao: number | null = null): number {
  const ts = tipos(db, true);
  const pares = db.prepare(`
    SELECT oc.cliente_id, oc.tipo_id, (SELECT o.responsavel_id FROM obrigacoes o WHERE o.cliente_id = oc.cliente_id AND o.tipo_id = oc.tipo_id
      AND o.responsavel_id IS NOT NULL ORDER BY o.prazo DESC LIMIT 1) AS ultimo_resp
    FROM obrigacoes_cliente oc JOIN clientes c ON c.id = oc.cliente_id
    WHERE c.ativo = 1 AND ${naAreaOuGeral("escritorio", "c.sistema_origem_id")}`).all() as { cliente_id: number; tipo_id: number; ultimo_resp: number | null }[];
  const ins = db.prepare(`INSERT OR IGNORE INTO obrigacoes (cliente_id, tipo_id, competencia, prazo, responsavel_id) VALUES (?, ?, ?, ?, ?)`);
  let n = 0;
  for (const p of pares) {
    const t = ts.find((x) => x.id === p.tipo_id);
    if (!t) continue;
    const comp = competenciaComPrazoEm(t, mes);
    if (!comp) continue;
    // mantém quem cuidou da última vez; senão, quem gerou
    n += Number(ins.run(p.cliente_id, p.tipo_id, comp, prazoDe(t, comp), p.ultimo_resp ?? responsavelPadrao).changes);
  }
  return n;
}

/* ------------------------------------------------------------------ */
/* Consulta                                                             */
/* ------------------------------------------------------------------ */

export type Tarefa = {
  id: number; cliente_id: number; cliente: string; regime: string | null; tipo_id: number; sigla: string; tipo: string;
  competencia: string; prazo: string; status: StatusTarefa; responsavel_id: number | null; responsavel: string | null;
  observacao: string | null; concluida_em: string | null; concluida_por: string | null; atrasada: boolean;
  /** há guia confirmada ligada (Obrigações › Guias) */
  guia: number;
  /** aviso do Cz: pronta para transmitir / entregue (com recibo) */
  entrega: "pronta" | "entregue" | null; recibo: string | null; recibo_pdf: number; arquivo: string | null;
};

export function tarefasDoMes(db: DB, mes: string, hojeISO: string): Tarefa[] {
  const rows = db.prepare(`
    SELECT o.*, c.nome AS cliente, c.regime, t.sigla, t.nome AS tipo, u.nome AS responsavel,
      EXISTS (SELECT 1 FROM guias g WHERE g.obrigacao_id = o.id AND g.status = 'confirmada') AS guia,
      e.situacao AS entrega, e.recibo, e.recibo_pdf IS NOT NULL AS recibo_pdf, e.arquivo
    FROM obrigacoes o JOIN clientes c ON c.id = o.cliente_id JOIN obrigacoes_tipos t ON t.id = o.tipo_id
    LEFT JOIN usuarios u ON u.id = o.responsavel_id LEFT JOIN obrigacoes_entregas e ON e.obrigacao_id = o.id
    WHERE substr(o.prazo, 1, 7) = ? ORDER BY o.prazo, c.nome, t.ordem`).all(mes) as Omit<Tarefa, "atrasada">[];
  return rows.map((r) => ({ ...r, atrasada: (r.status === "pendente" || r.status === "andamento") && r.prazo < hojeISO }));
}

/** Tarefas em aberto de meses anteriores (esquecidas). */
export function atrasadasAntesDe(db: DB, mes: string): number {
  return (db.prepare(`SELECT COUNT(*) AS n FROM obrigacoes WHERE status IN ('pendente','andamento') AND substr(prazo, 1, 7) < ?`).get(mes) as { n: number }).n;
}

export function mudarStatus(db: DB, id: number, status: StatusTarefa, quem: string | null) {
  const feita = status === "concluida";
  db.prepare(`UPDATE obrigacoes SET status = ?, concluida_em = CASE WHEN ? THEN datetime('now') END, concluida_por = ? WHERE id = ?`)
    .run(status, feita ? 1 : 0, feita ? quem : null, id);
}
