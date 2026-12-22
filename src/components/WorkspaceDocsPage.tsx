import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  AlignCenter,
  AlignLeft,
  AlignRight,
  Bold,
  ChevronLeft,
  FileText,
  Italic,
  Link2,
  List,
  ListOrdered,
  Plus,
  Printer,
  Quote,
  Redo2,
  Save,
  Search,
  Share2,
  Star,
  Strikethrough,
  Trash2,
  Underline,
  Undo2,
} from 'lucide-react';
import { SafePrintableHtmlContent } from './MailRichContent';
import { WorkspaceShareModal } from './WorkspaceShareModal';
import { workspaceApi } from '../lib/workspaceApi';
import type {
  DocContentData,
  WorkspaceDocumentRecord,
  WorkspaceDocumentSummary,
} from '../types/workspace';

interface WorkspaceDocsPageProps {
  token: string | null;
}

const ALLOWED_TAGS = new Set([
  'P',
  'BR',
  'DIV',
  'SPAN',
  'H1',
  'H2',
  'H3',
  'B',
  'STRONG',
  'I',
  'EM',
  'U',
  'S',
  'STRIKE',
  'UL',
  'OL',
  'LI',
  'BLOCKQUOTE',
  'A',
  'HR',
  'TABLE',
  'THEAD',
  'TBODY',
  'TR',
  'TH',
  'TD',
]);

const FONT_OPTIONS = [
  { value: 'sans', label: 'ゴシック体', css: "'Noto Sans JP', 'Hiragino Sans', sans-serif" },
  { value: 'biz', label: 'BIZ UDPGothic', css: "'BIZ UDPGothic', 'Noto Sans JP', sans-serif" },
  { value: 'serif', label: '明朝体', css: "'Noto Serif JP', 'Hiragino Mincho ProN', serif" },
  { value: 'mono', label: '等幅フォント', css: "ui-monospace, 'SFMono-Regular', monospace" },
];

function getFontCss(key?: string): string {
  return FONT_OPTIONS.find((f) => f.value === key)?.css ?? FONT_OPTIONS[0].css;
}

function isSafeHref(raw: string): boolean {
  const trimmed = raw.trim();
  return /^https?:\/\//i.test(trimmed) || /^mailto:/i.test(trimmed);
}

function appendSanitizedNodes(srcParent: Node, targetParent: Node, outDoc: Document) {
  for (const node of Array.from(srcParent.childNodes)) {
    if (node.nodeType === Node.TEXT_NODE) {
      targetParent.appendChild(outDoc.createTextNode(node.textContent || ''));
    } else if (node.nodeType === Node.ELEMENT_NODE) {
      const el = node as HTMLElement;
      const tag = el.tagName.toUpperCase();
      if (tag === 'SCRIPT' || tag === 'STYLE' || tag === 'IFRAME' || tag === 'OBJECT' || tag === 'EMBED') {
        continue;
      }
      if (!ALLOWED_TAGS.has(tag)) {
        appendSanitizedNodes(el, targetParent, outDoc);
        continue;
      }
      const cleanEl = outDoc.createElement(tag.toLowerCase());
      if (tag === 'A') {
        const href = el.getAttribute('href') || '';
        if (isSafeHref(href)) {
          cleanEl.setAttribute('href', href.trim());
          cleanEl.setAttribute('target', '_blank');
          cleanEl.setAttribute('rel', 'noopener noreferrer');
        }
      }
      const align = el.style?.textAlign;
      if (align === 'left' || align === 'center' || align === 'right') {
        cleanEl.style.textAlign = align;
      }
      appendSanitizedNodes(el, cleanEl, outDoc);
      targetParent.appendChild(cleanEl);
    }
  }
}

function sanitizeDocHtmlToFragment(rawHtml: string): DocumentFragment {
  const parser = new DOMParser();
  const parsed = parser.parseFromString(rawHtml || '', 'text/html');
  const frag = document.createDocumentFragment();
  appendSanitizedNodes(parsed.body, frag, document);
  return frag;
}

function sanitizeDocHtmlString(rawHtml: string): string {
  const frag = sanitizeDocHtmlToFragment(rawHtml);
  const holder = document.createElement('div');
  holder.appendChild(frag);
  return holder.innerHTML;
}

