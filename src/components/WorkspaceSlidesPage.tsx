import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowDown,
  ArrowUp,
  ChevronLeft,
  ChevronRight,
  Copy,
  Play,
  Plus,
  Presentation,
  Printer,
  Save,
  Search,
  Share2,
  Star,
  Trash2,
  X,
} from 'lucide-react';
import { WorkspaceShareModal } from './WorkspaceShareModal';
import { workspaceApi } from '../lib/workspaceApi';
import type {
  SlideDeckContentData,
  SlideItem,
  WorkspaceDocumentRecord,
  WorkspaceDocumentSummary,
} from '../types/workspace';

export type SlideThemeKey = SlideDeckContentData['theme'];

export const SLIDE_THEMES: Record<
  SlideThemeKey,
  {
    label: string;
    bg: string;
    fg: string;
    sub: string;
    accent: string;
    border: string;
  }
> = {
  forest: {
    label: 'フォレスト',
    bg: '#F7FAF8',
    fg: '#12261E',
    sub: '#486256',
    accent: '#1E5B43',
    border: '#C6D6CE',
  },
  navy: {
    label: 'ネイビー',
    bg: '#0F2537',
    fg: '#FFFFFF',
    sub: '#B8CBD9',
    accent: '#5CA9E6',
    border: '#25445D',
  },
  slate: {
    label: 'スレート',
    bg: '#F4F6F8',
    fg: '#16202A',
    sub: '#52606D',
    accent: '#334E68',
    border: '#CBD2D9',
  },
  paper: {
    label: 'ペーパー',
    bg: '#FFFFFF',
    fg: '#171717',
    sub: '#595959',
    accent: '#2F6F4E',
    border: '#DEDEDE',
  },
  charcoal: {
    label: 'チャコール',
    bg: '#1E2124',
    fg: '#F5F7FA',
    sub: '#AEB6BF',
    accent: '#6CC4A1',
    border: '#343A40',
  },
};

