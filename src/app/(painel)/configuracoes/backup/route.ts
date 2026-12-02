import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import crypto from "node:crypto";
import { NextResponse } from "next/server";
import { usuarioAtual } from "@/lib/auth";
import { getDb } from "@/lib/db";
import { auditar, pode } from "@/lib/usuarios";

export const dynamic = "force-dynamic";

/** Cópia consistente do banco da Central (VACUUM INTO), só para administradores. */
export async function GET() {
  const u = await usuarioAtual();
  if (!u || !pode(u, "integracoes")) return NextResponse.json({ erro: "Sem permissão" }, { status: 403 });
  const db = getDb();
  const tmp = path.join(os.tmpdir(), `central-backup-${crypto.randomBytes(6).toString("hex")}.db`);
  try {
    db.prepare("VACUUM INTO ?").run(tmp);
    const dados = fs.readFileSync(tmp);
    auditar(db, "backup_baixado", { usuarioId: u.id, email: u.email, detalhe: `${Math.round(dados.length / 1024)} KB` });
    const nome = `central-backup-${new Date().toISOString().slice(0, 16).replace(/[T:]/g, "-")}.db`;
    return new NextResponse(dados, {
      headers: { "content-type": "application/octet-stream", "content-disposition": `attachment; filename="${nome}"`, "cache-control": "no-store" },
    });
  } finally {
    fs.rmSync(tmp, { force: true });
  }
}
