/**
 * 6 Temas Visuais de Layout A4 (estilo PowerPoint / Pitch Deck)
 * Aplicados ao vivo no Editor A4 e no PDF impresso (@page A4).
 */
export type A4ThemeId = 'executivo' | 'suico' | 'pitch' | 'juridico' | 'tech' | 'luxo';

export type A4LayoutTheme = {
  id: A4ThemeId;
  name: string;
  tagline: string;
  /** Cores para a miniatura estilo PowerPoint */
  swatchBg: string;
  swatchHeader: string;
  swatchAccent: string;
  swatchText: string;
  /** CSS injetado na folha A4 (tela e PDF) */
  fontFamily: string;
  pageBg: string;
  textColor: string;
  accentColor: string;
  headerBg: string;
  headerColor: string;
  headerBorder: string;
  sideBarColor?: string;
  cardBg: string;
  cardBorder: string;
};

export const A4_LAYOUT_THEMES: A4LayoutTheme[] = [
  {
    id: 'executivo',
    name: 'Executivo',
    tagline: 'Faixa carvão + acento teal',
    swatchBg: '#ffffff',
    swatchHeader: '#0f172a',
    swatchAccent: '#0d9488',
    swatchText: '#0f172a',
    fontFamily: "'Plus Jakarta Sans', system-ui, -apple-system, sans-serif",
    pageBg: '#ffffff',
    textColor: '#1e293b',
    accentColor: '#0d9488',
    headerBg: '#0f172a',
    headerColor: '#f8fafc',
    headerBorder: '#0d9488',
    cardBg: '#f8fafc',
    cardBorder: '#e2e8f0',
  },
  {
    id: 'suico',
    name: 'Suíço Minimal',
    tagline: 'Grid limpo 1px + tipografia forte',
    swatchBg: '#ffffff',
    swatchHeader: '#f8fafc',
    swatchAccent: '#111827',
    swatchText: '#111827',
    fontFamily: "'Plus Jakarta Sans', system-ui, -apple-system, sans-serif",
    pageBg: '#ffffff',
    textColor: '#111827',
    accentColor: '#111827',
    headerBg: '#ffffff',
    headerColor: '#111827',
    headerBorder: '#111827',
    cardBg: '#f9fafb',
    cardBorder: '#e5e7eb',
  },
  {
    id: 'pitch',
    name: 'Pitch Lateral',
    tagline: 'Faixa lateral estilo deck',
    swatchBg: '#ffffff',
    swatchHeader: '#1e293b',
    swatchAccent: '#2563eb',
    swatchText: '#0f172a',
    fontFamily: "'Plus Jakarta Sans', system-ui, -apple-system, sans-serif",
    pageBg: '#ffffff',
    textColor: '#1e293b',
    accentColor: '#2563eb',
    headerBg: '#f1f5f9',
    headerColor: '#0f172a',
    headerBorder: '#2563eb',
    sideBarColor: '#0f172a',
    cardBg: '#f8fafc',
    cardBorder: '#cbd5e1',
  },
  {
    id: 'juridico',
    name: 'Jurídico Clássico',
    tagline: 'Papel marfim + serifada formal',
    swatchBg: '#fcfbf8',
    swatchHeader: '#f4f1ea',
    swatchAccent: '#334155',
    swatchText: '#1c1917',
    fontFamily: "Georgia, 'Times New Roman', serif",
    pageBg: '#fcfbf8',
    textColor: '#1c1917',
    accentColor: '#334155',
    headerBg: '#f4f1ea',
    headerColor: '#1c1917',
    headerBorder: '#1c1917',
    cardBg: '#f7f5ef',
    cardBorder: '#d6d3cd',
  },
  {
    id: 'tech',
    name: 'Moderno SaaS',
    tagline: 'Cabeçalho azul + blocos limpos',
    swatchBg: '#ffffff',
    swatchHeader: '#1d4ed8',
    swatchAccent: '#0ea5e9',
    swatchText: '#0f172a',
    fontFamily: "'Plus Jakarta Sans', system-ui, -apple-system, sans-serif",
    pageBg: '#ffffff',
    textColor: '#0f172a',
    accentColor: '#1d4ed8',
    headerBg: '#1d4ed8',
    headerColor: '#ffffff',
    headerBorder: '#0ea5e9',
    cardBg: '#eff6ff',
    cardBorder: '#bfdbfe',
  },
  {
    id: 'luxo',
    name: 'Noir & Ouro',
    tagline: 'Preto fosco + filete dourado',
    swatchBg: '#fffdfa',
    swatchHeader: '#111215',
    swatchAccent: '#b45309',
    swatchText: '#18181b',
    fontFamily: "Georgia, 'Times New Roman', serif",
    pageBg: '#fffdfa',
    textColor: '#18181b',
    accentColor: '#b45309',
    headerBg: '#111215',
    headerColor: '#fafaf9',
    headerBorder: '#b45309',
    cardBg: '#faf7f0',
    cardBorder: '#e7dec8',
  },
];

