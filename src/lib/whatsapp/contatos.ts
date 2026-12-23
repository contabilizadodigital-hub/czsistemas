import type { DB } from "../db.ts";
import { transacao } from "../db.ts";
import { mascaraTelefone, normalizarDocumento, avisoDocumento, soDigitos } from "../formatos.ts";
import { telefoneWhatsApp } from "../cobranca.ts";
import { iniciarOnboarding } from "../vendas.ts";
import { contatoDoLead, leadDoContato } from "./lead.ts";
import type { TipoMensagem } from "./mensagens.ts";

/**
 * Conversas do WhatsApp próprio da Central: contatos, mensagens e quem é cada número.
 * O cliente é reconhecido pelo telefone do cadastro; quando não dá, a pessoa liga o número na tela.
 */

export const ETAPAS = { novo: "Novo", conversa: "Em conversa", proposta: "Proposta enviada", fechado: "Fechado", perdido: "Perdido" } as const;
export type Etapa = keyof typeof ETAPAS;
export const ORIGENS = ["Instagram", "Site", "Google", "Indicação", "Outro"] as const;

export type Contato = {
  id: number; chave: string; telefone: string | null; jid: string | null; lid: string | null; nome: string | null;
  tipo: "desconhecido" | "novo" | "cliente" | "ignorado"; cliente_id: number | null; etapa: Etapa; origem: string | null; interesse: string | null;
  espera_desde: string | null; nao_lidas: number; ultima_em: string | null; criado_em: string;
  /** funil: valor combinado e dados que ainda não estão no cadastro de clientes */
  valor_centavos: number; email: string | null; documento: string | null; cidade: string | null; anotacoes: string | null; fechado_em: string | null;
  origem_canal: string | null; origem_fonte: string | null; origem_meio: string | null; origem_campanha: string | null; zapflow_id: string | null;
};

/**
 * Chave de comparação do telefone. No Brasil: DDD + 8 últimos dígitos, porque o WhatsApp ainda usa
 * números sem o 9 na frente para contas antigas.
 */
export function chaveTelefone(tel: string | null | undefined): string | null {
  const d = telefoneWhatsApp(tel);
  if (!d) return null;
  return d.startsWith("55") && (d.length === 12 || d.length === 13) ? `${d.slice(2, 4)}-${d.slice(-8)}` : d;
}

export const telefoneTela = (t: string | null) => {
  if (!t) return "Número oculto";
  return t.startsWith("55") && (t.length === 12 || t.length === 13) ? mascaraTelefone(t.slice(2)) : `+${t}`;
};

export type ClienteTel = { id: number; nome: string; telefone: string | null };
const ativos = (db: DB) => db.prepare(`SELECT id, nome, telefone FROM clientes WHERE ativo = 1 ORDER BY nome`).all() as ClienteTel[];

/** Clientes por telefone (uma pessoa pode responder por mais de uma empresa). Cadastro sem DDD: vale pelos 8 últimos dígitos. */
export function indiceClientes(db: DB) {
  const lista = ativos(db), porId = new Map(lista.map((c) => [c.id, c]));
  const porTel = new Map<string, ClienteTel[]>();
  const por = (k: string, c: ClienteTel) => porTel.set(k, [...(porTel.get(k) ?? []), c]);
  for (const c of lista) {
    const k = chaveTelefone(c.telefone), d = soDigitos(c.telefone);
    if (k) por(k, c); else if (d.length === 8 || d.length === 9) por(`?-${d.slice(-8)}`, c);
  }
  const doTelefone = (tel: string | null) => {
    const k = chaveTelefone(tel);
    return k ? [...(porTel.get(k) ?? []), ...(porTel.get(`?-${k.slice(-8)}`) ?? [])] : [];
  };
  /** Cliente do contato: o que a pessoa ligou à mão, ou o único com este telefone. Ambíguo ou desconhecido: null. */
  const doContato = (c: Pick<Contato, "cliente_id" | "telefone" | "tipo">): ClienteTel | null => {
    if (c.cliente_id) return porId.get(c.cliente_id) ?? null;
    if (c.tipo === "novo" || c.tipo === "ignorado") return null;
    const l = doTelefone(c.telefone);
    return l.length === 1 ? l[0] : null;
  };
  return { doTelefone, doContato, lista };
}

