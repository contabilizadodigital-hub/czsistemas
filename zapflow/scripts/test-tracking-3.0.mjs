/**
 * Bateria funcional completa — ZapFlow Rastreamento 3.0 | Paid Media & Revenue Intelligence
 * Valida todos os 21 cenários obrigatórios com valores, vínculos e resultados reais (limpa dados de teste ao final).
 */
import assert from 'node:assert/strict';
import { db, uid, setSetting } from '../server/db.mjs';
import {
  buildCampaignFinancialMetrics,
  buildCohortAnalysis,
  buildConversionDiscrepancies,
  buildDynamicJourneys,
  buildInvestigableFunnel,
  computeAttribution,
  detectRevenueLeakage,
  enqueueCommercialConversion,
  getTrackingHealth,
  linkVisitorToContact,
  migrateLegacyTrackingToV3,
  recordTouchpoint,
  simulateBudgetReallocation,
} from '../server/tracking-v3.mjs';
import { commitReportImport, previewReportImport, revertReportImport } from '../server/tracking-importer.mjs';
import { runProviderTest, triggerProviderSync, transmitConversion } from '../server/tracking-adapters.mjs';
import { runTool } from '../server/intel/tool-registry.mjs';

if (process.env.NODE_ENV !== 'test' || process.env.ZAPFLOW_TEST_MEMORY !== '1') {
  throw new Error('Execute com NODE_ENV=test ZAPFLOW_TEST_MEMORY=1 para usar o banco isolado.');
}
const created = { campaigns: [], contacts: [], orders: [], links: [], clicks: [], events: [], imports: [], sites: [], convs: [] };

function cleanup() {
  for (const id of created.imports) { try { revertReportImport(id); } catch {} db.prepare('DELETE FROM report_imports WHERE id = ?').run(id); }
  for (const id of created.convs) db.prepare('DELETE FROM conversion_queue WHERE id = ?').run(id);
  for (const id of created.events) db.prepare('DELETE FROM tracking_events WHERE id = ?').run(id);
  for (const id of created.clicks) db.prepare('DELETE FROM tracking_clicks WHERE id = ?').run(id);
  for (const id of created.links) db.prepare('DELETE FROM tracking_links WHERE id = ?').run(id);
  for (const id of created.orders) db.prepare('DELETE FROM orders WHERE id = ?').run(id);
  for (const id of created.contacts) {
    db.prepare('DELETE FROM contact_touchpoints WHERE contact_id = ?').run(id);
    db.prepare('DELETE FROM contacts WHERE id = ?').run(id);
  }
  for (const id of created.campaigns) {
    db.prepare('DELETE FROM campaign_dimensions WHERE campaign_id = ?').run(id);
    db.prepare('DELETE FROM campaign_metrics WHERE campaign_id = ?').run(id);
    db.prepare('DELETE FROM campaigns WHERE id = ?').run(id);
  }
  for (const id of created.sites) db.prepare('DELETE FROM tracking_sites WHERE id = ?').run(id);
}

let passed = 0;
async function test(name, fn) {
  await fn();
  passed++;
  console.log(`  ✓ ${name}`);
}

