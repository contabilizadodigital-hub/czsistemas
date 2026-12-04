/**
 * Playbooks CRM por nicho — o mapa que liga Rastreamento → Clientes → Funil → Catálogo → Agenda → Financeiro → APIs.
 * Não é “lista de WhatsApp”: é o sistema operacional do negócio.
 */

export const CRM_MODULES = [
  { id: 'tracking', label: 'Rastreamento', blurb: 'De onde veio o lead (campanha, UTM, indicação)' },
  { id: 'customers', label: 'Clientes', blurb: 'Carteira, LTV, origem, fichas' },
  { id: 'kanban', label: 'Funil', blurb: 'Etapas comerciais e operacionais' },
  { id: 'inbox', label: 'Conversas', blurb: 'Atendimento + enriquecimento ao vivo' },
  { id: 'catalog', label: 'Catálogo', blurb: 'Ofertas, estoque, pacotes' },
  { id: 'meetings', label: 'Agenda', blurb: 'Visitas, sessões, calls' },
  { id: 'cash', label: 'Financeiro', blurb: 'Pix, tickets, ROAS, reajuste' },
  { id: 'workflow', label: 'Fluxograma', blurb: 'Automações do nicho' },
  { id: 'agents', label: 'Agentes & APIs', blurb: 'Ferramentas conectadas ao CRM' },
];

/** @typedef {{ id: string, name: string, color: string, promise: string, tracking: string[], stages: string[], funnel?: {id: string, label: string}[], modules: string[], apis: string[], kpis: string[], enrichment: string[] }} NichePlaybook */

