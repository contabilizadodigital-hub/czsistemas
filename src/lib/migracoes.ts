import type { DatabaseSync } from "node:sqlite";

/**
 * Migrações reversíveis do banco. Cada uma tem o que fazer para subir e para desfazer.
 * Rodam sozinhas ao abrir o banco (só as que ainda não rodaram), dentro de uma transação.
 * Para desfazer: npm run migracao -- desfazer <id>   (desfaz essa e todas as que vieram depois)
 *
 * Regra: nunca editar uma migração que já foi publicada; criar outra.
 */

type DB = DatabaseSync;

export type Migracao = { id: string; descricao: string; sobe: string[]; desce: string[] };

const coluna = (tabela: string, nome: string, tipo: string) => ({
  sobe: `ALTER TABLE ${tabela} ADD COLUMN ${nome} ${tipo}`,
  desce: `ALTER TABLE ${tabela} DROP COLUMN ${nome}`,
});

function colunas(tabela: string, lista: [string, string][]): Pick<Migracao, "sobe" | "desce"> {
  const cs = lista.map(([n, t]) => coluna(tabela, n, t));
  return { sobe: cs.map((c) => c.sobe), desce: cs.map((c) => c.desce).reverse() };
}

export const MIGRACOES_REVERSIVEIS: Migracao[] = [
  {
    id: "001-endereco-clientes",
    descricao: "Endereço do cliente (para a nota fiscal)",
    ...colunas("clientes", [
      ["cep", "TEXT"], ["logradouro", "TEXT"], ["numero", "TEXT"], ["complemento", "TEXT"],
      ["bairro", "TEXT"], ["municipio", "TEXT"], ["uf", "TEXT"], ["municipio_ibge", "TEXT"],
    ]),
  },
];

function existeColuna(db: DB, sql: string): boolean {
  const m = /ALTER TABLE (\w+) ADD COLUMN (\w+)/i.exec(sql);
  if (!m) return false;
  return (db.prepare(`PRAGMA table_info(${m[1]})`).all() as { name: string }[]).some((c) => c.name === m[2]);
}

export function aplicarMigracoes(db: DB, lista: Migracao[] = MIGRACOES_REVERSIVEIS) {
  db.exec(`CREATE TABLE IF NOT EXISTS schema_migracoes (id TEXT PRIMARY KEY, descricao TEXT, aplicada_em TEXT NOT NULL DEFAULT (datetime('now')))`);
  const feitas = new Set((db.prepare(`SELECT id FROM schema_migracoes`).all() as { id: string }[]).map((r) => r.id));
  for (const m of lista) {
    if (feitas.has(m.id)) continue;
    db.exec("BEGIN");
    try {
      for (const sql of m.sobe) if (!existeColuna(db, sql)) db.exec(sql);
      db.prepare(`INSERT INTO schema_migracoes (id, descricao) VALUES (?, ?)`).run(m.id, m.descricao);
      db.exec("COMMIT");
    } catch (e) { db.exec("ROLLBACK"); throw e; }
  }
}

/** Desfaz a migração `id` e todas as posteriores (da mais nova para a mais antiga). Devolve os ids desfeitos. */
export function desfazerMigracao(db: DB, id: string, lista: Migracao[] = MIGRACOES_REVERSIVEIS): string[] {
  const pos = lista.findIndex((m) => m.id === id);
  if (pos < 0) throw new Error(`Migração não encontrada: ${id}`);
  const feitas = new Set((db.prepare(`SELECT id FROM schema_migracoes`).all() as { id: string }[]).map((r) => r.id));
  const desfeitas: string[] = [];
  for (const m of lista.slice(pos).reverse()) {
    if (!feitas.has(m.id)) continue;
    db.exec("BEGIN");
    try {
      for (const sql of m.desce) db.exec(sql);
      db.prepare(`DELETE FROM schema_migracoes WHERE id = ?`).run(m.id);
      db.exec("COMMIT");
      desfeitas.push(m.id);
    } catch (e) { db.exec("ROLLBACK"); throw e; }
  }
  return desfeitas;
}

export function listarMigracoes(db: DB, lista: Migracao[] = MIGRACOES_REVERSIVEIS) {
  db.exec(`CREATE TABLE IF NOT EXISTS schema_migracoes (id TEXT PRIMARY KEY, descricao TEXT, aplicada_em TEXT NOT NULL DEFAULT (datetime('now')))`);
  const feitas = new Map((db.prepare(`SELECT id, aplicada_em FROM schema_migracoes`).all() as { id: string; aplicada_em: string }[]).map((r) => [r.id, r.aplicada_em]));
  return lista.map((m) => ({ id: m.id, descricao: m.descricao, aplicada_em: feitas.get(m.id) ?? null }));
}