/** Clientes citados na conversa pelos dois primeiros nomes ("irmão da Ana Paula"). Só uma dica: a pessoa confere. */
export function citadosNoTexto(clientes: ClienteTel[], textos: string[]): ClienteTel[] {
  const limpo = (s: string) => ` ${s.normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase().replace(/[^a-z0-9]+/g, " ").trim()} `;
  const t = textos.map(limpo).join("|");
  return clientes.filter((c) => {
    const p = limpo(c.nome).trim().split(" ");
    return p.length >= 2 && p[0].length >= 3 && p[1].length >= 3 && t.includes(` ${p[0]} ${p[1]} `);
  }).slice(0, 3);
}

/** De onde veio o contato novo, pelo anúncio/link ou pelo que escreveu. Só sugestão: dá para trocar na tela. */
export function sugerirOrigem(texto: string, link: string | null): string | null {
  const t = `${texto} ${link ?? ""}`.normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase();
  if (/instagram|\binsta\b/.test(t)) return "Instagram";
  if (/indicou|indicac|indicad/.test(t)) return "Indicação";
  if (/google/.test(t)) return "Google";
  if (/\b(pelo|no|do|seu) site\b/.test(t)) return "Site";
  return null;
}

export const contato = (db: DB, id: number) => db.prepare(`SELECT * FROM wa_contatos WHERE id = ?`).get(id) as Contato | undefined;

/* ------------------------------ números ocultos (@lid) ------------------------------ */

/** "123:4@lid" e "123@lid" são a mesma pessoa em aparelhos diferentes. */
export const lidLimpo = (l: string | null | undefined) => (l ? l.replace(/:\d+(?=@)/, "") : null);
const telefoneDoLid = (db: DB, lid: string | null) =>
  (lid ? (db.prepare(`SELECT telefone FROM wa_lids WHERE lid = ?`).get(lid) as { telefone: string } | undefined)?.telefone ?? null : null);

/**
 * Guarda de qual telefone é cada número oculto e refaz o que já tinha chegado sem telefone: a conversa oculta
 * se junta à do telefone. Devolve quantas conversas ganharam número.
 */
export function aplicarLids(db: DB, pares: { lid: string; telefone: string }[]): number {
  const ins = db.prepare(`INSERT INTO wa_lids (lid, telefone) VALUES (?, ?) ON CONFLICT (lid) DO UPDATE SET telefone = excluded.telefone`);
  const oculto = db.prepare(`SELECT id, jid FROM wa_contatos WHERE lid = ? AND telefone IS NULL`);
  return transacao(db, () => {
    let n = 0;
    for (const p of pares) {
      const lid = lidLimpo(p.lid), tel = soDigitos(p.telefone.replace(/[:@].*$/, ""));
      if (!lid?.endsWith("@lid") || tel.length < 8) continue;
      ins.run(lid, tel);
      const c = oculto.get(lid) as { id: number; jid: string | null } | undefined;
      if (c) { acharContato(db, { telefone: tel, jid: c.jid ?? "", lid, nome: null }); n++; }
      else db.prepare(`UPDATE wa_contatos SET lid = ? WHERE chave = ? AND lid IS NULL`).run(lid, chaveTelefone(tel) ?? tel);
    }
    return n;
  });
}

