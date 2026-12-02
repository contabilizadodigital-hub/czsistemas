import { NextResponse } from "next/server";
import { logado } from "@/lib/auth";
import { getDb } from "@/lib/db";
import { destinoSeguro, gerarPasse, ssoAtivo } from "@/lib/sso";

export const dynamic = "force-dynamic";

/** Abre um sistema já logado: gera o passe e redireciona para {app_url}/api/auth/sso. */
export async function GET(req: Request, { params }: { params: Promise<{ slug: string }> }) {
  const { slug } = await params;
  const url = new URL(req.url);
  const next = destinoSeguro(url.searchParams.get("next"));
  if (!(await logado())) {
    const volta = `/sso/${slug}${next !== "/" ? `?next=${encodeURIComponent(next)}` : ""}`;
    return NextResponse.redirect(new URL(`/login?next=${encodeURIComponent(volta)}`, req.url));
  }
  const s = getDb().prepare(`SELECT slug, app_url, sso FROM sistemas WHERE slug = ?`).get(slug) as
    { slug: string; app_url: string | null; sso: number } | undefined;
  if (!s?.app_url) return NextResponse.json({ erro: "Sistema sem endereço configurado" }, { status: 404 });
  if (!s.sso || !ssoAtivo()) return NextResponse.redirect(s.app_url);
  const destino = new URL(`${s.app_url.replace(/\/+$/, "")}/api/auth/sso`);
  destino.searchParams.set("token", gerarPasse(s.slug));
  destino.searchParams.set("next", next);
  return NextResponse.redirect(destino.toString());
}
