import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Check,
  ChevronRight,
  Copy,
  Download,
  Eye,
  File as FileIcon,
  FileSpreadsheet,
  FileText,
  Folder,
  FolderPlus,
  Image as ImageIcon,
  Link2,
  Lock,
  RefreshCw,
  Search,
  Share2,
  Trash2,
  Upload,
  X,
} from 'lucide-react';
import { buildShareUrl, formatFileSize, workspaceApi } from '../lib/workspaceApi';
import type { WorkspaceFileRecord, WorkspaceFolderRecord } from '../types/workspace';

interface WorkspaceFilesPageProps {
  token: string | null;
}

const MAX_BYTES = 15 * 1024 * 1024;

function isPreviewable(mime: string): 'image' | 'pdf' | 'text' | null {
  const m = (mime || '').split(';')[0].trim().toLowerCase();
  if (['image/png', 'image/jpeg', 'image/jpg', 'image/gif', 'image/webp', 'image/bmp'].includes(m)) {
    return 'image';
  }
  if (m === 'application/pdf') return 'pdf';
  if (m === 'text/plain' || m === 'text/csv') return 'text';
  return null;
}

function fileToBase64(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => {
      const result = typeof reader.result === 'string' ? reader.result : '';
      const comma = result.indexOf(',');
      resolve(comma >= 0 ? result.slice(comma + 1) : result);
    };
    reader.onerror = () => reject(new Error('ファイルの読み込みに失敗しました。'));
    reader.readAsDataURL(file);
  });
}

function formatShortDate(iso: string): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '';
  return `${d.getFullYear()}/${String(d.getMonth() + 1).padStart(2, '0')}/${String(d.getDate()).padStart(2, '0')}`;
}

function FileTypeIcon({ mime }: { mime: string }) {
  const m = (mime || '').toLowerCase();
  if (m.startsWith('image/')) return <ImageIcon className="w-5 h-5 text-[#2E5C4E] shrink-0" />;
  if (m.includes('spreadsheet') || m.includes('csv') || m.includes('excel')) {
    return <FileSpreadsheet className="w-5 h-5 text-[#1E6B43] shrink-0" />;
  }
  if (m.includes('pdf') || m.startsWith('text/')) {
    return <FileText className="w-5 h-5 text-[#3A5A8C] shrink-0" />;
  }
  return <FileIcon className="w-5 h-5 text-[#666666] shrink-0" />;
}

