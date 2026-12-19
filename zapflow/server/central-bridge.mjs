/**
 * Ponte ZapFlow -> Central do Escritório (CZ Sistemas).
 *
 * Expõe os dados financeiros do ZapFlow no contrato da Central (docs/INTEGRACAO.md na raiz do repo):
 *   GET /api/central/clientes      contatos que têm contrato ou lançamento de receita
 *   GET /api/central/assinaturas   contratos de cliente recorrentes (fin_contracts)
 *   GET /api/central/faturas       contas a receber (fin_entries income)
 *   GET /api/central/despesas      contas a pagar (fin_entries expense)
 *   GET /api/central/resumo        números do atendimento (contatos, conversas, funil, pedidos, agenda)
 *   GET /api/central/fechados      leads na etapa "fechado" do funil (a Central lista para cadastrar como cliente, à mão)
 *   GET /api/central/origens       origem de cada lead (canal, fonte, campanha), etapa e gasto com anúncios por canal
 *   GET /api/central/contato       resumo de um contato (por id, CPF/CNPJ ou telefone) para a ficha do cliente na Central
 *   GET /api/central/atividade     última mensagem do cliente e do escritório por contato (Clientes em risco)
 *   POST /api/central/enviar       envia UMA mensagem de texto que a pessoa conferiu e confirmou na Central (um clique = uma mensagem)
 *   GET  /api/central/arquivos     arquivos que os contatos mandaram pelo WhatsApp e a Central ainda não buscou (base64)
 *   POST /api/central/arquivos/recebidos  { ids } a Central confirma que guardou: o ZapFlow apaga o conteúdo
 *
 * Autenticação: Authorization: Bearer <CENTRAL_TOKEN> (variável de ambiente do ZapFlow).
 * Na Central: Integrações > ZapFlow > URL base = http://<host-do-zapflow>:4180/api , token = CENTRAL_TOKEN.
 */
import crypto from 'node:crypto';
import { ultimoStatusDoContato } from './meta-cloud.mjs';
import { db, getSetting, uid } from './db.mjs';
import { channelOf } from './tracking.mjs';

const AVULSO_ID = '_avulso';

export function centralTokenValido(req) {
  const esperado = String(process.env.CENTRAL_TOKEN || '');
  if (!esperado || !req.path.startsWith('/api/central/')) return false;
  const h = String(req.headers.authorization || '');
  const recebido = h.startsWith('Bearer ') ? h.slice(7).trim() : '';
  const a = Buffer.from(recebido);
  const b = Buffer.from(esperado);
  return a.length === b.length && crypto.timingSafeEqual(a, b);
}

const dia = (v) => (v ? String(v).slice(0, 10) : null);

function statusReceber(s) {
  if (s === 'paid') return 'paga';
  if (s === 'canceled' || s === 'refunded') return 'cancelada';
  return 'pendente'; // planned | pending | partial | overdue
}

function statusPagar(s) {
  if (s === 'paid') return 'paga';
  if (s === 'canceled' || s === 'refunded') return 'cancelada';
  return 'a_pagar';
}

const CICLO = { monthly: 'mensal', quarterly: 'trimestral', yearly: 'anual' };

function statusContrato(s) {
  if (s === 'active' || s === 'expiring') return 'ativa';
  if (s === 'draft') return 'suspensa';
  return 'cancelada'; // expired | canceled
}

function temColuna(tabela, coluna) {
  return db.prepare(`PRAGMA table_info(${tabela})`).all().some((c) => c.name === coluna);
}

export function listarClientes() {
  const email = temColuna('contacts', 'email') ? 'c.email' : "''";
  const doc = temColuna('contacts', 'doc') ? 'c.doc' : "''";
  const rows = db.prepare(`
    SELECT c.id, c.name, c.phone, ${email} AS email, ${doc} AS doc
    FROM contacts c
    WHERE c.id IN (SELECT contact_id FROM fin_contracts WHERE contact_id IS NOT NULL AND kind = 'client')
       OR c.id IN (SELECT contact_id FROM fin_entries WHERE contact_id IS NOT NULL AND entry_type = 'income')
  `).all();
  const clientes = rows.map((r) => ({
    id: r.id, nome: r.name, telefone: r.phone || null, email: r.email || null, documento: r.doc || null, ativo: true,
  }));
  const temAvulso = db.prepare(`SELECT 1 FROM fin_entries WHERE entry_type = 'income' AND contact_id IS NULL LIMIT 1`).get();
  if (temAvulso) clientes.push({ id: AVULSO_ID, nome: 'Vendas avulsas (ZapFlow)', ativo: true });
  return clientes;
}

