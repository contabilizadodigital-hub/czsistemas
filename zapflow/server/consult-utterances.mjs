/**
 * Mapa de intenções → frases reais (PT torto, gíria, EN).
 * Alimenta o matcher da Consulta e o gerador de corpus (~100k).
 */
import { PUBLIC_API_CATALOG } from './api-catalog.mjs';

export function fold(s) {
  return String(s || '')
    .toLowerCase()
    .normalize('NFD')
    .replace(/\p{M}/gu, '');
}

/** Prefixos que as pessoas digitam antes do assunto */
export const ASK_PREFIXES = [
  '',
  'me fala',
  'me fala ai',
  'me fala aí',
  'fala ai',
  'fala aí',
  'quero saber',
  'preciso saber',
  'preciso do',
  'preciso da',
  'preciso de',
  'busca',
  'busca ai',
  'busca aí',
  'pesquisa',
  'pesquisa ai',
  'consulta',
  'consulta ai',
  'consulta aí',
  'olha',
  'olha so',
  'olha só',
  'vê',
  've ai',
  've aí',
  'verifica',
  'checa',
  'checa ai',
  'puxa',
  'puxa ai',
  'manda',
  'manda ai',
  'me da',
  'me dá',
  'me passa',
  'me mostra',
  'mostra',
  'acha',
  'acha ai',
  'descobre',
  'qual',
  'qual e',
  'qual é',
  'quanto ta',
  'quanto tá',
  'quanto esta',
  'quanto está',
  'como ta',
  'como tá',
  'como esta',
  'como está',
  'e ai',
  'e aí',
  'cara',
  'mano',
  'vei',
  'véi',
  'por favor',
  'pfv',
  'pf',
  'pls',
  'please',
  'can you',
  'could you',
  'what is',
  'whats',
  'what\'s',
  'who is',
  'whos',
  'who\'s',
  'check',
  'lookup',
  'find',
  'get me',
  'tell me',
  'show me',
];

/** Ruído / typos comuns append/prepend */
export const NOISE = [
  '',
  '?',
  '??',
  '???',
  ' pfv',
  ' por favor',
  ' urgente',
  ' agora',
  ' rapido',
  ' rápido',
  ' asap',
  ' plz',
  ' pls',
  ' kkk',
  ' rs',
  ' !!',
  '!!!',
];

/**
 * Cada intent: id da rota, catalogId opcional, seeds (frases base),
 * slots opcionais, extras de typo.
 */
