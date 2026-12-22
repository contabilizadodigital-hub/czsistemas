import { plural } from "./util.ts";
import type { DB } from "./db.ts";
import type { Numeros, Snapshot } from "./crescimento.ts";
import type { LinhaOrigem } from "./origem.ts";
import { nomeCanal } from "./origem.ts";
import { valorMensal } from "./contratos.ts";

/**
 * Análise de crescimento: junta o site/Instagram (painel do site), o WhatsApp (ZapFlow), as propostas e os contratos
 * num funil só e aponta, com a conta à mostra, o que está ruim (vermelho), o que pede atenção (amarelo) e o que vai bem.
 * Só leitura. Os limites usados estão em LIMITES e aparecem no "?" de cada alerta.
 */

export const LIMITES = {
  queda: 0.2, quedaGrave: 0.4,          // variação contra o período anterior
  siteParaWhats: 0.02, siteParaWhatsRuim: 0.01, // cliques no WhatsApp ÷ sessões do site
  propostaFecha: 0.25, minPropostas: 4,  // propostas aceitas ÷ propostas decididas
  semResposta: 5,                        // dias de proposta aberta sem retorno
  postsMes: 8,                           // posts no Instagram/TikTok em 30 dias
  semOrigem: 0.3,                        // leads sem origem ÷ leads
  cacTickets: 6,                         // custo por cliente ÷ ticket mensal médio
};

export type Nivel = "bad" | "warn" | "ok";
export type Alerta = { nivel: Nivel; area: string; titulo: string; conta: string; acao: string; href?: string };
export type Etapa = { rot: string; valor: number | null; anterior: number | null; taxa?: number | null; taxaRot?: string };

export type DadosLocais = {
  propostasCriadas: number; propostasAceitas: number; propostasRecusadas: number; propostasSemResposta: number;
  novos: { clientes: number; mrr: number }; perdidos: { clientes: number; mrr: number };
  ticketMedio: number;
};

/** Contas locais (propostas e contratos) no período [de, ate]. */
export function dadosLocais(db: DB, de: string, ate: string, hoje: string): DadosLocais {
  const n = (sql: string, ...p: (string | number)[]) => (db.prepare(sql).get(...p) as { n: number }).n;
  const ass = db.prepare(`SELECT a.valor_centavos, a.ciclo, a.inicio, a.fim, a.status, a.cliente_id FROM assinaturas a JOIN sistemas s ON s.id = a.sistema_id
    WHERE s.area = 'escritorio'`).all() as { valor_centavos: number; ciclo: string; inicio: string; fim: string | null; status: string; cliente_id: number }[];
  const novos = ass.filter((a) => a.inicio >= de && a.inicio <= ate);
  const perd = ass.filter((a) => a.status === "cancelada" && a.fim && a.fim >= de && a.fim <= ate);
  const ativos = ass.filter((a) => a.status === "ativa");
  const mrr = (l: typeof ass) => l.reduce((s, a) => s + valorMensal(a.valor_centavos, a.ciclo), 0);
  const limiteResp = new Date(Date.parse(`${hoje}T12:00:00Z`) - LIMITES.semResposta * 86_400_000).toISOString().slice(0, 10);
  return {
    propostasCriadas: n(`SELECT COUNT(*) n FROM propostas WHERE date(criado_em) BETWEEN ? AND ?`, de, ate),
    propostasAceitas: n(`SELECT COUNT(*) n FROM propostas WHERE status IN ('aceita','convertida') AND date(COALESCE(aceita_em, atualizado_em)) BETWEEN ? AND ?`, de, ate),
    propostasRecusadas: n(`SELECT COUNT(*) n FROM propostas WHERE status = 'recusada' AND date(atualizado_em) BETWEEN ? AND ?`, de, ate),
    propostasSemResposta: n(`SELECT COUNT(*) n FROM propostas WHERE status = 'aberta' AND valida_ate >= ? AND date(atualizado_em) <= ?`, hoje, limiteResp),
    novos: { clientes: new Set(novos.map((a) => a.cliente_id)).size, mrr: mrr(novos) },
    perdidos: { clientes: new Set(perd.map((a) => a.cliente_id)).size, mrr: mrr(perd) },
    ticketMedio: ativos.length ? Math.round(mrr(ativos) / ativos.length) : 0,
  };
}

