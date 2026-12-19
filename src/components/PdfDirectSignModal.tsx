import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { PDFDocumentProxy, RenderTask } from 'pdfjs-dist';
import {
  CheckCircle2,
  ChevronLeft,
  ChevronRight,
  FileText,
  Loader2,
  MousePointerClick,
  PenTool,
  Plus,
  RotateCcw,
  Trash2,
  Type,
  Undo2,
  X,
  ZoomIn,
  ZoomOut,
} from 'lucide-react';
import type {
  PdfSignatureSlot,
  SignatureFontStyle,
  SignedPdfDocumentRecord,
  SignedPdfSignaturePlacement,
} from '../types/survey';
import {
  destroyPdfDocument,
  loadPdfDocumentFromBytes,
  renderPdfPageToCanvas,
} from '../lib/pdfCanvasPreview';
import {
  FONT_STYLE_LABELS,
  renderStrokesToDataUrl,
  renderTypedTextToDataUrl,
  type Stroke,
} from './SignaturePadField';

interface PdfDirectSignModalProps {
  open: boolean;
  fileId: string;
  fileName: string;
  signatureSlots: PdfSignatureSlot[];
  allowFreeSign: boolean;
  initialRecord?: SignedPdfDocumentRecord;
  fetchPdfBytes: () => Promise<Uint8Array>;
  onClose: () => void;
  onConfirm: (record: SignedPdfDocumentRecord | undefined) => void;
}

function clamp(v: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, v));
}