export const INTENT_SEEDS = [
  {
    id: 'who_is',
    catalogId: null,
    seeds: [
      'quem e {name}',
      'quem é {name}',
      'o que e {name}',
      'o que é {name}',
      'como e {name}',
      'como é {name}',
      'me fala da {name}',
      'me fala do {name}',
      'me fala sobre {name}',
      'pesquisa {name}',
      'busca {name}',
      'o q e {name}',
      'oq e {name}',
      'oq é {name}',
      'q isso {name}',
      'que empresa e {name}',
      'que empresa é {name}',
      'conhece {name}',
      'ja ouviu falar de {name}',
      'já ouviu falar de {name}',
      'who is {name}',
      'what is {name}',
      'whats {name}',
      'tell me about {name}',
      'info sobre {name}',
      'informacao de {name}',
      'informação de {name}',
      'dados da {name}',
      'dados do {name}',
      'ficha da {name}',
      'ficha do {name}',
      'dossie {name}',
      'dossiê {name}',
    ],
    slots: {
      name: [
        'korely',
        'a korely',
        'Korely',
        'open knowledge',
        'nubank',
        'magazine luiza',
        'magalu',
        'stone',
        'ifood',
        'mercado livre',
        'itau',
        'bradesco',
        'petrobras',
        'vale',
        'americanas',
        'casas bahia',
        'totvs',
        'rd station',
        'hotmart',
        'kiwify',
      ],
    },
  },
  {
    id: 'cnpj',
    catalogId: 'cat_cnpj',
    seeds: [
      'cnpj {cnpj}',
      'consulta cnpj {cnpj}',
      'empresa {cnpj}',
      'razao social {cnpj}',
      'razão social {cnpj}',
      'cpnj {cnpj}',
      'cnpg {cnpj}',
      'cnjp {cnpj}',
      'esse cnpj {cnpj}',
      'puxa o cnpj {cnpj}',
      'abre a empresa {cnpj}',
      'dossie cnpj {cnpj}',
      'dossiê cnpj {cnpj}',
      'company {cnpj}',
      'lookup cnpj {cnpj}',
      '{cnpj}',
    ],
    slots: {
      cnpj: [
        '19131243000197',
        '19.131.243/0001-97',
        '27865757000102',
        '27.865.757/0001-02',
        '00000000000191',
      ],
    },
  },
  {
    id: 'cep',
    catalogId: 'cat_cep',
    seeds: [
      'cep {cep}',
      'endereco do cep {cep}',
      'endereço do cep {cep}',
      'onde fica o cep {cep}',
      'ceep {cep}',
      'zip {cep}',
      'zipcode {cep}',
      '{cep}',
      '01310-100',
      'rua do cep {cep}',
    ],
    slots: { cep: ['01310100', '01310-100', '30130010', '22041080', '80010000'] },
  },
  {
    id: 'processo',
    catalogId: null,
    seeds: [
      'processo {proc}',
      'proseso {proc}',
      'proceco {proc}',
      'numero do processo {proc}',
      'número do processo {proc}',
      'cnj {proc}',
      'andamento do processo {proc}',
      'consulta processo {proc}',
      'case {proc}',
      'lawsuit {proc}',
    ],
    slots: { proc: ['00008323520184013202', '0000832-35.2018.4.01.3202'] },
  },
  {
    id: 'dominio',
    catalogId: 'cat_registrobr',
    seeds: [
      'dominio {domain}',
      'domínio {domain}',
      'dominuo {domain}',
      'whois {domain}',
      'site {domain}',
      'dono do site {domain}',
      'registro br {domain}',
      'rdap {domain}',
      'domain {domain}',
      '{domain}',
    ],
    slots: {
      domain: [
        'google.com.br',
        'nubank.com.br',
        'mamaevireidev.com.br',
        'deidegraca.com.br',
        'example.com',
      ],
    },
  },
  {
    id: 'dolar',
    catalogId: 'cat_cambio',
    seeds: [
      'dolar',
      'dólar',
      'dolar hoje',
      'dólar hoje',
      'quanto ta o dolar',
      'quanto tá o dólar',
      'cotacao do dolar',
      'cotação do dólar',
      'usd',
      'usd brl',
      'dollar',
      'dollar today',
      'exchange rate usd',
    ],
  },
  {
    id: 'euro',
    catalogId: 'cat_cambio_eur',
    seeds: ['euro', 'euro hoje', 'quanto ta o euro', 'eur', 'eur brl', 'cotacao euro'],
  },
  {
    id: 'selic',
    catalogId: 'cat_bcb_selic',
    seeds: ['selic', 'taxa selic', 'selicc', 'juros selic', 'selic hoje', 'focus selic'],
  },
  {
    id: 'ipca',
    catalogId: 'cat_bcb_ipca',
    seeds: ['ipca', 'ipcaa', 'inflacao', 'inflação', 'indice ipca', 'índice ipca'],
  },
  {
    id: 'bitcoin',
    catalogId: 'cat_coingecko',
    seeds: [
      'bitcoin',
      'btc',
      'quanto ta o bitcoin',
      'preco btc',
      'preço btc',
      'crypto btc',
      'binance btc',
    ],
  },
  {
    id: 'acoes',
    catalogId: 'cat_awesome_acoes',
    seeds: [
      'acao {ticker}',
      'ação {ticker}',
      'ticker {ticker}',
      'cotacao {ticker}',
      'cotação {ticker}',
      '{ticker}',
      'preco da {ticker}',
      'stock {ticker}',
    ],
    slots: { ticker: ['PETR4', 'VALE3', 'ITUB4', 'BBDC4', 'ABEV3', 'MGLU3'] },
  },
  {
    id: 'ddd',
    catalogId: 'cat_ddd',
    seeds: ['ddd {ddd}', 'cidades do ddd {ddd}', 'estado do ddd {ddd}', 'area code {ddd}'],
    slots: { ddd: ['11', '21', '31', '41', '51', '61', '71', '85'] },
  },
  {
    id: 'fipe',
    catalogId: 'cat_fipe',
    seeds: ['fipe', 'tabela fipe', 'fipe carros', 'valor fipe', 'car price fipe'],
  },
  {
    id: 'feriados',
    catalogId: 'cat_feriados',
    seeds: [
      'feriados',
      'feriadso',
      'feriados {year}',
      'feriado nacional',
      'holidays {year}',
      'prox feriado',
      'próximo feriado',
    ],
    slots: { year: ['2025', '2026', '2027'] },
  },
  {
    id: 'clima',
    catalogId: 'cat_clima',
    seeds: [
      'clima',
      'temperatura',
      'previsao do tempo',
      'previsão do tempo',
      'tempo hoje',
      'weather',
      'forecast',
    ],
  },
  {
    id: 'banco',
    catalogId: 'cat_bancos',
    seeds: ['banco {code}', 'codigo do banco {code}', 'compe {code}', 'bank code {code}'],
    slots: { code: ['1', '33', '104', '237', '260', '341'] },
  },
  {
    id: 'pix',
    catalogId: 'cat_pix_participantes',
    seeds: ['pix', 'participantes pix', 'bancos pix', 'lista pix'],
  },
  {
    id: 'ncm',
    catalogId: 'cat_ncm',
    seeds: ['ncm {q}', 'codigo ncm {q}', 'ncm de {q}', 'tariff {q}'],
    slots: { q: ['computador', 'cafe', 'açúcar', 'celular', 'roupa'] },
  },
  {
    id: 'cnae',
    catalogId: 'cat_cnae',
    seeds: ['cnae {code}', 'atividade cnae {code}', 'codigo cnae {code}'],
    slots: { code: ['62015', '47113', '56112', '85996'] },
  },
  {
    id: 'github',
    catalogId: 'cat_github',
    seeds: ['github {user}', 'perfil github {user}', 'gh {user}', '@{user} github'],
    slots: { user: ['torvalds', 'matheusmongarde', 'vercel', 'openai'] },
  },
  {
    id: 'wikipedia',
    catalogId: 'cat_wikipedia',
    seeds: ['wikipedia {topic}', 'wiki {topic}', 'resumo de {topic}', 'resumo sobre {topic}'],
    slots: { topic: ['São Paulo', 'Brasil', 'WhatsApp', 'OpenAI'] },
  },
  {
    id: 'ip_geo',
    catalogId: 'cat_ip_geo',
    seeds: ['ip {ip}', 'onde fica o ip {ip}', 'geoip {ip}', 'geolocalizacao {ip}', 'lookup ip {ip}'],
    slots: { ip: ['8.8.8.8', '1.1.1.1', '208.67.222.222'] },
  },
  {
    id: 'bin',
    catalogId: 'cat_binlist',
    seeds: ['bin {bin}', 'bandeira cartao {bin}', 'card bin {bin}', 'binlist {bin}'],
    slots: { bin: ['45717360', '411111', '550209'] },
  },
  {
    id: 'fuso',
    catalogId: 'cat_worldtime',
    seeds: [
      'fuso {tz}',
      'horario em {tz}',
      'horário em {tz}',
      'timezone {tz}',
      'what time in {tz}',
    ],
    slots: { tz: ['America/Sao_Paulo', 'America/New_York', 'Europe/Lisbon', 'UTC'] },
  },
  {
    id: 'pais',
    catalogId: 'cat_restcountries',
    seeds: ['pais {country}', 'país {country}', 'country {country}', 'ddi {country}'],
    slots: { country: ['brazil', 'portugal', 'argentina', 'japan', 'usa'] },
  },
  {
    id: 'isbn',
    catalogId: 'cat_isbn',
    seeds: ['isbn {isbn}', 'livro isbn {isbn}', 'book {isbn}'],
    slots: { isbn: ['9788535902778', '9780141036144'] },
  },
  {
    id: 'ean',
    catalogId: 'cat_ean',
    seeds: ['ean {ean}', 'codigo de barras {ean}', 'barras {ean}', 'barcode {ean}'],
    slots: { ean: ['7891000100103', '3017620422003'] },
  },
  {
    id: 'encurtar',
    catalogId: 'cat_isgd',
    seeds: ['encurtar {url}', 'link curto {url}', 'shorten {url}', 'is.gd {url}'],
    slots: { url: ['https://example.com', 'https://google.com'] },
  },
  {
    id: 'email_descartavel',
    catalogId: 'cat_disposable_email',
    seeds: [
      'email descartavel {email}',
      'e-mail temporario {email}',
      'disposable email {email}',
      'esse email e fake {email}',
    ],
    slots: { email: ['teste@mailinator.com', 'a@tempmail.com', 'user@gmail.com'] },
  },
  {
    id: 'deputados',
    catalogId: 'cat_camara_deputados',
    seeds: ['deputados', 'lista deputados', 'camara deputados', 'congressmen brazil'],
  },
  {
    id: 'senado',
    catalogId: 'cat_senado',
    seeds: ['senado', 'senadores', 'senado federal'],
  },
  {
    id: 'pncp',
    catalogId: 'cat_pncp',
    seeds: ['pncp', 'licitacao', 'licitação', 'pregao', 'pregão', 'compras publicas'],
  },
  {
    id: 'municipios',
    catalogId: 'cat_ibge_municipios',
    seeds: ['municipios {uf}', 'municípios {uf}', 'cidades de {uf}', 'cities {uf}'],
    slots: { uf: ['SP', 'RJ', 'MG', 'BA', 'PR'] },
  },
  {
    id: 'estados',
    catalogId: 'cat_ibge_estados',
    seeds: ['estados', 'ufs', 'lista de estados', 'unidades federativas'],
  },
  {
    id: 'geo',
    catalogId: 'cat_geo',
    seeds: [
      'onde fica {place}',
      'endereco {place}',
      'endereço {place}',
      'localiza {place}',
      'geocode {place}',
    ],
    slots: { place: ['Avenida Paulista', 'Praça da Sé', 'Cristo Redentor'] },
  },
  {
    id: 'ml',
    catalogId: 'cat_ml_search',
    seeds: [
      'buscar produto {q}',
      'preco de mercado {q}',
      'mercado livre {q}',
      'product search {q}',
    ],
    slots: { q: ['phone', 'notebook', 'cafe', 'fone bluetooth'] },
  },
  {
    id: 'libras',
    catalogId: 'cat_awesome_gbp',
    seeds: ['libra', 'gbp', 'cotacao libra', 'pound sterling'],
  },
  {
    id: 'ssl',
    catalogId: 'cat_crtsh',
    seeds: ['ssl {domain}', 'certificado {domain}', 'crt.sh {domain}'],
    slots: { domain: ['google.com', 'github.com'] },
  },
  {
    id: 'dns',
    catalogId: 'cat_dns_google',
    seeds: ['dns {domain}', 'resolve {domain}', 'ip do site {domain}'],
    slots: { domain: ['google.com', 'cloudflare.com'] },
  },
];

