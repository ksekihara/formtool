import React, { useCallback, useEffect, useRef, useState } from 'react';
import { Maximize2, PenTool, RotateCcw, Type, Undo2, X } from 'lucide-react';
import type { SignatureAnswerValue, SignatureFontStyle, SignatureMode } from '../types/survey';

interface SignaturePadFieldProps {
  value: SignatureAnswerValue | undefined;
  mode?: SignatureMode;
  disabled?: boolean;
  onChange: (next: SignatureAnswerValue | undefined) => void;
}

export const FONT_STYLE_LABELS: { id: SignatureFontStyle; label: string; cssFont: string }[] = [
  {
    id: 'mincho',
    label: '明朝体',
    cssFont: '"Yu Mincho", "Hiragino Mincho ProN", "Noto Serif JP", serif',
  },
  {
    id: 'gothic',
    label: 'ゴシック体',
    cssFont: '"Meiryo", "メイリオ", "Hiragino Kaku Gothic ProN", "Yu Gothic", sans-serif',
  },
  {
    id: 'script',
    label: '筆記体風',
    cssFont: 'italic "Georgia", "Yu Mincho", "Hiragino Mincho ProN", serif',
  },
];

// Normalized coordinates in [0..1] relative to canvas box so strokes scale cleanly across inline & expanded modal
export interface Point {
  x: number;
  y: number;
}

export type Stroke = Point[];

function cropCanvasTransparentBounds(
  srcCanvas: HTMLCanvasElement,
  padX: number,
  padY: number,
  maxOutW: number,
  maxOutH: number
): string {
  const ctx = srcCanvas.getContext('2d');
  if (!ctx) return '';
  const { width, height } = srcCanvas;
  const imgData = ctx.getImageData(0, 0, width, height);
  const data = imgData.data;

  let minX = width;
  let minY = height;
  let maxX = -1;
  let maxY = -1;

  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      if (data[(y * width + x) * 4 + 3] > 8) {
        if (x < minX) minX = x;
        if (x > maxX) maxX = x;
        if (y < minY) minY = y;
        if (y > maxY) maxY = y;
      }
    }
  }

  if (maxX < minX || maxY < minY) return '';

  const sx = Math.max(0, minX - padX);
  const sy = Math.max(0, minY - padY);
  const sw = Math.min(width - sx, maxX - minX + 1 + padX * 2);
  const sh = Math.min(height - sy, maxY - minY + 1 + padY * 2);

  const outCanvas = document.createElement('canvas');
  const scale = Math.min(maxOutW / Math.max(1, sw), maxOutH / Math.max(1, sh), 1);
  outCanvas.width = Math.max(1, Math.round(sw * scale));
  outCanvas.height = Math.max(1, Math.round(sh * scale));
  const outCtx = outCanvas.getContext('2d');
  if (!outCtx) return '';

  outCtx.clearRect(0, 0, outCanvas.width, outCanvas.height);
  outCtx.drawImage(srcCanvas, sx, sy, sw, sh, 0, 0, outCanvas.width, outCanvas.height);
  return outCanvas.toDataURL('image/png');
}

export function renderStrokesToDataUrl(strokes: Stroke[], width: number, height: number): string {
  const safeW = Math.max(480, Math.round(width));
  const safeH = Math.max(180, Math.round(height));
  const canvas = document.createElement('canvas');
  const dpr = 2;
  canvas.width = safeW * dpr;
  canvas.height = safeH * dpr;
  const ctx = canvas.getContext('2d');
  if (!ctx) return '';

  ctx.scale(dpr, dpr);
  ctx.clearRect(0, 0, safeW, safeH);

  ctx.strokeStyle = '#0f172a';
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';
  const strokeWidth = Math.max(2.6, Math.min(4.2, safeW * 0.0056));
  ctx.lineWidth = strokeWidth;

  for (const stroke of strokes) {
    if (stroke.length === 0) continue;
    ctx.beginPath();
    if (stroke.length === 1) {
      ctx.arc(stroke[0].x * safeW, stroke[0].y * safeH, strokeWidth * 0.55, 0, Math.PI * 2);
      ctx.fillStyle = '#0f172a';
      ctx.fill();
      continue;
    }
    ctx.moveTo(stroke[0].x * safeW, stroke[0].y * safeH);
    for (let i = 1; i < stroke.length - 1; i++) {
      const x1 = stroke[i].x * safeW;
      const y1 = stroke[i].y * safeH;
      const x2 = stroke[i + 1].x * safeW;
      const y2 = stroke[i + 1].y * safeH;
      ctx.quadraticCurveTo(x1, y1, (x1 + x2) / 2, (y1 + y2) / 2);
    }
    const last = stroke[stroke.length - 1];
    ctx.lineTo(last.x * safeW, last.y * safeH);
    ctx.stroke();
  }

  return cropCanvasTransparentBounds(canvas, 28, 22, 760, 280) || canvas.toDataURL('image/png');
}

