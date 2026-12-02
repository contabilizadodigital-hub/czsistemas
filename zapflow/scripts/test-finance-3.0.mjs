/**
 * ZapFlow Financeiro 3.0 — Validação Funcional Completa (18 cenários obrigatórios).
 * Executar SEMPRE isolado em memória:
 *   NODE_ENV=test ZAPFLOW_TEST_MEMORY=1 node scripts/test-finance-3.0.mjs
 */
import assert from 'node:assert/strict';

if (process.env.NODE_ENV !== 'test' || process.env.ZAPFLOW_TEST_MEMORY !== '1') {
  throw new Error('Execute com NODE_ENV=test ZAPFLOW_TEST_MEMORY=1 para usar o banco isolado em memória.');
}

import { db, uid } from '../server/db.mjs';
import { callBYOK } from '../server/ai.mjs';
import {
  calculateAiCost,
  getAgentProfitability,
  getAiUsageAnalytics,
  getBudgetStatuses,
  getConsultationCostAnalysis,
  recordAiUsage,
  saveBudget,
  setFxRate,
  upsertAiPrice,
} from '../server/ai-metering.mjs';
import {
  commitFinanceImport,
  computeFinancialOverview,
  createAccountTransfer,
  createContract,
  createFinancialEntry,
  createProjectOrCostCenter,
  getCampaignProfitability,
  getProjectProfitability,
  previewFinanceImport,
  registerEntryPayment,
  registerEntryRefund,
  revertFinanceImport,
  syncOrderToFinance,
} from '../server/finance-v3.mjs';
import { recordTouchpoint } from '../server/tracking-v3.mjs';
import { reason } from '../server/intel/reasoner.mjs';

console.log('=== ZapFlow Financeiro 3.0 — Validação Funcional (18 cenários) ===');

// Limpa seed demo no banco em memória para validar base zerada com exatidão
db.exec('DELETE FROM fin_entries; DELETE FROM orders; DELETE FROM expenses; DELETE FROM proposals;');

// Garantir estado inicial limpo: margem e saúde não podem ser 100% com base zerada!
const emptyOv = computeFinancialOverview({ days: 30 });
assert.equal(emptyOv.summary.operatingMarginPct, null, 'Margem deve ser null quando faturamento é zero');
assert.equal(emptyOv.summary.healthScore, null, 'Saúde financeira deve ser null sem dados');
console.log('  ✓ 0. Base zerada não exibe margem 100% nem saúde 100%');

// 1. Receita sem pagamento
const c1 = uid('cnt');
db.prepare("INSERT INTO contacts (id, name, phone, stage, niche, deal_value, dossier_json, created_at) VALUES (?, 'Cliente Alpha', '5511911110001', 'fechado', 'geral', 1500, '{}', ?)").run(
  c1,
  new Date().toISOString()
);
const ord1 = {
  id: uid('ord'),
  contact_id: c1,
  customer_name: 'Cliente Alpha',
  item_name: 'Implantação CRM',
  quantity: 1,
  total_amount: 1500,
  op_stage: 'recebido',
  notes: '',
  created_at: new Date().toISOString(),
};
db.prepare('INSERT INTO orders (id, contact_id, customer_name, item_name, quantity, total_amount, op_stage, notes, created_at) VALUES (?, ?, ?, ?, 1, ?, ?, ?, ?)').run(
  ord1.id,
  ord1.contact_id,
  ord1.customer_name,
  ord1.item_name,
  ord1.total_amount,
  ord1.op_stage,
  ord1.notes,
  ord1.created_at
);
const ordEntryId = syncOrderToFinance(ord1);
const ovAfterOrder = computeFinancialOverview({ days: 30 });
assert.equal(ovAfterOrder.summary.billedBrl, 1500, 'Faturado deve ser R$ 1500');
assert.equal(ovAfterOrder.summary.receivedBrl, 0, 'Pedido sem pagamento NÃO pode entrar como receita recebida');
assert.equal(ovAfterOrder.summary.arOpenBrl, 1500, 'A receber deve ser R$ 1500');
console.log('  ✓ 1. Receita sem pagamento (pedido != caixa recebido)');

