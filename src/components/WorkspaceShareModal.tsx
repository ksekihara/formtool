import { useState } from 'react';
import { Check, Copy, Link2, RefreshCw, X } from 'lucide-react';
import { buildShareUrl } from '../lib/workspaceApi';

interface WorkspaceShareModalProps {
  title: string;
  shareEnabled: boolean;
  shareToken: string | null;
  busy?: boolean;
  onClose: () => void;
  onToggleEnabled: (enabled: boolean) => Promise<void>;
  onRegenerate?: () => Promise<void>;
}

export function WorkspaceShareModal({
  title,
  shareEnabled,
  shareToken,
  busy = false,
  onClose,
  onToggleEnabled,
  onRegenerate,
}: WorkspaceShareModalProps) {
  const [copied, setCopied] = useState(false);
  const url = shareToken ? buildShareUrl(shareToken) : '';

  const handleCopy = async () => {
    if (!url) return;
    try {
      await navigator.clipboard.writeText(url);
    } catch {
      const ta = document.createElement('textarea');
      ta.value = url;
      ta.className = 'sr-only';
      document.body.appendChild(ta);
      ta.select();
      document.execCommand('copy');
      ta.remove();
    }
    setCopied(true);
    window.setTimeout(() => setCopied(false), 1800);
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/45 no-print">
      <div
        role="dialog"
        aria-modal="true"
        aria-label="共有リンク設定"
        className="w-full max-w-md bg-white rounded-[3px] border border-[#9FB0A8] shadow-[0_12px_32px_rgba(0,0,0,0.2)] overflow-hidden"
      >
        <div className="px-4 py-3 border-b border-[#DCE3DF] flex items-center justify-between gap-2 bg-[#F4F8F6]">
          <div className="flex items-center gap-2 min-w-0">
            <Link2 className="w-4 h-4 text-[var(--brand)] shrink-0" />
            <h2 className="text-[14px] font-bold text-[#111111] truncate">共有リンク設定</h2>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="閉じる"
            className="w-8 h-8 rounded-full hover:bg-[#E2E8E5] inline-flex items-center justify-center text-[#333333] cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="p-4 sm:p-5 space-y-4">
          <p className="text-[12.5px] text-[#555555] leading-relaxed">
            <span className="font-bold text-[#111111]">{title}</span>
            の閲覧専用リンクを発行できます。リンクを知っている人はログインなしで閲覧・印刷できます。
          </p>

          <label className="flex items-center justify-between gap-3 p-3 rounded-[3px] border border-[#C4D0CA] bg-[#FBFDFC] cursor-pointer">
            <span className="text-[13px] font-bold text-[#111111]">共有リンクを有効にする</span>
            <input
              type="checkbox"
              checked={shareEnabled}
              disabled={busy}
              onChange={(e) => void onToggleEnabled(e.target.checked)}
              className="w-4 h-4 accent-[var(--brand)] cursor-pointer"
            />
          </label>

          {shareEnabled && shareToken && (
            <div className="space-y-2.5">
              <div className="flex items-stretch gap-2">
                <input
                  type="text"
                  readOnly
                  value={url}
                  onFocus={(e) => e.currentTarget.select()}
                  className="flex-1 min-w-0 h-10 px-2.5 rounded-[3px] border border-[#C4D0CA] bg-[#F4F6F5] text-[12px] text-[#222222]"
                />
                <button
                  type="button"
                  onClick={() => void handleCopy()}
                  className="h-10 px-3 rounded-[3px] bg-[var(--brand)] hover:bg-[var(--brand-dark)] text-white text-[12px] font-bold inline-flex items-center gap-1.5 shrink-0 cursor-pointer transition-colors"
                >
                  {copied ? (
                    <>
                      <Check className="w-3.5 h-3.5" />
                      コピー済
                    </>
                  ) : (
                    <>
                      <Copy className="w-3.5 h-3.5" />
                      コピー
                    </>
                  )}
                </button>
              </div>

              {onRegenerate && (
                <button
                  type="button"
                  disabled={busy}
                  onClick={() => void onRegenerate()}
                  className="h-8 px-2.5 rounded-[3px] border border-[#C4D0CA] hover:bg-[#F5F8F6] text-[11.5px] font-semibold text-[#444444] inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-50"
                >
                  <RefreshCw className="w-3.5 h-3.5" />
                  リンクURLを再発行（旧URLは無効化）
                </button>
              )}
            </div>
          )}

          <div className="pt-2 flex justify-end border-t border-[#E7ECE9]">
            <button
              type="button"
              onClick={onClose}
              className="h-9 px-4 rounded-[3px] border border-[#C4D0CA] hover:bg-[#F5F8F6] text-[12.5px] font-bold text-[#222222] cursor-pointer"
            >
              閉じる
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
