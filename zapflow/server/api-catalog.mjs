// Biblioteca universal de APIs públicas reais do Brasil & Mundo (sem custo de chave) + DataJud CNJ oficial + Webhook custom
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { EXTRA_API_CATALOG, EXTRA_API_META } from './api-catalog-extra.mjs';

const __catalogDir = path.dirname(fileURLToPath(import.meta.url));
const AUDIT_REPORT_FILE = path.resolve(process.env.ZAPFLOW_DATA_DIR || path.resolve(__catalogDir, '..', 'data'), 'api-audit-report.json');
let _catalogAuditMemo = { mtimeMs: 0, byId: new Map(), checkedAt: null, summary: null };

export function getPublicApiAuditSummary() {
  try {
    if (!fs.existsSync(AUDIT_REPORT_FILE)) return _catalogAuditMemo;
    const st = fs.statSync(AUDIT_REPORT_FILE);
    if (st.mtimeMs === _catalogAuditMemo.mtimeMs) return _catalogAuditMemo;
    const raw = JSON.parse(fs.readFileSync(AUDIT_REPORT_FILE, 'utf8'));
    const byId = new Map();
    for (const r of raw.results || []) byId.set(r.id, r);
    _catalogAuditMemo = {
      mtimeMs: st.mtimeMs,
      byId,
      checkedAt: raw.checkedAt || null,
      summary: raw.summary || null,
    };
  } catch {
    /* ignore */
  }
  return _catalogAuditMemo;
}

const DATAJUD_PUBLIC_HEADERS = {
  Authorization: 'APIKey cDZHYzlZa0JadVREZDJCendQbXY6SkJlTzNjLV9TRENyQk1RdnFKZGRQdw==',
  'Content-Type': 'application/json',
};

const DATAJUD_QUERY_TEMPLATE = '{"size":3,"query":{"match":{"numeroProcesso":"{{input}}"}}}';