/** Nome que veio da agenda do celular ou do perfil: só preenche quem está sem nome. */
export function aplicarNomes(db: DB, l: { jid: string; nome: string }[]) {
  const porLid = db.prepare(`UPDATE wa_contatos SET nome = ? WHERE lid = ? AND nome IS NULL`), porTel = db.prepare(`UPDATE wa_contatos SET nome = ? WHERE chave = ? AND nome IS NULL`);
  transacao(db, () => {
    for (const x of l) {
      const nome = x.nome.trim().slice(0, 80), jid = lidLimpo(x.jid) ?? "";
      if (!nome) continue;
      if (jid.endsWith("@lid")) porLid.run(nome, jid);
      else if (jid.endsWith("@s.whatsapp.net")) { const t = jid.replace(/@.*$/, ""); porTel.run(nome, chaveTelefone(t) ?? t); }
    }
  });
}

/** Junta a conversa oculta na do telefone, sem perder nada que a pessoa já tinha preenchido. */
function juntar(db: DB, fica: Contato, sai: Contato) {
  db.prepare(`UPDATE wa_mensagens SET contato_id = ? WHERE contato_id = ?`).run(fica.id, sai.id);
  db.prepare(`UPDATE propostas SET lead_zapflow = ? WHERE lead_zapflow = ?`).run(leadDoContato(fica.id), leadDoContato(sai.id));
  db.prepare(`UPDATE OR IGNORE leads_zapflow SET contato_id = ? WHERE contato_id = ?`).run(leadDoContato(fica.id), leadDoContato(sai.id));
  db.prepare(`DELETE FROM wa_contatos WHERE id = ?`).run(sai.id);
  db.prepare(`UPDATE wa_contatos SET nome = COALESCE(nome, ?), cliente_id = COALESCE(cliente_id, ?), tipo = CASE WHEN tipo = 'desconhecido' THEN ? ELSE tipo END,
      etapa = CASE WHEN etapa = 'novo' THEN ? ELSE etapa END, origem = COALESCE(origem, ?), interesse = COALESCE(interesse, ?), fechado_em = COALESCE(fechado_em, ?),
      valor_centavos = CASE WHEN valor_centavos = 0 THEN ? ELSE valor_centavos END, zapflow_id = COALESCE(zapflow_id, ?),
      espera_desde = COALESCE(espera_desde, ?), nao_lidas = nao_lidas + ?, ultima_em = NULLIF(MAX(COALESCE(ultima_em, ''), COALESCE(?, '')), '') WHERE id = ?`)
    .run(sai.nome, sai.cliente_id, sai.tipo, sai.etapa, sai.origem, sai.interesse, sai.fechado_em, sai.valor_centavos, sai.zapflow_id, sai.espera_desde, sai.nao_lidas, sai.ultima_em, fica.id);
}

/** Acha ou cria o contato. Quem primeiro chegou sem número (@lid) e depois mostrou o número vira um contato só. */
export function acharContato(db: DB, d: { telefone: string | null; jid: string; lid: string | null; nome: string | null }): Contato {
  const lid = lidLimpo(d.lid), numero = d.telefone ?? telefoneDoLid(db, lid);
  const tel = numero ? telefoneWhatsApp(numero) ?? soDigitos(numero) : null;
  const chave = tel ? chaveTelefone(tel) ?? tel : null;
  const porTel = chave ? db.prepare(`SELECT * FROM wa_contatos WHERE chave = ?`).get(chave) as Contato | undefined : undefined;
  const porLid = lid ? db.prepare(`SELECT * FROM wa_contatos WHERE lid = ? ORDER BY telefone IS NULL LIMIT 1`).get(lid) as Contato | undefined : undefined;
  let c = porTel ?? porLid;
  if (porTel && porLid && porTel.id !== porLid.id && !porLid.telefone) juntar(db, porTel, porLid);
  if (lid && d.telefone && tel) db.prepare(`INSERT OR IGNORE INTO wa_lids (lid, telefone) VALUES (?, ?)`).run(lid, tel);
  if (!c) {
    const id = db.prepare(`INSERT INTO wa_contatos (chave, telefone, jid, lid, nome) VALUES (?, ?, ?, ?, ?)`)
      .run(chave ?? `lid:${lid ?? d.jid}`, tel, d.jid || null, lid, d.nome).lastInsertRowid;
    c = contato(db, Number(id))!;
  } else {
    db.prepare(`UPDATE wa_contatos SET chave = COALESCE(?, chave), telefone = COALESCE(telefone, ?), jid = COALESCE(NULLIF(?, ''), jid), lid = COALESCE(?, lid), nome = COALESCE(nome, ?) WHERE id = ?`)
      .run(chave, tel, d.jid, lid, d.nome, c.id);
    c = contato(db, c.id)!;
  }
  return c;
}

