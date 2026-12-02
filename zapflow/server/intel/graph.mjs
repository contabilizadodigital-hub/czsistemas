/**
 * Knowledge Graph — nós e relacionamentos 100% reais a partir do CRM,
 * propostas, reuniões, pedidos, campanhas, agentes, conhecimento e aprendizados.
 * Zero conexões decorativas ou fictícias.
 */
import { db } from '../db.mjs';
import { listLearnings } from './memory.mjs';

db.exec(`
  CREATE TABLE IF NOT EXISTS kg_nodes (
    id TEXT PRIMARY KEY,
    type TEXT NOT NULL,
    label TEXT NOT NULL,
    blurb TEXT NOT NULL DEFAULT '',
    ref_table TEXT NOT NULL DEFAULT '',
    ref_id TEXT NOT NULL DEFAULT '',
    meta_json TEXT NOT NULL DEFAULT '{}',
    updated_at TEXT NOT NULL
  );
  CREATE TABLE IF NOT EXISTS kg_edges (
    id TEXT PRIMARY KEY,
    src TEXT NOT NULL,
    dst TEXT NOT NULL,
    rel TEXT NOT NULL,
    weight REAL NOT NULL DEFAULT 1,
    meta_json TEXT NOT NULL DEFAULT '{}',
    updated_at TEXT NOT NULL
  );
  CREATE INDEX IF NOT EXISTS idx_kg_edges_src ON kg_edges(src);
  CREATE INDEX IF NOT EXISTS idx_kg_edges_dst ON kg_edges(dst);
`);

const REL_LABELS = {
  gerou_lead: 'gerou lead',
  comprou: 'comprou',
  interagiu: 'atendeu',
  precisa: 'relatou necessidade',
  resultado: 'fechou venda',
  proposta: 'recebeu proposta',
  reuniao: 'agendou reunião',
  aprendizado_de: 'evidência de aprendizado',
  conhece: 'marca registrada',
  aprendeu: 'padrão aprendido',
  tem_contato: 'contato na base',
};

const ROUTE_BY_TYPE = {
  contact: 'customers',
  campaign: 'tracking',
  product: 'catalog',
  proposal: 'proposals',
  meeting: 'meetings',
  agent: 'agents',
  result: 'cash',
  need: 'inbox',
  learning: 'agents',
  knowledge: 'agents',
};

function now() {
  return new Date().toISOString();
}

function parseMeta(raw) {
  try {
    return JSON.parse(raw || '{}') || {};
  } catch {
    return {};
  }
}

function upsertNode({ id, type, label, blurb = '', refTable = '', refId = '', meta = {} }) {
  const nid = id || `${type}:${refId || label}`;
  const enrichedMeta = {
    routeTab: ROUTE_BY_TYPE[type] || 'dashboard',
    ...meta,
  };
  db.prepare(
    `INSERT INTO kg_nodes (id, type, label, blurb, ref_table, ref_id, meta_json, updated_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?)
     ON CONFLICT(id) DO UPDATE SET
       label = excluded.label,
       blurb = excluded.blurb,
       meta_json = excluded.meta_json,
       updated_at = excluded.updated_at`
  ).run(nid, type, label, blurb, refTable, refId, JSON.stringify(enrichedMeta), now());
  return nid;
}

function upsertEdge({ src, dst, rel, weight = 1, meta = {} }) {
  if (!src || !dst || src === dst) return null;
  const id = `e:${src}:${rel}:${dst}`;
  db.prepare(
    `INSERT INTO kg_edges (id, src, dst, rel, weight, meta_json, updated_at)
     VALUES (?, ?, ?, ?, ?, ?, ?)
     ON CONFLICT(id) DO UPDATE SET
       weight = excluded.weight,
       meta_json = excluded.meta_json,
       updated_at = excluded.updated_at`
  ).run(id, src, dst, rel, weight, JSON.stringify(meta), now());
  return id;
}

