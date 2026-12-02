/**
 * Conecta TODAS as APIs do catálogo em custom_tools (1 linha por item do catálogo).
 * Unicidade por nome — URLs iguais (ex. ViaCEP CEP vs UF/rua) entram as duas.
 */
import { db, uid } from '../server/db.mjs';
import { PUBLIC_API_CATALOG, enrichApiCatalog } from '../server/api-catalog.mjs';

const catalog = enrichApiCatalog(PUBLIC_API_CATALOG);
const existingNames = new Set(
  db.prepare('SELECT name FROM custom_tools').all().map((r) => String(r.name || '').trim().toLowerCase())
);

const insert = db.prepare(
  'INSERT INTO custom_tools (id, name, description, method, url, headers_json, body_template, sample_input, active, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, 1, ?)'
);

let added = 0;
const now = new Date().toISOString();
for (const item of catalog) {
  const url = String(item.url || '').trim();
  const name = String(item.name || '').trim();
  if (!url || !name) continue;
  const key = name.toLowerCase();
  if (existingNames.has(key)) continue;
  insert.run(
    uid('tool'),
    name,
    item.description || '',
    String(item.method || 'GET').toUpperCase(),
    url,
    JSON.stringify(item.headers || {}),
    item.bodyTemplate || '',
    item.sampleInput || '',
    now
  );
  existingNames.add(key);
  added += 1;
}

const total = db.prepare('SELECT COUNT(*) AS c FROM custom_tools').get().c;
const catalogConnected = catalog.filter((item) =>
  existingNames.has(String(item.name || '').trim().toLowerCase())
).length;
console.log(
  JSON.stringify({
    ok: true,
    added,
    connected: total,
    catalog: catalog.length,
    catalogConnected,
  })
);
