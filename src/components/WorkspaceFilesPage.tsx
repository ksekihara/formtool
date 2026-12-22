import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  CheckSquare,
  ChevronLeft,
  ChevronRight,
  Clock,
  Download,
  Eye,
  File as FileIcon,
  FileSpreadsheet,
  FileText,
  Folder,
  FolderInput,
  FolderPlus,
  HardDrive,
  Image as ImageIcon,
  Info,
  LayoutGrid,
  Link2,
  List,
  Lock,
  Menu,
  PanelRightClose,
  Plus,
  Presentation,
  Search,
  Share2,
  Square,
  Star,
  Trash2,
  Upload,
  Users,
  X,
  ZoomIn,
  ZoomOut,
} from 'lucide-react';
import { WorkspaceShareModal } from './WorkspaceShareModal';
import { formatFileSize, workspaceApi } from '../lib/workspaceApi';
import type { WorkspaceFileRecord, WorkspaceFolderRecord } from '../types/workspace';

interface WorkspaceFilesPageProps {
  token: string | null;
  onNavigate?: (path: string) => void;
}

type DriveSection = 'my' | 'shared' | 'starred' | 'links' | 'recent';
type FileTypeFilter = 'all' | 'image' | 'pdf' | 'doc' | 'sheet' | 'other';
type SortKey = 'updated' | 'name' | 'size';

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

