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
import {
  applyBrandColorToDocument,
  normalizeThemeColor,
  readCachedFormThemeColor,
  writeCachedFormThemeColor,
} from '../lib/theme';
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
          language?: string;
          size?: 'normal' | 'compact' | 'flexible';
          retry?: 'auto' | 'never';
          'retry-interval'?: number;
          callback?: (token: string) => void;
          'expired-callback'?: () => void;
          'timeout-callback'?: () => void;
          'unsupported-callback'?: () => void;
          'error-callback'?: (errorCode?: string | number) => boolean | void;
        }
      ) => string;
      reset: (widgetId?: string) => void;
      remove: (widgetId?: string) => void;
    };
  }
}

function formatTurnstileClientError(errorCode?: string | number): string {
  const code = errorCode !== undefined && errorCode !== null ? String(errorCode).trim() : '';
  const host = typeof window !== 'undefined' ? window.location.hostname : '';
  if (code === '110200') {
    return `このドメイン（${host || '現在のURL'}）は Turnstile の許可リストに登録されていません。Cloudflare ダッシュボードで許可ドメインを追加してください（エラー: 110200）。`;
  }
  if (code === '110100' || code === '110110' || code === '400020' || code === '400070') {
    return `Turnstile のサイトキー（Site Key）が無効です。管理画面の設定をご確認ください（エラー: ${code}）。`;
  }
  if (code === '200100') {
    return '端末の日時がずれているためセキュリティ検証に失敗しました。日時を自動設定にしてから再試行してください（エラー: 200100）。';
  }
  if (code === '200500') {
    return 'セキュリティ検証フレームを読み込めませんでした。広告ブロッカー等を一時的に無効にして再試行してください（エラー: 200500）。';
  }
  if (code.startsWith('300') || code.startsWith('600')) {
    return `セキュリティ検証に失敗しました。ネットワーク環境や拡張機能をご確認のうえ再試行してください（エラー: ${code}）。`;
  }
  return code
    ? `セキュリティ検証を読み込めませんでした（エラー: ${code}）。再試行してください。`
    : 'セキュリティ検証を読み込めませんでした。広告ブロッカーやネットワークをご確認のうえ再試行してください。';
}

