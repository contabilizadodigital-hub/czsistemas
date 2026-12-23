import { plural } from "./util.ts";
import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import zlib from "node:zlib";
import { DatabaseSync } from "node:sqlite";
import { cifrar, decifrar } from "./nfse/certificado.ts";

/**
 * Backup criptografado da Central: um arquivo .czbak com
 *   central.db (cópia consistente), config.env, a chave dos segredos (.chave-nfse) e a pasta zapflow\.
 *
 * Formato (sem biblioteca externa):
 *   "CZBAK001" | sal (16) | iv (12) | dados cifrados (AES-256-GCM) | tag (16)
 *   chave = scrypt(senha do backup, sal). Dentro: gzip de uma sequência de
 *   [tamanho do nome u16][nome utf8][tamanho u64][bytes].
 *
 * Restaurar nunca troca os arquivos com a Central aberta: prepara em "restauracao-pendente\" e aplica
 * quando a Central abre de novo (antes do banco).
 */

type DB = DatabaseSync;

const MAGICO = Buffer.from("CZBAK001");
const PREFIXO = "central-backup-";
const EXT = ".czbak";
const SCRYPT = { N: 1 << 15, r: 8, p: 1, maxmem: 64 * 1024 * 1024 };
export const PENDENTE = "restauracao-pendente";

export type ItemBackup = { nome: string; dados: Buffer };
export type InfoArquivo = { arquivo: string; nome: string; tamanho: number; criado: Date };

/** Pasta "dados" (onde fica o banco) e o arquivo do banco. */
export function pastaDados(): { base: string; banco: string } {
  const banco = path.resolve(process.env.DATABASE_PATH || path.join(process.cwd(), "data", "central.db"));
  return { base: path.dirname(banco), banco };
}

/* ------------------------------ formato ------------------------------ */

function chaveDe(senha: string, sal: Buffer): Buffer {
  return crypto.scryptSync(senha, sal, 32, SCRYPT);
}

export function empacotar(itens: ItemBackup[], senha: string): Buffer {
  const partes: Buffer[] = [];
  for (const it of itens) {
    const nome = Buffer.from(it.nome, "utf8");
    const cab = Buffer.alloc(2 + nome.length + 8);
    cab.writeUInt16BE(nome.length, 0);
    nome.copy(cab, 2);
    cab.writeBigUInt64BE(BigInt(it.dados.length), 2 + nome.length);
    partes.push(cab, it.dados);
  }
  const claro = zlib.gzipSync(Buffer.concat(partes), { level: 6 });
  const sal = crypto.randomBytes(16), iv = crypto.randomBytes(12);
  const c = crypto.createCipheriv("aes-256-gcm", chaveDe(senha, sal), iv);
  const corpo = Buffer.concat([c.update(claro), c.final()]);
  return Buffer.concat([MAGICO, sal, iv, corpo, c.getAuthTag()]);
}

/** Abre e confere a integridade (a tag do GCM falha se o arquivo foi alterado ou a senha está errada). */
export function desempacotar(arquivo: Buffer, senha: string): ItemBackup[] {
  if (arquivo.length < 8 + 16 + 12 + 16 || !arquivo.subarray(0, 8).equals(MAGICO)) throw new Error("Este arquivo não é um backup da Central.");
  const sal = arquivo.subarray(8, 24), iv = arquivo.subarray(24, 36);
  const corpo = arquivo.subarray(36, arquivo.length - 16), tag = arquivo.subarray(arquivo.length - 16);
  let claro: Buffer;
  try {
    const d = crypto.createDecipheriv("aes-256-gcm", chaveDe(senha, sal), iv);
    d.setAuthTag(tag);
    claro = zlib.gunzipSync(Buffer.concat([d.update(corpo), d.final()]));
  } catch {
    throw new Error("Senha do backup errada ou arquivo danificado.");
  }
  const itens: ItemBackup[] = [];
  let i = 0;
  while (i < claro.length) {
    const n = claro.readUInt16BE(i); i += 2;
    const nome = claro.subarray(i, i + n).toString("utf8"); i += n;
    const t = Number(claro.readBigUInt64BE(i)); i += 8;
    if (!nomeSeguro(nome) || i + t > claro.length) throw new Error("Arquivo de backup danificado.");
    itens.push({ nome, dados: claro.subarray(i, i + t) });
    i += t;
  }
  return itens;
}

