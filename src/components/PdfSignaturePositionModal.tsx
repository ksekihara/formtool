import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { PDFDocumentProxy, RenderTask } from 'pdfjs-dist';
import {
  ChevronLeft,
  ChevronRight,
  FileText,
  Loader2,
  MousePointerClick,
  PenTool,
  Plus,
  Stamp,
  Trash2,
  X,
  ZoomIn,
  ZoomOut,
} from 'lucide-react';
import type { PdfSignatureSlot, PdfSignatureSlotKind } from '../types/survey';
import {
  destroyPdfDocument,
  loadPdfDocumentFromBytes,
  renderPdfPageToCanvas,
} from '../lib/pdfCanvasPreview';

interface PdfSignaturePositionModalProps {
  open: boolean;
  fileName: string;
  initialSlots: PdfSignatureSlot[];
  initialAllowRespondentDirectSign: boolean;
  initialAllowRespondentFreeSign: boolean;
  issuerSignatureDataUrl?: string | null;
  issuerSealDataUrl?: string | null;
  fetchPdfBytes: () => Promise<Uint8Array>;
  onClose: () => void;
  onSave: (result: {
    signatureSlots: PdfSignatureSlot[];
    allowRespondentDirectSign: boolean;
    allowRespondentFreeSign: boolean;
  }) => void;
}

const SLOT_META: Record<
  PdfSignatureSlotKind,
  {
    title: string;
    shortTitle: string;
    defaultLabel: string;
    defaultWidth: number;
    defaultHeight: number;
    borderClass: string;
    bgClass: string;
    tagBgClass: string;
  }
> = {
  respondent_signature: {
    title: '回答者サイン欄',
    shortTitle: '回答者サイン',
    defaultLabel: 'ご署名欄',
    defaultWidth: 0.28,
    defaultHeight: 0.085,
    borderClass: 'border-[#005aa0]',
    bgClass: 'bg-[#005aa0]/10',
    tagBgClass: 'bg-[#005aa0] text-white',
  },
  issuer_signature: {
    title: '発行者電子サイン',
    shortTitle: '発行者サイン',
    defaultLabel: '発行者サイン',
    defaultWidth: 0.24,
    defaultHeight: 0.08,
    borderClass: 'border-indigo-700',
    bgClass: 'bg-indigo-600/10',
    tagBgClass: 'bg-indigo-700 text-white',
  },
  issuer_seal: {
    title: '発行者電子印鑑',
    shortTitle: '電子印鑑',
    defaultLabel: '電子印鑑',
    defaultWidth: 0.13,
    defaultHeight: 0.095,
    borderClass: 'border-rose-700',
    bgClass: 'bg-rose-600/10',
    tagBgClass: 'bg-rose-700 text-white',
  },
};

function clamp(v: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, v));
}

