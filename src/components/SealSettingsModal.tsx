import {
  useEffect,
  useRef,
  useState,
  type ChangeEvent,
  type FormEvent,
  type PointerEvent as ReactPointerEvent,
} from 'react';
import {
  AlertCircle,
  Building2,
  CheckCircle2,
  Eraser,
  ImageUp,
  Loader2,
  PenTool,
  Stamp,
  Trash2,
} from 'lucide-react';
import { motion } from 'motion/react';
import { api } from '../lib/api';
import type {
  DocumentSealSettingsView,
  ReceiptIssuerInfo,
  SealPosition,
} from '../types/survey';

export interface SealSettingsPanelProps {
  active?: boolean;
  token: string | null;
  onStatusUpdated?: (summary?: DocumentSealSettingsView) => void;
}

function cropCanvasToInkBounds(
  canvas: HTMLCanvasElement,
  padX: number,
  padY: number,
  maxOutW: number,
  maxOutH: number
): string | null {
  const ctx = canvas.getContext('2d');
  if (!ctx) return null;
  const { width, height } = canvas;
  const imgData = ctx.getImageData(0, 0, width, height);
  const data = imgData.data;
  let minX = width;
  let minY = height;
  let maxX = -1;
  let maxY = -1;

  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const alpha = data[(y * width + x) * 4 + 3];
      if (alpha > 10) {
        if (x < minX) minX = x;
        if (x > maxX) maxX = x;
        if (y < minY) minY = y;
        if (y > maxY) maxY = y;
      }
    }
  }

  if (maxX < minX || maxY < minY) return null;

  const sx = Math.max(0, minX - padX);
  const sy = Math.max(0, minY - padY);
  const sw = Math.min(width - sx, maxX - minX + 1 + padX * 2);
  const sh = Math.min(height - sy, maxY - minY + 1 + padY * 2);

  const outCanvas = document.createElement('canvas');
  const scale = Math.min(maxOutW / Math.max(1, sw), maxOutH / Math.max(1, sh), 1);
  outCanvas.width = Math.max(1, Math.round(sw * scale));
  outCanvas.height = Math.max(1, Math.round(sh * scale));
  const outCtx = outCanvas.getContext('2d');
  if (!outCtx) return null;
  outCtx.drawImage(canvas, sx, sy, sw, sh, 0, 0, outCanvas.width, outCanvas.height);
  return outCanvas.toDataURL('image/png');
}

function renderImageFileToPngDataUrl(
  file: File,
  maxWidth: number,
  maxHeight: number,
  removeWhiteBackground: boolean,
  autoTrimBounds = false
): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onerror = () => reject(new Error('画像ファイルの読み込みに失敗しました。'));
    reader.onload = () => {
      const img = new Image();
      img.onerror = () => reject(new Error('画像データの解析に失敗しました。PNGまたはJPEG画像をお選びください。'));
      img.onload = () => {
        const ratio = Math.min(maxWidth / Math.max(1, img.width), maxHeight / Math.max(1, img.height), 1);
        const w = Math.max(1, Math.round(img.width * ratio));
        const h = Math.max(1, Math.round(img.height * ratio));
        const canvas = document.createElement('canvas');
        canvas.width = w;
        canvas.height = h;
        const ctx = canvas.getContext('2d');
        if (!ctx) {
          reject(new Error('画像処理コンテキストを取得できませんでした。'));
          return;
        }
        ctx.clearRect(0, 0, w, h);
        ctx.drawImage(img, 0, 0, w, h);

        if (removeWhiteBackground) {
          const imgData = ctx.getImageData(0, 0, w, h);
          const data = imgData.data;
          for (let i = 0; i < data.length; i += 4) {
            const r = data[i];
            const g = data[i + 1];
            const b = data[i + 2];
            const lum = (r + g + b) / 3;
            const maxDiff = Math.max(Math.abs(r - g), Math.abs(g - b), Math.abs(r - b));
            if (lum > 242 && maxDiff < 18) {
              data[i + 3] = 0;
            } else if (lum > 218 && maxDiff < 24) {
              const factor = Math.max(0, Math.min(1, (242 - lum) / 24));
              data[i + 3] = Math.round(data[i + 3] * factor);
            }
          }
          ctx.putImageData(imgData, 0, 0);
        }

        const out = autoTrimBounds
          ? cropCanvasToInkBounds(canvas, 14, 10, maxWidth, maxHeight) || canvas.toDataURL('image/png')
          : canvas.toDataURL('image/png');
        resolve(out);
      };
      img.src = String(reader.result || '');
    };
    reader.readAsDataURL(file);
  });
}

