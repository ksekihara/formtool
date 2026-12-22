import { useEffect, useState } from 'react';
import { Printer, RotateCcw, X } from 'lucide-react';
import {
  DEFAULT_PRINT_SETTINGS,
  type PaperSize,
  type PrintCopyLabel,
  type PrintMargins,
  type PrintSettings,
  useUiPreferences,
} from '../lib/uiPreferences';
import type { WorkspaceInvoiceRecord } from '../types/workspace';
import { WorkspaceInvoiceSheet } from './WorkspaceInvoiceSheet';

export type PrintContextKind = 'invoice' | 'receipt' | 'page' | 'calendar' | 'mail' | 'generic';

export interface OpenPrintPayload {
  kind: PrintContextKind;
  title?: string;
  invoice?: Omit<WorkspaceInvoiceRecord, 'shareToken' | 'shareEnabled'>;
}

const PRINT_DIALOG_EVENT = 'kikuform:open-print-dialog';
const DYNAMIC_STYLE_ID = 'kikuform-dynamic-print-style';

export function openPrintDialog(payload: OpenPrintPayload = { kind: 'generic' }) {
  if (typeof window === 'undefined') return;
  window.dispatchEvent(new CustomEvent<OpenPrintPayload>(PRINT_DIALOG_EVENT, { detail: payload }));
}

const MARGIN_MM: Record<PrintMargins, string> = {
  none: '0mm',
  narrow: '6mm',
  standard: '12mm',
  wide: '20mm',
};

const PAPER_SIZE_LABEL: Record<PaperSize, string> = {
  A4: 'A4 (210×297mm)',
  A5: 'A5 (148×210mm)',
  B5: 'B5 (182×257mm)',
  Letter: 'Letter',
};

const PAPER_RATIO: Record<PaperSize, { w: number; h: number }> = {
  A4: { w: 210, h: 297 },
  A5: { w: 148, h: 210 },
  B5: { w: 182, h: 257 },
  Letter: { w: 216, h: 279 },
};

export function executePrintWithSettings(settings: PrintSettings) {
  if (typeof document === 'undefined') return;

  const existing = document.getElementById(DYNAMIC_STYLE_ID);
  if (existing) existing.remove();

  const marginVal = MARGIN_MM[settings.margins] || '12mm';
  const zoomRatio = (settings.scale || 100) / 100;

  const styleEl = document.createElement('style');
  styleEl.id = DYNAMIC_STYLE_ID;
  styleEl.textContent = `
    @media print {
      @page {
        size: ${settings.paperSize} ${settings.orientation};
        margin: ${marginVal};
      }
      body {
        ${settings.colorMode === 'mono' ? 'filter: grayscale(100%);' : ''}
        ${zoomRatio !== 1 ? `zoom: ${zoomRatio};` : ''}
      }
      .print-only-header {
        display: ${settings.showHeaderFooter || settings.showDateStamp || settings.headerNote.trim() ? 'flex' : 'none'} !important;
      }
      .print-only-footer {
        display: ${settings.showHeaderFooter || settings.footerNote.trim() ? 'flex' : 'none'} !important;
      }
    }
  `;
  document.head.appendChild(styleEl);

  const cleanup = () => {
    window.removeEventListener('afterprint', cleanup);
    const el = document.getElementById(DYNAMIC_STYLE_ID);
    if (el) el.remove();
  };
  window.addEventListener('afterprint', cleanup);

  window.setTimeout(() => {
    window.print();
    window.setTimeout(cleanup, 1500);
  }, 60);
}

