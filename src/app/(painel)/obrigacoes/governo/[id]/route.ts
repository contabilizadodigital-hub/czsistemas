import { NextResponse } from "next/server";
import { usuarioAtual } from "@/lib/auth";
import { getDb } from "@/lib/db";
import { anexoDaMensagem } from "@/lib/governo";
import { pode } from "@/lib/usuarios";

export const dynamic = "force-dynamic";

/** Anexo (PDF ou print) de uma mensagem do governo registrada em Obrigações › Governo. */
export async function GET(_req: Request, { params }: { params: Promise<{ id: string }> }) {
  const u = await usuarioAtual();
  if (!u || !pode(u, "obrigacoes.ver")) return NextResponse.json({ erro: "Sem permissão" }, { status: 403 });
  const { id } = await params;
  const a = anexoDaMensagem(getDb(), Number(id));
  if (!a) return new NextResponse("Anexo não encontrado.", { status: 404, headers: { "content-type": "text/plain; charset=utf-8" } });
  const nome = a.nome.replace(/[^\w .()-]/g, "_");
  return new NextResponse(new Uint8Array(a.dados), {
    headers: { "content-type": a.tipo, "content-disposition": `inline; filename="${nome}"`, "cache-control": "no-store", "x-content-type-options": "nosniff" },
  });
}
