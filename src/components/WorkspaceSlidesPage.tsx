import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  AlignCenter,
  AlignLeft,
  AlignRight,
  ChevronLeft,
  ChevronRight,
  Copy,
  ImagePlus,
  Play,
  Plus,
  Presentation,
  Printer,
  Redo2,
  Save,
  Search,
  Share2,
  SlidersHorizontal,
  Star,
  StickyNote,
  Trash2,
  Undo2,
  Users,
  X,
} from 'lucide-react';
import { WorkspaceShareModal } from './WorkspaceShareModal';
import { workspaceApi } from '../lib/workspaceApi';
import type {
  SlideDeckContentData,
  SlideItem,
  SlideLayout,
  SlideThemeKey,
  WorkspaceDocumentRecord,
  WorkspaceDocumentSummary,
} from '../types/workspace';

export type { SlideThemeKey };

export const SLIDE_THEMES: Record<
  SlideThemeKey,
  { label: string; bg: string; fg: string; sub: string; accent: string; border: string }
> = {
  forest: { label: 'フォレスト', bg: '#F7FAF8', fg: '#12261E', sub: '#486256', accent: '#1E5B43', border: '#C6D6CE' },
  navy: { label: 'ネイビー', bg: '#0F2537', fg: '#FFFFFF', sub: '#B8CBD9', accent: '#5CA9E6', border: '#25445D' },
  slate: { label: 'スレート', bg: '#F4F6F8', fg: '#16202A', sub: '#52606D', accent: '#334E68', border: '#CBD2D9' },
  paper: { label: 'ペーパー', bg: '#FFFFFF', fg: '#171717', sub: '#595959', accent: '#2F6F4E', border: '#DEDEDE' },
  charcoal: { label: 'チャコール', bg: '#1E2124', fg: '#F5F7FA', sub: '#AEB6BF', accent: '#6CC4A1', border: '#343A40' },
  sand: { label: 'サンド', bg: '#FBF7F0', fg: '#2C241B', sub: '#6E5F4E', accent: '#A6633C', border: '#E4D8C8' },
  burgundy: { label: 'バーガンディ', bg: '#3B1620', fg: '#FFF6F8', sub: '#DFB8C2', accent: '#E88FA3', border: '#5A2835' },
  teal: { label: 'ティール', bg: '#0E2E33', fg: '#F0FAFA', sub: '#A9CFD3', accent: '#4FD1C5', border: '#1F4B52' },
};

const LAYOUT_OPTIONS: Array<{ value: SlideLayout; label: string }> = [
  { value: 'title', label: '表紙' },
  { value: 'section', label: 'セクション見出し' },
  { value: 'bullets', label: '見出し＋箇条書き' },
  { value: 'two-column', label: '2カラム' },
  { value: 'comparison', label: '比較カード' },
  { value: 'image-text', label: '画像＋テキスト' },
  { value: 'kpi', label: '重要数値（KPI）' },
  { value: 'blank', label: '自由テキスト' },
];

function isSafeImgDataUrl(raw: string | null | undefined): raw is string {
  if (!raw) return false;
  return /^data:image\/(png|jpe?g|webp|gif);base64,[A-Za-z0-9+/=]+$/i.test(raw);
}

