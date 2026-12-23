import { NextResponse } from "next/server";
import { urlLocal } from "@/lib/rotas";
import { encerrarSessao, usuarioAtual } from "@/lib/auth";
import { getDb } from "@/lib/db";
import { sairDosSistemas } from "@/lib/sso";
import { auditar } from "@/lib/usuarios";

export const dynamic = "force-dynamic";

/** Saída única (usada pelos sistemas com login unificado, ex.: botão Sair do outro sistema). */
export async function GET(req: Request) {
  const u = await usuarioAtual();
  if (u) {
    const db = getDb();
    await sairDosSistemas(db, u);
    auditar(db, "logout", { usuarioId: u.id, email: u.email, detalhe: "saída pelo sistema conectado" });
  }
  await encerrarSessao();
  return NextResponse.redirect(urlLocal(req, "/login?saiu=1"));
}
