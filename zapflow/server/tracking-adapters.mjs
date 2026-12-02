/**
 * ZapFlow Rastreamento 3.0 — Adaptadores de Plataformas de Mídia Paga & Sync
 * Declara capacidades explícitas por provedor, lê credenciais cifradas do cofre (garimpo-system),
 * nunca simula conexões funcionais e registra sync_runs recuperáveis.
 */
import { db, uid } from './db.mjs';
import { getDecryptedConnectionConfig } from './garimpo-system.mjs';

async function googleRequest(cfg, method, body) {
  const oauth = await fetch('https://oauth2.googleapis.com/token', {
    method: 'POST', signal: AbortSignal.timeout(30000),
    body: new URLSearchParams({client_id: cfg.clientId, client_secret: cfg.clientSecret,
      refresh_token: cfg.refreshToken, grant_type: 'refresh_token'}),
  });
  if (!oauth.ok) throw new Error(`Google OAuth retornou HTTP ${oauth.status}.`);
  const {access_token} = await oauth.json();
  const customer = String(cfg.customerId).replaceAll('-', '');
  if (!/^\d{10}$/.test(customer)) throw new Error('Customer ID inválido.');
  const headers = {Authorization: `Bearer ${access_token}`, 'developer-token': cfg.developerToken, 'Content-Type': 'application/json'};
  if (cfg.loginCustomerId) headers['login-customer-id'] = String(cfg.loginCustomerId).replaceAll('-', '');
  const response = await fetch(`https://googleads.googleapis.com/v25/customers/${customer}${method.startsWith(':') ? '' : '/'}${method}`, {
    method: 'POST', headers, body: JSON.stringify(body), signal: AbortSignal.timeout(60000),
  });
  if (!response.ok) throw new Error(`Google Ads retornou HTTP ${response.status}. Confira a conta, o Developer Token e as permissões.`);
  return response.json();
}

async function googleSearch(cfg, query) {
  return (await googleRequest(cfg,'googleAds:searchStream',{query})).flatMap(batch => batch.results || []);
}

async function readCampaigns(provider, cfg, start, end) {
  if (provider === 'google_ads') {
    const period = start || end ? `BETWEEN '${start}' AND '${end}'` : 'DURING LAST_30_DAYS';
    if ((start || end) && (![start,end].every(d => /^\d{4}-\d{2}-\d{2}$/.test(d)) || start > end)) throw new Error('Período inválido.');
    const query = `SELECT customer.currency_code, campaign.id, campaign.name, campaign.status, segments.date,
      metrics.clicks, metrics.impressions, metrics.conversions, metrics.conversions_value, metrics.cost_micros
      FROM campaign WHERE segments.date ${period}`;
    const rows = (await googleSearch(cfg, query)).map(row => ({
      ...row.campaign, currency: row.customer.currencyCode, date: row.segments.date, metrics: row.metrics,
    }));
    const resources = [
      ['ad_group','ad_group.id, ad_group.name', r => [r.adGroup.id,r.adGroup.name]],
      ['ad_group_ad','ad_group_ad.ad.id, ad_group_ad.ad.name',r => [r.adGroupAd.ad.id,r.adGroupAd.ad.name || r.adGroupAd.ad.id]],
      ['keyword_view','ad_group_criterion.resource_name, ad_group_criterion.keyword.text',r => [r.adGroupCriterion.resourceName,r.adGroupCriterion.keyword.text]],
      ['search_term_view','search_term_view.resource_name, search_term_view.search_term',r => [r.searchTermView.resourceName,r.searchTermView.searchTerm]],
    ];
    for (const [resource,fields,identify] of resources) {
      const detail = await googleSearch(cfg,query.replace('campaign.status,','campaign.status, '+fields+',').replace('FROM campaign ', 'FROM '+resource+' '));
      for (const row of detail) {
        const [external,name] = identify(row);
        const type = {ad_group:'ad_group',ad_group_ad:'ad',keyword_view:'keyword',search_term_view:'search_term'}[resource];
        rows.push({...row.campaign,currency:row.customer.currencyCode,date:row.segments.date,metrics:row.metrics,dimension:{type,external,name}});
      }
    }
    return rows;
  }
  const account = String(cfg.adAccountId).replace(/^act_/, '');
  let cursor = '';
  const rows = [];
  do {
    const url = new URL(`https://graph.facebook.com/v23.0/act_${encodeURIComponent(account)}/campaigns`);
    url.search = new URLSearchParams({fields:'id,name,status,daily_budget',limit:'100', ...(cursor ? {after:cursor} : {})});
    const response = await fetch(url, {headers:{Authorization:`Bearer ${cfg.accessToken}`}, signal:AbortSignal.timeout(30000)});
    if (!response.ok) throw new Error(`Meta Ads retornou HTTP ${response.status}.`);
    const page = await response.json();
    rows.push(...page.data);
    cursor = page.paging?.next ? page.paging.cursors.after : '';
  } while (cursor);
  return rows;
}

