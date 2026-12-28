import type { AppearanceSettingsView, GlobalFontKey } from '../types/survey';

export const DEFAULT_PAGE_TITLE = '関原賢樹　集計システム';
export const DEFAULT_THEME_COLOR = '#004B34';
export const DEFAULT_FOOTER_TEXT = '©Kenki Sekihara All Rights Reserved.';
export const DEFAULT_GLOBAL_FONT: GlobalFontKey = 'noto_sans';
export const DEFAULT_FORM_FONT: GlobalFontKey = 'biz_udpgothic';
export const DEFAULT_FONT_SIZE = 100;
export const MIN_FONT_SIZE = 80;
export const MAX_FONT_SIZE = 140;
export const DEFAULT_LOGO_HEIGHT = 32;
export const MIN_LOGO_HEIGHT = 20;
export const MAX_LOGO_HEIGHT = 48;

export const APPEARANCE_CACHE_KEY = 'kikuform_appearance_v1';
const FORM_THEME_CACHE_PREFIX = 'kikuform_form_theme_v1:';

export type FontCategoryKey =
  | 'gothic'
  | 'rounded'
  | 'mincho'
  | 'brush'
  | 'display'
  | 'mono_system';

export const FONT_CATEGORIES: Array<{ key: FontCategoryKey; label: string }> = [
  { key: 'gothic', label: 'ゴシック体' },
  { key: 'rounded', label: '丸ゴシック体' },
  { key: 'mincho', label: '明朝体' },
  { key: 'brush', label: '筆・手書き・古典' },
  { key: 'display', label: 'ポップ・デザイン' },
  { key: 'mono_system', label: '等幅・システム' },
];

export const FONT_SIZE_PRESETS: Array<{ value: number; label: string }> = [
  { value: 90, label: '小 (90%)' },
  { value: 100, label: '標準 (100%)' },
  { value: 110, label: 'やや大 (110%)' },
  { value: 120, label: '大 (120%)' },
  { value: 130, label: '特大 (130%)' },
];

export interface FontOption {
  key: GlobalFontKey;
  label: string;
  category: FontCategoryKey;
  description: string;
  stack: string;
  /** Google Fonts css2 family query parameter (omit for system/local fonts) */
  googleFamily?: string;
}

const SANS_FALLBACK =
  '"Noto Sans JP", "Yu Gothic", "Yu Gothic UI", "Meiryo", "Hiragino Kaku Gothic ProN", sans-serif';
const SERIF_FALLBACK =
  '"BIZ UDPMincho", "Yu Mincho", "Hiragino Mincho ProN", "MS PMincho", serif';
const MONO_FALLBACK = 'ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace';

