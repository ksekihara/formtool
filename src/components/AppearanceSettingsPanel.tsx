import { useEffect, useMemo, useRef, useState, type FormEvent } from 'react';
import { ImagePlus, Globe, Search, Trash2, Type, X } from 'lucide-react';
import { api } from '../lib/api';
import {
  applyAppearanceToDocument,
  computeThemePalette,
  DEFAULT_FONT_SIZE,
  DEFAULT_FOOTER_TEXT,
  DEFAULT_FORM_FONT,
  DEFAULT_GLOBAL_FONT,
  DEFAULT_LOGO_HEIGHT,
  DEFAULT_PAGE_TITLE,
  DEFAULT_THEME_COLOR,
  ensureFontLoaded,
  ensureFontsBatchLoaded,
  FONT_CATEGORIES,
  FONT_OPTIONS,
  FONT_SIZE_PRESETS,
  getFontStack,
  isValidHexColor,
  MAX_FONT_SIZE,
  MAX_LOGO_HEIGHT,
  MIN_FONT_SIZE,
  MIN_LOGO_HEIGHT,
  normalizeFaviconUrl,
  normalizeFontKey,
  normalizeFontSize,
  normalizeLogoHeight,
  normalizeLogoUrl,
  THEME_COLOR_PRESETS,
  writeCachedAppearance,
  type FontCategoryKey,
} from '../lib/theme';
import type { AppearanceSettingsView, GlobalFontKey } from '../types/survey';

interface AppearanceSettingsPanelProps {
  active: boolean;
  token: string | null;
  onStatusUpdated?: (settings: AppearanceSettingsView) => void;
}

