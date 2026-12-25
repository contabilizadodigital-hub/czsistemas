import type { DB } from "./db.ts";
import { mostrarMetricasDoSite } from "./crescimento.ts";
import { usaWhatsApp } from "./whatsapp/contatos.ts";

/** Abas do grupo Vendas. Integração não ligada não aparece (a aba some, e o item some se ficar sem abas). */
export function abasVendas(db: DB) {
  const site = mostrarMetricasDoSite(db);
  const conversas = usaWhatsApp(db);
  const so = (cond: boolean, aba: [string, string]) => (cond ? [aba] : []);
  return {
    oportunidades: [["/oportunidades/sugestoes", "Oportunidades"], ["/oportunidades/propostas", "Propostas"], ["/oportunidades/avulsos", "Serviços avulsos"], ...so(conversas, ["/whatsapp/fechados", "Fechados"])] as [string, string][],
    relacionamento: [["/relacionamento/risco", "Clientes em risco"], ["/relacionamento/indicacoes", "Indicações"], ["/relacionamento/satisfacao", "Satisfação"], ...so(conversas, ["/relacionamento/pedidos", "Pedidos do WhatsApp"])] as [string, string][],
    marketing: [...so(site, ["/marketing/crescimento", "Crescimento"]), ...so(conversas, ["/marketing/origem", "Origem dos clientes"])] as [string, string][],
  };
}
