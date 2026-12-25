import type { DB } from "./db.ts";
import { transacao } from "./db.ts";
import type { Sistema } from "./financeiro.ts";
import { registrarEvento, urlDoRecurso, type Fetcher } from "./integracoes.ts";
import { hoje } from "./util.ts";

/**
 * Visitas do site: o contador do próprio site (tabela site_visitas), lido do Portal pelo recurso "visitas",
 * com o mesmo token. As contas são as do admin do Portal: visitas = entradas (chegadas de fora do site).
 * Totais por dia ficam em visitas_dia; páginas, origens e botões vêm prontos por período e só a última resposta é guardada.
 * Dia dentro do que já foi lido e depois de `desde` sem linha é zero; antes de `desde` (ou ainda não lido) é "sem dados".
 */

export const DIAS_PRIMEIRA = 400, DIAS_ROTINA = 7;
export const FALTA_ARQUIVO = "Falta atualizar o arquivo do site";

export type Contagem = { views: number; entradas: number; whatsapp: number; telefone: number; contratar: number; calculadora: number };
export type Dia = Contagem & { dia: string };
export type Listas = {
  paginas: (Contagem & { pagina: string })[]; origens: { origem: string; n: number }[]; botoes: { botao: string; pagina: string; n: number }[];
};
type Resposta = Listas & { de: string; ate: string; desde: string | null; por_dia: Dia[] };
/** O que já foi lido do site: `de` a `ate`, sem buraco. */
export type Estado = { desde: string | null; de: string | null; ate: string | null; buscado_em: string | null; erro: string | null };

const CAMPOS = ["views", "entradas", "whatsapp", "telefone", "contratar", "calculadora"] as const;
const DIA = /^\d{4}-\d{2}-\d{2}$/;

export const somarDias = (dia: string, n: number) => new Date(Date.parse(`${dia}T12:00:00Z`) + n * 86_400_000).toISOString().slice(0, 10);
const diasEntre = (de: string, ate: string) => Math.round((Date.parse(`${ate}T12:00:00Z`) - Date.parse(`${de}T12:00:00Z`)) / 86_400_000) + 1;

/* ------------------------------ períodos (os mesmos do admin do Portal) ------------------------------ */

export const PERIODOS_VISITAS: Record<string, string> = {
  "7d": "Últimos 7 dias", "30d": "Últimos 30 dias", "90d": "Últimos 90 dias", mes: "Este mês", mes_ant: "Mês passado",
};
export type Periodo = { p: string; nome: string; de: string; ate: string; deAnt: string; ateAnt: string; dias: number };

export function periodoDe(p: string | undefined, hojeISO: string): Periodo {
  const chave = p && Object.hasOwn(PERIODOS_VISITAS, p) ? p : "30d";
  const mesAntes = (dia: string) => `${somarDias(`${dia.slice(0, 7)}-01`, -1).slice(0, 7)}-01`;
  let de: string, ate = hojeISO, deAnt: string, ateAnt: string;
  if (chave === "mes" || chave === "mes_ant") {
    de = `${hojeISO.slice(0, 7)}-01`;
    if (chave === "mes_ant") { ate = somarDias(de, -1); de = `${ate.slice(0, 7)}-01`; }
    deAnt = mesAntes(de);
    const fim = somarDias(de, -1);
    // "Este mês" compara com o mesmo trecho do mês anterior; "Mês passado", com o mês inteiro
    ateAnt = somarDias(deAnt, diasEntre(de, ate) - 1);
    if (chave === "mes_ant" || ateAnt > fim) ateAnt = fim;
  } else {
    const n = Number.parseInt(chave, 10);
    de = somarDias(ate, 1 - n);
    ateAnt = somarDias(de, -1); deAnt = somarDias(de, -n);
  }
  return { p: chave, nome: PERIODOS_VISITAS[chave], de, ate, deAnt, ateAnt, dias: diasEntre(de, ate) };
}

/* ------------------------------ leitura do site ------------------------------ */

