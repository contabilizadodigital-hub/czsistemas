import type { DB } from "./db.ts";
import type { Snapshot } from "./crescimento.ts";
import { competenciaComPrazoEm, prazoDe, type TipoObrigacao } from "./obrigacoes.ts";
import { comPrazoOficial, diaUtil } from "./prazos.ts";
import { dataBR, somarMeses } from "./util.ts";

/**
 * Guia de marketing: o que postar nos próximos dias (Instagram), ideias de artigo para o site e
 * o que as métricas do site dizem. A Central só prepara: legenda, imagem e roteiro. Nada é postado sozinho.
 * Sem IA e sem custo: os textos saem de modelos preenchidos com os prazos reais da tabela de obrigações
 * e com as pautas e números que o painel do site já calcula.
 */

export const SCHEMA_MARKETING = `CREATE TABLE IF NOT EXISTS marketing_postagens (
  chave TEXT PRIMARY KEY, canal TEXT NOT NULL, titulo TEXT NOT NULL, postado_em TEXT NOT NULL DEFAULT (datetime('now')))`;

export type Postagem = {
  chave: string; data: string; canal: "instagram" | "site"; origem: "prazo" | "pauta";
  titulo: string; legenda: string; imagem: { topo: string; titulo: string; rodape: string } | null;
  roteiro?: string[]; /** o prazo cai em dia não útil e a regra não foi conferida */ conferir?: boolean; postadoEm: string | null;
};

const ANTES = 3; // o lembrete sai 3 dias antes do prazo
const menosDias = (iso: string, n: number) => new Date(Date.parse(`${iso}T12:00:00Z`) - n * 86_400_000).toISOString().slice(0, 10);
const diaMes = (iso: string) => `${iso.slice(8, 10)}/${iso.slice(5, 7)}`;

/** Prazos das obrigações que o escritório tem (ou todas as ativas, se ninguém tem nenhuma marcada) entre hoje e +dias. */
export function prazosProximos(db: DB, hojeISO: string, dias = 30): { sigla: string; nome: string; prazo: string; clientes: number }[] {
  const tipos = db.prepare(`SELECT t.*, (SELECT COUNT(*) FROM obrigacoes_cliente oc JOIN clientes c ON c.id = oc.cliente_id
      WHERE oc.tipo_id = t.id AND c.ativo = 1) AS clientes FROM obrigacoes_tipos t WHERE t.ativo = 1 ORDER BY t.ordem`).all() as (TipoObrigacao & { clientes: number })[];
  // o lembrete é público: usa o prazo oficial, mesmo que o cadastro do escritório esteja diferente
  const usados = (tipos.some((t) => t.clientes > 0) ? tipos.filter((t) => t.clientes > 0) : tipos).map(comPrazoOficial);
  const limite = new Date(Date.parse(`${hojeISO}T12:00:00Z`) + dias * 86_400_000).toISOString().slice(0, 10);
  const out: { sigla: string; nome: string; prazo: string; clientes: number }[] = [];
  const mes = hojeISO.slice(0, 7);
  for (const t of usados) {
    for (const m of [mes, somarMeses(mes, 1), somarMeses(mes, 2)]) {
      const comp = competenciaComPrazoEm(t, m);
      if (!comp) continue;
      const prazo = prazoDe(t, comp);
      if (prazo >= hojeISO && prazo <= limite) out.push({ sigla: t.sigla, nome: t.nome, prazo, clientes: t.clientes });
    }
  }
  return out.sort((a, b) => a.prazo.localeCompare(b.prazo) || a.sigla.localeCompare(b.sigla));
}

