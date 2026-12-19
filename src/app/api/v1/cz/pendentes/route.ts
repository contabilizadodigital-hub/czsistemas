import { NextResponse } from "next/server";
import { getDb } from "@/lib/db";
import { extratosParaCz } from "@/lib/arquivos-recebidos";
import { notasParaCz } from "@/lib/nfe-distribuicao";
import { negarSeInvalido } from "../../_auth";

export const dynamic = "force-dynamic";

/**
 * Para o Cz buscar (docs/INTEGRACAO.md §6):
 * - extratos confirmados em Documentos › Arquivos recebidos (base64);
 * - NF-e baixadas da SEFAZ em produção (XML como veio).
 * Até 50 de cada por chamada. Depois de guardar, o Cz chama POST /api/v1/cz/recebidos.
 */
export async function GET() {
  const negado = await negarSeInvalido();
  if (negado) return negado;
  const db = getDb();
  return NextResponse.json({ extratos: extratosParaCz(db), notas: notasParaCz(db) });
}
