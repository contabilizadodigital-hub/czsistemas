import crypto from "node:crypto";
import type { DatabaseSync } from "node:sqlite";
import { CORES_DESTAQUE, lerConfig } from "./config.ts";
import { TIPOS_CERTIDAO } from "./certidoes.ts";
import { fechamentoDoMes } from "./fechamento.ts";
import { TIPOS_GUIA } from "./guias.ts";
import type { CanalLinks, ItemPublico } from "./links-publicos.ts";

type DB = DatabaseSync;

/**
 * Portal do cliente pelo site (solução A2): a Central publica no site, no clique, uma página por cliente
 * ({site}/api/link.php?t=TOKEN) com o que ele precisa fazer, as guias publicadas (Pix, código de barras e PDF),
 * o andamento do mês, os documentos da empresa e o resumo do mês (dados do Cz).
 * O que o cliente envia pela página volta na busca de respostas e entra em Documentos › Arquivos recebidos (C3).
 * Nada é publicado sozinho: só no clique (ficha do cliente, ou Obrigações › Guias).
 */

export const TIPOS_DOC_EMPRESA: Record<string, string> = {
  contrato_social: "Contrato social", cartao_cnpj: "Cartão CNPJ", alvara: "Alvará", outro: "Outro documento",
};
export const LIMITE_DOC_EMPRESA = 5 * 1024 * 1024;

/** Etapas que o cliente vê (simplificadas a partir do Fechamento do C2). */
export const ANDAMENTO = [
  { k: "documentos", nome: "Documentos recebidos" },
  { k: "lancado", nome: "Lançamentos feitos" },
  { k: "apurado", nome: "Impostos calculados" },
  { k: "guias", nome: "Guias disponíveis" },
  { k: "concluido", nome: "Mês concluído" },
] as const;

export function tokenPortal(db: DB, clienteId: number): string {
  const r = db.prepare(`SELECT token FROM portal_clientes WHERE cliente_id = ?`).get(clienteId) as { token: string } | undefined;
  if (r) return r.token;
  const t = crypto.randomBytes(24).toString("base64url");
  db.prepare(`INSERT INTO portal_clientes (cliente_id, token) VALUES (?, ?)`).run(clienteId, t);
  return t;
}

export function portalDoCliente(db: DB, clienteId: number) {
  return db.prepare(`SELECT token, criado_em, publicado_em FROM portal_clientes WHERE cliente_id = ?`).get(clienteId) as
    { token: string; criado_em: string; publicado_em: string | null } | undefined;
}

/** Troca o link (o antigo deixa de abrir na próxima publicação). Devolve o token antigo, para tirar do site. */
export function trocarToken(db: DB, clienteId: number): { antigo: string | null; novo: string } {
  const antigo = portalDoCliente(db, clienteId)?.token ?? null;
  const novo = crypto.randomBytes(24).toString("base64url");
  db.prepare(`INSERT INTO portal_clientes (cliente_id, token) VALUES (?, ?) ON CONFLICT(cliente_id) DO UPDATE SET token = excluded.token, publicado_em = NULL`).run(clienteId, novo);
  return { antigo, novo };
}

export function clienteDoToken(db: DB, token: string): number | null {
  return (db.prepare(`SELECT cliente_id FROM portal_clientes WHERE token = ?`).get(token) as { cliente_id: number } | undefined)?.cliente_id ?? null;
}

/* ------------------------------ guias no Portal ------------------------------ */

export const nomeGuia = (g: { tipo: string | null; competencia: string | null }) =>
  `${TIPOS_GUIA[g.tipo ?? ""] ?? "Guia"}${g.competencia ? ` ${g.competencia.slice(5, 7)}/${g.competencia.slice(0, 4)}` : ""}`;

