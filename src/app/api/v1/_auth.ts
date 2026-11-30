import { NextResponse } from "next/server";
import { apiKeyValida } from "@/lib/auth";

export async function negarSeInvalido() {
  if (!process.env.CENTRAL_API_KEY) return NextResponse.json({ erro: "CENTRAL_API_KEY não configurada" }, { status: 503 });
  if (!(await apiKeyValida())) return NextResponse.json({ erro: "Não autorizado" }, { status: 401 });
  return null;
}