export const PAID_MEDIA_ADAPTERS = {
  google_ads: {
    id: 'google_ads',
    name: 'Google Ads',
    capabilities: {
      importCampaigns: true,
      importAds: true,
      importKeywords: true,
      importSearchTerms: true,
      importSpend: true,
      importConversions: true,
      uploadConversions: true,
      updateBudget: false,
    },
    requiredFields: ['developerToken', 'clientId', 'clientSecret', 'refreshToken', 'customerId'],
    async testConnection(cfg) {
      const missing = this.requiredFields.filter((f) => !cfg[f]);
      if (missing.length) {
        return {
          ok: false,
          status: 'missing_credentials',
          message: `Faltam credenciais oficiais do Google Ads (${missing.join(', ')}). Requer OAuth + Developer Token aprovado.`,
          pendingRequirements: ['OAuth 2.0 Client ID/Secret', 'Refresh Token', 'Google Ads Developer Token', 'Customer ID (sem hífens)'],
        };
      }
      try {
        const [row] = await googleSearch(cfg, 'SELECT customer.id, customer.currency_code FROM customer LIMIT 1');
        if (!row?.customer) throw new Error('Conta Google Ads indisponível.');
        return { ok: true, status: 'connected', account: row.customer, message: 'Acesso à conta Google Ads confirmado.' };
      } catch (error) {
        return {ok:false, status:'auth_failed', message:error.message};
      }
    },
  },
  meta_ads: {
    id: 'meta_ads',
    name: 'Meta Ads (Facebook / Instagram)',
    capabilities: {
      importCampaigns: true,
      importAds: false,
      importKeywords: false,
      importSearchTerms: false,
      importSpend: false,
      importConversions: false,
      uploadConversions: false,
      updateBudget: false,
    },
    requiredFields: ['accessToken', 'adAccountId'],
    async testConnection(cfg) {
      const missing = this.requiredFields.filter((f) => !cfg[f]);
      if (missing.length) {
        return {
          ok: false,
          status: 'missing_credentials',
          message: `Informe Access Token e Ad Account ID (act_...) da Meta Marketing API.`,
          pendingRequirements: ['System User Access Token (ads_read / ads_management)', 'Ad Account ID'],
        };
      }
      const actId = cfg.adAccountId.startsWith('act_') ? cfg.adAccountId : `act_${cfg.adAccountId}`;
      const res = await fetch(`https://graph.facebook.com/v23.0/${encodeURIComponent(actId)}?fields=id,name,currency,account_status`, {headers: {Authorization: `Bearer ${cfg.accessToken}`}, signal: AbortSignal.timeout(30000)});
      if (!res.ok) {
        return { ok: false, status: 'auth_failed', message: `Meta Graph API retornou HTTP ${res.status}. Verifique token e permissões.` };
      }
      const data = await res.json();
      return { ok: true, status: 'connected', account: data, message: `Conta Meta "${data.name || actId}" conectada.` };
    },
  },
  tiktok_ads: {
    id: 'tiktok_ads',
    name: 'TikTok Ads',
    capabilities: {
      importCampaigns: false,
      importAds: false,
      importKeywords: false,
      importSearchTerms: false,
      importSpend: false,
      importConversions: false,
      uploadConversions: false,
      updateBudget: false,
    },
    requiredFields: ['accessToken', 'advertiserId'],
    async testConnection(cfg) {
      const missing = this.requiredFields.filter((f) => !cfg[f]);
      if (missing.length) {
        return {
          ok: false,
          status: 'missing_credentials',
          message: 'Informe Access Token e Advertiser ID do TikTok for Business.',
          pendingRequirements: ['TikTok Marketing API App aprovado', 'Access Token', 'Advertiser ID'],
        };
      }
      return { ok: false, status: 'approval_required', message: 'TikTok Marketing API exige validação de app aprovado; use importação CSV/XLSX enquanto aguarda.' };
    },
  },
  microsoft_ads: {
    id: 'microsoft_ads',
    name: 'Microsoft Advertising (Bing)',
    capabilities: {
      importCampaigns: false,
      importAds: false,
      importKeywords: false,
      importSearchTerms: false,
      importSpend: false,
      importConversions: false,
      uploadConversions: false,
      updateBudget: false,
    },
    requiredFields: ['developerToken', 'refreshToken', 'accountId'],
    async testConnection(cfg) {
      const missing = this.requiredFields.filter((f) => !cfg[f]);
      if (missing.length) {
        return {
          ok: false,
          status: 'missing_credentials',
          message: 'Informe Developer Token, Refresh Token e Account ID do Microsoft Advertising.',
          pendingRequirements: ['Microsoft Advertising Developer Token', 'OAuth Refresh Token', 'Account ID'],
        };
      }
      return { ok: false, status: 'approval_required', message: 'Conexão Microsoft Advertising pronta para credenciais OAuth válidas; importação CSV/XLSX disponível.' };
    },
  },
  ga4: {
    id: 'ga4',
    name: 'Google Analytics 4',
    capabilities: {
      importCampaigns: false,
      importAds: false,
      importKeywords: false,
      importSearchTerms: false,
      importSpend: false,
      importConversions: false,
      uploadConversions: false,
      updateBudget: false,
    },
    requiredFields: ['measurementId', 'apiSecret'],
    async testConnection(cfg) {
      const missing = this.requiredFields.filter((f) => !cfg[f]);
      if (missing.length) {
        return {
          ok: false,
          status: 'missing_credentials',
          message: 'Informe Measurement ID (G-XXXX) e API Secret do Measurement Protocol do GA4.',
          pendingRequirements: ['Measurement ID (G-...)', 'Measurement Protocol API Secret'],
        };
      }
      return { ok: false, status: 'configured', message: 'Campos do GA4 preenchidos. Conexão externa não verificada.' };
    },
  },
  webhooks_events: {
    id: 'webhooks_events',
    name: 'Webhooks & API de Eventos',
    capabilities: {
      importCampaigns: false,
      importAds: false,
      importKeywords: false,
      importSearchTerms: false,
      importSpend: false,
      importConversions: false,
      uploadConversions: false,
      updateBudget: false,
    },
    requiredFields: ['endpointUrl'],
    async testConnection(cfg) {
      if (!cfg.endpointUrl) {
        return { ok: false, status: 'missing_credentials', message: 'Informe a URL HTTPS do webhook de destino.' };
      }
      return { ok: false, status: 'configured', message: 'Destino configurado. Entrega externa não verificada.' };
    },
  },
};

