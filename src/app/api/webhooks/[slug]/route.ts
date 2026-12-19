import { NextResponse } from "next/server";
import { getDb } from "@/lib/db";
import type { Sistema } from "@/lib/financeiro";
import { processarWebhook } from "@/lib/integracoes";

export const dynamic = "force-dynamic";

/** Recebe eventos do Portal / Contábil / Minhas Finanças. Ver docs/INTEGRACAO.md */
export async function POST(req: Request, { params }: { params: Promise<{ slug: string }> }) {
  const { slug } = await params;
  const db = getDb();
  const sistema = db.prepare(`SELECT * FROM sistemas WHERE slug = ?`).get(slug) as unknown as Sistema | undefined;
  if (!sistema) return NextResponse.json({ erro: "Sistema desconhecido" }, { status: 404 });
  const corpo = await req.text();
  // guias e recibos do Cz vêm em base64 (até 3 MB cada): limite do corpo inteiro
  if (corpo.length > 12 * 1024 * 1024) return NextResponse.json({ erro: "Corpo grande demais (máximo de 12 MB). Envie em partes." }, { status: 413 });
  const r = processarWebhook(db, sistema, corpo, req.headers.get("x-central-assinatura"));
  const { status, ...resto } = r;
  return NextResponse.json(resto, { status });
}