function matchesTypeFilter(mime: string, filter: FileTypeFilter): boolean {
  if (filter === 'all') return true;
  const m = (mime || '').toLowerCase();
  if (filter === 'image') return m.startsWith('image/');
  if (filter === 'pdf') return m === 'application/pdf';
  if (filter === 'doc') return m.startsWith('text/') || m.includes('word') || m.includes('document');
  if (filter === 'sheet') return m.includes('spreadsheet') || m.includes('csv') || m.includes('excel');
  return (
    !m.startsWith('image/') &&
    m !== 'application/pdf' &&
    !m.startsWith('text/') &&
    !m.includes('spreadsheet') &&
    !m.includes('csv') &&
    !m.includes('excel') &&
    !m.includes('word') &&
    !m.includes('document')
  );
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

function FileTypeIcon({ mime, large = false }: { mime: string; large?: boolean }) {
  const m = (mime || '').toLowerCase();
  const cls = large ? 'w-9 h-9 shrink-0' : 'w-5 h-5 shrink-0';
  if (m.startsWith('image/')) return <ImageIcon className={`${cls} text-[#2E5C4E]`} />;
  if (m.includes('spreadsheet') || m.includes('csv') || m.includes('excel')) {
    return <FileSpreadsheet className={`${cls} text-[#1E6B43]`} />;
  }
  if (m.includes('pdf') || m.startsWith('text/')) {
    return <FileText className={`${cls} text-[#3A5A8C]`} />;
  }
  return <FileIcon className={`${cls} text-[#666666]`} />;
}

export function WorkspaceFilesPage({ token, onNavigate }: WorkspaceFilesPageProps) {
  const [folders, setFolders] = useState<WorkspaceFolderRecord[]>([]);
  const [files, setFiles] = useState<WorkspaceFileRecord[]>([]);
  const [section, setSection] = useState<DriveSection>('my');
  const [currentFolderId, setCurrentFolderId] = useState<string | null>(null);
  const [search, setSearch] = useState('');
  const [typeFilter, setTypeFilter] = useState<FileTypeFilter>('all');
  const [sortKey, setSortKey] = useState<SortKey>('updated');
  const [layoutMode, setLayoutMode] = useState<'list' | 'grid'>('list');
  const [loading, setLoading] = useState(true);
  const [uploading, setUploading] = useState(false);
  const [uploadProgressText, setUploadProgressText] = useState<string | null>(null);
  const [draggingExternal, setDraggingExternal] = useState(false);
  const [draggingFileId, setDraggingFileId] = useState<string | null>(null);
  const [dropFolderId, setDropFolderId] = useState<string | '__root__' | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  // Sidebars & menus
  const [mobileNavOpen, setMobileNavOpen] = useState(false);
  const [newMenuOpen, setNewMenuOpen] = useState(false);
  const [inspectorOpen, setInspectorOpen] = useState<boolean>(() =>
    typeof window !== 'undefined' && window.innerWidth >= 1280
  );

  // Selected item for details panel
  const [focusedItem, setFocusedItem] = useState<{ kind: 'file' | 'folder'; id: string } | null>(
    null
  );
  const [memoDraft, setMemoDraft] = useState('');
  const [memoSaving, setMemoSaving] = useState(false);

  // Multi-select checkboxes for batch ops
  const [selectedFileIds, setSelectedFileIds] = useState<Set<string>>(new Set());
  const [bulkMoveOpen, setBulkMoveOpen] = useState(false);

  // Create folder UI
  const [newFolderOpen, setNewFolderOpen] = useState(false);
  const [newFolderName, setNewFolderName] = useState('');

  // Rename / Delete
  const [renameTarget, setRenameTarget] = useState<{
    kind: 'file' | 'folder';
    id: string;
    name: string;
  } | null>(null);
  const [deleteConfirm, setDeleteConfirm] = useState<{ kind: 'file' | 'folder'; id: string } | null>(
    null
  );

  // Preview modal
  const [previewFile, setPreviewFile] = useState<WorkspaceFileRecord | null>(null);
  const [previewUrl, setPreviewUrl] = useState<string | null>(null);
  const [previewText, setPreviewText] = useState<string | null>(null);
  const [previewLoading, setPreviewLoading] = useState(false);
  const [previewZoom, setPreviewZoom] = useState(1);

  // Unified Share modal (for both files and folders!)
  const [shareTarget, setShareTarget] = useState<
    | { kind: 'file'; item: WorkspaceFileRecord; initialTab: 'portal' | 'external' }
    | { kind: 'folder'; item: WorkspaceFolderRecord }
    | null
  >(null);
  const [shareBusy, setShareBusy] = useState(false);

  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const newMenuRef = useRef<HTMLDivElement | null>(null);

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

  useEffect(() => {
    if (!newMenuOpen) return;
    const onDown = (e: MouseEvent) => {
      if (newMenuRef.current && !newMenuRef.current.contains(e.target as Node)) {
        setNewMenuOpen(false);
      }
    };
    window.addEventListener('mousedown', onDown);
    return () => window.removeEventListener('mousedown', onDown);
  }, [newMenuOpen]);

  const focusedFile = useMemo(
    () => (focusedItem?.kind === 'file' ? files.find((f) => f.id === focusedItem.id) || null : null),
    [focusedItem, files]
  );
  const focusedFolder = useMemo(
    () =>
      focusedItem?.kind === 'folder' ? folders.find((f) => f.id === focusedItem.id) || null : null,
    [focusedItem, folders]
  );

  useEffect(() => {
    setMemoDraft(focusedFile?.memo || '');
  }, [focusedFile?.id, focusedFile?.memo]);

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
    let list = folders.filter((f) => {
      if (q) return f.name.toLowerCase().includes(q);
      if (section === 'shared') {
        return currentFolderId
          ? f.parentId === currentFolderId
          : Boolean(f.isSharedWithMe || (f.sharedWithCount || 0) > 0);
      }
      if (section === 'starred') return Boolean(f.isStarred);
      if (section === 'links' || section === 'recent') return false;
      return f.parentId === currentFolderId;
    });
    if (sortKey === 'name') {
      list = [...list].sort((a, b) => a.name.localeCompare(b.name, 'ja'));
    } else {
      list = [...list].sort((a, b) => (b.updatedAt || '').localeCompare(a.updatedAt || ''));
    }
    return list;
  }, [folders, section, currentFolderId, search, sortKey]);

  const visibleFiles = useMemo(() => {
    const q = search.trim().toLowerCase();
    let list = files.filter((f) => {
      if (!matchesTypeFilter(f.contentType, typeFilter)) return false;
      if (q) return f.filename.toLowerCase().includes(q) || (f.memo || '').toLowerCase().includes(q);
      if (section === 'shared') {
        return currentFolderId
          ? f.folderId === currentFolderId
          : Boolean(f.isSharedWithMe || (f.sharedWithCount || 0) > 0);
      }
      if (section === 'starred') return Boolean(f.isStarred);
      if (section === 'links') return f.shareEnabled;
      if (section === 'recent') return true;
      return f.folderId === currentFolderId;
    });
    list = [...list].sort((a, b) => {
      if (sortKey === 'name') return a.filename.localeCompare(b.filename, 'ja');
      if (sortKey === 'size') return (b.sizeBytes || 0) - (a.sizeBytes || 0);
      return (b.updatedAt || b.createdAt || '').localeCompare(a.updatedAt || a.createdAt || '');
    });
    return section === 'recent' ? list.slice(0, 40) : list;
  }, [files, section, currentFolderId, search, typeFilter, sortKey]);

  const previewableList = useMemo(
    () => visibleFiles.filter((f) => isPreviewable(f.contentType) !== null),
    [visibleFiles]
  );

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
          folderId: section === 'my' || currentFolderId ? currentFolderId : null,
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

  const handleToggleFolderStar = async (folder: WorkspaceFolderRecord) => {
    try {
      const next = !folder.isStarred;
      await workspaceApi.renameFolder(token, folder.id, folder.name, next);
      setFolders((prev) =>
        prev.map((f) => (f.id === folder.id ? { ...f, isStarred: next } : f))
      );
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'スターの更新に失敗しました。');
    }
  };

  const handleToggleFileStar = async (file: WorkspaceFileRecord) => {
    try {
      const res = await workspaceApi.updateFile(token, file.id, { isStarred: !file.isStarred });
      setFiles((prev) => prev.map((f) => (f.id === res.file.id ? res.file : f)));
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'スターの更新に失敗しました。');
    }
  };

  const handleSaveMemo = async () => {
    if (!focusedFile) return;
    setMemoSaving(true);
    try {
      const res = await workspaceApi.updateFile(token, focusedFile.id, { memo: memoDraft });
      setFiles((prev) => prev.map((f) => (f.id === res.file.id ? res.file : f)));
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'メモの保存に失敗しました。');
    } finally {
      setMemoSaving(false);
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
        setSelectedFileIds((prev) => {
          const next = new Set(prev);
          next.delete(target.id);
          return next;
        });
      }
      if (focusedItem?.id === target.id) setFocusedItem(null);
      setDeleteConfirm(null);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : '削除に失敗しました。');
    }
  };

  const toggleSelectFile = (id: string) => {
    setSelectedFileIds((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  };

  const handleBulkAction = async (
    action: 'move' | 'star' | 'delete',
    opts?: { folderId?: string | null; starred?: boolean }
  ) => {
    const fileIds = Array.from(selectedFileIds);
    if (fileIds.length === 0) return;
    setErrorMsg(null);
    try {
      await workspaceApi.bulkFiles(token, {
        action,
        fileIds,
        folderId: opts?.folderId,
        starred: opts?.starred,
      });
      await loadAll();
      setSelectedFileIds(new Set());
      setBulkMoveOpen(false);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : '一括操作に失敗しました。');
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
    setPreviewZoom(1);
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

  const stepPreview = (delta: number) => {
    if (!previewFile || previewableList.length <= 1) return;
    const idx = previewableList.findIndex((f) => f.id === previewFile.id);
    if (idx < 0) return;
    const nextIdx = (idx + delta + previewableList.length) % previewableList.length;
    void openPreview(previewableList[nextIdx]);
  };

  const updateFileShare = async (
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
      setShareTarget((prev) =>
        prev && prev.kind === 'file' && prev.item.id === res.file.id
          ? { ...prev, item: res.file }
          : prev
      );
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : '共有設定の更新に失敗しました。');
    } finally {
      setShareBusy(false);
    }
  };

  const totalUsedBytes = useMemo(
    () => files.reduce((acc, f) => acc + (f.sizeBytes || 0), 0),
    [files]
  );

  const storageQuotaBytes = 200 * 1024 * 1024;
  const storagePct = Math.min(100, Math.round((totalUsedBytes / storageQuotaBytes) * 100));

  const switchSection = (next: DriveSection) => {
    setSection(next);
    setCurrentFolderId(null);
    setSearch('');
    setSelectedFileIds(new Set());
    setMobileNavOpen(false);
  };

  const sectionLabel =
    section === 'my'
      ? 'マイファイル'
      : section === 'shared'
      ? '共有された項目'
      : section === 'starred'
      ? 'スター付き'
      : section === 'links'
      ? '共有リンク中'
      : '最近追加';

  const navItems: { key: DriveSection; label: string; icon: typeof HardDrive; count?: number }[] = [
    { key: 'my', label: 'マイファイル', icon: HardDrive },
    {
      key: 'shared',
      label: '共有された項目',
      icon: Users,
      count:
        files.filter((f) => f.isSharedWithMe).length +
        folders.filter((f) => f.isSharedWithMe).length,
    },
    {
      key: 'starred',
      label: 'スター付き',
      icon: Star,
      count:
        files.filter((f) => f.isStarred).length + folders.filter((f) => f.isStarred).length,
    },
    {
      key: 'links',
      label: '共有リンク中',
      icon: Link2,
      count: files.filter((f) => f.shareEnabled).length,
    },
    { key: 'recent', label: '最近追加', icon: Clock },
  ];

  const renderSidebar = () => (
    <div className="flex flex-col h-full p-3 gap-3 bg-[#FBFDFC]">
      {/* + 新規 Dropdown */}
      <div className="relative" ref={newMenuRef}>
        <button
          type="button"
          onClick={() => setNewMenuOpen((v) => !v)}
          className="w-full h-10 px-3 rounded-[3px] bg-[var(--brand)] hover:bg-[var(--brand-dark)] text-white text-[13px] font-bold inline-flex items-center justify-center gap-1.5 shadow-[0_1px_3px_rgba(0,0,0,0.12)] cursor-pointer"
        >
          <Plus className="w-4 h-4" />
          新規
        </button>

        {newMenuOpen && (
          <div className="absolute left-0 right-0 top-11 z-40 bg-white border border-[#9FB0A8] rounded-[3px] shadow-xl py-1 text-[12.5px]">
            <button
              type="button"
              onClick={() => {
                setNewMenuOpen(false);
                setNewFolderOpen(true);
              }}
              className="w-full px-3 py-2 text-left hover:bg-[#F2F6F4] flex items-center gap-2 cursor-pointer"
            >
              <FolderPlus className="w-4 h-4 text-[var(--brand)]" />
              フォルダを作成
            </button>
            <button
              type="button"
              onClick={() => {
                setNewMenuOpen(false);
                fileInputRef.current?.click();
              }}
              className="w-full px-3 py-2 text-left hover:bg-[#F2F6F4] flex items-center gap-2 cursor-pointer"
            >
              <Upload className="w-4 h-4 text-[var(--brand)]" />
              ファイルをアップロード
            </button>
            {onNavigate && (
              <>
                <div className="my-1 border-t border-[#E7ECE9]" />
                <button
                  type="button"
                  onClick={() => {
                    setNewMenuOpen(false);
                    onNavigate('/admin/docs');
                  }}
                  className="w-full px-3 py-2 text-left hover:bg-[#F2F6F4] flex items-center gap-2 cursor-pointer"
                >
                  <FileText className="w-4 h-4 text-[#2B579A]" />
                  ドキュメント作成
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setNewMenuOpen(false);
                    onNavigate('/admin/sheets');
                  }}
                  className="w-full px-3 py-2 text-left hover:bg-[#F2F6F4] flex items-center gap-2 cursor-pointer"
                >
                  <FileSpreadsheet className="w-4 h-4 text-[#1E6B43]" />
                  スプレッドシート作成
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setNewMenuOpen(false);
                    onNavigate('/admin/slides');
                  }}
                  className="w-full px-3 py-2 text-left hover:bg-[#F2F6F4] flex items-center gap-2 cursor-pointer"
                >
                  <Presentation className="w-4 h-4 text-[#B45309]" />
                  スライド作成
                </button>
              </>
            )}
          </div>
        )}
      </div>

      {/* Nav Views */}
      <nav className="flex-1 overflow-y-auto space-y-0.5">
        {navItems.map(({ key, label, icon: Icon, count }) => {
          const active = section === key;
          return (
            <button
              key={key}
              type="button"
              onClick={() => switchSection(key)}
              onDragOver={
                key === 'my'
                  ? (e) => {
                      if (draggingFileId) {
                        e.preventDefault();
                        setDropFolderId('__root__');
                      }
                    }
                  : undefined
              }
              onDragLeave={key === 'my' ? () => setDropFolderId(null) : undefined}
              onDrop={
                key === 'my'
                  ? (e) => {
                      if (draggingFileId) {
                        e.preventDefault();
                        void handleMoveFile(draggingFileId, null);
                        setDraggingFileId(null);
                        setDropFolderId(null);
                      }
                    }
                  : undefined
              }
              className={`w-full px-2.5 h-9 rounded-[3px] text-[12.5px] font-semibold flex items-center justify-between gap-2 cursor-pointer transition-colors ${
                dropFolderId === '__root__' && key === 'my'
                  ? 'bg-[var(--brand-tint)] ring-1 ring-[var(--brand)] text-[var(--brand)]'
                  : active
                  ? 'bg-[var(--brand-tint)] text-[var(--brand)] font-bold'
                  : 'text-[#333333] hover:bg-[#EEF2F0]'
              }`}
            >
              <span className="flex items-center gap-2 truncate">
                <Icon className="w-4 h-4 shrink-0" />
                <span className="truncate">{label}</span>
              </span>
              {typeof count === 'number' && count > 0 && (
                <span className="text-[10.5px] text-[#666666] tabular-nums shrink-0">{count}</span>
              )}
            </button>
          );
        })}
      </nav>

      {/* Storage Usage */}
      <div className="pt-3 border-t border-[#DCE3DF] space-y-1.5">
        <div className="flex items-center justify-between text-[11px] text-[#555555] tabular-nums">
          <span>保存容量</span>
          <span>{files.length}件</span>
        </div>
        <div className="h-1.5 w-full bg-[#DCE3DF] rounded-full overflow-hidden">
          <div
            className="h-full bg-[var(--brand)] transition-all"
            style={{ width: `${Math.max(storagePct, files.length > 0 ? 2 : 0)}%` }}
          />
        </div>
        <div className="text-[11px] text-[#555555] tabular-nums">
          {formatFileSize(totalUsedBytes)} 使用中（1ファイル上限15MB）
        </div>
      </div>
    </div>
  );

  return (
    <div
      className="flex-1 flex min-h-0 bg-white overflow-hidden relative"
      onDragOver={(e) => {
        if (e.dataTransfer.types.includes('Files')) {
          e.preventDefault();
          setDraggingExternal(true);
        }
      }}
      onDragLeave={(e) => {
        if (e.currentTarget === e.target) setDraggingExternal(false);
      }}
      onDrop={(e) => {
        if (e.dataTransfer.files?.length) {
          e.preventDefault();
          setDraggingExternal(false);
          void handleUploadFiles(e.dataTransfer.files);
        }
      }}
    >
      <input
        ref={fileInputRef}
        type="file"
        multiple
        className="hidden"
        onChange={(e) => {
          if (e.target.files) void handleUploadFiles(e.target.files);
        }}
      />

      {/* Drag & drop overlay */}
      {draggingExternal && (
        <div className="fixed inset-0 z-50 pointer-events-none bg-[var(--brand)]/10 border-4 border-dashed border-[var(--brand)] flex items-center justify-center">
          <div className="px-6 py-4 rounded-[3px] bg-white border border-[var(--brand)] shadow-xl text-[15px] font-bold text-[var(--brand)] flex items-center gap-2">
            <Upload className="w-5 h-5" />
            ここにドロップしてアップロード
          </div>
        </div>
      )}

      {/* Desktop Left Sidebar */}
      <aside className="hidden md:flex w-[220px] shrink-0 flex-col border-r border-[#DCE3DF]">
        {renderSidebar()}
      </aside>

      {/* Mobile Nav Drawer */}
      {mobileNavOpen && (
        <div className="fixed inset-0 z-40 md:hidden flex">
          <div className="fixed inset-0 bg-black/40" onClick={() => setMobileNavOpen(false)} />
          <aside className="relative z-10 w-[240px] max-w-[80vw] h-full bg-[#FBFDFC] border-r border-[#DCE3DF] shadow-2xl">
            <div className="px-3 py-2 border-b border-[#DCE3DF] flex items-center justify-between">
              <span className="text-[13px] font-bold text-[#111111]">ファイル管理</span>
              <button
                type="button"
                onClick={() => setMobileNavOpen(false)}
                aria-label="閉じる"
                className="w-8 h-8 rounded-full hover:bg-[#E7ECE9] inline-flex items-center justify-center cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            {renderSidebar()}
          </aside>
        </div>
      )}

      {/* Center Browser */}
      <section className="flex-1 min-w-0 flex flex-col bg-white overflow-hidden">
        {/* Top Toolbar */}
        <div className="shrink-0 px-3 sm:px-4 py-2 border-b border-[#DCE3DF] flex flex-wrap items-center gap-2 bg-white">
          <button
            type="button"
            onClick={() => setMobileNavOpen(true)}
            aria-label="メニュー"
            className="md:hidden h-9 w-9 rounded-full hover:bg-[#F2F6F4] inline-flex items-center justify-center cursor-pointer shrink-0"
          >
            <Menu className="w-4 h-4" />
          </button>

          {/* Search */}
          <div className="relative flex-1 min-w-[160px] max-w-[440px]">
            <Search className="w-4 h-4 text-[#7A8781] absolute left-2.5 top-1/2 -translate-y-1/2 pointer-events-none" />
            <input
              type="search"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="ファイル・フォルダ・メモを検索"
              className="w-full h-9 pl-9 pr-2.5 rounded-[3px] border border-[#C4D0CA] bg-[#F7FAF8] focus:bg-white text-[13px] focus:outline-none focus:border-[var(--brand)]"
            />
          </div>

          <select
            aria-label="種別フィルタ"
            value={typeFilter}
            onChange={(e) => setTypeFilter(e.target.value as FileTypeFilter)}
            className="h-9 px-2 rounded-[3px] border border-[#C4D0CA] bg-white text-[12px] font-semibold cursor-pointer"
          >
            <option value="all">すべて</option>
            <option value="image">画像</option>
            <option value="pdf">PDF</option>
            <option value="doc">文書</option>
            <option value="sheet">表</option>
            <option value="other">その他</option>
          </select>

          <select
            aria-label="並び替え"
            value={sortKey}
            onChange={(e) => setSortKey(e.target.value as SortKey)}
            className="h-9 px-2 rounded-[3px] border border-[#C4D0CA] bg-white text-[12px] font-semibold cursor-pointer"
          >
            <option value="updated">更新日順</option>
            <option value="name">名前順</option>
            <option value="size">サイズ順</option>
          </select>

          <div className="inline-flex border border-[#C4D0CA] rounded-[3px] overflow-hidden shrink-0">
            <button
              type="button"
              onClick={() => setLayoutMode('list')}
              aria-label="リスト表示"
              title="リスト表示"
              className={`h-9 w-9 inline-flex items-center justify-center cursor-pointer ${
                layoutMode === 'list' ? 'bg-[var(--brand-tint)] text-[var(--brand)]' : 'bg-white text-[#555555]'
              }`}
            >
              <List className="w-4 h-4" />
            </button>
            <button
              type="button"
              onClick={() => setLayoutMode('grid')}
              aria-label="グリッド表示"
              title="グリッド表示"
              className={`h-9 w-9 inline-flex items-center justify-center border-l border-[#C4D0CA] cursor-pointer ${
                layoutMode === 'grid' ? 'bg-[var(--brand-tint)] text-[var(--brand)]' : 'bg-white text-[#555555]'
              }`}
            >
              <LayoutGrid className="w-4 h-4" />
            </button>
          </div>

          <button
            type="button"
            onClick={() => setInspectorOpen((v) => !v)}
            aria-label="詳細パネル切替"
            title="詳細・共有情報"
            className={`h-9 w-9 rounded-full border inline-flex items-center justify-center cursor-pointer shrink-0 ${
              inspectorOpen
                ? 'border-[var(--brand)] bg-[var(--brand-tint)] text-[var(--brand)]'
                : 'border-[#C4D0CA] hover:bg-[#F5F8F6] text-[#444444]'
            }`}
          >
            <Info className="w-4 h-4" />
          </button>
        </div>

        {/* Breadcrumb + Quick actions */}
        <div className="shrink-0 px-3 sm:px-4 py-2 border-b border-[#E7ECE9] flex flex-wrap items-center justify-between gap-2 bg-[#FBFDFC]">
          <nav aria-label="フォルダ階層" className="flex items-center flex-wrap gap-1 text-[13px] min-w-0">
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
              {sectionLabel}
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

          <div className="flex items-center gap-1.5 shrink-0">
            <button
              type="button"
              onClick={() => setNewFolderOpen((v) => !v)}
              className="h-7 px-2.5 rounded-[3px] border border-[#C4D0CA] bg-white hover:bg-[#F2F6F4] text-[11.5px] font-bold text-[#333333] inline-flex items-center gap-1 cursor-pointer"
            >
              <FolderPlus className="w-3.5 h-3.5 text-[var(--brand)]" />
              <span className="hidden sm:inline">フォルダ</span>
            </button>
            <button
              type="button"
              disabled={uploading}
              onClick={() => fileInputRef.current?.click()}
              className="h-7 px-2.5 rounded-[3px] bg-[var(--brand)] hover:bg-[var(--brand-dark)] text-white text-[11.5px] font-bold inline-flex items-center gap-1 cursor-pointer disabled:opacity-60"
            >
              <Upload className="w-3.5 h-3.5" />
              <span className="hidden sm:inline">アップロード</span>
            </button>
          </div>
        </div>

        {/* Batch Action Bar */}
        {selectedFileIds.size > 0 && (
          <div className="shrink-0 px-3 sm:px-4 py-2 border-b border-[var(--brand)] bg-[var(--brand-tint)] flex flex-wrap items-center justify-between gap-2 text-[12px]">
            <div className="flex items-center gap-2 font-bold text-[var(--brand)]">
              <span className="tabular-nums">{selectedFileIds.size} 件選択中</span>
              <button
                type="button"
                onClick={() => setSelectedFileIds(new Set())}
                className="text-[11px] underline cursor-pointer font-semibold"
              >
                解除
              </button>
            </div>
            <div className="flex flex-wrap items-center gap-1.5">
              <button
                type="button"
                onClick={() => setBulkMoveOpen((v) => !v)}
                className="h-7 px-2.5 rounded-[3px] border border-[var(--brand)] bg-white text-[var(--brand)] font-bold inline-flex items-center gap-1 cursor-pointer"
              >
                <FolderInput className="w-3.5 h-3.5" />
                一括移動
              </button>
              <button
                type="button"
                onClick={() => void handleBulkAction('star', { starred: true })}
                className="h-7 px-2.5 rounded-[3px] border border-[var(--brand)] bg-white text-[var(--brand)] font-bold inline-flex items-center gap-1 cursor-pointer"
              >
                <Star className="w-3.5 h-3.5" />
                スター
              </button>
              <button
                type="button"
                onClick={() => void handleBulkAction('delete')}
                className="h-7 px-2.5 rounded-[3px] bg-[#C83232] text-white font-bold inline-flex items-center gap-1 cursor-pointer"
              >
                <Trash2 className="w-3.5 h-3.5" />
                一括削除
              </button>
            </div>
          </div>
        )}

        {bulkMoveOpen && selectedFileIds.size > 0 && (
          <div className="shrink-0 px-3 sm:px-4 py-2 border-b border-[#DCE3DF] bg-[#F6FAF8] flex flex-wrap items-center gap-2 text-[12px]">
            <span className="font-bold text-[#333333]">移動先フォルダ：</span>
            <button
              type="button"
              onClick={() => void handleBulkAction('move', { folderId: null })}
              className="h-7 px-2.5 rounded-[3px] border border-[#C4D0CA] bg-white hover:bg-[#EAF4EE] cursor-pointer"
            >
              マイファイル（最上位）
            </button>
            {folders.map((fo) => (
              <button
                key={fo.id}
                type="button"
                onClick={() => void handleBulkAction('move', { folderId: fo.id })}
                className="h-7 px-2.5 rounded-[3px] border border-[#C4D0CA] bg-white hover:bg-[#EAF4EE] inline-flex items-center gap-1 cursor-pointer"
              >
                <Folder className="w-3 h-3 text-[var(--brand)]" />
                {fo.name}
              </button>
            ))}
          </div>
        )}

        {/* Inline New Folder */}
        {newFolderOpen && (
          <div className="shrink-0 px-3 sm:px-4 py-2.5 border-b border-[#DCE3DF] bg-[#F4F8F6] flex flex-wrap items-center gap-2">
            <input
              type="text"
              value={newFolderName}
              onChange={(e) => setNewFolderName(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter') void handleCreateFolder();
              }}
              placeholder="新しいフォルダ名"
              autoFocus
              className="flex-1 min-w-[180px] h-9 px-2.5 rounded-[3px] border border-[#C4D0CA] bg-white text-[13px] focus:outline-none focus:border-[var(--brand)]"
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

        {uploadProgressText && (
          <div className="shrink-0 px-4 py-2 border-b border-[var(--brand)] bg-[var(--brand-tint)] text-[12px] font-semibold text-[var(--brand)]">
            {uploadProgressText}
          </div>
        )}

        {errorMsg && (
          <div className="shrink-0 px-4 py-2 border-b border-[#E5B8B8] bg-[#FDF2F2] text-[12px] text-[#A82020] flex items-center justify-between gap-2">
            <span>{errorMsg}</span>
            <button
              type="button"
              onClick={() => setErrorMsg(null)}
              aria-label="閉じる"
              className="cursor-pointer"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        )}

        {/* Scrollable Content */}
        <div className="flex-1 overflow-y-auto p-3 sm:p-4">
          {loading ? (
            <div className="py-12 text-center text-[13px] text-[#666666]">読み込み中...</div>
          ) : visibleFolders.length === 0 && visibleFiles.length === 0 ? (
            <div className="h-full min-h-[260px] flex flex-col items-center justify-center text-center space-y-2 border-2 border-dashed border-[#DCE3DF] rounded-[3px] p-8">
              <Upload className="w-8 h-8 text-[#9AA6A0]" />
              <p className="text-[14px] font-bold text-[#333333]">
                {search ? '一致する項目はありません。' : 'ファイルがまだありません。'}
              </p>
              <p className="text-[12px] text-[#777777]">
                画面内のどこにでもファイルをドラッグ＆ドロップして追加できます。
              </p>
            </div>
          ) : layoutMode === 'grid' ? (
            <div className="space-y-5">
              {visibleFolders.length > 0 && (
                <div className="space-y-2">
                  <div className="text-[11.5px] font-bold text-[#666666]">フォルダ</div>
                  <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-4 xl:grid-cols-5 gap-2.5">
                    {visibleFolders.map((folder) => {
                      const focused = focusedItem?.kind === 'folder' && focusedItem.id === folder.id;
                      const isDropTarget = dropFolderId === folder.id;
                      return (
                        <div
                          key={folder.id}
                          onClick={() => setFocusedItem({ kind: 'folder', id: folder.id })}
                          onDoubleClick={() => {
                            setCurrentFolderId(folder.id);
                            setSearch('');
                          }}
                          onDragOver={(e) => {
                            if (draggingFileId) {
                              e.preventDefault();
                              setDropFolderId(folder.id);
                            }
                          }}
                          onDragLeave={() => setDropFolderId(null)}
                          onDrop={(e) => {
                            if (draggingFileId) {
                              e.preventDefault();
                              void handleMoveFile(draggingFileId, folder.id);
                              setDraggingFileId(null);
                              setDropFolderId(null);
                            }
                          }}
                          className={`group p-3 rounded-[3px] border cursor-pointer transition-colors flex items-center justify-between gap-2 ${
                            isDropTarget
                              ? 'border-2 border-[var(--brand)] bg-[var(--brand-tint)]'
                              : focused
                              ? 'border-[var(--brand)] bg-[var(--brand-tint)]'
                              : 'border-[#DCE3DF] bg-[#FBFDFC] hover:bg-[#F2F6F4]'
                          }`}
                        >
                          <div className="flex items-center gap-2 min-w-0">
                            <Folder className="w-5 h-5 text-[var(--brand)] shrink-0" />
                            <span className="text-[12.5px] font-bold text-[#111111] truncate">
                              {folder.name}
                            </span>
                          </div>
                          {(folder.sharedWithCount || 0) > 0 && (
                            <Users className="w-3.5 h-3.5 text-[var(--brand)] shrink-0" />
                          )}
                        </div>
                      );
                    })}
                  </div>
                </div>
              )}

              {visibleFiles.length > 0 && (
                <div className="space-y-2">
                  <div className="text-[11.5px] font-bold text-[#666666]">ファイル</div>
                  <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-4 xl:grid-cols-5 gap-3">
                    {visibleFiles.map((file) => {
                      const focused = focusedItem?.kind === 'file' && focusedItem.id === file.id;
                      const selected = selectedFileIds.has(file.id);
                      return (
                        <div
                          key={file.id}
                          draggable={file.myAccess !== 'viewer'}
                          onDragStart={() => setDraggingFileId(file.id)}
                          onDragEnd={() => {
                            setDraggingFileId(null);
                            setDropFolderId(null);
                          }}
                          onClick={() => setFocusedItem({ kind: 'file', id: file.id })}
                          onDoubleClick={() => void openPreview(file)}
                          className={`group rounded-[3px] border flex flex-col overflow-hidden cursor-pointer transition-colors ${
                            focused || selected
                              ? 'border-[var(--brand)] bg-[var(--brand-tint)]'
                              : 'border-[#DCE3DF] bg-white hover:bg-[#F7FAF8]'
                          }`}
                        >
                          <div className="h-28 bg-[#F4F7F5] flex items-center justify-center relative border-b border-[#E7ECE9]">
                            <FileTypeIcon mime={file.contentType} large />
                            <button
                              type="button"
                              aria-label="選択"
                              onClick={(e) => {
                                e.stopPropagation();
                                toggleSelectFile(file.id);
                              }}
                              className={`absolute top-1.5 left-1.5 w-6 h-6 rounded-[2px] flex items-center justify-center cursor-pointer ${
                                selected
                                  ? 'text-[var(--brand)] bg-white'
                                  : 'text-[#888888] bg-white/80 opacity-100 md:opacity-0 md:group-hover:opacity-100'
                              }`}
                            >
                              {selected ? (
                                <CheckSquare className="w-4 h-4" />
                              ) : (
                                <Square className="w-4 h-4" />
                              )}
                            </button>
                            <button
                              type="button"
                              aria-label="スター"
                              onClick={(e) => {
                                e.stopPropagation();
                                void handleToggleFileStar(file);
                              }}
                              className={`absolute top-1.5 right-1.5 w-6 h-6 rounded-full flex items-center justify-center cursor-pointer ${
                                file.isStarred
                                  ? 'text-[#C88A00]'
                                  : 'text-[#9AA6A0] opacity-100 md:opacity-0 md:group-hover:opacity-100'
                              }`}
                            >
                              <Star
                                className="w-4 h-4"
                                fill={file.isStarred ? 'currentColor' : 'none'}
                              />
                            </button>
                          </div>
                          <div className="p-2.5 space-y-1">
                            <div className="text-[12.5px] font-semibold text-[#111111] truncate">
                              {file.filename}
                            </div>
                            <div className="flex items-center justify-between text-[10.5px] text-[#666666] tabular-nums">
                              <span>{formatFileSize(file.sizeBytes)}</span>
                              <span className="flex items-center gap-1">
                                {(file.sharedWithCount || 0) > 0 && (
                                  <Users className="w-3 h-3 text-[var(--brand)]" />
                                )}
                                {file.shareEnabled && (
                                  <Link2 className="w-3 h-3 text-[var(--brand)]" />
                                )}
                              </span>
                            </div>
                          </div>
                        </div>
                      );
                    })}
                  </div>
                </div>
              )}
            </div>
          ) : (
            <div className="border border-[#DCE3DF] rounded-[3px] overflow-x-auto bg-white">
              <table className="w-full border-collapse text-[12.5px] min-w-[540px]">
                <thead>
                  <tr className="bg-[#F4F7F5] border-b border-[#DCE3DF] text-[#555555] text-[11.5px]">
                    <th className="w-9 py-2 px-2 text-center">
                      {visibleFiles.length > 0 && (
                        <button
                          type="button"
                          aria-label="すべて選択"
                          onClick={() => {
                            if (selectedFileIds.size === visibleFiles.length) {
                              setSelectedFileIds(new Set());
                            } else {
                              setSelectedFileIds(new Set(visibleFiles.map((f) => f.id)));
                            }
                          }}
                          className="cursor-pointer inline-flex items-center justify-center"
                        >
                          {selectedFileIds.size === visibleFiles.length &&
                          visibleFiles.length > 0 ? (
                            <CheckSquare className="w-4 h-4 text-[var(--brand)]" />
                          ) : (
                            <Square className="w-4 h-4" />
                          )}
                        </button>
                      )}
                    </th>
                    <th className="py-2 px-2 text-left font-bold">名前</th>
                    <th className="py-2 px-2 text-left font-bold hidden lg:table-cell w-28">
                      オーナー
                    </th>
                    <th className="py-2 px-2 text-left font-bold w-24">更新日</th>
                    <th className="py-2 px-2 text-right font-bold w-24">サイズ</th>
                    <th className="py-2 px-3 text-right font-bold w-40">操作</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#E7ECE9]">
                  {visibleFolders.map((folder) => {
                    const focused = focusedItem?.kind === 'folder' && focusedItem.id === folder.id;
                    const isDropTarget = dropFolderId === folder.id;
                    return (
                      <tr
                        key={folder.id}
                        onClick={() => setFocusedItem({ kind: 'folder', id: folder.id })}
                        onDoubleClick={() => {
                          setCurrentFolderId(folder.id);
                          setSearch('');
                        }}
                        onDragOver={(e) => {
                          if (draggingFileId) {
                            e.preventDefault();
                            setDropFolderId(folder.id);
                          }
                        }}
                        onDragLeave={() => setDropFolderId(null)}
                        onDrop={(e) => {
                          if (draggingFileId) {
                            e.preventDefault();
                            void handleMoveFile(draggingFileId, folder.id);
                            setDraggingFileId(null);
                            setDropFolderId(null);
                          }
                        }}
                        className={`cursor-pointer transition-colors ${
                          isDropTarget
                            ? 'bg-[var(--brand-tint)] ring-2 ring-inset ring-[var(--brand)]'
                            : focused
                            ? 'bg-[var(--brand-tint)]'
                            : 'hover:bg-[#F7FAF8]'
                        }`}
                      >
                        <td className="py-2.5 px-2 text-center">
                          <button
                            type="button"
                            aria-label="スター"
                            onClick={(e) => {
                              e.stopPropagation();
                              void handleToggleFolderStar(folder);
                            }}
                            className={`cursor-pointer ${
                              folder.isStarred ? 'text-[#C88A00]' : 'text-[#BCC6C1]'
                            }`}
                          >
                            <Star
                              className="w-3.5 h-3.5"
                              fill={folder.isStarred ? 'currentColor' : 'none'}
                            />
                          </button>
                        </td>
                        <td className="py-2.5 px-2">
                          <button
                            type="button"
                            onClick={(e) => {
                              e.stopPropagation();
                              setCurrentFolderId(folder.id);
                              setSearch('');
                            }}
                            className="flex items-center gap-2.5 text-left font-bold text-[#111111] hover:text-[var(--brand)] cursor-pointer max-w-full"
                          >
                            <Folder className="w-4.5 h-4.5 text-[var(--brand)] shrink-0" />
                            <span className="truncate">{folder.name}</span>
                            {(folder.isSharedWithMe || (folder.sharedWithCount || 0) > 0) && (
                              <span className="inline-flex items-center gap-0.5 text-[10.5px] font-semibold text-[var(--brand)] shrink-0">
                                <Users className="w-3 h-3" />
                                {folder.isSharedWithMe ? '共有' : `${folder.sharedWithCount}人`}
                              </span>
                            )}
                          </button>
                        </td>
                        <td className="py-2.5 px-2 text-[#666666] hidden lg:table-cell truncate">
                          {folder.ownerName || '自分'}
                        </td>
                        <td className="py-2.5 px-2 text-[#666666] tabular-nums">
                          {formatShortDate(folder.updatedAt)}
                        </td>
                        <td className="py-2.5 px-2 text-right text-[#888888]">—</td>
                        <td className="py-2.5 px-3 text-right" onClick={(e) => e.stopPropagation()}>
                          <div className="inline-flex items-center gap-1">
                            <button
                              type="button"
                              title="ポータル内で共有"
                              aria-label="フォルダ共有"
                              onClick={() => setShareTarget({ kind: 'folder', item: folder })}
                              className={`h-7 w-7 rounded-full border inline-flex items-center justify-center cursor-pointer ${
                                (folder.sharedWithCount || 0) > 0
                                  ? 'border-[var(--brand)] bg-[var(--brand-tint)] text-[var(--brand)]'
                                  : 'border-[#C4D0CA] hover:bg-white text-[#444444]'
                              }`}
                            >
                              <Share2 className="w-3.5 h-3.5" />
                            </button>
                            {folder.myAccess !== 'viewer' && (
                              <>
                                <button
                                  type="button"
                                  onClick={() =>
                                    setRenameTarget({
                                      kind: 'folder',
                                      id: folder.id,
                                      name: folder.name,
                                    })
                                  }
                                  className="h-7 px-2 rounded-[3px] border border-[#C4D0CA] bg-white text-[11px] font-semibold cursor-pointer"
                                >
                                  名前
                                </button>
                                {deleteConfirm?.kind === 'folder' &&
                                deleteConfirm.id === folder.id ? (
                                  <button
                                    type="button"
                                    onClick={() =>
                                      void handleDelete({ kind: 'folder', id: folder.id })
                                    }
                                    className="h-7 px-2 rounded-[3px] bg-[#C83232] text-white text-[11px] font-bold cursor-pointer"
                                  >
                                    確定
                                  </button>
                                ) : (
                                  <button
                                    type="button"
                                    aria-label="フォルダ削除"
                                    onClick={() =>
                                      setDeleteConfirm({ kind: 'folder', id: folder.id })
                                    }
                                    className="h-7 w-7 rounded-full hover:bg-[#FDF2F2] text-[#888888] hover:text-[#C83232] inline-flex items-center justify-center cursor-pointer"
                                  >
                                    <Trash2 className="w-3.5 h-3.5" />
                                  </button>
                                )}
                              </>
                            )}
                          </div>
                        </td>
                      </tr>
                    );
                  })}

                  {visibleFiles.map((file) => {
                    const focused = focusedItem?.kind === 'file' && focusedItem.id === file.id;
                    const selected = selectedFileIds.has(file.id);
                    return (
                      <tr
                        key={file.id}
                        draggable={file.myAccess !== 'viewer'}
                        onDragStart={() => setDraggingFileId(file.id)}
                        onDragEnd={() => {
                          setDraggingFileId(null);
                          setDropFolderId(null);
                        }}
                        onClick={() => setFocusedItem({ kind: 'file', id: file.id })}
                        onDoubleClick={() => void openPreview(file)}
                        className={`cursor-pointer transition-colors ${
                          focused || selected ? 'bg-[var(--brand-tint)]' : 'hover:bg-[#F7FAF8]'
                        }`}
                      >
                        <td className="py-2.5 px-2 text-center" onClick={(e) => e.stopPropagation()}>
                          <button
                            type="button"
                            aria-label="選択"
                            onClick={() => toggleSelectFile(file.id)}
                            className="cursor-pointer inline-flex items-center justify-center"
                          >
                            {selected ? (
                              <CheckSquare className="w-4 h-4 text-[var(--brand)]" />
                            ) : (
                              <Square className="w-4 h-4 text-[#9AA6A0]" />
                            )}
                          </button>
                        </td>
                        <td className="py-2.5 px-2">
                          <div className="flex items-center gap-2 min-w-0">
                            <FileTypeIcon mime={file.contentType} />
                            <button
                              type="button"
                              onClick={(e) => {
                                e.stopPropagation();
                                void openPreview(file);
                              }}
                              className="font-semibold text-[#111111] hover:text-[var(--brand)] hover:underline truncate text-left cursor-pointer"
                            >
                              {file.filename}
                            </button>
                            <button
                              type="button"
                              aria-label="スター"
                              onClick={(e) => {
                                e.stopPropagation();
                                void handleToggleFileStar(file);
                              }}
                              className={`shrink-0 cursor-pointer ${
                                file.isStarred ? 'text-[#C88A00]' : 'text-[#D0D7D3] hover:text-[#C88A00]'
                              }`}
                            >
                              <Star
                                className="w-3.5 h-3.5"
                                fill={file.isStarred ? 'currentColor' : 'none'}
                              />
                            </button>
                            {(file.isSharedWithMe || (file.sharedWithCount || 0) > 0) && (
                              <span className="inline-flex items-center gap-0.5 text-[10.5px] font-semibold text-[#1D4E89] shrink-0">
                                <Users className="w-3 h-3" />
                                {file.isSharedWithMe ? '共有' : `${file.sharedWithCount}人`}
                              </span>
                            )}
                            {file.shareEnabled && (
                              <span className="inline-flex items-center gap-0.5 text-[10.5px] font-semibold text-[var(--brand)] shrink-0">
                                <Link2 className="w-3 h-3" />
                                {file.hasSharePassword && <Lock className="w-3 h-3" />}
                              </span>
                            )}
                          </div>
                        </td>
                        <td className="py-2.5 px-2 text-[#666666] hidden lg:table-cell truncate">
                          {file.ownerName || '自分'}
                        </td>
                        <td className="py-2.5 px-2 text-[#666666] tabular-nums">
                          {formatShortDate(file.updatedAt || file.createdAt)}
                        </td>
                        <td className="py-2.5 px-2 text-right text-[#666666] tabular-nums">
                          {formatFileSize(file.sizeBytes)}
                        </td>
                        <td className="py-2.5 px-3 text-right" onClick={(e) => e.stopPropagation()}>
                          <div className="inline-flex items-center gap-1">
                            {isPreviewable(file.contentType) && (
                              <button
                                type="button"
                                onClick={() => void openPreview(file)}
                                aria-label="プレビュー"
                                title="プレビュー"
                                className="h-7 w-7 rounded-full border border-[#C4D0CA] hover:bg-white inline-flex items-center justify-center cursor-pointer"
                              >
                                <Eye className="w-3.5 h-3.5" />
                              </button>
                            )}
                            <button
                              type="button"
                              onClick={() => void handleDownload(file)}
                              aria-label="ダウンロード"
                              title="ダウンロード"
                              className="h-7 w-7 rounded-full border border-[#C4D0CA] hover:bg-white inline-flex items-center justify-center cursor-pointer"
                            >
                              <Download className="w-3.5 h-3.5" />
                            </button>
                            <button
                              type="button"
                              onClick={() =>
                                setShareTarget({ kind: 'file', item: file, initialTab: 'portal' })
                              }
                              aria-label="共有"
                              title="ポータル内共有・外部リンク"
                              className={`h-7 w-7 rounded-full border inline-flex items-center justify-center cursor-pointer ${
                                file.shareEnabled || (file.sharedWithCount || 0) > 0
                                  ? 'border-[var(--brand)] bg-[var(--brand-tint)] text-[var(--brand)]'
                                  : 'border-[#C4D0CA] hover:bg-white'
                              }`}
                            >
                              <Share2 className="w-3.5 h-3.5" />
                            </button>
                            {file.myAccess !== 'viewer' &&
                              (deleteConfirm?.kind === 'file' && deleteConfirm.id === file.id ? (
                                <button
                                  type="button"
                                  onClick={() => void handleDelete({ kind: 'file', id: file.id })}
                                  className="h-7 px-2 rounded-[3px] bg-[#C83232] text-white text-[11px] font-bold cursor-pointer"
                                >
                                  確定
                                </button>
                              ) : (
                                <button
                                  type="button"
                                  onClick={() => setDeleteConfirm({ kind: 'file', id: file.id })}
                                  aria-label="削除"
                                  title="削除"
                                  className="h-7 w-7 rounded-full hover:bg-[#FDF2F2] text-[#888888] hover:text-[#C83232] inline-flex items-center justify-center cursor-pointer"
                                >
                                  <Trash2 className="w-3.5 h-3.5" />
                                </button>
                              ))}
                          </div>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}
        </div>
      </section>

      {/* Right Details & Sharing Inspector */}
      {inspectorOpen && (
        <aside className="hidden lg:flex w-[290px] xl:w-[310px] shrink-0 flex-col border-l border-[#DCE3DF] bg-[#FBFDFC] overflow-y-auto">
          <div className="px-3.5 py-2.5 border-b border-[#DCE3DF] flex items-center justify-between">
            <span className="text-[12.5px] font-bold text-[#111111]">詳細・共有情報</span>
            <button
              type="button"
              onClick={() => setInspectorOpen(false)}
              aria-label="詳細パネルを閉じる"
              className="w-7 h-7 rounded-full hover:bg-[#E7ECE9] inline-flex items-center justify-center cursor-pointer"
            >
              <PanelRightClose className="w-4 h-4 text-[#555555]" />
            </button>
          </div>

          {!focusedFile && !focusedFolder ? (
            <div className="p-5 text-center text-[12px] text-[#666666] space-y-2">
              <Info className="w-6 h-6 mx-auto text-[#9AA6A0]" />
              <p>ファイルまたはフォルダをクリックすると、詳細情報や共有設定を確認できます。</p>
            </div>
          ) : focusedFolder ? (
            <div className="p-4 space-y-4">
              <div className="flex flex-col items-center gap-2 py-4 border border-[#DCE3DF] rounded-[3px] bg-white">
                <Folder className="w-10 h-10 text-[var(--brand)]" />
                <div className="text-[13.5px] font-bold text-[#111111] text-center px-3 break-words">
                  {focusedFolder.name}
                </div>
              </div>
              <div className="space-y-2 text-[12px]">
                <div className="flex justify-between gap-2">
                  <span className="text-[#666666]">オーナー</span>
                  <span className="font-semibold text-[#111111] truncate">
                    {focusedFolder.ownerName || '自分'}
                  </span>
                </div>
                <div className="flex justify-between gap-2">
                  <span className="text-[#666666]">更新日</span>
                  <span className="tabular-nums">{formatShortDate(focusedFolder.updatedAt)}</span>
                </div>
                <div className="flex justify-between gap-2">
                  <span className="text-[#666666]">ポータル内共有</span>
                  <span className="font-semibold text-[var(--brand)] tabular-nums">
                    {(focusedFolder.sharedWithCount || 0) > 0
                      ? `${focusedFolder.sharedWithCount}人`
                      : '未設定'}
                  </span>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setShareTarget({ kind: 'folder', item: focusedFolder })}
                className="w-full h-9 rounded-[3px] bg-[var(--brand)] hover:bg-[var(--brand-dark)] text-white text-[12.5px] font-bold inline-flex items-center justify-center gap-1.5 cursor-pointer"
              >
                <Users className="w-4 h-4" />
                ポータル内ユーザーと共有
              </button>
              <p className="text-[11px] text-[#666666] leading-relaxed">
                フォルダを共有すると、中にあるファイルにも同じアクセス権が自動的に適用されます。
              </p>
            </div>
          ) : focusedFile ? (
            <div className="p-4 space-y-4">
              <div className="flex flex-col items-center gap-2 py-4 px-3 border border-[#DCE3DF] rounded-[3px] bg-white">
                <FileTypeIcon mime={focusedFile.contentType} large />
                <div className="text-[13px] font-bold text-[#111111] text-center break-all">
                  {focusedFile.filename}
                </div>
              </div>

              <div className="grid grid-cols-2 gap-1.5">
                {isPreviewable(focusedFile.contentType) && (
                  <button
                    type="button"
                    onClick={() => void openPreview(focusedFile)}
                    className="h-8 rounded-[3px] border border-[#C4D0CA] bg-white hover:bg-[#F2F6F4] text-[11.5px] font-bold inline-flex items-center justify-center gap-1 cursor-pointer"
                  >
                    <Eye className="w-3.5 h-3.5" />
                    プレビュー
                  </button>
                )}
                <button
                  type="button"
                  onClick={() => void handleDownload(focusedFile)}
                  className="h-8 rounded-[3px] border border-[#C4D0CA] bg-white hover:bg-[#F2F6F4] text-[11.5px] font-bold inline-flex items-center justify-center gap-1 cursor-pointer"
                >
                  <Download className="w-3.5 h-3.5" />
                  DL
                </button>
              </div>

              <div className="space-y-1.5">
                <button
                  type="button"
                  onClick={() =>
                    setShareTarget({ kind: 'file', item: focusedFile, initialTab: 'portal' })
                  }
                  className="w-full h-9 rounded-[3px] bg-[var(--brand)] hover:bg-[var(--brand-dark)] text-white text-[12px] font-bold inline-flex items-center justify-center gap-1.5 cursor-pointer"
                >
                  <Users className="w-4 h-4" />
                  ポータル内ユーザーと共有
                </button>
                <button
                  type="button"
                  onClick={() =>
                    setShareTarget({ kind: 'file', item: focusedFile, initialTab: 'external' })
                  }
                  className="w-full h-9 rounded-[3px] border border-[var(--brand)] text-[var(--brand)] hover:bg-[var(--brand-tint)] text-[12px] font-bold inline-flex items-center justify-center gap-1.5 cursor-pointer"
                >
                  <Link2 className="w-4 h-4" />
                  {focusedFile.shareEnabled ? '外部共有リンク設定（有効）' : '外部共有リンクを発行'}
                </button>
              </div>

              <div className="space-y-2 pt-3 border-t border-[#DCE3DF] text-[12px]">
                <div className="flex justify-between gap-2">
                  <span className="text-[#666666]">サイズ</span>
                  <span className="tabular-nums font-semibold">
                    {formatFileSize(focusedFile.sizeBytes)}
                  </span>
                </div>
                <div className="flex justify-between gap-2">
                  <span className="text-[#666666]">オーナー</span>
                  <span className="font-semibold truncate">{focusedFile.ownerName || '自分'}</span>
                </div>
                <div className="flex justify-between gap-2">
                  <span className="text-[#666666]">追加日</span>
                  <span className="tabular-nums">{formatShortDate(focusedFile.createdAt)}</span>
                </div>
                <div className="flex justify-between gap-2">
                  <span className="text-[#666666]">DL回数</span>
                  <span className="tabular-nums">{focusedFile.downloadCount}回</span>
                </div>
                {focusedFile.myAccess !== 'viewer' && (
                  <div className="pt-1">
                    <label className="block text-[11px] font-bold text-[#555555] mb-1">
                      フォルダ移動
                    </label>
                    <select
                      value={focusedFile.folderId || ''}
                      onChange={(e) =>
                        void handleMoveFile(focusedFile.id, e.target.value || null)
                      }
                      className="w-full h-8 px-2 rounded-[3px] border border-[#C4D0CA] bg-white text-[12px] cursor-pointer"
                    >
                      <option value="">マイファイル（最上位）</option>
                      {folders.map((fo) => (
                        <option key={fo.id} value={fo.id}>
                          {fo.name}
                        </option>
                      ))}
                    </select>
                  </div>
                )}
              </div>

              {/* Memo */}
              <div className="space-y-1.5 pt-3 border-t border-[#DCE3DF]">
                <label className="block text-[11.5px] font-bold text-[#444444]">メモ</label>
                <textarea
                  rows={3}
                  disabled={focusedFile.myAccess === 'viewer'}
                  value={memoDraft}
                  onChange={(e) => setMemoDraft(e.target.value)}
                  placeholder="ファイルの用途や補足メモ..."
                  className="w-full p-2 rounded-[3px] border border-[#C4D0CA] bg-white text-[12px] disabled:bg-[#F5F7F6]"
                />
                {focusedFile.myAccess !== 'viewer' && (
                  <button
                    type="button"
                    disabled={memoSaving}
                    onClick={() => void handleSaveMemo()}
                    className="h-8 px-3 rounded-[3px] border border-[var(--brand)] text-[var(--brand)] hover:bg-[var(--brand-tint)] text-[11.5px] font-bold cursor-pointer disabled:opacity-50"
                  >
                    {memoSaving ? '保存中...' : 'メモを保存'}
                  </button>
                )}
              </div>
            </div>
          ) : null}
        </aside>
      )}

      {/* Rename Modal */}
      {renameTarget && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/45">
          <div className="w-full max-w-sm bg-white rounded-[3px] border border-[#9FB0A8] p-4 space-y-3 shadow-xl">
            <h2 className="text-[14px] font-bold text-[#111111]">名称変更</h2>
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

      {/* Upgraded Preview Modal (zoom + prev/next) */}
      {previewFile && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-3 sm:p-6 bg-black/60">
          <div className="w-full max-w-5xl max-h-[92dvh] bg-white rounded-[3px] border border-[#9FB0A8] flex flex-col overflow-hidden shadow-2xl">
            <div className="px-3 sm:px-4 py-2.5 border-b border-[#DCE3DF] flex items-center justify-between gap-2 bg-[#F4F8F6]">
              <span className="text-[13.5px] font-bold text-[#111111] truncate">
                {previewFile.filename}
              </span>
              <div className="flex items-center gap-1.5 shrink-0">
                {isPreviewable(previewFile.contentType) === 'image' && (
                  <div className="hidden sm:inline-flex items-center border border-[#C4D0CA] rounded-[3px] bg-white overflow-hidden">
                    <button
                      type="button"
                      onClick={() => setPreviewZoom((z) => Math.max(0.5, z - 0.25))}
                      aria-label="縮小"
                      className="h-8 w-8 inline-flex items-center justify-center hover:bg-[#F2F6F4] cursor-pointer"
                    >
                      <ZoomOut className="w-3.5 h-3.5" />
                    </button>
                    <button
                      type="button"
                      onClick={() => setPreviewZoom(1)}
                      className="h-8 px-2 text-[11px] font-bold tabular-nums border-x border-[#C4D0CA] cursor-pointer"
                    >
                      {Math.round(previewZoom * 100)}%
                    </button>
                    <button
                      type="button"
                      onClick={() => setPreviewZoom((z) => Math.min(3, z + 0.25))}
                      aria-label="拡大"
                      className="h-8 w-8 inline-flex items-center justify-center hover:bg-[#F2F6F4] cursor-pointer"
                    >
                      <ZoomIn className="w-3.5 h-3.5" />
                    </button>
                  </div>
                )}
                {previewableList.length > 1 && (
                  <div className="inline-flex items-center gap-1">
                    <button
                      type="button"
                      onClick={() => stepPreview(-1)}
                      aria-label="前のファイル"
                      className="h-8 w-8 rounded-full border border-[#C4D0CA] bg-white hover:bg-[#F2F6F4] inline-flex items-center justify-center cursor-pointer"
                    >
                      <ChevronLeft className="w-4 h-4" />
                    </button>
                    <button
                      type="button"
                      onClick={() => stepPreview(1)}
                      aria-label="次のファイル"
                      className="h-8 w-8 rounded-full border border-[#C4D0CA] bg-white hover:bg-[#F2F6F4] inline-flex items-center justify-center cursor-pointer"
                    >
                      <ChevronRight className="w-4 h-4" />
                    </button>
                  </div>
                )}
                <button
                  type="button"
                  onClick={() => void handleDownload(previewFile)}
                  className="h-8 px-3 rounded-[3px] bg-[var(--brand)] text-white text-[12px] font-bold inline-flex items-center gap-1 cursor-pointer"
                >
                  <Download className="w-3.5 h-3.5" />
                  <span className="hidden sm:inline">ダウンロード</span>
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
            <div className="flex-1 overflow-auto bg-[#F0F3F1] p-4 flex items-center justify-center min-h-[320px]">
              {previewLoading ? (
                <span className="text-[13px] text-[#555555]">読み込み中...</span>
              ) : previewText !== null ? (
                <pre className="w-full bg-white p-4 rounded-[3px] border border-[#C4D0CA] text-[12.5px] whitespace-pre-wrap break-words font-mono max-h-[74dvh] overflow-auto">
                  {previewText}
                </pre>
              ) : previewUrl && previewFile.contentType === 'application/pdf' ? (
                <iframe
                  src={previewUrl}
                  title={previewFile.filename}
                  className="w-full h-[76dvh] bg-white border border-[#C4D0CA]"
                />
              ) : previewUrl ? (
                <img
                  src={previewUrl}
                  alt={previewFile.filename}
                  style={{ transform: `scale(${previewZoom})`, transformOrigin: 'center' }}
                  className="max-w-full max-h-[76dvh] object-contain transition-transform"
                />
              ) : null}
            </div>
          </div>
        </div>
      )}

      {/* Unified Portal + External Share Modal */}
      {shareTarget && shareTarget.kind === 'file' && (
        <WorkspaceShareModal
          token={token}
          resourceType="file"
          resourceId={shareTarget.item.id}
          title={shareTarget.item.filename}
          initialTab={shareTarget.initialTab}
          shareEnabled={shareTarget.item.shareEnabled}
          shareToken={shareTarget.item.shareToken}
          hasSharePassword={shareTarget.item.hasSharePassword}
          shareExpiresAt={shareTarget.item.shareExpiresAt}
          downloadCount={shareTarget.item.downloadCount}
          busy={shareBusy}
          onClose={() => setShareTarget(null)}
          onToggleEnabled={(enabled) =>
            updateFileShare(shareTarget.item.id, { shareEnabled: enabled })
          }
          onRegenerate={() =>
            updateFileShare(shareTarget.item.id, { regenerateShareToken: true })
          }
          onUpdateFileShare={(patch) => updateFileShare(shareTarget.item.id, patch)}
          onCollaboratorsChanged={(count) => {
            setFiles((prev) =>
              prev.map((f) =>
                f.id === shareTarget.item.id ? { ...f, sharedWithCount: count } : f
              )
            );
          }}
        />
      )}

      {shareTarget && shareTarget.kind === 'folder' && (
        <WorkspaceShareModal
          token={token}
          resourceType="folder"
          resourceId={shareTarget.item.id}
          title={`フォルダ: ${shareTarget.item.name}`}
          initialTab="portal"
          hideExternalTab
          shareEnabled={false}
          shareToken={null}
          onClose={() => setShareTarget(null)}
          onToggleEnabled={async () => {}}
          onCollaboratorsChanged={(count) => {
            setFolders((prev) =>
              prev.map((f) =>
                f.id === shareTarget.item.id ? { ...f, sharedWithCount: count } : f
              )
            );
          }}
        />
      )}
    </div>
  );
}
