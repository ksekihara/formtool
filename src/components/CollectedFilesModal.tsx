import { useCallback, useEffect, useMemo, useState } from 'react';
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

function getFileTypeLabel(file: CollectedFileRecord): string {
  const lower = file.mimeType.toLowerCase();
  const name = file.fileName.toLowerCase();
  if (lower.startsWith('image/')) return '画像';
  if (
    lower.includes('spreadsheet') ||
    lower.includes('excel') ||
    lower.includes('csv') ||
    name.endsWith('.xlsx') ||
    name.endsWith('.csv')
  ) {
    return '表計算';
  }
  if (lower.includes('pdf') || name.endsWith('.pdf')) return 'PDF';
  if (lower.includes('word') || lower.includes('document') || lower.startsWith('text/')) {
    return '文書';
  }
  return 'ファイル';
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
        className="w-11 h-11 rounded-[3px] object-cover border border-[#BCC6C2] shrink-0 bg-white"
      />
    );
  }

  return (
    <div className="w-11 h-11 rounded-[3px] border border-[#BCC6C2] bg-[#F5F6F6] flex items-center justify-center shrink-0 text-[11px] font-bold text-[#333333]">
      {getFileTypeLabel(file)}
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

  if (!open) return null;

  return (
    <div
      className="fixed inset-0 z-50 bg-black/45 flex items-end sm:items-center justify-center sm:p-4"
      role="dialog"
      aria-modal="true"
      aria-labelledby="collected-files-modal-title"
      onClick={(e) => {
        if (e.target === e.currentTarget && !deleting) onClose();
      }}
    >
      <div className="bg-white border border-[#D9DEDC] shadow-[0_8px_24px_rgba(0,0,0,0.12)] rounded-[3px] max-w-4xl w-full max-h-[90vh] flex flex-col overflow-hidden">
        {/* Header */}
        <div className="px-4 sm:px-5 py-3 bg-[#F3F5F4] border-b border-[#BCC6C2] flex items-center justify-between gap-3 shrink-0">
          <div className="min-w-0">
            <h2
              id="collected-files-modal-title"
              className="text-[15px] font-bold text-[#222222] truncate"
            >
              収集ファイル一覧
            </h2>
            <p className="text-[12px] text-[#4A5250] tabular-nums">
              {filteredFiles.length === files.length
                ? `全 ${files.length} 件 / 合計 ${formatFileSize(totalBytes)}`
                : `${filteredFiles.length} / ${files.length} 件表示 / ${formatFileSize(filteredBytes)}`}
            </p>
          </div>
          <div className="flex items-center gap-2 shrink-0">
            <button
              type="button"
              onClick={() => void loadFiles()}
              disabled={loading}
              aria-label="ファイル一覧を再読み込み"
              className="h-8 px-3 rounded-[3px] border border-[#8B9793] bg-white text-[12px] font-bold text-[#222222] hover:bg-[#ECEFEE] cursor-pointer disabled:opacity-50"
            >
              {loading ? '読込中...' : '再読み込み'}
            </button>
            <button
              type="button"
              onClick={onClose}
              aria-label="閉じる"
              className="h-8 px-3 rounded-[3px] border border-[#8B9793] bg-white text-[12px] font-bold text-[#222222] hover:bg-[#ECEFEE] cursor-pointer"
            >
              閉じる
            </button>
          </div>
        </div>

        {/* Filter Toolbar */}
        <div className="px-4 sm:px-5 py-3 border-b border-[#D9DEDC] bg-[#F9FAFA] flex flex-col sm:flex-row gap-2.5 shrink-0">
          <div className="flex-1">
            <label htmlFor="collected-files-search" className="sr-only">
              検索
            </label>
            <input
              id="collected-files-search"
              type="search"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="ファイル名・アンケート名・質問名で絞り込み"
              className="glass-input w-full h-9 px-3 rounded-[3px] text-[13px] text-[#222222] placeholder:text-[#666666]"
            />
          </div>
          {!initialSurveyId && surveyOptions.length > 1 && (
            <select
              aria-label="アンケートで絞り込む"
              value={surveyFilter}
              onChange={(e) => setSurveyFilter(e.target.value)}
              className="glass-input h-9 px-3 rounded-[3px] text-[13px] text-[#222222] sm:max-w-[240px]"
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
        <div className="flex-1 overflow-y-auto px-4 sm:px-5 py-4 space-y-3">
          {error && (
            <div
              role="alert"
              className="px-3.5 py-2.5 rounded-[3px] border border-[#C83232] bg-[#FDF2F2] text-[13px] font-bold text-[#B42323]"
            >
              {error}
            </div>
          )}

          {loading && files.length === 0 ? (
            <div className="py-12 text-center text-[13px] text-[#4A5250]">
              ファイル一覧を読み込み中...
            </div>
          ) : filteredFiles.length === 0 ? (
            <div className="py-12 text-center border border-[#D9DEDC] bg-[#F9FAFA] rounded-[3px]">
              <p className="text-[13px] font-bold text-[#333333]">
                {files.length === 0
                  ? 'アップロードされたファイルはまだありません。'
                  : '条件に一致するファイルが見つかりません。'}
              </p>
            </div>
          ) : (
            <>
              {/* Desktop table */}
              <div className="hidden sm:block overflow-x-auto">
                <table className="w-full border-collapse border border-[#A8B3AF] text-[13px] rounded-[3px]">
                  <thead>
                    <tr className="bg-[#F0F3F2] text-[#222222]">
                      <th className="border border-[#BCC6C2] px-3 py-2 text-left font-bold">
                        ファイル名
                      </th>
                      <th className="border border-[#BCC6C2] px-3 py-2 text-left font-bold">
                        アンケート / 質問
                      </th>
                      <th className="border border-[#BCC6C2] px-3 py-2 text-right font-bold whitespace-nowrap">
                        サイズ
                      </th>
                      <th className="border border-[#BCC6C2] px-3 py-2 text-left font-bold whitespace-nowrap">
                        登録日時
                      </th>
                      <th className="border border-[#BCC6C2] px-3 py-2 text-center font-bold whitespace-nowrap">
                        操作
                      </th>
                    </tr>
                  </thead>
                  <tbody>
                    {filteredFiles.map((file) => (
                      <tr key={file.id} className="bg-white hover:bg-[#f7f9fc]">
                        <td className="border border-[#D9DEDC] px-3 py-2 align-middle">
                          <div className="flex items-center gap-2.5 min-w-0">
                            <FileTypeThumb file={file} token={token} />
                            <span className="font-bold text-[#222222] break-words [overflow-wrap:anywhere] min-w-0">
                              {file.fileName}
                            </span>
                          </div>
                        </td>
                        <td className="border border-[#D9DEDC] px-3 py-2 align-middle">
                          <div className="space-y-0.5 min-w-0">
                            {onNavigate ? (
                              <button
                                type="button"
                                onClick={() => {
                                  onClose();
                                  onNavigate(`/admin/surveys/${file.surveyId}/results`);
                                }}
                                className="font-bold text-[var(--brand)] hover:underline cursor-pointer text-left break-words [overflow-wrap:anywhere]"
                              >
                                {file.surveyTitle}
                              </button>
                            ) : (
                              <div className="font-bold text-[#222222] break-words [overflow-wrap:anywhere]">
                                {file.surveyTitle}
                              </div>
                            )}
                            <div className="text-[12px] text-[#222222] break-words [overflow-wrap:anywhere]">
                              {file.questionLabel}
                            </div>
                          </div>
                        </td>
                        <td className="border border-[#D9DEDC] px-3 py-2 text-right tabular-nums whitespace-nowrap align-middle text-[#222222]">
                          {formatFileSize(file.fileSize)}
                        </td>
                        <td className="border border-[#D9DEDC] px-3 py-2 tabular-nums whitespace-nowrap align-middle text-[#333333] text-[12px]">
                          {formatJaDateTime(file.submittedAt ?? file.createdAt)}
                        </td>
                        <td className="border border-[#D9DEDC] px-3 py-2 text-center whitespace-nowrap align-middle">
                          <div className="inline-flex items-center gap-1.5">
                            <button
                              type="button"
                              onClick={() => void handleDownload(file)}
                              disabled={downloadingId === file.id}
                              className="h-8 px-2.5 rounded-[3px] border border-[var(--brand)] bg-[var(--brand-tint)] text-[var(--brand)] text-[12px] font-bold hover:bg-[#e2e8f0] cursor-pointer disabled:opacity-50"
                            >
                              {downloadingId === file.id ? '取得中...' : 'ダウンロード'}
                            </button>
                            {file.canDelete && (
                              <button
                                type="button"
                                onClick={() => setConfirmDelete(file)}
                                aria-label={`${file.fileName} を削除`}
                                className="h-8 px-2.5 rounded-[3px] border border-[#C83232] bg-white text-[#B42323] text-[12px] font-bold hover:bg-[#FDF2F2] cursor-pointer"
                              >
                                削除
                              </button>
                            )}
                          </div>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>

              {/* Mobile list */}
              <div className="sm:hidden border border-[#A8B3AF] divide-y divide-[#D9DEDC] rounded-[3px]">
                {filteredFiles.map((file) => (
                  <div key={file.id} className="p-3 bg-white space-y-2.5">
                    <div className="flex items-start gap-2.5 min-w-0">
                      <FileTypeThumb file={file} token={token} />
                      <div className="min-w-0 flex-1 space-y-0.5">
                        <div className="text-[13px] font-bold text-[#222222] break-words [overflow-wrap:anywhere]">
                          {file.fileName}
                        </div>
                        <div className="text-[12px] text-[#4A5250] tabular-nums">
                          {formatFileSize(file.fileSize)} /{' '}
                          {formatJaDateTime(file.submittedAt ?? file.createdAt)}
                        </div>
                        {onNavigate ? (
                          <button
                            type="button"
                            onClick={() => {
                              onClose();
                              onNavigate(`/admin/surveys/${file.surveyId}/results`);
                            }}
                            className="text-[12px] font-bold text-[var(--brand)] hover:underline cursor-pointer text-left break-words [overflow-wrap:anywhere]"
                          >
                            {file.surveyTitle}
                          </button>
                        ) : (
                          <div className="text-[12px] font-bold text-[#222222] break-words [overflow-wrap:anywhere]">
                            {file.surveyTitle}
                          </div>
                        )}
                        <div className="text-[12px] text-[#222222] break-words [overflow-wrap:anywhere]">
                          {file.questionLabel}
                        </div>
                      </div>
                    </div>
                    <div className="flex items-center justify-end gap-2">
                      <button
                        type="button"
                        onClick={() => void handleDownload(file)}
                        disabled={downloadingId === file.id}
                        className="h-8 px-3 rounded-[3px] border border-[var(--brand)] bg-[var(--brand-tint)] text-[var(--brand)] text-[12px] font-bold hover:bg-[#e2e8f0] cursor-pointer disabled:opacity-50"
                      >
                        {downloadingId === file.id ? '取得中...' : 'ダウンロード'}
                      </button>
                      {file.canDelete && (
                        <button
                          type="button"
                          onClick={() => setConfirmDelete(file)}
                          aria-label={`${file.fileName} を削除`}
                          className="h-8 px-3 rounded-[3px] border border-[#C83232] bg-white text-[#B42323] text-[12px] font-bold hover:bg-[#FDF2F2] cursor-pointer"
                        >
                          削除
                        </button>
                      )}
                    </div>
                  </div>
                ))}
              </div>
            </>
          )}
        </div>

        {/* Nested Delete Confirmation Overlay */}
        {confirmDelete && (
          <div
            className="fixed inset-0 z-10 bg-black/45 flex items-center justify-center p-4"
            role="alertdialog"
            aria-modal="true"
            aria-labelledby="confirm-file-delete-title"
            onMouseDown={(e) => {
              if (e.target === e.currentTarget && !deleting) setConfirmDelete(null);
            }}
          >
            <div className="bg-white border border-[#D9DEDC] shadow-[0_8px_24px_rgba(0,0,0,0.12)] rounded-[3px] max-w-md w-full overflow-hidden">
              <div className="px-4 py-2.5 bg-[#F3F5F4] border-b border-[#BCC6C2]">
                <h3
                  id="confirm-file-delete-title"
                  className="text-[14px] font-bold text-[#222222]"
                >
                  ファイル削除の確認
                </h3>
              </div>
              <div className="p-4 sm:p-5 space-y-4">
                <p className="text-[13px] text-[#222222] leading-relaxed">
                  「<span className="font-bold break-all">{confirmDelete.fileName}</span>
                  」をサーバーから完全に削除し、該当回答からのファイル参照も解除します。この操作は取り消せません。
                </p>
                <div className="flex items-center justify-end gap-2 pt-1">
                  <button
                    type="button"
                    onClick={() => setConfirmDelete(null)}
                    disabled={deleting}
                    className="h-9 px-4 text-[13px] font-bold text-[#222222] bg-white border border-[#8B9793] rounded-[3px] hover:bg-[#ECEFEE] cursor-pointer disabled:opacity-50"
                  >
                    キャンセル
                  </button>
                  <button
                    type="button"
                    onClick={() => void handleConfirmDelete()}
                    disabled={deleting}
                    className="h-9 px-4 text-[13px] font-bold text-white bg-[#B42323] rounded-[3px] hover:bg-[#800000] cursor-pointer disabled:opacity-60"
                  >
                    {deleting ? '削除中...' : '完全に削除する'}
                  </button>
                </div>
              </div>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
