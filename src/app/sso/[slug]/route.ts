import { NextResponse } from "next/server";
import { urlLocal } from "@/lib/rotas";
import { ipDaRequisicao, usuarioAtual } from "@/lib/auth";
import { getDb } from "@/lib/db";
import { duasEtapasAtiva, duasEtapasObrigatoria } from "@/lib/acesso";
import { destinoSeguro, gerarPasse, ssoAtivo, urlSso } from "@/lib/sso";
import { auditar, podeAbrir } from "@/lib/usuarios";

export const dynamic = "force-dynamic";

/** Abre um sistema já logado: gera o passe da pessoa e redireciona para {app_url}/api/auth/sso. */
export async function GET(req: Request, { params }: { params: Promise<{ slug: string }> }) {
  const { slug } = await params;
  const url = new URL(req.url);
  const next = destinoSeguro(url.searchParams.get("next"));
  const u = await usuarioAtual();
  if (!u) {
    const volta = `/sso/${slug}${next !== "/" ? `?next=${encodeURIComponent(next)}` : ""}`;
    return NextResponse.redirect(urlLocal(req, `/login?next=${encodeURIComponent(volta)}`));
  }
  const db = getDb();
  if (u.trocar_senha || (duasEtapasObrigatoria(u.papel) && !duasEtapasAtiva(db, u.id)))
    return NextResponse.redirect(urlLocal(req, u.trocar_senha ? "/conta?trocar=1" : "/conta?duas=1"));
  const s = db.prepare(`SELECT slug, nome, app_url, sso, sso_endpoint FROM sistemas WHERE slug = ?`).get(slug) as
    { slug: string; nome: string; app_url: string | null; sso: number; sso_endpoint: string | null } | undefined;
  if (!s || !podeAbrir(u, s.slug)) {
    auditar(db, "sso_negado", { usuarioId: u.id, email: u.email, detalhe: slug, ip: await ipDaRequisicao() });
    return NextResponse.redirect(urlLocal(req, `/?msg=${encodeURIComponent(`Você não tem acesso a esse sistema.`)}`));
  }
  if (!s.app_url) return NextResponse.redirect(urlLocal(req, `/?msg=${encodeURIComponent(`O ${s.nome} ainda não tem endereço configurado.`)}`));
  if (!s.sso || !ssoAtivo()) return NextResponse.redirect(s.app_url);
  const destino = new URL(urlSso(s, "sso"));
  destino.searchParams.set("token", gerarPasse(s.slug, "entrar", u));
  destino.searchParams.set("next", next);
  auditar(db, "sso_abrir", { usuarioId: u.id, email: u.email, detalhe: s.slug, ip: await ipDaRequisicao() });
  return NextResponse.redirect(destino.toString());
}
