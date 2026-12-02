/**
 * Suíte isolada — FINAL POLISH 03 | Consulta, Mapa ao vivo, Autoaprender, IA BYOK, APIs e Perfil.
 * Roda exclusivamente em SQLite :memory: (jamais toca em data/crm.sqlite).
 */
process.env.NODE_ENV = 'test';
process.env.ZAPFLOW_TEST_MEMORY = '1';

import assert from 'node:assert/strict';

const { db, DB_PATH, setSetting, uid } = await import('../server/db.mjs');
if (DB_PATH !== ':memory:') {
  throw new Error(`ABORTADO: banco não está em memória (${DB_PATH}). Rode com NODE_ENV=test ZAPFLOW_TEST_MEMORY=1.`);
}

const {
  upsertConsultChat,
  listConsultChats,
  getConsultChatsCounts,
  archiveConsultChat,
  deleteConsultChat,
} = await import('../server/consult-history.mjs');
const { rebuildKnowledgeGraph, getLiveMindMap } = await import('../server/intel/graph.mjs');
const {
  getAutoLearnStatus,
  setAutoLearnConfig,
  runAutoLearningPass,
  maybeAutoLearnFromInvestigation,
} = await import('../server/intel/learning-auto.mjs');
const { saveLearning, updateLearning, listLearnings } = await import('../server/intel/memory.mjs');
const {
  getConsultAiStatus,
  setConsultAiPreference,
  testConsultAiConnection,
  formatFriendlyAiError,
} = await import('../server/ai.mjs');
const { reason } = await import('../server/intel/reasoner.mjs');
const { validateCatalogPayload, listCatalogTools } = await import('../server/intel/catalog-runtime.mjs');
const { saveProfileAvatarFromDataUrl, removeProfileAvatar, readSystemConfig } = await import('../server/garimpo-system.mjs');

const tests = [];
function test(name, fn) {
  tests.push({ name, fn });
}

test('1. Histórico da Consulta: arquivar, desarquivar, contagem e exclusão', () => {
  const c1 = upsertConsultChat({
    turns: [{ id: 'u1', role: 'user', text: 'como está o funil hoje' }],
    focus: null,
  });
  const c2 = upsertConsultChat({
    turns: [{ id: 'u2', role: 'user', text: 'analise os clientes' }],
    focus: null,
  });
  assert.equal(c1.ok, true);
  assert.equal(c2.ok, true);

  const arch = archiveConsultChat(c1.id, true);
  assert.equal(arch.ok, true);
  assert.equal(arch.archived, true);

  const activeList = listConsultChats(20, { archived: false });
  const archivedList = listConsultChats(20, { archived: true });
  assert.equal(activeList.some((x) => x.id === c1.id), false);
  assert.equal(archivedList.some((x) => x.id === c1.id), true);

  const counts = getConsultChatsCounts();
  assert.ok(counts.archived >= 1);

  const unarch = archiveConsultChat(c1.id, false);
  assert.equal(unarch.archived, false);
  assert.equal(listConsultChats(20, { archived: false }).some((x) => x.id === c1.id), true);

  const del = deleteConsultChat(c2.id);
  assert.equal(del.ok, true);
  assert.equal(listConsultChats(20, { archived: 'all' }).some((x) => x.id === c2.id), false);
});

test('2. Mapa ao vivo: relacionamentos reais sem conexões fictícias e com routeTab', () => {
  const now = new Date().toISOString();
  const cid = uid('ct');
  db.prepare(
    `INSERT INTO contacts (id, name, phone, stage, deal_value, origin_campaign, origin_source, created_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?)`
  ).run(cid, 'Helena Rocha', '5511988887777', 'fechado', 2400, 'Campanha Q4', 'instagram', now);
  db.prepare(
    `INSERT INTO proposals (id, contact_id, title, amount, content_md, status, created_at)
     VALUES (?, ?, ?, ?, ?, ?, ?)`
  ).run(uid('prop'), cid, 'Proposta Consultoria', 2400, '# Proposta', 'sent', now);
  db.prepare(
    `INSERT INTO meetings (id, contact_id, title, scheduled_at, meet_url, notes, status, created_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?)`
  ).run(uid('meet'), cid, 'Alinhamento Helena', now, '', '', 'scheduled', now);

  rebuildKnowledgeGraph();
  const map = getLiveMindMap({ limit: 100 });
  assert.equal(map.live, true);
  assert.equal(map.nodes.some((n) => n.type === 'hub'), false, 'Não deve criar hub artificial decorativo');
  const contactNode = map.nodes.find((n) => n.id === `contact:${cid}`);
  assert.ok(contactNode);
  assert.equal(contactNode.routeTab, 'customers');
  assert.ok(map.edgeDetails.some((e) => e.src === `campaign:Campanha Q4` && e.dst === `contact:${cid}` && e.rel === 'gerou_lead'));
  assert.ok(map.edgeDetails.some((e) => e.src === `contact:${cid}` && e.rel === 'proposta'));
  assert.ok(map.edgeDetails.some((e) => e.src === `contact:${cid}` && e.rel === 'reuniao'));
});