/** Só caminhos relativos simples (nada de "..", raiz ou letra de unidade). */
function nomeSeguro(nome: string): boolean {
  if (!nome || nome.includes("\0") || nome.includes("\\") || nome.startsWith("/") || /^[A-Za-z]:/.test(nome)) return false;
  return nome.split("/").every((p) => p && p !== "." && p !== "..");
}

/* ------------------------------ juntar ------------------------------ */

const ehSqlite = (f: string) => /\.(db|sqlite|sqlite3)$/i.test(f);
const ehAuxiliar = (f: string) => /-(wal|shm|journal)$/i.test(f);

/** Cópia consistente de um banco SQLite (mesmo aberto por outro processo). */
function copiaSqlite(arquivo: string): Buffer {
  const tmp = path.join(os.tmpdir(), `czbak-${crypto.randomBytes(6).toString("hex")}.db`);
  try {
    const db = new DatabaseSync(arquivo, { readOnly: true });
    try { db.prepare("VACUUM INTO ?").run(tmp); } finally { db.close(); }
    return fs.readFileSync(tmp);
  } finally {
    fs.rmSync(tmp, { force: true });
  }
}

function pastaInteira(dir: string, prefixo: string, out: ItemBackup[]) {
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    const p = path.join(dir, e.name), nome = `${prefixo}/${e.name}`;
    if (e.isDirectory()) pastaInteira(p, nome, out);
    else if (e.isFile() && !ehAuxiliar(e.name)) out.push({ nome, dados: ehSqlite(e.name) ? copiaSqlite(p) : fs.readFileSync(p) });
  }
}

/** O que entra no backup: banco da Central (pela conexão aberta), config.env, chave dos segredos e a pasta zapflow (dados antigos, se ainda existir). */
export function juntarItens(db: DB, base: string): ItemBackup[] {
  const tmp = path.join(os.tmpdir(), `czbak-${crypto.randomBytes(6).toString("hex")}.db`);
  const itens: ItemBackup[] = [];
  try {
    db.prepare("VACUUM INTO ?").run(tmp);
    itens.push({ nome: "central.db", dados: fs.readFileSync(tmp) });
  } finally {
    fs.rmSync(tmp, { force: true });
  }
  for (const f of ["config.env", ".chave-nfse"]) {
    const p = path.join(base, f);
    if (fs.existsSync(p)) itens.push({ nome: f, dados: fs.readFileSync(p) });
  }
  const zap = path.join(base, "zapflow");
  if (fs.existsSync(zap)) pastaInteira(zap, "zapflow", itens);
  return itens;
}

/* ------------------------------ configuração ------------------------------ */

export type ConfigBackup = { ligado: boolean; hora: string; pasta: string; pendrive: string; manter: number; senha: string | null };

const CFG_PADRAO = { ligado: false, hora: "12:00", pasta: "", pendrive: "", manter: 30 };

export function lerConfigBackup(db: DB): ConfigBackup {
  const r = db.prepare(`SELECT valor FROM configuracoes WHERE chave = 'backup'`).get() as { valor: string } | undefined;
  const c = { ...CFG_PADRAO, ...(r ? JSON.parse(r.valor) : {}) } as typeof CFG_PADRAO & { senha_cifrada?: string };
  let senha: string | null = null;
  if (c.senha_cifrada) {
    try { senha = decifrar(Buffer.from(c.senha_cifrada, "base64")).toString("utf8"); } catch { senha = null; }
  }
  return { ligado: Boolean(c.ligado), hora: c.hora, pasta: c.pasta, pendrive: c.pendrive, manter: c.manter, senha };
}

