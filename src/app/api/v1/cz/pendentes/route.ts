import { NextResponse } from "next/server";
import { getDb } from "@/lib/db";
import { extratosParaCz } from "@/lib/arquivos-recebidos";
import { negarSeInvalido } from "../../_auth";

export const dynamic = "force-dynamic";

/**
 * Para o Cz buscar (docs/INTEGRACAO.md §6): extratos confirmados em Documentos › Arquivos recebidos, ainda não confirmados pelo Cz.
 * Até 50 por chamada, em base64. Depois de guardar, o Cz chama POST /api/v1/cz/recebidos.
 */
export async function GET() {
  const negado = await negarSeInvalido();
  if (negado) return negado;
  return NextResponse.json({ extratos: extratosParaCz(getDb()) });
}
