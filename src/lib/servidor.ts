import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { aplicarRestauracaoPendente, desempacotar, gravarConfigBackup, lerConfigBackup, PENDENTE } from "./backup.ts";
import type { DB } from "./db.ts";

/**
 * Central num servidor da internet (hospedagem com Node.js ou VPS), sem o iniciador do Windows.
 * O iniciador é scripts/servidor.ts; aqui ficam as conferências, para os testes.
 */

/** config.env / servidor.env: CHAVE=valor, com # para comentário. */
export function lerEnv(arquivo: string): Record<string, string> {
  const out: Record<string, string> = {};
  if (!fs.existsSync(arquivo)) return out;
  for (const linha of fs.readFileSync(arquivo, "utf8").replace(/^\uFEFF/, "").split(/\r?\n/)) {
    const m = linha.match(/^\s*([A-Z0-9_]+)\s*=\s*(.*?)\s*$/);
    if (m) out[m[1]] = m[2].replace(/^["']|["']$/g, "");
  }
  return out;
}

/** Pasta que o site mostra para qualquer pessoa: a Central não pode ficar ali. */
export function pastaPublica(p: string): boolean {
  return p.split(/[\\/]/).some((x) => /^(public_html|www|htdocs|public_ftp|httpdocs)$/i.test(x));
}

/** Endereço público da Central: só https (http só para testar no próprio computador). Devolve o problema ou null. */
export function problemaEndereco(url: string | undefined): string | null {
  if (!url) return "Falta o endereço da Central. Preencha CENTRAL_PUBLIC_URL em dados/servidor.env (ex.: https://central.seudominio.com.br).";
  let u: URL;
  try { u = new URL(url); } catch { return `CENTRAL_PUBLIC_URL não é um endereço válido: ${url}`; }
  if (u.protocol === "https:" || ["localhost", "127.0.0.1"].includes(u.hostname)) return u.pathname === "/" ? null : "CENTRAL_PUBLIC_URL não pode ter pasta depois do endereço. Use um subdomínio, como https://central.seudominio.com.br.";
  return "CENTRAL_PUBLIC_URL precisa começar com https://. Sem isso, a senha passaria aberta pela internet.";
}

/**
 * Traz os dados do computador: dados/trazer/ com UM backup .czbak e o senha.txt.
 * Só entra num servidor vazio: nunca passa por cima de uma Central que já tem usuário. A senha é apagada no fim.
 */
export function trazerBackup(dados: string, jaTemUsuarios: boolean): string | null {
  const pasta = path.join(dados, "trazer");
  if (!fs.existsSync(pasta)) return null;
  const arqs = fs.readdirSync(pasta).filter((f) => f.toLowerCase().endsWith(".czbak"));
  if (!arqs.length) return null;
  if (jaTemUsuarios) throw new Error("Há um backup em dados/trazer, mas esta Central já tem dados. Nada foi trocado. Tire o arquivo de lá ou restaure pela tela, em Configurações › Backup.");
  if (arqs.length > 1) throw new Error("Deixe só um backup .czbak em dados/trazer.");
  const arqSenha = path.join(pasta, "senha.txt"), origem = path.join(pasta, arqs[0]);
  if (!fs.existsSync(arqSenha)) throw new Error("Falta o arquivo dados/trazer/senha.txt com a senha do backup.");
  const senha = fs.readFileSync(arqSenha, "utf8").replace(/^\uFEFF/, "").replace(/[\r\n]+$/, "");
  const itens = desempacotar(fs.readFileSync(origem), senha);
  if (!itens.some((i) => i.nome === "central.db") || !itens.some((i) => i.nome === ".chave-nfse"))
    throw new Error("O backup não tem o banco e a chave dos segredos. Faça outro em Configurações › Backup e traga esse.");
  const pend = path.join(dados, PENDENTE);
  fs.rmSync(pend, { recursive: true, force: true });
  for (const it of itens) {
    const p = path.resolve(pend, ...it.nome.split("/"));
    if (!p.startsWith(path.resolve(pend) + path.sep)) throw new Error("O backup tem um caminho não permitido.");
    fs.mkdirSync(path.dirname(p), { recursive: true, mode: 0o700 });
    fs.writeFileSync(p, it.dados, { mode: 0o600 });
  }
  fs.writeFileSync(path.join(pend, "pronto.json"), JSON.stringify({ origem: arqs[0], preparado: new Date().toISOString() }));
  aplicarRestauracaoPendente(dados);
  fs.rmSync(arqSenha, { force: true });
  const guarda = path.join(dados, "backups");
  fs.mkdirSync(guarda, { recursive: true, mode: 0o700 });
  fs.renameSync(origem, path.join(guarda, arqs[0]));
  return arqs[0];
}

/** Pasta de backup do Windows (C:\...) não existe no servidor: passa para dados/backups, com a mesma senha e hora. */
export function ajustarPastaBackup(db: DB, dados: string): boolean {
  const c = lerConfigBackup(db);
  if (!/^[A-Za-z]:|^\\\\/.test(c.pasta) && !/^[A-Za-z]:|^\\\\/.test(c.pendrive)) return false;
  gravarConfigBackup(db, { ligado: c.ligado, hora: c.hora, manter: c.manter, pasta: path.join(dados, "backups"), pendrive: "" });
  return true;
}

/** Só uma Central por vez nos mesmos dados (duas abertas derrubam o WhatsApp). Sinal de vida a cada 10 s; vale por 30 s. */
export async function pegarVez(dados: string, esperaMs = 40_000, validadeMs = 30_000): Promise<(() => void) | null> {
  const arq = path.join(dados, "em-uso.txt"), eu = crypto.randomUUID(), fim = Date.now() + esperaMs;
  for (;;) {
    try { fs.writeFileSync(arq, eu, { flag: "wx" }); break; } catch (e) { if ((e as NodeJS.ErrnoException).code !== "EEXIST") throw e; }
    let idade = Infinity;
    try { idade = Date.now() - fs.statSync(arq).mtimeMs; } catch { continue; }
    if (idade > validadeMs) { fs.rmSync(arq, { force: true }); continue; }
    if (Date.now() >= fim) return null;
    await new Promise((r) => setTimeout(r, Math.min(1000, validadeMs)));
  }
  const meu = () => { try { return fs.readFileSync(arq, "utf8") === eu; } catch { return false; } };
  const t = setInterval(() => { if (meu()) fs.utimesSync(arq, new Date(), new Date()); }, 10_000);
  t.unref();
  return () => { clearInterval(t); if (meu()) fs.rmSync(arq, { force: true }); };
}
