/**
 * API oficial do WhatsApp (Meta Cloud API) — envio por texto, modelo (template) e PDF; status real; webhook completo
 * (mensagens, mídia, status de entrega, ecos do celular, histórico e contatos da coexistência).
 *
 * Endpoints e campos conferidos na documentação oficial (developers.facebook.com/documentation/business-messaging/whatsapp),
 * lida em 13/12/2026: Messages API, Media Upload/Media API, message_templates, smb_app_data, subscribed_apps,
 * oauth/access_token, webhooks messages/statuses/smb_message_echoes/history/smb_app_state_sync/account_update.
 *
 * Segredos (token, App Secret) só saem daqui para a Meta, no cabeçalho Authorization. Nunca vão para log nem para a tela.
 * Nada é enviado sozinho: as funções de envio só são chamadas depois de um clique (Central ou conversa do ZapFlow).
 */
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { db, getSetting, setSetting, uid } from './db.mjs';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const DATA_DIR = path.resolve(process.env.ZAPFLOW_DATA_DIR || path.resolve(__dirname, '..', 'data'));
export const MIDIA_DIR = path.join(DATA_DIR, 'midia');

/** Versão da Graph API usada nos exemplos atuais da documentação. */
export const VERSAO_GRAPH = 'v27.0';
const JANELA_MS = 24 * 60 * 60 * 1000;

db.exec(`
  CREATE TABLE IF NOT EXISTS meta_janela (
    chave TEXT PRIMARY KEY,           -- DDD + 8 últimos dígitos
    ultima_recebida_em TEXT NOT NULL
  );
  CREATE TABLE IF NOT EXISTS meta_status (
    message_id TEXT PRIMARY KEY,
    chave TEXT NOT NULL,
    status TEXT NOT NULL,             -- enviando | sent | delivered | read | failed
    erro TEXT,
    atualizado_em TEXT NOT NULL
  );
  CREATE INDEX IF NOT EXISTS meta_status_chave ON meta_status (chave, atualizado_em);
`);

export function base() {
  return String(process.env.META_GRAPH_URL || 'https://graph.facebook.com').replace(/\/+$/, '');
}

function digitos(v) {
  return String(v || '').replace(/\D/g, '');
}

/** Chave do contato independente do 9º dígito e do +55: DDD + 8 últimos dígitos. */
export function chaveTelefone(tel) {
  let d = digitos(tel);
  if (d.length >= 12 && d.startsWith('55')) d = d.slice(2);
  if (d.length < 10) return d;
  return d.slice(0, 2) + d.slice(-8);
}

/* ------------------------------------------------------------------ */
/* Chamadas à Graph API                                                */
/* ------------------------------------------------------------------ */

export async function graph(caminho, { token = '', method = 'GET', json, form, query, timeout = 20000 } = {}) {
  const url = new URL(`${base()}/${VERSAO_GRAPH}/${String(caminho).replace(/^\/+/, '')}`);
  for (const [k, v] of Object.entries(query || {})) if (v !== undefined && v !== null) url.searchParams.set(k, String(v));
  const headers = {};
  if (token) headers.Authorization = `Bearer ${token}`;
  let body;
  if (json !== undefined) { headers['Content-Type'] = 'application/json'; body = JSON.stringify(json); }
  else if (form) body = form;
  let resp;
  try {
    resp = await fetch(url, { method, headers, body, signal: AbortSignal.timeout(timeout) });
  } catch (e) {
    return { ok: false, status: 0, json: {}, erro: { code: 0, message: 'Sem resposta da Meta (rede ou tempo esgotado).' } };
  }
  const j = await resp.json().catch(() => ({}));
  if (!resp.ok || j?.error) {
    const e = j?.error || {};
    return { ok: false, status: resp.status, json: j, erro: { code: Number(e.code || 0), subcode: e.error_subcode, message: String(e.message || `HTTP ${resp.status}`) } };
  }
  return { ok: true, status: resp.status, json: j };
}

