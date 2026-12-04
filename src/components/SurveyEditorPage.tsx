import { useCallback, useEffect, useRef, useState, type FormEvent } from 'react';
import { AnimatePresence, motion } from 'motion/react';
import {
  AlignLeft,
  AlertCircle,
  ArrowDown,
  ArrowLeft,
  ArrowUp,
  Calendar,
  CheckCircle2,
  CheckSquare,
  ChevronDown,
  CircleDot,
  Clock,
  Copy,
  FileUp,
  GitBranch,
  Grid,
  Layers,
  Loader2,
  Mail,
  Plus,
  RefreshCw,
  Save,
  SlidersHorizontal,
  Star,
  Table2,
  Trash2,
  Type,
} from 'lucide-react';
import { api, ApiError } from '../lib/api';
import {
  generateRandomSlug,
  normalizeSlug,
  parseRecipientEmailList,
  QUESTION_TYPE_LABELS,
  toCanonicalType,
  validateSlugFormat,
} from '../lib/surveyUtils';
import type {
  AllowedFileCategory,
  CanonicalQuestionType,
  Question,
  RatingIconType,
  SlugCheckResult,
  SurveyNotificationConfig,
  SurveySection,
  SurveyStatus,
  TextFormatRule,
  TimeMode,
} from '../types/survey';
import { SurveyEditorSkeleton } from './Skeletons';

interface SurveyEditorPageProps {
  token: string | null;
  surveyId?: string;
  onNavigate: (path: string) => void;
  onSurveyCreated?: (createdId: string) => void;
  onAuthExpired?: () => void;
}

type AutoSaveStatus = 'idle' | 'pending' | 'saving' | 'saved' | 'paused' | 'error';

const EASE_OUT_EXPO: [number, number, number, number] = [0.16, 1, 0.3, 1];

const QUESTION_TYPE_GROUPS: {
  group: string;
  items: { type: CanonicalQuestionType; label: string; icon: typeof Type }[];
}[] = [
  {
    group: 'テキスト入力系',
    items: [
      { type: 'short_text', label: '記述式', icon: Type },
      { type: 'paragraph', label: '段落', icon: AlignLeft },
    ],
  },
  {
    group: '選択肢系',
    items: [
      { type: 'radio', label: 'ラジオボタン', icon: CircleDot },
      { type: 'checkbox', label: 'チェックボックス', icon: CheckSquare },
      { type: 'dropdown', label: 'プルダウン', icon: ChevronDown },
    ],
  },
  {
    group: 'スケール・評価系',
    items: [
      { type: 'linear_scale', label: '均等目盛', icon: SlidersHorizontal },
      { type: 'icon_rating', label: '評価', icon: Star },
    ],
  },
  {
    group: '表（グリッド）系',
    items: [
      { type: 'choice_grid', label: '選択式（グリッド）', icon: Grid },
      { type: 'checkbox_grid', label: 'チェックボックス（グリッド）', icon: Table2 },
    ],
  },
  {
    group: '日時・ファイル系',
    items: [
      { type: 'date', label: '日付', icon: Calendar },
      { type: 'time', label: '時刻', icon: Clock },
      { type: 'file_upload', label: 'ファイルアップロード', icon: FileUp },
    ],
  },
];

const FILE_CATEGORY_LABELS: { key: AllowedFileCategory; label: string }[] = [
  { key: 'any', label: 'すべて許可' },
  { key: 'image', label: '画像' },
  { key: 'pdf', label: 'PDF' },
  { key: 'document', label: '文書 (Word/TXT)' },
  { key: 'spreadsheet', label: '表計算 (Excel/CSV)' },
];

function createEmptyQuestion(
  type: CanonicalQuestionType = 'radio',
  sectionId = 'sec_1'
): Question {
  const id = `q_${generateRandomSlug(6)}`;
  const base = { id, sectionId, type, label: '', required: true };

  switch (type) {
    case 'short_text':
      return { ...base, required: false, textFormat: 'any', placeholder: '回答を入力してください' };
    case 'paragraph':
      return { ...base, required: false, placeholder: '詳細をご記入ください' };
    case 'radio':
    case 'checkbox':
    case 'dropdown':
      return { ...base, options: ['選択肢 1', '選択肢 2'], allowOther: false };
    case 'linear_scale':
      return { ...base, minRating: 1, maxRating: 5, minLabel: '低い', maxLabel: '高い' };
    case 'icon_rating':
      return { ...base, minRating: 1, maxRating: 5, ratingIcon: 'star' };
    case 'choice_grid':
      return {
        ...base,
        rows: ['項目 1', '項目 2'],
        columns: ['良い', '普通', '改善が必要'],
        limitOnePerColumn: false,
      };
    case 'checkbox_grid':
      return {
        ...base,
        rows: ['項目 1', '項目 2'],
        columns: ['午前', '午後', '夜間'],
      };
    case 'date':
      return { ...base, includeYear: true, includeTime: false };
    case 'time':
      return { ...base, timeMode: 'time' };
    case 'file_upload':
      return { ...base, allowedFileTypes: ['any'], maxFiles: 1, maxFileSizeMb: 25 };
  }
}

