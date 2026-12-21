import { NextResponse } from "next/server";
import { usuarioAtual } from "@/lib/auth";
import { getDb } from "@/lib/db";
import { auditar, pode } from "@/lib/usuarios";

export const dynamic = "force-dynamic";

/**
 * Baixa o segredo do webhook de um sistema, para colar no sistema de origem.
 * O segredo não aparece na tela de Integrações; sai só por este arquivo, com permissão e registro na auditoria.
 */
export async function GET(req: Request) {
  const u = await usuarioAtual();
  if (!u || !pode(u, "integracoes")) return NextResponse.json({ erro: "Sem permissão" }, { status: 403 });
  const id = Number(new URL(req.url).searchParams.get("id"));
  const db = getDb();
  const s = db.prepare(`SELECT slug, webhook_secret FROM sistemas WHERE id = ?`).get(id) as { slug: string; webhook_secret: string | null } | undefined;
  if (!s?.webhook_secret) return NextResponse.json({ erro: "Gere o segredo primeiro" }, { status: 400 });
  auditar(db, "segredo_webhook_baixado", { usuarioId: u.id, email: u.email, detalhe: s.slug });
  return new NextResponse(`${s.webhook_secret}\n`, {
    headers: {
      "content-type": "text/plain; charset=utf-8",
      "content-disposition": `attachment; filename="segredo-webhook-${s.slug}.txt"`,
      "cache-control": "no-store",
    },
  });
}