export function getA4Theme(id?: string | null): A4LayoutTheme {
  return A4_LAYOUT_THEMES.find((t) => t.id === id) || A4_LAYOUT_THEMES[0];
}

export function buildA4ThemeCss(theme: A4LayoutTheme): string {
  return `
    .guia-themed-sheet {
      font-family: ${theme.fontFamily};
      background: ${theme.pageBg};
      color: ${theme.textColor};
    }
    .guia-themed-sheet .a4-banner {
      background: ${theme.headerBg};
      color: ${theme.headerColor};
      border-bottom: 3px solid ${theme.headerBorder};
      padding: 18px 22px;
      border-radius: 10px;
      margin-bottom: 18px;
    }
    .guia-themed-sheet .a4-banner-sub {
      opacity: 0.78;
      font-size: 8.5pt;
      letter-spacing: 0.08em;
      text-transform: uppercase;
    }
    .guia-themed-sheet .a4-banner-title {
      font-size: 16pt;
      font-weight: 800;
      margin: 4px 0 0;
      letter-spacing: -0.02em;
    }
    .guia-themed-sheet .a4-meta-grid {
      display: grid;
      grid-template-columns: repeat(3, 1fr);
      gap: 10px;
      margin: 0 0 18px;
    }
    .guia-themed-sheet .a4-meta-card {
      background: ${theme.cardBg};
      border: 1px solid ${theme.cardBorder};
      border-radius: 8px;
      padding: 10px 12px;
    }
    .guia-themed-sheet .a4-meta-card span {
      display: block;
      font-size: 7.5pt;
      text-transform: uppercase;
      letter-spacing: 0.08em;
      opacity: 0.65;
      font-weight: 700;
    }
    .guia-themed-sheet .a4-meta-card strong {
      display: block;
      font-size: 10.5pt;
      margin-top: 3px;
      color: ${theme.textColor};
    }
    .guia-themed-sheet h3 {
      font-size: 11pt;
      font-weight: 800;
      color: ${theme.textColor};
      border-left: 3px solid ${theme.accentColor};
      padding-left: 10px;
      margin: 16px 0 8px;
      text-transform: uppercase;
      letter-spacing: 0.04em;
    }
    .guia-themed-sheet .a4-callout {
      background: ${theme.cardBg};
      border: 1px solid ${theme.cardBorder};
      border-left: 3px solid ${theme.accentColor};
      border-radius: 0 8px 8px 0;
      padding: 12px 14px;
      margin: 12px 0;
    }
    .guia-themed-sheet .a4-price-strip {
      display: flex;
      justify-content: space-between;
      align-items: center;
      background: ${theme.headerBg};
      color: ${theme.headerColor};
      border-radius: 10px;
      padding: 14px 18px;
      margin: 16px 0;
    }
    .guia-themed-sheet .a4-price-strip strong {
      font-size: 16pt;
      font-weight: 800;
    }
    .guia-themed-sheet .a4-sidebar-accent {
      position: absolute;
      left: 0;
      top: 0;
      bottom: 0;
      width: 14px;
      background: ${theme.sideBarColor || 'transparent'};
    }
  `;
}