export function AppearanceSettingsPanel({
  active,
  token,
  onStatusUpdated,
}: AppearanceSettingsPanelProps) {
  const [pageTitle, setPageTitle] = useState(DEFAULT_PAGE_TITLE);
  const [footerText, setFooterText] = useState(DEFAULT_FOOTER_TEXT);
  const [logoUrl, setLogoUrl] = useState<string | null>(null);
  const [logoHeight, setLogoHeight] = useState<number>(DEFAULT_LOGO_HEIGHT);
  const [showLogoOnPublic, setShowLogoOnPublic] = useState<boolean>(true);
  const logoInputRef = useRef<HTMLInputElement | null>(null);
  const [faviconUrl, setFaviconUrl] = useState<string | null>(null);
  const faviconInputRef = useRef<HTMLInputElement | null>(null);
  const [themeColor, setThemeColor] = useState(DEFAULT_THEME_COLOR);
  const [hexInput, setHexInput] = useState(DEFAULT_THEME_COLOR);
  const [fontFamily, setFontFamily] = useState<GlobalFontKey>(DEFAULT_GLOBAL_FONT);
  const [formFontFamily, setFormFontFamily] = useState<GlobalFontKey>(DEFAULT_FORM_FONT);
  const [fontSize, setFontSize] = useState<number>(DEFAULT_FONT_SIZE);
  const [formFontSize, setFormFontSize] = useState<number>(DEFAULT_FONT_SIZE);

  // Visual font picker modal state
  const [pickerTarget, setPickerTarget] = useState<'global' | 'form' | null>(null);
  const [pickerCategory, setPickerCategory] = useState<FontCategoryKey | 'all'>('all');
  const [pickerSearch, setPickerSearch] = useState('');

  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  useEffect(() => {
    if (!active) return;
    let mounted = true;
    setLoading(true);
    setError(null);
    api
      .getAppearanceSettings(token)
      .then((res) => {
        if (!mounted) return;
        const nextTitle = res.settings.pageTitle || DEFAULT_PAGE_TITLE;
        const nextFooter =
          typeof res.settings.footerText === 'string'
            ? res.settings.footerText
            : DEFAULT_FOOTER_TEXT;
        const nextColor = isValidHexColor(res.settings.themeColor)
          ? res.settings.themeColor.toUpperCase()
          : DEFAULT_THEME_COLOR;
        const nextFont = normalizeFontKey(res.settings.fontFamily, DEFAULT_GLOBAL_FONT);
        const nextFormFont = normalizeFontKey(res.settings.formFontFamily, DEFAULT_FORM_FONT);
        const nextFontSize = normalizeFontSize(res.settings.fontSize, DEFAULT_FONT_SIZE);
        const nextFormFontSize = normalizeFontSize(res.settings.formFontSize, DEFAULT_FONT_SIZE);
        setPageTitle(nextTitle);
        setFooterText(nextFooter);
        setLogoUrl(normalizeLogoUrl(res.settings.logoUrl));
        setLogoHeight(normalizeLogoHeight(res.settings.logoHeight, DEFAULT_LOGO_HEIGHT));
        setShowLogoOnPublic(res.settings.showLogoOnPublic !== false);
        setFaviconUrl(normalizeFaviconUrl(res.settings.faviconUrl));
        setThemeColor(nextColor);
        setHexInput(nextColor);
        setFontFamily(nextFont);
        setFormFontFamily(nextFormFont);
        setFontSize(nextFontSize);
        setFormFontSize(nextFormFontSize);
        ensureFontLoaded(nextFont);
        ensureFontLoaded(nextFormFont);
      })
      .catch((err) => {
        if (!mounted) return;
        setError(err instanceof Error ? err.message : '表示設定の読み込みに失敗しました。');
      })
      .finally(() => {
        if (mounted) setLoading(false);
      });
    return () => {
      mounted = false;
    };
  }, [active, token]);

  // Lazy-load selected fonts so the live preview always displays them accurately
  useEffect(() => {
    ensureFontLoaded(fontFamily);
  }, [fontFamily]);

  useEffect(() => {
    ensureFontLoaded(formFontFamily);
  }, [formFontFamily]);

  const pickerFilteredFonts = useMemo(() => {
    const q = pickerSearch.trim().toLowerCase();
    return FONT_OPTIONS.filter((opt) => {
      if (pickerCategory !== 'all' && opt.category !== pickerCategory) return false;
      if (q) {
        const hay = `${opt.label} ${opt.description} ${opt.key}`.toLowerCase();
        return hay.includes(q);
      }
      return true;
    });
  }, [pickerCategory, pickerSearch]);

  // Load webfonts for fonts currently shown in the visual picker modal
  useEffect(() => {
    if (!pickerTarget) return;
    ensureFontsBatchLoaded(pickerFilteredFonts.map((f) => f.key));
  }, [pickerTarget, pickerFilteredFonts]);

  const handleSelectColor = (color: string) => {
    const normalized = color.trim().toUpperCase();
    setThemeColor(normalized);
    setHexInput(normalized);
    setNotice(null);
    setError(null);
  };

  const handleHexInputChange = (raw: string) => {
    setHexInput(raw);
    const trimmed = raw.trim();
    const withHash = trimmed.startsWith('#') ? trimmed : `#${trimmed}`;
    if (isValidHexColor(withHash)) {
      setThemeColor(withHash.toUpperCase());
      setError(null);
    }
  };

  const handleLogoFileChange = (file: File | null) => {
    if (!file) return;
    setError(null);
    setNotice(null);
    const okMime = /^image\/(png|jpe?g|webp|gif)$/i.test(file.type || '');
    if (!okMime) {
      setError('ロゴ画像はPNG / JPEG / WebP / GIF形式のみ設定できます（SVGは非対応）。');
      if (logoInputRef.current) logoInputRef.current.value = '';
      return;
    }
    if (file.size > 1_400_000) {
      setError('ロゴ画像は1.4MB以下のファイルを選択してください。');
      if (logoInputRef.current) logoInputRef.current.value = '';
      return;
    }
    const reader = new FileReader();
    reader.onload = () => {
      const dataUrl = typeof reader.result === 'string' ? reader.result : '';
      const safe = normalizeLogoUrl(dataUrl);
      if (!safe) {
        setError('画像の読み込みまたは形式検証に失敗しました。');
      } else {
        setLogoUrl(safe);
      }
      if (logoInputRef.current) logoInputRef.current.value = '';
    };
    reader.onerror = () => {
      setError('画像の読み込みに失敗しました。');
      if (logoInputRef.current) logoInputRef.current.value = '';
    };
    reader.readAsDataURL(file);
  };

  const handleFaviconFileChange = (file: File | null) => {
    if (!file) return;
    setError(null);
    setNotice(null);
    const lowerName = (file.name || '').toLowerCase();
    const isIcoExt = lowerName.endsWith('.ico');
    const isSvgExt = lowerName.endsWith('.svg') || /^image\/svg/i.test(file.type || '');
    if (isSvgExt) {
      setError('サイトアイコンはPNG / JPEG / WebP / GIF / ICO形式のみ設定できます（SVGは非対応）。');
      if (faviconInputRef.current) faviconInputRef.current.value = '';
      return;
    }
    const okMime =
      /^image\/(png|jpe?g|webp|gif|x-icon|vnd\.microsoft\.icon)$/i.test(file.type || '') ||
      (isIcoExt && (!file.type || /^application\/octet-stream$/i.test(file.type)));
    if (!okMime) {
      setError('サイトアイコンはPNG / JPEG / WebP / GIF / ICO形式のみ設定できます（SVGは非対応）。');
      if (faviconInputRef.current) faviconInputRef.current.value = '';
      return;
    }
    if (file.size > 512 * 1024) {
      setError('サイトアイコンは512KB以下のファイルを選択してください。');
      if (faviconInputRef.current) faviconInputRef.current.value = '';
      return;
    }
    const reader = new FileReader();
    reader.onload = () => {
      let dataUrl = typeof reader.result === 'string' ? reader.result : '';
      if (isIcoExt) {
        dataUrl = dataUrl.replace(
          /^data:(?:application\/octet-stream|);base64,/i,
          'data:image/x-icon;base64,'
        );
      }
      const safe = normalizeFaviconUrl(dataUrl);
      if (!safe) {
        setError('アイコン画像の読み込みまたは形式検証に失敗しました。');
      } else {
        setFaviconUrl(safe);
      }
      if (faviconInputRef.current) faviconInputRef.current.value = '';
    };
    reader.onerror = () => {
      setError('アイコン画像の読み込みに失敗しました。');
      if (faviconInputRef.current) faviconInputRef.current.value = '';
    };
    reader.readAsDataURL(file);
  };

  const handleResetDefaults = () => {
    setPageTitle(DEFAULT_PAGE_TITLE);
    setFooterText(DEFAULT_FOOTER_TEXT);
    setLogoUrl(null);
    setLogoHeight(DEFAULT_LOGO_HEIGHT);
    setFaviconUrl(null);
    setThemeColor(DEFAULT_THEME_COLOR);
    setHexInput(DEFAULT_THEME_COLOR);
    setFontFamily(DEFAULT_GLOBAL_FONT);
    setFormFontFamily(DEFAULT_FORM_FONT);
    setFontSize(DEFAULT_FONT_SIZE);
    setFormFontSize(DEFAULT_FONT_SIZE);
    setNotice(null);
    setError(null);
  };

  const handleSave = async (e: FormEvent) => {
    e.preventDefault();
    setError(null);
    setNotice(null);

    const trimmedTitle = pageTitle.trim();
    if (!trimmedTitle) {
      setError('ページタイトルを入力してください。');
      return;
    }
    if (trimmedTitle.length > 60) {
      setError('ページタイトルは60文字以内で入力してください。');
      return;
    }
    const trimmedFooter = footerText.trim();
    if (trimmedFooter.length > 160) {
      setError('フッターの内容は160文字以内で入力してください。');
      return;
    }
    const candidateHex = hexInput.trim().startsWith('#')
      ? hexInput.trim()
      : `#${hexInput.trim()}`;
    if (!isValidHexColor(candidateHex)) {
      setError('テーマカラーは #RRGGBB 形式の6桁カラーコードで入力してください。');
      return;
    }

    setSaving(true);
    try {
      const res = await api.saveAppearanceSettings(token, {
        pageTitle: trimmedTitle,
        themeColor: candidateHex.toUpperCase(),
        footerText: trimmedFooter,
        logoUrl,
        logoHeight,
        showLogoOnPublic,
        faviconUrl,
        fontFamily,
        formFontFamily,
        fontSize,
        formFontSize,
      });
      setPageTitle(res.settings.pageTitle);
      setFooterText(res.settings.footerText);
      setLogoUrl(normalizeLogoUrl(res.settings.logoUrl));
      setLogoHeight(normalizeLogoHeight(res.settings.logoHeight, DEFAULT_LOGO_HEIGHT));
      setShowLogoOnPublic(res.settings.showLogoOnPublic !== false);
      setFaviconUrl(normalizeFaviconUrl(res.settings.faviconUrl));
      setThemeColor(res.settings.themeColor);
      setHexInput(res.settings.themeColor);
      setFontFamily(normalizeFontKey(res.settings.fontFamily, DEFAULT_GLOBAL_FONT));
      setFormFontFamily(normalizeFontKey(res.settings.formFontFamily, DEFAULT_FORM_FONT));
      setFontSize(normalizeFontSize(res.settings.fontSize, DEFAULT_FONT_SIZE));
      setFormFontSize(normalizeFontSize(res.settings.formFontSize, DEFAULT_FONT_SIZE));
      applyAppearanceToDocument(res.settings);
      writeCachedAppearance(res.settings);
      onStatusUpdated?.(res.settings);
      setNotice('外観設定（サイトアイコン・ロゴ・タイトル・テーマ・フォント・文字サイズ・フッター）を保存し、画面全体に反映しました。');
    } catch (err) {
      setError(err instanceof Error ? err.message : '保存に失敗しました。');
    } finally {
      setSaving(false);
    }
  };

  const previewPalette = computeThemePalette(themeColor);
  const previewGlobalFont = getFontStack(fontFamily, DEFAULT_GLOBAL_FONT);
  const previewFormFont = getFontStack(formFontFamily, DEFAULT_FORM_FONT);
  const previewGlobalScale = fontSize / 100;
  const previewFormScale = formFontSize / 100;

  if (loading) {
    return (
      <div className="space-y-4">
        <div className="h-5 w-48 skeleton-glass" />
        <div className="h-10 w-full skeleton-glass" />
        <div className="h-24 w-full skeleton-glass" />
      </div>
    );
  }

  return (
    <form onSubmit={handleSave} className="space-y-6">
      <div className="pb-2.5 border-b border-[#C4D0CA] flex flex-wrap items-center justify-between gap-2">
        <h2 className="text-[15px] font-bold text-[#222222]">
          <span>外観・テーマ・フォント・文字サイズ設定</span>
        </h2>
        <button
          type="button"
          onClick={handleResetDefaults}
          className="h-8 px-2.5 rounded-[3px] text-[12px] font-semibold text-[#222222] bg-white border border-[#9FB0A8] hover:bg-[#F2F6F4] cursor-pointer"
        >
          初期値に戻す
        </button>
      </div>

      {error && (
        <div
          role="alert"
          className="px-3.5 py-2.5 border border-[#C83232] bg-white text-[13px] font-bold text-[#B02020] rounded-[3px]"
        >
          {error}
        </div>
      )}

      {notice && (
        <div
          role="status"
          className="px-3.5 py-2.5 border border-[var(--brand)] bg-[var(--brand-tint)] text-[13px] font-bold text-[var(--brand)] rounded-[3px]"
        >
          {notice}
        </div>
      )}

      {/* Page Title */}
      <div className="space-y-2">
        <label
          htmlFor="appearance-page-title"
          className="block text-[13px] font-bold text-[#222222]"
        >
          ページタイトル（左上ヘッダー・ブラウザタブ名）
        </label>
        <input
          id="appearance-page-title"
          type="text"
          maxLength={60}
          value={pageTitle}
          onChange={(e) => {
            setPageTitle(e.target.value);
            setNotice(null);
          }}
          placeholder={DEFAULT_PAGE_TITLE}
          className="glass-input w-full max-w-lg h-10 px-3 text-[14px] text-[#222222]"
        />
        <p className="text-[12px] text-[#666666]">
          管理画面・公開回答フォーム・ブラウザのタブ名に共通で反映されます（最大60文字）。
        </p>
      </div>

      {/* Header Logo */}
      <div className="space-y-2.5 pt-2 border-t border-[#DCE3DF]">
        <div className="text-[13px] font-bold text-[#222222]">
          ヘッダーロゴ
        </div>
        <input
          ref={logoInputRef}
          type="file"
          accept="image/png,image/jpeg,image/webp,image/gif"
          className="hidden"
          onChange={(e) => handleLogoFileChange(e.target.files?.[0] ?? null)}
        />
        <div className="flex flex-wrap items-center gap-3">
          {logoUrl ? (
            <div className="h-14 px-3 border border-[#C4D0CA] rounded-[3px] bg-white inline-flex items-center justify-center min-w-[80px] max-w-[240px]">
              <img
                src={logoUrl}
                alt="ヘッダーロゴプレビュー"
                style={{ height: `${logoHeight}px` }}
                className="w-auto max-w-full object-contain"
              />
            </div>
          ) : (
            <div className="h-14 px-4 border border-dashed border-[#C4D0CA] rounded-[3px] bg-[#F8FAF9] inline-flex items-center text-[12px] text-[#666666]">
              ロゴ未設定
            </div>
          )}

          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={() => logoInputRef.current?.click()}
              className="h-9 px-3 rounded-[3px] border border-[#9FB0A8] bg-white hover:bg-[#F2F6F4] text-[12.5px] font-semibold text-[#222222] inline-flex items-center gap-1.5 cursor-pointer"
            >
              <ImagePlus className="w-4 h-4" />
              <span>{logoUrl ? 'ロゴを変更' : 'ロゴ画像を選択'}</span>
            </button>
            {logoUrl && (
              <button
                type="button"
                onClick={() => {
                  setLogoUrl(null);
                  setNotice(null);
                }}
                className="h-9 px-3 rounded-[3px] border border-[#E5B8B8] bg-white hover:bg-[#FDF2F2] text-[12.5px] font-semibold text-[#A82020] inline-flex items-center gap-1.5 cursor-pointer"
              >
                <Trash2 className="w-3.5 h-3.5" />
                <span>削除</span>
              </button>
            )}
          </div>
        </div>

        {logoUrl && (
          <div className="space-y-3">
            <div className="max-w-sm space-y-1">
              <div className="flex items-center justify-between text-[12px]">
                <label htmlFor="appearance-logo-height" className="font-semibold text-[#222222]">
                  ロゴの高さ
                </label>
                <span className="font-bold text-[var(--brand)] tabular-nums">{logoHeight}px</span>
              </div>
              <input
                id="appearance-logo-height"
                type="range"
                min={MIN_LOGO_HEIGHT}
                max={MAX_LOGO_HEIGHT}
                step={2}
                value={logoHeight}
                onChange={(e) => {
                  setLogoHeight(normalizeLogoHeight(e.target.value, DEFAULT_LOGO_HEIGHT));
                  setNotice(null);
                }}
                className="w-full accent-[var(--brand)] cursor-pointer"
              />
            </div>

            <label className="inline-flex items-center gap-2 text-[12.5px] font-semibold text-[#222222] cursor-pointer select-none">
              <input
                type="checkbox"
                checked={showLogoOnPublic}
                onChange={(e) => {
                  setShowLogoOnPublic(e.target.checked);
                  setNotice(null);
                }}
                className="w-4 h-4 accent-[var(--brand)] cursor-pointer"
              />
              <span>外部ページ（公開フォーム・共有ページ等）にもロゴを表示する</span>
            </label>
          </div>
        )}
        <p className="text-[12px] text-[#666666]">
          PNG / JPEG / WebP / GIF（最大1.4MB）。外部ページへの表示をオフにすると、管理画面のヘッダーのみに表示されます。
        </p>
      </div>

      {/* Site Icon / Favicon */}
      <div className="space-y-2.5 pt-2 border-t border-[#DCE3DF]">
        <div className="text-[13px] font-bold text-[#222222]">
          サイトアイコン（ファビコン）
        </div>
        <input
          ref={faviconInputRef}
          type="file"
          accept="image/png,image/jpeg,image/webp,image/gif,image/x-icon,image/vnd.microsoft.icon,.ico"
          className="hidden"
          onChange={(e) => handleFaviconFileChange(e.target.files?.[0] ?? null)}
        />
        <div className="flex flex-wrap items-center gap-3">
          {faviconUrl ? (
            <div className="h-12 w-12 border border-[#C4D0CA] rounded-[3px] bg-white inline-flex items-center justify-center shrink-0 p-1">
              <img
                src={faviconUrl}
                alt="サイトアイコンプレビュー"
                className="w-8 h-8 object-contain"
              />
            </div>
          ) : (
            <div className="h-12 w-12 border border-dashed border-[#C4D0CA] rounded-[3px] bg-[#F8FAF9] inline-flex items-center justify-center shrink-0 text-[#888888]">
              <Globe className="w-5 h-5" />
            </div>
          )}

          {/* Compact browser tab mockup */}
          <div className="h-10 max-w-[260px] px-3 rounded-t-[6px] border border-[#C4D0CA] border-b-0 bg-[#F2F6F4] inline-flex items-center gap-2 min-w-0">
            {faviconUrl ? (
              <img
                src={faviconUrl}
                alt=""
                aria-hidden="true"
                className="w-4 h-4 object-contain shrink-0"
              />
            ) : (
              <Globe aria-hidden="true" className="w-4 h-4 text-[#888888] shrink-0" />
            )}
            <span className="text-[12px] font-semibold text-[#222222] truncate">
              {pageTitle.trim() || DEFAULT_PAGE_TITLE}
            </span>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={() => faviconInputRef.current?.click()}
              className="h-9 px-3 rounded-[3px] border border-[#9FB0A8] bg-white hover:bg-[#F2F6F4] text-[12.5px] font-semibold text-[#222222] inline-flex items-center gap-1.5 cursor-pointer"
            >
              <ImagePlus className="w-4 h-4" />
              <span>{faviconUrl ? 'アイコンを変更' : 'アイコン画像を選択'}</span>
            </button>
            {faviconUrl && (
              <button
                type="button"
                onClick={() => {
                  setFaviconUrl(null);
                  setNotice(null);
                }}
                className="h-9 px-3 rounded-[3px] border border-[#E5B8B8] bg-white hover:bg-[#FDF2F2] text-[12.5px] font-semibold text-[#A82020] inline-flex items-center gap-1.5 cursor-pointer"
              >
                <Trash2 className="w-3.5 h-3.5" />
                <span>削除</span>
              </button>
            )}
          </div>
        </div>
        <p className="text-[12px] text-[#666666]">
          PNG / JPEG / WebP / GIF / ICO（最大512KB・SVG不可）。正方形の画像（128×128px以上推奨）がブラウザのタブ・ブックマーク・ホーム画面にきれいに表示されます。
        </p>
      </div>

      {/* Footer Text */}
      <div className="space-y-2">
        <label
          htmlFor="appearance-footer-text"
          className="block text-[13px] font-bold text-[#222222]"
        >
          フッターの内容
        </label>
        <input
          id="appearance-footer-text"
          type="text"
          maxLength={160}
          value={footerText}
          onChange={(e) => {
            setFooterText(e.target.value);
            setNotice(null);
          }}
          placeholder={DEFAULT_FOOTER_TEXT}
          className="glass-input w-full max-w-lg h-10 px-3 text-[14px] text-[#222222]"
        />
        <p className="text-[12px] text-[#666666]">
          管理画面および公開ページの最下部に表示されます（最大160文字）。空欄にするとフッターを非表示にします。
        </p>
      </div>

      {/* Fonts (52 curated options + visual preview gallery) */}
      <div className="space-y-3 pt-2 border-t border-[#DCE3DF]">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="text-[13px] font-bold text-[#222222]">
            フォント設定（全{FONT_OPTIONS.length}種類）
          </div>
          <button
            type="button"
            onClick={() => {
              setFormFontFamily(fontFamily);
              setFormFontSize(fontSize);
              setNotice(null);
            }}
            className="h-8 px-2.5 rounded-[3px] text-[12px] font-semibold text-[#222222] bg-white border border-[#9FB0A8] hover:bg-[#F2F6F4] cursor-pointer"
          >
            フォームも全体と同じにする
          </button>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
          {/* Global Font */}
          <div className="space-y-1.5">
            <div className="flex items-center justify-between gap-2">
              <label
                htmlFor="appearance-global-font"
                className="text-[12px] font-bold text-[#222222]"
              >
                全体のフォント（管理画面・共通）
              </label>
              <button
                type="button"
                onClick={() => {
                  setPickerCategory('all');
                  setPickerSearch('');
                  setPickerTarget('global');
                }}
                className="text-[11px] font-bold text-[var(--brand)] hover:underline inline-flex items-center gap-1 cursor-pointer"
              >
                <Type className="w-3.5 h-3.5" />
                一覧で見比べる
              </button>
            </div>
            <select
              id="appearance-global-font"
              value={fontFamily}
              onChange={(e) => {
                setFontFamily(normalizeFontKey(e.target.value, DEFAULT_GLOBAL_FONT));
                setNotice(null);
              }}
              className="glass-input w-full h-10 px-3 text-[13px] text-[#222222] bg-white"
            >
              {FONT_CATEGORIES.map((cat) => (
                <optgroup key={cat.key} label={cat.label}>
                  {FONT_OPTIONS.filter((opt) => opt.category === cat.key).map((opt) => (
                    <option key={opt.key} value={opt.key}>
                      {opt.label}
                    </option>
                  ))}
                </optgroup>
              ))}
            </select>
            <p className="text-[11px] text-[#666666]">
              {FONT_OPTIONS.find((opt) => opt.key === fontFamily)?.description}
            </p>
          </div>

          {/* Form Font */}
          <div className="space-y-1.5">
            <div className="flex items-center justify-between gap-2">
              <label
                htmlFor="appearance-form-font"
                className="text-[12px] font-bold text-[#222222]"
              >
                公開フォームのフォント
              </label>
              <button
                type="button"
                onClick={() => {
                  setPickerCategory('all');
                  setPickerSearch('');
                  setPickerTarget('form');
                }}
                className="text-[11px] font-bold text-[var(--brand)] hover:underline inline-flex items-center gap-1 cursor-pointer"
              >
                <Type className="w-3.5 h-3.5" />
                一覧で見比べる
              </button>
            </div>
            <select
              id="appearance-form-font"
              value={formFontFamily}
              onChange={(e) => {
                setFormFontFamily(normalizeFontKey(e.target.value, DEFAULT_FORM_FONT));
                setNotice(null);
              }}
              className="glass-input w-full h-10 px-3 text-[13px] text-[#222222] bg-white"
            >
              {FONT_CATEGORIES.map((cat) => (
                <optgroup key={cat.key} label={cat.label}>
                  {FONT_OPTIONS.filter((opt) => opt.category === cat.key).map((opt) => (
                    <option key={opt.key} value={opt.key}>
                      {opt.label}
                    </option>
                  ))}
                </optgroup>
              ))}
            </select>
            <p className="text-[11px] text-[#666666]">
              {FONT_OPTIONS.find((opt) => opt.key === formFontFamily)?.description}
            </p>
          </div>
        </div>
      </div>

      {/* Font Size Controls */}
      <div className="space-y-3 pt-2 border-t border-[#DCE3DF]">
        <div className="text-[13px] font-bold text-[#222222]">
          文字の大きさ（{MIN_FONT_SIZE}% 〜 {MAX_FONT_SIZE}%）
        </div>

        <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
          {/* Global Font Size */}
          <div className="p-3.5 border border-[#C4D0CA] rounded-[3px] bg-white space-y-2.5">
            <div className="flex items-center justify-between gap-2">
              <label
                htmlFor="appearance-global-font-size"
                className="text-[12px] font-bold text-[#222222]"
              >
                全体の文字サイズ（管理画面）
              </label>
              <span className="text-[13px] font-bold text-[var(--brand)] tabular-nums">
                {fontSize}%
              </span>
            </div>
            <input
              id="appearance-global-font-size"
              type="range"
              min={MIN_FONT_SIZE}
              max={MAX_FONT_SIZE}
              step={5}
              value={fontSize}
              onChange={(e) => {
                setFontSize(normalizeFontSize(e.target.value, DEFAULT_FONT_SIZE));
                setNotice(null);
              }}
              className="w-full accent-[var(--brand)] cursor-pointer"
            />
            <div className="flex flex-wrap gap-1.5">
              {FONT_SIZE_PRESETS.map((preset) => (
                <button
                  key={preset.value}
                  type="button"
                  onClick={() => {
                    setFontSize(preset.value);
                    setNotice(null);
                  }}
                  className={`h-7 px-2 rounded-[3px] border text-[11px] font-semibold cursor-pointer ${
                    fontSize === preset.value
                      ? 'border-[var(--brand)] bg-[var(--brand)] text-white'
                      : 'border-[#C4D0CA] bg-white text-[#222222] hover:bg-[#F2F6F4]'
                  }`}
                >
                  {preset.label}
                </button>
              ))}
            </div>
          </div>

          {/* Form Font Size */}
          <div className="p-3.5 border border-[#C4D0CA] rounded-[3px] bg-white space-y-2.5">
            <div className="flex items-center justify-between gap-2">
              <label
                htmlFor="appearance-form-font-size"
                className="text-[12px] font-bold text-[#222222]"
              >
                公開フォームの文字サイズ
              </label>
              <span className="text-[13px] font-bold text-[var(--brand)] tabular-nums">
                {formFontSize}%
              </span>
            </div>
            <input
              id="appearance-form-font-size"
              type="range"
              min={MIN_FONT_SIZE}
              max={MAX_FONT_SIZE}
              step={5}
              value={formFontSize}
              onChange={(e) => {
                setFormFontSize(normalizeFontSize(e.target.value, DEFAULT_FONT_SIZE));
                setNotice(null);
              }}
              className="w-full accent-[var(--brand)] cursor-pointer"
            />
            <div className="flex flex-wrap gap-1.5">
              {FONT_SIZE_PRESETS.map((preset) => (
                <button
                  key={preset.value}
                  type="button"
                  onClick={() => {
                    setFormFontSize(preset.value);
                    setNotice(null);
                  }}
                  className={`h-7 px-2 rounded-[3px] border text-[11px] font-semibold cursor-pointer ${
                    formFontSize === preset.value
                      ? 'border-[var(--brand)] bg-[var(--brand)] text-white'
                      : 'border-[#C4D0CA] bg-white text-[#222222] hover:bg-[#F2F6F4]'
                  }`}
                >
                  {preset.label}
                </button>
              ))}
            </div>
          </div>
        </div>
        <p className="text-[12px] text-[#666666]">
          保存すると画面全体の文字サイズに反映されます（スマホの入力欄は誤拡大防止のため最小16pxを維持します）。
        </p>
      </div>

      {/* Theme Color */}
      <div className="space-y-3 pt-2 border-t border-[#DCE3DF]">
        <div className="text-[13px] font-bold text-[#222222]">
          テーマカラー（システム全体・標準色）
        </div>

        <div className="grid grid-cols-2 sm:grid-cols-3 gap-2.5">
          {THEME_COLOR_PRESETS.map((preset) => {
            const selected = themeColor.toUpperCase() === preset.color.toUpperCase();
            return (
              <button
                key={preset.color}
                type="button"
                onClick={() => handleSelectColor(preset.color)}
                className={`h-10 px-3 rounded-[3px] border text-left flex items-center gap-2.5 text-[12px] font-semibold cursor-pointer transition-colors ${
                  selected
                    ? 'border-[#222222] bg-[#F4F6F5] text-[#222222]'
                    : 'border-[#C4D0CA] bg-white text-[#444444] hover:bg-[#F8FAF9]'
                }`}
              >
                <span
                  aria-hidden="true"
                  className="w-5 h-5 rounded-[3px] border border-black/15 shrink-0 inline-flex items-center justify-center text-[11px] font-bold text-white"
                  style={{ backgroundColor: preset.color }}
                >
                  {selected ? '✓' : ''}
                </span>
                <span className="truncate">{preset.label}</span>
              </button>
            );
          })}
        </div>

        <div className="flex flex-wrap items-center gap-3 pt-1">
          <label
            htmlFor="appearance-color-picker"
            className="text-[12px] font-semibold text-[#222222]"
          >
            カスタムカラー指定:
          </label>
          <input
            id="appearance-color-picker"
            type="color"
            value={isValidHexColor(themeColor) ? themeColor : DEFAULT_THEME_COLOR}
            onChange={(e) => handleSelectColor(e.target.value)}
            className="h-9 w-12 p-0.5 rounded-[3px] border border-[#9FB0A8] bg-white cursor-pointer"
          />
          <input
            aria-label="テーマカラーのカラーコード"
            type="text"
            maxLength={7}
            value={hexInput}
            onChange={(e) => handleHexInputChange(e.target.value)}
            placeholder="#004B34"
            className="glass-input w-28 h-9 px-2.5 font-mono text-[13px] text-[#222222]"
          />
        </div>
        <p className="text-[12px] text-[#666666]">
          各フォームの編集画面で個別のテーマカラーを設定している場合は、そのフォームの読み込み画面・回答画面では個別色が優先されます。
        </p>
      </div>

      {/* Live Preview */}
      <div className="space-y-2">
        <div className="text-[13px] font-bold text-[#222222]">
          表示プレビュー（フォント・文字サイズを即時確認）
        </div>
        <div
          className="border border-[#B8C6BF] rounded-[3px] overflow-hidden bg-white"
          style={{ fontFamily: previewGlobalFont }}
        >
          <div className="h-11 px-4 border-b border-[#C4D0CA] bg-white flex items-center justify-between gap-3">
            <div className="min-w-0 flex items-center gap-2">
              {logoUrl && (
                <img
                  src={logoUrl}
                  alt={pageTitle.trim() || DEFAULT_PAGE_TITLE}
                  style={{ height: `${Math.min(logoHeight, 34)}px` }}
                  className="w-auto max-w-[120px] object-contain shrink-0"
                />
              )}
              <span
                className="font-bold text-[#1A2B24] truncate"
                style={{ fontSize: `${Math.round(14 * previewGlobalScale)}px` }}
              >
                {pageTitle.trim() || DEFAULT_PAGE_TITLE}
              </span>
            </div>
            <span
              className="h-8 px-3 rounded-[3px] font-bold text-white inline-flex items-center shrink-0"
              style={{
                backgroundColor: previewPalette.brand,
                fontSize: `${Math.round(11 * previewGlobalScale)}px`,
              }}
            >
              システム設定
            </span>
          </div>
          <div className="flex min-h-[120px]">
            <div
              className="w-36 shrink-0 p-2.5 text-white space-y-1 hidden sm:block"
              style={{
                backgroundColor: previewPalette.brand,
                fontSize: `${Math.round(11 * previewGlobalScale)}px`,
              }}
            >
              <div
                className="px-2 py-1.5 font-bold"
                style={{ backgroundColor: previewPalette.active }}
              >
                フォーム・決済一覧
              </div>
              <div className="px-2 py-1 opacity-90">新規アンケート</div>
              <div className="px-2 py-1 opacity-90">各種設定</div>
            </div>
            <div className="flex-1 min-w-0 p-3.5 space-y-2.5">
              <div
                className="font-bold text-[#222222] pl-2"
                style={{
                  borderLeft: `4px solid ${previewPalette.brand}`,
                  fontSize: `${Math.round(14 * previewGlobalScale)}px`,
                }}
              >
                フォーム・決済管理（全体フォント / {fontSize}%）
              </div>
              <div
                className="px-2.5 py-2 border border-[#C4D0CA] rounded-[3px] bg-white space-y-1"
                style={{ fontFamily: previewFormFont }}
              >
                <div
                  className="font-bold text-[#222222]"
                  style={{ fontSize: `${Math.round(13 * previewFormScale)}px` }}
                >
                  公開フォームの表示サンプル（フォームフォント / {formFontSize}%）
                </div>
                <div
                  className="text-[#222222]"
                  style={{ fontSize: `${Math.round(12 * previewFormScale)}px` }}
                >
                  ご回答ありがとうございます。0123456789 / ¥12,000 / ABCabc
                </div>
              </div>
              <div className="flex flex-wrap items-center gap-2">
                <span
                  className="h-8 px-3 rounded-[3px] font-bold text-white inline-flex items-center"
                  style={{
                    backgroundColor: previewPalette.brand,
                    fontSize: `${Math.round(11 * previewGlobalScale)}px`,
                  }}
                >
                  新規アンケート作成
                </span>
                <span
                  className="font-bold underline"
                  style={{
                    color: previewPalette.link,
                    fontSize: `${Math.round(12 * previewGlobalScale)}px`,
                  }}
                >
                  サンプルフォーム名
                </span>
              </div>
            </div>
          </div>
          {footerText.trim() && (
            <div
              className="border-t border-[#D1DAD5] bg-white py-2 px-4 text-center text-[#222222] truncate"
              style={{ fontSize: `${Math.round(11 * previewGlobalScale)}px` }}
            >
              {footerText.trim()}
            </div>
          )}
        </div>
      </div>

      <div className="pt-3 border-t border-[#DCE3DF] flex items-center justify-end gap-2">
        <button
          type="submit"
          disabled={saving}
          className="h-10 px-6 rounded-[3px] text-[13px] font-bold text-white bg-[var(--brand)] hover:bg-[var(--brand-dark)] disabled:opacity-60 cursor-pointer transition-colors"
        >
          {saving ? '保存中...' : '設定を保存して反映'}
        </button>
      </div>

      {/* Visual Font Gallery Picker Modal */}
      {pickerTarget && (
        <div
          role="dialog"
          aria-modal="true"
          aria-label="フォント一覧から選択"
          className="fixed inset-0 z-50 bg-black/45 flex items-center justify-center sm:p-4"
          onMouseDown={(e) => {
            if (e.target === e.currentTarget) setPickerTarget(null);
          }}
        >
          <div className="w-full h-dvh sm:h-auto sm:max-w-4xl sm:max-h-[88dvh] bg-white sm:border border-[#9FB0A8] sm:rounded-[3px] flex flex-col overflow-hidden">
            <div className="shrink-0 h-12 px-4 border-b border-[#C4D0CA] flex items-center justify-between gap-2 bg-white">
              <div className="text-[14px] font-bold text-[#222222] truncate">
                {pickerTarget === 'global'
                  ? `全体のフォントを選択（全${FONT_OPTIONS.length}種）`
                  : `公開フォームのフォントを選択（全${FONT_OPTIONS.length}種）`}
              </div>
              <button
                type="button"
                onClick={() => setPickerTarget(null)}
                className="h-9 w-9 inline-flex items-center justify-center rounded-[3px] hover:bg-[#F5F6F6] text-[#222222] cursor-pointer"
                aria-label="閉じる"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            {/* Filters */}
            <div className="shrink-0 p-3 border-b border-[#DCE3DF] bg-[#F8FAF9] space-y-2.5">
              <div className="relative">
                <Search className="w-3.5 h-3.5 text-[#666666] absolute left-2.5 top-1/2 -translate-y-1/2 pointer-events-none" />
                <input
                  type="text"
                  value={pickerSearch}
                  onChange={(e) => setPickerSearch(e.target.value)}
                  placeholder="フォント名や特徴で検索（例: 丸 / 明朝 / 筆 / ポップ）"
                  className="glass-input w-full h-9 pl-8 pr-7 text-[13px] text-[#222222]"
                />
                {pickerSearch && (
                  <button
                    type="button"
                    onClick={() => setPickerSearch('')}
                    aria-label="検索をクリア"
                    className="absolute right-2 top-1/2 -translate-y-1/2 text-[#666666] cursor-pointer px-1"
                  >
                    ×
                  </button>
                )}
              </div>
              <div className="flex flex-wrap gap-1.5">
                <button
                  type="button"
                  onClick={() => setPickerCategory('all')}
                  className={`h-8 px-2.5 rounded-[3px] border text-[12px] font-bold cursor-pointer ${
                    pickerCategory === 'all'
                      ? 'border-[var(--brand)] bg-[var(--brand)] text-white'
                      : 'border-[#C4D0CA] bg-white text-[#222222] hover:bg-[#EEF2F0]'
                  }`}
                >
                  すべて ({FONT_OPTIONS.length})
                </button>
                {FONT_CATEGORIES.map((cat) => {
                  const count = FONT_OPTIONS.filter((o) => o.category === cat.key).length;
                  const selected = pickerCategory === cat.key;
                  return (
                    <button
                      key={cat.key}
                      type="button"
                      onClick={() => setPickerCategory(cat.key)}
                      className={`h-8 px-2.5 rounded-[3px] border text-[12px] font-bold cursor-pointer ${
                        selected
                          ? 'border-[var(--brand)] bg-[var(--brand)] text-white'
                          : 'border-[#C4D0CA] bg-white text-[#222222] hover:bg-[#EEF2F0]'
                      }`}
                    >
                      {cat.label} ({count})
                    </button>
                  );
                })}
              </div>
            </div>

            {/* Font Cards Grid */}
            <div className="flex-1 min-h-0 overflow-y-auto p-3 sm:p-4 bg-white">
              {pickerFilteredFonts.length === 0 ? (
                <div className="py-12 text-center text-[13px] text-[#666666]">
                  該当するフォントが見つかりませんでした。
                </div>
              ) : (
                <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2.5">
                  {pickerFilteredFonts.map((opt) => {
                    const currentSelected =
                      pickerTarget === 'global'
                        ? fontFamily === opt.key
                        : formFontFamily === opt.key;
                    return (
                      <button
                        key={opt.key}
                        type="button"
                        onClick={() => {
                          ensureFontLoaded(opt.key);
                          if (pickerTarget === 'global') setFontFamily(opt.key);
                          else setFormFontFamily(opt.key);
                          setNotice(null);
                          setPickerTarget(null);
                        }}
                        className={`text-left p-3 rounded-[3px] border transition-colors cursor-pointer space-y-1.5 ${
                          currentSelected
                            ? 'border-[var(--brand)] bg-[var(--brand-tint)]'
                            : 'border-[#C4D0CA] bg-white hover:border-[var(--brand)] hover:bg-[#F8FAF9]'
                        }`}
                      >
                        <div className="flex items-center justify-between gap-2">
                          <span className="text-[11px] font-bold text-[#222222] truncate">
                            {opt.label}
                          </span>
                          {currentSelected && (
                            <span className="text-[10px] font-bold px-1.5 py-0.5 rounded-[3px] bg-[var(--brand)] text-white shrink-0">
                              選択中
                            </span>
                          )}
                        </div>
                        <div
                          className="text-[18px] leading-snug text-[#222222] truncate"
                          style={{ fontFamily: opt.stack }}
                        >
                          あいうえお 集計123
                        </div>
                        <div
                          className="text-[12px] text-[#222222] truncate"
                          style={{ fontFamily: opt.stack }}
                        >
                          関原賢樹　ご回答ありがとうございます。
                        </div>
                        <div className="text-[10px] text-[#666666] truncate">
                          {opt.description}
                        </div>
                      </button>
                    );
                  })}
                </div>
              )}
            </div>
          </div>
        </div>
      )}
    </form>
  );
}
