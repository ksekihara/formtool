import fs from 'node:fs';
import path from 'node:path';

export type StorageMode = 'postgres' | 'turso' | 'sqlite' | 'ephemeral-tmp';

export interface DbRunResult {
  changes: number;
}

export interface DbAdapter {
  mode: StorageMode;
  storageWarning: string | null;
  queryAll<T = Record<string, unknown>>(sql: string, params?: unknown[]): Promise<T[]>;
  queryOne<T = Record<string, unknown>>(sql: string, params?: unknown[]): Promise<T | undefined>;
  execute(sql: string, params?: unknown[]): Promise<DbRunResult>;
  execSchema(): Promise<void>;
}

const POSTGRES_SCHEMA_SQL = `
CREATE TABLE IF NOT EXISTS surveys (
  id TEXT PRIMARY KEY,
  slug TEXT NOT NULL UNIQUE,
  title TEXT NOT NULL,
  description TEXT NOT NULL DEFAULT '',
  questions_json TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'published' CHECK (status IN ('draft', 'published', 'closed')),
  closes_at TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_surveys_slug ON surveys(slug);
CREATE INDEX IF NOT EXISTS idx_surveys_status_updated ON surveys(status, updated_at DESC);

CREATE TABLE IF NOT EXISTS responses (
  id TEXT PRIMARY KEY,
  survey_id TEXT NOT NULL REFERENCES surveys(id) ON DELETE CASCADE,
  answers_json TEXT NOT NULL,
  submitted_at TEXT NOT NULL,
  user_agent_or_meta TEXT
);
CREATE INDEX IF NOT EXISTS idx_responses_survey_submitted ON responses(survey_id, submitted_at DESC);

CREATE TABLE IF NOT EXISTS admin_config (
  key TEXT PRIMARY KEY,
  value TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS admin_users (
  id TEXT PRIMARY KEY,
  email TEXT NOT NULL UNIQUE,
  display_name TEXT NOT NULL DEFAULT '',
  avatar_url TEXT,
  password_hash TEXT NOT NULL,
  role TEXT NOT NULL DEFAULT 'admin' CHECK (role IN ('owner', 'admin')),
  is_active INTEGER NOT NULL DEFAULT 1,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  last_login_at TEXT
);
CREATE INDEX IF NOT EXISTS idx_admin_users_email ON admin_users(email);

CREATE TABLE IF NOT EXISTS survey_collaborators (
  id TEXT PRIMARY KEY,
  survey_id TEXT NOT NULL REFERENCES surveys(id) ON DELETE CASCADE,
  user_id TEXT NOT NULL REFERENCES admin_users(id) ON DELETE CASCADE,
  role TEXT NOT NULL DEFAULT 'editor' CHECK (role IN ('owner', 'editor')),
  permissions_json TEXT,
  invited_by_user_id TEXT,
  created_at TEXT NOT NULL,
  UNIQUE(survey_id, user_id)
);
CREATE INDEX IF NOT EXISTS idx_survey_collaborators_survey ON survey_collaborators(survey_id);
CREATE INDEX IF NOT EXISTS idx_survey_collaborators_user ON survey_collaborators(user_id);

CREATE TABLE IF NOT EXISTS uploaded_files (
  id TEXT PRIMARY KEY,
  survey_id TEXT NOT NULL REFERENCES surveys(id) ON DELETE CASCADE,
  question_id TEXT NOT NULL,
  file_name TEXT NOT NULL,
  mime_type TEXT NOT NULL,
  file_size INTEGER NOT NULL,
  total_chunks INTEGER NOT NULL,
  created_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_uploaded_files_survey ON uploaded_files(survey_id);

CREATE TABLE IF NOT EXISTS uploaded_file_chunks (
  file_id TEXT NOT NULL REFERENCES uploaded_files(id) ON DELETE CASCADE,
  chunk_index INTEGER NOT NULL,
  data_base64 TEXT NOT NULL,
  PRIMARY KEY (file_id, chunk_index)
);

CREATE TABLE IF NOT EXISTS survey_presence (
  survey_id TEXT NOT NULL REFERENCES surveys(id) ON DELETE CASCADE,
  client_id TEXT NOT NULL,
  user_id TEXT NOT NULL,
  email TEXT NOT NULL,
  display_name TEXT NOT NULL,
  avatar_url TEXT,
  color TEXT NOT NULL,
  focused_field TEXT,
  last_seen_at TEXT NOT NULL,
  PRIMARY KEY (survey_id, client_id)
);
CREATE INDEX IF NOT EXISTS idx_survey_presence_survey ON survey_presence(survey_id, last_seen_at DESC);

CREATE TABLE IF NOT EXISTS survey_payments (
  id TEXT PRIMARY KEY,
  survey_id TEXT NOT NULL REFERENCES surveys(id) ON DELETE CASCADE,
  response_id TEXT NOT NULL REFERENCES responses(id) ON DELETE CASCADE,
  provider TEXT NOT NULL DEFAULT 'stripe',
  stripe_session_id TEXT UNIQUE,
  stripe_payment_intent_id TEXT,
  receipt_number TEXT NOT NULL UNIQUE,
  amount INTEGER NOT NULL,
  currency TEXT NOT NULL DEFAULT 'jpy',
  tax_rate_percent INTEGER NOT NULL DEFAULT 10,
  item_name TEXT NOT NULL DEFAULT '',
  customer_name TEXT,
  customer_email TEXT,
  status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'paid', 'failed', 'cancelled', 'refunded')),
  paid_at TEXT,
  receipt_email_sent_at TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_survey_payments_survey ON survey_payments(survey_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_survey_payments_response ON survey_payments(response_id);
CREATE INDEX IF NOT EXISTS idx_survey_payments_intent ON survey_payments(stripe_payment_intent_id);

CREATE TABLE IF NOT EXISTS password_reset_codes (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES admin_users(id) ON DELETE CASCADE,
  email TEXT NOT NULL,
  code_hash TEXT NOT NULL,
  expires_at TEXT NOT NULL,
  attempts INTEGER NOT NULL DEFAULT 0,
  used_at TEXT,
  created_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_password_reset_codes_email ON password_reset_codes(email, created_at DESC);

CREATE TABLE IF NOT EXISTS admin_passkeys (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES admin_users(id) ON DELETE CASCADE,
  credential_id TEXT NOT NULL UNIQUE,
  public_key TEXT NOT NULL,
  counter INTEGER NOT NULL DEFAULT 0,
  transports_json TEXT,
  device_name TEXT NOT NULL DEFAULT '',
  created_at TEXT NOT NULL,
  last_used_at TEXT
);
CREATE INDEX IF NOT EXISTS idx_admin_passkeys_user ON admin_passkeys(user_id);

CREATE TABLE IF NOT EXISTS webauthn_challenges (
  id TEXT PRIMARY KEY,
  purpose TEXT NOT NULL CHECK (purpose IN ('register', 'authenticate')),
  user_id TEXT,
  challenge TEXT NOT NULL,
  rp_id TEXT NOT NULL,
  origin TEXT NOT NULL,
  expires_at TEXT NOT NULL,
  created_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_webauthn_challenges_expires ON webauthn_challenges(expires_at);

CREATE TABLE IF NOT EXISTS personal_mail_accounts (
  user_id TEXT PRIMARY KEY REFERENCES admin_users(id) ON DELETE CASCADE,
  display_name TEXT NOT NULL DEFAULT '',
  email_address TEXT NOT NULL DEFAULT '',
  imap_host TEXT NOT NULL DEFAULT '',
  imap_port INTEGER NOT NULL DEFAULT 993,
  imap_secure INTEGER NOT NULL DEFAULT 1,
  imap_security TEXT NOT NULL DEFAULT 'tls',
  imap_mailbox TEXT NOT NULL DEFAULT 'INBOX',
  imap_user TEXT NOT NULL DEFAULT '',
  imap_pass_enc TEXT NOT NULL DEFAULT '',
  smtp_use_system INTEGER NOT NULL DEFAULT 1,
  smtp_host TEXT NOT NULL DEFAULT '',
  smtp_port INTEGER NOT NULL DEFAULT 587,
  smtp_secure INTEGER NOT NULL DEFAULT 0,
  smtp_security TEXT NOT NULL DEFAULT 'starttls',
  smtp_user TEXT NOT NULL DEFAULT '',
  smtp_pass_enc TEXT NOT NULL DEFAULT '',
  signature TEXT NOT NULL DEFAULT '',
  last_synced_at TEXT,
  last_sync_error TEXT,
  updated_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS personal_mail_messages (
  id TEXT PRIMARY KEY,
  owner_user_id TEXT NOT NULL REFERENCES admin_users(id) ON DELETE CASCADE,
  folder TEXT NOT NULL DEFAULT 'inbox' CHECK (folder IN ('inbox', 'sent', 'drafts', 'archive', 'trash')),
  message_id TEXT,
  imap_uid INTEGER,
  in_reply_to TEXT,
  references_header TEXT,
  from_name TEXT NOT NULL DEFAULT '',
  from_email TEXT NOT NULL DEFAULT '',
  to_emails_json TEXT NOT NULL DEFAULT '[]',
  cc_emails_json TEXT NOT NULL DEFAULT '[]',
  bcc_emails_json TEXT NOT NULL DEFAULT '[]',
  subject TEXT NOT NULL DEFAULT '',
  body_text TEXT NOT NULL DEFAULT '',
  body_html TEXT NOT NULL DEFAULT '',
  snippet TEXT NOT NULL DEFAULT '',
  attachments_json TEXT NOT NULL DEFAULT '[]',
  labels_json TEXT NOT NULL DEFAULT '[]',
  inbox_category TEXT NOT NULL DEFAULT '',
  security_meta_json TEXT NOT NULL DEFAULT '{}',
  is_read INTEGER NOT NULL DEFAULT 0,
  is_starred INTEGER NOT NULL DEFAULT 0,
  sent_at TEXT NOT NULL,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_personal_mail_folder ON personal_mail_messages(owner_user_id, folder, sent_at DESC);
CREATE INDEX IF NOT EXISTS idx_personal_mail_msgid ON personal_mail_messages(owner_user_id, message_id);

CREATE TABLE IF NOT EXISTS personal_mail_attachments (
  id TEXT PRIMARY KEY,
  message_id TEXT NOT NULL REFERENCES personal_mail_messages(id) ON DELETE CASCADE,
  owner_user_id TEXT NOT NULL REFERENCES admin_users(id) ON DELETE CASCADE,
  att_index INTEGER NOT NULL,
  filename TEXT NOT NULL,
  content_type TEXT NOT NULL DEFAULT 'application/octet-stream',
  file_size INTEGER NOT NULL DEFAULT 0,
  data_base64 TEXT NOT NULL,
  created_at TEXT NOT NULL,
  UNIQUE(message_id, att_index)
);
CREATE INDEX IF NOT EXISTS idx_personal_mail_att_msg ON personal_mail_attachments(message_id, owner_user_id);

CREATE TABLE IF NOT EXISTS personal_contacts (
  id TEXT PRIMARY KEY,
  owner_user_id TEXT NOT NULL REFERENCES admin_users(id) ON DELETE CASCADE,
  name TEXT NOT NULL DEFAULT '',
  email TEXT NOT NULL,
  company TEXT NOT NULL DEFAULT '',
  note TEXT NOT NULL DEFAULT '',
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
CREATE UNIQUE INDEX IF NOT EXISTS idx_personal_contacts_owner_email ON personal_contacts(owner_user_id, email);

CREATE TABLE IF NOT EXISTS personal_mail_templates (
  id TEXT PRIMARY KEY,
  owner_user_id TEXT NOT NULL REFERENCES admin_users(id) ON DELETE CASCADE,
  title TEXT NOT NULL,
  subject TEXT NOT NULL DEFAULT '',
  body_text TEXT NOT NULL DEFAULT '',
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_personal_mail_tpl_owner ON personal_mail_templates(owner_user_id);

CREATE TABLE IF NOT EXISTS calendar_events (
  id TEXT PRIMARY KEY,
  owner_user_id TEXT NOT NULL REFERENCES admin_users(id) ON DELETE CASCADE,
  title TEXT NOT NULL,
  description TEXT NOT NULL DEFAULT '',
  location TEXT NOT NULL DEFAULT '',
  start_at TEXT NOT NULL,
  end_at TEXT NOT NULL,
  all_day INTEGER NOT NULL DEFAULT 0,
  color TEXT NOT NULL DEFAULT '#004B34',
  category TEXT NOT NULL DEFAULT '',
  repeat_rule TEXT NOT NULL DEFAULT 'none',
  repeat_until TEXT,
  reminder_minutes INTEGER,
  source_mail_id TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_calendar_events_owner_start ON calendar_events(owner_user_id, start_at);
`;

