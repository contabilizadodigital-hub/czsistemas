import { NextResponse } from "next/server";
import { apiKeyValida } from "@/lib/auth";
import { chaveApiPortal } from "@/lib/config";
import { getDb } from "@/lib/db";

export async function negarSeInvalido() {
  if (!chaveApiPortal(getDb())) return NextResponse.json({ erro: "Chave da API não configurada (Configurações > API do Portal)" }, { status: 503 });
  if (!(await apiKeyValida())) return NextResponse.json({ erro: "Não autorizado" }, { status: 401 });
  return null;
}
