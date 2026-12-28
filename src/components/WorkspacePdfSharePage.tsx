import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { TopLoadingTrigger } from './TopLoadingBar';
import {
  Check,
  Copy,
  Download,
  ExternalLink,
  FileText,
  Link2,
  Lock,
  Pause,
  Play,
  Search,
  Share2,
  Trash2,
  Upload,
  Users,
  X,
} from 'lucide-react';
import { useContextMenu } from './AppContextMenu';
import { openPrintDialog } from './PrintDialog';
import { WorkspaceShareModal } from './WorkspaceShareModal';
import {
  buildNativePdfShareUrl,
  formatEta,
  formatFileSize,
  workspaceApi,
} from '../lib/workspaceApi';
import type { ResumableUploadProgress } from '../lib/workspaceApi';
import type { WorkspaceFileRecord } from '../types/workspace';

interface WorkspacePdfSharePageProps {
  token: string | null;
}

const MAX_BYTES = 10 * 1024 * 1024 * 1024; // 10 GiB
const STREAM_DOWNLOAD_THRESHOLD_BYTES = 30 * 1024 * 1024;

function formatShortDate(iso: string): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '';
  return `${d.getFullYear()}/${String(d.getMonth() + 1).padStart(2, '0')}/${String(d.getDate()).padStart(2, '0')}`;
}

function isPdfFile(file: WorkspaceFileRecord): boolean {
  return (
    file.contentType.toLowerCase().includes('pdf') ||
    file.filename.toLowerCase().endsWith('.pdf')
  );
}

