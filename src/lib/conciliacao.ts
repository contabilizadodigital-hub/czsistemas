import type { DatabaseSync } from "node:sqlite";
import { createHash } from "node:crypto";
import { transacao } from "./db.ts";
import { paraCentavos } from "./util.ts";

/**
 * Conciliação bancária manual: importa o extrato (OFX ou CSV), guarda os lançamentos e SUGERE
 * qual fatura (entradas) ou despesa (saídas) cada um paga. Nada é baixado sozinho:
 * a pessoa confere, escolhe e clica em "Dar baixa". Toda baixa pode ser desfeita.
 */

type DB = DatabaseSync;

export const SCHEMA_EXTRATO = `
CREATE TABLE IF NOT EXISTS extrato_importacoes (
  id INTEGER PRIMARY KEY,
  arquivo TEXT,
  formato TEXT NOT NULL,
  conta TEXT,
  lidos INTEGER NOT NULL DEFAULT 0,
  novos INTEGER NOT NULL DEFAULT 0,
  usuario_nome TEXT,
  criado_em TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE TABLE IF NOT EXISTS extrato_lancamentos (
  id INTEGER PRIMARY KEY,
  importacao_id INTEGER REFERENCES extrato_importacoes(id) ON DELETE SET NULL,
  chave TEXT NOT NULL UNIQUE,
  data TEXT NOT NULL,
  valor_centavos INTEGER NOT NULL,
  descricao TEXT NOT NULL,
  situacao TEXT NOT NULL DEFAULT 'pendente' CHECK (situacao IN ('pendente','conciliado','ignorado')),
  fatura_id INTEGER REFERENCES faturas(id) ON DELETE SET NULL,
  despesa_id INTEGER REFERENCES despesas(id) ON DELETE SET NULL,
  baixou INTEGER NOT NULL DEFAULT 0,
  usuario_nome TEXT,
  conciliado_em TEXT
);
CREATE INDEX IF NOT EXISTS idx_extrato_data ON extrato_lancamentos(data);
`;

export function prepararExtrato(db: DB) {
  db.exec(SCHEMA_EXTRATO);
}

export type LinhaExtrato = { data: string; valor_centavos: number; descricao: string; id?: string | null };

/* ------------------------------------------------------------------ leitura dos arquivos */

function dataISO(s: string): string | null {
  const t = s.trim();
  let m = t.match(/^(\d{4})-?(\d{2})-?(\d{2})/); // 2026-12-01, 20261201 (OFX)
  if (m) return `${m[1]}-${m[2]}-${m[3]}`;
  m = t.match(/^(\d{1,2})[/.-](\d{1,2})[/.-](\d{2,4})/); // 01/12/2026
  if (m) return `${m[3].length === 2 ? `20${m[3]}` : m[3]}-${m[2].padStart(2, "0")}-${m[1].padStart(2, "0")}`;
  return null;
}

const tag = (bloco: string, nome: string) => {
  const m = bloco.match(new RegExp(`<${nome}>([^<\\r\\n]*)`, "i"));
  return m ? m[1].trim() : null;
};

export type SaldoExtrato = { centavos: number; data: string } | null;

export function lerOFX(texto: string): { linhas: LinhaExtrato[]; conta: string | null; saldo: SaldoExtrato } {
  const conta = tag(texto, "ACCTID");
  const bloco = texto.match(/<LEDGERBAL>([\s\S]*?)(?:<\/LEDGERBAL>|<AVAILBAL>|<\/STMTRS>|$)/i)?.[1] ?? "";
  const bal = tag(bloco, "BALAMT"), quando = dataISO(tag(bloco, "DTASOF") ?? "");
  const saldo: SaldoExtrato = bal && quando && Number.isFinite(Number(bal.replace(",", "."))) ? { centavos: Math.round(Number(bal.replace(",", ".")) * 100), data: quando } : null;
  const linhas: LinhaExtrato[] = [];
  for (const m of texto.matchAll(/<STMTTRN>([\s\S]*?)(?=<\/STMTTRN>|<STMTTRN>|<\/BANKTRANLIST>)/gi)) {
    const b = m[1];
    const data = dataISO(tag(b, "DTPOSTED") ?? "");
    const valor = tag(b, "TRNAMT");
    if (!data || !valor) continue;
    const desc = [tag(b, "NAME"), tag(b, "MEMO")].filter((x, i, a) => x && a.indexOf(x) === i).join(" · ");
    linhas.push({ data, valor_centavos: Math.round(Number(valor.replace(",", ".")) * 100), descricao: desc || "(sem descrição)", id: tag(b, "FITID") });
  }
  return { linhas, conta, saldo };
}