// 2. Pagamento parcial + precisão monetária em centavos
const p1 = registerEntryPayment(ordEntryId, { amount: 500.1, method: 'pix' });
assert.equal(p1.entry.status, 'partial');
assert.equal(p1.entry.paid_cents, 50010);
const p2 = registerEntryPayment(ordEntryId, { amount: 999.9, method: 'pix' });
assert.equal(p2.entry.status, 'paid');
assert.equal(p2.entry.paid_cents, 150000);
console.log('  ✓ 2. Pagamento parcial e liquidação exata em centavos');

// 3. Despesa recorrente
const recExp = createFinancialEntry({
  entry_type: 'expense',
  title: 'Servidor Cloud VPS',
  category_name: 'Hospedagem & Infraestrutura',
  cost_type: 'fixed',
  amount: 250,
  recurrence_rule: 'monthly',
  recurrence_count: 3,
  due_date: new Date().toISOString().slice(0, 10),
});
assert.equal(recExp.entries.length, 3);
assert.notEqual(recExp.entries[0].due_date, recExp.entries[1].due_date);
console.log('  ✓ 3. Despesa recorrente (3 meses gerados com datas distintas)');

// 4. Contrato parcelado + proteção contra duplicação com pedido vinculado
const ctr1 = createContract({
  kind: 'client',
  title: 'Contrato Retainer Anual',
  contact_id: c1,
  total: 3000,
  installments: 3,
  periodicity: 'monthly',
  start_date: new Date().toISOString().slice(0, 10),
  end_date: new Date(Date.now() + 15 * 86400_000).toISOString().slice(0, 10),
  generate_entries: true,
});
assert.equal(ctr1.generatedEntries.length, 3);
assert.equal(
  ctr1.generatedEntries.reduce((s, e) => s + e.amount_cents, 0),
  300000
);
const ctrDupOrder = createContract({
  kind: 'client',
  title: 'Contrato já no pedido',
  contact_id: c1,
  linked_order_id: ord1.id,
  total: 1500,
  installments: 1,
  generate_entries: true,
});
assert.equal(ctrDupOrder.generatedEntries.length, 0);
assert.equal(ctrDupOrder.skippedDueToLinkedOrder, true);
console.log('  ✓ 4. Contrato parcelado (3x) + bloqueio de duplicação com pedido');

// 5. Estorno
const refRes = registerEntryRefund(ordEntryId, { amount: 300, note: 'Estorno parcial negociado' });
assert.equal(refRes.entry.refunded_cents, 30000);
const ovAfterRefund = computeFinancialOverview({ days: 30 });
assert.equal(ovAfterRefund.summary.receivedBrl, 1200, 'Receita recebida deve refletir estorno (1500 - 300 = 1200)');
console.log('  ✓ 5. Estorno reduzindo caixa recebido e receita líquida');

// 6. Transferência entre contas (sem inflar receita nem despesa)
const beforeTrf = computeFinancialOverview({ days: 30 });
const trf = createAccountTransfer({ fromAccountId: 'acc_main', toAccountId: 'acc_cash', amount: 400, note: 'Troco caixa' });
assert.equal(trf.ok, true);
const afterTrf = computeFinancialOverview({ days: 30 });
assert.equal(afterTrf.summary.receivedBrl, beforeTrf.summary.receivedBrl, 'Transferência não pode inflar receita');
assert.equal(afterTrf.summary.paidExpensesBrl, beforeTrf.summary.paidExpensesBrl, 'Transferência não pode inflar despesa');
const accMain = afterTrf.accounts.find((a) => a.id === 'acc_main');
const accCash = afterTrf.accounts.find((a) => a.id === 'acc_cash');
assert.equal(accMain.balanceBrl, 800);
assert.equal(accCash.balanceBrl, 400);
console.log('  ✓ 6. Transferência entre contas preserva receita/despesa e ajusta saldos');