/** Texto claro para os erros mais comuns (códigos da tabela oficial de erros). */
export function explicarErro(erro, contexto = {}) {
  const code = Number(erro?.code || 0);
  const rotulo = contexto.rotulo || 'este envio';
  switch (code) {
    case 190: return 'O token da Meta venceu ou é inválido. Conecte o WhatsApp oficial de novo em Conexões.';
    case 131047: return `Fora da janela de 24 h: precisa de um modelo (template) aprovado para ${rotulo}. Escolha em ZapFlow › Conexões › Modelos da Meta.`;
    case 132001: return `O modelo escolhido para ${rotulo} não existe neste idioma ou ainda não foi aprovado pela Meta.`;
    case 132000: return `O modelo escolhido para ${rotulo} pede outra quantidade de variáveis. Confira em Modelos da Meta.`;
    case 131042: return 'A Meta recusou por falta de método de pagamento. Cadastre o cartão no WhatsApp Manager.';
    case 133010: return 'O número não está registrado na API oficial. Conecte o WhatsApp oficial de novo.';
    case 131026: return 'A Meta não conseguiu entregar: o número pode não ter WhatsApp ou o app do cliente está desatualizado.';
    case 0: return erro?.message || 'Sem resposta da Meta.';
    default: return `A Meta recusou (${code}): ${String(erro?.message || '').slice(0, 200)}`;
  }
}

/* ------------------------------------------------------------------ */
/* Janela de 24 h                                                      */
/* ------------------------------------------------------------------ */

export function registrarRecebida(tel, quando = new Date()) {
  const k = chaveTelefone(tel);
  if (!k) return;
  const iso = new Date(quando).toISOString();
  db.prepare(`INSERT INTO meta_janela (chave, ultima_recebida_em) VALUES (?, ?)
    ON CONFLICT(chave) DO UPDATE SET ultima_recebida_em = MAX(ultima_recebida_em, excluded.ultima_recebida_em)`).run(k, iso);
}

export function janelaAberta(tel, agora = Date.now()) {
  const r = db.prepare('SELECT ultima_recebida_em FROM meta_janela WHERE chave = ?').get(chaveTelefone(tel));
  return !!r && agora - Date.parse(r.ultima_recebida_em) < JANELA_MS;
}

/* ------------------------------------------------------------------ */
/* Modelos (templates) por tipo de envio da Central                    */
/* ------------------------------------------------------------------ */

export const TIPOS_ENVIO = [
  { id: 'cobranca', rotulo: 'cobrança' },
  { id: 'boleto', rotulo: 'boleto (PDF)', documento: true },
  { id: 'nota', rotulo: 'nota fiscal (PDF)', documento: true },
  { id: 'guia', rotulo: 'guia de imposto (PDF)', documento: true },
  { id: 'documentos', rotulo: 'pedido de documentos' },
  { id: 'proposta', rotulo: 'proposta' },
  { id: 'satisfacao', rotulo: 'pesquisa de satisfação' },
  { id: 'geral', rotulo: 'outras mensagens da Central' },
];

export const VARIAVEIS = [
  { id: 'nome', rotulo: 'Nome do cliente' },
  { id: 'primeiro_nome', rotulo: 'Primeiro nome' },
  { id: 'escritorio', rotulo: 'Nome do escritório' },
  { id: 'competencia', rotulo: 'Competência (mês/ano)' },
  { id: 'valor', rotulo: 'Valor' },
  { id: 'vencimento', rotulo: 'Vencimento' },
  { id: 'link', rotulo: 'Link' },
];

/** Origem da Central → tipo de envio. Com PDF, cobrança vira boleto. */
export function tipoDaOrigem(origem, comPdf = false) {
  const o = String(origem || '');
  if (o === 'cobranca') return comPdf ? 'boleto' : 'cobranca';
  if (o === 'nota') return 'nota';
  if (o === 'guias') return 'guia';
  if (o === 'documentos') return 'documentos';
  if (o === 'propostas' || o === 'orcamentos') return 'proposta';
  if (o === 'nps' || o === 'satisfacao') return 'satisfacao';
  return TIPOS_ENVIO.some((t) => t.id === o) ? o : 'geral';
}

export function lerModelos() {
  const s = getSetting('meta_modelos', {}) || {};
  return typeof s === 'object' ? s : {};
}

export function salvarModelo(tipo, m) {
  if (!TIPOS_ENVIO.some((t) => t.id === tipo)) throw new Error('Tipo de envio desconhecido.');
  const todos = lerModelos();
  if (!m || !m.nome) { delete todos[tipo]; setSetting('meta_modelos', todos); return todos; }
  const nome = String(m.nome).trim();
  if (!/^[a-z0-9_]{1,512}$/.test(nome)) throw new Error('Nome de modelo inválido.');
  const idioma = String(m.idioma || 'pt_BR').trim();
  if (!/^[a-z]{2,3}(_[A-Z]{2})?$/.test(idioma)) throw new Error('Idioma inválido.');
  const variaveis = (Array.isArray(m.variaveis) ? m.variaveis : []).map(String);
  for (const v of variaveis) if (!VARIAVEIS.some((x) => x.id === v)) throw new Error(`Variável desconhecida: ${v}`);
  todos[tipo] = { nome, idioma, variaveis, documento: Boolean(m.documento) };
  setSetting('meta_modelos', todos);
  return todos;
}

