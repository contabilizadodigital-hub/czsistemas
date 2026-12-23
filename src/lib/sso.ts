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

type Pessoa = { nome: string; email: string; papel?: string };

export function gerarPasse(aud: string, acao: "entrar" | "sair", u: Pessoa, segredo = process.env.SSO_SECRET): string {
  if (!segredo) throw new Error("Defina SSO_SECRET para usar o login unificado");
  const corpo = Buffer.from(JSON.stringify({
    aud, acao, email: u.email, nome: u.nome, papel: u.papel ?? null,
    exp: Math.floor(Date.now() / 1000) + 60,
    nonce: crypto.randomBytes(16).toString("hex"),
  })).toString("base64url");
  const assinatura = crypto.createHmac("sha256", segredo).update(corpo).digest("base64url");
  return `${corpo}.${assinatura}`;
}

type SistemaLink = { slug: string; app_url: string | null; sso: number };

/** Endereço do login unificado do sistema: sso_endpoint com {acao} (ex.: site PHP) ou {app_url}/api/auth/{acao}. */
export function urlSso(s: { app_url: string | null; sso_endpoint?: string | null }, acao: "sso" | "sso-logout"): string {
  if (s.sso_endpoint) return s.sso_endpoint.replace("{acao}", acao);
  return `${String(s.app_url).replace(/\/+$/, "")}/api/auth/${acao}`;
}

/** Link do menu: pelo login unificado quando o sistema aceita, senão o endereço direto. */
export function linkAbrir(s: SistemaLink): string | null {
  if (!s.app_url) return null;
  return s.sso && ssoAtivo() ? `/sso/${s.slug}` : s.app_url;
}

/** Saída única: avisa cada sistema com login unificado para encerrar as sessões do usuário. */
export async function sairDosSistemas(db: DB, u: Pessoa) {
  if (!ssoAtivo()) return;
  const sistemas = db.prepare(`SELECT slug, app_url, sso_endpoint FROM sistemas WHERE sso = 1 AND app_url IS NOT NULL AND app_url != '' AND area = 'escritorio'`)
    .all() as { slug: string; app_url: string; sso_endpoint: string | null }[];
  await Promise.allSettled(sistemas.map((s) =>
    fetch(urlSso(s, "sso-logout"), {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ token: gerarPasse(s.slug, "sair", u) }),
      signal: AbortSignal.timeout(5000),
    })
  ));
}

export function destinoSeguro(next: string | null | undefined): string {
  const n = String(next || "/");
  return n.startsWith("/") && !n.startsWith("//") && !n.startsWith("/\\") ? n : "/";
}
