// ============================================================================
// Suíte de Validação Operacional em Base Isolada (:memory:)
// Final Polish 02 — Catálogo 3.0, Composição, Estoque, Fornecedores,
// Reposição Inteligente, Rotinas Automáticas, Agentes e Reasoning Engine.
// ============================================================================

process.env.NODE_ENV = 'test';
process.env.ZAPFLOW_TEST_MEMORY = '1';

import assert from 'node:assert/strict';

const { db, DB_PATH, uid } = await import('../server/db.mjs');
if (DB_PATH !== ':memory:') {
  throw new Error(`Abortado: teste isolado exige DB_PATH === ':memory:', recebido: ${DB_PATH}`);
}

const { initFinanceV3Schema } = await import('../server/finance-v3.mjs');
const { initKanbanSchema, moveKanbanCard } = await import('../server/kanban.mjs');
const {
  initCatalogV3Schema,
  convertUnitQuantity,
  createCategory,
  renameCategory,
  deleteCategory,
  createCatalogProduct,
  setProductComponents,
  computeProductionCapacity,
  recordStockMovement,
  applyOrderStockLifecycle,
  createOrUpdateSupplier,
  upsertProductSupplier,
  computeRestockSuggestions,
  createPurchaseOrder,
  receivePurchaseOrder,
  updateCatalogSettings,
  runOperationalRoutine,
  analyzeCatalogSales,
  analyzeCatalogMargins,
  analyzeSupplierConditions,
  checkProductAvailability,
} = await import('../server/catalog-v3.mjs');
const { runTool } = await import('../server/intel/tool-registry.mjs');
const { reason } = await import('../server/intel/reasoner.mjs');

initFinanceV3Schema();
initKanbanSchema();
initCatalogV3Schema();

let passed = 0;
async function test(name, fn) {
  await fn();
  passed += 1;
  console.log(`  ✓ ${name}`);
}

console.log('\n[FINAL POLISH 02] Executando testes do Catálogo 3.0 em base isolada (:memory:)...\n');

// ----------------------------------------------------------------------------
// 1. CATEGORIAS LIVRES & QUALQUER SEGMENTO (DE LOJA DE ESTERCO A SERVIÇOS)
// ----------------------------------------------------------------------------
await test('1.1 Categorias livres personalizáveis (criar, renomear, bloquear exclusão em uso)', () => {
  const cat = createCategory({ name: 'Esterco & Adubos Orgânicos' });
  assert.ok(cat.id);
  const prod = createCatalogProduct({
    name: 'Saco de Esterco Bovino Curtido 20kg',
    item_type: 'physical',
    category: 'Esterco & Adubos Orgânicos',
    price: 35,
    cost: 12,
    unit: 'sc',
    stock: 40,
    min_stock: 10,
    sku: 'EST-20KG',
    variants: [{ name: '20kg', price: 35, cost: 12, stock: 40 }, { name: '50kg', price: 78, cost: 28, stock: 15 }],
  });
  assert.equal(prod.marginBrl, 23);
  assert.equal(prod.variants.length, 2);

  assert.throws(() => deleteCategory(cat.id), (err) => err.statusCode === 409);
  const renamed = renameCategory(cat.id, { name: 'Adubos & Orgânicos' });
  assert.equal(renamed.name, 'Adubos & Orgânicos');
  assert.equal(db.prepare('SELECT category FROM products WHERE id = ?').get(prod.id).category, 'Adubos & Orgânicos');
});

await test('1.2 Serviços e digitais não exigem nem controlam estoque', () => {
  const srv = createCatalogProduct({
    name: 'Consultoria Agronômica',
    item_type: 'service',
    category: 'Serviços',
    price: 450,
    cost: 80,
    unit: 'srv',
  });
  assert.equal(srv.track_stock, 0);
  assert.equal(srv.stock, -1);
  const avail = checkProductAvailability({ productId: srv.id, quantity: 99 });
  assert.equal(avail.available, true);
  assert.equal(avail.unlimited, true);
});

// ----------------------------------------------------------------------------
// 2. COMPOSIÇÃO, CONVERSÃO DE UNIDADES, CUSTO E CAPACIDADE DE PRODUÇÃO
// ----------------------------------------------------------------------------
let paoId, carneId, queijoId, burgerId;
await test('2.1 Conversão de unidades compatíveis (kg↔g, l↔ml) e bloqueio de incompatíveis (kg→l)', () => {
  assert.equal(convertUnitQuantity(200, 'g', 'kg'), 0.2);
  assert.equal(convertUnitQuantity(250, 'ml', 'l'), 0.25);
  assert.throws(() => convertUnitQuantity(100, 'kg', 'l'), (err) => err.statusCode === 400);
});

