import { NextResponse } from "next/server";
import { usuarioAtual } from "@/lib/auth";
import { getDb } from "@/lib/db";
import { conteudoDoArquivo } from "@/lib/arquivos-recebidos";
import { pode } from "@/lib/usuarios";

export const dynamic = "force-dynamic";

/** Arquivo recebido como chegou. PDF e imagem abrem no navegador; o resto é baixado (nunca interpretado como página). */
export async function GET(_req: Request, { params }: { params: Promise<{ id: string }> }) {
  const u = await usuarioAtual();
  if (!u || !pode(u, "obrigacoes.ver")) return NextResponse.json({ erro: "Sem permissão" }, { status: 403 });
  const { id } = await params;
  const a = conteudoDoArquivo(getDb(), Number(id));
  if (!a) return new NextResponse("Arquivo não encontrado.", { status: 404, headers: { "content-type": "text/plain; charset=utf-8" } });
  const ver = /^(application\/pdf|image\/(jpeg|png))$/.test(a.mime);
  const nome = a.nome.replace(/[^\w .()-]/g, "_");
  return new NextResponse(new Uint8Array(a.conteudo), {
    headers: { "content-type": ver ? a.mime : "application/octet-stream", "content-disposition": `${ver ? "inline" : "attachment"}; filename="${nome}"`,
      "cache-control": "no-store", "x-content-type-options": "nosniff", "content-security-policy": "default-src 'none'; img-src 'self'; style-src 'unsafe-inline'; sandbox" },
  });
}