export function listAdapterStatuses() {
  const accounts = db.prepare('SELECT * FROM ad_accounts ORDER BY updated_at DESC').all().map((r) => ({ ...r }));
  const runs = db.prepare('SELECT * FROM sync_runs ORDER BY started_at DESC LIMIT 20').all().map((r) => ({ ...r }));
  return Object.values(PAID_MEDIA_ADAPTERS).map((a) => {
    const cfg = getDecryptedConnectionConfig('midia', a.id) || {};
    const missing = a.requiredFields.filter((f) => !cfg[f]);
    const acc = accounts.find((x) => x.provider === a.id) || null;
    const lastRun = runs.find((r) => r.provider === a.id) || null;
    return {
      provider: a.id,
      name: a.name,
      capabilities: a.capabilities,
      configured: missing.length === 0,
      missingFields: missing,
      status: acc?.status || (missing.length === 0 ? 'configured' : 'disconnected'),
      account: acc,
      lastRun,
    };
  });
}

export async function runProviderTest(provider) {
  const adapter = PAID_MEDIA_ADAPTERS[provider];
  if (!adapter) throw new Error(`Provedor desconhecido: ${provider}`);
  const cfg = getDecryptedConnectionConfig('midia', provider) || {};
  const result = await adapter.testConnection(cfg);
  const now = new Date().toISOString();
  const external = String(cfg.customerId || cfg.adAccountId || cfg.advertiserId || cfg.measurementId || '').replaceAll('-', '');
  const existing = db.prepare('SELECT id FROM ad_accounts WHERE provider=? AND external_account_id=?').get(provider, external);
  if (existing) {
    db.prepare('UPDATE ad_accounts SET status = ?, last_error = ?, capabilities_json = ?, updated_at = ? WHERE id = ?').run(
      result.ok ? 'connected' : result.status || 'error',
      result.ok ? '' : result.message,
      JSON.stringify(adapter.capabilities),
      now,
      existing.id
    );
  } else {
    db.prepare(
      `INSERT INTO ad_accounts (id, provider, external_account_id, name, status, capabilities_json, last_error, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`
    ).run(
      uid('acc'),
      provider,
      external,
      adapter.name,
      result.ok ? 'connected' : result.status || 'error',
      JSON.stringify(adapter.capabilities),
      result.ok ? '' : result.message,
      now,
      now
    );
  }
  return {...result, accountId: db.prepare('SELECT id FROM ad_accounts WHERE provider=? AND external_account_id=?').get(provider,external).id};
}

