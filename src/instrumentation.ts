/**
 * Sincronização automática: com SYNC_INTERVAL_MIN definido (ex.: 15), a Central puxa os dados
 * de todos os sistemas que têm URL de API configurada, a cada N minutos.
 */
export async function register() {
  if (process.env.NEXT_RUNTIME !== "nodejs") return;
  const minutos = Number(process.env.SYNC_INTERVAL_MIN || 0);
  if (!minutos || minutos < 1) return;
  const { iniciarSyncAutomatico } = await import("./lib/sync-automatico");
  iniciarSyncAutomatico(minutos);
}
