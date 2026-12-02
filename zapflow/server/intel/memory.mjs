/**
 * Memory Engine — aprendizados persistentes (≠ rascunho de sessão).
 * Campos: origem, data, contexto, confiança, atualizável.
 */
import { db, uid } from '../db.mjs';

db.exec(`
  CREATE TABLE IF NOT EXISTS consult_learnings (
    id TEXT PRIMARY KEY,
    kind TEXT NOT NULL DEFAULT 'insight',
    title TEXT NOT NULL,
    body TEXT NOT NULL DEFAULT '',
    subject TEXT NOT NULL DEFAULT '',
    contact_id TEXT,
    origin TEXT NOT NULL DEFAULT 'consulta',
    context_json TEXT NOT NULL DEFAULT '{}',
    source_refs_json TEXT NOT NULL DEFAULT '[]',
    confidence REAL NOT NULL DEFAULT 0.6,
    hits INTEGER NOT NULL DEFAULT 0,
    active INTEGER NOT NULL DEFAULT 1,
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL
  );
  CREATE INDEX IF NOT EXISTS idx_learnings_subject ON consult_learnings(subject);
  CREATE INDEX IF NOT EXISTS idx_learnings_contact ON consult_learnings(contact_id);
  CREATE INDEX IF NOT EXISTS idx_learnings_updated ON consult_learnings(updated_at);
`);

function parseJson(raw, fallback) {
  try {
    return JSON.parse(raw || '') ?? fallback;
  } catch {
    return fallback;
  }
}

