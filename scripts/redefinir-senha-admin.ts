/**
 * Redefinir-senha-admin: último recurso quando o administrador perdeu a senha E os códigos de recuperação.
 * Só funciona no computador onde a Central está instalada (mexe direto no banco da pasta dados\).
 *
 * - Gera uma senha temporária para o administrador (o primeiro, ou o e-mail passado como argumento).
 * - Desliga a verificação em duas etapas dele (ele cadastra o celular de novo ao entrar).
 * - Derruba as sessões abertas e registra na auditoria.
 *
 * Pacote Windows: dois cliques em "Redefinir-senha-admin.bat".  Desenvolvimento: npm run redefinir-senha -- [email]
 */
import fs from "node:fs";
import path from "node:path";
import { abrirBanco } from "../src/lib/db.ts";
import { redefinirAdminLocal } from "../src/lib/acesso.ts";

const noPacote = path.resolve(path.dirname(process.argv[1]), "..", "dados", "central.db");
const arquivo = process.env.DATABASE_PATH || (fs.existsSync(noPacote) ? noPacote : path.join(process.cwd(), "data", "central.db"));

if (!fs.existsSync(arquivo)) {
  console.error(`Banco não encontrado: ${arquivo}`);
  process.exit(1);
}

try {
  const r = redefinirAdminLocal(abrirBanco(arquivo), process.argv[2]);
  console.log("");
  console.log("  Senha temporária criada.");
  console.log(`  E-mail: ${r.email}`);
  console.log(`  Senha:  ${r.senha}`);
  console.log("");
  console.log("  Entre na Central com ela. Ela pede uma senha nova e o cadastro do celular de novo.");
  console.log("  Depois gere novos códigos de recuperação em Minha conta.");
  console.log("");
} catch (e) {
  console.error(`Erro: ${(e as Error).message}`);
  process.exit(1);
}