function dividirCSV(linha: string, sep: string): string[] {
  const out: string[] = [];
  let cur = "", aspas = false;
  for (let i = 0; i < linha.length; i++) {
    const ch = linha[i];
    if (ch === '"') { if (aspas && linha[i + 1] === '"') { cur += '"'; i++; } else aspas = !aspas; }
    else if (ch === sep && !aspas) { out.push(cur.trim()); cur = ""; }
    else cur += ch;
  }
  out.push(cur.trim());
  return out;
}

const semAcento = (s: string) => s.normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase();

/** CSV de banco: acha as colunas de data, descrição e valor (ou crédito/débito) pelo cabeçalho. */
export function lerCSV(texto: string): LinhaExtrato[] {
  return lerCSVComSaldo(texto).linhas;
}

/** Como lerCSV, e também o saldo da linha mais recente quando o banco manda a coluna "Saldo". */
export function lerCSVComSaldo(texto: string): { linhas: LinhaExtrato[]; saldo: SaldoExtrato } {
  const linhas = texto.replace(/^﻿/, "").split(/\r?\n/).filter((l) => l.trim());
  if (!linhas.length) return { linhas: [], saldo: null };
  const sep = [";", "\t", ","].map((s) => [s, linhas.slice(0, 5).reduce((t, l) => t + dividirCSV(l, s).length, 0)] as const).sort((a, b) => b[1] - a[1])[0][0];
  // cabeçalho = primeira linha que tem uma coluna de data e uma de valor
  let ini = -1, cData = -1, cDesc = -1, cValor = -1, cCred = -1, cDeb = -1, cTipo = -1, cSaldo = -1;
  for (let i = 0; i < Math.min(linhas.length, 15) && ini < 0; i++) {
    const h = dividirCSV(linhas[i], sep).map(semAcento);
    const ach = (re: RegExp) => h.findIndex((c) => re.test(c));
    const d = ach(/^data|^dt\b|date/), v = ach(/^valor|^quantia|amount|^montante/), cr = ach(/credito|entrada/), db = ach(/debito|saida/);
    if (d >= 0 && (v >= 0 || cr >= 0)) {
      ini = i + 1; cData = d; cValor = v; cCred = cr; cDeb = db;
      cDesc = ach(/hist|descri|lancamento|memo|detalhe|estabelecimento/);
      cTipo = ach(/^tipo|^natureza|^d\/c$/);
      cSaldo = ach(/^saldo/);
    }
  }
  if (ini < 0) throw new Error("Não achei as colunas de data e valor no CSV. O cabeçalho precisa ter “Data” e “Valor” (ou “Crédito” e “Débito”).");
  const num = (s: string | undefined) => {
    if (!s) return 0;
    const neg = /^\(.*\)$/.test(s.trim()) || /-\s*$/.test(s.trim()) || /\bD$/i.test(s.trim());
    const v = Math.abs(paraCentavos(s.replace(/[()]/g, "").replace(/\s*[CD]$/i, "").replace(/-\s*$/, "").replace(/^-/, "")));
    return neg || /^\s*-/.test(s) ? -v : v;
  };
  const out: LinhaExtrato[] = [];
  let saldo: SaldoExtrato = null;
  for (const l of linhas.slice(ini)) {
    const c = dividirCSV(l, sep);
    const data = dataISO(c[cData] ?? "");
    if (!data) continue; // linhas de saldo, totais etc.
    if (cSaldo >= 0 && c[cSaldo] && (!saldo || data >= saldo.data)) {
      try { saldo = { centavos: num(c[cSaldo]), data }; } catch { /* saldo ilegível: ignora */ }
    }
    let valor = 0;
    try {
      valor = cValor >= 0 && c[cValor] ? num(c[cValor]) : num(c[cCred]) - Math.abs(num(c[cDeb]));
      if (cTipo >= 0 && /^(d|debito|saida)/.test(semAcento(c[cTipo] ?? ""))) valor = -Math.abs(valor);
    } catch { continue; }
    const desc = (cDesc >= 0 ? c[cDesc] : "") || "(sem descrição)";
    if (!valor || /^saldo/i.test(semAcento(desc))) continue;
    out.push({ data, valor_centavos: valor, descricao: desc });
  }
  return { linhas: out, saldo };
}

