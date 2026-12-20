import type {
  AllowedFileCategory,
  AnswerValue,
  CanonicalQuestionType,
  DailyTrendPoint,
  OtherChoiceAnswer,
  OtherMultiChoiceAnswer,
  PdfSignatureSlot,
  PdfSignatureSlotKind,
  PublishedSurveySnapshot,
  Question,
  QuestionAnalytics,
  QuestionType,
  ReceiptIssuerInfo,
  ReferenceSealPosition,
  ResponsePaymentSummary,
  SignatureAnswerItem,
  SignatureAnswerValue,
  SignedPdfDocumentRecord,
  SignedPdfSignaturePlacement,
  Survey,
  SurveyCollaboratorPermissions,
  SurveyCollaboratorRole,
  SurveyFormMode,
  SurveyNotificationConfig,
  SurveyPaymentConfig,
  SurveyReferenceFile,
  SurveyResponseRecord,
  SurveySection,
  SurveySecurityConfig,
  SupportedCurrency,
  UploadedFileItem,
} from '../types/survey.js';

export const RESERVED_SLUGS = new Set([
  'admin',
  'api',
  's',
  'new',
  'edit',
  'login',
  'logout',
  'assets',
  'health',
  'favicon.ico',
]);

export const SLUG_PATTERN = /^[a-z0-9](?:[a-z0-9-]{1,62}[a-z0-9])?$/;

export const OTHER_OPTION_TOKEN = '__other__';

export const QUESTION_TYPE_LABELS: Record<CanonicalQuestionType, string> = {
  full_name: '氏名',
  email: 'メールアドレス',
  short_text: '記述式',
  paragraph: '段落',
  radio: 'ラジオボタン',
  checkbox: 'チェックボックス',
  dropdown: 'プルダウン',
  linear_scale: '均等目盛',
  icon_rating: '評価',
  choice_grid: '選択式（グリッド）',
  checkbox_grid: 'チェックボックス（グリッド）',
  date: '日付',
  time: '時刻',
  file_upload: 'ファイルのアップロード',
  signature: '電子署名',
};

export function toCanonicalType(type: QuestionType): CanonicalQuestionType {
  if (type === 'single_choice') return 'radio';
  if (type === 'multiple_choice') return 'checkbox';
  if (type === 'rating') return 'linear_scale';
  if (type === 'text') return 'paragraph';
  return type;
}

export function normalizeSlug(raw: string): string {
  return raw
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9-]+/g, '-')
    .replace(/-{2,}/g, '-')
    .replace(/^-+|-+$/g, '');
}

export function validateSlugFormat(raw: string): { valid: boolean; normalized: string; reason?: string } {
  const trimmed = raw.trim().toLowerCase();
  if (!trimmed) {
    return { valid: false, normalized: '', reason: 'パーマリンクを入力してください。' };
  }
  if (trimmed.length < 3 || trimmed.length > 64) {
    return {
      valid: false,
      normalized: trimmed,
      reason: '3〜64文字の半角英小文字・数字・ハイフンで入力してください。',
    };
  }
  if (!SLUG_PATTERN.test(trimmed)) {
    return {
      valid: false,
      normalized: trimmed,
      reason: '半角英小文字・数字・ハイフンのみ使用できます（先頭・末尾のハイフン不可）。',
    };
  }
  if (RESERVED_SLUGS.has(trimmed)) {
    return {
      valid: false,
      normalized: trimmed,
      reason: 'この文字列はシステム予約語のため使用できません。',
    };
  }
  return { valid: true, normalized: trimmed };
}

export function generateRandomSlug(length = 8): string {
  const alphabet = 'abcdefghjkmnpqrstuvwxyz23456789';
  const bytes = new Uint8Array(length);
  if (typeof globalThis.crypto !== 'undefined' && globalThis.crypto.getRandomValues) {
    globalThis.crypto.getRandomValues(bytes);
  } else {
    for (let i = 0; i < length; i++) {
      bytes[i] = Math.floor(Math.random() * 256);
    }
  }
  let out = '';
  for (let i = 0; i < length; i++) {
    out += alphabet[bytes[i] % alphabet.length];
  }
  return out;
}

export function isSurveyExpired(closesAt: string | null | undefined, now = new Date()): boolean {
  if (!closesAt) return false;
  const parsed = new Date(closesAt);
  if (Number.isNaN(parsed.getTime())) return false;
  return parsed.getTime() <= now.getTime();
}

// Pack sections, questions, formMode, notification, payment, security, referenceFiles, publishedSnapshot & draftSlug inside questions_json cleanly without breaking SQL/D1 schemas
export function serializeSurveyPayload(
  questions: Question[],
  sections?: SurveySection[],
  notification?: SurveyNotificationConfig,
  publishedSnapshot?: PublishedSurveySnapshot | null,
  draftSlug?: string | null,
  payment?: SurveyPaymentConfig,
  security?: SurveySecurityConfig,
  formMode?: SurveyFormMode,
  referenceFiles?: SurveyReferenceFile[],
  themeColor?: string | null
): string {
  const normalizedFormMode: SurveyFormMode = formMode === 'payment_only' ? 'payment_only' : 'survey';
  const normalizedThemeColor =
    typeof themeColor === 'string' && /^#[0-9A-Fa-f]{6}$/.test(themeColor.trim())
      ? themeColor.trim().toUpperCase()
      : null;
  const hasRefFiles = Array.isArray(referenceFiles) && referenceFiles.length > 0;
  if (
    (sections && sections.length > 0) ||
    notification ||
    payment ||
    security ||
    hasRefFiles ||
    normalizedThemeColor ||
    normalizedFormMode !== 'survey' ||
    publishedSnapshot !== undefined ||
    (typeof draftSlug === 'string' && draftSlug.trim().length > 0)
  ) {
    return JSON.stringify({
      ...(normalizedFormMode !== 'survey' ? { formMode: normalizedFormMode } : {}),
      ...(normalizedThemeColor ? { themeColor: normalizedThemeColor } : {}),
      sections: sections && sections.length > 0 ? sections : [{ id: 'sec_1', title: 'セクション 1' }],
      questions,
      ...(hasRefFiles ? { referenceFiles } : {}),
      ...(notification ? { notification } : {}),
      ...(payment ? { payment } : {}),
      ...(security ? { security } : {}),
      ...(publishedSnapshot !== undefined ? { publishedSnapshot } : {}),
      ...(typeof draftSlug === 'string' && draftSlug.trim() ? { draftSlug: draftSlug.trim() } : {}),
    });
  }
  return JSON.stringify(questions);
}

function normalizeNotificationForCompare(n?: SurveyNotificationConfig): SurveyNotificationConfig {
  return {
    enabled: n ? n.enabled !== false : true,
    recipientEmails: Array.isArray(n?.recipientEmails) ? n.recipientEmails : [],
    sendRespondentCopy: Boolean(n?.sendRespondentCopy),
    emailFormat: n?.emailFormat === 'html' || n?.emailFormat === 'plain' ? n.emailFormat : 'default',
  };
}

function normalizePaymentForCompare(p?: SurveyPaymentConfig): SurveyPaymentConfig {
  return {
    enabled: Boolean(p?.enabled),
    amount: typeof p?.amount === 'number' && Number.isFinite(p.amount) ? Math.max(0, Math.round(p.amount)) : 0,
    currency: p?.currency === 'usd' ? 'usd' : 'jpy',
    itemName: typeof p?.itemName === 'string' ? p.itemName.trim() : '',
    taxRatePercent: p?.taxRatePercent === 0 || p?.taxRatePercent === 8 ? p.taxRatePercent : 10,
    issueReceipt: p ? p.issueReceipt !== false : true,
    sendReceiptEmail: p ? p.sendReceiptEmail !== false : true,
    showPayerName: p ? p.showPayerName !== false : true,
  };
}

function normalizeSecurityForCompare(s?: SurveySecurityConfig): SurveySecurityConfig {
  return {
    turnstileMode:
      s?.turnstileMode === 'required' || s?.turnstileMode === 'disabled'
        ? s.turnstileMode
        : 'default',
  };
}

function clampRatio(val: unknown, min: number, max: number, fallback: number): number {
  if (typeof val !== 'number' || !Number.isFinite(val)) return fallback;
  return Math.min(max, Math.max(min, Math.round(val * 10000) / 10000));
}

export function sanitizePdfSignatureSlots(raw: unknown): PdfSignatureSlot[] {
  if (!Array.isArray(raw)) return [];
  const seen = new Set<string>();
  const out: PdfSignatureSlot[] = [];
  for (let i = 0; i < raw.length && out.length < 40; i++) {
    const item = raw[i];
    if (!item || typeof item !== 'object' || Array.isArray(item)) continue;
    const obj = item as Record<string, unknown>;
    const kindRaw = obj.kind;
    if (
      kindRaw !== 'respondent_signature' &&
      kindRaw !== 'issuer_signature' &&
      kindRaw !== 'issuer_seal'
    ) {
      continue;
    }
    const kind: PdfSignatureSlotKind = kindRaw;
    const idRaw = typeof obj.id === 'string' && obj.id.trim() ? obj.id.trim().slice(0, 80) : `slot_${i + 1}`;
    if (seen.has(idRaw)) continue;
    seen.add(idRaw);
    const pageIndex =
      typeof obj.pageIndex === 'number' && Number.isFinite(obj.pageIndex)
        ? Math.min(500, Math.max(0, Math.floor(obj.pageIndex)))
        : 0;
    const widthRatio = clampRatio(obj.widthRatio, 0.04, 0.85, kind === 'issuer_seal' ? 0.14 : 0.28);
    const heightRatio = clampRatio(obj.heightRatio, 0.025, 0.5, kind === 'issuer_seal' ? 0.1 : 0.08);
    const xRatio = clampRatio(obj.xRatio, 0, Math.max(0, 1 - widthRatio), 0.6);
    const yRatio = clampRatio(obj.yRatio, 0, Math.max(0, 1 - heightRatio), 0.8);
    const label =
      typeof obj.label === 'string' && obj.label.trim() ? obj.label.trim().slice(0, 60) : undefined;
    const required = kind === 'respondent_signature' ? obj.required !== false : false;
    out.push({
      id: idRaw,
      kind,
      ...(label ? { label } : {}),
      pageIndex,
      xRatio,
      yRatio,
      widthRatio,
      heightRatio,
      ...(kind === 'respondent_signature' ? { required } : {}),
    });
  }
  return out;
}

function normalizeReferenceFilesForCompare(
  list?: SurveyReferenceFile[]
): Array<{
  id: string;
  fileName: string;
  mimeType: string;
  fileSize: number;
  stampSeal: boolean;
  sealPosition: ReferenceSealPosition;
  attachToEmail: boolean;
  signatureSlots: PdfSignatureSlot[];
  allowRespondentDirectSign: boolean;
  allowRespondentFreeSign: boolean;
}> {
  if (!Array.isArray(list)) return [];
  return list
    .filter((f): f is SurveyReferenceFile => Boolean(f && typeof f.id === 'string' && f.id.trim()))
    .map((f) => ({
      id: f.id.trim(),
      fileName: typeof f.fileName === 'string' ? f.fileName.trim() : '',
      mimeType: typeof f.mimeType === 'string' ? f.mimeType.trim() : 'application/octet-stream',
      fileSize: typeof f.fileSize === 'number' && Number.isFinite(f.fileSize) ? Math.max(0, Math.round(f.fileSize)) : 0,
      stampSeal: Boolean(f.stampSeal),
      sealPosition:
        f.sealPosition === 'first-page-top-right' || f.sealPosition === 'all-pages-bottom-right'
          ? f.sealPosition
          : 'last-page-bottom-right',
      attachToEmail: f.attachToEmail !== false,
      signatureSlots: sanitizePdfSignatureSlots(f.signatureSlots),
      allowRespondentDirectSign: Boolean(f.allowRespondentDirectSign),
      allowRespondentFreeSign: Boolean(f.allowRespondentFreeSign),
    }));
}

export function computeHasUnpublishedChanges(
  working: {
    slug: string;
    title: string;
    description: string;
    formMode?: SurveyFormMode;
    themeColor?: string | null;
    sections?: SurveySection[];
    questions: Question[];
    referenceFiles?: SurveyReferenceFile[];
    notification?: SurveyNotificationConfig;
    payment?: SurveyPaymentConfig;
    security?: SurveySecurityConfig;
    status: Survey['status'];
    closesAt: string | null;
  },
  publishedSnapshot: PublishedSurveySnapshot | null | undefined
): boolean {
  if (publishedSnapshot === undefined) return false;
  if (publishedSnapshot === null) return true;

  const normColor = (c?: string | null) =>
    typeof c === 'string' && /^#[0-9A-Fa-f]{6}$/.test(c.trim()) ? c.trim().toUpperCase() : null;

  const workingNormalized = {
    slug: working.slug.trim().toLowerCase(),
    title: working.title.trim(),
    description: (working.description ?? '').trim(),
    formMode: working.formMode === 'payment_only' ? 'payment_only' : 'survey',
    themeColor: normColor(working.themeColor),
    sections:
      working.sections && working.sections.length > 0
        ? working.sections
        : [{ id: 'sec_1', title: 'セクション 1' }],
    questions: working.questions ?? [],
    referenceFiles: normalizeReferenceFilesForCompare(working.referenceFiles),
    notification: normalizeNotificationForCompare(working.notification),
    payment: normalizePaymentForCompare(working.payment),
    security: normalizeSecurityForCompare(working.security),
    status: working.status,
    closesAt: working.closesAt ?? null,
  };
  const publishedNormalized = {
    slug: (publishedSnapshot.slug || '').trim().toLowerCase(),
    title: (publishedSnapshot.title || '').trim(),
    description: (publishedSnapshot.description ?? '').trim(),
    formMode: publishedSnapshot.formMode === 'payment_only' ? 'payment_only' : 'survey',
    themeColor: normColor(publishedSnapshot.themeColor),
    sections:
      publishedSnapshot.sections && publishedSnapshot.sections.length > 0
        ? publishedSnapshot.sections
        : [{ id: 'sec_1', title: 'セクション 1' }],
    questions: publishedSnapshot.questions ?? [],
    referenceFiles: normalizeReferenceFilesForCompare(publishedSnapshot.referenceFiles),
    notification: normalizeNotificationForCompare(publishedSnapshot.notification),
    payment: normalizePaymentForCompare(publishedSnapshot.payment),
    security: normalizeSecurityForCompare(publishedSnapshot.security),
    status: publishedSnapshot.status,
    closesAt: publishedSnapshot.closesAt ?? null,
  };
  return JSON.stringify(workingNormalized) !== JSON.stringify(publishedNormalized);
}