export type SituacaoGuia = "paga" | "vencida" | "vence_hoje" | "a_pagar";
export function situacaoGuia(vencimento: string | null, pagaEm: string | null, hojeISO: string): SituacaoGuia {
  if (pagaEm) return "paga";
  if (!vencimento) return "a_pagar";
  if (vencimento < hojeISO) return "vencida";
  return vencimento === hojeISO ? "vence_hoje" : "a_pagar";
}

/** Situação no Portal das guias (publicada, paga, aviso), por id. */
export function estadoPortalGuias(db: DB) {
  const m = new Map<number, { publicada_em: string | null; paga_em: string | null; aviso_em: string | null }>();
  for (const r of db.prepare(`SELECT guia_id, publicada_em, paga_em, aviso_em FROM guias_portal`).all() as { guia_id: number; publicada_em: string | null; paga_em: string | null; aviso_em: string | null }[])
    m.set(r.guia_id, r);
  return m;
}

export function marcarGuiaPaga(db: DB, guiaId: number, quem: string | null, desfazer = false) {
  if (desfazer) { db.prepare(`UPDATE guias_portal SET paga_em = NULL, paga_por = NULL WHERE guia_id = ?`).run(guiaId); return; }
  db.prepare(`INSERT INTO guias_portal (guia_id, paga_em, paga_por) VALUES (?, datetime('now'), ?)
    ON CONFLICT(guia_id) DO UPDATE SET paga_em = excluded.paga_em, paga_por = excluded.paga_por`).run(guiaId, quem);
}

/* ------------------------------ documentos da empresa ------------------------------ */

export function guardarDocEmpresa(db: DB, d: { cliente_id: number; tipo: string; nome: string; mime: string; conteudo: Buffer; validade?: string | null }, quem: string | null): number {
  if (!(d.tipo in TIPOS_DOC_EMPRESA)) throw new Error("Escolha o tipo do documento.");
  if (!d.conteudo.length) throw new Error("Arquivo vazio.");
  if (d.conteudo.length > LIMITE_DOC_EMPRESA) throw new Error("Arquivo maior que 5 MB.");
  const pdf = d.conteudo.subarray(0, 5).toString("latin1") === "%PDF-";
  const jpg = d.conteudo[0] === 0xff && d.conteudo[1] === 0xd8;
  const png = d.conteudo.subarray(0, 4).toString("latin1") === "\x89PNG";
  if (!pdf && !jpg && !png) throw new Error("Envie PDF, JPG ou PNG.");
  const mime = pdf ? "application/pdf" : jpg ? "image/jpeg" : "image/png";
  const validade = d.validade && /^\d{4}-\d{2}-\d{2}$/.test(d.validade) ? d.validade : null;
  const nome = (d.nome || "documento").replace(/[^\w .()\-À-ÿ]/g, "_").slice(0, 120);
  return Number(db.prepare(`INSERT INTO empresa_documentos (cliente_id, tipo, nome, mime, conteudo, validade, enviado_por) VALUES (?, ?, ?, ?, ?, ?, ?)`)
    .run(d.cliente_id, d.tipo, nome, mime, d.conteudo, validade, quem).lastInsertRowid);
}

export const docsEmpresa = (db: DB, clienteId: number) =>
  db.prepare(`SELECT id, tipo, nome, mime, validade, enviado_em, length(conteudo) AS tamanho FROM empresa_documentos WHERE cliente_id = ? ORDER BY tipo, enviado_em DESC`)
    .all(clienteId) as { id: number; tipo: string; nome: string; mime: string; validade: string | null; enviado_em: string; tamanho: number }[];

export function removerDocEmpresa(db: DB, id: number) {
  db.prepare(`DELETE FROM empresa_documentos WHERE id = ?`).run(id);
}

export const conteudoDocEmpresa = (db: DB, id: number) =>
  db.prepare(`SELECT cliente_id, nome, mime, conteudo FROM empresa_documentos WHERE id = ?`).get(id) as { cliente_id: number; nome: string; mime: string; conteudo: Uint8Array } | undefined;