interface RespondentSurveyPageProps {
  slug: string;
  previewData?: PublicSurveyAvailability;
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

export function RespondentSurveyPage({ slug, previewData }: RespondentSurveyPageProps) {
  const [data, setData] = useState<PublicSurveyAvailability | null>(() => previewData ?? null);
  const [loading, setLoading] = useState(() => !previewData);
  const [notFoundError, setNotFoundError] = useState<string | null>(null);
  const [previewNotice, setPreviewNotice] = useState<string | null>(null);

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
  const [turnstileLoading, setTurnstileLoading] = useState(false);
  const [turnstileReloadKey, setTurnstileReloadKey] = useState(0);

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
    if (previewData) {
      setData(previewData);
      setLoading(false);
      setNotFoundError(null);
      const firstSec = previewData.survey.sections?.[0]?.id ?? 'sec_1';
      setSectionHistory((prev) => {
        if (prev.length > 0 && (previewData.survey.sections ?? []).some((s) => s.id === prev[prev.length - 1])) {
          return prev;
        }
        return [firstSec];
      });
      return;
    }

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
    setPreviewNotice(null);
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
  }, [slug, verifyPaymentQuery, previewData]);

  // Apply per-form theme color override while viewing this public form, restoring global theme on unmount
  useEffect(() => {
    if (previewData) return;
    if (!data) return;
    const customColor = normalizeThemeColor(data.survey?.themeColor);
    writeCachedFormThemeColor(slug, customColor);
    if (!customColor || typeof document === 'undefined') return;
    const root = document.documentElement;
    const varNames = [
      '--brand',
      '--brand-dark',
      '--brand-darker',
      '--brand-deepest',
      '--brand-mid',
      '--brand-active',
      '--brand-hover-item',
      '--brand-divider',
      '--brand-link',
      '--brand-tint',
      '--brand-tint-header',
      '--brand-tint-soft',
      '--brand-tint-hover',
      '--brand-border-soft',
      '--brand-subtext',
      '--brand-focus',
      '--color-harp-navy',
      '--color-harp-navy-hover',
      '--color-harp-navy-deep',
      '--color-harp-sky',
    ];
    const prevVars = new Map<string, string>();
    for (const v of varNames) {
      prevVars.set(v, root.style.getPropertyValue(v));
    }
    const themeMeta = document.querySelector('meta[name="theme-color"]');
    const prevMeta = themeMeta?.getAttribute('content') ?? null;

    applyBrandColorToDocument(customColor);

    return () => {
      for (const [v, val] of prevVars.entries()) {
        if (val) root.style.setProperty(v, val);
        else root.style.removeProperty(v);
      }
      if (themeMeta && prevMeta !== null) {
        themeMeta.setAttribute('content', prevMeta);
      }
    };
  }, [slug, data, previewData]);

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
        const computedBrand =
          typeof window !== 'undefined'
            ? getComputedStyle(document.documentElement).getPropertyValue('--brand').trim()
            : '';
        const elements = stripe.elements({
          clientSecret: paymentSession.clientSecret,
          locale: 'ja',
          fonts: [
            {
              cssSrc: 'https://fonts.googleapis.com/css2?family=BIZ+UDPGothic:wght@400;700&display=swap',
            },
          ],
          appearance: {
            theme: 'stripe',
            variables: {
              fontFamily: '"BIZ UDPGothic", "BIZ UDPゴシック", "Noto Sans JP", sans-serif',
              colorPrimary: /^#[0-9A-Fa-f]{6}$/.test(computedBrand) ? computedBrand : '#004B34',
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
      loading ||
      !turnstileSiteKey ||
      !isLastStep ||
      submittedInfo ||
      paymentSession ||
      paidCompletion ||
      verifyingPayment
    ) {
      setTurnstileLoading(false);
      return;
    }

    let cancelled = false;
    let loadTimeoutId: ReturnType<typeof setTimeout> | null = null;
    let readinessPollId: ReturnType<typeof setInterval> | null = null;
    let activeScriptEl: HTMLScriptElement | null = null;

    const clearTimers = () => {
      if (loadTimeoutId) {
        clearTimeout(loadTimeoutId);
        loadTimeoutId = null;
      }
      if (readinessPollId) {
        clearInterval(readinessPollId);
        readinessPollId = null;
      }
    };

    const mountWidget = () => {
      if (cancelled) return;
      const container = turnstileContainerRef.current;
      if (!container || typeof window.turnstile?.render !== 'function') return;
      clearTimers();
      if (turnstileWidgetIdRef.current) {
        try {
          window.turnstile.remove(turnstileWidgetIdRef.current);
        } catch {
          // ignore
        }
        turnstileWidgetIdRef.current = null;
      }
      // Clear any stale iframe/nodes before rendering a fresh Turnstile widget.
      container.replaceChildren();
      setTurnstileToken(null);
      setTurnstileError(null);
      setTurnstileLoading(false);

      const width = container.clientWidth;
      const widgetSize: 'compact' | 'flexible' = width > 0 && width < 320 ? 'compact' : 'flexible';

      try {
        turnstileWidgetIdRef.current = window.turnstile.render(container, {
          sitekey: turnstileSiteKey,
          theme: 'light',
          language: 'ja',
          size: widgetSize,
          retry: 'auto',
          'retry-interval': 4000,
          callback: (tok: string) => {
            if (!cancelled) {
              setTurnstileToken(tok);
              setTurnstileError(null);
              setTurnstileLoading(false);
            }
          },
          'expired-callback': () => {
            if (!cancelled) {
              setTurnstileToken(null);
              setTurnstileError('セキュリティ認証の有効期限が切れました。もう一度認証してください。');
            }
          },
          'timeout-callback': () => {
            if (!cancelled) {
              setTurnstileToken(null);
              setTurnstileError('セキュリティ認証がタイムアウトしました。もう一度お試しください。');
            }
          },
          'unsupported-callback': () => {
            if (!cancelled) {
              setTurnstileToken(null);
              setTurnstileError('お使いのブラウザではセキュリティ認証がサポートされていません。別のブラウザをお試しください。');
            }
          },
          'error-callback': (errorCode?: string | number) => {
            if (!cancelled) {
              setTurnstileToken(null);
              setTurnstileLoading(false);
              setTurnstileError(formatTurnstileClientError(errorCode));
            }
            return true;
          },
        });
      } catch {
        setTurnstileLoading(false);
        setTurnstileError('Turnstile の初期化に失敗しました。再試行してください。');
      }
    };

    const handleScriptError = () => {
      if (cancelled) return;
      clearTimers();
      if (activeScriptEl) {
        activeScriptEl.dataset.cfTurnstileState = 'error';
      }
      setTurnstileLoading(false);
      setTurnstileError('Cloudflare Turnstile スクリプトを読み込めませんでした。広告ブロッカーやネットワーク設定をご確認のうえ再試行してください。');
    };

    const handleScriptLoad = () => {
      if (cancelled) return;
      if (activeScriptEl) {
        activeScriptEl.dataset.cfTurnstileState = 'loaded';
      }
      if (typeof window.turnstile?.render === 'function') {
        mountWidget();
        return;
      }
      // API object may attach slightly after the load event in some browsers.
      readinessPollId = setInterval(() => {
        if (typeof window.turnstile?.render === 'function') {
          mountWidget();
        }
      }, 100);
    };

    if (typeof window.turnstile?.render === 'function') {
      mountWidget();
    } else {
      setTurnstileLoading(true);
      setTurnstileError(null);
      const scriptSelector = 'script[data-cf-turnstile="true"]';
      let scriptEl = document.querySelector<HTMLScriptElement>(scriptSelector);
      if (scriptEl && (scriptEl.dataset.cfTurnstileState === 'error' || turnstileReloadKey > 0)) {
        scriptEl.remove();
        scriptEl = null;
      }
      if (!scriptEl) {
        scriptEl = document.createElement('script');
        scriptEl.src = 'https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit';
        scriptEl.async = true;
        scriptEl.defer = true;
        scriptEl.dataset.cfTurnstile = 'true';
        scriptEl.dataset.cfTurnstileState = 'loading';
        activeScriptEl = scriptEl;
        scriptEl.addEventListener('load', handleScriptLoad, { once: true });
        scriptEl.addEventListener('error', handleScriptError, { once: true });
        document.head.appendChild(scriptEl);
      } else {
        activeScriptEl = scriptEl;
        scriptEl.addEventListener('load', handleScriptLoad, { once: true });
        scriptEl.addEventListener('error', handleScriptError, { once: true });
        if (scriptEl.dataset.cfTurnstileState === 'loaded') {
          handleScriptLoad();
        }
      }

      loadTimeoutId = setTimeout(() => {
        if (cancelled) return;
        if (typeof window.turnstile?.render === 'function') {
          mountWidget();
        } else {
          handleScriptError();
        }
      }, 15000);
    }

    return () => {
      cancelled = true;
      clearTimers();
      if (activeScriptEl) {
        activeScriptEl.removeEventListener('load', handleScriptLoad);
        activeScriptEl.removeEventListener('error', handleScriptError);
      }
      if (turnstileWidgetIdRef.current && window.turnstile) {
        try {
          window.turnstile.remove(turnstileWidgetIdRef.current);
        } catch {
          // ignore
        }
        turnstileWidgetIdRef.current = null;
      }
    };
  }, [
    loading,
    turnstileSiteKey,
    turnstileReloadKey,
    isLastStep,
    submittedInfo,
    paymentSession,
    paidCompletion,
    verifyingPayment,
  ]);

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

    if (previewData) {
      setPreviewNotice(
        isPaymentRequiredFlow
          ? '入力チェックは完了しました（プレビューのため実際の送信・決済画面への遷移は行われません）。'
          : '入力チェックは完了しました（プレビューのため実際の送信は行われません）。'
      );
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
      if (turnstileSiteKey) {
        setTurnstileToken(null);
        if (turnstileWidgetIdRef.current && window.turnstile) {
          try {
            window.turnstile.reset(turnstileWidgetIdRef.current);
          } catch {
            setTurnstileReloadKey((k) => k + 1);
          }
        }
      }
      if (err instanceof ApiError) {
        if (err.fieldErrors) setFieldErrors(err.fieldErrors);
        setSubmitError(err.message);
        if (err.message.includes('Turnstile') || err.message.includes('セキュリティ認証')) {
          setTurnstileError(err.message);
        }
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

  const handleBackToHistorySection = (targetSectionId: string, fromPayment = false) => {
    if (fromPayment && confirmingPayment) return;
    const histIdx = sectionHistory.lastIndexOf(targetSectionId);
    if (histIdx < 0) return;
    if (!fromPayment && histIdx === sectionHistory.length - 1) return;

    setSubmitError(null);
    if (fromPayment) {
      setPaymentSession(null);
      setPaymentCardError(null);
      setStripeMountError(null);
      setStripeReady(false);
      setPdfError(null);
    }
    setSectionHistory((prev) => {
      const idx = prev.lastIndexOf(targetSectionId);
      return idx >= 0 ? prev.slice(0, idx + 1) : prev;
    });
    window.scrollTo({ top: 0, behavior: 'smooth' });
  };

  const handleBackFromPayment = () => {
    if (confirmingPayment) return;
    setPaymentSession(null);
    setPaymentCardError(null);
    setStripeMountError(null);
    setStripeReady(false);
    setPdfError(null);
    window.scrollTo({ top: 0, behavior: 'smooth' });
  };

  const renderPaidStepBar = (activeStep: 1 | 2 | 3) => {
    const hasMultiSections = sections.length > 1;
    const steps: Array<{
      key: string;
      label: string;
      isActive: boolean;
      sectionId?: string;
      isCompleted?: boolean;
      onClick?: () => void;
      title?: string;
    }> = [];

    if (hasMultiSections) {
      sections.forEach((sec, idx) => {
        const secLabel = `${idx + 1}. ${(sec.title || '').trim() || `セクション ${idx + 1}`}`;
        const isCurrentInputSec = activeStep === 1 && sec.id === currentSectionId;
        const histIdx = sectionHistory.lastIndexOf(sec.id);
        const isVisitedBeforeCurrent =
          activeStep === 1 && histIdx >= 0 && histIdx < sectionHistory.length - 1;
        const isVisitedFromPayment = activeStep === 2 && histIdx >= 0 && !confirmingPayment;
        const isCompleted =
          activeStep === 3 ||
          (activeStep === 2 && histIdx >= 0) ||
          (activeStep === 1 && histIdx >= 0 && histIdx < sectionHistory.length - 1);

        steps.push({
          key: `sec-${sec.id}`,
          label: secLabel,
          isActive: isCurrentInputSec,
          sectionId: sec.id,
          isCompleted,
          onClick: isVisitedFromPayment
            ? () => handleBackToHistorySection(sec.id, true)
            : isVisitedBeforeCurrent
              ? () => handleBackToHistorySection(sec.id, false)
              : undefined,
          title:
            isVisitedFromPayment || isVisitedBeforeCurrent
              ? `「${sec.title || `セクション ${idx + 1}`}」に戻る`
              : undefined,
        });
      });

      if (isPaidSurvey) {
        steps.push({
          key: 'payment',
          label: `${sections.length + 1}. お支払い`,
          isActive: activeStep === 2,
          isCompleted: activeStep === 3,
        });
        steps.push({
          key: 'complete',
          label: `${sections.length + 2}. 手続き完了`,
          isActive: activeStep === 3,
        });
      } else {
        steps.push({
          key: 'complete',
          label: `${sections.length + 1}. 送信完了`,
          isActive: activeStep === 3,
        });
      }
    } else {
      steps.push({
        key: 'input',
        label: '1. 内容入力',
        isActive: activeStep === 1,
        isCompleted: activeStep > 1,
        onClick: activeStep === 2 && !confirmingPayment ? handleBackFromPayment : undefined,
        title: activeStep === 2 ? '内容入力画面に戻る' : undefined,
      });
      steps.push({
        key: 'payment',
        label: '2. お支払い',
        isActive: activeStep === 2,
        isCompleted: activeStep === 3,
      });
      steps.push({
        key: 'complete',
        label: '3. 手続き完了',
        isActive: activeStep === 3,
      });
    }

    return (
      <div
        role="navigation"
        aria-label="手続きステップ"
        className="flex h-9 bg-[#A2ABA7] border-b border-[#87918C] overflow-x-auto overflow-y-hidden select-none"
      >
        {steps.map((item) => {
          const baseClass = `bank-step-item bank-step-item-fill bank-step-item-end min-w-[96px] sm:min-w-0 text-[11px] sm:text-[12px] ${
            item.isActive
              ? 'bg-[var(--brand)] z-10'
              : item.isCompleted
                ? 'bg-[var(--brand-mid)]'
                : 'bg-[#8F9995]'
          }`;

          if (item.onClick) {
            return (
              <button
                key={item.key}
                type="button"
                onClick={item.onClick}
                title={item.title}
                className={`${baseClass} cursor-pointer hover:brightness-110 transition-[filter]`}
              >
                <span className="truncate">{item.label}</span>
              </button>
            );
          }

          return (
            <div
              key={item.key}
              aria-current={item.isActive ? 'step' : undefined}
              className={baseClass}
            >
              <span className="truncate">{item.label}</span>
            </div>
          );
        })}
      </div>
    );
  };

  if (loading) {
    return <RespondentSurveySkeleton themeColor={previewData ? previewData.survey.themeColor : readCachedFormThemeColor(slug)} />;
  }

  if (notFoundError || !data) {
    return (
      <main className="max-w-lg mx-auto px-0 sm:px-6 py-0 sm:py-16">
        <motion.div
          initial={{ opacity: 0 }}
          animate={{ opacity: 1, y: 0, scale: 1 }}
          transition={{ duration: 0.35, ease: EASE_OUT_EXPO }}
          className="bg-white border-0 sm:border sm:border-[#D9DEDC] rounded-[3px]  shadow-none overflow-hidden"
        >
          
          <div className="p-6 sm:p-9 text-center space-y-3">
            <div className="inline-block px-2.5 py-0.5 rounded-[3px] border border-[#BCC6C2] bg-[#F5F6F6] text-[11px] font-bold text-[#333333]">
              エラー
            </div>
            <h1 className="text-xl font-bold text-[#222222]">アンケートが見つかりません</h1>
            <p className="text-[14px] text-[#333333] leading-relaxed break-words [overflow-wrap:anywhere]">
              {notFoundError || 'URLが変更されたか、公開が終了した可能性があります。案内元のURLをもう一度ご確認ください。'}
            </p>
          </div>
        </motion.div>
      </main>
    );
  }

  if (!data.available) {
    const statusLabel =
      data.reason === 'draft' ? '準備中' : data.reason === 'expired' ? '期限終了' : '受付終了';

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
          initial={{ opacity: 0 }}
          animate={{ opacity: 1, y: 0, scale: 1 }}
          transition={{ duration: 0.35, ease: EASE_OUT_EXPO }}
          className="bg-white border-0 sm:border sm:border-[#A8B3AF] rounded-[3px] shadow-none overflow-hidden"
        >
          <div className="p-6 sm:p-9 text-center space-y-3">
            <div className="inline-block px-2.5 py-0.5 rounded-[3px] border border-[#BCC6C2] bg-[#F5F6F6] text-[11px] font-bold text-[#333333]">
              {statusLabel}
            </div>
            <h1 className="text-xl font-bold text-[#222222] break-words [overflow-wrap:anywhere]">
              {data.survey.title}
            </h1>
            <p className="text-base font-bold text-[#222222] pt-2">{statusHeading}</p>
            <p className="text-[14px] text-[#333333] leading-relaxed break-words [overflow-wrap:anywhere]">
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
        <div className="bg-white border-0 sm:border sm:border-[#D9DEDC] rounded-[3px]  shadow-none overflow-hidden">
          
          <div className="p-6 sm:p-8 text-center space-y-3">
            <h1 className="text-lg font-bold text-[#222222]">決済状況を確認しています...</h1>
            <p className="text-sm text-[#333333]">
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
        <div className="bg-white border-0 sm:border sm:border-[#C83232] rounded-[3px] shadow-none overflow-hidden">
          <div className="p-6 sm:p-9 text-center space-y-3">
            <div className="inline-block px-2.5 py-0.5 border border-[#C83232] bg-[#FDF2F2] text-[11px] font-bold text-[#B42323] rounded-[3px]">
              エラー
            </div>
            <h1 className="text-xl font-bold text-[#222222]">決済状況の確認に失敗しました</h1>
            <p className="text-sm text-[#333333] leading-relaxed break-words [overflow-wrap:anywhere]">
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
      <main className="max-w-3xl mx-auto px-0 sm:px-6 py-0 sm:py-8">
        <div className="bg-white border-b sm:border border-[#C4D0CA] sm:rounded-[3px] overflow-hidden">
          {renderPaidStepBar(3)}

          <div className="px-4 py-6 sm:px-10 sm:py-9 space-y-6">
            <div className="text-center space-y-3">
              <div
                className={`inline-block px-3 py-1 rounded-[3px] border text-[12px] font-bold ${
                  isPaid
                    ? 'bg-[#EEF8F4] border-[#16835B] text-[#16835B]'
                    : 'bg-[#FFF9EE] border-[#E5C98B] text-[#8A5A00]'
                }`}
              >
                {isPaid ? '決済完了' : '確認中'}
              </div>
              <h1 className="text-[22px] sm:text-[24px] font-bold text-[#222222] tracking-tight">
                {isPaid ? 'お支払いが完了しました' : '決済確認中です'}
              </h1>
              <p className="text-[14px] sm:text-[15px] text-[#222222] leading-relaxed break-words [overflow-wrap:anywhere]">
                {isPaid
                  ? `「${data.survey.title}」のお手続きと決済が完了しました。必要に応じて領収書PDFや受付控えPDFを保存してください。`
                  : '決済の反映を確認中です。数秒後に「最新の状態を再確認」を押してください。'}
              </p>
            </div>

            {pay && (
              <div className="rounded-[3px] border border-[#D9DEDC] bg-white divide-y divide-[#E7ECEA] text-[14px]">
                <div className="px-4 py-3 flex items-center justify-between gap-3">
                  <span className="text-[#666666] font-medium shrink-0">お支払い金額</span>
                  <span className="text-[18px] font-bold text-[#C83232] tabular-nums text-right">
                    {formatCurrencyAmount(pay.amount, pay.currency)}
                  </span>
                </div>
                <div className="px-4 py-3 flex items-start justify-between gap-3">
                  <span className="text-[#666666] font-medium shrink-0">品目</span>
                  <span className="font-semibold text-[#222222] text-right min-w-0 break-words [overflow-wrap:anywhere]">
                    {pay.itemName}
                  </span>
                </div>
                <div className="px-4 py-3 flex items-center justify-between gap-3">
                  <span className="text-[#666666] font-medium shrink-0">領収書番号</span>
                  <span className="font-notosans text-[13px] font-semibold text-[#222222] text-right min-w-0 break-all">
                    {pay.receiptNumber}
                  </span>
                </div>
                {pay.paidAt && (
                  <div className="px-4 py-3 flex items-center justify-between gap-3">
                    <span className="text-[#666666] font-medium shrink-0">決済日時</span>
                    <span className="tabular-nums text-[#222222] text-right">{formatJaDateTime(pay.paidAt)}</span>
                  </div>
                )}
              </div>
            )}

            {isPaid && pay?.receiptEmailSentAt && (
              <div className="rounded-[3px] border border-[#9FD4BE] bg-[#EEF8F4] px-4 py-3 text-[13px] font-semibold text-[#116446]">
                領収書PDF（<span className="font-notosans">{pay.customerEmail || 'ご登録メールアドレス'}</span>宛）をメールで自動送付しました。
              </div>
            )}

            {canDownloadReceipt && pay && (
              <div className="space-y-2 pt-1">
                <label
                  htmlFor="receipt-addressee-input"
                  className="block text-[13px] font-semibold text-[#222222]"
                >
                  領収書の宛名（変更可能）
                </label>
                <input
                  id="receipt-addressee-input"
                  type="text"
                  value={receiptAddressee}
                  onChange={(e) => setReceiptAddressee(e.target.value)}
                  placeholder="例: 株式会社〇〇 / 山田 太郎"
                  className="glass-input w-full h-11 px-3.5 rounded-[3px] text-sm text-[#222222] placeholder:text-[#888888]"
                />
              </div>
            )}

            {pdfError && (
              <p className="text-xs font-semibold text-[#C83232] bg-[#FDF2F2] border border-[#E8B4B4] rounded-[3px] px-3.5 py-2.5">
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
                  className="w-full min-h-[44px] inline-flex items-center justify-center text-sm font-bold text-white bg-[var(--brand)] rounded-[3px] hover:bg-[var(--brand-dark)] cursor-pointer"
                >
                  最新の状態を再確認
                </button>
              )}

              {canDownloadReceipt && pay &&
                (completionReceiptPdfUrl ? (
                  <a
                    href={completionReceiptPdfUrl}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="w-full min-h-[44px] inline-flex items-center justify-center text-sm font-bold text-white bg-[#16835B] rounded-[3px] hover:bg-[#173f26]"
                  >
                    領収書PDFを表示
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
                    className="w-full min-h-[44px] inline-flex items-center justify-center text-sm font-bold text-white bg-[#16835B] rounded-[3px] hover:bg-[#173f26] cursor-pointer disabled:opacity-60"
                  >
                    {downloadingPdfType === 'receipt' ? '領収書PDFを準備中...' : '領収書PDFを表示'}
                  </button>
                ))}

              {completionCopyPdfUrl ? (
                <a
                  href={completionCopyPdfUrl}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="w-full min-h-[44px] inline-flex items-center justify-center text-sm font-bold text-[#222222] bg-white border border-[#8B9793] rounded-[3px] hover:bg-[#ECEFEE]"
                >
                  受付控えPDFを表示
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
                  className="w-full min-h-[44px] inline-flex items-center justify-center text-sm font-bold text-[#222222] bg-white border border-[#8B9793] rounded-[3px] hover:bg-[#ECEFEE] cursor-pointer disabled:opacity-60"
                >
                  受付控えPDFを表示
                </button>
              )}
            </div>

            {data.survey.referenceFiles && data.survey.referenceFiles.length > 0 && (
              <div className="pt-4 border-t border-[#D9DEDC] space-y-2.5 text-left">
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
                        className="min-h-[44px] px-3.5 py-2.5 rounded-[3px] border border-[#C5CECA] bg-white hover:bg-[var(--brand-tint)] flex flex-col sm:flex-row sm:items-center justify-between gap-1.5 sm:gap-3 text-sm font-semibold text-black"
                      >
                        <span className="min-w-0 break-words [overflow-wrap:anywhere] sm:truncate">
                          {rf.fileName}
                          {signedRec ? `（署名済み・${signedRec.signatures.length}箇所）` : ''}
                        </span>
                        <span className="text-[12px] font-bold text-[var(--brand)] underline shrink-0">
                          {signedRec ? '署名済みPDFを開く' : '開く'}
                        </span>
                      </a>
                    );
                  })}
                </div>
              </div>
            )}

            <div className="pt-4 border-t border-[#D9DEDC] text-xs text-black text-center font-notosans break-all">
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
      <main className="max-w-3xl mx-auto px-0 sm:px-6 py-0 sm:py-8">
        <div className="bg-white border-b sm:border border-[#C4D0CA] sm:rounded-[3px] overflow-hidden">
          {renderPaidStepBar(2)}

          <form onSubmit={handleConfirmInDomainPayment} className="px-4 py-6 sm:px-10 sm:py-9 space-y-5">
            <div className="pb-3.5 border-b-2 border-[var(--brand)]">
              <h1 className="text-[20px] sm:text-[22px] font-bold text-[#222222] border-l-4 border-[var(--brand)] pl-3 leading-snug">
                お支払い情報の入力
              </h1>
              <p className="mt-2 text-[13px] text-[#222222]">
                内容と金額をご確認のうえ、カード情報をご入力ください。
              </p>
            </div>

            {payConf && (
              <div className="rounded-[3px] border border-[#C4D0CA] bg-white px-4 py-4 flex flex-wrap items-center justify-between gap-3">
                <div className="text-[14px] min-w-0">
                  <div className="text-[12px] text-[#4A5250] mb-0.5">お支払い対象</div>
                  <div className="font-bold text-[#222222] break-words [overflow-wrap:anywhere]">
                    {payConf.itemName || data.survey.title}
                  </div>
                  <div className="text-[12px] text-[#222222] mt-0.5 break-words [overflow-wrap:anywhere]">
                    消費税（{payConf.taxRatePercent}%）込
                    {paymentSession.customerName ? ` ／ 宛名: ${paymentSession.customerName}` : ''}
                  </div>
                </div>
                <div className="text-right shrink-0">
                  <div className="text-[11px] text-[#4A5250]">お支払い金額</div>
                  <div className="text-[24px] font-bold text-[#C83232] tabular-nums leading-tight">
                    {formatCurrencyAmount(payConf.amount, payConf.currency)}
                  </div>
                </div>
              </div>
            )}

            <div className="rounded-[3px] border border-[#D9DEDC] bg-white p-4 min-h-[180px] space-y-3">
              {!stripeReady && !stripeMountError && (
                <div className="py-8 text-center text-[13px] text-[#666666]">
                  決済フォームを読み込んでいます...
                </div>
              )}
              {stripeMountError && (
                <div className="p-3 rounded-[3px] bg-[#FDF2F2] border border-[#E8B4B4] text-[13px] font-medium text-[#C83232] break-words [overflow-wrap:anywhere]">
                  {stripeMountError}
                </div>
              )}
              <div ref={stripeElementMountRef} className={stripeReady ? 'block' : 'hidden'} />
            </div>

            {paymentCardError && (
              <div
                role="alert"
                className="p-3 rounded-[3px] border border-[#E8B4B4] bg-[#FDF2F2] text-[13px] font-medium text-[#C83232] break-words [overflow-wrap:anywhere]"
              >
                {paymentCardError}
              </div>
            )}

            {pdfError && (
              <p className="text-[13px] font-medium text-[#C83232] bg-[#FDF2F2] border border-[#E8B4B4] rounded-[3px] px-3.5 py-2.5">
                {pdfError}
              </p>
            )}

            <div className="space-y-2.5 pt-2">
              <button
                type="submit"
                disabled={!stripeReady || confirmingPayment}
                className="w-full min-h-[44px] px-4 inline-flex items-center justify-center text-[15px] font-bold text-white bg-[var(--brand)] rounded-[3px] hover:bg-[var(--brand-dark)] disabled:opacity-60 cursor-pointer text-center leading-snug transition-colors"
              >
                {confirmingPayment
                  ? '決済を処理しています...'
                  : payConf
                    ? `お支払いを確定する（${formatCurrencyAmount(payConf.amount, payConf.currency)}）`
                    : 'お支払いを確定する'}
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
                className="w-full min-h-[40px] inline-flex items-center justify-center text-sm font-bold text-[#222222] bg-white border border-[#8B9793] rounded-[3px] hover:bg-[#ECEFEE] cursor-pointer disabled:opacity-60"
              >
                受付控えPDFを事前保存
              </button>
            </div>
          </form>
        </div>
      </main>
    );
  }

  if (submittedInfo) {
    const showMultiSectionCompleteBar = sections.length > 1;
    return (
      <main
        className={`${
          showMultiSectionCompleteBar ? 'max-w-3xl' : 'max-w-lg'
        } mx-auto px-0 sm:px-6 py-0 sm:py-16`}
      >
        <div
          className="bg-white border-b sm:border border-[#C4D0CA] sm:rounded-[3px] overflow-hidden"
        >
          {showMultiSectionCompleteBar && renderPaidStepBar(3)}
          <div className="p-6 sm:p-8">
            <div className="pb-4 border-b-2 border-[var(--brand)]">
              <div className="inline-block px-2 py-0.5 text-xs font-semibold text-[#116446] bg-[#EEF8F4] border border-[#9FD4BE] rounded-[3px]">
                受付完了
              </div>
              <h1 className="mt-2.5 text-xl font-bold text-[#222222] border-l-4 border-[var(--brand)] pl-3 leading-snug">回答を送信しました</h1>
            </div>
            <p className="mt-4 text-sm text-[#334155] leading-relaxed break-words [overflow-wrap:anywhere]">
              「{data.survey.title}」へのご協力ありがとうございました。このままブラウザを閉じて問題ありません。
            </p>
            {submittedInfo.copyRequested && submittedInfo.copyEmail && (
              <p className="mt-3 text-sm font-semibold text-[#16835B] bg-[#EEF8F4] border border-[#9FD4BE] rounded-[3px] px-4 py-2.5 break-all">
                回答内容のコピーを <span className="font-notosans">{submittedInfo.copyEmail}</span> 宛に送信しました。
              </p>
            )}
            {pdfError && (
              <p className="mt-3 text-xs font-bold text-[#C83232] bg-[#FDF2F2] border border-[#E8B4B4] rounded-[3px] px-3.5 py-2.5">
                {pdfError}
              </p>
            )}
            <div className="mt-5">
              {completionCopyPdfUrl ? (
                <a
                  href={completionCopyPdfUrl}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="w-full min-h-[44px] inline-flex items-center justify-center text-sm font-bold text-[#222222] bg-white border border-[#8B9793] rounded-[3px] hover:bg-[#ECEFEE]"
                >
                  回答控えPDFを表示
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
                  className="w-full min-h-[44px] inline-flex items-center justify-center text-sm font-bold text-[#222222] bg-white border border-[#8B9793] rounded-[3px] hover:bg-[#ECEFEE] cursor-pointer disabled:opacity-60"
                >
                  {downloadingPdfType === 'copy' ? '回答控えPDFを準備中...' : '回答控えPDFを表示'}
                </button>
              )}
            </div>
            {data.survey.referenceFiles && data.survey.referenceFiles.length > 0 && (
              <div className="mt-5 pt-4 border-t border-[#D9DEDC] space-y-2.5 text-left">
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
                        className="min-h-[44px] px-3.5 py-2.5 rounded-[3px] border border-[#C5CECA] bg-white hover:bg-[var(--brand-tint)] flex flex-col sm:flex-row sm:items-center justify-between gap-1.5 sm:gap-3 text-sm font-semibold text-black"
                      >
                        <span className="min-w-0 break-words [overflow-wrap:anywhere] sm:truncate">
                          {rf.fileName}
                          {signedRec ? `（署名済み・${signedRec.signatures.length}箇所）` : ''}
                        </span>
                        <span className="text-[12px] font-bold text-[var(--brand)] underline shrink-0">
                          {signedRec ? '署名済みPDFを開く' : '開く'}
                        </span>
                      </a>
                    );
                  })}
                </div>
              </div>
            )}
            <div className="mt-6 pt-5 border-t border-[#D9DEDC] text-sm text-black tabular-nums space-y-1.5">
              <div>受付日時: {formatJaDateTime(submittedInfo.submittedAt)}</div>
              <div className="text-[13px] font-notosans text-black break-all">
                受付番号: {submittedInfo.id}
              </div>
            </div>
          </div>
        </div>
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

  const hasVisibleQuestions = visibleQuestions.length > 0;
  const showCopySection = Boolean(isLastStep && survey.allowRespondentCopy && !isPaymentOnly);
  const showPaymentNotice = Boolean(isLastStep && isPaidSurvey && survey.payment);
  const showTurnstileSection = Boolean(isLastStep && turnstileSiteKey);

  return (
    <main className="max-w-3xl mx-auto px-0 sm:px-6 py-0 sm:py-8">
      <div className="bg-white border-b sm:border border-[#C4D0CA] sm:rounded-[3px] overflow-hidden">
        {(isPaidSurvey || sections.length > 1) && renderPaidStepBar(1)}

        <div className="px-4 py-6 sm:px-10 sm:py-9">
          {paymentCancelledBanner && (
            <div
              role="status"
              className="mb-5 px-3.5 py-2.5 rounded-[3px] border border-[#E5C98B] bg-[#FFF9EE] text-[13px] font-medium text-[#8A5A00]"
            >
              決済が中断されました。内容をご確認のうえ、再度お支払いへお進みいただけます。
            </div>
          )}

          <header className="pb-5 border-b-2 border-[var(--brand)]">
            {(sections.length > 1 || survey.closesAt) && (
              <div className="mb-2.5 flex flex-wrap items-center gap-2 text-[13px] font-medium text-[var(--brand)] tabular-nums">
                {sections.length > 1 && (
                  <span>
                    ページ {currentSectionIdx + 1} / {sections.length}
                  </span>
                )}
                {sections.length > 1 && survey.closesAt && (
                  <span aria-hidden="true" className="text-[var(--brand-border-soft)]">|</span>
                )}
                {survey.closesAt && (
                  <span>受付期限: {formatJaDateTime(survey.closesAt)}</span>
                )}
              </div>
            )}

            <h1 className="text-[22px] sm:text-[26px] font-bold tracking-normal text-[#222222] leading-[1.35] border-l-4 border-[var(--brand)] pl-3.5 [text-wrap:balance] break-words [overflow-wrap:anywhere]">
              {survey.title}
            </h1>
            {survey.description && (
              <p className="mt-3.5 px-3.5 py-2.5 border border-[var(--brand-border-soft)] bg-[var(--brand-tint-soft)] text-[14px] sm:text-[15px] text-[#333333] leading-[1.75] whitespace-pre-line break-words [overflow-wrap:anywhere] rounded-[3px]">
                {survey.description}
              </p>
            )}

            {sections.length > 1 && currentSection && (
              <div className="mt-5 pt-4 border-t border-[var(--brand-border-soft)]">
                <div className="text-[16px] sm:text-[17px] font-bold text-[var(--brand)] break-words [overflow-wrap:anywhere]">
                  <span>{currentSection.title}</span>
                </div>
                {currentSection.description && (
                  <p className="mt-1.5 text-[14px] text-[#222222] leading-[1.6] break-words [overflow-wrap:anywhere]">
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
              className="mt-6 rounded-[3px] border border-[var(--brand-border-soft)] bg-white overflow-hidden"
            >
              <div className="flex flex-wrap items-center justify-between gap-2 px-4 py-2.5 bg-[var(--brand-tint)] border-b border-[var(--brand-border-soft)]">
                <div className="text-[14px] font-bold text-[#222222]">
                  <span>ご参照書類・契約書</span>
                </div>
                {survey.hasElectronicSeal && (
                  <span className="text-[12px] font-medium text-[#B42323]">
                    電子印鑑・サイン対応
                  </span>
                )}
              </div>
              <div className="p-4 space-y-3">

              {signedDocError && (
                <div
                  role="alert"
                  className="p-2.5 rounded-[3px] border border-[#C83232] bg-[#FDF2F2] text-[13px] font-medium text-[#B42323]"
                >
                  {signedDocError}
                </div>
              )}

              <div className="divide-y divide-[#D9DEDC]">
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
                      className="py-3 first:pt-1 last:pb-0 space-y-2"
                    >
                      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                        <div className="min-w-0 flex-1">
                          <div className="text-[14px] font-semibold text-[#222222] break-words [overflow-wrap:anywhere] sm:truncate">
                            {rf.fileName}
                          </div>
                          <div className="text-[13px] text-[#222222] tabular-nums mt-0.5 break-words">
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
                              className={`min-h-[40px] px-3.5 py-2 inline-flex items-center justify-center gap-1.5 rounded-[3px] text-xs font-bold text-center leading-snug cursor-pointer ${
                                signedRecord && remainingRequired === 0
                                  ? 'bg-[#EEF8F4] border border-[#9FD4BE] text-[#116446] hover:bg-emerald-100'
                                  : 'bg-[var(--brand)] hover:bg-[var(--brand-dark)] text-white'
                              }`}
                            >
                              {signedRecord && remainingRequired === 0
                                ? `署名を確認・修正 (${signedRecord.signatures.length}箇所)`
                                : remainingRequired > 0
                                  ? `PDFを開いて直接サイン (必須残り${remainingRequired})`
                                  : 'PDFを開いて直接サイン'}
                            </button>
                          )}

                          <a
                            href={api.getPublicReferenceFileUrl(survey.slug, rf.id)}
                            target="_blank"
                            rel="noopener noreferrer"
                            className="min-h-[40px] px-3 inline-flex items-center justify-center rounded-[3px] border border-[#8B9793] bg-white hover:bg-[#ECEFEE] text-[12px] font-bold text-[var(--brand)] shrink-0 whitespace-nowrap"
                          >
                            別タブで開く
                          </a>
                        </div>
                      </div>
                    </div>
                  );
                })}
              </div>
              </div>
            </section>
          )}

          {survey.questions.length === 0 && !isPaymentOnly && !isPaidSurvey ? (
            <div className="mt-6 rounded-[3px] border border-[#D9DEDC] bg-white p-6 text-center space-y-1.5">
              <p className="text-[15px] font-bold text-[#222222]">このアンケートにはまだ設問がありません</p>
              <p className="text-[14px] text-[#222222]">設問が登録されるまでしばらくお待ちください。</p>
            </div>
          ) : (
          <form
            id="respondent-survey-form"
            onSubmit={handleNextOrSubmit}
            noValidate
            className="mt-2"
          >
          <AnimatePresence mode="wait">
            <motion.div
              key={currentSectionId}
              initial={{ opacity: 0 }}
              animate={{ opacity: 1 }}
              exit={{ opacity: 0 }}
              transition={{ duration: 0.12 }}
              className="divide-y divide-[#C5CECA]"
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
                    className={`min-w-0 bg-white py-5 sm:py-6 space-y-3 ${
                      error ? 'pl-3 border-l-2 border-[#C83232]' : ''
                    }`}
                  >
                    <legend className="w-full max-w-full block p-0 mb-0.5">
                      <div className="flex flex-wrap items-baseline justify-between gap-2 min-w-0">
                        <span className="flex-1 min-w-0 flex items-baseline gap-1.5 text-[16px] sm:text-[17px] font-bold text-[#222222] leading-[1.5]">
                          <span className="tabular-nums shrink-0 text-[var(--brand)]">{index + 1}.</span>
                          <span className="min-w-0 break-words [overflow-wrap:anywhere]">
                            {q.label}
                            {q.required ? (
                              <span className="inline-block ml-2 text-[12px] font-semibold text-[#C83232] align-baseline whitespace-nowrap">
                                必須
                              </span>
                            ) : (
                              <span className="inline-block ml-2 text-[12px] font-normal text-[#666666] align-baseline whitespace-nowrap">
                                任意
                              </span>
                            )}
                          </span>
                        </span>
                        {isDone && (
                          <span className="text-[12px] font-normal text-[#16835B] shrink-0 whitespace-nowrap">
                            入力済み
                          </span>
                        )}
                      </div>
                    </legend>

                    {q.description && (
                      <p className="text-[14px] text-[#222222] leading-[1.6] break-words [overflow-wrap:anywhere]">
                        {q.description}
                      </p>
                    )}

                    {/* 0a. Full Name */}
                    {cType === 'full_name' && (
                      <div className="pt-0.5">
                        <input
                          type="text"
                          autoComplete="name"
                          value={typeof answers[q.id] === 'string' ? (answers[q.id] as string) : ''}
                          onChange={(e) => setAnswer(q.id, e.target.value)}
                          placeholder={q.placeholder || '例: 山田 太郎'}
                          className={`glass-input w-full sm:max-w-md h-10 sm:h-11 px-3 rounded-[3px] text-[15px] text-[#222222] placeholder:text-[#A8B3AF] ${
                            error ? 'border-[#C83232]' : ''
                          }`}
                        />
                      </div>
                    )}

                    {/* 0b. Email */}
                    {cType === 'email' && (
                      <div className="pt-0.5 space-y-1">
                        <input
                          type="email"
                          autoComplete="email"
                          value={typeof answers[q.id] === 'string' ? (answers[q.id] as string) : ''}
                          onChange={(e) => setAnswer(q.id, e.target.value)}
                          placeholder={q.placeholder || 'name@example.com'}
                          className={`glass-input w-full sm:max-w-md h-10 sm:h-11 px-3 rounded-[3px] text-[15px] text-[#222222] placeholder:text-[#A8B3AF] ${
                            error ? 'border-[#C83232]' : ''
                          }`}
                        />
                      </div>
                    )}

                    {/* 1. Short Text */}
                    {cType === 'short_text' && (
                      <div className="pt-0.5 space-y-1.5">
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
                          className={`glass-input w-full h-10 sm:h-11 px-3 rounded-[3px] text-[15px] text-[#222222] placeholder:text-[#A8B3AF] ${
                            error ? 'border-[#C83232]' : ''
                          }`}
                        />
                        {(q.minLength || q.maxLength || (q.textFormat && q.textFormat !== 'any')) && (
                          <div className="text-[13px] text-[#222222] tabular-nums">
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
                      <div className="pt-0.5 space-y-1.5">
                        <textarea
                          rows={4}
                          value={typeof answers[q.id] === 'string' ? (answers[q.id] as string) : ''}
                          onChange={(e) => setAnswer(q.id, e.target.value)}
                          placeholder={q.placeholder || '自由にご記入ください'}
                          className={`glass-input w-full rounded-[3px] px-3 py-2.5 text-[15px] text-[#222222] placeholder:text-[#A8B3AF] leading-[1.6] ${
                            error ? 'border-[#C83232]' : ''
                          }`}
                        />
                        <div className="flex justify-between text-[13px] text-[#222222] tabular-nums">
                          <span>
                            {q.minLength ? `${q.minLength}文字以上` : ''}
                            {q.minLength && q.maxLength ? ' · ' : ''}
                            {q.maxLength ? `${q.maxLength}文字以内` : ''}
                          </span>
                          <span>
                            現在 {typeof answers[q.id] === 'string' ? (answers[q.id] as string).length : 0} 文字
                          </span>
                        </div>
                      </div>
                    )}

                    {/* 3. Radio */}
                    {cType === 'radio' && (
                      <div className="divide-y divide-[#E3E8E6] pt-0.5">
                        {(q.options ?? []).map((opt) => {
                          const currentVal = answers[q.id];
                          const checked =
                            currentVal === opt ||
                            (typeof currentVal === 'object' &&
                              !Array.isArray(currentVal) &&
                              'selected' in currentVal &&
                              (currentVal as OtherChoiceAnswer).selected === opt);
                          return (
                            <label
                              key={opt}
                              className="flex items-start gap-2.5 py-2.5 text-[15px] cursor-pointer group"
                            >
                              <input
                                type="radio"
                                name={q.id}
                                value={opt}
                                checked={checked}
                                onChange={() => handleRadioOther(q.id, opt)}
                                className="w-4 h-4 mt-[4px] accent-[var(--brand)] shrink-0 cursor-pointer"
                              />
                              <span
                                className={`leading-[1.55] min-w-0 break-words [overflow-wrap:anywhere] ${
                                  checked
                                    ? 'text-[var(--brand)] font-semibold'
                                    : 'text-[#222222] group-hover:text-[var(--brand)]'
                                }`}
                              >
                                {opt}
                              </span>
                            </label>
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
                            <div className="py-2.5">
                              <label className="flex items-start gap-2.5 text-[15px] cursor-pointer group">
                                <input
                                  type="radio"
                                  name={q.id}
                                  value={OTHER_OPTION_TOKEN}
                                  checked={isOther}
                                  onChange={() =>
                                    handleRadioOther(q.id, OTHER_OPTION_TOKEN, otherText)
                                  }
                                  className="w-4 h-4 mt-[4px] accent-[var(--brand)] shrink-0 cursor-pointer"
                                />
                                <span
                                  className={`leading-[1.55] ${
                                    isOther
                                      ? 'text-[var(--brand)] font-semibold'
                                      : 'text-[#222222] group-hover:text-[var(--brand)]'
                                  }`}
                                >
                                  その他
                                </span>
                              </label>
                              {isOther && (
                                <input
                                  type="text"
                                  value={otherText}
                                  onChange={(e) =>
                                    handleRadioOther(q.id, OTHER_OPTION_TOKEN, e.target.value)
                                  }
                                  placeholder="具体的な内容をご入力ください"
                                  className="glass-input mt-2 ml-6 w-[calc(100%-1.5rem)] sm:max-w-md h-10 px-3 rounded-[3px] text-[15px] text-[#222222] placeholder:text-[#A8B3AF]"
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
                        <div className="pt-0.5 space-y-1">
                          <div className="text-[13px] text-[#222222] pb-1 tabular-nums">
                            複数選択できます
                            {q.minSelect ? ` · ${q.minSelect}個以上` : ''}
                            {q.maxSelect ? ` · 最大${q.maxSelect}個まで` : ''}
                          </div>
                          <div className="divide-y divide-[#E3E8E6]">
                            {(q.options ?? []).map((opt) => {
                              const checked = selectedList.includes(opt);
                              return (
                                <label
                                  key={opt}
                                  className="flex items-start gap-2.5 py-2.5 text-[15px] cursor-pointer group"
                                >
                                  <input
                                    type="checkbox"
                                    value={opt}
                                    checked={checked}
                                    onChange={() => toggleCheckboxOption(q, opt)}
                                    className="w-4 h-4 mt-[4px] accent-[var(--brand)] shrink-0 rounded-[3px] cursor-pointer"
                                  />
                                  <span
                                    className={`leading-[1.55] min-w-0 break-words [overflow-wrap:anywhere] ${
                                      checked
                                        ? 'text-[var(--brand)] font-semibold'
                                        : 'text-[#222222] group-hover:text-[var(--brand)]'
                                    }`}
                                  >
                                    {opt}
                                  </span>
                                </label>
                              );
                            })}

                            {q.allowOther && (() => {
                              const hasOther = selectedList.includes(OTHER_OPTION_TOKEN);
                              return (
                                <div className="py-2.5">
                                  <label className="flex items-start gap-2.5 text-[15px] cursor-pointer group">
                                    <input
                                      type="checkbox"
                                      checked={hasOther}
                                      onChange={() => toggleCheckboxOption(q, OTHER_OPTION_TOKEN)}
                                      className="w-4 h-4 mt-[4px] accent-[var(--brand)] shrink-0 rounded-[3px] cursor-pointer"
                                    />
                                    <span
                                      className={`leading-[1.55] ${
                                        hasOther
                                          ? 'text-[var(--brand)] font-semibold'
                                          : 'text-[#222222] group-hover:text-[var(--brand)]'
                                      }`}
                                    >
                                      その他
                                    </span>
                                  </label>
                                  {hasOther && (
                                    <input
                                      type="text"
                                      value={otherText}
                                      onChange={(e) => setCheckboxOtherText(q.id, e.target.value)}
                                      placeholder="具体的な内容をご入力ください"
                                      className="glass-input mt-2 ml-6 w-[calc(100%-1.5rem)] sm:max-w-md h-10 px-3 rounded-[3px] text-[15px] text-[#222222] placeholder:text-[#A8B3AF]"
                                    />
                                  )}
                                </div>
                              );
                            })()}
                          </div>
                        </div>
                      );
                    })()}

                    {/* 5. Dropdown */}
                    {cType === 'dropdown' && (() => {
                      const currentVal = typeof answers[q.id] === 'string' ? (answers[q.id] as string) : '';
                      return (
                        <div className="pt-0.5 min-w-0">
                          <select
                            value={currentVal}
                            onChange={(e) => setAnswer(q.id, e.target.value)}
                            className={`glass-input w-full sm:max-w-md min-w-0 h-10 sm:h-11 px-3 rounded-[3px] text-[15px] text-[#222222] bg-white cursor-pointer ${
                              error ? 'border-[#C83232]' : ''
                            }`}
                          >
                            <option value="">一覧から1つ選択してください</option>
                            {(q.options ?? []).map((opt) => (
                              <option key={opt} value={opt}>
                                {opt}
                              </option>
                            ))}
                          </select>
                        </div>
                      );
                    })()}

                    {/* 6. Linear Scale */}
                    {cType === 'linear_scale' && (
                      <div className="pt-1 space-y-2">
                        <div className="flex flex-wrap gap-1.5">
                          {ratingValues.map((val) => {
                            const selected = answers[q.id] === val;
                            return (
                              <button
                                key={val}
                                type="button"
                                onClick={() => setAnswer(q.id, val)}
                                aria-pressed={selected}
                                className={`min-w-[40px] h-9 px-2.5 rounded-[3px] border text-[14px] tabular-nums cursor-pointer ${
                                  selected
                                    ? 'border-[var(--brand)] bg-[var(--brand)] text-white font-semibold'
                                    : 'border-[#BCC6C2] bg-white text-[#222222] hover:border-[var(--brand)]'
                                }`}
                              >
                                {val}
                              </button>
                            );
                          })}
                        </div>
                        {(q.minLabel || q.maxLabel) && (
                          <div className="flex flex-wrap items-center justify-between gap-2 text-[13px] text-[#222222]">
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
                        <div className="pt-1 space-y-2">
                          <div className="flex flex-wrap items-center gap-1.5">
                            {ratingValues.map((val) => {
                              const filled = val <= currentScore;
                              return (
                                <button
                                  key={val}
                                  type="button"
                                  onClick={() => setAnswer(q.id, val)}
                                  aria-label={`${val}点`}
                                  aria-pressed={currentScore === val}
                                  className={`min-w-[40px] h-11 px-2.5 rounded-[3px] border flex flex-col items-center justify-center gap-0.5 cursor-pointer ${
                                    filled
                                      ? 'text-[var(--brand)] border-[var(--brand)] bg-[var(--brand-tint)]'
                                      : 'border-[#BCC6C2] bg-white text-[#222222] hover:border-[var(--brand)]'
                                  }`}
                                >
                                  <span className="text-[14px] leading-none" aria-hidden="true">
                                    {iconType === 'heart'
                                      ? filled
                                        ? '♥'
                                        : '♡'
                                      : iconType === 'thumb'
                                        ? filled
                                          ? '◎'
                                          : '○'
                                        : filled
                                          ? '★'
                                          : '☆'}
                                  </span>
                                  <span className="text-[12px] font-medium tabular-nums">{val}</span>
                                </button>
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

                          {/* Mobile clean list */}
                          <div className="divide-y divide-[#D9DEDC] sm:hidden">
                            {rows.map((rowLabel) => (
                              <div key={rowLabel} className="py-3 first:pt-1 space-y-1.5">
                                <div className="text-[14px] font-bold text-[#222222] break-words [overflow-wrap:anywhere]">
                                  {rowLabel}
                                </div>
                                <div className="space-y-1 pl-1">
                                  {cols.map((colLabel) => {
                                    const selected = gridVal[rowLabel] === colLabel;
                                    return (
                                      <label
                                        key={colLabel}
                                        className="flex items-start gap-2.5 py-1.5 text-[15px] cursor-pointer"
                                      >
                                        <input
                                          type="radio"
                                          name={`${q.id}-${rowLabel}`}
                                          checked={selected}
                                          onChange={() => setChoiceGridCell(q, rowLabel, colLabel)}
                                          className="w-4 h-4 mt-[4px] accent-[var(--brand)] shrink-0 cursor-pointer"
                                        />
                                        <span
                                          className={`min-w-0 flex-1 break-words [overflow-wrap:anywhere] leading-[1.5] ${
                                            selected ? 'text-[var(--brand)] font-semibold' : 'text-[#222222]'
                                          }`}
                                        >
                                          {colLabel}
                                        </span>
                                      </label>
                                    );
                                  })}
                                </div>
                              </div>
                            ))}
                          </div>

                          {/* Desktop matrix table */}
                          <div className="hidden sm:block overflow-x-auto rounded-[3px] border border-[#BCC6C2] bg-white">
                            <table className="w-full text-[14px] border-collapse">
                              <thead>
                                <tr className="border-b border-[#BCC6C2] bg-[#F3F5F4]">
                                  <th className="py-2.5 px-3.5 text-left font-bold text-[#222222]">
                                    項目
                                  </th>
                                  {cols.map((colLabel) => (
                                    <th
                                      key={colLabel}
                                      className="py-2.5 px-3 text-center font-bold text-[#222222] border-l border-[#D9DEDC]"
                                    >
                                      {colLabel}
                                    </th>
                                  ))}
                                </tr>
                              </thead>
                              <tbody className="divide-y divide-[#D9DEDC]">
                                {rows.map((rowLabel) => (
                                  <tr key={rowLabel} className="bg-white">
                                    <td className="py-2.5 px-3.5 text-[#222222]">
                                      {rowLabel}
                                    </td>
                                    {cols.map((colLabel) => {
                                      const selected = gridVal[rowLabel] === colLabel;
                                      return (
                                        <td
                                          key={colLabel}
                                          className="py-2 px-2 text-center border-l border-[#D9DEDC]"
                                        >
                                          <label className="inline-flex items-center justify-center w-8 h-8 cursor-pointer">
                                            <input
                                              type="radio"
                                              name={`${q.id}-tbl-${rowLabel}`}
                                              checked={selected}
                                              onChange={() => setChoiceGridCell(q, rowLabel, colLabel)}
                                              aria-label={`${rowLabel}: ${colLabel}`}
                                              className="w-4 h-4 accent-[var(--brand)] cursor-pointer"
                                            />
                                          </label>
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
                          <div className="divide-y divide-[#D9DEDC] sm:hidden">
                            {rows.map((rowLabel) => {
                              const rowCols = Array.isArray(gridVal[rowLabel]) ? gridVal[rowLabel] : [];
                              return (
                                <div key={rowLabel} className="py-3 first:pt-1 space-y-1.5">
                                  <div className="text-[14px] font-bold text-[#222222] break-words [overflow-wrap:anywhere]">
                                    {rowLabel}
                                  </div>
                                  <div className="space-y-1 pl-1">
                                    {cols.map((colLabel) => {
                                      const selected = rowCols.includes(colLabel);
                                      return (
                                        <label
                                          key={colLabel}
                                          className="flex items-start gap-2.5 py-1.5 text-[15px] cursor-pointer"
                                        >
                                          <input
                                            type="checkbox"
                                            checked={selected}
                                            onChange={() => toggleCheckboxGridCell(q.id, rowLabel, colLabel)}
                                            className="w-4 h-4 mt-[4px] accent-[var(--brand)] shrink-0 rounded-[3px] cursor-pointer"
                                          />
                                          <span
                                            className={`min-w-0 flex-1 break-words [overflow-wrap:anywhere] leading-[1.5] ${
                                              selected ? 'text-[var(--brand)] font-semibold' : 'text-[#222222]'
                                            }`}
                                          >
                                            {colLabel}
                                          </span>
                                        </label>
                                      );
                                    })}
                                  </div>
                                </div>
                              );
                            })}
                          </div>

                          <div className="hidden sm:block overflow-x-auto rounded-[3px] border border-[#BCC6C2] bg-white">
                            <table className="w-full text-[14px] border-collapse">
                              <thead>
                                <tr className="border-b border-[#BCC6C2] bg-[#F3F5F4]">
                                  <th className="py-2.5 px-3.5 text-left font-bold text-[#222222]">
                                    項目
                                  </th>
                                  {cols.map((colLabel) => (
                                    <th
                                      key={colLabel}
                                      className="py-2.5 px-3 text-center font-bold text-[#222222] border-l border-[#D9DEDC]"
                                    >
                                      {colLabel}
                                    </th>
                                  ))}
                                </tr>
                              </thead>
                              <tbody className="divide-y divide-[#D9DEDC]">
                                {rows.map((rowLabel) => {
                                  const rowCols = Array.isArray(gridVal[rowLabel])
                                    ? gridVal[rowLabel]
                                    : [];
                                  return (
                                    <tr key={rowLabel} className="bg-white">
                                      <td className="py-2.5 px-3.5 text-[#222222]">
                                        {rowLabel}
                                      </td>
                                      {cols.map((colLabel) => {
                                        const selected = rowCols.includes(colLabel);
                                        return (
                                          <td
                                            key={colLabel}
                                            className="py-2 px-2 text-center border-l border-[#D9DEDC]"
                                          >
                                            <label className="inline-flex items-center justify-center w-8 h-8 cursor-pointer">
                                              <input
                                                type="checkbox"
                                                checked={selected}
                                                onChange={() =>
                                                  toggleCheckboxGridCell(q.id, rowLabel, colLabel)
                                                }
                                                aria-label={`${rowLabel}: ${colLabel}`}
                                                className="w-4 h-4 accent-[var(--brand)] rounded-[3px] cursor-pointer"
                                              />
                                            </label>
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
                      <div className="pt-0.5">
                        {q.includeYear === false ? (
                          <input
                            type="text"
                            value={typeof answers[q.id] === 'string' ? (answers[q.id] as string) : ''}
                            onChange={(e) => setAnswer(q.id, e.target.value)}
                            placeholder={q.includeTime ? '04-15 14:30' : '04-15（月-日）'}
                            className={`glass-input w-full sm:w-64 h-10 sm:h-11 px-3 rounded-[3px] text-[15px] text-[#222222] placeholder:text-[#A8B3AF] ${
                              error ? 'border-[#C83232]' : ''
                            }`}
                          />
                        ) : (
                          <input
                            type={q.includeTime ? 'datetime-local' : 'date'}
                            value={typeof answers[q.id] === 'string' ? (answers[q.id] as string) : ''}
                            onChange={(e) => setAnswer(q.id, e.target.value)}
                            className={`glass-input w-full sm:w-64 h-10 sm:h-11 px-3 rounded-[3px] text-[15px] text-[#222222] ${
                              error ? 'border-[#C83232]' : ''
                            }`}
                          />
                        )}
                      </div>
                    )}

                    {/* 11. Time */}
                    {cType === 'time' && (
                      <div className="pt-0.5">
                        {q.timeMode === 'duration' ? (
                          <input
                            type="text"
                            value={typeof answers[q.id] === 'string' ? (answers[q.id] as string) : ''}
                            onChange={(e) => setAnswer(q.id, e.target.value)}
                            placeholder="00:15:30（時間:分:秒）"
                            className={`glass-input w-full sm:w-64 h-10 sm:h-11 px-3 rounded-[3px] text-[15px] text-[#222222] placeholder:text-[#A8B3AF] ${
                              error ? 'border-[#C83232]' : ''
                            }`}
                          />
                        ) : (
                          <input
                            type="time"
                            value={typeof answers[q.id] === 'string' ? (answers[q.id] as string) : ''}
                            onChange={(e) => setAnswer(q.id, e.target.value)}
                            className={`glass-input w-full sm:w-48 h-10 sm:h-11 px-3 rounded-[3px] text-[15px] text-[#222222] ${
                              error ? 'border-[#C83232]' : ''
                            }`}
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
                            className={`flex flex-col items-center justify-center min-h-[112px] px-4 py-5 rounded-[3px] border border-dashed text-center transition-colors ${
                              reachedLimit
                                ? 'border-[#D9DEDC] bg-[#F5F6F6] opacity-80 cursor-not-allowed'
                                : isDragOver
                                  ? 'border-[var(--brand)] bg-[var(--brand-tint)] cursor-pointer'
                                  : 'border-[#BCC6C2] bg-[#F9FAFA] hover:border-[var(--brand)] hover:bg-[#F5F6F6] cursor-pointer'
                            }`}
                          >
                            <span className="inline-flex items-center h-9 px-4 rounded-[3px] bg-white border border-[#BCC6C2] text-[13px] font-semibold text-[#222222]">
                              {uploadStatus
                                ? 'アップロード中...'
                                : reachedLimit
                                  ? `上限（${maxFiles}ファイル）に達しました`
                                  : files.length > 0 && maxFiles > 1
                                    ? 'ファイルを追加 / ドロップ'
                                    : 'ファイルを選択 / ドロップ'}
                            </span>
                            <span className="mt-2 text-[12px] font-normal text-[#666666] tabular-nums break-words">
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
                            <div className="rounded-[3px] border border-[#BCC6C2] bg-[var(--brand-tint)] px-4 py-3 space-y-1.5 min-w-0">
                              <div className="flex items-center justify-between text-xs font-bold text-[var(--brand)] gap-2 min-w-0">
                                <span className="truncate min-w-0 flex-1">{uploadStatus.fileName}</span>
                                <span className="tabular-nums shrink-0">{uploadStatus.progress}%</span>
                              </div>
                              <div className="w-full h-2 bg-[#D9DEDC] overflow-hidden rounded-[3px]">
                                <div
                                  className="h-full bg-[var(--brand)]"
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
                                    className="flex items-center justify-between gap-3 px-3.5 py-2.5 rounded-[3px] bg-white border border-[#BCC6C2] text-sm min-w-0"
                                  >
                                    <div className="flex items-center gap-3 min-w-0 flex-1">
                                      {thumbSrc && f.type.startsWith('image/') && (
                                        <img
                                          src={thumbSrc}
                                          alt={f.name}
                                          className="w-10 h-10 rounded-[3px] object-cover shrink-0 border border-[#D9DEDC]"
                                        />
                                      )}
                                      <div className="min-w-0 flex-1">
                                        <div className="font-semibold text-[#222222] break-words [overflow-wrap:anywhere]">
                                          {f.name}
                                        </div>
                                        <div className="text-[12px] text-[#222222] tabular-nums">
                                          {formatFileSize(f.size)}
                                        </div>
                                      </div>
                                    </div>
                                    <button
                                      type="button"
                                      onClick={() => removeUploadedFile(q.id, fIdx)}
                                      className="h-8 px-2.5 border border-[#C83232] bg-white text-[#B42323] hover:bg-[#FDF2F2] text-xs font-bold rounded-[3px] cursor-pointer shrink-0 whitespace-nowrap"
                                      title="ファイルを削除"
                                    >
                                      削除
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
                          initial={{ opacity: 0 }}
                          animate={{ opacity: 1 }}
                          exit={{ opacity: 0 }}
                          transition={{ duration: 0.1 }}
                          className="text-[13px] font-medium text-[#C83232]"
                        >
                          {error}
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
              className={`${hasVisibleQuestions ? 'border-t border-[#C5CECA] ' : ''}py-6 space-y-4 bg-white`}
            >
              <div className="pb-2 border-b border-[var(--brand-border-soft)] text-[16px] font-bold text-[#222222]">
                <span>
                  {showPayerNameField
                    ? 'お支払い者情報（領収書宛名・送付先）'
                    : 'お支払い者情報（領収書送付先）'}
                </span>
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
                    <label htmlFor="payer-name-input" className="block text-[14px] font-bold text-[#222222] mb-1.5">
                      お名前・法人名
                      <span className="inline-block ml-2 text-[12px] font-normal text-[#666666]">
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
                      className={`glass-input w-full h-10 sm:h-11 px-3 rounded-[3px] text-[15px] text-[#222222] placeholder:text-[#A8B3AF] ${
                        fieldErrors.payerName ? 'border-[#C83232]' : ''
                      }`}
                    />
                    {fieldErrors.payerName && (
                      <p className="mt-1 text-[13px] font-medium text-[#C83232]">{fieldErrors.payerName}</p>
                    )}
                  </div>
                )}

                {showPayerEmailField && (
                  <div>
                    <label htmlFor="payer-email-input" className="block text-[14px] font-bold text-[#222222] mb-1.5">
                      メールアドレス（領収書送付先）
                      {isPaymentOnly && survey.payment?.sendReceiptEmail !== false ? (
                        <span className="inline-block ml-2 text-[12px] font-semibold text-[#C83232]">
                          必須
                        </span>
                      ) : (
                        <span className="inline-block ml-2 text-[12px] font-normal text-[#666666]">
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
                      className={`glass-input w-full h-10 sm:h-11 px-3 rounded-[3px] text-[15px] text-[#222222] placeholder:text-[#A8B3AF] ${
                        fieldErrors.payerEmail ? 'border-[#C83232]' : ''
                      }`}
                    />
                    {fieldErrors.payerEmail && (
                      <p className="mt-1 text-[13px] font-medium text-[#C83232]">{fieldErrors.payerEmail}</p>
                    )}
                  </div>
                )}
              </div>
            </div>
          )}

          {showCopySection && (
            hasEmailQuestion ? (
              <div className={`${hasVisibleQuestions || showPayerInfoInputs ? 'border-t border-[#D9DEDC] ' : ''}py-4 text-[14px] text-[#333333]`}>
                回答内容の控え・関連書類は、設問でご入力いただいたメールアドレス宛に自動送信されます。
              </div>
            ) : (
              <div className={`${hasVisibleQuestions || showPayerInfoInputs ? 'border-t border-[#C5CECA] ' : ''}py-5 space-y-3 bg-white`}>
                <label className="flex items-start gap-2.5 text-[15px] text-[#222222] cursor-pointer select-none">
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
                    className="w-4 h-4 mt-[4px] rounded-[3px] accent-[var(--brand)] cursor-pointer shrink-0"
                  />
                  <span className="leading-[1.55]">回答内容のコピーを自分のメールアドレスに送信する（任意）</span>
                </label>

                {wantCopy && (
                  <div className="space-y-1.5 pl-0 sm:pl-6">
                    <label
                      htmlFor="respondent-copy-email"
                      className="block text-[14px] font-medium text-[#222222]"
                    >
                      送信先メールアドレス
                    </label>
                    <div>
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
                        className={`glass-input w-full sm:max-w-md h-10 sm:h-11 px-3 rounded-[3px] text-[15px] text-[#222222] placeholder:text-[#A8B3AF] ${
                          fieldErrors.copyEmail ? 'border-[#C83232]' : ''
                        }`}
                      />
                    </div>
                    {fieldErrors.copyEmail && (
                      <p className="text-[13px] font-medium text-[#C83232]">
                        {fieldErrors.copyEmail}
                      </p>
                    )}
                  </div>
                )}
              </div>
            )
          )}

          {isLastStep && isPaidSurvey && survey.payment && (
            <div className="my-4 p-4 space-y-2 border border-[#C4D0CA] bg-white rounded-[3px]">
              <div className="flex flex-wrap items-center justify-between gap-2 sm:gap-3 border-b border-[#DCE3DF] pb-2">
                <div className="text-[15px] font-bold text-[#222222]">
                  <span>オンライン決済のご案内</span>
                </div>
                <span className="text-[20px] font-bold text-[#C83232] tabular-nums shrink-0">
                  {formatCurrencyAmount(survey.payment.amount, survey.payment.currency)}
                </span>
              </div>
              <div className="text-[14px] text-[#333333] space-y-1 break-words [overflow-wrap:anywhere]">
                <div>
                  品目: <span className="font-semibold text-[#222222]">{survey.payment.itemName}</span>
                  （消費税 {survey.payment.taxRatePercent}% 込）
                </div>
                <div>
                  次の画面（本サイト内）でカード情報をご入力いただきます。
                  {survey.payment.issueReceipt && ' 決済完了後、PDF領収書の発行・メール送付に対応しています。'}
                </div>
              </div>
              {!survey.payment.stripeConfigured && (
                <p className="text-[13px] font-medium text-[#8A5A00] bg-[#FFF9EE] border border-[#E5C98B] px-3 py-2 rounded-[3px]">
                  ※ 現在、管理者によるオンライン決済の設定が完了していないため、お支払い手続きに進めない場合があります。
                </p>
              )}
            </div>
          )}

          {showTurnstileSection && (
            <div
              id="turnstile-widget-box"
              className={`${hasVisibleQuestions || showPayerInfoInputs || showCopySection || showPaymentNotice ? 'border-t border-[#C5CECA] ' : ''}py-5 space-y-2.5 bg-white`}
            >
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="text-[14px] font-bold text-[#222222]">
                  セキュリティ認証（Cloudflare Turnstile）
                </div>
                {turnstileLoading && (
                  <span className="text-[12px] text-[#5F6B66]">読み込み中...</span>
                )}
              </div>
              <div
                ref={turnstileContainerRef}
                className="w-full min-w-0 min-h-[65px] flex items-center"
              />
              {turnstileError && (
                <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 p-2.5 rounded-[3px] border border-[#E6B8B8] bg-[#FDF2F2]">
                  <p className="text-[13px] font-medium text-[#B42323] break-words [overflow-wrap:anywhere]">
                    {turnstileError}
                  </p>
                  <button
                    type="button"
                    onClick={() => {
                      setTurnstileError(null);
                      setTurnstileToken(null);
                      setTurnstileReloadKey((k) => k + 1);
                    }}
                    className="h-8 px-3 rounded-[3px] border border-[#8B9793] bg-white text-[12px] font-bold text-[#222222] hover:bg-[#ECEFEE] cursor-pointer shrink-0 self-start sm:self-center"
                  >
                    再試行
                  </button>
                </div>
              )}
            </div>
          )}

          <AnimatePresence>
            {submitError && (
              <motion.div
                initial={{ opacity: 0 }}
                animate={{ opacity: 1 }}
                exit={{ opacity: 0 }}
                transition={{ duration: 0.12 }}
                className="my-4 p-3 rounded-[3px] border border-[#C83232] bg-[#FDF2F2] text-[14px] font-medium text-[#B42323]"
              >
                <span className="break-words [overflow-wrap:anywhere]">{submitError}</span>
              </motion.div>
            )}
            {previewNotice && (
              <motion.div
                initial={{ opacity: 0 }}
                animate={{ opacity: 1 }}
                exit={{ opacity: 0 }}
                transition={{ duration: 0.12 }}
                role="status"
                className="my-4 p-3 rounded-[3px] border border-[#9FD4BE] bg-[#EEF8F4] text-[14px] font-semibold text-[#116446]"
              >
                <span className="break-words [overflow-wrap:anywhere]">{previewNotice}</span>
              </motion.div>
            )}
          </AnimatePresence>

          {/* Unified responsive navigation / submit row */}
          <div className={`flex flex-col-reverse sm:flex-row mt-2 pt-6 ${hasVisibleQuestions || showPayerInfoInputs || showCopySection || showPaymentNotice || showTurnstileSection ? 'border-t border-[#C4D0CA] ' : ''}items-stretch sm:items-center justify-between gap-3`}>
            <div>
              {sectionHistory.length > 1 && (
                <button
                  type="button"
                  onClick={handleBackSection}
                  className="w-full sm:w-auto h-11 px-5 inline-flex items-center justify-center text-[14px] font-semibold text-[#222222] bg-white border border-[#8B9793] rounded-[3px] hover:bg-[#F5F6F6] cursor-pointer"
                >
                  前のページへ戻る
                </button>
              )}
            </div>
            <button
              type="submit"
              disabled={submitting || hasActiveUploads}
              className="w-full sm:w-auto h-11 px-6 sm:px-8 inline-flex items-center justify-center text-[14px] font-bold text-white bg-[var(--brand)] border border-[var(--brand)] rounded-[3px] hover:bg-[var(--brand-dark)] disabled:opacity-60 cursor-pointer whitespace-normal sm:whitespace-nowrap text-center leading-snug shrink-0 shadow-none"
            >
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
