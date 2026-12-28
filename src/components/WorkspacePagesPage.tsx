import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowDown,
  ArrowUp,
  Bold,
  CheckSquare,
  ChevronDown,
  ChevronRight,
  Code,
  Columns2,
  Copy,
  Download,
  Eye,
  ExternalLink,
  FileText,
  FolderOpen,
  Globe,
  GripVertical,
  Heading1,
  Heading2,
  Heading3,
  Image as ImageIcon,
  Italic,
  LayoutTemplate,
  Link2,
  List,
  ListOrdered,
  ListTree,
  Lock,
  Menu,
  MessageSquareText,
  Minus,
  MoreHorizontal,
  MousePointerClick,
  Paperclip,
  Plus,
  Printer,
  Quote,
  Redo2,
  RotateCcw,
  Save,
  Search,
  Share2,
  SlidersHorizontal,
  Smile,
  Star,
  Strikethrough,
  Table as TableIcon,
  Trash2,
  Type,
  Undo2,
  Unlock,
  Upload,
  Users,
  Video,
  X,
} from 'lucide-react';
import {
  getSafeEmbedInfo,
  isGoogleMapsShortLink,
  isSafeHttpUrl,
  isSafePageImageUrl,
  PageBlocksRenderer,
} from './PageBlocksRenderer';
import { TopLoadingTrigger } from './TopLoadingBar';
import { useContextMenu } from './AppContextMenu';
import { openPrintDialog } from './PrintDialog';
import { WorkspaceShareModal } from './WorkspaceShareModal';
import { useUiPreferences } from '../lib/uiPreferences';
import {
  compressImageFileToDataUrl,
  exportPageToMarkdown,
  PAGE_TEMPLATES,
  type PageTemplate,
} from '../lib/pageTemplates';
import { buildShareUrl, formatFileSize, workspaceApi } from '../lib/workspaceApi';
import type {
  PageBlock,
  PageBlockType,
  PageSettings,
  WorkspaceFileRecord,
  WorkspacePageRecord,
} from '../types/workspace';

interface WorkspacePagesPageProps {
  token: string | null;
  initialPageId?: string | null;
  onBackToWiki?: () => void;
}

const DEFAULT_SETTINGS: PageSettings = {
  font: 'sans',
  width: 'standard',
  smallText: false,
  locked: false,
};

const COVER_PRESETS = [
  { label: '深い森', value: 'linear-gradient(120deg, #004B34 0%, #246450 100%)' },
  { label: 'ソフトグリーン', value: 'linear-gradient(120deg, #DCE8E2 0%, #F1F6F3 100%)' },
  { label: 'ブルーグレー', value: 'linear-gradient(120deg, #D5E2EE 0%, #EEF3F8 100%)' },
  { label: 'ミッドナイト', value: 'linear-gradient(120deg, #1E293B 0%, #475569 100%)' },
  { label: 'ウォームサンド', value: 'linear-gradient(120deg, #EDE4D8 0%, #FAF7F2 100%)' },
  { label: 'モノクローム', value: 'linear-gradient(120deg, #E2E4E6 0%, #F6F7F8 100%)' },
  { label: 'サンセット', value: 'linear-gradient(120deg, #E8C5B8 0%, #F7EAE2 100%)' },
  { label: 'ディープブルー', value: 'linear-gradient(120deg, #1D4E89 0%, #3E7CB1 100%)' },
];

const ICON_PRESETS = [
  '📄', '📝', '📘', '📊', '📈', '💡', '🎯', '✅',
  '🗂️', '📣', '🗓️', '🏢', '🛠️', '⚙️', '💬', '⭐',
  '🔒', '🌐', '📎', '📌', '🎉', '💼', '🧭', '🏷️',
];

const BLOCK_TYPE_OPTIONS: Array<{
  type: PageBlockType;
  category: '基本' | 'リスト' | 'レイアウト' | 'メディア';
  label: string;
  hint: string;
  icon: typeof Type;
}> = [
  { type: 'paragraph', category: '基本', label: 'テキスト', hint: '通常の本文', icon: Type },
  { type: 'h1', category: '基本', label: '見出し 1', hint: '# ', icon: Heading1 },
  { type: 'h2', category: '基本', label: '見出し 2', hint: '## ', icon: Heading2 },
  { type: 'h3', category: '基本', label: '見出し 3', hint: '### ', icon: Heading3 },
  { type: 'quote', category: '基本', label: '引用', hint: '> ', icon: Quote },
  { type: 'callout', category: '基本', label: 'コールアウト', hint: '強調メモ枠', icon: MessageSquareText },
  { type: 'code', category: '基本', label: 'コード', hint: '```', icon: Code },
  { type: 'bullet', category: 'リスト', label: '箇条書き', hint: '- ', icon: List },
  { type: 'numbered', category: 'リスト', label: '番号付きリスト', hint: '1. ', icon: ListOrdered },
  { type: 'todo', category: 'リスト', label: 'チェックリスト', hint: '[] ', icon: CheckSquare },
  { type: 'toggle', category: 'リスト', label: 'トグル（開閉）', hint: '折りたたみメモ', icon: ChevronRight },
  { type: 'divider', category: 'レイアウト', label: '区切り線', hint: '---', icon: Minus },
  { type: 'columns2', category: 'レイアウト', label: '2カラム', hint: '左右2列レイアウト', icon: Columns2 },
  { type: 'table', category: 'レイアウト', label: 'テーブル（表）', hint: '行・列を自由に編集', icon: TableIcon },
  { type: 'toc', category: 'レイアウト', label: '目次（自動生成）', hint: '見出しを自動一覧化', icon: ListTree },
  { type: 'button', category: 'レイアウト', label: 'ボタン（CTA）', hint: 'リンク付きボタン', icon: MousePointerClick },
  { type: 'image', category: 'メディア', label: '画像', hint: 'アップロード / URL', icon: ImageIcon },
  { type: 'bookmark', category: 'メディア', label: 'Webブックマーク', hint: 'リンクカード表示', icon: Globe },
  { type: 'file', category: 'メディア', label: 'ファイル埋め込み', hint: 'PDF・画像・動画・資料', icon: Paperclip },
  { type: 'embed', category: 'メディア', label: 'SNS・外部埋め込み', hint: 'YouTube / X / Instagram / TikTok / Spotify / 地図', icon: Video },
  { type: 'html', category: 'メディア', label: 'HTML埋め込み', hint: 'HTML / CSS / SVG / iframe', icon: Code },
];

function makeBlock(type: PageBlockType = 'paragraph', text = ''): PageBlock {
  const block: PageBlock = {
    id: `blk_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`,
    type,
    text,
  };
  if (type === 'todo') block.checked = false;
  if (type === 'toggle') {
    block.body = '';
    block.open = true;
  }
  if (type === 'image' || type === 'bookmark' || type === 'file' || type === 'embed') {
    block.url = '';
    block.description = '';
  }
  if (type === 'html') {
    block.body = '';
    block.height = 320;
  }
  if (type === 'columns2') block.rightText = '';
  if (type === 'button') {
    block.url = '';
    block.variant = 'primary';
    block.align = 'left';
  }
  if (type === 'table') {
    block.rows = [
      ['見出し1', '見出し2', '見出し3'],
      ['', '', ''],
      ['', '', ''],
    ];
  }
  return block;
}

function normalizePage(raw: WorkspacePageRecord): WorkspacePageRecord {
  return {
    ...raw,
    icon: raw.icon || '',
    coverColor: raw.coverColor || '',
    coverImage: raw.coverImage || '',
    coverPosition: Number.isFinite(raw.coverPosition) ? raw.coverPosition : 50,
    settings: {
      font: raw.settings?.font === 'serif' || raw.settings?.font === 'mono' ? raw.settings.font : 'sans',
      width: raw.settings?.width === 'wide' || raw.settings?.width === 'full' ? raw.settings.width : 'standard',
      smallText: Boolean(raw.settings?.smallText),
      locked: Boolean(raw.settings?.locked),
      hideSiteHeader: Boolean(raw.settings?.hideSiteHeader),
      hideSiteFooter: Boolean(raw.settings?.hideSiteFooter),
      isWiki: Boolean(raw.settings?.isWiki),
      wikiCategory: typeof raw.settings?.wikiCategory === 'string' ? raw.settings.wikiCategory : '',
      wikiTags: Array.isArray(raw.settings?.wikiTags) ? raw.settings.wikiTags : [],
      wikiPinned: Boolean(raw.settings?.wikiPinned),
      wikiStatus:
        raw.settings?.wikiStatus === 'draft' || raw.settings?.wikiStatus === 'archived'
          ? raw.settings.wikiStatus
          : 'published',
      ...(raw.settings?.wikiVerifiedAt ? { wikiVerifiedAt: raw.settings.wikiVerifiedAt } : {}),
    },
    blocks: raw.blocks && raw.blocks.length > 0 ? raw.blocks : [makeBlock('paragraph', '')],
  };
}

function autoResizeTextarea(el: HTMLTextAreaElement | null) {
  if (!el) return;
  el.style.height = 'auto';
  el.style.height = `${el.scrollHeight}px`;
}