/** Valor de cada variável a partir dos dados que a Central manda. */
export function valorVariavel(id, dados = {}) {
  const d = dados || {};
  const nome = String(d.nome || '').trim();
  switch (id) {
    case 'nome': return nome;
    case 'primeiro_nome': return nome.split(/\s+/)[0] || '';
    case 'escritorio': return String(d.escritorio || '').trim();
    default: return String(d[id] ?? '').trim();
  }
}

/** Conta {{n}} no corpo de um modelo (componentes vindos da Meta). */
export function contarVariaveis(componentes = []) {
  const body = (componentes || []).find((c) => String(c.type).toUpperCase() === 'BODY');
  const nums = new Set((String(body?.text || '').match(/\{\{\s*(\d+)\s*\}\}/g) || []).map((x) => x.replace(/\D/g, '')));
  return nums.size;
}

export async function listarModelosDaMeta(cfg) {
  if (!cfg.wabaId || !cfg.token) return { ok: false, erro: 'Falta o WABA ID ou o token. Conecte o WhatsApp oficial.' };
  const out = [];
  let after;
  for (let i = 0; i < 10; i++) {
    const r = await graph(`${encodeURIComponent(cfg.wabaId)}/message_templates`, {
      token: cfg.token, query: { fields: 'name,language,status,category,components', limit: 100, after },
    });
    if (!r.ok) return { ok: false, erro: explicarErro(r.erro) };
    for (const t of r.json.data || []) {
      const header = (t.components || []).find((c) => String(c.type).toUpperCase() === 'HEADER');
      out.push({
        nome: t.name, idioma: t.language, status: t.status, categoria: t.category,
        variaveis: contarVariaveis(t.components),
        documento: String(header?.format || '').toUpperCase() === 'DOCUMENT',
        texto: String(((t.components || []).find((c) => String(c.type).toUpperCase() === 'BODY') || {}).text || ''),
      });
    }
    after = r.json.paging?.cursors?.after;
    if (!after || !r.json.paging?.next) break;
  }
  return { ok: true, modelos: out };
}

/** Textos sugeridos (categoria Utilidade, sem promoção) para criar no WhatsApp Manager. */
export const SUGESTOES_MODELOS = [
  { tipo: 'cobranca', nome: 'cobranca_honorarios', texto: 'Olá, {{1}}. Os honorários de {{2}}, no valor de {{3}}, vencem em {{4}}. Se já pagou, desconsidere esta mensagem.', variaveis: ['primeiro_nome', 'competencia', 'valor', 'vencimento'] },
  { tipo: 'boleto', nome: 'boleto_honorarios', texto: 'Olá, {{1}}. Segue o boleto dos honorários de {{2}}, no valor de {{3}}, com vencimento em {{4}}.', variaveis: ['primeiro_nome', 'competencia', 'valor', 'vencimento'], documento: true },
  { tipo: 'nota', nome: 'nota_fiscal_emitida', texto: 'Olá, {{1}}. Segue a nota fiscal de serviço referente a {{2}}.', variaveis: ['primeiro_nome', 'competencia'], documento: true },
  { tipo: 'guia', nome: 'guia_imposto', texto: 'Olá, {{1}}. Segue a guia de imposto de {{2}}, no valor de {{3}}, com vencimento em {{4}}.', variaveis: ['primeiro_nome', 'competencia', 'valor', 'vencimento'], documento: true },
  { tipo: 'documentos', nome: 'pedido_documentos', texto: 'Olá, {{1}}. Para fecharmos {{2}}, precisamos dos documentos do mês. Envie por aqui ou pelo link: {{3}}', variaveis: ['primeiro_nome', 'competencia', 'link'] },
  { tipo: 'proposta', nome: 'proposta_enviada', texto: 'Olá, {{1}}. A proposta que você pediu está disponível neste link: {{2}}', variaveis: ['primeiro_nome', 'link'] },
  { tipo: 'satisfacao', nome: 'pesquisa_atendimento', texto: 'Olá, {{1}}. Como foi o atendimento do escritório? Responda pelo link: {{2}}', variaveis: ['primeiro_nome', 'link'] },
];

/* ------------------------------------------------------------------ */
/* Envio                                                               */
/* ------------------------------------------------------------------ */

