/**
 * Migrações reversíveis do banco da Central.
 *   npm run migracao                     lista as migrações e se já rodaram
 *   npm run migracao -- desfazer <id>    desfaz <id> e as posteriores (faça backup do banco antes)
 * Usa DATABASE_PATH ou ./data/central.db.
 */
import path from "node:path";
import { DatabaseSync } from "node:sqlite";
import { desfazerMigracao, listarMigracoes } from "../src/lib/migracoes.ts";

const db = new DatabaseSync(process.env.DATABASE_PATH || path.join(process.cwd(), "data", "central.db"));
const [cmd, id] = process.argv.slice(2);
if (cmd === "desfazer") {
  if (!id) { console.error("Informe o id: npm run migracao -- desfazer <id>"); process.exit(1); }
  const feitas = desfazerMigracao(db, id);
  console.log(feitas.length ? `Desfeitas: ${feitas.join(", ")}` : "Nada para desfazer.");
  console.log("Atenção: ao abrir a Central de novo, as migrações rodam outra vez. Volte para a versão anterior do sistema antes de abrir.");
} else {
  for (const m of listarMigracoes(db)) console.log(`${m.aplicada_em ? "✔" : "·"} ${m.id}  ${m.descricao}${m.aplicada_em ? `  (${m.aplicada_em})` : ""}`);
}
