import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createAgentUpdateHandler } from '../server/agent-update.mjs';

const directory = mkdtempSync(join(tmpdir(), 'zapflow-skills-'));
const file = join(directory, 'test.sqlite');
let db;
try {
  db = new DatabaseSync(file);
  db.exec(`CREATE TABLE agents (id TEXT PRIMARY KEY, name TEXT, role TEXT, niche TEXT, system_prompt TEXT, skills_json TEXT);
    INSERT INTO agents VALUES ('test-agent', 'Clara', 'sdr', 'geral', 'Instruções originais', '[]');`);
  const request = (body, id = 'test-agent') => {
    const response = { code: 200, body: null, status(code) { this.code = code; return this; }, json(body) { this.body = body; return this; } };
    createAgentUpdateHandler(db)({ params: { id }, body }, response);
    return response;
  };
  assert.deepEqual(request({ skills: ['agenda', 'funil', 'agenda'] }).body, { ok: true, skills: ['agenda', 'funil'] });
  assert.equal(db.prepare('SELECT system_prompt FROM agents').get().system_prompt, 'Instruções originais');
  assert.deepEqual(request({ name: 'Clara atualizada' }).body.skills, ['agenda', 'funil']);
  assert.equal(request({ skills: 'agenda' }).code, 400);
  assert.equal(request({ skills: [null] }).code, 400);
  assert.equal(request({ skills: [] }, 'missing').code, 404);
  db.close();
  db = new DatabaseSync(file);
  assert.deepEqual(JSON.parse(db.prepare('SELECT skills_json FROM agents').get().skills_json), ['agenda', 'funil']);
  assert.deepEqual(request({ skills: ['funil'] }).body.skills, ['funil']);
  assert.deepEqual(request({ skills: [] }).body.skills, []);
  console.log('Skills: atribuição, remoção, persistência, edição de perfil e validação OK.');
} finally {
  db?.close();
  rmSync(directory, { recursive: true, force: true });
}