export function SlideCanvas({
  slide,
  themeKey,
  pageNumber,
  totalPages,
  compact = false,
}: {
  slide: SlideItem;
  themeKey: SlideThemeKey;
  pageNumber?: number;
  totalPages?: number;
  compact?: boolean;
}) {
  const th = SLIDE_THEMES[themeKey] ?? SLIDE_THEMES.forest;
  const bullets = (slide.body || '')
    .split('\n')
    .map((l) => l.trim())
    .filter(Boolean);
  const bulletsRight = (slide.bodyRight || '')
    .split('\n')
    .map((l) => l.trim())
    .filter(Boolean);

  return (
    <div
      style={{
        backgroundColor: th.bg,
        color: th.fg,
        borderColor: th.border,
      }}
      className={`aspect-video w-full border relative overflow-hidden flex flex-col justify-between ${
        compact ? 'p-2.5 text-[7px] rounded-[2px]' : 'p-[6%] rounded-[3px]'
      }`}
    >
      {/* Subtle Top Accent Bar */}
      <div
        style={{ backgroundColor: th.accent }}
        className={`absolute top-0 left-0 right-0 ${compact ? 'h-[2px]' : 'h-[6px]'}`}
        aria-hidden="true"
      />

      {slide.layout === 'title' ? (
        <div className="flex-1 flex flex-col justify-center items-start gap-[0.6em]">
          <div
            style={{ backgroundColor: th.accent }}
            className={compact ? 'w-5 h-[2px]' : 'w-12 h-1'}
            aria-hidden="true"
          />
          <h2
            className={`font-bold leading-tight tracking-tight break-words w-full ${
              compact ? 'text-[9px] line-clamp-2' : 'text-[clamp(18px,3.6vw,44px)]'
            }`}
          >
            {slide.title || 'タイトル'}
          </h2>
          {slide.subtitle && (
            <p
              style={{ color: th.sub }}
              className={`leading-snug break-words w-full ${
                compact ? 'text-[6px] line-clamp-2' : 'text-[clamp(11px,1.7vw,22px)]'
              }`}
            >
              {slide.subtitle}
            </p>
          )}
        </div>
      ) : slide.layout === 'two-column' ? (
        <div className="flex-1 flex flex-col min-h-0">
          <h2
            className={`font-bold leading-tight pb-[0.35em] mb-[0.55em] border-b break-words ${
              compact ? 'text-[8px] line-clamp-1' : 'text-[clamp(15px,2.5vw,30px)]'
            }`}
            style={{ borderColor: th.border }}
          >
            {slide.title || '見出し'}
          </h2>
          <div className={`flex-1 grid grid-cols-2 min-h-0 ${compact ? 'gap-2' : 'gap-[5%]'}`}>
            <ul className={compact ? 'space-y-0.5' : 'space-y-2.5'}>
              {bullets.map((line, i) => (
                <li
                  key={i}
                  className={`flex items-start gap-[0.5em] leading-snug break-words ${
                    compact ? 'text-[5.5px] line-clamp-1' : 'text-[clamp(10px,1.35vw,18px)]'
                  }`}
                >
                  <span
                    style={{ backgroundColor: th.accent }}
                    className={`rounded-full shrink-0 ${compact ? 'w-1 h-1 mt-1' : 'w-1.5 h-1.5 mt-[0.45em]'}`}
                  />
                  <span>{line.replace(/^[-・•*]\s*/, '')}</span>
                </li>
              ))}
            </ul>
            <ul className={compact ? 'space-y-0.5' : 'space-y-2.5'}>
              {bulletsRight.map((line, i) => (
                <li
                  key={i}
                  className={`flex items-start gap-[0.5em] leading-snug break-words ${
                    compact ? 'text-[5.5px] line-clamp-1' : 'text-[clamp(10px,1.35vw,18px)]'
                  }`}
                >
                  <span
                    style={{ backgroundColor: th.accent }}
                    className={`rounded-full shrink-0 ${compact ? 'w-1 h-1 mt-1' : 'w-1.5 h-1.5 mt-[0.45em]'}`}
                  />
                  <span>{line.replace(/^[-・•*]\s*/, '')}</span>
                </li>
              ))}
            </ul>
          </div>
        </div>
      ) : slide.layout === 'blank' ? (
        <div className="flex-1 flex flex-col justify-center min-h-0">
          {slide.title && (
            <h2
              className={`font-bold mb-[0.4em] break-words ${
                compact ? 'text-[8px] line-clamp-1' : 'text-[clamp(14px,2.2vw,28px)]'
              }`}
            >
              {slide.title}
            </h2>
          )}
          <div
            className={`whitespace-pre-wrap leading-relaxed break-words ${
              compact ? 'text-[5.5px] line-clamp-4' : 'text-[clamp(10px,1.4vw,19px)]'
            }`}
          >
            {slide.body}
          </div>
        </div>
      ) : (
        <div className="flex-1 flex flex-col min-h-0">
          <h2
            className={`font-bold leading-tight pb-[0.35em] mb-[0.55em] border-b break-words ${
              compact ? 'text-[8px] line-clamp-1' : 'text-[clamp(15px,2.5vw,30px)]'
            }`}
            style={{ borderColor: th.border }}
          >
            {slide.title || '見出し'}
          </h2>
          {slide.subtitle && (
            <p
              style={{ color: th.sub }}
              className={`mb-[0.6em] break-words ${
                compact ? 'text-[5.5px] line-clamp-1' : 'text-[clamp(10px,1.25vw,16px)]'
              }`}
            >
              {slide.subtitle}
            </p>
          )}
          <ul className={`flex-1 min-h-0 ${compact ? 'space-y-0.5' : 'space-y-2.5'}`}>
            {bullets.map((line, i) => (
              <li
                key={i}
                className={`flex items-start gap-[0.55em] leading-snug break-words ${
                  compact ? 'text-[5.5px] line-clamp-1' : 'text-[clamp(10px,1.45vw,19px)]'
                }`}
              >
                <span
                  style={{ backgroundColor: th.accent }}
                  className={`rounded-full shrink-0 ${compact ? 'w-1 h-1 mt-1' : 'w-2 h-2 mt-[0.42em]'}`}
                />
                <span>{line.replace(/^[-・•*]\s*/, '')}</span>
              </li>
            ))}
          </ul>
        </div>
      )}

      {!compact && pageNumber && totalPages && (
        <div
          style={{ color: th.sub }}
          className="text-right text-[clamp(9px,1vw,12px)] tabular-nums shrink-0 pt-2"
        >
          {pageNumber} / {totalPages}
        </div>
      )}
    </div>
  );
}

interface WorkspaceSlidesPageProps {
  token: string | null;
}

