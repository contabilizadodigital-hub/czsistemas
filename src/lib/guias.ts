import { createHash } from "node:crypto";
import type { DB } from "./db.ts";
import { transacao } from "./db.ts";
import { lerBoleto } from "./boleto.ts";
import { cnpjValido, cpfValido, normalizarDocumento } from "./formatos.ts";
import { lerPix } from "./pix.ts";

/**
 * Guias de impostos por upload (DAS, DARF, FGTS, DAE, municipal...): a Central lê o texto do PDF e SUGERE
 * cliente, tipo, competência, valor, vencimento, linha digitável e Pix. O que não achar fica em branco: nunca inventa.
 * Nada é confirmado sozinho: a pessoa confere e confirma em lote. Não acessa a internet.
 */

export const TIPOS_GUIA: Record<string, string> = {
  DAS: "DAS (Simples)", "DAS-MEI": "DAS do MEI", DARF: "DARF", FGTS: "FGTS Digital",
  DAE: "DAE (estado)", DAM: "Guia municipal", GPS: "GPS (INSS)", outra: "Outra",
};

/** Siglas das obrigações (catálogo padrão) que cada guia costuma fechar. Mais de uma candidata: a pessoa escolhe. */
const OBRIGACOES_DA_GUIA: Record<string, string[]> = {
  DAS: ["PGDAS-D"], "DAS-MEI": ["DAS-MEI"], FGTS: ["FGTS"], DARF: ["DCTFWeb", "PIS/COFINS", "IRPJ/CSLL"], GPS: ["DCTFWeb"],
};

/** Obrigações que fecham com uma guia (usado no Fechamento: "guias geradas" e "guias enviadas"). */
export const SIGLAS_COM_GUIA = new Set(Object.values(OBRIGACOES_DA_GUIA).flat());

export const LIMITE_PDF = 3 * 1024 * 1024;

/* ------------------------------ texto do PDF ------------------------------ */

/** Texto do PDF (até 4 páginas), uma linha por linha do documento. Usa o pdf.js (Apache-2.0), sem rede. */
export async function textoDoPdf(pdf: Uint8Array): Promise<string> {
  if (Buffer.from(pdf.subarray(0, 5)).toString("latin1") !== "%PDF-") throw new Error("não é um PDF");
  const pdfjs = await import("pdfjs-dist/legacy/build/pdf.mjs");
  const tarefa = pdfjs.getDocument({ data: new Uint8Array(pdf), useSystemFonts: false, disableFontFace: true, verbosity: 0 });
  const doc = await tarefa.promise;
  try {
    const linhas: string[] = [];
    for (let n = 1; n <= Math.min(doc.numPages, 4); n++) {
      const pg = await doc.getPage(n);
      const t = await pg.getTextContent();
      let atual = "";
      for (const it of t.items as { str?: string; hasEOL?: boolean }[]) {
        if (typeof it.str !== "string") continue;
        atual += (atual && it.str && !atual.endsWith(" ") ? " " : "") + it.str;
        if (it.hasEOL) { linhas.push(atual.trim()); atual = ""; }
      }
      if (atual.trim()) linhas.push(atual.trim());
    }
    return linhas.filter(Boolean).join("\n");
  } finally { await tarefa.destroy(); }
}

/* ------------------------------ leitura do texto ------------------------------ */

export type SugestaoGuia = {
  tipo: string | null; documentos: string[]; competencia: string | null; valorCentavos: number | null;
  vencimento: string | null; linha: string | null; pix: string | null; avisos: string[];
};

const MESES = ["janeiro", "fevereiro", "marco", "abril", "maio", "junho", "julho", "agosto", "setembro", "outubro", "novembro", "dezembro"];
const semAcento = (s: string) => s.normalize("NFD").replace(/[\u0300-\u036f]/g, "");

function tipoDoTexto(t: string): string | null {
  const s = semAcento(t).toLowerCase();
  if (/simples nacional|documento de arrecadacao do simples/.test(s)) return /\b(simei|mei)\b|microempreendedor/.test(s) ? "DAS-MEI" : "DAS";
  if (/\bfgts\b/.test(s)) return "FGTS";
  if (/\bdarf\b|receitas federais/.test(s)) return "DARF";
  if (/\bgps\b|guia da previdencia social/.test(s)) return "GPS";
  if (/\bdae\b|arrecadacao estadual|secretaria (de estado )?da fazenda|\bsefaz\b/.test(s)) return "DAE";
  if (/\bdam\b|arrecadacao municipal|prefeitura|\biss(qn)?\b/.test(s)) return "DAM";
  return null;
}