export function WorkspaceFilesPage({ token }: WorkspaceFilesPageProps) {
  const [folders, setFolders] = useState<WorkspaceFolderRecord[]>([]);
  const [files, setFiles] = useState<WorkspaceFileRecord[]>([]);
  const [currentFolderId, setCurrentFolderId] = useState<string | null>(null);
  const [search, setSearch] = useState('');
  const [loading, setLoading] = useState(true);
  const [uploading, setUploading] = useState(false);
  const [uploadProgressText, setUploadProgressText] = useState<string | null>(null);
  const [dragging, setDragging] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  // Create folder UI
  const [newFolderOpen, setNewFolderOpen] = useState(false);
  const [newFolderName, setNewFolderName] = useState('');

  // Inline rename file/folder
  const [renameTarget, setRenameTarget] = useState<{
    kind: 'file' | 'folder';
    id: string;
    name: string;
  } | null>(null);

  // Delete confirm
  const [deleteConfirm, setDeleteConfirm] = useState<{ kind: 'file' | 'folder'; id: string } | null>(
    null
  );

  // Preview modal
  const [previewFile, setPreviewFile] = useState<WorkspaceFileRecord | null>(null);
  const [previewUrl, setPreviewUrl] = useState<string | null>(null);
  const [previewText, setPreviewText] = useState<string | null>(null);
  const [previewLoading, setPreviewLoading] = useState(false);

  // Share modal
  const [shareFile, setShareFile] = useState<WorkspaceFileRecord | null>(null);
  const [sharePasswordInput, setSharePasswordInput] = useState('');
  const [shareExpiryInput, setShareExpiryInput] = useState('');
  const [shareBusy, setShareBusy] = useState(false);
  const [copiedUrl, setCopiedUrl] = useState(false);

  const fileInputRef = useRef<HTMLInputElement | null>(null);

  const loadAll = useCallback(async () => {
    setLoading(true);
    try {
      const res = await workspaceApi.listFiles(token);
      setFolders(res.folders || []);
      setFiles(res.files || []);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'ファイル一覧の取得に失敗しました。');
    } finally {
      setLoading(false);
    }
  }, [token]);

  useEffect(() => {
    void loadAll();
  }, [loadAll]);

  useEffect(() => {
    return () => {
      if (previewUrl) URL.revokeObjectURL(previewUrl);
    };
  }, [previewUrl]);

  const breadcrumbs = useMemo(() => {
    const map = new Map(folders.map((f) => [f.id, f]));
    const chain: WorkspaceFolderRecord[] = [];
    let cur = currentFolderId;
    const seen = new Set<string>();
    while (cur && map.has(cur) && !seen.has(cur)) {
      seen.add(cur);
      const node = map.get(cur)!;
      chain.unshift(node);
      cur = node.parentId;
    }
    return chain;
  }, [folders, currentFolderId]);

  const visibleFolders = useMemo(() => {
    const q = search.trim().toLowerCase();
    return folders
      .filter((f) => (q ? f.name.toLowerCase().includes(q) : f.parentId === currentFolderId))
      .sort((a, b) => a.name.localeCompare(b.name, 'ja'));
  }, [folders, currentFolderId, search]);

  const visibleFiles = useMemo(() => {
    const q = search.trim().toLowerCase();
    return files
      .filter((f) => (q ? f.filename.toLowerCase().includes(q) : f.folderId === currentFolderId))
      .sort((a, b) => (b.createdAt || '').localeCompare(a.createdAt || ''));
  }, [files, currentFolderId, search]);

  const handleUploadFiles = async (fileList: FileList | File[]) => {
    const arr = Array.from(fileList);
    if (arr.length === 0) return;
    setErrorMsg(null);
    setUploading(true);
    try {
      for (let i = 0; i < arr.length; i++) {
        const file = arr[i];
        if (file.size > MAX_BYTES) {
          setErrorMsg(`「${file.name}」は15MBを超えているためアップロードできません。`);
          continue;
        }
        setUploadProgressText(`アップロード中 (${i + 1}/${arr.length}): ${file.name}`);
        const base64 = await fileToBase64(file);
        const res = await workspaceApi.uploadFile(token, {
          filename: file.name,
          contentType: file.type || 'application/octet-stream',
          contentBase64: base64,
          folderId: currentFolderId,
        });
        setFiles((prev) => [res.file, ...prev]);
      }
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'アップロードに失敗しました。');
    } finally {
      setUploading(false);
      setUploadProgressText(null);
      if (fileInputRef.current) fileInputRef.current.value = '';
    }
  };

  const handleCreateFolder = async () => {
    const name = newFolderName.trim();
    if (!name) return;
    setErrorMsg(null);
    try {
      const res = await workspaceApi.createFolder(token, name, currentFolderId);
      setFolders((prev) => [...prev, res.folder]);
      setNewFolderName('');
      setNewFolderOpen(false);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'フォルダ作成に失敗しました。');
    }
  };

  const handleConfirmRename = async () => {
    if (!renameTarget || !renameTarget.name.trim()) return;
    try {
      if (renameTarget.kind === 'folder') {
        await workspaceApi.renameFolder(token, renameTarget.id, renameTarget.name.trim());
        setFolders((prev) =>
          prev.map((f) => (f.id === renameTarget.id ? { ...f, name: renameTarget.name.trim() } : f))
        );
      } else {
        const res = await workspaceApi.updateFile(token, renameTarget.id, {
          filename: renameTarget.name.trim(),
        });
        setFiles((prev) => prev.map((f) => (f.id === res.file.id ? res.file : f)));
      }
      setRenameTarget(null);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : '名前変更に失敗しました。');
    }
  };

  const handleMoveFile = async (fileId: string, folderId: string | null) => {
    try {
      const res = await workspaceApi.updateFile(token, fileId, { folderId });
      setFiles((prev) => prev.map((f) => (f.id === res.file.id ? res.file : f)));
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : '移動に失敗しました。');
    }
  };

  const handleDelete = async (target: { kind: 'file' | 'folder'; id: string }) => {
    try {
      if (target.kind === 'folder') {
        await workspaceApi.deleteFolder(token, target.id);
        await loadAll();
        if (currentFolderId === target.id) setCurrentFolderId(null);
      } else {
        await workspaceApi.deleteFile(token, target.id);
        setFiles((prev) => prev.filter((f) => f.id !== target.id));
      }
      setDeleteConfirm(null);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : '削除に失敗しました。');
    }
  };

  const handleDownload = async (file: WorkspaceFileRecord) => {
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

  const openPreview = async (file: WorkspaceFileRecord) => {
    const mode = isPreviewable(file.contentType);
    if (!mode) {
      await handleDownload(file);
      return;
    }
    if (previewUrl) URL.revokeObjectURL(previewUrl);
    setPreviewUrl(null);
    setPreviewText(null);
    setPreviewFile(file);
    setPreviewLoading(true);
    try {
      const blob = await workspaceApi.fetchFileBlob(token, file.id, true);
      if (mode === 'text') {
        setPreviewText(await blob.text());
      } else {
        setPreviewUrl(URL.createObjectURL(blob));
      }
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'プレビューの読み込みに失敗しました。');
      setPreviewFile(null);
    } finally {
      setPreviewLoading(false);
    }
  };

  const openShareModal = (file: WorkspaceFileRecord) => {
    setShareFile(file);
    setSharePasswordInput('');
    setShareExpiryInput(file.shareExpiresAt ? file.shareExpiresAt.slice(0, 10) : '');
    setCopiedUrl(false);
  };

  const updateShare = async (patch: {
    shareEnabled?: boolean;
    regenerateShareToken?: boolean;
    sharePassword?: string;
    clearSharePassword?: boolean;
    shareExpiresAt?: string | null;
  }) => {
    if (!shareFile) return;
    setShareBusy(true);
    try {
      const res = await workspaceApi.updateFile(token, shareFile.id, patch);
      setFiles((prev) => prev.map((f) => (f.id === res.file.id ? res.file : f)));
      setShareFile(res.file);
      if (patch.sharePassword) setSharePasswordInput('');
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : '共有設定の更新に失敗しました。');
    } finally {
      setShareBusy(false);
    }
  };

  const handleCopyShareUrl = async () => {
    if (!shareFile?.shareToken) return;
    const url = buildShareUrl(shareFile.shareToken);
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
    setCopiedUrl(true);
    window.setTimeout(() => setCopiedUrl(false), 1800);
  };

  const totalUsedBytes = useMemo(
    () => files.reduce((acc, f) => acc + (f.sizeBytes || 0), 0),
    [files]
  );

  return (
    <main
      className="max-w-6xl mx-auto px-4 sm:px-6 lg:px-8 py-5 sm:py-7 space-y-5 bg-white"
      onDragOver={(e) => {
        e.preventDefault();
        setDragging(true);
      }}
      onDragLeave={(e) => {
        if (e.currentTarget === e.target) setDragging(false);
      }}
      onDrop={(e) => {
        e.preventDefault();
        setDragging(false);
        if (e.dataTransfer.files?.length) void handleUploadFiles(e.dataTransfer.files);
      }}
    >
      {/* Header */}
      <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-3 pb-4 border-b border-[#DCE3DF]">
        <div className="space-y-1">
          <h1 className="text-[20px] sm:text-[23px] font-bold text-[#111111]">ファイル管理・共有</h1>
          <p className="text-[12.5px] text-[#555555] tabular-nums">
            全 {files.length} 件 · 使用容量 {formatFileSize(totalUsedBytes)}（1ファイル上限 15MB）
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={() => setNewFolderOpen((v) => !v)}
            className="h-9 px-3 rounded-[3px] border border-[#C4D0CA] hover:bg-[#F5F8F6] text-[12.5px] font-bold text-[#222222] inline-flex items-center gap-1.5 cursor-pointer"
          >
            <FolderPlus className="w-4 h-4 text-[var(--brand)]" />
            フォルダ作成
          </button>

          <input
            ref={fileInputRef}
            type="file"
            multiple
            className="hidden"
            onChange={(e) => {
              if (e.target.files) void handleUploadFiles(e.target.files);
            }}
          />
          <button
            type="button"
            disabled={uploading}
            onClick={() => fileInputRef.current?.click()}
            className="h-9 px-3.5 rounded-[3px] bg-[var(--brand)] hover:bg-[var(--brand-dark)] text-white text-[12.5px] font-bold inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-60"
          >
            <Upload className="w-4 h-4" />
            アップロード
          </button>
        </div>
      </div>

      {/* Inline New Folder Row */}
      {newFolderOpen && (
        <div className="p-3 rounded-[3px] border border-[#C4D0CA] bg-[#F4F8F6] flex flex-wrap items-center gap-2">
          <input
            type="text"
            value={newFolderName}
            onChange={(e) => setNewFolderName(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter') void handleCreateFolder();
            }}
            placeholder="新しいフォルダ名"
            autoFocus
            className="flex-1 min-w-[200px] h-9 px-2.5 rounded-[3px] border border-[#C4D0CA] bg-white text-[13px] focus:outline-none focus:border-[var(--brand)]"
          />
          <button
            type="button"
            onClick={() => void handleCreateFolder()}
            className="h-9 px-3.5 rounded-[3px] bg-[var(--brand)] text-white text-[12.5px] font-bold cursor-pointer"
          >
            作成
          </button>
          <button
            type="button"
            onClick={() => {
              setNewFolderOpen(false);
              setNewFolderName('');
            }}
            className="h-9 px-3 rounded-[3px] border border-[#C4D0CA] bg-white text-[12.5px] text-[#333333] cursor-pointer"
          >
            キャンセル
          </button>
        </div>
      )}

      {/* Search & Breadcrumb */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <nav aria-label="フォルダ階層" className="flex items-center flex-wrap gap-1 text-[13px]">
          <button
            type="button"
            onClick={() => {
              setCurrentFolderId(null);
              setSearch('');
            }}
            className={`px-1.5 py-0.5 rounded-[3px] cursor-pointer ${
              currentFolderId === null
                ? 'font-bold text-[#111111]'
                : 'text-[var(--brand)] hover:underline'
            }`}
          >
            マイファイル
          </button>
          {breadcrumbs.map((bc, idx) => (
            <span key={bc.id} className="inline-flex items-center gap-1">
              <ChevronRight className="w-3.5 h-3.5 text-[#9AA6A0]" />
              <button
                type="button"
                onClick={() => {
                  setCurrentFolderId(bc.id);
                  setSearch('');
                }}
                className={`px-1.5 py-0.5 rounded-[3px] cursor-pointer ${
                  idx === breadcrumbs.length - 1
                    ? 'font-bold text-[#111111]'
                    : 'text-[var(--brand)] hover:underline'
                }`}
              >
                {bc.name}
              </button>
            </span>
          ))}
        </nav>

        <div className="relative w-full sm:w-[260px]">
          <Search className="w-3.5 h-3.5 text-[#7A8781] absolute left-2.5 top-1/2 -translate-y-1/2 pointer-events-none" />
          <input
            type="search"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="ファイル・フォルダ検索"
            className="w-full h-9 pl-8 pr-2.5 rounded-[3px] border border-[#C4D0CA] bg-white text-[12.5px] focus:outline-none focus:border-[var(--brand)]"
          />
        </div>
      </div>

      {uploadProgressText && (
        <div className="px-3.5 py-2.5 rounded-[3px] border border-[var(--brand)] bg-[var(--brand-tint)] text-[12.5px] font-semibold text-[var(--brand)]">
          {uploadProgressText}
        </div>
      )}

      {errorMsg && (
        <div className="px-3.5 py-2.5 rounded-[3px] border border-[#E5B8B8] bg-[#FDF2F2] text-[12.5px] text-[#A82020] flex items-center justify-between gap-2">
          <span>{errorMsg}</span>
          <button
            type="button"
            onClick={() => setErrorMsg(null)}
            aria-label="閉じる"
            className="text-[#A82020] cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>
      )}

      {/* Drop Zone Indicator + Table */}
      <div
        className={`rounded-[3px] border transition-colors ${
          dragging ? 'border-2 border-dashed border-[var(--brand)] bg-[var(--brand-tint)]' : 'border-[#C4D0CA] bg-white'
        }`}
      >
        {loading ? (
          <div className="p-8 text-center text-[13px] text-[#666666]">読み込み中...</div>
        ) : visibleFolders.length === 0 && visibleFiles.length === 0 ? (
          <div className="p-10 text-center space-y-2">
            <p className="text-[13.5px] font-semibold text-[#444444]">
              {search ? '一致する項目はありません。' : 'このフォルダは空です。'}
            </p>
            <p className="text-[12px] text-[#777777]">
              ファイルをドラッグ＆ドロップ、または「アップロード」ボタンから追加できます。
            </p>
          </div>
        ) : (
          <div className="divide-y divide-[#E7ECE9]">
            {/* Folders */}
            {visibleFolders.map((folder) => (
              <div
                key={folder.id}
                className="px-3 sm:px-4 py-3 flex items-center justify-between gap-3 hover:bg-[#F7FAF8] transition-colors"
              >
                <button
                  type="button"
                  onClick={() => {
                    setCurrentFolderId(folder.id);
                    setSearch('');
                  }}
                  className="flex-1 min-w-0 flex items-center gap-3 text-left cursor-pointer"
                >
                  <Folder className="w-5 h-5 text-[var(--brand)] shrink-0" />
                  <span className="text-[13.5px] font-bold text-[#111111] truncate">
                    {folder.name}
                  </span>
                </button>
                <div className="flex items-center gap-1.5 shrink-0">
                  <button
                    type="button"
                    onClick={() =>
                      setRenameTarget({ kind: 'folder', id: folder.id, name: folder.name })
                    }
                    className="h-8 px-2 rounded-[3px] border border-[#C4D0CA] hover:bg-white text-[11.5px] text-[#333333] cursor-pointer"
                  >
                    名称変更
                  </button>
                  {deleteConfirm?.kind === 'folder' && deleteConfirm.id === folder.id ? (
                    <>
                      <button
                        type="button"
                        onClick={() => void handleDelete({ kind: 'folder', id: folder.id })}
                        className="h-8 px-2 rounded-[3px] bg-[#C83232] text-white text-[11.5px] font-bold cursor-pointer"
                      >
                        削除
                      </button>
                      <button
                        type="button"
                        onClick={() => setDeleteConfirm(null)}
                        className="h-8 px-2 rounded-[3px] border border-[#C4D0CA] bg-white text-[11.5px] cursor-pointer"
                      >
                        戻す
                      </button>
                    </>
                  ) : (
                    <button
                      type="button"
                      aria-label="フォルダ削除"
                      onClick={() => setDeleteConfirm({ kind: 'folder', id: folder.id })}
                      className="h-8 w-8 rounded-full hover:bg-[#FDF2F2] text-[#888888] hover:text-[#C83232] inline-flex items-center justify-center cursor-pointer"
                    >
                      <Trash2 className="w-4 h-4" />
                    </button>
                  )}
                </div>
              </div>
            ))}

            {/* Files */}
            {visibleFiles.map((file) => (
              <div
                key={file.id}
                className="px-3 sm:px-4 py-3 flex flex-col sm:flex-row sm:items-center justify-between gap-2.5 hover:bg-[#F7FAF8] transition-colors"
              >
                <div className="flex items-center gap-3 min-w-0 flex-1">
                  <FileTypeIcon mime={file.contentType} />
                  <div className="min-w-0 flex-1">
                    <button
                      type="button"
                      onClick={() => void openPreview(file)}
                      className="text-[13.5px] font-semibold text-[#111111] hover:text-[var(--brand)] hover:underline truncate max-w-full text-left block cursor-pointer"
                    >
                      {file.filename}
                    </button>
                    <div className="mt-0.5 flex flex-wrap items-center gap-x-2.5 gap-y-0.5 text-[11.5px] text-[#666666] tabular-nums">
                      <span>{formatFileSize(file.sizeBytes)}</span>
                      <span>{formatShortDate(file.createdAt)}</span>
                      {file.shareEnabled && (
                        <span className="inline-flex items-center gap-1 text-[var(--brand)] font-semibold">
                          <Link2 className="w-3 h-3" />
                          共有中
                          {file.hasSharePassword && <Lock className="w-3 h-3" />}
                          {file.downloadCount > 0 && `（DL ${file.downloadCount}回）`}
                        </span>
                      )}
                    </div>
                  </div>
                </div>

                <div className="flex flex-wrap items-center gap-1.5 shrink-0">
                  {folders.length > 0 && (
                    <select
                      aria-label="フォルダへ移動"
                      value={file.folderId || ''}
                      onChange={(e) => void handleMoveFile(file.id, e.target.value || null)}
                      className="h-8 px-2 rounded-[3px] border border-[#DCE3DF] bg-white text-[11.5px] text-[#444444] max-w-[130px] cursor-pointer"
                    >
                      <option value="">マイファイル</option>
                      {folders.map((fo) => (
                        <option key={fo.id} value={fo.id}>
                          {fo.name}
                        </option>
                      ))}
                    </select>
                  )}

                  {isPreviewable(file.contentType) && (
                    <button
                      type="button"
                      onClick={() => void openPreview(file)}
                      aria-label="プレビュー"
                      title="プレビュー"
                      className="h-8 w-8 rounded-full border border-[#C4D0CA] hover:bg-white text-[#222222] inline-flex items-center justify-center cursor-pointer"
                    >
                      <Eye className="w-3.5 h-3.5" />
                    </button>
                  )}

                  <button
                    type="button"
                    onClick={() => void handleDownload(file)}
                    aria-label="ダウンロード"
                    title="ダウンロード"
                    className="h-8 w-8 rounded-full border border-[#C4D0CA] hover:bg-white text-[#222222] inline-flex items-center justify-center cursor-pointer"
                  >
                    <Download className="w-3.5 h-3.5" />
                  </button>

                  <button
                    type="button"
                    onClick={() => openShareModal(file)}
                    aria-label="共有設定"
                    title="共有設定"
                    className={`h-8 w-8 rounded-full border inline-flex items-center justify-center cursor-pointer ${
                      file.shareEnabled
                        ? 'border-[var(--brand)] bg-[var(--brand-tint)] text-[var(--brand)]'
                        : 'border-[#C4D0CA] hover:bg-white text-[#222222]'
                    }`}
                  >
                    <Share2 className="w-3.5 h-3.5" />
                  </button>

                  {deleteConfirm?.kind === 'file' && deleteConfirm.id === file.id ? (
                    <>
                      <button
                        type="button"
                        onClick={() => void handleDelete({ kind: 'file', id: file.id })}
                        className="h-8 px-2 rounded-[3px] bg-[#C83232] text-white text-[11.5px] font-bold cursor-pointer"
                      >
                        削除
                      </button>
                      <button
                        type="button"
                        onClick={() => setDeleteConfirm(null)}
                        className="h-8 px-2 rounded-[3px] border border-[#C4D0CA] bg-white text-[11.5px] cursor-pointer"
                      >
                        戻す
                      </button>
                    </>
                  ) : (
                    <button
                      type="button"
                      onClick={() => setDeleteConfirm({ kind: 'file', id: file.id })}
                      aria-label="削除"
                      title="削除"
                      className="h-8 w-8 rounded-full hover:bg-[#FDF2F2] text-[#888888] hover:text-[#C83232] inline-flex items-center justify-center cursor-pointer"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                    </button>
                  )}
                </div>
              </div>
            ))}
          </div>
        )}
      </div>

      {/* Rename Modal */}
      {renameTarget && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/45">
          <div className="w-full max-w-sm bg-white rounded-[3px] border border-[#9FB0A8] p-4 space-y-3 shadow-xl">
            <h2 className="text-[14px] font-bold text-[#111111]">名称変更</h2>
            <input
              type="text"
              value={renameTarget.name}
              onChange={(e) => setRenameTarget({ ...renameTarget, name: e.target.value })}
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

      {/* Preview Modal */}
      {previewFile && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-3 sm:p-6 bg-black/55">
          <div className="w-full max-w-4xl max-h-[90dvh] bg-white rounded-[3px] border border-[#9FB0A8] flex flex-col overflow-hidden shadow-2xl">
            <div className="px-4 py-3 border-b border-[#DCE3DF] flex items-center justify-between gap-2 bg-[#F4F8F6]">
              <span className="text-[13.5px] font-bold text-[#111111] truncate">
                {previewFile.filename}
              </span>
              <div className="flex items-center gap-1.5 shrink-0">
                <button
                  type="button"
                  onClick={() => void handleDownload(previewFile)}
                  className="h-8 px-3 rounded-[3px] bg-[var(--brand)] text-white text-[12px] font-bold inline-flex items-center gap-1 cursor-pointer"
                >
                  <Download className="w-3.5 h-3.5" />
                  ダウンロード
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setPreviewFile(null);
                    if (previewUrl) URL.revokeObjectURL(previewUrl);
                    setPreviewUrl(null);
                    setPreviewText(null);
                  }}
                  aria-label="閉じる"
                  className="w-8 h-8 rounded-full hover:bg-[#E2E8E5] inline-flex items-center justify-center cursor-pointer"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>
            </div>
            <div className="flex-1 overflow-auto bg-[#F0F3F1] p-4 flex items-center justify-center min-h-[300px]">
              {previewLoading ? (
                <span className="text-[13px] text-[#555555]">読み込み中...</span>
              ) : previewText !== null ? (
                <pre className="w-full bg-white p-4 rounded-[3px] border border-[#C4D0CA] text-[12.5px] whitespace-pre-wrap break-words font-mono max-h-[70dvh] overflow-auto">
                  {previewText}
                </pre>
              ) : previewUrl && previewFile.contentType === 'application/pdf' ? (
                <iframe
                  src={previewUrl}
                  title={previewFile.filename}
                  className="w-full h-[72dvh] bg-white border border-[#C4D0CA]"
                />
              ) : previewUrl ? (
                <img
                  src={previewUrl}
                  alt={previewFile.filename}
                  className="max-w-full max-h-[72dvh] object-contain"
                />
              ) : null}
            </div>
          </div>
        </div>
      )}

      {/* Rich File Share Modal */}
      {shareFile && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/45">
          <div
            role="dialog"
            aria-modal="true"
            aria-label="ファイル共有設定"
            className="w-full max-w-md bg-white rounded-[3px] border border-[#9FB0A8] shadow-2xl overflow-hidden"
          >
            <div className="px-4 py-3 border-b border-[#DCE3DF] bg-[#F4F8F6] flex items-center justify-between gap-2">
              <div className="flex items-center gap-2 min-w-0">
                <Share2 className="w-4 h-4 text-[var(--brand)] shrink-0" />
                <h2 className="text-[14px] font-bold text-[#111111] truncate">ファイル共有設定</h2>
              </div>
              <button
                type="button"
                onClick={() => setShareFile(null)}
                aria-label="閉じる"
                className="w-8 h-8 rounded-full hover:bg-[#E2E8E5] inline-flex items-center justify-center cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="p-4 sm:p-5 space-y-4">
              <div className="text-[12.5px] text-[#555555] truncate">
                対象：<span className="font-bold text-[#111111]">{shareFile.filename}</span>
              </div>

              <label className="flex items-center justify-between p-3 rounded-[3px] border border-[#C4D0CA] bg-[#FBFDFC] cursor-pointer">
                <span className="text-[13px] font-bold text-[#111111]">共有リンクを有効にする</span>
                <input
                  type="checkbox"
                  checked={shareFile.shareEnabled}
                  disabled={shareBusy}
                  onChange={(e) => void updateShare({ shareEnabled: e.target.checked })}
                  className="w-4 h-4 accent-[var(--brand)] cursor-pointer"
                />
              </label>

              {shareFile.shareEnabled && shareFile.shareToken && (
                <>
                  <div className="flex items-stretch gap-2">
                    <input
                      type="text"
                      readOnly
                      value={buildShareUrl(shareFile.shareToken)}
                      onFocus={(e) => e.currentTarget.select()}
                      className="flex-1 min-w-0 h-10 px-2.5 rounded-[3px] border border-[#C4D0CA] bg-[#F4F6F5] text-[12px]"
                    />
                    <button
                      type="button"
                      onClick={() => void handleCopyShareUrl()}
                      className="h-10 px-3 rounded-[3px] bg-[var(--brand)] text-white text-[12px] font-bold inline-flex items-center gap-1 shrink-0 cursor-pointer"
                    >
                      {copiedUrl ? <Check className="w-3.5 h-3.5" /> : <Copy className="w-3.5 h-3.5" />}
                      {copiedUrl ? '済' : 'コピー'}
                    </button>
                  </div>

                  {/* Password */}
                  <div className="space-y-1.5 pt-2 border-t border-[#E7ECE9]">
                    <div className="flex items-center justify-between">
                      <label className="text-[12px] font-bold text-[#333333]">
                        閲覧パスワード（任意）
                      </label>
                      {shareFile.hasSharePassword && (
                        <button
                          type="button"
                          disabled={shareBusy}
                          onClick={() => void updateShare({ clearSharePassword: true })}
                          className="text-[11px] font-semibold text-[#C83232] hover:underline cursor-pointer"
                        >
                          パスワード解除
                        </button>
                      )}
                    </div>
                    <div className="flex gap-2">
                      <input
                        type="password"
                        value={sharePasswordInput}
                        onChange={(e) => setSharePasswordInput(e.target.value)}
                        placeholder={
                          shareFile.hasSharePassword ? '設定済（変更する場合のみ入力）' : 'パスワードを設定'
                        }
                        className="flex-1 h-9 px-2.5 rounded-[3px] border border-[#C4D0CA] text-[12.5px]"
                      />
                      <button
                        type="button"
                        disabled={shareBusy || !sharePasswordInput.trim()}
                        onClick={() => void updateShare({ sharePassword: sharePasswordInput.trim() })}
                        className="h-9 px-3 rounded-[3px] border border-[var(--brand)] text-[var(--brand)] text-[12px] font-bold disabled:opacity-40 cursor-pointer"
                      >
                        設定
                      </button>
                    </div>
                  </div>

                  {/* Expiry Date */}
                  <div className="space-y-1.5">
                    <div className="flex items-center justify-between">
                      <label className="text-[12px] font-bold text-[#333333]">
                        有効期限（任意）
                      </label>
                      {shareFile.shareExpiresAt && (
                        <button
                          type="button"
                          disabled={shareBusy}
                          onClick={() => {
                            setShareExpiryInput('');
                            void updateShare({ shareExpiresAt: null });
                          }}
                          className="text-[11px] font-semibold text-[#666666] hover:underline cursor-pointer"
                        >
                          無期限にする
                        </button>
                      )}
                    </div>
                    <div className="flex gap-2">
                      <input
                        type="date"
                        value={shareExpiryInput}
                        onChange={(e) => setShareExpiryInput(e.target.value)}
                        className="flex-1 h-9 px-2.5 rounded-[3px] border border-[#C4D0CA] text-[12.5px] tabular-nums"
                      />
                      <button
                        type="button"
                        disabled={shareBusy || !shareExpiryInput}
                        onClick={() =>
                          void updateShare({ shareExpiresAt: `${shareExpiryInput}T23:59:59.000Z` })
                        }
                        className="h-9 px-3 rounded-[3px] border border-[var(--brand)] text-[var(--brand)] text-[12px] font-bold disabled:opacity-40 cursor-pointer"
                      >
                        保存
                      </button>
                    </div>
                  </div>

                  <div className="flex items-center justify-between pt-2 border-t border-[#E7ECE9] text-[11.5px] text-[#555555]">
                    <span className="tabular-nums">ダウンロード数：{shareFile.downloadCount}回</span>
                    <button
                      type="button"
                      disabled={shareBusy}
                      onClick={() => void updateShare({ regenerateShareToken: true })}
                      className="inline-flex items-center gap-1 text-[#444444] hover:text-[var(--brand)] cursor-pointer"
                    >
                      <RefreshCw className="w-3 h-3" />
                      URL再発行
                    </button>
                  </div>
                </>
              )}

              <div className="flex justify-end pt-2 border-t border-[#E7ECE9]">
                <button
                  type="button"
                  onClick={() => setShareFile(null)}
                  className="h-9 px-4 rounded-[3px] border border-[#C4D0CA] text-[12.5px] font-bold cursor-pointer"
                >
                  閉じる
                </button>
              </div>
            </div>
          </div>
        </div>
      )}
    </main>
  );
}