function registrarEnvio(messageId, tel) {
  if (!messageId) return;
  db.prepare(`INSERT OR IGNORE INTO meta_status (message_id, chave, status, erro, atualizado_em) VALUES (?, ?, 'enviando', NULL, ?)`)
    .run(String(messageId), chaveTelefone(tel), new Date().toISOString());
}

export async function subirPdf(cfg, buffer, nome, mimetype = 'application/pdf') {
  const form = new FormData();
  form.append('messaging_product', 'whatsapp');
  form.append('type', mimetype);
  form.append('file', new Blob([buffer], { type: mimetype }), nome);
  const r = await graph(`${encodeURIComponent(cfg.phoneNumberId)}/media`, { token: cfg.token, method: 'POST', form, timeout: 60000 });
  if (!r.ok || !r.json.id) return { ok: false, erro: r.erro || { message: 'A Meta não devolveu o id do arquivo.' } };
  return { ok: true, id: String(r.json.id) };
}

async function postarMensagem(cfg, corpo) {
  return graph(`${encodeURIComponent(cfg.phoneNumberId)}/messages`, {
    token: cfg.token, method: 'POST', json: { messaging_product: 'whatsapp', recipient_type: 'individual', ...corpo },
  });
}

/**
 * Envia pela API oficial. Dentro da janela de 24 h: texto (ou PDF com legenda). Fora: o modelo escolhido para o tipo.
 * documento: { buffer, nome, mimetype } opcional. Nunca é chamado por agenda.
 */
export async function enviarMeta(cfg, { telefone, texto = '', tipo = 'geral', dados = {}, documento = null } = {}) {
  const to = digitos(telefone);
  if (!cfg?.phoneNumberId || !cfg?.token) return { sent: false, provider: 'meta', reason: 'API oficial da Meta não configurada. Conecte o WhatsApp oficial em Conexões.' };
  if (!to) return { sent: false, provider: 'meta', reason: 'Telefone vazio.' };
  const t = TIPOS_ENVIO.find((x) => x.id === tipo) || TIPOS_ENVIO[TIPOS_ENVIO.length - 1];
  const ok = (r, extra = {}) => {
    const id = r.json?.messages?.[0]?.id || null;
    registrarEnvio(id, to);
    return { sent: true, provider: 'meta', official: true, messageId: id, ...extra };
  };

  let mediaId = null;
  const subir = async () => {
    if (mediaId || !documento) return null;
    const up = await subirPdf(cfg, documento.buffer, documento.nome, documento.mimetype || 'application/pdf');
    if (!up.ok) return { sent: false, provider: 'meta', reason: `Não foi possível subir o PDF: ${explicarErro(up.erro)}` };
    mediaId = up.id;
    return null;
  };

  if (janelaAberta(to)) {
    let r;
    if (documento) {
      const falha = await subir();
      if (falha) return falha;
      const doc = { id: mediaId, filename: documento.nome };
      if (String(texto).trim()) doc.caption = String(texto).slice(0, 1024);
      r = await postarMensagem(cfg, { to, type: 'document', document: doc });
    } else {
      r = await postarMensagem(cfg, { to, type: 'text', text: { preview_url: false, body: String(texto) } });
    }
    if (r.ok) return ok(r);
    if (r.erro?.code !== 131047) return { sent: false, provider: 'meta', code: r.erro?.code, reason: explicarErro(r.erro, { rotulo: t.rotulo }) };
    // janela fechada do lado da Meta: segue para o modelo
  }

  const m = lerModelos()[t.id];
  if (!m) return { sent: false, provider: 'meta', code: 131047, precisaModelo: t.id, reason: explicarErro({ code: 131047 }, { rotulo: t.rotulo }) };
  if (documento && !m.documento) return { sent: false, provider: 'meta', precisaModelo: t.id, reason: `Fora da janela de 24 h, o PDF só vai por um modelo com cabeçalho de documento. O modelo "${m.nome}" (${t.rotulo}) não tem. Troque em Modelos da Meta.` };
  if (!documento && m.documento) return { sent: false, provider: 'meta', reason: `O modelo "${m.nome}" pede um PDF no cabeçalho, mas este envio não tem arquivo.` };
  const params = [];
  for (const v of m.variaveis) {
    const val = valorVariavel(v, dados);
    if (!val) return { sent: false, provider: 'meta', reason: `Falta "${(VARIAVEIS.find((x) => x.id === v) || {}).rotulo || v}" para preencher o modelo "${m.nome}". Nada foi enviado.` };
    params.push({ type: 'text', text: val.slice(0, 1024) });
  }
  const components = [];
  if (documento) {
    const falha = await subir();
    if (falha) return falha;
    components.push({ type: 'header', parameters: [{ type: 'document', document: { id: mediaId, filename: documento.nome } }] });
  }
  if (params.length) components.push({ type: 'body', parameters: params });
  const template = { name: m.nome, language: { code: m.idioma } };
  if (components.length) template.components = components;
  const r = await postarMensagem(cfg, { to, type: 'template', template });
  if (!r.ok) return { sent: false, provider: 'meta', code: r.erro?.code, reason: explicarErro(r.erro, { rotulo: t.rotulo }) };
  return ok(r, { viaModelo: m.nome });
}

