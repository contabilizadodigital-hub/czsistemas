import { getDb } from "./db.ts";
import { lerConfig } from "./config.ts";
import type { Sistema } from "./financeiro.ts";
import { sincronizar } from "./integracoes.ts";
import { sincronizarPainel } from "./crescimento.ts";
import { sincronizarVisitas } from "./visitas-site.ts";
import { buscarERegistrar, canalDoSite } from "./links-publicos.ts";
import { hoje } from "./util.ts";
import { fazerBackup, horaDoAutomatico } from "./backup.ts";

/**
 * Sincronização automática. O intervalo vem de Configurações > Sincronização (0 = desligada)
 * e é relido a cada minuto, então mudar na tela vale sem reiniciar.
 */
const g = globalThis as unknown as { __centralSync?: NodeJS.Timeout; __centralUltimaSync?: number; __centralSincronizando?: boolean };

export async function sincronizarTodos() {
  const db = getDb();
  const sistemas = db.prepare(`SELECT * FROM sistemas WHERE api_url IS NOT NULL AND api_url != '' AND area = 'escritorio'`).all() as unknown as Sistema[];
  for (const s of sistemas) {
    try {
      await sincronizar(db, s);
    } catch (e) {
      // o erro já fica registrado no log de integrações
      console.error(`[central] sync ${s.slug}:`, (e as Error).message);
    }
  }
  // visitas do site, à parte: se falhar, clientes, faturas e despesas já entraram (o erro fica no registro)
  await sincronizarVisitas(db);
  // respostas dos links públicos (aceites, contratos assinados, notas) que ficaram no site
  const canal = canalDoSite(db);
  if (canal) await buscarERegistrar(db, canal, hoje()).catch((e) => console.error(`[central] respostas do site:`, (e as Error).message));
  // painel de marketing do site (opcional): só se estiver ligado em Integrações; guarda uma cópia dos últimos 30 dias
  await sincronizarPainel(db);
}

/** Backup automático: uma vez por dia, depois da hora marcada em Configurações › Backup. */
const gb = globalThis as unknown as { __centralBackupRodando?: boolean };
function tiqueBackup() {
  if (gb.__centralBackupRodando) return;
  const db = getDb();
  if (!horaDoAutomatico(db)) return;
  gb.__centralBackupRodando = true;
  try {
    const r = fazerBackup(db, "automatico");
    console.log(r.ok ? `[central] backup feito: ${r.arquivo}` : `[central] backup falhou: ${r.erro}`);
  } catch (e) {
    console.error(`[central] backup:`, (e as Error).message);
  } finally {
    gb.__centralBackupRodando = false;
  }
}

async function tique() {
  try { tiqueBackup(); } catch { /* registrado acima */ }
  if (g.__centralSincronizando) return;
  const minutos = Number(lerConfig(getDb(), "sync_intervalo_min")) || 0;
  if (minutos < 1) return;
  if (g.__centralUltimaSync && Date.now() - g.__centralUltimaSync < minutos * 60_000) return;
  g.__centralSincronizando = true;
  g.__centralUltimaSync = Date.now();
  try { await sincronizarTodos(); } finally { g.__centralSincronizando = false; }
}

export function iniciarSyncAutomatico() {
  if (g.__centralSync) return;
  g.__centralSync = setInterval(() => void tique(), 60_000);
  setTimeout(() => void tique(), 10_000);
  console.log(`[central] sincronização automática ligada (intervalo em Configurações)`);
}