export function listarAssinaturas() {
  return db.prepare(`
    SELECT * FROM fin_contracts
    WHERE kind = 'client' AND contact_id IS NOT NULL AND recurring_cents > 0
      AND periodicity IN ('monthly', 'quarterly', 'yearly')
  `).all().map((c) => ({
    id: c.id,
    cliente_id: c.contact_id,
    plano: c.title,
    valor_centavos: c.recurring_cents,
    ciclo: CICLO[c.periodicity],
    dia_vencimento: c.due_day || 10,
    inicio: dia(c.start_date),
    fim: dia(c.end_date) || null,
    status: statusContrato(c.status),
  }));
}

export function listarFaturas() {
  return db.prepare(`
    SELECT e.*, (SELECT method FROM fin_entry_payments p WHERE p.entry_id = e.id AND p.kind = 'payment'
                 ORDER BY p.paid_at DESC LIMIT 1) AS metodo
    FROM fin_entries e WHERE e.entry_type = 'income'
  `).all().map((e) => ({
    id: e.id,
    cliente_id: e.contact_id || AVULSO_ID,
    assinatura_id: e.contract_id || null,
    descricao: e.title,
    competencia: String(e.competence_date || e.due_date).slice(0, 7),
    valor_centavos: Math.max(0, e.amount_cents - (e.discount_cents || 0) - (e.refunded_cents || 0)),
    vencimento: dia(e.due_date),
    status: statusReceber(e.status),
    pago_em: e.status === 'paid' ? dia(e.paid_at) : null,
    forma_pagamento: e.metodo || null,
  }));
}

export function listarDespesas() {
  return db.prepare(`
    SELECT e.*, s.name AS fornecedor FROM fin_entries e
    LEFT JOIN suppliers s ON s.id = e.supplier_id
    WHERE e.entry_type = 'expense'
  `).all().map((e) => ({
    id: e.id,
    descricao: e.title,
    categoria: e.category_name || 'Outros',
    fornecedor: e.fornecedor || null,
    competencia: String(e.competence_date || e.due_date).slice(0, 7),
    valor_centavos: Math.max(0, e.amount_cents - (e.discount_cents || 0) + (e.fee_cents || 0)),
    vencimento: dia(e.due_date),
    status: statusPagar(e.status),
    pago_em: e.status === 'paid' ? dia(e.paid_at) : null,
  }));
}