await test('2.2 Produto composto calcula custo pelos insumos com conversão e calcula capacidade de produção + gargalo', () => {
  const pao = createCatalogProduct({ name: 'Pão Brioche', item_type: 'raw_material', category: 'Insumos', price: 0, cost: 2.5, unit: 'un', stock: 10, min_stock: 5 });
  const carne = createCatalogProduct({ name: 'Carne Bovina Moída', item_type: 'raw_material', category: 'Insumos', price: 0, cost: 40, unit: 'kg', stock: 1.0, min_stock: 2 });
  const queijo = createCatalogProduct({ name: 'Queijo Cheddar', item_type: 'raw_material', category: 'Insumos', price: 0, cost: 50, unit: 'kg', stock: 0.4, min_stock: 1 });
  paoId = pao.id; carneId = carne.id; queijoId = queijo.id;

  const burger = createCatalogProduct({
    name: 'Hambúrguer Artesanal Clássico',
    item_type: 'composite',
    category: 'Cardápio',
    price: 38,
    unit: 'un',
    components: [
      { component_product_id: paoId, quantity: 1, unit: 'un' }, // R$ 2.50
      { component_product_id: carneId, quantity: 200, unit: 'g' }, // 0.2kg * 40 = R$ 8.00
      { component_product_id: queijoId, quantity: 50, unit: 'g' }, // 0.05kg * 50 = R$ 2.50
    ],
  });
  burgerId = burger.id;
  // Custo esperado: 2.50 + 8.00 + 2.50 = R$ 13.00
  assert.equal(burger.cost, 13);
  assert.equal(burger.marginBrl, 25);

  // Capacidade: pão=10, carne=1.0/0.2=5, queijo=0.4/0.05=8 -> gargalo carne (5 unidades!)
  const cap = computeProductionCapacity(burgerId);
  assert.equal(cap.producibleUnits, 5);
  assert.equal(cap.bottleneck.componentId, carneId);

  // Proteção contra composição circular
  assert.throws(
    () => setProductComponents(carneId, [{ component_product_id: burgerId, quantity: 1, unit: 'un' }]),
    (err) => err.statusCode === 400
  );
});

// ----------------------------------------------------------------------------
// 3. ESTOQUE AUTOMATIZADO, RESERVA, BAIXA COMPOSTA, IDEMPOTÊNCIA E CANCELAMENTO
// ----------------------------------------------------------------------------
await test('3.1 Pedido pendente reserva insumos compostos, confirmação consome sem duplicar e snapshot preserva custo histórico', () => {
  updateCatalogSettings({ reserveOnPendingOrder: true, allowNegativeStock: false });
  const now = new Date().toISOString();
  const oid = uid('ord');
  db.prepare(
    'INSERT INTO orders (id, contact_id, customer_name, product_id, item_name, quantity, total_amount, op_stage, notes, stock_state, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)'
  ).run(oid, 'cnt_demo1', 'Mariana Costa', burgerId, 'Hambúrguer Artesanal Clássico', 2, 76, 'recebido', '', 'none', now);

  const r1 = applyOrderStockLifecycle(db.prepare('SELECT * FROM orders WHERE id = ?').get(oid), 'created');
  assert.equal(r1.stockState, 'reserved');
  assert.equal(r1.unitCost, 13);
  assert.equal(r1.totalCost, 26);

  // Carne deve ter stock=1.0, reserved=0.4 (2 * 0.2kg) -> disponível 0.6kg (produzível cai para 3!)
  const carneRes = db.prepare('SELECT stock, reserved_stock FROM products WHERE id = ?').get(carneId);
  assert.equal(carneRes.stock, 1.0);
  assert.equal(carneRes.reserved_stock, 0.4);

  // Mover pedido para preparo no Kanban converte reserva em consumo efetivo
  moveKanbanCard({ board: 'operational', entityId: oid, toStage: 'preparo' });
  const carneAfter = db.prepare('SELECT stock, reserved_stock FROM products WHERE id = ?').get(carneId);
  assert.equal(carneAfter.stock, 0.6);
  assert.equal(carneAfter.reserved_stock, 0);

  // Mover para entrega e concluido NÃO pode baixar de novo (idempotência!)
  moveKanbanCard({ board: 'operational', entityId: oid, toStage: 'entrega' });
  moveKanbanCard({ board: 'operational', entityId: oid, toStage: 'concluido' });
  assert.equal(db.prepare('SELECT stock FROM products WHERE id = ?').get(carneId).stock, 0.6);

  // Alterar custo do insumo depois da venda NÃO altera o snapshot nem o custo do pedido vendido!
  db.prepare('UPDATE products SET cost = 60 WHERE id = ?').run(carneId);
  assert.equal(db.prepare('SELECT unit_cost, total_cost FROM orders WHERE id = ?').get(oid).total_cost, 26);
});