export type NovaMensagem = {
  waId: string; jid: string; lid: string | null; telefone: string | null; nome: string | null; minha: boolean;
  tipo: TipoMensagem; texto: string; em: string; link?: string | null;
  midia?: { nome: string; mime: string; tamanho: number; segundos: number | null } | null;
};

const SEM_MIDIA = "Mensagem antiga: abra o arquivo no celular.";

/**
 * Guarda a mensagem que chegou (ou que você mandou pelo celular). A mesma mensagem duas vezes não duplica: devolve null.
 * `historico`: conversa antiga trazida ao conectar. Só entra na conversa: não conta como não lida nem vira pedido.
 */
export function registrarMensagem(db: DB, m: NovaMensagem, historico = false): number | null {
  if (db.prepare(`SELECT 1 FROM wa_mensagens WHERE wa_id = ?`).get(m.waId)) return null;
  return transacao(db, () => {
    const c = acharContato(db, m);
    // já veio na importação, que não tinha o código do WhatsApp nas mensagens enviadas: completa em vez de repetir
    const igual = db.prepare(`SELECT id FROM wa_mensagens WHERE contato_id = ? AND wa_id IS NULL AND chave LIKE 'zapflow:%' AND de = ? AND texto = ?
      AND ABS(julianday(em) - julianday(?)) * 86400 <= 120 ORDER BY ABS(julianday(em) - julianday(?)) LIMIT 1`).get(c.id, m.minha ? "escritorio" : "contato", m.texto, m.em, m.em) as { id: number } | undefined;
    if (igual) { db.prepare(`UPDATE wa_mensagens SET wa_id = ? WHERE id = ?`).run(m.waId, igual.id); return null; }
    if (historico) {
      const id = Number(db.prepare(`INSERT INTO wa_mensagens (contato_id, wa_id, de, tipo, texto, arquivo_nome, mime, tamanho, segundos, situacao, por, em, historico, erro)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1, ?)`).run(c.id, m.waId, m.minha ? "escritorio" : "contato", m.tipo, m.texto, m.midia?.nome ?? null, m.midia?.mime ?? null,
        m.midia?.tamanho ?? null, m.midia?.segundos ?? null, m.minha ? "enviada" : "recebida", m.minha ? "celular" : null, m.em, m.midia ? SEM_MIDIA : null).lastInsertRowid);
      db.prepare(`UPDATE wa_contatos SET ultima_em = MAX(COALESCE(ultima_em, ''), ?) WHERE id = ?`).run(m.em, c.id);
      return id;
    }
    const primeira = !c.ultima_em;
    const id = Number(db.prepare(`INSERT INTO wa_mensagens (contato_id, wa_id, de, tipo, texto, arquivo_nome, mime, tamanho, segundos, situacao, por, em)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`).run(c.id, m.waId, m.minha ? "escritorio" : "contato", m.tipo, m.texto, m.midia?.nome ?? null, m.midia?.mime ?? null,
      m.midia?.tamanho ?? null, m.midia?.segundos ?? null, m.minha ? "enviada" : "recebida", m.minha ? "celular" : null, m.em).lastInsertRowid);
    // mensagens antigas podem chegar fora de ordem (Central desligada): só a mais nova muda a espera
    const maisNova = !c.ultima_em || m.em >= c.ultima_em;
    if (m.minha) {
      if (maisNova) db.prepare(`UPDATE wa_contatos SET espera_desde = NULL, nao_lidas = 0, etapa = CASE WHEN etapa = 'novo' THEN 'conversa' ELSE etapa END WHERE id = ?`).run(c.id);
    } else {
      db.prepare(`UPDATE wa_contatos SET nao_lidas = nao_lidas + 1, espera_desde = CASE WHEN ? THEN COALESCE(espera_desde, ?) ELSE espera_desde END WHERE id = ?`).run(maisNova ? 1 : 0, m.em, c.id);
      const origem = primeira ? sugerirOrigem(m.texto, m.link ?? null) : null;
      if (origem) db.prepare(`UPDATE wa_contatos SET origem = COALESCE(origem, ?), tipo = CASE WHEN tipo = 'desconhecido' AND ? THEN 'novo' ELSE tipo END WHERE id = ?`)
        .run(origem, indiceClientes(db).doTelefone(c.telefone).length ? 0 : 1, c.id);
    }
    if (maisNova) db.prepare(`UPDATE wa_contatos SET ultima_em = ? WHERE id = ?`).run(m.em, c.id);
    return id;
  });
}