/** Rebuild completo a partir do CRM — apenas entidades e relações reais registradas no banco. */
export function rebuildKnowledgeGraph() {
  db.exec('DELETE FROM kg_edges; DELETE FROM kg_nodes;');

  const contactIds = new Set();
  const contacts = db.prepare('SELECT * FROM contacts ORDER BY COALESCE(last_message_at, created_at) DESC').all();
  for (const c of contacts) {
    const cid = upsertNode({
      id: `contact:${c.id}`,
      type: 'contact',
      label: c.name,
      blurb: [c.stage, c.origin_campaign || c.origin_source || null, c.deal_value ? `R$ ${Number(c.deal_value).toFixed(0)}` : null]
        .filter(Boolean)
        .join(' · '),
      refTable: 'contacts',
      refId: c.id,
      meta: {
        stage: c.stage,
        phone: c.phone || '',
        dealValue: Number(c.deal_value || 0),
        origin: c.origin_campaign || c.origin_source || '',
        updatedAt: c.last_message_at || c.created_at,
        routeTab: 'customers',
      },
    });
    contactIds.add(cid);

    const originName = c.origin_campaign || c.origin_source;
    if (originName) {
      const campId = upsertNode({
        id: `campaign:${originName}`,
        type: 'campaign',
        label: originName,
        blurb: [c.origin_source, c.origin_medium].filter(Boolean).join(' / ') || 'Origem registrada',
        refTable: 'contacts',
        refId: originName,
        meta: { source: c.origin_source || '', medium: c.origin_medium || '', routeTab: 'tracking' },
      });
      upsertEdge({
        src: campId,
        dst: cid,
        rel: 'gerou_lead',
        meta: { evidence: `Origem salva no contato ${c.name}` },
      });
    }

    if (c.stage === 'fechado' && Number(c.deal_value || 0) > 0) {
      const resId = upsertNode({
        id: `result:won:${c.id}`,
        type: 'result',
        label: `Venda · ${c.name}`,
        blurb: `R$ ${Number(c.deal_value || 0).toLocaleString('pt-BR', { minimumFractionDigits: 2 })}`,
        refTable: 'contacts',
        refId: c.id,
        meta: { value: Number(c.deal_value || 0), routeTab: 'cash' },
      });
      upsertEdge({
        src: cid,
        dst: resId,
        rel: 'resultado',
        weight: Number(c.deal_value || 1),
        meta: { evidence: `Contato no estágio fechado (R$ ${Number(c.deal_value || 0).toFixed(2)})` },
      });
    }
  }

  // Pedidos reais -> Produtos / Serviços
  const orders = db.prepare('SELECT * FROM orders ORDER BY created_at DESC').all();
  for (const o of orders) {
    const pid = upsertNode({
      id: `product:${o.product_id || o.item_name}`,
      type: 'product',
      label: o.item_name,
      blurb: `R$ ${Number(o.total_amount || 0).toLocaleString('pt-BR', { minimumFractionDigits: 2 })} · ${o.status || 'pedido'}`,
      refTable: o.product_id ? 'products' : 'orders',
      refId: o.product_id || o.id,
      meta: { orderId: o.id, status: o.status, total: Number(o.total_amount || 0), routeTab: 'catalog' },
    });
    const cid = o.contact_id ? `contact:${o.contact_id}` : null;
    if (cid && contactIds.has(cid)) {
      upsertEdge({
        src: cid,
        dst: pid,
        rel: 'comprou',
        weight: Number(o.total_amount) || 1,
        meta: { evidence: `Pedido ${o.id} (${o.status || 'ativo'})` },
      });
    }
  }

  // Propostas reais
  try {
    const proposals = db.prepare('SELECT id, contact_id, title, amount, status, created_at FROM proposals ORDER BY created_at DESC LIMIT 60').all();
    for (const p of proposals) {
      const prid = upsertNode({
        id: `proposal:${p.id}`,
        type: 'proposal',
        label: p.title || 'Proposta',
        blurb: `${p.status || 'draft'} · R$ ${Number(p.amount || 0).toLocaleString('pt-BR', { minimumFractionDigits: 2 })}`,
        refTable: 'proposals',
        refId: p.id,
        meta: { status: p.status, amount: Number(p.amount || 0), createdAt: p.created_at, routeTab: 'proposals' },
      });
      const cid = p.contact_id ? `contact:${p.contact_id}` : null;
      if (cid && contactIds.has(cid)) {
        upsertEdge({
          src: cid,
          dst: prid,
          rel: 'proposta',
          weight: Number(p.amount || 1),
          meta: { evidence: `Proposta ${p.status} em ${String(p.created_at || '').slice(0, 10)}` },
        });
      }
    }
  } catch { /* tabela opcional */ }

  // Reuniões reais
  try {
    const meetings = db.prepare('SELECT id, contact_id, title, scheduled_at, status FROM meetings ORDER BY scheduled_at DESC LIMIT 60').all();
    for (const m of meetings) {
      const mid = upsertNode({
        id: `meeting:${m.id}`,
        type: 'meeting',
        label: m.title || 'Reunião',
        blurb: `${m.status || 'scheduled'} · ${String(m.scheduled_at || '').slice(0, 16).replace('T', ' ')}`,
        refTable: 'meetings',
        refId: m.id,
        meta: { status: m.status, scheduledAt: m.scheduled_at, routeTab: 'meetings' },
      });
      const cid = m.contact_id ? `contact:${m.contact_id}` : null;
      if (cid && contactIds.has(cid)) {
        upsertEdge({
          src: cid,
          dst: mid,
          rel: 'reuniao',
          meta: { evidence: `Reunião agendada para ${String(m.scheduled_at || '').slice(0, 10)}` },
        });
      }
    }
  } catch { /* tabela opcional */ }

  // Interações reais de Agentes
  const messages = db
    .prepare(
      `SELECT contact_id, agent_name, COUNT(*) AS c FROM messages
       WHERE agent_name IS NOT NULL AND agent_name != ''
       GROUP BY contact_id, agent_name`
    )
    .all();
  for (const m of messages) {
    const cid = `contact:${m.contact_id}`;
    if (!contactIds.has(cid)) continue;
    const aid = upsertNode({
      id: `agent:${m.agent_name}`,
      type: 'agent',
      label: m.agent_name,
      blurb: 'Agente operacional',
      refTable: 'agents',
      refId: m.agent_name,
      meta: { routeTab: 'agents' },
    });
    upsertEdge({
      src: aid,
      dst: cid,
      rel: 'interagiu',
      weight: m.c,
      meta: { evidence: `${m.c} mensagem(ns) trocada(s)` },
    });
  }

  // Necessidade real (1ª mensagem do cliente)
  const firstMsgs = db
    .prepare(
      `SELECT m.id, m.contact_id, m.body, m.created_at FROM messages m
       INNER JOIN (
         SELECT contact_id, MIN(created_at) AS first_at FROM messages WHERE sender = 'client' GROUP BY contact_id
       ) x ON x.contact_id = m.contact_id AND x.first_at = m.created_at
       WHERE m.sender = 'client'`
    )
    .all();
  for (const m of firstMsgs) {
    const cid = `contact:${m.contact_id}`;
    if (!contactIds.has(cid)) continue;
    const body = String(m.body || '').trim();
    if (!body) continue;
    const needId = upsertNode({
      id: `need:${m.contact_id}`,
      type: 'need',
      label: body.slice(0, 34) + (body.length > 34 ? '…' : ''),
      blurb: body.slice(0, 140),
      refTable: 'messages',
      refId: m.id,
      meta: { contactId: m.contact_id, at: m.created_at, routeTab: 'inbox' },
    });
    upsertEdge({
      src: cid,
      dst: needId,
      rel: 'precisa',
      meta: { evidence: `1ª mensagem em ${String(m.created_at || '').slice(0, 10)}` },
    });
  }

  // Conhecimento salvo (Marcas)
  try {
    const knowledge = db.prepare('SELECT id, name, blurb, site FROM consult_knowledge').all();
    for (const k of knowledge) {
      upsertNode({
        id: `knowledge:${k.id}`,
        type: 'knowledge',
        label: k.name,
        blurb: k.blurb || k.site || '',
        refTable: 'consult_knowledge',
        refId: k.id,
        meta: { site: k.site || '', routeTab: 'agents' },
      });
    }
  } catch { /* tabela opcional */ }

  // Aprendizados ativos e seus vínculos reais (contato ou evidências em sourceRefs)
  for (const L of listLearnings({ limit: 200 })) {
    const lid = upsertNode({
      id: `learning:${L.id}`,
      type: 'learning',
      label: L.title.slice(0, 48),
      blurb: L.body.slice(0, 160),
      refTable: 'consult_learnings',
      refId: L.id,
      meta: {
        confidence: L.confidence,
        origin: L.origin,
        updatedAt: L.updatedAt,
        evidenceCount: (L.sourceRefs || []).length,
        routeTab: 'agents',
      },
    });
    if (L.contactId && contactIds.has(`contact:${L.contactId}`)) {
      upsertEdge({
        src: `contact:${L.contactId}`,
        dst: lid,
        rel: 'aprendizado_de',
        meta: { evidence: `Aprendizado registrado (${L.origin})` },
      });
    }
    for (const ref of L.sourceRefs || []) {
      const refCid = ref.contactId || (ref.type === 'contact' ? ref.id : null);
      if (refCid && contactIds.has(`contact:${refCid}`)) {
        upsertEdge({
          src: `contact:${refCid}`,
          dst: lid,
          rel: 'aprendizado_de',
          meta: { evidence: `Evidência ${ref.type || 'crm'}:${ref.id || refCid}` },
        });
      }
    }
  }

  const nodeCount = db.prepare('SELECT COUNT(*) AS c FROM kg_nodes').get().c;
  const edgeCount = db.prepare('SELECT COUNT(*) AS c FROM kg_edges').get().c;
  return { ok: true, nodes: nodeCount, edges: edgeCount };
}