export function renderTypedTextToDataUrl(text: string, fontStyle: SignatureFontStyle): string {
  const trimmed = text.trim();
  if (!trimmed) return '';
  const width = 760;
  const height = 200;
  const canvas = document.createElement('canvas');
  const dpr = 2;
  canvas.width = width * dpr;
  canvas.height = height * dpr;
  const ctx = canvas.getContext('2d');
  if (!ctx) return '';

  ctx.scale(dpr, dpr);
  ctx.clearRect(0, 0, width, height);

  const fontDef = FONT_STYLE_LABELS.find((f) => f.id === fontStyle) ?? FONT_STYLE_LABELS[0];
  let fontSize = 56;
  while (fontSize > 22) {
    ctx.font = `${fontStyle === 'script' ? 'italic ' : ''}600 ${fontSize}px ${fontDef.cssFont}`;
    if (ctx.measureText(trimmed).width <= width - 56) break;
    fontSize -= 2;
  }

  ctx.fillStyle = '#0f172a';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText(trimmed, width / 2, height / 2);

  return cropCanvasTransparentBounds(canvas, 32, 22, 760, 240) || canvas.toDataURL('image/png');
}

export const SignaturePadField: React.FC<SignaturePadFieldProps> = ({
  value,
  mode = 'both',
  disabled = false,
  onChange,
}) => {
  const initialTab: 'draw' | 'type' =
    mode === 'type' ? 'type' : mode === 'draw' ? 'draw' : value?.mode === 'type' ? 'type' : 'draw';

  const [activeTab, setActiveTab] = useState<'draw' | 'type'>(initialTab);
  const [strokes, setStrokes] = useState<Stroke[]>([]);
  const [typedText, setTypedText] = useState<string>(value?.mode === 'type' ? value.typedText || '' : '');
  const [fontStyle, setFontStyle] = useState<SignatureFontStyle>(value?.fontStyle ?? 'mincho');
  const [expandedOpen, setExpandedOpen] = useState(false);

  const inlineCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const inlineContainerRef = useRef<HTMLDivElement | null>(null);
  const inlineSizeRef = useRef({ width: 560, height: 190 });

  const modalCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const modalContainerRef = useRef<HTMLDivElement | null>(null);
  const modalSizeRef = useRef({ width: 560, height: 320 });

  const activeStrokeRef = useRef<Stroke | null>(null);
  const isDrawingRef = useRef(false);

  useEffect(() => {
    if (mode === 'draw' && activeTab !== 'draw') setActiveTab('draw');
    if (mode === 'type' && activeTab !== 'type') setActiveTab('type');
  }, [mode, activeTab]);

  // Prevent background scroll when full-screen expanded pad is open
  useEffect(() => {
    if (!expandedOpen) return;
    const prevOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    return () => {
      document.body.style.overflow = prevOverflow;
    };
  }, [expandedOpen]);

  const paintTargetCanvas = useCallback(
    (
      canvas: HTMLCanvasElement | null,
      size: { width: number; height: number },
      strokeList: Stroke[]
    ) => {
      if (!canvas) return;
      const { width, height } = size;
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

      // Baseline guide
      ctx.strokeStyle = '#e2e8f0';
      ctx.lineWidth = 1;
      ctx.setLineDash([4, 4]);
      ctx.beginPath();
      ctx.moveTo(20, height - 34);
      ctx.lineTo(width - 20, height - 34);
      ctx.stroke();
      ctx.setLineDash([]);

      // Restored saved image if no local strokes yet
      if (strokeList.length === 0 && value?.mode === 'draw' && value.imageDataUrl) {
        const img = new Image();
        img.onload = () => {
          const c2 = canvas.getContext('2d');
          if (!c2) return;
          c2.save();
          c2.setTransform(dpr, 0, 0, dpr, 0, 0);
          const availW = Math.max(40, width - 36);
          const availH = Math.max(40, height - 48);
          const ratio = Math.min(availW / img.width, availH / img.height);
          const dw = img.width * ratio;
          const dh = img.height * ratio;
          c2.drawImage(img, (width - dw) / 2, (height - 16 - dh) / 2, dw, dh);
          c2.restore();
        };
        img.src = value.imageDataUrl;
      }

      ctx.strokeStyle = '#0f172a';
      ctx.lineCap = 'round';
      ctx.lineJoin = 'round';
      ctx.lineWidth = Math.max(2.4, Math.min(3.8, width * 0.0055));

      const allStrokes = activeStrokeRef.current ? [...strokeList, activeStrokeRef.current] : strokeList;
      for (const stroke of allStrokes) {
        if (stroke.length === 0) continue;
        ctx.beginPath();
        if (stroke.length === 1) {
          ctx.arc(stroke[0].x * width, stroke[0].y * height, 1.5, 0, Math.PI * 2);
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
    },
    [value]
  );

  // Inline desktop canvas sizing
  useEffect(() => {
    if (activeTab !== 'draw') return;
    const container = inlineContainerRef.current;
    if (!container) return;

    const updateSize = () => {
      const w = Math.max(280, Math.floor(container.clientWidth));
      inlineSizeRef.current = { width: w, height: 190 };
      paintTargetCanvas(inlineCanvasRef.current, inlineSizeRef.current, strokes);
    };
    updateSize();

    if (typeof ResizeObserver !== 'undefined') {
      const ro = new ResizeObserver(updateSize);
      ro.observe(container);
      return () => ro.disconnect();
    }
  }, [activeTab, paintTargetCanvas, strokes]);

  // Expanded modal canvas sizing
  useEffect(() => {
    if (!expandedOpen || activeTab !== 'draw') return;
    const container = modalContainerRef.current;
    if (!container) return;

    const updateSize = () => {
      const w = Math.max(280, Math.floor(container.clientWidth));
      const h = Math.max(240, Math.floor(container.clientHeight));
      modalSizeRef.current = { width: w, height: h };
      paintTargetCanvas(modalCanvasRef.current, modalSizeRef.current, strokes);
    };
    updateSize();

    if (typeof ResizeObserver !== 'undefined') {
      const ro = new ResizeObserver(updateSize);
      ro.observe(container);
      return () => ro.disconnect();
    }
  }, [expandedOpen, activeTab, paintTargetCanvas, strokes]);

  const getNormalizedPoint = (e: React.PointerEvent<HTMLCanvasElement>): Point => {
    const rect = e.currentTarget.getBoundingClientRect();
    const w = Math.max(1, rect.width);
    const h = Math.max(1, rect.height);
    return {
      x: Math.max(0, Math.min(1, (e.clientX - rect.left) / w)),
      y: Math.max(0, Math.min(1, (e.clientY - rect.top) / h)),
    };
  };

  const repaintActive = (nextStrokes: Stroke[]) => {
    if (expandedOpen) {
      paintTargetCanvas(modalCanvasRef.current, modalSizeRef.current, nextStrokes);
    }
    paintTargetCanvas(inlineCanvasRef.current, inlineSizeRef.current, nextStrokes);
  };

  const handlePointerDown = (e: React.PointerEvent<HTMLCanvasElement>) => {
    if (disabled) return;
    e.preventDefault();
    e.currentTarget.setPointerCapture(e.pointerId);
    isDrawingRef.current = true;
    activeStrokeRef.current = [getNormalizedPoint(e)];
    repaintActive(strokes);
  };

  const handlePointerMove = (e: React.PointerEvent<HTMLCanvasElement>) => {
    if (!isDrawingRef.current || !activeStrokeRef.current || disabled) return;
    e.preventDefault();
    activeStrokeRef.current.push(getNormalizedPoint(e));
    repaintActive(strokes);
  };

  const commitStrokeEnd = (source: 'inline' | 'modal') => {
    if (!isDrawingRef.current || !activeStrokeRef.current) return;
    isDrawingRef.current = false;
    const finished = activeStrokeRef.current;
    activeStrokeRef.current = null;
    const nextStrokes = [...strokes, finished];
    setStrokes(nextStrokes);
    repaintActive(nextStrokes);
    const size = source === 'modal' ? modalSizeRef.current : inlineSizeRef.current;
    const dataUrl = renderStrokesToDataUrl(nextStrokes, size.width, size.height);
    if (dataUrl) {
      onChange({
        mode: 'draw',
        imageDataUrl: dataUrl,
        signedAt: new Date().toISOString(),
      });
    }
  };

  const handleUndo = (source: 'inline' | 'modal' = 'inline') => {
    if (disabled || strokes.length === 0) return;
    const nextStrokes = strokes.slice(0, -1);
    setStrokes(nextStrokes);
    repaintActive(nextStrokes);
    if (nextStrokes.length === 0) {
      onChange(undefined);
    } else {
      const size = source === 'modal' ? modalSizeRef.current : inlineSizeRef.current;
      const dataUrl = renderStrokesToDataUrl(nextStrokes, size.width, size.height);
      onChange({
        mode: 'draw',
        imageDataUrl: dataUrl,
        signedAt: new Date().toISOString(),
      });
    }
  };

  const handleClearDraw = () => {
    if (disabled) return;
    setStrokes([]);
    activeStrokeRef.current = null;
    onChange(undefined);
    requestAnimationFrame(() => repaintActive([]));
  };

  const handleTypedChange = (nextText: string, nextStyle: SignatureFontStyle) => {
    setTypedText(nextText);
    setFontStyle(nextStyle);
    const trimmed = nextText.trim();
    if (!trimmed) {
      onChange(undefined);
      return;
    }
    const imageDataUrl = renderTypedTextToDataUrl(trimmed, nextStyle);
    onChange({
      mode: 'type',
      imageDataUrl,
      typedText: trimmed,
      fontStyle: nextStyle,
      signedAt: new Date().toISOString(),
    });
  };

  const handleSwitchTab = (tab: 'draw' | 'type') => {
    if (disabled || tab === activeTab) return;
    setActiveTab(tab);
    if (tab === 'type' && typedText.trim()) {
      handleTypedChange(typedText, fontStyle);
    } else if (tab === 'draw' && strokes.length > 0) {
      const size = expandedOpen ? modalSizeRef.current : inlineSizeRef.current;
      onChange({
        mode: 'draw',
        imageDataUrl: renderStrokesToDataUrl(strokes, size.width, size.height),
        signedAt: new Date().toISOString(),
      });
    }
  };

  const selectedFontCss =
    FONT_STYLE_LABELS.find((f) => f.id === fontStyle)?.cssFont ?? FONT_STYLE_LABELS[0].cssFont;

  const hasDrawValue = Boolean(strokes.length > 0 || (value?.mode === 'draw' && value.imageDataUrl));

  return (
    <div className="rounded-md border border-gray-300 bg-white overflow-hidden">
      {mode === 'both' && (
        <div className="flex items-center border-b border-gray-200 bg-slate-50 px-2 pt-2 gap-1.5">
          <button
            type="button"
            disabled={disabled}
            onClick={() => handleSwitchTab('draw')}
            className={`min-h-[40px] inline-flex items-center gap-1.5 px-3 sm:px-3.5 py-2 text-xs font-bold rounded-t border-b-2 transition-colors whitespace-nowrap cursor-pointer ${
              activeTab === 'draw'
                ? 'bg-white border-[#005aa0] text-[#005aa0]'
                : 'border-transparent text-black hover:text-[#005aa0]'
            }`}
          >
            <PenTool className="w-3.5 h-3.5 shrink-0" />
            <span>手書き署名</span>
          </button>
          <button
            type="button"
            disabled={disabled}
            onClick={() => handleSwitchTab('type')}
            className={`min-h-[40px] inline-flex items-center gap-1.5 px-3 sm:px-3.5 py-2 text-xs font-bold rounded-t border-b-2 transition-colors whitespace-nowrap cursor-pointer ${
              activeTab === 'type'
                ? 'bg-white border-[#005aa0] text-[#005aa0]'
                : 'border-transparent text-black hover:text-[#005aa0]'
            }`}
          >
            <Type className="w-3.5 h-3.5 shrink-0" />
            <span>文字入力署名</span>
          </button>
        </div>
      )}

      {activeTab === 'draw' ? (
        <div className="p-3 sm:p-4 space-y-2.5">
          {/* Mobile: Tap-to-Expand Signature Preview Box */}
          <div className="sm:hidden">
            <button
              type="button"
              disabled={disabled}
              onClick={() => setExpandedOpen(true)}
              className="w-full min-h-[124px] rounded-md border-2 border-dashed border-gray-300 hover:border-[#005aa0] bg-white p-3 flex flex-col items-center justify-center gap-2 transition-colors cursor-pointer disabled:opacity-60"
            >
              {value?.mode === 'draw' && value.imageDataUrl ? (
                <>
                  <img
                    src={value.imageDataUrl}
                    alt="手書き署名プレビュー"
                    className="max-h-[96px] w-auto max-w-full object-contain pointer-events-none"
                  />
                  <span className="inline-flex items-center gap-1 text-xs font-bold text-[#005aa0]">
                    <Maximize2 className="w-3.5 h-3.5" aria-hidden="true" />
                    <span>タップして大きく書き直す</span>
                  </span>
                </>
              ) : (
                <>
                  <span className="w-10 h-10 rounded-md bg-[#f0f7ff] border border-[#cce3f8] flex items-center justify-center text-[#005aa0]">
                    <Maximize2 className="w-5 h-5" aria-hidden="true" />
                  </span>
                  <span className="text-sm font-bold text-[#005aa0]">
                    タップして大きく署名する
                  </span>
                </>
              )}
            </button>
          </div>

          {/* Desktop / Tablet inline canvas */}
          <div
            ref={inlineContainerRef}
            className="hidden sm:block relative w-full rounded-md border border-gray-300 bg-white overflow-hidden"
          >
            <canvas
              ref={inlineCanvasRef}
              onPointerDown={handlePointerDown}
              onPointerMove={handlePointerMove}
              onPointerUp={() => commitStrokeEnd('inline')}
              onPointerCancel={() => commitStrokeEnd('inline')}
              className="block w-full h-[190px] touch-none cursor-crosshair"
            />
            {!hasDrawValue && (
              <div className="pointer-events-none absolute inset-0 flex items-center justify-center">
                <span className="text-xs font-medium text-gray-500">
                  枠内にサインをご記入ください
                </span>
              </div>
            )}
          </div>

          <div className="flex flex-wrap items-center justify-between gap-2">
            <span className="text-xs font-medium text-black">
              {value?.mode === 'draw' && value.imageDataUrl ? '手書き署名が記録されています' : '未署名'}
            </span>
            <div className="flex items-center gap-2">
              <button
                type="button"
                disabled={disabled}
                onClick={() => setExpandedOpen(true)}
                className="hidden sm:inline-flex items-center gap-1 min-h-[36px] px-2.5 py-1.5 text-xs font-bold text-[#005aa0] bg-[#f0f7ff] hover:bg-[#dfeafa] rounded-md border border-[#cce3f8] transition-colors whitespace-nowrap cursor-pointer"
              >
                <Maximize2 className="w-3.5 h-3.5" />
                <span>拡大</span>
              </button>
              <button
                type="button"
                disabled={disabled || strokes.length === 0}
                onClick={() => handleUndo('inline')}
                className="hidden sm:inline-flex items-center gap-1 min-h-[36px] px-2.5 py-1.5 text-xs font-bold text-black bg-slate-100 hover:bg-slate-200 disabled:opacity-40 rounded-md border border-slate-300 transition-colors whitespace-nowrap cursor-pointer"
              >
                <Undo2 className="w-3.5 h-3.5" />
                <span>1画戻す</span>
              </button>
              <button
                type="button"
                disabled={disabled || !hasDrawValue}
                onClick={handleClearDraw}
                className="inline-flex items-center gap-1 min-h-[40px] sm:min-h-[36px] px-3 sm:px-2.5 py-1.5 text-xs font-bold text-black bg-slate-100 hover:bg-slate-200 disabled:opacity-40 rounded-md border border-slate-300 transition-colors whitespace-nowrap cursor-pointer"
              >
                <RotateCcw className="w-3.5 h-3.5" />
                <span>消去</span>
              </button>
            </div>
          </div>
        </div>
      ) : (
        <div className="p-3 sm:p-4 space-y-3">
          <div>
            <label className="block text-xs font-bold text-black mb-1.5">
              署名氏名（文字入力）
            </label>
            <input
              type="text"
              disabled={disabled}
              value={typedText}
              onChange={(e) => handleTypedChange(e.target.value, fontStyle)}
              placeholder="例: 山田 太郎"
              maxLength={80}
              className="w-full h-11 px-3.5 rounded-md border border-gray-300 bg-white text-black placeholder:text-gray-500 text-base focus:outline-none focus:ring-2 focus:ring-[#005aa0]/20 focus:border-[#005aa0]"
            />
          </div>
          <div>
            <span className="block text-xs font-bold text-black mb-1.5">書体スタイル</span>
            <div className="grid grid-cols-3 gap-1.5 sm:gap-2">
              {FONT_STYLE_LABELS.map((f) => (
                <button
                  key={f.id}
                  type="button"
                  disabled={disabled}
                  onClick={() => handleTypedChange(typedText, f.id)}
                  className={`min-h-[44px] sm:min-h-[38px] px-1.5 sm:px-2.5 py-2 text-xs font-bold rounded-md border transition-colors whitespace-nowrap cursor-pointer ${
                    fontStyle === f.id
                      ? 'bg-[#f0f7ff] border-[#005aa0] text-[#005aa0]'
                      : 'bg-white border-gray-300 text-black hover:bg-slate-50'
                  }`}
                >
                  {f.label}
                </button>
              ))}
            </div>
          </div>
          <div className="rounded-md border border-gray-300 bg-slate-50 p-4 min-h-[100px] flex flex-col items-center justify-center">
            {typedText.trim() ? (
              <span
                style={{ fontFamily: selectedFontCss }}
                className="text-2xl sm:text-3xl font-semibold text-black tracking-wide break-all text-center"
              >
                {typedText.trim()}
              </span>
            ) : (
              <span className="text-xs text-gray-500 text-center">
                氏名を入力するとプレビューが表示されます
              </span>
            )}
          </div>
        </div>
      )}

      {/* Full-Screen Expanded Signature Modal (Mobile Tap-to-Expand & Desktop Zoom) */}
      {expandedOpen && (
        <div
          className="fixed inset-0 z-50 bg-white flex flex-col"
          role="dialog"
          aria-modal="true"
          aria-label="電子署名入力"
        >
          <div className="h-1 bg-gradient-to-r from-[#005aa0] to-[#00a0e9] shrink-0" aria-hidden="true" />
          <div className="px-4 py-3 border-b border-gray-200 flex items-center justify-between gap-3 shrink-0 bg-white">
            <div className="text-base font-bold text-black">電子署名のご入力</div>
            <button
              type="button"
              onClick={() => setExpandedOpen(false)}
              aria-label="署名画面を閉じる"
              className="min-w-[44px] min-h-[44px] inline-flex items-center justify-center rounded-md border border-gray-300 text-black hover:bg-slate-100 cursor-pointer shrink-0"
            >
              <X className="w-5 h-5" />
            </button>
          </div>

          {mode === 'both' && (
            <div className="flex items-center border-b border-gray-200 bg-slate-50 px-4 pt-2 gap-2 shrink-0">
              <button
                type="button"
                disabled={disabled}
                onClick={() => handleSwitchTab('draw')}
                className={`min-h-[42px] inline-flex items-center gap-1.5 px-4 py-2 text-xs font-bold rounded-t border-b-2 transition-colors whitespace-nowrap cursor-pointer ${
                  activeTab === 'draw'
                    ? 'bg-white border-[#005aa0] text-[#005aa0]'
                    : 'border-transparent text-black hover:text-[#005aa0]'
                }`}
              >
                <PenTool className="w-3.5 h-3.5" />
                <span>手書き署名</span>
              </button>
              <button
                type="button"
                disabled={disabled}
                onClick={() => handleSwitchTab('type')}
                className={`min-h-[42px] inline-flex items-center gap-1.5 px-4 py-2 text-xs font-bold rounded-t border-b-2 transition-colors whitespace-nowrap cursor-pointer ${
                  activeTab === 'type'
                    ? 'bg-white border-[#005aa0] text-[#005aa0]'
                    : 'border-transparent text-black hover:text-[#005aa0]'
                }`}
              >
                <Type className="w-3.5 h-3.5" />
                <span>文字入力署名</span>
              </button>
            </div>
          )}

          {activeTab === 'draw' ? (
            <>
              <div className="flex-1 min-h-0 p-3 sm:p-6 bg-[#f7f9fa] flex flex-col">
                <div
                  ref={modalContainerRef}
                  className="relative flex-1 min-h-[260px] w-full rounded-md border-2 border-gray-300 bg-white overflow-hidden shadow-xs"
                >
                  <canvas
                    ref={modalCanvasRef}
                    onPointerDown={handlePointerDown}
                    onPointerMove={handlePointerMove}
                    onPointerUp={() => commitStrokeEnd('modal')}
                    onPointerCancel={() => commitStrokeEnd('modal')}
                    className="block w-full h-full touch-none cursor-crosshair"
                  />
                  {!hasDrawValue && (
                    <div className="pointer-events-none absolute inset-0 flex items-center justify-center px-6 text-center">
                      <span className="text-sm font-medium text-gray-500">
                        この枠内にサインをご記入ください
                      </span>
                    </div>
                  )}
                </div>
              </div>

              <div className="px-4 py-3 pb-safe border-t border-gray-200 bg-white flex flex-wrap items-center justify-between gap-2 shrink-0">
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    disabled={disabled || strokes.length === 0}
                    onClick={() => handleUndo('modal')}
                    className="min-h-[44px] inline-flex items-center gap-1.5 px-3 text-xs font-bold text-black bg-slate-100 hover:bg-slate-200 disabled:opacity-40 rounded-md border border-gray-300 cursor-pointer whitespace-nowrap"
                  >
                    <Undo2 className="w-4 h-4" />
                    <span>1画戻す</span>
                  </button>
                  <button
                    type="button"
                    disabled={disabled || !hasDrawValue}
                    onClick={handleClearDraw}
                    className="min-h-[44px] inline-flex items-center gap-1.5 px-3 text-xs font-bold text-black bg-slate-100 hover:bg-slate-200 disabled:opacity-40 rounded-md border border-gray-300 cursor-pointer whitespace-nowrap"
                  >
                    <RotateCcw className="w-4 h-4" />
                    <span>消去</span>
                  </button>
                </div>

                <button
                  type="button"
                  onClick={() => setExpandedOpen(false)}
                  className="min-h-[44px] flex-1 sm:flex-none px-5 text-sm font-bold text-white bg-[#005aa0] hover:bg-[#004a80] rounded-md cursor-pointer whitespace-nowrap"
                >
                  この署名で確定する
                </button>
              </div>
            </>
          ) : (
            <div className="flex-1 overflow-y-auto p-4 sm:p-6 space-y-4 bg-white">
              <div>
                <label className="block text-sm font-bold text-black mb-1.5">
                  署名氏名（文字入力）
                </label>
                <input
                  type="text"
                  disabled={disabled}
                  value={typedText}
                  onChange={(e) => handleTypedChange(e.target.value, fontStyle)}
                  placeholder="例: 山田 太郎"
                  maxLength={80}
                  className="w-full h-12 px-4 rounded-md border border-gray-300 bg-white text-black placeholder:text-gray-500 text-base focus:outline-none focus:ring-2 focus:ring-[#005aa0]/20 focus:border-[#005aa0]"
                />
              </div>
              <div>
                <span className="block text-sm font-bold text-black mb-1.5">書体スタイル</span>
                <div className="grid grid-cols-3 gap-2">
                  {FONT_STYLE_LABELS.map((f) => (
                    <button
                      key={f.id}
                      type="button"
                      disabled={disabled}
                      onClick={() => handleTypedChange(typedText, f.id)}
                      className={`min-h-[44px] px-2 py-2 text-xs font-bold rounded-md border transition-colors whitespace-nowrap cursor-pointer ${
                        fontStyle === f.id
                          ? 'bg-[#f0f7ff] border-[#005aa0] text-[#005aa0]'
                          : 'bg-white border-gray-300 text-black hover:bg-slate-50'
                      }`}
                    >
                      {f.label}
                    </button>
                  ))}
                </div>
              </div>
              <div className="rounded-md border border-gray-300 bg-slate-50 p-6 min-h-[140px] flex flex-col items-center justify-center">
                {typedText.trim() ? (
                  <span
                    style={{ fontFamily: selectedFontCss }}
                    className="text-3xl font-semibold text-black tracking-wide break-all text-center"
                  >
                    {typedText.trim()}
                  </span>
                ) : (
                  <span className="text-sm text-gray-500">氏名を入力するとプレビューが表示されます</span>
                )}
              </div>
              <button
                type="button"
                onClick={() => setExpandedOpen(false)}
                className="w-full min-h-[48px] text-sm font-bold text-white bg-[#005aa0] hover:bg-[#004a80] rounded-md cursor-pointer"
              >
                この署名で確定する
              </button>
            </div>
          )}
        </div>
      )}
    </div>
  );
};
