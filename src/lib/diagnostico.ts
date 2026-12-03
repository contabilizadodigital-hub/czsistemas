import type { DatabaseSync } from "node:sqlite";
import { concentracao } from "./analise.ts";
import { todasConfig } from "./config.ts";
import { historico, naArea, naAreaOuGeral } from "./financeiro.ts";
import { notaArea, type AreaDiagnostico, type ItemDiagnostico, type Status } from "./crescimento.ts";
import { brl, hoje, mesAtual, somarMeses } from "./util.ts";

/**
 * Diagnóstico do financeiro, com as mesmas regras do Painel de crescimento,
 * mas usando os dados da Central (honorários e despesas do escritório).
 * As faixas (bom / atenção / ruim) são práticas de mercado para negócios de serviço pequenos.
 */

type DB = DatabaseSync;
const n = (v: unknown) => Number(v ?? 0);
const pct = (v: number) => `${v.toLocaleString("pt-BR", { maximumFractionDigits: 1, minimumFractionDigits: 1 })}%`;

export const REF = {
  margem: [30, 15] as const,        // % lucro/receita: >= 30 bom, >= 15 atenção
  inadimplencia: [5, 15] as const,  // % vencido: <= 5 bom, <= 15 atenção
  concentracao: [20, 35] as const,  // % da receita no maior cliente
  outras: [10, 25] as const,        // % das despesas sem categoria clara
};

function faixa(v: number, ref: readonly [number, number], maiorMelhor = true): Status {
  const [bom, ok] = ref;
  return maiorMelhor ? (v >= bom ? "bom" : v >= ok ? "atencao" : "ruim") : (v <= bom ? "bom" : v <= ok ? "atencao" : "ruim");
}

/** Meses fechados (sem o mês atual), descartando o começo sem movimento. */
export function mesesFechados(db: DB, meses = 6) {
  const h = historico(db, somarMeses(mesAtual(), -1), meses);
  while (h.length && h[0].receita === 0 && h[0].despesa === 0) h.shift();
  return h;
}

const media = (xs: number[]) => (xs.length ? xs.reduce((a, b) => a + b, 0) / xs.length : 0);

/** % dos honorários com vencimento nos últimos 3 meses que estão vencidos há mais de 5 dias, sem baixa. */
export function taxaInadimplencia(db: DB): number {
  const d = hoje();
  const r = db.prepare(`SELECT COALESCE(SUM(valor_centavos),0) tot,
      COALESCE(SUM(CASE WHEN status='pendente' AND vencimento < date(?, '-5 days') THEN valor_centavos END),0) atr
    FROM faturas WHERE status != 'cancelada' AND vencimento BETWEEN date(?, '-3 months') AND ? AND ${naArea("escritorio")}`)
    .get(d, d, d) as { tot: number; atr: number };
  return n(r.tot) ? (n(r.atr) / n(r.tot)) * 100 : 0;
}