export function getLiveMindMap({ q = '', types = null, limit = 140 } = {}) {
  let nodes = db
    .prepare('SELECT id, type, label, blurb, ref_table AS refTable, ref_id AS refId, meta_json, updated_at FROM kg_nodes ORDER BY updated_at DESC LIMIT ?')
    .all(Math.max(limit, 40));

  if (!nodes.length) {
    rebuildKnowledgeGraph();
    nodes = db
      .prepare('SELECT id, type, label, blurb, ref_table AS refTable, ref_id AS refId, meta_json, updated_at FROM kg_nodes ORDER BY updated_at DESC LIMIT ?')
      .all(Math.max(limit, 40));
  }

  if (types?.length) {
    const set = new Set(types);
    nodes = nodes.filter((n) => set.has(n.type));
  }
  if (q) {
    const f = String(q).toLowerCase();
    nodes = nodes.filter(
      (n) =>
        n.label.toLowerCase().includes(f) ||
        (n.blurb || '').toLowerCase().includes(f) ||
        n.type.includes(f)
    );
  }

  const nodeIds = new Set(nodes.map((n) => n.id));
  const rawEdges = db
    .prepare('SELECT id, src, dst, rel, weight, meta_json FROM kg_edges')
    .all()
    .filter((e) => nodeIds.has(e.src) && nodeIds.has(e.dst));

  const degree = new Map();
  for (const e of rawEdges) {
    degree.set(e.src, (degree.get(e.src) || 0) + 1);
    degree.set(e.dst, (degree.get(e.dst) || 0) + 1);
  }

  const byType = {};
  for (const n of nodes) byType[n.type] = (byType[n.type] || 0) + 1;

  return {
    title: 'Mapa operacional ao vivo',
    live: true,
    nodes: nodes.map((n) => {
      const meta = parseMeta(n.meta_json);
      return {
        id: n.id,
        label: n.label,
        blurb: n.blurb,
        group: n.type,
        type: n.type,
        refTable: n.refTable,
        refId: n.refId,
        routeTab: meta.routeTab || ROUTE_BY_TYPE[n.type] || 'dashboard',
        degree: degree.get(n.id) || 0,
        meta,
        updatedAt: n.updated_at,
      };
    }),
    edges: rawEdges.map((e) => [e.src, e.dst, e.rel]),
    edgeDetails: rawEdges.map((e) => {
      const meta = parseMeta(e.meta_json);
      return {
        id: e.id,
        src: e.src,
        dst: e.dst,
        rel: e.rel,
        label: REL_LABELS[e.rel] || e.rel.replace(/_/g, ' '),
        weight: Number(e.weight || 1),
        evidence: meta.evidence || '',
      };
    }),
    branches: Object.entries(byType).map(([type, count]) => ({
      id: type,
      label: type,
      use: `${count} registro(s) reais`,
      apis: [],
      crm: [],
    })),
    legend: [
      'Entidades e vínculos gerados exclusivamente dos registros reais do CRM',
      'Sem conexões decorativas ou fictícias',
      `Entidades: ${nodes.length} · Vínculos reais: ${rawEdges.length}`,
    ],
    stats: { nodes: nodes.length, edges: rawEdges.length, byType },
  };
}

try {
  const c = db.prepare('SELECT COUNT(*) AS c FROM kg_nodes').get()?.c || 0;
  if (!c) rebuildKnowledgeGraph();
} catch {
  /* ignore */
}