/** Histórico que o WhatsApp manda ao conectar: só os últimos dias, em uma transação por lote. Devolve quantas entraram. */
export function registrarHistorico(db: DB, ms: NovaMensagem[], dias = 30, agora = Date.now()): number {
  const corte = new Date(agora - dias * 86_400_000).toISOString();
  return transacao(db, () => {
    let n = 0;
    for (const m of ms) if (m.em >= corte) try { if (registrarMensagem(db, m, true)) n++; } catch (e) { console.error("[whatsapp] mensagem antiga ignorada:", (e as Error).message); }
    return n;
  });
}

export const guardarMidia = (db: DB, id: number, conteudo: Buffer) => db.prepare(`UPDATE wa_mensagens SET conteudo = ?, tamanho = ? WHERE id = ?`).run(conteudo, conteudo.length, id);
export const erroDaMidia = (db: DB, id: number, erro: string) => db.prepare(`UPDATE wa_mensagens SET erro = ? WHERE id = ?`).run(erro.slice(0, 200), id);

/** Confirmação do WhatsApp (entregue, lida). A situação só anda para a frente. */
export function atualizarSituacao(db: DB, waId: string, nova: "enviada" | "entregue" | "lida" | "falhou") {
  const antes = { enviada: "'enviando'", entregue: "'enviando','enviada'", lida: "'enviando','enviada','entregue'", falhou: "'enviando','enviada'" }[nova];
  db.prepare(`UPDATE wa_mensagens SET situacao = ? WHERE wa_id = ? AND de = 'escritorio' AND situacao IN (${antes})`).run(nova, waId);
}

/* ------------------------------ telas ------------------------------ */

export type Mensagem = {
  id: number; de: "contato" | "escritorio"; tipo: TipoMensagem; texto: string; arquivo_nome: string | null; mime: string | null; tamanho: number | null; segundos: number | null;
  tem_arquivo: number; arquivo_id: number | null; guardado: string | null; na_fila: number; historico: number; situacao: string; erro: string | null; por: string | null; em: string;
};
/** As últimas mensagens da conversa, da mais antiga para a mais nova. */
export function mensagens(db: DB, contatoId: number, limite = 80): Mensagem[] {
  return (db.prepare(`SELECT m.id, m.de, m.tipo, m.texto, m.arquivo_nome, m.mime, m.tamanho, m.segundos, m.conteudo IS NOT NULL AS tem_arquivo, m.arquivo_id, a.tipo AS guardado, a.status = 'conferir' AS na_fila, m.historico, m.situacao, m.erro, m.por, m.em
    FROM wa_mensagens m LEFT JOIN arquivos_recebidos a ON a.id = m.arquivo_id WHERE m.contato_id = ? ORDER BY m.em DESC, m.id DESC LIMIT ?`).all(contatoId, limite) as Mensagem[]).reverse();
}

