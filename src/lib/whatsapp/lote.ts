/**
 * Envio em lote, uma mensagem por vez, com intervalo entre elas. Roda na tela: fechar a página para o envio.
 * O que já saiu não é mandado de novo (a chave de cada mensagem é fixa no servidor).
 */
export type ItemLote = { id: number; rotulo: string };
export type Andamento = "esperando" | "enviando" | "enviada" | "falhou" | "parada";
export type LinhaLote = ItemLote & { situacao: Andamento; erro: string | null };
type Resultado = { ok: true } | { ok: false; erro: string; desconectado?: boolean };

/** Entre 8 e 15 segundos, sorteado: disparo em ritmo de máquina é o que mais faz o WhatsApp bloquear um número. */
export const intervalo = (sorte = Math.random()) => Math.round(8000 + sorte * 7000);

export async function enviarLote(itens: ItemLote[], o: {
  enviar: (id: number) => Promise<Resultado>; mudou: (l: LinhaLote[]) => void; esperar: (ms: number) => Promise<void>; parar: () => boolean;
}): Promise<{ linhas: LinhaLote[]; desconectado: boolean }> {
  let linhas: LinhaLote[] = itens.map((i) => ({ ...i, situacao: "esperando", erro: null }));
  const por = (id: number, situacao: Andamento, erro: string | null = null) => { linhas = linhas.map((l) => (l.id === id ? { ...l, situacao, erro } : l)); o.mudou(linhas); };
  const interromper = () => { linhas = linhas.map((l) => (l.situacao === "esperando" ? { ...l, situacao: "parada" } : l)); o.mudou(linhas); };
  o.mudou(linhas);
  for (let i = 0; i < itens.length; i++) {
    if (i > 0) await o.esperar(intervalo());
    if (o.parar()) { interromper(); return { linhas, desconectado: false }; }
    por(itens[i].id, "enviando");
    let r: Resultado;
    try { r = await o.enviar(itens[i].id); } catch { r = { ok: false, erro: "A Central não respondeu. Confira na conversa se saiu." }; }
    por(itens[i].id, r.ok ? "enviada" : "falhou", r.ok ? null : r.erro);
    if (!r.ok && r.desconectado) { interromper(); return { linhas, desconectado: true }; }
  }
  return { linhas, desconectado: false };
}
