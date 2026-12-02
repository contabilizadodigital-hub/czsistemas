/**
 * Multi-agente investigativo — cada um usa tools (não SQL clone).
 */
import { runTool } from './tool-registry.mjs';

function fold(s) {
  return String(s || '')
    .toLowerCase()
    .normalize('NFD')
    .replace(/\p{M}/gu, '');
}

function lines(...parts) {
  return parts.filter((p) => p != null && String(p).trim() !== '').join('\n');
}

async function investigate(agent, tools) {
  const findings = [];
  const evidence = [];
  const toolsUsed = [];
  for (const step of tools) {
    const tr = await runTool(step.tool, step.args || {});
    toolsUsed.push(step.tool);
    evidence.push({ tool: step.tool, ok: tr.ok, ms: tr.ms, error: tr.error });
    if (!tr.ok) continue;
    const d = tr.data || {};
    if (step.tool === 'stale_leads' && d.leads) {
      findings.push({
        text: d.leads.length
          ? `${d.leads.length} leads sem movimento (${d.days}d)`
          : `Nenhum lead parado (${d.days}d)`,
        confidence: 0.85,
        refs: (d.leads || []).slice(0, 3).map((c) => c.name),
      });
    }
    if (step.tool === 'ops_snapshot' && d.totalContacts != null) {
      findings.push({
        text: `${d.totalContacts} contatos · ${d.orderCount} pedidos · R$ ${Number(d.orderSum || 0).toFixed(0)}`,
        confidence: 0.95,
      });
    }
    if (step.tool === 'campaign_stats' && d.campaigns) {
      const top = d.campaigns[0];
      findings.push({
        text: top
          ? `Top origem: ${top.campaign} (${top.leads} leads, ${top.won} fechados)`
          : 'Sem campanhas atribuídas',
        confidence: 0.8,
        refs: top ? [top.campaign] : [],
      });
    }
    if (step.tool === 'top_buyers' && d.buyers?.[0]) {
      findings.push({
        text: `Top receita: ${d.buyers[0].name} (R$ ${Number(d.buyers[0].revenue || 0).toFixed(0)})`,
        confidence: 0.9,
        refs: d.buyers.slice(0, 3).map((b) => b.name),
      });
    }
    if (step.tool === 'search_messages' && d.messages?.length) {
      findings.push({
        text: `${d.messages.length} trechos de conversa`,
        confidence: 0.7,
        refs: d.messages.slice(0, 2).map((m) => m.contactName),
      });
    }
    if (step.tool === 'get_client_context' && d.dossierText) {
      findings.push({
        text: d.dossierText.split('\n').slice(0, 5).join(' · '),
        confidence: 0.9,
      });
    }
    if (step.tool === 'list_learnings' && d.items?.length) {
      findings.push({
        text: `Aprendizados: ${d.items.slice(0, 3).map((L) => L.title).join(' · ')}`,
        confidence: 0.75,
      });
    }
    if (step.tool === 'graph_neighbors' && d.stats) {
      findings.push({
        text: `Grafo ${d.stats.nodes} nós / ${d.stats.edges} arestas`,
        confidence: 0.9,
      });
    }
    if (step.tool === 'operation_diagnosis' && d.snapshot) {
      findings.push({
        text: `Ops ${d.snapshot.totalContacts} contatos · fechados ${d.conversionRatePct ?? '—'}% · faltando: ${(d.missing || []).join(', ') || 'nada crítico'}`,
        confidence: 0.9,
      });
    }
    if (step.tool === 'open_opportunities') {
      findings.push({
        text: `${(d.valuedOpen || []).length} deals com valor · ${(d.stale5d || []).length} parados`,
        confidence: 0.85,
      });
    }
    if (step.tool === 'response_vs_conversion' && d.sampleSize != null) {
      findings.push({
        text: `Resp. méd. ganho ${d.avgResponseMinutesWon ?? '—'}m vs aberto ${d.avgResponseMinutesOpen ?? '—'}m (n=${d.sampleSize})`,
        confidence: d.sampleSize >= 5 ? 0.7 : 0.4,
      });
    }
    if (step.tool === 'objection_stats' && d.ranked?.[0]) {
      findings.push({
        text: `Objeção top: ${d.ranked[0].label} (${d.ranked[0].count})`,
        confidence: 0.8,
      });
    }
  }
  if (!findings.length) {
    findings.push({ text: 'Sem evidência nova neste agente', confidence: 0.4 });
  }
  return { id: agent.id, label: agent.label, findings, evidence, toolsUsed };
}

