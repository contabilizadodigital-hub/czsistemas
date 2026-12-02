/**
 * Suite NL — perguntas nunca cadastradas como intent rígido.
 * Mede: não soft_refuse em CRM, tem evidência/fonte, intent útil.
 */
import { consultQuery } from '../server/consult.mjs';

const CASES = [
  'como estão meus leads?',
  'quem está precisando de atenção?',
  'investigue tudo que aconteceu com a Fernanda',
  'como ta a Fernanda Alves?',
  'o que aprendemos com objeções nas conversas?',
  'compare o desempenho — quem comprou mais?',
  'visão geral do funil',
  'diagnóstico do CRM',
  'mapa mental',
];

const bad = new Set(['soft_refuse', 'refuse']);

let pass = 0;
for (const q of CASES) {
  const out = await consultQuery(q);
  const intent = out.intent || '';
  const okCrm =
    !bad.has(intent) &&
    (out.ok !== false) &&
    String(out.answer || '').length > 20 &&
    !/manda (o )?cnpj|me d[aá] um gancho: site, cnpj/i.test(out.answer || '');
  const hasSource = Array.isArray(out.sources) && out.sources.length > 0;
  const good = okCrm && (hasSource || intent === 'mindmap' || intent === 'reasoner' || intent === 'crm_intel' || intent === 'intel_orchestrate');
  if (good) pass += 1;
  console.log(
    `${good ? 'PASS' : 'FAIL'} | ${intent.padEnd(18)} | ${q}`
  );
  if (!good) console.log('   ', (out.answer || '').slice(0, 120).replace(/\n/g, ' | '));
}

console.log(`\n${pass}/${CASES.length} ok`);
process.exit(pass === CASES.length ? 0 : 1);
