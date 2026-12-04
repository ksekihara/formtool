import 'dotenv/config';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import express from 'express';
import nodemailer from 'nodemailer';
import { createServer as createViteServer } from 'vite';
import {
  buildDailyTrend,
  buildPlainTextNotificationEmail,
  buildSurveyAnalytics,
  buildSurveyCsv,
  deserializeSurveyPayload,
  generateRandomSlug,
  isSurveyExpired,
  parseRecipientEmailList,
  sanitizeHeaderLine,
  serializeSurveyPayload,
  STRICT_EMAIL_RE,
  validateSlugFormat,
  validateSubmittedAnswers,
  validateSurveyNotification,
  validateSurveyQuestions,
  validateSurveySections,
} from './src/lib/surveyUtils';
import { buildSurveyXlsx } from './src/lib/xlsxExport';
import type {
  AnswerValue,
  Question,
  SmtpSecurityMode,
  SmtpSettingsView,
  Survey,
  SurveyResponseRecord,
  SurveyStatus,
} from './src/types/survey';

const PORT = Number(process.env.PORT || 3000);
const TOKEN_TTL_MS = 12 * 60 * 60 * 1000;

const dbPath = process.env.SQLITE_DB_PATH?.trim()
  ? path.resolve(process.env.SQLITE_DB_PATH.trim())
  : path.join(path.resolve(process.cwd(), 'data'), 'surveys.db');
const dataDir = path.dirname(dbPath);
if (!fs.existsSync(dataDir)) {
  fs.mkdirSync(dataDir, { recursive: true });
}

const db = new DatabaseSync(dbPath);
db.exec('PRAGMA journal_mode = WAL;');
db.exec('PRAGMA synchronous = NORMAL;');
db.exec('PRAGMA busy_timeout = 5000;');
db.exec('PRAGMA foreign_keys = ON;');

const schemaSql = fs.readFileSync(path.resolve(process.cwd(), 'schema.sql'), 'utf-8');
db.exec(schemaSql);

function resolveSessionSecret(): string {
  const fromEnv = process.env.SESSION_SECRET?.trim();
  if (fromEnv && fromEnv.length >= 16) return fromEnv;
  const existing = db
    .prepare('SELECT value FROM admin_config WHERE key = ?')
    .get('session_secret') as { value: string } | undefined;
  if (existing?.value) return existing.value;

  const generated = crypto.randomBytes(32).toString('hex');
  db.prepare('INSERT OR IGNORE INTO admin_config (key, value, updated_at) VALUES (?, ?, ?)').run(
    'session_secret',
    generated,
    new Date().toISOString()
  );
  const stored = db
    .prepare('SELECT value FROM admin_config WHERE key = ?')
    .get('session_secret') as { value: string } | undefined;
  return stored?.value ?? generated;
}

const SESSION_SECRET = resolveSessionSecret();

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
  response_count?: number;
}

interface ResponseRow {
  id: string;
  survey_id: string;
  answers_json: string;
  submitted_at: string;
  user_agent_or_meta: string | null;
}