const SQLITE_SCHEMA_SQL = `
PRAGMA foreign_keys = ON;

CREATE TABLE IF NOT EXISTS surveys (
  id TEXT PRIMARY KEY,
  slug TEXT NOT NULL UNIQUE,
  title TEXT NOT NULL,
  description TEXT NOT NULL DEFAULT '',
  questions_json TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'published' CHECK (status IN ('draft', 'published', 'closed')),
  closes_at TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_surveys_slug ON surveys(slug);
CREATE INDEX IF NOT EXISTS idx_surveys_status_updated ON surveys(status, updated_at DESC);

CREATE TABLE IF NOT EXISTS responses (
  id TEXT PRIMARY KEY,
  survey_id TEXT NOT NULL,
  answers_json TEXT NOT NULL,
  submitted_at TEXT NOT NULL,
  user_agent_or_meta TEXT,
  FOREIGN KEY (survey_id) REFERENCES surveys(id) ON DELETE CASCADE
);
CREATE INDEX IF NOT EXISTS idx_responses_survey_submitted ON responses(survey_id, submitted_at DESC);

CREATE TABLE IF NOT EXISTS admin_config (
  key TEXT PRIMARY KEY,
  value TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS admin_users (
  id TEXT PRIMARY KEY,
  email TEXT NOT NULL UNIQUE,
  display_name TEXT NOT NULL DEFAULT '',
  avatar_url TEXT,
  password_hash TEXT NOT NULL,
  role TEXT NOT NULL DEFAULT 'admin' CHECK (role IN ('owner', 'admin')),
  is_active INTEGER NOT NULL DEFAULT 1,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  last_login_at TEXT
);
CREATE INDEX IF NOT EXISTS idx_admin_users_email ON admin_users(email);

CREATE TABLE IF NOT EXISTS survey_collaborators (
  id TEXT PRIMARY KEY,
  survey_id TEXT NOT NULL,
  user_id TEXT NOT NULL,
  role TEXT NOT NULL DEFAULT 'editor' CHECK (role IN ('owner', 'editor')),
  permissions_json TEXT,
  invited_by_user_id TEXT,
  created_at TEXT NOT NULL,
  UNIQUE(survey_id, user_id),
  FOREIGN KEY (survey_id) REFERENCES surveys(id) ON DELETE CASCADE,
  FOREIGN KEY (user_id) REFERENCES admin_users(id) ON DELETE CASCADE
);
CREATE INDEX IF NOT EXISTS idx_survey_collaborators_survey ON survey_collaborators(survey_id);
CREATE INDEX IF NOT EXISTS idx_survey_collaborators_user ON survey_collaborators(user_id);

CREATE TABLE IF NOT EXISTS uploaded_files (
  id TEXT PRIMARY KEY,
  survey_id TEXT NOT NULL,
  question_id TEXT NOT NULL,
  file_name TEXT NOT NULL,
  mime_type TEXT NOT NULL,
  file_size INTEGER NOT NULL,
  total_chunks INTEGER NOT NULL,
  created_at TEXT NOT NULL,
  FOREIGN KEY (survey_id) REFERENCES surveys(id) ON DELETE CASCADE
);
CREATE INDEX IF NOT EXISTS idx_uploaded_files_survey ON uploaded_files(survey_id);

CREATE TABLE IF NOT EXISTS uploaded_file_chunks (
  file_id TEXT NOT NULL,
  chunk_index INTEGER NOT NULL,
  data_base64 TEXT NOT NULL,
  PRIMARY KEY (file_id, chunk_index),
  FOREIGN KEY (file_id) REFERENCES uploaded_files(id) ON DELETE CASCADE
);

CREATE TABLE IF NOT EXISTS survey_presence (
  survey_id TEXT NOT NULL,
  client_id TEXT NOT NULL,
  user_id TEXT NOT NULL,
  email TEXT NOT NULL,
  display_name TEXT NOT NULL,
  avatar_url TEXT,
  color TEXT NOT NULL,
  focused_field TEXT,
  last_seen_at TEXT NOT NULL,
  PRIMARY KEY (survey_id, client_id),
  FOREIGN KEY (survey_id) REFERENCES surveys(id) ON DELETE CASCADE
);
CREATE INDEX IF NOT EXISTS idx_survey_presence_survey ON survey_presence(survey_id, last_seen_at DESC);

CREATE TABLE IF NOT EXISTS survey_payments (
  id TEXT PRIMARY KEY,
  survey_id TEXT NOT NULL,
  response_id TEXT NOT NULL,
  provider TEXT NOT NULL DEFAULT 'stripe',
  stripe_session_id TEXT UNIQUE,
  stripe_payment_intent_id TEXT,
  receipt_number TEXT NOT NULL UNIQUE,
  amount INTEGER NOT NULL,
  currency TEXT NOT NULL DEFAULT 'jpy',
  tax_rate_percent INTEGER NOT NULL DEFAULT 10,
  item_name TEXT NOT NULL DEFAULT '',
  customer_name TEXT,
  customer_email TEXT,
  status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'paid', 'failed', 'cancelled', 'refunded')),
  paid_at TEXT,
  receipt_email_sent_at TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  FOREIGN KEY (survey_id) REFERENCES surveys(id) ON DELETE CASCADE,
  FOREIGN KEY (response_id) REFERENCES responses(id) ON DELETE CASCADE
);
CREATE INDEX IF NOT EXISTS idx_survey_payments_survey ON survey_payments(survey_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_survey_payments_response ON survey_payments(response_id);
CREATE INDEX IF NOT EXISTS idx_survey_payments_intent ON survey_payments(stripe_payment_intent_id);

CREATE TABLE IF NOT EXISTS password_reset_codes (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL,
  email TEXT NOT NULL,
  code_hash TEXT NOT NULL,
  expires_at TEXT NOT NULL,
  attempts INTEGER NOT NULL DEFAULT 0,
  used_at TEXT,
  created_at TEXT NOT NULL,
  FOREIGN KEY (user_id) REFERENCES admin_users(id) ON DELETE CASCADE
);
CREATE INDEX IF NOT EXISTS idx_password_reset_codes_email ON password_reset_codes(email, created_at DESC);

CREATE TABLE IF NOT EXISTS admin_passkeys (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL,
  credential_id TEXT NOT NULL UNIQUE,
  public_key TEXT NOT NULL,
  counter INTEGER NOT NULL DEFAULT 0,
  transports_json TEXT,
  device_name TEXT NOT NULL DEFAULT '',
  created_at TEXT NOT NULL,
  last_used_at TEXT,
  FOREIGN KEY (user_id) REFERENCES admin_users(id) ON DELETE CASCADE
);
CREATE INDEX IF NOT EXISTS idx_admin_passkeys_user ON admin_passkeys(user_id);

CREATE TABLE IF NOT EXISTS webauthn_challenges (
  id TEXT PRIMARY KEY,
  purpose TEXT NOT NULL CHECK (purpose IN ('register', 'authenticate')),
  user_id TEXT,
  challenge TEXT NOT NULL,
  rp_id TEXT NOT NULL,
  origin TEXT NOT NULL,
  expires_at TEXT NOT NULL,
  created_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_webauthn_challenges_expires ON webauthn_challenges(expires_at);

CREATE TABLE IF NOT EXISTS personal_mail_accounts (
  user_id TEXT PRIMARY KEY,
  display_name TEXT NOT NULL DEFAULT '',
  email_address TEXT NOT NULL DEFAULT '',
  imap_host TEXT NOT NULL DEFAULT '',
  imap_port INTEGER NOT NULL DEFAULT 993,
  imap_secure INTEGER NOT NULL DEFAULT 1,
  imap_security TEXT NOT NULL DEFAULT 'tls',
  imap_mailbox TEXT NOT NULL DEFAULT 'INBOX',
  imap_user TEXT NOT NULL DEFAULT '',
  imap_pass_enc TEXT NOT NULL DEFAULT '',
  smtp_use_system INTEGER NOT NULL DEFAULT 1,
  smtp_host TEXT NOT NULL DEFAULT '',
  smtp_port INTEGER NOT NULL DEFAULT 587,
  smtp_secure INTEGER NOT NULL DEFAULT 0,
  smtp_security TEXT NOT NULL DEFAULT 'starttls',
  smtp_user TEXT NOT NULL DEFAULT '',
  smtp_pass_enc TEXT NOT NULL DEFAULT '',
  signature TEXT NOT NULL DEFAULT '',
  last_synced_at TEXT,
  last_sync_error TEXT,
  updated_at TEXT NOT NULL,
  FOREIGN KEY (user_id) REFERENCES admin_users(id) ON DELETE CASCADE
);

CREATE TABLE IF NOT EXISTS personal_mail_messages (
  id TEXT PRIMARY KEY,
  owner_user_id TEXT NOT NULL,
  folder TEXT NOT NULL DEFAULT 'inbox',
  message_id TEXT,
  imap_uid INTEGER,
  in_reply_to TEXT,
  references_header TEXT,
  from_name TEXT NOT NULL DEFAULT '',
  from_email TEXT NOT NULL DEFAULT '',
  to_emails_json TEXT NOT NULL DEFAULT '[]',
  cc_emails_json TEXT NOT NULL DEFAULT '[]',
  bcc_emails_json TEXT NOT NULL DEFAULT '[]',
  subject TEXT NOT NULL DEFAULT '',
  body_text TEXT NOT NULL DEFAULT '',
  body_html TEXT NOT NULL DEFAULT '',
  snippet TEXT NOT NULL DEFAULT '',
  attachments_json TEXT NOT NULL DEFAULT '[]',
  labels_json TEXT NOT NULL DEFAULT '[]',
  inbox_category TEXT NOT NULL DEFAULT '',
  security_meta_json TEXT NOT NULL DEFAULT '{}',
  is_read INTEGER NOT NULL DEFAULT 0,
  is_starred INTEGER NOT NULL DEFAULT 0,
  sent_at TEXT NOT NULL,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  FOREIGN KEY (owner_user_id) REFERENCES admin_users(id) ON DELETE CASCADE
);
CREATE INDEX IF NOT EXISTS idx_personal_mail_folder ON personal_mail_messages(owner_user_id, folder, sent_at DESC);
CREATE INDEX IF NOT EXISTS idx_personal_mail_msgid ON personal_mail_messages(owner_user_id, message_id);

CREATE TABLE IF NOT EXISTS personal_mail_attachments (
  id TEXT PRIMARY KEY,
  message_id TEXT NOT NULL,
  owner_user_id TEXT NOT NULL,
  att_index INTEGER NOT NULL,
  filename TEXT NOT NULL,
  content_type TEXT NOT NULL DEFAULT 'application/octet-stream',
  file_size INTEGER NOT NULL DEFAULT 0,
  data_base64 TEXT NOT NULL,
  created_at TEXT NOT NULL,
  UNIQUE(message_id, att_index),
  FOREIGN KEY (message_id) REFERENCES personal_mail_messages(id) ON DELETE CASCADE,
  FOREIGN KEY (owner_user_id) REFERENCES admin_users(id) ON DELETE CASCADE
);
CREATE INDEX IF NOT EXISTS idx_personal_mail_att_msg ON personal_mail_attachments(message_id, owner_user_id);

CREATE TABLE IF NOT EXISTS personal_contacts (
  id TEXT PRIMARY KEY,
  owner_user_id TEXT NOT NULL,
  name TEXT NOT NULL DEFAULT '',
  email TEXT NOT NULL,
  company TEXT NOT NULL DEFAULT '',
  note TEXT NOT NULL DEFAULT '',
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  FOREIGN KEY (owner_user_id) REFERENCES admin_users(id) ON DELETE CASCADE
);
CREATE UNIQUE INDEX IF NOT EXISTS idx_personal_contacts_owner_email ON personal_contacts(owner_user_id, email);

CREATE TABLE IF NOT EXISTS personal_mail_templates (
  id TEXT PRIMARY KEY,
  owner_user_id TEXT NOT NULL,
  title TEXT NOT NULL,
  subject TEXT NOT NULL DEFAULT '',
  body_text TEXT NOT NULL DEFAULT '',
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  FOREIGN KEY (owner_user_id) REFERENCES admin_users(id) ON DELETE CASCADE
);
CREATE INDEX IF NOT EXISTS idx_personal_mail_tpl_owner ON personal_mail_templates(owner_user_id);

CREATE TABLE IF NOT EXISTS calendar_events (
  id TEXT PRIMARY KEY,
  owner_user_id TEXT NOT NULL,
  title TEXT NOT NULL,
  description TEXT NOT NULL DEFAULT '',
  location TEXT NOT NULL DEFAULT '',
  start_at TEXT NOT NULL,
  end_at TEXT NOT NULL,
  all_day INTEGER NOT NULL DEFAULT 0,
  color TEXT NOT NULL DEFAULT '#004B34',
  category TEXT NOT NULL DEFAULT '',
  repeat_rule TEXT NOT NULL DEFAULT 'none',
  repeat_until TEXT,
  reminder_minutes INTEGER,
  source_mail_id TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  FOREIGN KEY (owner_user_id) REFERENCES admin_users(id) ON DELETE CASCADE
);
CREATE INDEX IF NOT EXISTS idx_calendar_events_owner_start ON calendar_events(owner_user_id, start_at);
`;