export function deserializeSurveyPayload(questionsJson: string): {
  formMode: SurveyFormMode;
  themeColor: string | null;
  sections: SurveySection[];
  questions: Question[];
  referenceFiles?: SurveyReferenceFile[];
  notification?: SurveyNotificationConfig;
  payment?: SurveyPaymentConfig;
  security?: SurveySecurityConfig;
  publishedSnapshot?: PublishedSurveySnapshot | null;
  draftSlug?: string;
} {
  try {
    const parsed = JSON.parse(questionsJson) as
      | Question[]
      | {
          formMode?: SurveyFormMode;
          themeColor?: string | null;
          sections?: SurveySection[];
          questions?: Question[];
          referenceFiles?: SurveyReferenceFile[];
          notification?: SurveyNotificationConfig;
          payment?: SurveyPaymentConfig;
          security?: SurveySecurityConfig;
          publishedSnapshot?: PublishedSurveySnapshot | null;
          draftSlug?: string;
        };
    if (Array.isArray(parsed)) {
      return {
        formMode: 'survey',
        themeColor: null,
        sections: [{ id: 'sec_1', title: 'セクション 1' }],
        questions: parsed.map((q) => ({ ...q, sectionId: q.sectionId || 'sec_1' })),
      };
    }
    if (parsed && typeof parsed === 'object' && Array.isArray(parsed.questions)) {
      const formMode: SurveyFormMode = parsed.formMode === 'payment_only' ? 'payment_only' : 'survey';
      const themeColor =
        typeof parsed.themeColor === 'string' && /^#[0-9A-Fa-f]{6}$/.test(parsed.themeColor.trim())
          ? parsed.themeColor.trim().toUpperCase()
          : null;
      const secs =
        Array.isArray(parsed.sections) && parsed.sections.length > 0
          ? parsed.sections
          : [{ id: 'sec_1', title: 'セクション 1' }];
      const fallbackSecId = secs[0].id;
      const referenceFiles = Array.isArray(parsed.referenceFiles)
        ? parsed.referenceFiles
            .filter((f): f is SurveyReferenceFile => Boolean(f && typeof f.id === 'string' && f.id.trim()))
            .map((f) => {
              const signatureSlots = sanitizePdfSignatureSlots(f.signatureSlots);
              return {
                id: f.id.trim(),
                fileName: typeof f.fileName === 'string' ? f.fileName : 'document',
                mimeType: typeof f.mimeType === 'string' ? f.mimeType : 'application/octet-stream',
                fileSize: typeof f.fileSize === 'number' && Number.isFinite(f.fileSize) ? Math.max(0, Math.round(f.fileSize)) : 0,
                stampSeal: Boolean(f.stampSeal),
                sealPosition: (
                  f.sealPosition === 'first-page-top-right' || f.sealPosition === 'all-pages-bottom-right'
                    ? f.sealPosition
                    : 'last-page-bottom-right'
                ) as ReferenceSealPosition,
                attachToEmail: f.attachToEmail !== false,
                uploadedAt: typeof f.uploadedAt === 'string' ? f.uploadedAt : new Date().toISOString(),
                ...(signatureSlots.length > 0 ? { signatureSlots } : {}),
                ...(f.allowRespondentDirectSign ? { allowRespondentDirectSign: true } : {}),
                ...(f.allowRespondentFreeSign ? { allowRespondentFreeSign: true } : {}),
              };
            })
        : undefined;
      let notification: SurveyNotificationConfig | undefined;
      if (parsed.notification && typeof parsed.notification === 'object') {
        const rawFmt = parsed.notification.emailFormat;
        notification = {
          enabled: parsed.notification.enabled !== false,
          recipientEmails: Array.isArray(parsed.notification.recipientEmails)
            ? parsed.notification.recipientEmails.filter((e): e is string => typeof e === 'string')
            : [],
          sendRespondentCopy: Boolean(parsed.notification.sendRespondentCopy),
          emailFormat: rawFmt === 'html' || rawFmt === 'plain' ? rawFmt : 'default',
        };
      }
      const payment =
        parsed.payment && typeof parsed.payment === 'object'
          ? normalizePaymentForCompare(parsed.payment)
          : undefined;
      const security =
        parsed.security && typeof parsed.security === 'object'
          ? normalizeSecurityForCompare(parsed.security)
          : undefined;

      let publishedSnapshot: PublishedSurveySnapshot | null | undefined = undefined;
      if (Object.prototype.hasOwnProperty.call(parsed, 'publishedSnapshot')) {
        if (parsed.publishedSnapshot === null) {
          publishedSnapshot = null;
        } else if (
          parsed.publishedSnapshot &&
          typeof parsed.publishedSnapshot === 'object' &&
          Array.isArray(parsed.publishedSnapshot.questions)
        ) {
          const ps = parsed.publishedSnapshot;
          const psSecs =
            Array.isArray(ps.sections) && ps.sections.length > 0
              ? ps.sections
              : [{ id: 'sec_1', title: 'セクション 1' }];
          const psFallback = psSecs[0].id;
          const psRefFiles = Array.isArray(ps.referenceFiles)
            ? ps.referenceFiles
                .filter((f): f is SurveyReferenceFile => Boolean(f && typeof f.id === 'string' && f.id.trim()))
                .map((f) => {
                  const signatureSlots = sanitizePdfSignatureSlots(f.signatureSlots);
                  return {
                    id: f.id.trim(),
                    fileName: typeof f.fileName === 'string' ? f.fileName : 'document',
                    mimeType: typeof f.mimeType === 'string' ? f.mimeType : 'application/octet-stream',
                    fileSize: typeof f.fileSize === 'number' && Number.isFinite(f.fileSize) ? Math.max(0, Math.round(f.fileSize)) : 0,
                    stampSeal: Boolean(f.stampSeal),
                    sealPosition: (
                      f.sealPosition === 'first-page-top-right' || f.sealPosition === 'all-pages-bottom-right'
                        ? f.sealPosition
                        : 'last-page-bottom-right'
                    ) as ReferenceSealPosition,
                    attachToEmail: f.attachToEmail !== false,
                    uploadedAt: typeof f.uploadedAt === 'string' ? f.uploadedAt : new Date().toISOString(),
                    ...(signatureSlots.length > 0 ? { signatureSlots } : {}),
                    ...(f.allowRespondentDirectSign ? { allowRespondentDirectSign: true } : {}),
                    ...(f.allowRespondentFreeSign ? { allowRespondentFreeSign: true } : {}),
                  };
                })
            : undefined;
          const psThemeColor =
            typeof ps.themeColor === 'string' && /^#[0-9A-Fa-f]{6}$/.test(ps.themeColor.trim())
              ? ps.themeColor.trim().toUpperCase()
              : null;
          publishedSnapshot = {
            slug: typeof ps.slug === 'string' ? ps.slug : '',
            title: typeof ps.title === 'string' ? ps.title : '',
            description: typeof ps.description === 'string' ? ps.description : '',
            formMode: ps.formMode === 'payment_only' ? 'payment_only' : 'survey',
            ...(psThemeColor ? { themeColor: psThemeColor } : {}),
            sections: psSecs,
            questions: ps.questions.map((q) => ({
              ...q,
              sectionId: q.sectionId || psFallback,
            })),
            ...(psRefFiles && psRefFiles.length > 0 ? { referenceFiles: psRefFiles } : {}),
            notification: ps.notification ? normalizeNotificationForCompare(ps.notification) : undefined,
            payment: ps.payment ? normalizePaymentForCompare(ps.payment) : undefined,
            security: ps.security ? normalizeSecurityForCompare(ps.security) : undefined,
            status: ps.status === 'draft' || ps.status === 'closed' ? ps.status : 'published',
            closesAt: typeof ps.closesAt === 'string' ? ps.closesAt : null,
            publishedAt: typeof ps.publishedAt === 'string' ? ps.publishedAt : '',
          };
        }
      }
      const draftSlug =
        typeof parsed.draftSlug === 'string' && parsed.draftSlug.trim()
          ? parsed.draftSlug.trim().toLowerCase()
          : undefined;

      return {
        formMode,
        themeColor,
        sections: secs,
        questions: parsed.questions.map((q) => ({
          ...q,
          sectionId: q.sectionId || fallbackSecId,
        })),
        ...(referenceFiles && referenceFiles.length > 0 ? { referenceFiles } : {}),
        notification,
        payment,
        security,
        publishedSnapshot,
        draftSlug,
      };
    }
  } catch {
    // ignore malformed json
  }
  return {
    formMode: 'survey',
    themeColor: null,
    sections: [{ id: 'sec_1', title: 'セクション 1' }],
    questions: [],
  };
}

export function validateSurveySections(sections: unknown): SurveySection[] {
  if (!Array.isArray(sections) || sections.length === 0) {
    return [{ id: 'sec_1', title: 'セクション 1' }];
  }
  const seen = new Set<string>();
  const out: SurveySection[] = [];
  for (let i = 0; i < sections.length; i++) {
    const raw = sections[i] as Record<string, unknown>;
    if (!raw || typeof raw !== 'object') continue;
    const id = typeof raw.id === 'string' && raw.id.trim() ? raw.id.trim() : `sec_${i + 1}`;
    if (seen.has(id)) continue;
    seen.add(id);
    const title =
      typeof raw.title === 'string' && raw.title.trim() ? raw.title.trim() : `セクション ${i + 1}`;
    const description =
      typeof raw.description === 'string' && raw.description.trim()
        ? raw.description.trim()
        : undefined;
    const nextSectionId =
      typeof raw.nextSectionId === 'string' && raw.nextSectionId.trim()
        ? raw.nextSectionId.trim()
        : undefined;
    out.push({ id, title, description, nextSectionId });
  }
  return out.length > 0 ? out : [{ id: 'sec_1', title: 'セクション 1' }];
}

const VALID_TYPES = new Set<string>([
  'full_name',
  'email',
  'short_text',
  'paragraph',
  'radio',
  'checkbox',
  'dropdown',
  'linear_scale',
  'icon_rating',
  'choice_grid',
  'checkbox_grid',
  'date',
  'time',
  'file_upload',
  'signature',
  'single_choice',
  'multiple_choice',
  'rating',
  'text',
]);

