import crypto from "node:crypto";
import type { DatabaseSync } from "node:sqlite";

/**
 * Configurações da Central (tela Configurações). Guardadas na tabela "configuracoes" como JSON.
 * Tudo tem valor padrão: sem mexer em nada, a Central funciona como antes.
 */

type DB = DatabaseSync;

export type Cenario = { crescimento: number; churn: number; inadimplencia: number; reajusteDespesas: number };

export type IndiceBcb = { pct: number; ate: string };   // ate = último mês da série ("2026-11")
export type IndicesBcb = { consultado_em: string; indices: Record<string, IndiceBcb>; erro?: string | null; erro_em?: string | null };

export type Configuracoes = {
  escritorio_nome: string;
  escritorio_subtitulo: string;
  meu_whatsapp: string;           // seu número, para o resumo do Meu dia (só por clique)
  dia_vencimento_padrao: number;
  categorias_despesa: string[];
  cenarios: { pessimista: Cenario; base: Cenario; otimista: Cenario };
  sync_intervalo_min: number;
  sessao_horas: number;
  login_max_tentativas: number;
  api_key_portal: string | null;
  valor_hora_meta: number;        // R$ por hora que você quer ganhar (0 = sem meta)
  indice_reajuste_nome: string;
  indice_reajuste_pct: number;    // % acumulado em 12 meses do índice
  /** última consulta ao Banco Central (SGS): acumulado 12 meses de IPCA, INPC e IGP-M; só muda no clique */
  indices_bcb: IndicesBcb | null;
  cor_destaque: string;           // chave de CORES_DESTAQUE
  aliquota_imposto: number;       // % do faturamento que vai para imposto (diagnóstico e simulador)
  meta_lucro_mensal: number;      // R$ de lucro por mês que você quer (0 = sem meta)
  pix_chave: string;              // chave Pix do escritório (tela Cobrança); vazio = não mostra Pix
  pix_nome: string;               // nome do recebedor como está no banco
  pix_cidade: string;
  governo_frequencia: Record<string, number>; // Obrigações › Governo: conferir a caixa postal a cada N dias, por órgão
  cobranca_dias_antes: number;    // a lista de cobrança mostra o que vence nos próximos N dias
  cobranca_modelos: ModelosCobranca;
  documentos_prazo_dia: number;   // até que dia do mês o cliente deve mandar os documentos
  documentos_modelo: string;      // mensagem de pedido de documentos (tela Documentos)
  reajuste_modelo: string;        // aviso de reajuste (tela Reajustes)
  horas_padrao_regime: Record<string, number>; // horas/mês estimadas por regime quando o cliente não tem as dele (0 = sem estimativa)
  reserva_meses: number;          // reserva mínima de caixa, em meses de despesa fixa (Projeção e Painel)
  retirada_mensal: number;        // retirada mensal planejada do dono, em centavos (Projeção)
  projecao_modo: "historico" | "manual"; // Base calculado do histórico real ou valores fixos dos cenários
  projecao_variacao_pct: number;  // quanto o pessimista/otimista variam em torno do Base (% sobre cada premissa)
  nfe_dist_ambiente: "1" | "2";   // NF-e dos clientes na SEFAZ: 2 = homologação (padrão), 1 = produção (só você troca, com confirmação)
  painel_marketing: boolean;      // painel de marketing do site (pasta painel/, Windsor.ai): opcional, desligado por padrão (Integrações)
  saldo_inter: { valor_centavos: number; consultado_em: string; data_referencia: string | null } | null; // última consulta do saldo no Inter
};

/** Textos padrão da tela Cobrança (editáveis lá). */
export type ModelosCobranca = { lembrete: string; hoje: string; atraso: string };

/** Texto padrão do pedido de documentos (editável na tela Documentos). */
export const MODELO_DOCUMENTOS =
  "Olá, {nome}! Tudo bem? Para fecharmos a contabilidade de {referencia}, precisamos destes documentos até {prazo}:\n\n{lista}\n\nPode mandar por aqui mesmo. Obrigado!";

/** Texto padrão do aviso de reajuste (editável na tela Reajustes). */
export const MODELO_REAJUSTE =
  "Olá, {nome}! Tudo bem? Passando para avisar que, como previsto no contrato, o honorário de {plano} será reajustado pelo {indice} acumulado dos últimos 12 meses ({percentual}).\n\nA partir de {mes}, o valor passa de {valor_atual} para {valor_novo}.\n\nQualquer dúvida, estou à disposição. Obrigado pela parceria!";

export const MODELOS_PADRAO: ModelosCobranca = {
  lembrete: "Olá, {nome}! Tudo bem? Passando para lembrar que a fatura de {descricao}, no valor de {valor}, vence em {vencimento}.{pix}\n\nQualquer dúvida, estou à disposição.",
  hoje: "Olá, {nome}! Tudo bem? A fatura de {descricao}, no valor de {valor}, vence hoje ({vencimento}).{pix}\n\nSe já pagou, por favor desconsidere.",
  atraso: "Olá, {nome}! Tudo bem? Não identificamos o pagamento da fatura de {descricao}, no valor de {valor}, que venceu em {vencimento} ({dias} dia(s) de atraso).{pix}\n\nSe já pagou, pode me enviar o comprovante? Obrigado!",
};

/**
 * Cores de destaque (Configurações › Escritório). `cor` é a que vai para o Portal, os links públicos e as artes;
 * as outras são da própria Central: `tela` (botões), `forte` (texto sobre claro), `menu` (texto sobre o menu escuro) e `suave` (fundo).
 */
