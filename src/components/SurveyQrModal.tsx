import { useEffect, useState } from 'react';
import QRCode from 'qrcode';

interface SurveyQrModalProps {
  open: boolean;
  surveyTitle: string;
  surveyUrl: string;
  surveySlug: string;
  surveyStatus: 'draft' | 'published' | 'closed';
  themeColor?: string | null;
  onClose: () => void;
}

export function SurveyQrModal({
  open,
  surveyTitle,
  surveyUrl,
  surveySlug,
  surveyStatus,
  themeColor,
  onClose,
}: SurveyQrModalProps) {
  const [useThemeColor, setUseThemeColor] = useState(false);
  const [qrDataUrl, setQrDataUrl] = useState<string>('');
  const [qrSvg, setQrSvg] = useState<string>('');
  const [error, setError] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);

  useEffect(() => {
    if (!open || !surveyUrl) return;
    let active = true;
    setError(null);

    const normalizedPropColor =
      typeof themeColor === 'string' && /^#[0-9A-Fa-f]{6}$/.test(themeColor.trim())
        ? themeColor.trim().toUpperCase()
        : '';
    const computedBrand =
      normalizedPropColor ||
      (typeof window !== 'undefined'
        ? getComputedStyle(document.documentElement).getPropertyValue('--brand').trim()
        : '');
    const darkColor =
      useThemeColor && /^#[0-9A-Fa-f]{6}$/.test(computedBrand) ? computedBrand : '#000000';

    Promise.all([
      QRCode.toDataURL(surveyUrl, {
        errorCorrectionLevel: 'M',
        margin: 2,
        width: 512,
        color: {
          dark: darkColor,
          light: '#FFFFFF',
        },
      }),
      QRCode.toString(surveyUrl, {
        type: 'svg',
        errorCorrectionLevel: 'M',
        margin: 2,
        width: 512,
        color: {
          dark: darkColor,
          light: '#FFFFFF',
        },
      }),
    ])
      .then(([dataUrl, svgStr]) => {
        if (!active) return;
        setQrDataUrl(dataUrl);
        setQrSvg(svgStr);
      })
      .catch((err) => {
        if (!active) return;
        setError(err instanceof Error ? err.message : 'QRコードの生成に失敗しました。');
      });

    return () => {
      active = false;
    };
  }, [open, surveyUrl, useThemeColor, themeColor]);

  useEffect(() => {
    if (!open) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [open, onClose]);

  if (!open) return null;

  const safeSlug = (surveySlug || 'form').replace(/[^a-z0-9-_]/gi, '_');

  const handleCopyUrl = async () => {
    try {
      await navigator.clipboard.writeText(surveyUrl);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 1800);
    } catch {
      setError('URLのコピーに失敗しました。手動で選択してコピーしてください。');
    }
  };

  const handleDownloadPng = () => {
    if (!qrDataUrl) return;
    const a = document.createElement('a');
    a.href = qrDataUrl;
    a.download = `${safeSlug}-qr.png`;
    document.body.appendChild(a);
    a.click();
    a.remove();
  };

  const handleDownloadSvg = () => {
    if (!qrSvg) return;
    const blob = new Blob([qrSvg], { type: 'image/svg+xml;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `${safeSlug}-qr.svg`;
    document.body.appendChild(a);
    a.click();
    a.remove();
    URL.revokeObjectURL(url);
  };

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby="survey-qr-modal-title"
      className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/45"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div className="w-full max-w-md bg-white border border-[#B8C6BF] rounded-[3px] overflow-hidden">
        <div className="px-5 py-3.5 bg-[var(--brand-tint)] border-b border-[var(--brand-border-soft)] flex items-center justify-between gap-3">
          <h2
            id="survey-qr-modal-title"
            className="text-[16px] font-bold text-[#222222] border-l-4 border-[var(--brand)] pl-2.5 leading-snug"
          >
            フォーム用QRコード
          </h2>
          <button
            type="button"
            onClick={onClose}
            aria-label="閉じる"
            className="h-8 w-8 inline-flex items-center justify-center text-[18px] text-[#555555] hover:text-[#222222] hover:bg-white rounded-[3px] cursor-pointer"
          >
            ×
          </button>
        </div>

        <div className="p-5 space-y-4">
          <div className="space-y-1">
            <div className="text-[13px] font-bold text-[#222222] break-words [overflow-wrap:anywhere]">
              {surveyTitle || '（無題のフォーム）'}
            </div>
            {surveyStatus !== 'published' && (
              <p className="text-[12px] font-medium text-[#8A5A00] bg-[#FFF9EE] border border-[#E5C98B] px-2.5 py-1.5 rounded-[3px]">
                ※ 現在の公開状態は「{surveyStatus === 'draft' ? '下書き' : '受付終了'}」です。公開すると回答できるようになります。
              </p>
            )}
          </div>

          <div className="flex flex-col items-center justify-center p-4 border border-[#C4D0CA] bg-[#FAFAFA] rounded-[3px]">
            {error ? (
              <p className="text-[13px] font-medium text-[#C83232] py-10">{error}</p>
            ) : qrDataUrl ? (
              <img
                src={qrDataUrl}
                alt={`${surveyTitle || surveySlug} のQRコード`}
                className="w-56 h-56 bg-white border border-[#DCE3DF] p-2 rounded-[3px]"
              />
            ) : (
              <div className="w-56 h-56 flex items-center justify-center text-[13px] text-[#666666]">
                QRコードを生成中...
              </div>
            )}

            <div className="mt-3 flex items-center gap-4 text-[12px] font-semibold text-[#333333]">
              <label className="inline-flex items-center gap-1.5 cursor-pointer select-none">
                <input
                  type="radio"
                  name="qr-color-mode"
                  checked={!useThemeColor}
                  onChange={() => setUseThemeColor(false)}
                  className="accent-[var(--brand)] cursor-pointer"
                />
                <span>標準（黒）</span>
              </label>
              <label className="inline-flex items-center gap-1.5 cursor-pointer select-none">
                <input
                  type="radio"
                  name="qr-color-mode"
                  checked={useThemeColor}
                  onChange={() => setUseThemeColor(true)}
                  className="accent-[var(--brand)] cursor-pointer"
                />
                <span>テーマカラー</span>
              </label>
            </div>
          </div>

          <div className="space-y-1.5">
            <div className="text-[12px] font-bold text-[#555555]">読み取り先URL</div>
            <div className="flex items-stretch gap-2">
              <div className="flex-1 min-w-0 px-2.5 py-2 bg-[#F4F6F5] border border-[#C4D0CA] rounded-[3px] font-notosans text-[12px] text-[#222222] break-all">
                {surveyUrl}
              </div>
              <button
                type="button"
                onClick={() => void handleCopyUrl()}
                className="px-3 text-[12px] font-bold text-[#222222] bg-white border border-[#9FB0A8] rounded-[3px] hover:bg-[var(--brand-tint-soft)] hover:border-[var(--brand)] hover:text-[var(--brand)] cursor-pointer whitespace-nowrap shrink-0"
              >
                {copied ? 'コピー済' : 'コピー'}
              </button>
            </div>
          </div>

          <div className="grid grid-cols-2 gap-2 pt-2 border-t border-[#DCE3DF]">
            <button
              type="button"
              disabled={!qrDataUrl}
              onClick={handleDownloadPng}
              className="h-10 px-3 text-[13px] font-bold text-white bg-[var(--brand)] hover:bg-[var(--brand-dark)] rounded-[3px] disabled:opacity-50 cursor-pointer"
            >
              PNG保存
            </button>
            <button
              type="button"
              disabled={!qrSvg}
              onClick={handleDownloadSvg}
              className="h-10 px-3 text-[13px] font-bold text-[var(--brand)] bg-white border border-[var(--brand)] hover:bg-[var(--brand-tint)] rounded-[3px] disabled:opacity-50 cursor-pointer"
            >
              SVG保存
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