function rowToLearning(row) {
  if (!row) return null;
  return {
    id: row.id,
    kind: row.kind,
    title: row.title,
    body: row.body,
    subject: row.subject,
    contactId: row.contact_id || null,
    origin: row.origin,
    context: parseJson(row.context_json, {}),
    sourceRefs: parseJson(row.source_refs_json, []),
    confidence: Number(row.confidence) || 0,
    hits: row.hits || 0,
    active: row.active !== 0,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

export function listLearnings({ limit = 40, q = '', contactId = null, includeInactive = false } = {}) {
  const activeFilter = includeInactive ? '1 = 1' : 'active = 1';
  let rows;
  if (contactId) {
    rows = db
      .prepare(
        `SELECT * FROM consult_learnings WHERE ${activeFilter} AND contact_id = ?
         ORDER BY active DESC, updated_at DESC LIMIT ?`
      )
      .all(contactId, limit);
  } else if (q) {
    const like = `%${q}%`;
    rows = db
      .prepare(
        `SELECT * FROM consult_learnings WHERE ${activeFilter}
           AND (title LIKE ? COLLATE NOCASE OR body LIKE ? COLLATE NOCASE OR subject LIKE ? COLLATE NOCASE)
         ORDER BY active DESC, updated_at DESC LIMIT ?`
      )
      .all(like, like, like, limit);
  } else {
    rows = db
      .prepare(
        `SELECT * FROM consult_learnings WHERE ${activeFilter} ORDER BY active DESC, updated_at DESC LIMIT ?`
      )
      .all(limit);
  }
  return rows.map(rowToLearning);
}

export function updateLearning(id, patch = {}) {
  const cur = db.prepare('SELECT * FROM consult_learnings WHERE id = ?').get(id);
  if (!cur) return { ok: false, error: 'Aprendizado não encontrado.' };
  const nextTitle = patch.title !== undefined ? String(patch.title).trim().slice(0, 140) || cur.title : cur.title;
  const nextBody = patch.body !== undefined ? String(patch.body).trim().slice(0, 1600) : cur.body;
  const nextActive = patch.active !== undefined ? (patch.active ? 1 : 0) : cur.active;
  const now = new Date().toISOString();
  db.prepare(
    `UPDATE consult_learnings SET title = ?, body = ?, active = ?, updated_at = ? WHERE id = ?`
  ).run(nextTitle, nextBody, nextActive, now, id);
  return { ok: true, learning: getLearning(id) };
}

export function getLearning(id) {
  return rowToLearning(db.prepare('SELECT * FROM consult_learnings WHERE id = ?').get(id));
}

export function saveLearning(input = {}) {
  const title = String(input.title || '').trim();
  const body = String(input.body || '').trim();
  if (!title && !body) return { ok: false, error: 'Manda título ou corpo do aprendizado.' };

  const now = new Date().toISOString();
  const confidence = Math.max(0, Math.min(1, Number(input.confidence ?? 0.6)));
  const kind = String(input.kind || 'insight').slice(0, 40);
  const subject = String(input.subject || '').trim();
  const origin = String(input.origin || 'consulta').slice(0, 80);
  const contactId = input.contactId || input.contact_id || null;
  const context = input.context && typeof input.context === 'object' ? input.context : {};
  const sourceRefs = Array.isArray(input.sourceRefs)
    ? input.sourceRefs
    : Array.isArray(input.source_refs)
      ? input.source_refs
      : [];

  if (!input.id && origin==='consulta-manual' && context.turnId) {
    const existing=db.prepare("SELECT * FROM consult_learnings WHERE origin=? AND active=1 AND json_extract(context_json,'$.turnId')=? AND body=?").get(origin,context.turnId,body);
    if(existing)return {ok:true,id:existing.id,learning:rowToLearning(existing)};
  }
  if (input.id) {
    const cur = db.prepare('SELECT id FROM consult_learnings WHERE id = ?').get(input.id);
    if (!cur) return { ok: false, error: 'Aprendizado não encontrado.' };
    db.prepare(
      `UPDATE consult_learnings SET
         kind = ?, title = ?, body = ?, subject = ?, contact_id = ?, origin = ?,
         context_json = ?, source_refs_json = ?, confidence = ?, updated_at = ?, active = 1
       WHERE id = ?`
    ).run(
      kind,
      title || body.slice(0, 80),
      body,
      subject,
      contactId,
      origin,
      JSON.stringify(context),
      JSON.stringify(sourceRefs),
      confidence,
      now,
      input.id
    );
    return { ok: true, id: input.id, learning: getLearning(input.id) };
  }

  const id = uid('lrn');
  db.prepare(
    `INSERT INTO consult_learnings
      (id, kind, title, body, subject, contact_id, origin, context_json, source_refs_json, confidence, hits, active, created_at, updated_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0, 1, ?, ?)`
  ).run(
    id,
    kind,
    title || body.slice(0, 80),
    body,
    subject,
    contactId,
    origin,
    JSON.stringify(context),
    JSON.stringify(sourceRefs),
    confidence,
    now,
    now
  );
  return { ok: true, id, learning: getLearning(id) };
}

export function bumpLearningHit(id) {
  db.prepare(
    `UPDATE consult_learnings SET hits = hits + 1, updated_at = ? WHERE id = ?`
  ).run(new Date().toISOString(), id);
}

export function deleteLearning(id) {
  const r = db.prepare('DELETE FROM consult_learnings WHERE id = ?').run(id);
  if (r.changes) return { ok: true, deleted: id };
  return { ok: false, error: 'Não achei esse aprendizado.' };
}

/** Busca aprendizados relevantes pra uma pergunta (lexical). */
export function recallLearnings(question, limit = 6, { contactId = null, window = null } = {}) {
  const tokens = String(question || '')
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .split(/[^a-z0-9]+/)
    .filter((t) => t.length >= 3)
    .slice(0, 8);
  if (!tokens.length) return [];
  const all = listLearnings({limit:120,contactId}).filter(L =>
    L.origin !== 'auto-investigation' && (!window || (L.updatedAt >= window.from && L.updatedAt < window.to))
  );
  const scored = all
    .map((L) => {
      const hay = `${L.title} ${L.body} ${L.subject}`.toLowerCase().normalize('NFD').replace(/\p{M}/gu,'');
      let score = 0;
      for (const t of tokens) if (hay.includes(t)) score += 1;
      if (L.sourceRefs?.some(ref=>ref.id)) score += 0.5;
      score += 1/(1+Math.max(0,Date.now()-Date.parse(L.updatedAt))/2592000000);
      score += (L.confidence || 0) * 0.5;
      score += Math.min(2, (L.hits || 0) * 0.1);
      // Penaliza auto-dumps de investigação e títulos “Investigação: pergunta…”
      if (L.origin === 'auto-investigation' || /^investiga/i.test(L.title || '')) score -= 2;
      if ((L.confidence || 0) < 0.55) score -= 1;
      // Exige overlap real (não só confiança)
      const overlap = tokens.filter((t) => hay.includes(t)).length;
      if (overlap === 0) score = 0;
      return { L, score };
    })
    .filter((x) => x.score > 0.8)
    .sort((a, b) => b.score - a.score)
    .slice(0, limit);
  const seen=new Set();
  return scored.map(x=>x.L).filter(L=>{const key=[L.contactId,L.kind,L.title.toLowerCase().trim()].join('|'); if(seen.has(key))return false; seen.add(key); return true;});
}