export const FONT_OPTIONS: FontOption[] = [
  // --- ゴシック体 (12) ---
  {
    key: 'noto_sans',
    label: 'Noto Sans JP（標準）',
    category: 'gothic',
    description: '視認性が高くバランスのよい定番ゴシック体',
    stack: `"Noto Sans JP", "Yu Gothic", "Yu Gothic UI", "Meiryo", "メイリオ", "Hiragino Kaku Gothic ProN", "Hiragino Sans", sans-serif`,
    googleFamily: 'Noto+Sans+JP:wght@400;500;600;700',
  },
  {
    key: 'biz_udpgothic',
    label: 'BIZ UDPゴシック（フォーム標準）',
    category: 'gothic',
    description: '読み間違いしにくいユニバーサルデザイン書体',
    stack: `"BIZ UDPGothic", "BIZ UDPゴシック", ${SANS_FALLBACK}`,
    googleFamily: 'BIZ+UDPGothic:wght@400;700',
  },
  {
    key: 'biz_udgothic',
    label: 'BIZ UDゴシック（等幅系）',
    category: 'gothic',
    description: '数字や表がきれいに揃うUDゴシック体',
    stack: `"BIZ UDGothic", "BIZ UDPGothic", ${SANS_FALLBACK}`,
    googleFamily: 'BIZ+UDGothic:wght@400;700',
  },
  {
    key: 'zen_kaku',
    label: 'Zen 角ゴシック New',
    category: 'gothic',
    description: 'すっきりとした現代的な角ゴシック体',
    stack: `"Zen Kaku Gothic New", ${SANS_FALLBACK}`,
    googleFamily: 'Zen+Kaku+Gothic+New:wght@400;500;700',
  },
  {
    key: 'zen_kaku_antique',
    label: 'Zen 角ゴシック Antique',
    category: 'gothic',
    description: '少しクラシックな表情のある角ゴシック体',
    stack: `"Zen Kaku Gothic Antique", ${SANS_FALLBACK}`,
    googleFamily: 'Zen+Kaku+Gothic+Antique:wght@400;500;700',
  },
  {
    key: 'm_plus_1p',
    label: 'M PLUS 1p',
    category: 'gothic',
    description: '端正でモダンなプロポーショナルゴシック体',
    stack: `"M PLUS 1p", ${SANS_FALLBACK}`,
    googleFamily: 'M+PLUS+1p:wght@400;500;700',
  },
  {
    key: 'm_plus_1',
    label: 'M PLUS 1',
    category: 'gothic',
    description: 'クールで洗練された新世代ゴシック体',
    stack: `"M PLUS 1", ${SANS_FALLBACK}`,
    googleFamily: 'M+PLUS+1:wght@400;500;700',
  },
  {
    key: 'm_plus_2',
    label: 'M PLUS 2',
    category: 'gothic',
    description: 'やや柔らかな曲線を持つ読みやすいゴシック体',
    stack: `"M PLUS 2", ${SANS_FALLBACK}`,
    googleFamily: 'M+PLUS+2:wght@400;500;700',
  },
  {
    key: 'sawarabi_gothic',
    label: 'さわらびゴシック',
    category: 'gothic',
    description: 'Web文章で読みやすい軽やかなゴシック体',
    stack: `"Sawarabi Gothic", ${SANS_FALLBACK}`,
    googleFamily: 'Sawarabi+Gothic',
  },
  {
    key: 'ibm_plex_sans_jp',
    label: 'IBM Plex Sans JP',
    category: 'gothic',
    description: '知的でビジネス資料に映える端正な書体',
    stack: `"IBM Plex Sans JP", ${SANS_FALLBACK}`,
    googleFamily: 'IBM+Plex+Sans+JP:wght@400;500;700',
  },
  {
    key: 'kosugi',
    label: '小杉ゴシック（Kosugi）',
    category: 'gothic',
    description: '懐が広くはっきり読めるシンプルゴシック体',
    stack: `"Kosugi", ${SANS_FALLBACK}`,
    googleFamily: 'Kosugi',
  },
  {
    key: 'murecho',
    label: 'Murecho（ムレチョ）',
    category: 'gothic',
    description: '大きく見ても小さく見ても整う現代的書体',
    stack: `"Murecho", ${SANS_FALLBACK}`,
    googleFamily: 'Murecho:wght@400;500;700',
  },

  // --- 丸ゴシック体 (7) ---
  {
    key: 'zen_maru',
    label: 'Zen 丸ゴシック',
    category: 'rounded',
    description: '上品で親しみやすい現代的な丸ゴシック体',
    stack: `"Zen Maru Gothic", ${SANS_FALLBACK}`,
    googleFamily: 'Zen+Maru+Gothic:wght@400;500;700',
  },
  {
    key: 'm_plus_rounded',
    label: 'M PLUS Rounded 1c',
    category: 'rounded',
    description: '柔らかく明るい印象の人気丸ゴシック体',
    stack: `"M PLUS Rounded 1c", ${SANS_FALLBACK}`,
    googleFamily: 'M+PLUS+Rounded+1c:wght@400;500;700',
  },
  {
    key: 'kosugi_maru',
    label: '小杉丸ゴシック（Kosugi Maru）',
    category: 'rounded',
    description: '優しい雰囲気と高い可読性を両立した書体',
    stack: `"Kosugi Maru", ${SANS_FALLBACK}`,
    googleFamily: 'Kosugi+Maru',
  },
  {
    key: 'kiwi_maru',
    label: 'キウイ丸（Kiwi Maru）',
    category: 'rounded',
    description: '可愛らしく温かみのある丸み書体',
    stack: `"Kiwi Maru", ${SANS_FALLBACK}`,
    googleFamily: 'Kiwi+Maru:wght@400;500',
  },
  {
    key: 'hachi_maru_pop',
    label: 'はちまるポップ',
    category: 'rounded',
    description: '丸くてポップな手書き風のデザイン書体',
    stack: `"Hachi Maru Pop", ${SANS_FALLBACK}`,
    googleFamily: 'Hachi+Maru+Pop',
  },
  {
    key: 'tsukimi_rounded',
    label: '月見ラウンド（Tsukimi Rounded）',
    category: 'rounded',
    description: '幾何学的な可愛さのある丸ゴシック体',
    stack: `"Tsukimi Rounded", ${SANS_FALLBACK}`,
    googleFamily: 'Tsukimi+Rounded:wght@400;500;700',
  },
  {
    key: 'yomogi',
    label: 'よもぎ（Yomogi）',
    category: 'rounded',
    description: 'ペンで書いたようなやさしい丸手書き書体',
    stack: `"Yomogi", ${SANS_FALLBACK}`,
    googleFamily: 'Yomogi',
  },

  // --- 明朝体 (10) ---
  {
    key: 'noto_serif',
    label: 'Noto Serif JP',
    category: 'mincho',
    description: '格調高く読みやすい標準的な明朝体',
    stack: `"Noto Serif JP", ${SERIF_FALLBACK}`,
    googleFamily: 'Noto+Serif+JP:wght@400;500;700',
  },
  {
    key: 'biz_udpmincho',
    label: 'BIZ UDP明朝（フォーマル）',
    category: 'mincho',
    description: '落ち着いた印象のユニバーサルデザイン明朝体',
    stack: `"BIZ UDPMincho", ${SERIF_FALLBACK}`,
    googleFamily: 'BIZ+UDPMincho:wght@400;700',
  },
  {
    key: 'biz_udmincho',
    label: 'BIZ UD明朝（等幅系）',
    category: 'mincho',
    description: '公文書・帳票に適した明瞭な明朝体',
    stack: `"BIZ UDMincho", ${SERIF_FALLBACK}`,
    googleFamily: 'BIZ+UDMincho:wght@400;700',
  },
  {
    key: 'zen_old_mincho',
    label: 'Zen オールド明朝',
    category: 'mincho',
    description: '伝統的な風格と読みやすさを備えた明朝体',
    stack: `"Zen Old Mincho", ${SERIF_FALLBACK}`,
    googleFamily: 'Zen+Old+Mincho:wght@400;500;700',
  },
  {
    key: 'shippori_mincho',
    label: 'しっぽり明朝',
    category: 'mincho',
    description: '小説や挨拶状に映える美しく繊細な明朝体',
    stack: `"Shippori Mincho", ${SERIF_FALLBACK}`,
    googleFamily: 'Shippori+Mincho:wght@400;500;700',
  },
  {
    key: 'shippori_mincho_b1',
    label: 'しっぽり明朝 B1',
    category: 'mincho',
    description: '墨だまりの味を残した趣のある明朝体',
    stack: `"Shippori Mincho B1", ${SERIF_FALLBACK}`,
    googleFamily: 'Shippori+Mincho+B1:wght@400;500;700',
  },
  {
    key: 'sawarabi_mincho',
    label: 'さわらび明朝',
    category: 'mincho',
    description: '軽快でスッキリ読める現代的な明朝体',
    stack: `"Sawarabi Mincho", ${SERIF_FALLBACK}`,
    googleFamily: 'Sawarabi+Mincho',
  },
  {
    key: 'kaisei_decol',
    label: '解星デコール（Kaisei Decol）',
    category: 'mincho',
    description: 'うろこが丸く可愛らしい装飾明朝体',
    stack: `"Kaisei Decol", ${SERIF_FALLBACK}`,
    googleFamily: 'Kaisei+Decol:wght@400;500;700',
  },
  {
    key: 'kaisei_harunoumi',
    label: '解星春海（Kaisei HarunoUmi）',
    category: 'mincho',
    description: '柔らかな筆致で和の雰囲気を持つ明朝体',
    stack: `"Kaisei HarunoUmi", ${SERIF_FALLBACK}`,
    googleFamily: 'Kaisei+HarunoUmi:wght@400;500;700',
  },
  {
    key: 'kaisei_opti',
    label: '解星オプティ（Kaisei Opti）',
    category: 'mincho',
    description: '軽快で洗練された現代的デザイン明朝体',
    stack: `"Kaisei Opti", ${SERIF_FALLBACK}`,
    googleFamily: 'Kaisei+Opti:wght@400;500;700',
  },

  // --- 筆・手書き・古典 (9) ---
  {
    key: 'yuji_syuku',
    label: '佑字 粛（Yuji Syuku）',
    category: 'brush',
    description: '書道家が書いた端正で力強い毛筆書体',
    stack: `"Yuji Syuku", ${SERIF_FALLBACK}`,
    googleFamily: 'Yuji+Syuku',
  },
  {
    key: 'yuji_boku',
    label: '佑字 樸（Yuji Boku）',
    category: 'brush',
    description: 'のびやかで表情豊かな毛筆書体',
    stack: `"Yuji Boku", ${SERIF_FALLBACK}`,
    googleFamily: 'Yuji+Boku',
  },
  {
    key: 'yuji_mai',
    label: '佑字 舞（Yuji Mai）',
    category: 'brush',
    description: '躍動感のある華やかな筆文字書体',
    stack: `"Yuji Mai", ${SERIF_FALLBACK}`,
    googleFamily: 'Yuji+Mai',
  },
  {
    key: 'zen_antique',
    label: 'Zen アンティーク',
    category: 'brush',
    description: '活版印刷のようなクラシックな趣の書体',
    stack: `"Zen Antique", ${SERIF_FALLBACK}`,
    googleFamily: 'Zen+Antique',
  },
  {
    key: 'zen_antique_soft',
    label: 'Zen アンティーク Soft',
    category: 'brush',
    description: '角を丸めた優しいアンティーク書体',
    stack: `"Zen Antique Soft", ${SERIF_FALLBACK}`,
    googleFamily: 'Zen+Antique+Soft',
  },
  {
    key: 'klee_one',
    label: 'クレー One（Klee One）',
    category: 'brush',
    description: '教科書体と硬筆の間のような丁寧な手書き風',
    stack: `"Klee One", ${SANS_FALLBACK}`,
    googleFamily: 'Klee+One:wght@400;600',
  },
  {
    key: 'hina_mincho',
    label: 'ひな明朝（Hina Mincho）',
    category: 'brush',
    description: 'レトロで可憐な雰囲気が漂う明朝体',
    stack: `"Hina Mincho", ${SERIF_FALLBACK}`,
    googleFamily: 'Hina+Mincho',
  },
  {
    key: 'kaisei_tokumin',
    label: '解星特ミン（Kaisei Tokumin）',
    category: 'brush',
    description: '見出しに映える重厚な特太系明朝体',
    stack: `"Kaisei Tokumin", ${SERIF_FALLBACK}`,
    googleFamily: 'Kaisei+Tokumin:wght@400;500;700',
  },
  {
    key: 'aoboshi_one',
    label: '青星 One（Aoboshi One）',
    category: 'brush',
    description: '手作業の温かみを感じる落ち着いた書体',
    stack: `"Aoboshi One", ${SERIF_FALLBACK}`,
    googleFamily: 'Aoboshi+One',
  },

  // --- ポップ・デザイン (8) ---
  {
    key: 'dela_gothic',
    label: 'デラゴシック One',
    category: 'display',
    description: '極太で圧倒的なインパクトを持つ見出し書体',
    stack: `"Dela Gothic One", ${SANS_FALLBACK}`,
    googleFamily: 'Dela+Gothic+One',
  },
  {
    key: 'rocknroll_one',
    label: 'ロックンロール One',
    category: 'display',
    description: '元気で力強いポップ・見出し書体',
    stack: `"RocknRoll One", ${SANS_FALLBACK}`,
    googleFamily: 'RocknRoll+One',
  },
  {
    key: 'reggae_one',
    label: 'レゲエ One',
    category: 'display',
    description: 'シャープでスピード感のあるデザイン書体',
    stack: `"Reggae One", ${SANS_FALLBACK}`,
    googleFamily: 'Reggae+One',
  },
  {
    key: 'train_one',
    label: 'トレイン One',
    category: 'display',
    description: '二重線が印象的なレトロ・看板風書体',
    stack: `"Train One", ${SANS_FALLBACK}`,
    googleFamily: 'Train+One',
  },
  {
    key: 'stick',
    label: 'ステッキ（Stick）',
    category: 'display',
    description: '直線的でスタイリッシュな個性的書体',
    stack: `"Stick", ${SANS_FALLBACK}`,
    googleFamily: 'Stick',
  },
  {
    key: 'rampart_one',
    label: 'ランパート One',
    category: 'display',
    description: '立体的な影付きのインパクト抜群な書体',
    stack: `"Rampart One", ${SANS_FALLBACK}`,
    googleFamily: 'Rampart+One',
  },
  {
    key: 'mochiy_pop_one',
    label: 'もちぃポップ One',
    category: 'display',
    description: 'もっちりとした可愛らしいポップ書体',
    stack: `"Mochiy Pop One", ${SANS_FALLBACK}`,
    googleFamily: 'Mochiy+Pop+One',
  },
  {
    key: 'mochiy_pop_p_one',
    label: 'もちぃポップ P One',
    category: 'display',
    description: '文字間隔が整ったプロポーショナルポップ書体',
    stack: `"Mochiy Pop P One", ${SANS_FALLBACK}`,
    googleFamily: 'Mochiy+Pop+P+One',
  },

  // --- 等幅・ドット・システム (6) ---
  {
    key: 'm_plus_1_code',
    label: 'M PLUS 1 Code（等幅）',
    category: 'mono_system',
    description: 'コードや数値が美しく揃う日本語等幅書体',
    stack: `"M PLUS 1 Code", ${MONO_FALLBACK}`,
    googleFamily: 'M+PLUS+1+Code:wght@400;500;700',
  },
  {
    key: 'dotgothic16',
    label: 'DotGothic16（ドット）',
    category: 'mono_system',
    description: 'レトロな16pxドット絵風ゴシック体',
    stack: `"DotGothic16", ${MONO_FALLBACK}`,
    googleFamily: 'DotGothic16',
  },
  {
    key: 'potta_one',
    label: 'ぽった One',
    category: 'mono_system',
    description: '筆ペンで書いたような丸みのある太字書体',
    stack: `"Potta One", ${SANS_FALLBACK}`,
    googleFamily: 'Potta+One',
  },
  {
    key: 'yusei_magic',
    label: '油性マジック',
    category: 'mono_system',
    description: '太いマジックペンで書いた親しみやすい書体',
    stack: `"Yusei Magic", ${SANS_FALLBACK}`,
    googleFamily: 'Yusei+Magic',
  },
  {
    key: 'meiryo_priority',
    label: 'メイリオ優先（Windows向け）',
    category: 'mono_system',
    description: 'Windowsで定番の読みやすいメイリオを優先使用',
    stack: `"Meiryo", "メイリオ", "Hiragino Sans", "Yu Gothic", ${SANS_FALLBACK}`,
  },
  {
    key: 'system',
    label: 'システム標準フォント',
    category: 'mono_system',
    description: '端末にインストールされた標準フォントを使用',
    stack:
      'system-ui, -apple-system, BlinkMacSystemFont, "Yu Gothic UI", "Hiragino Sans", "Meiryo", sans-serif',
  },
];

