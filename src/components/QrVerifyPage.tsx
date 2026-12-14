import { type ChangeEvent, type FormEvent, useCallback, useEffect, useRef, useState } from 'react';
import jsQR from 'jsqr';
import {
  ArrowLeft,
  Camera,
  CheckCircle2,
  Download,
  ExternalLink,
  File as FileIcon,
  FileDown,
  History,
  Image as ImageIcon,
  Loader2,
  QrCode,
  Receipt,
  RefreshCw,
  Search,
  SwitchCamera,
  Upload,
  VideoOff,
  XCircle,
} from 'lucide-react';
import { api } from '../lib/api';
import { formatAnswerDisplay, formatCurrencyAmount, toCanonicalType } from '../lib/surveyUtils';
import type {
  QrVerificationMatchedBy,
  QrVerificationResult,
  ResponsePaymentSummary,
  SignatureAnswerValue,
  UploadedFileItem,
} from '../types/survey';
import { formatJaDateTime } from './StatusLabel';

interface QrVerifyPageProps {
  token: string | null;
  initialCode?: string;
  onNavigate: (path: string) => void;
}

function isSafeSignatureValue(val: unknown): val is SignatureAnswerValue {
  if (!val || typeof val !== 'object' || Array.isArray(val)) return false;
  const imageDataUrl = (val as SignatureAnswerValue).imageDataUrl;
  return (
    typeof imageDataUrl === 'string' &&
    /^data:image\/(png|jpeg|webp);base64,/i.test(imageDataUrl)
  );
}

function formatFileSize(bytes: number): string {
  if (bytes >= 1024 * 1024) {
    return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
  }
  return `${Math.max(1, Math.ceil(bytes / 1024))} KB`;
}

function formatMatchedByLabel(matchedBy: QrVerificationMatchedBy): string {
  switch (matchedBy) {
    case 'receipt_number':
      return '領収書QR';
    case 'payment_intent_id':
      return '決済取引ID';
    default:
      return '受付控えQR';
  }
}

function formatPaymentStatusMeta(payment: ResponsePaymentSummary): {
  label: string;
  badgeClass: string;
} {
  switch (payment.status) {
    case 'paid':
      return {
        label: 'お支払い完了',
        badgeClass: 'text-emerald-800 bg-emerald-50 border-emerald-200',
      };
    case 'pending':
      return {
        label: '決済待ち',
        badgeClass: 'text-amber-800 bg-amber-50 border-amber-200',
      };
    case 'cancelled':
      return {
        label: 'キャンセル',
        badgeClass: 'text-black bg-slate-100 border-slate-300',
      };
    case 'refunded':
      return {
        label: '返金済み',
        badgeClass: 'text-black bg-slate-100 border-slate-300',
      };
    default:
      return {
        label: '未完了',
        badgeClass: 'text-red-800 bg-red-50 border-red-200',
      };
  }
}

function VerifiedUploadedFileChip({
  file,
  token,
}: {
  file: UploadedFileItem;
  token: string | null;
}) {
  const [downloading, setDownloading] = useState(false);
  const [thumbUrl, setThumbUrl] = useState('');
  const [previewOpen, setPreviewOpen] = useState(false);
  const [previewError, setPreviewError] = useState(false);
  const isImage = file.type.startsWith('image/');

  useEffect(() => {
    if (!isImage || !file.fileUrl) {
      setThumbUrl('');
      return;
    }
    let active = true;
    let objectUrl = '';
    api
      .fetchUploadedFileBlobUrl(token, `${file.fileUrl}?inline=1`)
      .then((url) => {
        if (!active) {
          URL.revokeObjectURL(url);
          return;
        }
        objectUrl = url;
        setThumbUrl(url);
      })
      .catch(() => {
        if (active) setPreviewError(true);
      });

    return () => {
      active = false;
      if (objectUrl) URL.revokeObjectURL(objectUrl);
    };
  }, [isImage, file.fileUrl, token]);

  const handleDownload = async () => {
    if (!file.fileUrl || downloading) return;
    setDownloading(true);
    try {
      await api.downloadUploadedFile(token, file.fileUrl, file.name);
    } finally {
      setDownloading(false);
    }
  };

  return (
    <>
      <div className="inline-flex items-center gap-2.5 p-2 rounded-md border border-slate-200 bg-slate-50 max-w-full">
        {isImage && thumbUrl && !previewError ? (
          <button
            type="button"
            onClick={() => setPreviewOpen(true)}
            className="w-11 h-11 rounded overflow-hidden border border-slate-200 bg-white shrink-0 cursor-pointer"
            title="画像を拡大表示"
          >
            <img src={thumbUrl} alt={file.name} className="w-full h-full object-cover" />
          </button>
        ) : (
          <div className="w-11 h-11 rounded border border-slate-200 bg-white flex items-center justify-center shrink-0">
            {isImage ? (
              <ImageIcon className="w-4 h-4 text-[#005aa0]" aria-hidden="true" />
            ) : (
              <FileIcon className="w-4 h-4 text-black" aria-hidden="true" />
            )}
          </div>
        )}
        <div className="min-w-0 flex-1">
          <div className="text-sm font-semibold text-black truncate">{file.name}</div>
          <div className="text-xs text-black tabular-nums">{formatFileSize(file.size)}</div>
        </div>
        <button
          type="button"
          onClick={() => void handleDownload()}
          disabled={downloading}
          className="min-h-[40px] px-3 inline-flex items-center gap-1.5 text-xs font-bold text-[#005aa0] bg-white border border-slate-300 rounded-md hover:bg-slate-100 cursor-pointer disabled:opacity-60 shrink-0"
        >
          {downloading ? (
            <Loader2 className="w-3.5 h-3.5 animate-spin" aria-hidden="true" />
          ) : (
            <Download className="w-3.5 h-3.5" aria-hidden="true" />
          )}
          <span>保存</span>
        </button>
      </div>

      {previewOpen && thumbUrl && (
        <div
          className="fixed inset-0 z-50 bg-black/75 p-4 flex items-center justify-center"
          onClick={() => setPreviewOpen(false)}
          role="dialog"
          aria-modal="true"
          aria-label={file.name}
        >
          <div
            className="max-w-3xl max-h-[90dvh] bg-white rounded-lg p-3 space-y-2 overflow-hidden"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-center justify-between gap-4 px-1">
              <span className="text-sm font-bold text-black truncate">{file.name}</span>
              <button
                type="button"
                onClick={() => setPreviewOpen(false)}
                className="min-h-[36px] px-3 text-xs font-bold text-black bg-slate-100 rounded-md hover:bg-slate-200 cursor-pointer"
              >
                閉じる
              </button>
            </div>
            <img
              src={thumbUrl}
              alt={file.name}
              className="max-h-[78dvh] w-auto mx-auto object-contain rounded"
            />
          </div>
        </div>
      )}
    </>
  );
}