/* ------------------------------ o que vai para o site ------------------------------ */

const mesAnterior = (mes: string) => {
  const [a, m] = mes.split("-").map(Number);
  return m === 1 ? `${a - 1}-12` : `${a}-${String(m - 1).padStart(2, "0")}`;
};

export type ArquivoPortal = { chave: string; nome: string; mime: string; conteudo: Buffer };

/** Monta a página do cliente. Só o que é dele; sem dados internos do escritório. */
export function dadosPortal(db: DB, clienteId: number, hojeISO: string): { dados: Record<string, unknown>; arquivos: ArquivoPortal[] } | null {
  const c = db.prepare(`SELECT id, nome, ativo FROM clientes WHERE id = ?`).get(clienteId) as { id: number; nome: string; ativo: number } | undefined;
  if (!c) return null;
  const mes = hojeISO.slice(0, 7), comp = mesAnterior(mes);
  const arquivos: ArquivoPortal[] = [];

  // guias publicadas: as não pagas e as dos últimos 2 meses
  const desde = `${mesAnterior(comp)}-01`;
  const guias = (db.prepare(`SELECT g.id, g.tipo, g.competencia, g.valor_centavos, g.vencimento, g.linha_digitavel, g.pix, g.pdf, gp.paga_em
      FROM guias g JOIN guias_portal gp ON gp.guia_id = g.id
      WHERE g.cliente_id = ? AND g.status = 'confirmada' AND gp.publicada_em IS NOT NULL AND (gp.paga_em IS NULL OR COALESCE(g.vencimento, '') >= ?)
      ORDER BY g.vencimento`).all(clienteId, desde) as { id: number; tipo: string | null; competencia: string | null; valor_centavos: number | null; vencimento: string | null;
      linha_digitavel: string | null; pix: string | null; pdf: Uint8Array; paga_em: string | null }[])
    .map((g) => {
      arquivos.push({ chave: `g${g.id}`, nome: `${nomeGuia(g).replace(/[^\w ]/g, "")}.pdf`, mime: "application/pdf", conteudo: Buffer.from(g.pdf) });
      return { chave: `g${g.id}`, nome: nomeGuia(g), vencimento: g.vencimento, valor_centavos: g.valor_centavos, linha_digitavel: g.linha_digitavel, pix: g.pix,
        situacao: situacaoGuia(g.vencimento, g.paga_em, hojeISO) };
    });

  const faltam = (db.prepare(`SELECT t.nome FROM documentos_itens i JOIN documentos_tipos t ON t.id = i.tipo_id
    WHERE i.cliente_id = ? AND i.mes = ? AND i.status = 'pendente' ORDER BY t.ordem, t.nome`).all(clienteId, mes) as { nome: string }[]).map((r) => r.nome);

  const linha = fechamentoDoMes(db, mes, hojeISO).find((l) => l.cliente_id === clienteId);
  // etapas que não se aplicam ao cliente ("na") não aparecem; sem nenhuma etapa, o Portal não mostra o andamento
  const etapas = linha ? ANDAMENTO.map((a) => ({ nome: a.nome, estado: linha.etapas.find((e) => e.k === a.k)?.estado ?? "falta" })).filter((e) => e.estado !== "na") : [];
  const andamento = etapas.length ? etapas : null;

  const docs = docsEmpresa(db, clienteId).map((d) => {
    arquivos.push({ chave: `d${d.id}`, nome: d.nome, mime: d.mime, conteudo: Buffer.from(conteudoDocEmpresa(db, d.id)!.conteudo) });
    return { chave: `d${d.id}`, nome: TIPOS_DOC_EMPRESA[d.tipo], arquivo: d.nome, validade: d.validade };
  });
  // certidões salvas em Vencimentos: a mais recente de cada tipo
  const certs = db.prepare(`SELECT id, tipo, situacao, validade, arquivo_nome, pdf FROM certidoes c WHERE cliente_id = ? AND status = 'salva'
      AND id = (SELECT id FROM certidoes c2 WHERE c2.cliente_id = c.cliente_id AND c2.status = 'salva' AND COALESCE(c2.tipo, '') = COALESCE(c.tipo, '') ORDER BY COALESCE(c2.validade, '') DESC, c2.id DESC LIMIT 1)
      ORDER BY tipo`).all(clienteId) as { id: number; tipo: string | null; situacao: string | null; validade: string | null; arquivo_nome: string; pdf: Uint8Array }[];
  for (const ce of certs) {
    arquivos.push({ chave: `c${ce.id}`, nome: ce.arquivo_nome, mime: "application/pdf", conteudo: Buffer.from(ce.pdf) });
    docs.push({ chave: `c${ce.id}`, nome: TIPOS_CERTIDAO[ce.tipo ?? ""]?.nome ?? "Certidão", arquivo: ce.arquivo_nome, validade: ce.validade });
  }

  const res = (k: string) => db.prepare(`SELECT faturamento_centavos AS faturamento, impostos_centavos AS impostos, lucro_centavos AS lucro FROM cz_resumos WHERE cliente_id = ? AND competencia = ?`)
    .get(clienteId, k) as { faturamento: number | null; impostos: number | null; lucro: number | null } | undefined;
  const atual = res(comp);
  const resumo = atual ? { competencia: comp, ...atual, anterior: res(mesAnterior(comp)) ?? null } : null;

  const aPagar = guias.filter((g) => g.situacao !== "paga");
  return {
    dados: {
      escritorio: lerConfig(db, "escritorio_nome"), cor: CORES_DESTAQUE[lerConfig(db, "cor_destaque")]?.cor ?? null,
      nome: c.nome, ativo: !!c.ativo, mes, competencia: comp, atualizado: hojeISO,
      a_fazer: { guias: aPagar.map((g) => g.chave), documentos: faltam },
      guias, andamento, documentos: docs, resumo,
    },
    arquivos,
  };
}