const loadedFontKeys = new Set<string>(['noto_sans', 'biz_udpgothic', 'zen_kaku', 'biz_udpmincho']);

/** Dynamically injects a Google Fonts stylesheet link only when a non-preloaded font is selected/previewed. */
export function ensureFontLoaded(key: GlobalFontKey | null | undefined) {
  if (typeof document === 'undefined' || !key) return;
  if (loadedFontKeys.has(key)) return;
  const opt = FONT_OPTIONS.find((f) => f.key === key);
  if (!opt?.googleFamily) return;
  loadedFontKeys.add(key);

  const linkId = `kikuform-font-${key}`;
  if (document.getElementById(linkId)) return;
  const link = document.createElement('link');
  link.id = linkId;
  link.rel = 'stylesheet';
  link.href = `https://fonts.googleapis.com/css2?family=${opt.googleFamily}&display=swap`;
  document.head.appendChild(link);
}

/** Loads Google Fonts for a batch of options (e.g. when opening a category in the visual picker). */
export function ensureFontsBatchLoaded(keys: GlobalFontKey[]) {
  if (typeof document === 'undefined') return;
  const families: string[] = [];
  for (const key of keys) {
    if (loadedFontKeys.has(key)) continue;
    const opt = FONT_OPTIONS.find((f) => f.key === key);
    if (!opt?.googleFamily) continue;
    loadedFontKeys.add(key);
    families.push(opt.googleFamily);
  }
  if (families.length === 0) return;
  // Keep URL short by chunking at 12 families per stylesheet link
  for (let i = 0; i < families.length; i += 12) {
    const chunk = families.slice(i, i + 12);
    const link = document.createElement('link');
    link.rel = 'stylesheet';
    link.href = `https://fonts.googleapis.com/css2?${chunk.map((f) => `family=${f}`).join('&')}&display=swap`;
    document.head.appendChild(link);
  }
}

