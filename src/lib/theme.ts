import type { AppearanceSettingsView } from '../types/survey';

export const DEFAULT_PAGE_TITLE = '関原賢樹　集計システム';
export const DEFAULT_THEME_COLOR = '#004B34';

export const APPEARANCE_CACHE_KEY = 'kikuform_appearance_v1';

export const THEME_COLOR_PRESETS: Array<{ label: string; color: string }> = [
  { label: '濃緑（標準）', color: '#004B34' },
  { label: '濃紺', color: '#003366' },
  { label: '藍鉄', color: '#1B4965' },
  { label: '臙脂', color: '#7A1F2B' },
  { label: '深紫', color: '#3F2A56' },
  { label: '墨グレー', color: '#2F3A40' },
];

export function isValidHexColor(value: string): boolean {
  return /^#[0-9A-Fa-f]{6}$/.test(value.trim());
}

export function normalizeThemeColor(value: unknown): string | null {
  if (typeof value !== 'string') return null;
  const trimmed = value.trim();
  return isValidHexColor(trimmed) ? trimmed.toUpperCase() : null;
}

function hexToRgb(hex: string): [number, number, number] {
  const clean = hex.replace('#', '');
  const r = parseInt(clean.slice(0, 2), 16);
  const g = parseInt(clean.slice(2, 4), 16);
  const b = parseInt(clean.slice(4, 6), 16);
  return [r, g, b];
}

function rgbToHex(r: number, g: number, b: number): string {
  const clamp = (n: number) => Math.max(0, Math.min(255, Math.round(n)));
  return (
    '#' +
    [clamp(r), clamp(g), clamp(b)]
      .map((n) => n.toString(16).padStart(2, '0'))
      .join('')
      .toUpperCase()
  );
}

function mixColors(hexA: string, hexB: string, ratioB: number): string {
  const [r1, g1, b1] = hexToRgb(hexA);
  const [r2, g2, b2] = hexToRgb(hexB);
  const t = Math.max(0, Math.min(1, ratioB));
  return rgbToHex(r1 + (r2 - r1) * t, g1 + (g2 - g1) * t, b1 + (b2 - b1) * t);
}

export interface ComputedThemePalette {
  brand: string;
  dark: string;
  darker: string;
  deepest: string;
  mid: string;
  active: string;
  hoverItem: string;
  divider: string;
  link: string;
  tint: string;
  tintHeader: string;
  tintSoft: string;
  tintHover: string;
  borderSoft: string;
  subtext: string;
  focusRgba: string;
}

export function computeThemePalette(rawHex: string): ComputedThemePalette {
  const brand = isValidHexColor(rawHex) ? rawHex.trim().toUpperCase() : DEFAULT_THEME_COLOR;
  const [r, g, b] = hexToRgb(brand);
  return {
    brand,
    dark: mixColors(brand, '#000000', 0.2),
    darker: mixColors(brand, '#000000', 0.28),
    deepest: mixColors(brand, '#000000', 0.36),
    mid: mixColors(brand, '#FFFFFF', 0.14),
    active: mixColors(brand, '#FFFFFF', 0.22),
    hoverItem: mixColors(brand, '#FFFFFF', 0.08),
    divider: mixColors(brand, '#FFFFFF', 0.12),
    link: mixColors(brand, '#000000', 0.04),
    tint: mixColors(brand, '#FFFFFF', 0.91),
    tintHeader: mixColors(brand, '#FFFFFF', 0.87),
    tintSoft: mixColors(brand, '#FFFFFF', 0.95),
    tintHover: mixColors(brand, '#FFFFFF', 0.82),
    borderSoft: mixColors(brand, '#FFFFFF', 0.62),
    subtext: mixColors(brand, '#FFFFFF', 0.78),
    focusRgba: `rgba(${r}, ${g}, ${b}, 0.16)`,
  };
}

