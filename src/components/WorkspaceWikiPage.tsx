import { useCallback, useEffect, useMemo, useState } from 'react';
import {
  BookOpen,
  CheckCircle2,
  ChevronRight,
  Copy,
  Edit3,
  ExternalLink,
  FileText,
  Folder,
  Globe,
  Hash,
  LayoutGrid,
  List,
  Lock,
  Menu,
  Pin,
  Plus,
  Printer,
  Search,
  Share2,
  Tag,
  X,
} from 'lucide-react';
import { PageBlocksRenderer } from './PageBlocksRenderer';
import { TopLoadingTrigger } from './TopLoadingBar';
import { WorkspaceShareModal } from './WorkspaceShareModal';
import { useContextMenu } from './AppContextMenu';
import { openPrintDialog } from './PrintDialog';
import { useUiPreferences } from '../lib/uiPreferences';
import { buildShareUrl, workspaceApi } from '../lib/workspaceApi';
import type { PageBlock, WikiStatus, WorkspacePageRecord } from '../types/workspace';

interface WorkspaceWikiPageProps {
  token: string | null;
  initialArticleId?: string | null;
  onEditInPages: (pageId: string) => void;
}

const DEFAULT_CATEGORIES = [
  'マニュアル',
  '規程・ルール',
  '業務手順',
  '議事録',
  'FAQ',
  'オンボーディング',
  'ナレッジ',
];

interface WikiStarterTemplate {
  id: string;
  name: string;
  icon: string;
  category: string;
  coverColor: string;
  blocks: PageBlock[];
}

const WIKI_TEMPLATES: WikiStarterTemplate[] = [
  {
    id: 'manual',
    name: '業務マニュアル',
    icon: '📘',
    category: 'マニュアル',
    coverColor: 'linear-gradient(120deg, #004B34 0%, #246450 100%)',
    blocks: [
      { id: 'w_1', type: 'callout', text: 'このマニュアルの対象者・目的・更新タイミングを記入してください。' },
      { id: 'w_2', type: 'toc', text: '目次' },
      { id: 'w_3', type: 'h2', text: '1. 目的と概要' },
      { id: 'w_4', type: 'paragraph', text: '' },
      { id: 'w_5', type: 'h2', text: '2. 手順' },
      { id: 'w_6', type: 'numbered', text: 'ステップ1：' },
      { id: 'w_7', type: 'numbered', text: 'ステップ2：' },
      { id: 'w_8', type: 'numbered', text: 'ステップ3：' },
      { id: 'w_9', type: 'h2', text: '3. 注意事項・よくある質問' },
      { id: 'w_10', type: 'bullet', text: '' },
    ],
  },
  {
    id: 'policy',
    name: '社内規程・ルール',
    icon: '📜',
    category: '規程・ルール',
    coverColor: 'linear-gradient(120deg, #1E293B 0%, #475569 100%)',
    blocks: [
      { id: 'p_1', type: 'callout', text: '施行日：　／　管轄部署：　／　最終改定日：' },
      { id: 'p_2', type: 'h2', text: '第1条（目的）' },
      { id: 'p_3', type: 'paragraph', text: '' },
      { id: 'p_4', type: 'h2', text: '第2条（適用範囲）' },
      { id: 'p_5', type: 'paragraph', text: '' },
      { id: 'p_6', type: 'h2', text: '第3条（遵守事項）' },
      { id: 'p_7', type: 'bullet', text: '' },
    ],
  },
  {
    id: 'sop',
    name: '業務手順チェックリスト',
    icon: '✅',
    category: '業務手順',
    coverColor: 'linear-gradient(120deg, #DCE8E2 0%, #F1F6F3 100%)',
    blocks: [
      { id: 's_1', type: 'h2', text: '事前準備' },
      { id: 's_2', type: 'todo', text: '必要な資料・権限を確認する', checked: false },
      { id: 's_3', type: 'h2', text: '実施手順' },
      { id: 's_4', type: 'todo', text: '手順1を完了する', checked: false },
      { id: 's_5', type: 'todo', text: '手順2を完了する', checked: false },
      { id: 's_6', type: 'h2', text: '完了確認・報告' },
      { id: 's_7', type: 'todo', text: '担当者へ完了報告を送る', checked: false },
    ],
  },
  {
    id: 'faq',
    name: 'FAQ（よくある質問）',
    icon: '❓',
    category: 'FAQ',
    coverColor: 'linear-gradient(120deg, #D5E2EE 0%, #EEF3F8 100%)',
    blocks: [
      { id: 'f_1', type: 'h2', text: '基本情報' },
      { id: 'f_2', type: 'toggle', text: 'Q. 質問を入力してください', body: 'A. 回答を入力してください', open: true },
      { id: 'f_3', type: 'toggle', text: 'Q. 質問を入力してください', body: 'A. 回答を入力してください', open: false },
      { id: 'f_4', type: 'h2', text: '問い合わせ先' },
      { id: 'f_5', type: 'paragraph', text: '解決しない場合は担当者までご連絡ください。' },
    ],
  },
  {
    id: 'onboarding',
    name: 'オンボーディングガイド',
    icon: '🚀',
    category: 'オンボーディング',
    coverColor: 'linear-gradient(120deg, #1D4E89 0%, #3E7CB1 100%)',
    blocks: [
      { id: 'o_1', type: 'callout', text: '入社・配属時にお読みください。最初に必要な手続きと社内ツールをまとめています。' },
      { id: 'o_2', type: 'h2', text: '初日に確認すること' },
      { id: 'o_3', type: 'todo', text: 'アカウント・メール設定を完了する', checked: false },
      { id: 'o_4', type: 'todo', text: '社内規程・ルールを確認する', checked: false },
      { id: 'o_5', type: 'h2', text: '主要リンク・窓口' },
      {
        id: 'o_6',
        type: 'table',
        text: '',
        rows: [
          ['項目', '担当・窓口', '備考'],
          ['勤怠・労務', '', ''],
          ['IT・アカウント', '', ''],
        ],
      },
    ],
  },
  {
    id: 'minutes',
    name: '議事録',
    icon: '📝',
    category: '議事録',
    coverColor: 'linear-gradient(120deg, #EDE4D8 0%, #FAF7F2 100%)',
    blocks: [
      { id: 'm_1', type: 'callout', text: '日時：　／　参加者：　／　場所・URL：' },
      { id: 'm_2', type: 'h2', text: '議題・議論内容' },
      { id: 'm_3', type: 'bullet', text: '' },
      { id: 'm_4', type: 'h2', text: '決定事項' },
      { id: 'm_5', type: 'bullet', text: '' },
      { id: 'm_6', type: 'h2', text: 'アクションアイテム（ToDo）' },
      { id: 'm_7', type: 'todo', text: '', checked: false },
    ],
  },
  {
    id: 'blank',
    name: '空白のWiki記事',
    icon: '📄',
    category: 'ナレッジ',
    coverColor: '',
    blocks: [{ id: 'b_1', type: 'paragraph', text: '' }],
  },
];

