import { NextResponse } from "next/server";
import { usuarioAtual } from "@/lib/auth";
import { getDb } from "@/lib/db";
import { pdfDoContrato } from "@/lib/propostas";
import { auditar, pode } from "@/lib/usuarios";

export const dynamic = "force-dynamic";

/** PDF do contrato gov.br: o gerado (?qual=original) ou o assinado que o cliente devolveu (?qual=assinado). */
export async function GET(req: Request) {
  const u = await usuarioAtual();
  if (!u || !pode(u, "financeiro.ver")) return NextResponse.json({ erro: "Sem permissão" }, { status: 403 });
  const q = new URL(req.url).searchParams;
  const id = Number(q.get("id"));
  const qual = q.get("qual") === "assinado" ? "assinado" : "original";
  const db = getDb();
  const pdf = Number.isInteger(id) && id > 0 ? pdfDoContrato(db, id, qual) : null;
  if (!pdf) return new NextResponse("Contrato não encontrado.", { status: 404, headers: { "content-type": "text/plain; charset=utf-8" } });
  if (qual === "assinado") auditar(db, "contrato_assinatura", { usuarioId: u.id, email: u.email, detalhe: `PDF assinado baixado, proposta #${id}` });
  return new NextResponse(new Uint8Array(pdf), {
    headers: {
      "content-type": "application/pdf", "cache-control": "no-store", "x-content-type-options": "nosniff",
      "content-disposition": `${qual === "assinado" ? "attachment" : "inline"}; filename="contrato-${id}${qual === "assinado" ? "-assinado" : ""}.pdf"`,
    },
  });
}