/** Typos letter-level mutations for corpus expansion */
const TYPO_SWAPS = [
  [/ç/g, 'c'],
  [/ã/g, 'a'],
  [/õ/g, 'o'],
  [/é/g, 'e'],
  [/á/g, 'a'],
  [/í/g, 'i'],
  [/ó/g, 'o'],
  [/ú/g, 'u'],
  [/ção/g, 'cao'],
  [/ss/g, 's'],
  [/rr/g, 'r'],
];

export function expandSeed(template, slots = {}) {
  const keys = Object.keys(slots);
  if (!keys.length) return [template];
  const out = [];
  const walk = (i, cur) => {
    if (i >= keys.length) {
      out.push(cur);
      return;
    }
    const k = keys[i];
    const vals = slots[k] || [''];
    for (const v of vals) walk(i + 1, cur.replaceAll(`{${k}}`, v));
  };
  walk(0, template);
  return out;
}

export function mutateTypos(text) {
  const variants = new Set([text, fold(text)]);
  let t = text;
  for (const [re, to] of TYPO_SWAPS) {
    t = t.replace(re, to);
    variants.add(t);
  }
  // drop random vowel-ish for “tudo errado”
  const letters = text.replace(/\s+/g, ' ');
  if (letters.length > 6) {
    variants.add(letters.replace(/[aeiouáéíóú]/i, '', 1));
    variants.add(letters.replace(/(\w)\1/g, '$1'));
  }
  return [...variants];
}