export const PUBLIC_API_CATALOG = [
  // === JURÍDICO (CNJ DATAJUD OFICIAL COM CHAVE PÚBLICA) ===
  {
    id: 'cat_datajud_tjsp',
    name: 'CNJ DataJud · TJSP (Justiça Estadual SP)',
    category: 'Jurídico',
    method: 'POST',
    url: 'https://api-publica.datajud.cnj.jus.br/api_publica_tjsp/_search',
    headers: DATAJUD_PUBLIC_HEADERS,
    bodyTemplate: '{"size":2,"query":{"match_all":{}}}',
    sampleInput: '',
    stable: false,
    description: 'API oficial do CNJ — instável: costuma dar timeout ou HTTP 429 (limite de taxa). Não é bug do ZapFlow.',
  },
  {
    id: 'cat_datajud_trf1',
    name: 'CNJ DataJud · TRF1 (Justiça Federal)',
    category: 'Jurídico',
    method: 'POST',
    url: 'https://api-publica.datajud.cnj.jus.br/api_publica_trf1/_search',
    headers: DATAJUD_PUBLIC_HEADERS,
    bodyTemplate: DATAJUD_QUERY_TEMPLATE,
    sampleInput: '00008323520184013202',
    stable: false,
    description: 'Busca processo por número CNJ no TRF1. Servidor do CNJ rejeita rajadas (429) com frequência.',
  },
  {
    id: 'cat_datajud_tst',
    name: 'CNJ DataJud · TST (Justiça do Trabalho)',
    category: 'Jurídico',
    method: 'POST',
    url: 'https://api-publica.datajud.cnj.jus.br/api_publica_tst/_search',
    headers: DATAJUD_PUBLIC_HEADERS,
    bodyTemplate: '{"size":2,"query":{"match_all":{}}}',
    sampleInput: '',
    stable: false,
    description: 'Consulta trabalhista no TST via DataJud. Mesma instabilidade do cluster público do CNJ.',
  },
  {
    id: 'cat_datajud_stj',
    name: 'CNJ DataJud · STJ (Superior Tribunal)',
    category: 'Jurídico',
    method: 'POST',
    url: 'https://api-publica.datajud.cnj.jus.br/api_publica_stj/_search',
    headers: DATAJUD_PUBLIC_HEADERS,
    bodyTemplate: '{"size":2,"query":{"match_all":{}}}',
    sampleInput: '',
    stable: false,
    description: 'Consulta no STJ via DataJud. Pode falhar por limite de taxa do CNJ.',
  },

  // === EMPRESAS & FISCAL ===
  {
    id: 'cat_cnpj',
    name: 'BrasilAPI · Consulta CNPJ',
    category: 'Empresas & Fiscal',
    method: 'GET',
    url: 'https://brasilapi.com.br/api/cnpj/v1/{{input}}',
    sampleInput: '19131243000197',
    description: 'Razão social, situação cadastral, quadro de sócios (QSA), endereço e CNAE de qualquer empresa brasileira.',
  },
  {
    id: 'cat_receitaws',
    name: 'ReceitaWS · Consulta CNPJ (Backup)',
    category: 'Empresas & Fiscal',
    method: 'GET',
    url: 'https://receitaws.com.br/v1/cnpj/{{input}}',
    sampleInput: '27865757000102',
    description: 'Fonte alternativa gratuita para consulta de CNPJ, atividades secundárias e capital social.',
  },
  {
    id: 'cat_ncm',
    name: 'BrasilAPI · Tabela NCM (Fiscal / Impostos)',
    category: 'Empresas & Fiscal',
    method: 'GET',
    url: 'https://brasilapi.com.br/api/ncm/v1?search={{input}}',
    sampleInput: 'computador',
    description: 'Pesquisa códigos NCM oficiais do Mercosul por palavra-chave ou código para emissão de NF-e.',
  },
  {
    id: 'cat_cnae',
    name: 'IBGE · Consulta CNAE (Atividade Econômica)',
    category: 'Empresas & Fiscal',
    method: 'GET',
    url: 'https://servicodados.ibge.gov.br/api/v2/cnae/classes/{{input}}',
    sampleInput: '62015',
    description: 'Detalha descrições e enquadramentos oficiais de códigos CNAE direto do IBGE.',
  },
  {
    id: 'cat_cvm',
    name: 'BrasilAPI · Corretoras Registradas na CVM',
    category: 'Empresas & Fiscal',
    method: 'GET',
    url: 'https://brasilapi.com.br/api/cvm/corretoras/v1',
    sampleInput: '',
    description: 'Lista oficial de corretoras de valores cadastradas na Comissão de Valores Mobiliários.',
  },

  // === ENDEREÇOS & FRETE ===
  {
    id: 'cat_cep',
    name: 'BrasilAPI · Consulta CEP v2 (com Geo)',
    category: 'Endereços & Frete',
    method: 'GET',
    url: 'https://brasilapi.com.br/api/cep/v2/{{input}}',
    sampleInput: '01310100',
    description: 'Endereço completo + latitude/longitude para cálculo de entrega, visita técnica ou cobertura regional.',
  },
  {
    id: 'cat_viacep',
    name: 'ViaCEP · Consulta CEP Clássica',
    category: 'Endereços & Frete',
    method: 'GET',
    url: 'https://viacep.com.br/ws/{{input}}/json/',
    sampleInput: '01001000',
    description: 'Retorna logradouro, bairro, cidade, UF, código IBGE e SIAFI pelo CEP.',
  },
  {
    id: 'cat_ddd',
    name: 'BrasilAPI · Consulta DDD (Cidades por Área)',
    category: 'Endereços & Frete',
    method: 'GET',
    url: 'https://brasilapi.com.br/api/ddd/v1/{{input}}',
    sampleInput: '11',
    description: 'Identifica estado e todas as cidades cobertas por um DDD do WhatsApp do cliente.',
  },
  {
    id: 'cat_ibge_estados',
    name: 'IBGE · Estados do Brasil',
    category: 'Endereços & Frete',
    method: 'GET',
    url: 'https://servicodados.ibge.gov.br/api/v1/localidades/estados',
    sampleInput: '',
    description: 'Lista oficial das 27 unidades federativas com siglas, regiões e códigos IBGE.',
  },
  {
    id: 'cat_ibge_municipios',
    name: 'IBGE · Municípios por Estado (UF)',
    category: 'Endereços & Frete',
    method: 'GET',
    url: 'https://servicodados.ibge.gov.br/api/v1/localidades/estados/{{input}}/municipios',
    sampleInput: 'SP',
    description: 'Lista todos os municípios oficiais de qualquer estado brasileiro pela sigla (ex: SP, RJ, MG).',
  },
  {
    id: 'cat_geo',
    name: 'OpenStreetMap · Geocodificação de Endereço',
    category: 'Endereços & Frete',
    method: 'GET',
    url: 'https://nominatim.openstreetmap.org/search?format=json&limit=2&q={{input}}',
    sampleInput: 'Avenida Paulista, Sao Paulo',
    description: 'Converte qualquer endereço ou ponto de referência em coordenadas geográficas.',
  },

  // === FINANCEIRO & BANCO CENTRAL ===
  {
    id: 'cat_taxas',
    name: 'BrasilAPI · Taxas SELIC / CDI / IPCA',
    category: 'Financeiro',
    method: 'GET',
    url: 'https://brasilapi.com.br/api/taxas/v1',
    sampleInput: '',
    description: 'Índices oficiais do Banco Central atualizados para simulações financeiras e contratos.',
  },
  {
    id: 'cat_bcb_selic',
    name: 'Banco Central (BCB) · SELIC Diária (SGS 11)',
    category: 'Financeiro',
    method: 'GET',
    url: 'https://api.bcb.gov.br/dados/serie/bcdata.sgs.11/dados/ultimos/5?formato=json',
    sampleInput: '',
    description: 'Últimas taxas SELIC diárias direto do Sistema de Séries Temporais do Banco Central.',
  },
  {
    id: 'cat_bcb_ipca',
    name: 'Banco Central (BCB) · IPCA Mensal (SGS 433)',
    category: 'Financeiro',
    method: 'GET',
    url: 'https://api.bcb.gov.br/dados/serie/bcdata.sgs.433/dados/ultimos/6?formato=json',
    sampleInput: '',
    description: 'Inflação oficial (IPCA mensal) direto do Banco Central para reajuste de contratos e aluguéis.',
  },
  {
    id: 'cat_bcb_ptax',
    name: 'Banco Central (BCB) · Moedas PTAX Oficiais',
    category: 'Financeiro',
    method: 'GET',
    url: 'https://olinda.bcb.gov.br/olinda/servico/PTAX/versao/v1/odata/Moedas?$top=20&$format=json',
    sampleInput: '',
    description: 'Lista oficial de moedas suportadas pelo câmbio PTAX do Banco Central (API Olinda).',
  },
  {
    id: 'cat_cambio',
    name: 'AwesomeAPI · Cotação Dólar, Euro & BTC',
    category: 'Financeiro',
    method: 'GET',
    url: 'https://economia.awesomeapi.com.br/json/last/USD-BRL,EUR-BRL,BTC-BRL',
    sampleInput: '',
    description: 'Câmbio em tempo real para importação, turismo, consultoria e precificação em dólar.',
  },
  {
    id: 'cat_pix_participantes',
    name: 'BrasilAPI · Participantes Oficiais do Pix',
    category: 'Financeiro',
    method: 'GET',
    url: 'https://brasilapi.com.br/api/pix/v1/participants',
    sampleInput: '',
    description: 'Todos os bancos e fintechs autorizados pelo Banco Central no arranjo Pix com ISPB.',
  },
  {
    id: 'cat_bancos',
    name: 'BrasilAPI · Consulta Banco por Código COMPE',
    category: 'Financeiro',
    method: 'GET',
    url: 'https://brasilapi.com.br/api/banks/v1/{{input}}',
    sampleInput: '260',
    description: 'Identifica qualquer instituição bancária brasileira pelo código (ex: 260 Nubank, 341 Itaú, 001 BB).',
  },

  // === GOVERNO, LICITAÇÕES & LEGISLATIVO ===
  {
    id: 'cat_pncp',
    name: 'PNCP · Licitações e Compras Públicas',
    category: 'Governo & Licitações',
    method: 'GET',
    url: 'https://pncp.gov.br/api/consulta/v1/contratacoes/publicacao?dataInicial=20250102&dataFinal=20250102&codigoModalidadeContratacao=6&pagina=1&tamanhoPagina=10',
    sampleInput: '',
    stable: false,
    description: 'Consulta editais e pregões eletrônicos publicados no Portal Nacional de Contratações Públicas (servidor governamental pode oscilar).',
  },
  {
    id: 'cat_camara_deputados',
    name: 'Câmara dos Deputados · Deputados Ativos',
    category: 'Governo & Licitações',
    method: 'GET',
    url: 'https://dadosabertos.camara.leg.br/api/v2/deputados?itens=5&ordem=ASC&ordenarPor=nome',
    sampleInput: '',
    description: 'Dados abertos oficiais dos deputados federais em exercício, partidos, UFs e gabinetes.',
  },
  {
    id: 'cat_camara_pls',
    name: 'Câmara dos Deputados · Projetos de Lei (PL)',
    category: 'Governo & Licitações',
    method: 'GET',
    url: 'https://dadosabertos.camara.leg.br/api/v2/proposicoes?siglaTipo=PL&itens=5',
    sampleInput: '',
    description: 'Acompanha projetos de lei recentes em tramitação na Câmara dos Deputados.',
  },
  {
    id: 'cat_senado',
    name: 'Senado Federal · Senadores em Exercício',
    category: 'Governo & Licitações',
    method: 'GET',
    url: 'https://legis.senado.leg.br/dadosabertos/senador/lista/atual.json',
    sampleInput: '',
    description: 'Lista oficial em JSON dos senadores federais em exercício e suas bancadas.',
  },
  {
    id: 'cat_ibge_nomes',
    name: 'IBGE · Frequência de Nomes no Brasil',
    category: 'Governo & Licitações',
    method: 'GET',
    url: 'https://servicodados.ibge.gov.br/api/v2/censos/nomes/{{input}}',
    sampleInput: 'matheus',
    description: 'Estatísticas censitárias oficiais do IBGE sobre frequência de nomes por década no Brasil.',
  },

  // === VEÍCULOS & SEGUROS ===
  {
    id: 'cat_fipe',
    name: 'BrasilAPI · Tabela FIPE (Carros)',
    category: 'Veículos & Seguros',
    method: 'GET',
    url: 'https://brasilapi.com.br/api/fipe/marcas/v1/carros',
    sampleInput: '',
    description: 'Lista oficial de marcas e referências da Tabela FIPE para revendas, oficinas e seguradoras.',
  },
  {
    id: 'cat_fipe_motos',
    name: 'BrasilAPI · Tabela FIPE (Motos)',
    category: 'Veículos & Seguros',
    method: 'GET',
    url: 'https://brasilapi.com.br/api/fipe/marcas/v1/motos',
    sampleInput: '',
    description: 'Lista oficial de marcas de motocicletas na Tabela FIPE.',
  },
  {
    id: 'cat_fipe_caminhoes',
    name: 'BrasilAPI · Tabela FIPE (Caminhões)',
    category: 'Veículos & Seguros',
    method: 'GET',
    url: 'https://brasilapi.com.br/api/fipe/marcas/v1/caminhoes',
    sampleInput: '',
    description: 'Lista oficial de marcas de caminhões e utilitários pesados na Tabela FIPE.',
  },

  // === AGENDA, CLIMA & OPERAÇÃO ===
  {
    id: 'cat_feriados',
    name: 'BrasilAPI · Feriados Nacionais',
    category: 'Agenda & Operação',
    method: 'GET',
    url: 'https://brasilapi.com.br/api/feriados/v1/{{input}}',
    sampleInput: '2026',
    description: 'Evita agendar reuniões, entregas ou visitas técnicas em feriados nacionais.',
  },
  {
    id: 'cat_cptec',
    name: 'BrasilAPI · CPTEC/INPE Cidades (Meteorologia)',
    category: 'Agenda & Operação',
    method: 'GET',
    url: 'https://brasilapi.com.br/api/cptec/v1/cidade/{{input}}',
    sampleInput: 'Sao Paulo',
    description: 'Busca código oficial da cidade no CPTEC/INPE para previsão do tempo e ondas no Brasil.',
  },
  {
    id: 'cat_clima',
    name: 'Open-Meteo · Previsão do Tempo Ao Vivo',
    category: 'Agenda & Operação',
    method: 'GET',
    url: 'https://api.open-meteo.com/v1/forecast?latitude=-23.55&longitude=-46.63&current_weather=true',
    sampleInput: '',
    description: 'Temperatura e clima atual para logística, eventos externos, obras e agronegócio.',
  },

  // === PRODUTOS & VAREJO ===
  {
    id: 'cat_isbn',
    name: 'BrasilAPI · Consulta Livro por ISBN',
    category: 'Produtos & Varejo',
    method: 'GET',
    url: 'https://brasilapi.com.br/api/isbn/v1/{{input}}',
    sampleInput: '9788545702870',
    description: 'Retorna título, autor, editora, sinopse e páginas de livros brasileiros pelo código ISBN.',
  },
  {
    id: 'cat_ean',
    name: 'Open Food Facts · Código de Barras (EAN)',
    category: 'Produtos & Varejo',
    method: 'GET',
    url: 'https://world.openfoodfacts.org/api/v2/product/{{input}}.json',
    sampleInput: '7894900011517',
    description: 'Retorna nome, marca, tabela nutricional e ingredientes de qualquer produto pelo código de barras.',
  },

  // === TECH, WEB & AUTOMAÇÃO ===
  {
    id: 'cat_registrobr',
    name: 'RDAP Registro.br · Checar Domínio .com.br',
    category: 'Tech & Web',
    method: 'GET',
    url: 'https://rdap.registro.br/domain/{{input}}',
    sampleInput: 'google.com.br',
    description: 'Consulta oficial do Registro.br para verificar titularidade, status e disponibilidade de domínios .br.',
  },
  {
    id: 'cat_github',
    name: 'GitHub · Perfil Público de Desenvolvedor',
    category: 'Tech & Web',
    method: 'GET',
    url: 'https://api.github.com/users/{{input}}',
    sampleInput: 'matheusmongarde',
    description: 'Consulta bio, repositórios públicos e seguidores para recrutamento e prospecção tech.',
  },
  {
    id: 'cat_webhook',
    name: 'Webhook Universal (n8n / Make / ERP)',
    category: 'Automação',
    method: 'POST',
    url: 'https://httpbin.org/post',
    bodyTemplate: '{"evento":"zapflow_teste","payload":"{{input}}"}',
    sampleInput: 'teste',
    stable: true,
    description: 'Demo ao vivo via httpbin.org. Ao conectar de verdade, troque a URL pelo seu webhook n8n/Make/ERP.',
  },

  ...EXTRA_API_CATALOG,
];

