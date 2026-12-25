import { plural } from "./util.ts";
import type { DB } from "./db.ts";
import type { Numeros, Snapshot } from "./crescimento.ts";
import type { LinhaOrigem } from "./origem.ts";
import { nomeCanal } from "./origem.ts";
import { valorMensal } from "./contratos.ts";
import { semVisitasDoPainel } from "./crescimento.ts";
import type { Contagem, ResumoVisitas } from "./visitas-site.ts";

/**
 * Análise de crescimento: junta o site/Instagram (painel do site), o WhatsApp, as propostas e os contratos
 * num funil só e aponta, com a conta à mostra, o que está ruim (vermelho), o que pede atenção (amarelo) e o que vai bem.
 * Só leitura. Os limites usados estão em LIMITES e aparecem no "?" de cada alerta.
 */

export const LIMITES = {
  queda: 0.2, quedaGrave: 0.4,          // variação contra o período anterior
  siteParaWhats: 0.02, siteParaWhatsRuim: 0.01, // cliques no WhatsApp ÷ visitas do site
  propostaFecha: 0.25, minPropostas: 4,  // propostas aceitas ÷ propostas decididas
  semResposta: 5,                        // dias de proposta aberta sem retorno
  postsMes: 8,                           // posts no Instagram/TikTok em 30 dias
  semOrigem: 0.3,                        // leads sem origem ÷ leads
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
  canais: { canal: string; leads: number; fechados: number; receita: number; nivel: Nivel }[];
  nota: number; temSite: boolean; temWhats: boolean;
};

/** Nota de 0 a 10: começa em 10, −2 por vermelho e −0,5 por amarelo. */
export const notaGeral = (alertas: Alerta[]) => Math.max(0, Math.round((10 - 2 * alertas.filter((a) => a.nivel === "bad").length - 0.5 * alertas.filter((a) => a.nivel === "warn").length) * 10) / 10);