export type DbInitErrorCode =
  | 'SQLITE_UNAVAILABLE_ON_VERCEL'
  | 'SQLITE_UNAVAILABLE'
  | 'POSTGRES_CONNECTION_ERROR'
  | 'TURSO_CONNECTION_ERROR';

export class DbInitError extends Error {
  code: DbInitErrorCode;
  safeMessage: string;

  constructor(code: DbInitErrorCode, safeMessage: string, cause?: unknown) {
    super(safeMessage);
    this.name = 'DbInitError';
    this.code = code;
    this.safeMessage = safeMessage;
    if (cause !== undefined) {
      (this as Error & { cause?: unknown }).cause = cause;
    }
  }
}

export function classifyDbError(mode: StorageMode | 'postgres' | 'turso' | 'sqlite', err: unknown): DbInitError {
  if (err instanceof DbInitError) return err;

  const errObj = err && typeof err === 'object' ? (err as Record<string, unknown>) : {};
  const rawCode = typeof errObj.code === 'string' ? errObj.code : '';
  const rawMsg =
    err instanceof Error
      ? err.message
      : typeof errObj.message === 'string'
        ? errObj.message
        : String(err ?? '');
  const lower = `${rawCode} ${rawMsg}`.toLowerCase();

  if (mode === 'postgres') {
    if (rawCode === '28P01' || rawCode === '28000' || lower.includes('password authentication failed')) {
      return new DbInitError(
        'POSTGRES_CONNECTION_ERROR',
        'Postgresデータベースの認証に失敗しました。Vercelの環境変数（POSTGRES_URL / DATABASE_URL）のユーザー名・パスワードを確認してください。',
        err
      );
    }
    if (
      rawCode.includes('CERT') ||
      lower.includes('self_signed') ||
      lower.includes('self-signed') ||
      lower.includes('unable to verify') ||
      lower.includes('certificate') ||
      lower.includes('ssl') ||
      lower.includes('tls')
    ) {
      return new DbInitError(
        'POSTGRES_CONNECTION_ERROR',
        'PostgresデータベースとのSSL/TLS接続に失敗しました。接続URL（sslmode設定）やデータベース側のSSL要件を確認してください。',
        err
      );
    }
    if (
      rawCode === 'ECONNREFUSED' ||
      rawCode === 'ENOTFOUND' ||
      rawCode === 'ETIMEDOUT' ||
      rawCode === 'ENETUNREACH' ||
      rawCode === 'EHOSTUNREACH' ||
      rawCode === 'EAI_AGAIN' ||
      lower.includes('timeout') ||
      lower.includes('econnrefused') ||
      lower.includes('enotfound') ||
      lower.includes('enetunreach') ||
      lower.includes('connection terminated')
    ) {
      return new DbInitError(
        'POSTGRES_CONNECTION_ERROR',
        'Postgresデータベースへ接続できませんでした（接続先が見つからないかネットワーク/タイムアウトエラーです）。DBが起動中か、Supabaseの場合はPooler接続（Transaction / Session Pooler）のURLになっているか確認してください。',
        err
      );
    }
    if (rawCode === '3D000' || lower.includes('does not exist')) {
      return new DbInitError(
        'POSTGRES_CONNECTION_ERROR',
        '指定されたPostgresデータベースまたはスキーマが見つかりません。接続URLのデータベース名を確認してください。',
        err
      );
    }
    const safeCode = /^[A-Za-z0-9_]{2,32}$/.test(rawCode) ? rawCode : '';
    return new DbInitError(
      'POSTGRES_CONNECTION_ERROR',
      `Postgresデータベースの初期化に失敗しました${safeCode ? `（コード: ${safeCode}）` : ''}。Vercelの環境変数（POSTGRES_URL / DATABASE_URL）とDBの状態を確認してください。`,
      err
    );
  }

  if (mode === 'turso') {
    if (lower.includes('401') || lower.includes('403') || lower.includes('unauthorized') || lower.includes('token')) {
      return new DbInitError(
        'TURSO_CONNECTION_ERROR',
        'Tursoデータベースの認証に失敗しました。TURSO_AUTH_TOKEN を確認してください。',
        err
      );
    }
    return new DbInitError(
      'TURSO_CONNECTION_ERROR',
      'Tursoデータベースの初期化に失敗しました。TURSO_DATABASE_URL と TURSO_AUTH_TOKEN を確認してください。',
      err
    );
  }

  return new DbInitError(
    process.env.VERCEL === '1' ? 'SQLITE_UNAVAILABLE_ON_VERCEL' : 'SQLITE_UNAVAILABLE',
    process.env.VERCEL === '1'
      ? 'Vercel環境に永続データベース（Postgres または Turso）が接続されていないため、一時領域フォールバックを起動できませんでした。Vercelの「Storage」からNeon等のPostgresを追加するか、Environment Variablesに POSTGRES_URL（または DATABASE_URL）を設定して再デプロイしてください。'
      : 'ローカルSQLiteデータベースの初期化に失敗しました。Node.js 22.13以降を使用するか、POSTGRES_URL / TURSO_DATABASE_URL を設定してください。',
    err
  );
}