/** Próximas postagens: lembretes de prazo (Instagram) e o calendário de pautas do site (Instagram + artigo). */
export function proximasPostagens(db: DB, hojeISO: string, escritorio: string, snap: Snapshot | null, dias = 30): Postagem[] {
  db.exec(SCHEMA_MARKETING);
  const feitos = new Map((db.prepare(`SELECT chave, postado_em FROM marketing_postagens`).all() as { chave: string; postado_em: string }[]).map((r) => [r.chave, r.postado_em]));
  const out: Postagem[] = [];
  // um post por data de prazo, juntando as obrigações que vencem no mesmo dia
  const porDia = new Map<string, { sigla: string; nome: string }[]>();
  for (const p of prazosProximos(db, hojeISO, dias)) porDia.set(p.prazo, [...(porDia.get(p.prazo) ?? []), p]);
  for (const [prazo, lista] of porDia) {
    const nomes = lista.map((x) => x.nome);
    const titulo = lista.length === 1 ? `${lista[0].nome} vence em ${diaMes(prazo)}` : `${lista.length} prazos vencem em ${diaMes(prazo)}`;
    const chave = `prazo:${prazo}:${lista.map((x) => x.sigla).join("+")}`;
    out.push({
      chave, data: prazo > hojeISO ? (menosDias(prazo, ANTES) < hojeISO ? hojeISO : menosDias(prazo, ANTES)) : hojeISO, canal: "instagram", origem: "prazo", titulo,
      legenda: [
        `📅 Fique de olho: dia ${dataBR(prazo)} vence${lista.length > 1 ? "m" : ""}:`,
        ...nomes.map((n) => `• ${n}`),
        "",
        "Atrasar gera multa e juros. Se você é nosso cliente, a gente já está cuidando disso. Se ainda não é, chama a gente no WhatsApp que explicamos o que vale para a sua empresa.",
        "",
        `${escritorio} · #contabilidade #prazos #empreendedor`,
      ].join("\n"),
      imagem: { topo: "LEMBRETE", titulo: lista.length === 1 ? lista[0].nome : nomes.slice(0, 3).join(" · "), rodape: `vence em ${dataBR(prazo)}` },
      conferir: !diaUtil(prazo), postadoEm: feitos.get(chave) ?? null,
    });
  }
  // calendário de pautas do painel do site (o que as pessoas estão buscando)
  for (const c of snap?.calendario ?? []) {
    if (c.data < hojeISO) continue;
    const chave = `pauta:${c.data}:${c.titulo}`;
    out.push({
      chave, data: c.data, canal: "instagram", origem: "pauta", titulo: c.titulo,
      legenda: [`${c.titulo}`, "", `Muita gente está procurando por “${c.pauta}”. Salva este post e manda para quem precisa.`, "",
        "Dúvidas? Chama a gente no WhatsApp.", "", `${escritorio} · #contabilidade #empreendedor`].join("\n"),
      imagem: { topo: "VOCÊ SABIA?", titulo: c.titulo, rodape: escritorio },
      postadoEm: feitos.get(chave) ?? null,
    });
  }
  return out.filter((p) => p.data <= menosDias(hojeISO, -dias)).sort((a, b) => a.data.localeCompare(b.data));
}

/** Ideias de artigo para o site, a partir das pautas (buscas em alta) do painel. Roteiro simples para você escrever. */
export function ideiasArtigo(db: DB, snap: Snapshot | null, limite = 6): Postagem[] {
  db.exec(SCHEMA_MARKETING);
  const feitos = new Map((db.prepare(`SELECT chave, postado_em FROM marketing_postagens`).all() as { chave: string; postado_em: string }[]).map((r) => [r.chave, r.postado_em]));
  const termos = [...(snap?.pautas ?? []).map((p) => ({ termo: p.termo, novo: p.novo })), ...(snap?.oportunidades.quase ?? []).map((t) => ({ termo: t.termo, novo: false }))];
  const vistos = new Set<string>();
  const out: Postagem[] = [];
  for (const t of termos) {
    const k = t.termo.toLowerCase();
    if (vistos.has(k)) continue;
    vistos.add(k);
    const chave = `artigo:${k}`;
    out.push({
      chave, data: "", canal: "site", origem: "pauta", titulo: t.termo.charAt(0).toUpperCase() + t.termo.slice(1), legenda: "", imagem: null,
      roteiro: ["O que é e para quem vale", "Prazos e valores (confira na fonte oficial antes de publicar)", "Erros comuns", "Como o escritório ajuda (chamada para o WhatsApp)"],
      postadoEm: feitos.get(chave) ?? null,
    });
    if (out.length >= limite) break;
  }
  return out;
}