const pct = (v: number) => `${(v * 100).toLocaleString("pt-BR", { maximumFractionDigits: 1 })}%`;
const n0 = (v: number) => Math.round(v).toLocaleString("pt-BR");
const reais = (c: number) => (c / 100).toLocaleString("pt-BR", { style: "currency", currency: "BRL" });
/** Variação relativa; null quando não dá para comparar (anterior zero). */
export const variacao = (a: number, b: number) => (b > 0 ? (a - b) / b : null);
const razao = (a: number, b: number) => (b > 0 ? a / b : null);

export type Analise = {
  periodo: string; funil: Etapa[]; alertas: Alerta[];
  saldo: { novos: DadosLocais["novos"]; perdidos: DadosLocais["perdidos"]; mrr: number };
  canais: { canal: string; leads: number; fechados: number; receita: number; gasto: number; cac: number | null; nivel: Nivel }[];
  nota: number; temSite: boolean; temZap: boolean;
};

/** Nota de 0 a 10: começa em 10, −2 por vermelho e −0,5 por amarelo. */
export const notaGeral = (alertas: Alerta[]) => Math.max(0, Math.round((10 - 2 * alertas.filter((a) => a.nivel === "bad").length - 0.5 * alertas.filter((a) => a.nivel === "warn").length) * 10) / 10);