export function lerExtrato(nome: string, texto: string): { formato: "ofx" | "csv"; linhas: LinhaExtrato[]; conta: string | null; saldo: SaldoExtrato } {
  if (/\.ofx$|\.qfx$/i.test(nome) || /<OFX>|OFXHEADER/i.test(texto.slice(0, 2000))) {
    const r = lerOFX(texto);
    return { formato: "ofx", ...r };
  }
  return { formato: "csv", conta: null, ...lerCSVComSaldo(texto) };
}

/** Saldo final do extrato importado mais recente que trouxe saldo (OFX: LEDGERBAL; CSV: coluna Saldo). */
export function ultimoSaldoExtrato(db: DB): { centavos: number; data: string; arquivo: string | null } | null {
  const r = db.prepare(`SELECT saldo_centavos, saldo_data, arquivo FROM extrato_importacoes WHERE saldo_centavos IS NOT NULL AND saldo_data IS NOT NULL
    ORDER BY saldo_data DESC, id DESC LIMIT 1`).get() as { saldo_centavos: number; saldo_data: string; arquivo: string | null } | undefined;
  return r ? { centavos: Number(r.saldo_centavos), data: r.saldo_data, arquivo: r.arquivo } : null;
}

/** Grava os lançamentos; os que já vieram em outra importação (mesmo id do banco ou mesmo dia/valor/descrição) são pulados. */
export function importarExtrato(db: DB, arquivo: string, texto: string, usuario: string | null) {
  const { formato, linhas, conta, saldo } = lerExtrato(arquivo, texto);
  if (!linhas.length) throw new Error("Nenhum lançamento encontrado no arquivo.");
  return transacao(db, () => {
    const imp = Number(db.prepare(`INSERT INTO extrato_importacoes (arquivo, formato, conta, lidos, usuario_nome, saldo_centavos, saldo_data) VALUES (?, ?, ?, ?, ?, ?, ?)`)
      .run(arquivo.slice(0, 200), formato, conta, linhas.length, usuario, saldo?.centavos ?? null, saldo?.data ?? null).lastInsertRowid);
    const ins = db.prepare(`INSERT OR IGNORE INTO extrato_lancamentos (importacao_id, chave, data, valor_centavos, descricao) VALUES (?, ?, ?, ?, ?)`);
    const vistos = new Map<string, number>();
    let novos = 0;
    for (const l of linhas) {
      let chave: string;
      if (l.id) chave = `ofx:${conta ?? ""}:${l.id}`;
      else {
        // lançamentos iguais no mesmo dia (ex.: duas mensalidades de mesmo valor) contam separado
        const base = `${l.data}|${l.valor_centavos}|${l.descricao.toLowerCase()}`;
        const n = (vistos.get(base) ?? 0) + 1;
        vistos.set(base, n);
        chave = `csv:${createHash("sha1").update(`${base}|${n}`).digest("hex")}`;
      }
      novos += Number(ins.run(imp, chave, l.data, l.valor_centavos, l.descricao.slice(0, 300)).changes);
    }
    db.prepare(`UPDATE extrato_importacoes SET novos = ? WHERE id = ?`).run(novos, imp);
    return { formato, lidos: linhas.length, novos, repetidos: linhas.length - novos };
  });
}

/* ------------------------------------------------------------------ sugestões */

export type Candidato = {
  tipo: "fatura" | "despesa"; id: number; titulo: string; detalhe: string; valor_centavos: number;
  vencimento: string; jaPaga: boolean; pontos: number;
};
export type Lancamento = {
  id: number; data: string; valor_centavos: number; descricao: string; situacao: string;
  fatura_id: number | null; despesa_id: number | null; baixou: number; usuario_nome: string | null; conciliado_em: string | null;
};