/** @type {NichePlaybook[]} */
export const NICHE_PLAYBOOKS = [
  {
    id: 'contabilidade',
    name: 'Escritório contábil',
    color: '#8b5cf6',
    promise: 'Lead → diagnóstico (porte e regime) → reunião → proposta de honorários → fechado → cliente e assinatura na Central',
    tracking: [
      'Google Ads (busca: “contador [cidade]”, “abrir empresa”, “contabilidade para MEI”)',
      'Google Meu Negócio (ligações e cliques no WhatsApp)',
      'Indicação de cliente (link com UTM medium=indicacao)',
      'Conteúdo no Instagram / site com link rastreado para o WhatsApp',
      'Parcerias (advogados, bancos, sindicatos) com UTM medium=parceiro',
    ],
    stages: ['Novo lead', 'Diagnóstico', 'Reunião', 'Proposta enviada', 'Fechado', 'Perdido'],
    // ids compatíveis com o funil padrão (novo, qualificacao, reuniao, proposta, fechado): aplicar não deixa lead sem etapa
    funnel: [
      { id: 'novo', label: 'Novo lead' },
      { id: 'qualificacao', label: 'Diagnóstico (porte e regime)' },
      { id: 'reuniao', label: 'Reunião' },
      { id: 'proposta', label: 'Proposta enviada' },
      { id: 'fechado', label: 'Fechado' },
      { id: 'perdido', label: 'Perdido' },
    ],
    modules: ['tracking', 'customers', 'inbox', 'kanban', 'meetings', 'cash'],
    apis: ['cat_cnpj', 'cat_receitaws', 'cat_cep', 'cat_ddd', 'cat_feriados', 'cat_bcb_ipca'],
    kpis: ['Custo por lead', 'Lead → reunião', 'Proposta → fechado', 'Honorário médio', 'Tempo até fechar'],
    enrichment: [
      'CNPJ: razão social, CNAE, porte e situação na Receita',
      'Regime tributário e faturamento aproximado (diagnóstico)',
      'Nº de funcionários (folha) e notas emitidas por mês',
      'IPCA para o reajuste anual do honorário',
    ],
  },
  {
    id: 'advogado',
    name: 'Advocacia',
    color: '#6366f1',
    promise: 'Lead jurídico → ficha enriquecida → andamento DataJud → proposta → honorário',
    tracking: [
      'Google Ads (busca: “advogado trabalhista [cidade]”)',
      'Meta Ads (remarketing de conteúdo jurídico)',
      'Indicação de cliente (link /r/indicacao)',
      'SEO / site com snippet ZapFlow nos CTAs de WhatsApp',
      'Parceria com contadores (UTM medium=parceiro)',
    ],
    stages: ['Novo lead', 'Triagem da causa', 'Consulta DataJud', 'Proposta de honorários', 'Contrato / Fechado'],
    modules: ['tracking', 'customers', 'inbox', 'kanban', 'meetings', 'cash', 'agents'],
    apis: [
      'cat_datajud_tjsp',
      'cat_datajud_trf1',
      'cat_datajud_tst',
      'cat_datajud_stj',
      'cat_cnpj',
      'cat_receitaws',
      'cat_cep',
      'cat_ddd',
      'cat_feriados',
      'cat_bcb_ipca',
    ],
    kpis: ['CPL jurídico', 'Taxa de triagem→consulta', 'Ticket médio de honorário', 'ROAS campanha'],
    enrichment: [
      'CNPJ da empresa-ré / cliente PJ na ficha',
      'CEP do foro / comarca',
      'Movimentações DataJud traduzidas no dossiê',
      'IPCA para reajuste contratual',
    ],
  },
  {
    id: 'nutricionista',
    name: 'Clínica · Nutri · Saúde',
    color: '#10b981',
    promise: 'Anúncio → anamnese → pacote de sessões → retorno automático → LTV',
    tracking: [
      'Meta Ads (antes/depois, reels)',
      'Google Ads (busca local “nutricionista”)',
      'Indicação de paciente (código ZFxxxxx)',
      'Parceria academia / personal',
      'Orgânico Instagram → link rastreado',
    ],
    stages: ['Lead', 'Anamnese', 'Plano / Pacote', 'Sessão agendada', 'Recorrente'],
    modules: ['tracking', 'customers', 'inbox', 'kanban', 'catalog', 'meetings', 'cash'],
    apis: ['cat_cep', 'cat_ddd', 'cat_feriados', 'cat_clima', 'cat_ean', 'cat_cambio'],
    kpis: ['Custo por agendamento', 'Show-rate das sessões', 'Pacotes vendidos', 'Recompra 30/60d'],
    enrichment: [
      'DDD/CEP pra saber região do paciente',
      'Feriados pra não marcar retorno em dia morto',
      'EAN de suplementos no catálogo',
    ],
  },
  {
    id: 'agencia',
    name: 'Agência · Sites · Serviços',
    color: '#f59e0b',
    promise: 'Lead de site → auditoria ao vivo → proposta → fechamento → upsell',
    tracking: [
      'Google Ads (criação de site / tráfego)',
      'Meta Ads (cases)',
      'LinkedIn / indicação B2B',
      'Outbound com UTM no WhatsApp',
      'Parceiros (contabilidade, mentoria)',
    ],
    stages: ['Lead', 'Auditoria do site', 'Proposta', 'Kickoff', 'Entrega / Recurrente'],
    modules: ['tracking', 'customers', 'inbox', 'kanban', 'catalog', 'meetings', 'workflow', 'cash'],
    apis: ['cat_registrobr', 'cat_github', 'cat_cnpj', 'cat_cep', 'cat_geo', 'cat_feriados', 'cat_webhook'],
    kpis: ['CPL B2B', 'Taxa auditoria→proposta', 'Ticket projeto', 'MRR de manutenção'],
    enrichment: [
      'CNPJ na ficha do lead PJ',
      'Domínio .br no dossiê (Registro.br)',
      'Geo do endereço da empresa',
      'Webhook pro ERP / n8n no fechamento',
    ],
  },
  {
    id: 'loja',
    name: 'Loja · E-commerce · Varejo',
    color: '#ec4899',
    promise: 'Clique no anúncio → conversa → estoque vivo → pedido → frete → recompra',
    tracking: [
      'Meta Ads (catálogo / retarget)',
      'Google Ads Shopping / Performance Max',
      'Influencer (utm_content=criador)',
      'Organic / bio link',
      'Cupom de indicação rastreado',
    ],
    stages: ['Lead', 'Interesse produto', 'Carrinho / Orçamento', 'Pago', 'Enviado'],
    modules: ['tracking', 'customers', 'inbox', 'kanban', 'catalog', 'cash', 'agents'],
    apis: [
      'cat_cep',
      'cat_viacep',
      'cat_ddd',
      'cat_ean',
      'cat_isbn',
      'cat_fipe',
      'cat_fipe_motos',
      'cat_cambio',
      'cat_pix_participantes',
      'cat_bancos',
      'cat_ncm',
      'cat_feriados',
      'cat_clima',
    ],
    kpis: ['ROAS', 'Custo por pedido', 'Ticket médio', 'Ruptura de estoque', 'Recompra'],
    enrichment: [
      'CEP → frete / cobertura',
      'EAN → cadastro rápido de produto',
      'FIPE se for autopeças / seminovos',
      'Câmbio se precifica em dólar',
      'NCM pra NF-e',
    ],
  },
  {
    id: 'imobiliaria',
    name: 'Imobiliária · Corretores',
    color: '#06b6d4',
    promise: 'Campanha de imóvel → qualificação → visita → proposta → fechamento',
    tracking: [
      'Meta Ads (carrossel de imóveis)',
      'Google Ads (bairro + “aluguel/venda”)',
      'Portal (ZAP/VivaReal) com UTM',
      'Placa do imóvel → QR / link /r/',
      'Indicação de corretor parceiro',
    ],
    stages: ['Lead', 'Qualificação (bairro/faixa)', 'Visita', 'Proposta / Proposta de aluguel', 'Fechado'],
    modules: ['tracking', 'customers', 'inbox', 'kanban', 'catalog', 'meetings', 'cash'],
    apis: ['cat_cep', 'cat_viacep', 'cat_geo', 'cat_ibge_municipios', 'cat_ddd', 'cat_feriados', 'cat_clima', 'cat_cnpj', 'cat_bcb_selic'],
    kpis: ['CPL por bairro', 'Visitas/semana', 'Taxa visita→proposta', 'Ticket / comissão'],
    enrichment: [
      'CEP/geo do imóvel e do lead',
      'Município IBGE na ficha',
      'Clima no dia da visita',
      'CNPJ da construtora / imobiliária parceira',
      'SELIC como contexto de financiamento',
    ],
  },
  {
    id: 'infoprodutor',
    name: 'Infoprodutor · Mentoria',
    color: '#a855f7',
    promise: 'Campanha → qualificação de momento → oferta certa → call → pagamento → turma',
    tracking: [
      'Meta Ads (VSL / lead magnet)',
      'YouTube / Google Ads',
      'Orgânico (bio, stories, lives)',
      'Afiliados (utm_content=afiliado_id)',
      'Lista de e-mail → WhatsApp com código ZF',
    ],
    stages: ['Lead', 'Nutrição / Diagnóstico', 'Oferta', 'Call agendada', 'Aluno / Fechado'],
    modules: ['tracking', 'customers', 'inbox', 'kanban', 'catalog', 'meetings', 'cash', 'workflow'],
    apis: ['cat_cambio', 'cat_taxas', 'cat_feriados', 'cat_ddd', 'cat_cep', 'cat_webhook', 'cat_github'],
    kpis: ['CPL', 'Show-rate da call', 'Conversão call→venda', 'ROAS por criativo', 'LTV da turma'],
    enrichment: [
      'DDD pra clusterizar turmas regionais',
      'Feriados no calendário de lives',
      'Webhook pro checkout / área de membros',
      'Câmbio se vende mentoria internacional',
    ],
  },
];

export function getPlaybook(id) {
  return NICHE_PLAYBOOKS.find((p) => p.id === id) || null;
}

export function playbooksForBootstrap() {
  return NICHE_PLAYBOOKS.map((p) => ({
    ...p,
    moduleDetails: CRM_MODULES.filter((m) => p.modules.includes(m.id)),
  }));
}