export function diagnosticoFinanceiro(db: DB): AreaDiagnostico {
  const cfg = todasConfig(db);
  const itens: ItemDiagnostico[] = [];
  const add = (nome: string, status: Status, valor: string, porque: string, acao: string) => itens.push({ nome, status, valor, porque, acao });
  const fech = mesesFechados(db, 6);

  if (!fech.length) {
    add("Dados", "info", "sem histórico", "Ainda não há meses fechados com honorários ou despesas.",
      "Sincronize o site em Configurações → Integrações e lance as despesas do escritório para liberar o diagnóstico.");
    return { area: "Financeiro", nota: null, itens };
  }

  const ult3 = fech.slice(-3);
  const r3 = media(ult3.map((m) => m.receita)), d3 = media(ult3.map((m) => m.despesa));
  const mg = r3 > 0 ? ((r3 - d3) / r3) * 100 : -100;
  add("Margem de lucro", faixa(mg, REF.margem), pct(mg),
    `Média dos últimos ${ult3.length} mês(es): honorários ${brl(r3)}, despesas ${brl(d3)}.`,
    mg >= 30 ? "Saudável. Guarde a sobra numa reserva de 3 meses de despesas e use o resto para trazer clientes."
      : "Revise as 3 maiores categorias de despesa e os honorários abaixo da sua meta (tela Rentabilidade).");

  if (fech.length >= 6) {
    const ant = fech.slice(-6, -3);
    const r3a = media(ant.map((m) => m.receita)), d3a = media(ant.map((m) => m.despesa));
    const gr = r3a ? ((r3 - r3a) / r3a) * 100 : 0, gd = d3a ? ((d3 - d3a) / d3a) * 100 : 0;
    add("Crescimento (trimestre × anterior)", gr >= 5 ? "bom" : gr >= -5 ? "atencao" : "ruim",
      `honorários ${gr >= 0 ? "+" : ""}${pct(gr)} · despesas ${gd >= 0 ? "+" : ""}${pct(gd)}`,
      "Compara a média dos últimos 3 meses com os 3 anteriores.",
      gd > gr + 5 ? "As despesas estão crescendo mais rápido que os honorários. Corte antes que a margem caia."
        : gr < 0 ? "Os honorários caíram: veja quem saiu e reforce a captação." : "Ritmo bom, mantenha.");
  }

  const inad = taxaInadimplencia(db);
  add("Inadimplência", faixa(inad, REF.inadimplencia, false), pct(inad),
    "Parte dos honorários dos últimos 3 meses vencida há mais de 5 dias e ainda sem baixa.",
    inad > 5 ? "Cobre os atrasados (lista \"Precisa de atenção\" no Dashboard) e mande lembrete 2 dias antes do vencimento."
      : "Ok. Dê baixa nos pagamentos logo que caírem para o número continuar certo.");

  const c = concentracao(db);
  if (c.clientes.length) {
    const top = c.clientes[0];
    add("Dependência do maior cliente", faixa(top.parte * 100, REF.concentracao, false), pct(top.parte * 100),
      `${top.nome} responde por essa fatia dos honorários mensais.`,
      top.parte > 0.2 ? "Risco alto se esse cliente sair. Priorize trazer clientes novos para diluir." : "Receita bem distribuída.");
  }

  const desp = db.prepare(`SELECT COALESCE(SUM(valor_centavos),0) tot,
      COALESCE(SUM(CASE WHEN categoria IN ('Outros','Outras despesas','Sem categoria','') THEN valor_centavos END),0) outr
    FROM despesas WHERE status != 'cancelada' AND competencia >= ? AND ${naAreaOuGeral("escritorio")}`)
    .get(somarMeses(mesAtual(), -3)) as { tot: number; outr: number };
  if (n(desp.tot) > 0) {
    const po = (n(desp.outr) / n(desp.tot)) * 100;
    add("Despesas sem categoria", faixa(po, REF.outras, false), pct(po),
      "Despesas em \"Outros\": sem categoria clara, não dá para saber para onde vai o dinheiro.",
      "Em Despesas, troque a categoria dos lançamentos em \"Outros\". Crie categorias novas em Configurações → Financeiro.");
  }

  const clientes = c.clientes.length;
  const ticket = clientes ? c.total / clientes : 0;
  const imp = (cfg.aliquota_imposto || 0) / 100;
  if (ticket > 0) {
    const liq = ticket * (1 - imp);
    const pe = Math.ceil(d3 / liq);
    add("Ponto de equilíbrio", clientes >= pe * 1.3 ? "bom" : clientes >= pe ? "atencao" : "ruim", `${pe} clientes (você tem ${clientes})`,
      `Clientes no honorário médio de ${brl(ticket)} necessários para pagar a despesa média do mês${imp ? `, já tirando ${pct(imp * 100)} de imposto` : ""}.`,
      clientes < pe ? "Abaixo do equilíbrio: a operação depende de serviços avulsos. Foque em fechar honorários recorrentes."
        : "Acima do equilíbrio. Cada cliente novo vira quase todo lucro.");
    const meta = (cfg.meta_lucro_mensal || 0) * 100;
    if (meta > 0) {
      const pm = Math.ceil((d3 + meta) / liq);
      add("Clientes para a meta de lucro", clientes >= pm ? "bom" : "info", `${pm} clientes`,
        `Para lucrar ${brl(meta)}/mês com o honorário médio e as despesas atuais.`,
        clientes >= pm ? "Meta batida!" : `Faltam ${pm - clientes} cliente(s). Simule caminhos em Projeção → Simulador.`);
    }
  }
  return { area: "Financeiro", nota: notaArea(itens), itens };
}

