import { NextResponse } from "next/server";
import { getDb } from "@/lib/db";
import { registrarEvento } from "@/lib/integracoes";
import { hoje } from "@/lib/util";
import { negarSeInvalido } from "../../../_auth";

export const dynamic = "force-dynamic";

/** Admin do Portal: confirma pagamento. Corpo opcional: { pago_em, forma_pagamento } */
export async function POST(req: Request, { params }: { params: Promise<{ id: string }> }) {
  const negado = await negarSeInvalido();
  if (negado) return negado;
  const { id } = await params;
  const body = (await req.json().catch(() => ({}))) as { pago_em?: string; forma_pagamento?: string };
  const db = getDb();
  const r = db.prepare(`UPDATE faturas SET status='paga', pago_em=?, forma_pagamento=COALESCE(?, forma_pagamento) WHERE id=? AND status='pendente'`)
    .run(body.pago_em?.slice(0, 10) ?? hoje(), body.forma_pagamento ?? null, Number(id));
  if (!r.changes) return NextResponse.json({ erro: "Fatura não encontrada ou não está pendente" }, { status: 404 });
  const f = db.prepare(`SELECT sistema_id FROM faturas WHERE id = ?`).get(Number(id)) as { sistema_id: number };
  registrarEvento(db, f.sistema_id, "entrada", "api.fatura.baixa", "ok", `Fatura ${id} baixada via API`, body);
  return NextResponse.json({ ok: true });
}
