import { DatabaseSync } from "node:sqlite";
import fs from "node:fs";
import path from "node:path";
import { semearAdmin } from "./usuarios.ts";
import { aplicarRestauracaoPendente } from "./backup.ts";
import { garantirTabela } from "./config.ts";
import { prepararObrigacoes } from "./obrigacoes.ts";
import { prepararExtrato } from "./conciliacao.ts";
import { prepararDocumentos } from "./documentos.ts";
import { prepararReajustes } from "./reajuste.ts";
import { prepararRisco } from "./risco.ts";
import { prepararIndicacoes } from "./indicacoes.ts";
import { aplicarMigracoes } from "./migracoes.ts";

/**
 * Banco da Central. SQLite (node:sqlite) para rodar sem configuração.
 * Todos os valores monetários são guardados em CENTAVOS (inteiro).
 * Para migrar para Postgres, basta portar o SCHEMA abaixo e trocar este módulo.
 */

export const SCHEMA = `
CREATE TABLE IF NOT EXISTS sistemas (
  id INTEGER PRIMARY KEY,
  slug TEXT NOT NULL UNIQUE,
  nome TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'producao' CHECK (status IN ('producao','homologacao','desenvolvimento','pausado')),
  descricao TEXT,
  cor TEXT NOT NULL DEFAULT '#2a6fdb',
  app_url TEXT,
  sso INTEGER NOT NULL DEFAULT 0,
  sso_endpoint TEXT,
  area TEXT NOT NULL DEFAULT 'escritorio',
  api_url TEXT,
  api_token TEXT,
  webhook_secret TEXT,
  ultima_sync TEXT
);

CREATE TABLE IF NOT EXISTS clientes (
  id INTEGER PRIMARY KEY,
  nome TEXT NOT NULL,
  documento TEXT,
  email TEXT,
  telefone TEXT,
  sistema_origem_id INTEGER REFERENCES sistemas(id),
  externo_id TEXT,
  ativo INTEGER NOT NULL DEFAULT 1,
  criado_em TEXT NOT NULL DEFAULT (datetime('now')),
  UNIQUE (sistema_origem_id, externo_id)
);
CREATE INDEX IF NOT EXISTS idx_clientes_documento ON clientes(documento);

CREATE TABLE IF NOT EXISTS assinaturas (
  id INTEGER PRIMARY KEY,
  cliente_id INTEGER NOT NULL REFERENCES clientes(id) ON DELETE CASCADE,
  sistema_id INTEGER NOT NULL REFERENCES sistemas(id),
  plano TEXT NOT NULL,
  valor_centavos INTEGER NOT NULL,
  ciclo TEXT NOT NULL DEFAULT 'mensal' CHECK (ciclo IN ('mensal','trimestral','anual')),
  dia_vencimento INTEGER NOT NULL DEFAULT 10,
  inicio TEXT NOT NULL,
  fim TEXT,
  status TEXT NOT NULL DEFAULT 'ativa' CHECK (status IN ('ativa','suspensa','cancelada')),
  externo_id TEXT,
  UNIQUE (sistema_id, externo_id)
);

CREATE TABLE IF NOT EXISTS faturas (
  id INTEGER PRIMARY KEY,
  cliente_id INTEGER NOT NULL REFERENCES clientes(id) ON DELETE CASCADE,
  sistema_id INTEGER NOT NULL REFERENCES sistemas(id),
  assinatura_id INTEGER REFERENCES assinaturas(id) ON DELETE SET NULL,
  descricao TEXT NOT NULL,
  competencia TEXT NOT NULL,
  valor_centavos INTEGER NOT NULL,
  vencimento TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'pendente' CHECK (status IN ('pendente','paga','cancelada')),
  pago_em TEXT,
  forma_pagamento TEXT,
  externo_id TEXT,
  criado_em TEXT NOT NULL DEFAULT (datetime('now')),
  UNIQUE (sistema_id, externo_id),
  UNIQUE (assinatura_id, competencia)
);
CREATE INDEX IF NOT EXISTS idx_faturas_venc ON faturas(vencimento);

CREATE TABLE IF NOT EXISTS despesas_recorrentes (
  id INTEGER PRIMARY KEY,
  sistema_id INTEGER REFERENCES sistemas(id),
  categoria TEXT NOT NULL,
  descricao TEXT NOT NULL,
  fornecedor TEXT,
  valor_centavos INTEGER NOT NULL,
  dia_vencimento INTEGER NOT NULL DEFAULT 5,
  inicio TEXT NOT NULL,
  fim TEXT,
  ativa INTEGER NOT NULL DEFAULT 1
);

CREATE TABLE IF NOT EXISTS despesas (
  id INTEGER PRIMARY KEY,
  sistema_id INTEGER REFERENCES sistemas(id),
  recorrente_id INTEGER REFERENCES despesas_recorrentes(id) ON DELETE SET NULL,
  categoria TEXT NOT NULL,
  descricao TEXT NOT NULL,
  fornecedor TEXT,
  competencia TEXT NOT NULL,
  valor_centavos INTEGER NOT NULL,
  vencimento TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'a_pagar' CHECK (status IN ('a_pagar','paga','cancelada')),
  pago_em TEXT,
  externo_id TEXT,
  criado_em TEXT NOT NULL DEFAULT (datetime('now')),
  UNIQUE (recorrente_id, competencia)
);
CREATE INDEX IF NOT EXISTS idx_despesas_venc ON despesas(vencimento);

CREATE TABLE IF NOT EXISTS usuarios (
  id INTEGER PRIMARY KEY,
  nome TEXT NOT NULL,
  email TEXT NOT NULL UNIQUE,
  senha_hash TEXT NOT NULL,
  papel TEXT NOT NULL DEFAULT 'leitura' CHECK (papel IN ('admin','financeiro','atendimento','leitura')),
  sistemas TEXT,
  ativo INTEGER NOT NULL DEFAULT 1,
  sessao_versao INTEGER NOT NULL DEFAULT 1,
  trocar_senha INTEGER NOT NULL DEFAULT 0,
  ultimo_acesso TEXT,
  criado_em TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS auditoria (
  id INTEGER PRIMARY KEY,
  usuario_id INTEGER,
  email TEXT,
  evento TEXT NOT NULL,
  detalhe TEXT,
  ip TEXT,
  criado_em TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX IF NOT EXISTS idx_auditoria_data ON auditoria(criado_em);

CREATE TABLE IF NOT EXISTS cobranca_contatos (
  id INTEGER PRIMARY KEY,
  fatura_id INTEGER NOT NULL REFERENCES faturas(id) ON DELETE CASCADE,
  usuario_id INTEGER,
  usuario_nome TEXT,
  canal TEXT NOT NULL DEFAULT 'whatsapp',
  observacao TEXT,
  criado_em TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX IF NOT EXISTS idx_cobranca_fatura ON cobranca_contatos(fatura_id);

CREATE TABLE IF NOT EXISTS leads_zapflow (
  contato_id TEXT PRIMARY KEY,
  situacao TEXT NOT NULL CHECK (situacao IN ('cadastrado','ignorado')),
  cliente_id INTEGER REFERENCES clientes(id) ON DELETE SET NULL,
  usuario_nome TEXT,
  criado_em TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS eventos_integracao (
  id INTEGER PRIMARY KEY,
  sistema_id INTEGER REFERENCES sistemas(id),
  direcao TEXT NOT NULL CHECK (direcao IN ('entrada','saida','sync')),
  tipo TEXT NOT NULL,
  status TEXT NOT NULL CHECK (status IN ('ok','erro','ignorado')),
  mensagem TEXT,
  payload TEXT,
  criado_em TEXT NOT NULL DEFAULT (datetime('now'))
);
`;