/** Fechamento previsto do mês atual (honorários e despesas do escritório). */
export function previsaoMes(db: DB) {
  const comp = mesAtual();
  const f = db.prepare(`SELECT
      COALESCE(SUM(CASE WHEN status='paga' THEN valor_centavos END),0) recebido,
      COALESCE(SUM(CASE WHEN status='pendente' THEN valor_centavos END),0) pendente
    FROM faturas WHERE competencia = ? AND ${naArea("escritorio")}`).get(comp) as { recebido: number; pendente: number };
  const d = db.prepare(`SELECT
      COALESCE(SUM(CASE WHEN status='paga' THEN valor_centavos END),0) pago,
      COALESCE(SUM(CASE WHEN status!='cancelada' THEN valor_centavos END),0) total
    FROM despesas WHERE competencia = ? AND ${naAreaOuGeral("escritorio")}`).get(comp) as { pago: number; total: number };
  const fech = mesesFechados(db, 3);
  const inad = taxaInadimplencia(db) / 100;
  const receitaPrev = n(f.recebido) + Math.round(n(f.pendente) * (1 - inad));
  const despesaPrev = Math.max(n(d.total), Math.round(media(fech.map((m) => m.despesa))));
  const hj = new Date(hoje() + "T12:00:00");
  return {
    recebido: n(f.recebido), aReceber: n(f.pendente), pago: n(d.pago), receitaPrev, despesaPrev,
    lucroPrev: receitaPrev - despesaPrev, inadimplencia: inad * 100, base: fech.length,
    dia: hj.getDate(), dias: new Date(hj.getFullYear(), hj.getMonth() + 1, 0).getDate(),
  };
}

/** Valores iniciais do simulador "e se…?", tirados dos dados reais (em reais, não centavos). */
export function premissasSimulador(db: DB, adsGastoMes = 0) {
  const cfg = todasConfig(db);
  const c = concentracao(db);
  const clientes = c.clientes.length;
  const fech = mesesFechados(db, 6).slice(-3);
  const novos3 = n((db.prepare(`SELECT COUNT(DISTINCT cliente_id) q FROM assinaturas WHERE inicio >= date(?, '-3 months') AND ${naArea("escritorio")}`)
    .get(hoje()) as { q: number }).q);
  const saidas6 = n((db.prepare(`SELECT COUNT(DISTINCT cliente_id) q FROM assinaturas WHERE status = 'cancelada' AND fim >= date(?, '-6 months') AND ${naArea("escritorio")}`)
    .get(hoje()) as { q: number }).q);
  const avulsos = n((db.prepare(`SELECT COALESCE(SUM(valor_centavos),0) v FROM faturas WHERE assinatura_id IS NULL AND status != 'cancelada'
      AND competencia >= ? AND competencia < ? AND ${naArea("escritorio")}`).get(somarMeses(mesAtual(), -3), mesAtual()) as { v: number }).v) / 3;
  const porCat = (cats: string[]) => n((db.prepare(`SELECT COALESCE(SUM(valor_centavos),0) v FROM despesas WHERE status != 'cancelada'
      AND categoria IN (${cats.map(() => "?").join(",")}) AND competencia >= ? AND competencia < ? AND ${naAreaOuGeral("escritorio")}`)
    .get(...cats, somarMeses(mesAtual(), -3), mesAtual()) as { v: number }).v) / 3;
  const marketing = porCat(["Marketing"]), impostos = porCat(["Impostos"]);
  const despMedia = media(fech.map((m) => m.despesa));
  const r = (v: number) => Math.round(v) / 100; // centavos → reais
  return {
    clientes, ticket: clientes ? r(c.total / clientes) : 300,
    novos: novos3 ? Math.round((novos3 / 3) * 10) / 10 : 1,
    churn: clientes && saidas6 ? Math.round(((saidas6 / 6 / clientes) * 100) * 10) / 10 : 2,
    avulsos: r(avulsos), fixas: r(Math.max(0, despMedia - marketing - impostos)),
    imposto: cfg.aliquota_imposto || 0, marketing: Math.max(r(marketing), Math.round(adsGastoMes)),
    meta: cfg.meta_lucro_mensal || 0, reajuste: 0, meses: 12,
  };
}
export type Premissas = ReturnType<typeof premissasSimulador>;