export async function triggerProviderSync({ provider, mode = 'incremental', periodStart = '', periodEnd = '' }) {
  const adapter = PAID_MEDIA_ADAPTERS[provider];
  if (!adapter) throw new Error(`Provedor desconhecido: ${provider}`);
  const test = await runProviderTest(provider);
  const acc = db.prepare('SELECT * FROM ad_accounts WHERE id = ?').get(test.accountId);
  const runId = uid('sync');
  const now = new Date().toISOString();
  db.prepare(
    `INSERT INTO sync_runs (id, account_id, provider, mode, period_start, period_end, status, started_at)
     VALUES (?, ?, ?, ?, ?, ?, 'running', ?)`
  ).run(runId, acc?.id || provider, provider, mode, periodStart, periodEnd, now);

  if (!test.ok) {
    db.prepare("UPDATE sync_runs SET status = 'failed', error_message = ?, finished_at = ? WHERE id = ?").run(test.message, new Date().toISOString(), runId);
    return { ok: false, runId, status: 'failed', error: test.message, pendingRequirements: test.pendingRequirements || [] };
  }

  let syncedCampaigns;
  try {
    if (!adapter.capabilities.importCampaigns) throw new Error('Sincronização indisponível para este provedor.');
    const cfg = getDecryptedConnectionConfig('midia', provider);
    const rows = await readCampaigns(provider, cfg, periodStart, periodEnd);
    const ids = new Set();
    db.exec('BEGIN IMMEDIATE');
    try {
      for (const row of rows) {
        const existing = db.prepare('SELECT id FROM campaigns WHERE provider = ? AND account_id = ? AND external_id = ?').get(provider, acc.id, String(row.id));
        const id = existing?.id || uid('cmp');
        const status = String(row.status).toLowerCase().replace('enabled', 'active');
        db.prepare(`INSERT INTO campaigns (id,account_id,provider,external_id,name,status,utm_source,utm_medium,utm_campaign,data_source,is_paid,created_at,updated_at,currency)
          VALUES (?,?,?,?,?,?,?,'cpc',?,'api_sync',1,?,?,?) ON CONFLICT(id) DO UPDATE SET name=excluded.name,
          status=excluded.status, updated_at=excluded.updated_at, currency=excluded.currency`).run(id, acc.id, provider, String(row.id),
          row.name, status, provider === 'google_ads' ? 'google' : 'meta', row.name, now, now, row.currency || test.account?.currency || 'BRL');
        if (row.metrics) {
          const m = row.metrics;
          let dimId = null;
          if (row.dimension) {
            const dim = row.dimension;
            const found = db.prepare('SELECT id FROM campaign_dimensions WHERE campaign_id=? AND dim_type=? AND external_id=?').get(id,dim.type,dim.external);
            dimId = found?.id || uid('dim');
            db.prepare(`INSERT INTO campaign_dimensions(id,campaign_id,dim_type,external_id,name,updated_at) VALUES(?,?,?,?,?,?)
              ON CONFLICT(id) DO UPDATE SET name=excluded.name,updated_at=excluded.updated_at`).run(dimId,id,dim.type,dim.external,dim.name,now);
          }
          const source = dimId ? 'api_dimension' : 'api_sync';
          db.prepare("DELETE FROM campaign_metrics WHERE campaign_id=? AND metric_date=? AND source=? AND dim_id IS ?").run(id,row.date,source,dimId);
          db.prepare(`INSERT INTO campaign_metrics (id,campaign_id,metric_date,dim_id,source,currency,spend,impressions,clicks,conversions,reported_revenue,created_at)
            VALUES (?,?,?,?,?,?,?,?,?,?,?,?)`).run(uid('cm'),id,row.date,dimId,source,row.currency, Number(m.costMicros || 0)/1e6,
            Number(m.impressions || 0),Number(m.clicks || 0),Number(m.conversions || 0),Number(m.conversionsValue || 0),now);
        }
        ids.add(id);
      }
      for (const id of ids) {
        db.prepare(`UPDATE campaign_dimensions SET (spend,impressions,clicks,conversions,reported_revenue)=
          (SELECT SUM(spend),SUM(impressions),SUM(clicks),SUM(conversions),SUM(reported_revenue) FROM campaign_metrics WHERE dim_id=campaign_dimensions.id AND source='api_dimension')
          WHERE campaign_id=? AND EXISTS(SELECT 1 FROM campaign_metrics WHERE dim_id=campaign_dimensions.id AND source='api_dimension')`).run(id);
      }
      db.exec('COMMIT');
      syncedCampaigns = ids.size;
    } catch (err) { db.exec('ROLLBACK'); throw err; }
  } catch (err) {
    db.prepare("UPDATE sync_runs SET status='interrupted',error_message=?,finished_at=? WHERE id=?").run(err.message,new Date().toISOString(),runId);
    return {ok:false,runId,status:'interrupted',error:err.message};
  }
  const finished = new Date().toISOString();
  db.prepare("UPDATE sync_runs SET status = 'completed', campaigns_synced = ?, finished_at = ? WHERE id = ?").run(syncedCampaigns, finished, runId);
  db.prepare('UPDATE ad_accounts SET last_sync_at = ?, updated_at = ? WHERE id = ?').run(finished, finished, acc?.id);
  return { ok: true, runId, status: 'completed', campaignsSynced: syncedCampaigns };
}