export function isValidFontKey(value: unknown): value is GlobalFontKey {
  return typeof value === 'string' && FONT_OPTIONS.some((opt) => opt.key === value);
}

export function normalizeFontKey(value: unknown, fallback: GlobalFontKey): GlobalFontKey {
  return isValidFontKey(value) ? value : fallback;
}

export function normalizeFontSize(value: unknown, fallback = DEFAULT_FONT_SIZE): number {
  const n = Number(value);
  if (!Number.isFinite(n)) return fallback;
  const rounded = Math.round(n);
  return Math.max(MIN_FONT_SIZE, Math.min(MAX_FONT_SIZE, rounded));
}

export function normalizeLogoHeight(value: unknown, fallback = DEFAULT_LOGO_HEIGHT): number {
  const n = Number(value);
  if (!Number.isFinite(n)) return fallback;
  return Math.max(MIN_LOGO_HEIGHT, Math.min(MAX_LOGO_HEIGHT, Math.round(n)));
}

export function normalizeLogoUrl(value: unknown): string | null {
  if (typeof value !== 'string') return null;
  const trimmed = value.trim();
  if (!trimmed || trimmed.length > 2_000_000) return null;
  return /^data:image\/(png|jpe?g|webp|gif);base64,[A-Za-z0-9+/=]+$/i.test(trimmed)
    ? trimmed
    : null;
}