export type LinhaConversa = Contato & { cliente: ClienteTel | null; titulo: string; previa: string; busca: string };
export type Filtro = "esperando" | "clientes" | "novos" | "todas";

export function conversas(db: DB): LinhaConversa[] {
  const ix = indiceClientes(db);
  const rs = db.prepare(`SELECT c.*, m.de AS u_de, m.tipo AS u_tipo, m.texto AS u_texto, m.arquivo_nome AS u_arq FROM wa_contatos c
    LEFT JOIN wa_mensagens m ON m.id = (SELECT id FROM wa_mensagens x WHERE x.contato_id = c.id ORDER BY x.em DESC, x.id DESC LIMIT 1)
    WHERE c.tipo <> 'ignorado' ORDER BY COALESCE(c.ultima_em, c.criado_em) DESC`).all() as (Contato & { u_de: string | null; u_tipo: string; u_texto: string; u_arq: string | null })[];
  return rs.map(({ u_de, u_tipo, u_texto, u_arq, ...c }) => {
    const cliente = ix.doContato(c);
    const corpo = !u_de ? "Conversa ainda sem mensagens" : u_tipo === "audio" ? "Áudio" : u_tipo === "imagem" ? `Foto${u_texto ? `: ${u_texto}` : ""}` : u_tipo === "arquivo" ? `Arquivo: ${u_arq ?? ""}` : u_texto;
    const titulo = c.nome ?? cliente?.nome ?? telefoneTela(c.telefone);
    return { ...c, cliente, titulo, previa: `${u_de === "escritorio" ? "Você: " : ""}${corpo}`.replace(/\s+/g, " ").slice(0, 120),
      busca: `${titulo} ${cliente?.nome ?? ""} ${c.telefone ?? ""}`.normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase() };
  });
}

export const noFiltro: Record<Filtro, (c: LinhaConversa) => boolean> = {
  esperando: (c) => Boolean(c.espera_desde), clientes: (c) => Boolean(c.cliente), novos: (c) => !c.cliente, todas: () => true,
};
export function buscar(l: LinhaConversa[], q: string): LinhaConversa[] {
  const t = q.normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase().trim(), d = soDigitos(q);
  return l.filter((c) => c.busca.includes(t) || (d.length >= 4 && (c.telefone ?? "").includes(d)));
}

/** Já tem conversa guardada ou está conectado: as telas que leem as conversas aparecem. */
export const usaWhatsApp = (db: DB) => Boolean(db.prepare(`SELECT 1 FROM wa_contatos UNION ALL SELECT 1 FROM wa_conexao WHERE ligada = 1 LIMIT 1`).get());
export const esperandoResposta = (db: DB) => (db.prepare(`SELECT COUNT(*) AS n FROM wa_contatos WHERE espera_desde IS NOT NULL AND tipo <> 'ignorado'`).get() as { n: number }).n;
export const ignorados = (db: DB) => db.prepare(`SELECT id, nome, telefone FROM wa_contatos WHERE tipo = 'ignorado' ORDER BY id DESC`).all() as Pick<Contato, "id" | "nome" | "telefone">[];

/* ------------------------------ ações da pessoa ------------------------------ */

export const marcarLida = (db: DB, id: number) => Number(db.prepare(`UPDATE wa_contatos SET nao_lidas = 0 WHERE id = ? AND nao_lidas > 0`).run(id).changes) > 0;
export const semResposta = (db: DB, id: number) => db.prepare(`UPDATE wa_contatos SET espera_desde = NULL, nao_lidas = 0 WHERE id = ?`).run(id);