/** Texto que fica salvo na conversa quando o envio foi por modelo. */
export function textoDoModelo(modeloTexto, variaveis, dados) {
  return String(modeloTexto || '').replace(/\{\{\s*(\d+)\s*\}\}/g, (_, n) => valorVariavel(variaveis[Number(n) - 1], dados) || `{{${n}}}`);
}

/* ------------------------------------------------------------------ */
/* Status real                                                         */
/* ------------------------------------------------------------------ */

let ultimoStatus = null;

export function statusEmCache() {
  return ultimoStatus;
}

/**
 * Consulta GET /{phone_number_id}. Estados: conectado | token_invalido | nao_registrado | sem_pagamento | sem_configuracao | erro.
 * sem_pagamento vem do último erro 131042 recebido num envio.
 */
export async function verificarStatus(cfg) {
  const em = new Date().toISOString();
  if (!cfg?.phoneNumberId || !cfg?.token) return (ultimoStatus = { estado: 'sem_configuracao', texto: 'API oficial não conectada.', em });
  const r = await graph(encodeURIComponent(cfg.phoneNumberId), {
    token: cfg.token, query: { fields: 'id,display_phone_number,verified_name,quality_rating,code_verification_status,platform_type,is_on_biz_app' },
  });
  if (!r.ok) {
    if (r.erro.code === 190) return (ultimoStatus = { estado: 'token_invalido', texto: explicarErro(r.erro), em });
    return (ultimoStatus = { estado: 'erro', texto: explicarErro(r.erro), em });
  }
  const j = r.json;
  const base = { numero: j.display_phone_number || null, nome: j.verified_name || null, qualidade: j.quality_rating || null, coexistencia: j.is_on_biz_app === true, em };
  if (j.platform_type && j.platform_type !== 'CLOUD_API') return (ultimoStatus = { ...base, estado: 'nao_registrado', texto: `O número não está registrado na API oficial (plataforma: ${j.platform_type}).` });
  const pag = getSetting('meta_ultimo_erro_pagamento', null);
  if (pag && Date.now() - Date.parse(pag) < 7 * 24 * 3600 * 1000) return (ultimoStatus = { ...base, estado: 'sem_pagamento', texto: 'A Meta recusou um envio por falta de método de pagamento. Cadastre o cartão no WhatsApp Manager.' });
  return (ultimoStatus = { ...base, estado: 'conectado', texto: `Conectado${j.display_phone_number ? ` (${j.display_phone_number})` : ''}${base.coexistencia ? ' · app WhatsApp Business continua no celular' : ''}.` });
}

export function ultimoStatusDoContato(tel) {
  const r = db.prepare('SELECT status, erro, atualizado_em FROM meta_status WHERE chave = ? ORDER BY atualizado_em DESC LIMIT 1').get(chaveTelefone(tel));
  return r ? { status: r.status, erro: r.erro || null, em: r.atualizado_em } : null;
}

/* ------------------------------------------------------------------ */
/* Cadastro incorporado (coexistência)                                 */
/* ------------------------------------------------------------------ */

/**
 * Depois do Cadastro incorporado: troca o code por token (no servidor, com o App Secret), inscreve o app na WABA e,
 * na coexistência, pede a sincronização de contatos e de histórico (só pode uma vez, em até 24 h).
 * Número novo (evento FINISH) precisa do registro com PIN, feito aqui se o PIN vier.
 */
