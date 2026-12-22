import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  AlignCenter,
  AlignLeft,
  AlignRight,
  ArrowDownAZ,
  ArrowUpZA,
  Bold,
  ChevronLeft,
  Copy,
  Download,
  Grid3x3,
  Italic,
  Plus,
  Printer,
  Redo2,
  Save,
  Search,
  Share2,
  Sigma,
  Star,
  Table2,
  Trash2,
  Underline,
  Undo2,
  Upload,
  Users,
  WrapText,
  X,
} from 'lucide-react';
import { WorkspaceShareModal } from './WorkspaceShareModal';
import { workspaceApi } from '../lib/workspaceApi';
import {
  cellKey,
  colIndexToLabel,
  evaluateSheetCell,
  exportSheetToCsv,
  formatSheetDisplayValue,
  parseCsvToCells,
} from '../lib/sheetFormula';
import type {
  SheetCellFormat,
  SheetContentData,
  SheetTabData,
  WorkspaceDocumentRecord,
  WorkspaceDocumentSummary,
} from '../types/workspace';

interface WorkspaceSheetsPageProps {
  token: string | null;
}

const DEFAULT_COLS = 16;
const DEFAULT_ROWS = 40;
const DEFAULT_COL_W = 112;

const BG_SWATCHES = ['', '#EAF4EE', '#EBF2F9', '#FEF8E3', '#FCEAEA', '#F1F3F2', '#DCECE3', '#D9E8F7'];
const FG_SWATCHES = ['#111111', '#444444', '#1E5B43', '#1D4E89', '#A82020', '#9A5B00', '#6A3D9A'];