await test('3.2 Cancelamento de pedido devolve insumos consumidos e política de estoque negativo bloqueia excesso', () => {
  const now = new Date().toISOString();
  const oid2 = uid('ord');
  db.prepare(
    'INSERT INTO orders (id, contact_id, customer_name, product_id, item_name, quantity, total_amount, op_stage, notes, stock_state, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)'
  ).run(oid2, 'cnt_demo1', 'Mariana Costa', burgerId, 'Hambúrguer Artesanal Clássico', 2, 76, 'recebido', '', 'none', now);

  applyOrderStockLifecycle(db.prepare('SELECT * FROM orders WHERE id = ?').get(oid2), 'created');
  // Carne: stock=0.6, reserved=0.4 -> tentar reservar mais 2 (precisa 0.4kg, mas só tem 0.2kg livre) deve dar 409!
  const oidExceed = uid('ord');
  db.prepare(
    'INSERT INTO orders (id, contact_id, customer_name, product_id, item_name, quantity, total_amount, op_stage, notes, stock_state, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)'
  ).run(oidExceed, 'cnt_demo1', 'Cliente Excesso', burgerId, 'Hambúrguer Artesanal Clássico', 2, 76, 'recebido', '', 'none', now);
  assert.throws(
    () => applyOrderStockLifecycle(db.prepare('SELECT * FROM orders WHERE id = ?').get(oidExceed), 'created'),
    (err) => err.statusCode === 409
  );
  db.prepare('DELETE FROM orders WHERE id = ?').run(oidExceed);

  // Cancelar oid2 (reservado) libera a reserva de 0.4kg sem alterar stock
  moveKanbanCard({ board: 'operational', entityId: oid2, toStage: 'cancelado' });
  const carneAfterCancel = db.prepare('SELECT stock, reserved_stock FROM products WHERE id = ?').get(carneId);
  assert.equal(carneAfterCancel.stock, 0.6);
  assert.equal(carneAfterCancel.reserved_stock, 0);
});

// ----------------------------------------------------------------------------
// 4. FORNECEDORES N:N, REPOSIÇÃO INTELIGENTE, COMPRAS & FINANCEIRO SEM DUPLICAR
// ----------------------------------------------------------------------------
let supAId, supBId;
await test('4.1 Múltiplos fornecedores por insumo, sugestão fundamentada e recebimento integra estoque + Financeiro sem duplicar despesa', async () => {
  const sA = createOrUpdateSupplier({ name: 'Frigorífico Alfa', phone: '5511988881111', payment_terms: 'Pix 5% desc', default_lead_time_days: 1, authorized_auto_buy: true });
  const sB = createOrUpdateSupplier({ name: 'Distribuidora Beta', phone: '5511988882222', payment_terms: '14 dias', default_lead_time_days: 3, authorized_auto_buy: false });
  supAId = sA.id; supBId = sB.id;

  upsertProductSupplier({ product_id: carneId, supplier_id: supAId, purchase_price: 38, min_order_qty: 5, lead_time_days: 1, commercial_terms: 'Entrega em 24h', is_preferred: true });
  upsertProductSupplier({ product_id: carneId, supplier_id: supBId, purchase_price: 42, min_order_qty: 2, lead_time_days: 3, commercial_terms: 'Boleto 14d', is_preferred: false });

  const restock = computeRestockSuggestions({ lookbackDays: 14 });
  const carneSug = restock.suggestions.find((s) => s.productId === carneId);
  assert.ok(carneSug, 'Carne (0.6kg < mín 2kg) deve aparecer na sugestão de reposição');
  assert.equal(carneSug.supplierId, supAId, 'Deve escolher fornecedor preferido/melhor preço');
  assert.ok(carneSug.suggestedQty >= 5, 'Deve respeitar min_order_qty = 5');

  // Cria Pedido de Compra e confirma recebimento
  const po = createPurchaseOrder({
    supplier_id: supAId,
    items: [{ product_id: carneId, quantity: 5, unit: 'kg', unit_cost: 38 }],
    notes: 'Compra reposição teste',
  });
  const finCountBefore = db.prepare("SELECT COUNT(*) as c FROM fin_entries WHERE origin_type = 'restock'").get().c;
  const recv1 = receivePurchaseOrder(po.id, { markPaid: false });
  assert.equal(recv1.ok, true);
  assert.ok(recv1.financeEntryId, 'Deve gerar obrigação financeira A Pagar');
  assert.equal(db.prepare('SELECT stock FROM products WHERE id = ?').get(carneId).stock, 5.6);

  // Receber de novo é 100% idempotente (não duplica estoque nem despesa!)
  const recv2 = receivePurchaseOrder(po.id);
  assert.equal(recv2.deduplicated, true);
  assert.equal(db.prepare('SELECT stock FROM products WHERE id = ?').get(carneId).stock, 5.6);
  const finCountAfter = db.prepare("SELECT COUNT(*) as c FROM fin_entries WHERE origin_type = 'restock'").get().c;
  assert.equal(finCountAfter, finCountBefore + 1, 'Exatamente 1 despesa gerada (zero duplicação)');
});

