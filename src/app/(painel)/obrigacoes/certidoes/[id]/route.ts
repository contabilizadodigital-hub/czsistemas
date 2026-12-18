import { NextResponse } from "next/server";
import { usuarioAtual } from "@/lib/auth";
import { getDb } from "@/lib/db";
import { pdfDaCertidao } from "@/lib/certidoes";
import { pode } from "@/lib/usuarios";

export const dynamic = "force-dynamic";

/** PDF da certidão como foi enviado (para conferir e guardar junto do vencimento). */
export async function GET(_req: Request, { params }: { params: Promise<{ id: string }> }) {
  const u = await usuarioAtual();
  if (!u || !pode(u, "obrigacoes.ver")) return NextResponse.json({ erro: "Sem permissão" }, { status: 403 });
  const { id } = await params;
  const g = pdfDaCertidao(getDb(), Number(id));
  if (!g) return new NextResponse("Certidão não encontrada.", { status: 404, headers: { "content-type": "text/plain; charset=utf-8" } });
  const nome = g.nome.replace(/[^\w .()-]/g, "_");
  return new NextResponse(new Uint8Array(g.pdf), {
    headers: { "content-type": "application/pdf", "content-disposition": `inline; filename="${nome}"`, "cache-control": "no-store", "x-content-type-options": "nosniff" },
  });
}
