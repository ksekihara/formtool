import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  CheckSquare,
  ChevronDown,
  ChevronRight,
  Code,
  Copy,
  ExternalLink,
  FileText,
  GripVertical,
  Heading1,
  Heading2,
  Heading3,
  Image as ImageIcon,
  Link2,
  List,
  ListOrdered,
  Lock,
  Menu,
  MessageSquareText,
  Minus,
  Plus,
  Printer,
  Quote,
  Search,
  Share2,
  Star,
  Trash2,
  Type,
  Users,
  X,
} from 'lucide-react';
import { isSafePageImageUrl, PageBlocksRenderer } from './PageBlocksRenderer';
import { WorkspaceShareModal } from './WorkspaceShareModal';
import { buildShareUrl, workspaceApi } from '../lib/workspaceApi';
import type { PageBlock, PageBlockType, WorkspacePageRecord } from '../types/workspace';

interface WorkspacePagesPageProps {
  token: string | null;
}

const COVER_SWATCHES = [
  { label: 'なし', value: '' },
  { label: 'ライトグレー', value: '#F1F3F2' },
  { label: 'ソフトグリーン', value: '#E4EDE8' },
  { label: 'ソフトブルー', value: '#E7EEF6' },
  { label: 'ウォームベージュ', value: '#F4EFE8' },
  { label: 'ソフトスレート', value: '#E8ECF0' },
];

const BLOCK_TYPE_OPTIONS: Array<{
  type: PageBlockType;
  label: string;
  hint: string;
  icon: typeof Type;
}> = [
  { type: 'paragraph', label: 'テキスト', hint: '通常の本文', icon: Type },
  { type: 'h1', label: '見出し 1', hint: '# ', icon: Heading1 },
  { type: 'h2', label: '見出し 2', hint: '## ', icon: Heading2 },
  { type: 'h3', label: '見出し 3', hint: '### ', icon: Heading3 },
  { type: 'bullet', label: '箇条書き', hint: '- ', icon: List },
  { type: 'numbered', label: '番号付きリスト', hint: '1. ', icon: ListOrdered },
  { type: 'todo', label: 'チェックリスト', hint: '[] ', icon: CheckSquare },
  { type: 'quote', label: '引用', hint: '> ', icon: Quote },
  { type: 'callout', label: 'コールアウト', hint: '強調メモ枠', icon: MessageSquareText },
  { type: 'code', label: 'コード', hint: '```', icon: Code },
  { type: 'divider', label: '区切り線', hint: '---', icon: Minus },
  { type: 'image', label: '画像', hint: 'URL / ファイル', icon: ImageIcon },
];

function makeBlock(type: PageBlockType = 'paragraph', text = ''): PageBlock {
  const block: PageBlock = {
    id: `blk_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`,
    type,
    text,
  };
  if (type === 'todo') block.checked = false;
  if (type === 'image') block.url = '';
  return block;
}

function autoResizeTextarea(el: HTMLTextAreaElement | null) {
  if (!el) return;
  el.style.height = 'auto';
  el.style.height = `${el.scrollHeight}px`;
}

