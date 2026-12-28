import crypto from 'node:crypto';
import zlib from 'node:zlib';
import express from 'express';
import nodemailer from 'nodemailer';
import QRCode from 'qrcode';
import {
  generateAuthenticationOptions,
  generateRegistrationOptions,
  verifyAuthenticationResponse,
  verifyRegistrationResponse,
  type AuthenticationResponseJSON,
  type AuthenticatorTransport,
  type RegistrationResponseJSON,
} from '@simplewebauthn/server';
import { stampContractPdfBytes } from '../src/lib/pdfCore.js';
import {
  generateReceiptPdfBytes,
  generateServerResponseCopyPdfBytes,
} from '../src/lib/receiptPdfServer.js';
import {
  buildDailyTrend,
  buildPaymentReceiptEmail,
  buildPlainTextNotificationEmail,
  buildRespondentCopyEmail,
  buildShareNotificationEmail,
  buildSmtpTestEmail,
  buildSurveyAnalytics,
  buildSurveyCsv,
  computeHasUnpublishedChanges,
  deserializeSurveyPayload,
  extractRespondentCustomerInfo,
  formatCollaboratorRoleLabel,
  formatEmailFileSizeLabel,
  generateRandomSlug,
  isSurveyExpired,
  listPermissionLabels,
  normalizePublicOrigin,
  parseRecipientEmailList,
  parseStoredCollaboratorPermissions,
  resolveRoleFromPermissions,
  sanitizeCollaboratorPermissions,
  sanitizeHeaderLine,
  serializeSurveyPayload,
  STRICT_EMAIL_RE,
  toCanonicalType,
  validateSignedPdfDocuments,
  validateSlugFormat,
  validateSubmittedAnswers,
  validateSurveyNotification,
  validateSurveyPayment,
  validateSurveyQuestions,
  validateSurveyReferenceFiles,
  validateSurveySections,
  validateSurveySecurity,
  type EmailInlineQrItem,
} from '../src/lib/surveyUtils.js';
import { buildSurveyXlsx } from '../src/lib/xlsxExport.js';
import type {
  AdminUserRole,
  AdminUserView,
  AnswerValue,
  CollaboratorPresence,
  CollectedFileRecord,
  EmailFormat,
  PublishedSurveySnapshot,
  QrVerifiedDocumentInfo,
  Question,
  ReceiptIssuerInfo,
  SignedPdfDocumentRecord,
  SignedPdfSignaturePlacement,
  SmtpSecurityMode,
  SmtpSettingsView,
  Survey,
  SurveyCollaboratorPermissions,
  SurveyCollaboratorView,
  SurveyFormMode,
  SurveyReferenceFile,
  SurveyResponseRecord,
  SurveyStatus,
  UploadedFileItem,
} from '../src/types/survey.js';
import { broadcastCollaboratorsUpdated, broadcastRoomUpdate } from './collab.js';
import {
  classifyDbError,
  DbInitError,
  getDb,
  getDbEnvDiagnostics,
  type DbAdapter,
} from './db.js';
import {
  createStripePaymentIntent,
  describeTurnstileVerifyError,
  generateReceiptNumber,
  loadCloudflareConfig,
  loadStripeConfig,
  mapPaymentRow,
  normalizeTurnstileKey,
  probeTurnstileSecretKey,
  resolveEffectiveStripeKeys,
  resolveEffectiveTunnelOrigin,
  resolveEffectiveTurnstileKeys,
  retrieveStripeCheckoutSession,
  retrieveStripePaymentIntent,
  signReceiptToken,
  testStripeAccountConnection,
  toCloudflareSettingsView,
  toDocumentSealSettingsView,
  toStripeSettingsView,
  validateCloudflarePayload,
  validateDocumentSealPayload,
  validateStripePayload,
  verifyReceiptToken,
  verifyStripeWebhookSignature,
  verifyTurnstileToken,
  type SurveyPaymentRow,
} from './integrations.js';
import {
  buildAdminSessionCookieHeader,
  buildClearAdminSessionCookieHeader,
  canUserAccessSurvey,
  getAuthState,
  hashPasswordScrypt,
  INITIAL_ADMIN_EMAIL,
  INITIAL_ADMIN_NAME,
  resolveSessionSecret,
  signAdminToken,
  signUploadToken,
  timingSafeCompareText,
  verifyPasswordScrypt,
  verifyUploadToken,
  type AdminUserRow,
  type AuthenticatedAdmin,
} from './security.js';
import { registerPersonalSuiteRoutes } from './personalSuite.js';
import { registerWorkspaceSuiteRoutes } from './workspaceSuite.js';

interface SurveyRow {
  id: string;
  slug: string;
  title: string;
  description: string;
  questions_json: string;
  status: SurveyStatus;
  closes_at: string | null;
  created_at: string;
  updated_at: string;
  response_count?: number | string;
  collaborator_count?: number | string;
}

interface ResponseRow {
  id: string;
  survey_id: string;
  answers_json: string;
  submitted_at: string;
  user_agent_or_meta: string | null;
}

interface StoredSmtpConfig {
  enabled: boolean;
  host: string;
  port: number;
  security: SmtpSecurityMode;
  username: string;
  passwordEnc: string | null;
  fromEmail: string;
  fromName: string;
  defaultRecipients: string[];
  emailFormat: EmailFormat;
  updatedAt: string | null;
}

const DEFAULT_SMTP_CONFIG: StoredSmtpConfig = {
  enabled: false,
  host: '',
  port: 587,
  security: 'starttls',
  username: '',
  passwordEnc: null,
  fromEmail: '',
  fromName: '関原賢樹　集計システム',
  defaultRecipients: [],
  emailFormat: 'html',
  updatedAt: null,
};

let bootstrapCompletedPromise: Promise<void> | null = null;

async function ensureBootstrapped(db: DbAdapter): Promise<void> {
  if (!bootstrapCompletedPromise) {
    bootstrapCompletedPromise = (async () => {
      await resolveSessionSecret(db);
      await ensureInitialAdminUser(db);
      await seedInitialSurveys(db);
    })().catch((err) => {
      bootstrapCompletedPromise = null;
      throw err;
    });
  }
  await bootstrapCompletedPromise;
}

async function ensureInitialAdminUser(db: DbAdapter): Promise<void> {
  const countRow = await db.queryOne<{ count: number | string }>(
    'SELECT COUNT(*) AS count FROM admin_users'
  );
  if (Number(countRow?.count ?? 0) > 0) return;

  const claimed = await db.queryOne<{ value: string }>(
    'SELECT value FROM admin_config WHERE key = ?',
    ['admin_password_hash']
  );
  const envPass = process.env.ADMIN_PASSCODE?.trim();

  let passwordHash: string | null = null;
  if (claimed?.value) {
    passwordHash = claimed.value;
  } else if (envPass) {
    passwordHash = hashPasswordScrypt(envPass);
  }

  if (!passwordHash) return;

  const now = new Date().toISOString();
  await db.execute(
    `INSERT INTO admin_users (id, email, display_name, password_hash, role, is_active, created_at, updated_at, last_login_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
     ON CONFLICT (email) DO NOTHING`,
    [
      crypto.randomUUID(),
      INITIAL_ADMIN_EMAIL,
      INITIAL_ADMIN_NAME,
      passwordHash,
      'owner',
      1,
      now,
      now,
      null,
    ]
  );
}

async function seedInitialSurveys(db: DbAdapter): Promise<void> {
  const countRow = await db.queryOne<{ count: number | string }>(
    'SELECT COUNT(*) AS count FROM surveys'
  );
  if (Number(countRow?.count ?? 0) > 0) return;

  const now = new Date();
  const oneWeekAgo = new Date(now.getTime() - 7 * 24 * 60 * 60 * 1000).toISOString();
  const twoDaysAgo = new Date(now.getTime() - 2 * 24 * 60 * 60 * 1000).toISOString();
  const nextMonth = new Date(now.getTime() + 30 * 24 * 60 * 60 * 1000).toISOString();

  const survey1Id = crypto.randomUUID();
  const survey1Questions: Question[] = [
    {
      id: 'q_satisfaction',
      type: 'rating',
      label: 'サービスの総合的な満足度を教えてください',
      description: '1（非常に不満）〜 5（非常に満足）でお選びください。',
      required: true,
      minRating: 1,
      maxRating: 5,
      minLabel: '非常に不満',
      maxLabel: '非常に満足',
    },
    {
      id: 'q_usage',
      type: 'single_choice',
      label: '主なご利用頻度を教えてください',
      required: true,
      options: ['毎日', '週に数回', '月に数回', 'ほぼ使っていない'],
    },
    {
      id: 'q_features',
      type: 'multiple_choice',
      label: 'よく利用する機能（複数選択可）',
      required: false,
      options: ['フォーム作成', '回答集計・CSV出力', 'パーマリンク管理', 'API連携'],
    },
    {
      id: 'q_feedback',
      type: 'text',
      label: '改善してほしい点やご要望があればお聞かせください',
      required: false,
      placeholder: '例: モバイルでの操作感について...',
    },
  ];

  const insertSurvey1 = await db.execute(
    `INSERT INTO surveys (id, slug, title, description, questions_json, status, closes_at, created_at, updated_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
     ON CONFLICT (slug) DO NOTHING`,
    [
      survey1Id,
      'csat-2026',
      '2026年 顧客満足度アンケート',
      'サービス品質向上のため、2分ほどでご回答いただけますと幸いです。',
      JSON.stringify(survey1Questions),
      'published',
      nextMonth,
      oneWeekAgo,
      twoDaysAgo,
    ]
  );

  if (insertSurvey1.changes > 0) {
    const sampleAnswers = [
      {
        q_satisfaction: 5,
        q_usage: '毎日',
        q_features: ['フォーム作成', '回答集計・CSV出力'],
        q_feedback: 'シンプルで迷わず回答できました。',
      },
      {
        q_satisfaction: 4,
        q_usage: '週に数回',
        q_features: ['フォーム作成', 'パーマリンク管理'],
        q_feedback: 'URLをあとから変更できるのが便利です。',
      },
      {
        q_satisfaction: 5,
        q_usage: '毎日',
        q_features: ['回答集計・CSV出力', 'API連携'],
        q_feedback: '',
      },
      {
        q_satisfaction: 3,
        q_usage: '月に数回',
        q_features: ['フォーム作成'],
        q_feedback: '下書きプレビューがあるとさらに良いです。',
      },
    ];

    for (let idx = 0; idx < sampleAnswers.length; idx++) {
      const submitted = new Date(now.getTime() - (idx + 1) * 18 * 60 * 60 * 1000).toISOString();
      await db.execute(
        `INSERT INTO responses (id, survey_id, answers_json, submitted_at, user_agent_or_meta)
         VALUES (?, ?, ?, ?, ?)`,
        [
          crypto.randomUUID(),
          survey1Id,
          JSON.stringify(sampleAnswers[idx]),
          submitted,
          'Mozilla/5.0 (Sample Seed)',
        ]
      );
    }
  }

  const survey2Id = crypto.randomUUID();
  const survey2Questions: Question[] = [
    {
      id: 'q_dev_score',
      type: 'rating',
      label: '現在の開発環境の快適さを評価してください',
      required: true,
      minRating: 1,
      maxRating: 5,
      minLabel: '改善が必要',
      maxLabel: '非常に快適',
    },
    {
      id: 'q_dev_notes',
      type: 'text',
      label: '開発環境で改善したいボトルネック',
      required: false,
      placeholder: '例: ビルド時間、テストの安定性など',
    },
  ];

  await db.execute(
    `INSERT INTO surveys (id, slug, title, description, questions_json, status, closes_at, created_at, updated_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
     ON CONFLICT (slug) DO NOTHING`,
    [
      survey2Id,
      'devx-survey-2026',
      '開発者体験（DevX）四半期サーベイ',
      'エッジ基盤・CI/CDの快適さを把握するための社内向けアンケートです。',
      JSON.stringify(survey2Questions),
      'draft',
      null,
      twoDaysAgo,
      twoDaysAgo,
    ]
  );
}

const ALLOWED_AVATAR_PRESETS = new Set([
  'preset:#2563eb',
  'preset:#059669',
  'preset:#d97706',
  'preset:#7c3aed',
  'preset:#db2777',
  'preset:#0284c7',
  'preset:#0f172a',
  'preset:#4f46e5',
  'preset:#be123c',
  'preset:#0d9488',
]);

const HTTP_PRESENCE_COLORS = [
  '#2563EB',
  '#059669',
  '#D97706',
  '#7C3AED',
  '#DB2777',
  '#0284C7',
];

function pickPresenceColor(seed: string): string {
  let hash = 0;
  for (let i = 0; i < seed.length; i++) {
    hash = (hash * 31 + seed.charCodeAt(i)) >>> 0;
  }
  return HTTP_PRESENCE_COLORS[hash % HTTP_PRESENCE_COLORS.length];
}

function validateAvatarUrl(raw: unknown): {
  valid: boolean;
  value?: string | null;
  error?: string;
} {
  if (raw === null || raw === '') {
    return { valid: true, value: null };
  }
  if (typeof raw !== 'string') {
    return { valid: false, error: 'アイコン画像の形式が不正です。' };
  }
  const trimmed = raw.trim();
  if (!trimmed) {
    return { valid: true, value: null };
  }
  const lower = trimmed.toLowerCase();
  if (ALLOWED_AVATAR_PRESETS.has(lower)) {
    return { valid: true, value: lower };
  }
  if (/^data:image\/(png|jpeg|jpg|webp|gif);base64,[A-Za-z0-9+/=]+$/.test(trimmed)) {
    if (trimmed.length > 220_000) {
      return { valid: false, error: 'アイコン画像サイズが大きすぎます（最大約150KB）。' };
    }
    return { valid: true, value: trimmed };
  }
  return {
    valid: false,
    error: 'アイコン画像はPNG・JPEG・WebP・GIF画像またはプリセットカラーのみ指定できます。',
  };
}

function mapAdminUserRow(row: AdminUserRow): AdminUserView {
  return {
    id: row.id,
    email: row.email,
    displayName: row.display_name || row.email,
    avatarUrl: row.avatar_url ?? null,
    role: row.role === 'owner' ? 'owner' : 'admin',
    isActive: Number(row.is_active) === 1 || row.is_active === true,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
    lastLoginAt: row.last_login_at ?? null,
  };
}

async function loadUploadedFileBuffer(
  db: DbAdapter,
  fileId: string,
  surveyId?: string
): Promise<{
  id: string;
  fileName: string;
  mimeType: string;
  fileSize: number;
  buffer: Buffer;
} | null> {
  const fileRow = surveyId
    ? await db.queryOne<{
        id: string;
        file_name: string;
        mime_type: string;
        file_size: number | string;
        total_chunks: number | string;
      }>(
        'SELECT id, file_name, mime_type, file_size, total_chunks FROM uploaded_files WHERE id = ? AND survey_id = ?',
        [fileId, surveyId]
      )
    : await db.queryOne<{
        id: string;
        file_name: string;
        mime_type: string;
        file_size: number | string;
        total_chunks: number | string;
      }>(
        'SELECT id, file_name, mime_type, file_size, total_chunks FROM uploaded_files WHERE id = ?',
        [fileId]
      );
  if (!fileRow) return null;

  const chunks = await db.queryAll<{ chunk_index: number | string; data_base64: string }>(
    'SELECT chunk_index, data_base64 FROM uploaded_file_chunks WHERE file_id = ? ORDER BY chunk_index ASC',
    [fileRow.id]
  );
  if (chunks.length !== Number(fileRow.total_chunks)) {
    return null;
  }

  const buffers = chunks.map((c) => Buffer.from(c.data_base64, 'base64'));
  return {
    id: fileRow.id,
    fileName: fileRow.file_name,
    mimeType: fileRow.mime_type || 'application/octet-stream',
    fileSize: Number(fileRow.file_size),
    buffer: Buffer.concat(buffers),
  };
}

function deriveSmtpEncryptionKey(sessionSecret: string): Buffer {
  const master = process.env.SMTP_ENCRYPTION_KEY?.trim() || sessionSecret;
  const raw = crypto.hkdfSync(
    'sha256',
    Buffer.from(master, 'utf-8'),
    Buffer.from('kikuform-smtp-salt-v1', 'utf-8'),
    Buffer.from('aes-256-gcm-v1', 'utf-8'),
    32
  );
  return Buffer.from(raw);
}

function encryptSecretAesGcm(sessionSecret: string, plaintext: string): string {
  const key = deriveSmtpEncryptionKey(sessionSecret);
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv('aes-256-gcm', key, iv);
  const encrypted = Buffer.concat([cipher.update(plaintext, 'utf-8'), cipher.final()]);
  const tag = cipher.getAuthTag();
  return `aes256gcm$${iv.toString('base64url')}$${tag.toString('base64url')}$${encrypted.toString('base64url')}`;
}

function decryptSecretResult(
  sessionSecret: string,
  stored: string | null | undefined
): { ok: boolean; value: string; reason?: string } {
  if (!stored) return { ok: true, value: '' };
  const parts = stored.split('$');
  if (parts.length !== 4 || parts[0] !== 'aes256gcm') {
    return { ok: false, value: '', reason: 'invalid_format' };
  }
  try {
    const key = deriveSmtpEncryptionKey(sessionSecret);
    const iv = Buffer.from(parts[1], 'base64url');
    const tag = Buffer.from(parts[2], 'base64url');
    const encrypted = Buffer.from(parts[3], 'base64url');
    const decipher = crypto.createDecipheriv('aes-256-gcm', key, iv);
    decipher.setAuthTag(tag);
    const plain = Buffer.concat([decipher.update(encrypted), decipher.final()]).toString('utf-8');
    return { ok: true, value: plain };
  } catch {
    return { ok: false, value: '', reason: 'decryption_failed' };
  }
}

async function loadSmtpLastError(
  db: DbAdapter
): Promise<{ message: string; occurredAt: string } | null> {
  const row = await db.queryOne<{ value: string; updated_at: string }>(
    'SELECT value, updated_at FROM admin_config WHERE key = ?',
    ['smtp_last_error']
  );
  if (!row?.value) return null;
  try {
    const parsed = JSON.parse(row.value) as { message?: string; occurredAt?: string };
    if (typeof parsed.message === 'string' && parsed.message) {
      return {
        message: parsed.message,
        occurredAt: typeof parsed.occurredAt === 'string' ? parsed.occurredAt : row.updated_at,
      };
    }
  } catch {
    // ignore malformed error record
  }
  return null;
}

async function saveSmtpLastError(db: DbAdapter, message: string): Promise<void> {
  const now = new Date().toISOString();
  await db.execute(
    `INSERT INTO admin_config (key, value, updated_at)
     VALUES (?, ?, ?)
     ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at`,
    ['smtp_last_error', JSON.stringify({ message, occurredAt: now }), now]
  );
}

async function clearSmtpLastError(db: DbAdapter): Promise<void> {
  await db.execute('DELETE FROM admin_config WHERE key = ?', ['smtp_last_error']);
}

function formatSmtpErrorMessage(err: unknown): string {
  const raw = err instanceof Error ? err.message : String(err || 'SMTP接続に失敗しました。');
  if (
    /wrong version number|tls_validate_record_header|packet length too long|ssl3_get_record|EPROTO/i.test(
      raw
    )
  ) {
    return 'TLS暗号化方式とポート番号の組み合わせが一致しません（ポート587・2525は「STARTTLS」、ポート465は「SSL / TLS」をご選択ください）。';
  }
  if (/535|EAUTH|Authentication failed|Invalid login|Username and Password not accepted/i.test(raw)) {
    return 'SMTP認証に失敗しました (535 Authentication failed)。ユーザー名・パスワード（Mailgun等の場合はSMTP専用クレデンシャル、Gmailの場合はアプリパスワード）をご確認のうえ再保存してください。';
  }
  if (/ECONNREFUSED|ETIMEDOUT|ENOTFOUND|EHOSTUNREACH/i.test(raw)) {
    return `SMTPサーバーへ接続できません (${raw})。ホスト名・ポート番号・暗号化方式をご確認ください。`;
  }
  return raw;
}

async function loadStoredSmtpConfig(db: DbAdapter): Promise<StoredSmtpConfig> {
  const row = await db.queryOne<{ value: string; updated_at: string }>(
    'SELECT value, updated_at FROM admin_config WHERE key = ?',
    ['smtp_config']
  );
  if (!row?.value) return { ...DEFAULT_SMTP_CONFIG };
  try {
    const parsed = JSON.parse(row.value) as Partial<StoredSmtpConfig>;
    return {
      enabled: Boolean(parsed.enabled),
      host: typeof parsed.host === 'string' ? parsed.host : '',
      port: typeof parsed.port === 'number' && parsed.port >= 1 && parsed.port <= 65535 ? parsed.port : 587,
      security:
        parsed.security === 'tls' || parsed.security === 'starttls' || parsed.security === 'none'
          ? parsed.security
          : 'starttls',
      username: typeof parsed.username === 'string' ? parsed.username : '',
      passwordEnc: typeof parsed.passwordEnc === 'string' ? parsed.passwordEnc : null,
      fromEmail: typeof parsed.fromEmail === 'string' ? parsed.fromEmail : '',
      fromName:
        typeof parsed.fromName === 'string' && parsed.fromName
          ? parsed.fromName
          : '関原賢樹　集計システム',
      defaultRecipients: Array.isArray(parsed.defaultRecipients)
        ? parsed.defaultRecipients.filter((e): e is string => typeof e === 'string')
        : [],
      emailFormat: parsed.emailFormat === 'plain' ? 'plain' : 'html',
      updatedAt: row.updated_at || parsed.updatedAt || null,
    };
  } catch {
    return { ...DEFAULT_SMTP_CONFIG };
  }
}

async function toSmtpSettingsView(
  db: DbAdapter,
  sessionSecret: string,
  cfg: StoredSmtpConfig
): Promise<SmtpSettingsView> {
  const dec = decryptSecretResult(sessionSecret, cfg.passwordEnc);
  return {
    enabled: cfg.enabled,
    host: cfg.host,
    port: cfg.port,
    security: cfg.security,
    username: cfg.username,
    hasPassword: Boolean(cfg.passwordEnc),
    passwordUnreadable: Boolean(cfg.passwordEnc && !dec.ok),
    fromEmail: cfg.fromEmail,
    fromName: cfg.fromName,
    defaultRecipients: cfg.defaultRecipients,
    emailFormat: cfg.emailFormat,
    updatedAt: cfg.updatedAt,
    lastDeliveryError: await loadSmtpLastError(db),
  };
}

const SMTP_HOST_RE = /^[a-zA-Z0-9.-]{1,253}$/;
const BLOCKED_SMTP_HOSTS = new Set(['169.254.169.254', 'metadata.google.internal', 'metadata']);

function validateSmtpPayload(
  sessionSecret: string,
  rawBody: Record<string, unknown>,
  existing: StoredSmtpConfig,
  requireEnabledFields: boolean
): { valid: boolean; config?: StoredSmtpConfig; error?: string } {
  const enabled = Boolean(rawBody.enabled);
  const host = typeof rawBody.host === 'string' ? rawBody.host.trim().toLowerCase() : '';
  const portRaw = typeof rawBody.port === 'number' ? Math.trunc(rawBody.port) : Number(rawBody.port);
  const rawSecurity: SmtpSecurityMode =
    rawBody.security === 'tls' || rawBody.security === 'starttls' || rawBody.security === 'none'
      ? rawBody.security
      : 'starttls';
  const port =
    Number.isInteger(portRaw) && portRaw >= 1 && portRaw <= 65535
      ? portRaw
      : rawSecurity === 'tls'
        ? 465
        : 587;
  const security: SmtpSecurityMode =
    rawSecurity === 'tls' && (port === 587 || port === 2525 || port === 25)
      ? 'starttls'
      : rawSecurity === 'starttls' && port === 465
        ? 'tls'
        : rawSecurity;
  const username = typeof rawBody.username === 'string' ? sanitizeHeaderLine(rawBody.username) : '';
  const fromEmail = typeof rawBody.fromEmail === 'string' ? rawBody.fromEmail.trim().toLowerCase() : '';
  const fromName =
    typeof rawBody.fromName === 'string' && sanitizeHeaderLine(rawBody.fromName)
      ? sanitizeHeaderLine(rawBody.fromName).slice(0, 120)
      : '関原賢樹　集計システム';

  const recParsed = parseRecipientEmailList(rawBody.defaultRecipients);
  if (recParsed.invalid.length > 0) {
    return {
      valid: false,
      error: `送信先メールアドレスの形式が不正です: ${recParsed.invalid[0]}`,
    };
  }

  if (host) {
    if (!SMTP_HOST_RE.test(host) || BLOCKED_SMTP_HOSTS.has(host)) {
      return { valid: false, error: '有効なSMTPホスト名を入力してください。' };
    }
  }

  if (fromEmail && !STRICT_EMAIL_RE.test(fromEmail)) {
    return { valid: false, error: '送信元メールアドレスの形式が不正です。' };
  }

  if (enabled || requireEnabledFields) {
    if (!host) {
      return { valid: false, error: 'SMTPサーバーホストを入力してください。' };
    }
    if (!fromEmail) {
      return { valid: false, error: '送信元メールアドレスを入力してください。' };
    }
  }

  let nextPasswordEnc = existing.passwordEnc;
  if (rawBody.clearPassword === true) {
    nextPasswordEnc = null;
  } else if (typeof rawBody.password === 'string' && rawBody.password.length > 0) {
    nextPasswordEnc = encryptSecretAesGcm(sessionSecret, rawBody.password);
  }

  const emailFormat: EmailFormat = rawBody.emailFormat === 'plain' ? 'plain' : 'html';

  return {
    valid: true,
    config: {
      enabled,
      host,
      port,
      security,
      username,
      passwordEnc: nextPasswordEnc,
      fromEmail,
      fromName,
      defaultRecipients: recParsed.emails,
      emailFormat,
      updatedAt: new Date().toISOString(),
    },
  };
}

function buildNodemailerTransport(sessionSecret: string, cfg: StoredSmtpConfig) {
  const dec = decryptSecretResult(sessionSecret, cfg.passwordEnc);
  if (!dec.ok) {
    throw new Error(
      '保存済みSMTPパスワードを復号できませんでした。SMTP設定画面からパスワードを再入力してください。'
    );
  }
  if (cfg.username && !dec.value) {
    throw new Error(
      'SMTPユーザー名が指定されていますがパスワードが未設定です。SMTP設定画面からパスワードを入力してください。'
    );
  }
  return nodemailer.createTransport({
    host: cfg.host,
    port: cfg.port,
    secure: cfg.security === 'tls',
    requireTLS: cfg.security === 'starttls',
    ignoreTLS: cfg.security === 'none',
    tls: {
      minVersion: 'TLSv1.2',
      rejectUnauthorized: true,
    },
    auth: cfg.username
      ? {
          user: cfg.username,
          pass: dec.value,
        }
      : undefined,
    connectionTimeout: 10000,
    greetingTimeout: 10000,
    socketTimeout: 20000,
  });
}

const MAX_EMAIL_ATTACHMENT_TOTAL_BYTES = 10 * 1024 * 1024; // 10MB safe cap per email

async function buildEmailQrCidAttachments(
  items: Array<{ filename: string; size: number; qrValue: string; qrLabel: string }>
): Promise<{
  inlineQrItems: EmailInlineQrItem[];
  cidAttachments: Array<{
    filename: string;
    content: Buffer;
    contentType: string;
    cid: string;
    contentDisposition: 'inline';
  }>;
}> {
  const inlineQrItems: EmailInlineQrItem[] = [];
  const cidAttachments: Array<{
    filename: string;
    content: Buffer;
    contentType: string;
    cid: string;
    contentDisposition: 'inline';
  }> = [];

  for (let i = 0; i < items.length; i++) {
    const item = items[i];
    const cleanQr = (item.qrValue || '').trim();
    if (!cleanQr) continue;
    const cid = `qr-doc-${i}@kikuform`;
    const pngBuffer = await QRCode.toBuffer(cleanQr, {
      type: 'png',
      width: 220,
      margin: 1,
      errorCorrectionLevel: 'M',
      color: {
        dark: '#0f172a',
        light: '#ffffff',
      },
    });
    inlineQrItems.push({
      cid,
      filename: item.filename,
      sizeLabel: formatEmailFileSizeLabel(item.size),
      qrValue: cleanQr,
      qrLabel: item.qrLabel,
    });
    cidAttachments.push({
      filename: `qr-${i + 1}.png`,
      content: pngBuffer,
      contentType: 'image/png',
      cid,
      contentDisposition: 'inline',
    });
  }

  return { inlineQrItems, cidAttachments };
}

function isPdfMimeOrName(mimeType: string, fileName: string): boolean {
  const m = (mimeType || '').toLowerCase();
  const n = (fileName || '').toLowerCase();
  return m.includes('pdf') || n.endsWith('.pdf');
}

async function prepareReferenceFileBytes(
  rawBuffer: Buffer,
  refMeta: SurveyReferenceFile,
  issuer?: ReceiptIssuerInfo | null,
  options?: {
    respondentSignatures?: SignedPdfSignaturePlacement[];
    qrValue?: string;
  }
): Promise<Buffer> {
  if (!isPdfMimeOrName(refMeta.mimeType, refMeta.fileName)) {
    return rawBuffer;
  }
  const hasPdfHeader =
    rawBuffer.byteLength >= 4 && rawBuffer.subarray(0, 4).toString('latin1') === '%PDF';
  if (!hasPdfHeader) return rawBuffer;
  const stamped = await stampContractPdfBytes(new Uint8Array(rawBuffer), {
    fileId: refMeta.id,
    qrValue: options?.qrValue || refMeta.id,
    sealImageDataUrl: issuer?.sealImageDataUrl ?? null,
    signatureImageDataUrl: issuer?.signatureImageDataUrl ?? null,
    stampSeal: refMeta.stampSeal,
    sealPosition: refMeta.sealPosition,
    signatureSlots: refMeta.signatureSlots,
    respondentSignatures: options?.respondentSignatures,
  });
  return Buffer.from(stamped);
}

async function resolveStampedReferenceFileAttachments(
  db: DbAdapter,
  survey: Survey,
  issuer: ReceiptIssuerInfo | null | undefined,
  initialUsedBytes = 0,
  signedDocuments?: SignedPdfDocumentRecord[],
  responseId?: string
): Promise<
  Array<{
    filename: string;
    contentType: string;
    content: Buffer;
    size: number;
    qrValue: string;
    qrLabel: string;
  }>
> {
  const refs = (survey.referenceFiles ?? []).filter((rf) => rf.attachToEmail !== false);
  if (refs.length === 0) return [];

  const out: Array<{
    filename: string;
    contentType: string;
    content: Buffer;
    size: number;
    qrValue: string;
    qrLabel: string;
  }> = [];
  let usedBytes = initialUsedBytes;

  for (const rf of refs) {
    const loaded = await loadUploadedFileBuffer(db, rf.id, survey.id);
    if (!loaded) continue;
    const signedDoc = signedDocuments?.find((d) => d.fileId === rf.id);
    const hasRespondentSigs = Boolean(signedDoc && signedDoc.signatures.length > 0);
    const qrValue = hasRespondentSigs && responseId ? responseId : rf.id;
    const processed = await prepareReferenceFileBytes(loaded.buffer, rf, issuer, {
      respondentSignatures: signedDoc?.signatures,
      qrValue,
    });
    if (usedBytes + processed.byteLength > MAX_EMAIL_ATTACHMENT_TOTAL_BYTES) {
      continue;
    }
    usedBytes += processed.byteLength;
    out.push({
      filename: rf.fileName || loaded.fileName,
      contentType: rf.mimeType || loaded.mimeType || 'application/octet-stream',
      content: processed,
      size: processed.byteLength,
      qrValue,
      qrLabel: hasRespondentSigs ? '署名済み書類照合ID' : '参照・契約書類ID',
    });
  }
  return out;
}