export function applyAppearanceToDocument(settings: {
  pageTitle?: string | null;
  themeColor?: string | null;
}) {
  if (typeof document === 'undefined') return;
  const title = (settings.pageTitle || '').trim() || DEFAULT_PAGE_TITLE;
  const palette = computeThemePalette(settings.themeColor || DEFAULT_THEME_COLOR);

  const root = document.documentElement;
  root.style.setProperty('--brand', palette.brand);
  root.style.setProperty('--brand-dark', palette.dark);
  root.style.setProperty('--brand-darker', palette.darker);
  root.style.setProperty('--brand-deepest', palette.deepest);
  root.style.setProperty('--brand-mid', palette.mid);
  root.style.setProperty('--brand-active', palette.active);
  root.style.setProperty('--brand-hover-item', palette.hoverItem);
  root.style.setProperty('--brand-divider', palette.divider);
  root.style.setProperty('--brand-link', palette.link);
  root.style.setProperty('--brand-tint', palette.tint);
  root.style.setProperty('--brand-tint-header', palette.tintHeader);
  root.style.setProperty('--brand-tint-soft', palette.tintSoft);
  root.style.setProperty('--brand-tint-hover', palette.tintHover);
  root.style.setProperty('--brand-border-soft', palette.borderSoft);
  root.style.setProperty('--brand-subtext', palette.subtext);
  root.style.setProperty('--brand-focus', palette.focusRgba);

  root.style.setProperty('--color-harp-navy', palette.brand);
  root.style.setProperty('--color-harp-navy-hover', palette.dark);
  root.style.setProperty('--color-harp-navy-deep', palette.darker);
  root.style.setProperty('--color-harp-sky', palette.mid);

  document.title = title;
  const metaDesc = document.querySelector('meta[name="description"]');
  if (metaDesc) metaDesc.setAttribute('content', title);
  const ogTitle = document.querySelector('meta[property="og:title"]');
  if (ogTitle) ogTitle.setAttribute('content', title);
  const ogDesc = document.querySelector('meta[property="og:description"]');
  if (ogDesc) ogDesc.setAttribute('content', title);
  const themeMeta = document.querySelector('meta[name="theme-color"]');
  if (themeMeta) themeMeta.setAttribute('content', palette.brand);
}

export function applyBrandColorToDocument(rawHex?: string | null) {
  if (typeof document === 'undefined') return;
  const palette = computeThemePalette(rawHex || DEFAULT_THEME_COLOR);
  const root = document.documentElement;
  root.style.setProperty('--brand', palette.brand);
  root.style.setProperty('--brand-dark', palette.dark);
  root.style.setProperty('--brand-darker', palette.darker);
  root.style.setProperty('--brand-deepest', palette.deepest);
  root.style.setProperty('--brand-mid', palette.mid);
  root.style.setProperty('--brand-active', palette.active);
  root.style.setProperty('--brand-hover-item', palette.hoverItem);
  root.style.setProperty('--brand-divider', palette.divider);
  root.style.setProperty('--brand-link', palette.link);
  root.style.setProperty('--brand-tint', palette.tint);
  root.style.setProperty('--brand-tint-header', palette.tintHeader);
  root.style.setProperty('--brand-tint-soft', palette.tintSoft);
  root.style.setProperty('--brand-tint-hover', palette.tintHover);
  root.style.setProperty('--brand-border-soft', palette.borderSoft);
  root.style.setProperty('--brand-subtext', palette.subtext);
  root.style.setProperty('--brand-focus', palette.focusRgba);
  root.style.setProperty('--color-harp-navy', palette.brand);
  root.style.setProperty('--color-harp-navy-hover', palette.dark);
  root.style.setProperty('--color-harp-navy-deep', palette.darker);
  root.style.setProperty('--color-harp-sky', palette.mid);
  const themeMeta = document.querySelector('meta[name="theme-color"]');
  if (themeMeta) themeMeta.setAttribute('content', palette.brand);
}

export function readCachedAppearance(): AppearanceSettingsView {
  const fallback: AppearanceSettingsView = {
    pageTitle: DEFAULT_PAGE_TITLE,
    themeColor: DEFAULT_THEME_COLOR,
    updatedAt: null,
  };
  if (typeof window === 'undefined') return fallback;
  try {
    const raw = window.localStorage.getItem(APPEARANCE_CACHE_KEY);
    if (!raw) return fallback;
    const parsed = JSON.parse(raw) as Partial<AppearanceSettingsView>;
    return {
      pageTitle:
        typeof parsed.pageTitle === 'string' && parsed.pageTitle.trim()
          ? parsed.pageTitle.trim()
          : DEFAULT_PAGE_TITLE,
      themeColor:
        typeof parsed.themeColor === 'string' && isValidHexColor(parsed.themeColor)
          ? parsed.themeColor.trim().toUpperCase()
          : DEFAULT_THEME_COLOR,
      updatedAt: typeof parsed.updatedAt === 'string' ? parsed.updatedAt : null,
    };
  } catch {
    return fallback;
  }
}

export function writeCachedAppearance(settings: AppearanceSettingsView) {
  if (typeof window === 'undefined') return;
  try {
    window.localStorage.setItem(APPEARANCE_CACHE_KEY, JSON.stringify(settings));
  } catch {
    // ignore storage errors
  }
}
