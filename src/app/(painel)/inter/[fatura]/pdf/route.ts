import { NextResponse } from "next/server";
import { usuarioAtual } from "@/lib/auth";
import { getDb } from "@/lib/db";
import { apiInter, cobrancasPorFatura } from "@/lib/inter/servico";
import { pode } from "@/lib/usuarios";

export const dynamic = "force-dynamic";

/** PDF do boleto com Pix, baixado do Inter na hora (GET /cobrancas/{codigoSolicitacao}/pdf). */
export async function GET(_req: Request, { params }: { params: Promise<{ fatura: string }> }) {
  const u = await usuarioAtual();
  if (!u || !pode(u, "financeiro.ver")) return NextResponse.json({ erro: "Sem permissão" }, { status: 403 });
  const { fatura } = await params;
  const db = getDb();
  const c = cobrancasPorFatura(db, [Number(fatura)]).get(Number(fatura));
  const api = apiInter(db);
  const texto = (m: string, s = 404) => new NextResponse(m, { status: s, headers: { "content-type": "text/plain; charset=utf-8" } });
  if (!c || !api) return texto("Esta fatura não tem cobrança no Inter.");
  try {
    const pdf = await api.pdf(c.codigo_solicitacao);
    return new NextResponse(new Uint8Array(pdf), {
      headers: { "content-type": "application/pdf", "content-disposition": `inline; filename="boleto-${fatura}.pdf"`, "cache-control": "no-store" },
    });
  } catch (e) {
    return texto(`Não foi possível baixar o boleto no Inter: ${(e as Error).message}`, 502);
  }
}