function makeSlide(layout: SlideItem['layout'] = 'bullets'): SlideItem {
  return {
    id: `sl-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
    layout,
    title: layout === 'title' ? 'プレゼンテーションタイトル' : 'スライド見出し',
    subtitle: layout === 'title' ? 'サブタイトル・日付・発表者名' : '',
    body: layout === 'title' ? '' : '要点1\n要点2\n要点3',
    bodyRight: layout === 'two-column' ? '右カラムの要点1\n右カラムの要点2' : '',
    notes: '',
  };
}

function defaultDeck(): SlideDeckContentData {
  return {
    theme: 'forest',
    slides: [makeSlide('title'), makeSlide('bullets')],
  };
}

export function parseSlideDeck(json: string): SlideDeckContentData {
  try {
    const parsed = JSON.parse(json) as Partial<SlideDeckContentData>;
    const theme: SlideThemeKey =
      parsed.theme && parsed.theme in SLIDE_THEMES ? parsed.theme : 'forest';
    const slides =
      Array.isArray(parsed.slides) && parsed.slides.length > 0
        ? parsed.slides
        : [makeSlide('title')];
    return { theme, slides };
  } catch {
    return defaultDeck();
  }
}

function formatShortDate(iso: string): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '';
  return `${d.getMonth() + 1}/${d.getDate()} ${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
}

export function WorkspaceSlidesPage({ token }: WorkspaceSlidesPageProps) {
  const [decks, setDecks] = useState<WorkspaceDocumentSummary[]>([]);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [activeDoc, setActiveDoc] = useState<WorkspaceDocumentRecord | null>(null);
  const [title, setTitle] = useState('');
  const [deck, setDeck] = useState<SlideDeckContentData>(defaultDeck());
  const [slideIdx, setSlideIdx] = useState(0);
  const [search, setSearch] = useState('');
  const [loadingList, setLoadingList] = useState(true);
  const [loadingDoc, setLoadingDoc] = useState(false);
  const [saving, setSaving] = useState(false);
  const [dirty, setDirty] = useState(false);
  const [statusMsg, setStatusMsg] = useState<string | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [mobileShowEditor, setMobileShowEditor] = useState(false);
  const [presenting, setPresenting] = useState(false);
  const [shareOpen, setShareOpen] = useState(false);
  const [shareBusy, setShareBusy] = useState(false);
  const [deleteConfirmId, setDeleteConfirmId] = useState<string | null>(null);

  const autosaveTimerRef = useRef<number | null>(null);

  const loadList = useCallback(async () => {
    setLoadingList(true);
    try {
      const res = await workspaceApi.listDocuments(token, 'slide');
      setDecks(res.documents || []);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'スライド一覧の読み込みに失敗しました。');
    } finally {
      setLoadingList(false);
    }
  }, [token]);

  useEffect(() => {
    void loadList();
  }, [loadList]);

  useEffect(() => {
    if (!presenting) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setPresenting(false);
      } else if (e.key === 'ArrowRight' || e.key === ' ') {
        e.preventDefault();
        setSlideIdx((prev) => Math.min(deck.slides.length - 1, prev + 1));
      } else if (e.key === 'ArrowLeft') {
        e.preventDefault();
        setSlideIdx((prev) => Math.max(0, prev - 1));
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [presenting, deck.slides.length]);

  const openDeck = useCallback(
    async (id: string) => {
      setLoadingDoc(true);
      setErrorMsg(null);
      setStatusMsg(null);
      setMobileShowEditor(true);
      try {
        const res = await workspaceApi.getDocument(token, id);
        setSelectedId(res.document.id);
        setActiveDoc(res.document);
        setTitle(res.document.title);
        setDeck(parseSlideDeck(res.document.contentJson));
        setSlideIdx(0);
        setDirty(false);
      } catch (err) {
        setErrorMsg(err instanceof Error ? err.message : 'スライドの読み込みに失敗しました。');
      } finally {
        setLoadingDoc(false);
      }
    },
    [token]
  );

  const saveDeck = useCallback(
    async (deckOverride?: SlideDeckContentData, titleOverride?: string, silent = false) => {
      if (!activeDoc) return;
      const payloadDeck = deckOverride ?? deck;
      const nextTitle = (titleOverride ?? title).trim() || '無題のスライド';
      setSaving(true);
      if (!silent) setErrorMsg(null);
      try {
        const res = await workspaceApi.updateDocument(token, activeDoc.id, {
          title: nextTitle,
          contentJson: JSON.stringify(payloadDeck),
        });
        setActiveDoc(res.document);
        setDirty(false);
        setDecks((prev) =>
          prev.map((d) =>
            d.id === res.document.id
              ? {
                  ...d,
                  title: res.document.title,
                  updatedAt: res.document.updatedAt,
                  shareEnabled: res.document.shareEnabled,
                  shareToken: res.document.shareToken,
                  isStarred: res.document.isStarred,
                }
              : d
          )
        );
        if (!silent) {
          setStatusMsg('保存しました');
          window.setTimeout(() => setStatusMsg(null), 1800);
        }
      } catch (err) {
        setErrorMsg(err instanceof Error ? err.message : '保存に失敗しました。');
      } finally {
        setSaving(false);
      }
    },
    [token, activeDoc, deck, title]
  );

  const scheduleAutosave = useCallback(
    (nextDeck: SlideDeckContentData, nextTitle: string) => {
      setDirty(true);
      if (autosaveTimerRef.current) window.clearTimeout(autosaveTimerRef.current);
      autosaveTimerRef.current = window.setTimeout(() => {
        void saveDeck(nextDeck, nextTitle, true);
      }, 1500);
    },
    [saveDeck]
  );

  useEffect(() => {
    return () => {
      if (autosaveTimerRef.current) window.clearTimeout(autosaveTimerRef.current);
    };
  }, []);

  const handleCreate = async () => {
    setErrorMsg(null);
    const initial = defaultDeck();
    try {
      const res = await workspaceApi.createDocument(token, {
        docType: 'slide',
        title: '無題のスライド',
        contentJson: JSON.stringify(initial),
      });
      const created = res.document;
      setDecks((prev) => [
        {
          id: created.id,
          docType: created.docType,
          title: created.title,
          isStarred: created.isStarred,
          shareToken: created.shareToken,
          shareEnabled: created.shareEnabled,
          createdAt: created.createdAt,
          updatedAt: created.updatedAt,
        },
        ...prev,
      ]);
      setSelectedId(created.id);
      setActiveDoc(created);
      setTitle(created.title);
      setDeck(initial);
      setSlideIdx(0);
      setDirty(false);
      setMobileShowEditor(true);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : '新規作成に失敗しました。');
    }
  };

  const handleToggleStar = async (doc: WorkspaceDocumentSummary) => {
    try {
      const res = await workspaceApi.updateDocument(token, doc.id, { isStarred: !doc.isStarred });
      setDecks((prev) => prev.map((d) => (d.id === doc.id ? { ...d, isStarred: res.document.isStarred } : d)));
    } catch {
      // ignore
    }
  };

  const handleDeleteDeck = async (id: string) => {
    try {
      await workspaceApi.deleteDocument(token, id);
      setDecks((prev) => prev.filter((d) => d.id !== id));
      setDeleteConfirmId(null);
      if (activeDoc?.id === id) {
        setActiveDoc(null);
        setSelectedId(null);
        setMobileShowEditor(false);
      }
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : '削除に失敗しました。');
    }
  };

  const currentSlide = deck.slides[slideIdx] ?? deck.slides[0];

  const updateDeck = (updater: (prev: SlideDeckContentData) => SlideDeckContentData) => {
    setDeck((prev) => {
      const next = updater(prev);
      scheduleAutosave(next, title);
      return next;
    });
  };

  const updateSlideField = <K extends keyof SlideItem>(field: K, value: SlideItem[K]) => {
    updateDeck((prev) => ({
      ...prev,
      slides: prev.slides.map((s, i) => (i === slideIdx ? { ...s, [field]: value } : s)),
    }));
  };

  const addSlide = () => {
    const newSl = makeSlide('bullets');
    updateDeck((prev) => {
      const nextSlides = [...prev.slides];
      nextSlides.splice(slideIdx + 1, 0, newSl);
      return { ...prev, slides: nextSlides };
    });
    setSlideIdx((prev) => prev + 1);
  };

  const duplicateSlide = () => {
    if (!currentSlide) return;
    const copy: SlideItem = {
      ...currentSlide,
      id: `sl-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
    };
    updateDeck((prev) => {
      const nextSlides = [...prev.slides];
      nextSlides.splice(slideIdx + 1, 0, copy);
      return { ...prev, slides: nextSlides };
    });
    setSlideIdx((prev) => prev + 1);
  };

  const removeSlide = () => {
    if (deck.slides.length <= 1) return;
    updateDeck((prev) => ({
      ...prev,
      slides: prev.slides.filter((_, i) => i !== slideIdx),
    }));
    setSlideIdx((prev) => Math.max(0, prev - 1));
  };

  const moveSlide = (dir: -1 | 1) => {
    const target = slideIdx + dir;
    if (target < 0 || target >= deck.slides.length) return;
    updateDeck((prev) => {
      const nextSlides = [...prev.slides];
      const [moved] = nextSlides.splice(slideIdx, 1);
      nextSlides.splice(target, 0, moved);
      return { ...prev, slides: nextSlides };
    });
    setSlideIdx(target);
  };

  const filteredDecks = useMemo(() => {
    const q = search.trim().toLowerCase();
    const list = q ? decks.filter((d) => d.title.toLowerCase().includes(q)) : decks;
    return [...list].sort((a, b) => {
      if (a.isStarred !== b.isStarred) return a.isStarred ? -1 : 1;
      return (b.updatedAt || '').localeCompare(a.updatedAt || '');
    });
  }, [decks, search]);

  const handleToggleShare = async (enabled: boolean) => {
    if (!activeDoc) return;
    setShareBusy(true);
    try {
      const res = await workspaceApi.updateDocument(token, activeDoc.id, { shareEnabled: enabled });
      setActiveDoc(res.document);
      setDecks((prev) =>
        prev.map((d) =>
          d.id === res.document.id
            ? { ...d, shareEnabled: res.document.shareEnabled, shareToken: res.document.shareToken }
            : d
        )
      );
    } finally {
      setShareBusy(false);
    }
  };

  const handleRegenerateShare = async () => {
    if (!activeDoc) return;
    setShareBusy(true);
    try {
      const res = await workspaceApi.updateDocument(token, activeDoc.id, {
        shareEnabled: true,
        regenerateShareToken: true,
      });
      setActiveDoc(res.document);
      setDecks((prev) =>
        prev.map((d) =>
          d.id === res.document.id
            ? { ...d, shareEnabled: res.document.shareEnabled, shareToken: res.document.shareToken }
            : d
        )
      );
    } finally {
      setShareBusy(false);
    }
  };

  return (
    <div className="flex-1 flex min-h-0 bg-white print-reset-height">
      {/* Deck List */}
      <aside
        className={`${
          mobileShowEditor ? 'hidden md:flex' : 'flex'
        } w-full md:w-[260px] lg:w-[280px] shrink-0 flex-col border-r border-[#DCE3DF] bg-[#FBFDFC] no-print`}
      >
        <div className="p-3 border-b border-[#DCE3DF] space-y-2.5">
          <div className="flex items-center justify-between gap-2">
            <h1 className="text-[15px] font-bold text-[#111111] flex items-center gap-1.5">
              <Presentation className="w-4 h-4 text-[var(--brand)]" />
              スライド
            </h1>
            <button
              type="button"
              onClick={() => void handleCreate()}
              className="h-8 px-2.5 rounded-[3px] bg-[var(--brand)] hover:bg-[var(--brand-dark)] text-white text-[12px] font-bold inline-flex items-center gap-1 cursor-pointer"
            >
              <Plus className="w-3.5 h-3.5" />
              新規
            </button>
          </div>
          <div className="relative">
            <Search className="w-3.5 h-3.5 text-[#7A8781] absolute left-2.5 top-1/2 -translate-y-1/2 pointer-events-none" />
            <input
              type="search"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="タイトルで検索"
              className="w-full h-9 pl-8 pr-2.5 rounded-[3px] border border-[#C4D0CA] bg-white text-[12.5px] focus:outline-none focus:border-[var(--brand)]"
            />
          </div>
        </div>

        <div className="flex-1 overflow-y-auto divide-y divide-[#E7ECE9]">
          {loadingList ? (
            <div className="p-4 text-[12.5px] text-[#666666]">読み込み中...</div>
          ) : filteredDecks.length === 0 ? (
            <div className="p-5 text-center space-y-2">
              <p className="text-[12.5px] text-[#666666]">
                {search ? '一致するスライドはありません。' : 'まだスライドがありません。'}
              </p>
              {!search && (
                <button
                  type="button"
                  onClick={() => void handleCreate()}
                  className="h-8 px-3 rounded-[3px] border border-[var(--brand)] text-[var(--brand)] hover:bg-[var(--brand-tint)] text-[12px] font-bold cursor-pointer"
                >
                  最初のスライドを作成
                </button>
              )}
            </div>
          ) : (
            filteredDecks.map((doc) => {
              const active = doc.id === selectedId;
              return (
                <div
                  key={doc.id}
                  onClick={() => void openDeck(doc.id)}
                  className={`group px-3 py-2.5 flex items-start gap-2 cursor-pointer transition-colors ${
                    active ? 'bg-[var(--brand-tint)]' : 'hover:bg-[#F2F6F4]'
                  }`}
                >
                  <button
                    type="button"
                    aria-label={doc.isStarred ? 'スター解除' : 'スターを付ける'}
                    onClick={(e) => {
                      e.stopPropagation();
                      void handleToggleStar(doc);
                    }}
                    className={`mt-0.5 shrink-0 cursor-pointer ${
                      doc.isStarred ? 'text-amber-500' : 'text-[#BCC6C1] hover:text-amber-500'
                    }`}
                  >
                    <Star className="w-3.5 h-3.5" fill={doc.isStarred ? 'currentColor' : 'none'} />
                  </button>
                  <div className="flex-1 min-w-0">
                    <div className="text-[13px] font-semibold text-[#111111] truncate">
                      {doc.title || '無題のスライド'}
                    </div>
                    <div className="mt-0.5 flex items-center gap-2 text-[11px] text-[#666666] tabular-nums">
                      <span>{formatShortDate(doc.updatedAt)}</span>
                      {doc.shareEnabled && (
                        <span className="text-[var(--brand)] font-semibold">共有中</span>
                      )}
                    </div>
                  </div>
                  {deleteConfirmId === doc.id ? (
                    <div className="flex items-center gap-1 shrink-0" onClick={(e) => e.stopPropagation()}>
                      <button
                        type="button"
                        onClick={() => void handleDeleteDeck(doc.id)}
                        className="h-6 px-1.5 rounded-[2px] bg-[#C83232] text-white text-[10.5px] font-bold cursor-pointer"
                      >
                        削除
                      </button>
                      <button
                        type="button"
                        onClick={() => setDeleteConfirmId(null)}
                        className="h-6 px-1.5 rounded-[2px] border border-[#C4D0CA] bg-white text-[#333333] text-[10.5px] cursor-pointer"
                      >
                        戻す
                      </button>
                    </div>
                  ) : (
                    <button
                      type="button"
                      aria-label="削除"
                      onClick={(e) => {
                        e.stopPropagation();
                        setDeleteConfirmId(doc.id);
                      }}
                      className="p-1 rounded-full text-[#9AA6A0] hover:text-[#C83232] hover:bg-[#FDF2F2] opacity-100 md:opacity-0 md:group-hover:opacity-100 cursor-pointer shrink-0"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                    </button>
                  )}
                </div>
              );
            })
          )}
        </div>
      </aside>

      {/* Main Editor */}
      <section
        className={`${
          mobileShowEditor ? 'flex' : 'hidden md:flex'
        } flex-1 min-w-0 flex-col bg-white print-reset-height`}
      >
        {!activeDoc && !loadingDoc ? (
          <div className="flex-1 flex flex-col items-center justify-center p-6 text-center space-y-3 no-print">
            <div className="w-12 h-12 rounded-full bg-[var(--brand-tint)] text-[var(--brand)] flex items-center justify-center">
              <Presentation className="w-6 h-6" />
            </div>
            <div className="space-y-1">
              <p className="text-[15px] font-bold text-[#111111]">スライド</p>
              <p className="text-[12.5px] text-[#666666]">
                16:9のプレゼン資料作成・全画面発表・PDF印刷に対応しています。
              </p>
            </div>
            <button
              type="button"
              onClick={() => void handleCreate()}
              className="h-10 px-4 rounded-[3px] bg-[var(--brand)] hover:bg-[var(--brand-dark)] text-white text-[13px] font-bold inline-flex items-center gap-1.5 cursor-pointer"
            >
              <Plus className="w-4 h-4" />
              新規スライド作成
            </button>
          </div>
        ) : loadingDoc ? (
          <div className="flex-1 flex items-center justify-center p-6 text-[13px] text-[#666666]">
            読み込み中...
          </div>
        ) : activeDoc && currentSlide ? (
          <>
            {/* Top Bar */}
            <div className="shrink-0 px-3 sm:px-4 py-2 border-b border-[#DCE3DF] flex items-center gap-2 no-print">
              <button
                type="button"
                onClick={() => setMobileShowEditor(false)}
                aria-label="一覧に戻る"
                className="md:hidden h-9 w-9 rounded-full hover:bg-[#F2F6F4] inline-flex items-center justify-center text-[#222222] shrink-0 cursor-pointer"
              >
                <ChevronLeft className="w-5 h-5" />
              </button>
              <input
                type="text"
                value={title}
                onChange={(e) => {
                  const next = e.target.value;
                  setTitle(next);
                  scheduleAutosave(deck, next);
                }}
                aria-label="スライドタイトル"
                className="flex-1 min-w-0 h-9 px-2 rounded-[3px] border border-transparent hover:border-[#DCE3DF] focus:border-[var(--brand)] focus:outline-none text-[15px] font-bold text-[#111111]"
              />
              <span className="hidden lg:inline text-[11px] text-[#666666] whitespace-nowrap shrink-0">
                {saving ? '保存中...' : statusMsg || (dirty ? '未保存' : '保存済')}
              </span>
              <button
                type="button"
                onClick={() => setPresenting(true)}
                title="スライドショー開始"
                className="h-9 px-2.5 sm:px-3 rounded-[3px] border border-[var(--brand)] text-[var(--brand)] hover:bg-[var(--brand-tint)] text-[12px] font-bold inline-flex items-center gap-1 shrink-0 cursor-pointer"
              >
                <Play className="w-3.5 h-3.5" />
                <span className="hidden sm:inline">発表</span>
              </button>
              <button
                type="button"
                onClick={() => void saveDeck(undefined, undefined, false)}
                disabled={saving}
                className="h-9 px-2.5 sm:px-3 rounded-[3px] bg-[var(--brand)] hover:bg-[var(--brand-dark)] text-white text-[12px] font-bold inline-flex items-center gap-1 shrink-0 cursor-pointer disabled:opacity-60"
              >
                <Save className="w-3.5 h-3.5" />
                <span className="hidden sm:inline">保存</span>
              </button>
              <button
                type="button"
                onClick={() => window.print()}
                aria-label="印刷"
                title="全スライド印刷"
                className="h-9 w-9 rounded-full border border-[#C4D0CA] hover:bg-[#F5F8F6] text-[#222222] inline-flex items-center justify-center shrink-0 cursor-pointer"
              >
                <Printer className="w-4 h-4" />
              </button>
              <button
                type="button"
                onClick={() => setShareOpen(true)}
                aria-label="共有"
                title="共有"
                className={`h-9 w-9 rounded-full border inline-flex items-center justify-center shrink-0 cursor-pointer ${
                  activeDoc.shareEnabled
                    ? 'border-[var(--brand)] bg-[var(--brand-tint)] text-[var(--brand)]'
                    : 'border-[#C4D0CA] hover:bg-[#F5F8F6] text-[#222222]'
                }`}
              >
                <Share2 className="w-4 h-4" />
              </button>
            </div>

            {/* Slide Controls Bar */}
            <div className="shrink-0 px-3 py-1.5 border-b border-[#DCE3DF] bg-[#F7FAF8] flex items-center gap-2 overflow-x-auto no-print">
              <select
                aria-label="レイアウト"
                value={currentSlide.layout}
                onChange={(e) => updateSlideField('layout', e.target.value as SlideItem['layout'])}
                className="h-8 px-2 rounded-[3px] border border-[#C4D0CA] bg-white text-[12px] shrink-0 cursor-pointer"
              >
                <option value="title">表紙</option>
                <option value="bullets">見出し＋箇条書き</option>
                <option value="two-column">2カラム</option>
                <option value="blank">自由テキスト</option>
              </select>

              <select
                aria-label="テーマ"
                value={deck.theme}
                onChange={(e) =>
                  updateDeck((prev) => ({ ...prev, theme: e.target.value as SlideThemeKey }))
                }
                className="h-8 px-2 rounded-[3px] border border-[#C4D0CA] bg-white text-[12px] shrink-0 cursor-pointer"
              >
                {(Object.keys(SLIDE_THEMES) as SlideThemeKey[]).map((k) => (
                  <option key={k} value={k}>
                    テーマ: {SLIDE_THEMES[k].label}
                  </option>
                ))}
              </select>

              <span className="w-px h-5 bg-[#C4D0CA] shrink-0" aria-hidden="true" />

              <button
                type="button"
                onClick={addSlide}
                className="h-8 px-2.5 rounded-[3px] border border-[#C4D0CA] bg-white hover:bg-[#EEF2F0] text-[11.5px] font-semibold inline-flex items-center gap-1 shrink-0 cursor-pointer"
              >
                <Plus className="w-3.5 h-3.5" />
                スライド追加
              </button>
              <button
                type="button"
                onClick={duplicateSlide}
                aria-label="複製"
                title="現在のスライドを複製"
                className="h-8 w-8 rounded-[3px] border border-[#C4D0CA] bg-white hover:bg-[#EEF2F0] inline-flex items-center justify-center shrink-0 cursor-pointer"
              >
                <Copy className="w-3.5 h-3.5" />
              </button>
              <button
                type="button"
                onClick={() => moveSlide(-1)}
                disabled={slideIdx === 0}
                aria-label="上へ移動"
                className="h-8 w-8 rounded-[3px] border border-[#C4D0CA] bg-white hover:bg-[#EEF2F0] inline-flex items-center justify-center shrink-0 cursor-pointer disabled:opacity-40"
              >
                <ArrowUp className="w-3.5 h-3.5" />
              </button>
              <button
                type="button"
                onClick={() => moveSlide(1)}
                disabled={slideIdx >= deck.slides.length - 1}
                aria-label="下へ移動"
                className="h-8 w-8 rounded-[3px] border border-[#C4D0CA] bg-white hover:bg-[#EEF2F0] inline-flex items-center justify-center shrink-0 cursor-pointer disabled:opacity-40"
              >
                <ArrowDown className="w-3.5 h-3.5" />
              </button>
              <button
                type="button"
                onClick={removeSlide}
                disabled={deck.slides.length <= 1}
                aria-label="スライド削除"
                className="h-8 w-8 rounded-[3px] border border-[#C4D0CA] bg-white hover:bg-[#FDF2F2] text-[#C83232] inline-flex items-center justify-center shrink-0 cursor-pointer disabled:opacity-40"
              >
                <Trash2 className="w-3.5 h-3.5" />
              </button>
            </div>

            {errorMsg && (
              <div className="shrink-0 px-4 py-2 bg-[#FDF2F2] border-b border-[#E5B8B8] text-[12px] text-[#A82020] no-print">
                {errorMsg}
              </div>
            )}

            {/* Thumbnail Strip + Stage + Editor */}
            <div className="flex-1 min-h-0 flex flex-col lg:flex-row overflow-hidden no-print">
              {/* Thumbnails */}
              <div className="lg:w-[176px] shrink-0 border-b lg:border-b-0 lg:border-r border-[#DCE3DF] bg-[#F5F7F6] p-2.5 flex lg:flex-col gap-2.5 overflow-x-auto lg:overflow-y-auto">
                {deck.slides.map((sl, i) => (
                  <button
                    key={sl.id}
                    type="button"
                    onClick={() => setSlideIdx(i)}
                    className={`w-[132px] lg:w-full shrink-0 text-left space-y-1 cursor-pointer group`}
                  >
                    <div
                      className={`rounded-[3px] p-0.5 transition-colors ${
                        i === slideIdx
                          ? 'ring-2 ring-[var(--brand)] bg-white'
                          : 'hover:ring-1 hover:ring-[#9FB0A8]'
                      }`}
                    >
                      <SlideCanvas slide={sl} themeKey={deck.theme} compact />
                    </div>
                    <div className="text-[10.5px] font-semibold text-[#555555] tabular-nums pl-0.5">
                      {i + 1}枚目
                    </div>
                  </button>
                ))}
              </div>

              {/* Center Preview + Fields */}
              <div className="flex-1 min-w-0 overflow-y-auto bg-[#F0F3F1] p-3 sm:p-5 space-y-4">
                <div className="max-w-[780px] mx-auto shadow-[0_2px_10px_rgba(0,0,0,0.08)]">
                  <SlideCanvas
                    slide={currentSlide}
                    themeKey={deck.theme}
                    pageNumber={slideIdx + 1}
                    totalPages={deck.slides.length}
                  />
                </div>

                {/* Inline Content Editor */}
                <div className="max-w-[780px] mx-auto bg-white border border-[#C4D0CA] rounded-[3px] p-4 space-y-3">
                  <div>
                    <label className="block text-[11.5px] font-bold text-[#444444] mb-1">
                      タイトル / 見出し
                    </label>
                    <input
                      type="text"
                      value={currentSlide.title}
                      onChange={(e) => updateSlideField('title', e.target.value)}
                      className="w-full h-9 px-2.5 rounded-[3px] border border-[#C4D0CA] text-[13.5px] focus:outline-none focus:border-[var(--brand)]"
                    />
                  </div>

                  {(currentSlide.layout === 'title' || currentSlide.layout === 'bullets') && (
                    <div>
                      <label className="block text-[11.5px] font-bold text-[#444444] mb-1">
                        サブタイトル
                      </label>
                      <input
                        type="text"
                        value={currentSlide.subtitle}
                        onChange={(e) => updateSlideField('subtitle', e.target.value)}
                        className="w-full h-9 px-2.5 rounded-[3px] border border-[#C4D0CA] text-[13px] focus:outline-none focus:border-[var(--brand)]"
                      />
                    </div>
                  )}

                  {currentSlide.layout !== 'title' && (
                    <div
                      className={
                        currentSlide.layout === 'two-column' ? 'grid grid-cols-1 sm:grid-cols-2 gap-3' : ''
                      }
                    >
                      <div>
                        <label className="block text-[11.5px] font-bold text-[#444444] mb-1">
                          {currentSlide.layout === 'two-column'
                            ? '左カラム（改行で項目追加）'
                            : currentSlide.layout === 'blank'
                              ? '本文'
                              : '箇条書き本文（改行で項目追加）'}
                        </label>
                        <textarea
                          rows={5}
                          value={currentSlide.body}
                          onChange={(e) => updateSlideField('body', e.target.value)}
                          className="w-full p-2.5 rounded-[3px] border border-[#C4D0CA] text-[13px] leading-relaxed focus:outline-none focus:border-[var(--brand)] resize-y"
                        />
                      </div>
                      {currentSlide.layout === 'two-column' && (
                        <div>
                          <label className="block text-[11.5px] font-bold text-[#444444] mb-1">
                            右カラム（改行で項目追加）
                          </label>
                          <textarea
                            rows={5}
                            value={currentSlide.bodyRight || ''}
                            onChange={(e) => updateSlideField('bodyRight', e.target.value)}
                            className="w-full p-2.5 rounded-[3px] border border-[#C4D0CA] text-[13px] leading-relaxed focus:outline-none focus:border-[var(--brand)] resize-y"
                          />
                        </div>
                      )}
                    </div>
                  )}

                  <div>
                    <label className="block text-[11.5px] font-bold text-[#444444] mb-1">
                      発表者ノート（スライド上には表示されません）
                    </label>
                    <textarea
                      rows={2}
                      value={currentSlide.notes || ''}
                      onChange={(e) => updateSlideField('notes', e.target.value)}
                      className="w-full p-2 rounded-[3px] border border-[#DCE3DF] bg-[#FBFDFC] text-[12.5px] focus:outline-none focus:border-[var(--brand)] resize-y"
                    />
                  </div>
                </div>
              </div>
            </div>

            {/* Print All Slides */}
            <div className="hidden print:block bg-white space-y-6 p-4">
              {deck.slides.map((sl, i) => (
                <div key={sl.id} className="print-avoid-break" style={{ pageBreakAfter: 'always' }}>
                  <SlideCanvas
                    slide={sl}
                    themeKey={deck.theme}
                    pageNumber={i + 1}
                    totalPages={deck.slides.length}
                  />
                </div>
              ))}
            </div>
          </>
        ) : null}
      </section>

      {/* Fullscreen Presenter Overlay */}
      {presenting && currentSlide && (
        <div className="fixed inset-0 z-50 bg-[#0D1110] flex flex-col justify-between p-4 sm:p-8 no-print">
          <div className="flex items-center justify-between text-white/80 text-[12.5px]">
            <span className="truncate font-semibold">{title}</span>
            <button
              type="button"
              onClick={() => setPresenting(false)}
              className="h-9 px-3 rounded-full bg-white/15 hover:bg-white/25 text-white text-[12px] font-bold inline-flex items-center gap-1 cursor-pointer"
            >
              <X className="w-4 h-4" />
              終了
            </button>
          </div>
          <div
            className="flex-1 flex items-center justify-center my-4 min-h-0"
            onClick={() => setSlideIdx((prev) => Math.min(deck.slides.length - 1, prev + 1))}
          >
            <div className="w-full max-w-[1120px] shadow-2xl">
              <SlideCanvas
                slide={currentSlide}
                themeKey={deck.theme}
                pageNumber={slideIdx + 1}
                totalPages={deck.slides.length}
              />
            </div>
          </div>
          <div className="flex items-center justify-center gap-4 text-white">
            <button
              type="button"
              disabled={slideIdx === 0}
              onClick={() => setSlideIdx((prev) => Math.max(0, prev - 1))}
              className="h-10 w-10 rounded-full bg-white/15 hover:bg-white/25 inline-flex items-center justify-center disabled:opacity-30 cursor-pointer"
              aria-label="前のスライド"
            >
              <ChevronLeft className="w-5 h-5" />
            </button>
            <span className="text-[13px] font-bold tabular-nums">
              {slideIdx + 1} / {deck.slides.length}
            </span>
            <button
              type="button"
              disabled={slideIdx >= deck.slides.length - 1}
              onClick={() => setSlideIdx((prev) => Math.min(deck.slides.length - 1, prev + 1))}
              className="h-10 w-10 rounded-full bg-white/15 hover:bg-white/25 inline-flex items-center justify-center disabled:opacity-30 cursor-pointer"
              aria-label="次のスライド"
            >
              <ChevronRight className="w-5 h-5" />
            </button>
          </div>
        </div>
      )}

      {shareOpen && activeDoc && (
        <WorkspaceShareModal
          title={title || activeDoc.title}
          shareEnabled={activeDoc.shareEnabled}
          shareToken={activeDoc.shareToken}
          busy={shareBusy}
          onClose={() => setShareOpen(false)}
          onToggleEnabled={handleToggleShare}
          onRegenerate={handleRegenerateShare}
        />
      )}
    </div>
  );
}
