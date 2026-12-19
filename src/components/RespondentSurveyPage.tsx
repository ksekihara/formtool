import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ChangeEvent,
  type DragEvent,
  type FormEvent,
} from 'react';
import { AnimatePresence, motion } from 'motion/react';
import {
  AlertCircle,
  ArrowLeft,
  ArrowRight,
  Check,
  CheckCircle2,
  ChevronDown,
  Clock,
  CreditCard,
  ExternalLink,
  FileDown,
  FileEdit,
  FileText,
  Heart,
  Loader2,
  Lock,
  Mail,
  PenTool,
  Receipt,
  RefreshCw,
  Stamp,
  Star,
  ThumbsUp,
  Trash2,
  Upload,
  User,
} from 'lucide-react';
import { api, ApiError } from '../lib/api';
import {
  createStripeClient,
  type StripeElementsInstance,
  type StripeJsInstance,
} from '../lib/stripeClient';
import {
  formatCurrencyAmount,
  OTHER_OPTION_TOKEN,
  resolveNextSectionId,
  STRICT_EMAIL_RE,
  toCanonicalType,
  validateQuestionAnswer,
} from '../lib/surveyUtils';
import type {
  AllowedFileCategory,
  AnswerValue,
  OtherChoiceAnswer,
  OtherMultiChoiceAnswer,
  PublicSurveyAvailability,
  Question,
  ResponsePaymentSummary,
  SignatureAnswerValue,
  SignedPdfDocumentRecord,
  SurveyPaymentStatus,
  SurveyResponseRecord,
  UploadedFileItem,
} from '../types/survey';
import { PdfDirectSignModal } from './PdfDirectSignModal';
import { SignaturePadField } from './SignaturePadField';
import { RespondentSurveySkeleton } from './Skeletons';
import { formatJaDateTime } from './StatusLabel';

declare global {
  interface Window {
    turnstile?: {
      render: (
        container: HTMLElement | string,
        options: {
          sitekey: string;
          theme?: 'light' | 'dark' | 'auto';
          callback?: (token: string) => void;
          'expired-callback'?: () => void;
          'error-callback'?: () => void;
        }
      ) => string;
      reset: (widgetId?: string) => void;
      remove: (widgetId?: string) => void;
    };
  }
}

interface RespondentSurveyPageProps {
  slug: string;
}

const EASE_OUT_EXPO: [number, number, number, number] = [0.16, 1, 0.3, 1];

function buildAcceptString(cats?: AllowedFileCategory[]): string {
  if (!cats || cats.includes('any')) return '*/*';
  const parts: string[] = [];
  if (cats.includes('image')) parts.push('image/*');
  if (cats.includes('pdf')) parts.push('.pdf,application/pdf');
  if (cats.includes('document')) parts.push('.doc,.docx,.txt,.rtf');
  if (cats.includes('spreadsheet')) parts.push('.xls,.xlsx,.csv');
  return parts.join(',') || '*/*';
}

function formatFileSize(bytes: number): string {
  if (bytes >= 1024 * 1024) {
    return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
  }
  return `${Math.max(1, Math.ceil(bytes / 1024))} KB`;
}

