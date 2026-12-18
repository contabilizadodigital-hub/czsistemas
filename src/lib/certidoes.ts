import { createHash } from "node:crypto";
import type { DB } from "./db.ts";
import { transacao } from "./db.ts";
import { clientePorDocumentos, LIMITE_PDF, textoDoPdf } from "./guias.ts";
import { cnpjValido, cpfValido, normalizarDocumento } from "./formatos.ts";
import { incluirVencimento, renovarVencimento } from "./vencimentos.ts";

/**
 * Certidões e situação fiscal por upload (CND federal, CRF do FGTS, CNDT, estadual, municipal, relatório de situação fiscal).
 * A Central lê o texto do PDF e SUGERE cliente, qual certidão, emissão e validade. O que não achar fica em branco: nunca inventa.
 * Nada vai para Vencimentos sozinho: a pessoa confere e clica em "Salvar em Vencimentos". Não acessa a internet.
 */

export const TIPOS_CERTIDAO: Record<string, { nome: string; orgao: string }> = {
  federal: { nome: "CND Federal", orgao: "Receita Federal / PGFN" },
  fgts: { nome: "CRF do FGTS", orgao: "Caixa" },
  trabalhista: { nome: "CNDT Trabalhista", orgao: "TST" },
  estadual: { nome: "CND Estadual", orgao: "SEFAZ" },
  municipal: { nome: "CND Municipal", orgao: "Prefeitura" },
  situacao: { nome: "Situação fiscal (reconsultar)", orgao: "Receita Federal / PGFN" },
  outra: { nome: "Certidão", orgao: "" },
};

export type SugestaoCertidao = {
  tipo: string | null; situacao: "negativa" | "positiva_efeito_negativa" | "positiva" | null;
  documentos: string[]; emitida_em: string | null; validade: string | null; avisos: string[];
};

const semAcento = (s: string) => s.normalize("NFD").replace(/[\u0300-\u036f]/g, "");
const iso = (d: string, m: string, a: string) => {
  const dd = Number(d), mm = Number(m);
  if (mm < 1 || mm > 12 || dd < 1 || dd > 31) return null;
  const x = `${a}-${m}-${d}`;
  return Number.isNaN(Date.parse(x)) ? null : x;
};
const DATA = /(\d{2})\/(\d{2})\/(\d{4})/;

function tipoDoTexto(s: string): string | null {
  if (/relatorio de situacao fiscal|informacoes de apoio para emissao de certidao/.test(s)) return "situacao";
  if (/certificado de regularidade do fgts|\bcrf\b/.test(s)) return "fgts";
  if (/debitos trabalhistas|\bcndt\b|banco nacional de devedores trabalhistas/.test(s)) return "trabalhista";
  if (/tributos federais|divida ativa da uniao|receita federal do brasil/.test(s) && /certidao/.test(s)) return "federal";
  // a prefeitura costuma escrever o estado no cabeçalho: municipal primeiro
  if (/(prefeitura|tributos municipais|secretaria municipal|fazenda municipal)/.test(s) && /certidao/.test(s)) return "municipal";
  if (/(secretaria (de estado )?da fazenda|\bsefaz\b|governo do estado|receita estadual)/.test(s) && /certidao/.test(s)) return "estadual";
  if (/certidao/.test(s)) return "outra";
  return null;
}

function situacaoDoTexto(s: string): SugestaoCertidao["situacao"] {
  if (/certidao positiva com efeitos? de negativa/.test(s)) return "positiva_efeito_negativa";
  if (/certidao positiva/.test(s)) return "positiva";
  if (/certidao negativa|certificado de regularidade/.test(s)) return "negativa";
  return null;
}

/** Primeira data logo depois de um rótulo (até `alcance` caracteres, pode pular linha). */
function dataApos(s: string, rotulo: RegExp, alcance = 60): string | null {
  const m = new RegExp(rotulo.source + `[\\s\\S]{0,${alcance}}?` + DATA.source, "i").exec(s);
  return m ? iso(m[m.length - 3], m[m.length - 2], m[m.length - 1]) : null;
}

function emissaoDoTexto(s: string): string | null {
  return dataApos(s, /emitida (?:as [\d:]+ )?(?:do dia|em)/, 20)
    ?? dataApos(s, /(data e hora da emissao|data da emissao|data de emissao|informacao obtida em|emissao|expedicao|emitida)\s*:?/, 30);
}

function validadeDoTexto(s: string, emitida: string | null, avisos: string[]): string | null {
  // CRF: "Validade: 01/12/2026 a 30/12/2026" -> vale a data final
  const per = /validade\s*:?\s*(\d{2})\/(\d{2})\/(\d{4})\s*(?:a|ate|-)\s*(\d{2})\/(\d{2})\/(\d{4})/.exec(s);
  if (per) return iso(per[4], per[5], per[6]);
  const direta = dataApos(s, /(valida ate|validade ate|validade\s*:|data de validade|valido ate|prazo de validade)/, 30);
  if (direta) return direta;
  const dias = /valida por (\d{1,3}) \(?[a-z ]*\)? ?dias/.exec(s) ?? /validade de (\d{1,3}) \(?[a-z ]*\)? ?dias/.exec(s);
  if (dias && emitida) {
    const d = new Date(`${emitida}T00:00:00Z`);
    d.setUTCDate(d.getUTCDate() + Number(dias[1]));
    avisos.push(`validade calculada: ${dias[1]} dias a partir da emissão (confira no PDF)`);
    return d.toISOString().slice(0, 10);
  }
  return null;
}