function seedInitialSurveys() {
  const countRow = db.prepare('SELECT COUNT(*) AS count FROM surveys').get() as { count: number };
  if (countRow.count > 0) return;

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
      label: '特に役立っている機能（複数選択可）',
      required: false,
      options: ['パーマリンク管理', 'リアルタイム集計', 'CSVエクスポート', '回答期限設定'],
    },
    {
      id: 'q_comment',
      type: 'text',
      label: '改善してほしい点やご要望があればお聞かせください',
      required: false,
      placeholder: '自由にご記入ください',
    },
  ];

  db.prepare(
    `INSERT INTO surveys (id, slug, title, description, questions_json, status, closes_at, created_at, updated_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`
  ).run(
    survey1Id,
    'csat-2026',
    '2026年 サービス顧客満足度アンケート',
    'より良いプロダクト体験をお届けするため、2分程度で回答できるアンケートへのご協力をお願いいたします。',
    JSON.stringify(survey1Questions),
    'published',
    nextMonth,
    oneWeekAgo,
    twoDaysAgo
  );

  const sampleResponses = [
    {
      answers: {
        q_satisfaction: 5,
        q_usage: '毎日',
        q_features: ['パーマリンク管理', 'リアルタイム集計', 'CSVエクスポート'],
        q_comment: 'パーマリンクを変更しても過去の回答データが消えない点が非常に安心です。',
      },
      offsetHours: 36,
      meta: 'JP | Mozilla/5.0 (Macintosh; Intel Mac OS X)',
    },
    {
      answers: {
        q_satisfaction: 4,
        q_usage: '週に数回',
        q_features: ['リアルタイム集計', '回答期限設定'],
        q_comment: '集計グラフが見やすく、社内共有がスムーズになりました。',
      },
      offsetHours: 20,
      meta: 'JP | Mozilla/5.0 (iPhone; CPU iPhone OS 18_0)',
    },
    {
      answers: {
        q_satisfaction: 5,
        q_usage: '毎日',
        q_features: ['パーマリンク管理', 'CSVエクスポート'],
        q_comment: 'Excelで文字化けしないBOM付きCSVが出力できるのが助かります。',
      },
      offsetHours: 6,
      meta: 'JP | Mozilla/5.0 (Windows NT 10.0; Win64; x64)',
    },
    {
      answers: {
        q_satisfaction: 3,
        q_usage: '月に数回',
        q_features: ['回答期限設定'],
        q_comment: '質問の並び替え操作がさらに軽快になると嬉しいです。',
      },
      offsetHours: 2,
      meta: 'JP | Mozilla/5.0 (Linux; Android 15)',
    },
  ];

  const insertResp = db.prepare(
    `INSERT INTO responses (id, survey_id, answers_json, submitted_at, user_agent_or_meta)
     VALUES (?, ?, ?, ?, ?)`
  );
  for (const item of sampleResponses) {
    insertResp.run(
      crypto.randomUUID(),
      survey1Id,
      JSON.stringify(item.answers),
      new Date(now.getTime() - item.offsetHours * 3600 * 1000).toISOString(),
      item.meta
    );
  }

  const survey2Id = crypto.randomUUID();
  const survey2Questions: Question[] = [
    {
      id: 'q_role',
      type: 'single_choice',
      label: '担当領域を選択してください',
      required: true,
      options: ['フロントエンド', 'バックエンド / エッジ', 'インフラ / SRE', 'プロダクトデザイン'],
    },
    {
      id: 'q_deploy_score',
      type: 'rating',
      label: '現在のデプロイ体験（速度・安定性）の満足度',
      required: true,
      minRating: 1,
      maxRating: 5,
      minLabel: '課題が多い',
      maxLabel: '非常に快適',
    },
    {
      id: 'q_notes',
      type: 'text',
      label: '開発環境で改善したいボトルネック',
      required: false,
      placeholder: '例: ビルド時間、テストの安定性など',
    },
  ];

  db.prepare(
    `INSERT INTO surveys (id, slug, title, description, questions_json, status, closes_at, created_at, updated_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`
  ).run(
    survey2Id,
    'devx-survey-2026',
    '開発者体験（DevX）四半期サーベイ',
    'エッジ基盤・CI/CDの快適さを把握するための社内向けアンケートです。',
    JSON.stringify(survey2Questions),
    'draft',
    null,
    twoDaysAgo,
    twoDaysAgo
  );
}

seedInitialSurveys();

function hashPasswordScrypt(password: string, existingSalt?: string): string {
  const salt = existingSalt || crypto.randomBytes(16).toString('hex');
  const derived = crypto.scryptSync(password, salt, 64).toString('hex');
  return `scrypt$${salt}$${derived}`;
}

function verifyPasswordScrypt(password: string, stored: string): boolean {
  const parts = stored.split('$');
  if (parts.length !== 3 || parts[0] !== 'scrypt') return false;
  const candidate = hashPasswordScrypt(password, parts[1]);
  const a = Buffer.from(candidate, 'utf-8');
  const b = Buffer.from(stored, 'utf-8');
  return a.length === b.length && crypto.timingSafeEqual(a, b);
}

function timingSafeCompareText(a: string, b: string): boolean {
  const bufA = crypto.createHash('sha256').update(a).digest();
  const bufB = crypto.createHash('sha256').update(b).digest();
  return crypto.timingSafeEqual(bufA, bufB);
}

function signAdminToken(): string {
  const payload = Buffer.from(
    JSON.stringify({
      role: 'admin',
      iat: Date.now(),
      exp: Date.now() + TOKEN_TTL_MS,
    }),
    'utf-8'
  ).toString('base64url');
  const sig = crypto.createHmac('sha256', SESSION_SECRET).update(payload).digest('base64url');
  return `${payload}.${sig}`;
}

function verifyAdminToken(token: string): boolean {
  const dot = token.indexOf('.');
  if (dot <= 0) return false;
  const payload = token.slice(0, dot);
  const sig = token.slice(dot + 1);
  const expected = crypto.createHmac('sha256', SESSION_SECRET).update(payload).digest('base64url');
  const a = Buffer.from(sig, 'utf-8');
  const b = Buffer.from(expected, 'utf-8');
  if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) return false;
  try {
    const parsed = JSON.parse(Buffer.from(payload, 'base64url').toString('utf-8')) as {
      role?: string;
      exp?: number;
    };
    return parsed.role === 'admin' && typeof parsed.exp === 'number' && parsed.exp > Date.now();
  } catch {
    return false;
  }
}

