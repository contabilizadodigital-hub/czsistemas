import { plural } from "@/lib/util";
import { NextResponse } from "next/server";
import { getDb } from "@/lib/db";
import { marcarExtratosNoCz } from "@/lib/arquivos-recebidos";
import { marcarNotasNoCz } from "@/lib/nfe-distribuicao";
import { registrarEvento } from "@/lib/integracoes";
import { negarSeInvalido } from "../../_auth";

export const dynamic = "force-dynamic";

/** O Cz confirma o que guardou: { "extratos": [ids], "notas": [ids] }. Os confirmados não voltam em /pendentes. */
export async function POST(req: Request) {
  const negado = await negarSeInvalido();
  if (negado) return negado;
  let b: { extratos?: unknown; notas?: unknown };
  try { b = await req.json(); } catch { return NextResponse.json({ erro: "JSON inválido" }, { status: 400 }); }
  const ids = (v: unknown) => (Array.isArray(v) ? v.map(Number).filter((n) => Number.isInteger(n) && n > 0) : []);
  const db = getDb();
  const extratos = marcarExtratosNoCz(db, ids(b.extratos));
  const notas = marcarNotasNoCz(db, ids(b.notas));
  registrarEvento(db, null, "saida", "cz.recebidos", "ok", `${plural(extratos, "extrato")} e ${plural(notas, "nota")} confirmados pelo Cz`);
  return NextResponse.json({ extratos, notas });
}
