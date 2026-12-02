// ============================================================================
// ZapFlow OS — Rotas REST do Catálogo 3.0, Estoque, Fornecedores & Reposição
// ============================================================================

import {
  analyzeCatalogMargins,
  analyzeCatalogSales,
  analyzeSupplierConditions,
  buildDailyOperationsReport,
  cancelPurchaseOrder,
  checkProductAvailability,
  computeProductionCapacity,
  computeRestockSuggestions,
  createCatalogProduct,
  createCategory,
  createOrUpdateSupplier,
  createPurchaseOrder,
  deleteCategory,
  getCatalogSettings,
  getProductDetailed,
  listAutomationRuns,
  listCatalogProducts,
  listCategories,
  listPurchaseOrders,
  listStockMovements,
  listSuppliersDetailed,
  receivePurchaseOrder,
  recordStockMovement,
  removeProductSupplier,
  renameCategory,
  runOperationalRoutine,
  sendPurchaseOrderToSupplier,
  setProductComponents,
  updateCatalogProduct,
  updateCatalogSettings,
  upsertProductSupplier,
} from './catalog-v3.mjs';

export function registerCatalogV3Routes(app) {
  // Overview completo do Catálogo 3.0 em uma única chamada rápida
  app.get('/api/catalog/v3/overview', (req, res) => {
    try {
      const lookbackDays = Number(req.query?.days || 14);
      const products = listCatalogProducts();
      const categories = listCategories();
      const suppliers = listSuppliersDetailed();
      const restock = computeRestockSuggestions({ lookbackDays });
      const purchaseOrders = listPurchaseOrders();
      const movements = listStockMovements({ limit: 80 });
      const settings = getCatalogSettings();
      const dailyReport = buildDailyOperationsReport();
      const automationRuns = listAutomationRuns(15);

      res.json({
        ok: true,
        products,
        categories,
        suppliers,
        restock,
        purchaseOrders,
        movements,
        settings,
        dailyReport,
        automationRuns,
      });
    } catch (err) {
      res.status(err.statusCode || 500).json({ ok: false, error: err.message });
    }
  });

  // Configurações & políticas de estoque / automação
  app.get('/api/catalog/v3/settings', (_req, res) => {
    res.json({ ok: true, settings: getCatalogSettings() });
  });
  app.post('/api/catalog/v3/settings', (req, res) => {
    try {
      res.json({ ok: true, settings: updateCatalogSettings(req.body || {}) });
    } catch (err) {
      res.status(err.statusCode || 400).json({ ok: false, error: err.message });
    }
  });

  // Categorias dinâmicas criadas pelo usuário
  app.get('/api/catalog/v3/categories', (_req, res) => {
    res.json({ ok: true, categories: listCategories() });
  });
  app.post('/api/catalog/v3/categories', (req, res) => {
    try {
      res.status(201).json({ ok: true, category: createCategory(req.body || {}) });
    } catch (err) {
      res.status(err.statusCode || 400).json({ ok: false, error: err.message });
    }
  });
  app.patch('/api/catalog/v3/categories/:id', (req, res) => {
    try {
      res.json({ ok: true, category: renameCategory(req.params.id, req.body || {}) });
    } catch (err) {
      res.status(err.statusCode || 400).json({ ok: false, error: err.message });
    }
  });
  app.delete('/api/catalog/v3/categories/:id', (req, res) => {
    try {
      res.json(deleteCategory(req.params.id));
    } catch (err) {
      res.status(err.statusCode || 400).json({ ok: false, error: err.message });
    }
  });

  // Produtos & Serviços (CRUD completo + Composição + Capacidade + Fornecedores do item)
  app.get('/api/catalog/v3/products', (req, res) => {
    const items = listCatalogProducts({
      type: req.query?.type ? String(req.query.type) : null,
      category: req.query?.category ? String(req.query.category) : null,
      search: req.query?.q ? String(req.query.q) : '',
      onlyLowStock: req.query?.lowStock === '1',
    });
    res.json({ ok: true, products: items });
  });
  app.get('/api/catalog/v3/products/:id', (req, res) => {
    const p = getProductDetailed(req.params.id);
    if (!p) return res.status(404).json({ ok: false, error: 'Item não encontrado.' });
    res.json({ ok: true, product: p });
  });
  app.post('/api/catalog/v3/products', (req, res) => {
    try {
      const product = createCatalogProduct(req.body || {});
      res.status(201).json({ ok: true, product });
    } catch (err) {
      res.status(err.statusCode || 400).json({ ok: false, error: err.message });
    }
  });
  app.patch('/api/catalog/v3/products/:id', (req, res) => {
    try {
      const product = updateCatalogProduct(req.params.id, req.body || {});
      res.json({ ok: true, product });
    } catch (err) {
      res.status(err.statusCode || 400).json({ ok: false, error: err.message });
    }
  });
  app.put('/api/catalog/v3/products/:id/components', (req, res) => {
    try {
      const product = setProductComponents(req.params.id, req.body?.components || []);
      res.json({ ok: true, product });
    } catch (err) {
      res.status(err.statusCode || 400).json({ ok: false, error: err.message });
    }
  });
  app.get('/api/catalog/v3/products/:id/capacity', (req, res) => {
    const cap = computeProductionCapacity(req.params.id);
    if (!cap) return res.status(404).json({ ok: false, error: 'Item não encontrado.' });
    res.json({ ok: true, capacity: cap });
  });
  app.get('/api/catalog/v3/availability', (req, res) => {
    const out = checkProductAvailability({
      productId: req.query?.productId ? String(req.query.productId) : null,
      query: req.query?.q ? String(req.query.q) : '',
      quantity: Number(req.query?.quantity || 1),
    });
    res.json(out);
  });

  // Movimentações de Estoque
  app.get('/api/catalog/v3/movements', (req, res) => {
    res.json({
      ok: true,
      movements: listStockMovements({
        productId: req.query?.productId ? String(req.query.productId) : null,
        type: req.query?.type ? String(req.query.type) : null,
        limit: Number(req.query?.limit || 80),
      }),
    });
  });
  app.post('/api/catalog/v3/movements', (req, res) => {
    try {
      const out = recordStockMovement({ ...(req.body || {}), actor: 'owner' });
      res.status(201).json(out);
    } catch (err) {
      res.status(err.statusCode || 400).json({ ok: false, error: err.message });
    }
  });

  // Fornecedores unificados (evolução da tabela suppliers) + N:N produto-fornecedor
  app.get('/api/catalog/v3/suppliers', (_req, res) => {
    res.json({ ok: true, suppliers: listSuppliersDetailed() });
  });
  app.post('/api/catalog/v3/suppliers', (req, res) => {
    try {
      res.status(201).json({ ok: true, supplier: createOrUpdateSupplier(req.body || {}) });
    } catch (err) {
      res.status(err.statusCode || 400).json({ ok: false, error: err.message });
    }
  });
  app.patch('/api/catalog/v3/suppliers/:id', (req, res) => {
    try {
      res.json({ ok: true, supplier: createOrUpdateSupplier(req.body || {}, req.params.id) });
    } catch (err) {
      res.status(err.statusCode || 400).json({ ok: false, error: err.message });
    }
  });
  app.post('/api/catalog/v3/products/:id/suppliers', (req, res) => {
    try {
      const product = upsertProductSupplier({ ...(req.body || {}), product_id: req.params.id });
      res.json({ ok: true, product });
    } catch (err) {
      res.status(err.statusCode || 400).json({ ok: false, error: err.message });
    }
  });
  app.delete('/api/catalog/v3/products/:id/suppliers/:supplierId', (req, res) => {
    try {
      const product = removeProductSupplier(req.params.id, req.params.supplierId);
      res.json({ ok: true, product });
    } catch (err) {
      res.status(err.statusCode || 400).json({ ok: false, error: err.message });
    }
  });

  // Reposição Inteligente & Pedidos de Compra
  app.get('/api/catalog/v3/restock', (req, res) => {
    res.json({ ok: true, ...computeRestockSuggestions({ lookbackDays: Number(req.query?.days || 14) }) });
  });
  app.get('/api/catalog/v3/purchase-orders', (req, res) => {
    res.json({ ok: true, purchaseOrders: listPurchaseOrders({ status: req.query?.status ? String(req.query.status) : null }) });
  });
  app.post('/api/catalog/v3/purchase-orders', (req, res) => {
    try {
      const po = createPurchaseOrder(req.body || {});
      res.status(201).json({ ok: true, purchaseOrder: po });
    } catch (err) {
      res.status(err.statusCode || 400).json({ ok: false, error: err.message });
    }
  });
  app.post('/api/catalog/v3/purchase-orders/:id/send', async (req, res) => {
    try {
      res.json(await sendPurchaseOrderToSupplier(req.params.id));
    } catch (err) {
      res.status(err.statusCode || 400).json({ ok: false, error: err.message });
    }
  });
  app.post('/api/catalog/v3/purchase-orders/:id/receive', (req, res) => {
    try {
      res.json(
        receivePurchaseOrder(req.params.id, {
          dueDate: req.body?.dueDate || null,
          markPaid: Boolean(req.body?.markPaid),
          actor: 'owner',
        })
      );
    } catch (err) {
      res.status(err.statusCode || 400).json({ ok: false, error: err.message });
    }
  });
  app.post('/api/catalog/v3/purchase-orders/:id/cancel', (req, res) => {
    try {
      res.json(cancelPurchaseOrder(req.params.id));
    } catch (err) {
      res.status(err.statusCode || 400).json({ ok: false, error: err.message });
    }
  });

  // Automação Operacional & Análises
  app.get('/api/catalog/v3/daily-report', (req, res) => {
    res.json({ ok: true, report: buildDailyOperationsReport(req.query?.date ? String(req.query.date) : null) });
  });
  app.post('/api/catalog/v3/routines/run', async (req, res) => {
    try {
      res.json(
        await runOperationalRoutine({
          sendReport: Boolean(req.body?.sendReport),
          executeAutoRestock: Boolean(req.body?.executeAutoRestock),
          actor: 'owner',
        })
      );
    } catch (err) {
      res.status(err.statusCode || 400).json({ ok: false, error: err.message });
    }
  });
  app.get('/api/catalog/v3/analytics/sales', (req, res) => {
    res.json({ ok: true, ...analyzeCatalogSales({ days: Number(req.query?.days || 1) }) });
  });
  app.get('/api/catalog/v3/analytics/margins', (req, res) => {
    res.json({ ok: true, ...analyzeCatalogMargins({ days: Number(req.query?.days || 30) }) });
  });
  app.get('/api/catalog/v3/analytics/suppliers', (req, res) => {
    res.json({ ok: true, ...analyzeSupplierConditions({ productId: req.query?.productId ? String(req.query.productId) : null }) });
  });
}