/** Números do atendimento para o Dashboard ZapFlow da Central. Só contagens: nenhum texto de mensagem sai daqui. */
export function resumoAtendimento() {
  const agora = new Date();
  const dias = (n) => new Date(agora.getTime() - n * 86400000).toISOString();
  const um = (sql, ...a) => { try { return db.prepare(sql).get(...a) ?? {}; } catch { return {}; } };
  const varios = (sql, ...a) => { try { return db.prepare(sql).all(...a); } catch { return []; } };
  const contatos = um(`SELECT COUNT(*) AS total,
      SUM(CASE WHEN created_at >= ? THEN 1 ELSE 0 END) AS novos_30d,
      SUM(CASE WHEN last_message_at >= ? THEN 1 ELSE 0 END) AS ativos_7d FROM contacts`, dias(30), dias(7));
  const msg = um(`SELECT SUM(CASE WHEN sender = 'client' THEN 1 ELSE 0 END) AS recebidas,
      SUM(CASE WHEN sender IN ('ai','human') THEN 1 ELSE 0 END) AS enviadas,
      SUM(CASE WHEN sender = 'ai' THEN 1 ELSE 0 END) AS pela_ia FROM messages WHERE created_at >= ?`, dias(30));
  const porDia = varios(`SELECT substr(created_at,1,10) AS dia, COUNT(*) AS q FROM messages WHERE created_at >= ? AND sender = 'client' GROUP BY 1 ORDER BY 1`, dias(14));
  const etapas = getSetting('commercial_stages', []) || [];
  const contagem = Object.fromEntries(varios(`SELECT stage, COUNT(*) AS q, COALESCE(SUM(deal_value),0) AS v FROM contacts GROUP BY stage`).map((r) => [r.stage, r]));
  const funil = etapas.map((e) => ({ id: e.id, nome: e.label, quantidade: Number(contagem[e.id]?.q || 0), valor_centavos: Math.round(Number(contagem[e.id]?.v || 0) * 100) }));
  const pedidos = um(`SELECT SUM(CASE WHEN op_stage != 'concluido' THEN 1 ELSE 0 END) AS abertos,
      SUM(CASE WHEN created_at >= ? THEN 1 ELSE 0 END) AS ultimos_30d,
      COALESCE(SUM(CASE WHEN created_at >= ? THEN total_amount ELSE 0 END),0) AS valor_30d FROM orders`, dias(30), dias(30));
  const agenda = varios(`SELECT m.title AS titulo, m.scheduled_at AS quando, c.name AS contato FROM meetings m
      LEFT JOIN contacts c ON c.id = m.contact_id WHERE m.status = 'scheduled' AND m.scheduled_at >= ? ORDER BY m.scheduled_at LIMIT 6`, agora.toISOString());
  return {
    atualizado_em: agora.toISOString(),
    contatos: { total: Number(contatos.total || 0), novos_30d: Number(contatos.novos_30d || 0), ativos_7d: Number(contatos.ativos_7d || 0) },
    mensagens_30d: { recebidas: Number(msg.recebidas || 0), enviadas: Number(msg.enviadas || 0), pela_ia: Number(msg.pela_ia || 0) },
    recebidas_por_dia: porDia.map((r) => ({ dia: r.dia, quantidade: Number(r.q) })),
    funil,
    pedidos: { abertos: Number(pedidos.abertos || 0), ultimos_30d: Number(pedidos.ultimos_30d || 0), valor_30d_centavos: Math.round(Number(pedidos.valor_30d || 0) * 100) },
    agenda,
  };
}

/** Leads na etapa "Fechado" do funil comercial, com o que ajuda a cadastrar o cliente na Central. */
export function listarFechados() {
  const col = (c) => (temColuna('contacts', c) ? `c.${c}` : "''");
  const rows = db.prepare(`
    SELECT c.id, c.name, c.phone, ${col('email')} AS email, ${col('doc')} AS doc, ${col('city')} AS city, ${col('notes')} AS notes,
           c.deal_value, c.dossier_json, c.created_at,
           (SELECT MAX(h.created_at) FROM kanban_history h WHERE h.entity_id = c.id AND h.to_stage = 'fechado') AS fechado_em,
           (SELECT p.amount FROM proposals p WHERE p.contact_id = c.id ORDER BY (p.status = 'accepted') DESC, p.created_at DESC LIMIT 1) AS proposta_valor,
           (SELECT p.title FROM proposals p WHERE p.contact_id = c.id ORDER BY (p.status = 'accepted') DESC, p.created_at DESC LIMIT 1) AS proposta_titulo
    FROM contacts c WHERE c.stage = 'fechado'
    ORDER BY COALESCE(fechado_em, c.created_at) DESC
  `).all();
  return rows.map((r) => {
    let dossie = {};
    try { dossie = JSON.parse(r.dossier_json || '{}'); } catch { /* dossiê inválido: ignora */ }
    const valor = Number(r.proposta_valor || r.deal_value || 0);
    return {
      id: r.id, nome: r.name, telefone: r.phone || null, email: r.email || null, documento: r.doc || null,
      cidade: r.city || null, observacao: r.notes || dossie.summary || dossie.pain || null,
      valor_centavos: Math.round(valor * 100), proposta: r.proposta_titulo || null,
      fechado_em: dia(r.fechado_em) || dia(r.created_at),
    };
  });
}

const CANAL_PROVEDOR = { google_ads: 'google_ads', meta_ads: 'meta_ads', tiktok_ads: 'tiktok' };

/**
 * Origem de cada lead (primeiro toque gravado no contato) e o gasto com anúncios por canal, a partir de `de` (AAAA-MM-DD).
 * Só leitura. O gasto vem das métricas de campanha importadas/lançadas no Rastreamento.
 */