function makeTab(name = 'シート1'): SheetTabData {
  return {
    id: `sh-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
    name,
    colCount: DEFAULT_COLS,
    rowCount: DEFAULT_ROWS,
    cells: {},
    formats: {},
    colWidths: {},
    freezeRow: true,
  };
}

function normalizeSheetContent(json: string): { sheets: SheetTabData[]; activeSheetId: string } {
  try {
    const parsed = JSON.parse(json) as Partial<SheetContentData>;
    if (Array.isArray(parsed.sheets) && parsed.sheets.length > 0) {
      const valid = parsed.sheets.map((s, idx) => ({
        id: s.id || `sh-${idx}`,
        name: s.name || `シート${idx + 1}`,
        colCount: Math.max(4, Math.min(40, Number(s.colCount) || DEFAULT_COLS)),
        rowCount: Math.max(5, Math.min(250, Number(s.rowCount) || DEFAULT_ROWS)),
        cells: s.cells && typeof s.cells === 'object' ? s.cells : {},
        formats: s.formats && typeof s.formats === 'object' ? s.formats : {},
        colWidths: s.colWidths && typeof s.colWidths === 'object' ? s.colWidths : {},
        freezeRow: s.freezeRow !== false,
      }));
      const activeId =
        parsed.activeSheetId && valid.some((v) => v.id === parsed.activeSheetId)
          ? parsed.activeSheetId
          : valid[0].id;
      return { sheets: valid, activeSheetId: activeId };
    }
    const legacy = makeTab('シート1');
    legacy.colCount = Math.max(4, Math.min(40, Number(parsed.colCount) || DEFAULT_COLS));
    legacy.rowCount = Math.max(5, Math.min(250, Number(parsed.rowCount) || DEFAULT_ROWS));
    legacy.cells = parsed.cells && typeof parsed.cells === 'object' ? parsed.cells : {};
    legacy.formats = parsed.formats && typeof parsed.formats === 'object' ? parsed.formats : {};
    legacy.colWidths = parsed.colWidths && typeof parsed.colWidths === 'object' ? parsed.colWidths : {};
    return { sheets: [legacy], activeSheetId: legacy.id };
  } catch {
    const t = makeTab('シート1');
    return { sheets: [t], activeSheetId: t.id };
  }
}

function serializeSheets(sheets: SheetTabData[], activeSheetId: string): string {
  const active = sheets.find((s) => s.id === activeSheetId) || sheets[0];
  const payload: SheetContentData = {
    colCount: active.colCount,
    rowCount: active.rowCount,
    cells: active.cells,
    formats: active.formats,
    colWidths: active.colWidths,
    freezeRow: active.freezeRow,
    sheets,
    activeSheetId: active.id,
  };
  return JSON.stringify(payload);
}

function formatShortDate(iso: string): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '';
  return `${d.getMonth() + 1}/${d.getDate()} ${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
}

interface Coord {
  col: number;
  row: number;
}

export function WorkspaceSheetsPage({ token }: WorkspaceSheetsPageProps) {
  const [docs, setDocs] = useState<WorkspaceDocumentSummary[]>([]);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [activeDoc, setActiveDoc] = useState<WorkspaceDocumentRecord | null>(null);
  const [title, setTitle] = useState('');
  const [sheets, setSheets] = useState<SheetTabData[]>([makeTab('シート1')]);
  const [activeSheetId, setActiveSheetId] = useState<string>('');
  const [editingTabId, setEditingTabId] = useState<string | null>(null);
  const [tabNameDraft, setTabNameDraft] = useState('');

  // Selection & Editing
  const [selStart, setSelStart] = useState<Coord>({ col: 0, row: 0 });
  const [selEnd, setSelEnd] = useState<Coord>({ col: 0, row: 0 });
  const [isSelecting, setIsSelecting] = useState(false);
  const [editingCell, setEditingCell] = useState<string | null>(null);

  // Undo/Redo stack (serialized tabs)
  const [undoStack, setUndoStack] = useState<SheetTabData[][]>([]);
  const [redoStack, setRedoStack] = useState<SheetTabData[][]>([]);

  // UI state
  const [search, setSearch] = useState('');
  const [findOpen, setFindOpen] = useState(false);
  const [findQuery, setFindQuery] = useState('');
  const [colorPopover, setColorPopover] = useState<'bg' | 'fg' | 'border' | null>(null);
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
  const csvInputRef = useRef<HTMLInputElement | null>(null);
  const resizingColRef = useRef<{ col: number; startX: number; startW: number } | null>(null);

  const isReadOnly = activeDoc?.myAccess === 'viewer';
  const currentTab = useMemo(
    () => sheets.find((s) => s.id === activeSheetId) || sheets[0],
    [sheets, activeSheetId]
  );

  const selBounds = useMemo(() => {
    const c0 = Math.min(selStart.col, selEnd.col);
    const c1 = Math.max(selStart.col, selEnd.col);
    const r0 = Math.min(selStart.row, selEnd.row);
    const r1 = Math.max(selStart.row, selEnd.row);
    return { c0, c1, r0, r1 };
  }, [selStart, selEnd]);

  const loadList = useCallback(async () => {
    setLoadingList(true);
    try {
      const res = await workspaceApi.listDocuments(token, 'sheet');
      setDocs(res.documents || []);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : '一覧の読み込みに失敗しました。');
    } finally {
      setLoadingList(false);
    }
  }, [token]);

  useEffect(() => {
    void loadList();
  }, [loadList]);

  useEffect(() => {
    const onMouseUp = () => setIsSelecting(false);
    window.addEventListener('mouseup', onMouseUp);
    return () => window.removeEventListener('mouseup', onMouseUp);
  }, []);

  // Column resizing drag
  useEffect(() => {
    const onMove = (e: MouseEvent) => {
      const info = resizingColRef.current;
      if (!info) return;
      const nextW = Math.max(48, Math.min(480, info.startW + (e.clientX - info.startX)));
      setSheets((prev) =>
        prev.map((s) =>
          s.id === currentTab.id
            ? { ...s, colWidths: { ...(s.colWidths || {}), [info.col]: nextW } }
            : s
        )
      );
    };
    const onUp = () => {
      if (resizingColRef.current) {
        resizingColRef.current = null;
        setDirty(true);
      }
    };
    window.addEventListener('mousemove', onMove);
    window.addEventListener('mouseup', onUp);
    return () => {
      window.removeEventListener('mousemove', onMove);
      window.removeEventListener('mouseup', onUp);
    };
  }, [currentTab?.id]);

  const openSheet = useCallback(
    async (id: string) => {
      setLoadingDoc(true);
      setErrorMsg(null);
      setStatusMsg(null);
      setMobileShowEditor(true);
      try {
        const res = await workspaceApi.getDocument(token, id);
        const doc = res.document;
        const norm = normalizeSheetContent(doc.contentJson);
        setSelectedId(doc.id);
        setActiveDoc(doc);
        setTitle(doc.title);
        setSheets(norm.sheets);
        setActiveSheetId(norm.activeSheetId);
        setSelStart({ col: 0, row: 0 });
        setSelEnd({ col: 0, row: 0 });
        setEditingCell(null);
        setUndoStack([]);
        setRedoStack([]);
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
    async (
      sheetsOverride?: SheetTabData[],
      activeTabOverride?: string,
      titleOverride?: string,
      silent = false
    ) => {
      if (!activeDoc || isReadOnly) return;
      const nextSheets = sheetsOverride ?? sheets;
      const nextTabId = activeTabOverride ?? activeSheetId;
      const nextTitle = (titleOverride ?? title).trim() || '無題のスプレッドシート';
      setSaving(true);
      if (!silent) setErrorMsg(null);
      try {
        const res = await workspaceApi.updateDocument(token, activeDoc.id, {
          title: nextTitle,
          contentJson: serializeSheets(nextSheets, nextTabId),
        });
        setActiveDoc(res.document);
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
    [token, activeDoc, sheets, activeSheetId, title, isReadOnly]
  );

  const scheduleAutosave = useCallback(
    (nextSheets: SheetTabData[], nextTabId = activeSheetId, nextTitle = title) => {
      if (isReadOnly) return;
      setDirty(true);
      if (autosaveTimerRef.current) window.clearTimeout(autosaveTimerRef.current);
      autosaveTimerRef.current = window.setTimeout(() => {
        void saveSheet(nextSheets, nextTabId, nextTitle, true);
      }, 1500);
    },
    [saveSheet, activeSheetId, title, isReadOnly]
  );

  const mutateCurrentTab = useCallback(
    (updater: (tab: SheetTabData) => SheetTabData, pushUndo = true) => {
      if (isReadOnly) return;
      setSheets((prev) => {
        if (pushUndo) {
          setUndoStack((st) => [...st.slice(-24), structuredClone(prev)]);
          setRedoStack([]);
        }
        const next = prev.map((s) => (s.id === currentTab.id ? updater(s) : s));
        scheduleAutosave(next);
        return next;
      });
    },
    [currentTab?.id, scheduleAutosave, isReadOnly]
  );

  const handleUndo = useCallback(() => {
    if (isReadOnly || undoStack.length === 0) return;
    const prevState = undoStack[undoStack.length - 1];
    setRedoStack((r) => [...r, structuredClone(sheets)]);
    setUndoStack((u) => u.slice(0, -1));
    setSheets(prevState);
    scheduleAutosave(prevState);
  }, [isReadOnly, undoStack, sheets, scheduleAutosave]);

  const handleRedo = useCallback(() => {
    if (isReadOnly || redoStack.length === 0) return;
    const nextState = redoStack[redoStack.length - 1];
    setUndoStack((u) => [...u, structuredClone(sheets)]);
    setRedoStack((r) => r.slice(0, -1));
    setSheets(nextState);
    scheduleAutosave(nextState);
  }, [isReadOnly, redoStack, sheets, scheduleAutosave]);

  // Global shortcuts (Ctrl+S, Ctrl+Z, Ctrl+Y, Ctrl+F, Ctrl+C/V)
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (!activeDoc) return;
      const inInput =
        document.activeElement?.tagName === 'INPUT' ||
        document.activeElement?.tagName === 'TEXTAREA';
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 's') {
        e.preventDefault();
        void saveSheet(undefined, undefined, undefined, false);
      } else if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'f') {
        e.preventDefault();
        setFindOpen(true);
      } else if (!inInput && (e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'z' && !e.shiftKey) {
        e.preventDefault();
        handleUndo();
      } else if (
        !inInput &&
        (e.ctrlKey || e.metaKey) &&
        (e.key.toLowerCase() === 'y' || (e.key.toLowerCase() === 'z' && e.shiftKey))
      ) {
        e.preventDefault();
        handleRedo();
      } else if (!inInput && (e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'c') {
        const lines: string[] = [];
        for (let r = selBounds.r0; r <= selBounds.r1; r++) {
          const vals: string[] = [];
          for (let c = selBounds.c0; c <= selBounds.c1; c++) {
            vals.push(currentTab.cells[cellKey(c, r)] ?? '');
          }
          lines.push(vals.join('\t'));
        }
        void navigator.clipboard?.writeText(lines.join('\n')).catch(() => undefined);
      }
    };
    const onPaste = (e: ClipboardEvent) => {
      if (!activeDoc || isReadOnly) return;
      const tag = document.activeElement?.tagName;
      if (tag === 'INPUT' || tag === 'TEXTAREA') return;
      const txt = e.clipboardData?.getData('text/plain');
      if (!txt) return;
      e.preventDefault();
      const rows = txt.replace(/\r\n/g, '\n').replace(/\r/g, '\n').split('\n');
      mutateCurrentTab((tab) => {
        const nextCells = { ...tab.cells };
        rows.forEach((line, dr) => {
          line.split('\t').forEach((val, dc) => {
            const rr = selBounds.r0 + dr;
            const cc = selBounds.c0 + dc;
            if (rr >= tab.rowCount || cc >= tab.colCount) return;
            const k = cellKey(cc, rr);
            if (val === '') delete nextCells[k];
            else nextCells[k] = val;
          });
        });
        return { ...tab, cells: nextCells };
      });
    };
    window.addEventListener('keydown', onKey);
    window.addEventListener('paste', onPaste);
    return () => {
      window.removeEventListener('keydown', onKey);
      window.removeEventListener('paste', onPaste);
    };
  }, [activeDoc, saveSheet, handleUndo, handleRedo, selBounds, currentTab, isReadOnly, mutateCurrentTab]);

  useEffect(() => {
    return () => {
      if (autosaveTimerRef.current) window.clearTimeout(autosaveTimerRef.current);
    };
  }, []);

  const handleCreate = async () => {
    setErrorMsg(null);
    const first = makeTab('シート1');
    try {
      const res = await workspaceApi.createDocument(token, {
        docType: 'sheet',
        title: '無題のスプレッドシート',
        contentJson: serializeSheets([first], first.id),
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
      setActiveDoc(created);
      setTitle(created.title);
      setSheets([first]);
      setActiveSheetId(first.id);
      setSelStart({ col: 0, row: 0 });
      setSelEnd({ col: 0, row: 0 });
      setEditingCell(null);
      setUndoStack([]);
      setRedoStack([]);
      setDirty(false);
      setMobileShowEditor(true);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : '新規作成に失敗しました。');
    }
  };

  const activeKey = cellKey(selStart.col, selStart.row);
  const activeRaw = currentTab.cells[activeKey] ?? '';
  const activeFmt = currentTab.formats[activeKey] ?? {};

  const updateSingleCell = (key: string, val: string, pushUndo = true) => {
    mutateCurrentTab((tab) => {
      const nextCells = { ...tab.cells };
      if (val === '') delete nextCells[key];
      else nextCells[key] = val;
      return { ...tab, cells: nextCells };
    }, pushUndo);
  };

  const applyFormatToSelection = (patch: Partial<SheetCellFormat>) => {
    mutateCurrentTab((tab) => {
      const nextFormats = { ...tab.formats };
      for (let r = selBounds.r0; r <= selBounds.r1; r++) {
        for (let c = selBounds.c0; c <= selBounds.c1; c++) {
          const k = cellKey(c, r);
          const merged: SheetCellFormat = { ...(nextFormats[k] ?? {}), ...patch };
          if (!merged.bg) delete merged.bg;
          if (!merged.fg) delete merged.fg;
          if (merged.border === 'none') delete merged.border;
          nextFormats[k] = merged;
        }
      }
      return { ...tab, formats: nextFormats };
    });
  };

  const clearSelectionCells = () => {
    mutateCurrentTab((tab) => {
      const nextCells = { ...tab.cells };
      for (let r = selBounds.r0; r <= selBounds.r1; r++) {
        for (let c = selBounds.c0; c <= selBounds.c1; c++) {
          delete nextCells[cellKey(c, r)];
        }
      }
      return { ...tab, cells: nextCells };
    });
  };

  const handleAutoSum = () => {
    if (selBounds.r0 === selBounds.r1 && selBounds.c0 === selBounds.c1) {
      const col = colIndexToLabel(selStart.col);
      if (selStart.row > 0) {
        updateSingleCell(activeKey, `=SUM(${col}1:${col}${selStart.row})`);
      }
      return;
    }
    const targetRow = Math.min(currentTab.rowCount - 1, selBounds.r1 + 1);
    const col = colIndexToLabel(selBounds.c0);
    const targetKey = cellKey(selBounds.c0, targetRow);
    updateSingleCell(targetKey, `=SUM(${col}${selBounds.r0 + 1}:${col}${selBounds.r1 + 1})`);
    setSelStart({ col: selBounds.c0, row: targetRow });
    setSelEnd({ col: selBounds.c0, row: targetRow });
  };

  const handleSortCol = (dir: 'asc' | 'desc') => {
    mutateCurrentTab((tab) => {
      const col = selStart.col;
      const startRow = tab.freezeRow ? 1 : 0;
      const rowData: Array<{ vals: Record<number, string>; fmts: Record<number, SheetCellFormat> }> = [];
      let lastNonEmpty = startRow - 1;
      for (let r = startRow; r < tab.rowCount; r++) {
        const vals: Record<number, string> = {};
        const fmts: Record<number, SheetCellFormat> = {};
        let any = false;
        for (let c = 0; c < tab.colCount; c++) {
          const k = cellKey(c, r);
          if (tab.cells[k]) {
            vals[c] = tab.cells[k];
            any = true;
          }
          if (tab.formats[k]) fmts[c] = tab.formats[k];
        }
        if (any) lastNonEmpty = r;
        rowData.push({ vals, fmts });
      }
      if (lastNonEmpty < startRow) return tab;
      const activeSlice = rowData.slice(0, lastNonEmpty - startRow + 1);
      activeSlice.sort((a, b) => {
        const av = a.vals[col] ?? '';
        const bv = b.vals[col] ?? '';
        const an = Number(av.replace(/[,¥￥%\s]/g, ''));
        const bn = Number(bv.replace(/[,¥￥%\s]/g, ''));
        const cmp =
          av !== '' && bv !== '' && !Number.isNaN(an) && !Number.isNaN(bn)
            ? an - bn
            : av.localeCompare(bv, 'ja');
        return dir === 'asc' ? cmp : -cmp;
      });
      const nextCells = { ...tab.cells };
      const nextFormats = { ...tab.formats };
      for (let r = startRow; r <= lastNonEmpty; r++) {
        const entry = activeSlice[r - startRow];
        for (let c = 0; c < tab.colCount; c++) {
          const k = cellKey(c, r);
          if (entry.vals[c] !== undefined) nextCells[k] = entry.vals[c];
          else delete nextCells[k];
          if (entry.fmts[c] !== undefined) nextFormats[k] = entry.fmts[c];
          else delete nextFormats[k];
        }
      }
      return { ...tab, cells: nextCells, formats: nextFormats };
    });
  };

  const handleInsertRowAt = () => {
    mutateCurrentTab((tab) => {
      const target = selStart.row;
      const nextCells: Record<string, string> = {};
      const nextFormats: Record<string, SheetCellFormat> = {};
      for (let r = 0; r < tab.rowCount; r++) {
        for (let c = 0; c < tab.colCount; c++) {
          const srcKey = cellKey(c, r);
          const destR = r >= target ? r + 1 : r;
          if (destR >= tab.rowCount + 1) continue;
          const destKey = cellKey(c, destR);
          if (tab.cells[srcKey] !== undefined) nextCells[destKey] = tab.cells[srcKey];
          if (tab.formats[srcKey] !== undefined) nextFormats[destKey] = tab.formats[srcKey];
        }
      }
      return { ...tab, rowCount: Math.min(250, tab.rowCount + 1), cells: nextCells, formats: nextFormats };
    });
  };

  const handleDeleteRowAt = () => {
    mutateCurrentTab((tab) => {
      const target = selStart.row;
      const nextCells: Record<string, string> = {};
      const nextFormats: Record<string, SheetCellFormat> = {};
      for (let r = 0; r < tab.rowCount; r++) {
        if (r === target) continue;
        const destR = r > target ? r - 1 : r;
        for (let c = 0; c < tab.colCount; c++) {
          const srcKey = cellKey(c, r);
          const destKey = cellKey(c, destR);
          if (tab.cells[srcKey] !== undefined) nextCells[destKey] = tab.cells[srcKey];
          if (tab.formats[srcKey] !== undefined) nextFormats[destKey] = tab.formats[srcKey];
        }
      }
      return { ...tab, cells: nextCells, formats: nextFormats };
    });
  };

  const handleImportCsv = async (file: File) => {
    const text = await file.text();
    const parsed = parseCsvToCells(text);
    mutateCurrentTab((tab) => ({
      ...tab,
      cells: parsed.cells,
      colCount: Math.max(tab.colCount, parsed.colCount),
      rowCount: Math.max(tab.rowCount, parsed.rowCount),
    }));
    setStatusMsg('CSVを読み込みました');
    window.setTimeout(() => setStatusMsg(null), 1800);
    if (csvInputRef.current) csvInputRef.current.value = '';
  };

  const handleExportCsv = () => {
    const csv = exportSheetToCsv(currentTab.colCount, currentTab.rowCount, currentTab.cells);
    const blob = new Blob([csv], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `${(title || 'spreadsheet').replace(/[\\/:*?"<>|]/g, '_')}-${currentTab.name}.csv`;
    a.click();
    URL.revokeObjectURL(url);
  };

  const selectionStats = useMemo(() => {
    let count = 0;
    let sum = 0;
    let numCount = 0;
    for (let r = selBounds.r0; r <= selBounds.r1; r++) {
      for (let c = selBounds.c0; c <= selBounds.c1; c++) {
        const k = cellKey(c, r);
        const raw = currentTab.cells[k] ?? '';
        if (!raw) continue;
        count++;
        const ev = raw.startsWith('=') ? evaluateSheetCell(k, currentTab.cells) : raw;
        const n = typeof ev === 'number' ? ev : Number(String(ev).replace(/[,¥￥%\s]/g, ''));
        if (String(ev).trim() !== '' && Number.isFinite(n)) {
          sum += n;
          numCount++;
        }
      }
    }
    return { count, numCount, sum, avg: numCount > 0 ? sum / numCount : 0 };
  }, [selBounds, currentTab.cells]);

  const handleAddTab = () => {
    if (isReadOnly) return;
    const nt = makeTab(`シート${sheets.length + 1}`);
    const next = [...sheets, nt];
    setSheets(next);
    setActiveSheetId(nt.id);
    setSelStart({ col: 0, row: 0 });
    setSelEnd({ col: 0, row: 0 });
    scheduleAutosave(next, nt.id);
  };

  const handleDuplicateTab = () => {
    if (isReadOnly) return;
    const copy: SheetTabData = {
      ...structuredClone(currentTab),
      id: `sh-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
      name: `${currentTab.name} のコピー`,
    };
    const next = [...sheets, copy];
    setSheets(next);
    setActiveSheetId(copy.id);
    scheduleAutosave(next, copy.id);
  };

  const handleDeleteTab = (id: string) => {
    if (isReadOnly || sheets.length <= 1) return;
    const next = sheets.filter((s) => s.id !== id);
    const nextActive = activeSheetId === id ? next[0].id : activeSheetId;
    setSheets(next);
    setActiveSheetId(nextActive);
    scheduleAutosave(next, nextActive);
  };

  const handleCellKeyDown = (e: React.KeyboardEvent, col: number, row: number) => {
    if (editingCell) {
      if (e.key === 'Enter') {
        e.preventDefault();
        setEditingCell(null);
        const nr = Math.min(currentTab.rowCount - 1, row + 1);
        setSelStart({ col, row: nr });
        setSelEnd({ col, row: nr });
      } else if (e.key === 'Escape') {
        e.preventDefault();
        setEditingCell(null);
      } else if (e.key === 'Tab') {
        e.preventDefault();
        setEditingCell(null);
        const nc = e.shiftKey ? Math.max(0, col - 1) : Math.min(currentTab.colCount - 1, col + 1);
        setSelStart({ col: nc, row });
        setSelEnd({ col: nc, row });
      }
      return;
    }

    const move = (nc: number, nr: number) => {
      const clampedC = Math.max(0, Math.min(currentTab.colCount - 1, nc));
      const clampedR = Math.max(0, Math.min(currentTab.rowCount - 1, nr));
      if (e.shiftKey) {
        setSelEnd({ col: clampedC, row: clampedR });
      } else {
        setSelStart({ col: clampedC, row: clampedR });
        setSelEnd({ col: clampedC, row: clampedR });
      }
    };

    if (e.key === 'ArrowDown') {
      e.preventDefault();
      move(e.shiftKey ? selEnd.col : col, (e.shiftKey ? selEnd.row : row) + 1);
    } else if (e.key === 'ArrowUp') {
      e.preventDefault();
      move(e.shiftKey ? selEnd.col : col, (e.shiftKey ? selEnd.row : row) - 1);
    } else if (e.key === 'ArrowRight' || (e.key === 'Tab' && !e.shiftKey)) {
      e.preventDefault();
      move((e.shiftKey ? selEnd.col : col) + 1, e.shiftKey ? selEnd.row : row);
    } else if (e.key === 'ArrowLeft' || (e.key === 'Tab' && e.shiftKey)) {
      e.preventDefault();
      move((e.shiftKey ? selEnd.col : col) - 1, e.shiftKey ? selEnd.row : row);
    } else if (!isReadOnly && (e.key === 'Enter' || e.key === 'F2')) {
      e.preventDefault();
      setEditingCell(cellKey(col, row));
    } else if (!isReadOnly && (e.key === 'Backspace' || e.key === 'Delete')) {
      e.preventDefault();
      clearSelectionCells();
    } else if (!isReadOnly && e.key.length === 1 && !e.ctrlKey && !e.metaKey && !e.altKey) {
      e.preventDefault();
      updateSingleCell(cellKey(col, row), e.key, true);
      setEditingCell(cellKey(col, row));
    }
  };

  const filteredDocs = useMemo(() => {
    const q = search.trim().toLowerCase();
    const list = q ? docs.filter((d) => d.title.toLowerCase().includes(q)) : docs;
    return [...list].sort((a, b) => {
      if (a.isStarred !== b.isStarred) return a.isStarred ? -1 : 1;
      return (b.updatedAt || '').localeCompare(a.updatedAt || '');
    });
  }, [docs, search]);

  const handleDeleteDoc = async (id: string) => {
    try {
      await workspaceApi.deleteDocument(token, id);
      setDocs((prev) => prev.filter((d) => d.id !== id));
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

  const printBounds = useMemo(() => {
    let maxR = 14;
    let maxC = 6;
    for (const key of Object.keys(currentTab.cells)) {
      if (!(currentTab.cells[key] ?? '').trim()) continue;
      const m = /^([A-Z]+)(\d+)$/.exec(key);
      if (!m) continue;
      let c = 0;
      for (let i = 0; i < m[1].length; i++) c = c * 26 + (m[1].charCodeAt(i) - 64);
      const r = parseInt(m[2], 10);
      if (c > maxC) maxC = c;
      if (r > maxR) maxR = r;
    }
    return { rows: Math.min(currentTab.rowCount, maxR + 1), cols: Math.min(currentTab.colCount, maxC + 1) };
  }, [currentTab]);

  const selLabel =
    selBounds.c0 === selBounds.c1 && selBounds.r0 === selBounds.r1
      ? activeKey
      : `${cellKey(selBounds.c0, selBounds.r0)}:${cellKey(selBounds.c1, selBounds.r1)}`;

  return (
    <div className="flex-1 flex min-h-0 bg-white print-reset-height">
      {/* Left List */}
      <aside
        className={`${
          mobileShowEditor ? 'hidden md:flex' : 'flex'
        } w-full md:w-[256px] lg:w-[272px] shrink-0 flex-col border-r border-[#DCE3DF] bg-[#FBFDFC] no-print`}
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
              className="w-full h-9 pl-8 pr-2.5 rounded-[3px] border border-[#C4D0CA] bg-white text-[12.5px]"
            />
          </div>
        </div>

        <div className="flex-1 overflow-y-auto divide-y divide-[#E7ECE9]">
          {loadingList ? (
            <div className="p-4 text-[12.5px] text-[#666666]">読み込み中...</div>
          ) : filteredDocs.length === 0 ? (
            <div className="p-5 text-center space-y-2">
              <p className="text-[12.5px] text-[#666666]">シートがありません。</p>
              <button
                type="button"
                onClick={() => void handleCreate()}
                className="h-8 px-3 rounded-[3px] border border-[var(--brand)] text-[var(--brand)] text-[12px] font-bold cursor-pointer"
              >
                新規作成
              </button>
            </div>
          ) : (
            filteredDocs.map((doc) => (
              <div
                key={doc.id}
                onClick={() => void openSheet(doc.id)}
                className={`group px-3 py-2.5 flex items-start gap-2 cursor-pointer ${
                  doc.id === selectedId ? 'bg-[var(--brand-tint)]' : 'hover:bg-[#F2F6F4]'
                }`}
              >
                <Star
                  className={`w-3.5 h-3.5 mt-0.5 shrink-0 ${doc.isStarred ? 'text-amber-500' : 'text-[#BCC6C1]'}`}
                  fill={doc.isStarred ? 'currentColor' : 'none'}
                />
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
                      <button type="button" onClick={() => void handleDeleteDoc(doc.id)} className="h-6 px-1.5 rounded-[2px] bg-[#C83232] text-white text-[10.5px] font-bold cursor-pointer">削除</button>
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

      {/* Main Grid Area */}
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
                複数シート・範囲選択・コピペ・列幅変更・並替・SUMIF/VLOOKUP・ポータル共有対応。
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
          <div className="flex-1 flex items-center justify-center p-6 text-[13px] text-[#666666]">読み込み中...</div>
        ) : activeDoc ? (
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
                  scheduleAutosave(sheets, activeSheetId, next);
                }}
                className="flex-1 min-w-0 h-9 px-2 rounded-[3px] border border-transparent hover:border-[#DCE3DF] focus:border-[var(--brand)] focus:outline-none text-[15px] font-bold"
              />
              {!isReadOnly && (
                <>
                  <input ref={csvInputRef} type="file" accept=".csv,text/csv" className="hidden" onChange={(e) => { const f = e.target.files?.[0]; if (f) void handleImportCsv(f); }} />
                  <button type="button" onClick={() => csvInputRef.current?.click()} title="CSV取込" className="h-9 w-9 rounded-full border border-[#C4D0CA] hover:bg-[#F5F8F6] inline-flex items-center justify-center shrink-0 cursor-pointer">
                    <Upload className="w-4 h-4" />
                  </button>
                </>
              )}
              <button type="button" onClick={handleExportCsv} title="CSV出力" className="h-9 w-9 rounded-full border border-[#C4D0CA] hover:bg-[#F5F8F6] inline-flex items-center justify-center shrink-0 cursor-pointer">
                <Download className="w-4 h-4" />
              </button>
              <button type="button" onClick={() => window.print()} title="印刷" className="h-9 w-9 rounded-full border border-[#C4D0CA] hover:bg-[#F5F8F6] inline-flex items-center justify-center shrink-0 cursor-pointer">
                <Printer className="w-4 h-4" />
              </button>
              {!isReadOnly && (
                <button type="button" onClick={() => void saveSheet(undefined, undefined, undefined, false)} disabled={saving} className="h-9 px-3 rounded-[3px] bg-[var(--brand)] text-white text-[12px] font-bold inline-flex items-center gap-1 shrink-0 cursor-pointer disabled:opacity-60">
                  <Save className="w-3.5 h-3.5" />
                  <span className="hidden sm:inline">保存</span>
                </button>
              )}
              <button
                type="button"
                onClick={() => setShareOpen(true)}
                className={`h-9 px-3 rounded-[3px] border text-[12px] font-bold inline-flex items-center gap-1 shrink-0 cursor-pointer ${
                  activeDoc.shareEnabled || (activeDoc.sharedWithCount || 0) > 0
                    ? 'border-[var(--brand)] bg-[var(--brand-tint)] text-[var(--brand)]'
                    : 'border-[#C4D0CA] hover:bg-[#F5F8F6]'
                }`}
              >
                <Share2 className="w-3.5 h-3.5" />
                <span className="hidden sm:inline">共有</span>
              </button>
            </div>

            {/* Rich Toolbar */}
            {!isReadOnly && (
              <div className="shrink-0 px-2 sm:px-3 py-1.5 border-b border-[#DCE3DF] bg-[#F7FAF8] flex flex-wrap items-center gap-1 no-print">
                <button type="button" onClick={handleUndo} disabled={undoStack.length === 0} title="元に戻す (Ctrl+Z)" className="h-8 w-8 rounded-[3px] hover:bg-[#E4ECE8] inline-flex items-center justify-center disabled:opacity-35 cursor-pointer"><Undo2 className="w-4 h-4" /></button>
                <button type="button" onClick={handleRedo} disabled={redoStack.length === 0} title="やり直す (Ctrl+Y)" className="h-8 w-8 rounded-[3px] hover:bg-[#E4ECE8] inline-flex items-center justify-center disabled:opacity-35 cursor-pointer"><Redo2 className="w-4 h-4" /></button>
                <button type="button" onClick={() => setFindOpen((v) => !v)} title="検索 (Ctrl+F)" className="h-8 w-8 rounded-[3px] hover:bg-[#E4ECE8] inline-flex items-center justify-center cursor-pointer"><Search className="w-4 h-4" /></button>

                <span className="w-px h-5 bg-[#C4D0CA] mx-0.5" />

                <select
                  aria-label="表示形式"
                  value={activeFmt.fmt || 'text'}
                  onChange={(e) => applyFormatToSelection({ fmt: e.target.value as SheetCellFormat['fmt'] })}
                  className="h-8 px-1.5 rounded-[3px] border border-[#C4D0CA] bg-white text-[12px] cursor-pointer"
                >
                  <option value="text">標準</option>
                  <option value="number">数値（1,000）</option>
                  <option value="number2">小数2桁</option>
                  <option value="yen">円（¥）</option>
                  <option value="percent">％</option>
                  <option value="date">日付</option>
                </select>

                <button type="button" onClick={() => applyFormatToSelection({ bold: !activeFmt.bold })} title="太字" className={`h-8 w-8 rounded-[3px] inline-flex items-center justify-center cursor-pointer ${activeFmt.bold ? 'bg-[var(--brand-tint)] text-[var(--brand)]' : 'hover:bg-[#E4ECE8]'}`}><Bold className="w-4 h-4" /></button>
                <button type="button" onClick={() => applyFormatToSelection({ italic: !activeFmt.italic })} title="斜体" className={`h-8 w-8 rounded-[3px] inline-flex items-center justify-center cursor-pointer ${activeFmt.italic ? 'bg-[var(--brand-tint)] text-[var(--brand)]' : 'hover:bg-[#E4ECE8]'}`}><Italic className="w-4 h-4" /></button>
                <button type="button" onClick={() => applyFormatToSelection({ underline: !activeFmt.underline })} title="下線" className={`h-8 w-8 rounded-[3px] inline-flex items-center justify-center cursor-pointer ${activeFmt.underline ? 'bg-[var(--brand-tint)] text-[var(--brand)]' : 'hover:bg-[#E4ECE8]'}`}><Underline className="w-4 h-4" /></button>

                {/* Text Color */}
                <div className="relative">
                  <button type="button" onClick={() => setColorPopover((c) => (c === 'fg' ? null : 'fg'))} title="文字色" className="h-8 w-8 rounded-[3px] hover:bg-[#E4ECE8] inline-flex items-center justify-center font-bold text-[13px] cursor-pointer">
                    <span className="border-b-2 border-[#111111] leading-none px-0.5">A</span>
                  </button>
                  {colorPopover === 'fg' && (
                    <div className="absolute left-0 top-full mt-1 p-2 bg-white border border-[#9FB0A8] rounded-[3px] shadow-lg flex gap-1.5 z-40">
                      {FG_SWATCHES.map((col) => (
                        <button key={col} type="button" style={{ backgroundColor: col }} onClick={() => { applyFormatToSelection({ fg: col }); setColorPopover(null); }} className="w-5 h-5 rounded-full border border-black/20 cursor-pointer" />
                      ))}
                    </div>
                  )}
                </div>

                {/* Fill Color */}
                <div className="relative">
                  <button type="button" onClick={() => setColorPopover((c) => (c === 'bg' ? null : 'bg'))} title="塗りつぶし" className="h-8 px-1.5 rounded-[3px] border border-[#C4D0CA] bg-white hover:bg-[#EEF2F0] text-[11px] font-bold cursor-pointer">
                    背景
                  </button>
                  {colorPopover === 'bg' && (
                    <div className="absolute left-0 top-full mt-1 p-2 bg-white border border-[#9FB0A8] rounded-[3px] shadow-lg flex gap-1.5 z-40">
                      {BG_SWATCHES.map((col) => (
                        <button key={col || 'none'} type="button" style={{ backgroundColor: col || '#FFFFFF' }} onClick={() => { applyFormatToSelection({ bg: col }); setColorPopover(null); }} className="w-5 h-5 rounded-full border border-[#B8C4BE] cursor-pointer" />
                      ))}
                    </div>
                  )}
                </div>

                {/* Borders */}
                <div className="relative">
                  <button type="button" onClick={() => setColorPopover((c) => (c === 'border' ? null : 'border'))} title="枠線" className="h-8 w-8 rounded-[3px] hover:bg-[#E4ECE8] inline-flex items-center justify-center cursor-pointer">
                    <Grid3x3 className="w-4 h-4" />
                  </button>
                  {colorPopover === 'border' && (
                    <div className="absolute left-0 top-full mt-1 p-1 bg-white border border-[#9FB0A8] rounded-[3px] shadow-lg z-40 w-28 text-[12px]">
                      {([['all', '格子'], ['outer', '外枠'], ['bottom', '下線'], ['none', 'なし']] as const).map(([val, lbl]) => (
                        <button key={val} type="button" onClick={() => { applyFormatToSelection({ border: val }); setColorPopover(null); }} className="w-full px-2.5 py-1.5 text-left hover:bg-[#F2F6F4] cursor-pointer">{lbl}</button>
                      ))}
                    </div>
                  )}
                </div>

                <span className="w-px h-5 bg-[#C4D0CA] mx-0.5" />

                <button type="button" onClick={() => applyFormatToSelection({ align: 'left' })} title="左揃え" className="h-8 w-8 rounded-[3px] hover:bg-[#E4ECE8] inline-flex items-center justify-center cursor-pointer"><AlignLeft className="w-4 h-4" /></button>
                <button type="button" onClick={() => applyFormatToSelection({ align: 'center' })} title="中央揃え" className="h-8 w-8 rounded-[3px] hover:bg-[#E4ECE8] inline-flex items-center justify-center cursor-pointer"><AlignCenter className="w-4 h-4" /></button>
                <button type="button" onClick={() => applyFormatToSelection({ align: 'right' })} title="右揃え" className="h-8 w-8 rounded-[3px] hover:bg-[#E4ECE8] inline-flex items-center justify-center cursor-pointer"><AlignRight className="w-4 h-4" /></button>
                <button type="button" onClick={() => applyFormatToSelection({ wrap: !activeFmt.wrap })} title="折り返し" className={`h-8 w-8 rounded-[3px] inline-flex items-center justify-center cursor-pointer ${activeFmt.wrap ? 'bg-[var(--brand-tint)] text-[var(--brand)]' : 'hover:bg-[#E4ECE8]'}`}><WrapText className="w-4 h-4" /></button>

                <span className="w-px h-5 bg-[#C4D0CA] mx-0.5" />

                <button type="button" onClick={handleAutoSum} title="オートSUM" className="h-8 w-8 rounded-[3px] hover:bg-[#E4ECE8] inline-flex items-center justify-center cursor-pointer"><Sigma className="w-4 h-4" /></button>
                <button type="button" onClick={() => handleSortCol('asc')} title="昇順並べ替え" className="h-8 w-8 rounded-[3px] hover:bg-[#E4ECE8] inline-flex items-center justify-center cursor-pointer"><ArrowDownAZ className="w-4 h-4" /></button>
                <button type="button" onClick={() => handleSortCol('desc')} title="降順並べ替え" className="h-8 w-8 rounded-[3px] hover:bg-[#E4ECE8] inline-flex items-center justify-center cursor-pointer"><ArrowUpZA className="w-4 h-4" /></button>

                <span className="w-px h-5 bg-[#C4D0CA] mx-0.5" />

                <button type="button" onClick={handleInsertRowAt} className="h-8 px-2 rounded-[3px] border border-[#C4D0CA] bg-white hover:bg-[#EEF2F0] text-[11px] font-semibold cursor-pointer">+行挿入</button>
                <button type="button" onClick={handleDeleteRowAt} className="h-8 px-2 rounded-[3px] border border-[#C4D0CA] bg-white hover:bg-[#FDF2F2] text-[11px] font-semibold text-[#A82020] cursor-pointer">行削除</button>
                <button type="button" onClick={() => mutateCurrentTab((t) => ({ ...t, colCount: Math.min(40, t.colCount + 4) }))} className="h-8 px-2 rounded-[3px] border border-[#C4D0CA] bg-white hover:bg-[#EEF2F0] text-[11px] font-semibold cursor-pointer">+4列</button>
                <button type="button" onClick={() => mutateCurrentTab((t) => ({ ...t, freezeRow: !t.freezeRow }))} className={`h-8 px-2 rounded-[3px] border text-[11px] font-semibold cursor-pointer ${currentTab.freezeRow ? 'bg-[var(--brand-tint)] border-[var(--brand)] text-[var(--brand)]' : 'bg-white border-[#C4D0CA]'}`}>
                  1行目固定
                </button>
              </div>
            )}

            {/* Formula Bar */}
            <div className="shrink-0 px-2 sm:px-3 py-1.5 border-b border-[#DCE3DF] bg-white flex items-center gap-2 no-print">
              <div className="min-w-[64px] px-2 h-8 rounded-[3px] border border-[#C4D0CA] bg-[#F4F6F5] flex items-center justify-center text-[11.5px] font-bold tabular-nums shrink-0">
                {selLabel}
              </div>
              <span className="text-[12px] font-serif italic text-[#7A8781] shrink-0 select-none">fx</span>
              <input
                type="text"
                readOnly={isReadOnly}
                value={activeRaw}
                onChange={(e) => updateSingleCell(activeKey, e.target.value, false)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') {
                    e.preventDefault();
                    const nr = Math.min(currentTab.rowCount - 1, selStart.row + 1);
                    setSelStart({ col: selStart.col, row: nr });
                    setSelEnd({ col: selStart.col, row: nr });
                  }
                }}
                placeholder="値・数式（=SUM, =SUMIF, =COUNTIF, =VLOOKUP, =IFERROR, =ROUND, =TODAY...）"
                className="flex-1 min-w-0 h-8 px-2.5 rounded-[3px] border border-[#DCE3DF] focus:border-[var(--brand)] focus:outline-none text-[13px] tabular-nums"
              />
            </div>

            {findOpen && (
              <div className="shrink-0 px-3 py-1.5 border-b border-[#DCE3DF] bg-[#FBFDFC] flex items-center gap-2 no-print">
                <Search className="w-3.5 h-3.5 text-[#7A8781]" />
                <input
                  type="text"
                  value={findQuery}
                  onChange={(e) => setFindQuery(e.target.value)}
                  placeholder="シート内を検索..."
                  autoFocus
                  className="flex-1 max-w-xs h-7 px-2 rounded-[3px] border border-[#C4D0CA] bg-white text-[12px]"
                />
                <button type="button" onClick={() => { setFindOpen(false); setFindQuery(''); }} className="h-7 w-7 rounded-full hover:bg-[#E2E8E5] inline-flex items-center justify-center cursor-pointer">
                  <X className="w-3.5 h-3.5" />
                </button>
              </div>
            )}

            {errorMsg && (
              <div className="shrink-0 px-4 py-1.5 bg-[#FDF2F2] border-b border-[#E5B8B8] text-[12px] text-[#A82020] no-print">
                {errorMsg}
              </div>
            )}

            {/* Main Grid */}
            <div className="flex-1 overflow-auto no-print select-none">
              <table className="border-collapse table-fixed bg-white">
                <thead>
                  <tr>
                    <th className="sticky top-0 left-0 z-30 w-10 h-7 bg-[#EEF2F0] border-b border-r border-[#C4D0CA]" />
                    {Array.from({ length: currentTab.colCount }).map((_, c) => {
                      const colW = currentTab.colWidths?.[c] ?? DEFAULT_COL_W;
                      const inColSel = c >= selBounds.c0 && c <= selBounds.c1;
                      return (
                        <th
                          key={c}
                          style={{ width: colW, minWidth: colW }}
                          className={`sticky top-0 z-20 h-7 border-b border-r border-[#C4D0CA] text-[11.5px] font-semibold text-center relative ${
                            inColSel ? 'bg-[var(--brand-tint)] text-[var(--brand)]' : 'bg-[#EEF2F0] text-[#444444]'
                          }`}
                        >
                          <button
                            type="button"
                            onClick={() => {
                              setSelStart({ col: c, row: 0 });
                              setSelEnd({ col: c, row: currentTab.rowCount - 1 });
                            }}
                            className="w-full h-full cursor-pointer"
                          >
                            {colIndexToLabel(c)}
                          </button>
                          <span
                            onMouseDown={(e) => {
                              e.stopPropagation();
                              resizingColRef.current = { col: c, startX: e.clientX, startW: colW };
                            }}
                            className="absolute right-0 top-0 bottom-0 w-1.5 cursor-col-resize hover:bg-[var(--brand)]/50"
                          />
                        </th>
                      );
                    })}
                  </tr>
                </thead>
                <tbody>
                  {Array.from({ length: currentTab.rowCount }).map((_, r) => {
                    const isFrozen = Boolean(currentTab.freezeRow && r === 0);
                    const inRowSel = r >= selBounds.r0 && r <= selBounds.r1;
                    return (
                      <tr key={r}>
                        <th
                          className={`sticky left-0 ${isFrozen ? 'top-7 z-20' : 'z-10'} w-10 h-8 border-b border-r border-[#C4D0CA] text-[11px] font-semibold text-center tabular-nums ${
                            inRowSel ? 'bg-[var(--brand-tint)] text-[var(--brand)]' : 'bg-[#EEF2F0] text-[#555555]'
                          }`}
                        >
                          <button
                            type="button"
                            onClick={() => {
                              setSelStart({ col: 0, row: r });
                              setSelEnd({ col: currentTab.colCount - 1, row: r });
                            }}
                            className="w-full h-full cursor-pointer"
                          >
                            {r + 1}
                          </button>
                        </th>
                        {Array.from({ length: currentTab.colCount }).map((_, c) => {
                          const k = cellKey(c, r);
                          const raw = currentTab.cells[k] ?? '';
                          const fmt = currentTab.formats[k];
                          const isAnchor = selStart.col === c && selStart.row === r;
                          const inSel =
                            c >= selBounds.c0 && c <= selBounds.c1 && r >= selBounds.r0 && r <= selBounds.r1;
                          const isEditing = editingCell === k;
                          const evaluated = raw.startsWith('=') ? evaluateSheetCell(k, currentTab.cells) : raw;
                          const display = isEditing ? raw : formatSheetDisplayValue(raw, evaluated, fmt);
                          const isMatch =
                            findQuery.trim() !== '' &&
                            display.toLowerCase().includes(findQuery.trim().toLowerCase());
                          const align =
                            fmt?.align ||
                            (typeof evaluated === 'number' && !Number.isNaN(evaluated) ? 'right' : 'left');
                          const colW = currentTab.colWidths?.[c] ?? DEFAULT_COL_W;
                          const borderClass =
                            fmt?.border === 'all'
                              ? 'border-[#333333]'
                              : fmt?.border === 'bottom'
                                ? 'border-b-2 border-b-[#222222] border-r-[#DCE3DF]'
                                : 'border-[#DCE3DF]';

                          return (
                            <td
                              key={k}
                              tabIndex={0}
                              onMouseDown={(e) => {
                                if (editingCell === k) return;
                                if (e.shiftKey) {
                                  setSelEnd({ col: c, row: r });
                                } else {
                                  setSelStart({ col: c, row: r });
                                  setSelEnd({ col: c, row: r });
                                  setIsSelecting(true);
                                }
                              }}
                              onMouseEnter={() => {
                                if (isSelecting) setSelEnd({ col: c, row: r });
                              }}
                              onDoubleClick={() => {
                                if (!isReadOnly) {
                                  setSelStart({ col: c, row: r });
                                  setSelEnd({ col: c, row: r });
                                  setEditingCell(k);
                                }
                              }}
                              onKeyDown={(e) => handleCellKeyDown(e, c, r)}
                              style={{
                                width: colW,
                                minWidth: colW,
                                backgroundColor: isMatch
                                  ? '#FFF59D'
                                  : fmt?.bg || (inSel && !isAnchor ? '#E8F2EC' : isFrozen ? '#F8FAF9' : '#FFFFFF'),
                                color: fmt?.fg || '#111111',
                              }}
                              className={`${
                                isFrozen ? 'sticky top-7 z-10' : ''
                              } h-8 p-0 border-b border-r ${borderClass} relative outline-none ${
                                isAnchor ? 'ring-2 ring-inset ring-[var(--brand)] z-10' : ''
                              }`}
                            >
                              {isEditing ? (
                                <input
                                  type="text"
                                  autoFocus
                                  value={raw}
                                  onChange={(e) => updateSingleCell(k, e.target.value, false)}
                                  onBlur={() => setEditingCell(null)}
                                  className="w-full h-full px-1.5 bg-white text-[12.5px] text-[#111111] outline-none tabular-nums"
                                />
                              ) : (
                                <div
                                  className={`w-full h-full px-1.5 flex items-center text-[12.5px] tabular-nums ${
                                    fmt?.wrap ? 'whitespace-normal leading-tight py-0.5' : 'truncate'
                                  } ${fmt?.bold ? 'font-bold' : ''} ${fmt?.italic ? 'italic' : ''} ${
                                    fmt?.underline ? 'underline' : ''
                                  } ${
                                    align === 'right'
                                      ? 'justify-end'
                                      : align === 'center'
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
                    );
                  })}
                </tbody>
              </table>
            </div>

            {/* Bottom Sheet Tabs + Live Selection Summary Bar */}
            <div className="shrink-0 h-9 px-2 border-t border-[#C4D0CA] bg-[#F4F6F5] flex items-center justify-between gap-2 no-print overflow-x-auto">
              <div className="flex items-center gap-1 min-w-0">
                {!isReadOnly && (
                  <button
                    type="button"
                    onClick={handleAddTab}
                    title="シートを追加"
                    className="h-7 w-7 rounded-[3px] hover:bg-[#DFE6E2] inline-flex items-center justify-center shrink-0 cursor-pointer"
                  >
                    <Plus className="w-3.5 h-3.5" />
                  </button>
                )}
                {sheets.map((s) => {
                  const active = s.id === currentTab.id;
                  return (
                    <div
                      key={s.id}
                      onClick={() => {
                        setActiveSheetId(s.id);
                        setSelStart({ col: 0, row: 0 });
                        setSelEnd({ col: 0, row: 0 });
                      }}
                      onDoubleClick={() => {
                        if (!isReadOnly) {
                          setEditingTabId(s.id);
                          setTabNameDraft(s.name);
                        }
                      }}
                      className={`h-7 px-2.5 rounded-t-[3px] border flex items-center gap-1.5 text-[12px] font-semibold shrink-0 cursor-pointer ${
                        active
                          ? 'bg-white border-[#C4D0CA] border-b-white text-[var(--brand)] font-bold'
                          : 'bg-transparent border-transparent text-[#555555] hover:bg-[#E7ECE9]'
                      }`}
                    >
                      {editingTabId === s.id ? (
                        <input
                          type="text"
                          autoFocus
                          value={tabNameDraft}
                          onChange={(e) => setTabNameDraft(e.target.value)}
                          onBlur={() => {
                            const nextName = tabNameDraft.trim() || s.name;
                            const next = sheets.map((t) => (t.id === s.id ? { ...t, name: nextName } : t));
                            setSheets(next);
                            setEditingTabId(null);
                            scheduleAutosave(next);
                          }}
                          onKeyDown={(e) => {
                            if (e.key === 'Enter') (e.currentTarget as HTMLInputElement).blur();
                          }}
                          className="w-20 h-5 px-1 bg-white border border-[var(--brand)] text-[11.5px]"
                        />
                      ) : (
                        <span>{s.name}</span>
                      )}
                      {active && !isReadOnly && (
                        <button
                          type="button"
                          title="シート複製"
                          onClick={(e) => {
                            e.stopPropagation();
                            handleDuplicateTab();
                          }}
                          className="text-[#7A8781] hover:text-[var(--brand)] cursor-pointer"
                        >
                          <Copy className="w-3 h-3" />
                        </button>
                      )}
                      {active && !isReadOnly && sheets.length > 1 && (
                        <button
                          type="button"
                          title="シート削除"
                          onClick={(e) => {
                            e.stopPropagation();
                            handleDeleteTab(s.id);
                          }}
                          className="text-[#7A8781] hover:text-[#C83232] cursor-pointer"
                        >
                          <X className="w-3 h-3" />
                        </button>
                      )}
                    </div>
                  );
                })}
              </div>

              <div className="flex items-center gap-3 text-[11px] font-semibold text-[#444444] tabular-nums shrink-0 pr-2">
                {selectionStats.count > 1 && (
                  <>
                    <span>個数: {selectionStats.count}</span>
                    {selectionStats.numCount > 0 && (
                      <>
                        <span>合計: {selectionStats.sum.toLocaleString('ja-JP', { maximumFractionDigits: 4 })}</span>
                        <span className="hidden sm:inline">
                          平均: {selectionStats.avg.toLocaleString('ja-JP', { maximumFractionDigits: 2 })}
                        </span>
                      </>
                    )}
                  </>
                )}
                <span className="text-[#666666]">
                  {saving ? '保存中...' : statusMsg || (dirty ? '未保存' : '保存済')}
                </span>
              </div>
            </div>

            {/* Clean Printable Output */}
            <div className="hidden print:block p-6 bg-white">
              <h1 className="text-[15pt] font-bold mb-2">
                {title} — {currentTab.name}
              </h1>
              <table className="w-full border-collapse text-[8pt]">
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
                        const k = cellKey(c, r);
                        const raw = currentTab.cells[k] ?? '';
                        const fmt = currentTab.formats[k];
                        const ev = raw.startsWith('=') ? evaluateSheetCell(k, currentTab.cells) : raw;
                        const display = formatSheetDisplayValue(raw, ev, fmt);
                        const align =
                          fmt?.align ||
                          (typeof ev === 'number' && !Number.isNaN(ev) ? 'right' : 'left');
                        return (
                          <td
                            key={k}
                            style={{ backgroundColor: fmt?.bg || '#FFFFFF', color: fmt?.fg || '#111111', textAlign: align }}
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
