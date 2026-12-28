import { useCallback, useEffect, useState } from 'react';
import {
  Download,
  ExternalLink,
  File as FileIcon,
  Lock,
  Printer,
} from 'lucide-react';
import { PageBlocksRenderer } from './PageBlocksRenderer';
import { TopLoadingTrigger } from './TopLoadingBar';
import { WorkspaceInvoiceSheet } from './WorkspaceInvoiceSheet';
import { buildNativePdfShareUrl, formatFileSize, workspaceApi } from '../lib/workspaceApi';
import type { PublicSharedPayload } from '../types/workspace';

interface PublicSharedViewPageProps {
  shareToken: string;
  onChromeVisibilityChange?: (opts: { hideHeader: boolean; hideFooter: boolean }) => void;
}

function isPreviewableImageOrText(mime: string): 'image' | 'text' | null {
  const m = (mime || '').split(';')[0].trim().toLowerCase();
  if (['image/png', 'image/jpeg', 'image/jpg', 'image/gif', 'image/webp', 'image/bmp'].includes(m)) {
    return 'image';
  }
  if (m === 'text/plain' || m === 'text/csv') return 'text';
  return null;
}

export function PublicSharedViewPage({
  shareToken,
  onChromeVisibilityChange,
}: PublicSharedViewPageProps) {
  const [payload, setPayload] = useState<PublicSharedPayload | null>(null);
  const [loading, setLoading] = useState(true);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [password, setPassword] = useState('');
  const [unlockedPassword, setUnlockedPassword] = useState<string | undefined>(undefined);
  const [passwordError, setPasswordError] = useState<string | null>(null);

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
        if (res.kind !== 'locked' && pw) {
          setUnlockedPassword(pw);
        }
        // For PDFs: hand straight off to the browser's native PDF viewer (no custom viewer!)
        if (res.kind === 'file' && res.file.contentType.toLowerCase().includes('pdf')) {
          const url = `${buildNativePdfShareUrl(shareToken)}${pw ? `?pw=${encodeURIComponent(pw)}` : ''}`;
          window.location.replace(url);
          return;
        }
        setPayload(res);
        if (res.kind === 'file') {
          const mode = isPreviewableImageOrText(res.file.contentType);
          const maxInlineBytes = mode === 'text' ? 5 * 1024 * 1024 : 25 * 1024 * 1024;
          if (mode && (res.file.sizeBytes || 0) <= maxInlineBytes) {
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
      onChromeVisibilityChange?.({ hideHeader: false, hideFooter: false });
      setFilePreviewUrl((prev) => {
        if (prev) URL.revokeObjectURL(prev);
        return null;
      });
    };
  }, [loadShared, onChromeVisibilityChange]);

  useEffect(() => {
    if (payload?.kind === 'page') {
      onChromeVisibilityChange?.({
        hideHeader: Boolean(payload.page.settings.hideSiteHeader),
        hideFooter: Boolean(payload.page.settings.hideSiteFooter),
      });
    } else if (payload) {
      onChromeVisibilityChange?.({ hideHeader: false, hideFooter: false });
    }
  }, [payload, onChromeVisibilityChange]);

  const handleFileDownload = async () => {
    if (payload?.kind !== 'file') return;
    if ((payload.file.sizeBytes || 0) >= 30 * 1024 * 1024) {
      const qs = unlockedPassword ? `?pw=${encodeURIComponent(unlockedPassword)}` : '';
      const a = document.createElement('a');
      a.href = `/api/public/shared/${encodeURIComponent(shareToken)}/download${qs}`;
      a.download = payload.file.filename;
      document.body.appendChild(a);
      a.click();
      a.remove();
      return;
    }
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
    return <TopLoadingTrigger />;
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
      <main className="max-w-4xl mx-auto px-3 sm:px-6 py-5 sm:py-8 space-y-4 min-h-[70dvh]">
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

  if (payload.kind === 'page') {
    return (
      <main
        className={`${
          payload.page.settings.hideSiteHeader ? 'min-h-dvh' : 'min-h-[calc(100dvh-3.5rem)]'
        } bg-white`}
      >
        <PageBlocksRenderer
          title={payload.page.title}
          icon={payload.page.icon}
          coverColor={payload.page.coverColor}
          coverImage={payload.page.coverImage}
          coverPosition={payload.page.coverPosition}
          settings={payload.page.settings}
          blocks={payload.page.blocks}
          updatedAt={payload.page.updatedAt}
        />
      </main>
    );
  }

  const isPdf = payload.file.contentType.toLowerCase().includes('pdf');
  const nativePdfUrl = `${buildNativePdfShareUrl(shareToken)}${
    unlockedPassword ? `?pw=${encodeURIComponent(unlockedPassword)}` : ''
  }`;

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
        <div className="flex items-center gap-2 shrink-0">
          {isPdf && (
            <a
              href={nativePdfUrl}
              className="h-10 px-4 rounded-[3px] border border-[var(--brand)] text-[var(--brand)] text-[13px] font-bold inline-flex items-center gap-1.5"
            >
              <ExternalLink className="w-4 h-4" />
              ブラウザで開く
            </a>
          )}
          <button
            type="button"
            disabled={downloading}
            onClick={() => void handleFileDownload()}
            className="h-10 px-4 rounded-[3px] bg-[var(--brand)] hover:bg-[var(--brand-dark)] text-white text-[13px] font-bold inline-flex items-center justify-center gap-1.5 cursor-pointer"
          >
            <Download className="w-4 h-4" />
            ダウンロード
          </button>
        </div>
      </div>

      {filePreviewText !== null && (
        <pre className="bg-white rounded-[3px] border border-[#C4D0CA] p-4 text-[12.5px] font-mono whitespace-pre-wrap break-words max-h-[70dvh] overflow-auto">
          {filePreviewText}
        </pre>
      )}
      {filePreviewUrl && (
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