export function itemPortal(db: DB, clienteId: number, hojeISO: string): ItemPublico | null {
  const p = dadosPortal(db, clienteId, hojeISO);
  if (!p) return null;
  return { token: tokenPortal(db, clienteId), tipo: "portal", dados: p.dados, arquivos: p.arquivos };
}

/** Publica (ou atualiza) a página de cada cliente, uma chamada por cliente (os PDFs vão juntos). */
export async function publicarPortais(db: DB, canal: CanalLinks | null, clienteIds: number[], hojeISO: string): Promise<{ publicados: number; erros: string[] }> {
  if (!canal) throw new Error("Conecte o site em Integrações para publicar o Portal.");
  const out = { publicados: 0, erros: [] as string[] };
  for (const id of [...new Set(clienteIds)]) {
    const it = itemPortal(db, id, hojeISO);
    if (!it) continue;
    try {
      await canal.publicar([it]);
      db.prepare(`UPDATE portal_clientes SET publicado_em = datetime('now') WHERE cliente_id = ?`).run(id);
      out.publicados++;
    } catch (e) {
      const nome = (db.prepare(`SELECT nome FROM clientes WHERE id = ?`).get(id) as { nome: string } | undefined)?.nome ?? `#${id}`;
      out.erros.push(`${nome}: ${(e as Error).message}`);
    }
  }
  return out;
}