async function dispatchSurveyNotificationEmail(
  db: DbAdapter,
  survey: Survey,
  responseId: string,
  submittedAt: string,
  answers: Record<string, AnswerValue>,
  publicOrigin?: string | null,
  signedDocuments?: SignedPdfDocumentRecord[]
): Promise<void> {
  const cfg = await loadStoredSmtpConfig(db);
  if (!cfg.enabled || !cfg.host || !cfg.fromEmail) return;
  if (survey.notification && survey.notification.enabled === false) return;

  const recipients =
    survey.notification?.recipientEmails && survey.notification.recipientEmails.length > 0
      ? survey.notification.recipientEmails
      : cfg.defaultRecipients;
  if (recipients.length === 0) return;

  const resolvedAnswers: Record<string, AnswerValue> = { ...answers };
  for (const q of survey.questions) {
    if (toCanonicalType(q.type) !== 'file_upload') continue;
    const rawVal = answers[q.id];
    if (!Array.isArray(rawVal)) continue;
    const hydrated: UploadedFileItem[] = [];
    for (const item of rawVal as UploadedFileItem[]) {
      if (item && item.id && !item.dataUrl) {
        const loaded = await loadUploadedFileBuffer(db, item.id, survey.id);
        if (loaded) {
          hydrated.push({
            ...item,
            dataUrl: `data:${loaded.mimeType};base64,${loaded.buffer.toString('base64')}`,
          });
          continue;
        }
      }
      hydrated.push(item);
    }
    resolvedAnswers[q.id] = hydrated;
  }

  const [sessionSecret, stripeCfg] = await Promise.all([
    resolveSessionSecret(db),
    loadStripeConfig(db),
  ]);
  const baseBuilt = buildPlainTextNotificationEmail(
    survey,
    responseId,
    submittedAt,
    resolvedAnswers,
    publicOrigin
  );

  const baseUsedBytes = baseBuilt.attachments.reduce((acc, a) => acc + a.size, 0);
  const refAttachments = await resolveStampedReferenceFileAttachments(
    db,
    survey,
    stripeCfg.issuer,
    baseUsedBytes,
    signedDocuments,
    responseId
  );

  const effectiveFormat: EmailFormat =
    survey.notification?.emailFormat === 'html' || survey.notification?.emailFormat === 'plain'
      ? survey.notification.emailFormat
      : cfg.emailFormat;

  const allDocQrSpecs = [
    ...baseBuilt.attachments.map((att) => ({
      filename: att.filename,
      size: att.size,
      qrValue: att.qrValue || responseId,
      qrLabel: att.qrLabel || '提出ファイルID',
    })),
    ...refAttachments.map((rf) => ({
      filename: rf.filename,
      size: rf.size,
      qrValue: rf.qrValue,
      qrLabel: rf.qrLabel,
    })),
  ];

  // Always embed a scannable verification QR code in HTML emails even when no file is attached
  if (!allDocQrSpecs.some((s) => s.qrValue === responseId)) {
    allDocQrSpecs.unshift({
      filename: `${survey.title || 'アンケート'}（受付照合QR）`,
      size: 0,
      qrValue: responseId,
      qrLabel: '受付番号（回答照合QR）',
    });
  }

  const qrBundle =
    effectiveFormat === 'html'
      ? await buildEmailQrCidAttachments(allDocQrSpecs)
      : { inlineQrItems: [], cidAttachments: [] };

  const mail = buildPlainTextNotificationEmail(
    survey,
    responseId,
    submittedAt,
    resolvedAnswers,
    publicOrigin,
    qrBundle.inlineQrItems,
    refAttachments.map((rf) => ({ filename: rf.filename, size: rf.size }))
  );

  const transporter = buildNodemailerTransport(sessionSecret, cfg);
  const fromHeader = cfg.fromName
    ? `"${sanitizeHeaderLine(cfg.fromName).replace(/"/g, '')}" <${cfg.fromEmail}>`
    : cfg.fromEmail;

  await transporter.sendMail({
    from: fromHeader,
    to: recipients.join(', '),
    subject: mail.subject,
    text: mail.text,
    ...(effectiveFormat === 'html' ? { html: mail.html } : {}),
    attachments: [
      ...mail.attachments.map((att) => ({
        filename: att.filename,
        content: Buffer.from(att.base64Content, 'base64'),
        contentType: att.contentType,
      })),
      ...refAttachments.map((rf) => ({
        filename: rf.filename,
        content: rf.content,
        contentType: rf.contentType,
      })),
      ...qrBundle.cidAttachments,
    ],
  });
  await clearSmtpLastError(db);
}

async function dispatchRespondentCopyEmail(
  db: DbAdapter,
  survey: Survey,
  responseId: string,
  submittedAt: string,
  answers: Record<string, AnswerValue>,
  recipientEmail: string,
  publicOrigin?: string | null,
  signedDocuments?: SignedPdfDocumentRecord[]
): Promise<void> {
  const cfg = await loadStoredSmtpConfig(db);
  if (!cfg.enabled || !cfg.host || !cfg.fromEmail) return;

  const [sessionSecret, stripeCfg, paymentRow] = await Promise.all([
    resolveSessionSecret(db),
    loadStripeConfig(db),
    db.queryOne<SurveyPaymentRow>(
      'SELECT * FROM survey_payments WHERE response_id = ? ORDER BY created_at DESC LIMIT 1',
      [responseId]
    ),
  ]);

  const effectiveFormat: EmailFormat =
    survey.notification?.emailFormat === 'html' || survey.notification?.emailFormat === 'plain'
      ? survey.notification.emailFormat
      : cfg.emailFormat;

  const docAttachments: Array<{
    filename: string;
    contentType: string;
    content: Buffer;
    size: number;
    qrValue: string;
    qrLabel: string;
  }> = [];

  try {
    const copyPdfBytes = await generateServerResponseCopyPdfBytes({
      survey,
      response: {
        id: responseId,
        surveyId: survey.id,
        answers,
        submittedAt,
        userAgentOrMeta: null,
      },
      payment: paymentRow ? mapPaymentRow(paymentRow, stripeCfg.issuer) : null,
      issuer: stripeCfg.issuer,
      referenceFiles: survey.referenceFiles,
      publicOrigin,
    });
    docAttachments.push({
      filename: `response-${responseId.slice(0, 8)}.pdf`,
      contentType: 'application/pdf',
      content: Buffer.from(copyPdfBytes),
      size: copyPdfBytes.byteLength,
      qrValue: responseId,
      qrLabel: '受付番号（回答控えPDF）',
    });
  } catch (err) {
    console.warn('Response copy PDF attachment skipped:', err);
  }

  const copyBytesSoFar = docAttachments.reduce((acc, a) => acc + a.size, 0);
  const refAttachments = await resolveStampedReferenceFileAttachments(
    db,
    survey,
    stripeCfg.issuer,
    copyBytesSoFar,
    signedDocuments,
    responseId
  );
  docAttachments.push(...refAttachments);

  const qrSpecs =
    docAttachments.length > 0
      ? docAttachments.map((d) => ({
          filename: d.filename,
          size: d.size,
          qrValue: d.qrValue,
          qrLabel: d.qrLabel,
        }))
      : [
          {
            filename: `${survey.title || 'アンケート'}（回答控え照合QR）`,
            size: 0,
            qrValue: responseId,
            qrLabel: '受付番号（回答照合QR）',
          },
        ];

  const qrBundle =
    effectiveFormat === 'html'
      ? await buildEmailQrCidAttachments(qrSpecs)
      : { inlineQrItems: [], cidAttachments: [] };

  const { subject, text, html } = buildRespondentCopyEmail(
    survey,
    responseId,
    submittedAt,
    answers,
    publicOrigin,
    qrBundle.inlineQrItems,
    docAttachments.map((d) => ({ filename: d.filename, size: d.size }))
  );

  const transporter = buildNodemailerTransport(sessionSecret, cfg);
  const fromHeader = cfg.fromName
    ? `"${sanitizeHeaderLine(cfg.fromName).replace(/"/g, '')}" <${cfg.fromEmail}>`
    : cfg.fromEmail;

  await transporter.sendMail({
    from: fromHeader,
    to: recipientEmail,
    subject,
    text,
    ...(effectiveFormat === 'html' ? { html } : {}),
    attachments: [
      ...docAttachments.map((d) => ({
        filename: d.filename,
        content: d.content,
        contentType: d.contentType,
      })),
      ...qrBundle.cidAttachments,
    ],
  });
}

async function dispatchShareNotificationEmail(
  db: DbAdapter,
  params: {
    recipientEmail: string;
    surveyTitle: string;
    surveySlug: string;
    inviterName: string;
    inviterEmail: string;
    editorUrl: string;
    publicOrigin?: string | null;
    roleLabel?: string;
    permissionDetails?: string[];
    ctaLabel?: string;
  }
): Promise<{ emailSent: boolean; emailNote?: string }> {
  const cfg = await loadStoredSmtpConfig(db);
  if (!cfg.enabled || !cfg.host || !cfg.fromEmail) {
    return {
      emailSent: false,
      emailNote: 'SMTP設定が未有効のため通知メールは送信されませんでした。',
    };
  }

  try {
    const sessionSecret = await resolveSessionSecret(db);
    const origin =
      normalizePublicOrigin(params.publicOrigin) || normalizePublicOrigin(params.editorUrl);
    const shareQrTarget = origin ? `${origin}/s/${params.surveySlug}` : params.surveySlug;
    const qrBundle =
      cfg.emailFormat === 'html'
        ? await buildEmailQrCidAttachments([
            {
              filename: `${params.surveyTitle || 'フォーム'}（フォーム照合QR）`,
              size: 0,
              qrValue: shareQrTarget,
              qrLabel: '対象フォーム照合コード',
            },
          ])
        : { inlineQrItems: [], cidAttachments: [] };
    const { subject, text, html } = buildShareNotificationEmail({
      ...params,
      inlineQrItems: qrBundle.inlineQrItems,
    });
    const transporter = buildNodemailerTransport(sessionSecret, cfg);
    const fromHeader = cfg.fromName
      ? `"${sanitizeHeaderLine(cfg.fromName).replace(/"/g, '')}" <${cfg.fromEmail}>`
      : cfg.fromEmail;

    await transporter.sendMail({
      from: fromHeader,
      to: params.recipientEmail,
      subject,
      text,
      ...(cfg.emailFormat === 'html' ? { html } : {}),
      ...(qrBundle.cidAttachments.length > 0 ? { attachments: qrBundle.cidAttachments } : {}),
    });
    return { emailSent: true };
  } catch (err) {
    const msg = formatSmtpErrorMessage(err);
    return {
      emailSent: false,
      emailNote: `通知メールの送信に失敗しました: ${msg}`,
    };
  }
}

function buildPublicOrigin(req: express.Request, trustBrowserOrigin = false): string {
  if (trustBrowserOrigin) {
    const originHeader = normalizePublicOrigin(req.header('origin'));
    if (originHeader) return originHeader;
    const refererOrigin = normalizePublicOrigin(req.header('referer'));
    if (refererOrigin) return refererOrigin;
  }
  const protoHeader = (req.header('x-forwarded-proto') || req.protocol || 'https')
    .split(',')[0]
    .trim()
    .toLowerCase();
  const proto = protoHeader === 'http' || protoHeader === 'https' ? protoHeader : 'https';
  const rawHost = (req.header('x-forwarded-host') || req.header('host') || 'localhost:3000')
    .split(',')[0]
    .trim();
  const normalized = normalizePublicOrigin(`${proto}://${rawHost}`);
  return normalized ?? 'http://localhost:3000';
}

async function resolvePublicOriginWithTunnel(
  db: DbAdapter,
  req: express.Request,
  trustBrowserOrigin = false
): Promise<string> {
  const cfCfg = await loadCloudflareConfig(db);
  const tunnelOrigin = resolveEffectiveTunnelOrigin(cfCfg);
  if (tunnelOrigin) return tunnelOrigin;
  return buildPublicOrigin(req, trustBrowserOrigin);
}

async function dispatchPaymentReceiptEmail(
  db: DbAdapter,
  params: {
    survey: Survey;
    paymentRow: SurveyPaymentRow;
    responseId: string;
    issuer?: ReceiptIssuerInfo | null;
    publicOrigin?: string | null;
    overrideRecipientEmail?: string | null;
    forceSend?: boolean;
    signedDocuments?: SignedPdfDocumentRecord[];
  }
): Promise<{ sent: boolean; recipientEmail?: string; reason?: string }> {
  const { survey, paymentRow, responseId, issuer, publicOrigin } = params;
  const recipient = (params.overrideRecipientEmail || paymentRow.customer_email || '')
    .trim()
    .toLowerCase();
  if (!recipient || !STRICT_EMAIL_RE.test(recipient)) {
    return { sent: false, reason: '有効な送付先メールアドレスがありません。' };
  }

  const cfg = await loadStoredSmtpConfig(db);
  if (!cfg.enabled || !cfg.host || !cfg.fromEmail) {
    return { sent: false, reason: 'SMTPメール送信設定が有効になっていません。' };
  }

  const nowIso = new Date().toISOString();
  if (!params.forceSend) {
    const claim = await db.execute(
      `UPDATE survey_payments SET receipt_email_sent_at = ?, updated_at = ?
       WHERE id = ? AND receipt_email_sent_at IS NULL`,
      [nowIso, nowIso, paymentRow.id]
    );
    if (claim.changes === 0) {
      return { sent: false, recipientEmail: recipient, reason: '既に領収書メールを送信済みです。' };
    }
  }

  try {
    const sessionSecret = await resolveSessionSecret(db);
    let signedDocs = params.signedDocuments;
    if (!signedDocs) {
      const respRow = await db.queryOne<ResponseRow>(
        'SELECT * FROM responses WHERE id = ?',
        [responseId]
      );
      if (respRow) {
        signedDocs = mapResponseRow(respRow).signedDocuments;
      }
    }
    const mappedPay = mapPaymentRow(paymentRow, issuer);
    const pdfBytes = await generateReceiptPdfBytes({
      receiptNumber: mappedPay.receiptNumber,
      issueDateIso: mappedPay.paidAt || nowIso,
      addressee: mappedPay.customerName || 'お客様',
      amount: mappedPay.amount,
      currency: mappedPay.currency,
      taxRatePercent: mappedPay.taxRatePercent,
      itemName: mappedPay.itemName || survey.title,
      surveyTitle: survey.title,
      responseId,
      paymentIntentId: mappedPay.stripePaymentIntentId,
      issuer,
    });
    const effectiveFormat: EmailFormat =
      survey.notification?.emailFormat === 'html' || survey.notification?.emailFormat === 'plain'
        ? survey.notification.emailFormat
        : cfg.emailFormat;

    const refAttachments = await resolveStampedReferenceFileAttachments(
      db,
      survey,
      issuer,
      pdfBytes.byteLength,
      signedDocs,
      responseId
    );

    const qrBundle =
      effectiveFormat === 'html'
        ? await buildEmailQrCidAttachments([
            {
              filename: `receipt-${mappedPay.receiptNumber}.pdf`,
              size: pdfBytes.byteLength,
              qrValue: mappedPay.receiptNumber,
              qrLabel: '領収書番号（電子領収書）',
            },
            ...refAttachments.map((rf) => ({
              filename: rf.filename,
              size: rf.size,
              qrValue: rf.qrValue,
              qrLabel: rf.qrLabel,
            })),
          ])
        : { inlineQrItems: [], cidAttachments: [] };

    const mail = buildPaymentReceiptEmail({
      surveyTitle: survey.title,
      surveySlug: survey.slug,
      responseId,
      payment: mappedPay,
      issuer,
      publicOrigin,
      inlineQrItems: qrBundle.inlineQrItems,
      attachmentSummaries: refAttachments.map((rf) => ({
        filename: rf.filename,
        size: rf.size,
      })),
    });

    const transporter = buildNodemailerTransport(sessionSecret, cfg);
    const fromHeader = cfg.fromName
      ? `"${sanitizeHeaderLine(cfg.fromName).replace(/"/g, '')}" <${cfg.fromEmail}>`
      : cfg.fromEmail;

    await transporter.sendMail({
      from: fromHeader,
      to: recipient,
      subject: mail.subject,
      text: mail.text,
      ...(effectiveFormat === 'html' ? { html: mail.html } : {}),
      attachments: [
        {
          filename: `receipt-${mappedPay.receiptNumber}.pdf`,
          content: Buffer.from(pdfBytes),
          contentType: 'application/pdf',
        },
        ...refAttachments.map((rf) => ({
          filename: rf.filename,
          content: rf.content,
          contentType: rf.contentType,
        })),
        ...qrBundle.cidAttachments,
      ],
    });

    if (params.forceSend) {
      await db.execute(
        'UPDATE survey_payments SET receipt_email_sent_at = ?, customer_email = COALESCE(customer_email, ?), updated_at = ? WHERE id = ?',
        [nowIso, recipient, nowIso, paymentRow.id]
      );
    }
    await clearSmtpLastError(db);
    return { sent: true, recipientEmail: recipient };
  } catch (err) {
    if (!params.forceSend) {
      await db
        .execute('UPDATE survey_payments SET receipt_email_sent_at = NULL WHERE id = ?', [paymentRow.id])
        .catch(() => undefined);
    }
    const msg = formatSmtpErrorMessage(err);
    await saveSmtpLastError(db, msg).catch(() => undefined);
    return { sent: false, recipientEmail: recipient, reason: msg };
  }
}

function normalizeSurveyThemeColor(raw: unknown): string | null {
  if (typeof raw !== 'string') return null;
  const trimmed = raw.trim();
  return /^#[0-9A-Fa-f]{6}$/.test(trimmed) ? trimmed.toUpperCase() : null;
}

function captureLegacySnapshot(row: SurveyRow): PublishedSurveySnapshot {
  const { formMode, themeColor, sections, questions, referenceFiles, notification, payment, security } =
    deserializeSurveyPayload(row.questions_json);
  return {
    slug: row.slug,
    title: row.title,
    description: row.description ?? '',
    formMode,
    ...(themeColor ? { themeColor } : {}),
    sections,
    questions,
    ...(referenceFiles && referenceFiles.length > 0 ? { referenceFiles } : {}),
    notification,
    payment,
    security,
    status: row.status,
    closesAt: row.closes_at ?? null,
    publishedAt: row.updated_at,
  };
}

function resolveLiveSurvey(row: SurveyRow): Survey {
  const payload = deserializeSurveyPayload(row.questions_json);
  if (payload.publishedSnapshot === null) {
    return {
      id: row.id,
      slug: row.slug,
      title: row.title,
      description: '',
      formMode: payload.formMode,
      themeColor: payload.themeColor,
      sections: [],
      questions: [],
      referenceFiles: [],
      notification: payload.notification,
      payment: payload.payment,
      security: payload.security,
      status: 'draft',
      closesAt: row.closes_at ?? null,
      createdAt: row.created_at,
      updatedAt: row.updated_at,
    };
  }
  if (payload.publishedSnapshot) {
    const ps = payload.publishedSnapshot;
    return {
      id: row.id,
      slug: ps.slug || row.slug,
      title: ps.title,
      description: ps.description ?? '',
      formMode: ps.formMode ?? payload.formMode,
      themeColor: ps.themeColor ?? null,
      sections: ps.sections,
      questions: ps.questions,
      referenceFiles: ps.referenceFiles ?? [],
      notification: ps.notification ?? payload.notification,
      payment: ps.payment ?? payload.payment,
      security: ps.security ?? payload.security,
      status: ps.status,
      closesAt: ps.closesAt ?? null,
      createdAt: row.created_at,
      updatedAt: ps.publishedAt || row.updated_at,
      publishedAt: ps.publishedAt || null,
    };
  }
  return {
    id: row.id,
    slug: row.slug,
    title: row.title,
    description: row.description ?? '',
    formMode: payload.formMode,
    themeColor: payload.themeColor,
    sections: payload.sections,
    questions: payload.questions,
    referenceFiles: payload.referenceFiles ?? [],
    notification: payload.notification,
    payment: payload.payment,
    security: payload.security,
    status: row.status,
    closesAt: row.closes_at ?? null,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
    publishedAt: row.status === 'published' ? row.updated_at : null,
  };
}

function mapSurveyRow(row: SurveyRow): Survey {
  const {
    formMode,
    themeColor,
    sections,
    questions,
    referenceFiles,
    notification,
    payment,
    security,
    publishedSnapshot,
    draftSlug,
  } = deserializeSurveyPayload(row.questions_json);
  const workingSlug = draftSlug || row.slug;
  const publishedStatus: SurveyStatus =
    publishedSnapshot === undefined
      ? row.status
      : publishedSnapshot === null
        ? 'draft'
        : publishedSnapshot.status;
  const publishedSlug =
    publishedSnapshot && typeof publishedSnapshot === 'object'
      ? publishedSnapshot.slug || row.slug
      : row.slug;
  const publishedAt =
    publishedSnapshot && typeof publishedSnapshot === 'object'
      ? publishedSnapshot.publishedAt || null
      : row.status === 'published'
        ? row.updated_at
        : null;
  const hasUnpublishedChanges = computeHasUnpublishedChanges(
    {
      slug: workingSlug,
      title: row.title,
      description: row.description ?? '',
      formMode,
      themeColor,
      sections,
      questions,
      referenceFiles,
      notification,
      payment,
      security,
      status: row.status,
      closesAt: row.closes_at ?? null,
    },
    publishedSnapshot
  );

  return {
    id: row.id,
    slug: workingSlug,
    title: row.title,
    description: row.description ?? '',
    formMode,
    themeColor,
    sections,
    questions,
    referenceFiles: referenceFiles ?? [],
    notification,
    payment,
    security,
    status: row.status,
    closesAt: row.closes_at ?? null,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
    publishedAt,
    hasUnpublishedChanges,
    publishedStatus,
    publishedSlug,
    responseCount:
      row.response_count !== undefined && row.response_count !== null
        ? Number(row.response_count)
        : undefined,
    collaboratorCount:
      row.collaborator_count !== undefined && row.collaborator_count !== null
        ? Number(row.collaborator_count)
        : undefined,
  };
}

function mapResponseRow(row: ResponseRow): SurveyResponseRecord {
  let answers: Record<string, AnswerValue> = {};
  let signedDocuments: SignedPdfDocumentRecord[] | undefined;
  try {
    const raw = JSON.parse(row.answers_json) as Record<string, unknown>;
    if (raw && typeof raw === 'object' && !Array.isArray(raw)) {
      if (Array.isArray(raw.__signedDocuments) && raw.__signedDocuments.length > 0) {
        signedDocuments = raw.__signedDocuments as SignedPdfDocumentRecord[];
      }
      const { __signedDocuments: _ignored, ...rest } = raw;
      answers = rest as Record<string, AnswerValue>;
    }
  } catch {
    answers = {};
  }
  return {
    id: row.id,
    surveyId: row.survey_id,
    answers,
    ...(signedDocuments && signedDocuments.length > 0 ? { signedDocuments } : {}),
    submittedAt: row.submitted_at,
    userAgentOrMeta: row.user_agent_or_meta ?? null,
  };
}

async function allocateUniqueSlug(db: DbAdapter, requested?: string): Promise<string> {
  if (requested && requested.trim()) {
    return requested.trim().toLowerCase();
  }
  for (let i = 0; i < 10; i++) {
    const candidate = generateRandomSlug(8);
    const exists = await db.queryOne<{ id: string }>(
      'SELECT id FROM surveys WHERE slug = ?',
      [candidate]
    );
    if (!exists) return candidate;
  }
  return `${generateRandomSlug(6)}-${Date.now().toString(36).slice(-4)}`;
}

declare global {
  // eslint-disable-next-line no-var
  var __kikuformApp: express.Express | undefined;
}

