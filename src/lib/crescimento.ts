import type { DatabaseSync } from "node:sqlite";
import { lerConfig } from "./config.ts";

/**
 * Crescimento: números de marketing que o Painel de crescimento do site coleta
 * (Instagram, TikTok, GA4, Search Console, Google Meu Negócio, Meta Ads, cliques no WhatsApp,
 * tendências do Google). A Central lê de {site}/painel/central.php com o mesmo token do Portal
 * e guarda uma cópia, para a tela abrir rápido e funcionar mesmo se o site estiver fora do ar.
 * O painel é opcional: desligado em Integrações (padrão), nada é consultado e nenhum erro aparece.
 */

type DB = DatabaseSync;

export const PERIODOS: Record<string, string> = {
  "7d": "Últimos 7 dias", "30d": "Últimos 30 dias", "90d": "Últimos 90 dias", mes: "Este mês", mes_ant: "Mês passado",
};

export type Status = "bom" | "atencao" | "ruim" | "info";
export type ItemDiagnostico = { nome: string; status: Status; valor: string; porque: string; acao: string };
export type AreaDiagnostico = { area: string; nota: number | null; itens: ItemDiagnostico[] };

export type Numeros = {
  seg_ig: number; seg_tt: number; alcance_ig: number; views_tt: number; interacoes: number; visitas_perfil: number;
  cliques_bio: number; wa: number; sessoes: number; usuarios_novos: number; busca_cliques: number; busca_impr: number;
  busca_pos: number; gmb_impr: number; gmb_acoes: number; ads_gasto: number; ads_leads: number; ads_cliques: number;
  ads_cpl: number; novos_posts: number;
};

export type TermoBusca = { termo: string; cliques: number; impr: number; pos: number; ctr: number; esperado?: number; cresc?: number | null };

export type Snapshot = {
  versao: number; gerado_em: string;
  periodo: { p: string; de: string; ate: string; de_ant: string; ate_ant: string; nome: string; dias: number };
  atual: Numeros; anterior: Numeros;
  insights: { tipo: "bom" | "ruim" | "info"; texto: string }[];
  series: { dias: string[]; sessoes: number[]; wa: number[]; seg_ig: number[]; seg_tt: number[] };
  posts: { fonte: string; data: string | null; tipo: string | null; legenda: string; link: string | null; views: number; alcance: number;
    curtidas: number; comentarios: number; compartilhamentos: number; salvos: number }[];
  wa_origens: { origem: string; cliques: number }[];
  site_origens: { origem: string; visitas: number }[];
  termos: { termo: string; cliques: number; impressoes: number }[];
  diagnostico: AreaDiagnostico[];
  oportunidades: { quase: TermoBusca[]; ctr: TermoBusca[]; alta: TermoBusca[] };
  pautas: { termo: string; semente: string; novo: boolean }[];
  calendario: { data: string; titulo: string; pauta: string }[];
  trends_brasil: { termo: string; trafego?: string; noticia?: string; url?: string; nicho?: boolean }[];
  fontes: { fonte: string; nome: string; tem_dados: boolean; ultimo_ok: string | null; erro: string | null }[];
  marketing_mes: { ads_gasto: number; leads: number; wa_cliques: number };
};

function garantir(db: DB) {
  db.exec(`CREATE TABLE IF NOT EXISTS crescimento_cache (
    periodo TEXT PRIMARY KEY, json TEXT NOT NULL, buscado_em TEXT NOT NULL DEFAULT (datetime('now')))`);
}

/** Endereço do painel e token: o painel fica no mesmo site do Portal e usa o token do Portal. */
export function origemPainel(db: DB): { url: string; token: string } | null {
  const p = db.prepare(`SELECT api_url, app_url, api_token FROM sistemas WHERE slug = 'portal'`).get() as
    { api_url: string | null; app_url: string | null; api_token: string | null } | undefined;
  const base = p?.api_url || p?.app_url;
  if (!base || !p?.api_token) return null;
  try {
    return { url: new URL("/painel/central.php", base.replace("{recurso}", "x")).toString(), token: p.api_token };
  } catch {
    return null;
  }
}

/** Ligado em Integrações › Painel de marketing. */
export function painelLigado(db: DB): boolean {
  return lerConfig(db, "painel_marketing") === true;
}

/** A tela Métricas do site usa o contador do próprio site: basta o site conectado (o painel é opcional). */
export function mostrarMetricasDoSite(db: DB): boolean {
  return Boolean(origemPainel(db));
}

/** Visitas e cliques no WhatsApp vêm só do contador do site: o que o painel diz sobre eles fica de fora, para não haver dois números. */
export function semVisitasDoPainel(areas: AreaDiagnostico[]): AreaDiagnostico[] {
  return areas.map((a) => {
    const itens = a.itens.filter((i) => !/^(Visitas no site|Visita → WhatsApp|Cliques no WhatsApp)/.test(i.nome));
    return itens.length === a.itens.length ? a : { ...a, itens, nota: notaArea(itens) };
  }).filter((a) => a.itens.length);
}

