/**
 * Grounding de sessão — follow-up vs mudança de assunto.
 */
function fold(s) {
  return String(s || '')
    .toLowerCase()
    .normalize('NFD')
    .replace(/\p{M}/gu, '');
}

const FOLLOW_RE =
  /^(e\b|e a\b|e o\b|e os\b|e as\b|e dela\b|e dele\b|dela\b|dele\b|disso\b|desse\b|dessa\b|desses\b|e qual\b|e o deal\b|e a origem\b|e o valor\b|e compar|comparando com|e vs\b)/i;

const PRONOUN_RE = /\b(ela|ele|dela|dele|deles|delas|disso|desse|dessa|desses|desse lead|dessa lead|esses leads|essas|esse|essa)\b/i;

export function isFollowUpQuestion(question, context) {
  const q = String(question || '').trim();
  if (!q) return false;
  const focus =
    context?.investigationFocus || context?.data?.investigationFocus || null;
  const hasFocus =
    Boolean(context?.entities?.contactId || context?.entities?.name) ||
    Boolean(context?.matches?.[0]?.id) ||
    Boolean(focus?.contactIds?.length) ||
    Boolean(focus?.agentIds?.length) ||
    Boolean(focus?.filters) ||
    Boolean(focus);
  if (!hasFocus) return false;
  if (focus?.agentIds?.length && /^(mostr|prepar|detalh|qual|e\b|compar|plano|melhor)/i.test(q)) return true;
  if (FOLLOW_RE.test(q) || PRONOUN_RE.test(q) || /\b(isso|melhorar isso|essas conversas)\b/i.test(q)) return true;
  if (/^(me (fala|diz|conta) mais|continua|e agora|o que (podemos|posso|d[aá] pra|d[aá] para) fazer|pr[oó]ximo passo)/i.test(q) && !extractNewSubject(q)) return true;
  if (/^(qual|quanto|quais)\s+(o |a |os |as )?(deal|origem|utm|valor|stage|estagio|estágio|campanha)/i.test(q)) {
    return true;
  }
  // pergunta curta referindo métrica sem novo sujeito
  if (q.length < 48 && /\b(deal|origem|utm|valor|pedido|proposta|stage)\b/i.test(q) && !extractNewSubject(q)) {
    return true;
  }
  return false;
}

function extractNewSubject(question) {
  const m = String(question).match(
    /\b(?:da|do|de|sobre|com)\s+([A-ZÁÉÍÓÚÂÊÔÃÕ][\wÁÉÍÓÚÂÊÔÃÕáéíóúâêôãõç]+(?:\s+[A-ZÁÉÍÓÚÂÊÔÃÕ][\wÁÉÍÓÚÂÊÔÃÕáéíóúâêôãõç]+)?)/
  );
  return m?.[1] || '';
}

export function isTopicChange(question, context) {
  const l = fold(question);
  if (/\b(agenda|reunio(?:es|e)?|reuniao|marcar reun|compromisso)\b/.test(l) && !PRONOUN_RE.test(question)) return true;
  if (/\b(cnpj|cep|dominio|domínio|processo|dolar|dólar|bitcoin)\b/.test(l)) return true;
  const focus = fold(
    context?.entities?.name ||
      context?.matches?.[0]?.name ||
      context?.investigationFocus?.focusName ||
      ''
  );
  const subj = fold(extractNewSubject(question));
  if (subj && focus && subj.length >= 3 && !focus.includes(subj) && !subj.includes(focus.split(/\s+/)[0])) {
    // "comparando com Mariana" is extension, not topic change if follow marker
    if (/\bcompar/.test(l) || FOLLOW_RE.test(question)) return false;
    return true;
  }
  if (/\b(outra coisa|mudando de assunto|agora sobre|esquece|novo assunto)\b/.test(l)) return true;
  return false;
}

/**
 * Monta foco herdável a partir do resultado + contexto de entrada.
 */
