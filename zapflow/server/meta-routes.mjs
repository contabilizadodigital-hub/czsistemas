/**
 * Rotas da API oficial da Meta no ZapFlow (todas exigem login no ZapFlow; nenhuma é pública):
 *   GET  /api/whatsapp/meta/painel          status real, cadastro, fila e link do botão "Conectar WhatsApp (oficial)"
 *   POST /api/whatsapp/meta/status          consulta a Meta agora (GET /{phone_number_id})
 *   POST /api/whatsapp/meta/cadastro        recebe code/waba/número do Cadastro incorporado e conclui no servidor
 *   GET  /api/whatsapp/meta/modelos         modelos da WABA + escolha por tipo de envio + sugestões de texto
 *   POST /api/whatsapp/meta/modelos/:tipo   escolhe (ou limpa) o modelo de um tipo de envio
 *   GET  /api/whatsapp/meta/site-config     baixa o zapflow-config.php do site (verify token + token da fila)
 *   POST /api/whatsapp/meta/fila/buscar     busca agora os webhooks guardados no site
 *
 * A fila: a Meta entrega o webhook no site do escritório (https), que só guarda o corpo cru e a assinatura.
 * O ZapFlow busca de lá, confere a assinatura X-Hub-Signature-256 com o App Secret e processa aqui.
 */
import crypto from 'node:crypto';
import { getSetting } from './db.mjs';
import { getDecryptedConnectionConfig, salvarCamposConexao } from './garimpo-system.mjs';
import {
  TIPOS_ENVIO, VARIAVEIS, SUGESTOES_MODELOS, VERSAO_GRAPH, assinaturaValida, concluirCadastro, lerModelos,
  listarModelosDaMeta, processarWebhook, salvarModelo, statusEmCache, verificarStatus,
} from './meta-cloud.mjs';

const ORIGEM_LOCAL = /^https?:\/\/(127\.0\.0\.1|localhost|\[::1\]|10\.\d{1,3}\.\d{1,3}\.\d{1,3}|192\.168\.\d{1,3}\.\d{1,3}|172\.(1[6-9]|2\d|3[01])\.\d{1,3}\.\d{1,3})(:\d{1,5})?$/;

const cfgMeta = () => getDecryptedConnectionConfig('whatsapp', 'meta');

/** Link da página de cadastro no site, com os dados públicos (App ID, configuração) e a origem do ZapFlow. */
export function linkCadastro(cfg, origem) {
  if (!cfg.cadastroUrl || !cfg.appId || !cfg.configId) return null;
  let u;
  try { u = new URL(cfg.cadastroUrl); } catch { return null; }
  if (u.protocol !== 'https:') return null;
  u.searchParams.set('app', cfg.appId);
  u.searchParams.set('config', cfg.configId);
  u.searchParams.set('v', VERSAO_GRAPH);
  if (ORIGEM_LOCAL.test(origem)) u.searchParams.set('volta', origem);
  return u.toString();
}

let filaRodando = false;
let filaInfo = { ultimaBusca: null, erro: null, recebidos: 0 };

/** Busca a fila do site uma vez. aoReceber: o mesmo tratamento das mensagens recebidas. */
export async function buscarFila(aoReceber, f = fetch) {
  const cfg = cfgMeta();
  if (!cfg.filaUrl || !cfg.filaToken) return { ok: false, erro: 'Fila do site não configurada.' };
  if (!cfg.appSecret) return { ok: false, erro: 'Falta o App Secret para conferir a assinatura dos webhooks.' };
  if (filaRodando) return { ok: true, ocupado: true };
  filaRodando = true;
  try {
    const auth = { Authorization: `Bearer ${cfg.filaToken}`, Accept: 'application/json' };
    const url = (acao) => `${cfg.filaUrl}${cfg.filaUrl.includes('?') ? '&' : '?'}acao=${acao}`;
    let r;
    try { r = await f(url('fila'), { headers: auth, signal: AbortSignal.timeout(20000) }); }
    catch { return (filaInfo = { ...filaInfo, ultimaBusca: new Date().toISOString(), erro: 'O site não respondeu.' }, { ok: false, erro: 'O site não respondeu.' }); }
    if (r.status === 401) return (filaInfo = { ...filaInfo, ultimaBusca: new Date().toISOString(), erro: 'O site recusou o token da fila.' }, { ok: false, erro: 'O site recusou o token da fila. Baixe o zapflow-config.php de novo e envie para o site.' });
    if (r.status === 503) return (filaInfo = { ...filaInfo, ultimaBusca: new Date().toISOString(), erro: 'Falta o zapflow-config.php no site.' }, { ok: false, erro: 'Falta o zapflow-config.php na pasta api/ do site.' });
    if (!r.ok) return (filaInfo = { ...filaInfo, ultimaBusca: new Date().toISOString(), erro: `O site respondeu ${r.status}.` }, { ok: false, erro: `O site respondeu ${r.status}.` });
    const j = await r.json().catch(() => ({}));
    const itens = Array.isArray(j.data) ? j.data : [];
    const tratados = [];
    let invalidos = 0;
    for (const it of itens) {
      const corpo = Buffer.from(String(it.corpo || ''), 'utf8');
      if (!assinaturaValida(cfg.appSecret, corpo, it.assinatura)) { invalidos++; tratados.push(it.id); continue; } // descarta: não veio da Meta
      let body;
      try { body = JSON.parse(corpo.toString('utf8')); } catch { tratados.push(it.id); continue; }
      try { await processarWebhook(body, { cfg, aoReceber }); tratados.push(it.id); }
      catch { /* fica na fila para a próxima busca */ }
    }
    if (tratados.length) {
      await f(url('confirmar'), { method: 'POST', headers: { ...auth, 'Content-Type': 'application/json' }, body: JSON.stringify({ ids: tratados }), signal: AbortSignal.timeout(20000) }).catch(() => {});
    }
    filaInfo = { ultimaBusca: new Date().toISOString(), erro: invalidos ? `${invalidos} item(ns) sem assinatura válida descartado(s).` : null, recebidos: filaInfo.recebidos + tratados.length - invalidos };
    return { ok: true, itens: itens.length, tratados: tratados.length, invalidos };
  } finally {
    filaRodando = false;
  }
}