function resizeImageToDataUrl(file: File, maxDim = 1200): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => {
      const img = new Image();
      img.onload = () => {
        let { width, height } = img;
        if (width > maxDim || height > maxDim) {
          const ratio = Math.min(maxDim / width, maxDim / height);
          width = Math.round(width * ratio);
          height = Math.round(height * ratio);
        }
        const canvas = document.createElement('canvas');
        canvas.width = width;
        canvas.height = height;
        const ctx = canvas.getContext('2d');
        if (!ctx) {
          reject(new Error('画像処理に失敗しました。'));
          return;
        }
        ctx.drawImage(img, 0, 0, width, height);
        resolve(canvas.toDataURL('image/jpeg', 0.85));
      };
      img.onerror = () => reject(new Error('画像を読み込めませんでした。'));
      img.src = typeof reader.result === 'string' ? reader.result : '';
    };
    reader.onerror = () => reject(new Error('読み込みに失敗しました。'));
    reader.readAsDataURL(file);
  });
}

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
  const bg = slide.bgOverride || th.bg;
  const alignClass =
    slide.textAlign === 'center'
      ? 'text-center items-center'
      : slide.textAlign === 'right'
        ? 'text-right items-end'
        : 'text-left items-start';
  const bullets = (slide.body || '')
    .split('\n')
    .map((l) => l.trim())
    .filter(Boolean);
  const bulletsRight = (slide.bodyRight || '')
    .split('\n')
    .map((l) => l.trim())
    .filter(Boolean);
  const scaleStyle =
    !compact && slide.fontScale && slide.fontScale !== 1
      ? { fontSize: `${slide.fontScale * 100}%` }
      : undefined;

  return (
    <div
      style={{ backgroundColor: bg, color: th.fg, borderColor: th.border, ...scaleStyle }}
      className={`aspect-video w-full border relative overflow-hidden flex flex-col justify-between ${
        compact ? 'p-2.5 text-[7px] rounded-[2px]' : 'p-[5.5%] rounded-[3px]'
      }`}
    >
      <div
        style={{ backgroundColor: th.accent }}
        className={`absolute top-0 left-0 right-0 ${compact ? 'h-[2px]' : 'h-[6px]'}`}
        aria-hidden="true"
      />

      {slide.layout === 'title' ? (
        <div className={`flex-1 flex flex-col justify-center gap-[0.6em] ${alignClass}`}>
          <div style={{ backgroundColor: th.accent }} className={compact ? 'w-5 h-[2px]' : 'w-14 h-1'} />
          <h2 className={`font-bold leading-tight tracking-tight break-words w-full ${compact ? 'text-[9px] line-clamp-2' : 'text-[clamp(18px,3.6vw,44px)]'}`}>
            {slide.title || 'タイトル'}
          </h2>
          {slide.subtitle && (
            <p style={{ color: th.sub }} className={`leading-snug break-words w-full ${compact ? 'text-[6px] line-clamp-2' : 'text-[clamp(11px,1.7vw,22px)]'}`}>
              {slide.subtitle}
            </p>
          )}
        </div>
      ) : slide.layout === 'section' ? (
        <div
          style={{ backgroundColor: th.accent }}
          className="flex-1 -m-[5.5%] p-[7%] flex flex-col justify-center text-white"
        >
          <div className={`flex flex-col gap-[0.5em] ${alignClass}`}>
            {slide.subtitle && (
              <div className={`uppercase tracking-[0.2em] opacity-80 ${compact ? 'text-[5px]' : 'text-[clamp(10px,1.2vw,15px)]'}`}>
                {slide.subtitle}
              </div>
            )}
            <h2 className={`font-bold leading-tight break-words ${compact ? 'text-[9px] line-clamp-2' : 'text-[clamp(20px,3.5vw,42px)]'}`}>
              {slide.title || 'セクション見出し'}
            </h2>
          </div>
        </div>
      ) : slide.layout === 'kpi' ? (
        <div className="flex-1 flex flex-col justify-center min-h-0">
          <div className={`flex flex-col gap-2 ${alignClass}`}>
            <h2 className={`font-bold break-words ${compact ? 'text-[7px] line-clamp-1' : 'text-[clamp(14px,2vw,24px)]'}`} style={{ color: th.sub }}>
              {slide.title || '主要指標'}
            </h2>
            <div style={{ color: th.accent }} className={`font-bold tabular-nums leading-none ${compact ? 'text-[16px]' : 'text-[clamp(34px,7vw,84px)]'}`}>
              {slide.kpiValue || '128%'}
            </div>
            <div className={`font-semibold break-words ${compact ? 'text-[6px]' : 'text-[clamp(12px,1.8vw,22px)]'}`}>
              {slide.kpiLabel || slide.subtitle || '前年同期比の成長率'}
            </div>
            {slide.body && (
              <p style={{ color: th.sub }} className={`whitespace-pre-wrap max-w-[85%] ${compact ? 'text-[5px] line-clamp-2' : 'text-[clamp(10px,1.3vw,16px)]'}`}>
                {slide.body}
              </p>
            )}
          </div>
        </div>
      ) : slide.layout === 'image-text' ? (
        <div className="flex-1 flex flex-col min-h-0">
          <h2 className={`font-bold pb-[0.3em] mb-[0.5em] border-b break-words ${compact ? 'text-[8px] line-clamp-1' : 'text-[clamp(15px,2.4vw,28px)]'}`} style={{ borderColor: th.border }}>
            {slide.title || '見出し'}
          </h2>
          <div className={`flex-1 grid grid-cols-2 min-h-0 items-center ${compact ? 'gap-2' : 'gap-[5%]'}`}>
            <div className="h-full min-h-0 flex items-center justify-center rounded-[2px] overflow-hidden border" style={{ borderColor: th.border }}>
              {isSafeImgDataUrl(slide.imageUrl) ? (
                <img src={slide.imageUrl} alt={slide.title || 'スライド画像'} className="w-full h-full object-contain" />
              ) : (
                <span style={{ color: th.sub }} className={compact ? 'text-[5px]' : 'text-[12px]'}>画像エリア</span>
              )}
            </div>
            <ul className={compact ? 'space-y-0.5' : 'space-y-2.5'}>
              {bullets.map((line, i) => (
                <li key={i} className={`flex items-start gap-[0.5em] leading-snug ${compact ? 'text-[5.5px] line-clamp-1' : 'text-[clamp(10px,1.35vw,18px)]'}`}>
                  <span style={{ backgroundColor: th.accent }} className={`rounded-full shrink-0 ${compact ? 'w-1 h-1 mt-1' : 'w-1.5 h-1.5 mt-[0.45em]'}`} />
                  <span>{line.replace(/^[-・•*]\s*/, '')}</span>
                </li>
              ))}
            </ul>
          </div>
        </div>
      ) : slide.layout === 'comparison' ? (
        <div className="flex-1 flex flex-col min-h-0">
          <h2 className={`font-bold pb-[0.3em] mb-[0.5em] border-b break-words ${compact ? 'text-[8px] line-clamp-1' : 'text-[clamp(15px,2.4vw,28px)]'}`} style={{ borderColor: th.border }}>
            {slide.title || '比較'}
          </h2>
          <div className={`flex-1 grid grid-cols-2 min-h-0 ${compact ? 'gap-1.5' : 'gap-[4%]'}`}>
            <div style={{ borderColor: th.border }} className={`border rounded-[3px] flex flex-col ${compact ? 'p-1' : 'p-4'}`}>
              <div style={{ color: th.sub }} className={`font-bold mb-1 ${compact ? 'text-[5.5px]' : 'text-[clamp(10px,1.2vw,15px)]'}`}>
                {slide.subtitle || '従来 / 案A'}
              </div>
              <ul className={compact ? 'space-y-0.5' : 'space-y-2'}>
                {bullets.map((line, i) => (
                  <li key={i} className={compact ? 'text-[5px] line-clamp-1' : 'text-[clamp(10px,1.25vw,16px)]'}>
                    ・{line.replace(/^[-・•*]\s*/, '')}
                  </li>
                ))}
              </ul>
            </div>
            <div style={{ borderColor: th.accent }} className={`border-2 rounded-[3px] flex flex-col ${compact ? 'p-1' : 'p-4'}`}>
              <div style={{ color: th.accent }} className={`font-bold mb-1 ${compact ? 'text-[5.5px]' : 'text-[clamp(10px,1.2vw,15px)]'}`}>
                {slide.kpiLabel || '提案 / 案B'}
              </div>
              <ul className={compact ? 'space-y-0.5' : 'space-y-2'}>
                {bulletsRight.map((line, i) => (
                  <li key={i} className={compact ? 'text-[5px] line-clamp-1' : 'text-[clamp(10px,1.25vw,16px)]'}>
                    ・{line.replace(/^[-・•*]\s*/, '')}
                  </li>
                ))}
              </ul>
            </div>
          </div>
        </div>
      ) : slide.layout === 'two-column' ? (
        <div className="flex-1 flex flex-col min-h-0">
          <h2 className={`font-bold pb-[0.35em] mb-[0.55em] border-b break-words ${compact ? 'text-[8px] line-clamp-1' : 'text-[clamp(15px,2.5vw,30px)]'}`} style={{ borderColor: th.border }}>
            {slide.title || '見出し'}
          </h2>
          <div className={`flex-1 grid grid-cols-2 min-h-0 ${compact ? 'gap-2' : 'gap-[5%]'}`}>
            <ul className={compact ? 'space-y-0.5' : 'space-y-2.5'}>
              {bullets.map((line, i) => (
                <li key={i} className={`flex items-start gap-[0.5em] leading-snug ${compact ? 'text-[5.5px] line-clamp-1' : 'text-[clamp(10px,1.35vw,18px)]'}`}>
                  <span style={{ backgroundColor: th.accent }} className={`rounded-full shrink-0 ${compact ? 'w-1 h-1 mt-1' : 'w-1.5 h-1.5 mt-[0.45em]'}`} />
                  <span>{line.replace(/^[-・•*]\s*/, '')}</span>
                </li>
              ))}
            </ul>
            <ul className={compact ? 'space-y-0.5' : 'space-y-2.5'}>
              {bulletsRight.map((line, i) => (
                <li key={i} className={`flex items-start gap-[0.5em] leading-snug ${compact ? 'text-[5.5px] line-clamp-1' : 'text-[clamp(10px,1.35vw,18px)]'}`}>
                  <span style={{ backgroundColor: th.accent }} className={`rounded-full shrink-0 ${compact ? 'w-1 h-1 mt-1' : 'w-1.5 h-1.5 mt-[0.45em]'}`} />
                  <span>{line.replace(/^[-・•*]\s*/, '')}</span>
                </li>
              ))}
            </ul>
          </div>
        </div>
      ) : slide.layout === 'blank' ? (
        <div className={`flex-1 flex flex-col justify-center min-h-0 ${alignClass}`}>
          {slide.title && (
            <h2 className={`font-bold mb-[0.4em] break-words w-full ${compact ? 'text-[8px] line-clamp-1' : 'text-[clamp(14px,2.2vw,28px)]'}`}>
              {slide.title}
            </h2>
          )}
          <div className={`whitespace-pre-wrap leading-relaxed break-words w-full ${compact ? 'text-[5.5px] line-clamp-4' : 'text-[clamp(10px,1.4vw,19px)]'}`}>
            {slide.body}
          </div>
        </div>
      ) : (
        <div className="flex-1 flex flex-col min-h-0">
          <h2 className={`font-bold pb-[0.35em] mb-[0.55em] border-b break-words ${compact ? 'text-[8px] line-clamp-1' : 'text-[clamp(15px,2.5vw,30px)]'}`} style={{ borderColor: th.border }}>
            {slide.title || '見出し'}
          </h2>
          {slide.subtitle && (
            <p style={{ color: th.sub }} className={`mb-[0.6em] break-words ${compact ? 'text-[5.5px] line-clamp-1' : 'text-[clamp(10px,1.25vw,16px)]'}`}>
              {slide.subtitle}
            </p>
          )}
          <ul className={`flex-1 min-h-0 ${compact ? 'space-y-0.5' : 'space-y-2.5'}`}>
            {bullets.map((line, i) => (
              <li key={i} className={`flex items-start gap-[0.55em] leading-snug ${compact ? 'text-[5.5px] line-clamp-1' : 'text-[clamp(10px,1.45vw,19px)]'}`}>
                <span style={{ backgroundColor: th.accent }} className={`rounded-full shrink-0 ${compact ? 'w-1 h-1 mt-1' : 'w-2 h-2 mt-[0.42em]'}`} />
                <span>{line.replace(/^[-・•*]\s*/, '')}</span>
              </li>
            ))}
          </ul>
        </div>
      )}

      {!compact && pageNumber && totalPages && (
        <div style={{ color: th.sub }} className="text-right text-[clamp(9px,1vw,12px)] tabular-nums shrink-0 pt-2">
          {pageNumber} / {totalPages}
        </div>
      )}
    </div>
  );
}

