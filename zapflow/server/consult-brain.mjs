/**
 * Cérebro da Consulta: leitura operacional, follow-ups, comandos em PT
 * e continuidade de assunto — sem despejar catálogo.
 */


function fold(s) {
  return String(s || '')
    .toLowerCase()
    .normalize('NFD')
    .replace(/\p{M}/gu, '');
}

function lines(...parts) {
  return parts.filter((p) => p != null && String(p).trim() !== '').join('\n');
}

function pickAction(actions, id) {
  return (actions || []).find((a) => a.id === id) || null;
}

/** Uma linha de leitura pro operador — só com o que veio das fontes. */
export function buildInsight(out = {}) {
  const e = out.entities || {};
  const c = out.data?.company || {};
  const matches = out.matches || [];
  const bits = [];

  if (e.kind === 'company') {
    if (e.situation) bits.push(e.situation);
    if (e.city || e.uf) bits.push([e.city, e.uf].filter(Boolean).join('/'));
    if (c.porte) bits.push(c.porte);
    if (!(e.phones || []).length) bits.push('sem telefone público');
    else bits.push('tem telefone');
    if ((e.sites || []).length) bits.push(`site ${e.sites[0]}`);
    if (matches.length) bits.push(`já na base (${matches[0].name})`);
    else bits.push('fora da base');
  } else if (e.kind === 'domain') {
    bits.push(e.name || 'domínio');
    if ((e.emails || []).length) bits.push('e-mail no registro');
    if (matches.length) bits.push('já na base');
    else bits.push('fora da base');
  } else if (e.kind === 'process') {
    if (e.tribunal) bits.push(e.tribunal);
    if (e.classe) bits.push(e.classe);
    if (matches.length) bits.push(`ligado a ${matches[0].name}`);
    else bits.push('sem vínculo na base');
  }

  return bits.filter(Boolean).slice(0, 5).join(' · ');
}

/** Próximas perguntas naturais — nunca chips de API. */
export function buildFollowUps(out = {}) {
  const e = out.entities || {};
  const c = out.data?.company || {};
  const matches = out.matches || [];
  const asks = [];

  if (e.kind === 'company') {
    if ((c.socios || []).length) asks.push('Quem são os sócios?');
    if ((e.phones || []).length || (e.emails || []).length) asks.push('Me passa os contatos');
    else if ((e.sites || []).length) asks.push(`Consulta o domínio ${e.sites[0]}`);
    if (e.address || e.cep) asks.push('Onde fica?');
    if (matches.length) asks.push('Já está na base?');
    else asks.push('Vira lead');
    if ((e.sites || []).length && !asks.some((a) => /domínio/i.test(a))) {
      asks.push(`Olha o site ${e.sites[0]}`);
    }
    if (c.capital) asks.push('Qual o capital social?');
  } else if (e.kind === 'domain') {
    asks.push('Tem e-mail no registro?');
    asks.push(matches.length ? 'Já está na base?' : 'Vira lead');
    if (e.name) asks.push(`DNS de ${e.name}`);
  } else if (e.kind === 'process') {
    asks.push(matches.length ? 'Quem é o cliente vinculado?' : 'Já está na base?');
    asks.push('Qual o tribunal?');
  }

  // unique, max 3
  const seen = new Set();
  return asks.filter((a) => {
    const k = fold(a);
    if (seen.has(k)) return false;
    seen.add(k);
    return true;
  }).slice(0, 3);
}

export function decorateOpsResult(out) {
  if (!out || !out.entities) return out;
  const insight = buildInsight(out);
  const followUps = buildFollowUps(out);
  return {
    ...out,
    insight,
    followUps,
    suggestions: followUps,
  };
}

/**
 * Comandos em linguagem natural com foco aberto.
 * Retorna null se não for comando.
 */
