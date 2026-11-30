import crypto from "node:crypto";
import { cookies, headers } from "next/headers";
import { redirect } from "next/navigation";

const COOKIE = "central_sessao";
const DURACAO_S = 60 * 60 * 12;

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

export function senhaCorreta(senha: string): boolean {
  const esperada = process.env.ADMIN_PASSWORD;
  if (!esperada) {
    if (process.env.NODE_ENV === "production") return false;
    return senha === "admin"; // apenas em desenvolvimento
  }
  return iguais(crypto.createHash("sha256").update(senha).digest("hex"),
                crypto.createHash("sha256").update(esperada).digest("hex"));
}

export async function criarSessao() {
  const exp = Math.floor(Date.now() / 1000) + DURACAO_S;
  const valor = `${exp}.${assinar(String(exp))}`;
  (await cookies()).set(COOKIE, valor, {
    httpOnly: true, sameSite: "lax", path: "/", maxAge: DURACAO_S,
    secure: process.env.NODE_ENV === "production",
  });
}

export async function encerrarSessao() {
  (await cookies()).delete(COOKIE);
}

export async function logado(): Promise<boolean> {
  const v = (await cookies()).get(COOKIE)?.value;
  if (!v) return false;
  const [exp, sig] = v.split(".");
  if (!exp || !sig || !iguais(sig, assinar(exp))) return false;
  return Number(exp) > Date.now() / 1000;
}

export async function exigirLogin() {
  if (!(await logado())) redirect("/login");
}

/** Autenticação das rotas /api/v1 (Portal -> Central). */
export async function apiKeyValida(): Promise<boolean> {
  const chave = process.env.CENTRAL_API_KEY;
  if (!chave) return false;
  const h = (await headers()).get("authorization") ?? "";
  const recebida = h.startsWith("Bearer ") ? h.slice(7) : "";
  return iguais(recebida, chave);
}