// 7. Importação CSV + bloqueio de arquivo duplicado + undo
const csv = 'Data;Descrição;Valor;Tipo\n2026-12-01;Assinatura Figma;120,50;Despesa\n2026-12-01;Consultoria Avulsa;600,00;Receita\n';
const prevImp = previewFinanceImport({ filename: 'extrato-dez.csv', rawText: csv });
assert.equal(prevImp.stats.validRows, 2);
const commImp = commitFinanceImport({ filename: 'extrato-dez.csv', rawText: csv });
assert.equal(commImp.inserted, 2);
let dupBlocked = false;
try {
  commitFinanceImport({ filename: 'extrato-dez.csv', rawText: csv });
} catch {
  dupBlocked = true;
}
assert.equal(dupBlocked, true, 'Arquivo financeiro duplicado deve ser bloqueado');
const revImp = revertFinanceImport(commImp.importId);
assert.equal(revImp.deletedEntries, 2);
console.log('  ✓ 7. Importação CSV, bloqueio de duplicata e desfazer');

// 8. Campanha já contabilizada (sem dupla contagem entre Rastreamento e Financeiro)
const cmpId = uid('cmp');
const nowIso = new Date().toISOString();
db.prepare(
  `INSERT INTO campaigns (id, provider, name, objective, status, budget, spend, currency, start_date, utm_source, utm_medium, utm_campaign, data_source, is_paid, created_at, updated_at)
   VALUES (?, 'google_ads', 'Google Search CRM', 'leads', 'active', 1000, 500, 'BRL', ?, 'google', 'cpc', 'search_crm', 'import', 1, ?, ?)`
).run(cmpId, nowIso.slice(0, 10), nowIso, nowIso);
recordTouchpoint({ contactId: c1, campaignId: cmpId, source: 'google', medium: 'cpc', campaign: 'search_crm', quality: 'confirmed_id' });
createFinancialEntry({
  entry_type: 'expense',
  title: 'Fatura Google Ads — Search CRM',
  category_name: 'Tráfego Pago & Mídia',
  cost_type: 'variable',
  amount: 500,
  campaign_id: cmpId,
  origin_type: 'campaign',
  origin_ref_id: cmpId,
  status: 'paid',
});
const campProf = getCampaignProfitability({ days: 30 }).find((x) => x.campaignId === cmpId);
assert.equal(campProf.mediaSpendBrl, 500, 'Não pode somar 500 do tracking + 500 do financeiro');
assert.equal(campProf.doubleCountPrevented, true);
console.log('  ✓ 8. Campanha já contabilizada no financeiro sem dupla contagem');

// 9 & 10 & 11. Consumo de tokens por agente, pela Consulta e Retry via callBYOK instrumentado
let attemptNo = 0;
const mockOpenAiRetry = async () => {
  attemptNo += 1;
  if (attemptNo < 3) return { ok: false, status: 429, json: async () => ({ error: { message: 'Rate limit 429' } }) };
  return {
    ok: true,
    status: 200,
    json: async () => ({
      id: 'chatcmpl_test_1',
      model: 'gpt-4o-mini',
      choices: [{ message: { content: 'Resposta comercial enviada ao cliente.' } }],
      usage: {
        prompt_tokens: 1000,
        completion_tokens: 200,
        prompt_tokens_details: { cached_tokens: 400 },
      },
    }),
  };
};
const agRes = await callBYOK({
  system: 'Você é Clara, SDR.',
  messages: [{ role: 'user', content: 'Quero saber o preço do CRM.' }],
  providerOverride: 'openai',
  modelOverride: 'gpt-4o-mini',
  apiKeyOverride: 'sk-test-fake',
  maxRetries: 2,
  fetchImpl: mockOpenAiRetry,
  telemetry: {
    module: 'agents',
    feature: 'whatsapp_reply',
    agentId: 'ag_sdr',
    agentName: 'Clara · Triagem & SDR',
    contactId: c1,
    contextParts: { agent: 'Você é Clara, SDR.', user: 'Quero saber o preço do CRM.' },
  },
});
assert.equal(agRes.ok, true);
assert.equal(agRes.usage.inputTokens, 1000);
assert.equal(agRes.usage.cacheReadTokens, 400);
const agRow = db.prepare('SELECT * FROM ai_usage_events WHERE id = ?').get(agRes.telemetry.id);
assert.equal(agRow.retry_count, 2, 'Deve registrar 2 retries');
assert.equal(agRow.calls_count, 3, 'Deve registrar 3 tentativas');

