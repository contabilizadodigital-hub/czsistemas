import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";
import type { DB } from "../db.ts";
import { getDb, transacao } from "../db.ts";
import { pastaDados } from "../backup.ts";
import { telefoneWhatsApp } from "../cobranca.ts";
import { normalizarDocumento, soDigitos } from "../formatos.ts";
import { receberArquivo } from "../arquivos-recebidos.ts";
import { mesAtual } from "../util.ts";
import { canalDe, rotuloDoCanal } from "./canais.ts";
import { chaveTelefone, indiceClientes, leadDoContato, type Contato, type Etapa } from "./contatos.ts";

/**
 * Importação única do que estava no ZapFlow (dados\zapflow\crm.sqlite), que a Central deixou de usar na versão 0.5.0.
 * Contatos, mensagens e arquivos que a Central ainda não tinha buscado vão para o WhatsApp da Central, tudo ou nada.
 * Nada é apagado de dados\zapflow, nada é enviado e nada conta como mensagem nova. Rodar de novo não repete.
 */

type Linha = Record<string, unknown>;
export type ResumoImportacao = {
  contatos: { lidos: number; novos: number; juntados: number; clientes: number };
  mensagens: { lidas: number; entraram: number; repetidas: number };
  arquivos: { entraram: number; repetidos: number };
  /** o que não entrou, com o motivo */ fora: { o_que: "contato" | "mensagem" | "arquivo"; motivo: string; quantos: number; exemplos: string[] }[];
  avisos: string[];
  copia: string | null;
};

const crm = (base: string) => path.join(base, "zapflow", "crm.sqlite");
const txt = (v: unknown, max = 500) => { const s = v === null || v === undefined ? "" : String(v).trim(); return s.slice(0, max) || null; };
const ISO = (v: unknown): string | null => {
  const s = String(v ?? "").trim();
  // "AAAA-MM-DD hh:mm:ss" (SQLite) é UTC
  const t = Date.parse(/^\d{4}-\d{2}-\d{2} \d{2}:\d{2}/.test(s) && !/[zZ]|[+-]\d{2}:?\d{2}$/.test(s) ? `${s.replace(" ", "T")}Z` : /^\d{12,13}$/.test(s) ? new Date(Number(s)).toISOString() : s);
  return Number.isNaN(t) ? null : new Date(t).toISOString();
};
const temTabela = (z: DatabaseSync, t: string) => Boolean(z.prepare(`SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = ?`).get(t));
const jaImportou = (db: DatabaseSync) => temTabela(db, "wa_importacao") && Boolean(db.prepare(`SELECT 1 FROM wa_importacao WHERE id = 1`).get());

const ETAPA: Record<string, Etapa> = { novo: "novo", qualificacao: "conversa", reuniao: "conversa", proposta: "proposta", fechado: "fechado", perdido: "perdido" };

export function resumoDaImportacao(db: DB): (ResumoImportacao & { feita_em: string; vista: boolean }) | null {
  const r = db.prepare(`SELECT feita_em, resumo, vista FROM wa_importacao WHERE id = 1`).get() as { feita_em: string; resumo: string; vista: number } | undefined;
  return r ? { ...(JSON.parse(r.resumo) as ResumoImportacao), feita_em: r.feita_em, vista: Boolean(r.vista) } : null;
}
export const marcarImportacaoVista = (db: DB) => db.prepare(`UPDATE wa_importacao SET vista = 1 WHERE id = 1`).run();

const USADA = "importada.txt";
function copiarBanco(de: string, para: string) {
  const tmp = `${para}.novo`, d = new DatabaseSync(de);
  fs.rmSync(tmp, { force: true });
  try { d.prepare(`VACUUM INTO ?`).run(tmp); } finally { d.close(); }
  fs.renameSync(tmp, para);
}
const assinatura = (base: string) => {
  const h = crypto.createHash("sha256");
  for (const s of ["", "-wal"]) if (fs.existsSync(crm(base) + s)) h.update(fs.readFileSync(crm(base) + s));
  return h.digest("hex");
};