export function WorkspacePagesPage({
  token,
  initialPageId = null,
  onBackToWiki,
}: WorkspacePagesPageProps) {
  const [prefs, updatePrefs] = useUiPreferences();
  const { openMenu } = useContextMenu();

  const [pages, setPages] = useState<WorkspacePageRecord[]>([]);
  const [loading, setLoading] = useState(true);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [activePage, setActivePage] = useState<WorkspacePageRecord | null>(null);
  const [pageLoading, setPageLoading] = useState(false);

  const sidebarOpen = prefs.pagesSidebarOpen;
  const outlineOpen = prefs.pagesOutlineOpen;
  const viewMode = prefs.pagesViewMode;
  const expandedIds = useMemo(() => new Set(prefs.pagesExpandedIds), [prefs.pagesExpandedIds]);
  const setSidebarOpen = useCallback(
    (val: boolean | ((prev: boolean) => boolean)) => {
      updatePrefs((prev) => ({
        pagesSidebarOpen: typeof val === 'function' ? val(prev.pagesSidebarOpen) : val,
      }));
    },
    [updatePrefs]
  );
  const setOutlineOpen = useCallback(
    (val: boolean | ((prev: boolean) => boolean)) => {
      updatePrefs((prev) => ({
        pagesOutlineOpen: typeof val === 'function' ? val(prev.pagesOutlineOpen) : val,
      }));
    },
    [updatePrefs]
  );
  const setViewMode = useCallback(
    (val: 'edit' | 'preview' | ((prev: 'edit' | 'preview') => 'edit' | 'preview')) => {
      updatePrefs((prev) => ({
        pagesViewMode: typeof val === 'function' ? val(prev.pagesViewMode) : val,
      }));
    },
    [updatePrefs]
  );
  const setExpandedIds = useCallback(
    (updater: Set<string> | ((prev: Set<string>) => Set<string>)) => {
      updatePrefs((prev) => {
        const current = new Set(prev.pagesExpandedIds);
        const next = typeof updater === 'function' ? updater(current) : updater;
        return { pagesExpandedIds: Array.from(next) };
      });
    },
    [updatePrefs]
  );
  const [search, setSearch] = useState('');

  const [saveState, setSaveState] = useState<'idle' | 'dirty' | 'saving' | 'saved' | 'error'>('idle');
  const [isDirty, setIsDirty] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [toast, setToast] = useState<string | null>(null);

  // Modals / Popovers
  const [shareOpen, setShareOpen] = useState(false);
  const [shareBusy, setShareBusy] = useState(false);
  const [deleteConfirmOpen, setDeleteConfirmOpen] = useState(false);
  const [templateModalOpen, setTemplateModalOpen] = useState(false);
  const [templateParentId, setTemplateParentId] = useState<string | null>(null);
  const [coverModalOpen, setCoverModalOpen] = useState(false);
  const [coverUrlDraft, setCoverUrlDraft] = useState('');
  const [repositioningCover, setRepositioningCover] = useState(false);
  const [iconPickerOpen, setIconPickerOpen] = useState(false);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [moreOpen, setMoreOpen] = useState(false);

  // Unsaved changes guard
  const [pendingNavAction, setPendingNavAction] = useState<(() => Promise<void>) | null>(null);

  // Link Insertion Modal
  const [linkModalOpen, setLinkModalOpen] = useState(false);
  const [linkUrlDraft, setLinkUrlDraft] = useState('https://');
  const [linkLabelDraft, setLinkLabelDraft] = useState('');
  const [linkInsertMode, setLinkInsertMode] = useState<'inline' | 'bookmark' | 'button'>('inline');

  // File Picker / Upload for 'file' block
  const [filePickerBlockId, setFilePickerBlockId] = useState<string | null>(null);
  const [portalFiles, setPortalFiles] = useState<WorkspaceFileRecord[]>([]);
  const [portalFilesLoading, setPortalFilesLoading] = useState(false);
  const [fileUploadingBlockId, setFileUploadingBlockId] = useState<string | null>(null);
  const [previewEmbedBlockIds, setPreviewEmbedBlockIds] = useState<Set<string>>(new Set());

  // Undo / Redo stacks
  const [undoStack, setUndoStack] = useState<PageBlock[][]>([]);
  const [redoStack, setRedoStack] = useState<PageBlock[][]>([]);
  const lastUndoSnapshotRef = useRef<number>(0);

  // Slash & Block Menus
  const [slashMenu, setSlashMenu] = useState<{
    blockId: string;
    query: string;
    activeIdx: number;
  } | null>(null);
  const [typeMenuBlockId, setTypeMenuBlockId] = useState<string | null>(null);
  const [focusedBlockId, setFocusedBlockId] = useState<string | null>(null);
  const [dragBlockId, setDragBlockId] = useState<string | null>(null);
  const [dropBlockId, setDropBlockId] = useState<string | null>(null);
  const [imageUploadBlockId, setImageUploadBlockId] = useState<string | null>(null);

  const blockRefs = useRef<Map<string, HTMLTextAreaElement>>(new Map());
  const pendingFocusIdRef = useRef<string | null>(null);
  const latestDraftRef = useRef<WorkspacePageRecord | null>(null);
  const savedSnapshotRef = useRef<WorkspacePageRecord | null>(null);
  const dirtyRef = useRef(false);
  const imgInputRef = useRef<HTMLInputElement | null>(null);
  const attachFileInputRef = useRef<HTMLInputElement | null>(null);
  const attachFileBlockIdRef = useRef<string | null>(null);
  const coverFileInputRef = useRef<HTMLInputElement | null>(null);
  const dragCoverStartYRef = useRef<{ y: number; startPos: number } | null>(null);

  const settings = activePage?.settings || DEFAULT_SETTINGS;
  const isViewer = activePage?.myAccess === 'viewer';
  const isReadOnly = isViewer || Boolean(settings.locked);

  const flashToast = (msg: string) => {
    setToast(msg);
    window.setTimeout(() => setToast((cur) => (cur === msg ? null : cur)), 2000);
  };

  const loadList = useCallback(async () => {
    setLoading(true);
    try {
      const res = await workspaceApi.listPages(token);
      setPages((res.pages || []).map(normalizePage));
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'ページ一覧の読み込みに失敗しました。');
    } finally {
      setLoading(false);
    }
  }, [token]);

  useEffect(() => {
    void loadList();
  }, [loadList]);

  const flushSave = useCallback(
    async (draftOverride?: WorkspacePageRecord) => {
      const target = draftOverride || latestDraftRef.current;
      if (!target || target.myAccess === 'viewer') return false;
      setSaveState('saving');
      setErrorMsg(null);
      try {
        const res = await workspaceApi.updatePage(token, target.id, {
          title: target.title,
          icon: target.icon,
          coverColor: target.coverColor,
          coverImage: target.coverImage,
          coverPosition: target.coverPosition,
          settings: target.settings,
          parentId: target.parentId,
          blocks: target.blocks,
          isStarred: target.isStarred,
        });
        dirtyRef.current = false;
        setIsDirty(false);
        const saved = normalizePage(res.page);
        savedSnapshotRef.current = structuredClone(saved);
        latestDraftRef.current = saved;
        setActivePage(saved);
        setPages((prev) =>
          prev.map((p) =>
            p.id === saved.id
              ? {
                  ...p,
                  title: saved.title,
                  icon: saved.icon,
                  coverColor: saved.coverColor,
                  coverPosition: saved.coverPosition,
                  settings: saved.settings,
                  parentId: saved.parentId,
                  isStarred: saved.isStarred,
                  updatedAt: saved.updatedAt,
                }
              : p
          )
        );
        setSaveState('saved');
        flashToast('保存して反映しました');
        return true;
      } catch (err) {
        setSaveState('error');
        setErrorMsg(err instanceof Error ? err.message : '保存に失敗しました。');
        return false;
      }
    },
    [token]
  );

  // Manual save only: mark draft dirty without auto-saving or mutating sidebar/public page
  const scheduleSave = useCallback((nextDraft: WorkspacePageRecord) => {
    latestDraftRef.current = nextDraft;
    dirtyRef.current = true;
    setIsDirty(true);
    setSaveState('dirty');
  }, []);

  const handleDiscardChanges = useCallback(() => {
    if (!savedSnapshotRef.current) return;
    const restored = structuredClone(savedSnapshotRef.current);
    setActivePage(restored);
    latestDraftRef.current = restored;
    dirtyRef.current = false;
    setIsDirty(false);
    setSaveState('idle');
    setUndoStack([]);
    setRedoStack([]);
    flashToast('未保存の変更を破棄しました');
  }, []);

  useEffect(() => {
    if (!isDirty) return;
    const onBeforeUnload = (e: BeforeUnloadEvent) => {
      e.preventDefault();
      e.returnValue = '';
    };
    window.addEventListener('beforeunload', onBeforeUnload);
    return () => window.removeEventListener('beforeunload', onBeforeUnload);
  }, [isDirty]);

  const updateDraft = useCallback(
    (updater: (prev: WorkspacePageRecord) => WorkspacePageRecord, recordHistory = false) => {
      if (isViewer) return;
      setActivePage((prev) => {
        if (!prev) return prev;
        if (recordHistory) {
          const now = Date.now();
          if (now - lastUndoSnapshotRef.current > 350) {
            setUndoStack((s) => [...s.slice(-49), structuredClone(prev.blocks)]);
            setRedoStack([]);
            lastUndoSnapshotRef.current = now;
          }
        }
        const next = updater(prev);
        scheduleSave(next);
        return next;
      });
    },
    [isViewer, scheduleSave]
  );

  const handleUndo = useCallback(() => {
    if (!activePage || isReadOnly || undoStack.length === 0) return;
    const prevBlocks = undoStack[undoStack.length - 1];
    setUndoStack((s) => s.slice(0, -1));
    setRedoStack((s) => [...s.slice(-49), structuredClone(activePage.blocks)]);
    setActivePage((cur) => {
      if (!cur) return cur;
      const next = { ...cur, blocks: prevBlocks };
      scheduleSave(next);
      return next;
    });
  }, [activePage, isReadOnly, undoStack, scheduleSave]);

  const handleRedo = useCallback(() => {
    if (!activePage || isReadOnly || redoStack.length === 0) return;
    const nextBlocks = redoStack[redoStack.length - 1];
    setRedoStack((s) => s.slice(0, -1));
    setUndoStack((s) => [...s.slice(-49), structuredClone(activePage.blocks)]);
    setActivePage((cur) => {
      if (!cur) return cur;
      const next = { ...cur, blocks: nextBlocks };
      scheduleSave(next);
      return next;
    });
  }, [activePage, isReadOnly, redoStack, scheduleSave]);

  // Global keyboard shortcuts (Save, Undo, Redo, Escape)
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 's') {
        e.preventDefault();
        if (dirtyRef.current) void flushSave();
      } else if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'z' && !e.shiftKey) {
        if (undoStack.length > 0 && !isReadOnly) {
          e.preventDefault();
          handleUndo();
        }
      } else if (
        (e.metaKey || e.ctrlKey) &&
        ((e.key.toLowerCase() === 'z' && e.shiftKey) || e.key.toLowerCase() === 'y')
      ) {
        if (redoStack.length > 0 && !isReadOnly) {
          e.preventDefault();
          handleRedo();
        }
      } else if (e.key === 'Escape') {
        setSlashMenu(null);
        setTypeMenuBlockId(null);
        setIconPickerOpen(false);
        setSettingsOpen(false);
        setMoreOpen(false);
        setRepositioningCover(false);
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [flushSave, handleUndo, handleRedo, undoStack.length, redoStack.length, isReadOnly]);

  // Close any open menu/popover when clicking or tapping outside
  useEffect(() => {
    if (!settingsOpen && !moreOpen && !iconPickerOpen && !typeMenuBlockId && !slashMenu) return;
    const onPointerDown = (e: PointerEvent) => {
      const target = e.target as HTMLElement | null;
      if (settingsOpen && !target?.closest('[data-popover="settings"]')) {
        setSettingsOpen(false);
      }
      if (moreOpen && !target?.closest('[data-popover="more"]')) {
        setMoreOpen(false);
      }
      if (iconPickerOpen && !target?.closest('[data-popover="icon"]')) {
        setIconPickerOpen(false);
      }
      if (typeMenuBlockId && !target?.closest('[data-popover="block-menu"]')) {
        setTypeMenuBlockId(null);
      }
      if (slashMenu && !target?.closest('[data-popover="slash-menu"]')) {
        setSlashMenu(null);
      }
    };
    window.addEventListener('pointerdown', onPointerDown);
    return () => window.removeEventListener('pointerdown', onPointerDown);
  }, [settingsOpen, moreOpen, iconPickerOpen, typeMenuBlockId, slashMenu]);

  const performOpenPage = useCallback(
    async (id: string) => {
      setSelectedId(id);
      setPageLoading(true);
      setErrorMsg(null);
      setSlashMenu(null);
      setTypeMenuBlockId(null);
      setCoverModalOpen(false);
      setIconPickerOpen(false);
      setSettingsOpen(false);
      setMoreOpen(false);
      setRepositioningCover(false);
      setUndoStack([]);
      setRedoStack([]);
      if (typeof window !== 'undefined' && window.innerWidth < 1024) {
        setSidebarOpen(false);
      }
      try {
        const res = await workspaceApi.getPage(token, id);
        const normalized = normalizePage(res.page);
        setActivePage(normalized);
        latestDraftRef.current = normalized;
        savedSnapshotRef.current = structuredClone(normalized);
        dirtyRef.current = false;
        setIsDirty(false);
        setSaveState('idle');
        setViewMode(normalized.myAccess === 'viewer' ? 'preview' : 'edit');
      } catch (err) {
        setErrorMsg(err instanceof Error ? err.message : 'ページの読み込みに失敗しました。');
      } finally {
        setPageLoading(false);
      }
    },
    [token]
  );

  const openPage = useCallback(
    async (id: string) => {
      if (id === selectedId) return;
      if (dirtyRef.current) {
        setPendingNavAction(() => async () => {
          await performOpenPage(id);
        });
        return;
      }
      await performOpenPage(id);
    },
    [selectedId, performOpenPage]
  );

  const initialOpenAppliedRef = useRef(false);
  useEffect(() => {
    if (initialPageId && !initialOpenAppliedRef.current) {
      initialOpenAppliedRef.current = true;
      void openPage(initialPageId);
      return;
    }
    if (!loading && !selectedId && pages.length > 0 && !initialPageId) {
      void openPage(pages[0].id);
    }
  }, [loading, selectedId, pages, openPage, initialPageId]);

  useEffect(() => {
    const targetId = pendingFocusIdRef.current;
    if (!targetId) return;
    pendingFocusIdRef.current = null;
    requestAnimationFrame(() => {
      const el = blockRefs.current.get(targetId);
      if (el) {
        el.focus();
        const len = el.value.length;
        el.setSelectionRange(len, len);
      }
    });
  }, [activePage?.blocks]);

  const performCreatePage = async (parentId: string | null = null, tpl?: PageTemplate) => {
    setErrorMsg(null);
    setTemplateModalOpen(false);
    try {
      const res = await workspaceApi.createPage(token, {
        parentId,
        title: tpl && tpl.id !== 'blank' ? tpl.name : '無題のページ',
        icon: tpl?.icon || '',
        coverColor: tpl?.coverColor || '',
        settings: tpl?.settings || DEFAULT_SETTINGS,
        blocks: tpl ? tpl.buildBlocks() : [makeBlock('paragraph', '')],
      });
      const created = normalizePage(res.page);
      setPages((prev) => [created, ...prev]);
      if (parentId) setExpandedIds((prev) => new Set(prev).add(parentId));
      setSelectedId(created.id);
      setActivePage(created);
      latestDraftRef.current = created;
      savedSnapshotRef.current = structuredClone(created);
      dirtyRef.current = false;
      setIsDirty(false);
      setSaveState('idle');
      setUndoStack([]);
      setRedoStack([]);
      setViewMode('edit');
      if (typeof window !== 'undefined' && window.innerWidth < 1024) setSidebarOpen(false);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'ページの作成に失敗しました。');
    }
  };

  const handleCreatePage = async (parentId: string | null = null, tpl?: PageTemplate) => {
    if (dirtyRef.current) {
      setTemplateModalOpen(false);
      setPendingNavAction(() => async () => {
        await performCreatePage(parentId, tpl);
      });
      return;
    }
    await performCreatePage(parentId, tpl);
  };

  const performDuplicatePage = async () => {
    if (!activePage) return;
    setMoreOpen(false);
    try {
      const res = await workspaceApi.createPage(token, {
        parentId: activePage.parentId,
        title: `${activePage.title} のコピー`,
        icon: activePage.icon,
        coverColor: activePage.coverColor,
        coverImage: activePage.coverImage,
        coverPosition: activePage.coverPosition,
        settings: activePage.settings,
        blocks: activePage.blocks.map((b) => ({
          ...b,
          id: `blk_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`,
        })),
      });
      const created = normalizePage(res.page);
      setPages((prev) => [created, ...prev]);
      setSelectedId(created.id);
      setActivePage(created);
      latestDraftRef.current = created;
      savedSnapshotRef.current = structuredClone(created);
      dirtyRef.current = false;
      setIsDirty(false);
      setSaveState('idle');
      flashToast('ページを複製しました');
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : '複製に失敗しました。');
    }
  };

  const handleDuplicatePage = async () => {
    if (!activePage) return;
    if (dirtyRef.current) {
      setMoreOpen(false);
      setPendingNavAction(() => performDuplicatePage);
      return;
    }
    await performDuplicatePage();
  };

  const handleDeletePage = async () => {
    if (!activePage) return;
    try {
      await workspaceApi.deletePage(token, activePage.id);
      const remaining = pages.filter((p) => p.id !== activePage.id);
      setPages(remaining.map((p) => (p.parentId === activePage.id ? { ...p, parentId: null } : p)));
      setDeleteConfirmOpen(false);
      setActivePage(null);
      latestDraftRef.current = null;
      dirtyRef.current = false;
      setSelectedId(null);
      flashToast('ページを削除しました');
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : '削除に失敗しました。');
    }
  };

  const handleExportMarkdown = (download: boolean) => {
    if (!activePage) return;
    setMoreOpen(false);
    const md = exportPageToMarkdown(activePage.title, activePage.blocks);
    if (download) {
      const blob = new Blob([md], { type: 'text/markdown;charset=utf-8' });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `${(activePage.title || 'page').replace(/[/\\:*?"<>|]/g, '_')}.md`;
      document.body.appendChild(a);
      a.click();
      a.remove();
      URL.revokeObjectURL(url);
      flashToast('Markdownをダウンロードしました');
    } else {
      navigator.clipboard?.writeText(md).then(() => flashToast('Markdownをコピーしました')).catch(() => undefined);
    }
  };

  // Cover Image Upload
  const handleCoverFileSelected = async (file: File) => {
    try {
      const dataUrl = await compressImageFileToDataUrl(file, 1600, 0.84);
      updateDraft((p) => ({ ...p, coverImage: dataUrl, coverColor: '', coverPosition: 50 }));
      setCoverModalOpen(false);
      setRepositioningCover(false);
      window.setTimeout(() => void flushSave(), 80);
      flashToast('ヘッダー画像を設定しました');
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'ヘッダー画像の読み込みに失敗しました。');
    }
  };

  // Block helpers
  const updateBlock = (blockId: string, patch: Partial<PageBlock>, recordHistory = true) => {
    if (isReadOnly) return;
    updateDraft(
      (prev) => ({
        ...prev,
        blocks: prev.blocks.map((b) => (b.id === blockId ? { ...b, ...patch } : b)),
      }),
      recordHistory
    );
  };

  const insertBlockAfter = (afterId: string | null, type: PageBlockType = 'paragraph') => {
    if (isReadOnly) return;
    const newBlk = makeBlock(type, '');
    pendingFocusIdRef.current = newBlk.id;
    updateDraft((prev) => {
      if (!afterId) return { ...prev, blocks: [...prev.blocks, newBlk] };
      const idx = prev.blocks.findIndex((b) => b.id === afterId);
      if (idx < 0) return { ...prev, blocks: [...prev.blocks, newBlk] };
      const copy = [...prev.blocks];
      copy.splice(idx + 1, 0, newBlk);
      return { ...prev, blocks: copy };
    }, true);
  };

  const duplicateBlock = (blockId: string) => {
    if (isReadOnly) return;
    updateDraft((prev) => {
      const idx = prev.blocks.findIndex((b) => b.id === blockId);
      if (idx < 0) return prev;
      const clone: PageBlock = {
        ...structuredClone(prev.blocks[idx]),
        id: `blk_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`,
      };
      const copy = [...prev.blocks];
      copy.splice(idx + 1, 0, clone);
      return { ...prev, blocks: copy };
    }, true);
    setTypeMenuBlockId(null);
  };

  const removeBlock = (blockId: string) => {
    if (isReadOnly) return;
    updateDraft((prev) => {
      const idx = prev.blocks.findIndex((b) => b.id === blockId);
      if (prev.blocks.length <= 1) {
        return { ...prev, blocks: [makeBlock('paragraph', '')] };
      }
      const nextBlocks = prev.blocks.filter((b) => b.id !== blockId);
      pendingFocusIdRef.current = nextBlocks[Math.max(0, idx - 1)]?.id || null;
      return { ...prev, blocks: nextBlocks };
    }, true);
  };

  const moveBlockDelta = (blockId: string, delta: -1 | 1) => {
    if (isReadOnly) return;
    updateDraft((prev) => {
      const idx = prev.blocks.findIndex((b) => b.id === blockId);
      const nextIdx = idx + delta;
      if (idx < 0 || nextIdx < 0 || nextIdx >= prev.blocks.length) return prev;
      const copy = [...prev.blocks];
      const [moved] = copy.splice(idx, 1);
      copy.splice(nextIdx, 0, moved);
      return { ...prev, blocks: copy };
    }, true);
  };

  const moveBlockTo = (sourceId: string, targetId: string) => {
    if (sourceId === targetId || isReadOnly) return;
    updateDraft((prev) => {
      const srcIdx = prev.blocks.findIndex((b) => b.id === sourceId);
      const dstIdx = prev.blocks.findIndex((b) => b.id === targetId);
      if (srcIdx < 0 || dstIdx < 0) return prev;
      const copy = [...prev.blocks];
      const [moved] = copy.splice(srcIdx, 1);
      copy.splice(dstIdx, 0, moved);
      return { ...prev, blocks: copy };
    }, true);
  };

  const applyBlockType = (blockId: string, newType: PageBlockType, clearSlash = false) => {
    if (isReadOnly) return;
    updateDraft((prev) => ({
      ...prev,
      blocks: prev.blocks.map((b) => {
        if (b.id !== blockId) return b;
        const fresh = makeBlock(newType, clearSlash ? '' : b.text);
        fresh.id = b.id;
        if (newType === 'todo') fresh.checked = Boolean(b.checked);
        if (newType === 'image' || newType === 'bookmark' || newType === 'file' || newType === 'embed' || newType === 'button') {
          fresh.url = b.url || '';
        }
        return fresh;
      }),
    }), true);
    setSlashMenu(null);
    setTypeMenuBlockId(null);
    if (!['image', 'divider', 'table', 'toc', 'columns2'].includes(newType)) {
      pendingFocusIdRef.current = blockId;
    }
  };

  const handleWrapSelection = (prefix: string, suffix = prefix) => {
    if (!focusedBlockId || isReadOnly) return;
    const el = blockRefs.current.get(focusedBlockId);
    if (!el) return;
    const start = el.selectionStart;
    const end = el.selectionEnd;
    const val = el.value;
    const selected = val.slice(start, end) || 'テキスト';
    const nextVal = `${val.slice(0, start)}${prefix}${selected}${suffix}${val.slice(end)}`;
    updateBlock(focusedBlockId, { text: nextVal });
    requestAnimationFrame(() => {
      el.focus();
      el.setSelectionRange(start + prefix.length, start + prefix.length + selected.length);
    });
  };

  const handleBlockTextChange = (block: PageBlock, rawVal: string) => {
    if (block.type === 'paragraph') {
      if (rawVal === '# ') return applyBlockType(block.id, 'h1', true);
      if (rawVal === '## ') return applyBlockType(block.id, 'h2', true);
      if (rawVal === '### ') return applyBlockType(block.id, 'h3', true);
      if (rawVal === '- ' || rawVal === '* ') return applyBlockType(block.id, 'bullet', true);
      if (rawVal === '1. ') return applyBlockType(block.id, 'numbered', true);
      if (rawVal === '[] ' || rawVal === '[ ] ') return applyBlockType(block.id, 'todo', true);
      if (rawVal === '> ') return applyBlockType(block.id, 'quote', true);
      if (rawVal === '```') return applyBlockType(block.id, 'code', true);
      if (rawVal === '---') {
        applyBlockType(block.id, 'divider', true);
        insertBlockAfter(block.id, 'paragraph');
        return;
      }
    }
    if (rawVal.startsWith('/') && block.type !== 'code') {
      setSlashMenu({ blockId: block.id, query: rawVal.slice(1).toLowerCase(), activeIdx: 0 });
    } else if (slashMenu?.blockId === block.id) {
      setSlashMenu(null);
    }
    updateBlock(block.id, { text: rawVal });
  };

  const handleImageFileSelected = async (file: File) => {
    if (!imageUploadBlockId) return;
    try {
      const url = await compressImageFileToDataUrl(file, 1400, 0.82);
      if (isSafePageImageUrl(url)) updateBlock(imageUploadBlockId, { url });
    } catch {
      setErrorMsg('画像の読み込みに失敗しました。');
    } finally {
      setImageUploadBlockId(null);
    }
  };

  const filteredSlashOptions = useMemo(() => {
    if (!slashMenu) return [];
    const q = slashMenu.query.trim();
    if (!q) return BLOCK_TYPE_OPTIONS;
    return BLOCK_TYPE_OPTIONS.filter(
      (opt) =>
        opt.label.toLowerCase().includes(q) ||
        opt.type.toLowerCase().includes(q) ||
        opt.category.toLowerCase().includes(q) ||
        opt.hint.toLowerCase().includes(q)
    );
  }, [slashMenu]);

  const handleShareUpdate = async (patch: {
    shareEnabled?: boolean;
    regenerateShareToken?: boolean;
    customShareToken?: string;
  }) => {
    if (!activePage) return;
    setShareBusy(true);
    try {
      const res = await workspaceApi.updatePage(token, activePage.id, patch);
      const updated = normalizePage(res.page);
      if (savedSnapshotRef.current) {
        savedSnapshotRef.current = {
          ...savedSnapshotRef.current,
          shareEnabled: updated.shareEnabled,
          shareToken: updated.shareToken,
        };
      }
      setActivePage((prev) =>
        prev
          ? { ...prev, shareEnabled: updated.shareEnabled, shareToken: updated.shareToken }
          : prev
      );
      if (latestDraftRef.current) {
        latestDraftRef.current = {
          ...latestDraftRef.current,
          shareEnabled: updated.shareEnabled,
          shareToken: updated.shareToken,
        };
      }
      setPages((prev) =>
        prev.map((p) =>
          p.id === updated.id
            ? { ...p, shareEnabled: updated.shareEnabled, shareToken: updated.shareToken }
            : p
        )
      );
      if (typeof patch.shareEnabled === 'boolean') {
        flashToast(patch.shareEnabled ? 'ページを公開しました' : 'ページを非公開にしました');
      } else if (patch.customShareToken) {
        flashToast('リンクURLを変更しました');
      }
    } catch (err) {
      const msg = err instanceof Error ? err.message : '共有設定の更新に失敗しました。';
      setErrorMsg(msg);
      throw err;
    } finally {
      setShareBusy(false);
    }
  };

  const openLinkModal = () => {
    let selectedText = '';
    if (focusedBlockId) {
      const el = blockRefs.current.get(focusedBlockId);
      if (el) selectedText = el.value.slice(el.selectionStart, el.selectionEnd);
    }
    setLinkLabelDraft(selectedText);
    setLinkUrlDraft('https://');
    setLinkInsertMode('inline');
    setLinkModalOpen(true);
  };

  const handleConfirmLinkInsert = () => {
    const rawUrl = linkUrlDraft.trim();
    const safeUrl =
      rawUrl.startsWith('#') || isSafeHttpUrl(rawUrl) ? rawUrl : '';
    if (!safeUrl) {
      setErrorMsg('有効なURL（https://... または /api/...）を入力してください。');
      return;
    }
    const label = linkLabelDraft.trim() || safeUrl;
    if (linkInsertMode === 'bookmark') {
      const nextBlock: PageBlock = {
        ...makeBlock('bookmark', label),
        url: safeUrl,
        description: '',
      };
      updateDraft((p) => ({ ...p, blocks: [...p.blocks, nextBlock] }), true);
    } else if (linkInsertMode === 'button') {
      const nextBlock: PageBlock = {
        ...makeBlock('button', label),
        url: safeUrl,
        variant: 'primary',
        align: 'left',
      };
      updateDraft((p) => ({ ...p, blocks: [...p.blocks, nextBlock] }), true);
    } else {
      const mdLink = `[${label}](${safeUrl})`;
      if (focusedBlockId) {
        const el = blockRefs.current.get(focusedBlockId);
        if (el) {
          const start = el.selectionStart;
          const end = el.selectionEnd;
          const val = el.value;
          const nextVal = `${val.slice(0, start)}${mdLink}${val.slice(end)}`;
          updateBlock(focusedBlockId, { text: nextVal });
        } else {
          const blk = activePage?.blocks.find((b) => b.id === focusedBlockId);
          if (blk) updateBlock(focusedBlockId, { text: `${blk.text}${blk.text ? ' ' : ''}${mdLink}` });
        }
      } else {
        const nextBlock = makeBlock('paragraph', mdLink);
        updateDraft((p) => ({ ...p, blocks: [...p.blocks, nextBlock] }), true);
      }
    }
    setLinkModalOpen(false);
    flashToast('リンクを挿入しました（保存すると反映されます）');
  };

  const openPortalFilePicker = async (blockId: string) => {
    setFilePickerBlockId(blockId);
    setPortalFilesLoading(true);
    try {
      const res = await workspaceApi.listFiles(token);
      setPortalFiles((res.files || []).filter((f) => !f.deletedAt));
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'ファイル一覧の取得に失敗しました。');
    } finally {
      setPortalFilesLoading(false);
    }
  };

  const handleAttachUploadedFile = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    const blockId = attachFileBlockIdRef.current;
    e.target.value = '';
    if (!file || !blockId) return;
    if (file.size > 15 * 1024 * 1024) {
      setErrorMsg('添付できるファイルは15MBまでです。');
      return;
    }
    setFileUploadingBlockId(blockId);
    setErrorMsg(null);
    try {
      const base64 = await new Promise<string>((resolve, reject) => {
        const reader = new FileReader();
        reader.onload = () => {
          const r = typeof reader.result === 'string' ? reader.result : '';
          const i = r.indexOf(',');
          resolve(i >= 0 ? r.slice(i + 1) : r);
        };
        reader.onerror = () => reject(new Error('読み込みに失敗しました。'));
        reader.readAsDataURL(file);
      });
      const res = await workspaceApi.uploadFile(token, {
        filename: file.name,
        contentType: file.type || 'application/octet-stream',
        contentBase64: base64,
        folderId: null,
      });
      const uploaded = res.file;
      const contentUrl = `/api/admin/workspace/files/${encodeURIComponent(uploaded.id)}/content?inline=1`;
      updateBlock(blockId, {
        text: uploaded.filename,
        url: contentUrl,
        fileMime: uploaded.contentType,
        fileSize: uploaded.sizeBytes,
        height: 460,
      });
      setPreviewEmbedBlockIds((prev) => new Set(prev).add(blockId));
      flashToast('ファイルを埋め込みました（保存すると反映されます）');
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'アップロードに失敗しました。');
    } finally {
      setFileUploadingBlockId(null);
    }
  };

  const breadcrumbs = useMemo(() => {
    if (!activePage) return [];
    const map = new Map(pages.map((p) => [p.id, p]));
    const chain: WorkspacePageRecord[] = [];
    let cur = activePage.parentId;
    const seen = new Set<string>();
    while (cur && map.has(cur) && !seen.has(cur)) {
      seen.add(cur);
      const node = map.get(cur)!;
      chain.unshift(node);
      cur = node.parentId;
    }
    return chain;
  }, [activePage, pages]);

  const childPages = useMemo(
    () => (activePage ? pages.filter((p) => p.parentId === activePage.id) : []),
    [activePage, pages]
  );

  const headings = useMemo(
    () =>
      (activePage?.blocks || []).filter(
        (b) => (b.type === 'h1' || b.type === 'h2' || b.type === 'h3') && b.text.trim()
      ),
    [activePage?.blocks]
  );

  const pageStats = useMemo(() => {
    if (!activePage) return { chars: 0, blocks: 0, readMin: 1 };
    const textAll = activePage.blocks
      .map((b) => `${b.text || ''} ${b.body || ''} ${b.rightText || ''} ${(b.rows || []).flat().join(' ')}`)
      .join(' ');
    const chars = textAll.replace(/\s+/g, '').length;
    const readMin = Math.max(1, Math.ceil(chars / 450));
    return { chars, blocks: activePage.blocks.length, readMin };
  }, [activePage]);

  const q = search.trim().toLowerCase();
  const visiblePages = useMemo(
    () => (q ? pages.filter((p) => p.title.toLowerCase().includes(q)) : pages),
    [pages, q]
  );
  const starredPages = useMemo(() => visiblePages.filter((p) => p.isStarred), [visiblePages]);
  const sharedWithMePages = useMemo(() => visiblePages.filter((p) => p.isSharedWithMe), [visiblePages]);
  const ownPages = useMemo(() => visiblePages.filter((p) => !p.isSharedWithMe), [visiblePages]);

  const renderTree = (parentId: string | null, depth: number) => {
    const items = ownPages.filter((p) => (q ? parentId === null : (p.parentId || null) === parentId));
    if (items.length === 0) return null;
    return items.map((p) => {
      const hasChildren = !q && ownPages.some((c) => c.parentId === p.id);
      const expanded = expandedIds.has(p.id);
      const active = selectedId === p.id;
      return (
        <div key={p.id}>
          <div
            className={`group h-8 pr-1.5 rounded-[3px] flex items-center gap-1 cursor-pointer transition-colors ${
              active
                ? 'bg-[var(--brand-tint)] text-[var(--brand)] font-bold'
                : 'text-[#222222] hover:bg-[#EFF3F1]'
            }`}
            style={{ paddingLeft: `${8 + depth * 14}px` }}
            onClick={() => void openPage(p.id)}
            onContextMenu={(e) => {
              openMenu(
                e,
                [
                  {
                    label: '開く',
                    icon: FileText,
                    onClick: () => void openPage(p.id),
                  },
                  ...(!isViewer
                    ? [
                        {
                          label: 'サブページを作成',
                          icon: Plus,
                          onClick: () => void handleCreatePage(p.id),
                        },
                      ]
                    : []),
                  {
                    label: '印刷メニューを開く…',
                    icon: Printer,
                    onClick: () => {
                      void openPage(p.id);
                      openPrintDialog({ kind: 'page' });
                    },
                  },
                  {
                    label: '共有設定',
                    icon: Share2,
                    onClick: () => {
                      void openPage(p.id).then(() => setShareOpen(true));
                    },
                  },
                ],
                p.title || '無題のページ'
              );
            }}
          >
            <button
              type="button"
              onClick={(e) => {
                e.stopPropagation();
                if (!hasChildren) return;
                setExpandedIds((prev) => {
                  const next = new Set(prev);
                  if (next.has(p.id)) next.delete(p.id);
                  else next.add(p.id);
                  return next;
                });
              }}
              aria-label="展開"
              className="w-4 h-4 inline-flex items-center justify-center shrink-0 text-[#888888]"
            >
              {hasChildren ? (
                expanded ? <ChevronDown className="w-3.5 h-3.5" /> : <ChevronRight className="w-3.5 h-3.5" />
              ) : null}
            </button>
            {p.icon ? (
              <span className="text-[13.5px] leading-none shrink-0">{p.icon}</span>
            ) : (
              <FileText className="w-3.5 h-3.5 shrink-0 opacity-75" />
            )}
            <span className="text-[12.5px] truncate flex-1">{p.title || '無題のページ'}</span>
            {p.shareEnabled && <Link2 className="w-3 h-3 text-[var(--brand)] shrink-0 opacity-80" />}
            {!isViewer && (
              <button
                type="button"
                title="サブページを追加"
                aria-label="サブページを追加"
                onClick={(e) => {
                  e.stopPropagation();
                  void handleCreatePage(p.id);
                }}
                className="w-5 h-5 rounded-[2px] hover:bg-[#DCE3DF] opacity-0 group-hover:opacity-100 inline-flex items-center justify-center text-[#555555] shrink-0 cursor-pointer"
              >
                <Plus className="w-3 h-3" />
              </button>
            )}
          </div>
          {hasChildren && expanded && renderTree(p.id, depth + 1)}
        </div>
      );
    });
  };

  const hasCoverImg = Boolean(activePage && isSafePageImageUrl(activePage.coverImage));
  const hasCoverColor = Boolean(activePage && activePage.coverColor && !hasCoverImg);
  const hasAnyCover = hasCoverImg || hasCoverColor;

  const widthCls =
    settings.width === 'full'
      ? 'max-w-none'
      : settings.width === 'wide'
        ? 'max-w-[1080px]'
        : 'max-w-[780px]';

  const fontCls =
    settings.font === 'serif' ? 'font-serif' : settings.font === 'mono' ? 'font-mono' : '';

  let numberedIdx = 0;

  return (
    <div className="flex-1 flex min-h-0 bg-white overflow-hidden relative">
      <input
        ref={imgInputRef}
        type="file"
        accept="image/png,image/jpeg,image/webp,image/gif"
        className="hidden"
        onChange={(e) => {
          const f = e.target.files?.[0];
          if (f) void handleImageFileSelected(f);
          e.currentTarget.value = '';
        }}
      />
      <input
        ref={coverFileInputRef}
        type="file"
        accept="image/png,image/jpeg,image/webp,image/gif"
        className="hidden"
        onChange={(e) => {
          const f = e.target.files?.[0];
          if (f) void handleCoverFileSelected(f);
          e.currentTarget.value = '';
        }}
      />

      {sidebarOpen && (
        <div
          className="fixed inset-0 z-30 bg-black/35 lg:hidden no-print"
          onClick={() => setSidebarOpen(false)}
          aria-hidden="true"
        />
      )}

      {/* Left Page Tree Sidebar */}
      {sidebarOpen && (
        <aside className="fixed lg:static inset-y-0 left-0 z-40 w-[260px] shrink-0 bg-[#FBFDFC] border-r border-[#DCE3DF] flex flex-col no-print">
          <div className="p-3 border-b border-[#E5E9E7] space-y-2">
            <div className="flex items-center justify-between gap-2">
              <span className="text-[13.5px] font-bold text-[#111111] flex items-center gap-1.5">
                <FileText className="w-4 h-4 text-[var(--brand)]" />
                ページ
              </span>
              <div className="flex items-center gap-1">
                <button
                  type="button"
                  onClick={() => {
                    setTemplateParentId(null);
                    setTemplateModalOpen(true);
                  }}
                  title="テンプレートから作成"
                  aria-label="テンプレートから作成"
                  className="h-7 w-7 rounded-[3px] border border-[#DCE3DF] bg-white hover:bg-[#EFF3F1] inline-flex items-center justify-center text-[#444444] cursor-pointer"
                >
                  <LayoutTemplate className="w-3.5 h-3.5" />
                </button>
                <button
                  type="button"
                  onClick={() => void handleCreatePage(null)}
                  className="h-7 px-2 rounded-[3px] bg-[var(--brand)] hover:bg-[var(--brand-dark)] text-white text-[11.5px] font-bold inline-flex items-center gap-1 cursor-pointer"
                >
                  <Plus className="w-3.5 h-3.5" />
                  新規
                </button>
              </div>
            </div>
            <div className="relative">
              <Search className="w-3.5 h-3.5 text-[#888888] absolute left-2 top-1/2 -translate-y-1/2 pointer-events-none" />
              <input
                type="search"
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder="ページを検索"
                className="w-full h-8 pl-7 pr-2 rounded-[3px] border border-[#DCE3DF] bg-white text-[12px] focus:outline-none focus:border-[var(--brand)]"
              />
            </div>
          </div>

          <div className="flex-1 overflow-y-auto p-2 space-y-4">
            {loading ? (
              <TopLoadingTrigger />
            ) : (
              <>
                {starredPages.length > 0 && (
                  <div className="space-y-0.5">
                    <div className="px-2 py-1 text-[10.5px] font-bold text-[#777777]">お気に入り</div>
                    {starredPages.map((p) => (
                      <button
                        key={`star-${p.id}`}
                        type="button"
                        onClick={() => void openPage(p.id)}
                        className={`w-full h-8 px-2 rounded-[3px] flex items-center gap-2 text-left text-[12.5px] cursor-pointer ${
                          selectedId === p.id
                            ? 'bg-[var(--brand-tint)] text-[var(--brand)] font-bold'
                            : 'text-[#222222] hover:bg-[#EFF3F1]'
                        }`}
                      >
                        <Star className="w-3 h-3 text-[#D97706] fill-[#D97706] shrink-0" />
                        <span className="truncate">{p.title || '無題のページ'}</span>
                      </button>
                    ))}
                  </div>
                )}

                <div className="space-y-0.5">
                  <div className="px-2 py-1 text-[10.5px] font-bold text-[#777777]">マイページ</div>
                  {ownPages.length === 0 ? (
                    <div className="px-2 py-2 text-[11.5px] text-[#888888]">ページがありません</div>
                  ) : (
                    renderTree(null, 0)
                  )}
                </div>

                {sharedWithMePages.length > 0 && (
                  <div className="space-y-0.5">
                    <div className="px-2 py-1 text-[10.5px] font-bold text-[#777777] flex items-center gap-1">
                      <Users className="w-3 h-3" />
                      共有されたページ
                    </div>
                    {sharedWithMePages.map((p) => (
                      <button
                        key={`shared-${p.id}`}
                        type="button"
                        onClick={() => void openPage(p.id)}
                        className={`w-full h-8 px-2 rounded-[3px] flex items-center gap-2 text-left text-[12.5px] cursor-pointer ${
                          selectedId === p.id
                            ? 'bg-[var(--brand-tint)] text-[var(--brand)] font-bold'
                            : 'text-[#222222] hover:bg-[#EFF3F1]'
                        }`}
                      >
                        {p.icon ? (
                          <span className="text-[13px] shrink-0">{p.icon}</span>
                        ) : (
                          <FileText className="w-3.5 h-3.5 opacity-70 shrink-0" />
                        )}
                        <span className="truncate flex-1">{p.title || '無題のページ'}</span>
                      </button>
                    ))}
                  </div>
                )}
              </>
            )}
          </div>
        </aside>
      )}

      {/* Main Column */}
      <div className="flex-1 flex flex-col min-w-0 min-h-0 bg-white">
        {/* Top Toolbar */}
        <div className="shrink-0 h-11 px-2.5 sm:px-3 border-b border-[#E5E9E7] flex items-center justify-between gap-2 bg-white no-print relative z-20">
          <div className="flex items-center gap-1 min-w-0">
            <button
              type="button"
              onClick={() => setSidebarOpen((v) => !v)}
              aria-label="ページ一覧を切替"
              className="w-8 h-8 rounded-[3px] hover:bg-[#F2F5F3] inline-flex items-center justify-center text-[#333333] shrink-0 cursor-pointer"
            >
              <Menu className="w-4 h-4" />
            </button>
            {onBackToWiki && (
              <button
                type="button"
                onClick={onBackToWiki}
                className="h-9 sm:h-7 px-2.5 sm:px-2 rounded-[3px] border border-[#DCE3DF] hover:bg-[#F2F5F3] text-[11.5px] font-bold text-[var(--brand)] inline-flex items-center gap-1 shrink-0 cursor-pointer mr-1 whitespace-nowrap"
              >
                ← 社内WIKI
              </button>
            )}
            {activePage && (
              <div className="flex items-center gap-1 min-w-0 text-[12.5px] text-[#555555]">
                {breadcrumbs.map((b) => (
                  <span key={b.id} className="hidden md:inline-flex items-center gap-1 shrink-0">
                    <button
                      type="button"
                      onClick={() => void openPage(b.id)}
                      className="hover:underline max-w-[110px] truncate cursor-pointer"
                    >
                      {b.title || '無題'}
                    </button>
                    <span className="text-[#AAAAAA]">/</span>
                  </span>
                ))}
                <span className="font-semibold text-[#111111] truncate max-w-[140px] sm:max-w-[220px]">
                  {activePage.icon ? `${activePage.icon} ` : ''}
                  {activePage.title || '無題のページ'}
                </span>
                {isReadOnly && (
                  <span className="ml-1 inline-flex items-center gap-0.5 text-[11px] text-[#666666] shrink-0">
                    <Lock className="w-3 h-3" />
                    <span className="hidden sm:inline">{isViewer ? '閲覧のみ' : 'ロック中'}</span>
                  </span>
                )}
              </div>
            )}
          </div>

          {activePage && (
            <div className="flex items-center gap-0.5 sm:gap-1 shrink-0">
              {!isViewer && (
                <div className="flex items-center gap-1 mr-1">
                  <span
                    className={`hidden xl:inline text-[11px] font-semibold mr-1 tabular-nums ${
                      saveState === 'error'
                        ? 'text-[#C83232]'
                        : isDirty
                          ? 'text-[#B45309]'
                          : 'text-[#777777]'
                    }`}
                  >
                    {saveState === 'saving'
                      ? '保存中...'
                      : saveState === 'error'
                        ? '保存失敗'
                        : isDirty
                          ? '未保存（未反映）'
                          : saveState === 'saved'
                            ? '保存・反映済'
                            : ''}
                  </span>
                  {isDirty && (
                    <button
                      type="button"
                      onClick={handleDiscardChanges}
                      title="未保存の変更を破棄して最後に保存した状態へ戻す"
                      className="hidden sm:inline-flex h-7 px-2 rounded-[3px] border border-[#DCE3DF] hover:bg-[#F2F5F3] text-[11.5px] font-semibold text-[#555555] items-center gap-1 cursor-pointer"
                    >
                      <RotateCcw className="w-3 h-3" />
                      破棄
                    </button>
                  )}
                  <button
                    type="button"
                    disabled={!isDirty || saveState === 'saving'}
                    onClick={() => void flushSave()}
                    title="保存して反映 (Ctrl+S)"
                    className={`h-7 px-2.5 rounded-[3px] text-[11.5px] font-bold inline-flex items-center gap-1 cursor-pointer transition-colors disabled:opacity-45 ${
                      isDirty
                        ? 'bg-[var(--brand)] hover:bg-[var(--brand-dark)] text-white'
                        : 'border border-[#C4D0CA] bg-white text-[#444444]'
                    }`}
                  >
                    <Save className="w-3.5 h-3.5" />
                    <span>{saveState === 'saving' ? '保存中' : '保存'}</span>
                  </button>
                </div>
              )}
              {!isReadOnly && viewMode === 'edit' && (
                <>
                  <button
                    type="button"
                    disabled={undoStack.length === 0}
                    onClick={handleUndo}
                    title="元に戻す (Ctrl+Z)"
                    aria-label="元に戻す"
                    className="hidden sm:inline-flex w-7 h-7 rounded-[3px] hover:bg-[#F2F5F3] items-center justify-center text-[#555555] disabled:opacity-30 cursor-pointer"
                  >
                    <Undo2 className="w-3.5 h-3.5" />
                  </button>
                  <button
                    type="button"
                    disabled={redoStack.length === 0}
                    onClick={handleRedo}
                    title="やり直す (Ctrl+Shift+Z)"
                    aria-label="やり直す"
                    className="hidden sm:inline-flex w-7 h-7 rounded-[3px] hover:bg-[#F2F5F3] items-center justify-center text-[#555555] disabled:opacity-30 cursor-pointer"
                  >
                    <Redo2 className="w-3.5 h-3.5" />
                  </button>
                </>
              )}
              {!isViewer && (
                <button
                  type="button"
                  onClick={() => setViewMode((m) => (m === 'edit' ? 'preview' : 'edit'))}
                  className="h-9 sm:h-7 px-2.5 sm:px-2 rounded-[3px] border border-[#DCE3DF] hover:bg-[#F2F5F3] text-[11.5px] font-semibold text-[#333333] cursor-pointer whitespace-nowrap"
                >
                  {viewMode === 'edit' ? 'プレビュー' : '編集'}
                </button>
              )}
              {activePage.myAccess === 'owner' && (
                <button
                  type="button"
                  disabled={shareBusy}
                  onClick={() => {
                    void handleShareUpdate({ shareEnabled: !activePage.shareEnabled }).catch(() => undefined);
                  }}
                  title={activePage.shareEnabled ? 'クリックして非公開にする' : 'クリックして外部公開する'}
                  className={`h-9 sm:h-7 px-2.5 rounded-full text-[11.5px] font-bold inline-flex items-center gap-1 cursor-pointer transition-colors disabled:opacity-50 whitespace-nowrap ${
                    activePage.shareEnabled
                      ? 'bg-[#E6F4EC] text-[#0B6B3A] border border-[#9FD1B5] hover:bg-[#D4ECDF]'
                      : 'bg-[#F4F6F5] text-[#555555] border border-[#C4D0CA] hover:bg-[#E9ECEB]'
                  }`}
                >
                  {activePage.shareEnabled ? (
                    <>
                      <Globe className="w-3 h-3" />
                      <span>公開中</span>
                    </>
                  ) : (
                    <>
                      <Lock className="w-3 h-3" />
                      <span>非公開</span>
                    </>
                  )}
                </button>
              )}
              {activePage.shareEnabled && activePage.shareToken && (
                <a
                  href={buildShareUrl(activePage.shareToken)}
                  target="_blank"
                  rel="noopener noreferrer"
                  title="公開ページを開く"
                  aria-label="公開ページを開く"
                  className="h-9 w-9 sm:h-7 sm:w-7 rounded-[3px] hover:bg-[#F2F5F3] text-[var(--brand)] inline-flex items-center justify-center"
                >
                  <ExternalLink className="w-3.5 h-3.5" />
                </a>
              )}
              <button
                type="button"
                onClick={() => setShareOpen(true)}
                className="h-9 sm:h-7 px-3 sm:px-2.5 rounded-[3px] bg-[var(--brand)] hover:bg-[var(--brand-dark)] text-white text-[11.5px] font-bold inline-flex items-center gap-1 cursor-pointer whitespace-nowrap"
              >
                <Share2 className="w-3.5 h-3.5" />
                <span className="hidden sm:inline">共有</span>
              </button>
              <button
                type="button"
                title="目次・統計パネル"
                aria-label="目次・統計パネル"
                onClick={() => setOutlineOpen((v) => !v)}
                className={`w-7 h-7 rounded-[3px] inline-flex items-center justify-center cursor-pointer ${
                  outlineOpen ? 'bg-[var(--brand-tint)] text-[var(--brand)]' : 'hover:bg-[#F2F5F3] text-[#555555]'
                }`}
              >
                <ListTree className="w-4 h-4" />
              </button>
              {!isViewer && (
                <button
                  type="button"
                  title="お気に入り"
                  aria-label="お気に入り"
                  onClick={() => {
                    updateDraft((p) => ({ ...p, isStarred: !p.isStarred }));
                    window.setTimeout(() => void flushSave(), 60);
                  }}
                  className="hidden sm:inline-flex w-7 h-7 rounded-[3px] hover:bg-[#F2F5F3] items-center justify-center cursor-pointer"
                >
                  <Star
                    className={`w-4 h-4 ${
                      activePage.isStarred ? 'text-[#D97706] fill-[#D97706]' : 'text-[#777777]'
                    }`}
                  />
                </button>
              )}

              {/* Page Style Settings Popover */}
              {!isViewer && (
                <div className="relative" data-popover="settings">
                  <button
                    type="button"
                    title="ページ設定"
                    aria-label="ページ設定"
                    onClick={() => {
                      setSettingsOpen((v) => !v);
                      setMoreOpen(false);
                    }}
                    className="w-7 h-7 rounded-[3px] hover:bg-[#F2F5F3] inline-flex items-center justify-center text-[#555555] cursor-pointer"
                  >
                    <SlidersHorizontal className="w-3.5 h-3.5" />
                  </button>
                  {settingsOpen && (
                    <div className="absolute right-0 top-full mt-1.5 w-64 bg-white border border-[#C4D0CA] rounded-[3px] shadow-lg p-3 space-y-3 z-40">
                      <div className="space-y-1.5">
                        <div className="text-[11px] font-bold text-[#666666]">フォント</div>
                        <div className="grid grid-cols-3 gap-1">
                          {(
                            [
                              ['sans', 'ゴシック'],
                              ['serif', '明朝'],
                              ['mono', '等幅'],
                            ] as const
                          ).map(([f, lbl]) => (
                            <button
                              key={f}
                              type="button"
                              onClick={() => {
                                updateDraft((p) => ({ ...p, settings: { ...p.settings, font: f } }));
                                window.setTimeout(() => void flushSave(), 80);
                              }}
                              className={`h-8 rounded-[3px] border text-[11.5px] font-semibold cursor-pointer ${
                                settings.font === f
                                  ? 'border-[var(--brand)] bg-[var(--brand-tint)] text-[var(--brand)]'
                                  : 'border-[#DCE3DF] text-[#333333] hover:bg-[#F2F5F3]'
                              }`}
                            >
                              {lbl}
                            </button>
                          ))}
                        </div>
                      </div>
                      <div className="space-y-1.5">
                        <div className="text-[11px] font-bold text-[#666666]">コンテンツ幅</div>
                        <div className="grid grid-cols-3 gap-1">
                          {(
                            [
                              ['standard', '標準'],
                              ['wide', 'ワイド'],
                              ['full', 'フル'],
                            ] as const
                          ).map(([w, lbl]) => (
                            <button
                              key={w}
                              type="button"
                              onClick={() => {
                                updateDraft((p) => ({ ...p, settings: { ...p.settings, width: w } }));
                                window.setTimeout(() => void flushSave(), 80);
                              }}
                              className={`h-8 rounded-[3px] border text-[11.5px] font-semibold cursor-pointer ${
                                settings.width === w
                                  ? 'border-[var(--brand)] bg-[var(--brand-tint)] text-[var(--brand)]'
                                  : 'border-[#DCE3DF] text-[#333333] hover:bg-[#F2F5F3]'
                              }`}
                            >
                              {lbl}
                            </button>
                          ))}
                        </div>
                      </div>
                      <div className="space-y-2 pt-2 border-t border-[#E7ECE9]">
                        <div className="text-[11px] font-bold text-[#666666]">公開ページ表示</div>
                        <label className="flex items-center justify-between text-[12px] cursor-pointer">
                          <span className="font-semibold text-[#222222]">ヘッダーを表示</span>
                          <input
                            type="checkbox"
                            checked={!settings.hideSiteHeader}
                            onChange={(e) => {
                              const hide = !e.target.checked;
                              updateDraft((p) => ({
                                ...p,
                                settings: { ...p.settings, hideSiteHeader: hide },
                              }));
                            }}
                            className="w-4 h-4 accent-[var(--brand)]"
                          />
                        </label>
                        <label className="flex items-center justify-between text-[12px] cursor-pointer">
                          <span className="font-semibold text-[#222222]">フッターを表示</span>
                          <input
                            type="checkbox"
                            checked={!settings.hideSiteFooter}
                            onChange={(e) => {
                              const hide = !e.target.checked;
                              updateDraft((p) => ({
                                ...p,
                                settings: { ...p.settings, hideSiteFooter: hide },
                              }));
                            }}
                            className="w-4 h-4 accent-[var(--brand)]"
                          />
                        </label>
                      </div>
                      <div className="space-y-2 pt-2 border-t border-[#E7ECE9]">
                        <label className="flex items-center justify-between text-[12px] cursor-pointer">
                          <span className="font-semibold text-[#222222]">社内WIKIに掲載</span>
                          <input
                            type="checkbox"
                            checked={Boolean(settings.isWiki)}
                            onChange={(e) => {
                              const checked = e.target.checked;
                              updateDraft((p) => ({
                                ...p,
                                settings: {
                                  ...p.settings,
                                  isWiki: checked,
                                  wikiCategory: checked ? p.settings.wikiCategory || 'マニュアル' : p.settings.wikiCategory,
                                },
                              }));
                            }}
                            className="w-4 h-4 accent-[var(--brand)]"
                          />
                        </label>
                        {settings.isWiki && (
                          <select
                            value={settings.wikiCategory || 'マニュアル'}
                            onChange={(e) => {
                              const val = e.target.value;
                              updateDraft((p) => ({
                                ...p,
                                settings: { ...p.settings, wikiCategory: val },
                              }));
                            }}
                            className="w-full h-8 px-2 rounded-[3px] border border-[#C4D0CA] bg-white text-[12px]"
                          >
                            <option value="マニュアル">マニュアル</option>
                            <option value="規程・ルール">規程・ルール</option>
                            <option value="業務手順">業務手順</option>
                            <option value="議事録">議事録</option>
                            <option value="FAQ">FAQ</option>
                            <option value="オンボーディング">オンボーディング</option>
                            <option value="ナレッジ">ナレッジ</option>
                          </select>
                        )}
                      </div>
                      <div className="space-y-2 pt-2 border-t border-[#E7ECE9]">
                        <label className="flex items-center justify-between text-[12px] cursor-pointer">
                          <span className="font-semibold text-[#222222]">小さめの文字</span>
                          <input
                            type="checkbox"
                            checked={settings.smallText}
                            onChange={(e) => {
                              const checked = e.target.checked;
                              updateDraft((p) => ({
                                ...p,
                                settings: { ...p.settings, smallText: checked },
                              }));
                              window.setTimeout(() => void flushSave(), 80);
                            }}
                            className="w-4 h-4 accent-[var(--brand)]"
                          />
                        </label>
                        <label className="flex items-center justify-between text-[12px] cursor-pointer">
                          <span className="font-semibold text-[#222222] inline-flex items-center gap-1">
                            {settings.locked ? <Lock className="w-3.5 h-3.5" /> : <Unlock className="w-3.5 h-3.5" />}
                            ページをロック
                          </span>
                          <input
                            type="checkbox"
                            checked={settings.locked}
                            onChange={(e) => {
                              const checked = e.target.checked;
                              updateDraft((p) => ({
                                ...p,
                                settings: { ...p.settings, locked: checked },
                              }));
                              window.setTimeout(() => void flushSave(), 80);
                            }}
                            className="w-4 h-4 accent-[var(--brand)]"
                          />
                        </label>
                      </div>
                    </div>
                  )}
                </div>
              )}

              {/* More Actions Popover */}
              <div className="relative" data-popover="more">
                <button
                  type="button"
                  title="その他の操作"
                  aria-label="その他の操作"
                  onClick={() => {
                    setMoreOpen((v) => !v);
                    setSettingsOpen(false);
                  }}
                  className="w-7 h-7 rounded-[3px] hover:bg-[#F2F5F3] inline-flex items-center justify-center text-[#555555] cursor-pointer"
                >
                  <MoreHorizontal className="w-4 h-4" />
                </button>
                {moreOpen && (
                  <div className="absolute right-0 top-full mt-1.5 w-52 bg-white border border-[#C4D0CA] rounded-[3px] shadow-lg p-1 space-y-0.5 z-40">
                    <button
                      type="button"
                      onClick={() => handleExportMarkdown(false)}
                      className="w-full px-2.5 py-2 rounded-[2px] hover:bg-[#F2F5F3] flex items-center gap-2 text-[12px] font-semibold text-[#222222] cursor-pointer"
                    >
                      <Copy className="w-3.5 h-3.5" />
                      Markdownをコピー
                    </button>
                    <button
                      type="button"
                      onClick={() => handleExportMarkdown(true)}
                      className="w-full px-2.5 py-2 rounded-[2px] hover:bg-[#F2F5F3] flex items-center gap-2 text-[12px] font-semibold text-[#222222] cursor-pointer"
                    >
                      <Download className="w-3.5 h-3.5" />
                      Markdownで保存 (.md)
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        setMoreOpen(false);
                        openPrintDialog({ kind: 'page' });
                      }}
                      className="w-full px-2.5 py-2 rounded-[2px] hover:bg-[#F2F5F3] flex items-center gap-2 text-[12px] font-semibold text-[#222222] cursor-pointer"
                    >
                      <Printer className="w-3.5 h-3.5" />
                      印刷 / PDF保存
                    </button>
                    {!isViewer && (
                      <>
                        <button
                          type="button"
                          onClick={() => void handleDuplicatePage()}
                          className="w-full px-2.5 py-2 rounded-[2px] hover:bg-[#F2F5F3] flex items-center gap-2 text-[12px] font-semibold text-[#222222] cursor-pointer"
                        >
                          <Copy className="w-3.5 h-3.5" />
                          ページを複製
                        </button>
                        <button
                          type="button"
                          onClick={() => {
                            setMoreOpen(false);
                            setTemplateParentId(activePage.id);
                            setTemplateModalOpen(true);
                          }}
                          className="w-full px-2.5 py-2 rounded-[2px] hover:bg-[#F2F5F3] flex items-center gap-2 text-[12px] font-semibold text-[#222222] cursor-pointer"
                        >
                          <LayoutTemplate className="w-3.5 h-3.5" />
                          サブページを作成
                        </button>
                      </>
                    )}
                    {activePage.myAccess === 'owner' && (
                      <div className="border-t border-[#E5E9E7] pt-1 mt-1">
                        <button
                          type="button"
                          onClick={() => {
                            setMoreOpen(false);
                            setDeleteConfirmOpen(true);
                          }}
                          className="w-full px-2.5 py-2 rounded-[2px] hover:bg-[#FDF2F2] flex items-center gap-2 text-[12px] font-semibold text-[#C83232] cursor-pointer"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                          ページを削除
                        </button>
                      </div>
                    )}
                  </div>
                )}
              </div>
            </div>
          )}
        </div>

        {/* Rich Inline Formatting Sub-bar (when editing) */}
        {activePage && viewMode === 'edit' && !isReadOnly && (
          <div className="shrink-0 min-h-10 sm:h-9 px-3 border-b border-[#ECEFED] bg-[#FBFDFC] flex items-center gap-1 overflow-x-auto no-scrollbar no-print">
            <button
              type="button"
              title="太字 (**text**)"
              onMouseDown={(e) => {
                e.preventDefault();
                handleWrapSelection('**');
              }}
              className="h-8 min-w-[32px] sm:h-6 sm:min-w-0 px-1.5 rounded-[2px] hover:bg-[#E7ECE9] inline-flex items-center justify-center text-[#333333] cursor-pointer shrink-0"
            >
              <Bold className="w-3.5 h-3.5" />
            </button>
            <button
              type="button"
              title="斜体 (*text*)"
              onMouseDown={(e) => {
                e.preventDefault();
                handleWrapSelection('*');
              }}
              className="h-8 min-w-[32px] sm:h-6 sm:min-w-0 px-1.5 rounded-[2px] hover:bg-[#E7ECE9] inline-flex items-center justify-center text-[#333333] cursor-pointer shrink-0"
            >
              <Italic className="w-3.5 h-3.5" />
            </button>
            <button
              type="button"
              title="取消線 (~~text~~)"
              onMouseDown={(e) => {
                e.preventDefault();
                handleWrapSelection('~~');
              }}
              className="h-8 min-w-[32px] sm:h-6 sm:min-w-0 px-1.5 rounded-[2px] hover:bg-[#E7ECE9] inline-flex items-center justify-center text-[#333333] cursor-pointer shrink-0"
            >
              <Strikethrough className="w-3.5 h-3.5" />
            </button>
            <button
              type="button"
              title="インラインコード (`code`)"
              onMouseDown={(e) => {
                e.preventDefault();
                handleWrapSelection('`');
              }}
              className="h-8 min-w-[32px] sm:h-6 sm:min-w-0 px-1.5 rounded-[2px] hover:bg-[#E7ECE9] inline-flex items-center justify-center text-[#333333] cursor-pointer shrink-0"
            >
              <Code className="w-3.5 h-3.5" />
            </button>
            <button
              type="button"
              title="リンクを設定・挿入"
              onMouseDown={(e) => {
                e.preventDefault();
                openLinkModal();
              }}
              className="h-8 sm:h-6 px-2.5 sm:px-2 rounded-[2px] hover:bg-[#E7ECE9] inline-flex items-center gap-1 text-[11.5px] font-semibold text-[#333333] cursor-pointer shrink-0 whitespace-nowrap"
            >
              <Link2 className="w-3.5 h-3.5" />
              <span>リンク</span>
            </button>
            <span className="h-4 w-px bg-[#DCE3DF] mx-1 shrink-0" />
            <span className="text-[11px] text-[#777777] whitespace-nowrap">
              「/」でHTML・SNS・ファイル等のブロック挿入（保存で公開・一覧に反映）
            </span>
          </div>
        )}

        {errorMsg && (
          <div className="shrink-0 px-4 py-2 border-b border-[#E5B8B8] bg-[#FDF2F2] text-[12px] text-[#A82020] flex items-center justify-between gap-2 no-print">
            <span>{errorMsg}</span>
            <button type="button" onClick={() => setErrorMsg(null)} className="cursor-pointer">
              <X className="w-4 h-4" />
            </button>
          </div>
        )}

        {/* Body + Optional Right Outline Drawer */}
        <div className="flex-1 flex min-h-0 overflow-hidden">
          <div className="flex-1 overflow-y-auto print-reset-height">
            {pageLoading ? (
              <TopLoadingTrigger />
            ) : !activePage ? (
              <div className="h-full min-h-[380px] flex flex-col items-center justify-center text-center p-8 space-y-4">
                <FileText className="w-10 h-10 text-[#9AA6A0]" />
                <div className="space-y-1">
                  <p className="text-[16px] font-bold text-[#111111]">
                    ヘッダー画像・表・目次・2カラム対応のWebページを作成できます
                  </p>
                </div>
                <div className="flex flex-wrap items-center justify-center gap-2">
                  <button
                    type="button"
                    onClick={() => void handleCreatePage(null)}
                    className="h-9 px-4 rounded-[3px] bg-[var(--brand)] hover:bg-[var(--brand-dark)] text-white text-[13px] font-bold inline-flex items-center gap-1.5 cursor-pointer"
                  >
                    <Plus className="w-4 h-4" />
                    新規ページを作成
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setTemplateParentId(null);
                      setTemplateModalOpen(true);
                    }}
                    className="h-9 px-4 rounded-[3px] border border-[#C4D0CA] hover:bg-[#F2F5F3] text-[#222222] text-[13px] font-bold inline-flex items-center gap-1.5 cursor-pointer"
                  >
                    <LayoutTemplate className="w-4 h-4" />
                    テンプレートから作成
                  </button>
                </div>
              </div>
            ) : viewMode === 'preview' || isReadOnly ? (
              <PageBlocksRenderer
                title={activePage.title}
                icon={activePage.icon}
                coverColor={activePage.coverColor}
                coverImage={activePage.coverImage}
                coverPosition={activePage.coverPosition}
                settings={activePage.settings}
                blocks={activePage.blocks}
                updatedAt={activePage.updatedAt}
                interactiveTodos={!isReadOnly}
                onToggleTodo={(bid, checked) => updateBlock(bid, { checked })}
                subPages={childPages.map((sp) => ({
                  id: sp.id,
                  title: sp.title,
                  icon: sp.icon,
                  onClick: () => void openPage(sp.id),
                }))}
              />
            ) : (
              <div className={`pb-32 ${fontCls}`}>
                {/* Full-bleed Header Image / Color Cover */}
                {hasCoverImg && (
                  <div
                    className={`w-full h-48 sm:h-64 md:h-72 bg-[#E9EEEC] overflow-hidden border-b border-[#E5E9E7] relative group ${
                      repositioningCover ? 'cursor-ns-resize' : ''
                    }`}
                    onMouseDown={(e) => {
                      if (!repositioningCover) return;
                      dragCoverStartYRef.current = {
                        y: e.clientY,
                        startPos: activePage.coverPosition,
                      };
                    }}
                    onMouseMove={(e) => {
                      if (!repositioningCover || !dragCoverStartYRef.current) return;
                      const delta = (e.clientY - dragCoverStartYRef.current.y) * -0.35;
                      const nextPos = Math.max(0, Math.min(100, Math.round(dragCoverStartYRef.current.startPos + delta)));
                      setActivePage((p) => (p ? { ...p, coverPosition: nextPos } : p));
                    }}
                    onMouseUp={() => {
                      if (repositioningCover && dragCoverStartYRef.current) {
                        dragCoverStartYRef.current = null;
                        if (activePage) scheduleSave(activePage);
                      }
                    }}
                    onMouseLeave={() => {
                      if (repositioningCover && dragCoverStartYRef.current) {
                        dragCoverStartYRef.current = null;
                        if (activePage) scheduleSave(activePage);
                      }
                    }}
                  >
                    <img
                      src={activePage.coverImage}
                      alt=""
                      draggable={false}
                      className="w-full h-full object-cover select-none pointer-events-none"
                      style={{ objectPosition: `center ${activePage.coverPosition}%` }}
                    />
                    {repositioningCover ? (
                      <div className="absolute inset-0 bg-black/25 flex items-center justify-center no-print">
                        <div className="px-4 py-2 rounded-[3px] bg-black/75 text-white text-[12.5px] font-bold flex items-center gap-3">
                          <span>上下にドラッグして位置を調整（{activePage.coverPosition}%）</span>
                          <button
                            type="button"
                            onClick={() => {
                              setRepositioningCover(false);
                              void flushSave();
                            }}
                            className="px-2.5 py-1 rounded-[2px] bg-white text-[#111111] text-[11.5px] font-bold cursor-pointer"
                          >
                            決定
                          </button>
                        </div>
                      </div>
                    ) : (
                      <div className="absolute bottom-2.5 right-3 flex items-center gap-1.5 opacity-95 sm:opacity-0 sm:group-hover:opacity-100 no-print">
                        <button
                          type="button"
                          onClick={() => {
                            setCoverUrlDraft(activePage.coverImage.startsWith('http') ? activePage.coverImage : '');
                            setCoverModalOpen(true);
                          }}
                          className="h-7 px-2.5 rounded-[3px] bg-white/95 border border-[#C4D0CA] text-[11.5px] font-bold text-[#222222] shadow-sm cursor-pointer"
                        >
                          ヘッダー画像を変更
                        </button>
                        <button
                          type="button"
                          onClick={() => setRepositioningCover(true)}
                          className="h-7 px-2.5 rounded-[3px] bg-white/95 border border-[#C4D0CA] text-[11.5px] font-bold text-[#222222] shadow-sm cursor-pointer"
                        >
                          位置を調整
                        </button>
                        <button
                          type="button"
                          onClick={() => {
                            updateDraft((p) => ({ ...p, coverImage: '', coverColor: '' }));
                            window.setTimeout(() => void flushSave(), 60);
                          }}
                          className="h-7 px-2 rounded-[3px] bg-white/95 border border-[#C4D0CA] text-[11.5px] font-bold text-[#C83232] shadow-sm cursor-pointer"
                        >
                          削除
                        </button>
                      </div>
                    )}
                  </div>
                )}

                {hasCoverColor && (
                  <div
                    className="w-full h-28 sm:h-36 md:h-44 border-b border-[#E5E9E7] relative group"
                    style={{ background: activePage.coverColor }}
                  >
                    <div className="absolute bottom-2.5 right-3 flex items-center gap-1.5 opacity-95 sm:opacity-0 sm:group-hover:opacity-100 no-print">
                      <button
                        type="button"
                        onClick={() => {
                          setCoverUrlDraft('');
                          setCoverModalOpen(true);
                        }}
                        className="h-7 px-2.5 rounded-[3px] bg-white/95 border border-[#C4D0CA] text-[11.5px] font-bold text-[#222222] shadow-sm cursor-pointer"
                      >
                        ヘッダー変更
                      </button>
                      <button
                        type="button"
                        onClick={() => {
                          updateDraft((p) => ({ ...p, coverImage: '', coverColor: '' }));
                          window.setTimeout(() => void flushSave(), 60);
                        }}
                        className="h-7 px-2 rounded-[3px] bg-white/95 border border-[#C4D0CA] text-[11.5px] font-bold text-[#C83232] shadow-sm cursor-pointer"
                      >
                        削除
                      </button>
                    </div>
                  </div>
                )}

                <div className={`${widthCls} mx-auto px-5 sm:px-10 space-y-4 ${hasAnyCover ? 'pt-0' : 'pt-6 sm:pt-10'}`}>
                  {/* Page Icon overlapping cover + Quick Controls */}
                  <div className="flex flex-wrap items-end justify-between gap-2">
                    <div className="relative" data-popover="icon">
                      {activePage.icon ? (
                        <button
                          type="button"
                          onClick={() => setIconPickerOpen((v) => !v)}
                          title="アイコンを変更"
                          className={`inline-flex items-center justify-center rounded-[4px] cursor-pointer hover:opacity-90 ${
                            hasAnyCover
                              ? '-mt-9 sm:-mt-11 w-[72px] h-[72px] sm:w-[84px] sm:h-[84px] text-[42px] sm:text-[48px] bg-white border border-[#E5E9E7] shadow-sm'
                              : 'text-[44px] leading-none pt-1'
                          }`}
                        >
                          {activePage.icon}
                        </button>
                      ) : null}

                      {iconPickerOpen && (
                        <div className="absolute left-0 top-full mt-1.5 z-40 w-64 bg-white border border-[#C4D0CA] rounded-[3px] shadow-lg p-2.5 space-y-2 no-print">
                          <div className="flex items-center justify-between text-[11px] font-bold text-[#666666]">
                            <span>アイコンを選択</span>
                            {activePage.icon && (
                              <button
                                type="button"
                                onClick={() => {
                                  updateDraft((p) => ({ ...p, icon: '' }));
                                  setIconPickerOpen(false);
                                }}
                                className="text-[#C83232] hover:underline cursor-pointer"
                              >
                                外す
                              </button>
                            )}
                          </div>
                          <div className="grid grid-cols-8 gap-1">
                            {ICON_PRESETS.map((emoji) => (
                              <button
                                key={emoji}
                                type="button"
                                onClick={() => {
                                  updateDraft((p) => ({ ...p, icon: emoji }));
                                  setIconPickerOpen(false);
                                  window.setTimeout(() => void flushSave(), 60);
                                }}
                                className="w-7 h-7 rounded-[2px] hover:bg-[#EFF3F1] text-[17px] inline-flex items-center justify-center cursor-pointer"
                              >
                                {emoji}
                              </button>
                            ))}
                          </div>
                        </div>
                      )}
                    </div>

                    <div className={`flex items-center gap-3 text-[11.5px] font-semibold text-[#888888] no-print ${hasAnyCover ? 'pt-2.5' : ''}`}>
                      {!activePage.icon && (
                        <button
                          type="button"
                          onClick={() => setIconPickerOpen((v) => !v)}
                          className="hover:text-[#111111] inline-flex items-center gap-1 cursor-pointer"
                        >
                          <Smile className="w-3.5 h-3.5" />
                          アイコン追加
                        </button>
                      )}
                      {!hasAnyCover && (
                        <button
                          type="button"
                          onClick={() => {
                            setCoverUrlDraft('');
                            setCoverModalOpen(true);
                          }}
                          className="hover:text-[#111111] inline-flex items-center gap-1 cursor-pointer"
                        >
                          <ImageIcon className="w-3.5 h-3.5" />
                          ヘッダー画像を追加
                        </button>
                      )}
                    </div>
                  </div>

                  {/* Page Title */}
                  <input
                    type="text"
                    value={activePage.title}
                    onChange={(e) => {
                      const val = e.target.value;
                      updateDraft((p) => ({ ...p, title: val }));
                    }}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter') {
                        e.preventDefault();
                        const firstId = activePage.blocks[0]?.id;
                        if (firstId) blockRefs.current.get(firstId)?.focus();
                      }
                    }}
                    placeholder="無題のページ"
                    className={`w-full font-bold leading-tight tracking-tight text-[#111111] placeholder:text-[#CCCCCC] bg-transparent border-0 focus:outline-none p-0 ${
                      settings.smallText ? 'text-[24px] sm:text-[30px]' : 'text-[28px] sm:text-[38px]'
                    }`}
                  />

                  {/* Block List */}
                  <div className={`space-y-1.5 pt-2 ${settings.smallText ? 'text-[13.5px]' : 'text-[15.5px]'}`}>
                    {activePage.blocks.map((block, index) => {
                      if (block.type === 'numbered') numberedIdx += 1;
                      else numberedIdx = 0;

                      const isDrop = dropBlockId === block.id && dragBlockId !== block.id;
                      const showSlash = slashMenu?.blockId === block.id;
                      const showTypeMenu = typeMenuBlockId === block.id;

                      const placeholderText =
                        block.type === 'h1'
                          ? '見出し 1'
                          : block.type === 'h2'
                            ? '見出し 2'
                            : block.type === 'h3'
                              ? '見出し 3'
                              : block.type === 'bullet'
                                ? 'リスト項目'
                                : block.type === 'numbered'
                                  ? '番号付き項目'
                                  : block.type === 'todo'
                                    ? 'ToDo項目'
                                    : block.type === 'toggle'
                                      ? 'トグルの見出し'
                                      : block.type === 'quote'
                                        ? '引用テキスト'
                                        : block.type === 'callout'
                                          ? '強調メモ'
                                          : block.type === 'code'
                                            ? 'コードを入力...'
                                            : 'テキストを入力（「/」でブロック挿入）';

                      const textCls =
                        block.type === 'h1'
                          ? 'text-[1.45em] font-bold text-[#111111] pt-4 pb-0.5'
                          : block.type === 'h2'
                            ? 'text-[1.25em] font-bold text-[#111111] pt-2.5'
                            : block.type === 'h3'
                              ? 'text-[1.08em] font-bold text-[#222222] pt-1.5'
                              : block.type === 'code'
                                ? 'text-[13px] font-mono text-[#111111]'
                                : 'leading-[1.75] text-[#222222]';

                      return (
                        <div
                          key={block.id}
                          id={`page-h-${block.id}`}
                          draggable
                          onDragStart={() => setDragBlockId(block.id)}
                          onDragEnd={() => {
                            setDragBlockId(null);
                            setDropBlockId(null);
                          }}
                          onDragOver={(e) => {
                            if (dragBlockId && dragBlockId !== block.id) {
                              e.preventDefault();
                              setDropBlockId(block.id);
                            }
                          }}
                          onDrop={(e) => {
                            if (dragBlockId && dragBlockId !== block.id) {
                              e.preventDefault();
                              moveBlockTo(dragBlockId, block.id);
                              setDragBlockId(null);
                              setDropBlockId(null);
                            }
                          }}
                          className={`group relative flex items-start gap-1 rounded-[3px] scroll-mt-16 ${
                            isDrop ? 'border-t-2 border-[var(--brand)]' : 'border-t-2 border-transparent'
                          }`}
                        >
                          {/* Left Gutter Controls */}
                          <div className="w-10 shrink-0 -ml-11 pt-1 hidden sm:flex items-center justify-end gap-0.5 opacity-0 group-hover:opacity-100 focus-within:opacity-100 no-print">
                            <button
                              type="button"
                              title="下にブロックを追加"
                              aria-label="下にブロックを追加"
                              onClick={() => insertBlockAfter(block.id, 'paragraph')}
                              className="w-5 h-5 rounded-[2px] hover:bg-[#EFF3F1] text-[#888888] inline-flex items-center justify-center cursor-pointer"
                            >
                              <Plus className="w-3.5 h-3.5" />
                            </button>
                            <button
                              type="button"
                              title="ドラッグ並替 / クリックで操作メニュー"
                              aria-label="ブロック操作メニュー"
                              onClick={() =>
                                setTypeMenuBlockId((cur) => (cur === block.id ? null : block.id))
                              }
                              className="w-5 h-5 rounded-[2px] hover:bg-[#EFF3F1] text-[#888888] inline-flex items-center justify-center cursor-grab active:cursor-grabbing"
                            >
                              <GripVertical className="w-3.5 h-3.5" />
                            </button>
                          </div>

                          {/* Block Content */}
                          <div className="flex-1 min-w-0 relative">
                            {block.type === 'divider' ? (
                              <div className="py-3 flex items-center gap-2">
                                <hr className="flex-1 border-0 border-t border-[#DCE3DF]" />
                                <button
                                  type="button"
                                  onClick={() => removeBlock(block.id)}
                                  className="opacity-0 group-hover:opacity-100 text-[#999999] hover:text-[#C83232] cursor-pointer no-print"
                                  aria-label="区切り線を削除"
                                >
                                  <X className="w-3.5 h-3.5" />
                                </button>
                              </div>
                            ) : block.type === 'toc' ? (
                              <div className="my-2 p-3.5 rounded-[3px] bg-[#F7FAF8] border border-[#DCE3DF] space-y-1.5">
                                <div className="flex items-center justify-between">
                                  <span className="text-[12px] font-bold text-[#444444]">目次（自動生成）</span>
                                  <button
                                    type="button"
                                    onClick={() => removeBlock(block.id)}
                                    className="text-[#999999] hover:text-[#C83232] cursor-pointer no-print"
                                    aria-label="目次を削除"
                                  >
                                    <X className="w-3.5 h-3.5" />
                                  </button>
                                </div>
                                {headings.length === 0 ? (
                                  <div className="text-[12px] text-[#777777]">見出し1〜3を追加すると自動で表示されます</div>
                                ) : (
                                  <ul className="space-y-0.5 text-[12.5px]">
                                    {headings.map((h) => (
                                      <li
                                        key={h.id}
                                        style={{ paddingLeft: h.type === 'h1' ? '0px' : h.type === 'h2' ? '14px' : '28px' }}
                                      >
                                        <a href={`#page-h-${h.id}`} className="text-[var(--brand)] hover:underline">
                                          {h.text}
                                        </a>
                                      </li>
                                    ))}
                                  </ul>
                                )}
                              </div>
                            ) : block.type === 'toggle' ? (
                              <div className="my-1 rounded-[3px] border border-[#DCE3DF] bg-[#FBFDFC] p-2 space-y-1.5">
                                <div className="flex items-center gap-1.5">
                                  <button
                                    type="button"
                                    onClick={() => updateBlock(block.id, { open: !block.open })}
                                    className="w-6 h-6 rounded-[2px] hover:bg-[#E7ECE9] inline-flex items-center justify-center shrink-0 cursor-pointer"
                                    aria-label="開閉"
                                  >
                                    {block.open ? (
                                      <ChevronDown className="w-4 h-4 text-[#555555]" />
                                    ) : (
                                      <ChevronRight className="w-4 h-4 text-[#555555]" />
                                    )}
                                  </button>
                                  <input
                                    type="text"
                                    value={block.text}
                                    onChange={(e) => updateBlock(block.id, { text: e.target.value })}
                                    placeholder="トグルの見出し"
                                    className="flex-1 min-w-0 font-semibold text-[#111111] bg-transparent border-0 focus:outline-none text-[0.98em]"
                                  />
                                  <button
                                    type="button"
                                    onClick={() => removeBlock(block.id)}
                                    className="text-[#999999] hover:text-[#C83232] cursor-pointer no-print"
                                    aria-label="削除"
                                  >
                                    <X className="w-3.5 h-3.5" />
                                  </button>
                                </div>
                                {block.open && (
                                  <textarea
                                    rows={2}
                                    value={block.body || ''}
                                    onChange={(e) => {
                                      autoResizeTextarea(e.currentTarget);
                                      updateBlock(block.id, { body: e.target.value });
                                    }}
                                    placeholder="折りたたむ詳細テキストを入力..."
                                    className="w-full pl-7 pr-2 bg-transparent border-0 focus:outline-none resize-none text-[0.93em] text-[#333333]"
                                  />
                                )}
                              </div>
                            ) : block.type === 'columns2' ? (
                              <div className="my-2 grid grid-cols-1 sm:grid-cols-2 gap-3 relative">
                                <textarea
                                  rows={3}
                                  value={block.text}
                                  onChange={(e) => {
                                    autoResizeTextarea(e.currentTarget);
                                    updateBlock(block.id, { text: e.target.value });
                                  }}
                                  placeholder="左カラムのテキスト"
                                  className="w-full p-3 rounded-[3px] border border-[#DCE3DF] bg-[#FBFDFC] focus:bg-white focus:border-[var(--brand)] focus:outline-none resize-none text-[0.94em]"
                                />
                                <textarea
                                  rows={3}
                                  value={block.rightText || ''}
                                  onChange={(e) => {
                                    autoResizeTextarea(e.currentTarget);
                                    updateBlock(block.id, { rightText: e.target.value });
                                  }}
                                  placeholder="右カラムのテキスト"
                                  className="w-full p-3 rounded-[3px] border border-[#DCE3DF] bg-[#FBFDFC] focus:bg-white focus:border-[var(--brand)] focus:outline-none resize-none text-[0.94em]"
                                />
                              </div>
                            ) : block.type === 'table' ? (
                              <div className="my-2 space-y-1.5">
                                <div className="overflow-x-auto border border-[#C4D0CA] rounded-[3px]">
                                  <table className="w-full border-collapse text-[0.9em] min-w-[380px]">
                                    <tbody>
                                      {(block.rows || [['', '']]).map((row, ri) => (
                                        <tr key={ri} className={ri === 0 ? 'bg-[#F2F6F4]' : 'bg-white'}>
                                          {row.map((cell, ci) => (
                                            <td
                                              key={ci}
                                              className="border-b border-r last:border-r-0 border-[#DCE3DF] p-0"
                                            >
                                              <input
                                                type="text"
                                                value={cell}
                                                onChange={(e) => {
                                                  const nextRows = (block.rows || []).map((r, rIdx) =>
                                                    rIdx === ri
                                                      ? r.map((c, cIdx) => (cIdx === ci ? e.target.value : c))
                                                      : r
                                                  );
                                                  updateBlock(block.id, { rows: nextRows });
                                                }}
                                                className={`w-full px-2.5 py-1.5 bg-transparent focus:outline-none focus:bg-[var(--brand-tint)]/30 ${
                                                  ri === 0 ? 'font-bold text-[#111111]' : 'text-[#222222]'
                                                }`}
                                              />
                                            </td>
                                          ))}
                                        </tr>
                                      ))}
                                    </tbody>
                                  </table>
                                </div>
                                <div className="flex flex-wrap items-center gap-1.5 text-[11px] font-semibold text-[#555555] no-print">
                                  <button
                                    type="button"
                                    onClick={() => {
                                      const cols = block.rows?.[0]?.length || 3;
                                      updateBlock(block.id, {
                                        rows: [...(block.rows || []), Array(cols).fill('')],
                                      });
                                    }}
                                    className="px-2 py-1 rounded-[2px] border border-[#DCE3DF] hover:bg-[#F2F5F3] cursor-pointer"
                                  >
                                    + 行を追加
                                  </button>
                                  <button
                                    type="button"
                                    onClick={() => {
                                      updateBlock(block.id, {
                                        rows: (block.rows || [['']]).map((r) => [...r, '']),
                                      });
                                    }}
                                    className="px-2 py-1 rounded-[2px] border border-[#DCE3DF] hover:bg-[#F2F5F3] cursor-pointer"
                                  >
                                    + 列を追加
                                  </button>
                                  {(block.rows?.length || 0) > 1 && (
                                    <button
                                      type="button"
                                      onClick={() =>
                                        updateBlock(block.id, { rows: (block.rows || []).slice(0, -1) })
                                      }
                                      className="px-2 py-1 rounded-[2px] border border-[#DCE3DF] hover:bg-[#FDF2F2] hover:text-[#C83232] cursor-pointer"
                                    >
                                      末尾の行削除
                                    </button>
                                  )}
                                  {(block.rows?.[0]?.length || 0) > 1 && (
                                    <button
                                      type="button"
                                      onClick={() =>
                                        updateBlock(block.id, {
                                          rows: (block.rows || []).map((r) => r.slice(0, -1)),
                                        })
                                      }
                                      className="px-2 py-1 rounded-[2px] border border-[#DCE3DF] hover:bg-[#FDF2F2] hover:text-[#C83232] cursor-pointer"
                                    >
                                      右端の列削除
                                    </button>
                                  )}
                                </div>
                              </div>
                            ) : block.type === 'image' ? (
                              <div className="my-2 p-3 rounded-[3px] border border-[#DCE3DF] bg-[#FBFDFC] space-y-2">
                                {isSafePageImageUrl(block.url) && (
                                  <img
                                    src={block.url}
                                    alt={block.text || ''}
                                    className="max-w-full max-h-[420px] rounded-[3px] mx-auto block"
                                  />
                                )}
                                <div className="flex flex-wrap items-center gap-2 no-print">
                                  <input
                                    type="url"
                                    value={block.url?.startsWith('data:') ? '' : block.url || ''}
                                    onChange={(e) => updateBlock(block.id, { url: e.target.value })}
                                    placeholder={
                                      block.url?.startsWith('data:')
                                        ? '画像アップロード済（URL上書き可）'
                                        : '画像URL（https://...）'
                                    }
                                    className="flex-1 min-w-[160px] h-8 px-2.5 rounded-[3px] border border-[#C4D0CA] bg-white text-[12px]"
                                  />
                                  <button
                                    type="button"
                                    onClick={() => {
                                      setImageUploadBlockId(block.id);
                                      imgInputRef.current?.click();
                                    }}
                                    className="h-8 px-2.5 rounded-[3px] border border-[#C4D0CA] bg-white hover:bg-[#EFF3F1] text-[11.5px] font-semibold cursor-pointer inline-flex items-center gap-1"
                                  >
                                    <Upload className="w-3.5 h-3.5" />
                                    画像を選択
                                  </button>
                                  <button
                                    type="button"
                                    onClick={() => removeBlock(block.id)}
                                    className="h-8 w-8 rounded-[3px] hover:bg-[#FDF2F2] text-[#888888] hover:text-[#C83232] inline-flex items-center justify-center cursor-pointer"
                                    aria-label="画像を削除"
                                  >
                                    <Trash2 className="w-3.5 h-3.5" />
                                  </button>
                                </div>
                                <input
                                  type="text"
                                  value={block.text}
                                  onChange={(e) => updateBlock(block.id, { text: e.target.value })}
                                  placeholder="キャプション（任意）"
                                  className="w-full h-7 px-2 bg-transparent border-0 text-[12px] text-[#555555] focus:outline-none text-center"
                                />
                              </div>
                            ) : block.type === 'html' ? (
                              <div className="my-2 p-3 rounded-[3px] border border-[#C4D0CA] bg-[#FBFDFC] space-y-2">
                                <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] font-bold text-[#555555]">
                                  <span className="inline-flex items-center gap-1">
                                    <Code className="w-3.5 h-3.5 text-[var(--brand)]" />
                                    HTML埋め込み（安全なサンドボックス表示）
                                  </span>
                                  <div className="flex items-center gap-1.5">
                                    <select
                                      value={block.height || 320}
                                      onChange={(e) =>
                                        updateBlock(block.id, { height: Number(e.target.value) })
                                      }
                                      aria-label="埋め込み高さ"
                                      className="h-6 px-1.5 rounded-[2px] border border-[#C4D0CA] bg-white text-[11px] font-semibold"
                                    >
                                      <option value={200}>高さ 200px</option>
                                      <option value={320}>高さ 320px</option>
                                      <option value={480}>高さ 480px</option>
                                      <option value={640}>高さ 640px</option>
                                    </select>
                                    <button
                                      type="button"
                                      onClick={() =>
                                        setPreviewEmbedBlockIds((prev) => {
                                          const next = new Set(prev);
                                          if (next.has(block.id)) next.delete(block.id);
                                          else next.add(block.id);
                                          return next;
                                        })
                                      }
                                      className="h-6 px-2 rounded-[2px] border border-[#C4D0CA] bg-white hover:bg-[#F2F6F4] text-[11px] font-semibold text-[#222222] inline-flex items-center gap-1 cursor-pointer"
                                    >
                                      <Eye className="w-3 h-3" />
                                      {previewEmbedBlockIds.has(block.id) ? 'コード編集' : 'プレビュー'}
                                    </button>
                                    <button
                                      type="button"
                                      onClick={() => removeBlock(block.id)}
                                      className="text-[#999999] hover:text-[#C83232] cursor-pointer"
                                      aria-label="削除"
                                    >
                                      <X className="w-3.5 h-3.5" />
                                    </button>
                                  </div>
                                </div>
                                <input
                                  type="text"
                                  value={block.text}
                                  onChange={(e) => updateBlock(block.id, { text: e.target.value })}
                                  placeholder="タイトル / キャプション（任意）"
                                  className="w-full h-8 px-2.5 rounded-[3px] border border-[#DCE3DF] bg-white text-[12px]"
                                />
                                {previewEmbedBlockIds.has(block.id) ? (
                                  <div className="rounded-[3px] border border-[#DCE3DF] bg-white overflow-hidden">
                                    <iframe
                                      title={block.text || 'HTMLプレビュー'}
                                      sandbox="allow-scripts"
                                      srcDoc={block.body || ''}
                                      style={{ height: `${block.height || 320}px` }}
                                      className="w-full border-0 block"
                                    />
                                  </div>
                                ) : (
                                  <textarea
                                    value={block.body || ''}
                                    onChange={(e) => updateBlock(block.id, { body: e.target.value })}
                                    rows={7}
                                    placeholder={'<div style="padding:16px;background:#f4f7f5;">\n  <h3>カスタムHTML</h3>\n  <p>CSS・SVG・埋め込みウィジェット等を記述できます。</p>\n</div>'}
                                    className="w-full p-2.5 rounded-[3px] border border-[#C4D0CA] bg-white font-mono text-[12px] leading-relaxed resize-y focus:outline-none focus:border-[var(--brand)]"
                                  />
                                )}
                              </div>
                            ) : block.type === 'bookmark' || block.type === 'file' || block.type === 'embed' ? (
                              <div className="my-2 p-3 rounded-[3px] border border-[#DCE3DF] bg-[#FBFDFC] space-y-2">
                                <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] font-bold text-[#666666]">
                                  <div className="flex items-center gap-2">
                                    <span>
                                      {block.type === 'bookmark'
                                        ? 'Webブックマーク'
                                        : block.type === 'file'
                                          ? 'ファイル埋め込み（PDF・画像・動画・資料）'
                                          : 'SNS・外部埋め込み（YouTube / X / Instagram / TikTok / Spotify / 地図）'}
                                    </span>
                                    {block.type === 'embed' && getSafeEmbedInfo(block.url) && (
                                      <span className="px-1.5 py-0.5 rounded-[2px] bg-[var(--brand-tint)] text-[var(--brand)] text-[10px] font-bold">
                                        {getSafeEmbedInfo(block.url)?.provider}を検出
                                      </span>
                                    )}
                                  </div>
                                  <div className="flex items-center gap-2">
                                    {(block.type === 'embed' || block.type === 'file') && (
                                      <select
                                        value={block.height || (block.type === 'file' ? 460 : 420)}
                                        onChange={(e) =>
                                          updateBlock(block.id, { height: Number(e.target.value) })
                                        }
                                        aria-label="表示高さ"
                                        className="h-6 px-1.5 rounded-[2px] border border-[#C4D0CA] bg-white text-[11px] font-semibold"
                                      >
                                        <option value={240}>高さ 240px</option>
                                        <option value={360}>高さ 360px</option>
                                        <option value={460}>高さ 460px</option>
                                        <option value={600}>高さ 600px</option>
                                        <option value={780}>高さ 780px</option>
                                      </select>
                                    )}
                                    {isSafeHttpUrl(block.url) && (
                                      <a
                                        href={block.url}
                                        target="_blank"
                                        rel="noopener noreferrer"
                                        className="text-[var(--brand)] hover:underline inline-flex items-center gap-0.5"
                                      >
                                        開く
                                        <ExternalLink className="w-3 h-3" />
                                      </a>
                                    )}
                                    <button
                                      type="button"
                                      onClick={() => removeBlock(block.id)}
                                      className="text-[#999999] hover:text-[#C83232] cursor-pointer"
                                      aria-label="削除"
                                    >
                                      <X className="w-3.5 h-3.5" />
                                    </button>
                                  </div>
                                </div>
                                {block.type === 'file' && (
                                  <div className="flex flex-wrap items-center gap-1.5">
                                    <button
                                      type="button"
                                      disabled={fileUploadingBlockId === block.id}
                                      onClick={() => {
                                        attachFileBlockIdRef.current = block.id;
                                        attachFileInputRef.current?.click();
                                      }}
                                      className="h-7 px-2.5 rounded-[3px] border border-[var(--brand)] bg-white hover:bg-[var(--brand-tint)] text-[11.5px] font-bold text-[var(--brand)] inline-flex items-center gap-1 cursor-pointer disabled:opacity-50"
                                    >
                                      <Upload className="w-3 h-3" />
                                      {fileUploadingBlockId === block.id ? 'アップロード中...' : 'PCからアップロード'}
                                    </button>
                                    <button
                                      type="button"
                                      onClick={() => void openPortalFilePicker(block.id)}
                                      className="h-7 px-2.5 rounded-[3px] border border-[#C4D0CA] bg-white hover:bg-[#F2F6F4] text-[11.5px] font-semibold text-[#222222] inline-flex items-center gap-1 cursor-pointer"
                                    >
                                      <FolderOpen className="w-3 h-3" />
                                      ファイル管理から選択
                                    </button>
                                  </div>
                                )}
                                <input
                                  type="text"
                                  value={block.text}
                                  onChange={(e) => updateBlock(block.id, { text: e.target.value })}
                                  placeholder="タイトル / 表示名"
                                  className="w-full h-8 px-2.5 rounded-[3px] border border-[#C4D0CA] bg-white text-[12.5px] font-semibold"
                                />
                                <input
                                  type="text"
                                  value={block.url || ''}
                                  onChange={(e) => {
                                    const val = e.target.value;
                                    updateBlock(block.id, { url: val });
                                    if (block.type === 'embed' && isGoogleMapsShortLink(val)) {
                                      void workspaceApi
                                        .resolveMapUrl(token, val.trim())
                                        .then((res) => {
                                          if (res?.resolvedUrl) {
                                            updateBlock(block.id, { url: res.resolvedUrl });
                                            flashToast('Google マップの短縮URLを埋め込み用に変換しました');
                                          }
                                        })
                                        .catch(() => {
                                          /* keep original URL and show manual hint below */
                                        });
                                    }
                                  }}
                                  placeholder={
                                    block.type === 'embed'
                                      ? 'Google マップ / YouTube / X / Instagram / TikTok / Spotify URL または <iframe> コード'
                                      : 'https://... または /api/public/shared/...'
                                  }
                                  className="w-full h-8 px-2.5 rounded-[3px] border border-[#C4D0CA] bg-white text-[12px]"
                                />
                                {block.type === 'embed' && isGoogleMapsShortLink(block.url) && (
                                  <div className="flex flex-wrap items-center justify-between gap-2 px-2.5 py-1.5 rounded-[3px] border border-[#E2D6A8] bg-[#FDFBF0] text-[11.5px] text-[#5C4B12]">
                                    <span>
                                      短縮リンクを検出しました。自動変換できない場合は、ブラウザで開いた後のURLまたは「地図を埋め込む」のiframeコードを貼り付けてください。
                                    </span>
                                    <button
                                      type="button"
                                      onClick={() => {
                                        if (!block.url) return;
                                        void workspaceApi
                                          .resolveMapUrl(token, block.url.trim())
                                          .then((res) => {
                                            if (res?.resolvedUrl) {
                                              updateBlock(block.id, { url: res.resolvedUrl });
                                              flashToast('Google マップのURLを展開しました');
                                            }
                                          })
                                          .catch((err) => {
                                            setErrorMsg(
                                              err instanceof Error ? err.message : '地図URLを展開できませんでした。'
                                            );
                                          });
                                      }}
                                      className="h-6 px-2 rounded-[2px] border border-[#C9B97E] bg-white hover:bg-[#F7F2DC] text-[11px] font-bold text-[#4A3C0D] shrink-0 cursor-pointer"
                                    >
                                      埋め込みURLに変換
                                    </button>
                                  </div>
                                )}
                                {block.type === 'bookmark' && (
                                  <input
                                    type="text"
                                    value={block.description || ''}
                                    onChange={(e) => updateBlock(block.id, { description: e.target.value })}
                                    placeholder="説明文（任意）"
                                    className="w-full h-8 px-2.5 rounded-[3px] border border-[#DCE3DF] bg-white text-[12px]"
                                  />
                                )}
                              </div>
                            ) : block.type === 'button' ? (
                              <div className="my-2 p-3 rounded-[3px] border border-[#DCE3DF] bg-[#FBFDFC] space-y-2">
                                <div className="flex flex-wrap items-center gap-2">
                                  <input
                                    type="text"
                                    value={block.text}
                                    onChange={(e) => updateBlock(block.id, { text: e.target.value })}
                                    placeholder="ボタンのラベル"
                                    className="flex-1 min-w-[140px] h-8 px-2.5 rounded-[3px] border border-[#C4D0CA] bg-white text-[12.5px] font-bold"
                                  />
                                  <input
                                    type="url"
                                    value={block.url || ''}
                                    onChange={(e) => updateBlock(block.id, { url: e.target.value })}
                                    placeholder="リンク先URL（https://...）"
                                    className="flex-1 min-w-[180px] h-8 px-2.5 rounded-[3px] border border-[#C4D0CA] bg-white text-[12px]"
                                  />
                                </div>
                                <div className="flex flex-wrap items-center justify-between gap-2 text-[11.5px]">
                                  <div className="flex items-center gap-1.5">
                                    {(['primary', 'outline'] as const).map((v) => (
                                      <button
                                        key={v}
                                        type="button"
                                        onClick={() => updateBlock(block.id, { variant: v })}
                                        className={`h-7 px-2 rounded-[2px] border font-semibold cursor-pointer ${
                                          (block.variant || 'primary') === v
                                            ? 'border-[var(--brand)] bg-[var(--brand-tint)] text-[var(--brand)]'
                                            : 'border-[#DCE3DF] bg-white text-[#444444]'
                                        }`}
                                      >
                                        {v === 'primary' ? '塗りつぶし' : '枠線'}
                                      </button>
                                    ))}
                                    {(['left', 'center', 'right'] as const).map((a) => (
                                      <button
                                        key={a}
                                        type="button"
                                        onClick={() => updateBlock(block.id, { align: a })}
                                        className={`h-7 px-2 rounded-[2px] border font-semibold cursor-pointer ${
                                          (block.align || 'left') === a
                                            ? 'border-[var(--brand)] bg-[var(--brand-tint)] text-[var(--brand)]'
                                            : 'border-[#DCE3DF] bg-white text-[#444444]'
                                        }`}
                                      >
                                        {a === 'left' ? '左' : a === 'center' ? '中央' : '右'}
                                      </button>
                                    ))}
                                  </div>
                                  <button
                                    type="button"
                                    onClick={() => removeBlock(block.id)}
                                    className="text-[#C83232] hover:underline font-semibold cursor-pointer"
                                  >
                                    削除
                                  </button>
                                </div>
                              </div>
                            ) : (
                              <div
                                className={`flex items-start gap-2 ${
                                  block.type === 'quote'
                                    ? 'border-l-[3px] border-[#111111] pl-3.5 py-0.5'
                                    : block.type === 'callout'
                                      ? 'rounded-[3px] bg-[#F4F7F5] border border-[#D4DFD9] px-3.5 py-2.5'
                                      : block.type === 'code'
                                        ? 'rounded-[3px] bg-[#F4F5F6] border border-[#DCDFE1] px-3.5 py-2.5'
                                        : ''
                                }`}
                              >
                                {block.type === 'bullet' && (
                                  <span className="mt-[0.72em] w-1.5 h-1.5 rounded-full bg-[#333333] shrink-0" />
                                )}
                                {block.type === 'numbered' && (
                                  <span className="min-w-[1.3em] text-right font-semibold text-[#555555] tabular-nums shrink-0 leading-[1.75]">
                                    {numberedIdx}.
                                  </span>
                                )}
                                {block.type === 'todo' && (
                                  <input
                                    type="checkbox"
                                    checked={Boolean(block.checked)}
                                    onChange={(e) => updateBlock(block.id, { checked: e.target.checked })}
                                    className="mt-1.5 w-4 h-4 accent-[var(--brand)] shrink-0 cursor-pointer"
                                  />
                                )}
                                <textarea
                                  ref={(el) => {
                                    if (el) {
                                      blockRefs.current.set(block.id, el);
                                      autoResizeTextarea(el);
                                    } else {
                                      blockRefs.current.delete(block.id);
                                    }
                                  }}
                                  rows={1}
                                  value={block.text}
                                  placeholder={placeholderText}
                                  onFocus={() => setFocusedBlockId(block.id)}
                                  onChange={(e) => {
                                    autoResizeTextarea(e.currentTarget);
                                    handleBlockTextChange(block, e.target.value);
                                  }}
                                  onKeyDown={(e) => {
                                    if (showSlash && filteredSlashOptions.length > 0) {
                                      if (e.key === 'ArrowDown') {
                                        e.preventDefault();
                                        setSlashMenu((s) =>
                                          s ? { ...s, activeIdx: (s.activeIdx + 1) % filteredSlashOptions.length } : null
                                        );
                                        return;
                                      }
                                      if (e.key === 'ArrowUp') {
                                        e.preventDefault();
                                        setSlashMenu((s) =>
                                          s
                                            ? {
                                                ...s,
                                                activeIdx: (s.activeIdx - 1 + filteredSlashOptions.length) % filteredSlashOptions.length,
                                              }
                                            : null
                                        );
                                        return;
                                      }
                                      if (e.key === 'Enter') {
                                        e.preventDefault();
                                        const picked = filteredSlashOptions[slashMenu.activeIdx];
                                        if (picked) {
                                          applyBlockType(block.id, picked.type, true);
                                          if (picked.type === 'divider') insertBlockAfter(block.id, 'paragraph');
                                        }
                                        return;
                                      }
                                      if (e.key === 'Escape') {
                                        setSlashMenu(null);
                                        return;
                                      }
                                    }
                                    if (e.key === 'Enter' && !e.shiftKey && block.type !== 'code') {
                                      e.preventDefault();
                                      if (
                                        (block.type === 'bullet' || block.type === 'numbered' || block.type === 'todo') &&
                                        !block.text.trim()
                                      ) {
                                        applyBlockType(block.id, 'paragraph', false);
                                        return;
                                      }
                                      const contType: PageBlockType =
                                        block.type === 'bullet' || block.type === 'numbered' || block.type === 'todo'
                                          ? block.type
                                          : 'paragraph';
                                      insertBlockAfter(block.id, contType);
                                    } else if (e.key === 'Backspace' && block.text === '') {
                                      if (block.type !== 'paragraph') {
                                        e.preventDefault();
                                        applyBlockType(block.id, 'paragraph', false);
                                      } else if (activePage.blocks.length > 1) {
                                        e.preventDefault();
                                        removeBlock(block.id);
                                      }
                                    } else if (e.key === 'ArrowUp' && index > 0 && e.currentTarget.selectionStart === 0) {
                                      const prevId = activePage.blocks[index - 1]?.id;
                                      if (prevId) blockRefs.current.get(prevId)?.focus();
                                    } else if (
                                      e.key === 'ArrowDown' &&
                                      index < activePage.blocks.length - 1 &&
                                      e.currentTarget.selectionEnd === block.text.length
                                    ) {
                                      const nextId = activePage.blocks[index + 1]?.id;
                                      if (nextId) blockRefs.current.get(nextId)?.focus();
                                    }
                                  }}
                                  className={`flex-1 min-w-0 bg-transparent border-0 focus:outline-none resize-none overflow-hidden p-0 placeholder:text-[#C5CBC8] ${textCls} ${
                                    block.type === 'todo' && block.checked ? 'line-through text-[#888888]' : ''
                                  }`}
                                />
                              </div>
                            )}

                            {/* Categorized Slash Command Menu */}
                            {showSlash && (
                              <div data-popover="slash-menu" className="absolute left-0 top-full mt-1 z-30 w-64 max-h-80 overflow-y-auto bg-white border border-[#C4D0CA] rounded-[3px] shadow-xl p-1 no-print">
                                {filteredSlashOptions.length === 0 ? (
                                  <div className="px-3 py-2 text-[12px] text-[#777777]">一致するブロックがありません</div>
                                ) : (
                                  filteredSlashOptions.map((opt, oi) => {
                                    const Icon = opt.icon;
                                    const showCat = oi === 0 || filteredSlashOptions[oi - 1].category !== opt.category;
                                    return (
                                      <div key={opt.type}>
                                        {showCat && (
                                          <div className="px-2 pt-1.5 pb-0.5 text-[10px] font-bold text-[#888888]">
                                            {opt.category}
                                          </div>
                                        )}
                                        <button
                                          type="button"
                                          onMouseDown={(e) => {
                                            e.preventDefault();
                                            applyBlockType(block.id, opt.type, true);
                                            if (opt.type === 'divider') insertBlockAfter(block.id, 'paragraph');
                                          }}
                                          className={`w-full px-2.5 py-1.5 rounded-[2px] flex items-center gap-2.5 text-left cursor-pointer ${
                                            oi === slashMenu.activeIdx
                                              ? 'bg-[var(--brand-tint)] text-[var(--brand)]'
                                              : 'hover:bg-[#F2F5F3] text-[#222222]'
                                          }`}
                                        >
                                          <Icon className="w-4 h-4 shrink-0" />
                                          <div className="min-w-0 flex-1">
                                            <div className="text-[12.5px] font-semibold">{opt.label}</div>
                                            <div className="text-[10.5px] text-[#777777]">{opt.hint}</div>
                                          </div>
                                        </button>
                                      </div>
                                    );
                                  })
                                )}
                              </div>
                            )}

                            {/* Block Actions Menu */}
                            {showTypeMenu && (
                              <div data-popover="block-menu" className="absolute left-0 top-full mt-1 z-30 w-56 max-h-80 overflow-y-auto bg-white border border-[#C4D0CA] rounded-[3px] shadow-xl p-1 space-y-0.5 no-print">
                                <div className="flex items-center gap-1 px-1 pb-1 border-b border-[#ECEFED]">
                                  <button
                                    type="button"
                                    title="上へ移動"
                                    onClick={() => {
                                      moveBlockDelta(block.id, -1);
                                      setTypeMenuBlockId(null);
                                    }}
                                    className="flex-1 h-7 rounded-[2px] hover:bg-[#F2F5F3] inline-flex items-center justify-center gap-1 text-[11px] font-semibold cursor-pointer"
                                  >
                                    <ArrowUp className="w-3 h-3" />
                                    上へ
                                  </button>
                                  <button
                                    type="button"
                                    title="下へ移動"
                                    onClick={() => {
                                      moveBlockDelta(block.id, 1);
                                      setTypeMenuBlockId(null);
                                    }}
                                    className="flex-1 h-7 rounded-[2px] hover:bg-[#F2F5F3] inline-flex items-center justify-center gap-1 text-[11px] font-semibold cursor-pointer"
                                  >
                                    <ArrowDown className="w-3 h-3" />
                                    下へ
                                  </button>
                                  <button
                                    type="button"
                                    title="複製"
                                    onClick={() => duplicateBlock(block.id)}
                                    className="flex-1 h-7 rounded-[2px] hover:bg-[#F2F5F3] inline-flex items-center justify-center gap-1 text-[11px] font-semibold cursor-pointer"
                                  >
                                    <Copy className="w-3 h-3" />
                                    複製
                                  </button>
                                </div>
                                <div className="px-2 py-1 text-[10px] font-bold text-[#888888]">種類を変更</div>
                                {BLOCK_TYPE_OPTIONS.slice(0, 14).map((opt) => {
                                  const Icon = opt.icon;
                                  return (
                                    <button
                                      key={opt.type}
                                      type="button"
                                      onClick={() => applyBlockType(block.id, opt.type, false)}
                                      className="w-full px-2 py-1.5 rounded-[2px] flex items-center gap-2 text-[12px] hover:bg-[#F2F5F3] text-[#222222] cursor-pointer"
                                    >
                                      <Icon className="w-3.5 h-3.5 text-[#555555]" />
                                      {opt.label}
                                    </button>
                                  );
                                })}
                                <div className="border-t border-[#E5E9E7] pt-1 mt-1">
                                  <button
                                    type="button"
                                    onClick={() => {
                                      removeBlock(block.id);
                                      setTypeMenuBlockId(null);
                                    }}
                                    className="w-full px-2 py-1.5 rounded-[2px] flex items-center gap-2 text-[12px] text-[#C83232] hover:bg-[#FDF2F2] cursor-pointer"
                                  >
                                    <Trash2 className="w-3.5 h-3.5" />
                                    ブロックを削除
                                  </button>
                                </div>
                              </div>
                            )}
                          </div>
                        </div>
                      );
                    })}
                  </div>

                  {/* Quick Add Block Bar */}
                  <div className="pt-5 flex flex-wrap items-center gap-1.5 no-print">
                    {(
                      [
                        ['paragraph', '+ テキスト'],
                        ['h2', '見出し'],
                        ['bullet', '箇条書き'],
                        ['todo', 'ToDo'],
                        ['toggle', 'トグル'],
                        ['table', '表'],
                        ['columns2', '2カラム'],
                        ['callout', 'コールアウト'],
                        ['image', '画像'],
                        ['bookmark', 'ブックマーク'],
                        ['embed', '埋め込み'],
                        ['button', 'ボタン'],
                        ['toc', '目次'],
                        ['divider', '区切り線'],
                      ] as const
                    ).map(([type, label]) => (
                      <button
                        key={type}
                        type="button"
                        onClick={() =>
                          insertBlockAfter(
                            activePage.blocks[activePage.blocks.length - 1]?.id || null,
                            type
                          )
                        }
                        className="h-7 px-2.5 rounded-[3px] border border-[#DCE3DF] hover:border-[var(--brand)] hover:bg-[#F2F6F4] text-[11.5px] font-semibold text-[#555555] cursor-pointer"
                      >
                        {label}
                      </button>
                    ))}
                  </div>

                  {/* Sub-pages quick cards */}
                  {childPages.length > 0 && (
                    <section className="pt-8 mt-6 border-t border-[#E5E9E7] space-y-2 no-print">
                      <div className="text-[11.5px] font-bold text-[#777777]">サブページ</div>
                      <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                        {childPages.map((sp) => (
                          <button
                            key={sp.id}
                            type="button"
                            onClick={() => void openPage(sp.id)}
                            className="px-3 py-2 rounded-[3px] border border-[#DCE3DF] hover:border-[var(--brand)] bg-[#FBFDFC] hover:bg-[#F2F6F4] flex items-center gap-2 text-left text-[13px] font-semibold text-[#111111] cursor-pointer"
                          >
                            {sp.icon ? (
                              <span className="text-[15px]">{sp.icon}</span>
                            ) : (
                              <FileText className="w-4 h-4 text-[var(--brand)] shrink-0" />
                            )}
                            <span className="truncate">{sp.title || '無題のページ'}</span>
                          </button>
                        ))}
                      </div>
                    </section>
                  )}
                </div>
              </div>
            )}
          </div>

          {/* Right Outline / Stats Panel */}
          {outlineOpen && activePage && (
            <aside className="hidden md:flex w-[240px] shrink-0 border-l border-[#DCE3DF] bg-[#FBFDFC] flex-col p-3.5 space-y-5 overflow-y-auto no-print">
              <div className="flex items-center justify-between">
                <span className="text-[12.5px] font-bold text-[#111111]">目次・情報</span>
                <button
                  type="button"
                  onClick={() => setOutlineOpen(false)}
                  className="text-[#777777] hover:text-[#111111] cursor-pointer"
                  aria-label="閉じる"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>

              <div className="space-y-1.5">
                <div className="text-[11px] font-bold text-[#777777]">アウトライン</div>
                {headings.length === 0 ? (
                  <p className="text-[11.5px] text-[#888888]">見出しがありません</p>
                ) : (
                  <ul className="space-y-1 text-[12px]">
                    {headings.map((h) => (
                      <li
                        key={h.id}
                        style={{ paddingLeft: h.type === 'h1' ? '0px' : h.type === 'h2' ? '10px' : '20px' }}
                      >
                        <a
                          href={`#page-h-${h.id}`}
                          className="text-[#333333] hover:text-[var(--brand)] hover:underline block truncate"
                        >
                          {h.text}
                        </a>
                      </li>
                    ))}
                  </ul>
                )}
              </div>

              <div className="space-y-1.5 pt-3 border-t border-[#E5E9E7] text-[12px] text-[#444444] tabular-nums">
                <div className="text-[11px] font-bold text-[#777777] pb-0.5">ページ統計</div>
                <div className="flex justify-between">
                  <span>文字数</span>
                  <span className="font-semibold">{pageStats.chars.toLocaleString()}</span>
                </div>
                <div className="flex justify-between">
                  <span>ブロック数</span>
                  <span className="font-semibold">{pageStats.blocks}</span>
                </div>
                <div className="flex justify-between">
                  <span>読了目安</span>
                  <span className="font-semibold">約{pageStats.readMin}分</span>
                </div>
                <div className="pt-2 text-[11px] text-[#777777]">
                  更新: {new Date(activePage.updatedAt).toLocaleString('ja-JP')}
                </div>
              </div>
            </aside>
          )}
        </div>
      </div>

      {/* Header Image / Cover Modal */}
      {coverModalOpen && activePage && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/45 no-print"
          onMouseDown={(e) => {
            if (e.target === e.currentTarget) setCoverModalOpen(false);
          }}
        >
          <div className="w-full max-w-lg bg-white rounded-[3px] border border-[#9FB0A8] shadow-xl overflow-hidden">
            <div className="px-4 py-3 border-b border-[#DCE3DF] bg-[#F4F8F6] flex items-center justify-between">
              <h2 className="text-[14px] font-bold text-[#111111]">ヘッダー画像・カバー設定</h2>
              <button
                type="button"
                onClick={() => setCoverModalOpen(false)}
                className="w-7 h-7 rounded-full hover:bg-[#E2E8E5] inline-flex items-center justify-center cursor-pointer"
                aria-label="閉じる"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <div className="p-4 space-y-4">
              {/* Upload image button */}
              <div className="space-y-2">
                <div className="text-[12px] font-bold text-[#333333]">画像をアップロード</div>
                <button
                  type="button"
                  onClick={() => coverFileInputRef.current?.click()}
                  className="w-full h-11 rounded-[3px] border-2 border-dashed border-[#C4D0CA] hover:border-[var(--brand)] bg-[#FBFDFC] hover:bg-[var(--brand-tint)]/40 text-[13px] font-bold text-[#222222] inline-flex items-center justify-center gap-2 cursor-pointer"
                >
                  <Upload className="w-4 h-4 text-[var(--brand)]" />
                  パソコン・スマホからヘッダー画像を選択
                </button>
              </div>

              {/* Paste URL */}
              <div className="space-y-1.5">
                <div className="text-[12px] font-bold text-[#333333]">画像URLから設定</div>
                <div className="flex gap-2">
                  <input
                    type="url"
                    value={coverUrlDraft}
                    onChange={(e) => setCoverUrlDraft(e.target.value)}
                    placeholder="https://example.com/header.jpg"
                    className="flex-1 h-9 px-2.5 rounded-[3px] border border-[#C4D0CA] text-[12.5px]"
                  />
                  <button
                    type="button"
                    disabled={!coverUrlDraft.trim() || !isSafePageImageUrl(coverUrlDraft.trim())}
                    onClick={() => {
                      updateDraft((p) => ({
                        ...p,
                        coverImage: coverUrlDraft.trim(),
                        coverColor: '',
                        coverPosition: 50,
                      }));
                      setCoverModalOpen(false);
                      window.setTimeout(() => void flushSave(), 60);
                    }}
                    className="h-9 px-3.5 rounded-[3px] bg-[var(--brand)] text-white text-[12px] font-bold disabled:opacity-40 cursor-pointer"
                  >
                    適用
                  </button>
                </div>
              </div>

              {/* Gradient Presets */}
              <div className="space-y-1.5">
                <div className="text-[12px] font-bold text-[#333333]">グラデーション・カラー</div>
                <div className="grid grid-cols-4 gap-2">
                  {COVER_PRESETS.map((preset) => (
                    <button
                      key={preset.label}
                      type="button"
                      onClick={() => {
                        updateDraft((p) => ({ ...p, coverColor: preset.value, coverImage: '' }));
                        setCoverModalOpen(false);
                        window.setTimeout(() => void flushSave(), 60);
                      }}
                      className="h-12 rounded-[3px] border border-[#DCE3DF] hover:border-[var(--brand)] cursor-pointer relative overflow-hidden"
                      style={{ background: preset.value }}
                      title={preset.label}
                    />
                  ))}
                </div>
              </div>

              {(hasCoverImg || hasCoverColor) && (
                <div className="pt-2 border-t border-[#E5E9E7] flex justify-end">
                  <button
                    type="button"
                    onClick={() => {
                      updateDraft((p) => ({ ...p, coverImage: '', coverColor: '' }));
                      setCoverModalOpen(false);
                      window.setTimeout(() => void flushSave(), 60);
                    }}
                    className="h-8 px-3 rounded-[3px] border border-[#E5B8B8] text-[12px] font-bold text-[#C83232] hover:bg-[#FDF2F2] cursor-pointer"
                  >
                    ヘッダーを外す
                  </button>
                </div>
              )}
            </div>
          </div>
        </div>
      )}

      {/* Template Gallery Modal */}
      {templateModalOpen && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/45 no-print"
          onMouseDown={(e) => {
            if (e.target === e.currentTarget) setTemplateModalOpen(false);
          }}
        >
          <div className="w-full max-w-2xl max-h-[85dvh] flex flex-col bg-white rounded-[3px] border border-[#9FB0A8] shadow-xl overflow-hidden">
            <div className="px-4 py-3 border-b border-[#DCE3DF] bg-[#F4F8F6] flex items-center justify-between">
              <h2 className="text-[14.5px] font-bold text-[#111111] flex items-center gap-2">
                <LayoutTemplate className="w-4 h-4 text-[var(--brand)]" />
                テンプレートからページを作成
              </h2>
              <button
                type="button"
                onClick={() => setTemplateModalOpen(false)}
                className="w-7 h-7 rounded-full hover:bg-[#E2E8E5] inline-flex items-center justify-center cursor-pointer"
                aria-label="閉じる"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <div className="p-4 overflow-y-auto grid grid-cols-1 sm:grid-cols-2 gap-3">
              {PAGE_TEMPLATES.map((tpl) => (
                <button
                  key={tpl.id}
                  type="button"
                  onClick={() => void handleCreatePage(templateParentId, tpl)}
                  className="text-left rounded-[3px] border border-[#DCE3DF] hover:border-[var(--brand)] bg-white hover:bg-[#F7FAF8] overflow-hidden cursor-pointer flex flex-col"
                >
                  <div
                    className="h-12 w-full border-b border-[#E5E9E7]"
                    style={{ background: tpl.coverColor || '#F4F6F5' }}
                  />
                  <div className="p-3 space-y-0.5">
                    <div className="text-[13.5px] font-bold text-[#111111]">
                      {tpl.icon ? `${tpl.icon} ` : ''}
                      {tpl.name}
                    </div>
                    <div className="text-[11.5px] text-[#666666]">{tpl.description}</div>
                  </div>
                </button>
              ))}
            </div>
          </div>
        </div>
      )}

      {/* Delete Confirm Modal */}
      {deleteConfirmOpen && activePage && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/45 no-print"
          onMouseDown={(e) => {
            if (e.target === e.currentTarget) setDeleteConfirmOpen(false);
          }}
        >
          <div className="w-full max-w-sm bg-white rounded-[3px] border border-[#9FB0A8] p-5 space-y-4 shadow-xl">
            <h2 className="text-[14.5px] font-bold text-[#111111]">ページを削除しますか？</h2>
            <p className="text-[12.5px] text-[#555555]">
              「{activePage.title || '無題のページ'}」を削除します。この操作は取り消せません。
            </p>
            <div className="flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setDeleteConfirmOpen(false)}
                className="h-9 px-3 rounded-[3px] border border-[#C4D0CA] text-[12.5px] cursor-pointer"
              >
                キャンセル
              </button>
              <button
                type="button"
                onClick={() => void handleDeletePage()}
                className="h-9 px-3.5 rounded-[3px] bg-[#C83232] text-white text-[12.5px] font-bold cursor-pointer"
              >
                削除する
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Share Modal */}
      {shareOpen && activePage && (
        <WorkspaceShareModal
          token={token}
          resourceType="page"
          resourceId={activePage.id}
          title={activePage.title || '無題のページ'}
          shareEnabled={activePage.shareEnabled}
          shareToken={activePage.shareToken}
          busy={shareBusy}
          onClose={() => setShareOpen(false)}
          onToggleEnabled={(enabled) => handleShareUpdate({ shareEnabled: enabled }).catch(() => undefined)}
          onRegenerate={() => handleShareUpdate({ regenerateShareToken: true }).catch(() => undefined)}
          onUpdateCustomSlug={(slug) => handleShareUpdate({ customShareToken: slug })}
          onCollaboratorsChanged={(count) => {
            setPages((prev) =>
              prev.map((p) => (p.id === activePage.id ? { ...p, sharedWithCount: count } : p))
            );
          }}
        />
      )}

      {/* Hidden input for uploading embedded files */}
      <input
        ref={attachFileInputRef}
        type="file"
        onChange={(e) => void handleAttachUploadedFile(e)}
        className="hidden"
      />

      {/* Link Insertion Modal */}
      {linkModalOpen && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/45 no-print"
          role="dialog"
          aria-modal="true"
          onMouseDown={(e) => {
            if (e.target === e.currentTarget) setLinkModalOpen(false);
          }}
        >
          <div className="w-full max-w-md bg-white rounded-[3px] border border-[#9FB0A8] p-5 space-y-4 shadow-xl">
            <div className="flex items-center justify-between">
              <h2 className="text-[14.5px] font-bold text-[#111111]">リンクを設定・挿入</h2>
              <button
                type="button"
                onClick={() => setLinkModalOpen(false)}
                className="p-1 text-[#666666] hover:text-[#111111] cursor-pointer"
                aria-label="閉じる"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <div className="space-y-3">
              <div className="space-y-1">
                <label className="text-[11.5px] font-bold text-[#444444]">リンク先URL</label>
                <input
                  type="text"
                  value={linkUrlDraft}
                  onChange={(e) => setLinkUrlDraft(e.target.value)}
                  placeholder="https://example.com"
                  className="glass-input w-full h-9 px-3 text-[13px]"
                />
              </div>
              <div className="space-y-1">
                <label className="text-[11.5px] font-bold text-[#444444]">表示テキスト（任意）</label>
                <input
                  type="text"
                  value={linkLabelDraft}
                  onChange={(e) => setLinkLabelDraft(e.target.value)}
                  placeholder="例：詳細はこちら"
                  className="glass-input w-full h-9 px-3 text-[13px]"
                />
              </div>
              <div className="space-y-1">
                <div className="text-[11.5px] font-bold text-[#444444]">挿入形式</div>
                <div className="grid grid-cols-3 gap-1.5">
                  {(
                    [
                      ['inline', '本文リンク'],
                      ['bookmark', 'リンクカード'],
                      ['button', 'ボタン'],
                    ] as const
                  ).map(([val, label]) => (
                    <button
                      key={val}
                      type="button"
                      onClick={() => setLinkInsertMode(val)}
                      className={`h-8 rounded-[3px] border text-[12px] font-bold cursor-pointer ${
                        linkInsertMode === val
                          ? 'bg-[var(--brand)] text-white border-[var(--brand)]'
                          : 'bg-white text-[#333333] border-[#C4D0CA]'
                      }`}
                    >
                      {label}
                    </button>
                  ))}
                </div>
              </div>
            </div>
            <div className="flex justify-end gap-2 pt-2 border-t border-[#E5E9E7]">
              <button
                type="button"
                onClick={() => setLinkModalOpen(false)}
                className="h-9 px-3 rounded-[3px] border border-[#C4D0CA] text-[12.5px] cursor-pointer"
              >
                キャンセル
              </button>
              <button
                type="button"
                onClick={handleConfirmLinkInsert}
                className="h-9 px-4 rounded-[3px] bg-[var(--brand)] hover:bg-[var(--brand-dark)] text-white text-[12.5px] font-bold cursor-pointer"
              >
                挿入する
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Portal File Picker Modal */}
      {filePickerBlockId && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/45 no-print"
          role="dialog"
          aria-modal="true"
          onMouseDown={(e) => {
            if (e.target === e.currentTarget) setFilePickerBlockId(null);
          }}
        >
          <div className="w-full max-w-lg max-h-[80vh] bg-white rounded-[3px] border border-[#9FB0A8] flex flex-col overflow-hidden shadow-xl">
            <div className="px-4 py-3 border-b border-[#E5E9E7] flex items-center justify-between">
              <h2 className="text-[14.5px] font-bold text-[#111111]">
                ファイル管理から選択して埋め込む
              </h2>
              <button
                type="button"
                onClick={() => setFilePickerBlockId(null)}
                className="p-1 text-[#666666] hover:text-[#111111] cursor-pointer"
                aria-label="閉じる"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <div className="flex-1 overflow-y-auto divide-y divide-[#ECEFED] min-h-[200px]">
              {portalFilesLoading ? (
                <TopLoadingTrigger />
              ) : portalFiles.length === 0 ? (
                <div className="p-6 text-center text-[12.5px] text-[#666666]">
                  ファイルがまだありません。「PCからアップロード」から追加できます。
                </div>
              ) : (
                portalFiles.map((f) => (
                  <button
                    key={f.id}
                    type="button"
                    onClick={() => {
                      const targetUrl =
                        f.shareEnabled && f.shareToken
                          ? `/api/public/shared/${encodeURIComponent(f.shareToken)}/file`
                          : `/api/admin/workspace/files/${encodeURIComponent(f.id)}/content?inline=1`;
                      updateBlock(filePickerBlockId, {
                        text: f.filename,
                        url: targetUrl,
                        fileMime: f.contentType,
                        fileSize: f.sizeBytes,
                        height: 460,
                      });
                      setFilePickerBlockId(null);
                      flashToast('ファイルを埋め込みました（保存すると反映されます）');
                    }}
                    className="w-full px-4 py-2.5 text-left hover:bg-[#F2F6F4] flex items-center justify-between gap-3 cursor-pointer"
                  >
                    <div className="min-w-0">
                      <div className="text-[13px] font-bold text-[#111111] truncate">
                        {f.filename}
                      </div>
                      <div className="text-[11px] text-[#666666] tabular-nums">
                        {formatFileSize(f.sizeBytes)}
                        {f.shareEnabled ? ' · 外部共有中' : ' · ポータル内限定'}
                      </div>
                    </div>
                    <span className="text-[11.5px] font-bold text-[var(--brand)] shrink-0">
                      選択
                    </span>
                  </button>
                ))
              )}
            </div>
          </div>
        </div>
      )}

      {/* Unsaved Changes Confirm Modal */}
      {pendingNavAction && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/45 no-print"
          role="dialog"
          aria-modal="true"
          onMouseDown={(e) => {
            if (e.target === e.currentTarget) setPendingNavAction(null);
          }}
        >
          <div className="w-full max-w-sm bg-white rounded-[3px] border border-[#9FB0A8] p-5 space-y-4 shadow-xl">
            <h2 className="text-[14.5px] font-bold text-[#111111]">未保存の変更があります</h2>
            <p className="text-[12.5px] text-[#555555] leading-relaxed">
              変更内容はまだ保存・反映されていません。どうしますか？
            </p>
            <div className="flex flex-wrap justify-end gap-2">
              <button
                type="button"
                onClick={() => setPendingNavAction(null)}
                className="h-9 px-3 rounded-[3px] border border-[#C4D0CA] text-[12px] cursor-pointer"
              >
                キャンセル
              </button>
              <button
                type="button"
                onClick={() => {
                  const act = pendingNavAction;
                  setPendingNavAction(null);
                  dirtyRef.current = false;
                  setIsDirty(false);
                  setSaveState('idle');
                  void act();
                }}
                className="h-9 px-3 rounded-[3px] border border-[#D8A3A3] text-[#C83232] hover:bg-[#FDF2F2] text-[12px] font-bold cursor-pointer"
              >
                破棄して移動
              </button>
              <button
                type="button"
                onClick={async () => {
                  const act = pendingNavAction;
                  const ok = await flushSave();
                  if (ok) {
                    setPendingNavAction(null);
                    await act();
                  }
                }}
                className="h-9 px-3.5 rounded-[3px] bg-[var(--brand)] hover:bg-[var(--brand-dark)] text-white text-[12px] font-bold cursor-pointer"
              >
                保存して移動
              </button>
            </div>
          </div>
        </div>
      )}

      {toast && (
        <div className="fixed bottom-4 left-1/2 -translate-x-1/2 z-50 px-4 py-2 rounded-[3px] bg-[#1A2B24] text-white text-[12.5px] font-semibold shadow-lg no-print">
          {toast}
        </div>
      )}
    </div>
  );
}