export function ligarAoCliente(db: DB, id: number, clienteId: number) {
  if (!db.prepare(`SELECT 1 FROM clientes WHERE id = ?`).get(clienteId)) throw new Error("Cliente não encontrado.");
  db.prepare(`UPDATE wa_contatos SET tipo = 'cliente', cliente_id = ? WHERE id = ?`).run(clienteId, id);
}
export const virarNovoContato = (db: DB, id: number) => db.prepare(`UPDATE wa_contatos SET tipo = 'novo', cliente_id = NULL WHERE id = ?`).run(id);
export const ignorar = (db: DB, id: number) => db.prepare(`UPDATE wa_contatos SET tipo = 'ignorado', espera_desde = NULL, nao_lidas = 0 WHERE id = ?`).run(id);
export const voltarIgnorado = (db: DB, id: number) => db.prepare(`UPDATE wa_contatos SET tipo = 'desconhecido' WHERE id = ? AND tipo = 'ignorado'`).run(id);

export function salvarContato(db: DB, id: number, d: { nome: string; origem: string; interesse: string; etapa: string; anotacoes?: string; valor_centavos?: number }) {
  if (!(d.etapa in ETAPAS)) throw new Error("Etapa desconhecida.");
  transacao(db, () => {
    db.prepare(`UPDATE wa_contatos SET nome = ?, origem_canal = CASE WHEN origem IS ? THEN origem_canal END, origem = ?, interesse = ? WHERE id = ?`)
      .run(d.nome.trim().slice(0, 80) || null, d.origem.trim().slice(0, 40) || null, d.origem.trim().slice(0, 40) || null, d.interesse.trim().slice(0, 120) || null, id);
    if (d.anotacoes !== undefined) db.prepare(`UPDATE wa_contatos SET anotacoes = ? WHERE id = ?`).run(d.anotacoes.trim().slice(0, 2000) || null, id);
    if (d.valor_centavos !== undefined) db.prepare(`UPDATE wa_contatos SET valor_centavos = ? WHERE id = ?`).run(Math.max(0, Math.round(d.valor_centavos) || 0), id);
    porEtapa(db, id, d.etapa as Etapa);
  });
}
/** Troca a etapa e guarda quando fechou. */
function porEtapa(db: DB, id: number, etapa: Etapa) {
  db.prepare(`UPDATE wa_contatos SET fechado_em = CASE WHEN ? <> 'fechado' THEN NULL WHEN etapa = 'fechado' THEN COALESCE(fechado_em, ?) ELSE ? END, etapa = ? WHERE id = ?`)
    .run(etapa, new Date().toISOString(), new Date().toISOString(), etapa, id);
}
export function mudarEtapa(db: DB, id: number, etapa: string) {
  if (!(etapa in ETAPAS)) throw new Error("Etapa desconhecida.");
  porEtapa(db, id, etapa as Etapa);
  db.prepare(`UPDATE wa_contatos SET tipo = 'novo' WHERE id = ? AND tipo = 'desconhecido'`).run(id);
}
/** Virou cliente aqui (cadastro ou proposta assinada): liga o número e fecha a venda. */
export function virouCliente(db: DB, id: number, clienteId: number) {
  ligarAoCliente(db, id, clienteId);
  porEtapa(db, id, "fechado");
}

/** Abre a conversa com um telefone (nada é enviado). */
export function novaConversa(db: DB, d: { telefone: string; nome: string | null; clienteId: number | null }): number {
  const tel = telefoneWhatsApp(d.telefone);
  if (!tel) throw new Error("Telefone inválido: informe com DDD.");
  const c = acharContato(db, { telefone: tel, jid: "", lid: null, nome: d.nome });
  if (c.tipo === "ignorado") voltarIgnorado(db, c.id);
  if (d.clienteId) ligarAoCliente(db, c.id, d.clienteId); else if (c.tipo === "desconhecido" && !indiceClientes(db).doContato(c)) virarNovoContato(db, c.id);
  return c.id;
}