// Consulta
const invId = uid('inv');
recordAiUsage({
  provider: 'openai',
  requestedModel: 'gpt-4o',
  usedModel: 'gpt-4o',
  module: 'consult',
  feature: 'investigation_planning',
  investigationId: invId,
  inputTokens: 2500,
  outputTokens: 350,
  roundsCount: 2,
  toolsUsed: ['financial_snapshot', 'ai_usage_summary'],
  contextParts: { system: 'Planejador Consulta', investigation: 'Quanto gastei com IA?' },
});
const consultCost = getConsultationCostAnalysis({ days: 30 });
assert.equal(consultCost.investigationsCount >= 1, true);
assert.equal(consultCost.totalTokens >= 2850, true);
const agProf = getAgentProfitability({ days: 30 }).find((a) => a.agentName === 'Clara · Triagem & SDR');
assert.equal(agProf.calls >= 1, true);
assert.equal(agProf.costBrl > 0, true);
console.log('  ✓ 9, 10 & 11. Telemetria de agente, Consulta e retry via callBYOK');

// 12. Modelo com preço desconhecido (não inventa preço!)
const unknownCost = calculateAiCost({ provider: 'custom_vendor', model: 'mystery-llm-99b', inputTokens: 10000, outputTokens: 2000 });
assert.equal(unknownCost.costStatus, 'unavailable');
assert.equal(unknownCost.estimatedCostBrlMicro, null);
console.log('  ✓ 12. Modelo com preço desconhecido retorna costStatus=unavailable sem inventar tarifa');

// 13. Modelo local (Ollama) — não tratado como custo operacional zero!
const ollamaNoInfra = calculateAiCost({ provider: 'ollama', model: 'llama3.1:8b', inputTokens: 5000, outputTokens: 1000 });
assert.equal(ollamaNoInfra.billingMode, 'local_infra');
assert.equal(ollamaNoInfra.costStatus, 'unavailable', 'Sem custo de infra configurado não deve fingir R$ 0,00 operacional');
upsertAiPrice({ provider: 'ollama', model_pattern: 'llama3.1', billing_mode: 'local_infra', currency: 'BRL', infra_cost_per_call_brl: 0.05 });
const ollamaWithInfra = calculateAiCost({ provider: 'ollama', model: 'llama3.1:8b', inputTokens: 5000, outputTokens: 1000 });
assert.equal(ollamaWithInfra.costStatus, 'estimated');
assert.equal(ollamaWithInfra.estimatedCostOrig, 0.05);
console.log('  ✓ 13. Modelo local (Ollama) com tratamento próprio de infraestrutura');

// 14. Tokens de cache (OpenAI sem dupla contagem vs Anthropic separado)
// gpt-4o-mini: input=0.15/1M, cache_read=0.075/1M, output=0.60/1M
// 1M prompt_tokens com 400k cached -> 600k * 0.15 + 400k * 0.075 = 0.09 + 0.03 = USD 0.12
const cacheOpenAi = calculateAiCost({ provider: 'openai', model: 'gpt-4o-mini', inputTokens: 1_000_000, cacheReadTokens: 400_000, outputTokens: 0 });
assert.equal(Number(cacheOpenAi.estimatedCostOrig.toFixed(4)), 0.12, 'Cache OpenAI não pode ser cobrado duas vezes');
// claude-3-5-sonnet: input=3.00/1M, cache_read=0.30/1M (separado do input) -> 1M*3 + 1M*0.30 = 3.30
const cacheAnthropic = calculateAiCost({ provider: 'anthropic', model: 'claude-3-5-sonnet', inputTokens: 1_000_000, cacheReadTokens: 1_000_000, outputTokens: 0 });
assert.equal(Number(cacheAnthropic.estimatedCostOrig.toFixed(4)), 3.3, 'Cache Anthropic somado separadamente');
console.log('  ✓ 14. Tokens de cache sem dupla contagem (OpenAI vs Anthropic)');

// 15. Custos em moedas diferentes (USD e EUR com câmbio registrado)
setFxRate({ fromCurrency: 'EUR', rate: 6.5, source: 'test_fx' });
upsertAiPrice({ provider: 'mistral', model_pattern: 'mistral-large', currency: 'EUR', input_per_1m: 2.0, output_per_1m: 6.0 });
const eurCost = calculateAiCost({ provider: 'mistral', model: 'mistral-large', inputTokens: 1_000_000, outputTokens: 0 });
assert.equal(eurCost.currency, 'EUR');
assert.equal(eurCost.fxRate, 6.5);
assert.equal(Number((eurCost.estimatedCostBrlMicro / 1_000_000).toFixed(2)), 13.0);
console.log('  ✓ 15. Custos em moedas distintas (USD/EUR) com taxa de câmbio registrada');