export function buildInvestigationFocus(result, question, incoming) {
  const prev =
    incoming?.investigationFocus ||
    incoming?.data?.investigationFocus ||
    {};
  const contactIds = new Set(prev.contactIds || []);
  if (result?.entities?.contactId) contactIds.add(result.entities.contactId);
  for (const m of result?.matches || []) if (m.id) contactIds.add(m.id);
  if (result?.data?.client?.contact?.id) contactIds.add(result.data.client.contact.id);
  if (result?.data?.originFunnel?.leads) {
    for (const L of result.data.originFunnel.leads) if (L.id) contactIds.add(L.id);
  }

  const filters = {
    ...(prev.filters || {}),
    ...(result?.data?.originFunnel?.filters || {}),
  };

  return {
    focusName:
      result?.entities?.name ||
      result?.matches?.[0]?.name ||
      prev.focusName ||
      null,
    contactId:
      result?.entities?.contactId ||
      result?.matches?.[0]?.id ||
      prev.contactId ||
      null,
    contactIds: [...contactIds].slice(0, 40),
    filters,
    metric: prev.metric || null,
    periods: result?.data?.periodCompare?.label ? result.data.periodCompare : prev.periods || null,
    lastQuestion: question,
    goals: result?.investigation?.goals || prev.goals || [],
    agentHint: result?.data?.agentHint || prev.agentHint || null,
    agentIds: result?.investigationFocus?.agentIds || prev.agentIds || null,
    window: result?.investigationFocus?.window || prev.window || null,
    evidenceKind: result?.investigationFocus?.evidenceKind || prev.evidenceKind || null,
  };
}

/**
 * Mescla contexto de entrada para o reasoner.
 */
export function groundContext(question, context = null) {
  if (!context) {
    return { context: null, followUp: false, topicChange: false, grounded: null };
  }
  if (context.mentionedContact?.id) {
    const contact = context.mentionedContact;
    const focus = { contactId: contact.id, contactIds: [contact.id], focusName: contact.name, filters: {} };
    return {
      context: {
        ...context,
        entities: { kind: 'contact', name: contact.name, contactId: contact.id },
        matches: [{ id: contact.id, name: contact.name, reason: 'selecionado com @' }],
        investigationFocus: focus,
        followUp: true,
      },
      followUp: true, topicChange: false, grounded: focus,
    };
  }
  const topicChange = isTopicChange(question, context);
  if (topicChange) {
    return {
      context: null,
      followUp: false,
      topicChange: true,
      grounded: null,
    };
  }
  const followUp = isFollowUpQuestion(question, context);
  if (!followUp) return { context: null, followUp: false, topicChange: true, grounded: null };
  const focus =
    context.investigationFocus ||
    context.data?.investigationFocus ||
    null;

  const grounded = {
    ...context,
    followUp,
    investigationFocus: focus,
  };

  if (followUp && focus?.contactId && !grounded.entities?.contactId) {
    grounded.entities = {
      ...(grounded.entities || {}),
      kind: grounded.entities?.kind || 'contact',
      name: focus.focusName || grounded.entities?.name,
      contactId: focus.contactId,
    };
    if (!grounded.matches?.length && focus.contactId) {
      grounded.matches = [
        {
          id: focus.contactId,
          name: focus.focusName || 'contato',
          reason: 'foco da investigação',
        },
      ];
    }
  }

  return { context: grounded, followUp, topicChange: false, grounded: focus };
}

export function followUpSlots(question, focus) {
  const l = fold(question);
  const slots = [];
  if (/\b(deal|valor|negocio|negócio)\b/.test(l)) slots.push('deal_value');
  if (/\b(origem|utm|campanha|source)\b/.test(l)) slots.push('origin');
  if (/\b(stage|estagio|estágio|funil)\b/.test(l)) slots.push('stage');
  if (/\b(mensagem|falou|disse|conversa)\b/.test(l)) slots.push('messages');
  if (/\bcompar/.test(l)) slots.push('compare_entity');
  if (!slots.length && focus?.contactId) slots.push('client_status');
  return slots;
}
