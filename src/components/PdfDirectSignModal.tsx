import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { PDFDocumentProxy, RenderTask } from 'pdfjs-dist';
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
      <div className="bg-[#F3F5F4] border-b border-[#BCC6C2] px-3 sm:px-5 py-2.5 flex flex-wrap items-center justify-between gap-2.5 shrink-0">
        <div className="min-w-0 flex-1">
          <h2 className="text-[14px] sm:text-[15px] font-bold text-[#222222] truncate">
            書類内容の確認と直接署名
          </h2>
          <p className="text-[12px] text-[#222222] truncate mt-0.5">{fileName}</p>
        </div>

        <div className="flex items-center justify-end gap-2 w-full sm:w-auto shrink-0">
          <button
            type="button"
            onClick={onClose}
            className="min-h-[40px] px-3 rounded-[3px] border border-gray-300 bg-white hover:bg-[#F5F6F6] text-xs font-bold text-black whitespace-nowrap cursor-pointer"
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
            className="min-h-[40px] px-3.5 sm:px-4 rounded-[3px] bg-[var(--brand)] hover:bg-[var(--brand-dark)] disabled:opacity-45 text-xs font-bold text-white whitespace-nowrap cursor-pointer"
          >
            {missingRequiredSlots.length > 0
              ? `必須サイン残り ${missingRequiredSlots.length}箇所`
              : `署名を完了する (${placements.length}箇所)`}
          </button>
        </div>
      </div>

      {/* Subbar */}
      <div className="bg-[#F5F6F6] border-b border-[#D9DEDC] px-3 sm:px-6 py-2 flex flex-col lg:flex-row lg:items-center lg:justify-between gap-2 shrink-0">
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
              className="h-8 px-3 rounded-[3px] bg-[var(--brand)] hover:bg-[var(--brand-dark)] text-[12px] font-bold text-white whitespace-nowrap shrink-0 cursor-pointer"
            >
              未署名の必須枠へサイン
            </button>
          )}
          {canFreePlace && (
            <>
              <button
                type="button"
                onClick={() => setFreePlaceArmed((v) => !v)}
                className={`h-8 px-3 rounded-[3px] border text-[12px] font-bold whitespace-nowrap shrink-0 cursor-pointer ${
                  freePlaceArmed
                    ? 'bg-[#FFF9EE] border-[#E5C98B] text-[#8A5A00]'
                    : 'bg-white border-[#8B9793] text-[#222222] hover:bg-[#ECEFEE]'
                }`}
              >
                {freePlaceArmed ? 'PDF上をタップして署名中' : '任意の位置をタップして署名'}
              </button>
              <button
                type="button"
                onClick={() => openSignPadAtCenter(0.65, 0.78)}
                className="h-8 px-3 rounded-[3px] border border-[#8B9793] bg-white hover:bg-[#ECEFEE] text-[12px] font-bold text-[#222222] whitespace-nowrap shrink-0 cursor-pointer"
              >
                署名を追加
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
              className="h-8 px-2.5 inline-flex items-center justify-center rounded-[3px] border border-[#8B9793] bg-white hover:bg-[#ECEFEE] disabled:opacity-40 text-[12px] font-bold text-[#222222] cursor-pointer"
            >
              前へ
            </button>
            <span className="px-2 text-[12px] font-bold text-[#222222]">
              {pageIndex + 1} / {numPages}
            </span>
            <button
              type="button"
              disabled={pageIndex >= numPages - 1}
              onClick={() => setPageIndex((p) => Math.min(numPages - 1, p + 1))}
              aria-label="次のページ"
              className="h-8 px-2.5 inline-flex items-center justify-center rounded-[3px] border border-[#8B9793] bg-white hover:bg-[#ECEFEE] disabled:opacity-40 text-[12px] font-bold text-[#222222] cursor-pointer"
            >
              次へ
            </button>
          </div>
          <div className="hidden sm:block w-px h-5 bg-[#BCC6C2] mx-1" />
          <div className="flex items-center gap-1">
            <button
              type="button"
              disabled={zoom <= 0.65}
              onClick={() => setZoom((z) => Math.max(0.6, Math.round((z - 0.15) * 100) / 100))}
              aria-label="縮小"
              className="h-8 px-2.5 inline-flex items-center justify-center rounded-[3px] border border-[#8B9793] bg-white hover:bg-[#ECEFEE] disabled:opacity-40 text-[12px] font-bold text-[#222222] cursor-pointer"
            >
              縮小
            </button>
            <span className="px-1 text-[12px] font-bold text-[#333333] w-11 text-center">
              {Math.round(zoom * 100)}%
            </span>
            <button
              type="button"
              disabled={zoom >= 1.75}
              onClick={() => setZoom((z) => Math.min(1.8, Math.round((z + 0.15) * 100) / 100))}
              aria-label="拡大"
              className="h-8 px-2.5 inline-flex items-center justify-center rounded-[3px] border border-[#8B9793] bg-white hover:bg-[#ECEFEE] disabled:opacity-40 text-[12px] font-bold text-[#222222] cursor-pointer"
            >
              拡大
            </button>
          </div>
        </div>
      </div>

      {/* PDF Stage */}
      <div
        ref={stageWrapperRef}
        className="flex-1 min-h-0 overflow-auto p-2.5 sm:p-6 bg-[#F0F3F2] flex justify-center items-start"
      >
        {loadingPdf ? (
          <div className="bg-white rounded-[3px] border border-[#A8B3AF] px-10 py-8 text-center my-8">
            <p className="text-[13px] font-bold text-[#222222]">PDFを読み込んでいます...</p>
          </div>
        ) : loadError ? (
          <div className="bg-[#FDF2F2] rounded-[3px] border border-[#C83232] p-6 max-w-md my-8 text-center">
            <p className="text-[13px] font-bold text-[#B42323]">{loadError}</p>
          </div>
        ) : (
          <div
            data-sign-stage="true"
            onClick={handlePdfStageClick}
            style={{ width: canvasDims.width, height: canvasDims.height }}
            className={`relative bg-white shadow-none border border-gray-300 select-none shrink-0 ${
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
                  className={`absolute rounded-[3px] transition-colors cursor-pointer flex items-center justify-center ${
                    placed
                      ? 'border-2 border-emerald-600/80 bg-[#EEF8F4]/20 hover:bg-[#EEF8F4]/35'
                      : 'border-2 border-dashed border-[var(--brand)] bg-[var(--brand)]/10 hover:bg-[var(--brand)]/20'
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
                        className="absolute -top-3 -right-3 h-6 px-1.5 rounded-[3px] bg-white border border-[#C83232] shadow-none flex items-center justify-center text-[10px] font-bold text-[#B42323] hover:bg-[#FDF2F2] cursor-pointer"
                      >
                        削除
                      </button>
                    </>
                  ) : (
                    <div className="px-1 text-center pointer-events-none">
                      <div className="text-[10px] sm:text-[11px] font-bold text-[var(--brand)] leading-tight">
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
                className="absolute border-2 border-[var(--brand)]/80 bg-white/40 cursor-move flex items-center justify-center touch-none z-20"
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
                  className="absolute -top-3 -right-3 h-6 px-1.5 rounded-[3px] bg-white border border-[#C83232] shadow-none flex items-center justify-center text-[10px] font-bold text-[#B42323] hover:bg-[#FDF2F2] cursor-pointer"
                >
                  削除
                </button>
                <button
                  type="button"
                  aria-label="サイズ変更"
                  onPointerDown={(e) => handleFreeDragStart(e, p, 'resize')}
                  className="absolute -right-3 -bottom-3 w-6 h-6 sm:-right-2 sm:-bottom-2 sm:w-4 sm:h-4 rounded-[3px] bg-white border-2 border-[var(--brand)] cursor-nwse-resize touch-none shadow-none"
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
          onMouseDown={(e) => {
            if (e.target === e.currentTarget) setSigningTarget(null);
          }}
        >
          <div className="bg-white rounded-[3px] border border-[#D9DEDC] shadow-[0_8px_24px_rgba(0,0,0,0.12)] w-full max-w-xl max-h-[92dvh] overflow-hidden flex flex-col">
            <div className="px-4 py-2.5 border-b border-[#BCC6C2] bg-[#F3F5F4] flex items-center justify-between gap-2 shrink-0">
              <div className="text-[14px] font-bold text-[#222222] truncate">
                {signingTarget.label ? `「${signingTarget.label}」に署名` : 'PDFに署名'}
              </div>
              <button
                type="button"
                onClick={() => setSigningTarget(null)}
                className="h-8 px-3 inline-flex items-center justify-center rounded-[3px] border border-[#8B9793] bg-white text-[12px] font-bold text-[#222222] hover:bg-[#ECEFEE] shrink-0 cursor-pointer"
              >
                閉じる
              </button>
            </div>

            <div className="flex items-center border-b border-[#BCC6C2] bg-[#F5F6F6] px-4 pt-2 gap-1 shrink-0">
              <button
                type="button"
                onClick={() => setPadTab('draw')}
                className={`min-h-9 inline-flex items-center px-3 py-1.5 text-[12px] font-bold rounded-[3px] border-t border-l border-r cursor-pointer whitespace-nowrap ${
                  padTab === 'draw'
                    ? 'bg-white border-[#BCC6C2] text-[var(--brand)] -mb-px'
                    : 'bg-[#e6e6e6] border-transparent text-[#333333] hover:text-[var(--brand)]'
                }`}
              >
                手書き署名
              </button>
              <button
                type="button"
                onClick={() => setPadTab('type')}
                className={`min-h-9 inline-flex items-center px-3 py-1.5 text-[12px] font-bold rounded-[3px] border-t border-l border-r cursor-pointer whitespace-nowrap ${
                  padTab === 'type'
                    ? 'bg-white border-[#BCC6C2] text-[var(--brand)] -mb-px'
                    : 'bg-[#e6e6e6] border-transparent text-[#333333] hover:text-[var(--brand)]'
                }`}
              >
                文字入力署名
              </button>
            </div>

            <div className="flex-1 min-h-0 overflow-y-auto">
              {padTab === 'draw' ? (
                <div className="p-3.5 sm:p-4 space-y-3">
                  <div
                    ref={signContainerRef}
                    className="relative w-full h-[175px] sm:h-[220px] rounded-[3px] border border-gray-300 bg-white overflow-hidden"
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
                      className="h-8 px-3 text-[12px] font-bold text-[#222222] bg-white hover:bg-[#ECEFEE] disabled:opacity-40 rounded-[3px] border border-[#8B9793] cursor-pointer whitespace-nowrap"
                    >
                      1画戻す
                    </button>
                    <button
                      type="button"
                      disabled={strokes.length === 0}
                      onClick={() => {
                        setStrokes([]);
                        paintSignCanvas([]);
                      }}
                      className="h-8 px-3 text-[12px] font-bold text-[#222222] bg-white hover:bg-[#ECEFEE] disabled:opacity-40 rounded-[3px] border border-[#8B9793] cursor-pointer whitespace-nowrap"
                    >
                      消去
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
                      className="w-full h-11 px-3 rounded-[3px] border border-gray-300 text-base text-black focus:outline-none focus:border-[var(--brand)]"
                    />
                  </div>
                  <div className="grid grid-cols-3 gap-1.5 sm:gap-2">
                    {FONT_STYLE_LABELS.map((f) => (
                      <button
                        key={f.id}
                        type="button"
                        onClick={() => setFontStyle(f.id)}
                        className={`min-h-9 px-1.5 sm:px-2 text-xs font-bold rounded-[3px] border cursor-pointer truncate ${
                          fontStyle === f.id
                            ? 'bg-[var(--brand-tint)] border-[var(--brand)] text-[var(--brand)]'
                            : 'bg-white border-gray-300 text-black hover:bg-[#F5F6F6]'
                        }`}
                      >
                        {f.label}
                      </button>
                    ))}
                  </div>
                  <div className="rounded-[3px] border border-gray-300 bg-[#F5F6F6] p-3 sm:p-4 min-h-[82px] sm:min-h-[90px] flex items-center justify-center">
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
                      className="mt-0.5 w-4 h-4 accent-[var(--brand)] shrink-0"
                    />
                    <span>他の未署名サイン欄にも同じ署名をまとめて適用する</span>
                  </label>
                </div>
              )}
            </div>

            <div className="px-4 py-2.5 pb-safe border-t border-[#BCC6C2] bg-[#F3F5F4] flex flex-wrap items-center justify-end gap-2 shrink-0">
              <button
                type="button"
                onClick={() => setSigningTarget(null)}
                className="h-9 px-3.5 rounded-[3px] border border-[#8B9793] bg-white hover:bg-[#ECEFEE] text-[12px] font-bold text-[#222222] cursor-pointer"
              >
                キャンセル
              </button>
              <button
                type="button"
                disabled={padTab === 'draw' ? strokes.length === 0 : !typedText.trim()}
                onClick={commitTargetSignature}
                className="h-9 px-4 rounded-[3px] bg-[var(--brand)] hover:bg-[var(--brand-dark)] disabled:opacity-45 text-[12px] font-bold text-white cursor-pointer"
              >
                この位置に署名を入れる
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
