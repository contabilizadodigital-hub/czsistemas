import { NextResponse } from "next/server";
import { usuarioAtual } from "@/lib/auth";
import { getDb } from "@/lib/db";
import { conteudoDocEmpresa } from "@/lib/portal-cliente";
import { pode } from "@/lib/usuarios";

export const dynamic = "force-dynamic";

/** Documento da empresa (contrato social, cartão CNPJ, alvará). Só PDF/JPG/PNG, aberto no navegador. */
export async function GET(_req: Request, { params }: { params: Promise<{ id: string }> }) {
  const u = await usuarioAtual();
  if (!u || !pode(u, "cadastros.ver")) return NextResponse.json({ erro: "Sem permissão" }, { status: 403 });
  const { id } = await params;
  const a = conteudoDocEmpresa(getDb(), Number(id));
  if (!a) return new NextResponse("Documento não encontrado.", { status: 404, headers: { "content-type": "text/plain; charset=utf-8" } });
  const nome = a.nome.replace(/[^\w .()-]/g, "_");
  return new NextResponse(new Uint8Array(a.conteudo), {
    headers: { "content-type": a.mime, "content-disposition": `inline; filename="${nome}"`, "cache-control": "no-store", "x-content-type-options": "nosniff",
      "content-security-policy": "default-src 'none'; img-src 'self'; style-src 'unsafe-inline'; sandbox" },
  });
}
