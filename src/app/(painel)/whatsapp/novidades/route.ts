import { NextResponse } from "next/server";
import { usuarioAtual } from "@/lib/auth";
import { getDb } from "@/lib/db";
import { pode } from "@/lib/usuarios";
import { versaoDaTela } from "@/lib/whatsapp/conexao";

export const dynamic = "force-dynamic";

/** A tela pergunta se mudou algo (mensagem, entrega, conexão). Só um código curto: nenhum conteúdo de conversa. */
export async function GET() {
  const u = await usuarioAtual();
  if (!u || !pode(u, "cadastros.ver")) return NextResponse.json({ erro: "Sem permissão" }, { status: 403 });
  return NextResponse.json({ v: versaoDaTela(getDb()) }, { headers: { "cache-control": "no-store" } });
}
