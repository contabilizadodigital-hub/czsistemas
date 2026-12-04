import { NextResponse } from "next/server";
import { usuarioAtual } from "@/lib/auth";
import { getDb } from "@/lib/db";
import { xmlDaNota } from "@/lib/nfse/servico";
import { pode } from "@/lib/usuarios";

export const dynamic = "force-dynamic";

/** XML da NFS-e autorizada (o que a Sefin devolveu). */
export async function GET(_req: Request, { params }: { params: Promise<{ id: string }> }) {
  const u = await usuarioAtual();
  if (!u || !pode(u, "financeiro.ver")) return NextResponse.json({ erro: "Sem permissão" }, { status: 403 });
  const { id } = await params;
  const x = xmlDaNota(getDb(), Number(id));
  if (!x) return new NextResponse("Esta nota ainda não tem XML autorizado.", { status: 404, headers: { "content-type": "text/plain; charset=utf-8" } });
  return new NextResponse(x.xml, {
    headers: { "content-type": "application/xml; charset=utf-8", "content-disposition": `attachment; filename="${x.nome}"`, "cache-control": "no-store" },
  });
}
