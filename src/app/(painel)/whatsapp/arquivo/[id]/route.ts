import { NextResponse } from "next/server";
import { usuarioAtual } from "@/lib/auth";
import { getDb } from "@/lib/db";
import { pode } from "@/lib/usuarios";

export const dynamic = "force-dynamic";

/** Arquivo da conversa. PDF, foto e áudio abrem na tela; o resto é baixado (nunca interpretado como página). */
export async function GET(_req: Request, { params }: { params: Promise<{ id: string }> }) {
  const u = await usuarioAtual();
  if (!u || !pode(u, "cadastros.ver")) return NextResponse.json({ erro: "Sem permissão" }, { status: 403 });
  const { id } = await params;
  const a = getDb().prepare(`SELECT m.arquivo_nome AS nome, m.mime, COALESCE(m.conteudo, r.conteudo) AS conteudo FROM wa_mensagens m LEFT JOIN arquivos_recebidos r ON r.id = m.arquivo_id WHERE m.id = ?`)
    .get(Number(id)) as { nome: string | null; mime: string | null; conteudo: Uint8Array | null } | undefined;
  if (!a?.conteudo) return new NextResponse("Arquivo não encontrado.", { status: 404, headers: { "content-type": "text/plain; charset=utf-8" } });
  const mime = a.mime ?? "", ver = /^(application\/pdf|image\/(jpeg|png|webp)|audio\/(ogg|mpeg|mp4|aac))$/.test(mime);
  return new NextResponse(new Uint8Array(a.conteudo), {
    headers: { "content-type": ver ? mime : "application/octet-stream", "content-disposition": `${ver ? "inline" : "attachment"}; filename="${(a.nome ?? "arquivo").replace(/[^\w .()-]/g, "_")}"`,
      "cache-control": "private, max-age=3600", "x-content-type-options": "nosniff", "content-security-policy": "default-src 'none'; img-src 'self'; media-src 'self'; style-src 'unsafe-inline'; sandbox" },
  });
}