function parseDocContent(json: string): DocContentData {
  try {
    const parsed = JSON.parse(json) as Partial<DocContentData>;
    return {
      html: typeof parsed.html === 'string' ? parsed.html : '',
      plainText: typeof parsed.plainText === 'string' ? parsed.plainText : '',
      fontFamily: typeof parsed.fontFamily === 'string' ? parsed.fontFamily : 'sans',
    };
  } catch {
    return { html: '', plainText: '', fontFamily: 'sans' };
  }
}

function formatShortDate(iso: string): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '';
  return `${d.getMonth() + 1}/${d.getDate()} ${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
}

export function WorkspaceDocsPage({ token }: WorkspaceDocsPageProps) {
  const [docs, setDocs] = useState<WorkspaceDocumentSummary[]>([]);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [activeDoc, setActiveDoc] = useState<WorkspaceDocumentRecord | null>(null);
  const [title, setTitle] = useState('');
  const [fontFamily, setFontFamily] = useState('sans');
  const [savedHtml, setSavedHtml] = useState('');
  const [search, setSearch] = useState('');
  const [loadingList, setLoadingList] = useState(true);
  const [loadingDoc, setLoadingDoc] = useState(false);
  const [saving, setSaving] = useState(false);
  const [dirty, setDirty] = useState(false);
  const [statusMsg, setStatusMsg] = useState<string | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [mobileShowEditor, setMobileShowEditor] = useState(false);
  const [shareOpen, setShareOpen] = useState(false);
  const [shareBusy, setShareBusy] = useState(false);
  const [deleteConfirmId, setDeleteConfirmId] = useState<string | null>(null);
  const [linkPopoverOpen, setLinkPopoverOpen] = useState(false);
  const [linkUrl, setLinkUrl] = useState('');

  const editorRef = useRef<HTMLDivElement | null>(null);
  const autosaveTimerRef = useRef<number | null>(null);
  const currentDocIdRef = useRef<string | null>(null);

  const loadList = useCallback(async () => {
    setLoadingList(true);
    try {
      const res = await workspaceApi.listDocuments(token, 'doc');
      setDocs(res.documents || []);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'ドキュメント一覧の読み込みに失敗しました。');
    } finally {
      setLoadingList(false);
    }
  }, [token]);

  useEffect(() => {
    void loadList();
  }, [loadList]);

  const populateEditor = useCallback((html: string) => {
    const el = editorRef.current;
    if (!el) return;
    el.replaceChildren();
    if (html) {
      el.appendChild(sanitizeDocHtmlToFragment(html));
    }
  }, []);

  const openDocument = useCallback(
    async (id: string) => {
      setLoadingDoc(true);
      setErrorMsg(null);
      setStatusMsg(null);
      setMobileShowEditor(true);
      try {
        const res = await workspaceApi.getDocument(token, id);
        const doc = res.document;
        const parsed = parseDocContent(doc.contentJson);
        setSelectedId(doc.id);
        currentDocIdRef.current = doc.id;
        setActiveDoc(doc);
        setTitle(doc.title);
        setFontFamily(parsed.fontFamily || 'sans');
        setSavedHtml(parsed.html);
        setDirty(false);
        window.requestAnimationFrame(() => populateEditor(parsed.html));
      } catch (err) {
        setErrorMsg(err instanceof Error ? err.message : 'ドキュメントの読み込みに失敗しました。');
      } finally {
        setLoadingDoc(false);
      }
    },
    [token, populateEditor]
  );

  // Sync editor DOM once activeDoc changes and editorRef mounts
  useEffect(() => {
    if (activeDoc && editorRef.current && currentDocIdRef.current === activeDoc.id) {
      populateEditor(savedHtml);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [activeDoc?.id]);

  const saveDocument = useCallback(
    async (silent = false) => {
      const targetId = currentDocIdRef.current;
      if (!targetId) return;
      const el = editorRef.current;
      const cleanHtml = el ? sanitizeDocHtmlString(el.innerHTML) : savedHtml;
      const plainText = el ? (el.innerText || '').trim() : '';
      const content: DocContentData = { html: cleanHtml, plainText, fontFamily };
      setSaving(true);
      if (!silent) setErrorMsg(null);
      try {
        const res = await workspaceApi.updateDocument(token, targetId, {
          title: title.trim() || '無題のドキュメント',
          contentJson: JSON.stringify(content),
        });
        setActiveDoc(res.document);
        setSavedHtml(cleanHtml);
        setDirty(false);
        setDocs((prev) =>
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
    [token, title, fontFamily, savedHtml]
  );

  const scheduleAutosave = useCallback(() => {
    setDirty(true);
    if (autosaveTimerRef.current) window.clearTimeout(autosaveTimerRef.current);
    autosaveTimerRef.current = window.setTimeout(() => {
      void saveDocument(true);
    }, 1800);
  }, [saveDocument]);

  useEffect(() => {
    return () => {
      if (autosaveTimerRef.current) window.clearTimeout(autosaveTimerRef.current);
    };
  }, []);

  const handleCreate = async () => {
    setErrorMsg(null);
    const emptyContent: DocContentData = { html: '<p><br></p>', plainText: '', fontFamily: 'sans' };
    try {
      const res = await workspaceApi.createDocument(token, {
        docType: 'doc',
        title: '無題のドキュメント',
        contentJson: JSON.stringify(emptyContent),
      });
      const created = res.document;
      setDocs((prev) => [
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
      currentDocIdRef.current = created.id;
      setActiveDoc(created);
      setTitle(created.title);
      setFontFamily('sans');
      setSavedHtml('<p><br></p>');
      setDirty(false);
      setMobileShowEditor(true);
      window.requestAnimationFrame(() => populateEditor('<p><br></p>'));
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : '新規作成に失敗しました。');
    }
  };

  const handleToggleStar = async (doc: WorkspaceDocumentSummary) => {
    try {
      const res = await workspaceApi.updateDocument(token, doc.id, { isStarred: !doc.isStarred });
      setDocs((prev) => prev.map((d) => (d.id === doc.id ? { ...d, isStarred: res.document.isStarred } : d)));
      if (activeDoc?.id === doc.id) {
        setActiveDoc(res.document);
      }
    } catch {
      // ignore
    }
  };

  const handleDelete = async (id: string) => {
    try {
      await workspaceApi.deleteDocument(token, id);
      setDocs((prev) => prev.filter((d) => d.id !== id));
      setDeleteConfirmId(null);
      if (activeDoc?.id === id) {
        setActiveDoc(null);
        setSelectedId(null);
        currentDocIdRef.current = null;
        setMobileShowEditor(false);
      }
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : '削除に失敗しました。');
    }
  };

  const execCmd = (cmd: string, value?: string) => {
    editorRef.current?.focus();
    document.execCommand(cmd, false, value);
    scheduleAutosave();
  };

  const applyLink = () => {
    const trimmed = linkUrl.trim();
    if (!isSafeHref(trimmed)) {
      setErrorMsg('リンクは https://、http://、または mailto: で始めてください。');
      return;
    }
    execCmd('createLink', trimmed);
    setLinkUrl('');
    setLinkPopoverOpen(false);
    setErrorMsg(null);
  };

  const filteredDocs = useMemo(() => {
    const q = search.trim().toLowerCase();
    const list = q ? docs.filter((d) => d.title.toLowerCase().includes(q)) : docs;
    return [...list].sort((a, b) => {
      if (a.isStarred !== b.isStarred) return a.isStarred ? -1 : 1;
      return (b.updatedAt || '').localeCompare(a.updatedAt || '');
    });
  }, [docs, search]);

  const handleToggleShare = async (enabled: boolean) => {
    if (!activeDoc) return;
    setShareBusy(true);
    try {
      const res = await workspaceApi.updateDocument(token, activeDoc.id, { shareEnabled: enabled });
      setActiveDoc(res.document);
      setDocs((prev) =>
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
      setDocs((prev) =>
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

  const printableHtml = editorRef.current ? sanitizeDocHtmlString(editorRef.current.innerHTML) : savedHtml;

  return (
    <div className="flex-1 flex min-h-0 bg-white print-reset-height">
      {/* Left List Pane */}
      <aside
        className={`${
          mobileShowEditor ? 'hidden md:flex' : 'flex'
        } w-full md:w-[272px] lg:w-[292px] shrink-0 flex-col border-r border-[#DCE3DF] bg-[#FBFDFC] no-print`}
      >
        <div className="p-3 border-b border-[#DCE3DF] space-y-2.5">
          <div className="flex items-center justify-between gap-2">
            <h1 className="text-[15px] font-bold text-[#111111] flex items-center gap-1.5">
              <FileText className="w-4 h-4 text-[var(--brand)]" />
              ドキュメント
            </h1>
            <button
              type="button"
              onClick={() => void handleCreate()}
              className="h-8 px-2.5 rounded-[3px] bg-[var(--brand)] hover:bg-[var(--brand-dark)] text-white text-[12px] font-bold inline-flex items-center gap-1 cursor-pointer transition-colors"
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
              className="w-full h-9 pl-8 pr-2.5 rounded-[3px] border border-[#C4D0CA] bg-white text-[12.5px] text-[#222222] placeholder:text-[#8A9791] focus:outline-none focus:border-[var(--brand)]"
            />
          </div>
        </div>

        <div className="flex-1 overflow-y-auto divide-y divide-[#E7ECE9]">
          {loadingList ? (
            <div className="p-4 text-[12.5px] text-[#666666]">読み込み中...</div>
          ) : filteredDocs.length === 0 ? (
            <div className="p-5 text-center space-y-2">
              <p className="text-[12.5px] text-[#666666]">
                {search ? '一致するドキュメントはありません。' : 'まだドキュメントがありません。'}
              </p>
              {!search && (
                <button
                  type="button"
                  onClick={() => void handleCreate()}
                  className="h-8 px-3 rounded-[3px] border border-[var(--brand)] text-[var(--brand)] hover:bg-[var(--brand-tint)] text-[12px] font-bold cursor-pointer"
                >
                  最初のドキュメントを作成
                </button>
              )}
            </div>
          ) : (
            filteredDocs.map((doc) => {
              const active = doc.id === selectedId;
              return (
                <div
                  key={doc.id}
                  className={`group relative px-3 py-2.5 flex items-start gap-2 cursor-pointer transition-colors ${
                    active ? 'bg-[var(--brand-tint)]' : 'hover:bg-[#F2F6F4]'
                  }`}
                  onClick={() => void openDocument(doc.id)}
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
                      {doc.title || '無題のドキュメント'}
                    </div>
                    <div className="mt-0.5 flex items-center gap-2 text-[11px] text-[#666666] tabular-nums">
                      <span>{formatShortDate(doc.updatedAt)}</span>
                      {doc.shareEnabled && (
                        <span className="text-[var(--brand)] font-semibold">共有中</span>
                      )}
                    </div>
                  </div>
                  {deleteConfirmId === doc.id ? (
                    <div
                      className="flex items-center gap-1 shrink-0"
                      onClick={(e) => e.stopPropagation()}
                    >
                      <button
                        type="button"
                        onClick={() => void handleDelete(doc.id)}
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

      {/* Right Editor Pane */}
      <section
        className={`${
          mobileShowEditor ? 'flex' : 'hidden md:flex'
        } flex-1 min-w-0 flex-col bg-white print-reset-height`}
      >
        {!activeDoc && !loadingDoc ? (
          <div className="flex-1 flex flex-col items-center justify-center p-6 text-center space-y-3 no-print">
            <div className="w-12 h-12 rounded-full bg-[var(--brand-tint)] text-[var(--brand)] flex items-center justify-center">
              <FileText className="w-6 h-6" />
            </div>
            <div className="space-y-1">
              <p className="text-[15px] font-bold text-[#111111]">Webドキュメント</p>
              <p className="text-[12.5px] text-[#666666]">
                左の一覧から文書を選択するか、新規作成してください。
              </p>
            </div>
            <button
              type="button"
              onClick={() => void handleCreate()}
              className="h-10 px-4 rounded-[3px] bg-[var(--brand)] hover:bg-[var(--brand-dark)] text-white text-[13px] font-bold inline-flex items-center gap-1.5 cursor-pointer"
            >
              <Plus className="w-4 h-4" />
              新規ドキュメント作成
            </button>
          </div>
        ) : loadingDoc ? (
          <div className="flex-1 flex items-center justify-center p-6 text-[13px] text-[#666666]">
            読み込み中...
          </div>
        ) : activeDoc ? (
          <>
            {/* Top Action Bar */}
            <div className="shrink-0 px-3 sm:px-4 py-2 border-b border-[#DCE3DF] bg-white flex items-center gap-2 no-print">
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
                  setTitle(e.target.value);
                  scheduleAutosave();
                }}
                placeholder="ドキュメントタイトル"
                aria-label="ドキュメントタイトル"
                className="flex-1 min-w-0 h-9 px-2 rounded-[3px] border border-transparent hover:border-[#DCE3DF] focus:border-[var(--brand)] focus:outline-none text-[15px] font-bold text-[#111111] bg-transparent"
              />

              <span className="hidden sm:inline text-[11px] text-[#666666] whitespace-nowrap shrink-0">
                {saving ? '保存中...' : statusMsg || (dirty ? '未保存' : '保存済')}
              </span>

              <button
                type="button"
                onClick={() => void saveDocument(false)}
                disabled={saving}
                title="保存"
                aria-label="保存"
                className="h-9 px-2.5 sm:px-3 rounded-[3px] bg-[var(--brand)] hover:bg-[var(--brand-dark)] text-white text-[12px] font-bold inline-flex items-center gap-1.5 shrink-0 cursor-pointer disabled:opacity-60"
              >
                <Save className="w-3.5 h-3.5" />
                <span className="hidden sm:inline">保存</span>
              </button>

              <button
                type="button"
                onClick={() => window.print()}
                title="印刷"
                aria-label="印刷"
                className="h-9 w-9 rounded-full border border-[#C4D0CA] hover:bg-[#F5F8F6] text-[#222222] inline-flex items-center justify-center shrink-0 cursor-pointer"
              >
                <Printer className="w-4 h-4" />
              </button>

              <button
                type="button"
                onClick={() => setShareOpen(true)}
                title="共有"
                aria-label="共有"
                className={`h-9 w-9 rounded-full border inline-flex items-center justify-center shrink-0 cursor-pointer ${
                  activeDoc.shareEnabled
                    ? 'border-[var(--brand)] bg-[var(--brand-tint)] text-[var(--brand)]'
                    : 'border-[#C4D0CA] hover:bg-[#F5F8F6] text-[#222222]'
                }`}
              >
                <Share2 className="w-4 h-4" />
              </button>
            </div>

            {/* Formatting Toolbar */}
            <div className="shrink-0 px-2 sm:px-4 py-1.5 border-b border-[#DCE3DF] bg-[#F7FAF8] flex items-center gap-1 overflow-x-auto no-print">
              <button
                type="button"
                onClick={() => execCmd('undo')}
                aria-label="元に戻す"
                title="元に戻す"
                className="h-8 w-8 rounded-[3px] hover:bg-[#E4ECE8] inline-flex items-center justify-center text-[#333333] shrink-0 cursor-pointer"
              >
                <Undo2 className="w-4 h-4" />
              </button>
              <button
                type="button"
                onClick={() => execCmd('redo')}
                aria-label="やり直す"
                title="やり直す"
                className="h-8 w-8 rounded-[3px] hover:bg-[#E4ECE8] inline-flex items-center justify-center text-[#333333] shrink-0 cursor-pointer"
              >
                <Redo2 className="w-4 h-4" />
              </button>

              <span className="w-px h-5 bg-[#C4D0CA] mx-1 shrink-0" aria-hidden="true" />

              <select
                aria-label="段落スタイル"
                defaultValue="P"
                onChange={(e) => {
                  execCmd('formatBlock', e.target.value);
                  e.target.value = 'P';
                }}
                className="h-8 px-2 rounded-[3px] border border-[#C4D0CA] bg-white text-[12px] text-[#222222] shrink-0 cursor-pointer"
              >
                <option value="P">本文</option>
                <option value="H1">見出し 1</option>
                <option value="H2">見出し 2</option>
                <option value="H3">見出し 3</option>
              </select>

              <select
                aria-label="フォント"
                value={fontFamily}
                onChange={(e) => {
                  setFontFamily(e.target.value);
                  scheduleAutosave();
                }}
                className="h-8 px-2 rounded-[3px] border border-[#C4D0CA] bg-white text-[12px] text-[#222222] shrink-0 cursor-pointer"
              >
                {FONT_OPTIONS.map((f) => (
                  <option key={f.value} value={f.value}>
                    {f.label}
                  </option>
                ))}
              </select>

              <span className="w-px h-5 bg-[#C4D0CA] mx-1 shrink-0" aria-hidden="true" />

              <button
                type="button"
                onClick={() => execCmd('bold')}
                aria-label="太字"
                title="太字"
                className="h-8 w-8 rounded-[3px] hover:bg-[#E4ECE8] inline-flex items-center justify-center text-[#333333] shrink-0 cursor-pointer"
              >
                <Bold className="w-4 h-4" />
              </button>
              <button
                type="button"
                onClick={() => execCmd('italic')}
                aria-label="斜体"
                title="斜体"
                className="h-8 w-8 rounded-[3px] hover:bg-[#E4ECE8] inline-flex items-center justify-center text-[#333333] shrink-0 cursor-pointer"
              >
                <Italic className="w-4 h-4" />
              </button>
              <button
                type="button"
                onClick={() => execCmd('underline')}
                aria-label="下線"
                title="下線"
                className="h-8 w-8 rounded-[3px] hover:bg-[#E4ECE8] inline-flex items-center justify-center text-[#333333] shrink-0 cursor-pointer"
              >
                <Underline className="w-4 h-4" />
              </button>
              <button
                type="button"
                onClick={() => execCmd('strikeThrough')}
                aria-label="取り消し線"
                title="取り消し線"
                className="h-8 w-8 rounded-[3px] hover:bg-[#E4ECE8] inline-flex items-center justify-center text-[#333333] shrink-0 cursor-pointer"
              >
                <Strikethrough className="w-4 h-4" />
              </button>

              <span className="w-px h-5 bg-[#C4D0CA] mx-1 shrink-0" aria-hidden="true" />

              <button
                type="button"
                onClick={() => execCmd('insertUnorderedList')}
                aria-label="箇条書き"
                title="箇条書き"
                className="h-8 w-8 rounded-[3px] hover:bg-[#E4ECE8] inline-flex items-center justify-center text-[#333333] shrink-0 cursor-pointer"
              >
                <List className="w-4 h-4" />
              </button>
              <button
                type="button"
                onClick={() => execCmd('insertOrderedList')}
                aria-label="番号付きリスト"
                title="番号付きリスト"
                className="h-8 w-8 rounded-[3px] hover:bg-[#E4ECE8] inline-flex items-center justify-center text-[#333333] shrink-0 cursor-pointer"
              >
                <ListOrdered className="w-4 h-4" />
              </button>
              <button
                type="button"
                onClick={() => execCmd('formatBlock', 'BLOCKQUOTE')}
                aria-label="引用"
                title="引用"
                className="h-8 w-8 rounded-[3px] hover:bg-[#E4ECE8] inline-flex items-center justify-center text-[#333333] shrink-0 cursor-pointer"
              >
                <Quote className="w-4 h-4" />
              </button>

              <span className="w-px h-5 bg-[#C4D0CA] mx-1 shrink-0" aria-hidden="true" />

              <button
                type="button"
                onClick={() => execCmd('justifyLeft')}
                aria-label="左揃え"
                title="左揃え"
                className="h-8 w-8 rounded-[3px] hover:bg-[#E4ECE8] inline-flex items-center justify-center text-[#333333] shrink-0 cursor-pointer"
              >
                <AlignLeft className="w-4 h-4" />
              </button>
              <button
                type="button"
                onClick={() => execCmd('justifyCenter')}
                aria-label="中央揃え"
                title="中央揃え"
                className="h-8 w-8 rounded-[3px] hover:bg-[#E4ECE8] inline-flex items-center justify-center text-[#333333] shrink-0 cursor-pointer"
              >
                <AlignCenter className="w-4 h-4" />
              </button>
              <button
                type="button"
                onClick={() => execCmd('justifyRight')}
                aria-label="右揃え"
                title="右揃え"
                className="h-8 w-8 rounded-[3px] hover:bg-[#E4ECE8] inline-flex items-center justify-center text-[#333333] shrink-0 cursor-pointer"
              >
                <AlignRight className="w-4 h-4" />
              </button>

              <span className="w-px h-5 bg-[#C4D0CA] mx-1 shrink-0" aria-hidden="true" />

              <div className="relative shrink-0">
                <button
                  type="button"
                  onClick={() => setLinkPopoverOpen((v) => !v)}
                  aria-label="リンク挿入"
                  title="リンク挿入"
                  className="h-8 w-8 rounded-[3px] hover:bg-[#E4ECE8] inline-flex items-center justify-center text-[#333333] cursor-pointer"
                >
                  <Link2 className="w-4 h-4" />
                </button>
              </div>
            </div>

            {linkPopoverOpen && (
              <div className="shrink-0 px-3 py-2 border-b border-[#DCE3DF] bg-[#F4F8F6] flex flex-wrap items-center gap-2 no-print">
                <input
                  type="url"
                  value={linkUrl}
                  onChange={(e) => setLinkUrl(e.target.value)}
                  placeholder="https://example.com"
                  className="flex-1 min-w-[200px] h-8 px-2.5 rounded-[3px] border border-[#C4D0CA] bg-white text-[12.5px] focus:outline-none focus:border-[var(--brand)]"
                />
                <button
                  type="button"
                  onClick={applyLink}
                  className="h-8 px-3 rounded-[3px] bg-[var(--brand)] text-white text-[12px] font-bold cursor-pointer"
                >
                  挿入
                </button>
                <button
                  type="button"
                  onClick={() => setLinkPopoverOpen(false)}
                  className="h-8 px-2.5 rounded-[3px] border border-[#C4D0CA] bg-white text-[12px] text-[#333333] cursor-pointer"
                >
                  閉じる
                </button>
              </div>
            )}

            {errorMsg && (
              <div className="shrink-0 px-4 py-2 bg-[#FDF2F2] border-b border-[#E5B8B8] text-[12px] text-[#A82020] no-print">
                {errorMsg}
              </div>
            )}

            {/* Paper Editing Area */}
            <div className="flex-1 overflow-y-auto bg-[#F1F4F2] p-3 sm:p-6 md:p-8 no-print">
              <div className="max-w-[820px] min-h-[720px] mx-auto bg-white border border-[#D4DDD8] rounded-[3px] shadow-[0_1px_4px_rgba(0,0,0,0.04)] px-5 py-7 sm:px-12 sm:py-12">
                <div
                  ref={editorRef}
                  contentEditable
                  suppressContentEditableWarning
                  onInput={() => scheduleAutosave()}
                  style={{ fontFamily: getFontCss(fontFamily) }}
                  className="min-h-[600px] text-[14.5px] sm:text-[15px] leading-[1.8] text-[#1A1A1A] focus:outline-none [&_h1]:text-[24px] [&_h1]:font-bold [&_h1]:mt-4 [&_h1]:mb-2 [&_h2]:text-[19px] [&_h2]:font-bold [&_h2]:mt-4 [&_h2]:mb-2 [&_h3]:text-[16px] [&_h3]:font-bold [&_h3]:mt-3 [&_h3]:mb-1.5 [&_p]:my-2 [&_ul]:list-disc [&_ul]:pl-6 [&_ul]:my-2 [&_ol]:list-decimal [&_ol]:pl-6 [&_ol]:my-2 [&_blockquote]:border-l-4 [&_blockquote]:border-[var(--brand)] [&_blockquote]:pl-4 [&_blockquote]:py-1 [&_blockquote]:my-3 [&_blockquote]:text-[#444444] [&_blockquote]:bg-[#F7FAF8] [&_a]:text-[var(--brand)] [&_a]:underline"
                />
              </div>
            </div>

            {/* Clean Printable Output */}
            <div className="hidden print:block p-8 bg-white">
              <h1 className="text-[20pt] font-bold text-[#111111] pb-3 mb-4 border-b border-[#CCCCCC]">
                {title || '無題のドキュメント'}
              </h1>
              <div style={{ fontFamily: getFontCss(fontFamily) }}>
                <SafePrintableHtmlContent html={printableHtml} allowExternalImages={false} />
              </div>
            </div>
          </>
        ) : null}
      </section>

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