/**
 * Cópia de segurança antes de importar: central.db (como está) e a pasta zapflow inteira, em dados\antes-da-importacao-AAAA-MM-DD.
 * Devolve o nome da pasta, ou null se não há o que importar. A cópia de uma importação feita nunca é trocada.
 */
export function copiarAntesDeImportar(arquivoDb: string, hoje = new Date()): string | null {
  const base = path.dirname(path.resolve(arquivoDb));
  if (!fs.existsSync(crm(base))) return null;
  const temBanco = fs.existsSync(arquivoDb);
  if (temBanco) {
    const d = new DatabaseSync(arquivoDb);
    try { if (jaImportou(d)) return null; } finally { d.close(); }
  }
  // a mesma origem não é copiada de novo; se mudou (ex.: backup antigo restaurado no mesmo dia), faz outra cópia
  const marca = assinatura(base), dia = `antes-da-importacao-${hoje.toISOString().slice(0, 10)}`;
  let nome = dia;
  for (let n = 2; fs.existsSync(path.join(base, nome)); n++) {
    const f = path.join(base, nome, "origem.txt");
    // tentativa anterior que não deu certo: aproveita a cópia do ZapFlow e atualiza a do banco da Central
    if (!fs.existsSync(path.join(base, nome, USADA)) && fs.existsSync(f) && fs.readFileSync(f, "utf8") === marca) {
      if (temBanco) copiarBanco(arquivoDb, path.join(base, nome, "central.db"));
      return nome;
    }
    nome = `${dia}-${n}`;
  }
  const destino = path.join(base, nome), parcial = `${destino}.parcial`;
  fs.rmSync(parcial, { recursive: true, force: true });
  fs.mkdirSync(parcial, { recursive: true });
  if (temBanco) copiarBanco(arquivoDb, path.join(parcial, "central.db"));
  fs.cpSync(path.join(base, "zapflow"), path.join(parcial, "zapflow"), { recursive: true });
  fs.writeFileSync(path.join(parcial, "origem.txt"), marca);
  fs.renameSync(parcial, destino);
  return nome;
}

/**
 * Importa, se houver o que importar e ainda não tiver sido feito. Lê sempre da cópia de segurança, para nem encostar em dados\zapflow.
 * Qualquer erro desfaz tudo e é lançado: quem chama decide (na atualização, volta para a versão anterior).
 */
export function importarZapflow(db: DB, base: string, copia: string | null): ResumoImportacao | null {
  if (!copia || jaImportou(db)) return null;
  const z = new DatabaseSync(path.join(base, copia, "zapflow", "crm.sqlite"));
  try {
    const q = Object.values(z.prepare(`PRAGMA quick_check`).get() as Record<string, string>)[0];
    if (q !== "ok") throw new Error(`o banco do ZapFlow está com problema (${q})`);
    const feito = transacao(db, () => {
      const r = importar(db, z);
      r.copia = copia;
      db.prepare(`INSERT INTO wa_importacao (id, feita_em, resumo) VALUES (1, ?, ?)`).run(new Date().toISOString(), JSON.stringify(r));
      return r;
    });
    fs.writeFileSync(path.join(base, copia, USADA), new Date().toISOString());
    return feito;
  } finally { z.close(); }
}

const g = globalThis as unknown as { __centralImportacaoFalhou?: string | null };
/** Por que a importação não foi feita nesta abertura (null = deu certo ou não havia o que trazer). */
export const falhaDaImportacao = () => g.__centralImportacaoFalhou ?? null;

/** Na abertura da Central: importa o que ainda não veio. Se der erro, nada muda e tenta de novo na próxima abertura. */
export function importarAoAbrir(): ResumoImportacao | null {
  const { base, banco } = pastaDados();
  g.__centralImportacaoFalhou = null;
  try {
    const db = getDb();
    return importarZapflow(db, base, copiarAntesDeImportar(banco));
  } catch (e) {
    g.__centralImportacaoFalhou = (e as Error).message;
    throw e;
  }
}

