/**
 * Gera ~100k frases de treino (PT torto, gíria, EN) mapeadas às intents/APIs.
 * Saída: data/consult-corpus.jsonl + data/consult-corpus-map.json
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { generateCorpus, INTENT_SEEDS } from '../server/consult-utterances.mjs';
import { PUBLIC_API_CATALOG } from '../server/api-catalog.mjs';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const dataDir = path.join(__dirname, '..', 'data');
const target = Number(process.argv[2] || 100000);

fs.mkdirSync(dataDir, { recursive: true });
console.log(`Gerando ${target} frases…`);
const rows = generateCorpus(target);
const jsonlPath = path.join(dataDir, 'consult-corpus.jsonl');
const mapPath = path.join(dataDir, 'consult-corpus-map.json');

const fd = fs.openSync(jsonlPath, 'w');
for (const row of rows) {
  fs.writeSync(fd, JSON.stringify(row) + '\n');
}
fs.closeSync(fd);

const byIntent = {};
for (const row of rows) {
  byIntent[row.intent] = (byIntent[row.intent] || 0) + 1;
}

const map = {
  generatedAt: new Date().toISOString(),
  total: rows.length,
  intents: INTENT_SEEDS.map((i) => ({
    id: i.id,
    catalogId: i.catalogId,
    seedCount: i.seeds.length,
    corpusCount: byIntent[i.id] || 0,
  })),
  catalogApis: PUBLIC_API_CATALOG.length,
  byIntent,
};

fs.writeFileSync(mapPath, JSON.stringify(map, null, 2));
console.log(
  JSON.stringify({
    ok: true,
    total: rows.length,
    jsonl: jsonlPath,
    map: mapPath,
    intents: Object.keys(byIntent).length,
  })
);
