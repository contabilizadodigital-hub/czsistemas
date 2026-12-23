import { createHash } from "node:crypto";
import type { DB } from "./db.ts";
import { lerBoleto } from "./boleto.ts";
import { clientePorDocumentos, LIMITE_PDF, obrigacoesCandidatas, SIGLAS_COM_GUIA, TIPOS_GUIA } from "./guias.ts";
import { normalizarDocumento } from "./formatos.ts";
import { lerPix } from "./pix.ts";
import { paraCentavos, somarMeses } from "./util.ts";

/**
 * C2: Central <-> Cz Sistemas. O Cz AVISA a Central (webhook ou leitura em /central/andamento) e a Central só registra:
 *  - obrigacao.pronta   → a obrigação fica "pronta para transmitir" (quem transmite é a pessoa, no portal oficial);
 *  - obrigacao.entregue → com o recibo, a obrigação fica "entregue" (concluída) e o recibo fica anexado;
 *  - guia.gerada        → a guia entra em Obrigações › Guias para conferir, como no upload;
 *  - fechamento.etapa   → lançado / apurado no Fechamento.
 * A marcação manual continua valendo. Contrato em docs/INTEGRACAO.md (seção 5).
 */

type Obj = Record<string, unknown>;
const str = (v: unknown) => (v === undefined || v === null || v === "" ? null : String(v).trim());
const DATA = /^\d{4}-\d{2}-\d{2}/;
const dataOuHoje = (v: unknown, hojeISO: string) => {
  const s = str(v);
  if (!s) return hojeISO;
  if (!DATA.test(s) || Number.isNaN(Date.parse(s.slice(0, 10)))) throw new Error(`Data inválida: ${s} (use AAAA-MM-DD)`);
  return s.slice(0, 10);
};
const COMPETENCIA = /^\d{4}(-\d{2}|-T[1-4])?$/;

export const EVENTOS_CZ = ["obrigacao.pronta", "obrigacao.entregue", "guia.gerada", "fechamento.etapa", "resumo.mes"] as const;
export const ehEventoCz = (e: string) => (EVENTOS_CZ as readonly string[]).includes(e);

/** Cliente pelo CPF/CNPJ (preferido) ou pelo id do cliente no Cz (cliente.upsert enviado antes). */
export function clienteDoCz(db: DB, sistemaId: number, d: Obj): number {
  const doc = normalizarDocumento(str(d.documento));
  if (doc) {
    const id = clientePorDocumentos(db, [doc]);
    if (id) return id;
  }
  if (str(d.cliente_id)) {
    const r = db.prepare(`SELECT id FROM clientes WHERE sistema_origem_id = ? AND externo_id = ?`).get(sistemaId, String(d.cliente_id)) as { id: number } | undefined;
    if (r) return r.id;
  }
  throw new Error(doc || str(d.cliente_id) ? "Cliente não encontrado na Central (confira o CPF/CNPJ)" : "Informe documento (CPF/CNPJ) ou cliente_id");
}

function obrigacaoDoCz(db: DB, clienteId: number, d: Obj): number {
  const sigla = str(d.obrigacao), comp = str(d.competencia);
  if (!sigla) throw new Error("Campo obrigatório ausente: obrigacao (sigla do catálogo da Central, ex.: PGDAS-D)");
  if (!comp || !COMPETENCIA.test(comp)) throw new Error("Campo obrigatório ausente ou inválido: competencia (AAAA-MM, AAAA-Tn ou AAAA)");
  const r = db.prepare(`SELECT o.id FROM obrigacoes o JOIN obrigacoes_tipos t ON t.id = o.tipo_id WHERE o.cliente_id = ? AND lower(t.sigla) = lower(?) AND o.competencia = ?`)
    .get(clienteId, sigla, comp) as { id: number } | undefined;
  if (!r) throw new Error(`Obrigação ${sigla} ${comp} não existe para este cliente na Central (gere as tarefas do mês)`);
  return r.id;
}

