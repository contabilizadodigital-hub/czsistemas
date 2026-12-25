import type { NomeIcone as Icone } from "../components/icones.tsx";

/**
 * Menu enxuto: 9 itens. Cada item é uma seção; as telas da seção viram abas no topo da página.
 * Os endereços não mudam. Integração não ligada não aparece (a aba some).
 */
export type Aba = { href: string; rot: string; h1?: boolean | string };
export type Grupo = { id: string; rot: string; icone: Icone; abas: Aba[]; cont?: number; tom?: "bad" | "warn" };

export type CtxMenu = {
  pode: (p: string) => boolean;
  fiscal: boolean; /** painel de marketing do site ligado (opcional) */ site: boolean; /** há conversas do WhatsApp guardadas ou ele está conectado */ conversas: boolean;
  /** WhatsApp próprio da Central: null = não mostra; número = conversas esperando resposta */ whatsapp?: number | null;
  cont: { obrigacoes: number; cobranca: number; notas: number };
};

const se = (c: boolean, ...x: Aba[]): Aba[] => (c ? x : []);

export function gruposMenu(c: CtxMenu): Grupo[] {
  const fin = c.pode("financeiro.ver");
  const g: Grupo[] = [
    { id: "painel", rot: fin ? "Painel" : "Início", icone: "painel", abas: [{ href: "/", rot: "Painel" }] },
    { id: "whatsapp", rot: "WhatsApp", icone: "whatsapp", cont: c.whatsapp ?? 0, tom: "warn", abas: se(c.whatsapp != null && c.pode("cadastros.ver"),
      { href: "/whatsapp", rot: "Conversas" }, { href: "/whatsapp/vendas", rot: "Vendas em andamento" }) },
    { id: "clientes", rot: "Clientes", icone: "clientes", abas: [
      ...se(c.pode("cadastros.ver"), { href: "/clientes", rot: "Clientes" }),
      ...se(fin, { href: "/clientes/contratos", rot: "Contratos", h1: true }, { href: "/relacionamento/risco", rot: "Em risco", h1: true }, { href: "/relacionamento/indicacoes", rot: "Indicações", h1: true },
        { href: "/relacionamento/satisfacao", rot: "Satisfação", h1: true }),
    ] },
    { id: "rotina", rot: "Rotina", icone: "obrigacoes", cont: c.cont.obrigacoes, tom: "bad", abas: se(c.pode("obrigacoes.ver"),
      { href: "/obrigacoes", rot: "Obrigações" }, { href: "/documentos", rot: "Documentos" }) },
    { id: "financeiro", rot: "Financeiro", icone: "faturamento", cont: c.cont.cobranca + c.cont.notas, tom: "bad", abas: se(fin,
      { href: "/faturamento", rot: "Faturamento" }, { href: "/cobranca", rot: "Cobrança" }, { href: "/despesas", rot: "Despesas" },
      { href: "/conciliacao", rot: "Banco" }, ...se(c.fiscal, { href: "/nfse", rot: "Notas fiscais" })) },
    { id: "vendas", rot: "Vendas", icone: "fechados", abas: se(fin,
      { href: "/oportunidades/sugestoes", rot: "Oportunidades", h1: true }, { href: "/oportunidades/propostas", rot: "Propostas", h1: true },
      { href: "/oportunidades/avulsos", rot: "Serviços avulsos", h1: true },
      ...se(c.conversas, { href: "/whatsapp/fechados", rot: "Fechados", h1: true }, { href: "/relacionamento/pedidos", rot: "Pedidos do WhatsApp", h1: true })) },
    { id: "marketing", rot: "Marketing", icone: "crescimento", abas: se(fin,
      { href: "/marketing/analise", rot: "Análise", h1: "Análise de crescimento" }, { href: "/marketing/guia", rot: "Guia", h1: "Guia de marketing" },
      ...se(c.site, { href: "/marketing/crescimento", rot: "Métricas do site", h1: true }),
      ...se(c.conversas, { href: "/marketing/origem", rot: "Origem dos clientes", h1: true })) },
    { id: "analises", rot: "Análises", icone: "projecao", abas: se(fin,
      { href: "/analises/projecao", rot: "Projeção", h1: true }, { href: "/analises/dre", rot: "DRE", h1: true },
      { href: "/analises/rentabilidade", rot: "Rentabilidade", h1: true }, { href: "/analises/reajuste", rot: "Reajuste anual", h1: true }) },
    { id: "config", rot: "Configurações", icone: "config", abas: [
      ...se(c.pode("integracoes"), { href: "/configuracoes", rot: "Configurações" }, { href: "/integracoes", rot: "Integrações" }),
      ...se(c.pode("usuarios"), { href: "/usuarios", rot: "Usuários" }),
      { href: "/conta", rot: "Minha conta" },
    ] },
  ];
  return g.filter((x) => x.abas.length > 0);
}

/** Aba (e grupo) do endereço atual: o prefixo mais longo que casa. */
export function abaAtual(grupos: Grupo[], caminho: string): { grupo: Grupo; aba: Aba } | null {
  let melhor: { grupo: Grupo; aba: Aba } | null = null;
  for (const grupo of grupos) for (const aba of grupo.abas) {
    const casa = aba.href === "/" ? caminho === "/" : caminho === aba.href || caminho.startsWith(aba.href + "/");
    if (casa && (!melhor || aba.href.length > melhor.aba.href.length)) melhor = { grupo, aba };
  }
  return melhor;
}
