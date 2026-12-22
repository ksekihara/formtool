import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  AlignCenter,
  AlignLeft,
  AlignRight,
  Bold,
  ChevronLeft,
  Download,
  Plus,
  Printer,
  Save,
  Search,
  Share2,
  Star,
  Table2,
  Trash2,
} from 'lucide-react';
import { WorkspaceShareModal } from './WorkspaceShareModal';
import { workspaceApi } from '../lib/workspaceApi';
import {
  cellKey,
  colIndexToLabel,
  evaluateSheetCell,
  exportSheetToCsv,
  formatSheetDisplayValue,
} from '../lib/sheetFormula';
import type {
  SheetCellFormat,
  SheetContentData,
  WorkspaceDocumentRecord,
  WorkspaceDocumentSummary,
} from '../types/workspace';

interface WorkspaceSheetsPageProps {
  token: string | null;
}

const DEFAULT_COLS = 14;
const DEFAULT_ROWS = 35;

const BG_SWATCHES = [
  { label: 'なし', value: '' },
  { label: '薄緑', value: '#EAF4EE' },
  { label: '薄青', value: '#EBF2F9' },
  { label: '薄黄', value: '#FEF8E3' },
  { label: '薄灰', value: '#F1F3F2' },
];

function defaultSheetData(): SheetContentData {
  return {
    colCount: DEFAULT_COLS,
    rowCount: DEFAULT_ROWS,
    cells: {},
    formats: {},
  };
}

function parseSheetContent(json: string): SheetContentData {
  try {
    const parsed = JSON.parse(json) as Partial<SheetContentData>;
    return {
      colCount: Math.max(4, Math.min(40, Number(parsed.colCount) || DEFAULT_COLS)),
      rowCount: Math.max(5, Math.min(200, Number(parsed.rowCount) || DEFAULT_ROWS)),
      cells: parsed.cells && typeof parsed.cells === 'object' ? parsed.cells : {},
      formats: parsed.formats && typeof parsed.formats === 'object' ? parsed.formats : {},
    };
  } catch {
    return defaultSheetData();
  }
}