function pdfDe(v: unknown, rotulo: string): { nome: string; pdf: Buffer } | null {
  if (v === undefined || v === null) return null;
  const o = v as Obj;
  const b64 = str(o.base64);
  if (!b64) throw new Error(`${rotulo}: base64 ausente`);
  const pdf = Buffer.from(b64, "base64");
  if (pdf.subarray(0, 5).toString("latin1") !== "%PDF-") throw new Error(`${rotulo}: não é um PDF`);
  if (pdf.length > LIMITE_PDF) throw new Error(`${rotulo}: maior que 3 MB`);
  const nome = (str(o.nome) ?? `${rotulo}.pdf`).replace(/[^\w .()\-À-ÿ]/g, "_").slice(0, 120);
  return { nome, pdf };
}

/** Aplica um evento do Cz. Lança erro se o payload for inválido (o webhook registra no log de eventos). */
export function aplicarEventoCz(db: DB, sistemaId: number, evento: string, d: Obj, hojeISO: string) {
  const cliente = clienteDoCz(db, sistemaId, d);
  switch (evento) {
    case "obrigacao.pronta": {
      const o = obrigacaoDoCz(db, cliente, d);
      const em = dataOuHoje(d.em, hojeISO);
      db.prepare(`INSERT INTO obrigacoes_entregas (obrigacao_id, situacao, arquivo, pronta_em) VALUES (?, 'pronta', ?, ?)
        ON CONFLICT (obrigacao_id) DO UPDATE SET arquivo = COALESCE(excluded.arquivo, arquivo), pronta_em = excluded.pronta_em, atualizado_em = datetime('now')
        WHERE situacao = 'pronta'`).run(o, str(d.arquivo)?.slice(0, 200) ?? null, em);
      db.prepare(`UPDATE obrigacoes SET status = 'andamento' WHERE id = ? AND status = 'pendente'`).run(o);
      return;
    }
    case "obrigacao.entregue": {
      const o = obrigacaoDoCz(db, cliente, d);
      const recibo = str(d.recibo);
      if (!recibo) throw new Error("Campo obrigatório ausente: recibo (número do recibo ou protocolo de transmissão)");
      const em = dataOuHoje(d.entregue_em, hojeISO);
      const arq = pdfDe(d.recibo_pdf, "recibo");
      db.prepare(`INSERT INTO obrigacoes_entregas (obrigacao_id, situacao, arquivo, recibo, recibo_nome, recibo_pdf, entregue_em) VALUES (?, 'entregue', ?, ?, ?, ?, ?)
        ON CONFLICT (obrigacao_id) DO UPDATE SET situacao = 'entregue', arquivo = COALESCE(excluded.arquivo, arquivo), recibo = excluded.recibo,
          recibo_nome = COALESCE(excluded.recibo_nome, recibo_nome), recibo_pdf = COALESCE(excluded.recibo_pdf, recibo_pdf),
          entregue_em = excluded.entregue_em, atualizado_em = datetime('now')`)
        .run(o, str(d.arquivo)?.slice(0, 200) ?? null, recibo.slice(0, 120), arq?.nome ?? null, arq?.pdf ?? null, em);
      db.prepare(`UPDATE obrigacoes SET status = 'concluida', concluida_em = ?, concluida_por = 'Cz Sistemas (recibo)' WHERE id = ? AND status <> 'dispensada'`).run(em, o);
      return;
    }
    case "guia.gerada": {
      receberGuiaDoCz(db, cliente, d, hojeISO);
      return;
    }
    case "fechamento.etapa": {
      const etapa = str(d.etapa);
      if (etapa !== "lancado" && etapa !== "apurado") throw new Error("etapa deve ser lancado ou apurado");
      const comp = str(d.competencia);
      if (!comp || !/^\d{4}-\d{2}$/.test(comp)) throw new Error("Campo obrigatório ausente ou inválido: competencia (AAAA-MM)");
      marcarEtapa(db, cliente, comp, etapa, dataOuHoje(d.em, hojeISO), "cz", "Cz Sistemas");
      return;
    }
    case "resumo.mes": {
      // Resumo do mês para o Portal do cliente: faturamento, impostos e lucro estimado, em centavos
      const comp = str(d.competencia);
      if (!comp || !/^\d{4}-\d{2}$/.test(comp)) throw new Error("Campo obrigatório ausente ou inválido: competencia (AAAA-MM)");
      const cent = (k: string) => {
        const v = d[k];
        if (v === undefined || v === null || v === "") return null;
        const n = Number(v);
        if (!Number.isFinite(n)) throw new Error(`${k} deve ser um número em centavos`);
        return Math.round(n);
      };
      const fat = cent("faturamento_centavos"), imp = cent("impostos_centavos"), luc = cent("lucro_centavos");
      if (fat === null && imp === null && luc === null) throw new Error("Informe faturamento_centavos, impostos_centavos ou lucro_centavos");
      db.prepare(`INSERT INTO cz_resumos (cliente_id, competencia, faturamento_centavos, impostos_centavos, lucro_centavos) VALUES (?, ?, ?, ?, ?)
        ON CONFLICT (cliente_id, competencia) DO UPDATE SET faturamento_centavos = excluded.faturamento_centavos, impostos_centavos = excluded.impostos_centavos,
          lucro_centavos = excluded.lucro_centavos, recebido_em = datetime('now')`).run(cliente, comp, fat, imp, luc);
      return;
    }
    default:
      throw new Error(`Evento desconhecido: ${evento}`);
  }
}

