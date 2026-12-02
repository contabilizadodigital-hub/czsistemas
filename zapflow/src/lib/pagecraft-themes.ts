import { FONT_PAIRS, PALETTES, type FontPair, type ThemePalette } from './pagecraft-themes-data';

export { FONT_PAIRS, PALETTES, type FontPair, type ThemePalette };

export type SavedThemePreset = {
  paletteId?: string | null;
  fontPairId?: string | null;
};

const STORAGE_KEY = 'zapflow-custom-theme-v1';
const loadedFonts = new Set<string>();

export function loadGoogleFonts(names: string[]) {
  const fresh = [...new Set(names.filter(Boolean))].filter((n) => !loadedFonts.has(n));
  if (!fresh.length) return;
  fresh.forEach((n) => loadedFonts.add(n));
  const link = document.createElement('link');
  link.rel = 'stylesheet';
  link.href = `https://fonts.googleapis.com/css2?${fresh
    .map((f) => `family=${encodeURIComponent(f).replace(/%20/g, '+')}:wght@400;600;700`)
    .join('&')}&display=swap`;
  document.head.appendChild(link);
}

function hexToRgb(hex: string): [number, number, number] {
  const clean = hex.replace('#', '');
  const full = clean.length === 3 ? clean.split('').map((c) => c + c).join('') : clean;
  const n = parseInt(full, 16);
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
}

function luminance(hex: string): number {
  const [r, g, b] = hexToRgb(hex).map((v) => {
    const s = v / 255;
    return s <= 0.03928 ? s / 12.92 : Math.pow((s + 0.055) / 1.055, 2.4);
  });
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

function mixHex(a: string, b: string, ratio: number): string {
  const [r1, g1, b1] = hexToRgb(a);
  const [r2, g2, b2] = hexToRgb(b);
  const r = Math.round(r1 + (r2 - r1) * ratio);
  const g = Math.round(g1 + (g2 - g1) * ratio);
  const bl = Math.round(b1 + (b2 - b1) * ratio);
  return `#${((1 << 24) + (r << 16) + (g << 8) + bl).toString(16).slice(1)}`;
}

const MANAGED_VARS = [
  '--fundo',
  '--sidebar-bg',
  '--superficie',
  '--rebaixo',
  '--hover',
  '--tinta-1',
  '--tinta-2',
  '--tinta-3',
  '--linha',
  '--linha-forte',
  '--acao',
  '--acao-hover',
  '--acao-suave',
  '--acao-texto',
  '--fonte-titulo',
  '--fonte-texto',
];

export function applyPaletteVars(palette: ThemePalette | null) {
  const root = document.documentElement;
  if (!palette) {
    for (const v of MANAGED_VARS.filter((k) => !k.startsWith('--fonte'))) {
      root.style.removeProperty(v);
    }
    return;
  }
  const dark = luminance(palette.bg) < 0.22;
  const accentDark = luminance(palette.accent) < 0.42;

  const sidebarBg = mixHex(palette.card, palette.accent, dark ? 0.08 : 0.045);
  const rebaixo = mixHex(palette.bg, palette.ink, dark ? 0.12 : 0.06);
  const hover = mixHex(palette.card, palette.ink, dark ? 0.08 : 0.035);
  const linha = mixHex(palette.bg, palette.ink, dark ? 0.18 : 0.11);
  const linhaForte = mixHex(palette.bg, palette.ink, dark ? 0.28 : 0.2);
  const tinta2 = mixHex(palette.ink, palette.bg, 0.28);
  const tinta3 = mixHex(palette.ink, palette.bg, 0.46);
  const acaoHover = mixHex(palette.accent, accentDark ? '#ffffff' : '#000000', 0.14);
  const acaoSuave = mixHex(palette.bg, palette.accent, dark ? 0.22 : 0.11);
  const acaoTexto = accentDark ? '#ffffff' : '#111318';

  root.style.setProperty('--fundo', palette.bg);
  root.style.setProperty('--sidebar-bg', sidebarBg);
  root.style.setProperty('--superficie', palette.card);
  root.style.setProperty('--rebaixo', rebaixo);
  root.style.setProperty('--hover', hover);
  root.style.setProperty('--tinta-1', palette.ink);
  root.style.setProperty('--tinta-2', tinta2);
  root.style.setProperty('--tinta-3', tinta3);
  root.style.setProperty('--linha', linha);
  root.style.setProperty('--linha-forte', linhaForte);
  root.style.setProperty('--acao', palette.accent);
  root.style.setProperty('--acao-hover', acaoHover);
  root.style.setProperty('--acao-suave', acaoSuave);
  root.style.setProperty('--acao-texto', acaoTexto);
}

export function applyFontPairVars(pair: FontPair | null) {
  const root = document.documentElement;
  if (!pair) {
    root.style.removeProperty('--fonte-titulo');
    root.style.removeProperty('--fonte-texto');
    return;
  }
  loadGoogleFonts([pair.display, pair.body]);
  root.style.setProperty('--fonte-titulo', `"${pair.display}", system-ui, -apple-system, sans-serif`);
  root.style.setProperty('--fonte-texto', `"${pair.body}", system-ui, -apple-system, sans-serif`);
}

export function readSavedThemePreset(): SavedThemePreset {
  try {
    return JSON.parse(localStorage.getItem(STORAGE_KEY) || '{}') || {};
  } catch {
    return {};
  }
}

export function saveThemePreset(preset: SavedThemePreset) {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(preset));
  } catch {
    // ignore storage errors
  }
}

export function restoreSavedThemeOnBoot() {
  const saved = readSavedThemePreset();
  if (saved.paletteId) {
    const pal = PALETTES.find((p) => p.id === saved.paletteId) || null;
    if (pal) applyPaletteVars(pal);
  }
  if (saved.fontPairId) {
    const fp = FONT_PAIRS.find((f) => f.id === saved.fontPairId) || null;
    if (fp) applyFontPairVars(fp);
  }
}

export function resetZapFlowTheme() {
  localStorage.removeItem(STORAGE_KEY);
  applyPaletteVars(null);
  applyFontPairVars(null);
}
