import { getDb } from "./db.ts";
import type { Sistema } from "./financeiro.ts";
import { sincronizar } from "./integracoes.ts";

const g = globalThis as unknown as { __centralSync?: NodeJS.Timeout };

export async function sincronizarTodos() {
  const db = getDb();
  const sistemas = db.prepare(`SELECT * FROM sistemas WHERE api_url IS NOT NULL AND api_url != ''`).all() as unknown as Sistema[];
  for (const s of sistemas) {
    try {
      await sincronizar(db, s);
    } catch (e) {
      // o erro já fica registrado no log de integrações
      console.error(`[central] sync ${s.slug}:`, (e as Error).message);
    }
  }
}

export function iniciarSyncAutomatico(minutos: number) {
  if (g.__centralSync) return;
  g.__centralSync = setInterval(() => void sincronizarTodos(), minutos * 60_000);
  setTimeout(() => void sincronizarTodos(), 10_000);
  console.log(`[central] sincronização automática a cada ${minutos} min`);
}