export function listarOrigens(de = null) {
  const desde = /^\d{4}-\d{2}-\d{2}$/.test(String(de || '')) ? String(de) : '0000-00-00';
  const col = (c) => (temColuna('contacts', c) ? `c.${c}` : "''");
  const leads = db.prepare(`
    SELECT c.id, c.stage, c.deal_value, c.created_at, ${col('origin_source')} AS source, ${col('origin_medium')} AS medium,
           ${col('origin_campaign')} AS campaign, ${col('origin_gclid')} AS gclid, ${col('origin_ref')} AS ref,
           (SELECT MAX(h.created_at) FROM kanban_history h WHERE h.entity_id = c.id AND h.to_stage = 'fechado') AS fechado_em
    FROM contacts c WHERE substr(c.created_at, 1, 10) >= ?
  `).all(desde).map((r) => ({
    id: r.id,
    canal: channelOf({ source: r.source, medium: r.medium, gclid: r.gclid }),
    fonte: r.source || null, meio: r.medium || null, campanha: r.campaign || null,
    etapa: r.stage, criado_em: dia(r.created_at), fechado_em: dia(r.fechado_em),
    valor_centavos: Math.round(Number(r.deal_value || 0) * 100),
  }));

  const gastos = {};
  try {
    const rows = db.prepare(`
      SELECT ca.provider, ca.utm_source, ca.utm_medium, COALESCE(SUM(m.spend), 0) AS spend
      FROM campaign_metrics m JOIN campaigns ca ON ca.id = m.campaign_id
      WHERE m.metric_date >= ? GROUP BY ca.id`).all(desde);
    for (const r of rows) {
      const canal = CANAL_PROVEDOR[r.provider] || channelOf({ source: r.utm_source || r.provider, medium: r.utm_medium });
      gastos[canal] = (gastos[canal] || 0) + Math.round(Number(r.spend || 0) * 100);
    }
  } catch { /* sem módulo de campanhas: sem gasto */ }

  return { leads, gastos: Object.entries(gastos).map(([canal, centavos]) => ({ canal, gasto_centavos: centavos })) };
}

/**
 * Resumo de um contato para a ficha única do cliente na Central. Procura pelo id do contato, depois pelo CPF/CNPJ
 * e por fim pelo telefone (últimos 8 dígitos). Só leitura.
 */
export function resumoContato({ id = '', doc = '', tel = '' } = {}) {
  const col = (c) => (temColuna('contacts', c) ? `c.${c}` : "''");
  const sel = `SELECT c.id, c.name, c.phone, c.stage, c.deal_value, c.last_message_at, c.created_at,
    ${col('origin_source')} AS source, ${col('origin_medium')} AS medium, ${col('origin_campaign')} AS campaign, ${col('origin_gclid')} AS gclid,
    ${col('doc')} AS doc FROM contacts c`;
  let c = id ? db.prepare(`${sel} WHERE c.id = ?`).get(String(id)) : null;
  const d = String(doc || '').toUpperCase().replace(/[^0-9A-Z]/g, '');
  if (!c && d.length >= 11 && temColuna('contacts', 'doc')) {
    c = db.prepare(`${sel} WHERE upper(replace(replace(replace(replace(c.doc, '.', ''), '-', ''), '/', ''), ' ', '')) = ? ORDER BY c.last_message_at DESC LIMIT 1`).get(d);
  }
  const t = String(tel || '').replace(/\D/g, '').slice(-8);
  if (!c && t.length === 8) {
    c = db.prepare(`${sel} WHERE substr(replace(replace(replace(replace(replace(c.phone, '+', ''), ' ', ''), '-', ''), '(', ''), ')', ''), -8) = ? ORDER BY c.last_message_at DESC LIMIT 1`).get(t);
  }
  if (!c) return null;
  const etapas = getSetting('commercial_stages', []) || [];
  const msgs = db.prepare(`SELECT COUNT(*) AS total, SUM(CASE WHEN sender = 'client' THEN 1 ELSE 0 END) AS recebidas FROM messages WHERE contact_id = ?`).get(c.id);
  const ultima = db.prepare(`SELECT sender, body, created_at FROM messages WHERE contact_id = ? ORDER BY created_at DESC LIMIT 1`).get(c.id);
  const agenda = db.prepare(`SELECT title, scheduled_at, status FROM meetings WHERE contact_id = ? ORDER BY scheduled_at DESC LIMIT 5`).all(c.id);
  const propostas = db.prepare(`SELECT title, amount, status, created_at FROM proposals WHERE contact_id = ? ORDER BY created_at DESC LIMIT 5`).all(c.id);
  return {
    id: c.id, nome: c.name, telefone: c.phone || null,
    etapa: c.stage, etapa_nome: (etapas.find((e) => e.id === c.stage) || {}).label || c.stage,
    canal: channelOf({ source: c.source, medium: c.medium, gclid: c.gclid }), campanha: c.campaign || null,
    criado_em: dia(c.created_at), ultima_mensagem_em: c.last_message_at || (ultima ? ultima.created_at : null),
    mensagens: Number(msgs?.total || 0), recebidas: Number(msgs?.recebidas || 0),
    ultima_mensagem: ultima ? { de: ultima.sender === 'client' ? 'cliente' : 'escritório', texto: String(ultima.body || '').slice(0, 280), em: ultima.created_at } : null,
    ultima_entrega: c.phone ? ultimoStatusDoContato(c.phone) : null,
    agenda: agenda.map((m) => ({ titulo: m.title, quando: m.scheduled_at, status: m.status })),
    propostas: propostas.map((p) => ({ titulo: p.title, valor_centavos: Math.round(Number(p.amount || 0) * 100), status: p.status, em: dia(p.created_at) })),
  };
}