/** Grava a configuração. senha: string = trocar; undefined = manter a atual. A senha fica criptografada. */
export function gravarConfigBackup(db: DB, c: Omit<ConfigBackup, "senha">, senha?: string) {
  if (!/^([01]\d|2[0-3]):[0-5]\d$/.test(c.hora)) throw new Error("Hora inválida (use HH:MM).");
  if (!Number.isInteger(c.manter) || c.manter < 1 || c.manter > 365) throw new Error("Quantidade de backups a manter: de 1 a 365.");
  if (c.ligado && !c.pasta.trim()) throw new Error("Informe a pasta do backup.");
  const atual = db.prepare(`SELECT valor FROM configuracoes WHERE chave = 'backup'`).get() as { valor: string } | undefined;
  let senhaCifrada = atual ? (JSON.parse(atual.valor).senha_cifrada as string | undefined) : undefined;
  if (senha !== undefined) {
    if (senha.length < 10) throw new Error("A senha do backup precisa ter pelo menos 10 caracteres.");
    senhaCifrada = cifrar(Buffer.from(senha, "utf8")).toString("base64");
  }
  if (c.ligado && !senhaCifrada) throw new Error("Defina a senha do backup.");
  const valor = JSON.stringify({ ligado: c.ligado, hora: c.hora, pasta: c.pasta.trim(), pendrive: c.pendrive.trim(), manter: c.manter, senha_cifrada: senhaCifrada });
  db.prepare(`INSERT INTO configuracoes (chave, valor, atualizado_em) VALUES ('backup', ?, datetime('now'))
              ON CONFLICT(chave) DO UPDATE SET valor = excluded.valor, atualizado_em = excluded.atualizado_em`).run(valor);
}

/* ------------------------------ fazer ------------------------------ */

export type Resultado = { ok: boolean; arquivo?: string; tamanho?: number; avisos: string[]; erro?: string };

function nomeArquivo(agora: Date, motivo: string) {
  const t = new Date(agora.getTime() - agora.getTimezoneOffset() * 60_000).toISOString().slice(0, 19).replace(/[T:]/g, "-");
  return `${PREFIXO}${t}${motivo === "antes-de-restaurar" ? "-antes-de-restaurar" : ""}${EXT}`;
}

export function listarBackups(pasta: string): InfoArquivo[] {
  if (!pasta || !fs.existsSync(pasta)) return [];
  return fs.readdirSync(pasta)
    .filter((f) => f.startsWith(PREFIXO) && f.endsWith(EXT))
    .map((f) => { const p = path.join(pasta, f); const st = fs.statSync(p); return { arquivo: p, nome: f, tamanho: st.size, criado: st.mtime }; })
    .sort((a, b) => b.nome.localeCompare(a.nome));
}

/** Apaga os mais antigos, deixando os últimos N. */
export function limparAntigos(pasta: string, manter: number): number {
  const l = listarBackups(pasta);
  for (const f of l.slice(manter)) fs.rmSync(f.arquivo, { force: true });
  return Math.max(0, l.length - manter);
}

function registrar(db: DB, motivo: string, r: Resultado) {
  db.prepare(`INSERT INTO backups_log (motivo, ok, arquivo, tamanho, detalhe) VALUES (?, ?, ?, ?, ?)`)
    .run(motivo, r.ok ? 1 : 0, r.arquivo ? path.basename(r.arquivo) : null, r.tamanho ?? null, (r.erro ?? r.avisos.join(" · ")).slice(0, 500) || null);
}

/**
 * Faz o backup na pasta (e, se configurado e conectado, também no pendrive).
 * motivo: "automatico" | "manual" | "antes-de-restaurar" | "antes-de-atualizar".
 */
export function fazerBackup(db: DB, motivo: string, agora = new Date(), base = pastaDados().base): Resultado {
  const c = lerConfigBackup(db);
  const avisos: string[] = [];
  let r: Resultado;
  try {
    if (!c.senha) throw new Error("Defina a senha do backup em Configurações › Backup.");
    if (!c.pasta) throw new Error("Defina a pasta do backup em Configurações › Backup.");
    fs.mkdirSync(c.pasta, { recursive: true });
    const pacote = empacotar(juntarItens(db, base), c.senha);
    const nome = nomeArquivo(agora, motivo);
    const destino = path.join(c.pasta, nome);
    fs.writeFileSync(destino + ".parcial", pacote);
    fs.renameSync(destino + ".parcial", destino);
    if (c.pendrive) {
      try {
        if (!fs.existsSync(c.pendrive)) throw new Error("não conectado");
        fs.writeFileSync(path.join(c.pendrive, nome), pacote);
        limparAntigos(c.pendrive, c.manter);
      } catch (e) {
        avisos.push(`Pendrive: ${(e as Error).message}`);
      }
    }
    const apagados = limparAntigos(c.pasta, c.manter);
    if (apagados) avisos.push(`${plural(apagados, "backup antigo apagado")}`);
    r = { ok: true, arquivo: destino, tamanho: pacote.length, avisos };
  } catch (e) {
    r = { ok: false, avisos, erro: (e as Error).message };
  }
  registrar(db, motivo, r);
  return r;
}

