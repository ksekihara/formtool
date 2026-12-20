import type { AppearanceSettingsView, GlobalFontKey } from '../types/survey';

export const DEFAULT_PAGE_TITLE = '関原賢樹　集計システム';
export const DEFAULT_THEME_COLOR = '#004B34';
export const DEFAULT_FOOTER_TEXT = '©Kenki Sekihara All Rights Reserved.';
export const DEFAULT_GLOBAL_FONT: GlobalFontKey = 'noto_sans';
export const DEFAULT_FORM_FONT: GlobalFontKey = 'biz_udpgothic';

export const APPEARANCE_CACHE_KEY = 'kikuform_appearance_v1';
const FORM_THEME_CACHE_PREFIX = 'kikuform_form_theme_v1:';

export const FONT_OPTIONS: Array<{
  key: GlobalFontKey;
  label: string;
  description: string;
  stack: string;
}> = [
  {
    key: 'noto_sans',
    label: 'Noto Sans JP（標準）',
    description: '視認性が高くバランスのよいゴシック体',
    stack:
      '"Noto Sans JP", "Yu Gothic", "Yu Gothic UI", "Meiryo", "メイリオ", "Hiragino Kaku Gothic ProN", "Hiragino Sans", sans-serif',
  },
  {
    key: 'biz_udpgothic',
    label: 'BIZ UDPゴシック（フォーム標準）',
    description: '読み間違いしにくいユニバーサルデザイン書体',
    stack:
      '"BIZ UDPGothic", "BIZ UDPゴシック", "Noto Sans JP", "Yu Gothic", "Meiryo", "Hiragino Kaku Gothic ProN", sans-serif',
  },
  {
    key: 'zen_kaku',
    label: 'Zen 角ゴシック（モダン）',
    description: 'すっきりとした現代的な角ゴシック体',
    stack:
      '"Zen Kaku Gothic New", "Noto Sans JP", "Yu Gothic", "Meiryo", "Hiragino Kaku Gothic ProN", sans-serif',
  },
  {
    key: 'biz_udpmincho',
    label: 'BIZ UDP明朝（フォーマル）',
    description: '落ち着いた印象の明朝体（書類・公式向け）',
    stack:
      '"BIZ UDPMincho", "Yu Mincho", "Hiragino Mincho ProN", "MS PMincho", serif',
  },
  {
    key: 'system',
    label: 'システム標準フォント',
    description: '端末にインストールされた標準フォントを使用',
    stack:
      'system-ui, -apple-system, BlinkMacSystemFont, "Yu Gothic UI", "Hiragino Sans", "Meiryo", sans-serif',
  },
];

export function isValidFontKey(value: unknown): value is GlobalFontKey {
  return typeof value === 'string' && FONT_OPTIONS.some((opt) => opt.key === value);
}

export function normalizeFontKey(value: unknown, fallback: GlobalFontKey): GlobalFontKey {
  return isValidFontKey(value) ? value : fallback;
}

export function getFontStack(key: GlobalFontKey | null | undefined, fallback: GlobalFontKey): string {
  const resolved = normalizeFontKey(key, fallback);
  return FONT_OPTIONS.find((opt) => opt.key === resolved)?.stack ?? FONT_OPTIONS[0].stack;
}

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

export function applyAppearanceToDocument(
  settings: {
    pageTitle?: string | null;
    themeColor?: string | null;
    fontFamily?: GlobalFontKey | null;
    formFontFamily?: GlobalFontKey | null;
  },
  options?: { preserveBrandColor?: boolean }
) {
  if (typeof document === 'undefined') return;
  const title = (settings.pageTitle || '').trim() || DEFAULT_PAGE_TITLE;
  const root = document.documentElement;

  const globalStack = getFontStack(settings.fontFamily, DEFAULT_GLOBAL_FONT);
  const formStack = getFontStack(settings.formFontFamily, DEFAULT_FORM_FONT);
  root.style.setProperty('--font-sans', globalStack);
  root.style.setProperty('--font-notosans', globalStack);
  root.style.setProperty('--font-form', formStack);

  if (!options?.preserveBrandColor) {
    const palette = computeThemePalette(settings.themeColor || DEFAULT_THEME_COLOR);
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

  document.title = title;
  const metaDesc = document.querySelector('meta[name="description"]');
  if (metaDesc) metaDesc.setAttribute('content', title);
  const ogTitle = document.querySelector('meta[property="og:title"]');
  if (ogTitle) ogTitle.setAttribute('content', title);
  const ogDesc = document.querySelector('meta[property="og:description"]');
  if (ogDesc) ogDesc.setAttribute('content', title);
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
    footerText: DEFAULT_FOOTER_TEXT,
    fontFamily: DEFAULT_GLOBAL_FONT,
    formFontFamily: DEFAULT_FORM_FONT,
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
      footerText:
        typeof parsed.footerText === 'string'
          ? parsed.footerText.trim().slice(0, 160)
          : DEFAULT_FOOTER_TEXT,
      fontFamily: normalizeFontKey(parsed.fontFamily, DEFAULT_GLOBAL_FONT),
      formFontFamily: normalizeFontKey(parsed.formFontFamily, DEFAULT_FORM_FONT),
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

export function readCachedFormThemeColor(slug: string | null | undefined): string | null {
  if (typeof window === 'undefined' || !slug) return null;
  const key = `${FORM_THEME_CACHE_PREFIX}${slug.trim().toLowerCase()}`;
  try {
    return normalizeThemeColor(window.localStorage.getItem(key));
  } catch {
    return null;
  }
}

export function writeCachedFormThemeColor(
  slug: string | null | undefined,
  themeColor: string | null | undefined
) {
  if (typeof window === 'undefined' || !slug) return;
  const key = `${FORM_THEME_CACHE_PREFIX}${slug.trim().toLowerCase()}`;
  try {
    const normalized = normalizeThemeColor(themeColor);
    if (normalized) {
      window.localStorage.setItem(key, normalized);
    } else {
      window.localStorage.removeItem(key);
    }
  } catch {
    // ignore storage errors
  }
}
