import { NextResponse } from "next/server";
import { getDb } from "@/lib/db";

export const dynamic = "force-dynamic";

export async function GET() {
  const db = getDb();
  const s = db.prepare(`SELECT slug, status, ultima_sync FROM sistemas`).all();
  return NextResponse.json({ ok: true, sistemas: s, agora: new Date().toISOString() });
}
