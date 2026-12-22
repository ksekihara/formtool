import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  AlignCenter,
  AlignJustify,
  AlignLeft,
  AlignRight,
  Bold,
  ChevronLeft,
  Download,
  FileText,
  Highlighter,
  ImagePlus,
  IndentDecrease,
  IndentIncrease,
  Italic,
  Link2,
  List,
  ListOrdered,
  Minus,
  Plus,
  Printer,
  Quote,
  Redo2,
  RemoveFormatting,
  Save,
  Search,
  Share2,
  Star,
  Strikethrough,
  Table2,
  Trash2,
  Underline,
  Undo2,
  Users,
  X,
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
  'FONT',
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
  'IMG',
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

const TEXT_COLORS = ['#111111', '#444444', '#1E5B43', '#1D4E89', '#A82020', '#9A5B00', '#6A3D9A'];
const HIGHLIGHT_COLORS = ['transparent', '#FFF59D', '#C8E6C9', '#BBDEFB', '#FFCDD2', '#E1BEE7'];

function getFontCss(key?: string): string {
  return FONT_OPTIONS.find((f) => f.value === key)?.css ?? FONT_OPTIONS[0].css;
}

function isSafeHref(raw: string): boolean {
  const trimmed = raw.trim();
  return /^https?:\/\//i.test(trimmed) || /^mailto:/i.test(trimmed);
}

function isSafeImgSrc(raw: string): boolean {
  const trimmed = raw.trim();
  return /^data:image\/(png|jpe?g|webp|gif);base64,[A-Za-z0-9+/=]+$/i.test(trimmed);
}

function isSafeColor(raw: string): boolean {
  return /^(#[0-9a-f]{3,8}|rgb\(\s*\d+\s*,\s*\d+\s*,\s*\d+\s*\)|transparent)$/i.test(raw.trim());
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
      const cleanEl = outDoc.createElement(tag === 'FONT' ? 'span' : tag.toLowerCase());
      if (tag === 'A') {
        const href = el.getAttribute('href') || '';
        if (isSafeHref(href)) {
          cleanEl.setAttribute('href', href.trim());
          cleanEl.setAttribute('target', '_blank');
          cleanEl.setAttribute('rel', 'noopener noreferrer');
        }
      }
      if (tag === 'IMG') {
        const src = el.getAttribute('src') || '';
        if (!isSafeImgSrc(src)) continue;
        cleanEl.setAttribute('src', src);
        cleanEl.setAttribute('alt', (el.getAttribute('alt') || '挿入画像').slice(0, 120));
        cleanEl.style.maxWidth = '100%';
        cleanEl.style.height = 'auto';
        cleanEl.style.display = 'block';
        cleanEl.style.margin = '12px 0';
      }
      if (tag === 'FONT') {
        const col = el.getAttribute('color');
        if (col && isSafeColor(col)) cleanEl.style.color = col;
        const sizeAttr = el.getAttribute('size');
        const map: Record<string, string> = {
          '1': '11px',
          '2': '13px',
          '3': '15px',
          '4': '17px',
          '5': '21px',
          '6': '26px',
          '7': '34px',
        };
        if (sizeAttr && map[sizeAttr]) cleanEl.style.fontSize = map[sizeAttr];
      }
      const align = el.style?.textAlign;
      if (align === 'left' || align === 'center' || align === 'right' || align === 'justify') {
        cleanEl.style.textAlign = align;
      }
      if (el.style?.color && isSafeColor(el.style.color)) {
        cleanEl.style.color = el.style.color;
      }
      if (el.style?.backgroundColor && isSafeColor(el.style.backgroundColor)) {
        cleanEl.style.backgroundColor = el.style.backgroundColor;
      }
      if (el.style?.fontSize && /^\d{1,2}(\.\d+)?px$/.test(el.style.fontSize)) {
        cleanEl.style.fontSize = el.style.fontSize;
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
      pageWidth: parsed.pageWidth === 'wide' ? 'wide' : 'a4',
      lineHeight: typeof parsed.lineHeight === 'string' ? parsed.lineHeight : '1.8',
    };
  } catch {
    return { html: '', plainText: '', fontFamily: 'sans', pageWidth: 'a4', lineHeight: '1.8' };
  }
}

function resizeImageToDataUrl(file: File, maxDim = 1100): Promise<string> {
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
    reader.onerror = () => reject(new Error('ファイルの読み込みに失敗しました。'));
    reader.readAsDataURL(file);
  });
}