function formatShortDate(iso: string): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '';
  return `${d.getMonth() + 1}/${d.getDate()} ${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
}

export function WorkspaceSheetsPage({ token }: WorkspaceSheetsPageProps) {
  const [sheets, setSheets] = useState<WorkspaceDocumentSummary[]>([]);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [activeDoc, setActiveDoc] = useState<WorkspaceDocumentRecord | null>(null);
  const [title, setTitle] = useState('');
  const [sheetData, setSheetData] = useState<SheetContentData>(defaultSheetData());
  const [activeCell, setActiveCell] = useState<{ col: number; row: number }>({ col: 0, row: 0 });
  const [editingCell, setEditingCell] = useState<string | null>(null);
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

  const autosaveTimerRef = useRef<number | null>(null);
  const formulaInputRef = useRef<HTMLInputElement | null>(null);

  const loadList = useCallback(async () => {
    setLoadingList(true);
    try {
      const res = await workspaceApi.listDocuments(token, 'sheet');
      setSheets(res.documents || []);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : '一覧の読み込みに失敗しました。');
    } finally {
      setLoadingList(false);
    }
  }, [token]);

  useEffect(() => {
    void loadList();
  }, [loadList]);

  const openSheet = useCallback(
    async (id: string) => {
      setLoadingDoc(true);
      setErrorMsg(null);
      setStatusMsg(null);
      setMobileShowEditor(true);
      try {
        const res = await workspaceApi.getDocument(token, id);
        const doc = res.document;
        setSelectedId(doc.id);
        setActiveDoc(doc);
        setTitle(doc.title);
        setSheetData(parseSheetContent(doc.contentJson));
        setActiveCell({ col: 0, row: 0 });
        setEditingCell(null);
        setDirty(false);
      } catch (err) {
        setErrorMsg(err instanceof Error ? err.message : 'シートの読み込みに失敗しました。');
      } finally {
        setLoadingDoc(false);
      }
    },
    [token]
  );

  const saveSheet = useCallback(
    async (dataOverride?: SheetContentData, titleOverride?: string, silent = false) => {
      if (!activeDoc) return;
      const payloadData = dataOverride ?? sheetData;
      const nextTitle = (titleOverride ?? title).trim() || '無題のスプレッドシート';
      setSaving(true);
      if (!silent) setErrorMsg(null);
      try {
        const res = await workspaceApi.updateDocument(token, activeDoc.id, {
          title: nextTitle,
          contentJson: JSON.stringify(payloadData),
        });
        setActiveDoc(res.document);
        setDirty(false);
        setSheets((prev) =>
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
    [token, activeDoc, sheetData, title]
  );

  const scheduleAutosave = useCallback(
    (nextData: SheetContentData, nextTitle: string) => {
      setDirty(true);
      if (autosaveTimerRef.current) window.clearTimeout(autosaveTimerRef.current);
      autosaveTimerRef.current = window.setTimeout(() => {
        void saveSheet(nextData, nextTitle, true);
      }, 1600);
    },
    [saveSheet]
  );

  useEffect(() => {
    return () => {
      if (autosaveTimerRef.current) window.clearTimeout(autosaveTimerRef.current);
    };
  }, []);

  const handleCreate = async () => {
    setErrorMsg(null);
    const initial = defaultSheetData();
    try {
      const res = await workspaceApi.createDocument(token, {
        docType: 'sheet',
        title: '無題のスプレッドシート',
        contentJson: JSON.stringify(initial),
      });
      const created = res.document;
      setSheets((prev) => [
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
      setSheetData(initial);
      setActiveCell({ col: 0, row: 0 });
      setEditingCell(null);
      setDirty(false);
      setMobileShowEditor(true);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : '新規作成に失敗しました。');
    }
  };

  const handleToggleStar = async (doc: WorkspaceDocumentSummary) => {
    try {
      const res = await workspaceApi.updateDocument(token, doc.id, { isStarred: !doc.isStarred });
      setSheets((prev) => prev.map((d) => (d.id === doc.id ? { ...d, isStarred: res.document.isStarred } : d)));
    } catch {
      // ignore
    }
  };

  const handleDelete = async (id: string) => {
    try {
      await workspaceApi.deleteDocument(token, id);
      setSheets((prev) => prev.filter((d) => d.id !== id));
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

  const activeKey = cellKey(activeCell.col, activeCell.row);
  const activeRaw = sheetData.cells[activeKey] ?? '';
  const activeFmt = sheetData.formats[activeKey] ?? {};

  const updateCellValue = (key: string, val: string) => {
    setSheetData((prev) => {
      const nextCells = { ...prev.cells };
      if (val === '') {
        delete nextCells[key];
      } else {
        nextCells[key] = val;
      }
      const next = { ...prev, cells: nextCells };
      scheduleAutosave(next, title);
      return next;
    });
  };

  const updateCellFormat = (patch: Partial<SheetCellFormat>) => {
    setSheetData((prev) => {
      const current = prev.formats[activeKey] ?? {};
      const merged: SheetCellFormat = { ...current, ...patch };
      if (!merged.bg) delete merged.bg;
      const next = {
        ...prev,
        formats: { ...prev.formats, [activeKey]: merged },
      };
      scheduleAutosave(next, title);
      return next;
    });
  };

  const addRows = () => {
    setSheetData((prev) => {
      const next = { ...prev, rowCount: Math.min(200, prev.rowCount + 10) };
      scheduleAutosave(next, title);
      return next;
    });
  };

  const addCols = () => {
    setSheetData((prev) => {
      const next = { ...prev, colCount: Math.min(40, prev.colCount + 4) };
      scheduleAutosave(next, title);
      return next;
    });
  };

  const handleExportCsv = () => {
    const csv = exportSheetToCsv(sheetData.colCount, sheetData.rowCount, sheetData.cells);
    const blob = new Blob([csv], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `${(title || 'spreadsheet').replace(/[\\/:*?"<>|]/g, '_')}.csv`;
    document.body.appendChild(a);
    a.click();
    a.remove();
    URL.revokeObjectURL(url);
  };

  const handleCellKeyDown = (e: React.KeyboardEvent, col: number, row: number) => {
    if (editingCell) {
      if (e.key === 'Enter') {
        e.preventDefault();
        setEditingCell(null);
        setActiveCell({ col, row: Math.min(sheetData.rowCount - 1, row + 1) });
      } else if (e.key === 'Escape') {
        e.preventDefault();
        setEditingCell(null);
      } else if (e.key === 'Tab') {
        e.preventDefault();
        setEditingCell(null);
        setActiveCell({
          col: e.shiftKey ? Math.max(0, col - 1) : Math.min(sheetData.colCount - 1, col + 1),
          row,
        });
      }
      return;
    }

    if (e.key === 'ArrowDown') {
      e.preventDefault();
      setActiveCell({ col, row: Math.min(sheetData.rowCount - 1, row + 1) });
    } else if (e.key === 'ArrowUp') {
      e.preventDefault();
      setActiveCell({ col, row: Math.max(0, row - 1) });
    } else if (e.key === 'ArrowRight' || e.key === 'Tab') {
      e.preventDefault();
      setActiveCell({ col: Math.min(sheetData.colCount - 1, col + 1), row });
    } else if (e.key === 'ArrowLeft') {
      e.preventDefault();
      setActiveCell({ col: Math.max(0, col - 1), row });
    } else if (e.key === 'Enter' || e.key === 'F2') {
      e.preventDefault();
      setEditingCell(cellKey(col, row));
    } else if (e.key === 'Backspace' || e.key === 'Delete') {
      e.preventDefault();
      updateCellValue(cellKey(col, row), '');
    }
  };

  const filteredSheets = useMemo(() => {
    const q = search.trim().toLowerCase();
    const list = q ? sheets.filter((d) => d.title.toLowerCase().includes(q)) : sheets;
    return [...list].sort((a, b) => {
      if (a.isStarred !== b.isStarred) return a.isStarred ? -1 : 1;
      return (b.updatedAt || '').localeCompare(a.updatedAt || '');
    });
  }, [sheets, search]);

  const handleToggleShare = async (enabled: boolean) => {
    if (!activeDoc) return;
    setShareBusy(true);
    try {
      const res = await workspaceApi.updateDocument(token, activeDoc.id, { shareEnabled: enabled });
      setActiveDoc(res.document);
      setSheets((prev) =>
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
      setSheets((prev) =>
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

  // Determine used bounds for clean printing
  const printBounds = useMemo(() => {
    let maxR = 12;
    let maxC = 6;
    for (const key of Object.keys(sheetData.cells)) {
      if (!(sheetData.cells[key] ?? '').trim()) continue;
      const m = /^([A-Z]+)(\d+)$/.exec(key);
      if (!m) continue;
      let c = 0;
      for (let i = 0; i < m[1].length; i++) c = c * 26 + (m[1].charCodeAt(i) - 64);
      const r = parseInt(m[2], 10);
      if (c > maxC) maxC = c;
      if (r > maxR) maxR = r;
    }
    return { rows: Math.min(sheetData.rowCount, maxR + 1), cols: Math.min(sheetData.colCount, maxC + 1) };
  }, [sheetData]);

  return (
    <div className="flex-1 flex min-h-0 bg-white print-reset-height">
      {/* Left List */}
      <aside
        className={`${
          mobileShowEditor ? 'hidden md:flex' : 'flex'
        } w-full md:w-[272px] lg:w-[292px] shrink-0 flex-col border-r border-[#DCE3DF] bg-[#FBFDFC] no-print`}
      >
        <div className="p-3 border-b border-[#DCE3DF] space-y-2.5">
          <div className="flex items-center justify-between gap-2">
            <h1 className="text-[15px] font-bold text-[#111111] flex items-center gap-1.5">
              <Table2 className="w-4 h-4 text-[var(--brand)]" />
              スプレッドシート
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
              className="w-full h-9 pl-8 pr-2.5 rounded-[3px] border border-[#C4D0CA] bg-white text-[12.5px] text-[#222222] placeholder:text-[#8A9791] focus:outline-none focus:border-[var(--brand)]"
            />
          </div>
        </div>

        <div className="flex-1 overflow-y-auto divide-y divide-[#E7ECE9]">
          {loadingList ? (
            <div className="p-4 text-[12.5px] text-[#666666]">読み込み中...</div>
          ) : filteredSheets.length === 0 ? (
            <div className="p-5 text-center space-y-2">
              <p className="text-[12.5px] text-[#666666]">
                {search ? '一致するシートはありません。' : 'まだスプレッドシートがありません。'}
              </p>
              {!search && (
                <button
                  type="button"
                  onClick={() => void handleCreate()}
                  className="h-8 px-3 rounded-[3px] border border-[var(--brand)] text-[var(--brand)] hover:bg-[var(--brand-tint)] text-[12px] font-bold cursor-pointer"
                >
                  最初のシートを作成
                </button>
              )}
            </div>
          ) : (
            filteredSheets.map((doc) => {
              const active = doc.id === selectedId;
              return (
                <div
                  key={doc.id}
                  onClick={() => void openSheet(doc.id)}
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
                      {doc.title || '無題のスプレッドシート'}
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

      {/* Right Grid Pane */}
      <section
        className={`${
          mobileShowEditor ? 'flex' : 'hidden md:flex'
        } flex-1 min-w-0 flex-col bg-white print-reset-height`}
      >
        {!activeDoc && !loadingDoc ? (
          <div className="flex-1 flex flex-col items-center justify-center p-6 text-center space-y-3 no-print">
            <div className="w-12 h-12 rounded-full bg-[var(--brand-tint)] text-[var(--brand)] flex items-center justify-center">
              <Table2 className="w-6 h-6" />
            </div>
            <div className="space-y-1">
              <p className="text-[15px] font-bold text-[#111111]">スプレッドシート</p>
              <p className="text-[12.5px] text-[#666666]">
                =SUM / =AVERAGE / =IF / =MIN / =MAX / =COUNT などの数式に対応しています。
              </p>
            </div>
            <button
              type="button"
              onClick={() => void handleCreate()}
              className="h-10 px-4 rounded-[3px] bg-[var(--brand)] hover:bg-[var(--brand-dark)] text-white text-[13px] font-bold inline-flex items-center gap-1.5 cursor-pointer"
            >
              <Plus className="w-4 h-4" />
              新規シート作成
            </button>
          </div>
        ) : loadingDoc ? (
          <div className="flex-1 flex items-center justify-center p-6 text-[13px] text-[#666666]">
            読み込み中...
          </div>
        ) : activeDoc ? (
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
                  scheduleAutosave(sheetData, next);
                }}
                aria-label="シートタイトル"
                className="flex-1 min-w-0 h-9 px-2 rounded-[3px] border border-transparent hover:border-[#DCE3DF] focus:border-[var(--brand)] focus:outline-none text-[15px] font-bold text-[#111111]"
              />
              <span className="hidden sm:inline text-[11px] text-[#666666] whitespace-nowrap shrink-0">
                {saving ? '保存中...' : statusMsg || (dirty ? '未保存' : '保存済')}
              </span>
              <button
                type="button"
                onClick={() => void saveSheet(undefined, undefined, false)}
                disabled={saving}
                className="h-9 px-2.5 sm:px-3 rounded-[3px] bg-[var(--brand)] hover:bg-[var(--brand-dark)] text-white text-[12px] font-bold inline-flex items-center gap-1.5 shrink-0 cursor-pointer disabled:opacity-60"
              >
                <Save className="w-3.5 h-3.5" />
                <span className="hidden sm:inline">保存</span>
              </button>
              <button
                type="button"
                onClick={handleExportCsv}
                title="CSVダウンロード"
                aria-label="CSVダウンロード"
                className="h-9 w-9 rounded-full border border-[#C4D0CA] hover:bg-[#F5F8F6] text-[#222222] inline-flex items-center justify-center shrink-0 cursor-pointer"
              >
                <Download className="w-4 h-4" />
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

            {/* Format Toolbar */}
            <div className="shrink-0 px-2 sm:px-3 py-1.5 border-b border-[#DCE3DF] bg-[#F7FAF8] flex items-center gap-1 overflow-x-auto no-print">
              <button
                type="button"
                onClick={() => updateCellFormat({ bold: !activeFmt.bold })}
                aria-label="太字"
                className={`h-8 w-8 rounded-[3px] inline-flex items-center justify-center shrink-0 cursor-pointer ${
                  activeFmt.bold ? 'bg-[var(--brand-tint)] text-[var(--brand)]' : 'hover:bg-[#E4ECE8] text-[#333333]'
                }`}
              >
                <Bold className="w-4 h-4" />
              </button>
              <button
                type="button"
                onClick={() => updateCellFormat({ align: 'left' })}
                aria-label="左揃え"
                className={`h-8 w-8 rounded-[3px] inline-flex items-center justify-center shrink-0 cursor-pointer ${
                  activeFmt.align === 'left' ? 'bg-[var(--brand-tint)] text-[var(--brand)]' : 'hover:bg-[#E4ECE8] text-[#333333]'
                }`}
              >
                <AlignLeft className="w-4 h-4" />
              </button>
              <button
                type="button"
                onClick={() => updateCellFormat({ align: 'center' })}
                aria-label="中央揃え"
                className={`h-8 w-8 rounded-[3px] inline-flex items-center justify-center shrink-0 cursor-pointer ${
                  activeFmt.align === 'center' ? 'bg-[var(--brand-tint)] text-[var(--brand)]' : 'hover:bg-[#E4ECE8] text-[#333333]'
                }`}
              >
                <AlignCenter className="w-4 h-4" />
              </button>
              <button
                type="button"
                onClick={() => updateCellFormat({ align: 'right' })}
                aria-label="右揃え"
                className={`h-8 w-8 rounded-[3px] inline-flex items-center justify-center shrink-0 cursor-pointer ${
                  activeFmt.align === 'right' ? 'bg-[var(--brand-tint)] text-[var(--brand)]' : 'hover:bg-[#E4ECE8] text-[#333333]'
                }`}
              >
                <AlignRight className="w-4 h-4" />
              </button>

              <span className="w-px h-5 bg-[#C4D0CA] mx-1 shrink-0" aria-hidden="true" />

              <select
                aria-label="表示形式"
                value={activeFmt.fmt || 'text'}
                onChange={(e) => updateCellFormat({ fmt: e.target.value as SheetCellFormat['fmt'] })}
                className="h-8 px-2 rounded-[3px] border border-[#C4D0CA] bg-white text-[12px] text-[#222222] shrink-0 cursor-pointer"
              >
                <option value="text">標準</option>
                <option value="number">数値</option>
                <option value="yen">円（¥）</option>
                <option value="percent">％</option>
              </select>

              <div className="flex items-center gap-1 ml-1 shrink-0">
                {BG_SWATCHES.map((sw) => (
                  <button
                    key={sw.label}
                    type="button"
                    title={`背景色: ${sw.label}`}
                    aria-label={`背景色: ${sw.label}`}
                    onClick={() => updateCellFormat({ bg: sw.value })}
                    style={{ backgroundColor: sw.value || '#FFFFFF' }}
                    className={`w-5 h-5 rounded-full border cursor-pointer ${
                      (activeFmt.bg || '') === sw.value ? 'border-[var(--brand)] ring-1 ring-[var(--brand)]' : 'border-[#B8C4BE]'
                    }`}
                  />
                ))}
              </div>

              <span className="w-px h-5 bg-[#C4D0CA] mx-1 shrink-0" aria-hidden="true" />

              <button
                type="button"
                onClick={addRows}
                className="h-8 px-2 rounded-[3px] border border-[#C4D0CA] bg-white hover:bg-[#EEF2F0] text-[11.5px] font-semibold text-[#222222] whitespace-nowrap shrink-0 cursor-pointer"
              >
                +10行
              </button>
              <button
                type="button"
                onClick={addCols}
                className="h-8 px-2 rounded-[3px] border border-[#C4D0CA] bg-white hover:bg-[#EEF2F0] text-[11.5px] font-semibold text-[#222222] whitespace-nowrap shrink-0 cursor-pointer"
              >
                +4列
              </button>
            </div>

            {/* Formula Bar */}
            <div className="shrink-0 px-2 sm:px-3 py-1.5 border-b border-[#DCE3DF] bg-white flex items-center gap-2 no-print">
              <div className="w-14 h-8 rounded-[3px] border border-[#C4D0CA] bg-[#F4F6F5] flex items-center justify-center text-[12px] font-bold text-[#222222] tabular-nums shrink-0">
                {activeKey}
              </div>
              <span className="text-[12px] font-serif italic text-[#7A8781] shrink-0 select-none">fx</span>
              <input
                ref={formulaInputRef}
                type="text"
                value={activeRaw}
                onChange={(e) => updateCellValue(activeKey, e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') {
                    e.preventDefault();
                    setActiveCell((prev) => ({ col: prev.col, row: Math.min(sheetData.rowCount - 1, prev.row + 1) }));
                  }
                }}
                placeholder="値または数式を入力（例: =SUM(A1:A5)）"
                className="flex-1 min-w-0 h-8 px-2.5 rounded-[3px] border border-[#DCE3DF] focus:border-[var(--brand)] focus:outline-none text-[13px] text-[#111111] tabular-nums"
              />
            </div>

            {errorMsg && (
              <div className="shrink-0 px-4 py-2 bg-[#FDF2F2] border-b border-[#E5B8B8] text-[12px] text-[#A82020] no-print">
                {errorMsg}
              </div>
            )}

            {/* Spreadsheet Grid */}
            <div className="flex-1 overflow-auto no-print">
              <table className="border-collapse table-fixed bg-white">
                <thead>
                  <tr>
                    <th className="sticky top-0 left-0 z-30 w-10 h-7 bg-[#EEF2F0] border-b border-r border-[#C4D0CA] text-[11px] font-semibold text-[#666666]" />
                    {Array.from({ length: sheetData.colCount }).map((_, c) => (
                      <th
                        key={c}
                        className={`sticky top-0 z-20 w-[112px] h-7 border-b border-r border-[#C4D0CA] text-[11.5px] font-semibold text-center select-none ${
                          activeCell.col === c ? 'bg-[var(--brand-tint)] text-[var(--brand)]' : 'bg-[#EEF2F0] text-[#444444]'
                        }`}
                      >
                        {colIndexToLabel(c)}
                      </th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  {Array.from({ length: sheetData.rowCount }).map((_, r) => (
                    <tr key={r}>
                      <th
                        className={`sticky left-0 z-10 w-10 h-8 border-b border-r border-[#C4D0CA] text-[11px] font-semibold text-center tabular-nums select-none ${
                          activeCell.row === r ? 'bg-[var(--brand-tint)] text-[var(--brand)]' : 'bg-[#EEF2F0] text-[#555555]'
                        }`}
                      >
                        {r + 1}
                      </th>
                      {Array.from({ length: sheetData.colCount }).map((_, c) => {
                        const key = cellKey(c, r);
                        const raw = sheetData.cells[key] ?? '';
                        const fmt = sheetData.formats[key];
                        const isSelected = activeCell.col === c && activeCell.row === r;
                        const isEditing = editingCell === key;
                        const evaluated = raw.startsWith('=') ? evaluateSheetCell(key, sheetData.cells) : raw;
                        const display = isEditing ? raw : formatSheetDisplayValue(raw, evaluated, fmt);
                        const defaultAlign =
                          fmt?.align ||
                          (typeof evaluated === 'number' && !Number.isNaN(evaluated) ? 'right' : 'left');

                        return (
                          <td
                            key={key}
                            tabIndex={0}
                            onClick={() => setActiveCell({ col: c, row: r })}
                            onDoubleClick={() => {
                              setActiveCell({ col: c, row: r });
                              setEditingCell(key);
                            }}
                            onKeyDown={(e) => handleCellKeyDown(e, c, r)}
                            style={{ backgroundColor: fmt?.bg || '#FFFFFF' }}
                            className={`w-[112px] h-8 p-0 border-b border-r border-[#DCE3DF] relative outline-none ${
                              isSelected ? 'ring-2 ring-inset ring-[var(--brand)] z-10' : ''
                            }`}
                          >
                            {isEditing ? (
                              <input
                                type="text"
                                autoFocus
                                value={raw}
                                onChange={(e) => updateCellValue(key, e.target.value)}
                                onBlur={() => setEditingCell(null)}
                                className="w-full h-full px-1.5 bg-white text-[12.5px] text-[#111111] outline-none tabular-nums"
                              />
                            ) : (
                              <div
                                className={`w-full h-full px-1.5 flex items-center text-[12.5px] text-[#111111] truncate tabular-nums ${
                                  fmt?.bold ? 'font-bold' : ''
                                } ${
                                  defaultAlign === 'right'
                                    ? 'justify-end'
                                    : defaultAlign === 'center'
                                      ? 'justify-center'
                                      : 'justify-start'
                                } ${
                                  typeof evaluated === 'string' && evaluated.startsWith('#')
                                    ? 'text-[#C83232]'
                                    : ''
                                }`}
                              >
                                {display}
                              </div>
                            )}
                          </td>
                        );
                      })}
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>

            {/* Clean Printable Sheet */}
            <div className="hidden print:block p-6 bg-white">
              <h1 className="text-[16pt] font-bold text-[#111111] mb-3">
                {title || '無題のスプレッドシート'}
              </h1>
              <table className="w-full border-collapse text-[8.5pt]">
                <thead>
                  <tr>
                    <th className="w-7 border border-[#999999] bg-[#EEEEEE] p-1" />
                    {Array.from({ length: printBounds.cols }).map((_, c) => (
                      <th key={c} className="border border-[#999999] bg-[#EEEEEE] p-1 font-bold">
                        {colIndexToLabel(c)}
                      </th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  {Array.from({ length: printBounds.rows }).map((_, r) => (
                    <tr key={r}>
                      <td className="border border-[#999999] bg-[#EEEEEE] p-1 text-center tabular-nums">
                        {r + 1}
                      </td>
                      {Array.from({ length: printBounds.cols }).map((_, c) => {
                        const key = cellKey(c, r);
                        const raw = sheetData.cells[key] ?? '';
                        const fmt = sheetData.formats[key];
                        const evaluated = raw.startsWith('=') ? evaluateSheetCell(key, sheetData.cells) : raw;
                        const display = formatSheetDisplayValue(raw, evaluated, fmt);
                        const align =
                          fmt?.align ||
                          (typeof evaluated === 'number' && !Number.isNaN(evaluated) ? 'right' : 'left');
                        return (
                          <td
                            key={key}
                            style={{ backgroundColor: fmt?.bg || '#FFFFFF', textAlign: align }}
                            className={`border border-[#999999] p-1 tabular-nums ${fmt?.bold ? 'font-bold' : ''}`}
                          >
                            {display}
                          </td>
                        );
                      })}
                    </tr>
                  ))}
                </tbody>
              </table>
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