/** Publica guias no Portal (uma ou várias, de um ou mais clientes): marca e republica a página de cada cliente. */
export async function publicarGuias(db: DB, canal: CanalLinks | null, guiaIds: number[], quem: string | null, hojeISO: string) {
  if (!canal) throw new Error("Conecte o site em Integrações para publicar o Portal.");
  const clientes = new Set<number>();
  for (const id of guiaIds) {
    const g = db.prepare(`SELECT cliente_id, status FROM guias WHERE id = ?`).get(id) as { cliente_id: number | null; status: string } | undefined;
    if (!g?.cliente_id || g.status !== "confirmada") continue;
    db.prepare(`INSERT INTO guias_portal (guia_id, publicada_em, publicada_por) VALUES (?, datetime('now'), ?)
      ON CONFLICT(guia_id) DO UPDATE SET publicada_em = excluded.publicada_em, publicada_por = excluded.publicada_por`).run(id, quem);
    clientes.add(g.cliente_id);
  }
  const r = await publicarPortais(db, canal, [...clientes], hojeISO);
  return { guias: guiaIds.length, ...r };
}

/** Tira a página do site (o link deixa de abrir). */
export async function tirarDoAr(db: DB, canal: CanalLinks | null, clienteId: number) {
  const p = portalDoCliente(db, clienteId);
  if (!p) return;
  if (canal) await canal.remover([p.token]);
  db.prepare(`UPDATE portal_clientes SET publicado_em = NULL WHERE cliente_id = ?`).run(clienteId);
}

/* ------------------------------ avisos de vencimento ------------------------------ */

export type GuiaAviso = { id: number; cliente_id: number; cliente: string; telefone: string | null; documento: string | null; tipo: string | null; competencia: string | null;
  valor_centavos: number | null; vencimento: string; linha_digitavel: string | null; pix: string | null; aviso_em: string | null; publicada: boolean };

/** Guias confirmadas, não pagas, que vencem de hoje até N dias. */
export function guiasParaAvisar(db: DB, hojeISO: string, dias = 3): GuiaAviso[] {
  const ate = new Date(Date.parse(`${hojeISO}T00:00:00Z`) + dias * 86_400_000).toISOString().slice(0, 10);
  return (db.prepare(`SELECT g.id, g.cliente_id, c.nome AS cliente, c.telefone, c.documento, g.tipo, g.competencia, g.valor_centavos, g.vencimento, g.linha_digitavel, g.pix,
      gp.aviso_em, gp.publicada_em IS NOT NULL AS publicada
    FROM guias g JOIN clientes c ON c.id = g.cliente_id LEFT JOIN guias_portal gp ON gp.guia_id = g.id
    WHERE g.status = 'confirmada' AND gp.paga_em IS NULL AND g.vencimento BETWEEN ? AND ? AND c.ativo = 1
    ORDER BY g.vencimento, c.nome`).all(hojeISO, ate) as (Omit<GuiaAviso, "publicada"> & { publicada: number })[]).map((g) => ({ ...g, publicada: !!g.publicada }));
}

export function mensagemAviso(g: Pick<GuiaAviso, "cliente" | "tipo" | "competencia" | "valor_centavos" | "vencimento" | "linha_digitavel" | "pix">,
  brl: (c: number) => string, dataBR: (d: string) => string, link: string | null, hojeISO: string): string {
  const quando = g.vencimento === hojeISO ? "vence hoje" : `vence em ${dataBR(g.vencimento)}`;
  return [
    `Olá, ${g.cliente.split(" ")[0]}! Lembrete: a guia ${nomeGuia(g)}${g.valor_centavos ? ` de ${brl(g.valor_centavos)}` : ""} ${quando}.`,
    g.pix ? `Pix copia e cola:\n${g.pix}` : g.linha_digitavel ? `Código de barras:\n${g.linha_digitavel}` : null,
    link ? `A guia também está no seu portal: ${link}` : null,
    "Se já pagou, desconsidere.",
  ].filter(Boolean).join("\n\n");
}

export function registrarAviso(db: DB, guiaId: number) {
  db.prepare(`INSERT INTO guias_portal (guia_id, aviso_em) VALUES (?, datetime('now')) ON CONFLICT(guia_id) DO UPDATE SET aviso_em = excluded.aviso_em`).run(guiaId);
}
