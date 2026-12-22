import { useCallback, useEffect, useState } from 'react';
import {
  ChevronLeft,
  ChevronRight,
  Download,
  File as FileIcon,
  Lock,
  Play,
  Printer,
  X,
} from 'lucide-react';
import { SafePrintableHtmlContent } from './MailRichContent';
import { WorkspaceInvoiceSheet } from './WorkspaceInvoiceSheet';
import { parseSlideDeck, SlideCanvas } from './WorkspaceSlidesPage';
import {
  cellKey,
  colIndexToLabel,
  evaluateSheetCell,
  formatSheetDisplayValue,
} from '../lib/sheetFormula';
import { formatFileSize, workspaceApi } from '../lib/workspaceApi';
import type { DocContentData, PublicSharedPayload, SheetContentData } from '../types/workspace';

interface PublicSharedViewPageProps {
  shareToken: string;
}

function isPreviewable(mime: string): 'image' | 'pdf' | 'text' | null {
  const m = (mime || '').split(';')[0].trim().toLowerCase();
  if (['image/png', 'image/jpeg', 'image/jpg', 'image/gif', 'image/webp', 'image/bmp'].includes(m)) {
    return 'image';
  }
  if (m === 'application/pdf') return 'pdf';
  if (m === 'text/plain' || m === 'text/csv') return 'text';
  return null;
}