function toPgPlaceholders(sql: string): string {
  let idx = 0;
  let out = '';
  let inSingleQuote = false;
  for (let i = 0; i < sql.length; i++) {
    const ch = sql[i];
    if (ch === "'") {
      if (inSingleQuote && sql[i + 1] === "'") {
        out += "''";
        i++;
        continue;
      }
      inSingleQuote = !inSingleQuote;
      out += ch;
      continue;
    }
    if (ch === '?' && !inSingleQuote) {
      idx++;
      out += `$${idx}`;
    } else {
      out += ch;
    }
  }
  return out;
}

function isStandardPostgresUrl(val: string | undefined): val is string {
  return Boolean(val && /^postgres(ql)?:\/\//i.test(val.trim()));
}

function resolvePostgresUrl(): {
  url: string | null;
  keyName: string | null;
  unsupportedPrismaAccelerate: boolean;
} {
  const priorityKeys = [
    'POSTGRES_URL',
    'DATABASE_URL',
    'POSTGRES_PRISMA_URL',
    'POSTGRES_URL_NON_POOLING',
    'DATABASE_URL_UNPOOLED',
    'NEON_DATABASE_URL',
    'SUPABASE_POSTGRES_URL',
    'SUPABASE_DB_URL',
  ];

  for (const key of priorityKeys) {
    const val = process.env[key]?.trim();
    if (isStandardPostgresUrl(val)) {
      return { url: val, keyName: key, unsupportedPrismaAccelerate: false };
    }
  }

  // Detect Vercel Marketplace custom-prefixed DB variables (e.g. STORAGE_POSTGRES_URL, KIKUFORM_DATABASE_URL)
  const envKeys = Object.keys(process.env).sort();
  const pooledMatches: { key: string; val: string }[] = [];
  const unpooledMatches: { key: string; val: string }[] = [];

  for (const key of envKeys) {
    if (!/(_POSTGRES_URL|_DATABASE_URL|_POSTGRES_PRISMA_URL|_POSTGRES_URL_NON_POOLING|_DATABASE_URL_UNPOOLED)$/.test(key)) {
      continue;
    }
    const val = process.env[key]?.trim();
    if (!isStandardPostgresUrl(val)) continue;
    if (key.includes('NON_POOLING') || key.includes('UNPOOLED')) {
      unpooledMatches.push({ key, val });
    } else {
      pooledMatches.push({ key, val });
    }
  }

  if (pooledMatches.length > 0) {
    return { url: pooledMatches[0].val, keyName: pooledMatches[0].key, unsupportedPrismaAccelerate: false };
  }
  if (unpooledMatches.length > 0) {
    return { url: unpooledMatches[0].val, keyName: unpooledMatches[0].key, unsupportedPrismaAccelerate: false };
  }

  const accelerateCandidate =
    process.env.PRISMA_DATABASE_URL?.trim() ||
    process.env.DATABASE_URL?.trim() ||
    process.env.POSTGRES_URL?.trim() ||
    '';
  if (/^prisma\+postgres:\/\//i.test(accelerateCandidate)) {
    return { url: null, keyName: null, unsupportedPrismaAccelerate: true };
  }

  return { url: null, keyName: null, unsupportedPrismaAccelerate: false };
}

export function getDbEnvDiagnostics() {
  const pg = resolvePostgresUrl();
  return {
    vercel: process.env.VERCEL === '1',
    nodeVersion: process.version,
    hasPostgresUrl: Boolean(pg.url),
    postgresEnvKey: pg.keyName,
    unsupportedPrismaAccelerate: pg.unsupportedPrismaAccelerate,
    hasTursoUrl: Boolean(process.env.TURSO_DATABASE_URL?.trim()),
    hasAdminPasscodeEnv: Boolean(process.env.ADMIN_PASSCODE?.trim()),
  };
}

function preparePostgresPoolConfig(rawUrl: string): {
  connectionString: string;
  ssl: false | { rejectUnauthorized: boolean } | undefined;
} {
  let parsed: URL | null = null;
  try {
    parsed = new URL(rawUrl);
  } catch {
    parsed = null;
  }

  const hostname = parsed?.hostname?.toLowerCase() ?? '';
  const isLocalhost =
    hostname === 'localhost' ||
    hostname === '127.0.0.1' ||
    hostname === '::1' ||
    rawUrl.includes('localhost') ||
    rawUrl.includes('127.0.0.1');

  const rawSslMode = parsed?.searchParams.get('sslmode')?.toLowerCase() ?? '';
  const isSslDisabled = rawSslMode === 'disable' || isLocalhost;

  let connectionString = rawUrl;
  let ssl: false | { rejectUnauthorized: boolean } | undefined = undefined;

  if (!isSslDisabled) {
    if (parsed) {
      // Strip channel_binding & sslmode unless verify-full so pg v8 doesn't overwrite rejectUnauthorized: false
      parsed.searchParams.delete('channel_binding');
      if (rawSslMode !== 'verify-full') {
        parsed.searchParams.delete('sslmode');
        parsed.searchParams.delete('uselibpqcompat');
      }
      connectionString = parsed.toString();
    } else {
      connectionString = rawUrl
        .replace(/([?&])(channel_binding|uselibpqcompat)=[^&]*/gi, '$1')
        .replace(/([?&])sslmode=(?!verify-full|disable)[^&]*/gi, '$1')
        .replace(/\?&/, '?')
        .replace(/[?&]$/, '');
    }
    ssl = rawSslMode === 'verify-full' ? { rejectUnauthorized: true } : { rejectUnauthorized: false };
  }

  return { connectionString, ssl };
}

let cachedAdapterPromise: Promise<DbAdapter> | null = null;

async function buildAdapter(): Promise<DbAdapter> {
  const { url: pgUrl, unsupportedPrismaAccelerate } = resolvePostgresUrl();

  if (unsupportedPrismaAccelerate) {
    throw new DbInitError(
      'POSTGRES_CONNECTION_ERROR',
      'Prisma Accelerate形式（prisma+postgres://）のURLが設定されていますが、標準のPostgres接続URL（POSTGRES_URL または DATABASE_URL: postgres://...）を設定して再デプロイしてください。'
    );
  }

  if (pgUrl) {
    try {
      const pgMod = await import('pg');
      const Pool = pgMod.Pool || pgMod.default?.Pool;
      const poolConfig = preparePostgresPoolConfig(pgUrl);
      const pool = new Pool({
        connectionString: poolConfig.connectionString,
        max: process.env.VERCEL === '1' ? 5 : 10,
        connectionTimeoutMillis: 10000,
        idleTimeoutMillis: 10000,
        ssl: poolConfig.ssl,
      });

      pool.on('error', (poolErr) => {
        console.error('Unexpected Postgres pool error:', poolErr);
      });

      const adapter: DbAdapter = {
        mode: 'postgres',
        storageWarning: null,
        async queryAll<T>(sql: string, params: unknown[] = []): Promise<T[]> {
          const res = await pool.query(toPgPlaceholders(sql), params);
          return res.rows as T[];
        },
        async queryOne<T>(sql: string, params: unknown[] = []): Promise<T | undefined> {
          const res = await pool.query(toPgPlaceholders(sql), params);
          return (res.rows[0] as T | undefined) ?? undefined;
        },
        async execute(sql: string, params: unknown[] = []): Promise<DbRunResult> {
          const res = await pool.query(toPgPlaceholders(sql), params);
          return { changes: res.rowCount ?? 0 };
        },
        async execSchema(): Promise<void> {
          const statements = POSTGRES_SCHEMA_SQL.split(';')
            .map((s) => s.trim())
            .filter(Boolean);
          for (const stmt of statements) {
            await pool.query(stmt);
          }
          await pool.query('ALTER TABLE admin_users ADD COLUMN IF NOT EXISTS avatar_url TEXT');
          await pool.query('ALTER TABLE survey_collaborators ADD COLUMN IF NOT EXISTS permissions_json TEXT');
          await pool.query('ALTER TABLE survey_payments ADD COLUMN IF NOT EXISTS receipt_email_sent_at TEXT');
          await pool.query("ALTER TABLE personal_mail_accounts ADD COLUMN IF NOT EXISTS imap_security TEXT NOT NULL DEFAULT 'tls'");
          await pool.query("ALTER TABLE personal_mail_accounts ADD COLUMN IF NOT EXISTS imap_mailbox TEXT NOT NULL DEFAULT 'INBOX'");
          await pool.query("ALTER TABLE personal_mail_accounts ADD COLUMN IF NOT EXISTS smtp_security TEXT NOT NULL DEFAULT 'starttls'");
          await pool.query("ALTER TABLE personal_mail_messages ADD COLUMN IF NOT EXISTS labels_json TEXT NOT NULL DEFAULT '[]'");
          await pool.query("ALTER TABLE personal_mail_messages ADD COLUMN IF NOT EXISTS inbox_category TEXT NOT NULL DEFAULT ''");
          await pool.query("ALTER TABLE personal_mail_messages ADD COLUMN IF NOT EXISTS body_html TEXT NOT NULL DEFAULT ''");
          await pool.query("ALTER TABLE personal_mail_messages ADD COLUMN IF NOT EXISTS security_meta_json TEXT NOT NULL DEFAULT '{}'");
          await pool.query("ALTER TABLE calendar_events ADD COLUMN IF NOT EXISTS category TEXT NOT NULL DEFAULT ''");
          await pool.query("ALTER TABLE calendar_events ADD COLUMN IF NOT EXISTS repeat_rule TEXT NOT NULL DEFAULT 'none'");
          await pool.query('ALTER TABLE calendar_events ADD COLUMN IF NOT EXISTS repeat_until TEXT');
          await pool.query('ALTER TABLE calendar_events ADD COLUMN IF NOT EXISTS reminder_minutes INTEGER');
          try {
            await pool.query('ALTER TABLE personal_mail_messages DROP CONSTRAINT IF EXISTS personal_mail_messages_folder_check');
            await pool.query("ALTER TABLE personal_mail_messages ADD CONSTRAINT personal_mail_messages_folder_check CHECK (folder IN ('inbox', 'sent', 'drafts', 'archive', 'trash'))");
          } catch {
            // ignore if constraint already updated
          }
        },
      };
      await adapter.execSchema();
      return adapter;
    } catch (err) {
      throw classifyDbError('postgres', err);
    }
  }

  const tursoUrl = process.env.TURSO_DATABASE_URL?.trim();
  if (tursoUrl) {
    try {
      const { createClient } = await import('@libsql/client/web');
      const client = createClient({
        url: tursoUrl,
        authToken: process.env.TURSO_AUTH_TOKEN?.trim(),
      });

      const adapter: DbAdapter = {
        mode: 'turso',
        storageWarning: null,
        async queryAll<T>(sql: string, params: unknown[] = []): Promise<T[]> {
          const res = await client.execute({ sql, args: params as (string | number | null)[] });
          return res.rows.map((r) => ({ ...r })) as unknown as T[];
        },
        async queryOne<T>(sql: string, params: unknown[] = []): Promise<T | undefined> {
          const res = await client.execute({ sql, args: params as (string | number | null)[] });
          return res.rows[0] ? ({ ...res.rows[0] } as unknown as T) : undefined;
        },
        async execute(sql: string, params: unknown[] = []): Promise<DbRunResult> {
          const res = await client.execute({ sql, args: params as (string | number | null)[] });
          return { changes: Number(res.rowsAffected ?? 0) };
        },
        async execSchema(): Promise<void> {
          const statements = SQLITE_SCHEMA_SQL.split(';')
            .map((s) => s.trim())
            .filter((s) => s && !s.toUpperCase().startsWith('PRAGMA'));
          for (const stmt of statements) {
            await client.execute(stmt);
          }
          const cols = await client.execute('PRAGMA table_info(admin_users)');
          const hasAvatar = cols.rows.some((r) => String(r.name) === 'avatar_url');
          if (!hasAvatar) {
            await client.execute('ALTER TABLE admin_users ADD COLUMN avatar_url TEXT');
          }
          const collabCols = await client.execute('PRAGMA table_info(survey_collaborators)');
          const hasPermissionsJson = collabCols.rows.some((r) => String(r.name) === 'permissions_json');
          if (!hasPermissionsJson) {
            await client.execute('ALTER TABLE survey_collaborators ADD COLUMN permissions_json TEXT');
          }
          const payCols = await client.execute('PRAGMA table_info(survey_payments)');
          const hasReceiptSentAt = payCols.rows.some((r) => String(r.name) === 'receipt_email_sent_at');
          if (!hasReceiptSentAt) {
            await client.execute('ALTER TABLE survey_payments ADD COLUMN receipt_email_sent_at TEXT');
          }
          const mailAccCols = await client.execute('PRAGMA table_info(personal_mail_accounts)');
          if (!mailAccCols.rows.some((r) => String(r.name) === 'imap_security')) {
            await client.execute("ALTER TABLE personal_mail_accounts ADD COLUMN imap_security TEXT NOT NULL DEFAULT 'tls'");
          }
          if (!mailAccCols.rows.some((r) => String(r.name) === 'imap_mailbox')) {
            await client.execute("ALTER TABLE personal_mail_accounts ADD COLUMN imap_mailbox TEXT NOT NULL DEFAULT 'INBOX'");
          }
          if (!mailAccCols.rows.some((r) => String(r.name) === 'smtp_security')) {
            await client.execute("ALTER TABLE personal_mail_accounts ADD COLUMN smtp_security TEXT NOT NULL DEFAULT 'starttls'");
          }
          const mailMsgCols = await client.execute('PRAGMA table_info(personal_mail_messages)');
          if (!mailMsgCols.rows.some((r) => String(r.name) === 'labels_json')) {
            await client.execute("ALTER TABLE personal_mail_messages ADD COLUMN labels_json TEXT NOT NULL DEFAULT '[]'");
          }
          if (!mailMsgCols.rows.some((r) => String(r.name) === 'inbox_category')) {
            await client.execute("ALTER TABLE personal_mail_messages ADD COLUMN inbox_category TEXT NOT NULL DEFAULT ''");
          }
          if (!mailMsgCols.rows.some((r) => String(r.name) === 'body_html')) {
            await client.execute("ALTER TABLE personal_mail_messages ADD COLUMN body_html TEXT NOT NULL DEFAULT ''");
          }
          if (!mailMsgCols.rows.some((r) => String(r.name) === 'security_meta_json')) {
            await client.execute("ALTER TABLE personal_mail_messages ADD COLUMN security_meta_json TEXT NOT NULL DEFAULT '{}'");
          }
          const calCols = await client.execute('PRAGMA table_info(calendar_events)');
          if (!calCols.rows.some((r) => String(r.name) === 'category')) {
            await client.execute("ALTER TABLE calendar_events ADD COLUMN category TEXT NOT NULL DEFAULT ''");
          }
          if (!calCols.rows.some((r) => String(r.name) === 'repeat_rule')) {
            await client.execute("ALTER TABLE calendar_events ADD COLUMN repeat_rule TEXT NOT NULL DEFAULT 'none'");
          }
          if (!calCols.rows.some((r) => String(r.name) === 'repeat_until')) {
            await client.execute('ALTER TABLE calendar_events ADD COLUMN repeat_until TEXT');
          }
          if (!calCols.rows.some((r) => String(r.name) === 'reminder_minutes')) {
            await client.execute('ALTER TABLE calendar_events ADD COLUMN reminder_minutes INTEGER');
          }
        },
      };
      await adapter.execSchema();
      return adapter;
    } catch (err) {
      throw classifyDbError('turso', err);
    }
  }

  // Fallback to node:sqlite (persistent local file, or /tmp ephemeral fallback on Vercel if supported by Node)
  const isVercel = process.env.VERCEL === '1';
  let DatabaseSync: typeof import('node:sqlite').DatabaseSync;
  try {
    ({ DatabaseSync } = await import('node:sqlite'));
  } catch (err) {
    if (isVercel) {
      throw new DbInitError(
        'SQLITE_UNAVAILABLE_ON_VERCEL',
        'Vercel環境に永続データベース（Postgres または Turso）が接続されておらず、Node.jsバージョンが組み込みSQLiteに対応していないため起動できません。Vercelの「Storage」からNeon等のPostgresを追加（またはPOSTGRES_URLを設定）し、Project Settings → General → Node.js Version を「22.x」にして再デプロイしてください。',
        err
      );
    }
    throw new DbInitError(
      'SQLITE_UNAVAILABLE',
      '組み込みSQLite（node:sqlite）を利用できません。Node.js 22.13以降を使用するか、POSTGRES_URL / TURSO_DATABASE_URL を設定してください。',
      err
    );
  }

  try {
    const dbPath = process.env.SQLITE_DB_PATH?.trim()
      ? path.resolve(process.env.SQLITE_DB_PATH.trim())
      : isVercel
        ? '/tmp/kikuform-surveys.db'
        : path.join(path.resolve(process.cwd(), 'data'), 'surveys.db');

    const dataDir = path.dirname(dbPath);
    if (!fs.existsSync(dataDir)) {
      fs.mkdirSync(dataDir, { recursive: true });
    }

    const sqliteDb = new DatabaseSync(dbPath);
    sqliteDb.exec('PRAGMA journal_mode = WAL;');
    sqliteDb.exec('PRAGMA synchronous = NORMAL;');
    sqliteDb.exec('PRAGMA busy_timeout = 5000;');
    sqliteDb.exec('PRAGMA cache_size = -16000;');
    sqliteDb.exec('PRAGMA temp_store = MEMORY;');
    sqliteDb.exec('PRAGMA mmap_size = 67108864;');
    sqliteDb.exec('PRAGMA foreign_keys = ON;');

    const adapter: DbAdapter = {
      mode: isVercel ? 'ephemeral-tmp' : 'sqlite',
      storageWarning: isVercel
        ? 'Vercel上で永続データベース（POSTGRES_URL / DATABASE_URL / TURSO_DATABASE_URL）が未設定のため一時領域で動作しています。再起動時にデータが初期化されるため、Vercel Storage から Postgres または Turso を接続してください。'
        : null,
      async queryAll<T>(sql: string, params: unknown[] = []): Promise<T[]> {
        return sqliteDb
          .prepare(sql)
          .all(...(params as (string | number | null | Uint8Array)[])) as unknown as T[];
      },
      async queryOne<T>(sql: string, params: unknown[] = []): Promise<T | undefined> {
        return sqliteDb
          .prepare(sql)
          .get(...(params as (string | number | null | Uint8Array)[])) as unknown as T | undefined;
      },
      async execute(sql: string, params: unknown[] = []): Promise<DbRunResult> {
        const info = sqliteDb
          .prepare(sql)
          .run(...(params as (string | number | null | Uint8Array)[]));
        return { changes: Number(info.changes ?? 0) };
      },
      async execSchema(): Promise<void> {
        sqliteDb.exec(SQLITE_SCHEMA_SQL);
        const cols = sqliteDb.prepare('PRAGMA table_info(admin_users)').all() as Array<{ name?: string }>;
        if (!cols.some((c) => c.name === 'avatar_url')) {
          sqliteDb.exec('ALTER TABLE admin_users ADD COLUMN avatar_url TEXT');
        }
        const collabCols = sqliteDb.prepare('PRAGMA table_info(survey_collaborators)').all() as Array<{
          name?: string;
        }>;
        if (!collabCols.some((c) => c.name === 'permissions_json')) {
          sqliteDb.exec('ALTER TABLE survey_collaborators ADD COLUMN permissions_json TEXT');
        }
        const payCols = sqliteDb.prepare('PRAGMA table_info(survey_payments)').all() as Array<{
          name?: string;
        }>;
        if (!payCols.some((c) => c.name === 'receipt_email_sent_at')) {
          sqliteDb.exec('ALTER TABLE survey_payments ADD COLUMN receipt_email_sent_at TEXT');
        }
        const mailAccCols = sqliteDb.prepare('PRAGMA table_info(personal_mail_accounts)').all() as Array<{ name?: string }>;
        if (!mailAccCols.some((c) => c.name === 'imap_security')) {
          sqliteDb.exec("ALTER TABLE personal_mail_accounts ADD COLUMN imap_security TEXT NOT NULL DEFAULT 'tls'");
        }
        if (!mailAccCols.some((c) => c.name === 'imap_mailbox')) {
          sqliteDb.exec("ALTER TABLE personal_mail_accounts ADD COLUMN imap_mailbox TEXT NOT NULL DEFAULT 'INBOX'");
        }
        if (!mailAccCols.some((c) => c.name === 'smtp_security')) {
          sqliteDb.exec("ALTER TABLE personal_mail_accounts ADD COLUMN smtp_security TEXT NOT NULL DEFAULT 'starttls'");
        }
        const mailMsgCols = sqliteDb.prepare('PRAGMA table_info(personal_mail_messages)').all() as Array<{ name?: string }>;
        if (!mailMsgCols.some((c) => c.name === 'labels_json')) {
          sqliteDb.exec("ALTER TABLE personal_mail_messages ADD COLUMN labels_json TEXT NOT NULL DEFAULT '[]'");
        }
        if (!mailMsgCols.some((c) => c.name === 'inbox_category')) {
          sqliteDb.exec("ALTER TABLE personal_mail_messages ADD COLUMN inbox_category TEXT NOT NULL DEFAULT ''");
        }
        if (!mailMsgCols.some((c) => c.name === 'body_html')) {
          sqliteDb.exec("ALTER TABLE personal_mail_messages ADD COLUMN body_html TEXT NOT NULL DEFAULT ''");
        }
        if (!mailMsgCols.some((c) => c.name === 'security_meta_json')) {
          sqliteDb.exec("ALTER TABLE personal_mail_messages ADD COLUMN security_meta_json TEXT NOT NULL DEFAULT '{}'");
        }
        const calCols = sqliteDb.prepare('PRAGMA table_info(calendar_events)').all() as Array<{ name?: string }>;
        if (!calCols.some((c) => c.name === 'category')) {
          sqliteDb.exec("ALTER TABLE calendar_events ADD COLUMN category TEXT NOT NULL DEFAULT ''");
        }
        if (!calCols.some((c) => c.name === 'repeat_rule')) {
          sqliteDb.exec("ALTER TABLE calendar_events ADD COLUMN repeat_rule TEXT NOT NULL DEFAULT 'none'");
        }
        if (!calCols.some((c) => c.name === 'repeat_until')) {
          sqliteDb.exec('ALTER TABLE calendar_events ADD COLUMN repeat_until TEXT');
        }
        if (!calCols.some((c) => c.name === 'reminder_minutes')) {
          sqliteDb.exec('ALTER TABLE calendar_events ADD COLUMN reminder_minutes INTEGER');
        }
        // Check if existing SQLite personal_mail_messages table has old CHECK without 'archive'
        const tableSqlRow = sqliteDb
          .prepare("SELECT sql FROM sqlite_master WHERE type='table' AND name='personal_mail_messages'")
          .get() as { sql?: string } | undefined;
        if (tableSqlRow?.sql && tableSqlRow.sql.includes("CHECK (folder IN ('inbox', 'sent', 'drafts', 'trash'))")) {
          sqliteDb.exec(`
            PRAGMA foreign_keys = OFF;
            CREATE TABLE personal_mail_messages_new (
              id TEXT PRIMARY KEY,
              owner_user_id TEXT NOT NULL REFERENCES admin_users(id) ON DELETE CASCADE,
              folder TEXT NOT NULL DEFAULT 'inbox',
              message_id TEXT,
              imap_uid INTEGER,
              in_reply_to TEXT,
              references_header TEXT,
              from_name TEXT NOT NULL DEFAULT '',
              from_email TEXT NOT NULL DEFAULT '',
              to_emails_json TEXT NOT NULL DEFAULT '[]',
              cc_emails_json TEXT NOT NULL DEFAULT '[]',
              bcc_emails_json TEXT NOT NULL DEFAULT '[]',
              subject TEXT NOT NULL DEFAULT '',
              body_text TEXT NOT NULL DEFAULT '',
              snippet TEXT NOT NULL DEFAULT '',
              attachments_json TEXT NOT NULL DEFAULT '[]',
              labels_json TEXT NOT NULL DEFAULT '[]',
              is_read INTEGER NOT NULL DEFAULT 0,
              is_starred INTEGER NOT NULL DEFAULT 0,
              sent_at TEXT NOT NULL,
              created_at TEXT NOT NULL,
              updated_at TEXT NOT NULL
            );
            INSERT INTO personal_mail_messages_new
              (id, owner_user_id, folder, message_id, imap_uid, in_reply_to, references_header,
               from_name, from_email, to_emails_json, cc_emails_json, bcc_emails_json,
               subject, body_text, snippet, attachments_json, labels_json,
               is_read, is_starred, sent_at, created_at, updated_at)
            SELECT id, owner_user_id, folder, message_id, imap_uid, in_reply_to, references_header,
                   from_name, from_email, to_emails_json, cc_emails_json, bcc_emails_json,
                   subject, body_text, snippet, attachments_json, COALESCE(labels_json, '[]'),
                   is_read, is_starred, sent_at, created_at, updated_at
            FROM personal_mail_messages;
            DROP TABLE personal_mail_messages;
            ALTER TABLE personal_mail_messages_new RENAME TO personal_mail_messages;
            CREATE INDEX IF NOT EXISTS idx_personal_mail_folder ON personal_mail_messages(owner_user_id, folder, sent_at DESC);
            CREATE INDEX IF NOT EXISTS idx_personal_mail_msgid ON personal_mail_messages(owner_user_id, message_id);
            PRAGMA foreign_keys = ON;
          `);
        }
      },
    };

    await adapter.execSchema();
    return adapter;
  } catch (err) {
    throw classifyDbError('sqlite', err);
  }
}

export function getDb(): Promise<DbAdapter> {
  if (!cachedAdapterPromise) {
    cachedAdapterPromise = buildAdapter().catch((err) => {
      cachedAdapterPromise = null;
      throw err;
    });
  }
  return cachedAdapterPromise;
}