function portal(db: DB): Sistema | null {
  const s = db.prepare(`SELECT * FROM sistemas WHERE slug = 'portal'`).get() as unknown as Sistema | undefined;
  return s?.api_url && s.api_token ? s : null;
}

async function buscar(s: Sistema, de: string, ate: string, f: Fetcher): Promise<Resposta> {
  const url = new URL(urlDoRecurso(s, "visitas"));
  url.searchParams.set("de", de); url.searchParams.set("ate", ate);
  const r = await f(url.toString(), { headers: { Authorization: `Bearer ${s.api_token}`, Accept: "application/json" }, signal: AbortSignal.timeout(20_000) });
  let j: { data?: Record<string, unknown>; error?: unknown } | null = null;
  try { j = JSON.parse(await r.text()); } catch { /* página de erro do servidor */ }
  if (r.status === 404) throw new Error(/contador/i.test(String(j?.error ?? "")) ? "O site ainda não tem o contador de visitas" : FALTA_ARQUIVO);
  if (r.status === 401) throw new Error("O site recusou o token");
  if (!r.ok) throw new Error(`O site respondeu ${r.status}${j?.error ? `: ${String(j.error)}` : ""}`);
  const d = j?.data;
  if (!d || Array.isArray(d) || d.de !== de || d.ate !== ate || !Array.isArray(d.por_dia)) throw new Error("O site respondeu em formato inesperado");
  const num = (v: unknown) => Math.max(0, Math.round(Number(v) || 0));
  const lista = (v: unknown) => (Array.isArray(v) ? v : []) as Record<string, unknown>[];
  const conta = (x: Record<string, unknown>) => Object.fromEntries(CAMPOS.map((c) => [c, num(x[c])])) as Contagem;
  return {
    de, ate, desde: DIA.test(String(d.desde ?? "")) ? String(d.desde) : null,
    por_dia: lista(d.por_dia).filter((x) => DIA.test(String(x.dia)) && String(x.dia) >= de && String(x.dia) <= ate).map((x) => ({ dia: String(x.dia), ...conta(x) })),
    paginas: lista(d.paginas).map((x) => ({ pagina: String(x.pagina ?? ""), ...conta(x) })),
    origens: lista(d.origens).map((x) => ({ origem: String(x.origem ?? ""), n: num(x.n) })),
    botoes: lista(d.botoes).map((x) => ({ botao: String(x.botao ?? ""), pagina: String(x.pagina ?? ""), n: num(x.n) })),
  };
}

/* ------------------------------ guardar ------------------------------ */

export function estadoVisitas(db: DB): Estado {
  return (db.prepare(`SELECT desde, de, ate, buscado_em, erro FROM visitas_estado WHERE id = 1`).get() as Estado | undefined)
    ?? { desde: null, de: null, ate: null, buscado_em: null, erro: null };
}

/** Troca os dias do período inteiro pelos que o site mandou: repetir a leitura nunca soma de novo. */
function guardarDias(db: DB, r: Resposta) {
  const e = estadoVisitas(db);
  // período que não encosta no que já foi lido recomeça a contagem do que é conhecido (senão o buraco viraria zero)
  const encosta = e.de !== null && e.ate !== null && r.de <= somarDias(e.ate, 1) && r.ate >= somarDias(e.de, -1);
  const de = encosta && e.de! < r.de ? e.de! : r.de, ate = encosta && e.ate! > r.ate ? e.ate! : r.ate;
  transacao(db, () => {
    db.prepare(`DELETE FROM visitas_dia WHERE dia BETWEEN ? AND ?`).run(r.de, r.ate);
    const ins = db.prepare(`INSERT OR REPLACE INTO visitas_dia (dia, views, entradas, whatsapp, telefone, contratar, calculadora) VALUES (?, ?, ?, ?, ?, ?, ?)`);
    for (const d of r.por_dia) ins.run(d.dia, ...CAMPOS.map((c) => d[c]));
    db.prepare(`INSERT INTO visitas_estado (id, desde, de, ate, buscado_em, erro) VALUES (1, ?, ?, ?, datetime('now'), NULL)
      ON CONFLICT (id) DO UPDATE SET desde = excluded.desde, de = excluded.de, ate = excluded.ate, buscado_em = excluded.buscado_em, erro = NULL`).run(r.desde, de, ate);
  });
}

