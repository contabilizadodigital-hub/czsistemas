import { createHash } from "node:crypto";
import type { DB } from "./db.ts";
import { transacao } from "./db.ts";
import { marcarItem } from "./documentos.ts";
import { normalizarDocumento } from "./formatos.ts";
import { clientePorDocumentos, receberGuia } from "./guias.ts";
import type { Fetcher } from "./integracoes.ts";
import { sistemaZapflow } from "./fechados.ts";

/**
 * C3: arquivos que os clientes mandam pelo WhatsApp (ZapFlow) e pelo Portal. A Central SUGERE cliente, tipo e o item do checklist
 * do mês; a pessoa confere e confirma em lote (Documentos › Arquivos recebidos). Guia confirmada segue o fluxo das Guias (para conferir).
 * Extratos confirmados ficam disponíveis para o Cz (conciliação), que busca pela API (/api/v1/cz). Nada é enviado ao cliente.
 */

export const TIPOS_ARQUIVO: Record<string, string> = { nota: "Nota fiscal", extrato: "Extrato", folha: "Folha", guia: "Guia", outro: "Outro" };
export const LIMITE_ARQUIVO = 5 * 1024 * 1024;
const MIMES = /^(application\/pdf|application\/xml|text\/xml|text\/plain|text\/csv|application\/vnd\.ms-excel|application\/vnd\.openxmlformats-officedocument\.spreadsheetml\.sheet|application\/x-ofx|application\/ofx|application\/octet-stream|image\/(jpeg|png))$/i;

const semAcento = (s: string) => s.normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase();

/** Tipo pelo nome, legenda e começo do conteúdo. Sem certeza: "outro" (a pessoa escolhe). */
export function sugerirTipo(nome: string, mime: string, legenda: string | null, conteudo: Buffer): string {
  const t = semAcento(`${nome} ${legenda ?? ""}`);
  const inicio = conteudo.subarray(0, 2000).toString("latin1");
  if (/<nfeProc|<NFe[ >]|<CompNfse|<NFSe[ >]|<nfseProc|<procNFe/i.test(inicio)) return "nota";
  if (/OFXHEADER|<OFX>/i.test(inicio) || /\.ofx$/.test(t) || /\bextrato/.test(t)) return "extrato";
  if (/folha|holerite|contracheque|pro.?labore|recibo de pagamento de salario/.test(t)) return "folha";
  if (/\b(das|darf|dae|dam|gps|fgts|guia|boleto)\b/.test(t)) return "guia";
  if (/\b(nota|nf|nfe|nfs-?e|danfe|danfse|cupom)\b/.test(t) || /\.xml$/.test(t)) return "nota";
  return "outro";
}

/** Cliente pelo CPF/CNPJ (preferido) ou pelos 8 últimos dígitos do telefone (só se um único cliente bater). */
export function sugerirCliente(db: DB, documento: string | null, telefone: string | null): number | null {
  const d = normalizarDocumento(documento);
  if (d) { const id = clientePorDocumentos(db, [d]); if (id) return id; }
  const t = String(telefone ?? "").replace(/\D/g, "").slice(-8);
  if (t.length !== 8) return null;
  const ids = (db.prepare(`SELECT id, telefone FROM clientes WHERE ativo = 1 AND telefone IS NOT NULL`).all() as { id: number; telefone: string }[])
    .filter((c) => c.telefone.replace(/\D/g, "").slice(-8) === t).map((c) => c.id);
  return ids.length === 1 ? ids[0] : null;
}

const PALAVRAS: Record<string, RegExp> = { nota: /nota|nf|fiscal|xml/i, extrato: /extrato|banc|ofx/i, folha: /folha|holerite|pro.?labore|funcion/i, guia: /guia|das|darf/i, outro: /^$/ };

/** Item pendente do checklist do mês que o arquivo provavelmente atende (um só que combine com o tipo). */
export function sugerirItem(db: DB, clienteId: number | null, tipo: string | null, mes: string): number | null {
  if (!clienteId || !tipo || tipo === "outro") return null;
  const itens = itensPendentes(db, clienteId, mes).filter((i) => PALAVRAS[tipo]?.test(i.nome));
  return itens.length === 1 ? itens[0].id : null;
}

export function itensPendentes(db: DB, clienteId: number, mes: string) {
  return db.prepare(`SELECT i.id, t.nome FROM documentos_itens i JOIN documentos_tipos t ON t.id = i.tipo_id
    WHERE i.cliente_id = ? AND i.mes = ? AND i.status = 'pendente' ORDER BY t.ordem`).all(clienteId, mes) as { id: number; nome: string }[];
}

export type NovoArquivo = {
  origem: "zapflow" | "portal"; externo_id?: string | null; nome: string; mime: string; conteudo: Buffer;
  telefone?: string | null; documento?: string | null; legenda?: string | null; recebido_em?: string | null;
};