function formatDateJa(iso: string): string {
  if (!iso) return '';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '';
  return d.toLocaleDateString('ja-JP', { year: 'numeric', month: '2-digit', day: '2-digit' });
}

function statusBadge(status: WikiStatus | undefined) {
  if (status === 'draft') {
    return { label: '下書き', cls: 'bg-[#FEF3C7] text-[#92400E] border-[#FCD34D]' };
  }
  if (status === 'archived') {
    return { label: 'アーカイブ', cls: 'bg-[#F3F4F6] text-[#4B5563] border-[#D1D5DB]' };
  }
  return { label: '公開中', cls: 'bg-[#E6F4EC] text-[#0B6B3A] border-[#9FD1B5]' };
}

export function WorkspaceWikiPage({
  token,
  initialArticleId = null,
  onEditInPages,
}: WorkspaceWikiPageProps) {
  const [prefs, updatePrefs] = useUiPreferences();
  const { openMenu } = useContextMenu();

  const [articles, setArticles] = useState<WorkspacePageRecord[]>([]);
  const [loading, setLoading] = useState(true);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [toast, setToast] = useState<string | null>(null);

  const [search, setSearch] = useState('');
  const [navSection, setNavSection] = useState<'all' | 'pinned' | 'recent' | 'verified'>('all');
  const [selectedCategory, setSelectedCategory] = useState<string | null>(null);
  const [selectedTag, setSelectedTag] = useState<string | null>(null);

  const [activeId, setActiveId] = useState<string | null>(initialArticleId);
  const [activeArticle, setActiveArticle] = useState<WorkspacePageRecord | null>(null);
  const [articleLoading, setArticleLoading] = useState(false);

  const [createModalOpen, setCreateModalOpen] = useState(false);
  const [creating, setCreating] = useState(false);
  const [newTitleDraft, setNewTitleDraft] = useState('');
  const [newCategoryDraft, setNewCategoryDraft] = useState('マニュアル');
  const [shareOpen, setShareOpen] = useState(false);
  const [shareBusy, setShareBusy] = useState(false);

  const [tagInput, setTagInput] = useState('');
  const [customCategoryInput, setCustomCategoryInput] = useState('');

  const sidebarOpen = prefs.wikiSidebarOpen;
  const viewMode = prefs.wikiViewMode;

  const setSidebarOpen = useCallback(
    (val: boolean | ((prev: boolean) => boolean)) => {
      updatePrefs((prev) => ({
        wikiSidebarOpen: typeof val === 'function' ? val(prev.wikiSidebarOpen) : val,
      }));
    },
    [updatePrefs]
  );

  const flashToast = (msg: string) => {
    setToast(msg);
    window.setTimeout(() => setToast((cur) => (cur === msg ? null : cur)), 2000);
  };

  const loadArticles = useCallback(async () => {
    setLoading(true);
    setErrorMsg(null);
    try {
      const res = await workspaceApi.listWikiArticles(token);
      setArticles(res.articles || []);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : '社内WIKIの読み込みに失敗しました。');
    } finally {
      setLoading(false);
    }
  }, [token]);

  useEffect(() => {
    void loadArticles();
  }, [loadArticles]);

  const openArticle = useCallback(
    async (id: string) => {
      setActiveId(id);
      setArticleLoading(true);
      setErrorMsg(null);
      if (typeof window !== 'undefined' && window.innerWidth < 1024) {
        setSidebarOpen(false);
      }
      try {
        const res = await workspaceApi.getPage(token, id);
        setActiveArticle(res.page);
      } catch (err) {
        setErrorMsg(err instanceof Error ? err.message : '記事の読み込みに失敗しました。');
        setActiveArticle(null);
      } finally {
        setArticleLoading(false);
      }
    },
    [token, setSidebarOpen]
  );

  useEffect(() => {
    if (initialArticleId) {
      void openArticle(initialArticleId);
    }
  }, [initialArticleId, openArticle]);

  // Derived categories & tags
  const categories = useMemo(() => {
    const map = new Map<string, number>();
    for (const c of DEFAULT_CATEGORIES) map.set(c, 0);
    for (const a of articles) {
      const cat = (a.settings.wikiCategory || '未分類').trim();
      map.set(cat, (map.get(cat) || 0) + 1);
    }
    return Array.from(map.entries()).filter(
      ([cat, count]) => count > 0 || DEFAULT_CATEGORIES.includes(cat)
    );
  }, [articles]);

  const allTags = useMemo(() => {
    const map = new Map<string, number>();
    for (const a of articles) {
      for (const t of a.settings.wikiTags || []) {
        map.set(t, (map.get(t) || 0) + 1);
      }
    }
    return Array.from(map.entries()).sort((a, b) => b[1] - a[1]);
  }, [articles]);

  const pinnedArticles = useMemo(
    () => articles.filter((a) => a.settings.wikiPinned),
    [articles]
  );

  const filteredArticles = useMemo(() => {
    const q = search.trim().toLowerCase();
    return articles.filter((a) => {
      if (navSection === 'pinned' && !a.settings.wikiPinned) return false;
      if (navSection === 'verified' && !a.settings.wikiVerifiedAt) return false;
      if (selectedCategory) {
        const cat = (a.settings.wikiCategory || '未分類').trim();
        if (cat !== selectedCategory) return false;
      }
      if (selectedTag && !(a.settings.wikiTags || []).includes(selectedTag)) return false;
      if (q) {
        const hay = [
          a.title,
          a.settings.wikiCategory || '',
          ...(a.settings.wikiTags || []),
          a.ownerName || '',
          a.searchText || '',
          a.excerpt || '',
        ]
          .join(' ')
          .toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
  }, [articles, search, navSection, selectedCategory, selectedTag]);

  const relatedArticles = useMemo(() => {
    if (!activeArticle) return [];
    const cat = activeArticle.settings.wikiCategory || '';
    const tags = new Set(activeArticle.settings.wikiTags || []);
    return articles
      .filter((a) => a.id !== activeArticle.id)
      .map((a) => {
        let score = 0;
        if (cat && a.settings.wikiCategory === cat) score += 2;
        for (const t of a.settings.wikiTags || []) {
          if (tags.has(t)) score += 1;
        }
        return { article: a, score };
      })
      .filter((x) => x.score > 0)
      .sort((a, b) => b.score - a.score)
      .slice(0, 5)
      .map((x) => x.article);
  }, [articles, activeArticle]);

  const handleCreateArticle = async (tpl: WikiStarterTemplate) => {
    setCreating(true);
    setErrorMsg(null);
    try {
      const cat = newCategoryDraft.trim() || tpl.category || 'マニュアル';
      const title =
        newTitleDraft.trim() || (tpl.id === 'blank' ? '新しいWiki記事' : tpl.name);
      const res = await workspaceApi.createPage(token, {
        title,
        icon: tpl.icon,
        coverColor: tpl.coverColor,
        blocks: tpl.blocks.map((b, i) => ({
          ...b,
          id: `wblk_${Date.now()}_${i}`,
        })),
        settings: {
          font: 'sans',
          width: 'standard',
          smallText: false,
          locked: false,
          isWiki: true,
          wikiCategory: cat,
          wikiTags: [],
          wikiPinned: false,
          wikiStatus: 'published',
        },
      });
      setCreateModalOpen(false);
      setNewTitleDraft('');
      onEditInPages(res.page.id);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : '記事の作成に失敗しました。');
    } finally {
      setCreating(false);
    }
  };

  const patchArticleMeta = async (
    target: WorkspacePageRecord,
    patch: Partial<{
      wikiCategory: string;
      wikiTags: string[];
      wikiPinned: boolean;
      wikiStatus: WikiStatus;
      wikiVerifiedAt: string;
    }>,
    toastMsg?: string
  ) => {
    try {
      const nextSettings = { ...target.settings, ...patch };
      const res = await workspaceApi.updatePage(token, target.id, { settings: nextSettings });
      const updated = res.page;
      setArticles((prev) =>
        prev
          .map((a) => (a.id === updated.id ? { ...a, settings: updated.settings, updatedAt: updated.updatedAt } : a))
          .sort((a, b) => {
            const pA = a.settings.wikiPinned ? 1 : 0;
            const pB = b.settings.wikiPinned ? 1 : 0;
            if (pA !== pB) return pB - pA;
            return b.updatedAt.localeCompare(a.updatedAt);
          })
      );
      if (activeArticle?.id === updated.id) {
        setActiveArticle(updated);
      }
      if (toastMsg) flashToast(toastMsg);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : '更新に失敗しました。');
    }
  };

  const handleShareUpdate = async (patch: {
    shareEnabled?: boolean;
    regenerateShareToken?: boolean;
    customShareToken?: string;
  }) => {
    if (!activeArticle) return;
    setShareBusy(true);
    try {
      const res = await workspaceApi.updatePage(token, activeArticle.id, patch);
      const updated = res.page;
      setActiveArticle(updated);
      setArticles((prev) =>
        prev.map((a) =>
          a.id === updated.id
            ? { ...a, shareEnabled: updated.shareEnabled, shareToken: updated.shareToken }
            : a
        )
      );
      if (typeof patch.shareEnabled === 'boolean') {
        flashToast(patch.shareEnabled ? '記事を外部公開しました' : '記事を非公開にしました');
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

  const handleArticleContextMenu = (e: React.MouseEvent, a: WorkspacePageRecord) => {
    const canEdit = a.myAccess !== 'viewer';
    openMenu(e, [
      {
        label: '記事を読む',
        icon: BookOpen,
        onClick: () => void openArticle(a.id),
      },
      ...(canEdit
        ? [
            {
              label: 'エディタで編集',
              icon: Edit3,
              onClick: () => onEditInPages(a.id),
            },
            {
              label: a.settings.wikiPinned ? 'ピン留めを解除' : 'ピン留めする',
              icon: Pin,
              onClick: () =>
                void patchArticleMeta(
                  a,
                  { wikiPinned: !a.settings.wikiPinned },
                  a.settings.wikiPinned ? 'ピン留めを解除しました' : 'ピン留めしました'
                ),
            },
          ]
        : []),
      ...(a.shareEnabled && a.shareToken
        ? [
            {
              label: '公開URLをコピー',
              icon: Copy,
              onClick: () => {
                void navigator.clipboard
                  ?.writeText(buildShareUrl(a.shareToken!))
                  .then(() => flashToast('公開URLをコピーしました'))
                  .catch(() => undefined);
              },
            },
          ]
        : []),
    ]);
  };

  const goHome = (opts?: {
    section?: 'all' | 'pinned' | 'recent' | 'verified';
    category?: string | null;
    tag?: string | null;
  }) => {
    setActiveId(null);
    setActiveArticle(null);
    setNavSection(opts?.section ?? 'all');
    setSelectedCategory(opts?.category ?? null);
    setSelectedTag(opts?.tag ?? null);
    if (typeof window !== 'undefined' && window.innerWidth < 1024) {
      setSidebarOpen(false);
    }
  };

  const canEditActive = Boolean(activeArticle && activeArticle.myAccess !== 'viewer');
  const isOwnerActive = Boolean(activeArticle && activeArticle.myAccess === 'owner');

  return (
    <div className="flex-1 flex min-h-0 h-[calc(100dvh-6rem)] lg:h-[calc(100dvh-5.75rem)] bg-white overflow-hidden relative">
      {/* Mobile Sidebar Backdrop */}
      {sidebarOpen && (
        <div
          className="fixed inset-0 bg-black/35 z-30 lg:hidden no-print anim-backdrop-enter"
          onClick={() => setSidebarOpen(false)}
        />
      )}

      {/* Left Wiki Navigation Rail */}
      {sidebarOpen && (
        <aside className="fixed lg:static inset-y-0 left-0 z-40 w-[260px] shrink-0 bg-[#FBFDFC] border-r border-[#DCE3DF] flex flex-col no-print anim-drawer-enter lg:animate-none">
          <div className="p-3 border-b border-[#E5E9E7] space-y-2.5">
            <div className="flex items-center justify-between gap-2">
              <span className="text-[13.5px] font-bold text-[#111111] flex items-center gap-1.5">
                <BookOpen className="w-4 h-4 text-[var(--brand)]" />
                社内WIKI
              </span>
              <button
                type="button"
                onClick={() => setCreateModalOpen(true)}
                className="h-7 px-2.5 rounded-[3px] bg-[var(--brand)] hover:bg-[var(--brand-dark)] text-white text-[11.5px] font-bold inline-flex items-center gap-1 cursor-pointer"
              >
                <Plus className="w-3.5 h-3.5" />
                新規記事
              </button>
            </div>
            <div className="relative">
              <Search className="w-3.5 h-3.5 text-[#888888] absolute left-2 top-1/2 -translate-y-1/2 pointer-events-none" />
              <input
                type="search"
                value={search}
                onChange={(e) => {
                  setSearch(e.target.value);
                  if (activeId) {
                    setActiveId(null);
                    setActiveArticle(null);
                  }
                }}
                placeholder="Wiki内を全文検索"
                className="w-full h-8 pl-7 pr-2 rounded-[3px] border border-[#DCE3DF] bg-white text-[12px] focus:outline-none focus:border-[var(--brand)]"
              />
            </div>
          </div>

          <div className="flex-1 overflow-y-auto p-2 space-y-4">
            {/* Smart Views */}
            <div className="space-y-0.5">
              {(
                [
                  ['all', 'すべての記事', articles.length, BookOpen],
                  ['pinned', 'ピン留め', pinnedArticles.length, Pin],
                  [
                    'verified',
                    '確認済み',
                    articles.filter((a) => Boolean(a.settings.wikiVerifiedAt)).length,
                    CheckCircle2,
                  ],
                ] as const
              ).map(([sec, lbl, cnt, Icon]) => {
                const active = !activeId && navSection === sec && !selectedCategory && !selectedTag;
                return (
                  <button
                    key={sec}
                    type="button"
                    onClick={() => goHome({ section: sec })}
                    className={`w-full h-8 px-2 rounded-[3px] flex items-center justify-between gap-2 text-left text-[12.5px] cursor-pointer ${
                      active
                        ? 'bg-[var(--brand-tint)] text-[var(--brand)] font-bold'
                        : 'text-[#222222] hover:bg-[#EFF3F1]'
                    }`}
                  >
                    <span className="inline-flex items-center gap-2 min-w-0 truncate">
                      <Icon className="w-3.5 h-3.5 shrink-0" />
                      <span className="truncate">{lbl}</span>
                    </span>
                    <span className="text-[11px] text-[#777777] tabular-nums">{cnt}</span>
                  </button>
                );
              })}
            </div>

            {/* Categories */}
            <div className="space-y-0.5">
              <div className="px-2 py-1 text-[10.5px] font-bold text-[#777777]">カテゴリ</div>
              {categories.map(([cat, count]) => {
                const active = !activeId && selectedCategory === cat;
                return (
                  <button
                    key={cat}
                    type="button"
                    onClick={() => goHome({ category: cat })}
                    className={`w-full h-8 px-2 rounded-[3px] flex items-center justify-between gap-2 text-left text-[12.5px] cursor-pointer ${
                      active
                        ? 'bg-[var(--brand-tint)] text-[var(--brand)] font-bold'
                        : 'text-[#222222] hover:bg-[#EFF3F1]'
                    }`}
                  >
                    <span className="inline-flex items-center gap-2 min-w-0 truncate">
                      <Folder className="w-3.5 h-3.5 text-[#777777] shrink-0" />
                      <span className="truncate">{cat}</span>
                    </span>
                    <span className="text-[11px] text-[#777777] tabular-nums">{count}</span>
                  </button>
                );
              })}
            </div>

            {/* Tags */}
            {allTags.length > 0 && (
              <div className="space-y-1.5 px-1">
                <div className="px-1 text-[10.5px] font-bold text-[#777777]">タグ</div>
                <div className="flex flex-wrap gap-1 px-1">
                  {allTags.map(([t, cnt]) => {
                    const active = !activeId && selectedTag === t;
                    return (
                      <button
                        key={t}
                        type="button"
                        onClick={() => goHome({ tag: active ? null : t })}
                        className={`px-2 py-0.5 rounded-full text-[11px] font-semibold inline-flex items-center gap-1 cursor-pointer border ${
                          active
                            ? 'bg-[var(--brand)] text-white border-[var(--brand)]'
                            : 'bg-white text-[#444444] border-[#DCE3DF] hover:border-[var(--brand)]'
                        }`}
                      >
                        <Hash className="w-2.5 h-2.5" />
                        <span>{t}</span>
                        <span className="opacity-70 tabular-nums">{cnt}</span>
                      </button>
                    );
                  })}
                </div>
              </div>
            )}
          </div>
        </aside>
      )}

      {/* Main Content */}
      <div className="flex-1 flex flex-col min-w-0 min-h-0 bg-white">
        {/* Top Toolbar */}
        <div className="shrink-0 min-h-12 sm:h-11 px-2.5 sm:px-4 py-1 sm:py-0 border-b border-[#E5E9E7] flex items-center justify-between gap-2 bg-white no-print">
          <div className="flex items-center gap-1.5 min-w-0">
            <button
              type="button"
              onClick={() => setSidebarOpen((v) => !v)}
              aria-label="サイドバーを切替"
              className="w-9 h-9 sm:w-8 sm:h-8 rounded-[3px] hover:bg-[#F2F5F3] inline-flex items-center justify-center text-[#333333] shrink-0 cursor-pointer"
            >
              <Menu className="w-4 h-4" />
            </button>
            <button
              type="button"
              onClick={() => goHome({ section: 'all' })}
              className="min-h-[36px] sm:min-h-0 inline-flex items-center text-[12.5px] font-bold text-[#444444] hover:text-[var(--brand)] cursor-pointer shrink-0 whitespace-nowrap"
            >
              社内WIKI
            </button>
            {(selectedCategory || selectedTag || activeArticle) && (
              <>
                <ChevronRight className="w-3.5 h-3.5 text-[#AAAAAA] shrink-0" />
                {activeArticle ? (
                  <span className="text-[12.5px] font-semibold text-[#111111] truncate">
                    {activeArticle.icon ? `${activeArticle.icon} ` : ''}
                    {activeArticle.title || '無題の記事'}
                  </span>
                ) : (
                  <span className="text-[12.5px] font-semibold text-[#111111] truncate">
                    {selectedCategory || `#${selectedTag}`}
                  </span>
                )}
              </>
            )}
          </div>

          <div className="flex items-center gap-1.5 shrink-0 overflow-x-auto no-scrollbar max-w-[65vw] sm:max-w-none">
            {activeArticle ? (
              <>
                <button
                  type="button"
                  onClick={() => {
                    setActiveId(null);
                    setActiveArticle(null);
                  }}
                  className="h-9 sm:h-7 px-2.5 rounded-[3px] border border-[#DCE3DF] hover:bg-[#F2F5F3] text-[11.5px] font-semibold text-[#333333] cursor-pointer whitespace-nowrap shrink-0"
                >
                  一覧へ
                </button>
                {canEditActive && (
                  <>
                    <button
                      type="button"
                      onClick={() =>
                        void patchArticleMeta(
                          activeArticle,
                          { wikiPinned: !activeArticle.settings.wikiPinned },
                          activeArticle.settings.wikiPinned ? 'ピン留めを解除しました' : 'ピン留めしました'
                        )
                      }
                      title={activeArticle.settings.wikiPinned ? 'ピン留め解除' : 'ピン留め'}
                      className={`h-9 w-9 sm:h-7 sm:w-7 rounded-[3px] border inline-flex items-center justify-center cursor-pointer shrink-0 ${
                        activeArticle.settings.wikiPinned
                          ? 'bg-[#FEF3C7] border-[#FCD34D] text-[#B45309]'
                          : 'border-[#DCE3DF] hover:bg-[#F2F5F3] text-[#555555]'
                      }`}
                    >
                      <Pin className="w-3.5 h-3.5" />
                    </button>
                    <button
                      type="button"
                      onClick={() =>
                        void patchArticleMeta(
                          activeArticle,
                          {
                            wikiVerifiedAt: activeArticle.settings.wikiVerifiedAt
                              ? ''
                              : new Date().toISOString(),
                          },
                          activeArticle.settings.wikiVerifiedAt
                            ? '確認済みマークを解除しました'
                            : '確認済みにしました'
                        )
                      }
                      title={activeArticle.settings.wikiVerifiedAt ? '確認済み解除' : '確認済みにする'}
                      className={`h-9 sm:h-7 px-2.5 sm:px-2 rounded-[3px] border text-[11.5px] font-bold inline-flex items-center gap-1 cursor-pointer whitespace-nowrap shrink-0 ${
                        activeArticle.settings.wikiVerifiedAt
                          ? 'bg-[#E6F4EC] border-[#9FD1B5] text-[#0B6B3A]'
                          : 'border-[#DCE3DF] hover:bg-[#F2F5F3] text-[#444444]'
                      }`}
                    >
                      <CheckCircle2 className="w-3.5 h-3.5" />
                      <span className="hidden sm:inline">確認済</span>
                    </button>
                  </>
                )}
                {isOwnerActive && (
                  <button
                    type="button"
                    disabled={shareBusy}
                    onClick={() =>
                      void handleShareUpdate({ shareEnabled: !activeArticle.shareEnabled }).catch(
                        () => undefined
                      )
                    }
                    className={`h-9 sm:h-7 px-2.5 rounded-full text-[11.5px] font-bold inline-flex items-center gap-1 cursor-pointer border whitespace-nowrap shrink-0 ${
                      activeArticle.shareEnabled
                        ? 'bg-[#E6F4EC] text-[#0B6B3A] border-[#9FD1B5]'
                        : 'bg-[#F4F6F5] text-[#555555] border-[#C4D0CA]'
                    }`}
                  >
                    {activeArticle.shareEnabled ? (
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
                <button
                  type="button"
                  onClick={() => setShareOpen(true)}
                  className="h-9 sm:h-7 px-2.5 sm:px-2 rounded-[3px] border border-[#DCE3DF] hover:bg-[#F2F5F3] text-[11.5px] font-semibold text-[#333333] inline-flex items-center gap-1 cursor-pointer whitespace-nowrap shrink-0"
                >
                  <Share2 className="w-3.5 h-3.5" />
                  <span className="hidden sm:inline">共有</span>
                </button>
                <button
                  type="button"
                  onClick={() => openPrintDialog({ kind: 'page' })}
                  title="印刷 / PDF保存"
                  className="h-9 w-9 sm:h-7 sm:w-7 rounded-[3px] border border-[#DCE3DF] hover:bg-[#F2F5F3] text-[#444444] inline-flex items-center justify-center cursor-pointer shrink-0"
                >
                  <Printer className="w-3.5 h-3.5" />
                </button>
                {canEditActive && (
                  <button
                    type="button"
                    onClick={() => onEditInPages(activeArticle.id)}
                    className="h-9 sm:h-7 px-3 sm:px-2.5 rounded-[3px] bg-[var(--brand)] hover:bg-[var(--brand-dark)] text-white text-[11.5px] font-bold inline-flex items-center gap-1 cursor-pointer whitespace-nowrap shrink-0"
                  >
                    <Edit3 className="w-3.5 h-3.5" />
                    <span>編集</span>
                  </button>
                )}
              </>
            ) : (
              <>
                <div className="inline-flex rounded-[3px] border border-[#DCE3DF] overflow-hidden shrink-0">
                  <button
                    type="button"
                    onClick={() => updatePrefs(() => ({ wikiViewMode: 'grid' }))}
                    title="カード表示"
                    aria-label="カード表示"
                    className={`h-9 w-9 sm:h-7 sm:w-7 inline-flex items-center justify-center cursor-pointer ${
                      viewMode === 'grid'
                        ? 'bg-[var(--brand-tint)] text-[var(--brand)]'
                        : 'bg-white text-[#555555] hover:bg-[#F2F5F3]'
                    }`}
                  >
                    <LayoutGrid className="w-3.5 h-3.5" />
                  </button>
                  <button
                    type="button"
                    onClick={() => updatePrefs(() => ({ wikiViewMode: 'list' }))}
                    title="リスト表示"
                    aria-label="リスト表示"
                    className={`h-9 w-9 sm:h-7 sm:w-7 inline-flex items-center justify-center cursor-pointer border-l border-[#DCE3DF] ${
                      viewMode === 'list'
                        ? 'bg-[var(--brand-tint)] text-[var(--brand)]'
                        : 'bg-white text-[#555555] hover:bg-[#F2F5F3]'
                    }`}
                  >
                    <List className="w-3.5 h-3.5" />
                  </button>
                </div>
                <button
                  type="button"
                  onClick={() => setCreateModalOpen(true)}
                  className="h-9 sm:h-7 px-3 sm:px-2.5 rounded-[3px] bg-[var(--brand)] hover:bg-[var(--brand-dark)] text-white text-[11.5px] font-bold inline-flex items-center gap-1 cursor-pointer whitespace-nowrap shrink-0"
                >
                  <Plus className="w-3.5 h-3.5" />
                  <span>新規作成</span>
                </button>
              </>
            )}
          </div>
        </div>

        {errorMsg && (
          <div className="shrink-0 px-4 py-2 bg-[#FDF2F2] border-b border-[#E5B8B8] text-[12px] font-semibold text-[#B02020] flex items-center justify-between gap-2">
            <span>{errorMsg}</span>
            <button
              type="button"
              onClick={() => setErrorMsg(null)}
              className="p-0.5 cursor-pointer"
              aria-label="閉じる"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        )}

        {/* Body */}
        {activeId ? (
          <div className="flex-1 flex min-h-0 overflow-hidden">
            <div className="flex-1 overflow-y-auto print-reset-height">
              {articleLoading ? (
                <TopLoadingTrigger />
              ) : !activeArticle ? (
                <div className="p-10 text-center text-[13px] text-[#666666]">
                  記事が見つかりませんでした。
                </div>
              ) : (
                <PageBlocksRenderer
                  title={activeArticle.title}
                  icon={activeArticle.icon}
                  coverColor={activeArticle.coverColor}
                  coverImage={activeArticle.coverImage}
                  coverPosition={activeArticle.coverPosition}
                  settings={activeArticle.settings}
                  blocks={activeArticle.blocks}
                  updatedAt={activeArticle.updatedAt}
                />
              )}
            </div>

            {/* Right Metadata & Related Rail */}
            {activeArticle && (
              <aside className="hidden xl:flex w-[264px] shrink-0 border-l border-[#DCE3DF] bg-[#FBFDFC] flex-col p-4 space-y-5 overflow-y-auto no-print">
                <div className="space-y-3">
                  <div className="text-[11px] font-bold text-[#777777]">記事情報</div>
                  <div className="space-y-2 text-[12px]">
                    <div className="space-y-1">
                      <label className="text-[11px] font-bold text-[#555555]">ステータス</label>
                      {canEditActive ? (
                        <select
                          value={activeArticle.settings.wikiStatus || 'published'}
                          onChange={(e) =>
                            void patchArticleMeta(
                              activeArticle,
                              { wikiStatus: e.target.value as WikiStatus },
                              'ステータスを更新しました'
                            )
                          }
                          className="w-full h-8 px-2 rounded-[3px] border border-[#C4D0CA] bg-white text-[12px]"
                        >
                          <option value="published">公開中</option>
                          <option value="draft">下書き</option>
                          <option value="archived">アーカイブ</option>
                        </select>
                      ) : (
                        <div className="font-semibold text-[#111111]">
                          {statusBadge(activeArticle.settings.wikiStatus).label}
                        </div>
                      )}
                    </div>

                    <div className="space-y-1">
                      <label className="text-[11px] font-bold text-[#555555]">カテゴリ</label>
                      {canEditActive ? (
                        <div className="space-y-1.5">
                          <select
                            value={activeArticle.settings.wikiCategory || 'マニュアル'}
                            onChange={(e) =>
                              void patchArticleMeta(
                                activeArticle,
                                { wikiCategory: e.target.value },
                                'カテゴリを更新しました'
                              )
                            }
                            className="w-full h-8 px-2 rounded-[3px] border border-[#C4D0CA] bg-white text-[12px]"
                          >
                            {Array.from(
                              new Set([
                                ...DEFAULT_CATEGORIES,
                                ...categories.map(([c]) => c),
                                activeArticle.settings.wikiCategory || '',
                              ].filter(Boolean))
                            ).map((c) => (
                              <option key={c} value={c}>
                                {c}
                              </option>
                            ))}
                          </select>
                          <div className="flex gap-1">
                            <input
                              type="text"
                              value={customCategoryInput}
                              onChange={(e) => setCustomCategoryInput(e.target.value)}
                              placeholder="新規カテゴリ名"
                              className="flex-1 min-w-0 h-7 px-2 rounded-[3px] border border-[#DCE3DF] bg-white text-[11.5px]"
                            />
                            <button
                              type="button"
                              disabled={!customCategoryInput.trim()}
                              onClick={() => {
                                const val = customCategoryInput.trim();
                                setCustomCategoryInput('');
                                void patchArticleMeta(
                                  activeArticle,
                                  { wikiCategory: val },
                                  `カテゴリを「${val}」に設定しました`
                                );
                              }}
                              className="h-7 px-2 rounded-[3px] border border-[#C4D0CA] bg-white hover:bg-[#EFF3F1] text-[11px] font-bold disabled:opacity-40 cursor-pointer"
                            >
                              追加
                            </button>
                          </div>
                        </div>
                      ) : (
                        <div className="font-semibold text-[#111111]">
                          {activeArticle.settings.wikiCategory || '未分類'}
                        </div>
                      )}
                    </div>

                    <div className="space-y-1">
                      <label className="text-[11px] font-bold text-[#555555]">タグ</label>
                      <div className="flex flex-wrap gap-1">
                        {(activeArticle.settings.wikiTags || []).map((t) => (
                          <span
                            key={t}
                            className="px-2 py-0.5 rounded-full bg-white border border-[#DCE3DF] text-[11px] font-semibold inline-flex items-center gap-1"
                          >
                            #{t}
                            {canEditActive && (
                              <button
                                type="button"
                                onClick={() =>
                                  void patchArticleMeta(activeArticle, {
                                    wikiTags: (activeArticle.settings.wikiTags || []).filter(
                                      (x) => x !== t
                                    ),
                                  })
                                }
                                className="text-[#888888] hover:text-[#C83232] cursor-pointer"
                                aria-label={`${t}を削除`}
                              >
                                ×
                              </button>
                            )}
                          </span>
                        ))}
                      </div>
                      {canEditActive && (
                        <form
                          onSubmit={(e) => {
                            e.preventDefault();
                            const t = tagInput.trim().replace(/^#/, '');
                            if (!t) return;
                            setTagInput('');
                            const next = Array.from(
                              new Set([...(activeArticle.settings.wikiTags || []), t])
                            );
                            void patchArticleMeta(activeArticle, { wikiTags: next });
                          }}
                          className="flex gap-1 pt-1"
                        >
                          <input
                            type="text"
                            value={tagInput}
                            onChange={(e) => setTagInput(e.target.value)}
                            placeholder="タグを追加"
                            className="flex-1 min-w-0 h-7 px-2 rounded-[3px] border border-[#DCE3DF] bg-white text-[11.5px]"
                          />
                          <button
                            type="submit"
                            className="h-7 px-2 rounded-[3px] border border-[#C4D0CA] bg-white hover:bg-[#EFF3F1] text-[11px] font-bold cursor-pointer"
                          >
                            +
                          </button>
                        </form>
                      )}
                    </div>
                  </div>
                </div>

                <div className="space-y-1.5 pt-3 border-t border-[#E5E9E7] text-[11.5px] text-[#555555] tabular-nums">
                  {activeArticle.ownerName && (
                    <div className="flex justify-between gap-2">
                      <span>作成者</span>
                      <span className="font-semibold text-[#222222] truncate">
                        {activeArticle.ownerName}
                      </span>
                    </div>
                  )}
                  <div className="flex justify-between gap-2">
                    <span>最終更新</span>
                    <span>{formatDateJa(activeArticle.updatedAt)}</span>
                  </div>
                  {activeArticle.settings.wikiVerifiedAt && (
                    <div className="flex justify-between gap-2 text-[#0B6B3A]">
                      <span>確認済み</span>
                      <span className="font-semibold">
                        {formatDateJa(activeArticle.settings.wikiVerifiedAt)}
                      </span>
                    </div>
                  )}
                  {activeArticle.shareEnabled && activeArticle.shareToken && (
                    <a
                      href={buildShareUrl(activeArticle.shareToken)}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="pt-1.5 text-[var(--brand)] hover:underline inline-flex items-center gap-1 font-semibold"
                    >
                      公開ページを開く
                      <ExternalLink className="w-3 h-3" />
                    </a>
                  )}
                </div>

                {relatedArticles.length > 0 && (
                  <div className="space-y-2 pt-3 border-t border-[#E5E9E7]">
                    <div className="text-[11px] font-bold text-[#777777]">関連する記事</div>
                    <div className="space-y-1">
                      {relatedArticles.map((ra) => (
                        <button
                          key={ra.id}
                          type="button"
                          onClick={() => void openArticle(ra.id)}
                          className="w-full px-2 py-1.5 rounded-[3px] hover:bg-[#EFF3F1] text-left flex items-center gap-1.5 text-[12px] text-[#222222] cursor-pointer"
                        >
                          <span className="shrink-0">{ra.icon || '📄'}</span>
                          <span className="truncate">{ra.title}</span>
                        </button>
                      ))}
                    </div>
                  </div>
                )}
              </aside>
            )}
          </div>
        ) : (
          <div className="flex-1 overflow-y-auto p-4 sm:p-6 space-y-6">
            {loading ? (
              <TopLoadingTrigger />
            ) : (
              <>
                {/* Pinned Highlights on Home */}
                {!search.trim() && !selectedCategory && !selectedTag && navSection === 'all' && pinnedArticles.length > 0 && (
                  <section className="space-y-2.5">
                    <h2 className="text-[13px] font-bold text-[#444444] flex items-center gap-1.5">
                      <Pin className="w-3.5 h-3.5 text-[#B45309]" />
                      ピン留めされた重要記事
                    </h2>
                    <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-3 gap-3">
                      {pinnedArticles.slice(0, 6).map((a) => (
                        <button
                          key={`pin-${a.id}`}
                          type="button"
                          onClick={() => void openArticle(a.id)}
                          onContextMenu={(e) => handleArticleContextMenu(e, a)}
                          className="text-left p-3.5 rounded-[3px] border border-[#E5D5A8] bg-[#FFFDF5] hover:border-[#C9A63B] space-y-1.5 cursor-pointer transition-colors"
                        >
                          <div className="flex items-center justify-between gap-2">
                            <span className="text-[14px] font-bold text-[#111111] truncate">
                              {a.icon ? `${a.icon} ` : ''}
                              {a.title}
                            </span>
                            <Pin className="w-3.5 h-3.5 text-[#B45309] shrink-0" />
                          </div>
                          {a.excerpt && (
                            <p className="text-[12px] text-[#555555] line-clamp-2">{a.excerpt}</p>
                          )}
                          <div className="text-[11px] text-[#777777] flex items-center gap-2 tabular-nums">
                            <span>{a.settings.wikiCategory || '未分類'}</span>
                            <span>·</span>
                            <span>{formatDateJa(a.updatedAt)}</span>
                          </div>
                        </button>
                      ))}
                    </div>
                  </section>
                )}

                {/* Articles Directory */}
                <section className="space-y-3">
                  <div className="flex items-center justify-between gap-2">
                    <h2 className="text-[13.5px] font-bold text-[#111111]">
                      {search.trim()
                        ? `検索結果（${filteredArticles.length}件）`
                        : selectedCategory
                          ? `${selectedCategory}（${filteredArticles.length}件）`
                          : selectedTag
                            ? `#${selectedTag}（${filteredArticles.length}件）`
                            : navSection === 'pinned'
                              ? `ピン留め（${filteredArticles.length}件）`
                              : navSection === 'verified'
                                ? `確認済み（${filteredArticles.length}件）`
                                : `すべての記事（${filteredArticles.length}件）`}
                    </h2>
                  </div>

                  {filteredArticles.length === 0 ? (
                    <div className="min-h-[260px] rounded-[3px] border-2 border-dashed border-[#DCE3DF] p-8 flex flex-col items-center justify-center text-center space-y-3">
                      <BookOpen className="w-9 h-9 text-[#9AA6A0]" />
                      <div className="space-y-1">
                        <p className="text-[14.5px] font-bold text-[#111111]">
                          {articles.length === 0
                            ? '社内WIKIの記事はまだありません'
                            : '条件に一致する記事が見つかりませんでした'}
                        </p>
                        <p className="text-[12.5px] text-[#666666]">
                          マニュアル・社内規程・FAQ・議事録などを全社で共有できます。
                        </p>
                      </div>
                      <button
                        type="button"
                        onClick={() => setCreateModalOpen(true)}
                        className="h-9 px-4 rounded-[3px] bg-[var(--brand)] hover:bg-[var(--brand-dark)] text-white text-[13px] font-bold inline-flex items-center gap-1.5 cursor-pointer"
                      >
                        <Plus className="w-4 h-4" />
                        最初のWiki記事を作成
                      </button>
                    </div>
                  ) : viewMode === 'grid' ? (
                    <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3">
                      {filteredArticles.map((a) => {
                        const badge = statusBadge(a.settings.wikiStatus);
                        return (
                          <div
                            key={a.id}
                            onClick={() => void openArticle(a.id)}
                            onContextMenu={(e) => handleArticleContextMenu(e, a)}
                            className="rounded-[3px] border border-[#DCE3DF] hover:border-[var(--brand)] bg-white overflow-hidden cursor-pointer flex flex-col transition-colors"
                          >
                            {a.coverColor && (
                              <div
                                className="h-2.5 w-full shrink-0"
                                style={{ background: a.coverColor }}
                              />
                            )}
                            <div className="p-3.5 flex-1 flex flex-col gap-2">
                              <div className="flex items-start justify-between gap-2">
                                <h3 className="text-[14px] font-bold text-[#111111] line-clamp-2">
                                  {a.icon ? `${a.icon} ` : ''}
                                  {a.title}
                                </h3>
                                {a.settings.wikiPinned && (
                                  <Pin className="w-3.5 h-3.5 text-[#B45309] shrink-0 mt-0.5" />
                                )}
                              </div>
                              {a.excerpt && (
                                <p className="text-[12px] text-[#555555] line-clamp-2 flex-1">
                                  {a.excerpt}
                                </p>
                              )}
                              <div className="flex flex-wrap items-center gap-1.5 pt-1">
                                <span className="px-1.5 py-0.5 rounded-[2px] bg-[#F2F5F3] text-[#333333] text-[10.5px] font-bold">
                                  {a.settings.wikiCategory || '未分類'}
                                </span>
                                <span className={`px-1.5 py-0.5 rounded-[2px] border text-[10.5px] font-bold ${badge.cls}`}>
                                  {badge.label}
                                </span>
                                {a.settings.wikiVerifiedAt && (
                                  <span className="inline-flex items-center gap-0.5 text-[10.5px] font-bold text-[#0B6B3A]">
                                    <CheckCircle2 className="w-3 h-3" />
                                    確認済
                                  </span>
                                )}
                              </div>
                              {(a.settings.wikiTags || []).length > 0 && (
                                <div className="flex flex-wrap gap-1">
                                  {(a.settings.wikiTags || []).slice(0, 4).map((t) => (
                                    <span
                                      key={t}
                                      className="inline-flex items-center gap-0.5 text-[10.5px] text-[#666666]"
                                    >
                                      <Tag className="w-2.5 h-2.5" />
                                      {t}
                                    </span>
                                  ))}
                                </div>
                              )}
                              <div className="pt-1.5 border-t border-[#F0F3F1] flex items-center justify-between text-[11px] text-[#777777] tabular-nums">
                                <span className="truncate">{a.ownerName || '社内'}</span>
                                <span>{formatDateJa(a.updatedAt)}</span>
                              </div>
                            </div>
                          </div>
                        );
                      })}
                    </div>
                  ) : (
                    <div className="border border-[#DCE3DF] rounded-[3px] divide-y divide-[#ECEFED] bg-white">
                      {filteredArticles.map((a) => {
                        const badge = statusBadge(a.settings.wikiStatus);
                        return (
                          <div
                            key={a.id}
                            onClick={() => void openArticle(a.id)}
                            onContextMenu={(e) => handleArticleContextMenu(e, a)}
                            className="px-3.5 py-2.5 hover:bg-[#F7FAF8] flex items-center justify-between gap-3 cursor-pointer"
                          >
                            <div className="flex items-center gap-2.5 min-w-0 flex-1">
                              {a.icon ? (
                                <span className="text-[16px] shrink-0">{a.icon}</span>
                              ) : (
                                <FileText className="w-4 h-4 text-[var(--brand)] shrink-0" />
                              )}
                              <div className="min-w-0">
                                <div className="text-[13.5px] font-bold text-[#111111] truncate flex items-center gap-1.5">
                                  {a.title}
                                  {a.settings.wikiPinned && (
                                    <Pin className="w-3 h-3 text-[#B45309] shrink-0" />
                                  )}
                                </div>
                                {a.excerpt && (
                                  <div className="text-[11.5px] text-[#666666] truncate">
                                    {a.excerpt}
                                  </div>
                                )}
                              </div>
                            </div>
                            <div className="hidden sm:flex items-center gap-2 shrink-0 text-[11px]">
                              <span className="px-1.5 py-0.5 rounded-[2px] bg-[#F2F5F3] text-[#333333] font-bold">
                                {a.settings.wikiCategory || '未分類'}
                              </span>
                              <span className={`px-1.5 py-0.5 rounded-[2px] border font-bold ${badge.cls}`}>
                                {badge.label}
                              </span>
                              <span className="text-[#777777] tabular-nums w-20 text-right">
                                {formatDateJa(a.updatedAt)}
                              </span>
                            </div>
                          </div>
                        );
                      })}
                    </div>
                  )}
                </section>
              </>
            )}
          </div>
        )}
      </div>

      {/* Create New Wiki Article Modal */}
      {createModalOpen && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/45 no-print"
          role="dialog"
          aria-modal="true"
          onMouseDown={(e) => {
            if (e.target === e.currentTarget) setCreateModalOpen(false);
          }}
        >
          <div className="w-full max-w-2xl max-h-[88dvh] bg-white rounded-[3px] border border-[#9FB0A8] shadow-xl flex flex-col overflow-hidden">
            <div className="px-4 py-3 border-b border-[#DCE3DF] bg-[#F4F8F6] flex items-center justify-between">
              <h2 className="text-[14.5px] font-bold text-[#111111] flex items-center gap-2">
                <BookOpen className="w-4 h-4 text-[var(--brand)]" />
                新規Wiki記事を作成
              </h2>
              <button
                type="button"
                onClick={() => setCreateModalOpen(false)}
                className="w-7 h-7 rounded-full hover:bg-[#E2E8E5] inline-flex items-center justify-center cursor-pointer"
                aria-label="閉じる"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <div className="p-4 overflow-y-auto space-y-4">
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div className="space-y-1">
                  <label className="text-[11.5px] font-bold text-[#444444]">タイトル（任意）</label>
                  <input
                    type="text"
                    value={newTitleDraft}
                    onChange={(e) => setNewTitleDraft(e.target.value)}
                    placeholder="例：経費精算マニュアル"
                    className="glass-input w-full h-9 px-3 text-[13px]"
                  />
                </div>
                <div className="space-y-1">
                  <label className="text-[11.5px] font-bold text-[#444444]">カテゴリ</label>
                  <select
                    value={newCategoryDraft}
                    onChange={(e) => setNewCategoryDraft(e.target.value)}
                    className="glass-input w-full h-9 px-2.5 text-[13px]"
                  >
                    {Array.from(new Set([...DEFAULT_CATEGORIES, ...categories.map(([c]) => c)])).map(
                      (c) => (
                        <option key={c} value={c}>
                          {c}
                        </option>
                      )
                    )}
                  </select>
                </div>
              </div>

              <div className="space-y-2">
                <div className="text-[12px] font-bold text-[#444444]">テンプレートを選択して作成</div>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                  {WIKI_TEMPLATES.map((tpl) => (
                    <button
                      key={tpl.id}
                      type="button"
                      disabled={creating}
                      onClick={() => void handleCreateArticle(tpl)}
                      className="text-left rounded-[3px] border border-[#DCE3DF] hover:border-[var(--brand)] bg-white hover:bg-[#F7FAF8] overflow-hidden cursor-pointer disabled:opacity-50"
                    >
                      <div
                        className="h-2.5 w-full"
                        style={{ background: tpl.coverColor || '#DCE3DF' }}
                      />
                      <div className="p-3 flex items-center gap-2.5">
                        <span className="text-[20px]">{tpl.icon}</span>
                        <div className="min-w-0">
                          <div className="text-[13px] font-bold text-[#111111] truncate">
                            {tpl.name}
                          </div>
                          <div className="text-[11px] text-[#666666]">{tpl.category}</div>
                        </div>
                      </div>
                    </button>
                  ))}
                </div>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* Share Modal */}
      {shareOpen && activeArticle && (
        <WorkspaceShareModal
          token={token}
          resourceType="page"
          resourceId={activeArticle.id}
          title={activeArticle.title || '無題の記事'}
          shareEnabled={activeArticle.shareEnabled}
          shareToken={activeArticle.shareToken}
          busy={shareBusy}
          onClose={() => setShareOpen(false)}
          onToggleEnabled={(enabled) =>
            handleShareUpdate({ shareEnabled: enabled }).catch(() => undefined)
          }
          onRegenerate={() =>
            handleShareUpdate({ regenerateShareToken: true }).catch(() => undefined)
          }
          onUpdateCustomSlug={(slug) => handleShareUpdate({ customShareToken: slug })}
        />
      )}

      {toast && (
        <div className="fixed bottom-4 left-1/2 -translate-x-1/2 z-50 px-4 py-2 rounded-[3px] bg-[#1A2B24] text-white text-[12.5px] font-semibold shadow-lg no-print">
          {toast}
        </div>
      )}
    </div>
  );
}
