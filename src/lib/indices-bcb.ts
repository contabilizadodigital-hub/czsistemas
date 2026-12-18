/**
 * Acumulado de 12 meses do IPCA, INPC e IGP-M pela API pública do Banco Central (SGS), gratuita e sem chave.
 * Fonte oficial (conferida em 18/12/2026):
 * - Endereço: https://api.bcb.gov.br/dados/serie/bcdata.sgs.{codigo_serie}/dados/ultimos/{N}?formato=json
 *   (Portal de Dados Abertos do BCB, recurso "json_serie-sgs").
 * - Séries no SGS: 433 = IPCA, 188 = INPC, 189 = IGP-M; todas "Variação percentual mensal".
 * - Resposta: [{ "data": "01/11/2026", "valor": "0.18" }, ...]
 * O acumulado é o produto das 12 variações mensais: (1+v1/100)×…×(1+v12/100) − 1.
 * Só consulta quando você clica; se falhar, o último valor continua valendo.
 */
import type { DatabaseSync } from "node:sqlite";
import { gravarConfig, lerConfig, type IndiceBcb, type IndicesBcb } from "./config.ts";

export const SERIES_BCB: Record<string, number> = { IPCA: 433, INPC: 188, "IGP-M": 189 };

const base = () => process.env.BCB_SGS_URL || "https://api.bcb.gov.br/dados/serie";

type Ponto = { data: string; valor: string };

/** Acumulado em % (2 casas) a partir das variações mensais em %. */
export function acumular(variacoes: number[]): number {
  const f = variacoes.reduce((t, v) => t * (1 + v / 100), 1);
  return Math.round((f - 1) * 10000) / 100;
}

/** Confere a resposta do SGS e devolve o acumulado e o último mês. */
export function lerSerie(pontos: unknown): IndiceBcb {
  if (!Array.isArray(pontos) || pontos.length !== 12) throw new Error("resposta com formato inesperado");
  const vals = (pontos as Ponto[]).map((p) => {
    const v = Number(String(p?.valor ?? "").trim());
    if (!/^\d{2}\/\d{2}\/\d{4}$/.test(String(p?.data)) || !Number.isFinite(v)) throw new Error("resposta com formato inesperado");
    return v;
  });
  const [, mes, ano] = (pontos as Ponto[])[11].data.split("/");
  return { pct: acumular(vals), ate: `${ano}-${mes}` };
}

export async function consultarSerie(codigo: number, f: typeof fetch = fetch): Promise<IndiceBcb> {
  const r = await f(`${base()}/bcdata.sgs.${codigo}/dados/ultimos/12?formato=json`, { signal: AbortSignal.timeout(15000), headers: { Accept: "application/json" } });
  if (!r.ok) throw new Error(`o Banco Central respondeu ${r.status}`);
  return lerSerie(await r.json());
}

/**
 * Busca os três índices. Só grava se os três vierem certos; se algo falhar, mantém a última consulta e guarda o erro.
 * Quando o índice escolhido em "Índice" é um dos três, atualiza também o percentual usado no cálculo.
 */
export async function atualizarIndices(db: DatabaseSync, f: typeof fetch = fetch, agora = new Date()):
  Promise<{ ok: true; dados: IndicesBcb; aplicado: IndiceBcb | null } | { ok: false; erro: string; anterior: IndicesBcb | null }> {
  const anterior = lerConfig(db, "indices_bcb");
  try {
    const indices: Record<string, IndiceBcb> = {};
    for (const [nome, cod] of Object.entries(SERIES_BCB)) indices[nome] = await consultarSerie(cod, f);
    const dados: IndicesBcb = { consultado_em: agora.toISOString(), indices, erro: null, erro_em: null };
    gravarConfig(db, "indices_bcb", dados);
    const escolhido = indices[lerConfig(db, "indice_reajuste_nome").trim().toUpperCase()] ?? null;
    if (escolhido) gravarConfig(db, "indice_reajuste_pct", escolhido.pct);
    return { ok: true, dados, aplicado: escolhido };
  } catch (e) {
    const err = e as Error;
    const erro = err.name === "TimeoutError" || err.name === "AbortError" ? "o Banco Central não respondeu a tempo"
      : /fetch failed|ENOTFOUND|ECONN/.test(err.message) ? "sem conexão com o Banco Central" : err.message;
    if (anterior) gravarConfig(db, "indices_bcb", { ...anterior, erro, erro_em: agora.toISOString() });
    return { ok: false, erro, anterior };
  }
}