/**
 * Atividade de conversa de todos os contatos (para "Clientes em risco" na Central): quando o cliente escreveu
 * pela última vez, quando o escritório escreveu e quantas mensagens do escritório estão sem resposta. Só leitura.
 */
export function listarAtividade() {
  const doc = temColuna('contacts', 'doc') ? 'c.doc' : "''";
  return db.prepare(`
    SELECT c.id, ${doc} AS doc, c.phone,
      (SELECT MAX(m.created_at) FROM messages m WHERE m.contact_id = c.id AND m.sender = 'client') AS ultima_recebida_em,
      (SELECT MAX(m.created_at) FROM messages m WHERE m.contact_id = c.id AND m.sender != 'client') AS ultima_enviada_em
    FROM contacts c WHERE EXISTS (SELECT 1 FROM messages m WHERE m.contact_id = c.id)`).all().map((r) => {
    const semResposta = db.prepare(`SELECT COUNT(*) AS n FROM messages WHERE contact_id = ? AND sender != 'client' AND created_at > COALESCE(?, '')`)
      .get(r.id, r.ultima_recebida_em).n;
    return {
      id: r.id, documento: String(r.doc || '').toUpperCase().replace(/[^0-9A-Z]/g, '') || null, telefone: String(r.phone || '').replace(/\D/g, '') || null,
      ultima_recebida_em: r.ultima_recebida_em || null, ultima_enviada_em: r.ultima_enviada_em || null, sem_resposta: Number(semResposta || 0),
    };
  });
}

/* ------------------------------------------------------------------ */
/* Envio de UMA mensagem confirmada pela pessoa na Central             */
/* ------------------------------------------------------------------ */

const enviadasRecentes = new Map(); // chave -> instante (evita enviar duas vezes no clique duplo ou numa repetição)
const JANELA_CHAVE_MS = 10 * 60 * 1000;

/**
 * Envia um texto para um contato (procurado por id, CPF/CNPJ ou telefone) ou, se não houver contato, para o telefone.
 * Nunca é chamado por agenda: só pela rota abaixo, que a Central usa depois do "Enviar" na janela de confirmação.
 * A mensagem fica na conversa do contato como enviada por "Central do Escritório".
 */
export async function enviarPelaCentral({ contato = '', doc = '', tel = '', texto = '', chave = '', tipo = '', dados = null } = {}, enviar) {
  const t = String(texto || '').trim();
  if (!t) return { status: 400, error: 'Mensagem vazia.' };
  if (t.length > 4096) return { status: 400, error: 'Mensagem longa demais (máximo de 4096 caracteres).' };
  const k = String(chave || '').slice(0, 80);
  const agora = Date.now();
  for (const [kk, em] of enviadasRecentes) if (agora - em > JANELA_CHAVE_MS) enviadasRecentes.delete(kk);
  if (k && enviadasRecentes.has(k)) return { status: 409, error: 'Esta mensagem já foi enviada.' };

  const c = resumoContato({ id: contato, doc, tel });
  const telefone = String((c && c.telefone) || tel || '').replace(/\D/g, '');
  if (telefone.length < 10) return { status: 400, error: 'Contato sem telefone válido no ZapFlow.' };

  if (k) enviadasRecentes.set(k, agora);
  const wa = await enviar(telefone, t, { tipo: tipoValido(tipo), dados: dadosDoEnvio(dados, c) });
  if (!wa || !(wa.sent || wa.sentViaWhatsApp)) {
    if (k) enviadasRecentes.delete(k); // falhou: pode tentar de novo
    return { status: 502, error: (wa && wa.reason) || 'O WhatsApp não confirmou o envio.' };
  }
  if (c) {
    const now = new Date().toISOString();
    db.prepare('INSERT INTO messages (id, contact_id, sender, agent_name, body, meta_json, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)').run(
      uid('msg'), c.id, 'human', 'Central do Escritório', t, JSON.stringify(wa), now
    );
    db.prepare('UPDATE contacts SET last_message_at = ? WHERE id = ?').run(now, c.id);
  }
  return { status: 200, ok: true, contato: c ? c.id : null, provider: wa.provider || null };
}