export async function concluirCadastro({ appId, appSecret, code, wabaId, phoneNumberId, evento, pin }) {
  const passos = [];
  if (!appId || !appSecret) return { ok: false, erro: 'Preencha o App ID e o App Secret antes de conectar.', passos };
  if (!code || !wabaId || !phoneNumberId) return { ok: false, erro: 'O cadastro não devolveu o código, a WABA ou o número. Tente de novo.', passos };
  const tk = await graph('oauth/access_token', { query: { client_id: appId, client_secret: appSecret, code } });
  if (!tk.ok || !tk.json.access_token) return { ok: false, erro: `A Meta não trocou o código pelo token: ${explicarErro(tk.erro)}`, passos };
  const token = String(tk.json.access_token);
  passos.push('token');
  const sub = await graph(`${encodeURIComponent(wabaId)}/subscribed_apps`, { token, method: 'POST' });
  if (!sub.ok) return { ok: false, token, erro: `Não foi possível inscrever o app na conta: ${explicarErro(sub.erro)}`, passos };
  passos.push('inscricao');
  const coexistencia = evento === 'FINISH_WHATSAPP_BUSINESS_APP_ONBOARDING';
  const sincronizacao = {};
  if (coexistencia) {
    for (const sync_type of ['smb_app_state_sync', 'history']) {
      const s = await graph(`${encodeURIComponent(phoneNumberId)}/smb_app_data`, { token, method: 'POST', json: { messaging_product: 'whatsapp', sync_type } });
      sincronizacao[sync_type] = s.ok ? (s.json.request_id || 'ok') : explicarErro(s.erro);
      if (s.ok) passos.push(sync_type);
    }
  } else {
    if (!/^\d{6}$/.test(String(pin || ''))) return { ok: false, token, erro: 'Número novo: informe um PIN de 6 dígitos para registrar na API oficial.', passos, precisaPin: true };
    const reg = await graph(`${encodeURIComponent(phoneNumberId)}/register`, { token, method: 'POST', json: { messaging_product: 'whatsapp', pin: String(pin) } });
    if (!reg.ok) return { ok: false, token, erro: `Não foi possível registrar o número: ${explicarErro(reg.erro)}`, passos };
    passos.push('registro');
  }
  setSetting('meta_cadastro', { em: new Date().toISOString(), coexistencia, wabaId, phoneNumberId, sincronizacao, historico: null });
  return { ok: true, token, coexistencia, sincronizacao, passos };
}

/* ------------------------------------------------------------------ */
/* Webhook                                                             */
/* ------------------------------------------------------------------ */

export function assinaturaValida(appSecret, rawBody, assinatura) {
  if (!appSecret) return false;
  const esperado = 'sha256=' + crypto.createHmac('sha256', appSecret).update(rawBody).digest('hex');
  const a = Buffer.from(String(assinatura || ''));
  const b = Buffer.from(esperado);
  return a.length === b.length && crypto.timingSafeEqual(a, b);
}

const EXT = { 'application/pdf': '.pdf', 'image/jpeg': '.jpg', 'image/png': '.png', 'image/webp': '.webp', 'audio/ogg': '.ogg', 'audio/mpeg': '.mp3', 'audio/mp4': '.m4a', 'audio/aac': '.aac', 'audio/amr': '.amr', 'video/mp4': '.mp4' };

/** Baixa uma mídia recebida (GET /{media_id} → url → download com token). Guarda em dados/zapflow/midia. */
export async function baixarMidia(cfg, mediaId, nomeSugerido = '') {
  const info = await graph(encodeURIComponent(mediaId), { token: cfg.token, query: cfg.phoneNumberId ? { phone_number_id: cfg.phoneNumberId } : undefined });
  if (!info.ok || !info.json.url) return { ok: false, erro: explicarErro(info.erro || { message: 'sem url' }) };
  let resp;
  try {
    resp = await fetch(info.json.url, { headers: { Authorization: `Bearer ${cfg.token}` }, signal: AbortSignal.timeout(60000) });
  } catch {
    return { ok: false, erro: 'Falha ao baixar a mídia.' };
  }
  if (!resp.ok) return { ok: false, erro: `Falha ao baixar a mídia (HTTP ${resp.status}).` };
  const buf = Buffer.from(await resp.arrayBuffer());
  const mime = String(info.json.mime_type || resp.headers.get('content-type') || '').split(';')[0];
  fs.mkdirSync(MIDIA_DIR, { recursive: true });
  const seguro = String(nomeSugerido || '').replace(/[^\w.\- ]+/g, '').trim().slice(0, 60);
  const arquivo = `${Date.now()}-${String(mediaId).replace(/\W/g, '').slice(-12)}${seguro ? `-${seguro}` : ''}`;
  const final = path.extname(arquivo) ? arquivo : arquivo + (EXT[mime] || '');
  fs.writeFileSync(path.join(MIDIA_DIR, final), buf, { mode: 0o600 });
  return { ok: true, arquivo: final, mime, bytes: buf.length };
}

