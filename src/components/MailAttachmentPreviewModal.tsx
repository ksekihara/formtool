import { useEffect, useState } from 'react';
import {
  ChevronLeft,
  ChevronRight,
  Download,
  File,
  FileText,
  Image as ImageIcon,
  Loader2,
  RotateCcw,
  X,
  ZoomIn,
  ZoomOut,
} from 'lucide-react';

export interface MailAttachmentPreviewState {
  messageId: string;
  index: number;
  filename: string;
  contentType: string;
  size: number;
  blobUrl: string | null;
  textContent: string | null;
  loading: boolean;
  error: string | null;
  isLocalDraft?: boolean;
}

const TEXT_PREVIEW_EXTS = ['txt', 'csv', 'log', 'json', 'md', 'xml'];
const IMAGE_PREVIEW_EXTS = ['png', 'jpg', 'jpeg', 'gif', 'webp', 'bmp'];

export function isTextPreviewAttachment(contentType: string, filename: string): boolean {
  const mime = (contentType || '').split(';')[0].trim().toLowerCase();
  const ext = (filename || '').split('.').pop()?.toLowerCase() || '';
  if (
    mime === 'text/plain' ||
    mime === 'text/csv' ||
    mime === 'application/json' ||
    mime === 'text/markdown' ||
    mime === 'application/xml' ||
    mime === 'text/xml'
  ) {
    return true;
  }
  return TEXT_PREVIEW_EXTS.includes(ext);
}

export function canPreviewAttachment(contentType: string, filename: string): boolean {
  const mime = (contentType || '').split(';')[0].trim().toLowerCase();
  const ext = (filename || '').split('.').pop()?.toLowerCase() || '';
  if (
    mime === 'image/png' ||
    mime === 'image/jpeg' ||
    mime === 'image/jpg' ||
    mime === 'image/gif' ||
    mime === 'image/webp' ||
    mime === 'image/bmp' ||
    mime === 'application/pdf'
  ) {
    return true;
  }
  if (isTextPreviewAttachment(mime, filename)) return true;
  return [...IMAGE_PREVIEW_EXTS, 'pdf'].includes(ext);
}

export function formatAttachmentBytes(size: number): string {
  if (size < 1024) return `${size} B`;
  if (size < 1024 * 1024) return `${(size / 1024).toFixed(1)} KB`;
  return `${(size / (1024 * 1024)).toFixed(1)} MB`;
}