export function parseOpsCommand(question, context = {}) {
  const l = fold(question).trim();
  if (!l || !context?.entities) return null;
  const entities = context.entities;
  const actions = context.actions || [];
  const name = entities.fantasy || entities.name || 'isso';

  // salvar conhecimento aprendido na Consulta
  if (
    /\b(salva(r)?\s+(o\s+)?conhecimento|salva(r)?\s+(isso|essa\s+ficha|esse\s+dado)|aprende(r)?\s+(isso|essa)|guarda(r)?\s+(no\s+)?conhecimento|memoriza(r)?)\b/.test(
      l
    )
  ) {
    return { type: 'save_knowledge' };
  }

  // criar lead
  if (
    /\b(cria(r)?(\s+um)?\s+lead|vira\s+lead|transforma(r)?\s+em\s+lead|gera\s+lead|salva\s+(como\s+)?lead|quero\s+(um\s+)?lead)\b/.test(
      l
    )
  ) {
    const action = pickAction(actions, 'create_lead');
    if (action) return { type: 'crm', action, confirm: `Lead de ${name} criado.` };
  }

  // esteira / pipeline
  if (
    /\b(esteira|pipeline|qualifica(r|do)?|coloca(r)?\s+na\s+esteira|manda\s+pro\s+funil|pro\s+funil)\b/.test(l)
  ) {
    const action = pickAction(actions, 'pipeline');
    if (action) return { type: 'crm', action, confirm: `${name} na esteira.` };
  }

  // vincular
  if (/\b(vincula(r)?|liga(r)?\s+(ao|no|na)\s+cliente|amarra(r)?)\b/.test(l)) {
    const action = pickAction(actions, 'link_customer');
    const matches = context.matches || [];
    if (action && matches.length) {
      return {
        type: 'crm',
        action: {
          ...action,
          payload: { ...action.payload, contactId: matches[0].id },
        },
        confirm: `Vínculo com ${matches[0].name}.`,
      };
    }
    if (!matches.length) {
      return {
        type: 'say',
        title: 'Vínculo',
        answer: lines(
          `${name} ainda não bateu com ninguém na base.`,
          'Cria o lead ou busca o cliente em Clientes.'
        ),
      };
    }
  }

  // copiar
  if (/\b(copia(r)?|me\s+passa|passa\s+o|manda\s+o)\b/.test(l)) {
    if (/\b(email|e-mail)\b/.test(l) && entities.emails?.[0]) {
      return {
        type: 'copy',
        value: entities.emails[0],
        title: 'E-mail',
        answer: entities.emails[0],
      };
    }
    if (/\b(telefone|fone|whatsapp|wpp|celular)\b/.test(l) && entities.phones?.[0]) {
      return {
        type: 'copy',
        value: entities.phones[0],
        wa: `https://wa.me/55${String(entities.phones[0]).replace(/^55/, '')}`,
        title: 'Telefone',
        answer: entities.phones[0],
      };
    }
    if (/\b(site|dominio|domínio|url)\b/.test(l) && entities.sites?.[0]) {
      const site = entities.sites[0].startsWith('http')
        ? entities.sites[0]
        : `https://${entities.sites[0]}`;
      return { type: 'copy', value: site, title: 'Site', answer: site };
    }
    if (/\b(cnpj|documento)\b/.test(l) && entities.cnpj) {
      return { type: 'copy', value: entities.cnpj, title: 'CNPJ', answer: entities.cnpj };
    }
    if (/\b(endereco|endereço)\b/.test(l) && entities.address) {
      return { type: 'copy', value: entities.address, title: 'Endereço', answer: entities.address };
    }
    if (/\b(processo)\b/.test(l) && entities.processNumber) {
      return {
        type: 'copy',
        value: entities.processDisplay || entities.processNumber,
        title: 'Processo',
        answer: entities.processDisplay || entities.processNumber,
      };
    }
  }

  // abrir ficha / dossiê do foco (dela/dele/dessa/deste ou sem complemento)
  if (
    /\b(abre|abrir|mostra|mostrar|exibe|exibir|traz|puxa)\b/.test(l) &&
    /\b(ficha|dossi[eê]|board|painel|prontuario|prontuário)\b/.test(l) &&
    !/\b(cnpj|cep|processo|dominio|domínio)\b/.test(l)
  ) {
    return {
      type: 'open_ficha',
      title: `Ficha · ${name}`,
      answer: lines(
        `Ficha de **${name}** aberta no board.`,
        'Lead, esteira, copiar site — ou pergunta o que falta.'
      ),
    };
  }

  // abrir whatsapp
  if (/\b(abre|abrir|chama|chamar|manda zap|whatsapp)\b/.test(l) && entities.phones?.[0]) {
    const phone = entities.phones[0];
    return {
      type: 'copy',
      value: phone,
      wa: `https://wa.me/55${String(phone).replace(/^55/, '')}`,
      title: 'WhatsApp',
      answer: lines(`WhatsApp: ${phone}`, 'Abre pelo botão do board ou cola no app.'),
    };
  }

  // aprofundar domínio a partir do foco empresa
  if (
    /\b(consulta(r)?\s+(o\s+)?(site|dominio|domínio)|olha(r)?\s+(o\s+)?(site|dominio|domínio)|whois|dns|ssl)\b/.test(
      l
    ) &&
    entities.sites?.[0]
  ) {
    const host = fold(l).match(/([a-z0-9-]+\.(?:com\.)?br|[a-z0-9-]+\.[a-z]{2,})/);
    return {
      type: 'lookup_domain',
      domain: host?.[1] || entities.sites[0],
    };
  }

  // CEP do foco
  if (/\b(consulta(r)?\s+(o\s+)?cep|geo|coordenadas)\b/.test(l) && entities.cep) {
    return { type: 'lookup_cep', cep: entities.cep };
  }

  return null;
}

