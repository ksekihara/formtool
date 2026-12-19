import { type ChangeEvent, type FormEvent, useCallback, useEffect, useRef, useState } from 'react';
import { AnimatePresence, motion } from 'motion/react';
import jsQR from 'jsqr';
import {
  ArrowLeft,
  BarChart2,
  Camera,
  CheckCircle2,
  Download,
  ExternalLink,
  File as FileIcon,
  FileDown,
  History,
  Image as ImageIcon,
  Loader2,
  PenTool,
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
  ReceiptIssuerInfo,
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

type VerifyScreenMode = 'scanner' | 'result';

const EASE_OUT_EXPO: [number, number, number, number] = [0.16, 1, 0.3, 1];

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
    case 'survey_id':
      return '集計レポートQR';
    case 'survey_slug':
      return 'フォームURL';
    case 'reference_file_id':
      return '参照資料・契約書QR';
    case 'uploaded_file_id':
      return '提出ファイルQR';
    default:
      return '受付控えQR';
  }
}

function getHistoryItemKey(item: QrVerificationResult): string {
  if (item.targetType === 'report') {
    return `report:${item.analytics.survey.id}`;
  }
  if (item.targetType === 'document') {
    return `document:${item.document.id}`;
  }
  return `resp:${item.response.id}`;
}

function getHistoryItemTitle(item: QrVerificationResult): string {
  if (item.targetType === 'report') {
    return item.analytics.survey.title;
  }
  if (item.targetType === 'document') {
    return item.document.fileName || item.survey.title;
  }
  return item.survey.title;
}

function getHistoryItemTimestamp(item: QrVerificationResult): string {
  if (item.targetType === 'report') {
    return item.analytics.lastSubmittedAt
      ? formatJaDateTime(item.analytics.lastSubmittedAt)
      : '回答なし';
  }
  if (item.targetType === 'document') {
    return item.document.uploadedAt ? formatJaDateTime(item.document.uploadedAt) : '—';
  }
  return formatJaDateTime(item.response.submittedAt);
}

function formatPaymentStatusMeta(payment: ResponsePaymentSummary): {
  label: string;
  textClass: string;
  bgClass: string;
} {
  switch (payment.status) {
    case 'paid':
      return {
        label: 'お支払い完了',
        textClass: 'text-emerald-800',
        bgClass: 'bg-emerald-50 border-emerald-200',
      };
    case 'pending':
      return {
        label: '決済待ち',
        textClass: 'text-amber-800',
        bgClass: 'bg-amber-50 border-amber-200',
      };
    case 'cancelled':
      return {
        label: 'キャンセル',
        textClass: 'text-black',
        bgClass: 'bg-slate-100 border-slate-300',
      };
    case 'refunded':
      return {
        label: '返金済み',
        textClass: 'text-black',
        bgClass: 'bg-slate-100 border-slate-300',
      };
    default:
      return {
        label: '未完了',
        textClass: 'text-red-800',
        bgClass: 'bg-red-50 border-red-200',
      };
  }
}