/** Guarda na fila "para conferir" com as sugestões. O mesmo arquivo duas vezes não duplica (devolve o id que já existe). */
export function receberArquivo(db: DB, a: NovoArquivo, mes: string): { ok: boolean; id?: number; motivo?: string; repetido?: boolean } {
  if (!a.conteudo.length) return { ok: false, motivo: "arquivo vazio" };
  if (a.conteudo.length > LIMITE_ARQUIVO) return { ok: false, motivo: "maior que 5 MB" };
  const mime = String(a.mime || "application/octet-stream").split(";")[0].trim();
  if (!MIMES.test(mime)) return { ok: false, motivo: `tipo não aceito (${mime})` };
  const sha = createHash("sha256").update(a.conteudo).digest("hex");
  const ja = db.prepare(`SELECT id FROM arquivos_recebidos WHERE sha256 = ?`).get(sha) as { id: number } | undefined;
  if (ja) return { ok: true, id: ja.id, repetido: true };
  const nome = (a.nome || "arquivo").replace(/[^\w .()\-À-ÿ]/g, "_").slice(0, 120) || "arquivo";
  const cliente = sugerirCliente(db, a.documento ?? null, a.telefone ?? null);
  const tipo = sugerirTipo(nome, mime, a.legenda ?? null, a.conteudo);
  const item = sugerirItem(db, cliente, tipo, mes);
  const quando = a.recebido_em && !Number.isNaN(Date.parse(a.recebido_em)) ? new Date(a.recebido_em).toISOString() : new Date().toISOString();
  const r = db.prepare(`INSERT INTO arquivos_recebidos (origem, externo_id, cliente_id, tipo, item_id, nome, mime, conteudo, sha256, telefone, documento, legenda, recebido_em)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`).run(a.origem, a.externo_id ?? null, cliente, tipo, item, nome, mime, a.conteudo, sha,
    String(a.telefone ?? "").replace(/\D/g, "") || null, normalizarDocumento(a.documento) || null, a.legenda?.slice(0, 500) ?? null, quando);
  return { ok: true, id: Number(r.lastInsertRowid) };
}

export type ArquivoRecebido = {
  id: number; origem: string; cliente_id: number | null; cliente: string | null; tipo: string | null; item_id: number | null; nome: string; mime: string;
  tamanho: number; telefone: string | null; legenda: string | null; recebido_em: string; status: string; guia_id: number | null; confirmado_em: string | null;
};
const SELECT = `SELECT a.id, a.origem, a.cliente_id, c.nome AS cliente, a.tipo, a.item_id, a.nome, a.mime, length(a.conteudo) AS tamanho, a.telefone, a.legenda,
  a.recebido_em, a.status, a.guia_id, a.confirmado_em FROM arquivos_recebidos a LEFT JOIN clientes c ON c.id = a.cliente_id`;

export const arquivosParaConferir = (db: DB) => db.prepare(`${SELECT} WHERE a.status = 'conferir' ORDER BY a.recebido_em`).all() as ArquivoRecebido[];
export const arquivosConfirmados = (db: DB, limite = 30) => db.prepare(`${SELECT} WHERE a.status = 'confirmado' ORDER BY a.confirmado_em DESC LIMIT ?`).all(limite) as ArquivoRecebido[];
export const conteudoDoArquivo = (db: DB, id: number) =>
  db.prepare(`SELECT nome, mime, conteudo FROM arquivos_recebidos WHERE id = ?`).get(id) as { nome: string; mime: string; conteudo: Uint8Array } | undefined;

export type ArquivoConferido = { id: number; cliente_id: number | null; tipo: string | null; item_id: number | null };

/**
 * Confirma em lote. Exige cliente e tipo. Item do checklist (se escolhido) fica "recebido". Guia em PDF vai para Guias › Conferir.
 */
export async function confirmarArquivos(db: DB, itens: ArquivoConferido[], quem: string, hojeISO: string): Promise<{ feitos: number; guias: number; problemas: string[] }> {
  const problemas: string[] = [];
  let feitos = 0, guias = 0;
  for (const a of itens) {
    const atual = db.prepare(`SELECT nome, mime, conteudo, status FROM arquivos_recebidos WHERE id = ?`).get(a.id) as { nome: string; mime: string; conteudo: Uint8Array; status: string } | undefined;
    if (!atual || atual.status !== "conferir") continue;
    const tipo = a.tipo && a.tipo in TIPOS_ARQUIVO ? a.tipo : null;
    const falta = [!a.cliente_id && "cliente", !tipo && "tipo"].filter(Boolean);
    if (falta.length) { problemas.push(`${atual.nome}: falta ${falta.join(", ")}`); continue; }
    let item = a.item_id;
    if (item) {
      const i = db.prepare(`SELECT cliente_id FROM documentos_itens WHERE id = ?`).get(item) as { cliente_id: number } | undefined;
      if (!i || i.cliente_id !== a.cliente_id) item = null;
    }
    let guiaId: number | null = null;
    if (tipo === "guia") {
      if (!/pdf/i.test(atual.mime)) { problemas.push(`${atual.nome}: a guia precisa ser PDF`); continue; }
      const r = await receberGuia(db, { nome: atual.nome, pdf: Buffer.from(atual.conteudo) }, quem, hojeISO, a.cliente_id);
      if (!r.ok && !r.id) { problemas.push(`${atual.nome}: ${r.motivo}`); continue; }
      guiaId = r.id ?? null; guias++;
    }
    transacao(db, () => {
      db.prepare(`UPDATE arquivos_recebidos SET cliente_id = ?, tipo = ?, item_id = ?, guia_id = ?, status = 'confirmado', confirmado_por = ?, confirmado_em = datetime('now') WHERE id = ?`)
        .run(a.cliente_id, tipo, item, guiaId, quem, a.id);
      if (item) marcarItem(db, item, "recebido", `${quem} (arquivo recebido)`);
    });
    feitos++;
  }
  return { feitos, guias, problemas };
}

