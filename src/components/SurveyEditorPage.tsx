import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type FocusEvent as ReactFocusEvent,
  type FormEvent,
  type PointerEvent as ReactPointerEvent,
  type ReactNode,
} from 'react';
import { AnimatePresence, motion, Reorder, useDragControls } from 'motion/react';
import { api, ApiError } from '../lib/api';
import {
  formatCurrencyAmount,
  generateRandomSlug,
  normalizeSlug,
  parseRecipientEmailList,
  QUESTION_TYPE_LABELS,
  toCanonicalType,
  validateSlugFormat,
  validateSurveyPayment,
  validateSurveyReferenceFiles,
} from '../lib/surveyUtils';
import {
  computeThemePalette,
  DEFAULT_THEME_COLOR,
  isValidHexColor,
  normalizeThemeColor,
  THEME_COLOR_PRESETS,
  writeCachedFormThemeColor,
} from '../lib/theme';
import type {
  AllowedFileCategory,
  CanonicalQuestionType,
  CollaboratorPresence,
  DocumentSealSettingsView,
  PdfSignatureSlot,
  PublicSurveyAvailability,
  Question,
  RatingIconType,
  ReferenceSealPosition,
  SignatureMode,
  SlugCheckResult,
  SupportedCurrency,
  Survey,
  SurveyFormMode,
  SurveyNotificationConfig,
  SurveyNotificationEmailFormat,
  SurveyPaymentConfig,
  SurveyReferenceFile,
  SurveySection,
  SurveySecurityConfig,
  SurveyStatus,
  SurveyTurnstileMode,
  TextFormatRule,
  TimeMode,
} from '../types/survey';
import { PdfSignaturePositionModal } from './PdfSignaturePositionModal';
import { SurveyEditorSkeleton } from './Skeletons';
import { SurveyPreviewModal } from './SurveyPreviewModal';
import { SurveyQrModal } from './SurveyQrModal';
import { SurveyShareModal } from './SurveyShareModal';
import { UserAvatar } from './UserAvatar';

interface SurveyEditorPageProps {
  token: string | null;
  surveyId?: string;
  initialFormMode?: SurveyFormMode;
  realtimeCollab?: boolean;
  storageWarning?: string | null;
  currentUser?: {
    userId?: string;
    email: string;
    displayName: string;
    avatarUrl?: string | null;
  };
  onNavigate: (path: string) => void;
  onSurveyCreated?: (createdId: string) => void;
  onAuthExpired?: () => void;
}

const DEFAULT_PAYMENT_CONFIG: SurveyPaymentConfig = {
  enabled: false,
  amount: 1000,
  currency: 'jpy',
  itemName: '',
  taxRatePercent: 10,
  issueReceipt: true,
  sendReceiptEmail: true,
  showPayerName: true,
};

const DEFAULT_SECURITY_CONFIG: SurveySecurityConfig = {
  turnstileMode: 'default',
};

function normalizePaymentConfig(raw?: Partial<SurveyPaymentConfig> | null): SurveyPaymentConfig {
  if (!raw || typeof raw !== 'object') return { ...DEFAULT_PAYMENT_CONFIG };
  return {
    enabled: Boolean(raw.enabled),
    amount:
      typeof raw.amount === 'number' && Number.isFinite(raw.amount)
        ? Math.max(0, Math.round(raw.amount))
        : 1000,
    currency: raw.currency === 'usd' ? 'usd' : 'jpy',
    itemName: typeof raw.itemName === 'string' ? raw.itemName : '',
    taxRatePercent: raw.taxRatePercent === 0 || raw.taxRatePercent === 8 ? raw.taxRatePercent : 10,
    issueReceipt: raw.issueReceipt !== false,
    sendReceiptEmail: raw.sendReceiptEmail !== false,
    showPayerName: raw.showPayerName !== false,
  };
}

function normalizeSecurityConfig(raw?: Partial<SurveySecurityConfig> | null): SurveySecurityConfig {
  if (!raw || typeof raw !== 'object') return { ...DEFAULT_SECURITY_CONFIG };
  return {
    turnstileMode:
      raw.turnstileMode === 'required' || raw.turnstileMode === 'disabled'
        ? raw.turnstileMode
        : 'default',
  };
}

interface LocalEditorDraft {
  savedAtMs: number;
  baseUpdatedAt: string | null;
  title: string;
  description: string;
  slug: string;
  formMode?: SurveyFormMode;
  themeColor?: string | null;
  status: SurveyStatus;
  closesAtLocal: string;
  sections: SurveySection[];
  questions: Question[];
  notifyEnabled: boolean;
  notifyRecipientsText: string;
  sendRespondentCopy: boolean;
  notifyEmailFormat?: SurveyNotificationEmailFormat;
  payment?: SurveyPaymentConfig;
  security?: SurveySecurityConfig;
  referenceFiles?: SurveyReferenceFile[];
}

function getDraftStorageKey(id: string | null | undefined): string {
  return `kikuform_survey_draft_${id || 'new'}`;
}

function readLocalEditorDraft(id: string | null | undefined): LocalEditorDraft | null {
  if (typeof window === 'undefined') return null;
  try {
    const raw = window.localStorage.getItem(getDraftStorageKey(id));
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<LocalEditorDraft>;
    if (!parsed || typeof parsed !== 'object') return null;
    return {
      savedAtMs: typeof parsed.savedAtMs === 'number' ? parsed.savedAtMs : 0,
      baseUpdatedAt: typeof parsed.baseUpdatedAt === 'string' ? parsed.baseUpdatedAt : null,
      title: typeof parsed.title === 'string' ? parsed.title : '',
      description: typeof parsed.description === 'string' ? parsed.description : '',
      slug: typeof parsed.slug === 'string' ? parsed.slug : '',
      formMode: parsed.formMode === 'payment_only' ? 'payment_only' : 'survey',
      themeColor: normalizeThemeColor(parsed.themeColor),
      status:
        parsed.status === 'draft' || parsed.status === 'published' || parsed.status === 'closed'
          ? parsed.status
          : 'draft',
      closesAtLocal: typeof parsed.closesAtLocal === 'string' ? parsed.closesAtLocal : '',
      sections:
        Array.isArray(parsed.sections) && parsed.sections.length > 0
          ? parsed.sections
          : [{ id: 'sec_1', title: 'セクション 1' }],
      questions: Array.isArray(parsed.questions) ? parsed.questions : [],
      notifyEnabled: typeof parsed.notifyEnabled === 'boolean' ? parsed.notifyEnabled : true,
      notifyRecipientsText:
        typeof parsed.notifyRecipientsText === 'string' ? parsed.notifyRecipientsText : '',
      sendRespondentCopy: Boolean(parsed.sendRespondentCopy),
      notifyEmailFormat:
        parsed.notifyEmailFormat === 'html' || parsed.notifyEmailFormat === 'plain'
          ? parsed.notifyEmailFormat
          : 'default',
      payment: normalizePaymentConfig(parsed.payment),
      security: normalizeSecurityConfig(parsed.security),
      referenceFiles: validateSurveyReferenceFiles(parsed.referenceFiles).referenceFiles,
    };
  } catch {
    return null;
  }
}

function writeLocalEditorDraft(id: string | null | undefined, draft: LocalEditorDraft): void {
  if (typeof window === 'undefined') return;
  try {
    window.localStorage.setItem(getDraftStorageKey(id), JSON.stringify(draft));
  } catch {
    // ignore storage quota errors
  }
}

function clearLocalEditorDraft(id: string | null | undefined): void {
  if (typeof window === 'undefined') return;
  try {
    window.localStorage.removeItem(getDraftStorageKey(id));
  } catch {
    // ignore
  }
}

type AutoSaveStatus = 'idle' | 'pending' | 'saving' | 'saved' | 'paused' | 'error';

const EASE_OUT_EXPO: [number, number, number, number] = [0.16, 1, 0.3, 1];

function QuestionReorderItem({
  question,
  className,
  onFocusCapture,
  onBlurCapture,
  children,
}: {
  question: Question;
  className: string;
  onFocusCapture: () => void;
  onBlurCapture: (e: ReactFocusEvent<HTMLLIElement>) => void;
  children: (startDrag: (e: ReactPointerEvent<HTMLButtonElement>) => void) => ReactNode;
}) {
  const dragControls = useDragControls();
  return (
    <Reorder.Item
      as="li"
      value={question}
      dragListener={false}
      dragControls={dragControls}
      initial={{ opacity: 0 }}
      animate={{ opacity: 1 }}
      exit={{ opacity: 0 }}
      transition={{ duration: 0.24, ease: EASE_OUT_EXPO }}
      whileDrag={{
        scale: 1.01,
        zIndex: 20,
        boxShadow: '0 20px 36px -12px rgba(15, 23, 42, 0.22)',
      }}
      onFocusCapture={onFocusCapture}
      onBlurCapture={onBlurCapture}
      className={className}
    >
      {children((e) => dragControls.start(e))}
    </Reorder.Item>
  );
}