/** Guia gerada pelo Cz: entra em Obrigações › Guias "para conferir", com os campos que o Cz mandou (nada é confirmado sozinho). */
export function receberGuiaDoCz(db: DB, cliente: number, d: Obj, hojeISO: string): number {
  const arq = pdfDe(d.pdf, "guia");
  if (!arq) throw new Error("Campo obrigatório ausente: pdf { nome, base64 }");
  const sha = createHash("sha256").update(arq.pdf).digest("hex");
  const ja = db.prepare(`SELECT id FROM guias WHERE sha256 = ?`).get(sha) as { id: number } | undefined;
  if (ja) return ja.id; // reenviar é seguro
  const avisos: string[] = ["guia enviada pelo Cz Sistemas"];
  const tipo = str(d.tipo) && str(d.tipo)! in TIPOS_GUIA ? str(d.tipo) : null;
  if (str(d.tipo) && !tipo) avisos.push(`tipo "${str(d.tipo)}" não reconhecido: escolha`);
  const comp = str(d.competencia) && /^\d{4}-\d{2}$/.test(str(d.competencia)!) ? str(d.competencia) : null;
  let valor: number | null = null;
  try { valor = d.valor_centavos !== undefined && d.valor_centavos !== null ? Math.round(Number(d.valor_centavos)) : d.valor !== undefined ? paraCentavos(d.valor as string) : null; }
  catch { valor = null; }
  if (valor !== null && !(valor > 0)) valor = null;
  const venc = str(d.vencimento) && DATA.test(str(d.vencimento)!) ? str(d.vencimento)!.slice(0, 10) : null;
  let linha: string | null = null;
  if (str(d.linha_digitavel)) {
    const b = lerBoleto(str(d.linha_digitavel)!, hojeISO);
    if (b.ok) linha = b.linha; else avisos.push(`a linha digitável enviada não confere (${b.problemas[0]})`);
  }
  let pix: string | null = null;
  if (str(d.pix)) { if (lerPix(str(d.pix)!).ok) pix = str(d.pix); else avisos.push("o Pix enviado não confere"); }
  let obrig: number | null = null;
  if (str(d.obrigacao) && comp) { try { obrig = obrigacaoDoCz(db, cliente, d); } catch { obrig = null; } }
  if (!obrig) { const c = obrigacoesCandidatas(db, cliente, tipo, comp); if (c.length === 1) obrig = c[0].id; }
  return Number(db.prepare(`INSERT INTO guias (cliente_id, obrigacao_id, tipo, competencia, valor_centavos, vencimento, linha_digitavel, pix, arquivo_nome, pdf, sha256, avisos, criado_por)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'Cz Sistemas')`).run(cliente, obrig, tipo, comp, valor, venc, linha, pix, arq.nome, arq.pdf, sha, JSON.stringify(avisos)).lastInsertRowid);
}

