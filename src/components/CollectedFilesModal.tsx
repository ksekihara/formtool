import { useCallback, useEffect, useMemo, useState } from 'react';
import { AnimatePresence, motion } from 'motion/react';
import {
  AlertTriangle,
  ExternalLink,
  File as FileIcon,
  FileDown,
  FileSpreadsheet,
  FileText,
  FolderOpen,
  Image as ImageIcon,
  Loader2,
  RefreshCw,
  Search,
  Trash2,
  X,
} from 'lucide-react';
import { api } from '../lib/api';
import type { CollectedFileRecord } from '../types/survey';
import { formatJaDateTime } from './StatusLabel';

interface CollectedFilesModalProps {
  open: boolean;
  token: string | null;
  initialSurveyId?: string;
  onClose: () => void;
  onNavigate?: (path: string) => void;
  onFileDeleted?: (deletedFile: CollectedFileRecord) => void;
}

const EASE_OUT_EXPO: [number, number, number, number] = [0.16, 1, 0.3, 1];

function formatFileSize(bytes: number): string {
  if (bytes >= 1024 * 1024 * 1024) {
    return `${(bytes / (1024 * 1024 * 1024)).toFixed(2)} GB`;
  }
  if (bytes >= 1024 * 1024) {
    return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
  }
  if (bytes >= 1024) {
    return `${Math.max(1, Math.round(bytes / 1024))} KB`;
  }
  return `${bytes} B`;
}

function FileTypeThumb({
  file,
  token,
}: {
  file: CollectedFileRecord;
  token: string | null;
}) {
  const isImage = file.mimeType.startsWith('image/');
  const [thumbUrl, setThumbUrl] = useState<string>('');

  useEffect(() => {
    if (!isImage || !file.fileUrl) {
      setThumbUrl('');
      return;
    }
    let active = true;
    let objectUrl = '';
    api
      .fetchUploadedFileBlobUrl(token, `${file.fileUrl}?inline=1`)
      .then((url) => {
        if (!active) {
          URL.revokeObjectURL(url);
          return;
        }
        objectUrl = url;
        setThumbUrl(url);
      })
      .catch(() => {
        if (active) setThumbUrl('');
      });

    return () => {
      active = false;
      if (objectUrl) URL.revokeObjectURL(objectUrl);
    };
  }, [isImage, file.fileUrl, token]);

  if (isImage && thumbUrl) {
    return (
      <img
        src={thumbUrl}
        alt={file.fileName}
        className="w-12 h-12 rounded-xl object-cover border border-slate-200 shrink-0 bg-white"
      />
    );
  }

  const lower = file.mimeType.toLowerCase();
  const isSpreadsheet =
    lower.includes('spreadsheet') ||
    lower.includes('excel') ||
    lower.includes('csv') ||
    file.fileName.toLowerCase().endsWith('.xlsx') ||
    file.fileName.toLowerCase().endsWith('.csv');
  const isPdfOrDoc =
    lower.includes('pdf') ||
    lower.includes('word') ||
    lower.includes('document') ||
    lower.startsWith('text/');

  return (
    <div className="w-12 h-12 rounded-xl border border-slate-200 bg-slate-50 flex items-center justify-center shrink-0">
      {isImage ? (
        <ImageIcon className="w-5 h-5 text-blue-600" aria-hidden="true" />
      ) : isSpreadsheet ? (
        <FileSpreadsheet className="w-5 h-5 text-emerald-700" aria-hidden="true" />
      ) : isPdfOrDoc ? (
        <FileText className="w-5 h-5 text-blue-700" aria-hidden="true" />
      ) : (
        <FileIcon className="w-5 h-5 text-slate-600" aria-hidden="true" />
      )}
    </div>
  );
}