export function validateSurveyQuestions(
  questions: unknown,
  sections?: SurveySection[]
): {
  valid: boolean;
  sanitized: Question[];
  error?: string;
} {
  if (!Array.isArray(questions)) {
    return { valid: false, sanitized: [], error: '質問リストの形式が不正です。' };
  }
  if (questions.length === 0) {
    return { valid: true, sanitized: [] };
  }
  const sanitized: Question[] = [];
  const seenIds = new Set<string>();
  const validSectionIds = new Set((sections ?? []).map((s) => s.id));
  const defaultSectionId = sections?.[0]?.id ?? 'sec_1';

  for (let i = 0; i < questions.length; i++) {
    const item = questions[i] as Record<string, unknown>;
    if (!item || typeof item !== 'object') {
      return { valid: false, sanitized: [], error: `質問 ${i + 1} の形式が不正です。` };
    }
    const id = typeof item.id === 'string' && item.id.trim() ? item.id.trim() : `q_${i + 1}`;
    if (seenIds.has(id)) {
      return { valid: false, sanitized: [], error: `質問ID「${id}」が重複しています。` };
    }
    seenIds.add(id);

    const rawType = typeof item.type === 'string' ? item.type : '';
    if (!VALID_TYPES.has(rawType)) {
      return { valid: false, sanitized: [], error: `質問 ${i + 1} の種別が不正です。` };
    }
    const type = toCanonicalType(rawType as QuestionType);

    const label = typeof item.label === 'string' ? item.label.trim() : '';
    if (!label) {
      return { valid: false, sanitized: [], error: `質問 ${i + 1} の質問文を入力してください。` };
    }

    const required = Boolean(item.required);
    const description =
      typeof item.description === 'string' && item.description.trim()
        ? item.description.trim()
        : undefined;
    const sectionId =
      typeof item.sectionId === 'string' && validSectionIds.has(item.sectionId)
        ? item.sectionId
        : defaultSectionId;

    if (type === 'full_name' || type === 'email') {
      const minLength =
        type === 'full_name' && typeof item.minLength === 'number' && item.minLength > 0
          ? Math.trunc(item.minLength)
          : undefined;
      const maxLength =
        typeof item.maxLength === 'number' && item.maxLength > 0
          ? Math.trunc(item.maxLength)
          : undefined;
      sanitized.push({
        id,
        sectionId,
        type,
        label,
        description,
        required,
        placeholder:
          typeof item.placeholder === 'string' && item.placeholder.trim()
            ? item.placeholder.trim()
            : type === 'email'
              ? 'name@example.com'
              : '例: 山田 太郎',
        minLength,
        maxLength,
      });
    } else if (type === 'short_text' || type === 'paragraph') {
      const textFormat =
        item.textFormat === 'email' || item.textFormat === 'number' || item.textFormat === 'url'
          ? item.textFormat
          : 'any';
      const minLength =
        typeof item.minLength === 'number' && item.minLength > 0
          ? Math.trunc(item.minLength)
          : undefined;
      const maxLength =
        typeof item.maxLength === 'number' && item.maxLength > 0
          ? Math.trunc(item.maxLength)
          : undefined;
      const minNumber = typeof item.minNumber === 'number' && !Number.isNaN(item.minNumber) ? item.minNumber : undefined;
      const maxNumber = typeof item.maxNumber === 'number' && !Number.isNaN(item.maxNumber) ? item.maxNumber : undefined;

      sanitized.push({
        id,
        sectionId,
        type,
        label,
        description,
        required,
        placeholder: typeof item.placeholder === 'string' ? item.placeholder.trim() : undefined,
        textFormat,
        minLength,
        maxLength,
        minNumber,
        maxNumber,
      });
    } else if (type === 'radio' || type === 'checkbox' || type === 'dropdown') {
      const rawOptions = Array.isArray(item.options) ? item.options : [];
      const options = Array.from(
        new Set(
          rawOptions
            .map((opt) => (typeof opt === 'string' ? opt.trim() : ''))
            .filter((opt) => opt.length > 0)
        )
      );
      if (options.length < 1) {
        return {
          valid: false,
          sanitized: [],
          error: `質問「${label}」には1つ以上の選択肢を設定してください。`,
        };
      }
      const allowOther = type !== 'dropdown' ? Boolean(item.allowOther) : false;
      const minSelect =
        type === 'checkbox' && typeof item.minSelect === 'number' && item.minSelect > 0
          ? Math.trunc(item.minSelect)
          : undefined;
      const maxSelect =
        type === 'checkbox' && typeof item.maxSelect === 'number' && item.maxSelect > 0
          ? Math.trunc(item.maxSelect)
          : undefined;

      let nextSectionMap: Record<string, string> | undefined;
      if (
        (type === 'radio' || type === 'dropdown') &&
        item.nextSectionMap &&
        typeof item.nextSectionMap === 'object' &&
        !Array.isArray(item.nextSectionMap)
      ) {
        const cleanMap: Record<string, string> = {};
        for (const [k, v] of Object.entries(item.nextSectionMap as Record<string, unknown>)) {
          if (typeof v === 'string' && v.trim()) {
            cleanMap[k] = v.trim();
          }
        }
        if (Object.keys(cleanMap).length > 0) nextSectionMap = cleanMap;
      }

      sanitized.push({
        id,
        sectionId,
        type,
        label,
        description,
        required,
        options,
        allowOther,
        minSelect,
        maxSelect,
        nextSectionMap,
      });
    } else if (type === 'linear_scale' || type === 'icon_rating') {
      const minRating =
        type === 'linear_scale' && (item.minRating === 0 || item.minRating === 1)
          ? item.minRating
          : 1;
      const maxDefault = 5;
      const maxRaw = typeof item.maxRating === 'number' ? Math.trunc(item.maxRating) : maxDefault;
      const minAllowedMax = type === 'icon_rating' ? 3 : 2;
      const maxRating = Math.min(10, Math.max(minAllowedMax, maxRaw));
      const ratingIcon =
        item.ratingIcon === 'heart' || item.ratingIcon === 'thumb' ? item.ratingIcon : 'star';

      sanitized.push({
        id,
        sectionId,
        type,
        label,
        description,
        required,
        minRating,
        maxRating,
        minLabel: typeof item.minLabel === 'string' ? item.minLabel.trim() : undefined,
        maxLabel: typeof item.maxLabel === 'string' ? item.maxLabel.trim() : undefined,
        ratingIcon: type === 'icon_rating' ? ratingIcon : undefined,
      });
    } else if (type === 'choice_grid' || type === 'checkbox_grid') {
      const rows = Array.from(
        new Set(
          (Array.isArray(item.rows) ? item.rows : [])
            .map((r) => (typeof r === 'string' ? r.trim() : ''))
            .filter(Boolean)
        )
      );
      const columns = Array.from(
        new Set(
          (Array.isArray(item.columns) ? item.columns : [])
            .map((c) => (typeof c === 'string' ? c.trim() : ''))
            .filter(Boolean)
        )
      );
      if (rows.length === 0 || columns.length === 0) {
        return {
          valid: false,
          sanitized: [],
          error: `グリッド質問「${label}」には1つ以上の行と列を設定してください。`,
        };
      }
      sanitized.push({
        id,
        sectionId,
        type,
        label,
        description,
        required,
        rows,
        columns,
        limitOnePerColumn: type === 'choice_grid' ? Boolean(item.limitOnePerColumn) : undefined,
      });
    } else if (type === 'date') {
      sanitized.push({
        id,
        sectionId,
        type,
        label,
        description,
        required,
        includeYear: item.includeYear === undefined ? true : Boolean(item.includeYear),
        includeTime: Boolean(item.includeTime),
      });
    } else if (type === 'time') {
      sanitized.push({
        id,
        sectionId,
        type,
        label,
        description,
        required,
        timeMode: item.timeMode === 'duration' ? 'duration' : 'time',
      });
    } else if (type === 'file_upload') {
      const allowedRaw = Array.isArray(item.allowedFileTypes) ? item.allowedFileTypes : ['any'];
      const validCats: AllowedFileCategory[] = ['image', 'pdf', 'document', 'spreadsheet', 'any'];
      const allowedFileTypes = allowedRaw.filter((c): c is AllowedFileCategory =>
        validCats.includes(c as AllowedFileCategory)
      );
      const maxFiles =
        typeof item.maxFiles === 'number' ? Math.min(10, Math.max(1, Math.trunc(item.maxFiles))) : 5;
      const maxFileSizeMb =
        typeof item.maxFileSizeMb === 'number'
          ? Math.min(25, Math.max(1, Math.trunc(item.maxFileSizeMb)))
          : 25;
      sanitized.push({
        id,
        sectionId,
        type,
        label,
        description,
        required,
        allowedFileTypes: allowedFileTypes.length > 0 ? allowedFileTypes : ['any'],
        maxFiles,
        maxFileSizeMb,
      });
    } else if (type === 'signature') {
      const signatureMode =
        item.signatureMode === 'draw' || item.signatureMode === 'type' ? item.signatureMode : 'both';
      sanitized.push({
        id,
        sectionId,
        type,
        label,
        description,
        required,
        signatureMode,
      });
    }
  }

  return { valid: true, sanitized };
}

export function resolveNextSectionId(
  currentSection: SurveySection,
  sectionIndex: number,
  sections: SurveySection[],
  sectionQuestions: Question[],
  answers: Record<string, AnswerValue>
): string | '__submit__' {
  // Check question-level branching first (radio or dropdown)
  for (const q of sectionQuestions) {
    const cType = toCanonicalType(q.type);
    if ((cType === 'radio' || cType === 'dropdown') && q.nextSectionMap) {
      const val = answers[q.id];
      let chosen = '';
      if (typeof val === 'string') chosen = val;
      else if (val && typeof val === 'object' && !Array.isArray(val) && 'selected' in val) {
        chosen = String((val as OtherChoiceAnswer).selected);
      }
      if (chosen && q.nextSectionMap[chosen]) {
        return q.nextSectionMap[chosen];
      }
    }
  }
  if (currentSection.nextSectionId && currentSection.nextSectionId !== '__next__') {
    return currentSection.nextSectionId;
  }
  if (sectionIndex + 1 < sections.length) {
    return sections[sectionIndex + 1].id;
  }
  return '__submit__';
}

export function computeVisitedSectionIds(
  sections: SurveySection[],
  questions: Question[],
  answers: Record<string, AnswerValue>
): Set<string> {
  if (!sections.length) return new Set();
  const visited = new Set<string>();
  let idx = 0;
  let guard = 0;
  while (idx >= 0 && idx < sections.length && guard < sections.length + 2) {
    guard++;
    const sec = sections[idx];
    if (visited.has(sec.id)) break;
    visited.add(sec.id);
    const secQs = questions.filter((q) => (q.sectionId || sections[0].id) === sec.id);
    const next = resolveNextSectionId(sec, idx, sections, secQs, answers);
    if (next === '__submit__') break;
    const nextIdx = sections.findIndex((s) => s.id === next);
    if (nextIdx === -1) break;
    idx = nextIdx;
  }
  return visited;
}

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

