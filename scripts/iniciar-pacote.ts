/**
 * Iniciador do pacote para Windows (Central do Escritório.exe chama este arquivo).
 *
 * Estrutura do pacote:
 *   Central do Escritório.exe     abre um console e roda: node\node.exe app\iniciar.cjs
 *   node\node.exe                 Node.js (não precisa instalar nada)
 *   app\central\                  Central (Next.js standalone)
 *   app\zapflow\                  ZapFlow
 *   dados\                        tudo que é seu: config.env, central.db, zapflow\ (WhatsApp, CRM), logs\
 *
 * Atualizar = trocar as pastas node\ e app\ (e o .exe). A pasta dados\ nunca é tocada pela atualização.
 * Pela tela (Configurações › Diagnóstico): a atualização fica preparada em dados\atualizacao\ e é aplicada aqui,
 * ao abrir; a versão nova abre "em teste" e, se falhar, volta a anterior com o banco de antes (src/lib/atualizacao.ts).
 */
import { spawn, type ChildProcess } from "node:child_process";
import crypto from "node:crypto";
import fs from "node:fs";
import http from "node:http";
import path from "node:path";
import { abrirBanco } from "../src/lib/db.ts";
import { aplicarRestauracaoPendente } from "../src/lib/backup.ts";
import { conferirBanco, marcarTeste, supervisionarAtualizacao } from "../src/lib/atualizacao.ts";
import { listarMigracoes } from "../src/lib/migracoes.ts";

const raiz = path.resolve(path.dirname(process.argv[1]), "..");
const app = path.join(raiz, "app");
const dados = path.join(raiz, "dados");
const arqConfig = path.join(dados, "config.env");
fs.mkdirSync(path.join(dados, "logs"), { recursive: true });
fs.mkdirSync(path.join(dados, "zapflow"), { recursive: true });

const log = fs.createWriteStream(path.join(dados, "logs", `escritorio-${new Date().toISOString().slice(0, 10)}.log`), { flags: "a" });
function escrever(linha: string) {
  console.log(linha);
  log.write(`${new Date().toISOString()} ${linha.replace(/\x1b\[[0-9;]*m/g, "")}\n`);
}

/* --------------------------- configuração --------------------------- */

