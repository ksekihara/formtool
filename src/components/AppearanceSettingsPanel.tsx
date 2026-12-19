import { useEffect, useState, type FormEvent } from 'react';
import { api } from '../lib/api';
import {
  applyAppearanceToDocument,
  computeThemePalette,
  DEFAULT_PAGE_TITLE,
  DEFAULT_THEME_COLOR,
  isValidHexColor,
  THEME_COLOR_PRESETS,
  writeCachedAppearance,
} from '../lib/theme';
import type { AppearanceSettingsView } from '../types/survey';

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
  const [themeColor, setThemeColor] = useState(DEFAULT_THEME_COLOR);
  const [hexInput, setHexInput] = useState(DEFAULT_THEME_COLOR);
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
        const nextColor = isValidHexColor(res.settings.themeColor)
          ? res.settings.themeColor.toUpperCase()
          : DEFAULT_THEME_COLOR;
        setPageTitle(nextTitle);
        setThemeColor(nextColor);
        setHexInput(nextColor);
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

  const handleResetDefaults = () => {
    setPageTitle(DEFAULT_PAGE_TITLE);
    setThemeColor(DEFAULT_THEME_COLOR);
    setHexInput(DEFAULT_THEME_COLOR);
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
      });
      setPageTitle(res.settings.pageTitle);
      setThemeColor(res.settings.themeColor);
      setHexInput(res.settings.themeColor);
      applyAppearanceToDocument(res.settings);
      writeCachedAppearance(res.settings);
      onStatusUpdated?.(res.settings);
      setNotice('ページタイトルとテーマカラーを保存し、画面全体に反映しました。');
    } catch (err) {
      setError(err instanceof Error ? err.message : '保存に失敗しました。');
    } finally {
      setSaving(false);
    }
  };

  const previewPalette = computeThemePalette(themeColor);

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
        <h2 className="text-[15px] font-bold text-[#222222] flex items-center gap-2">
          <span className="bank-section-marker" aria-hidden="true" />
          <span>テーマカラー・ページタイトル設定</span>
        </h2>
        <button
          type="button"
          onClick={handleResetDefaults}
          className="h-7 px-2.5 rounded-[2px] text-[12px] font-semibold text-[#222222] bg-white border border-[#9FB0A8] hover:bg-[#F2F6F4] cursor-pointer"
        >
          初期値に戻す
        </button>
      </div>

      {error && (
        <div
          role="alert"
          className="px-3.5 py-2.5 border border-[#C83232] bg-white text-[13px] font-bold text-[#B02020]"
        >
          {error}
        </div>
      )}

      {notice && (
        <div
          role="status"
          className="px-3.5 py-2.5 border border-[var(--brand)] bg-[var(--brand-tint)] text-[13px] font-bold text-[var(--brand)]"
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

      {/* Theme Color */}
      <div className="space-y-3">
        <div className="text-[13px] font-bold text-[#222222]">テーマカラー</div>

        <div className="grid grid-cols-2 sm:grid-cols-3 gap-2.5">
          {THEME_COLOR_PRESETS.map((preset) => {
            const selected = themeColor.toUpperCase() === preset.color.toUpperCase();
            return (
              <button
                key={preset.color}
                type="button"
                onClick={() => handleSelectColor(preset.color)}
                className={`h-10 px-3 rounded-[2px] border text-left flex items-center gap-2.5 text-[12px] font-semibold cursor-pointer transition-colors ${
                  selected
                    ? 'border-[#222222] bg-[#F4F6F5] text-[#222222]'
                    : 'border-[#C4D0CA] bg-white text-[#444444] hover:bg-[#F8FAF9]'
                }`}
              >
                <span
                  aria-hidden="true"
                  className="w-5 h-5 rounded-[2px] border border-black/15 shrink-0 inline-flex items-center justify-center text-[11px] font-bold text-white"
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
            className="text-[12px] font-semibold text-[#555555]"
          >
            カスタムカラー指定:
          </label>
          <input
            id="appearance-color-picker"
            type="color"
            value={isValidHexColor(themeColor) ? themeColor : DEFAULT_THEME_COLOR}
            onChange={(e) => handleSelectColor(e.target.value)}
            className="h-9 w-12 p-0.5 rounded-[2px] border border-[#9FB0A8] bg-white cursor-pointer"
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
      </div>

      {/* Live Preview */}
      <div className="space-y-2">
        <div className="text-[13px] font-bold text-[#222222]">表示プレビュー</div>
        <div className="border border-[#B8C6BF] rounded-[2px] overflow-hidden bg-white">
          <div className="h-11 px-4 border-b border-[#C4D0CA] bg-white flex items-center justify-between gap-3">
            <span className="text-[14px] font-bold text-[#1A2B24] truncate">
              {pageTitle.trim() || DEFAULT_PAGE_TITLE}
            </span>
            <span
              className="h-7 px-3 rounded-[2px] text-[11px] font-bold text-white inline-flex items-center shrink-0"
              style={{ backgroundColor: previewPalette.brand }}
            >
              システム設定
            </span>
          </div>
          <div className="flex min-h-[108px]">
            <div
              className="w-36 shrink-0 p-2.5 text-white space-y-1 text-[11px]"
              style={{ backgroundColor: previewPalette.brand }}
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
            <div className="flex-1 p-3.5 space-y-2.5">
              <div
                className="text-[14px] font-bold text-[#222222] pl-2"
                style={{ borderLeft: `4px solid ${previewPalette.brand}` }}
              >
                フォーム・決済管理
              </div>
              <div className="flex flex-wrap items-center gap-2">
                <span
                  className="h-8 px-3 rounded-[2px] text-[11px] font-bold text-white inline-flex items-center"
                  style={{ backgroundColor: previewPalette.brand }}
                >
                  新規アンケート作成
                </span>
                <span
                  className="text-[12px] font-bold underline"
                  style={{ color: previewPalette.link }}
                >
                  サンプルフォーム名
                </span>
              </div>
              <div
                className="px-2.5 py-1.5 text-[11px] font-bold text-[#222222] border border-[#C4D0CA]"
                style={{ backgroundColor: previewPalette.tintHeader }}
              >
                テーブル見出しサンプル
              </div>
            </div>
          </div>
        </div>
      </div>

      <div className="pt-3 border-t border-[#DCE3DF] flex items-center justify-end gap-2">
        <button
          type="submit"
          disabled={saving}
          className="h-10 px-6 rounded-[2px] text-[13px] font-bold text-white bg-[var(--brand)] hover:bg-[var(--brand-dark)] disabled:opacity-60 cursor-pointer transition-colors"
        >
          {saving ? '保存中...' : '設定を保存して反映'}
        </button>
      </div>
    </form>
  );
}
