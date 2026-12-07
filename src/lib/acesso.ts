import crypto from "node:crypto";
import type { DatabaseSync } from "node:sqlite";
import { cifrar, decifrar } from "./nfse/certificado.ts";
import { auditar, conferirSenha, hashSenha, senhaTemporaria, validarSenha } from "./usuarios.ts";

/**
 * Recuperação de acesso e verificação em duas etapas (TOTP, RFC 6238).
 * - Códigos de recuperação: 10 de uso único, guardados só como hash (scrypt). Mostrados uma vez.
 * - Autenticador: segredo guardado criptografado (mesma chave do certificado). Nunca vai para log nem para a tela
 *   depois de ativado.
 * Sem Next: usado pelas telas, pelo Redefinir-senha-admin e pelos testes.
 */

type DB = DatabaseSync;

/* ------------------------- códigos de recuperação ------------------------- */

const ALFABETO = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789"; // sem 0/O, 1/I
const QTD_CODIGOS = 10;

function codigoAleatorio(): string {
  const b = crypto.randomBytes(8);
  let s = "";
  for (let i = 0; i < 8; i++) s += ALFABETO[b[i] % ALFABETO.length];
  return `${s.slice(0, 4)}-${s.slice(4)}`;
}

export function normalizarCodigo(c: string): string {
  const s = c.toUpperCase().replace(/[^A-Z0-9]/g, "");
  return s.length === 8 ? `${s.slice(0, 4)}-${s.slice(4)}` : s;
}

/** Gera códigos novos (os antigos deixam de valer). Devolve em texto só agora: depois só o hash fica guardado. */
export function gerarCodigosRecuperacao(db: DB, usuarioId: number): string[] {
  const codigos = Array.from({ length: QTD_CODIGOS }, codigoAleatorio);
  db.exec("BEGIN");
  try {
    db.prepare(`DELETE FROM codigos_recuperacao WHERE usuario_id = ?`).run(usuarioId);
    const ins = db.prepare(`INSERT INTO codigos_recuperacao (usuario_id, hash) VALUES (?, ?)`);
    for (const c of codigos) ins.run(usuarioId, hashSenha(c));
    db.exec("COMMIT");
  } catch (e) {
    db.exec("ROLLBACK");
    throw e;
  }
  auditar(db, "codigos_gerados", { usuarioId });
  return codigos;
}

export function codigosRestantes(db: DB, usuarioId: number): number {
  return Number((db.prepare(`SELECT COUNT(*) n FROM codigos_recuperacao WHERE usuario_id = ? AND usado_em IS NULL`).get(usuarioId) as { n: number }).n);
}

/** Confere e gasta um código (cada um vale uma vez). */
export function usarCodigoRecuperacao(db: DB, usuarioId: number, codigo: string): boolean {
  const c = normalizarCodigo(codigo);
  if (!/^[A-Z0-9]{4}-[A-Z0-9]{4}$/.test(c)) return false;
  const linhas = db.prepare(`SELECT id, hash FROM codigos_recuperacao WHERE usuario_id = ? AND usado_em IS NULL`).all(usuarioId) as { id: number; hash: string }[];
  const achado = linhas.find((l) => conferirSenha(c, l.hash));
  if (!achado) return false;
  const r = db.prepare(`UPDATE codigos_recuperacao SET usado_em = datetime('now') WHERE id = ? AND usado_em IS NULL`).run(achado.id);
  return Number(r.changes) === 1;
}

/** "Esqueci a senha": e-mail + código de recuperação + senha nova. Derruba as sessões abertas. */
export function redefinirComCodigo(db: DB, email: string, codigo: string, nova: string, ip?: string): { ok: true } | { ok: false; erro: string } {
  const erroSenha = validarSenha(nova);
  if (erroSenha) return { ok: false, erro: erroSenha };
  const u = db.prepare(`SELECT id, email, ativo FROM usuarios WHERE email = ?`).get(email.trim().toLowerCase()) as { id: number; email: string; ativo: number } | undefined;
  if (!u || !u.ativo || !usarCodigoRecuperacao(db, u.id, codigo)) {
    auditar(db, "recuperacao_falhou", { email, ip });
    return { ok: false, erro: "E-mail ou código de recuperação incorretos." };
  }
  db.prepare(`UPDATE usuarios SET senha_hash = ?, trocar_senha = 0, sessao_versao = sessao_versao + 1 WHERE id = ?`).run(hashSenha(nova), u.id);
  auditar(db, "senha_recuperada", { usuarioId: u.id, email: u.email, ip, detalhe: `restam ${codigosRestantes(db, u.id)} códigos` });
  return { ok: true };
}