/** Busca a fila a cada 15 s enquanto a API oficial estiver ativa e a fila configurada. Só recebe; nunca envia. */
export function iniciarFila(aoReceber) {
  const t = setInterval(() => {
    const store = getSetting('garimpo_connections', {}) || {};
    if (store.active?.whatsapp !== 'meta') return;
    buscarFila(aoReceber).catch(() => {});
  }, 15000);
  t.unref?.();
  return t;
}

function arquivoConfigSite(verify, filaToken) {
  return `<?php
// Gerado pelo ZapFlow em ${new Date().toISOString().slice(0, 10)}. Envie para a pasta api/ do site (public_html/api/zapflow-config.php).
// Não compartilhe: contém segredos. Não edite os valores.
define('ZAPFLOW_VERIFY_TOKEN', '${verify}');
define('ZAPFLOW_FILA_TOKEN', '${filaToken}');
`;
}

export function registerMetaRoutes(app, { aoReceber }) {
  app.get('/api/whatsapp/meta/painel', (req, res) => {
    const cfg = cfgMeta();
    const origem = String(req.headers.origin || `${req.protocol}://${req.headers.host || ''}`);
    res.json({
      ok: true,
      status: statusEmCache(),
      linkCadastro: linkCadastro(cfg, origem),
      faltaParaCadastro: ['appId', 'configId', 'appSecret', 'cadastroUrl'].filter((k) => !cfg[k]),
      cadastro: getSetting('meta_cadastro', null),
      eventoConta: getSetting('meta_ultimo_evento_conta', null),
      fila: { configurada: Boolean(cfg.filaUrl && cfg.filaToken), ...filaInfo },
      webhookUrl: cfg.filaUrl || null,
    });
  });

  app.post('/api/whatsapp/meta/status', async (_req, res) => {
    res.json({ ok: true, status: await verificarStatus(cfgMeta()) });
  });

  app.post('/api/whatsapp/meta/cadastro', async (req, res) => {
    const b = req.body || {};
    const cfg = cfgMeta();
    const r = await concluirCadastro({
      appId: cfg.appId, appSecret: cfg.appSecret, code: String(b.code || ''), wabaId: String(b.waba_id || ''),
      phoneNumberId: String(b.phone_number_id || ''), evento: String(b.evento || ''), pin: b.pin,
    });
    if (r.token) {
      // guarda o token mesmo se um passo depois falhar (dá para repetir o passo sem refazer o cadastro)
      salvarCamposConexao('whatsapp', 'meta', { token: r.token, wabaId: String(b.waba_id || ''), phoneNumberId: String(b.phone_number_id || '') }, { ativar: r.ok });
    }
    const { token: _t, ...publico } = r;
    if (!r.ok) return res.status(400).json(publico);
    const status = await verificarStatus(cfgMeta());
    res.json({ ...publico, status });
  });

  app.get('/api/whatsapp/meta/modelos', async (_req, res) => {
    const daMeta = await listarModelosDaMeta(cfgMeta());
    res.json({ ok: true, tipos: TIPOS_ENVIO, variaveis: VARIAVEIS, escolhidos: lerModelos(), sugestoes: SUGESTOES_MODELOS, daMeta });
  });

  app.post('/api/whatsapp/meta/modelos/:tipo', (req, res) => {
    try {
      res.json({ ok: true, escolhidos: salvarModelo(String(req.params.tipo), req.body || null) });
    } catch (e) {
      res.status(400).json({ ok: false, error: e.message });
    }
  });

  app.get('/api/whatsapp/meta/site-config', (_req, res) => {
    const cfg = cfgMeta();
    const verify = /^[A-Za-z0-9_-]{16,128}$/.test(cfg.verifyToken || '') ? cfg.verifyToken : crypto.randomBytes(24).toString('hex');
    const fila = /^[A-Za-z0-9_-]{32,128}$/.test(cfg.filaToken || '') ? cfg.filaToken : crypto.randomBytes(32).toString('hex');
    salvarCamposConexao('whatsapp', 'meta', { verifyToken: verify, filaToken: fila });
    res.setHeader('Content-Type', 'application/x-httpd-php; charset=utf-8');
    res.setHeader('Content-Disposition', 'attachment; filename="zapflow-config.php"');
    res.setHeader('Cache-Control', 'no-store');
    res.send(arquivoConfigSite(verify, fila));
  });

  app.post('/api/whatsapp/meta/fila/buscar', async (_req, res) => {
    res.json(await buscarFila(aoReceber));
  });
}
