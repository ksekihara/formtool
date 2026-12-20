import { useEffect, useMemo, useState, type CSSProperties } from 'react';
import {
  computeThemePalette,
  DEFAULT_THEME_COLOR,
  isValidHexColor,
  normalizeThemeColor,
} from '../lib/theme';
import type { PublicSurveyAvailability } from '../types/survey';
import { RespondentSurveyPage } from './RespondentSurveyPage';

interface SurveyPreviewModalProps {
  open: boolean;
  surveyTitle: string;
  previewData: PublicSurveyAvailability;
  themeColor?: string | null;
  onClose: () => void;
}

export function SurveyPreviewModal({
  open,
  surveyTitle,
  previewData,
  themeColor,
  onClose,
}: SurveyPreviewModalProps) {
  const [device, setDevice] = useState<'desktop' | 'mobile'>('desktop');

  useEffect(() => {
    if (!open) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKeyDown);
    const prevOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    return () => {
      window.removeEventListener('keydown', onKeyDown);
      document.body.style.overflow = prevOverflow;
    };
  }, [open, onClose]);

  const scopedThemeStyle = useMemo<CSSProperties>(() => {
    const custom = normalizeThemeColor(themeColor);
    const fallbackGlobal =
      typeof document !== 'undefined'
        ? getComputedStyle(document.documentElement).getPropertyValue('--brand').trim()
        : '';
    const baseHex = custom || (isValidHexColor(fallbackGlobal) ? fallbackGlobal : DEFAULT_THEME_COLOR);
    const palette = computeThemePalette(baseHex);
    return {
      ['--brand' as string]: palette.brand,
      ['--brand-dark' as string]: palette.dark,
      ['--brand-darker' as string]: palette.darker,
      ['--brand-deepest' as string]: palette.deepest,
      ['--brand-mid' as string]: palette.mid,
      ['--brand-active' as string]: palette.active,
      ['--brand-hover-item' as string]: palette.hoverItem,
      ['--brand-divider' as string]: palette.divider,
      ['--brand-link' as string]: palette.link,
      ['--brand-tint' as string]: palette.tint,
      ['--brand-tint-header' as string]: palette.tintHeader,
      ['--brand-tint-soft' as string]: palette.tintSoft,
      ['--brand-tint-hover' as string]: palette.tintHover,
      ['--brand-border-soft' as string]: palette.borderSoft,
      ['--brand-subtext' as string]: palette.subtext,
      ['--brand-focus' as string]: palette.focusRgba,
      ['--color-harp-navy' as string]: palette.brand,
      ['--color-harp-navy-hover' as string]: palette.dark,
      ['--color-harp-navy-deep' as string]: palette.darker,
      ['--color-harp-sky' as string]: palette.mid,
    };
  }, [themeColor, open]);

  if (!open) return null;

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label="フォームプレビュー"
      className="fixed inset-0 z-50 flex flex-col bg-[#F4F6F5]"
    >
      <header className="h-14 shrink-0 bg-white border-b border-[#C4D0CA] px-3 sm:px-4 flex items-center justify-between gap-3">
        <div className="min-w-0 flex items-center gap-2.5">
          <span className="px-2 py-0.5 rounded-[3px] border border-[#C4D0CA] bg-[#F4F6F5] text-[11px] font-bold text-[#222222] whitespace-nowrap shrink-0">
            プレビュー
          </span>
          <span className="text-[14px] font-bold text-[#1A2B24] truncate">
            {surveyTitle.trim() || '無題のフォーム'}
          </span>
          <span className="hidden xl:inline text-[12px] text-[#666666] whitespace-nowrap shrink-0">
            現在の編集内容を反映（送信・決済は実行されません）
          </span>
        </div>

        <div className="flex items-center gap-2 shrink-0">
          <div
            role="group"
            aria-label="表示サイズ切替"
            className="hidden sm:inline-flex border border-[#9FB0A8] rounded-[3px] overflow-hidden bg-white"
          >
            <button
              type="button"
              onClick={() => setDevice('desktop')}
              className={`h-9 px-3 text-[12px] font-bold cursor-pointer transition-colors whitespace-nowrap ${
                device === 'desktop'
                  ? 'bg-[var(--brand)] text-white'
                  : 'bg-white text-[#222222] hover:bg-[#F4F6F5]'
              }`}
            >
              PC
            </button>
            <button
              type="button"
              onClick={() => setDevice('mobile')}
              className={`h-9 px-3 text-[12px] font-bold border-l border-[#9FB0A8] cursor-pointer transition-colors whitespace-nowrap ${
                device === 'mobile'
                  ? 'bg-[var(--brand)] text-white'
                  : 'bg-white text-[#222222] hover:bg-[#F4F6F5]'
              }`}
            >
              スマホ
            </button>
          </div>

          <button
            type="button"
            onClick={onClose}
            className="h-9 px-3.5 rounded-[3px] border border-[#9FB0A8] bg-white hover:bg-[#F4F6F5] text-[12px] font-bold text-[#222222] cursor-pointer whitespace-nowrap"
          >
            閉じる
          </button>
        </div>
      </header>

      <div className="flex-1 overflow-y-auto font-form" style={scopedThemeStyle}>
        {device === 'mobile' ? (
          <div className="py-5 px-3 flex justify-center">
            <div className="w-[390px] max-w-full bg-[#F4F6F5] border border-[#C4D0CA] rounded-[3px] overflow-hidden">
              <div className="bg-white border-b border-[#C4D0CA] h-14 px-3 flex items-center">
                <span className="text-[14px] font-bold text-[#1A2B24] truncate">
                  {surveyTitle.trim() || '無題のフォーム'}
                </span>
              </div>
              <RespondentSurveyPage slug={previewData.survey.slug} previewData={previewData} />
            </div>
          </div>
        ) : (
          <div className="w-full min-h-full bg-[#F4F6F5]">
            <RespondentSurveyPage slug={previewData.survey.slug} previewData={previewData} />
          </div>
        )}
      </div>
    </div>
  );
}