export function QrVerifyPage({ token, initialCode, onNavigate }: QrVerifyPageProps) {
  const [codeInput, setCodeInput] = useState(initialCode ?? '');
  const [verifying, setVerifying] = useState(false);
  const [verifyError, setVerifyError] = useState<string | null>(null);
  const [result, setResult] = useState<QrVerificationResult | null>(null);
  const [history, setHistory] = useState<QrVerificationResult[]>([]);

  const [cameraActive, setCameraActive] = useState(false);
  const [cameraStarting, setCameraStarting] = useState(false);
  const [facingMode, setFacingMode] = useState<'environment' | 'user'>('environment');
  const [cameraError, setCameraError] = useState<string | null>(null);
  const [imageScanBusy, setImageScanBusy] = useState(false);
  const [imageScanNotice, setImageScanNotice] = useState<string | null>(null);

  const [generatingPdfKey, setGeneratingPdfKey] = useState<string | null>(null);
  const [pdfError, setPdfError] = useState<string | null>(null);
  const [enlargedSignature, setEnlargedSignature] = useState<{
    label: string;
    imageDataUrl: string;
  } | null>(null);

  const videoRef = useRef<HTMLVideoElement | null>(null);
  const scanCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const rafRef = useRef<number | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const lastScannedRef = useRef<{ code: string; at: number }>({ code: '', at: 0 });
  const verifyingRef = useRef(false);

  const stopCamera = useCallback(() => {
    if (rafRef.current !== null) {
      cancelAnimationFrame(rafRef.current);
      rafRef.current = null;
    }
    if (streamRef.current) {
      for (const track of streamRef.current.getTracks()) {
        track.stop();
      }
      streamRef.current = null;
    }
    if (videoRef.current) {
      videoRef.current.srcObject = null;
    }
    setCameraActive(false);
    setCameraStarting(false);
  }, []);

  useEffect(() => {
    return () => {
      stopCamera();
    };
  }, [stopCamera]);

  const handleVerifyCode = useCallback(
    async (rawCode: string) => {
      const trimmed = rawCode.trim();
      if (!trimmed) {
        setVerifyError('照合するQRコードまたは番号を入力してください。');
        return;
      }
      if (verifyingRef.current) return;
      verifyingRef.current = true;
      setVerifying(true);
      setVerifyError(null);
      setPdfError(null);
      setImageScanNotice(null);
      setCodeInput(trimmed);

      try {
        const res = await api.verifyQrCode(token, trimmed);
        setResult(res);
        setHistory((prev) => {
          const filtered = prev.filter((item) => item.response.id !== res.response.id);
          return [res, ...filtered].slice(0, 12);
        });
      } catch (err) {
        setResult(null);
        setVerifyError(
          err instanceof Error ? err.message : 'QRコードの照合に失敗しました。'
        );
      } finally {
        verifyingRef.current = false;
        setVerifying(false);
      }
    },
    [token]
  );

  useEffect(() => {
    if (initialCode && initialCode.trim()) {
      void handleVerifyCode(initialCode);
    }
  }, [initialCode, handleVerifyCode]);

  const startCamera = useCallback(
    async (preferredFacing: 'environment' | 'user' = facingMode) => {
      stopCamera();
      setCameraError(null);
      setImageScanNotice(null);

      if (
        typeof navigator === 'undefined' ||
        !navigator.mediaDevices ||
        typeof navigator.mediaDevices.getUserMedia !== 'function'
      ) {
        setCameraError(
          'このブラウザまたは接続環境ではカメラ機能を利用できません。画像アップロードまたは番号入力をご利用ください。'
        );
        return;
      }

      setCameraStarting(true);
      try {
        const stream = await navigator.mediaDevices.getUserMedia({
          video: {
            facingMode: { ideal: preferredFacing },
            width: { ideal: 1280 },
            height: { ideal: 720 },
          },
          audio: false,
        });
        streamRef.current = stream;
        setCameraActive(true);
        setCameraStarting(false);

        const video = videoRef.current;
        if (video) {
          video.srcObject = stream;
          await video.play().catch(() => undefined);
        }
      } catch (err) {
        stopCamera();
        const message =
          err instanceof DOMException && err.name === 'NotAllowedError'
            ? 'カメラへのアクセスが拒否されました。ブラウザのカメラ許可設定をご確認いただくか、画像ファイルから読み取ってください。'
            : 'カメラを起動できませんでした。他のアプリがカメラを使用していないかご確認ください。';
        setCameraError(message);
      }
    },
    [facingMode, stopCamera]
  );

  useEffect(() => {
    if (!cameraActive) return;
    let active = true;

    const scanFrame = () => {
      if (!active) return;
      const video = videoRef.current;
      const canvas = scanCanvasRef.current;

      if (video && canvas && video.readyState >= video.HAVE_ENOUGH_DATA) {
        const vw = video.videoWidth;
        const vh = video.videoHeight;
        if (vw > 0 && vh > 0) {
          const maxDim = 960;
          const scale = Math.min(1, maxDim / Math.max(vw, vh));
          const w = Math.max(1, Math.round(vw * scale));
          const h = Math.max(1, Math.round(vh * scale));
          if (canvas.width !== w || canvas.height !== h) {
            canvas.width = w;
            canvas.height = h;
          }
          const ctx = canvas.getContext('2d', { willReadFrequently: true });
          if (ctx) {
            ctx.drawImage(video, 0, 0, w, h);
            const imgData = ctx.getImageData(0, 0, w, h);
            const decoded = jsQR(imgData.data, w, h, { inversionAttempts: 'attemptBoth' });
            const decodedText = decoded?.data?.trim();
            if (decodedText) {
              const now = Date.now();
              if (
                lastScannedRef.current.code !== decodedText ||
                now - lastScannedRef.current.at > 2500
              ) {
                lastScannedRef.current = { code: decodedText, at: now };
                stopCamera();
                void handleVerifyCode(decodedText);
                return;
              }
            }
          }
        }
      }

      rafRef.current = requestAnimationFrame(scanFrame);
    };

    rafRef.current = requestAnimationFrame(scanFrame);
    return () => {
      active = false;
      if (rafRef.current !== null) {
        cancelAnimationFrame(rafRef.current);
        rafRef.current = null;
      }
    };
  }, [cameraActive, handleVerifyCode, stopCamera]);

  const handleSwitchCamera = () => {
    const nextFacing = facingMode === 'environment' ? 'user' : 'environment';
    setFacingMode(nextFacing);
    void startCamera(nextFacing);
  };

  const handleImageFileSelected = async (e: ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;

    setImageScanBusy(true);
    setImageScanNotice(null);
    setVerifyError(null);

    const objectUrl = URL.createObjectURL(file);
    try {
      const img = await new Promise<HTMLImageElement>((resolve, reject) => {
        const el = new Image();
        el.onload = () => resolve(el);
        el.onerror = () => reject(new Error('画像の読み込みに失敗しました。'));
        el.src = objectUrl;
      });

      const canvas = document.createElement('canvas');
      const ctx = canvas.getContext('2d', { willReadFrequently: true });
      if (!ctx) throw new Error('画像解析用の描画コンテキストを取得できませんでした。');

      const trySizes = [1400, 900, 560];
      let decodedText = '';
      for (const maxDim of trySizes) {
        const scale = Math.min(1, maxDim / Math.max(img.naturalWidth || 1, img.naturalHeight || 1));
        const w = Math.max(1, Math.round((img.naturalWidth || 1) * scale));
        const h = Math.max(1, Math.round((img.naturalHeight || 1) * scale));
        canvas.width = w;
        canvas.height = h;
        ctx.fillStyle = '#ffffff';
        ctx.fillRect(0, 0, w, h);
        ctx.drawImage(img, 0, 0, w, h);
        const imageData = ctx.getImageData(0, 0, w, h);
        const qr = jsQR(imageData.data, w, h, { inversionAttempts: 'attemptBoth' });
        if (qr?.data?.trim()) {
          decodedText = qr.data.trim();
          break;
        }
      }

      if (!decodedText) {
        setImageScanNotice(
          '画像からQRコードを検出できませんでした。QRコード部分が鮮明に写っている画像をお選びください。'
        );
        return;
      }

      stopCamera();
      await handleVerifyCode(decodedText);
    } catch (err) {
      setImageScanNotice(
        err instanceof Error ? err.message : '画像の解析に失敗しました。'
      );
    } finally {
      URL.revokeObjectURL(objectUrl);
      setImageScanBusy(false);
    }
  };

  const handleManualSubmit = (e: FormEvent) => {
    e.preventDefault();
    void handleVerifyCode(codeInput);
  };

  const handleDownloadResponseCopy = async () => {
    if (!result) return;
    const key = `copy:${result.response.id}`;
    setGeneratingPdfKey(key);
    setPdfError(null);
    try {
      const { downloadResponseCopyPdf } = await import('../lib/pdfExport');
      await downloadResponseCopyPdf({
        survey: result.survey,
        response: result.response,
        payment: result.response.payment,
      });
    } catch (err) {
      setPdfError(
        err instanceof Error ? err.message : '回答控えPDFの出力に失敗しました。'
      );
    } finally {
      setGeneratingPdfKey(null);
    }
  };

  const handleDownloadReceipt = async () => {
    if (!result?.response.payment) return;
    const payment = result.response.payment;
    const key = `receipt:${result.response.id}`;
    setGeneratingPdfKey(key);
    setPdfError(null);
    try {
      const { downloadReceiptPdf } = await import('../lib/pdfExport');
      await downloadReceiptPdf({
        surveyTitle: result.survey.title,
        responseId: result.response.id,
        submittedAt: result.response.submittedAt,
        payment,
        issuer: payment.issuer,
      });
    } catch (err) {
      setPdfError(
        err instanceof Error ? err.message : '領収書PDFの出力に失敗しました。'
      );
    } finally {
      setGeneratingPdfKey(null);
    }
  };

  const matchedPayment = result?.response.payment ?? null;
  const matchedPaymentMeta = matchedPayment ? formatPaymentStatusMeta(matchedPayment) : null;

  return (
    <main className="max-w-6xl mx-auto px-0 sm:px-6 py-0 sm:py-8 bg-white sm:bg-transparent">
      <div className="px-4 pt-4 sm:px-0 sm:pt-0 flex flex-col sm:flex-row sm:items-center justify-between gap-3 pb-4 sm:pb-5 border-b border-gray-200">
        <div className="min-w-0">
          <button
            type="button"
            onClick={() => onNavigate('/admin')}
            className="min-h-[40px] inline-flex items-center gap-1.5 text-sm font-semibold text-black hover:text-[#005aa0] cursor-pointer"
          >
            <ArrowLeft className="w-4 h-4" aria-hidden="true" />
            <span>管理一覧へ戻る</span>
          </button>
          <h1 className="mt-1 text-xl sm:text-2xl font-bold text-black flex items-center gap-2.5">
            <QrCode className="w-6 h-6 text-[#005aa0] shrink-0" aria-hidden="true" />
            <span>領収書・受付控え QRコード照合</span>
          </h1>
        </div>
      </div>

      <div className="mt-0 sm:mt-6 grid grid-cols-1 lg:grid-cols-12 gap-0 sm:gap-6 items-start">
        {/* Left column: Scanner & Input */}
        <section className="lg:col-span-5 space-y-0 sm:space-y-5">
          <div className="bg-white border-b sm:border border-gray-200 rounded-none sm:rounded-lg shadow-none sm:shadow-sm p-4 sm:p-5 space-y-4">
            <div className="flex items-center justify-between gap-2">
              <h2 className="text-base font-bold text-black">カメラ・画像で読み取り</h2>
              <div className="flex items-center gap-2">
                {cameraActive && (
                  <button
                    type="button"
                    onClick={handleSwitchCamera}
                    className="min-h-[40px] px-3 inline-flex items-center gap-1.5 text-xs font-bold text-black bg-white border border-gray-300 rounded-md hover:bg-gray-50 cursor-pointer"
                  >
                    <SwitchCamera className="w-3.5 h-3.5" aria-hidden="true" />
                    <span>カメラ切替</span>
                  </button>
                )}
                {cameraActive ? (
                  <button
                    type="button"
                    onClick={stopCamera}
                    className="min-h-[40px] px-3 inline-flex items-center gap-1.5 text-xs font-bold text-red-700 bg-red-50 border border-red-200 rounded-md hover:bg-red-100 cursor-pointer"
                  >
                    <VideoOff className="w-3.5 h-3.5" aria-hidden="true" />
                    <span>停止</span>
                  </button>
                ) : (
                  <button
                    type="button"
                    onClick={() => void startCamera(facingMode)}
                    disabled={cameraStarting}
                    className="min-h-[40px] px-3.5 inline-flex items-center gap-1.5 text-xs font-bold text-white bg-[#005aa0] rounded-md hover:bg-[#004a80] disabled:opacity-60 cursor-pointer"
                  >
                    {cameraStarting ? (
                      <Loader2 className="w-3.5 h-3.5 animate-spin" aria-hidden="true" />
                    ) : (
                      <Camera className="w-3.5 h-3.5" aria-hidden="true" />
                    )}
                    <span>{cameraStarting ? '起動中...' : 'カメラ起動'}</span>
                  </button>
                )}
              </div>
            </div>

            <div className="relative aspect-[4/3] w-full overflow-hidden rounded-md border border-slate-300 bg-slate-950 flex items-center justify-center">
              <video
                ref={videoRef}
                playsInline
                muted
                className={`w-full h-full object-cover ${cameraActive ? 'block' : 'hidden'}`}
              />
              <canvas ref={scanCanvasRef} className="hidden" aria-hidden="true" />

              {cameraActive ? (
                <div className="pointer-events-none absolute inset-0 flex items-center justify-center">
                  <div className="w-48 h-48 sm:w-52 sm:h-52 border-2 border-white/85 rounded-md shadow-[0_0_0_9999px_rgba(0,0,0,0.28)]" />
                </div>
              ) : (
                <div className="p-6 text-center space-y-3">
                  <QrCode className="w-10 h-10 text-white/80 mx-auto" aria-hidden="true" />
                  <p className="text-sm font-semibold text-white">
                    カメラを起動して領収書または控えのQRコードを映してください
                  </p>
                </div>
              )}
            </div>

            {cameraError && (
              <div
                role="alert"
                className="p-3 rounded-md border border-red-300 bg-red-50 text-xs font-semibold text-red-800"
              >
                {cameraError}
              </div>
            )}

            <div className="pt-1 flex flex-col sm:flex-row gap-2.5">
              <input
                ref={fileInputRef}
                type="file"
                accept="image/*"
                onChange={(e) => void handleImageFileSelected(e)}
                className="hidden"
              />
              <button
                type="button"
                onClick={() => fileInputRef.current?.click()}
                disabled={imageScanBusy}
                className="min-h-[44px] flex-1 px-4 inline-flex items-center justify-center gap-2 text-sm font-bold text-black bg-white border border-gray-300 rounded-md hover:bg-gray-50 disabled:opacity-60 cursor-pointer"
              >
                {imageScanBusy ? (
                  <Loader2 className="w-4 h-4 animate-spin" aria-hidden="true" />
                ) : (
                  <Upload className="w-4 h-4 text-[#005aa0]" aria-hidden="true" />
                )}
                <span>{imageScanBusy ? '画像を解析中...' : '画像ファイルから読み取り'}</span>
              </button>
            </div>

            {imageScanNotice && (
              <div
                role="alert"
                className="p-3 rounded-md border border-amber-300 bg-amber-50 text-xs font-semibold text-amber-950"
              >
                {imageScanNotice}
              </div>
            )}
          </div>

          {/* Manual / USB Scanner Input */}
          <form
            onSubmit={handleManualSubmit}
            className="bg-white border-b sm:border border-gray-200 rounded-none sm:rounded-lg shadow-none sm:shadow-sm p-4 sm:p-5 space-y-3"
          >
            <label htmlFor="qr-manual-input" className="block text-base font-bold text-black">
              番号を直接入力して照合
            </label>
            <div className="flex flex-col sm:flex-row gap-2">
              <div className="relative flex-1">
                <Search
                  className="w-4 h-4 text-black absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none"
                  aria-hidden="true"
                />
                <input
                  id="qr-manual-input"
                  type="text"
                  value={codeInput}
                  onChange={(e) => setCodeInput(e.target.value)}
                  placeholder="領収書番号（KF-...）または受付番号"
                  className="glass-input w-full h-11 pl-9 pr-3 rounded-md text-sm font-notosans text-black placeholder:text-gray-500"
                />
              </div>
              <button
                type="submit"
                disabled={verifying}
                className="min-h-[44px] px-5 inline-flex items-center justify-center gap-1.5 text-sm font-bold text-white bg-[#005aa0] rounded-md hover:bg-[#004a80] disabled:opacity-60 cursor-pointer shrink-0"
              >
                {verifying ? (
                  <Loader2 className="w-4 h-4 animate-spin" aria-hidden="true" />
                ) : (
                  <Search className="w-4 h-4" aria-hidden="true" />
                )}
                <span>照合する</span>
              </button>
            </div>
          </form>

          {/* Session Verification History */}
          {history.length > 0 && (
            <div className="bg-white border-b sm:border border-gray-200 rounded-none sm:rounded-lg shadow-none sm:shadow-sm p-4 sm:p-5 space-y-3">
              <h2 className="text-sm font-bold text-black flex items-center gap-2">
                <History className="w-4 h-4 text-[#005aa0]" aria-hidden="true" />
                <span>今回の照合履歴（{history.length}件）</span>
              </h2>
              <div className="divide-y divide-gray-200 border border-gray-200 rounded-md overflow-hidden">
                {history.map((item) => {
                  const active = result?.response.id === item.response.id;
                  return (
                    <button
                      key={item.response.id}
                      type="button"
                      onClick={() => {
                        setVerifyError(null);
                        setPdfError(null);
                        setCodeInput(item.matchedCode);
                        setResult(item);
                      }}
                      className={`w-full px-3.5 py-2.5 text-left transition-colors cursor-pointer ${
                        active ? 'bg-blue-50/80' : 'bg-white hover:bg-slate-50'
                      }`}
                    >
                      <div className="flex items-center justify-between gap-2">
                        <span className="text-sm font-bold text-black truncate">
                          {item.survey.title}
                        </span>
                        <span className="text-xs font-bold text-[#005aa0] shrink-0">
                          {formatMatchedByLabel(item.matchedBy)}
                        </span>
                      </div>
                      <div className="mt-0.5 flex items-center justify-between gap-2 text-xs text-black font-notosans">
                        <span className="truncate">{item.matchedCode}</span>
                        <span className="shrink-0 tabular-nums">
                          {formatJaDateTime(item.response.submittedAt)}
                        </span>
                      </div>
                    </button>
                  );
                })}
              </div>
            </div>
          )}
        </section>

        {/* Right column: Verification Result */}
        <section className="lg:col-span-7">
          {verifying && (
            <div className="bg-white border-b sm:border border-gray-200 rounded-none sm:rounded-lg shadow-none sm:shadow-sm p-8 text-center space-y-3">
              <Loader2 className="w-8 h-8 text-[#005aa0] animate-spin mx-auto" aria-hidden="true" />
              <p className="text-base font-bold text-black">回答データを照合しています...</p>
            </div>
          )}

          {!verifying && verifyError && (
            <div
              role="alert"
              className="bg-white border-b sm:border border-red-300 rounded-none sm:rounded-lg shadow-none sm:shadow-sm p-6 space-y-3"
            >
              <div className="flex items-start gap-3">
                <XCircle className="w-6 h-6 text-red-700 shrink-0 mt-0.5" aria-hidden="true" />
                <div className="space-y-1 min-w-0">
                  <h2 className="text-base font-bold text-red-800">照合できませんでした</h2>
                  <p className="text-sm font-semibold text-black break-words [overflow-wrap:anywhere]">
                    {verifyError}
                  </p>
                </div>
              </div>
              <div className="pt-1 flex flex-wrap gap-2">
                <button
                  type="button"
                  onClick={() => void startCamera(facingMode)}
                  className="min-h-[44px] px-4 inline-flex items-center gap-1.5 text-sm font-bold text-white bg-[#005aa0] rounded-md hover:bg-[#004a80] cursor-pointer"
                >
                  <RefreshCw className="w-4 h-4" aria-hidden="true" />
                  <span>カメラで再読み取り</span>
                </button>
              </div>
            </div>
          )}

          {!verifying && !verifyError && !result && (
            <div className="bg-white border-b sm:border border-gray-200 rounded-none sm:rounded-lg shadow-none sm:shadow-sm p-8 sm:p-10 text-center space-y-3">
              <QrCode className="w-10 h-10 text-[#005aa0] mx-auto" aria-hidden="true" />
              <h2 className="text-lg font-bold text-black">照合結果がここに表示されます</h2>
              <p className="text-sm text-black">
                領収書PDFまたは受付控えPDFのQRコードを読み取るか、番号を入力して照合してください。
              </p>
            </div>
          )}

          {!verifying && !verifyError && result && (
            <div className="space-y-0 sm:space-y-5">
              {/* Verification Banner & Meta */}
              <div className="bg-white border-b sm:border border-gray-200 rounded-none sm:rounded-lg shadow-none sm:shadow-sm p-4 sm:p-6 space-y-4">
                <div className="p-3.5 rounded-md border border-emerald-300 bg-emerald-50 flex flex-wrap items-center justify-between gap-2">
                  <div className="flex items-center gap-2.5 min-w-0">
                    <CheckCircle2
                      className="w-5 h-5 text-emerald-700 shrink-0"
                      aria-hidden="true"
                    />
                    <span className="text-base font-bold text-emerald-900">照合完了（正規データ）</span>
                  </div>
                  <div className="flex items-center gap-2 text-xs font-bold">
                    <span className="px-2.5 py-1 rounded bg-white border border-emerald-300 text-emerald-900">
                      {formatMatchedByLabel(result.matchedBy)}
                    </span>
                    <span className="font-notosans text-black break-all">{result.matchedCode}</span>
                  </div>
                </div>

                <div className="flex flex-col sm:flex-row sm:items-start justify-between gap-3">
                  <div className="min-w-0 space-y-1">
                    <div className="inline-block text-xs font-bold text-[#005aa0]">
                      {result.survey.formMode === 'payment_only' ? '決済専用フォーム' : 'アンケートフォーム'}
                    </div>
                    <h2 className="text-lg sm:text-xl font-bold text-black break-words [overflow-wrap:anywhere]">
                      {result.survey.title}
                    </h2>
                  </div>
                  <button
                    type="button"
                    onClick={() => onNavigate(`/admin/surveys/${result.survey.id}/results`)}
                    className="min-h-[44px] px-4 inline-flex items-center justify-center gap-1.5 text-sm font-bold text-[#005aa0] bg-[#f0f7ff] border border-[#cce3f8] rounded-md hover:bg-[#e1effd] cursor-pointer shrink-0 whitespace-nowrap"
                  >
                    <ExternalLink className="w-4 h-4" aria-hidden="true" />
                    <span>集計・回答一覧へ</span>
                  </button>
                </div>

                <dl className="grid grid-cols-1 sm:grid-cols-2 gap-3 pt-2 border-t border-gray-200 text-sm">
                  <div className="p-3 rounded-md bg-slate-50 border border-slate-200">
                    <dt className="text-xs font-bold text-black">受付番号</dt>
                    <dd className="mt-1 font-notosans text-black break-all">{result.response.id}</dd>
                  </div>
                  <div className="p-3 rounded-md bg-slate-50 border border-slate-200">
                    <dt className="text-xs font-bold text-black">回答・受付日時</dt>
                    <dd className="mt-1 font-semibold text-black tabular-nums">
                      {formatJaDateTime(result.response.submittedAt)}
                    </dd>
                  </div>
                </dl>

                {pdfError && (
                  <div
                    role="alert"
                    className="p-3 rounded-md border border-red-300 bg-red-50 text-xs font-semibold text-red-800"
                  >
                    {pdfError}
                  </div>
                )}

                <div className="flex flex-wrap items-center gap-2.5 pt-1">
                  <button
                    type="button"
                    onClick={() => void handleDownloadResponseCopy()}
                    disabled={generatingPdfKey === `copy:${result.response.id}`}
                    className="min-h-[44px] px-4 inline-flex items-center justify-center gap-1.5 text-sm font-bold text-black bg-white border border-gray-300 rounded-md hover:bg-gray-50 disabled:opacity-60 cursor-pointer"
                  >
                    {generatingPdfKey === `copy:${result.response.id}` ? (
                      <Loader2 className="w-4 h-4 animate-spin" aria-hidden="true" />
                    ) : (
                      <FileDown className="w-4 h-4 text-[#005aa0]" aria-hidden="true" />
                    )}
                    <span>回答控えPDF</span>
                  </button>

                  {matchedPayment?.status === 'paid' &&
                    result.survey.payment?.issueReceipt !== false && (
                      <button
                        type="button"
                        onClick={() => void handleDownloadReceipt()}
                        disabled={generatingPdfKey === `receipt:${result.response.id}`}
                        className="min-h-[44px] px-4 inline-flex items-center justify-center gap-1.5 text-sm font-bold text-emerald-900 bg-emerald-50 border border-emerald-300 rounded-md hover:bg-emerald-100 disabled:opacity-60 cursor-pointer"
                      >
                        {generatingPdfKey === `receipt:${result.response.id}` ? (
                          <Loader2 className="w-4 h-4 animate-spin" aria-hidden="true" />
                        ) : (
                          <Receipt className="w-4 h-4" aria-hidden="true" />
                        )}
                        <span>領収書PDF</span>
                      </button>
                    )}

                  <button
                    type="button"
                    onClick={() => void startCamera(facingMode)}
                    className="min-h-[44px] px-4 inline-flex items-center justify-center gap-1.5 text-sm font-bold text-[#005aa0] bg-white border border-[#cce3f8] rounded-md hover:bg-[#f0f7ff] cursor-pointer ml-auto"
                  >
                    <Camera className="w-4 h-4" aria-hidden="true" />
                    <span>次のQRを読み取る</span>
                  </button>
                </div>
              </div>

              {/* Payment & Receipt Details */}
              {matchedPayment && matchedPaymentMeta && (
                <div className="bg-white border-b sm:border border-gray-200 rounded-none sm:rounded-lg shadow-none sm:shadow-sm p-4 sm:p-6 space-y-4">
                  <div className="flex flex-wrap items-center justify-between gap-2 pb-3 border-b border-gray-200">
                    <h3 className="text-base font-bold text-black flex items-center gap-2">
                      <Receipt className="w-4 h-4 text-[#005aa0]" aria-hidden="true" />
                      <span>決済・領収書情報</span>
                    </h3>
                    <span
                      className={`px-2.5 py-1 text-xs font-bold border rounded ${matchedPaymentMeta.badgeClass}`}
                    >
                      {matchedPaymentMeta.label}
                    </span>
                  </div>

                  <dl className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-sm">
                    <div className="p-3 rounded-md bg-slate-50 border border-slate-200">
                      <dt className="text-xs font-bold text-black">お支払い金額</dt>
                      <dd className="mt-1 text-lg font-bold text-black tabular-nums">
                        {formatCurrencyAmount(matchedPayment.amount, matchedPayment.currency)}
                      </dd>
                    </div>
                    <div className="p-3 rounded-md bg-slate-50 border border-slate-200">
                      <dt className="text-xs font-bold text-black">領収書番号</dt>
                      <dd className="mt-1 font-notosans font-bold text-black break-all">
                        {matchedPayment.receiptNumber}
                      </dd>
                    </div>
                    <div className="p-3 rounded-md bg-slate-50 border border-slate-200">
                      <dt className="text-xs font-bold text-black">品目・但し書き</dt>
                      <dd className="mt-1 font-semibold text-black break-words [overflow-wrap:anywhere]">
                        {matchedPayment.itemName || result.survey.title}
                      </dd>
                    </div>
                    <div className="p-3 rounded-md bg-slate-50 border border-slate-200">
                      <dt className="text-xs font-bold text-black">決済完了日時</dt>
                      <dd className="mt-1 font-semibold text-black tabular-nums">
                        {matchedPayment.paidAt ? formatJaDateTime(matchedPayment.paidAt) : '—'}
                      </dd>
                    </div>
                    {(matchedPayment.customerName || matchedPayment.customerEmail) && (
                      <div className="sm:col-span-2 p-3 rounded-md bg-slate-50 border border-slate-200">
                        <dt className="text-xs font-bold text-black">宛名・連絡先メール</dt>
                        <dd className="mt-1 font-semibold text-black break-words [overflow-wrap:anywhere]">
                          {matchedPayment.customerName || '—'}
                          {matchedPayment.customerEmail && (
                            <span className="ml-2 font-notosans text-xs text-black">
                              ({matchedPayment.customerEmail})
                            </span>
                          )}
                        </dd>
                      </div>
                    )}
                    {matchedPayment.stripePaymentIntentId && (
                      <div className="sm:col-span-2 p-3 rounded-md bg-slate-50 border border-slate-200">
                        <dt className="text-xs font-bold text-black">決済取引ID</dt>
                        <dd className="mt-1 font-notosans text-xs text-black break-all">
                          {matchedPayment.stripePaymentIntentId}
                        </dd>
                      </div>
                    )}
                  </dl>
                </div>
              )}

              {/* Submitted Answers */}
              <div className="bg-white border-b sm:border border-gray-200 rounded-none sm:rounded-lg shadow-none sm:shadow-sm p-4 sm:p-6 space-y-4">
                <div className="pb-3 border-b border-gray-200 flex items-center justify-between gap-2">
                  <h3 className="text-base font-bold text-black">ご回答内容</h3>
                  <span className="text-xs font-bold text-black tabular-nums">
                    全 {result.survey.questions.length} 項目
                  </span>
                </div>

                {result.survey.questions.length === 0 ? (
                  <p className="text-sm text-black">このフォームには回答設問がありません。</p>
                ) : (
                  <div className="divide-y divide-gray-200">
                    {result.survey.questions.map((q, idx) => {
                      const cType = toCanonicalType(q.type);
                      const val = result.response.answers[q.id];
                      const formatted = formatAnswerDisplay(q, val) || '—';

                      return (
                        <div key={q.id} className="py-3.5 first:pt-0 last:pb-0 space-y-1.5">
                          <div className="text-xs font-bold text-black">
                            質問 {idx + 1}. {q.label}
                          </div>

                          {cType === 'file_upload' && Array.isArray(val) ? (
                            val.length === 0 ? (
                              <div className="text-sm text-black">—</div>
                            ) : (
                              <div className="flex flex-wrap gap-2 pt-1">
                                {(val as UploadedFileItem[]).map((f, fIdx) => (
                                  <VerifiedUploadedFileChip key={fIdx} file={f} token={token} />
                                ))}
                              </div>
                            )
                          ) : cType === 'signature' && isSafeSignatureValue(val) ? (
                            <div className="pt-1 space-y-1.5">
                              <button
                                type="button"
                                onClick={() =>
                                  setEnlargedSignature({
                                    label: q.label,
                                    imageDataUrl: val.imageDataUrl,
                                  })
                                }
                                className="inline-block bg-white border border-slate-300 rounded-md p-2 hover:border-[#005aa0] cursor-pointer"
                                title="署名を拡大表示"
                              >
                                <img
                                  src={val.imageDataUrl}
                                  alt={`${q.label} の署名`}
                                  className="h-16 w-auto object-contain"
                                />
                              </button>
                              <div className="text-xs font-semibold text-black">
                                {val.mode === 'type'
                                  ? `文字入力${val.typedText ? `: ${val.typedText}` : ''}`
                                  : '手書き署名'}
                              </div>
                            </div>
                          ) : (
                            <div className="text-[15px] font-semibold text-black whitespace-pre-wrap break-words [overflow-wrap:anywhere]">
                              {formatted}
                            </div>
                          )}
                        </div>
                      );
                    })}
                  </div>
                )}
              </div>
            </div>
          )}
        </section>
      </div>

      {enlargedSignature && (
        <div
          className="fixed inset-0 z-50 bg-black/75 p-4 flex items-center justify-center"
          onClick={() => setEnlargedSignature(null)}
          role="dialog"
          aria-modal="true"
          aria-label={`${enlargedSignature.label} の拡大署名`}
        >
          <div
            className="w-full max-w-2xl bg-white rounded-lg p-4 space-y-3"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-center justify-between gap-3">
              <span className="text-sm font-bold text-black truncate">
                {enlargedSignature.label}
              </span>
              <button
                type="button"
                onClick={() => setEnlargedSignature(null)}
                className="min-h-[36px] px-3 text-xs font-bold text-black bg-slate-100 rounded-md hover:bg-slate-200 cursor-pointer"
              >
                閉じる
              </button>
            </div>
            <div className="border border-slate-200 rounded-md p-4 bg-white">
              <img
                src={enlargedSignature.imageDataUrl}
                alt={`${enlargedSignature.label} の署名`}
                className="w-full max-h-[65dvh] object-contain"
              />
            </div>
          </div>
        </div>
      )}
    </main>
  );
}
