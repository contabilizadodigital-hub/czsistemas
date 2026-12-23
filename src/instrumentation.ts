/**
 * Liga a sincronização automática (o intervalo é definido em Configurações > Sincronização), traz o que estava no ZapFlow
 * (uma vez só; no pacote do Windows quem faz é o iniciador, antes) e religa o WhatsApp, só se você já o conectou pela tela.
 * Religar serve para receber: nada é enviado sem clique.
 */
export async function register() {
  if (process.env.NEXT_RUNTIME === "nodejs") {
    const { iniciarSyncAutomatico } = await import("./lib/sync-automatico");
    iniciarSyncAutomatico();
    try {
      const { importarAoAbrir } = await import("./lib/whatsapp/importar-zapflow");
      importarAoAbrir();
    } catch (e) { console.error("[central] importação do ZapFlow não feita (nada mudou):", (e as Error).message); }
    const { religarWhatsApp } = await import("./lib/whatsapp/conexao");
    religarWhatsApp();
  }
}