export function runOpsCommand(cmd) {
  if (!cmd) return null;
  if (cmd.type === 'say') {
    return {
      ok: true,
      title: cmd.title || 'Consulta',
      answer: cmd.answer,
      intent: 'ops_command',
      suggestions: [],
    };
  }
  if (cmd.type === 'copy') {
    return {
      ok: true,
      title: cmd.title || 'Copiado',
      answer: cmd.answer,
      intent: 'ops_command',
      copyValue: cmd.value,
      wa: cmd.wa || undefined,
      suggestions: [],
    };
  }
  if (cmd.type === 'crm' && cmd.action) {
    return {
      ok:true,title:'Confirmar ação',answer:'Revise a alteração antes de aplicar no CRM.',
      intent:'ops_command',pendingAction:{needsConfirmation:true,action:cmd.action.id,payload:cmd.action.payload || {},message:cmd.action.label},suggestions:[]
    };
  }
  return null;
}

/** Continuação conversacional com foco aberto — além do answerFromOpsContext básico. */
export function answerBrainFollowup(question, context = {}) {
  const entities = context.entities || {};
  const company = context.data?.company || {};
  const matches = Array.isArray(context.matches) ? context.matches : [];
  if (!entities || (!entities.cnpj && !entities.sites?.length && !entities.processNumber && !entities.name)) {
    return null;
  }

  const l = fold(question);
  const name = entities.fantasy || entities.name || 'esta operação';

  const pack = (title, answer, extra = {}) => ({
    ok: true,
    title,
    answer,
    intent: 'ops_context',
    entities,
    data: context.data,
    matches,
    actions: context.actions || [],
    followUps: buildFollowUps({ entities, data: context.data, matches }),
    sources: [{ name: 'Contexto da operação aberta', note: 'ok' }],
    ...extra,
  });

  // “me dá tudo / completo / de novo”
  if (/\b(tudo|completo|de novo|repete|resumo|me fala|conta\s+(mais|td|tudo)|o que (e|é)|status)\b/.test(l)) {
    return pack(
      `Resumo · ${name}`,
      lines(
        name,
        entities.cnpj ? `CNPJ ${entities.cnpj}` : null,
        entities.situation ? `Situação: ${entities.situation}` : null,
        company.porte ? `Porte: ${company.porte}` : null,
        company.abertura ? `Abertura: ${company.abertura}` : null,
        company.capital ? `Capital: ${company.capital}` : null,
        entities.cnae ? `CNAE: ${entities.cnae}` : null,
        entities.address || [entities.city, entities.uf].filter(Boolean).join(' / ') || null,
        (entities.phones || [])[0] ? `Tel: ${entities.phones[0]}` : null,
        (entities.emails || [])[0] ? `E-mail: ${entities.emails[0]}` : null,
        (entities.sites || [])[0] ? `Site: ${entities.sites[0]}` : null,
        matches.length ? `Na base: ${matches.map((m) => m.name).join(', ')}` : 'Fora da base',
        buildInsight({ entities, data: context.data, matches })
      )
    );
  }

  if (/\b(capital|patrimonio|patrimônio)\b/.test(l)) {
    return pack(
      `Capital · ${name}`,
      company.capital ? `Capital social: ${company.capital}` : 'Capital social não veio nas fontes.'
    );
  }

  if (/\b(situacao|situação|ativa|baixada|inapta|suspensa)\b/.test(l)) {
    return pack(
      `Situação · ${name}`,
      entities.situation
        ? `${name} está ${entities.situation}.`
        : 'Situação cadastral não veio nas fontes.'
    );
  }

  if (/\b(idade|quando abriu|abertura|fundada|fundacao|fundação)\b/.test(l)) {
    return pack(
      `Abertura · ${name}`,
      company.abertura ? `Abertura: ${company.abertura}` : 'Data de abertura não veio.'
    );
  }

  if (/\b(risco|vale a pena|confiavel|confiável|seria(a)?)\b/.test(l)) {
    const notes = [];
    if (entities.situation) {
      const sit = fold(entities.situation);
      if (/ativa|ativa regular|isenta/.test(sit)) notes.push(`Situação pública: ${entities.situation}.`);
      else notes.push(`Atenção: situação ${entities.situation}.`);
    }
    if (company.porte) notes.push(`Porte: ${company.porte}.`);
    if (company.abertura) notes.push(`Aberta em ${company.abertura}.`);
    if (!(ePhones(entities).length)) notes.push('Sem telefone público nas fontes.');
    notes.push('Isso é leitura de dado público, não due diligence.');
    return pack(`Leitura · ${name}`, lines(...notes));
  }

  if (/\b(secundari|outras atividades|cnaes?\s+secund)\b/.test(l)) {
    const list = company.secundarias || [];
    if (!list.length) return pack(`CNAEs · ${name}`, 'Sem CNAEs secundários nas fontes.');
    return pack(
      `CNAEs · ${name}`,
      lines(...list.slice(0, 8).map((s) => `· ${s}`))
    );
  }

  if (/\b(natureza|juridica|jurídica)\b/.test(l)) {
    return pack(
      `Natureza · ${name}`,
      company.natureza || 'Natureza jurídica não veio.'
    );
  }

  if (/\b(tribunal|classe|orgao|órgão)\b/.test(l) && entities.kind === 'process') {
    return pack(
      `Processo · ${name}`,
      lines(
        entities.processDisplay || entities.processNumber,
        entities.tribunal ? `Tribunal: ${entities.tribunal}` : null,
        entities.classe ? `Classe: ${entities.classe}` : null
      )
    );
  }

  if (/\b(proximo|próximo|e agora|o que (eu )?fa[cç]o|sugere|sugest)\b/.test(l)) {
    const insight = buildInsight({ entities, data: context.data, matches });
    const moves = [];
    if (!matches.length) moves.push('Criar lead ou colocar na esteira');
    else moves.push(`Vincular a ${matches[0].name}`);
    if ((entities.phones || [])[0]) moves.push('Abrir WhatsApp do contato público');
    if ((entities.sites || [])[0]) moves.push(`Consultar o domínio ${entities.sites[0]}`);
    if (!(entities.phones || []).length && (entities.sites || []).length) {
      moves.push('Buscar contato no site');
    }
    return pack(
      `Próximo · ${name}`,
      lines(insight, '', ...moves.map((m, i) => `${i + 1}. ${m}`))
    );
  }

  // site / domínio do foco — resposta direta, sem reabrir board
  if (/\b(site|dominio|domínio|url|link|www)\b/.test(l) && (entities.sites || [])[0]) {
    const site = entities.sites[0];
    const url = site.startsWith('http') ? site : `https://${site}`;
    return {
      ok: true,
      title: `Site · ${name}`,
      answer: lines(`Site de **${name}**: \`${site}\``, url),
      intent: 'site_answer',
      entities,
      data: context.data,
      matches,
      actions: context.actions || [],
      copyValue: url,
      followUps: ['Copia o site', 'Consulta o site', 'Vira lead'],
      sources: [{ name: 'Foco aberto', note: 'site' }],
    };
  }

  // lero / confusão / interjeição — NÃO recicla a ficha
  if (
    /^(osh|oxe|oxi|uei|ue|ué|ha+|hã+|hum+|hmm+|aff+|mds|nossa|serio|sério|kk+|haha+|rsrs+|wtf|what|hein|oi|eai|e aí|e ai|ok|certo|blz|beleza|ta|tá|uhum+|ahn+|aham+)\??!?\.?$/.test(
      l
    )
  ) {
    return {
      ok: true,
      title: name,
      answer: lines(
        `Ainda em **${name}**.`,
        'Manda uma pergunta de verdade: site, sócios, lead, esteira…'
      ),
      intent: 'chat_react',
      entities,
      data: context.data,
      matches,
      actions: context.actions || [],
      followUps: buildFollowUps({ entities, data: context.data, matches }),
      sources: [],
    };
  }

  // pronomes / deixis curta
  if (/^(ela|ele|dessa|desse|da empresa|do site|disso)\??$/.test(l)) {
    return {
      ok: true,
      title: `Sobre · ${name}`,
      answer: lines(
        `Ainda em **${name}**.`,
        buildInsight({ entities, data: context.data, matches }),
        'Pode pedir site, sócios, contato, lead ou esteira.'
      ),
      intent: 'chat_react',
      entities,
      data: context.data,
      matches,
      actions: context.actions || [],
      followUps: buildFollowUps({ entities, data: context.data, matches }),
      sources: [],
    };
  }

  return null;
}

function ePhones(entities) {
  return entities.phones || [];
}