export function PublicSharedViewPage({ shareToken }: PublicSharedViewPageProps) {
  const [payload, setPayload] = useState<PublicSharedPayload | null>(null);
  const [loading, setLoading] = useState(true);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [password, setPassword] = useState('');
  const [unlockedPassword, setUnlockedPassword] = useState<string | undefined>(undefined);
  const [passwordError, setPasswordError] = useState<string | null>(null);

  // Slide viewer state
  const [slideIdx, setSlideIdx] = useState(0);
  const [presenting, setPresenting] = useState(false);

  // Sheet viewer tab state
  const [sheetTabIdx, setSheetTabIdx] = useState(0);

  // File preview state
  const [filePreviewUrl, setFilePreviewUrl] = useState<string | null>(null);
  const [filePreviewText, setFilePreviewText] = useState<string | null>(null);
  const [downloading, setDownloading] = useState(false);

  const loadShared = useCallback(
    async (pw?: string) => {
      setLoading(true);
      setErrorMsg(null);
      setPasswordError(null);
      try {
        const res = await workspaceApi.getShared(shareToken, pw);
        setPayload(res);
        if (res.kind !== 'locked' && pw) {
          setUnlockedPassword(pw);
        }
        if (res.kind === 'file') {
          const mode = isPreviewable(res.file.contentType);
          if (mode) {
            try {
              const blob = await workspaceApi.fetchSharedFileBlob(shareToken, true, pw);
              if (mode === 'text') {
                setFilePreviewText(await blob.text());
              } else {
                setFilePreviewUrl((prev) => {
                  if (prev) URL.revokeObjectURL(prev);
                  return URL.createObjectURL(blob);
                });
              }
            } catch {
              // ignore preview load failure
            }
          }
        }
      } catch (err) {
        const msg = err instanceof Error ? err.message : '共有コンテンツの取得に失敗しました。';
        if (pw) {
          setPasswordError(msg);
        } else {
          setErrorMsg(msg);
        }
      } finally {
        setLoading(false);
      }
    },
    [shareToken]
  );

  useEffect(() => {
    void loadShared();
    return () => {
      setFilePreviewUrl((prev) => {
        if (prev) URL.revokeObjectURL(prev);
        return null;
      });
    };
  }, [loadShared]);

  const handleFileDownload = async () => {
    if (payload?.kind !== 'file') return;
    setDownloading(true);
    try {
      const blob = await workspaceApi.fetchSharedFileBlob(shareToken, false, unlockedPassword);
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = payload.file.filename;
      document.body.appendChild(a);
      a.click();
      a.remove();
      URL.revokeObjectURL(url);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'ダウンロードに失敗しました。');
    } finally {
      setDownloading(false);
    }
  };

  if (loading && !payload) {
    return (
      <main className="max-w-lg mx-auto px-4 py-16 text-center text-[13.5px] text-[#555555]">
        読み込み中...
      </main>
    );
  }

  if (errorMsg || !payload) {
    return (
      <main className="max-w-lg mx-auto px-4 py-16">
        <div className="bg-white rounded-[3px] border border-[#C4D0CA] p-6 sm:p-8 space-y-2 text-center">
          <h1 className="text-[16px] font-bold text-[#111111]">このリンクは利用できません</h1>
          <p className="text-[13px] text-[#555555]">
            {errorMsg || 'リンクが無効、削除済み、または有効期限切れです。'}
          </p>
        </div>
      </main>
    );
  }

  if (payload.kind === 'locked') {
    return (
      <main className="max-w-md mx-auto px-4 py-16">
        <form
          onSubmit={(e) => {
            e.preventDefault();
            if (password.trim()) void loadShared(password.trim());
          }}
          className="bg-white rounded-[3px] border border-[#C4D0CA] p-6 sm:p-8 space-y-4"
        >
          <div className="flex items-center gap-2 text-[#111111] pb-3 border-b border-[#DCE3DF]">
            <Lock className="w-5 h-5 text-[var(--brand)] shrink-0" />
            <h1 className="text-[15px] font-bold truncate">{payload.title}</h1>
          </div>
          <p className="text-[13px] text-[#555555]">
            この共有ファイルはパスワードで保護されています。
          </p>
          <input
            type="password"
            value={password}
            onChange={(e) => setPassword(e.target.value)}
            placeholder="パスワードを入力"
            autoFocus
            className="w-full h-10 px-3 rounded-[3px] border border-[#C4D0CA] text-[13.5px] focus:outline-none focus:border-[var(--brand)]"
          />
          {passwordError && <p className="text-[12px] text-[#C83232]">{passwordError}</p>}
          <button
            type="submit"
            disabled={loading || !password.trim()}
            className="w-full h-10 rounded-[3px] bg-[var(--brand)] hover:bg-[var(--brand-dark)] text-white text-[13px] font-bold cursor-pointer disabled:opacity-50"
          >
            表示する
          </button>
        </form>
      </main>
    );
  }

  if (payload.kind === 'invoice') {
    return (
      <main className="max-w-4xl mx-auto px-3 sm:px-6 py-5 sm:py-8 space-y-4">
        <div className="flex justify-end no-print">
          <button
            type="button"
            onClick={() => window.print()}
            className="h-9 px-3.5 rounded-[3px] bg-[var(--brand)] hover:bg-[var(--brand-dark)] text-white text-[12.5px] font-bold inline-flex items-center gap-1.5 cursor-pointer"
          >
            <Printer className="w-4 h-4" />
            印刷 / PDF保存
          </button>
        </div>
        <WorkspaceInvoiceSheet invoice={payload.invoice} />
      </main>
    );
  }

  if (payload.kind === 'file') {
    return (
      <main className="max-w-4xl mx-auto px-4 sm:px-6 py-6 sm:py-10 space-y-4">
        <div className="bg-white rounded-[3px] border border-[#C4D0CA] p-5 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
          <div className="flex items-center gap-3 min-w-0">
            <div className="w-10 h-10 rounded-full bg-[var(--brand-tint)] text-[var(--brand)] flex items-center justify-center shrink-0">
              <FileIcon className="w-5 h-5" />
            </div>
            <div className="min-w-0">
              <h1 className="text-[15.5px] font-bold text-[#111111] truncate">
                {payload.file.filename}
              </h1>
              <p className="text-[12px] text-[#666666] tabular-nums">
                {formatFileSize(payload.file.sizeBytes)}
              </p>
            </div>
          </div>
          <button
            type="button"
            disabled={downloading}
            onClick={() => void handleFileDownload()}
            className="h-10 px-4 rounded-[3px] bg-[var(--brand)] hover:bg-[var(--brand-dark)] text-white text-[13px] font-bold inline-flex items-center justify-center gap-1.5 shrink-0 cursor-pointer"
          >
            <Download className="w-4 h-4" />
            ダウンロード
          </button>
        </div>

        {filePreviewText !== null && (
          <pre className="bg-white rounded-[3px] border border-[#C4D0CA] p-4 text-[12.5px] font-mono whitespace-pre-wrap break-words max-h-[70dvh] overflow-auto">
            {filePreviewText}
          </pre>
        )}
        {filePreviewUrl && payload.file.contentType === 'application/pdf' && (
          <iframe
            src={filePreviewUrl}
            title={payload.file.filename}
            className="w-full h-[75dvh] bg-white rounded-[3px] border border-[#C4D0CA]"
          />
        )}
        {filePreviewUrl && payload.file.contentType !== 'application/pdf' && (
          <div className="bg-white rounded-[3px] border border-[#C4D0CA] p-4 flex justify-center">
            <img
              src={filePreviewUrl}
              alt={payload.file.filename}
              className="max-w-full max-h-[75dvh] object-contain"
            />
          </div>
        )}
      </main>
    );
  }

  // Document / Sheet / Slide
  if (payload.docType === 'doc') {
    let parsed: DocContentData = { html: '', plainText: '', fontFamily: 'sans' };
    try {
      parsed = JSON.parse(payload.contentJson) as DocContentData;
    } catch {
      // ignore
    }
    return (
      <main className="max-w-4xl mx-auto px-3 sm:px-6 py-5 sm:py-8 space-y-4">
        <div className="flex items-center justify-between gap-2 no-print">
          <h1 className="text-[17px] font-bold text-[#111111] truncate">{payload.title}</h1>
          <button
            type="button"
            onClick={() => window.print()}
            className="h-9 px-3.5 rounded-[3px] bg-[var(--brand)] text-white text-[12.5px] font-bold inline-flex items-center gap-1.5 shrink-0 cursor-pointer"
          >
            <Printer className="w-4 h-4" />
            印刷
          </button>
        </div>
        <article className="bg-white border border-[#C4D0CA] print:border-0 rounded-[3px] px-6 py-8 sm:px-12 sm:py-12">
          <h2 className="hidden print:block text-[20pt] font-bold pb-3 mb-4 border-b border-[#CCCCCC]">
            {payload.title}
          </h2>
          <SafePrintableHtmlContent html={parsed.html || ''} allowExternalImages={false} />
        </article>
      </main>
    );
  }

  if (payload.docType === 'sheet') {
    let rawData: SheetContentData = { colCount: 10, rowCount: 20, cells: {}, formats: {} };
    try {
      rawData = JSON.parse(payload.contentJson) as SheetContentData;
    } catch {
      // ignore
    }
    const tabs =
      Array.isArray(rawData.sheets) && rawData.sheets.length > 0
        ? rawData.sheets
        : [
            {
              id: 'legacy',
              name: 'シート1',
              colCount: rawData.colCount || 14,
              rowCount: rawData.rowCount || 35,
              cells: rawData.cells || {},
              formats: rawData.formats || {},
            },
          ];
    const safeIdx = Math.min(sheetTabIdx, tabs.length - 1);
    const activeTab = tabs[safeIdx] ?? tabs[0];

    let maxR = 10;
    let maxC = 5;
    for (const key of Object.keys(activeTab.cells || {})) {
      if (!(activeTab.cells[key] ?? '').trim()) continue;
      const m = /^([A-Z]+)(\d+)$/.exec(key);
      if (!m) continue;
      let c = 0;
      for (let i = 0; i < m[1].length; i++) c = c * 26 + (m[1].charCodeAt(i) - 64);
      const r = parseInt(m[2], 10);
      if (c > maxC) maxC = c;
      if (r > maxR) maxR = r;
    }
    const cols = Math.min(activeTab.colCount || 14, maxC + 1);
    const rows = Math.min(activeTab.rowCount || 35, maxR + 1);

    return (
      <main className="max-w-6xl mx-auto px-3 sm:px-6 py-5 sm:py-8 space-y-3">
        <div className="flex items-center justify-between gap-2 no-print">
          <h1 className="text-[17px] font-bold text-[#111111] truncate">{payload.title}</h1>
          <button
            type="button"
            onClick={() => window.print()}
            className="h-9 px-3.5 rounded-[3px] bg-[var(--brand)] text-white text-[12.5px] font-bold inline-flex items-center gap-1.5 shrink-0 cursor-pointer"
          >
            <Printer className="w-4 h-4" />
            印刷
          </button>
        </div>
        <div className="bg-white border border-[#C4D0CA] rounded-[3px] overflow-x-auto">
          <table className="w-full border-collapse text-[12.5px]">
            <thead>
              <tr>
                <th className="w-9 h-7 bg-[#EEF2F0] border-b border-r border-[#C4D0CA]" />
                {Array.from({ length: cols }).map((_, c) => (
                  <th
                    key={c}
                    className="min-w-[96px] h-7 bg-[#EEF2F0] border-b border-r border-[#C4D0CA] text-[11.5px] font-bold text-[#444444]"
                  >
                    {colIndexToLabel(c)}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {Array.from({ length: rows }).map((_, r) => (
                <tr key={r}>
                  <td className="h-8 bg-[#EEF2F0] border-b border-r border-[#C4D0CA] text-center text-[11px] font-semibold text-[#555555] tabular-nums">
                    {r + 1}
                  </td>
                  {Array.from({ length: cols }).map((_, c) => {
                    const k = cellKey(c, r);
                    const raw = activeTab.cells?.[k] ?? '';
                    const fmt = activeTab.formats?.[k];
                    const evaluated = raw.startsWith('=')
                      ? evaluateSheetCell(k, activeTab.cells)
                      : raw;
                    const display = formatSheetDisplayValue(raw, evaluated, fmt);
                    const align =
                      fmt?.align ||
                      (typeof evaluated === 'number' && !Number.isNaN(evaluated) ? 'right' : 'left');
                    return (
                      <td
                        key={k}
                        style={{
                          backgroundColor: fmt?.bg || '#FFFFFF',
                          color: fmt?.fg || '#111111',
                          textAlign: align,
                        }}
                        className={`h-8 px-2 border-b border-r border-[#DCE3DF] tabular-nums ${
                          fmt?.bold ? 'font-bold' : ''
                        } ${fmt?.italic ? 'italic' : ''} ${fmt?.underline ? 'underline' : ''}`}
                      >
                        {display}
                      </td>
                    );
                  })}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        {tabs.length > 1 && (
          <div className="flex items-center gap-1 overflow-x-auto no-print">
            {tabs.map((t, i) => (
              <button
                key={t.id}
                type="button"
                onClick={() => setSheetTabIdx(i)}
                className={`h-8 px-3 rounded-[3px] border text-[12px] font-bold shrink-0 cursor-pointer ${
                  i === safeIdx
                    ? 'bg-[var(--brand)] text-white border-[var(--brand)]'
                    : 'bg-white text-[#444444] border-[#C4D0CA] hover:bg-[#F2F6F4]'
                }`}
              >
                {t.name}
              </button>
            ))}
          </div>
        )}
      </main>
    );
  }

  // Slide Deck
  const deck = parseSlideDeck(payload.contentJson);
  const current = deck.slides[slideIdx] ?? deck.slides[0];

  return (
    <main className="max-w-5xl mx-auto px-3 sm:px-6 py-5 sm:py-8 space-y-4">
      <div className="flex items-center justify-between gap-2 no-print">
        <h1 className="text-[17px] font-bold text-[#111111] truncate">{payload.title}</h1>
        <div className="flex items-center gap-2 shrink-0">
          <button
            type="button"
            onClick={() => setPresenting(true)}
            className="h-9 px-3 rounded-[3px] border border-[var(--brand)] text-[var(--brand)] text-[12.5px] font-bold inline-flex items-center gap-1 cursor-pointer"
          >
            <Play className="w-3.5 h-3.5" />
            全画面
          </button>
          <button
            type="button"
            onClick={() => window.print()}
            className="h-9 px-3 rounded-[3px] bg-[var(--brand)] text-white text-[12.5px] font-bold inline-flex items-center gap-1 cursor-pointer"
          >
            <Printer className="w-4 h-4" />
            印刷
          </button>
        </div>
      </div>

      <div className="no-print space-y-3">
        <SlideCanvas
          slide={current}
          themeKey={deck.theme}
          pageNumber={slideIdx + 1}
          totalPages={deck.slides.length}
        />
        <div className="flex items-center justify-center gap-4">
          <button
            type="button"
            disabled={slideIdx === 0}
            onClick={() => setSlideIdx((p) => Math.max(0, p - 1))}
            className="h-9 w-9 rounded-full border border-[#C4D0CA] inline-flex items-center justify-center disabled:opacity-30 cursor-pointer"
            aria-label="前のスライド"
          >
            <ChevronLeft className="w-4 h-4" />
          </button>
          <span className="text-[13px] font-bold tabular-nums">
            {slideIdx + 1} / {deck.slides.length}
          </span>
          <button
            type="button"
            disabled={slideIdx >= deck.slides.length - 1}
            onClick={() => setSlideIdx((p) => Math.min(deck.slides.length - 1, p + 1))}
            className="h-9 w-9 rounded-full border border-[#C4D0CA] inline-flex items-center justify-center disabled:opacity-30 cursor-pointer"
            aria-label="次のスライド"
          >
            <ChevronRight className="w-4 h-4" />
          </button>
        </div>
      </div>

      <div className="hidden print:block space-y-6">
        {deck.slides.map((sl, i) => (
          <div key={sl.id} className="print-avoid-break" style={{ pageBreakAfter: 'always' }}>
            <SlideCanvas
              slide={sl}
              themeKey={deck.theme}
              pageNumber={i + 1}
              totalPages={deck.slides.length}
            />
          </div>
        ))}
      </div>

      {presenting && (
        <div className="fixed inset-0 z-50 bg-[#0D1110] flex flex-col justify-between p-4 sm:p-8 no-print">
          <div className="flex justify-end">
            <button
              type="button"
              onClick={() => setPresenting(false)}
              className="h-9 px-3 rounded-full bg-white/15 hover:bg-white/25 text-white text-[12px] font-bold inline-flex items-center gap-1 cursor-pointer"
            >
              <X className="w-4 h-4" />
              閉じる
            </button>
          </div>
          <div
            className="flex-1 flex items-center justify-center my-4"
            onClick={() => setSlideIdx((p) => Math.min(deck.slides.length - 1, p + 1))}
          >
            <div className="w-full max-w-[1120px]">
              <SlideCanvas
                slide={current}
                themeKey={deck.theme}
                pageNumber={slideIdx + 1}
                totalPages={deck.slides.length}
              />
            </div>
          </div>
          <div className="flex items-center justify-center gap-4 text-white">
            <button
              type="button"
              disabled={slideIdx === 0}
              onClick={() => setSlideIdx((p) => Math.max(0, p - 1))}
              className="h-10 w-10 rounded-full bg-white/15 inline-flex items-center justify-center disabled:opacity-30 cursor-pointer"
            >
              <ChevronLeft className="w-5 h-5" />
            </button>
            <span className="text-[13px] font-bold tabular-nums">
              {slideIdx + 1} / {deck.slides.length}
            </span>
            <button
              type="button"
              disabled={slideIdx >= deck.slides.length - 1}
              onClick={() => setSlideIdx((p) => Math.min(deck.slides.length - 1, p + 1))}
              className="h-10 w-10 rounded-full bg-white/15 inline-flex items-center justify-center disabled:opacity-30 cursor-pointer"
            >
              <ChevronRight className="w-5 h-5" />
            </button>
          </div>
        </div>
      )}
    </main>
  );
}