/** Guarda o erro sem mexer nos números. O mesmo erro vai para o registro uma vez só, até mudar ou voltar a funcionar. */
function guardarErro(db: DB, sistemaId: number, erro: string) {
  if (estadoVisitas(db).erro === erro) return;
  db.prepare(`INSERT INTO visitas_estado (id, erro) VALUES (1, ?) ON CONFLICT (id) DO UPDATE SET erro = excluded.erro`).run(erro);
  registrarEvento(db, sistemaId, "sync", "visitas", "erro", `Visitas do site: ${erro}`);
}

const mensagem = (e: unknown) => ((e as Error).name === "TimeoutError" ? "O site demorou demais para responder" : (e as Error).message === "fetch failed" ? "O site não respondeu" : (e as Error).message);

/**
 * Totais por dia, junto com a sincronização do Portal. Primeira vez: 400 dias. Depois: os últimos 7
 * (ou desde o último dia lido, se a Central ficou mais tempo sem sincronizar). Nunca lança erro.
 */
export async function sincronizarVisitas(db: DB, f: Fetcher = fetch, hojeISO = hoje()): Promise<{ feito: boolean; erro: string | null }> {
  const s = portal(db);
  if (!s) return { feito: false, erro: null };
  try {
    const { ate, desde } = estadoVisitas(db);
    const limite = somarDias(hojeISO, 1 - DIAS_PRIMEIRA), rotina = somarDias(hojeISO, 1 - DIAS_ROTINA);
    const de = !ate || !desde || ate < limite ? limite : ate < rotina ? ate : rotina;
    guardarDias(db, await buscar(s, de, hojeISO, f));
    return { feito: true, erro: null };
  } catch (e) {
    const erro = mensagem(e);
    guardarErro(db, s.id, erro);
    return { feito: false, erro };
  }
}

/* ------------------------------ números da tela ------------------------------ */

/** Soma do período nos dias conhecidos; null = sem dados (contador não existia ou ainda não foi lido). */
export function totais(db: DB, de: string, ate: string, e = estadoVisitas(db)): Contagem | null {
  const t = trecho(e, de, ate);
  if (!t) return null;
  return { ...(db.prepare(`SELECT ${CAMPOS.map((c) => `COALESCE(SUM(${c}), 0) AS ${c}`).join(", ")} FROM visitas_dia WHERE dia BETWEEN ? AND ?`).get(t.de, t.ate) as Contagem) };
}

function trecho(e: Estado, de: string, ate: string): { de: string; ate: string } | null {
  if (!e.desde || !e.de || !e.ate) return null;
  const ini = [de, e.desde, e.de].sort().at(-1)!, fim = ate < e.ate ? ate : e.ate;
  return ini <= fim ? { de: ini, ate: fim } : null;
}

/** Um item por dia conhecido do período, com zero nos dias sem movimento. */
export function serieDias(db: DB, de: string, ate: string, e = estadoVisitas(db)): Dia[] {
  const t = trecho(e, de, ate);
  if (!t) return [];
  const m = new Map((db.prepare(`SELECT dia, ${CAMPOS.join(", ")} FROM visitas_dia WHERE dia BETWEEN ? AND ?`).all(t.de, t.ate) as Dia[]).map((d) => [d.dia, d]));
  return Array.from({ length: diasEntre(t.de, t.ate) }, (_, i) => somarDias(t.de, i))
    .map((dia) => ({ views: 0, entradas: 0, whatsapp: 0, telefone: 0, contratar: 0, calculadora: 0, ...m.get(dia), dia }));
}