/* ------------------------------- TOTP ------------------------------- */

const B32 = "ABCDEFGHIJKLMNOPQRSTUVWXYZ234567";

export function base32(buf: Buffer): string {
  let bits = 0, valor = 0, out = "";
  for (const byte of buf) {
    valor = (valor << 8) | byte; bits += 8;
    while (bits >= 5) { out += B32[(valor >>> (bits - 5)) & 31]; bits -= 5; }
  }
  if (bits > 0) out += B32[(valor << (5 - bits)) & 31];
  return out;
}

export function deBase32(s: string): Buffer {
  const limpo = s.toUpperCase().replace(/[^A-Z2-7]/g, "");
  let bits = 0, valor = 0;
  const out: number[] = [];
  for (const ch of limpo) {
    valor = (valor << 5) | B32.indexOf(ch); bits += 5;
    if (bits >= 8) { out.push((valor >>> (bits - 8)) & 255); bits -= 8; }
  }
  return Buffer.from(out);
}

const PASSO = 30;

/** Código de 6 dígitos (HMAC-SHA1, passo de 30 s), como os aplicativos autenticadores. */
export function codigoTotp(segredo: Buffer, passo: number): string {
  const msg = Buffer.alloc(8);
  msg.writeBigUInt64BE(BigInt(passo));
  const h = crypto.createHmac("sha1", segredo).update(msg).digest();
  const o = h[h.length - 1] & 0xf;
  const n = ((h[o] & 0x7f) << 24) | (h[o + 1] << 16) | (h[o + 2] << 8) | h[o + 3];
  return String(n % 1_000_000).padStart(6, "0");
}

export const passoAtual = (agoraMs = Date.now()) => Math.floor(agoraMs / 1000 / PASSO);

/** Passo em que o código bate (aceita 30 s antes e depois, para relógio um pouco fora), ou null. */
export function conferirTotp(segredo: Buffer, codigo: string, agoraMs = Date.now()): number | null {
  const c = codigo.replace(/\s/g, "");
  if (!/^\d{6}$/.test(c)) return null;
  const p = passoAtual(agoraMs);
  for (const d of [0, -1, 1]) {
    const esperado = codigoTotp(segredo, p + d);
    if (crypto.timingSafeEqual(Buffer.from(esperado), Buffer.from(c))) return p + d;
  }
  return null;
}

type LinhaTotp = { email: string; totp_cifrado: Uint8Array | null; totp_pendente: Uint8Array | null; totp_ativo_em: string | null; totp_ultimo_passo: number | null };
const linhaTotp = (db: DB, id: number) =>
  db.prepare(`SELECT email, totp_cifrado, totp_pendente, totp_ativo_em, totp_ultimo_passo FROM usuarios WHERE id = ?`).get(id) as LinhaTotp | undefined;

export function duasEtapasAtiva(db: DB, usuarioId: number): boolean {
  return Boolean(linhaTotp(db, usuarioId)?.totp_ativo_em);
}

/** Administrador precisa da verificação em duas etapas; os outros papéis escolhem. */
export const duasEtapasObrigatoria = (papel: string) => papel === "admin";

/** Começa a ativação: cria um segredo pendente (criptografado) e devolve o que o aplicativo precisa ler. */
export function iniciarDuasEtapas(db: DB, usuarioId: number, emissor: string): { chave: string; uri: string } {
  const u = linhaTotp(db, usuarioId);
  if (!u) throw new Error("Usuário não encontrado.");
  const segredo = crypto.randomBytes(20);
  db.prepare(`UPDATE usuarios SET totp_pendente = ? WHERE id = ?`).run(cifrar(segredo), usuarioId);
  return uriDe(segredo, u.email, emissor);
}

/** Mesmo segredo pendente (para mostrar o QR de novo sem trocar a chave a cada carregamento da página). */
export function duasEtapasPendente(db: DB, usuarioId: number, emissor: string): { chave: string; uri: string } | null {
  const u = linhaTotp(db, usuarioId);
  if (!u?.totp_pendente) return null;
  return uriDe(decifrar(Buffer.from(u.totp_pendente)), u.email, emissor);
}