export function validateQuestionAnswer(q: Question, raw: unknown): {
  provided: boolean;
  value?: AnswerValue;
  error?: string;
} {
  const cType = toCanonicalType(q.type);

  if (cType === 'full_name') {
    const text = typeof raw === 'string' ? raw.trim() : '';
    if (!text) {
      return q.required
        ? { provided: false, error: '氏名を入力してください。' }
        : { provided: false };
    }
    const maxLen = q.maxLength ?? 120;
    if (q.minLength && text.length < q.minLength) {
      return { provided: true, error: `${q.minLength}文字以上で入力してください。` };
    }
    if (text.length > maxLen) {
      return { provided: true, error: `${maxLen}文字以内で入力してください。` };
    }
    return { provided: true, value: text };
  }

  if (cType === 'email') {
    const text = typeof raw === 'string' ? raw.trim() : '';
    if (!text) {
      return q.required
        ? { provided: false, error: 'メールアドレスを入力してください。' }
        : { provided: false };
    }
    if (text.length > 254 || !STRICT_EMAIL_RE.test(text)) {
      return { provided: true, error: '有効なメールアドレス形式（name@example.com）で入力してください。' };
    }
    return { provided: true, value: text };
  }

  if (cType === 'short_text' || cType === 'paragraph') {
    const text = typeof raw === 'string' ? raw.trim() : '';
    if (!text) {
      return q.required
        ? { provided: false, error: '回答を入力してください。' }
        : { provided: false };
    }
    const maxLen = q.maxLength ?? (cType === 'short_text' ? 500 : 10000);
    if (q.minLength && text.length < q.minLength) {
      return { provided: true, error: `${q.minLength}文字以上で入力してください。` };
    }
    if (text.length > maxLen) {
      return { provided: true, error: `${maxLen}文字以内で入力してください。` };
    }
    if (cType === 'short_text') {
      if (q.textFormat === 'email' && !EMAIL_RE.test(text)) {
        return { provided: true, error: '有効なメールアドレス形式で入力してください。' };
      }
      if (q.textFormat === 'url') {
        try {
          const parsed = new URL(text);
          if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
            return { provided: true, error: 'http:// または https:// で始まるURLを入力してください。' };
          }
        } catch {
          return { provided: true, error: '有効なURL形式で入力してください。' };
        }
      }
      if (q.textFormat === 'number') {
        const num = Number(text);
        if (Number.isNaN(num)) {
          return { provided: true, error: '半角数値で入力してください。' };
        }
        if (q.minNumber !== undefined && num < q.minNumber) {
          return { provided: true, error: `${q.minNumber}以上の数値を入力してください。` };
        }
        if (q.maxNumber !== undefined && num > q.maxNumber) {
          return { provided: true, error: `${q.maxNumber}以下の数値を入力してください。` };
        }
      }
    }
    return { provided: true, value: text };
  }

  if (cType === 'radio' || cType === 'dropdown') {
    if (raw && typeof raw === 'object' && !Array.isArray(raw) && 'selected' in raw) {
      const obj = raw as OtherChoiceAnswer;
      if (obj.selected === OTHER_OPTION_TOKEN) {
        if (!q.allowOther) return { provided: true, error: '有効な選択肢を選んでください。' };
        const otherText = typeof obj.otherText === 'string' ? obj.otherText.trim() : '';
        if (!otherText) {
          return { provided: true, error: '「その他」の内容を入力してください。' };
        }
        return { provided: true, value: { selected: OTHER_OPTION_TOKEN, otherText } };
      }
      const val = typeof obj.selected === 'string' ? obj.selected.trim() : '';
      if (!val) {
        return q.required ? { provided: false, error: 'いずれか1つを選択してください。' } : { provided: false };
      }
      if (!q.options?.includes(val)) {
        return { provided: true, error: '有効な選択肢を選んでください。' };
      }
      return { provided: true, value: val };
    }

    const value = typeof raw === 'string' ? raw.trim() : '';
    if (!value) {
      return q.required ? { provided: false, error: 'いずれか1つを選択してください。' } : { provided: false };
    }
    if (!q.options?.includes(value)) {
      return { provided: true, error: '有効な選択肢を選んでください。' };
    }
    return { provided: true, value };
  }

  if (cType === 'checkbox') {
    let selected: string[] = [];
    let otherText = '';
    if (Array.isArray(raw)) {
      selected = Array.from(
        new Set(raw.filter((v): v is string => typeof v === 'string' && v.trim().length > 0))
      );
    } else if (raw && typeof raw === 'object' && 'selected' in raw) {
      const obj = raw as OtherMultiChoiceAnswer;
      selected = Array.isArray(obj.selected)
        ? Array.from(
            new Set(obj.selected.filter((v): v is string => typeof v === 'string' && v.trim().length > 0))
          )
        : [];
      otherText = typeof obj.otherText === 'string' ? obj.otherText.trim() : '';
    }

    if (selected.length === 0) {
      return q.required ? { provided: false, error: '1つ以上選択してください。' } : { provided: false };
    }
    const hasOther = selected.includes(OTHER_OPTION_TOKEN);
    if (hasOther && !q.allowOther) {
      return { provided: true, error: '有効な選択肢を選んでください。' };
    }
    if (hasOther && !otherText) {
      return { provided: true, error: '「その他」の内容を入力してください。' };
    }
    if (selected.some((v) => v !== OTHER_OPTION_TOKEN && !q.options?.includes(v))) {
      return { provided: true, error: '有効な選択肢を選んでください。' };
    }
    if (q.minSelect && selected.length < q.minSelect) {
      return { provided: true, error: `${q.minSelect}個以上選択してください。` };
    }
    if (q.maxSelect && selected.length > q.maxSelect) {
      return { provided: true, error: `${q.maxSelect}個以内で選択してください。` };
    }
    if (hasOther) {
      return { provided: true, value: { selected, otherText } };
    }
    return { provided: true, value: selected };
  }

  if (cType === 'linear_scale' || cType === 'icon_rating') {
    const min = q.minRating ?? 1;
    const max = q.maxRating ?? 5;
    const num =
      typeof raw === 'number'
        ? raw
        : typeof raw === 'string' && raw.trim() !== ''
          ? Number(raw)
          : NaN;
    if (Number.isNaN(num)) {
      return q.required ? { provided: false, error: '評価を選択してください。' } : { provided: false };
    }
    if (!Number.isInteger(num) || num < min || num > max) {
      return { provided: true, error: `${min}〜${max}の範囲で選択してください。` };
    }
    return { provided: true, value: num };
  }

  if (cType === 'choice_grid') {
    const rows = q.rows ?? [];
    const cols = q.columns ?? [];
    const map =
      raw && typeof raw === 'object' && !Array.isArray(raw) ? (raw as Record<string, unknown>) : {};
    const cleaned: Record<string, string> = {};
    const usedCols = new Set<string>();
    for (const r of rows) {
      const val = typeof map[r] === 'string' ? map[r].trim() : '';
      if (val) {
        if (!cols.includes(val)) {
          return { provided: true, error: '有効な列を選択してください。' };
        }
        if (q.limitOnePerColumn && usedCols.has(val)) {
          return { provided: true, error: '各列につき1つまでしか選択できません。' };
        }
        usedCols.add(val);
        cleaned[r] = val;
      }
    }
    if (Object.keys(cleaned).length === 0) {
      return q.required
        ? { provided: false, error: 'すべての行について選択してください。' }
        : { provided: false };
    }
    if (q.required && Object.keys(cleaned).length < rows.length) {
      return { provided: true, error: '未選択の行があります。各行で1つ選択してください。' };
    }
    return { provided: true, value: cleaned };
  }

  if (cType === 'checkbox_grid') {
    const rows = q.rows ?? [];
    const cols = q.columns ?? [];
    const map =
      raw && typeof raw === 'object' && !Array.isArray(raw) ? (raw as Record<string, unknown>) : {};
    const cleaned: Record<string, string[]> = {};
    for (const r of rows) {
      const arr = Array.isArray(map[r])
        ? Array.from(
            new Set(
              (map[r] as unknown[]).filter(
                (v): v is string => typeof v === 'string' && cols.includes(v)
              )
            )
          )
        : [];
      if (arr.length > 0) cleaned[r] = arr;
    }
    if (Object.keys(cleaned).length === 0) {
      return q.required
        ? { provided: false, error: 'すべての行で1つ以上選択してください。' }
        : { provided: false };
    }
    if (q.required && Object.keys(cleaned).length < rows.length) {
      return { provided: true, error: '未選択の行があります。各行で1つ以上選択してください。' };
    }
    return { provided: true, value: cleaned };
  }

  if (cType === 'date') {
    const val = typeof raw === 'string' ? raw.trim() : '';
    if (!val) {
      return q.required ? { provided: false, error: '日付を入力してください。' } : { provided: false };
    }
    return { provided: true, value: val };
  }

  if (cType === 'time') {
    const val = typeof raw === 'string' ? raw.trim() : '';
    if (!val) {
      return q.required ? { provided: false, error: '時刻を入力してください。' } : { provided: false };
    }
    if (q.timeMode === 'duration') {
      if (!/^\d{1,3}:[0-5]\d:[0-5]\d$/.test(val)) {
        return { provided: true, error: '経過時間は HH:MM:SS 形式で入力してください。' };
      }
    } else if (!/^([01]\d|2[0-3]):[0-5]\d$/.test(val)) {
      return { provided: true, error: '時刻は HH:MM 形式で入力してください。' };
    }
    return { provided: true, value: val };
  }

  if (cType === 'file_upload') {
    const files = Array.isArray(raw) ? (raw as UploadedFileItem[]) : [];
    if (files.length === 0) {
      return q.required
        ? { provided: false, error: 'ファイルをアップロードしてください。' }
        : { provided: false };
    }
    const maxFiles = q.maxFiles ?? 5;
    const maxMb = Math.min(25, Math.max(1, q.maxFileSizeMb ?? 25));
    const maxBytes = maxMb * 1024 * 1024;
    if (files.length > maxFiles) {
      return { provided: true, error: `アップロード可能数は最大 ${maxFiles} ファイルです。` };
    }
    const sanitizedFiles: UploadedFileItem[] = [];
    for (const f of files) {
      if (
        !f ||
        typeof f !== 'object' ||
        typeof f.name !== 'string' ||
        typeof f.size !== 'number' ||
        !Number.isFinite(f.size) ||
        f.size < 0
      ) {
        return { provided: true, error: 'ファイル形式が不正です。' };
      }
      if (f.size > maxBytes) {
        return {
          provided: true,
          error: `ファイル「${f.name}」が上限サイズ（${maxMb}MB）を超えています。`,
        };
      }
      const hasChunkRef =
        typeof f.id === 'string' &&
        f.id.trim().length > 0 &&
        f.id.trim().length <= 100 &&
        typeof f.uploadToken === 'string' &&
        f.uploadToken.trim().length > 0;
      const hasInlineDataUrl = typeof f.dataUrl === 'string' && f.dataUrl.startsWith('data:');
      const hasFileUrl =
        typeof f.id === 'string' &&
        f.id.trim().length > 0 &&
        typeof f.fileUrl === 'string' &&
        f.fileUrl.startsWith('/api/');

      if (!hasChunkRef && !hasInlineDataUrl && !hasFileUrl) {
        return { provided: true, error: '無効なファイルデータです。再度アップロードしてください。' };
      }

      const item: UploadedFileItem = {
        name: f.name.slice(0, 160),
        type: typeof f.type === 'string' && f.type ? f.type.slice(0, 120) : 'application/octet-stream',
        size: f.size,
      };
      if (hasChunkRef || hasFileUrl) {
        item.id = f.id!.trim();
      }
      if (hasChunkRef && f.uploadToken) {
        item.uploadToken = f.uploadToken.trim();
      }
      if (hasFileUrl && f.fileUrl) {
        item.fileUrl = f.fileUrl;
      }
      if (hasInlineDataUrl && f.dataUrl) {
        item.dataUrl = f.dataUrl;
      }
      sanitizedFiles.push(item);
    }
    return { provided: true, value: sanitizedFiles };
  }

  if (cType === 'signature') {
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
      return q.required
        ? { provided: false, error: '電子署名を入力してください。' }
        : { provided: false };
    }
    const obj = raw as Record<string, unknown>;
    const mode = obj.mode === 'type' ? 'type' : obj.mode === 'draw' ? 'draw' : null;
    const imageDataUrl = typeof obj.imageDataUrl === 'string' ? obj.imageDataUrl.trim() : '';
    const typedText = typeof obj.typedText === 'string' ? obj.typedText.trim().slice(0, 80) : undefined;
    const fontStyle =
      obj.fontStyle === 'gothic' || obj.fontStyle === 'script' ? obj.fontStyle : 'mincho';

    if (!mode || !imageDataUrl) {
      return q.required
        ? { provided: false, error: '電子署名を入力してください。' }
        : { provided: false };
    }
    if (q.signatureMode === 'draw' && mode !== 'draw') {
      return { provided: true, error: '手書き署名でご入力ください。' };
    }
    if (q.signatureMode === 'type' && mode !== 'type') {
      return { provided: true, error: '文字入力署名でご入力ください。' };
    }
    if (
      imageDataUrl.length > 400_000 ||
      !/^data:image\/png;base64,[A-Za-z0-9+/=]+$/.test(imageDataUrl)
    ) {
      return { provided: true, error: '署名画像データの形式またはサイズが不正です。再度署名してください。' };
    }
    if (mode === 'type' && !typedText) {
      return { provided: true, error: '署名テキストを入力してください。' };
    }

    const signedAtRaw = typeof obj.signedAt === 'string' ? obj.signedAt : new Date().toISOString();
    const cleaned: SignatureAnswerValue = {
      mode,
      imageDataUrl,
      ...(typedText ? { typedText } : {}),
      ...(mode === 'type' ? { fontStyle } : {}),
      signedAt: signedAtRaw,
    };
    return { provided: true, value: cleaned };
  }

  return { provided: false };
}

export function validateSubmittedAnswers(
  questions: Question[],
  rawAnswers: unknown,
  sections?: SurveySection[]
): {
  valid: boolean;
  answers: Record<string, AnswerValue>;
  fieldErrors: Record<string, string>;
} {
  const input =
    rawAnswers && typeof rawAnswers === 'object' && !Array.isArray(rawAnswers)
      ? (rawAnswers as Record<string, unknown>)
      : {};
  const answers: Record<string, AnswerValue> = {};
  const fieldErrors: Record<string, string> = {};

  // First extract preliminary valid answers to compute visited sections when branching exists
  for (const q of questions) {
    const check = validateQuestionAnswer(q, input[q.id]);
    if (check.provided && check.value !== undefined) {
      answers[q.id] = check.value;
    }
  }

  const visited =
    sections && sections.length > 1
      ? computeVisitedSectionIds(sections, questions, answers)
      : null;

  for (const q of questions) {
    if (visited && q.sectionId && !visited.has(q.sectionId)) {
      delete answers[q.id];
      continue;
    }
    const check = validateQuestionAnswer(q, input[q.id]);
    if (check.error) {
      fieldErrors[q.id] = check.error;
    } else if (check.provided && check.value !== undefined) {
      answers[q.id] = check.value;
    }
  }

  return {
    valid: Object.keys(fieldErrors).length === 0,
    answers,
    fieldErrors,
  };
}

export function formatAnswerDisplay(q: Question, val: AnswerValue | undefined): string {
  if (val === undefined || val === null) return '';
  const cType = toCanonicalType(q.type);

  if (cType === 'radio' || cType === 'dropdown') {
    if (typeof val === 'string') return val;
    if (typeof val === 'object' && !Array.isArray(val) && 'selected' in val) {
      const obj = val as OtherChoiceAnswer;
      return obj.selected === OTHER_OPTION_TOKEN ? `その他: ${obj.otherText ?? ''}` : obj.selected;
    }
  }

  if (cType === 'checkbox') {
    if (Array.isArray(val)) return (val as string[]).join(' | ');
    if (typeof val === 'object' && !Array.isArray(val) && 'selected' in val) {
      const obj = val as OtherMultiChoiceAnswer;
      return obj.selected
        .map((item) => (item === OTHER_OPTION_TOKEN ? `その他: ${obj.otherText ?? ''}` : item))
        .join(' | ');
    }
  }

  if (cType === 'choice_grid') {
    const map = val as Record<string, string>;
    return Object.entries(map)
      .map(([row, col]) => `${row}: ${col}`)
      .join(' / ');
  }

  if (cType === 'checkbox_grid') {
    const map = val as Record<string, string[]>;
    return Object.entries(map)
      .map(([row, cols]) => `${row}: ${cols.join(', ')}`)
      .join(' / ');
  }

  if (cType === 'file_upload') {
    const files = Array.isArray(val) ? (val as UploadedFileItem[]) : [];
    return files
      .map((f) => {
        const sizeLabel =
          f.size >= 1024 * 1024
            ? `${(f.size / (1024 * 1024)).toFixed(1)}MB`
            : `${Math.ceil(f.size / 1024)}KB`;
        return `${f.name} (${sizeLabel})`;
      })
      .join(', ');
  }

  if (cType === 'signature') {
    if (typeof val === 'object' && !Array.isArray(val) && 'imageDataUrl' in val) {
      const sig = val as SignatureAnswerValue;
      const label = sig.mode === 'type' ? `文字署名: ${sig.typedText || '署名済み'}` : '手書き署名済み';
      return label;
    }
    return '';
  }

  return String(val);
}

export function buildDailyTrend(responses: SurveyResponseRecord[]): DailyTrendPoint[] {
  const map = new Map<string, number>();
  for (const res of responses) {
    const day = res.submittedAt.slice(0, 10);
    if (day) map.set(day, (map.get(day) ?? 0) + 1);
  }
  return Array.from(map.entries())
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([date, count]) => ({ date, count }));
}