const PALAVRAS_VAZIAS = new Set(["ltda", "eireli", "me", "epp", "sa", "s/a", "de", "da", "do", "das", "dos", "e", "pix", "ted", "doc", "transf", "recebido", "recebida", "enviado", "pagamento", "pgto", "boleto", "servicos", "comercio"]);
const palavras = (s: string) => semAcento(s).split(/[^a-z0-9]+/).filter((p) => p.length >= 3 && !PALAVRAS_VAZIAS.has(p));
const dias = (a: string, b: string) => Math.round((Date.parse(a) - Date.parse(b)) / 86400000);

/** Pontua o quanto a descrição do extrato bate com o nome/documento. */
function pontuarNome(descricao: string, nome: string | null, doc: string | null): number {
  let p = 0;
  const d = descricao.replace(/\D/g, "");
  if (doc && doc.length >= 11 && d.includes(doc)) p += 60;
  else if (doc && doc.length === 14 && d.includes(doc.slice(0, 8))) p += 45; // raiz do CNPJ
  if (nome) {
    const ext = new Set(palavras(descricao));
    const nom = palavras(nome);
    const comuns = nom.filter((w) => ext.has(w)).length;
    if (comuns) p += Math.min(40, comuns * 20);
  }
  return p;
}

function pontuarData(data: string, vencimento: string): number {
  const dd = Math.abs(dias(data, vencimento));
  return dd <= 3 ? 15 : dd <= 10 ? 8 : dd <= 35 ? 3 : 0;
}

/** Faturas/despesas que podem ser este lançamento, da mais provável para a menos. */
export function candidatos(db: DB, l: { data: string; valor_centavos: number; descricao: string }): Candidato[] {
  const v = Math.abs(l.valor_centavos);
  const out: Candidato[] = [];
  if (l.valor_centavos > 0) {
    const rows = db.prepare(`
      SELECT f.id, f.descricao, f.valor_centavos, f.vencimento, f.status, c.nome, c.documento, s.nome AS sistema FROM faturas f
      JOIN clientes c ON c.id = f.cliente_id JOIN sistemas s ON s.id = f.sistema_id
      WHERE f.valor_centavos = ? AND (f.status = 'pendente' OR (f.status = 'paga' AND (f.pago_em IS NULL OR f.pago_em BETWEEN date(?, '-7 day') AND date(?, '+7 day'))))
        AND NOT EXISTS (SELECT 1 FROM extrato_lancamentos e WHERE e.fatura_id = f.id AND e.situacao = 'conciliado')
        AND f.vencimento BETWEEN date(?, '-120 day') AND date(?, '+60 day')
      ORDER BY f.vencimento`).all(v, l.data, l.data, l.data, l.data) as
      { id: number; descricao: string; valor_centavos: number; vencimento: string; status: string; nome: string; documento: string | null; sistema: string }[];
    for (const r of rows) out.push({
      tipo: "fatura", id: r.id, titulo: r.nome, detalhe: `${r.descricao} · ${r.sistema}`, valor_centavos: r.valor_centavos, vencimento: r.vencimento,
      jaPaga: r.status === "paga", pontos: 20 + pontuarNome(l.descricao, r.nome, r.documento) + pontuarData(l.data, r.vencimento) + (r.status === "paga" ? 5 : 0),
    });
  } else {
    const rows = db.prepare(`
      SELECT d.id, d.descricao, d.fornecedor, d.categoria, d.valor_centavos, d.vencimento, d.status FROM despesas d
      WHERE d.valor_centavos = ? AND (d.status = 'a_pagar' OR (d.status = 'paga' AND (d.pago_em IS NULL OR d.pago_em BETWEEN date(?, '-7 day') AND date(?, '+7 day'))))
        AND NOT EXISTS (SELECT 1 FROM extrato_lancamentos e WHERE e.despesa_id = d.id AND e.situacao = 'conciliado')
        AND d.vencimento BETWEEN date(?, '-120 day') AND date(?, '+60 day')
      ORDER BY d.vencimento`).all(v, l.data, l.data, l.data, l.data) as
      { id: number; descricao: string; fornecedor: string | null; categoria: string; valor_centavos: number; vencimento: string; status: string }[];
    for (const r of rows) out.push({
      tipo: "despesa", id: r.id, titulo: r.fornecedor || r.descricao, detalhe: `${r.descricao} · ${r.categoria}`, valor_centavos: r.valor_centavos, vencimento: r.vencimento,
      jaPaga: r.status === "paga", pontos: 20 + pontuarNome(l.descricao, `${r.fornecedor ?? ""} ${r.descricao}`, null) + pontuarData(l.data, r.vencimento) + (r.status === "paga" ? 5 : 0),
    });
  }
  return out.sort((a, b) => b.pontos - a.pontos || a.vencimento.localeCompare(b.vencimento));
}

