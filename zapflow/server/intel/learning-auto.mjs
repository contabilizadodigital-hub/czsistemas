/**
 * Aprendizado automático com evidência — candidatos, não fatos inventados.
 * Transparente, controlável (ativar/desativar) e com filtros rígidos de relevância.
 */
import { db, getSetting, setSetting } from '../db.mjs';
import { saveLearning, listLearnings } from './memory.mjs';
import { rebuildKnowledgeGraph } from './graph.mjs';
import { reindexLocalEmbeddings } from './embeddings-local.mjs';

const DEFAULT_AUTO_LEARN_CONFIG = {
  enabled: true,
  minOccurrences: 2,
  minConfidence: 0.65,
  lastRunAt: null,
  lastSummary: null,
};

function fold(s) {
  return String(s || '')
    .toLowerCase()
    .normalize('NFD')
    .replace(/\p{M}/gu, '');
}

const ORIGIN_LABELS = {
  auto: 'Automático · Mensagens do CRM',
  'auto-reasoner': 'Automático · Investigação da Consulta',
  'consulta-manual': 'Manual · Observação salva',
  consulta: 'Consulta · Comando explícito',
};

export function getAutoLearnConfig() {
  const saved = getSetting('auto_learn_config', null);
  return {
    ...DEFAULT_AUTO_LEARN_CONFIG,
    ...(saved && typeof saved === 'object' ? saved : {}),
  };
}

export function setAutoLearnConfig(patch = {}) {
  const cur = getAutoLearnConfig();
  const next = {
    ...cur,
    ...(patch.enabled !== undefined ? { enabled: Boolean(patch.enabled) } : {}),
    ...(patch.minOccurrences !== undefined
      ? { minOccurrences: Math.max(2, Math.min(10, Number(patch.minOccurrences) || 2)) }
      : {}),
    ...(patch.minConfidence !== undefined
      ? { minConfidence: Math.max(0.5, Math.min(0.95, Number(patch.minConfidence) || 0.65)) }
      : {}),
    updatedAt: new Date().toISOString(),
  };
  setSetting('auto_learn_config', next);
  return next;
}

function enrichEvidenceRefs(sourceRefs = []) {
  if (!Array.isArray(sourceRefs) || !sourceRefs.length) return [];
  const contactStmt = db.prepare('SELECT id, name, stage FROM contacts WHERE id = ?');
  const msgStmt = db.prepare('SELECT id, body, created_at FROM messages WHERE id = ?');
  return sourceRefs.slice(0, 10).map((ref) => {
    const out = { ...ref };
    if (ref.contactId || (ref.type === 'contact' && ref.id)) {
      const c = contactStmt.get(ref.contactId || ref.id);
      if (c) {
        out.contactName = c.name;
        out.contactStage = c.stage;
      }
    }
    if (ref.type === 'message' && ref.id) {
      const m = msgStmt.get(ref.id);
      if (m) {
        out.excerpt = String(m.body || '').slice(0, 120);
        out.at = m.created_at;
      }
    }
    return out;
  });
}

export function getAutoLearnStatus() {
  const cfg = getAutoLearnConfig();
  const all = listLearnings({ limit: 80, includeInactive: true });
  const enriched = all.map((item) => ({
    ...item,
    originLabel: ORIGIN_LABELS[item.origin] || item.origin || 'Consulta',
    evidences: enrichEvidenceRefs(item.sourceRefs || []),
  }));
  const activeCount = enriched.filter((x) => x.active).length;
  const pausedCount = enriched.filter((x) => !x.active).length;
  const byOrigin = {};
  for (const x of enriched) {
    const key = x.origin || 'consulta';
    byOrigin[key] = (byOrigin[key] || 0) + 1;
  }
  return {
    ok: true,
    config: cfg,
    stats: {
      total: enriched.length,
      active: activeCount,
      paused: pausedCount,
      byOrigin,
    },
    rules: [
      `Exige ao menos ${cfg.minOccurrences} ocorrências reais em mensagens ou evidência consolidada no CRM.`,
      `Confiança mínima de ${Math.round(cfg.minConfidence * 100)}% em investigações automáticas.`,
      'Conversas comuns não viram memória permanente automaticamente.',
    ],
    items: enriched,
  };
}

/** Extrai padrões simples de mensagens do cliente (objeções). */
export function extractObjectionCandidates({ limit = 80 } = {}) {
  const rows = db
    .prepare(
      `SELECT m.id, m.body, m.contact_id, m.created_at, c.name, c.stage
       FROM messages m
       JOIN contacts c ON c.id = m.contact_id
       WHERE m.sender = 'client'
       ORDER BY m.created_at DESC LIMIT ?`
    )
    .all(limit);

  const buckets = {
    preco: [],
    depois: [],
    concorrente: [],
    duvida: [],
  };
  for (const r of rows) {
    const b = fold(r.body);
    const item = {
      contactId: r.contact_id,
      name: r.name,
      stage: r.stage,
      body: String(r.body).slice(0, 160),
      messageId: r.id,
      at: r.created_at,
    };
    if (/caro|preco|preço|desconto|valor|orçamento|orcamento/.test(b)) buckets.preco.push(item);
    if (/depois|agora nao|agora não|mais tarde|semana que vem|pensar/.test(b)) buckets.depois.push(item);
    if (/outro|concorr|ja tenho|já tenho|fechado com/.test(b)) buckets.concorrente.push(item);
    if (/nao sei|não sei|duvida|dúvida|como funciona|sera|será/.test(b)) buckets.duvida.push(item);
  }
  return { buckets, scannedMessages: rows.length };
}