/** Tira os PDFs (base64) antes de gravar o payload no log de eventos. */
export function semArquivos(v: unknown): unknown {
  if (Array.isArray(v)) return v.map(semArquivos);
  if (v && typeof v === "object") {
    const o: Obj = {};
    for (const [k, x] of Object.entries(v as Obj)) o[k] = k === "base64" ? `[${Math.round(String(x ?? "").length * 0.75 / 1024)} KB]` : semArquivos(x);
    return o;
  }
  return v;
}

/* ------------------------------ marcações ------------------------------ */

export function marcarEtapa(db: DB, cliente: number, competencia: string, etapa: "lancado" | "apurado", em: string, origem: "cz" | "manual", por: string | null) {
  db.prepare(`INSERT INTO fechamento_etapas (cliente_id, competencia, etapa, em, origem, por) VALUES (?, ?, ?, ?, ?, ?)
    ON CONFLICT (cliente_id, competencia, etapa) DO UPDATE SET em = excluded.em, origem = excluded.origem, por = excluded.por`)
    .run(cliente, competencia, etapa, em, origem, por);
}
export function desmarcarEtapa(db: DB, cliente: number, competencia: string, etapa: "lancado" | "apurado") {
  db.prepare(`DELETE FROM fechamento_etapas WHERE cliente_id = ? AND competencia = ? AND etapa = ?`).run(cliente, competencia, etapa);
}

/** Registra que a guia foi mandada ao cliente ('zapflow' = pelo WhatsApp da Central, depois do envio confirmado; ou à mão). */
export function registrarEnvioGuia(db: DB, guiaId: number, canal: "zapflow" | "manual", por: string | null) {
  const g = db.prepare(`SELECT status FROM guias WHERE id = ?`).get(guiaId) as { status: string } | undefined;
  if (!g || g.status !== "confirmada") throw new Error("Guia não encontrada ou ainda não confirmada.");
  db.prepare(`INSERT INTO guias_envios (guia_id, canal, por) VALUES (?, ?, ?)`).run(guiaId, canal, por);
}
export function desfazerEnvioGuia(db: DB, guiaId: number) {
  db.prepare(`DELETE FROM guias_envios WHERE guia_id = ?`).run(guiaId);
}
export const enviosDasGuias = (db: DB) =>
  new Map((db.prepare(`SELECT guia_id, MAX(em) AS em FROM guias_envios GROUP BY guia_id`).all() as { guia_id: number; em: string }[]).map((r) => [r.guia_id, r.em]));

export type Entrega = { obrigacao_id: number; situacao: "pronta" | "entregue"; arquivo: string | null; pronta_em: string | null; recibo: string | null; recibo_nome: string | null; tem_pdf: number; entregue_em: string | null };
export const entregaDa = (db: DB, obrigacaoId: number) =>
  db.prepare(`SELECT obrigacao_id, situacao, arquivo, pronta_em, recibo, recibo_nome, recibo_pdf IS NOT NULL AS tem_pdf, entregue_em FROM obrigacoes_entregas WHERE obrigacao_id = ?`)
    .get(obrigacaoId) as Entrega | undefined;
export const reciboDa = (db: DB, obrigacaoId: number) =>
  db.prepare(`SELECT recibo_nome AS nome, recibo_pdf AS pdf FROM obrigacoes_entregas WHERE obrigacao_id = ? AND recibo_pdf IS NOT NULL`).get(obrigacaoId) as { nome: string; pdf: Uint8Array } | undefined;

/* ------------------------------ Fechamento ------------------------------ */