export function buildUtteranceIndex() {
  /** @type {Map<string, {id:string, catalogId:string|null}>} */
  const exact = new Map();
  for (const intent of INTENT_SEEDS) {
    for (const seed of intent.seeds) {
      for (const filled of expandSeed(seed, intent.slots || {})) {
        for (const mut of mutateTypos(filled)) {
          const key = fold(mut).replace(/\s+/g, ' ').trim();
          if (key.length < 2) continue;
          if (!exact.has(key)) exact.set(key, { id: intent.id, catalogId: intent.catalogId || null });
        }
      }
    }
  }
  // aliases from catalog names/categories (folded keywords → auto catalog)
  for (const item of PUBLIC_API_CATALOG) {
    const bits = fold(`${item.name} ${item.category}`)
      .split(/[^a-z0-9]+/)
      .filter((t) => t.length > 3);
    for (const b of bits.slice(0, 4)) {
      const key = fold(b);
      if (!exact.has(key)) exact.set(key, { id: `auto_${item.id}`, catalogId: item.id });
    }
  }
  return exact;
}

let _index = null;
export function getUtteranceIndex() {
  if (!_index) _index = buildUtteranceIndex();
  return _index;
}

export function matchUtterance(question) {
  const key = fold(question).replace(/\s+/g, ' ').trim();
  if (!key) return null;
  const index = getUtteranceIndex();
  if (index.has(key)) return index.get(key);

  // prefix strip then match
  for (const pref of ASK_PREFIXES) {
    const p = fold(pref).trim();
    if (!p) continue;
    if (key.startsWith(p + ' ')) {
      const rest = key.slice(p.length).trim();
      if (index.has(rest)) return index.get(rest);
    }
  }

  // who_is fuzzy: "quem e X" / "o que e X" / "como e X"
  const who = key.match(
    /^(?:(?:me\s+fala|fala|pesquisa|busca|info|dados|ficha|dossie|dossiê)\s+(?:d[aeo]|sobre)\s+)?(?:quem|o\s*q(?:ue)?|como|what|who|whats|whos)\s+(?:e|é|is|are)?\s*(?:a|o|um|uma)?\s+(.+)$/
  );
  if (who?.[1] && who[1].length >= 2) {
    return { id: 'who_is', catalogId: null, subject: who[1].trim() };
  }
  const about = key.match(
    /^(?:me\s+fala|fala|pesquisa|busca|info(?:rmacao|rmação)?|dados|ficha|dossie)\s+(?:d[aeo]|sobre)\s+(.+)$/
  );
  if (about?.[1] && about[1].length >= 2) {
    return { id: 'who_is', catalogId: null, subject: about[1].trim() };
  }

  // contains match for short seeds
  for (const intent of INTENT_SEEDS) {
    if (intent.id === 'who_is') continue;
    for (const seed of intent.seeds) {
      if (seed.includes('{')) continue;
      const s = fold(seed);
      if (s.length >= 4 && key.includes(s)) {
        return { id: intent.id, catalogId: intent.catalogId || null };
      }
    }
  }
  return null;
}