const TIPOS_ARQUIVO = { 'application/pdf': '.pdf' };
const TIPOS_ENVIO = ['cobranca', 'boleto', 'nota', 'guia', 'documentos', 'proposta', 'satisfacao', 'geral'];
const CAMPOS_DADOS = ['nome', 'escritorio', 'competencia', 'valor', 'vencimento', 'link'];

/** Tipo de envio (para escolher o modelo da Meta fora da janela de 24 h). */
function tipoValido(t) {
  return TIPOS_ENVIO.includes(String(t)) ? String(t) : 'geral';
}

/** Dados para as variáveis do modelo: só campos conhecidos, texto curto. O nome do contato completa se faltar. */
function dadosDoEnvio(dados, contato) {
  const out = {};
  const d = dados && typeof dados === 'object' ? dados : {};
  for (const k of CAMPOS_DADOS) if (d[k] !== undefined && d[k] !== null && String(d[k]).trim()) out[k] = String(d[k]).trim().slice(0, 300);
  if (!out.nome && contato?.nome) out.nome = contato.nome;
  return out;
}
const MAX_ARQUIVO = 5 * 1024 * 1024;

/**
 * Envia UM arquivo (só PDF) com a mensagem como legenda, para o contato confirmado na Central.
 * Mesmas regras do texto: só pela rota abaixo, depois do "Enviar" na janela de confirmação; chave contra envio duplicado.
 */
export async function enviarArquivoPelaCentral({ contato = '', doc = '', tel = '', texto = '', chave = '', arquivo = null, tipo: tipoEnvio = '', dados = null } = {}, enviarArquivo) {
  const t = String(texto || '').trim();
  if (t.length > 1024) return { status: 400, error: 'Legenda longa demais para acompanhar um arquivo (máximo de 1024 caracteres).' };
  const a = arquivo || {};
  const tipo = String(a.tipo || '');
  if (!TIPOS_ARQUIVO[tipo]) return { status: 400, error: 'Só é possível enviar PDF.' };
  const buf = Buffer.from(String(a.base64 || ''), 'base64');
  if (!buf.length) return { status: 400, error: 'Arquivo vazio.' };
  if (buf.length > MAX_ARQUIVO) return { status: 400, error: 'Arquivo grande demais (máximo de 5 MB).' };
  if (buf.subarray(0, 5).toString('latin1') !== '%PDF-') return { status: 400, error: 'O arquivo não é um PDF.' };
  let nome = String(a.nome || 'documento').replace(/[^\w.\- ]+/g, '').trim().slice(0, 80) || 'documento';
  if (!nome.toLowerCase().endsWith(TIPOS_ARQUIVO[tipo])) nome += TIPOS_ARQUIVO[tipo];

  const k = String(chave || '').slice(0, 80);
  const agora = Date.now();
  for (const [kk, em] of enviadasRecentes) if (agora - em > JANELA_CHAVE_MS) enviadasRecentes.delete(kk);
  if (k && enviadasRecentes.has(k)) return { status: 409, error: 'Esta mensagem já foi enviada.' };

  const c = resumoContato({ id: contato, doc, tel });
  const telefone = String((c && c.telefone) || tel || '').replace(/\D/g, '');
  if (telefone.length < 10) return { status: 400, error: 'Contato sem telefone válido no ZapFlow.' };

  if (k) enviadasRecentes.set(k, agora);
  const wa = await enviarArquivo(telefone, buf, { fileName: nome, mimetype: tipo, caption: t, tipo: tipoValido(tipoEnvio), dados: dadosDoEnvio(dados, c) });
  if (!wa || !(wa.sent || wa.sentViaWhatsApp)) {
    if (k) enviadasRecentes.delete(k);
    return { status: 502, error: (wa && wa.reason) || 'O WhatsApp não confirmou o envio.' };
  }
  if (c) {
    const now = new Date().toISOString();
    const corpo = t ? `📎 ${nome}\n${t}` : `📎 ${nome}`;
    db.prepare('INSERT INTO messages (id, contact_id, sender, agent_name, body, meta_json, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)').run(
      uid('msg'), c.id, 'human', 'Central do Escritório', corpo, JSON.stringify({ ...wa, arquivo: nome }), now
    );
    db.prepare('UPDATE contacts SET last_message_at = ? WHERE id = ?').run(now, c.id);
  }
  return { status: 200, ok: true, contato: c ? c.id : null, provider: wa.provider || null };
}