export function analisar(o: { snap: Snapshot | null; origem: { canais: LinhaOrigem[]; total: LinhaOrigem | Omit<LinhaOrigem, "chave" | "canal" | "diasAteFechar">; semOrigem: number } | null; local: DadosLocais; periodo?: string }): Analise {
  const { snap, origem, local } = o;
  const A: Numeros | null = snap?.atual ?? null, B: Numeros | null = snap?.anterior ?? null;
  const alertas: Alerta[] = [];
  const add = (a: Alerta) => alertas.push(a);

  // ---- funil
  const leads = origem ? origem.total.leads : (A ? A.ads_leads || null : null);
  const fechados = origem ? origem.total.fechados : local.propostasAceitas;
  const alcance = A ? A.alcance_ig + A.views_tt : null;
  const funil: Etapa[] = [
    { rot: "Alcance (Instagram/TikTok)", valor: alcance, anterior: B ? B.alcance_ig + B.views_tt : null },
    { rot: "Visitas ao site", valor: A ? A.sessoes : null, anterior: B ? B.sessoes : null },
    { rot: "Cliques no WhatsApp", valor: A ? A.wa : null, anterior: B ? B.wa : null },
    { rot: "Contatos no WhatsApp", valor: leads, anterior: null },
    { rot: "Propostas enviadas", valor: local.propostasCriadas, anterior: null },
    { rot: origem ? "Fechados no ZapFlow" : "Propostas aceitas", valor: fechados, anterior: null },
  ];
  for (let i = 0; i < funil.length - 1; i++) {
    const a = funil[i].valor, b = funil[i + 1].valor;
    // as fontes são diferentes (site, ZapFlow, Central): passar de 100% não é conversão, então não mostra
    funil[i + 1].taxa = a && b !== null && b <= a ? b / a : null;
  }

  // ---- marketing (site e redes)
  if (A && B) {
    const queda = (rot: string, a: number, b: number, href: string, acao: string) => {
      const v = variacao(a, b);
      if (v !== null && v <= -LIMITES.queda) add({ nivel: v <= -LIMITES.quedaGrave ? "bad" : "warn", area: "Marketing", titulo: `${rot} caiu ${pct(-v)}`,
        conta: `${n0(a)} agora contra ${n0(b)} no período anterior.`, acao, href });
    };
    queda("Alcance no Instagram", A.alcance_ig, B.alcance_ig, "/marketing/guia", "Volte a postar com constância: use as próximas postagens do Guia.");
    queda("Visitas ao site", A.sessoes, B.sessoes, "/marketing/crescimento?aba=diagnostico", "Veja o diagnóstico do site e as buscas em que ele quase aparece.");
    queda("Cliques no WhatsApp", A.wa, B.wa, "/marketing/crescimento", "Confira se o botão do WhatsApp está visível no site e na bio.");
    const sw = razao(A.wa, A.sessoes);
    if (sw !== null && A.sessoes >= 50 && sw < LIMITES.siteParaWhats)
      add({ nivel: sw < LIMITES.siteParaWhatsRuim ? "bad" : "warn", area: "Site", titulo: `O site quase não leva ao WhatsApp (${pct(sw)})`,
        conta: `${n0(A.wa)} cliques no WhatsApp em ${n0(A.sessoes)} visitas. Referência: ${pct(LIMITES.siteParaWhats)} ou mais.`,
        acao: "Coloque o botão do WhatsApp no topo e no fim de cada página e uma chamada clara (“Fale com um contador”).", href: "/marketing/crescimento?aba=diagnostico" });
    if (A.novos_posts === 0) add({ nivel: "bad", area: "Instagram", titulo: "Nenhum post no período", conta: "0 posts publicados.", acao: "Poste os lembretes de prazo prontos no Guia.", href: "/marketing/guia" });
    else if (A.novos_posts < LIMITES.postsMes) add({ nivel: "warn", area: "Instagram", titulo: `Poucos posts (${A.novos_posts})`, conta: `${A.novos_posts} posts no período. Referência: ${LIMITES.postsMes} por mês (2 por semana).`, acao: "Use as próximas postagens do Guia.", href: "/marketing/guia" });
    if (A.ads_gasto > 0 && A.ads_leads === 0) add({ nivel: "bad", area: "Anúncios", titulo: "Anúncio gastando sem trazer contato", conta: `${reais(A.ads_gasto * 100)} gastos e 0 contatos.`, acao: "Pause o anúncio e revise público e criativo antes de gastar mais." });
  }
  for (const it of (snap?.diagnostico ?? []).flatMap((d) => d.itens.map((i) => ({ ...i, area: d.area })))) {
    if (it.status === "ruim") add({ nivel: "bad", area: it.area, titulo: it.nome, conta: [it.valor, it.porque].filter(Boolean).join(". "), acao: it.acao, href: "/marketing/crescimento?aba=diagnostico" });
  }

  // ---- WhatsApp e canais (ZapFlow)
  const canais: Analise["canais"] = [];
  if (origem) {
    for (const c of origem.canais) {
      const cac = c.fechados > 0 && c.gasto > 0 ? Math.round(c.gasto / c.fechados) : null;
      let nivel: Nivel = c.fechados > 0 ? "ok" : "warn";
      if (c.gasto > 0 && c.fechados === 0) {
        nivel = "bad";
        add({ nivel: "bad", area: "Vendas", titulo: `${nomeCanal(c.canal)}: gasto sem nenhum cliente`, conta: `${reais(c.gasto)} gastos, ${plural(c.leads, "contato")}, nenhum cliente fechado.`, acao: "Pause ou mude esse canal; concentre no que já fecha.", href: "/marketing/origem" });
      } else if (cac !== null && local.ticketMedio > 0 && cac > LIMITES.cacTickets * local.ticketMedio) {
        nivel = "warn";
        add({ nivel: "warn", area: "Vendas", titulo: `${nomeCanal(c.canal)}: cliente caro`, conta: `Custo por cliente ${reais(cac)} = ${n0(cac / local.ticketMedio)}× o honorário mensal médio (${reais(local.ticketMedio)}). Referência: até ${LIMITES.cacTickets}×.`, acao: "Reveja o anúncio ou a oferta desse canal.", href: "/marketing/origem" });
      }
      canais.push({ canal: nomeCanal(c.canal), leads: c.leads, fechados: c.fechados, receita: c.receitaMensal + c.receitaEstimada, gasto: c.gasto, cac, nivel });
    }
    const t = origem.total;
    if (t.leads >= 10 && origem.semOrigem / t.leads >= LIMITES.semOrigem)
      add({ nivel: "warn", area: "WhatsApp", titulo: `${pct(origem.semOrigem / t.leads)} dos contatos sem origem`, conta: `${origem.semOrigem} de ${t.leads} contatos.`, acao: "Use os links rastreados do ZapFlow na bio, no site e nos anúncios.", href: "/marketing/origem" });
    const lp = razao(local.propostasCriadas, t.leads);
    if (lp !== null && t.leads >= 10 && lp < 0.2) add({ nivel: "warn", area: "Vendas", titulo: `Poucos contatos viram proposta (${pct(lp)})`, conta: `${local.propostasCriadas} propostas para ${t.leads} contatos.`, acao: "Responda rápido e envie proposta na primeira conversa.", href: "/oportunidades/propostas" });
  }

  // ---- vendas e carteira (sempre)
  const decididas = local.propostasAceitas + local.propostasRecusadas;
  const fecha = razao(local.propostasAceitas, decididas);
  if (fecha !== null && decididas >= LIMITES.minPropostas && fecha < LIMITES.propostaFecha)
    add({ nivel: "bad", area: "Vendas", titulo: `Propostas quase não fecham (${pct(fecha)})`, conta: `${local.propostasAceitas} aceitas de ${decididas} decididas. Referência: ${pct(LIMITES.propostaFecha)} ou mais.`, acao: "Revise preço e escopo; ligue para quem recusou e pergunte o motivo.", href: "/oportunidades/propostas" });
  if (local.propostasSemResposta > 0)
    add({ nivel: "warn", area: "Vendas", titulo: `${plural(local.propostasSemResposta, "proposta")} sem resposta há mais de ${LIMITES.semResposta} dias`, conta: "Abertas, ainda válidas e sem movimento.", acao: "Mande uma mensagem hoje.", href: "/oportunidades/propostas" });
  const saldo = local.novos.mrr - local.perdidos.mrr;
  if (local.perdidos.mrr > 0 && saldo < 0)
    add({ nivel: "bad", area: "Carteira", titulo: "O escritório encolheu no período", conta: `Entrou ${reais(local.novos.mrr)}/mês, saiu ${reais(local.perdidos.mrr)}/mês: saldo ${reais(saldo)}/mês.`, acao: "Veja os clientes em risco antes que saiam.", href: "/relacionamento/risco" });
  else if (local.novos.clientes === 0 && origem && origem.total.fechados > 0) add({ nivel: "warn", area: "Carteira", titulo: "Fechou no ZapFlow, mas sem contrato aqui",
    conta: `${plural(origem.total.fechados, "contato")} em “Fechado” no ZapFlow e 0 contratos iniciados aqui no período.`, acao: "Cadastre os fechados: eles entram no faturamento.", href: "/oportunidades/fechados" });
  else if (local.novos.clientes === 0) add({ nivel: "warn", area: "Carteira", titulo: "Nenhum cliente novo no período", conta: "0 contratos iniciados.", acao: "Cobre as propostas abertas e reforce o canal que mais fecha.", href: "/oportunidades/propostas" });

  const ordem: Record<Nivel, number> = { bad: 0, warn: 1, ok: 2 };
  alertas.sort((a, b) => ordem[a.nivel] - ordem[b.nivel]);
  return {
    periodo: o.periodo ?? snap?.periodo.nome ?? "Últimos 30 dias", funil, alertas, canais,
    saldo: { novos: local.novos, perdidos: local.perdidos, mrr: saldo },
    nota: notaGeral(alertas), temSite: Boolean(snap), temZap: Boolean(origem),
  };
}