export function buildSurveyAnalytics(
  survey: Survey,
  responses: SurveyResponseRecord[]
): QuestionAnalytics[] {
  return survey.questions.map((rawQ) => {
    const type = toCanonicalType(rawQ.type);

    if (type === 'radio' || type === 'checkbox' || type === 'dropdown') {
      const counts = new Map<string, number>();
      for (const opt of rawQ.options ?? []) {
        counts.set(opt, 0);
      }
      if (rawQ.allowOther) {
        counts.set('その他', 0);
      }
      const otherTexts: { responseId: string; submittedAt: string; value: string }[] = [];
      let answeredCount = 0;

      for (const res of responses) {
        const val = res.answers[rawQ.id];
        if (!val) continue;

        if (type === 'radio' || type === 'dropdown') {
          if (typeof val === 'string' && val) {
            answeredCount++;
            counts.set(val, (counts.get(val) ?? 0) + 1);
          } else if (typeof val === 'object' && !Array.isArray(val) && 'selected' in val) {
            const obj = val as OtherChoiceAnswer;
            answeredCount++;
            if (obj.selected === OTHER_OPTION_TOKEN) {
              counts.set('その他', (counts.get('その他') ?? 0) + 1);
              if (obj.otherText) {
                otherTexts.push({
                  responseId: res.id,
                  submittedAt: res.submittedAt,
                  value: obj.otherText,
                });
              }
            } else if (obj.selected) {
              counts.set(obj.selected, (counts.get(obj.selected) ?? 0) + 1);
            }
          }
        } else {
          let selected: string[] = [];
          let otherText = '';
          if (Array.isArray(val)) {
            selected = val as string[];
          } else if (typeof val === 'object' && 'selected' in val) {
            const obj = val as OtherMultiChoiceAnswer;
            selected = obj.selected ?? [];
            otherText = obj.otherText ?? '';
          }
          if (selected.length > 0) {
            answeredCount++;
            for (const item of selected) {
              if (item === OTHER_OPTION_TOKEN) {
                counts.set('その他', (counts.get('その他') ?? 0) + 1);
                if (otherText) {
                  otherTexts.push({
                    responseId: res.id,
                    submittedAt: res.submittedAt,
                    value: otherText,
                  });
                }
              } else {
                counts.set(item, (counts.get(item) ?? 0) + 1);
              }
            }
          }
        }
      }

      const denom = answeredCount > 0 ? answeredCount : 1;
      const choiceCounts = Array.from(counts.entries()).map(([label, count]) => ({
        label,
        count,
        percentage: answeredCount > 0 ? Math.round((count / denom) * 1000) / 10 : 0,
      }));

      return {
        questionId: rawQ.id,
        label: rawQ.label,
        type,
        answeredCount,
        choiceCounts,
        otherTexts: otherTexts.length > 0 ? otherTexts : undefined,
      };
    }

    if (type === 'linear_scale' || type === 'icon_rating') {
      const min = rawQ.minRating ?? 1;
      const max = rawQ.maxRating ?? 5;
      const dist = new Map<number, number>();
      for (let v = min; v <= max; v++) dist.set(v, 0);

      const values: number[] = [];
      for (const res of responses) {
        const val = res.answers[rawQ.id];
        if (typeof val === 'number' && !Number.isNaN(val)) {
          values.push(val);
          dist.set(val, (dist.get(val) ?? 0) + 1);
        }
      }

      const answeredCount = values.length;
      let ratingAverage: number | null = null;
      let ratingMedian: number | null = null;
      let ratingStdDev: number | null = null;
      let topTwoBoxPct: number | null = null;

      if (answeredCount > 0) {
        const sum = values.reduce((a, b) => a + b, 0);
        const mean = sum / answeredCount;
        ratingAverage = Math.round(mean * 100) / 100;

        const sorted = [...values].sort((a, b) => a - b);
        const mid = Math.floor(sorted.length / 2);
        const median =
          sorted.length % 2 === 0 ? (sorted[mid - 1] + sorted[mid]) / 2 : sorted[mid];
        ratingMedian = Math.round(median * 100) / 100;

        const variance =
          values.reduce((acc, v) => acc + Math.pow(v - mean, 2), 0) / answeredCount;
        ratingStdDev = Math.round(Math.sqrt(variance) * 100) / 100;

        const topThreshold = max - 1;
        const topCount = values.filter((v) => v >= topThreshold).length;
        topTwoBoxPct = Math.round((topCount / answeredCount) * 1000) / 10;
      }

      const ratingDistribution = Array.from(dist.entries()).map(([value, count]) => ({
        value,
        count,
        percentage: answeredCount > 0 ? Math.round((count / answeredCount) * 1000) / 10 : 0,
      }));

      return {
        questionId: rawQ.id,
        label: rawQ.label,
        type,
        answeredCount,
        ratingAverage,
        ratingMedian,
        ratingStdDev,
        topTwoBoxPct,
        ratingDistribution,
      };
    }

    if (type === 'choice_grid' || type === 'checkbox_grid') {
      const rows = rawQ.rows ?? [];
      const columns = rawQ.columns ?? [];
      let answeredCount = 0;

      const rowBuckets = rows.map((rowLabel) => {
        const colCounts = new Map<string, number>();
        for (const c of columns) colCounts.set(c, 0);
        return { rowLabel, total: 0, colCounts };
      });

      for (const res of responses) {
        const val = res.answers[rawQ.id];
        if (!val || typeof val !== 'object' || Array.isArray(val)) continue;
        const map = val as Record<string, unknown>;
        let rowHasAny = false;
        for (const bucket of rowBuckets) {
          const cellVal = map[bucket.rowLabel];
          if (type === 'choice_grid' && typeof cellVal === 'string' && columns.includes(cellVal)) {
            rowHasAny = true;
            bucket.total++;
            bucket.colCounts.set(cellVal, (bucket.colCounts.get(cellVal) ?? 0) + 1);
          } else if (type === 'checkbox_grid' && Array.isArray(cellVal) && cellVal.length > 0) {
            rowHasAny = true;
            bucket.total++;
            for (const c of cellVal) {
              if (typeof c === 'string' && columns.includes(c)) {
                bucket.colCounts.set(c, (bucket.colCounts.get(c) ?? 0) + 1);
              }
            }
          }
        }
        if (rowHasAny) answeredCount++;
      }

      const gridStats = rowBuckets.map((b) => {
        const denom = b.total > 0 ? b.total : 1;
        return {
          rowLabel: b.rowLabel,
          total: b.total,
          cells: columns.map((columnLabel) => {
            const count = b.colCounts.get(columnLabel) ?? 0;
            return {
              columnLabel,
              count,
              percentage: b.total > 0 ? Math.round((count / denom) * 1000) / 10 : 0,
            };
          }),
        };
      });

      return {
        questionId: rawQ.id,
        label: rawQ.label,
        type,
        answeredCount,
        gridStats,
      };
    }

    if (type === 'file_upload') {
      const fileAnswers = responses
        .map((res) => {
          const val = res.answers[rawQ.id];
          if (Array.isArray(val) && val.length > 0) {
            return {
              responseId: res.id,
              submittedAt: res.submittedAt,
              files: val as UploadedFileItem[],
            };
          }
          return null;
        })
        .filter((item): item is NonNullable<typeof item> => item !== null);

      return {
        questionId: rawQ.id,
        label: rawQ.label,
        type,
        answeredCount: fileAnswers.length,
        fileAnswers,
      };
    }

    if (type === 'signature') {
      const signatureAnswers: SignatureAnswerItem[] = responses
        .map((res) => {
          const val = res.answers[rawQ.id];
          if (val && typeof val === 'object' && !Array.isArray(val) && 'imageDataUrl' in val) {
            return {
              responseId: res.id,
              submittedAt: res.submittedAt,
              signature: val as SignatureAnswerValue,
            };
          }
          return null;
        })
        .filter((item): item is SignatureAnswerItem => item !== null);

      return {
        questionId: rawQ.id,
        label: rawQ.label,
        type,
        answeredCount: signatureAnswers.length,
        signatureAnswers,
      };
    }

    // short_text, paragraph, date, time
    const textAnswers = responses
      .map((res) => {
        const val = res.answers[rawQ.id];
        if (typeof val === 'string' && val.trim()) {
          return {
            responseId: res.id,
            submittedAt: res.submittedAt,
            value: val.trim(),
          };
        }
        return null;
      })
      .filter((item): item is NonNullable<typeof item> => item !== null);

    return {
      questionId: rawQ.id,
      label: rawQ.label,
      type,
      answeredCount: textAnswers.length,
      textAnswers,
    };
  });
}

export function extractCategoricalLabels(q: Question, val: AnswerValue | undefined): string[] {
  if (val === undefined || val === null) return [];
  const cType = toCanonicalType(q.type);
  if (cType === 'linear_scale' || cType === 'icon_rating') {
    return typeof val === 'number' ? [String(val)] : [];
  }
  if (cType === 'radio' || cType === 'dropdown') {
    if (typeof val === 'string' && val) return [val];
    if (typeof val === 'object' && !Array.isArray(val) && 'selected' in val) {
      const sel = (val as OtherChoiceAnswer).selected;
      return sel === OTHER_OPTION_TOKEN ? ['その他'] : sel ? [sel] : [];
    }
  }
  if (cType === 'checkbox') {
    if (Array.isArray(val)) return val as string[];
    if (typeof val === 'object' && !Array.isArray(val) && 'selected' in val) {
      return (val as OtherMultiChoiceAnswer).selected.map((s) =>
        s === OTHER_OPTION_TOKEN ? 'その他' : s
      );
    }
  }
  return [];
}

export function buildCrossTabulation(
  rowQ: Question,
  colQ: Question,
  responses: SurveyResponseRecord[]
): {
  rowLabels: string[];
  colLabels: string[];
  matrix: number[][];
  rowTotals: number[];
  colTotals: number[];
  grandTotal: number;
} {
  const getCategoryList = (q: Question): string[] => {
    const cType = toCanonicalType(q.type);
    if (cType === 'linear_scale' || cType === 'icon_rating') {
      const min = q.minRating ?? 1;
      const max = q.maxRating ?? 5;
      return Array.from({ length: max - min + 1 }, (_, i) => String(min + i));
    }
    const base = [...(q.options ?? [])];
    if (q.allowOther) base.push('その他');
    return base;
  };

  const rowLabels = getCategoryList(rowQ);
  const colLabels = getCategoryList(colQ);
  const rowIndex = new Map(rowLabels.map((l, i) => [l, i]));
  const colIndex = new Map(colLabels.map((l, i) => [l, i]));

  const matrix = rowLabels.map(() => colLabels.map(() => 0));
  const rowTotals = rowLabels.map(() => 0);
  const colTotals = colLabels.map(() => 0);
  let grandTotal = 0;

  for (const res of responses) {
    const rVals = extractCategoricalLabels(rowQ, res.answers[rowQ.id]);
    const cVals = extractCategoricalLabels(colQ, res.answers[colQ.id]);
    for (const r of rVals) {
      const ri = rowIndex.get(r);
      if (ri === undefined) continue;
      for (const c of cVals) {
        const ci = colIndex.get(c);
        if (ci === undefined) continue;
        matrix[ri][ci]++;
        rowTotals[ri]++;
        colTotals[ci]++;
        grandTotal++;
      }
    }
  }

  return { rowLabels, colLabels, matrix, rowTotals, colTotals, grandTotal };
}

