import { NextResponse } from "next/server";
import { getDb } from "@/lib/db";
import { marcarExtratosNoCz } from "@/lib/arquivos-recebidos";
import { registrarEvento } from "@/lib/integracoes";
import { negarSeInvalido } from "../../_auth";

export const dynamic = "force-dynamic";

/** O Cz confirma o que guardou: { "extratos": [ids] }. Os confirmados não voltam em /pendentes. */
export async function POST(req: Request) {
  const negado = await negarSeInvalido();
  if (negado) return negado;
  let b: { extratos?: unknown };
  try { b = await req.json(); } catch { return NextResponse.json({ erro: "JSON inválido" }, { status: 400 }); }
  const ids = Array.isArray(b.extratos) ? b.extratos.map(Number).filter((n) => Number.isInteger(n) && n > 0) : [];
  const db = getDb();
  const extratos = marcarExtratosNoCz(db, ids);
  registrarEvento(db, null, "saida", "cz.recebidos", "ok", `${extratos} extrato(s) confirmados pelo Cz`);
  return NextResponse.json({ extratos });
}