export const CORES_DESTAQUE: Record<string, { nome: string; cor: string; tela: string; forte: string; menu: string; suave: string }> = {
  roxo: { nome: "Índigo (igual ao Cz sistemas)", cor: "#6C63FF", tela: "#4F46E5", forte: "#3F37C9", menu: "#A5A0FF", suave: "#ECEBFF" },
  azul: { nome: "Azul", cor: "#3b82f6", tela: "#2563EB", forte: "#1D4ED8", menu: "#93C5FD", suave: "#E8EFFF" },
  verde: { nome: "Verde", cor: "#10b981", tela: "#15803D", forte: "#166534", menu: "#6EE7B7", suave: "#E7F6EC" },
  ambar: { nome: "Âmbar", cor: "#f59e0b", tela: "#B45309", forte: "#92400E", menu: "#FCD34D", suave: "#FEF3C7" },
};

/**
 * Categoria da retirada do dono (pró-labore e lucros). Não é custo da operação: Projeção e DRE mostram numa linha própria,
 * fora das despesas, e ela sempre aparece na lista de categorias.
 */
export const CATEGORIA_RETIRADA = "Retirada/pró-labore";

function comRetirada(l: string[]): string[] {
  return l.includes(CATEGORIA_RETIRADA) ? l : [...l.filter((c) => c !== "Outros"), CATEGORIA_RETIRADA, ...(l.includes("Outros") ? ["Outros"] : [])];
}

export const PADRAO: Configuracoes = {
  escritorio_nome: "Central do Escritório",
  escritorio_subtitulo: "CZ Sistemas",
  meu_whatsapp: "",
  dia_vencimento_padrao: 10,
  categorias_despesa: ["Infraestrutura", "Licenças e software", "Pessoal", "Impostos", "Marketing", "Contabilidade", "Bancárias", "Retirada/pró-labore", "Outros"],
  cenarios: {
    pessimista: { crescimento: 0, churn: 3, inadimplencia: 10, reajusteDespesas: 1 },
    base: { crescimento: 2, churn: 1.5, inadimplencia: 5, reajusteDespesas: 0.5 },
    otimista: { crescimento: 5, churn: 1, inadimplencia: 3, reajusteDespesas: 0.3 },
  },
  sync_intervalo_min: Number(process.env.SYNC_INTERVAL_MIN || 15),
  sessao_horas: 12,
  login_max_tentativas: 8,
  api_key_portal: null,
  valor_hora_meta: 0,
  indice_reajuste_nome: "IPCA",
  indice_reajuste_pct: 0,
  indices_bcb: null,
  cor_destaque: "roxo",
  aliquota_imposto: 6,
  meta_lucro_mensal: 0,
  pix_chave: "",
  pix_nome: "",
  pix_cidade: "",
  governo_frequencia: { ecac: 7, dte_es: 7, prefeitura: 7 },
  cobranca_dias_antes: 3,
  cobranca_modelos: MODELOS_PADRAO,
  documentos_prazo_dia: 5,
  documentos_modelo: MODELO_DOCUMENTOS,
  reajuste_modelo: MODELO_REAJUSTE,
  horas_padrao_regime: {},
  reserva_meses: 3,
  retirada_mensal: 0,
  projecao_modo: "historico",
  projecao_variacao_pct: 50,
  nfe_dist_ambiente: "2",
  painel_marketing: false,
  saldo_inter: null,
};

export function garantirTabela(db: DB) {
  db.exec(`CREATE TABLE IF NOT EXISTS configuracoes (chave TEXT PRIMARY KEY, valor TEXT NOT NULL, atualizado_em TEXT NOT NULL DEFAULT (datetime('now')))`);
}

export function lerConfig<K extends keyof Configuracoes>(db: DB, chave: K): Configuracoes[K] {
  const r = db.prepare(`SELECT valor FROM configuracoes WHERE chave = ?`).get(chave) as { valor: string } | undefined;
  if (!r) return PADRAO[chave];
  try {
    const v = JSON.parse(r.valor) as Configuracoes[K];
    return (chave === "categorias_despesa" && Array.isArray(v) ? comRetirada(v as string[]) : v) as Configuracoes[K];
  } catch {
    return PADRAO[chave];
  }
}

export function todasConfig(db: DB): Configuracoes {
  const out = { ...PADRAO } as Record<string, unknown>;
  for (const r of db.prepare(`SELECT chave, valor FROM configuracoes`).all() as { chave: string; valor: string }[]) {
    if (r.chave in PADRAO) { try { out[r.chave] = JSON.parse(r.valor); } catch { /* mantém o padrão */ } }
  }
  if (Array.isArray(out.categorias_despesa)) out.categorias_despesa = comRetirada(out.categorias_despesa as string[]);
  return out as Configuracoes;
}

export function gravarConfig<K extends keyof Configuracoes>(db: DB, chave: K, valor: Configuracoes[K]) {
  db.prepare(`INSERT INTO configuracoes (chave, valor, atualizado_em) VALUES (?, ?, datetime('now'))
              ON CONFLICT(chave) DO UPDATE SET valor = excluded.valor, atualizado_em = excluded.atualizado_em`)
    .run(chave, JSON.stringify(valor));
}

/** Chave que o Portal usa na API /api/v1: a gerada na tela ou, se não houver, a do .env. */
export function chaveApiPortal(db: DB): string | null {
  return lerConfig(db, "api_key_portal") || process.env.CENTRAL_API_KEY || null;
}

export function novaChaveApi(): string {
  return "czc_" + crypto.randomBytes(24).toString("base64url");
}

/** limites para não deixar a Central num estado ruim por um valor digitado errado */
export function limitar(v: unknown, min: number, max: number, padrao: number): number {
  const n = Number(String(v ?? "").replace(",", "."));
  return Number.isFinite(n) ? Math.min(max, Math.max(min, n)) : padrao;
}