/** "alta" só quando o nome/documento bate e não há outro candidato empatado. */
export function confianca(c: Candidato[]): "alta" | "media" | "baixa" | null {
  if (!c.length) return null;
  const [a, b] = c;
  if (a.pontos >= 55 && (!b || a.pontos - b.pontos >= 20)) return "alta";
  if (c.length === 1 || a.pontos - b.pontos >= 10) return "media";
  return "baixa";
}

export function lancamentos(db: DB, situacao: "pendente" | "conciliado" | "ignorado", limite = 300): Lancamento[] {
  return db.prepare(`SELECT id, data, valor_centavos, descricao, situacao, fatura_id, despesa_id, baixou, usuario_nome, conciliado_em
    FROM extrato_lancamentos WHERE situacao = ? ORDER BY data DESC, id DESC LIMIT ?`).all(situacao, limite) as Lancamento[];
}

export function contagem(db: DB) {
  const r = db.prepare(`SELECT situacao, COUNT(*) AS n, COALESCE(SUM(CASE WHEN valor_centavos > 0 THEN valor_centavos END), 0) AS entradas,
    COALESCE(SUM(CASE WHEN valor_centavos < 0 THEN -valor_centavos END), 0) AS saidas FROM extrato_lancamentos GROUP BY situacao`).all() as
    { situacao: string; n: number; entradas: number; saidas: number }[];
  const z = { n: 0, entradas: 0, saidas: 0 };
  const m = Object.fromEntries(r.map((x) => [x.situacao, x]));
  return { pendente: m.pendente ?? z, conciliado: m.conciliado ?? z, ignorado: m.ignorado ?? z };
}

export function ultimasImportacoes(db: DB, n = 5) {
  return db.prepare(`SELECT * FROM extrato_importacoes ORDER BY id DESC LIMIT ?`).all(n) as
    { id: number; arquivo: string | null; formato: string; conta: string | null; lidos: number; novos: number; usuario_nome: string | null; criado_em: string }[];
}

/* ------------------------------------------------------------------ ações (só no clique) */

function formaPeloTexto(descricao: string): string {
  const d = semAcento(descricao);
  if (/\bpix\b/.test(d)) return "pix";
  if (/boleto|liquidacao|cobranca/.test(d)) return "boleto";
  if (/\bted\b|\bdoc\b|transf/.test(d)) return "transferência";
  if (/cartao|cielo|stone|rede|getnet|pagseguro/.test(d)) return "cartão";
  return "depósito";
}

/** Valor de `baixou` quando já estava paga sem data (veio assim do sistema) e o extrato só completou a data. */
const SO_A_DATA = 3;

