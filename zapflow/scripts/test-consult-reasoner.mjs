/**
 * Consulta 2.0 — suite obrigatória de investigação.
 * Valida contra consultQuery + SQLite real (sem inventar).
 */
import { consultQuery } from '../server/consult.mjs';
import { db } from '../server/db.mjs';

const CASES = [
  'Como está a situação da Fernanda?',
  'Quais clientes chegaram pelo Instagram e ainda não compraram?',
  'Quais leads receberam proposta e não responderam?',
  'Qual campanha gerou mais vendas?',
  'Quais objeções aparecem com maior frequência?',
  'Quais clientes estão parados há mais de cinco dias?',
  'Existe relação entre tempo de resposta e conversão?',
  'Quais oportunidades comerciais estamos perdendo?',
  'O que aprendemos com as últimas conversas?',
  'Faça uma análise completa da operação.',
  // informais / follow-up / ausência
  'como ta a fernanda',
  'e os leads do insta que nao fecharam?',
  'tem dado de objeção? se nao tiver, fala o que falta',
];

const bad = new Set(['soft_refuse', 'refuse']);

function assertNoCnpjTrap(answer) {
  return !/manda (o )?cnpj|me d[aá] um gancho: site, cnpj|preciso do cnpj/i.test(answer || '');
}

function hasEvidence(out) {
  return (
    (Array.isArray(out.sources) && out.sources.length > 0) ||
    (Array.isArray(out.toolsUsed) && out.toolsUsed.length > 0) ||
    out.investigation?.steps?.length > 0 ||
    out.evidenceLayers?.found?.length > 0 ||
    out.intent === 'crm_intel' ||
    out.intent === 'intel_orchestrate' ||
    out.intent === 'mindmap'
  );
}

const contactCount = db.prepare('SELECT COUNT(*) AS c FROM contacts').get()?.c || 0;
const msgCount = db.prepare('SELECT COUNT(*) AS c FROM messages').get()?.c || 0;
console.log(`DB snapshot: ${contactCount} contacts · ${msgCount} messages\n`);

let pass = 0;
const rows = [];

for (const q of CASES) {
  let out;
  try {
    out = await consultQuery(q);
  } catch (err) {
    rows.push({ q, ok: false, intent: 'error', note: err.message });
    console.log(`FAIL | error             | ${q}`);
    console.log('   ', err.message);
    continue;
  }
  const intent = out.intent || '';
  const answer = String(out.answer || '');
  const ok =
    !bad.has(intent) &&
    out.ok !== false &&
    answer.length > 24 &&
    assertNoCnpjTrap(answer) &&
    hasEvidence(out);

  if (ok) pass += 1;
  const tools = (out.toolsUsed || out.investigation?.toolsUsed || []).slice(0, 5).join(',') || '—';
  rows.push({ q, ok, intent, tools, conf: out.confidence });
  console.log(
    `${ok ? 'PASS' : 'FAIL'} | ${String(intent).padEnd(18)} | tools=${tools} | ${q}`
  );
  if (!ok) console.log('   ', answer.slice(0, 160).replace(/\n/g, ' | '));
}

console.log(`\n${pass}/${CASES.length} ok`);
process.exit(pass === CASES.length ? 0 : 1);