function importar(db: DB, z: DatabaseSync): ResumoImportacao {
  const r: ResumoImportacao = { contatos: { lidos: 0, novos: 0, juntados: 0, clientes: 0 }, mensagens: { lidas: 0, entraram: 0, repetidas: 0 }, arquivos: { entraram: 0, repetidos: 0 }, fora: [], avisos: [], copia: null };
  const fora = (o_que: ResumoImportacao["fora"][number]["o_que"], motivo: string, exemplo?: string | null) => {
    let f = r.fora.find((x) => x.o_que === o_que && x.motivo === motivo);
    if (!f) r.fora.push(f = { o_que, motivo, quantos: 0, exemplos: [] });
    f.quantos++;
    if (exemplo && f.exemplos.length < 5) f.exemplos.push(exemplo);
  };
  if (!temTabela(z, "contacts")) return r;

  /* ---- contatos ---- */
  const ix = indiceClientes(db);
  const porDoc = db.prepare(`SELECT id FROM clientes WHERE documento = ? ORDER BY ativo DESC, id LIMIT 1`);
  const leads = db.prepare(`SELECT cliente_id FROM leads_zapflow WHERE contato_id = ? AND situacao = 'cadastrado' AND cliente_id IS NOT NULL`);
  const fechouEm = temTabela(z, "kanban_history") ? z.prepare(`SELECT MAX(created_at) AS em FROM kanban_history WHERE entity_id = ? AND to_stage = 'fechado'`) : null;
  const novoId = new Map<string, number>(); // código no ZapFlow -> conversa na Central
  for (const c of z.prepare(`SELECT * FROM contacts ORDER BY created_at`).all() as Linha[]) {
    r.contatos.lidos++;
    const id = String(c.id), numero = soDigitos(String(c.phone ?? "").replace(/[:@].*$/, "")), bruto = txt(c.name, 80);
    const nome = bruto && !/^lead \d+$/i.test(bruto) && soDigitos(bruto) !== numero ? bruto : null;
    const rotulo = bruto ?? (numero || id);
    if (/@g\.us$|@broadcast$|@newsletter$/.test(String(c.phone ?? "")) || (numero.startsWith("120363") && numero.length > 15)) { fora("contato", "é um grupo ou canal, não uma pessoa", rotulo); continue; }
    // 14 dígitos ou mais não é telefone: é o número oculto do WhatsApp (@lid)
    const oculto = numero.length >= 14, lid = oculto ? `${numero}@lid` : null;
    const tel = oculto ? (db.prepare(`SELECT telefone FROM wa_lids WHERE lid = ?`).get(lid) as { telefone: string } | undefined)?.telefone ?? null : telefoneWhatsApp(numero);
    if (oculto && !tel) r.avisos.push(`${rotulo}: número oculto pelo WhatsApp. Ele aparece quando a Central conectar.`);
    else if (!tel) r.avisos.push(`${rotulo}: entrou sem telefone válido (${numero || "em branco"}).`);
    const chave = tel ? chaveTelefone(tel) ?? tel : lid ? `lid:${lid}` : `zapflow:${id}`;

    const doc = normalizarDocumento(txt(c.doc, 20)) || null;
    const doTel = tel ? ix.doTelefone(tel) : [];
    const cliente = (leads.get(id) as { cliente_id: number } | undefined)?.cliente_id ?? (doc ? (porDoc.get(doc) as { id: number } | undefined)?.id : undefined) ?? (doTel.length === 1 ? doTel[0].id : null);
    if (!cliente && doTel.length > 1) r.avisos.push(`${rotulo}: o telefone está em ${doTel.length} cadastros. Abra a conversa e escolha o cliente.`);
    const estagio = String(c.stage ?? "novo").toLowerCase(), etapa = ETAPA[estagio] ?? "conversa";
    if (!(estagio in ETAPA)) r.avisos.push(`${rotulo}: a etapa “${estagio}” não existe na Central. Ficou em “Em conversa”.`);
    const fonte = txt(c.origin_source, 80), meio = txt(c.origin_medium, 80), canal = canalDe({ fonte, meio, clique: txt(c.origin_gclid) });
    const criado = ISO(c.created_at) ?? new Date().toISOString();
    const fechado = etapa === "fechado" ? ISO((fechouEm?.get(id) as { em: string | null } | undefined)?.em) ?? ISO(c.updated_at) ?? ISO(c.last_message_at) ?? criado : null;

    const tem = db.prepare(`SELECT * FROM wa_contatos WHERE chave = ? OR zapflow_id = ?${lid ? " OR lid = ?" : ""} LIMIT 1`).get(...[chave, id, ...(lid ? [lid] : [])]) as Contato | undefined;
    let novo: number;
    if (tem) { novo = tem.id; r.contatos.juntados++; }
    else {
      novo = Number(db.prepare(`INSERT INTO wa_contatos (chave, telefone, lid, jid, criado_em) VALUES (?, ?, ?, ?, ?)`).run(chave, tel, lid, lid, criado).lastInsertRowid);
      r.contatos.novos++;
    }
    // o que já estava na Central vale; o do ZapFlow só completa
    db.prepare(`UPDATE wa_contatos SET zapflow_id = COALESCE(zapflow_id, ?), nome = COALESCE(nome, ?), etapa = CASE WHEN etapa = 'novo' THEN ? ELSE etapa END,
        fechado_em = CASE WHEN etapa IN ('novo', 'fechado') THEN COALESCE(fechado_em, ?) ELSE fechado_em END, cliente_id = COALESCE(cliente_id, ?),
        tipo = CASE WHEN tipo = 'ignorado' THEN tipo WHEN COALESCE(cliente_id, ?) IS NOT NULL THEN 'cliente' WHEN ? THEN tipo ELSE 'novo' END,
        valor_centavos = CASE WHEN valor_centavos = 0 THEN ? ELSE valor_centavos END, email = COALESCE(email, ?), documento = COALESCE(documento, ?), cidade = COALESCE(cidade, ?), anotacoes = COALESCE(anotacoes, ?),
        origem = COALESCE(origem, ?), origem_canal = COALESCE(origem_canal, ?), origem_fonte = COALESCE(origem_fonte, ?), origem_meio = COALESCE(origem_meio, ?), origem_campanha = COALESCE(origem_campanha, ?),
        criado_em = MIN(criado_em, ?) WHERE id = ?`)
      .run(id, nome, etapa, fechado, cliente, cliente, doTel.length > 1 ? 1 : 0, Math.max(0, Math.round((Number(c.deal_value) || 0) * 100)), txt(c.email, 120), doc, txt(c.city, 80), txt(c.notes, 2000),
        rotuloDoCanal(canal), canal === "direct" ? null : canal, fonte, meio, txt(c.origin_campaign, 120), criado, novo);
    if ((db.prepare(`SELECT tipo FROM wa_contatos WHERE id = ?`).get(novo) as { tipo: string }).tipo === "cliente") r.contatos.clientes++;
    // propostas e "Não cadastrar" feitos a partir deste contato passam a apontar para a conversa
    db.prepare(`UPDATE propostas SET lead_zapflow = ? WHERE lead_zapflow = ?`).run(leadDoContato(novo), id);
    db.prepare(`UPDATE OR IGNORE leads_zapflow SET contato_id = ? WHERE contato_id = ?`).run(leadDoContato(novo), id);
    novoId.set(id, novo);
  }

  /* ---- mensagens ---- */
  if (temTabela(z, "messages")) {
    const ins = db.prepare(`INSERT INTO wa_mensagens (contato_id, wa_id, chave, de, tipo, texto, arquivo_nome, situacao, por, em, historico, erro) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1, ?)`);
    const porWaId = db.prepare(`SELECT texto FROM wa_mensagens WHERE wa_id = ?`), porChave = db.prepare(`SELECT 1 FROM wa_mensagens WHERE chave = ?`);
    for (const m of z.prepare(`SELECT * FROM messages ORDER BY created_at`).all() as Linha[]) {
      r.mensagens.lidas++;
      const contato = novoId.get(String(m.contact_id)), corpo = String(m.body ?? "").trim(), autor = String(m.sender ?? "");
      if (!contato) { fora("mensagem", "o contato dela não existe mais ou ficou de fora"); continue; }
      if (!corpo) { fora("mensagem", "estava vazia"); continue; }
      if (!["client", "ai", "human"].includes(autor)) { fora("mensagem", "aviso interno do ZapFlow, não é conversa"); continue; }
      const em = ISO(m.created_at);
      if (!em) { fora("mensagem", "sem data válida"); continue; }
      let meta: Linha = {};
      try { meta = (JSON.parse(String(m.meta_json ?? "{}")) ?? {}) as Linha; } catch { /* sem detalhes */ }
      const cod = [meta.waId, meta.wa_id, meta.wamid, (meta.key as Linha | undefined)?.id, meta.id].find((x) => typeof x === "string" && x) as string | undefined;
      const chave = `zapflow:${String(m.id)}`;
      if (porChave.get(chave)) { r.mensagens.repetidas++; continue; }
      const igual = cod ? porWaId.get(cod) as { texto: string } | undefined : undefined;
      const eu = autor !== "client", arq = eu ? /^📎 (.+?)(?:\n([\s\S]*))?$/u.exec(corpo) : null, texto = arq ? (arq[2] ?? "").trim() : corpo;
      if (igual && igual.texto === texto) { r.mensagens.repetidas++; continue; }
      ins.run(contato, igual ? null : cod ?? null, chave, eu ? "escritorio" : "contato", arq ? "arquivo" : "texto", texto.slice(0, 10_000), arq?.[1].slice(0, 120) ?? null, eu ? "enviada" : "recebida",
        eu ? txt(m.agent_name, 80) ?? (autor === "ai" ? "Resposta automática" : null) : null, em, arq ? "Enviado antes desta versão: abra no celular." : null);
      r.mensagens.entraram++;
    }
  }
  // última conversa de cada um; nada disso conta como não lida ou esperando resposta
  for (const [antigo, novo] of novoId) {
    const u = ISO((z.prepare(`SELECT last_message_at AS em FROM contacts WHERE id = ?`).get(antigo) as { em: string | null }).em);
    db.prepare(`UPDATE wa_contatos SET ultima_em = (SELECT MAX(x) FROM (SELECT ultima_em AS x FROM wa_contatos WHERE id = ? UNION ALL SELECT MAX(em) FROM wa_mensagens WHERE contato_id = ? UNION ALL SELECT ?)) WHERE id = ?`).run(novo, novo, u, novo);
  }

  /* ---- arquivos de clientes que a Central ainda não tinha buscado ---- */
  if (temTabela(z, "central_arquivos")) for (const a of z.prepare(`SELECT * FROM central_arquivos WHERE entregue_em IS NULL AND dados IS NOT NULL ORDER BY recebido_em`).all() as Linha[]) {
    const x = receberArquivo(db, { origem: "zapflow", externo_id: String(a.id), nome: String(a.nome ?? "arquivo"), mime: String(a.mime ?? ""), conteudo: Buffer.from(a.dados as Uint8Array),
      telefone: txt(a.phone, 20), legenda: txt(a.legenda), recebido_em: txt(a.recebido_em, 40) }, mesAtual());
    if (!x.ok) fora("arquivo", x.motivo ?? "não aceito", txt(a.nome, 80)); else if (x.repetido) r.arquivos.repetidos++; else r.arquivos.entraram++;
  }
  return r;
}