export const MAX_FAVICON_DATA_URL_LENGTH = 700_000;
const SAFE_FAVICON_DATA_URL_RE =
  /^data:(image\/(?:png|jpe?g|webp|gif|x-icon|vnd\.microsoft\.icon));base64,[A-Za-z0-9+/=]+$/i;

export function normalizeFaviconUrl(value: unknown): string | null {
  if (typeof value !== 'string') return null;
  const trimmed = value.trim();
  if (!trimmed || trimmed.length > MAX_FAVICON_DATA_URL_LENGTH) return null;
  return SAFE_FAVICON_DATA_URL_RE.test(trimmed) ? trimmed : null;
}

export function applyFaviconToDocument(faviconUrl?: string | null) {
  if (typeof document === 'undefined') return;
  const head = document.head;
  if (!head) return;
  const safe = normalizeFaviconUrl(faviconUrl);
  let iconLink = head.querySelector('link[rel="icon"]') as HTMLLinkElement | null;
  let appleLink = head.querySelector(
    'link[rel="apple-touch-icon"][data-custom-favicon="true"]'
  ) as HTMLLinkElement | null;

  if (safe) {
    const match = SAFE_FAVICON_DATA_URL_RE.exec(safe);
    const mimeType = match ? match[1].toLowerCase() : '';
    if (!iconLink) {
      iconLink = document.createElement('link');
      iconLink.rel = 'icon';
      head.appendChild(iconLink);
    }
    iconLink.setAttribute('data-custom-favicon', 'true');
    if (mimeType) iconLink.type = mimeType;
    else iconLink.removeAttribute('type');
    if (iconLink.getAttribute('href') !== safe) {
      iconLink.href = safe;
    }

    if (!appleLink) {
      appleLink = document.createElement('link');
      appleLink.rel = 'apple-touch-icon';
      appleLink.setAttribute('data-custom-favicon', 'true');
      head.appendChild(appleLink);
    }
    if (appleLink.getAttribute('href') !== safe) {
      appleLink.href = safe;
    }
  } else {
    if (appleLink) appleLink.remove();
    if (iconLink && iconLink.hasAttribute('data-custom-favicon')) {
      iconLink.removeAttribute('data-custom-favicon');
      iconLink.removeAttribute('type');
      iconLink.href = '/favicon.ico';
    }
  }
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
    faviconUrl?: string | null;
    fontFamily?: GlobalFontKey | null;
    formFontFamily?: GlobalFontKey | null;
    fontSize?: number | null;
    formFontSize?: number | null;
  },
  options?: { preserveBrandColor?: boolean }
) {
  if (typeof document === 'undefined') return;
  const title = (settings.pageTitle || '').trim() || DEFAULT_PAGE_TITLE;
  const root = document.documentElement;

  const globalKey = normalizeFontKey(settings.fontFamily, DEFAULT_GLOBAL_FONT);
  const formKey = normalizeFontKey(settings.formFontFamily, DEFAULT_FORM_FONT);
  ensureFontLoaded(globalKey);
  ensureFontLoaded(formKey);

  const globalStack = getFontStack(globalKey, DEFAULT_GLOBAL_FONT);
  const formStack = getFontStack(formKey, DEFAULT_FORM_FONT);
  root.style.setProperty('--font-sans', globalStack);
  root.style.setProperty('--font-notosans', globalStack);
  root.style.setProperty('--font-form', formStack);

  const appScale = normalizeFontSize(settings.fontSize, DEFAULT_FONT_SIZE) / 100;
  const formScale = normalizeFontSize(settings.formFontSize, DEFAULT_FONT_SIZE) / 100;
  root.style.setProperty('--app-font-scale', String(appScale));
  root.style.setProperty('--form-font-scale', String(formScale));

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

  if (settings.faviconUrl !== undefined) {
    applyFaviconToDocument(settings.faviconUrl);
  }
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
    logoUrl: null,
    logoHeight: DEFAULT_LOGO_HEIGHT,
    showLogoOnPublic: true,
    faviconUrl: null,
    fontFamily: DEFAULT_GLOBAL_FONT,
    formFontFamily: DEFAULT_FORM_FONT,
    fontSize: DEFAULT_FONT_SIZE,
    formFontSize: DEFAULT_FONT_SIZE,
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
      logoUrl: normalizeLogoUrl(parsed.logoUrl),
      logoHeight: normalizeLogoHeight(parsed.logoHeight, DEFAULT_LOGO_HEIGHT),
      showLogoOnPublic: parsed.showLogoOnPublic !== false,
      faviconUrl: normalizeFaviconUrl(parsed.faviconUrl),
      fontFamily: normalizeFontKey(parsed.fontFamily, DEFAULT_GLOBAL_FONT),
      formFontFamily: normalizeFontKey(parsed.formFontFamily, DEFAULT_FORM_FONT),
      fontSize: normalizeFontSize(parsed.fontSize, DEFAULT_FONT_SIZE),
      formFontSize: normalizeFontSize(parsed.formFontSize, DEFAULT_FONT_SIZE),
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