function cropAndExportSignatureCanvas(canvas: HTMLCanvasElement): string | null {
  return cropCanvasToInkBounds(canvas, 16, 12, 720, 260);
}

export function SealSettingsPanel({
  active = true,
  token,
  onStatusUpdated,
}: SealSettingsPanelProps) {
  const [loading, setLoading] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const [sealImageDataUrl, setSealImageDataUrl] = useState<string | null>(null);
  const [clearSealImage, setClearSealImage] = useState(false);
  const [transparentBgForSeal, setTransparentBgForSeal] = useState(true);

  const [signatureImageDataUrl, setSignatureImageDataUrl] = useState<string | null>(null);
  const [clearSignatureImage, setClearSignatureImage] = useState(false);
  const [signatureInputTab, setSignatureInputTab] = useState<'draw' | 'upload'>('draw');
  const [transparentBgForSig, setTransparentBgForSig] = useState(true);

  const [sealPosition, setSealPosition] = useState<SealPosition>('bottom-right');
  const [issuer, setIssuer] = useState<ReceiptIssuerInfo>({
    name: '関原賢樹　集計システム',
    address: '',
    phone: '',
    registrationNumber: '',
  });

  const sealInputRef = useRef<HTMLInputElement | null>(null);
  const sigUploadInputRef = useRef<HTMLInputElement | null>(null);
  const sigCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const isDrawingRef = useRef(false);
  const lastPointRef = useRef<{ x: number; y: number } | null>(null);
  const lastMidRef = useRef<{ x: number; y: number } | null>(null);

  useEffect(() => {
    if (!active) return;
    let mounted = true;
    setLoading(true);
    setError(null);
    setNotice(null);
    setClearSealImage(false);
    setClearSignatureImage(false);

    api
      .getSealSettings(token)
      .then((res) => {
        if (!mounted) return;
        const s = res.settings;
        setSealImageDataUrl(s.sealImageDataUrl ?? null);
        setSignatureImageDataUrl(s.signatureImageDataUrl ?? null);
        setSealPosition(s.sealPosition === 'top-right' ? 'top-right' : 'bottom-right');
        setIssuer({
          name: s.issuer?.name || '関原賢樹　集計システム',
          address: s.issuer?.address || '',
          phone: s.issuer?.phone || '',
          registrationNumber: s.issuer?.registrationNumber || '',
        });
        onStatusUpdated?.(s);
      })
      .catch((err) => {
        if (mounted) {
          setError(err instanceof Error ? err.message : '電子印鑑設定の読み込みに失敗しました。');
        }
      })
      .finally(() => {
        if (mounted) setLoading(false);
      });

    return () => {
      mounted = false;
    };
  }, [active, token]);

  const handleSealFileChange = async (e: ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    setError(null);
    setNotice(null);
    try {
      const dataUrl = await renderImageFileToPngDataUrl(file, 360, 360, transparentBgForSeal);
      setSealImageDataUrl(dataUrl);
      setClearSealImage(false);
    } catch (err) {
      setError(err instanceof Error ? err.message : '印鑑画像の変換に失敗しました。');
    }
  };

  const handleSignatureFileChange = async (e: ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    setError(null);
    setNotice(null);
    try {
      const dataUrl = await renderImageFileToPngDataUrl(file, 720, 260, transparentBgForSig, true);
      setSignatureImageDataUrl(dataUrl);
      setClearSignatureImage(false);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'サイン画像の変換に失敗しました。');
    }
  };

  const getCanvasPoint = (e: ReactPointerEvent<HTMLCanvasElement>) => {
    const canvas = sigCanvasRef.current;
    if (!canvas) return { x: 0, y: 0 };
    const rect = canvas.getBoundingClientRect();
    return {
      x: ((e.clientX - rect.left) / Math.max(1, rect.width)) * canvas.width,
      y: ((e.clientY - rect.top) / Math.max(1, rect.height)) * canvas.height,
    };
  };

  const handleSigPointerDown = (e: ReactPointerEvent<HTMLCanvasElement>) => {
    const canvas = sigCanvasRef.current;
    if (!canvas) return;
    canvas.setPointerCapture(e.pointerId);
    const pt = getCanvasPoint(e);
    isDrawingRef.current = true;
    lastPointRef.current = pt;
    lastMidRef.current = pt;
    const ctx = canvas.getContext('2d');
    if (ctx) {
      ctx.lineCap = 'round';
      ctx.lineJoin = 'round';
      ctx.fillStyle = '#0f172a';
      ctx.beginPath();
      ctx.arc(pt.x, pt.y, 1.9, 0, Math.PI * 2);
      ctx.fill();
    }
  };

  const handleSigPointerMove = (e: ReactPointerEvent<HTMLCanvasElement>) => {
    if (!isDrawingRef.current) return;
    const canvas = sigCanvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    const prev = lastPointRef.current;
    const prevMid = lastMidRef.current;
    const pt = getCanvasPoint(e);
    if (ctx && prev && prevMid) {
      const mid = { x: (prev.x + pt.x) / 2, y: (prev.y + pt.y) / 2 };
      ctx.lineCap = 'round';
      ctx.lineJoin = 'round';
      ctx.strokeStyle = '#0f172a';
      ctx.lineWidth = 3.8;
      ctx.beginPath();
      ctx.moveTo(prevMid.x, prevMid.y);
      ctx.quadraticCurveTo(prev.x, prev.y, mid.x, mid.y);
      ctx.stroke();
      lastMidRef.current = mid;
    }
    lastPointRef.current = pt;
  };

  const handleSigPointerUp = () => {
    if (!isDrawingRef.current) return;
    isDrawingRef.current = false;
    const canvas = sigCanvasRef.current;
    const prev = lastPointRef.current;
    const prevMid = lastMidRef.current;
    if (canvas && prev && prevMid) {
      const ctx = canvas.getContext('2d');
      if (ctx) {
        ctx.lineCap = 'round';
        ctx.lineJoin = 'round';
        ctx.strokeStyle = '#0f172a';
        ctx.lineWidth = 3.8;
        ctx.beginPath();
        ctx.moveTo(prevMid.x, prevMid.y);
        ctx.lineTo(prev.x, prev.y);
        ctx.stroke();
      }
    }
    lastPointRef.current = null;
    lastMidRef.current = null;
    if (canvas) {
      const exported = cropAndExportSignatureCanvas(canvas);
      if (exported) {
        setSignatureImageDataUrl(exported);
        setClearSignatureImage(false);
      }
    }
  };

  const clearSignatureCanvas = () => {
    const canvas = sigCanvasRef.current;
    if (canvas) {
      const ctx = canvas.getContext('2d');
      ctx?.clearRect(0, 0, canvas.width, canvas.height);
    }
  };

  const handleSave = async (e: FormEvent) => {
    e.preventDefault();
    setError(null);
    setNotice(null);
    setSaving(true);
    try {
      const res = await api.saveSealSettings(token, {
        ...(clearSealImage
          ? { clearSealImage: true }
          : sealImageDataUrl
            ? { sealImageDataUrl }
            : {}),
        ...(clearSignatureImage
          ? { clearSignatureImage: true }
          : signatureImageDataUrl
            ? { signatureImageDataUrl }
            : {}),
        sealPosition,
        issuer: {
          name: issuer.name.trim() || '関原賢樹　集計システム',
          address: issuer.address.trim(),
          phone: issuer.phone?.trim() || '',
          registrationNumber: issuer.registrationNumber?.trim().toUpperCase() || '',
        },
      });
      setSealImageDataUrl(res.settings.sealImageDataUrl ?? null);
      setSignatureImageDataUrl(res.settings.signatureImageDataUrl ?? null);
      setSealPosition(res.settings.sealPosition === 'top-right' ? 'top-right' : 'bottom-right');
      setClearSealImage(false);
      setClearSignatureImage(false);
      setNotice('発行元情報・電子印鑑・電子サインを保存しました。契約書・領収書・回答控えPDFへ自動反映されます。');
      onStatusUpdated?.(res.settings);
    } catch (err) {
      setError(err instanceof Error ? err.message : '電子印鑑設定の保存に失敗しました。');
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="space-y-5">
      <div className="flex items-center gap-3 pb-4 border-b border-slate-200">
        <span className="w-10 h-10 rounded-md bg-rose-50 border border-rose-200 flex items-center justify-center text-rose-700 shrink-0">
          <Stamp className="w-5 h-5" aria-hidden="true" />
        </span>
        <div className="min-w-0">
          <h2 className="text-lg font-bold text-black">
            発行元・電子印鑑・サイン設定
          </h2>
        </div>
      </div>

      {loading ? (
        <div className="py-12 flex items-center justify-center gap-2 text-sm font-semibold text-black">
          <Loader2 className="w-5 h-5 animate-spin text-blue-700" aria-hidden="true" />
          <span>読み込み中...</span>
        </div>
      ) : (
        <form onSubmit={handleSave} className="space-y-5">
          {/* Issuer Details */}
          <div className="glass-subcard rounded-lg p-4 sm:p-5 space-y-3.5">
            <div className="flex items-center gap-2">
              <Building2 className="w-4 h-4 text-[#005aa0]" aria-hidden="true" />
              <h3 className="text-sm font-bold text-black">書類発行元情報（領収書・回答控え共通）</h3>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div className="sm:col-span-2">
                <label htmlFor="seal-issuer-name" className="block text-xs font-bold text-black mb-1">
                  発行事業者名 / 屋号
                </label>
                <input
                  id="seal-issuer-name"
                  type="text"
                  value={issuer.name}
                  onChange={(e) => setIssuer((p) => ({ ...p, name: e.target.value }))}
                  placeholder="例: 関原賢樹　集計システム"
                  className="glass-input w-full h-11 px-3.5 rounded-md text-sm text-black placeholder:text-gray-500"
                />
              </div>
              <div className="sm:col-span-2">
                <label htmlFor="seal-issuer-addr" className="block text-xs font-bold text-black mb-1">
                  所在地・住所（任意）
                </label>
                <input
                  id="seal-issuer-addr"
                  type="text"
                  value={issuer.address}
                  onChange={(e) => setIssuer((p) => ({ ...p, address: e.target.value }))}
                  placeholder="例: 東京都千代田区..."
                  className="glass-input w-full h-11 px-3.5 rounded-md text-sm text-black placeholder:text-gray-500"
                />
              </div>
              <div>
                <label htmlFor="seal-issuer-phone" className="block text-xs font-bold text-black mb-1">
                  電話番号（任意）
                </label>
                <input
                  id="seal-issuer-phone"
                  type="text"
                  value={issuer.phone || ''}
                  onChange={(e) => setIssuer((p) => ({ ...p, phone: e.target.value }))}
                  placeholder="03-0000-0000"
                  className="glass-input w-full h-11 px-3.5 rounded-md text-sm text-black placeholder:text-gray-500 font-notosans"
                />
              </div>
              <div>
                <label htmlFor="seal-issuer-reg" className="block text-xs font-bold text-black mb-1">
                  インボイス登録番号（任意）
                </label>
                <input
                  id="seal-issuer-reg"
                  type="text"
                  value={issuer.registrationNumber || ''}
                  onChange={(e) =>
                    setIssuer((p) => ({ ...p, registrationNumber: e.target.value }))
                  }
                  placeholder="T1234567890123"
                  className="glass-input w-full h-11 px-3.5 rounded-md text-sm text-black placeholder:text-gray-500 font-notosans"
                />
              </div>
            </div>
          </div>

          {/* Electronic Seal Upload */}
          <div className="glass-subcard rounded-lg p-4 sm:p-5 space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <Stamp className="w-4 h-4 text-rose-700" aria-hidden="true" />
                <h3 className="text-sm font-bold text-black">電子印鑑（角印・社印・認印）</h3>
              </div>

              <div className="glass-segmented w-full sm:w-auto grid grid-cols-2 sm:inline-flex p-1 rounded-md gap-1">
                {(
                  [
                    { key: 'bottom-right', label: '標準位置: 右下' },
                    { key: 'top-right', label: '標準位置: 右上' },
                  ] as const
                ).map((opt) => (
                  <button
                    key={opt.key}
                    type="button"
                    onClick={() => setSealPosition(opt.key)}
                    className={`min-h-[36px] sm:min-h-[34px] px-2.5 sm:px-3 text-xs font-bold rounded transition-colors cursor-pointer truncate ${
                      sealPosition === opt.key
                        ? 'bg-white text-black shadow-xs'
                        : 'text-black hover:bg-white/60'
                    }`}
                  >
                    {opt.label}
                  </button>
                ))}
              </div>
            </div>

            <div className="flex flex-col sm:flex-row sm:items-center gap-4">
              <div className="w-28 h-28 rounded-md border border-slate-300 bg-white flex items-center justify-center p-2 shrink-0">
                {sealImageDataUrl && !clearSealImage ? (
                  <img
                    src={sealImageDataUrl}
                    alt="電子印鑑プレビュー"
                    className="max-w-full max-h-full object-contain"
                  />
                ) : (
                  <span className="text-xs font-semibold text-black text-center">印鑑未設定</span>
                )}
              </div>

              <div className="space-y-3 flex-1 min-w-0">
                <input
                  ref={sealInputRef}
                  type="file"
                  accept="image/png,image/jpeg,image/webp,.png,.jpg,.jpeg,.webp"
                  onChange={(e) => void handleSealFileChange(e)}
                  className="hidden"
                />

                <label className="flex items-center gap-2 text-xs font-semibold text-black cursor-pointer select-none">
                  <input
                    type="checkbox"
                    checked={transparentBgForSeal}
                    onChange={(e) => setTransparentBgForSeal(e.target.checked)}
                    className="w-4 h-4 accent-[#005aa0] rounded cursor-pointer shrink-0"
                  />
                  <span>白い背景を自動で透過する（スキャン・写真印影向け）</span>
                </label>

                <div className="flex flex-wrap items-center gap-2">
                  <button
                    type="button"
                    onClick={() => sealInputRef.current?.click()}
                    className="min-h-[40px] px-4 inline-flex items-center gap-1.5 text-xs font-bold text-[#005aa0] bg-blue-50 border border-blue-200 rounded-md hover:bg-blue-100 cursor-pointer whitespace-nowrap"
                  >
                    <ImageUp className="w-4 h-4" aria-hidden="true" />
                    <span>{sealImageDataUrl && !clearSealImage ? '印鑑画像を変更' : '印鑑画像をアップロード'}</span>
                  </button>

                  {sealImageDataUrl && !clearSealImage && (
                    <button
                      type="button"
                      onClick={() => {
                        setClearSealImage(true);
                        setSealImageDataUrl(null);
                      }}
                      className="min-h-[40px] px-3.5 inline-flex items-center gap-1.5 text-xs font-bold text-red-700 bg-red-50 border border-red-200 rounded-md hover:bg-red-100 cursor-pointer whitespace-nowrap"
                    >
                      <Trash2 className="w-3.5 h-3.5" aria-hidden="true" />
                      <span>印鑑を削除</span>
                    </button>
                  )}
                </div>
              </div>
            </div>
          </div>

          {/* Electronic Signature Upload / Draw */}
          <div className="glass-subcard rounded-lg p-4 sm:p-5 space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <PenTool className="w-4 h-4 text-[#005aa0]" aria-hidden="true" />
                <h3 className="text-sm font-bold text-black">電子サイン（発行者署名・ロゴ署名）</h3>
              </div>

              <div className="glass-segmented w-full sm:w-auto grid grid-cols-2 sm:inline-flex p-1 rounded-md gap-1">
                <button
                  type="button"
                  onClick={() => setSignatureInputTab('draw')}
                  className={`min-h-[36px] sm:min-h-[34px] px-2.5 sm:px-3 text-xs font-bold rounded transition-colors cursor-pointer ${
                    signatureInputTab === 'draw' ? 'bg-white text-black shadow-xs' : 'text-black hover:bg-white/60'
                  }`}
                >
                  手書きで作成
                </button>
                <button
                  type="button"
                  onClick={() => setSignatureInputTab('upload')}
                  className={`min-h-[36px] sm:min-h-[34px] px-2.5 sm:px-3 text-xs font-bold rounded transition-colors cursor-pointer ${
                    signatureInputTab === 'upload' ? 'bg-white text-black shadow-xs' : 'text-black hover:bg-white/60'
                  }`}
                >
                  画像アップロード
                </button>
              </div>
            </div>

            {signatureInputTab === 'draw' ? (
              <div className="space-y-2.5">
                <div className="border border-slate-300 rounded-md bg-white overflow-hidden">
                  <canvas
                    ref={sigCanvasRef}
                    width={720}
                    height={220}
                    onPointerDown={handleSigPointerDown}
                    onPointerMove={handleSigPointerMove}
                    onPointerUp={handleSigPointerUp}
                    onPointerCancel={handleSigPointerUp}
                    className="w-full h-40 sm:h-48 touch-none cursor-crosshair block"
                  />
                </div>
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span className="text-xs font-medium text-black">
                    枠内に署名を描くと下の設定プレビューに自動反映されます
                  </span>
                  <button
                    type="button"
                    onClick={clearSignatureCanvas}
                    className="min-h-[36px] px-3 inline-flex items-center gap-1.5 text-xs font-bold text-black bg-white border border-slate-300 rounded-md hover:bg-slate-50 cursor-pointer"
                  >
                    <Eraser className="w-3.5 h-3.5" aria-hidden="true" />
                    <span>キャンバスをクリア</span>
                  </button>
                </div>
              </div>
            ) : (
              <div className="space-y-3">
                <input
                  ref={sigUploadInputRef}
                  type="file"
                  accept="image/png,image/jpeg,image/webp,.png,.jpg,.jpeg,.webp"
                  onChange={(e) => void handleSignatureFileChange(e)}
                  className="hidden"
                />
                <label className="flex items-center gap-2 text-xs font-semibold text-black cursor-pointer select-none">
                  <input
                    type="checkbox"
                    checked={transparentBgForSig}
                    onChange={(e) => setTransparentBgForSig(e.target.checked)}
                    className="w-4 h-4 accent-[#005aa0] rounded cursor-pointer shrink-0"
                  />
                  <span>白い背景を自動で透過する</span>
                </label>
                <button
                  type="button"
                  onClick={() => sigUploadInputRef.current?.click()}
                  className="min-h-[40px] px-4 inline-flex items-center gap-1.5 text-xs font-bold text-[#005aa0] bg-blue-50 border border-blue-200 rounded-md hover:bg-blue-100 cursor-pointer"
                >
                  <ImageUp className="w-4 h-4" aria-hidden="true" />
                  <span>サイン画像をアップロード</span>
                </button>
              </div>
            )}

            <div className="pt-2 border-t border-slate-200 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
              <div className="flex flex-col sm:flex-row sm:items-center gap-2 sm:gap-3 min-w-0 flex-1">
                <span className="text-xs font-bold text-black shrink-0">登録中サイン:</span>
                <div className="h-20 w-full sm:min-w-[180px] sm:max-w-[300px] px-4 rounded-md border border-slate-300 bg-white flex items-center justify-center">
                  {signatureImageDataUrl && !clearSignatureImage ? (
                    <img
                      src={signatureImageDataUrl}
                      alt="登録中の電子サイン"
                      className="max-h-16 w-auto max-w-full object-contain"
                    />
                  ) : (
                    <span className="text-xs font-semibold text-black">サイン未設定</span>
                  )}
                </div>
              </div>

              {signatureImageDataUrl && !clearSignatureImage && (
                <button
                  type="button"
                  onClick={() => {
                    setClearSignatureImage(true);
                    setSignatureImageDataUrl(null);
                    clearSignatureCanvas();
                  }}
                  className="min-h-[38px] px-3.5 inline-flex items-center gap-1.5 text-xs font-bold text-red-700 bg-red-50 border border-red-200 rounded-md hover:bg-red-100 cursor-pointer"
                >
                  <Trash2 className="w-3.5 h-3.5" aria-hidden="true" />
                  <span>サインを削除</span>
                </button>
              )}
            </div>
          </div>

          {/* Live Document Stamp Preview */}
          <div className="glass-subcard rounded-lg p-4 sm:p-5 space-y-3">
            <h3 className="text-sm font-bold text-black">書類押印イメージ（プレビュー）</h3>
            <div className="bg-white border border-slate-300 rounded-md p-4 sm:p-5 flex flex-col sm:flex-row items-start sm:items-center justify-between gap-4">
              <div className="min-w-0 space-y-1 text-xs text-black">
                <div className="font-bold text-sm">{issuer.name || '関原賢樹　集計システム'}</div>
                {issuer.address && <div>{issuer.address}</div>}
                {issuer.phone && <div className="font-notosans">TEL: {issuer.phone}</div>}
                {issuer.registrationNumber && (
                  <div className="font-notosans">登録番号: {issuer.registrationNumber}</div>
                )}
              </div>

              <div className="flex flex-wrap items-end justify-end gap-3 sm:gap-4 self-end sm:self-center max-w-full">
                {signatureImageDataUrl && !clearSignatureImage && (
                  <div className="flex flex-col items-center max-w-full">
                    <div className="px-2 pb-1 border-b border-slate-400 max-w-full">
                      <img
                        src={signatureImageDataUrl}
                        alt="電子サイン表示"
                        className="h-14 sm:h-20 w-auto max-w-full sm:max-w-[240px] object-contain"
                      />
                    </div>
                    <span className="text-[10px] font-medium text-slate-600 mt-0.5">署名</span>
                  </div>
                )}
                {sealImageDataUrl && !clearSealImage && (
                  <img
                    src={sealImageDataUrl}
                    alt="電子印鑑表示"
                    className="w-16 h-16 sm:w-[70px] sm:h-[70px] object-contain shrink-0"
                  />
                )}
                {(!sealImageDataUrl || clearSealImage) &&
                  (!signatureImageDataUrl || clearSignatureImage) && (
                    <div className="px-3 py-2 border border-dashed border-slate-300 rounded text-xs font-semibold text-black">
                      印鑑・サイン未設定
                    </div>
                  )}
              </div>
            </div>
          </div>

          {error && (
            <div
              role="alert"
              className="p-3.5 rounded-md border border-red-300 bg-red-50 text-sm font-semibold text-red-800 flex items-start gap-2"
            >
              <AlertCircle className="w-4 h-4 text-red-700 shrink-0 mt-0.5" />
              <span>{error}</span>
            </div>
          )}

          {notice && (
            <div
              role="status"
              className="p-3.5 rounded-md border border-emerald-300 bg-emerald-50 text-sm font-semibold text-emerald-900 flex items-start gap-2"
            >
              <CheckCircle2 className="w-4 h-4 text-emerald-700 shrink-0 mt-0.5" />
              <span>{notice}</span>
            </div>
          )}

          <div className="flex justify-end pt-2">
            <motion.button
              type="submit"
              whileTap={{ scale: 0.97 }}
              disabled={saving}
              className="min-h-[44px] px-6 text-sm font-bold text-white bg-[#005aa0] rounded-md hover:bg-[#004a80] disabled:opacity-60 inline-flex items-center justify-center gap-2 cursor-pointer shadow-xs"
            >
              {saving && <Loader2 className="w-4 h-4 animate-spin" />}
              <span>{saving ? '保存中...' : '電子印鑑・サイン設定を保存'}</span>
            </motion.button>
          </div>
        </form>
      )}
    </div>
  );
}