const SISTEMAS_PADRAO = [
  { slug: "portal", sso: 0, nome: "Portal (Área do Cliente + Admin)", status: "producao", cor: "#2a6fdb",
    descricao: "Portal da CZ Sistemas: área do cliente e painel administrativo." },
  { slug: "contabil", sso: 0, nome: "Sistema Contábil", status: "homologacao", cor: "#8a5cf6",
    descricao: "Sistema contábil, em homologação." },
  { slug: "minhas-financas", sso: 0, nome: "Minhas Finanças", status: "producao", cor: "#16a34a",
    descricao: "App de finanças pessoais." },
  { slug: "zapflow", sso: 1, nome: "ZapFlow (Atendimento e CRM)", status: "producao", cor: "#ea580c",
    descricao: "Atendimento por WhatsApp, CRM, funil e agenda. Fica separado do escritório." },
];

/** Colunas adicionadas depois da primeira versão (bancos antigos recebem via ALTER TABLE). */
const MIGRACOES: [string, string, string, string?][] = [
  ["sistemas", "app_url", "TEXT"],
  ["despesas", "externo_id", "TEXT"],
  ["sistemas", "sso", "INTEGER NOT NULL DEFAULT 0", "UPDATE sistemas SET sso = 1 WHERE slug = 'zapflow'"],
  ["sistemas", "sso_endpoint", "TEXT"],
  ["clientes", "regime", "TEXT"],
  ["clientes", "horas_mes", "REAL"],
  ["sistemas", "area", "TEXT NOT NULL DEFAULT 'escritorio'", "UPDATE sistemas SET area = 'zapflow' WHERE slug = 'zapflow'"],
  ["clientes", "anotacoes", "TEXT"],
];