/** Liga o lançamento à fatura/despesa e dá baixa nela com a data do extrato (se ainda estava em aberto). */
export function conciliar(db: DB, lancamentoId: number, alvo: { tipo: "fatura" | "despesa"; id: number }, usuario: string | null) {
  return transacao(db, () => {
    const l = db.prepare(`SELECT * FROM extrato_lancamentos WHERE id = ?`).get(lancamentoId) as Lancamento | undefined;
    if (!l) throw new Error("Lançamento não encontrado.");
    if (l.situacao === "conciliado") throw new Error("Este lançamento já foi conciliado.");
    const col = alvo.tipo === "fatura" ? "fatura_id" : "despesa_id";
    if (db.prepare(`SELECT 1 FROM extrato_lancamentos WHERE ${col} = ? AND situacao = 'conciliado'`).get(alvo.id))
      throw new Error(`Esta ${alvo.tipo} já está ligada a outro lançamento do extrato.`);
    let baixou = 0;
    if (alvo.tipo === "fatura") {
      if (l.valor_centavos <= 0) throw new Error("Saída do extrato não pode baixar fatura de cliente.");
      const f = db.prepare(`SELECT status, pago_em FROM faturas WHERE id = ?`).get(alvo.id) as { status: string; pago_em: string | null } | undefined;
      if (!f || f.status === "cancelada") throw new Error("Fatura não encontrada ou cancelada.");
      if (f.status === "pendente") {
        db.prepare(`UPDATE faturas SET status = 'paga', pago_em = ?, forma_pagamento = ? WHERE id = ?`).run(l.data, formaPeloTexto(l.descricao), alvo.id);
        baixou = 1;
      } else if (!f.pago_em) {
        db.prepare(`UPDATE faturas SET pago_em = ? WHERE id = ?`).run(l.data, alvo.id);
        baixou = SO_A_DATA;
      }
    } else {
      if (l.valor_centavos >= 0) throw new Error("Entrada do extrato não pode baixar despesa.");
      const d = db.prepare(`SELECT status, pago_em FROM despesas WHERE id = ?`).get(alvo.id) as { status: string; pago_em: string | null } | undefined;
      if (!d || d.status === "cancelada") throw new Error("Despesa não encontrada ou cancelada.");
      if (d.status === "a_pagar") {
        db.prepare(`UPDATE despesas SET status = 'paga', pago_em = ? WHERE id = ?`).run(l.data, alvo.id);
        baixou = 1;
      } else if (!d.pago_em) {
        db.prepare(`UPDATE despesas SET pago_em = ? WHERE id = ?`).run(l.data, alvo.id);
        baixou = SO_A_DATA;
      }
    }
    db.prepare(`UPDATE extrato_lancamentos SET situacao = 'conciliado', ${col} = ?, baixou = ?, usuario_nome = ?, conciliado_em = datetime('now') WHERE id = ?`)
      .run(alvo.id, baixou, usuario, lancamentoId);
    return { baixou: baixou === 1 };
  });
}

export function ignorar(db: DB, lancamentoId: number, usuario: string | null) {
  db.prepare(`UPDATE extrato_lancamentos SET situacao = 'ignorado', usuario_nome = ?, conciliado_em = datetime('now') WHERE id = ? AND situacao = 'pendente'`).run(usuario, lancamentoId);
}

/** Volta o lançamento para pendente; se a baixa foi dada por ele, a fatura/despesa volta a ficar em aberto; se a despesa foi criada por ele, ela é apagada. */
export function desfazer(db: DB, lancamentoId: number) {
  transacao(db, () => {
    const l = db.prepare(`SELECT * FROM extrato_lancamentos WHERE id = ?`).get(lancamentoId) as Lancamento | undefined;
    if (!l) return;
    if (l.situacao === "conciliado" && l.baixou === 2 && l.despesa_id) {
      db.prepare(`UPDATE extrato_lancamentos SET despesa_id = NULL WHERE id = ?`).run(lancamentoId);
      db.prepare(`DELETE FROM despesas WHERE id = ?`).run(l.despesa_id);
    } else if (l.situacao === "conciliado" && l.baixou === SO_A_DATA) {
      if (l.fatura_id) db.prepare(`UPDATE faturas SET pago_em = NULL WHERE id = ? AND pago_em = ?`).run(l.fatura_id, l.data);
      if (l.despesa_id) db.prepare(`UPDATE despesas SET pago_em = NULL WHERE id = ? AND pago_em = ?`).run(l.despesa_id, l.data);
    } else if (l.situacao === "conciliado" && l.baixou) {
      if (l.fatura_id) db.prepare(`UPDATE faturas SET status = 'pendente', pago_em = NULL WHERE id = ? AND status = 'paga' AND pago_em = ?`).run(l.fatura_id, l.data);
      if (l.despesa_id) db.prepare(`UPDATE despesas SET status = 'a_pagar', pago_em = NULL WHERE id = ? AND status = 'paga' AND pago_em = ?`).run(l.despesa_id, l.data);
    }
    db.prepare(`UPDATE extrato_lancamentos SET situacao = 'pendente', fatura_id = NULL, despesa_id = NULL, baixou = 0, usuario_nome = NULL, conciliado_em = NULL WHERE id = ?`).run(lancamentoId);
  });
}