const TIPOS_MIDIA = ['image', 'document', 'audio', 'video', 'sticker'];

/** Texto legível de uma mensagem (recebida, eco ou histórico). */
export function textoDaMensagem(msg) {
  const tipo = msg?.type;
  if (tipo === 'text') return String(msg.text?.body || '');
  if (tipo === 'button') return String(msg.button?.text || '');
  if (tipo === 'interactive') return String(msg.interactive?.button_reply?.title || msg.interactive?.list_reply?.title || '');
  if (TIPOS_MIDIA.includes(tipo)) {
    const m = msg[tipo] || {};
    const rotulo = { image: 'imagem', document: m.filename || 'documento', audio: 'áudio', video: 'vídeo', sticker: 'figurinha' }[tipo];
    return `📎 ${rotulo}${m.caption ? `\n${m.caption}` : ''}`;
  }
  if (tipo === 'location') return '📍 localização';
  if (tipo === 'contacts') return '👤 contato';
  if (tipo === 'reaction') return String(msg.reaction?.emoji || '');
  return '';
}

function acharOuCriarContato(tel, nome) {
  const k = chaveTelefone(tel);
  const todos = db.prepare('SELECT id, phone FROM contacts').all();
  const c = todos.find((x) => chaveTelefone(x.phone) === k);
  if (c) return c.id;
  const id = uid('cnt');
  const now = new Date().toISOString();
  db.prepare("INSERT INTO contacts (id, name, phone, stage, niche, deal_value, dossier_json, last_message_at, created_at) VALUES (?, ?, ?, 'novo', 'geral', 0, '{}', ?, ?)")
    .run(id, nome || `Contato ${digitos(tel).slice(-4)}`, digitos(tel), now, now);
  return id;
}

function gravarMensagem({ tel, nome, sender, agente, corpo, meta, quando }) {
  const wamid = meta?.wamid;
  if (wamid) {
    const ja = db.prepare("SELECT 1 FROM messages WHERE json_extract(meta_json, '$.wamid') = ? LIMIT 1").get(wamid);
    if (ja) return false;
  }
  const cid = acharOuCriarContato(tel, nome);
  const iso = quando ? new Date(quando).toISOString() : new Date().toISOString();
  db.prepare('INSERT INTO messages (id, contact_id, sender, agent_name, body, meta_json, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)')
    .run(uid('msg'), cid, sender, agente || null, corpo, JSON.stringify(meta || {}), iso);
  db.prepare('UPDATE contacts SET last_message_at = MAX(COALESCE(last_message_at, \'\'), ?) WHERE id = ?').run(iso, cid);
  return true;
}

function quandoDe(ts) {
  const n = Number(ts);
  return Number.isFinite(n) && n > 0 ? new Date(n * 1000) : new Date();
}

/**
 * Processa um corpo de webhook da Meta (já validado). aoReceber recebe as mensagens novas de clientes
 * ({ phone, name, text, meta }) — o mesmo caminho das mensagens recebidas de hoje.
 * Devolve um resumo do que foi tratado (para testes e para a tela).
 */