/** Primeira data dd/mm/aaaa logo depois de um rótulo (até 60 caracteres, pode pular linha). */
function dataApos(t: string, rotulo: RegExp): string | null {
  const re = new RegExp(rotulo.source + "[\\s\\S]{0,60}?(\\d{2})/(\\d{2})/(\\d{4})", "i");
  const m = re.exec(semAcento(t));
  if (!m) return null;
  const [d, me, a] = m.slice(-3).map(Number);
  if (me < 1 || me > 12 || d < 1 || d > 31) return null;
  return `${a}-${String(me).padStart(2, "0")}-${String(d).padStart(2, "0")}`;
}

function competenciaDoTexto(t: string): string | null {
  const s = semAcento(t);
  // o valor pode vir logo depois do rótulo ou na linha de baixo (guias em forma de tabela): vale o primeiro que aparecer
  const r = /(periodo de apuracao|competencia|\bPA\b)\s*:?/gi;
  const formato = /(?<![\d/])(\d{2})\/(\d{2})\/(\d{4})|(?<![\d/])(\d{2})\/(\d{4})(?![\d/])|\b([a-z]+)\s*(?:\/|de)\s*(\d{4})/gi;
  for (let m = r.exec(s); m; m = r.exec(s)) {
    const trecho = s.slice(m.index + m[0].length, m.index + m[0].length + 120);
    for (const x of trecho.matchAll(formato)) {
      if (x[1]) return Number(x[2]) >= 1 && Number(x[2]) <= 12 ? `${x[3]}-${x[2]}` : null;
      if (x[4]) { if (Number(x[4]) >= 1 && Number(x[4]) <= 12) return `${x[5]}-${x[4]}`; continue; }
      const k = MESES.indexOf(x[6].toLowerCase());
      if (k >= 0) return `${x[7]}-${String(k + 1).padStart(2, "0")}`;
    }
  }
  return null;
}

function valorDoTexto(t: string): number | null {
  const s = semAcento(t);
  const m = /(valor total do documento|valor total|valor a (?:pagar|recolher)|total a (?:pagar|recolher)|valor do documento)[\s\S]{0,40}?(?:R\$\s*)?(\d{1,3}(?:\.\d{3})*,\d{2})/i.exec(s);
  return m ? Math.round(Number(m[2].replace(/\./g, "").replace(",", ".")) * 100) : null;
}

function documentosDoTexto(t: string): string[] {
  const out = new Set<string>();
  for (const m of t.matchAll(/\b[0-9A-Z]{2}\.[0-9A-Z]{3}\.[0-9A-Z]{3}\/[0-9A-Z]{4}-\d{2}\b/g)) { const d = normalizarDocumento(m[0]); if (cnpjValido(d)) out.add(d); }
  for (const m of t.matchAll(/\b\d{3}\.\d{3}\.\d{3}-\d{2}\b/g)) { const d = normalizarDocumento(m[0]); if (cpfValido(d)) out.add(d); }
  return [...out];
}

/** Junta grupos de números vizinhos até formar uma linha digitável (47/48) ou código de barras (44) que confere. */
function linhaDoTexto(t: string, hojeISO: string) {
  const grupos = t.split(/[^\d.\- ]+/).flatMap((x) => x.split(/[ ]+/)).map((x) => x.replace(/\D/g, "")).filter(Boolean);
  let achado44: ReturnType<typeof lerBoleto> | null = null;
  for (let i = 0; i < grupos.length; i++) {
    let acc = "";
    for (let j = i; j < Math.min(grupos.length, i + 10); j++) {
      acc += grupos[j];
      if (acc.length > 48) break;
      if (acc.length === 47 || acc.length === 48) { const b = lerBoleto(acc, hojeISO); if (b.ok) return b; }
      if (acc.length === 44 && !achado44) { const b = lerBoleto(acc, hojeISO); if (b.ok) achado44 = b; }
    }
  }
  return achado44;
}