/* ------------------------------ situação ------------------------------ */

export type Situacao = {
  ultimo: { criado_em: string; arquivo: string | null; tamanho: number | null; detalhe: string | null; testado_em: string | null } | null;
  ultimaTentativa: { criado_em: string; ok: number; detalhe: string | null } | null;
  alerta: string | null;
};

/** Último backup bom, última tentativa e o alerta do Meu dia (mais de 2 dias sem backup, ou a última falhou). */
export function situacaoBackup(db: DB, agora = new Date()): Situacao {
  const ultimo = db.prepare(`SELECT criado_em, arquivo, tamanho, detalhe, testado_em FROM backups_log WHERE ok = 1 ORDER BY id DESC LIMIT 1`).get() as Situacao["ultimo"] ?? null;
  const ultimaTentativa = db.prepare(`SELECT criado_em, ok, detalhe FROM backups_log ORDER BY id DESC LIMIT 1`).get() as Situacao["ultimaTentativa"] ?? null;
  let alerta: string | null = null;
  if (ultimaTentativa && !ultimaTentativa.ok) alerta = `O último backup falhou: ${ultimaTentativa.detalhe ?? "erro"}`;
  else if (!ultimo) alerta = lerConfigBackup(db).ligado ? "Nenhum backup feito ainda." : "Backup automático desligado.";
  else {
    const horas = (agora.getTime() - new Date(ultimo.criado_em.replace(" ", "T") + "Z").getTime()) / 3_600_000;
    if (horas > 48) alerta = `Último backup há ${plural(Math.floor(horas / 24), "dia")}.`;
  }
  return { ultimo, ultimaTentativa, alerta };
}

/** Hora de fazer o automático? Uma vez por dia depois da hora marcada; se falhar, tenta de novo depois de 1 hora. */
export function horaDoAutomatico(db: DB, agora = new Date()): boolean {
  const c = lerConfigBackup(db);
  if (!c.ligado || !c.senha || !c.pasta) return false;
  const [h, m] = c.hora.split(":").map(Number);
  if (agora.getHours() * 60 + agora.getMinutes() < h * 60 + m) return false;
  const local = new Date(agora.getTime() - agora.getTimezoneOffset() * 60_000).toISOString().slice(0, 10);
  const r = db.prepare(`SELECT ok, criado_em FROM backups_log WHERE motivo = 'automatico' ORDER BY id DESC LIMIT 1`).get() as { ok: number; criado_em: string } | undefined;
  if (!r) return true;
  const quando = new Date(r.criado_em.replace(" ", "T") + "Z");
  const diaLocal = new Date(quando.getTime() - quando.getTimezoneOffset() * 60_000).toISOString().slice(0, 10);
  if (r.ok) return diaLocal !== local;
  return agora.getTime() - quando.getTime() > 3_600_000;
}

/* ------------------------------ testar ------------------------------ */

export type Teste = { ok: boolean; itens: number; clientes?: number; tamanho?: number; erro?: string };

/** Abre o backup numa área temporária e confere o banco (integrity_check). Não mexe em nada da Central. */
export function testarBackup(arquivo: string, senha: string): Teste {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "czbak-teste-"));
  try {
    const itens = desempacotar(fs.readFileSync(arquivo), senha);
    const banco = itens.find((i) => i.nome === "central.db");
    if (!banco) throw new Error("O backup não tem o banco da Central.");
    const p = path.join(tmp, "central.db");
    fs.writeFileSync(p, banco.dados);
    const db = new DatabaseSync(p, { readOnly: true });
    try {
      const ok = (db.prepare("PRAGMA integrity_check").get() as { integrity_check: string }).integrity_check;
      if (ok !== "ok") throw new Error(`Banco do backup com problema: ${ok}`);
      const clientes = Number((db.prepare("SELECT COUNT(*) n FROM clientes").get() as { n: number }).n);
      return { ok: true, itens: itens.length, clientes, tamanho: fs.statSync(arquivo).size };
    } finally {
      db.close();
    }
  } catch (e) {
    return { ok: false, itens: 0, erro: (e as Error).message };
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
}