export function CollectedFilesModal({
  open,
  token,
  initialSurveyId,
  onClose,
  onNavigate,
  onFileDeleted,
}: CollectedFilesModalProps) {
  const [files, setFiles] = useState<CollectedFileRecord[]>([]);
  const [totalBytes, setTotalBytes] = useState(0);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [query, setQuery] = useState('');
  const [surveyFilter, setSurveyFilter] = useState<string>(initialSurveyId || 'all');
  const [downloadingId, setDownloadingId] = useState<string | null>(null);
  const [confirmDelete, setConfirmDelete] = useState<CollectedFileRecord | null>(null);
  const [deleting, setDeleting] = useState(false);

  const loadFiles = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const res = await api.listCollectedFiles(token, initialSurveyId);
      setFiles(res.files);
      setTotalBytes(res.totalBytes);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'ファイル一覧の取得に失敗しました。');
    } finally {
      setLoading(false);
    }
  }, [token, initialSurveyId]);

  useEffect(() => {
    if (!open) return;
    setSurveyFilter(initialSurveyId || 'all');
    setConfirmDelete(null);
    void loadFiles();
  }, [open, initialSurveyId, loadFiles]);

  const surveyOptions = useMemo(() => {
    const map = new Map<string, string>();
    for (const f of files) {
      if (!map.has(f.surveyId)) {
        map.set(f.surveyId, f.surveyTitle);
      }
    }
    return Array.from(map.entries()).map(([id, title]) => ({ id, title }));
  }, [files]);

  const filteredFiles = useMemo(() => {
    const q = query.trim().toLowerCase();
    return files.filter((f) => {
      if (!initialSurveyId && surveyFilter !== 'all' && f.surveyId !== surveyFilter) {
        return false;
      }
      if (!q) return true;
      return (
        f.fileName.toLowerCase().includes(q) ||
        f.surveyTitle.toLowerCase().includes(q) ||
        f.questionLabel.toLowerCase().includes(q)
      );
    });
  }, [files, query, surveyFilter, initialSurveyId]);

  const filteredBytes = useMemo(
    () => filteredFiles.reduce((sum, f) => sum + f.fileSize, 0),
    [filteredFiles]
  );

  const handleDownload = async (file: CollectedFileRecord) => {
    setDownloadingId(file.id);
    setError(null);
    try {
      await api.downloadUploadedFile(token, file.fileUrl, file.fileName);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'ファイルのダウンロードに失敗しました。');
    } finally {
      setDownloadingId(null);
    }
  };

  const handleConfirmDelete = async () => {
    if (!confirmDelete) return;
    setDeleting(true);
    setError(null);
    try {
      await api.deleteCollectedFile(token, confirmDelete.surveyId, confirmDelete.id);
      const removed = confirmDelete;
      setFiles((prev) => prev.filter((f) => f.id !== removed.id));
      setTotalBytes((prev) => Math.max(0, prev - removed.fileSize));
      setConfirmDelete(null);
      onFileDeleted?.(removed);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'ファイルの削除に失敗しました。');
    } finally {
      setDeleting(false);
    }
  };

  return (
    <AnimatePresence>
      {open && (
        <motion.div
          initial={{ opacity: 0 }}
          animate={{ opacity: 1 }}
          exit={{ opacity: 0 }}
          transition={{ duration: 0.18 }}
          className="fixed inset-0 z-50 bg-slate-900/50 flex items-end sm:items-center justify-center sm:p-4"
          role="dialog"
          aria-modal="true"
          aria-labelledby="collected-files-modal-title"
          onClick={(e) => {
            if (e.target === e.currentTarget && !deleting) onClose();
          }}
        >
          <motion.div
            initial={{ opacity: 0, y: 36, scale: 0.98 }}
            animate={{ opacity: 1, y: 0, scale: 1 }}
            exit={{ opacity: 0, y: 28, scale: 0.98 }}
            transition={{ duration: 0.25, ease: EASE_OUT_EXPO }}
            className="bg-white border border-gray-200 shadow-xl rounded-t-2xl sm:rounded-xl max-w-3xl w-full max-h-[90vh] flex flex-col overflow-hidden"
          >
            {/* Header */}
            <div className="px-5 sm:px-6 py-4 border-b border-slate-200/80 flex items-center justify-between gap-3 shrink-0">
              <div className="flex items-center gap-2.5 min-w-0">
                <div className="w-9 h-9 rounded-xl bg-blue-50 flex items-center justify-center shrink-0">
                  <FolderOpen className="w-5 h-5 text-blue-700" aria-hidden="true" />
                </div>
                <div className="min-w-0">
                  <h2
                    id="collected-files-modal-title"
                    className="text-base sm:text-lg font-bold text-slate-900 truncate"
                  >
                    収集ファイル一覧
                  </h2>
                  <p className="text-xs text-slate-600 tabular-nums">
                    {filteredFiles.length === files.length
                      ? `全 ${files.length} 件 · 合計 ${formatFileSize(totalBytes)}`
                      : `${filteredFiles.length} / ${files.length} 件表示 · ${formatFileSize(filteredBytes)}`}
                  </p>
                </div>
              </div>
              <div className="flex items-center gap-1.5 shrink-0">
                <button
                  type="button"
                  onClick={() => void loadFiles()}
                  disabled={loading}
                  title="再読み込み"
                  aria-label="ファイル一覧を再読み込み"
                  className="w-10 h-10 inline-flex items-center justify-center rounded-xl text-slate-600 hover:text-slate-900 hover:bg-slate-100 cursor-pointer disabled:opacity-50"
                >
                  <RefreshCw className={`w-4 h-4 ${loading ? 'animate-spin' : ''}`} />
                </button>
                <button
                  type="button"
                  onClick={onClose}
                  aria-label="閉じる"
                  className="w-10 h-10 inline-flex items-center justify-center rounded-xl text-slate-600 hover:text-slate-900 hover:bg-slate-100 cursor-pointer"
                >
                  <X className="w-5 h-5" />
                </button>
              </div>
            </div>

            {/* Filter Toolbar */}
            <div className="px-5 sm:px-6 py-3.5 border-b border-slate-200/70 bg-white/40 flex flex-col sm:flex-row gap-2.5 shrink-0">
              <div className="relative flex-1">
                <Search
                  className="w-4 h-4 text-slate-500 absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none"
                  aria-hidden="true"
                />
                <input
                  type="search"
                  value={query}
                  onChange={(e) => setQuery(e.target.value)}
                  placeholder="ファイル名・アンケート名・質問名で検索..."
                  className="glass-input w-full h-11 pl-10 pr-3.5 rounded-xl text-sm text-slate-900 placeholder:text-slate-500"
                />
              </div>
              {!initialSurveyId && surveyOptions.length > 1 && (
                <select
                  aria-label="アンケートで絞り込む"
                  value={surveyFilter}
                  onChange={(e) => setSurveyFilter(e.target.value)}
                  className="glass-input h-11 px-3.5 rounded-xl text-sm font-medium text-slate-900 sm:max-w-[230px]"
                >
                  <option value="all">すべてのアンケート</option>
                  {surveyOptions.map((opt) => (
                    <option key={opt.id} value={opt.id}>
                      {opt.title}
                    </option>
                  ))}
                </select>
              )}
            </div>

            {/* Body */}
            <div className="flex-1 overflow-y-auto px-5 sm:px-6 py-4 space-y-3">
              {error && (
                <div
                  role="alert"
                  className="p-3.5 rounded-xl border border-red-300 bg-red-50 text-sm font-semibold text-red-800 flex items-center gap-2"
                >
                  <AlertTriangle className="w-4 h-4 shrink-0" aria-hidden="true" />
                  <span>{error}</span>
                </div>
              )}

              {loading && files.length === 0 ? (
                <div className="py-12 flex flex-col items-center justify-center gap-2.5 text-slate-600">
                  <Loader2 className="w-6 h-6 animate-spin text-blue-600" />
                  <span className="text-sm font-medium">ファイル一覧を読み込み中...</span>
                </div>
              ) : filteredFiles.length === 0 ? (
                <div className="py-12 text-center space-y-2">
                  <FolderOpen className="w-9 h-9 text-slate-400 mx-auto" aria-hidden="true" />
                  <p className="text-sm font-bold text-slate-800">
                    {files.length === 0
                      ? 'アップロードされたファイルはまだありません'
                      : '条件に一致するファイルが見つかりません'}
                  </p>
                  <p className="text-xs text-slate-600">
                    閲覧権限のあるアンケートで収集されたファイルがここに表示されます。
                  </p>
                </div>
              ) : (
                filteredFiles.map((file) => (
                  <div
                    key={file.id}
                    className="glass-subcard rounded-xl p-3.5 sm:p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3"
                  >
                    <div className="flex items-start gap-3 min-w-0 flex-1">
                      <FileTypeThumb file={file} token={token} />
                      <div className="min-w-0 flex-1 space-y-1">
                        <div className="flex flex-wrap items-center gap-2">
                          <span className="text-sm font-bold text-slate-900 break-words [overflow-wrap:anywhere] min-w-0">
                            {file.fileName}
                          </span>
                          <span className="text-xs font-semibold text-slate-600 tabular-nums shrink-0">
                            {formatFileSize(file.fileSize)}
                          </span>
                        </div>
                        <div className="flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-slate-600 min-w-0">
                          {onNavigate ? (
                            <button
                              type="button"
                              onClick={() => {
                                onClose();
                                onNavigate(`/admin/surveys/${file.surveyId}/results`);
                              }}
                              className="inline-flex items-center gap-1 max-w-full font-semibold text-blue-700 hover:underline cursor-pointer text-left"
                            >
                              <span className="break-words [overflow-wrap:anywhere]">
                                {file.surveyTitle}
                              </span>
                              <ExternalLink className="w-3 h-3 shrink-0" aria-hidden="true" />
                            </button>
                          ) : (
                            <span className="font-semibold text-slate-700 break-words [overflow-wrap:anywhere]">
                              {file.surveyTitle}
                            </span>
                          )}
                          <span aria-hidden="true">·</span>
                          <span className="break-words [overflow-wrap:anywhere]">
                            {file.questionLabel}
                          </span>
                          <span aria-hidden="true">·</span>
                          <span className="tabular-nums">
                            {formatJaDateTime(file.submittedAt ?? file.createdAt)}
                          </span>
                        </div>
                      </div>
                    </div>

                    <div className="flex items-center justify-end gap-2 shrink-0">
                      <button
                        type="button"
                        onClick={() => void handleDownload(file)}
                        disabled={downloadingId === file.id}
                        className="min-h-[38px] px-3 inline-flex items-center gap-1.5 rounded-xl bg-blue-50 text-blue-800 text-xs font-bold hover:bg-blue-100 cursor-pointer disabled:opacity-50"
                      >
                        {downloadingId === file.id ? (
                          <Loader2 className="w-3.5 h-3.5 animate-spin" />
                        ) : (
                          <FileDown className="w-3.5 h-3.5" />
                        )}
                        <span>ダウンロード</span>
                      </button>

                      {file.canDelete && (
                        <button
                          type="button"
                          onClick={() => setConfirmDelete(file)}
                          title="ファイルを削除"
                          aria-label={`${file.fileName} を削除`}
                          className="min-w-[38px] min-h-[38px] inline-flex items-center justify-center rounded-xl text-slate-600 hover:text-red-700 hover:bg-red-50 cursor-pointer"
                        >
                          <Trash2 className="w-4 h-4" />
                        </button>
                      )}
                    </div>
                  </div>
                ))
              )}
            </div>

            {/* Nested Delete Confirmation Overlay */}
            <AnimatePresence>
              {confirmDelete && (
                <motion.div
                  initial={{ opacity: 0 }}
                  animate={{ opacity: 1 }}
                  exit={{ opacity: 0 }}
                  className="fixed inset-0 z-10 bg-slate-900/50 flex items-center justify-center p-4"
                  role="alertdialog"
                  aria-modal="true"
                  aria-labelledby="confirm-file-delete-title"
                >
                  <motion.div
                    initial={{ opacity: 0, scale: 0.96, y: 8 }}
                    animate={{ opacity: 1, scale: 1, y: 0 }}
                    exit={{ opacity: 0, scale: 0.96, y: 8 }}
                    className="bg-white border border-gray-200 rounded-xl max-w-md w-full p-5 sm:p-6 space-y-4 shadow-xl"
                  >
                    <h3
                      id="confirm-file-delete-title"
                      className="text-base sm:text-lg font-bold text-slate-900"
                    >
                      ファイルを削除しますか？
                    </h3>
                    <p className="text-sm text-slate-700 leading-relaxed">
                      「<span className="font-semibold text-slate-900 break-all">{confirmDelete.fileName}</span>
                      」をサーバーから完全に削除し、該当回答からのファイル参照も解除します。この操作は取り消せません。
                    </p>
                    <div className="flex items-center justify-end gap-2.5 pt-1">
                      <button
                        type="button"
                        onClick={() => setConfirmDelete(null)}
                        disabled={deleting}
                        className="min-h-[42px] px-4 text-sm font-semibold text-slate-800 glass-subcard rounded-xl hover:bg-white cursor-pointer disabled:opacity-50"
                      >
                        キャンセル
                      </button>
                      <button
                        type="button"
                        onClick={() => void handleConfirmDelete()}
                        disabled={deleting}
                        className="min-h-[42px] px-4 text-sm font-bold text-white bg-red-600 rounded-xl hover:bg-red-700 cursor-pointer disabled:opacity-60 inline-flex items-center gap-1.5"
                      >
                        {deleting && <Loader2 className="w-4 h-4 animate-spin" />}
                        <span>{deleting ? '削除中...' : '完全に削除する'}</span>
                      </button>
                    </div>
                  </motion.div>
                </motion.div>
              )}
            </AnimatePresence>
          </motion.div>
        </motion.div>
      )}
    </AnimatePresence>
  );
}