/**
 * Gera corpus massivo (combinatorial). target ≈ 100000 linhas.
 * Round-robin por intent pra não estourar só em who_is.
 */
export function generateCorpus(target = 100000) {
  const rows = [];
  const seen = new Set();
  const push = (text, intentId, catalogId) => {
    const t = String(text).replace(/\s+/g, ' ').trim();
    if (t.length < 2) return false;
    const k = fold(t);
    if (seen.has(k)) return false;
    seen.add(k);
    const enish =
      /\b(who|what|check|lookup|find|please|dollar|stock|country|timezone|weather|holidays)\b/i.test(t) &&
      !/[áàâãéêíóôõúç]/i.test(t);
    rows.push({
      text: t,
      intent: intentId,
      catalogId: catalogId || null,
      lang: enish ? 'en' : 'pt',
    });
    return true;
  };

  const perIntent = Math.max(800, Math.floor(target / Math.max(1, INTENT_SEEDS.length)));
  const queues = INTENT_SEEDS.map((intent) => {
    const bag = [];
    for (const seed of intent.seeds) {
      for (const filled of expandSeed(seed, intent.slots || {})) {
        for (const mut of mutateTypos(filled)) {
          for (const pref of ASK_PREFIXES) {
            for (const noise of NOISE) {
              bag.push({
                text: `${pref} ${mut}${noise}`.replace(/\s+/g, ' ').trim(),
                intent: intent.id,
                catalogId: intent.catalogId,
              });
            }
          }
        }
      }
    }
    // shuffle leve
    for (let i = bag.length - 1; i > 0; i -= 1) {
      const j = Math.floor((i * 17 + 3) % (i + 1));
      [bag[i], bag[j]] = [bag[j], bag[i]];
    }
    return bag;
  });

  const counts = INTENT_SEEDS.map(() => 0);
  let guard = 0;
  while (rows.length < target && guard < target * 4) {
    guard += 1;
    let progressed = false;
    for (let i = 0; i < queues.length; i += 1) {
      if (rows.length >= target) break;
      if (counts[i] >= perIntent && rows.length > target * 0.85) continue;
      const next = queues[i].pop();
      if (!next) continue;
      if (push(next.text, next.intent, next.catalogId)) {
        counts[i] += 1;
        progressed = true;
      }
    }
    if (!progressed) break;
  }

  // Expansão agressiva até o target (catálogo × gíria × EN × typos)
  const mess = (s, n) => {
    let t = String(s);
    if (n % 5 === 1) t = t.replace(/a/gi, 'aa');
    if (n % 5 === 2) t = t.replace(/e/gi, 'ee');
    if (n % 5 === 3) t = t.split('').reverse().join('').split('').reverse().join(''); // noop keep
    if (n % 7 === 0) t = t.replace(/\s+/g, '  ');
    if (n % 11 === 0) t = t.toUpperCase();
    if (n % 13 === 0) t = fold(t).replace(/[aeiou]/g, '');
    if (n % 17 === 0) t = `hm ${t}`;
    if (n % 19 === 0) t = `${t} uai`;
    if (n % 23 === 0) t = `tipo ${t}`;
    if (n % 29 === 0) t = `so pra confirmar ${t}`;
    if (n % 31 === 0) t = `rapido ${t}`;
    return t.replace(/\s+/g, ' ').trim();
  };

  const wrappers = [
    (x) => x,
    (x) => `me explica ${x}`,
    (x) => `nao acho ${x}`,
    (x) => `não acho ${x}`,
    (x) => `to precisando de ${x}`,
    (x) => `tô precisando de ${x}`,
    (x) => `cliente perguntou ${x}`,
    (x) => `no atendimento ${x}`,
    (x) => `urgente ${x}`,
    (x) => `vc sabe ${x}`,
    (x) => `você sabe ${x}`,
    (x) => `tem como ver ${x}`,
    (x) => `da pra ver ${x}`,
    (x) => `dá pra ver ${x}`,
    (x) => `help with ${x}`,
    (x) => `need ${x}`,
    (x) => `quick ${x}`,
    (x) => `bro ${x}`,
    (x) => `mano ${x}`,
    (x) => `vei ${x}`,
  ];

  let i = 0;
  while (rows.length < target && i < target * 8) {
    const item = PUBLIC_API_CATALOG[i % PUBLIC_API_CATALOG.length];
    const nameBit = item.name.split('·')[0].trim();
    const sample = item.sampleInput || String(1000 + (i % 9000));
    const pref = ASK_PREFIXES[i % ASK_PREFIXES.length];
    const noise = NOISE[i % NOISE.length];
    const wrap = wrappers[i % wrappers.length];
    const base = wrap(`${pref} ${nameBit} ${sample}`.replace(/\s+/g, ' ').trim());
    push(`${mess(base, i)}${noise}`.trim(), `auto_${item.id}`, item.id);
    push(
      mess(`${fold(item.category)} ${fold(nameBit)} ${sample} #${i}`, i + 3),
      `auto_${item.id}`,
      item.id
    );
    push(
      mess(`consulta ${item.id.replace(/^cat_/, '')} ${sample}${noise}`, i + 7),
      `auto_${item.id}`,
      item.id
    );
    // intent seeds recycled with index salt
    const intent = INTENT_SEEDS[i % INTENT_SEEDS.length];
    const seed = intent.seeds[i % intent.seeds.length];
    const filled = expandSeed(seed, intent.slots || {})[i % Math.max(1, expandSeed(seed, intent.slots || {}).length)];
    if (filled) {
      push(mess(wrap(`${pref} ${filled}`), i + 11) + noise, intent.id, intent.catalogId);
    }
    i += 1;
  }
  return rows.slice(0, target);
}