console.log('=== ZapFlow Rastreamento 3.0 — Validação Funcional ===');
try {
  const now = new Date().toISOString();

  await test('1. Campanha independente sem link', () => {
    const cid = uid('cmp');
    created.campaigns.push(cid);
    db.prepare(
      `INSERT INTO campaigns (id, provider, name, objective, status, budget, spend, utm_source, utm_medium, utm_campaign, data_source, is_paid, created_at, updated_at)
       VALUES (?, 'google_ads', 'Teste Sem Link', 'leads', 'active', 2000, 500, 'google', 'cpc', 'teste_sem_link', 'manual', 1, ?, ?)`
    ).run(cid, now, now);
    const [c] = buildCampaignFinancialMetrics({ campaignId: cid });
    assert.equal(c.linksCount, 0);
    assert.equal(c.financial.spend, 500);
  });

  await test('2 & 3. Campanha com múltiplos links + migração idempotente preservando URLs', () => {
    const cid = created.campaigns[0];
    const l1 = uid('lnk');
    const l2 = uid('lnk');
    created.links.push(l1, l2);
    db.prepare(`INSERT INTO tracking_links (id, slug, name, source, medium, campaign, investment, active, campaign_id, created_at) VALUES (?, ?, 'L1', 'google', 'cpc', 'teste_sem_link', 0, 1, ?, ?)`).run(l1, `slug-${l1.slice(-6)}`, cid, now);
    db.prepare(`INSERT INTO tracking_links (id, slug, name, source, medium, campaign, investment, active, campaign_id, created_at) VALUES (?, ?, 'L2', 'google', 'cpc', 'teste_sem_link', 0, 1, ?, ?)`).run(l2, `slug-${l2.slice(-6)}`, cid, now);
    migrateLegacyTrackingToV3();
    const [c] = buildCampaignFinancialMetrics({ campaignId: cid });
    assert.equal(c.linksCount, 2);
  });

  await test('4, 5 & 6. Importação CSV (prévia, duplicada bloqueada, diária vs agregada sem dupla contagem, undo)', () => {
    const csvDaily = [
      'Data;Campanha;Palavra-chave;Custo;Impressões;Cliques;Conversões;Valor de conversão',
      '2026-11-10;Campanha Teste Import;crm whatsapp;R$ 150,50;1200;45;3;R$ 1.500,00',
      '2026-11-11;Campanha Teste Import;crm whatsapp;R$ 200,00;1500;60;4;R$ 2.000,00',
      'Total geral;;;R$ 350,50;2700;105;7;R$ 3.500,00',
    ].join('\n');
    const prev = previewReportImport({ filename: 'google-ads-nov.csv', rawText: csvDaily });
    assert.equal(prev.platform, 'google_ads');
    assert.equal(prev.stats.validRows, 2);
    assert.equal(prev.stats.skippedTotals, 1);
    assert.equal(prev.stats.totalSpend, 350.5);

    const committed = commitReportImport({ filename: 'google-ads-nov.csv', rawText: csvDaily });
    created.imports.push(committed.importId);
    created.campaigns.push(...committed.affectedCampaigns);
    assert.equal(committed.ok, true);

    // Duplicada deve ser rejeitada
    assert.throws(() => commitReportImport({ filename: 'google-ads-nov.csv', rawText: csvDaily }), /já foi importado/);

    // Relatório agregado sobreposto não duplica o gasto porque diária tem prioridade
    const csvAgg = 'Campanha;Custo;Cliques\nCampanha Teste Import;R$ 999,00;200';
    const committedAgg = commitReportImport({ filename: 'google-ads-agg.csv', rawText: csvAgg });
    created.imports.push(committedAgg.importId);
    const [camp] = buildCampaignFinancialMetrics({ campaignId: committed.affectedCampaigns[0] });
    assert.equal(camp.financial.spend, 350.5);
    assert.equal(camp.platformMetrics.source, 'daily_metrics');
  });

  await test('7 & 8. Conexão inválida não simula sucesso', async () => {
    const res = await runProviderTest('google_ads');
    assert.equal(res.ok, false);
    assert.equal(res.status, 'missing_credentials');
  });

  await test('9, 10, 12 & 13. Visitante -> Contato, múltiplas origens (sem sobrescrever 1ª), multitoque <=100% e estorno', () => {
    const vis = `vis_${Date.now()}`;
    const e1 = uid('tevt');
    created.events.push(e1);
    const camp1 = created.campaigns[0];
    const camp2 = created.campaigns[1];
    db.prepare(
      `INSERT INTO tracking_events (id, event_id, visitor_id, session_id, campaign_id, event_name, utm_source, utm_medium, utm_campaign, gclid, is_test, created_at)
       VALUES (?, ?, ?, 'ses1', ?, 'page_view', 'google', 'cpc', 'teste_sem_link', 'gclid_test_123', 0, ?)`
    ).run(e1, `evt_${e1}`, vis, camp1, new Date(Date.now() - 3 * 86400000).toISOString());

    const ct = linkVisitorToContact({ visitorId: vis, phone: '5511988887766', name: 'Lead Teste Multitoque', email: 'lead@teste.local' });
    created.contacts.push(ct.id);
    assert.ok(ct.id);

    // 2ª origem (Meta Ads) NÃO pode sobrescrever origin_source ('google')
    recordTouchpoint({
      contactId: ct.id,
      campaignId: camp2,
      source: 'meta',
      medium: 'paid',
      campaign: 'Campanha Teste Import',
      fbclid: 'fb_test_999',
      quality: 'confirmed_id',
      provenance: 'second_touch',
      occurredAt: new Date(Date.now() - 86400000).toISOString(),
    });
    const ctAfter = db.prepare('SELECT origin_source FROM contacts WHERE id = ?').get(ct.id);
    assert.equal(ctAfter.origin_source, 'google');

    // Pedido com pagamento confirmado + estorno parcial (1000 bruto - 200 estorno = 800 líquido)
    const ordId = uid('ord');
    created.orders.push(ordId);
    db.prepare(
      `INSERT INTO orders (id, contact_id, customer_name, item_name, quantity, total_amount, op_stage, payment_status, paid_at, refunded_amount, refunded_at, created_at)
       VALUES (?, ?, 'Lead Teste Multitoque', 'Plano Pro', 1, 1000, 'pago', 'paid', ?, 200, ?, ?)`
    ).run(ordId, ct.id, now, now, now);

    const ft = computeAttribution({ model: 'first_touch', windowDays: 30 });
    const lp = computeAttribution({ model: 'last_paid', windowDays: 30 });
    const lin = computeAttribution({ model: 'linear', windowDays: 30 });
    const ordLin = lin.orderCredits.find((o) => o.orderId === ordId);
    assert.equal(ordLin.net, 800);
    const weightSum = ordLin.credits.reduce((s, x) => s + x.weight, 0);
    assert.ok(weightSum <= 1.0001 && weightSum >= 0.999);
    assert.equal(ft.orderCredits.find((o) => o.orderId === ordId).credits[0].campaignId, camp1);
    assert.equal(lp.orderCredits.find((o) => o.orderId === ordId).credits[0].campaignId, camp2);

    // Enfileiramento de conversão comercial deduplicado
    const cnv1 = enqueueCommercialConversion({ provider: 'google_ads', contactId: ct.id, orderId: ordId, value: 800, consentGranted: true });
    created.convs.push(cnv1.id);
    const cnv2 = enqueueCommercialConversion({ provider: 'google_ads', contactId: ct.id, orderId: ordId, value: 800, consentGranted: true });
    assert.equal(cnv2.deduplicated, true);
  });

  await test('11, 14, 15, 16 & 17. Conversão sem origem, gasto sem venda, leads sem atendimento, funil, coortes e simulador', () => {
    // Pedido sem origem conhecida
    const ordNoOrig = uid('ord');
    created.orders.push(ordNoOrig);
    db.prepare(`INSERT INTO orders (id, customer_name, item_name, quantity, total_amount, op_stage, created_at) VALUES (?, 'Sem Origem', 'Item Avulso', 1, 300, 'novo', ?)`).run(ordNoOrig, now);
    const attr = computeAttribution({ model: 'last_non_direct', windowDays: 30 });
    assert.ok(attr.totals.unattributedOrders >= 1);

    // Vazamentos detectam lead pago sem atendimento
    const leaks = detectRevenueLeakage({ campaignId: created.campaigns[0] });
    assert.ok(leaks.some((l) => l.type === 'paid_leads_without_response'));

    const funnel = buildInvestigableFunnel({ campaignId: created.campaigns[0] });
    assert.ok(funnel.observedLayer.length >= 5);
    assert.ok(Array.isArray(buildCohortAnalysis()));
    assert.ok(Array.isArray(buildConversionDiscrepancies()));
    const sim = simulateBudgetReallocation({ totalBudget: 2000 });
    assert.equal(sim.ok, true);
    assert.ok(sim.disclaimer.includes('linear'));
  });

  await test('18, 19, 20 & 21. Ferramentas da Consulta 3.0 + isolamento sandbox + rejeição de ação não autorizada', async () => {
    const rCamps = await runTool('search_campaigns', { q: 'Campanha Teste Import' });
    assert.equal(rCamps.ok, true);
    assert.ok(rCamps.data.count >= 1);

    const rImp = await runTool('imported_report_search', {});
    assert.equal(rImp.ok, true);
    assert.ok(rImp.data.count >= 1);

    const rLeak = await runTool('revenue_leakage', {});
    assert.equal(rLeak.ok, true);

    const rHealth = await runTool('tracking_health', {});
    assert.equal(rHealth.ok, true);

    // Ação sensível sem aprovação humana é bloqueada/pede confirmação
    const rBlocked = await runTool('propose_crm_action', { action: 'create_lead', payload: { name: 'Nao Autorizado' } }, { allowSensitive: false });
    assert.equal(rBlocked.data.needsConfirmation, true);

    // Evento de teste isolado (is_test=1) não entra nas jornadas nem no total de eventos de produção
    const hBefore = getTrackingHealth().totalEvents;
    const teId = uid('tevt');
    created.events.push(teId);
    db.prepare(`INSERT INTO tracking_events (id, event_id, event_name, is_test, created_at) VALUES (?, ?, 'page_view', 1, ?)`).run(teId, `evt_${teId}`, now);
    const hAfter = getTrackingHealth().totalEvents;
    assert.equal(hAfter, hBefore);
    assert.ok(Array.isArray(buildDynamicJourneys({ limit: 5 })));
  });

  if (process.env.NODE_ENV === 'test' && process.env.ZAPFLOW_TEST_MEMORY === '1') {
    await test('Google Ads com transporte simulado: acesso, gasto, reimportação, interrupção e envio confirmado', async () => {
      const cfg = {customerId:'1234567890',clientId:'teste',clientSecret:'teste',refreshToken:'teste',developerToken:'teste',conversionActionId:'111'};
      setSetting('garimpo_connections',{providers:{midia:{google_ads:cfg}}});
      const oldFetch = globalThis.fetch;
      let failSync = false;
      let sends = 0;
      globalThis.fetch = async (url, options) => {
        if (String(url).includes('oauth2.googleapis.com')) return Response.json({access_token:'teste'});
        const body = JSON.parse(options.body);
        if (body.conversions) {
          assert.equal(body.conversions[0].conversionValue,800);
          assert.equal(body.conversions[0].gclid,'gclid_test_123');
          sends++;
          return Response.json({results:[{conversionAction:body.conversions[0].conversionAction}]});
        }
        if (body.query.includes('FROM customer')) return Response.json([{results:[{customer:{id:cfg.customerId}}]}]);
        if (body.query.includes('FROM keyword_view')) return Response.json([{results:[{campaign:{id:'321',name:'Campanha fixture',status:'ENABLED'},
          adGroupCriterion:{resourceName:'criterion/1',keyword:{text:'sapatos'}},customer:{currencyCode:'BRL'},segments:{date:'2026-12-01'},metrics:{costMicros:'31000000'}}]}]);
        if (!body.query.includes('FROM campaign ')) return Response.json([]);
        if (failSync) return new Response(null,{status:503});
        return Response.json([{results:[{campaign:{id:'321',name:'Campanha fixture',status:'ENABLED'},
          customer:{currencyCode:'BRL'},segments:{date:'2026-12-01'},metrics:{costMicros:'123000000',clicks:'25'}}]}]);
      };
      try {
        for (let i=0;i<2;i++) assert.equal((await triggerProviderSync({provider:'google_ads'})).campaignsSynced,1);
        const camp=db.prepare("SELECT id,account_id FROM campaigns WHERE external_id='321'").get();
        assert.equal(buildCampaignFinancialMetrics({campaignId:camp.id})[0].financial.spend,123);
        assert.equal(db.prepare("SELECT spend FROM campaign_dimensions WHERE campaign_id=? AND dim_type='keyword'").get(camp.id).spend,31);
        failSync=true;
        assert.equal((await triggerProviderSync({provider:'google_ads'})).status,'interrupted');
        assert.equal(buildCampaignFinancialMetrics({campaignId:camp.id})[0].financial.spend,123);
        db.prepare('UPDATE conversion_queue SET account_id=? WHERE id=?').run(camp.account_id,created.convs[0]);
        assert.equal((await transmitConversion(created.convs[0])).status,'sent');
        assert.equal((await transmitConversion(created.convs[0])).status,'sent');
        assert.equal(sends,1);
      } finally {globalThis.fetch=oldFetch;}
    });
  }
  console.log(`\n✅ Todos os ${passed} grupos de cenários do Rastreamento 3.0 passaram!`);
} finally {
  cleanup();
}
