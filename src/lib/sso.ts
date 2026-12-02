import crypto from "node:crypto";
import type { DB } from "./db.ts";

/**
 * Login unificado: a Central é a porta de entrada do escritório.
 * Gera passes assinados (HMAC-SHA256 com SSO_SECRET), válidos por 60s e de uso único (nonce),
 * que cada sistema confere em GET {app_url}/api/auth/sso?token=...&next=/ .
 * Contrato em docs/INTEGRACAO.md.
 */

export function ssoAtivo(): boolean {
  return Boolean(process.env.SSO_SECRET);
}

export function usuarioCentral() {
  return {
    nome: process.env.CENTRAL_ADMIN_NOME || "Administrador",
    email: (process.env.CENTRAL_ADMIN_EMAIL || "admin@escritorio.local").toLowerCase(),
  };
}

export function gerarPasse(aud: string, acao: "entrar" | "sair" = "entrar", segredo = process.env.SSO_SECRET): string {
  if (!segredo) throw new Error("Defina SSO_SECRET para usar o login unificado");
  const u = usuarioCentral();
  const corpo = Buffer.from(JSON.stringify({
    aud, acao, email: u.email, nome: u.nome,
    exp: Math.floor(Date.now() / 1000) + 60,
    nonce: crypto.randomBytes(16).toString("hex"),
  })).toString("base64url");
  const assinatura = crypto.createHmac("sha256", segredo).update(corpo).digest("base64url");
  return `${corpo}.${assinatura}`;
}

type SistemaLink = { slug: string; app_url: string | null; sso: number };

/** Link do menu: pelo login unificado quando o sistema aceita, senão o endereço direto. */
export function linkAbrir(s: SistemaLink): string | null {
  if (!s.app_url) return null;
  return s.sso && ssoAtivo() ? `/sso/${s.slug}` : s.app_url;
}

/** Saída única: avisa cada sistema com login unificado para encerrar as sessões do usuário. */
export async function sairDosSistemas(db: DB) {
  if (!ssoAtivo()) return;
  const sistemas = db.prepare(`SELECT slug, app_url FROM sistemas WHERE sso = 1 AND app_url IS NOT NULL AND app_url != ''`)
    .all() as { slug: string; app_url: string }[];
  await Promise.allSettled(sistemas.map((s) =>
    fetch(`${s.app_url.replace(/\/+$/, "")}/api/auth/sso-logout`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ token: gerarPasse(s.slug, "sair") }),
      signal: AbortSignal.timeout(5000),
    })
  ));
}

export function destinoSeguro(next: string | null | undefined): string {
  const n = String(next || "/");
  return n.startsWith("/") && !n.startsWith("//") && !n.startsWith("/\\") ? n : "/";
}