function pixDoTexto(t: string): string | null {
  for (const base of [t.replace(/\n/g, ""), t.replace(/\n/g, " ")]) {
    for (const m of base.matchAll(/000201/g)) {
      const resto = base.slice(m.index!, m.index! + 600);
      for (const f of resto.matchAll(/6304[0-9A-Fa-f]{4}/g)) {
        const cand = resto.slice(0, f.index! + 8);
        if (/br\.gov\.bcb\.pix/i.test(cand) && lerPix(cand).ok) return cand;
      }
    }
  }
  return null;
}

/** Lê o texto e sugere os campos. Só preenche o que achou; conflitos viram aviso. */
export function lerGuia(texto: string, hojeISO: string): SugestaoGuia {
  const avisos: string[] = [];
  const boleto = linhaDoTexto(texto, hojeISO);
  const pix = pixDoTexto(texto);
  const valorTexto = valorDoTexto(texto);
  let valor = boleto?.valorCentavos ?? null;
  if (valor && valorTexto && valor !== valorTexto) avisos.push("o valor impresso é diferente do valor do código de barras: confira");
  if (!valor) valor = valorTexto;
  const pixLido = pix ? lerPix(pix) : null;
  if (pixLido?.valorCentavos && valor && pixLido.valorCentavos !== valor) avisos.push("o valor do Pix é diferente do valor da guia: confira");
  if (!valor && pixLido?.valorCentavos) valor = pixLido.valorCentavos;
  let venc = dataApos(texto, /(pagar (?:este documento )?ate|data de vencimento|vencimento|data limite para pagamento|valido para pagamento ate)/);
  if (boleto?.tipo === "bancario" && boleto.vencimento && venc && boleto.vencimento !== venc) avisos.push("a data impressa é diferente da data do código de barras: vale a impressa, confira");
  if (!venc && boleto?.tipo === "bancario") venc = boleto.vencimento;
  if (!boleto && !pix) avisos.push("não achei a linha digitável nem o Pix no texto do PDF");
  return {
    tipo: tipoDoTexto(texto), documentos: documentosDoTexto(texto), competencia: competenciaDoTexto(texto),
    valorCentavos: valor, vencimento: venc, linha: boleto?.linha ?? null, pix, avisos,
  };
}

/* ------------------------------ banco ------------------------------ */

export type Guia = {
  id: number; cliente_id: number | null; cliente: string | null; obrigacao_id: number | null; obrigacao: string | null;
  tipo: string | null; competencia: string | null; valor_centavos: number | null; vencimento: string | null;
  linha_digitavel: string | null; pix: string | null; arquivo_nome: string; avisos: string[];
  status: "conferir" | "confirmada"; criado_em: string; confirmada_em: string | null; telefone: string | null; documento: string | null;
};

const SELECT = `SELECT g.id, g.cliente_id, c.nome AS cliente, c.telefone, c.documento, g.obrigacao_id,
  CASE WHEN o.id IS NOT NULL THEN t.sigla || ' ' || o.competencia END AS obrigacao,
  g.tipo, g.competencia, g.valor_centavos, g.vencimento, g.linha_digitavel, g.pix, g.arquivo_nome, g.avisos, g.status, g.criado_em, g.confirmada_em
  FROM guias g LEFT JOIN clientes c ON c.id = g.cliente_id LEFT JOIN obrigacoes o ON o.id = g.obrigacao_id LEFT JOIN obrigacoes_tipos t ON t.id = o.tipo_id`;
const linha = (r: Record<string, unknown>) => ({ ...r, avisos: r.avisos ? JSON.parse(String(r.avisos)) : [] }) as Guia;

/** Cliente pelo CNPJ/CPF lido (só se um único cliente bater). */
export function clientePorDocumentos(db: DB, docs: string[]): number | null {
  if (!docs.length) return null;
  const todos = db.prepare(`SELECT id, documento FROM clientes WHERE documento IS NOT NULL AND documento <> ''`).all() as { id: number; documento: string }[];
  const ids = new Set(todos.filter((c) => docs.includes(normalizarDocumento(c.documento))).map((c) => c.id));
  return ids.size === 1 ? [...ids][0] : null;
}

/** Competência da obrigação (mensal "2026-11", trimestral "2026-T4", anual "2026") que contém o mês da guia. */
function cabe(compObrig: string, mes: string): boolean {
  if (compObrig === mes) return true;
  const t = /^(\d{4})-T([1-4])$/.exec(compObrig);
  if (t) return mes.slice(0, 4) === t[1] && Math.ceil(Number(mes.slice(5, 7)) / 3) === Number(t[2]);
  return false;
}

