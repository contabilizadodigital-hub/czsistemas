import crypto from "node:crypto";
import { cookies, headers } from "next/headers";
import { redirect } from "next/navigation";
import { getDb } from "./db.ts";
import { chaveApiPortal, lerConfig } from "./config.ts";
import { duasEtapasAtiva, duasEtapasObrigatoria } from "./acesso.ts";
import {
  auditar, bloqueado, buscarPorEmail, buscarPorId, conferirSenha, limparFalhas, pode, registrarFalha,
  type Permissao, type Usuario,
} from "./usuarios.ts";

/**
 * Sessão da Central: cookie assinado "id.versao.expira.assinatura".
 * Mudar a senha, desativar o usuário ou "encerrar sessões" incrementa sessao_versao e derruba as sessões antigas.
 */

const COOKIE = "central_sessao";
/** duração da sessão: Configurações > Segurança (padrão 12 horas) */
const duracaoS = () => Math.round(lerConfig(getDb(), "sessao_horas") * 3600);

function segredo(): string {
  const s = process.env.SESSION_SECRET;
  if (!s && process.env.NODE_ENV === "production") throw new Error("Defina SESSION_SECRET");
  return s || "dev-apenas-local";
}

function assinar(v: string) {
  return crypto.createHmac("sha256", segredo()).update(v).digest("base64url");
}

function iguais(a: string, b: string) {
  const x = Buffer.from(a), y = Buffer.from(b);
  return x.length === y.length && crypto.timingSafeEqual(x, y);
}

export async function ipDaRequisicao(): Promise<string> {
  const h = await headers();
  return (h.get("x-forwarded-for")?.split(",")[0] ?? h.get("x-real-ip") ?? "").trim();
}

/** Cookie "Secure" só quando o acesso é HTTPS (direto, por proxy, ou COOKIE_SECURE=1); em http na rede local ele não seria gravado. */
export async function cookieSeguro(): Promise<boolean> {
  if (process.env.COOKIE_SECURE === "1") return true;
  const h = await headers();
  return (h.get("x-forwarded-proto") ?? "").split(",")[0].trim() === "https";
}

export async function criarSessao(u: Pick<Usuario, "id" | "sessao_versao">) {
  const DURACAO_S = duracaoS();
  const exp = Math.floor(Date.now() / 1000) + DURACAO_S;
  const base = `${u.id}.${u.sessao_versao}.${exp}`;
  (await cookies()).set(COOKIE, `${base}.${assinar(base)}`, {
    httpOnly: true, sameSite: "lax", path: "/", maxAge: DURACAO_S,
    secure: await cookieSeguro(),
  });
  getDb().prepare(`UPDATE usuarios SET ultimo_acesso = datetime('now') WHERE id = ?`).run(u.id);
}

export async function encerrarSessao() {
  (await cookies()).delete(COOKIE);
}

/** Usuário logado (ou null). Confere assinatura, validade, versão da sessão e se está ativo. */
export async function usuarioAtual(): Promise<Usuario | null> {
  const v = (await cookies()).get(COOKIE)?.value;
  if (!v) return null;
  const partes = v.split(".");
  if (partes.length !== 4) return null;
  const [id, versao, exp, sig] = partes;
  if (!iguais(sig, assinar(`${id}.${versao}.${exp}`))) return null;
  if (Number(exp) <= Date.now() / 1000) return null;
  const u = buscarPorId(getDb(), Number(id));
  if (!u || !u.ativo || u.sessao_versao !== Number(versao)) return null;
  return u;
}

export async function logado(): Promise<boolean> {
  return (await usuarioAtual()) !== null;
}

/** Exige login (e, se pedida, uma permissão). Retorna o usuário. */
export async function exigirLogin(permissao?: Permissao): Promise<Usuario> {
  const u = await usuarioAtual();
  if (!u) redirect("/login");
  if (u.trocar_senha || (duasEtapasObrigatoria(u.papel) && !duasEtapasAtiva(getDb(), u.id))) {
    const h = await headers();
    if (!(h.get("x-central-pathname") ?? "").startsWith("/conta")) redirect(u.trocar_senha ? "/conta?trocar=1" : "/conta?duas=1");
  }
  if (permissao && !pode(u, permissao)) redirect("/?msg=" + encodeURIComponent("Você não tem permissão para acessar essa área."));
  return u;
}