export function analisar(o: { snap: Snapshot | null; origem: { canais: LinhaOrigem[]; total: LinhaOrigem | Omit<LinhaOrigem, "chave" | "canal" | "diasAteFechar">; semOrigem: number } | null; local: DadosLocais; periodo?: string; dias?: number;
  /** contador do próprio site: a única fonte de visitas e cliques */ visitas?: { atual: Contagem | null; anterior: Contagem | null };
  /** painel de marketing ligado: sem ele não há alcance de redes, e a etapa some */ painel?: boolean }): Analise {
  const { snap, origem, local } = o, V = o.visitas?.atual ?? null, Va = o.visitas?.anterior ?? null;
  const A: Numeros | null = snap?.atual ?? null, B: Numeros | null = snap?.anterior ?? null;
  const alertas: Alerta[] = [];
  const add = (a: Alerta) => alertas.push(a);

  // ---- funil
  const leads = origem ? origem.total.leads : (A ? A.ads_leads || null : null);
  const fechados = origem ? origem.total.fechados : local.propostasAceitas;
  const alcance = A ? A.alcance_ig + A.views_tt : null;
  const funil: Etapa[] = [
    ...(o.painel === false ? [] : [{ rot: "Alcance (Instagram/TikTok)", valor: alcance, anterior: B ? B.alcance_ig + B.views_tt : null }]),
    { rot: "Visitas ao site", valor: V ? V.entradas : null, anterior: Va ? Va.entradas : null },
    { rot: "Cliques no WhatsApp", valor: V ? V.whatsapp : null, anterior: Va ? Va.whatsapp : null },
    { rot: "Contatos no WhatsApp", valor: leads, anterior: null },
    { rot: "Propostas enviadas", valor: local.propostasCriadas, anterior: null },
    { rot: origem ? "Fechados" : "Propostas aceitas", valor: fechados, anterior: null },
  ];
  for (let i = 0; i < funil.length - 1; i++) {
    const a = funil[i].valor, b = funil[i + 1].valor;
    // as fontes são diferentes (site, WhatsApp, propostas): passar de 100% não é conversão, então não mostra
    funil[i + 1].taxa = a && b !== null && b <= a ? b / a : null;
  }

  // ---- marketing (site e redes)
  const queda = (rot: string, a: number, b: number, href: string, acao: string, verbo = "caiu") => {
    const v = variacao(a, b);
    if (v !== null && v <= -LIMITES.queda) add({ nivel: v <= -LIMITES.quedaGrave ? "bad" : "warn", area: "Marketing", titulo: `${rot} ${verbo} ${pct(-v)}`,
      conta: `${n0(a)} agora contra ${n0(b)} no período anterior.`, acao, href });
  };
  if (V && Va) {
    queda("Visitas ao site", V.entradas, Va.entradas, "/marketing/crescimento", "Veja em Métricas do site de onde as visitas vêm e quais páginas são mais vistas.", "caíram");
    queda("Cliques no WhatsApp", V.whatsapp, Va.whatsapp, "/marketing/crescimento", "Confira se o botão do WhatsApp está visível no site e na bio.", "caíram");
  }
  const sw = V ? razao(V.whatsapp, V.entradas) : null;
  if (V && sw !== null && V.entradas >= 50 && sw < LIMITES.siteParaWhats)
    add({ nivel: sw < LIMITES.siteParaWhatsRuim ? "bad" : "warn", area: "Site", titulo: `O site quase não leva ao WhatsApp (${pct(sw)})`,
      conta: `${n0(V.whatsapp)} cliques no WhatsApp em ${n0(V.entradas)} visitas. Referência: ${pct(LIMITES.siteParaWhats)} ou mais.`,
      acao: "Coloque o botão do WhatsApp no topo e no fim de cada página e uma chamada clara (“Fale com um contador”).", href: "/marketing/crescimento" });
  if (A && B) {
    queda("Alcance no Instagram", A.alcance_ig, B.alcance_ig, "/marketing/guia", "Volte a postar com constância: use as próximas postagens do Guia.");
    if (A.novos_posts === 0) add({ nivel: "bad", area: "Instagram", titulo: "Nenhum post no período", conta: "0 posts publicados.", acao: "Poste os lembretes de prazo prontos no Guia.", href: "/marketing/guia" });
    else if (A.novos_posts < LIMITES.postsMes * Math.min(1, (o.dias ?? 30) / 30)) add({ nivel: "warn", area: "Instagram", titulo: `Poucos posts (${A.novos_posts})`, conta: `${A.novos_posts} posts no período. Referência: ${LIMITES.postsMes} por mês (2 por semana).`, acao: "Use as próximas postagens do Guia.", href: "/marketing/guia" });
    if (A.ads_gasto > 0 && A.ads_leads === 0) add({ nivel: "bad", area: "Anúncios", titulo: "Anúncio gastando sem trazer contato", conta: `${reais(A.ads_gasto * 100)} gastos e 0 contatos.`, acao: "Pause o anúncio e revise público e criativo antes de gastar mais." });
  }
  for (const it of semVisitasDoPainel(snap?.diagnostico ?? []).flatMap((d) => d.itens.map((i) => ({ ...i, area: d.area })))) {
    if (it.status === "ruim") add({ nivel: "bad", area: it.area, titulo: it.nome, conta: [it.valor, it.porque].filter(Boolean).join(". "), acao: it.acao, href: "/marketing/crescimento?aba=diagnostico" });
  }

  // ---- WhatsApp e canais
  const canais: Analise["canais"] = [];
  if (origem) {
    for (const c of origem.canais) {
      const nivel: Nivel = c.fechados > 0 ? "ok" : "warn";
      canais.push({ canal: nomeCanal(c.canal), leads: c.leads, fechados: c.fechados, receita: c.receitaMensal + c.receitaEstimada, nivel });
    }
    const t = origem.total;
    if (t.leads >= 10 && origem.semOrigem / t.leads >= LIMITES.semOrigem)
      add({ nivel: "warn", area: "WhatsApp", titulo: `${pct(origem.semOrigem / t.leads)} dos contatos sem origem`, conta: `${origem.semOrigem} de ${t.leads} contatos.`, acao: "Preencha “De onde veio” na conversa.", href: "/marketing/origem" });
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
  else if (local.novos.clientes === 0 && origem && origem.total.fechados > 0) add({ nivel: "warn", area: "Carteira", titulo: "Fechou, mas sem contrato aqui",
    conta: `${plural(origem.total.fechados, "contato")} em “Fechado” no WhatsApp e 0 contratos iniciados aqui no período.`, acao: "Cadastre os fechados: eles entram no faturamento.", href: "/whatsapp/fechados" });
  else if (local.novos.clientes === 0) add({ nivel: "warn", area: "Carteira", titulo: "Nenhum cliente novo no período", conta: "0 contratos iniciados.", acao: "Cobre as propostas abertas e reforce o canal que mais fecha.", href: "/oportunidades/propostas" });

  const ordem: Record<Nivel, number> = { bad: 0, warn: 1, ok: 2 };
  alertas.sort((a, b) => ordem[a.nivel] - ordem[b.nivel]);
  return {
    periodo: o.periodo ?? snap?.periodo.nome ?? "Últimos 30 dias", funil, alertas, canais,
    saldo: { novos: local.novos, perdidos: local.perdidos, mrr: saldo },
    nota: notaGeral(alertas), temSite: Boolean(V), temWhats: Boolean(origem),
  };
}

/** Monta a análise com o que estiver ligado (site) e os dados daqui. Nunca lança erro: o que falhar fica de fora. */
export async function lerAnalise(db: DB, hoje: string, periodo = "30d"): Promise<Analise & { erros: string[]; painel: boolean; visitas: ResumoVisitas }> {
  const { lerCrescimento, origemPainel, painelLigado } = await import("./crescimento.ts");
  const { resumoVisitas } = await import("./visitas-site.ts");
  const { buscarOrigens, montarRelatorio } = await import("./origem.ts");
  const erros: string[] = [];
  let snap: Snapshot | null = null;
  // só os números guardados: quem fala com o site é a sincronização
  const visitas = resumoVisitas(db, periodo, hoje);
  const painel = painelLigado(db) && Boolean(origemPainel(db));
  if (painel) {
    const l = await lerCrescimento(db, visitas.periodo.p);
    snap = l.dados; if (l.erro) erros.push(`Painel: ${l.erro}`);
  }
  const { de, ate, nome, dias } = visitas.periodo;
  const usa = db.prepare(`SELECT 1 FROM wa_contatos LIMIT 1`).get();
  const origem = usa ? montarRelatorio(db, buscarOrigens(db, de, ate)) : null;
  return { ...analisar({ snap, origem, local: dadosLocais(db, de, ate, hoje), periodo: nome, dias, visitas, painel }), erros, painel, visitas };
}