function toDatetimeLocalValue(iso: string | null): string {
  if (!iso) return '';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '';
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

function parseOptionalInt(raw: string): number | undefined {
  if (!raw.trim()) return undefined;
  const num = Number(raw);
  return Number.isNaN(num) ? undefined : Math.trunc(num);
}

function parseOptionalFloat(raw: string): number | undefined {
  if (!raw.trim()) return undefined;
  const num = Number(raw);
  return Number.isNaN(num) ? undefined : num;
}

function formatClock(date = new Date()): string {
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${pad(date.getHours())}:${pad(date.getMinutes())}:${pad(date.getSeconds())}`;
}

function createPayloadSnapshotKey(params: {
  title: string;
  description: string;
  slug: string;
  status: SurveyStatus;
  closesAt: string | null;
  sections: SurveySection[];
  questions: Question[];
  notification: SurveyNotificationConfig;
}): string {
  return JSON.stringify(params);
}

export function SurveyEditorPage({
  token,
  surveyId,
  onNavigate,
  onSurveyCreated,
  onAuthExpired,
}: SurveyEditorPageProps) {
  const isInitialEdit = Boolean(surveyId);

  const [loading, setLoading] = useState(isInitialEdit);
  const [loadError, setLoadError] = useState<string | null>(null);

  const [internalId, setInternalId] = useState<string | null>(surveyId ?? null);
  const internalIdRef = useRef<string | null>(surveyId ?? null);
  const [title, setTitle] = useState('');
  const [description, setDescription] = useState('');
  const [slug, setSlug] = useState(() => (isInitialEdit ? '' : generateRandomSlug(8)));
  const [status, setStatus] = useState<SurveyStatus>('published');
  const [closesAtLocal, setClosesAtLocal] = useState('');
  const [sections, setSections] = useState<SurveySection[]>(() => [
    { id: 'sec_1', title: 'セクション 1' },
  ]);
  const [questions, setQuestions] = useState<Question[]>([]);
  const [notifyEnabled, setNotifyEnabled] = useState(true);
  const [notifyRecipientsText, setNotifyRecipientsText] = useState('');

  const isEditing = Boolean(internalId);

  const [slugCheck, setSlugCheck] = useState<SlugCheckResult | null>(null);
  const [checkingSlug, setCheckingSlug] = useState(false);

  const [saving, setSaving] = useState(false);
  const [saveError, setSaveError] = useState<string | null>(null);
  const [fieldErrors, setFieldErrors] = useState<Record<string, string>>({});
  const [autoSaveStatus, setAutoSaveStatus] = useState<AutoSaveStatus>('idle');
  const [autoSaveNote, setAutoSaveNote] = useState<string | null>(null);
  const [lastSavedAt, setLastSavedAt] = useState<string | null>(null);

  const saveErrorBannerRef = useRef<HTMLDivElement | null>(null);
  const initializedRef = useRef<boolean>(!isInitialEdit);
  const lastSavedSnapshotRef = useRef<string>('');
  const lastSavedAtRef = useRef<string | null>(null);
  const inFlightSaveRef = useRef<Promise<boolean> | null>(null);
  const autoSaveTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const mountedRef = useRef<boolean>(true);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      if (autoSaveTimerRef.current) {
        clearTimeout(autoSaveTimerRef.current);
      }
    };
  }, []);

  useEffect(() => {
    if (!surveyId) return;
    if (internalIdRef.current === surveyId && initializedRef.current) {
      return;
    }
    let active = true;
    initializedRef.current = false;
    setLoading(true);
    api
      .getAdminSurvey(token, surveyId)
      .then((res) => {
        if (!active) return;
        const s = res.survey;
        internalIdRef.current = s.id;
        setInternalId(s.id);
        setTitle(s.title);
        setDescription(s.description);
        setSlug(s.slug);
        setStatus(s.status);
        const localClose = toDatetimeLocalValue(s.closesAt);
        setClosesAtLocal(localClose);
        const loadedSections =
          s.sections && s.sections.length > 0
            ? s.sections
            : [{ id: 'sec_1', title: 'セクション 1' }];
        const loadedQuestions = s.questions.map((q) => ({
          ...q,
          type: toCanonicalType(q.type),
          sectionId: q.sectionId || loadedSections[0].id,
        }));
        setSections(loadedSections);
        setQuestions(loadedQuestions);
        const loadedNotifyEnabled = s.notification ? s.notification.enabled !== false : true;
        const loadedNotifyEmails = s.notification?.recipientEmails ?? [];
        setNotifyEnabled(loadedNotifyEnabled);
        setNotifyRecipientsText(loadedNotifyEmails.join(', '));
        const closesAtIso = localClose ? new Date(localClose).toISOString() : null;
        lastSavedSnapshotRef.current = createPayloadSnapshotKey({
          title: s.title.trim(),
          description: s.description.trim(),
          slug: s.slug,
          status: s.status,
          closesAt: closesAtIso,
          sections: loadedSections,
          questions: loadedQuestions,
          notification: {
            enabled: loadedNotifyEnabled,
            recipientEmails: loadedNotifyEmails,
          },
        });
        initializedRef.current = true;
        setLoadError(null);
      })
      .catch((err) => {
        if (!active) return;
        if (err instanceof ApiError && err.status === 401) {
          onAuthExpired?.();
          return;
        }
        setLoadError(err instanceof Error ? err.message : '読み込みに失敗しました。');
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, [surveyId, token, onAuthExpired]);

  useEffect(() => {
    if (!slug.trim()) {
      setSlugCheck({
        valid: false,
        available: false,
        normalized: '',
        reason: 'パーマリンクを入力してください。',
      });
      return;
    }

    const localFmt = validateSlugFormat(slug);
    if (!localFmt.valid) {
      setSlugCheck({
        valid: false,
        available: false,
        normalized: localFmt.normalized,
        reason: localFmt.reason,
      });
      return;
    }

    let cancelled = false;
    setCheckingSlug(true);
    const timer = setTimeout(() => {
      api
        .checkSlugAvailability(token, slug, internalId ?? undefined)
        .then((res) => {
          if (!cancelled) setSlugCheck(res);
        })
        .catch(() => {
          if (!cancelled) setSlugCheck(null);
        })
        .finally(() => {
          if (!cancelled) setCheckingSlug(false);
        });
    }, 220);

    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
  }, [slug, token, internalId]);

  const clearFieldError = (key: string) => {
    setFieldErrors((prev) => {
      if (!prev[key]) return prev;
      const copy = { ...prev };
      delete copy[key];
      return copy;
    });
  };

  const updateQuestion = (index: number, patch: Partial<Question>) => {
    const qId = questions[index]?.id;
    if (qId) clearFieldError(qId);
    setQuestions((prev) => prev.map((q, i) => (i === index ? { ...q, ...patch } : q)));
  };

  const changeQuestionType = (index: number, nextType: CanonicalQuestionType) => {
    setQuestions((prev) =>
      prev.map((q, i) => {
        if (i !== index) return q;
        const fresh = createEmptyQuestion(nextType, q.sectionId || sections[0]?.id || 'sec_1');
        return {
          ...fresh,
          id: q.id,
          label: q.label,
          description: q.description,
          required: q.required,
          options:
            (nextType === 'radio' || nextType === 'checkbox' || nextType === 'dropdown') &&
            q.options &&
            q.options.length > 0
              ? q.options
              : fresh.options,
          rows:
            (nextType === 'choice_grid' || nextType === 'checkbox_grid') && q.rows && q.rows.length > 0
              ? q.rows
              : fresh.rows,
          columns:
            (nextType === 'choice_grid' || nextType === 'checkbox_grid') &&
            q.columns &&
            q.columns.length > 0
              ? q.columns
              : fresh.columns,
        };
      })
    );
  };

  const moveQuestion = (index: number, direction: -1 | 1) => {
    const target = index + direction;
    if (target < 0 || target >= questions.length) return;
    setQuestions((prev) => {
      const next = [...prev];
      const [item] = next.splice(index, 1);
      next.splice(target, 0, item);
      return next;
    });
  };

  const duplicateQuestion = (index: number) => {
    setQuestions((prev) => {
      const src = prev[index];
      const clone: Question = {
        ...src,
        id: `q_${generateRandomSlug(6)}`,
        options: src.options ? [...src.options] : undefined,
        rows: src.rows ? [...src.rows] : undefined,
        columns: src.columns ? [...src.columns] : undefined,
        allowedFileTypes: src.allowedFileTypes ? [...src.allowedFileTypes] : undefined,
        nextSectionMap: src.nextSectionMap ? { ...src.nextSectionMap } : undefined,
      };
      const next = [...prev];
      next.splice(index + 1, 0, clone);
      return next;
    });
  };

  const removeQuestion = (index: number) => {
    setQuestions((prev) => prev.filter((_, i) => i !== index));
  };

  const addSection = () => {
    const newId = `sec_${generateRandomSlug(5)}`;
    setSections((prev) => [...prev, { id: newId, title: `セクション ${prev.length + 1}` }]);
  };

  const updateSection = (idx: number, patch: Partial<SurveySection>) => {
    setSections((prev) => prev.map((sec, i) => (i === idx ? { ...sec, ...patch } : sec)));
  };

  const removeSection = (secId: string) => {
    if (sections.length <= 1) return;
    const remaining = sections.filter((s) => s.id !== secId);
    const fallbackId = remaining[0].id;
    setSections(remaining);
    setQuestions((prev) =>
      prev.map((q) => (q.sectionId === secId ? { ...q, sectionId: fallbackId } : q))
    );
  };

  const scrollToElement = (id: string, focusInput?: boolean) => {
    requestAnimationFrame(() => {
      const el = document.getElementById(id);
      if (el) {
        el.scrollIntoView({ behavior: 'smooth', block: 'center' });
        if (focusInput && el instanceof HTMLElement) {
          el.focus({ preventScroll: true });
        }
      }
    });
  };

  const performSave = useCallback(
    async (
      payload: {
        title: string;
        description: string;
        slug: string;
        status: SurveyStatus;
        closesAt: string | null;
        sections: SurveySection[];
        questions: Question[];
        notification: SurveyNotificationConfig;
      },
      snapshotKey: string,
      options: { isManual: boolean }
    ): Promise<boolean> => {
      if (inFlightSaveRef.current) {
        await inFlightSaveRef.current;
      }
      if (!options.isManual && lastSavedSnapshotRef.current === snapshotKey) {
        return true;
      }

      const task = (async () => {
        if (mountedRef.current) {
          if (options.isManual) setSaving(true);
          setAutoSaveStatus('saving');
          setAutoSaveNote(null);
        }
        try {
          const targetId = internalIdRef.current;
          const res = targetId
            ? await api.updateSurvey(token, targetId, payload)
            : await api.createSurvey(token, payload);

          lastSavedSnapshotRef.current = snapshotKey;
          const savedTime = formatClock();
          lastSavedAtRef.current = savedTime;

          if (!targetId) {
            internalIdRef.current = res.survey.id;
            if (mountedRef.current) {
              setInternalId(res.survey.id);
            }
            onSurveyCreated?.(res.survey.id);
          }

          if (mountedRef.current) {
            setSaveError(null);
            setFieldErrors({});
            setLastSavedAt(savedTime);
            setAutoSaveStatus('saved');
            setAutoSaveNote(null);
          }
          return true;
        } catch (err) {
          if (err instanceof ApiError && err.status === 401) {
            onAuthExpired?.();
            return false;
          }
          const msg = err instanceof Error ? err.message : '保存に失敗しました。';
          if (mountedRef.current) {
            setAutoSaveStatus('error');
            setAutoSaveNote(msg);
            if (options.isManual) {
              setSaveError(msg);
              requestAnimationFrame(() => {
                saveErrorBannerRef.current?.scrollIntoView({
                  behavior: 'smooth',
                  block: 'center',
                });
              });
            }
          }
          return false;
        } finally {
          if (mountedRef.current && options.isManual) {
            setSaving(false);
          }
        }
      })();

      inFlightSaveRef.current = task;
      try {
        return await task;
      } finally {
        if (inFlightSaveRef.current === task) {
          inFlightSaveRef.current = null;
        }
      }
    },
    [token, onSurveyCreated, onAuthExpired]
  );

  // Automatic debounced save whenever valid changes occur
  useEffect(() => {
    if (!initializedRef.current) return;

    if (autoSaveTimerRef.current) {
      clearTimeout(autoSaveTimerRef.current);
      autoSaveTimerRef.current = null;
    }

    const trimmedTitle = title.trim();
    const normalizedSlug = normalizeSlug(slug) || slug.trim().toLowerCase();
    const fmt = validateSlugFormat(normalizedSlug);

    let closesAtIso: string | null = null;
    let closesAtValid = true;
    if (closesAtLocal) {
      const parsedClose = new Date(closesAtLocal);
      if (Number.isNaN(parsedClose.getTime())) {
        closesAtValid = false;
      } else {
        closesAtIso = parsedClose.toISOString();
      }
    }

    const parsedNotify = parseRecipientEmailList(notifyRecipientsText);
    const notificationConfig: SurveyNotificationConfig = {
      enabled: notifyEnabled,
      recipientEmails: parsedNotify.emails,
    };

    const snapshotKey = createPayloadSnapshotKey({
      title: trimmedTitle,
      description: description.trim(),
      slug: fmt.normalized || normalizedSlug,
      status,
      closesAt: closesAtIso,
      sections,
      questions,
      notification: notificationConfig,
    });

    if (snapshotKey === lastSavedSnapshotRef.current) {
      setAutoSaveNote(null);
      setAutoSaveStatus(lastSavedAtRef.current ? 'saved' : 'idle');
      return;
    }

    if (!trimmedTitle) {
      setAutoSaveStatus('paused');
      setAutoSaveNote('タイトル入力で自動保存');
      return;
    }

    if (!fmt.valid) {
      setAutoSaveStatus('paused');
      setAutoSaveNote('有効なURLで自動保存');
      return;
    }

    if (checkingSlug || !slugCheck || slugCheck.normalized !== fmt.normalized) {
      setAutoSaveStatus('pending');
      setAutoSaveNote(null);
      return;
    }

    if (!slugCheck.available) {
      setAutoSaveStatus('paused');
      setAutoSaveNote('URLが重複しています');
      return;
    }

    if (!closesAtValid) {
      setAutoSaveStatus('paused');
      setAutoSaveNote('締め切り日時を確認してください');
      return;
    }

    if (parsedNotify.invalid.length > 0) {
      setAutoSaveStatus('paused');
      setAutoSaveNote('通知先メールアドレスを確認してください');
      return;
    }

    for (let i = 0; i < questions.length; i++) {
      const q = questions[i];
      const cType = toCanonicalType(q.type);
      if (!q.label.trim()) {
        setAutoSaveStatus('paused');
        setAutoSaveNote(`質問 ${i + 1} を入力すると自動保存`);
        return;
      }
      if (cType === 'radio' || cType === 'checkbox' || cType === 'dropdown') {
        const validOpts = (q.options ?? []).map((o) => o.trim()).filter(Boolean);
        if (validOpts.length === 0) {
          setAutoSaveStatus('paused');
          setAutoSaveNote(`質問 ${i + 1} の選択肢を入力すると自動保存`);
          return;
        }
      }
      if (cType === 'choice_grid' || cType === 'checkbox_grid') {
        const validRows = (q.rows ?? []).map((r) => r.trim()).filter(Boolean);
        const validCols = (q.columns ?? []).map((c) => c.trim()).filter(Boolean);
        if (validRows.length === 0 || validCols.length === 0) {
          setAutoSaveStatus('paused');
          setAutoSaveNote(`質問 ${i + 1} の行・列を入力すると自動保存`);
          return;
        }
      }
    }

    const payload = {
      title: trimmedTitle,
      description: description.trim(),
      slug: fmt.normalized,
      status,
      closesAt: closesAtIso,
      sections,
      questions,
      notification: notificationConfig,
    };

    setAutoSaveStatus('pending');
    setAutoSaveNote(null);

    autoSaveTimerRef.current = setTimeout(() => {
      autoSaveTimerRef.current = null;
      void performSave(payload, snapshotKey, { isManual: false });
    }, 850);

    return () => {
      if (autoSaveTimerRef.current) {
        clearTimeout(autoSaveTimerRef.current);
        autoSaveTimerRef.current = null;
      }
    };
  }, [
    title,
    description,
    slug,
    status,
    closesAtLocal,
    sections,
    questions,
    notifyEnabled,
    notifyRecipientsText,
    checkingSlug,
    slugCheck,
    performSave,
  ]);

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault();
    if (autoSaveTimerRef.current) {
      clearTimeout(autoSaveTimerRef.current);
      autoSaveTimerRef.current = null;
    }

    setSaveError(null);
    const nextFieldErrors: Record<string, string> = {};

    if (!title.trim()) {
      nextFieldErrors.title = 'アンケートタイトルを入力してください。';
    }

    const normalizedSlug = normalizeSlug(slug) || slug.trim().toLowerCase();
    if (normalizedSlug !== slug) {
      setSlug(normalizedSlug);
    }

    const fmt = validateSlugFormat(normalizedSlug);
    if (!fmt.valid) {
      nextFieldErrors.slug = fmt.reason || 'パーマリンクの形式が不正です。';
    } else if (slugCheck && slugCheck.normalized === fmt.normalized && !slugCheck.available) {
      nextFieldErrors.slug = slugCheck.reason || 'このパーマリンクは既に使用されています。';
    }

    for (let i = 0; i < questions.length; i++) {
      const q = questions[i];
      const cType = toCanonicalType(q.type);
      if (!q.label.trim()) {
        nextFieldErrors[q.id] = `質問 ${i + 1} の質問文を入力してください。`;
        continue;
      }
      if (cType === 'radio' || cType === 'checkbox' || cType === 'dropdown') {
        const validOpts = (q.options ?? []).map((o) => o.trim()).filter(Boolean);
        if (validOpts.length === 0) {
          nextFieldErrors[q.id] = `質問 ${i + 1} には1つ以上の選択肢を入力してください。`;
        }
      }
      if (cType === 'choice_grid' || cType === 'checkbox_grid') {
        const validRows = (q.rows ?? []).map((r) => r.trim()).filter(Boolean);
        const validCols = (q.columns ?? []).map((c) => c.trim()).filter(Boolean);
        if (validRows.length === 0 || validCols.length === 0) {
          nextFieldErrors[q.id] = `質問 ${i + 1} の行と列を1つ以上入力してください。`;
        }
      }
    }

    const parsedNotify = parseRecipientEmailList(notifyRecipientsText);
    if (parsedNotify.invalid.length > 0) {
      nextFieldErrors.notifyRecipients = `無効なメールアドレスが含まれています: ${parsedNotify.invalid.join(', ')}`;
    }

    if (Object.keys(nextFieldErrors).length > 0) {
      setFieldErrors(nextFieldErrors);
      const firstKey = Object.keys(nextFieldErrors)[0];
      setSaveError(nextFieldErrors[firstKey]);
      if (firstKey === 'title') {
        scrollToElement('survey-title', true);
      } else if (firstKey === 'slug') {
        scrollToElement('survey-slug', true);
      } else if (firstKey === 'notifyRecipients') {
        scrollToElement('survey-notify-recipients', true);
      } else {
        scrollToElement(`question-label-${firstKey}`, true);
      }
      return;
    }

    let closesAtIso: string | null = null;
    if (closesAtLocal) {
      const parsedClose = new Date(closesAtLocal);
      if (Number.isNaN(parsedClose.getTime())) {
        setSaveError('回答締め切り日時の形式が正しくありません。');
        scrollToElement('survey-closes-at', true);
        return;
      }
      closesAtIso = parsedClose.toISOString();
    }

    setFieldErrors({});
    const payload = {
      title: title.trim(),
      description: description.trim(),
      slug: fmt.normalized,
      status,
      closesAt: closesAtIso,
      sections,
      questions,
      notification: {
        enabled: notifyEnabled,
        recipientEmails: parsedNotify.emails,
      },
    };
    const snapshotKey = createPayloadSnapshotKey(payload);
    await performSave(payload, snapshotKey, { isManual: true });
  };

  if (loading) {
    return <SurveyEditorSkeleton />;
  }

  if (loadError) {
    return (
      <main className="max-w-3xl mx-auto px-4 sm:px-6 py-12">
        <div className="glass-card rounded-3xl p-6 text-base font-semibold text-red-700">
          {loadError}
        </div>
      </main>
    );
  }

  const origin = typeof window !== 'undefined' ? window.location.origin : '';

  return (
    <main className="max-w-6xl mx-auto px-4 sm:px-6 pt-6 pb-28 sm:pt-8 sm:pb-32">
      <div className="flex flex-wrap items-center justify-between gap-3 pb-5 border-b border-slate-300/70">
        <div className="flex items-center gap-3">
          <button
            type="button"
            onClick={() => onNavigate('/admin')}
            className="min-h-[44px] inline-flex items-center gap-1.5 px-4 text-sm font-semibold text-slate-800 glass-subcard rounded-xl hover:bg-white cursor-pointer"
          >
            <ArrowLeft className="w-4 h-4" aria-hidden="true" />
            <span>一覧へ戻る</span>
          </button>
          <h1 className="text-lg sm:text-xl font-bold text-slate-900">
            {isEditing ? 'アンケートの編集' : '新しいアンケートの作成'}
          </h1>
        </div>

        <div className="flex items-center gap-2.5">
          {isEditing && internalId && (
            <button
              type="button"
              onClick={() => onNavigate(`/admin/surveys/${internalId}/results`)}
              className="min-h-[44px] px-4 text-sm font-semibold text-slate-800 glass-subcard rounded-xl hover:bg-white cursor-pointer whitespace-nowrap"
            >
              集計結果を見る
            </button>
          )}
        </div>
      </div>

      {saveError && (
        <div
          ref={saveErrorBannerRef}
          role="alert"
          className="mt-5 p-4 rounded-2xl border border-red-300 bg-red-50 flex items-center gap-2.5 text-sm font-bold text-red-800"
        >
          <AlertCircle className="w-5 h-5 shrink-0" aria-hidden="true" />
          <span>{saveError}</span>
        </div>
      )}

      <form
        id="survey-editor-form"
        onSubmit={handleSubmit}
        noValidate
        className="mt-6 grid grid-cols-1 lg:grid-cols-12 gap-6 items-start"
      >
        {/* Main Column */}
        <div className="lg:col-span-8 space-y-6">
          {/* Step 1: Basic Info */}
          <section className="glass-card rounded-3xl p-5 sm:p-6 space-y-4">
            <h2 className="text-base font-bold text-slate-900">1. 基本情報</h2>
            <div>
              <label
                htmlFor="survey-title"
                className="block text-sm font-semibold text-slate-800 mb-1.5"
              >
                アンケートタイトル <span className="text-red-700 font-bold">（必須）</span>
              </label>
              <input
                id="survey-title"
                type="text"
                autoFocus={!isEditing}
                value={title}
                onChange={(e) => {
                  setTitle(e.target.value);
                  clearFieldError('title');
                }}
                placeholder="例: 2026年 サービス満足度調査"
                className={`glass-input w-full h-12 px-4 rounded-xl text-[15px] text-slate-900 placeholder:text-slate-500 ${
                  fieldErrors.title ? 'border-red-500 ring-2 ring-red-200' : ''
                }`}
              />
              {fieldErrors.title && (
                <p className="mt-1.5 text-sm font-semibold text-red-700">{fieldErrors.title}</p>
              )}
            </div>

            <div>
              <label
                htmlFor="survey-desc"
                className="block text-sm font-semibold text-slate-800 mb-1.5"
              >
                回答者への案内文（任意）
              </label>
              <textarea
                id="survey-desc"
                rows={3}
                value={description}
                onChange={(e) => setDescription(e.target.value)}
                placeholder="所要時間の目安やアンケートの目的をご記入ください"
                className="glass-input w-full px-4 py-3 rounded-xl text-[15px] text-slate-900 placeholder:text-slate-500"
              />
            </div>
          </section>

          {/* Section & Branching Management */}
          <section className="glass-card rounded-3xl p-5 sm:p-6 space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div className="flex items-center gap-2">
                <Layers className="w-5 h-5 text-blue-700" aria-hidden="true" />
                <h2 className="text-base font-bold text-slate-900">
                  2. セクション（ページ分け・{sections.length}個）
                </h2>
              </div>
              <button
                type="button"
                onClick={addSection}
                className="min-h-[42px] inline-flex items-center gap-1.5 px-3.5 text-sm font-bold text-blue-800 glass-subcard rounded-xl hover:bg-white cursor-pointer"
              >
                <Plus className="w-4 h-4" aria-hidden="true" />
                <span>セクションを追加</span>
              </button>
            </div>

            <div className="space-y-3">
              {sections.map((sec, sIdx) => (
                <div key={sec.id} className="glass-subcard rounded-2xl p-4 space-y-2.5">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="text-sm font-bold text-slate-800 px-1 tabular-nums">
                      セクション {sIdx + 1}
                    </span>
                    <input
                      type="text"
                      value={sec.title}
                      onChange={(e) => updateSection(sIdx, { title: e.target.value })}
                      placeholder={`セクション ${sIdx + 1} のタイトル`}
                      className="glass-input flex-1 min-w-[160px] h-11 px-3.5 rounded-xl text-sm font-semibold text-slate-900"
                    />
                    {sections.length > 1 && (
                      <select
                        value={sec.nextSectionId ?? '__next__'}
                        onChange={(e) => updateSection(sIdx, { nextSectionId: e.target.value })}
                        aria-label={`${sec.title} 完了後の移動先`}
                        className="glass-input h-11 px-3 rounded-xl text-sm text-slate-800"
                      >
                        <option value="__next__">このあと: 次のセクションへ</option>
                        {sections
                          .filter((target) => target.id !== sec.id)
                          .map((target) => (
                            <option key={target.id} value={target.id}>
                              このあと: {target.title} へ移動
                            </option>
                          ))}
                        <option value="__submit__">このあと: 回答を送信</option>
                      </select>
                    )}
                    {sections.length > 1 && (
                      <button
                        type="button"
                        onClick={() => removeSection(sec.id)}
                        title="セクション削除"
                        className="min-w-[44px] min-h-[44px] flex items-center justify-center text-slate-600 hover:text-red-700 cursor-pointer"
                      >
                        <Trash2 className="w-4 h-4" />
                      </button>
                    )}
                  </div>
                  {sections.length > 1 && (
                    <input
                      type="text"
                      value={sec.description ?? ''}
                      onChange={(e) => updateSection(sIdx, { description: e.target.value })}
                      placeholder="このセクションの補足説明（任意）"
                      className="glass-input w-full h-10 px-3.5 rounded-xl text-sm text-slate-800 placeholder:text-slate-500"
                    />
                  )}
                </div>
              ))}
            </div>
          </section>

          {/* Question List */}
          <section className="space-y-4">
            <div className="flex items-center justify-between gap-3">
              <h2 className="text-base font-bold text-slate-900">
                3. 質問項目（<span className="tabular-nums">{questions.length}</span>問）
              </h2>
            </div>

            <div className="space-y-4">
              {questions.length === 0 && (
                <div className="glass-subcard rounded-2xl px-5 py-6 text-center text-sm font-medium text-slate-700">
                  設問はまだありません（0問）。下のパネルから設問を追加できます。
                </div>
              )}
              <AnimatePresence initial={false}>
                {questions.map((q, index) => {
                  const cType = toCanonicalType(q.type);
                  return (
                    <motion.div
                      key={q.id}
                      layout
                      initial={{ opacity: 0, y: 12, scale: 0.98 }}
                      animate={{ opacity: 1, y: 0, scale: 1 }}
                      exit={{ opacity: 0, scale: 0.96 }}
                      transition={{ duration: 0.24, ease: EASE_OUT_EXPO }}
                      className={`glass-card rounded-3xl p-5 sm:p-6 space-y-4 transition-shadow focus-within:ring-2 focus-within:ring-blue-200 ${
                        fieldErrors[q.id] ? 'border-red-500 ring-2 ring-red-200' : ''
                      }`}
                    >
                      <div className="flex flex-wrap items-center justify-between gap-2.5 pb-3 border-b border-slate-200">
                        <div className="flex flex-wrap items-center gap-2.5">
                          <span className="text-sm font-bold text-slate-800 tabular-nums">
                            質問 {index + 1}
                          </span>
                          <select
                            value={cType}
                            onChange={(e) =>
                              changeQuestionType(index, e.target.value as CanonicalQuestionType)
                            }
                            aria-label={`質問${index + 1}の形式`}
                            className="glass-input h-11 px-3 text-sm font-semibold text-slate-900 rounded-xl"
                          >
                            {QUESTION_TYPE_GROUPS.map((grp) => (
                              <optgroup key={grp.group} label={grp.group}>
                                {grp.items.map((item) => (
                                  <option key={item.type} value={item.type}>
                                    {QUESTION_TYPE_LABELS[item.type]}
                                  </option>
                                ))}
                              </optgroup>
                            ))}
                          </select>

                          {sections.length > 1 && (
                            <select
                              value={q.sectionId || sections[0].id}
                              onChange={(e) =>
                                updateQuestion(index, { sectionId: e.target.value })
                              }
                              aria-label={`質問${index + 1}の所属セクション`}
                              className="glass-input h-11 px-3 text-sm text-slate-800 rounded-xl"
                            >
                              {sections.map((sec, sIdx) => (
                                <option key={sec.id} value={sec.id}>
                                  S{sIdx + 1}: {sec.title}
                                </option>
                              ))}
                            </select>
                          )}

                          <label className="min-h-[44px] inline-flex items-center gap-2 text-sm font-semibold text-slate-800 cursor-pointer px-1.5">
                            <input
                              type="checkbox"
                              checked={q.required}
                              onChange={(e) => updateQuestion(index, { required: e.target.checked })}
                              className="w-4 h-4 rounded text-blue-600"
                            />
                            <span>回答必須</span>
                          </label>
                        </div>

                        <div className="flex items-center gap-1">
                          <button
                            type="button"
                            onClick={() => moveQuestion(index, -1)}
                            disabled={index === 0}
                            title="上へ移動"
                            className="min-w-[42px] min-h-[42px] flex items-center justify-center text-slate-700 hover:text-slate-900 disabled:opacity-30 cursor-pointer"
                          >
                            <ArrowUp className="w-4 h-4" />
                          </button>
                          <button
                            type="button"
                            onClick={() => moveQuestion(index, 1)}
                            disabled={index === questions.length - 1}
                            title="下へ移動"
                            className="min-w-[42px] min-h-[42px] flex items-center justify-center text-slate-700 hover:text-slate-900 disabled:opacity-30 cursor-pointer"
                          >
                            <ArrowDown className="w-4 h-4" />
                          </button>
                          <button
                            type="button"
                            onClick={() => duplicateQuestion(index)}
                            title="質問を複製"
                            className="min-w-[42px] min-h-[42px] flex items-center justify-center text-slate-700 hover:text-slate-900 cursor-pointer"
                          >
                            <Copy className="w-4 h-4" />
                          </button>
                          <button
                            type="button"
                            onClick={() => removeQuestion(index)}
                            title="質問を削除"
                            className="min-w-[42px] min-h-[42px] flex items-center justify-center text-slate-700 hover:text-red-700 cursor-pointer"
                          >
                            <Trash2 className="w-4 h-4" />
                          </button>
                        </div>
                      </div>

                      <div className="space-y-3">
                        <div>
                          <input
                            id={`question-label-${q.id}`}
                            type="text"
                            value={q.label}
                            onChange={(e) => updateQuestion(index, { label: e.target.value })}
                            placeholder="質問文を入力してください（必須）"
                            className={`glass-input w-full h-12 px-4 rounded-xl text-[15px] font-semibold text-slate-900 placeholder:text-slate-500 ${
                              fieldErrors[q.id] ? 'border-red-500 ring-2 ring-red-200' : ''
                            }`}
                          />
                          {fieldErrors[q.id] && (
                            <p className="mt-1.5 text-sm font-semibold text-red-700">
                              {fieldErrors[q.id]}
                            </p>
                          )}
                        </div>
                        <input
                          type="text"
                          value={q.description ?? ''}
                          onChange={(e) => updateQuestion(index, { description: e.target.value })}
                          placeholder="回答のヒントや補足説明（任意）"
                          className="glass-input w-full h-11 px-4 rounded-xl text-sm text-slate-800 placeholder:text-slate-500"
                        />
                      </div>

                      {/* Text Inputs Configuration */}
                      {(cType === 'short_text' || cType === 'paragraph') && (
                        <div className="glass-subcard rounded-2xl p-4 space-y-3">
                          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                            <div>
                              <label className="block text-[13px] font-semibold text-slate-800 mb-1">
                                入力例の文字（プレースホルダー）
                              </label>
                              <input
                                type="text"
                                value={q.placeholder ?? ''}
                                onChange={(e) =>
                                  updateQuestion(index, { placeholder: e.target.value })
                                }
                                placeholder="例: 山田 太郎"
                                className="glass-input w-full h-11 px-3 rounded-xl text-sm"
                              />
                            </div>
                            {cType === 'short_text' && (
                              <div>
                                <label className="block text-[13px] font-semibold text-slate-800 mb-1">
                                  入力形式の制限
                                </label>
                                <select
                                  value={q.textFormat ?? 'any'}
                                  onChange={(e) =>
                                    updateQuestion(index, {
                                      textFormat: e.target.value as TextFormatRule,
                                    })
                                  }
                                  className="glass-input w-full h-11 px-3 rounded-xl text-sm"
                                >
                                  <option value="any">制限なし（テキスト）</option>
                                  <option value="email">メールアドレス</option>
                                  <option value="number">半角数値</option>
                                  <option value="url">URL (http/https)</option>
                                </select>
                              </div>
                            )}
                          </div>

                          {cType === 'short_text' && q.textFormat === 'number' ? (
                            <div className="grid grid-cols-2 gap-3">
                              <div>
                                <label className="block text-[13px] font-semibold text-slate-800 mb-1">
                                  最小数値
                                </label>
                                <input
                                  type="number"
                                  value={q.minNumber ?? ''}
                                  onChange={(e) =>
                                    updateQuestion(index, {
                                      minNumber: parseOptionalFloat(e.target.value),
                                    })
                                  }
                                  placeholder="制限なし"
                                  className="glass-input w-full h-11 px-3 rounded-xl text-sm tabular-nums"
                                />
                              </div>
                              <div>
                                <label className="block text-[13px] font-semibold text-slate-800 mb-1">
                                  最大数値
                                </label>
                                <input
                                  type="number"
                                  value={q.maxNumber ?? ''}
                                  onChange={(e) =>
                                    updateQuestion(index, {
                                      maxNumber: parseOptionalFloat(e.target.value),
                                    })
                                  }
                                  placeholder="制限なし"
                                  className="glass-input w-full h-11 px-3 rounded-xl text-sm tabular-nums"
                                />
                              </div>
                            </div>
                          ) : (
                            <div className="grid grid-cols-2 gap-3">
                              <div>
                                <label className="block text-[13px] font-semibold text-slate-800 mb-1">
                                  最小文字数
                                </label>
                                <input
                                  type="number"
                                  min={0}
                                  value={q.minLength ?? ''}
                                  onChange={(e) =>
                                    updateQuestion(index, {
                                      minLength: parseOptionalInt(e.target.value),
                                    })
                                  }
                                  placeholder="制限なし"
                                  className="glass-input w-full h-11 px-3 rounded-xl text-sm tabular-nums"
                                />
                              </div>
                              <div>
                                <label className="block text-[13px] font-semibold text-slate-800 mb-1">
                                  最大文字数
                                </label>
                                <input
                                  type="number"
                                  min={1}
                                  value={q.maxLength ?? ''}
                                  onChange={(e) =>
                                    updateQuestion(index, {
                                      maxLength: parseOptionalInt(e.target.value),
                                    })
                                  }
                                  placeholder={cType === 'short_text' ? '500' : '10000'}
                                  className="glass-input w-full h-11 px-3 rounded-xl text-sm tabular-nums"
                                />
                              </div>
                            </div>
                          )}
                        </div>
                      )}

                      {/* Choices & Branching Configuration */}
                      {(cType === 'radio' || cType === 'checkbox' || cType === 'dropdown') && (
                        <div className="glass-subcard rounded-2xl p-4 space-y-3">
                          <span className="block text-[13px] font-bold text-slate-800">選択肢</span>
                          <div className="space-y-2.5">
                            {(q.options ?? []).map((opt, optIdx) => (
                              <div key={optIdx} className="flex flex-wrap sm:flex-nowrap items-center gap-2">
                                <input
                                  type="text"
                                  value={opt}
                                  onChange={(e) => {
                                    const oldOpt = (q.options ?? [])[optIdx];
                                    const nextOpts = [...(q.options ?? [])];
                                    nextOpts[optIdx] = e.target.value;
                                    const patch: Partial<Question> = { options: nextOpts };
                                    if (q.nextSectionMap && oldOpt in q.nextSectionMap) {
                                      const nextMap = { ...q.nextSectionMap };
                                      nextMap[e.target.value] = nextMap[oldOpt];
                                      delete nextMap[oldOpt];
                                      patch.nextSectionMap = nextMap;
                                    }
                                    updateQuestion(index, patch);
                                  }}
                                  placeholder={`選択肢 ${optIdx + 1}`}
                                  className="glass-input flex-1 min-w-[140px] h-11 px-3.5 rounded-xl text-sm text-slate-900"
                                />

                                {(cType === 'radio' || cType === 'dropdown') &&
                                  sections.length > 1 && (
                                    <div className="flex items-center gap-1.5">
                                      <GitBranch
                                        className="w-4 h-4 text-slate-600 shrink-0"
                                        aria-hidden="true"
                                      />
                                      <select
                                        value={q.nextSectionMap?.[opt] ?? ''}
                                        onChange={(e) => {
                                          const nextMap = { ...(q.nextSectionMap ?? {}) };
                                          if (e.target.value) {
                                            nextMap[opt] = e.target.value;
                                          } else {
                                            delete nextMap[opt];
                                          }
                                          updateQuestion(index, { nextSectionMap: nextMap });
                                        }}
                                        aria-label={`${opt} 選択時のセクション移動先`}
                                        className="glass-input h-11 px-2.5 rounded-xl text-[13px] text-slate-800"
                                      >
                                        <option value="">標準（次のセクション）</option>
                                        {sections.map((sec, sIdx) => (
                                          <option key={sec.id} value={sec.id}>
                                            S{sIdx + 1}: {sec.title} へ
                                          </option>
                                        ))}
                                        <option value="__submit__">回答を送信</option>
                                      </select>
                                    </div>
                                  )}

                                <button
                                  type="button"
                                  disabled={(q.options?.length ?? 0) <= 1}
                                  onClick={() => {
                                    const nextOpts = (q.options ?? []).filter(
                                      (_, idx) => idx !== optIdx
                                    );
                                    updateQuestion(index, { options: nextOpts });
                                  }}
                                  className="min-w-[44px] min-h-[44px] flex items-center justify-center text-slate-600 hover:text-red-700 disabled:opacity-30 cursor-pointer"
                                  title="選択肢を削除"
                                >
                                  <Trash2 className="w-4 h-4" />
                                </button>
                              </div>
                            ))}
                          </div>

                          <div className="flex flex-wrap items-center justify-between gap-3 pt-1">
                            <button
                              type="button"
                              onClick={() =>
                                updateQuestion(index, {
                                  options: [
                                    ...(q.options ?? []),
                                    `選択肢 ${(q.options?.length ?? 0) + 1}`,
                                  ],
                                })
                              }
                              className="min-h-[42px] inline-flex items-center gap-1.5 text-sm font-bold text-blue-700 hover:text-blue-800 cursor-pointer"
                            >
                              <Plus className="w-4 h-4" aria-hidden="true" />
                              <span>選択肢を追加</span>
                            </button>

                            {cType !== 'dropdown' && (
                              <label className="min-h-[42px] inline-flex items-center gap-2 text-sm font-medium text-slate-800 cursor-pointer">
                                <input
                                  type="checkbox"
                                  checked={Boolean(q.allowOther)}
                                  onChange={(e) =>
                                    updateQuestion(index, { allowOther: e.target.checked })
                                  }
                                  className="w-4 h-4 rounded text-blue-600"
                                />
                                <span>「その他（自由記述）」を追加</span>
                              </label>
                            )}
                          </div>

                          {cType === 'checkbox' && (
                            <div className="grid grid-cols-2 gap-3 pt-3 border-t border-slate-200">
                              <div>
                                <label className="block text-[13px] font-semibold text-slate-800 mb-1">
                                  最小選択数
                                </label>
                                <input
                                  type="number"
                                  min={0}
                                  value={q.minSelect ?? ''}
                                  onChange={(e) =>
                                    updateQuestion(index, {
                                      minSelect: parseOptionalInt(e.target.value),
                                    })
                                  }
                                  placeholder="制限なし"
                                  className="glass-input w-full h-11 px-3 rounded-xl text-sm tabular-nums"
                                />
                              </div>
                              <div>
                                <label className="block text-[13px] font-semibold text-slate-800 mb-1">
                                  最大選択数
                                </label>
                                <input
                                  type="number"
                                  min={1}
                                  value={q.maxSelect ?? ''}
                                  onChange={(e) =>
                                    updateQuestion(index, {
                                      maxSelect: parseOptionalInt(e.target.value),
                                    })
                                  }
                                  placeholder="制限なし"
                                  className="glass-input w-full h-11 px-3 rounded-xl text-sm tabular-nums"
                                />
                              </div>
                            </div>
                          )}
                        </div>
                      )}

                      {/* Linear Scale & Icon Rating Configuration */}
                      {(cType === 'linear_scale' || cType === 'icon_rating') && (
                        <div className="glass-subcard rounded-2xl p-4 grid grid-cols-2 sm:grid-cols-4 gap-3">
                          {cType === 'linear_scale' ? (
                            <div>
                              <label className="block text-[13px] font-semibold text-slate-800 mb-1">
                                開始値
                              </label>
                              <select
                                value={q.minRating ?? 1}
                                onChange={(e) =>
                                  updateQuestion(index, { minRating: Number(e.target.value) })
                                }
                                className="glass-input w-full h-11 px-3 rounded-xl text-sm tabular-nums"
                              >
                                <option value={0}>0</option>
                                <option value={1}>1</option>
                              </select>
                            </div>
                          ) : (
                            <div>
                              <label className="block text-[13px] font-semibold text-slate-800 mb-1">
                                アイコン
                              </label>
                              <select
                                value={q.ratingIcon ?? 'star'}
                                onChange={(e) =>
                                  updateQuestion(index, {
                                    ratingIcon: e.target.value as RatingIconType,
                                  })
                                }
                                className="glass-input w-full h-11 px-3 rounded-xl text-sm"
                              >
                                <option value="star">スター</option>
                                <option value="heart">ハート</option>
                                <option value="thumb">高く評価</option>
                              </select>
                            </div>
                          )}

                          <div>
                            <label className="block text-[13px] font-semibold text-slate-800 mb-1">
                              最大値
                            </label>
                            <select
                              value={q.maxRating ?? 5}
                              onChange={(e) =>
                                updateQuestion(index, { maxRating: Number(e.target.value) })
                              }
                              className="glass-input w-full h-11 px-3 rounded-xl text-sm tabular-nums"
                            >
                              {Array.from(
                                { length: cType === 'icon_rating' ? 8 : 9 },
                                (_, i) => (cType === 'icon_rating' ? 3 : 2) + i
                              ).map((num) => (
                                <option key={num} value={num}>
                                  {num}
                                </option>
                              ))}
                            </select>
                          </div>

                          <div>
                            <label className="block text-[13px] font-semibold text-slate-800 mb-1">
                              最小ラベル
                            </label>
                            <input
                              type="text"
                              value={q.minLabel ?? ''}
                              onChange={(e) => updateQuestion(index, { minLabel: e.target.value })}
                              placeholder="例: 全くそう思わない"
                              className="glass-input w-full h-11 px-3 rounded-xl text-sm"
                            />
                          </div>

                          <div>
                            <label className="block text-[13px] font-semibold text-slate-800 mb-1">
                              最大ラベル
                            </label>
                            <input
                              type="text"
                              value={q.maxLabel ?? ''}
                              onChange={(e) => updateQuestion(index, { maxLabel: e.target.value })}
                              placeholder="例: 強くそう思う"
                              className="glass-input w-full h-11 px-3 rounded-xl text-sm"
                            />
                          </div>
                        </div>
                      )}

                      {/* Choice Grid & Checkbox Grid Configuration */}
                      {(cType === 'choice_grid' || cType === 'checkbox_grid') && (
                        <div className="glass-subcard rounded-2xl p-4 space-y-4">
                          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                            <div className="space-y-2">
                              <span className="block text-[13px] font-bold text-slate-800">
                                行（質問項目）
                              </span>
                              {(q.rows ?? []).map((row, rIdx) => (
                                <div key={rIdx} className="flex items-center gap-1.5">
                                  <input
                                    type="text"
                                    value={row}
                                    onChange={(e) => {
                                      const nextRows = [...(q.rows ?? [])];
                                      nextRows[rIdx] = e.target.value;
                                      updateQuestion(index, { rows: nextRows });
                                    }}
                                    className="glass-input flex-1 h-10 px-3 rounded-xl text-sm"
                                  />
                                  <button
                                    type="button"
                                    disabled={(q.rows?.length ?? 0) <= 1}
                                    onClick={() =>
                                      updateQuestion(index, {
                                        rows: (q.rows ?? []).filter((_, idx) => idx !== rIdx),
                                      })
                                    }
                                    className="min-w-[40px] min-h-[40px] flex items-center justify-center text-slate-600 hover:text-red-700 disabled:opacity-30 cursor-pointer"
                                  >
                                    <Trash2 className="w-4 h-4" />
                                  </button>
                                </div>
                              ))}
                              <button
                                type="button"
                                onClick={() =>
                                  updateQuestion(index, {
                                    rows: [...(q.rows ?? []), `項目 ${(q.rows?.length ?? 0) + 1}`],
                                  })
                                }
                                className="min-h-[40px] inline-flex items-center gap-1 text-sm font-bold text-blue-700 cursor-pointer"
                              >
                                <Plus className="w-4 h-4" />
                                <span>行を追加</span>
                              </button>
                            </div>

                            <div className="space-y-2">
                              <span className="block text-[13px] font-bold text-slate-800">
                                列（選択肢）
                              </span>
                              {(q.columns ?? []).map((col, cIdx) => (
                                <div key={cIdx} className="flex items-center gap-1.5">
                                  <input
                                    type="text"
                                    value={col}
                                    onChange={(e) => {
                                      const nextCols = [...(q.columns ?? [])];
                                      nextCols[cIdx] = e.target.value;
                                      updateQuestion(index, { columns: nextCols });
                                    }}
                                    className="glass-input flex-1 h-10 px-3 rounded-xl text-sm"
                                  />
                                  <button
                                    type="button"
                                    disabled={(q.columns?.length ?? 0) <= 1}
                                    onClick={() =>
                                      updateQuestion(index, {
                                        columns: (q.columns ?? []).filter((_, idx) => idx !== cIdx),
                                      })
                                    }
                                    className="min-w-[40px] min-h-[40px] flex items-center justify-center text-slate-600 hover:text-red-700 disabled:opacity-30 cursor-pointer"
                                  >
                                    <Trash2 className="w-4 h-4" />
                                  </button>
                                </div>
                              ))}
                              <button
                                type="button"
                                onClick={() =>
                                  updateQuestion(index, {
                                    columns: [
                                      ...(q.columns ?? []),
                                      `列 ${(q.columns?.length ?? 0) + 1}`,
                                    ],
                                  })
                                }
                                className="min-h-[40px] inline-flex items-center gap-1 text-sm font-bold text-blue-700 cursor-pointer"
                              >
                                <Plus className="w-4 h-4" />
                                <span>列を追加</span>
                              </button>
                            </div>
                          </div>

                          {cType === 'choice_grid' && (
                            <label className="min-h-[40px] inline-flex items-center gap-2 text-sm font-medium text-slate-800 cursor-pointer pt-2 border-t border-slate-200">
                              <input
                                type="checkbox"
                                checked={Boolean(q.limitOnePerColumn)}
                                onChange={(e) =>
                                  updateQuestion(index, { limitOnePerColumn: e.target.checked })
                                }
                                className="w-4 h-4 rounded text-blue-600"
                              />
                              <span>1列につき1つの回答のみに制限する（重複不可）</span>
                            </label>
                          )}
                        </div>
                      )}

                      {/* Date Configuration */}
                      {cType === 'date' && (
                        <div className="glass-subcard rounded-2xl p-4 flex flex-wrap items-center gap-5">
                          <label className="min-h-[40px] inline-flex items-center gap-2 text-sm font-medium text-slate-800 cursor-pointer">
                            <input
                              type="checkbox"
                              checked={q.includeYear !== false}
                              onChange={(e) =>
                                updateQuestion(index, { includeYear: e.target.checked })
                              }
                              className="w-4 h-4 rounded text-blue-600"
                            />
                            <span>年（YYYY）を含める</span>
                          </label>
                          <label className="min-h-[40px] inline-flex items-center gap-2 text-sm font-medium text-slate-800 cursor-pointer">
                            <input
                              type="checkbox"
                              checked={Boolean(q.includeTime)}
                              onChange={(e) =>
                                updateQuestion(index, { includeTime: e.target.checked })
                              }
                              className="w-4 h-4 rounded text-blue-600"
                            />
                            <span>時刻も入力させる</span>
                          </label>
                        </div>
                      )}

                      {/* Time Configuration */}
                      {cType === 'time' && (
                        <div className="glass-subcard rounded-2xl p-4">
                          <label className="block text-[13px] font-semibold text-slate-800 mb-1.5">
                            入力形式
                          </label>
                          <select
                            value={q.timeMode ?? 'time'}
                            onChange={(e) =>
                              updateQuestion(index, { timeMode: e.target.value as TimeMode })
                            }
                            className="glass-input h-11 px-3 rounded-xl text-sm text-slate-900"
                          >
                            <option value="time">時刻（時・分 / HH:MM）</option>
                            <option value="duration">経過時間（時間・分・秒 / HH:MM:SS）</option>
                          </select>
                        </div>
                      )}

                      {/* File Upload Configuration (up to 25MB) */}
                      {cType === 'file_upload' && (
                        <div className="glass-subcard rounded-2xl p-4 space-y-3">
                          <div>
                            <span className="block text-[13px] font-bold text-slate-800 mb-2">
                              許可するファイル形式
                            </span>
                            <div className="flex flex-wrap gap-3.5">
                              {FILE_CATEGORY_LABELS.map((cat) => {
                                const current = q.allowedFileTypes ?? ['any'];
                                const checked = current.includes(cat.key);
                                return (
                                  <label
                                    key={cat.key}
                                    className="inline-flex items-center gap-2 text-sm text-slate-800 cursor-pointer"
                                  >
                                    <input
                                      type="checkbox"
                                      checked={checked}
                                      onChange={(e) => {
                                        if (cat.key === 'any') {
                                          updateQuestion(index, {
                                            allowedFileTypes: e.target.checked ? ['any'] : ['image'],
                                          });
                                          return;
                                        }
                                        const withoutAny = current.filter((k) => k !== 'any');
                                        const next = e.target.checked
                                          ? [...withoutAny, cat.key]
                                          : withoutAny.filter((k) => k !== cat.key);
                                        updateQuestion(index, {
                                          allowedFileTypes: next.length > 0 ? next : ['any'],
                                        });
                                      }}
                                      className="w-4 h-4 rounded text-blue-600"
                                    />
                                    <span>{cat.label}</span>
                                  </label>
                                );
                              })}
                            </div>
                          </div>

                          <div className="grid grid-cols-2 gap-3">
                            <div>
                              <label className="block text-[13px] font-semibold text-slate-800 mb-1">
                                最大ファイル数
                              </label>
                              <select
                                value={q.maxFiles ?? 1}
                                onChange={(e) =>
                                  updateQuestion(index, { maxFiles: Number(e.target.value) })
                                }
                                className="glass-input w-full h-11 px-3 rounded-xl text-sm tabular-nums"
                              >
                                {[1, 2, 3, 4, 5].map((n) => (
                                  <option key={n} value={n}>
                                    {n} ファイル
                                  </option>
                                ))}
                              </select>
                            </div>
                            <div>
                              <label className="block text-[13px] font-semibold text-slate-800 mb-1">
                                1ファイル上限サイズ
                              </label>
                              <select
                                value={q.maxFileSizeMb ?? 25}
                                onChange={(e) =>
                                  updateQuestion(index, { maxFileSizeMb: Number(e.target.value) })
                                }
                                className="glass-input w-full h-11 px-3 rounded-xl text-sm tabular-nums"
                              >
                                {[1, 2, 5, 10, 15, 25].map((n) => (
                                  <option key={n} value={n}>
                                    {n} MB{n === 25 ? '（最大）' : ''}
                                  </option>
                                ))}
                              </select>
                            </div>
                          </div>
                        </div>
                      )}
                    </motion.div>
                  );
                })}
              </AnimatePresence>
            </div>

            {/* 12 Question Types Quick-Add Insertion Slot */}
            <div className="rounded-3xl border-2 border-dashed border-blue-300/80 bg-blue-50/35 hover:border-blue-400/90 transition-colors p-5 sm:p-6 space-y-4">
              <div className="flex items-center gap-2 text-base font-bold text-slate-900">
                <Plus className="w-5 h-5 text-blue-700" aria-hidden="true" />
                <span>質問項目を追加</span>
              </div>
              <div className="space-y-3.5">
                {QUESTION_TYPE_GROUPS.map((grp) => (
                  <div key={grp.group}>
                    <div className="text-[13px] font-bold text-slate-700 mb-2">{grp.group}</div>
                    <div className="flex flex-wrap gap-2">
                      {grp.items.map((item) => {
                        const Icon = item.icon;
                        return (
                          <motion.button
                            key={item.type}
                            type="button"
                            whileTap={{ scale: 0.96 }}
                            onClick={() => {
                              const nextQ = createEmptyQuestion(
                                item.type,
                                sections[sections.length - 1]?.id || 'sec_1'
                              );
                              setQuestions((prev) => [...prev, nextQ]);
                              scrollToElement(`question-label-${nextQ.id}`, true);
                            }}
                            className="min-h-[44px] inline-flex items-center gap-2 px-3.5 text-sm font-semibold text-slate-800 glass-subcard rounded-xl hover:bg-white hover:border-blue-400 hover:text-blue-700 cursor-pointer transition-colors"
                          >
                            <Icon className="w-4 h-4 text-blue-700" aria-hidden="true" />
                            <span>{item.label}</span>
                          </motion.button>
                        );
                      })}
                    </div>
                  </div>
                ))}
              </div>
            </div>
          </section>
        </div>

        {/* Aside: Permalink & Publishing Controls */}
        <aside className="lg:col-span-4 space-y-6 lg:sticky lg:top-20">
          <section className="glass-card rounded-3xl p-5 sm:p-6 space-y-4">
            <div className="flex items-center justify-between gap-2">
              <h2 className="text-base font-bold text-slate-900">回答用URL（パーマリンク）</h2>
              <button
                type="button"
                onClick={() => setSlug(generateRandomSlug(8))}
                className="min-h-[40px] inline-flex items-center gap-1.5 text-sm font-bold text-blue-700 hover:text-blue-800 cursor-pointer"
              >
                <RefreshCw className="w-4 h-4" aria-hidden="true" />
                <span>自動生成</span>
              </button>
            </div>

            <div>
              <label
                htmlFor="survey-slug"
                className="block text-sm font-semibold text-slate-800 mb-1.5"
              >
                URLスラッグ（半角英小文字・数字・ハイフン）
              </label>
              <div
                className={`glass-input flex items-center rounded-xl overflow-hidden ${
                  fieldErrors.slug ? 'border-red-500 ring-2 ring-red-200' : ''
                }`}
              >
                <span className="px-3 text-sm font-mono text-slate-700 border-r border-slate-300 select-none">
                  /s/
                </span>
                <input
                  id="survey-slug"
                  type="text"
                  value={slug}
                  onChange={(e) => {
                    setSlug(e.target.value.toLowerCase());
                    clearFieldError('slug');
                  }}
                  onBlur={() => setSlug((prev) => normalizeSlug(prev) || prev)}
                  placeholder="survey-2026-01"
                  className="flex-1 h-12 px-3 bg-transparent font-mono text-sm text-slate-900 focus:outline-none"
                />
              </div>

              <div className="mt-2 min-h-[22px] text-sm">
                {fieldErrors.slug ? (
                  <span className="inline-flex items-center gap-1.5 text-red-700 font-semibold">
                    <AlertCircle className="w-4 h-4 shrink-0" aria-hidden="true" />
                    <span>{fieldErrors.slug}</span>
                  </span>
                ) : checkingSlug ? (
                  <span className="text-slate-700 font-medium">重複を確認しています...</span>
                ) : slugCheck?.valid && slugCheck.available ? (
                  <span className="inline-flex items-center gap-1.5 text-emerald-800 font-semibold">
                    <CheckCircle2 className="w-4 h-4 shrink-0" aria-hidden="true" />
                    <span>このURLは利用できます</span>
                  </span>
                ) : slugCheck ? (
                  <span className="inline-flex items-center gap-1.5 text-red-700 font-semibold">
                    <AlertCircle className="w-4 h-4 shrink-0" aria-hidden="true" />
                    <span>{slugCheck.reason}</span>
                  </span>
                ) : null}
              </div>
            </div>

            <div className="pt-3 border-t border-slate-200 text-sm text-slate-700 space-y-1.5">
              <div className="font-mono text-[13px] break-all text-slate-900 bg-slate-100/80 px-3 py-2 rounded-xl">
                {origin}/s/{slug || '...'}
              </div>
              {isEditing && internalId && (
                <p className="text-[13px] leading-relaxed">
                  URLを変更しても、既存の回答データはそのまま安全に維持されます。
                </p>
              )}
            </div>
          </section>

          <section className="glass-card rounded-3xl p-5 sm:p-6 space-y-4">
            <h2 className="text-base font-bold text-slate-900">公開設定・回答期限</h2>

            <div>
              <label
                htmlFor="survey-status"
                className="block text-sm font-semibold text-slate-800 mb-1.5"
              >
                公開ステータス
              </label>
              <select
                id="survey-status"
                value={status}
                onChange={(e) => setStatus(e.target.value as SurveyStatus)}
                className="glass-input w-full h-12 px-3.5 rounded-xl text-sm font-semibold text-slate-900 cursor-pointer"
              >
                <option value="draft">下書き（非公開・回答不可）</option>
                <option value="published">公開中（回答を受け付ける）</option>
                <option value="closed">受付終了（回答を締め切る）</option>
              </select>
            </div>

            <div>
              <label
                htmlFor="survey-closes-at"
                className="block text-sm font-semibold text-slate-800 mb-1.5"
              >
                回答締め切り日時（任意）
              </label>
              <input
                id="survey-closes-at"
                type="datetime-local"
                value={closesAtLocal}
                onChange={(e) => setClosesAtLocal(e.target.value)}
                className="glass-input w-full h-12 px-3.5 rounded-xl text-sm text-slate-900"
              />
              {closesAtLocal && (
                <button
                  type="button"
                  onClick={() => setClosesAtLocal('')}
                  className="mt-2 min-h-[40px] text-sm font-semibold text-slate-700 hover:text-slate-900 cursor-pointer"
                >
                  締め切り日時をクリア
                </button>
              )}
            </div>
          </section>
          <section className="glass-card rounded-3xl p-5 sm:p-6 space-y-4">
            <div className="flex items-center gap-2">
              <Mail className="w-4 h-4 text-blue-700" aria-hidden="true" />
              <h2 className="text-base font-bold text-slate-900">メール通知設定</h2>
            </div>

            <label className="flex items-center gap-2.5 text-sm font-semibold text-slate-900 cursor-pointer select-none min-h-[40px]">
              <input
                type="checkbox"
                checked={notifyEnabled}
                onChange={(e) => setNotifyEnabled(e.target.checked)}
                className="w-5 h-5 rounded accent-blue-600 cursor-pointer shrink-0"
              />
              <span>回答受信時にメール通知を送信する</span>
            </label>

            {notifyEnabled && (
              <div className="space-y-1.5">
                <label
                  htmlFor="survey-notify-recipients"
                  className="block text-sm font-semibold text-slate-800"
                >
                  通知先メールアドレス（空欄時はSMTP共通設定の送信先へ送信）
                </label>
                <input
                  id="survey-notify-recipients"
                  type="text"
                  value={notifyRecipientsText}
                  onChange={(e) => {
                    setNotifyRecipientsText(e.target.value);
                    clearFieldError('notifyRecipients');
                  }}
                  placeholder="例: sekihara@sekihara-k.jp"
                  className={`glass-input w-full h-12 px-3.5 rounded-xl text-sm text-slate-900 placeholder:text-slate-600 ${
                    fieldErrors.notifyRecipients ? 'border-red-500 ring-2 ring-red-200' : ''
                  }`}
                />
                {fieldErrors.notifyRecipients && (
                  <p className="text-sm font-semibold text-red-700 flex items-center gap-1.5">
                    <AlertCircle className="w-4 h-4 shrink-0" aria-hidden="true" />
                    <span>{fieldErrors.notifyRecipients}</span>
                  </p>
                )}
              </div>
            )}
          </section>
        </aside>
      </form>

      {/* Persistent bottom-right auto-save status & save button */}
      <div className="fixed bottom-4 right-4 sm:bottom-6 sm:right-6 z-30 max-w-[calc(100vw-2rem)] pb-[env(safe-area-inset-bottom)]">
        <div className="glass-card rounded-2xl p-2 pl-3.5 flex items-center gap-3 shadow-lg shadow-slate-900/12 border border-white/90">
          <div
            role="status"
            aria-live="polite"
            className="text-[13px] font-semibold flex items-center gap-1.5 min-w-0 truncate"
          >
            {autoSaveStatus === 'saving' ? (
              <span className="inline-flex items-center gap-1.5 text-blue-700">
                <Loader2 className="w-4 h-4 animate-spin shrink-0" aria-hidden="true" />
                <span>自動保存中...</span>
              </span>
            ) : autoSaveStatus === 'pending' ? (
              <span className="inline-flex items-center gap-1.5 text-slate-700">
                <Clock className="w-4 h-4 shrink-0" aria-hidden="true" />
                <span>自動保存待機中...</span>
              </span>
            ) : autoSaveStatus === 'saved' ? (
              <span className="inline-flex items-center gap-1.5 text-emerald-800">
                <CheckCircle2 className="w-4 h-4 shrink-0" aria-hidden="true" />
                <span className="tabular-nums">
                  {lastSavedAt ? `自動保存済み ${lastSavedAt}` : '自動保存済み'}
                </span>
              </span>
            ) : autoSaveStatus === 'error' ? (
              <span className="inline-flex items-center gap-1.5 text-red-700 truncate">
                <AlertCircle className="w-4 h-4 shrink-0" aria-hidden="true" />
                <span className="truncate">{autoSaveNote || '自動保存エラー'}</span>
              </span>
            ) : autoSaveStatus === 'paused' && autoSaveNote ? (
              <span className="text-slate-700 truncate">{autoSaveNote}</span>
            ) : (
              <span className="text-slate-700">自動保存有効</span>
            )}
          </div>

          <motion.button
            type="submit"
            form="survey-editor-form"
            whileTap={{ scale: 0.97 }}
            disabled={saving}
            className="min-h-[46px] px-4 sm:px-5 rounded-xl bg-blue-600 hover:bg-blue-700 text-white font-bold text-sm sm:text-[15px] inline-flex items-center justify-center gap-2 shadow-sm shadow-blue-600/20 disabled:opacity-60 transition-colors cursor-pointer whitespace-nowrap shrink-0"
          >
            <Save className="w-4 h-4" aria-hidden="true" />
            <span>{saving ? '保存中...' : '保存する'}</span>
          </motion.button>
        </div>
      </div>
    </main>
  );
}