/** Monta a análise com o que estiver ligado (site, ZapFlow) e os dados daqui. Nunca lança erro: o que falhar fica de fora. */
export async function lerAnalise(db: DB, hoje: string, periodo = "30d", o: { esperaMs?: number } = {}): Promise<Analise & { erros: string[] }> {
  const { lerCrescimento, origemPainel } = await import("./crescimento.ts");
  const { buscarOrigens, montarRelatorio } = await import("./origem.ts");
  const { sistemaZapflow } = await import("./fechados.ts");
  const erros: string[] = [];
  let snap: Snapshot | null = null;
  if (origemPainel(db)) {
    const l = await lerCrescimento(db, periodo);
    snap = l.dados; if (l.erro) erros.push(`Site: ${l.erro}`);
  }
  const de = snap?.periodo.de ?? new Date(Date.parse(`${hoje}T12:00:00Z`) - 29 * 86_400_000).toISOString().slice(0, 10);
  const ate = snap?.periodo.ate ?? hoje;
  let origem: ReturnType<typeof montarRelatorio> | null = null;
  if (sistemaZapflow(db)) {
    // no Painel espera pouco: se o ZapFlow demorar, a análise sai sem ele em vez de travar a tela
    const busca = buscarOrigens(db, de);
    const limite = o.esperaMs ? new Promise<never>((_, rej) => setTimeout(() => rej(new Error("demorou para responder")), o.esperaMs)) : null;
    try { origem = montarRelatorio(db, await (limite ? Promise.race([busca, limite]) : busca)); } catch (e) { busca.catch(() => {}); erros.push(`ZapFlow: ${(e as Error).message}`); }
  }
  return { ...analisar({ snap, origem, local: dadosLocais(db, de, ate, hoje), periodo: snap?.periodo.nome }), erros };
}
