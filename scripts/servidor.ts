/**
 * Iniciador da Central num servidor (hospedagem com Node.js ou VPS). No pacote: servidor.cjs, ao lado de central/ e dados/.
 * Roda tudo num processo só, como as hospedagens pedem (elas escolhem a porta em PORT).
 * Recusa abrir quando ficaria insegura: em pasta pública, sem https ou sem nenhum administrador.
 */
import crypto from "node:crypto";
import fs from "node:fs";
import { createRequire } from "node:module";
import path from "node:path";
import { abrirBanco } from "../src/lib/db.ts";
import { aplicarRestauracaoPendente } from "../src/lib/backup.ts";
import { ajustarPastaBackup, lerEnv, pastaPublica, pegarVez, problemaEndereco, trazerBackup } from "../src/lib/servidor.ts";
import { contarUsuarios, semearAdmin } from "../src/lib/usuarios.ts";

process.env.TZ ||= "America/Sao_Paulo";
process.umask(0o077); // banco, chave e backups: só o dono lê
const raiz = fs.realpathSync(__dirname);
const dados = path.resolve(process.env.CENTRAL_DADOS || path.join(raiz, "dados"));

function dizer(m: string) {
  console.log(`[central] ${m}`);
  try { fs.appendFileSync(path.join(dados, "logs", "servidor.log"), `${new Date().toISOString()} ${m}\n`); } catch { /* pasta ainda não existe */ }
}

async function principal() {
  if (Number(process.versions.node.split(".")[0]) < 22) throw new Error(`Precisa do Node.js 22 ou mais novo. Aqui é o ${process.versions.node}.`);
  if (pastaPublica(raiz) || pastaPublica(dados)) throw new Error("A Central está dentro da pasta pública do site. Mova a pasta inteira para fora de public_html.");
  fs.mkdirSync(path.join(dados, "logs"), { recursive: true });
  fs.chmodSync(dados, 0o700);
  const soltar = await pegarVez(dados);
  if (!soltar) throw new Error("Já existe outra Central aberta com estes dados. Feche a outra ou deixe só uma instância na hospedagem.");
  process.on("exit", soltar);
  for (const s of ["SIGTERM", "SIGINT"] as const) process.on(s, () => setTimeout(() => process.exit(0), 1500));

  const banco = path.join(dados, "central.db");
  process.env.DATABASE_PATH = banco;
  const usuarios = () => { if (!fs.existsSync(banco)) return 0; const d = abrirBanco(banco); try { return contarUsuarios(d); } finally { d.close(); } };
  // restauração pedida pela tela vem antes; depois, os dados trazidos do computador (só em servidor vazio)
  const restaurado = aplicarRestauracaoPendente(dados, banco) ?? trazerBackup(dados, usuarios() > 0);
  if (restaurado) dizer(`Dados trazidos do backup ${restaurado}.`);

  const arqConfig = path.join(dados, "config.env");
  const doComputador = lerEnv(arqConfig);
  for (const k of ["SESSION_SECRET", "SSO_SECRET"]) if (!doComputador[k]) {
    doComputador[k] = crypto.randomBytes(32).toString("hex");
    fs.appendFileSync(arqConfig, `${k}=${doComputador[k]}\n`);
  }
  // endereço e porta do computador não valem aqui
  for (const k of ["CENTRAL_PORT", "CENTRAL_HOST", "CENTRAL_PUBLIC_URL", "PORT", "HOSTNAME"]) delete doComputador[k];
  const cfg = { ...doComputador, ...lerEnv(path.join(dados, "servidor.env")) };
  for (const [k, v] of Object.entries(cfg)) if (!k.startsWith("ZAPFLOW_")) process.env[k] ||= v;

  const ruim = problemaEndereco(process.env.CENTRAL_PUBLIC_URL);
  if (ruim) throw new Error(ruim);
  if (process.env.CENTRAL_PUBLIC_URL!.startsWith("https:")) process.env.COOKIE_SECURE = "1";

  const db = abrirBanco(banco); // aplica as migrações
  try {
    semearAdmin(db);
    if (!contarUsuarios(db)) throw new Error("Sem nenhum usuário, a primeira pessoa que abrisse o endereço viraria administradora. Traga o backup em dados/trazer ou preencha CENTRAL_ADMIN_EMAIL e ADMIN_PASSWORD em dados/servidor.env.");
    if (ajustarPastaBackup(db, dados)) dizer("Backup automático agora grava em dados/backups. Baixe uma cópia para fora do servidor toda semana.");
  } finally { db.close(); }
  delete process.env.ADMIN_PASSWORD;

  Object.assign(process.env, { NODE_ENV: "production", NEXT_TELEMETRY_DISABLED: "1", PORT: process.env.PORT || "3000", HOSTNAME: process.env.CENTRAL_ESCUTAR || "127.0.0.1" });
  dizer(`Abrindo em ${process.env.CENTRAL_PUBLIC_URL}`);
  createRequire(path.join(raiz, "servidor.cjs"))("./central/server.js");
}

principal().catch((e) => {
  dizer(`NÃO ABRIU: ${(e as Error).message}`);
  process.exit(1);
});