/** `semPainel`: o site respondeu 404, ou seja, a pasta painel/ não foi enviada. */
export type Leitura = { dados: Snapshot | null; buscadoEm: string | null; erro: string | null; configurado: boolean; semPainel?: boolean };

const DESLIGADO: Leitura = { dados: null, buscadoEm: null, erro: null, configurado: false };

export function lerCache(db: DB, periodo: string): { dados: Snapshot; buscadoEm: string } | null {
  garantir(db);
  const r = db.prepare(`SELECT json, buscado_em FROM crescimento_cache WHERE periodo = ?`).get(periodo) as { json: string; buscado_em: string } | undefined;
  if (!r) return null;
  try { return { dados: JSON.parse(r.json) as Snapshot, buscadoEm: r.buscado_em }; } catch { return null; }
}

/** Busca no site e guarda. Em caso de falha devolve a última cópia guardada com o erro. */
export async function buscarCrescimento(db: DB, periodo = "30d", f: typeof fetch = fetch): Promise<Leitura> {
  if (!painelLigado(db)) return DESLIGADO;
  if (!(periodo in PERIODOS)) periodo = "30d";
  const o = origemPainel(db);
  const cache = lerCache(db, periodo);
  if (!o) return { dados: cache?.dados ?? null, buscadoEm: cache?.buscadoEm ?? null, erro: null, configurado: false };
  let semPainel = false;
  try {
    const url = new URL(o.url);
    url.searchParams.set("p", periodo);
    const r = await f(url, { headers: { Authorization: `Bearer ${o.token}`, Accept: "application/json" }, signal: AbortSignal.timeout(60_000) });
    if (r.status === 404) { semPainel = true; throw new Error(`o painel de marketing não está em ${new URL("/painel/", o.url)} (HTTP 404).`); }
    const txt = await r.text();
    let j: unknown;
    try { j = JSON.parse(txt); } catch { throw new Error(`O painel respondeu algo que não é JSON (HTTP ${r.status}).`); }
    const obj = j as Record<string, unknown>;
    if (!r.ok || obj.error) throw new Error(String(obj.error ?? `HTTP ${r.status}`));
    if (typeof obj.versao !== "number" || !obj.atual) throw new Error("Resposta do painel em formato inesperado.");
    garantir(db);
    db.prepare(`INSERT INTO crescimento_cache (periodo, json, buscado_em) VALUES (?, ?, datetime('now'))
                ON CONFLICT(periodo) DO UPDATE SET json = excluded.json, buscado_em = excluded.buscado_em`).run(periodo, txt);
    return { dados: obj as unknown as Snapshot, buscadoEm: lerCache(db, periodo)!.buscadoEm, erro: null, configurado: true };
  } catch (e) {
    return { dados: cache?.dados ?? null, buscadoEm: cache?.buscadoEm ?? null, erro: (e as Error).message, configurado: true, semPainel };
  }
}

/** Usa a cópia guardada se tiver menos de `maxMin` minutos; senão busca no site. */
export async function lerCrescimento(db: DB, periodo = "30d", maxMin = 30): Promise<Leitura> {
  if (!painelLigado(db)) return DESLIGADO;
  const c = lerCache(db, periodo);
  const idadeMin = c ? (Date.now() - Date.parse(c.buscadoEm.replace(" ", "T") + "Z")) / 60000 : Infinity;
  if (c && idadeMin < maxMin) return { dados: c.dados, buscadoEm: c.buscadoEm, erro: null, configurado: !!origemPainel(db) };
  return buscarCrescimento(db, periodo);
}

/** Leitura da sincronização automática. O mesmo erro vai para o log uma vez só, até mudar ou o painel voltar a responder. */
const g = globalThis as unknown as { __painelUltimoErro?: string | null };
export async function sincronizarPainel(db: DB, f: typeof fetch = fetch, registrar: (m: string) => void = (m) => console.error("[central] painel de marketing:", m)) {
  const { erro } = await buscarCrescimento(db, "30d", f);
  if (erro && erro !== g.__painelUltimoErro) registrar(erro);
  g.__painelUltimoErro = erro;
}

export function variacao(a: number, b: number): number | null {
  if (!b) return a ? null : 0;
  return ((a - b) / Math.abs(b)) * 100;
}

/** Nota de 0 a 100 de uma área: bom = 100, atenção = 50, ruim = 0 (itens "info" não contam). */
export function notaArea(itens: ItemDiagnostico[]): number | null {
  const v: Record<string, number> = { bom: 100, atencao: 50, ruim: 0 };
  const s = itens.map((i) => v[i.status]).filter((x) => x !== undefined);
  return s.length ? Math.round(s.reduce((a, b) => a + b, 0) / s.length) : null;
}