export const ETAPAS = [
  { k: "documentos", nome: "Documentos recebidos" },
  { k: "lancado", nome: "Lançado" },
  { k: "apurado", nome: "Apurado" },
  { k: "guias", nome: "Guias geradas" },
  { k: "enviadas", nome: "Guias enviadas" },
  { k: "concluido", nome: "Concluído" },
] as const;
export type Etapa = (typeof ETAPAS)[number]["k"];
export type EstadoEtapa = { k: Etapa; estado: "feito" | "na" | "falta"; em: string | null; detalhe?: string; manual?: boolean };
export type LinhaFechamento = { cliente_id: number; cliente: string; etapas: EstadoEtapa[]; atual: Etapa | null; dias: number; travado: boolean; grave: boolean };

/** Dias sem andar a partir dos quais o cliente aparece como travado. */
export const DIAS_TRAVADO = 5;
/** A partir daqui o travado fica vermelho (de 5 a 9 dias, amarelo). */
export const DIAS_TRAVADO_GRAVE = 10;
const DIA = 86_400_000;
const dias = (de: string, ate: string) => Math.max(0, Math.round((Date.parse(`${ate}T00:00:00Z`) - Date.parse(`${de.slice(0, 10)}T00:00:00Z`)) / DIA));
const maior = (xs: (string | null | undefined)[]) => xs.filter(Boolean).sort().pop()?.slice(0, 10) ?? null;

/**
 * Uma linha por cliente com tarefas ou documentos no mês de trabalho `mes` (a competência é o mês anterior).
 * Etapa feita mais à frente conta as de trás como feitas (ex.: guia gerada = já foi apurado). "na" = não se aplica.
 */
