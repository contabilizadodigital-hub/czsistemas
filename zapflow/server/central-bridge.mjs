/**
 * Ponte ZapFlow -> Central do Escritório (CZ Sistemas).
 *
 * Expõe os dados financeiros do ZapFlow no contrato da Central (docs/INTEGRACAO.md na raiz do repo):
 *   GET /api/central/clientes      contatos que têm contrato ou lançamento de receita
 *   GET /api/central/assinaturas   contratos de cliente recorrentes (fin_contracts)
 *   GET /api/central/faturas       contas a receber (fin_entries income)
 *   GET /api/central/despesas      contas a pagar (fin_entries expense)
 *
 * Autenticação: Authorization: Bearer <CENTRAL_TOKEN> (variável de ambiente do ZapFlow).
 * Na Central: Integrações > ZapFlow > URL base = http://<host-do-zapflow>:4180/api , token = CENTRAL_TOKEN.
 */
import crypto from 'node:crypto';
import { db } from './db.mjs';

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

export function registerCentralBridgeRoutes(app) {
  const rotas = { clientes: listarClientes, assinaturas: listarAssinaturas, faturas: listarFaturas, despesas: listarDespesas };
  for (const [nome, fn] of Object.entries(rotas)) {
    app.get(`/api/central/${nome}`, (_req, res) => res.json({ data: fn() }));
  }
}