/* ---------------- Arquivos recebidos pelo WhatsApp ---------------- */

export const LIMITE_ARQUIVO = 5 * 1024 * 1024;
const TIPOS_ACEITOS = /^(application\/pdf|application\/xml|text\/xml|text\/plain|text\/csv|application\/vnd\.ms-excel|application\/vnd\.openxmlformats-officedocument\.spreadsheetml\.sheet|application\/x-ofx|application\/ofx|application\/octet-stream|image\/(jpeg|png))$/i;

/** Guarda um arquivo recebido de um contato (PDF, XML, OFX, CSV, planilha ou foto) até a Central buscar. Nada é processado aqui. */
export function guardarArquivoRecebido({ phone, nome, mime, dados, legenda }) {
  const buf = Buffer.isBuffer(dados) ? dados : Buffer.from(dados || []);
  if (!buf.length) return { ok: false, motivo: 'vazio' };
  if (buf.length > LIMITE_ARQUIVO) return { ok: false, motivo: 'maior que 5 MB' };
  const tipo = String(mime || 'application/octet-stream').split(';')[0].trim();
  if (!TIPOS_ACEITOS.test(tipo)) return { ok: false, motivo: `tipo não aceito (${tipo})` };
  const id = uid('arq');
  const limpo = String(nome || 'arquivo').replace(/[^\w .()\-À-ÿ]/g, '_').slice(0, 120) || 'arquivo';
  db.prepare('INSERT INTO central_arquivos (id, phone, nome, mime, dados, tamanho, legenda, recebido_em) VALUES (?, ?, ?, ?, ?, ?, ?, ?)')
    .run(id, String(phone || '').replace(/\D/g, ''), limpo, tipo, buf, buf.length, legenda ? String(legenda).slice(0, 500) : null, new Date().toISOString());
  return { ok: true, id };
}

/** Até 20 arquivos ainda não entregues, mais antigos primeiro (cabe em uma resposta de até ~100 MB em base64 no pior caso). */
export function listarArquivosRecebidos() {
  const tel = "substr(replace(replace(replace(replace(replace(c.phone, '+', ''), ' ', ''), '-', ''), '(', ''), ')', ''), -8)";
  const doc = temColuna('contacts', 'doc') ? 'c.doc' : 'NULL';
  const contato = db.prepare(`SELECT c.id, c.name, ${doc} AS doc FROM contacts c WHERE ${tel} = ? ORDER BY c.last_message_at DESC LIMIT 1`);
  return db.prepare('SELECT id, phone, nome, mime, dados, legenda, recebido_em FROM central_arquivos WHERE entregue_em IS NULL AND dados IS NOT NULL ORDER BY recebido_em LIMIT 20').all()
    .map((r) => {
      const c = String(r.phone || '').length >= 8 ? contato.get(String(r.phone).slice(-8)) : null;
      const d = String(c?.doc || '').toUpperCase().replace(/[^0-9A-Z]/g, '');
      return { id: r.id, telefone: r.phone, nome: r.nome, mime: r.mime, base64: Buffer.from(r.dados).toString('base64'), legenda: r.legenda, recebido_em: r.recebido_em,
        contato: c?.id || null, contato_nome: c?.name || null, documento: d.length === 11 || d.length === 14 ? d : null };
    });
}