test('3. Autoaprender: toggle ativar/desativar, pausar aprendizado e filtro de relevância', () => {
  const s0 = getAutoLearnStatus();
  assert.equal(s0.config.enabled, true);

  // Desativa e garante que não grava nada automaticamente
  setAutoLearnConfig({ enabled: false });
  const blocked = runAutoLearningPass();
  assert.equal(blocked.ok, false);
  assert.equal(blocked.disabled, true);

  const skippedHook = maybeAutoLearnFromInvestigation('leads parados', {
    ok: true,
    confidence: 0.9,
    data: { stale: { leads: Array.from({ length: 6 }, (_, i) => ({ id: `c${i}`, name: `L${i}`, stage: 'novo' })) } },
  });
  assert.equal(skippedHook, null);

  // Reativa e testa criação/pausa/reativação de aprendizado
  setAutoLearnConfig({ enabled: true });
  const saved = saveLearning({
    kind: 'observation',
    title: 'Clientes B2B pedem boleto',
    body: 'Observado em 4 propostas fechadas.',
    origin: 'consulta-manual',
    confidence: 0.85,
  });
  assert.equal(saved.ok, true);

  const paused = updateLearning(saved.id, { active: false });
  assert.equal(paused.ok, true);
  assert.equal(paused.learning.active, false);
  assert.equal(listLearnings({ includeInactive: false }).some((l) => l.id === saved.id), false);
  assert.equal(listLearnings({ includeInactive: true }).some((l) => l.id === saved.id), true);

  const resumed = updateLearning(saved.id, { active: true });
  assert.equal(resumed.learning.active, true);
});

test('4. Seletor IA BYOK na Consulta + Reasoning Engine + Telemetria financeira + Fallback', async () => {
  // Configura provedor OpenAI no padrão de ai_config (centralizado)
  setSetting('ai_config', {
    provider: 'openai',
    model: 'gpt-4o-mini',
    apiKey: 'sk-test-1234567890',
    baseUrl: '',
  });

  const sel = setConsultAiPreference({ mode: 'llm', provider: 'openai', model: 'gpt-4o-mini' });
  assert.equal(sel.ok, true);
  assert.equal(getConsultAiStatus().mode, 'llm');

  // Mock fetch simulando resposta OpenAI com usage real
  const okFetch = async () => ({
    ok: true,
    status: 200,
    json: async () => ({
      id: 'chatcmpl_test_1',
      model: 'gpt-4o-mini',
      choices: [{ message: { content: 'Resumo com evidências reais do CRM: Helena Rocha está fechada em R$ 2.400.' } }],
      usage: { prompt_tokens: 180, completion_tokens: 45 },
    }),
  });

  const testOk = await testConsultAiConnection({ provider: 'openai', model: 'gpt-4o-mini', fetchImpl: okFetch });
  assert.equal(testOk.ok, true);

  const reasoned = await reason('como está a operação do CRM hoje?', { fetchImpl: okFetch });
  assert.ok(reasoned);
  assert.equal(reasoned.aiEngine?.usedLlm, true);
  assert.equal(reasoned.aiEngine?.provider, 'openai');

  // Confirma que a telemetria financeira gravou eventos no módulo consult
  const events = db.prepare("SELECT * FROM ai_usage_events WHERE module = 'consult'").all();
  assert.ok(events.length >= 2, `Esperava >=2 eventos de telemetria consult, veio ${events.length}`);
  assert.ok(events.some((e) => e.feature === 'investigation_synthesis' && e.status === 'ok'));

  // Testa erro compreensível + fallback automático local quando LLM falha com 401
  const failFetch = async () => ({
    ok: false,
    status: 401,
    json: async () => ({ error: { message: 'Incorrect API key provided' } }),
  });
  const testFail = await testConsultAiConnection({ provider: 'openai', model: 'gpt-4o-mini', fetchImpl: failFetch });
  assert.equal(testFail.ok, false);
  assert.match(testFail.error, /Chave de API inválida/i);

  const fallbackRes = await reason('visão geral do funil', { fetchImpl: failFetch });
  assert.ok(fallbackRes?.answer);
  assert.equal(fallbackRes.aiEngine?.usedLlm, false);
  assert.match(fallbackRes.aiEngine?.fallbackReason || '', /Chave de API inválida/i);

  // Volta para modo local e garante zero chamadas externas
  let calledExternal = false;
  setConsultAiPreference({ mode: 'local' });
  const localRes = await reason('visão geral do funil', {
    fetchImpl: async () => {
      calledExternal = true;
      throw new Error('Não deveria chamar LLM no modo local');
    },
  });
  assert.equal(calledExternal, false);
  assert.equal(localRes?.aiEngine?.mode, 'local');
  assert.match(formatFriendlyAiError('ECONNREFUSED', 'ollama'), /Ollama local/i);
});