const AGENT_PLANS = {
  comercial: {
    id: 'comercial',
    label: 'Agente Comercial',
    tools: [
      { tool: 'ops_snapshot', args: {} },
      { tool: 'stale_leads', args: { days: 7, limit: 10 } },
      { tool: 'top_buyers', args: { limit: 5 } },
    ],
  },
  marketing: {
    id: 'marketing',
    label: 'Agente de Marketing',
    tools: [
      { tool: 'campaign_stats', args: { limit: 10 } },
      { tool: 'ops_snapshot', args: {} },
    ],
  },
  relacionamento: {
    id: 'relacionamento',
    label: 'Agente de Relacionamento',
    tools: [
      { tool: 'objection_stats', args: {} },
      { tool: 'search_messages', args: { q: 'preço OR depois OR pensar OR caro', limit: 12 } },
      { tool: 'conversation_learnings', args: { q: 'objeção conversa', limit: 6 } },
      { tool: 'stale_leads', args: { days: 5, limit: 8 } },
    ],
  },
  inteligencia: {
    id: 'inteligencia',
    label: 'Agente de Inteligência',
    tools: [
      { tool: 'hybrid_retrieve', args: { q: 'oportunidade conversão', limit: 10 } },
      { tool: 'graph_neighbors', args: { limit: 30 } },
      { tool: 'list_learnings', args: { limit: 8 } },
    ],
  },
  estrategico: {
    id: 'estrategico',
    label: 'Agente Estratégico',
    tools: [
      { tool: 'operation_diagnosis', args: {} },
      { tool: 'open_opportunities', args: { limit: 10 } },
      { tool: 'response_vs_conversion', args: { sample: 60 } },
    ],
  },
};

function pickAgentIds(question) {
  const l = fold(question);
  if (/\b(campanha|utm|ads|marketing|origem)\b/.test(l)) {
    return ['marketing', 'inteligencia', 'estrategico'];
  }
  if (/\b(cliente|ficha|jornada|conversa|objec|objeção|relacionamento)\b/.test(l)) {
    return ['relacionamento', 'comercial', 'estrategico'];
  }
  if (/\b(oportun|vend|funil|lead|comercial|comprou)\b/.test(l)) {
    return ['comercial', 'estrategico', 'marketing'];
  }
  return ['comercial', 'marketing', 'relacionamento', 'inteligencia', 'estrategico'];
}

export async function orchestrate(question, { context = null } = {}) {
  const q = String(question || '').trim();
  if (!q) return null;
  const l = fold(q);
  const wantsOrchestra =
    /\bdiagnost\w*\b/.test(l) ||
    /\banalise\b|\banalisar\b|\banalisa\b|\banálise\b|\banaliza\b/.test(l) ||
    /\banálise completa\b|\banalise completa\b|\banaliza a opracao\b/.test(l) ||
    /\bo que (esta|está) acontecendo\b/.test(l) ||
    /\brecomenda\w*\b/.test(l) ||
    /\bestrateg\w*\b/.test(l) ||
    /\bcruz(ar|amento)?\b/.test(l) ||
    /\bmulti.?agente\b|\borquestr\w*\b/.test(l) ||
    /\b(visao|visão)\s+(geral|completa|360)\b/.test(l) ||
    /\bcentral de inteligencia\b/.test(l) ||
    /\bopera[cç][aã]o\b|\bopracao\b/.test(l);

  if (!wantsOrchestra) return null;

  // Se tem nome de pessoa, reasoner focado + agentes
  const agents = [];
  for (const id of pickAgentIds(q)) {
    const spec = AGENT_PLANS[id];
    // personaliza search_messages / hybrid com a pergunta
    const tools = spec.tools.map((t) => {
      if (t.tool === 'hybrid_retrieve') return { tool: t.tool, args: { q, limit: 10 } };
      if (t.tool === 'search_messages' && !/objec|conversa/.test(l)) {
        return { tool: t.tool, args: { q: q.slice(0, 60), limit: 10 } };
      }
      return t;
    });
    agents.push(await investigate(spec, tools));
  }

  const confidence =
    agents.reduce(
      (s, a) => s + (a.findings.reduce((x, f) => x + (f.confidence || 0.5), 0) / (a.findings.length || 1)),
      0
    ) / (agents.length || 1);

  const answer = lines(
    'Diagnóstico consolidado (tools reais):',
    ...agents.map((a) =>
      lines(
        `### ${a.label}`,
        ...a.findings.map(
          (f) => `· ${f.text}${f.refs?.length ? ` _( ${f.refs.slice(0, 3).join(', ')} )_` : ''}`
        )
      )
    )
  );

  return {
    ok: true,
    title: 'Central de inteligência',
    answer,
    intent: 'intel_orchestrate',
    confidence,
    agents: agents.map((a) => ({
      id: a.id,
      label: a.label,
      findings: a.findings,
      toolsUsed: a.toolsUsed,
    })),
    sources: [
      { name: 'Orchestrator', note: 'multi-agent tools' },
      ...agents.flatMap((a) =>
        (a.toolsUsed || []).slice(0, 2).map((t) => ({ name: t, note: a.id }))
      ),
    ],
    data: { agents },
    followUps: ['Leads sem resposta', 'Campanhas × compradores', 'Mapa mental'],
    suggestions: ['Quem precisa de atenção?', 'Investigue a Fernanda', 'Salvar aprendizado'],
  };
}