/** Descrição curta do que o lançamento conciliado pagou (para a aba "Conciliados"). */
export function alvoDe(db: DB, l: Lancamento): string {
  if (l.fatura_id) {
    const f = db.prepare(`SELECT f.descricao, c.nome FROM faturas f JOIN clientes c ON c.id = f.cliente_id WHERE f.id = ?`).get(l.fatura_id) as { descricao: string; nome: string } | undefined;
    return f ? `Fatura: ${f.nome} — ${f.descricao}` : "Fatura removida";
  }
  if (l.despesa_id) {
    const d = db.prepare(`SELECT descricao, fornecedor FROM despesas WHERE id = ?`).get(l.despesa_id) as { descricao: string; fornecedor: string | null } | undefined;
    return d ? `Despesa: ${d.fornecedor ? `${d.fornecedor} — ` : ""}${d.descricao}` : "Despesa removida";
  }
  return "—";
}

/* ------------------------------------------------------------------ saída sem conta cadastrada -> nova despesa */

const PREFIXOS = /^(pagto|pagamento|pgto|pag|debito automatico|deb\.? aut\.?|compra( com)? cartao( debito| credito)?|compra|pix enviado|pix|ted enviada|ted|doc|boleto|tarifa|transferencia enviada|transf\.?)\b[\s:*-]*/i;

/** Sugestão para o formulário "Lançar como despesa" (a pessoa confere e altera antes de salvar). */
export function sugestaoDespesa(l: { descricao: string }, categorias: string[]) {
  const d = semAcento(l.descricao);
  let fornecedor = l.descricao.split(" · ")[0].trim();
  for (let i = 0; i < 3; i++) fornecedor = fornecedor.replace(PREFIXOS, "").trim();
  fornecedor = fornecedor.replace(/\s+\d[\d./-]{6,}\s*$/, "").trim(); // tira CPF/CNPJ/número no fim
  const achar = (re: RegExp) => categorias.find((c) => re.test(semAcento(c)));
  const categoria =
    (/tarifa|iof|juros|anuidade|manutencao conta|cesta|pacote/.test(d) && achar(/banc|tarifa/)) ||
    (/\b(das|darf|gps|fgts|iss|simples nacional|receita federal)\b/.test(d) && achar(/impost|tribut/)) ||
    (/google|meta|facebook|instagram|ads\b/.test(d) && achar(/marketing|anunc/)) ||
    (/aws|amazon web|hostinger|digitalocean|vercel|supabase|locaweb|registro\.br|cloudflare/.test(d) && achar(/infra/)) ||
    (/salario|folha|pro.?labore|ferias|13/.test(d) && achar(/pessoal/)) ||
    achar(/^outros/) || categorias[0] || "Outros";
  return { fornecedor: /^tarifa|^iof/i.test(semAcento(l.descricao)) ? "" : fornecedor.slice(0, 80), descricao: l.descricao.slice(0, 120), categoria };
}

/** Cria a despesa já paga (data e valor do extrato) e concilia o lançamento com ela. Só no clique. */
export function lancarComoDespesa(db: DB, lancamentoId: number, d: { categoria: string; descricao: string; fornecedor: string | null; sistemaId: number | null }, usuario: string | null) {
  return transacao(db, () => {
    const l = db.prepare(`SELECT * FROM extrato_lancamentos WHERE id = ?`).get(lancamentoId) as Lancamento | undefined;
    if (!l) throw new Error("Lançamento não encontrado.");
    if (l.situacao === "conciliado") throw new Error("Este lançamento já foi conciliado.");
    if (l.valor_centavos >= 0) throw new Error("Só saídas do extrato viram despesa.");
    if (!d.descricao.trim()) throw new Error("Informe a descrição.");
    const id = Number(db.prepare(`INSERT INTO despesas (sistema_id, categoria, descricao, fornecedor, competencia, valor_centavos, vencimento, status, pago_em)
      VALUES (?, ?, ?, ?, ?, ?, ?, 'paga', ?)`).run(d.sistemaId, d.categoria || "Outros", d.descricao.trim().slice(0, 200), d.fornecedor?.trim() || null,
      l.data.slice(0, 7), -l.valor_centavos, l.data, l.data).lastInsertRowid);
    // baixou = 2: a despesa nasceu do extrato (desfazer apaga a despesa em vez de reabrir)
    db.prepare(`UPDATE extrato_lancamentos SET situacao = 'conciliado', despesa_id = ?, baixou = 2, usuario_nome = ?, conciliado_em = datetime('now') WHERE id = ?`)
      .run(id, usuario, lancamentoId);
    return id;
  });
}