export type ResumoVisitas = { periodo: Periodo; atual: Contagem | null; anterior: Contagem | null; estado: Estado };

/** Período escolhido e o anterior. Só compara se o anterior inteiro for depois de `desde` e o atual estiver lido até o fim. */
export function resumoVisitas(db: DB, p: string | undefined, hojeISO = hoje()): ResumoVisitas {
  const periodo = periodoDe(p, hojeISO), estado = estadoVisitas(db);
  const compara = estado.desde && estado.de && estado.ate && periodo.deAnt > estado.desde && periodo.deAnt >= estado.de && estado.ate >= periodo.ate;
  return { periodo, estado, atual: totais(db, periodo.de, periodo.ate, estado), anterior: compara ? totais(db, periodo.deAnt, periodo.ateAnt, estado) : null };
}

/* ------------------------------ páginas, origens e botões ------------------------------ */

export type Detalhe = { listas: Listas | null; de: string | null; ate: string | null; buscadoEm: string | null; erro: string | null; conectado: boolean };

function copia(db: DB, p: string) {
  const r = db.prepare(`SELECT de, ate, json, buscado_em FROM visitas_periodo WHERE periodo = ?`).get(p) as { de: string; ate: string; json: string; buscado_em: string } | undefined;
  return r ? { listas: JSON.parse(r.json) as Listas, de: r.de, ate: r.ate, buscadoEm: r.buscado_em } : null;
}

/** Listas do período escolhido: usa a cópia se for das mesmas datas e recente; senão pergunta ao site. Falhou: a última cópia, com o erro. */
export async function detalheVisitas(db: DB, p: string | undefined, o: { maxMin?: number; f?: Fetcher; hojeISO?: string } = {}): Promise<Detalhe> {
  const hojeISO = o.hojeISO ?? hoje(), per = periodoDe(p, hojeISO), s = portal(db), c = copia(db, per.p);
  const vazio = { listas: null, de: null, ate: null, buscadoEm: null };
  if (!s) return { ...(c ?? vazio), erro: null, conectado: false };
  const idade = c ? (Date.now() - Date.parse(`${c.buscadoEm.replace(" ", "T")}Z`)) / 60_000 : Infinity;
  if (c && c.de === per.de && c.ate === per.ate && idade < (o.maxMin ?? 30)) return { ...c, erro: null, conectado: true };
  // primeira vez (ou contador que estava vazio): traz o histórico antes, para o gráfico e a comparação
  if (!estadoVisitas(db).desde) {
    const r = await sincronizarVisitas(db, o.f, hojeISO);
    if (r.erro) return { ...(c ?? vazio), erro: r.erro, conectado: true };
  }
  try {
    const r = await buscar(s, per.de, per.ate, o.f ?? fetch);
    guardarDias(db, r);
    db.prepare(`INSERT INTO visitas_periodo (periodo, de, ate, json, buscado_em) VALUES (?, ?, ?, ?, datetime('now'))
      ON CONFLICT (periodo) DO UPDATE SET de = excluded.de, ate = excluded.ate, json = excluded.json, buscado_em = excluded.buscado_em`)
      .run(per.p, per.de, per.ate, JSON.stringify({ paginas: r.paginas, origens: r.origens, botoes: r.botoes }));
    return { ...copia(db, per.p)!, erro: null, conectado: true };
  } catch (e) {
    const erro = mensagem(e);
    guardarErro(db, s.id, erro);
    return { ...(c ?? vazio), erro, conectado: true };
  }
}

const ORIGENS: Record<string, string> = { google: "Google", direto: "Direto (digitou o endereço)", instagram: "Instagram", ig: "Instagram", facebook: "Facebook", whatsapp: "WhatsApp",
  linkedin: "LinkedIn", ia: "ChatGPT e outras IAs", "outras buscas": "Outras buscas", "outros sites": "Outros sites" };
export const nomeOrigem = (o: string) => ORIGENS[o] ?? o;
export const nomePagina = (p: string) => (p === "/" ? "Página inicial" : p);