function getAuthState(req: express.Request) {
  const cfEmail = req.header('Cf-Access-Authenticated-User-Email');
  const envPass = process.env.ADMIN_PASSCODE?.trim();
  const claimed = db
    .prepare('SELECT value FROM admin_config WHERE key = ?')
    .get('admin_password_hash') as { value: string } | undefined;

  const authMode: 'env' | 'claimed' | 'cf-access' | 'unclaimed' = cfEmail
    ? 'cf-access'
    : envPass
      ? 'env'
      : claimed?.value
        ? 'claimed'
        : 'unclaimed';

  let authenticated = false;
  if (cfEmail) {
    authenticated = true;
  } else {
    const authHeader = req.header('Authorization') ?? '';
    if (authHeader.startsWith('Bearer ')) {
      authenticated = verifyAdminToken(authHeader.slice(7).trim());
    }
  }

  return {
    configured: authMode !== 'unclaimed',
    authenticated,
    authMode,
    userEmail: cfEmail ?? undefined,
    envPass: envPass ?? null,
    claimedHash: claimed?.value ?? null,
  };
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
  fromName: '関原賢樹　統計システム',
  defaultRecipients: [],
  updatedAt: null,
};

function deriveSmtpEncryptionKey(): Buffer {
  const master = process.env.SMTP_ENCRYPTION_KEY?.trim() || SESSION_SECRET;
  const raw = crypto.hkdfSync(
    'sha256',
    Buffer.from(master, 'utf-8'),
    Buffer.from('kikuform-smtp-salt-v1', 'utf-8'),
    Buffer.from('aes-256-gcm-v1', 'utf-8'),
    32
  );
  return Buffer.from(raw);
}

function encryptSecretAesGcm(plaintext: string): string {
  const key = deriveSmtpEncryptionKey();
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv('aes-256-gcm', key, iv);
  const encrypted = Buffer.concat([cipher.update(plaintext, 'utf-8'), cipher.final()]);
  const tag = cipher.getAuthTag();
  return `aes256gcm$${iv.toString('base64url')}$${tag.toString('base64url')}$${encrypted.toString('base64url')}`;
}

function decryptSecretResult(
  stored: string | null | undefined
): { ok: boolean; value: string; reason?: string } {
  if (!stored) return { ok: true, value: '' };
  const parts = stored.split('$');
  if (parts.length !== 4 || parts[0] !== 'aes256gcm') {
    return { ok: false, value: '', reason: 'invalid_format' };
  }
  try {
    const key = deriveSmtpEncryptionKey();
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

function loadSmtpLastError(): { message: string; occurredAt: string } | null {
  const row = db
    .prepare('SELECT value, updated_at FROM admin_config WHERE key = ?')
    .get('smtp_last_error') as { value: string; updated_at: string } | undefined;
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

function saveSmtpLastError(message: string): void {
  const now = new Date().toISOString();
  db.prepare(
    `INSERT INTO admin_config (key, value, updated_at)
     VALUES (?, ?, ?)
     ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at`
  ).run('smtp_last_error', JSON.stringify({ message, occurredAt: now }), now);
}

function clearSmtpLastError(): void {
  db.prepare('DELETE FROM admin_config WHERE key = ?').run('smtp_last_error');
}

function formatSmtpErrorMessage(err: unknown): string {
  const raw = err instanceof Error ? err.message : String(err || 'SMTP接続に失敗しました。');
  if (/wrong version number|tls_validate_record_header|packet length too long|ssl3_get_record|EPROTO/i.test(raw)) {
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

function loadStoredSmtpConfig(): StoredSmtpConfig {
  const row = db.prepare('SELECT value, updated_at FROM admin_config WHERE key = ?').get('smtp_config') as
    | { value: string; updated_at: string }
    | undefined;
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
      fromName: typeof parsed.fromName === 'string' && parsed.fromName ? parsed.fromName : '関原賢樹　統計システム',
      defaultRecipients: Array.isArray(parsed.defaultRecipients)
        ? parsed.defaultRecipients.filter((e): e is string => typeof e === 'string')
        : [],
      updatedAt: row.updated_at || parsed.updatedAt || null,
    };
  } catch {
    return { ...DEFAULT_SMTP_CONFIG };
  }
}

function toSmtpSettingsView(cfg: StoredSmtpConfig): SmtpSettingsView {
  const dec = decryptSecretResult(cfg.passwordEnc);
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
    updatedAt: cfg.updatedAt,
    lastDeliveryError: loadSmtpLastError(),
  };
}

const SMTP_HOST_RE = /^[a-zA-Z0-9.-]{1,253}$/;
const BLOCKED_SMTP_HOSTS = new Set(['169.254.169.254', 'metadata.google.internal', 'metadata']);

function validateSmtpPayload(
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
  const port = Number.isInteger(portRaw) && portRaw >= 1 && portRaw <= 65535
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
      : '関原賢樹　統計システム';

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
    nextPasswordEnc = encryptSecretAesGcm(rawBody.password);
  }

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
      updatedAt: new Date().toISOString(),
    },
  };
}

