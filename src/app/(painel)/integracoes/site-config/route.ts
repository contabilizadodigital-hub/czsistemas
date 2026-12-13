import { NextResponse } from "next/server";
import { usuarioAtual } from "@/lib/auth";
import { getDb } from "@/lib/db";
import { auditar, pode } from "@/lib/usuarios";

export const dynamic = "force-dynamic";

/** Gera o central-config.php preenchido para enviar ao site (só administradores com permissão de integrações). */
export async function GET(req: Request) {
  const u = await usuarioAtual();
  if (!u || !pode(u, "integracoes")) return NextResponse.json({ erro: "Sem permissão" }, { status: 403 });
  const db = getDb();
  const p = db.prepare(`SELECT api_token FROM sistemas WHERE slug = 'portal'`).get() as { api_token: string | null } | undefined;
  if (!p?.api_token) return NextResponse.json({ erro: "Clique em Conectar site primeiro" }, { status: 400 });
  const h = req.headers;
  const central = (process.env.CENTRAL_PUBLIC_URL
    || `${h.get("x-forwarded-proto") ?? new URL(req.url).protocol.replace(":", "")}://${h.get("x-forwarded-host") ?? h.get("host")}`).replace(/\/+$/, "");
  // O site compara o token sem trim() no lado esperado: nada de espaço, quebra de linha ou aspas dentro do define().
  const token = p.api_token.trim();
  const sso = (process.env.SSO_SECRET ?? "").trim();
  if (!/^[A-Za-z0-9_-]{16,128}$/.test(token))
    return NextResponse.json({ erro: "O token do site tem caracteres inválidos. Clique em Conectar site de novo para gerar outro." }, { status: 400 });
  if (sso && !/^[\x21-\x7e]+$/.test(sso.replace(/['\\]/g, "")))
    return NextResponse.json({ erro: "SSO_SECRET tem espaços ou caracteres inválidos no config.env." }, { status: 400 });
  const esc = (v: string) => v.replace(/\\/g, "\\\\").replace(/'/g, "\\'");
  const conteudo = `<?php
// Gerado pela Central do Escritório em ${new Date().toISOString().slice(0, 10)} por ${u.email}.
// Envie para a pasta api/ do site (public_html/api/central-config.php). Não compartilhe: contém segredos.
// Não edite os valores: um espaço a mais dentro das aspas faz o site recusar a Central (401).
define('CENTRAL_URL', '${esc(central)}');
define('CENTRAL_TOKEN', '${token}');
define('CENTRAL_SSO_SECRET', '${esc(sso)}');
`;
  auditar(db, "config_site_baixada", { usuarioId: u.id, email: u.email });
  return new NextResponse(conteudo, {
    headers: {
      "content-type": "application/x-httpd-php; charset=utf-8",
      "content-disposition": 'attachment; filename="central-config.php"',
      "cache-control": "no-store",
    },
  });
}