function makeSlide(layout: SlideLayout = 'bullets'): SlideItem {
  return {
    id: `sl-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
    layout,
    title: layout === 'title' ? 'プレゼンテーションタイトル' : 'スライド見出し',
    subtitle: layout === 'title' ? 'サブタイトル・日付・発表者名' : '',
    body: layout === 'title' ? '' : '要点1\n要点2\n要点3',
    bodyRight: layout === 'two-column' || layout === 'comparison' ? '右カラムの要点1\n右カラムの要点2' : '',
    kpiValue: layout === 'kpi' ? '128%' : '',
    kpiLabel: layout === 'kpi' ? '前年同期比' : '',
    imageUrl: null,
    bgOverride: '',
    textAlign: 'left',
    fontScale: 1,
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

function formatTimer(sec: number): string {
  const m = Math.floor(sec / 60);
  const s = sec % 60;
  return `${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`;
}

export function WorkspaceSlidesPage({ token }: { token: string | null }) {
  const [decks, setDecks] = useState<WorkspaceDocumentSummary[]>([]);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [activeDoc, setActiveDoc] = useState<WorkspaceDocumentRecord | null>(null);
  const [title, setTitle] = useState('');
  const [deck, setDeck] = useState<SlideDeckContentData>(defaultDeck());
  const [slideIdx, setSlideIdx] = useState(0);
  const [dragIdx, setDragIdx] = useState<number | null>(null);
  const [undoStack, setUndoStack] = useState<SlideDeckContentData[]>([]);
  const [redoStack, setRedoStack] = useState<SlideDeckContentData[]>([]);

  const [search, setSearch] = useState('');
  const [loadingList, setLoadingList] = useState(true);
  const [loadingDoc, setLoadingDoc] = useState(false);
  const [saving, setSaving] = useState(false);
  const [dirty, setDirty] = useState(false);
  const [statusMsg, setStatusMsg] = useState<string | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [mobileShowEditor, setMobileShowEditor] = useState(false);
  const [inspectorOpen, setInspectorOpen] = useState(true);
  const [notesOpen, setNotesOpen] = useState(true);

  const [presenting, setPresenting] = useState(false);
  const [showPresenterNotes, setShowPresenterNotes] = useState(false);
  const [elapsedSec, setElapsedSec] = useState(0);

  const [shareOpen, setShareOpen] = useState(false);
  const [shareBusy, setShareBusy] = useState(false);
  const [deleteConfirmId, setDeleteConfirmId] = useState<string | null>(null);

  const autosaveTimerRef = useRef<number | null>(null);
  const imageInputRef = useRef<HTMLInputElement | null>(null);
  const isReadOnly = activeDoc?.myAccess === 'viewer';

  const loadList = useCallback(async () => {
    setLoadingList(true);
    try {
      const res = await workspaceApi.listDocuments(token, 'slide');
      setDecks(res.documents || []);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : '読み込みに失敗しました。');
    } finally {
      setLoadingList(false);
    }
  }, [token]);

  useEffect(() => {
    void loadList();
  }, [loadList]);

  useEffect(() => {
    if (!presenting) {
      setElapsedSec(0);
      return;
    }
    const timer = window.setInterval(() => setElapsedSec((s) => s + 1), 1000);
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setPresenting(false);
      else if (e.key === 'ArrowRight' || e.key === ' ') {
        e.preventDefault();
        setSlideIdx((prev) => Math.min(deck.slides.length - 1, prev + 1));
      } else if (e.key === 'ArrowLeft') {
        e.preventDefault();
        setSlideIdx((prev) => Math.max(0, prev - 1));
      } else if (e.key.toLowerCase() === 'n') {
        setShowPresenterNotes((v) => !v);
      }
    };
    window.addEventListener('keydown', onKey);
    return () => {
      window.clearInterval(timer);
      window.removeEventListener('keydown', onKey);
    };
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
        setUndoStack([]);
        setRedoStack([]);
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
      if (!activeDoc || isReadOnly) return;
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
    [token, activeDoc, deck, title, isReadOnly]
  );

  const scheduleAutosave = useCallback(
    (nextDeck: SlideDeckContentData, nextTitle = title) => {
      if (isReadOnly) return;
      setDirty(true);
      if (autosaveTimerRef.current) window.clearTimeout(autosaveTimerRef.current);
      autosaveTimerRef.current = window.setTimeout(() => {
        void saveDeck(nextDeck, nextTitle, true);
      }, 1500);
    },
    [saveDeck, title, isReadOnly]
  );

  const updateDeck = useCallback(
    (updater: (prev: SlideDeckContentData) => SlideDeckContentData, pushUndo = true) => {
      if (isReadOnly) return;
      setDeck((prev) => {
        if (pushUndo) {
          setUndoStack((u) => [...u.slice(-24), structuredClone(prev)]);
          setRedoStack([]);
        }
        const next = updater(prev);
        scheduleAutosave(next);
        return next;
      });
    },
    [isReadOnly, scheduleAutosave]
  );

  const currentSlide = deck.slides[slideIdx] ?? deck.slides[0];

  const updateSlideField = <K extends keyof SlideItem>(field: K, value: SlideItem[K], pushUndo = false) => {
    updateDeck(
      (prev) => ({
        ...prev,
        slides: prev.slides.map((s, i) => (i === slideIdx ? { ...s, [field]: value } : s)),
      }),
      pushUndo
    );
  };

  const addSlide = useCallback(() => {
    if (isReadOnly) return;
    const newSl = makeSlide('bullets');
    updateDeck((prev) => {
      const nextSlides = [...prev.slides];
      nextSlides.splice(slideIdx + 1, 0, newSl);
      return { ...prev, slides: nextSlides };
    }, true);
    setSlideIdx((p) => p + 1);
  }, [isReadOnly, slideIdx, updateDeck]);

  const duplicateSlide = useCallback(() => {
    if (isReadOnly || !currentSlide) return;
    const copy: SlideItem = {
      ...structuredClone(currentSlide),
      id: `sl-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
    };
    updateDeck((prev) => {
      const nextSlides = [...prev.slides];
      nextSlides.splice(slideIdx + 1, 0, copy);
      return { ...prev, slides: nextSlides };
    }, true);
    setSlideIdx((p) => p + 1);
  }, [isReadOnly, currentSlide, slideIdx, updateDeck]);

  const removeSlide = () => {
    if (isReadOnly || deck.slides.length <= 1) return;
    updateDeck((prev) => ({
      ...prev,
      slides: prev.slides.filter((_, i) => i !== slideIdx),
    }), true);
    setSlideIdx((p) => Math.max(0, p - 1));
  };

  const handleUndo = () => {
    if (isReadOnly || undoStack.length === 0) return;
    const prevState = undoStack[undoStack.length - 1];
    setRedoStack((r) => [...r, structuredClone(deck)]);
    setUndoStack((u) => u.slice(0, -1));
    setDeck(prevState);
    scheduleAutosave(prevState);
  };

  const handleRedo = () => {
    if (isReadOnly || redoStack.length === 0) return;
    const nextState = redoStack[redoStack.length - 1];
    setUndoStack((u) => [...u, structuredClone(deck)]);
    setRedoStack((r) => r.slice(0, -1));
    setDeck(nextState);
    scheduleAutosave(nextState);
  };

  // Keyboard shortcuts
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (!activeDoc || presenting) return;
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 's') {
        e.preventDefault();
        void saveDeck(undefined, undefined, false);
      } else if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'm') {
        e.preventDefault();
        addSlide();
      } else if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'd') {
        e.preventDefault();
        duplicateSlide();
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [activeDoc, presenting, saveDeck, addSlide, duplicateSlide]);

  const handleDropSlide = (targetIdx: number) => {
    if (isReadOnly || dragIdx === null || dragIdx === targetIdx) {
      setDragIdx(null);
      return;
    }
    updateDeck((prev) => {
      const nextSlides = [...prev.slides];
      const [moved] = nextSlides.splice(dragIdx, 1);
      nextSlides.splice(targetIdx, 0, moved);
      return { ...prev, slides: nextSlides };
    }, true);
    setSlideIdx(targetIdx);
    setDragIdx(null);
  };

  const handleUploadSlideImage = async (file: File) => {
    if (isReadOnly) return;
    try {
      const dataUrl = await resizeImageToDataUrl(file);
      updateSlideField('imageUrl', dataUrl, true);
      if (currentSlide.layout !== 'image-text') {
        updateSlideField('layout', 'image-text', true);
      }
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : '画像のアップロードに失敗しました。');
    } finally {
      if (imageInputRef.current) imageInputRef.current.value = '';
    }
  };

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
          myAccess: 'owner',
          ownerName: created.ownerName,
          sharedWithCount: 0,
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

  const filteredDecks = useMemo(() => {
    const q = search.trim().toLowerCase();
    return (q ? decks.filter((d) => d.title.toLowerCase().includes(q)) : decks).sort((a, b) => {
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
        } w-full md:w-[248px] lg:w-[260px] shrink-0 flex-col border-r border-[#DCE3DF] bg-[#FBFDFC] no-print`}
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
              className="w-full h-9 pl-8 pr-2.5 rounded-[3px] border border-[#C4D0CA] bg-white text-[12.5px]"
            />
          </div>
        </div>
        <div className="flex-1 overflow-y-auto divide-y divide-[#E7ECE9]">
          {loadingList ? (
            <div className="p-4 text-[12.5px] text-[#666666]">読み込み中...</div>
          ) : filteredDecks.length === 0 ? (
            <div className="p-5 text-center space-y-2">
              <p className="text-[12.5px] text-[#666666]">スライドがありません。</p>
              <button type="button" onClick={() => void handleCreate()} className="h-8 px-3 rounded-[3px] border border-[var(--brand)] text-[var(--brand)] text-[12px] font-bold cursor-pointer">
                新規作成
              </button>
            </div>
          ) : (
            filteredDecks.map((doc) => (
              <div
                key={doc.id}
                onClick={() => void openDeck(doc.id)}
                className={`group px-3 py-2.5 flex items-start gap-2 cursor-pointer ${
                  doc.id === selectedId ? 'bg-[var(--brand-tint)]' : 'hover:bg-[#F2F6F4]'
                }`}
              >
                <Star className={`w-3.5 h-3.5 mt-0.5 shrink-0 ${doc.isStarred ? 'text-amber-500' : 'text-[#BCC6C1]'}`} fill={doc.isStarred ? 'currentColor' : 'none'} />
                <div className="flex-1 min-w-0">
                  <div className="text-[13px] font-semibold text-[#111111] truncate">{doc.title}</div>
                  <div className="mt-0.5 flex flex-wrap items-center gap-x-2 text-[11px] text-[#666666] tabular-nums">
                    <span>{formatShortDate(doc.updatedAt)}</span>
                    {doc.isSharedWithMe && (
                      <span className="text-[#1D4E89] font-semibold inline-flex items-center gap-0.5">
                        <Users className="w-2.5 h-2.5" />
                        {doc.myAccess === 'viewer' ? '閲覧のみ' : '共有'}
                      </span>
                    )}
                    {!doc.isSharedWithMe && (doc.sharedWithCount || 0) > 0 && (
                      <span className="text-[var(--brand)] font-semibold">{doc.sharedWithCount}人共有</span>
                    )}
                  </div>
                </div>
                {doc.myAccess === 'owner' &&
                  (deleteConfirmId === doc.id ? (
                    <div className="flex gap-1 shrink-0" onClick={(e) => e.stopPropagation()}>
                      <button type="button" onClick={() => void handleDeleteDeck(doc.id)} className="h-6 px-1.5 rounded-[2px] bg-[#C83232] text-white text-[10.5px] font-bold cursor-pointer">削除</button>
                      <button type="button" onClick={() => setDeleteConfirmId(null)} className="h-6 px-1.5 rounded-[2px] border border-[#C4D0CA] bg-white text-[10.5px] cursor-pointer">戻す</button>
                    </div>
                  ) : (
                    <button
                      type="button"
                      aria-label="削除"
                      onClick={(e) => {
                        e.stopPropagation();
                        setDeleteConfirmId(doc.id);
                      }}
                      className="p-1 text-[#9AA6A0] hover:text-[#C83232] opacity-100 md:opacity-0 md:group-hover:opacity-100 cursor-pointer shrink-0"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                    </button>
                  ))}
              </div>
            ))
          )}
        </div>
      </aside>

      {/* Main Editor */}
      <section className={`${mobileShowEditor ? 'flex' : 'hidden md:flex'} flex-1 min-w-0 flex-col bg-white print-reset-height`}>
        {!activeDoc && !loadingDoc ? (
          <div className="flex-1 flex flex-col items-center justify-center p-6 text-center space-y-3 no-print">
            <div className="w-12 h-12 rounded-full bg-[var(--brand-tint)] text-[var(--brand)] flex items-center justify-center">
              <Presentation className="w-6 h-6" />
            </div>
            <div className="space-y-1">
              <p className="text-[15px] font-bold text-[#111111]">スライド</p>
              <p className="text-[12.5px] text-[#666666]">
                8種類のレイアウト・テーマ・画像挿入・ドラッグ並替・発表タイマー・ポータル共有対応。
              </p>
            </div>
            <button type="button" onClick={() => void handleCreate()} className="h-10 px-4 rounded-[3px] bg-[var(--brand)] text-white text-[13px] font-bold inline-flex items-center gap-1.5 cursor-pointer">
              <Plus className="w-4 h-4" />
              新規スライド作成
            </button>
          </div>
        ) : loadingDoc ? (
          <div className="flex-1 flex items-center justify-center p-6 text-[13px] text-[#666666]">読み込み中...</div>
        ) : activeDoc && currentSlide ? (
          <>
            {/* Top Bar */}
            <div className="shrink-0 px-3 sm:px-4 py-2 border-b border-[#DCE3DF] flex items-center gap-2 no-print">
              <button type="button" onClick={() => setMobileShowEditor(false)} className="md:hidden h-9 w-9 rounded-full hover:bg-[#F2F6F4] inline-flex items-center justify-center shrink-0 cursor-pointer">
                <ChevronLeft className="w-5 h-5" />
              </button>
              <input
                type="text"
                readOnly={isReadOnly}
                value={title}
                onChange={(e) => {
                  const next = e.target.value;
                  setTitle(next);
                  scheduleAutosave(deck, next);
                }}
                className="flex-1 min-w-0 h-9 px-2 rounded-[3px] border border-transparent hover:border-[#DCE3DF] focus:border-[var(--brand)] focus:outline-none text-[15px] font-bold"
              />
              {!isReadOnly && (
                <>
                  <button type="button" onClick={handleUndo} disabled={undoStack.length === 0} title="元に戻す" className="hidden sm:inline-flex h-8 w-8 rounded-[3px] hover:bg-[#EEF2F0] items-center justify-center disabled:opacity-35 cursor-pointer"><Undo2 className="w-4 h-4" /></button>
                  <button type="button" onClick={handleRedo} disabled={redoStack.length === 0} title="やり直す" className="hidden sm:inline-flex h-8 w-8 rounded-[3px] hover:bg-[#EEF2F0] items-center justify-center disabled:opacity-35 cursor-pointer"><Redo2 className="w-4 h-4" /></button>
                  <button type="button" onClick={addSlide} title="スライド追加 (Ctrl+M)" className="h-9 px-2.5 rounded-[3px] border border-[#C4D0CA] hover:bg-[#F2F6F4] text-[12px] font-bold inline-flex items-center gap-1 shrink-0 cursor-pointer">
                    <Plus className="w-3.5 h-3.5" />
                    <span className="hidden lg:inline">追加</span>
                  </button>
                  <button type="button" onClick={duplicateSlide} title="複製 (Ctrl+D)" className="hidden sm:inline-flex h-9 w-9 rounded-full border border-[#C4D0CA] hover:bg-[#F2F6F4] items-center justify-center shrink-0 cursor-pointer">
                    <Copy className="w-4 h-4" />
                  </button>
                </>
              )}
              <button type="button" onClick={() => setPresenting(true)} className="h-9 px-3 rounded-[3px] border border-[var(--brand)] text-[var(--brand)] hover:bg-[var(--brand-tint)] text-[12px] font-bold inline-flex items-center gap-1 shrink-0 cursor-pointer">
                <Play className="w-3.5 h-3.5" />
                <span className="hidden sm:inline">発表</span>
              </button>
              {!isReadOnly && (
                <button type="button" onClick={() => void saveDeck(undefined, undefined, false)} disabled={saving} className="h-9 px-3 rounded-[3px] bg-[var(--brand)] text-white text-[12px] font-bold inline-flex items-center gap-1 shrink-0 cursor-pointer disabled:opacity-60">
                  <Save className="w-3.5 h-3.5" />
                  <span className="hidden sm:inline">保存</span>
                </button>
              )}
              <button type="button" onClick={() => window.print()} title="印刷" className="h-9 w-9 rounded-full border border-[#C4D0CA] hover:bg-[#F5F8F6] inline-flex items-center justify-center shrink-0 cursor-pointer">
                <Printer className="w-4 h-4" />
              </button>
              <button type="button" onClick={() => setInspectorOpen((v) => !v)} title="デザイン設定" className={`hidden xl:inline-flex h-9 w-9 rounded-full border items-center justify-center shrink-0 cursor-pointer ${inspectorOpen ? 'border-[var(--brand)] bg-[var(--brand-tint)] text-[var(--brand)]' : 'border-[#C4D0CA]'}`}>
                <SlidersHorizontal className="w-4 h-4" />
              </button>
              <button type="button" onClick={() => setShareOpen(true)} className={`h-9 px-3 rounded-[3px] border text-[12px] font-bold inline-flex items-center gap-1 shrink-0 cursor-pointer ${activeDoc.shareEnabled || (activeDoc.sharedWithCount || 0) > 0 ? 'border-[var(--brand)] bg-[var(--brand-tint)] text-[var(--brand)]' : 'border-[#C4D0CA]'}`}>
                <Share2 className="w-3.5 h-3.5" />
                <span className="hidden sm:inline">共有</span>
              </button>
            </div>

            {errorMsg && (
              <div className="shrink-0 px-4 py-1.5 bg-[#FDF2F2] border-b border-[#E5B8B8] text-[12px] text-[#A82020] no-print">{errorMsg}</div>
            )}

            {/* 3-Pane Studio */}
            <div className="flex-1 min-h-0 flex flex-col lg:flex-row overflow-hidden no-print">
              {/* Thumbnails with drag reorder */}
              <div className="lg:w-[170px] shrink-0 border-b lg:border-b-0 lg:border-r border-[#DCE3DF] bg-[#F5F7F6] p-2.5 flex lg:flex-col gap-2 overflow-x-auto lg:overflow-y-auto">
                {deck.slides.map((sl, i) => (
                  <div
                    key={sl.id}
                    draggable={!isReadOnly}
                    onDragStart={() => setDragIdx(i)}
                    onDragOver={(e) => e.preventDefault()}
                    onDrop={() => handleDropSlide(i)}
                    onClick={() => setSlideIdx(i)}
                    className={`w-[126px] lg:w-full shrink-0 text-left space-y-1 cursor-pointer ${dragIdx === i ? 'opacity-40' : ''}`}
                  >
                    <div className={`rounded-[3px] p-0.5 ${i === slideIdx ? 'ring-2 ring-[var(--brand)] bg-white' : 'hover:ring-1 hover:ring-[#9FB0A8]'}`}>
                      <SlideCanvas slide={sl} themeKey={deck.theme} compact />
                    </div>
                    <div className="flex items-center justify-between px-0.5 text-[10.5px] font-semibold text-[#555555] tabular-nums">
                      <span>{i + 1}枚目</span>
                    </div>
                  </div>
                ))}
              </div>

              {/* Center Stage + Speaker Notes */}
              <div className="flex-1 min-w-0 flex flex-col overflow-hidden bg-[#EEF1EF]">
                <div className="flex-1 overflow-auto p-3 sm:p-6 flex items-center justify-center">
                  <div className="w-full max-w-[920px] shadow-[0_6px_22px_rgba(0,0,0,0.1)]">
                    <SlideCanvas
                      slide={currentSlide}
                      themeKey={deck.theme}
                      pageNumber={slideIdx + 1}
                      totalPages={deck.slides.length}
                    />
                  </div>
                </div>

                {/* Speaker Notes Drawer */}
                <div className="shrink-0 border-t border-[#C4D0CA] bg-white">
                  <button
                    type="button"
                    onClick={() => setNotesOpen((v) => !v)}
                    className="w-full px-3 py-1.5 flex items-center justify-between text-[11.5px] font-bold text-[#444444] hover:bg-[#F5F8F6] cursor-pointer"
                  >
                    <span className="inline-flex items-center gap-1.5">
                      <StickyNote className="w-3.5 h-3.5 text-[var(--brand)]" />
                      スピーカーノート
                    </span>
                    <span className="text-[11px] font-normal text-[#777777]">
                      {saving ? '保存中...' : statusMsg || (dirty ? '未保存' : '保存済')}
                    </span>
                  </button>
                  {notesOpen && (
                    <textarea
                      rows={2}
                      readOnly={isReadOnly}
                      value={currentSlide.notes || ''}
                      onChange={(e) => updateSlideField('notes', e.target.value)}
                      placeholder="発表時のメモを入力（発表モード中に [N] キーで表示可能）"
                      className="w-full px-3 py-2 border-t border-[#E7ECE9] text-[12.5px] focus:outline-none resize-none"
                    />
                  )}
                </div>
              </div>

              {/* Right Design & Content Inspector */}
              {inspectorOpen && (
                <aside className="w-full lg:w-[300px] xl:w-[320px] shrink-0 border-t lg:border-t-0 lg:border-l border-[#DCE3DF] bg-white overflow-y-auto p-4 space-y-4">
                  <div className="flex items-center justify-between pb-2 border-b border-[#E7ECE9]">
                    <h2 className="text-[13px] font-bold text-[#111111]">スライド編集・デザイン</h2>
                    {!isReadOnly && deck.slides.length > 1 && (
                      <button type="button" onClick={removeSlide} className="text-[11.5px] font-semibold text-[#C83232] hover:underline cursor-pointer">
                        このスライドを削除
                      </button>
                    )}
                  </div>

                  {/* Layout */}
                  <div>
                    <label className="block text-[11px] font-bold text-[#555555] mb-1">レイアウト</label>
                    <select
                      disabled={isReadOnly}
                      value={currentSlide.layout}
                      onChange={(e) => updateSlideField('layout', e.target.value as SlideLayout, true)}
                      className="w-full h-9 px-2 rounded-[3px] border border-[#C4D0CA] text-[12.5px] bg-white"
                    >
                      {LAYOUT_OPTIONS.map((opt) => (
                        <option key={opt.value} value={opt.value}>{opt.label}</option>
                      ))}
                    </select>
                  </div>

                  {/* Theme swatches */}
                  <div>
                    <label className="block text-[11px] font-bold text-[#555555] mb-1.5">デッキテーマ</label>
                    <div className="grid grid-cols-4 gap-1.5">
                      {(Object.keys(SLIDE_THEMES) as SlideThemeKey[]).map((k) => {
                        const th = SLIDE_THEMES[k];
                        return (
                          <button
                            key={k}
                            type="button"
                            disabled={isReadOnly}
                            title={th.label}
                            onClick={() => updateDeck((p) => ({ ...p, theme: k }), true)}
                            style={{ backgroundColor: th.bg, borderColor: deck.theme === k ? 'var(--brand)' : th.border }}
                            className={`h-8 rounded-[3px] border-2 relative overflow-hidden cursor-pointer ${deck.theme === k ? 'ring-1 ring-[var(--brand)]' : ''}`}
                          >
                            <span style={{ backgroundColor: th.accent }} className="absolute top-0 left-0 right-0 h-1.5" />
                          </button>
                        );
                      })}
                    </div>
                  </div>

                  {/* Align & Font Scale */}
                  <div className="flex items-center gap-2">
                    <div className="inline-flex border border-[#C4D0CA] rounded-[3px] overflow-hidden shrink-0">
                      {(['left', 'center', 'right'] as const).map((al) => (
                        <button
                          key={al}
                          type="button"
                          disabled={isReadOnly}
                          onClick={() => updateSlideField('textAlign', al, true)}
                          className={`h-8 w-8 inline-flex items-center justify-center cursor-pointer ${
                            (currentSlide.textAlign || 'left') === al ? 'bg-[var(--brand-tint)] text-[var(--brand)]' : 'bg-white'
                          }`}
                        >
                          {al === 'left' ? <AlignLeft className="w-3.5 h-3.5" /> : al === 'center' ? <AlignCenter className="w-3.5 h-3.5" /> : <AlignRight className="w-3.5 h-3.5" />}
                        </button>
                      ))}
                    </div>
                    <select
                      aria-label="文字サイズ倍率"
                      disabled={isReadOnly}
                      value={currentSlide.fontScale || 1}
                      onChange={(e) => updateSlideField('fontScale', Number(e.target.value), true)}
                      className="flex-1 h-8 px-2 rounded-[3px] border border-[#C4D0CA] text-[12px] bg-white"
                    >
                      <option value={0.85}>文字 小</option>
                      <option value={1}>文字 標準</option>
                      <option value={1.15}>文字 大</option>
                    </select>
                  </div>

                  {/* Background override */}
                  <div className="flex items-center gap-2">
                    <label className="text-[11px] font-bold text-[#555555] shrink-0">個別背景色</label>
                    <input
                      type="color"
                      disabled={isReadOnly}
                      value={currentSlide.bgOverride || SLIDE_THEMES[deck.theme].bg}
                      onChange={(e) => updateSlideField('bgOverride', e.target.value)}
                      className="h-7 w-10 border border-[#C4D0CA] rounded-[2px] cursor-pointer"
                    />
                    {currentSlide.bgOverride && !isReadOnly && (
                      <button type="button" onClick={() => updateSlideField('bgOverride', '', true)} className="text-[11px] text-[#666666] hover:underline cursor-pointer">
                        リセット
                      </button>
                    )}
                  </div>

                  {/* Content Inputs */}
                  <div className="space-y-3 pt-2 border-t border-[#E7ECE9]">
                    <div>
                      <label className="block text-[11px] font-bold text-[#555555] mb-1">タイトル / 見出し</label>
                      <input type="text" readOnly={isReadOnly} value={currentSlide.title} onChange={(e) => updateSlideField('title', e.target.value)} className="w-full h-9 px-2.5 rounded-[3px] border border-[#C4D0CA] text-[13px]" />
                    </div>

                    {currentSlide.layout === 'kpi' && (
                      <div className="grid grid-cols-2 gap-2">
                        <div>
                          <label className="block text-[11px] font-bold text-[#555555] mb-1">数値（例: 128%）</label>
                          <input type="text" readOnly={isReadOnly} value={currentSlide.kpiValue || ''} onChange={(e) => updateSlideField('kpiValue', e.target.value)} className="w-full h-9 px-2.5 rounded-[3px] border border-[#C4D0CA] text-[13px] tabular-nums" />
                        </div>
                        <div>
                          <label className="block text-[11px] font-bold text-[#555555] mb-1">ラベル</label>
                          <input type="text" readOnly={isReadOnly} value={currentSlide.kpiLabel || ''} onChange={(e) => updateSlideField('kpiLabel', e.target.value)} className="w-full h-9 px-2.5 rounded-[3px] border border-[#C4D0CA] text-[13px]" />
                        </div>
                      </div>
                    )}

                    {(currentSlide.layout === 'title' || currentSlide.layout === 'section' || currentSlide.layout === 'bullets' || currentSlide.layout === 'comparison') && (
                      <div>
                        <label className="block text-[11px] font-bold text-[#555555] mb-1">
                          {currentSlide.layout === 'comparison' ? '左カラム見出し' : 'サブタイトル'}
                        </label>
                        <input type="text" readOnly={isReadOnly} value={currentSlide.subtitle} onChange={(e) => updateSlideField('subtitle', e.target.value)} className="w-full h-9 px-2.5 rounded-[3px] border border-[#C4D0CA] text-[12.5px]" />
                      </div>
                    )}

                    {currentSlide.layout === 'comparison' && (
                      <div>
                        <label className="block text-[11px] font-bold text-[#555555] mb-1">右カラム見出し</label>
                        <input type="text" readOnly={isReadOnly} value={currentSlide.kpiLabel || ''} onChange={(e) => updateSlideField('kpiLabel', e.target.value)} className="w-full h-9 px-2.5 rounded-[3px] border border-[#C4D0CA] text-[12.5px]" />
                      </div>
                    )}

                    {currentSlide.layout !== 'title' && currentSlide.layout !== 'section' && (
                      <div>
                        <label className="block text-[11px] font-bold text-[#555555] mb-1">
                          {currentSlide.layout === 'two-column' || currentSlide.layout === 'comparison'
                            ? '左カラム（改行で項目追加）'
                            : '本文（改行で箇条書き）'}
                        </label>
                        <textarea rows={4} readOnly={isReadOnly} value={currentSlide.body} onChange={(e) => updateSlideField('body', e.target.value)} className="w-full p-2 rounded-[3px] border border-[#C4D0CA] text-[12.5px] leading-relaxed" />
                      </div>
                    )}

                    {(currentSlide.layout === 'two-column' || currentSlide.layout === 'comparison') && (
                      <div>
                        <label className="block text-[11px] font-bold text-[#555555] mb-1">右カラム（改行で項目追加）</label>
                        <textarea rows={4} readOnly={isReadOnly} value={currentSlide.bodyRight || ''} onChange={(e) => updateSlideField('bodyRight', e.target.value)} className="w-full p-2 rounded-[3px] border border-[#C4D0CA] text-[12.5px] leading-relaxed" />
                      </div>
                    )}

                    {!isReadOnly && (
                      <div>
                        <input ref={imageInputRef} type="file" accept="image/png,image/jpeg,image/webp,image/gif" className="hidden" onChange={(e) => { const f = e.target.files?.[0]; if (f) void handleUploadSlideImage(f); }} />
                        <div className="flex gap-2">
                          <button type="button" onClick={() => imageInputRef.current?.click()} className="flex-1 h-9 px-3 rounded-[3px] border border-[#C4D0CA] hover:bg-[#F5F8F6] text-[12px] font-semibold inline-flex items-center justify-center gap-1.5 cursor-pointer">
                            <ImagePlus className="w-4 h-4 text-[var(--brand)]" />
                            画像を挿入
                          </button>
                          {currentSlide.imageUrl && (
                            <button type="button" onClick={() => updateSlideField('imageUrl', null, true)} className="h-9 px-2.5 rounded-[3px] border border-[#E5B8B8] text-[#C83232] text-[11.5px] font-semibold cursor-pointer">
                              削除
                            </button>
                          )}
                        </div>
                      </div>
                    )}
                  </div>
                </aside>
              )}
            </div>

            {/* Print All Slides */}
            <div className="hidden print:block bg-white space-y-6 p-4">
              {deck.slides.map((sl, i) => (
                <div key={sl.id} className="print-avoid-break" style={{ pageBreakAfter: 'always' }}>
                  <SlideCanvas slide={sl} themeKey={deck.theme} pageNumber={i + 1} totalPages={deck.slides.length} />
                </div>
              ))}
            </div>
          </>
        ) : null}
      </section>

      {/* Fullscreen Presenter Mode with Timer & Notes */}
      {presenting && currentSlide && (
        <div className="fixed inset-0 z-50 bg-[#0D1110] flex flex-col justify-between p-4 sm:p-8 no-print">
          <div className="flex items-center justify-between text-white/85 text-[12.5px]">
            <div className="flex items-center gap-3 min-w-0">
              <span className="truncate font-semibold">{title}</span>
              <span className="px-2 py-0.5 rounded-[2px] bg-white/10 tabular-nums text-[12px]">
                {formatTimer(elapsedSec)}
              </span>
            </div>
            <div className="flex items-center gap-2 shrink-0">
              <button type="button" onClick={() => setShowPresenterNotes((v) => !v)} className="h-8 px-3 rounded-full bg-white/15 hover:bg-white/25 text-[12px] font-bold cursor-pointer">
                ノート [N]
              </button>
              <button type="button" onClick={() => setPresenting(false)} className="h-8 px-3 rounded-full bg-white/15 hover:bg-white/25 text-[12px] font-bold inline-flex items-center gap-1 cursor-pointer">
                <X className="w-4 h-4" />
                終了
              </button>
            </div>
          </div>

          <div
            className="flex-1 flex flex-col lg:flex-row items-center justify-center gap-4 my-4 min-h-0"
            onClick={() => setSlideIdx((p) => Math.min(deck.slides.length - 1, p + 1))}
          >
            <div className={`${showPresenterNotes ? 'w-full lg:w-[70%]' : 'w-full max-w-[1140px]'} shadow-2xl`}>
              <SlideCanvas slide={currentSlide} themeKey={deck.theme} pageNumber={slideIdx + 1} totalPages={deck.slides.length} />
            </div>
            {showPresenterNotes && (
              <div onClick={(e) => e.stopPropagation()} className="w-full lg:w-[28%] max-h-[200px] lg:max-h-[70dvh] overflow-y-auto bg-white/10 rounded-[3px] p-4 text-white/90 text-[13px] leading-relaxed whitespace-pre-wrap">
                <div className="text-[11px] font-bold text-white/60 mb-2">スピーカーノート</div>
                {currentSlide.notes || 'ノートは入力されていません。'}
              </div>
            )}
          </div>

          <div className="flex items-center justify-center gap-4 text-white">
            <button type="button" disabled={slideIdx === 0} onClick={() => setSlideIdx((p) => Math.max(0, p - 1))} className="h-10 w-10 rounded-full bg-white/15 hover:bg-white/25 inline-flex items-center justify-center disabled:opacity-30 cursor-pointer">
              <ChevronLeft className="w-5 h-5" />
            </button>
            <span className="text-[13px] font-bold tabular-nums">{slideIdx + 1} / {deck.slides.length}</span>
            <button type="button" disabled={slideIdx >= deck.slides.length - 1} onClick={() => setSlideIdx((p) => Math.min(deck.slides.length - 1, p + 1))} className="h-10 w-10 rounded-full bg-white/15 hover:bg-white/25 inline-flex items-center justify-center disabled:opacity-30 cursor-pointer">
              <ChevronRight className="w-5 h-5" />
            </button>
          </div>
        </div>
      )}

      {shareOpen && activeDoc && (
        <WorkspaceShareModal
          token={token}
          resourceType="doc"
          resourceId={activeDoc.id}
          title={title || activeDoc.title}
          shareEnabled={activeDoc.shareEnabled}
          shareToken={activeDoc.shareToken}
          busy={shareBusy}
          onClose={() => setShareOpen(false)}
          onToggleEnabled={handleToggleShare}
          onRegenerate={handleRegenerateShare}
          onCollaboratorsChanged={(count) => {
            setActiveDoc((prev) => (prev ? { ...prev, sharedWithCount: count } : prev));
            setDecks((prev) => prev.map((d) => (d.id === activeDoc.id ? { ...d, sharedWithCount: count } : d)));
          }}
        />
      )}
    </div>
  );
}