export function descartarArquivos(db: DB, ids: number[]): number {
  let n = 0;
  for (const id of ids) n += Number(db.prepare(`DELETE FROM arquivos_recebidos WHERE id = ? AND status = 'conferir'`).run(id).changes);
  return n;
}

/* ------------------------------ ZapFlow (busca no clique) ------------------------------ */

type ItemZap = { id: string; telefone?: string; nome?: string; mime?: string; base64?: string; legenda?: string; recebido_em?: string; documento?: string | null };

/** Busca no ZapFlow os arquivos que chegaram pelo WhatsApp, guarda na fila e avisa o ZapFlow (que apaga o conteúdo de lá). */
export async function buscarArquivosZapflow(db: DB, mes: string, f: Fetcher = fetch): Promise<{ novos: number; repetidos: number; erros: string[] }> {
  const sis = sistemaZapflow(db);
  if (!sis) throw new Error("ZapFlow não conectado: configure a URL e o token em Integrações.");
  const url = (recurso: string) => sis.api_url!.includes("{recurso}") ? sis.api_url!.replace("{recurso}", recurso) : `${sis.api_url!.replace(/\/+$/, "")}/central/${recurso}`;
  const headers = { Authorization: `Bearer ${sis.api_token ?? ""}`, Accept: "application/json" };
  const res = await f(url("arquivos"), { headers, signal: AbortSignal.timeout(60_000) });
  if (res.status === 404) throw new Error("Esta versão do ZapFlow ainda não guarda arquivos recebidos. Atualize o ZapFlow.");
  if (!res.ok) throw new Error(`O ZapFlow respondeu ${res.status}.`);
  const j = (await res.json()) as { data?: ItemZap[] };
  const lista = Array.isArray(j.data) ? j.data : [];
  let novos = 0, repetidos = 0;
  const erros: string[] = [];
  const guardados: string[] = [];
  for (const it of lista) {
    const r = receberArquivo(db, { origem: "zapflow", externo_id: it.id, nome: String(it.nome ?? "arquivo"), mime: String(it.mime ?? ""), conteudo: Buffer.from(String(it.base64 ?? ""), "base64"),
      telefone: it.telefone ?? null, documento: it.documento ?? null, legenda: it.legenda ?? null, recebido_em: it.recebido_em ?? null }, mes);
    if (r.ok) { guardados.push(it.id); if (r.repetido) repetidos++; else novos++; }
    else erros.push(`${it.nome ?? it.id}: ${r.motivo}`);
  }
  if (guardados.length) {
    await f(url("arquivos/recebidos"), { method: "POST", headers: { ...headers, "Content-Type": "application/json" }, body: JSON.stringify({ ids: guardados }), signal: AbortSignal.timeout(20_000) })
      .catch(() => null); // se falhar, vêm de novo na próxima busca e não duplicam (mesmo conteúdo)
  }
  return { novos, repetidos, erros };
}

/* ------------------------------ Cz (conciliação) ------------------------------ */

/** Extratos confirmados que o Cz ainda não confirmou ter recebido. */
export const extratosParaCz = (db: DB) =>
  (db.prepare(`SELECT a.id, c.documento AS cliente_documento, c.nome AS cliente, a.nome, a.mime, a.conteudo, a.recebido_em, i.mes
    FROM arquivos_recebidos a JOIN clientes c ON c.id = a.cliente_id LEFT JOIN documentos_itens i ON i.id = a.item_id
    WHERE a.status = 'confirmado' AND a.tipo = 'extrato' AND a.enviado_cz_em IS NULL ORDER BY a.id LIMIT 50`).all() as
    { id: number; cliente_documento: string | null; cliente: string; nome: string; mime: string; conteudo: Uint8Array; recebido_em: string; mes: string | null }[])
    .map(({ conteudo, ...r }) => ({ ...r, base64: Buffer.from(conteudo).toString("base64") }));

export function marcarExtratosNoCz(db: DB, ids: number[]): number {
  let n = 0;
  for (const id of ids.slice(0, 200)) n += Number(db.prepare(`UPDATE arquivos_recebidos SET enviado_cz_em = datetime('now') WHERE id = ? AND tipo = 'extrato' AND status = 'confirmado' AND enviado_cz_em IS NULL`).run(id).changes);
  return n;
}