export function runAutoLearningPass({ force = false } = {}) {
  const cfg = getAutoLearnConfig();
  if (!cfg.enabled && !force) {
    return {
      ok: false,
      disabled: true,
      error: 'O Autoaprender está desativado. Ative para executar a análise de padrões.',
      created: 0,
      learnings: [],
    };
  }

  const { buckets, scannedMessages } = extractObjectionCandidates({ limit: 80 });
  const created = [];
  const specs = [
    {
      key: 'objecao_preco',
      title: 'Objeção recorrente: preço/valor',
      kind: 'fact',
      items: buckets.preco,
    },
    {
      key: 'objecao_depois',
      title: 'Objeção recorrente: “depois / pensar”',
      kind: 'fact',
      items: buckets.depois,
    },
    {
      key: 'objecao_concorrente',
      title: 'Objeção recorrente: concorrente / já tem',
      kind: 'hypothesis',
      items: buckets.concorrente,
    },
  ];

  const minOcc = Math.max(2, Number(cfg.minOccurrences) || 2);
  for (const s of specs) {
    if (s.items.length < minOcc) continue;
    const existing = listLearnings({ q: s.title, limit: 3, includeInactive: true }).find((L) =>
      fold(L.title).includes(fold(s.title).slice(0, 20))
    );
    const body = [
      `${s.items.length} trechos de clientes na base apontam esse padrão.`,
      ...s.items.slice(0, 5).map((i) => `· ${i.name} (${i.stage}): “${i.body}”`),
      'Tipo: observado nas mensagens — revisar se o funil mudar.',
    ].join('\n');
    const conf = Math.min(0.85, 0.4 + s.items.length * 0.05);
    const out = saveLearning({
      id: existing?.id,
      kind: s.kind,
      title: s.title,
      body,
      subject: s.key,
      origin: 'auto',
      confidence: conf,
      sourceRefs: s.items.slice(0, 8).map((i) => ({
        type: 'message',
        id: i.messageId,
        contactId: i.contactId,
      })),
      context: { auto: true, count: s.items.length },
    });
    if (out.ok) created.push(out.learning);
  }

  try {
    rebuildKnowledgeGraph();
    reindexLocalEmbeddings();
  } catch {
    /* ok */
  }

  const now = new Date().toISOString();
  const summary = {
    scannedMessages,
    created: created.length,
    note:
      created.length > 0
        ? `${created.length} padrão(ões) recorrente(s) registrado(s) com evidência.`
        : scannedMessages < minOcc
          ? `Base com ${scannedMessages} mensagem(ns) de clientes — nenhum padrão recorrente suficiente ainda.`
          : `Nenhuma objeção atingiu o mínimo de ${minOcc} ocorrências nas ${scannedMessages} mensagens analisadas.`,
  };
  setSetting('auto_learn_config', { ...cfg, lastRunAt: now, lastSummary: summary });

  return { ok: true, created: created.length, scannedMessages, summary, learnings: created };
}

/** Hook pós-investigação: só hipóteses com evidência forte (não dump de pergunta) e respeitando flag enabled. */
export function maybeAutoLearnFromInvestigation(question, result) {
  const cfg = getAutoLearnConfig();
  if (!cfg.enabled) return null;
  if (!result?.ok || !result.data) return null;
  if (result.investigation?.followUp) return null;
  if ((result.confidence || 0) < (cfg.minConfidence || 0.65)) return null;

  const stale = result.data.stale?.leads;
  if (Array.isArray(stale) && stale.length >= 5) {
    const title = `Reativar ${stale.length} leads parados`;
    const existing = listLearnings({ q: title, limit: 3 }).find((L) =>
      fold(L.title).includes('reativar')
    );
    return saveLearning({
      id: existing?.id,
      kind: 'recommendation',
      title,
      body: linesSafe(
        `${stale.length} leads sem movimento (evidência SQLite).`,
        ...stale.slice(0, 5).map((c) => `· ${c.name} · ${c.stage}`),
        'Recomendação — confirmar antes de follow-up em massa.'
      ),
      origin: 'auto-reasoner',
      confidence: 0.65,
      sourceRefs: stale.slice(0, 8).map((c) => ({ type: 'contact', id: c.id })),
    });
  }

  const objs = result.data.objections?.ranked?.filter((r) => r.count >= 3);
  if (objs?.length) {
    const top = objs[0];
    const title = `Objeção recorrente: ${top.label}`;
    const existing = listLearnings({ q: title, limit: 3 }).find((L) =>
      fold(L.title).includes(fold(top.label).slice(0, 12))
    );
    return saveLearning({
      id: existing?.id,
      kind: 'fact',
      title,
      body: linesSafe(
        `${top.count} trechos tagueados como “${top.label}”.`,
        ...(top.samples || []).slice(0, 3).map((s) => `· ${s.name}: “${s.body}”`)
      ),
      origin: 'auto-reasoner',
      confidence: Math.min(0.8, 0.5 + top.count * 0.05),
      sourceRefs: (top.samples || []).slice(0, 5).map((s) => ({
        type: 'message',
        id: s.messageId,
        contactId: s.contactId,
      })),
    });
  }
  return null;
}

function linesSafe(...parts) {
  return parts.filter((p) => p != null && String(p).trim() !== '').join('\n');
}
