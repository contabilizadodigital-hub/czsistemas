import type { DB } from "./db.ts";
import { origemPainel } from "./crescimento.ts";
import { sistemaZapflow } from "./fechados.ts";

/** Abas do grupo Vendas. Integração não ligada não aparece (a aba some, e o item some se ficar sem abas). */
export function abasVendas(db: DB) {
  const site = Boolean(origemPainel(db));
  const zap = Boolean(sistemaZapflow(db));
  const so = (cond: boolean, aba: [string, string]) => (cond ? [aba] : []);
  return {
    oportunidades: [["/oportunidades/sugestoes", "Oportunidades"], ["/oportunidades/propostas", "Propostas"], ["/oportunidades/avulsos", "Serviços avulsos"], ...so(zap, ["/oportunidades/fechados", "Fechados no ZapFlow"])] as [string, string][],
    relacionamento: [["/relacionamento/risco", "Clientes em risco"], ["/relacionamento/indicacoes", "Indicações"], ["/relacionamento/satisfacao", "Satisfação"], ...so(zap, ["/relacionamento/pedidos", "Pedidos do WhatsApp"])] as [string, string][],
    marketing: [...so(site, ["/marketing/crescimento", "Crescimento"]), ...so(zap, ["/marketing/origem", "Origem dos clientes"])] as [string, string][],
  };
}
