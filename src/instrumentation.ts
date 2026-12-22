/**
 * Liga a sincronização automática (o intervalo é definido em Configurações > Sincronização)
 * e religa o WhatsApp, só se você já o conectou pela tela. Religar serve para receber: nada é enviado sem clique.
 */
export async function register() {
  if (process.env.NEXT_RUNTIME === "nodejs") {
    const { iniciarSyncAutomatico } = await import("./lib/sync-automatico");
    iniciarSyncAutomatico();
    const { religarWhatsApp } = await import("./lib/whatsapp/conexao");
    religarWhatsApp();
  }
}