/** Onde cada API encaixa no CRM (nicho + módulo + frase de uso). */
const API_CRM_META = {
  ...EXTRA_API_META,
  cat_datajud_tjsp: { niches: ['advogado'], modules: ['inbox', 'kanban', 'customers'], crmUse: 'Andamento do processo na ficha e na conversa (TJSP).' },
  cat_datajud_trf1: { niches: ['advogado'], modules: ['inbox', 'kanban', 'customers'], crmUse: 'Consulta processo federal na triagem jurídica.' },
  cat_datajud_tst: { niches: ['advogado'], modules: ['inbox', 'kanban', 'customers'], crmUse: 'Causas trabalhistas: última movimentação no dossiê.' },
  cat_datajud_stj: { niches: ['advogado'], modules: ['inbox', 'kanban', 'customers'], crmUse: 'Recursos no STJ ligados ao lead.' },
  cat_cnpj: { niches: ['advogado', 'agencia', 'loja', 'imobiliaria'], modules: ['customers', 'inbox', 'kanban'], crmUse: 'Enriquece ficha PJ: razão social, CNAE, situação.' },
  cat_receitaws: { niches: ['advogado', 'agencia', 'loja'], modules: ['customers', 'inbox'], crmUse: 'Backup de CNPJ quando BrasilAPI falha.' },
  cat_ncm: { niches: ['loja'], modules: ['catalog', 'cash'], crmUse: 'Código NCM no produto pra NF-e.' },
  cat_cnae: { niches: ['agencia', 'advogado', 'loja'], modules: ['customers'], crmUse: 'Classifica atividade econômica do cliente PJ.' },
  cat_cvm: { niches: ['agencia', 'infoprodutor'], modules: ['customers'], crmUse: 'Valida corretoras em leads financeiros.' },
  cat_cep: { niches: ['loja', 'imobiliaria', 'nutricionista', 'agencia', 'advogado', 'infoprodutor'], modules: ['customers', 'catalog', 'meetings'], crmUse: 'Endereço + geo: frete, visita, cobertura.' },
  cat_viacep: { niches: ['loja', 'imobiliaria'], modules: ['customers', 'catalog'], crmUse: 'CEP clássico no cadastro e frete.' },
  cat_ddd: { niches: ['loja', 'nutricionista', 'imobiliaria', 'infoprodutor', 'advogado'], modules: ['customers', 'tracking'], crmUse: 'Região do WhatsApp → cluster de campanha.' },
  cat_ibge_estados: { niches: ['imobiliaria', 'loja', 'agencia'], modules: ['customers', 'tracking'], crmUse: 'Filtro geográfico da carteira e campanhas.' },
  cat_ibge_municipios: { niches: ['imobiliaria', 'loja'], modules: ['customers', 'catalog'], crmUse: 'Municípios por UF na ficha e imóveis.' },
  cat_geo: { niches: ['imobiliaria', 'agencia', 'loja'], modules: ['customers', 'meetings', 'catalog'], crmUse: 'Lat/long pra rota de visita e mapa.' },
  cat_taxas: { niches: ['advogado', 'imobiliaria', 'infoprodutor', 'agencia'], modules: ['cash', 'kanban'], crmUse: 'SELIC/CDI/IPCA em proposta e contrato.' },
  cat_bcb_selic: { niches: ['imobiliaria', 'advogado', 'infoprodutor'], modules: ['cash', 'kanban'], crmUse: 'Contexto de financiamento / honorário.' },
  cat_bcb_ipca: { niches: ['advogado', 'agencia', 'imobiliaria'], modules: ['cash'], crmUse: 'Reajuste de contrato e aluguel.' },
  cat_bcb_ptax: { niches: ['loja', 'agencia'], modules: ['cash', 'catalog'], crmUse: 'Moedas oficiais pra precificação.' },
  cat_cambio: { niches: ['loja', 'infoprodutor', 'agencia', 'nutricionista'], modules: ['cash', 'catalog'], crmUse: 'Dólar/Euro/BTC ao vivo na oferta.' },
  cat_pix_participantes: { niches: ['loja', 'agencia', 'infoprodutor'], modules: ['cash', 'customers'], crmUse: 'Valida banco Pix do cliente/fornecedor.' },
  cat_bancos: { niches: ['loja', 'agencia', 'infoprodutor'], modules: ['cash', 'customers'], crmUse: 'Identifica banco pelo código COMPE.' },
  cat_pncp: { niches: ['agencia', 'advogado'], modules: ['kanban', 'customers'], crmUse: 'Licitações públicas como fonte de lead B2G.' },
  cat_camara_deputados: { niches: ['agencia', 'advogado'], modules: ['tracking', 'kanban'], crmUse: 'Contexto político / relações institucionais.' },
  cat_camara_pls: { niches: ['advogado', 'agencia'], modules: ['kanban'], crmUse: 'Acompanha PL relevante ao nicho do cliente.' },
  cat_senado: { niches: ['advogado', 'agencia'], modules: ['kanban'], crmUse: 'Mapa institucional (bancadas).' },
  cat_ibge_nomes: { niches: ['infoprodutor', 'agencia'], modules: ['customers', 'tracking'], crmUse: 'Curiosidade / personalização de copy.' },
  cat_fipe: { niches: ['loja'], modules: ['catalog', 'kanban', 'inbox'], crmUse: 'Tabela de carros no orçamento.' },
  cat_fipe_motos: { niches: ['loja'], modules: ['catalog', 'inbox'], crmUse: 'Tabela de motos no orçamento.' },
  cat_fipe_caminhoes: { niches: ['loja', 'agencia'], modules: ['catalog', 'inbox'], crmUse: 'Tabela pesados pra frota/oficina.' },
  cat_feriados: { niches: ['nutricionista', 'imobiliaria', 'agencia', 'loja', 'advogado', 'infoprodutor'], modules: ['meetings', 'workflow'], crmUse: 'Evita agenda e campanha em feriado.' },
  cat_cptec: { niches: ['imobiliaria', 'loja', 'nutricionista'], modules: ['meetings', 'catalog'], crmUse: 'Código cidade CPTEC pra clima operacional.' },
  cat_clima: { niches: ['imobiliaria', 'loja', 'nutricionista'], modules: ['meetings', 'kanban'], crmUse: 'Clima no dia da visita / entrega externa.' },
  cat_isbn: { niches: ['loja', 'infoprodutor'], modules: ['catalog'], crmUse: 'Cadastro de livro/curso impresso por ISBN.' },
  cat_ean: { niches: ['loja', 'nutricionista'], modules: ['catalog', 'inbox'], crmUse: 'Código de barras → produto na conversa.' },
  cat_registrobr: { niches: ['agencia'], modules: ['customers', 'kanban', 'inbox'], crmUse: 'Checa domínio .br do lead na auditoria.' },
  cat_github: { niches: ['agencia', 'infoprodutor'], modules: ['customers', 'inbox'], crmUse: 'Perfil tech do lead / hiring.' },
  cat_webhook: { niches: ['agencia', 'loja', 'infoprodutor'], modules: ['workflow', 'cash', 'customers'], crmUse: 'Dispara n8n/Make/ERP no fechamento.' },
};