export function MailAttachmentPreviewModal({
  preview,
  totalCount,
  currentIndex,
  onNavigateIndex,
  onClose,
  onDownload,
}: {
  preview: MailAttachmentPreviewState;
  totalCount?: number;
  currentIndex?: number;
  onNavigateIndex?: (nextIdx: number) => void;
  onClose: () => void;
  onDownload: (messageId: string, index: number, filename: string) => void;
}) {
  const [imgZoom, setImgZoom] = useState(100);
  const canNavigate =
    typeof totalCount === 'number' &&
    totalCount > 1 &&
    typeof currentIndex === 'number' &&
    typeof onNavigateIndex === 'function';

  useEffect(() => {
    setImgZoom(100);
  }, [preview.messageId, preview.index]);

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        onClose();
      } else if (canNavigate && e.key === 'ArrowLeft' && currentIndex > 0) {
        e.preventDefault();
        onNavigateIndex(currentIndex - 1);
      } else if (canNavigate && e.key === 'ArrowRight' && currentIndex < totalCount - 1) {
        e.preventDefault();
        onNavigateIndex(currentIndex + 1);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [onClose, canNavigate, currentIndex, totalCount, onNavigateIndex]);

  const mime = (preview.contentType || '').split(';')[0].trim().toLowerCase();
  const ext = (preview.filename || '').split('.').pop()?.toLowerCase() || '';
  const isImage =
    (mime.startsWith('image/') && mime !== 'image/svg+xml') ||
    IMAGE_PREVIEW_EXTS.includes(ext);
  const isPdf = mime === 'application/pdf' || ext === 'pdf';
  const isText = preview.textContent !== null;

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label={`添付ファイルプレビュー: ${preview.filename}`}
      onClick={onClose}
      className="fixed inset-0 z-[70] bg-black/65 flex items-center justify-center p-1.5 sm:p-5"
    >
      <div
        onClick={(e) => e.stopPropagation()}
        className="w-full h-full sm:w-[min(96vw,1120px)] sm:h-[min(92dvh,860px)] bg-white rounded-[3px] border border-[#9FB0A8] shadow-2xl flex flex-col overflow-hidden"
      >
        <div className="min-h-12 px-2.5 sm:px-4 py-1.5 border-b border-[#C4D0CA] bg-[#F8FAF9] flex flex-wrap items-center justify-between gap-2 shrink-0">
          <div className="flex items-center gap-2 min-w-0 flex-1">
            {isImage ? (
              <ImageIcon className="w-4 h-4 text-[var(--brand)] shrink-0" />
            ) : isPdf || isText ? (
              <FileText className="w-4 h-4 text-[var(--brand)] shrink-0" />
            ) : (
              <File className="w-4 h-4 text-[#666666] shrink-0" />
            )}
            <span className="text-[13px] font-bold text-[#111111] truncate">
              {preview.filename}
            </span>
            {preview.size > 0 && (
              <span className="hidden sm:inline text-[11px] text-[#666666] shrink-0 tabular-nums">
                {formatAttachmentBytes(preview.size)}
              </span>
            )}
            {canNavigate && (
              <span className="px-1.5 py-0.5 rounded-[3px] border border-[#C4D0CA] bg-white text-[10px] font-bold text-[#444444] tabular-nums shrink-0">
                {currentIndex + 1} / {totalCount}
              </span>
            )}
          </div>

          <div className="flex items-center gap-1.5 shrink-0">
            {canNavigate && (
              <div className="inline-flex items-center rounded-[3px] border border-[#C4D0CA] bg-white overflow-hidden">
                <button
                  type="button"
                  disabled={currentIndex <= 0}
                  onClick={() => onNavigateIndex(currentIndex - 1)}
                  aria-label="前の添付ファイル"
                  title="前の添付ファイル（←）"
                  className="h-8 w-8 inline-flex items-center justify-center hover:bg-[#F5F6F6] disabled:opacity-35 cursor-pointer"
                >
                  <ChevronLeft className="w-4 h-4 text-[#222222]" />
                </button>
                <button
                  type="button"
                  disabled={currentIndex >= totalCount - 1}
                  onClick={() => onNavigateIndex(currentIndex + 1)}
                  aria-label="次の添付ファイル"
                  title="次の添付ファイル（→）"
                  className="h-8 w-8 inline-flex items-center justify-center hover:bg-[#F5F6F6] border-l border-[#DCE3DF] disabled:opacity-35 cursor-pointer"
                >
                  <ChevronRight className="w-4 h-4 text-[#222222]" />
                </button>
              </div>
            )}

            {isImage && !preview.loading && preview.blobUrl && (
              <div className="inline-flex items-center rounded-[3px] border border-[#C4D0CA] bg-white overflow-hidden">
                <button
                  type="button"
                  onClick={() => setImgZoom((z) => Math.max(50, z - 25))}
                  aria-label="縮小"
                  title="縮小"
                  className="h-8 w-7 sm:w-8 inline-flex items-center justify-center hover:bg-[#F5F6F6] cursor-pointer"
                >
                  <ZoomOut className="w-3.5 h-3.5 text-[#222222]" />
                </button>
                <span className="px-1.5 sm:px-2 text-[11px] font-bold text-[#222222] tabular-nums border-x border-[#DCE3DF]">
                  {imgZoom}%
                </span>
                <button
                  type="button"
                  onClick={() => setImgZoom((z) => Math.min(300, z + 25))}
                  aria-label="拡大"
                  title="拡大"
                  className="h-8 w-7 sm:w-8 inline-flex items-center justify-center hover:bg-[#F5F6F6] cursor-pointer"
                >
                  <ZoomIn className="w-3.5 h-3.5 text-[#222222]" />
                </button>
                <button
                  type="button"
                  onClick={() => setImgZoom(100)}
                  aria-label="原寸リセット"
                  title="リセット"
                  className="hidden sm:inline-flex h-8 w-8 items-center justify-center hover:bg-[#F5F6F6] border-l border-[#DCE3DF] cursor-pointer"
                >
                  <RotateCcw className="w-3 h-3 text-[#222222]" />
                </button>
              </div>
            )}

            <button
              type="button"
              onClick={() => onDownload(preview.messageId, preview.index, preview.filename)}
              className="h-8 px-2.5 sm:px-3 rounded-[3px] bg-[var(--brand)] hover:bg-[var(--brand-dark)] text-white text-[12px] font-bold inline-flex items-center gap-1 cursor-pointer whitespace-nowrap"
            >
              <Download className="w-3.5 h-3.5" />
              <span className="hidden sm:inline">ダウンロード</span>
            </button>
            <button
              type="button"
              onClick={onClose}
              aria-label="プレビューを閉じる"
              className="h-8 w-8 rounded-[3px] hover:bg-[#E8ECEA] inline-flex items-center justify-center text-[#222222] cursor-pointer"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        </div>

        <div className="flex-1 min-h-0 bg-[#EEF2F0] overflow-auto flex items-center justify-center">
          {preview.loading ? (
            <div className="flex flex-col items-center gap-2 text-[13px] text-[#222222]">
              <Loader2 className="w-6 h-6 animate-spin text-[var(--brand)]" />
              <span>添付ファイルを読み込み中...</span>
            </div>
          ) : preview.error ? (
            <div className="max-w-md m-4 p-6 bg-white border border-[#C83232] rounded-[3px] text-center space-y-3">
              <p className="text-[13px] font-bold text-[#B02020]">{preview.error}</p>
              <button
                type="button"
                onClick={() => onDownload(preview.messageId, preview.index, preview.filename)}
                className="h-9 px-4 rounded-[3px] bg-[var(--brand)] text-white text-[12px] font-bold inline-flex items-center gap-1.5 cursor-pointer"
              >
                <Download className="w-3.5 h-3.5" />
                ダウンロードを試す
              </button>
            </div>
          ) : isImage && preview.blobUrl ? (
            <div className="p-3 sm:p-4 flex items-center justify-center min-w-full min-h-full">
              <img
                src={preview.blobUrl}
                alt={preview.filename}
                style={{
                  width: imgZoom === 100 ? undefined : `${imgZoom}%`,
                  maxWidth: imgZoom === 100 ? '100%' : 'none',
                }}
                className="rounded-[2px] shadow-md bg-white object-contain"
              />
            </div>
          ) : isPdf && preview.blobUrl ? (
            <iframe
              title={preview.filename}
              src={preview.blobUrl}
              className="w-full h-full border-0 bg-white"
            />
          ) : isText ? (
            <div className="w-full h-full p-4 bg-white overflow-auto">
              <pre className="whitespace-pre-wrap break-words font-mono text-[12.5px] leading-[1.65] text-[#222222]">
                {preview.textContent}
              </pre>
            </div>
          ) : (
            <div className="m-4 p-6 bg-white border border-[#C4D0CA] rounded-[3px] text-center space-y-3">
              <File className="w-8 h-8 text-[#666666] mx-auto" />
              <p className="text-[13px] text-[#222222]">
                このファイル形式はプレビュー非対応です。ダウンロードしてご確認ください。
              </p>
              <button
                type="button"
                onClick={() => onDownload(preview.messageId, preview.index, preview.filename)}
                className="h-9 px-4 rounded-[3px] bg-[var(--brand)] text-white text-[12px] font-bold inline-flex items-center gap-1.5 cursor-pointer"
              >
                <Download className="w-3.5 h-3.5" />
                ダウンロード
              </button>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