/** "Cadastrar como cliente": cria (ou acha pelo CPF/CNPJ) e já liga o número. Assinatura e obrigações se completam na ficha. */
export function cadastrarCliente(db: DB, id: number, d: { nome: string; documento: string }): { clienteId: number; novo: boolean } {
  const nome = d.nome.trim().slice(0, 120), aviso = avisoDocumento(d.documento);
  if (!nome) throw new Error("Informe o nome.");
  if (aviso) throw new Error(aviso);
  const doc = normalizarDocumento(d.documento) || null;
  return transacao(db, () => {
    const c = contato(db, id);
    if (!c) throw new Error("Contato não encontrado.");
    const ja = doc ? db.prepare(`SELECT id FROM clientes WHERE documento = ? ORDER BY ativo DESC, id LIMIT 1`).get(doc) as { id: number } | undefined : undefined;
    let clienteId = ja?.id;
    if (clienteId) db.prepare(`UPDATE clientes SET ativo = 1, telefone = COALESCE(telefone, ?) WHERE id = ?`).run(c.telefone ? telefoneTela(c.telefone) : null, clienteId);
    else {
      const sis = db.prepare(`SELECT id FROM sistemas WHERE area = 'escritorio' ORDER BY id LIMIT 1`).get() as { id: number } | undefined;
      clienteId = Number(db.prepare(`INSERT INTO clientes (nome, documento, telefone, sistema_origem_id) VALUES (?, ?, ?, ?)`).run(nome, doc, c.telefone ? telefoneTela(c.telefone) : null, sis?.id ?? null).lastInsertRowid);
      iniciarOnboarding(db, clienteId);
    }
    virouCliente(db, id, clienteId);
    return { clienteId, novo: !ja };
  });
}

/* ------------------------------ propostas (lead "wa:<id>") ------------------------------ */

export { contatoDoLead, leadDoContato };

/** A mensagem da proposta saiu pela conversa: o contato anda para "Proposta enviada". */
export function propostaEnviada(db: DB, lead: string | null) {
  const id = contatoDoLead(lead);
  if (id) db.prepare(`UPDATE wa_contatos SET etapa = 'proposta', tipo = CASE WHEN tipo = 'desconhecido' THEN 'novo' ELSE tipo END WHERE id = ?`).run(id);
}

export type PropostaDoContato = { id: number; plano: string; valor_centavos: number; ciclo: string; status: string; token_publico: string };
export function propostaDoContato(db: DB, id: number): PropostaDoContato | null {
  return (db.prepare(`SELECT id, plano, valor_centavos, ciclo, status, token_publico FROM propostas WHERE lead_zapflow = ? AND status <> 'cancelada' ORDER BY id DESC LIMIT 1`).get(leadDoContato(id)) as PropostaDoContato | undefined) ?? null;
}

/** Vendas em andamento: contatos novos (fora os que já eram clientes) por etapa. Fechados e perdidos: só os últimos 60 dias. */
export function vendasEmAndamento(db: DB, agora = Date.now()): (LinhaConversa & { proposta: PropostaDoContato | null; parado: number | null })[] {
  const corte = new Date(agora - 60 * 86_400_000).toISOString();
  return conversas(db).filter((c) => (c.tipo === "novo" || (c.tipo === "cliente" && c.etapa === "fechado"))
    && (!["fechado", "perdido"].includes(c.etapa) || (c.ultima_em ?? c.criado_em) >= corte)).map((c) => {
    const dias = c.ultima_em ? Math.floor((agora - Date.parse(c.ultima_em)) / 86_400_000) : 0;
    return { ...c, proposta: propostaDoContato(db, c.id), parado: !c.espera_desde && ["conversa", "proposta"].includes(c.etapa) && dias >= 3 ? dias : null };
  });
}