export function WorkspacePdfSharePage({ token }: WorkspacePdfSharePageProps) {
  const { openMenu } = useContextMenu();
  const [files, setFiles] = useState<WorkspaceFileRecord[]>([]);
  const [loading, setLoading] = useState(true);
  const [uploading, setUploading] = useState(false);
  const [uploadProgress, setUploadProgress] = useState<{
    filename: string;
    index: number;
    total: number;
    loadedBytes: number;
    totalBytes: number;
    percent: number;
    speedBps: number;
    etaSec: number | null;
    status: ResumableUploadProgress['status'];
    attempt: number;
    resumedFromBytes: number;
  } | null>(null);
  const [pausedUpload, setPausedUpload] = useState<{
    files: File[];
    startIndex: number;
    loadedBytes: number;
    totalBytes: number;
    percent: number;
  } | null>(null);
  const uploadAbortRef = useRef<AbortController | null>(null);
  const uploadPausedFlagRef = useRef(false);
  const [dragging, setDragging] = useState(false);
  const [search, setSearch] = useState('');
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [copiedId, setCopiedId] = useState<string | null>(null);
  const [toast, setToast] = useState<string | null>(null);

  const [shareFile, setShareFile] = useState<WorkspaceFileRecord | null>(null);
  const [shareBusy, setShareBusy] = useState(false);
  const [renameTarget, setRenameTarget] = useState<{ id: string; name: string } | null>(null);
  const [deleteConfirmId, setDeleteConfirmId] = useState<string | null>(null);

  const fileInputRef = useRef<HTMLInputElement | null>(null);

  const flashToast = (msg: string) => {
    setToast(msg);
    window.setTimeout(() => setToast((cur) => (cur === msg ? null : cur)), 2000);
  };

  const loadAll = useCallback(async () => {
    setLoading(true);
    try {
      const res = await workspaceApi.listFiles(token);
      setFiles((res.files || []).filter((f) => !f.deletedAt && isPdfFile(f)));
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'PDF一覧の読み込みに失敗しました。');
    } finally {
      setLoading(false);
    }
  }, [token]);

  useEffect(() => {
    void loadAll();
  }, [loadAll]);

  const visibleFiles = useMemo(() => {
    const q = search.trim().toLowerCase();
    return files
      .filter((f) => (!q ? true : f.filename.toLowerCase().includes(q)))
      .sort((a, b) => (b.updatedAt || b.createdAt).localeCompare(a.updatedAt || a.createdAt));
  }, [files, search]);

  const handlePauseUpload = () => {
    uploadPausedFlagRef.current = true;
    uploadAbortRef.current?.abort();
  };

  const handleCancelUpload = () => {
    uploadPausedFlagRef.current = false;
    setPausedUpload(null);
    uploadAbortRef.current?.abort();
  };

  const runUploadQueue = async (arr: File[], startIndex = 0) => {
    if (arr.length === 0) return;
    setErrorMsg(null);
    setPausedUpload(null);
    setUploading(true);
    uploadPausedFlagRef.current = false;
    const controller = new AbortController();
    uploadAbortRef.current = controller;
    let activeIndex = startIndex;
    let lastLoaded = 0;
    let lastPercent = 0;
    try {
      let count = 0;
      for (let i = startIndex; i < arr.length; i++) {
        activeIndex = i;
        if (controller.signal.aborted) break;
        const file = arr[i];
        if (file.size > MAX_BYTES) {
          setErrorMsg(`「${file.name}」は10GBを超えているためアップロードできません。`);
          continue;
        }
        lastLoaded = 0;
        lastPercent = 0;
        setUploadProgress({
          filename: file.name,
          index: i + 1,
          total: arr.length,
          loadedBytes: 0,
          totalBytes: file.size,
          percent: 0,
          speedBps: 0,
          etaSec: null,
          status: 'uploading',
          attempt: 0,
          resumedFromBytes: 0,
        });
        const res = await workspaceApi.uploadLargeFile(token, file, {
          contentType: 'application/pdf',
          folderId: null,
          signal: controller.signal,
          isPauseSignal: () => uploadPausedFlagRef.current,
          onProgress: (info) => {
            lastLoaded = info.loadedBytes;
            lastPercent = info.percent;
            setUploadProgress({
              filename: file.name,
              index: i + 1,
              total: arr.length,
              loadedBytes: info.loadedBytes,
              totalBytes: info.totalBytes,
              percent: info.percent,
              speedBps: info.speedBps,
              etaSec: info.etaSec,
              status: info.status,
              attempt: info.attempt,
              resumedFromBytes: info.resumedFromBytes,
            });
          },
        });
        setFiles((prev) => [res.file, ...prev]);
        count++;
      }
      if (count > 0) flashToast('PDFをアップロードしました');
    } catch (err) {
      const currentFile = arr[activeIndex];
      if ((err as { name?: string })?.name === 'AbortError') {
        if (uploadPausedFlagRef.current && currentFile) {
          setPausedUpload({
            files: arr,
            startIndex: activeIndex,
            loadedBytes: lastLoaded,
            totalBytes: currentFile.size,
            percent: lastPercent,
          });
          flashToast('アップロードを一時停止しました');
        } else {
          flashToast('アップロードをキャンセルしました');
        }
      } else {
        if (currentFile) {
          setPausedUpload({
            files: arr,
            startIndex: activeIndex,
            loadedBytes: lastLoaded,
            totalBytes: currentFile.size,
            percent: lastPercent,
          });
        }
        setErrorMsg(err instanceof Error ? err.message : 'アップロードに失敗しました。');
      }
    } finally {
      uploadAbortRef.current = null;
      uploadPausedFlagRef.current = false;
      setUploading(false);
      setUploadProgress(null);
      if (fileInputRef.current) fileInputRef.current.value = '';
    }
  };

  const handleUpload = async (fileList: FileList | File[]) => {
    const arr = Array.from(fileList).filter(
      (f) => f.type === 'application/pdf' || f.name.toLowerCase().endsWith('.pdf')
    );
    if (arr.length === 0) {
      setErrorMsg('PDFファイル（.pdf）を選択してください。');
      return;
    }
    await runUploadQueue(arr, 0);
  };

  const handleResumePausedUpload = async () => {
    if (!pausedUpload) return;
    await runUploadQueue(pausedUpload.files, pausedUpload.startIndex);
  };

  const handleDiscardPausedUpload = async () => {
    const target = pausedUpload;
    setPausedUpload(null);
    if (target) {
      const res = await workspaceApi.listResumableUploads(token).catch(() => ({ sessions: [] }));
      const matching = (res.sessions || []).filter((s) =>
        target.files.some((f) => f.name === s.filename && f.size === s.totalBytes)
      );
      await Promise.all(
        matching.map((s) => workspaceApi.cancelResumableUpload(token, s.uploadId, s.clientFingerprint))
      );
    }
    flashToast('アップロードを中止しました');
  };

  const handleCopyNativePdfLink = async (file: WorkspaceFileRecord) => {
    setErrorMsg(null);
    try {
      let target = file;
      if (!file.shareEnabled || !file.shareToken) {
        if (file.myAccess !== 'owner') {
          setErrorMsg('共有リンクを有効にする権限がありません。');
          return;
        }
        const res = await workspaceApi.updateFile(token, file.id, { shareEnabled: true });
        target = res.file;
        setFiles((prev) => prev.map((f) => (f.id === target.id ? target : f)));
      }
      const url = target.shareToken
        ? buildNativePdfShareUrl(target.shareToken)
        : '';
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
      setCopiedId(file.id);
      flashToast('共有URL（ブラウザ標準表示）をコピーしました');
      window.setTimeout(() => setCopiedId((c) => (c === file.id ? null : c)), 2000);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : '共有リンクの取得に失敗しました。');
    }
  };

  const handleDownload = async (file: WorkspaceFileRecord) => {
    if ((file.sizeBytes || 0) >= STREAM_DOWNLOAD_THRESHOLD_BYTES) {
      const a = document.createElement('a');
      a.href = `/api/admin/workspace/files/${encodeURIComponent(file.id)}/content`;
      a.download = file.filename;
      document.body.appendChild(a);
      a.click();
      a.remove();
      return;
    }
    try {
      const blob = await workspaceApi.fetchFileBlob(token, file.id, false);
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = file.filename;
      document.body.appendChild(a);
      a.click();
      a.remove();
      URL.revokeObjectURL(url);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'ダウンロードに失敗しました。');
    }
  };

  const handleDelete = async (id: string) => {
    try {
      await workspaceApi.deleteFile(token, id, false);
      setFiles((prev) => prev.filter((f) => f.id !== id));
      setDeleteConfirmId(null);
      flashToast('ゴミ箱へ移動しました');
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : '削除に失敗しました。');
    }
  };

  const handleConfirmRename = async () => {
    if (!renameTarget || !renameTarget.name.trim()) return;
    try {
      const nextName = renameTarget.name.trim().toLowerCase().endsWith('.pdf')
        ? renameTarget.name.trim()
        : `${renameTarget.name.trim()}.pdf`;
      const res = await workspaceApi.updateFile(token, renameTarget.id, { filename: nextName });
      setFiles((prev) => prev.map((f) => (f.id === res.file.id ? res.file : f)));
      setRenameTarget(null);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : '名前変更に失敗しました。');
    }
  };

  const updateShare = async (
    fileId: string,
    patch: {
      shareEnabled?: boolean;
      regenerateShareToken?: boolean;
      sharePassword?: string;
      clearSharePassword?: boolean;
      shareExpiresAt?: string | null;
    }
  ) => {
    setShareBusy(true);
    try {
      const res = await workspaceApi.updateFile(token, fileId, patch);
      setFiles((prev) => prev.map((f) => (f.id === res.file.id ? res.file : f)));
      setShareFile(res.file);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : '共有設定の更新に失敗しました。');
    } finally {
      setShareBusy(false);
    }
  };

  return (
    <div
      className="flex-1 flex flex-col min-h-0 bg-white overflow-hidden relative"
      onDragOver={(e) => {
        if (e.dataTransfer.types.includes('Files')) {
          e.preventDefault();
          setDragging(true);
        }
      }}
      onDragLeave={(e) => {
        if (e.currentTarget === e.target) setDragging(false);
      }}
      onDrop={(e) => {
        if (e.dataTransfer.files?.length) {
          e.preventDefault();
          setDragging(false);
          void handleUpload(e.dataTransfer.files);
        }
      }}
    >
      <input
        ref={fileInputRef}
        type="file"
        accept="application/pdf,.pdf"
        multiple
        className="hidden"
        onChange={(e) => {
          if (e.target.files) void handleUpload(e.target.files);
        }}
      />

      {dragging && (
        <div className="fixed inset-0 z-50 pointer-events-none bg-[var(--brand)]/10 border-4 border-dashed border-[var(--brand)] flex items-center justify-center">
          <div className="px-6 py-4 rounded-[3px] bg-white border border-[var(--brand)] shadow-xl text-[15px] font-bold text-[var(--brand)] flex items-center gap-2">
            <Upload className="w-5 h-5" />
            PDFをドロップしてアップロード
          </div>
        </div>
      )}

      {/* Top Bar */}
      <div className="shrink-0 px-4 py-3 border-b border-[#DCE3DF] flex flex-wrap items-center justify-between gap-3 bg-white">
        <div className="flex items-center gap-2.5 min-w-0">
          <FileText className="w-5 h-5 text-[var(--brand)] shrink-0" />
          <h1 className="text-[16px] font-bold text-[#111111] whitespace-nowrap">PDF共有</h1>
          <span className="text-[12px] text-[#666666] tabular-nums hidden sm:inline">
            {files.length}件
          </span>
        </div>

        <div className="flex items-center gap-2 flex-1 sm:flex-initial justify-end">
          <div className="relative flex-1 sm:w-[240px] min-w-[140px]">
            <Search className="w-3.5 h-3.5 text-[#7A8781] absolute left-2.5 top-1/2 -translate-y-1/2 pointer-events-none" />
            <input
              type="search"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="PDFを検索"
              className="w-full h-9 pl-8 pr-2.5 rounded-[3px] border border-[#C4D0CA] bg-[#F7FAF8] focus:bg-white text-[12.5px] focus:outline-none focus:border-[var(--brand)]"
            />
          </div>
          <button
            type="button"
            disabled={uploading}
            onClick={() => fileInputRef.current?.click()}
            className="h-9 px-3.5 rounded-[3px] bg-[var(--brand)] hover:bg-[var(--brand-dark)] text-white text-[12.5px] font-bold inline-flex items-center gap-1.5 shrink-0 cursor-pointer disabled:opacity-60"
          >
            <Upload className="w-4 h-4" />
            <span>PDFを追加</span>
          </button>
        </div>
      </div>

      {uploadProgress && (
        <div className="shrink-0 px-4 py-2.5 border-b border-[var(--brand)] bg-[var(--brand-tint)] space-y-1.5">
          <div className="flex flex-wrap items-center justify-between gap-2 text-[12px] font-semibold text-[var(--brand)]">
            <span className="truncate min-w-0">
              {uploadProgress.status === 'waiting_online'
                ? '接続復旧待ち'
                : uploadProgress.status === 'retrying'
                  ? `自動再試行中（${uploadProgress.attempt}回目）`
                  : uploadProgress.status === 'finalizing'
                    ? '保存処理中'
                    : uploadProgress.resumedFromBytes > 0
                      ? '続きから再開中'
                      : 'アップロード中'}{' '}
              ({uploadProgress.index}/{uploadProgress.total}): {uploadProgress.filename}
            </span>
            <div className="flex flex-wrap items-center gap-2 shrink-0 tabular-nums">
              <span>
                {formatFileSize(uploadProgress.loadedBytes)} / {formatFileSize(uploadProgress.totalBytes)}
                {uploadProgress.speedBps > 0 ? ` · ${formatFileSize(uploadProgress.speedBps)}/秒` : ''}
                {uploadProgress.etaSec ? ` · ${formatEta(uploadProgress.etaSec)}` : ''}
                {` · ${uploadProgress.percent}%`}
              </span>
              <button
                type="button"
                onClick={handlePauseUpload}
                className="px-2 py-0.5 rounded-[3px] border border-[var(--brand)] bg-white text-[11px] font-bold text-[var(--brand)] hover:bg-[#F2F6F4] inline-flex items-center gap-1 cursor-pointer"
              >
                <Pause className="w-3 h-3" />
                一時停止
              </button>
              <button
                type="button"
                onClick={handleCancelUpload}
                className="px-2 py-0.5 rounded-[3px] border border-[#C4D0CA] bg-white text-[11px] font-semibold text-[#444444] hover:bg-[#F2F6F4] cursor-pointer"
              >
                中止
              </button>
            </div>
          </div>
          <div className="h-1.5 w-full bg-white/80 rounded-full overflow-hidden">
            <div
              className="h-full bg-[var(--brand)] transition-[width] duration-150"
              style={{ width: `${Math.max(2, uploadProgress.percent)}%` }}
            />
          </div>
        </div>
      )}

      {!uploadProgress && pausedUpload && (
        <div className="shrink-0 px-4 py-2.5 border-b border-[#C4D0CA] bg-[#F6F8F7] space-y-1.5">
          <div className="flex flex-wrap items-center justify-between gap-2 text-[12px] text-[#222222]">
            <span className="font-semibold truncate min-w-0">
              一時停止中: {pausedUpload.files[pausedUpload.startIndex]?.name}
              <span className="ml-2 font-normal text-[#555555] tabular-nums">
                ({formatFileSize(pausedUpload.loadedBytes)} / {formatFileSize(pausedUpload.totalBytes)} · {pausedUpload.percent}%)
              </span>
            </span>
            <div className="flex items-center gap-2 shrink-0">
              <button
                type="button"
                onClick={() => void handleResumePausedUpload()}
                className="px-2.5 py-0.5 rounded-[3px] bg-[var(--brand)] text-white text-[11px] font-bold hover:opacity-90 inline-flex items-center gap-1 cursor-pointer"
              >
                <Play className="w-3 h-3" />
                続きから再開
              </button>
              <button
                type="button"
                onClick={() => void handleDiscardPausedUpload()}
                className="px-2 py-0.5 rounded-[3px] border border-[#C4D0CA] bg-white text-[11px] font-semibold text-[#444444] hover:bg-[#F2F6F4] cursor-pointer"
              >
                破棄
              </button>
            </div>
          </div>
          <div className="h-1.5 w-full bg-[#DCE3DF] rounded-full overflow-hidden">
            <div
              className="h-full bg-[var(--brand)]/60"
              style={{ width: `${Math.max(2, pausedUpload.percent)}%` }}
            />
          </div>
        </div>
      )}

      {errorMsg && (
        <div className="shrink-0 px-4 py-2 border-b border-[#E5B8B8] bg-[#FDF2F2] text-[12px] text-[#A82020] flex items-center justify-between gap-2">
          <span>{errorMsg}</span>
          <button type="button" onClick={() => setErrorMsg(null)} className="cursor-pointer">
            <X className="w-4 h-4" />
          </button>
        </div>
      )}

      {/* List */}
      <div className="flex-1 overflow-y-auto p-3 sm:p-5">
        {loading ? (
          <TopLoadingTrigger />
        ) : visibleFiles.length === 0 ? (
          <div className="h-full min-h-[280px] flex flex-col items-center justify-center text-center border-2 border-dashed border-[#DCE3DF] rounded-[3px] p-8 space-y-2">
            <FileText className="w-9 h-9 text-[#9AA6A0]" />
            <p className="text-[14px] font-bold text-[#333333]">PDFがまだ登録されていません</p>
            <p className="text-[12px] text-[#666666]">
              ドラッグ＆ドロップまたは「PDFを追加」からアップロードすると、ブラウザ標準表示の共有URLを発行できます。
            </p>
          </div>
        ) : (
          <div className="border border-[#DCE3DF] rounded-[3px] divide-y divide-[#E7ECE9] bg-white">
            {visibleFiles.map((file) => {
              const nativeAdminUrl = `/api/admin/workspace/files/${encodeURIComponent(file.id)}/content?inline=1`;
              const copied = copiedId === file.id;
              return (
                <div
                  key={file.id}
                  onContextMenu={(e) => {
                    openMenu(
                      e,
                      [
                        {
                          label: 'ブラウザで開く',
                          icon: ExternalLink,
                          onClick: () => {
                            const a = document.createElement('a');
                            a.href = nativeAdminUrl;
                            a.target = '_blank';
                            a.rel = 'noopener noreferrer';
                            a.click();
                          },
                        },
                        {
                          label: '共有設定',
                          icon: Share2,
                          onClick: () => setShareFile(file),
                        },
                        {
                          label: '名前を変更',
                          onClick: () => setRenameTarget({ id: file.id, name: file.filename }),
                        },
                        {
                          label: '印刷メニューを開く…',
                          onClick: () => openPrintDialog({ kind: 'generic' }),
                        },
                        { divider: true },
                        {
                          label: '削除',
                          icon: Trash2,
                          danger: true,
                          onClick: () => setDeleteConfirmId(file.id),
                        },
                      ],
                      file.filename
                    );
                  }}
                  className="px-3 sm:px-4 py-3 flex flex-col sm:flex-row sm:items-center justify-between gap-2.5 hover:bg-[#F7FAF8] transition-colors"
                >
                  <div className="flex items-center gap-3 min-w-0 flex-1">
                    <div className="w-9 h-9 rounded-[3px] bg-[#FEE2E2] text-[#B91C1C] flex items-center justify-center shrink-0">
                      <FileText className="w-5 h-5" />
                    </div>
                    <div className="min-w-0 flex-1">
                      <a
                        href={nativeAdminUrl}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="text-[13.5px] font-bold text-[#111111] hover:text-[var(--brand)] hover:underline truncate block"
                      >
                        {file.filename}
                      </a>
                      <div className="mt-0.5 flex flex-wrap items-center gap-x-2.5 gap-y-0.5 text-[11px] text-[#666666] tabular-nums">
                        <span>{formatFileSize(file.sizeBytes)}</span>
                        <span>{formatShortDate(file.updatedAt || file.createdAt)}</span>
                        {file.shareEnabled && (
                          <span className="inline-flex items-center gap-0.5 text-[var(--brand)] font-semibold">
                            <Link2 className="w-3 h-3" />
                            公開中
                            {file.hasSharePassword && <Lock className="w-3 h-3" />}
                          </span>
                        )}
                        {(file.sharedWithCount || 0) > 0 && (
                          <span className="inline-flex items-center gap-0.5 text-[#1D4E89] font-semibold">
                            <Users className="w-3 h-3" />
                            {file.sharedWithCount}人
                          </span>
                        )}
                        {file.downloadCount > 0 && <span>閲覧・DL {file.downloadCount}回</span>}
                      </div>
                    </div>
                  </div>

                  <div className="flex flex-wrap items-center gap-1.5 shrink-0">
                    <a
                      href={nativeAdminUrl}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="h-8 px-2.5 rounded-[3px] border border-[#C4D0CA] bg-white hover:bg-[#F2F6F4] text-[11.5px] font-bold text-[#222222] inline-flex items-center gap-1"
                    >
                      <ExternalLink className="w-3.5 h-3.5" />
                      開く
                    </a>
                    <button
                      type="button"
                      onClick={() => void handleCopyNativePdfLink(file)}
                      className="h-8 px-2.5 rounded-[3px] bg-[var(--brand)] hover:bg-[var(--brand-dark)] text-white text-[11.5px] font-bold inline-flex items-center gap-1 cursor-pointer"
                    >
                      {copied ? <Check className="w-3.5 h-3.5" /> : <Copy className="w-3.5 h-3.5" />}
                      {copied ? 'コピー済' : 'URLコピー'}
                    </button>
                    <button
                      type="button"
                      onClick={() => setShareFile(file)}
                      title="共有設定"
                      aria-label="共有設定"
                      className="h-8 w-8 rounded-full border border-[#C4D0CA] bg-white hover:bg-[#F2F6F4] inline-flex items-center justify-center cursor-pointer"
                    >
                      <Share2 className="w-3.5 h-3.5" />
                    </button>
                    <button
                      type="button"
                      onClick={() => void handleDownload(file)}
                      title="ダウンロード"
                      aria-label="ダウンロード"
                      className="h-8 w-8 rounded-full border border-[#C4D0CA] bg-white hover:bg-[#F2F6F4] inline-flex items-center justify-center cursor-pointer"
                    >
                      <Download className="w-3.5 h-3.5" />
                    </button>
                    {file.myAccess !== 'viewer' && (
                      <>
                        <button
                          type="button"
                          onClick={() => setRenameTarget({ id: file.id, name: file.filename })}
                          className="h-8 px-2 rounded-[3px] border border-[#C4D0CA] bg-white hover:bg-[#F2F6F4] text-[11px] font-semibold cursor-pointer"
                        >
                          名前
                        </button>
                        {deleteConfirmId === file.id ? (
                          <button
                            type="button"
                            onClick={() => void handleDelete(file.id)}
                            className="h-8 px-2 rounded-[3px] bg-[#C83232] text-white text-[11px] font-bold cursor-pointer"
                          >
                            確定
                          </button>
                        ) : (
                          <button
                            type="button"
                            onClick={() => setDeleteConfirmId(file.id)}
                            aria-label="削除"
                            className="h-8 w-8 rounded-full hover:bg-[#FDF2F2] text-[#888888] hover:text-[#C83232] inline-flex items-center justify-center cursor-pointer"
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                          </button>
                        )}
                      </>
                    )}
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </div>

      {renameTarget && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/45"
          onMouseDown={(e) => {
            if (e.target === e.currentTarget) setRenameTarget(null);
          }}
        >
          <div className="w-full max-w-sm bg-white rounded-[3px] border border-[#9FB0A8] p-4 space-y-3 shadow-xl">
            <h2 className="text-[14px] font-bold text-[#111111]">PDF名を変更</h2>
            <input
              type="text"
              value={renameTarget.name}
              onChange={(e) => setRenameTarget({ ...renameTarget, name: e.target.value })}
              onKeyDown={(e) => {
                if (e.key === 'Enter') void handleConfirmRename();
              }}
              autoFocus
              className="w-full h-9 px-2.5 rounded-[3px] border border-[#C4D0CA] text-[13px]"
            />
            <div className="flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setRenameTarget(null)}
                className="h-9 px-3 rounded-[3px] border border-[#C4D0CA] text-[12.5px] cursor-pointer"
              >
                キャンセル
              </button>
              <button
                type="button"
                onClick={() => void handleConfirmRename()}
                className="h-9 px-3.5 rounded-[3px] bg-[var(--brand)] text-white text-[12.5px] font-bold cursor-pointer"
              >
                保存
              </button>
            </div>
          </div>
        </div>
      )}

      {shareFile && (
        <WorkspaceShareModal
          token={token}
          resourceType="file"
          resourceId={shareFile.id}
          title={shareFile.filename}
          shareEnabled={shareFile.shareEnabled}
          shareToken={shareFile.shareToken}
          hasSharePassword={shareFile.hasSharePassword}
          shareExpiresAt={shareFile.shareExpiresAt}
          downloadCount={shareFile.downloadCount}
          busy={shareBusy}
          onClose={() => setShareFile(null)}
          onToggleEnabled={(enabled) => updateShare(shareFile.id, { shareEnabled: enabled })}
          onRegenerate={() => updateShare(shareFile.id, { regenerateShareToken: true })}
          onUpdateFileShare={(patch) => updateShare(shareFile.id, patch)}
          onCollaboratorsChanged={(count) => {
            setFiles((prev) =>
              prev.map((f) => (f.id === shareFile.id ? { ...f, sharedWithCount: count } : f))
            );
          }}
        />
      )}

      {toast && (
        <div className="fixed bottom-4 left-1/2 -translate-x-1/2 z-50 px-4 py-2 rounded-[3px] bg-[#1A2B24] text-white text-[12.5px] font-semibold shadow-lg">
          {toast}
        </div>
      )}
    </div>
  );
}