export async function transmitConversion(id) {
  const row = db.prepare('SELECT * FROM conversion_queue WHERE id=?').get(id);
  if (!row || row.provider !== 'google_ads' || !row.consent_granted || row.click_id_type !== 'gclid') throw new Error('Conversão inelegível.');
  if (row.status === 'sent') return {ok:true,status:'sent'};
  const cfg = getDecryptedConnectionConfig('midia','google_ads') || {};
  const customer = String(cfg.customerId || '').replaceAll('-','');
  if (!/^\d{10}$/.test(customer) || !/^\d+$/.test(cfg.conversionActionId || '')) throw new Error('Configure a conta Google Ads e o ID da ação de conversão.');
  const account = db.prepare('SELECT external_account_id FROM ad_accounts WHERE id=? AND provider=?').get(row.account_id,row.provider);
  if (account?.external_account_id !== customer) throw new Error('A conta de destino precisa corresponder à conta vinculada.');
  const claimed = db.prepare("UPDATE conversion_queue SET status='sending',attempts=attempts+1 WHERE id=? AND status IN ('pending','failed')").run(id);
  if (!claimed.changes) throw new Error('Envio em andamento.');
  try {
    const conversion = {gclid:row.click_id_value,conversionAction:`customers/${customer}/conversionActions/${cfg.conversionActionId}`,
      conversionDateTime:new Date(row.event_time).toISOString().slice(0,19).replace('T',' ')+'+00:00',
      conversionValue:row.value,currencyCode:row.currency,orderId:row.dedup_id,consent:{adUserData:'GRANTED'}};
    const result = await googleRequest(cfg,':uploadClickConversions',{conversions:[conversion],partialFailure:true});
    if (result.partialFailureError || !result.results?.[0]?.conversionAction) throw new Error('O Google não confirmou a conversão. Confira elegibilidade e ação configurada.');
    db.prepare("UPDATE conversion_queue SET status='sent',last_error='',sent_at=? WHERE id=?").run(new Date().toISOString(),id);
    return {ok:true,status:'sent'};
  } catch (error) {
    db.prepare("UPDATE conversion_queue SET status='failed',last_error=? WHERE id=?").run(error.message,id);
    throw error;
  }
}