export function createApiApp(): express.Express {
  if (globalThis.__kikuformApp) return globalThis.__kikuformApp;

  const app = express();
  app.set('trust proxy', 1);

  for (const method of ['get', 'post', 'put', 'patch', 'delete'] as const) {
    const origMethod = app[method].bind(app);
    (app as unknown as Record<string, (...a: unknown[]) => unknown>)[method] = (
      pathArg: unknown,
      ...handlers: unknown[]
    ) => {
      if (method === 'get' && handlers.length === 0) {
        return (origMethod as (k: unknown) => unknown)(pathArg);
      }
      const wrapped = handlers.map((h) => {
        if (typeof h !== 'function' || h.length >= 4) return h;
        return function asyncSafeHandler(
          req: express.Request,
          res: express.Response,
          next: express.NextFunction
        ) {
          try {
            const ret = (h as (...args: unknown[]) => unknown)(req, res, next);
            if (ret && typeof (ret as Promise<unknown>).catch === 'function') {
              void (ret as Promise<unknown>).catch(next);
            }
            return ret;
          } catch (syncErr) {
            next(syncErr);
            return undefined;
          }
        };
      });
      return (origMethod as (...args: unknown[]) => unknown)(pathArg, ...wrapped);
    };
  }

  app.use((req, res, next) => {
    const ae = req.header('accept-encoding') || '';
    if (!ae.includes('gzip') || req.path.includes('/files/')) {
      next();
      return;
    }
    const origJson = res.json.bind(res);
    res.json = ((body: unknown) => {
      const payloadStr = JSON.stringify(body);
      if (typeof payloadStr !== 'string' || payloadStr.length < 2048 || res.headersSent) {
        return origJson(body);
      }
      const compressed = zlib.gzipSync(Buffer.from(payloadStr, 'utf8'), { level: 5 });
      res.setHeader('Content-Type', 'application/json; charset=utf-8');
      res.setHeader('Content-Encoding', 'gzip');
      res.setHeader('Vary', 'Accept-Encoding');
      return res.send(compressed);
    }) as express.Response['json'];
    next();
  });
  app.use(
    express.json({
      limit: '45mb',
      verify: (req, _res, buf) => {
        if (buf && buf.length > 0) {
          (req as express.Request & { rawBody?: Buffer }).rawBody = buf;
        }
      },
    })
  );
  app.use('/api', (_req, res, next) => {
    res.setHeader('Cache-Control', 'no-store');
    next();
  });

  app.use(
    (
      err: unknown,
      _req: express.Request,
      res: express.Response,
      next: express.NextFunction
    ) => {
      if (
        err &&
        typeof err === 'object' &&
        'type' in err &&
        (err as { type?: string }).type === 'entity.too.large'
      ) {
        res.status(413).json({
          error: '送信データのサイズが大きすぎます。1ファイル最大25MB以内で再度お試しください。',
        });
        return;
      }
      if (
        err &&
        typeof err === 'object' &&
        'type' in err &&
        (err as { type?: string }).type === 'entity.parse.failed'
      ) {
        res.status(400).json({
          error: 'リクエスト形式（JSON）が正しくありません。',
        });
        return;
      }
      next(err);
    }
  );

  app.get('/api/health', async (_req, res) => {
    const env = getDbEnvDiagnostics();
    res.setHeader('Cache-Control', 'no-store');
    try {
      const db = await getDb();
      await ensureBootstrapped(db);
      res.json({ ok: true, mode: db.mode, env });
    } catch (err) {
      const classified = err instanceof DbInitError ? err : null;
      res.status(500).json({
        ok: false,
        env,
        error: classified?.safeMessage || 'データベース初期化エラーが発生しました。',
        code: classified?.code || 'UNKNOWN',
      });
    }
  });

  // Ensure DB & initial migrations run on every cold-start invocation
  app.use('/api', async (_req, res, next) => {
    let db: DbAdapter | null = null;
    try {
      db = await getDb();
      await ensureBootstrapped(db);
      next();
    } catch (err) {
      console.error('Database bootstrap failed:', err);
      const rawErrCode =
        err && typeof err === 'object' && 'code' in err && typeof (err as { code?: unknown }).code === 'string'
          ? (err as { code: string }).code
          : '';
      const safeRawCode = /^[A-Za-z0-9_]{2,32}$/.test(rawErrCode) ? rawErrCode : '';
      const classified =
        err instanceof DbInitError
          ? err
          : db
            ? classifyDbError(db.mode === 'ephemeral-tmp' ? 'sqlite' : db.mode, err)
            : null;
      res.status(500).json({
        error:
          classified?.safeMessage ||
          `データベースの初期化に失敗しました${safeRawCode ? `（コード: ${safeRawCode}）` : ''}。Vercelの環境変数設定を確認してください。`,
        ...(classified ? { code: classified.code } : safeRawCode ? { code: safeRawCode } : {}),
      });
    }
  });

  const requireAdmin: express.RequestHandler = async (req, res, next) => {
    try {
      const db = await getDb();
      const auth = await getAuthState(db, req);
      if (!auth.authenticated || !auth.adminUser) {
        res.status(401).json({ error: '管理者認証が必要です。' });
        return;
      }
      (req as express.Request & { adminUser?: AuthenticatedAdmin }).adminUser = auth.adminUser;
      next();
    } catch (err) {
      next(err);
    }
  };

  // Auth routes
  app.get('/api/auth/status', async (req, res) => {
    const db = await getDb();
    const auth = await getAuthState(db, req);
    res.setHeader('Cache-Control', 'no-store');
    res.json({
      configured: auth.configured,
      authenticated: auth.authenticated,
      authMode: auth.authMode,
      userId: auth.userId,
      userEmail: auth.userEmail,
      userRole: auth.userRole,
      displayName: auth.displayName,
      avatarUrl: auth.avatarUrl ?? null,
      initialEmail: auth.initialEmail,
      storageMode: auth.storageMode,
      storageWarning: auth.storageWarning,
      realtimeCollab: process.env.VERCEL !== '1',
    });
  });

  app.patch('/api/auth/profile', requireAdmin, async (req, res) => {
    const db = await getDb();
    const caller = (req as express.Request & { adminUser: AuthenticatedAdmin }).adminUser;

    let target =
      caller.id && caller.id !== 'legacy-env' && caller.id !== 'cf-access'
        ? await db.queryOne<AdminUserRow>('SELECT * FROM admin_users WHERE id = ?', [caller.id])
        : await db.queryOne<AdminUserRow>('SELECT * FROM admin_users WHERE email = ?', [
            caller.email,
          ]);

    if (!target) {
      res.status(404).json({ error: '更新対象のユーザーアカウントが見つかりませんでした。' });
      return;
    }

    let nextDisplayName = target.display_name || target.email;
    if (typeof req.body?.displayName === 'string') {
      const cleaned = sanitizeHeaderLine(req.body.displayName).slice(0, 80);
      if (!cleaned) {
        res.status(400).json({ error: '表示名を入力してください。' });
        return;
      }
      nextDisplayName = cleaned;
    }

    let nextAvatarUrl = target.avatar_url ?? null;
    if (req.body && Object.prototype.hasOwnProperty.call(req.body, 'avatarUrl')) {
      const check = validateAvatarUrl(req.body.avatarUrl);
      if (!check.valid) {
        res.status(400).json({ error: check.error || 'アイコン画像の形式が不正です。' });
        return;
      }
      nextAvatarUrl = check.value ?? null;
    }

    const now = new Date().toISOString();
    await db.execute(
      `UPDATE admin_users
       SET display_name = ?, avatar_url = ?, updated_at = ?
       WHERE id = ?`,
      [nextDisplayName, nextAvatarUrl, now, target.id]
    );

    const updated = await db.queryOne<AdminUserRow>('SELECT * FROM admin_users WHERE id = ?', [
      target.id,
    ]);
    res.json({ user: mapAdminUserRow(updated!) });
  });

  app.post('/api/auth/setup', async (req, res) => {
    const db = await getDb();
    const auth = await getAuthState(db, req);
    if (auth.configured) {
      res.status(409).json({ error: '管理者アカウントは既に設定済みです。' });
      return;
    }

    const emailRaw =
      typeof req.body?.email === 'string' && req.body.email.trim()
        ? req.body.email.trim().toLowerCase()
        : INITIAL_ADMIN_EMAIL;
    if (!STRICT_EMAIL_RE.test(emailRaw)) {
      res.status(400).json({ error: '有効なメールアドレスを入力してください。' });
      return;
    }

    const displayName =
      typeof req.body?.displayName === 'string' && req.body.displayName.trim()
        ? sanitizeHeaderLine(req.body.displayName).slice(0, 80)
        : INITIAL_ADMIN_NAME;

    const password = typeof req.body?.password === 'string' ? req.body.password : '';
    if (password.length < 8 || password.length > 128) {
      res.status(400).json({ error: 'パスワードは8〜128文字で入力してください。' });
      return;
    }

    const hashed = hashPasswordScrypt(password);
    const now = new Date().toISOString();
    const userId = crypto.randomUUID();

    const result = await db.execute(
      `INSERT INTO admin_users (id, email, display_name, password_hash, role, is_active, created_at, updated_at, last_login_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
       ON CONFLICT (email) DO NOTHING`,
      [userId, emailRaw, displayName, hashed, 'owner', 1, now, now, now]
    );
    if (!result.changes) {
      res.status(409).json({ error: '管理者アカウントは既に設定済みです。' });
      return;
    }

    await db.execute(
      `INSERT INTO admin_config (key, value, updated_at)
       VALUES (?, ?, ?)
       ON CONFLICT (key) DO NOTHING`,
      ['admin_password_hash', hashed, now]
    );

    const token = signAdminToken(auth.sessionSecret, {
      id: userId,
      email: emailRaw,
      role: 'owner',
    });
    res.setHeader('Set-Cookie', buildAdminSessionCookieHeader(token, req));
    res.status(201).json({ token, authMode: 'claimed', userEmail: emailRaw, userRole: 'owner' });
  });

  app.post('/api/auth/logout', (req, res) => {
    res.setHeader('Set-Cookie', buildClearAdminSessionCookieHeader(req));
    res.json({ ok: true });
  });

  app.post('/api/auth/login', async (req, res) => {
    const db = await getDb();
    const auth = await getAuthState(db, req);
    if (!auth.configured) {
      res.status(400).json({ error: '先に管理者アカウントの初期設定を行ってください。' });
      return;
    }
    if (auth.authMode === 'cf-access' && auth.adminUser) {
      const token = signAdminToken(auth.sessionSecret, {
        id: auth.adminUser.id,
        email: auth.adminUser.email,
        role: auth.adminUser.role,
      });
      res.setHeader('Set-Cookie', buildAdminSessionCookieHeader(token, req));
      res.json({
        token,
        authMode: 'cf-access',
        userEmail: auth.adminUser.email,
        userRole: auth.adminUser.role,
      });
      return;
    }

    const email =
      typeof req.body?.email === 'string' ? req.body.email.trim().toLowerCase() : '';
    const password = typeof req.body?.password === 'string' ? req.body.password : '';
    if (!email || !STRICT_EMAIL_RE.test(email)) {
      res.status(400).json({ error: '有効なメールアドレスを入力してください。' });
      return;
    }
    if (!password) {
      res.status(400).json({ error: 'パスワードを入力してください。' });
      return;
    }

    const userRow = await db.queryOne<AdminUserRow>(
      'SELECT * FROM admin_users WHERE email = ?',
      [email]
    );

    let valid = false;
    if (userRow) {
      const isActive = Number(userRow.is_active) === 1 || userRow.is_active === true;
      if (!isActive) {
        res.status(403).json({ error: 'このアカウントは現在無効化されています。' });
        return;
      }
      valid = verifyPasswordScrypt(password, userRow.password_hash);
      if (!valid && email === INITIAL_ADMIN_EMAIL && auth.envPass) {
        const overridden = await db.queryOne<{ value: string }>(
          'SELECT value FROM admin_config WHERE key = ?',
          ['initial_admin_password_overridden']
        );
        if (!overridden?.value && timingSafeCompareText(password, auth.envPass)) {
          valid = true;
          const syncedHash = hashPasswordScrypt(auth.envPass);
          await db.execute(
            'UPDATE admin_users SET password_hash = ?, updated_at = ? WHERE id = ?',
            [syncedHash, new Date().toISOString(), userRow.id]
          );
        }
      }
      if (valid) {
        await db.execute('UPDATE admin_users SET last_login_at = ? WHERE id = ?', [
          new Date().toISOString(),
          userRow.id,
        ]);
        const token = signAdminToken(auth.sessionSecret, {
          id: userRow.id,
          email: userRow.email,
          role: userRow.role === 'owner' ? 'owner' : 'admin',
        });
        res.setHeader('Set-Cookie', buildAdminSessionCookieHeader(token, req));
        res.json({
          token,
          authMode: auth.authMode,
          userEmail: userRow.email,
          userRole: userRow.role,
        });
        return;
      }
    } else if (email === INITIAL_ADMIN_EMAIL && auth.envPass && timingSafeCompareText(password, auth.envPass)) {
      const now = new Date().toISOString();
      const userId = crypto.randomUUID();
      await db.execute(
        `INSERT INTO admin_users (id, email, display_name, password_hash, role, is_active, created_at, updated_at, last_login_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
         ON CONFLICT (email) DO NOTHING`,
        [
          userId,
          INITIAL_ADMIN_EMAIL,
          INITIAL_ADMIN_NAME,
          hashPasswordScrypt(auth.envPass),
          'owner',
          1,
          now,
          now,
          now,
        ]
      );
      const token = signAdminToken(auth.sessionSecret, {
        id: userId,
        email: INITIAL_ADMIN_EMAIL,
        role: 'owner',
      });
      res.setHeader('Set-Cookie', buildAdminSessionCookieHeader(token, req));
      res.json({
        token,
        authMode: auth.authMode,
        userEmail: INITIAL_ADMIN_EMAIL,
        userRole: 'owner',
      });
      return;
    }

    res.status(401).json({ error: 'メールアドレスまたはパスワードが正しくありません。' });
  });

  // Helper utilities for password reset codes and WebAuthn passkeys
  const RESET_CODE_TTL_MS = 10 * 60 * 1000;
  const RESET_CODE_COOLDOWN_MS = 60 * 1000;
  const RESET_CODE_MAX_ATTEMPTS = 5;
  const WEBAUTHN_CHALLENGE_TTL_MS = 5 * 60 * 1000;

  const escapeEmailHtml = (raw: string): string =>
    raw
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#39;');

  const hashPasswordResetCode = (sessionSecret: string, email: string, code: string): string =>
    crypto
      .createHmac('sha256', sessionSecret)
      .update(`pwdreset:${email.trim().toLowerCase()}:${code.trim()}`)
      .digest('hex');

  const resolveWebAuthnRpInfo = (
    req: express.Request
  ): { rpID: string; expectedOrigin: string } => {
    const forwardedHost = req.header('x-forwarded-host')?.split(',')[0]?.trim();
    const rawHost = forwardedHost || req.header('host') || 'localhost:3000';
    const hostNoPort = rawHost.split(':')[0]?.trim().toLowerCase() || 'localhost';
    const originHeader = req.header('origin')?.trim();
    if (originHeader) {
      try {
        const parsed = new URL(originHeader);
        const originHost = parsed.hostname.toLowerCase();
        if (originHost === hostNoPort) {
          return { rpID: originHost, expectedOrigin: parsed.origin };
        }
      } catch {
        // ignore invalid origin header
      }
    }
    const xfProto = req.header('x-forwarded-proto')?.split(',')[0]?.trim().toLowerCase();
    const proto = xfProto === 'https' || req.secure ? 'https' : 'http';
    return { rpID: hostNoPort, expectedOrigin: `${proto}://${rawHost}` };
  };

  interface PasskeyRow {
    id: string;
    user_id: string;
    credential_id: string;
    public_key: string;
    counter: number | string;
    transports_json: string | null;
    device_name: string;
    created_at: string;
    last_used_at: string | null;
  }

  interface WebAuthnChallengeRow {
    id: string;
    purpose: 'register' | 'authenticate';
    user_id: string | null;
    challenge: string;
    rp_id: string;
    origin: string;
    expires_at: string;
  }

  const parsePasskeyTransports = (
    raw: string | null | undefined
  ): AuthenticatorTransport[] | undefined => {
    if (!raw) return undefined;
    try {
      const parsed = JSON.parse(raw);
      if (!Array.isArray(parsed)) return undefined;
      return parsed.filter((t): t is AuthenticatorTransport => typeof t === 'string');
    } catch {
      return undefined;
    }
  };

  // Password Reset: Step 1 — Request 6-digit code by email
  app.post('/api/auth/password-reset/request', async (req, res) => {
    const db = await getDb();
    const sessionSecret = await resolveSessionSecret(db);
    const email =
      typeof req.body?.email === 'string' ? req.body.email.trim().toLowerCase() : '';
    if (!email || !STRICT_EMAIL_RE.test(email)) {
      res.status(400).json({ error: '有効なメールアドレスを入力してください。' });
      return;
    }

    const smtpCfg = await loadStoredSmtpConfig(db);
    if (!smtpCfg.enabled || !smtpCfg.host || !smtpCfg.fromEmail) {
      res.status(400).json({
        error:
          'メール送信（SMTP）が設定されていないため、確認コードを送信できません。管理画面の「メール通知（SMTP）」設定を有効化してください。',
      });
      return;
    }

    const neutralResponse = {
      ok: true,
      message:
        'ご登録のメールアドレスである場合、6桁の確認コードを送信しました（有効期限10分）。迷惑メールフォルダもご確認ください。',
    };

    const userRow = await db.queryOne<AdminUserRow>(
      'SELECT * FROM admin_users WHERE email = ? AND is_active = 1',
      [email]
    );
    if (!userRow) {
      res.json(neutralResponse);
      return;
    }

    const latest = await db.queryOne<{ created_at: string }>(
      'SELECT created_at FROM password_reset_codes WHERE email = ? ORDER BY created_at DESC LIMIT 1',
      [email]
    );
    if (latest?.created_at) {
      const elapsed = Date.now() - Date.parse(latest.created_at);
      if (Number.isFinite(elapsed) && elapsed < RESET_CODE_COOLDOWN_MS) {
        const waitSec = Math.max(1, Math.ceil((RESET_CODE_COOLDOWN_MS - elapsed) / 1000));
        res.status(429).json({
          error: `確認コードは連続送信できません。${waitSec}秒ほど待ってから再度お試しください。`,
        });
        return;
      }
    }

    const code = String(crypto.randomInt(100000, 1000000));
    const codeHash = hashPasswordResetCode(sessionSecret, email, code);
    const nowMs = Date.now();
    const nowIso = new Date(nowMs).toISOString();
    const expiresIso = new Date(nowMs + RESET_CODE_TTL_MS).toISOString();

    await db.execute(
      'UPDATE password_reset_codes SET used_at = ? WHERE user_id = ? AND used_at IS NULL',
      [nowIso, userRow.id]
    );
    await db.execute(
      `INSERT INTO password_reset_codes (id, user_id, email, code_hash, expires_at, attempts, used_at, created_at)
       VALUES (?, ?, ?, ?, ?, 0, NULL, ?)`,
      [crypto.randomUUID(), userRow.id, email, codeHash, expiresIso, nowIso]
    );

    const appearance = await loadAppearanceConfig(db);
    const sysTitle = appearance.pageTitle || '関原賢樹　集計システム';
    const displayName = userRow.display_name || userRow.email;
    const transporter = buildNodemailerTransport(sessionSecret, smtpCfg);
    const fromHeader = smtpCfg.fromName
      ? `"${sanitizeHeaderLine(smtpCfg.fromName).replace(/"/g, '')}" <${smtpCfg.fromEmail}>`
      : smtpCfg.fromEmail;

    const textBody = [
      `${displayName} 様`,
      '',
      `${sysTitle} のパスワード再設定リクエストを受け付けました。`,
      '以下の6桁の確認コードを画面に入力し、新しいパスワードを設定してください。',
      '',
      `確認コード: ${code}`,
      '有効期限: 10分間',
      '',
      '※ このメールに心当たりがない場合は、第三者が誤って入力した可能性があります。このまま破棄してください（現在のパスワードは変更されません）。',
    ].join('\n');

    const safeThemeColor = /^#[0-9a-fA-F]{3,8}$/.test(appearance.themeColor || '')
      ? appearance.themeColor
      : '#004B34';
    const htmlBody = `<!doctype html><html lang="ja"><body style="font-family:'BIZ UDPGothic','Noto Sans JP',sans-serif;color:#222222;background:#f4f6f5;padding:24px;margin:0;">
      <div style="max-width:520px;margin:0 auto;background:#ffffff;border:1px solid #c4d0ca;border-top:3px solid ${safeThemeColor};padding:24px;">
        <h2 style="margin:0 0 12px;font-size:17px;color:#222222;">パスワード再設定の確認コード</h2>
        <p style="margin:0 0 12px;font-size:14px;line-height:1.7;">${escapeEmailHtml(displayName)} 様<br/>${escapeEmailHtml(sysTitle)} のパスワード再設定リクエストを受け付けました。以下の6桁の確認コードを画面に入力してください。</p>
        <div style="margin:18px 0;padding:16px;background:#f2f6f5;border:1px solid #9fb9b1;text-align:center;font-size:28px;font-weight:bold;letter-spacing:0.25em;color:#222222;">${escapeEmailHtml(code)}</div>
        <p style="margin:0 0 8px;font-size:13px;color:#222222;">有効期限：10分間（1回のみ利用可能）</p>
        <p style="margin:16px 0 0;font-size:12px;color:#666666;border-top:1px solid #dce3df;padding-top:12px;">※ このメールに心当たりがない場合は破棄してください。現在のパスワードは変更されません。</p>
      </div>
    </body></html>`;

    try {
      await transporter.sendMail({
        from: fromHeader,
        to: email,
        subject: sanitizeHeaderLine(`【${sysTitle}】パスワード再設定の確認コード`),
        text: textBody,
        html: htmlBody,
      });
    } catch (err) {
      await db.execute('DELETE FROM password_reset_codes WHERE email = ? AND code_hash = ?', [
        email,
        codeHash,
      ]);
      res.status(500).json({
        error: `確認コードメールの送信に失敗しました: ${formatSmtpErrorMessage(err)}`,
      });
      return;
    }

    res.json(neutralResponse);
  });

  // Password Reset: Step 2 — Verify 6-digit code and set new password
  app.post('/api/auth/password-reset/confirm', async (req, res) => {
    const db = await getDb();
    const sessionSecret = await resolveSessionSecret(db);
    const email =
      typeof req.body?.email === 'string' ? req.body.email.trim().toLowerCase() : '';
    const code = typeof req.body?.code === 'string' ? req.body.code.trim() : '';
    const newPassword = typeof req.body?.newPassword === 'string' ? req.body.newPassword : '';

    if (!email || !STRICT_EMAIL_RE.test(email)) {
      res.status(400).json({ error: '有効なメールアドレスを入力してください。' });
      return;
    }
    if (!/^\d{6}$/.test(code)) {
      res.status(400).json({ error: '6桁の確認コードを入力してください。' });
      return;
    }
    if (newPassword.length < 8 || newPassword.length > 128) {
      res.status(400).json({ error: '新しいパスワードは8〜128文字で入力してください。' });
      return;
    }

    const row = await db.queryOne<{
      id: string;
      user_id: string;
      email: string;
      code_hash: string;
      expires_at: string;
      attempts: number | string;
    }>(
      `SELECT id, user_id, email, code_hash, expires_at, attempts
       FROM password_reset_codes
       WHERE email = ? AND used_at IS NULL
       ORDER BY created_at DESC
       LIMIT 1`,
      [email]
    );

    if (!row) {
      res.status(400).json({
        error: '有効な確認コードが見つかりません。コードを再送信してください。',
      });
      return;
    }

    const nowMs = Date.now();
    const nowIso = new Date(nowMs).toISOString();
    if (Date.parse(row.expires_at) <= nowMs) {
      await db.execute('UPDATE password_reset_codes SET used_at = ? WHERE id = ?', [nowIso, row.id]);
      res.status(400).json({
        error: '確認コードの有効期限が切れています。コードを再送信してください。',
      });
      return;
    }

    const attempts = Number(row.attempts ?? 0);
    if (attempts >= RESET_CODE_MAX_ATTEMPTS) {
      await db.execute('UPDATE password_reset_codes SET used_at = ? WHERE id = ?', [nowIso, row.id]);
      res.status(400).json({
        error: '試行回数の上限を超えました。新しい確認コードを再送信してください。',
      });
      return;
    }

    const expectedHash = hashPasswordResetCode(sessionSecret, email, code);
    const a = Buffer.from(expectedHash, 'hex');
    const b = Buffer.from(String(row.code_hash), 'hex');
    const matched = a.length === b.length && crypto.timingSafeEqual(a, b);
    if (!matched) {
      const nextAttempts = attempts + 1;
      if (nextAttempts >= RESET_CODE_MAX_ATTEMPTS) {
        await db.execute(
          'UPDATE password_reset_codes SET attempts = ?, used_at = ? WHERE id = ?',
          [nextAttempts, nowIso, row.id]
        );
        res.status(400).json({
          error: '確認コードが一致せず、上限回数に達しました。新しいコードを再送信してください。',
        });
      } else {
        await db.execute('UPDATE password_reset_codes SET attempts = ? WHERE id = ?', [
          nextAttempts,
          row.id,
        ]);
        res.status(400).json({
          error: `確認コードが正しくありません（残り${RESET_CODE_MAX_ATTEMPTS - nextAttempts}回）。`,
        });
      }
      return;
    }

    const newHash = hashPasswordScrypt(newPassword);
    await db.execute('UPDATE admin_users SET password_hash = ?, updated_at = ? WHERE id = ?', [
      newHash,
      nowIso,
      row.user_id,
    ]);
    await db.execute('UPDATE password_reset_codes SET used_at = ? WHERE user_id = ? AND used_at IS NULL', [
      nowIso,
      row.user_id,
    ]);
    if (email === INITIAL_ADMIN_EMAIL) {
      await db.execute(
        `INSERT INTO admin_config (key, value, updated_at)
         VALUES (?, ?, ?)
         ON CONFLICT (key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at`,
        ['initial_admin_password_overridden', '1', nowIso]
      );
    }

    res.json({
      ok: true,
      message: 'パスワードを再設定しました。新しいパスワードでログインしてください。',
    });
  });

  // Passkey (WebAuthn) Management — Authenticated
  app.get('/api/auth/passkeys', requireAdmin, async (req, res) => {
    const db = await getDb();
    const caller = (req as express.Request & { adminUser: AuthenticatedAdmin }).adminUser;
    const rows = await db.queryAll<PasskeyRow>(
      `SELECT id, user_id, credential_id, public_key, counter, transports_json, device_name, created_at, last_used_at
       FROM admin_passkeys
       WHERE user_id = ?
       ORDER BY created_at DESC`,
      [caller.id]
    );
    res.json({
      passkeys: rows.map((r) => ({
        id: r.id,
        deviceName: r.device_name || '登録済みパスキー',
        createdAt: r.created_at,
        lastUsedAt: r.last_used_at ?? null,
      })),
    });
  });

  app.post('/api/auth/passkeys/register/options', requireAdmin, async (req, res) => {
    const db = await getDb();
    const caller = (req as express.Request & { adminUser: AuthenticatedAdmin }).adminUser;
    if (!caller.id || caller.id === 'legacy-env' || caller.id === 'cf-access') {
      res.status(400).json({ error: 'このアカウント形式ではパスキーを登録できません。' });
      return;
    }

    const mode = req.body?.mode === 'platform' ? 'platform' : 'any';
    const { rpID, expectedOrigin } = resolveWebAuthnRpInfo(req);
    const appearance = await loadAppearanceConfig(db);
    const existingRows = await db.queryAll<PasskeyRow>(
      'SELECT * FROM admin_passkeys WHERE user_id = ?',
      [caller.id]
    );

    const options = await generateRegistrationOptions({
      rpName: appearance.pageTitle || '関原賢樹　集計システム',
      rpID,
      userID: new Uint8Array(Buffer.from(caller.id, 'utf-8')),
      userName: caller.email,
      userDisplayName: caller.displayName || caller.email,
      attestationType: 'none',
      excludeCredentials: existingRows.map((p) => ({
        id: p.credential_id,
        transports: parsePasskeyTransports(p.transports_json),
      })),
      authenticatorSelection:
        mode === 'platform'
          ? {
              authenticatorAttachment: 'platform',
              residentKey: 'required',
              userVerification: 'required',
            }
          : {
              residentKey: 'preferred',
              userVerification: 'preferred',
            },
    });

    const nowMs = Date.now();
    const challengeId = mode === 'platform' ? `uv_${crypto.randomUUID()}` : crypto.randomUUID();
    await db.execute('DELETE FROM webauthn_challenges WHERE expires_at < ?', [
      new Date(nowMs).toISOString(),
    ]);
    await db.execute(
      `INSERT INTO webauthn_challenges (id, purpose, user_id, challenge, rp_id, origin, expires_at, created_at)
       VALUES (?, 'register', ?, ?, ?, ?, ?, ?)`,
      [
        challengeId,
        caller.id,
        options.challenge,
        rpID,
        expectedOrigin,
        new Date(nowMs + WEBAUTHN_CHALLENGE_TTL_MS).toISOString(),
        new Date(nowMs).toISOString(),
      ]
    );

    res.json({ challengeId, options });
  });

  app.post('/api/auth/passkeys/register/verify', requireAdmin, async (req, res) => {
    const db = await getDb();
    const caller = (req as express.Request & { adminUser: AuthenticatedAdmin }).adminUser;
    const challengeId = typeof req.body?.challengeId === 'string' ? req.body.challengeId.trim() : '';
    const response = req.body?.response as RegistrationResponseJSON | undefined;
    const deviceNameRaw =
      typeof req.body?.deviceName === 'string' ? sanitizeHeaderLine(req.body.deviceName).slice(0, 80) : '';

    if (!challengeId || !response || typeof response !== 'object') {
      res.status(400).json({ error: 'パスキー登録データが不正です。' });
      return;
    }

    const challengeRow = await db.queryOne<WebAuthnChallengeRow>(
      `SELECT id, purpose, user_id, challenge, rp_id, origin, expires_at
       FROM webauthn_challenges
       WHERE id = ? AND purpose = 'register' AND user_id = ?`,
      [challengeId, caller.id]
    );
    if (!challengeRow) {
      res.status(400).json({ error: '登録セッションが見つかりません。もう一度お試しください。' });
      return;
    }

    await db.execute('DELETE FROM webauthn_challenges WHERE id = ?', [challengeId]);
    if (Date.parse(challengeRow.expires_at) <= Date.now()) {
      res.status(400).json({ error: '登録セッションの有効期限が切れました。もう一度お試しください。' });
      return;
    }

    const requireUv = challengeRow.id.startsWith('uv_');
    let verification;
    try {
      verification = await verifyRegistrationResponse({
        response,
        expectedChallenge: challengeRow.challenge,
        expectedOrigin: challengeRow.origin,
        expectedRPID: challengeRow.rp_id,
        requireUserVerification: requireUv,
      });
    } catch (err) {
      res.status(400).json({
        error:
          err instanceof Error
            ? `パスキーの検証に失敗しました: ${err.message}`
            : 'パスキーの検証に失敗しました。',
      });
      return;
    }

    if (!verification.verified || !verification.registrationInfo) {
      res.status(400).json({ error: 'パスキーの検証に失敗しました。' });
      return;
    }

    const { credential } = verification.registrationInfo;
    const existingCred = await db.queryOne<{ id: string }>(
      'SELECT id FROM admin_passkeys WHERE credential_id = ?',
      [credential.id]
    );
    if (existingCred) {
      res.status(409).json({ error: 'この端末の生体認証・パスキーはすでに登録されています。' });
      return;
    }

    const passkeyId = crypto.randomUUID();
    const nowIso = new Date().toISOString();
    const publicKeyB64 = Buffer.from(credential.publicKey).toString('base64url');
    const transportsJson = JSON.stringify(credential.transports ?? []);
    const finalDeviceName = deviceNameRaw || (requireUv ? 'この端末の生体認証' : '登録済みパスキー');

    try {
      await db.execute(
        `INSERT INTO admin_passkeys (id, user_id, credential_id, public_key, counter, transports_json, device_name, created_at, last_used_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, NULL)`,
        [
          passkeyId,
          caller.id,
          credential.id,
          publicKeyB64,
          credential.counter,
          transportsJson,
          finalDeviceName,
          nowIso,
        ]
      );
    } catch {
      res.status(409).json({ error: 'この端末の生体認証・パスキーはすでに登録されています。' });
      return;
    }

    res.status(201).json({
      passkey: {
        id: passkeyId,
        deviceName: finalDeviceName,
        createdAt: nowIso,
        lastUsedAt: null,
      },
    });
  });

  app.delete('/api/auth/passkeys/:id', requireAdmin, async (req, res) => {
    const db = await getDb();
    const caller = (req as express.Request & { adminUser: AuthenticatedAdmin }).adminUser;
    const passkeyId = String(req.params.id ?? '').trim();
    if (!passkeyId) {
      res.status(400).json({ error: 'パスキーIDが不正です。' });
      return;
    }
    const result = await db.execute(
      'DELETE FROM admin_passkeys WHERE id = ? AND user_id = ?',
      [passkeyId, caller.id]
    );
    if (!result.changes) {
      res.status(404).json({ error: '対象のパスキーが見つかりません。' });
      return;
    }
    res.json({ ok: true });
  });

  // Passkey (WebAuthn) Sign-In — Public
  app.post('/api/auth/passkeys/login/options', async (req, res) => {
    const db = await getDb();
    const { rpID, expectedOrigin } = resolveWebAuthnRpInfo(req);
    const emailRaw =
      typeof req.body?.email === 'string' ? req.body.email.trim().toLowerCase() : '';

    let allowCredentials: Array<{ id: string; transports?: AuthenticatorTransport[] }> = [];
    if (emailRaw && STRICT_EMAIL_RE.test(emailRaw)) {
      const userRow = await db.queryOne<AdminUserRow>(
        'SELECT * FROM admin_users WHERE email = ? AND is_active = 1',
        [emailRaw]
      );
      if (userRow) {
        const passkeys = await db.queryAll<PasskeyRow>(
          'SELECT * FROM admin_passkeys WHERE user_id = ?',
          [userRow.id]
        );
        allowCredentials = passkeys.map((p) => ({
          id: p.credential_id,
          transports: parsePasskeyTransports(p.transports_json),
        }));
      }
    }

    const mode = req.body?.mode === 'biometric' ? 'biometric' : 'any';
    const options = await generateAuthenticationOptions({
      rpID,
      userVerification: mode === 'biometric' ? 'required' : 'preferred',
      allowCredentials: allowCredentials.length > 0 ? allowCredentials : undefined,
    });

    const nowMs = Date.now();
    const challengeId = mode === 'biometric' ? `uv_${crypto.randomUUID()}` : crypto.randomUUID();
    await db.execute('DELETE FROM webauthn_challenges WHERE expires_at < ?', [
      new Date(nowMs).toISOString(),
    ]);
    await db.execute(
      `INSERT INTO webauthn_challenges (id, purpose, user_id, challenge, rp_id, origin, expires_at, created_at)
       VALUES (?, 'authenticate', NULL, ?, ?, ?, ?, ?)`,
      [
        challengeId,
        options.challenge,
        rpID,
        expectedOrigin,
        new Date(nowMs + WEBAUTHN_CHALLENGE_TTL_MS).toISOString(),
        new Date(nowMs).toISOString(),
      ]
    );

    res.json({ challengeId, options });
  });

  app.post('/api/auth/passkeys/login/verify', async (req, res) => {
    const db = await getDb();
    const auth = await getAuthState(db, req);
    const challengeId = typeof req.body?.challengeId === 'string' ? req.body.challengeId.trim() : '';
    const response = req.body?.response as AuthenticationResponseJSON | undefined;

    if (!challengeId || !response || typeof response !== 'object' || typeof response.id !== 'string') {
      res.status(400).json({ error: 'パスキー認証データが不正です。' });
      return;
    }

    const challengeRow = await db.queryOne<WebAuthnChallengeRow>(
      `SELECT id, purpose, user_id, challenge, rp_id, origin, expires_at
       FROM webauthn_challenges
       WHERE id = ? AND purpose = 'authenticate'`,
      [challengeId]
    );
    if (!challengeRow) {
      res.status(400).json({ error: '認証セッションが見つかりません。もう一度お試しください。' });
      return;
    }
    await db.execute('DELETE FROM webauthn_challenges WHERE id = ?', [challengeId]);
    if (Date.parse(challengeRow.expires_at) <= Date.now()) {
      res.status(400).json({ error: '認証セッションの有効期限が切れました。もう一度お試しください。' });
      return;
    }

    const passkeyRow = await db.queryOne<PasskeyRow>(
      'SELECT * FROM admin_passkeys WHERE credential_id = ?',
      [response.id]
    );
    if (!passkeyRow) {
      res.status(401).json({ error: 'このパスキーは登録されていません。' });
      return;
    }

    const userRow = await db.queryOne<AdminUserRow>('SELECT * FROM admin_users WHERE id = ?', [
      passkeyRow.user_id,
    ]);
    if (!userRow || !(Number(userRow.is_active) === 1 || userRow.is_active === true)) {
      res.status(403).json({ error: 'このアカウントは現在無効化されています。' });
      return;
    }

    let verification;
    try {
      verification = await verifyAuthenticationResponse({
        response,
        expectedChallenge: challengeRow.challenge,
        expectedOrigin: challengeRow.origin,
        expectedRPID: challengeRow.rp_id,
        credential: {
          id: passkeyRow.credential_id,
          publicKey: new Uint8Array(Buffer.from(passkeyRow.public_key, 'base64url')),
          counter: Number(passkeyRow.counter ?? 0),
          transports: parsePasskeyTransports(passkeyRow.transports_json),
        },
        requireUserVerification: challengeRow.id.startsWith('uv_'),
      });
    } catch (err) {
      res.status(401).json({
        error:
          err instanceof Error
            ? `パスキー認証に失敗しました: ${err.message}`
            : 'パスキー認証に失敗しました。',
      });
      return;
    }

    if (!verification.verified) {
      res.status(401).json({ error: 'パスキー認証に失敗しました。' });
      return;
    }

    const nowIso = new Date().toISOString();
    await db.execute(
      'UPDATE admin_passkeys SET counter = ?, last_used_at = ? WHERE id = ?',
      [verification.authenticationInfo.newCounter, nowIso, passkeyRow.id]
    );
    await db.execute('UPDATE admin_users SET last_login_at = ? WHERE id = ?', [
      nowIso,
      userRow.id,
    ]);

    const token = signAdminToken(auth.sessionSecret, {
      id: userRow.id,
      email: userRow.email,
      role: userRow.role === 'owner' ? 'owner' : 'admin',
    });
    res.setHeader('Set-Cookie', buildAdminSessionCookieHeader(token, req));
    res.json({
      token,
      authMode: auth.authMode,
      userEmail: userRow.email,
      userRole: userRow.role,
    });
  });

  // Public Respondent Routes (strictly permalink-only)
  app.get('/api/s/:slug', async (req, res) => {
    const db = await getDb();
    const slug = String(req.params.slug ?? '').trim().toLowerCase();
    const row = await db.queryOne<SurveyRow>(
      `SELECT id, slug, title, description, questions_json, status, closes_at, created_at, updated_at
       FROM surveys WHERE slug = ?`,
      [slug]
    );

    if (!row) {
      res.status(404).json({ error: '指定されたアンケートが見つかりませんでした。' });
      return;
    }

    const mapped = resolveLiveSurvey(row);
    const expired = isSurveyExpired(mapped.closesAt);
    let reason: 'ok' | 'draft' | 'closed' | 'expired' = 'ok';
    if (mapped.status === 'draft') reason = 'draft';
    else if (mapped.status === 'closed') reason = 'closed';
    else if (expired) reason = 'expired';

    let turnstileSiteKey: string | null = null;
    let publicIssuer: ReceiptIssuerInfo | null = null;
    let hasElectronicSeal = false;
    let paymentOut:
      | (NonNullable<Survey['payment']> & {
          stripeConfigured: boolean;
          publishableKey?: string | null;
          payerRequired?: boolean;
        })
      | null = null;
    if (reason === 'ok') {
      const needStripe = Boolean(mapped.payment?.enabled && mapped.payment.amount > 0);
      const [sessionSecret, cfCfg, stripeCfg] = await Promise.all([
        resolveSessionSecret(db),
        loadCloudflareConfig(db),
        loadStripeConfig(db),
      ]);
      const tsEff = resolveEffectiveTurnstileKeys(sessionSecret, cfCfg);
      const surveyTsMode = mapped.security?.turnstileMode ?? 'default';
      const tsShouldRun =
        surveyTsMode === 'required' || (surveyTsMode === 'default' && tsEff.enabled);
      if (tsShouldRun && tsEff.siteKey && tsEff.secretKey) {
        turnstileSiteKey = tsEff.siteKey;
      }

      publicIssuer = stripeCfg.issuer;
      hasElectronicSeal = Boolean(
        stripeCfg.issuer.sealImageDataUrl || stripeCfg.issuer.signatureImageDataUrl
      );

      if (needStripe && mapped.payment) {
        const stripeEff = resolveEffectiveStripeKeys(sessionSecret, stripeCfg);
        paymentOut = {
          ...mapped.payment,
          stripeConfigured: Boolean(
            stripeEff.secretKey &&
              stripeEff.publishableKey &&
              (stripeEff.enabled || stripeEff.envConfigured)
          ),
          publishableKey: stripeEff.publishableKey || null,
          payerRequired:
            mapped.formMode === 'payment_only' ||
            mapped.payment.sendReceiptEmail !== false ||
            mapped.payment.showPayerName !== false,
        };
      }
    }

    res.json({
      available: reason === 'ok',
      reason,
      survey: {
        id: mapped.id,
        slug: mapped.slug,
        title: mapped.title,
        description: mapped.description,
        formMode: mapped.formMode ?? 'survey',
        themeColor: normalizeSurveyThemeColor(mapped.themeColor),
        status: mapped.status,
        closesAt: mapped.closesAt,
        sections: reason === 'ok' ? mapped.sections ?? [] : [],
        questions: reason === 'ok' ? mapped.questions : [],
        referenceFiles: reason === 'ok' ? mapped.referenceFiles ?? [] : [],
        hasElectronicSeal,
        issuer: publicIssuer,
        allowRespondentCopy: Boolean(mapped.notification?.sendRespondentCopy),
        turnstileSiteKey,
        payment: paymentOut,
      },
    });
  });

  app.get('/api/s/:slug/reference-files/:fileId', async (req, res) => {
    const db = await getDb();
    const slug = String(req.params.slug ?? '').trim().toLowerCase();
    const fileId = String(req.params.fileId ?? '').trim();
    const row = await db.queryOne<SurveyRow>(
      `SELECT id, slug, title, description, questions_json, status, closes_at, created_at, updated_at
       FROM surveys WHERE slug = ?`,
      [slug]
    );
    if (!row) {
      res.status(404).json({ error: 'アンケートが見つかりませんでした。' });
      return;
    }

    const survey = resolveLiveSurvey(row);
    if (survey.status !== 'published' || isSurveyExpired(survey.closesAt)) {
      res.status(403).json({ error: 'このフォームの参照書類には現在アクセスできません。' });
      return;
    }

    const refMeta = (survey.referenceFiles ?? []).find((rf) => rf.id === fileId);
    if (!refMeta) {
      res.status(404).json({ error: '指定された参照書類が見つかりませんでした。' });
      return;
    }

    const [loaded, stripeCfg] = await Promise.all([
      loadUploadedFileBuffer(db, fileId, survey.id),
      loadStripeConfig(db),
    ]);
    if (!loaded) {
      res.status(404).json({ error: '参照書類データが見つかりませんでした。' });
      return;
    }

    const outBuffer = await prepareReferenceFileBytes(loaded.buffer, refMeta, stripeCfg.issuer);
    const mime = refMeta.mimeType || loaded.mimeType || 'application/octet-stream';
    const isPdf = isPdfMimeOrName(mime, refMeta.fileName);
    const isSafeInlineRaster = /^image\/(png|jpeg|jpg|gif|webp)$/i.test(mime);
    const encodedName = encodeURIComponent(refMeta.fileName || loaded.fileName);
    const asciiFallback =
      (refMeta.fileName || loaded.fileName).replace(/[^\x20-\x7e]/g, '_').replace(/["\\]/g, '_') ||
      'document';

    res.setHeader('Content-Type', isPdf ? 'application/pdf' : mime);
    res.setHeader(
      'Content-Disposition',
      `${isPdf || isSafeInlineRaster ? 'inline' : 'attachment'}; filename="${asciiFallback}"; filename*=UTF-8''${encodedName}`
    );
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Cache-Control', 'no-store');
    res.send(outBuffer);
  });

  app.get('/api/s/:slug/responses/:responseId/signed-files/:fileId', async (req, res) => {
    const db = await getDb();
    const slug = String(req.params.slug ?? '').trim().toLowerCase();
    const responseId = String(req.params.responseId ?? '').trim();
    const fileId = String(req.params.fileId ?? '').trim();
    const token = typeof req.query.token === 'string' ? req.query.token.trim() : '';
    if (!token) {
      res.status(401).json({ error: '書類の閲覧トークンが必要です。' });
      return;
    }

    const sessionSecret = await resolveSessionSecret(db);
    const claims = verifyReceiptToken(sessionSecret, token);
    if (!claims || claims.responseId !== responseId) {
      res.status(403).json({ error: '閲覧トークンが無効または期限切れです。' });
      return;
    }

    const [row, responseRow, loaded, stripeCfg] = await Promise.all([
      db.queryOne<SurveyRow>(
        `SELECT id, slug, title, description, questions_json, status, closes_at, created_at, updated_at
         FROM surveys WHERE slug = ?`,
        [slug]
      ),
      db.queryOne<ResponseRow>('SELECT * FROM responses WHERE id = ? AND survey_id = ?', [
        responseId,
        claims.surveyId,
      ]),
      loadUploadedFileBuffer(db, fileId, claims.surveyId),
      loadStripeConfig(db),
    ]);

    if (!row || row.id !== claims.surveyId || !responseRow || !loaded) {
      res.status(404).json({ error: '署名済み書類が見つかりませんでした。' });
      return;
    }

    const survey = resolveLiveSurvey(row);
    const refMeta = (survey.referenceFiles ?? []).find((rf) => rf.id === fileId);
    if (!refMeta) {
      res.status(404).json({ error: '指定された書類が見つかりませんでした。' });
      return;
    }

    const mappedResp = mapResponseRow(responseRow);
    const signedDoc = mappedResp.signedDocuments?.find((d) => d.fileId === fileId);
    const outBuffer = await prepareReferenceFileBytes(loaded.buffer, refMeta, stripeCfg.issuer, {
      respondentSignatures: signedDoc?.signatures,
      qrValue: responseId,
    });

    const mime = refMeta.mimeType || loaded.mimeType || 'application/octet-stream';
    const isPdf = isPdfMimeOrName(mime, refMeta.fileName);
    const encodedName = encodeURIComponent(refMeta.fileName || loaded.fileName);
    const asciiFallback =
      (refMeta.fileName || loaded.fileName).replace(/[^\x20-\x7e]/g, '_').replace(/["\\]/g, '_') ||
      'signed-document';

    res.setHeader('Content-Type', isPdf ? 'application/pdf' : mime);
    res.setHeader(
      'Content-Disposition',
      `${req.query.download === '1' ? 'attachment' : 'inline'}; filename="${asciiFallback}"; filename*=UTF-8''${encodedName}`
    );
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Cache-Control', 'private, no-store');
    res.send(outBuffer);
  });

  const UPLOAD_CHUNK_SIZE = 1572864; // 1.5 MiB (divisible by 3 -> ~2.0 MB Base64 JSON per request)

  app.post('/api/s/:slug/uploads/init', async (req, res) => {
    const db = await getDb();
    const slug = String(req.params.slug ?? '').trim().toLowerCase();
    const row = await db.queryOne<SurveyRow>(
      `SELECT id, slug, title, description, questions_json, status, closes_at, created_at, updated_at
       FROM surveys WHERE slug = ?`,
      [slug]
    );
    if (!row) {
      res.status(404).json({ error: 'アンケートが見つかりませんでした。' });
      return;
    }

    const survey = resolveLiveSurvey(row);
    if (survey.status !== 'published') {
      res.status(403).json({ error: 'このアンケートは現在回答を受け付けていません。' });
      return;
    }
    if (isSurveyExpired(survey.closesAt)) {
      res.status(403).json({ error: 'このアンケートの回答期限は終了しました。' });
      return;
    }

    const questionId = typeof req.body?.questionId === 'string' ? req.body.questionId.trim() : '';
    const q = survey.questions.find((item) => item.id === questionId);
    if (!q || toCanonicalType(q.type) !== 'file_upload') {
      res.status(400).json({ error: '対象のファイルアップロード質問が見つかりません。' });
      return;
    }

    const fileNameRaw = typeof req.body?.fileName === 'string' ? req.body.fileName.trim() : '';
    if (!fileNameRaw) {
      res.status(400).json({ error: 'ファイル名が指定されていません。' });
      return;
    }
    const fileName = sanitizeHeaderLine(fileNameRaw).slice(0, 160) || 'file';
    const mimeType =
      typeof req.body?.mimeType === 'string' && req.body.mimeType.trim()
        ? sanitizeHeaderLine(req.body.mimeType.trim()).slice(0, 120)
        : 'application/octet-stream';
    const fileSize = Number(req.body?.fileSize);

    const maxMb = Math.min(25, Math.max(1, q.maxFileSizeMb ?? 25));
    const maxBytes = maxMb * 1024 * 1024;
    if (!Number.isInteger(fileSize) || fileSize < 0) {
      res.status(400).json({ error: 'ファイルサイズが不正です。' });
      return;
    }
    if (fileSize > maxBytes) {
      res.status(400).json({
        error: `ファイル「${fileName}」が上限サイズ（${maxMb}MB）を超えています。`,
      });
      return;
    }

    const fileId = crypto.randomUUID();
    const totalChunks = fileSize === 0 ? 1 : Math.ceil(fileSize / UPLOAD_CHUNK_SIZE);
    const now = new Date().toISOString();

    await db.execute(
      `INSERT INTO uploaded_files (id, survey_id, question_id, file_name, mime_type, file_size, total_chunks, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
      [fileId, survey.id, q.id, fileName, mimeType, fileSize, totalChunks, now]
    );

    const sessionSecret = await resolveSessionSecret(db);
    const uploadToken = signUploadToken(sessionSecret, {
      fileId,
      surveyId: survey.id,
      questionId: q.id,
      size: fileSize,
    });

    res.status(201).json({
      fileId,
      chunkSize: UPLOAD_CHUNK_SIZE,
      totalChunks,
      uploadToken,
    });
  });

  app.post('/api/s/:slug/uploads/:fileId/chunk', async (req, res) => {
    const db = await getDb();
    const slug = String(req.params.slug ?? '').trim().toLowerCase();
    const fileId = String(req.params.fileId ?? '').trim();
    const uploadToken = typeof req.body?.uploadToken === 'string' ? req.body.uploadToken.trim() : '';
    const chunkIndex = Number(req.body?.chunkIndex);
    const dataBase64Raw = typeof req.body?.dataBase64 === 'string' ? req.body.dataBase64.trim() : '';

    if (!uploadToken) {
      res.status(401).json({ error: 'アップロード認証トークンがありません。' });
      return;
    }

    const sessionSecret = await resolveSessionSecret(db);
    const claims = verifyUploadToken(sessionSecret, uploadToken);
    if (!claims || claims.fileId !== fileId) {
      res.status(403).json({ error: 'アップロードトークンが無効または期限切れです。' });
      return;
    }

    const row = await db.queryOne<SurveyRow>(
      `SELECT id, slug, title, description, questions_json, status, closes_at, created_at, updated_at
       FROM surveys WHERE slug = ?`,
      [slug]
    );
    if (!row || row.id !== claims.surveyId) {
      res.status(404).json({ error: 'アンケートが見つかりませんでした。' });
      return;
    }
    const liveSurvey = resolveLiveSurvey(row);
    if (liveSurvey.status !== 'published' || isSurveyExpired(liveSurvey.closesAt)) {
      res.status(403).json({ error: 'このアンケートは現在アップロードを受け付けていません。' });
      return;
    }

    const fileRow = await db.queryOne<{ id: string; total_chunks: number | string; file_size: number | string }>(
      'SELECT id, total_chunks, file_size FROM uploaded_files WHERE id = ? AND survey_id = ?',
      [fileId, row.id]
    );
    if (!fileRow) {
      res.status(404).json({ error: 'アップロードセッションが見つかりません。' });
      return;
    }

    const totalChunks = Number(fileRow.total_chunks);
    if (!Number.isInteger(chunkIndex) || chunkIndex < 0 || chunkIndex >= totalChunks) {
      res.status(400).json({ error: 'チャンク番号が不正です。' });
      return;
    }

    const cleanBase64 = dataBase64Raw.replace(/\s+/g, '');
    if (Number(fileRow.file_size) > 0 && cleanBase64.length === 0) {
      res.status(400).json({ error: 'チャンクデータが空です。' });
      return;
    }
    if (cleanBase64.length > 2_300_000 || (cleanBase64.length > 0 && !/^[A-Za-z0-9+/=]+$/.test(cleanBase64))) {
      res.status(400).json({ error: 'チャンクデータの形式が不正です。' });
      return;
    }

    await db.execute(
      `INSERT INTO uploaded_file_chunks (file_id, chunk_index, data_base64)
       VALUES (?, ?, ?)
       ON CONFLICT (file_id, chunk_index) DO UPDATE SET data_base64 = excluded.data_base64`,
      [fileId, chunkIndex, cleanBase64]
    );

    res.json({ ok: true, chunkIndex });
  });

  app.post('/api/s/:slug/responses', async (req, res) => {
    const db = await getDb();
    const slug = String(req.params.slug ?? '').trim().toLowerCase();
    const row = await db.queryOne<SurveyRow>(
      `SELECT id, slug, title, description, questions_json, status, closes_at, created_at, updated_at
       FROM surveys WHERE slug = ?`,
      [slug]
    );

    if (!row) {
      res.status(404).json({ error: 'アンケートが見つかりませんでした。' });
      return;
    }

    const survey = resolveLiveSurvey(row);
    if (survey.status !== 'published') {
      res.status(403).json({ error: 'このアンケートは現在回答を受け付けていません。' });
      return;
    }
    if (isSurveyExpired(survey.closesAt)) {
      res.status(403).json({ error: 'このアンケートの回答期限は終了しました。' });
      return;
    }

    const sessionSecret = await resolveSessionSecret(db);
    const cfCfg = await loadCloudflareConfig(db);
    const tsEff = resolveEffectiveTurnstileKeys(sessionSecret, cfCfg);
    const surveyTsMode = survey.security?.turnstileMode ?? 'default';
    const tsRequired =
      (surveyTsMode === 'required' || (surveyTsMode === 'default' && tsEff.enabled)) &&
      Boolean(tsEff.siteKey && tsEff.secretKey);
    if (tsRequired) {
      const tsToken =
        typeof req.body?.turnstileToken === 'string' ? req.body.turnstileToken.trim() : '';
      // Only forward Cloudflare's authoritative client IP header; non-Cloudflare proxy req.ip can cause false siteverify mismatches.
      const remoteIp = req.header('cf-connecting-ip') || null;
      const verified = await verifyTurnstileToken(tsEff.secretKey, tsToken, remoteIp);
      if (!verified.success) {
        const errorCodes = verified.errorCodes ?? [];
        console.warn('[turnstile] verification failed', { slug, errorCodes });
        const mappedErr = describeTurnstileVerifyError(errorCodes);
        res.status(mappedErr.status).json({
          error: mappedErr.message,
          turnstileErrorCodes: errorCodes,
        });
        return;
      }
    }

    const validation = validateSubmittedAnswers(survey.questions, req.body?.answers, survey.sections);
    if (!validation.valid) {
      res.status(400).json({
        error: '未入力の必須項目、または不正な回答があります。',
        fieldErrors: validation.fieldErrors,
      });
      return;
    }

    // Verify chunked uploaded files and replace upload tokens with authenticated file URLs
    for (const q of survey.questions) {
      if (toCanonicalType(q.type) !== 'file_upload') continue;
      const ans = validation.answers[q.id];
      if (!Array.isArray(ans)) continue;

      const finalizedFiles: UploadedFileItem[] = [];
      for (const f of ans as UploadedFileItem[]) {
        if (f.id && f.uploadToken) {
          const claims = verifyUploadToken(sessionSecret, f.uploadToken);
          if (!claims || claims.fileId !== f.id || claims.surveyId !== survey.id || claims.questionId !== q.id) {
            res.status(400).json({
              error: `ファイル「${f.name}」のアップロード認証に失敗しました。再度アップロードしてください。`,
              fieldErrors: { [q.id]: 'アップロードの再実行が必要です。' },
            });
            return;
          }
          const fileRow = await db.queryOne<{
            id: string;
            file_name: string;
            mime_type: string;
            file_size: number | string;
            total_chunks: number | string;
          }>(
            'SELECT id, file_name, mime_type, file_size, total_chunks FROM uploaded_files WHERE id = ? AND survey_id = ? AND question_id = ?',
            [f.id, survey.id, q.id]
          );
          if (!fileRow) {
            res.status(400).json({
              error: `ファイル「${f.name}」のデータが見つかりません。再度アップロードしてください。`,
              fieldErrors: { [q.id]: 'ファイルが見つかりません。再度アップロードしてください。' },
            });
            return;
          }
          const chunkCountRow = await db.queryOne<{ count: number | string }>(
            'SELECT COUNT(*) AS count FROM uploaded_file_chunks WHERE file_id = ?',
            [fileRow.id]
          );
          if (Number(chunkCountRow?.count ?? 0) !== Number(fileRow.total_chunks)) {
            res.status(400).json({
              error: `ファイル「${f.name}」のアップロードが完了していません。再度お試しください。`,
              fieldErrors: { [q.id]: 'アップロードが途中で中断されました。再度お試しください。' },
            });
            return;
          }

          finalizedFiles.push({
            id: fileRow.id,
            name: fileRow.file_name,
            type: fileRow.mime_type,
            size: Number(fileRow.file_size),
            fileUrl: `/api/admin/surveys/${survey.id}/files/${fileRow.id}`,
          });
        } else if (f.dataUrl) {
          finalizedFiles.push(f);
        } else {
          res.status(400).json({
            error: `ファイル「${f.name}」の形式が不正です。`,
            fieldErrors: { [q.id]: '無効なファイルデータです。' },
          });
          return;
        }
      }
      validation.answers[q.id] = finalizedFiles;
    }

    const extractedCustomer = extractRespondentCustomerInfo(
      survey.questions,
      validation.answers
    );

    const copyEmailRaw =
      typeof req.body?.copyEmail === 'string' ? req.body.copyEmail.trim().toLowerCase() : '';
    let validCopyEmail: string | null = null;
    if (copyEmailRaw) {
      if (!survey.notification?.sendRespondentCopy) {
        res.status(400).json({ error: 'このアンケートでは回答コピーの送信が有効になっていません。' });
        return;
      }
      if (copyEmailRaw.length > 254 || !STRICT_EMAIL_RE.test(copyEmailRaw)) {
        res.status(400).json({
          error: '回答コピー送信先のメールアドレス形式が不正です。',
          fieldErrors: { copyEmail: '有効なメールアドレス（name@example.com）を入力してください。' },
        });
        return;
      }
      validCopyEmail = copyEmailRaw;
    } else if (survey.notification?.sendRespondentCopy && extractedCustomer.customerEmail) {
      validCopyEmail = extractedCustomer.customerEmail;
    }

    const payerNameRaw =
      typeof req.body?.payer?.name === 'string' ? sanitizeHeaderLine(req.body.payer.name).slice(0, 100) : '';
    const payerEmailRaw =
      typeof req.body?.payer?.email === 'string' ? req.body.payer.email.trim().toLowerCase() : '';
    if (payerEmailRaw && (payerEmailRaw.length > 254 || !STRICT_EMAIL_RE.test(payerEmailRaw))) {
      res.status(400).json({
        error: '領収書・決済通知先メールアドレスの形式が不正です。',
        fieldErrors: { payerEmail: '有効なメールアドレス（name@example.com）を入力してください。' },
      });
      return;
    }

    const signedDocsCheck = validateSignedPdfDocuments(
      req.body?.signedDocuments,
      survey.referenceFiles ?? []
    );
    if (!signedDocsCheck.valid) {
      res.status(400).json({ error: signedDocsCheck.error || 'PDF署名の検証に失敗しました。' });
      return;
    }

    const storedAnswersPayload =
      signedDocsCheck.signedDocuments.length > 0
        ? { ...validation.answers, __signedDocuments: signedDocsCheck.signedDocuments }
        : validation.answers;

    const responseId = crypto.randomUUID();
    const submittedAt = new Date().toISOString();
    const ua = (req.header('User-Agent') ?? '').slice(0, 240);
    const receiptToken = signReceiptToken(sessionSecret, { responseId, surveyId: survey.id });
    const publicOrigin = await resolvePublicOriginWithTunnel(db, req, true);

    const paymentCfg = survey.payment;
    if (paymentCfg?.enabled && paymentCfg.amount > 0) {
      const stripeCfg = await loadStripeConfig(db);
      const stripeEff = resolveEffectiveStripeKeys(sessionSecret, stripeCfg);
      if (
        !stripeEff.secretKey ||
        !stripeEff.publishableKey ||
        (!stripeEff.enabled && !stripeEff.envConfigured)
      ) {
        res.status(400).json({
          error:
            'オンライン決済の設定が完了していません。管理画面の設定をご確認ください。',
        });
        return;
      }

      const { customerName, customerEmail } = extractRespondentCustomerInfo(
        survey.questions,
        validation.answers,
        payerEmailRaw || validCopyEmail,
        payerNameRaw || null
      );

      if (
        survey.formMode === 'payment_only' &&
        paymentCfg.sendReceiptEmail !== false &&
        !customerEmail
      ) {
        res.status(400).json({
          error: '領収書メール送付のため、お支払い者メールアドレスを入力してください。',
          fieldErrors: { payerEmail: 'メールアドレスを入力してください。' },
        });
        return;
      }

      const paymentId = crypto.randomUUID();
      const receiptNumber = generateReceiptNumber();

      await db.execute(
        `INSERT INTO responses (id, survey_id, answers_json, submitted_at, user_agent_or_meta)
         VALUES (?, ?, ?, ?, ?)`,
        [responseId, survey.id, JSON.stringify(storedAnswersPayload), submittedAt, ua || null]
      );

      await db.execute(
        `INSERT INTO survey_payments (
          id, survey_id, response_id, provider, stripe_session_id, stripe_payment_intent_id,
          receipt_number, amount, currency, tax_rate_percent, item_name, customer_name, customer_email,
          status, paid_at, created_at, updated_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        [
          paymentId,
          survey.id,
          responseId,
          'stripe',
          null,
          null,
          receiptNumber,
          paymentCfg.amount,
          paymentCfg.currency,
          paymentCfg.taxRatePercent,
          paymentCfg.itemName || survey.title,
          customerName,
          customerEmail,
          'pending',
          null,
          submittedAt,
          submittedAt,
        ]
      );

      try {
        const intent = await createStripePaymentIntent({
          secretKey: stripeEff.secretKey,
          amount: paymentCfg.amount,
          currency: paymentCfg.currency,
          itemName: paymentCfg.itemName || survey.title,
          surveyTitle: survey.title,
          surveyId: survey.id,
          responseId,
          receiptNumber,
          customerEmail: customerEmail ?? validCopyEmail,
        });

        await db.execute(
          'UPDATE survey_payments SET stripe_payment_intent_id = ?, updated_at = ? WHERE id = ?',
          [intent.id, new Date().toISOString(), paymentId]
        );

        const paymentRow = await db.queryOne<SurveyPaymentRow>(
          'SELECT * FROM survey_payments WHERE id = ?',
          [paymentId]
        );

        res.status(201).json({
          id: responseId,
          surveyId: survey.id,
          submittedAt,
          copyRequested: Boolean(validCopyEmail),
          paymentRequired: true,
          clientSecret: intent.clientSecret,
          publishableKey: stripeEff.publishableKey,
          receiptToken,
          payment: paymentRow ? mapPaymentRow(paymentRow, stripeCfg.issuer) : null,
        });
        return;
      } catch (err) {
        await db.execute(
          'UPDATE survey_payments SET status = ?, updated_at = ? WHERE id = ?',
          ['failed', new Date().toISOString(), paymentId]
        );
        res.status(502).json({
          error:
            err instanceof Error
              ? err.message
              : 'オンライン決済の準備に失敗しました。時間をおいて再度お試しください。',
        });
        return;
      }
    }

    await db.execute(
      `INSERT INTO responses (id, survey_id, answers_json, submitted_at, user_agent_or_meta)
       VALUES (?, ?, ?, ?, ?)`,
      [responseId, survey.id, JSON.stringify(storedAnswersPayload), submittedAt, ua || null]
    );

    const emailTasks: Promise<void>[] = [
      dispatchSurveyNotificationEmail(
        db,
        survey,
        responseId,
        submittedAt,
        validation.answers,
        publicOrigin,
        signedDocsCheck.signedDocuments
      ).catch(async (err) => {
        const msg = formatSmtpErrorMessage(err);
        await saveSmtpLastError(db, msg).catch(() => undefined);
        console.warn(`Survey email notification deferred/failed for ${survey.id}: ${msg}`);
      }),
    ];

    if (validCopyEmail) {
      emailTasks.push(
        dispatchRespondentCopyEmail(
          db,
          survey,
          responseId,
          submittedAt,
          validation.answers,
          validCopyEmail,
          publicOrigin,
          signedDocsCheck.signedDocuments
        ).catch((err) => {
          console.warn(`Respondent copy email deferred/failed for ${survey.id}: ${formatSmtpErrorMessage(err)}`);
        })
      );
    }

    const combinedEmails = Promise.allSettled(emailTasks);

    if (process.env.VERCEL === '1') {
      await Promise.race([
        combinedEmails,
        new Promise((resolve) => setTimeout(resolve, 8000)),
      ]);
    } else {
      void combinedEmails;
    }

    res.status(201).json({
      id: responseId,
      surveyId: survey.id,
      submittedAt,
      copyRequested: Boolean(validCopyEmail),
      receiptToken,
    });
  });

  app.post('/api/s/:slug/payment-confirm', async (req, res) => {
    const db = await getDb();
    const slug = String(req.params.slug ?? '').trim().toLowerCase();
    const responseId = typeof req.body?.responseId === 'string' ? req.body.responseId.trim() : '';
    const paymentIntentId =
      typeof req.body?.paymentIntentId === 'string' ? req.body.paymentIntentId.trim() : '';
    const receiptToken =
      typeof req.body?.receiptToken === 'string' ? req.body.receiptToken.trim() : '';
    const customerNameOverride =
      typeof req.body?.customerName === 'string'
        ? sanitizeHeaderLine(req.body.customerName).slice(0, 100)
        : '';
    const customerEmailOverrideRaw =
      typeof req.body?.customerEmail === 'string' ? req.body.customerEmail.trim().toLowerCase() : '';
    const customerEmailOverride =
      customerEmailOverrideRaw && STRICT_EMAIL_RE.test(customerEmailOverrideRaw)
        ? customerEmailOverrideRaw
        : null;

    if (!responseId || !paymentIntentId || !receiptToken) {
      res.status(400).json({ error: '決済確認に必要なパラメータが不足しています。' });
      return;
    }

    const sessionSecret = await resolveSessionSecret(db);
    const claims = verifyReceiptToken(sessionSecret, receiptToken);
    if (!claims || claims.responseId !== responseId) {
      res.status(403).json({ error: '決済確認トークンが無効または期限切れです。' });
      return;
    }

    const [row, responseRow, paymentRow, stripeCfg] = await Promise.all([
      db.queryOne<SurveyRow>(
        `SELECT id, slug, title, description, questions_json, status, closes_at, created_at, updated_at
         FROM surveys WHERE slug = ?`,
        [slug]
      ),
      db.queryOne<ResponseRow>('SELECT * FROM responses WHERE id = ? AND survey_id = ?', [
        responseId,
        claims.surveyId,
      ]),
      db.queryOne<SurveyPaymentRow>(
        'SELECT * FROM survey_payments WHERE response_id = ? AND survey_id = ?',
        [responseId, claims.surveyId]
      ),
      loadStripeConfig(db),
    ]);

    if (!row || row.id !== claims.surveyId) {
      res.status(404).json({ error: '対象のフォームが見つかりませんでした。' });
      return;
    }
    if (!responseRow || !paymentRow) {
      res.status(404).json({ error: '該当する決済レコードが見つかりませんでした。' });
      return;
    }

    const survey = resolveLiveSurvey(row);
    const stripeEff = resolveEffectiveStripeKeys(sessionSecret, stripeCfg);
    if (!stripeEff.secretKey) {
      res.status(400).json({ error: 'オンライン決済の設定が完了していません。' });
      return;
    }

    if (
      paymentRow.stripe_payment_intent_id &&
      paymentRow.stripe_payment_intent_id !== paymentIntentId
    ) {
      res.status(400).json({ error: '決済IDが一致しません。' });
      return;
    }

    const pi = await retrieveStripePaymentIntent(stripeEff.secretKey, paymentIntentId);
    const expectedUnitAmount =
      paymentRow.currency === 'usd'
        ? Math.round(Number(paymentRow.amount) * 100)
        : Math.round(Number(paymentRow.amount));

    if (
      pi.metadata?.response_id &&
      pi.metadata.response_id !== responseId
    ) {
      res.status(403).json({ error: '決済メタデータが受付番号と一致しません。' });
      return;
    }
    if (pi.currency !== paymentRow.currency || pi.amount !== expectedUnitAmount) {
      res.status(400).json({ error: '決済金額または通貨の検証に失敗しました。' });
      return;
    }

    if (pi.status !== 'succeeded') {
      res.status(400).json({
        error: `お支払いがまだ完了していません（状態: ${pi.status}）。カード情報をご確認のうえ再度お試しください。`,
        status: pi.status,
      });
      return;
    }

    const now = new Date().toISOString();
    const upd = await db.execute(
      `UPDATE survey_payments
       SET status = 'paid',
           stripe_payment_intent_id = COALESCE(stripe_payment_intent_id, ?),
           customer_name = COALESCE(NULLIF(customer_name, ''), ?),
           customer_email = COALESCE(NULLIF(customer_email, ''), ?),
           paid_at = COALESCE(paid_at, ?),
           updated_at = ?
       WHERE id = ? AND status != 'paid'`,
      [
        pi.id,
        customerNameOverride || null,
        customerEmailOverride || pi.receiptEmail || null,
        now,
        now,
        paymentRow.id,
      ]
    );

    const latestPaymentRow =
      (await db.queryOne<SurveyPaymentRow>('SELECT * FROM survey_payments WHERE id = ?', [
        paymentRow.id,
      ])) ?? paymentRow;
    const mappedResp = mapResponseRow(responseRow);
    const publicOrigin = await resolvePublicOriginWithTunnel(db, req, false);

    let receiptEmailSent = Boolean(latestPaymentRow.receipt_email_sent_at);
    if (upd.changes > 0) {
      const notifTask = dispatchSurveyNotificationEmail(
        db,
        survey,
        mappedResp.id,
        mappedResp.submittedAt,
        mappedResp.answers,
        publicOrigin,
        mappedResp.signedDocuments
      ).catch(() => undefined);

      const receiptTask =
        survey.payment?.issueReceipt !== false && survey.payment?.sendReceiptEmail !== false
          ? dispatchPaymentReceiptEmail(db, {
              survey,
              paymentRow: latestPaymentRow,
              responseId: mappedResp.id,
              issuer: stripeCfg.issuer,
              publicOrigin,
              signedDocuments: mappedResp.signedDocuments,
            }).then((r) => {
              if (r.sent) receiptEmailSent = true;
            })
          : Promise.resolve();

      const copyCustomer = extractRespondentCustomerInfo(
        survey.questions,
        mappedResp.answers,
        latestPaymentRow.customer_email
      );
      const copyTask =
        survey.notification?.sendRespondentCopy && copyCustomer.customerEmail
          ? dispatchRespondentCopyEmail(
              db,
              survey,
              mappedResp.id,
              mappedResp.submittedAt,
              mappedResp.answers,
              copyCustomer.customerEmail,
              publicOrigin,
              mappedResp.signedDocuments
            ).catch((err) => {
              console.warn(`Paid survey respondent copy deferred/failed for ${survey.id}: ${formatSmtpErrorMessage(err)}`);
            })
          : Promise.resolve();

      if (process.env.VERCEL === '1') {
        await Promise.race([
          Promise.allSettled([notifTask, receiptTask, copyTask]),
          new Promise((resolve) => setTimeout(resolve, 8000)),
        ]);
      } else {
        void notifTask;
        void receiptTask;
        void copyTask;
      }
    }

    res.json({
      status: latestPaymentRow.status,
      payment: mapPaymentRow(latestPaymentRow, stripeCfg.issuer),
      response: mappedResp,
      receiptEmailSent,
    });
  });

  app.get('/api/s/:slug/payment-status', async (req, res) => {
    const db = await getDb();
    const slug = String(req.params.slug ?? '').trim().toLowerCase();
    const responseId = typeof req.query.response_id === 'string' ? req.query.response_id.trim() : '';
    const sessionId = typeof req.query.session_id === 'string' ? req.query.session_id.trim() : '';
    const receiptToken =
      typeof req.query.receipt_token === 'string' ? req.query.receipt_token.trim() : '';

    if (!responseId || !receiptToken) {
      res.status(400).json({ error: '確認パラメータが不足しています。' });
      return;
    }

    const sessionSecret = await resolveSessionSecret(db);
    const claims = verifyReceiptToken(sessionSecret, receiptToken);
    if (!claims || claims.responseId !== responseId) {
      res.status(403).json({ error: '控え・領収書の閲覧トークンが無効または期限切れです。' });
      return;
    }

    const row = await db.queryOne<SurveyRow>(
      `SELECT id, slug, title, description, questions_json, status, closes_at, created_at, updated_at
       FROM surveys WHERE slug = ?`,
      [slug]
    );
    if (!row || row.id !== claims.surveyId) {
      res.status(404).json({ error: 'アンケートが見つかりませんでした。' });
      return;
    }
    const survey = resolveLiveSurvey(row);

    const responseRow = await db.queryOne<ResponseRow>(
      'SELECT * FROM responses WHERE id = ? AND survey_id = ?',
      [responseId, survey.id]
    );
    if (!responseRow) {
      res.status(404).json({ error: '該当する回答記録が見つかりません。' });
      return;
    }

    let paymentRow = await db.queryOne<SurveyPaymentRow>(
      'SELECT * FROM survey_payments WHERE response_id = ? AND survey_id = ?',
      [responseId, survey.id]
    );
    const stripeCfg = await loadStripeConfig(db);
    const stripeEff = resolveEffectiveStripeKeys(sessionSecret, stripeCfg);

    if (
      paymentRow &&
      paymentRow.status !== 'paid' &&
      sessionId &&
      paymentRow.stripe_session_id === sessionId &&
      stripeEff.secretKey
    ) {
      try {
        const session = await retrieveStripeCheckoutSession(stripeEff.secretKey, sessionId);
        if (session.paymentStatus === 'paid') {
          const now = new Date().toISOString();
          const upd = await db.execute(
            `UPDATE survey_payments
             SET status = 'paid',
                 stripe_payment_intent_id = COALESCE(?, stripe_payment_intent_id),
                 customer_name = COALESCE(customer_name, ?),
                 customer_email = COALESCE(customer_email, ?),
                 paid_at = COALESCE(paid_at, ?),
                 updated_at = ?
             WHERE id = ? AND status != 'paid'`,
            [
              session.paymentIntentId,
              session.customerName,
              session.customerEmail,
              now,
              now,
              paymentRow.id,
            ]
          );
          paymentRow = await db.queryOne<SurveyPaymentRow>(
            'SELECT * FROM survey_payments WHERE id = ?',
            [paymentRow.id]
          );
          if (upd.changes > 0 && paymentRow) {
            const mappedResp = mapResponseRow(responseRow);
            const publicOrigin = await resolvePublicOriginWithTunnel(db, req, false);
            void dispatchSurveyNotificationEmail(
              db,
              survey,
              mappedResp.id,
              mappedResp.submittedAt,
              mappedResp.answers,
              publicOrigin,
              mappedResp.signedDocuments
            ).catch(() => undefined);
            if (survey.payment?.issueReceipt !== false && survey.payment?.sendReceiptEmail !== false) {
              void dispatchPaymentReceiptEmail(db, {
                survey,
                paymentRow,
                responseId: mappedResp.id,
                issuer: stripeCfg.issuer,
                publicOrigin,
                signedDocuments: mappedResp.signedDocuments,
              }).catch(() => undefined);
            }
            const copyCustomer = extractRespondentCustomerInfo(
              survey.questions,
              mappedResp.answers,
              paymentRow.customer_email
            );
            if (survey.notification?.sendRespondentCopy && copyCustomer.customerEmail) {
              void dispatchRespondentCopyEmail(
                db,
                survey,
                mappedResp.id,
                mappedResp.submittedAt,
                mappedResp.answers,
                copyCustomer.customerEmail,
                publicOrigin,
                mappedResp.signedDocuments
              ).catch(() => undefined);
            }
          }
        }
      } catch (err) {
        console.warn('Stripe checkout status sync warning:', err);
      }
    }

    const mappedResp = mapResponseRow(responseRow);
    res.json({
      status: paymentRow?.status ?? 'paid',
      payment: paymentRow ? mapPaymentRow(paymentRow, stripeCfg.issuer) : null,
      response: mappedResp,
    });
  });

  app.post('/api/stripe/webhook', async (req, res) => {
    const db = await getDb();
    const sessionSecret = await resolveSessionSecret(db);
    const stripeCfg = await loadStripeConfig(db);
    const stripeEff = resolveEffectiveStripeKeys(sessionSecret, stripeCfg);
    const rawBody = (req as express.Request & { rawBody?: Buffer }).rawBody;
    const sigHeader = req.header('stripe-signature') || '';

    if (!stripeEff.webhookSecret) {
      res.status(400).json({ error: 'Stripe Webhook シークレットが設定されていません。' });
      return;
    }
    if (!rawBody || !verifyStripeWebhookSignature(rawBody, sigHeader, stripeEff.webhookSecret)) {
      res.status(400).json({ error: 'Stripe Webhook 署名の検証に失敗しました。' });
      return;
    }

    const event = req.body as {
      type?: string;
      data?: {
        object?: {
          id?: string;
          payment_status?: string;
          payment_intent?: string | null;
          receipt_email?: string | null;
          customer_details?: { name?: string | null; email?: string | null };
          metadata?: Record<string, string>;
        };
      };
    };

    const obj = event?.data?.object;
    if (event?.type === 'payment_intent.succeeded' && obj?.id) {
      const paymentRow = await db.queryOne<SurveyPaymentRow>(
        'SELECT * FROM survey_payments WHERE stripe_payment_intent_id = ?',
        [obj.id]
      );
      if (paymentRow) {
        const now = new Date().toISOString();
        const upd = await db.execute(
          `UPDATE survey_payments
           SET status = 'paid',
               customer_email = COALESCE(NULLIF(customer_email, ''), ?),
               paid_at = COALESCE(paid_at, ?),
               updated_at = ?
           WHERE id = ? AND status != 'paid'`,
          [obj.receipt_email ?? null, now, now, paymentRow.id]
        );
        const refreshedPayment =
          (await db.queryOne<SurveyPaymentRow>('SELECT * FROM survey_payments WHERE id = ?', [
            paymentRow.id,
          ])) ?? paymentRow;
        const surveyRow = await db.queryOne<SurveyRow>('SELECT * FROM surveys WHERE id = ?', [
          paymentRow.survey_id,
        ]);
        const responseRow = await db.queryOne<ResponseRow>(
          'SELECT * FROM responses WHERE id = ?',
          [paymentRow.response_id]
        );
        if (surveyRow && responseRow) {
          const liveSurvey = resolveLiveSurvey(surveyRow);
          const mappedResp = mapResponseRow(responseRow);
          const publicOrigin = await resolvePublicOriginWithTunnel(db, req, false);
          if (upd.changes > 0) {
            void dispatchSurveyNotificationEmail(
              db,
              liveSurvey,
              mappedResp.id,
              mappedResp.submittedAt,
              mappedResp.answers,
              publicOrigin,
              mappedResp.signedDocuments
            ).catch(() => undefined);
            const copyCustomer = extractRespondentCustomerInfo(
              liveSurvey.questions,
              mappedResp.answers,
              refreshedPayment.customer_email
            );
            if (liveSurvey.notification?.sendRespondentCopy && copyCustomer.customerEmail) {
              void dispatchRespondentCopyEmail(
                db,
                liveSurvey,
                mappedResp.id,
                mappedResp.submittedAt,
                mappedResp.answers,
                copyCustomer.customerEmail,
                publicOrigin,
                mappedResp.signedDocuments
              ).catch(() => undefined);
            }
          }
          if (liveSurvey.payment?.issueReceipt !== false && liveSurvey.payment?.sendReceiptEmail !== false) {
            await dispatchPaymentReceiptEmail(db, {
              survey: liveSurvey,
              paymentRow: refreshedPayment,
              responseId: mappedResp.id,
              issuer: stripeCfg.issuer,
              publicOrigin,
              signedDocuments: mappedResp.signedDocuments,
            }).catch(() => undefined);
          }
        }
      }
    } else if (event?.type === 'payment_intent.payment_failed' && obj?.id) {
      await db.execute(
        `UPDATE survey_payments SET status = 'failed', updated_at = ?
         WHERE stripe_payment_intent_id = ? AND status = 'pending'`,
        [new Date().toISOString(), obj.id]
      );
    } else if (event?.type === 'checkout.session.completed' && obj?.id && obj.payment_status === 'paid') {
      const paymentRow = await db.queryOne<SurveyPaymentRow>(
        'SELECT * FROM survey_payments WHERE stripe_session_id = ?',
        [obj.id]
      );
      if (paymentRow) {
        const now = new Date().toISOString();
        const upd = await db.execute(
          `UPDATE survey_payments
           SET status = 'paid',
               stripe_payment_intent_id = COALESCE(?, stripe_payment_intent_id),
               customer_name = COALESCE(customer_name, ?),
               customer_email = COALESCE(customer_email, ?),
               paid_at = COALESCE(paid_at, ?),
               updated_at = ?
           WHERE id = ? AND status != 'paid'`,
          [
            typeof obj.payment_intent === 'string' ? obj.payment_intent : null,
            obj.customer_details?.name ?? null,
            obj.customer_details?.email ?? null,
            now,
            now,
            paymentRow.id,
          ]
        );
        const refreshedPayment =
          (await db.queryOne<SurveyPaymentRow>('SELECT * FROM survey_payments WHERE id = ?', [
            paymentRow.id,
          ])) ?? paymentRow;
        const surveyRow = await db.queryOne<SurveyRow>('SELECT * FROM surveys WHERE id = ?', [
          paymentRow.survey_id,
        ]);
        const responseRow = await db.queryOne<ResponseRow>(
          'SELECT * FROM responses WHERE id = ?',
          [paymentRow.response_id]
        );
        if (surveyRow && responseRow) {
          const liveSurvey = resolveLiveSurvey(surveyRow);
          const mappedResp = mapResponseRow(responseRow);
          const publicOrigin = await resolvePublicOriginWithTunnel(db, req, false);
          if (upd.changes > 0) {
            void dispatchSurveyNotificationEmail(
              db,
              liveSurvey,
              mappedResp.id,
              mappedResp.submittedAt,
              mappedResp.answers,
              publicOrigin,
              mappedResp.signedDocuments
            ).catch(() => undefined);
            const copyCustomer = extractRespondentCustomerInfo(
              liveSurvey.questions,
              mappedResp.answers,
              refreshedPayment.customer_email
            );
            if (liveSurvey.notification?.sendRespondentCopy && copyCustomer.customerEmail) {
              void dispatchRespondentCopyEmail(
                db,
                liveSurvey,
                mappedResp.id,
                mappedResp.submittedAt,
                mappedResp.answers,
                copyCustomer.customerEmail,
                publicOrigin,
                mappedResp.signedDocuments
              ).catch(() => undefined);
            }
          }
          if (liveSurvey.payment?.issueReceipt !== false && liveSurvey.payment?.sendReceiptEmail !== false) {
            await dispatchPaymentReceiptEmail(db, {
              survey: liveSurvey,
              paymentRow: refreshedPayment,
              responseId: mappedResp.id,
              issuer: stripeCfg.issuer,
              publicOrigin,
              signedDocuments: mappedResp.signedDocuments,
            }).catch(() => undefined);
          }
        }
      }
    } else if (event?.type === 'checkout.session.expired' && obj?.id) {
      await db.execute(
        `UPDATE survey_payments SET status = 'cancelled', updated_at = ?
         WHERE stripe_session_id = ? AND status = 'pending'`,
        [new Date().toISOString(), obj.id]
      );
    }

    res.json({ received: true });
  });

  // Admin User Management Routes
  app.get('/api/admin/users', requireAdmin, async (req, res) => {
    const db = await getDb();
    const rows = await db.queryAll<AdminUserRow>(
      'SELECT * FROM admin_users ORDER BY CASE WHEN role = ? THEN 0 ELSE 1 END, created_at ASC',
      ['owner']
    );
    const current = (req as express.Request & { adminUser?: AuthenticatedAdmin }).adminUser;
    res.json({
      users: rows.map(mapAdminUserRow),
      currentUserId: current?.id ?? null,
      currentUserEmail: current?.email ?? null,
    });
  });

  app.post('/api/admin/users', requireAdmin, async (req, res) => {
    const db = await getDb();
    const caller = (req as express.Request & { adminUser: AuthenticatedAdmin }).adminUser;
    const email = typeof req.body?.email === 'string' ? req.body.email.trim().toLowerCase() : '';
    const displayName =
      typeof req.body?.displayName === 'string' && req.body.displayName.trim()
        ? sanitizeHeaderLine(req.body.displayName).slice(0, 80)
        : email;
    const password = typeof req.body?.password === 'string' ? req.body.password : '';
    const requestedRole: AdminUserRole = req.body?.role === 'owner' ? 'owner' : 'admin';

    if (!email || !STRICT_EMAIL_RE.test(email)) {
      res.status(400).json({ error: '有効なメールアドレスを入力してください。' });
      return;
    }
    if (password.length < 8 || password.length > 128) {
      res.status(400).json({ error: 'パスワードは8〜128文字で入力してください。' });
      return;
    }
    if (requestedRole === 'owner' && caller.role !== 'owner') {
      res.status(403).json({ error: 'オーナー権限ユーザーの追加はオーナーのみ実行できます。' });
      return;
    }

    const existing = await db.queryOne<{ id: string }>(
      'SELECT id FROM admin_users WHERE email = ?',
      [email]
    );
    if (existing) {
      res.status(409).json({ error: 'このメールアドレスは既に登録されています。' });
      return;
    }

    const now = new Date().toISOString();
    const id = crypto.randomUUID();
    const passwordHash = hashPasswordScrypt(password);

    await db.execute(
      `INSERT INTO admin_users (id, email, display_name, password_hash, role, is_active, created_at, updated_at, last_login_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [id, email, displayName, passwordHash, requestedRole, 1, now, now, null]
    );

    const created = await db.queryOne<AdminUserRow>('SELECT * FROM admin_users WHERE id = ?', [id]);
    res.status(201).json({ user: mapAdminUserRow(created!) });
  });

  app.patch('/api/admin/users/:id', requireAdmin, async (req, res) => {
    const db = await getDb();
    const caller = (req as express.Request & { adminUser: AuthenticatedAdmin }).adminUser;
    const targetId = String(req.params.id ?? '');
    const target = await db.queryOne<AdminUserRow>('SELECT * FROM admin_users WHERE id = ?', [
      targetId,
    ]);
    if (!target) {
      res.status(404).json({ error: '対象ユーザーが見つかりませんでした。' });
      return;
    }

    const targetIsSelf = caller.id === target.id || caller.email === target.email;
    const isAdminEditingOwner = target.role === 'owner' && caller.role !== 'owner';
    if (isAdminEditingOwner) {
      res.status(403).json({ error: 'オーナーアカウントはオーナーのみ変更できます。' });
      return;
    }

    let nextDisplayName = target.display_name;
    if (typeof req.body?.displayName === 'string') {
      const cleaned = sanitizeHeaderLine(req.body.displayName).slice(0, 80);
      if (!cleaned) {
        res.status(400).json({ error: '表示名を入力してください。' });
        return;
      }
      nextDisplayName = cleaned;
    }

    let nextRole: AdminUserRole = target.role === 'owner' ? 'owner' : 'admin';
    if (req.body?.role === 'owner' || req.body?.role === 'admin') {
      if (req.body.role === 'owner' && caller.role !== 'owner') {
        res.status(403).json({ error: 'オーナー権限の付与はオーナーのみ実行できます。' });
        return;
      }
      nextRole = req.body.role;
    }

    let nextIsActive = Number(target.is_active) === 1 || target.is_active === true;
    if (typeof req.body?.isActive === 'boolean') {
      if (targetIsSelf && !req.body.isActive) {
        res.status(400).json({ error: '現在ログイン中の自分自身のアカウントは無効化できません。' });
        return;
      }
      nextIsActive = req.body.isActive;
    }

    if (target.role === 'owner' && (nextRole !== 'owner' || !nextIsActive)) {
      const activeOwnersRow = await db.queryOne<{ count: number | string }>(
        'SELECT COUNT(*) AS count FROM admin_users WHERE role = ? AND is_active = 1 AND id != ?',
        ['owner', target.id]
      );
      if (Number(activeOwnersRow?.count ?? 0) === 0) {
        res.status(400).json({ error: '最後の有効なオーナーアカウントは停止または権限変更できません。' });
        return;
      }
    }

    let nextAvatarUrl = target.avatar_url ?? null;
    if (req.body && Object.prototype.hasOwnProperty.call(req.body, 'avatarUrl')) {
      const check = validateAvatarUrl(req.body.avatarUrl);
      if (!check.valid) {
        res.status(400).json({ error: check.error || 'アイコン画像の形式が不正です。' });
        return;
      }
      nextAvatarUrl = check.value ?? null;
    }

    let nextHash = target.password_hash;
    let passwordChanged = false;
    if (typeof req.body?.password === 'string' && req.body.password.length > 0) {
      if (req.body.password.length < 8 || req.body.password.length > 128) {
        res.status(400).json({ error: 'パスワードは8〜128文字で入力してください。' });
        return;
      }
      nextHash = hashPasswordScrypt(req.body.password);
      passwordChanged = true;
    }

    const now = new Date().toISOString();
    await db.execute(
      `UPDATE admin_users
       SET display_name = ?, avatar_url = ?, role = ?, is_active = ?, password_hash = ?, updated_at = ?
       WHERE id = ?`,
      [nextDisplayName, nextAvatarUrl, nextRole, nextIsActive ? 1 : 0, nextHash, now, target.id]
    );

    if (passwordChanged && target.email === INITIAL_ADMIN_EMAIL) {
      await db.execute(
        `INSERT INTO admin_config (key, value, updated_at)
         VALUES (?, ?, ?)
         ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at`,
        ['initial_admin_password_overridden', '1', now]
      );
    }

    const updated = await db.queryOne<AdminUserRow>('SELECT * FROM admin_users WHERE id = ?', [
      target.id,
    ]);
    res.json({ user: mapAdminUserRow(updated!) });
  });

  app.delete('/api/admin/users/:id', requireAdmin, async (req, res) => {
    const db = await getDb();
    const caller = (req as express.Request & { adminUser: AuthenticatedAdmin }).adminUser;
    const targetId = String(req.params.id ?? '');
    const target = await db.queryOne<AdminUserRow>('SELECT * FROM admin_users WHERE id = ?', [
      targetId,
    ]);
    if (!target) {
      res.status(404).json({ error: '対象ユーザーが見つかりませんでした。' });
      return;
    }
    if (caller.id === target.id || caller.email === target.email) {
      res.status(400).json({ error: '現在ログイン中の自分自身のアカウントは削除できません。' });
      return;
    }
    if (target.role === 'owner') {
      if (caller.role !== 'owner') {
        res.status(403).json({ error: 'オーナーアカウントはオーナーのみ削除できます。' });
        return;
      }
      const otherOwners = await db.queryOne<{ count: number | string }>(
        'SELECT COUNT(*) AS count FROM admin_users WHERE role = ? AND is_active = 1 AND id != ?',
        ['owner', target.id]
      );
      if (Number(otherOwners?.count ?? 0) === 0) {
        res.status(400).json({ error: '最後のオーナーアカウントは削除できません。' });
        return;
      }
    }

    await db.execute('DELETE FROM admin_users WHERE id = ?', [target.id]);
    res.json({ deleted: true });
  });

  // Admin SMTP configuration routes (credentials stored encrypted with AES-256-GCM; never returned)
  app.get('/api/admin/smtp', requireAdmin, async (_req, res) => {
    const db = await getDb();
    const sessionSecret = await resolveSessionSecret(db);
    const cfg = await loadStoredSmtpConfig(db);
    res.json({ settings: await toSmtpSettingsView(db, sessionSecret, cfg) });
  });

  app.put('/api/admin/smtp', requireAdmin, async (req, res) => {
    const db = await getDb();
    const sessionSecret = await resolveSessionSecret(db);
    const existing = await loadStoredSmtpConfig(db);
    const check = validateSmtpPayload(
      sessionSecret,
      req.body && typeof req.body === 'object' ? (req.body as Record<string, unknown>) : {},
      existing,
      false
    );
    if (!check.valid || !check.config) {
      res.status(400).json({ error: check.error || 'SMTP設定が不正です。' });
      return;
    }

    if (check.config.enabled) {
      try {
        const transporter = buildNodemailerTransport(sessionSecret, check.config);
        await transporter.verify();
      } catch (err) {
        res.status(400).json({ error: formatSmtpErrorMessage(err) });
        return;
      }
    }

    const now = check.config.updatedAt || new Date().toISOString();
    await db.execute(
      `INSERT INTO admin_config (key, value, updated_at)
       VALUES (?, ?, ?)
       ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at`,
      ['smtp_config', JSON.stringify(check.config), now]
    );
    await clearSmtpLastError(db);

    res.json({ settings: await toSmtpSettingsView(db, sessionSecret, check.config) });
  });

  app.post('/api/admin/smtp/test', requireAdmin, async (req, res) => {
    const db = await getDb();
    const sessionSecret = await resolveSessionSecret(db);
    const body = req.body && typeof req.body === 'object' ? (req.body as Record<string, unknown>) : {};
    const testRecipientRaw =
      typeof body.testRecipient === 'string' ? body.testRecipient.trim().toLowerCase() : '';
    if (!testRecipientRaw || !STRICT_EMAIL_RE.test(testRecipientRaw)) {
      res.status(400).json({ error: '有効なテスト送信先メールアドレスを入力してください。' });
      return;
    }

    const existing = await loadStoredSmtpConfig(db);
    const check = validateSmtpPayload(sessionSecret, body, existing, true);
    if (!check.valid || !check.config) {
      res.status(400).json({ error: check.error || 'SMTP設定が不正です。' });
      return;
    }

    try {
      const transporter = buildNodemailerTransport(sessionSecret, check.config);
      const fromHeader = check.config.fromName
        ? `"${sanitizeHeaderLine(check.config.fromName).replace(/"/g, '')}" <${check.config.fromEmail}>`
        : check.config.fromEmail;
      const nowJa = new Date().toLocaleString('ja-JP', { timeZone: 'Asia/Tokyo', hour12: false });
      const qrBundle =
        check.config.emailFormat === 'html'
          ? await buildEmailQrCidAttachments([
              {
                filename: 'SMTP連携テスト確認QR',
                size: 0,
                qrValue: `kikuform-smtp-test:${Date.now()}`,
                qrLabel: 'テスト送信識別コード',
              },
            ])
          : { inlineQrItems: [], cidAttachments: [] };
      const testMail = buildSmtpTestEmail({
        host: check.config.host,
        port: check.config.port,
        security: check.config.security,
        sentAtJa: nowJa,
        inlineQrItems: qrBundle.inlineQrItems,
      });
      const info = await transporter.sendMail({
        from: fromHeader,
        to: testRecipientRaw,
        subject: testMail.subject,
        text: testMail.text,
        ...(check.config.emailFormat === 'html' ? { html: testMail.html } : {}),
        ...(qrBundle.cidAttachments.length > 0 ? { attachments: qrBundle.cidAttachments } : {}),
      });
      await clearSmtpLastError(db);
      res.json({ sent: true, recipient: testRecipientRaw, messageId: info.messageId });
    } catch (err) {
      const msg = formatSmtpErrorMessage(err);
      res.status(502).json({ error: `SMTPテスト送信に失敗しました: ${msg}` });
    }
  });

  // Admin Cloudflare (Turnstile + Tunnel) configuration routes
  app.get('/api/admin/cloudflare', requireAdmin, async (_req, res) => {
    const db = await getDb();
    const sessionSecret = await resolveSessionSecret(db);
    const cfg = await loadCloudflareConfig(db);
    res.json({ settings: toCloudflareSettingsView(sessionSecret, cfg) });
  });

  app.put('/api/admin/cloudflare', requireAdmin, async (req, res) => {
    const db = await getDb();
    const sessionSecret = await resolveSessionSecret(db);
    const existing = await loadCloudflareConfig(db);
    const body =
      req.body && typeof req.body === 'object' ? (req.body as Record<string, unknown>) : {};
    const check = validateCloudflarePayload(sessionSecret, body, existing);
    if (!check.valid || !check.config) {
      res.status(400).json({ error: check.error || 'Cloudflare設定が不正です。' });
      return;
    }

    const now = check.config.updatedAt || new Date().toISOString();
    await db.execute(
      `INSERT INTO admin_config (key, value, updated_at)
       VALUES (?, ?, ?)
       ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at`,
      ['cloudflare_config', JSON.stringify(check.config), now]
    );
    res.json({ settings: toCloudflareSettingsView(sessionSecret, check.config) });
  });

  app.post('/api/admin/cloudflare/test-turnstile', requireAdmin, async (req, res) => {
    const db = await getDb();
    const sessionSecret = await resolveSessionSecret(db);
    const cfg = await loadCloudflareConfig(db);
    const eff = resolveEffectiveTurnstileKeys(sessionSecret, cfg);
    const body =
      req.body && typeof req.body === 'object' ? (req.body as Record<string, unknown>) : {};
    const inputSite = normalizeTurnstileKey(body.turnstileSiteKey);
    const inputSecret = normalizeTurnstileKey(body.turnstileSecretKey);
    const siteKeyToCheck = inputSite || eff.siteKey;
    const secretKeyToCheck = inputSecret || eff.secretKey;
    const secretKeySource: 'saved' | 'input' | 'env' | 'none' = inputSecret
      ? 'input'
      : eff.secretKeySource;
    const siteKeyFormatOk = Boolean(siteKeyToCheck && /^[0-9]x[A-Za-z0-9_-]{12,}$/.test(siteKeyToCheck));
    const probe = await probeTurnstileSecretKey(secretKeyToCheck);
    res.json({
      ok: probe.ok,
      message: probe.message,
      errorCodes: probe.errorCodes,
      siteKeyFormatOk,
      secretKeySource,
    });
  });

  // Admin Stripe & Receipt Issuer / Electronic Seal configuration routes
  app.get('/api/admin/seal', requireAdmin, async (_req, res) => {
    const db = await getDb();
    const cfg = await loadStripeConfig(db);
    res.json({ settings: toDocumentSealSettingsView(cfg) });
  });

  app.put('/api/admin/seal', requireAdmin, async (req, res) => {
    const db = await getDb();
    const existing = await loadStripeConfig(db);
    const body =
      req.body && typeof req.body === 'object' ? (req.body as Record<string, unknown>) : {};
    const check = validateDocumentSealPayload(body, existing);
    if (!check.valid || !check.config) {
      res.status(400).json({ error: check.error || '電子印鑑・発行元設定が不正です。' });
      return;
    }

    const now = check.config.updatedAt || new Date().toISOString();
    await db.execute(
      `INSERT INTO admin_config (key, value, updated_at)
       VALUES (?, ?, ?)
       ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at`,
      ['stripe_config', JSON.stringify(check.config), now]
    );
    res.json({ settings: toDocumentSealSettingsView(check.config) });
  });

  // Public & Admin Appearance (Page Title, Theme Color, Footer & Fonts) configuration routes
  const DEFAULT_APPEARANCE_TITLE = '関原賢樹　集計システム';
  const DEFAULT_APPEARANCE_COLOR = '#004B34';
  const DEFAULT_APPEARANCE_FOOTER = '©Kenki Sekihara All Rights Reserved.';
  const DEFAULT_APPEARANCE_FONT = 'noto_sans';
  const DEFAULT_APPEARANCE_FORM_FONT = 'biz_udpgothic';
  const DEFAULT_APPEARANCE_FONT_SIZE = 100;
  const MIN_APPEARANCE_FONT_SIZE = 80;
  const MAX_APPEARANCE_FONT_SIZE = 140;
  const VALID_APPEARANCE_FONTS = new Set([
    // ゴシック体
    'noto_sans',
    'biz_udpgothic',
    'biz_udgothic',
    'zen_kaku',
    'zen_kaku_antique',
    'm_plus_1p',
    'm_plus_1',
    'm_plus_2',
    'sawarabi_gothic',
    'ibm_plex_sans_jp',
    'kosugi',
    'murecho',
    // 丸ゴシック体
    'zen_maru',
    'm_plus_rounded',
    'kosugi_maru',
    'kiwi_maru',
    'hachi_maru_pop',
    'tsukimi_rounded',
    'yomogi',
    // 明朝体
    'noto_serif',
    'biz_udpmincho',
    'biz_udmincho',
    'zen_old_mincho',
    'shippori_mincho',
    'shippori_mincho_b1',
    'sawarabi_mincho',
    'kaisei_decol',
    'kaisei_harunoumi',
    'kaisei_opti',
    // 筆・手書き・古典
    'yuji_syuku',
    'yuji_boku',
    'yuji_mai',
    'zen_antique',
    'zen_antique_soft',
    'klee_one',
    'hina_mincho',
    'kaisei_tokumin',
    'aoboshi_one',
    // ポップ・デザイン
    'dela_gothic',
    'rocknroll_one',
    'reggae_one',
    'train_one',
    'stick',
    'rampart_one',
    'mochiy_pop_one',
    'mochiy_pop_p_one',
    // 等幅・ドット・システム
    'm_plus_1_code',
    'dotgothic16',
    'potta_one',
    'yusei_magic',
    'meiryo_priority',
    'system',
  ]);
  const normalizeAppearanceFontSize = (raw: unknown, fallback = DEFAULT_APPEARANCE_FONT_SIZE) => {
    const n = Number(raw);
    if (!Number.isFinite(n)) return fallback;
    return Math.max(MIN_APPEARANCE_FONT_SIZE, Math.min(MAX_APPEARANCE_FONT_SIZE, Math.round(n)));
  };
  const DEFAULT_LOGO_HEIGHT = 32;
  const MIN_LOGO_HEIGHT = 20;
  const MAX_LOGO_HEIGHT = 48;
  const MAX_LOGO_DATA_URL_LENGTH = 2_000_000; // ~1.5MB PNG/JPEG/WebP/GIF
  const SAFE_LOGO_DATA_URL_RE = /^data:image\/(png|jpe?g|webp|gif);base64,[A-Za-z0-9+/=]+$/i;
  const MAX_FAVICON_DATA_URL_LENGTH = 700_000; // ~512KB PNG/JPEG/WebP/GIF/ICO
  const SAFE_FAVICON_DATA_URL_RE =
    /^data:(image\/(?:png|jpe?g|webp|gif|x-icon|vnd\.microsoft\.icon));base64,([A-Za-z0-9+/=]+)$/i;
  const normalizeLogoHeight = (raw: unknown, fallback = DEFAULT_LOGO_HEIGHT) => {
    const n = Number(raw);
    if (!Number.isFinite(n)) return fallback;
    return Math.max(MIN_LOGO_HEIGHT, Math.min(MAX_LOGO_HEIGHT, Math.round(n)));
  };
  const isSafeAppearanceLogoUrl = (raw: unknown): string | null => {
    if (typeof raw !== 'string') return null;
    const trimmed = raw.trim();
    if (!trimmed) return null;
    if (trimmed.length > MAX_LOGO_DATA_URL_LENGTH) return null;
    return SAFE_LOGO_DATA_URL_RE.test(trimmed) ? trimmed : null;
  };
  const isSafeAppearanceFaviconUrl = (raw: unknown): string | null => {
    if (typeof raw !== 'string') return null;
    const trimmed = raw.trim();
    if (!trimmed) return null;
    if (trimmed.length > MAX_FAVICON_DATA_URL_LENGTH) return null;
    return SAFE_FAVICON_DATA_URL_RE.test(trimmed) ? trimmed : null;
  };
  const APPEARANCE_HEX_RE = /^#[0-9A-Fa-f]{6}$/;

  const loadAppearanceConfig = async (db: Awaited<ReturnType<typeof getDb>>) => {
    try {
      const row = await db.queryOne<{ value: string; updated_at: string }>(
        'SELECT value, updated_at FROM admin_config WHERE key = ?',
        ['appearance_config']
      );
      if (row?.value) {
        const parsed = JSON.parse(String(row.value)) as {
          pageTitle?: unknown;
          themeColor?: unknown;
          footerText?: unknown;
          logoUrl?: unknown;
          logoHeight?: unknown;
          showLogoOnPublic?: unknown;
          faviconUrl?: unknown;
          fontFamily?: unknown;
          formFontFamily?: unknown;
          fontSize?: unknown;
          formFontSize?: unknown;
          updatedAt?: unknown;
        };
        const pageTitle =
          typeof parsed.pageTitle === 'string' && parsed.pageTitle.trim()
            ? parsed.pageTitle.trim().slice(0, 60)
            : DEFAULT_APPEARANCE_TITLE;
        const themeColor =
          typeof parsed.themeColor === 'string' && APPEARANCE_HEX_RE.test(parsed.themeColor.trim())
            ? parsed.themeColor.trim().toUpperCase()
            : DEFAULT_APPEARANCE_COLOR;
        const footerText =
          typeof parsed.footerText === 'string'
            ? parsed.footerText.trim().slice(0, 160)
            : DEFAULT_APPEARANCE_FOOTER;
        const logoUrl = isSafeAppearanceLogoUrl(parsed.logoUrl);
        const logoHeight = normalizeLogoHeight(parsed.logoHeight, DEFAULT_LOGO_HEIGHT);
        const showLogoOnPublic = parsed.showLogoOnPublic !== false;
        const faviconUrl = isSafeAppearanceFaviconUrl(parsed.faviconUrl);
        const fontFamily =
          typeof parsed.fontFamily === 'string' && VALID_APPEARANCE_FONTS.has(parsed.fontFamily)
            ? parsed.fontFamily
            : DEFAULT_APPEARANCE_FONT;
        const formFontFamily =
          typeof parsed.formFontFamily === 'string' &&
          VALID_APPEARANCE_FONTS.has(parsed.formFontFamily)
            ? parsed.formFontFamily
            : DEFAULT_APPEARANCE_FORM_FONT;
        const fontSize = normalizeAppearanceFontSize(parsed.fontSize, DEFAULT_APPEARANCE_FONT_SIZE);
        const formFontSize = normalizeAppearanceFontSize(
          parsed.formFontSize,
          DEFAULT_APPEARANCE_FONT_SIZE
        );
        const updatedAt =
          typeof parsed.updatedAt === 'string'
            ? parsed.updatedAt
            : typeof row.updated_at === 'string'
              ? row.updated_at
              : null;
        return {
          pageTitle,
          themeColor,
          footerText,
          logoUrl,
          logoHeight,
          showLogoOnPublic,
          faviconUrl,
          fontFamily,
          formFontFamily,
          fontSize,
          formFontSize,
          updatedAt,
        };
      }
    } catch {
      // fall through to default
    }
    return {
      pageTitle: DEFAULT_APPEARANCE_TITLE,
      themeColor: DEFAULT_APPEARANCE_COLOR,
      footerText: DEFAULT_APPEARANCE_FOOTER,
      logoUrl: null,
      logoHeight: DEFAULT_LOGO_HEIGHT,
      showLogoOnPublic: true,
      faviconUrl: null,
      fontFamily: DEFAULT_APPEARANCE_FONT,
      formFontFamily: DEFAULT_APPEARANCE_FORM_FONT,
      fontSize: DEFAULT_APPEARANCE_FONT_SIZE,
      formFontSize: DEFAULT_APPEARANCE_FONT_SIZE,
      updatedAt: null,
    };
  };

  app.get('/api/appearance', async (_req, res) => {
    const db = await getDb();
    const cfg = await loadAppearanceConfig(db);
    res.json({ settings: cfg });
  });

  const serveAppearanceFavicon = async (req: express.Request, res: express.Response) => {
    try {
      const db = await getDb();
      const cfg = await loadAppearanceConfig(db);
      if (!cfg.faviconUrl) {
        res.status(204).end();
        return;
      }
      const match = SAFE_FAVICON_DATA_URL_RE.exec(cfg.faviconUrl);
      if (!match) {
        res.status(204).end();
        return;
      }
      const contentType = match[1].toLowerCase();
      const buffer = Buffer.from(match[2], 'base64');
      if (!buffer.length) {
        res.status(204).end();
        return;
      }
      const etag = `"${crypto.createHash('sha256').update(buffer).digest('hex').slice(0, 24)}"`;
      res.setHeader('Cache-Control', 'no-cache');
      res.setHeader('X-Content-Type-Options', 'nosniff');
      res.setHeader('ETag', etag);
      if (req.headers['if-none-match'] === etag) {
        res.status(304).end();
        return;
      }
      res.setHeader('Content-Type', contentType);
      res.setHeader('Content-Length', String(buffer.length));
      res.end(buffer);
    } catch {
      res.status(204).end();
    }
  };

  app.get('/api/appearance/favicon', serveAppearanceFavicon);
  app.get('/favicon.ico', serveAppearanceFavicon);

  app.get('/api/admin/appearance', requireAdmin, async (_req, res) => {
    const db = await getDb();
    const cfg = await loadAppearanceConfig(db);
    res.json({ settings: cfg });
  });

  app.put('/api/admin/appearance', requireAdmin, async (req, res) => {
    const db = await getDb();
    const existing = await loadAppearanceConfig(db);
    const body =
      req.body && typeof req.body === 'object' ? (req.body as Record<string, unknown>) : {};
    const rawTitle = typeof body.pageTitle === 'string' ? body.pageTitle.trim() : '';
    const rawColor = typeof body.themeColor === 'string' ? body.themeColor.trim() : '';
    const rawFooter =
      body.footerText === undefined
        ? existing.footerText
        : typeof body.footerText === 'string'
          ? body.footerText.trim()
          : '';
    let logoUrl = existing.logoUrl;
    if (body.logoUrl === null || body.logoUrl === '') {
      logoUrl = null;
    } else if (body.logoUrl !== undefined) {
      if (typeof body.logoUrl !== 'string' || body.logoUrl.trim().length > MAX_LOGO_DATA_URL_LENGTH) {
        res.status(400).json({ error: 'ロゴ画像は1.5MB以下のPNG/JPEG/WebP/GIF形式を指定してください。' });
        return;
      }
      const checked = isSafeAppearanceLogoUrl(body.logoUrl);
      if (!checked) {
        res.status(400).json({ error: 'ロゴ画像はPNG / JPEG / WebP / GIF形式のみアップロードできます（SVG不可）。' });
        return;
      }
      logoUrl = checked;
    }
    let faviconUrl = existing.faviconUrl;
    if (body.faviconUrl === null || body.faviconUrl === '') {
      faviconUrl = null;
    } else if (body.faviconUrl !== undefined) {
      if (
        typeof body.faviconUrl !== 'string' ||
        body.faviconUrl.trim().length > MAX_FAVICON_DATA_URL_LENGTH
      ) {
        res
          .status(400)
          .json({ error: 'サイトアイコンは512KB以下のPNG / JPEG / WebP / GIF / ICO形式を指定してください。' });
        return;
      }
      const checkedFavicon = isSafeAppearanceFaviconUrl(body.faviconUrl);
      if (!checkedFavicon) {
        res
          .status(400)
          .json({ error: 'サイトアイコンはPNG / JPEG / WebP / GIF / ICO形式のみアップロードできます（SVG不可）。' });
        return;
      }
      faviconUrl = checkedFavicon;
    }
    const logoHeight =
      body.logoHeight === undefined
        ? existing.logoHeight
        : normalizeLogoHeight(body.logoHeight, existing.logoHeight);
    const showLogoOnPublic =
      body.showLogoOnPublic === undefined
        ? existing.showLogoOnPublic
        : Boolean(body.showLogoOnPublic);
    const rawFont =
      body.fontFamily === undefined
        ? existing.fontFamily
        : typeof body.fontFamily === 'string'
          ? body.fontFamily.trim()
          : '';
    const rawFormFont =
      body.formFontFamily === undefined
        ? existing.formFontFamily
        : typeof body.formFontFamily === 'string'
          ? body.formFontFamily.trim()
          : '';
    const fontSize =
      body.fontSize === undefined
        ? existing.fontSize
        : normalizeAppearanceFontSize(body.fontSize, existing.fontSize);
    const formFontSize =
      body.formFontSize === undefined
        ? existing.formFontSize
        : normalizeAppearanceFontSize(body.formFontSize, existing.formFontSize);

    if (!rawTitle) {
      res.status(400).json({ error: 'ページタイトルを入力してください。' });
      return;
    }
    if (rawTitle.length > 60) {
      res.status(400).json({ error: 'ページタイトルは60文字以内で入力してください。' });
      return;
    }
    if (!APPEARANCE_HEX_RE.test(rawColor)) {
      res.status(400).json({ error: 'テーマカラーは #RRGGBB 形式の6桁カラーコードで指定してください。' });
      return;
    }
    if (rawFooter.length > 160) {
      res.status(400).json({ error: 'フッターテキストは160文字以内で入力してください。' });
      return;
    }
    if (!VALID_APPEARANCE_FONTS.has(rawFont)) {
      res.status(400).json({ error: '全体のフォント指定が不正です。' });
      return;
    }
    if (!VALID_APPEARANCE_FONTS.has(rawFormFont)) {
      res.status(400).json({ error: 'フォームのフォント指定が不正です。' });
      return;
    }

    const now = new Date().toISOString();
    const config = {
      pageTitle: rawTitle,
      themeColor: rawColor.toUpperCase(),
      footerText: rawFooter,
      logoUrl,
      logoHeight,
      showLogoOnPublic,
      faviconUrl,
      fontFamily: rawFont,
      formFontFamily: rawFormFont,
      fontSize,
      formFontSize,
      updatedAt: now,
    };
    await db.execute(
      `INSERT INTO admin_config (key, value, updated_at)
       VALUES (?, ?, ?)
       ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at`,
      ['appearance_config', JSON.stringify(config), now]
    );
    res.json({ settings: config });
  });

  app.get('/api/admin/stripe', requireAdmin, async (_req, res) => {
    const db = await getDb();
    const sessionSecret = await resolveSessionSecret(db);
    const cfg = await loadStripeConfig(db);
    res.json({ settings: toStripeSettingsView(sessionSecret, cfg) });
  });

  app.put('/api/admin/stripe', requireAdmin, async (req, res) => {
    const db = await getDb();
    const sessionSecret = await resolveSessionSecret(db);
    const existing = await loadStripeConfig(db);
    const body =
      req.body && typeof req.body === 'object' ? (req.body as Record<string, unknown>) : {};
    const check = validateStripePayload(sessionSecret, body, existing);
    if (!check.valid || !check.config) {
      res.status(400).json({ error: check.error || 'Stripe設定が不正です。' });
      return;
    }

    const now = check.config.updatedAt || new Date().toISOString();
    await db.execute(
      `INSERT INTO admin_config (key, value, updated_at)
       VALUES (?, ?, ?)
       ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at`,
      ['stripe_config', JSON.stringify(check.config), now]
    );
    res.json({ settings: toStripeSettingsView(sessionSecret, check.config) });
  });

  app.post('/api/admin/stripe/test', requireAdmin, async (req, res) => {
    const db = await getDb();
    const sessionSecret = await resolveSessionSecret(db);
    const existing = await loadStripeConfig(db);
    const body =
      req.body && typeof req.body === 'object' ? (req.body as Record<string, unknown>) : {};
    const check = validateStripePayload(sessionSecret, body, existing);
    if (!check.valid || !check.config) {
      res.status(400).json({ error: check.error || 'Stripe設定が不正です。' });
      return;
    }

    const eff = resolveEffectiveStripeKeys(sessionSecret, check.config);
    if (!eff.secretKey) {
      res.status(400).json({ error: 'シークレットキーが設定されていません。' });
      return;
    }

    try {
      const result = await testStripeAccountConnection(eff.secretKey);
      if (!result.ok) {
        res.status(400).json({ error: result.error || 'Stripe アカウントに接続できませんでした。' });
        return;
      }
      res.json(result);
    } catch (err) {
      res.status(502).json({
        error: err instanceof Error ? err.message : 'Stripe API への接続に失敗しました。',
      });
    }
  });

  // Admin Survey CRUD routes
  app.get('/api/admin/surveys/check-slug', requireAdmin, async (req, res) => {
    const db = await getDb();
    const rawSlug = String(req.query.slug ?? '');
    const excludeId = String(req.query.excludeId ?? '');
    const fmt = validateSlugFormat(rawSlug);
    if (!fmt.valid) {
      res.json({ valid: false, available: false, normalized: fmt.normalized, reason: fmt.reason });
      return;
    }
    const existing = await db.queryOne<{ id: string }>(
      'SELECT id FROM surveys WHERE slug = ?',
      [fmt.normalized]
    );
    const available = !existing || (excludeId !== '' && existing.id === excludeId);
    res.json({
      valid: true,
      available,
      normalized: fmt.normalized,
      reason: available ? undefined : 'このパーマリンクは別のアンケートで既に使用されています。',
    });
  });

  app.get('/api/admin/surveys', requireAdmin, async (req, res) => {
    const db = await getDb();
    const caller = (req as express.Request & { adminUser: AuthenticatedAdmin }).adminUser;
    const rows = await db.queryAll<SurveyRow>(
      `SELECT s.*,
              (SELECT COUNT(*) FROM responses r WHERE r.survey_id = s.id) AS response_count,
              (SELECT COUNT(*) FROM survey_collaborators sc WHERE sc.survey_id = s.id) AS collaborator_count
       FROM surveys s
       ORDER BY s.updated_at DESC`
    );

    if (caller.role === 'owner') {
      res.json({
        surveys: rows.map((r) => ({
          ...mapSurveyRow(r),
          myCollaboratorRole: 'owner' as const,
          myPermissions: {
            canEdit: true,
            canViewResults: true,
            canManageShare: true,
            canDelete: true,
          },
        })),
      });
      return;
    }

    const memberships = await db.queryAll<{
      survey_id: string;
      role: string;
      permissions_json?: string | null;
    }>('SELECT survey_id, role, permissions_json FROM survey_collaborators WHERE user_id = ?', [
      caller.id,
    ]);
    const memberMap = new Map(
      memberships.map((m) => [
        m.survey_id,
        parseStoredCollaboratorPermissions(m.role, m.permissions_json),
      ])
    );

    const accessible = rows
      .filter((r) => memberMap.has(r.id) || Number(r.collaborator_count ?? 0) === 0)
      .map((r) => {
        const parsed = memberMap.get(r.id);
        if (!parsed) {
          return {
            ...mapSurveyRow(r),
            myCollaboratorRole: 'owner' as const,
            myPermissions: {
              canEdit: true,
              canViewResults: true,
              canManageShare: true,
              canDelete: true,
            },
          };
        }
        return {
          ...mapSurveyRow(r),
          myCollaboratorRole: parsed.role,
          myPermissions: {
            ...parsed.permissions,
            canDelete: parsed.role === 'owner',
          },
        };
      });

    res.json({ surveys: accessible });
  });

  app.get('/api/admin/surveys/:id', requireAdmin, async (req, res) => {
    const db = await getDb();
    const caller = (req as express.Request & { adminUser: AuthenticatedAdmin }).adminUser;
    const surveyId = String(req.params.id ?? '');
    const access = await canUserAccessSurvey(db, caller, surveyId);
    if (!access.allowed) {
      res.status(403).json({ error: 'このアンケートへのアクセス権限がありません。' });
      return;
    }

    const row = await db.queryOne<SurveyRow>(
      `SELECT s.*,
              (SELECT COUNT(*) FROM responses r WHERE r.survey_id = s.id) AS response_count,
              (SELECT COUNT(*) FROM survey_collaborators sc WHERE sc.survey_id = s.id) AS collaborator_count
       FROM surveys s
       WHERE s.id = ?`,
      [surveyId]
    );
    if (!row) {
      res.status(404).json({ error: 'アンケートが見つかりませんでした。' });
      return;
    }
    res.json({
      survey: {
        ...mapSurveyRow(row),
        myCollaboratorRole: access.collaboratorRole,
        myPermissions: access.permissions,
      },
    });
  });

  app.get('/api/admin/surveys/:id/collaborators', requireAdmin, async (req, res) => {
    const db = await getDb();
    const caller = (req as express.Request & { adminUser: AuthenticatedAdmin }).adminUser;
    const surveyId = String(req.params.id ?? '');
    const access = await canUserAccessSurvey(db, caller, surveyId);
    if (!access.allowed) {
      res.status(403).json({ error: 'このアンケートの共有情報にアクセスする権限がありません。' });
      return;
    }

    const surveyExists = await db.queryOne<{ id: string }>('SELECT id FROM surveys WHERE id = ?', [
      surveyId,
    ]);
    if (!surveyExists) {
      res.status(404).json({ error: 'アンケートが見つかりませんでした。' });
      return;
    }

    const collabRows = await db.queryAll<{
      id: string;
      survey_id: string;
      user_id: string;
      role: string;
      permissions_json: string | null;
      created_at: string;
      email: string;
      display_name: string;
      avatar_url: string | null;
    }>(
      `SELECT sc.id, sc.survey_id, sc.user_id, sc.role, sc.permissions_json, sc.created_at, u.email, u.display_name, u.avatar_url
       FROM survey_collaborators sc
       INNER JOIN admin_users u ON u.id = sc.user_id
       WHERE sc.survey_id = ?
       ORDER BY CASE WHEN sc.role = 'owner' THEN 0 ELSE 1 END, sc.created_at ASC`,
      [surveyId]
    );

    const collaborators: SurveyCollaboratorView[] = collabRows.map((c) => {
      const parsed = parseStoredCollaboratorPermissions(c.role, c.permissions_json);
      return {
        id: c.id,
        surveyId: c.survey_id,
        userId: c.user_id,
        email: c.email,
        displayName: c.display_name || c.email,
        avatarUrl: c.avatar_url ?? null,
        role: parsed.role,
        permissions: parsed.permissions,
        createdAt: c.created_at,
      };
    });

    const availableRows = await db.queryAll<{
      id: string;
      email: string;
      display_name: string;
      avatar_url: string | null;
      role: AdminUserRole;
    }>(
      'SELECT id, email, display_name, avatar_url, role FROM admin_users WHERE is_active = 1 ORDER BY email ASC'
    );

    res.json({
      collaborators,
      canManage: access.permissions.canManageShare,
      availableUsers: availableRows.map((u) => ({
        id: u.id,
        email: u.email,
        displayName: u.display_name || u.email,
        avatarUrl: u.avatar_url ?? null,
        role: u.role === 'owner' ? 'owner' : 'admin',
      })),
    });
  });

  app.post('/api/admin/surveys/:id/presence', requireAdmin, async (req, res) => {
    const db = await getDb();
    const caller = (req as express.Request & { adminUser: AuthenticatedAdmin }).adminUser;
    const surveyId = String(req.params.id ?? '');
    const access = await canUserAccessSurvey(db, caller, surveyId);
    if (!access.allowed) {
      res.status(403).json({ error: 'このアンケートへのアクセス権限がありません。' });
      return;
    }

    const clientId =
      typeof req.body?.clientId === 'string' && req.body.clientId.trim()
        ? req.body.clientId.trim().slice(0, 80)
        : `http_${caller.id}`;
    const focusedField =
      typeof req.body?.focusedField === 'string' && req.body.focusedField.trim()
        ? req.body.focusedField.trim().slice(0, 120)
        : null;
    const nowIso = new Date().toISOString();
    const cutoffIso = new Date(Date.now() - 25_000).toISOString();
    const color = pickPresenceColor(caller.id || caller.email);

    await db.execute(
      `INSERT INTO survey_presence (survey_id, client_id, user_id, email, display_name, avatar_url, color, focused_field, last_seen_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
       ON CONFLICT (survey_id, client_id) DO UPDATE SET
         user_id = excluded.user_id,
         email = excluded.email,
         display_name = excluded.display_name,
         avatar_url = excluded.avatar_url,
         color = excluded.color,
         focused_field = excluded.focused_field,
         last_seen_at = excluded.last_seen_at`,
      [
        surveyId,
        clientId,
        caller.id,
        caller.email,
        caller.displayName || caller.email,
        caller.avatarUrl ?? null,
        color,
        focusedField,
        nowIso,
      ]
    );

    await db.execute('DELETE FROM survey_presence WHERE survey_id = ? AND last_seen_at < ?', [
      surveyId,
      cutoffIso,
    ]);

    const rows = await db.queryAll<{
      client_id: string;
      user_id: string;
      email: string;
      display_name: string;
      avatar_url: string | null;
      color: string;
      focused_field: string | null;
    }>(
      `SELECT p.client_id, p.user_id, p.email, p.display_name,
              COALESCE(u.avatar_url, p.avatar_url) AS avatar_url,
              p.color, p.focused_field
       FROM survey_presence p
       LEFT JOIN admin_users u ON u.id = p.user_id
       WHERE p.survey_id = ? AND p.last_seen_at >= ?
       ORDER BY p.last_seen_at DESC`,
      [surveyId, cutoffIso]
    );

    const presence: CollaboratorPresence[] = rows.map((r) => ({
      clientId: r.client_id,
      userId: r.user_id,
      email: r.email,
      displayName: r.display_name || r.email,
      avatarUrl: r.avatar_url ?? null,
      color: r.color,
      focusedField: r.focused_field ?? null,
    }));

    res.json({ presence });
  });

  app.delete('/api/admin/surveys/:id/presence', requireAdmin, async (req, res) => {
    const db = await getDb();
    const caller = (req as express.Request & { adminUser: AuthenticatedAdmin }).adminUser;
    const surveyId = String(req.params.id ?? '');
    const clientId =
      typeof req.query.clientId === 'string' && req.query.clientId.trim()
        ? req.query.clientId.trim().slice(0, 80)
        : `http_${caller.id}`;

    await db.execute(
      'DELETE FROM survey_presence WHERE survey_id = ? AND client_id = ? AND user_id = ?',
      [surveyId, clientId, caller.id]
    );
    res.json({ ok: true });
  });

  app.post('/api/admin/surveys/:id/collaborators', requireAdmin, async (req, res) => {
    const db = await getDb();
    const caller = (req as express.Request & { adminUser: AuthenticatedAdmin }).adminUser;
    const surveyId = String(req.params.id ?? '');
    const access = await canUserAccessSurvey(db, caller, surveyId);
    if (!access.allowed || !access.permissions.canManageShare) {
      res.status(403).json({ error: 'このアンケートに共有メンバーを追加する権限がありません。' });
      return;
    }

    const surveyRow = await db.queryOne<SurveyRow>('SELECT * FROM surveys WHERE id = ?', [
      surveyId,
    ]);
    if (!surveyRow) {
      res.status(404).json({ error: 'アンケートが見つかりませんでした。' });
      return;
    }

    const targetEmail =
      typeof req.body?.email === 'string' ? req.body.email.trim().toLowerCase() : '';
    const targetUserId = typeof req.body?.userId === 'string' ? req.body.userId.trim() : '';
    const perms = sanitizeCollaboratorPermissions(req.body?.permissions, 'editor');
    const resolvedRole = resolveRoleFromPermissions('editor', perms);

    let targetUser: AdminUserRow | undefined;
    if (targetUserId) {
      targetUser = await db.queryOne<AdminUserRow>(
        'SELECT * FROM admin_users WHERE id = ? AND is_active = 1',
        [targetUserId]
      );
    } else if (targetEmail) {
      if (!STRICT_EMAIL_RE.test(targetEmail)) {
        res.status(400).json({ error: '有効なメールアドレス（name@example.com）を入力してください。' });
        return;
      }
      targetUser = await db.queryOne<AdminUserRow>(
        'SELECT * FROM admin_users WHERE email = ? AND is_active = 1',
        [targetEmail]
      );
    } else {
      res.status(400).json({ error: '共有するアカウントを指定してください。' });
      return;
    }

    if (!targetUser) {
      res.status(404).json({
        error:
          '指定された有効な管理ユーザーが見つかりません。先に「ユーザー管理」からアカウントを登録してください。',
      });
      return;
    }

    const existingCollab = await db.queryOne<{ id: string }>(
      'SELECT id FROM survey_collaborators WHERE survey_id = ? AND user_id = ?',
      [surveyId, targetUser.id]
    );
    if (existingCollab) {
      res.status(409).json({ error: 'このユーザーは既に共有メンバーに追加されています。' });
      return;
    }

    const now = new Date().toISOString();
    if (caller.id !== 'legacy-env' && caller.id !== 'cf-access' && caller.id !== targetUser.id) {
      const existingCountRow = await db.queryOne<{ count: number | string }>(
        'SELECT COUNT(*) AS count FROM survey_collaborators WHERE survey_id = ?',
        [surveyId]
      );
      if (Number(existingCountRow?.count ?? 0) === 0) {
        await db.execute(
          `INSERT INTO survey_collaborators (id, survey_id, user_id, role, permissions_json, invited_by_user_id, created_at)
           VALUES (?, ?, ?, ?, ?, ?, ?)
           ON CONFLICT (survey_id, user_id) DO NOTHING`,
          [
            crypto.randomUUID(),
            surveyId,
            caller.id,
            'owner',
            JSON.stringify({ canEdit: true, canViewResults: true, canManageShare: true }),
            caller.id,
            now,
          ]
        );
      }
    }

    const collabId = crypto.randomUUID();
    await db.execute(
      `INSERT INTO survey_collaborators (id, survey_id, user_id, role, permissions_json, invited_by_user_id, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?)`,
      [collabId, surveyId, targetUser.id, 'editor', JSON.stringify(perms), caller.id, now]
    );

    const origin = await resolvePublicOriginWithTunnel(db, req, true);
    const editorUrl = perms.canEdit
      ? `${origin}/admin/surveys/${surveyRow.id}/edit`
      : `${origin}/admin/surveys/${surveyRow.id}/results`;
    const mailResult = await dispatchShareNotificationEmail(db, {
      recipientEmail: targetUser.email,
      surveyTitle: surveyRow.title,
      surveySlug: surveyRow.slug,
      inviterName: caller.displayName,
      inviterEmail: caller.email,
      editorUrl,
      publicOrigin: origin,
      roleLabel: formatCollaboratorRoleLabel(resolvedRole, perms),
      permissionDetails: listPermissionLabels(perms),
      ctaLabel: perms.canEdit ? '編集画面を開く' : '集計結果を開く',
    });

    broadcastCollaboratorsUpdated(surveyId);

    const view: SurveyCollaboratorView = {
      id: collabId,
      surveyId,
      userId: targetUser.id,
      email: targetUser.email,
      displayName: targetUser.display_name || targetUser.email,
      avatarUrl: targetUser.avatar_url ?? null,
      role: resolvedRole,
      permissions: perms,
      createdAt: now,
    };

    res.status(201).json({
      collaborator: view,
      emailSent: mailResult.emailSent,
      emailNote: mailResult.emailNote,
    });
  });

  app.put('/api/admin/surveys/:id/collaborators/sync', requireAdmin, async (req, res) => {
    const db = await getDb();
    const caller = (req as express.Request & { adminUser: AuthenticatedAdmin }).adminUser;
    const surveyId = String(req.params.id ?? '');
    const access = await canUserAccessSurvey(db, caller, surveyId);
    if (!access.allowed || !access.permissions.canManageShare) {
      res.status(403).json({ error: 'このアンケートの共有設定を変更する権限がありません。' });
      return;
    }

    const surveyRow = await db.queryOne<SurveyRow>('SELECT * FROM surveys WHERE id = ?', [
      surveyId,
    ]);
    if (!surveyRow) {
      res.status(404).json({ error: 'アンケートが見つかりませんでした。' });
      return;
    }

    const rawAdditions = Array.isArray(req.body?.additions) ? req.body.additions : [];
    const rawUpdates = Array.isArray(req.body?.updates) ? req.body.updates : [];
    const rawRemovals: unknown[] = Array.isArray(req.body?.removals) ? req.body.removals : [];

    const existingRows = await db.queryAll<{
      id: string;
      user_id: string;
      role: string;
      permissions_json: string | null;
    }>('SELECT id, user_id, role, permissions_json FROM survey_collaborators WHERE survey_id = ?', [
      surveyId,
    ]);
    const existingByUserId = new Map(existingRows.map((r) => [r.user_id, r]));

    const resolvedAdditions: {
      user: AdminUserRow;
      permissions: SurveyCollaboratorPermissions;
      role: ReturnType<typeof resolveRoleFromPermissions>;
    }[] = [];
    const seenAddUserIds = new Set<string>();

    for (const rawAdd of rawAdditions) {
      if (!rawAdd || typeof rawAdd !== 'object') continue;
      const obj = rawAdd as { userId?: unknown; email?: unknown; permissions?: unknown };
      const uid = typeof obj.userId === 'string' ? obj.userId.trim() : '';
      const email = typeof obj.email === 'string' ? obj.email.trim().toLowerCase() : '';
      let targetUser: AdminUserRow | undefined;
      if (uid) {
        targetUser = await db.queryOne<AdminUserRow>(
          'SELECT * FROM admin_users WHERE id = ? AND is_active = 1',
          [uid]
        );
      } else if (email) {
        if (!STRICT_EMAIL_RE.test(email)) {
          res.status(400).json({ error: `メールアドレスの形式が不正です: ${email}` });
          return;
        }
        targetUser = await db.queryOne<AdminUserRow>(
          'SELECT * FROM admin_users WHERE email = ? AND is_active = 1',
          [email]
        );
      }
      if (!targetUser) {
        res.status(404).json({
          error: '追加対象の有効な管理ユーザーが見つかりませんでした。',
        });
        return;
      }
      if (existingByUserId.has(targetUser.id) || seenAddUserIds.has(targetUser.id)) {
        continue;
      }
      seenAddUserIds.add(targetUser.id);
      const permissions = sanitizeCollaboratorPermissions(obj.permissions, 'editor');
      const role = resolveRoleFromPermissions('editor', permissions);
      resolvedAdditions.push({ user: targetUser, permissions, role });
    }

    const removalIds = new Set<string>(
      rawRemovals.filter((v): v is string => typeof v === 'string' && v.trim().length > 0)
    );
    for (const remUserId of removalIds) {
      const existing = existingByUserId.get(remUserId);
      if (!existing) continue;
      if (existing.role === 'owner' && (!access.isSurveyOwner || remUserId === caller.id)) {
        res.status(403).json({ error: 'オーナーを共有から解除することはできません。' });
        return;
      }
    }

    const resolvedUpdates: {
      userId: string;
      permissions: SurveyCollaboratorPermissions;
    }[] = [];
    for (const rawUpd of rawUpdates) {
      if (!rawUpd || typeof rawUpd !== 'object') continue;
      const obj = rawUpd as { userId?: unknown; permissions?: unknown };
      const uid = typeof obj.userId === 'string' ? obj.userId.trim() : '';
      if (!uid || removalIds.has(uid)) continue;
      const existing = existingByUserId.get(uid);
      if (!existing) continue;
      if (existing.role === 'owner') {
        res.status(403).json({ error: 'オーナー自身の権限は変更できません。' });
        return;
      }
      const permissions = sanitizeCollaboratorPermissions(obj.permissions, 'editor');
      resolvedUpdates.push({ userId: uid, permissions });
    }

    const now = new Date().toISOString();
    let changed = false;

    if (
      existingRows.length === 0 &&
      resolvedAdditions.length > 0 &&
      caller.id !== 'legacy-env' &&
      caller.id !== 'cf-access' &&
      !resolvedAdditions.some((a) => a.user.id === caller.id)
    ) {
      await db.execute(
        `INSERT INTO survey_collaborators (id, survey_id, user_id, role, permissions_json, invited_by_user_id, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?)
         ON CONFLICT (survey_id, user_id) DO NOTHING`,
        [
          crypto.randomUUID(),
          surveyId,
          caller.id,
          'owner',
          JSON.stringify({ canEdit: true, canViewResults: true, canManageShare: true }),
          caller.id,
          now,
        ]
      );
      changed = true;
    }

    for (const remUserId of removalIds) {
      const info = await db.execute(
        'DELETE FROM survey_collaborators WHERE survey_id = ? AND user_id = ?',
        [surveyId, remUserId]
      );
      if (info.changes) changed = true;
    }

    for (const upd of resolvedUpdates) {
      const info = await db.execute(
        'UPDATE survey_collaborators SET permissions_json = ? WHERE survey_id = ? AND user_id = ?',
        [JSON.stringify(upd.permissions), surveyId, upd.userId]
      );
      if (info.changes) changed = true;
    }

    for (const add of resolvedAdditions) {
      await db.execute(
        `INSERT INTO survey_collaborators (id, survey_id, user_id, role, permissions_json, invited_by_user_id, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?)
         ON CONFLICT (survey_id, user_id) DO UPDATE SET permissions_json = excluded.permissions_json`,
        [
          crypto.randomUUID(),
          surveyId,
          add.user.id,
          'editor',
          JSON.stringify(add.permissions),
          caller.id,
          now,
        ]
      );
      changed = true;
    }

    const origin = await resolvePublicOriginWithTunnel(db, req, true);
    let emailsSent = 0;
    const emailNotes: string[] = [];

    for (const add of resolvedAdditions) {
      const editorUrl = add.permissions.canEdit
        ? `${origin}/admin/surveys/${surveyRow.id}/edit`
        : `${origin}/admin/surveys/${surveyRow.id}/results`;
      const mailResult = await dispatchShareNotificationEmail(db, {
        recipientEmail: add.user.email,
        surveyTitle: surveyRow.title,
        surveySlug: surveyRow.slug,
        inviterName: caller.displayName,
        inviterEmail: caller.email,
        editorUrl,
        publicOrigin: origin,
        roleLabel: formatCollaboratorRoleLabel(add.role, add.permissions),
        permissionDetails: listPermissionLabels(add.permissions),
        ctaLabel: add.permissions.canEdit ? '編集画面を開く' : '集計結果を開く',
      });
      if (mailResult.emailSent) {
        emailsSent++;
      } else if (mailResult.emailNote && !emailNotes.includes(mailResult.emailNote)) {
        emailNotes.push(mailResult.emailNote);
      }
    }

    if (changed) {
      broadcastCollaboratorsUpdated(surveyId);
    }

    const refreshedRows = await db.queryAll<{
      id: string;
      survey_id: string;
      user_id: string;
      role: string;
      permissions_json: string | null;
      created_at: string;
      email: string;
      display_name: string;
      avatar_url: string | null;
    }>(
      `SELECT sc.id, sc.survey_id, sc.user_id, sc.role, sc.permissions_json, sc.created_at, u.email, u.display_name, u.avatar_url
       FROM survey_collaborators sc
       INNER JOIN admin_users u ON u.id = sc.user_id
       WHERE sc.survey_id = ?
       ORDER BY CASE WHEN sc.role = 'owner' THEN 0 ELSE 1 END, sc.created_at ASC`,
      [surveyId]
    );

    const collaborators: SurveyCollaboratorView[] = refreshedRows.map((c) => {
      const parsed = parseStoredCollaboratorPermissions(c.role, c.permissions_json);
      return {
        id: c.id,
        surveyId: c.survey_id,
        userId: c.user_id,
        email: c.email,
        displayName: c.display_name || c.email,
        avatarUrl: c.avatar_url ?? null,
        role: parsed.role,
        permissions: parsed.permissions,
        createdAt: c.created_at,
      };
    });

    const availableRows = await db.queryAll<{
      id: string;
      email: string;
      display_name: string;
      avatar_url: string | null;
      role: AdminUserRole;
    }>(
      'SELECT id, email, display_name, avatar_url, role FROM admin_users WHERE is_active = 1 ORDER BY email ASC'
    );

    res.json({
      collaborators,
      canManage: access.permissions.canManageShare,
      availableUsers: availableRows.map((u) => ({
        id: u.id,
        email: u.email,
        displayName: u.display_name || u.email,
        avatarUrl: u.avatar_url ?? null,
        role: u.role === 'owner' ? 'owner' : 'admin',
      })),
      emailsSent,
      emailNotes,
    });
  });

  app.patch('/api/admin/surveys/:id/collaborators/:userId', requireAdmin, async (req, res) => {
    const db = await getDb();
    const caller = (req as express.Request & { adminUser: AuthenticatedAdmin }).adminUser;
    const surveyId = String(req.params.id ?? '');
    const targetUserId = String(req.params.userId ?? '');

    const access = await canUserAccessSurvey(db, caller, surveyId);
    if (!access.allowed || !access.permissions.canManageShare) {
      res.status(403).json({ error: '共有メンバーの権限を変更する権限がありません。' });
      return;
    }

    const target = await db.queryOne<{ id: string; role: string }>(
      'SELECT id, role FROM survey_collaborators WHERE survey_id = ? AND user_id = ?',
      [surveyId, targetUserId]
    );
    if (!target) {
      res.status(404).json({ error: '対象の共有メンバーが見つかりませんでした。' });
      return;
    }
    if (target.role === 'owner') {
      res.status(403).json({ error: 'オーナー自身の権限は変更できません。' });
      return;
    }

    const permissions = sanitizeCollaboratorPermissions(req.body?.permissions, 'editor');
    await db.execute(
      'UPDATE survey_collaborators SET permissions_json = ? WHERE survey_id = ? AND user_id = ?',
      [JSON.stringify(permissions), surveyId, targetUserId]
    );
    broadcastCollaboratorsUpdated(surveyId);
    res.json({
      role: resolveRoleFromPermissions(target.role, permissions),
      permissions,
    });
  });

  app.delete('/api/admin/surveys/:id/collaborators/:userId', requireAdmin, async (req, res) => {
    const db = await getDb();
    const caller = (req as express.Request & { adminUser: AuthenticatedAdmin }).adminUser;
    const surveyId = String(req.params.id ?? '');
    const targetUserId = String(req.params.userId ?? '');

    const access = await canUserAccessSurvey(db, caller, surveyId);
    if (!access.allowed || !access.permissions.canManageShare) {
      res.status(403).json({ error: '共有メンバーを削除する権限がありません。' });
      return;
    }

    const target = await db.queryOne<{ id: string; role: string }>(
      'SELECT id, role FROM survey_collaborators WHERE survey_id = ? AND user_id = ?',
      [surveyId, targetUserId]
    );
    if (!target) {
      res.status(404).json({ error: '対象の共有メンバーが見つかりませんでした。' });
      return;
    }
    if (target.role === 'owner' && (!access.isSurveyOwner || targetUserId === caller.id)) {
      res.status(400).json({ error: 'オーナー自身を共有から外すことはできません。' });
      return;
    }

    await db.execute('DELETE FROM survey_collaborators WHERE survey_id = ? AND user_id = ?', [
      surveyId,
      targetUserId,
    ]);
    broadcastCollaboratorsUpdated(surveyId);
    res.json({ deleted: true });
  });

  app.post('/api/admin/surveys/:id/reference-files/init', requireAdmin, async (req, res) => {
    const db = await getDb();
    const caller = (req as express.Request & { adminUser: AuthenticatedAdmin }).adminUser;
    const surveyId = String(req.params.id ?? '');
    const access = await canUserAccessSurvey(db, caller, surveyId);
    if (!access.allowed || !access.permissions.canEdit) {
      res.status(403).json({ error: 'このフォームに書類をアップロードする権限がありません。' });
      return;
    }

    const fileNameRaw = typeof req.body?.fileName === 'string' ? req.body.fileName.trim() : '';
    if (!fileNameRaw) {
      res.status(400).json({ error: 'ファイル名が指定されていません。' });
      return;
    }
    const fileName = sanitizeHeaderLine(fileNameRaw).slice(0, 160) || 'document';
    const mimeType =
      typeof req.body?.mimeType === 'string' && req.body.mimeType.trim()
        ? sanitizeHeaderLine(req.body.mimeType.trim()).slice(0, 120)
        : 'application/octet-stream';
    const fileSize = Number(req.body?.fileSize);
    const maxBytes = 25 * 1024 * 1024;
    if (!Number.isInteger(fileSize) || fileSize < 0) {
      res.status(400).json({ error: 'ファイルサイズが不正です。' });
      return;
    }
    if (fileSize > maxBytes) {
      res.status(400).json({ error: `ファイル「${fileName}」が上限サイズ（25MB）を超えています。` });
      return;
    }

    const fileId = crypto.randomUUID();
    const totalChunks = fileSize === 0 ? 1 : Math.ceil(fileSize / UPLOAD_CHUNK_SIZE);
    const now = new Date().toISOString();
    await db.execute(
      `INSERT INTO uploaded_files (id, survey_id, question_id, file_name, mime_type, file_size, total_chunks, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
      [fileId, surveyId, '__reference__', fileName, mimeType, fileSize, totalChunks, now]
    );

    res.status(201).json({
      fileId,
      chunkSize: UPLOAD_CHUNK_SIZE,
      totalChunks,
      uploadedAt: now,
    });
  });

  app.post('/api/admin/surveys/:id/reference-files/:fileId/chunk', requireAdmin, async (req, res) => {
    const db = await getDb();
    const caller = (req as express.Request & { adminUser: AuthenticatedAdmin }).adminUser;
    const surveyId = String(req.params.id ?? '');
    const fileId = String(req.params.fileId ?? '').trim();
    const access = await canUserAccessSurvey(db, caller, surveyId);
    if (!access.allowed || !access.permissions.canEdit) {
      res.status(403).json({ error: 'このフォームに書類をアップロードする権限がありません。' });
      return;
    }

    const fileRow = await db.queryOne<{ id: string; total_chunks: number | string; file_size: number | string }>(
      `SELECT id, total_chunks, file_size FROM uploaded_files
       WHERE id = ? AND survey_id = ? AND question_id = '__reference__'`,
      [fileId, surveyId]
    );
    if (!fileRow) {
      res.status(404).json({ error: '参照書類アップロードセッションが見つかりません。' });
      return;
    }

    const chunkIndex = Number(req.body?.chunkIndex);
    const totalChunks = Number(fileRow.total_chunks);
    if (!Number.isInteger(chunkIndex) || chunkIndex < 0 || chunkIndex >= totalChunks) {
      res.status(400).json({ error: 'チャンク番号が不正です。' });
      return;
    }

    const dataBase64Raw = typeof req.body?.dataBase64 === 'string' ? req.body.dataBase64.trim() : '';
    const cleanBase64 = dataBase64Raw.replace(/\s+/g, '');
    if (Number(fileRow.file_size) > 0 && cleanBase64.length === 0) {
      res.status(400).json({ error: 'チャンクデータが空です。' });
      return;
    }
    if (cleanBase64.length > 2_300_000 || (cleanBase64.length > 0 && !/^[A-Za-z0-9+/=]+$/.test(cleanBase64))) {
      res.status(400).json({ error: 'チャンクデータの形式が不正です。' });
      return;
    }

    await db.execute(
      `INSERT INTO uploaded_file_chunks (file_id, chunk_index, data_base64)
       VALUES (?, ?, ?)
       ON CONFLICT (file_id, chunk_index) DO UPDATE SET data_base64 = excluded.data_base64`,
      [fileId, chunkIndex, cleanBase64]
    );
    res.json({ ok: true, chunkIndex });
  });

  app.get('/api/admin/surveys/:id/reference-files/:fileId', requireAdmin, async (req, res) => {
    const db = await getDb();
    const caller = (req as express.Request & { adminUser: AuthenticatedAdmin }).adminUser;
    const surveyId = String(req.params.id ?? '');
    const fileId = String(req.params.fileId ?? '').trim();
    const access = await canUserAccessSurvey(db, caller, surveyId);
    if (!access.allowed || (!access.permissions.canEdit && !access.permissions.canViewResults)) {
      res.status(403).json({ error: 'この参照書類にアクセスする権限がありません。' });
      return;
    }

    const [surveyRow, loaded, stripeCfg] = await Promise.all([
      db.queryOne<SurveyRow>('SELECT * FROM surveys WHERE id = ?', [surveyId]),
      loadUploadedFileBuffer(db, fileId, surveyId),
      loadStripeConfig(db),
    ]);
    if (!surveyRow || !loaded) {
      res.status(404).json({ error: '参照書類が見つかりませんでした。' });
      return;
    }

    const mappedSurvey = mapSurveyRow(surveyRow);
    const liveSurvey = resolveLiveSurvey(surveyRow);
    const refMeta: SurveyReferenceFile = (mappedSurvey.referenceFiles ?? []).find(
      (rf) => rf.id === fileId
    ) ??
      (liveSurvey.referenceFiles ?? []).find((rf) => rf.id === fileId) ?? {
        id: fileId,
        fileName: loaded.fileName,
        mimeType: loaded.mimeType,
        fileSize: loaded.fileSize,
        stampSeal: false,
        sealPosition: 'last-page-bottom-right',
        attachToEmail: true,
        uploadedAt: '',
      };

    const rawOnly = req.query.raw === '1';
    const outBuffer = rawOnly
      ? loaded.buffer
      : await prepareReferenceFileBytes(loaded.buffer, refMeta, stripeCfg.issuer);
    const mime = refMeta.mimeType || loaded.mimeType || 'application/octet-stream';
    const isPdf = isPdfMimeOrName(mime, refMeta.fileName);
    const isSafeInlineRaster = /^image\/(png|jpeg|jpg|gif|webp)$/i.test(mime);
    const encodedName = encodeURIComponent(refMeta.fileName || loaded.fileName);
    const asciiFallback =
      (refMeta.fileName || loaded.fileName).replace(/[^\x20-\x7e]/g, '_').replace(/["\\]/g, '_') ||
      'document';

    res.setHeader('Content-Type', isPdf ? 'application/pdf' : mime);
    res.setHeader(
      'Content-Disposition',
      `${isPdf || isSafeInlineRaster ? 'inline' : 'attachment'}; filename="${asciiFallback}"; filename*=UTF-8''${encodedName}`
    );
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Cache-Control', 'private, no-store');
    res.send(outBuffer);
  });

  app.get(
    '/api/admin/surveys/:id/responses/:responseId/signed-files/:fileId',
    requireAdmin,
    async (req, res) => {
      const db = await getDb();
      const caller = (req as express.Request & { adminUser: AuthenticatedAdmin }).adminUser;
      const surveyId = String(req.params.id ?? '');
      const responseId = String(req.params.responseId ?? '').trim();
      const fileId = String(req.params.fileId ?? '').trim();
      const access = await canUserAccessSurvey(db, caller, surveyId);
      if (!access.allowed || !access.permissions.canViewResults) {
        res.status(403).json({ error: 'この署名済み書類を閲覧する権限がありません。' });
        return;
      }

      const [surveyRow, responseRow, loaded, stripeCfg] = await Promise.all([
        db.queryOne<SurveyRow>('SELECT * FROM surveys WHERE id = ?', [surveyId]),
        db.queryOne<ResponseRow>('SELECT * FROM responses WHERE id = ? AND survey_id = ?', [
          responseId,
          surveyId,
        ]),
        loadUploadedFileBuffer(db, fileId, surveyId),
        loadStripeConfig(db),
      ]);
      if (!surveyRow || !responseRow || !loaded) {
        res.status(404).json({ error: '署名済み書類が見つかりませんでした。' });
        return;
      }

      const mappedSurvey = mapSurveyRow(surveyRow);
      const liveSurvey = resolveLiveSurvey(surveyRow);
      const refMeta: SurveyReferenceFile = (mappedSurvey.referenceFiles ?? []).find(
        (rf) => rf.id === fileId
      ) ??
        (liveSurvey.referenceFiles ?? []).find((rf) => rf.id === fileId) ?? {
          id: fileId,
          fileName: loaded.fileName,
          mimeType: loaded.mimeType,
          fileSize: loaded.fileSize,
          stampSeal: false,
          sealPosition: 'last-page-bottom-right',
          attachToEmail: true,
          uploadedAt: '',
        };

      const mappedResp = mapResponseRow(responseRow);
      const signedDoc = mappedResp.signedDocuments?.find((d) => d.fileId === fileId);
      const outBuffer = await prepareReferenceFileBytes(loaded.buffer, refMeta, stripeCfg.issuer, {
        respondentSignatures: signedDoc?.signatures,
        qrValue: responseId,
      });
      const mime = refMeta.mimeType || loaded.mimeType || 'application/octet-stream';
      const isPdf = isPdfMimeOrName(mime, refMeta.fileName);
      const encodedName = encodeURIComponent(refMeta.fileName || loaded.fileName);
      const asciiFallback =
        (refMeta.fileName || loaded.fileName).replace(/[^\x20-\x7e]/g, '_').replace(/["\\]/g, '_') ||
        'signed-document';

      res.setHeader('Content-Type', isPdf ? 'application/pdf' : mime);
      res.setHeader(
        'Content-Disposition',
        `${req.query.download === '1' ? 'attachment' : 'inline'}; filename="${asciiFallback}"; filename*=UTF-8''${encodedName}`
      );
      res.setHeader('X-Content-Type-Options', 'nosniff');
      res.setHeader('Cache-Control', 'private, no-store');
      res.send(outBuffer);
    }
  );

  app.post('/api/admin/surveys', requireAdmin, async (req, res) => {
    const db = await getDb();
    const caller = (req as express.Request & { adminUser: AuthenticatedAdmin }).adminUser;
    const title = typeof req.body?.title === 'string' ? req.body.title.trim() : '';
    if (!title) {
      res.status(400).json({ error: 'アンケートタイトルを入力してください。' });
      return;
    }
    const description = typeof req.body?.description === 'string' ? req.body.description.trim() : '';
    const formMode: SurveyFormMode =
      req.body?.formMode === 'payment_only' ? 'payment_only' : 'survey';
    const themeColor = normalizeSurveyThemeColor(req.body?.themeColor);
    const status: SurveyStatus =
      req.body?.status === 'published' || req.body?.status === 'closed' || req.body?.status === 'draft'
        ? req.body.status
        : 'published';

    let closesAt: string | null = null;
    if (typeof req.body?.closesAt === 'string' && req.body.closesAt.trim()) {
      const parsedClose = new Date(req.body.closesAt);
      if (Number.isNaN(parsedClose.getTime())) {
        res.status(400).json({ error: '回答締め切り日時の形式が正しくありません。' });
        return;
      }
      closesAt = parsedClose.toISOString();
    }

    const sections = validateSurveySections(req.body?.sections);
    const qCheck = validateSurveyQuestions(req.body?.questions, sections);
    if (!qCheck.valid) {
      res.status(400).json({ error: qCheck.error });
      return;
    }
    const refCheck = validateSurveyReferenceFiles(req.body?.referenceFiles);
    if (!refCheck.valid) {
      res.status(400).json({ error: refCheck.error });
      return;
    }
    const notifCheck = validateSurveyNotification(req.body?.notification);
    if (!notifCheck.valid) {
      res.status(400).json({ error: notifCheck.error });
      return;
    }
    const paymentCheck = validateSurveyPayment(req.body?.payment);
    if (!paymentCheck.valid) {
      res.status(400).json({ error: paymentCheck.error });
      return;
    }
    const securityCheck = validateSurveySecurity(req.body?.security);

    const requestedSlug = typeof req.body?.slug === 'string' ? req.body.slug : '';
    let finalSlug = '';
    if (requestedSlug.trim()) {
      const fmt = validateSlugFormat(requestedSlug);
      if (!fmt.valid) {
        res.status(400).json({ error: fmt.reason });
        return;
      }
      const dup = await db.queryOne<{ id: string }>(
        'SELECT id FROM surveys WHERE slug = ?',
        [fmt.normalized]
      );
      if (dup) {
        res.status(409).json({ error: 'このパーマリンクは既に使用されています。' });
        return;
      }
      finalSlug = fmt.normalized;
    } else {
      finalSlug = await allocateUniqueSlug(db);
    }

    const id = crypto.randomUUID();
    const now = new Date().toISOString();
    const explicitPublish =
      typeof req.body?.publish === 'boolean' ? req.body.publish : status !== 'draft';
    const liveStatus: SurveyStatus =
      explicitPublish && status === 'draft' ? 'published' : status;
    const initialPublishedSnapshot: PublishedSurveySnapshot | null = explicitPublish
      ? {
          slug: finalSlug,
          title,
          description,
          formMode,
          ...(themeColor ? { themeColor } : {}),
          sections,
          questions: qCheck.sanitized,
          ...(refCheck.referenceFiles.length > 0 ? { referenceFiles: refCheck.referenceFiles } : {}),
          notification: notifCheck.notification,
          payment: paymentCheck.payment,
          security: securityCheck.security,
          status: liveStatus,
          closesAt,
          publishedAt: now,
        }
      : null;

    try {
      await db.execute(
        `INSERT INTO surveys (id, slug, title, description, questions_json, status, closes_at, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        [
          id,
          finalSlug,
          title,
          description,
          serializeSurveyPayload(
            qCheck.sanitized,
            sections,
            notifCheck.notification,
            initialPublishedSnapshot,
            undefined,
            paymentCheck.payment,
            securityCheck.security,
            formMode,
            refCheck.referenceFiles,
            themeColor
          ),
          explicitPublish ? liveStatus : status,
          closesAt,
          now,
          now,
        ]
      );

      if (caller.id !== 'legacy-env' && caller.id !== 'cf-access') {
        await db.execute(
          `INSERT INTO survey_collaborators (id, survey_id, user_id, role, invited_by_user_id, created_at)
           VALUES (?, ?, ?, ?, ?, ?)
           ON CONFLICT (survey_id, user_id) DO NOTHING`,
          [crypto.randomUUID(), id, caller.id, 'owner', caller.id, now]
        );
      }

      const created = await db.queryOne<SurveyRow>(
        `SELECT s.*, 0 AS response_count FROM surveys s WHERE s.id = ?`,
        [id]
      );
      res.status(201).json({ survey: mapSurveyRow(created!) });
    } catch (err) {
      const message = err instanceof Error ? err.message : '';
      if (message.includes('UNIQUE') || message.includes('unique constraint')) {
        res.status(409).json({ error: 'このパーマリンクは既に使用されています。' });
        return;
      }
      console.error('Failed to create survey:', err);
      res.status(500).json({ error: 'データベースへの保存に失敗しました。' });
    }
  });

  app.put('/api/admin/surveys/:id', requireAdmin, async (req, res) => {
    const db = await getDb();
    const caller = (req as express.Request & { adminUser: AuthenticatedAdmin }).adminUser;
    const surveyId = String(req.params.id ?? '');
    const access = await canUserAccessSurvey(db, caller, surveyId);
    if (!access.allowed || !access.permissions.canEdit) {
      res.status(403).json({ error: 'このアンケートを編集する権限がありません。' });
      return;
    }

    const existing = await db.queryOne<SurveyRow>('SELECT * FROM surveys WHERE id = ?', [surveyId]);
    if (!existing) {
      res.status(404).json({ error: 'アンケートが見つかりませんでした。' });
      return;
    }
    const existingPayload = deserializeSurveyPayload(existing.questions_json);
    const shouldPublish = req.body?.publish === true;

    const title = typeof req.body?.title === 'string' ? req.body.title.trim() : '';
    if (!title) {
      res.status(400).json({ error: 'アンケートタイトルを入力してください。' });
      return;
    }
    const description = typeof req.body?.description === 'string' ? req.body.description.trim() : '';
    const formMode: SurveyFormMode =
      req.body?.formMode === 'payment_only'
        ? 'payment_only'
        : req.body?.formMode === 'survey'
          ? 'survey'
          : existingPayload.formMode;
    const themeColor =
      req.body?.themeColor !== undefined
        ? normalizeSurveyThemeColor(req.body.themeColor)
        : existingPayload.themeColor;
    let status: SurveyStatus =
      req.body?.status === 'published' || req.body?.status === 'closed' || req.body?.status === 'draft'
        ? req.body.status
        : existing.status;

    let closesAt: string | null = null;
    if (typeof req.body?.closesAt === 'string' && req.body.closesAt.trim()) {
      const parsedClose = new Date(req.body.closesAt);
      if (Number.isNaN(parsedClose.getTime())) {
        res.status(400).json({ error: '回答締め切り日時の形式が正しくありません。' });
        return;
      }
      closesAt = parsedClose.toISOString();
    }

    const sections = validateSurveySections(req.body?.sections);
    const qCheck = validateSurveyQuestions(req.body?.questions, sections);
    if (!qCheck.valid) {
      res.status(400).json({ error: qCheck.error });
      return;
    }
    const refCheck = validateSurveyReferenceFiles(
      req.body?.referenceFiles !== undefined ? req.body.referenceFiles : existingPayload.referenceFiles
    );
    if (!refCheck.valid) {
      res.status(400).json({ error: refCheck.error });
      return;
    }
    const notifCheck = validateSurveyNotification(req.body?.notification);
    if (!notifCheck.valid) {
      res.status(400).json({ error: notifCheck.error });
      return;
    }
    const paymentCheck = validateSurveyPayment(req.body?.payment ?? existingPayload.payment);
    if (!paymentCheck.valid) {
      res.status(400).json({ error: paymentCheck.error });
      return;
    }
    const securityCheck = validateSurveySecurity(req.body?.security ?? existingPayload.security);

    let requestedSlug = existingPayload.draftSlug || existing.slug;
    if (typeof req.body?.slug === 'string') {
      const fmt = validateSlugFormat(req.body.slug);
      if (!fmt.valid) {
        res.status(400).json({ error: fmt.reason });
        return;
      }
      if (fmt.normalized !== existing.slug) {
        const dup = await db.queryOne<{ id: string }>(
          'SELECT id FROM surveys WHERE slug = ? AND id != ?',
          [fmt.normalized, surveyId]
        );
        if (dup) {
          res.status(409).json({ error: 'このパーマリンクは既に使用されています。' });
          return;
        }
      }
      requestedSlug = fmt.normalized;
    }

    const now = new Date().toISOString();
    let dbSlug = existing.slug;
    let nextDraftSlug: string | undefined = undefined;
    let nextPublishedSnapshot: PublishedSurveySnapshot | null;

    if (shouldPublish) {
      if (status === 'draft') {
        status = 'published';
      }
      dbSlug = requestedSlug;
      nextPublishedSnapshot = {
        slug: dbSlug,
        title,
        description,
        formMode,
        ...(themeColor ? { themeColor } : {}),
        sections,
        questions: qCheck.sanitized,
        ...(refCheck.referenceFiles.length > 0 ? { referenceFiles: refCheck.referenceFiles } : {}),
        notification: notifCheck.notification,
        payment: paymentCheck.payment,
        security: securityCheck.security,
        status,
        closesAt,
        publishedAt: now,
      };
    } else {
      nextPublishedSnapshot =
        existingPayload.publishedSnapshot !== undefined
          ? existingPayload.publishedSnapshot
          : captureLegacySnapshot(existing);
      if (nextPublishedSnapshot === null) {
        dbSlug = requestedSlug;
      } else {
        dbSlug = existing.slug;
        nextDraftSlug = requestedSlug !== existing.slug ? requestedSlug : undefined;
      }
    }

    try {
      await db.execute(
        `UPDATE surveys
         SET slug = ?, title = ?, description = ?, questions_json = ?, status = ?, closes_at = ?, updated_at = ?
         WHERE id = ?`,
        [
          dbSlug,
          title,
          description,
          serializeSurveyPayload(
            qCheck.sanitized,
            sections,
            notifCheck.notification,
            nextPublishedSnapshot,
            nextDraftSlug,
            paymentCheck.payment,
            securityCheck.security,
            formMode,
            refCheck.referenceFiles,
            themeColor
          ),
          status,
          closesAt,
          now,
          surveyId,
        ]
      );

      // Clean up orphaned __reference__ files no longer in draft OR publishedSnapshot
      const retainedIds = new Set<string>([
        ...refCheck.referenceFiles.map((rf) => rf.id),
        ...(nextPublishedSnapshot?.referenceFiles ?? []).map((rf) => rf.id),
      ]);
      const existingRefRows = await db.queryAll<{ id: string }>(
        `SELECT id FROM uploaded_files WHERE survey_id = ? AND question_id = '__reference__'`,
        [surveyId]
      );
      for (const r of existingRefRows) {
        if (!retainedIds.has(r.id)) {
          await db.execute('DELETE FROM uploaded_file_chunks WHERE file_id = ?', [r.id]);
          await db.execute('DELETE FROM uploaded_files WHERE id = ? AND survey_id = ?', [
            r.id,
            surveyId,
          ]);
        }
      }

      const updated = await db.queryOne<SurveyRow>(
        `SELECT s.*, (SELECT COUNT(*) FROM responses r WHERE r.survey_id = s.id) AS response_count
         FROM surveys s WHERE s.id = ?`,
        [surveyId]
      );
      const mapped = mapSurveyRow(updated!);
      broadcastRoomUpdate(surveyId, mapped, {
        clientId: typeof req.body?.collabClientId === 'string' ? req.body.collabClientId : undefined,
        email: caller.email,
        displayName: caller.displayName,
      });
      res.json({ survey: mapped });
    } catch (err) {
      const message = err instanceof Error ? err.message : '';
      if (message.includes('UNIQUE') || message.includes('unique constraint')) {
        res.status(409).json({ error: 'このパーマリンクは既に使用されています。' });
        return;
      }
      console.error('Failed to update survey:', err);
      res.status(500).json({ error: 'データベースの更新中にエラーが発生しました。' });
    }
  });

  app.post('/api/admin/surveys/:id/publish', requireAdmin, async (req, res) => {
    const db = await getDb();
    const caller = (req as express.Request & { adminUser: AuthenticatedAdmin }).adminUser;
    const surveyId = String(req.params.id ?? '');
    const access = await canUserAccessSurvey(db, caller, surveyId);
    if (!access.allowed || !access.permissions.canEdit) {
      res.status(403).json({ error: 'このアンケートを公開する権限がありません。' });
      return;
    }

    const existing = await db.queryOne<SurveyRow>('SELECT * FROM surveys WHERE id = ?', [surveyId]);
    if (!existing) {
      res.status(404).json({ error: 'アンケートが見つかりませんでした。' });
      return;
    }
    const existingPayload = deserializeSurveyPayload(existing.questions_json);
    const targetSlug = existingPayload.draftSlug || existing.slug;
    if (targetSlug !== existing.slug) {
      const dup = await db.queryOne<{ id: string }>(
        'SELECT id FROM surveys WHERE slug = ? AND id != ?',
        [targetSlug, surveyId]
      );
      if (dup) {
        res.status(409).json({ error: 'このパーマリンクは既に使用されています。別のURLに変更してください。' });
        return;
      }
    }

    const requestedStatus = req.body?.status;
    const nextStatus: SurveyStatus =
      requestedStatus === 'closed' || requestedStatus === 'published'
        ? requestedStatus
        : existing.status === 'draft'
          ? 'published'
          : existing.status;
    const now = new Date().toISOString();
    const publishedSnapshot: PublishedSurveySnapshot = {
      slug: targetSlug,
      title: existing.title,
      description: existing.description ?? '',
      formMode: existingPayload.formMode,
      ...(existingPayload.themeColor ? { themeColor: existingPayload.themeColor } : {}),
      sections: existingPayload.sections,
      questions: existingPayload.questions,
      ...(existingPayload.referenceFiles && existingPayload.referenceFiles.length > 0
        ? { referenceFiles: existingPayload.referenceFiles }
        : {}),
      notification: existingPayload.notification,
      payment: existingPayload.payment,
      security: existingPayload.security,
      status: nextStatus,
      closesAt: existing.closes_at ?? null,
      publishedAt: now,
    };

    try {
      await db.execute(
        `UPDATE surveys
         SET slug = ?, questions_json = ?, status = ?, updated_at = ?
         WHERE id = ?`,
        [
          targetSlug,
          serializeSurveyPayload(
            existingPayload.questions,
            existingPayload.sections,
            existingPayload.notification,
            publishedSnapshot,
            undefined,
            existingPayload.payment,
            existingPayload.security,
            existingPayload.formMode,
            existingPayload.referenceFiles,
            existingPayload.themeColor
          ),
          nextStatus,
          now,
          surveyId,
        ]
      );

      const updated = await db.queryOne<SurveyRow>(
        `SELECT s.*, (SELECT COUNT(*) FROM responses r WHERE r.survey_id = s.id) AS response_count
         FROM surveys s WHERE s.id = ?`,
        [surveyId]
      );
      const mapped = mapSurveyRow(updated!);
      broadcastRoomUpdate(surveyId, mapped, {
        clientId: typeof req.body?.collabClientId === 'string' ? req.body.collabClientId : undefined,
        email: caller.email,
        displayName: caller.displayName,
      });
      res.json({ survey: mapped });
    } catch (err) {
      const message = err instanceof Error ? err.message : '';
      if (message.includes('UNIQUE') || message.includes('unique constraint')) {
        res.status(409).json({ error: 'このパーマリンクは既に使用されています。' });
        return;
      }
      console.error('Failed to publish survey:', err);
      res.status(500).json({ error: '公開処理中にエラーが発生しました。' });
    }
  });

  app.post('/api/admin/surveys/:id/discard-draft', requireAdmin, async (req, res) => {
    const db = await getDb();
    const caller = (req as express.Request & { adminUser: AuthenticatedAdmin }).adminUser;
    const surveyId = String(req.params.id ?? '');
    const access = await canUserAccessSurvey(db, caller, surveyId);
    if (!access.allowed || !access.permissions.canEdit) {
      res.status(403).json({ error: 'このアンケートの変更を取り消す権限がありません。' });
      return;
    }

    const existing = await db.queryOne<SurveyRow>('SELECT * FROM surveys WHERE id = ?', [surveyId]);
    if (!existing) {
      res.status(404).json({ error: 'アンケートが見つかりませんでした。' });
      return;
    }
    const existingPayload = deserializeSurveyPayload(existing.questions_json);
    const snap = existingPayload.publishedSnapshot;
    if (!snap || typeof snap !== 'object') {
      res.status(400).json({ error: '公開済みのバージョンがありません。' });
      return;
    }

    const targetSlug = snap.slug || existing.slug;
    const now = new Date().toISOString();
    await db.execute(
      `UPDATE surveys
       SET slug = ?, title = ?, description = ?, questions_json = ?, status = ?, closes_at = ?, updated_at = ?
       WHERE id = ?`,
      [
        targetSlug,
        snap.title,
        snap.description ?? '',
        serializeSurveyPayload(
          snap.questions,
          snap.sections,
          snap.notification,
          snap,
          undefined,
          snap.payment,
          snap.security,
          snap.formMode ?? 'survey',
          snap.referenceFiles,
          snap.themeColor ?? null
        ),
        snap.status,
        snap.closesAt ?? null,
        now,
        surveyId,
      ]
    );

    const retainedIds = new Set((snap.referenceFiles ?? []).map((rf) => rf.id));
    const existingRefRows = await db.queryAll<{ id: string }>(
      `SELECT id FROM uploaded_files WHERE survey_id = ? AND question_id = '__reference__'`,
      [surveyId]
    );
    for (const r of existingRefRows) {
      if (!retainedIds.has(r.id)) {
        await db.execute('DELETE FROM uploaded_file_chunks WHERE file_id = ?', [r.id]);
        await db.execute('DELETE FROM uploaded_files WHERE id = ? AND survey_id = ?', [
          r.id,
          surveyId,
        ]);
      }
    }

    const updated = await db.queryOne<SurveyRow>(
      `SELECT s.*, (SELECT COUNT(*) FROM responses r WHERE r.survey_id = s.id) AS response_count
       FROM surveys s WHERE s.id = ?`,
      [surveyId]
    );
    const mapped = mapSurveyRow(updated!);
    broadcastRoomUpdate(surveyId, mapped, {
      clientId: typeof req.body?.collabClientId === 'string' ? req.body.collabClientId : undefined,
      email: caller.email,
      displayName: caller.displayName,
    });
    res.json({ survey: mapped });
  });

  app.patch('/api/admin/surveys/:id/status', requireAdmin, async (req, res) => {
    const db = await getDb();
    const caller = (req as express.Request & { adminUser: AuthenticatedAdmin }).adminUser;
    const surveyId = String(req.params.id ?? '');
    const access = await canUserAccessSurvey(db, caller, surveyId);
    if (!access.allowed || !access.permissions.canEdit) {
      res.status(403).json({ error: 'このアンケートを変更する権限がありません。' });
      return;
    }

    const status = req.body?.status;
    if (status !== 'draft' && status !== 'published' && status !== 'closed') {
      res.status(400).json({ error: 'ステータス値が不正です。' });
      return;
    }

    const existing = await db.queryOne<SurveyRow>('SELECT * FROM surveys WHERE id = ?', [surveyId]);
    if (!existing) {
      res.status(404).json({ error: 'アンケートが見つかりませんでした。' });
      return;
    }

    const now = new Date().toISOString();
    const existingPayload = deserializeSurveyPayload(existing.questions_json);
    let nextPublishedSnapshot = existingPayload.publishedSnapshot;
    if (nextPublishedSnapshot && typeof nextPublishedSnapshot === 'object') {
      nextPublishedSnapshot = {
        ...nextPublishedSnapshot,
        status,
        publishedAt: status === 'published' ? now : nextPublishedSnapshot.publishedAt,
      };
    } else if (nextPublishedSnapshot === null && status !== 'draft') {
      nextPublishedSnapshot = {
        slug: existingPayload.draftSlug || existing.slug,
        title: existing.title,
        description: existing.description ?? '',
        formMode: existingPayload.formMode,
        ...(existingPayload.themeColor ? { themeColor: existingPayload.themeColor } : {}),
        sections: existingPayload.sections,
        questions: existingPayload.questions,
        ...(existingPayload.referenceFiles && existingPayload.referenceFiles.length > 0
          ? { referenceFiles: existingPayload.referenceFiles }
          : {}),
        notification: existingPayload.notification,
        payment: existingPayload.payment,
        security: existingPayload.security,
        status,
        closesAt: existing.closes_at ?? null,
        publishedAt: now,
      };
    }

    const nextQuestionsJson =
      nextPublishedSnapshot !== existingPayload.publishedSnapshot
        ? serializeSurveyPayload(
            existingPayload.questions,
            existingPayload.sections,
            existingPayload.notification,
            nextPublishedSnapshot,
            existingPayload.draftSlug,
            existingPayload.payment,
            existingPayload.security,
            existingPayload.formMode,
            existingPayload.referenceFiles,
            existingPayload.themeColor
          )
        : existing.questions_json;

    await db.execute(
      'UPDATE surveys SET status = ?, questions_json = ?, updated_at = ? WHERE id = ?',
      [status, nextQuestionsJson, now, surveyId]
    );
    const updated = await db.queryOne<SurveyRow>('SELECT * FROM surveys WHERE id = ?', [surveyId]);
    if (updated) {
      broadcastRoomUpdate(surveyId, mapSurveyRow(updated), {
        email: caller.email,
        displayName: caller.displayName,
      });
    }
    res.json({ id: surveyId, status, updatedAt: now });
  });

  app.delete('/api/admin/surveys/:id', requireAdmin, async (req, res) => {
    const db = await getDb();
    const caller = (req as express.Request & { adminUser: AuthenticatedAdmin }).adminUser;
    const surveyId = String(req.params.id ?? '');
    const access = await canUserAccessSurvey(db, caller, surveyId);
    if (!access.allowed || !access.permissions.canDelete) {
      res.status(403).json({ error: 'アンケートを削除する権限がありません。' });
      return;
    }
    const info = await db.execute('DELETE FROM surveys WHERE id = ?', [surveyId]);
    if (!info.changes) {
      res.status(404).json({ error: 'アンケートが見つかりませんでした。' });
      return;
    }
    res.json({ deleted: true });
  });

  async function buildSurveyAnalyticsPayload(
    db: DbAdapter,
    surveyRow: SurveyRow,
    access: Awaited<ReturnType<typeof canUserAccessSurvey>>
  ) {
    const [rows, paymentRows, stripeCfg] = await Promise.all([
      db.queryAll<ResponseRow>(
        'SELECT * FROM responses WHERE survey_id = ? ORDER BY submitted_at DESC',
        [surveyRow.id]
      ),
      db.queryAll<SurveyPaymentRow>('SELECT * FROM survey_payments WHERE survey_id = ?', [
        surveyRow.id,
      ]),
      loadStripeConfig(db),
    ]);
    const paymentByResponseId = new Map<string, ReturnType<typeof mapPaymentRow>>();
    let paidCount = 0;
    const totalPaidByCurrency: Partial<Record<'jpy' | 'usd', number>> = {};
    for (const pr of paymentRows) {
      const mappedPay = mapPaymentRow(pr, stripeCfg.issuer);
      paymentByResponseId.set(pr.response_id, mappedPay);
      if (mappedPay.status === 'paid') {
        paidCount += 1;
        totalPaidByCurrency[mappedPay.currency] =
          (totalPaidByCurrency[mappedPay.currency] ?? 0) + mappedPay.amount;
      }
    }

    const survey = {
      ...mapSurveyRow({ ...surveyRow, response_count: rows.length }),
      myCollaboratorRole: access.collaboratorRole,
      myPermissions: access.permissions,
    };
    const responses = rows.map((r) => ({
      ...mapResponseRow(r),
      payment: paymentByResponseId.get(r.id) ?? null,
    }));
    const questions = buildSurveyAnalytics(survey, responses);
    const dailyTrend = buildDailyTrend(responses);
    return {
      survey,
      totalResponses: responses.length,
      lastSubmittedAt: responses[0]?.submittedAt ?? null,
      dailyTrend,
      questions,
      responses,
      paymentStats: {
        paidCount,
        totalPaidByCurrency,
      },
    };
  }

  app.get('/api/admin/surveys/:id/responses', requireAdmin, async (req, res) => {
    const db = await getDb();
    const caller = (req as express.Request & { adminUser: AuthenticatedAdmin }).adminUser;
    const surveyId = String(req.params.id ?? '');
    const access = await canUserAccessSurvey(db, caller, surveyId);
    if (!access.allowed || !access.permissions.canViewResults) {
      res.status(403).json({ error: 'このアンケートの集計結果を見る権限がありません。' });
      return;
    }

    const surveyRow = await db.queryOne<SurveyRow>('SELECT * FROM surveys WHERE id = ?', [surveyId]);
    if (!surveyRow) {
      res.status(404).json({ error: 'アンケートが見つかりませんでした。' });
      return;
    }

    const payload = await buildSurveyAnalyticsPayload(db, surveyRow, access);
    res.json(payload);
  });

  app.post('/api/admin/surveys/:id/payments/:paymentId/send-receipt', requireAdmin, async (req, res) => {
    const db = await getDb();
    const caller = (req as express.Request & { adminUser: AuthenticatedAdmin }).adminUser;
    const surveyId = String(req.params.id ?? '');
    const paymentId = String(req.params.paymentId ?? '');
    const access = await canUserAccessSurvey(db, caller, surveyId);
    if (!access.allowed || !access.permissions.canViewResults) {
      res.status(403).json({ error: 'このアンケートの領収書を送信する権限がありません。' });
      return;
    }

    const customEmailRaw =
      typeof req.body?.email === 'string' ? req.body.email.trim().toLowerCase() : '';
    if (customEmailRaw && (customEmailRaw.length > 254 || !STRICT_EMAIL_RE.test(customEmailRaw))) {
      res.status(400).json({ error: '有効なメールアドレス（name@example.com）を入力してください。' });
      return;
    }

    const [surveyRow, paymentRow, stripeCfg] = await Promise.all([
      db.queryOne<SurveyRow>('SELECT * FROM surveys WHERE id = ?', [surveyId]),
      db.queryOne<SurveyPaymentRow>('SELECT * FROM survey_payments WHERE id = ? AND survey_id = ?', [
        paymentId,
        surveyId,
      ]),
      loadStripeConfig(db),
    ]);
    if (!surveyRow || !paymentRow) {
      res.status(404).json({ error: '対象の決済レコードが見つかりませんでした。' });
      return;
    }
    if (paymentRow.status !== 'paid') {
      res.status(400).json({ error: '決済が完了（paid）している取引のみ領収書をメール送付できます。' });
      return;
    }

    const liveSurvey = resolveLiveSurvey(surveyRow);
    const publicOrigin = await resolvePublicOriginWithTunnel(db, req, true);
    const result = await dispatchPaymentReceiptEmail(db, {
      survey: liveSurvey,
      paymentRow,
      responseId: paymentRow.response_id,
      issuer: stripeCfg.issuer,
      publicOrigin,
      overrideRecipientEmail: customEmailRaw || null,
      forceSend: true,
    });

    if (!result.sent) {
      res.status(400).json({ error: result.reason || '領収書メールの送信に失敗しました。' });
      return;
    }

    const refreshed = await db.queryOne<SurveyPaymentRow>(
      'SELECT * FROM survey_payments WHERE id = ?',
      [paymentId]
    );
    res.json({
      sent: true,
      recipientEmail: result.recipientEmail,
      payment: refreshed ? mapPaymentRow(refreshed, stripeCfg.issuer) : null,
    });
  });

  app.get('/api/admin/verify-qr', requireAdmin, async (req, res) => {
    const db = await getDb();
    const caller = (req as express.Request & { adminUser: AuthenticatedAdmin }).adminUser;
    const rawInput = typeof req.query.code === 'string' ? req.query.code.trim() : '';

    if (!rawInput) {
      res.status(400).json({ error: '照合するQRコードまたは番号を入力してください。' });
      return;
    }
    if (rawInput.length > 240) {
      res.status(400).json({ error: 'コードが長すぎます（240文字以内）。' });
      return;
    }

    let normalizedCode = rawInput
      .replace(/^kikuform-qr:/i, '')
      .replace(/^No\.\s*/i, '')
      .trim();
    if (/^(https?:\/\/|\/)/i.test(normalizedCode)) {
      try {
        const parsedUrl = new URL(normalizedCode, 'https://example.invalid');
        const qpResponseId = parsedUrl.searchParams.get('response_id');
        const qpReceipt = parsedUrl.searchParams.get('receipt_number');
        const qpSurveyId = parsedUrl.searchParams.get('survey_id');
        const publicSlugMatch = parsedUrl.pathname.match(/^\/s\/([^/]+)$/i);
        const resultsMatch = parsedUrl.pathname.match(/^\/admin\/surveys\/([^/]+)\/results$/i);
        const refPublicMatch = parsedUrl.pathname.match(/^\/api\/s\/[^/]+\/reference-files\/([^/]+)$/i);
        const refAdminMatch = parsedUrl.pathname.match(/^\/api\/admin\/surveys\/[^/]+\/reference-files\/([^/]+)$/i);
        const fileAdminMatch = parsedUrl.pathname.match(/^\/api\/admin\/surveys\/[^/]+\/files\/([^/]+)$/i);
        if (qpReceipt && qpReceipt.trim()) {
          normalizedCode = qpReceipt.trim();
        } else if (qpResponseId && qpResponseId.trim()) {
          normalizedCode = qpResponseId.trim();
        } else if (qpSurveyId && qpSurveyId.trim()) {
          normalizedCode = qpSurveyId.trim();
        } else if (refPublicMatch && refPublicMatch[1]) {
          normalizedCode = decodeURIComponent(refPublicMatch[1]).trim();
        } else if (refAdminMatch && refAdminMatch[1]) {
          normalizedCode = decodeURIComponent(refAdminMatch[1]).trim();
        } else if (fileAdminMatch && fileAdminMatch[1]) {
          normalizedCode = decodeURIComponent(fileAdminMatch[1]).trim();
        } else if (resultsMatch && resultsMatch[1]) {
          normalizedCode = decodeURIComponent(resultsMatch[1]).trim();
        } else if (publicSlugMatch && publicSlugMatch[1]) {
          normalizedCode = decodeURIComponent(publicSlugMatch[1]).trim();
        }
      } catch {
        // Ignore malformed URL and fall back to raw trimmed string
      }
    }

    if (!normalizedCode) {
      res.status(400).json({ error: '照合するQRコードまたは番号を入力してください。' });
      return;
    }

    let matchedBy: 'receipt_number' | 'response_id' | 'payment_intent_id' | null = null;
    let matchedCode = normalizedCode;
    let paymentRow: SurveyPaymentRow | undefined;
    let responseRow: ResponseRow | undefined;

    paymentRow = await db.queryOne<SurveyPaymentRow>(
      'SELECT * FROM survey_payments WHERE LOWER(receipt_number) = LOWER(?) ORDER BY created_at DESC LIMIT 1',
      [normalizedCode]
    );
    if (paymentRow) {
      matchedBy = 'receipt_number';
      matchedCode = paymentRow.receipt_number;
      responseRow = await db.queryOne<ResponseRow>(
        'SELECT * FROM responses WHERE id = ?',
        [paymentRow.response_id]
      );
    }

    if (!matchedBy) {
      const piRow = await db.queryOne<SurveyPaymentRow>(
        'SELECT * FROM survey_payments WHERE stripe_payment_intent_id = ? ORDER BY created_at DESC LIMIT 1',
        [normalizedCode]
      );
      if (piRow) {
        paymentRow = piRow;
        matchedBy = 'payment_intent_id';
        matchedCode = piRow.stripe_payment_intent_id || normalizedCode;
        responseRow = await db.queryOne<ResponseRow>(
          'SELECT * FROM responses WHERE id = ?',
          [piRow.response_id]
        );
      }
    }

    if (!matchedBy) {
      const exactResp = await db.queryOne<ResponseRow>(
        'SELECT * FROM responses WHERE id = ?',
        [normalizedCode]
      );
      if (exactResp) {
        responseRow = exactResp;
        matchedBy = 'response_id';
        matchedCode = exactResp.id;
      } else if (/^[a-f0-9-]{8,35}$/i.test(normalizedCode)) {
        const prefixMatches = await db.queryAll<ResponseRow>(
          'SELECT * FROM responses WHERE LOWER(id) LIKE ? LIMIT 2',
          [`${normalizedCode.toLowerCase()}%`]
        );
        if (prefixMatches.length > 1) {
          res.status(400).json({
            error: '複数の回答番号に一致しました。完全な受付番号またはQRコードを読み取ってください。',
          });
          return;
        }
        if (prefixMatches.length === 1) {
          responseRow = prefixMatches[0];
          matchedBy = 'response_id';
          matchedCode = prefixMatches[0].id;
        }
      }
    }

    if (matchedBy && responseRow) {
      const [surveyRow, stripeCfg] = await Promise.all([
        db.queryOne<SurveyRow>('SELECT * FROM surveys WHERE id = ?', [responseRow.survey_id]),
        loadStripeConfig(db),
      ]);
      if (!surveyRow) {
        res.status(404).json({ error: '対象のフォームデータが見つかりませんでした。' });
        return;
      }

      const access = await canUserAccessSurvey(db, caller, surveyRow.id);
      if (!access.allowed || !access.permissions.canViewResults) {
        res.status(403).json({ error: 'この回答データを閲覧・照合する権限がありません。' });
        return;
      }

      if (!paymentRow) {
        paymentRow = await db.queryOne<SurveyPaymentRow>(
          'SELECT * FROM survey_payments WHERE response_id = ? ORDER BY created_at DESC LIMIT 1',
          [responseRow.id]
        );
      }

      res.json({
        targetType: 'response',
        matchedBy,
        matchedCode,
        survey: {
          ...mapSurveyRow(surveyRow),
          myCollaboratorRole: access.collaboratorRole,
          myPermissions: access.permissions,
        },
        response: {
          ...mapResponseRow(responseRow),
          payment: paymentRow ? mapPaymentRow(paymentRow, stripeCfg.issuer) : null,
        },
      });
      return;
    }

    // Check uploaded reference contract files or respondent file attachments
    let uploadedFileRow = await db.queryOne<{
      id: string;
      survey_id: string;
      question_id: string;
      file_name: string;
      mime_type: string;
      file_size: number | string;
      created_at: string;
    }>(
      'SELECT id, survey_id, question_id, file_name, mime_type, file_size, created_at FROM uploaded_files WHERE id = ?',
      [normalizedCode]
    );
    if (!uploadedFileRow && /^[a-f0-9-]{8,35}$/i.test(normalizedCode)) {
      const prefixFiles = await db.queryAll<{
        id: string;
        survey_id: string;
        question_id: string;
        file_name: string;
        mime_type: string;
        file_size: number | string;
        created_at: string;
      }>(
        'SELECT id, survey_id, question_id, file_name, mime_type, file_size, created_at FROM uploaded_files WHERE LOWER(id) LIKE ? LIMIT 2',
        [`${normalizedCode.toLowerCase()}%`]
      );
      if (prefixFiles.length === 1) {
        uploadedFileRow = prefixFiles[0];
      }
    }

    if (uploadedFileRow) {
      const docSurveyRow = await db.queryOne<SurveyRow>('SELECT * FROM surveys WHERE id = ?', [
        uploadedFileRow.survey_id,
      ]);
      if (!docSurveyRow) {
        res.status(404).json({ error: '対象のフォームデータが見つかりませんでした。' });
        return;
      }
      const docAccess = await canUserAccessSurvey(db, caller, docSurveyRow.id);
      if (!docAccess.allowed || (!docAccess.permissions.canViewResults && !docAccess.permissions.canEdit)) {
        res.status(403).json({ error: 'この書類データを照合する権限がありません。' });
        return;
      }

      const mappedDocSurvey = {
        ...mapSurveyRow(docSurveyRow),
        myCollaboratorRole: docAccess.collaboratorRole,
        myPermissions: docAccess.permissions,
      };
      const isReference = uploadedFileRow.question_id === '__reference__';
      const refMeta = isReference
        ? (mappedDocSurvey.referenceFiles ?? []).find((rf) => rf.id === uploadedFileRow!.id) ??
          (resolveLiveSurvey(docSurveyRow).referenceFiles ?? []).find(
            (rf) => rf.id === uploadedFileRow!.id
          )
        : undefined;

      let matchedResp: SurveyResponseRecord | null = null;
      if (!isReference) {
        const respRows = await db.queryAll<ResponseRow>(
          'SELECT * FROM responses WHERE survey_id = ? ORDER BY submitted_at DESC',
          [docSurveyRow.id]
        );
        for (const rr of respRows) {
          const parsed = mapResponseRow(rr);
          const hasFile = Object.values(parsed.answers).some(
            (val) =>
              Array.isArray(val) &&
              val.some(
                (item) =>
                  item &&
                  typeof item === 'object' &&
                  'id' in item &&
                  (item as UploadedFileItem).id === uploadedFileRow!.id
              )
          );
          if (hasFile) {
            matchedResp = parsed;
            break;
          }
        }
      }

      const docInfo: QrVerifiedDocumentInfo = {
        id: uploadedFileRow.id,
        fileName: refMeta?.fileName || uploadedFileRow.file_name,
        mimeType: refMeta?.mimeType || uploadedFileRow.mime_type || 'application/octet-stream',
        fileSize: Number(uploadedFileRow.file_size) || 0,
        uploadedAt: refMeta?.uploadedAt || uploadedFileRow.created_at,
        kind: isReference ? 'reference' : 'response_attachment',
        stampedWithSeal: Boolean(refMeta?.stampSeal),
        responseId: matchedResp?.id ?? null,
        fileUrl: isReference
          ? `/api/admin/surveys/${encodeURIComponent(docSurveyRow.id)}/reference-files/${encodeURIComponent(uploadedFileRow.id)}`
          : `/api/admin/surveys/${encodeURIComponent(docSurveyRow.id)}/files/${encodeURIComponent(uploadedFileRow.id)}`,
      };

      res.json({
        targetType: 'document',
        matchedBy: isReference ? 'reference_file_id' : 'uploaded_file_id',
        matchedCode: uploadedFileRow.id,
        survey: mappedDocSurvey,
        document: docInfo,
        response: matchedResp,
      });
      return;
    }

    // Fallback: check survey ID / prefix / slug (for Analytics Report PDFs)
    let reportMatchedBy: 'survey_id' | 'survey_slug' | null = null;
    let reportSurveyRow = await db.queryOne<SurveyRow>(
      'SELECT * FROM surveys WHERE id = ?',
      [normalizedCode]
    );
    if (reportSurveyRow) {
      reportMatchedBy = 'survey_id';
      matchedCode = reportSurveyRow.id;
    } else if (/^[a-f0-9-]{8,35}$/i.test(normalizedCode)) {
      const prefixSurveys = await db.queryAll<SurveyRow>(
        'SELECT * FROM surveys WHERE LOWER(id) LIKE ? LIMIT 2',
        [`${normalizedCode.toLowerCase()}%`]
      );
      if (prefixSurveys.length > 1) {
        res.status(400).json({
          error: '複数のフォーム管理番号に一致しました。完全な管理番号またはQRコードを読み取ってください。',
        });
        return;
      }
      if (prefixSurveys.length === 1) {
        reportSurveyRow = prefixSurveys[0];
        reportMatchedBy = 'survey_id';
        matchedCode = prefixSurveys[0].id;
      }
    }

    if (!reportSurveyRow) {
      const slugSurvey = await db.queryOne<SurveyRow>(
        'SELECT * FROM surveys WHERE LOWER(slug) = LOWER(?) LIMIT 1',
        [normalizedCode]
      );
      if (slugSurvey) {
        reportSurveyRow = slugSurvey;
        reportMatchedBy = 'survey_slug';
        matchedCode = slugSurvey.slug;
      }
    }

    if (!reportSurveyRow || !reportMatchedBy) {
      res.status(404).json({
        error: '一致する領収書・控え・契約書・集計レポートが見つかりませんでした。番号やQRコードをご確認ください。',
      });
      return;
    }

    const reportAccess = await canUserAccessSurvey(db, caller, reportSurveyRow.id);
    if (!reportAccess.allowed || !reportAccess.permissions.canViewResults) {
      res.status(403).json({ error: 'この集計レポートを閲覧・照合する権限がありません。' });
      return;
    }

    const analytics = await buildSurveyAnalyticsPayload(db, reportSurveyRow, reportAccess);
    res.json({
      targetType: 'report',
      matchedBy: reportMatchedBy,
      matchedCode,
      analytics,
    });
  });

  app.get('/api/admin/files', requireAdmin, async (req, res) => {
    const db = await getDb();
    const caller = (req as express.Request & { adminUser: AuthenticatedAdmin }).adminUser;
    const filterSurveyId =
      typeof req.query.surveyId === 'string' && req.query.surveyId.trim()
        ? req.query.surveyId.trim()
        : null;

    if (filterSurveyId) {
      const access = await canUserAccessSurvey(db, caller, filterSurveyId);
      if (!access.allowed || !access.permissions.canViewResults) {
        res.status(403).json({ error: 'このアンケートのファイル一覧にアクセスする権限がありません。' });
        return;
      }
    }

    const fileRows = await db.queryAll<{
      id: string;
      survey_id: string;
      question_id: string;
      file_name: string;
      mime_type: string;
      file_size: number | string;
      created_at: string;
    }>(
      filterSurveyId
        ? `SELECT id, survey_id, question_id, file_name, mime_type, file_size, created_at
           FROM uploaded_files
           WHERE survey_id = ? AND question_id != '__reference__'
           ORDER BY created_at DESC`
        : `SELECT id, survey_id, question_id, file_name, mime_type, file_size, created_at
           FROM uploaded_files
           WHERE question_id != '__reference__'
           ORDER BY created_at DESC`,
      filterSurveyId ? [filterSurveyId] : []
    );

    const uniqueSurveyIds = Array.from(new Set(fileRows.map((r) => r.survey_id)));
    const accessBySurvey = new Map<string, Awaited<ReturnType<typeof canUserAccessSurvey>>>();
    for (const sid of uniqueSurveyIds) {
      accessBySurvey.set(sid, await canUserAccessSurvey(db, caller, sid));
    }

    const accessibleSurveyIds = uniqueSurveyIds.filter((sid) => {
      const a = accessBySurvey.get(sid);
      return Boolean(a?.allowed && a.permissions.canViewResults);
    });

    const surveyMap = new Map<string, Survey>();
    const fileResponseMetaMap = new Map<string, { responseId: string; submittedAt: string }>();

    for (const sid of accessibleSurveyIds) {
      const sRow = await db.queryOne<SurveyRow>('SELECT * FROM surveys WHERE id = ?', [sid]);
      if (sRow) {
        surveyMap.set(sid, mapSurveyRow(sRow));
      }
      const respRows = await db.queryAll<{ id: string; answers_json: string; submitted_at: string }>(
        'SELECT id, answers_json, submitted_at FROM responses WHERE survey_id = ?',
        [sid]
      );
      for (const rr of respRows) {
        let answers: Record<string, AnswerValue> = {};
        try {
          answers = JSON.parse(rr.answers_json) as Record<string, AnswerValue>;
        } catch {
          continue;
        }
        for (const val of Object.values(answers)) {
          if (!Array.isArray(val)) continue;
          for (const item of val) {
            if (
              item &&
              typeof item === 'object' &&
              'id' in item &&
              typeof (item as UploadedFileItem).id === 'string'
            ) {
              fileResponseMetaMap.set((item as UploadedFileItem).id!, {
                responseId: rr.id,
                submittedAt: rr.submitted_at,
              });
            }
          }
        }
      }
    }

    const files: CollectedFileRecord[] = [];
    let totalBytes = 0;

    for (const row of fileRows) {
      const access = accessBySurvey.get(row.survey_id);
      if (!access?.allowed || !access.permissions.canViewResults) continue;
      const survey = surveyMap.get(row.survey_id);
      if (!survey) continue;
      const q = survey.questions.find((item) => item.id === row.question_id);
      const respMeta = fileResponseMetaMap.get(row.id);
      const size = Number(row.file_size) || 0;
      totalBytes += size;
      files.push({
        id: row.id,
        surveyId: row.survey_id,
        surveyTitle: survey.title,
        surveySlug: survey.slug,
        questionId: row.question_id,
        questionLabel: q?.label ?? 'ファイル添付',
        responseId: respMeta?.responseId ?? null,
        submittedAt: respMeta?.submittedAt ?? null,
        fileName: row.file_name,
        mimeType: row.mime_type || 'application/octet-stream',
        fileSize: size,
        createdAt: row.created_at,
        fileUrl: `/api/admin/surveys/${encodeURIComponent(row.survey_id)}/files/${encodeURIComponent(row.id)}`,
        canDelete: access.isSurveyOwner || (access.permissions.canEdit && access.permissions.canViewResults),
      });
    }

    res.json({ files, totalBytes });
  });

  async function deleteResponsesAndCleanupFiles(
    db: DbAdapter,
    surveyId: string,
    targetIds: string[]
  ): Promise<number> {
    const idSet = new Set(targetIds.filter((id) => typeof id === 'string' && id.trim().length > 0));
    if (idSet.size === 0) return 0;

    const allResponses = await db.queryAll<{ id: string; answers_json: string }>(
      'SELECT id, answers_json FROM responses WHERE survey_id = ?',
      [surveyId]
    );
    const matchedRows = allResponses.filter((r) => idSet.has(r.id));
    if (matchedRows.length === 0) return 0;

    const extractIds = (rawJson: string): string[] => {
      const ids: string[] = [];
      try {
        const answers = JSON.parse(rawJson) as Record<string, AnswerValue>;
        for (const val of Object.values(answers)) {
          if (!Array.isArray(val)) continue;
          for (const item of val) {
            if (
              item &&
              typeof item === 'object' &&
              'id' in item &&
              typeof (item as UploadedFileItem).id === 'string'
            ) {
              ids.push((item as UploadedFileItem).id!);
            }
          }
        }
      } catch {
        // ignore malformed json
      }
      return ids;
    };

    const candidateFileIds = new Set<string>();
    for (const r of matchedRows) {
      for (const fid of extractIds(r.answers_json)) candidateFileIds.add(fid);
    }
    const survivingFileIds = new Set<string>();
    for (const r of allResponses) {
      if (idSet.has(r.id)) continue;
      for (const fid of extractIds(r.answers_json)) survivingFileIds.add(fid);
    }

    for (const r of matchedRows) {
      await db.execute('DELETE FROM responses WHERE id = ? AND survey_id = ?', [r.id, surveyId]);
    }

    for (const fid of candidateFileIds) {
      if (survivingFileIds.has(fid)) continue;
      await db.execute('DELETE FROM uploaded_file_chunks WHERE file_id = ?', [fid]);
      await db.execute('DELETE FROM uploaded_files WHERE id = ? AND survey_id = ?', [fid, surveyId]);
    }

    return matchedRows.length;
  }

  app.delete('/api/admin/surveys/:id/responses/:responseId', requireAdmin, async (req, res) => {
    const db = await getDb();
    const caller = (req as express.Request & { adminUser: AuthenticatedAdmin }).adminUser;
    const surveyId = String(req.params.id ?? '');
    const responseId = String(req.params.responseId ?? '');
    const access = await canUserAccessSurvey(db, caller, surveyId);
    if (
      !access.allowed ||
      !(access.isSurveyOwner || (access.permissions.canEdit && access.permissions.canViewResults))
    ) {
      res.status(403).json({ error: 'このアンケートの回答結果を削除する権限がありません。' });
      return;
    }

    const deletedCount = await deleteResponsesAndCleanupFiles(db, surveyId, [responseId]);
    if (deletedCount === 0) {
      res.status(404).json({ error: '削除対象の回答が見つかりませんでした。' });
      return;
    }
    res.json({ deleted: true });
  });

  app.post('/api/admin/surveys/:id/responses/delete', requireAdmin, async (req, res) => {
    const db = await getDb();
    const caller = (req as express.Request & { adminUser: AuthenticatedAdmin }).adminUser;
    const surveyId = String(req.params.id ?? '');
    const access = await canUserAccessSurvey(db, caller, surveyId);
    if (
      !access.allowed ||
      !(access.isSurveyOwner || (access.permissions.canEdit && access.permissions.canViewResults))
    ) {
      res.status(403).json({ error: 'このアンケートの回答結果を削除する権限がありません。' });
      return;
    }

    const rawIds: unknown[] = Array.isArray(req.body?.responseIds) ? req.body.responseIds : [];
    const targetIds = rawIds
      .filter((v): v is string => typeof v === 'string' && v.trim().length > 0)
      .slice(0, 500);
    if (targetIds.length === 0) {
      res.status(400).json({ error: '削除する回答を選択してください。' });
      return;
    }

    const deletedCount = await deleteResponsesAndCleanupFiles(db, surveyId, targetIds);
    res.json({ deletedCount });
  });

  app.get('/api/admin/surveys/:id/files/:fileId', requireAdmin, async (req, res) => {
    const db = await getDb();
    const caller = (req as express.Request & { adminUser: AuthenticatedAdmin }).adminUser;
    const surveyId = String(req.params.id ?? '');
    const fileId = String(req.params.fileId ?? '');
    const access = await canUserAccessSurvey(db, caller, surveyId);
    if (!access.allowed || !access.permissions.canViewResults) {
      res.status(403).json({ error: 'このファイルにアクセスする権限がありません。' });
      return;
    }

    const loaded = await loadUploadedFileBuffer(db, fileId, surveyId);
    if (!loaded) {
      res.status(404).json({ error: '添付ファイルが見つかりませんでした。' });
      return;
    }

    const safeRasterInline =
      req.query.inline === '1' &&
      /^image\/(png|jpeg|jpg|gif|webp)$/i.test(loaded.mimeType);
    const encodedName = encodeURIComponent(loaded.fileName);
    const asciiFallback =
      loaded.fileName.replace(/[^\x20-\x7e]/g, '_').replace(/["\\]/g, '_') || 'download';

    res.setHeader('Content-Type', loaded.mimeType || 'application/octet-stream');
    res.setHeader(
      'Content-Disposition',
      `${safeRasterInline ? 'inline' : 'attachment'}; filename="${asciiFallback}"; filename*=UTF-8''${encodedName}`
    );
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Cache-Control', 'private, no-store');
    res.send(loaded.buffer);
  });

  app.delete('/api/admin/surveys/:id/files/:fileId', requireAdmin, async (req, res) => {
    const db = await getDb();
    const caller = (req as express.Request & { adminUser: AuthenticatedAdmin }).adminUser;
    const surveyId = String(req.params.id ?? '');
    const fileId = String(req.params.fileId ?? '');
    const access = await canUserAccessSurvey(db, caller, surveyId);
    if (
      !access.allowed ||
      !(access.isSurveyOwner || (access.permissions.canEdit && access.permissions.canViewResults))
    ) {
      res.status(403).json({ error: 'このファイルを削除する権限がありません。' });
      return;
    }

    const existing = await db.queryOne<{ id: string }>(
      'SELECT id FROM uploaded_files WHERE id = ? AND survey_id = ?',
      [fileId, surveyId]
    );
    if (!existing) {
      res.status(404).json({ error: '削除対象のファイルが見つかりませんでした。' });
      return;
    }

    await db.execute('DELETE FROM uploaded_file_chunks WHERE file_id = ?', [fileId]);
    await db.execute('DELETE FROM uploaded_files WHERE id = ? AND survey_id = ?', [fileId, surveyId]);

    const responseRows = await db.queryAll<{ id: string; answers_json: string }>(
      'SELECT id, answers_json FROM responses WHERE survey_id = ?',
      [surveyId]
    );
    for (const rr of responseRows) {
      try {
        const answers = JSON.parse(rr.answers_json) as Record<string, AnswerValue>;
        let changed = false;
        for (const [qid, val] of Object.entries(answers)) {
          if (!Array.isArray(val)) continue;
          const filtered = val.filter(
            (item) =>
              !(
                item &&
                typeof item === 'object' &&
                'id' in item &&
                (item as UploadedFileItem).id === fileId
              )
          );
          if (filtered.length !== val.length) {
            answers[qid] = filtered as AnswerValue;
            changed = true;
          }
        }
        if (changed) {
          await db.execute('UPDATE responses SET answers_json = ? WHERE id = ? AND survey_id = ?', [
            JSON.stringify(answers),
            rr.id,
            surveyId,
          ]);
        }
      } catch {
        // ignore malformed json
      }
    }

    res.json({ deleted: true });
  });

  app.get('/api/admin/surveys/:id/export.csv', requireAdmin, async (req, res) => {
    const db = await getDb();
    const caller = (req as express.Request & { adminUser: AuthenticatedAdmin }).adminUser;
    const surveyId = String(req.params.id ?? '');
    const access = await canUserAccessSurvey(db, caller, surveyId);
    if (!access.allowed || !access.permissions.canViewResults) {
      res.status(403).json({ error: 'エクスポートする権限がありません。' });
      return;
    }
    const surveyRow = await db.queryOne<SurveyRow>('SELECT * FROM surveys WHERE id = ?', [surveyId]);
    if (!surveyRow) {
      res.status(404).json({ error: 'アンケートが見つかりませんでした。' });
      return;
    }
    const rows = await db.queryAll<ResponseRow>(
      'SELECT * FROM responses WHERE survey_id = ? ORDER BY submitted_at DESC',
      [surveyId]
    );
    const paymentRows = await db.queryAll<SurveyPaymentRow>(
      'SELECT * FROM survey_payments WHERE survey_id = ?',
      [surveyId]
    );
    const paymentByResponseId = new Map(
      paymentRows.map((pr) => [pr.response_id, mapPaymentRow(pr)])
    );
    const survey = mapSurveyRow(surveyRow);
    const responses = rows.map((r) => ({
      ...mapResponseRow(r),
      payment: paymentByResponseId.get(r.id) ?? null,
    }));
    const csv = buildSurveyCsv(survey, responses);
    const safeFilename = survey.slug.replace(/[^a-z0-9-_]/gi, '_') || 'survey';

    res.setHeader('Content-Type', 'text/csv; charset=utf-8');
    res.setHeader('Content-Disposition', `attachment; filename="${safeFilename}-responses.csv"`);
    res.setHeader('Cache-Control', 'no-store');
    res.send(csv);
  });

  app.get('/api/admin/surveys/:id/export.xlsx', requireAdmin, async (req, res) => {
    const db = await getDb();
    const caller = (req as express.Request & { adminUser: AuthenticatedAdmin }).adminUser;
    const surveyId = String(req.params.id ?? '');
    const access = await canUserAccessSurvey(db, caller, surveyId);
    if (!access.allowed || !access.permissions.canViewResults) {
      res.status(403).json({ error: 'エクスポートする権限がありません。' });
      return;
    }
    const surveyRow = await db.queryOne<SurveyRow>('SELECT * FROM surveys WHERE id = ?', [surveyId]);
    if (!surveyRow) {
      res.status(404).json({ error: 'アンケートが見つかりませんでした。' });
      return;
    }
    const rows = await db.queryAll<ResponseRow>(
      'SELECT * FROM responses WHERE survey_id = ? ORDER BY submitted_at DESC',
      [surveyId]
    );
    const paymentRows = await db.queryAll<SurveyPaymentRow>(
      'SELECT * FROM survey_payments WHERE survey_id = ?',
      [surveyId]
    );
    const paymentByResponseId = new Map(
      paymentRows.map((pr) => [pr.response_id, mapPaymentRow(pr)])
    );
    const survey = mapSurveyRow(surveyRow);
    const responses = rows.map((r) => ({
      ...mapResponseRow(r),
      payment: paymentByResponseId.get(r.id) ?? null,
    }));
    const xlsxBytes = buildSurveyXlsx(survey, responses);
    const safeFilename = survey.slug.replace(/[^a-z0-9-_]/gi, '_') || 'survey';

    res.setHeader(
      'Content-Type',
      'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'
    );
    res.setHeader('Content-Disposition', `attachment; filename="${safeFilename}-report.xlsx"`);
    res.setHeader('Cache-Control', 'no-store');
    res.send(Buffer.from(xlsxBytes));
  });

  registerPersonalSuiteRoutes(app, {
    getDb,
    requireAdmin,
    resolveSessionSecret,
    encryptSecret: encryptSecretAesGcm,
    decryptSecret: decryptSecretResult,
    loadSystemSmtpConfig: loadStoredSmtpConfig,
    buildSystemTransport: buildNodemailerTransport,
    sanitizeHeaderLine,
    formatSmtpError: formatSmtpErrorMessage,
  });

  registerWorkspaceSuiteRoutes(app, {
    getDb,
    requireAdmin,
    loadIssuerDefaults: async (database) => {
      const cfg = await loadStripeConfig(database);
      return {
        name: cfg.issuer.name || '',
        address: cfg.issuer.address || '',
        phone: cfg.issuer.phone || '',
        registrationNumber: cfg.issuer.registrationNumber || '',
        sealImageDataUrl: cfg.issuer.sealImageDataUrl || null,
      };
    },
  });

  app.use('/api', (_req, res) => {
    res.status(404).json({ error: 'Not Found' });
  });

  app.use(
    (
      err: unknown,
      _req: express.Request,
      res: express.Response,
      _next: express.NextFunction
    ) => {
      console.error('Unhandled API error:', err);
      if (res.headersSent) return;
      if (err instanceof DbInitError) {
        res.status(500).json({ error: err.safeMessage, code: err.code });
        return;
      }
      res.status(500).json({ error: 'サーバー処理中にエラーが発生しました。' });
    }
  );

  globalThis.__kikuformApp = app;
  return app;
}
