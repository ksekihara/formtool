import React, { useCallback, useEffect, useRef, useState } from 'react';
import { PenTool, RotateCcw, Type, Undo2 } from 'lucide-react';
import type { SignatureAnswerValue, SignatureFontStyle, SignatureMode } from '../types/survey';

interface SignaturePadFieldProps {
  value: SignatureAnswerValue | undefined;
  mode?: SignatureMode;
  disabled?: boolean;
  onChange: (next: SignatureAnswerValue | undefined) => void;
}

const FONT_STYLE_LABELS: { id: SignatureFontStyle; label: string; cssFont: string }[] = [
  {
    id: 'mincho',
    label: '明朝体（標準）',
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

interface Point {
  x: number;
  y: number;
}

type Stroke = Point[];

function renderStrokesToDataUrl(strokes: Stroke[], width: number, height: number): string {
  const canvas = document.createElement('canvas');
  const dpr = 2;
  canvas.width = Math.max(320, Math.round(width)) * dpr;
  canvas.height = Math.max(150, Math.round(height)) * dpr;
  const ctx = canvas.getContext('2d');
  if (!ctx) return '';

  ctx.scale(dpr, dpr);
  ctx.fillStyle = '#ffffff';
  ctx.fillRect(0, 0, width, height);

  ctx.strokeStyle = '#0f172a';
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';
  ctx.lineWidth = 2.4;

  for (const stroke of strokes) {
    if (stroke.length === 0) continue;
    ctx.beginPath();
    if (stroke.length === 1) {
      ctx.arc(stroke[0].x, stroke[0].y, 1.3, 0, Math.PI * 2);
      ctx.fillStyle = '#0f172a';
      ctx.fill();
      continue;
    }
    ctx.moveTo(stroke[0].x, stroke[0].y);
    for (let i = 1; i < stroke.length - 1; i++) {
      const midX = (stroke[i].x + stroke[i + 1].x) / 2;
      const midY = (stroke[i].y + stroke[i + 1].y) / 2;
      ctx.quadraticCurveTo(stroke[i].x, stroke[i].y, midX, midY);
    }
    const last = stroke[stroke.length - 1];
    ctx.lineTo(last.x, last.y);
    ctx.stroke();
  }

  return canvas.toDataURL('image/png');
}

function renderTypedTextToDataUrl(text: string, fontStyle: SignatureFontStyle): string {
  const trimmed = text.trim();
  if (!trimmed) return '';
  const width = 560;
  const height = 160;
  const canvas = document.createElement('canvas');
  const dpr = 2;
  canvas.width = width * dpr;
  canvas.height = height * dpr;
  const ctx = canvas.getContext('2d');
  if (!ctx) return '';

  ctx.scale(dpr, dpr);
  ctx.fillStyle = '#ffffff';
  ctx.fillRect(0, 0, width, height);

  // Subtle baseline rule
  ctx.strokeStyle = '#cbd5e1';
  ctx.lineWidth = 1;
  ctx.beginPath();
  ctx.moveTo(32, height - 34);
  ctx.lineTo(width - 32, height - 34);
  ctx.stroke();

  const fontDef = FONT_STYLE_LABELS.find((f) => f.id === fontStyle) ?? FONT_STYLE_LABELS[0];
  let fontSize = 42;
  while (fontSize > 18) {
    ctx.font = `${fontStyle === 'script' ? 'italic ' : ''}600 ${fontSize}px ${fontDef.cssFont}`;
    if (ctx.measureText(trimmed).width <= width - 64) break;
    fontSize -= 2;
  }

  ctx.fillStyle = '#0f172a';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText(trimmed, width / 2, height / 2 - 4);

  return canvas.toDataURL('image/png');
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

  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const containerRef = useRef<HTMLDivElement | null>(null);
  const activeStrokeRef = useRef<Stroke | null>(null);
  const isDrawingRef = useRef(false);
  const canvasSizeRef = useRef({ width: 560, height: 180 });

  useEffect(() => {
    if (mode === 'draw' && activeTab !== 'draw') setActiveTab('draw');
    if (mode === 'type' && activeTab !== 'type') setActiveTab('type');
  }, [mode, activeTab]);

  const paintCanvas = useCallback(
    (strokeList: Stroke[]) => {
      const canvas = canvasRef.current;
      if (!canvas) return;
      const { width, height } = canvasSizeRef.current;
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
      ctx.moveTo(24, height - 34);
      ctx.lineTo(width - 24, height - 34);
      ctx.stroke();
      ctx.setLineDash([]);

      // Draw restored saved image if no local strokes yet and value is drawn
      if (strokeList.length === 0 && value?.mode === 'draw' && value.imageDataUrl) {
        const img = new Image();
        img.onload = () => {
          const c2 = canvasRef.current?.getContext('2d');
          if (!c2) return;
          c2.save();
          c2.setTransform(dpr, 0, 0, dpr, 0, 0);
          c2.drawImage(img, 0, 0, width, height);
          c2.restore();
        };
        img.src = value.imageDataUrl;
      }

      ctx.strokeStyle = '#0f172a';
      ctx.lineCap = 'round';
      ctx.lineJoin = 'round';
      ctx.lineWidth = 2.4;

      const allStrokes = activeStrokeRef.current ? [...strokeList, activeStrokeRef.current] : strokeList;
      for (const stroke of allStrokes) {
        if (stroke.length === 0) continue;
        ctx.beginPath();
        if (stroke.length === 1) {
          ctx.arc(stroke[0].x, stroke[0].y, 1.3, 0, Math.PI * 2);
          ctx.fillStyle = '#0f172a';
          ctx.fill();
          continue;
        }
        ctx.moveTo(stroke[0].x, stroke[0].y);
        for (let i = 1; i < stroke.length - 1; i++) {
          const midX = (stroke[i].x + stroke[i + 1].x) / 2;
          const midY = (stroke[i].y + stroke[i + 1].y) / 2;
          ctx.quadraticCurveTo(stroke[i].x, stroke[i].y, midX, midY);
        }
        const last = stroke[stroke.length - 1];
        ctx.lineTo(last.x, last.y);
        ctx.stroke();
      }
      ctx.restore();
    },
    [value]
  );

  useEffect(() => {
    if (activeTab !== 'draw') return;
    const container = containerRef.current;
    if (!container) return;

    const updateSize = () => {
      const w = Math.max(280, Math.floor(container.clientWidth));
      canvasSizeRef.current = { width: w, height: 180 };
      paintCanvas(strokes);
    };
    updateSize();

    if (typeof ResizeObserver !== 'undefined') {
      const ro = new ResizeObserver(updateSize);
      ro.observe(container);
      return () => ro.disconnect();
    }
  }, [activeTab, paintCanvas, strokes]);

  const getRelativePoint = (e: React.PointerEvent<HTMLCanvasElement>): Point => {
    const rect = e.currentTarget.getBoundingClientRect();
    return {
      x: Math.max(0, Math.min(rect.width, e.clientX - rect.left)),
      y: Math.max(0, Math.min(rect.height, e.clientY - rect.top)),
    };
  };

  const handlePointerDown = (e: React.PointerEvent<HTMLCanvasElement>) => {
    if (disabled) return;
    e.preventDefault();
    e.currentTarget.setPointerCapture(e.pointerId);
    isDrawingRef.current = true;
    activeStrokeRef.current = [getRelativePoint(e)];
    paintCanvas(strokes);
  };

  const handlePointerMove = (e: React.PointerEvent<HTMLCanvasElement>) => {
    if (!isDrawingRef.current || !activeStrokeRef.current || disabled) return;
    e.preventDefault();
    activeStrokeRef.current.push(getRelativePoint(e));
    paintCanvas(strokes);
  };

  const commitStrokeEnd = () => {
    if (!isDrawingRef.current || !activeStrokeRef.current) return;
    isDrawingRef.current = false;
    const finished = activeStrokeRef.current;
    activeStrokeRef.current = null;
    const nextStrokes = [...strokes, finished];
    setStrokes(nextStrokes);
    paintCanvas(nextStrokes);
    const { width, height } = canvasSizeRef.current;
    const dataUrl = renderStrokesToDataUrl(nextStrokes, width, height);
    if (dataUrl) {
      onChange({
        mode: 'draw',
        imageDataUrl: dataUrl,
        signedAt: new Date().toISOString(),
      });
    }
  };

  const handleUndo = () => {
    if (disabled || strokes.length === 0) return;
    const nextStrokes = strokes.slice(0, -1);
    setStrokes(nextStrokes);
    paintCanvas(nextStrokes);
    if (nextStrokes.length === 0) {
      onChange(undefined);
    } else {
      const { width, height } = canvasSizeRef.current;
      const dataUrl = renderStrokesToDataUrl(nextStrokes, width, height);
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
    requestAnimationFrame(() => paintCanvas([]));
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
      const { width, height } = canvasSizeRef.current;
      onChange({
        mode: 'draw',
        imageDataUrl: renderStrokesToDataUrl(strokes, width, height),
        signedAt: new Date().toISOString(),
      });
    }
  };

  const selectedFontCss =
    FONT_STYLE_LABELS.find((f) => f.id === fontStyle)?.cssFont ?? FONT_STYLE_LABELS[0].cssFont;

  return (
    <div className="rounded-lg border border-slate-300 bg-white overflow-hidden">
      {mode === 'both' && (
        <div className="flex items-center border-b border-slate-200 bg-slate-50 px-2 pt-2 gap-1.5">
          <button
            type="button"
            disabled={disabled}
            onClick={() => handleSwitchTab('draw')}
            className={`inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-bold rounded-t-md border-b-2 transition-colors whitespace-nowrap ${
              activeTab === 'draw'
                ? 'bg-white border-[#0b4a8b] text-[#0b4a8b]'
                : 'border-transparent text-slate-600 hover:text-slate-900'
            }`}
          >
            <PenTool className="w-3.5 h-3.5" />
            手書き署名
          </button>
          <button
            type="button"
            disabled={disabled}
            onClick={() => handleSwitchTab('type')}
            className={`inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-bold rounded-t-md border-b-2 transition-colors whitespace-nowrap ${
              activeTab === 'type'
                ? 'bg-white border-[#0b4a8b] text-[#0b4a8b]'
                : 'border-transparent text-slate-600 hover:text-slate-900'
            }`}
          >
            <Type className="w-3.5 h-3.5" />
            文字入力署名
          </button>
        </div>
      )}

      {activeTab === 'draw' ? (
        <div className="p-3 sm:p-4 space-y-2.5">
          <div
            ref={containerRef}
            className="relative w-full rounded-md border border-slate-300 bg-white overflow-hidden"
          >
            <canvas
              ref={canvasRef}
              onPointerDown={handlePointerDown}
              onPointerMove={handlePointerMove}
              onPointerUp={commitStrokeEnd}
              onPointerCancel={commitStrokeEnd}
              className="block w-full h-[180px] touch-none cursor-crosshair"
            />
            {strokes.length === 0 && !(value?.mode === 'draw' && value.imageDataUrl) && (
              <div className="pointer-events-none absolute inset-0 flex items-center justify-center">
                <span className="text-xs font-medium text-slate-400">
                  枠内にマウスまたは指でサインをご記入ください
                </span>
              </div>
            )}
          </div>
          <div className="flex flex-wrap items-center justify-between gap-2">
            <span className="text-[11px] text-slate-500">
              {value?.mode === 'draw' && value.imageDataUrl ? '手書き署名が記録されています' : '未署名'}
            </span>
            <div className="flex items-center gap-2">
              <button
                type="button"
                disabled={disabled || strokes.length === 0}
                onClick={handleUndo}
                className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-bold text-slate-700 bg-slate-100 hover:bg-slate-200 disabled:opacity-40 rounded-md border border-slate-300 transition-colors whitespace-nowrap"
              >
                <Undo2 className="w-3.5 h-3.5" />
                1画戻す
              </button>
              <button
                type="button"
                disabled={disabled || (strokes.length === 0 && !(value?.mode === 'draw' && value.imageDataUrl))}
                onClick={handleClearDraw}
                className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-bold text-slate-700 bg-slate-100 hover:bg-slate-200 disabled:opacity-40 rounded-md border border-slate-300 transition-colors whitespace-nowrap"
              >
                <RotateCcw className="w-3.5 h-3.5" />
                消去
              </button>
            </div>
          </div>
        </div>
      ) : (
        <div className="p-3 sm:p-4 space-y-3">
          <div>
            <label className="block text-xs font-bold text-slate-700 mb-1.5">署名氏名（文字入力）</label>
            <input
              type="text"
              disabled={disabled}
              value={typedText}
              onChange={(e) => handleTypedChange(e.target.value, fontStyle)}
              placeholder="例: 山田 太郎"
              maxLength={80}
              className="w-full px-3.5 py-2.5 rounded-md border border-slate-300 bg-white text-slate-900 text-base focus:outline-none focus:ring-2 focus:ring-[#0b4a8b]/20 focus:border-[#0b4a8b]"
            />
          </div>
          <div>
            <span className="block text-xs font-bold text-slate-700 mb-1.5">書体スタイル</span>
            <div className="grid grid-cols-3 gap-2">
              {FONT_STYLE_LABELS.map((f) => (
                <button
                  key={f.id}
                  type="button"
                  disabled={disabled}
                  onClick={() => handleTypedChange(typedText, f.id)}
                  className={`px-2.5 py-2 text-xs font-bold rounded-md border transition-colors whitespace-nowrap ${
                    fontStyle === f.id
                      ? 'bg-[#eef4fb] border-[#0b4a8b] text-[#0b4a8b]'
                      : 'bg-white border-slate-300 text-slate-700 hover:bg-slate-50'
                  }`}
                >
                  {f.label}
                </button>
              ))}
            </div>
          </div>
          <div className="rounded-md border border-slate-300 bg-slate-50 p-4 min-h-[104px] flex flex-col items-center justify-center">
            {typedText.trim() ? (
              <>
                <span
                  style={{ fontFamily: selectedFontCss }}
                  className="text-2xl sm:text-3xl font-semibold text-slate-900 tracking-wide break-all text-center"
                >
                  {typedText.trim()}
                </span>
                <span className="mt-2 text-[11px] text-slate-500">署名プレビュー（PNG画像として保存されます）</span>
              </>
            ) : (
              <span className="text-xs text-slate-400">氏名を入力すると署名プレビューが表示されます</span>
            )}
          </div>
        </div>
      )}
    </div>
  );
};
