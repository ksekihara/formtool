import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { TopLoadingTrigger } from './TopLoadingBar';
import {
  CheckSquare,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  Clock,
  Copy,
  Download,
  ExternalLink,
  Eye,
  File as FileIcon,
  FileSpreadsheet,
  FileText,
  Folder,
  FolderInput,
  FolderOpen,
  FolderPlus,
  HardDrive,
  Image as ImageIcon,
  Info,
  LayoutGrid,
  Link2,
  List,
  Lock,
  Menu,
  MoreVertical,
  PanelRightClose,
  Pause,
  Pencil,
  Play,
  Plus,
  RotateCcw,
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
import { useUiPreferences } from '../lib/uiPreferences';
import {
  buildNativePdfShareUrl,
  buildShareUrl,
  formatEta,
  formatFileSize,
  workspaceApi,
} from '../lib/workspaceApi';
import type {
  ResumableUploadProgress,
  ResumableUploadSessionInfo,
} from '../lib/workspaceApi';
import type { WorkspaceFileRecord, WorkspaceFolderRecord } from '../types/workspace';

interface WorkspaceFilesPageProps {
  token: string | null;
  onNavigate?: (path: string) => void;
}

type DriveSection = 'my' | 'shared' | 'starred' | 'links' | 'recent' | 'trash';
type FileTypeFilter = 'all' | 'image' | 'pdf' | 'doc' | 'sheet' | 'other';
type SortKey = 'updated' | 'name' | 'size';

const MAX_BYTES = 10 * 1024 * 1024 * 1024; // 10 GiB
const MAX_INLINE_IMAGE_BYTES = 25 * 1024 * 1024;
const MAX_INLINE_TEXT_BYTES = 5 * 1024 * 1024;
const STREAM_DOWNLOAD_THRESHOLD_BYTES = 30 * 1024 * 1024;

const FOLDER_COLORS = [
  { key: '', label: '標準', hex: '#2E5C4E' },
  { key: '#3B82F6', label: 'ブルー', hex: '#3B82F6' },
  { key: '#10B981', label: 'グリーン', hex: '#10B981' },
  { key: '#F59E0B', label: 'アンバー', hex: '#F59E0B' },
  { key: '#EF4444', label: 'レッド', hex: '#EF4444' },
  { key: '#8B5CF6', label: 'パープル', hex: '#8B5CF6' },
  { key: '#EC4899', label: 'ピンク', hex: '#EC4899' },
  { key: '#64748B', label: 'スレート', hex: '#64748B' },
];

function isImageMime(mime: string): boolean {
  const m = (mime || '').split(';')[0].trim().toLowerCase();
  return ['image/png', 'image/jpeg', 'image/jpg', 'image/gif', 'image/webp', 'image/bmp'].includes(m);
}

function isPdfMime(mime: string, filename?: string): boolean {
  return (
    (mime || '').toLowerCase().includes('pdf') ||
    Boolean(filename && filename.toLowerCase().endsWith('.pdf'))
  );
}

function isTextMime(mime: string): boolean {
  const m = (mime || '').split(';')[0].trim().toLowerCase();
  return m === 'text/plain' || m === 'text/csv';
}

function matchesTypeFilter(file: WorkspaceFileRecord, filter: FileTypeFilter): boolean {
  if (filter === 'all') return true;
  const m = (file.contentType || '').toLowerCase();
  if (filter === 'image') return isImageMime(m);
  if (filter === 'pdf') return isPdfMime(m, file.filename);
  if (filter === 'doc') return m.startsWith('text/') || m.includes('word') || m.includes('document');
  if (filter === 'sheet') return m.includes('spreadsheet') || m.includes('csv') || m.includes('excel');
  return (
    !isImageMime(m) &&
    !isPdfMime(m, file.filename) &&
    !m.startsWith('text/') &&
    !m.includes('spreadsheet') &&
    !m.includes('csv') &&
    !m.includes('excel') &&
    !m.includes('word') &&
    !m.includes('document')
  );
}

function formatShortDate(iso: string): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '';
  return `${d.getFullYear()}/${String(d.getMonth() + 1).padStart(2, '0')}/${String(d.getDate()).padStart(2, '0')}`;
}

function FileTypeIcon({ mime, filename, large = false }: { mime: string; filename?: string; large?: boolean }) {
  const m = (mime || '').toLowerCase();
  const cls = large ? 'w-10 h-10 shrink-0' : 'w-5 h-5 shrink-0';
  if (isImageMime(m)) return <ImageIcon className={`${cls} text-[#2E5C4E]`} />;
  if (isPdfMime(m, filename)) return <FileText className={`${cls} text-[#B91C1C]`} />;
  if (m.includes('spreadsheet') || m.includes('csv') || m.includes('excel')) {
    return <FileSpreadsheet className={`${cls} text-[#1E6B43]`} />;
  }
  if (m.startsWith('text/')) return <FileText className={`${cls} text-[#3A5A8C]`} />;
  return <FileIcon className={`${cls} text-[#666666]`} />;
}

