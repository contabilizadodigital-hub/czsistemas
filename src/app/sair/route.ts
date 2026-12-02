import { NextResponse } from "next/server";
import { encerrarSessao } from "@/lib/auth";
import { getDb } from "@/lib/db";
import { sairDosSistemas } from "@/lib/sso";

export const dynamic = "force-dynamic";

/** Saída única (usada pelos sistemas com login unificado, ex.: botão Sair do ZapFlow). */
export async function GET(req: Request) {
  await sairDosSistemas(getDb());
  await encerrarSessao();
  return NextResponse.redirect(new URL("/login?saiu=1", req.url));
}