const MODULE_LABEL = {
  tracking: 'Rastreamento',
  customers: 'Clientes',
  kanban: 'Funil',
  inbox: 'Conversas',
  catalog: 'Catálogo',
  meetings: 'Agenda',
  cash: 'Financeiro',
  workflow: 'Fluxograma',
  agents: 'Agentes',
};

const NICHE_LABEL = {
  advogado: 'Advocacia',
  nutricionista: 'Clínica/Nutri',
  agencia: 'Agência',
  loja: 'Loja/Varejo',
  imobiliaria: 'Imobiliária',
  infoprodutor: 'Infoprodutor',
};

export function enrichApiCatalog(catalog = PUBLIC_API_CATALOG) {
  const audit = getPublicApiAuditSummary();
  return catalog.map((item) => {
    const meta = API_CRM_META[item.id] || {
      niches: ['agencia'],
      modules: ['agents'],
      crmUse: item.description,
    };
    const rep = audit.byId.get(item.id);
    const healthStatus = rep
      ? rep.ok
        ? 'verified'
        : rep.classification || 'unavailable'
      : item.stable === false
        ? 'degraded'
        : 'unverified';
    return {
      ...item,
      niches: meta.niches,
      modules: meta.modules,
      crmUse: meta.crmUse,
      nicheLabels: meta.niches.map((n) => NICHE_LABEL[n] || n),
      moduleLabels: meta.modules.map((m) => MODULE_LABEL[m] || m),
      healthStatus,
      lastCheckedAt: audit.checkedAt,
      lastCheckedMs: rep?.ms ?? null,
      validationNote: rep && !rep.ok ? rep.reason : '',
    };
  });
}