// 16. Orçamento excedido (alerta vs bloqueio explícito)
const bud = saveBudget({
  scope_type: 'ai',
  scope_id: '*',
  scope_label: 'Teto estrito de teste IA',
  period: 'monthly',
  limitBrl: 0.01,
  enforce_block: true,
});
assert.equal(bud.exceeded, true);
const blockedCall = await callBYOK({
  system: 'Teste',
  messages: [{ role: 'user', content: 'Oi' }],
  providerOverride: 'openai',
  modelOverride: 'gpt-4o',
  apiKeyOverride: 'sk-test-fake',
  fetchImpl: mockOpenAiRetry,
  telemetry: { module: 'agents', feature: 'whatsapp_reply' },
});
assert.equal(blockedCall.ok, false);
assert.equal(blockedCall.budgetBlocked, true, 'Deve bloquear quando enforce_block=1 e teto excedido');
// Desativa orçamento de teste para não bloquear os próximos passos
db.prepare('UPDATE ai_budgets SET active = 0 WHERE id = ?').run(bud.id);
console.log('  ✓ 16. Orçamento excedido detectado e bloqueio explícito respeitado');

// 17. Rentabilidade por projeto (receita + despesa direta + IA + rateio explícito)
const prj = createProjectOrCostCenter({
  name: 'Projeto Implantação Alpha',
  kind: 'project',
  contact_id: c1,
  budget: 5000,
  allocation_rule: 'equal',
});
createFinancialEntry({ entry_type: 'income', title: 'Entrega Projeto Alpha', amount: 4000, project_id: prj.project.id, status: 'paid' });
createFinancialEntry({ entry_type: 'expense', title: 'Freelancer Design Alpha', amount: 1000, project_id: prj.project.id, cost_type: 'direct', status: 'paid' });
createFinancialEntry({ entry_type: 'expense', title: 'Infra Compartilhada', amount: 200, is_shared: true, status: 'paid' });
recordAiUsage({
  provider: 'openai',
  requestedModel: 'gpt-4o',
  usedModel: 'gpt-4o',
  module: 'projects',
  feature: 'analysis',
  projectId: prj.project.id,
  inputTokens: 100_000,
  outputTokens: 50_000,
});
const prjProf = getProjectProfitability({ days: 90 }).find((p) => p.id === prj.project.id);
assert.equal(prjProf.revenueBrl, 4000);
assert.equal(prjProf.directExpensesBrl, 1000);
assert.equal(prjProf.sharedAllocatedBrl, 200);
assert.equal(prjProf.aiCostBrl > 0, true);
assert.equal(prjProf.profitBrl < 2800 && prjProf.profitBrl > 2700, true);
console.log('  ✓ 17. Rentabilidade por projeto (receita - direto - IA - rateio explícito)');

// 18. Consulta financeira cruzando múltiplos módulos
const q1 = await reason('Quanto gastei com inteligência artificial este mês e qual modelo consumiu mais?');
assert.equal(q1?.ok, true);
assert.equal(q1.toolsUsed.includes('ai_usage_summary'), true);
assert.match(q1.answer, /Consumo de IA/i);

const q2 = await reason('Quais contratos vencem nos próximos 30 dias e quanto tenho para receber e pagar?');
assert.equal(q2?.ok, true);
assert.equal(q2.toolsUsed.includes('contract_financial_status'), true);
assert.equal(q2.toolsUsed.includes('accounts_receivable'), true);
assert.match(q2.answer, /Contrato Retainer Anual/i);

const q3 = await reason('Qual projeto possui a menor margem?');
assert.equal(q3?.ok, true);
assert.equal(q3.toolsUsed.includes('project_profitability'), true);
assert.match(q3.answer, /Projeto Implantação Alpha/i);
console.log('  ✓ 18. Consulta financeira cruzando IA, Contratos, Receber/Pagar e Projetos');

console.log('\n✅ Todos os 18 cenários do Financeiro 3.0 passaram!');