export function marcarTestado(db: DB, arquivo: string) {
  db.prepare(`UPDATE backups_log SET testado_em = datetime('now') WHERE id = (SELECT id FROM backups_log WHERE arquivo = ? AND ok = 1 ORDER BY id DESC LIMIT 1)`)
    .run(path.basename(arquivo));
}

/* ------------------------------ restaurar ------------------------------ */

/**
 * 1) faz um backup do estado atual ("antes-de-restaurar"); 2) abre e testa o arquivo escolhido;
 * 3) deixa tudo em restauracao-pendente\ para ser aplicado quando a Central abrir de novo.
 */
export function prepararRestauracao(db: DB, arquivo: string, senha: string, base = pastaDados().base): { ok: boolean; erro?: string; seguranca?: string } {
  const teste = testarBackup(arquivo, senha);
  if (!teste.ok) return { ok: false, erro: teste.erro };
  const antes = fazerBackup(db, "antes-de-restaurar", new Date(), base);
  if (!antes.ok) return { ok: false, erro: `Não deu para guardar o estado atual antes de restaurar: ${antes.erro}` };
  const destino = path.join(base, PENDENTE);
  fs.rmSync(destino, { recursive: true, force: true });
  for (const it of desempacotar(fs.readFileSync(arquivo), senha)) {
    const p = path.join(destino, ...it.nome.split("/"));
    fs.mkdirSync(path.dirname(p), { recursive: true });
    fs.writeFileSync(p, it.dados);
  }
  fs.writeFileSync(path.join(destino, "pronto.json"), JSON.stringify({ origem: path.basename(arquivo), preparado: new Date().toISOString() }));
  return { ok: true, seguranca: antes.arquivo };
}

export function restauracaoPendente(base = pastaDados().base): { origem: string; preparado: string } | null {
  const p = path.join(base, PENDENTE, "pronto.json");
  if (!fs.existsSync(p)) return null;
  try { return JSON.parse(fs.readFileSync(p, "utf8")); } catch { return null; }
}

export function cancelarRestauracao(base = pastaDados().base) {
  fs.rmSync(path.join(base, PENDENTE), { recursive: true, force: true });
}

/**
 * Aplica a restauração preparada. Chamado ao abrir (pelo iniciador do pacote antes da Central,
 * e pela Central antes de abrir o banco). O que é trocado vai antes para "antes-da-restauracao-<data>\".
 */
export function aplicarRestauracaoPendente(base: string, banco = path.join(base, "central.db")): string | null {
  const pend = path.join(base, PENDENTE);
  const info = path.join(pend, "pronto.json");
  if (!fs.existsSync(info)) return null;
  const guarda = path.join(base, `antes-da-restauracao-${new Date().toISOString().slice(0, 19).replace(/[T:]/g, "-")}`);
  fs.mkdirSync(guarda, { recursive: true });
  const mover = (de: string, para: string) => { if (fs.existsSync(de)) { fs.mkdirSync(path.dirname(para), { recursive: true }); fs.renameSync(de, para); } };
  // banco da Central (sem os -wal/-shm antigos, que estragariam o banco novo)
  for (const suf of ["", "-wal", "-shm"]) mover(banco + suf, path.join(guarda, path.basename(banco) + suf));
  mover(path.join(pend, "central.db"), banco);
  for (const f of ["config.env", ".chave-nfse"]) {
    if (fs.existsSync(path.join(pend, f))) { mover(path.join(base, f), path.join(guarda, f)); mover(path.join(pend, f), path.join(base, f)); }
  }
  if (fs.existsSync(path.join(pend, "zapflow"))) {
    mover(path.join(base, "zapflow"), path.join(guarda, "zapflow"));
    mover(path.join(pend, "zapflow"), path.join(base, "zapflow"));
  }
  const origem = (JSON.parse(fs.readFileSync(info, "utf8")) as { origem: string }).origem;
  fs.rmSync(pend, { recursive: true, force: true });
  fs.writeFileSync(path.join(guarda, "LEIA-ME.txt"), `Arquivos que estavam em uso antes de restaurar ${origem}.\r\nPode apagar esta pasta depois de conferir que está tudo certo.\r\n`);
  return origem;
}