export const PdfDirectSignModal: React.FC<PdfDirectSignModalProps> = ({
  open,
  fileId,
  fileName,
  signatureSlots,
  allowFreeSign,
  initialRecord,
  fetchPdfBytes,
  onClose,
  onConfirm,
}) => {
  const respondentSlots = useMemo(
    () => signatureSlots.filter((s) => s.kind === 'respondent_signature'),
    [signatureSlots]
  );
  const canFreePlace = allowFreeSign || respondentSlots.length === 0;

  const [placements, setPlacements] = useState<SignedPdfSignaturePlacement[]>(
    initialRecord?.signatures ?? []
  );
  const [loadingPdf, setLoadingPdf] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [numPages, setNumPages] = useState(1);
  const [pageIndex, setPageIndex] = useState(0);
  const [zoom, setZoom] = useState(1);
  const [canvasDims, setCanvasDims] = useState<{ width: number; height: number }>({
    width: 680,
    height: 960,
  });
  const [freePlaceArmed, setFreePlaceArmed] = useState(false);

  // Active signing pad dialog state (for a preset slot or a free placement target)
  const [signingTarget, setSigningTarget] = useState<{
    slotId: string;
    label?: string;
    pageIndex: number;
    xRatio: number;
    yRatio: number;
    widthRatio: number;
    heightRatio: number;
    isPresetSlot: boolean;
  } | null>(null);

  const [padTab, setPadTab] = useState<'draw' | 'type'>('draw');
  const [strokes, setStrokes] = useState<Stroke[]>([]);
  const [typedText, setTypedText] = useState('');
  const [fontStyle, setFontStyle] = useState<SignatureFontStyle>('mincho');
  const [applyToAllRemaining, setApplyToAllRemaining] = useState(false);

  const pdfDocRef = useRef<PDFDocumentProxy | null>(null);
  const pdfCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const stageWrapperRef = useRef<HTMLDivElement | null>(null);
  const renderTaskRef = useRef<RenderTask | null>(null);

  const signCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const signContainerRef = useRef<HTMLDivElement | null>(null);
  const signSizeRef = useRef({ width: 520, height: 220 });
  const activeStrokeRef = useRef<Stroke | null>(null);
  const isDrawingRef = useRef(false);

  const dragRef = useRef<{
    type: 'move' | 'resize';
    slotId: string;
    startX: number;
    startY: number;
    origX: number;
    origY: number;
    origW: number;
    origH: number;
    stageW: number;
    stageH: number;
  } | null>(null);

  useEffect(() => {
    if (!open) return;
    setPlacements(initialRecord?.signatures ?? []);
    setFreePlaceArmed(respondentSlots.length === 0);
    setPageIndex(respondentSlots[0]?.pageIndex ?? 0);
    setSigningTarget(null);
  }, [open, initialRecord, respondentSlots]);

  useEffect(() => {
    if (!open) return;
    let cancelled = false;
    setLoadingPdf(true);
    setLoadError(null);

    (async () => {
      try {
        const bytes = await fetchPdfBytes();
        if (cancelled) return;
        const doc = await loadPdfDocumentFromBytes(bytes);
        if (cancelled) {
          await destroyPdfDocument(doc);
          return;
        }
        pdfDocRef.current = doc;
        setNumPages(doc.numPages);
        setPageIndex((prev) => Math.min(prev, Math.max(0, doc.numPages - 1)));
      } catch (err) {
        if (!cancelled) {
          setLoadError(err instanceof Error ? err.message : 'PDFの読み込みに失敗しました。');
        }
      } finally {
        if (!cancelled) setLoadingPdf(false);
      }
    })();

    return () => {
      cancelled = true;
      if (renderTaskRef.current) {
        try {
          renderTaskRef.current.cancel();
        } catch {
          // ignore
        }
        renderTaskRef.current = null;
      }
      if (pdfDocRef.current) {
        void destroyPdfDocument(pdfDocRef.current);
        pdfDocRef.current = null;
      }
    };
  }, [open, fetchPdfBytes]);

  const paintPdfPage = useCallback(async () => {
    const doc = pdfDocRef.current;
    const canvas = pdfCanvasRef.current;
    const wrapper = stageWrapperRef.current;
    if (!doc || !canvas || !wrapper || wrapper.clientWidth <= 0) return;
    const availW = Math.max(240, Math.min(820, wrapper.clientWidth - 16));
    const targetCssWidth = Math.round(availW * zoom);
    const res = await renderPdfPageToCanvas({
      pdfDoc: doc,
      pageIndex,
      canvas,
      targetCssWidth,
      activeRenderTaskRef: renderTaskRef,
    });
    if (res) setCanvasDims(res);
  }, [pageIndex, zoom]);

  useEffect(() => {
    if (!open || loadingPdf || loadError) return;
    paintPdfPage().catch(() => {});
  }, [open, loadingPdf, loadError, paintPdfPage]);

  useEffect(() => {
    if (!open || loadingPdf || loadError) return;
    const wrapper = stageWrapperRef.current;
    if (!wrapper || typeof ResizeObserver === 'undefined') return;
    let lastW = wrapper.clientWidth;
    const ro = new ResizeObserver(() => {
      const nextW = wrapper.clientWidth;
      if (nextW > 0 && Math.abs(nextW - lastW) > 4) {
        lastW = nextW;
        paintPdfPage().catch(() => {});
      }
    });
    ro.observe(wrapper);
    return () => ro.disconnect();
  }, [open, loadingPdf, loadError, paintPdfPage]);

  useEffect(() => {
    if (!open) return;
    const prevOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    return () => {
      document.body.style.overflow = prevOverflow;
    };
  }, [open]);

  // Paint signature pad canvas
  const paintSignCanvas = useCallback((strokeList: Stroke[]) => {
    const canvas = signCanvasRef.current;
    if (!canvas) return;
    const { width, height } = signSizeRef.current;
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    if (canvas.width !== Math.round(width * dpr) || canvas.height !== Math.round(height * dpr)) {
      canvas.width = Math.round(width * dpr);
      canvas.height = Math.round(height * dpr);
    }
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    ctx.save();
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.fillStyle = '#ffffff';
    ctx.fillRect(0, 0, width, height);

    ctx.strokeStyle = '#e2e8f0';
    ctx.lineWidth = 1;
    ctx.setLineDash([4, 4]);
    ctx.beginPath();
    ctx.moveTo(20, height - 32);
    ctx.lineTo(width - 20, height - 32);
    ctx.stroke();
    ctx.setLineDash([]);

    ctx.strokeStyle = '#0f172a';
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';
    ctx.lineWidth = Math.max(2.6, Math.min(4, width * 0.0058));

    const all = activeStrokeRef.current ? [...strokeList, activeStrokeRef.current] : strokeList;
    for (const stroke of all) {
      if (stroke.length === 0) continue;
      ctx.beginPath();
      if (stroke.length === 1) {
        ctx.arc(stroke[0].x * width, stroke[0].y * height, 1.6, 0, Math.PI * 2);
        ctx.fillStyle = '#0f172a';
        ctx.fill();
        continue;
      }
      ctx.moveTo(stroke[0].x * width, stroke[0].y * height);
      for (let i = 1; i < stroke.length - 1; i++) {
        const x1 = stroke[i].x * width;
        const y1 = stroke[i].y * height;
        const x2 = stroke[i + 1].x * width;
        const y2 = stroke[i + 1].y * height;
        ctx.quadraticCurveTo(x1, y1, (x1 + x2) / 2, (y1 + y2) / 2);
      }
      const last = stroke[stroke.length - 1];
      ctx.lineTo(last.x * width, last.y * height);
      ctx.stroke();
    }
    ctx.restore();
  }, []);

  useEffect(() => {
    if (!signingTarget || padTab !== 'draw') return;
    const container = signContainerRef.current;
    if (!container) return;
    const updateSize = () => {
      const w = Math.max(240, Math.floor(container.clientWidth));
      const h = Math.max(150, Math.floor(container.clientHeight) || 200);
      signSizeRef.current = { width: w, height: h };
      paintSignCanvas(strokes);
    };
    updateSize();
    if (typeof ResizeObserver !== 'undefined') {
      const ro = new ResizeObserver(updateSize);
      ro.observe(container);
      return () => ro.disconnect();
    }
  }, [signingTarget, padTab, paintSignCanvas, strokes]);

  const openSignPadForPresetSlot = (slot: PdfSignatureSlot) => {
    setStrokes([]);
    setTypedText('');
    setPadTab('draw');
    setApplyToAllRemaining(false);
    setSigningTarget({
      slotId: slot.id,
      label: slot.label,
      pageIndex: slot.pageIndex,
      xRatio: slot.xRatio,
      yRatio: slot.yRatio,
      widthRatio: slot.widthRatio,
      heightRatio: slot.heightRatio,
      isPresetSlot: true,
    });
  };

  const openSignPadAtCenter = (cx: number, cy: number) => {
    const w = 0.28;
    const h = 0.085;
    const xRatio = clamp(cx - w / 2, 0.02, 0.98 - w);
    const yRatio = clamp(cy - h / 2, 0.02, 0.98 - h);
    setStrokes([]);
    setTypedText('');
    setPadTab('draw');
    setApplyToAllRemaining(false);
    setSigningTarget({
      slotId: `free_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
      label: '手書き署名',
      pageIndex,
      xRatio: Math.round(xRatio * 10000) / 10000,
      yRatio: Math.round(yRatio * 10000) / 10000,
      widthRatio: w,
      heightRatio: h,
      isPresetSlot: false,
    });
  };

  const handlePdfStageClick = (e: React.MouseEvent<HTMLDivElement>) => {
    if (!canFreePlace || !freePlaceArmed) return;
    const rect = e.currentTarget.getBoundingClientRect();
    const rx = clamp((e.clientX - rect.left) / Math.max(1, rect.width), 0, 1);
    const ry = clamp((e.clientY - rect.top) / Math.max(1, rect.height), 0, 1);
    openSignPadAtCenter(rx, ry);
  };

  const commitTargetSignature = () => {
    if (!signingTarget) return;
    const nowIso = new Date().toISOString();
    let imageDataUrl = '';
    if (padTab === 'draw') {
      if (strokes.length === 0) return;
      imageDataUrl = renderStrokesToDataUrl(
        strokes,
        signSizeRef.current.width,
        signSizeRef.current.height
      );
    } else {
      if (!typedText.trim()) return;
      imageDataUrl = renderTypedTextToDataUrl(typedText, fontStyle);
    }
    if (!imageDataUrl) return;

    const baseSig: SignedPdfSignaturePlacement = {
      slotId: signingTarget.slotId,
      ...(signingTarget.label ? { label: signingTarget.label } : {}),
      pageIndex: signingTarget.pageIndex,
      xRatio: signingTarget.xRatio,
      yRatio: signingTarget.yRatio,
      widthRatio: signingTarget.widthRatio,
      heightRatio: signingTarget.heightRatio,
      mode: padTab,
      imageDataUrl,
      ...(padTab === 'type' ? { typedText: typedText.trim(), fontStyle } : {}),
      signedAt: nowIso,
    };

    setPlacements((prev) => {
      const next = prev.filter((p) => p.slotId !== signingTarget.slotId);
      next.push(baseSig);
      if (applyToAllRemaining && respondentSlots.length > 1) {
        const covered = new Set(next.map((p) => p.slotId));
        for (const slot of respondentSlots) {
          if (covered.has(slot.id)) continue;
          next.push({
            ...baseSig,
            slotId: slot.id,
            ...(slot.label ? { label: slot.label } : {}),
            pageIndex: slot.pageIndex,
            xRatio: slot.xRatio,
            yRatio: slot.yRatio,
            widthRatio: slot.widthRatio,
            heightRatio: slot.heightRatio,
          });
        }
      }
      return next;
    });
    setSigningTarget(null);
    if (!signingTarget.isPresetSlot) {
      setFreePlaceArmed(false);
    }
  };

  const handleFreeDragStart = (
    e: React.PointerEvent<HTMLElement>,
    p: SignedPdfSignaturePlacement,
    type: 'move' | 'resize'
  ) => {
    e.stopPropagation();
    e.preventDefault();
    const stage = (e.currentTarget as HTMLElement).closest('[data-sign-stage="true"]');
    const rect = stage?.getBoundingClientRect();
    dragRef.current = {
      type,
      slotId: p.slotId,
      startX: e.clientX,
      startY: e.clientY,
      origX: p.xRatio,
      origY: p.yRatio,
      origW: p.widthRatio,
      origH: p.heightRatio,
      stageW: Math.max(100, rect?.width ?? canvasDims.width),
      stageH: Math.max(100, rect?.height ?? canvasDims.height),
    };
  };

  useEffect(() => {
    const onMove = (e: PointerEvent) => {
      const d = dragRef.current;
      if (!d) return;
      const dx = (e.clientX - d.startX) / d.stageW;
      const dy = (e.clientY - d.startY) / d.stageH;
      setPlacements((prev) =>
        prev.map((p) => {
          if (p.slotId !== d.slotId) return p;
          if (d.type === 'move') {
            return {
              ...p,
              xRatio: Math.round(clamp(d.origX + dx, 0, Math.max(0, 1 - p.widthRatio)) * 10000) / 10000,
              yRatio: Math.round(clamp(d.origY + dy, 0, Math.max(0, 1 - p.heightRatio)) * 10000) / 10000,
            };
          } else {
            return {
              ...p,
              widthRatio: Math.round(clamp(d.origW + dx, 0.06, Math.min(0.85, 1 - p.xRatio)) * 10000) / 10000,
              heightRatio: Math.round(clamp(d.origH + dy, 0.03, Math.min(0.5, 1 - p.yRatio)) * 10000) / 10000,
            };
          }
        })
      );
    };
    const onUp = () => {
      dragRef.current = null;
    };
    window.addEventListener('pointermove', onMove);
    window.addEventListener('pointerup', onUp);
    window.addEventListener('pointercancel', onUp);
    return () => {
      window.removeEventListener('pointermove', onMove);
      window.removeEventListener('pointerup', onUp);
      window.removeEventListener('pointercancel', onUp);
    };
  }, []);

  const placementBySlotId = useMemo(() => {
    const m = new Map<string, SignedPdfSignaturePlacement>();
    for (const p of placements) m.set(p.slotId, p);
    return m;
  }, [placements]);

  const presetSlotIds = useMemo(() => new Set(respondentSlots.map((s) => s.id)), [respondentSlots]);
  const currentPagePresetSlots = useMemo(
    () => respondentSlots.filter((s) => s.pageIndex === pageIndex),
    [respondentSlots, pageIndex]
  );
  const currentPageFreePlacements = useMemo(
    () => placements.filter((p) => !presetSlotIds.has(p.slotId) && p.pageIndex === pageIndex),
    [placements, presetSlotIds, pageIndex]
  );

  const requiredSlots = useMemo(
    () => respondentSlots.filter((s) => s.required !== false),
    [respondentSlots]
  );
  const missingRequiredSlots = useMemo(
    () => requiredSlots.filter((s) => !placementBySlotId.has(s.id)),
    [requiredSlots, placementBySlotId]
  );
  const signedPresetCount = respondentSlots.filter((s) => placementBySlotId.has(s.id)).length;

  const selectedFontCss =
    FONT_STYLE_LABELS.find((f) => f.id === fontStyle)?.cssFont ?? FONT_STYLE_LABELS[0].cssFont;

  if (!open) return null;

  return (
    <div
      className="fixed inset-0 z-50 bg-slate-900/65 flex flex-col"
      role="dialog"
      aria-modal="true"
      aria-label="PDF直接署名"
    >
      <div className="bg-white border-b border-gray-200 px-3 sm:px-6 py-2.5 sm:py-3 flex flex-wrap items-center justify-between gap-2.5 shrink-0">
        <div className="min-w-0 flex-1">
          <div className="flex items-center gap-2">
            <FileText className="w-4 h-4 text-[#005aa0] shrink-0" />
            <h2 className="text-sm sm:text-base font-bold text-black truncate">
              書類内容の確認と直接署名
            </h2>
          </div>
          <p className="text-xs text-slate-600 truncate mt-0.5">{fileName}</p>
        </div>

        <div className="flex items-center justify-end gap-2 w-full sm:w-auto shrink-0">
          <button
            type="button"
            onClick={onClose}
            className="min-h-[40px] px-3 rounded-md border border-gray-300 bg-white hover:bg-slate-50 text-xs font-bold text-black whitespace-nowrap cursor-pointer"
          >
            閉じる
          </button>
          <button
            type="button"
            disabled={missingRequiredSlots.length > 0}
            onClick={() => {
              if (placements.length === 0) {
                onConfirm(undefined);
              } else {
                onConfirm({
                  fileId,
                  fileName,
                  signedAt: new Date().toISOString(),
                  signatures: placements,
                });
              }
            }}
            className="min-h-[40px] px-3.5 sm:px-4 rounded-md bg-[#005aa0] hover:bg-[#004a80] disabled:opacity-45 text-xs font-bold text-white whitespace-nowrap cursor-pointer"
          >
            {missingRequiredSlots.length > 0
              ? `必須サイン残り ${missingRequiredSlots.length}箇所`
              : `署名を完了する (${placements.length}箇所)`}
          </button>
        </div>
      </div>

      {/* Subbar */}
      <div className="bg-slate-50 border-b border-gray-200 px-3 sm:px-6 py-2 flex flex-col lg:flex-row lg:items-center lg:justify-between gap-2 shrink-0">
        <div className="flex items-center gap-1.5 sm:gap-2 overflow-x-auto pb-0.5 sm:pb-0 sm:flex-wrap sm:overflow-visible">
          {respondentSlots.length > 0 && (
            <span className="text-xs font-bold text-slate-700 tabular-nums whitespace-nowrap shrink-0">
              指定サイン欄: {signedPresetCount} / {respondentSlots.length} 完了
            </span>
          )}
          {missingRequiredSlots.length > 0 && (
            <button
              type="button"
              onClick={() => {
                const target = missingRequiredSlots[0];
                setPageIndex(target.pageIndex);
                openSignPadForPresetSlot(target);
              }}
              className="min-h-[38px] inline-flex items-center gap-1.5 px-2.5 sm:px-3 rounded-md bg-[#005aa0] hover:bg-[#004a80] text-xs font-bold text-white whitespace-nowrap shrink-0 cursor-pointer"
            >
              <PenTool className="w-3.5 h-3.5" />
              <span>未署名の必須枠へサイン</span>
            </button>
          )}
          {canFreePlace && (
            <>
              <button
                type="button"
                onClick={() => setFreePlaceArmed((v) => !v)}
                className={`min-h-[38px] inline-flex items-center gap-1.5 px-2.5 sm:px-3 rounded-md border text-xs font-bold whitespace-nowrap shrink-0 cursor-pointer ${
                  freePlaceArmed
                    ? 'bg-amber-50 border-amber-500 text-amber-900'
                    : 'bg-white border-gray-300 text-black hover:bg-slate-100'
                }`}
              >
                <MousePointerClick className="w-3.5 h-3.5" />
                <span>{freePlaceArmed ? 'PDF上をタップして署名' : '好きな場所をタップして署名'}</span>
              </button>
              <button
                type="button"
                onClick={() => openSignPadAtCenter(0.65, 0.78)}
                className="min-h-[38px] inline-flex items-center gap-1.5 px-2.5 sm:px-3 rounded-md border border-gray-300 bg-white hover:bg-slate-100 text-xs font-bold text-black whitespace-nowrap shrink-0 cursor-pointer"
              >
                <Plus className="w-3.5 h-3.5" />
                <span>署名を追加</span>
              </button>
            </>
          )}
        </div>

        <div className="flex items-center justify-between lg:justify-end gap-1.5 tabular-nums">
          <div className="flex items-center gap-1">
            <button
              type="button"
              disabled={pageIndex <= 0}
              onClick={() => setPageIndex((p) => Math.max(0, p - 1))}
              aria-label="前のページ"
              className="min-w-[36px] min-h-[36px] sm:min-w-[38px] sm:min-h-[38px] inline-flex items-center justify-center rounded-md border border-gray-300 bg-white hover:bg-slate-100 disabled:opacity-40 cursor-pointer"
            >
              <ChevronLeft className="w-4 h-4" />
            </button>
            <span className="px-1.5 sm:px-2 text-xs font-bold text-black">
              {pageIndex + 1} / {numPages}
            </span>
            <button
              type="button"
              disabled={pageIndex >= numPages - 1}
              onClick={() => setPageIndex((p) => Math.min(numPages - 1, p + 1))}
              aria-label="次のページ"
              className="min-w-[36px] min-h-[36px] sm:min-w-[38px] sm:min-h-[38px] inline-flex items-center justify-center rounded-md border border-gray-300 bg-white hover:bg-slate-100 disabled:opacity-40 cursor-pointer"
            >
              <ChevronRight className="w-4 h-4" />
            </button>
          </div>
          <div className="hidden sm:block w-px h-5 bg-gray-300 mx-1" />
          <div className="flex items-center gap-1">
            <button
              type="button"
              disabled={zoom <= 0.65}
              onClick={() => setZoom((z) => Math.max(0.6, Math.round((z - 0.15) * 100) / 100))}
              aria-label="縮小"
              className="min-w-[36px] min-h-[36px] sm:min-w-[38px] sm:min-h-[38px] inline-flex items-center justify-center rounded-md border border-gray-300 bg-white hover:bg-slate-100 disabled:opacity-40 cursor-pointer"
            >
              <ZoomOut className="w-4 h-4" />
            </button>
            <span className="px-1 text-xs font-bold text-slate-700 w-11 text-center">
              {Math.round(zoom * 100)}%
            </span>
            <button
              type="button"
              disabled={zoom >= 1.75}
              onClick={() => setZoom((z) => Math.min(1.8, Math.round((z + 0.15) * 100) / 100))}
              aria-label="拡大"
              className="min-w-[36px] min-h-[36px] sm:min-w-[38px] sm:min-h-[38px] inline-flex items-center justify-center rounded-md border border-gray-300 bg-white hover:bg-slate-100 disabled:opacity-40 cursor-pointer"
            >
              <ZoomIn className="w-4 h-4" />
            </button>
          </div>
        </div>
      </div>

      {/* PDF Stage */}
      <div
        ref={stageWrapperRef}
        className="flex-1 min-h-0 overflow-auto p-2.5 sm:p-6 bg-slate-200/75 flex justify-center items-start"
      >
        {loadingPdf ? (
          <div className="bg-white rounded-md border border-gray-300 p-10 flex flex-col items-center gap-3 my-8">
            <Loader2 className="w-7 h-7 text-[#005aa0] animate-spin" />
            <p className="text-sm font-bold text-black">PDFを読み込んでいます...</p>
          </div>
        ) : loadError ? (
          <div className="bg-white rounded-md border border-rose-300 p-8 max-w-md my-8 text-center">
            <p className="text-sm font-bold text-rose-700">{loadError}</p>
          </div>
        ) : (
          <div
            data-sign-stage="true"
            onClick={handlePdfStageClick}
            style={{ width: canvasDims.width, height: canvasDims.height }}
            className={`relative bg-white shadow-md border border-gray-300 select-none shrink-0 ${
              canFreePlace && freePlaceArmed ? 'cursor-crosshair' : ''
            }`}
          >
            <canvas ref={pdfCanvasRef} className="block pointer-events-none" />

            {/* Preset Respondent Signature Slots */}
            {currentPagePresetSlots.map((slot) => {
              const placed = placementBySlotId.get(slot.id);
              return (
                <div
                  key={slot.id}
                  onClick={(e) => {
                    e.stopPropagation();
                    openSignPadForPresetSlot(slot);
                  }}
                  style={{
                    left: `${slot.xRatio * 100}%`,
                    top: `${slot.yRatio * 100}%`,
                    width: `${slot.widthRatio * 100}%`,
                    height: `${slot.heightRatio * 100}%`,
                  }}
                  className={`absolute rounded-sm transition-colors cursor-pointer flex items-center justify-center ${
                    placed
                      ? 'border-2 border-emerald-600/80 bg-emerald-50/20 hover:bg-emerald-50/35'
                      : 'border-2 border-dashed border-[#005aa0] bg-[#005aa0]/10 hover:bg-[#005aa0]/20'
                  }`}
                >
                  {placed ? (
                    <>
                      <img
                        src={placed.imageDataUrl}
                        alt={slot.label || '署名済み'}
                        className="w-[92%] h-[92%] object-contain pointer-events-none"
                      />
                      <button
                        type="button"
                        aria-label="署名を削除"
                        onClick={(e) => {
                          e.stopPropagation();
                          setPlacements((prev) => prev.filter((p) => p.slotId !== slot.id));
                        }}
                        className="absolute -top-3 -right-3 w-7 h-7 sm:-top-2.5 sm:-right-2.5 sm:w-6 sm:h-6 rounded-full bg-white border border-gray-300 shadow flex items-center justify-center text-rose-700 hover:bg-rose-50 cursor-pointer"
                      >
                        <X className="w-3.5 h-3.5" />
                      </button>
                    </>
                  ) : (
                    <div className="px-1 text-center pointer-events-none">
                      <div className="text-[10px] sm:text-[11px] font-bold text-[#005aa0] leading-tight">
                        {slot.label || 'タップしてサイン'}
                        {slot.required !== false ? ' *' : ''}
                      </div>
                      <div className="hidden sm:block text-[10px] text-slate-600">ここをクリックして署名</div>
                    </div>
                  )}
                </div>
              );
            })}

            {/* Free-Placed Signatures */}
            {currentPageFreePlacements.map((p) => (
              <div
                key={p.slotId}
                onClick={(e) => e.stopPropagation()}
                onPointerDown={(e) => handleFreeDragStart(e, p, 'move')}
                style={{
                  left: `${p.xRatio * 100}%`,
                  top: `${p.yRatio * 100}%`,
                  width: `${p.widthRatio * 100}%`,
                  height: `${p.heightRatio * 100}%`,
                }}
                className="absolute border-2 border-[#005aa0]/80 bg-white/40 cursor-move flex items-center justify-center touch-none z-20"
              >
                <img
                  src={p.imageDataUrl}
                  alt="手書き署名"
                  className="w-[92%] h-[92%] object-contain pointer-events-none"
                />
                <button
                  type="button"
                  aria-label="署名を削除"
                  onPointerDown={(e) => e.stopPropagation()}
                  onClick={(e) => {
                    e.stopPropagation();
                    setPlacements((prev) => prev.filter((item) => item.slotId !== p.slotId));
                  }}
                  className="absolute -top-3 -right-3 w-7 h-7 sm:-top-2.5 sm:-right-2.5 sm:w-6 sm:h-6 rounded-full bg-white border border-gray-300 shadow flex items-center justify-center text-rose-700 hover:bg-rose-50 cursor-pointer"
                >
                  <Trash2 className="w-3 h-3" />
                </button>
                <button
                  type="button"
                  aria-label="サイズ変更"
                  onPointerDown={(e) => handleFreeDragStart(e, p, 'resize')}
                  className="absolute -right-3 -bottom-3 w-6 h-6 sm:-right-2 sm:-bottom-2 sm:w-4 sm:h-4 rounded-sm bg-white border-2 border-[#005aa0] cursor-nwse-resize touch-none shadow-sm"
                />
              </div>
            ))}
          </div>
        )}
      </div>

      {/* Signature Drawing / Typing Sheet */}
      {signingTarget && (
        <div
          className="fixed inset-0 z-[60] bg-slate-900/55 flex items-center justify-center p-2.5 sm:p-6"
          role="dialog"
          aria-modal="true"
          aria-label="署名入力"
        >
          <div className="bg-white rounded-lg border border-gray-200 shadow-xl w-full max-w-xl max-h-[92dvh] overflow-hidden flex flex-col">
            <div className="px-4 py-2.5 sm:py-3 border-b border-gray-200 flex items-center justify-between gap-2 shrink-0">
              <div className="text-sm font-bold text-black truncate">
                {signingTarget.label ? `「${signingTarget.label}」に署名` : 'PDFに署名'}
              </div>
              <button
                type="button"
                onClick={() => setSigningTarget(null)}
                aria-label="閉じる"
                className="min-w-[38px] min-h-[38px] inline-flex items-center justify-center rounded-md border border-gray-200 text-black hover:bg-slate-100 shrink-0 cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="flex items-center border-b border-gray-200 bg-slate-50 px-4 pt-2 gap-2 shrink-0">
              <button
                type="button"
                onClick={() => setPadTab('draw')}
                className={`min-h-[40px] inline-flex items-center gap-1.5 px-3 py-2 text-xs font-bold rounded-t border-b-2 cursor-pointer whitespace-nowrap ${
                  padTab === 'draw'
                    ? 'bg-white border-[#005aa0] text-[#005aa0]'
                    : 'border-transparent text-black hover:text-[#005aa0]'
                }`}
              >
                <PenTool className="w-3.5 h-3.5" />
                <span>手書き署名</span>
              </button>
              <button
                type="button"
                onClick={() => setPadTab('type')}
                className={`min-h-[40px] inline-flex items-center gap-1.5 px-3 py-2 text-xs font-bold rounded-t border-b-2 cursor-pointer whitespace-nowrap ${
                  padTab === 'type'
                    ? 'bg-white border-[#005aa0] text-[#005aa0]'
                    : 'border-transparent text-black hover:text-[#005aa0]'
                }`}
              >
                <Type className="w-3.5 h-3.5" />
                <span>文字入力署名</span>
              </button>
            </div>

            <div className="flex-1 min-h-0 overflow-y-auto">
              {padTab === 'draw' ? (
                <div className="p-3.5 sm:p-4 space-y-3">
                  <div
                    ref={signContainerRef}
                    className="relative w-full h-[175px] sm:h-[220px] rounded-md border border-gray-300 bg-white overflow-hidden"
                  >
                    <canvas
                      ref={signCanvasRef}
                      onPointerDown={(e) => {
                        e.preventDefault();
                        e.currentTarget.setPointerCapture(e.pointerId);
                        const rect = e.currentTarget.getBoundingClientRect();
                        isDrawingRef.current = true;
                        activeStrokeRef.current = [
                          {
                            x: clamp((e.clientX - rect.left) / Math.max(1, rect.width), 0, 1),
                            y: clamp((e.clientY - rect.top) / Math.max(1, rect.height), 0, 1),
                          },
                        ];
                        paintSignCanvas(strokes);
                      }}
                      onPointerMove={(e) => {
                        if (!isDrawingRef.current || !activeStrokeRef.current) return;
                        e.preventDefault();
                        const rect = e.currentTarget.getBoundingClientRect();
                        activeStrokeRef.current.push({
                          x: clamp((e.clientX - rect.left) / Math.max(1, rect.width), 0, 1),
                          y: clamp((e.clientY - rect.top) / Math.max(1, rect.height), 0, 1),
                        });
                        paintSignCanvas(strokes);
                      }}
                      onPointerUp={() => {
                        if (!isDrawingRef.current || !activeStrokeRef.current) return;
                        isDrawingRef.current = false;
                        const next = [...strokes, activeStrokeRef.current];
                        activeStrokeRef.current = null;
                        setStrokes(next);
                        paintSignCanvas(next);
                      }}
                      onPointerCancel={() => {
                        isDrawingRef.current = false;
                        activeStrokeRef.current = null;
                      }}
                      className="block w-full h-full touch-none cursor-crosshair"
                    />
                    {strokes.length === 0 && (
                      <div className="pointer-events-none absolute inset-0 flex items-center justify-center px-3 text-center">
                        <span className="text-xs text-slate-500">枠内にサインをご記入ください</span>
                      </div>
                    )}
                  </div>

                  <div className="flex items-center gap-2">
                    <button
                      type="button"
                      disabled={strokes.length === 0}
                      onClick={() => {
                        const next = strokes.slice(0, -1);
                        setStrokes(next);
                        paintSignCanvas(next);
                      }}
                      className="min-h-[38px] inline-flex items-center gap-1 px-3 text-xs font-bold text-black bg-slate-100 hover:bg-slate-200 disabled:opacity-40 rounded-md border border-gray-300 cursor-pointer whitespace-nowrap"
                    >
                      <Undo2 className="w-3.5 h-3.5" />
                      <span>1画戻す</span>
                    </button>
                    <button
                      type="button"
                      disabled={strokes.length === 0}
                      onClick={() => {
                        setStrokes([]);
                        paintSignCanvas([]);
                      }}
                      className="min-h-[38px] inline-flex items-center gap-1 px-3 text-xs font-bold text-black bg-slate-100 hover:bg-slate-200 disabled:opacity-40 rounded-md border border-gray-300 cursor-pointer whitespace-nowrap"
                    >
                      <RotateCcw className="w-3.5 h-3.5" />
                      <span>消去</span>
                    </button>
                  </div>
                </div>
              ) : (
                <div className="p-3.5 sm:p-4 space-y-3">
                  <div>
                    <label className="block text-xs font-bold text-black mb-1">署名氏名</label>
                    <input
                      type="text"
                      maxLength={80}
                      value={typedText}
                      onChange={(e) => setTypedText(e.target.value)}
                      placeholder="例: 山田 太郎"
                      className="w-full h-11 px-3 rounded-md border border-gray-300 text-base text-black focus:outline-none focus:border-[#005aa0]"
                    />
                  </div>
                  <div className="grid grid-cols-3 gap-1.5 sm:gap-2">
                    {FONT_STYLE_LABELS.map((f) => (
                      <button
                        key={f.id}
                        type="button"
                        onClick={() => setFontStyle(f.id)}
                        className={`min-h-[38px] px-1.5 sm:px-2 text-xs font-bold rounded-md border cursor-pointer truncate ${
                          fontStyle === f.id
                            ? 'bg-[#f0f7ff] border-[#005aa0] text-[#005aa0]'
                            : 'bg-white border-gray-300 text-black hover:bg-slate-50'
                        }`}
                      >
                        {f.label}
                      </button>
                    ))}
                  </div>
                  <div className="rounded-md border border-gray-300 bg-slate-50 p-3 sm:p-4 min-h-[82px] sm:min-h-[90px] flex items-center justify-center">
                    {typedText.trim() ? (
                      <span
                        style={{ fontFamily: selectedFontCss }}
                        className="text-xl sm:text-2xl font-semibold text-black text-center break-words [overflow-wrap:anywhere] max-w-full"
                      >
                        {typedText.trim()}
                      </span>
                    ) : (
                      <span className="text-xs text-slate-500">プレビューが表示されます</span>
                    )}
                  </div>
                </div>
              )}

              {respondentSlots.length > 1 && signingTarget.isPresetSlot && (
                <div className="px-3.5 sm:px-4 pb-3">
                  <label className="flex items-start gap-2 text-xs text-black cursor-pointer">
                    <input
                      type="checkbox"
                      checked={applyToAllRemaining}
                      onChange={(e) => setApplyToAllRemaining(e.target.checked)}
                      className="mt-0.5 w-4 h-4 accent-[#005aa0] shrink-0"
                    />
                    <span>他の未署名サイン欄にも同じ署名をまとめて適用する</span>
                  </label>
                </div>
              )}
            </div>

            <div className="px-3.5 sm:px-4 py-3 pb-safe border-t border-gray-200 bg-slate-50 flex flex-wrap items-center justify-end gap-2 shrink-0">
              <button
                type="button"
                onClick={() => setSigningTarget(null)}
                className="min-h-[40px] px-3.5 rounded-md border border-gray-300 bg-white text-xs font-bold text-black cursor-pointer"
              >
                キャンセル
              </button>
              <button
                type="button"
                disabled={padTab === 'draw' ? strokes.length === 0 : !typedText.trim()}
                onClick={commitTargetSignature}
                className="min-h-[40px] inline-flex items-center gap-1.5 px-4 rounded-md bg-[#005aa0] hover:bg-[#004a80] disabled:opacity-45 text-xs font-bold text-white cursor-pointer"
              >
                <CheckCircle2 className="w-4 h-4" />
                <span>この位置に署名を入れる</span>
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
