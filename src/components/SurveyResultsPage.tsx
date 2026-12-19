import { useCallback, useEffect, useMemo, useState } from 'react';
import { AnimatePresence, motion } from 'motion/react';
import {
  ArrowLeft,
  BarChart2,
  Download,
  File as FileIcon,
  FileDown,
  FileSpreadsheet,
  FolderOpen,
  Image as ImageIcon,
  Loader2,
  Mail,
  PenTool,
  PieChart,
  QrCode,
  Receipt,
  Search,
  Send,
  Table2,
  Trash2,
  TrendingUp,
} from 'lucide-react';
import { api } from '../lib/api';
import {
  buildCrossTabulation,
  formatAnswerDisplay,
  formatCurrencyAmount,
  QUESTION_TYPE_LABELS,
  toCanonicalType,
} from '../lib/surveyUtils';
import type {
  ChoiceCount,
  CollectedFileRecord,
  DailyTrendPoint,
  Question,
  ReceiptIssuerInfo,
  ResponsePaymentSummary,
  SignatureAnswerValue,
  SurveyAnalyticsPayload,
  SurveyResponseRecord,
  UploadedFileItem,
} from '../types/survey';
import { SurveyResultsSkeleton } from './Skeletons';
import { formatJaDateTime, StatusLabel } from './StatusLabel';

function isSignatureValue(val: unknown): val is SignatureAnswerValue {
  return (
    Boolean(val) &&
    typeof val === 'object' &&
    !Array.isArray(val) &&
    typeof (val as SignatureAnswerValue).imageDataUrl === 'string' &&
    (val as SignatureAnswerValue).imageDataUrl.startsWith('data:image/png;base64,')
  );
}

interface SurveyResultsPageProps {
  token: string | null;
  surveyId: string;
  onNavigate: (path: string) => void;
}

const EASE_OUT_EXPO: [number, number, number, number] = [0.16, 1, 0.3, 1];

const CHART_PALETTE = [
  '#2563EB',
  '#0284C7',
  '#059669',
  '#D97706',
  '#7C3AED',
  '#DB2777',
  '#0D9488',
  '#475569',
];

function formatFileSize(bytes: number): string {
  if (bytes >= 1024 * 1024) {
    return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
  }
  return `${Math.max(1, Math.ceil(bytes / 1024))} KB`;
}

function CollectedFileThumb({
  file,
  token,
}: {
  file: CollectedFileRecord;
  token: string | null;
}) {
  const isImage = file.mimeType.startsWith('image/');
  const [thumbUrl, setThumbUrl] = useState('');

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
        if (active) setThumbUrl('');
      });

    return () => {
      active = false;
      if (objectUrl) URL.revokeObjectURL(objectUrl);
    };
  }, [isImage, file.fileUrl, token]);

  if (isImage && thumbUrl) {
    return (
      <img
        src={thumbUrl}
        alt={file.fileName}
        className="w-12 h-12 rounded-md object-cover border border-slate-200 shrink-0 bg-white"
      />
    );
  }

  return (
    <div className="w-12 h-12 rounded-md border border-slate-200 bg-slate-50 flex items-center justify-center shrink-0">
      {isImage ? (
        <ImageIcon className="w-5 h-5 text-blue-600" aria-hidden="true" />
      ) : (
        <FileIcon className="w-5 h-5 text-black" aria-hidden="true" />
      )}
    </div>
  );
}

function ResultUploadedFileChip({
  file,
  token,
  compact = false,
}: {
  file: UploadedFileItem;
  token: string | null;
  compact?: boolean;
}) {
  const [previewSrc, setPreviewSrc] = useState<string>(() =>
    file.dataUrl && file.dataUrl.startsWith('data:') ? file.dataUrl : ''
  );
  const [downloading, setDownloading] = useState(false);

  const isImage = Boolean(file.type?.startsWith('image/'));
  const fileUrl = file.fileUrl && file.fileUrl.startsWith('/api/') ? file.fileUrl : '';

  useEffect(() => {
    if (!isImage || previewSrc || !fileUrl) return;
    let cancelled = false;
    let createdUrl = '';
    api
      .fetchUploadedFileBlobUrl(token, `${fileUrl}?inline=1`)
      .then((url) => {
        if (cancelled) {
          URL.revokeObjectURL(url);
          return;
        }
        createdUrl = url;
        setPreviewSrc(url);
      })
      .catch(() => undefined);
    return () => {
      cancelled = true;
      if (createdUrl) URL.revokeObjectURL(createdUrl);
    };
  }, [isImage, previewSrc, fileUrl, token]);

  const handleDownload = async () => {
    if (!fileUrl) return;
    setDownloading(true);
    try {
      await api.downloadUploadedFile(token, fileUrl, file.name);
    } finally {
      setDownloading(false);
    }
  };

  if (compact) {
    if (fileUrl) {
      return (
        <button
          type="button"
          onClick={handleDownload}
          disabled={downloading}
          className="max-w-full min-w-0 inline-flex items-center gap-1.5 px-2.5 py-1 rounded-md bg-blue-50 text-blue-800 text-[13px] font-semibold hover:bg-blue-100 cursor-pointer disabled:opacity-60"
        >
          <FileDown className="w-4 h-4 shrink-0" />
          <span className="truncate min-w-0">{downloading ? '取得中...' : file.name}</span>
        </button>
      );
    }
    if (previewSrc) {
      return (
        <a
          href={previewSrc}
          download={file.name}
          className="max-w-full min-w-0 inline-flex items-center gap-1.5 px-2.5 py-1 rounded-md bg-blue-50 text-blue-800 text-[13px] font-semibold hover:bg-blue-100"
        >
          <FileDown className="w-4 h-4 shrink-0" />
          <span className="truncate min-w-0">{file.name}</span>
        </a>
      );
    }
    return null;
  }

  return (
    <div className="flex items-center gap-3 px-3.5 py-2.5 rounded-md bg-white border border-slate-300 max-w-full min-w-0">
      {previewSrc && isImage && (
        <img
          src={previewSrc}
          alt={file.name}
          className="w-10 h-10 rounded-md object-cover border border-slate-200 shrink-0"
        />
      )}
      <div className="text-sm min-w-0 flex-1">
        <div className="font-semibold text-black break-words [overflow-wrap:anywhere]">
          {file.name}
        </div>
        <div className="text-[13px] text-black tabular-nums">{formatFileSize(file.size)}</div>
      </div>
      {fileUrl ? (
        <button
          type="button"
          onClick={handleDownload}
          disabled={downloading}
          className="min-w-[40px] min-h-[40px] flex items-center justify-center text-blue-700 hover:text-blue-800 cursor-pointer disabled:opacity-50 shrink-0"
          title="ファイルをダウンロード"
        >
          <FileDown className="w-5 h-5" />
        </button>
      ) : previewSrc ? (
        <a
          href={previewSrc}
          download={file.name}
          className="min-w-[40px] min-h-[40px] flex items-center justify-center text-blue-700 hover:text-blue-800 shrink-0"
          title="ファイルをダウンロード"
        >
          <FileDown className="w-5 h-5" />
        </a>
      ) : null}
    </div>
  );
}

function DonutChartSvg({ items }: { items: ChoiceCount[] }) {
  const total = items.reduce((s, item) => s + item.count, 0);
  const size = 180;
  const strokeWidth = 28;
  const radius = (size - strokeWidth) / 2;
  const circumference = 2 * Math.PI * radius;

  if (total === 0) {
    return (
      <div className="w-[180px] h-[180px] rounded-full border-4 border-slate-200 flex items-center justify-center text-sm text-black">
        データなし
      </div>
    );
  }

  let cumulativeOffset = 0;

  return (
    <div className="relative w-[180px] h-[180px] shrink-0">
      <svg
        viewBox={`0 0 ${size} ${size}`}
        className="w-full h-full -rotate-90"
        role="img"
        aria-label="回答割合ドーナツグラフ"
      >
        <circle
          cx={size / 2}
          cy={size / 2}
          r={radius}
          fill="transparent"
          stroke="rgba(226, 232, 240, 0.75)"
          strokeWidth={strokeWidth}
        />
        {items.map((item, idx) => {
          if (item.count === 0) return null;
          const fraction = item.count / total;
          const dashLength = fraction * circumference;
          const offset = cumulativeOffset;
          cumulativeOffset += dashLength;
          const color = CHART_PALETTE[idx % CHART_PALETTE.length];

          return (
            <circle
              key={item.label}
              cx={size / 2}
              cy={size / 2}
              r={radius}
              fill="transparent"
              stroke={color}
              strokeWidth={strokeWidth}
              strokeDasharray={`${dashLength} ${circumference}`}
              strokeDashoffset={-offset}
              className="transition-all duration-500"
            />
          );
        })}
      </svg>
      <div className="absolute inset-0 flex flex-col items-center justify-center pointer-events-none">
        <span className="text-[13px] font-medium text-black">回答合計</span>
        <span className="text-xl font-bold text-black tabular-nums">{total}</span>
      </div>
    </div>
  );
}

function DailyTrendChart({ points }: { points: DailyTrendPoint[] }) {
  if (points.length === 0) return null;
  const maxCount = Math.max(...points.map((p) => p.count), 1);
  const recentPoints = points.slice(-14);

  return (
    <section className="mt-5 bg-white border-y sm:border border-gray-200 rounded-none sm:rounded-lg shadow-none sm:shadow-sm p-4 sm:p-6">
      <div className="flex items-center justify-between gap-2 mb-4">
        <div className="flex items-center gap-2">
          <TrendingUp className="w-5 h-5 text-[#005aa0]" aria-hidden="true" />
          <h2 className="text-base font-bold text-black">日別の回答件数推移</h2>
        </div>
        <span className="text-[13px] font-medium text-black tabular-nums">
          直近 {recentPoints.length} 日分
        </span>
      </div>

      <div className="flex items-end gap-2 sm:gap-3 h-36 pt-6 overflow-x-auto">
        {recentPoints.map((pt) => {
          const heightPct = Math.max(10, Math.round((pt.count / maxCount) * 100));
          return (
            <div
              key={pt.date}
              className="flex-1 min-w-[38px] h-full flex flex-col items-center justify-end gap-1.5"
            >
              <span className="text-[13px] font-bold text-black tabular-nums">{pt.count}</span>
              <div className="w-full max-w-[40px] flex-1 flex items-end">
                <motion.div
                  initial={{ scaleY: 0 }}
                  animate={{ scaleY: 1 }}
                  transition={{ duration: 0.45, ease: EASE_OUT_EXPO }}
                  style={{ height: `${heightPct}%` }}
                  className="w-full rounded-t bg-[#005aa0] origin-bottom"
                />
              </div>
              <span className="text-[13px] font-medium text-black tabular-nums">
                {pt.date.slice(5)}
              </span>
            </div>
          );
        })}
      </div>
    </section>
  );
}