export const PdfSignaturePositionModal: React.FC<PdfSignaturePositionModalProps> = ({
  open,
  fileName,
  initialSlots,
  initialAllowRespondentDirectSign,
  initialAllowRespondentFreeSign,
  issuerSignatureDataUrl,
  issuerSealDataUrl,
  fetchPdfBytes,
  onClose,
  onSave,
}) => {
  const [slots, setSlots] = useState<PdfSignatureSlot[]>(initialSlots);
  const [allowDirectSign, setAllowDirectSign] = useState(initialAllowRespondentDirectSign);
  const [allowFreeSign, setAllowFreeSign] = useState(initialAllowRespondentFreeSign);
  const [selectedSlotId, setSelectedSlotId] = useState<string | null>(initialSlots[0]?.id ?? null);
  const [armedKind, setArmedKind] = useState<PdfSignatureSlotKind | null>(null);

  const [loadingPdf, setLoadingPdf] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [numPages, setNumPages] = useState(1);
  const [pageIndex, setPageIndex] = useState(0);
  const [zoom, setZoom] = useState(1);
  const [mobilePane, setMobilePane] = useState<'canvas' | 'inspector'>('canvas');
  const [canvasDims, setCanvasDims] = useState<{ width: number; height: number }>({
    width: 680,
    height: 960,
  });

  const pdfDocRef = useRef<PDFDocumentProxy | null>(null);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const stageWrapperRef = useRef<HTMLDivElement | null>(null);
  const renderTaskRef = useRef<RenderTask | null>(null);

  const dragStateRef = useRef<{
    type: 'move' | 'resize';
    slotId: string;
    startClientX: number;
    startClientY: number;
    origX: number;
    origY: number;
    origW: number;
    origH: number;
    stageW: number;
    stageH: number;
  } | null>(null);

  useEffect(() => {
    if (!open) return;
    setSlots(initialSlots);
    setAllowDirectSign(initialAllowRespondentDirectSign);
    setAllowFreeSign(initialAllowRespondentFreeSign);
    setSelectedSlotId(initialSlots[0]?.id ?? null);
    setArmedKind(null);
    setMobilePane('canvas');
    setPageIndex(initialSlots[0]?.pageIndex ?? 0);
  }, [open, initialSlots, initialAllowRespondentDirectSign, initialAllowRespondentFreeSign]);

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

  const paintPage = useCallback(async () => {
    const doc = pdfDocRef.current;
    const canvas = canvasRef.current;
    const wrapper = stageWrapperRef.current;
    if (!doc || !canvas || !wrapper || wrapper.clientWidth <= 0) return;
    const availW = Math.max(240, Math.min(820, wrapper.clientWidth - 20));
    const targetCssWidth = Math.round(availW * zoom);
    const result = await renderPdfPageToCanvas({
      pdfDoc: doc,
      pageIndex,
      canvas,
      targetCssWidth,
      activeRenderTaskRef: renderTaskRef,
    });
    if (result) {
      setCanvasDims(result);
    }
  }, [pageIndex, zoom]);

  useEffect(() => {
    if (!open || loadingPdf || loadError) return;
    paintPage().catch(() => {});
  }, [open, loadingPdf, loadError, mobilePane, paintPage]);

  useEffect(() => {
    if (!open || loadingPdf || loadError) return;
    const wrapper = stageWrapperRef.current;
    if (!wrapper || typeof ResizeObserver === 'undefined') return;
    let lastW = wrapper.clientWidth;
    const ro = new ResizeObserver(() => {
      const nextW = wrapper.clientWidth;
      if (nextW > 0 && Math.abs(nextW - lastW) > 4) {
        lastW = nextW;
        paintPage().catch(() => {});
      }
    });
    ro.observe(wrapper);
    return () => ro.disconnect();
  }, [open, loadingPdf, loadError, paintPage]);

  useEffect(() => {
    if (!open) return;
    const prevOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    return () => {
      document.body.style.overflow = prevOverflow;
    };
  }, [open]);

  const createSlot = useCallback(
    (kind: PdfSignatureSlotKind, centerXRatio?: number, centerYRatio?: number) => {
      const meta = SLOT_META[kind];
      const w = meta.defaultWidth;
      const h = meta.defaultHeight;
      const defaultPos =
        kind === 'respondent_signature'
          ? { x: 0.62, y: 0.78 }
          : kind === 'issuer_signature'
            ? { x: 0.1, y: 0.78 }
            : { x: 0.78, y: 0.76 };
      const xRatio =
        typeof centerXRatio === 'number'
          ? clamp(centerXRatio - w / 2, 0.01, 0.99 - w)
          : defaultPos.x;
      const yRatio =
        typeof centerYRatio === 'number'
          ? clamp(centerYRatio - h / 2, 0.01, 0.99 - h)
          : defaultPos.y;

      const id = `slot_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`;
      const nextSlot: PdfSignatureSlot = {
        id,
        kind,
        label: meta.defaultLabel,
        pageIndex,
        xRatio: Math.round(xRatio * 10000) / 10000,
        yRatio: Math.round(yRatio * 10000) / 10000,
        widthRatio: w,
        heightRatio: h,
        ...(kind === 'respondent_signature' ? { required: true } : {}),
      };
      setSlots((prev) => [...prev, nextSlot]);
      setSelectedSlotId(id);
      setArmedKind(null);
      setMobilePane('canvas');
      if (kind === 'respondent_signature') {
        setAllowDirectSign(true);
      }
    },
    [pageIndex]
  );

  const handleStageClick = (e: React.MouseEvent<HTMLDivElement>) => {
    if (!armedKind) return;
    const rect = e.currentTarget.getBoundingClientRect();
    const rx = clamp((e.clientX - rect.left) / Math.max(1, rect.width), 0, 1);
    const ry = clamp((e.clientY - rect.top) / Math.max(1, rect.height), 0, 1);
    createSlot(armedKind, rx, ry);
  };

  const handleSlotPointerDown = (
    e: React.PointerEvent<HTMLElement>,
    slot: PdfSignatureSlot,
    type: 'move' | 'resize'
  ) => {
    e.stopPropagation();
    e.preventDefault();
    setSelectedSlotId(slot.id);
    const stageEl = (e.currentTarget as HTMLElement).closest('[data-pdf-stage="true"]');
    const rect = stageEl?.getBoundingClientRect();
    const stageW = Math.max(100, rect?.width ?? canvasDims.width);
    const stageH = Math.max(100, rect?.height ?? canvasDims.height);
    dragStateRef.current = {
      type,
      slotId: slot.id,
      startClientX: e.clientX,
      startClientY: e.clientY,
      origX: slot.xRatio,
      origY: slot.yRatio,
      origW: slot.widthRatio,
      origH: slot.heightRatio,
      stageW,
      stageH,
    };
  };

  useEffect(() => {
    const onPointerMove = (e: PointerEvent) => {
      const drag = dragStateRef.current;
      if (!drag) return;
      const dx = (e.clientX - drag.startClientX) / drag.stageW;
      const dy = (e.clientY - drag.startClientY) / drag.stageH;

      setSlots((prev) =>
        prev.map((s) => {
          if (s.id !== drag.slotId) return s;
          if (drag.type === 'move') {
            const nextX = clamp(drag.origX + dx, 0, Math.max(0, 1 - s.widthRatio));
            const nextY = clamp(drag.origY + dy, 0, Math.max(0, 1 - s.heightRatio));
            return {
              ...s,
              xRatio: Math.round(nextX * 10000) / 10000,
              yRatio: Math.round(nextY * 10000) / 10000,
            };
          } else {
            const nextW = clamp(drag.origW + dx, 0.06, Math.min(0.85, 1 - s.xRatio));
            const nextH = clamp(drag.origH + dy, 0.03, Math.min(0.5, 1 - s.yRatio));
            return {
              ...s,
              widthRatio: Math.round(nextW * 10000) / 10000,
              heightRatio: Math.round(nextH * 10000) / 10000,
            };
          }
        })
      );
    };

    const onPointerUp = () => {
      dragStateRef.current = null;
    };

    window.addEventListener('pointermove', onPointerMove);
    window.addEventListener('pointerup', onPointerUp);
    window.addEventListener('pointercancel', onPointerUp);
    return () => {
      window.removeEventListener('pointermove', onPointerMove);
      window.removeEventListener('pointerup', onPointerUp);
      window.removeEventListener('pointercancel', onPointerUp);
    };
  }, []);

  const currentPageSlots = useMemo(
    () => slots.filter((s) => s.pageIndex === pageIndex),
    [slots, pageIndex]
  );

  const selectedSlot = useMemo(
    () => slots.find((s) => s.id === selectedSlotId) ?? null,
    [slots, selectedSlotId]
  );

  if (!open) return null;

  return (
    <div
      className="fixed inset-0 z-50 bg-slate-900/60 backdrop-blur-[1px] flex flex-col"
      role="dialog"
      aria-modal="true"
      aria-label="PDFサイン・印鑑位置設定"
    >
      <div className="bg-white border-b border-gray-200 px-3 sm:px-6 py-2.5 sm:py-3 flex flex-wrap items-center justify-between gap-2.5 shrink-0">
        <div className="min-w-0 flex-1">
          <div className="flex items-center gap-2">
            <FileText className="w-4 h-4 text-[#005aa0] shrink-0" />
            <h2 className="text-sm sm:text-base font-bold text-black truncate">
              PDFサイン・印鑑位置の直接設定
            </h2>
          </div>
          <p className="text-xs text-slate-600 truncate mt-0.5">{fileName}</p>
        </div>

        <div className="flex items-center justify-end gap-2 w-full sm:w-auto shrink-0">
          <button
            type="button"
            onClick={onClose}
            className="min-h-[40px] px-3.5 rounded-md border border-gray-300 bg-white hover:bg-slate-50 text-xs font-bold text-black whitespace-nowrap cursor-pointer"
          >
            キャンセル
          </button>
          <button
            type="button"
            onClick={() =>
              onSave({
                signatureSlots: slots,
                allowRespondentDirectSign: allowDirectSign,
                allowRespondentFreeSign: allowFreeSign,
              })
            }
            className="min-h-[40px] px-3.5 sm:px-4 rounded-md bg-[#005aa0] hover:bg-[#004a80] text-xs font-bold text-white whitespace-nowrap cursor-pointer"
          >
            この配置で適用 ({slots.length}箇所)
          </button>
        </div>
      </div>

      {/* Toolbar */}
      <div className="bg-slate-50 border-b border-gray-200 px-3 sm:px-6 py-2 flex flex-col lg:flex-row lg:items-center lg:justify-between gap-2 shrink-0">
        <div className="flex items-center gap-1.5 sm:gap-2 overflow-x-auto pb-0.5 sm:pb-0 sm:flex-wrap sm:overflow-visible">
          <button
            type="button"
            onClick={() => createSlot('respondent_signature')}
            className="min-h-[38px] sm:min-h-[40px] inline-flex items-center gap-1.5 px-2.5 sm:px-3 rounded-md bg-[#005aa0] hover:bg-[#004a80] text-xs font-bold text-white whitespace-nowrap shrink-0 cursor-pointer"
          >
            <Plus className="w-3.5 h-3.5" />
            <span>回答者サイン欄を追加</span>
          </button>
          <button
            type="button"
            onClick={() => createSlot('issuer_signature')}
            className="min-h-[38px] sm:min-h-[40px] inline-flex items-center gap-1.5 px-2.5 sm:px-3 rounded-md bg-white hover:bg-indigo-50 border border-indigo-300 text-xs font-bold text-indigo-800 whitespace-nowrap shrink-0 cursor-pointer"
          >
            <PenTool className="w-3.5 h-3.5" />
            <span>発行者サイン位置</span>
          </button>
          <button
            type="button"
            onClick={() => createSlot('issuer_seal')}
            className="min-h-[38px] sm:min-h-[40px] inline-flex items-center gap-1.5 px-2.5 sm:px-3 rounded-md bg-white hover:bg-rose-50 border border-rose-300 text-xs font-bold text-rose-800 whitespace-nowrap shrink-0 cursor-pointer"
          >
            <Stamp className="w-3.5 h-3.5" />
            <span>発行者電子印鑑位置</span>
          </button>

          <button
            type="button"
            onClick={() => {
              setMobilePane('canvas');
              setArmedKind((prev) =>
                prev === 'respondent_signature' ? null : 'respondent_signature'
              );
            }}
            className={`min-h-[38px] sm:min-h-[40px] inline-flex items-center gap-1.5 px-2.5 sm:px-3 rounded-md border text-xs font-bold whitespace-nowrap shrink-0 cursor-pointer ${
              armedKind === 'respondent_signature'
                ? 'bg-amber-50 border-amber-500 text-amber-900'
                : 'bg-white border-gray-300 text-slate-700 hover:bg-slate-100'
            }`}
          >
            <MousePointerClick className="w-3.5 h-3.5" />
            <span>{armedKind ? 'PDF上をクリックして配置中' : 'クリック位置に配置'}</span>
          </button>
        </div>

        {/* Page & Zoom Controls */}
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

      {/* Mobile View Switcher (< lg) */}
      <div className="lg:hidden grid grid-cols-2 border-b border-gray-200 bg-white shrink-0">
        <button
          type="button"
          onClick={() => setMobilePane('canvas')}
          className={`min-h-[42px] px-3 text-xs font-bold border-b-2 transition-colors cursor-pointer ${
            mobilePane === 'canvas'
              ? 'border-[#005aa0] text-[#005aa0] bg-[#f0f7ff]/60'
              : 'border-transparent text-slate-600'
          }`}
        >
          PDF配置プレビュー
        </button>
        <button
          type="button"
          onClick={() => setMobilePane('inspector')}
          className={`min-h-[42px] px-3 text-xs font-bold border-b-2 transition-colors cursor-pointer ${
            mobilePane === 'inspector'
              ? 'border-[#005aa0] text-[#005aa0] bg-[#f0f7ff]/60'
              : 'border-transparent text-slate-600'
          }`}
        >
          設定・配置リスト ({slots.length})
        </button>
      </div>

      {/* Main Content */}
      <div className="flex-1 min-h-0 flex flex-col lg:flex-row bg-slate-200/70">
        {/* PDF Canvas Viewport */}
        <div
          ref={stageWrapperRef}
          className={`${
            mobilePane === 'canvas' ? 'flex' : 'hidden lg:flex'
          } flex-1 min-h-0 overflow-auto p-2.5 pt-6 pb-6 sm:p-6 justify-center items-start`}
        >
          {loadingPdf ? (
            <div className="bg-white rounded-md border border-gray-300 p-8 sm:p-10 flex flex-col items-center gap-3 my-8">
              <Loader2 className="w-7 h-7 text-[#005aa0] animate-spin" />
              <p className="text-sm font-bold text-black">PDFページを読み込んでいます...</p>
            </div>
          ) : loadError ? (
            <div className="bg-white rounded-md border border-rose-300 p-6 sm:p-8 max-w-md my-8 text-center">
              <p className="text-sm font-bold text-rose-700">{loadError}</p>
            </div>
          ) : (
            <div
              data-pdf-stage="true"
              onClick={handleStageClick}
              style={{ width: canvasDims.width, height: canvasDims.height }}
              className={`relative bg-white shadow-md border border-gray-300 select-none shrink-0 ${
                armedKind ? 'cursor-crosshair' : ''
              }`}
            >
              <canvas ref={canvasRef} className="block pointer-events-none" />

              {currentPageSlots.map((slot) => {
                const meta = SLOT_META[slot.kind];
                const isSelected = slot.id === selectedSlotId;
                const placeTagBelow = slot.yRatio < 0.04;
                const previewImg =
                  slot.kind === 'issuer_signature'
                    ? issuerSignatureDataUrl
                    : slot.kind === 'issuer_seal'
                      ? issuerSealDataUrl
                      : null;

                return (
                  <div
                    key={slot.id}
                    onClick={(e) => {
                      e.stopPropagation();
                      setSelectedSlotId(slot.id);
                    }}
                    onPointerDown={(e) => handleSlotPointerDown(e, slot, 'move')}
                    style={{
                      left: `${slot.xRatio * 100}%`,
                      top: `${slot.yRatio * 100}%`,
                      width: `${slot.widthRatio * 100}%`,
                      height: `${slot.heightRatio * 100}%`,
                    }}
                    className={`absolute border-2 ${meta.borderClass} ${meta.bgClass} ${
                      isSelected ? 'ring-2 ring-offset-1 ring-[#005aa0] z-20' : 'z-10'
                    } cursor-move flex items-center justify-center overflow-visible touch-none`}
                  >
                    <div
                      className={`absolute ${
                        placeTagBelow ? '-bottom-5 rounded-b' : '-top-5 rounded-t'
                      } left-0 px-1.5 py-0.5 text-[10px] font-bold whitespace-nowrap ${meta.tagBgClass}`}
                    >
                      {slot.label || meta.shortTitle}
                      {slot.kind === 'respondent_signature' && slot.required !== false ? ' *必須' : ''}
                    </div>

                    {previewImg ? (
                      <img
                        src={previewImg}
                        alt={meta.title}
                        className="w-[88%] h-[88%] object-contain pointer-events-none"
                      />
                    ) : (
                      <span className="text-[11px] font-bold text-slate-800 px-1 text-center pointer-events-none truncate">
                        {slot.kind === 'respondent_signature'
                          ? '回答者サイン位置'
                          : meta.shortTitle}
                      </span>
                    )}

                    {/* Resize Handle */}
                    <button
                      type="button"
                      aria-label="枠のサイズ変更"
                      onPointerDown={(e) => handleSlotPointerDown(e, slot, 'resize')}
                      className="absolute -right-3 -bottom-3 w-6 h-6 sm:-right-2 sm:-bottom-2 sm:w-4 sm:h-4 rounded-sm bg-white border-2 border-[#005aa0] cursor-nwse-resize touch-none shadow-sm"
                    />
                  </div>
                );
              })}
            </div>
          )}
        </div>

        {/* Right Inspector Panel */}
        <aside
          className={`${
            mobilePane === 'inspector' ? 'flex-1 min-h-0' : 'hidden lg:block'
          } w-full lg:flex-none lg:w-80 shrink-0 bg-white border-t lg:border-t-0 lg:border-l border-gray-200 p-4 overflow-y-auto space-y-4`}
        >
          <div className="space-y-2.5 pb-3 border-b border-gray-200">
            <h3 className="text-xs font-bold text-slate-700 uppercase tracking-wider">
              回答者の直接サイン設定
            </h3>
            <label className="flex items-start gap-2.5 cursor-pointer">
              <input
                type="checkbox"
                checked={allowDirectSign}
                onChange={(e) => setAllowDirectSign(e.target.checked)}
                className="mt-0.5 w-4 h-4 accent-[#005aa0]"
              />
              <span className="text-xs text-black leading-relaxed">
                <strong>PDFに直接サインする機能を有効にする</strong>
                <span className="block text-[11px] text-slate-600 mt-0.5">
                  回答画面に「PDFを開いて直接サイン」ボタンを表示します。
                </span>
              </span>
            </label>
            {allowDirectSign && (
              <label className="flex items-start gap-2.5 cursor-pointer pl-1">
                <input
                  type="checkbox"
                  checked={allowFreeSign}
                  onChange={(e) => setAllowFreeSign(e.target.checked)}
                  className="mt-0.5 w-4 h-4 accent-[#005aa0]"
                />
                <span className="text-xs text-black leading-relaxed">
                  指定枠以外の任意の位置にも署名を許可
                </span>
              </label>
            )}
          </div>

          {selectedSlot ? (
            <div className="space-y-3 pb-3 border-b border-gray-200">
              <div className="flex items-center justify-between gap-2">
                <h3 className="text-xs font-bold text-black">
                  選択中の枠：{SLOT_META[selectedSlot.kind].title}
                </h3>
                <button
                  type="button"
                  onClick={() => {
                    setSlots((prev) => prev.filter((s) => s.id !== selectedSlot.id));
                    setSelectedSlotId(null);
                  }}
                  className="inline-flex items-center gap-1 px-2 py-1 text-xs font-bold text-rose-700 hover:bg-rose-50 rounded cursor-pointer"
                >
                  <Trash2 className="w-3.5 h-3.5" />
                  <span>削除</span>
                </button>
              </div>

              <div>
                <label className="block text-xs font-bold text-slate-700 mb-1">表示ラベル</label>
                <input
                  type="text"
                  maxLength={60}
                  value={selectedSlot.label ?? ''}
                  onChange={(e) => {
                    const val = e.target.value;
                    setSlots((prev) =>
                      prev.map((s) => (s.id === selectedSlot.id ? { ...s, label: val } : s))
                    );
                  }}
                  placeholder={SLOT_META[selectedSlot.kind].defaultLabel}
                  className="w-full h-9 px-2.5 rounded-md border border-gray-300 text-xs text-black focus:outline-none focus:border-[#005aa0]"
                />
              </div>

              {selectedSlot.kind === 'respondent_signature' && (
                <label className="flex items-center gap-2 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={selectedSlot.required !== false}
                    onChange={(e) => {
                      const req = e.target.checked;
                      setSlots((prev) =>
                        prev.map((s) => (s.id === selectedSlot.id ? { ...s, required: req } : s))
                      );
                    }}
                    className="w-4 h-4 accent-[#005aa0]"
                  />
                  <span className="text-xs font-bold text-black">回答者に署名を必須にする</span>
                </label>
              )}

              <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] text-slate-600 tabular-nums">
                <span>
                  ページ {selectedSlot.pageIndex + 1} ・ 左上 ({Math.round(selectedSlot.xRatio * 100)}%,{' '}
                  {Math.round(selectedSlot.yRatio * 100)}%) ・ 幅 {Math.round(selectedSlot.widthRatio * 100)}%
                </span>
                <button
                  type="button"
                  onClick={() => {
                    setPageIndex(Math.min(Math.max(0, numPages - 1), selectedSlot.pageIndex));
                    setMobilePane('canvas');
                  }}
                  className="lg:hidden font-bold text-[#005aa0] hover:underline cursor-pointer"
                >
                  PDFで確認
                </button>
              </div>
            </div>
          ) : (
            <div className="rounded-md bg-slate-50 border border-gray-200 p-3 text-xs text-slate-600">
              上部の「追加」ボタンからサイン欄・電子印鑑を配置し、ドラッグで位置と大きさを調整してください。
            </div>
          )}

          <div>
            <h3 className="text-xs font-bold text-slate-700 mb-2">
              配置済みリスト ({slots.length}件)
            </h3>
            {slots.length === 0 ? (
              <p className="text-xs text-slate-500">まだ配置されていません。</p>
            ) : (
              <ul className="space-y-1.5">
                {slots.map((s) => {
                  const meta = SLOT_META[s.kind];
                  const active = s.id === selectedSlotId;
                  return (
                    <li key={s.id}>
                      <button
                        type="button"
                        onClick={() => {
                          setSelectedSlotId(s.id);
                          setPageIndex(Math.min(Math.max(0, numPages - 1), s.pageIndex));
                        }}
                        className={`w-full text-left px-2.5 py-2 rounded-md border text-xs flex items-center justify-between gap-2 cursor-pointer ${
                          active
                            ? 'bg-[#f0f7ff] border-[#005aa0] text-[#005aa0] font-bold'
                            : 'bg-white border-gray-200 text-black hover:bg-slate-50'
                        }`}
                      >
                        <span className="truncate">
                          {s.label || meta.shortTitle}
                          {s.kind === 'respondent_signature' && s.required !== false ? ' (必須)' : ''}
                        </span>
                        <span className="text-[11px] text-slate-500 shrink-0 tabular-nums">
                          P.{s.pageIndex + 1}
                        </span>
                      </button>
                    </li>
                  );
                })}
              </ul>
            )}
          </div>
        </aside>
      </div>
    </div>
  );
};