export function RespondentSurveyPage({ slug }: RespondentSurveyPageProps) {
  const [data, setData] = useState<PublicSurveyAvailability | null>(null);
  const [loading, setLoading] = useState(true);
  const [notFoundError, setNotFoundError] = useState<string | null>(null);

  const [answers, setAnswers] = useState<Record<string, AnswerValue>>({});
  const [fieldErrors, setFieldErrors] = useState<Record<string, string>>({});
  const [submitError, setSubmitError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const [submittedInfo, setSubmittedInfo] = useState<{
    id: string;
    submittedAt: string;
    copyRequested?: boolean;
    copyEmail?: string;
    receiptToken?: string;
    signedDocumentsSnapshot?: SignedPdfDocumentRecord[];
    answersSnapshot: Record<string, AnswerValue>;
  } | null>(null);
  const [signedDocsByFileId, setSignedDocsByFileId] = useState<
    Record<string, SignedPdfDocumentRecord>
  >({});
  const [signingFileId, setSigningFileId] = useState<string | null>(null);
  const [signedDocError, setSignedDocError] = useState<string | null>(null);
  const [wantCopy, setWantCopy] = useState(false);
  const [copyEmail, setCopyEmail] = useState('');
  const [dragOverQuestionId, setDragOverQuestionId] = useState<string | null>(null);
  const [uploadingByQuestion, setUploadingByQuestion] = useState<
    Record<string, { fileName: string; progress: number }>
  >({});
  const [localPreviews, setLocalPreviews] = useState<Record<string, string>>({});

  // Cloudflare Turnstile state
  const turnstileContainerRef = useRef<HTMLDivElement | null>(null);
  const turnstileWidgetIdRef = useRef<string | null>(null);
  const [turnstileToken, setTurnstileToken] = useState<string | null>(null);
  const [turnstileError, setTurnstileError] = useState<string | null>(null);

  // Payer info for payment_only or paid forms without explicit email/name questions
  const [payerName, setPayerName] = useState('');
  const [payerEmail, setPayerEmail] = useState('');

  // In-domain Stripe PaymentIntents + PaymentElement state
  const [paymentSession, setPaymentSession] = useState<{
    responseId: string;
    submittedAt: string;
    receiptToken: string;
    clientSecret: string;
    publishableKey: string;
    paymentIntentId?: string;
    customerName?: string;
    customerEmail?: string;
    answersSnapshot: Record<string, AnswerValue>;
  } | null>(null);
  const stripeElementMountRef = useRef<HTMLDivElement | null>(null);
  const stripeInstanceRef = useRef<StripeJsInstance | null>(null);
  const stripeElementsRef = useRef<StripeElementsInstance | null>(null);
  const [stripeReady, setStripeReady] = useState(false);
  const [stripeMountError, setStripeMountError] = useState<string | null>(null);
  const [confirmingPayment, setConfirmingPayment] = useState(false);
  const [paymentCardError, setPaymentCardError] = useState<string | null>(null);

  const [verifyingPayment, setVerifyingPayment] = useState(false);
  const [paymentVerificationError, setPaymentVerificationError] = useState<string | null>(null);
  const [paymentCancelledBanner, setPaymentCancelledBanner] = useState(false);
  const [paidCompletion, setPaidCompletion] = useState<{
    status: SurveyPaymentStatus;
    payment: ResponsePaymentSummary | null;
    response: SurveyResponseRecord;
    sessionId?: string | null;
    paymentIntentId?: string | null;
    receiptToken: string;
  } | null>(null);
  const [receiptAddressee, setReceiptAddressee] = useState('');
  const [downloadingPdfType, setDownloadingPdfType] = useState<'copy' | 'receipt' | null>(null);
  const [pdfError, setPdfError] = useState<string | null>(null);
  const [completionCopyPdfUrl, setCompletionCopyPdfUrl] = useState<string | null>(null);
  const [completionReceiptPdfUrl, setCompletionReceiptPdfUrl] = useState<string | null>(null);

  // Multi-section navigation stack
  const [sectionHistory, setSectionHistory] = useState<string[]>([]);

  const verifyPaymentQuery = useCallback(
    async (
      responseId: string,
      receiptToken: string,
      opts?: {
        sessionId?: string | null;
        paymentIntentId?: string | null;
        customerName?: string;
        customerEmail?: string;
      }
    ) => {
      setVerifyingPayment(true);
      setPaymentVerificationError(null);
      try {
        if (opts?.paymentIntentId) {
          const confirmed = await api.confirmPublicPayment(slug, {
            responseId,
            paymentIntentId: opts.paymentIntentId,
            receiptToken,
            customerName: opts.customerName,
            customerEmail: opts.customerEmail,
          });
          setPaidCompletion({
            status: confirmed.status,
            payment: confirmed.payment,
            response: confirmed.response,
            paymentIntentId: opts.paymentIntentId,
            receiptToken,
          });
          setReceiptAddressee(confirmed.payment?.customerName || opts.customerName || '');
          try {
            window.sessionStorage.removeItem(`kikuform_pending_pay_${slug}`);
          } catch {
            // ignore
          }
          return;
        }
        const res = await api.getPublicPaymentStatus(slug, {
          responseId,
          sessionId: opts?.sessionId,
          receiptToken,
        });
        setPaidCompletion({
          status: res.status,
          payment: res.payment,
          response: res.response,
          sessionId: opts?.sessionId,
          receiptToken,
        });
        setReceiptAddressee(res.payment?.customerName || '');
      } catch (err) {
        setPaymentVerificationError(
          err instanceof Error ? err.message : 'お支払い状況の確認に失敗しました。'
        );
      } finally {
        setVerifyingPayment(false);
      }
    },
    [slug]
  );

  useEffect(() => {
    let active = true;
    setLoading(true);
    setNotFoundError(null);
    setSubmittedInfo(null);
    setPaymentSession(null);
    setPaidCompletion(null);
    setPaymentVerificationError(null);
    setPaymentCancelledBanner(false);
    setPaymentCardError(null);
    setStripeMountError(null);
    setTurnstileToken(null);
    setTurnstileError(null);
    setAnswers({});
    setPayerName('');
    setPayerEmail('');
    setFieldErrors({});
    setSubmitError(null);
    setWantCopy(false);
    setCopyEmail('');

    const searchParams =
      typeof window !== 'undefined' ? new URLSearchParams(window.location.search) : null;
    const payState = searchParams?.get('payment');
    const qSessionId = searchParams?.get('session_id');
    const qPaymentIntentId = searchParams?.get('payment_intent');
    const qResponseId = searchParams?.get('response_id');
    const qReceiptToken = searchParams?.get('receipt_token');

    if (payState === 'cancelled') {
      setPaymentCancelledBanner(true);
    }

    const pendingStored: {
      responseId?: string;
      receiptToken?: string;
      customerName?: string;
      customerEmail?: string;
    } | null = (() => {
      try {
        const rawStored = window.sessionStorage.getItem(`kikuform_pending_pay_${slug}`);
        if (rawStored) {
          return JSON.parse(rawStored) as {
            responseId?: string;
            receiptToken?: string;
            customerName?: string;
            customerEmail?: string;
          };
        }
      } catch {
        // ignore storage errors
      }
      return null;
    })();

    api
      .getPublicSurvey(slug)
      .then((res) => {
        if (!active) return;
        setData(res);
        const firstSec = res.survey.sections?.[0]?.id ?? 'sec_1';
        setSectionHistory([firstSec]);
        const effectiveResponseId = qResponseId || pendingStored?.responseId;
        const effectiveReceiptToken = qReceiptToken || pendingStored?.receiptToken;
        if (qPaymentIntentId && effectiveResponseId && effectiveReceiptToken) {
          void verifyPaymentQuery(effectiveResponseId, effectiveReceiptToken, {
            paymentIntentId: qPaymentIntentId,
            customerName: pendingStored?.customerName,
            customerEmail: pendingStored?.customerEmail,
          });
        } else if (payState === 'success' && qResponseId && qReceiptToken) {
          void verifyPaymentQuery(qResponseId, qReceiptToken, { sessionId: qSessionId });
        }
      })
      .catch((err) => {
        if (active) {
          setData(null);
          setNotFoundError(
            err instanceof Error ? err.message : 'ページを取得できませんでした。'
          );
        }
      })
      .finally(() => {
        if (active) setLoading(false);
      });

    return () => {
      active = false;
    };
  }, [slug, verifyPaymentQuery]);

  // Mount in-domain Stripe PaymentElement whenever paymentSession becomes active
  useEffect(() => {
    if (!paymentSession) {
      stripeInstanceRef.current = null;
      stripeElementsRef.current = null;
      setStripeReady(false);
      return;
    }

    let cancelled = false;
    let paymentEl: { unmount: () => void; destroy: () => void } | null = null;
    setStripeReady(false);
    setStripeMountError(null);
    setPaymentCardError(null);

    createStripeClient(paymentSession.publishableKey)
      .then((stripe) => {
        if (cancelled) return;
        const container = stripeElementMountRef.current;
        if (!container) return;
        const elements = stripe.elements({
          clientSecret: paymentSession.clientSecret,
          locale: 'ja',
          appearance: {
            theme: 'stripe',
            variables: {
              colorPrimary: '#005aa0',
              colorBackground: '#ffffff',
              colorText: '#000000',
              borderRadius: '6px',
            },
          },
        });
        const el = elements.create('payment', { layout: 'tabs' });
        el.mount(container);
        paymentEl = el;
        stripeInstanceRef.current = stripe;
        stripeElementsRef.current = elements;
        setStripeReady(true);
      })
      .catch((err) => {
        if (!cancelled) {
          setStripeMountError(
            err instanceof Error
              ? err.message
              : 'カード決済フォームの読み込みに失敗しました。再読み込みして再度お試しください。'
          );
        }
      });

    return () => {
      cancelled = true;
      if (paymentEl) {
        try {
          paymentEl.unmount();
          paymentEl.destroy();
        } catch {
          // ignore
        }
      }
      stripeInstanceRef.current = null;
      stripeElementsRef.current = null;
    };
  }, [paymentSession]);

  const sections = useMemo(() => {
    if (!data?.survey) return [];
    return data.survey.sections?.length
      ? data.survey.sections
      : [{ id: 'sec_1', title: 'セクション 1' }];
  }, [data?.survey]);

  const currentSectionId = sectionHistory[sectionHistory.length - 1] ?? sections[0]?.id ?? 'sec_1';
  const currentSectionIdx = Math.max(
    0,
    sections.findIndex((s) => s.id === currentSectionId)
  );
  const currentSection = sections[currentSectionIdx];

  const visibleQuestions = useMemo(() => {
    if (!data?.survey?.questions) return [];
    if (sections.length <= 1) return data.survey.questions;
    return data.survey.questions.filter(
      (q) => (q.sectionId || sections[0].id) === currentSectionId
    );
  }, [data?.survey?.questions, sections, currentSectionId]);

  const clearError = (questionId: string) => {
    setFieldErrors((prev) => {
      if (!prev[questionId]) return prev;
      const copy = { ...prev };
      delete copy[questionId];
      return copy;
    });
  };

  const setAnswer = (questionId: string, value: AnswerValue | undefined) => {
    setAnswers((prev) => {
      if (value === undefined) {
        const copy = { ...prev };
        delete copy[questionId];
        return copy;
      }
      return { ...prev, [questionId]: value };
    });
    clearError(questionId);
  };

  const handleRadioOther = (questionId: string, selected: string, otherText?: string) => {
    if (selected === OTHER_OPTION_TOKEN) {
      setAnswer(questionId, { selected: OTHER_OPTION_TOKEN, otherText: otherText ?? '' });
    } else {
      setAnswer(questionId, selected);
    }
  };

  const toggleCheckboxOption = (q: Question, option: string) => {
    setAnswers((prev) => {
      const currentRaw = prev[q.id];
      let selected: string[] = [];
      let otherText = '';
      if (Array.isArray(currentRaw)) {
        selected = currentRaw as string[];
      } else if (currentRaw && typeof currentRaw === 'object' && 'selected' in currentRaw) {
        const obj = currentRaw as OtherMultiChoiceAnswer;
        selected = obj.selected ?? [];
        otherText = obj.otherText ?? '';
      }

      const exists = selected.includes(option);
      const nextSelected = exists ? selected.filter((v) => v !== option) : [...selected, option];

      if (q.allowOther && nextSelected.includes(OTHER_OPTION_TOKEN)) {
        return { ...prev, [q.id]: { selected: nextSelected, otherText } };
      }
      return { ...prev, [q.id]: nextSelected };
    });
    clearError(q.id);
  };

  const setCheckboxOtherText = (questionId: string, otherText: string) => {
    setAnswers((prev) => {
      const currentRaw = prev[questionId];
      let selected: string[] = [];
      if (Array.isArray(currentRaw)) selected = currentRaw as string[];
      else if (currentRaw && typeof currentRaw === 'object' && 'selected' in currentRaw) {
        selected = (currentRaw as OtherMultiChoiceAnswer).selected ?? [];
      }
      if (!selected.includes(OTHER_OPTION_TOKEN)) {
        selected = [...selected, OTHER_OPTION_TOKEN];
      }
      return { ...prev, [questionId]: { selected, otherText } };
    });
    clearError(questionId);
  };

  const setChoiceGridCell = (q: Question, rowLabel: string, colLabel: string) => {
    setAnswers((prev) => {
      const current =
        prev[q.id] && typeof prev[q.id] === 'object' && !Array.isArray(prev[q.id])
          ? { ...(prev[q.id] as Record<string, string>) }
          : {};
      if (q.limitOnePerColumn) {
        for (const [k, v] of Object.entries(current)) {
          if (v === colLabel && k !== rowLabel) {
            delete current[k];
          }
        }
      }
      current[rowLabel] = colLabel;
      return { ...prev, [q.id]: current };
    });
    clearError(q.id);
  };

  const toggleCheckboxGridCell = (questionId: string, rowLabel: string, colLabel: string) => {
    setAnswers((prev) => {
      const current =
        prev[questionId] && typeof prev[questionId] === 'object' && !Array.isArray(prev[questionId])
          ? { ...(prev[questionId] as Record<string, string[]>) }
          : {};
      const rowCols = Array.isArray(current[rowLabel]) ? [...current[rowLabel]] : [];
      const idx = rowCols.indexOf(colLabel);
      if (idx >= 0) rowCols.splice(idx, 1);
      else rowCols.push(colLabel);
      current[rowLabel] = rowCols;
      return { ...prev, [questionId]: current };
    });
    clearError(questionId);
  };

  const processSelectedFiles = async (q: Question, filesInput: FileList | File[]) => {
    const fileArray = Array.from(filesInput);
    if (fileArray.length === 0) return;

    const maxFiles = q.maxFiles ?? 5;
    const maxMb = Math.min(25, Math.max(1, q.maxFileSizeMb ?? 25));
    const maxBytes = maxMb * 1024 * 1024;
    const existing = Array.isArray(answers[q.id]) ? (answers[q.id] as UploadedFileItem[]) : [];
    const nextFiles: UploadedFileItem[] = [...existing];
    let errorMsg: string | null = null;

    clearError(q.id);

    for (let i = 0; i < fileArray.length; i++) {
      const file = fileArray[i];
      if (nextFiles.length >= maxFiles) {
        errorMsg = `最大 ${maxFiles} ファイルまでアップロードできます。`;
        break;
      }
      if (file.size > maxBytes) {
        errorMsg = `「${file.name}」が上限サイズ（${maxMb}MB）を超えています。`;
        continue;
      }
      const displayLabel =
        fileArray.length > 1 ? `(${i + 1}/${fileArray.length}) ${file.name}` : file.name;
      try {
        setUploadingByQuestion((prev) => ({
          ...prev,
          [q.id]: { fileName: displayLabel, progress: 0 },
        }));
        const uploaded = await api.uploadSurveyFile(slug, q.id, file, (progress) => {
          setUploadingByQuestion((prev) => ({
            ...prev,
            [q.id]: { fileName: displayLabel, progress },
          }));
        });
        if (uploaded.id && file.type.startsWith('image/')) {
          const previewUrl = URL.createObjectURL(file);
          setLocalPreviews((prev) => ({ ...prev, [uploaded.id!]: previewUrl }));
        }
        nextFiles.push(uploaded);
        setAnswer(q.id, [...nextFiles]);
      } catch (err) {
        errorMsg =
          err instanceof Error ? err.message : `「${file.name}」のアップロードに失敗しました。`;
      } finally {
        setUploadingByQuestion((prev) => {
          const copy = { ...prev };
          delete copy[q.id];
          return copy;
        });
      }
    }

    if (errorMsg) {
      setFieldErrors((prev) => ({ ...prev, [q.id]: errorMsg! }));
    }
  };

  const handleFileChange = async (q: Question, e: ChangeEvent<HTMLInputElement>) => {
    if (e.target.files) {
      await processSelectedFiles(q, e.target.files);
    }
    e.target.value = '';
  };

  const handleFileDrop = async (q: Question, e: DragEvent<HTMLLabelElement>) => {
    e.preventDefault();
    setDragOverQuestionId(null);
    if (e.dataTransfer.files) {
      await processSelectedFiles(q, e.dataTransfer.files);
    }
  };

  const removeUploadedFile = (questionId: string, index: number) => {
    setAnswers((prev) => {
      const existing = Array.isArray(prev[questionId]) ? (prev[questionId] as UploadedFileItem[]) : [];
      const removed = existing[index];
      if (removed?.id && localPreviews[removed.id]) {
        URL.revokeObjectURL(localPreviews[removed.id]);
        setLocalPreviews((p) => {
          const copy = { ...p };
          delete copy[removed.id!];
          return copy;
        });
      }
      return { ...prev, [questionId]: existing.filter((_, idx) => idx !== index) };
    });
    clearError(questionId);
  };

  const validateSectionQuestions = (questionsToCheck: Question[]): string | null => {
    const errors: Record<string, string> = {};
    let firstInvalidId: string | null = null;
    for (const q of questionsToCheck) {
      const check = validateQuestionAnswer(q, answers[q.id]);
      if (check.error) {
        errors[q.id] = check.error;
        if (!firstInvalidId) firstInvalidId = q.id;
      }
    }
    setFieldErrors((prev) => ({ ...prev, ...errors }));
    return firstInvalidId;
  };

  const nextTarget = useMemo(() => {
    if (!currentSection) return '__submit__';
    return resolveNextSectionId(
      currentSection,
      currentSectionIdx,
      sections,
      visibleQuestions,
      answers
    );
  }, [currentSection, currentSectionIdx, sections, visibleQuestions, answers]);

  const isLastStep = nextTarget === '__submit__';
  const turnstileSiteKey = data?.available ? data.survey.turnstileSiteKey || null : null;

  useEffect(() => {
    if (
      !turnstileSiteKey ||
      !isLastStep ||
      submittedInfo ||
      paymentSession ||
      paidCompletion ||
      verifyingPayment
    ) {
      return;
    }

    let cancelled = false;
    let pollTimer: ReturnType<typeof setInterval> | null = null;

    const mountWidget = () => {
      if (cancelled) return;
      const container = turnstileContainerRef.current;
      if (!container || !window.turnstile) return;
      if (turnstileWidgetIdRef.current) {
        try {
          window.turnstile.remove(turnstileWidgetIdRef.current);
        } catch {
          // ignore
        }
        turnstileWidgetIdRef.current = null;
      }
      setTurnstileToken(null);
      setTurnstileError(null);
      try {
        turnstileWidgetIdRef.current = window.turnstile.render(container, {
          sitekey: turnstileSiteKey,
          theme: 'light',
          callback: (tok: string) => {
            if (!cancelled) {
              setTurnstileToken(tok);
              setTurnstileError(null);
            }
          },
          'expired-callback': () => {
            if (!cancelled) {
              setTurnstileToken(null);
            }
          },
          'error-callback': () => {
            if (!cancelled) {
              setTurnstileToken(null);
              setTurnstileError('セキュリティ検証を読み込めませんでした。ページを再読み込みしてください。');
            }
          },
        });
      } catch {
        setTurnstileError('Turnstile の初期化に失敗しました。');
      }
    };

    if (window.turnstile) {
      mountWidget();
    } else {
      const scriptSelector = 'script[data-cf-turnstile="true"]';
      let scriptEl = document.querySelector<HTMLScriptElement>(scriptSelector);
      if (!scriptEl) {
        scriptEl = document.createElement('script');
        scriptEl.src = 'https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit';
        scriptEl.async = true;
        scriptEl.defer = true;
        scriptEl.dataset.cfTurnstile = 'true';
        document.head.appendChild(scriptEl);
      }
      pollTimer = setInterval(() => {
        if (window.turnstile) {
          if (pollTimer) clearInterval(pollTimer);
          pollTimer = null;
          mountWidget();
        }
      }, 150);
    }

    return () => {
      cancelled = true;
      if (pollTimer) clearInterval(pollTimer);
      if (turnstileWidgetIdRef.current && window.turnstile) {
        try {
          window.turnstile.remove(turnstileWidgetIdRef.current);
        } catch {
          // ignore
        }
        turnstileWidgetIdRef.current = null;
      }
    };
  }, [turnstileSiteKey, isLastStep, submittedInfo, paymentSession, paidCompletion, verifyingPayment]);

  const emailQuestions = useMemo(() => {
    const qs = data?.available ? data.survey.questions : [];
    return qs.filter((item) => {
      const t = toCanonicalType(item.type);
      return t === 'email' || (t === 'short_text' && item.textFormat === 'email');
    });
  }, [data]);

  const fullNameQuestions = useMemo(() => {
    const qs = data?.available ? data.survey.questions : [];
    return qs.filter((item) => toCanonicalType(item.type) === 'full_name');
  }, [data]);

  const extractEmailFromQuestionAnswers = useCallback(
    (ansMap: Record<string, AnswerValue>): string | undefined => {
      for (const eq of emailQuestions) {
        const raw = ansMap[eq.id];
        if (typeof raw === 'string') {
          const normalized = raw.trim().toLowerCase();
          if (normalized && normalized.length <= 254 && STRICT_EMAIL_RE.test(normalized)) {
            return normalized;
          }
        }
      }
      return undefined;
    },
    [emailQuestions]
  );

  const extractNameFromQuestionAnswers = useCallback(
    (ansMap: Record<string, AnswerValue>): string | undefined => {
      for (const nq of fullNameQuestions) {
        const raw = ansMap[nq.id];
        if (typeof raw === 'string') {
          const trimmed = raw.trim();
          if (trimmed) return trimmed.slice(0, 100);
        }
      }
      return undefined;
    },
    [fullNameQuestions]
  );

  useEffect(() => {
    const survey = data?.survey;
    if (!survey || (!paidCompletion?.response && !submittedInfo)) {
      setCompletionCopyPdfUrl(null);
      setCompletionReceiptPdfUrl(null);
      return;
    }

    let cancelled = false;
    let builtCopyUrl: string | null = null;
    let builtReceiptUrl: string | null = null;

    setCompletionCopyPdfUrl(null);
    setCompletionReceiptPdfUrl(null);

    const timer = window.setTimeout(() => {
      void (async () => {
        try {
          const { buildResponseCopyPdfBlobUrl, buildReceiptPdfBlobUrl } = await import(
            '../lib/pdfExport'
          );
          if (paidCompletion?.response) {
            const copyUrl = await buildResponseCopyPdfBlobUrl({
              survey,
              response: {
                id: paidCompletion.response.id,
                surveyId: survey.id,
                answers: paidCompletion.response.answers,
                submittedAt: paidCompletion.response.submittedAt,
                userAgentOrMeta: null,
                payment: paidCompletion.payment,
              },
              payment: paidCompletion.payment,
              issuer: survey.issuer ?? paidCompletion.payment?.issuer ?? null,
              referenceFiles: survey.referenceFiles,
            });
            if (cancelled) {
              URL.revokeObjectURL(copyUrl);
            } else {
              builtCopyUrl = copyUrl;
              setCompletionCopyPdfUrl(copyUrl);
            }

            const pay = paidCompletion.payment;
            const canIssueReceipt =
              Boolean(pay && pay.status === 'paid' && survey.payment?.issueReceipt !== false);
            if (canIssueReceipt && pay) {
              const receiptUrl = await buildReceiptPdfBlobUrl({
                surveyTitle: survey.title,
                responseId: paidCompletion.response.id,
                submittedAt: paidCompletion.response.submittedAt,
                payment: pay,
                issuer: survey.issuer ?? pay.issuer ?? null,
                customAddressee: receiptAddressee.trim() || undefined,
              });
              if (cancelled) {
                URL.revokeObjectURL(receiptUrl);
              } else {
                builtReceiptUrl = receiptUrl;
                setCompletionReceiptPdfUrl(receiptUrl);
              }
            }
          } else if (submittedInfo) {
            const copyUrl = await buildResponseCopyPdfBlobUrl({
              survey,
              response: {
                id: submittedInfo.id,
                surveyId: survey.id,
                answers: submittedInfo.answersSnapshot,
                submittedAt: submittedInfo.submittedAt,
                userAgentOrMeta: null,
              },
              issuer: survey.issuer ?? null,
              referenceFiles: survey.referenceFiles,
            });
            if (cancelled) {
              URL.revokeObjectURL(copyUrl);
            } else {
              builtCopyUrl = copyUrl;
              setCompletionCopyPdfUrl(copyUrl);
            }
          }
        } catch {
          // Ignore background pre-build error
        }
      })();
    }, 120);

    return () => {
      cancelled = true;
      window.clearTimeout(timer);
      if (builtCopyUrl) URL.revokeObjectURL(builtCopyUrl);
      if (builtReceiptUrl) URL.revokeObjectURL(builtReceiptUrl);
    };
  }, [data?.survey, paidCompletion, submittedInfo, receiptAddressee]);

  const handleDownloadAnswerCopy = async (
    responseId: string,
    submittedAt: string,
    answersSnapshot: Record<string, AnswerValue>,
    payment?: ResponsePaymentSummary | null
  ) => {
    if (!data?.survey) return;
    setPdfError(null);
    setDownloadingPdfType('copy');
    try {
      const { downloadResponseCopyPdf } = await import('../lib/pdfExport');
      await downloadResponseCopyPdf({
        survey: data.survey,
        response: {
          id: responseId,
          surveyId: data.survey.id,
          answers: answersSnapshot,
          submittedAt,
          userAgentOrMeta: null,
          payment,
        },
        payment,
        issuer: data.survey.issuer ?? payment?.issuer ?? null,
        referenceFiles: data.survey.referenceFiles,
      });
    } catch (err) {
      setPdfError(err instanceof Error ? err.message : '回答控えPDFの出力に失敗しました。');
    } finally {
      setDownloadingPdfType(null);
    }
  };

  const fetchPublicPdfBytes = useCallback(async () => {
    if (!signingFileId) throw new Error('PDFファイルが指定されていません。');
    return await api.fetchPdfBytes(null, api.getPublicReferenceFileUrl(slug, signingFileId));
  }, [slug, signingFileId]);

  const handleDownloadPaidReceipt = async (
    responseId: string,
    submittedAt: string,
    payment: ResponsePaymentSummary
  ) => {
    if (!data?.survey) return;
    setPdfError(null);
    setDownloadingPdfType('receipt');
    try {
      const { downloadReceiptPdf } = await import('../lib/pdfExport');
      await downloadReceiptPdf({
        surveyTitle: data.survey.title,
        responseId,
        submittedAt,
        payment,
        issuer: data.survey.issuer ?? payment.issuer ?? null,
        customAddressee: receiptAddressee.trim() || undefined,
      });
    } catch (err) {
      setPdfError(err instanceof Error ? err.message : '領収書PDFの出力に失敗しました。');
    } finally {
      setDownloadingPdfType(null);
    }
  };

  const handleNextOrSubmit = async (e: FormEvent) => {
    e.preventDefault();
    if (!data?.survey) return;
    setSubmitError(null);
    setTurnstileError(null);

    const firstInvalidId = validateSectionQuestions(visibleQuestions);
    if (firstInvalidId) {
      setSubmitError('入力が必要な項目があります。赤枠で表示された質問をご確認ください。');
      document.getElementById(`question-card-${firstInvalidId}`)?.scrollIntoView({
        behavior: 'smooth',
        block: 'center',
      });
      return;
    }

    if (!isLastStep) {
      setSectionHistory((prev) => [...prev, nextTarget]);
      window.scrollTo({ top: 0, behavior: 'smooth' });
      return;
    }

    const isPaymentRequiredFlow = Boolean(data.survey.payment?.enabled && data.survey.payment.amount > 0);
    const hasEmailQuestion = emailQuestions.length > 0;
    const hasFullNameQuestion = fullNameQuestions.length > 0;
    const answerEmail = extractEmailFromQuestionAnswers(answers);
    const answerName = extractNameFromQuestionAnswers(answers);
    const shouldValidatePayerInputs =
      isPaymentRequiredFlow &&
      (data.survey.formMode === 'payment_only' || Boolean(data.survey.payment?.payerRequired));

    let cleanPayerName: string | undefined = answerName;
    let cleanPayerEmail: string | undefined = answerEmail;

    if (shouldValidatePayerInputs) {
      const showNameInput = data.survey.payment?.showPayerName !== false && !hasFullNameQuestion;
      const showEmailInput =
        !hasEmailQuestion &&
        (data.survey.formMode === 'payment_only' || data.survey.payment?.sendReceiptEmail !== false);
      const trimmedName = showNameInput ? payerName.trim() : answerName || '';
      const normalizedEmail = showEmailInput ? payerEmail.trim().toLowerCase() : answerEmail || '';
      const emailRequiredForReceipt =
        showEmailInput &&
        data.survey.formMode === 'payment_only' &&
        data.survey.payment?.sendReceiptEmail !== false;
      if (emailRequiredForReceipt && !normalizedEmail) {
        setFieldErrors((prev) => ({
          ...prev,
          payerEmail: '領収書メールの送付先メールアドレスを入力してください。',
        }));
        setSubmitError('お支払い者情報（メールアドレス）をご入力ください。');
        document.getElementById('payer-info-card')?.scrollIntoView({ behavior: 'smooth', block: 'center' });
        return;
      }
      if (normalizedEmail && (normalizedEmail.length > 254 || !STRICT_EMAIL_RE.test(normalizedEmail))) {
        setFieldErrors((prev) => ({
          ...prev,
          payerEmail: '有効なメールアドレス（name@example.com）を入力してください。',
        }));
        setSubmitError('メールアドレスの形式をご確認ください。');
        document.getElementById('payer-info-card')?.scrollIntoView({ behavior: 'smooth', block: 'center' });
        return;
      }
      if (trimmedName) cleanPayerName = trimmedName;
      if (normalizedEmail) cleanPayerEmail = normalizedEmail;
    }

    let trimmedCopyEmail: string | undefined;
    if (data.survey.allowRespondentCopy) {
      if (hasEmailQuestion) {
        trimmedCopyEmail = answerEmail;
      } else if (wantCopy) {
        const normalizedCopy = copyEmail.trim().toLowerCase();
        if (!normalizedCopy || normalizedCopy.length > 254 || !STRICT_EMAIL_RE.test(normalizedCopy)) {
          setFieldErrors((prev) => ({
            ...prev,
            copyEmail: '有効なメールアドレス（name@example.com）を入力してください。',
          }));
          setSubmitError('回答コピーの送信先メールアドレスを確認してください。');
          document.getElementById('respondent-copy-email')?.scrollIntoView({
            behavior: 'smooth',
            block: 'center',
          });
          return;
        }
        trimmedCopyEmail = normalizedCopy;
      }
    }

    // Validate required PDF direct signature slots before final submission
    setSignedDocError(null);
    const refFiles = data.survey.referenceFiles ?? [];
    for (const rf of refFiles) {
      const reqSlots = (rf.signatureSlots ?? []).filter(
        (s) => s.kind === 'respondent_signature' && s.required !== false
      );
      if (reqSlots.length > 0) {
        const rec = signedDocsByFileId[rf.id];
        const signedIds = new Set((rec?.signatures ?? []).map((s) => s.slotId));
        const missing = reqSlots.find((s) => !signedIds.has(s.id));
        if (missing) {
          const msg = `「${rf.fileName}」の必須サイン欄${missing.label ? `（${missing.label}）` : ''}に直接署名してください。`;
          setSignedDocError(msg);
          setSubmitError(msg);
          document.getElementById('reference-docs-section')?.scrollIntoView({
            behavior: 'smooth',
            block: 'center',
          });
          return;
        }
      }
    }

    if (turnstileSiteKey && !turnstileToken) {
      setTurnstileError('セキュリティ確認（私はロボットではありません）を完了してください。');
      setSubmitError('セキュリティ確認を完了してから送信してください。');
      document.getElementById('turnstile-widget-box')?.scrollIntoView({
        behavior: 'smooth',
        block: 'center',
      });
      return;
    }

    setSubmitting(true);
    try {
      const snapshot = { ...answers };
      const signedDocsList = Object.values(signedDocsByFileId);
      const res = await api.submitSurveyResponse(
        slug,
        snapshot,
        trimmedCopyEmail,
        turnstileToken,
        cleanPayerName || cleanPayerEmail
          ? { name: cleanPayerName, email: cleanPayerEmail }
          : undefined,
        signedDocsList
      );
      if (res.paymentRequired && res.clientSecret && res.publishableKey) {
        setPaymentSession({
          responseId: res.id,
          submittedAt: res.submittedAt,
          receiptToken: res.receiptToken ?? '',
          clientSecret: res.clientSecret,
          publishableKey: res.publishableKey,
          paymentIntentId: res.paymentIntentId,
          customerName: cleanPayerName,
          customerEmail: cleanPayerEmail,
          answersSnapshot: snapshot,
        });
        try {
          window.sessionStorage.setItem(
            `kikuform_pending_pay_${slug}`,
            JSON.stringify({
              responseId: res.id,
              receiptToken: res.receiptToken ?? '',
              customerName: cleanPayerName,
              customerEmail: cleanPayerEmail,
            })
          );
        } catch {
          // ignore storage errors
        }
        window.scrollTo({ top: 0, behavior: 'smooth' });
        return;
      }
      setSubmittedInfo({
        id: res.id,
        submittedAt: res.submittedAt,
        copyRequested: res.copyRequested,
        copyEmail: trimmedCopyEmail,
        receiptToken: res.receiptToken,
        signedDocumentsSnapshot: signedDocsList,
        answersSnapshot: snapshot,
      });
      window.scrollTo({ top: 0, behavior: 'smooth' });
    } catch (err) {
      if (turnstileWidgetIdRef.current && window.turnstile) {
        try {
          window.turnstile.reset(turnstileWidgetIdRef.current);
        } catch {
          // ignore
        }
        setTurnstileToken(null);
      }
      if (err instanceof ApiError) {
        if (err.fieldErrors) setFieldErrors(err.fieldErrors);
        setSubmitError(err.message);
      } else {
        setSubmitError('送信中にエラーが発生しました。ネットワークをご確認のうえ再度お試しください。');
      }
    } finally {
      setSubmitting(false);
    }
  };

  const handleConfirmInDomainPayment = async (e: FormEvent) => {
    e.preventDefault();
    if (!paymentSession || confirmingPayment) return;
    const stripe = stripeInstanceRef.current;
    const elements = stripeElementsRef.current;
    if (!stripe || !elements) {
      setPaymentCardError('決済モジュールの準備が完了していません。数秒お待ちください。');
      return;
    }

    setConfirmingPayment(true);
    setPaymentCardError(null);
    try {
      const returnUrl = `${window.location.origin}/s/${encodeURIComponent(slug)}?response_id=${encodeURIComponent(paymentSession.responseId)}&receipt_token=${encodeURIComponent(paymentSession.receiptToken)}`;
      const confirmRes = await stripe.confirmPayment({
        elements,
        confirmParams: {
          return_url: returnUrl,
        },
        redirect: 'if_required',
      });

      if (confirmRes.error) {
        setPaymentCardError(
          confirmRes.error.message || 'カード決済に失敗しました。カード情報をご確認のうえ再度お試しください。'
        );
        return;
      }

      const piId = confirmRes.paymentIntent?.id || paymentSession.paymentIntentId;
      if (!piId) {
        setPaymentCardError('決済トランザクションIDを確認できませんでした。');
        return;
      }

      const confirmed = await api.confirmPublicPayment(slug, {
        responseId: paymentSession.responseId,
        paymentIntentId: piId,
        receiptToken: paymentSession.receiptToken,
        customerName: paymentSession.customerName,
        customerEmail: paymentSession.customerEmail,
      });

      try {
        window.sessionStorage.removeItem(`kikuform_pending_pay_${slug}`);
      } catch {
        // ignore
      }

      setPaidCompletion({
        status: confirmed.status,
        payment: confirmed.payment,
        response: confirmed.response,
        paymentIntentId: piId,
        receiptToken: paymentSession.receiptToken,
      });
      setReceiptAddressee(confirmed.payment?.customerName || paymentSession.customerName || '');
      setPaymentSession(null);
      window.scrollTo({ top: 0, behavior: 'smooth' });
    } catch (err) {
      setPaymentCardError(
        err instanceof Error ? err.message : 'お支払い確定処理中にエラーが発生しました。'
      );
    } finally {
      setConfirmingPayment(false);
    }
  };

  const handleBackSection = () => {
    if (sectionHistory.length <= 1) return;
    setSubmitError(null);
    setSectionHistory((prev) => prev.slice(0, -1));
    window.scrollTo({ top: 0, behavior: 'smooth' });
  };

  if (loading) {
    return <RespondentSurveySkeleton />;
  }

  if (notFoundError || !data) {
    return (
      <main className="max-w-lg mx-auto px-0 sm:px-6 py-0 sm:py-16">
        <motion.div
          initial={{ opacity: 0, y: 14, scale: 0.98 }}
          animate={{ opacity: 1, y: 0, scale: 1 }}
          transition={{ duration: 0.35, ease: EASE_OUT_EXPO }}
          className="bg-white border-0 sm:border sm:border-gray-200 rounded-none sm:rounded-lg shadow-none sm:shadow-sm overflow-hidden"
        >
          <div className="h-2.5 bg-[#005aa0] w-full" />
          <div className="p-6 sm:p-9 text-center space-y-3">
            <div className="w-12 h-12 rounded-md bg-slate-100 border border-slate-200 flex items-center justify-center mx-auto text-black">
              <AlertCircle className="w-6 h-6" aria-hidden="true" />
            </div>
            <h1 className="text-xl font-bold text-black">アンケートが見つかりません</h1>
            <p className="text-[15px] text-black leading-relaxed break-words [overflow-wrap:anywhere]">
              {notFoundError || 'URLが変更されたか、公開が終了した可能性があります。案内元のURLをもう一度ご確認ください。'}
            </p>
          </div>
        </motion.div>
      </main>
    );
  }

  if (!data.available) {
    const icon =
      data.reason === 'draft' ? (
        <FileEdit className="w-6 h-6 text-amber-700" aria-hidden="true" />
      ) : data.reason === 'expired' ? (
        <Clock className="w-6 h-6 text-amber-700" aria-hidden="true" />
      ) : (
        <Lock className="w-6 h-6 text-black" aria-hidden="true" />
      );

    const statusHeading =
      data.reason === 'draft'
        ? 'このアンケートは現在準備中です'
        : data.reason === 'expired'
          ? '回答受付期限が終了しました'
          : 'このアンケートは回答受付を終了しました';

    const statusMessage =
      data.reason === 'draft'
        ? '公開準備が完了するまで回答はできません。しばらくお待ちください。'
        : data.reason === 'expired' && data.survey.closesAt
          ? `回答期限（${formatJaDateTime(data.survey.closesAt)}）を過ぎたため、受付を締め切りました。`
          : '現在、新しい回答は受け付けていません。';

    return (
      <main className="max-w-lg mx-auto px-0 sm:px-6 py-0 sm:py-16">
        <motion.div
          initial={{ opacity: 0, y: 14, scale: 0.98 }}
          animate={{ opacity: 1, y: 0, scale: 1 }}
          transition={{ duration: 0.35, ease: EASE_OUT_EXPO }}
          className="bg-white border-0 sm:border sm:border-gray-200 rounded-none sm:rounded-lg shadow-none sm:shadow-sm overflow-hidden"
        >
          <div className="h-2.5 bg-[#005aa0] w-full" />
          <div className="p-6 sm:p-9 text-center space-y-3">
            <div className="w-12 h-12 rounded-md bg-white border border-slate-200 flex items-center justify-center mx-auto">
              {icon}
            </div>
            <h1 className="text-xl font-bold text-black break-words [overflow-wrap:anywhere]">
              {data.survey.title}
            </h1>
            <p className="text-base font-bold text-black pt-2">{statusHeading}</p>
            <p className="text-[15px] text-black leading-relaxed break-words [overflow-wrap:anywhere]">
              {statusMessage}
            </p>
          </div>
        </motion.div>
      </main>
    );
  }

  if (verifyingPayment) {
    return (
      <main className="max-w-lg mx-auto px-0 sm:px-6 py-0 sm:py-16">
        <div className="bg-white border-0 sm:border sm:border-gray-200 rounded-none sm:rounded-lg shadow-none sm:shadow-sm overflow-hidden">
          <div className="h-2.5 bg-[#005aa0] w-full" />
          <div className="p-6 sm:p-8 text-center space-y-3">
            <Loader2 className="w-8 h-8 animate-spin text-[#005aa0] mx-auto" aria-hidden="true" />
            <h1 className="text-lg font-bold text-black">決済状況を確認しています...</h1>
            <p className="text-sm text-black">
              オンライン決済の完了を確認し、領収書データを用意しています。
            </p>
          </div>
        </div>
      </main>
    );
  }

  if (paymentVerificationError) {
    return (
      <main className="max-w-lg mx-auto px-0 sm:px-6 py-0 sm:py-16">
        <div className="bg-white border-0 sm:border sm:border-gray-200 rounded-none sm:rounded-lg shadow-none sm:shadow-sm overflow-hidden">
          <div className="h-2.5 bg-[#005aa0] w-full" />
          <div className="p-6 sm:p-9 text-center space-y-4">
            <AlertCircle className="w-10 h-10 text-red-600 mx-auto" aria-hidden="true" />
            <h1 className="text-xl font-bold text-black">決済状況の確認に失敗しました</h1>
            <p className="text-sm text-black leading-relaxed break-words [overflow-wrap:anywhere]">
              {paymentVerificationError}
            </p>
          </div>
        </div>
      </main>
    );
  }

  if (paidCompletion) {
    const pay = paidCompletion.payment;
    const isPaid = paidCompletion.status === 'paid' && Boolean(pay);
    const canDownloadReceipt = isPaid && pay && data.survey.payment?.issueReceipt !== false;

    return (
      <main className="max-w-xl mx-auto px-0 sm:px-6 py-0 sm:py-10">
        <div className="bg-white border-0 sm:border sm:border-gray-200 rounded-none sm:rounded-lg shadow-none sm:shadow-sm overflow-hidden">
          <div className="h-2.5 bg-[#005aa0] w-full" />
          <div className="bg-[#f8fafc] border-b border-gray-200 px-3 sm:px-8 py-2.5 flex items-center justify-between gap-1 text-[11px] sm:text-xs font-bold">
            <span className="text-black whitespace-nowrap">1. 内容入力</span>
            <span className="text-black">→</span>
            <span className="text-black whitespace-nowrap">2. お支払い</span>
            <span className="text-black">→</span>
            <span className="text-[#005aa0] whitespace-nowrap">3. 手続き完了</span>
          </div>

          <div className="p-4 sm:p-8 space-y-6">
            <div className="text-center space-y-3">
              <div
                className={`w-14 h-14 rounded-md border flex items-center justify-center mx-auto ${
                  isPaid
                    ? 'bg-emerald-50 border-emerald-300 text-emerald-700'
                    : 'bg-amber-50 border-amber-300 text-amber-700'
                }`}
              >
                {isPaid ? (
                  <CheckCircle2 className="w-7 h-7" aria-hidden="true" />
                ) : (
                  <Clock className="w-7 h-7" aria-hidden="true" />
                )}
              </div>
              <h1 className="text-2xl font-bold text-black">
                {isPaid ? 'お支払いが完了しました' : '決済確認中です'}
              </h1>
              <p className="text-[15px] text-black leading-relaxed break-words [overflow-wrap:anywhere]">
                {isPaid
                  ? `「${data.survey.title}」のお手続きと決済が完了しました。必要に応じて領収書PDFや受付控えPDFを保存してください。`
                  : '決済の反映を確認中です。数秒後に「最新の状態を再確認」を押してください。'}
              </p>
            </div>

            {pay && (
              <div className="rounded-md border border-gray-200 bg-[#f8fafc] divide-y divide-gray-200 text-sm">
                <div className="px-3.5 sm:px-4 py-2.5 flex items-center justify-between gap-3">
                  <span className="text-black font-semibold shrink-0">お支払い金額</span>
                  <span className="text-base font-bold text-black tabular-nums text-right">
                    {formatCurrencyAmount(pay.amount, pay.currency)}
                  </span>
                </div>
                <div className="px-3.5 sm:px-4 py-2.5 flex items-start justify-between gap-3">
                  <span className="text-black font-semibold shrink-0">品目</span>
                  <span className="font-semibold text-black text-right min-w-0 break-words [overflow-wrap:anywhere]">
                    {pay.itemName}
                  </span>
                </div>
                <div className="px-3.5 sm:px-4 py-2.5 flex items-center justify-between gap-3">
                  <span className="text-black font-semibold shrink-0">領収書番号</span>
                  <span className="font-notosans text-xs font-bold text-black text-right min-w-0 break-all">
                    {pay.receiptNumber}
                  </span>
                </div>
                {pay.paidAt && (
                  <div className="px-3.5 sm:px-4 py-2.5 flex items-center justify-between gap-3">
                    <span className="text-black font-semibold shrink-0">決済日時</span>
                    <span className="tabular-nums text-black text-right">{formatJaDateTime(pay.paidAt)}</span>
                  </div>
                )}
              </div>
            )}

            {isPaid && pay?.receiptEmailSentAt && (
              <div className="rounded-md border border-emerald-300 bg-emerald-50 px-4 py-3 text-sm font-semibold text-emerald-900 flex items-start gap-2">
                <Mail className="w-4 h-4 text-emerald-700 shrink-0 mt-0.5" aria-hidden="true" />
                <span>
                  領収書PDF（<span className="font-notosans">{pay.customerEmail || 'ご登録メールアドレス'}</span>宛）をメールで自動送付しました。
                </span>
              </div>
            )}

            {canDownloadReceipt && pay && (
              <div className="space-y-2 pt-1">
                <label
                  htmlFor="receipt-addressee-input"
                  className="block text-xs font-bold text-black"
                >
                  領収書の宛名（変更可能）
                </label>
                <input
                  id="receipt-addressee-input"
                  type="text"
                  value={receiptAddressee}
                  onChange={(e) => setReceiptAddressee(e.target.value)}
                  placeholder="例: 株式会社〇〇 / 山田 太郎"
                  className="glass-input w-full h-11 px-3.5 rounded-md text-sm text-black placeholder:text-gray-500"
                />
              </div>
            )}

            {pdfError && (
              <p className="text-xs font-bold text-red-700 bg-red-50 border border-red-200 rounded-md px-3.5 py-2.5">
                {pdfError}
              </p>
            )}

            <div className="space-y-2.5">
              {!isPaid && (
                <button
                  type="button"
                  onClick={() =>
                    void verifyPaymentQuery(
                      paidCompletion.response.id,
                      paidCompletion.receiptToken,
                      {
                        sessionId: paidCompletion.sessionId,
                        paymentIntentId: paidCompletion.paymentIntentId,
                      }
                    )
                  }
                  className="w-full min-h-[46px] inline-flex items-center justify-center gap-2 text-sm font-bold text-white bg-[#005aa0] rounded-md hover:bg-[#004a80] cursor-pointer"
                >
                  <RefreshCw className="w-4 h-4" aria-hidden="true" />
                  <span>最新の状態を再確認</span>
                </button>
              )}

              {canDownloadReceipt && pay &&
                (completionReceiptPdfUrl ? (
                  <a
                    href={completionReceiptPdfUrl}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="w-full min-h-[46px] inline-flex items-center justify-center gap-2 text-sm font-bold text-white bg-emerald-700 rounded-md hover:bg-emerald-800"
                  >
                    <Receipt className="w-4 h-4" aria-hidden="true" />
                    <span>領収書PDFを表示</span>
                  </a>
                ) : (
                  <button
                    type="button"
                    disabled={downloadingPdfType !== null}
                    onClick={() =>
                      void handleDownloadPaidReceipt(
                        paidCompletion.response.id,
                        paidCompletion.response.submittedAt,
                        pay
                      )
                    }
                    className="w-full min-h-[46px] inline-flex items-center justify-center gap-2 text-sm font-bold text-white bg-emerald-700 rounded-md hover:bg-emerald-800 cursor-pointer disabled:opacity-60"
                  >
                    {downloadingPdfType === 'receipt' ? (
                      <Loader2 className="w-4 h-4 animate-spin" aria-hidden="true" />
                    ) : (
                      <Receipt className="w-4 h-4" aria-hidden="true" />
                    )}
                    <span>領収書PDFを表示</span>
                  </button>
                ))}

              {completionCopyPdfUrl ? (
                <a
                  href={completionCopyPdfUrl}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="w-full min-h-[46px] inline-flex items-center justify-center gap-2 text-sm font-bold text-black glass-subcard rounded-md hover:bg-slate-50"
                >
                  <FileDown className="w-4 h-4 text-[#005aa0]" aria-hidden="true" />
                  <span>受付控えPDFを表示</span>
                </a>
              ) : (
                <button
                  type="button"
                  disabled={downloadingPdfType !== null}
                  onClick={() =>
                    void handleDownloadAnswerCopy(
                      paidCompletion.response.id,
                      paidCompletion.response.submittedAt,
                      paidCompletion.response.answers,
                      pay
                    )
                  }
                  className="w-full min-h-[46px] inline-flex items-center justify-center gap-2 text-sm font-bold text-black glass-subcard rounded-md hover:bg-slate-50 cursor-pointer disabled:opacity-60"
                >
                  <FileDown className="w-4 h-4 text-[#005aa0]" aria-hidden="true" />
                  <span>受付控えPDFを表示</span>
                </button>
              )}
            </div>

            {data.survey.referenceFiles && data.survey.referenceFiles.length > 0 && (
              <div className="pt-4 border-t border-slate-200 space-y-2.5 text-left">
                <div className="text-xs font-bold text-black">関連書類・契約書（別タブで表示）</div>
                <div className="space-y-2">
                  {data.survey.referenceFiles.map((rf) => {
                    const signedRec = paidCompletion.response.signedDocuments?.find(
                      (d) => d.fileId === rf.id
                    );
                    const href =
                      signedRec && paidCompletion.receiptToken
                        ? api.getPublicSignedPdfUrl(
                            data.survey.slug,
                            paidCompletion.response.id,
                            rf.id,
                            paidCompletion.receiptToken
                          )
                        : api.getPublicReferenceFileUrl(data.survey.slug, rf.id);
                    return (
                      <a
                        key={rf.id}
                        href={href}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="min-h-[44px] px-3.5 py-2.5 rounded-md border border-slate-300 bg-white hover:bg-[#f0f7ff] flex flex-col sm:flex-row sm:items-center justify-between gap-1.5 sm:gap-3 text-sm font-semibold text-black"
                      >
                        <span className="min-w-0 break-words [overflow-wrap:anywhere] sm:truncate">
                          {rf.fileName}
                          {signedRec ? `（署名済み・${signedRec.signatures.length}箇所）` : ''}
                        </span>
                        <span className="inline-flex items-center gap-1 text-xs font-bold text-[#005aa0] shrink-0">
                          <span>{signedRec ? '署名済みPDFを開く' : '開く'}</span>
                          <ExternalLink className="w-3.5 h-3.5" aria-hidden="true" />
                        </span>
                      </a>
                    );
                  })}
                </div>
              </div>
            )}

            <div className="pt-4 border-t border-slate-200 text-xs text-black text-center font-notosans break-all">
              受付番号: {paidCompletion.response.id}
            </div>
          </div>
        </div>
      </main>
    );
  }

  if (paymentSession) {
    const payConf = data.survey.payment;
    return (
      <main className="max-w-xl mx-auto px-0 sm:px-6 py-0 sm:py-10">
        <div className="bg-white border-0 sm:border sm:border-gray-200 rounded-none sm:rounded-lg shadow-none sm:shadow-sm overflow-hidden">
          <div className="h-2.5 bg-[#005aa0] w-full" />
          <div className="bg-[#f8fafc] border-b border-gray-200 px-3 sm:px-8 py-2.5 flex items-center justify-between gap-1 text-[11px] sm:text-xs font-bold">
            <span className="text-black whitespace-nowrap">1. 内容入力</span>
            <span className="text-black">→</span>
            <span className="text-[#005aa0] whitespace-nowrap">2. お支払い</span>
            <span className="text-black">→</span>
            <span className="text-black whitespace-nowrap">3. 手続き完了</span>
          </div>

          <form onSubmit={handleConfirmInDomainPayment} className="p-4 sm:p-8 space-y-5">
            <div className="flex items-center gap-3 pb-4 border-b border-slate-200">
              <div className="w-10 h-10 rounded-md bg-[#f0f7ff] border border-[#cce3f8] flex items-center justify-center shrink-0 text-[#005aa0]">
                <CreditCard className="w-5 h-5" aria-hidden="true" />
              </div>
              <div className="min-w-0">
                <h1 className="text-lg sm:text-xl font-bold text-black">
                  お支払い情報の入力
                </h1>
              </div>
            </div>

            {payConf && (
              <div className="rounded-md border border-[#cce3f8] bg-[#f0f7ff] px-4 py-3 flex flex-wrap items-center justify-between gap-3">
                <div className="text-sm min-w-0">
                  <div className="font-bold text-black break-words [overflow-wrap:anywhere]">
                    {payConf.itemName || data.survey.title}
                  </div>
                  <div className="text-xs text-black break-words [overflow-wrap:anywhere]">
                    消費税（{payConf.taxRatePercent}%）込
                    {paymentSession.customerName ? ` ／ 宛名: ${paymentSession.customerName}` : ''}
                  </div>
                </div>
                <div className="text-xl font-bold text-[#005aa0] tabular-nums shrink-0">
                  {formatCurrencyAmount(payConf.amount, payConf.currency)}
                </div>
              </div>
            )}

            <div className="rounded-md border border-gray-200 bg-white p-3.5 sm:p-4 min-h-[180px] space-y-3">
              {!stripeReady && !stripeMountError && (
                <div className="py-8 flex flex-col items-center justify-center gap-2 text-xs text-black">
                  <Loader2 className="w-5 h-5 animate-spin text-[#005aa0]" aria-hidden="true" />
                  <span>決済フォームを読み込んでいます...</span>
                </div>
              )}
              {stripeMountError && (
                <div className="p-3 rounded-md bg-red-50 border border-red-200 text-xs font-bold text-red-700 break-words [overflow-wrap:anywhere]">
                  {stripeMountError}
                </div>
              )}
              <div ref={stripeElementMountRef} className={stripeReady ? 'block' : 'hidden'} />
            </div>

            {paymentCardError && (
              <div
                role="alert"
                className="p-3.5 rounded-md border border-red-300 bg-red-50 text-sm font-bold text-red-800 flex items-start gap-2"
              >
                <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" aria-hidden="true" />
                <span className="break-words [overflow-wrap:anywhere]">{paymentCardError}</span>
              </div>
            )}

            {pdfError && (
              <p className="text-xs font-bold text-red-700 bg-red-50 border border-red-200 rounded-md px-3.5 py-2.5">
                {pdfError}
              </p>
            )}

            <div className="space-y-2.5 pt-1">
              <button
                type="submit"
                disabled={!stripeReady || confirmingPayment}
                className="w-full min-h-[48px] px-4 inline-flex items-center justify-center gap-2 text-sm sm:text-[15px] font-bold text-white bg-[#005aa0] rounded-md hover:bg-[#004a80] disabled:opacity-60 cursor-pointer text-center leading-snug"
              >
                {confirmingPayment ? (
                  <>
                    <Loader2 className="w-4 h-4 animate-spin shrink-0" aria-hidden="true" />
                    <span>決済を処理しています...</span>
                  </>
                ) : (
                  <>
                    <Lock className="w-4 h-4 shrink-0" aria-hidden="true" />
                    <span>
                      {payConf
                        ? `お支払いを確定する（${formatCurrencyAmount(payConf.amount, payConf.currency)}）`
                        : 'お支払いを確定する'}
                    </span>
                  </>
                )}
              </button>

              <button
                type="button"
                disabled={downloadingPdfType !== null || confirmingPayment}
                onClick={() =>
                  void handleDownloadAnswerCopy(
                    paymentSession.responseId,
                    paymentSession.submittedAt,
                    paymentSession.answersSnapshot
                  )
                }
                className="w-full min-h-[44px] inline-flex items-center justify-center gap-2 text-sm font-semibold text-black glass-subcard rounded-md hover:bg-slate-50 cursor-pointer disabled:opacity-60"
              >
                <FileDown className="w-4 h-4 text-[#005aa0]" aria-hidden="true" />
                <span>受付控えPDFを事前保存</span>
              </button>
            </div>
          </form>
        </div>
      </main>
    );
  }

  if (submittedInfo) {
    return (
      <main className="max-w-lg mx-auto px-0 sm:px-6 py-0 sm:py-16">
        <motion.div
          initial={{ opacity: 0, y: 16, scale: 0.97 }}
          animate={{ opacity: 1, y: 0, scale: 1 }}
          transition={{ duration: 0.4, ease: EASE_OUT_EXPO }}
          className="bg-white border-0 sm:border sm:border-gray-200 rounded-none sm:rounded-lg shadow-none sm:shadow-sm overflow-hidden"
        >
          <div className="h-2.5 bg-[#005aa0] w-full" />
          <div className="p-6 sm:p-9 text-center">
            <motion.div
              initial={{ scale: 0.7, opacity: 0 }}
              animate={{ scale: 1, opacity: 1 }}
              transition={{ type: 'spring', stiffness: 280, damping: 20, delay: 0.08 }}
              className="w-14 h-14 rounded-lg bg-emerald-50 border border-emerald-200 flex items-center justify-center mx-auto text-emerald-700"
            >
              <svg viewBox="0 0 24 24" className="w-7 h-7" fill="none" stroke="currentColor" strokeWidth="2.5">
                <motion.path
                  d="M5 13l4 4L19 7"
                  strokeLinecap="round"
                  strokeLinejoin="round"
                  initial={{ pathLength: 0 }}
                  animate={{ pathLength: 1 }}
                  transition={{ duration: 0.45, delay: 0.18, ease: EASE_OUT_EXPO }}
                />
              </svg>
            </motion.div>
            <h1 className="mt-5 text-2xl font-bold text-black">回答を送信しました</h1>
            <p className="mt-2 text-[15px] text-black leading-relaxed break-words [overflow-wrap:anywhere]">
              「{data.survey.title}」へのご協力ありがとうございました。このままブラウザを閉じて問題ありません。
            </p>
            {submittedInfo.copyRequested && submittedInfo.copyEmail && (
              <p className="mt-3 text-sm font-semibold text-emerald-800 bg-emerald-50 border border-emerald-200 rounded-md px-4 py-2.5 break-all">
                回答内容のコピーを <span className="font-notosans">{submittedInfo.copyEmail}</span> 宛に送信しました。
              </p>
            )}
            {pdfError && (
              <p className="mt-3 text-xs font-bold text-red-700 bg-red-50 border border-red-200 rounded-md px-3.5 py-2.5">
                {pdfError}
              </p>
            )}
            <div className="mt-5">
              {completionCopyPdfUrl ? (
                <a
                  href={completionCopyPdfUrl}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="w-full min-h-[46px] inline-flex items-center justify-center gap-2 text-sm font-bold text-black glass-subcard rounded-md hover:bg-slate-50"
                >
                  <FileDown className="w-4 h-4 text-[#005aa0]" aria-hidden="true" />
                  <span>回答控えPDFを表示</span>
                </a>
              ) : (
                <button
                  type="button"
                  disabled={downloadingPdfType !== null}
                  onClick={() =>
                    void handleDownloadAnswerCopy(
                      submittedInfo.id,
                      submittedInfo.submittedAt,
                      submittedInfo.answersSnapshot
                    )
                  }
                  className="w-full min-h-[46px] inline-flex items-center justify-center gap-2 text-sm font-bold text-black glass-subcard rounded-md hover:bg-slate-50 cursor-pointer disabled:opacity-60"
                >
                  {downloadingPdfType === 'copy' ? (
                    <Loader2 className="w-4 h-4 animate-spin text-[#005aa0]" aria-hidden="true" />
                  ) : (
                    <FileDown className="w-4 h-4 text-[#005aa0]" aria-hidden="true" />
                  )}
                  <span>回答控えPDFを表示</span>
                </button>
              )}
            </div>
            {data.survey.referenceFiles && data.survey.referenceFiles.length > 0 && (
              <div className="mt-5 pt-4 border-t border-slate-200 space-y-2.5 text-left">
                <div className="text-xs font-bold text-black">関連書類・契約書（別タブで表示）</div>
                <div className="space-y-2">
                  {data.survey.referenceFiles.map((rf) => {
                    const signedRec = submittedInfo.signedDocumentsSnapshot?.find(
                      (d) => d.fileId === rf.id
                    );
                    const href =
                      signedRec && submittedInfo.receiptToken
                        ? api.getPublicSignedPdfUrl(
                            data.survey.slug,
                            submittedInfo.id,
                            rf.id,
                            submittedInfo.receiptToken
                          )
                        : api.getPublicReferenceFileUrl(data.survey.slug, rf.id);
                    return (
                      <a
                        key={rf.id}
                        href={href}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="min-h-[44px] px-3.5 py-2.5 rounded-md border border-slate-300 bg-white hover:bg-[#f0f7ff] flex flex-col sm:flex-row sm:items-center justify-between gap-1.5 sm:gap-3 text-sm font-semibold text-black"
                      >
                        <span className="min-w-0 break-words [overflow-wrap:anywhere] sm:truncate">
                          {rf.fileName}
                          {signedRec ? `（署名済み・${signedRec.signatures.length}箇所）` : ''}
                        </span>
                        <span className="inline-flex items-center gap-1 text-xs font-bold text-[#005aa0] shrink-0">
                          <span>{signedRec ? '署名済みPDFを開く' : '開く'}</span>
                          <ExternalLink className="w-3.5 h-3.5" aria-hidden="true" />
                        </span>
                      </a>
                    );
                  })}
                </div>
              </div>
            )}
            <div className="mt-6 pt-5 border-t border-slate-200 text-sm text-black tabular-nums space-y-1.5">
              <div>受付日時: {formatJaDateTime(submittedInfo.submittedAt)}</div>
              <div className="text-[13px] font-notosans text-black break-all">
                受付番号: {submittedInfo.id}
              </div>
            </div>
          </div>
        </motion.div>
      </main>
    );
  }

  const hasActiveUploads = Object.keys(uploadingByQuestion).length > 0;
  const { survey } = data;
  const isPaymentOnly = survey.formMode === 'payment_only';
  const isPaidSurvey = Boolean(survey.payment?.enabled && survey.payment.amount > 0);
  const hasEmailQuestion = emailQuestions.length > 0;
  const hasFullNameQuestion = fullNameQuestions.length > 0;
  const showPayerNameField = Boolean(survey.payment?.showPayerName !== false && !hasFullNameQuestion);
  const showPayerEmailField = Boolean(
    !hasEmailQuestion && (isPaymentOnly || survey.payment?.sendReceiptEmail !== false)
  );
  const showPayerInfoInputs = Boolean(
    isPaidSurvey &&
      isLastStep &&
      (isPaymentOnly || survey.payment?.payerRequired) &&
      (showPayerNameField || showPayerEmailField)
  );

  return (
    <main className="max-w-3xl mx-auto px-0 sm:px-6 py-0 sm:py-8">
      <div className="bg-white border-0 sm:border sm:border-gray-200 rounded-none sm:rounded-lg shadow-none sm:shadow-sm overflow-hidden">
        <div className="h-2.5 bg-[#005aa0] w-full" />
        {isPaidSurvey && (
          <div className="bg-[#f8fafc] border-b border-gray-200 px-3 sm:px-8 py-2.5 flex items-center justify-between gap-1 text-[11px] sm:text-xs font-bold">
            <span className="text-[#005aa0] whitespace-nowrap">1. 内容入力</span>
            <span className="text-black">→</span>
            <span className="text-black whitespace-nowrap">2. お支払い</span>
            <span className="text-black">→</span>
            <span className="text-black whitespace-nowrap">3. 手続き完了</span>
          </div>
        )}

        <div className="p-4 sm:p-8">
          {paymentCancelledBanner && (
            <div
              role="status"
              className="mb-5 p-4 rounded-md border border-amber-300 bg-amber-50 text-sm font-semibold text-amber-950 flex items-start gap-2.5"
            >
              <AlertCircle className="w-5 h-5 text-amber-700 shrink-0 mt-0.5" aria-hidden="true" />
              <span>
                決済が中断されました。内容をご確認のうえ、再度お支払いへお進みいただけます。
              </span>
            </div>
          )}

          <header className="pb-5 sm:pb-6 border-b-2 border-[#005aa0]">
            {(sections.length > 1 || survey.closesAt) && (
              <div className="mb-2.5 flex flex-wrap items-center gap-2 text-xs sm:text-sm font-medium text-black tabular-nums">
                {sections.length > 1 && (
                  <span>
                    ステップ {currentSectionIdx + 1} / {sections.length}
                  </span>
                )}
                {sections.length > 1 && survey.closesAt && <span aria-hidden="true">·</span>}
                {survey.closesAt && (
                  <span>受付期限: {formatJaDateTime(survey.closesAt)}</span>
                )}
              </div>
            )}

            <h1 className="text-xl sm:text-3xl font-bold tracking-tight text-black [text-wrap:balance] break-words [overflow-wrap:anywhere]">
              {survey.title}
            </h1>
            {survey.description && (
              <p className="mt-3 p-3.5 sm:p-4 bg-[#f0f7ff] border border-[#cce3f8] rounded-md text-sm sm:text-[15px] text-black leading-relaxed whitespace-pre-line break-words [overflow-wrap:anywhere]">
                {survey.description}
              </p>
            )}

            {sections.length > 1 && currentSection && (
              <div className="mt-4 pt-4 border-t border-slate-200">
                <div className="text-base font-bold text-[#005aa0] break-words [overflow-wrap:anywhere]">
                  {currentSection.title}
                </div>
                {currentSection.description && (
                  <p className="mt-1 text-sm text-black break-words [overflow-wrap:anywhere]">
                    {currentSection.description}
                  </p>
                )}
              </div>
            )}
          </header>

          {survey.referenceFiles && survey.referenceFiles.length > 0 && (
            <section
              id="reference-docs-section"
              aria-label="参照用書類・契約書"
              className="mt-5 rounded-md border border-[#cce3f8] bg-[#f8fbff] p-4 space-y-2.5"
            >
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex items-center gap-2 text-sm font-bold text-black">
                  <FileText className="w-4 h-4 text-[#005aa0] shrink-0" aria-hidden="true" />
                  <span>ご参照書類・契約書（別タブで表示）</span>
                </div>
                {survey.hasElectronicSeal && (
                  <span className="inline-flex items-center gap-1 text-xs font-bold text-rose-800">
                    <Stamp className="w-3.5 h-3.5" aria-hidden="true" />
                    <span>電子印鑑・サイン対応</span>
                  </span>
                )}
              </div>

              {signedDocError && (
                <div
                  role="alert"
                  className="p-3 rounded-md border border-red-300 bg-red-50 text-xs font-bold text-red-800 flex items-start gap-2"
                >
                  <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" aria-hidden="true" />
                  <span>{signedDocError}</span>
                </div>
              )}

              <div className="space-y-2.5">
                {survey.referenceFiles.map((rf) => {
                  const isPdf =
                    rf.mimeType.toLowerCase().includes('pdf') ||
                    rf.fileName.toLowerCase().endsWith('.pdf');
                  const respondentSlots = (rf.signatureSlots ?? []).filter(
                    (s) => s.kind === 'respondent_signature'
                  );
                  const canDirectSign =
                    isPdf && (Boolean(rf.allowRespondentDirectSign) || respondentSlots.length > 0);
                  const requiredCount = respondentSlots.filter((s) => s.required !== false).length;
                  const signedRecord = signedDocsByFileId[rf.id];
                  const signedSlotIds = new Set(
                    (signedRecord?.signatures ?? []).map((s) => s.slotId)
                  );
                  const remainingRequired = respondentSlots.filter(
                    (s) => s.required !== false && !signedSlotIds.has(s.id)
                  ).length;

                  return (
                    <div
                      key={rf.id}
                      className="px-3.5 py-3 rounded-md border border-slate-300 bg-white space-y-2.5"
                    >
                      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                        <div className="min-w-0 flex-1">
                          <div className="text-sm font-bold text-black break-words [overflow-wrap:anywhere] sm:truncate">
                            {rf.fileName}
                          </div>
                          <div className="text-xs font-medium text-slate-700 tabular-nums mt-0.5 break-words">
                            {formatFileSize(rf.fileSize)}
                            {isPdf && rf.stampSeal && survey.hasElectronicSeal
                              ? ' · 電子印鑑・サイン押印済み'
                              : ''}
                            {signedRecord
                              ? ` · 直接署名済み (${signedRecord.signatures.length}箇所)`
                              : requiredCount > 0
                                ? ` · 必須サイン ${requiredCount}箇所`
                                : ''}
                          </div>
                        </div>

                        <div className="flex flex-col sm:flex-row sm:flex-wrap items-stretch sm:items-center gap-2 w-full sm:w-auto sm:shrink-0">
                          {canDirectSign && (
                            <button
                              type="button"
                              onClick={() => {
                                setSignedDocError(null);
                                setSigningFileId(rf.id);
                              }}
                              className={`min-h-[42px] px-3.5 py-2 inline-flex items-center justify-center gap-1.5 rounded-md text-xs font-bold text-center leading-snug cursor-pointer ${
                                signedRecord && remainingRequired === 0
                                  ? 'bg-emerald-50 border border-emerald-300 text-emerald-900 hover:bg-emerald-100'
                                  : 'bg-[#005aa0] hover:bg-[#004a80] text-white'
                              }`}
                            >
                              {signedRecord && remainingRequired === 0 ? (
                                <>
                                  <CheckCircle2 className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
                                  <span>署名を確認・修正 ({signedRecord.signatures.length}箇所)</span>
                                </>
                              ) : (
                                <>
                                  <PenTool className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
                                  <span>
                                    {remainingRequired > 0
                                      ? `PDFを開いて直接サイン (必須残り${remainingRequired})`
                                      : 'PDFを開いて直接サイン'}
                                  </span>
                                </>
                              )}
                            </button>
                          )}

                          <a
                            href={api.getPublicReferenceFileUrl(survey.slug, rf.id)}
                            target="_blank"
                            rel="noopener noreferrer"
                            className="min-h-[42px] px-3 inline-flex items-center justify-center gap-1 rounded-md border border-slate-300 bg-white hover:bg-[#f0f7ff] text-xs font-bold text-[#005aa0] shrink-0 whitespace-nowrap"
                          >
                            <span>別タブで開く</span>
                            <ExternalLink className="w-3.5 h-3.5" aria-hidden="true" />
                          </a>
                        </div>
                      </div>
                    </div>
                  );
                })}
              </div>
            </section>
          )}

          {survey.questions.length === 0 && !isPaymentOnly && !isPaidSurvey ? (
            <div className="mt-6 rounded-md border border-slate-200 bg-slate-50 p-6 text-center space-y-2">
              <p className="text-base font-bold text-black">このアンケートにはまだ設問がありません</p>
              <p className="text-sm text-black">設問が登録されるまでしばらくお待ちください。</p>
            </div>
          ) : (
          <form
            id="respondent-survey-form"
            onSubmit={handleNextOrSubmit}
            noValidate
            className="mt-6 space-y-6"
          >
          <AnimatePresence mode="wait">
            <motion.div
              key={currentSectionId}
              initial={{ opacity: 0, x: 12 }}
              animate={{ opacity: 1, x: 0 }}
              exit={{ opacity: 0, x: -12 }}
              transition={{ duration: 0.22, ease: EASE_OUT_EXPO }}
              className="space-y-6"
            >
              {visibleQuestions.map((q, index) => {
                const cType = toCanonicalType(q.type);
                const error = fieldErrors[q.id];
                const min = q.minRating ?? 1;
                const max = q.maxRating ?? 5;
                const ratingValues = Array.from({ length: max - min + 1 }, (_, i) => min + i);
                const checkStatus = validateQuestionAnswer(q, answers[q.id]);
                const isDone = checkStatus.provided && !checkStatus.error;

                return (
                  <motion.fieldset
                    key={q.id}
                    id={`question-card-${q.id}`}
                    initial={{ opacity: 0, y: 10 }}
                    animate={{ opacity: 1, y: 0 }}
                    transition={{
                      duration: 0.24,
                      delay: Math.min(index * 0.03, 0.18),
                      ease: EASE_OUT_EXPO,
                    }}
                    className={`min-w-0 rounded-md border p-4 sm:p-6 space-y-3.5 transition-colors ${
                      error
                        ? 'border-red-500 ring-2 ring-red-200 bg-red-50/40'
                        : isDone
                          ? 'bg-[#f8fafc] border-emerald-300'
                          : 'bg-[#f8fafc] border-gray-200'
                    }`}
                  >
                    <legend className="w-full max-w-full block p-0 mb-1">
                      <div className="flex flex-wrap items-start justify-between gap-2 sm:gap-3 pt-0.5 min-w-0">
                        <span className="flex-1 min-w-0 flex items-baseline gap-2 text-base sm:text-lg font-bold text-black leading-snug">
                          <span className="tabular-nums shrink-0 text-[#005aa0]">{index + 1}.</span>
                          <span className="min-w-0 break-words [overflow-wrap:anywhere]">
                            {q.label}
                            {q.required ? (
                              <span className="inline-block align-middle ml-2 bg-red-600 text-white text-[11px] px-1.5 py-0.5 rounded font-bold leading-none">
                                必須
                              </span>
                            ) : (
                              <span className="inline-block align-middle ml-2 bg-gray-200 text-black text-[11px] px-1.5 py-0.5 rounded font-medium leading-none">
                                任意
                              </span>
                            )}
                          </span>
                        </span>
                        {isDone && (
                          <span className="inline-flex items-center gap-1 text-xs font-semibold text-emerald-700 shrink-0 pt-0.5">
                            <CheckCircle2 className="w-3.5 h-3.5" aria-hidden="true" />
                            <span>入力済み</span>
                          </span>
                        )}
                      </div>
                    </legend>

                    {q.description && (
                      <p className="text-sm text-black leading-relaxed break-words [overflow-wrap:anywhere]">
                        {q.description}
                      </p>
                    )}

                    {/* 0a. Full Name */}
                    {cType === 'full_name' && (
                      <div className="pt-1">
                        <div className="relative">
                          <User
                            className="w-4 h-4 text-black absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none"
                            aria-hidden="true"
                          />
                          <input
                            type="text"
                            autoComplete="name"
                            value={typeof answers[q.id] === 'string' ? (answers[q.id] as string) : ''}
                            onChange={(e) => setAnswer(q.id, e.target.value)}
                            placeholder={q.placeholder || '例: 山田 太郎'}
                            className="glass-input w-full h-12 pl-10 pr-4 rounded-md text-[15px] text-black placeholder:text-gray-500"
                          />
                        </div>
                      </div>
                    )}

                    {/* 0b. Email */}
                    {cType === 'email' && (
                      <div className="pt-1 space-y-1.5">
                        <div className="relative">
                          <Mail
                            className="w-4 h-4 text-black absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none"
                            aria-hidden="true"
                          />
                          <input
                            type="email"
                            autoComplete="email"
                            value={typeof answers[q.id] === 'string' ? (answers[q.id] as string) : ''}
                            onChange={(e) => setAnswer(q.id, e.target.value)}
                            placeholder={q.placeholder || 'name@example.com'}
                            className="glass-input w-full h-12 pl-10 pr-4 rounded-md text-[15px] text-black placeholder:text-gray-500"
                          />
                        </div>
                      </div>
                    )}

                    {/* 1. Short Text */}
                    {cType === 'short_text' && (
                      <div className="pt-1 space-y-2">
                        <input
                          type={
                            q.textFormat === 'email'
                              ? 'email'
                              : q.textFormat === 'number'
                                ? 'number'
                                : q.textFormat === 'url'
                                  ? 'url'
                                  : 'text'
                          }
                          value={typeof answers[q.id] === 'string' ? (answers[q.id] as string) : ''}
                          onChange={(e) => setAnswer(q.id, e.target.value)}
                          placeholder={
                            q.placeholder ||
                            (q.textFormat === 'email'
                              ? 'name@example.com'
                              : 'ここに入力してください')
                          }
                          className="glass-input w-full h-12 px-4 rounded-md text-[15px] text-black placeholder:text-gray-500"
                        />
                        {(q.minLength || q.maxLength || (q.textFormat && q.textFormat !== 'any')) && (
                          <div className="text-[13px] text-black tabular-nums">
                            {q.textFormat === 'email' && '入力形式: メールアドレス '}
                            {q.textFormat === 'number' && '入力形式: 半角数値 '}
                            {q.textFormat === 'url' && '入力形式: URL（http/https） '}
                            {q.minLength ? `· ${q.minLength}文字以上 ` : ''}
                            {q.maxLength ? `· ${q.maxLength}文字以内` : ''}
                          </div>
                        )}
                      </div>
                    )}

                    {/* 2. Paragraph */}
                    {cType === 'paragraph' && (
                      <div className="pt-1 space-y-2">
                        <textarea
                          rows={4}
                          value={typeof answers[q.id] === 'string' ? (answers[q.id] as string) : ''}
                          onChange={(e) => setAnswer(q.id, e.target.value)}
                          placeholder={q.placeholder || '自由にご記入ください'}
                          className="glass-input w-full rounded-md px-4 py-3 text-[15px] text-black placeholder:text-gray-500 leading-relaxed"
                        />
                        <div className="flex justify-between text-[13px] text-black tabular-nums">
                          <span>
                            {q.minLength ? `${q.minLength}文字以上` : ''}
                            {q.minLength && q.maxLength ? ' · ' : ''}
                            {q.maxLength ? `${q.maxLength}文字以内` : ''}
                          </span>
                          <span className="font-medium">
                            現在 {typeof answers[q.id] === 'string' ? (answers[q.id] as string).length : 0} 文字
                          </span>
                        </div>
                      </div>
                    )}

                    {/* 3. Radio */}
                    {cType === 'radio' && (
                      <div className="space-y-2.5 pt-1">
                        {(q.options ?? []).map((opt) => {
                          const currentVal = answers[q.id];
                          const checked =
                            currentVal === opt ||
                            (typeof currentVal === 'object' &&
                              !Array.isArray(currentVal) &&
                              'selected' in currentVal &&
                              (currentVal as OtherChoiceAnswer).selected === opt);
                          return (
                            <motion.label
                              key={opt}
                              whileTap={{ scale: 0.99 }}
                              className={`flex items-center justify-between gap-3.5 min-h-[50px] px-3.5 sm:px-4 py-3 rounded-md border text-[15px] cursor-pointer transition-all ${
                                checked
                                  ? 'border-[#005aa0] ring-1 ring-[#005aa0]/25 bg-[#f0f7ff] text-black font-bold'
                                  : 'border-gray-200 bg-white text-black hover:border-[#005aa0]/60 hover:bg-slate-50/80'
                              }`}
                            >
                              <div className="flex items-center gap-3 min-w-0 flex-1">
                                <input
                                  type="radio"
                                  name={q.id}
                                  value={opt}
                                  checked={checked}
                                  onChange={() => handleRadioOther(q.id, opt)}
                                  className="sr-only"
                                />
                                <span
                                  className={`w-5 h-5 rounded-full border-2 flex items-center justify-center shrink-0 transition-colors ${
                                    checked
                                      ? 'border-[#005aa0] bg-[#005aa0]'
                                      : 'border-slate-400 bg-white'
                                  }`}
                                  aria-hidden="true"
                                >
                                  {checked && <span className="w-2 h-2 rounded-full bg-white" />}
                                </span>
                                <span className="leading-snug min-w-0 break-words [overflow-wrap:anywhere]">
                                  {opt}
                                </span>
                              </div>
                              {checked && (
                                <Check className="w-4 h-4 text-[#005aa0] shrink-0" aria-hidden="true" />
                              )}
                            </motion.label>
                          );
                        })}

                        {q.allowOther && (() => {
                          const currentVal = answers[q.id];
                          const isOther =
                            typeof currentVal === 'object' &&
                            !Array.isArray(currentVal) &&
                            'selected' in currentVal &&
                            (currentVal as OtherChoiceAnswer).selected === OTHER_OPTION_TOKEN;
                          const otherText = isOther
                            ? (currentVal as OtherChoiceAnswer).otherText ?? ''
                            : '';

                          return (
                            <div
                              className={`rounded-md border p-3.5 transition-colors ${
                                isOther
                                  ? 'border-[#005aa0] ring-1 ring-[#005aa0]/25 bg-[#f0f7ff]'
                                  : 'border-gray-200 bg-white'
                              }`}
                            >
                              <label className="flex items-center gap-3 min-h-[40px] text-[15px] cursor-pointer">
                                <input
                                  type="radio"
                                  name={q.id}
                                  value={OTHER_OPTION_TOKEN}
                                  checked={isOther}
                                  onChange={() =>
                                    handleRadioOther(q.id, OTHER_OPTION_TOKEN, otherText)
                                  }
                                  className="sr-only"
                                />
                                <span
                                  className={`w-5 h-5 rounded-full border-2 flex items-center justify-center shrink-0 ${
                                    isOther
                                      ? 'border-[#005aa0] bg-[#005aa0]'
                                      : 'border-slate-400 bg-white'
                                  }`}
                                >
                                  {isOther && <span className="w-2 h-2 rounded-full bg-white" />}
                                </span>
                                <span className="font-semibold text-black">その他</span>
                              </label>
                              {isOther && (
                                <input
                                  type="text"
                                  value={otherText}
                                  onChange={(e) =>
                                    handleRadioOther(q.id, OTHER_OPTION_TOKEN, e.target.value)
                                  }
                                  placeholder="具体的な内容をご入力ください"
                                  className="glass-input mt-2.5 w-full h-11 px-3.5 rounded-md text-[15px] text-black placeholder:text-gray-500"
                                />
                              )}
                            </div>
                          );
                        })()}
                      </div>
                    )}

                    {/* 4. Checkbox */}
                    {cType === 'checkbox' && (() => {
                      const raw = answers[q.id];
                      const selectedList = Array.isArray(raw)
                        ? (raw as string[])
                        : raw && typeof raw === 'object' && 'selected' in raw
                          ? (raw as OtherMultiChoiceAnswer).selected
                          : [];
                      const otherText =
                        raw && typeof raw === 'object' && !Array.isArray(raw) && 'otherText' in raw
                          ? (raw as OtherMultiChoiceAnswer).otherText ?? ''
                          : '';

                      return (
                        <div className="space-y-2.5 pt-1">
                          <div className="text-[13px] font-medium text-black tabular-nums">
                            複数選択できます
                            {q.minSelect ? ` · ${q.minSelect}個以上` : ''}
                            {q.maxSelect ? ` · 最大${q.maxSelect}個まで` : ''}
                          </div>
                          {(q.options ?? []).map((opt) => {
                            const checked = selectedList.includes(opt);
                            return (
                              <motion.label
                                key={opt}
                                whileTap={{ scale: 0.99 }}
                                className={`flex items-center justify-between gap-3.5 min-h-[50px] px-3.5 sm:px-4 py-3 rounded-md border text-[15px] cursor-pointer transition-all ${
                                  checked
                                    ? 'border-[#005aa0] ring-1 ring-[#005aa0]/25 bg-[#f0f7ff] text-black font-bold'
                                    : 'border-gray-200 bg-white text-black hover:border-[#005aa0]/60 hover:bg-slate-50'
                                }`}
                              >
                                <div className="flex items-center gap-3 min-w-0 flex-1">
                                  <input
                                    type="checkbox"
                                    value={opt}
                                    checked={checked}
                                    onChange={() => toggleCheckboxOption(q, opt)}
                                    className="sr-only"
                                  />
                                  <span
                                    className={`w-5 h-5 rounded border-2 flex items-center justify-center shrink-0 transition-colors ${
                                      checked
                                        ? 'border-[#005aa0] bg-[#005aa0] text-white'
                                        : 'border-slate-400 bg-white'
                                    }`}
                                    aria-hidden="true"
                                  >
                                    {checked && <Check className="w-3.5 h-3.5 stroke-[2.8]" />}
                                  </span>
                                  <span className="leading-snug min-w-0 break-words [overflow-wrap:anywhere]">
                                    {opt}
                                  </span>
                                </div>
                              </motion.label>
                            );
                          })}

                          {q.allowOther && (() => {
                            const hasOther = selectedList.includes(OTHER_OPTION_TOKEN);
                            return (
                              <div
                                className={`rounded-md border p-3.5 transition-colors ${
                                  hasOther
                                    ? 'border-[#005aa0] ring-1 ring-[#005aa0]/25 bg-[#f0f7ff]'
                                    : 'border-gray-200 bg-white'
                                }`}
                              >
                                <label className="flex items-center gap-3 min-h-[40px] text-[15px] cursor-pointer">
                                  <input
                                    type="checkbox"
                                    checked={hasOther}
                                    onChange={() => toggleCheckboxOption(q, OTHER_OPTION_TOKEN)}
                                    className="sr-only"
                                  />
                                  <span
                                    className={`w-5 h-5 rounded border-2 flex items-center justify-center shrink-0 ${
                                      hasOther
                                        ? 'border-[#005aa0] bg-[#005aa0] text-white'
                                        : 'border-slate-400 bg-white'
                                    }`}
                                  >
                                    {hasOther && <Check className="w-3.5 h-3.5 stroke-[2.8]" />}
                                  </span>
                                  <span className="font-semibold text-black">その他</span>
                                </label>
                                {hasOther && (
                                  <input
                                    type="text"
                                    value={otherText}
                                    onChange={(e) => setCheckboxOtherText(q.id, e.target.value)}
                                    placeholder="具体的な内容をご入力ください"
                                    className="glass-input mt-2.5 w-full h-11 px-3.5 rounded-md text-[15px] text-black placeholder:text-gray-500"
                                  />
                                )}
                              </div>
                            );
                          })()}
                        </div>
                      );
                    })()}

                    {/* 5. Dropdown */}
                    {cType === 'dropdown' && (() => {
                      const currentVal = typeof answers[q.id] === 'string' ? (answers[q.id] as string) : '';
                      return (
                        <div className="pt-1 relative min-w-0">
                          <select
                            value={currentVal}
                            onChange={(e) => setAnswer(q.id, e.target.value)}
                            className={`glass-input appearance-none w-full min-w-0 max-w-full h-12 pl-4 pr-11 rounded-md text-[15px] font-medium truncate cursor-pointer transition-colors ${
                              currentVal
                                ? 'border-blue-500 ring-2 ring-blue-100 bg-blue-50/30 text-black font-semibold'
                                : 'text-black'
                            }`}
                          >
                            <option value="">一覧から1つ選択してください</option>
                            {(q.options ?? []).map((opt) => (
                              <option key={opt} value={opt}>
                                {opt}
                              </option>
                            ))}
                          </select>
                          <ChevronDown
                            className="w-4 h-4 text-black absolute right-3.5 top-1/2 -translate-y-1/2 pointer-events-none"
                            aria-hidden="true"
                          />
                        </div>
                      );
                    })()}

                    {/* 6. Linear Scale */}
                    {cType === 'linear_scale' && (
                      <div className="pt-1 space-y-2.5">
                        <div
                          className={
                            ratingValues.length > 5
                              ? 'grid grid-cols-5 sm:flex sm:flex-wrap gap-2'
                              : 'flex flex-wrap gap-2'
                          }
                        >
                          {ratingValues.map((val) => {
                            const selected = answers[q.id] === val;
                            return (
                              <motion.button
                                key={val}
                                type="button"
                                whileTap={{ scale: 0.94 }}
                                onClick={() => setAnswer(q.id, val)}
                                aria-pressed={selected}
                                className={`sm:min-w-[52px] min-h-[48px] px-2 sm:px-3 rounded-md border text-base font-bold tabular-nums transition-colors cursor-pointer ${
                                  ratingValues.length <= 5 ? 'flex-1 sm:flex-none' : ''
                                } ${
                                  selected
                                    ? 'border-[#005aa0] bg-[#005aa0] text-white shadow-xs'
                                    : 'border-gray-300 bg-white text-black hover:border-gray-400 hover:bg-slate-50'
                                }`}
                              >
                                {val}
                              </motion.button>
                            );
                          })}
                        </div>
                        {(q.minLabel || q.maxLabel) && (
                          <div className="flex flex-wrap items-center justify-between gap-2 text-[13px] font-medium text-black">
                            <span className="break-words [overflow-wrap:anywhere]">
                              {min}: {q.minLabel || ''}
                            </span>
                            <span className="break-words [overflow-wrap:anywhere] text-right">
                              {max}: {q.maxLabel || ''}
                            </span>
                          </div>
                        )}
                      </div>
                    )}

                    {/* 7. Icon Rating (Star / Heart / Thumb) */}
                    {cType === 'icon_rating' && (() => {
                      const currentScore =
                        typeof answers[q.id] === 'number' ? (answers[q.id] as number) : 0;
                      const iconType = q.ratingIcon ?? 'star';
                      return (
                        <div className="pt-1 space-y-2.5">
                          <div className="flex flex-wrap items-center gap-2">
                            {ratingValues.map((val) => {
                              const filled = val <= currentScore;
                              const activeColor =
                                iconType === 'heart'
                                  ? 'text-rose-600 border-rose-400 bg-rose-50 ring-2 ring-rose-100'
                                  : iconType === 'thumb'
                                    ? 'text-blue-700 border-blue-500 bg-blue-50 ring-2 ring-blue-100'
                                    : 'text-amber-600 border-amber-400 bg-amber-50 ring-2 ring-amber-100';
                              return (
                                <motion.button
                                  key={val}
                                  type="button"
                                  whileTap={{ scale: 0.92 }}
                                  onClick={() => setAnswer(q.id, val)}
                                  aria-label={`${val}点`}
                                  aria-pressed={currentScore === val}
                                  className={`min-w-[48px] min-h-[54px] px-3 rounded-md border flex flex-col items-center justify-center gap-1 transition-colors cursor-pointer ${
                                    filled
                                      ? activeColor
                                      : 'border-slate-300 bg-white text-black hover:border-slate-400'
                                  }`}
                                >
                                  {iconType === 'heart' ? (
                                    <Heart className={`w-5 h-5 ${filled ? 'fill-current' : ''}`} />
                                  ) : iconType === 'thumb' ? (
                                    <ThumbsUp className={`w-5 h-5 ${filled ? 'fill-current' : ''}`} />
                                  ) : (
                                    <Star className={`w-5 h-5 ${filled ? 'fill-current' : ''}`} />
                                  )}
                                  <span className="text-[13px] font-bold tabular-nums">{val}</span>
                                </motion.button>
                              );
                            })}
                          </div>
                          {(q.minLabel || q.maxLabel || currentScore > 0) && (
                            <div className="flex flex-wrap items-center justify-between gap-2 text-[13px] font-medium text-black">
                              <span>
                                {q.minLabel ? `${min}: ${q.minLabel}` : ''}
                                {q.minLabel && q.maxLabel ? ' ／ ' : ''}
                                {q.maxLabel ? `${max}: ${q.maxLabel}` : ''}
                              </span>
                              {currentScore > 0 && (
                                <span className="font-bold text-black tabular-nums">
                                  選択中: {currentScore} / {max}
                                </span>
                              )}
                            </div>
                          )}
                        </div>
                      );
                    })()}

                    {/* 8. Choice Grid */}
                    {cType === 'choice_grid' && (() => {
                      const rows = q.rows ?? [];
                      const cols = q.columns ?? [];
                      const gridVal =
                        answers[q.id] && typeof answers[q.id] === 'object' && !Array.isArray(answers[q.id])
                          ? (answers[q.id] as Record<string, string>)
                          : {};
                      return (
                        <div className="pt-1 space-y-3">
                          {q.limitOnePerColumn && (
                            <div className="text-[13px] font-medium text-black">
                              ※ 各列につき1つの行のみ選択できます
                            </div>
                          )}

                          {/* Mobile stacked row cards */}
                          <div className="space-y-3 sm:hidden">
                            {rows.map((rowLabel) => (
                              <div
                                key={rowLabel}
                                className="rounded-md border border-slate-200 bg-white p-3.5 space-y-2.5 shadow-2xs"
                              >
                                <div className="text-sm font-bold text-black break-words [overflow-wrap:anywhere]">
                                  {rowLabel}
                                </div>
                                <div className="grid grid-cols-1 gap-2">
                                  {cols.map((colLabel) => {
                                    const selected = gridVal[rowLabel] === colLabel;
                                    return (
                                      <button
                                        key={colLabel}
                                        type="button"
                                        onClick={() => setChoiceGridCell(q, rowLabel, colLabel)}
                                        className={`min-h-[44px] w-full px-3.5 py-2 rounded-md border text-sm font-semibold inline-flex items-center gap-2.5 text-left transition-colors cursor-pointer ${
                                          selected
                                            ? 'border-[#005aa0] bg-[#f0f7ff] text-[#005aa0] ring-1 ring-[#005aa0]/25'
                                            : 'border-gray-200 bg-white text-black hover:bg-slate-50'
                                        }`}
                                      >
                                        <span
                                          className={`w-4 h-4 rounded-full border-2 flex items-center justify-center shrink-0 ${
                                            selected
                                              ? 'border-[#005aa0] bg-[#005aa0]'
                                              : 'border-slate-400 bg-white'
                                          }`}
                                          aria-hidden="true"
                                        >
                                          {selected && <span className="w-1.5 h-1.5 rounded-full bg-white" />}
                                        </span>
                                        <span className="min-w-0 flex-1 break-words [overflow-wrap:anywhere]">
                                          {colLabel}
                                        </span>
                                      </button>
                                    );
                                  })}
                                </div>
                              </div>
                            ))}
                          </div>

                          {/* Desktop matrix table */}
                          <div className="hidden sm:block overflow-x-auto rounded-md border border-gray-200 bg-white">
                            <table className="w-full text-sm border-collapse">
                              <thead>
                                <tr className="border-b border-gray-200 bg-slate-50">
                                  <th className="py-3 px-4 text-left font-bold text-black">
                                    項目
                                  </th>
                                  {cols.map((colLabel) => (
                                    <th
                                      key={colLabel}
                                      className="py-3 px-3 text-center font-bold text-black border-l border-slate-200/70"
                                    >
                                      {colLabel}
                                    </th>
                                  ))}
                                </tr>
                              </thead>
                              <tbody className="divide-y divide-slate-200">
                                {rows.map((rowLabel, rIdx) => (
                                  <tr
                                    key={rowLabel}
                                    className={
                                      rIdx % 2 === 1
                                        ? 'bg-slate-50/40 hover:bg-blue-50/30'
                                        : 'bg-white hover:bg-blue-50/30'
                                    }
                                  >
                                    <td className="py-3 px-4 font-semibold text-black">
                                      {rowLabel}
                                    </td>
                                    {cols.map((colLabel) => {
                                      const selected = gridVal[rowLabel] === colLabel;
                                      return (
                                        <td
                                          key={colLabel}
                                          className={`py-2 px-2 text-center border-l border-slate-200/60 transition-colors ${
                                            selected ? 'bg-[#f0f7ff]' : ''
                                          }`}
                                        >
                                          <button
                                            type="button"
                                            onClick={() => setChoiceGridCell(q, rowLabel, colLabel)}
                                            aria-label={`${rowLabel}: ${colLabel}`}
                                            aria-pressed={selected}
                                            className="w-11 h-11 inline-flex items-center justify-center rounded-md hover:bg-blue-100/70 cursor-pointer"
                                          >
                                            <span
                                              className={`w-5 h-5 rounded-full border-2 flex items-center justify-center transition-colors ${
                                                selected
                                                  ? 'border-[#005aa0] bg-[#005aa0]'
                                                  : 'border-slate-400 bg-white'
                                              }`}
                                            >
                                              {selected && (
                                                <span className="w-2 h-2 rounded-full bg-white" />
                                              )}
                                            </span>
                                          </button>
                                        </td>
                                      );
                                    })}
                                  </tr>
                                ))}
                              </tbody>
                            </table>
                          </div>
                        </div>
                      );
                    })()}

                    {/* 9. Checkbox Grid */}
                    {cType === 'checkbox_grid' && (() => {
                      const rows = q.rows ?? [];
                      const cols = q.columns ?? [];
                      const gridVal =
                        answers[q.id] && typeof answers[q.id] === 'object' && !Array.isArray(answers[q.id])
                          ? (answers[q.id] as Record<string, string[]>)
                          : {};
                      return (
                        <div className="pt-1">
                          <div className="space-y-3 sm:hidden">
                            {rows.map((rowLabel) => {
                              const rowCols = Array.isArray(gridVal[rowLabel]) ? gridVal[rowLabel] : [];
                              return (
                                <div
                                  key={rowLabel}
                                  className="rounded-md border border-gray-200 bg-white p-3.5 space-y-2.5"
                                >
                                  <div className="text-sm font-bold text-black break-words [overflow-wrap:anywhere]">
                                    {rowLabel}
                                  </div>
                                  <div className="grid grid-cols-1 gap-2">
                                    {cols.map((colLabel) => {
                                      const selected = rowCols.includes(colLabel);
                                      return (
                                        <button
                                          key={colLabel}
                                          type="button"
                                          onClick={() => toggleCheckboxGridCell(q.id, rowLabel, colLabel)}
                                          className={`min-h-[44px] w-full px-3.5 py-2 rounded-md border text-sm font-semibold inline-flex items-center gap-2.5 text-left transition-colors cursor-pointer ${
                                            selected
                                              ? 'border-[#005aa0] bg-[#f0f7ff] text-[#005aa0] ring-1 ring-[#005aa0]/25'
                                              : 'border-gray-200 bg-white text-black hover:bg-slate-50'
                                          }`}
                                        >
                                          <span
                                            className={`w-4 h-4 rounded border-2 flex items-center justify-center shrink-0 ${
                                              selected
                                                ? 'border-[#005aa0] bg-[#005aa0] text-white'
                                                : 'border-slate-400 bg-white'
                                            }`}
                                            aria-hidden="true"
                                          >
                                            {selected && <Check className="w-3 h-3 stroke-[2.8]" />}
                                          </span>
                                          <span className="min-w-0 flex-1 break-words [overflow-wrap:anywhere]">
                                            {colLabel}
                                          </span>
                                        </button>
                                      );
                                    })}
                                  </div>
                                </div>
                              );
                            })}
                          </div>

                          <div className="hidden sm:block overflow-x-auto rounded-md border border-gray-200 bg-white">
                            <table className="w-full text-sm border-collapse">
                              <thead>
                                <tr className="border-b border-gray-200 bg-slate-50">
                                  <th className="py-3 px-4 text-left font-bold text-black">
                                    項目
                                  </th>
                                  {cols.map((colLabel) => (
                                    <th
                                      key={colLabel}
                                      className="py-3 px-3 text-center font-bold text-black border-l border-slate-200/70"
                                    >
                                      {colLabel}
                                    </th>
                                  ))}
                                </tr>
                              </thead>
                              <tbody className="divide-y divide-slate-200">
                                {rows.map((rowLabel, rIdx) => {
                                  const rowCols = Array.isArray(gridVal[rowLabel])
                                    ? gridVal[rowLabel]
                                    : [];
                                  return (
                                    <tr
                                      key={rowLabel}
                                      className={
                                        rIdx % 2 === 1
                                          ? 'bg-slate-50/40 hover:bg-blue-50/30'
                                          : 'bg-white hover:bg-blue-50/30'
                                      }
                                    >
                                      <td className="py-3 px-4 font-semibold text-black">
                                        {rowLabel}
                                      </td>
                                      {cols.map((colLabel) => {
                                        const selected = rowCols.includes(colLabel);
                                        return (
                                          <td
                                            key={colLabel}
                                            className={`py-2 px-2 text-center border-l border-slate-200/60 transition-colors ${
                                              selected ? 'bg-[#f0f7ff]' : ''
                                            }`}
                                          >
                                            <button
                                              type="button"
                                              onClick={() =>
                                                toggleCheckboxGridCell(q.id, rowLabel, colLabel)
                                              }
                                              aria-label={`${rowLabel}: ${colLabel}`}
                                              aria-pressed={selected}
                                              className="w-11 h-11 inline-flex items-center justify-center rounded-md hover:bg-blue-100/70 cursor-pointer"
                                            >
                                              <span
                                                className={`w-5 h-5 rounded border-2 flex items-center justify-center transition-colors ${
                                                  selected
                                                    ? 'border-[#005aa0] bg-[#005aa0] text-white'
                                                    : 'border-slate-400 bg-white'
                                                }`}
                                              >
                                                {selected && (
                                                  <Check className="w-3.5 h-3.5 stroke-[2.8]" />
                                                )}
                                              </span>
                                            </button>
                                          </td>
                                        );
                                      })}
                                    </tr>
                                  );
                                })}
                              </tbody>
                            </table>
                          </div>
                        </div>
                      );
                    })()}

                    {/* 10. Date */}
                    {cType === 'date' && (
                      <div className="pt-1">
                        {q.includeYear === false ? (
                          <input
                            type="text"
                            value={typeof answers[q.id] === 'string' ? (answers[q.id] as string) : ''}
                            onChange={(e) => setAnswer(q.id, e.target.value)}
                            placeholder={q.includeTime ? '04-15 14:30' : '04-15（月-日）'}
                            className="glass-input w-full sm:w-64 h-12 px-4 rounded-md text-[15px] text-black placeholder:text-gray-500"
                          />
                        ) : (
                          <input
                            type={q.includeTime ? 'datetime-local' : 'date'}
                            value={typeof answers[q.id] === 'string' ? (answers[q.id] as string) : ''}
                            onChange={(e) => setAnswer(q.id, e.target.value)}
                            className="glass-input w-full sm:w-72 h-12 px-4 rounded-md text-[15px] text-black"
                          />
                        )}
                      </div>
                    )}

                    {/* 11. Time */}
                    {cType === 'time' && (
                      <div className="pt-1">
                        {q.timeMode === 'duration' ? (
                          <input
                            type="text"
                            value={typeof answers[q.id] === 'string' ? (answers[q.id] as string) : ''}
                            onChange={(e) => setAnswer(q.id, e.target.value)}
                            placeholder="00:15:30（時間:分:秒）"
                            className="glass-input w-full sm:w-64 h-12 px-4 rounded-md text-[15px] text-black placeholder:text-gray-500"
                          />
                        ) : (
                          <input
                            type="time"
                            value={typeof answers[q.id] === 'string' ? (answers[q.id] as string) : ''}
                            onChange={(e) => setAnswer(q.id, e.target.value)}
                            className="glass-input w-full sm:w-56 h-12 px-4 rounded-md text-[15px] text-black"
                          />
                        )}
                      </div>
                    )}

                    {/* 12. File Upload (Multiple files up to 25MB each via chunked upload) */}
                    {cType === 'file_upload' && (() => {
                      const files = Array.isArray(answers[q.id])
                        ? (answers[q.id] as UploadedFileItem[])
                        : [];
                      const maxFiles = q.maxFiles ?? 5;
                      const maxMb = Math.min(25, Math.max(1, q.maxFileSizeMb ?? 25));
                      const isDragOver = dragOverQuestionId === q.id;
                      const uploadStatus = uploadingByQuestion[q.id];
                      const reachedLimit = files.length >= maxFiles;
                      return (
                        <div className="pt-1 space-y-3 min-w-0">
                          <label
                            onDragOver={(e) => {
                              e.preventDefault();
                              if (!reachedLimit) setDragOverQuestionId(q.id);
                            }}
                            onDragLeave={() => setDragOverQuestionId(null)}
                            onDrop={(e) => {
                              if (reachedLimit) {
                                e.preventDefault();
                                setDragOverQuestionId(null);
                                return;
                              }
                              void handleFileDrop(q, e);
                            }}
                            className={`flex flex-col items-center justify-center min-h-[136px] px-4 py-6 rounded-md border-2 border-dashed transition-all text-center ${
                              reachedLimit
                                ? 'border-slate-200 bg-slate-50/80 opacity-80 cursor-not-allowed'
                                : isDragOver
                                  ? 'border-blue-600 bg-blue-50/90 scale-[1.01] cursor-pointer'
                                  : 'border-slate-300 bg-white/85 hover:border-blue-500 hover:bg-white cursor-pointer'
                            }`}
                          >
                            <span className="w-11 h-11 rounded-md bg-blue-50 border border-blue-200 flex items-center justify-center text-blue-700 mb-3">
                              {uploadStatus ? (
                                <Loader2 className="w-5 h-5 animate-spin" aria-hidden="true" />
                              ) : (
                                <Upload className="w-5 h-5" aria-hidden="true" />
                              )}
                            </span>
                            <span className="inline-flex items-center px-4 py-2 rounded-md bg-white border border-slate-300 shadow-xs text-sm font-bold text-black">
                              {uploadStatus
                                ? 'アップロード中...'
                                : reachedLimit
                                  ? `上限（${maxFiles}ファイル）に達しました`
                                  : files.length > 0 && maxFiles > 1
                                    ? 'ファイルを追加 / ドロップ'
                                    : 'ファイルを選択 / ドロップ'}
                            </span>
                            <span className="mt-2 text-[13px] font-medium text-black tabular-nums break-words">
                              {maxFiles > 1
                                ? `複数選択可 · 最大 ${maxFiles} ファイル（選択済み ${files.length}/${maxFiles}） · 1ファイル最大 ${maxMb}MB`
                                : `最大 1 ファイル · 1ファイル最大 ${maxMb}MB まで`}
                            </span>
                            <input
                              type="file"
                              accept={buildAcceptString(q.allowedFileTypes)}
                              multiple={maxFiles > 1}
                              disabled={Boolean(uploadStatus) || reachedLimit}
                              onChange={(e) => handleFileChange(q, e)}
                              className="sr-only"
                            />
                          </label>

                          {uploadStatus && (
                            <div className="rounded-md border border-blue-200 bg-blue-50 px-4 py-3 space-y-1.5 min-w-0">
                              <div className="flex items-center justify-between text-xs font-bold text-blue-900 gap-2 min-w-0">
                                <span className="truncate min-w-0 flex-1">{uploadStatus.fileName}</span>
                                <span className="tabular-nums shrink-0">{uploadStatus.progress}%</span>
                              </div>
                              <div className="w-full h-2 bg-slate-200 overflow-hidden rounded-sm">
                                <div
                                  className="h-full bg-[#005aa0] transition-all duration-150"
                                  style={{ width: `${uploadStatus.progress}%` }}
                                />
                              </div>
                            </div>
                          )}

                          {files.length > 0 && (
                            <div className="space-y-2 min-w-0">
                              {files.map((f, fIdx) => {
                                const thumbSrc =
                                  (f.id && localPreviews[f.id]) || f.dataUrl || '';
                                return (
                                  <div
                                    key={`${f.name}-${fIdx}`}
                                    className="flex items-center justify-between gap-3 px-4 py-2.5 rounded-md bg-white border border-slate-300 text-sm min-w-0"
                                  >
                                    <div className="flex items-center gap-3 min-w-0 flex-1">
                                      {thumbSrc && f.type.startsWith('image/') ? (
                                        <img
                                          src={thumbSrc}
                                          alt={f.name}
                                          className="w-10 h-10 rounded-md object-cover shrink-0 border border-slate-200"
                                        />
                                      ) : (
                                        <FileText className="w-5 h-5 text-blue-700 shrink-0" aria-hidden="true" />
                                      )}
                                      <div className="min-w-0 flex-1">
                                        <div className="font-semibold text-black break-words [overflow-wrap:anywhere]">
                                          {f.name}
                                        </div>
                                        <div className="text-[13px] text-black tabular-nums">
                                          {formatFileSize(f.size)}
                                        </div>
                                      </div>
                                    </div>
                                    <button
                                      type="button"
                                      onClick={() => removeUploadedFile(q.id, fIdx)}
                                      className="min-w-[44px] min-h-[44px] flex items-center justify-center text-black hover:text-red-700 cursor-pointer shrink-0"
                                      title="ファイルを削除"
                                    >
                                      <Trash2 className="w-4 h-4" />
                                    </button>
                                  </div>
                                );
                              })}
                            </div>
                          )}
                        </div>
                      );
                    })()}

                    {/* 13. Electronic Signature */}
                    {cType === 'signature' && (
                      <div className="pt-1">
                        <SignaturePadField
                          value={answers[q.id] as SignatureAnswerValue | undefined}
                          mode={q.signatureMode ?? 'both'}
                          disabled={submitting}
                          onChange={(val) => setAnswer(q.id, val)}
                        />
                      </div>
                    )}

                    <AnimatePresence initial={false}>
                      {error && (
                        <motion.p
                          initial={{ opacity: 0, y: -4 }}
                          animate={{ opacity: 1, y: 0 }}
                          exit={{ opacity: 0, y: -4 }}
                          transition={{ duration: 0.16 }}
                          className="text-sm font-bold text-red-700 flex items-center gap-2 bg-red-50 border border-red-200 rounded-md px-3.5 py-2.5"
                        >
                          <AlertCircle className="w-4 h-4 shrink-0" aria-hidden="true" />
                          <span>{error}</span>
                        </motion.p>
                      )}
                    </AnimatePresence>
                  </motion.fieldset>
                );
              })}
            </motion.div>
          </AnimatePresence>

          {showPayerInfoInputs && (
            <div
              id="payer-info-card"
              className="bg-[#f8fafc] rounded-md p-4 sm:p-5 space-y-4 border border-gray-200"
            >
              <div className="text-base font-bold text-black">
                {showPayerNameField
                  ? 'お支払い者情報（領収書宛名・送付先）'
                  : 'お支払い者情報（領収書送付先）'}
              </div>

              <div
                className={
                  showPayerNameField && showPayerEmailField
                    ? 'grid grid-cols-1 sm:grid-cols-2 gap-4'
                    : 'grid grid-cols-1 gap-4'
                }
              >
                {showPayerNameField && (
                  <div>
                    <label htmlFor="payer-name-input" className="block text-sm font-bold text-black mb-1.5">
                      お名前・法人名
                      <span className="inline-block align-middle ml-2 bg-gray-200 text-black text-[11px] px-1.5 py-0.5 rounded font-medium leading-none">
                        任意
                      </span>
                    </label>
                    <input
                      id="payer-name-input"
                      type="text"
                      autoComplete="name"
                      value={payerName}
                      onChange={(e) => {
                        setPayerName(e.target.value);
                        clearError('payerName');
                      }}
                      placeholder="例: 山田 太郎 / 株式会社〇〇"
                      className={`glass-input w-full h-11 px-3.5 rounded-md text-sm text-black placeholder:text-gray-500 ${
                        fieldErrors.payerName ? 'border-red-500 ring-2 ring-red-200' : ''
                      }`}
                    />
                    {fieldErrors.payerName && (
                      <p className="mt-1 text-xs font-bold text-red-700">{fieldErrors.payerName}</p>
                    )}
                  </div>
                )}

                {showPayerEmailField && (
                  <div>
                    <label htmlFor="payer-email-input" className="block text-sm font-bold text-black mb-1.5">
                      メールアドレス（領収書送付先）
                      {isPaymentOnly && survey.payment?.sendReceiptEmail !== false ? (
                        <span className="inline-block align-middle ml-2 bg-red-600 text-white text-[11px] px-1.5 py-0.5 rounded font-bold leading-none">
                          必須
                        </span>
                      ) : (
                        <span className="inline-block align-middle ml-2 bg-gray-200 text-black text-[11px] px-1.5 py-0.5 rounded font-medium leading-none">
                          任意
                        </span>
                      )}
                    </label>
                    <input
                      id="payer-email-input"
                      type="email"
                      autoComplete="email"
                      value={payerEmail}
                      onChange={(e) => {
                        setPayerEmail(e.target.value);
                        clearError('payerEmail');
                      }}
                      placeholder="name@example.com"
                      className={`glass-input w-full h-11 px-3.5 rounded-md text-sm text-black placeholder:text-gray-500 ${
                        fieldErrors.payerEmail ? 'border-red-500 ring-2 ring-red-200' : ''
                      }`}
                    />
                    {fieldErrors.payerEmail && (
                      <p className="mt-1 text-xs font-bold text-red-700">{fieldErrors.payerEmail}</p>
                    )}
                  </div>
                )}
              </div>
            </div>
          )}

          {isLastStep && survey.allowRespondentCopy && !isPaymentOnly && (
            hasEmailQuestion ? (
              <div className="bg-[#f0f7ff] border border-[#cce3f8] rounded-md px-4 py-3 text-xs sm:text-sm font-semibold text-black flex items-center gap-2">
                <Mail className="w-4 h-4 text-[#005aa0] shrink-0" aria-hidden="true" />
                <span>
                  回答内容の控え・関連書類は、設問でご入力いただいたメールアドレス宛に自動送信されます。
                </span>
              </div>
            ) : (
              <div className="bg-[#f8fafc] border border-gray-200 rounded-md p-4 sm:p-5 space-y-3">
                <label className="flex items-start sm:items-center gap-2.5 text-[15px] font-bold text-black cursor-pointer select-none">
                  <input
                    id="respondent-want-copy"
                    type="checkbox"
                    checked={wantCopy}
                    onChange={(e) => {
                      const checked = e.target.checked;
                      setWantCopy(checked);
                      clearError('copyEmail');
                      if (checked && !copyEmail.trim()) {
                        const existingEmail = payerEmail.trim();
                        if (existingEmail && STRICT_EMAIL_RE.test(existingEmail)) {
                          setCopyEmail(existingEmail);
                        }
                      }
                    }}
                    className="w-5 h-5 mt-0.5 sm:mt-0 rounded accent-[#005aa0] cursor-pointer shrink-0"
                  />
                  <span className="leading-snug">回答内容のコピーを自分のメールアドレスに送信する（任意）</span>
                </label>

                {wantCopy && (
                  <div className="space-y-1.5 pl-0 sm:pl-7">
                    <label
                      htmlFor="respondent-copy-email"
                      className="block text-sm font-semibold text-black"
                    >
                      送信先メールアドレス
                    </label>
                    <div className="relative">
                      <Mail
                        className="w-4 h-4 text-black absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none"
                        aria-hidden="true"
                      />
                      <input
                        id="respondent-copy-email"
                        type="email"
                        autoComplete="email"
                        value={copyEmail}
                        onChange={(e) => {
                          setCopyEmail(e.target.value);
                          clearError('copyEmail');
                        }}
                        placeholder="name@example.com"
                        className={`glass-input w-full h-12 pl-10 pr-4 rounded-md text-[15px] text-black placeholder:text-gray-500 ${
                          fieldErrors.copyEmail ? 'border-red-500 ring-2 ring-red-200' : ''
                        }`}
                      />
                    </div>
                    {fieldErrors.copyEmail && (
                      <p className="text-sm font-bold text-red-700 flex items-center gap-1.5">
                        <AlertCircle className="w-4 h-4 shrink-0" aria-hidden="true" />
                        <span>{fieldErrors.copyEmail}</span>
                      </p>
                    )}
                  </div>
                )}
              </div>
            )
          )}

          {isLastStep && isPaidSurvey && survey.payment && (
            <div className="rounded-md p-4 sm:p-5 space-y-3 border border-[#cce3f8] bg-[#f0f7ff]">
              <div className="flex flex-wrap items-center justify-between gap-2 sm:gap-3">
                <div className="text-[15px] font-bold text-black">
                  オンライン決済のご案内
                </div>
                <span className="text-xl font-bold text-[#005aa0] tabular-nums shrink-0">
                  {formatCurrencyAmount(survey.payment.amount, survey.payment.currency)}
                </span>
              </div>
              <div className="text-sm text-black space-y-1 break-words [overflow-wrap:anywhere]">
                <div>
                  品目: <span className="font-semibold text-black">{survey.payment.itemName}</span>
                  （消費税 {survey.payment.taxRatePercent}% 込）
                </div>
                <div>
                  次の画面（本サイト内）でカード情報をご入力いただきます。
                  {survey.payment.issueReceipt && ' 決済完了後、PDF領収書の発行・メール送付に対応しています。'}
                </div>
              </div>
              {!survey.payment.stripeConfigured && (
                <p className="text-xs font-bold text-amber-900 bg-amber-50 border border-amber-300 rounded-md px-3 py-2">
                  ※ 現在、管理者によるオンライン決済の設定が完了していないため、お支払い手続きに進めない場合があります。
                </p>
              )}
            </div>
          )}

          {isLastStep && turnstileSiteKey && (
            <div
              id="turnstile-widget-box"
              className="bg-[#f8fafc] border border-gray-200 rounded-md p-4 sm:p-5 space-y-2.5 overflow-hidden"
            >
              <div className="text-sm font-bold text-black">
                セキュリティ認証（Cloudflare Turnstile）
              </div>
              <div ref={turnstileContainerRef} className="min-h-[65px] flex items-center overflow-x-auto max-w-full" />
              {turnstileError && (
                <p className="text-sm font-bold text-red-700 flex items-center gap-1.5">
                  <AlertCircle className="w-4 h-4 shrink-0" aria-hidden="true" />
                  <span>{turnstileError}</span>
                </p>
              )}
            </div>
          )}

          <AnimatePresence>
            {submitError && (
              <motion.div
                initial={{ opacity: 0, y: -6 }}
                animate={{ opacity: 1, y: 0 }}
                exit={{ opacity: 0, y: -6 }}
                transition={{ duration: 0.16 }}
                className="p-4 rounded-md border border-red-300 bg-red-50 text-sm font-bold text-red-800 flex items-start gap-2"
              >
                <AlertCircle className="w-5 h-5 shrink-0 mt-0.5" aria-hidden="true" />
                <span className="break-words [overflow-wrap:anywhere]">{submitError}</span>
              </motion.div>
            )}
          </AnimatePresence>

          {/* Unified responsive navigation / submit row */}
          <div className="flex flex-col-reverse sm:flex-row pt-6 border-t border-slate-200 items-stretch sm:items-center justify-between gap-3">
            <div>
              {sectionHistory.length > 1 && (
                <button
                  type="button"
                  onClick={handleBackSection}
                  className="w-full sm:w-auto min-h-[48px] px-5 inline-flex items-center justify-center gap-2 text-[15px] font-semibold text-black glass-subcard rounded-md hover:bg-slate-50 cursor-pointer"
                >
                  <ArrowLeft className="w-4 h-4" aria-hidden="true" />
                  <span>前のページへ戻る</span>
                </button>
              )}
            </div>
            <button
              type="submit"
              disabled={submitting || hasActiveUploads}
              className="w-full sm:w-auto min-h-[48px] px-4 sm:px-7 inline-flex items-center justify-center gap-2 text-sm sm:text-[15px] font-bold text-white bg-[#005aa0] rounded-md hover:bg-[#004a80] disabled:opacity-60 transition-colors cursor-pointer whitespace-normal sm:whitespace-nowrap text-center leading-snug shrink-0 shadow-xs"
            >
              <span>
                {hasActiveUploads
                  ? 'アップロード中...'
                  : submitting
                    ? isPaidSurvey
                      ? '決済フォームを準備中...'
                      : '送信中...'
                    : isLastStep
                      ? isPaidSurvey && survey.payment
                        ? `お支払い手続きへ（${formatCurrencyAmount(survey.payment.amount, survey.payment.currency)}）`
                        : '回答を送信する'
                      : '次へ進む'}
              </span>
              {!isLastStep && <ArrowRight className="w-4 h-4 shrink-0" aria-hidden="true" />}
            </button>
          </div>
        </form>
        )}
        </div>
      </div>

      {(() => {
        const targetRf = signingFileId
          ? (survey.referenceFiles ?? []).find((f) => f.id === signingFileId)
          : undefined;
        if (!targetRf) return null;
        return (
          <PdfDirectSignModal
            open={Boolean(targetRf)}
            fileId={targetRf.id}
            fileName={targetRf.fileName}
            signatureSlots={targetRf.signatureSlots ?? []}
            allowFreeSign={Boolean(targetRf.allowRespondentFreeSign)}
            initialRecord={signedDocsByFileId[targetRf.id]}
            fetchPdfBytes={fetchPublicPdfBytes}
            onClose={() => setSigningFileId(null)}
            onConfirm={(record) => {
              setSignedDocsByFileId((prev) => {
                const next = { ...prev };
                if (record) {
                  next[targetRf.id] = record;
                } else {
                  delete next[targetRf.id];
                }
                return next;
              });
              setSignedDocError(null);
              setSigningFileId(null);
            }}
          />
        );
      })()}
    </main>
  );
}