export function fechamentoDoMes(db: DB, mes: string, hojeISO: string): LinhaFechamento[] {
  const comp = somarMeses(mes, -1);
  const clientes = db.prepare(`SELECT id, nome FROM clientes c WHERE c.ativo = 1 AND (
      EXISTS (SELECT 1 FROM obrigacoes o WHERE o.cliente_id = c.id AND substr(o.prazo, 1, 7) = ?)
      OR EXISTS (SELECT 1 FROM documentos_itens i WHERE i.cliente_id = c.id AND i.mes = ?)) ORDER BY nome`).all(mes, mes) as { id: number; nome: string }[];
  const docs = db.prepare(`SELECT i.status, i.recebido_em, t.periodicidade FROM documentos_itens i JOIN documentos_tipos t ON t.id = i.tipo_id WHERE i.cliente_id = ? AND i.mes = ?`);
  const etapas = db.prepare(`SELECT etapa, em, origem FROM fechamento_etapas WHERE cliente_id = ? AND competencia = ?`);
  const obrig = db.prepare(`SELECT o.id, o.status, o.concluida_em, t.sigla, t.periodicidade FROM obrigacoes o JOIN obrigacoes_tipos t ON t.id = o.tipo_id
    WHERE o.cliente_id = ? AND substr(o.prazo, 1, 7) = ?`);
  const guias = db.prepare(`SELECT g.id, g.obrigacao_id, g.confirmada_em, (SELECT MAX(em) FROM guias_envios e WHERE e.guia_id = g.id) AS enviada_em
    FROM guias g WHERE g.cliente_id = ? AND g.status = 'confirmada' AND (g.obrigacao_id IN (SELECT o.id FROM obrigacoes o WHERE o.cliente_id = ? AND substr(o.prazo, 1, 7) = ?)
      OR (g.obrigacao_id IS NULL AND substr(g.vencimento, 1, 7) = ?))`);
  const out: LinhaFechamento[] = [];
  for (const c of clientes) {
    const d = docs.all(c.id, mes) as { status: string; recebido_em: string | null; periodicidade: string }[];
    const et = new Map((etapas.all(c.id, comp) as { etapa: string; em: string; origem: string }[]).map((r) => [r.etapa, r]));
    const os = obrig.all(c.id, mes) as { id: number; status: string; concluida_em: string | null; sigla: string; periodicidade: string }[];
    // lançado e apurado só se aplicam a quem tem algo mensal ou trimestral no mês; só anual = "não se aplica" (salvo se já marcado)
    const temRotina = os.some((o) => o.periodicidade !== "anual") || d.some((x) => x.periodicidade !== "anual");
    const etapaCz = (k: "lancado" | "apurado"): EstadoEtapa => et.has(k)
      ? { k, estado: "feito", em: et.get(k)!.em, manual: et.get(k)!.origem === "manual" }
      : { k, estado: temRotina ? "falta" : "na", em: null };
    const gs = guias.all(c.id, c.id, mes, mes) as { id: number; obrigacao_id: number | null; confirmada_em: string; enviada_em: string | null }[];
    const comGuia = os.filter((o) => SIGLAS_COM_GUIA.has(o.sigla) && o.status !== "dispensada");
    const guiaDe = (o: { id: number }) => gs.find((g) => g.obrigacao_id === o.id);
    const faltaGuia = comGuia.filter((o) => !guiaDe(o) && o.status !== "concluida");
    const paraEnviar = gs.filter((g) => !g.enviada_em);
    const abertas = os.filter((o) => o.status === "pendente" || o.status === "andamento");
    const raw: EstadoEtapa[] = [
      d.length === 0 ? { k: "documentos", estado: "na", em: null }
        : { k: "documentos", estado: d.some((x) => x.status === "pendente") ? "falta" : "feito", em: maior(d.map((x) => x.recebido_em)),
          detalhe: `${d.filter((x) => x.status !== "pendente").length} de ${d.length}` },
      etapaCz("lancado"),
      etapaCz("apurado"),
      comGuia.length === 0 && gs.length === 0 ? { k: "guias", estado: "na", em: null }
        : { k: "guias", estado: faltaGuia.length ? "falta" : "feito", em: maior(gs.map((g) => g.confirmada_em)), detalhe: faltaGuia.length ? `falta ${faltaGuia.map((o) => o.sigla).join(", ")}` : undefined },
      gs.length === 0 && comGuia.length === 0 ? { k: "enviadas", estado: "na", em: null }
        : { k: "enviadas", estado: gs.length && !paraEnviar.length && !faltaGuia.length ? "feito" : "falta", em: maior(gs.map((g) => g.enviada_em)),
          detalhe: gs.length ? `${gs.length - paraEnviar.length} de ${gs.length}` : undefined },
      os.length === 0 ? { k: "concluido", estado: "na", em: null }
        : { k: "concluido", estado: abertas.length ? "falta" : "feito", em: abertas.length ? null : maior(os.map((o) => o.concluida_em)),
          detalhe: abertas.length ? `${os.length - abertas.length} de ${os.length} obrigações` : undefined },
    ];
    // etapa feita mais à frente "puxa" as de trás
    let ultimaFeita = -1;
    raw.forEach((e, i) => { if (e.estado === "feito") ultimaFeita = i; });
    const etapasOk = raw.map((e, i) => (i < ultimaFeita && e.estado === "falta" ? { ...e, estado: "feito" as const, em: e.em } : e));
    const concluido = etapasOk[5].estado === "feito" || etapasOk.every((e) => e.estado !== "falta");
    const atualIdx = concluido ? -1 : etapasOk.findIndex((e) => e.estado === "falta");
    const desde = maior(etapasOk.slice(0, atualIdx < 0 ? 6 : atualIdx).filter((e) => e.estado === "feito").map((e) => e.em)) ?? `${mes}-01`;
    const parado = atualIdx < 0 ? 0 : dias(desde, hojeISO);
    out.push({ cliente_id: c.id, cliente: c.nome, etapas: etapasOk, atual: atualIdx < 0 ? null : etapasOk[atualIdx].k, dias: parado, travado: atualIdx >= 0 && parado >= DIAS_TRAVADO, grave: atualIdx >= 0 && parado >= DIAS_TRAVADO_GRAVE });
  }
  return out.sort((a, b) => Number(b.grave) - Number(a.grave) || Number(b.travado) - Number(a.travado) || b.dias - a.dias || a.cliente.localeCompare(b.cliente));
}