/** A Central guardou: apaga o conteúdo (fica só o registro de que chegou). */
export function marcarArquivosEntregues(ids) {
  const lista = Array.isArray(ids) ? ids.map(String).slice(0, 100) : [];
  const st = db.prepare('UPDATE central_arquivos SET entregue_em = ?, dados = NULL WHERE id = ? AND entregue_em IS NULL');
  let n = 0;
  const agora = new Date().toISOString();
  for (const id of lista) n += Number(st.run(agora, id).changes);
  return n;
}

/**
 * Pedidos padrão dos clientes (C5, autoatendimento em modo sugestão): mensagens recebidas que parecem pedir
 * 2ª via do boleto, guia, documentos que faltam, certidão ou informe de rendimentos. Só leitura: o ZapFlow
 * não responde nada por isso. A Central sugere a resposta e você aprova lá.
 */
export const PEDIDO_PADRAO = /boleto|segunda via|2[ªa]?\s*via|\bguia|\bdas\b|\bdarf\b|imposto|documento|certid|\bcnd\b|informe|rendimento/i;

export function listarPedidos(desde) {
  const inicio = typeof desde === 'string' && !Number.isNaN(Date.parse(desde)) ? new Date(desde).toISOString() : new Date(Date.now() - 7 * 86400000).toISOString();
  const doc = temColuna('contacts', 'doc') ? 'c.doc' : 'NULL';
  return db.prepare(`SELECT m.id, m.body, m.created_at, c.id AS contato, c.name, c.phone, ${doc} AS doc FROM messages m JOIN contacts c ON c.id = m.contact_id
      WHERE m.sender = 'client' AND m.created_at > ? ORDER BY m.created_at LIMIT 500`).all(inicio)
    .filter((r) => PEDIDO_PADRAO.test(String(r.body || '')) && String(r.body).length <= 1000)
    .slice(0, 50)
    .map((r) => {
      const d = String(r.doc || '').toUpperCase().replace(/[^0-9A-Z]/g, '');
      return { id: r.id, texto: String(r.body), recebido_em: r.created_at, contato: r.contato, contato_nome: r.name || null,
        telefone: String(r.phone || '').replace(/\D/g, '') || null, documento: d.length === 11 || d.length === 14 ? d : null };
    });
}

export function registerCentralBridgeRoutes(app, { enviar, enviarArquivo } = {}) {
  app.get('/api/central/pedidos', (req, res) => res.json({ data: listarPedidos(req.query?.desde) }));
  app.get('/api/central/arquivos', (_req, res) => res.json({ data: listarArquivosRecebidos() }));
  app.post('/api/central/arquivos/recebidos', (req, res) => res.json({ ok: true, entregues: marcarArquivosEntregues(req.body?.ids) }));
  if (enviarArquivo) {
    app.post('/api/central/enviar-arquivo', async (req, res) => {
      const b = req.body || {};
      const r = await enviarArquivoPelaCentral({ contato: b.contato, doc: b.documento, tel: b.telefone, texto: b.texto, chave: b.chave, arquivo: b.arquivo, tipo: b.tipo, dados: b.dados }, enviarArquivo);
      const { status, ...resto } = r;
      res.status(status).json(resto);
    });
  }
  if (enviar) {
    app.post('/api/central/enviar', async (req, res) => {
      const b = req.body || {};
      const r = await enviarPelaCentral({ contato: b.contato, doc: b.documento, tel: b.telefone, texto: b.texto, chave: b.chave, tipo: b.tipo, dados: b.dados }, enviar);
      const { status, ...resto } = r;
      res.status(status).json(resto);
    });
  }
  app.get('/api/central/atividade', (_req, res) => res.json({ data: listarAtividade() }));
  app.get('/api/central/contato', (req, res) => {
    const r = resumoContato({ id: req.query.id, doc: req.query.doc, tel: req.query.tel });
    if (!r) return res.status(404).json({ error: 'Contato não encontrado no ZapFlow.' });
    res.json({ data: r });
  });
  app.get('/api/central/origens', (req, res) => res.json({ data: listarOrigens(req.query.de) }));
  app.get('/api/central/resumo', (_req, res) => res.json(resumoAtendimento()));
  const rotas = { clientes: listarClientes, assinaturas: listarAssinaturas, faturas: listarFaturas, despesas: listarDespesas, fechados: listarFechados };
  for (const [nome, fn] of Object.entries(rotas)) {
    app.get(`/api/central/${nome}`, (_req, res) => res.json({ data: fn() }));
  }
}