function documentosDoTexto(t: string): string[] {
  const out = new Set<string>();
  for (const m of t.matchAll(/\b[0-9A-Z]{2}\.[0-9A-Z]{3}\.[0-9A-Z]{3}\/[0-9A-Z]{4}-\d{2}\b/g)) { const d = normalizarDocumento(m[0]); if (cnpjValido(d)) out.add(d); }
  // CND federal pode trazer só a raiz do CNPJ ("CNPJ: 11.444.777"): fica para a pessoa escolher o cliente
  for (const m of t.matchAll(/\b\d{3}\.\d{3}\.\d{3}-\d{2}\b/g)) { const d = normalizarDocumento(m[0]); if (cpfValido(d)) out.add(d); }
  return [...out];
}

/** Lê o texto e sugere os campos. Só preenche o que achou; o resto vira aviso. */
export function lerCertidao(texto: string, hojeISO: string): SugestaoCertidao {
  const s = semAcento(texto).toLowerCase().replace(/[ \t]+/g, " ");
  const avisos: string[] = [];
  const tipo = tipoDoTexto(s);
  const situacao = tipo === "situacao" ? null : situacaoDoTexto(s);
  const emitida = emissaoDoTexto(s);
  let validade = tipo === "situacao" ? null : validadeDoTexto(s, emitida, avisos);
  if (validade && emitida && validade < emitida) { avisos.push("a validade lida é anterior à emissão: confira"); validade = null; }
  if (tipo === "situacao") {
    avisos.push("o relatório de situação fiscal não tem validade: escolha a data para consultar de novo");
    if (/pendencia\s*-|debito \(sief|em cobranca|inscricao em divida ativa/.test(s) && !/nao foram detectadas pendencias/.test(s))
      avisos.push("o relatório parece apontar pendências: confira antes de pedir a certidão");
  } else if (!validade && !avisos.length) avisos.push("não achei a validade no texto do PDF");
  if (situacao === "positiva") avisos.push("é uma certidão POSITIVA (há débitos): confira");
  if (!tipo) avisos.push("não reconheci a certidão");
  if (validade && validade < hojeISO) avisos.push("esta certidão já está vencida");
  return { tipo, situacao, documentos: documentosDoTexto(texto), emitida_em: emitida, validade, avisos };
}

/** Descrição que vai para Vencimentos (sem o "(reconsultar)" do relatório só quando for certidão). */
export function descricaoCertidao(tipo: string | null, situacao: SugestaoCertidao["situacao"]): string {
  const base = TIPOS_CERTIDAO[tipo ?? "outra"]?.nome ?? "Certidão";
  return situacao === "positiva_efeito_negativa" ? `${base} (positiva com efeitos de negativa)` : situacao === "positiva" ? `${base} (positiva)` : base;
}

/* ------------------------------ banco ------------------------------ */

export type Certidao = {
  id: number; cliente_id: number | null; cliente: string | null; tipo: string | null; situacao: SugestaoCertidao["situacao"];
  emitida_em: string | null; validade: string | null; arquivo_nome: string; avisos: string[]; status: "conferir" | "salva";
  vencimento_id: number | null; criado_em: string;
};

const SELECT = `SELECT x.id, x.cliente_id, c.nome AS cliente, x.tipo, x.situacao, x.emitida_em, x.validade, x.arquivo_nome, x.avisos, x.status,
  x.vencimento_id, x.criado_em FROM certidoes x LEFT JOIN clientes c ON c.id = x.cliente_id`;
const linha = (r: Record<string, unknown>) => ({ ...r, avisos: r.avisos ? JSON.parse(String(r.avisos)) : [] }) as Certidao;

export type ResultadoEnvioCertidao = { nome: string; ok: boolean; motivo?: string; id?: number };

/** Guarda o PDF e o que foi lido, para conferir. O mesmo arquivo duas vezes não duplica. */
export async function receberCertidao(db: DB, arq: { nome: string; pdf: Buffer }, quem: string, hojeISO: string): Promise<ResultadoEnvioCertidao> {
  const nome = arq.nome.replace(/[^\w .()\-À-ÿ]/g, "_").slice(0, 120) || "certidao.pdf";
  if (arq.pdf.length > LIMITE_PDF) return { nome, ok: false, motivo: "maior que 3 MB" };
  const sha = createHash("sha256").update(arq.pdf).digest("hex");
  const ja = db.prepare(`SELECT id FROM certidoes WHERE sha256 = ?`).get(sha) as { id: number } | undefined;
  if (ja) return { nome, ok: false, motivo: "este arquivo já foi enviado", id: ja.id };
  let texto: string;
  try { texto = await textoDoPdf(arq.pdf); }
  catch (e) { return { nome, ok: false, motivo: `não consegui ler o PDF (${(e as Error).message})` }; }
  const s = lerCertidao(texto, hojeISO);
  if (!texto.trim()) s.avisos.push("o PDF não tem texto (parece imagem escaneada): preencha à mão");
  const cliente = clientePorDocumentos(db, s.documentos);
  if (!cliente) s.avisos.push(s.documentos.length ? "o CNPJ/CPF da certidão não bate com um cliente só" : "não achei o CNPJ/CPF completo: escolha o cliente");
  const r = db.prepare(`INSERT INTO certidoes (cliente_id, tipo, situacao, emitida_em, validade, arquivo_nome, pdf, sha256, avisos, criado_por)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`).run(cliente, s.tipo, s.situacao, s.emitida_em, s.validade, nome, arq.pdf, sha, JSON.stringify(s.avisos), quem);
  return { nome, ok: true, id: Number(r.lastInsertRowid) };
}

export const certidoesParaConferir = (db: DB) =>
  (db.prepare(`${SELECT} WHERE x.status = 'conferir' ORDER BY x.id`).all() as Record<string, unknown>[]).map(linha);

/** PDF mais recente salvo para cada vencimento (para o link "Abrir PDF" na lista). */
export function pdfsDosVencimentos(db: DB): Map<number, number> {
  const rows = db.prepare(`SELECT vencimento_id AS v, MAX(id) AS id FROM certidoes WHERE status = 'salva' AND vencimento_id IS NOT NULL GROUP BY vencimento_id`).all() as { v: number; id: number }[];
  return new Map(rows.map((r) => [r.v, r.id]));
}

export const pdfDaCertidao = (db: DB, id: number) =>
  db.prepare(`SELECT arquivo_nome AS nome, pdf FROM certidoes WHERE id = ?`).get(id) as { nome: string; pdf: Uint8Array } | undefined;

export type CertidaoConferida = { id: number; cliente_id: number | null; tipo: string | null; validade: string | null };

/**
 * Salva em Vencimentos as certidões conferidas (em lote). Exige cliente, tipo e data.
 * Se o cliente já tem um vencimento ativo com a mesma descrição, registra como renovação (nova data); senão inclui.
 */
export function salvarCertidoes(db: DB, itens: CertidaoConferida[], quem: string): { feitas: number; renovadas: number; problemas: string[] } {
  const problemas: string[] = [];
  let feitas = 0, renovadas = 0;
  transacao(db, () => {
    for (const c of itens) {
      const atual = db.prepare(`SELECT arquivo_nome, status, situacao FROM certidoes WHERE id = ?`).get(c.id) as
        { arquivo_nome: string; status: string; situacao: SugestaoCertidao["situacao"] } | undefined;
      if (!atual || atual.status !== "conferir") continue;
      const tipo = c.tipo && c.tipo in TIPOS_CERTIDAO ? c.tipo : null;
      const okData = !!c.validade && /^\d{4}-\d{2}-\d{2}$/.test(c.validade) && !Number.isNaN(Date.parse(c.validade));
      const falta = [!c.cliente_id && "cliente", !tipo && "certidão", !okData && (tipo === "situacao" ? "data para consultar de novo" : "validade")].filter(Boolean);
      if (falta.length) { problemas.push(`${atual.arquivo_nome}: falta ${falta.join(", ")}`); continue; }
      const descricao = descricaoCertidao(tipo, tipo === "situacao" ? null : atual.situacao);
      const raiz = TIPOS_CERTIDAO[tipo!].nome;
      const existe = db.prepare(`SELECT id FROM vencimentos WHERE ativo = 1 AND tipo = 'certidao' AND cliente_id = ? AND (descricao = ? OR descricao LIKE ? || ' (%')
        ORDER BY id DESC LIMIT 1`).get(c.cliente_id, raiz, raiz) as { id: number } | undefined;
      let vid: number;
      if (existe) {
        renovarVencimento(db, existe.id, c.validade!, quem);
        db.prepare(`UPDATE vencimentos SET descricao = ? WHERE id = ?`).run(descricao, existe.id);
        vid = existe.id; renovadas++;
      } else {
        vid = incluirVencimento(db, { cliente_id: c.cliente_id, tipo: "certidao", descricao, orgao: TIPOS_CERTIDAO[tipo!].orgao || null, vence_em: c.validade! }, quem);
      }
      db.prepare(`UPDATE certidoes SET cliente_id = ?, tipo = ?, validade = ?, status = 'salva', vencimento_id = ?, salva_por = ?, salva_em = datetime('now') WHERE id = ?`)
        .run(c.cliente_id, tipo, c.validade, vid, quem, c.id);
      feitas++;
    }
  });
  return { feitas, renovadas, problemas };
}

/** Descarta certidões ainda não salvas (as salvas ficam como histórico do vencimento). */
export function descartarCertidoes(db: DB, ids: number[]): number {
  let n = 0;
  for (const id of ids) n += Number(db.prepare(`DELETE FROM certidoes WHERE id = ? AND status = 'conferir'`).run(id).changes);
  return n;
}