export function WorkspaceFilesPage({ token }: WorkspaceFilesPageProps) {
  const [prefs, updatePrefs] = useUiPreferences();

  const [folders, setFolders] = useState<WorkspaceFolderRecord[]>([]);
  const [files, setFiles] = useState<WorkspaceFileRecord[]>([]);
  const [section, setSection] = useState<DriveSection>('my');
  const [currentFolderId, setCurrentFolderId] = useState<string | null>(null);
  const [expandedFolderIds, setExpandedFolderIds] = useState<Set<string>>(new Set());
  const [search, setSearch] = useState('');
  const [typeFilter, setTypeFilter] = useState<FileTypeFilter>('all');
  const [sortKey, setSortKey] = useState<SortKey>('updated');
  const layoutMode = prefs.filesLayoutMode;
  const setLayoutMode = (val: 'list' | 'grid') => updatePrefs(() => ({ filesLayoutMode: val }));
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
    chunkBytes: number;
    status: ResumableUploadProgress['status'];
    attempt: number;
    resumedFromBytes: number;
  } | null>(null);
  const [pausedUpload, setPausedUpload] = useState<{
    files: File[];
    startIndex: number;
    folderId: string | null;
    loadedBytes: number;
    totalBytes: number;
    percent: number;
  } | null>(null);
  const [pendingSessions, setPendingSessions] = useState<ResumableUploadSessionInfo[]>([]);
  const uploadAbortRef = useRef<AbortController | null>(null);
  const uploadPausedFlagRef = useRef(false);
  const [draggingExternal, setDraggingExternal] = useState(false);
  const [draggingItem, setDraggingItem] = useState<{ kind: 'file' | 'folder'; id: string } | null>(null);
  const [dropFolderId, setDropFolderId] = useState<string | '__root__' | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [toast, setToast] = useState<string | null>(null);

  // Lazy image thumbnail cache
  const [thumbMap, setThumbMap] = useState<Record<string, string>>({});
  const thumbUrlsRef = useRef<Set<string>>(new Set());
  const thumbRequestedRef = useRef<Set<string>>(new Set());

  // Sidebars & menus
  const [mobileNavOpen, setMobileNavOpen] = useState(false);
  const [newMenuOpen, setNewMenuOpen] = useState(false);
  const inspectorOpen = prefs.filesInspectorOpen;
  const setInspectorOpen = (val: boolean | ((prev: boolean) => boolean)) =>
    updatePrefs((prev) => ({
      filesInspectorOpen: typeof val === 'function' ? val(prev.filesInspectorOpen) : val,
    }));

  // Context menu (right-click or ⋯)
  const [ctxMenu, setCtxMenu] = useState<{
    x: number;
    y: number;
    kind: 'file' | 'folder';
    id: string;
  } | null>(null);

  // Selected / Focused
  const [focusedItem, setFocusedItem] = useState<{ kind: 'file' | 'folder'; id: string } | null>(null);
  const [memoDraft, setMemoDraft] = useState('');
  const [memoSaving, setMemoSaving] = useState(false);
  const [selectedFileIds, setSelectedFileIds] = useState<Set<string>>(new Set());

  // Modals
  const [newFolderOpen, setNewFolderOpen] = useState(false);
  const [newFolderName, setNewFolderName] = useState('');
  const [renameTarget, setRenameTarget] = useState<{
    kind: 'file' | 'folder';
    id: string;
    name: string;
  } | null>(null);
  const [moveTarget, setMoveTarget] = useState<{
    kind: 'file' | 'folder' | 'bulk';
    id?: string;
    fileIds?: string[];
  } | null>(null);
  const [emptyTrashConfirm, setEmptyTrashConfirm] = useState(false);

  // Image/Text Preview modal (PDFs open directly in browser native viewer!)
  const [previewFile, setPreviewFile] = useState<WorkspaceFileRecord | null>(null);
  const [previewUrl, setPreviewUrl] = useState<string | null>(null);
  const [previewText, setPreviewText] = useState<string | null>(null);
  const [previewLoading, setPreviewLoading] = useState(false);
  const [previewZoom, setPreviewZoom] = useState(1);

  // Unified Share modal
  const [shareTarget, setShareTarget] = useState<
    | { kind: 'file'; item: WorkspaceFileRecord; initialTab: 'portal' | 'external' }
    | { kind: 'folder'; item: WorkspaceFolderRecord }
    | null
  >(null);
  const [shareBusy, setShareBusy] = useState(false);

  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const folderInputRef = useRef<HTMLInputElement | null>(null);
  const newMenuRef = useRef<HTMLDivElement | null>(null);

  const flashToast = useCallback((msg: string) => {
    setToast(msg);
    window.setTimeout(() => setToast((cur) => (cur === msg ? null : cur)), 2200);
  }, []);

  const loadAll = useCallback(async () => {
    setLoading(true);
    try {
      const [res, resumableRes] = await Promise.all([
        workspaceApi.listFiles(token),
        workspaceApi.listResumableUploads(token).catch(() => ({ sessions: [] })),
      ]);
      setFolders(res.folders || []);
      setFiles(res.files || []);
      setPendingSessions(resumableRes.sessions || []);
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
    const urls = thumbUrlsRef.current;
    return () => {
      for (const u of urls) URL.revokeObjectURL(u);
      urls.clear();
    };
  }, []);

  useEffect(() => {
    return () => {
      if (previewUrl) URL.revokeObjectURL(previewUrl);
    };
  }, [previewUrl]);

  useEffect(() => {
    const closeMenus = () => setCtxMenu(null);
    const onDown = (e: PointerEvent) => {
      if (newMenuRef.current && !newMenuRef.current.contains(e.target as Node)) {
        setNewMenuOpen(false);
      }
      closeMenus();
    };
    window.addEventListener('pointerdown', onDown);
    return () => window.removeEventListener('pointerdown', onDown);
  }, []);

  const activeFolders = useMemo(() => folders.filter((f) => !f.deletedAt), [folders]);
  const activeFiles = useMemo(() => files.filter((f) => !f.deletedAt), [files]);
  const trashedFolders = useMemo(() => folders.filter((f) => Boolean(f.deletedAt)), [folders]);
  const trashedFiles = useMemo(() => files.filter((f) => Boolean(f.deletedAt)), [files]);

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
    const map = new Map(activeFolders.map((f) => [f.id, f]));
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
  }, [activeFolders, currentFolderId]);

  const visibleFolders = useMemo(() => {
    const q = search.trim().toLowerCase();
    let list: WorkspaceFolderRecord[];
    if (section === 'trash') {
      list = trashedFolders.filter((f) => (!q ? true : f.name.toLowerCase().includes(q)));
    } else {
      list = activeFolders.filter((f) => {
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
    }
    if (sortKey === 'name') {
      list = [...list].sort((a, b) => a.name.localeCompare(b.name, 'ja'));
    } else {
      list = [...list].sort((a, b) => (b.updatedAt || '').localeCompare(a.updatedAt || ''));
    }
    return list;
  }, [activeFolders, trashedFolders, section, currentFolderId, search, sortKey]);

  const visibleFiles = useMemo(() => {
    const q = search.trim().toLowerCase();
    const base = section === 'trash' ? trashedFiles : activeFiles;
    let list = base.filter((f) => {
      if (!matchesTypeFilter(f, typeFilter)) return false;
      if (q) return f.filename.toLowerCase().includes(q) || (f.memo || '').toLowerCase().includes(q);
      if (section === 'trash') return true;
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
  }, [activeFiles, trashedFiles, section, currentFolderId, search, typeFilter, sortKey]);

  // Lazy load image thumbnails for Grid view
  useEffect(() => {
    if (layoutMode !== 'grid') return;
    const toLoad = visibleFiles.filter(
      (f) =>
        isImageMime(f.contentType) &&
        (f.sizeBytes || 0) <= MAX_INLINE_IMAGE_BYTES &&
        !thumbRequestedRef.current.has(f.id)
    );
    if (toLoad.length === 0) return;
    for (const f of toLoad.slice(0, 24)) {
      thumbRequestedRef.current.add(f.id);
      void workspaceApi
        .fetchFileBlob(token, f.id, true)
        .then((blob) => {
          const url = URL.createObjectURL(blob);
          thumbUrlsRef.current.add(url);
          setThumbMap((prev) => (prev[f.id] ? prev : { ...prev, [f.id]: url }));
        })
        .catch(() => {
          thumbRequestedRef.current.delete(f.id);
        });
    }
  }, [layoutMode, visibleFiles, token]);

  const previewableList = useMemo(
    () => visibleFiles.filter((f) => isImageMime(f.contentType) || isTextMime(f.contentType)),
    [visibleFiles]
  );

  // Keyboard shortcuts (Google Drive-like)
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      const tag = (e.target as HTMLElement | null)?.tagName;
      if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') return;
      if (e.key === 'Escape') {
        setCtxMenu(null);
        setSelectedFileIds(new Set());
        setPreviewFile(null);
        return;
      }
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'a') {
        e.preventDefault();
        setSelectedFileIds(new Set(visibleFiles.map((f) => f.id)));
        return;
      }
      if (e.key === 'F2' && focusedItem) {
        e.preventDefault();
        if (focusedItem.kind === 'file' && focusedFile) {
          setRenameTarget({ kind: 'file', id: focusedFile.id, name: focusedFile.filename });
        } else if (focusedItem.kind === 'folder' && focusedFolder) {
          setRenameTarget({ kind: 'folder', id: focusedFolder.id, name: focusedFolder.name });
        }
        return;
      }
      if (e.key === 'Delete' && section !== 'trash' && focusedItem) {
        if (focusedItem.kind === 'file' && focusedFile && focusedFile.myAccess !== 'viewer') {
          void handleTrash({ kind: 'file', id: focusedFile.id });
        } else if (focusedItem.kind === 'folder' && focusedFolder && focusedFolder.myAccess === 'owner') {
          void handleTrash({ kind: 'folder', id: focusedFolder.id });
        }
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  });

  const handlePauseUpload = () => {
    uploadPausedFlagRef.current = true;
    uploadAbortRef.current?.abort();
  };

  const handleCancelUpload = () => {
    uploadPausedFlagRef.current = false;
    setPausedUpload(null);
    uploadAbortRef.current?.abort();
  };

  const handleCancelPausedUpload = async () => {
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
      setPendingSessions((res.sessions || []).filter((s) => !matching.some((m) => m.uploadId === s.uploadId)));
    }
    flashToast('アップロードを中止しました');
  };

  const handleDiscardPendingSession = async (session: ResumableUploadSessionInfo) => {
    await workspaceApi.cancelResumableUpload(token, session.uploadId, session.clientFingerprint);
    setPendingSessions((prev) => prev.filter((s) => s.uploadId !== session.uploadId));
    flashToast('未完了セッションを破棄しました');
  };

  const runUploadQueue = async (arr: File[], targetFolderId: string | null, startIndex = 0) => {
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
          chunkBytes: 512 * 1024,
          status: 'uploading',
          attempt: 0,
          resumedFromBytes: 0,
        });
        const res = await workspaceApi.uploadLargeFile(token, file, {
          folderId: targetFolderId,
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
              chunkBytes: info.chunkBytes,
              status: info.status,
              attempt: info.attempt,
              resumedFromBytes: info.resumedFromBytes,
            });
          },
        });
        setFiles((prev) => [res.file, ...prev]);
        setPendingSessions((prev) =>
          prev.filter((s) => !(s.filename === file.name && s.totalBytes === file.size))
        );
        count++;
      }
      if (count > 0) flashToast(`${count}件アップロードしました`);
    } catch (err) {
      const currentFile = arr[activeIndex];
      if ((err as { name?: string })?.name === 'AbortError') {
        if (uploadPausedFlagRef.current && currentFile) {
          setPausedUpload({
            files: arr,
            startIndex: activeIndex,
            folderId: targetFolderId,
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
            folderId: targetFolderId,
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
      if (folderInputRef.current) folderInputRef.current.value = '';
    }
  };

  const handleUploadFiles = async (fileList: FileList | File[]) => {
    const arr = Array.from(fileList);
    const targetFolderId = section === 'my' || currentFolderId ? currentFolderId : null;
    await runUploadQueue(arr, targetFolderId, 0);
  };

  const handleResumePausedUpload = async () => {
    if (!pausedUpload) return;
    await runUploadQueue(pausedUpload.files, pausedUpload.folderId, pausedUpload.startIndex);
  };

  const handleCreateFolder = async () => {
    const name = newFolderName.trim();
    if (!name) return;
    setErrorMsg(null);
    try {
      const res = await workspaceApi.createFolder(token, name, currentFolderId);
      setFolders((prev) => [...prev, res.folder]);
      if (currentFolderId) {
        setExpandedFolderIds((prev) => new Set(prev).add(currentFolderId));
      }
      setNewFolderName('');
      setNewFolderOpen(false);
      flashToast('フォルダを作成しました');
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'フォルダ作成に失敗しました。');
    }
  };

  const handleUpdateFolderColor = async (folder: WorkspaceFolderRecord, color: string) => {
    try {
      await workspaceApi.updateFolder(token, folder.id, { color });
      setFolders((prev) => prev.map((f) => (f.id === folder.id ? { ...f, color } : f)));
      flashToast('フォルダカラーを変更しました');
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : '変更に失敗しました。');
    }
  };

  const handleToggleFolderStar = async (folder: WorkspaceFolderRecord) => {
    try {
      const next = !folder.isStarred;
      await workspaceApi.updateFolder(token, folder.id, { isStarred: next });
      setFolders((prev) => prev.map((f) => (f.id === folder.id ? { ...f, isStarred: next } : f)));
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

  const handleCopyFile = async (file: WorkspaceFileRecord) => {
    try {
      const res = await workspaceApi.copyFile(token, file.id);
      setFiles((prev) => [res.file, ...prev]);
      flashToast('コピーを作成しました');
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'コピーに失敗しました。');
    }
  };

  const handleCopyShareLink = async (file: WorkspaceFileRecord) => {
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
      if (!target.shareToken) return;
      const url = isPdfMime(target.contentType, target.filename)
        ? buildNativePdfShareUrl(target.shareToken)
        : buildShareUrl(target.shareToken);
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
      flashToast('共有リンクをコピーしました');
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'リンクコピーに失敗しました。');
    }
  };

  const handleSaveMemo = async () => {
    if (!focusedFile) return;
    setMemoSaving(true);
    try {
      const res = await workspaceApi.updateFile(token, focusedFile.id, { memo: memoDraft });
      setFiles((prev) => prev.map((f) => (f.id === res.file.id ? res.file : f)));
      flashToast('メモを保存しました');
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
        await workspaceApi.updateFolder(token, renameTarget.id, { name: renameTarget.name.trim() });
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
      flashToast('名前を変更しました');
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : '名前変更に失敗しました。');
    }
  };

  const handleMoveFile = async (fileId: string, folderId: string | null) => {
    try {
      const res = await workspaceApi.updateFile(token, fileId, { folderId });
      setFiles((prev) => prev.map((f) => (f.id === res.file.id ? res.file : f)));
      flashToast('移動しました');
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : '移動に失敗しました。');
    }
  };

  const handleMoveFolder = async (folderId: string, parentId: string | null) => {
    if (folderId === parentId) return;
    try {
      await workspaceApi.updateFolder(token, folderId, { parentId });
      setFolders((prev) => prev.map((f) => (f.id === folderId ? { ...f, parentId } : f)));
      flashToast('フォルダを移動しました');
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : '移動に失敗しました。');
    }
  };

  const handleTrash = async (target: { kind: 'file' | 'folder'; id: string }) => {
    try {
      if (target.kind === 'folder') {
        await workspaceApi.deleteFolder(token, target.id, false);
        await loadAll();
        if (currentFolderId === target.id) setCurrentFolderId(null);
      } else {
        await workspaceApi.deleteFile(token, target.id, false);
        const now = new Date().toISOString();
        setFiles((prev) =>
          prev.map((f) => (f.id === target.id ? { ...f, deletedAt: now } : f))
        );
        setSelectedFileIds((prev) => {
          const next = new Set(prev);
          next.delete(target.id);
          return next;
        });
      }
      if (focusedItem?.id === target.id) setFocusedItem(null);
      flashToast('ゴミ箱へ移動しました');
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : '削除に失敗しました。');
    }
  };

  const handleRestore = async (target: { kind: 'file' | 'folder'; id: string }) => {
    try {
      if (target.kind === 'folder') {
        await workspaceApi.restoreFolder(token, target.id);
        await loadAll();
      } else {
        const res = await workspaceApi.restoreFile(token, target.id);
        setFiles((prev) => prev.map((f) => (f.id === res.file.id ? res.file : f)));
      }
      flashToast('復元しました');
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : '復元に失敗しました。');
    }
  };

  const handlePermanentDelete = async (target: { kind: 'file' | 'folder'; id: string }) => {
    try {
      if (target.kind === 'folder') {
        await workspaceApi.deleteFolder(token, target.id, true);
        await loadAll();
      } else {
        await workspaceApi.deleteFile(token, target.id, true);
        setFiles((prev) => prev.filter((f) => f.id !== target.id));
      }
      if (focusedItem?.id === target.id) setFocusedItem(null);
      flashToast('完全に削除しました');
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : '完全削除に失敗しました。');
    }
  };

  const handleEmptyTrash = async () => {
    try {
      await workspaceApi.emptyTrash(token);
      await loadAll();
      setEmptyTrashConfirm(false);
      flashToast('ゴミ箱を空にしました');
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'ゴミ箱の削除に失敗しました。');
    }
  };

  const handleBulkAction = async (
    action: 'move' | 'star' | 'trash' | 'restore' | 'delete',
    opts?: { folderId?: string | null; starred?: boolean }
  ) => {
    const fileIds = Array.from(selectedFileIds);
    if (fileIds.length === 0) return;
    try {
      await workspaceApi.bulkFiles(token, {
        action,
        fileIds,
        folderId: opts?.folderId,
        starred: opts?.starred,
      });
      await loadAll();
      setSelectedFileIds(new Set());
      setMoveTarget(null);
      flashToast(
        action === 'trash'
          ? 'ゴミ箱へ移動しました'
          : action === 'restore'
          ? '復元しました'
          : action === 'move'
          ? '移動しました'
          : action === 'star'
          ? 'スターを付けました'
          : '完全に削除しました'
      );
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : '一括操作に失敗しました。');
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

  const openFileItem = async (file: WorkspaceFileRecord) => {
    // PDFs open directly in browser standard PDF viewer (no custom viewer!)
    if (isPdfMime(file.contentType, file.filename)) {
      const a = document.createElement('a');
      a.href = `/api/admin/workspace/files/${encodeURIComponent(file.id)}/content?inline=1`;
      a.target = '_blank';
      a.rel = 'noopener noreferrer';
      document.body.appendChild(a);
      a.click();
      a.remove();
      return;
    }
    const mode = isImageMime(file.contentType)
      ? 'image'
      : isTextMime(file.contentType)
      ? 'text'
      : null;
    const tooLargeForInline =
      (mode === 'image' && (file.sizeBytes || 0) > MAX_INLINE_IMAGE_BYTES) ||
      (mode === 'text' && (file.sizeBytes || 0) > MAX_INLINE_TEXT_BYTES);
    if (!mode || tooLargeForInline) {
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
      if (mode === 'text') setPreviewText(await blob.text());
      else setPreviewUrl(URL.createObjectURL(blob));
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'プレビューに失敗しました。');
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
    void openFileItem(previewableList[nextIdx]);
  };

  const toggleSelectFile = (id: string) => {
    setSelectedFileIds((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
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
  const storagePct = Math.min(100, Math.round((totalUsedBytes / (10 * 1024 * 1024 * 1024)) * 100));

  const openContextMenu = (
    e: React.MouseEvent,
    kind: 'file' | 'folder',
    id: string
  ) => {
    e.preventDefault();
    e.stopPropagation();
    setFocusedItem({ kind, id });
    const x = Math.min(e.clientX, window.innerWidth - 230);
    const y = Math.min(e.clientY, window.innerHeight - 340);
    setCtxMenu({ x: Math.max(8, x), y: Math.max(8, y), kind, id });
  };

  const switchSection = (next: DriveSection) => {
    setSection(next);
    setCurrentFolderId(null);
    setSearch('');
    setSelectedFileIds(new Set());
    setMobileNavOpen(false);
  };

  // Recursive folder tree for sidebar
  const renderFolderTree = (parentId: string | null, depth = 0) => {
    const children = activeFolders
      .filter((f) => f.parentId === parentId)
      .sort((a, b) => a.name.localeCompare(b.name, 'ja'));
    if (children.length === 0) return null;
    return children.map((fo) => {
      const hasKids = activeFolders.some((c) => c.parentId === fo.id);
      const isExpanded = expandedFolderIds.has(fo.id);
      const isActive = section === 'my' && currentFolderId === fo.id;
      const isDrop = dropFolderId === fo.id;
      return (
        <div key={fo.id}>
          <div
            style={{ paddingLeft: `${8 + depth * 14}px` }}
            onDragOver={(e) => {
              if (draggingItem && draggingItem.id !== fo.id) {
                e.preventDefault();
                setDropFolderId(fo.id);
              }
            }}
            onDragLeave={() => setDropFolderId(null)}
            onDrop={(e) => {
              if (draggingItem && draggingItem.id !== fo.id) {
                e.preventDefault();
                if (draggingItem.kind === 'file') void handleMoveFile(draggingItem.id, fo.id);
                else void handleMoveFolder(draggingItem.id, fo.id);
                setDraggingItem(null);
                setDropFolderId(null);
              }
            }}
            onClick={() => {
              setSection('my');
              setCurrentFolderId(fo.id);
              setSearch('');
              setMobileNavOpen(false);
            }}
            className={`h-7 pr-2 rounded-[3px] flex items-center gap-1 text-[12px] cursor-pointer transition-colors ${
              isDrop
                ? 'bg-[var(--brand-tint)] ring-1 ring-[var(--brand)] text-[var(--brand)] font-bold'
                : isActive
                ? 'bg-[var(--brand-tint)] text-[var(--brand)] font-bold'
                : 'text-[#333333] hover:bg-[#EEF2F0]'
            }`}
          >
            <button
              type="button"
              onClick={(e) => {
                e.stopPropagation();
                setExpandedFolderIds((prev) => {
                  const next = new Set(prev);
                  if (next.has(fo.id)) next.delete(fo.id);
                  else next.add(fo.id);
                  return next;
                });
              }}
              className={`w-4 h-4 inline-flex items-center justify-center shrink-0 ${
                hasKids ? 'visible text-[#666666]' : 'invisible'
              }`}
              aria-label="開閉"
            >
              {isExpanded ? <ChevronDown className="w-3 h-3" /> : <ChevronRight className="w-3 h-3" />}
            </button>
            {isActive ? (
              <FolderOpen className="w-3.5 h-3.5 shrink-0" style={{ color: fo.color || 'var(--brand)' }} />
            ) : (
              <Folder className="w-3.5 h-3.5 shrink-0" style={{ color: fo.color || 'var(--brand)' }} />
            )}
            <span className="truncate">{fo.name}</span>
          </div>
          {isExpanded && renderFolderTree(fo.id, depth + 1)}
        </div>
      );
    });
  };

  const navItems: { key: DriveSection; label: string; icon: typeof HardDrive; count?: number }[] = [
    { key: 'my', label: 'マイファイル', icon: HardDrive },
    {
      key: 'shared',
      label: '共有された項目',
      icon: Users,
      count:
        activeFiles.filter((f) => f.isSharedWithMe).length +
        activeFolders.filter((f) => f.isSharedWithMe).length,
    },
    {
      key: 'starred',
      label: 'スター付き',
      icon: Star,
      count:
        activeFiles.filter((f) => f.isStarred).length +
        activeFolders.filter((f) => f.isStarred).length,
    },
    {
      key: 'links',
      label: '共有リンク中',
      icon: Link2,
      count: activeFiles.filter((f) => f.shareEnabled).length,
    },
    { key: 'recent', label: '最近追加', icon: Clock },
    {
      key: 'trash',
      label: 'ゴミ箱',
      icon: Trash2,
      count: trashedFiles.length + trashedFolders.length,
    },
  ];

  const renderSidebar = () => (
    <div className="flex flex-col h-full p-3 gap-3 bg-[#FBFDFC]">
      {/* + 新規 */}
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
                setSection('my');
                setNewFolderOpen(true);
              }}
              className="w-full px-3 py-2 text-left hover:bg-[#F2F6F4] flex items-center gap-2 cursor-pointer"
            >
              <FolderPlus className="w-4 h-4 text-[var(--brand)]" />
              新しいフォルダ
            </button>
            <div className="my-1 border-t border-[#E7ECE9]" />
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
            <button
              type="button"
              onClick={() => {
                setNewMenuOpen(false);
                folderInputRef.current?.click();
              }}
              className="w-full px-3 py-2 text-left hover:bg-[#F2F6F4] flex items-center gap-2 cursor-pointer"
            >
              <FolderInput className="w-4 h-4 text-[var(--brand)]" />
              フォルダをアップロード
            </button>
          </div>
        )}
      </div>

      {/* Nav + Folder tree */}
      <nav className="flex-1 overflow-y-auto space-y-0.5">
        {navItems.map(({ key, label, icon: Icon, count }) => {
          const active = section === key && (key !== 'my' || currentFolderId === null);
          return (
            <div key={key}>
              <button
                type="button"
                onClick={() => switchSection(key)}
                onDragOver={
                  key === 'my'
                    ? (e) => {
                        if (draggingItem) {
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
                        if (draggingItem) {
                          e.preventDefault();
                          if (draggingItem.kind === 'file') void handleMoveFile(draggingItem.id, null);
                          else void handleMoveFolder(draggingItem.id, null);
                          setDraggingItem(null);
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
              {key === 'my' && activeFolders.length > 0 && (
                <div className="py-1 space-y-0.5">{renderFolderTree(null, 0)}</div>
              )}
            </div>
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
          {formatFileSize(totalUsedBytes)} 使用中（1ファイル最大10GB）
        </div>
      </div>
    </div>
  );

  const sectionLabel =
    section === 'my'
      ? 'マイファイル'
      : section === 'shared'
      ? '共有された項目'
      : section === 'starred'
      ? 'スター付き'
      : section === 'links'
      ? '共有リンク中'
      : section === 'trash'
      ? 'ゴミ箱'
      : '最近追加';

  const ctxFile =
    ctxMenu?.kind === 'file' ? files.find((f) => f.id === ctxMenu.id) || null : null;
  const ctxFolder =
    ctxMenu?.kind === 'folder' ? folders.find((f) => f.id === ctxMenu.id) || null : null;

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
      <input
        ref={folderInputRef}
        type="file"
        multiple
        webkitdirectory=""
        className="hidden"
        onChange={(e) => {
          if (e.target.files) void handleUploadFiles(e.target.files);
        }}
      />

      {draggingExternal && (
        <div className="fixed inset-0 z-50 pointer-events-none bg-[var(--brand)]/10 border-4 border-dashed border-[var(--brand)] flex items-center justify-center">
          <div className="px-6 py-4 rounded-[3px] bg-white border border-[var(--brand)] shadow-xl text-[15px] font-bold text-[var(--brand)] flex items-center gap-2">
            <Upload className="w-5 h-5" />
            ここにドロップしてアップロード
          </div>
        </div>
      )}

      {/* Left Sidebar */}
      <aside className="hidden md:flex w-[240px] shrink-0 flex-col border-r border-[#DCE3DF]">
        {renderSidebar()}
      </aside>

      {/* Mobile Nav Drawer */}
      {mobileNavOpen && (
        <div className="fixed inset-0 z-40 md:hidden flex">
          <div className="fixed inset-0 bg-black/40" onClick={() => setMobileNavOpen(false)} />
          <aside className="relative z-10 w-[250px] max-w-[82vw] h-full bg-[#FBFDFC] border-r border-[#DCE3DF] shadow-2xl">
            <div className="px-3 py-2 border-b border-[#DCE3DF] flex items-center justify-between">
              <span className="text-[13px] font-bold">ファイル管理</span>
              <button
                type="button"
                onClick={() => setMobileNavOpen(false)}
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
        {/* Toolbar */}
        <div className="shrink-0 px-3 sm:px-4 py-2 border-b border-[#DCE3DF] flex flex-wrap items-center gap-2 bg-white">
          <button
            type="button"
            onClick={() => setMobileNavOpen(true)}
            aria-label="メニュー"
            className="md:hidden h-9 w-9 rounded-full hover:bg-[#F2F6F4] inline-flex items-center justify-center cursor-pointer shrink-0"
          >
            <Menu className="w-4 h-4" />
          </button>

          <div className="relative flex-1 min-w-[150px] max-w-[440px]">
            <Search className="w-4 h-4 text-[#7A8781] absolute left-2.5 top-1/2 -translate-y-1/2 pointer-events-none" />
            <input
              type="search"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="ドライブ内を検索"
              className="w-full h-9 pl-9 pr-2.5 rounded-[3px] border border-[#C4D0CA] bg-[#F7FAF8] focus:bg-white text-[13px] focus:outline-none focus:border-[var(--brand)]"
            />
          </div>

          <select
            aria-label="種別フィルタ"
            value={typeFilter}
            onChange={(e) => setTypeFilter(e.target.value as FileTypeFilter)}
            className="h-9 min-w-[96px] flex-1 sm:flex-none px-2 rounded-[3px] border border-[#C4D0CA] bg-white text-[12px] font-semibold cursor-pointer"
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
            className="h-9 min-w-[98px] flex-1 sm:flex-none px-2 rounded-[3px] border border-[#C4D0CA] bg-white text-[12px] font-semibold cursor-pointer"
          >
            <option value="updated">更新日順</option>
            <option value="name">名前順</option>
            <option value="size">サイズ順</option>
          </select>

          <div className="inline-flex border border-[#C4D0CA] rounded-[3px] overflow-hidden shrink-0">
            <button
              type="button"
              onClick={() => setLayoutMode('list')}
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

        {/* Breadcrumb + Quick Actions */}
        <div className="shrink-0 px-3 sm:px-4 py-2 border-b border-[#E7ECE9] flex flex-wrap items-center justify-between gap-2 bg-[#FBFDFC]">
          <nav className="flex items-center flex-wrap gap-1 text-[13px] min-w-0">
            <button
              type="button"
              onClick={() => {
                setCurrentFolderId(null);
                setSearch('');
              }}
              className={`px-1.5 py-0.5 rounded-[3px] cursor-pointer ${
                currentFolderId === null ? 'font-bold text-[#111111]' : 'text-[var(--brand)] hover:underline'
              }`}
            >
              {sectionLabel}
            </button>
            {section !== 'trash' &&
              breadcrumbs.map((bc, idx) => (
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
            {section === 'trash' ? (
              (trashedFiles.length > 0 || trashedFolders.length > 0) &&
              (emptyTrashConfirm ? (
                <>
                  <button
                    type="button"
                    onClick={() => void handleEmptyTrash()}
                    className="h-9 sm:h-7 px-3 sm:px-2.5 rounded-[3px] bg-[#C83232] text-white text-[11.5px] font-bold cursor-pointer whitespace-nowrap"
                  >
                    完全に空にする
                  </button>
                  <button
                    type="button"
                    onClick={() => setEmptyTrashConfirm(false)}
                    className="h-9 sm:h-7 px-3 sm:px-2 rounded-[3px] border border-[#C4D0CA] bg-white text-[11.5px] cursor-pointer whitespace-nowrap"
                  >
                    キャンセル
                  </button>
                </>
              ) : (
                <button
                  type="button"
                  onClick={() => setEmptyTrashConfirm(true)}
                  className="h-9 sm:h-7 px-3 sm:px-2.5 rounded-[3px] border border-[#E5B8B8] bg-[#FDF2F2] text-[#A82020] text-[11.5px] font-bold cursor-pointer whitespace-nowrap"
                >
                  ゴミ箱を空にする
                </button>
              ))
            ) : (
              <>
                <button
                  type="button"
                  onClick={() => setNewFolderOpen((v) => !v)}
                  className="h-9 sm:h-7 px-3 sm:px-2.5 rounded-[3px] border border-[#C4D0CA] bg-white hover:bg-[#F2F6F4] text-[11.5px] font-bold text-[#333333] inline-flex items-center gap-1 cursor-pointer whitespace-nowrap"
                >
                  <FolderPlus className="w-3.5 h-3.5 text-[var(--brand)]" />
                  <span className="hidden sm:inline">フォルダ</span>
                </button>
                <button
                  type="button"
                  disabled={uploading}
                  onClick={() => fileInputRef.current?.click()}
                  className="h-9 sm:h-7 px-3 sm:px-2.5 rounded-[3px] bg-[var(--brand)] hover:bg-[var(--brand-dark)] text-white text-[11.5px] font-bold inline-flex items-center gap-1 cursor-pointer disabled:opacity-60 whitespace-nowrap"
                >
                  <Upload className="w-3.5 h-3.5" />
                  <span className="hidden sm:inline">アップロード</span>
                </button>
              </>
            )}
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
              {section === 'trash' ? (
                <>
                  <button
                    type="button"
                    onClick={() => void handleBulkAction('restore')}
                    className="h-9 sm:h-7 px-3 sm:px-2.5 rounded-[3px] border border-[var(--brand)] bg-white text-[var(--brand)] font-bold inline-flex items-center gap-1 cursor-pointer whitespace-nowrap"
                  >
                    <RotateCcw className="w-3.5 h-3.5" />
                    復元
                  </button>
                  <button
                    type="button"
                    onClick={() => void handleBulkAction('delete')}
                    className="h-9 sm:h-7 px-3 sm:px-2.5 rounded-[3px] bg-[#C83232] text-white font-bold inline-flex items-center gap-1 cursor-pointer whitespace-nowrap"
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                    完全削除
                  </button>
                </>
              ) : (
                <>
                  <button
                    type="button"
                    onClick={() =>
                      setMoveTarget({ kind: 'bulk', fileIds: Array.from(selectedFileIds) })
                    }
                    className="h-9 sm:h-7 px-3 sm:px-2.5 rounded-[3px] border border-[var(--brand)] bg-white text-[var(--brand)] font-bold inline-flex items-center gap-1 cursor-pointer whitespace-nowrap"
                  >
                    <FolderInput className="w-3.5 h-3.5" />
                    移動
                  </button>
                  <button
                    type="button"
                    onClick={() => void handleBulkAction('star', { starred: true })}
                    className="h-9 sm:h-7 px-3 sm:px-2.5 rounded-[3px] border border-[var(--brand)] bg-white text-[var(--brand)] font-bold inline-flex items-center gap-1 cursor-pointer whitespace-nowrap"
                  >
                    <Star className="w-3.5 h-3.5" />
                    スター
                  </button>
                  <button
                    type="button"
                    onClick={() => void handleBulkAction('trash')}
                    className="h-9 sm:h-7 px-3 sm:px-2.5 rounded-[3px] bg-[#C83232] text-white font-bold inline-flex items-center gap-1 cursor-pointer whitespace-nowrap"
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                    ゴミ箱へ
                  </button>
                </>
              )}
            </div>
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
                  onClick={() => void handleCancelPausedUpload()}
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

        {!uploadProgress && !pausedUpload && pendingSessions.length > 0 && (
          <div className="shrink-0 px-4 py-2 border-b border-[#DCE3DF] bg-[#F8FAF9] text-[12px] text-[#333333] flex flex-wrap items-center justify-between gap-2">
            <span className="min-w-0">
              未完了のアップロードが{pendingSessions.length}件あります（同じファイルを選択すると続きから再開します）:
              <span className="ml-1.5 font-semibold text-[#111111]">
                {pendingSessions[0].filename}
              </span>
              <span className="ml-1.5 text-[#555555] tabular-nums">
                ({formatFileSize(pendingSessions[0].receivedBytes)} / {formatFileSize(pendingSessions[0].totalBytes)})
              </span>
            </span>
            <div className="flex items-center gap-2 shrink-0">
              <button
                type="button"
                onClick={() => fileInputRef.current?.click()}
                className="px-2 py-0.5 rounded-[3px] border border-[var(--brand)] bg-white text-[11px] font-bold text-[var(--brand)] hover:bg-[var(--brand-tint)] cursor-pointer"
              >
                ファイルを選択して再開
              </button>
              <button
                type="button"
                onClick={() => void handleDiscardPendingSession(pendingSessions[0])}
                className="px-2 py-0.5 rounded-[3px] border border-[#C4D0CA] bg-white text-[11px] text-[#555555] hover:bg-[#F2F6F4] cursor-pointer"
              >
                破棄
              </button>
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

        {/* Content */}
        <div className="flex-1 overflow-y-auto p-3 sm:p-4">
          {loading ? (
            <TopLoadingTrigger />
          ) : visibleFolders.length === 0 && visibleFiles.length === 0 ? (
            <div className="h-full min-h-[260px] flex flex-col items-center justify-center text-center space-y-2 border-2 border-dashed border-[#DCE3DF] rounded-[3px] p-8">
              {section === 'trash' ? (
                <>
                  <Trash2 className="w-8 h-8 text-[#9AA6A0]" />
                  <p className="text-[14px] font-bold text-[#333333]">ゴミ箱は空です。</p>
                </>
              ) : (
                <>
                  <Upload className="w-8 h-8 text-[#9AA6A0]" />
                  <p className="text-[14px] font-bold text-[#333333]">
                    {search ? '一致する項目はありません。' : 'ファイルがまだありません。'}
                  </p>
                  <p className="text-[12px] text-[#777777]">
                    ファイルをドラッグ＆ドロップして追加できます。右クリックで詳細メニューが開きます。
                  </p>
                </>
              )}
            </div>
          ) : layoutMode === 'grid' ? (
            <div className="space-y-5">
              {visibleFolders.length > 0 && (
                <div className="space-y-2">
                  <div className="text-[11.5px] font-bold text-[#666666]">フォルダ</div>
                  <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-4 xl:grid-cols-5 gap-2.5">
                    {visibleFolders.map((folder) => {
                      const focused = focusedItem?.kind === 'folder' && focusedItem.id === folder.id;
                      const isDrop = dropFolderId === folder.id;
                      return (
                        <div
                          key={folder.id}
                          draggable={!folder.deletedAt && folder.myAccess !== 'viewer'}
                          onDragStart={() => setDraggingItem({ kind: 'folder', id: folder.id })}
                          onDragEnd={() => {
                            setDraggingItem(null);
                            setDropFolderId(null);
                          }}
                          onClick={() => setFocusedItem({ kind: 'folder', id: folder.id })}
                          onContextMenu={(e) => openContextMenu(e, 'folder', folder.id)}
                          onDoubleClick={() => {
                            if (!folder.deletedAt) {
                              setCurrentFolderId(folder.id);
                              setSearch('');
                            }
                          }}
                          onDragOver={(e) => {
                            if (!folder.deletedAt && draggingItem && draggingItem.id !== folder.id) {
                              e.preventDefault();
                              setDropFolderId(folder.id);
                            }
                          }}
                          onDragLeave={() => setDropFolderId(null)}
                          onDrop={(e) => {
                            if (!folder.deletedAt && draggingItem && draggingItem.id !== folder.id) {
                              e.preventDefault();
                              if (draggingItem.kind === 'file') void handleMoveFile(draggingItem.id, folder.id);
                              else void handleMoveFolder(draggingItem.id, folder.id);
                              setDraggingItem(null);
                              setDropFolderId(null);
                            }
                          }}
                          className={`group px-3 py-2.5 rounded-[3px] border cursor-pointer transition-colors flex items-center justify-between gap-2 ${
                            isDrop
                              ? 'border-[var(--brand)] ring-2 ring-[var(--brand)] bg-[var(--brand-tint)]'
                              : focused
                              ? 'border-[var(--brand)] bg-[var(--brand-tint)]'
                              : 'border-[#DCE3DF] bg-[#FBFDFC] hover:bg-[#F2F6F4]'
                          }`}
                        >
                          <div className="flex items-center gap-2 min-w-0">
                            <Folder
                              className="w-5 h-5 shrink-0"
                              style={{ color: folder.color || 'var(--brand)' }}
                              fill={folder.color ? folder.color : 'none'}
                            />
                            <span className="text-[12.5px] font-bold text-[#111111] truncate">
                              {folder.name}
                            </span>
                          </div>
                          <button
                            type="button"
                            aria-label="メニュー"
                            onClick={(e) => openContextMenu(e, 'folder', folder.id)}
                            className="w-6 h-6 rounded-full hover:bg-[#E2E8E5] inline-flex items-center justify-center shrink-0 text-[#666666]"
                          >
                            <MoreVertical className="w-3.5 h-3.5" />
                          </button>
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
                      const thumbUrl = thumbMap[file.id];
                      return (
                        <div
                          key={file.id}
                          draggable={!file.deletedAt && file.myAccess !== 'viewer'}
                          onDragStart={() => setDraggingItem({ kind: 'file', id: file.id })}
                          onDragEnd={() => {
                            setDraggingItem(null);
                            setDropFolderId(null);
                          }}
                          onClick={() => setFocusedItem({ kind: 'file', id: file.id })}
                          onContextMenu={(e) => openContextMenu(e, 'file', file.id)}
                          onDoubleClick={() => {
                            if (!file.deletedAt) void openFileItem(file);
                          }}
                          className={`group rounded-[3px] border flex flex-col overflow-hidden cursor-pointer transition-colors ${
                            focused || selected
                              ? 'border-[var(--brand)] bg-[var(--brand-tint)]'
                              : 'border-[#DCE3DF] bg-white hover:bg-[#F7FAF8]'
                          }`}
                        >
                          <div className="h-32 bg-[#F4F7F5] flex items-center justify-center relative border-b border-[#E7ECE9] overflow-hidden">
                            {thumbUrl ? (
                              <img
                                src={thumbUrl}
                                alt={file.filename}
                                className="w-full h-full object-cover"
                              />
                            ) : (
                              <FileTypeIcon mime={file.contentType} filename={file.filename} large />
                            )}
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
                                  : 'text-[#666666] bg-white/85 opacity-100 md:opacity-0 md:group-hover:opacity-100'
                              }`}
                            >
                              {selected ? <CheckSquare className="w-4 h-4" /> : <Square className="w-4 h-4" />}
                            </button>
                            <button
                              type="button"
                              aria-label="メニュー"
                              onClick={(e) => openContextMenu(e, 'file', file.id)}
                              className="absolute top-1.5 right-1.5 w-6 h-6 rounded-full bg-white/85 hover:bg-white text-[#444444] inline-flex items-center justify-center cursor-pointer"
                            >
                              <MoreVertical className="w-3.5 h-3.5" />
                            </button>
                          </div>
                          <div className="p-2.5 space-y-1">
                            <div className="flex items-center gap-1.5 min-w-0">
                              <span className="text-[12.5px] font-semibold text-[#111111] truncate flex-1">
                                {file.filename}
                              </span>
                              {file.isStarred && (
                                <Star className="w-3 h-3 text-[#C88A00] shrink-0" fill="currentColor" />
                              )}
                            </div>
                            <div className="flex items-center justify-between text-[10.5px] text-[#666666] tabular-nums">
                              <span>{formatFileSize(file.sizeBytes)}</span>
                              <span className="flex items-center gap-1">
                                {(file.sharedWithCount || 0) > 0 && (
                                  <Users className="w-3 h-3 text-[#1D4E89]" />
                                )}
                                {file.shareEnabled && <Link2 className="w-3 h-3 text-[var(--brand)]" />}
                                {file.hasSharePassword && <Lock className="w-3 h-3 text-[#555555]" />}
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
              <table className="w-full border-collapse text-[12.5px] min-w-[560px]">
                <thead>
                  <tr className="bg-[#F4F7F5] border-b border-[#DCE3DF] text-[#555555] text-[11.5px]">
                    <th className="w-9 py-2 px-2 text-center">
                      {visibleFiles.length > 0 && (
                        <button
                          type="button"
                          onClick={() => {
                            if (selectedFileIds.size === visibleFiles.length) setSelectedFileIds(new Set());
                            else setSelectedFileIds(new Set(visibleFiles.map((f) => f.id)));
                          }}
                          className="cursor-pointer inline-flex"
                        >
                          {selectedFileIds.size === visibleFiles.length && visibleFiles.length > 0 ? (
                            <CheckSquare className="w-4 h-4 text-[var(--brand)]" />
                          ) : (
                            <Square className="w-4 h-4" />
                          )}
                        </button>
                      )}
                    </th>
                    <th className="py-2 px-2 text-left font-bold">名前</th>
                    <th className="py-2 px-2 text-left font-bold hidden lg:table-cell w-28">オーナー</th>
                    <th className="py-2 px-2 text-left font-bold w-24">更新日</th>
                    <th className="py-2 px-2 text-right font-bold w-24">サイズ</th>
                    <th className="py-2 px-2 text-right font-bold w-12" />
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#E7ECE9]">
                  {visibleFolders.map((folder) => {
                    const focused = focusedItem?.kind === 'folder' && focusedItem.id === folder.id;
                    const isDrop = dropFolderId === folder.id;
                    return (
                      <tr
                        key={folder.id}
                        draggable={!folder.deletedAt && folder.myAccess !== 'viewer'}
                        onDragStart={() => setDraggingItem({ kind: 'folder', id: folder.id })}
                        onDragEnd={() => {
                          setDraggingItem(null);
                          setDropFolderId(null);
                        }}
                        onClick={() => setFocusedItem({ kind: 'folder', id: folder.id })}
                        onContextMenu={(e) => openContextMenu(e, 'folder', folder.id)}
                        onDoubleClick={() => {
                          if (!folder.deletedAt) {
                            setCurrentFolderId(folder.id);
                            setSearch('');
                          }
                        }}
                        onDragOver={(e) => {
                          if (!folder.deletedAt && draggingItem && draggingItem.id !== folder.id) {
                            e.preventDefault();
                            setDropFolderId(folder.id);
                          }
                        }}
                        onDragLeave={() => setDropFolderId(null)}
                        onDrop={(e) => {
                          if (!folder.deletedAt && draggingItem && draggingItem.id !== folder.id) {
                            e.preventDefault();
                            if (draggingItem.kind === 'file') void handleMoveFile(draggingItem.id, folder.id);
                            else void handleMoveFolder(draggingItem.id, folder.id);
                            setDraggingItem(null);
                            setDropFolderId(null);
                          }
                        }}
                        className={`cursor-pointer ${
                          isDrop
                            ? 'bg-[var(--brand-tint)] ring-2 ring-inset ring-[var(--brand)]'
                            : focused
                            ? 'bg-[var(--brand-tint)]'
                            : 'hover:bg-[#F7FAF8]'
                        }`}
                      >
                        <td className="py-2.5 px-2 text-center">
                          <Star
                            className={`w-3.5 h-3.5 mx-auto ${folder.isStarred ? 'text-[#C88A00]' : 'text-[#D0D7D3]'}`}
                            fill={folder.isStarred ? 'currentColor' : 'none'}
                          />
                        </td>
                        <td className="py-2.5 px-2">
                          <div className="flex items-center gap-2 font-bold text-[#111111]">
                            <Folder
                              className="w-4.5 h-4.5 shrink-0"
                              style={{ color: folder.color || 'var(--brand)' }}
                              fill={folder.color ? folder.color : 'none'}
                            />
                            <span className="truncate">{folder.name}</span>
                            {(folder.isSharedWithMe || (folder.sharedWithCount || 0) > 0) && (
                              <Users className="w-3.5 h-3.5 text-[#1D4E89] shrink-0" />
                            )}
                          </div>
                        </td>
                        <td className="py-2.5 px-2 text-[#666666] hidden lg:table-cell truncate">
                          {folder.ownerName || '自分'}
                        </td>
                        <td className="py-2.5 px-2 text-[#666666] tabular-nums">
                          {formatShortDate(folder.updatedAt)}
                        </td>
                        <td className="py-2.5 px-2 text-right text-[#888888]">—</td>
                        <td className="py-2.5 px-2 text-right">
                          <button
                            type="button"
                            onClick={(e) => openContextMenu(e, 'folder', folder.id)}
                            aria-label="メニュー"
                            className="h-7 w-7 rounded-full hover:bg-[#E7ECE9] inline-flex items-center justify-center cursor-pointer"
                          >
                            <MoreVertical className="w-4 h-4 text-[#555555]" />
                          </button>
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
                        draggable={!file.deletedAt && file.myAccess !== 'viewer'}
                        onDragStart={() => setDraggingItem({ kind: 'file', id: file.id })}
                        onDragEnd={() => {
                          setDraggingItem(null);
                          setDropFolderId(null);
                        }}
                        onClick={() => setFocusedItem({ kind: 'file', id: file.id })}
                        onContextMenu={(e) => openContextMenu(e, 'file', file.id)}
                        onDoubleClick={() => {
                          if (!file.deletedAt) void openFileItem(file);
                        }}
                        className={`cursor-pointer ${
                          focused || selected ? 'bg-[var(--brand-tint)]' : 'hover:bg-[#F7FAF8]'
                        }`}
                      >
                        <td className="py-2.5 px-2 text-center" onClick={(e) => e.stopPropagation()}>
                          <button
                            type="button"
                            onClick={() => toggleSelectFile(file.id)}
                            className="cursor-pointer inline-flex"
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
                            <FileTypeIcon mime={file.contentType} filename={file.filename} />
                            <span className="font-semibold text-[#111111] truncate">{file.filename}</span>
                            {file.isStarred && (
                              <Star className="w-3.5 h-3.5 text-[#C88A00] shrink-0" fill="currentColor" />
                            )}
                            {(file.isSharedWithMe || (file.sharedWithCount || 0) > 0) && (
                              <Users className="w-3.5 h-3.5 text-[#1D4E89] shrink-0" />
                            )}
                            {file.shareEnabled && <Link2 className="w-3.5 h-3.5 text-[var(--brand)] shrink-0" />}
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
                        <td className="py-2.5 px-2 text-right">
                          <button
                            type="button"
                            onClick={(e) => openContextMenu(e, 'file', file.id)}
                            aria-label="メニュー"
                            className="h-7 w-7 rounded-full hover:bg-[#E7ECE9] inline-flex items-center justify-center cursor-pointer"
                          >
                            <MoreVertical className="w-4 h-4 text-[#555555]" />
                          </button>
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

      {/* Right Details Inspector */}
      {inspectorOpen && (
        <aside className="hidden lg:flex w-[290px] xl:w-[310px] shrink-0 flex-col border-l border-[#DCE3DF] bg-[#FBFDFC] overflow-y-auto">
          <div className="px-3.5 py-2.5 border-b border-[#DCE3DF] flex items-center justify-between">
            <span className="text-[12.5px] font-bold text-[#111111]">詳細・共有情報</span>
            <button
              type="button"
              onClick={() => setInspectorOpen(false)}
              className="w-7 h-7 rounded-full hover:bg-[#E7ECE9] inline-flex items-center justify-center cursor-pointer"
            >
              <PanelRightClose className="w-4 h-4 text-[#555555]" />
            </button>
          </div>

          {!focusedFile && !focusedFolder ? (
            <div className="p-5 text-center text-[12px] text-[#666666] space-y-2">
              <Info className="w-6 h-6 mx-auto text-[#9AA6A0]" />
              <p>項目を選択すると詳細情報・共有設定・メモが表示されます。</p>
            </div>
          ) : focusedFolder ? (
            <div className="p-4 space-y-4">
              <div className="flex flex-col items-center gap-2 py-4 border border-[#DCE3DF] rounded-[3px] bg-white">
                <Folder
                  className="w-10 h-10"
                  style={{ color: focusedFolder.color || 'var(--brand)' }}
                  fill={focusedFolder.color ? focusedFolder.color : 'none'}
                />
                <div className="text-[13.5px] font-bold text-[#111111] text-center px-3 break-words">
                  {focusedFolder.name}
                </div>
              </div>

              {!focusedFolder.deletedAt && focusedFolder.myAccess !== 'viewer' && (
                <div className="space-y-1.5">
                  <div className="text-[11px] font-bold text-[#555555]">フォルダカラー</div>
                  <div className="flex flex-wrap gap-1.5">
                    {FOLDER_COLORS.map((c) => (
                      <button
                        key={c.key || 'default'}
                        type="button"
                        title={c.label}
                        onClick={() => void handleUpdateFolderColor(focusedFolder, c.key)}
                        style={{ backgroundColor: c.hex }}
                        className={`w-6 h-6 rounded-full cursor-pointer border-2 ${
                          (focusedFolder.color || '') === c.key
                            ? 'border-[#111111] scale-110'
                            : 'border-white shadow-sm'
                        }`}
                      />
                    ))}
                  </div>
                </div>
              )}

              <div className="space-y-2 text-[12px]">
                <div className="flex justify-between gap-2">
                  <span className="text-[#666666]">オーナー</span>
                  <span className="font-semibold truncate">{focusedFolder.ownerName || '自分'}</span>
                </div>
                <div className="flex justify-between gap-2">
                  <span className="text-[#666666]">更新日</span>
                  <span className="tabular-nums">{formatShortDate(focusedFolder.updatedAt)}</span>
                </div>
              </div>

              {!focusedFolder.deletedAt && (
                <button
                  type="button"
                  onClick={() => setShareTarget({ kind: 'folder', item: focusedFolder })}
                  className="w-full h-9 rounded-[3px] bg-[var(--brand)] hover:bg-[var(--brand-dark)] text-white text-[12.5px] font-bold inline-flex items-center justify-center gap-1.5 cursor-pointer"
                >
                  <Users className="w-4 h-4" />
                  ポータル内ユーザーと共有
                </button>
              )}
            </div>
          ) : focusedFile ? (
            <div className="p-4 space-y-4">
              <div className="flex flex-col items-center gap-2 py-4 px-3 border border-[#DCE3DF] rounded-[3px] bg-white overflow-hidden">
                {thumbMap[focusedFile.id] ? (
                  <img
                    src={thumbMap[focusedFile.id]}
                    alt={focusedFile.filename}
                    className="max-h-36 object-contain rounded-[2px]"
                  />
                ) : (
                  <FileTypeIcon mime={focusedFile.contentType} filename={focusedFile.filename} large />
                )}
                <div className="text-[13px] font-bold text-[#111111] text-center break-all">
                  {focusedFile.filename}
                </div>
              </div>

              {!focusedFile.deletedAt && (
                <>
                  <div className="grid grid-cols-2 gap-1.5">
                    <button
                      type="button"
                      onClick={() => void openFileItem(focusedFile)}
                      className="h-8 rounded-[3px] border border-[#C4D0CA] bg-white hover:bg-[#F2F6F4] text-[11.5px] font-bold inline-flex items-center justify-center gap-1 cursor-pointer"
                    >
                      {isPdfMime(focusedFile.contentType, focusedFile.filename) ? (
                        <ExternalLink className="w-3.5 h-3.5" />
                      ) : (
                        <Eye className="w-3.5 h-3.5" />
                      )}
                      開く
                    </button>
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
                      onClick={() => void handleCopyShareLink(focusedFile)}
                      className="w-full h-9 rounded-[3px] border border-[var(--brand)] text-[var(--brand)] hover:bg-[var(--brand-tint)] text-[12px] font-bold inline-flex items-center justify-center gap-1.5 cursor-pointer"
                    >
                      <Link2 className="w-4 h-4" />
                      共有リンクをコピー
                    </button>
                  </div>
                </>
              )}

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
                  <span className="text-[#666666]">更新日</span>
                  <span className="tabular-nums">{formatShortDate(focusedFile.updatedAt || focusedFile.createdAt)}</span>
                </div>
                <div className="flex justify-between gap-2">
                  <span className="text-[#666666]">閲覧/DL</span>
                  <span className="tabular-nums">{focusedFile.downloadCount}回</span>
                </div>
              </div>

              <div className="space-y-1.5 pt-3 border-t border-[#DCE3DF]">
                <label className="block text-[11.5px] font-bold text-[#444444]">メモ</label>
                <textarea
                  rows={3}
                  disabled={focusedFile.myAccess === 'viewer' || Boolean(focusedFile.deletedAt)}
                  value={memoDraft}
                  onChange={(e) => setMemoDraft(e.target.value)}
                  placeholder="用途や補足メモ..."
                  className="w-full p-2 rounded-[3px] border border-[#C4D0CA] bg-white text-[12px] disabled:bg-[#F5F7F6]"
                />
                {focusedFile.myAccess !== 'viewer' && !focusedFile.deletedAt && (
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

      {/* Right-click / ⋯ Context Menu */}
      {ctxMenu && (ctxFile || ctxFolder) && (
        <div
          style={{ left: ctxMenu.x, top: ctxMenu.y }}
          onMouseDown={(e) => e.stopPropagation()}
          className="fixed z-50 w-52 bg-white border border-[#9FB0A8] rounded-[3px] shadow-2xl py-1 text-[12.5px] text-[#222222]"
        >
          {ctxFile && !ctxFile.deletedAt && (
            <>
              <button
                type="button"
                onClick={() => {
                  setCtxMenu(null);
                  void openFileItem(ctxFile);
                }}
                className="w-full px-3 py-1.5 text-left hover:bg-[#F2F6F4] flex items-center gap-2 cursor-pointer"
              >
                <ExternalLink className="w-3.5 h-3.5 text-[#555555]" />
                開く
              </button>
              <button
                type="button"
                onClick={() => {
                  setCtxMenu(null);
                  void handleDownload(ctxFile);
                }}
                className="w-full px-3 py-1.5 text-left hover:bg-[#F2F6F4] flex items-center gap-2 cursor-pointer"
              >
                <Download className="w-3.5 h-3.5 text-[#555555]" />
                ダウンロード
              </button>
              <div className="my-1 border-t border-[#E7ECE9]" />
              <button
                type="button"
                onClick={() => {
                  setCtxMenu(null);
                  setShareTarget({ kind: 'file', item: ctxFile, initialTab: 'portal' });
                }}
                className="w-full px-3 py-1.5 text-left hover:bg-[#F2F6F4] flex items-center gap-2 cursor-pointer"
              >
                <Share2 className="w-3.5 h-3.5 text-[#555555]" />
                共有設定
              </button>
              <button
                type="button"
                onClick={() => {
                  setCtxMenu(null);
                  void handleCopyShareLink(ctxFile);
                }}
                className="w-full px-3 py-1.5 text-left hover:bg-[#F2F6F4] flex items-center gap-2 cursor-pointer"
              >
                <Link2 className="w-3.5 h-3.5 text-[#555555]" />
                リンクをコピー
              </button>
              <div className="my-1 border-t border-[#E7ECE9]" />
              <button
                type="button"
                onClick={() => {
                  setCtxMenu(null);
                  void handleCopyFile(ctxFile);
                }}
                className="w-full px-3 py-1.5 text-left hover:bg-[#F2F6F4] flex items-center gap-2 cursor-pointer"
              >
                <Copy className="w-3.5 h-3.5 text-[#555555]" />
                コピーを作成
              </button>
              {ctxFile.myAccess !== 'viewer' && (
                <>
                  <button
                    type="button"
                    onClick={() => {
                      setCtxMenu(null);
                      setRenameTarget({ kind: 'file', id: ctxFile.id, name: ctxFile.filename });
                    }}
                    className="w-full px-3 py-1.5 text-left hover:bg-[#F2F6F4] flex items-center gap-2 cursor-pointer"
                  >
                    <Pencil className="w-3.5 h-3.5 text-[#555555]" />
                    名前を変更
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setCtxMenu(null);
                      setMoveTarget({ kind: 'file', id: ctxFile.id });
                    }}
                    className="w-full px-3 py-1.5 text-left hover:bg-[#F2F6F4] flex items-center gap-2 cursor-pointer"
                  >
                    <FolderInput className="w-3.5 h-3.5 text-[#555555]" />
                    移動…
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setCtxMenu(null);
                      void handleToggleFileStar(ctxFile);
                    }}
                    className="w-full px-3 py-1.5 text-left hover:bg-[#F2F6F4] flex items-center gap-2 cursor-pointer"
                  >
                    <Star className="w-3.5 h-3.5 text-[#555555]" />
                    {ctxFile.isStarred ? 'スターを外す' : 'スターを付ける'}
                  </button>
                  <div className="my-1 border-t border-[#E7ECE9]" />
                  <button
                    type="button"
                    onClick={() => {
                      setCtxMenu(null);
                      void handleTrash({ kind: 'file', id: ctxFile.id });
                    }}
                    className="w-full px-3 py-1.5 text-left hover:bg-[#FDF2F2] text-[#C83232] flex items-center gap-2 cursor-pointer"
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                    ゴミ箱へ移動
                  </button>
                </>
              )}
            </>
          )}

          {ctxFile && ctxFile.deletedAt && (
            <>
              <button
                type="button"
                onClick={() => {
                  setCtxMenu(null);
                  void handleRestore({ kind: 'file', id: ctxFile.id });
                }}
                className="w-full px-3 py-1.5 text-left hover:bg-[#F2F6F4] flex items-center gap-2 cursor-pointer"
              >
                <RotateCcw className="w-3.5 h-3.5 text-[var(--brand)]" />
                復元する
              </button>
              <button
                type="button"
                onClick={() => {
                  setCtxMenu(null);
                  void handlePermanentDelete({ kind: 'file', id: ctxFile.id });
                }}
                className="w-full px-3 py-1.5 text-left hover:bg-[#FDF2F2] text-[#C83232] flex items-center gap-2 cursor-pointer"
              >
                <Trash2 className="w-3.5 h-3.5" />
                完全に削除
              </button>
            </>
          )}

          {ctxFolder && !ctxFolder.deletedAt && (
            <>
              <button
                type="button"
                onClick={() => {
                  setCtxMenu(null);
                  setSection('my');
                  setCurrentFolderId(ctxFolder.id);
                }}
                className="w-full px-3 py-1.5 text-left hover:bg-[#F2F6F4] flex items-center gap-2 cursor-pointer"
              >
                <FolderOpen className="w-3.5 h-3.5 text-[#555555]" />
                開く
              </button>
              <button
                type="button"
                onClick={() => {
                  setCtxMenu(null);
                  setShareTarget({ kind: 'folder', item: ctxFolder });
                }}
                className="w-full px-3 py-1.5 text-left hover:bg-[#F2F6F4] flex items-center gap-2 cursor-pointer"
              >
                <Share2 className="w-3.5 h-3.5 text-[#555555]" />
                ポータル内共有
              </button>
              {ctxFolder.myAccess !== 'viewer' && (
                <>
                  <button
                    type="button"
                    onClick={() => {
                      setCtxMenu(null);
                      setRenameTarget({ kind: 'folder', id: ctxFolder.id, name: ctxFolder.name });
                    }}
                    className="w-full px-3 py-1.5 text-left hover:bg-[#F2F6F4] flex items-center gap-2 cursor-pointer"
                  >
                    <Pencil className="w-3.5 h-3.5 text-[#555555]" />
                    名前を変更
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setCtxMenu(null);
                      setMoveTarget({ kind: 'folder', id: ctxFolder.id });
                    }}
                    className="w-full px-3 py-1.5 text-left hover:bg-[#F2F6F4] flex items-center gap-2 cursor-pointer"
                  >
                    <FolderInput className="w-3.5 h-3.5 text-[#555555]" />
                    移動…
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setCtxMenu(null);
                      void handleToggleFolderStar(ctxFolder);
                    }}
                    className="w-full px-3 py-1.5 text-left hover:bg-[#F2F6F4] flex items-center gap-2 cursor-pointer"
                  >
                    <Star className="w-3.5 h-3.5 text-[#555555]" />
                    {ctxFolder.isStarred ? 'スターを外す' : 'スターを付ける'}
                  </button>
                  <div className="px-3 py-2 border-y border-[#E7ECE9] flex items-center gap-1.5 flex-wrap">
                    {FOLDER_COLORS.map((c) => (
                      <button
                        key={c.key || 'def'}
                        type="button"
                        title={c.label}
                        onClick={() => {
                          setCtxMenu(null);
                          void handleUpdateFolderColor(ctxFolder, c.key);
                        }}
                        style={{ backgroundColor: c.hex }}
                        className="w-4 h-4 rounded-full cursor-pointer"
                      />
                    ))}
                  </div>
                  <button
                    type="button"
                    onClick={() => {
                      setCtxMenu(null);
                      void handleTrash({ kind: 'folder', id: ctxFolder.id });
                    }}
                    className="w-full px-3 py-1.5 text-left hover:bg-[#FDF2F2] text-[#C83232] flex items-center gap-2 cursor-pointer"
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                    ゴミ箱へ移動
                  </button>
                </>
              )}
            </>
          )}

          {ctxFolder && ctxFolder.deletedAt && (
            <>
              <button
                type="button"
                onClick={() => {
                  setCtxMenu(null);
                  void handleRestore({ kind: 'folder', id: ctxFolder.id });
                }}
                className="w-full px-3 py-1.5 text-left hover:bg-[#F2F6F4] flex items-center gap-2 cursor-pointer"
              >
                <RotateCcw className="w-3.5 h-3.5 text-[var(--brand)]" />
                復元する
              </button>
              <button
                type="button"
                onClick={() => {
                  setCtxMenu(null);
                  void handlePermanentDelete({ kind: 'folder', id: ctxFolder.id });
                }}
                className="w-full px-3 py-1.5 text-left hover:bg-[#FDF2F2] text-[#C83232] flex items-center gap-2 cursor-pointer"
              >
                <Trash2 className="w-3.5 h-3.5" />
                完全に削除
              </button>
            </>
          )}
        </div>
      )}

      {/* Move Modal */}
      {moveTarget && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/45"
          onMouseDown={(e) => {
            if (e.target === e.currentTarget) setMoveTarget(null);
          }}
        >
          <div className="w-full max-w-sm bg-white rounded-[3px] border border-[#9FB0A8] shadow-2xl overflow-hidden">
            <div className="px-4 py-3 border-b border-[#DCE3DF] bg-[#F4F8F6] flex items-center justify-between">
              <h2 className="text-[14px] font-bold">移動先を選択</h2>
              <button
                type="button"
                onClick={() => setMoveTarget(null)}
                className="w-7 h-7 rounded-full hover:bg-[#E2E8E5] inline-flex items-center justify-center cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <div className="max-h-72 overflow-y-auto divide-y divide-[#EEF2F0]">
              <button
                type="button"
                onClick={() => {
                  if (moveTarget.kind === 'file' && moveTarget.id) {
                    void handleMoveFile(moveTarget.id, null);
                  } else if (moveTarget.kind === 'folder' && moveTarget.id) {
                    void handleMoveFolder(moveTarget.id, null);
                  } else if (moveTarget.kind === 'bulk') {
                    void handleBulkAction('move', { folderId: null });
                  }
                  setMoveTarget(null);
                }}
                className="w-full px-4 py-2.5 text-left hover:bg-[#F2F6F4] flex items-center gap-2 text-[13px] font-semibold cursor-pointer"
              >
                <HardDrive className="w-4 h-4 text-[var(--brand)]" />
                マイファイル（最上位）
              </button>
              {activeFolders
                .filter((fo) => !(moveTarget.kind === 'folder' && fo.id === moveTarget.id))
                .map((fo) => (
                  <button
                    key={fo.id}
                    type="button"
                    onClick={() => {
                      if (moveTarget.kind === 'file' && moveTarget.id) {
                        void handleMoveFile(moveTarget.id, fo.id);
                      } else if (moveTarget.kind === 'folder' && moveTarget.id) {
                        void handleMoveFolder(moveTarget.id, fo.id);
                      } else if (moveTarget.kind === 'bulk') {
                        void handleBulkAction('move', { folderId: fo.id });
                      }
                      setMoveTarget(null);
                    }}
                    className="w-full px-4 py-2.5 text-left hover:bg-[#F2F6F4] flex items-center gap-2 text-[13px] cursor-pointer"
                  >
                    <Folder
                      className="w-4 h-4 shrink-0"
                      style={{ color: fo.color || 'var(--brand)' }}
                      fill={fo.color ? fo.color : 'none'}
                    />
                    <span className="truncate">{fo.name}</span>
                  </button>
                ))}
            </div>
          </div>
        </div>
      )}

      {/* Rename Modal */}
      {renameTarget && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/45"
          onMouseDown={(e) => {
            if (e.target === e.currentTarget) setRenameTarget(null);
          }}
        >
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

      {/* Image / Text Preview Modal */}
      {previewFile && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center p-3 sm:p-6 bg-black/60"
          onMouseDown={(e) => {
            if (e.target === e.currentTarget) setPreviewFile(null);
          }}
        >
          <div className="w-full max-w-5xl max-h-[92dvh] bg-white rounded-[3px] border border-[#9FB0A8] flex flex-col overflow-hidden shadow-2xl">
            <div className="px-3 sm:px-4 py-2.5 border-b border-[#DCE3DF] flex items-center justify-between gap-2 bg-[#F4F8F6]">
              <span className="text-[13.5px] font-bold text-[#111111] truncate">
                {previewFile.filename}
              </span>
              <div className="flex items-center gap-1.5 shrink-0">
                {isImageMime(previewFile.contentType) && (
                  <div className="hidden sm:inline-flex items-center border border-[#C4D0CA] rounded-[3px] bg-white overflow-hidden">
                    <button
                      type="button"
                      onClick={() => setPreviewZoom((z) => Math.max(0.5, z - 0.25))}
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
                      className="h-8 w-8 rounded-full border border-[#C4D0CA] bg-white hover:bg-[#F2F6F4] inline-flex items-center justify-center cursor-pointer"
                    >
                      <ChevronLeft className="w-4 h-4" />
                    </button>
                    <button
                      type="button"
                      onClick={() => stepPreview(1)}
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
                  className="w-8 h-8 rounded-full hover:bg-[#E2E8E5] inline-flex items-center justify-center cursor-pointer"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>
            </div>
            <div className="flex-1 overflow-auto bg-[#F0F3F1] p-4 flex items-center justify-center min-h-[320px]">
              {previewLoading ? (
                <TopLoadingTrigger />
              ) : previewText !== null ? (
                <pre className="w-full bg-white p-4 rounded-[3px] border border-[#C4D0CA] text-[12.5px] whitespace-pre-wrap break-words font-mono max-h-[74dvh] overflow-auto">
                  {previewText}
                </pre>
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

      {/* Share Modals */}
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

      {toast && (
        <div className="fixed bottom-4 left-1/2 -translate-x-1/2 z-50 px-4 py-2 rounded-[3px] bg-[#1A2B24] text-white text-[12.5px] font-semibold shadow-lg">
          {toast}
        </div>
      )}
    </div>
  );
}