test('5. Validação rigorosa de payload das APIs públicas (rejeita HTTP 200 enganoso)', () => {
  const restLegacy = validateCatalogPayload(
    { id: 'cat_restcountries' },
    'application/json',
    '{"success":false,"errors":[{"message":"deprecated"}]}',
    { success: false, errors: [{ message: 'deprecated' }] },
    50
  );
  assert.equal(restLegacy.ok, false);

  const viacepErr = validateCatalogPayload({ id: 'cat_viacep' }, 'application/json', '{"erro":true}', { erro: true }, 13);
  assert.equal(viacepErr.ok, false);

  const cfHtml = validateCatalogPayload(
    { id: 'cat_cnpj' },
    'text/html',
    '<!DOCTYPE html><html><title>Just a moment...</title>Cloudflare</html>',
    null,
    68
  );
  assert.equal(cfHtml.ok, false);

  const imgOk = validateCatalogPayload({ id: 'cat_qrcode', expectBinary: true }, 'image/png', '', null, 400);
  assert.equal(imgOk.ok, true);

  const tools = listCatalogTools({ limit: 150 });
  assert.ok(tools.length >= 116);
});

test('6. Perfil e upload seguro de foto: valida magic bytes, formato, tamanho e remoção', () => {
  // Rejeita SVG (XSS)
  const badSvg = saveProfileAvatarFromDataUrl('data:image/svg+xml;base64,PHN2Zz48L3N2Zz4=');
  assert.equal(badSvg.ok, false);

  // Rejeita PNG falsificado (magic bytes inválidos)
  const fakePng = saveProfileAvatarFromDataUrl(`data:image/png;base64,${Buffer.from('not-a-real-png-file-at-all').toString('base64')}`);
  assert.equal(fakePng.ok, false);

  // Aceita PNG válido (magic bytes 89 50 4E 47 0D 0A 1A 0A + padding)
  const realPngBytes = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00, 0x00, 0x00, 0x0d, 0x49, 0x48, 0x44, 0x52]);
  const saved = saveProfileAvatarFromDataUrl(`data:image/png;base64,${realPngBytes.toString('base64')}`);
  assert.equal(saved.ok, true);
  assert.match(saved.avatarUrl, /^\/api\/uploads\/avatars\/profile_[a-f0-9]+\.png$/);
  assert.equal(readSystemConfig().operatorAvatar, saved.avatarUrl);

  // Remove e limpa arquivo do disco
  const removed = removeProfileAvatar();
  assert.equal(removed.ok, true);
  assert.equal(readSystemConfig().operatorAvatar, '');
});

let passed = 0;
for (const t of tests) {
  try {
    await t.fn();
    passed += 1;
    console.log(`✓ ${t.name}`);
  } catch (err) {
    console.error(`✗ ${t.name}\n `, err?.stack || err);
    process.exitCode = 1;
  }
}

console.log(`\nFINAL POLISH 03: ${passed}/${tests.length} testes aprovados (DB: ${DB_PATH})`);
