import { NextResponse } from "next/server";
import { ipDaRequisicao } from "@/lib/auth";
import { getDb } from "@/lib/db";
import { MAX_PDF_ASSINADO, pdfContratoPublico, receberContratoAssinado } from "@/lib/propostas";
import { auditar } from "@/lib/usuarios";

export const dynamic = "force-dynamic";

type P = { params: Promise<{ token: string }> };
const volta = (t: string, q: string) => new Response(null, { status: 303, headers: { location: `/p/${encodeURIComponent(t)}?${q}` } });

/** O cliente baixa o PDF do contrato para assinar no gov.br (assinador.iti.br). */
export async function GET(_req: Request, { params }: P) {
  const { token } = await params;
  const c = pdfContratoPublico(getDb(), token);
  if (!c) return new NextResponse("Contrato não encontrado.", { status: 404, headers: { "content-type": "text/plain; charset=utf-8" } });
  return new NextResponse(new Uint8Array(c.pdf), {
    headers: { "content-type": "application/pdf", "content-disposition": `attachment; filename="${c.nome}"`, "cache-control": "no-store", "x-content-type-options": "nosniff" },
  });
}

/** O cliente devolve o PDF assinado. Fica aguardando a conferência do escritório (não vira "assinado" sozinho). */
export async function POST(req: Request, { params }: P) {
  const { token } = await params;
  const t = token.slice(0, 64);
  const erro = (m: string) => volta(t, `erro=${encodeURIComponent(m)}`);
  if (Number(req.headers.get("content-length") ?? 0) > MAX_PDF_ASSINADO + 64 * 1024) return erro("Arquivo grande demais (máximo 8 MB).");
  let arq: FormDataEntryValue | null = null;
  try { arq = (await req.formData()).get("arquivo"); } catch { return erro("Não foi possível ler o arquivo. Tente de novo."); }
  if (!arq || typeof arq === "string" || arq.size === 0) return erro("Escolha o arquivo PDF assinado.");
  if (arq.size > MAX_PDF_ASSINADO) return erro("Arquivo grande demais (máximo 8 MB).");
  const db = getDb();
  try {
    const r = receberContratoAssinado(db, t, Buffer.from(await arq.arrayBuffer()));
    auditar(db, "contrato_assinatura", { detalhe: `PDF assinado recebido pelo link, proposta #${r.id}${r.mesmoDocumento ? "" : " (arquivo diferente do gerado)"}`, ip: await ipDaRequisicao() });
  } catch (e) { return erro((e as Error).message); }
  return volta(t, "enviado=1");
}