const QUESTION_TYPE_GROUPS: {
  group: string;
  items: { type: CanonicalQuestionType; label: string }[];
}[] = [
  {
    group: '連絡先・テキスト入力系',
    items: [
      { type: 'full_name', label: '氏名' },
      { type: 'email', label: 'メールアドレス' },
      { type: 'short_text', label: '記述式' },
      { type: 'paragraph', label: '段落' },
    ],
  },
  {
    group: '選択肢系',
    items: [
      { type: 'radio', label: 'ラジオボタン' },
      { type: 'checkbox', label: 'チェックボックス' },
      { type: 'dropdown', label: 'プルダウン' },
    ],
  },
  {
    group: 'スケール・評価系',
    items: [
      { type: 'linear_scale', label: '均等目盛' },
      { type: 'icon_rating', label: '評価' },
    ],
  },
  {
    group: '表（グリッド）系',
    items: [
      { type: 'choice_grid', label: '選択式（グリッド）' },
      { type: 'checkbox_grid', label: 'チェックボックス（グリッド）' },
    ],
  },
  {
    group: '日時・ファイル・署名系',
    items: [
      { type: 'date', label: '日付' },
      { type: 'time', label: '時刻' },
      { type: 'file_upload', label: 'ファイルアップロード' },
      { type: 'signature', label: '電子署名' },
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

function InlineQuestionTypePicker({
  heading,
  onSelect,
  onClose,
}: {
  heading: string;
  onSelect: (type: CanonicalQuestionType) => void;
  onClose: () => void;
}) {
  return (
    <div
      role="dialog"
      aria-label={heading}
      className="relative w-full max-w-full min-w-0 mt-2.5 bg-white rounded-[3px] border border-[#9FB0A8] p-4 space-y-3 text-left"
    >
      <div className="flex items-center justify-between gap-2 pb-2 border-b border-[#BCC6C2]">
        <span className="text-[12px] font-bold text-[#222222] min-w-0 break-words">{heading}</span>
        <button
          type="button"
          onClick={onClose}
          className="h-8 px-2.5 inline-flex items-center justify-center rounded-[3px] border border-[#8B9793] bg-white text-[12px] font-bold text-[#222222] hover:bg-[#ECEFEE] cursor-pointer shrink-0 whitespace-nowrap"
        >
          閉じる
        </button>
      </div>
      <div className="grid grid-cols-1 sm:grid-cols-2 md:grid-cols-3 gap-3">
        {QUESTION_TYPE_GROUPS.map((grp) => (
          <div key={grp.group} className="space-y-1.5 min-w-0">
            <div className="text-[11px] font-bold text-[#333333] border-b border-[#D9DEDC] pb-0.5 truncate" title={grp.group}>
              {grp.group}
            </div>
            <div className="grid grid-cols-1 gap-1">
              {grp.items.map((item) => (
                <button
                  key={item.type}
                  type="button"
                  onClick={() => onSelect(item.type)}
                  className="min-h-8 px-2.5 py-1 flex items-center rounded-[3px] bg-white hover:bg-[var(--brand-tint)] border border-[#BCC6C2] hover:border-[var(--brand)] text-left text-[12px] font-bold text-[#222222] hover:text-[var(--brand)] cursor-pointer min-w-0"
                >
                  <span className="truncate">{item.label}</span>
                </button>
              ))}
            </div>
          </div>
        ))}
      </div>
    </div>
  );
}

function createEmptyQuestion(
  type: CanonicalQuestionType = 'radio',
  sectionId = 'sec_1'
): Question {
  const id = `q_${generateRandomSlug(6)}`;
  const base = { id, sectionId, type, label: '', required: true };

  switch (type) {
    case 'full_name':
      return { ...base, required: true, label: '氏名', placeholder: '例: 山田 太郎' };
    case 'email':
      return { ...base, required: true, label: 'メールアドレス', placeholder: 'name@example.com' };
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
      return { ...base, allowedFileTypes: ['any'], maxFiles: 5, maxFileSizeMb: 25 };
    case 'signature':
      return { ...base, required: true, label: '電子署名', signatureMode: 'both' };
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
  formMode: SurveyFormMode;
  themeColor?: string | null;
  status: SurveyStatus;
  closesAt: string | null;
  sections: SurveySection[];
  questions: Question[];
  notification: SurveyNotificationConfig;
  payment: SurveyPaymentConfig;
  security: SurveySecurityConfig;
  referenceFiles?: SurveyReferenceFile[];
}): string {
  return JSON.stringify({
    ...params,
    themeColor: normalizeThemeColor(params.themeColor),
    referenceFiles: validateSurveyReferenceFiles(params.referenceFiles).referenceFiles,
  });
}

function describeFocusedField(field: string | null, questions: Question[]): string | null {
  if (!field) return null;
  if (field === 'survey-title') return 'タイトル';
  if (field === 'survey-desc') return '案内文';
  if (field === 'survey-slug') return 'URL設定';
  if (field === 'survey-notify') return 'メール設定';
  if (field.startsWith('q:')) {
    const qId = field.slice(2);
    const idx = questions.findIndex((q) => q.id === qId);
    return idx >= 0 ? `質問 ${idx + 1}` : '質問項目';
  }
  return null;
}

export function SurveyEditorPage({
  token,
  surveyId,
  initialFormMode,
  realtimeCollab = true,
  storageWarning = null,
  currentUser,
  onNavigate,
  onSurveyCreated,
  onAuthExpired,
}: SurveyEditorPageProps) {
  const isInitialEdit = Boolean(surveyId);
  const resolvedInitialFormMode: SurveyFormMode = initialFormMode === 'payment_only' ? 'payment_only' : 'survey';

  const initialNewDraft = useMemo(
    () => (isInitialEdit ? null : readLocalEditorDraft(null)),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    []
  );
  const hasRestoredNewDraft = Boolean(
    initialNewDraft &&
      (initialNewDraft.formMode ?? 'survey') === resolvedInitialFormMode &&
      (initialNewDraft.title.trim() ||
        initialNewDraft.description.trim() ||
        initialNewDraft.questions.length > 0)
  );

  const [loading, setLoading] = useState(isInitialEdit);
  const [loadError, setLoadError] = useState<string | null>(null);

  const [internalId, setInternalId] = useState<string | null>(surveyId ?? null);
  const internalIdRef = useRef<string | null>(surveyId ?? null);
  const [formMode, setFormMode] = useState<SurveyFormMode>(() =>
    hasRestoredNewDraft
      ? initialNewDraft!.formMode === 'payment_only'
        ? 'payment_only'
        : 'survey'
      : resolvedInitialFormMode
  );
  const [themeColor, setThemeColor] = useState<string | null>(() =>
    hasRestoredNewDraft ? normalizeThemeColor(initialNewDraft!.themeColor) : null
  );
  const [themeColorHexInput, setThemeColorHexInput] = useState<string>(() =>
    hasRestoredNewDraft
      ? normalizeThemeColor(initialNewDraft!.themeColor) ?? DEFAULT_THEME_COLOR
      : DEFAULT_THEME_COLOR
  );
  const [title, setTitle] = useState(() => (hasRestoredNewDraft ? initialNewDraft!.title : ''));
  const [description, setDescription] = useState(() =>
    hasRestoredNewDraft ? initialNewDraft!.description : ''
  );
  const [slug, setSlug] = useState(() =>
    isInitialEdit
      ? ''
      : hasRestoredNewDraft && initialNewDraft!.slug
        ? initialNewDraft!.slug
        : generateRandomSlug(8)
  );
  const [status, setStatus] = useState<SurveyStatus>(() =>
    hasRestoredNewDraft ? initialNewDraft!.status : 'draft'
  );
  const [closesAtLocal, setClosesAtLocal] = useState(() =>
    hasRestoredNewDraft ? initialNewDraft!.closesAtLocal : ''
  );
  const [sections, setSections] = useState<SurveySection[]>(() =>
    hasRestoredNewDraft ? initialNewDraft!.sections : [{ id: 'sec_1', title: 'セクション 1' }]
  );
  const [questions, setQuestions] = useState<Question[]>(() =>
    hasRestoredNewDraft ? initialNewDraft!.questions : []
  );
  const [notifyEnabled, setNotifyEnabled] = useState(() =>
    hasRestoredNewDraft ? initialNewDraft!.notifyEnabled : true
  );
  const [notifyRecipientsText, setNotifyRecipientsText] = useState(() =>
    hasRestoredNewDraft ? initialNewDraft!.notifyRecipientsText : ''
  );
  const [sendRespondentCopy, setSendRespondentCopy] = useState(() =>
    hasRestoredNewDraft ? initialNewDraft!.sendRespondentCopy : false
  );
  const [notifyEmailFormat, setNotifyEmailFormat] = useState<SurveyNotificationEmailFormat>(() =>
    hasRestoredNewDraft && initialNewDraft!.notifyEmailFormat
      ? initialNewDraft!.notifyEmailFormat
      : 'default'
  );
  const [payment, setPayment] = useState<SurveyPaymentConfig>(() =>
    hasRestoredNewDraft && initialNewDraft?.payment
      ? normalizePaymentConfig(initialNewDraft.payment)
      : {
          ...DEFAULT_PAYMENT_CONFIG,
          enabled: resolvedInitialFormMode === 'payment_only',
          itemName: resolvedInitialFormMode === 'payment_only' ? 'ご利用料金' : '',
        }
  );
  const [security, setSecurity] = useState<SurveySecurityConfig>(() =>
    hasRestoredNewDraft && initialNewDraft?.security
      ? normalizeSecurityConfig(initialNewDraft.security)
      : { ...DEFAULT_SECURITY_CONFIG }
  );
  const [referenceFiles, setReferenceFiles] = useState<SurveyReferenceFile[]>(() =>
    hasRestoredNewDraft && Array.isArray(initialNewDraft?.referenceFiles)
      ? validateSurveyReferenceFiles(initialNewDraft.referenceFiles).referenceFiles
      : []
  );
  const [refUploading, setRefUploading] = useState(false);
  const [refUploadProgress, setRefUploadProgress] = useState(0);
  const [refUploadError, setRefUploadError] = useState<string | null>(null);
  const [openingRefId, setOpeningRefId] = useState<string | null>(null);
  const [editingSigFileId, setEditingSigFileId] = useState<string | null>(null);
  const [sealSettingsCache, setSealSettingsCache] = useState<DocumentSealSettingsView | null>(null);
  const refFileInputRef = useRef<HTMLInputElement | null>(null);

  const isEditing = Boolean(internalId);

  const [publishedStatus, setPublishedStatus] = useState<SurveyStatus>('draft');
  const [publishedSlug, setPublishedSlug] = useState<string>('');
  const [publishedAt, setPublishedAt] = useState<string | null>(null);
  const [hasUnpublishedChanges, setHasUnpublishedChanges] = useState<boolean>(false);
  const [publishing, setPublishing] = useState(false);
  const [discarding, setDiscarding] = useState(false);
  const [confirmDiscardOpen, setConfirmDiscardOpen] = useState(false);
  const [qrModalOpen, setQrModalOpen] = useState(false);
  const [previewOpen, setPreviewOpen] = useState(false);
  const [mobileSection, setMobileSection] = useState<'questions' | 'settings'>('questions');

  const [slugCheck, setSlugCheck] = useState<SlugCheckResult | null>(null);
  const [slugCheckError, setSlugCheckError] = useState(false);
  const [checkingSlug, setCheckingSlug] = useState(false);

  const [saveError, setSaveError] = useState<string | null>(null);
  const [fieldErrors, setFieldErrors] = useState<Record<string, string>>({});
  const [autoSaveStatus, setAutoSaveStatus] = useState<AutoSaveStatus>('idle');
  const autoSaveStatusRef = useRef<AutoSaveStatus>('idle');
  autoSaveStatusRef.current = autoSaveStatus;
  const [autoSaveNote, setAutoSaveNote] = useState<string | null>(null);
  const [lastSavedAt, setLastSavedAt] = useState<string | null>(null);
  const [draftRestoredNotice, setDraftRestoredNotice] = useState<string | null>(() =>
    hasRestoredNewDraft ? '前回の未保存の編集内容を復元しました。' : null
  );

  // Inline insert between questions
  const [inlineInsertAt, setInlineInsertAt] = useState<number | null>(null);
  const [canEditSurvey, setCanEditSurvey] = useState(true);
  const [canViewResultsSurvey, setCanViewResultsSurvey] = useState(true);

  // Sharing & real-time WebSocket collaboration state
  const [shareOpen, setShareOpen] = useState(false);
  const [sharePromptPending, setSharePromptPending] = useState(false);
  const [presence, setPresence] = useState<CollaboratorPresence[]>([]);
  const [myCollabClientId, setMyCollabClientId] = useState<string | null>(null);
  const myCollabClientIdRef = useRef<string | null>(null);
  const httpClientIdRef = useRef<string>(
    `http_${typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function' ? crypto.randomUUID() : Math.random().toString(36).slice(2, 10)}`
  );
  const focusedFieldRef = useRef<string | null>(null);
  const [collabConnected, setCollabConnected] = useState(false);
  const [collabBanner, setCollabBanner] = useState<string | null>(null);

  const saveErrorBannerRef = useRef<HTMLDivElement | null>(null);
  const initializedRef = useRef<boolean>(!isInitialEdit);
  const initialLoadedSlugRef = useRef<string | null>(null);
  const serverBaseStateRef = useRef<LocalEditorDraft | null>(null);
  const serverUpdatedAtRef = useRef<string | null>(null);
  const lastSavedSnapshotRef = useRef<string>('');
  const lastBroadcastSnapshotRef = useRef<string>('');
  const lastSavedAtRef = useRef<string | null>(null);
  const pendingValidPayloadRef = useRef<{
    payload: {
      title: string;
      description: string;
      slug: string;
      formMode: SurveyFormMode;
      themeColor: string | null;
      status: SurveyStatus;
      closesAt: string | null;
      sections: SurveySection[];
      questions: Question[];
      notification: SurveyNotificationConfig;
      payment: SurveyPaymentConfig;
      security: SurveySecurityConfig;
      referenceFiles: SurveyReferenceFile[];
    };
    snapshotKey: string;
  } | null>(null);
  const inFlightSaveRef = useRef<Promise<boolean> | null>(null);
  const autoSaveTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const wsPatchTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const wsRef = useRef<WebSocket | null>(null);
  const mountedRef = useRef<boolean>(true);

  // Undo / Redo (戻る・進む) history stack
  type EditorHistorySnapshot = {
    key: string;
    title: string;
    description: string;
    slug: string;
    formMode: SurveyFormMode;
    themeColor: string | null;
    status: SurveyStatus;
    closesAtLocal: string;
    sections: SurveySection[];
    questions: Question[];
    notifyEnabled: boolean;
    notifyRecipientsText: string;
    sendRespondentCopy: boolean;
    notifyEmailFormat: SurveyNotificationEmailFormat;
    payment: SurveyPaymentConfig;
    security: SurveySecurityConfig;
  };
  const historyPastRef = useRef<EditorHistorySnapshot[]>([]);
  const historyFutureRef = useRef<EditorHistorySnapshot[]>([]);
  const lastCommittedHistoryRef = useRef<EditorHistorySnapshot | null>(null);
  const historyTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const suppressHistoryRef = useRef<boolean>(false);
  const [historyCounts, setHistoryCounts] = useState({ canUndo: false, canRedo: false });

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      if (autoSaveTimerRef.current) clearTimeout(autoSaveTimerRef.current);
      if (wsPatchTimerRef.current) clearTimeout(wsPatchTimerRef.current);
      if (historyTimerRef.current) clearTimeout(historyTimerRef.current);
      if (wsRef.current) {
        wsRef.current.close();
        wsRef.current = null;
      }
    };
  }, []);

  // Close inline add-question palette on Escape or outside click
  useEffect(() => {
    if (inlineInsertAt === null) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setInlineInsertAt(null);
      }
    };
    const onPointerDown = (e: PointerEvent) => {
      const target = e.target as HTMLElement | null;
      if (target?.closest('[data-inline-insert-area="true"]')) {
        return;
      }
      setInlineInsertAt(null);
    };
    window.addEventListener('keydown', onKeyDown);
    window.addEventListener('pointerdown', onPointerDown);
    return () => {
      window.removeEventListener('keydown', onKeyDown);
      window.removeEventListener('pointerdown', onPointerDown);
    };
  }, [inlineInsertAt]);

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
        setCanEditSurvey(s.myPermissions?.canEdit ?? true);
        setCanViewResultsSurvey(s.myPermissions?.canViewResults ?? true);
        setPublishedStatus(s.publishedStatus ?? s.status);
        setPublishedSlug(s.publishedSlug ?? s.slug);
        setPublishedAt(s.publishedAt ?? null);
        setHasUnpublishedChanges(Boolean(s.hasUnpublishedChanges));
        internalIdRef.current = s.id;
        initialLoadedSlugRef.current = s.slug;
        serverUpdatedAtRef.current = s.updatedAt ?? null;
        setInternalId(s.id);
        const localClose = toDatetimeLocalValue(s.closesAt);
        const loadedSections =
          s.sections && s.sections.length > 0
            ? s.sections
            : [{ id: 'sec_1', title: 'セクション 1' }];
        const loadedQuestions = s.questions.map((q) => ({
          ...q,
          type: toCanonicalType(q.type),
          sectionId: q.sectionId || loadedSections[0].id,
        }));
        const loadedNotifyEnabled = s.notification ? s.notification.enabled !== false : true;
        const loadedNotifyEmails = s.notification?.recipientEmails ?? [];
        const loadedSendCopy = Boolean(s.notification?.sendRespondentCopy);
        const loadedEmailFormat: SurveyNotificationEmailFormat =
          s.notification?.emailFormat === 'html' || s.notification?.emailFormat === 'plain'
            ? s.notification.emailFormat
            : 'default';
        const loadedPayment = normalizePaymentConfig(s.payment);
        const loadedSecurity = normalizeSecurityConfig(s.security);
        const loadedReferenceFiles = validateSurveyReferenceFiles(s.referenceFiles).referenceFiles;
        const loadedFormMode: SurveyFormMode = s.formMode === 'payment_only' ? 'payment_only' : 'survey';
        const loadedThemeColor = normalizeThemeColor(s.themeColor);

        const serverState: LocalEditorDraft = {
          savedAtMs: s.updatedAt ? new Date(s.updatedAt).getTime() : 0,
          baseUpdatedAt: s.updatedAt ?? null,
          title: s.title,
          description: s.description,
          slug: s.slug,
          formMode: loadedFormMode,
          themeColor: loadedThemeColor,
          status: s.status,
          closesAtLocal: localClose,
          sections: loadedSections,
          questions: loadedQuestions,
          notifyEnabled: loadedNotifyEnabled,
          notifyRecipientsText: loadedNotifyEmails.join(', '),
          sendRespondentCopy: loadedSendCopy,
          notifyEmailFormat: loadedEmailFormat,
          payment: loadedPayment,
          security: loadedSecurity,
          referenceFiles: loadedReferenceFiles,
        };
        serverBaseStateRef.current = serverState;

        const closesAtIso = localClose ? new Date(localClose).toISOString() : null;
        const initialSnap = createPayloadSnapshotKey({
          title: s.title.trim(),
          description: s.description.trim(),
          slug: s.slug,
          formMode: loadedFormMode,
          themeColor: loadedThemeColor,
          status: s.status,
          closesAt: closesAtIso,
          sections: loadedSections,
          questions: loadedQuestions,
          notification: {
            enabled: loadedNotifyEnabled,
            recipientEmails: loadedNotifyEmails,
            sendRespondentCopy: loadedSendCopy,
            emailFormat: loadedEmailFormat,
          },
          payment: loadedPayment,
          security: loadedSecurity,
          referenceFiles: loadedReferenceFiles,
        });
        lastSavedSnapshotRef.current = initialSnap;
        lastBroadcastSnapshotRef.current = initialSnap;

        const localDraft = readLocalEditorDraft(s.id);
        const serverUpdatedMs = s.updatedAt ? new Date(s.updatedAt).getTime() : 0;
        const draftIsNewer =
          localDraft &&
          (localDraft.baseUpdatedAt === s.updatedAt || localDraft.savedAtMs >= serverUpdatedMs);

        if (draftIsNewer && localDraft) {
          const restoredColor = normalizeThemeColor(localDraft.themeColor);
          setTitle(localDraft.title);
          setDescription(localDraft.description);
          setSlug(localDraft.slug || s.slug);
          setFormMode(localDraft.formMode === 'payment_only' ? 'payment_only' : 'survey');
          setThemeColor(restoredColor);
          setThemeColorHexInput(restoredColor ?? DEFAULT_THEME_COLOR);
          setStatus(localDraft.status);
          setClosesAtLocal(localDraft.closesAtLocal);
          setSections(localDraft.sections);
          setQuestions(
            localDraft.questions.map((q) => ({
              ...q,
              type: toCanonicalType(q.type),
              sectionId: q.sectionId || localDraft.sections[0]?.id || 'sec_1',
            }))
          );
          setNotifyEnabled(localDraft.notifyEnabled);
          setNotifyRecipientsText(localDraft.notifyRecipientsText);
          setSendRespondentCopy(localDraft.sendRespondentCopy);
          setNotifyEmailFormat(localDraft.notifyEmailFormat ?? 'default');
          setPayment(normalizePaymentConfig(localDraft.payment));
          setSecurity(normalizeSecurityConfig(localDraft.security));
          setReferenceFiles(
            validateSurveyReferenceFiles(localDraft.referenceFiles ?? loadedReferenceFiles)
              .referenceFiles
          );
          setHasUnpublishedChanges(true);
          setDraftRestoredNotice('前回未保存のまま中断された編集内容を復元しました。');
        } else {
          if (localDraft) clearLocalEditorDraft(s.id);
          setTitle(s.title);
          setDescription(s.description);
          setSlug(s.slug);
          setFormMode(loadedFormMode);
          setThemeColor(loadedThemeColor);
          setThemeColorHexInput(loadedThemeColor ?? DEFAULT_THEME_COLOR);
          setStatus(s.status);
          setClosesAtLocal(localClose);
          setSections(loadedSections);
          setQuestions(loadedQuestions);
          setNotifyEnabled(loadedNotifyEnabled);
          setNotifyRecipientsText(loadedNotifyEmails.join(', '));
          setSendRespondentCopy(loadedSendCopy);
          setNotifyEmailFormat(loadedEmailFormat);
          setPayment(loadedPayment);
          setSecurity(loadedSecurity);
          setReferenceFiles(loadedReferenceFiles);
          setDraftRestoredNotice(null);
        }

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

  // Helper to apply incoming WebSocket snapshot/patch safely without echo loops
  const applyRemoteCollabState = useCallback(
    (incoming: {
      title?: string;
      description?: string;
      slug?: string;
      formMode?: SurveyFormMode;
      themeColor?: string | null;
      status?: SurveyStatus;
      closesAt?: string | null;
      sections?: SurveySection[];
      questions?: Question[];
      notification?: SurveyNotificationConfig;
      payment?: SurveyPaymentConfig;
      security?: SurveySecurityConfig;
      referenceFiles?: SurveyReferenceFile[];
    }) => {
      const nextTitle = typeof incoming.title === 'string' ? incoming.title : title;
      const nextDesc = typeof incoming.description === 'string' ? incoming.description : description;
      const nextSlug = typeof incoming.slug === 'string' ? incoming.slug : slug;
      const nextFormMode: SurveyFormMode =
        incoming.formMode === 'payment_only' || incoming.formMode === 'survey'
          ? incoming.formMode
          : formMode;
      const nextThemeColor =
        incoming.themeColor !== undefined ? normalizeThemeColor(incoming.themeColor) : themeColor;
      const nextStatus = incoming.status ?? status;
      const nextClosesAtLocal =
        incoming.closesAt !== undefined ? toDatetimeLocalValue(incoming.closesAt) : closesAtLocal;
      const nextSections =
        Array.isArray(incoming.sections) && incoming.sections.length > 0
          ? incoming.sections
          : sections;
      const nextQuestions = Array.isArray(incoming.questions)
        ? incoming.questions.map((q) => ({
            ...q,
            type: toCanonicalType(q.type),
            sectionId: q.sectionId || nextSections[0]?.id || 'sec_1',
          }))
        : questions;
      const nextNotifyEnabled = incoming.notification
        ? incoming.notification.enabled !== false
        : notifyEnabled;
      const nextNotifyEmails = incoming.notification?.recipientEmails
        ? incoming.notification.recipientEmails
        : parseRecipientEmailList(notifyRecipientsText).emails;
      const nextSendCopy =
        incoming.notification && typeof incoming.notification.sendRespondentCopy === 'boolean'
          ? incoming.notification.sendRespondentCopy
          : sendRespondentCopy;
      const nextEmailFormat: SurveyNotificationEmailFormat =
        incoming.notification &&
        (incoming.notification.emailFormat === 'html' ||
          incoming.notification.emailFormat === 'plain' ||
          incoming.notification.emailFormat === 'default')
          ? incoming.notification.emailFormat
          : notifyEmailFormat;
      const nextPayment = incoming.payment ? normalizePaymentConfig(incoming.payment) : payment;
      const nextSecurity = incoming.security ? normalizeSecurityConfig(incoming.security) : security;
      const nextReferenceFiles = Array.isArray(incoming.referenceFiles)
        ? validateSurveyReferenceFiles(incoming.referenceFiles).referenceFiles
        : referenceFiles;

      const closesAtIso = nextClosesAtLocal ? new Date(nextClosesAtLocal).toISOString() : null;
      const mergedSnap = createPayloadSnapshotKey({
        title: nextTitle.trim(),
        description: nextDesc.trim(),
        slug: normalizeSlug(nextSlug) || nextSlug.trim().toLowerCase(),
        formMode: nextFormMode,
        themeColor: nextThemeColor,
        status: nextStatus,
        closesAt: closesAtIso,
        sections: nextSections,
        questions: nextQuestions,
        notification: {
          enabled: nextNotifyEnabled,
          recipientEmails: nextNotifyEmails,
          sendRespondentCopy: nextSendCopy,
          emailFormat: nextEmailFormat,
        },
        payment: nextPayment,
        security: nextSecurity,
        referenceFiles: nextReferenceFiles,
      });

      lastBroadcastSnapshotRef.current = mergedSnap;
      lastSavedSnapshotRef.current = mergedSnap;

      if (typeof incoming.title === 'string') setTitle(incoming.title);
      if (typeof incoming.description === 'string') setDescription(incoming.description);
      if (typeof incoming.slug === 'string') setSlug(incoming.slug);
      if (incoming.formMode === 'payment_only' || incoming.formMode === 'survey') {
        setFormMode(incoming.formMode);
      }
      if (incoming.themeColor !== undefined) {
        setThemeColor(nextThemeColor);
        setThemeColorHexInput(nextThemeColor ?? DEFAULT_THEME_COLOR);
      }
      if (incoming.status) setStatus(incoming.status);
      if (incoming.closesAt !== undefined) setClosesAtLocal(nextClosesAtLocal);
      if (Array.isArray(incoming.sections)) setSections(nextSections);
      if (Array.isArray(incoming.questions)) setQuestions(nextQuestions);
      if (incoming.notification) {
        setNotifyEnabled(nextNotifyEnabled);
        setNotifyRecipientsText(nextNotifyEmails.join(', '));
        setSendRespondentCopy(nextSendCopy);
        setNotifyEmailFormat(nextEmailFormat);
      }
      if (incoming.payment) setPayment(nextPayment);
      if (incoming.security) setSecurity(nextSecurity);
      if (Array.isArray(incoming.referenceFiles)) setReferenceFiles(nextReferenceFiles);
      const incomingSurvey = incoming as Partial<Survey>;
      if (typeof incomingSurvey.hasUnpublishedChanges === 'boolean') {
        setHasUnpublishedChanges(incomingSurvey.hasUnpublishedChanges);
      } else {
        setHasUnpublishedChanges(true);
      }
      if (incomingSurvey.publishedStatus) {
        setPublishedStatus(incomingSurvey.publishedStatus);
      }
      if (incomingSurvey.publishedSlug) {
        setPublishedSlug(incomingSurvey.publishedSlug);
      }
      if (incomingSurvey.publishedAt !== undefined) {
        setPublishedAt(incomingSurvey.publishedAt ?? null);
      }
    },
    [
      title,
      description,
      slug,
      formMode,
      themeColor,
      status,
      closesAtLocal,
      sections,
      questions,
      notifyEnabled,
      notifyRecipientsText,
      sendRespondentCopy,
      notifyEmailFormat,
      payment,
      security,
      referenceFiles,
    ]
  );

  const applyRemoteRef = useRef(applyRemoteCollabState);
  applyRemoteRef.current = applyRemoteCollabState;

  // Real WebSocket collaborative editing connection (or clean REST polling on Vercel serverless)
  useEffect(() => {
    if (!internalId || loading) return;
    if (typeof window === 'undefined') return;

    if (!realtimeCollab || typeof WebSocket === 'undefined') {
      let active = true;
      const timer = setInterval(() => {
        if (!active || document.visibilityState !== 'visible') return;
        if (!initializedRef.current || inFlightSaveRef.current) return;
        if (autoSaveStatusRef.current === 'pending' || autoSaveStatusRef.current === 'saving') return;
        api
          .getAdminSurvey(token, internalId)
          .then((res) => {
            if (!active || inFlightSaveRef.current) return;
            if (autoSaveStatusRef.current === 'pending' || autoSaveStatusRef.current === 'saving') return;
            const s = res.survey;
            const localClose = toDatetimeLocalValue(s.closesAt);
            const closesAtIso = localClose ? new Date(localClose).toISOString() : null;
            const remoteSections =
              s.sections && s.sections.length > 0
                ? s.sections
                : [{ id: 'sec_1', title: 'セクション 1' }];
            const remoteQuestions = s.questions.map((q) => ({
              ...q,
              type: toCanonicalType(q.type),
              sectionId: q.sectionId || remoteSections[0].id,
            }));
            const remoteSnap = createPayloadSnapshotKey({
              title: s.title.trim(),
              description: s.description.trim(),
              slug: s.slug,
              formMode: s.formMode === 'payment_only' ? 'payment_only' : 'survey',
              themeColor: normalizeThemeColor(s.themeColor),
              status: s.status,
              closesAt: closesAtIso,
              sections: remoteSections,
              questions: remoteQuestions,
              notification: {
                enabled: s.notification ? s.notification.enabled !== false : true,
                recipientEmails: s.notification?.recipientEmails ?? [],
                sendRespondentCopy: Boolean(s.notification?.sendRespondentCopy),
                emailFormat:
                  s.notification?.emailFormat === 'html' || s.notification?.emailFormat === 'plain'
                    ? s.notification.emailFormat
                    : 'default',
              },
              payment: normalizePaymentConfig(s.payment),
              security: normalizeSecurityConfig(s.security),
              referenceFiles: validateSurveyReferenceFiles(s.referenceFiles).referenceFiles,
            });
            if (remoteSnap !== lastSavedSnapshotRef.current) {
              applyRemoteRef.current(s);
              setCollabBanner('最新の保存内容を同期しました');
              setTimeout(() => {
                if (mountedRef.current) setCollabBanner(null);
              }, 2400);
            }
          })
          .catch(() => undefined);
      }, 10000);
      return () => {
        active = false;
        clearInterval(timer);
      };
    }

    let stopped = false;
    let reconnectTimer: ReturnType<typeof setTimeout> | null = null;
    let failedAttempts = 0;

    const connectWs = () => {
      if (stopped) return;
      const wsProto = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
      const wsUrl = `${wsProto}//${window.location.host}/ws/surveys?surveyId=${encodeURIComponent(internalId)}`;
      const ws = new WebSocket(wsUrl);
      wsRef.current = ws;
      let reachedInit = false;

      ws.addEventListener('open', () => {
        ws.send(JSON.stringify({ type: 'auth', token: token || '' }));
      });

      ws.addEventListener('message', (event) => {
        let msg: Record<string, unknown>;
        try {
          msg = JSON.parse(String(event.data)) as Record<string, unknown>;
        } catch {
          return;
        }

        if (msg.type === 'init') {
          reachedInit = true;
          failedAttempts = 0;
          const cid = typeof msg.clientId === 'string' ? msg.clientId : null;
          myCollabClientIdRef.current = cid;
          setMyCollabClientId(cid);
          setCollabConnected(true);
          if (Array.isArray(msg.presence)) {
            setPresence(msg.presence as CollaboratorPresence[]);
          }
          const version = typeof msg.version === 'number' ? msg.version : 1;
          const roomPresenceCount = Array.isArray(msg.presence) ? msg.presence.length : 1;
          if (
            msg.state &&
            typeof msg.state === 'object' &&
            (roomPresenceCount > 1 || version > 1)
          ) {
            applyRemoteRef.current(msg.state as Record<string, unknown>);
          }
          return;
        }

        if (msg.type === 'presence:update' && Array.isArray(msg.presence)) {
          setPresence(msg.presence as CollaboratorPresence[]);
          return;
        }

        if (msg.type === 'survey:patched' && msg.patch && typeof msg.patch === 'object') {
          applyRemoteRef.current(msg.patch as Record<string, unknown>);
          const actor =
            msg.actor && typeof msg.actor === 'object'
              ? (msg.actor as { displayName?: string; email?: string })
              : null;
          const actorName = actor?.displayName || actor?.email || '共同編集者';
          const savedClock = formatClock();
          lastSavedAtRef.current = savedClock;
          setLastSavedAt(savedClock);
          setAutoSaveStatus('saved');
          setCollabBanner(`${actorName} さんの変更をリアルタイム反映しました`);
          setTimeout(() => {
            if (mountedRef.current) setCollabBanner(null);
          }, 2600);
          return;
        }

        if (msg.type === 'survey:ack') {
          const savedClock = formatClock();
          lastSavedAtRef.current = savedClock;
          setLastSavedAt(savedClock);
          return;
        }

        if (msg.type === 'collaborators:updated') {
          setCollabBanner('共有メンバー設定が更新されました');
          setTimeout(() => {
            if (mountedRef.current) setCollabBanner(null);
          }, 2600);
        }
      });

      ws.addEventListener('close', (ev) => {
        if (wsRef.current === ws) wsRef.current = null;
        setCollabConnected(false);
        if (stopped) return;
        // Stop retrying if unauthorized, forbidden, or repeatedly unable to handshake
        if (ev.code === 4401 || ev.code === 4403 || ev.code === 4404) {
          return;
        }
        if (!reachedInit) {
          failedAttempts += 1;
          if (failedAttempts >= 3) return;
        }
        const delayMs = Math.min(8000, 1000 * Math.pow(1.6, failedAttempts));
        reconnectTimer = setTimeout(connectWs, delayMs);
      });

      ws.addEventListener('error', () => {
        // close event will handle reconnect/cleanup
      });
    };

    connectWs();

    return () => {
      stopped = true;
      if (reconnectTimer) clearTimeout(reconnectTimer);
      setCollabConnected(false);
      setPresence([]);
      if (wsRef.current) {
        wsRef.current.close();
        wsRef.current = null;
      }
    };
  }, [internalId, loading, token, realtimeCollab]);

  const emitCollabFocus = useCallback(
    (focusedField: string | null) => {
      focusedFieldRef.current = focusedField;
      const ws = wsRef.current;
      if (ws && ws.readyState === WebSocket.OPEN) {
        ws.send(JSON.stringify({ type: 'presence:focus', focusedField }));
        return;
      }
      if (!internalId) return;
      const cid = myCollabClientIdRef.current || httpClientIdRef.current;
      myCollabClientIdRef.current = cid;
      api
        .heartbeatPresence(token, internalId, {
          clientId: cid,
          focusedField,
        })
        .then((res) => {
          if (!mountedRef.current) return;
          setMyCollabClientId(cid);
          setPresence(res.presence);
        })
        .catch(() => undefined);
    },
    [internalId, token]
  );

  // HTTP presence heartbeat fallback (active on Vercel serverless or when WebSocket is disconnected)
  useEffect(() => {
    if (!internalId || loading) return;
    if (realtimeCollab && collabConnected) return;

    let active = true;
    const cid = httpClientIdRef.current;
    myCollabClientIdRef.current = cid;
    setMyCollabClientId(cid);

    const sendHeartbeat = () => {
      if (!active) return;
      api
        .heartbeatPresence(token, internalId, {
          clientId: cid,
          focusedField: focusedFieldRef.current,
        })
        .then((res) => {
          if (!active || !mountedRef.current) return;
          setPresence(res.presence);
        })
        .catch(() => undefined);
    };

    sendHeartbeat();
    const timer = setInterval(() => {
      if (typeof document === 'undefined' || document.visibilityState === 'visible') {
        sendHeartbeat();
      }
    }, 8000);

    return () => {
      active = false;
      clearInterval(timer);
      api.leavePresence(token, internalId, cid).catch(() => undefined);
    };
  }, [internalId, loading, token, realtimeCollab, collabConnected]);

  // Broadcast local edits over WebSocket for simultaneous real-time co-editing
  useEffect(() => {
    if (!initializedRef.current || !internalId || !collabConnected) return;

    if (wsPatchTimerRef.current) {
      clearTimeout(wsPatchTimerRef.current);
      wsPatchTimerRef.current = null;
    }

    const parsedNotify = parseRecipientEmailList(notifyRecipientsText);
    const closesAtIso =
      closesAtLocal && !Number.isNaN(new Date(closesAtLocal).getTime())
        ? new Date(closesAtLocal).toISOString()
        : null;

    const notificationConfig: SurveyNotificationConfig = {
      enabled: notifyEnabled,
      recipientEmails: parsedNotify.emails,
      sendRespondentCopy,
      emailFormat: notifyEmailFormat,
    };

    const snapshotKey = createPayloadSnapshotKey({
      title: title.trim(),
      description: description.trim(),
      slug: normalizeSlug(slug) || slug.trim().toLowerCase(),
      formMode,
      themeColor,
      status,
      closesAt: closesAtIso,
      sections,
      questions,
      notification: notificationConfig,
      payment,
      security,
      referenceFiles,
    });

    if (snapshotKey === lastBroadcastSnapshotRef.current) {
      return;
    }

    wsPatchTimerRef.current = setTimeout(() => {
      wsPatchTimerRef.current = null;
      const ws = wsRef.current;
      if (!ws || ws.readyState !== WebSocket.OPEN) return;
      lastBroadcastSnapshotRef.current = snapshotKey;
      ws.send(
        JSON.stringify({
          type: 'survey:patch',
          patch: {
            title,
            description,
            slug,
            formMode,
            themeColor,
            status,
            closesAt: closesAtIso,
            sections,
            questions,
            notification: notificationConfig,
            payment,
            security,
            referenceFiles,
          },
        })
      );
    }, 120);

    return () => {
      if (wsPatchTimerRef.current) {
        clearTimeout(wsPatchTimerRef.current);
        wsPatchTimerRef.current = null;
      }
    };
  }, [
    internalId,
    collabConnected,
    title,
    description,
    slug,
    formMode,
    themeColor,
    status,
    closesAtLocal,
    sections,
    questions,
    notifyEnabled,
    notifyRecipientsText,
    sendRespondentCopy,
    notifyEmailFormat,
    payment,
    security,
    referenceFiles,
  ]);

  const otherCollaborators = useMemo(
    () => presence.filter((p) => p.clientId !== myCollabClientId),
    [presence, myCollabClientId]
  );

  const focusedCollaboratorByField = useMemo(() => {
    const map = new Map<string, CollaboratorPresence[]>();
    for (const p of otherCollaborators) {
      if (!p.focusedField) continue;
      const list = map.get(p.focusedField) ?? [];
      list.push(p);
      map.set(p.focusedField, list);
    }
    return map;
  }, [otherCollaborators]);

  useEffect(() => {
    if (!slug.trim()) {
      setSlugCheckError(false);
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
      setSlugCheckError(false);
      setSlugCheck({
        valid: false,
        available: false,
        normalized: localFmt.normalized,
        reason: localFmt.reason,
      });
      return;
    }

    if (internalId && initialLoadedSlugRef.current === localFmt.normalized) {
      setSlugCheckError(false);
      setSlugCheck({
        valid: true,
        available: true,
        normalized: localFmt.normalized,
      });
      return;
    }

    let cancelled = false;
    setCheckingSlug(true);
    setSlugCheckError(false);
    const timer = setTimeout(() => {
      api
        .checkSlugAvailability(token, slug, internalId ?? undefined)
        .then((res) => {
          if (!cancelled) {
            setSlugCheckError(false);
            setSlugCheck(res);
          }
        })
        .catch(() => {
          if (!cancelled) {
            setSlugCheckError(true);
            setSlugCheck(null);
          }
        })
        .finally(() => {
          if (!cancelled) setCheckingSlug(false);
        });
    }, 180);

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
          label: q.label.trim() ? q.label : fresh.label,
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

  const insertQuestionAt = (insertIndex: number, type: CanonicalQuestionType) => {
    if (!canEditSurvey) return;
    const clampedIdx = Math.max(0, Math.min(insertIndex, questions.length));
    const fallbackSection =
      questions[clampedIdx - 1]?.sectionId ||
      questions[clampedIdx]?.sectionId ||
      sections[sections.length - 1]?.id ||
      'sec_1';
    const nextQ = createEmptyQuestion(type, fallbackSection);
    setQuestions((prev) => {
      const next = [...prev];
      next.splice(clampedIdx, 0, nextQ);
      return next;
    });
    setInlineInsertAt(null);
    scrollToElement(`question-label-${nextQ.id}`, true);
  };

  const performSave = useCallback(
    async (
      payload: {
        title: string;
        description: string;
        slug: string;
        formMode: SurveyFormMode;
        themeColor: string | null;
        status: SurveyStatus;
        closesAt: string | null;
        sections: SurveySection[];
        questions: Question[];
        notification: SurveyNotificationConfig;
        payment: SurveyPaymentConfig;
        security: SurveySecurityConfig;
        referenceFiles: SurveyReferenceFile[];
      },
      snapshotKey: string,
      options: { isManual: boolean; keepalive?: boolean }
    ): Promise<boolean> => {
      if (inFlightSaveRef.current) {
        await inFlightSaveRef.current;
      }
      if (!options.isManual && lastSavedSnapshotRef.current === snapshotKey) {
        return true;
      }

      const task = (async () => {
        if (mountedRef.current) {
          setAutoSaveStatus('saving');
          setAutoSaveNote(null);
        }
        try {
          const targetId = internalIdRef.current;
          const reqOpts = options.keepalive ? { keepalive: true } : undefined;
          const res = targetId
            ? await api.updateSurvey(
                token,
                targetId,
                {
                  ...payload,
                  publish: false,
                  collabClientId: myCollabClientIdRef.current ?? undefined,
                },
                reqOpts
              )
            : await api.createSurvey(token, { ...payload, publish: false }, reqOpts);

          lastSavedSnapshotRef.current = snapshotKey;
          pendingValidPayloadRef.current = null;
          serverUpdatedAtRef.current = res.survey.updatedAt ?? new Date().toISOString();
          initialLoadedSlugRef.current = res.survey.slug;
          clearLocalEditorDraft(targetId);
          clearLocalEditorDraft(res.survey.id);
          clearLocalEditorDraft(null);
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
            setDraftRestoredNotice(null);
            setLastSavedAt(savedTime);
            setAutoSaveStatus('saved');
            setAutoSaveNote(null);
            setPublishedStatus(res.survey.publishedStatus ?? res.survey.status);
            setPublishedSlug(res.survey.publishedSlug ?? res.survey.slug);
            setPublishedAt(res.survey.publishedAt ?? null);
            setHasUnpublishedChanges(Boolean(res.survey.hasUnpublishedChanges));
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

  // Automatic debounced save + immediate localStorage draft backup whenever changes occur
  useEffect(() => {
    if (!initializedRef.current || !canEditSurvey) return;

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
      sendRespondentCopy,
      emailFormat: notifyEmailFormat,
    };

    const snapshotKey = createPayloadSnapshotKey({
      title: trimmedTitle,
      description: description.trim(),
      slug: fmt.normalized || normalizedSlug,
      formMode,
      themeColor,
      status,
      closesAt: closesAtIso,
      sections,
      questions,
      notification: notificationConfig,
      payment,
      security,
      referenceFiles,
    });

    if (snapshotKey === lastSavedSnapshotRef.current) {
      pendingValidPayloadRef.current = null;
      clearLocalEditorDraft(internalIdRef.current);
      setAutoSaveNote(null);
      setAutoSaveStatus(lastSavedAtRef.current ? 'saved' : 'idle');
      return;
    }

    // Persist an immediate local draft so reloading never wipes edits
    writeLocalEditorDraft(internalIdRef.current, {
      savedAtMs: Date.now(),
      baseUpdatedAt: serverUpdatedAtRef.current,
      title,
      description,
      slug,
      formMode,
      themeColor,
      status,
      closesAtLocal,
      sections,
      questions,
      notifyEnabled,
      notifyRecipientsText,
      sendRespondentCopy,
      notifyEmailFormat,
      payment,
      security,
      referenceFiles,
    });
    setHasUnpublishedChanges(true);

    if (!trimmedTitle) {
      pendingValidPayloadRef.current = null;
      setAutoSaveStatus('paused');
      setAutoSaveNote('タイトル入力で自動保存');
      return;
    }

    if (!fmt.valid) {
      pendingValidPayloadRef.current = null;
      setAutoSaveStatus('paused');
      setAutoSaveNote('有効なURLで自動保存');
      return;
    }

    if (
      !slugCheckError &&
      (checkingSlug || !slugCheck || slugCheck.normalized !== fmt.normalized)
    ) {
      setAutoSaveStatus('pending');
      setAutoSaveNote(null);
      return;
    }

    if (slugCheck && slugCheck.normalized === fmt.normalized && !slugCheck.available) {
      pendingValidPayloadRef.current = null;
      setAutoSaveStatus('paused');
      setAutoSaveNote('URLが重複しています');
      return;
    }

    if (!closesAtValid) {
      pendingValidPayloadRef.current = null;
      setAutoSaveStatus('paused');
      setAutoSaveNote('締め切り日時を確認してください');
      return;
    }

    if (parsedNotify.invalid.length > 0) {
      pendingValidPayloadRef.current = null;
      setAutoSaveStatus('paused');
      setAutoSaveNote('通知先メールアドレスを確認してください');
      return;
    }

    const paymentCheck = validateSurveyPayment(payment);
    if (!paymentCheck.valid || !paymentCheck.payment) {
      pendingValidPayloadRef.current = null;
      setAutoSaveStatus('paused');
      setAutoSaveNote('決済設定の入力を確認してください');
      return;
    }

    if (formMode === 'payment_only' && (!paymentCheck.payment.enabled || paymentCheck.payment.amount <= 0)) {
      pendingValidPayloadRef.current = null;
      setAutoSaveStatus('paused');
      setAutoSaveNote('決済金額と品目を設定すると自動保存');
      return;
    }

    for (let i = 0; i < questions.length; i++) {
      const q = questions[i];
      const cType = toCanonicalType(q.type);
      if (!q.label.trim()) {
        pendingValidPayloadRef.current = null;
        setAutoSaveStatus('paused');
        setAutoSaveNote(`質問 ${i + 1} を入力すると自動保存`);
        return;
      }
      if (cType === 'radio' || cType === 'checkbox' || cType === 'dropdown') {
        const validOpts = (q.options ?? []).map((o) => o.trim()).filter(Boolean);
        if (validOpts.length === 0) {
          pendingValidPayloadRef.current = null;
          setAutoSaveStatus('paused');
          setAutoSaveNote(`質問 ${i + 1} の選択肢を入力すると自動保存`);
          return;
        }
      }
      if (cType === 'choice_grid' || cType === 'checkbox_grid') {
        const validRows = (q.rows ?? []).map((r) => r.trim()).filter(Boolean);
        const validCols = (q.columns ?? []).map((c) => c.trim()).filter(Boolean);
        if (validRows.length === 0 || validCols.length === 0) {
          pendingValidPayloadRef.current = null;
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
      formMode,
      themeColor,
      status,
      closesAt: closesAtIso,
      sections,
      questions,
      notification: notificationConfig,
      payment: paymentCheck.payment,
      security,
      referenceFiles,
    };

    pendingValidPayloadRef.current = { payload, snapshotKey };
    setAutoSaveStatus('pending');
    setAutoSaveNote(null);

    autoSaveTimerRef.current = setTimeout(() => {
      autoSaveTimerRef.current = null;
      void performSave(payload, snapshotKey, { isManual: false });
    }, 350);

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
    formMode,
    themeColor,
    status,
    closesAtLocal,
    sections,
    questions,
    notifyEnabled,
    notifyRecipientsText,
    sendRespondentCopy,
    notifyEmailFormat,
    payment,
    security,
    referenceFiles,
    checkingSlug,
    slugCheck,
    slugCheckError,
    canEditSurvey,
    performSave,
  ]);

  // Flush any pending valid save using keepalive on page reload / close
  useEffect(() => {
    if (typeof window === 'undefined') return;
    const handlePageHide = () => {
      const pending = pendingValidPayloadRef.current;
      if (!pending || pending.snapshotKey === lastSavedSnapshotRef.current) return;
      if (autoSaveTimerRef.current) {
        clearTimeout(autoSaveTimerRef.current);
        autoSaveTimerRef.current = null;
      }
      void performSave(pending.payload, pending.snapshotKey, {
        isManual: false,
        keepalive: true,
      });
    };
    window.addEventListener('pagehide', handlePageHide);
    return () => window.removeEventListener('pagehide', handlePageHide);
  }, [performSave]);

  // Record undo/redo snapshots (debounced so typing groups naturally)
  useEffect(() => {
    if (loading || !canEditSurvey) return;
    const rawSnapshot = {
      title,
      description,
      slug,
      formMode,
      themeColor,
      status,
      closesAtLocal,
      sections,
      questions,
      notifyEnabled,
      notifyRecipientsText,
      sendRespondentCopy,
      notifyEmailFormat,
      payment,
      security,
    };
    const key = JSON.stringify(rawSnapshot);
    const snapshot: EditorHistorySnapshot = JSON.parse(key) as EditorHistorySnapshot;
    snapshot.key = key;

    if (suppressHistoryRef.current) {
      suppressHistoryRef.current = false;
      lastCommittedHistoryRef.current = snapshot;
      return;
    }

    if (!lastCommittedHistoryRef.current) {
      lastCommittedHistoryRef.current = snapshot;
      return;
    }

    if (lastCommittedHistoryRef.current.key === key) return;

    if (historyTimerRef.current) {
      clearTimeout(historyTimerRef.current);
    }
    historyTimerRef.current = setTimeout(() => {
      historyTimerRef.current = null;
      const prev = lastCommittedHistoryRef.current;
      if (!prev || prev.key === snapshot.key) return;
      historyPastRef.current.push(prev);
      if (historyPastRef.current.length > 50) {
        historyPastRef.current.shift();
      }
      historyFutureRef.current = [];
      lastCommittedHistoryRef.current = snapshot;
      setHistoryCounts({
        canUndo: historyPastRef.current.length > 0,
        canRedo: false,
      });
    }, 350);

    return () => {
      if (historyTimerRef.current) {
        clearTimeout(historyTimerRef.current);
        historyTimerRef.current = null;
      }
    };
  }, [
    loading,
    canEditSurvey,
    title,
    description,
    slug,
    formMode,
    themeColor,
    status,
    closesAtLocal,
    sections,
    questions,
    notifyEnabled,
    notifyRecipientsText,
    sendRespondentCopy,
    notifyEmailFormat,
    payment,
    security,
  ]);

  const applyHistorySnapshot = useCallback((snap: EditorHistorySnapshot) => {
    suppressHistoryRef.current = true;
    lastCommittedHistoryRef.current = snap;
    setTitle(snap.title);
    setDescription(snap.description);
    setSlug(snap.slug);
    setFormMode(snap.formMode);
    setThemeColor(snap.themeColor);
    setThemeColorHexInput(snap.themeColor ?? DEFAULT_THEME_COLOR);
    setStatus(snap.status);
    setClosesAtLocal(snap.closesAtLocal);
    setSections(snap.sections);
    setQuestions(snap.questions);
    setNotifyEnabled(snap.notifyEnabled);
    setNotifyRecipientsText(snap.notifyRecipientsText);
    setSendRespondentCopy(snap.sendRespondentCopy);
    setNotifyEmailFormat(snap.notifyEmailFormat);
    setPayment(snap.payment);
    setSecurity(snap.security);
  }, []);

  const handleUndo = useCallback(() => {
    if (!canEditSurvey || historyPastRef.current.length === 0) return;
    if (historyTimerRef.current) {
      clearTimeout(historyTimerRef.current);
      historyTimerRef.current = null;
    }
    const prev = historyPastRef.current.pop()!;
    const currentObj = {
      title,
      description,
      slug,
      formMode,
      themeColor,
      status,
      closesAtLocal,
      sections,
      questions,
      notifyEnabled,
      notifyRecipientsText,
      sendRespondentCopy,
      notifyEmailFormat,
      payment,
      security,
    };
    const currentKey = JSON.stringify(currentObj);
    const currentSnap: EditorHistorySnapshot = {
      ...(JSON.parse(currentKey) as EditorHistorySnapshot),
      key: currentKey,
    };
    if (currentSnap.key !== prev.key) {
      historyFutureRef.current.push(currentSnap);
    }
    applyHistorySnapshot(prev);
    setHistoryCounts({
      canUndo: historyPastRef.current.length > 0,
      canRedo: historyFutureRef.current.length > 0,
    });
  }, [
    canEditSurvey,
    title,
    description,
    slug,
    formMode,
    themeColor,
    status,
    closesAtLocal,
    sections,
    questions,
    notifyEnabled,
    notifyRecipientsText,
    sendRespondentCopy,
    notifyEmailFormat,
    payment,
    security,
    applyHistorySnapshot,
  ]);

  const handleRedo = useCallback(() => {
    if (!canEditSurvey || historyFutureRef.current.length === 0) return;
    if (historyTimerRef.current) {
      clearTimeout(historyTimerRef.current);
      historyTimerRef.current = null;
    }
    const next = historyFutureRef.current.pop()!;
    const currentObj = {
      title,
      description,
      slug,
      formMode,
      themeColor,
      status,
      closesAtLocal,
      sections,
      questions,
      notifyEnabled,
      notifyRecipientsText,
      sendRespondentCopy,
      notifyEmailFormat,
      payment,
      security,
    };
    const currentKey = JSON.stringify(currentObj);
    const currentSnap: EditorHistorySnapshot = {
      ...(JSON.parse(currentKey) as EditorHistorySnapshot),
      key: currentKey,
    };
    if (currentSnap.key !== next.key) {
      historyPastRef.current.push(currentSnap);
    }
    applyHistorySnapshot(next);
    setHistoryCounts({
      canUndo: historyPastRef.current.length > 0,
      canRedo: historyFutureRef.current.length > 0,
    });
  }, [
    canEditSurvey,
    title,
    description,
    slug,
    formMode,
    themeColor,
    status,
    closesAtLocal,
    sections,
    questions,
    notifyEnabled,
    notifyRecipientsText,
    sendRespondentCopy,
    notifyEmailFormat,
    payment,
    security,
    applyHistorySnapshot,
  ]);

  useEffect(() => {
    if (!canEditSurvey) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (!(e.ctrlKey || e.metaKey) || e.altKey) return;
      const target = e.target as HTMLElement | null;
      const tag = target?.tagName;
      if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT' || target?.isContentEditable) {
        return;
      }
      const key = e.key.toLowerCase();
      if (key === 'z' && !e.shiftKey) {
        if (historyPastRef.current.length > 0) {
          e.preventDefault();
          handleUndo();
        }
      } else if ((key === 'z' && e.shiftKey) || key === 'y') {
        if (historyFutureRef.current.length > 0) {
          e.preventDefault();
          handleRedo();
        }
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [canEditSurvey, handleUndo, handleRedo]);

  const previewData = useMemo<PublicSurveyAvailability>(() => {
    const closesAtIso =
      closesAtLocal && !Number.isNaN(new Date(closesAtLocal).getTime())
        ? new Date(closesAtLocal).toISOString()
        : null;
    const hasPayment = Boolean(payment.enabled && payment.amount > 0);
    return {
      available: true,
      reason: 'ok',
      survey: {
        id: internalId || 'preview',
        slug: publishedSlug || slug || 'preview',
        title: title.trim() || '無題のフォーム',
        description: description.trim(),
        formMode,
        themeColor,
        status: 'published',
        closesAt: closesAtIso,
        sections: sections.length > 0 ? sections : [{ id: 'sec_1', title: 'セクション 1' }],
        questions,
        referenceFiles,
        hasElectronicSeal: Boolean(
          sealSettingsCache?.sealImageDataUrl || sealSettingsCache?.signatureImageDataUrl
        ),
        issuer: sealSettingsCache?.issuer ?? null,
        allowRespondentCopy: sendRespondentCopy,
        turnstileSiteKey: null,
        payment: hasPayment
          ? {
              ...payment,
              stripeConfigured: true,
              publishableKey: null,
              payerRequired:
                formMode === 'payment_only' ||
                payment.sendReceiptEmail !== false ||
                payment.showPayerName !== false,
            }
          : null,
      },
    };
  }, [
    internalId,
    publishedSlug,
    slug,
    title,
    description,
    formMode,
    themeColor,
    closesAtLocal,
    sections,
    questions,
    referenceFiles,
    sealSettingsCache,
    sendRespondentCopy,
    payment,
  ]);

  const flushAndNavigate = async (targetPath: string) => {
    if (autoSaveTimerRef.current) {
      clearTimeout(autoSaveTimerRef.current);
      autoSaveTimerRef.current = null;
    }
    const pending = pendingValidPayloadRef.current;
    if (pending && pending.snapshotKey !== lastSavedSnapshotRef.current) {
      await performSave(pending.payload, pending.snapshotKey, { isManual: false });
    } else if (inFlightSaveRef.current) {
      await inFlightSaveRef.current;
    }
    onNavigate(targetPath);
  };

  const handleDiscardRestoredDraft = () => {
    clearLocalEditorDraft(internalIdRef.current);
    setDraftRestoredNotice(null);
    const base = serverBaseStateRef.current;
    if (base) {
      setTitle(base.title);
      setDescription(base.description);
      setSlug(base.slug);
      setFormMode(base.formMode === 'payment_only' ? 'payment_only' : 'survey');
      const restoredBaseColor = normalizeThemeColor(base.themeColor);
      setThemeColor(restoredBaseColor);
      setThemeColorHexInput(restoredBaseColor ?? DEFAULT_THEME_COLOR);
      setStatus(base.status);
      setClosesAtLocal(base.closesAtLocal);
      setSections(base.sections);
      setQuestions(base.questions);
      setNotifyEnabled(base.notifyEnabled);
      setNotifyRecipientsText(base.notifyRecipientsText);
      setSendRespondentCopy(base.sendRespondentCopy);
      setNotifyEmailFormat(base.notifyEmailFormat ?? 'default');
      setPayment(normalizePaymentConfig(base.payment));
      setSecurity(normalizeSecurityConfig(base.security));
      setReferenceFiles(validateSurveyReferenceFiles(base.referenceFiles).referenceFiles);
    } else {
      setTitle('');
      setDescription('');
      setSlug(generateRandomSlug(8));
      setFormMode(resolvedInitialFormMode);
      setThemeColor(null);
      setThemeColorHexInput(DEFAULT_THEME_COLOR);
      setStatus('draft');
      setClosesAtLocal('');
      setSections([{ id: 'sec_1', title: 'セクション 1' }]);
      setQuestions([]);
      setNotifyEnabled(true);
      setNotifyRecipientsText('');
      setSendRespondentCopy(false);
      setNotifyEmailFormat('default');
      setPayment({
        ...DEFAULT_PAYMENT_CONFIG,
        enabled: resolvedInitialFormMode === 'payment_only',
        itemName: resolvedInitialFormMode === 'payment_only' ? 'ご利用料金' : '',
      });
      setSecurity({ ...DEFAULT_SECURITY_CONFIG });
      setReferenceFiles([]);
    }
  };

  const buildValidatedPayload = () => {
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

    const paymentCheck = validateSurveyPayment(payment);
    if (!paymentCheck.valid || !paymentCheck.payment) {
      nextFieldErrors.payment = paymentCheck.error || '決済設定の入力内容をご確認ください。';
    } else if (formMode === 'payment_only' && (!paymentCheck.payment.enabled || paymentCheck.payment.amount <= 0)) {
      nextFieldErrors.payment = '決済専用ページでは、オンライン決済を有効にして請求金額を設定してください。';
    }

    if (formMode === 'survey' && questions.length === 0) {
      nextFieldErrors._questions = 'アンケート形式では質問を1つ以上追加してください（決済のみ行う場合は基本情報で「決済専用ページ」を選択してください）。';
    }

    if (Object.keys(nextFieldErrors).length > 0) {
      setFieldErrors(nextFieldErrors);
      const firstKey = Object.keys(nextFieldErrors)[0];
      setSaveError(nextFieldErrors[firstKey]);
      if (firstKey === 'title') {
        scrollToElement('survey-title', true);
      } else if (firstKey === 'slug') {
        setMobileSection('settings');
        scrollToElement('survey-slug', true);
      } else if (firstKey === 'notifyRecipients') {
        setMobileSection('settings');
        scrollToElement('survey-notify-recipients', true);
      } else if (firstKey === 'payment') {
        setMobileSection('settings');
        scrollToElement('survey-payment-section', false);
      } else if (firstKey === '_questions') {
        setMobileSection('questions');
      } else {
        setMobileSection('questions');
        scrollToElement(`question-label-${firstKey}`, true);
      }
      return null;
    }

    let closesAtIso: string | null = null;
    if (closesAtLocal) {
      const parsedClose = new Date(closesAtLocal);
      if (Number.isNaN(parsedClose.getTime())) {
        setSaveError('回答締め切り日時の形式が正しくありません。');
        setMobileSection('settings');
        scrollToElement('survey-closes-at', true);
        return null;
      }
      closesAtIso = parsedClose.toISOString();
    }

    setFieldErrors({});
    const payload = {
      title: title.trim(),
      description: description.trim(),
      slug: fmt.normalized,
      formMode,
      themeColor,
      status,
      closesAt: closesAtIso,
      sections,
      questions,
      notification: {
        enabled: notifyEnabled,
        recipientEmails: parsedNotify.emails,
        sendRespondentCopy,
        emailFormat: notifyEmailFormat,
      },
      payment: paymentCheck.payment!,
      security,
      referenceFiles,
    };
    return {
      payload,
      snapshotKey: createPayloadSnapshotKey(payload),
    };
  };

  const validateAndSave = async (): Promise<boolean> => {
    if (autoSaveTimerRef.current) {
      clearTimeout(autoSaveTimerRef.current);
      autoSaveTimerRef.current = null;
    }
    const built = buildValidatedPayload();
    if (!built) return false;
    return performSave(built.payload, built.snapshotKey, { isManual: true });
  };

  const handlePublish = async () => {
    if (!canEditSurvey || publishing) return;
    if (autoSaveTimerRef.current) {
      clearTimeout(autoSaveTimerRef.current);
      autoSaveTimerRef.current = null;
    }
    const built = buildValidatedPayload();
    if (!built) return;

    const effectivePublishStatus: SurveyStatus =
      built.payload.status === 'draft' && publishedStatus === 'draft'
        ? 'published'
        : built.payload.status;

    const finalPayload = {
      ...built.payload,
      status: effectivePublishStatus,
    };
    const finalSnapshotKey = createPayloadSnapshotKey(finalPayload);

    setPublishing(true);
    try {
      if (inFlightSaveRef.current) {
        await inFlightSaveRef.current;
      }
      const targetId = internalIdRef.current;
      const res = targetId
        ? await api.publishSurvey(token, targetId, {
            ...finalPayload,
            collabClientId: myCollabClientIdRef.current ?? undefined,
          })
        : await api.createSurvey(token, { ...finalPayload, publish: true });

      lastSavedSnapshotRef.current = finalSnapshotKey;
      lastBroadcastSnapshotRef.current = finalSnapshotKey;
      pendingValidPayloadRef.current = null;
      serverUpdatedAtRef.current = res.survey.updatedAt ?? new Date().toISOString();
      initialLoadedSlugRef.current = res.survey.slug;
      clearLocalEditorDraft(targetId);
      clearLocalEditorDraft(res.survey.id);
      clearLocalEditorDraft(null);

      if (!targetId) {
        internalIdRef.current = res.survey.id;
        setInternalId(res.survey.id);
        onSurveyCreated?.(res.survey.id);
      }

      const savedTime = formatClock();
      lastSavedAtRef.current = savedTime;
      setStatus(res.survey.status);
      setPublishedStatus(res.survey.publishedStatus ?? res.survey.status);
      setPublishedSlug(res.survey.publishedSlug ?? res.survey.slug);
      setPublishedAt(res.survey.publishedAt ?? new Date().toISOString());
      setHasUnpublishedChanges(false);
      setLastSavedAt(savedTime);
      setAutoSaveStatus('saved');
      setAutoSaveNote(null);
      setSaveError(null);
      setFieldErrors({});
      setCollabBanner(
        effectivePublishStatus === 'closed'
          ? '設定を変更して公開（受付終了）を更新しました'
          : '変更内容を公開しました'
      );
      setTimeout(() => {
        if (mountedRef.current) setCollabBanner(null);
      }, 2800);
    } catch (err) {
      if (err instanceof ApiError && err.status === 401) {
        onAuthExpired?.();
        return;
      }
      const msg = err instanceof Error ? err.message : '公開処理に失敗しました。';
      setSaveError(msg);
      requestAnimationFrame(() => {
        saveErrorBannerRef.current?.scrollIntoView({
          behavior: 'smooth',
          block: 'center',
        });
      });
    } finally {
      if (mountedRef.current) setPublishing(false);
    }
  };

  const handleDiscardUnpublished = async () => {
    const targetId = internalIdRef.current;
    if (!targetId || discarding) return;
    if (autoSaveTimerRef.current) {
      clearTimeout(autoSaveTimerRef.current);
      autoSaveTimerRef.current = null;
    }
    setDiscarding(true);
    try {
      if (inFlightSaveRef.current) {
        await inFlightSaveRef.current;
      }
      const res = await api.discardSurveyDraft(token, targetId, {
        collabClientId: myCollabClientIdRef.current ?? undefined,
      });
      const s = res.survey;
      const localClose = toDatetimeLocalValue(s.closesAt);
      const nextSections =
        s.sections && s.sections.length > 0 ? s.sections : [{ id: 'sec_1', title: 'セクション 1' }];
      const nextQuestions = s.questions.map((q) => ({
        ...q,
        type: toCanonicalType(q.type),
        sectionId: q.sectionId || nextSections[0].id,
      }));
      const nextNotifyEnabled = s.notification ? s.notification.enabled !== false : true;
      const nextNotifyEmails = s.notification?.recipientEmails ?? [];
      const nextSendCopy = Boolean(s.notification?.sendRespondentCopy);
      const nextEmailFormat: SurveyNotificationEmailFormat =
        s.notification?.emailFormat === 'html' || s.notification?.emailFormat === 'plain'
          ? s.notification.emailFormat
          : 'default';
      const nextPayment = normalizePaymentConfig(s.payment);
      const nextSecurity = normalizeSecurityConfig(s.security);
      const nextReferenceFiles = validateSurveyReferenceFiles(s.referenceFiles).referenceFiles;
      const nextFormMode: SurveyFormMode = s.formMode === 'payment_only' ? 'payment_only' : 'survey';
      const nextThemeColor = normalizeThemeColor(s.themeColor);
      writeCachedFormThemeColor(s.slug, nextThemeColor);
      const closesAtIso = localClose ? new Date(localClose).toISOString() : null;
      const snap = createPayloadSnapshotKey({
        title: s.title.trim(),
        description: s.description.trim(),
        slug: s.slug,
        formMode: nextFormMode,
        themeColor: nextThemeColor,
        status: s.status,
        closesAt: closesAtIso,
        sections: nextSections,
        questions: nextQuestions,
        notification: {
          enabled: nextNotifyEnabled,
          recipientEmails: nextNotifyEmails,
          sendRespondentCopy: nextSendCopy,
          emailFormat: nextEmailFormat,
        },
        payment: nextPayment,
        security: nextSecurity,
        referenceFiles: nextReferenceFiles,
      });
      lastSavedSnapshotRef.current = snap;
      lastBroadcastSnapshotRef.current = snap;
      pendingValidPayloadRef.current = null;
      serverUpdatedAtRef.current = s.updatedAt ?? null;
      initialLoadedSlugRef.current = s.slug;
      clearLocalEditorDraft(targetId);

      setTitle(s.title);
      setDescription(s.description);
      setSlug(s.slug);
      setFormMode(nextFormMode);
      setThemeColor(nextThemeColor);
      setThemeColorHexInput(nextThemeColor ?? DEFAULT_THEME_COLOR);
      setStatus(s.status);
      setClosesAtLocal(localClose);
      setSections(nextSections);
      setQuestions(nextQuestions);
      setNotifyEnabled(nextNotifyEnabled);
      setNotifyRecipientsText(nextNotifyEmails.join(', '));
      setSendRespondentCopy(nextSendCopy);
      setNotifyEmailFormat(nextEmailFormat);
      setPayment(nextPayment);
      setSecurity(nextSecurity);
      setReferenceFiles(nextReferenceFiles);
      setPublishedStatus(s.publishedStatus ?? s.status);
      setPublishedSlug(s.publishedSlug ?? s.slug);
      setPublishedAt(s.publishedAt ?? null);
      setHasUnpublishedChanges(false);
      setConfirmDiscardOpen(false);
      setSaveError(null);
      setFieldErrors({});
      setCollabBanner('未公開の変更を取り消し、公開中の内容に戻しました');
      setTimeout(() => {
        if (mountedRef.current) setCollabBanner(null);
      }, 2800);
    } catch (err) {
      setSaveError(err instanceof Error ? err.message : '変更の取り消しに失敗しました。');
    } finally {
      if (mountedRef.current) setDiscarding(false);
    }
  };

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault();
    await validateAndSave();
  };

  const handleOpenShare = async () => {
    if (internalIdRef.current) {
      setShareOpen(true);
      return;
    }
    setSharePromptPending(true);
    const saved = await validateAndSave();
    setSharePromptPending(false);
    if (saved && internalIdRef.current) {
      setShareOpen(true);
    }
  };

  const ensureDraftSurveyIdForUpload = async (): Promise<string | null> => {
    if (internalIdRef.current) return internalIdRef.current;
    if (inFlightSaveRef.current) {
      await inFlightSaveRef.current;
      if (internalIdRef.current) return internalIdRef.current;
    }
    const effectiveTitle = title.trim() || '無題のフォーム';
    if (!title.trim()) {
      setTitle(effectiveTitle);
    }
    const normSlug = normalizeSlug(slug) || generateRandomSlug(8);
    const parsedNotify = parseRecipientEmailList(notifyRecipientsText);
    const closesAtIso =
      closesAtLocal && !Number.isNaN(new Date(closesAtLocal).getTime())
        ? new Date(closesAtLocal).toISOString()
        : null;
    const minimalPayload = {
      title: effectiveTitle,
      description: description.trim(),
      slug: normSlug,
      formMode,
      themeColor,
      status,
      closesAt: closesAtIso,
      sections,
      questions,
      notification: {
        enabled: notifyEnabled,
        recipientEmails: parsedNotify.emails,
        sendRespondentCopy,
        emailFormat: notifyEmailFormat,
      },
      payment: validateSurveyPayment(payment).payment ?? DEFAULT_PAYMENT_CONFIG,
      security,
      referenceFiles,
    };
    const res = await api.createSurvey(token, { ...minimalPayload, publish: false });
    internalIdRef.current = res.survey.id;
    initialLoadedSlugRef.current = res.survey.slug;
    serverUpdatedAtRef.current = res.survey.updatedAt ?? new Date().toISOString();
    setInternalId(res.survey.id);
    setSlug(res.survey.slug);
    onSurveyCreated?.(res.survey.id);
    return res.survey.id;
  };

  const handleReferenceFilesSelected = async (fileList: FileList | null) => {
    if (!fileList || fileList.length === 0 || !canEditSurvey) return;
    setRefUploadError(null);

    const remainingSlots = Math.max(0, 20 - referenceFiles.length);
    if (remainingSlots === 0) {
      setRefUploadError('参照用書類は1フォームあたり最大20ファイルまで登録できます。');
      return;
    }

    const picked = Array.from(fileList).slice(0, remainingSlots);
    for (const f of picked) {
      if (f.size > 25 * 1024 * 1024) {
        setRefUploadError(`「${f.name}」は25MBを超えています。`);
        return;
      }
    }

    setRefUploading(true);
    setRefUploadProgress(0);
    try {
      const targetId = await ensureDraftSurveyIdForUpload();
      if (!targetId) {
        setRefUploadError('下書き保存に失敗したためアップロードできませんでした。');
        return;
      }
      const added: SurveyReferenceFile[] = [];
      for (let i = 0; i < picked.length; i++) {
        const f = picked[i];
        const meta = await api.uploadSurveyReferenceFile(token, targetId, f, (pct) => {
          setRefUploadProgress(Math.round(((i + pct / 100) / picked.length) * 100));
        });
        added.push(meta);
      }
      setReferenceFiles((prev) => [...prev, ...added].slice(0, 20));
    } catch (err) {
      setRefUploadError(
        err instanceof Error ? err.message : '参照用書類のアップロードに失敗しました。'
      );
    } finally {
      setRefUploading(false);
      setRefUploadProgress(0);
    }
  };

  const handleOpenReferencePreview = async (fileId: string) => {
    const targetId = internalIdRef.current;
    if (!targetId || openingRefId === fileId) return;
    setOpeningRefId(fileId);
    setRefUploadError(null);
    try {
      const url = api.getAdminReferenceFileUrl(targetId, fileId);
      const blobUrl = await api.fetchUploadedFileBlobUrl(token, `${url}?inline=1`);
      const anchor = document.createElement('a');
      anchor.href = blobUrl;
      anchor.target = '_blank';
      anchor.rel = 'noopener noreferrer';
      document.body.appendChild(anchor);
      anchor.click();
      anchor.remove();
      setTimeout(() => URL.revokeObjectURL(blobUrl), 60_000);
    } catch (err) {
      setRefUploadError(
        err instanceof Error ? err.message : '参照用書類の表示に失敗しました。'
      );
    } finally {
      setOpeningRefId(null);
    }
  };

  const handleOpenSignatureSlotModal = async (fileId: string) => {
    if (!internalIdRef.current) return;
    setEditingSigFileId(fileId);
    if (!sealSettingsCache) {
      try {
        const res = await api.getSealSettings(token);
        setSealSettingsCache(res.settings);
      } catch {
        // Non-blocking: modal works even if seal preview settings fail to load
      }
    }
  };

  const fetchAdminRawPdfBytes = useCallback(async () => {
    const targetId = internalIdRef.current;
    const fileId = editingSigFileId;
    if (!targetId || !fileId) {
      throw new Error('PDFファイルの識別情報が見つかりません。');
    }
    const url = api.getAdminReferenceFileUrl(targetId, fileId, true);
    return await api.fetchPdfBytes(token, url);
  }, [editingSigFileId, token]);

  const updateReferenceFile = (fileId: string, patch: Partial<SurveyReferenceFile>) => {
    setReferenceFiles((prev) => prev.map((f) => (f.id === fileId ? { ...f, ...patch } : f)));
  };

  const removeReferenceFile = (fileId: string) => {
    setReferenceFiles((prev) => prev.filter((f) => f.id !== fileId));
  };

  if (loading) {
    return <SurveyEditorSkeleton />;
  }

  if (loadError) {
    return (
      <main className="max-w-3xl mx-auto px-0 sm:px-6 py-0 sm:py-12">
        <div className="bg-white border-0 sm:border sm:border-[#D9DEDC] rounded-[3px]  p-6 text-base font-semibold text-[#C83232]">
          {loadError}
        </div>
      </main>
    );
  }

  const origin = typeof window !== 'undefined' ? window.location.origin : '';
  const titleFocusUsers = focusedCollaboratorByField.get('survey-title') ?? [];
  const descFocusUsers = focusedCollaboratorByField.get('survey-desc') ?? [];

  const isNeverPublished = publishedStatus === 'draft';
  const canDiscardDraft = Boolean(internalId && !isNeverPublished && hasUnpublishedChanges);

  return (
    <main className="max-w-6xl mx-auto px-4 sm:px-6 lg:px-8 py-5 sm:py-6 bg-white">
      <div className="flex flex-col gap-3 pb-4 sm:pb-5 border-b border-[#C4D0CA]">
        {/* Row 1: Navigation, Title & Status, Primary Actions */}
        <div className="flex flex-col lg:flex-row lg:items-center lg:justify-between gap-3">
          <div className="flex items-start sm:items-center gap-3 min-w-0 flex-1">
            <button
              type="button"
              onClick={() => void flushAndNavigate('/admin/forms')}
              className="h-9 inline-flex items-center px-3 text-[12px] font-semibold text-[#222222] bg-white border border-[#9FB0A8] rounded-[3px] hover:bg-[var(--brand-tint-soft)] cursor-pointer shrink-0 whitespace-nowrap"
            >
              一覧へ戻る
            </button>
            <div className="min-w-0 flex-1">
              <h1 className="text-[20px] sm:text-[22px] font-bold text-[#222222] leading-snug tracking-tight border-l-4 border-[var(--brand)] pl-3 break-words [overflow-wrap:anywhere]">
                {isEditing
                  ? formMode === 'payment_only'
                    ? '決済ページの編集'
                    : 'アンケートの編集'
                  : formMode === 'payment_only'
                    ? '新規決済ページの作成'
                    : '新しいアンケートの作成'}
              </h1>
              <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5 mt-1 pl-3 text-xs text-[#666666]">
                <span className="inline-flex items-center gap-1.5 font-semibold text-[#444444]">
                  <span
                    className={`w-2 h-2 rounded-full ${
                      publishedStatus === 'published'
                        ? 'bg-[#16835B]'
                        : publishedStatus === 'closed'
                          ? 'bg-[#94A3B8]'
                          : 'bg-[#D97706]'
                    }`}
                  />
                  {publishedStatus === 'published'
                    ? '公開中'
                    : publishedStatus === 'closed'
                      ? '受付終了'
                      : '下書き（未公開）'}
                </span>
                {hasUnpublishedChanges && (
                  <>
                    <span aria-hidden="true">·</span>
                    <span className="font-semibold text-[#8A5A00]">未公開の変更あり</span>
                  </>
                )}
                {canEditSurvey && autoSaveStatus !== 'idle' && (
                  <>
                    <span aria-hidden="true">·</span>
                    <span className="tabular-nums">
                      {autoSaveStatus === 'saving'
                        ? '下書き自動保存中...'
                        : autoSaveStatus === 'pending'
                          ? '下書き保存待機中...'
                          : autoSaveStatus === 'error'
                            ? autoSaveNote || '保存エラー'
                            : autoSaveStatus === 'paused'
                              ? autoSaveNote || '入力確認中'
                              : lastSavedAt
                                ? `下書き保存 ${lastSavedAt}`
                                : '下書き保存済み'}
                    </span>
                  </>
                )}
              </div>
            </div>
          </div>

          <div className="flex flex-wrap items-center justify-end gap-2 lg:shrink-0">
            {otherCollaborators.length > 0 && (
              <div
                aria-live="polite"
                aria-label={`現在 ${otherCollaborators.length} 人が共同編集中`}
                className="flex items-center -space-x-2 mr-1"
              >
                {otherCollaborators.slice(0, 5).map((p) => {
                  const area = describeFocusedField(p.focusedField, questions);
                  const statusText = area ? `${area} を編集中` : '編集中';
                  return (
                    <div
                      key={p.clientId}
                      className="relative flex items-center group hover:z-20 focus-within:z-20"
                    >
                      <button
                        type="button"
                        aria-label={`${p.displayName}（${p.email}）: ${statusText}`}
                        className="flex items-center justify-center shrink-0 w-8 h-8 aspect-square leading-none relative rounded-[3px] p-0 bg-white cursor-default focus:outline-none focus-visible:ring-2 focus-visible:ring-blue-600"
                        style={{ boxShadow: `0 0 0 2px ${p.color}` }}
                      >
                        <UserAvatar
                          displayName={p.displayName}
                          email={p.email}
                          avatarUrl={p.avatarUrl}
                          size="sm"
                        />
                      </button>
                      <span
                        className="w-2.5 h-2.5 rounded-full border-2 border-white absolute -bottom-0.5 -right-0.5 pointer-events-none"
                        style={{ backgroundColor: p.color }}
                        aria-hidden="true"
                      />
                      <div className="hidden group-hover:block group-focus-within:block absolute right-0 top-full mt-2 w-56 max-w-[calc(100vw-2rem)] bg-slate-900 text-white px-3 py-2 text-xs shadow-none rounded-[3px] z-30 pointer-events-none">
                        <div className="font-bold truncate">{p.displayName}</div>
                        <div className="text-[11px] text-gray-200 font-notosans truncate">
                          {p.email}
                        </div>
                        <div
                          className="mt-1 inline-flex items-center gap-1.5 text-[11px] font-semibold max-w-full"
                          style={{ color: '#93c5fd' }}
                        >
                          <span
                            className="w-1.5 h-1.5 rounded-full shrink-0"
                            style={{ backgroundColor: p.color }}
                          />
                          <span className="truncate">{statusText}</span>
                        </div>
                      </div>
                    </div>
                  );
                })}
                {otherCollaborators.length > 5 && (
                  <div className="relative group hover:z-20 focus-within:z-20">
                    <button
                      type="button"
                      aria-label={`ほか ${otherCollaborators.length - 5} 人が共同編集中`}
                      className="w-7 h-7 rounded-[3px] bg-slate-800 text-white text-[11px] font-bold inline-flex items-center justify-center shrink-0 aspect-square leading-none border-2 border-white cursor-default focus:outline-none focus-visible:ring-2 focus-visible:ring-blue-600"
                    >
                      +{otherCollaborators.length - 5}
                    </button>
                    <div className="hidden group-hover:block group-focus-within:block absolute right-0 top-full mt-2 w-56 max-w-[calc(100vw-2rem)] bg-slate-900 text-white px-3 py-2 text-xs shadow-none rounded-[3px] z-30 pointer-events-none space-y-1">
                      {otherCollaborators.slice(5).map((p) => {
                        const area = describeFocusedField(p.focusedField, questions);
                        return (
                          <div key={p.clientId} className="truncate">
                            <span className="font-bold">{p.displayName}</span>
                            <span className="text-gray-200 ml-1.5">
                              {area ? `${area} を編集中` : '編集中'}
                            </span>
                          </div>
                        );
                      })}
                    </div>
                  </div>
                )}
              </div>
            )}

            {isEditing && internalId && canViewResultsSurvey && (
              <button
                type="button"
                onClick={() => void flushAndNavigate(`/admin/surveys/${internalId}/results`)}
                className="h-9 inline-flex items-center px-3.5 text-[12px] font-bold text-[#222222] bg-white border border-[#9FB0A8] rounded-[3px] hover:bg-[var(--brand-tint-soft)] hover:border-[var(--brand)] hover:text-[var(--brand)] cursor-pointer whitespace-nowrap"
              >
                集計結果
              </button>
            )}

            {canEditSurvey && (
              <>
                {canDiscardDraft && (
                  <button
                    type="button"
                    disabled={discarding || publishing}
                    onClick={() => setConfirmDiscardOpen(true)}
                    className="h-9 inline-flex items-center px-3 text-[12px] font-bold text-[#222222] bg-white border border-[#9FB0A8] rounded-[3px] hover:bg-[#F5F6F6] cursor-pointer whitespace-nowrap disabled:opacity-50"
                  >
                    <span className="hidden sm:inline">変更を取り消す</span>
                    <span className="sm:hidden">取消</span>
                  </button>
                )}

                <button
                  type="button"
                  disabled={publishing || (!isNeverPublished && !hasUnpublishedChanges && Boolean(internalId))}
                  onClick={() => void handlePublish()}
                  className={`h-9 inline-flex items-center justify-center gap-1.5 px-4 text-[12px] font-bold rounded-[3px] transition-colors whitespace-nowrap cursor-pointer ${
                    publishing
                      ? 'bg-[var(--brand-dark)] text-white shadow-none'
                      : isNeverPublished || hasUnpublishedChanges || !internalId
                        ? 'bg-[var(--brand)] hover:bg-[var(--brand-dark)] text-white shadow-none'
                        : 'bg-[#EEF8F4] border border-[#9FD4BE] text-[#16835B] cursor-default'
                  }`}
                >
                  {publishing ? '公開中...' : isNeverPublished || !internalId ? '公開する' : hasUnpublishedChanges ? '変更を公開' : '公開済み'}
                </button>
              </>
            )}
          </div>
        </div>

        {/* Row 2: Editor Tools (Undo/Redo, Preview) & Output Tools (Open, QR, Share) */}
        <div className="flex flex-wrap items-center justify-between gap-2 pt-3 border-t border-[#E1E7E4]">
          <div className="flex flex-wrap items-center gap-2">
            {canEditSurvey && (
              <div
                role="group"
                aria-label="編集履歴操作"
                className="inline-flex border border-[#9FB0A8] rounded-[3px] overflow-hidden bg-white"
              >
                <button
                  type="button"
                  disabled={!historyCounts.canUndo}
                  onClick={handleUndo}
                  title="元に戻す (Ctrl+Z)"
                  aria-label="元に戻す"
                  className="h-9 px-3 inline-flex items-center gap-1.5 text-[12px] font-bold text-[#222222] hover:bg-[var(--brand-tint-soft)] disabled:opacity-40 disabled:hover:bg-white cursor-pointer disabled:cursor-not-allowed whitespace-nowrap"
                >
                  <svg className="w-3.5 h-3.5 shrink-0" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                    <path d="M9 14L4 9l5-5" />
                    <path d="M4 9h10.5a5.5 5.5 0 0 1 0 11H11" />
                  </svg>
                  <span>戻る</span>
                </button>
                <button
                  type="button"
                  disabled={!historyCounts.canRedo}
                  onClick={handleRedo}
                  title="やり直す (Ctrl+Shift+Z)"
                  aria-label="やり直す"
                  className="h-9 px-3 border-l border-[#9FB0A8] inline-flex items-center gap-1.5 text-[12px] font-bold text-[#222222] hover:bg-[var(--brand-tint-soft)] disabled:opacity-40 disabled:hover:bg-white cursor-pointer disabled:cursor-not-allowed whitespace-nowrap"
                >
                  <span>進む</span>
                  <svg className="w-3.5 h-3.5 shrink-0" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                    <path d="M15 14l5-5-5-5" />
                    <path d="M20 9H9.5a5.5 5.5 0 0 0 0 11H13" />
                  </svg>
                </button>
              </div>
            )}

            <button
              type="button"
              onClick={() => setPreviewOpen(true)}
              className="h-9 inline-flex items-center px-3.5 text-[12px] font-bold text-[#222222] bg-white border border-[#9FB0A8] rounded-[3px] hover:bg-[var(--brand-tint-soft)] hover:border-[var(--brand)] hover:text-[var(--brand)] cursor-pointer whitespace-nowrap"
            >
              プレビュー
            </button>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            {internalId && (publishedSlug || slug) && (
              <>
                <a
                  href={`/s/${publishedSlug || slug}`}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="h-9 inline-flex items-center px-3.5 text-[12px] font-bold text-[#222222] bg-white border border-[#9FB0A8] rounded-[3px] hover:bg-[var(--brand-tint-soft)] hover:border-[var(--brand)] hover:text-[var(--brand)] whitespace-nowrap"
                >
                  別タブで表示
                </a>
                <button
                  type="button"
                  onClick={() => setQrModalOpen(true)}
                  className="h-9 inline-flex items-center px-3.5 text-[12px] font-bold text-[#222222] bg-white border border-[#9FB0A8] rounded-[3px] hover:bg-[var(--brand-tint-soft)] hover:border-[var(--brand)] hover:text-[var(--brand)] cursor-pointer whitespace-nowrap"
                >
                  QRコード
                </button>
              </>
            )}

            <button
              type="button"
              disabled={sharePromptPending}
              onClick={handleOpenShare}
              className="h-9 inline-flex items-center px-3.5 text-[12px] font-bold text-[var(--brand)] bg-white border border-[var(--brand)] rounded-[3px] hover:bg-[var(--brand-tint)] cursor-pointer whitespace-nowrap disabled:opacity-60"
            >
              {sharePromptPending ? '確認中...' : '共有'}
            </button>
          </div>
        </div>

        {/* Inline confirmation banner for discarding unpublished draft */}
        {confirmDiscardOpen && (
          <div className="p-3.5 rounded-[3px] border border-amber-300 bg-amber-50/90 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
            <p className="text-xs sm:text-sm font-semibold text-amber-950">
              未公開の変更内容を破棄し、現在公開中のフォーム内容へ戻しますか？（この操作は取り消せません）
            </p>
            <div className="flex items-center justify-end gap-2 shrink-0">
              <button
                type="button"
                disabled={discarding}
                onClick={() => setConfirmDiscardOpen(false)}
                className="min-h-[40px] px-3 text-xs font-semibold text-black bg-white border border-[#C5CECA] rounded-[3px] hover:bg-[#F5F6F6] cursor-pointer"
              >
                キャンセル
              </button>
              <button
                type="button"
                disabled={discarding}
                onClick={() => void handleDiscardUnpublished()}
                className="min-h-[40px] px-3.5 text-xs font-bold text-white bg-amber-700 hover:bg-amber-800 rounded-[3px] cursor-pointer inline-flex items-center gap-1.5"
              >
                {discarding ? '処理中...' : '公開中の内容に戻す'}
              </button>
            </div>
          </div>
        )}

        {/* Mobile dedicated workspace tab switcher */}
        <div className="lg:hidden grid grid-cols-2 border border-[#A8B3AF] bg-[#F5F6F6] rounded-[3px]">
          <button
            type="button"
            onClick={() => setMobileSection('questions')}
            className={`min-h-9 px-3 inline-flex items-center justify-center text-[12px] font-bold rounded-[3px] cursor-pointer ${
              mobileSection === 'questions'
                ? 'bg-[var(--brand)] text-white'
                : 'text-[#222222] bg-white'
            }`}
          >
            設問・構成（{questions.length}問）
          </button>
          <button
            type="button"
            onClick={() => setMobileSection('settings')}
            className={`min-h-9 px-3 inline-flex items-center justify-center text-[12px] font-bold rounded-[3px] border-l border-[#A8B3AF] cursor-pointer ${
              mobileSection === 'settings'
                ? 'bg-[var(--brand)] text-white'
                : 'text-[#222222] bg-white'
            }`}
          >
            公開・詳細設定
          </button>
        </div>
      </div>

      {!canEditSurvey && (
        <div
          role="status"
          className="mx-4 sm:mx-0 mt-4 p-4 rounded-[3px] border border-[var(--brand-border-soft)] bg-[var(--brand-tint)] text-sm font-semibold text-black flex flex-wrap items-center justify-between gap-3"
        >
          <span>このアンケートは「閲覧のみ」の権限で共有されているため、内容の変更はできません。</span>
          {internalId && canViewResultsSurvey && (
            <button
              type="button"
              onClick={() => onNavigate(`/admin/surveys/${internalId}/results`)}
              className="px-3.5 py-1.5 rounded-[3px] bg-white border border-[var(--brand-border-soft)] text-xs font-bold text-[var(--brand)] hover:bg-blue-50 cursor-pointer"
            >
              集計結果を見る
            </button>
          )}
        </div>
      )}

      {storageWarning && (
        <div
          role="alert"
          className="mx-4 sm:mx-0 mt-4 p-3 rounded-[3px] border border-[#E5C98B] bg-[#FFF9EE] text-[13px] font-bold text-[#8A5A00]"
        >
          {storageWarning}
        </div>
      )}

      {draftRestoredNotice && (
        <div
          role="status"
          className="mx-4 sm:mx-0 mt-4 px-4 py-3 rounded-[3px] border border-[var(--brand-border-soft)] bg-[var(--brand-tint)] text-sm font-semibold text-black flex flex-wrap items-center justify-between gap-2"
        >
          <span>{draftRestoredNotice}</span>
          <button
            type="button"
            onClick={handleDiscardRestoredDraft}
            className="px-3 py-1.5 text-xs font-bold text-[var(--brand)] bg-white border border-[var(--brand-border-soft)] rounded-[3px] hover:bg-blue-50 cursor-pointer"
          >
            {isEditing ? 'サーバーの内容に戻す' : '下書きを破棄する'}
          </button>
        </div>
      )}

      <AnimatePresence>
        {collabBanner && (
          <motion.div
            initial={{ opacity: 0, y: -6 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0, y: -6 }}
            role="status"
            className="mx-4 sm:mx-0 mt-4 px-4 py-2.5 rounded-[3px] border border-[var(--brand)] bg-[var(--brand-tint)] text-[13px] font-bold text-[var(--brand)]"
          >
            {collabBanner}
          </motion.div>
        )}
      </AnimatePresence>

      {saveError && (
        <div
          ref={saveErrorBannerRef}
          role="alert"
          className="mx-4 sm:mx-0 mt-5 px-4 py-3 rounded-[3px] border border-[#C83232] bg-[#FDF2F2] text-[13px] font-bold text-[#B42323]"
        >
          {saveError}
        </div>
      )}

      <form
        id="survey-editor-form"
        onSubmit={handleSubmit}
        noValidate
        className="mt-6 grid grid-cols-1 lg:grid-cols-12 gap-6 items-start"
      >
        {/* Main Column */}
        <div
          className={`lg:col-span-8 min-w-0 space-y-6 ${
            mobileSection === 'questions' ? 'block' : 'hidden lg:block'
          }`}
        >
          {/* Step 1: Basic Info */}
          <section className="bg-white border-y sm:border border-[#D9DEDC] rounded-[3px]  shadow-none p-4 sm:p-6 space-y-4">
            <h2 className="text-base font-bold text-black">1. 基本情報・ページ形式</h2>

            <div>
              <span className="block text-sm font-semibold text-black mb-2">
                ページの運用形式
              </span>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                <button
                  type="button"
                  disabled={!canEditSurvey}
                  onClick={() => setFormMode('survey')}
                  className={`min-h-[44px] px-3.5 py-2.5 rounded-[3px] border text-left transition-colors cursor-pointer ${
                    formMode === 'survey'
                      ? 'bg-[var(--brand-tint)] border-[var(--brand)] text-[var(--brand)]'
                      : 'bg-white border-[#C5CECA] text-black hover:bg-[#F5F6F6]'
                  }`}
                >
                  <div className="text-sm font-bold">アンケート＋任意決済</div>
                </button>
                <button
                  type="button"
                  disabled={!canEditSurvey}
                  onClick={() => {
                    setFormMode('payment_only');
                    setPayment((prev) => ({
                      ...prev,
                      enabled: true,
                      itemName: prev.itemName || title.trim() || 'ご利用料金',
                    }));
                  }}
                  className={`min-h-[44px] px-3.5 py-2.5 rounded-[3px] border text-left transition-colors cursor-pointer ${
                    formMode === 'payment_only'
                      ? 'bg-[var(--brand-tint)] border-[var(--brand)] text-[var(--brand)]'
                      : 'bg-white border-[#C5CECA] text-black hover:bg-[#F5F6F6]'
                  }`}
                >
                  <div className="text-sm font-bold">決済専用ページ</div>
                </button>
              </div>
            </div>

            <div>
              <div className="flex items-center justify-between gap-2 mb-1.5">
                <label htmlFor="survey-title" className="block text-sm font-semibold text-black">
                  {formMode === 'payment_only' ? '決済ページタイトル' : 'アンケートタイトル'}{' '}
                  <span className="text-[#C83232] font-bold">（必須）</span>
                </label>
                {titleFocusUsers.length > 0 && (
                  <span className="text-xs font-bold text-[var(--brand)]">
                    {titleFocusUsers.map((u) => u.displayName).join(', ')} さんが入力中
                  </span>
                )}
              </div>
              <input
                id="survey-title"
                type="text"
                autoFocus={!isEditing}
                value={title}
                onFocus={() => emitCollabFocus('survey-title')}
                onBlur={() => emitCollabFocus(null)}
                onChange={(e) => {
                  setTitle(e.target.value);
                  clearFieldError('title');
                }}
                placeholder={
                  formMode === 'payment_only'
                    ? '例: 2026年 セミナー参加費のお支払い'
                    : '例: 2026年 サービス満足度調査'
                }
                className={`glass-input w-full h-11 px-4 rounded-[3px] text-[15px] text-black placeholder:text-gray-500 ${
                  fieldErrors.title
                    ? 'border-[#C83232] ring-2 ring-red-200'
                    : titleFocusUsers.length > 0
                      ? 'ring-2 ring-blue-300'
                      : ''
                }`}
              />
              {fieldErrors.title && (
                <p className="mt-1.5 text-sm font-semibold text-[#C83232]">{fieldErrors.title}</p>
              )}
            </div>

            <div>
              <div className="flex items-center justify-between gap-2 mb-1.5">
                <label htmlFor="survey-desc" className="block text-sm font-semibold text-black">
                  案内文・お支払いに関するご説明（任意）
                </label>
                {descFocusUsers.length > 0 && (
                  <span className="text-xs font-bold text-[var(--brand)]">
                    {descFocusUsers.map((u) => u.displayName).join(', ')} さんが入力中
                  </span>
                )}
              </div>
              <textarea
                id="survey-desc"
                rows={3}
                value={description}
                onFocus={() => emitCollabFocus('survey-desc')}
                onBlur={() => emitCollabFocus(null)}
                onChange={(e) => setDescription(e.target.value)}
                placeholder="手続きの概要や注意事項をご記入ください"
                className={`glass-input w-full px-4 py-3 rounded-[3px] text-[15px] text-black placeholder:text-gray-500 ${
                  descFocusUsers.length > 0 ? 'ring-2 ring-blue-300' : ''
                }`}
              />
            </div>
          </section>

          {/* Reference Documents / Contracts Section */}
          <section className="bg-white border-y sm:border border-[#D9DEDC] rounded-[3px]  shadow-none p-4 sm:p-6 space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div className="flex items-center gap-2 min-w-0">
                <h2 className="text-[15px] font-bold text-[#222222] border-l-4 border-[var(--brand)] pl-2">
                  参照用書類・契約書（{referenceFiles.length}件）
                </h2>
              </div>
              <div className="flex flex-wrap items-center gap-2">
                <button
                  type="button"
                  onClick={() => void flushAndNavigate('/admin/settings?tab=seal')}
                  className="h-9 inline-flex items-center px-3 text-[12px] font-bold text-[#222222] bg-white border border-[#8B9793] rounded-[3px] hover:bg-[#ECEFEE] cursor-pointer whitespace-nowrap"
                >
                  電子印鑑・サイン設定
                </button>
                {canEditSurvey && (
                  <>
                    <input
                      ref={refFileInputRef}
                      type="file"
                      multiple
                      accept=".pdf,.doc,.docx,.xls,.xlsx,.png,.jpg,.jpeg,.webp,.txt,.csv,application/pdf,image/*"
                      onChange={(e) => {
                        void handleReferenceFilesSelected(e.target.files);
                        e.target.value = '';
                      }}
                      className="hidden"
                    />
                    <button
                      type="button"
                      disabled={refUploading || referenceFiles.length >= 20}
                      onClick={() => refFileInputRef.current?.click()}
                      className="h-9 inline-flex items-center px-3.5 text-[12px] font-bold text-[var(--brand)] bg-[var(--brand-tint)] border border-[var(--brand)] rounded-[3px] hover:bg-[#e2e8f0] disabled:opacity-50 cursor-pointer whitespace-nowrap"
                    >
                      {refUploading
                        ? `アップロード中 ${refUploadProgress}%`
                        : '契約書・資料を追加'}
                    </button>
                  </>
                )}
              </div>
            </div>

            <p className="text-xs sm:text-sm text-black leading-relaxed">
              回答者がフォーム画面や完了画面で別タブ確認できる契約書・規約PDFや資料を添付できます。PDF書類には設定済みの電子印鑑・電子サインと照合用QRコードを自動押印できます。
            </p>

            {refUploadError && (
              <div
                role="alert"
                className="px-3 py-2 rounded-[3px] border border-[#C83232] bg-[#FDF2F2] text-[12px] font-bold text-[#B42323]"
              >
                {refUploadError}
              </div>
            )}

            {referenceFiles.length > 0 && (
              <div className="space-y-2.5">
                {referenceFiles.map((rf) => {
                  const isPdf =
                    rf.mimeType.toLowerCase().includes('pdf') ||
                    rf.fileName.toLowerCase().endsWith('.pdf');
                  const sizeLabel =
                    rf.fileSize >= 1024 * 1024
                      ? `${(rf.fileSize / (1024 * 1024)).toFixed(1)} MB`
                      : `${Math.max(1, Math.ceil(rf.fileSize / 1024))} KB`;

                  return (
                    <div
                      key={rf.id}
                      className="glass-subcard rounded-[3px] p-3.5 space-y-3"
                    >
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <div className="flex items-center gap-2.5 min-w-0 flex-1">
                          <div className="min-w-0">
                            <div className="text-[13px] font-bold text-[#222222] truncate">{rf.fileName}</div>
                            <div className="text-[12px] text-[#222222] tabular-nums">
                              {isPdf ? 'PDF書類' : '資料ファイル'} · {sizeLabel}
                            </div>
                          </div>
                        </div>

                        <div className="flex items-center gap-1.5 shrink-0">
                          {internalId && (
                            <button
                              type="button"
                              disabled={openingRefId === rf.id}
                              onClick={() => void handleOpenReferencePreview(rf.id)}
                              className="h-8 px-2.5 inline-flex items-center text-[12px] font-bold text-[var(--brand)] bg-white border border-[#8B9793] rounded-[3px] hover:bg-[#ECEFEE] cursor-pointer whitespace-nowrap"
                            >
                              {openingRefId === rf.id ? '読込中...' : '確認（別タブ）'}
                            </button>
                          )}
                          {canEditSurvey && (
                            <button
                              type="button"
                              onClick={() => removeReferenceFile(rf.id)}
                              aria-label={`${rf.fileName} を削除`}
                              className="h-8 px-2.5 inline-flex items-center justify-center rounded-[3px] border border-[#C83232] bg-white text-[12px] font-bold text-[#B42323] hover:bg-[#FDF2F2] cursor-pointer whitespace-nowrap"
                            >
                              削除
                            </button>
                          )}
                        </div>
                      </div>

                      <div className="pt-2.5 border-t border-[#D9DEDC] space-y-2.5">
                        <div className="flex flex-wrap items-center gap-x-5 gap-y-2.5">
                          {isPdf && (
                            <div className="flex flex-wrap items-center gap-2.5">
                              <label className="inline-flex items-center gap-2 text-xs font-bold text-black cursor-pointer select-none">
                                <input
                                  type="checkbox"
                                  disabled={!canEditSurvey}
                                  checked={Boolean(rf.stampSeal)}
                                  onChange={(e) =>
                                    updateReferenceFile(rf.id, { stampSeal: e.target.checked })
                                  }
                                  className="w-4 h-4 accent-[var(--brand)] rounded-[3px] cursor-pointer shrink-0"
                                />
                                <span>電子印鑑・サインを押印する</span>
                              </label>

                              {rf.stampSeal && (
                                <select
                                  aria-label={`${rf.fileName} の押印位置`}
                                  disabled={!canEditSurvey}
                                  value={rf.sealPosition ?? 'last-page-bottom-right'}
                                  onChange={(e) =>
                                    updateReferenceFile(rf.id, {
                                      sealPosition: e.target.value as ReferenceSealPosition,
                                    })
                                  }
                                  className="glass-input h-9 px-2.5 rounded-[3px] text-xs font-semibold text-black cursor-pointer"
                                >
                                  <option value="last-page-bottom-right">最終ページ右下</option>
                                  <option value="first-page-top-right">1ページ目右上</option>
                                  <option value="all-pages-bottom-right">全ページ右下</option>
                                </select>
                              )}
                            </div>
                          )}

                          <label className="inline-flex items-center gap-2 text-xs font-bold text-black cursor-pointer select-none">
                            <input
                              type="checkbox"
                              disabled={!canEditSurvey}
                              checked={rf.attachToEmail !== false}
                              onChange={(e) =>
                                updateReferenceFile(rf.id, { attachToEmail: e.target.checked })
                              }
                              className="w-4 h-4 accent-[var(--brand)] rounded-[3px] cursor-pointer shrink-0"
                            />
                            <span>控え・領収書メールに添付する</span>
                          </label>
                        </div>

                        {isPdf && (
                          <div className="pt-2 border-t border-[#D9DEDC]/80 flex flex-wrap items-center justify-between gap-2.5">
                            <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
                              <label className="inline-flex items-center gap-2 text-xs font-bold text-black cursor-pointer select-none">
                                <input
                                  type="checkbox"
                                  disabled={!canEditSurvey}
                                  checked={Boolean(rf.allowRespondentDirectSign)}
                                  onChange={(e) =>
                                    updateReferenceFile(rf.id, {
                                      allowRespondentDirectSign: e.target.checked,
                                    })
                                  }
                                  className="w-4 h-4 accent-[var(--brand)] rounded-[3px] cursor-pointer shrink-0"
                                />
                                <span>回答者がPDFに直接サインする</span>
                              </label>

                              {rf.allowRespondentDirectSign && (
                                <label className="inline-flex items-center gap-2 text-xs font-semibold text-slate-800 cursor-pointer select-none">
                                  <input
                                    type="checkbox"
                                    disabled={!canEditSurvey}
                                    checked={Boolean(rf.allowRespondentFreeSign)}
                                    onChange={(e) =>
                                      updateReferenceFile(rf.id, {
                                        allowRespondentFreeSign: e.target.checked,
                                      })
                                    }
                                    className="w-4 h-4 accent-[var(--brand)] rounded-[3px] cursor-pointer shrink-0"
                                  />
                                  <span>自由位置への追加署名も許可</span>
                                </label>
                              )}
                            </div>

                            {internalId && canEditSurvey && (
                              <button
                                type="button"
                                onClick={() => void handleOpenSignatureSlotModal(rf.id)}
                                className="h-8 px-3 inline-flex items-center text-[12px] font-bold text-[var(--brand)] bg-[var(--brand-tint)] hover:bg-[#e2e8f0] border border-[var(--brand)] rounded-[3px] cursor-pointer whitespace-nowrap"
                              >
                                {rf.signatureSlots && rf.signatureSlots.length > 0
                                  ? `サイン・印鑑位置を設定 (${rf.signatureSlots.length}箇所)`
                                  : 'PDFにサイン・印鑑位置を直接設定'}
                              </button>
                            )}
                          </div>
                        )}
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </section>

          {/* Section & Branching Management */}
          <section className="bg-white border-y sm:border border-[#D9DEDC] rounded-[3px]  shadow-none p-4 sm:p-6 space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div className="flex items-center gap-2">
                <h2 className="text-[15px] font-bold text-[#222222] border-l-4 border-[var(--brand)] pl-2">
                  2. セクション（ページ分け・{sections.length}個）
                </h2>
              </div>
              <button
                type="button"
                onClick={addSection}
                className="h-9 inline-flex items-center px-3.5 text-[12px] font-bold text-[var(--brand)] bg-[var(--brand-tint)] border border-[var(--brand)] rounded-[3px] hover:bg-[#e2e8f0] cursor-pointer"
              >
                セクションを追加
              </button>
            </div>

            <div className="space-y-3">
              {sections.map((sec, sIdx) => (
                <div key={sec.id} className="glass-subcard rounded-[3px] p-4 space-y-2.5">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="text-sm font-bold text-black px-1 tabular-nums">
                      セクション {sIdx + 1}
                    </span>
                    <input
                      type="text"
                      value={sec.title}
                      onChange={(e) => updateSection(sIdx, { title: e.target.value })}
                      placeholder={`セクション ${sIdx + 1} のタイトル`}
                      className="glass-input flex-1 min-w-[160px] h-11 px-3.5 rounded-[3px] text-sm font-semibold text-black placeholder:text-gray-500"
                    />
                    {sections.length > 1 && (
                      <select
                        value={sec.nextSectionId ?? '__next__'}
                        onChange={(e) => updateSection(sIdx, { nextSectionId: e.target.value })}
                        aria-label={`${sec.title} 完了後の移動先`}
                        className="glass-input h-11 px-3 rounded-[3px] text-sm text-black"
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
                        className="h-9 px-2.5 flex items-center justify-center rounded-[3px] border border-[#C83232] bg-white text-[12px] font-bold text-[#B42323] hover:bg-[#FDF2F2] cursor-pointer whitespace-nowrap"
                      >
                        削除
                      </button>
                    )}
                  </div>
                  {sections.length > 1 && (
                    <input
                      type="text"
                      value={sec.description ?? ''}
                      onChange={(e) => updateSection(sIdx, { description: e.target.value })}
                      placeholder="このセクションの補足説明（任意）"
                      className="glass-input w-full h-10 px-3.5 rounded-[3px] text-sm text-black placeholder:text-gray-500"
                    />
                  )}
                </div>
              ))}
            </div>
          </section>

          {/* Question List */}
          <section className="space-y-4">
            <div className="px-4 sm:px-0 flex items-center justify-between gap-3">
              <h2 className="text-base font-bold text-black">
                3. 質問項目（<span className="tabular-nums">{questions.length}</span>問）
              </h2>
            </div>

            <div className="space-y-1">
              {questions.length === 0 && (
                <div
                  data-inline-insert-area="true"
                  className="relative mx-4 sm:mx-0 glass-subcard rounded-[3px] px-5 py-8 text-center space-y-3"
                >
                  <p className="text-sm font-medium text-black">
                    設問はまだありません（0問）。「＋」から質問形式を選んで追加してください。
                  </p>
                  {canEditSurvey && (
                    <div className="w-full space-y-2">
                      <div className="inline-flex justify-center">
                        <button
                          type="button"
                          onClick={() => setInlineInsertAt((prev) => (prev === 0 ? null : 0))}
                          aria-expanded={inlineInsertAt === 0}
                          className="h-9 inline-flex items-center px-4 text-[13px] font-bold text-[var(--brand)] bg-white border border-[var(--brand)] rounded-[3px] hover:bg-[var(--brand-tint)] cursor-pointer"
                        >
                          {inlineInsertAt === 0 ? '閉じる' : '質問を追加する'}
                        </button>
                      </div>
                      {inlineInsertAt === 0 && (
                        <InlineQuestionTypePicker
                          heading="追加する質問形式を選択"
                          onSelect={(t) => insertQuestionAt(0, t)}
                          onClose={() => setInlineInsertAt(null)}
                        />
                      )}
                    </div>
                  )}
                </div>
              )}

              {questions.length > 0 && canEditSurvey && (
                <div data-inline-insert-area="true" className="py-1.5 flex flex-col items-stretch group">
                  <div className="relative w-full flex items-center justify-center">
                    <div className="absolute inset-x-4 top-1/2 -translate-y-1/2 h-px bg-slate-200/80 group-hover:bg-blue-300/80 transition-colors" />
                    <button
                      type="button"
                      onClick={() => setInlineInsertAt((prev) => (prev === 0 ? null : 0))}
                      aria-label="先頭に質問を追加"
                      aria-expanded={inlineInsertAt === 0}
                      className={`relative z-10 inline-flex items-center h-8 px-3 rounded-[3px] border text-[11px] font-bold cursor-pointer ${
                        inlineInsertAt === 0
                          ? 'bg-[var(--brand)] border-[var(--brand)] text-white'
                          : 'bg-white border-[#8B9793] text-[#222222] hover:border-[var(--brand)] hover:text-[var(--brand)] hover:bg-[var(--brand-tint)]'
                      }`}
                    >
                      {inlineInsertAt === 0 ? '閉じる' : 'ここに質問を追加'}
                    </button>
                  </div>

                  {inlineInsertAt === 0 && (
                    <div className="px-4 sm:px-0">
                      <InlineQuestionTypePicker
                        heading="先頭に挿入する質問タイプ"
                        onSelect={(t) => insertQuestionAt(0, t)}
                        onClose={() => setInlineInsertAt(null)}
                      />
                    </div>
                  )}
                </div>
              )}

              <Reorder.Group
                as="ul"
                axis="y"
                values={questions}
                onReorder={(next) => {
                  if (canEditSurvey) setQuestions(next);
                }}
                className="space-y-0 list-none p-0 m-0"
              >
                <AnimatePresence initial={false}>
                  {questions.map((q, index) => {
                    const cType = toCanonicalType(q.type);
                    const qFocusUsers = focusedCollaboratorByField.get(`q:${q.id}`) ?? [];
                    const isInlineOpenHere = inlineInsertAt === index + 1;
                    return (
                      <QuestionReorderItem
                        key={q.id}
                        question={q}
                        onFocusCapture={() => emitCollabFocus(`q:${q.id}`)}
                        onBlurCapture={(e) => {
                          if (!e.currentTarget.contains(e.relatedTarget as Node | null)) {
                            emitCollabFocus(null);
                          }
                        }}
                        className="list-none"
                      >
                        {(startDrag) => (
                          <div>
                            <div
                              className={`bg-white border-y sm:border border-[#D9DEDC] rounded-[3px]  shadow-none p-4 sm:p-6 space-y-4 transition-shadow focus-within:ring-2 focus-within:ring-blue-200 ${
                                fieldErrors[q.id]
                                  ? 'border-[#C83232] ring-2 ring-red-200'
                                  : qFocusUsers.length > 0
                                    ? 'ring-2 ring-blue-300'
                                    : ''
                              }`}
                            >
                            <div className="flex flex-col sm:flex-row sm:flex-wrap sm:items-center justify-between gap-2.5 pb-3 border-b border-[#D9DEDC]">
                              <div className="flex flex-wrap items-center gap-2 min-w-0">
                                {canEditSurvey && (
                                  <button
                                    type="button"
                                    onPointerDown={(e) => {
                                      e.preventDefault();
                                      startDrag(e);
                                    }}
                                    aria-label={`質問${index + 1}をドラッグして並び替え`}
                                    title="ドラッグして順序を変更"
                                    className="h-8 px-2 -ml-1 inline-flex items-center justify-center rounded-[3px] border border-[#BCC6C2] bg-white text-[12px] font-bold text-[#333333] hover:bg-[#ECEFEE] touch-none cursor-grab active:cursor-grabbing"
                                  >
                                    移動
                                  </button>
                                )}
                                <span className="text-sm font-bold text-black tabular-nums">
                                  質問 {index + 1}
                                </span>
                          {qFocusUsers.length > 0 && (
                            <span
                              className="inline-flex items-center gap-1 text-xs font-bold px-2 py-0.5 rounded-[3px] bg-blue-50 text-[var(--brand)] border border-blue-200 max-w-full min-w-0"
                            >
                              <span
                                className="w-2 h-2 rounded-full shrink-0"
                                style={{ backgroundColor: qFocusUsers[0].color }}
                                aria-hidden="true"
                              />
                              <span className="truncate">
                                {qFocusUsers.map((u) => u.displayName).join(', ')} さんが編集中
                              </span>
                            </span>
                          )}
                          <div className="relative min-w-0 max-w-full">
                            <select
                              value={cType}
                              disabled={!canEditSurvey}
                              onChange={(e) =>
                                changeQuestionType(index, e.target.value as CanonicalQuestionType)
                              }
                              aria-label={`質問${index + 1}の形式`}
                              className="glass-input h-9 max-w-full px-2.5 text-[13px] font-bold text-[#222222] rounded-[3px] truncate cursor-pointer disabled:opacity-70"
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
                          </div>

                          {sections.length > 1 && (
                            <div className="min-w-0 max-w-full">
                              <select
                                value={q.sectionId || sections[0].id}
                                disabled={!canEditSurvey}
                                onChange={(e) =>
                                  updateQuestion(index, { sectionId: e.target.value })
                                }
                                aria-label={`質問${index + 1}の所属セクション`}
                                className="glass-input h-9 max-w-full px-2.5 text-[13px] text-[#222222] rounded-[3px] truncate cursor-pointer disabled:opacity-70"
                              >
                                {sections.map((sec, sIdx) => (
                                  <option key={sec.id} value={sec.id}>
                                    S{sIdx + 1}: {sec.title}
                                  </option>
                                ))}
                              </select>
                            </div>
                          )}

                          <label className="min-h-[44px] inline-flex items-center gap-2 text-sm font-semibold text-black cursor-pointer px-1.5">
                            <input
                              type="checkbox"
                              disabled={!canEditSurvey}
                              checked={q.required}
                              onChange={(e) => updateQuestion(index, { required: e.target.checked })}
                              className="w-4 h-4 rounded-[3px] text-blue-600"
                            />
                            <span>回答必須</span>
                          </label>
                        </div>

                        <div className="flex flex-wrap items-center gap-1">
                          <button
                            type="button"
                            onClick={() => moveQuestion(index, -1)}
                            disabled={index === 0}
                            className="h-8 px-2.5 rounded-[3px] border border-[#8B9793] bg-white hover:bg-[#ECEFEE] text-[12px] font-bold text-[#222222] disabled:opacity-35 cursor-pointer"
                          >
                            上へ
                          </button>
                          <button
                            type="button"
                            onClick={() => moveQuestion(index, 1)}
                            disabled={index === questions.length - 1}
                            className="h-8 px-2.5 rounded-[3px] border border-[#8B9793] bg-white hover:bg-[#ECEFEE] text-[12px] font-bold text-[#222222] disabled:opacity-35 cursor-pointer"
                          >
                            下へ
                          </button>
                          <button
                            type="button"
                            onClick={() => duplicateQuestion(index)}
                            className="h-8 px-2.5 rounded-[3px] border border-[#8B9793] bg-white hover:bg-[#ECEFEE] text-[12px] font-bold text-[#222222] cursor-pointer"
                          >
                            複製
                          </button>
                          <button
                            type="button"
                            onClick={() => removeQuestion(index)}
                            className="h-8 px-2.5 rounded-[3px] border border-[#C83232] bg-white hover:bg-[#FDF2F2] text-[12px] font-bold text-[#B42323] cursor-pointer"
                          >
                            削除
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
                            className={`glass-input w-full h-11 px-4 rounded-[3px] text-[15px] font-semibold text-black placeholder:text-gray-500 ${
                              fieldErrors[q.id] ? 'border-[#C83232] ring-2 ring-red-200' : ''
                            }`}
                          />
                          {fieldErrors[q.id] && (
                            <p className="mt-1.5 text-sm font-semibold text-[#C83232]">
                              {fieldErrors[q.id]}
                            </p>
                          )}
                        </div>
                        <input
                          type="text"
                          value={q.description ?? ''}
                          onChange={(e) => updateQuestion(index, { description: e.target.value })}
                          placeholder="回答のヒントや補足説明（任意）"
                          className="glass-input w-full h-11 px-4 rounded-[3px] text-sm text-black placeholder:text-gray-500"
                        />
                      </div>

                      {/* Full Name / Email Configuration */}
                      {(cType === 'full_name' || cType === 'email') && (
                        <div className="glass-subcard rounded-[3px] p-4">
                          <div>
                            <label className="block text-[13px] font-semibold text-black mb-1">
                              入力例の文字（プレースホルダー）
                            </label>
                            <input
                              type="text"
                              value={q.placeholder ?? ''}
                              onChange={(e) =>
                                updateQuestion(index, { placeholder: e.target.value })
                              }
                              placeholder={
                                cType === 'email' ? 'name@example.com' : '例: 山田 太郎'
                              }
                              className="glass-input w-full h-11 px-3 rounded-[3px] text-sm text-black placeholder:text-gray-500"
                            />
                          </div>
                        </div>
                      )}

                      {/* Text Inputs Configuration */}
                      {(cType === 'short_text' || cType === 'paragraph') && (
                        <div className="glass-subcard rounded-[3px] p-4 space-y-3">
                          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                            <div>
                              <label className="block text-[13px] font-semibold text-black mb-1">
                                入力例の文字（プレースホルダー）
                              </label>
                              <input
                                type="text"
                                value={q.placeholder ?? ''}
                                onChange={(e) =>
                                  updateQuestion(index, { placeholder: e.target.value })
                                }
                                placeholder={
                                  q.textFormat === 'email' ? 'name@example.com' : '例: 山田 太郎'
                                }
                                className="glass-input w-full h-11 px-3 rounded-[3px] text-sm text-black placeholder:text-gray-500"
                              />
                            </div>
                            {cType === 'short_text' && (
                              <div>
                                <label className="block text-[13px] font-semibold text-black mb-1">
                                  入力形式の制限
                                </label>
                                <select
                                  value={q.textFormat ?? 'any'}
                                  onChange={(e) =>
                                    updateQuestion(index, {
                                      textFormat: e.target.value as TextFormatRule,
                                    })
                                  }
                                  className="glass-input w-full h-11 px-3 rounded-[3px] text-sm text-black"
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
                                <label className="block text-[13px] font-semibold text-black mb-1">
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
                                  className="glass-input w-full h-11 px-3 rounded-[3px] text-sm text-black placeholder:text-gray-500 tabular-nums"
                                />
                              </div>
                              <div>
                                <label className="block text-[13px] font-semibold text-black mb-1">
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
                                  className="glass-input w-full h-11 px-3 rounded-[3px] text-sm text-black placeholder:text-gray-500 tabular-nums"
                                />
                              </div>
                            </div>
                          ) : (
                            <div className="grid grid-cols-2 gap-3">
                              <div>
                                <label className="block text-[13px] font-semibold text-black mb-1">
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
                                  className="glass-input w-full h-11 px-3 rounded-[3px] text-sm text-black placeholder:text-gray-500 tabular-nums"
                                />
                              </div>
                              <div>
                                <label className="block text-[13px] font-semibold text-black mb-1">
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
                                  className="glass-input w-full h-11 px-3 rounded-[3px] text-sm text-black placeholder:text-gray-500 tabular-nums"
                                />
                              </div>
                            </div>
                          )}
                        </div>
                      )}

                      {/* Choices & Branching Configuration */}
                      {(cType === 'radio' || cType === 'checkbox' || cType === 'dropdown') && (
                        <div className="glass-subcard rounded-[3px] p-4 space-y-3">
                          <span className="block text-[13px] font-bold text-black">選択肢</span>
                          <div className="space-y-2.5">
                            {(q.options ?? []).map((opt, optIdx) => (
                              <div key={optIdx} className="flex flex-wrap sm:flex-nowrap items-center gap-2.5">
                                <span className="shrink-0 flex items-center justify-center" aria-hidden="true">
                                  {cType === 'radio' ? (
                                    <span className="w-4 h-4 rounded-full border-2 border-slate-400 bg-white" />
                                  ) : cType === 'checkbox' ? (
                                    <span className="w-4 h-4 rounded-[3px] border-2 border-slate-400 bg-white" />
                                  ) : (
                                    <span className="w-5 h-5 rounded-[3px] bg-slate-100 border border-[#D9DEDC] text-xs font-bold text-black flex items-center justify-center tabular-nums">
                                      {optIdx + 1}
                                    </span>
                                  )}
                                </span>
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
                                  className="glass-input flex-1 min-w-[140px] h-11 px-3.5 rounded-[3px] text-sm text-black placeholder:text-gray-500"
                                />

                                {(cType === 'radio' || cType === 'dropdown') &&
                                  sections.length > 1 && (
                                    <div className="flex items-center gap-1.5">
                                      <span className="text-[11px] font-bold text-[#222222] shrink-0 whitespace-nowrap">
                                        分岐:
                                      </span>
                                      <div className="relative">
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
                                          className="glass-input h-9 px-2.5 rounded-[3px] text-[12px] text-[#222222] cursor-pointer"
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
                                  className="h-8 px-2.5 rounded-[3px] border border-[#C83232] bg-white text-[12px] font-bold text-[#B42323] hover:bg-[#FDF2F2] disabled:opacity-35 cursor-pointer whitespace-nowrap"
                                >
                                  削除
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
                              className="h-8 px-3 inline-flex items-center rounded-[3px] border border-[var(--brand)] bg-white text-[12px] font-bold text-[var(--brand)] hover:bg-[var(--brand-tint)] cursor-pointer"
                            >
                              選択肢を追加
                            </button>

                            {cType !== 'dropdown' && (
                              <label className="min-h-[40px] inline-flex items-center gap-2 text-sm font-medium text-black cursor-pointer">
                                <input
                                  type="checkbox"
                                  checked={Boolean(q.allowOther)}
                                  onChange={(e) =>
                                    updateQuestion(index, { allowOther: e.target.checked })
                                  }
                                  className="w-4 h-4 rounded-[3px] text-blue-600"
                                />
                                <span>「その他（自由記述）」を追加</span>
                              </label>
                            )}
                          </div>

                          {cType === 'checkbox' && (
                            <div className="grid grid-cols-2 gap-3 pt-3 border-t border-[#D9DEDC]">
                              <div>
                                <label className="block text-[13px] font-semibold text-black mb-1">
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
                                  className="glass-input w-full h-11 px-3 rounded-[3px] text-sm text-black placeholder:text-gray-500 tabular-nums"
                                />
                              </div>
                              <div>
                                <label className="block text-[13px] font-semibold text-black mb-1">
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
                                  className="glass-input w-full h-11 px-3 rounded-[3px] text-sm text-black placeholder:text-gray-500 tabular-nums"
                                />
                              </div>
                            </div>
                          )}
                        </div>
                      )}

                      {/* Linear Scale & Icon Rating Configuration */}
                      {(cType === 'linear_scale' || cType === 'icon_rating') && (
                        <div className="glass-subcard rounded-[3px] p-4 grid grid-cols-2 sm:grid-cols-4 gap-3">
                          {cType === 'linear_scale' ? (
                            <div>
                              <label className="block text-[13px] font-semibold text-black mb-1">
                                開始値
                              </label>
                              <select
                                value={q.minRating ?? 1}
                                onChange={(e) =>
                                  updateQuestion(index, { minRating: Number(e.target.value) })
                                }
                                className="glass-input w-full h-11 px-3 rounded-[3px] text-sm text-black tabular-nums"
                              >
                                <option value={0}>0</option>
                                <option value={1}>1</option>
                              </select>
                            </div>
                          ) : (
                            <div>
                              <label className="block text-[13px] font-semibold text-black mb-1">
                                アイコン
                              </label>
                              <select
                                value={q.ratingIcon ?? 'star'}
                                onChange={(e) =>
                                  updateQuestion(index, {
                                    ratingIcon: e.target.value as RatingIconType,
                                  })
                                }
                                className="glass-input w-full h-11 px-3 rounded-[3px] text-sm text-black"
                              >
                                <option value="star">スター</option>
                                <option value="heart">ハート</option>
                                <option value="thumb">高く評価</option>
                              </select>
                            </div>
                          )}

                          <div>
                            <label className="block text-[13px] font-semibold text-black mb-1">
                              最大値
                            </label>
                            <select
                              value={q.maxRating ?? 5}
                              onChange={(e) =>
                                updateQuestion(index, { maxRating: Number(e.target.value) })
                              }
                              className="glass-input w-full h-11 px-3 rounded-[3px] text-sm text-black tabular-nums"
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
                            <label className="block text-[13px] font-semibold text-black mb-1">
                              最小ラベル
                            </label>
                            <input
                              type="text"
                              value={q.minLabel ?? ''}
                              onChange={(e) => updateQuestion(index, { minLabel: e.target.value })}
                              placeholder="例: 全くそう思わない"
                              className="glass-input w-full h-11 px-3 rounded-[3px] text-sm text-black placeholder:text-gray-500"
                            />
                          </div>

                          <div>
                            <label className="block text-[13px] font-semibold text-black mb-1">
                              最大ラベル
                            </label>
                            <input
                              type="text"
                              value={q.maxLabel ?? ''}
                              onChange={(e) => updateQuestion(index, { maxLabel: e.target.value })}
                              placeholder="例: 強くそう思う"
                              className="glass-input w-full h-11 px-3 rounded-[3px] text-sm text-black placeholder:text-gray-500"
                            />
                          </div>
                        </div>
                      )}

                      {/* Choice Grid & Checkbox Grid Configuration */}
                      {(cType === 'choice_grid' || cType === 'checkbox_grid') && (
                        <div className="glass-subcard rounded-[3px] p-4 space-y-4">
                          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                            <div className="space-y-2">
                              <span className="block text-[13px] font-bold text-black">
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
                                    className="glass-input flex-1 h-10 px-3 rounded-[3px] text-sm text-black"
                                  />
                                  <button
                                    type="button"
                                    disabled={(q.rows?.length ?? 0) <= 1}
                                    onClick={() =>
                                      updateQuestion(index, {
                                        rows: (q.rows ?? []).filter((_, idx) => idx !== rIdx),
                                      })
                                    }
                                    className="h-8 px-2.5 rounded-[3px] border border-[#C83232] bg-white text-[12px] font-bold text-[#B42323] hover:bg-[#FDF2F2] disabled:opacity-35 cursor-pointer whitespace-nowrap"
                                  >
                                    削除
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
                                className="h-8 px-3 inline-flex items-center rounded-[3px] border border-[var(--brand)] bg-white text-[12px] font-bold text-[var(--brand)] hover:bg-[var(--brand-tint)] cursor-pointer"
                              >
                                行を追加
                              </button>
                            </div>

                            <div className="space-y-2">
                              <span className="block text-[13px] font-bold text-black">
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
                                    className="glass-input flex-1 h-10 px-3 rounded-[3px] text-sm text-black"
                                  />
                                  <button
                                    type="button"
                                    disabled={(q.columns?.length ?? 0) <= 1}
                                    onClick={() =>
                                      updateQuestion(index, {
                                        columns: (q.columns ?? []).filter((_, idx) => idx !== cIdx),
                                      })
                                    }
                                    className="h-8 px-2.5 rounded-[3px] border border-[#C83232] bg-white text-[12px] font-bold text-[#B42323] hover:bg-[#FDF2F2] disabled:opacity-35 cursor-pointer whitespace-nowrap"
                                  >
                                    削除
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
                                className="h-8 px-3 inline-flex items-center rounded-[3px] border border-[var(--brand)] bg-white text-[12px] font-bold text-[var(--brand)] hover:bg-[var(--brand-tint)] cursor-pointer"
                              >
                                列を追加
                              </button>
                            </div>
                          </div>

                          {cType === 'choice_grid' && (
                            <label className="min-h-[40px] inline-flex items-center gap-2 text-sm font-medium text-black cursor-pointer pt-2 border-t border-[#D9DEDC]">
                              <input
                                type="checkbox"
                                checked={Boolean(q.limitOnePerColumn)}
                                onChange={(e) =>
                                  updateQuestion(index, { limitOnePerColumn: e.target.checked })
                                }
                                className="w-4 h-4 rounded-[3px] text-blue-600"
                              />
                              <span>1列につき1つの回答のみに制限する（重複不可）</span>
                            </label>
                          )}
                        </div>
                      )}

                      {/* Date Configuration */}
                      {cType === 'date' && (
                        <div className="glass-subcard rounded-[3px] p-4 flex flex-wrap items-center gap-5">
                          <label className="min-h-[40px] inline-flex items-center gap-2 text-sm font-medium text-black cursor-pointer">
                            <input
                              type="checkbox"
                              checked={q.includeYear !== false}
                              onChange={(e) =>
                                updateQuestion(index, { includeYear: e.target.checked })
                              }
                              className="w-4 h-4 rounded-[3px] text-blue-600"
                            />
                            <span>年（YYYY）を含める</span>
                          </label>
                          <label className="min-h-[40px] inline-flex items-center gap-2 text-sm font-medium text-black cursor-pointer">
                            <input
                              type="checkbox"
                              checked={Boolean(q.includeTime)}
                              onChange={(e) =>
                                updateQuestion(index, { includeTime: e.target.checked })
                              }
                              className="w-4 h-4 rounded-[3px] text-blue-600"
                            />
                            <span>時刻も入力させる</span>
                          </label>
                        </div>
                      )}

                      {/* Time Configuration */}
                      {cType === 'time' && (
                        <div className="glass-subcard rounded-[3px] p-4">
                          <label className="block text-[13px] font-semibold text-black mb-1.5">
                            入力形式
                          </label>
                          <select
                            value={q.timeMode ?? 'time'}
                            onChange={(e) =>
                              updateQuestion(index, { timeMode: e.target.value as TimeMode })
                            }
                            className="glass-input h-11 px-3 rounded-[3px] text-sm text-black"
                          >
                            <option value="time">時刻（時・分 / HH:MM）</option>
                            <option value="duration">経過時間（時間・分・秒 / HH:MM:SS）</option>
                          </select>
                        </div>
                      )}

                      {/* File Upload Configuration (up to 25MB) */}
                      {cType === 'file_upload' && (
                        <div className="glass-subcard rounded-[3px] p-4 space-y-3">
                          <div>
                            <span className="block text-[13px] font-bold text-black mb-2">
                              許可するファイル形式
                            </span>
                            <div className="flex flex-wrap gap-3.5">
                              {FILE_CATEGORY_LABELS.map((cat) => {
                                const current = q.allowedFileTypes ?? ['any'];
                                const checked = current.includes(cat.key);
                                return (
                                  <label
                                    key={cat.key}
                                    className="inline-flex items-center gap-2 text-sm text-black cursor-pointer"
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
                                      className="w-4 h-4 rounded-[3px] text-blue-600"
                                    />
                                    <span>{cat.label}</span>
                                  </label>
                                );
                              })}
                            </div>
                          </div>

                          <div className="grid grid-cols-2 gap-3">
                            <div>
                              <label className="block text-[13px] font-semibold text-black mb-1">
                                最大ファイル数
                              </label>
                              <div className="relative">
                                <select
                                  value={q.maxFiles ?? 5}
                                  onChange={(e) =>
                                    updateQuestion(index, { maxFiles: Number(e.target.value) })
                                  }
                                  className="glass-input w-full h-9 px-2.5 rounded-[3px] text-[13px] text-[#222222] tabular-nums cursor-pointer"
                                >
                                  {[1, 2, 3, 4, 5, 8, 10].map((n) => (
                                    <option key={n} value={n}>
                                      {n} ファイル{n > 1 ? '（複数可）' : '（単一）'}
                                    </option>
                                  ))}
                                </select>
                              </div>
                            </div>
                            <div>
                              <label className="block text-[13px] font-semibold text-black mb-1">
                                1ファイル上限サイズ
                              </label>
                              <div>
                                <select
                                  value={q.maxFileSizeMb ?? 25}
                                  onChange={(e) =>
                                    updateQuestion(index, { maxFileSizeMb: Number(e.target.value) })
                                  }
                                  className="glass-input w-full h-9 px-2.5 rounded-[3px] text-[13px] text-[#222222] tabular-nums cursor-pointer"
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
                        </div>
                      )}
                      {/* Electronic Signature Configuration */}
                      {cType === 'signature' && (
                        <div className="glass-subcard rounded-[3px] p-4">
                          <div>
                            <label className="block text-[13px] font-semibold text-black mb-1">
                              許可する署名方法
                            </label>
                            <select
                              value={q.signatureMode ?? 'both'}
                              onChange={(e) =>
                                updateQuestion(index, {
                                  signatureMode: e.target.value as SignatureMode,
                                })
                              }
                              className="glass-input w-full sm:w-auto h-11 px-3 rounded-[3px] text-sm text-black"
                            >
                              <option value="both">手書き署名・文字入力署名の両方</option>
                              <option value="draw">手書き署名のみ（指・マウス・ペン）</option>
                              <option value="type">文字入力署名のみ（書体選択）</option>
                            </select>
                          </div>
                        </div>
                      )}
                            </div>

                            {/* Smart inline + insert trigger between questions */}
                            {canEditSurvey && (
                              <div
                                data-inline-insert-area="true"
                                className="py-2 flex flex-col items-stretch group"
                              >
                                <div className="relative w-full flex items-center justify-center">
                                  <div className="absolute inset-x-4 top-1/2 -translate-y-1/2 h-px bg-slate-200/80 group-hover:bg-blue-300/80 transition-colors" />
                                  <button
                                    type="button"
                                    onClick={() =>
                                      setInlineInsertAt((prev) =>
                                        prev === index + 1 ? null : index + 1
                                      )
                                    }
                                    aria-label={`質問 ${index + 1} の直後に新しい項目を追加`}
                                    aria-expanded={isInlineOpenHere}
                                    className={`relative z-10 inline-flex items-center h-8 px-3 rounded-[3px] border text-[11px] font-bold cursor-pointer ${
                                      isInlineOpenHere
                                        ? 'bg-[var(--brand)] border-[var(--brand)] text-white'
                                        : 'bg-white border-[#8B9793] text-[#222222] hover:border-[var(--brand)] hover:text-[var(--brand)] hover:bg-[var(--brand-tint)]'
                                    }`}
                                  >
                                    {isInlineOpenHere ? '閉じる' : 'ここに質問を追加'}
                                  </button>
                                </div>

                                {isInlineOpenHere && (
                                  <div className="px-4 sm:px-0">
                                    <InlineQuestionTypePicker
                                      heading={`質問 ${index + 1} の直後に挿入`}
                                      onSelect={(t) => insertQuestionAt(index + 1, t)}
                                      onClose={() => setInlineInsertAt(null)}
                                    />
                                  </div>
                                )}
                              </div>
                            )}
                          </div>
                        )}
                      </QuestionReorderItem>
                    );
                  })}
                </AnimatePresence>
              </Reorder.Group>
            </div>
          </section>
        </div>

        {/* Aside: Permalink & Publishing Controls */}
        <aside
          className={`lg:col-span-4 min-w-0 space-y-6 lg:sticky lg:top-20 ${
            mobileSection === 'settings' ? 'block' : 'hidden lg:block'
          }`}
        >
          <section className="bg-white border-y sm:border border-[#D9DEDC] rounded-[3px]  shadow-none p-4 sm:p-6 space-y-4">
            <div className="flex items-center justify-between gap-2">
              <h2 className="text-base font-bold text-black">回答用URL（パーマリンク）</h2>
              <button
                type="button"
                onClick={() => setSlug(generateRandomSlug(8))}
                className="h-8 px-2.5 inline-flex items-center rounded-[3px] border border-[#8B9793] bg-white hover:bg-[#ECEFEE] text-[12px] font-bold text-[#222222] cursor-pointer"
              >
                自動生成
              </button>
            </div>

            <div>
              <label
                htmlFor="survey-slug"
                className="block text-sm font-semibold text-black mb-1.5"
              >
                URLスラッグ（半角英小文字・数字・ハイフン）
              </label>
              <div
                className={`glass-input flex items-center rounded-[3px] overflow-hidden ${
                  fieldErrors.slug ? 'border-[#C83232] ring-2 ring-red-200' : ''
                }`}
              >
                <span className="px-3 text-sm font-notosans text-black border-r border-[#C5CECA] select-none">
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
                  className="flex-1 h-11 px-3 bg-transparent font-notosans text-sm text-black placeholder:text-gray-500 focus:outline-none"
                />
              </div>

              <div className="mt-2 min-h-[22px] text-sm">
                {fieldErrors.slug ? (
                  <span className="text-[#B42323] font-bold">{fieldErrors.slug}</span>
                ) : checkingSlug ? (
                  <span className="text-[#333333]">重複を確認しています...</span>
                ) : slugCheck?.valid && slugCheck.available ? (
                  <span className="text-[#16835B] font-bold">このURLは利用できます</span>
                ) : slugCheck ? (
                  <span className="text-[#B42323] font-bold">{slugCheck.reason}</span>
                ) : null}
              </div>
            </div>

            <div className="pt-3 border-t border-[#D9DEDC] text-sm text-black space-y-2.5">
              <div className="font-notosans text-[13px] break-words [overflow-wrap:anywhere] text-black bg-slate-100/80 px-3 py-2 rounded-[3px]">
                {origin}/s/{slug || '...'}
              </div>
              {Boolean(publishedSlug || slug) && (
                <div className="flex flex-wrap items-center gap-2">
                  <button
                    type="button"
                    onClick={() => setQrModalOpen(true)}
                    className="flex-1 h-9 px-3 inline-flex items-center justify-center text-[12px] font-bold text-[var(--brand)] bg-white border border-[var(--brand)] rounded-[3px] hover:bg-[var(--brand-tint)] cursor-pointer whitespace-nowrap"
                  >
                    QRコードを生成
                  </button>
                  <a
                    href={`/s/${publishedSlug || slug}`}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="h-9 px-3 inline-flex items-center justify-center text-[12px] font-bold text-[#222222] bg-white border border-[#9FB0A8] rounded-[3px] hover:bg-[var(--brand-tint-soft)] hover:border-[var(--brand)] hover:text-[var(--brand)] whitespace-nowrap"
                  >
                    別タブで開く
                  </a>
                </div>
              )}
            </div>
          </section>

          <section className="bg-white border-y sm:border border-[#D9DEDC] rounded-[3px]  shadow-none p-4 sm:p-6 space-y-4">
            <h2 className="text-base font-bold text-black">公開設定・回答期限</h2>

            <div>
              <label
                htmlFor="survey-status"
                className="block text-sm font-semibold text-black mb-1.5"
              >
                公開ステータス
              </label>
              <div>
                <select
                  id="survey-status"
                  value={status}
                  disabled={!canEditSurvey}
                  onChange={(e) => setStatus(e.target.value as SurveyStatus)}
                  className="glass-input w-full h-9 px-3 rounded-[3px] text-[13px] font-bold text-[#222222] cursor-pointer disabled:opacity-70"
                >
                  <option value="draft">下書き（非公開・回答不可）</option>
                  <option value="published">公開中（回答を受け付ける）</option>
                  <option value="closed">受付終了（回答を締め切る）</option>
                </select>
              </div>
            </div>

            <div>
              <label
                htmlFor="survey-closes-at"
                className="block text-sm font-semibold text-black mb-1.5"
              >
                回答締め切り日時（任意）
              </label>
              <input
                id="survey-closes-at"
                type="datetime-local"
                value={closesAtLocal}
                onChange={(e) => setClosesAtLocal(e.target.value)}
                className="glass-input w-full h-11 px-3.5 rounded-[3px] text-sm text-black"
              />
              {closesAtLocal && (
                <button
                  type="button"
                  onClick={() => setClosesAtLocal('')}
                  className="mt-2 min-h-[40px] text-sm font-semibold text-black hover:text-[var(--brand)] cursor-pointer"
                >
                  締め切り日時をクリア
                </button>
              )}
            </div>
          </section>

          <section className="bg-white border-y sm:border border-[#D9DEDC] rounded-[3px] shadow-none p-4 sm:p-6 space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h2 className="text-base font-bold text-black">フォーム別テーマカラー</h2>
              <span className="text-[12px] font-medium text-[#222222]">
                {themeColor ? `個別設定: ${themeColor}` : 'システム共通色を使用'}
              </span>
            </div>

            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                disabled={!canEditSurvey}
                onClick={() => {
                  setThemeColor(null);
                  setThemeColorHexInput(DEFAULT_THEME_COLOR);
                }}
                className={`h-9 px-3 rounded-[3px] border text-[12px] font-bold cursor-pointer disabled:opacity-60 transition-colors ${
                  themeColor === null
                    ? 'border-[#222222] bg-[#F4F6F5] text-[#222222]'
                    : 'border-[#C4D0CA] bg-white text-[#222222] hover:bg-[#F8FAF9]'
                }`}
              >
                {themeColor === null ? '✓ ' : ''}システム共通色を使用
              </button>
            </div>

            <div className="grid grid-cols-2 sm:grid-cols-3 gap-2">
              {THEME_COLOR_PRESETS.map((preset) => {
                const selected = themeColor !== null && themeColor.toUpperCase() === preset.color.toUpperCase();
                return (
                  <button
                    key={preset.color}
                    type="button"
                    disabled={!canEditSurvey}
                    onClick={() => {
                      const next = preset.color.toUpperCase();
                      setThemeColor(next);
                      setThemeColorHexInput(next);
                    }}
                    className={`h-9 px-2.5 rounded-[3px] border text-left flex items-center gap-2 text-[12px] font-semibold cursor-pointer disabled:opacity-60 transition-colors ${
                      selected
                        ? 'border-[#222222] bg-[#F4F6F5] text-[#222222]'
                        : 'border-[#C4D0CA] bg-white text-[#444444] hover:bg-[#F8FAF9]'
                    }`}
                  >
                    <span
                      aria-hidden="true"
                      className="w-4 h-4 rounded-[3px] border border-black/15 shrink-0 inline-flex items-center justify-center text-[10px] font-bold text-white"
                      style={{ backgroundColor: preset.color }}
                    >
                      {selected ? '✓' : ''}
                    </span>
                    <span className="truncate">{preset.label}</span>
                  </button>
                );
              })}
            </div>

            <div className="flex flex-wrap items-center gap-2.5 pt-0.5">
              <label
                htmlFor="survey-theme-color-picker"
                className="text-[12px] font-semibold text-[#222222]"
              >
                カスタム色:
              </label>
              <input
                id="survey-theme-color-picker"
                type="color"
                disabled={!canEditSurvey}
                value={themeColor ?? (isValidHexColor(themeColorHexInput) ? themeColorHexInput : DEFAULT_THEME_COLOR)}
                onChange={(e) => {
                  const next = e.target.value.toUpperCase();
                  setThemeColor(next);
                  setThemeColorHexInput(next);
                }}
                className="h-9 w-11 p-0.5 rounded-[3px] border border-[#9FB0A8] bg-white cursor-pointer disabled:opacity-60"
              />
              <input
                aria-label="フォームテーマカラーのカラーコード"
                type="text"
                maxLength={7}
                disabled={!canEditSurvey}
                value={themeColorHexInput}
                onChange={(e) => {
                  const raw = e.target.value;
                  setThemeColorHexInput(raw);
                  const trimmed = raw.trim();
                  const withHash = trimmed.startsWith('#') ? trimmed : `#${trimmed}`;
                  if (isValidHexColor(withHash)) {
                    setThemeColor(withHash.toUpperCase());
                  }
                }}
                placeholder="#004B34"
                className="glass-input w-24 h-9 px-2 font-mono text-[12px] text-[#222222] disabled:opacity-60"
              />
            </div>

            {(() => {
              const activeGlobalBrand =
                typeof document !== 'undefined'
                  ? getComputedStyle(document.documentElement).getPropertyValue('--brand').trim()
                  : '';
              const fallbackBrand = isValidHexColor(activeGlobalBrand)
                ? activeGlobalBrand
                : DEFAULT_THEME_COLOR;
              const previewPalette = computeThemePalette(themeColor ?? fallbackBrand);
              return (
                <div className="p-3 border border-[#D1DAD5] rounded-[3px] bg-white space-y-2">
                  <div className="text-[11px] font-semibold text-[#666666]">
                    {themeColor ? 'このフォームのプレビュー' : 'プレビュー（システム共通色）'}
                  </div>
                  <div
                    className="pl-2.5 text-[14px] font-bold text-[#222222] truncate"
                    style={{ borderLeft: `4px solid ${previewPalette.brand}` }}
                  >
                    {title.trim() || 'フォームタイトル'}
                  </div>
                  <div
                    className="px-2.5 py-1.5 text-[12px] text-[#333333] border"
                    style={{
                      backgroundColor: previewPalette.tintSoft,
                      borderColor: previewPalette.borderSoft,
                    }}
                  >
                    案内文ボックスの背景色
                  </div>
                  <div className="flex items-center justify-between gap-2 pt-0.5">
                    <span className="text-[13px] font-bold text-[#C83232] tabular-nums">
                      ¥10,000
                    </span>
                    <span
                      className="h-8 px-3 rounded-[3px] text-[11px] font-bold text-white inline-flex items-center"
                      style={{ backgroundColor: previewPalette.brand }}
                    >
                      送信・お支払いへ進む
                    </span>
                  </div>
                </div>
              );
            })()}
          </section>

          <section className="bg-white border-y sm:border border-[#D9DEDC] rounded-[3px]  shadow-none p-4 sm:p-6 space-y-4">
            <h2 className="text-[15px] font-bold text-[#222222] border-l-4 border-[var(--brand)] pl-2">
              メール通知設定
            </h2>

            <label className="flex items-center gap-2.5 text-sm font-semibold text-black cursor-pointer select-none min-h-[40px]">
              <input
                type="checkbox"
                checked={notifyEnabled}
                onChange={(e) => setNotifyEnabled(e.target.checked)}
                className="w-5 h-5 rounded-[3px] accent-blue-600 cursor-pointer shrink-0"
              />
              <span>回答受信時にメール通知を送信する</span>
            </label>

            {notifyEnabled && (
              <div className="space-y-1.5">
                <label
                  htmlFor="survey-notify-recipients"
                  className="block text-sm font-semibold text-black"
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
                  placeholder="name@example.com"
                  className={`glass-input w-full h-11 px-3.5 rounded-[3px] text-sm font-notosans text-black placeholder:text-gray-500 ${
                    fieldErrors.notifyRecipients ? 'border-[#C83232] ring-2 ring-red-200' : ''
                  }`}
                />
                {fieldErrors.notifyRecipients && (
                  <p className="text-[12px] font-bold text-[#B42323]">
                    {fieldErrors.notifyRecipients}
                  </p>
                )}
              </div>
            )}

            <div className="pt-3 border-t border-[#D9DEDC] space-y-1.5">
              <label className="flex items-start gap-2.5 text-sm font-semibold text-black cursor-pointer select-none">
                <input
                  id="survey-send-respondent-copy"
                  type="checkbox"
                  checked={sendRespondentCopy}
                  onChange={(e) => setSendRespondentCopy(e.target.checked)}
                  className="mt-0.5 w-5 h-5 rounded-[3px] accent-blue-600 cursor-pointer shrink-0"
                />
                <span>回答者に回答内容の控え・添付書類をメール送信する</span>
              </label>
              {sendRespondentCopy && (
                <p className="text-xs text-black pl-7">
                  ※ 設問内の「メールアドレス」欄に入力されたアドレス宛に自動配信されます。
                </p>
              )}
            </div>

            <div className="pt-3 border-t border-[#D9DEDC] space-y-1.5">
              <label
                htmlFor="survey-notify-format"
                className="block text-sm font-semibold text-black"
              >
                通知・控えメール形式
              </label>
              <div>
                <select
                  id="survey-notify-format"
                  value={notifyEmailFormat}
                  disabled={!canEditSurvey}
                  onChange={(e) =>
                    setNotifyEmailFormat(e.target.value as SurveyNotificationEmailFormat)
                  }
                  className="glass-input w-full h-9 px-3 rounded-[3px] text-[13px] font-bold text-[#222222] cursor-pointer disabled:opacity-70"
                >
                  <option value="default">SMTP共通設定に従う</option>
                  <option value="html">HTMLメール（デザイン付き）</option>
                  <option value="plain">プレーンテキスト（テキストのみ）</option>
                </select>
              </div>
            </div>
          </section>

          <section id="survey-payment-section" className="bg-white border-y sm:border border-[#A8B3AF] rounded-[3px] shadow-none p-4 sm:p-5 space-y-4">
            <h2 className="text-[15px] font-bold text-[#222222] border-l-4 border-[var(--brand)] pl-2">
              オンライン決済・領収書設定
            </h2>

            <label className="flex items-start gap-2.5 text-sm font-semibold text-black cursor-pointer select-none min-h-[40px]">
              <input
                id="survey-payment-enabled"
                type="checkbox"
                disabled={!canEditSurvey || formMode === 'payment_only'}
                checked={formMode === 'payment_only' ? true : payment.enabled}
                onChange={(e) => {
                  clearFieldError('payment');
                  setPayment((prev) => ({
                    ...prev,
                    enabled: e.target.checked,
                    itemName: prev.itemName || title.trim() || 'フォーム利用・回答費用',
                  }));
                }}
                className="mt-0.5 w-5 h-5 rounded-[3px] accent-[var(--brand)] cursor-pointer shrink-0"
              />
              <span>
                {formMode === 'payment_only'
                  ? '決済専用ページ（ドメイン内カード決済が常時有効）'
                  : '回答送信後にオンライン決済（ドメイン内カード決済）を行う'}
              </span>
            </label>

            {(payment.enabled || formMode === 'payment_only') && (
              <div className="space-y-3.5 pt-2 border-t border-[#D9DEDC]">
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <div>
                    <label
                      htmlFor="survey-payment-currency"
                      className="block text-xs font-semibold text-black mb-1"
                    >
                      通貨
                    </label>
                    <div>
                      <select
                        id="survey-payment-currency"
                        disabled={!canEditSurvey}
                        value={payment.currency}
                        onChange={(e) => {
                          clearFieldError('payment');
                          const nextCurrency = e.target.value as SupportedCurrency;
                          setPayment((prev) => ({
                            ...prev,
                            currency: nextCurrency,
                            amount:
                              nextCurrency === 'usd' && prev.amount === 1000
                                ? 10
                                : nextCurrency === 'jpy' && prev.amount === 10
                                  ? 1000
                                  : prev.amount,
                          }));
                        }}
                        className="glass-input w-full h-9 px-3 rounded-[3px] text-[13px] font-bold text-[#222222] cursor-pointer disabled:opacity-70"
                      >
                        <option value="jpy">日本円 (JPY ¥)</option>
                        <option value="usd">米ドル (USD $)</option>
                      </select>
                    </div>
                  </div>

                  <div>
                    <label
                      htmlFor="survey-payment-amount"
                      className="block text-xs font-semibold text-black mb-1"
                    >
                      請求金額（税込）
                    </label>
                    <input
                      id="survey-payment-amount"
                      type="number"
                      min={payment.currency === 'jpy' ? 50 : 1}
                      max={payment.currency === 'jpy' ? 9999999 : 99999}
                      step={1}
                      disabled={!canEditSurvey}
                      value={payment.amount}
                      onChange={(e) => {
                        clearFieldError('payment');
                        const val = Number.parseInt(e.target.value || '0', 10);
                        setPayment((prev) => ({
                          ...prev,
                          amount: Number.isNaN(val) ? 0 : val,
                        }));
                      }}
                      className="glass-input w-full h-11 px-3 rounded-[3px] text-sm font-semibold text-black tabular-nums"
                    />
                  </div>
                </div>

                <div>
                  <label
                    htmlFor="survey-payment-item"
                    className="block text-xs font-semibold text-black mb-1"
                  >
                    品目名（領収書の但し書き） <span className="text-[#C83232] font-bold">（必須）</span>
                  </label>
                  <input
                    id="survey-payment-item"
                    type="text"
                    disabled={!canEditSurvey}
                    value={payment.itemName}
                    onChange={(e) => {
                      clearFieldError('payment');
                      setPayment((prev) => ({ ...prev, itemName: e.target.value }));
                    }}
                    placeholder="例: セミナー参加費 / 調査協力費用"
                    className="glass-input w-full h-11 px-3.5 rounded-[3px] text-sm text-black placeholder:text-gray-500"
                  />
                </div>

                <div>
                  <label
                    htmlFor="survey-payment-tax"
                    className="block text-xs font-semibold text-black mb-1"
                  >
                    適用消費税率（領収書内訳）
                  </label>
                  <div>
                    <select
                      id="survey-payment-tax"
                      disabled={!canEditSurvey}
                      value={payment.taxRatePercent}
                      onChange={(e) => {
                        const rate = Number(e.target.value);
                        setPayment((prev) => ({
                          ...prev,
                          taxRatePercent: rate === 0 || rate === 8 ? rate : 10,
                        }));
                      }}
                      className="glass-input w-full h-9 px-3 rounded-[3px] text-[13px] font-bold text-[#222222] cursor-pointer disabled:opacity-70"
                    >
                      <option value={10}>10%（標準税率）</option>
                      <option value={8}>8%（軽減税率）</option>
                      <option value={0}>0%（非課税・対象外）</option>
                    </select>
                  </div>
                </div>

                <label className="flex items-start gap-2.5 text-sm font-semibold text-black cursor-pointer select-none">
                  <input
                    id="survey-payment-show-payer-name"
                    type="checkbox"
                    disabled={!canEditSurvey}
                    checked={payment.showPayerName !== false}
                    onChange={(e) =>
                      setPayment((prev) => ({ ...prev, showPayerName: e.target.checked }))
                    }
                    className="mt-0.5 w-5 h-5 rounded-[3px] accent-[var(--brand)] cursor-pointer shrink-0"
                  />
                  <span>お支払い者名・社名（領収書宛名）の入力欄を表示する（任意入力）</span>
                </label>

                <label className="flex items-start gap-2.5 text-sm font-semibold text-black cursor-pointer select-none">
                  <input
                    id="survey-payment-receipt"
                    type="checkbox"
                    disabled={!canEditSurvey}
                    checked={payment.issueReceipt}
                    onChange={(e) =>
                      setPayment((prev) => ({ ...prev, issueReceipt: e.target.checked }))
                    }
                    className="mt-0.5 w-5 h-5 rounded-[3px] accent-[var(--brand)] cursor-pointer shrink-0"
                  />
                  <span>決済完了後に回答者・管理者へ領収書PDFの発行を許可する</span>
                </label>

                {payment.issueReceipt && (
                  <label className="flex items-start gap-2.5 text-sm font-semibold text-black cursor-pointer select-none pl-2">
                    <input
                      id="survey-payment-receipt-email"
                      type="checkbox"
                      disabled={!canEditSurvey}
                      checked={payment.sendReceiptEmail !== false}
                      onChange={(e) =>
                        setPayment((prev) => ({ ...prev, sendReceiptEmail: e.target.checked }))
                      }
                      className="mt-0.5 w-5 h-5 rounded-[3px] accent-[var(--brand)] cursor-pointer shrink-0"
                    />
                    <span>決済完了時にお支払い者へPDF領収書メールを自動送付する</span>
                  </label>
                )}

                <div className="rounded-[3px] bg-slate-100 px-3.5 py-2.5 text-xs text-black space-y-1">
                  <div className="font-bold text-[#222222] tabular-nums">
                    請求額プレビュー:{' '}
                    <span className="text-[#C83232]">
                      {formatCurrencyAmount(payment.amount, payment.currency)}
                    </span>
                  </div>
                  <p>
                    ※ 利用には
                    <button
                      type="button"
                      onClick={() => onNavigate('/admin/settings?tab=stripe')}
                      className="mx-1 font-bold text-[var(--brand)] hover:underline cursor-pointer"
                    >
                      システム設定（Stripe）
                    </button>
                    のキー設定が必要です。
                  </p>
                </div>

                {fieldErrors.payment && (
                  <p className="text-[12px] font-bold text-[#B42323]">
                    {fieldErrors.payment}
                  </p>
                )}
              </div>
            )}
          </section>

          <section className="bg-white border-y sm:border border-[#A8B3AF] rounded-[3px] shadow-none p-4 sm:p-5 space-y-3.5">
            <h2 className="text-[15px] font-bold text-[#222222] border-l-4 border-[var(--brand)] pl-2">
              Cloudflare Turnstile（ボット対策）
            </h2>

            <div>
              <label
                htmlFor="survey-turnstile-mode"
                className="block text-sm font-semibold text-black mb-1.5"
              >
                認証ポリシー
              </label>
              <div>
                <select
                  id="survey-turnstile-mode"
                  value={security.turnstileMode}
                  disabled={!canEditSurvey}
                  onChange={(e) =>
                    setSecurity({
                      turnstileMode: e.target.value as SurveyTurnstileMode,
                    })
                  }
                  className="glass-input w-full h-9 px-3 rounded-[3px] text-[13px] font-bold text-[#222222] cursor-pointer disabled:opacity-70"
                >
                  <option value="default">管理画面の全体設定に従う</option>
                  <option value="required">このフォームでTurnstile認証を必須にする</option>
                  <option value="disabled">このフォームでは無効にする</option>
                </select>
              </div>
              <p className="mt-2 text-xs text-black">
                ※ 有効化には
                <button
                  type="button"
                  onClick={() => onNavigate('/admin/settings?tab=cloudflare')}
                  className="mx-1 font-bold text-[var(--brand)] hover:underline cursor-pointer"
                >
                  システム設定（Cloudflare連携）
                </button>
                のキー設定が必要です。
              </p>
            </div>
          </section>
        </aside>
      </form>

      {internalId && (
        <SurveyShareModal
          open={shareOpen}
          token={token}
          surveyId={internalId}
          surveyTitle={title}
          surveySlug={publishedSlug || slug}
          surveyStatus={publishedStatus}
          currentUserEmail={currentUser?.email}
          onClose={() => setShareOpen(false)}
        />
      )}

      <SurveyQrModal
        open={qrModalOpen}
        surveyTitle={title}
        surveyUrl={`${origin}/s/${publishedSlug || slug}`}
        surveySlug={publishedSlug || slug}
        surveyStatus={publishedStatus}
        themeColor={themeColor}
        onClose={() => setQrModalOpen(false)}
      />

      <SurveyPreviewModal
        open={previewOpen}
        surveyTitle={title}
        previewData={previewData}
        themeColor={themeColor}
        onClose={() => setPreviewOpen(false)}
      />

      {(() => {
        const targetRefFile = editingSigFileId
          ? referenceFiles.find((f) => f.id === editingSigFileId)
          : undefined;
        if (!targetRefFile || !internalId) return null;
        return (
          <PdfSignaturePositionModal
            open={Boolean(targetRefFile)}
            fileName={targetRefFile.fileName}
            initialSlots={targetRefFile.signatureSlots ?? []}
            initialAllowRespondentDirectSign={Boolean(targetRefFile.allowRespondentDirectSign)}
            initialAllowRespondentFreeSign={Boolean(targetRefFile.allowRespondentFreeSign)}
            issuerSignatureDataUrl={sealSettingsCache?.signatureImageDataUrl ?? null}
            issuerSealDataUrl={sealSettingsCache?.sealImageDataUrl ?? null}
            fetchPdfBytes={fetchAdminRawPdfBytes}
            onClose={() => setEditingSigFileId(null)}
            onSave={(res: {
              signatureSlots: PdfSignatureSlot[];
              allowRespondentDirectSign: boolean;
              allowRespondentFreeSign: boolean;
            }) => {
              updateReferenceFile(targetRefFile.id, {
                signatureSlots: res.signatureSlots,
                allowRespondentDirectSign: res.allowRespondentDirectSign,
                allowRespondentFreeSign: res.allowRespondentFreeSign,
              });
              setEditingSigFileId(null);
            }}
          />
        );
      })()}
    </main>
  );
}
