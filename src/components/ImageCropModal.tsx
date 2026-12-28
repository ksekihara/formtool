import { useCallback, useEffect, useRef, useState } from 'react';
import {
  RotateCcw,
  RotateCw,
  X,
  ZoomIn,
  ZoomOut,
} from 'lucide-react';

interface ImageCropModalProps {
  imageSrc: string;
  title?: string;
  outputSize?: number;
  aspectRatio?: number; // width / height, e.g. 0.75 for 3:4 vertical portrait
  shape?: 'square' | 'circle';
  onCancel: () => void;
  onApply: (croppedDataUrl: string) => void;
}

const MAX_VIEWPORT_DIM = 340;
const MIN_ZOOM = 1;
const MAX_ZOOM = 4;

export function ImageCropModal({
  imageSrc,
  title = '画像のトリミング',
  outputSize = 720,
  aspectRatio = 1,
  shape = 'square',
  onCancel,
  onApply,
}: ImageCropModalProps) {
  const safeAspect = Number.isFinite(aspectRatio) && aspectRatio > 0 ? aspectRatio : 1;
  const viewportW = safeAspect >= 1 ? MAX_VIEWPORT_DIM : Math.round(MAX_VIEWPORT_DIM * safeAspect);
  const viewportH = safeAspect >= 1 ? Math.round(MAX_VIEWPORT_DIM / safeAspect) : MAX_VIEWPORT_DIM;
  const outputW = safeAspect >= 1 ? outputSize : Math.round(outputSize * safeAspect);
  const outputH = safeAspect >= 1 ? Math.round(outputSize / safeAspect) : outputSize;
  const [naturalSize, setNaturalSize] = useState<{ w: number; h: number } | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [zoom, setZoom] = useState(1);
  const [rotation, setRotation] = useState(0); // multiples of 90
  const [offset, setOffset] = useState<{ x: number; y: number }>({ x: 0, y: 0 });
  const [dragging, setDragging] = useState(false);

  const imgRef = useRef<HTMLImageElement | null>(null);
  const dragStartRef = useRef<{ px: number; py: number; ox: number; oy: number } | null>(null);

  useEffect(() => {
    const img = new Image();
    img.onload = () => {
      imgRef.current = img;
      setNaturalSize({ w: img.naturalWidth || 1, h: img.naturalHeight || 1 });
      setLoadError(null);
      setZoom(1);
      setRotation(0);
      setOffset({ x: 0, y: 0 });
    };
    img.onerror = () => {
      setLoadError('画像を読み込めませんでした。別のファイルをお試しください。');
    };
    img.src = imageSrc;
  }, [imageSrc]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onCancel();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onCancel]);

  const isRotatedOdd = Math.abs(rotation / 90) % 2 === 1;
  const effectiveW = naturalSize ? (isRotatedOdd ? naturalSize.h : naturalSize.w) : 1;
  const effectiveH = naturalSize ? (isRotatedOdd ? naturalSize.w : naturalSize.h) : 1;

  // Base scale so the rotated image fully covers viewportW x viewportH
  const baseScale = Math.max(viewportW / effectiveW, viewportH / effectiveH);
  const displayScale = baseScale * zoom;

  const clampOffset = useCallback(
    (rawX: number, rawY: number, z: number, rot: number) => {
      if (!naturalSize) return { x: 0, y: 0 };
      const odd = Math.abs(rot / 90) % 2 === 1;
      const ew = odd ? naturalSize.h : naturalSize.w;
      const eh = odd ? naturalSize.w : naturalSize.h;
      const scale = Math.max(viewportW / ew, viewportH / eh) * z;
      const maxX = Math.max(0, (ew * scale - viewportW) / 2);
      const maxY = Math.max(0, (eh * scale - viewportH) / 2);
      return {
        x: Math.max(-maxX, Math.min(maxX, rawX)),
        y: Math.max(-maxY, Math.min(maxY, rawY)),
      };
    },
    [naturalSize, viewportW, viewportH]
  );

  const handleZoomChange = (nextZoom: number) => {
    const clampedZ = Math.max(MIN_ZOOM, Math.min(MAX_ZOOM, nextZoom));
    setZoom(clampedZ);
    setOffset((prev) => clampOffset(prev.x, prev.y, clampedZ, rotation));
  };

  const handleRotate = (delta: number) => {
    const nextRot = (rotation + delta + 360) % 360;
    setRotation(nextRot);
    setOffset((prev) => clampOffset(prev.x, prev.y, zoom, nextRot));
  };

  const handleReset = () => {
    setZoom(1);
    setRotation(0);
    setOffset({ x: 0, y: 0 });
  };

  const handlePointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    if (!naturalSize) return;
    e.currentTarget.setPointerCapture(e.pointerId);
    setDragging(true);
    dragStartRef.current = {
      px: e.clientX,
      py: e.clientY,
      ox: offset.x,
      oy: offset.y,
    };
  };

  const handlePointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    if (!dragStartRef.current) return;
    const dx = e.clientX - dragStartRef.current.px;
    const dy = e.clientY - dragStartRef.current.py;
    setOffset(clampOffset(dragStartRef.current.ox + dx, dragStartRef.current.oy + dy, zoom, rotation));
  };

  const handlePointerUp = () => {
    dragStartRef.current = null;
    setDragging(false);
  };

  const handleWheel = (e: React.WheelEvent<HTMLDivElement>) => {
    e.preventDefault();
    const factor = e.deltaY < 0 ? 0.12 : -0.12;
    handleZoomChange(zoom + factor);
  };

  const handleApply = () => {
    const img = imgRef.current;
    if (!img || !naturalSize) return;

    const canvas = document.createElement('canvas');
    canvas.width = outputW;
    canvas.height = outputH;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    ctx.fillStyle = '#FFFFFF';
    ctx.fillRect(0, 0, outputW, outputH);
    ctx.imageSmoothingEnabled = true;
    ctx.imageSmoothingQuality = 'high';

    const ratio = outputW / viewportW;
    ctx.translate(outputW / 2 + offset.x * ratio, outputH / 2 + offset.y * ratio);
    ctx.rotate((rotation * Math.PI) / 180);
    const drawScale = displayScale * ratio;
    ctx.drawImage(
      img,
      (-naturalSize.w * drawScale) / 2,
      (-naturalSize.h * drawScale) / 2,
      naturalSize.w * drawScale,
      naturalSize.h * drawScale
    );

    // Export as JPEG quality 0.92 (crisp portrait well under 1.5MB server cap)
    let dataUrl = canvas.toDataURL('image/jpeg', 0.92);
    if (dataUrl.length > 1_800_000) {
      dataUrl = canvas.toDataURL('image/jpeg', 0.8);
    }
    if (dataUrl.length > 1_800_000) {
      dataUrl = canvas.toDataURL('image/jpeg', 0.65);
    }
    onApply(dataUrl);
  };

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label={title}
      className="fixed inset-0 z-[70] bg-black/60 flex items-center justify-center p-4"
      onClick={onCancel}
    >
      <div
        className="w-full max-w-md bg-white border border-[#9FB0A8] rounded-[4px] shadow-2xl overflow-hidden flex flex-col"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="px-4 py-3 border-b border-[#DCE3DF] flex items-center justify-between gap-2">
          <div className="text-[14px] font-bold text-[#111111]">{title}</div>
          <button
            type="button"
            onClick={onCancel}
            aria-label="閉じる"
            className="w-8 h-8 rounded-full hover:bg-[#EFF4F1] inline-flex items-center justify-center text-[#444444] cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="p-5 flex flex-col items-center gap-4 bg-[#F4F6F5]">
          {loadError ? (
            <div
              className="bg-white border border-[#E5B8B8] rounded-[4px] flex items-center justify-center p-6 text-center text-[13px] text-[#A82020]"
              style={{ width: `${viewportW}px`, height: `${viewportH}px` }}
            >
              {loadError}
            </div>
          ) : (
            <div
              onPointerDown={handlePointerDown}
              onPointerMove={handlePointerMove}
              onPointerUp={handlePointerUp}
              onPointerCancel={handlePointerUp}
              onWheel={handleWheel}
              className={`relative select-none touch-none overflow-hidden bg-[#1A1A1A] border border-[#9FB0A8] ${
                shape === 'circle' ? 'rounded-full' : 'rounded-[4px]'
              } ${dragging ? 'cursor-grabbing' : 'cursor-grab'}`}
              style={{ width: `${viewportW}px`, height: `${viewportH}px` }}
            >
              {naturalSize && (
                <img
                  src={imageSrc}
                  alt="トリミング対象"
                  draggable={false}
                  style={{
                    position: 'absolute',
                    left: '50%',
                    top: '50%',
                    width: `${naturalSize.w}px`,
                    height: `${naturalSize.h}px`,
                    maxWidth: 'none',
                    maxHeight: 'none',
                    transform: `translate(-50%, -50%) translate(${offset.x}px, ${offset.y}px) rotate(${rotation}deg) scale(${displayScale})`,
                    transformOrigin: 'center center',
                  }}
                />
              )}

              {/* Rule-of-thirds overlay while adjusting */}
              <div
                aria-hidden="true"
                className={`pointer-events-none absolute inset-0 transition-opacity duration-150 ${
                  dragging ? 'opacity-70' : 'opacity-25'
                }`}
              >
                <div className="absolute left-1/3 top-0 bottom-0 w-px bg-white/80 shadow-sm" />
                <div className="absolute left-2/3 top-0 bottom-0 w-px bg-white/80 shadow-sm" />
                <div className="absolute top-1/3 left-0 right-0 h-px bg-white/80 shadow-sm" />
                <div className="absolute top-2/3 left-0 right-0 h-px bg-white/80 shadow-sm" />
              </div>

              {/* Inner frame border */}
              <div
                aria-hidden="true"
                className={`pointer-events-none absolute inset-0 ring-2 ring-inset ring-white/80 ${
                  shape === 'circle' ? 'rounded-full' : 'rounded-[4px]'
                }`}
              />
            </div>
          )}

          <p className="text-[11.5px] text-[#555555]">
            ドラッグで位置を調整・スライダーまたはホイールで拡大縮小
          </p>

          {/* Controls */}
          <div className="w-full max-w-[320px] space-y-2.5">
            <div className="flex items-center gap-2.5">
              <button
                type="button"
                onClick={() => handleZoomChange(zoom - 0.2)}
                aria-label="縮小"
                className="w-8 h-8 rounded-[3px] border border-[#C4D0CA] bg-white hover:bg-[#EFF4F1] inline-flex items-center justify-center cursor-pointer"
              >
                <ZoomOut className="w-4 h-4 text-[#333333]" />
              </button>
              <input
                type="range"
                min={MIN_ZOOM}
                max={MAX_ZOOM}
                step={0.01}
                value={zoom}
                onChange={(e) => handleZoomChange(Number(e.target.value))}
                aria-label="拡大率"
                className="flex-1 accent-[var(--brand)] cursor-pointer"
              />
              <button
                type="button"
                onClick={() => handleZoomChange(zoom + 0.2)}
                aria-label="拡大"
                className="w-8 h-8 rounded-[3px] border border-[#C4D0CA] bg-white hover:bg-[#EFF4F1] inline-flex items-center justify-center cursor-pointer"
              >
                <ZoomIn className="w-4 h-4 text-[#333333]" />
              </button>
              <span className="w-11 text-right text-[11.5px] font-mono text-[#444444] tabular-nums">
                {Math.round(zoom * 100)}%
              </span>
            </div>

            <div className="flex items-center justify-center gap-2">
              <button
                type="button"
                onClick={() => handleRotate(-90)}
                className="h-8 px-2.5 rounded-[3px] border border-[#C4D0CA] bg-white hover:bg-[#EFF4F1] text-[11.5px] font-semibold text-[#333333] inline-flex items-center gap-1 cursor-pointer"
              >
                <RotateCcw className="w-3.5 h-3.5" />
                左90°
              </button>
              <button
                type="button"
                onClick={() => handleRotate(90)}
                className="h-8 px-2.5 rounded-[3px] border border-[#C4D0CA] bg-white hover:bg-[#EFF4F1] text-[11.5px] font-semibold text-[#333333] inline-flex items-center gap-1 cursor-pointer"
              >
                <RotateCw className="w-3.5 h-3.5" />
                右90°
              </button>
              <button
                type="button"
                onClick={handleReset}
                className="h-8 px-2.5 rounded-[3px] border border-[#C4D0CA] bg-white hover:bg-[#EFF4F1] text-[11.5px] font-semibold text-[#555555] cursor-pointer"
              >
                リセット
              </button>
            </div>
          </div>
        </div>

        <div className="px-4 py-3 border-t border-[#DCE3DF] bg-white flex items-center justify-end gap-2">
          <button
            type="button"
            onClick={onCancel}
            className="h-9 px-4 rounded-[3px] border border-[#C4D0CA] bg-white hover:bg-[#F2F6F4] text-[12.5px] font-semibold text-[#333333] cursor-pointer"
          >
            キャンセル
          </button>
          <button
            type="button"
            disabled={!naturalSize || Boolean(loadError)}
            onClick={handleApply}
            className="h-9 px-5 rounded-[3px] bg-[var(--brand)] hover:bg-[var(--brand-dark)] text-white text-[12.5px] font-bold cursor-pointer disabled:opacity-50"
          >
            この範囲で適用
          </button>
        </div>
      </div>
    </div>
  );
}