/** Para server actions: lança erro em vez de redirecionar quando falta permissão. */
export async function exigirPermissao(permissao: Permissao): Promise<Usuario> {
  const u = await usuarioAtual();
  if (!u) redirect("/login");
  if (!pode(u, permissao)) throw new Error("Sem permissão para esta ação.");
  return u;
}

export type ResultadoLogin = { ok: true; usuario: Usuario; duasEtapas: boolean } | { ok: false; erro: string };

export async function autenticar(email: string, senha: string): Promise<ResultadoLogin> {
  const db = getDb();
  const ip = await ipDaRequisicao();
  const max = lerConfig(db, "login_max_tentativas");
  const chave = `${ip}|${email.trim().toLowerCase()}`;
  // o IP vem de cabeçalho (pode ser trocado por quem acessa pela rede): também conta por conta, com limite maior
  const conta = `conta|${email.trim().toLowerCase()}`;
  const min = Math.max(bloqueado(chave, max), bloqueado(conta, max * 3));
  if (min) return { ok: false, erro: `Muitas tentativas. Tente de novo em ${min} min.` };
  const u = buscarPorEmail(db, email);
  if (!u || !conferirSenha(senha, u.senha_hash) || !u.ativo) {
    registrarFalha(chave); registrarFalha(conta);
    auditar(db, "login_falhou", { email, ip, detalhe: u && !u.ativo ? "usuário desativado" : null });
    return { ok: false, erro: "E-mail ou senha incorretos." };
  }
  limparFalhas(chave); limparFalhas(conta);
  const duas = duasEtapasAtiva(db, u.id);
  auditar(db, duas ? "login_senha_ok" : "login", { usuarioId: u.id, email: u.email, ip });
  const { senha_hash: _, ...usuario } = u;
  return { ok: true, usuario, duasEtapas: duas };
}

/* --------------------- segunda etapa do login --------------------- */

const COOKIE_2 = "central_2etapa";
const DURACAO_2_S = 5 * 60;

/** Senha conferida: guarda por 5 minutos (cookie assinado) quem está entre a senha e o código. */
export async function iniciarSegundaEtapa(u: Pick<Usuario, "id" | "sessao_versao">) {
  const exp = Math.floor(Date.now() / 1000) + DURACAO_2_S;
  const base = `${u.id}.${u.sessao_versao}.${exp}`;
  (await cookies()).set(COOKIE_2, `${base}.${assinar("2etapa:" + base)}`, {
    httpOnly: true, sameSite: "strict", path: "/login", maxAge: DURACAO_2_S, secure: await cookieSeguro(),
  });
}

/** Quem está na segunda etapa (ou null se expirou / não há). */
export async function usuarioNaSegundaEtapa(): Promise<Usuario | null> {
  const v = (await cookies()).get(COOKIE_2)?.value;
  const partes = v?.split(".") ?? [];
  if (partes.length !== 4) return null;
  const [id, versao, exp, sig] = partes;
  if (!iguais(sig, assinar(`2etapa:${id}.${versao}.${exp}`))) return null;
  if (Number(exp) <= Date.now() / 1000) return null;
  const u = buscarPorId(getDb(), Number(id));
  if (!u || !u.ativo || u.sessao_versao !== Number(versao)) return null;
  return u;
}

export async function encerrarSegundaEtapa() {
  (await cookies()).delete({ name: COOKIE_2, path: "/login" });
}

/** Autenticação das rotas /api/v1 (Portal -> Central). */
export async function apiKeyValida(): Promise<boolean> {
  const chave = chaveApiPortal(getDb());
  if (!chave) return false;
  const h = (await headers()).get("authorization") ?? "";
  const recebida = h.startsWith("Bearer ") ? h.slice(7) : "";
  return iguais(recebida, chave);
}