function lerConfig(): Record<string, string> {
  if (!fs.existsSync(arqConfig)) return {};
  const out: Record<string, string> = {};
  for (const linha of fs.readFileSync(arqConfig, "utf8").split(/\r?\n/)) {
    const m = linha.match(/^\s*([A-Z0-9_]+)\s*=\s*(.*?)\s*$/);
    if (m) out[m[1]] = m[2].replace(/^["']|["']$/g, "");
  }
  return out;
}

if (!fs.existsSync(arqConfig)) {
  fs.writeFileSync(arqConfig, [
    "# Configuração da Central do Escritório (gerada na primeira execução).",
    "# Os segredos abaixo foram criados só para este computador. Não compartilhe este arquivo.",
    "",
    "# Portas",
    "CENTRAL_PORT=3000",
    "ZAPFLOW_PORT=4180",
    "",
    "# Para outros computadores da rede acessarem, troque para 0.0.0.0 e use o IP desta máquina",
    "CENTRAL_HOST=127.0.0.1",
    "ZAPFLOW_HOST=127.0.0.1",
    "# CENTRAL_PUBLIC_URL=http://192.168.0.10:3000",
    "# ZAPFLOW_PUBLIC_URL=http://192.168.0.10:4180",
    "",
    "# Sincronização automática (minutos). Depois pode mudar em Configurações > Sincronização.",
    "SYNC_INTERVAL_MIN=15",
    "",
    "# Chave que o Portal usa para consultar a Central (opcional)",
    "# CENTRAL_API_KEY=",
    "",
    "# Segredos",
    "",
  ].join("\r\n"), { mode: 0o600 });
}

const cfg = lerConfig();
const novos: string[] = [];
for (const chave of ["SESSION_SECRET", "SSO_SECRET", "ZAPFLOW_TOKEN"]) {
  if (!cfg[chave]) {
    cfg[chave] = crypto.randomBytes(32).toString("hex");
    novos.push(`${chave}=${cfg[chave]}`);
  }
}
if (novos.length) fs.appendFileSync(arqConfig, novos.join("\r\n") + "\r\n");

const portaCentral = cfg.CENTRAL_PORT || "3000";
const portaZap = cfg.ZAPFLOW_PORT || "4180";
const urlCentral = (cfg.CENTRAL_PUBLIC_URL || `http://localhost:${portaCentral}`).replace(/\/+$/, "");
const urlZap = (cfg.ZAPFLOW_PUBLIC_URL || `http://127.0.0.1:${portaZap}`).replace(/\/+$/, "");
const databasePath = path.join(dados, "central.db");

/* ------------------------ já está rodando? ------------------------ */

function responde(url: string): Promise<boolean> {
  return new Promise((ok) => {
    const req = http.get(url, { timeout: 1500 }, (r) => { r.resume(); ok(true); });
    req.on("error", () => ok(false));
    req.on("timeout", () => { req.destroy(); ok(false); });
  });
}

function abrirNavegador(url: string) {
  if (process.env.ESCRITORIO_SEM_NAVEGADOR) return;
  if (process.platform === "win32") spawn("cmd", ["/c", "start", "", url], { detached: true, stdio: "ignore" }).unref();
  else if (process.platform === "darwin") spawn("open", [url], { detached: true, stdio: "ignore" }).unref();
  else spawn("xdg-open", [url], { detached: true, stdio: "ignore" }).on("error", () => {}).unref();
}

async function principal() {
  if (await responde(`http://127.0.0.1:${portaCentral}/login`)) {
    escrever("A Central do Escritório já está aberta neste computador. Abrindo o navegador...");
    abrirNavegador(urlCentral);
    setTimeout(() => process.exit(0), 1500);
    return;
  }

  // Backup restaurado em Configurações › Backup: troca os arquivos agora, com tudo fechado
  const restaurado = aplicarRestauracaoPendente(dados, databasePath);
  if (restaurado) {
    escrever(`Backup restaurado: ${restaurado}. Os arquivos anteriores ficaram em dados\\antes-da-restauracao-...`);
    Object.assign(cfg, lerConfig());
  }

  // Atualização preparada pela tela: troca o programa, abre a versão nova em teste e, se falhar, volta a anterior.
  const emTeste = process.env.ESCRITORIO_ATUALIZACAO_TESTE || "";
  if (!emTeste) {
    const nodeNovo = path.join(raiz, "node", process.platform === "win32" ? "node.exe" : "node");
    const s = await supervisionarAtualizacao({
      raiz, base: dados, escrever,
      iniciarNovo: (marcador) => spawn(fs.existsSync(nodeNovo) ? nodeNovo : process.execPath, ["--no-warnings", path.join(app, "iniciar.cjs")], {
        cwd: raiz, stdio: "inherit", detached: process.platform !== "win32",
        env: { ...process.env, ESCRITORIO_ATUALIZACAO_TESTE: marcador } as NodeJS.ProcessEnv,
      }),
    });
    if (s.estado === "ok") {
      // a versão nova segue aberta nesta janela; esta (a anterior) só espera ela fechar
      const fechar = () => { try { s.filho.kill(); } catch { /* já fechou */ } };
      process.on("SIGINT", fechar);
      process.on("SIGTERM", fechar);
      s.filho.on("exit", (c) => process.exit(c ?? 0));
      return;
    }
    if (s.estado === "voltou") Object.assign(cfg, lerConfig());
  }

  // Liga o ZapFlow na Central (API, endereço e login unificado). Abrir o banco aplica as migrações.
  let db;
  try { db = abrirBanco(databasePath); } catch (e) {
    if (emTeste) marcarTeste(emTeste, false, `migração falhou: ${(e as Error).message}`);
    throw e;
  }
  db.prepare(`UPDATE sistemas SET api_url = ?, api_token = ?, app_url = COALESCE(NULLIF(app_url, ''), ?), sso = 1 WHERE slug = 'zapflow'`)
    .run(`http://127.0.0.1:${portaZap}/api`, cfg.ZAPFLOW_TOKEN, urlZap);
  db.close();

  const env = {
    ...process.env, ...cfg,
    NODE_ENV: "production", DATABASE_PATH: databasePath, NEXT_TELEMETRY_DISABLED: "1",
  } as NodeJS.ProcessEnv;

  const filhos: ChildProcess[] = [];
  let encerrando = false;
  const encerrar = (code = 0) => {
    if (encerrando) return;
    encerrando = true;
    for (const f of filhos) if (!f.killed) f.kill();
    setTimeout(() => process.exit(code), 800);
  };
  process.on("SIGINT", () => encerrar(0));
  process.on("SIGTERM", () => encerrar(0));

  const iniciar = (nome: string, cor: string, script: string, cwd: string, extra: Record<string, string>) => {
    const p = spawn(process.execPath, [script], { cwd, env: { ...env, ...extra } as NodeJS.ProcessEnv, stdio: ["ignore", "pipe", "pipe"], windowsHide: true });
    const prefixo = `\x1b[${cor}m[${nome}]\x1b[0m `;
    const linhas = (b: Buffer) => b.toString().split(/\r?\n/)
      .filter((l) => l.trim() && !l.includes("ExperimentalWarning") && !l.includes("--trace-warnings"))
      .forEach((l) => escrever(prefixo + l));
    p.stdout!.on("data", linhas);
    p.stderr!.on("data", linhas);
    p.on("exit", (code) => {
      if (encerrando) return;
      escrever(`${prefixo}parou (código ${code}). Encerrando o escritório. Veja o log em dados\\logs.`);
      encerrar(code ?? 1);
    });
    filhos.push(p);
  };

  iniciar("central", "34", path.join(app, "central", "server.js"), path.join(app, "central"), {
    PORT: portaCentral, HOSTNAME: cfg.CENTRAL_HOST || "127.0.0.1", SYNC_INTERVAL_MIN: cfg.SYNC_INTERVAL_MIN || "15",
  });
  iniciar("zapflow", "33", path.join(app, "zapflow", "server", "index.mjs"), path.join(app, "zapflow"), {
    PORT: portaZap, HOST: cfg.ZAPFLOW_HOST || "127.0.0.1", CENTRAL_URL: urlCentral, CENTRAL_TOKEN: cfg.ZAPFLOW_TOKEN,
    ZAPFLOW_DATA_DIR: path.join(dados, "zapflow"),
  });

  for (let i = 0; i < 60 && !(await responde(`http://127.0.0.1:${portaCentral}/login`)); i++) await new Promise((r) => setTimeout(r, 500));
  if (emTeste) {
    // versão nova em teste: confere antes de dizer ao iniciador anterior que deu certo
    let problema: string | null = null;
    if (!(await responde(`http://127.0.0.1:${portaCentral}/login`))) problema = "a Central não respondeu";
    else {
      for (let i = 0; i < 40 && !(await responde(`http://127.0.0.1:${portaZap}/`)); i++) await new Promise((r) => setTimeout(r, 500));
      if (!(await responde(`http://127.0.0.1:${portaZap}/`))) problema = "o ZapFlow não respondeu";
    }
    if (!problema) {
      const d = abrirBanco(databasePath);
      try { problema = conferirBanco(d, listarMigracoes(d)); } finally { d.close(); }
    }
    if (problema) {
      escrever(`Conferência da versão nova: ${problema}.`);
      marcarTeste(emTeste, false, problema);
      encerrar(3);
      return;
    }
    marcarTeste(emTeste, true);
  }
  escrever("");
  escrever("  ==================================================");
  escrever(`   Central do Escritório: ${urlCentral}`);
  escrever(`   ZapFlow:               ${urlZap}  (entra pela Central)`);
  escrever("   Seus dados ficam na pasta 'dados'. Faça backup dela.");
  escrever("   Para parar: feche esta janela.");
  escrever("  ==================================================");
  escrever("");
  abrirNavegador(urlCentral);
}

principal().catch((e) => {
  escrever(`Erro ao iniciar: ${(e as Error).stack ?? e}`);
  process.exit(1);
});