/** Obrigações do cliente que esta guia pode fechar. Uma só = sugestão automática. */
export function obrigacoesCandidatas(db: DB, clienteId: number | null, tipo: string | null, competencia: string | null) {
  if (!clienteId || !competencia) return [];
  const siglas = tipo ? OBRIGACOES_DA_GUIA[tipo] ?? [] : [];
  const rows = db.prepare(`SELECT o.id, t.sigla, o.competencia FROM obrigacoes o JOIN obrigacoes_tipos t ON t.id = o.tipo_id WHERE o.cliente_id = ?`)
    .all(clienteId) as { id: number; sigla: string; competencia: string }[];
  return rows.filter((r) => cabe(r.competencia, competencia) && (!siglas.length || siglas.includes(r.sigla)));
}

export type ResultadoEnvioGuia = { nome: string; ok: boolean; motivo?: string; id?: number };

/** Guarda o PDF e o que foi lido, para conferir. O mesmo arquivo duas vezes não duplica. */
export async function receberGuia(db: DB, arq: { nome: string; pdf: Buffer }, quem: string, hojeISO: string, clienteFixo: number | null = null): Promise<ResultadoEnvioGuia> {
  const nome = arq.nome.replace(/[^\w .()\-À-ÿ]/g, "_").slice(0, 120) || "guia.pdf";
  if (arq.pdf.length > LIMITE_PDF) return { nome, ok: false, motivo: "maior que 3 MB" };
  const sha = createHash("sha256").update(arq.pdf).digest("hex");
  const ja = db.prepare(`SELECT id FROM guias WHERE sha256 = ?`).get(sha) as { id: number } | undefined;
  if (ja) return { nome, ok: false, motivo: "este arquivo já foi enviado", id: ja.id };
  let texto: string;
  try { texto = await textoDoPdf(arq.pdf); }
  catch (e) { return { nome, ok: false, motivo: `não consegui ler o PDF (${(e as Error).message})` }; }
  const s = lerGuia(texto, hojeISO);
  if (!texto.trim()) s.avisos.push("o PDF não tem texto (parece imagem escaneada): preencha à mão");
  const cliente = clienteFixo ?? clientePorDocumentos(db, s.documentos);
  if (!clienteFixo && !cliente) s.avisos.push(s.documentos.length ? "o CNPJ/CPF da guia não bate com um cliente só" : "não achei CNPJ/CPF na guia");
  if (clienteFixo && s.documentos.length && clientePorDocumentos(db, s.documentos) !== clienteFixo)
    s.avisos.push("o CNPJ/CPF da guia não é o deste cliente: confira");
  const cand = obrigacoesCandidatas(db, cliente, s.tipo, s.competencia);
  const r = db.prepare(`INSERT INTO guias (cliente_id, obrigacao_id, tipo, competencia, valor_centavos, vencimento, linha_digitavel, pix, arquivo_nome, pdf, sha256, avisos, criado_por)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`).run(cliente, cand.length === 1 ? cand[0].id : null, s.tipo, s.competencia, s.valorCentavos,
    s.vencimento, s.linha, s.pix, nome, arq.pdf, sha, JSON.stringify(s.avisos), quem);
  return { nome, ok: true, id: Number(r.lastInsertRowid) };
}

export const guiasParaConferir = (db: DB) =>
  (db.prepare(`${SELECT} WHERE g.status = 'conferir' ORDER BY g.id`).all() as Record<string, unknown>[]).map(linha);

/** Confirmadas com vencimento no mês (ou sem vencimento), mais novas primeiro. */
export const guiasConfirmadas = (db: DB, mes: string, clienteId?: number) =>
  (db.prepare(`${SELECT} WHERE g.status = 'confirmada' AND (substr(g.vencimento, 1, 7) = ? OR g.vencimento IS NULL)${clienteId ? " AND g.cliente_id = ?" : ""}
    ORDER BY g.vencimento, c.nome`).all(...(clienteId ? [mes, clienteId] : [mes])) as Record<string, unknown>[]).map(linha);

export const pdfDaGuia = (db: DB, id: number) =>
  db.prepare(`SELECT arquivo_nome AS nome, pdf FROM guias WHERE id = ?`).get(id) as { nome: string; pdf: Uint8Array } | undefined;

