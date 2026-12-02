/** Liga a sincronização automática (o intervalo é definido em Configurações > Sincronização). */
export async function register() {
  if (process.env.NEXT_RUNTIME === "nodejs") {
    const { iniciarSyncAutomatico } = await import("./lib/sync-automatico");
    iniciarSyncAutomatico();
  }
}
