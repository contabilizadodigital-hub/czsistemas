/**
 * Context Engine — snapshot real do CRM pra Consulta.
 * Sem inventar métrica: só o que está no SQLite.
 */
import { db } from '../db.mjs';

function fold(s) {
  return String(s || '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/\s+/g, ' ')
    .trim();
}

function lines(...parts) {
  return parts.filter((p) => p != null && String(p).trim() !== '').join('\n');
}

function safeJson(raw, fallback = {}) {
  try {
    return JSON.parse(raw || '{}') || fallback;
  } catch {
    return fallback;
  }
}

function daysAgoIso(days) {
  const d = new Date(Date.now() - days * 86400000);
  return d.toISOString();
}

function parseDossier(row) {
  return safeJson(row?.dossier_json, {});
}

/** Contato completo + mensagens, pedidos, propostas, reuniões, origem. */
export function buildClientContext(contactId, { fullHistory = false } = {}) {
  if (!contactId) return null;
  const contact = db.prepare('SELECT * FROM contacts WHERE id = ?').get(contactId);
  if (!contact) return null;

  const messages = db
    .prepare(
      `SELECT id, sender, agent_name, body, created_at FROM messages
       WHERE contact_id = ? ORDER BY created_at DESC ${fullHistory ? '' : 'LIMIT 40'}`
    )
    .all(contactId);

  const orders = db
    .prepare(
      `SELECT id, item_name, quantity, total_amount, op_stage, notes, created_at
       FROM orders WHERE contact_id = ? ORDER BY created_at DESC ${fullHistory ? '' : 'LIMIT 20'}`
    )
    .all(contactId);

  const proposals = db
    .prepare(
      `SELECT id, title, amount, status, created_at FROM proposals
       WHERE contact_id = ? ORDER BY created_at DESC ${fullHistory ? '' : 'LIMIT 10'}`
    )
    .all(contactId);

  const meetings = db
    .prepare(
      `SELECT id, title, scheduled_at, status, notes FROM meetings
       WHERE contact_id = ? ORDER BY scheduled_at DESC ${fullHistory ? '' : 'LIMIT 10'}`
    )
    .all(contactId);

  const clicks = db
    .prepare(
      `SELECT id, ref, source, medium, campaign, content, term, gclid, fbclid, created_at, attributed_at
       FROM tracking_clicks WHERE contact_id = ? ORDER BY created_at DESC ${fullHistory ? '' : 'LIMIT 10'}`
    )
    .all(contactId);

  const agentsTouched = [
    ...new Set(messages.map((m) => m.agent_name).filter(Boolean)),
  ];

  const revenue = orders.reduce((s, o) => s + (Number(o.total_amount) || 0), 0);
  const lastMsg = messages[0] || null;
  const firstClientMsg = [...messages].reverse().find((m) => m.sender === 'client') || null;

  return {
    contact: {
      id: contact.id,
      name: contact.name,
      phone: contact.phone,
      email: contact.email || '',
      doc: contact.doc || '',
      stage: contact.stage,
      niche: contact.niche,
      dealValue: Number(contact.deal_value) || 0,
      city: contact.city || '',
      notes: contact.notes || '',
      lastMessageAt: contact.last_message_at || lastMsg?.created_at || null,
      createdAt: contact.created_at,
      origin: {
        source: contact.origin_source || '',
        medium: contact.origin_medium || '',
        campaign: contact.origin_campaign || '',
        content: contact.origin_content || '',
        term: contact.origin_term || '',
        gclid: contact.origin_gclid || '',
        ref: contact.origin_ref || '',
        at: contact.origin_at || '',
      },
      dossier: parseDossier(contact),
    },
    messages: messages.map((m) => ({
      id: m.id,
      sender: m.sender,
      agent: m.agent_name || '',
      body: m.body,
      at: m.created_at,
    })),
    orders,
    proposals,
    meetings,
    clicks,
    agentsTouched,
    revenue,
    firstAsk: firstClientMsg?.body || '',
    stats: {
      messageCount: messages.length,
      orderCount: orders.length,
      proposalCount: proposals.length,
      meetingCount: meetings.length,
    },
  };
}

/** Busca cliente por nome/fone/doc/campanha (LIKE). */
export function findContactsByQuery(query, limit = 8) {
  const q = String(query || '').trim();
  if (q.length < 2) return [];
  const like = `%${q}%`;
  const digits = q.replace(/\D/g, '');
  const rows = db
    .prepare(
      `SELECT id, name, phone, email, doc, stage, deal_value, last_message_at,
              origin_source, origin_medium, origin_campaign, city, notes
       FROM contacts
       WHERE name LIKE ? COLLATE NOCASE
          OR email LIKE ? COLLATE NOCASE
          OR notes LIKE ? COLLATE NOCASE
          OR origin_campaign LIKE ? COLLATE NOCASE
          OR (? != '' AND (phone LIKE ? OR REPLACE(REPLACE(REPLACE(doc,'.',''),'/',''),'-','') LIKE ?))
       ORDER BY COALESCE(last_message_at, created_at) DESC
       LIMIT ?`
    )
    .all(like, like, like, like, digits, `%${digits}%`, `%${digits}%`, limit);
  return rows;
}

/** Snapshot operacional agregado — só contagens reais. */
export function buildOpsSnapshot() {
  const byStage = db
    .prepare('SELECT stage, COUNT(*) AS c FROM contacts GROUP BY stage')
    .all();
  const totalContacts = byStage.reduce((s, r) => s + r.c, 0);
  const msgCount = db.prepare('SELECT COUNT(*) AS c FROM messages').get()?.c || 0;
  const orderCount = db.prepare('SELECT COUNT(*) AS c FROM orders').get()?.c || 0;
  const orderSum =
    db.prepare('SELECT COALESCE(SUM(total_amount),0) AS s FROM orders').get()?.s || 0;
  const stale = listStaleLeads(7, -1);
  const campaigns = topCampaigns(10);
  return {
    totalContacts,
    byStage: Object.fromEntries(byStage.map((r) => [r.stage, r.c])),
    msgCount,
    orderCount,
    orderSum,
    staleCount: stale.length,
    campaigns,
  };
}

export function listStaleLeads(days = 7, limit = 25) {
  const cutoff = daysAgoIso(days);
  return db
    .prepare(
      `SELECT id, name, phone, stage, deal_value, last_message_at, origin_campaign,
              origin_source
       FROM contacts
       WHERE stage NOT IN ('fechado','perdido')
         AND (
           (last_message_at IS NOT NULL AND last_message_at != '' AND last_message_at < ?)
           OR ((last_message_at IS NULL OR last_message_at = '') AND created_at < ?)
         )
       ORDER BY COALESCE(last_message_at, created_at) ASC
       LIMIT ?`
    )
    .all(cutoff, cutoff, limit);
}

export function topCampaigns(limit = 15) {
  const rows = db
    .prepare(
      `SELECT
         CASE WHEN origin_campaign IS NULL OR origin_campaign = '' THEN '(sem campanha)' ELSE origin_campaign END AS campaign,
         COUNT(*) AS leads,
         SUM(CASE WHEN stage = 'fechado' THEN 1 ELSE 0 END) AS won,
         SUM(CASE WHEN stage = 'fechado' THEN deal_value ELSE 0 END) AS deal_sum
       FROM contacts
       GROUP BY 1
       ORDER BY leads DESC
       LIMIT ?`
    )
    .all(limit);

  const orderByCampaign = db
    .prepare(
      `SELECT c.origin_campaign AS campaign, COALESCE(SUM(o.total_amount),0) AS revenue
       FROM orders o
       JOIN contacts c ON c.id = o.contact_id
       WHERE c.origin_campaign IS NOT NULL AND c.origin_campaign != ''
       GROUP BY c.origin_campaign`
    )
    .all();
  const revMap = new Map(orderByCampaign.map((r) => [r.campaign, r.revenue]));

  return rows.map((r) => ({
    campaign: r.campaign,
    leads: r.leads,
    won: r.won,
    dealSum: r.deal_sum,
    orderRevenue: revMap.get(r.campaign) || 0,
  }));
}

/** Quem comprou mais — por pedidos ou stage fechado. */
export function topBuyers(limit = 15) {
  const fromOrders = db
    .prepare(
      `SELECT c.id, c.name, c.stage, c.origin_campaign, c.origin_source,
              SUM(o.total_amount) AS revenue, COUNT(o.id) AS orders
       FROM orders o
       JOIN contacts c ON c.id = o.contact_id
       GROUP BY c.id
       ORDER BY revenue DESC
       LIMIT ?`
    )
    .all(limit);
  if (fromOrders.length) return fromOrders;

  return db
    .prepare(
      `SELECT id, name, stage, origin_campaign, origin_source, deal_value AS revenue, 0 AS orders
       FROM contacts WHERE stage = 'fechado' AND deal_value > 0
       ORDER BY deal_value DESC LIMIT ?`
    )
    .all(limit);
}

export function formatClientDossier(ctx) {
  if (!ctx?.contact) return 'Cliente não encontrado na base.';
  const c = ctx.contact;
  const o = c.origin;
  return lines(
    `**${c.name}** · ${c.stage}${c.niche && c.niche !== 'geral' ? ` · ${c.niche}` : ''}`,
    c.phone ? `Zap: ${c.phone}` : null,
    c.email ? `E-mail: ${c.email}` : null,
    c.doc ? `Doc: ${c.doc}` : null,
    c.city ? `Cidade: ${c.city}` : null,
    c.dealValue ? `Negócio: R$ ${c.dealValue.toFixed(2)}` : null,
    o.source || o.campaign
      ? `Origem: ${[o.source, o.medium, o.campaign].filter(Boolean).join(' / ') || '—'}`
      : 'Origem: não atribuída',
    o.ref ? `Ref rastreio: ${o.ref}` : null,
    ctx.firstAsk ? `Primeiro pedido: “${String(ctx.firstAsk).slice(0, 140)}”` : null,
    ctx.agentsTouched.length ? `Agentes: ${ctx.agentsTouched.join(', ')}` : null,
    ctx.stats.messageCount
      ? `Conversas: ${ctx.stats.messageCount} msgs · última ${c.lastMessageAt || '—'}`
      : 'Sem mensagens no Inbox',
    ctx.orders.length
      ? `Pedidos: ${ctx.orders
          .slice(0, 5)
          .map((x) => `${x.item_name} R$ ${Number(x.total_amount || 0).toFixed(0)} (${x.op_stage})`)
          .join(' · ')}`
      : null,
    ctx.revenue ? `Receita em pedidos: R$ ${ctx.revenue.toFixed(2)}` : null,
    ctx.proposals.length
      ? `Propostas: ${ctx.proposals.map((p) => `${p.title} (${p.status})`).join(' · ')}`
      : null,
    ctx.meetings.length
      ? `Agenda: ${ctx.meetings.map((m) => `${m.title} ${m.scheduled_at}`).join(' · ')}`
      : null,
    c.notes ? `Notas: ${String(c.notes).slice(0, 200)}` : null
  );
}

/**
 * Intents de inteligência CRM (SQL real).
 * Retorna payload no formato consultQuery ou null se não for pergunta de ops CRM.
 */
export function answerCrmIntel(question) {
  const raw = String(question || '').trim();
  if (!raw) return null;
  const l = fold(raw);

  const pack = (title, answer, extra = {}) => ({
    ok: true,
    title,
    answer,
    intent: 'crm_intel',
    sources: [{ name: 'CRM ZapFlow', note: 'sqlite' }],
    suggestions: extra.suggestions || [
      'Leads sem resposta',
      'Campanhas que mais converteram',
      'Quem comprou mais',
    ],
    followUps: extra.followUps || [
      'Leads sem resposta há 7 dias',
      'Campanhas x compradores',
      'Visão geral do funil',
    ],
    ...extra,
  });

  // Visão geral / funil
  if (
    /\b(visao geral|visão geral|resumo do (crm|funil|pipeline)|como (esta|está) o funil|snapshot|painel (do )?crm)\b/.test(
      l
    ) ||
    /^(funil|pipeline|ops|operacao|operação)$/.test(l)
  ) {
    const snap = buildOpsSnapshot();
    const stages = Object.entries(snap.byStage)
      .map(([k, v]) => `· ${k}: ${v}`)
      .join('\n');
    return pack(
      'CRM · visão geral',
      lines(
        `${snap.totalContacts} contatos na base`,
        stages || '· (sem estágios)',
        `${snap.msgCount} mensagens · ${snap.orderCount} pedidos · R$ ${Number(snap.orderSum).toFixed(0)} em pedidos`,
        snap.staleCount
          ? `${snap.staleCount} leads parados há 7+ dias sem resposta`
          : 'Nenhum lead parado há 7+ dias (pelo last_message_at)',
        snap.campaigns[0]
          ? `Top campanha em leads: ${snap.campaigns[0].campaign} (${snap.campaigns[0].leads})`
          : 'Sem campanhas atribuídas'
      )
    );
  }

  // Leads sem resposta
  if (
    /\b(sem resposta|parad[oa]s?|esquecid|nao respond|não respond|sem retorno|ghost|abandonad)\b/.test(l) ||
    /\bleads?\b.*\b(7|sete)\s*dias\b/.test(l) ||
    /\b(7|sete)\s*dias\b.*\bleads?\b/.test(l)
  ) {
    const days = /\b(\d+)\s*dias?\b/.test(l) ? Number(l.match(/\b(\d+)\s*dias?\b/)[1]) : 7;
    const stale = listStaleLeads(days, 20);
    if (!stale.length) {
      return pack(
        `Leads · ${days} dias`,
        `Nenhum lead aberto com última msg/criação há mais de ${days} dias.`
      );
    }
    return pack(
      `Leads sem resposta · ${days}d`,
      lines(
        `${stale.length} lead(s) sem movimento recente:`,
        ...stale.map(
          (c) =>
            `· ${c.name} · ${c.stage} · última ${c.last_message_at || 'criação'} · ${c.origin_campaign || 'sem campanha'}`
        )
      ),
      {
        entities: { kind: 'crm_list', name: 'Leads parados', stale },
        data: { stale, days },
      }
    );
  }

  // Cruzamento explícito com agente/pedidos/mensagens → deixa o reasoner (não regex raso)
  if (
    /\bcampanha/.test(l) &&
    /\b(agente|pedido|mensagem|lia|cruz)/.test(l)
  ) {
    return null;
  }

  // Campanhas x conversão / quem trouxe compradores
  if (
    /\b(campanha|utm|origem|rastreamento|anuncio|anúncio|ads)\b/.test(l) &&
    /\b(compr|conver|melhor|trouxe|funcion|roi|resultado|ganh|fechad)\b/.test(l)
  ) {
    const camps = topCampaigns(12);
    const buyers = topBuyers(8);
    if (!camps.length && !buyers.length) {
      return pack('Campanhas', 'Sem dados de origem/campanha ou pedidos na base ainda.');
    }
    return pack(
      'Campanhas × resultado',
      lines(
        camps.length
          ? lines(
              'Por origem atribuída:',
              ...camps.map(
                (c) =>
                  `· ${c.campaign}: ${c.leads} leads · ${c.won} fechados · pedidos R$ ${Number(c.orderRevenue).toFixed(0)}`
              )
            )
          : null,
        buyers.length
          ? lines(
              'Quem mais gerou receita (pedidos/fechados):',
              ...buyers.map(
                (b) =>
                  `· ${b.name}: R$ ${Number(b.revenue).toFixed(0)}${b.origin_campaign ? ` · campanha ${b.origin_campaign}` : ' · sem campanha'}`
              )
            )
          : null
      ),
      { data: { campaigns: camps, buyers } }
    );
  }

  if (/\b(campanhas?|origens?|utm)\b/.test(l) && !/\b(cliente|lead|quem e|quem é)\b/.test(l)) {
    const camps = topCampaigns(15);
    if (!camps.length) return pack('Campanhas', 'Nenhuma origem/campanha gravada nos contatos.');
    return pack(
      'Campanhas',
      lines(
        ...camps.map(
          (c) =>
            `· ${c.campaign}: ${c.leads} leads · ${c.won} fechados · R$ ${Number(c.orderRevenue || c.dealSum || 0).toFixed(0)}`
        )
      ),
      { data: { campaigns: camps } }
    );
  }

  // Quem comprou mais
  if (/\b(quem comprou|mais compr|top compr|maiores clientes|melhor cliente)\b/.test(l)) {
    const buyers = topBuyers(12);
    if (!buyers.length) return pack('Compradores', 'Sem pedidos nem fechados com valor na base.');
    return pack(
      'Quem comprou mais',
      lines(
        ...buyers.map(
          (b) =>
            `· ${b.name} · R$ ${Number(b.revenue).toFixed(0)}${b.orders ? ` · ${b.orders} pedido(s)` : ''} · ${b.stage}${b.origin_campaign ? ` · ${b.origin_campaign}` : ''}`
        )
      ),
      { data: { buyers } }
    );
  }

  // Oportunidades / parado no funil
  if (
    /\b(oportunidades?|deixando passar|parad[oa]s? no funil|negociac(ao|ões|oes) parad)\b/.test(l)
  ) {
    const stale = listStaleLeads(5, 15);
    const hot = db
      .prepare(
        `SELECT id, name, stage, deal_value, last_message_at, origin_campaign
         FROM contacts
         WHERE stage IN ('proposta','reuniao','qualificacao') AND deal_value > 0
         ORDER BY deal_value DESC LIMIT 12`
      )
      .all();
    return pack(
      'Oportunidades',
      lines(
        hot.length
          ? lines(
              'Negócios abertos com valor:',
              ...hot.map(
                (c) =>
                  `· ${c.name} · ${c.stage} · R$ ${Number(c.deal_value).toFixed(0)} · ${c.last_message_at || 'sem msg'}`
              )
            )
          : 'Nenhum deal aberto com valor preenchido.',
        stale.length
          ? lines(
              'Parados (5+ dias):',
              ...stale.slice(0, 8).map((c) => `· ${c.name} · ${c.stage}`)
            )
          : null
      ),
      { data: { hot, stale } }
    );
  }

  // Qualquer pergunta falando de um contato da base → ficha (não pede CNPJ à toa)
  const namedCrm =
    l.match(
      /(?:ficha|jornada|contexto|historia|história|status|situacao|situação)\s+d[aeo]\s+(.+)$/
    ) ||
    l.match(/^(?:cliente|lead|contato)\s+(.+)$/) ||
    l.match(/^(?:me fala (?:d[aeo]|sobre)|sobre (?:o|a) cliente)\s+(.+)$/) ||
    l.match(
      /^(?:como (?:ta|tá|esta|está|anda|vai)|e ai|e aí|atualiza|atualizacao|atualização)\s+(?:d[aeo]\s+|a |o |as |os )?(.+)$/
    ) ||
    l.match(/^(?:e a |e o |cad[eê] (?:a |o )?|onde esta|onde está)\s*(.+)$/) ||
    l.match(/^(?:quem e|quem é|o que e|o que é)\s+(?:a |o |as |os )?(.+)$/);

  if (namedCrm?.[1]) {
    let name = namedCrm[1]
      .replace(/[?!.]+$/g, '')
      .replace(/\b(hoje|agora|ai|aí|pra mim|me fala)\b/g, '')
      .trim();
    // tira artigo residual
    name = name.replace(/^(?:a |o |as |os |da |do |de )+/i, '').trim();
    // métricas / junk não são nomes de contato
    if (
      /^(deal|value|valor|origem|utm|stage|estagio|estágio|campanha|pedido|agenda|tracking)$/i.test(
        name
      ) ||
      /\bdeal\s*value\b/i.test(name)
    ) {
      return null;
    }
    if (name.length >= 2 && !/^(ele|ela|isso|crm|funil|cliente|lead)$/.test(name)) {
      const hits = findContactsByQuery(name, 5);
      if (hits.length) {
        const exact =
          hits.find((h) => fold(h.name).includes(fold(name))) ||
          hits.find((h) => fold(name).split(/\s+/).every((t) => fold(h.name).includes(t))) ||
          hits[0];
        const ctx = buildClientContext(exact.id);
        const more =
          hits.length > 1
            ? lines(
                'Outros parecidos:',
                ...hits.slice(1).map((h) => `· ${h.name} · ${h.stage}`)
              )
            : null;
        return pack(`Ficha · ${exact.name}`, lines(formatClientDossier(ctx), more), {
          entities: {
            kind: 'contact',
            name: exact.name,
            phones: exact.phone ? [exact.phone] : [],
            contactId: exact.id,
          },
          matches: hits.map((h) => ({
            id: h.id,
            name: h.name,
            phone: h.phone,
            stage: h.stage,
            reason: 'contato na base',
          })),
          data: { client: ctx },
          actions: [
            {
              id: 'open_inbox',
              label: 'Abrir conversa',
              kind: 'nav',
              href: '#inbox',
              payload: { contactId: exact.id },
            },
          ],
        });
      }
      // “ficha da X” sem hit → fala claro; “quem é marca” sem hit → deixa who_is
      if (
        /^(?:ficha|jornada|contexto|cliente|lead|contato|como |e a |e o |cad)/.test(l) ||
        /\bficha\b|\bjornada\b|\bcliente\b/.test(l)
      ) {
        return pack(
          `CRM · ${name}`,
          `Não achei “${name}” nos contatos. Manda telefone, outro nome, ou CNPJ/domínio se for empresa.`
        );
      }
    }
  }

  // Objeções / o que aprendemos com desistentes — só se houver notas/msgs reais
  if (
    /\b(desist|nao compr|não compr|objec(ao|ão|oes|ões)|perdid[oa]s?|churn)\b/.test(l) &&
    /\b(aprend|o que|por que|porque|padrao|padrão)\b/.test(l)
  ) {
    const lost = db
      .prepare(
        `SELECT id, name, stage, notes, origin_campaign FROM contacts
         WHERE stage IN ('novo','qualificacao','proposta','reuniao')
           AND (notes IS NOT NULL AND notes != '')
         ORDER BY COALESCE(last_message_at, created_at) DESC LIMIT 15`
      )
      .all();
    const lostMsgs = db
      .prepare(
        `SELECT c.name, m.body, m.created_at
         FROM messages m
         JOIN contacts c ON c.id = m.contact_id
         WHERE m.sender = 'client'
           AND c.stage NOT IN ('fechado')
           AND (lower(m.body) LIKE '%caro%' OR lower(m.body) LIKE '%depois%'
             OR lower(m.body) LIKE '%não%' OR lower(m.body) LIKE '%nao %'
             OR lower(m.body) LIKE '%pensar%' OR lower(m.body) LIKE '%outro%')
         ORDER BY m.created_at DESC LIMIT 12`
      )
      .all();
    if (!lost.length && !lostMsgs.length) {
      return pack(
        'Aprendizados · desistências',
        'Não tem nota nem mensagem de objeção indexável ainda. Quando o Inbox/notas tiverem isso, eu cruzo aqui — sem inventar.'
      );
    }
    return pack(
      'Sinais de trava',
      lines(
        lost.length
          ? lines(
              'Notas em leads abertos:',
              ...lost.map(
                (c) => `· ${c.name} (${c.stage}): ${String(c.notes).slice(0, 120)}`
              )
            )
          : null,
        lostMsgs.length
          ? lines(
              'Trechos do cliente (abertos):',
              ...lostMsgs.map((m) => `· ${m.name}: “${String(m.body).slice(0, 100)}”`)
            )
          : null
      ),
      { data: { lost, lostMsgs } }
    );
  }

  return null;
}

/** Anexa contexto CRM rico quando já há match de contato. */
export function enrichMatchesWithContext(matches = []) {
  return (matches || []).slice(0, 5).map((m) => {
    const ctx = buildClientContext(m.id);
    if (!ctx) return m;
    return {
      ...m,
      origin: ctx.contact.origin,
      lastMessageAt: ctx.contact.lastMessageAt,
      messageCount: ctx.stats.messageCount,
      revenue: ctx.revenue,
      agentsTouched: ctx.agentsTouched,
      firstAsk: ctx.firstAsk ? String(ctx.firstAsk).slice(0, 120) : '',
    };
  });
}