export type Conferida = {
  id: number; cliente_id: number | null; tipo: string | null; competencia: string | null; valor_centavos: number | null;
  vencimento: string | null; linha_digitavel: string | null; obrigacao_id: number | null;
};

/**
 * Confirma as guias conferidas (em lote). Exige cliente, tipo e vencimento; linha digitável, se preenchida, tem de conferir.
 * A obrigação ligada passa de "pendente" para "em andamento" (guia gerada). Devolve quantas e os problemas por guia.
 */
export function confirmarGuias(db: DB, itens: Conferida[], quem: string, hojeISO: string): { feitas: number; problemas: string[] } {
  const problemas: string[] = [];
  let feitas = 0;
  transacao(db, () => {
    for (const g of itens) {
      const atual = db.prepare(`SELECT arquivo_nome, status FROM guias WHERE id = ?`).get(g.id) as { arquivo_nome: string; status: string } | undefined;
      if (!atual || atual.status !== "conferir") continue;
      const falta = [!g.cliente_id && "cliente", !g.tipo && "tipo", !g.vencimento && "vencimento", !g.valor_centavos && "valor"].filter(Boolean);
      if (falta.length) { problemas.push(`${atual.arquivo_nome}: falta ${falta.join(", ")}`); continue; }
      let linhaOk: string | null = null;
      if (g.linha_digitavel?.trim()) {
        const b = lerBoleto(g.linha_digitavel, hojeISO);
        if (!b.ok) { problemas.push(`${atual.arquivo_nome}: linha digitável não confere (${b.problemas[0]})`); continue; }
        linhaOk = b.linha;
      }
      let obrig = g.obrigacao_id;
      if (obrig) {
        const o = db.prepare(`SELECT cliente_id FROM obrigacoes WHERE id = ?`).get(obrig) as { cliente_id: number } | undefined;
        if (!o || o.cliente_id !== g.cliente_id) obrig = null;
      }
      if (!obrig) { const c = obrigacoesCandidatas(db, g.cliente_id, g.tipo, g.competencia); if (c.length === 1) obrig = c[0].id; }
      db.prepare(`UPDATE guias SET cliente_id = ?, tipo = ?, competencia = ?, valor_centavos = ?, vencimento = ?, linha_digitavel = ?, obrigacao_id = ?,
        status = 'confirmada', confirmada_por = ?, confirmada_em = datetime('now') WHERE id = ?`)
        .run(g.cliente_id, g.tipo, g.competencia, g.valor_centavos, g.vencimento, linhaOk, obrig, quem, g.id);
      if (obrig) db.prepare(`UPDATE obrigacoes SET status = 'andamento' WHERE id = ? AND status = 'pendente'`).run(obrig);
      feitas++;
    }
  });
  return { feitas, problemas };
}

/** Descarta guias (para conferir ou confirmadas). A obrigação não volta sozinha para "pendente". */
export function excluirGuias(db: DB, ids: number[]): number {
  let n = 0;
  for (const id of ids) n += Number(db.prepare(`DELETE FROM guias WHERE id = ?`).run(id).changes);
  return n;
}

/** Mensagem pronta para mandar a guia (a pessoa confere e envia). */
export function mensagemDaGuia(g: Pick<Guia, "cliente" | "tipo" | "competencia" | "valor_centavos" | "vencimento" | "linha_digitavel" | "pix">, brl: (c: number) => string, dataBR: (d: string) => string): string {
  const nome = (g.cliente ?? "").split(" ")[0];
  const comp = g.competencia ? ` de ${g.competencia.slice(5, 7)}/${g.competencia.slice(0, 4)}` : "";
  const partes = [`Olá${nome ? `, ${nome}` : ""}! Segue a guia ${TIPOS_GUIA[g.tipo ?? ""] ?? ""}${comp}`.replace(/\s+/g, " ").trim()
    + `${g.valor_centavos ? `, no valor de ${brl(g.valor_centavos)}` : ""}${g.vencimento ? `, com vencimento em ${dataBR(g.vencimento)}` : ""}.`];
  if (g.linha_digitavel) partes.push(`Linha digitável:\n${g.linha_digitavel}`);
  if (g.pix) partes.push(`Pix copia e cola:\n${g.pix}`);
  partes.push("Qualquer dúvida, é só chamar.");
  return partes.join("\n\n");
}