export type LeituraMetricas = { periodo: string; bons: string[]; atencao: { nome: string; porque: string; acao: string }[]; melhorPost: Snapshot["posts"][number] | null };

/** O que as métricas dizem, em poucas linhas: o que foi bem, o que pede ação e o post que mais rendeu. */
export function lerMetricas(snap: Snapshot | null): LeituraMetricas | null {
  if (!snap) return null;
  const atencao = snap.diagnostico.flatMap((a) => a.itens).filter((i) => i.status === "ruim" || i.status === "atencao")
    .sort((a, b) => (a.status === "ruim" ? 0 : 1) - (b.status === "ruim" ? 0 : 1)).slice(0, 4)
    .map((i) => ({ nome: i.nome, porque: i.porque, acao: i.acao }));
  const melhorPost = [...snap.posts].sort((a, b) => (b.alcance || b.views) - (a.alcance || a.views))[0] ?? null;
  return { periodo: snap.periodo.nome, bons: snap.insights.filter((i) => i.tipo === "bom").map((i) => i.texto).slice(0, 3), atencao, melhorPost };
}

export function marcarPostado(db: DB, chave: string, canal: string, titulo: string) {
  db.exec(SCHEMA_MARKETING);
  db.prepare(`INSERT OR IGNORE INTO marketing_postagens (chave, canal, titulo) VALUES (?, ?, ?)`).run(chave, canal, titulo);
}
export function desmarcarPostado(db: DB, chave: string) {
  db.exec(SCHEMA_MARKETING);
  db.prepare(`DELETE FROM marketing_postagens WHERE chave = ?`).run(chave);
}

const esc = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");

/** Quebra o título em até 4 linhas de ~18 caracteres para a arte do post. */
function linhas(t: string, max = 18): string[] {
  const out: string[] = []; let l = "";
  for (const p of t.split(/\s+/)) {
    if ((l + " " + p).trim().length > max && l) { out.push(l); l = p; } else l = (l + " " + p).trim();
  }
  if (l) out.push(l);
  return out.length > 4 ? [...out.slice(0, 3), out.slice(3).join(" ").slice(0, max - 1) + "…"] : out;
}

/** Arte quadrada (1080×1080) em SVG, nas cores do escritório. A tela converte para PNG para baixar. */
export function arteSvg(img: { topo: string; titulo: string; rodape: string }, cor: string, escritorio: string): string {
  const ls = linhas(img.titulo);
  const y0 = 540 - (ls.length - 1) * 50;
  return `<svg xmlns="http://www.w3.org/2000/svg" width="1080" height="1080" viewBox="0 0 1080 1080">`
    + `<rect width="1080" height="1080" fill="#0b0f19"/><rect x="0" y="0" width="1080" height="14" fill="${esc(cor)}"/>`
    + `<text x="90" y="200" fill="${esc(cor)}" font-family="Arial, Helvetica, sans-serif" font-size="40" font-weight="700" letter-spacing="6">${esc(img.topo)}</text>`
    + ls.map((l, i) => `<text x="90" y="${y0 + i * 100}" fill="#ffffff" font-family="Arial, Helvetica, sans-serif" font-size="82" font-weight="800">${esc(l)}</text>`).join("")
    + `<text x="90" y="${y0 + ls.length * 100 + 30}" fill="#cbd5e1" font-family="Arial, Helvetica, sans-serif" font-size="46">${esc(img.rodape)}</text>`
    + `<text x="90" y="990" fill="#94a3b8" font-family="Arial, Helvetica, sans-serif" font-size="34">${esc(escritorio)}</text></svg>`;
}