function buildNodemailerTransport(cfg: StoredSmtpConfig) {
  const dec = decryptSecretResult(cfg.passwordEnc);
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

async function dispatchSurveyNotificationEmail(
  survey: Survey,
  responseId: string,
  submittedAt: string,
  answers: Record<string, AnswerValue>
): Promise<void> {
  const cfg = loadStoredSmtpConfig();
  if (!cfg.enabled || !cfg.host || !cfg.fromEmail) return;
  if (survey.notification && survey.notification.enabled === false) return;

  const recipients =
    survey.notification?.recipientEmails && survey.notification.recipientEmails.length > 0
      ? survey.notification.recipientEmails
      : cfg.defaultRecipients;
  if (recipients.length === 0) return;

  const { subject, text, attachments } = buildPlainTextNotificationEmail(
    survey,
    responseId,
    submittedAt,
    answers
  );

  const transporter = buildNodemailerTransport(cfg);
  const fromHeader = cfg.fromName
    ? `"${sanitizeHeaderLine(cfg.fromName).replace(/"/g, '')}" <${cfg.fromEmail}>`
    : cfg.fromEmail;

  await transporter.sendMail({
    from: fromHeader,
    to: recipients.join(', '),
    subject,
    text,
    attachments: attachments.map((att) => ({
      filename: att.filename,
      content: Buffer.from(att.base64Content, 'base64'),
      contentType: att.contentType,
    })),
  });
  clearSmtpLastError();
}

function mapSurveyRow(row: SurveyRow): Survey {
  const { sections, questions, notification } = deserializeSurveyPayload(row.questions_json);
  return {
    id: row.id,
    slug: row.slug,
    title: row.title,
    description: row.description ?? '',
    sections,
    questions,
    notification,
    status: row.status,
    closesAt: row.closes_at ?? null,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
    responseCount: typeof row.response_count === 'number' ? row.response_count : undefined,
  };
}

function mapResponseRow(row: ResponseRow): SurveyResponseRecord {
  let answers: Record<string, AnswerValue> = {};
  try {
    answers = JSON.parse(row.answers_json) as Record<string, AnswerValue>;
  } catch {
    answers = {};
  }
  return {
    id: row.id,
    surveyId: row.survey_id,
    answers,
    submittedAt: row.submitted_at,
    userAgentOrMeta: row.user_agent_or_meta ?? null,
  };
}

function allocateUniqueSlug(requested?: string): string {
  if (requested && requested.trim()) {
    return requested.trim().toLowerCase();
  }
  for (let i = 0; i < 10; i++) {
    const candidate = generateRandomSlug(8);
    const exists = db.prepare('SELECT id FROM surveys WHERE slug = ?').get(candidate) as
      | { id: string }
      | undefined;
    if (!exists) return candidate;
  }
  return `${generateRandomSlug(6)}-${Date.now().toString(36).slice(-4)}`;
}

async function startServer() {
  const app = express();
  app.use(express.json({ limit: '45mb' }));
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
      next(err);
    }
  );

  const requireAdmin: express.RequestHandler = (req, res, next) => {
    const auth = getAuthState(req);
    if (!auth.authenticated) {
      res.status(401).json({ error: '管理者認証が必要です。' });
      return;
    }
    next();
  };

  // Auth routes
  app.get('/api/auth/status', (req, res) => {
    const auth = getAuthState(req);
    res.setHeader('Cache-Control', 'no-store');
    res.json({
      configured: auth.configured,
      authenticated: auth.authenticated,
      authMode: auth.authMode,
      userEmail: auth.userEmail,
    });
  });

  app.post('/api/auth/setup', (req, res) => {
    const auth = getAuthState(req);
    if (auth.configured) {
      res.status(409).json({ error: '管理者パスワードは既に設定済みです。' });
      return;
    }
    const password = typeof req.body?.password === 'string' ? req.body.password : '';
    if (password.length < 8 || password.length > 128) {
      res.status(400).json({ error: 'パスワードは8〜128文字で入力してください。' });
      return;
    }
    const hashed = hashPasswordScrypt(password);
    const result = db
      .prepare('INSERT OR IGNORE INTO admin_config (key, value, updated_at) VALUES (?, ?, ?)')
      .run('admin_password_hash', hashed, new Date().toISOString());
    if (!result.changes) {
      res.status(409).json({ error: '管理者パスワードは既に設定済みです。' });
      return;
    }
    res.status(201).json({ token: signAdminToken(), authMode: 'claimed' });
  });

  app.post('/api/auth/login', (req, res) => {
    const auth = getAuthState(req);
    if (!auth.configured) {
      res.status(400).json({ error: '先に管理者パスワードを初期設定してください。' });
      return;
    }
    if (auth.authMode === 'cf-access') {
      res.json({ token: signAdminToken(), authMode: 'cf-access' });
      return;
    }
    const password = typeof req.body?.password === 'string' ? req.body.password : '';
    if (!password) {
      res.status(400).json({ error: 'パスワードを入力してください。' });
      return;
    }
    let valid = false;
    if (auth.envPass) {
      valid = timingSafeCompareText(password, auth.envPass);
    } else if (auth.claimedHash) {
      valid = verifyPasswordScrypt(password, auth.claimedHash);
    }
    if (!valid) {
      res.status(401).json({ error: 'パスワードが正しくありません。' });
      return;
    }
    res.json({ token: signAdminToken(), authMode: auth.authMode });
  });

  // Public respondent routes (permalink-only)
  app.get('/api/s/:slug', (req, res) => {
    const slug = String(req.params.slug || '').toLowerCase();
    const row = db
      .prepare(
        `SELECT id, slug, title, description, questions_json, status, closes_at, created_at, updated_at
         FROM surveys WHERE slug = ?`
      )
      .get(slug) as SurveyRow | undefined;

    if (!row) {
      res.status(404).json({ error: '指定されたアンケートが見つかりませんでした。' });
      return;
    }
    const survey = mapSurveyRow(row);
    const expired = isSurveyExpired(survey.closesAt);
    let reason: 'ok' | 'draft' | 'closed' | 'expired' = 'ok';
    if (survey.status === 'draft') reason = 'draft';
    else if (survey.status === 'closed') reason = 'closed';
    else if (expired) reason = 'expired';

    res.json({
      available: reason === 'ok',
      reason,
      survey: {
        id: survey.id,
        slug: survey.slug,
        title: survey.title,
        description: survey.description,
        status: survey.status,
        closesAt: survey.closesAt,
        sections: reason === 'ok' ? survey.sections ?? [] : [],
        questions: reason === 'ok' ? survey.questions : [],
      },
    });
  });

  app.post('/api/s/:slug/responses', (req, res) => {
    const slug = String(req.params.slug || '').toLowerCase();
    const row = db
      .prepare(
        `SELECT id, slug, title, description, questions_json, status, closes_at, created_at, updated_at
         FROM surveys WHERE slug = ?`
      )
      .get(slug) as SurveyRow | undefined;

    if (!row) {
      res.status(404).json({ error: 'アンケートが見つかりませんでした。' });
      return;
    }
    const survey = mapSurveyRow(row);
    if (survey.status !== 'published') {
      res.status(403).json({ error: 'このアンケートは現在回答を受け付けていません。' });
      return;
    }
    if (isSurveyExpired(survey.closesAt)) {
      res.status(403).json({ error: 'このアンケートの回答期限は終了しました。' });
      return;
    }
    const validation = validateSubmittedAnswers(survey.questions, req.body?.answers, survey.sections);
    if (!validation.valid) {
      res.status(400).json({
        error: '未入力の必須項目、または不正な回答があります。',
        fieldErrors: validation.fieldErrors,
      });
      return;
    }

    const responseId = crypto.randomUUID();
    const submittedAt = new Date().toISOString();
    const ua = (req.header('User-Agent') ?? '').slice(0, 240);

    db.prepare(
      `INSERT INTO responses (id, survey_id, answers_json, submitted_at, user_agent_or_meta)
       VALUES (?, ?, ?, ?, ?)`
    ).run(responseId, survey.id, JSON.stringify(validation.answers), submittedAt, ua || null);

    void dispatchSurveyNotificationEmail(survey, responseId, submittedAt, validation.answers).catch(
      (err) => {
        const msg = formatSmtpErrorMessage(err);
        saveSmtpLastError(msg);
        console.warn(`Survey email notification deferred/failed for ${survey.id}: ${msg}`);
      }
    );

    res.status(201).json({ id: responseId, surveyId: survey.id, submittedAt });
  });

  // Admin SMTP configuration routes (credentials stored encrypted with AES-256-GCM; never returned)
  app.get('/api/admin/smtp', requireAdmin, (_req, res) => {
    const cfg = loadStoredSmtpConfig();
    res.json({ settings: toSmtpSettingsView(cfg) });
  });

  app.put('/api/admin/smtp', requireAdmin, async (req, res) => {
    const existing = loadStoredSmtpConfig();
    const check = validateSmtpPayload(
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
        const transporter = buildNodemailerTransport(check.config);
        await transporter.verify();
      } catch (err) {
        res.status(400).json({ error: formatSmtpErrorMessage(err) });
        return;
      }
    }

    const now = check.config.updatedAt || new Date().toISOString();
    db.prepare(
      `INSERT INTO admin_config (key, value, updated_at)
       VALUES (?, ?, ?)
       ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at`
    ).run('smtp_config', JSON.stringify(check.config), now);
    clearSmtpLastError();

    res.json({ settings: toSmtpSettingsView(check.config) });
  });

  app.post('/api/admin/smtp/test', requireAdmin, async (req, res) => {
    const body = req.body && typeof req.body === 'object' ? (req.body as Record<string, unknown>) : {};
    const testRecipientRaw =
      typeof body.testRecipient === 'string' ? body.testRecipient.trim().toLowerCase() : '';
    if (!testRecipientRaw || !STRICT_EMAIL_RE.test(testRecipientRaw)) {
      res.status(400).json({ error: '有効なテスト送信先メールアドレスを入力してください。' });
      return;
    }

    const existing = loadStoredSmtpConfig();
    const check = validateSmtpPayload(body, existing, true);
    if (!check.valid || !check.config) {
      res.status(400).json({ error: check.error || 'SMTP設定が不正です。' });
      return;
    }

    try {
      const transporter = buildNodemailerTransport(check.config);
      const fromHeader = check.config.fromName
        ? `"${sanitizeHeaderLine(check.config.fromName).replace(/"/g, '')}" <${check.config.fromEmail}>`
        : check.config.fromEmail;
      const nowJa = new Date().toLocaleString('ja-JP', { timeZone: 'Asia/Tokyo', hour12: false });
      const info = await transporter.sendMail({
        from: fromHeader,
        to: testRecipientRaw,
        subject: '【テスト送信】関原賢樹　統計システム SMTP連携確認',
        text: [
          'このメールは「関原賢樹　統計システム」のSMTP設定テスト送信です。',
          '',
          `送信日時: ${nowJa}`,
          `SMTPホスト: ${check.config.host}:${check.config.port}`,
          `暗号化方式: ${check.config.security.toUpperCase()}`,
          '',
          '回答受信時にはこの形式でプレーンテキスト本文と添付ファイルが送信されます。',
        ].join('\r\n'),
      });
      clearSmtpLastError();
      res.json({ sent: true, recipient: testRecipientRaw, messageId: info.messageId });
    } catch (err) {
      const msg = formatSmtpErrorMessage(err);
      res.status(502).json({ error: `SMTPテスト送信に失敗しました: ${msg}` });
    }
  });

  // Admin routes
  app.get('/api/admin/surveys/check-slug', requireAdmin, (req, res) => {
    const rawSlug = String(req.query.slug ?? '');
    const excludeId = String(req.query.excludeId ?? '');
    const fmt = validateSlugFormat(rawSlug);
    if (!fmt.valid) {
      res.json({ valid: false, available: false, normalized: fmt.normalized, reason: fmt.reason });
      return;
    }
    const existing = db.prepare('SELECT id FROM surveys WHERE slug = ?').get(fmt.normalized) as
      | { id: string }
      | undefined;
    const available = !existing || (excludeId !== '' && existing.id === excludeId);
    res.json({
      valid: true,
      available,
      normalized: fmt.normalized,
      reason: available ? undefined : 'このパーマリンクは別のアンケートで既に使用されています。',
    });
  });

  app.get('/api/admin/surveys', requireAdmin, (_req, res) => {
    const rows = db
      .prepare(
        `SELECT s.*, COUNT(r.id) AS response_count
         FROM surveys s
         LEFT JOIN responses r ON r.survey_id = s.id
         GROUP BY s.id
         ORDER BY s.updated_at DESC`
      )
      .all() as unknown as SurveyRow[];
    res.json({ surveys: rows.map(mapSurveyRow) });
  });

  app.post('/api/admin/surveys', requireAdmin, (req, res) => {
    const title = typeof req.body?.title === 'string' ? req.body.title.trim() : '';
    if (!title) {
      res.status(400).json({ error: 'アンケートタイトルを入力してください。' });
      return;
    }
    const description = typeof req.body?.description === 'string' ? req.body.description.trim() : '';
    const status: SurveyStatus =
      req.body?.status === 'draft' || req.body?.status === 'closed' ? req.body.status : 'published';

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
    const notifCheck = validateSurveyNotification(req.body?.notification);
    if (!notifCheck.valid) {
      res.status(400).json({ error: notifCheck.error });
      return;
    }

    let slug: string;
    if (typeof req.body?.slug === 'string' && req.body.slug.trim()) {
      const fmt = validateSlugFormat(req.body.slug);
      if (!fmt.valid) {
        res.status(400).json({ error: fmt.reason });
        return;
      }
      const dup = db.prepare('SELECT id FROM surveys WHERE slug = ?').get(fmt.normalized);
      if (dup) {
        res.status(409).json({ error: 'このパーマリンクは既に使用されています。' });
        return;
      }
      slug = fmt.normalized;
    } else {
      slug = allocateUniqueSlug();
    }

    const id = crypto.randomUUID();
    const now = new Date().toISOString();
    const payloadJson = serializeSurveyPayload(qCheck.sanitized, sections, notifCheck.notification);

    try {
      const info = db
        .prepare(
          `INSERT INTO surveys (id, slug, title, description, questions_json, status, closes_at, created_at, updated_at)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`
        )
        .run(id, slug, title, description, payloadJson, status, closesAt, now, now);

      if (!info.changes) {
        res.status(500).json({ error: 'データベースへの保存に失敗しました。' });
        return;
      }

      const created = db.prepare('SELECT * FROM surveys WHERE id = ?').get(id) as
        | SurveyRow
        | undefined;
      res.status(201).json({
        survey: created
          ? mapSurveyRow({ ...created, response_count: 0 })
          : {
              id,
              slug,
              title,
              description,
              sections,
              questions: qCheck.sanitized,
              notification: notifCheck.notification,
              status,
              closesAt,
              createdAt: now,
              updatedAt: now,
              responseCount: 0,
            },
      });
    } catch (err) {
      const message = err instanceof Error ? err.message : '';
      if (message.includes('UNIQUE constraint failed')) {
        res.status(409).json({ error: 'このパーマリンクは既に使用されています。' });
        return;
      }
      console.error('Failed to insert survey:', err);
      res.status(500).json({ error: 'データベースへの保存中にエラーが発生しました。' });
    }
  });

  app.get('/api/admin/surveys/:id', requireAdmin, (req, res) => {
    const row = db
      .prepare(
        `SELECT s.*, COUNT(r.id) AS response_count
         FROM surveys s LEFT JOIN responses r ON r.survey_id = s.id
         WHERE s.id = ? GROUP BY s.id`
      )
      .get(req.params.id) as SurveyRow | undefined;
    if (!row) {
      res.status(404).json({ error: 'アンケートが見つかりませんでした。' });
      return;
    }
    res.json({ survey: mapSurveyRow(row) });
  });

  app.put('/api/admin/surveys/:id', requireAdmin, (req, res) => {
    const surveyId = String(req.params.id);
    const existing = db.prepare('SELECT * FROM surveys WHERE id = ?').get(surveyId) as
      | SurveyRow
      | undefined;
    if (!existing) {
      res.status(404).json({ error: 'アンケートが見つかりませんでした。' });
      return;
    }
    const title = typeof req.body?.title === 'string' ? req.body.title.trim() : '';
    if (!title) {
      res.status(400).json({ error: 'アンケートタイトルを入力してください。' });
      return;
    }
    const description = typeof req.body?.description === 'string' ? req.body.description.trim() : '';
    const status: SurveyStatus =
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
    const notifCheck = validateSurveyNotification(req.body?.notification);
    if (!notifCheck.valid) {
      res.status(400).json({ error: notifCheck.error });
      return;
    }

    let nextSlug = existing.slug;
    if (typeof req.body?.slug === 'string') {
      const fmt = validateSlugFormat(req.body.slug);
      if (!fmt.valid) {
        res.status(400).json({ error: fmt.reason });
        return;
      }
      if (fmt.normalized !== existing.slug) {
        const dup = db
          .prepare('SELECT id FROM surveys WHERE slug = ? AND id != ?')
          .get(fmt.normalized, surveyId);
        if (dup) {
          res.status(409).json({ error: 'このパーマリンクは既に使用されています。' });
          return;
        }
        nextSlug = fmt.normalized;
      }
    }

    const now = new Date().toISOString();
    try {
      db.prepare(
        `UPDATE surveys
         SET slug = ?, title = ?, description = ?, questions_json = ?, status = ?, closes_at = ?, updated_at = ?
         WHERE id = ?`
      ).run(
        nextSlug,
        title,
        description,
        serializeSurveyPayload(qCheck.sanitized, sections, notifCheck.notification),
        status,
        closesAt,
        now,
        surveyId
      );

      const updated = db
        .prepare(
          `SELECT s.*, COUNT(r.id) AS response_count
           FROM surveys s LEFT JOIN responses r ON r.survey_id = s.id
           WHERE s.id = ? GROUP BY s.id`
        )
        .get(surveyId) as unknown as SurveyRow;
      res.json({ survey: mapSurveyRow(updated) });
    } catch (err) {
      const message = err instanceof Error ? err.message : '';
      if (message.includes('UNIQUE constraint failed')) {
        res.status(409).json({ error: 'このパーマリンクは既に使用されています。' });
        return;
      }
      console.error('Failed to update survey:', err);
      res.status(500).json({ error: 'データベースの更新中にエラーが発生しました。' });
    }
  });

  app.patch('/api/admin/surveys/:id/status', requireAdmin, (req, res) => {
    const status = req.body?.status;
    if (status !== 'draft' && status !== 'published' && status !== 'closed') {
      res.status(400).json({ error: 'ステータス値が不正です。' });
      return;
    }
    const now = new Date().toISOString();
    const info = db
      .prepare('UPDATE surveys SET status = ?, updated_at = ? WHERE id = ?')
      .run(status, now, req.params.id);
    if (!info.changes) {
      res.status(404).json({ error: 'アンケートが見つかりませんでした。' });
      return;
    }
    res.json({ id: req.params.id, status, updatedAt: now });
  });

  app.delete('/api/admin/surveys/:id', requireAdmin, (req, res) => {
    const info = db.prepare('DELETE FROM surveys WHERE id = ?').run(req.params.id);
    if (!info.changes) {
      res.status(404).json({ error: 'アンケートが見つかりませんでした。' });
      return;
    }
    res.json({ deleted: true });
  });

  app.get('/api/admin/surveys/:id/responses', requireAdmin, (req, res) => {
    const surveyRow = db.prepare('SELECT * FROM surveys WHERE id = ?').get(req.params.id) as
      | SurveyRow
      | undefined;
    if (!surveyRow) {
      res.status(404).json({ error: 'アンケートが見つかりませんでした。' });
      return;
    }
    const rows = db
      .prepare('SELECT * FROM responses WHERE survey_id = ? ORDER BY submitted_at DESC')
      .all(req.params.id) as unknown as ResponseRow[];
    const survey = mapSurveyRow({ ...surveyRow, response_count: rows.length });
    const responses = rows.map(mapResponseRow);
    const questions = buildSurveyAnalytics(survey, responses);
    const dailyTrend = buildDailyTrend(responses);
    res.json({
      survey,
      totalResponses: responses.length,
      lastSubmittedAt: responses[0]?.submittedAt ?? null,
      dailyTrend,
      questions,
      responses,
    });
  });

  app.get('/api/admin/surveys/:id/export.csv', requireAdmin, (req, res) => {
    const surveyRow = db.prepare('SELECT * FROM surveys WHERE id = ?').get(req.params.id) as
      | SurveyRow
      | undefined;
    if (!surveyRow) {
      res.status(404).json({ error: 'アンケートが見つかりませんでした。' });
      return;
    }
    const rows = db
      .prepare('SELECT * FROM responses WHERE survey_id = ? ORDER BY submitted_at DESC')
      .all(req.params.id) as unknown as ResponseRow[];
    const survey = mapSurveyRow(surveyRow);
    const responses = rows.map(mapResponseRow);
    const csv = buildSurveyCsv(survey, responses);
    const safeFilename = survey.slug.replace(/[^a-z0-9-_]/gi, '_') || 'survey';

    res.setHeader('Content-Type', 'text/csv; charset=utf-8');
    res.setHeader('Content-Disposition', `attachment; filename="${safeFilename}-responses.csv"`);
    res.setHeader('Cache-Control', 'no-store');
    res.send(csv);
  });

  app.get('/api/admin/surveys/:id/export.xlsx', requireAdmin, (req, res) => {
    const surveyRow = db.prepare('SELECT * FROM surveys WHERE id = ?').get(req.params.id) as
      | SurveyRow
      | undefined;
    if (!surveyRow) {
      res.status(404).json({ error: 'アンケートが見つかりませんでした。' });
      return;
    }
    const rows = db
      .prepare('SELECT * FROM responses WHERE survey_id = ? ORDER BY submitted_at DESC')
      .all(req.params.id) as unknown as ResponseRow[];
    const survey = mapSurveyRow(surveyRow);
    const responses = rows.map(mapResponseRow);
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

  // Vite dev middleware or static production build
  if (process.env.NODE_ENV !== 'production') {
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distDir = path.resolve(process.cwd(), 'dist');
    app.use(express.static(distDir));
    app.get('*', (_req, res) => {
      res.sendFile(path.join(distDir, 'index.html'));
    });
  }

  app.listen(PORT, '0.0.0.0', () => {
    console.log(`KikuForm server listening on http://localhost:${PORT}`);
  });
}

startServer().catch((err) => {
  console.error('Failed to start server:', err);
  process.exit(1);
});