export async function processarWebhook(body, { cfg = {}, aoReceber } = {}) {
  const resumo = { mensagens: 0, midias: 0, status: 0, ecos: 0, historico: 0, contatos: 0, eventos: [] };
  if (!body || !Array.isArray(body.entry)) return resumo;
  for (const entry of body.entry) {
    for (const change of entry.changes || []) {
      const campo = change.field;
      const val = change.value || {};
      const contatos = val.contacts || [];

      if (campo === 'messages' || (!campo && (val.messages || val.statuses))) {
        for (const msg of val.messages || []) {
          const from = digitos(msg.from);
          if (!from) continue;
          if (msg.type === 'edit' || msg.type === 'revoke' || msg.type === 'unsupported') continue;
          registrarRecebida(from, quandoDe(msg.timestamp));
          let text = textoDaMensagem(msg);
          const meta = { provider: 'meta', wamid: msg.id };
          if (TIPOS_MIDIA.includes(msg.type) && msg[msg.type]?.id && cfg.token) {
            const m = msg[msg.type];
            const b = await baixarMidia(cfg, m.id, m.filename || '');
            if (b.ok) { meta.arquivo = b.arquivo; meta.mime = b.mime; resumo.midias++; } else meta.erroMidia = b.erro;
          }
          if (!text) continue;
          const ja = db.prepare("SELECT 1 FROM messages WHERE json_extract(meta_json, '$.wamid') = ? LIMIT 1").get(msg.id || '');
          if (ja) continue;
          const nome = contatos.find((c) => chaveTelefone(c.wa_id) === chaveTelefone(from))?.profile?.name || from;
          if (typeof aoReceber === 'function') await aoReceber({ phone: from, name: nome, text, meta });
          resumo.mensagens++;
        }
        for (const st of val.statuses || []) {
          if (!st.id) continue;
          const erro = Array.isArray(st.errors) && st.errors[0] ? `${st.errors[0].code}: ${st.errors[0].title || st.errors[0].message || ''}` : null;
          if (st.errors?.some((e) => Number(e.code) === 131042)) setSetting('meta_ultimo_erro_pagamento', new Date().toISOString());
          const ordem = { enviando: 0, sent: 1, delivered: 2, read: 3, played: 3, failed: 4 };
          const atual = db.prepare('SELECT status FROM meta_status WHERE message_id = ?').get(String(st.id));
          if (atual && (ordem[atual.status] ?? 0) > (ordem[st.status] ?? 0) && st.status !== 'failed') continue;
          db.prepare(`INSERT INTO meta_status (message_id, chave, status, erro, atualizado_em) VALUES (?, ?, ?, ?, ?)
            ON CONFLICT(message_id) DO UPDATE SET status = excluded.status, erro = excluded.erro, atualizado_em = excluded.atualizado_em`)
            .run(String(st.id), chaveTelefone(st.recipient_id || ''), String(st.status || ''), erro, quandoDe(st.timestamp).toISOString());
          resumo.status++;
        }
      } else if (campo === 'smb_message_echoes') {
        for (const msg of val.message_echoes || []) {
          const to = digitos(msg.to);
          if (!to || msg.type === 'edit' || msg.type === 'revoke') continue;
          const text = textoDaMensagem(msg);
          if (!text) continue;
          if (gravarMensagem({ tel: to, sender: 'human', agente: 'Celular (WhatsApp Business)', corpo: text, meta: { provider: 'meta', wamid: msg.id, eco: true }, quando: quandoDe(msg.timestamp) })) resumo.ecos++;
        }
      } else if (campo === 'history') {
        for (const h of val.history || []) {
          if (Array.isArray(h.errors) && h.errors.length) {
            const cad = getSetting('meta_cadastro', {}) || {};
            setSetting('meta_cadastro', { ...cad, historico: { recusado: true, motivo: String(h.errors[0].title || h.errors[0].message || h.errors[0].code) } });
            resumo.eventos.push('historico_recusado');
            continue;
          }
          const cad = getSetting('meta_cadastro', {}) || {};
          setSetting('meta_cadastro', { ...cad, historico: { progresso: Number(h.metadata?.progress ?? 0), fase: h.metadata?.phase ?? null } });
          for (const th of h.threads || []) {
            const cliente = digitos(th.id || th.context?.wa_id);
            if (!cliente) continue;
            for (const msg of th.messages || []) {
              const text = textoDaMensagem(msg);
              if (!text) continue;
              const doCliente = chaveTelefone(msg.from) === chaveTelefone(cliente) || !!msg.from_user_id;
              if (gravarMensagem({
                tel: cliente, sender: doCliente ? 'client' : 'human', agente: doCliente ? null : 'Histórico do WhatsApp Business',
                corpo: text, meta: { provider: 'meta', wamid: msg.id, historico: true }, quando: quandoDe(msg.timestamp),
              })) resumo.historico++;
            }
          }
        }
      } else if (campo === 'smb_app_state_sync') {
        for (const s of val.state_sync || []) {
          if (s.type !== 'contact' || !s.contact?.phone_number) continue;
          const tel = digitos(s.contact.phone_number);
          const nome = String(s.contact.full_name || s.contact.first_name || '').trim();
          if (s.action === 'remove') continue; // não apaga nada do ZapFlow
          const k = chaveTelefone(tel);
          const c = db.prepare('SELECT id, phone, name FROM contacts').all().find((x) => chaveTelefone(x.phone) === k);
          if (c) {
            if (nome && /^(Lead|Contato) \d{4}$/.test(c.name)) db.prepare('UPDATE contacts SET name = ? WHERE id = ?').run(nome, c.id);
          } else {
            acharOuCriarContato(tel, nome);
          }
          resumo.contatos++;
        }
      } else if (campo === 'account_update') {
        const ev = String(val.event || '');
        if (ev) {
          resumo.eventos.push(ev);
          setSetting('meta_ultimo_evento_conta', { evento: ev, motivo: val.disconnection_info?.reason || null, em: new Date().toISOString() });
        }
      }
    }
  }
  return resumo;
}
