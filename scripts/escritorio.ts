/**
 * Sobe o escritório inteiro com um comando: Central (porta 3000) + ZapFlow (porta 4180),
 * já ligados (login unificado + sincronização do financeiro).
 *
 *   npm run escritorio:preparar   # 1ª vez / depois de atualizar: instala e compila os dois
 *   npm run escritorio            # inicia
 *
 * Na primeira execução, gera os segredos que faltarem e grava no .env (SESSION_SECRET, SSO_SECRET, ZAPFLOW_TOKEN).
 * Endereços públicos (se acessar por outro computador ou domínio): CENTRAL_PUBLIC_URL e ZAPFLOW_PUBLIC_URL.
 */
import { spawn, type ChildProcess } from "node:child_process";
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { abrirBanco } from "../src/lib/db.ts";

const raiz = process.cwd();
const arqEnv = path.join(raiz, ".env");

function lerEnv(): Record<string, string> {
  if (!fs.existsSync(arqEnv)) return {};
  const out: Record<string, string> = {};
  for (const linha of fs.readFileSync(arqEnv, "utf8").split("\n")) {
    const m = linha.match(/^\s*([A-Z0-9_]+)\s*=\s*(.*)\s*$/);
    if (m) out[m[1]] = m[2].replace(/^["']|["']$/g, "");
  }
  return out;
}

const arquivo = lerEnv();
const env: Record<string, string> = { ...arquivo, ...(process.env as Record<string, string>) };

// Segredos que faltarem: gera e grava no .env para valerem nas próximas vezes
const novos: string[] = [];
for (const chave of ["SESSION_SECRET", "SSO_SECRET", "ZAPFLOW_TOKEN"]) {
  if (!env[chave]) {
    env[chave] = crypto.randomBytes(32).toString("hex");
    novos.push(`${chave}=${env[chave]}`);
  }
}
if (novos.length) {
  fs.appendFileSync(arqEnv, `\n# Gerados por npm run escritorio em ${new Date().toISOString().slice(0, 10)}\n${novos.join("\n")}\n`, { mode: 0o600 });
  console.log(`[escritorio] segredos gerados e salvos no .env: ${novos.map((n) => n.split("=")[0]).join(", ")}`);
}

const portaCentral = env.CENTRAL_PORT || "3000";
const portaZap = env.ZAPFLOW_PORT || "4180";
const urlCentral = (env.CENTRAL_PUBLIC_URL || `http://localhost:${portaCentral}`).replace(/\/+$/, "");
const urlZap = (env.ZAPFLOW_PUBLIC_URL || `http://127.0.0.1:${portaZap}`).replace(/\/+$/, "");
env.NODE_ENV = "production";
env.DATABASE_PATH ||= path.join(raiz, "data", "central.db");

for (const [onde, alvo] of [["Central", ".next/BUILD_ID"], ["ZapFlow", "zapflow/dist/index.html"]]) {
  if (!fs.existsSync(path.join(raiz, alvo))) {
    console.error(`[escritorio] ${onde} ainda não foi compilado. Rode: npm run escritorio:preparar`);
    process.exit(1);
  }
}

// Liga o ZapFlow na Central (API para sincronizar, endereço e login unificado)
const db = abrirBanco(env.DATABASE_PATH);
db.prepare(`UPDATE sistemas SET api_url = ?, api_token = ?, app_url = COALESCE(NULLIF(app_url, ''), ?), sso = 1 WHERE slug = 'zapflow'`)
  .run(`http://127.0.0.1:${portaZap}/api`, env.ZAPFLOW_TOKEN, urlZap);
const semUsuarios = Number((db.prepare("SELECT COUNT(*) q FROM usuarios").get() as { q: number }).q) === 0;
db.close();

const filhos: ChildProcess[] = [];
function iniciar(nome: string, cor: string, cmd: string, args: string[], cwd: string, extra: Record<string, string>) {
  const p: ChildProcess = spawn(cmd, args, { cwd, env: { ...env, ...extra } as NodeJS.ProcessEnv, stdio: ["ignore", "pipe", "pipe"] });
  const prefixo = `\x1b[${cor}m[${nome}]\x1b[0m `;
  const linhas = (b: Buffer) => b.toString().split("\n").filter((l) => l.trim() && !l.includes("ExperimentalWarning") && !l.includes("--trace-warnings"))
    .forEach((l) => console.log(prefixo + l));
  p.stdout!.on("data", linhas);
  p.stderr!.on("data", linhas);
  p.on("exit", (code: number | null) => {
    console.log(`${prefixo}parou (código ${code}). Encerrando o escritório.`);
    encerrar(code ?? 1);
  });
  filhos.push(p);
}

let encerrando = false;
function encerrar(code = 0) {
  if (encerrando) return;
  encerrando = true;
  for (const f of filhos) if (!f.killed) f.kill("SIGTERM");
  setTimeout(() => process.exit(code), 500);
}
process.on("SIGINT", () => encerrar(0));
process.on("SIGTERM", () => encerrar(0));

const bin = (p: string) => path.join(raiz, "node_modules", ".bin", p);
iniciar("central", "34", bin("next"), ["start", "-p", portaCentral], raiz, { SYNC_INTERVAL_MIN: env.SYNC_INTERVAL_MIN || "15" });
iniciar("zapflow", "33", process.execPath, ["server/index.mjs"], path.join(raiz, "zapflow"), {
  PORT: portaZap, HOST: env.ZAPFLOW_HOST || "127.0.0.1", CENTRAL_URL: urlCentral, CENTRAL_TOKEN: env.ZAPFLOW_TOKEN,
});

console.log(`
  Central do Escritório: ${urlCentral}
  ZapFlow:               ${urlZap}  (entra pela Central)
${semUsuarios && !env.ADMIN_PASSWORD ? "\n  Primeiro acesso: abra a Central e crie a conta do administrador.\n" : ""}
  Ctrl+C para parar os dois.
`);