export function WorkspacePagesPage({ token }: WorkspacePagesPageProps) {
  const [pages, setPages] = useState<WorkspacePageRecord[]>([]);
  const [loading, setLoading] = useState(true);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [activePage, setActivePage] = useState<WorkspacePageRecord | null>(null);
  const [pageLoading, setPageLoading] = useState(false);

  const [sidebarOpen, setSidebarOpen] = useState(() =>
    typeof window !== 'undefined' ? window.innerWidth >= 1024 : true
  );
  const [expandedIds, setExpandedIds] = useState<Set<string>>(new Set());
  const [search, setSearch] = useState('');
  const [viewMode, setViewMode] = useState<'edit' | 'preview'>('edit');

  const [saveState, setSaveState] = useState<'idle' | 'saving' | 'saved' | 'error'>('idle');
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [shareOpen, setShareOpen] = useState(false);
  const [shareBusy, setShareBusy] = useState(false);
  const [deleteConfirmOpen, setDeleteConfirmOpen] = useState(false);
  const [coverPickerOpen, setCoverPickerOpen] = useState(false);

  const [slashMenu, setSlashMenu] = useState<{
    blockId: string;
    query: string;
    activeIdx: number;
  } | null>(null);
  const [typeMenuBlockId, setTypeMenuBlockId] = useState<string | null>(null);
  const [dragBlockId, setDragBlockId] = useState<string | null>(null);
  const [dropBlockId, setDropBlockId] = useState<string | null>(null);
  const [imageUploadBlockId, setImageUploadBlockId] = useState<string | null>(null);

  const blockRefs = useRef<Map<string, HTMLTextAreaElement>>(new Map());
  const pendingFocusIdRef = useRef<string | null>(null);
  const saveTimerRef = useRef<number | null>(null);
  const latestDraftRef = useRef<WorkspacePageRecord | null>(null);
  const dirtyRef = useRef(false);
  const imgInputRef = useRef<HTMLInputElement | null>(null);

  const isReadOnly = activePage?.myAccess === 'viewer';

  const loadList = useCallback(async () => {
    setLoading(true);
    try {
      const res = await workspaceApi.listPages(token);
      setPages(res.pages || []);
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
      if (!target || target.myAccess === 'viewer') return;
      if (saveTimerRef.current) {
        window.clearTimeout(saveTimerRef.current);
        saveTimerRef.current = null;
      }
      setSaveState('saving');
      try {
        const res = await workspaceApi.updatePage(token, target.id, {
          title: target.title,
          coverColor: target.coverColor,
          parentId: target.parentId,
          blocks: target.blocks,
          isStarred: target.isStarred,
        });
        dirtyRef.current = false;
        setPages((prev) =>
          prev.map((p) =>
            p.id === res.page.id
              ? {
                  ...p,
                  title: res.page.title,
                  coverColor: res.page.coverColor,
                  parentId: res.page.parentId,
                  isStarred: res.page.isStarred,
                  updatedAt: res.page.updatedAt,
                }
              : p
          )
        );
        setSaveState('saved');
      } catch (err) {
        setSaveState('error');
        setErrorMsg(err instanceof Error ? err.message : '保存に失敗しました。');
      }
    },
    [token]
  );

  const scheduleSave = useCallback(
    (nextDraft: WorkspacePageRecord) => {
      latestDraftRef.current = nextDraft;
      dirtyRef.current = true;
      setSaveState('idle');
      if (saveTimerRef.current) window.clearTimeout(saveTimerRef.current);
      saveTimerRef.current = window.setTimeout(() => {
        void flushSave(nextDraft);
      }, 650);
    },
    [flushSave]
  );

  useEffect(() => {
    return () => {
      if (saveTimerRef.current) window.clearTimeout(saveTimerRef.current);
    };
  }, []);

  // Ctrl/Cmd+S manual save
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 's') {
        e.preventDefault();
        if (dirtyRef.current) void flushSave();
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [flushSave]);

  const openPage = useCallback(
    async (id: string) => {
      if (dirtyRef.current) {
        await flushSave();
      }
      setSelectedId(id);
      setPageLoading(true);
      setErrorMsg(null);
      setSlashMenu(null);
      setTypeMenuBlockId(null);
      setCoverPickerOpen(false);
      if (typeof window !== 'undefined' && window.innerWidth < 1024) {
        setSidebarOpen(false);
      }
      try {
        const res = await workspaceApi.getPage(token, id);
        const normalized: WorkspacePageRecord = {
          ...res.page,
          blocks:
            res.page.blocks && res.page.blocks.length > 0
              ? res.page.blocks
              : [makeBlock('paragraph', '')],
        };
        setActivePage(normalized);
        latestDraftRef.current = normalized;
        dirtyRef.current = false;
        setSaveState('idle');
        setViewMode(normalized.myAccess === 'viewer' ? 'preview' : 'edit');
      } catch (err) {
        setErrorMsg(err instanceof Error ? err.message : 'ページの読み込みに失敗しました。');
      } finally {
        setPageLoading(false);
      }
    },
    [token, flushSave]
  );

  // Auto-open first page once loaded
  useEffect(() => {
    if (!loading && !selectedId && pages.length > 0) {
      void openPage(pages[0].id);
    }
  }, [loading, selectedId, pages, openPage]);

  // Focus newly created/switched block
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

  const handleCreatePage = async (parentId: string | null = null) => {
    if (dirtyRef.current) await flushSave();
    setErrorMsg(null);
    try {
      const res = await workspaceApi.createPage(token, {
        parentId,
        title: '無題のページ',
        blocks: [makeBlock('paragraph', '')],
      });
      setPages((prev) => [res.page, ...prev]);
      if (parentId) {
        setExpandedIds((prev) => new Set(prev).add(parentId));
      }
      setSelectedId(res.page.id);
      setActivePage(res.page);
      latestDraftRef.current = res.page;
      dirtyRef.current = false;
      setViewMode('edit');
      if (typeof window !== 'undefined' && window.innerWidth < 1024) {
        setSidebarOpen(false);
      }
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'ページの作成に失敗しました。');
    }
  };

  const handleDuplicatePage = async () => {
    if (!activePage) return;
    if (dirtyRef.current) await flushSave();
    try {
      const res = await workspaceApi.createPage(token, {
        parentId: activePage.parentId,
        title: `${activePage.title} のコピー`,
        coverColor: activePage.coverColor,
        blocks: activePage.blocks.map((b) => ({
          ...b,
          id: `blk_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`,
        })),
      });
      setPages((prev) => [res.page, ...prev]);
      setSelectedId(res.page.id);
      setActivePage(res.page);
      latestDraftRef.current = res.page;
      dirtyRef.current = false;
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : '複製に失敗しました。');
    }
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
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : '削除に失敗しました。');
    }
  };

  const updateDraft = (updater: (prev: WorkspacePageRecord) => WorkspacePageRecord) => {
    if (isReadOnly) return;
    setActivePage((prev) => {
      if (!prev) return prev;
      const next = updater(prev);
      scheduleSave(next);
      return next;
    });
  };

  const updateBlock = (blockId: string, patch: Partial<PageBlock>) => {
    updateDraft((prev) => ({
      ...prev,
      blocks: prev.blocks.map((b) => (b.id === blockId ? { ...b, ...patch } : b)),
    }));
  };

  const insertBlockAfter = (afterId: string | null, type: PageBlockType = 'paragraph') => {
    const newBlk = makeBlock(type, '');
    pendingFocusIdRef.current = newBlk.id;
    updateDraft((prev) => {
      if (!afterId) return { ...prev, blocks: [...prev.blocks, newBlk] };
      const idx = prev.blocks.findIndex((b) => b.id === afterId);
      if (idx < 0) return { ...prev, blocks: [...prev.blocks, newBlk] };
      const copy = [...prev.blocks];
      copy.splice(idx + 1, 0, newBlk);
      return { ...prev, blocks: copy };
    });
  };

  const removeBlock = (blockId: string) => {
    updateDraft((prev) => {
      const idx = prev.blocks.findIndex((b) => b.id === blockId);
      if (prev.blocks.length <= 1) {
        return { ...prev, blocks: [makeBlock('paragraph', '')] };
      }
      const nextBlocks = prev.blocks.filter((b) => b.id !== blockId);
      const focusIdx = Math.max(0, idx - 1);
      pendingFocusIdRef.current = nextBlocks[focusIdx]?.id || null;
      return { ...prev, blocks: nextBlocks };
    });
  };

  const moveBlockTo = (sourceId: string, targetId: string) => {
    if (sourceId === targetId) return;
    updateDraft((prev) => {
      const srcIdx = prev.blocks.findIndex((b) => b.id === sourceId);
      const dstIdx = prev.blocks.findIndex((b) => b.id === targetId);
      if (srcIdx < 0 || dstIdx < 0) return prev;
      const copy = [...prev.blocks];
      const [moved] = copy.splice(srcIdx, 1);
      copy.splice(dstIdx, 0, moved);
      return { ...prev, blocks: copy };
    });
  };

  const applyBlockType = (blockId: string, newType: PageBlockType, clearSlash = false) => {
    updateDraft((prev) => ({
      ...prev,
      blocks: prev.blocks.map((b) => {
        if (b.id !== blockId) return b;
        const next: PageBlock = {
          id: b.id,
          type: newType,
          text: clearSlash ? '' : b.text,
        };
        if (newType === 'todo') next.checked = Boolean(b.checked);
        if (newType === 'image') next.url = b.url || '';
        return next;
      }),
    }));
    setSlashMenu(null);
    setTypeMenuBlockId(null);
    if (newType !== 'image' && newType !== 'divider') {
      pendingFocusIdRef.current = blockId;
    }
  };

  const handleBlockTextChange = (block: PageBlock, rawVal: string) => {
    // Markdown shortcuts like Notion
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

    // Slash command menu
    if (rawVal.startsWith('/') && block.type !== 'code') {
      setSlashMenu({ blockId: block.id, query: rawVal.slice(1).toLowerCase(), activeIdx: 0 });
    } else if (slashMenu?.blockId === block.id) {
      setSlashMenu(null);
    }

    updateBlock(block.id, { text: rawVal });
  };

  const handleImageFileSelected = (file: File) => {
    if (!imageUploadBlockId) return;
    const reader = new FileReader();
    reader.onload = () => {
      const url = typeof reader.result === 'string' ? reader.result : '';
      if (isSafePageImageUrl(url)) {
        updateBlock(imageUploadBlockId, { url });
      }
      setImageUploadBlockId(null);
    };
    reader.readAsDataURL(file);
  };

  const filteredSlashOptions = useMemo(() => {
    if (!slashMenu) return [];
    const q = slashMenu.query.trim();
    if (!q) return BLOCK_TYPE_OPTIONS;
    return BLOCK_TYPE_OPTIONS.filter(
      (opt) =>
        opt.label.toLowerCase().includes(q) ||
        opt.type.toLowerCase().includes(q) ||
        opt.hint.toLowerCase().includes(q)
    );
  }, [slashMenu]);

  const handleShareUpdate = async (patch: {
    shareEnabled?: boolean;
    regenerateShareToken?: boolean;
  }) => {
    if (!activePage) return;
    setShareBusy(true);
    try {
      if (dirtyRef.current) await flushSave();
      const res = await workspaceApi.updatePage(token, activePage.id, patch);
      setActivePage(res.page);
      latestDraftRef.current = res.page;
      setPages((prev) =>
        prev.map((p) =>
          p.id === res.page.id
            ? { ...p, shareEnabled: res.page.shareEnabled, shareToken: res.page.shareToken }
            : p
        )
      );
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : '共有設定の更新に失敗しました。');
    } finally {
      setShareBusy(false);
    }
  };

  // Breadcrumb path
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

  const q = search.trim().toLowerCase();
  const visiblePages = useMemo(
    () => (q ? pages.filter((p) => p.title.toLowerCase().includes(q)) : pages),
    [pages, q]
  );
  const starredPages = useMemo(() => visiblePages.filter((p) => p.isStarred), [visiblePages]);
  const sharedWithMePages = useMemo(
    () => visiblePages.filter((p) => p.isSharedWithMe),
    [visiblePages]
  );
  const ownPages = useMemo(
    () => visiblePages.filter((p) => !p.isSharedWithMe),
    [visiblePages]
  );

  const renderTree = (parentId: string | null, depth: number) => {
    const items = ownPages.filter((p) =>
      q ? parentId === null : (p.parentId || null) === parentId
    );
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
            <FileText className="w-3.5 h-3.5 shrink-0 opacity-75" />
            <span className="text-[12.5px] truncate flex-1">{p.title || '無題のページ'}</span>
            {p.shareEnabled && <Link2 className="w-3 h-3 text-[var(--brand)] shrink-0 opacity-80" />}
            {!isReadOnly && (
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
          if (f) handleImageFileSelected(f);
          e.currentTarget.value = '';
        }}
      />

      {/* Mobile backdrop for sidebar */}
      {sidebarOpen && (
        <div
          className="fixed inset-0 z-30 bg-black/35 lg:hidden no-print"
          onClick={() => setSidebarOpen(false)}
          aria-hidden="true"
        />
      )}

      {/* Left Page Tree Sidebar */}
      {sidebarOpen && (
        <aside className="fixed lg:static inset-y-0 left-0 z-40 w-[256px] shrink-0 bg-[#FBFDFC] border-r border-[#DCE3DF] flex flex-col no-print">
          <div className="p-3 border-b border-[#E5E9E7] space-y-2">
            <div className="flex items-center justify-between gap-2">
              <span className="text-[13.5px] font-bold text-[#111111] flex items-center gap-1.5">
                <FileText className="w-4 h-4 text-[var(--brand)]" />
                ページ
              </span>
              <button
                type="button"
                onClick={() => void handleCreatePage(null)}
                title="新規ページ"
                aria-label="新規ページ"
                className="h-7 px-2 rounded-[3px] bg-[var(--brand)] hover:bg-[var(--brand-dark)] text-white text-[11.5px] font-bold inline-flex items-center gap-1 cursor-pointer"
              >
                <Plus className="w-3.5 h-3.5" />
                新規
              </button>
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
              <div className="px-2 py-4 text-[12px] text-[#777777]">読み込み中...</div>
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
                  <div className="px-2 py-1 text-[10.5px] font-bold text-[#777777]">
                    マイページ
                  </div>
                  {ownPages.length === 0 ? (
                    <div className="px-2 py-2 text-[11.5px] text-[#888888]">
                      ページがありません
                    </div>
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
                        <FileText className="w-3.5 h-3.5 opacity-70 shrink-0" />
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

      {/* Main Editor Area */}
      <div className="flex-1 flex flex-col min-w-0 min-h-0 bg-white">
        {/* Minimal Notion-style Top Toolbar */}
        <div className="shrink-0 h-11 px-3 border-b border-[#E5E9E7] flex items-center justify-between gap-2 bg-white no-print">
          <div className="flex items-center gap-1.5 min-w-0">
            <button
              type="button"
              onClick={() => setSidebarOpen((v) => !v)}
              aria-label="ページ一覧を切替"
              className="w-8 h-8 rounded-[3px] hover:bg-[#F2F5F3] inline-flex items-center justify-center text-[#333333] shrink-0 cursor-pointer"
            >
              <Menu className="w-4 h-4" />
            </button>
            {activePage && (
              <div className="flex items-center gap-1 min-w-0 text-[12.5px] text-[#555555]">
                {breadcrumbs.map((b) => (
                  <span key={b.id} className="hidden sm:inline-flex items-center gap-1 shrink-0">
                    <button
                      type="button"
                      onClick={() => void openPage(b.id)}
                      className="hover:underline max-w-[120px] truncate cursor-pointer"
                    >
                      {b.title || '無題'}
                    </button>
                    <span className="text-[#AAAAAA]">/</span>
                  </span>
                ))}
                <span className="font-semibold text-[#111111] truncate max-w-[180px] sm:max-w-[260px]">
                  {activePage.title || '無題のページ'}
                </span>
                {isReadOnly && (
                  <span className="ml-1 inline-flex items-center gap-0.5 text-[11px] text-[#666666] shrink-0">
                    <Lock className="w-3 h-3" />
                    閲覧のみ
                  </span>
                )}
              </div>
            )}
          </div>

          {activePage && (
            <div className="flex items-center gap-1 shrink-0">
              {!isReadOnly && (
                <span className="hidden md:inline text-[11px] text-[#777777] mr-1.5 tabular-nums">
                  {saveState === 'saving'
                    ? '保存中...'
                    : saveState === 'saved'
                      ? '保存済'
                      : saveState === 'error'
                        ? '保存失敗'
                        : ''}
                </span>
              )}
              {!isReadOnly && (
                <button
                  type="button"
                  onClick={() => setViewMode((m) => (m === 'edit' ? 'preview' : 'edit'))}
                  className="h-7 px-2 rounded-[3px] border border-[#DCE3DF] hover:bg-[#F2F5F3] text-[11.5px] font-semibold text-[#333333] cursor-pointer"
                >
                  {viewMode === 'edit' ? 'プレビュー' : '編集'}
                </button>
              )}
              {activePage.shareEnabled && activePage.shareToken && (
                <a
                  href={buildShareUrl(activePage.shareToken)}
                  target="_blank"
                  rel="noopener noreferrer"
                  title="公開ページを開く"
                  aria-label="公開ページを開く"
                  className="h-7 w-7 rounded-[3px] hover:bg-[#F2F5F3] text-[var(--brand)] inline-flex items-center justify-center"
                >
                  <ExternalLink className="w-3.5 h-3.5" />
                </a>
              )}
              <button
                type="button"
                onClick={() => setShareOpen(true)}
                className="h-7 px-2.5 rounded-[3px] bg-[var(--brand)] hover:bg-[var(--brand-dark)] text-white text-[11.5px] font-bold inline-flex items-center gap-1 cursor-pointer"
              >
                <Share2 className="w-3.5 h-3.5" />
                <span className="hidden sm:inline">共有</span>
              </button>
              {!isReadOnly && (
                <button
                  type="button"
                  title="お気に入り"
                  aria-label="お気に入り"
                  onClick={() => {
                    updateDraft((p) => ({ ...p, isStarred: !p.isStarred }));
                    window.setTimeout(() => void flushSave(), 50);
                  }}
                  className="w-7 h-7 rounded-[3px] hover:bg-[#F2F5F3] inline-flex items-center justify-center cursor-pointer"
                >
                  <Star
                    className={`w-4 h-4 ${
                      activePage.isStarred ? 'text-[#D97706] fill-[#D97706]' : 'text-[#777777]'
                    }`}
                  />
                </button>
              )}
              <button
                type="button"
                title="印刷"
                aria-label="印刷"
                onClick={() => window.print()}
                className="hidden sm:inline-flex w-7 h-7 rounded-[3px] hover:bg-[#F2F5F3] items-center justify-center text-[#555555] cursor-pointer"
              >
                <Printer className="w-3.5 h-3.5" />
              </button>
              {!isReadOnly && (
                <button
                  type="button"
                  title="複製"
                  aria-label="複製"
                  onClick={() => void handleDuplicatePage()}
                  className="hidden sm:inline-flex w-7 h-7 rounded-[3px] hover:bg-[#F2F5F3] items-center justify-center text-[#555555] cursor-pointer"
                >
                  <Copy className="w-3.5 h-3.5" />
                </button>
              )}
              {activePage.myAccess === 'owner' && (
                <button
                  type="button"
                  title="ページを削除"
                  aria-label="ページを削除"
                  onClick={() => setDeleteConfirmOpen(true)}
                  className="w-7 h-7 rounded-[3px] hover:bg-[#FDF2F2] text-[#777777] hover:text-[#C83232] inline-flex items-center justify-center cursor-pointer"
                >
                  <Trash2 className="w-3.5 h-3.5" />
                </button>
              )}
            </div>
          )}
        </div>

        {errorMsg && (
          <div className="shrink-0 px-4 py-2 border-b border-[#E5B8B8] bg-[#FDF2F2] text-[12px] text-[#A82020] flex items-center justify-between gap-2 no-print">
            <span>{errorMsg}</span>
            <button type="button" onClick={() => setErrorMsg(null)} className="cursor-pointer">
              <X className="w-4 h-4" />
            </button>
          </div>
        )}

        {/* Canvas */}
        <div className="flex-1 overflow-y-auto print-reset-height">
          {pageLoading ? (
            <div className="py-16 text-center text-[13px] text-[#777777]">読み込み中...</div>
          ) : !activePage ? (
            <div className="h-full min-h-[340px] flex flex-col items-center justify-center text-center p-8 space-y-3">
              <FileText className="w-10 h-10 text-[#9AA6A0]" />
              <p className="text-[15px] font-bold text-[#222222]">
                シンプルなWebページを作成・共有できます
              </p>
              <button
                type="button"
                onClick={() => void handleCreatePage(null)}
                className="h-9 px-4 rounded-[3px] bg-[var(--brand)] hover:bg-[var(--brand-dark)] text-white text-[13px] font-bold inline-flex items-center gap-1.5 cursor-pointer"
              >
                <Plus className="w-4 h-4" />
                最初のページを作成
              </button>
            </div>
          ) : viewMode === 'preview' || isReadOnly ? (
            <PageBlocksRenderer
              title={activePage.title}
              coverColor={activePage.coverColor}
              blocks={activePage.blocks}
              updatedAt={activePage.updatedAt}
              interactiveTodos={!isReadOnly}
              onToggleTodo={(bid, checked) => updateBlock(bid, { checked })}
            />
          ) : (
            <div className="pb-28">
              {/* Optional Clean Cover Band */}
              {activePage.coverColor && (
                <div
                  className="h-24 sm:h-32 w-full border-b border-[#E5E9E7] relative group no-print"
                  style={{ backgroundColor: activePage.coverColor }}
                >
                  <button
                    type="button"
                    onClick={() => setCoverPickerOpen((v) => !v)}
                    className="absolute bottom-2 right-3 h-7 px-2.5 rounded-[3px] bg-white/90 border border-[#C4D0CA] text-[11px] font-semibold text-[#333333] opacity-90 sm:opacity-0 sm:group-hover:opacity-100 cursor-pointer"
                  >
                    カバー変更
                  </button>
                </div>
              )}

              <div className="max-w-[760px] mx-auto px-5 sm:px-10 pt-6 sm:pt-10 space-y-4">
                {/* Subtle Cover toggle */}
                <div className="flex items-center gap-2 no-print">
                  <div className="relative">
                    <button
                      type="button"
                      onClick={() => setCoverPickerOpen((v) => !v)}
                      className="text-[11.5px] font-semibold text-[#888888] hover:text-[#222222] cursor-pointer"
                    >
                      {activePage.coverColor ? 'カバーカラー' : '+ カバーを追加'}
                    </button>
                    {coverPickerOpen && (
                      <div className="absolute left-0 top-full mt-1 z-30 p-2 bg-white border border-[#C4D0CA] rounded-[3px] shadow-md flex items-center gap-1.5">
                        {COVER_SWATCHES.map((sw) => (
                          <button
                            key={sw.label}
                            type="button"
                            title={sw.label}
                            onClick={() => {
                              updateDraft((p) => ({ ...p, coverColor: sw.value }));
                              setCoverPickerOpen(false);
                            }}
                            className={`w-6 h-6 rounded-full border cursor-pointer ${
                              activePage.coverColor === sw.value
                                ? 'border-[var(--brand)] ring-2 ring-[var(--brand)]/30'
                                : 'border-[#C4D0CA]'
                            }`}
                            style={{ backgroundColor: sw.value || '#FFFFFF' }}
                          />
                        ))}
                      </div>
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
                  className="w-full text-[26px] sm:text-[34px] font-bold leading-tight tracking-tight text-[#111111] placeholder:text-[#CCCCCC] bg-transparent border-0 focus:outline-none p-0"
                />

                {/* Block List */}
                <div className="space-y-1.5 pt-2">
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
                                  : block.type === 'quote'
                                    ? '引用テキスト'
                                    : block.type === 'callout'
                                      ? '強調メモ'
                                      : block.type === 'code'
                                        ? 'コードを入力...'
                                        : 'テキストを入力（「/」でブロック挿入）';

                    const textCls =
                      block.type === 'h1'
                        ? 'text-[22px] sm:text-[24px] font-bold text-[#111111] pt-3'
                        : block.type === 'h2'
                          ? 'text-[18.5px] sm:text-[20px] font-bold text-[#111111] pt-2'
                          : block.type === 'h3'
                            ? 'text-[16px] sm:text-[17px] font-bold text-[#222222] pt-1'
                            : block.type === 'code'
                              ? 'text-[13px] font-mono text-[#111111]'
                              : 'text-[15px] leading-[1.7] text-[#222222]';

                    return (
                      <div
                        key={block.id}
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
                        className={`group relative flex items-start gap-1 rounded-[3px] ${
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
                            title="ドラッグで並替 / クリックでメニュー"
                            aria-label="ブロックメニュー"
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
                                  value={block.url || ''}
                                  onChange={(e) => updateBlock(block.id, { url: e.target.value })}
                                  placeholder="画像URL（https://...）"
                                  className="flex-1 min-w-[160px] h-8 px-2.5 rounded-[3px] border border-[#C4D0CA] bg-white text-[12px]"
                                />
                                <button
                                  type="button"
                                  onClick={() => {
                                    setImageUploadBlockId(block.id);
                                    imgInputRef.current?.click();
                                  }}
                                  className="h-8 px-2.5 rounded-[3px] border border-[#C4D0CA] bg-white hover:bg-[#EFF3F1] text-[11.5px] font-semibold cursor-pointer"
                                >
                                  ファイル選択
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
                          ) : (
                            <div
                              className={`flex items-start gap-2 ${
                                block.type === 'quote'
                                  ? 'border-l-[3px] border-[#111111] pl-3.5 py-0.5'
                                  : block.type === 'callout'
                                    ? 'rounded-[3px] bg-[#F4F6F5] border border-[#DCE3DF] px-3.5 py-2.5'
                                    : block.type === 'code'
                                      ? 'rounded-[3px] bg-[#F4F5F6] border border-[#DCDFE1] px-3.5 py-2.5'
                                      : ''
                              }`}
                            >
                              {block.type === 'bullet' && (
                                <span className="mt-[0.65em] w-1.5 h-1.5 rounded-full bg-[#333333] shrink-0" />
                              )}
                              {block.type === 'numbered' && (
                                <span className="min-w-[1.2em] text-right font-semibold text-[#555555] tabular-nums shrink-0 text-[15px] leading-[1.7]">
                                  {numberedIdx}.
                                </span>
                              )}
                              {block.type === 'todo' && (
                                <input
                                  type="checkbox"
                                  checked={Boolean(block.checked)}
                                  onChange={(e) =>
                                    updateBlock(block.id, { checked: e.target.checked })
                                  }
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
                                onChange={(e) => {
                                  autoResizeTextarea(e.currentTarget);
                                  handleBlockTextChange(block, e.target.value);
                                }}
                                onKeyDown={(e) => {
                                  if (showSlash && filteredSlashOptions.length > 0) {
                                    if (e.key === 'ArrowDown') {
                                      e.preventDefault();
                                      setSlashMenu((s) =>
                                        s
                                          ? { ...s, activeIdx: (s.activeIdx + 1) % filteredSlashOptions.length }
                                          : null
                                      );
                                      return;
                                    }
                                    if (e.key === 'ArrowUp') {
                                      e.preventDefault();
                                      setSlashMenu((s) =>
                                        s
                                          ? {
                                              ...s,
                                              activeIdx:
                                                (s.activeIdx - 1 + filteredSlashOptions.length) %
                                                filteredSlashOptions.length,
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
                                        if (picked.type === 'divider') {
                                          insertBlockAfter(block.id, 'paragraph');
                                        }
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
                                      (block.type === 'bullet' ||
                                        block.type === 'numbered' ||
                                        block.type === 'todo') &&
                                      !block.text.trim()
                                    ) {
                                      applyBlockType(block.id, 'paragraph', false);
                                      return;
                                    }
                                    const contType: PageBlockType =
                                      block.type === 'bullet' ||
                                      block.type === 'numbered' ||
                                      block.type === 'todo'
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
                                  block.type === 'todo' && block.checked
                                    ? 'line-through text-[#888888]'
                                    : ''
                                }`}
                              />
                            </div>
                          )}

                          {/* Slash Command Floating Menu */}
                          {showSlash && (
                            <div className="absolute left-0 top-full mt-1 z-30 w-60 max-h-72 overflow-y-auto bg-white border border-[#C4D0CA] rounded-[3px] shadow-lg p-1 no-print">
                              {filteredSlashOptions.length === 0 ? (
                                <div className="px-3 py-2 text-[12px] text-[#777777]">
                                  一致するブロックがありません
                                </div>
                              ) : (
                                filteredSlashOptions.map((opt, oi) => {
                                  const Icon = opt.icon;
                                  return (
                                    <button
                                      key={opt.type}
                                      type="button"
                                      onMouseDown={(e) => {
                                        e.preventDefault();
                                        applyBlockType(block.id, opt.type, true);
                                        if (opt.type === 'divider') {
                                          insertBlockAfter(block.id, 'paragraph');
                                        }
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
                                  );
                                })
                              )}
                            </div>
                          )}

                          {/* Block Type / Actions Menu */}
                          {showTypeMenu && (
                            <div className="absolute left-0 top-full mt-1 z-30 w-52 bg-white border border-[#C4D0CA] rounded-[3px] shadow-lg p-1 space-y-0.5 no-print">
                              <div className="px-2 py-1 text-[10.5px] font-bold text-[#777777]">
                                種類を変更
                              </div>
                              {BLOCK_TYPE_OPTIONS.slice(0, 8).map((opt) => {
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

                {/* Quick Add Block Row (Mobile-friendly too) */}
                <div className="pt-4 flex flex-wrap items-center gap-1.5 no-print">
                  <button
                    type="button"
                    onClick={() =>
                      insertBlockAfter(
                        activePage.blocks[activePage.blocks.length - 1]?.id || null,
                        'paragraph'
                      )
                    }
                    className="h-8 px-2.5 rounded-[3px] border border-[#DCE3DF] hover:bg-[#F2F5F3] text-[12px] font-semibold text-[#555555] inline-flex items-center gap-1 cursor-pointer"
                  >
                    <Plus className="w-3.5 h-3.5" />
                    テキスト
                  </button>
                  <button
                    type="button"
                    onClick={() =>
                      insertBlockAfter(
                        activePage.blocks[activePage.blocks.length - 1]?.id || null,
                        'h2'
                      )
                    }
                    className="h-8 px-2.5 rounded-[3px] border border-[#DCE3DF] hover:bg-[#F2F5F3] text-[12px] font-semibold text-[#555555] cursor-pointer"
                  >
                    見出し
                  </button>
                  <button
                    type="button"
                    onClick={() =>
                      insertBlockAfter(
                        activePage.blocks[activePage.blocks.length - 1]?.id || null,
                        'bullet'
                      )
                    }
                    className="h-8 px-2.5 rounded-[3px] border border-[#DCE3DF] hover:bg-[#F2F5F3] text-[12px] font-semibold text-[#555555] cursor-pointer"
                  >
                    箇条書き
                  </button>
                  <button
                    type="button"
                    onClick={() =>
                      insertBlockAfter(
                        activePage.blocks[activePage.blocks.length - 1]?.id || null,
                        'todo'
                      )
                    }
                    className="h-8 px-2.5 rounded-[3px] border border-[#DCE3DF] hover:bg-[#F2F5F3] text-[12px] font-semibold text-[#555555] cursor-pointer"
                  >
                    チェックリスト
                  </button>
                  <button
                    type="button"
                    onClick={() =>
                      insertBlockAfter(
                        activePage.blocks[activePage.blocks.length - 1]?.id || null,
                        'callout'
                      )
                    }
                    className="h-8 px-2.5 rounded-[3px] border border-[#DCE3DF] hover:bg-[#F2F5F3] text-[12px] font-semibold text-[#555555] cursor-pointer"
                  >
                    コールアウト
                  </button>
                  <button
                    type="button"
                    onClick={() =>
                      insertBlockAfter(
                        activePage.blocks[activePage.blocks.length - 1]?.id || null,
                        'image'
                      )
                    }
                    className="h-8 px-2.5 rounded-[3px] border border-[#DCE3DF] hover:bg-[#F2F5F3] text-[12px] font-semibold text-[#555555] cursor-pointer"
                  >
                    画像
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      const lastId = activePage.blocks[activePage.blocks.length - 1]?.id || null;
                      insertBlockAfter(lastId, 'divider');
                    }}
                    className="h-8 px-2.5 rounded-[3px] border border-[#DCE3DF] hover:bg-[#F2F5F3] text-[12px] font-semibold text-[#555555] cursor-pointer"
                  >
                    区切り線
                  </button>
                </div>
              </div>
            </div>
          )}
        </div>
      </div>

      {/* Delete Confirm Modal */}
      {deleteConfirmOpen && activePage && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/45 no-print">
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
          onToggleEnabled={(enabled) => handleShareUpdate({ shareEnabled: enabled })}
          onRegenerate={() => handleShareUpdate({ regenerateShareToken: true })}
          onCollaboratorsChanged={(count) => {
            setPages((prev) =>
              prev.map((p) => (p.id === activePage.id ? { ...p, sharedWithCount: count } : p))
            );
          }}
        />
      )}
    </div>
  );
}