function uriDe(segredo: Buffer, email: string, emissor: string) {
  const chave = base32(segredo);
  const rotulo = encodeURIComponent(`${emissor}:${email}`);
  const uri = `otpauth://totp/${rotulo}?secret=${chave}&issuer=${encodeURIComponent(emissor)}&algorithm=SHA1&digits=6&period=${PASSO}`;
  return { chave: chave.replace(/(.{4})/g, "$1 ").trim(), uri };
}

/** Confirma com o primeiro código do aplicativo: só então a verificação passa a valer. */
export function confirmarDuasEtapas(db: DB, usuarioId: number, codigo: string, agoraMs = Date.now()): boolean {
  const u = linhaTotp(db, usuarioId);
  if (!u?.totp_pendente) return false;
  const segredo = decifrar(Buffer.from(u.totp_pendente));
  const passo = conferirTotp(segredo, codigo, agoraMs);
  if (passo === null) return false;
  db.prepare(`UPDATE usuarios SET totp_cifrado = totp_pendente, totp_pendente = NULL, totp_ativo_em = datetime('now'), totp_ultimo_passo = ? WHERE id = ?`)
    .run(passo, usuarioId);
  auditar(db, "duas_etapas_ativada", { usuarioId, email: u.email });
  return true;
}

export function desativarDuasEtapas(db: DB, usuarioId: number, motivo: string) {
  db.prepare(`UPDATE usuarios SET totp_cifrado = NULL, totp_pendente = NULL, totp_ativo_em = NULL, totp_ultimo_passo = NULL WHERE id = ?`).run(usuarioId);
  auditar(db, "duas_etapas_desativada", { usuarioId, detalhe: motivo });
}

/**
 * Segunda etapa do login: código do aplicativo (não aceita repetir o mesmo) ou um código de recuperação.
 * Devolve como passou, ou null.
 */
export function conferirSegundaEtapa(db: DB, usuarioId: number, codigo: string, agoraMs = Date.now()): "app" | "recuperacao" | null {
  const u = linhaTotp(db, usuarioId);
  if (!u?.totp_cifrado) return null;
  const limpo = codigo.trim();
  if (/^\d[\d\s]*$/.test(limpo)) {
    const passo = conferirTotp(decifrar(Buffer.from(u.totp_cifrado)), limpo, agoraMs);
    if (passo === null || (u.totp_ultimo_passo !== null && passo <= u.totp_ultimo_passo)) return null;
    db.prepare(`UPDATE usuarios SET totp_ultimo_passo = ? WHERE id = ?`).run(passo, usuarioId);
    return "app";
  }
  return usarCodigoRecuperacao(db, usuarioId, limpo) ? "recuperacao" : null;
}

/* --------------------- Redefinir-senha-admin (local) --------------------- */

/**
 * Último recurso, só no computador da Central: senha temporária para um administrador,
 * desliga a verificação em duas etapas (ele cadastra de novo ao entrar) e derruba as sessões.
 */
export function redefinirAdminLocal(db: DB, email?: string): { email: string; senha: string } {
  const admins = db.prepare(`SELECT id, email FROM usuarios WHERE papel = 'admin' AND ativo = 1 ORDER BY id`).all() as { id: number; email: string }[];
  if (!admins.length) throw new Error("Nenhum administrador ativo encontrado.");
  const alvo = email ? admins.find((a) => a.email === email.trim().toLowerCase()) : admins[0];
  if (!alvo) throw new Error(`Administrador não encontrado: ${email}. Administradores: ${admins.map((a) => a.email).join(", ")}`);
  const senha = senhaTemporaria();
  db.prepare(`UPDATE usuarios SET senha_hash = ?, trocar_senha = 1, sessao_versao = sessao_versao + 1,
              totp_cifrado = NULL, totp_pendente = NULL, totp_ativo_em = NULL, totp_ultimo_passo = NULL WHERE id = ?`).run(hashSenha(senha), alvo.id);
  auditar(db, "senha_redefinida_local", { usuarioId: alvo.id, email: alvo.email, detalhe: "Redefinir-senha-admin no computador da Central" });
  return { email: alvo.email, senha };
}