export function escapeCsvCell(raw: unknown): string {
  let text = raw === null || raw === undefined ? '' : String(raw);
  if (/^[=+\-@\t\r]/.test(text)) {
    text = `'${text}`;
  }
  if (/[",\r\n]/.test(text)) {
    text = `"${text.replace(/"/g, '""')}"`;
  }
  return text;
}

export function buildSurveyCsv(survey: Survey, responses: SurveyResponseRecord[]): string {
  const hasPayments =
    Boolean(survey.payment?.enabled) || responses.some((r) => Boolean(r.payment));
  const headers = [
    'response_id',
    'submitted_at',
    ...survey.questions.map((q) => q.label),
    ...(hasPayments ? ['payment_status', 'payment_amount', 'payment_currency', 'receipt_number', 'paid_at'] : []),
    'user_agent_or_meta',
  ];
  const rows: string[] = [headers.map(escapeCsvCell).join(',')];

  for (const res of responses) {
    const cols: unknown[] = [res.id, res.submittedAt];
    for (const q of survey.questions) {
      cols.push(formatAnswerDisplay(q, res.answers[q.id]));
    }
    if (hasPayments) {
      cols.push(
        res.payment?.status ?? '',
        res.payment ? res.payment.amount : '',
        res.payment?.currency?.toUpperCase() ?? '',
        res.payment?.receiptNumber ?? '',
        res.payment?.paidAt ?? ''
      );
    }
    cols.push(res.userAgentOrMeta ?? '');
    rows.push(cols.map(escapeCsvCell).join(','));
  }

  return '\uFEFF' + rows.join('\r\n');
}

export const STRICT_EMAIL_RE = /^[^\s@<>()[\]\\,;:\x00-\x1f\x7f]+@[^\s@<>()[\]\\,;:\x00-\x1f\x7f]+\.[^\s@<>()[\]\\,;:\x00-\x1f\x7f]{2,}$/;

export function sanitizeHeaderLine(raw: string): string {
  return raw.replace(/[\r\n\x00-\x1f\x7f]+/g, ' ').trim();
}

export function sanitizeAttachmentFilename(raw: string, fallback = 'attachment'): string {
  const base = raw
    .replace(/[\r\n\x00-\x1f\x7f"/\\:*?<>|]+/g, '_')
    .replace(/^\.+/, '')
    .trim()
    .slice(0, 140);
  return base || fallback;
}

export function parseRecipientEmailList(raw: unknown): {
  emails: string[];
  invalid: string[];
} {
  const items: string[] = Array.isArray(raw)
    ? raw.map((item) => (typeof item === 'string' ? item : ''))
    : typeof raw === 'string'
      ? raw.split(/[,;\n\r\s]+/)
      : [];

  const emails: string[] = [];
  const invalid: string[] = [];
  const seen = new Set<string>();

  for (const part of items) {
    const cleaned = part.trim().toLowerCase();
    if (!cleaned) continue;
    if (!STRICT_EMAIL_RE.test(cleaned)) {
      invalid.push(part.trim());
      continue;
    }
    if (!seen.has(cleaned)) {
      seen.add(cleaned);
      emails.push(cleaned);
    }
    if (emails.length >= 20) break;
  }

  return { emails, invalid };
}

export function validateSurveyNotification(raw: unknown): {
  valid: boolean;
  notification?: SurveyNotificationConfig;
  error?: string;
} {
  if (raw === undefined || raw === null) {
    return { valid: true, notification: undefined };
  }
  if (typeof raw !== 'object' || Array.isArray(raw)) {
    return { valid: false, error: 'メール通知設定の形式が不正です。' };
  }
  const obj = raw as Record<string, unknown>;
  const enabled = obj.enabled !== false;
  const sendRespondentCopy = Boolean(obj.sendRespondentCopy);
  const rawFormat = obj.emailFormat;
  const emailFormat =
    rawFormat === 'html' || rawFormat === 'plain' ? rawFormat : 'default';
  const parsed = parseRecipientEmailList(obj.recipientEmails);
  if (parsed.invalid.length > 0) {
    return {
      valid: false,
      error: `送信先メールアドレスの形式が不正です: ${parsed.invalid[0]}`,
    };
  }
  return {
    valid: true,
    notification: {
      enabled,
      recipientEmails: parsed.emails,
      sendRespondentCopy,
      emailFormat,
    },
  };
}

export function formatCurrencyAmount(amount: number, currency: SupportedCurrency = 'jpy'): string {
  const safe = Number.isFinite(amount) ? Math.max(0, Math.round(amount)) : 0;
  if (currency === 'usd') {
    return `$${safe.toLocaleString('en-US')}`;
  }
  return `¥${safe.toLocaleString('ja-JP')}`;
}

export function validateSurveyPayment(raw: unknown): {
  valid: boolean;
  payment?: SurveyPaymentConfig;
  error?: string;
} {
  if (raw === undefined || raw === null) {
    return { valid: true, payment: undefined };
  }
  if (typeof raw !== 'object' || Array.isArray(raw)) {
    return { valid: false, error: '決済設定の形式が不正です。' };
  }
  const obj = raw as Record<string, unknown>;
  const enabled = Boolean(obj.enabled);
  const currency: SupportedCurrency = obj.currency === 'usd' ? 'usd' : 'jpy';
  const rawAmount = typeof obj.amount === 'number' ? obj.amount : Number(obj.amount ?? 0);
  const amount = Number.isFinite(rawAmount) ? Math.round(rawAmount) : 0;
  const itemName = typeof obj.itemName === 'string' ? sanitizeHeaderLine(obj.itemName).slice(0, 120) : '';
  const taxRatePercent: 0 | 8 | 10 =
    obj.taxRatePercent === 0 || obj.taxRatePercent === 8 ? obj.taxRatePercent : 10;
  const issueReceipt = obj.issueReceipt !== false;
  const sendReceiptEmail = obj.sendReceiptEmail !== false;
  const showPayerName = obj.showPayerName !== false;

  if (enabled) {
    const minAmount = currency === 'jpy' ? 50 : 1;
    const maxAmount = currency === 'jpy' ? 9999999 : 99999;
    if (!Number.isInteger(amount) || amount < minAmount || amount > maxAmount) {
      return {
        valid: false,
        error:
          currency === 'jpy'
            ? '決済金額は 50円 〜 9,999,999円 の整数で指定してください。'
            : '決済金額は 1 USD 〜 99,999 USD の整数で指定してください。',
      };
    }
    if (!itemName) {
      return {
        valid: false,
        error: '決済を有効にする場合は品目名（領収書の但し書き）を入力してください。',
      };
    }
  }

  return {
    valid: true,
    payment: {
      enabled,
      amount: Math.max(0, amount),
      currency,
      itemName,
      taxRatePercent,
      issueReceipt,
      sendReceiptEmail,
      showPayerName,
    },
  };
}

export function validateSurveySecurity(raw: unknown): {
  valid: boolean;
  security?: SurveySecurityConfig;
  error?: string;
} {
  if (raw === undefined || raw === null) {
    return { valid: true, security: undefined };
  }
  if (typeof raw !== 'object' || Array.isArray(raw)) {
    return { valid: false, error: 'セキュリティ設定の形式が不正です。' };
  }
  const obj = raw as Record<string, unknown>;
  const turnstileMode =
    obj.turnstileMode === 'required' || obj.turnstileMode === 'disabled'
      ? obj.turnstileMode
      : 'default';
  return {
    valid: true,
    security: {
      turnstileMode,
    },
  };
}

export function validateSurveyReferenceFiles(raw: unknown): {
  valid: boolean;
  referenceFiles: SurveyReferenceFile[];
  error?: string;
} {
  if (raw === undefined || raw === null) {
    return { valid: true, referenceFiles: [] };
  }
  if (!Array.isArray(raw)) {
    return { valid: false, referenceFiles: [], error: '参照用書類一覧の形式が不正です。' };
  }
  if (raw.length > 20) {
    return { valid: false, referenceFiles: [], error: '参照用書類は最大20件まで登録できます。' };
  }
  const seen = new Set<string>();
  const out: SurveyReferenceFile[] = [];
  for (const item of raw) {
    if (!item || typeof item !== 'object' || Array.isArray(item)) {
      return { valid: false, referenceFiles: [], error: '参照用書類データの形式が不正です。' };
    }
    const obj = item as Record<string, unknown>;
    const id = typeof obj.id === 'string' ? obj.id.trim() : '';
    if (!id || !/^[a-zA-Z0-9_-]{8,120}$/.test(id)) {
      return { valid: false, referenceFiles: [], error: '参照用書類のIDが不正です。' };
    }
    if (seen.has(id)) continue;
    seen.add(id);

    const fileName = sanitizeAttachmentFilename(
      typeof obj.fileName === 'string' ? obj.fileName : 'document'
    );
    const mimeType =
      sanitizeHeaderLine(typeof obj.mimeType === 'string' ? obj.mimeType : '') ||
      'application/octet-stream';
    const fileSize =
      typeof obj.fileSize === 'number' && Number.isFinite(obj.fileSize)
        ? Math.max(0, Math.round(obj.fileSize))
        : 0;
    const stampSeal = Boolean(obj.stampSeal);
    const sealPosition: ReferenceSealPosition =
      obj.sealPosition === 'first-page-top-right' || obj.sealPosition === 'all-pages-bottom-right'
        ? obj.sealPosition
        : 'last-page-bottom-right';
    const attachToEmail = obj.attachToEmail !== false;
    const uploadedAt =
      typeof obj.uploadedAt === 'string' && obj.uploadedAt.trim()
        ? obj.uploadedAt.trim().slice(0, 64)
        : new Date().toISOString();

    const signatureSlots = sanitizePdfSignatureSlots(obj.signatureSlots);
    const allowRespondentDirectSign = Boolean(obj.allowRespondentDirectSign);
    const allowRespondentFreeSign = Boolean(obj.allowRespondentFreeSign);

    out.push({
      id,
      fileName,
      mimeType,
      fileSize,
      stampSeal,
      sealPosition,
      attachToEmail,
      uploadedAt,
      ...(signatureSlots.length > 0 ? { signatureSlots } : {}),
      ...(allowRespondentDirectSign ? { allowRespondentDirectSign: true } : {}),
      ...(allowRespondentFreeSign ? { allowRespondentFreeSign: true } : {}),
    });
  }
  return { valid: true, referenceFiles: out };
}

export function validateSignedPdfDocuments(
  raw: unknown,
  referenceFiles: SurveyReferenceFile[]
): {
  valid: boolean;
  signedDocuments: SignedPdfDocumentRecord[];
  error?: string;
} {
  const refMap = new Map<string, SurveyReferenceFile>();
  for (const rf of referenceFiles) {
    if (rf.mimeType === 'application/pdf' || rf.fileName.toLowerCase().endsWith('.pdf')) {
      refMap.set(rf.id, rf);
    }
  }

  const normalizedInput = Array.isArray(raw) ? raw : [];
  if (raw !== undefined && raw !== null && !Array.isArray(raw)) {
    return { valid: false, signedDocuments: [], error: 'PDF署名の形式が不正です。' };
  }

  const out: SignedPdfDocumentRecord[] = [];
  const seenFiles = new Set<string>();
  const signedDocByFile = new Map<string, SignedPdfDocumentRecord>();

  for (const item of normalizedInput) {
    if (!item || typeof item !== 'object' || Array.isArray(item)) {
      return { valid: false, signedDocuments: [], error: 'PDF署名データの形式が不正です。' };
    }
    const obj = item as Record<string, unknown>;
    const fileId = typeof obj.fileId === 'string' ? obj.fileId.trim() : '';
    const refFile = refMap.get(fileId);
    if (!refFile) {
      return { valid: false, signedDocuments: [], error: '指定されたPDF書類が見つかりません。' };
    }
    if (seenFiles.has(fileId)) continue;
    seenFiles.add(fileId);

    const rawSigs = Array.isArray(obj.signatures) ? obj.signatures : [];
    const sigs: SignedPdfSignaturePlacement[] = [];
    for (let i = 0; i < rawSigs.length && sigs.length < 30; i++) {
      const s = rawSigs[i];
      if (!s || typeof s !== 'object' || Array.isArray(s)) continue;
      const so = s as Record<string, unknown>;
      const imageDataUrl = typeof so.imageDataUrl === 'string' ? so.imageDataUrl.trim() : '';
      if (!/^data:image\/png;base64,[A-Za-z0-9+/=]+$/.test(imageDataUrl) || imageDataUrl.length > 400_000) {
        return { valid: false, signedDocuments: [], error: `「${refFile.fileName}」の署名画像データが不正です。` };
      }
      const widthRatio = clampRatio(so.widthRatio, 0.04, 0.85, 0.28);
      const heightRatio = clampRatio(so.heightRatio, 0.025, 0.5, 0.08);
      const xRatio = clampRatio(so.xRatio, 0, Math.max(0, 1 - widthRatio), 0.5);
      const yRatio = clampRatio(so.yRatio, 0, Math.max(0, 1 - heightRatio), 0.75);
      const pageIndex =
        typeof so.pageIndex === 'number' && Number.isFinite(so.pageIndex)
          ? Math.min(500, Math.max(0, Math.floor(so.pageIndex)))
          : 0;
      const slotId =
        typeof so.slotId === 'string' && so.slotId.trim()
          ? so.slotId.trim().slice(0, 80)
          : `sig_${i + 1}`;
      const mode: 'draw' | 'type' = so.mode === 'type' ? 'type' : 'draw';
      const typedText =
        typeof so.typedText === 'string' && so.typedText.trim()
          ? so.typedText.trim().slice(0, 80)
          : undefined;
      const fontStyle =
        so.fontStyle === 'mincho' || so.fontStyle === 'gothic' || so.fontStyle === 'script'
          ? so.fontStyle
          : undefined;
      const label =
        typeof so.label === 'string' && so.label.trim() ? so.label.trim().slice(0, 60) : undefined;
      const signedAt =
        typeof so.signedAt === 'string' && so.signedAt.trim()
          ? so.signedAt.trim().slice(0, 64)
          : new Date().toISOString();

      sigs.push({
        slotId,
        ...(label ? { label } : {}),
        pageIndex,
        xRatio,
        yRatio,
        widthRatio,
        heightRatio,
        mode,
        imageDataUrl,
        ...(typedText ? { typedText } : {}),
        ...(fontStyle ? { fontStyle } : {}),
        signedAt,
      });
    }

    if (sigs.length > 0) {
      const rec: SignedPdfDocumentRecord = {
        fileId,
        fileName: refFile.fileName,
        signedAt:
          typeof obj.signedAt === 'string' && obj.signedAt.trim()
            ? obj.signedAt.trim().slice(0, 64)
            : new Date().toISOString(),
        signatures: sigs,
      };
      out.push(rec);
      signedDocByFile.set(fileId, rec);
    }
  }

  for (const rf of refMap.values()) {
    const reqSlots = (rf.signatureSlots ?? []).filter(
      (slot) => slot.kind === 'respondent_signature' && slot.required !== false
    );
    if (reqSlots.length > 0) {
      const rec = signedDocByFile.get(rf.id);
      const signedSlotIds = new Set((rec?.signatures ?? []).map((s) => s.slotId));
      const missing = reqSlots.find((slot) => !signedSlotIds.has(slot.id));
      if (missing) {
        const slotLabel = missing.label ? `（${missing.label}）` : '';
        return {
          valid: false,
          signedDocuments: [],
          error: `「${rf.fileName}」の必須サイン欄${slotLabel}に署名してください。`,
        };
      }
    }
  }

  return { valid: true, signedDocuments: out };
}

export function extractRespondentCustomerInfo(
  questions: Question[],
  answers: Record<string, AnswerValue>,
  fallbackEmail?: string | null,
  fallbackName?: string | null
): { customerName: string | null; customerEmail: string | null } {
  let customerName: string | null = fallbackName?.trim().slice(0, 100) || null;
  let customerEmail: string | null =
    fallbackEmail && STRICT_EMAIL_RE.test(fallbackEmail.trim().toLowerCase())
      ? fallbackEmail.trim().toLowerCase()
      : null;

  for (const q of questions) {
    const t = toCanonicalType(q.type);
    const val = answers[q.id];

    if (!customerName && t === 'signature' && val && typeof val === 'object' && !Array.isArray(val) && 'typedText' in val) {
      const typed = (val as SignatureAnswerValue).typedText?.trim();
      if (typed) customerName = typed.slice(0, 100);
    }

    if (typeof val !== 'string') continue;
    const trimmed = val.trim();
    if (!trimmed) continue;

    if (!customerName && t === 'full_name') {
      customerName = trimmed.slice(0, 100);
    }
    if (!customerEmail && (t === 'email' || (t === 'short_text' && q.textFormat === 'email'))) {
      if (STRICT_EMAIL_RE.test(trimmed.toLowerCase())) {
        customerEmail = trimmed.toLowerCase();
      }
    }
  }

  return { customerName, customerEmail };
}

export interface EmailAttachmentPayload {
  filename: string;
  contentType: string;
  base64Content: string;
  size: number;
  qrValue?: string;
  qrLabel?: string;
}

export interface EmailInlineQrItem {
  cid: string;
  filename: string;
  sizeLabel: string;
  qrValue: string;
  qrLabel: string;
}

export function escapeHtml(raw: unknown): string {
  const str = raw === null || raw === undefined ? '' : String(raw);
  return str
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

export function sanitizeHttpUrl(raw: string | null | undefined): string | null {
  if (!raw || typeof raw !== 'string') return null;
  const trimmed = raw.trim();
  if (!trimmed || /[\r\n\x00-\x1f\x7f]/.test(trimmed)) return null;
  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') return null;
    return parsed.toString();
  } catch {
    return null;
  }
}

export function getPermissionsForRolePreset(
  role: SurveyCollaboratorRole
): SurveyCollaboratorPermissions {
  switch (role) {
    case 'owner':
    case 'manager':
      return { canEdit: true, canViewResults: true, canManageShare: true };
    case 'editor':
      return { canEdit: true, canViewResults: true, canManageShare: false };
    case 'editor_only':
      return { canEdit: true, canViewResults: false, canManageShare: false };
    case 'viewer':
      return { canEdit: false, canViewResults: true, canManageShare: false };
    default:
      return { canEdit: true, canViewResults: true, canManageShare: false };
  }
}

export function sanitizeCollaboratorPermissions(
  raw: unknown,
  fallbackRole: SurveyCollaboratorRole = 'editor'
): SurveyCollaboratorPermissions {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    return getPermissionsForRolePreset(fallbackRole);
  }
  const obj = raw as Record<string, unknown>;
  const canEdit = Boolean(obj.canEdit);
  const canViewResults = Boolean(obj.canViewResults);
  const canManageShare = Boolean(obj.canManageShare);
  if (!canEdit && !canViewResults && !canManageShare) {
    return { canEdit: false, canViewResults: true, canManageShare: false };
  }
  return { canEdit, canViewResults, canManageShare };
}

export function resolveRoleFromPermissions(
  dbRole: string,
  permissions: SurveyCollaboratorPermissions
): SurveyCollaboratorRole {
  if (dbRole === 'owner') return 'owner';
  if (permissions.canEdit && permissions.canViewResults && permissions.canManageShare) {
    return 'manager';
  }
  if (permissions.canEdit && permissions.canViewResults && !permissions.canManageShare) {
    return 'editor';
  }
  if (permissions.canEdit && !permissions.canViewResults && !permissions.canManageShare) {
    return 'editor_only';
  }
  if (!permissions.canEdit && permissions.canViewResults && !permissions.canManageShare) {
    return 'viewer';
  }
  return 'custom';
}

export function parseStoredCollaboratorPermissions(
  dbRole: string,
  permissionsJson?: string | null
): {
  role: SurveyCollaboratorRole;
  permissions: SurveyCollaboratorPermissions;
} {
  if (dbRole === 'owner') {
    return {
      role: 'owner',
      permissions: { canEdit: true, canViewResults: true, canManageShare: true },
    };
  }
  if (permissionsJson) {
    try {
      const parsed = JSON.parse(permissionsJson) as Partial<SurveyCollaboratorPermissions>;
      const perms = sanitizeCollaboratorPermissions(parsed, 'editor');
      return {
        role: resolveRoleFromPermissions(dbRole, perms),
        permissions: perms,
      };
    } catch {
      // fall through to legacy editor defaults
    }
  }
  const fallback = getPermissionsForRolePreset('editor');
  return { role: 'editor', permissions: fallback };
}

export function formatCollaboratorRoleLabel(
  role: SurveyCollaboratorRole,
  permissions?: SurveyCollaboratorPermissions
): string {
  switch (role) {
    case 'owner':
      return 'オーナー';
    case 'manager':
      return '共同管理者';
    case 'editor':
      return '編集者';
    case 'editor_only':
      return '編集のみ';
    case 'viewer':
      return '閲覧のみ';
    case 'custom': {
      if (!permissions) return 'カスタム権限';
      const parts: string[] = [];
      if (permissions.canEdit) parts.push('編集');
      if (permissions.canViewResults) parts.push('集計閲覧');
      if (permissions.canManageShare) parts.push('共有管理');
      return parts.length > 0 ? parts.join('・') : 'カスタム権限';
    }
  }
}

export function listPermissionLabels(permissions: SurveyCollaboratorPermissions): string[] {
  const list: string[] = [];
  if (permissions.canEdit) list.push('設問・フォーム設定の編集');
  if (permissions.canViewResults) list.push('回答・集計結果の閲覧および出力');
  if (permissions.canManageShare) list.push('共有メンバーの管理');
  return list;
}

export function normalizePublicOrigin(raw: string | null | undefined): string | null {
  if (!raw || typeof raw !== 'string') return null;
  const trimmed = raw.trim();
  if (!trimmed || /[\r\n\x00-\x1f\x7f]/.test(trimmed)) return null;
  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') return null;
    if (parsed.username || parsed.password) return null;
    if (!parsed.hostname) return null;
    return parsed.origin;
  } catch {
    return null;
  }
}

export function formatEmailFileSizeLabel(bytes: number): string {
  const safe = Number.isFinite(bytes) ? Math.max(0, bytes) : 0;
  if (safe >= 1024 * 1024) {
    return `${(safe / (1024 * 1024)).toFixed(1)}MB`;
  }
  return `${Math.max(1, Math.ceil(safe / 1024))}KB`;
}

export function renderEmailAttachmentQrSectionHtml(items?: EmailInlineQrItem[]): string {
  if (!items || items.length === 0) return '';
  const cardsHtml = items
    .map((item) => {
      const safeCid = sanitizeHeaderLine(item.cid).replace(/[^a-zA-Z0-9._@-]/g, '');
      return `
        <tr>
          <td style="padding:10px 12px;border-bottom:1px solid #e2e8f0;vertical-align:middle;">
            <div style="font-size:13px;font-weight:700;color:#0f172a;word-break:break-word;">${escapeHtml(item.filename)}</div>
            <div style="font-size:11px;color:#475569;margin-top:3px;">${escapeHtml(item.qrLabel)}・容量 ${escapeHtml(item.sizeLabel)}</div>
            <div style="font-size:11px;color:#334155;font-family:ui-monospace,SFMono-Regular,Menlo,Consolas,monospace;margin-top:4px;word-break:break-all;">照合ID: ${escapeHtml(item.qrValue)}</div>
          </td>
          <td style="padding:10px 12px;border-bottom:1px solid #e2e8f0;width:118px;text-align:center;vertical-align:middle;background-color:#ffffff;">
            <img src="cid:${escapeHtml(safeCid)}" alt="${escapeHtml(item.filename)} 照合用QRコード" width="96" height="96" style="display:block;margin:0 auto;border:1px solid #cbd5e1;background-color:#ffffff;" />
          </td>
        </tr>`;
    })
    .join('');

  return `
    <div style="margin-top:18px;border:1px solid #cbd5e1;border-radius:8px;overflow:hidden;background-color:#f8fafc;">
      <div style="padding:10px 14px;background-color:#0f172a;color:#ffffff;font-size:12px;font-weight:700;">
        照合用QRコード（${items.length}件）
      </div>
      <table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="border-collapse:collapse;background-color:#ffffff;">
        ${cardsHtml}
      </table>
      <div style="padding:8px 12px;font-size:11px;color:#475569;background-color:#f8fafc;">
        管理画面の「QR照合」から上記QRコードを読み取ると、対応する書類・受付情報を照合できます。
      </div>
    </div>`;
}

function renderHtmlEmailShell(options: {
  badge: string;
  heading: string;
  leadHtml: string;
  metaRows: { label: string; value: string; mono?: boolean }[];
  bodyHtml: string;
  inlineQrItems?: EmailInlineQrItem[];
  cta?: { label: string; url: string };
}): string {
  const safeCtaUrl = options.cta ? sanitizeHttpUrl(options.cta.url) : null;
  const metaRowsHtml = options.metaRows
    .map(
      (row) => `
        <tr>
          <td style="padding:8px 12px;font-size:12px;font-weight:700;color:#475569;width:130px;vertical-align:top;border-bottom:1px solid #e2e8f0;background-color:#f8fafc;">${escapeHtml(row.label)}</td>
          <td style="padding:8px 12px;font-size:13px;color:#0f172a;vertical-align:top;border-bottom:1px solid #e2e8f0;${row.mono ? "font-family:ui-monospace,SFMono-Regular,Menlo,Consolas,monospace;word-break:break-all;" : ''}">${escapeHtml(row.value)}</td>
        </tr>`
    )
    .join('');

  const qrSectionHtml = renderEmailAttachmentQrSectionHtml(options.inlineQrItems);

  const ctaHtml =
    options.cta && safeCtaUrl
      ? `<div style="margin:24px 0 8px;text-align:center;">
          <a href="${escapeHtml(safeCtaUrl)}" target="_blank" rel="noopener noreferrer" style="display:inline-block;padding:12px 26px;background-color:#2563eb;color:#ffffff;font-size:14px;font-weight:700;text-decoration:none;border-radius:10px;">${escapeHtml(options.cta.label)}</a>
        </div>`
      : '';

  return `<!DOCTYPE html>
<html lang="ja">
<head>
  <meta charset="UTF-8" />
  <meta name="viewport" content="width=device-width,initial-scale=1.0" />
  <title>${escapeHtml(options.heading)}</title>
</head>
<body style="margin:0;padding:0;background-color:#f1f5f9;font-family:'Meiryo','メイリオ',-apple-system,BlinkMacSystemFont,'Hiragino Sans','Yu Gothic UI',sans-serif;color:#0f172a;line-height:1.6;">
  <table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="background-color:#f1f5f9;padding:28px 14px;">
    <tr>
      <td align="center">
        <table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="max-width:620px;background-color:#ffffff;border:1px solid #cbd5e1;border-radius:14px;overflow:hidden;">
          <tr>
            <td style="background-color:#0f172a;padding:20px 24px;color:#ffffff;">
              <div style="font-size:11px;font-weight:700;letter-spacing:0.08em;color:#93c5fd;margin-bottom:6px;">${escapeHtml(options.badge)}</div>
              <div style="font-size:18px;font-weight:700;line-height:1.4;color:#ffffff;">${escapeHtml(options.heading)}</div>
            </td>
          </tr>
          <tr>
            <td style="padding:24px;">
              <p style="margin:0 0 18px;font-size:14px;color:#334155;">${options.leadHtml}</p>
              <table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="border:1px solid #e2e8f0;border-radius:10px;border-collapse:separate;border-spacing:0;overflow:hidden;margin-bottom:20px;">
                ${metaRowsHtml}
              </table>
              ${options.bodyHtml}
              ${qrSectionHtml}
              ${ctaHtml}
            </td>
          </tr>
          <tr>
            <td style="padding:16px 24px;background-color:#f8fafc;border-top:1px solid #e2e8f0;text-align:center;font-size:12px;color:#64748b;">
              <div style="font-weight:700;color:#334155;margin-bottom:2px;">関原賢樹　集計システム</div>
              <div>©Kenki Sekihara All Rights Reserved.</div>
            </td>
          </tr>
        </table>
      </td>
    </tr>
  </table>
</body>
</html>`;
}

export function buildPlainTextNotificationEmail(
  survey: Survey,
  responseId: string,
  submittedAtIso: string,
  answers: Record<string, AnswerValue>,
  publicOrigin?: string | null,
  extraInlineQrItems?: EmailInlineQrItem[],
  extraAttachmentSummaries?: { filename: string; size: number }[]
): {
  subject: string;
  text: string;
  html: string;
  attachments: EmailAttachmentPayload[];
} {
  const submittedJa = (() => {
    const d = new Date(submittedAtIso);
    if (Number.isNaN(d.getTime())) return submittedAtIso;
    return d.toLocaleString('ja-JP', { timeZone: 'Asia/Tokyo', hour12: false });
  })();

  const cleanTitle = sanitizeHeaderLine(survey.title || 'アンケート');
  const subject = sanitizeHeaderLine(`【回答受信】${cleanTitle}（${submittedJa}）`);
  const origin = normalizePublicOrigin(publicOrigin);
  const surveyUrl = origin ? `${origin}/s/${survey.slug}` : `/s/${survey.slug}`;
  const resultsUrl = origin
    ? `${origin}/admin/surveys/${survey.id}/results`
    : `/admin/surveys/${survey.id}/results`;

  const lines: string[] = [
    '新しいアンケート回答を受信しました。',
    '',
    `アンケート名: ${survey.title}`,
    `回答用URL: ${surveyUrl}`,
    `集計結果URL: ${resultsUrl}`,
    `受付番号: ${responseId}`,
    `回答日時: ${submittedJa}`,
    '',
    '----------------------------------------',
    '回答内容',
    '----------------------------------------',
  ];

  const attachments: EmailAttachmentPayload[] = [];
  const usedNames = new Set<string>();
  const qaHtmlBlocks: string[] = [];

  survey.questions.forEach((q, idx) => {
    const cType = toCanonicalType(q.type);
    const val = answers[q.id];
    const display = formatAnswerDisplay(q, val) || '（未回答）';
    lines.push(`[${idx + 1}] ${q.label}`);
    lines.push(display);
    lines.push('');

    const escapedVal = escapeHtml(display).replace(/\r?\n/g, '<br />');
    qaHtmlBlocks.push(`
      <div style="padding:12px 14px;border:1px solid #e2e8f0;border-radius:10px;background-color:#ffffff;margin-bottom:10px;">
        <div style="font-size:12px;font-weight:700;color:#2563eb;margin-bottom:4px;">Q${idx + 1}. ${escapeHtml(q.label)}</div>
        <div style="font-size:14px;color:#0f172a;word-break:break-word;">${escapedVal}</div>
      </div>
    `);

    if (cType === 'file_upload' && Array.isArray(val)) {
      for (const item of val as UploadedFileItem[]) {
        if (!item || typeof item.dataUrl !== 'string') continue;
        const commaIdx = item.dataUrl.indexOf(',');
        if (!item.dataUrl.startsWith('data:') || commaIdx <= 5) continue;
        const headerMeta = item.dataUrl.slice(5, commaIdx);
        if (!headerMeta.includes(';base64')) continue;
        const mime = headerMeta.split(';')[0] || item.type || 'application/octet-stream';
        const base64Content = item.dataUrl.slice(commaIdx + 1).replace(/\s+/g, '');

        let filename = sanitizeAttachmentFilename(item.name || 'file');
        if (usedNames.has(filename)) {
          const dot = filename.lastIndexOf('.');
          const stem = dot > 0 ? filename.slice(0, dot) : filename;
          const ext = dot > 0 ? filename.slice(dot) : '';
          let counter = 2;
          while (usedNames.has(`${stem}_${counter}${ext}`)) counter++;
          filename = `${stem}_${counter}${ext}`;
        }
        usedNames.add(filename);

        attachments.push({
          filename,
          contentType: sanitizeHeaderLine(mime) || 'application/octet-stream',
          base64Content,
          size: item.size,
          qrValue: item.id || responseId,
          qrLabel: item.id ? '提出ファイルID' : '受付番号',
        });
      }
    }
  });

  const combinedList: { filename: string; size: number }[] = [
    ...attachments.map((a) => ({ filename: a.filename, size: a.size })),
    ...(extraAttachmentSummaries ?? []),
  ];

  let attachmentsHtml = '';
  if (combinedList.length > 0) {
    lines.push('----------------------------------------');
    lines.push(`添付ファイル (${combinedList.length}件)`);
    const attItemsHtml: string[] = [];
    combinedList.forEach((att, idx) => {
      const sizeLabel = formatEmailFileSizeLabel(att.size);
      lines.push(`- [${idx + 1}] ${att.filename} (${sizeLabel})`);
      attItemsHtml.push(
        `<li style="margin:4px 0;font-size:13px;color:#1e293b;">${escapeHtml(att.filename)} <span style="color:#64748b;">(${escapeHtml(sizeLabel)})</span></li>`
      );
    });
    lines.push('');
    attachmentsHtml = `
      <div style="margin-top:16px;padding:12px 14px;border:1px solid #cbd5e1;border-radius:10px;background-color:#f8fafc;">
        <div style="font-size:12px;font-weight:700;color:#334155;margin-bottom:6px;">添付ファイル（${combinedList.length}件）</div>
        <ul style="margin:0;padding-left:18px;">${attItemsHtml.join('')}</ul>
      </div>
    `;
  }

  lines.push('----------------------------------------');
  lines.push('関原賢樹　集計システム');

  const html = renderHtmlEmailShell({
    badge: '回答受信通知',
    heading: cleanTitle,
    leadHtml: '新しいアンケート回答を受信しました。回答内容は以下のとおりです。',
    metaRows: [
      { label: 'アンケート名', value: survey.title || cleanTitle },
      { label: '回答日時', value: submittedJa },
      { label: '受付番号', value: responseId, mono: true },
      { label: '回答用URL', value: surveyUrl, mono: true },
    ],
    bodyHtml: `
      <div style="font-size:13px;font-weight:700;color:#334155;margin-bottom:10px;">回答内容</div>
      ${qaHtmlBlocks.join('')}
      ${attachmentsHtml}
    `,
    inlineQrItems: extraInlineQrItems,
    cta: origin ? { label: '集計結果を確認する', url: resultsUrl } : undefined,
  });

  return {
    subject,
    text: lines.join('\r\n'),
    html,
    attachments,
  };
}

export function buildRespondentCopyEmail(
  survey: Survey,
  responseId: string,
  submittedAtIso: string,
  answers: Record<string, AnswerValue>,
  publicOrigin?: string | null,
  inlineQrItems?: EmailInlineQrItem[],
  attachmentSummaries?: { filename: string; size: number }[]
): {
  subject: string;
  text: string;
  html: string;
} {
  const submittedJa = (() => {
    const d = new Date(submittedAtIso);
    if (Number.isNaN(d.getTime())) return submittedAtIso;
    return d.toLocaleString('ja-JP', { timeZone: 'Asia/Tokyo', hour12: false });
  })();

  const cleanTitle = sanitizeHeaderLine(survey.title || 'アンケート');
  const subject = sanitizeHeaderLine(`【回答控え】${cleanTitle}`);
  const origin = normalizePublicOrigin(publicOrigin);
  const surveyUrl = origin ? `${origin}/s/${survey.slug}` : `/s/${survey.slug}`;

  const lines: string[] = [
    `「${survey.title}」へのご回答ありがとうございました。`,
    'ご入力いただいた回答内容の控えをお送りいたします。',
    '',
    `アンケート名: ${survey.title}`,
    `アンケートURL: ${surveyUrl}`,
    `受付番号: ${responseId}`,
    `回答日時: ${submittedJa}`,
    '',
    '----------------------------------------',
    'ご回答内容の控え',
    '----------------------------------------',
  ];

  const qaHtmlBlocks: string[] = [];
  survey.questions.forEach((q, idx) => {
    const display = formatAnswerDisplay(q, answers[q.id]) || '（未回答）';
    lines.push(`[${idx + 1}] ${q.label}`);
    lines.push(display);
    lines.push('');

    const escapedVal = escapeHtml(display).replace(/\r?\n/g, '<br />');
    qaHtmlBlocks.push(`
      <div style="padding:12px 14px;border:1px solid #e2e8f0;border-radius:10px;background-color:#ffffff;margin-bottom:10px;">
        <div style="font-size:12px;font-weight:700;color:#2563eb;margin-bottom:4px;">Q${idx + 1}. ${escapeHtml(q.label)}</div>
        <div style="font-size:14px;color:#0f172a;word-break:break-word;">${escapedVal}</div>
      </div>
    `);
  });

  let attachmentsHtml = '';
  if (attachmentSummaries && attachmentSummaries.length > 0) {
    lines.push('----------------------------------------');
    lines.push(`添付書類 (${attachmentSummaries.length}件)`);
    const listHtml = attachmentSummaries
      .map((att, idx) => {
        const sizeLabel = formatEmailFileSizeLabel(att.size);
        lines.push(`- [${idx + 1}] ${att.filename} (${sizeLabel})`);
        return `<li style="margin:4px 0;font-size:13px;color:#1e293b;">${escapeHtml(att.filename)} <span style="color:#64748b;">(${escapeHtml(sizeLabel)})</span></li>`;
      })
      .join('');
    lines.push('');
    attachmentsHtml = `
      <div style="margin-top:16px;padding:12px 14px;border:1px solid #cbd5e1;border-radius:10px;background-color:#f8fafc;">
        <div style="font-size:12px;font-weight:700;color:#334155;margin-bottom:6px;">添付書類（${attachmentSummaries.length}件）</div>
        <ul style="margin:0;padding-left:18px;">${listHtml}</ul>
      </div>
    `;
  }

  lines.push('----------------------------------------');
  lines.push('関原賢樹　集計システム');

  const html = renderHtmlEmailShell({
    badge: 'ご回答内容の控え',
    heading: cleanTitle,
    leadHtml: `「<strong>${escapeHtml(survey.title || cleanTitle)}</strong>」へのご回答ありがとうございました。ご入力いただいた内容の控えをお送りいたします。`,
    metaRows: [
      { label: 'アンケート名', value: survey.title || cleanTitle },
      { label: '回答日時', value: submittedJa },
      { label: '受付番号', value: responseId, mono: true },
    ],
    bodyHtml: `
      <div style="font-size:13px;font-weight:700;color:#334155;margin-bottom:10px;">ご回答内容</div>
      ${qaHtmlBlocks.join('')}
      ${attachmentsHtml}
    `,
    inlineQrItems,
    cta: origin ? { label: 'アンケートページを見る', url: surveyUrl } : undefined,
  });

  return {
    subject,
    text: lines.join('\r\n'),
    html,
  };
}

export function buildShareNotificationEmail(params: {
  surveyTitle: string;
  surveySlug: string;
  inviterName: string;
  inviterEmail: string;
  editorUrl: string;
  publicOrigin?: string | null;
  roleLabel?: string;
  permissionDetails?: string[];
  ctaLabel?: string;
  inlineQrItems?: EmailInlineQrItem[];
}): {
  subject: string;
  text: string;
  html: string;
} {
  const cleanTitle = sanitizeHeaderLine(params.surveyTitle || 'アンケート');
  const cleanInviter = sanitizeHeaderLine(params.inviterName || params.inviterEmail);
  const roleLabel = sanitizeHeaderLine(params.roleLabel || '編集者');
  const subject = sanitizeHeaderLine(`【共有招待】「${cleanTitle}」（${roleLabel}）へのアクセスが共有されました`);
  const origin =
    normalizePublicOrigin(params.publicOrigin) || normalizePublicOrigin(params.editorUrl);
  const surveyUrl = origin ? `${origin}/s/${params.surveySlug}` : `/s/${params.surveySlug}`;
  const permDetails =
    params.permissionDetails && params.permissionDetails.length > 0
      ? params.permissionDetails
      : ['設問・フォーム設定の編集', '回答・集計結果の閲覧および出力'];

  const lines: string[] = [
    `${cleanInviter} (${params.inviterEmail}) さんから、アンケートの共有招待が届いています。`,
    '',
    `アンケート名: ${params.surveyTitle}`,
    `付与された権限: ${roleLabel}`,
    ...permDetails.map((d) => `  - ${d}`),
    `回答用URL: ${surveyUrl}`,
    `アクセスURL: ${params.editorUrl}`,
    '',
    '管理画面へログインのうえ、上記URLまたはアンケート管理一覧からアクセスできます。',
    '',
    '----------------------------------------',
    '関原賢樹　集計システム',
  ];

  const permListHtml = permDetails
    .map((d) => `<li style="margin:4px 0;font-size:13px;color:#1e293b;">${escapeHtml(d)}</li>`)
    .join('');

  const html = renderHtmlEmailShell({
    badge: 'アンケート共有招待',
    heading: cleanTitle,
    leadHtml: `<strong>${escapeHtml(cleanInviter)}</strong>（${escapeHtml(params.inviterEmail)}）さんから、アンケート「<strong>${escapeHtml(params.surveyTitle || cleanTitle)}</strong>」へのアクセスが共有されました。`,
    metaRows: [
      { label: 'アンケート名', value: params.surveyTitle || cleanTitle },
      { label: '付与された権限', value: roleLabel },
      { label: '招待者', value: `${cleanInviter} (${params.inviterEmail})` },
      { label: '回答用URL', value: surveyUrl, mono: true },
    ],
    bodyHtml: `
      <div style="padding:14px 16px;border:1px solid #bfdbfe;border-radius:10px;background-color:#eff6ff;">
        <div style="font-size:12px;font-weight:700;color:#1d4ed8;margin-bottom:6px;">許可されている操作</div>
        <ul style="margin:0;padding-left:18px;">${permListHtml}</ul>
      </div>
    `,
    inlineQrItems: params.inlineQrItems,
    cta: {
      label: params.ctaLabel || 'アンケートを開く',
      url: params.editorUrl,
    },
  });

  return {
    subject,
    text: lines.join('\r\n'),
    html,
  };
}

export function buildSmtpTestEmail(params: {
  host: string;
  port: number;
  security: string;
  sentAtJa: string;
  inlineQrItems?: EmailInlineQrItem[];
}): {
  subject: string;
  text: string;
  html: string;
} {
  const subject = '【テスト送信】関原賢樹　集計システム SMTP連携確認';
  const text = [
    'このメールは「関原賢樹　集計システム」のSMTP設定テスト送信です。',
    '',
    `送信日時: ${params.sentAtJa}`,
    `SMTPホスト: ${params.host}:${params.port}`,
    `暗号化方式: ${params.security.toUpperCase()}`,
    '',
    '回答受信時・共有招待時にはデザイン済みHTMLメールと添付ファイルが送信されます。',
  ].join('\r\n');

  const html = renderHtmlEmailShell({
    badge: 'SMTP連携テスト',
    heading: 'メール送信設定の確認が完了しました',
    leadHtml: 'このメールは「関原賢樹　集計システム」のSMTP設定テスト送信です。メール配信は正常に動作しています。',
    metaRows: [
      { label: '送信日時', value: params.sentAtJa },
      { label: 'SMTPホスト', value: `${params.host}:${params.port}`, mono: true },
      { label: '暗号化方式', value: params.security.toUpperCase(), mono: true },
    ],
    bodyHtml: `
      <div style="padding:12px 14px;border:1px solid #bbf7d0;border-radius:10px;background-color:#f0fdf4;font-size:13px;color:#166534;">
        アンケートの回答通知・回答者控え・共同編集の招待メールは、こちらの設定を使用してデザイン済みHTMLメールで送信されます。
      </div>
    `,
    inlineQrItems: params.inlineQrItems,
  });

  return { subject, text, html };
}

export function buildPaymentReceiptEmail(params: {
  surveyTitle: string;
  surveySlug: string;
  responseId: string;
  payment: ResponsePaymentSummary;
  issuer?: ReceiptIssuerInfo | null;
  publicOrigin?: string | null;
  inlineQrItems?: EmailInlineQrItem[];
  attachmentSummaries?: { filename: string; size: number }[];
}): {
  subject: string;
  text: string;
  html: string;
} {
  const cleanTitle = sanitizeHeaderLine(params.surveyTitle || 'お支払い手続き');
  const amtLabel = formatCurrencyAmount(params.payment.amount, params.payment.currency);
  const subject = sanitizeHeaderLine(`【領収書送付】${cleanTitle}（領収書番号: ${params.payment.receiptNumber}）`);
  const paidJa = (() => {
    const raw = params.payment.paidAt || new Date().toISOString();
    const d = new Date(raw);
    if (Number.isNaN(d.getTime())) return raw;
    return d.toLocaleString('ja-JP', { timeZone: 'Asia/Tokyo', hour12: false });
  })();
  const addressee = params.payment.customerName?.trim() || 'お客様';
  const origin = normalizePublicOrigin(params.publicOrigin);
  const surveyUrl = origin ? `${origin}/s/${params.surveySlug}` : `/s/${params.surveySlug}`;
  const issuerName = params.issuer?.name || params.payment.issuer?.name || '関原賢樹　集計システム';

  const textLines = [
    `${addressee} 様`,
    '',
    `「${params.surveyTitle}」のお支払い手続きが完了いたしました。`,
    '電子領収書（PDF）を本メールに添付してお送りいたします。',
    '',
    `領収書番号: ${params.payment.receiptNumber}`,
    `決済金額（税込）: ${amtLabel}（税率 ${params.payment.taxRatePercent}%）`,
    `但し書き: ${params.payment.itemName || params.surveyTitle}`,
    `決済日時: ${paidJa}`,
    `受付番号: ${params.responseId}`,
    `発行元: ${issuerName}`,
  ];

  let extraAttachmentsHtml = '';
  if (params.attachmentSummaries && params.attachmentSummaries.length > 0) {
    textLines.push('');
    textLines.push('----------------------------------------');
    textLines.push(`添付書類 (${params.attachmentSummaries.length}件)`);
    const listHtml = params.attachmentSummaries
      .map((att, idx) => {
        const sizeLabel = formatEmailFileSizeLabel(att.size);
        textLines.push(`- [${idx + 1}] ${att.filename} (${sizeLabel})`);
        return `<li style="margin:4px 0;font-size:13px;color:#1e293b;">${escapeHtml(att.filename)} <span style="color:#64748b;">(${escapeHtml(sizeLabel)})</span></li>`;
      })
      .join('');
    extraAttachmentsHtml = `
      <div style="margin-top:14px;padding:12px 14px;border:1px solid #cbd5e1;border-radius:8px;background-color:#f8fafc;">
        <div style="font-size:12px;font-weight:700;color:#334155;margin-bottom:6px;">添付書類一覧（${params.attachmentSummaries.length}件）</div>
        <ul style="margin:0;padding-left:18px;">${listHtml}</ul>
      </div>
    `;
  }

  textLines.push('', '----------------------------------------', '関原賢樹　集計システム');

  const html = renderHtmlEmailShell({
    badge: '電子領収書送付',
    heading: `お支払い完了・領収書（${amtLabel}）`,
    leadHtml: `<strong>${escapeHtml(addressee)}</strong> 様<br />「<strong>${escapeHtml(params.surveyTitle)}</strong>」のお支払いが完了いたしました。添付のPDFファイルにて電子領収書をご確認いただけます。`,
    metaRows: [
      { label: '領収書番号', value: params.payment.receiptNumber, mono: true },
      { label: '決済金額（税込）', value: `${amtLabel}（税率 ${params.payment.taxRatePercent}%）`, mono: true },
      { label: '但し書き', value: params.payment.itemName || params.surveyTitle },
      { label: '決済日時', value: paidJa },
      { label: '受付番号', value: params.responseId, mono: true },
      { label: '発行元', value: issuerName },
    ],
    bodyHtml: `
      <div style="padding:12px 14px;border:1px solid #bfdbfe;border-radius:8px;background-color:#eff6ff;font-size:13px;color:#1e3a8a;">
        本メールに添付されている PDF ファイル（<strong>receipt-${escapeHtml(params.payment.receiptNumber)}.pdf</strong>）が正式な電子領収書です。
      </div>
      ${extraAttachmentsHtml}
    `,
    inlineQrItems: params.inlineQrItems,
    cta: origin ? { label: 'フォームページを見る', url: surveyUrl } : undefined,
  });

  return { subject, text: textLines.join('\r\n'), html };
}