await test('4.2 Rotina automática respeita limites financeiros e fornecedores autorizados', async () => {
  // Queijo está com 0.4kg (mín 1kg), vincula a supB (NÃO autorizado para compra auto)
  upsertProductSupplier({ product_id: queijoId, supplier_id: supBId, purchase_price: 50, min_order_qty: 2, lead_time_days: 2, is_preferred: true });
  updateCatalogSettings({ autoRestockEnabled: true, autoRestockMode: 'auto_send', autoRestockMaxValueBrl: 500 });
  const run = await runOperationalRoutine({ sendReport: false, executeAutoRestock: true });
  assert.equal(run.ok, true);
  assert.ok(run.blockedPOs.some((b) => b.supplierName === 'Distribuidora Beta'), 'Fornecedor não autorizado deve ser bloqueado na compra automática');
});

// ----------------------------------------------------------------------------
// 5. INTEGRAÇÃO COM AGENTES & CONSULTA (REASONING ENGINE)
// ----------------------------------------------------------------------------
await test('5.1 Tools de Catálogo respondem corretamente (vendas hoje, margem, produção, reposição, fornecedores)', async () => {
  const tSales = await runTool('catalog_top_sellers', { days: 1 });
  assert.equal(tSales.ok, true);
  assert.ok(tSales.data.totalCostBrl >= 26);

  const tMargins = await runTool('catalog_margin_analysis', { days: 30 });
  assert.equal(tMargins.ok, true);
  assert.ok(tMargins.data.highestMargin.length > 0);

  const tCap = await runTool('catalog_production_capacity', { productId: burgerId });
  assert.equal(tCap.ok, true);
  assert.equal(tCap.data.capacities[0].producibleUnits, 6, 'Carne agora tem 5.6kg (28), pão 8, queijo 0.3kg/0.05 = 6 -> gargalo virou queijo!');

  const tSup = await runTool('catalog_supplier_comparison', { productId: carneId });
  assert.equal(tSup.ok, true);
  assert.equal(tSup.data.offers[0].supplier_name, 'Frigorífico Alfa');
});

await test('5.2 Reasoning Engine (Consulta) responde perguntas naturais do Catálogo usando dados reais', async () => {
  const r1 = await reason('O que mais vendi hoje e quanto custaram os pedidos de hoje?');
  assert.ok(r1.answer.includes('Hambúrguer Artesanal Clássico') || r1.answer.includes('26.00'), `Resposta inesperada: ${r1.answer}`);

  const r2 = await reason('Quantos produtos consigo produzir com meu estoque atual?');
  assert.ok(r2.answer.includes('Hambúrguer Artesanal Clássico') && r2.answer.includes('6'), `Resposta inesperada: ${r2.answer}`);

  const r3 = await reason('Quais fornecedores possuem melhores condições registradas?');
  assert.ok(r3.answer.includes('Frigorífico Alfa'), `Resposta inesperada: ${r3.answer}`);
});

console.log(`\n✅ FINAL POLISH 02 — ${passed}/${passed} verificações do Catálogo 3.0 APROVADAS em base isolada.\n`);