export function PrintDialogHost() {
  const [prefs, updatePrefs] = useUiPreferences();
  const [payload, setPayload] = useState<OpenPrintPayload | null>(null);
  const [localSettings, setLocalSettings] = useState<PrintSettings>(prefs.printSettings);

  useEffect(() => {
    const onOpen = (e: Event) => {
      const custom = e as CustomEvent<OpenPrintPayload>;
      setLocalSettings(prefs.printSettings);
      setPayload(custom.detail || { kind: 'generic' });
    };
    window.addEventListener(PRINT_DIALOG_EVENT, onOpen);
    return () => window.removeEventListener(PRINT_DIALOG_EVENT, onOpen);
  }, [prefs.printSettings]);

  useEffect(() => {
    if (!payload) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        setPayload(null);
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [payload]);

  if (!payload) return null;

  const isDoc = payload.kind === 'invoice' || payload.kind === 'receipt';

  const patch = (partial: Partial<PrintSettings>) => {
    setLocalSettings((prev) => {
      const next = { ...prev, ...partial };
      updatePrefs(() => ({ printSettings: next }));
      return next;
    });
  };

  const applyPreset = (preset: 'invoice_a4' | 'tight_one' | 'copy_mono' | 'b5_compact') => {
    if (preset === 'invoice_a4') {
      patch({
        paperSize: 'A4',
        orientation: 'portrait',
        margins: 'none',
        scale: 100,
        colorMode: 'color',
        copiesLabel: 'none',
        showSeal: true,
        showTaxBreakdown: true,
        showBankInfo: true,
        showNotes: true,
      });
    } else if (preset === 'tight_one') {
      patch({
        paperSize: 'A4',
        orientation: 'portrait',
        margins: 'narrow',
        scale: 90,
        colorMode: 'color',
      });
    } else if (preset === 'copy_mono') {
      patch({
        paperSize: 'A4',
        orientation: 'portrait',
        margins: 'standard',
        scale: 100,
        colorMode: 'mono',
        copiesLabel: 'copy',
      });
    } else if (preset === 'b5_compact') {
      patch({
        paperSize: 'B5',
        orientation: 'portrait',
        margins: 'narrow',
        scale: 95,
      });
    }
  };

  const handlePrint = () => {
    updatePrefs(() => ({ printSettings: localSettings }));
    const runSettings = { ...localSettings };
    setPayload(null);
    window.setTimeout(() => executePrintWithSettings(runSettings), 40);
  };

  const ratio = PAPER_RATIO[localSettings.paperSize];
  const isLandscape = localSettings.orientation === 'landscape';
  const previewW = isLandscape ? ratio.h : ratio.w;
  const previewH = isLandscape ? ratio.w : ratio.h;

  const heading =
    payload.title ||
    (payload.kind === 'invoice'
      ? '請求書の印刷設定'
      : payload.kind === 'receipt'
        ? '領収書の印刷設定'
        : payload.kind === 'page'
          ? 'ページの印刷設定'
          : payload.kind === 'calendar'
            ? 'カレンダーの印刷設定'
            : payload.kind === 'mail'
              ? 'メールの印刷設定'
              : '印刷メニュー');

  const todayStamp = (() => {
    const d = new Date();
    return `${d.getFullYear()}/${d.getMonth() + 1}/${d.getDate()}`;
  })();

  return (
    <>
      <div
        className="fixed inset-0 z-[110] bg-black/50 flex items-center justify-center p-3 sm:p-5 no-print"
        role="dialog"
        aria-modal="true"
        aria-labelledby="print-dialog-title"
        onMouseDown={(e) => {
          if (e.target === e.currentTarget) setPayload(null);
        }}
      >
        <div className="bg-white border border-[#9FB0A8] rounded-[4px] shadow-[0_16px_48px_rgba(0,0,0,0.22)] w-full max-w-5xl max-h-[92vh] flex flex-col overflow-hidden">
          {/* Header */}
          <div className="shrink-0 px-4 sm:px-5 py-3 bg-[var(--brand)] text-white flex items-center justify-between gap-3">
            <div className="flex items-center gap-2 min-w-0">
              <Printer className="w-4 h-4 shrink-0" />
              <h2 id="print-dialog-title" className="text-[15px] font-bold truncate">
                {heading}
              </h2>
            </div>
            <button
              type="button"
              onClick={() => setPayload(null)}
              aria-label="閉じる"
              className="h-8 w-8 rounded-full hover:bg-white/15 inline-flex items-center justify-center cursor-pointer shrink-0"
            >
              <X className="w-4 h-4" />
            </button>
          </div>

          {/* Body */}
          <div className="flex-1 min-h-0 grid grid-cols-1 lg:grid-cols-[360px_1fr] overflow-hidden">
            {/* Left Settings Column */}
            <div className="border-b lg:border-b-0 lg:border-r border-[#DCE3DF] overflow-y-auto p-4 space-y-4 text-[12.5px] bg-white">
              {/* Quick Presets */}
              <div className="space-y-1.5">
                <div className="text-[11px] font-bold text-[#555555]">クイックプリセット</div>
                <div className="grid grid-cols-2 gap-1.5">
                  <button
                    type="button"
                    onClick={() => applyPreset('invoice_a4')}
                    className="h-8 px-2 rounded-[3px] border border-[#C4D0CA] hover:border-[var(--brand)] hover:bg-[var(--brand-tint-soft)] text-[11.5px] font-semibold text-[#222222] cursor-pointer"
                  >
                    A4 標準（書類向け）
                  </button>
                  <button
                    type="button"
                    onClick={() => applyPreset('tight_one')}
                    className="h-8 px-2 rounded-[3px] border border-[#C4D0CA] hover:border-[var(--brand)] hover:bg-[var(--brand-tint-soft)] text-[11.5px] font-semibold text-[#222222] cursor-pointer"
                  >
                    A4 1枚収め
                  </button>
                  <button
                    type="button"
                    onClick={() => applyPreset('copy_mono')}
                    className="h-8 px-2 rounded-[3px] border border-[#C4D0CA] hover:border-[var(--brand)] hover:bg-[var(--brand-tint-soft)] text-[11.5px] font-semibold text-[#222222] cursor-pointer"
                  >
                    控え用モノクロ
                  </button>
                  <button
                    type="button"
                    onClick={() => applyPreset('b5_compact')}
                    className="h-8 px-2 rounded-[3px] border border-[#C4D0CA] hover:border-[var(--brand)] hover:bg-[var(--brand-tint-soft)] text-[11.5px] font-semibold text-[#222222] cursor-pointer"
                  >
                    B5 コンパクト
                  </button>
                </div>
              </div>

              {/* Paper & Orientation */}
              <div className="grid grid-cols-2 gap-3 pt-2 border-t border-[#E6ECE9]">
                <div className="space-y-1">
                  <label className="text-[11px] font-bold text-[#555555]">用紙サイズ</label>
                  <select
                    value={localSettings.paperSize}
                    onChange={(e) => patch({ paperSize: e.target.value as PaperSize })}
                    className="glass-input w-full h-9 px-2 text-[12px] font-semibold cursor-pointer"
                  >
                    {(['A4', 'A5', 'B5', 'Letter'] as PaperSize[]).map((sz) => (
                      <option key={sz} value={sz}>
                        {PAPER_SIZE_LABEL[sz]}
                      </option>
                    ))}
                  </select>
                </div>
                <div className="space-y-1">
                  <div className="text-[11px] font-bold text-[#555555]">向き</div>
                  <div className="grid grid-cols-2 border border-[#C4D0CA] rounded-[3px] overflow-hidden">
                    <button
                      type="button"
                      onClick={() => patch({ orientation: 'portrait' })}
                      className={`h-9 text-[12px] font-bold cursor-pointer ${
                        localSettings.orientation === 'portrait'
                          ? 'bg-[var(--brand)] text-white'
                          : 'bg-white text-[#333333]'
                      }`}
                    >
                      縦
                    </button>
                    <button
                      type="button"
                      onClick={() => patch({ orientation: 'landscape' })}
                      className={`h-9 text-[12px] font-bold cursor-pointer border-l border-[#C4D0CA] ${
                        localSettings.orientation === 'landscape'
                          ? 'bg-[var(--brand)] text-white'
                          : 'bg-white text-[#333333]'
                      }`}
                    >
                      横
                    </button>
                  </div>
                </div>
              </div>

              {/* Margins & Scale */}
              <div className="grid grid-cols-2 gap-3">
                <div className="space-y-1">
                  <label className="text-[11px] font-bold text-[#555555]">余白</label>
                  <select
                    value={localSettings.margins}
                    onChange={(e) => patch({ margins: e.target.value as PrintMargins })}
                    className="glass-input w-full h-9 px-2 text-[12px] font-semibold cursor-pointer"
                  >
                    <option value="none">なし（0mm）</option>
                    <option value="narrow">狭い（6mm）</option>
                    <option value="standard">標準（12mm）</option>
                    <option value="wide">広い（20mm）</option>
                  </select>
                </div>
                <div className="space-y-1">
                  <label className="text-[11px] font-bold text-[#555555]">拡大・縮小</label>
                  <select
                    value={localSettings.scale}
                    onChange={(e) =>
                      patch({ scale: Number(e.target.value) as PrintSettings['scale'] })
                    }
                    className="glass-input w-full h-9 px-2 text-[12px] font-semibold cursor-pointer tabular-nums"
                  >
                    {[100, 95, 90, 85, 75].map((sc) => (
                      <option key={sc} value={sc}>
                        {sc}%
                      </option>
                    ))}
                  </select>
                </div>
              </div>

              {/* Color Mode & Stamp label */}
              <div className="grid grid-cols-2 gap-3">
                <div className="space-y-1">
                  <div className="text-[11px] font-bold text-[#555555]">カラー</div>
                  <div className="grid grid-cols-2 border border-[#C4D0CA] rounded-[3px] overflow-hidden">
                    <button
                      type="button"
                      onClick={() => patch({ colorMode: 'color' })}
                      className={`h-9 text-[12px] font-bold cursor-pointer ${
                        localSettings.colorMode === 'color'
                          ? 'bg-[var(--brand)] text-white'
                          : 'bg-white text-[#333333]'
                      }`}
                    >
                      カラー
                    </button>
                    <button
                      type="button"
                      onClick={() => patch({ colorMode: 'mono' })}
                      className={`h-9 text-[12px] font-bold cursor-pointer border-l border-[#C4D0CA] ${
                        localSettings.colorMode === 'mono'
                          ? 'bg-[var(--brand)] text-white'
                          : 'bg-white text-[#333333]'
                      }`}
                    >
                      モノクロ
                    </button>
                  </div>
                </div>
                {isDoc && (
                  <div className="space-y-1">
                    <label className="text-[11px] font-bold text-[#555555]">帳票ラベル</label>
                    <select
                      value={localSettings.copiesLabel}
                      onChange={(e) => patch({ copiesLabel: e.target.value as PrintCopyLabel })}
                      className="glass-input w-full h-9 px-2 text-[12px] font-semibold cursor-pointer"
                    >
                      <option value="none">なし</option>
                      <option value="original">原本</option>
                      <option value="copy">控</option>
                      <option value="draft">下書き</option>
                    </select>
                  </div>
                )}
              </div>

              {/* Document element toggles */}
              {isDoc && (
                <div className="space-y-2 pt-2 border-t border-[#E6ECE9]">
                  <div className="text-[11px] font-bold text-[#555555]">表示項目の切り替え</div>
                  <div className="grid grid-cols-2 gap-y-1.5 gap-x-2 text-[12px]">
                    <label className="inline-flex items-center gap-2 cursor-pointer">
                      <input
                        type="checkbox"
                        checked={localSettings.showSeal}
                        onChange={(e) => patch({ showSeal: e.target.checked })}
                        className="accent-[var(--brand)]"
                      />
                      電子印鑑
                    </label>
                    <label className="inline-flex items-center gap-2 cursor-pointer">
                      <input
                        type="checkbox"
                        checked={localSettings.showTaxBreakdown}
                        onChange={(e) => patch({ showTaxBreakdown: e.target.checked })}
                        className="accent-[var(--brand)]"
                      />
                      税率別内訳
                    </label>
                    {payload.kind === 'invoice' && (
                      <label className="inline-flex items-center gap-2 cursor-pointer">
                        <input
                          type="checkbox"
                          checked={localSettings.showBankInfo}
                          onChange={(e) => patch({ showBankInfo: e.target.checked })}
                          className="accent-[var(--brand)]"
                        />
                        お振込先
                      </label>
                    )}
                    <label className="inline-flex items-center gap-2 cursor-pointer">
                      <input
                        type="checkbox"
                        checked={localSettings.showNotes}
                        onChange={(e) => patch({ showNotes: e.target.checked })}
                        className="accent-[var(--brand)]"
                      />
                      備考欄
                    </label>
                  </div>
                </div>
              )}

              {/* Header / Footer */}
              <div className="space-y-2 pt-2 border-t border-[#E6ECE9]">
                <div className="text-[11px] font-bold text-[#555555]">ヘッダー・フッター</div>
                <label className="inline-flex items-center gap-2 cursor-pointer text-[12px]">
                  <input
                    type="checkbox"
                    checked={localSettings.showDateStamp}
                    onChange={(e) => patch({ showDateStamp: e.target.checked })}
                    className="accent-[var(--brand)]"
                  />
                  印刷日を右上に表示（{todayStamp}）
                </label>
                <input
                  type="text"
                  value={localSettings.headerNote}
                  onChange={(e) => patch({ headerNote: e.target.value })}
                  placeholder="ヘッダー追記（任意・例：社外秘）"
                  className="glass-input w-full h-8 px-2.5 text-[12px]"
                />
                <input
                  type="text"
                  value={localSettings.footerNote}
                  onChange={(e) => patch({ footerNote: e.target.value })}
                  placeholder="フッター追記（任意・例：経理保存用）"
                  className="glass-input w-full h-8 px-2.5 text-[12px]"
                />
              </div>

              <button
                type="button"
                onClick={() => patch({ ...DEFAULT_PRINT_SETTINGS })}
                className="text-[11.5px] font-semibold text-[#555555] hover:text-[var(--brand)] inline-flex items-center gap-1 cursor-pointer pt-1"
              >
                <RotateCcw className="w-3 h-3" />
                印刷設定を初期値に戻す
              </button>
            </div>

            {/* Right Live Preview Column */}
            <div className="bg-[#E5EAE7] overflow-auto p-4 sm:p-6 flex flex-col items-center justify-start gap-3">
              <div className="text-[11px] font-semibold text-[#444444] tabular-nums">
                プレビュー：{PAPER_SIZE_LABEL[localSettings.paperSize]} /{' '}
                {isLandscape ? '横' : '縦'} / 余白{' '}
                {localSettings.margins === 'none'
                  ? '0mm'
                  : MARGIN_MM[localSettings.margins]}{' '}
                / {localSettings.scale}%
              </div>
              <div
                style={{
                  aspectRatio: `${previewW} / ${previewH}`,
                }}
                className={`w-full max-w-[480px] bg-white shadow-[0_6px_24px_rgba(0,0,0,0.14)] overflow-hidden relative flex flex-col ${
                  localSettings.colorMode === 'mono' ? 'grayscale' : ''
                }`}
              >
                {(localSettings.showDateStamp || localSettings.headerNote.trim()) && (
                  <div className="px-4 pt-2 pb-1 flex items-center justify-between text-[9px] text-[#666666]">
                    <span className="truncate">{localSettings.headerNote}</span>
                    {localSettings.showDateStamp && (
                      <span className="tabular-nums shrink-0">{todayStamp}</span>
                    )}
                  </div>
                )}

                {payload.invoice ? (
                  <div
                    className="flex-1 overflow-hidden origin-top-left"
                    style={{
                      transform: `scale(${Math.min(0.62, (localSettings.scale / 100) * 0.6)})`,
                      width: `${100 / Math.min(0.62, (localSettings.scale / 100) * 0.6)}%`,
                    }}
                  >
                    <WorkspaceInvoiceSheet
                      invoice={payload.invoice}
                      printOptions={{
                        showSeal: localSettings.showSeal,
                        showNotes: localSettings.showNotes,
                        showBankInfo: localSettings.showBankInfo,
                        showTaxBreakdown: localSettings.showTaxBreakdown,
                        copiesLabel: localSettings.copiesLabel,
                        monochrome: localSettings.colorMode === 'mono',
                        forPreviewModal: true,
                      }}
                    />
                  </div>
                ) : (
                  <div className="flex-1 flex flex-col items-center justify-center p-8 text-center text-[#666666] space-y-2">
                    <Printer className="w-8 h-8 opacity-35" />
                    <div className="text-[12.5px] font-bold text-[#333333]">
                      現在の画面を {localSettings.paperSize}（{isLandscape ? '横' : '縦'}）で出力します
                    </div>
                    <div className="text-[11px] leading-relaxed">
                      「印刷 / PDF保存」を押すとブラウザの印刷画面が開きます。
                      PDFとして保存する場合は送信先で「PDFに保存」を選択してください。
                    </div>
                  </div>
                )}

                {localSettings.footerNote.trim() && (
                  <div className="px-4 py-1.5 text-[9px] text-[#666666] text-right mt-auto">
                    {localSettings.footerNote}
                  </div>
                )}
              </div>
            </div>
          </div>

          {/* Footer Actions */}
          <div className="shrink-0 px-4 sm:px-5 py-3 border-t border-[#DCE3DF] bg-[#F8FAF9] flex flex-wrap items-center justify-between gap-2">
            <span className="text-[11.5px] text-[#555555]">
              設定は自動保存され、次回以降もそのまま引き継がれます。
            </span>
            <div className="flex items-center gap-2 ml-auto">
              <button
                type="button"
                onClick={() => setPayload(null)}
                className="h-9 px-4 rounded-[3px] border border-[#9FB0A8] bg-white hover:bg-[#F2F6F4] text-[13px] font-semibold text-[#222222] cursor-pointer"
              >
                キャンセル
              </button>
              <button
                type="button"
                onClick={handlePrint}
                className="h-9 px-5 rounded-[3px] bg-[var(--brand)] hover:bg-[var(--brand-dark)] text-white text-[13px] font-bold inline-flex items-center gap-1.5 cursor-pointer"
              >
                <Printer className="w-4 h-4" />
                印刷 / PDF保存
              </button>
            </div>
          </div>
        </div>
      </div>

      {/* Print-only custom header/footer stamps */}
      <div className="hidden print-only-header justify-between items-center text-[9pt] text-[#555555] pb-2">
        <span>{prefs.printSettings.headerNote}</span>
        {prefs.printSettings.showDateStamp && (
          <span className="tabular-nums">{todayStamp}</span>
        )}
      </div>
      <div className="hidden print-only-footer justify-end items-center text-[9pt] text-[#555555] pt-2">
        <span>{prefs.printSettings.footerNote}</span>
      </div>
    </>
  );
}