function formatShortDate(iso: string): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '';
  return `${d.getMonth() + 1}/${d.getDate()} ${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
}

interface OutlineItem {
  level: number;
  text: string;
  index: number;
}

export function WorkspaceDocsPage({ token }: WorkspaceDocsPageProps) {
  const [docs, setDocs] = useState<WorkspaceDocumentSummary[]>([]);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [activeDoc, setActiveDoc] = useState<WorkspaceDocumentRecord | null>(null);
  const [title, setTitle] = useState('');
  const [fontFamily, setFontFamily] = useState('sans');
  const [pageWidth, setPageWidth] = useState<'a4' | 'wide'>('a4');
  const [lineHeight, setLineHeight] = useState('1.8');
  const [savedHtml, setSavedHtml] = useState('');
  const [charCount, setCharCount] = useState(0);
  const [wordCount, setWordCount] = useState(0);
  const [outline, setOutline] = useState<OutlineItem[]>([]);
  const [sidebarTab, setSidebarTab] = useState<'list' | 'outline'>('list');

  const [search, setSearch] = useState('');
  const [filterScope, setFilterScope] = useState<'all' | 'mine' | 'shared'>('all');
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

  // Toolbar popovers
  const [linkPopoverOpen, setLinkPopoverOpen] = useState(false);
  const [linkUrl, setLinkUrl] = useState('');
  const [tablePickerOpen, setTablePickerOpen] = useState(false);
  const [tableHover, setTableHover] = useState<{ r: number; c: number }>({ r: 3, c: 3 });
  const [colorPopover, setColorPopover] = useState<'text' | 'bg' | null>(null);
  const [exportMenuOpen, setExportMenuOpen] = useState(false);
  const [findOpen, setFindOpen] = useState(false);
  const [findQuery, setFindQuery] = useState('');
  const [replaceQuery, setReplaceQuery] = useState('');

  const editorRef = useRef<HTMLDivElement | null>(null);
  const imageInputRef = useRef<HTMLInputElement | null>(null);
  const autosaveTimerRef = useRef<number | null>(null);
  const currentDocIdRef = useRef<string | null>(null);

  const isReadOnly = activeDoc?.myAccess === 'viewer';

  const refreshMetrics = useCallback(() => {
    const el = editorRef.current;
    if (!el) return;
    const text = el.innerText || '';
    setCharCount(text.replace(/\s+/g, '').length);
    setWordCount(text.trim() ? text.trim().split(/\s+/).length : 0);
    const headings = Array.from(el.querySelectorAll('h1, h2, h3'));
    setOutline(
      headings
        .map((h, i) => ({
          level: Number(h.tagName.slice(1)) || 1,
          text: (h.textContent || '').trim(),
          index: i,
        }))
        .filter((h) => h.text.length > 0)
    );
  }, []);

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

  const populateEditor = useCallback(
    (html: string) => {
      const el = editorRef.current;
      if (!el) return;
      el.replaceChildren();
      if (html) {
        el.appendChild(sanitizeDocHtmlToFragment(html));
      }
      refreshMetrics();
    },
    [refreshMetrics]
  );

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
        setPageWidth(parsed.pageWidth === 'wide' ? 'wide' : 'a4');
        setLineHeight(parsed.lineHeight || '1.8');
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

  useEffect(() => {
    if (activeDoc && editorRef.current && currentDocIdRef.current === activeDoc.id) {
      populateEditor(savedHtml);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [activeDoc?.id]);

  const saveDocument = useCallback(
    async (silent = false) => {
      const targetId = currentDocIdRef.current;
      if (!targetId || isReadOnly) return;
      const el = editorRef.current;
      const cleanHtml = el ? sanitizeDocHtmlString(el.innerHTML) : savedHtml;
      const plainText = el ? (el.innerText || '').trim() : '';
      const content: DocContentData = {
        html: cleanHtml,
        plainText,
        fontFamily,
        pageWidth,
        lineHeight,
      };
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
    [token, title, fontFamily, pageWidth, lineHeight, savedHtml, isReadOnly]
  );

  const scheduleAutosave = useCallback(() => {
    refreshMetrics();
    if (isReadOnly) return;
    setDirty(true);
    if (autosaveTimerRef.current) window.clearTimeout(autosaveTimerRef.current);
    autosaveTimerRef.current = window.setTimeout(() => {
      void saveDocument(true);
    }, 1800);
  }, [saveDocument, refreshMetrics, isReadOnly]);

  // Global keyboard shortcuts (Ctrl/Cmd+S, Ctrl/Cmd+F)
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (!activeDoc) return;
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 's') {
        e.preventDefault();
        void saveDocument(false);
      } else if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'f') {
        e.preventDefault();
        setFindOpen(true);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [activeDoc, saveDocument]);

  useEffect(() => {
    return () => {
      if (autosaveTimerRef.current) window.clearTimeout(autosaveTimerRef.current);
    };
  }, []);

  const handleCreate = async () => {
    setErrorMsg(null);
    const emptyContent: DocContentData = {
      html: '<p><br></p>',
      plainText: '',
      fontFamily: 'sans',
      pageWidth: 'a4',
      lineHeight: '1.8',
    };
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
          myAccess: 'owner',
          ownerName: created.ownerName,
          sharedWithCount: 0,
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
      setPageWidth('a4');
      setLineHeight('1.8');
      setSavedHtml('<p><br></p>');
      setDirty(false);
      setMobileShowEditor(true);
      window.requestAnimationFrame(() => populateEditor('<p><br></p>'));
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : '新規作成に失敗しました。');
    }
  };

  const handleToggleStar = async (doc: WorkspaceDocumentSummary) => {
    if (doc.myAccess === 'viewer') return;
    try {
      const res = await workspaceApi.updateDocument(token, doc.id, { isStarred: !doc.isStarred });
      setDocs((prev) =>
        prev.map((d) => (d.id === doc.id ? { ...d, isStarred: res.document.isStarred } : d))
      );
      if (activeDoc?.id === doc.id) setActiveDoc(res.document);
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
    if (isReadOnly) return;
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

  const handleInsertImage = async (file: File) => {
    if (isReadOnly) return;
    try {
      const dataUrl = await resizeImageToDataUrl(file);
      editorRef.current?.focus();
      document.execCommand('insertImage', false, dataUrl);
      scheduleAutosave();
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : '画像の挿入に失敗しました。');
    } finally {
      if (imageInputRef.current) imageInputRef.current.value = '';
    }
  };

  const handleInsertTable = (rows: number, cols: number) => {
    if (isReadOnly) return;
    const editor = editorRef.current;
    if (!editor) return;
    editor.focus();
    const tbl = document.createElement('table');
    tbl.style.width = '100%';
    tbl.style.borderCollapse = 'collapse';
    tbl.style.margin = '12px 0';
    const tbody = document.createElement('tbody');
    for (let r = 0; r < rows; r++) {
      const tr = document.createElement('tr');
      for (let c = 0; c < cols; c++) {
        const cell = document.createElement(r === 0 ? 'th' : 'td');
        cell.style.border = '1px solid #9FB0A8';
        cell.style.padding = '6px 10px';
        cell.style.textAlign = 'left';
        if (r === 0) cell.style.backgroundColor = '#F2F6F4';
        cell.appendChild(document.createTextNode(r === 0 ? `見出し${c + 1}` : ''));
        tr.appendChild(cell);
      }
      tbody.appendChild(tr);
    }
    tbl.appendChild(tbody);
    const sel = window.getSelection();
    if (sel && sel.rangeCount > 0) {
      const range = sel.getRangeAt(0);
      range.deleteContents();
      range.insertNode(tbl);
    } else {
      editor.appendChild(tbl);
    }
    setTablePickerOpen(false);
    scheduleAutosave();
  };

  const handleReplaceAll = () => {
    if (isReadOnly || !findQuery) return;
    const el = editorRef.current;
    if (!el) return;
    const walker = document.createTreeWalker(el, NodeFilter.SHOW_TEXT);
    let count = 0;
    let node: Node | null = walker.nextNode();
    while (node) {
      const txt = node.nodeValue || '';
      if (txt.includes(findQuery)) {
        const parts = txt.split(findQuery);
        count += parts.length - 1;
        node.nodeValue = parts.join(replaceQuery);
      }
      node = walker.nextNode();
    }
    setStatusMsg(`${count}件置換しました`);
    window.setTimeout(() => setStatusMsg(null), 2000);
    if (count > 0) scheduleAutosave();
  };

  const handleJumpOutline = (idx: number) => {
    const el = editorRef.current;
    if (!el) return;
    const headings = Array.from(el.querySelectorAll('h1, h2, h3'));
    const target = headings[idx];
    if (target) {
      target.scrollIntoView({ behavior: 'smooth', block: 'center' });
    }
  };

  const handleExport = (mode: 'txt' | 'html') => {
    setExportMenuOpen(false);
    const el = editorRef.current;
    const safeName = (title || 'document').replace(/[\\/:*?"<>|]/g, '_');
    if (mode === 'txt') {
      const blob = new Blob([el?.innerText || ''], { type: 'text/plain;charset=utf-8' });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `${safeName}.txt`;
      a.click();
      URL.revokeObjectURL(url);
      return;
    }
    const clean = el ? sanitizeDocHtmlString(el.innerHTML) : savedHtml;
    const docStr = `<!doctype html><html lang="ja"><head><meta charset="utf-8"><title>${safeName}</title></head><body style="font-family:'Noto Sans JP',sans-serif;max-width:820px;margin:40px auto;line-height:1.8;">${clean}</body></html>`;
    const blob = new Blob([docStr], { type: 'text/html;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `${safeName}.html`;
    a.click();
    URL.revokeObjectURL(url);
  };

  const filteredDocs = useMemo(() => {
    const q = search.trim().toLowerCase();
    return docs
      .filter((d) => {
        if (filterScope === 'mine' && d.isSharedWithMe) return false;
        if (filterScope === 'shared' && !d.isSharedWithMe && !(d.sharedWithCount && d.sharedWithCount > 0)) return false;
        if (q && !d.title.toLowerCase().includes(q)) return false;
        return true;
      })
      .sort((a, b) => {
        if (a.isStarred !== b.isStarred) return a.isStarred ? -1 : 1;
        return (b.updatedAt || '').localeCompare(a.updatedAt || '');
      });
  }, [docs, search, filterScope]);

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
      {/* Left Sidebar: Documents / Outline */}
      <aside
        className={`${
          mobileShowEditor ? 'hidden md:flex' : 'flex'
        } w-full md:w-[272px] lg:w-[288px] shrink-0 flex-col border-r border-[#DCE3DF] bg-[#FBFDFC] no-print`}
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
              className="h-8 px-2.5 rounded-[3px] bg-[var(--brand)] hover:bg-[var(--brand-dark)] text-white text-[12px] font-bold inline-flex items-center gap-1 cursor-pointer"
            >
              <Plus className="w-3.5 h-3.5" />
              新規
            </button>
          </div>

          {activeDoc && (
            <div className="flex border border-[#C4D0CA] rounded-[3px] overflow-hidden bg-white">
              <button
                type="button"
                onClick={() => setSidebarTab('list')}
                className={`flex-1 h-7 text-[11.5px] font-bold cursor-pointer ${
                  sidebarTab === 'list' ? 'bg-[var(--brand)] text-white' : 'text-[#444444]'
                }`}
              >
                文書一覧
              </button>
              <button
                type="button"
                onClick={() => setSidebarTab('outline')}
                className={`flex-1 h-7 text-[11.5px] font-bold cursor-pointer ${
                  sidebarTab === 'outline' ? 'bg-[var(--brand)] text-white' : 'text-[#444444]'
                }`}
              >
                概要（{outline.length}）
              </button>
            </div>
          )}

          {sidebarTab === 'list' && (
            <>
              <div className="flex items-center gap-1">
                {(['all', 'mine', 'shared'] as const).map((sc) => (
                  <button
                    key={sc}
                    type="button"
                    onClick={() => setFilterScope(sc)}
                    className={`flex-1 h-7 rounded-[3px] border text-[11px] font-bold cursor-pointer ${
                      filterScope === sc
                        ? 'bg-[var(--brand-tint)] border-[var(--brand)] text-[var(--brand)]'
                        : 'bg-white border-[#DCE3DF] text-[#555555]'
                    }`}
                  >
                    {sc === 'all' ? 'すべて' : sc === 'mine' ? '自分' : '共有'}
                  </button>
                ))}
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
            </>
          )}
        </div>

        <div className="flex-1 overflow-y-auto divide-y divide-[#E7ECE9]">
          {sidebarTab === 'outline' ? (
            outline.length === 0 ? (
              <div className="p-4 text-[12px] text-[#666666]">
                本文に見出し（H1〜H3）を追加すると自動で目次が表示されます。
              </div>
            ) : (
              outline.map((item) => (
                <button
                  key={`${item.index}-${item.text}`}
                  type="button"
                  onClick={() => handleJumpOutline(item.index)}
                  style={{ paddingLeft: `${12 + (item.level - 1) * 14}px` }}
                  className="w-full pr-3 py-2 text-left text-[12.5px] text-[#222222] hover:bg-[var(--brand-tint)] truncate cursor-pointer"
                >
                  {item.text}
                </button>
              ))
            )
          ) : loadingList ? (
            <div className="p-4 text-[12.5px] text-[#666666]">読み込み中...</div>
          ) : filteredDocs.length === 0 ? (
            <div className="p-5 text-center space-y-2">
              <p className="text-[12.5px] text-[#666666]">該当するドキュメントはありません。</p>
              {!search && (
                <button
                  type="button"
                  onClick={() => void handleCreate()}
                  className="h-8 px-3 rounded-[3px] border border-[var(--brand)] text-[var(--brand)] text-[12px] font-bold cursor-pointer"
                >
                  新規作成
                </button>
              )}
            </div>
          ) : (
            filteredDocs.map((doc) => {
              const active = doc.id === selectedId;
              return (
                <div
                  key={doc.id}
                  onClick={() => void openDocument(doc.id)}
                  className={`group px-3 py-2.5 flex items-start gap-2 cursor-pointer transition-colors ${
                    active ? 'bg-[var(--brand-tint)]' : 'hover:bg-[#F2F6F4]'
                  }`}
                >
                  <button
                    type="button"
                    aria-label={doc.isStarred ? 'スター解除' : 'スター'}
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
                    <div className="mt-0.5 flex flex-wrap items-center gap-x-2 gap-y-0.5 text-[11px] text-[#666666] tabular-nums">
                      <span>{formatShortDate(doc.updatedAt)}</span>
                      {doc.isSharedWithMe && (
                        <span className="text-[#1D4E89] font-semibold inline-flex items-center gap-0.5">
                          <Users className="w-2.5 h-2.5" />
                          {doc.myAccess === 'viewer' ? '閲覧のみ' : '共有'}
                        </span>
                      )}
                      {!doc.isSharedWithMe && (doc.sharedWithCount || 0) > 0 && (
                        <span className="text-[var(--brand)] font-semibold inline-flex items-center gap-0.5">
                          <Users className="w-2.5 h-2.5" />
                          {doc.sharedWithCount}人
                        </span>
                      )}
                      {doc.shareEnabled && <span className="text-[var(--brand)] font-semibold">外部公開</span>}
                    </div>
                  </div>
                  {doc.myAccess === 'owner' && (
                    deleteConfirmId === doc.id ? (
                      <div className="flex items-center gap-1 shrink-0" onClick={(e) => e.stopPropagation()}>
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
                          className="h-6 px-1.5 rounded-[2px] border border-[#C4D0CA] bg-white text-[10.5px] cursor-pointer"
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
                        className="p-1 rounded-full text-[#9AA6A0] hover:text-[#C83232] opacity-100 md:opacity-0 md:group-hover:opacity-100 cursor-pointer shrink-0"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    )
                  )}
                </div>
              );
            })
          )}
        </div>
      </aside>

      {/* Main Editor Pane */}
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
                表・画像・文字色・見出し目次・検索置換・ポータル内共同編集に対応。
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
            {/* Top Bar */}
            <div className="shrink-0 px-3 sm:px-4 py-2 border-b border-[#DCE3DF] bg-white flex items-center gap-2 no-print">
              <button
                type="button"
                onClick={() => setMobileShowEditor(false)}
                aria-label="一覧に戻る"
                className="md:hidden h-9 w-9 rounded-full hover:bg-[#F2F6F4] inline-flex items-center justify-center shrink-0 cursor-pointer"
              >
                <ChevronLeft className="w-5 h-5" />
              </button>

              <input
                type="text"
                readOnly={isReadOnly}
                value={title}
                onChange={(e) => {
                  setTitle(e.target.value);
                  scheduleAutosave();
                }}
                aria-label="ドキュメントタイトル"
                className="flex-1 min-w-0 h-9 px-2 rounded-[3px] border border-transparent hover:border-[#DCE3DF] focus:border-[var(--brand)] focus:outline-none text-[15px] font-bold text-[#111111]"
              />

              <button
                type="button"
                onClick={() => setPageWidth((w) => (w === 'a4' ? 'wide' : 'a4'))}
                className="hidden lg:inline-flex h-8 px-2.5 rounded-[3px] border border-[#C4D0CA] hover:bg-[#F5F8F6] text-[11.5px] font-semibold text-[#333333] items-center shrink-0 cursor-pointer"
              >
                {pageWidth === 'a4' ? 'A4幅' : 'ワイド'}
              </button>

              {!isReadOnly && (
                <button
                  type="button"
                  onClick={() => void saveDocument(false)}
                  disabled={saving}
                  className="h-9 px-3 rounded-[3px] bg-[var(--brand)] hover:bg-[var(--brand-dark)] text-white text-[12px] font-bold inline-flex items-center gap-1.5 shrink-0 cursor-pointer disabled:opacity-60"
                >
                  <Save className="w-3.5 h-3.5" />
                  <span className="hidden sm:inline">保存</span>
                </button>
              )}

              <div className="relative shrink-0">
                <button
                  type="button"
                  onClick={() => setExportMenuOpen((v) => !v)}
                  aria-label="書き出し"
                  title="書き出し・印刷"
                  className="h-9 w-9 rounded-full border border-[#C4D0CA] hover:bg-[#F5F8F6] inline-flex items-center justify-center cursor-pointer"
                >
                  <Download className="w-4 h-4" />
                </button>
                {exportMenuOpen && (
                  <div className="absolute right-0 top-full mt-1 w-44 bg-white border border-[#9FB0A8] rounded-[3px] shadow-lg z-40 py-1 text-[12.5px]">
                    <button
                      type="button"
                      onClick={() => {
                        setExportMenuOpen(false);
                        window.print();
                      }}
                      className="w-full px-3 py-2 text-left hover:bg-[#F2F6F4] flex items-center gap-2 cursor-pointer"
                    >
                      <Printer className="w-3.5 h-3.5" />
                      印刷 / PDF保存
                    </button>
                    <button
                      type="button"
                      onClick={() => handleExport('html')}
                      className="w-full px-3 py-2 text-left hover:bg-[#F2F6F4] cursor-pointer"
                    >
                      HTML形式で保存
                    </button>
                    <button
                      type="button"
                      onClick={() => handleExport('txt')}
                      className="w-full px-3 py-2 text-left hover:bg-[#F2F6F4] cursor-pointer"
                    >
                      テキスト形式で保存
                    </button>
                  </div>
                )}
              </div>

              <button
                type="button"
                onClick={() => setShareOpen(true)}
                className={`h-9 px-3 rounded-[3px] border text-[12px] font-bold inline-flex items-center gap-1.5 shrink-0 cursor-pointer ${
                  activeDoc.shareEnabled || (activeDoc.sharedWithCount || 0) > 0
                    ? 'border-[var(--brand)] bg-[var(--brand-tint)] text-[var(--brand)]'
                    : 'border-[#C4D0CA] hover:bg-[#F5F8F6] text-[#222222]'
                }`}
              >
                <Share2 className="w-3.5 h-3.5" />
                <span className="hidden sm:inline">共有</span>
              </button>
            </div>

            {isReadOnly && (
              <div className="shrink-0 px-4 py-1.5 bg-[#EDF4FB] border-b border-[#B6CBE4] text-[12px] font-semibold text-[#1D4E89] no-print">
                閲覧のみ権限で共有されています。編集はできません。
              </div>
            )}

            {/* Google Docs Style Toolbar */}
            {!isReadOnly && (
              <div className="shrink-0 px-2 sm:px-3 py-1.5 border-b border-[#DCE3DF] bg-[#F7FAF8] flex flex-wrap items-center gap-1 no-print">
                <button type="button" onClick={() => execCmd('undo')} title="元に戻す" className="h-8 w-8 rounded-[3px] hover:bg-[#E4ECE8] inline-flex items-center justify-center cursor-pointer">
                  <Undo2 className="w-4 h-4" />
                </button>
                <button type="button" onClick={() => execCmd('redo')} title="やり直す" className="h-8 w-8 rounded-[3px] hover:bg-[#E4ECE8] inline-flex items-center justify-center cursor-pointer">
                  <Redo2 className="w-4 h-4" />
                </button>
                <button type="button" onClick={() => setFindOpen((v) => !v)} title="検索・置換 (Ctrl+F)" className={`h-8 w-8 rounded-[3px] inline-flex items-center justify-center cursor-pointer ${findOpen ? 'bg-[var(--brand-tint)] text-[var(--brand)]' : 'hover:bg-[#E4ECE8]'}`}>
                  <Search className="w-4 h-4" />
                </button>

                <span className="w-px h-5 bg-[#C4D0CA] mx-0.5" />

                <select
                  aria-label="段落スタイル"
                  defaultValue="P"
                  onChange={(e) => {
                    execCmd('formatBlock', e.target.value);
                    e.target.value = 'P';
                  }}
                  className="h-8 px-1.5 rounded-[3px] border border-[#C4D0CA] bg-white text-[12px] cursor-pointer"
                >
                  <option value="P">標準テキスト</option>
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
                  className="h-8 px-1.5 rounded-[3px] border border-[#C4D0CA] bg-white text-[12px] cursor-pointer"
                >
                  {FONT_OPTIONS.map((f) => (
                    <option key={f.value} value={f.value}>{f.label}</option>
                  ))}
                </select>

                <select
                  aria-label="文字サイズ"
                  defaultValue="3"
                  onChange={(e) => {
                    execCmd('fontSize', e.target.value);
                    e.target.value = '3';
                  }}
                  className="h-8 px-1.5 rounded-[3px] border border-[#C4D0CA] bg-white text-[12px] cursor-pointer"
                >
                  <option value="1">11px</option>
                  <option value="2">13px</option>
                  <option value="3">15px</option>
                  <option value="4">17px</option>
                  <option value="5">21px</option>
                  <option value="6">26px</option>
                  <option value="7">34px</option>
                </select>

                <span className="w-px h-5 bg-[#C4D0CA] mx-0.5" />

                <button type="button" onClick={() => execCmd('bold')} title="太字" className="h-8 w-8 rounded-[3px] hover:bg-[#E4ECE8] inline-flex items-center justify-center cursor-pointer"><Bold className="w-4 h-4" /></button>
                <button type="button" onClick={() => execCmd('italic')} title="斜体" className="h-8 w-8 rounded-[3px] hover:bg-[#E4ECE8] inline-flex items-center justify-center cursor-pointer"><Italic className="w-4 h-4" /></button>
                <button type="button" onClick={() => execCmd('underline')} title="下線" className="h-8 w-8 rounded-[3px] hover:bg-[#E4ECE8] inline-flex items-center justify-center cursor-pointer"><Underline className="w-4 h-4" /></button>
                <button type="button" onClick={() => execCmd('strikeThrough')} title="取り消し線" className="h-8 w-8 rounded-[3px] hover:bg-[#E4ECE8] inline-flex items-center justify-center cursor-pointer"><Strikethrough className="w-4 h-4" /></button>

                {/* Text Color */}
                <div className="relative">
                  <button type="button" onClick={() => setColorPopover((c) => (c === 'text' ? null : 'text'))} title="文字色" className="h-8 w-8 rounded-[3px] hover:bg-[#E4ECE8] inline-flex items-center justify-center font-bold text-[13px] cursor-pointer">
                    <span className="border-b-2 border-[#1E5B43] leading-none px-0.5">A</span>
                  </button>
                  {colorPopover === 'text' && (
                    <div className="absolute left-0 top-full mt-1 p-2 bg-white border border-[#9FB0A8] rounded-[3px] shadow-lg flex gap-1.5 z-40">
                      {TEXT_COLORS.map((col) => (
                        <button key={col} type="button" style={{ backgroundColor: col }} onClick={() => { execCmd('foreColor', col); setColorPopover(null); }} className="w-5 h-5 rounded-full border border-black/20 cursor-pointer" />
                      ))}
                    </div>
                  )}
                </div>

                {/* Highlight */}
                <div className="relative">
                  <button type="button" onClick={() => setColorPopover((c) => (c === 'bg' ? null : 'bg'))} title="蛍光ペン" className="h-8 w-8 rounded-[3px] hover:bg-[#E4ECE8] inline-flex items-center justify-center cursor-pointer">
                    <Highlighter className="w-4 h-4" />
                  </button>
                  {colorPopover === 'bg' && (
                    <div className="absolute left-0 top-full mt-1 p-2 bg-white border border-[#9FB0A8] rounded-[3px] shadow-lg flex gap-1.5 z-40">
                      {HIGHLIGHT_COLORS.map((col) => (
                        <button key={col} type="button" style={{ backgroundColor: col === 'transparent' ? '#FFFFFF' : col }} onClick={() => { execCmd('hiliteColor', col); setColorPopover(null); }} className="w-5 h-5 rounded-full border border-black/20 cursor-pointer" />
                      ))}
                    </div>
                  )}
                </div>

                <span className="w-px h-5 bg-[#C4D0CA] mx-0.5" />

                <button type="button" onClick={() => execCmd('justifyLeft')} title="左揃え" className="h-8 w-8 rounded-[3px] hover:bg-[#E4ECE8] inline-flex items-center justify-center cursor-pointer"><AlignLeft className="w-4 h-4" /></button>
                <button type="button" onClick={() => execCmd('justifyCenter')} title="中央揃え" className="h-8 w-8 rounded-[3px] hover:bg-[#E4ECE8] inline-flex items-center justify-center cursor-pointer"><AlignCenter className="w-4 h-4" /></button>
                <button type="button" onClick={() => execCmd('justifyRight')} title="右揃え" className="h-8 w-8 rounded-[3px] hover:bg-[#E4ECE8] inline-flex items-center justify-center cursor-pointer"><AlignRight className="w-4 h-4" /></button>
                <button type="button" onClick={() => execCmd('justifyFull')} title="両端揃え" className="h-8 w-8 rounded-[3px] hover:bg-[#E4ECE8] inline-flex items-center justify-center cursor-pointer"><AlignJustify className="w-4 h-4" /></button>

                <select
                  aria-label="行間"
                  value={lineHeight}
                  onChange={(e) => {
                    setLineHeight(e.target.value);
                    scheduleAutosave();
                  }}
                  className="h-8 px-1.5 rounded-[3px] border border-[#C4D0CA] bg-white text-[11.5px] cursor-pointer"
                >
                  <option value="1.3">行間 1.3</option>
                  <option value="1.5">行間 1.5</option>
                  <option value="1.8">行間 1.8</option>
                  <option value="2.1">行間 2.1</option>
                </select>

                <span className="w-px h-5 bg-[#C4D0CA] mx-0.5" />

                <button type="button" onClick={() => execCmd('insertUnorderedList')} title="箇条書き" className="h-8 w-8 rounded-[3px] hover:bg-[#E4ECE8] inline-flex items-center justify-center cursor-pointer"><List className="w-4 h-4" /></button>
                <button type="button" onClick={() => execCmd('insertOrderedList')} title="番号付きリスト" className="h-8 w-8 rounded-[3px] hover:bg-[#E4ECE8] inline-flex items-center justify-center cursor-pointer"><ListOrdered className="w-4 h-4" /></button>
                <button type="button" onClick={() => execCmd('outdent')} title="インデント解除" className="h-8 w-8 rounded-[3px] hover:bg-[#E4ECE8] inline-flex items-center justify-center cursor-pointer"><IndentDecrease className="w-4 h-4" /></button>
                <button type="button" onClick={() => execCmd('indent')} title="インデント" className="h-8 w-8 rounded-[3px] hover:bg-[#E4ECE8] inline-flex items-center justify-center cursor-pointer"><IndentIncrease className="w-4 h-4" /></button>
                <button type="button" onClick={() => execCmd('formatBlock', 'BLOCKQUOTE')} title="引用" className="h-8 w-8 rounded-[3px] hover:bg-[#E4ECE8] inline-flex items-center justify-center cursor-pointer"><Quote className="w-4 h-4" /></button>
                <button type="button" onClick={() => execCmd('insertHorizontalRule')} title="区切り線" className="h-8 w-8 rounded-[3px] hover:bg-[#E4ECE8] inline-flex items-center justify-center cursor-pointer"><Minus className="w-4 h-4" /></button>

                <span className="w-px h-5 bg-[#C4D0CA] mx-0.5" />

                <button type="button" onClick={() => setLinkPopoverOpen((v) => !v)} title="リンク挿入" className="h-8 w-8 rounded-[3px] hover:bg-[#E4ECE8] inline-flex items-center justify-center cursor-pointer"><Link2 className="w-4 h-4" /></button>

                <input
                  ref={imageInputRef}
                  type="file"
                  accept="image/png,image/jpeg,image/webp,image/gif"
                  className="hidden"
                  onChange={(e) => {
                    const f = e.target.files?.[0];
                    if (f) void handleInsertImage(f);
                  }}
                />
                <button type="button" onClick={() => imageInputRef.current?.click()} title="画像挿入" className="h-8 w-8 rounded-[3px] hover:bg-[#E4ECE8] inline-flex items-center justify-center cursor-pointer"><ImagePlus className="w-4 h-4" /></button>

                <div className="relative">
                  <button type="button" onClick={() => setTablePickerOpen((v) => !v)} title="表を挿入" className="h-8 w-8 rounded-[3px] hover:bg-[#E4ECE8] inline-flex items-center justify-center cursor-pointer">
                    <Table2 className="w-4 h-4" />
                  </button>
                  {tablePickerOpen && (
                    <div className="absolute right-0 sm:left-0 top-full mt-1 p-2.5 bg-white border border-[#9FB0A8] rounded-[3px] shadow-lg z-40 space-y-1.5">
                      <div className="text-[11px] font-bold text-[#444444] text-center tabular-nums">
                        {tableHover.r} × {tableHover.c} の表を挿入
                      </div>
                      <div className="grid grid-cols-6 gap-1">
                        {Array.from({ length: 6 }).map((_, r) =>
                          Array.from({ length: 6 }).map((__, c) => {
                            const lit = r < tableHover.r && c < tableHover.c;
                            return (
                              <button
                                key={`${r}-${c}`}
                                type="button"
                                onMouseEnter={() => setTableHover({ r: r + 1, c: c + 1 })}
                                onClick={() => handleInsertTable(r + 1, c + 1)}
                                className={`w-4 h-4 border cursor-pointer ${
                                  lit ? 'bg-[var(--brand-tint)] border-[var(--brand)]' : 'bg-white border-[#C4D0CA]'
                                }`}
                              />
                            );
                          })
                        )}
                      </div>
                    </div>
                  )}
                </div>

                <button type="button" onClick={() => execCmd('removeFormat')} title="書式をクリア" className="h-8 w-8 rounded-[3px] hover:bg-[#E4ECE8] inline-flex items-center justify-center cursor-pointer"><RemoveFormatting className="w-4 h-4" /></button>
              </div>
            )}

            {/* Link Popover */}
            {linkPopoverOpen && !isReadOnly && (
              <div className="shrink-0 px-3 py-2 border-b border-[#DCE3DF] bg-[#F4F8F6] flex flex-wrap items-center gap-2 no-print">
                <input
                  type="url"
                  value={linkUrl}
                  onChange={(e) => setLinkUrl(e.target.value)}
                  placeholder="https://example.com"
                  className="flex-1 min-w-[200px] h-8 px-2.5 rounded-[3px] border border-[#C4D0CA] bg-white text-[12.5px]"
                />
                <button type="button" onClick={applyLink} className="h-8 px-3 rounded-[3px] bg-[var(--brand)] text-white text-[12px] font-bold cursor-pointer">
                  挿入
                </button>
                <button type="button" onClick={() => { execCmd('unlink'); setLinkPopoverOpen(false); }} className="h-8 px-2.5 rounded-[3px] border border-[#C4D0CA] bg-white text-[12px] cursor-pointer">
                  解除
                </button>
                <button type="button" onClick={() => setLinkPopoverOpen(false)} className="h-8 w-8 rounded-full hover:bg-[#E2E8E5] inline-flex items-center justify-center cursor-pointer">
                  <X className="w-4 h-4" />
                </button>
              </div>
            )}

            {/* Find & Replace Bar */}
            {findOpen && (
              <div className="shrink-0 px-3 py-2 border-b border-[#DCE3DF] bg-[#FBFDFC] flex flex-wrap items-center gap-2 no-print">
                <input
                  type="text"
                  value={findQuery}
                  onChange={(e) => setFindQuery(e.target.value)}
                  placeholder="検索語"
                  className="w-40 h-8 px-2.5 rounded-[3px] border border-[#C4D0CA] bg-white text-[12.5px]"
                />
                {!isReadOnly && (
                  <>
                    <input
                      type="text"
                      value={replaceQuery}
                      onChange={(e) => setReplaceQuery(e.target.value)}
                      placeholder="置換後の文字"
                      className="w-40 h-8 px-2.5 rounded-[3px] border border-[#C4D0CA] bg-white text-[12.5px]"
                    />
                    <button
                      type="button"
                      onClick={handleReplaceAll}
                      className="h-8 px-3 rounded-[3px] bg-[var(--brand)] text-white text-[12px] font-bold cursor-pointer"
                    >
                      すべて置換
                    </button>
                  </>
                )}
                <button type="button" onClick={() => setFindOpen(false)} className="ml-auto h-8 w-8 rounded-full hover:bg-[#E2E8E5] inline-flex items-center justify-center cursor-pointer">
                  <X className="w-4 h-4" />
                </button>
              </div>
            )}

            {errorMsg && (
              <div className="shrink-0 px-4 py-2 bg-[#FDF2F2] border-b border-[#E5B8B8] text-[12px] text-[#A82020] no-print">
                {errorMsg}
              </div>
            )}

            {/* Paper Area */}
            <div className="flex-1 overflow-y-auto bg-[#F0F3F1] p-3 sm:p-6 md:p-8 no-print">
              <div
                className={`${
                  pageWidth === 'wide' ? 'max-w-[1160px]' : 'max-w-[820px]'
                } min-h-[760px] mx-auto bg-white border border-[#D4DDD8] rounded-[3px] shadow-[0_1px_6px_rgba(0,0,0,0.05)] px-5 py-7 sm:px-12 sm:py-12 transition-[max-width] duration-150`}
              >
                <div
                  ref={editorRef}
                  contentEditable={!isReadOnly}
                  suppressContentEditableWarning
                  onInput={() => scheduleAutosave()}
                  style={{ fontFamily: getFontCss(fontFamily), lineHeight }}
                  className="min-h-[640px] text-[14.5px] sm:text-[15px] text-[#1A1A1A] focus:outline-none [&_h1]:text-[26px] [&_h1]:font-bold [&_h1]:mt-5 [&_h1]:mb-2 [&_h2]:text-[20px] [&_h2]:font-bold [&_h2]:mt-4 [&_h2]:mb-2 [&_h3]:text-[16px] [&_h3]:font-bold [&_h3]:mt-3 [&_h3]:mb-1.5 [&_p]:my-2 [&_ul]:list-disc [&_ul]:pl-6 [&_ul]:my-2 [&_ol]:list-decimal [&_ol]:pl-6 [&_ol]:my-2 [&_blockquote]:border-l-4 [&_blockquote]:border-[var(--brand)] [&_blockquote]:pl-4 [&_blockquote]:py-1 [&_blockquote]:my-3 [&_blockquote]:text-[#444444] [&_blockquote]:bg-[#F7FAF8] [&_a]:text-[var(--brand)] [&_a]:underline [&_table]:w-full [&_table]:border-collapse [&_table]:my-3 [&_th]:border [&_th]:border-[#9FB0A8] [&_th]:bg-[#F2F6F4] [&_th]:px-2.5 [&_th]:py-1.5 [&_td]:border [&_td]:border-[#9FB0A8] [&_td]:px-2.5 [&_td]:py-1.5"
                />
              </div>
            </div>

            {/* Bottom Status Bar */}
            <div className="shrink-0 h-7 px-3 sm:px-4 border-t border-[#DCE3DF] bg-[#FBFDFC] flex items-center justify-between text-[11px] text-[#555555] tabular-nums no-print">
              <div className="flex items-center gap-3">
                <span>{charCount.toLocaleString()} 文字</span>
                <span className="hidden sm:inline">{wordCount.toLocaleString()} 語</span>
              </div>
              <div>
                {saving ? '保存中...' : statusMsg || (dirty ? '未保存（自動保存待機）' : 'すべての変更を保存しました')}
              </div>
            </div>

            {/* Printable Output */}
            <div className="hidden print:block p-8 bg-white">
              <h1 className="text-[20pt] font-bold text-[#111111] pb-3 mb-4 border-b border-[#CCCCCC]">
                {title || '無題のドキュメント'}
              </h1>
              <div style={{ fontFamily: getFontCss(fontFamily), lineHeight }}>
                <SafePrintableHtmlContent html={printableHtml} allowExternalImages={false} />
              </div>
            </div>
          </>
        ) : null}
      </section>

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
            setDocs((prev) =>
              prev.map((d) => (d.id === activeDoc.id ? { ...d, sharedWithCount: count } : d))
            );
          }}
        />
      )}
    </div>
  );
}