async function extractVerificationCodeFromPdfFile(file: File): Promise<string | null> {
  const buf = await file.arrayBuffer();
  const bytes = new Uint8Array(buf);

  try {
    const { PDFDocument } = await import('pdf-lib');
    const doc = await PDFDocument.load(bytes, { ignoreEncryption: true });
    const keywordsRaw = doc.getKeywords() || '';
    const kwMatch = keywordsRaw.match(/kikuform-qr:([^\s,;]+)/i);
    if (kwMatch?.[1]) {
      return kwMatch[1].trim();
    }

    const subject = (doc.getSubject() || '').trim();
    if (
      /^(KF-[A-Z0-9-]+|pi_[A-Za-z0-9_]+|[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})$/i.test(
        subject
      )
    ) {
      return subject;
    }

    const title = (doc.getTitle() || '').trim();
    const titleReceipt = title.match(/\b(KF-\d{8}-[A-Z0-9]+)\b/i);
    if (titleReceipt?.[1]) {
      return titleReceipt[1];
    }
  } catch {
    // Continue to raw text/filename extraction if pdf-lib metadata is unavailable
  }

  try {
    const rawAscii = new TextDecoder('latin1').decode(bytes);
    const metaMatch = rawAscii.match(/kikuform-qr:([A-Za-z0-9_-]{6,120})/);
    if (metaMatch?.[1]) {
      return metaMatch[1].trim();
    }
    const receiptMatch = rawAscii.match(/\b(KF-\d{8}-[A-Za-z0-9]+)\b/);
    if (receiptMatch?.[1]) {
      return receiptMatch[1];
    }
    const uuidMatch = rawAscii.match(
      /\b([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})\b/i
    );
    if (uuidMatch?.[1]) {
      return uuidMatch[1];
    }
  } catch {
    // Ignore decode failure
  }

  const fname = file.name.trim();
  const fileReceiptMatch = fname.match(/^receipt-(KF-[A-Za-z0-9-]+)\.pdf$/i);
  if (fileReceiptMatch?.[1]) return fileReceiptMatch[1];

  const fileRespMatch = fname.match(/-response-([a-f0-9]{8,36})\.pdf$/i);
  if (fileRespMatch?.[1]) return fileRespMatch[1];

  const fileReportMatch = fname.match(/^([a-z0-9][a-z0-9-_]{1,62})-analytics\.pdf$/i);
  if (fileReportMatch?.[1]) return fileReportMatch[1];

  return null;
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
      <div className="inline-flex items-center gap-3 p-2.5 rounded-md border border-gray-200 bg-white max-w-full">
        {isImage && thumbUrl && !previewError ? (
          <button
            type="button"
            onClick={() => setPreviewOpen(true)}
            className="w-12 h-12 rounded overflow-hidden border border-gray-200 bg-white shrink-0 cursor-pointer"
            title="画像を拡大表示"
          >
            <img
              src={thumbUrl}
              alt={file.name}
              referrerPolicy="no-referrer"
              className="w-full h-full object-cover"
            />
          </button>
        ) : (
          <div className="w-12 h-12 rounded border border-gray-200 bg-slate-50 flex items-center justify-center shrink-0">
            {isImage ? (
              <ImageIcon className="w-5 h-5 text-[#005aa0]" aria-hidden="true" />
            ) : (
              <FileIcon className="w-5 h-5 text-black" aria-hidden="true" />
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
          className="min-h-[40px] px-3 inline-flex items-center gap-1.5 text-xs font-bold text-[#005aa0] bg-[#f0f7ff] border border-[#cce3f8] rounded-md hover:bg-[#e1effd] cursor-pointer disabled:opacity-60 shrink-0 whitespace-nowrap"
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
              referrerPolicy="no-referrer"
              className="max-h-[78dvh] w-auto mx-auto object-contain rounded"
            />
          </div>
        </div>
      )}
    </>
  );
}

export function QrVerifyPage({ token, initialCode, onNavigate }: QrVerifyPageProps) {
  const [screenMode, setScreenMode] = useState<VerifyScreenMode>(() =>
    initialCode && initialCode.trim() ? 'result' : 'scanner'
  );
  const [codeInput, setCodeInput] = useState(initialCode ?? '');
  const [verifying, setVerifying] = useState(false);
  const [verifyError, setVerifyError] = useState<string | null>(null);
  const [result, setResult] = useState<QrVerificationResult | null>(null);
  const [history, setHistory] = useState<QrVerificationResult[]>([]);

  const [cameraActive, setCameraActive] = useState(false);
  const [cameraStarting, setCameraStarting] = useState(false);
  const [facingMode, setFacingMode] = useState<'environment' | 'user'>('environment');
  const [cameraError, setCameraError] = useState<string | null>(null);
  const [fileScanBusy, setFileScanBusy] = useState(false);
  const [fileScanNotice, setFileScanNotice] = useState<string | null>(null);

  const [generatingPdfKey, setGeneratingPdfKey] = useState<string | null>(null);
  const [pdfError, setPdfError] = useState<string | null>(null);
  const [copyBlobUrl, setCopyBlobUrl] = useState<string | null>(null);
  const [receiptBlobUrl, setReceiptBlobUrl] = useState<string | null>(null);
  const [reportBlobUrl, setReportBlobUrl] = useState<string | null>(null);
  const [documentBlobUrl, setDocumentBlobUrl] = useState<string | null>(null);
  const [documentOpening, setDocumentOpening] = useState(false);
  const [documentOpenError, setDocumentOpenError] = useState<string | null>(null);
  const [sealIssuer, setSealIssuer] = useState<ReceiptIssuerInfo | null>(null);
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

  useEffect(() => {
    if (cameraActive && screenMode === 'scanner' && videoRef.current && streamRef.current) {
      if (videoRef.current.srcObject !== streamRef.current) {
        videoRef.current.srcObject = streamRef.current;
        void videoRef.current.play().catch(() => undefined);
      }
    }
  }, [cameraActive, screenMode]);

  useEffect(() => {
    let cancelled = false;
    api
      .getSealSettings(token)
      .then((res) => {
        if (!cancelled) {
          setSealIssuer(res.settings.issuer);
        }
      })
      .catch(() => undefined);
    return () => {
      cancelled = true;
    };
  }, [token]);

  useEffect(() => {
    if (!result) {
      setCopyBlobUrl(null);
      setReceiptBlobUrl(null);
      setReportBlobUrl(null);
      setDocumentBlobUrl(null);
      setDocumentOpenError(null);
      return;
    }

    let cancelled = false;
    let builtCopyUrl: string | null = null;
    let builtReceiptUrl: string | null = null;
    let builtReportUrl: string | null = null;
    let builtDocumentUrl: string | null = null;

    setCopyBlobUrl(null);
    setReceiptBlobUrl(null);
    setReportBlobUrl(null);
    setDocumentBlobUrl(null);
    setDocumentOpenError(null);

    void (async () => {
      try {
        if (result.targetType === 'document') {
          if (result.document.fileUrl) {
            const docUrl = await api.fetchUploadedFileBlobUrl(
              token,
              `${result.document.fileUrl}?inline=1`
            );
            if (cancelled) {
              URL.revokeObjectURL(docUrl);
            } else {
              builtDocumentUrl = docUrl;
              setDocumentBlobUrl(docUrl);
            }
          }
          return;
        }

        const {
          buildAnalyticsSummaryPdfBlobUrl,
          buildResponseCopyPdfBlobUrl,
          buildReceiptPdfBlobUrl,
        } = await import('../lib/pdfExport');

        if (result.targetType === 'report') {
          const reportUrl = await buildAnalyticsSummaryPdfBlobUrl(result.analytics);
          if (cancelled) {
            URL.revokeObjectURL(reportUrl);
          } else {
            builtReportUrl = reportUrl;
            setReportBlobUrl(reportUrl);
          }
          return;
        }

        const resolvedIssuer = sealIssuer ?? result.response.payment?.issuer ?? undefined;

        const copyUrl = await buildResponseCopyPdfBlobUrl({
          survey: result.survey,
          response: result.response,
          payment: result.response.payment,
          issuer: resolvedIssuer,
          referenceFiles: result.survey.referenceFiles,
        });
        if (cancelled) {
          URL.revokeObjectURL(copyUrl);
        } else {
          builtCopyUrl = copyUrl;
          setCopyBlobUrl(copyUrl);
        }

        const pay = result.response.payment;
        if (pay?.status === 'paid' && result.survey.payment?.issueReceipt !== false) {
          const receiptUrl = await buildReceiptPdfBlobUrl({
            surveyTitle: result.survey.title,
            responseId: result.response.id,
            submittedAt: result.response.submittedAt,
            payment: pay,
            issuer: sealIssuer ?? pay.issuer,
          });
          if (cancelled) {
            URL.revokeObjectURL(receiptUrl);
          } else {
            builtReceiptUrl = receiptUrl;
            setReceiptBlobUrl(receiptUrl);
          }
        }
      } catch {
        // Ignore background pre-build error; explicit click handler reports errors if needed
      }
    })();

    return () => {
      cancelled = true;
      if (builtCopyUrl) URL.revokeObjectURL(builtCopyUrl);
      if (builtReceiptUrl) URL.revokeObjectURL(builtReceiptUrl);
      if (builtReportUrl) URL.revokeObjectURL(builtReportUrl);
      if (builtDocumentUrl) URL.revokeObjectURL(builtDocumentUrl);
    };
  }, [result, sealIssuer, token]);

  const handleVerifyCode = useCallback(
    async (rawCode: string) => {
      const trimmed = rawCode.trim();
      if (!trimmed) {
        setVerifyError('照合するQRコードまたは番号を入力してください。');
        return;
      }
      if (verifyingRef.current) return;
      verifyingRef.current = true;
      stopCamera();
      setVerifying(true);
      setVerifyError(null);
      setPdfError(null);
      setFileScanNotice(null);
      setCodeInput(trimmed);
      setScreenMode('result');
      if (typeof window !== 'undefined') {
        window.scrollTo({ top: 0, behavior: 'smooth' });
      }

      try {
        const res = await api.verifyQrCode(token, trimmed);
        setResult(res);
        setHistory((prev) => {
          const nextKey = getHistoryItemKey(res);
          const filtered = prev.filter((item) => getHistoryItemKey(item) !== nextKey);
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
    [stopCamera, token]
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
      setFileScanNotice(null);

      if (
        typeof navigator === 'undefined' ||
        !navigator.mediaDevices ||
        typeof navigator.mediaDevices.getUserMedia !== 'function'
      ) {
        setCameraError(
          'このブラウザまたは接続環境ではカメラ機能を利用できません。画像・PDFファイルからの読み取りまたは番号入力をご利用ください。'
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
            ? 'カメラへのアクセスが拒否されました。ブラウザのカメラ許可設定をご確認いただくか、画像・PDFファイルから読み取ってください。'
            : 'カメラを起動できませんでした。他のアプリがカメラを使用していないかご確認ください。';
        setCameraError(message);
      }
    },
    [facingMode, stopCamera]
  );

  useEffect(() => {
    if (!cameraActive || screenMode !== 'scanner') return;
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
  }, [cameraActive, screenMode, handleVerifyCode]);

  const handleReturnToScanner = useCallback(
    (autoStartCamera = false) => {
      setVerifyError(null);
      setPdfError(null);
      setScreenMode('scanner');
      if (typeof window !== 'undefined') {
        window.scrollTo({ top: 0, behavior: 'smooth' });
      }
      if (autoStartCamera) {
        window.setTimeout(() => {
          void startCamera(facingMode);
        }, 220);
      }
    },
    [facingMode, startCamera]
  );

  const handleOpenHistoryItem = (item: QrVerificationResult) => {
    stopCamera();
    setVerifyError(null);
    setPdfError(null);
    setCodeInput(item.matchedCode);
    setResult(item);
    setScreenMode('result');
    if (typeof window !== 'undefined') {
      window.scrollTo({ top: 0, behavior: 'smooth' });
    }
  };

  const handleSwitchCamera = () => {
    const nextFacing = facingMode === 'environment' ? 'user' : 'environment';
    setFacingMode(nextFacing);
    void startCamera(nextFacing);
  };

  const handleFileSelected = async (e: ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;

    setFileScanBusy(true);
    setFileScanNotice(null);
    setVerifyError(null);

    const isPdf =
      file.type === 'application/pdf' || file.name.toLowerCase().endsWith('.pdf');

    if (isPdf) {
      try {
        const extractedCode = await extractVerificationCodeFromPdfFile(file);
        if (!extractedCode) {
          setFileScanNotice(
            'このPDFファイルから照合コードを検出できませんでした。PDF画面を開いてカメラまたはスクリーンショット画像からQRコードを読み取ってください。'
          );
          return;
        }
        await handleVerifyCode(extractedCode);
      } catch (err) {
        setFileScanNotice(
          err instanceof Error ? err.message : 'PDFファイルの解析に失敗しました。'
        );
      } finally {
        setFileScanBusy(false);
      }
      return;
    }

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
        setFileScanNotice(
          '画像からQRコードを検出できませんでした。QRコード部分が鮮明に写っている画像をお選びください。'
        );
        return;
      }

      await handleVerifyCode(decodedText);
    } catch (err) {
      setFileScanNotice(
        err instanceof Error ? err.message : '画像の解析に失敗しました。'
      );
    } finally {
      URL.revokeObjectURL(objectUrl);
      setFileScanBusy(false);
    }
  };

  const handleManualSubmit = (e: FormEvent) => {
    e.preventDefault();
    void handleVerifyCode(codeInput);
  };

  const handleDownloadResponseCopy = async () => {
    if (!result || result.targetType !== 'response') return;
    const key = `copy:${result.response.id}`;
    setGeneratingPdfKey(key);
    setPdfError(null);
    try {
      const { downloadResponseCopyPdf } = await import('../lib/pdfExport');
      await downloadResponseCopyPdf({
        survey: result.survey,
        response: result.response,
        payment: result.response.payment,
        issuer: sealIssuer ?? result.response.payment?.issuer,
        referenceFiles: result.survey.referenceFiles,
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
    if (!result || result.targetType !== 'response' || !result.response.payment) return;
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
        issuer: sealIssuer ?? payment.issuer,
      });
    } catch (err) {
      setPdfError(
        err instanceof Error ? err.message : '領収書PDFの出力に失敗しました。'
      );
    } finally {
      setGeneratingPdfKey(null);
    }
  };

  const handleDownloadReportPdf = async () => {
    if (!result || result.targetType !== 'report') return;
    const key = `report:${result.analytics.survey.id}`;
    setGeneratingPdfKey(key);
    setPdfError(null);
    try {
      const { downloadAnalyticsSummaryPdf } = await import('../lib/pdfExport');
      await downloadAnalyticsSummaryPdf(result.analytics);
    } catch (err) {
      setPdfError(
        err instanceof Error ? err.message : '集計PDFの出力に失敗しました。'
      );
    } finally {
      setGeneratingPdfKey(null);
    }
  };

  const handleOpenVerifiedDocument = async () => {
    if (!result || result.targetType !== 'document' || !result.document.fileUrl) return;
    setDocumentOpening(true);
    setDocumentOpenError(null);
    try {
      const url = await api.fetchUploadedFileBlobUrl(
        token,
        `${result.document.fileUrl}?inline=1`
      );
      const a = document.createElement('a');
      a.href = url;
      a.target = '_blank';
      a.rel = 'noopener noreferrer';
      document.body.appendChild(a);
      a.click();
      a.remove();
      setTimeout(() => URL.revokeObjectURL(url), 10 * 60 * 1000);
    } catch (err) {
      setDocumentOpenError(
        err instanceof Error ? err.message : '書類の読み込みに失敗しました。'
      );
    } finally {
      setDocumentOpening(false);
    }
  };

  const handleOpenResponseSignedPdf = async (
    surveyId: string,
    responseId: string,
    fileId: string
  ) => {
    const key = `signed:${responseId}:${fileId}`;
    setGeneratingPdfKey(key);
    setPdfError(null);
    try {
      const url = await api.fetchUploadedFileBlobUrl(
        token,
        api.getAdminSignedPdfUrl(surveyId, responseId, fileId)
      );
      const a = document.createElement('a');
      a.href = url;
      a.target = '_blank';
      a.rel = 'noopener noreferrer';
      document.body.appendChild(a);
      a.click();
      a.remove();
      setTimeout(() => URL.revokeObjectURL(url), 10 * 60 * 1000);
    } catch (err) {
      setPdfError(
        err instanceof Error ? err.message : '署名済みPDFの表示に失敗しました。'
      );
    } finally {
      setGeneratingPdfKey(null);
    }
  };

  const matchedPayment =
    result?.targetType === 'response' ? result.response.payment ?? null : null;
  const matchedPaymentMeta = matchedPayment ? formatPaymentStatusMeta(matchedPayment) : null;

  return (
    <main className="max-w-5xl mx-auto px-0 sm:px-6 py-0 sm:py-8 bg-white sm:bg-transparent">
      <AnimatePresence mode="wait" initial={false}>
        {screenMode === 'scanner' ? (
          <motion.div
            key="qr-scanner-screen"
            initial={{ opacity: 0, y: 10 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0, y: -12 }}
            transition={{ duration: 0.2, ease: EASE_OUT_EXPO }}
            className="space-y-0 sm:space-y-6"
          >
            {/* Top Bar */}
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
                <h1 className="mt-1 text-xl sm:text-2xl font-bold text-black flex items-center gap-2.5 [text-wrap:balance]">
                  <QrCode className="w-6 h-6 text-[#005aa0] shrink-0" aria-hidden="true" />
                  <span>PDF・QRコード照合</span>
                </h1>
              </div>

              {result && (
                <button
                  type="button"
                  onClick={() => {
                    stopCamera();
                    setScreenMode('result');
                  }}
                  className="min-h-[44px] px-4 inline-flex items-center justify-center gap-1.5 text-sm font-bold text-[#005aa0] bg-[#f0f7ff] border border-[#cce3f8] rounded-md hover:bg-[#e1effd] cursor-pointer whitespace-nowrap shrink-0"
                >
                  <CheckCircle2 className="w-4 h-4" aria-hidden="true" />
                  <span>直前の照合結果を見る</span>
                </button>
              )}
            </div>

            <div className="max-w-3xl mx-auto space-y-0 sm:space-y-6">
              {/* Camera & File Scanner Card */}
              <section className="bg-white border-b sm:border border-gray-200 rounded-none sm:rounded-lg shadow-none sm:shadow-sm p-4 sm:p-6 space-y-4">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <h2 className="text-base sm:text-lg font-bold text-black">
                    カメラ・画像・PDFで読み取り
                  </h2>
                  <div className="flex items-center gap-2">
                    {cameraActive && (
                      <button
                        type="button"
                        onClick={handleSwitchCamera}
                        className="min-h-[42px] px-3.5 inline-flex items-center gap-1.5 text-xs sm:text-sm font-bold text-black bg-white border border-gray-300 rounded-md hover:bg-gray-50 cursor-pointer whitespace-nowrap"
                      >
                        <SwitchCamera className="w-4 h-4" aria-hidden="true" />
                        <span>カメラ切替</span>
                      </button>
                    )}
                    {cameraActive ? (
                      <button
                        type="button"
                        onClick={stopCamera}
                        className="min-h-[42px] px-3.5 inline-flex items-center gap-1.5 text-xs sm:text-sm font-bold text-red-700 bg-red-50 border border-red-200 rounded-md hover:bg-red-100 cursor-pointer whitespace-nowrap"
                      >
                        <VideoOff className="w-4 h-4" aria-hidden="true" />
                        <span>停止</span>
                      </button>
                    ) : (
                      <button
                        type="button"
                        onClick={() => void startCamera(facingMode)}
                        disabled={cameraStarting}
                        className="min-h-[44px] px-4 inline-flex items-center gap-1.5 text-sm font-bold text-white bg-[#005aa0] rounded-md hover:bg-[#004a80] disabled:opacity-60 cursor-pointer whitespace-nowrap"
                      >
                        {cameraStarting ? (
                          <Loader2 className="w-4 h-4 animate-spin" aria-hidden="true" />
                        ) : (
                          <Camera className="w-4 h-4" aria-hidden="true" />
                        )}
                        <span>{cameraStarting ? '起動中...' : 'カメラ起動'}</span>
                      </button>
                    )}
                  </div>
                </div>

                <div className="relative aspect-[4/3] sm:aspect-[16/10] w-full overflow-hidden rounded-md border border-slate-300 bg-slate-950 flex items-center justify-center">
                  <video
                    ref={videoRef}
                    playsInline
                    muted
                    className={`w-full h-full object-cover ${cameraActive ? 'block' : 'hidden'}`}
                  />
                  <canvas ref={scanCanvasRef} className="hidden" aria-hidden="true" />

                  {cameraActive ? (
                    <div className="pointer-events-none absolute inset-0 flex flex-col items-center justify-center">
                      <div className="w-52 h-52 sm:w-64 sm:h-64 border-2 border-white/90 rounded-md shadow-[0_0_0_9999px_rgba(0,0,0,0.34)]" />
                    </div>
                  ) : (
                    <div className="p-6 text-center space-y-4">
                      <QrCode className="w-12 h-12 text-white/85 mx-auto" aria-hidden="true" />
                      <p className="text-sm sm:text-base font-semibold text-white">
                        領収書・控え・契約書・集計レポートのQRコードを映してください
                      </p>
                      <button
                        type="button"
                        onClick={() => void startCamera(facingMode)}
                        disabled={cameraStarting}
                        className="min-h-[44px] px-5 inline-flex items-center justify-center gap-2 text-sm font-bold text-black bg-white rounded-md hover:bg-slate-100 disabled:opacity-60 cursor-pointer"
                      >
                        <Camera className="w-4 h-4 text-[#005aa0]" aria-hidden="true" />
                        <span>カメラを起動する</span>
                      </button>
                    </div>
                  )}
                </div>

                {cameraError && (
                  <div
                    role="alert"
                    className="p-3.5 rounded-md border border-red-300 bg-red-50 text-sm font-semibold text-red-800"
                  >
                    {cameraError}
                  </div>
                )}

                <div className="pt-1 flex flex-col sm:flex-row gap-2.5">
                  <input
                    ref={fileInputRef}
                    type="file"
                    accept="image/*,application/pdf,.pdf"
                    onChange={(e) => void handleFileSelected(e)}
                    className="hidden"
                  />
                  <button
                    type="button"
                    onClick={() => fileInputRef.current?.click()}
                    disabled={fileScanBusy}
                    className="min-h-[44px] flex-1 px-4 inline-flex items-center justify-center gap-2 text-sm font-bold text-black bg-white border border-gray-300 rounded-md hover:bg-gray-50 disabled:opacity-60 cursor-pointer"
                  >
                    {fileScanBusy ? (
                      <Loader2 className="w-4 h-4 animate-spin" aria-hidden="true" />
                    ) : (
                      <Upload className="w-4 h-4 text-[#005aa0]" aria-hidden="true" />
                    )}
                    <span>{fileScanBusy ? 'ファイルを解析中...' : '画像・PDFファイルから読み取り'}</span>
                  </button>
                </div>

                {fileScanNotice && (
                  <div
                    role="alert"
                    className="p-3.5 rounded-md border border-amber-300 bg-amber-50 text-sm font-semibold text-amber-950"
                  >
                    {fileScanNotice}
                  </div>
                )}
              </section>

              {/* Manual / USB Scanner Input */}
              <form
                onSubmit={handleManualSubmit}
                className="bg-white border-b sm:border border-gray-200 rounded-none sm:rounded-lg shadow-none sm:shadow-sm p-4 sm:p-6 space-y-3"
              >
                <label htmlFor="qr-manual-input" className="block text-base font-bold text-black">
                  番号・管理コードを直接入力して照合
                </label>
                <div className="flex flex-col sm:flex-row gap-2.5">
                  <div className="relative flex-1">
                    <Search
                      className="w-4 h-4 text-black absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none"
                      aria-hidden="true"
                    />
                    <input
                      id="qr-manual-input"
                      type="text"
                      value={codeInput}
                      onChange={(e) => setCodeInput(e.target.value)}
                      placeholder="領収書番号（KF-...）・受付番号・管理番号・スラッグ"
                      className="glass-input w-full h-11 sm:h-12 pl-10 pr-3.5 rounded-md text-sm font-notosans text-black placeholder:text-gray-500"
                    />
                  </div>
                  <button
                    type="submit"
                    disabled={verifying}
                    className="min-h-[44px] sm:min-h-[48px] px-6 inline-flex items-center justify-center gap-1.5 text-sm font-bold text-white bg-[#005aa0] rounded-md hover:bg-[#004a80] disabled:opacity-60 cursor-pointer shrink-0 whitespace-nowrap"
                  >
                    <Search className="w-4 h-4" aria-hidden="true" />
                    <span>照合する</span>
                  </button>
                </div>
              </form>

              {/* Session Verification History */}
              {history.length > 0 && (
                <section className="bg-white border-b sm:border border-gray-200 rounded-none sm:rounded-lg shadow-none sm:shadow-sm p-4 sm:p-6 space-y-3">
                  <h2 className="text-base font-bold text-black flex items-center gap-2">
                    <History className="w-4 h-4 text-[#005aa0]" aria-hidden="true" />
                    <span>今回の照合履歴（{history.length}件）</span>
                  </h2>
                  <div className="divide-y divide-gray-200 border border-gray-200 rounded-md overflow-hidden">
                    {history.map((item) => (
                      <button
                        key={getHistoryItemKey(item)}
                        type="button"
                        onClick={() => handleOpenHistoryItem(item)}
                        className="w-full px-4 py-3 text-left bg-white hover:bg-slate-50 transition-colors cursor-pointer"
                      >
                        <div className="flex items-center justify-between gap-3">
                          <span className="text-sm font-bold text-black truncate">
                            {getHistoryItemTitle(item)}
                          </span>
                          <span className="text-xs font-bold text-[#005aa0] shrink-0">
                            {formatMatchedByLabel(item.matchedBy)}
                          </span>
                        </div>
                        <div className="mt-1 flex flex-wrap items-center justify-between gap-2 text-xs text-black font-notosans">
                          <span className="truncate">{item.matchedCode}</span>
                          <span className="shrink-0 tabular-nums">
                            {getHistoryItemTimestamp(item)}
                          </span>
                        </div>
                      </button>
                    ))}
                  </div>
                </section>
              )}
            </div>
          </motion.div>
        ) : (
          <motion.div
            key="qr-result-screen"
            initial={{ opacity: 0, y: 14 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0, y: -10 }}
            transition={{ duration: 0.22, ease: EASE_OUT_EXPO }}
            className="space-y-0 sm:space-y-6"
          >
            {/* Result Screen Top Bar */}
            <div className="px-4 pt-4 sm:px-0 sm:pt-0 flex flex-wrap items-center justify-between gap-3 pb-4 sm:pb-5 border-b border-gray-200">
              <button
                type="button"
                onClick={() => handleReturnToScanner(false)}
                className="min-h-[44px] inline-flex items-center gap-1.5 text-sm font-bold text-black hover:text-[#005aa0] cursor-pointer whitespace-nowrap"
              >
                <ArrowLeft className="w-4 h-4" aria-hidden="true" />
                <span>読み取り画面へ戻る</span>
              </button>

              <div className="flex flex-wrap items-center gap-2">
                <button
                  type="button"
                  onClick={() => onNavigate('/admin')}
                  className="min-h-[44px] px-3.5 inline-flex items-center justify-center text-sm font-semibold text-black bg-white border border-gray-300 rounded-md hover:bg-gray-50 cursor-pointer whitespace-nowrap"
                >
                  管理一覧へ
                </button>
                <button
                  type="button"
                  onClick={() => handleReturnToScanner(true)}
                  className="min-h-[44px] px-4 inline-flex items-center justify-center gap-1.5 text-sm font-bold text-white bg-[#005aa0] rounded-md hover:bg-[#004a80] cursor-pointer whitespace-nowrap"
                >
                  <Camera className="w-4 h-4" aria-hidden="true" />
                  <span>次のQRを読み取る</span>
                </button>
              </div>
            </div>

            {verifying && (
              <div className="bg-white border-b sm:border border-gray-200 rounded-none sm:rounded-lg shadow-none sm:shadow-sm p-10 sm:p-14 text-center space-y-4">
                <Loader2 className="w-9 h-9 text-[#005aa0] animate-spin mx-auto" aria-hidden="true" />
                <div className="space-y-1">
                  <p className="text-lg font-bold text-black">データを照合しています</p>
                  <p className="text-sm font-notosans text-black break-all">{codeInput}</p>
                </div>
              </div>
            )}

            {!verifying && verifyError && (
              <div
                role="alert"
                className="bg-white border-b sm:border border-red-300 rounded-none sm:rounded-lg shadow-none sm:shadow-sm p-6 sm:p-8 space-y-4"
              >
                <div className="flex items-start gap-3">
                  <XCircle className="w-6 h-6 text-red-700 shrink-0 mt-0.5" aria-hidden="true" />
                  <div className="space-y-1.5 min-w-0">
                    <h1 className="text-lg font-bold text-red-800">照合できませんでした</h1>
                    <p className="text-base font-semibold text-black break-words [overflow-wrap:anywhere]">
                      {verifyError}
                    </p>
                    {codeInput && (
                      <p className="text-sm font-notosans text-black break-all">
                        読み取りコード: {codeInput}
                      </p>
                    )}
                  </div>
                </div>
                <div className="pt-2 flex flex-wrap gap-2.5">
                  <button
                    type="button"
                    onClick={() => handleReturnToScanner(true)}
                    className="min-h-[44px] px-5 inline-flex items-center gap-1.5 text-sm font-bold text-white bg-[#005aa0] rounded-md hover:bg-[#004a80] cursor-pointer"
                  >
                    <RefreshCw className="w-4 h-4" aria-hidden="true" />
                    <span>カメラで再読み取り</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => handleReturnToScanner(false)}
                    className="min-h-[44px] px-4 inline-flex items-center gap-1.5 text-sm font-bold text-black bg-white border border-gray-300 rounded-md hover:bg-gray-50 cursor-pointer"
                  >
                    <span>番号を修正して入力</span>
                  </button>
                </div>
              </div>
            )}

            {!verifying && !verifyError && result && result.targetType === 'response' && (
              <div className="space-y-0 sm:space-y-6">
                {/* Main Response Verification Summary Card */}
                <section className="bg-white border-b sm:border border-gray-200 rounded-none sm:rounded-lg shadow-none sm:shadow-sm overflow-hidden">
                  <div className="px-4 sm:px-7 py-3.5 bg-emerald-50 border-b border-emerald-200 flex flex-wrap items-center justify-between gap-3">
                    <div className="flex items-center gap-2.5 min-w-0">
                      <CheckCircle2
                        className="w-5 h-5 text-emerald-700 shrink-0"
                        aria-hidden="true"
                      />
                      <span className="text-base sm:text-lg font-bold text-emerald-900">
                        照合完了（正規データ）
                      </span>
                    </div>
                    <div className="flex flex-wrap items-center gap-2 text-sm text-black">
                      <span className="font-bold text-emerald-900">
                        {formatMatchedByLabel(result.matchedBy)}
                      </span>
                      <span aria-hidden="true">·</span>
                      <span className="font-notosans font-bold break-all">{result.matchedCode}</span>
                    </div>
                  </div>

                  <div className="p-4 sm:p-7 space-y-5">
                    <div className="flex flex-col lg:flex-row lg:items-start justify-between gap-4">
                      <div className="min-w-0 space-y-2">
                        <div className="flex flex-wrap items-center gap-x-2.5 gap-y-1 text-sm font-bold text-[#005aa0]">
                          <span>
                            {result.survey.formMode === 'payment_only'
                              ? '決済専用フォーム'
                              : 'アンケートフォーム'}
                          </span>
                          <span aria-hidden="true" className="text-black">·</span>
                          <span className="text-black tabular-nums">
                            受付日時 {formatJaDateTime(result.response.submittedAt)}
                          </span>
                        </div>
                        <h1 className="text-xl sm:text-2xl font-bold text-black break-words [overflow-wrap:anywhere] [text-wrap:balance]">
                          {result.survey.title}
                        </h1>
                        <div className="text-sm text-black font-notosans break-all">
                          受付番号: {result.response.id}
                        </div>
                      </div>

                      <div className="flex flex-wrap items-center gap-2.5 w-full lg:w-auto lg:shrink-0">
                        {copyBlobUrl ? (
                          <a
                            href={copyBlobUrl}
                            target="_blank"
                            rel="noopener noreferrer"
                            className="min-h-[44px] px-4 inline-flex items-center justify-center gap-1.5 text-sm font-bold text-black bg-white border border-gray-300 rounded-md hover:bg-gray-50 whitespace-nowrap"
                          >
                            <FileDown className="w-4 h-4 text-[#005aa0]" aria-hidden="true" />
                            <span>回答控えPDF</span>
                          </a>
                        ) : (
                          <button
                            type="button"
                            onClick={() => void handleDownloadResponseCopy()}
                            disabled={generatingPdfKey === `copy:${result.response.id}`}
                            className="min-h-[44px] px-4 inline-flex items-center justify-center gap-1.5 text-sm font-bold text-black bg-white border border-gray-300 rounded-md hover:bg-gray-50 disabled:opacity-60 cursor-pointer whitespace-nowrap"
                          >
                            {generatingPdfKey === `copy:${result.response.id}` ? (
                              <Loader2 className="w-4 h-4 animate-spin" aria-hidden="true" />
                            ) : (
                              <FileDown className="w-4 h-4 text-[#005aa0]" aria-hidden="true" />
                            )}
                            <span>回答控えPDF</span>
                          </button>
                        )}

                        {(result.response.signedDocuments ?? []).map((doc) => {
                          const signedKey = `signed:${result.response.id}:${doc.fileId}`;
                          const signedBusy = generatingPdfKey === signedKey;
                          return (
                            <button
                              key={doc.fileId}
                              type="button"
                              onClick={() =>
                                void handleOpenResponseSignedPdf(
                                  result.survey.id,
                                  result.response.id,
                                  doc.fileId
                                )
                              }
                              disabled={signedBusy}
                              className="min-h-[44px] max-w-full min-w-0 px-4 inline-flex items-center justify-center gap-1.5 text-sm font-bold text-[#005aa0] bg-[#f0f7ff] border border-[#cce3f8] rounded-md hover:bg-[#e1effd] disabled:opacity-60 cursor-pointer"
                            >
                              {signedBusy ? (
                                <Loader2 className="w-4 h-4 animate-spin shrink-0" aria-hidden="true" />
                              ) : (
                                <PenTool className="w-4 h-4 shrink-0" aria-hidden="true" />
                              )}
                              <span className="truncate">署名済みPDF: {doc.fileName}</span>
                            </button>
                          );
                        })}

                        {matchedPayment?.status === 'paid' &&
                          result.survey.payment?.issueReceipt !== false &&
                          (receiptBlobUrl ? (
                            <a
                              href={receiptBlobUrl}
                              target="_blank"
                              rel="noopener noreferrer"
                              className="min-h-[44px] px-4 inline-flex items-center justify-center gap-1.5 text-sm font-bold text-emerald-900 bg-emerald-50 border border-emerald-300 rounded-md hover:bg-emerald-100 whitespace-nowrap"
                            >
                              <Receipt className="w-4 h-4" aria-hidden="true" />
                              <span>領収書PDF</span>
                            </a>
                          ) : (
                            <button
                              type="button"
                              onClick={() => void handleDownloadReceipt()}
                              disabled={generatingPdfKey === `receipt:${result.response.id}`}
                              className="min-h-[44px] px-4 inline-flex items-center justify-center gap-1.5 text-sm font-bold text-emerald-900 bg-emerald-50 border border-emerald-300 rounded-md hover:bg-emerald-100 disabled:opacity-60 cursor-pointer whitespace-nowrap"
                            >
                              {generatingPdfKey === `receipt:${result.response.id}` ? (
                                <Loader2 className="w-4 h-4 animate-spin" aria-hidden="true" />
                              ) : (
                                <Receipt className="w-4 h-4" aria-hidden="true" />
                              )}
                              <span>領収書PDF</span>
                            </button>
                          ))}

                        <button
                          type="button"
                          onClick={() => onNavigate(`/admin/surveys/${result.survey.id}/results`)}
                          className="min-h-[44px] px-4 inline-flex items-center justify-center gap-1.5 text-sm font-bold text-[#005aa0] bg-[#f0f7ff] border border-[#cce3f8] rounded-md hover:bg-[#e1effd] cursor-pointer whitespace-nowrap"
                        >
                          <ExternalLink className="w-4 h-4" aria-hidden="true" />
                          <span>集計・回答一覧</span>
                        </button>
                      </div>
                    </div>

                    {pdfError && (
                      <div
                        role="alert"
                        className="p-3.5 rounded-md border border-red-300 bg-red-50 text-sm font-semibold text-red-800"
                      >
                        {pdfError}
                      </div>
                    )}
                  </div>
                </section>

                {/* Payment & Receipt Section */}
                {matchedPayment && matchedPaymentMeta && (
                  <section className="bg-white border-b sm:border border-gray-200 rounded-none sm:rounded-lg shadow-none sm:shadow-sm p-4 sm:p-7 space-y-5">
                    <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 pb-4 border-b border-gray-200">
                      <div className="flex items-center gap-2.5">
                        <Receipt className="w-5 h-5 text-[#005aa0] shrink-0" aria-hidden="true" />
                        <h2 className="text-lg font-bold text-black">決済・領収書情報</h2>
                      </div>
                      <div className="flex flex-wrap items-baseline gap-3">
                        <span
                          className={`px-3 py-1 text-xs font-bold border rounded ${matchedPaymentMeta.bgClass} ${matchedPaymentMeta.textClass}`}
                        >
                          {matchedPaymentMeta.label}
                        </span>
                        <span className="text-2xl sm:text-3xl font-bold text-black tabular-nums">
                          {formatCurrencyAmount(matchedPayment.amount, matchedPayment.currency)}
                        </span>
                      </div>
                    </div>

                    <dl className="grid grid-cols-1 sm:grid-cols-2 gap-x-8 gap-y-4 text-sm">
                      <div className="pb-3 border-b border-gray-200">
                        <dt className="text-xs font-bold text-black">領収書番号</dt>
                        <dd className="mt-1 text-base font-notosans font-bold text-black break-all">
                          {matchedPayment.receiptNumber}
                        </dd>
                      </div>
                      <div className="pb-3 border-b border-gray-200">
                        <dt className="text-xs font-bold text-black">決済完了日時</dt>
                        <dd className="mt-1 text-base font-semibold text-black tabular-nums">
                          {matchedPayment.paidAt ? formatJaDateTime(matchedPayment.paidAt) : '—'}
                        </dd>
                      </div>
                      <div className="pb-3 border-b border-gray-200">
                        <dt className="text-xs font-bold text-black">品目・但し書き</dt>
                        <dd className="mt-1 text-base font-semibold text-black break-words [overflow-wrap:anywhere]">
                          {matchedPayment.itemName || result.survey.title}
                        </dd>
                      </div>
                      <div className="pb-3 border-b border-gray-200">
                        <dt className="text-xs font-bold text-black">宛名・連絡先メール</dt>
                        <dd className="mt-1 text-base font-semibold text-black break-words [overflow-wrap:anywhere]">
                          {matchedPayment.customerName || '—'}
                          {matchedPayment.customerEmail && (
                            <span className="block sm:inline sm:ml-2 font-notosans text-sm text-black">
                              {matchedPayment.customerEmail}
                            </span>
                          )}
                        </dd>
                      </div>
                      {matchedPayment.stripePaymentIntentId && (
                        <div className="sm:col-span-2 pb-1">
                          <dt className="text-xs font-bold text-black">決済取引ID</dt>
                          <dd className="mt-1 font-notosans text-sm text-black break-all">
                            {matchedPayment.stripePaymentIntentId}
                          </dd>
                        </div>
                      )}
                    </dl>
                  </section>
                )}

                {/* Submitted Answers Section */}
                <section className="bg-white border-b sm:border border-gray-200 rounded-none sm:rounded-lg shadow-none sm:shadow-sm p-4 sm:p-7 space-y-4">
                  <div className="pb-4 border-b border-gray-200 flex items-center justify-between gap-2">
                    <h2 className="text-lg font-bold text-black">ご回答内容</h2>
                    <span className="text-sm font-bold text-black tabular-nums">
                      全 {result.survey.questions.length} 項目
                    </span>
                  </div>

                  {result.survey.questions.length === 0 ? (
                    <p className="text-base text-black py-2">
                      このフォームには回答設問がありません。
                    </p>
                  ) : (
                    <dl className="divide-y divide-gray-200">
                      {result.survey.questions.map((q, idx) => {
                        const cType = toCanonicalType(q.type);
                        const val = result.response.answers[q.id];
                        const formatted = formatAnswerDisplay(q, val) || '—';

                        return (
                          <div
                            key={q.id}
                            className="py-4 sm:py-5 first:pt-1 last:pb-1 grid grid-cols-1 sm:grid-cols-12 gap-1.5 sm:gap-6 items-start"
                          >
                            <dt className="sm:col-span-4 text-sm font-bold text-black leading-relaxed">
                              <span className="tabular-nums mr-1.5">{idx + 1}.</span>
                              <span>{q.label}</span>
                            </dt>

                            <dd className="sm:col-span-8 min-w-0">
                              {cType === 'file_upload' && Array.isArray(val) ? (
                                val.length === 0 ? (
                                  <div className="text-base text-black">—</div>
                                ) : (
                                  <div className="flex flex-wrap gap-2.5">
                                    {(val as UploadedFileItem[]).map((f, fIdx) => (
                                      <VerifiedUploadedFileChip key={fIdx} file={f} token={token} />
                                    ))}
                                  </div>
                                )
                              ) : cType === 'signature' && isSafeSignatureValue(val) ? (
                                <div className="space-y-1.5">
                                  <button
                                    type="button"
                                    onClick={() =>
                                      setEnlargedSignature({
                                        label: q.label,
                                        imageDataUrl: val.imageDataUrl,
                                      })
                                    }
                                    className="inline-block bg-white border border-gray-300 rounded-md p-2.5 hover:border-[#005aa0] cursor-pointer"
                                    title="署名を拡大表示"
                                  >
                                    <img
                                      src={val.imageDataUrl}
                                      alt={`${q.label} の署名`}
                                      referrerPolicy="no-referrer"
                                      className="h-20 w-auto object-contain"
                                    />
                                  </button>
                                  <div className="text-xs font-semibold text-black">
                                    {val.mode === 'type'
                                      ? `文字入力${val.typedText ? `: ${val.typedText}` : ''}`
                                      : '手書き署名（タップで拡大）'}
                                  </div>
                                </div>
                              ) : (
                                <div className="text-base sm:text-[17px] font-semibold text-black leading-relaxed whitespace-pre-wrap break-words [overflow-wrap:anywhere]">
                                  {formatted}
                                </div>
                              )}
                            </dd>
                          </div>
                        );
                      })}
                    </dl>
                  )}
                </section>
              </div>
            )}

            {!verifying && !verifyError && result && result.targetType === 'report' && (
              <div className="space-y-0 sm:space-y-6">
                {/* Report Verification Summary Header */}
                <section className="bg-white border-b sm:border border-gray-200 rounded-none sm:rounded-lg shadow-none sm:shadow-sm overflow-hidden">
                  <div className="px-4 sm:px-7 py-3.5 bg-emerald-50 border-b border-emerald-200 flex flex-wrap items-center justify-between gap-3">
                    <div className="flex items-center gap-2.5 min-w-0">
                      <CheckCircle2
                        className="w-5 h-5 text-emerald-700 shrink-0"
                        aria-hidden="true"
                      />
                      <span className="text-base sm:text-lg font-bold text-emerald-900">
                        照合完了（正規集計レポート）
                      </span>
                    </div>
                    <div className="flex flex-wrap items-center gap-2 text-sm text-black">
                      <span className="font-bold text-emerald-900">
                        {formatMatchedByLabel(result.matchedBy)}
                      </span>
                      <span aria-hidden="true">·</span>
                      <span className="font-notosans font-bold break-all">{result.matchedCode}</span>
                    </div>
                  </div>

                  <div className="p-4 sm:p-7 space-y-5">
                    <div className="flex flex-col lg:flex-row lg:items-start justify-between gap-4">
                      <div className="min-w-0 space-y-2">
                        <div className="flex flex-wrap items-center gap-x-2.5 gap-y-1 text-sm font-bold text-[#005aa0]">
                          <span>
                            {result.analytics.survey.formMode === 'payment_only'
                              ? '決済専用フォーム'
                              : 'アンケートフォーム'}
                          </span>
                          <span aria-hidden="true" className="text-black">·</span>
                          <span className="text-black font-notosans">
                            /s/{result.analytics.survey.publishedSlug || result.analytics.survey.slug}
                          </span>
                        </div>
                        <h1 className="text-xl sm:text-2xl font-bold text-black break-words [overflow-wrap:anywhere] [text-wrap:balance]">
                          {result.analytics.survey.title}
                        </h1>
                        <div className="text-sm text-black font-notosans break-all">
                          管理番号: {result.analytics.survey.id}
                        </div>
                      </div>

                      <div className="flex flex-wrap items-center gap-2.5 w-full lg:w-auto lg:shrink-0">
                        {reportBlobUrl ? (
                          <a
                            href={reportBlobUrl}
                            target="_blank"
                            rel="noopener noreferrer"
                            className="min-h-[44px] px-4 inline-flex items-center justify-center gap-1.5 text-sm font-bold text-white bg-[#005aa0] rounded-md hover:bg-[#004a80] whitespace-nowrap"
                          >
                            <FileDown className="w-4 h-4" aria-hidden="true" />
                            <span>最新の集計PDF</span>
                          </a>
                        ) : (
                          <button
                            type="button"
                            onClick={() => void handleDownloadReportPdf()}
                            disabled={generatingPdfKey === `report:${result.analytics.survey.id}`}
                            className="min-h-[44px] px-4 inline-flex items-center justify-center gap-1.5 text-sm font-bold text-white bg-[#005aa0] rounded-md hover:bg-[#004a80] disabled:opacity-60 cursor-pointer whitespace-nowrap"
                          >
                            {generatingPdfKey === `report:${result.analytics.survey.id}` ? (
                              <Loader2 className="w-4 h-4 animate-spin" aria-hidden="true" />
                            ) : (
                              <FileDown className="w-4 h-4" aria-hidden="true" />
                            )}
                            <span>最新の集計PDF</span>
                          </button>
                        )}

                        <button
                          type="button"
                          onClick={() =>
                            onNavigate(`/admin/surveys/${result.analytics.survey.id}/results`)
                          }
                          className="min-h-[44px] px-4 inline-flex items-center justify-center gap-1.5 text-sm font-bold text-[#005aa0] bg-[#f0f7ff] border border-[#cce3f8] rounded-md hover:bg-[#e1effd] cursor-pointer whitespace-nowrap"
                        >
                          <ExternalLink className="w-4 h-4" aria-hidden="true" />
                          <span>集計・分析ページを開く</span>
                        </button>
                      </div>
                    </div>

                    {pdfError && (
                      <div
                        role="alert"
                        className="p-3.5 rounded-md border border-red-300 bg-red-50 text-sm font-semibold text-red-800"
                      >
                        {pdfError}
                      </div>
                    )}

                    {/* KPI Summary Strip */}
                    <dl className="grid grid-cols-2 lg:grid-cols-4 gap-4 pt-4 border-t border-gray-200">
                      <div>
                        <dt className="text-xs font-bold text-black">最新の総受付数</dt>
                        <dd className="mt-1 text-2xl font-bold text-black tabular-nums">
                          {result.analytics.totalResponses} 件
                        </dd>
                      </div>
                      <div>
                        <dt className="text-xs font-bold text-black">設問数</dt>
                        <dd className="mt-1 text-2xl font-bold text-black tabular-nums">
                          {result.analytics.survey.questions.length} 問
                        </dd>
                      </div>
                      <div>
                        <dt className="text-xs font-bold text-black">最終回答日時</dt>
                        <dd className="mt-1 text-base font-bold text-black tabular-nums">
                          {result.analytics.lastSubmittedAt
                            ? formatJaDateTime(result.analytics.lastSubmittedAt)
                            : '—'}
                        </dd>
                      </div>
                      <div>
                        <dt className="text-xs font-bold text-black">決済完了</dt>
                        <dd className="mt-1 text-base font-bold text-black tabular-nums">
                          {result.analytics.paymentStats && result.analytics.paymentStats.paidCount > 0
                            ? `${result.analytics.paymentStats.paidCount} 件（${
                                Object.entries(result.analytics.paymentStats.totalPaidByCurrency)
                                  .filter(([, v]) => typeof v === 'number' && v > 0)
                                  .map(([cur, v]) =>
                                    formatCurrencyAmount(v as number, cur === 'usd' ? 'usd' : 'jpy')
                                  )
                                  .join(' / ') || '¥0'
                              }）`
                            : '0 件'}
                        </dd>
                      </div>
                    </dl>
                  </div>
                </section>

                {/* Question Summary */}
                <section className="bg-white border-b sm:border border-gray-200 rounded-none sm:rounded-lg shadow-none sm:shadow-sm p-4 sm:p-7 space-y-5">
                  <div className="pb-4 border-b border-gray-200 flex items-center gap-2.5">
                    <BarChart2 className="w-5 h-5 text-[#005aa0] shrink-0" aria-hidden="true" />
                    <h2 className="text-lg font-bold text-black">設問別集計サマリー（最新データ）</h2>
                  </div>

                  {result.analytics.questions.length === 0 ? (
                    <p className="text-base text-black">設問はありません。</p>
                  ) : (
                    <div className="divide-y divide-gray-200">
                      {result.analytics.questions.map((qa, qIdx) => (
                        <div key={qa.questionId} className="py-4 sm:py-5 first:pt-1 last:pb-1 space-y-3">
                          <div className="flex flex-wrap items-baseline justify-between gap-2">
                            <h3 className="text-base font-bold text-black">
                              <span className="tabular-nums mr-1.5">{qIdx + 1}.</span>
                              <span>{qa.label}</span>
                            </h3>
                            <span className="text-xs font-bold text-black tabular-nums">
                              回答 {qa.answeredCount} 件
                            </span>
                          </div>

                          {qa.choiceCounts && qa.choiceCounts.length > 0 && (
                            <div className="space-y-2">
                              {qa.choiceCounts.map((c) => (
                                <div key={c.label} className="space-y-1">
                                  <div className="flex items-center justify-between gap-2 text-sm text-black">
                                    <span className="font-semibold truncate">{c.label}</span>
                                    <span className="font-bold tabular-nums shrink-0">
                                      {c.count} 件 ({c.percentage.toFixed(1)}%)
                                    </span>
                                  </div>
                                  <div className="h-2.5 w-full bg-slate-100 rounded-sm overflow-hidden">
                                    <div
                                      className="h-full bg-[#005aa0] rounded-sm"
                                      style={{ width: `${Math.min(100, Math.max(0, c.percentage))}%` }}
                                    />
                                  </div>
                                </div>
                              ))}
                            </div>
                          )}

                          {qa.ratingDistribution && qa.ratingDistribution.length > 0 && (
                            <div className="text-sm font-semibold text-black tabular-nums">
                              平均値:{' '}
                              {qa.ratingAverage !== null && qa.ratingAverage !== undefined
                                ? qa.ratingAverage.toFixed(2)
                                : '—'}
                              {'  '}·{'  '}
                              中央値:{' '}
                              {qa.ratingMedian !== null && qa.ratingMedian !== undefined
                                ? qa.ratingMedian.toFixed(2)
                                : '—'}
                            </div>
                          )}

                          {qa.textAnswers && qa.textAnswers.length > 0 && (
                            <ul className="space-y-1 text-sm text-black">
                              {qa.textAnswers.slice(0, 5).map((s) => (
                                <li key={s.responseId} className="break-words [overflow-wrap:anywhere]">
                                  ・{s.value}
                                </li>
                              ))}
                            </ul>
                          )}
                        </div>
                      ))}
                    </div>
                  )}
                </section>

                {/* Individual Responses Quick Lookup */}
                {result.analytics.responses.length > 0 && (
                  <section className="bg-white border-b sm:border border-gray-200 rounded-none sm:rounded-lg shadow-none sm:shadow-sm p-4 sm:p-7 space-y-4">
                    <div className="pb-3 border-b border-gray-200 flex items-center justify-between gap-2">
                      <h2 className="text-lg font-bold text-black">登録済み回答一覧</h2>
                      <span className="text-xs font-bold text-black tabular-nums">
                        最新 {Math.min(20, result.analytics.responses.length)} 件を表示
                      </span>
                    </div>
                    <div className="divide-y divide-gray-200">
                      {result.analytics.responses.slice(0, 20).map((resp) => (
                        <button
                          key={resp.id}
                          type="button"
                          onClick={() => void handleVerifyCode(resp.id)}
                          className="w-full py-3.5 text-left flex flex-wrap items-center justify-between gap-3 hover:bg-slate-50 px-2 rounded transition-colors cursor-pointer"
                        >
                          <div className="min-w-0 space-y-0.5">
                            <div className="text-sm font-notosans font-bold text-black break-all">
                              {resp.id}
                            </div>
                            <div className="text-xs text-black tabular-nums">
                              受付日時: {formatJaDateTime(resp.submittedAt)}
                              {resp.payment
                                ? ` · ${formatCurrencyAmount(resp.payment.amount, resp.payment.currency)} (${resp.payment.receiptNumber})`
                                : ''}
                            </div>
                          </div>
                          <span className="text-xs font-bold text-[#005aa0] shrink-0">
                            詳細を照合表示 →
                          </span>
                        </button>
                      ))}
                    </div>
                  </section>
                )}
              </div>
            )}

            {!verifying && !verifyError && result && result.targetType === 'document' && (
              <div className="space-y-0 sm:space-y-6">
                <section className="bg-white border-b sm:border border-gray-200 rounded-none sm:rounded-lg shadow-none sm:shadow-sm overflow-hidden">
                  <div className="px-4 sm:px-7 py-3.5 bg-emerald-50 border-b border-emerald-200 flex flex-wrap items-center justify-between gap-3">
                    <div className="flex items-center gap-2.5 min-w-0">
                      <CheckCircle2
                        className="w-5 h-5 text-emerald-700 shrink-0"
                        aria-hidden="true"
                      />
                      <span className="text-base sm:text-lg font-bold text-emerald-900">
                        照合完了（正規書類データ）
                      </span>
                    </div>
                    <div className="flex flex-wrap items-center gap-2 text-sm text-black">
                      <span className="font-bold text-emerald-900">
                        {formatMatchedByLabel(result.matchedBy)}
                      </span>
                      <span aria-hidden="true">·</span>
                      <span className="font-notosans font-bold break-all">{result.matchedCode}</span>
                    </div>
                  </div>

                  <div className="p-4 sm:p-7 space-y-5">
                    <div className="flex flex-col lg:flex-row lg:items-start justify-between gap-4">
                      <div className="min-w-0 space-y-2">
                        <div className="flex flex-wrap items-center gap-x-2.5 gap-y-1 text-sm font-bold text-[#005aa0]">
                          <span>
                            {result.document.kind === 'reference'
                              ? '参照用書類・契約書'
                              : '回答提出ファイル'}
                          </span>
                          {result.document.stampedWithSeal && (
                            <>
                              <span aria-hidden="true" className="text-black">·</span>
                              <span className="text-emerald-800 font-bold">
                                電子印鑑・サイン押印済み
                              </span>
                            </>
                          )}
                        </div>
                        <h1 className="text-xl sm:text-2xl font-bold text-black break-words [overflow-wrap:anywhere] [text-wrap:balance]">
                          {result.document.fileName}
                        </h1>
                        <div className="text-sm font-semibold text-black break-words [overflow-wrap:anywhere]">
                          関連フォーム: {result.survey.title}
                        </div>
                      </div>

                      <div className="flex flex-wrap items-center gap-2.5 w-full lg:w-auto lg:shrink-0">
                        {documentBlobUrl ? (
                          <a
                            href={documentBlobUrl}
                            target="_blank"
                            rel="noopener noreferrer"
                            className="min-h-[44px] px-4 inline-flex items-center justify-center gap-1.5 text-sm font-bold text-white bg-[#005aa0] rounded-md hover:bg-[#004a80] whitespace-nowrap"
                          >
                            <ExternalLink className="w-4 h-4" aria-hidden="true" />
                            <span>書類を開く（別タブ）</span>
                          </a>
                        ) : (
                          <button
                            type="button"
                            onClick={() => void handleOpenVerifiedDocument()}
                            disabled={documentOpening}
                            className="min-h-[44px] px-4 inline-flex items-center justify-center gap-1.5 text-sm font-bold text-white bg-[#005aa0] rounded-md hover:bg-[#004a80] disabled:opacity-60 cursor-pointer whitespace-nowrap"
                          >
                            {documentOpening ? (
                              <Loader2 className="w-4 h-4 animate-spin" aria-hidden="true" />
                            ) : (
                              <ExternalLink className="w-4 h-4" aria-hidden="true" />
                            )}
                            <span>書類を開く（別タブ）</span>
                          </button>
                        )}

                        {result.document.responseId && (
                          <button
                            type="button"
                            onClick={() =>
                              result.document.responseId &&
                              void handleVerifyCode(result.document.responseId)
                            }
                            className="min-h-[44px] px-4 inline-flex items-center justify-center gap-1.5 text-sm font-bold text-black bg-white border border-gray-300 rounded-md hover:bg-gray-50 cursor-pointer whitespace-nowrap"
                          >
                            <FileIcon className="w-4 h-4 text-[#005aa0]" aria-hidden="true" />
                            <span>紐づく回答を表示</span>
                          </button>
                        )}

                        <button
                          type="button"
                          onClick={() => onNavigate(`/admin/surveys/${result.survey.id}/results`)}
                          className="min-h-[44px] px-4 inline-flex items-center justify-center gap-1.5 text-sm font-bold text-[#005aa0] bg-[#f0f7ff] border border-[#cce3f8] rounded-md hover:bg-[#e1effd] cursor-pointer whitespace-nowrap"
                        >
                          <ExternalLink className="w-4 h-4" aria-hidden="true" />
                          <span>集計・回答一覧</span>
                        </button>
                      </div>
                    </div>

                    {documentOpenError && (
                      <div
                        role="alert"
                        className="p-3.5 rounded-md border border-red-300 bg-red-50 text-sm font-semibold text-red-800"
                      >
                        {documentOpenError}
                      </div>
                    )}

                    <dl className="grid grid-cols-1 sm:grid-cols-2 gap-x-8 gap-y-4 pt-4 border-t border-gray-200 text-sm">
                      <div className="pb-3 border-b border-gray-200">
                        <dt className="text-xs font-bold text-black">書類ID</dt>
                        <dd className="mt-1 font-notosans font-bold text-black break-all">
                          {result.document.id}
                        </dd>
                      </div>
                      <div className="pb-3 border-b border-gray-200">
                        <dt className="text-xs font-bold text-black">登録日時</dt>
                        <dd className="mt-1 font-semibold text-black tabular-nums">
                          {result.document.uploadedAt
                            ? formatJaDateTime(result.document.uploadedAt)
                            : '—'}
                        </dd>
                      </div>
                      <div className="pb-3 border-b border-gray-200">
                        <dt className="text-xs font-bold text-black">ファイル形式・サイズ</dt>
                        <dd className="mt-1 font-semibold text-black tabular-nums">
                          {result.document.mimeType} · {formatFileSize(result.document.fileSize)}
                        </dd>
                      </div>
                      <div className="pb-3 border-b border-gray-200">
                        <dt className="text-xs font-bold text-black">電子印鑑・サイン設定</dt>
                        <dd className="mt-1 font-semibold text-black">
                          {result.document.stampedWithSeal ? '押印対象（PDF押印有効）' : '押印なし'}
                        </dd>
                      </div>
                      {result.document.responseId && (
                        <div className="sm:col-span-2 pb-1">
                          <dt className="text-xs font-bold text-black">紐づく受付番号</dt>
                          <dd className="mt-1 font-notosans font-bold text-black break-all">
                            {result.document.responseId}
                          </dd>
                        </div>
                      )}
                    </dl>
                  </div>
                </section>
              </div>
            )}
          </motion.div>
        )}
      </AnimatePresence>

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
                referrerPolicy="no-referrer"
                className="w-full max-h-[65dvh] object-contain"
              />
            </div>
          </div>
        </div>
      )}
    </main>
  );
}