function migrar(db: DatabaseSync) {
  for (const [tabela, coluna, tipo, depois] of MIGRACOES) {
    const cols = db.prepare(`PRAGMA table_info(${tabela})`).all() as { name: string }[];
    if (!cols.some((c) => c.name === coluna)) {
      db.exec(`ALTER TABLE ${tabela} ADD COLUMN ${coluna} ${tipo}`);
      if (depois) db.exec(depois);
    }
  }
  db.exec("CREATE UNIQUE INDEX IF NOT EXISTS uq_despesas_externo ON despesas(sistema_id, externo_id)");
}

export type DB = DatabaseSync;

function abrir(arquivo: string): DatabaseSync {
  if (arquivo !== ":memory:") fs.mkdirSync(path.dirname(arquivo), { recursive: true });
  const db = new DatabaseSync(arquivo);
  db.exec("PRAGMA journal_mode = WAL; PRAGMA foreign_keys = ON;");
  db.exec(SCHEMA);
  migrar(db);
  garantirTabela(db);
  prepararObrigacoes(db);
  prepararExtrato(db);
  prepararDocumentos(db);
  prepararReajustes(db);
  prepararRisco(db);
  prepararIndicacoes(db);
  aplicarMigracoes(db);
  const ins = db.prepare(
    "INSERT OR IGNORE INTO sistemas (slug, nome, status, descricao, cor, sso, area) VALUES (?, ?, ?, ?, ?, ?, ?)"
  );
  for (const s of SISTEMAS_PADRAO) ins.run(s.slug, s.nome, s.status, s.descricao, s.cor, s.sso, s.slug === "zapflow" ? "zapflow" : "escritorio");
  semearAdmin(db);
  return db;
}

const g = globalThis as unknown as { __centralDb?: DatabaseSync };

export function getDb(): DatabaseSync {
  if (!g.__centralDb) {
    const arquivo = process.env.DATABASE_PATH || path.join(process.cwd(), "data", "central.db");
    // restauração de backup preparada em Configurações › Backup: aplica antes de abrir o banco
    const restaurado = aplicarRestauracaoPendente(path.dirname(path.resolve(arquivo)), path.resolve(arquivo));
    if (restaurado) console.log(`[central] backup restaurado: ${restaurado}`);
    g.__centralDb = abrir(arquivo);
  }
  return g.__centralDb;
}

/** Usado nos testes e scripts. */
export function abrirBanco(arquivo: string): DatabaseSync {
  return abrir(arquivo);
}

let savepoints = 0;
/** Transação; dentro de outra transação vira SAVEPOINT (ex.: "Abrir o mês" junta várias gerações numa só). */
export function transacao<T>(db: DatabaseSync, fn: () => T): T {
  if ((db as unknown as { isTransaction?: boolean }).isTransaction) {
    const sp = `sp${++savepoints}`;
    db.exec(`SAVEPOINT ${sp}`);
    try {
      const r = fn();
      db.exec(`RELEASE ${sp}`);
      return r;
    } catch (e) {
      db.exec(`ROLLBACK TO ${sp}`);
      db.exec(`RELEASE ${sp}`);
      throw e;
    }
  }
  db.exec("BEGIN");
  try {
    const r = fn();
    db.exec("COMMIT");
    return r;
  } catch (e) {
    db.exec("ROLLBACK");
    throw e;
  }
}
