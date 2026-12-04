import { NextResponse } from "next/server";
import { usuarioAtual } from "@/lib/auth";
import { getDb } from "@/lib/db";
import { danfse } from "@/lib/nfse/servico";
import { pode } from "@/lib/usuarios";

export const dynamic = "force-dynamic";

/** PDF da nota (DANFSe), baixado do ADN na primeira vez e guardado. */
export async function GET(_req: Request, { params }: { params: Promise<{ id: string }> }) {
  const u = await usuarioAtual();
  if (!u || !pode(u, "financeiro.ver")) return NextResponse.json({ erro: "Sem permissão" }, { status: 403 });
  const { id } = await params;
  const r = await danfse(getDb(), Number(id));
  if (!r.ok) return new NextResponse(`Não foi possível baixar o DANFSe: ${r.erro}`, { status: 502, headers: { "content-type": "text/plain; charset=utf-8" } });
  return new NextResponse(new Uint8Array(r.pdf), {
    headers: { "content-type": "application/pdf", "content-disposition": `inline; filename="DANFSe-${id}.pdf"`, "cache-control": "no-store" },
  });
}