function isCategoricalQuestion(q: Question): boolean {
  const t = toCanonicalType(q.type);
  return (
    t === 'radio' ||
    t === 'checkbox' ||
    t === 'dropdown' ||
    t === 'linear_scale' ||
    t === 'icon_rating'
  );
}

export function SurveyResultsPage({ token, surveyId, onNavigate }: SurveyResultsPageProps) {
  const [data, setData] = useState<SurveyAnalyticsPayload | null>(null);
  const [surveyFiles, setSurveyFiles] = useState<CollectedFileRecord[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [tab, setTab] = useState<'summary' | 'crosstab' | 'responses' | 'files'>('summary');
  const [exportingCsv, setExportingCsv] = useState(false);
  const [exportingXlsx, setExportingXlsx] = useState(false);
  const [exportingPdf, setExportingPdf] = useState(false);
  const [generatingPdfKey, setGeneratingPdfKey] = useState<string | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);
  const [actionNotice, setActionNotice] = useState<string | null>(null);

  const [chartModes, setChartModes] = useState<Record<string, 'bar' | 'donut'>>({});
  const [responseQuery, setResponseQuery] = useState('');
  const [fileQuery, setFileQuery] = useState('');
  const [downloadingFileId, setDownloadingFileId] = useState<string | null>(null);

  const [selectedResponseIds, setSelectedResponseIds] = useState<Set<string>>(() => new Set());
  const [deleteResponseTarget, setDeleteResponseTarget] = useState<
    | { mode: 'single'; responseId: string; submittedAt: string }
    | { mode: 'bulk'; ids: string[] }
    | null
  >(null);
  const [deletingResponses, setDeletingResponses] = useState(false);
  const [deleteFileTarget, setDeleteFileTarget] = useState<CollectedFileRecord | null>(null);
  const [deletingFile, setDeletingFile] = useState(false);

  const [sendReceiptTarget, setSendReceiptTarget] = useState<{
    response: SurveyResponseRecord;
    payment: ResponsePaymentSummary;
  } | null>(null);
  const [sendReceiptEmailInput, setSendReceiptEmailInput] = useState('');
  const [sendingReceipt, setSendingReceipt] = useState(false);

  const [crossRowId, setCrossRowId] = useState('');
  const [crossColId, setCrossColId] = useState('');
  const [sealIssuer, setSealIssuer] = useState<ReceiptIssuerInfo | null>(null);

  const loadAnalyticsAndFiles = useCallback(
    async (showSkeleton = false) => {
      if (showSkeleton) setLoading(true);
      try {
        const [res, filesRes, sealRes] = await Promise.all([
          api.getSurveyResponses(token, surveyId),
          api.listCollectedFiles(token, surveyId).catch(() => ({ files: [], totalBytes: 0 })),
          api.getSealSettings(token).catch(() => null),
        ]);
        setData(res);
        setSurveyFiles(filesRes.files);
        if (sealRes?.settings?.issuer) {
          setSealIssuer(sealRes.settings.issuer);
        }
        setError(null);
        void import('../lib/pdfExport').then((m) => m.preloadPdfFonts());
        const cats = res.survey.questions.filter(isCategoricalQuestion);
        setCrossRowId((prev) => {
          if (prev && cats.some((c) => c.id === prev)) return prev;
          return cats[0]?.id ?? '';
        });
        setCrossColId((prev) => {
          if (prev && cats.some((c) => c.id === prev)) return prev;
          return cats[1]?.id ?? cats[0]?.id ?? '';
        });
      } catch (err) {
        setError(err instanceof Error ? err.message : '集計データの取得に失敗しました。');
      } finally {
        if (showSkeleton) setLoading(false);
      }
    },
    [token, surveyId]
  );

  useEffect(() => {
    setSelectedResponseIds(new Set());
    void loadAnalyticsAndFiles(true);
  }, [loadAnalyticsAndFiles]);

  const handleExportCsv = async () => {
    if (!data) return;
    setActionError(null);
    setExportingCsv(true);
    try {
      await api.downloadResponsesCsv(token, surveyId, data.survey.slug);
    } catch (err) {
      setActionError(err instanceof Error ? err.message : 'CSV出力に失敗しました。');
    } finally {
      setExportingCsv(false);
    }
  };

  const handleExportXlsx = async () => {
    if (!data) return;
    setActionError(null);
    setExportingXlsx(true);
    try {
      await api.downloadResponsesXlsx(token, surveyId, data.survey.slug);
    } catch (err) {
      setActionError(err instanceof Error ? err.message : 'Excel出力に失敗しました。');
    } finally {
      setExportingXlsx(false);
    }
  };

  const handleExportSummaryPdf = async () => {
    if (!data) return;
    setActionError(null);
    setExportingPdf(true);
    try {
      const { downloadAnalyticsSummaryPdf } = await import('../lib/pdfExport');
      await downloadAnalyticsSummaryPdf(data);
    } catch (err) {
      setActionError(err instanceof Error ? err.message : '集計PDFの出力に失敗しました。');
    } finally {
      setExportingPdf(false);
    }
  };

  const handleDownloadResponseCopyPdf = async (res: SurveyResponseRecord) => {
    if (!data) return;
    const key = `copy:${res.id}`;
    setActionError(null);
    setGeneratingPdfKey(key);
    try {
      const { downloadResponseCopyPdf } = await import('../lib/pdfExport');
      await downloadResponseCopyPdf({
        survey: data.survey,
        response: res,
        payment: res.payment,
        issuer: sealIssuer ?? res.payment?.issuer,
        referenceFiles: data.survey.referenceFiles,
      });
    } catch (err) {
      setActionError(err instanceof Error ? err.message : '回答控えPDFの出力に失敗しました。');
    } finally {
      setGeneratingPdfKey(null);
    }
  };

  const handleDownloadReceiptPdf = async (
    res: SurveyResponseRecord,
    payment: ResponsePaymentSummary
  ) => {
    if (!data) return;
    const key = `receipt:${res.id}`;
    setActionError(null);
    setGeneratingPdfKey(key);
    try {
      const { downloadReceiptPdf } = await import('../lib/pdfExport');
      await downloadReceiptPdf({
        surveyTitle: data.survey.title,
        responseId: res.id,
        submittedAt: res.submittedAt,
        payment,
        issuer: sealIssuer ?? payment.issuer,
      });
    } catch (err) {
      setActionError(err instanceof Error ? err.message : '領収書PDFの出力に失敗しました。');
    } finally {
      setGeneratingPdfKey(null);
    }
  };

  const handleOpenSignedPdf = async (responseId: string, fileId: string) => {
    const key = `signed:${responseId}:${fileId}`;
    setActionError(null);
    setGeneratingPdfKey(key);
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
      setActionError(
        err instanceof Error ? err.message : '署名済みPDFの表示に失敗しました。'
      );
    } finally {
      setGeneratingPdfKey(null);
    }
  };

  const openSendReceiptModal = (
    response: SurveyResponseRecord,
    payment: ResponsePaymentSummary
  ) => {
    setActionError(null);
    setActionNotice(null);
    setSendReceiptTarget({ response, payment });
    setSendReceiptEmailInput(payment.customerEmail || '');
  };

  const handleConfirmSendReceiptEmail = async () => {
    if (!sendReceiptTarget) return;
    const targetEmail = sendReceiptEmailInput.trim();
    if (!targetEmail) {
      setActionError('送信先のメールアドレスを入力してください。');
      return;
    }
    setSendingReceipt(true);
    setActionError(null);
    setActionNotice(null);
    try {
      const res = await api.resendPaymentReceipt(
        token,
        surveyId,
        sendReceiptTarget.payment.id,
        targetEmail
      );
      setActionNotice(
        `${res.recipientEmail || targetEmail} 宛に領収書PDF（領収書番号: ${res.payment?.receiptNumber || sendReceiptTarget.payment.receiptNumber}）をメール送信しました。`
      );
      setSendReceiptTarget(null);
      await loadAnalyticsAndFiles(false);
    } catch (err) {
      setActionError(err instanceof Error ? err.message : '領収書メールの送信に失敗しました。');
    } finally {
      setSendingReceipt(false);
    }
  };

  const categoricalQuestions = useMemo(
    () => (data ? data.survey.questions.filter(isCategoricalQuestion) : []),
    [data]
  );

  const crossTabResult = useMemo(() => {
    if (!data || !crossRowId || !crossColId) return null;
    const rQ = data.survey.questions.find((q) => q.id === crossRowId);
    const cQ = data.survey.questions.find((q) => q.id === crossColId);
    if (!rQ || !cQ) return null;
    return {
      rowQ: rQ,
      colQ: cQ,
      ...buildCrossTabulation(rQ, cQ, data.responses),
    };
  }, [data, crossRowId, crossColId]);

  const filteredResponses = useMemo(() => {
    if (!data) return [];
    const qStr = responseQuery.trim().toLowerCase();
    if (!qStr) return data.responses;
    return data.responses.filter((res) => {
      if (res.submittedAt.toLowerCase().includes(qStr)) return true;
      return data.survey.questions.some((q) =>
        formatAnswerDisplay(q, res.answers[q.id]).toLowerCase().includes(qStr)
      );
    });
  }, [data, responseQuery]);

  const filteredFiles = useMemo(() => {
    const q = fileQuery.trim().toLowerCase();
    if (!q) return surveyFiles;
    return surveyFiles.filter(
      (f) => f.fileName.toLowerCase().includes(q) || f.questionLabel.toLowerCase().includes(q)
    );
  }, [surveyFiles, fileQuery]);

  const totalFileBytes = useMemo(
    () => surveyFiles.reduce((sum, f) => sum + f.fileSize, 0),
    [surveyFiles]
  );

  const toggleResponseSelection = (id: string) => {
    setSelectedResponseIds((prev) => {
      const next = new Set(prev);
      if (next.has(id)) {
        next.delete(id);
      } else {
        next.add(id);
      }
      return next;
    });
  };

  const filteredIds = useMemo(() => filteredResponses.map((r) => r.id), [filteredResponses]);
  const allFilteredSelected =
    filteredIds.length > 0 && filteredIds.every((id) => selectedResponseIds.has(id));

  const toggleSelectAllFiltered = () => {
    setSelectedResponseIds((prev) => {
      const next = new Set(prev);
      if (allFilteredSelected) {
        for (const id of filteredIds) next.delete(id);
      } else {
        for (const id of filteredIds) next.add(id);
      }
      return next;
    });
  };

  const handleConfirmDeleteResponses = async () => {
    if (!deleteResponseTarget) return;
    setDeletingResponses(true);
    try {
      if (deleteResponseTarget.mode === 'single') {
        await api.deleteSurveyResponse(token, surveyId, deleteResponseTarget.responseId);
        setSelectedResponseIds((prev) => {
          const next = new Set(prev);
          next.delete(deleteResponseTarget.responseId);
          return next;
        });
      } else {
        await api.deleteSurveyResponsesBulk(token, surveyId, deleteResponseTarget.ids);
        setSelectedResponseIds(new Set());
      }
      setDeleteResponseTarget(null);
      await loadAnalyticsAndFiles(false);
    } catch (err) {
      setError(err instanceof Error ? err.message : '回答の削除に失敗しました。');
    } finally {
      setDeletingResponses(false);
    }
  };

  const handleConfirmDeleteFile = async () => {
    if (!deleteFileTarget) return;
    setDeletingFile(true);
    try {
      await api.deleteCollectedFile(token, deleteFileTarget.surveyId, deleteFileTarget.id);
      setDeleteFileTarget(null);
      await loadAnalyticsAndFiles(false);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'ファイルの削除に失敗しました。');
    } finally {
      setDeletingFile(false);
    }
  };

  const handleDownloadSurveyFile = async (file: CollectedFileRecord) => {
    setDownloadingFileId(file.id);
    try {
      await api.downloadUploadedFile(token, file.fileUrl, file.fileName);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'ファイルのダウンロードに失敗しました。');
    } finally {
      setDownloadingFileId(null);
    }
  };

  if (loading) {
    return <SurveyResultsSkeleton />;
  }

  if (error || !data) {
    return (
      <main className="max-w-4xl mx-auto px-0 sm:px-6 py-0 sm:py-12">
        <div className="bg-white border-0 sm:border sm:border-gray-200 rounded-none sm:rounded-lg p-6 text-base font-semibold text-red-700">
          {error || 'データが見つかりませんでした。'}
        </div>
      </main>
    );
  }

  const { survey, totalResponses, lastSubmittedAt, dailyTrend, questions, paymentStats } = data;
  const canEditSurvey = survey.myPermissions ? survey.myPermissions.canEdit : true;
  const canDeleteResults = survey.myPermissions
    ? Boolean(
        survey.myPermissions.canDelete ||
          (survey.myPermissions.canEdit && survey.myPermissions.canViewResults)
      )
    : true;
  const hasPayments =
    Boolean(survey.payment?.enabled) ||
    Boolean(paymentStats && paymentStats.paidCount > 0) ||
    data.responses.some((r) => Boolean(r.payment));

  const formatPaymentStatusText = (p: ResponsePaymentSummary): { label: string; cls: string } => {
    switch (p.status) {
      case 'paid':
        return { label: 'お支払い完了', cls: 'text-emerald-700' };
      case 'pending':
        return { label: '決済待ち', cls: 'text-amber-700' };
      case 'cancelled':
        return { label: 'キャンセル', cls: 'text-black' };
      case 'refunded':
        return { label: '返金済み', cls: 'text-black' };
      default:
        return { label: '未完了', cls: 'text-red-700' };
    }
  };

  const isPaymentOnly = survey.formMode === 'payment_only';

  return (
    <main className="max-w-6xl mx-auto px-0 sm:px-6 py-0 sm:py-8 bg-white sm:bg-transparent">
      <div className="px-4 pt-4 sm:px-0 sm:pt-0 flex flex-col sm:flex-row sm:items-center justify-between gap-4 pb-4 sm:pb-5 border-b border-gray-200">
        <div className="min-w-0 flex-1">
          <div className="flex items-center gap-2.5 text-sm text-black min-w-0">
            <button
              type="button"
              onClick={() => onNavigate('/admin')}
              className="min-h-[44px] inline-flex items-center gap-1.5 font-semibold text-black hover:text-[#005aa0] cursor-pointer shrink-0"
            >
              <ArrowLeft className="w-4 h-4" aria-hidden="true" />
              <span>管理一覧へ戻る</span>
            </button>
            <span aria-hidden="true" className="text-black shrink-0">
              /
            </span>
            <span className="font-notosans text-[13px] truncate min-w-0">
              /s/{survey.publishedSlug || survey.slug}
            </span>
          </div>
          <h1 className="mt-1.5 text-xl sm:text-2xl font-bold text-black break-words [overflow-wrap:anywhere]">
            {survey.title}
          </h1>
          {survey.hasUnpublishedChanges && (
            <p className="mt-1.5 text-xs font-semibold text-amber-800">
              編集画面に未公開の下書き変更があります（現在は公開中のフォームの集計を表示しています）
            </p>
          )}
        </div>

        <div className="grid grid-cols-2 sm:flex sm:flex-wrap items-center gap-2 sm:gap-2.5 shrink-0 w-full sm:w-auto">
          <button
            type="button"
            onClick={() => onNavigate('/admin/verify')}
            className="min-h-[44px] inline-flex items-center justify-center gap-1.5 px-2.5 sm:px-3.5 text-xs sm:text-sm font-semibold text-black glass-subcard rounded-md hover:bg-slate-50 cursor-pointer whitespace-nowrap"
          >
            <QrCode className="w-4 h-4 text-[#005aa0] shrink-0" aria-hidden="true" />
            <span>QR照合</span>
          </button>
          <button
            type="button"
            onClick={() => onNavigate(`/s/${survey.publishedSlug || survey.slug}`)}
            className="min-h-[44px] inline-flex items-center justify-center px-2.5 sm:px-3.5 text-xs sm:text-sm font-semibold text-black glass-subcard rounded-md hover:bg-slate-50 cursor-pointer whitespace-nowrap"
          >
            <span>フォームを開く</span>
          </button>
          {canEditSurvey && (
            <button
              type="button"
              onClick={() => onNavigate(`/admin/surveys/${survey.id}/edit`)}
              className="min-h-[44px] px-2.5 sm:px-4 text-xs sm:text-sm font-semibold text-black glass-subcard rounded-md hover:bg-slate-50 cursor-pointer whitespace-nowrap"
            >
              設定・質問を編集
            </button>
          )}
          <motion.button
            type="button"
            whileTap={{ scale: 0.97 }}
            onClick={handleExportCsv}
            disabled={exportingCsv || totalResponses === 0}
            className="min-h-[44px] inline-flex items-center justify-center gap-1.5 px-2.5 sm:px-4 text-xs sm:text-sm font-semibold text-black glass-subcard rounded-md hover:bg-slate-50 disabled:opacity-50 transition-colors cursor-pointer whitespace-nowrap"
          >
            <Download className="w-4 h-4 shrink-0" aria-hidden="true" />
            <span>{exportingCsv ? '出力中...' : 'CSV保存'}</span>
          </motion.button>
          <motion.button
            type="button"
            whileTap={{ scale: 0.97 }}
            onClick={handleExportSummaryPdf}
            disabled={exportingPdf || totalResponses === 0}
            className="min-h-[44px] inline-flex items-center justify-center gap-1.5 px-2.5 sm:px-4 text-xs sm:text-sm font-bold text-white bg-[#005aa0] rounded-md hover:bg-[#004a80] disabled:opacity-50 transition-colors cursor-pointer whitespace-nowrap shadow-xs"
          >
            {exportingPdf ? (
              <Loader2 className="w-4 h-4 shrink-0 animate-spin" aria-hidden="true" />
            ) : (
              <FileDown className="w-4 h-4 shrink-0" aria-hidden="true" />
            )}
            <span>{exportingPdf ? '生成中...' : '集計PDF'}</span>
          </motion.button>
          <motion.button
            type="button"
            whileTap={{ scale: 0.97 }}
            onClick={handleExportXlsx}
            disabled={exportingXlsx || totalResponses === 0}
            className="col-span-2 sm:col-span-1 min-h-[44px] inline-flex items-center justify-center gap-1.5 px-3 sm:px-4 text-xs sm:text-sm font-bold text-white bg-emerald-700 rounded-md hover:bg-emerald-800 disabled:opacity-50 transition-colors cursor-pointer whitespace-nowrap shadow-xs"
          >
            <FileSpreadsheet className="w-4 h-4 shrink-0" aria-hidden="true" />
            <span>{exportingXlsx ? '作成中...' : 'Excel (.xlsx)'}</span>
          </motion.button>
        </div>
      </div>

      {actionError && (
        <div
          role="alert"
          className="mx-4 sm:mx-0 mt-4 p-4 rounded-md border border-red-300 bg-red-50 text-sm font-bold text-red-800 flex items-center justify-between gap-3"
        >
          <span className="min-w-0 break-words [overflow-wrap:anywhere]">{actionError}</span>
          <button
            type="button"
            onClick={() => setActionError(null)}
            className="text-xs font-semibold text-red-700 underline cursor-pointer shrink-0"
          >
            閉じる
          </button>
        </div>
      )}

      {actionNotice && (
        <div
          role="status"
          className="mx-4 sm:mx-0 mt-4 p-4 rounded-md border border-emerald-300 bg-emerald-50 text-sm font-bold text-emerald-900 flex items-center justify-between gap-3"
        >
          <span className="min-w-0 break-words [overflow-wrap:anywhere]">{actionNotice}</span>
          <button
            type="button"
            onClick={() => setActionNotice(null)}
            className="text-xs font-semibold text-emerald-800 underline cursor-pointer shrink-0"
          >
            閉じる
          </button>
        </div>
      )}

      {/* 4-column KPI summary strip */}
      <section className="px-4 sm:px-0 mt-4 sm:mt-5 grid grid-cols-2 lg:grid-cols-4 gap-3 sm:gap-4">
        {[
          {
            label: isPaymentOnly ? '総決済受付数' : '総回答数',
            value: (
              <span className="text-xl sm:text-2xl font-bold text-black tabular-nums">
                {totalResponses} 件
              </span>
            ),
          },
          {
            label: '構成種別',
            value: (
              <span className="text-base sm:text-xl font-bold text-black tabular-nums">
                {isPaymentOnly && survey.questions.length === 0
                  ? '決済専用ページ'
                  : `${survey.questions.length} 問${
                      survey.sections && survey.sections.length > 1
                        ? ` / ${survey.sections.length} セクション`
                        : ''
                    }`}
              </span>
            ),
          },
          {
            label: '現在の状態',
            value: (
              <div className="mt-1">
                <StatusLabel status={survey.status} closesAt={survey.closesAt} />
              </div>
            ),
          },
          {
            label: isPaymentOnly ? '最新の受付日時' : '最新の回答日時',
            value: (
              <span className="text-sm sm:text-base font-bold text-black tabular-nums">
                {lastSubmittedAt ? formatJaDateTime(lastSubmittedAt) : 'まだありません'}
              </span>
            ),
          },
        ].map((kpi, idx) => (
          <motion.div
            key={kpi.label}
            initial={{ opacity: 0, y: 10 }}
            animate={{ opacity: 1, y: 0 }}
            transition={{ duration: 0.28, delay: idx * 0.04, ease: EASE_OUT_EXPO }}
            className="bg-[#f8fafc] sm:bg-white border border-gray-200 rounded-md sm:rounded-lg p-3.5 sm:p-5"
          >
            <div className="text-xs sm:text-[13px] font-semibold text-black">{kpi.label}</div>
            <div className="mt-1.5">{kpi.value}</div>
          </motion.div>
        ))}
      </section>

      {hasPayments && (
        <section className="mx-4 sm:mx-0 mt-4 bg-[#f0f7ff] border border-[#cce3f8] rounded-md sm:rounded-lg p-4 sm:p-5 flex flex-wrap items-center justify-between gap-4">
          <div className="min-w-0">
            <div className="text-xs font-bold text-[#005aa0]">オンライン決済集計</div>
            <div className="text-base sm:text-lg font-bold text-black tabular-nums mt-0.5">
              決済完了 {paymentStats?.paidCount ?? 0} 件
              {paymentStats &&
                Object.entries(paymentStats.totalPaidByCurrency)
                  .filter(([, amt]) => typeof amt === 'number' && amt > 0)
                  .map(([cur, amt]) => (
                    <span key={cur} className="ml-3 text-emerald-700">
                      {formatCurrencyAmount(amt as number, cur === 'usd' ? 'usd' : 'jpy')}
                    </span>
                  ))}
            </div>
          </div>
          {survey.payment?.enabled && (
            <div className="text-xs sm:text-sm font-semibold text-black tabular-nums break-words [overflow-wrap:anywhere]">
              設定単価: {formatCurrencyAmount(survey.payment.amount, survey.payment.currency)}（{survey.payment.itemName || '未設定'}）
            </div>
          )}
        </section>
      )}

      {totalResponses > 0 && <DailyTrendChart points={dailyTrend} />}

      {/* Segmented tab control (2x2 clean grid on mobile, inline on sm+) */}
      <div className="px-4 sm:px-0 mt-6 flex flex-wrap items-center justify-between gap-4">
        <div className="glass-segmented grid grid-cols-2 sm:inline-flex items-center gap-1 p-1 rounded-md w-full sm:w-auto">
          {(
            [
              { key: 'summary', label: '質問別の集計' },
              { key: 'crosstab', label: 'クロス集計' },
              { key: 'responses', label: `回答一覧（${totalResponses}件）` },
              { key: 'files', label: `ファイル（${surveyFiles.length}件）` },
            ] as const
          ).map(({ key, label }) => {
            const active = tab === key;
            return (
              <button
                key={key}
                type="button"
                onClick={() => setTab(key)}
                className={`relative min-h-[44px] sm:min-h-[42px] px-2 sm:px-4 inline-flex items-center justify-center text-xs sm:text-sm font-bold rounded transition-colors cursor-pointer whitespace-nowrap ${
                  active ? 'text-[#005aa0]' : 'text-black hover:text-[#005aa0]'
                }`}
              >
                {active && (
                  <motion.span
                    layoutId="results-tab-indicator"
                    transition={{ type: 'spring', stiffness: 420, damping: 32 }}
                    className="absolute inset-0 bg-white rounded shadow-xs"
                  />
                )}
                <span className="relative z-10 tabular-nums truncate">{label}</span>
              </button>
            );
          })}
        </div>
      </div>

      {totalResponses === 0 && tab !== 'files' ? (
        <section className="mt-5 bg-white border-y sm:border border-gray-200 rounded-none sm:rounded-lg p-8 sm:p-12 text-center space-y-2">
          <FileSpreadsheet className="w-9 h-9 text-black mx-auto" aria-hidden="true" />
          <h2 className="text-lg font-bold text-black pt-1">まだ回答が届いていません</h2>
          <p className="text-sm text-black break-words [overflow-wrap:anywhere]">
            パーマリンク{' '}
            <code className="font-notosans text-black">
              /s/{survey.publishedSlug || survey.slug}
            </code>{' '}
            を回答者に共有してください。
          </p>
        </section>
      ) : (
        <AnimatePresence mode="wait">
          {tab === 'summary' && (
            <motion.section
              key="tab-summary"
              initial={{ opacity: 0, y: 8 }}
              animate={{ opacity: 1, y: 0 }}
              exit={{ opacity: 0, y: -6 }}
              transition={{ duration: 0.22, ease: EASE_OUT_EXPO }}
              className="mt-5 space-y-4 sm:space-y-5"
            >
              {questions.length === 0 ? (
                <div className="bg-white border-y sm:border border-gray-200 rounded-none sm:rounded-lg p-5 sm:p-6 text-sm text-black">
                  このフォームは決済専用ページのため、アンケート設問はありません。個別の決済状況や領収書メール送信は「回答一覧」タブから管理できます。
                </div>
              ) : (
                questions.map((q, idx) => {
                  const mode = chartModes[q.questionId] ?? 'bar';
                  return (
                    <motion.article
                      key={q.questionId}
                      initial={{ opacity: 0, y: 12 }}
                      animate={{ opacity: 1, y: 0 }}
                      transition={{
                        duration: 0.28,
                        delay: Math.min(idx * 0.05, 0.25),
                        ease: EASE_OUT_EXPO,
                      }}
                      className="bg-white border-y sm:border border-gray-200 rounded-none sm:rounded-lg shadow-none sm:shadow-sm p-4 sm:p-6"
                    >
                      <div className="flex flex-wrap items-center justify-between gap-3 pb-4 border-b border-slate-200">
                        <div className="min-w-0 flex-1">
                          <span className="text-[13px] font-bold text-[#005aa0]">
                            質問 {idx + 1} · {QUESTION_TYPE_LABELS[q.type]}
                          </span>
                          <h2 className="text-base sm:text-lg font-bold text-black mt-1 break-words [overflow-wrap:anywhere]">
                            {q.label}
                          </h2>
                        </div>

                      <div className="flex flex-wrap items-center gap-3">
                        {(q.type === 'radio' ||
                          q.type === 'checkbox' ||
                          q.type === 'dropdown') && (
                          <div className="glass-segmented inline-flex p-1 rounded-md">
                            <button
                              type="button"
                              onClick={() =>
                                setChartModes((p) => ({ ...p, [q.questionId]: 'bar' }))
                              }
                              className={`min-h-[36px] px-3 inline-flex items-center gap-1.5 rounded text-[13px] font-bold cursor-pointer ${
                                mode === 'bar'
                                  ? 'bg-white text-black shadow-xs'
                                  : 'text-black'
                              }`}
                            >
                              <BarChart2 className="w-4 h-4" />
                              <span>棒グラフ</span>
                            </button>
                            <button
                              type="button"
                              onClick={() =>
                                setChartModes((p) => ({ ...p, [q.questionId]: 'donut' }))
                              }
                              className={`min-h-[36px] px-3 inline-flex items-center gap-1.5 rounded text-[13px] font-bold cursor-pointer ${
                                mode === 'donut'
                                  ? 'bg-white text-black shadow-xs'
                                  : 'text-black'
                              }`}
                            >
                              <PieChart className="w-4 h-4" />
                              <span>円グラフ</span>
                            </button>
                          </div>
                        )}
                        <span className="text-sm font-semibold text-black tabular-nums">
                          有効回答 {q.answeredCount} / {totalResponses} 件
                        </span>
                      </div>
                    </div>

                    {/* Choice Analytics */}
                    {(q.type === 'radio' || q.type === 'checkbox' || q.type === 'dropdown') &&
                      q.choiceCounts && (
                        <div className="mt-4 space-y-4">
                          {mode === 'bar' ? (
                            <div className="space-y-3.5">
                              {q.choiceCounts.map((item, cIdx) => (
                                <div key={item.label} className="space-y-1.5">
                                  <div className="flex items-start justify-between text-sm gap-3">
                                    <span className="font-semibold text-black min-w-0 break-words [overflow-wrap:anywhere]">
                                      {item.label}
                                    </span>
                                    <span className="font-bold text-black tabular-nums shrink-0">
                                      {item.count} 件 ({item.percentage.toFixed(1)}%)
                                    </span>
                                  </div>
                                  <div className="w-full h-3 bg-slate-200 rounded-sm overflow-hidden">
                                    <motion.div
                                      className="h-full rounded-sm origin-left"
                                      style={{
                                        backgroundColor:
                                          CHART_PALETTE[cIdx % CHART_PALETTE.length],
                                      }}
                                      initial={{ scaleX: 0 }}
                                      animate={{ scaleX: Math.min(1, item.percentage / 100) }}
                                      transition={{ duration: 0.5, ease: EASE_OUT_EXPO }}
                                    />
                                  </div>
                                </div>
                              ))}
                            </div>
                          ) : (
                            <div className="flex flex-col sm:flex-row items-center gap-6 py-2">
                              <DonutChartSvg items={q.choiceCounts} />
                              <div className="flex-1 w-full space-y-2.5">
                                {q.choiceCounts.map((item, cIdx) => (
                                  <div
                                    key={item.label}
                                    className="flex items-center justify-between gap-3 text-sm"
                                  >
                                    <div className="flex items-center gap-2.5 min-w-0">
                                      <span
                                        className="w-3.5 h-3.5 rounded-sm shrink-0"
                                        style={{
                                          backgroundColor:
                                            CHART_PALETTE[cIdx % CHART_PALETTE.length],
                                        }}
                                      />
                                      <span className="text-black font-semibold truncate">
                                        {item.label}
                                      </span>
                                    </div>
                                    <span className="font-bold text-black tabular-nums shrink-0">
                                      {item.count} 件 ({item.percentage.toFixed(1)}%)
                                    </span>
                                  </div>
                                ))}
                              </div>
                            </div>
                          )}

                          {q.otherTexts && q.otherTexts.length > 0 && (
                            <div className="glass-subcard rounded-md p-4 space-y-2">
                              <div className="text-sm font-bold text-black">
                                「その他」の自由記述（{q.otherTexts.length}件）
                              </div>
                              <ul className="space-y-1.5 text-sm text-black">
                                {q.otherTexts.map((o) => (
                                  <li key={o.responseId} className="flex flex-col sm:flex-row sm:justify-between gap-1 sm:gap-3">
                                    <span className="min-w-0 break-words [overflow-wrap:anywhere]">{o.value}</span>
                                    <span className="text-[13px] text-black shrink-0 tabular-nums">
                                      {formatJaDateTime(o.submittedAt)}
                                    </span>
                                  </li>
                                ))}
                              </ul>
                            </div>
                          )}
                        </div>
                      )}

                    {/* Scale & Icon Rating Advanced Stats */}
                    {(q.type === 'linear_scale' || q.type === 'icon_rating') &&
                      q.ratingDistribution && (
                        <div className="mt-4 space-y-5">
                          <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
                            <div className="glass-subcard rounded-md p-3.5">
                              <div className="text-[13px] font-semibold text-black">平均値</div>
                              <div className="mt-1 text-xl font-bold text-black tabular-nums">
                                {q.ratingAverage !== null && q.ratingAverage !== undefined
                                  ? q.ratingAverage.toFixed(2)
                                  : '—'}
                              </div>
                            </div>
                            <div className="glass-subcard rounded-md p-3.5">
                              <div className="text-[13px] font-semibold text-black">中央値</div>
                              <div className="mt-1 text-xl font-bold text-black tabular-nums">
                                {q.ratingMedian !== null && q.ratingMedian !== undefined
                                  ? q.ratingMedian.toFixed(2)
                                  : '—'}
                              </div>
                            </div>
                            <div className="glass-subcard rounded-md p-3.5">
                              <div className="text-[13px] font-semibold text-black">標準偏差</div>
                              <div className="mt-1 text-xl font-bold text-black tabular-nums">
                                {q.ratingStdDev !== null && q.ratingStdDev !== undefined
                                  ? q.ratingStdDev.toFixed(2)
                                  : '—'}
                              </div>
                            </div>
                            <div className="glass-subcard rounded-md p-3.5">
                              <div className="text-[13px] font-semibold text-black">
                                上位2段階率
                              </div>
                              <div className="mt-1 text-xl font-bold text-blue-700 tabular-nums">
                                {q.topTwoBoxPct !== null && q.topTwoBoxPct !== undefined
                                  ? `${q.topTwoBoxPct.toFixed(1)}%`
                                  : '—'}
                              </div>
                            </div>
                          </div>

                          <div className="space-y-2.5">
                            {q.ratingDistribution.map((item) => (
                              <div key={item.value} className="flex items-center gap-3 text-sm">
                                <span className="w-8 font-bold text-black tabular-nums">
                                  {item.value}
                                </span>
                                <div className="flex-1 h-3.5 bg-slate-200 rounded-sm overflow-hidden">
                                  <motion.div
                                    className="h-full bg-slate-900 rounded-sm origin-left"
                                    initial={{ scaleX: 0 }}
                                    animate={{ scaleX: Math.min(1, item.percentage / 100) }}
                                    transition={{ duration: 0.5, ease: EASE_OUT_EXPO }}
                                  />
                                </div>
                                <span className="w-28 text-right font-bold text-black tabular-nums shrink-0">
                                  {item.count} 件 ({item.percentage.toFixed(1)}%)
                                </span>
                              </div>
                            ))}
                          </div>
                        </div>
                      )}

                    {/* Grid Heatmap Matrix */}
                    {(q.type === 'choice_grid' || q.type === 'checkbox_grid') && q.gridStats && (
                      <div className="mt-4 overflow-x-auto">
                        <table className="w-full text-sm border-collapse">
                          <thead>
                            <tr className="border-b border-slate-300 text-black">
                              <th className="py-3 px-3 text-left font-bold">項目（行）</th>
                              {q.gridStats[0]?.cells.map((c) => (
                                <th
                                  key={c.columnLabel}
                                  className="py-3 px-3 text-center font-bold"
                                >
                                  {c.columnLabel}
                                </th>
                              ))}
                              <th className="py-3 px-3 text-right font-bold">回答数</th>
                            </tr>
                          </thead>
                          <tbody className="divide-y divide-slate-200">
                            {q.gridStats.map((row) => (
                              <tr key={row.rowLabel}>
                                <td className="py-3 px-3 font-semibold text-black whitespace-nowrap">
                                  {row.rowLabel}
                                </td>
                                {row.cells.map((cell) => {
                                  const alpha = Math.min(0.42, (cell.percentage / 100) * 0.45);
                                  return (
                                    <td
                                      key={cell.columnLabel}
                                      style={{
                                        backgroundColor:
                                          cell.count > 0
                                            ? `rgba(37, 99, 235, ${Math.max(0.08, alpha)})`
                                            : undefined,
                                      }}
                                      className="py-3 px-3 text-center tabular-nums text-black rounded"
                                    >
                                      <span className="font-bold">{cell.count}</span>
                                      <span className="text-[13px] text-black block">
                                        ({cell.percentage.toFixed(1)}%)
                                      </span>
                                    </td>
                                  );
                                })}
                                <td className="py-3 px-3 text-right font-bold tabular-nums text-black">
                                  {row.total}
                                </td>
                              </tr>
                            ))}
                          </tbody>
                        </table>
                      </div>
                    )}

                    {/* File Uploads */}
                    {q.type === 'file_upload' && q.fileAnswers && (
                      <div className="mt-4 space-y-3">
                        {q.fileAnswers.length === 0 ? (
                          <p className="text-sm text-black">
                            アップロードされたファイルはありません。
                          </p>
                        ) : (
                          q.fileAnswers.map((item) => (
                            <div
                              key={item.responseId}
                              className="glass-subcard rounded-md p-4 space-y-2.5"
                            >
                              <div className="text-[13px] font-medium text-black tabular-nums">
                                送信日時: {formatJaDateTime(item.submittedAt)}
                              </div>
                              <div className="flex flex-wrap gap-3">
                                {item.files.map((f, fIdx) => (
                                  <ResultUploadedFileChip
                                    key={`${f.name}-${fIdx}`}
                                    file={f}
                                    token={token}
                                  />
                                ))}
                              </div>
                            </div>
                          ))
                        )}
                      </div>
                    )}

                    {/* Electronic Signatures */}
                    {q.type === 'signature' && q.signatureAnswers && (
                      <div className="mt-4">
                        {q.signatureAnswers.length === 0 ? (
                          <p className="text-sm text-black">
                            提出された電子署名はありません。
                          </p>
                        ) : (
                          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3">
                            {q.signatureAnswers.map((item) => (
                              <div
                                key={item.responseId}
                                className="glass-subcard rounded-md p-3.5 space-y-2"
                              >
                                <div className="bg-white border border-slate-200 rounded p-2 flex items-center justify-center min-h-[84px]">
                                  <img
                                    src={item.signature.imageDataUrl}
                                    alt={`${q.label} の署名`}
                                    className="max-h-20 w-auto object-contain"
                                  />
                                </div>
                                <div className="flex items-center justify-between gap-2 text-xs text-black">
                                  <span className="font-bold text-black">
                                    {item.signature.mode === 'type'
                                      ? `文字入力${item.signature.typedText ? `（${item.signature.typedText}）` : ''}`
                                      : '手書き署名'}
                                  </span>
                                  <span className="tabular-nums shrink-0">
                                    {formatJaDateTime(item.submittedAt)}
                                  </span>
                                </div>
                              </div>
                            ))}
                          </div>
                        )}
                      </div>
                    )}

                    {/* Full Name / Email / Text / Date / Time */}
                    {(q.type === 'full_name' ||
                      q.type === 'email' ||
                      q.type === 'short_text' ||
                      q.type === 'paragraph' ||
                      q.type === 'date' ||
                      q.type === 'time') &&
                      q.textAnswers && (
                        <div className="mt-4 divide-y divide-slate-200 max-h-80 overflow-y-auto pr-1">
                          {q.textAnswers.length === 0 ? (
                            <p className="text-sm text-black">まだ回答はありません。</p>
                          ) : (
                            q.textAnswers.map((ans) => (
                              <div key={ans.responseId} className="py-3.5 first:pt-0 last:pb-0">
                                <p className="text-[15px] text-black whitespace-pre-line leading-relaxed break-words [overflow-wrap:anywhere]">
                                  {ans.value}
                                </p>
                                <div className="mt-1.5 text-[13px] text-black tabular-nums">
                                  {formatJaDateTime(ans.submittedAt)}
                                </div>
                              </div>
                            ))
                          )}
                        </div>
                      )}
                  </motion.article>
                );
                })
              )}
            </motion.section>
          )}

          {tab === 'crosstab' && (
            <motion.section
              key="tab-crosstab"
              initial={{ opacity: 0, y: 8 }}
              animate={{ opacity: 1, y: 0 }}
              exit={{ opacity: 0, y: -6 }}
              transition={{ duration: 0.22, ease: EASE_OUT_EXPO }}
              className="mt-5 bg-white border-y sm:border border-gray-200 rounded-none sm:rounded-lg shadow-none sm:shadow-sm p-4 sm:p-6 space-y-5"
            >
              <div className="flex items-center gap-2">
                <Table2 className="w-5 h-5 text-[#005aa0]" aria-hidden="true" />
                <h2 className="text-base sm:text-lg font-bold text-black">
                  クロス集計（2つの質問の関連性を分析）
                </h2>
              </div>

              {categoricalQuestions.length < 2 ? (
                <p className="text-sm text-black">
                  クロス集計を行うには、選択式または評価スケールの質問が2つ以上必要です。
                </p>
              ) : (
                <>
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                    <div>
                      <label className="block text-sm font-semibold text-black mb-1.5">
                        縦軸（行）に配置する質問
                      </label>
                      <select
                        value={crossRowId}
                        onChange={(e) => setCrossRowId(e.target.value)}
                        className="glass-input w-full h-12 px-3.5 rounded-md text-sm font-medium text-black"
                      >
                        {categoricalQuestions.map((q) => (
                          <option key={q.id} value={q.id}>
                            {q.label}
                          </option>
                        ))}
                      </select>
                    </div>
                    <div>
                      <label className="block text-sm font-semibold text-black mb-1.5">
                        横軸（列）に配置する質問
                      </label>
                      <select
                        value={crossColId}
                        onChange={(e) => setCrossColId(e.target.value)}
                        className="glass-input w-full h-12 px-3.5 rounded-md text-sm font-medium text-black"
                      >
                        {categoricalQuestions.map((q) => (
                          <option key={q.id} value={q.id}>
                            {q.label}
                          </option>
                        ))}
                      </select>
                    </div>
                  </div>

                  {crossTabResult && (
                    <div className="overflow-x-auto pt-2">
                      <table className="w-full text-sm border-collapse">
                        <thead>
                          <tr className="border-b border-slate-300 bg-white/60 text-black">
                            <th className="py-3.5 px-3 text-left font-bold min-w-[160px]">
                              {crossTabResult.rowQ.label} ＼ {crossTabResult.colQ.label}
                            </th>
                            {crossTabResult.colLabels.map((c) => (
                              <th key={c} className="py-3.5 px-3 text-center font-bold">
                                {c}
                              </th>
                            ))}
                            <th className="py-3.5 px-3 text-right font-bold">行合計</th>
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-slate-200">
                          {crossTabResult.rowLabels.map((rLabel, rIdx) => {
                            const rowTotal = crossTabResult.rowTotals[rIdx] || 0;
                            return (
                              <tr key={rLabel}>
                                <td className="py-3 px-3 font-semibold text-black whitespace-nowrap">
                                  {rLabel}
                                </td>
                                {crossTabResult.colLabels.map((cLabel, cIdx) => {
                                  const count = crossTabResult.matrix[rIdx][cIdx];
                                  const pct = rowTotal > 0 ? (count / rowTotal) * 100 : 0;
                                  const alpha = Math.min(0.42, (pct / 100) * 0.45);
                                  return (
                                    <td
                                      key={cLabel}
                                      style={{
                                        backgroundColor:
                                          count > 0
                                            ? `rgba(37, 99, 235, ${Math.max(0.08, alpha)})`
                                            : undefined,
                                      }}
                                      className="py-3 px-3 text-center tabular-nums text-black"
                                    >
                                      <span className="font-bold">{count}</span>
                                      <span className="block text-[13px] text-black">
                                        ({pct.toFixed(1)}%)
                                      </span>
                                    </td>
                                  );
                                })}
                                <td className="py-3 px-3 text-right font-bold text-black tabular-nums">
                                  {rowTotal}
                                </td>
                              </tr>
                            );
                          })}
                        </tbody>
                        <tfoot>
                          <tr className="border-t border-slate-300 bg-white/70 font-bold">
                            <td className="py-3.5 px-3 text-black">列合計</td>
                            {crossTabResult.colTotals.map((tot, cIdx) => (
                              <td
                                key={cIdx}
                                className="py-3.5 px-3 text-center text-black tabular-nums"
                              >
                                {tot}
                              </td>
                            ))}
                            <td className="py-3.5 px-3 text-right text-blue-700 tabular-nums">
                              {crossTabResult.grandTotal}
                            </td>
                          </tr>
                        </tfoot>
                      </table>
                    </div>
                  )}
                </>
              )}
            </motion.section>
          )}

          {tab === 'responses' && (
            <motion.section
              key="tab-responses"
              initial={{ opacity: 0, y: 8 }}
              animate={{ opacity: 1, y: 0 }}
              exit={{ opacity: 0, y: -6 }}
              transition={{ duration: 0.22, ease: EASE_OUT_EXPO }}
              className="mt-5 space-y-4"
            >
              <div className="px-4 sm:px-0 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                <div className="relative flex-1 max-w-md">
                  <Search
                    className="w-4 h-4 text-black absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none"
                    aria-hidden="true"
                  />
                  <input
                    type="search"
                    value={responseQuery}
                    onChange={(e) => setResponseQuery(e.target.value)}
                    placeholder="回答内容や送信日時で絞り込み..."
                    className="glass-input w-full h-11 sm:h-12 pl-10 pr-4 rounded-md text-sm text-black placeholder:text-gray-500"
                  />
                </div>

                {canDeleteResults && filteredResponses.length > 0 && (
                  <div className="flex flex-wrap items-center gap-2">
                    <button
                      type="button"
                      onClick={toggleSelectAllFiltered}
                      className="md:hidden min-h-[40px] px-3 text-xs font-semibold text-black glass-subcard rounded-md hover:bg-white cursor-pointer"
                    >
                      {allFilteredSelected ? 'すべて解除' : '表示中をすべて選択'}
                    </button>
                    {selectedResponseIds.size > 0 && (
                      <>
                        <span className="text-xs font-bold text-black tabular-nums px-1">
                          {selectedResponseIds.size} 件選択中
                        </span>
                        <button
                          type="button"
                          onClick={() =>
                            setDeleteResponseTarget({
                              mode: 'bulk',
                              ids: Array.from(selectedResponseIds),
                            })
                          }
                          className="min-h-[40px] px-3.5 inline-flex items-center gap-1.5 text-xs font-bold text-white bg-red-600 rounded-md hover:bg-red-700 cursor-pointer"
                        >
                          <Trash2 className="w-3.5 h-3.5" aria-hidden="true" />
                          <span>選択した回答を削除</span>
                        </button>
                        <button
                          type="button"
                          onClick={() => setSelectedResponseIds(new Set())}
                          className="min-h-[40px] px-3 text-xs font-semibold text-black glass-subcard rounded-md hover:bg-white cursor-pointer"
                        >
                          選択解除
                        </button>
                      </>
                    )}
                  </div>
                )}
              </div>

              {/* Mobile clean edge-to-edge response list */}
              <div className="md:hidden bg-white border-y border-gray-200 divide-y divide-gray-200">
                {filteredResponses.map((res) => {
                  const selected = selectedResponseIds.has(res.id);
                  const copyBusy = generatingPdfKey === `copy:${res.id}`;
                  const receiptBusy = generatingPdfKey === `receipt:${res.id}`;
                  const payMeta = res.payment ? formatPaymentStatusText(res.payment) : null;
                  return (
                    <div key={res.id} className="p-4 space-y-3 bg-white">
                      <div className="flex items-center justify-between gap-2 pb-2 border-b border-slate-200">
                        <div className="flex items-center gap-2.5 min-w-0">
                          {canDeleteResults && (
                            <input
                              type="checkbox"
                              aria-label={`${formatJaDateTime(res.submittedAt)} の回答を選択`}
                              checked={selected}
                              onChange={() => toggleResponseSelection(res.id)}
                              className="w-4 h-4 rounded border-slate-300 text-blue-600 focus:ring-blue-500 cursor-pointer shrink-0"
                            />
                          )}
                          <span className="text-[13px] font-bold text-black tabular-nums truncate">
                            送信日時: {formatJaDateTime(res.submittedAt)}
                          </span>
                        </div>
                        {canDeleteResults && (
                          <button
                            type="button"
                            onClick={() =>
                              setDeleteResponseTarget({
                                mode: 'single',
                                responseId: res.id,
                                submittedAt: res.submittedAt,
                              })
                            }
                            aria-label="この回答を削除"
                            title="この回答を削除"
                            className="min-w-[36px] min-h-[36px] inline-flex items-center justify-center rounded-md text-black hover:text-red-700 hover:bg-red-50 cursor-pointer shrink-0"
                          >
                            <Trash2 className="w-4 h-4" />
                          </button>
                        )}
                      </div>
                      {res.payment && payMeta && (
                        <div className="space-y-1.5 px-3 py-2.5 rounded-md bg-slate-50 border border-slate-200 text-xs">
                          <div className="flex flex-wrap items-center justify-between gap-2">
                            <span className={`font-bold ${payMeta.cls}`}>
                              {payMeta.label} ·{' '}
                              {formatCurrencyAmount(res.payment.amount, res.payment.currency)}
                            </span>
                            <span className="font-notosans text-black">
                              {res.payment.receiptNumber}
                            </span>
                          </div>
                          {(res.payment.customerName || res.payment.customerEmail) && (
                            <div className="text-black break-words [overflow-wrap:anywhere]">
                              {res.payment.customerName ? `${res.payment.customerName} ` : ''}
                              {res.payment.customerEmail && (
                                <span className="font-notosans text-black">
                                  ({res.payment.customerEmail})
                                </span>
                              )}
                            </div>
                          )}
                          {res.payment.status === 'paid' && (
                            <div className="text-xs font-semibold text-black tabular-nums">
                              {res.payment.receiptEmailSentAt
                                ? `領収書メール送付済み（${formatJaDateTime(res.payment.receiptEmailSentAt)}）`
                                : '領収書メール未送付'}
                            </div>
                          )}
                        </div>
                      )}
                      <div className="space-y-3 min-w-0">
                        {survey.questions.map((q, idx) => {
                          const cType = toCanonicalType(q.type);
                          const val = res.answers[q.id];
                          const formatted = formatAnswerDisplay(q, val) || '—';
                          return (
                            <div key={q.id} className="min-w-0">
                              <div className="text-[13px] font-semibold text-black break-words [overflow-wrap:anywhere]">
                                質問 {idx + 1}. {q.label}
                              </div>
                              {cType === 'file_upload' && Array.isArray(val) ? (
                                <div className="mt-1.5 flex flex-wrap gap-2 min-w-0">
                                  {(val as UploadedFileItem[]).map((f, fIdx) => (
                                    <ResultUploadedFileChip
                                      key={fIdx}
                                      file={f}
                                      token={token}
                                      compact
                                    />
                                  ))}
                                </div>
                              ) : cType === 'signature' && isSignatureValue(val) ? (
                                <div className="mt-1.5 space-y-1">
                                  <div className="inline-block bg-white border border-slate-300 rounded p-1.5">
                                    <img
                                      src={val.imageDataUrl}
                                      alt={`${q.label} の署名`}
                                      className="h-14 w-auto object-contain"
                                    />
                                  </div>
                                  <div className="text-xs text-black">
                                    {val.mode === 'type'
                                      ? `文字入力${val.typedText ? `: ${val.typedText}` : ''}`
                                      : '手書き署名'}
                                  </div>
                                </div>
                              ) : (
                                <div className="mt-1 text-[15px] text-black font-semibold break-words [overflow-wrap:anywhere]">
                                  {formatted}
                                </div>
                              )}
                            </div>
                          );
                        })}
                      </div>

                      <div className="pt-2.5 border-t border-slate-200 flex flex-wrap items-center gap-2">
                        <button
                          type="button"
                          onClick={() => void handleDownloadResponseCopyPdf(res)}
                          disabled={copyBusy}
                          className="min-h-[44px] min-w-[130px] flex-1 px-3 inline-flex items-center justify-center gap-1.5 text-xs font-bold text-black bg-white border border-gray-300 rounded-md hover:bg-gray-50 cursor-pointer disabled:opacity-60 whitespace-nowrap"
                        >
                          {copyBusy ? (
                            <Loader2 className="w-3.5 h-3.5 animate-spin shrink-0" aria-hidden="true" />
                          ) : (
                            <FileDown className="w-3.5 h-3.5 text-[#005aa0] shrink-0" aria-hidden="true" />
                          )}
                          <span>回答控えPDF</span>
                        </button>
                        {(res.signedDocuments ?? []).map((doc) => {
                          const signedBusy = generatingPdfKey === `signed:${res.id}:${doc.fileId}`;
                          return (
                            <button
                              key={doc.fileId}
                              type="button"
                              onClick={() => void handleOpenSignedPdf(res.id, doc.fileId)}
                              disabled={signedBusy}
                              title={`${doc.fileName}（署名済みPDF）を表示`}
                              className="min-h-[44px] min-w-[140px] flex-1 max-w-full px-3 inline-flex items-center justify-center gap-1.5 text-xs font-bold text-[#005aa0] bg-[#f0f7ff] border border-[#cce3f8] rounded-md hover:bg-[#e1effd] cursor-pointer disabled:opacity-60"
                            >
                              {signedBusy ? (
                                <Loader2 className="w-3.5 h-3.5 animate-spin shrink-0" aria-hidden="true" />
                              ) : (
                                <PenTool className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
                              )}
                              <span className="truncate">
                                署名済みPDF
                                {(res.signedDocuments?.length ?? 0) > 1 ? `: ${doc.fileName}` : ''}
                              </span>
                            </button>
                          );
                        })}
                        {res.payment?.status === 'paid' && survey.payment?.issueReceipt !== false && (
                          <>
                            <button
                              type="button"
                              onClick={() => void handleDownloadReceiptPdf(res, res.payment!)}
                              disabled={receiptBusy}
                              className="min-h-[44px] min-w-[130px] flex-1 px-3 inline-flex items-center justify-center gap-1.5 text-xs font-bold text-emerald-800 bg-emerald-50 border border-emerald-200 rounded-md hover:bg-emerald-100 cursor-pointer disabled:opacity-60 whitespace-nowrap"
                            >
                              {receiptBusy ? (
                                <Loader2 className="w-3.5 h-3.5 animate-spin shrink-0" aria-hidden="true" />
                              ) : (
                                <Receipt className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
                              )}
                              <span>領収書PDF</span>
                            </button>
                            <button
                              type="button"
                              onClick={() => openSendReceiptModal(res, res.payment!)}
                              className="min-h-[44px] w-full px-3 inline-flex items-center justify-center gap-1.5 text-xs font-bold text-[#005aa0] bg-[#f0f7ff] border border-[#cce3f8] rounded-md hover:bg-blue-50 cursor-pointer whitespace-nowrap"
                            >
                              <Mail className="w-3.5 h-3.5" aria-hidden="true" />
                              <span>
                                {res.payment.receiptEmailSentAt
                                  ? '領収書メール再送'
                                  : '領収書メール送付'}
                              </span>
                            </button>
                          </>
                        )}
                      </div>
                    </div>
                  );
                })}
              </div>

              {/* Desktop table */}
              <div className="hidden md:block bg-white border border-gray-200 rounded-lg shadow-sm overflow-x-auto">
                <table className="w-full text-left border-collapse text-sm">
                  <thead>
                    <tr className="border-b border-slate-300 bg-slate-50 text-black">
                      {canDeleteResults && (
                        <th className="py-4 pl-5 pr-2 w-10">
                          <input
                            type="checkbox"
                            aria-label="表示中の回答をすべて選択"
                            checked={allFilteredSelected}
                            onChange={toggleSelectAllFiltered}
                            className="w-4 h-4 rounded border-slate-300 text-[#005aa0] focus:ring-[#005aa0] cursor-pointer"
                          />
                        </th>
                      )}
                      <th className="py-4 px-5 font-bold whitespace-nowrap">送信日時</th>
                      {hasPayments && (
                        <th className="py-4 px-4 font-bold whitespace-nowrap">決済状況・領収書通知</th>
                      )}
                      {survey.questions.map((q, idx) => (
                        <th key={q.id} className="py-4 px-4 font-bold min-w-[180px]">
                          質問 {idx + 1}. {q.label}
                        </th>
                      ))}
                      <th className="py-4 px-4 font-bold text-right whitespace-nowrap">操作 / PDF</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-200">
                    {filteredResponses.map((res) => {
                      const selected = selectedResponseIds.has(res.id);
                      const copyBusy = generatingPdfKey === `copy:${res.id}`;
                      const receiptBusy = generatingPdfKey === `receipt:${res.id}`;
                      const payMeta = res.payment ? formatPaymentStatusText(res.payment) : null;
                      return (
                        <tr
                          key={res.id}
                          className={`transition-colors ${
                            selected ? 'bg-blue-50/70' : 'hover:bg-slate-50/80'
                          }`}
                        >
                          {canDeleteResults && (
                            <td className="py-4 pl-5 pr-2 align-top">
                              <input
                                type="checkbox"
                                aria-label={`${formatJaDateTime(res.submittedAt)} の回答を選択`}
                                checked={selected}
                                onChange={() => toggleResponseSelection(res.id)}
                                className="w-4 h-4 rounded border-slate-300 text-[#005aa0] focus:ring-[#005aa0] cursor-pointer mt-0.5"
                              />
                            </td>
                          )}
                          <td className="py-4 px-5 font-medium text-black tabular-nums whitespace-nowrap align-top">
                            {formatJaDateTime(res.submittedAt)}
                          </td>
                          {hasPayments && (
                            <td className="py-4 px-4 align-top whitespace-nowrap">
                              {res.payment && payMeta ? (
                                <div className="space-y-0.5">
                                  <div className={`text-xs font-bold ${payMeta.cls}`}>
                                    {payMeta.label} (
                                    {formatCurrencyAmount(res.payment.amount, res.payment.currency)})
                                  </div>
                                  <div className="text-xs font-notosans text-black">
                                    {res.payment.receiptNumber}
                                  </div>
                                  {(res.payment.customerName || res.payment.customerEmail) && (
                                    <div className="text-xs text-black max-w-[220px] truncate">
                                      {res.payment.customerName ? `${res.payment.customerName} ` : ''}
                                      {res.payment.customerEmail ? `(${res.payment.customerEmail})` : ''}
                                    </div>
                                  )}
                                  {res.payment.status === 'paid' && (
                                    <div className="text-xs font-semibold text-black tabular-nums">
                                      {res.payment.receiptEmailSentAt
                                        ? `領収書送付済 (${formatJaDateTime(res.payment.receiptEmailSentAt)})`
                                        : '領収書メール未送付'}
                                    </div>
                                  )}
                                </div>
                              ) : (
                                <span className="text-xs text-black">—</span>
                              )}
                            </td>
                          )}
                          {survey.questions.map((q) => {
                            const cType = toCanonicalType(q.type);
                            const val = res.answers[q.id];
                            const formatted = formatAnswerDisplay(q, val) || '—';
                            return (
                              <td key={q.id} className="py-4 px-4 text-black align-top">
                                {cType === 'file_upload' && Array.isArray(val) ? (
                                  <div className="flex flex-wrap gap-2">
                                    {(val as UploadedFileItem[]).map((f, fIdx) => (
                                      <ResultUploadedFileChip
                                        key={fIdx}
                                        file={f}
                                        token={token}
                                        compact
                                      />
                                    ))}
                                  </div>
                                ) : cType === 'signature' && isSignatureValue(val) ? (
                                  <div className="space-y-1 min-w-[140px]">
                                    <div className="inline-block bg-white border border-slate-300 rounded p-1">
                                      <img
                                        src={val.imageDataUrl}
                                        alt={`${q.label} の署名`}
                                        className="h-12 w-auto object-contain"
                                      />
                                    </div>
                                    <div className="text-xs text-black">
                                      {val.mode === 'type'
                                        ? `文字入力${val.typedText ? `: ${val.typedText}` : ''}`
                                        : '手書き'}
                                    </div>
                                  </div>
                                ) : (
                                  formatted
                                )}
                              </td>
                            );
                          })}
                          <td className="py-4 px-4 text-right align-top whitespace-nowrap">
                            <div className="inline-flex items-center justify-end gap-1.5">
                              <button
                                type="button"
                                onClick={() => void handleDownloadResponseCopyPdf(res)}
                                disabled={copyBusy}
                                title="回答控えPDFを表示"
                                className="min-h-[36px] px-2.5 inline-flex items-center gap-1 rounded-md text-xs font-bold text-black bg-slate-100 hover:bg-slate-200 cursor-pointer disabled:opacity-60"
                              >
                                {copyBusy ? (
                                  <Loader2 className="w-3.5 h-3.5 animate-spin" />
                                ) : (
                                  <FileDown className="w-3.5 h-3.5" />
                                )}
                                <span>控えPDF</span>
                              </button>
                              {(res.signedDocuments ?? []).map((doc) => {
                                const signedBusy =
                                  generatingPdfKey === `signed:${res.id}:${doc.fileId}`;
                                return (
                                  <button
                                    key={doc.fileId}
                                    type="button"
                                    onClick={() => void handleOpenSignedPdf(res.id, doc.fileId)}
                                    disabled={signedBusy}
                                    title={`${doc.fileName}（署名済みPDF）を表示`}
                                    className="min-h-[36px] px-2.5 inline-flex items-center gap-1 rounded-md text-xs font-bold text-[#005aa0] bg-[#f0f7ff] border border-[#cce3f8] hover:bg-[#e1effd] cursor-pointer disabled:opacity-60"
                                  >
                                    {signedBusy ? (
                                      <Loader2 className="w-3.5 h-3.5 animate-spin" aria-hidden="true" />
                                    ) : (
                                      <PenTool className="w-3.5 h-3.5" aria-hidden="true" />
                                    )}
                                    <span className="truncate max-w-[200px]">
                                      署名済みPDF
                                      {(res.signedDocuments?.length ?? 0) > 1
                                        ? `: ${doc.fileName}`
                                        : ''}
                                    </span>
                                  </button>
                                );
                              })}
                              {res.payment?.status === 'paid' &&
                                survey.payment?.issueReceipt !== false && (
                                  <>
                                    <button
                                      type="button"
                                      onClick={() => void handleDownloadReceiptPdf(res, res.payment!)}
                                      disabled={receiptBusy}
                                      title="領収書PDFを表示"
                                      className="min-h-[36px] px-2.5 inline-flex items-center gap-1 rounded-md text-xs font-bold text-emerald-800 bg-emerald-50 border border-emerald-200 hover:bg-emerald-100 cursor-pointer disabled:opacity-60"
                                    >
                                      {receiptBusy ? (
                                        <Loader2 className="w-3.5 h-3.5 animate-spin" />
                                      ) : (
                                        <Receipt className="w-3.5 h-3.5" />
                                      )}
                                      <span>領収書PDF</span>
                                    </button>
                                    <button
                                      type="button"
                                      onClick={() => openSendReceiptModal(res, res.payment!)}
                                      title={
                                        res.payment.receiptEmailSentAt
                                          ? '領収書PDFメールを再送'
                                          : '領収書PDFをメールで送付'
                                      }
                                      className="min-h-[36px] px-2.5 inline-flex items-center gap-1 rounded-md text-xs font-bold text-[#005aa0] bg-white border border-[#cce3f8] hover:bg-[#f0f7ff] cursor-pointer"
                                    >
                                      <Mail className="w-3.5 h-3.5" />
                                      <span>
                                        {res.payment.receiptEmailSentAt ? '再送' : 'メール送付'}
                                      </span>
                                    </button>
                                  </>
                                )}
                              {canDeleteResults && (
                                <button
                                  type="button"
                                  onClick={() =>
                                    setDeleteResponseTarget({
                                      mode: 'single',
                                      responseId: res.id,
                                      submittedAt: res.submittedAt,
                                    })
                                  }
                                  title="この回答を削除"
                                  aria-label={`${formatJaDateTime(res.submittedAt)} の回答を削除`}
                                  className="min-w-[36px] min-h-[36px] inline-flex items-center justify-center rounded-md text-black hover:text-red-700 hover:bg-red-50 cursor-pointer"
                                >
                                  <Trash2 className="w-4 h-4" />
                                </button>
                              )}
                            </div>
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            </motion.section>
          )}

          {tab === 'files' && (
            <motion.section
              key="tab-files"
              initial={{ opacity: 0, y: 8 }}
              animate={{ opacity: 1, y: 0 }}
              exit={{ opacity: 0, y: -6 }}
              transition={{ duration: 0.22, ease: EASE_OUT_EXPO }}
              className="mt-5 space-y-4"
            >
              <div className="px-4 sm:px-0 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                <div className="relative flex-1 max-w-md">
                  <Search
                    className="w-4 h-4 text-black absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none"
                    aria-hidden="true"
                  />
                  <input
                    type="search"
                    value={fileQuery}
                    onChange={(e) => setFileQuery(e.target.value)}
                    placeholder="ファイル名・質問名で絞り込み..."
                    className="glass-input w-full h-11 sm:h-12 pl-10 pr-4 rounded-md text-sm text-black placeholder:text-gray-500"
                  />
                </div>
                <span className="text-sm font-semibold text-black tabular-nums">
                  全 {surveyFiles.length} 件 · 合計 {formatFileSize(totalFileBytes)}
                </span>
              </div>

              {filteredFiles.length === 0 ? (
                <div className="bg-white border-y sm:border border-gray-200 rounded-none sm:rounded-lg p-10 text-center space-y-2">
                  <FolderOpen className="w-9 h-9 text-black mx-auto" aria-hidden="true" />
                  <p className="text-base font-bold text-black">
                    {surveyFiles.length === 0
                      ? 'このアンケートに添付されたファイルはまだありません'
                      : '条件に一致するファイルが見つかりません'}
                  </p>
                </div>
              ) : (
                <div className="bg-white sm:bg-transparent border-y sm:border-0 border-gray-200 divide-y sm:divide-y-0 divide-gray-200 sm:space-y-3">
                  {filteredFiles.map((file) => (
                    <div
                      key={file.id}
                      className="bg-white sm:border border-gray-200 sm:rounded-lg sm:shadow-sm p-4 sm:p-5 flex flex-col sm:flex-row sm:items-center justify-between gap-3"
                    >
                      <div className="flex items-start gap-3 min-w-0">
                        <CollectedFileThumb file={file} token={token} />
                        <div className="min-w-0 space-y-1">
                          <div className="flex flex-wrap items-center gap-2">
                            <span className="text-sm sm:text-base font-bold text-black break-all">
                              {file.fileName}
                            </span>
                            <span className="text-xs font-semibold text-black tabular-nums shrink-0">
                              {formatFileSize(file.fileSize)}
                            </span>
                          </div>
                          <div className="flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-black">
                            <span>{file.questionLabel}</span>
                            <span aria-hidden="true">·</span>
                            <span className="tabular-nums">
                              {formatJaDateTime(file.submittedAt ?? file.createdAt)}
                            </span>
                          </div>
                        </div>
                      </div>

                      <div className="flex items-center justify-end gap-2 shrink-0">
                        <button
                          type="button"
                          onClick={() => void handleDownloadSurveyFile(file)}
                          disabled={downloadingFileId === file.id}
                          className="min-h-[40px] px-3.5 inline-flex items-center gap-1.5 rounded-md bg-blue-50 text-blue-800 text-xs sm:text-sm font-bold hover:bg-blue-100 cursor-pointer disabled:opacity-50"
                        >
                          {downloadingFileId === file.id ? (
                            <Loader2 className="w-4 h-4 animate-spin" />
                          ) : (
                            <FileDown className="w-4 h-4" />
                          )}
                          <span>ダウンロード</span>
                        </button>
                        {file.canDelete && (
                          <button
                            type="button"
                            onClick={() => setDeleteFileTarget(file)}
                            aria-label={`${file.fileName} を削除`}
                            title="ファイルを削除"
                            className="min-w-[40px] min-h-[40px] inline-flex items-center justify-center rounded-md text-black hover:text-red-700 hover:bg-red-50 cursor-pointer"
                          >
                            <Trash2 className="w-4 h-4" />
                          </button>
                        )}
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </motion.section>
          )}
        </AnimatePresence>
      )}

      {/* Delete Response Confirmation Modal */}
      <AnimatePresence>
        {deleteResponseTarget && (
          <motion.div
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            className="fixed inset-0 z-50 bg-slate-900/50 flex items-end sm:items-center justify-center sm:p-4"
            role="alertdialog"
            aria-modal="true"
            aria-labelledby="delete-response-modal-title"
          >
            <motion.div
              initial={{ opacity: 0, y: 36, scale: 0.98 }}
              animate={{ opacity: 1, y: 0, scale: 1 }}
              exit={{ opacity: 0, y: 28, scale: 0.98 }}
              transition={{ duration: 0.25, ease: EASE_OUT_EXPO }}
              className="bg-white border border-gray-200 shadow-lg rounded-t-lg sm:rounded-lg max-w-md w-full p-6 space-y-4"
            >
              <h2
                id="delete-response-modal-title"
                className="text-lg font-bold text-black"
              >
                {deleteResponseTarget.mode === 'single'
                  ? 'この回答を削除しますか？'
                  : `選択した ${deleteResponseTarget.ids.length} 件の回答を削除しますか？`}
              </h2>
              <p className="text-sm text-black leading-relaxed">
                {deleteResponseTarget.mode === 'single'
                  ? `${formatJaDateTime(deleteResponseTarget.submittedAt)} の回答データおよび紐づく添付ファイルを完全に削除します。この操作は取り消せません。`
                  : '選択した回答データおよび紐づく添付ファイルを完全に削除します。この操作は取り消せません。'}
              </p>
              <div className="flex items-center justify-end gap-2.5 pt-2">
                <button
                  type="button"
                  onClick={() => setDeleteResponseTarget(null)}
                  disabled={deletingResponses}
                  className="min-h-[44px] px-4 text-sm font-semibold text-black glass-subcard rounded-md hover:bg-slate-50 cursor-pointer disabled:opacity-50"
                >
                  キャンセル
                </button>
                <button
                  type="button"
                  onClick={() => void handleConfirmDeleteResponses()}
                  disabled={deletingResponses}
                  className="min-h-[44px] px-5 text-sm font-bold text-white bg-red-600 rounded-md hover:bg-red-700 cursor-pointer disabled:opacity-60 inline-flex items-center gap-1.5"
                >
                  {deletingResponses && <Loader2 className="w-4 h-4 animate-spin" />}
                  <span>{deletingResponses ? '削除中...' : '完全に削除する'}</span>
                </button>
              </div>
            </motion.div>
          </motion.div>
        )}
      </AnimatePresence>

      {/* Delete File Confirmation Modal */}
      <AnimatePresence>
        {deleteFileTarget && (
          <motion.div
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            className="fixed inset-0 z-50 bg-slate-900/50 flex items-end sm:items-center justify-center sm:p-4"
            role="alertdialog"
            aria-modal="true"
            aria-labelledby="delete-survey-file-modal-title"
          >
            <motion.div
              initial={{ opacity: 0, y: 36, scale: 0.98 }}
              animate={{ opacity: 1, y: 0, scale: 1 }}
              exit={{ opacity: 0, y: 28, scale: 0.98 }}
              transition={{ duration: 0.25, ease: EASE_OUT_EXPO }}
              className="bg-white border border-gray-200 shadow-lg rounded-t-lg sm:rounded-lg max-w-md w-full p-6 space-y-4"
            >
              <h2
                id="delete-survey-file-modal-title"
                className="text-lg font-bold text-black"
              >
                ファイルを削除しますか？
              </h2>
              <p className="text-sm text-black leading-relaxed">
                「<span className="font-semibold text-black break-all">{deleteFileTarget.fileName}</span>
                」を完全に削除し、該当回答からのファイル参照も解除します。この操作は取り消せません。
              </p>
              <div className="flex items-center justify-end gap-2.5 pt-2">
                <button
                  type="button"
                  onClick={() => setDeleteFileTarget(null)}
                  disabled={deletingFile}
                  className="min-h-[44px] px-4 text-sm font-semibold text-black glass-subcard rounded-md hover:bg-slate-50 cursor-pointer disabled:opacity-50"
                >
                  キャンセル
                </button>
                <button
                  type="button"
                  onClick={() => void handleConfirmDeleteFile()}
                  disabled={deletingFile}
                  className="min-h-[44px] px-5 text-sm font-bold text-white bg-red-600 rounded-md hover:bg-red-700 cursor-pointer disabled:opacity-60 inline-flex items-center gap-1.5"
                >
                  {deletingFile && <Loader2 className="w-4 h-4 animate-spin" />}
                  <span>{deletingFile ? '削除中...' : '完全に削除する'}</span>
                </button>
              </div>
            </motion.div>
          </motion.div>
        )}
      </AnimatePresence>

      {/* Send / Resend Receipt PDF Email Modal */}
      <AnimatePresence>
        {sendReceiptTarget && (
          <motion.div
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            className="fixed inset-0 z-50 bg-slate-900/50 flex items-end sm:items-center justify-center sm:p-4"
            role="dialog"
            aria-modal="true"
            aria-labelledby="send-receipt-modal-title"
          >
            <motion.div
              initial={{ opacity: 0, y: 36, scale: 0.98 }}
              animate={{ opacity: 1, y: 0, scale: 1 }}
              exit={{ opacity: 0, y: 28, scale: 0.98 }}
              transition={{ duration: 0.25, ease: EASE_OUT_EXPO }}
              className="bg-white border border-gray-200 shadow-lg rounded-t-lg sm:rounded-lg max-w-md w-full p-6 space-y-4"
            >
              <h2
                id="send-receipt-modal-title"
                className="text-lg font-bold text-black"
              >
                領収書PDFをメール送信
              </h2>
              <div className="text-xs text-black bg-slate-50 border border-slate-200 rounded-md p-3 space-y-1">
                <div className="font-bold text-black">
                  領収書番号: <span className="font-notosans">{sendReceiptTarget.payment.receiptNumber}</span>
                </div>
                <div className="tabular-nums">
                  金額: {formatCurrencyAmount(sendReceiptTarget.payment.amount, sendReceiptTarget.payment.currency)}
                </div>
                {sendReceiptTarget.payment.receiptEmailSentAt && (
                  <div className="text-emerald-700 font-semibold tabular-nums">
                    前回送信日時: {formatJaDateTime(sendReceiptTarget.payment.receiptEmailSentAt)}
                  </div>
                )}
              </div>

              <div>
                <label
                  htmlFor="resend-receipt-email"
                  className="block text-sm font-bold text-black mb-1.5"
                >
                  送信先メールアドレス
                </label>
                <input
                  id="resend-receipt-email"
                  type="email"
                  value={sendReceiptEmailInput}
                  onChange={(e) => setSendReceiptEmailInput(e.target.value)}
                  placeholder="name@example.com"
                  className="glass-input w-full h-11 px-3.5 rounded-md text-sm font-notosans text-black placeholder:text-gray-500"
                />
              </div>

              <div className="flex items-center justify-end gap-2.5 pt-2">
                <button
                  type="button"
                  onClick={() => setSendReceiptTarget(null)}
                  disabled={sendingReceipt}
                  className="min-h-[44px] px-4 text-sm font-semibold text-black glass-subcard rounded-md hover:bg-slate-50 cursor-pointer disabled:opacity-50"
                >
                  キャンセル
                </button>
                <button
                  type="button"
                  onClick={() => void handleConfirmSendReceiptEmail()}
                  disabled={sendingReceipt || !sendReceiptEmailInput.trim()}
                  className="min-h-[44px] px-5 text-sm font-bold text-white bg-[#005aa0] rounded-md hover:bg-[#004a80] cursor-pointer disabled:opacity-60 inline-flex items-center gap-1.5"
                >
                  {sendingReceipt ? (
                    <Loader2 className="w-4 h-4 animate-spin" aria-hidden="true" />
                  ) : (
                    <Send className="w-4 h-4" aria-hidden="true" />
                  )}
                  <span>{sendingReceipt ? '送信中...' : '領収書PDFを送信'}</span>
                </button>
              </div>
            </motion.div>
          </motion.div>
        )}
      </AnimatePresence>
    </main>
  );
}
