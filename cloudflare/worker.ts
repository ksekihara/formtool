import { connect } from 'cloudflare:sockets';
import {
  buildDailyTrend,
  buildPaymentReceiptEmail,
  buildPlainTextNotificationEmail,
  buildRespondentCopyEmail,
  buildShareNotificationEmail,
  buildSurveyAnalytics,
  buildSurveyCsv,
  computeHasUnpublishedChanges,
  deserializeSurveyPayload,
  extractRespondentCustomerInfo,
  generateRandomSlug,
  getPermissionsForRolePreset,
  isSurveyExpired,
  normalizePublicOrigin,
  parseRecipientEmailList,
  sanitizeHeaderLine,
  serializeSurveyPayload,
  STRICT_EMAIL_RE,
  validateSlugFormat,
  validateSubmittedAnswers,
  validateSurveyNotification,
  validateSurveyPayment,
  validateSurveyQuestions,
  validateSurveySections,
  validateSurveySecurity,
} from '../src/lib/surveyUtils';
import { generateReceiptPdfBytes } from '../src/lib/receiptPdfServer';
import { buildSurveyXlsx } from '../src/lib/xlsxExport';
import type {
  AdminUserRole,
  AdminUserView,
  AnswerValue,
  CloudflareSettingsView,
  EmailFormat,
  PublishedSurveySnapshot,
  ReceiptIssuerInfo,
  ResponsePaymentSummary,
  SmtpSecurityMode,
  SmtpSettingsView,
  StripeMode,
  StripeSettingsView,
  SupportedCurrency,
  Survey,
  SurveyCollaboratorView,
  SurveyFormMode,
  SurveyPaymentStatus,
  SurveyResponseRecord,
  SurveyStatus,
} from '../src/types/survey';

// Minimal Cloudflare Workers / D1 runtime type declarations so tsc --noEmit passes cleanly
export interface D1PreparedStatement {
  bind(...values: unknown[]): D1PreparedStatement;
  first<T = Record<string, unknown>>(colName?: string): Promise<T | null>;
  all<T = Record<string, unknown>>(): Promise<{ results: T[] }>;
  run(): Promise<{ success: boolean; meta: { changes?: number } }>;
}

export interface D1Database {
  prepare(query: string): D1PreparedStatement;
  batch<T = unknown>(statements: D1PreparedStatement[]): Promise<T[]>;
}

let schemaReadyPromise: Promise<void> | null = null;

async function ensureD1Schema(db: D1Database): Promise<void> {
  if (!schemaReadyPromise) {
    schemaReadyPromise = db
      .batch([
        db.prepare(
          `CREATE TABLE IF NOT EXISTS surveys (
            id TEXT PRIMARY KEY,
            slug TEXT NOT NULL UNIQUE,
            title TEXT NOT NULL,
            description TEXT NOT NULL DEFAULT '',
            questions_json TEXT NOT NULL,
            status TEXT NOT NULL DEFAULT 'published' CHECK (status IN ('draft', 'published', 'closed')),
            closes_at TEXT,
            created_at TEXT NOT NULL,
            updated_at TEXT NOT NULL
          )`
        ),
        db.prepare('CREATE INDEX IF NOT EXISTS idx_surveys_slug ON surveys(slug)'),
        db.prepare(
          'CREATE INDEX IF NOT EXISTS idx_surveys_status_updated ON surveys(status, updated_at DESC)'
        ),
        db.prepare(
          `CREATE TABLE IF NOT EXISTS responses (
            id TEXT PRIMARY KEY,
            survey_id TEXT NOT NULL,
            answers_json TEXT NOT NULL,
            submitted_at TEXT NOT NULL,
            user_agent_or_meta TEXT,
            FOREIGN KEY (survey_id) REFERENCES surveys(id) ON DELETE CASCADE
          )`
        ),
        db.prepare(
          'CREATE INDEX IF NOT EXISTS idx_responses_survey_submitted ON responses(survey_id, submitted_at DESC)'
        ),
        db.prepare(
          `CREATE TABLE IF NOT EXISTS admin_config (
            key TEXT PRIMARY KEY,
            value TEXT NOT NULL,
            updated_at TEXT NOT NULL
          )`
        ),
        db.prepare(
          `CREATE TABLE IF NOT EXISTS admin_users (
            id TEXT PRIMARY KEY,
            email TEXT NOT NULL UNIQUE,
            display_name TEXT NOT NULL DEFAULT '',
            password_hash TEXT NOT NULL,
            role TEXT NOT NULL DEFAULT 'admin' CHECK (role IN ('owner', 'admin')),
            is_active INTEGER NOT NULL DEFAULT 1,
            created_at TEXT NOT NULL,
            updated_at TEXT NOT NULL,
            last_login_at TEXT
          )`
        ),
        db.prepare('CREATE INDEX IF NOT EXISTS idx_admin_users_email ON admin_users(email)'),
        db.prepare(
          `CREATE TABLE IF NOT EXISTS survey_collaborators (
            id TEXT PRIMARY KEY,
            survey_id TEXT NOT NULL,
            user_id TEXT NOT NULL,
            role TEXT NOT NULL DEFAULT 'editor' CHECK (role IN ('owner', 'editor')),
            invited_by_user_id TEXT,
            created_at TEXT NOT NULL,
            UNIQUE(survey_id, user_id),
            FOREIGN KEY (survey_id) REFERENCES surveys(id) ON DELETE CASCADE,
            FOREIGN KEY (user_id) REFERENCES admin_users(id) ON DELETE CASCADE
          )`
        ),
        db.prepare(
          'CREATE INDEX IF NOT EXISTS idx_survey_collaborators_survey ON survey_collaborators(survey_id)'
        ),
        db.prepare(
          'CREATE INDEX IF NOT EXISTS idx_survey_collaborators_user ON survey_collaborators(user_id)'
        ),
        db.prepare(
          `CREATE TABLE IF NOT EXISTS survey_payments (
            id TEXT PRIMARY KEY,
            survey_id TEXT NOT NULL,
            response_id TEXT NOT NULL UNIQUE,
            provider TEXT NOT NULL DEFAULT 'stripe',
            stripe_session_id TEXT,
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
          )`
        ),
        db.prepare('CREATE INDEX IF NOT EXISTS idx_survey_payments_survey ON survey_payments(survey_id, created_at DESC)'),
        db.prepare('CREATE INDEX IF NOT EXISTS idx_survey_payments_session ON survey_payments(stripe_session_id)'),
        db.prepare('CREATE INDEX IF NOT EXISTS idx_survey_payments_intent ON survey_payments(stripe_payment_intent_id)'),
      ])
      .then(async () => {
        await db
          .prepare('ALTER TABLE survey_payments ADD COLUMN receipt_email_sent_at TEXT')
          .run()
          .catch(() => undefined);
      })
      .catch((err) => {
        schemaReadyPromise = null;
        throw err;
      });
  }
  return schemaReadyPromise;
}

export interface AssetsFetcher {
  fetch(request: Request): Promise<Response>;
}

export interface Env {
  DB: D1Database;
  ASSETS?: AssetsFetcher;
  ADMIN_PASSCODE?: string;
  SESSION_SECRET?: string;
  SMTP_ENCRYPTION_KEY?: string;
  CF_ACCESS_REQUIRED?: string;
  APP_NAME?: string;
  TURNSTILE_SITE_KEY?: string;
  TURNSTILE_SECRET_KEY?: string;
  CLOUDFLARE_TUNNEL_PUBLIC_URL?: string;
  STRIPE_PUBLISHABLE_KEY?: string;
  STRIPE_SECRET_KEY?: string;
  STRIPE_WEBHOOK_SECRET?: string;
}

export interface ExecutionContext {
  waitUntil(promise: Promise<unknown>): void;
  passThroughOnException(): void;
}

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
  collaborator_count?: number;
}

interface ResponseRow {
  id: string;
  survey_id: string;
  answers_json: string;
  submitted_at: string;
  user_agent_or_meta: string | null;
}

interface AdminUserRow {
  id: string;
  email: string;
  display_name: string;
  password_hash: string;
  role: AdminUserRole;
  is_active: number;
  created_at: string;
  updated_at: string;
  last_login_at: string | null;
}

interface AuthenticatedWorkerAdmin {
  id: string;
  email: string;
  displayName: string;
  role: AdminUserRole;
}

const TOKEN_TTL_MS = 12 * 60 * 60 * 1000;
const INITIAL_ADMIN_EMAIL = 'sekihara@sekihara-k.jp';
const INITIAL_ADMIN_NAME = '関原 賢樹';
const encoder = new TextEncoder();

function mapAdminUserRow(row: AdminUserRow): AdminUserView {
  return {
    id: row.id,
    email: row.email,
    displayName: row.display_name || row.email,
    role: row.role === 'owner' ? 'owner' : 'admin',
    isActive: Number(row.is_active) === 1,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
    lastLoginAt: row.last_login_at ?? null,
  };
}

function json(data: unknown, status = 200, extraHeaders?: Record<string, string>): Response {
  return new Response(JSON.stringify(data), {
    status,
    headers: {
      'Content-Type': 'application/json; charset=utf-8',
      'Cache-Control': 'no-store',
      ...extraHeaders,
    },
  });
}

function toBase64Url(bytes: Uint8Array): string {
  let binary = '';
  for (let i = 0; i < bytes.length; i++) {
    binary += String.fromCharCode(bytes[i]);
  }
  return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/g, '');
}

function fromBase64Url(str: string): Uint8Array {
  const padded = str.replace(/-/g, '+').replace(/_/g, '/') + '==='.slice((str.length + 3) % 4);
  const binary = atob(padded);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) {
    bytes[i] = binary.charCodeAt(i);
  }
  return bytes;
}

function timingSafeEqualBytes(a: Uint8Array, b: Uint8Array): boolean {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) {
    diff |= a[i] ^ b[i];
  }
  return diff === 0;
}

async function hashPasswordPbkdf2(password: string, saltHex?: string): Promise<string> {
  const saltBytes = saltHex
    ? new Uint8Array(saltHex.match(/.{1,2}/g)!.map((h) => parseInt(h, 16)))
    : crypto.getRandomValues(new Uint8Array(16));
  const keyMaterial = await crypto.subtle.importKey(
    'raw',
    encoder.encode(password),
    'PBKDF2',
    false,
    ['deriveBits']
  );
  const bits = await crypto.subtle.deriveBits(
    { name: 'PBKDF2', salt: saltBytes, iterations: 100_000, hash: 'SHA-256' },
    keyMaterial,
    256
  );
  const hashBytes = new Uint8Array(bits);
  const saltOut = Array.from(saltBytes, (b) => b.toString(16).padStart(2, '0')).join('');
  const hashOut = Array.from(hashBytes, (b) => b.toString(16).padStart(2, '0')).join('');
  return `pbkdf2$${saltOut}$${hashOut}`;
}

async function verifyPasswordPbkdf2(password: string, stored: string): Promise<boolean> {
  const parts = stored.split('$');
  if (parts.length !== 3 || parts[0] !== 'pbkdf2') return false;
  const candidate = await hashPasswordPbkdf2(password, parts[1]);
  return timingSafeEqualBytes(encoder.encode(candidate), encoder.encode(stored));
}

async function getSessionSecret(env: Env): Promise<string> {
  if (env.SESSION_SECRET && env.SESSION_SECRET.trim().length >= 16) {
    return env.SESSION_SECRET.trim();
  }
  const existing = await env.DB.prepare('SELECT value FROM admin_config WHERE key = ?')
    .bind('session_secret')
    .first<{ value: string }>();
  if (existing?.value) {
    return existing.value;
  }
  const generated = toBase64Url(crypto.getRandomValues(new Uint8Array(32)));
  await env.DB.prepare(
    'INSERT OR IGNORE INTO admin_config (key, value, updated_at) VALUES (?, ?, ?)'
  )
    .bind('session_secret', generated, new Date().toISOString())
    .run();
  const row = await env.DB.prepare('SELECT value FROM admin_config WHERE key = ?')
    .bind('session_secret')
    .first<{ value: string }>();
  return row?.value ?? generated;
}

async function signAdminToken(
  secret: string,
  user: { id: string; email: string; role: AdminUserRole }
): Promise<string> {
  const payload = JSON.stringify({
    role: 'admin',
    sub: user.id,
    email: user.email,
    userRole: user.role,
    iat: Date.now(),
    exp: Date.now() + TOKEN_TTL_MS,
  });
  const payloadB64 = toBase64Url(encoder.encode(payload));
  const key = await crypto.subtle.importKey(
    'raw',
    encoder.encode(secret),
    { name: 'HMAC', hash: 'SHA-256' },
    false,
    ['sign']
  );
  const sig = await crypto.subtle.sign('HMAC', key, encoder.encode(payloadB64));
  return `${payloadB64}.${toBase64Url(new Uint8Array(sig))}`;
}

async function verifyAdminToken(
  token: string,
  secret: string
): Promise<{ sub?: string; email?: string; userRole?: AdminUserRole } | null> {
  const dot = token.indexOf('.');
  if (dot <= 0) return null;
  const payloadB64 = token.slice(0, dot);
  const sigB64 = token.slice(dot + 1);
  const key = await crypto.subtle.importKey(
    'raw',
    encoder.encode(secret),
    { name: 'HMAC', hash: 'SHA-256' },
    false,
    ['sign']
  );
  const expectedSig = new Uint8Array(
    await crypto.subtle.sign('HMAC', key, encoder.encode(payloadB64))
  );
  let actualSig: Uint8Array;
  try {
    actualSig = fromBase64Url(sigB64);
  } catch {
    return null;
  }
  if (!timingSafeEqualBytes(actualSig, expectedSig)) return null;
  try {
    const decoded = JSON.parse(new TextDecoder().decode(fromBase64Url(payloadB64))) as {
      role?: string;
      sub?: string;
      email?: string;
      userRole?: AdminUserRole;
      exp?: number;
    };
    if (decoded.role !== 'admin' || typeof decoded.exp !== 'number' || decoded.exp <= Date.now()) {
      return null;
    }
    return {
      sub: typeof decoded.sub === 'string' ? decoded.sub : undefined,
      email: typeof decoded.email === 'string' ? decoded.email : undefined,
      userRole: decoded.userRole === 'owner' ? 'owner' : 'admin',
    };
  } catch {
    return null;
  }
}

async function ensureWorkerInitialAdmin(env: Env): Promise<void> {
  const countRow = await env.DB.prepare('SELECT COUNT(*) AS count FROM admin_users').first<{
    count: number;
  }>();
  if (Number(countRow?.count ?? 0) > 0) return;

  const claimedRow = await env.DB.prepare('SELECT value FROM admin_config WHERE key = ?')
    .bind('admin_password_hash')
    .first<{ value: string }>();
  const envPass = env.ADMIN_PASSCODE?.trim();

  let passwordHash: string | null = null;
  if (claimedRow?.value) {
    passwordHash = claimedRow.value;
  } else if (envPass) {
    passwordHash = await hashPasswordPbkdf2(envPass);
  }

  if (!passwordHash) return;
  const now = new Date().toISOString();
  await env.DB.prepare(
    `INSERT OR IGNORE INTO admin_users (id, email, display_name, password_hash, role, is_active, created_at, updated_at, last_login_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`
  )
    .bind(
      crypto.randomUUID(),
      INITIAL_ADMIN_EMAIL,
      INITIAL_ADMIN_NAME,
      passwordHash,
      'owner',
      1,
      now,
      now,
      null
    )
    .run();
}

async function getAuthContext(request: Request, env: Env) {
  await ensureWorkerInitialAdmin(env);
  const cfEmailRaw = request.headers.get('Cf-Access-Authenticated-User-Email')?.trim().toLowerCase();
  const envPass = env.ADMIN_PASSCODE?.trim() ?? null;
  const countRow = await env.DB.prepare(
    'SELECT COUNT(*) AS count FROM admin_users WHERE is_active = 1'
  ).first<{ count: number }>();
  const activeUserCount = Number(countRow?.count ?? 0);

  const authMode: 'env' | 'claimed' | 'cf-access' | 'unclaimed' = cfEmailRaw
    ? 'cf-access'
    : activeUserCount > 0
      ? envPass
        ? 'env'
        : 'claimed'
      : envPass
        ? 'env'
        : 'unclaimed';

  let authenticated = false;
  let adminUser: AuthenticatedWorkerAdmin | null = null;

  if (cfEmailRaw) {
    authenticated = true;
    const matched = await env.DB.prepare('SELECT * FROM admin_users WHERE email = ?')
      .bind(cfEmailRaw)
      .first<AdminUserRow>();
    adminUser = matched
      ? {
          id: matched.id,
          email: matched.email,
          displayName: matched.display_name || matched.email,
          role: matched.role === 'owner' ? 'owner' : 'admin',
        }
      : {
          id: 'cf-access',
          email: cfEmailRaw,
          displayName: cfEmailRaw,
          role: cfEmailRaw === INITIAL_ADMIN_EMAIL ? 'owner' : 'admin',
        };
  } else {
    const authHeader = request.headers.get('Authorization') ?? '';
    if (authHeader.startsWith('Bearer ')) {
      const token = authHeader.slice(7).trim();
      if (token) {
        const secret = await getSessionSecret(env);
        const claims = await verifyAdminToken(token, secret);
        if (claims) {
          if (claims.sub && claims.sub !== 'legacy-env') {
            const userRow = await env.DB.prepare('SELECT * FROM admin_users WHERE id = ?')
              .bind(claims.sub)
              .first<AdminUserRow>();
            if (userRow && Number(userRow.is_active) === 1) {
              authenticated = true;
              adminUser = {
                id: userRow.id,
                email: userRow.email,
                displayName: userRow.display_name || userRow.email,
                role: userRow.role === 'owner' ? 'owner' : 'admin',
              };
            }
          } else if (claims.email) {
            authenticated = true;
            adminUser = {
              id: claims.sub || 'legacy-env',
              email: claims.email,
              displayName: claims.email,
              role: claims.userRole || 'owner',
            };
          }
        }
      }
    }
  }

  return {
    configured: authMode !== 'unclaimed',
    authenticated,
    authMode,
    adminUser,
    userEmail: adminUser?.email ?? cfEmailRaw ?? undefined,
    userRole: adminUser?.role,
    displayName: adminUser?.displayName,
    initialEmail: INITIAL_ADMIN_EMAIL,
    envPass,
  };
}

async function canWorkerUserAccessSurvey(
  db: D1Database,
  adminUser: AuthenticatedWorkerAdmin,
  surveyId: string
): Promise<{ allowed: boolean; isSurveyOwner: boolean }> {
  if (adminUser.role === 'owner') {
    return { allowed: true, isSurveyOwner: true };
  }
  const membership = await db
    .prepare('SELECT role FROM survey_collaborators WHERE survey_id = ? AND user_id = ?')
    .bind(surveyId, adminUser.id)
    .first<{ role: string }>();
  if (membership) {
    return { allowed: true, isSurveyOwner: membership.role === 'owner' };
  }
  const anyCollab = await db
    .prepare('SELECT COUNT(*) AS count FROM survey_collaborators WHERE survey_id = ?')
    .bind(surveyId)
    .first<{ count: number }>();
  if (Number(anyCollab?.count ?? 0) === 0) {
    return { allowed: true, isSurveyOwner: true };
  }
  return { allowed: false, isSurveyOwner: false };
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

async function deriveWebSmtpAesKey(env: Env): Promise<CryptoKey> {
  const master = env.SMTP_ENCRYPTION_KEY?.trim() || (await getSessionSecret(env));
  const baseKey = await crypto.subtle.importKey(
    'raw',
    encoder.encode(master),
    'HKDF',
    false,
    ['deriveKey']
  );
  return crypto.subtle.deriveKey(
    {
      name: 'HKDF',
      hash: 'SHA-256',
      salt: encoder.encode('kikuform-smtp-salt-v1'),
      info: encoder.encode('aes-256-gcm-v1'),
    },
    baseKey,
    { name: 'AES-GCM', length: 256 },
    false,
    ['encrypt', 'decrypt']
  );
}

async function encryptWebSecretAesGcm(env: Env, plaintext: string): Promise<string> {
  const key = await deriveWebSmtpAesKey(env);
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const cipherBuf = await crypto.subtle.encrypt(
    { name: 'AES-GCM', iv, tagLength: 128 },
    key,
    encoder.encode(plaintext)
  );
  const full = new Uint8Array(cipherBuf);
  const ciphertext = full.slice(0, full.length - 16);
  const tag = full.slice(full.length - 16);
  return `aes256gcm$${toBase64Url(iv)}$${toBase64Url(tag)}$${toBase64Url(ciphertext)}`;
}

async function decryptWebSecretResult(
  env: Env,
  stored: string | null | undefined
): Promise<{ ok: boolean; value: string; reason?: string }> {
  if (!stored) return { ok: true, value: '' };
  const parts = stored.split('$');
  if (parts.length !== 4 || parts[0] !== 'aes256gcm') {
    return { ok: false, value: '', reason: 'invalid_format' };
  }
  try {
    const key = await deriveWebSmtpAesKey(env);
    const iv = fromBase64Url(parts[1]);
    const tag = fromBase64Url(parts[2]);
    const ciphertext = fromBase64Url(parts[3]);
    const combined = new Uint8Array(ciphertext.length + tag.length);
    combined.set(ciphertext, 0);
    combined.set(tag, ciphertext.length);
    const plainBuf = await crypto.subtle.decrypt(
      { name: 'AES-GCM', iv: iv as BufferSource, tagLength: 128 },
      key,
      combined as BufferSource
    );
    return { ok: true, value: new TextDecoder().decode(plainBuf) };
  } catch {
    return { ok: false, value: '', reason: 'decryption_failed' };
  }
}

function toUtf8Base64(text: string): string {
  const bytes = encoder.encode(text);
  let bin = '';
  for (let i = 0; i < bytes.length; i++) bin += String.fromCharCode(bytes[i]);
  return btoa(bin);
}

function formatWorkerSmtpError(err: unknown): string {
  const raw = err instanceof Error ? err.message : String(err || 'SMTP接続に失敗しました。');
  if (/wrong version number|tls|ssl|handshake/i.test(raw)) {
    return 'TLS暗号化方式とポート番号の組み合わせが一致しません（ポート587・2525は「STARTTLS」、ポート465は「SSL / TLS」をご選択ください）。';
  }
  if (/535|Authentication failed|Invalid login|Username and Password not accepted/i.test(raw)) {
    return 'SMTP認証に失敗しました (535 Authentication failed)。ユーザー名・パスワード（Mailgun等の場合はSMTP専用クレデンシャル、Gmailの場合はアプリパスワード）をご確認のうえ再保存してください。';
  }
  return raw;
}

async function loadD1SmtpLastError(
  db: D1Database
): Promise<{ message: string; occurredAt: string } | null> {
  const row = await db
    .prepare('SELECT value, updated_at FROM admin_config WHERE key = ?')
    .bind('smtp_last_error')
    .first<{ value: string; updated_at: string }>();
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

async function saveD1SmtpLastError(db: D1Database, message: string): Promise<void> {
  const now = new Date().toISOString();
  await db
    .prepare(
      `INSERT INTO admin_config (key, value, updated_at)
       VALUES (?, ?, ?)
       ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at`
    )
    .bind('smtp_last_error', JSON.stringify({ message, occurredAt: now }), now)
    .run();
}

async function clearD1SmtpLastError(db: D1Database): Promise<void> {
  await db.prepare('DELETE FROM admin_config WHERE key = ?').bind('smtp_last_error').run();
}

async function loadD1SmtpConfig(db: D1Database): Promise<StoredSmtpConfig> {
  const row = await db
    .prepare('SELECT value, updated_at FROM admin_config WHERE key = ?')
    .bind('smtp_config')
    .first<{ value: string; updated_at: string }>();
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
      fromName: typeof parsed.fromName === 'string' && parsed.fromName ? parsed.fromName : '関原賢樹　集計システム',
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

async function toSmtpSettingsView(env: Env, cfg: StoredSmtpConfig): Promise<SmtpSettingsView> {
  const dec = await decryptWebSecretResult(env, cfg.passwordEnc);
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
    lastDeliveryError: await loadD1SmtpLastError(env.DB),
  };
}

const SMTP_HOST_RE = /^[a-zA-Z0-9.-]{1,253}$/;
const BLOCKED_SMTP_HOSTS = new Set(['169.254.169.254', 'metadata.google.internal', 'metadata']);

async function validateD1SmtpPayload(
  env: Env,
  rawBody: Record<string, unknown>,
  existing: StoredSmtpConfig,
  requireEnabledFields: boolean
): Promise<{ valid: boolean; config?: StoredSmtpConfig; error?: string }> {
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
      : '関原賢樹　集計システム';

  const recParsed = parseRecipientEmailList(rawBody.defaultRecipients);
  if (recParsed.invalid.length > 0) {
    return { valid: false, error: `送信先メールアドレスの形式が不正です: ${recParsed.invalid[0]}` };
  }
  if (host && (!SMTP_HOST_RE.test(host) || BLOCKED_SMTP_HOSTS.has(host))) {
    return { valid: false, error: '有効なSMTPホスト名を入力してください。' };
  }
  if (fromEmail && !STRICT_EMAIL_RE.test(fromEmail)) {
    return { valid: false, error: '送信元メールアドレスの形式が不正です。' };
  }
  if (enabled || requireEnabledFields) {
    if (!host) return { valid: false, error: 'SMTPサーバーホストを入力してください。' };
    if (!fromEmail) return { valid: false, error: '送信元メールアドレスを入力してください。' };
  }

  let nextPasswordEnc = existing.passwordEnc;
  if (rawBody.clearPassword === true) {
    nextPasswordEnc = null;
  } else if (typeof rawBody.password === 'string' && rawBody.password.length > 0) {
    nextPasswordEnc = await encryptWebSecretAesGcm(env, rawBody.password);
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

function uint8ArrayToBase64(bytes: Uint8Array): string {
  const chunkSize = 0x8000;
  let bin = '';
  for (let i = 0; i < bytes.length; i += chunkSize) {
    const slice = bytes.subarray(i, Math.min(i + chunkSize, bytes.length));
    bin += String.fromCharCode(...slice);
  }
  return btoa(bin);
}

function encodeMimeUtf8Base64(text: string): string {
  return `=?UTF-8?B?${uint8ArrayToBase64(encoder.encode(text))}?=`;
}

function wrapBase6476(b64: string): string {
  const lines: string[] = [];
  for (let i = 0; i < b64.length; i += 76) {
    lines.push(b64.slice(i, i + 76));
  }
  return lines.join('\r\n');
}

function buildRawMimeMessage(params: {
  fromEmail: string;
  fromName: string;
  recipients: string[];
  subject: string;
  text: string;
  html?: string;
  attachments: { filename: string; contentType: string; base64Content: string }[];
}): string {
  const fromHeader = params.fromName
    ? `${encodeMimeUtf8Base64(sanitizeHeaderLine(params.fromName))} <${params.fromEmail}>`
    : `<${params.fromEmail}>`;
  const textB64 = wrapBase6476(uint8ArrayToBase64(encoder.encode(params.text)));
  const htmlB64 = params.html ? wrapBase6476(uint8ArrayToBase64(encoder.encode(params.html))) : null;

  const commonHeaders = [
    `From: ${fromHeader}`,
    `To: ${params.recipients.join(', ')}`,
    `Subject: ${encodeMimeUtf8Base64(params.subject)}`,
    `Date: ${new Date().toUTCString()}`,
    `MIME-Version: 1.0`,
  ];

  const buildBodyPartLines = (): string[] => {
    if (!htmlB64) {
      return [
        'Content-Type: text/plain; charset="utf-8"',
        'Content-Transfer-Encoding: base64',
        '',
        textB64,
      ];
    }
    const altBoundary = `----=_Alt_${crypto.randomUUID().replace(/-/g, '')}`;
    return [
      `Content-Type: multipart/alternative; boundary="${altBoundary}"`,
      '',
      `--${altBoundary}`,
      'Content-Type: text/plain; charset="utf-8"',
      'Content-Transfer-Encoding: base64',
      '',
      textB64,
      `--${altBoundary}`,
      'Content-Type: text/html; charset="utf-8"',
      'Content-Transfer-Encoding: base64',
      '',
      htmlB64,
      `--${altBoundary}--`,
    ];
  };

  if (params.attachments.length === 0) {
    return [...commonHeaders, ...buildBodyPartLines(), ''].join('\r\n');
  }

  const mixedBoundary = `----=_Mix_${crypto.randomUUID().replace(/-/g, '')}`;
  const parts: string[] = [
    ...commonHeaders,
    `Content-Type: multipart/mixed; boundary="${mixedBoundary}"`,
    '',
    `--${mixedBoundary}`,
    ...buildBodyPartLines(),
  ];

  for (const att of params.attachments) {
    const encodedName = encodeMimeUtf8Base64(att.filename);
    parts.push(
      `--${mixedBoundary}`,
      `Content-Type: ${att.contentType}; name="${encodedName}"`,
      `Content-Disposition: attachment; filename="${encodedName}"`,
      'Content-Transfer-Encoding: base64',
      '',
      wrapBase6476(att.base64Content)
    );
  }
  parts.push(`--${mixedBoundary}--`, '');
  return parts.join('\r\n');
}

async function sendSmtpViaWorkerSocket(
  cfg: StoredSmtpConfig,
  password: string,
  recipients: string[],
  subject: string,
  text: string,
  attachments: { filename: string; contentType: string; base64Content: string }[],
  html?: string
): Promise<void> {
  const socketMode =
    cfg.security === 'tls' ? 'on' : cfg.security === 'starttls' ? 'starttls' : 'off';
  let sock = connect({ hostname: cfg.host, port: cfg.port }, { secureTransport: socketMode });
  let reader = sock.readable.getReader();
  let writer = sock.writable.getWriter();
  let buffered = '';

  const readReply = async (): Promise<{ code: number; text: string }> => {
    while (true) {
      const lines = buffered.split('\r\n');
      for (let i = 0; i < lines.length - 1; i++) {
        const line = lines[i];
        if (/^\d{3} /.test(line)) {
          const replyText = lines.slice(0, i + 1).join('\r\n');
          buffered = lines.slice(i + 1).join('\r\n');
          return { code: Number(line.slice(0, 3)), text: replyText };
        }
      }
      const { value, done } = await reader.read();
      if (done) throw new Error('SMTP connection closed unexpectedly');
      buffered += new TextDecoder().decode(value);
    }
  };

  const sendCmd = async (cmd: string, expectedCodes: number[]) => {
    await writer.write(encoder.encode(`${cmd}\r\n`));
    const res = await readReply();
    if (!expectedCodes.includes(res.code)) {
      throw new Error(`SMTP error (${res.code}): ${res.text.trim()}`);
    }
    return res;
  };

  try {
    const greet = await readReply();
    if (greet.code !== 220) throw new Error(`SMTP greeting failed (${greet.code})`);
    await sendCmd(`EHLO localhost`, [250]);

    if (cfg.security === 'starttls') {
      await sendCmd('STARTTLS', [220]);
      reader.releaseLock();
      writer.releaseLock();
      sock = sock.startTls();
      reader = sock.readable.getReader();
      writer = sock.writable.getWriter();
      buffered = '';
      await sendCmd(`EHLO localhost`, [250]);
    }

    if (cfg.username) {
      await sendCmd('AUTH LOGIN', [334]);
      await sendCmd(toUtf8Base64(cfg.username), [334]);
      await sendCmd(toUtf8Base64(password), [235]);
    }

    await sendCmd(`MAIL FROM:<${cfg.fromEmail}>`, [250]);
    for (const rcpt of recipients) {
      await sendCmd(`RCPT TO:<${rcpt}>`, [250, 251]);
    }
    await sendCmd('DATA', [354]);

    const rawMime = buildRawMimeMessage({
      fromEmail: cfg.fromEmail,
      fromName: cfg.fromName,
      recipients,
      subject,
      text,
      html,
      attachments,
    });
    const dotStuffed = rawMime.replace(/^\./gm, '..');
    await writer.write(encoder.encode(`${dotStuffed}\r\n.\r\n`));
    const dataRes = await readReply();
    if (dataRes.code !== 250) throw new Error(`SMTP DATA failed (${dataRes.code})`);
    await sendCmd('QUIT', [221]).catch(() => undefined);
  } finally {
    await sock.close().catch(() => undefined);
  }
}

function resolveWorkerPublicOrigin(
  request: Request,
  url: URL,
  trustBrowserOrigin = false
): string {
  if (trustBrowserOrigin) {
    const originHeader = normalizePublicOrigin(request.headers.get('Origin'));
    if (originHeader) return originHeader;
    const refererOrigin = normalizePublicOrigin(request.headers.get('Referer'));
    if (refererOrigin) return refererOrigin;
  }
  return url.origin;
}

interface WorkerStoredCloudflareConfig {
  turnstileEnabled: boolean;
  turnstileSiteKey: string;
  turnstileSecretKeyEnc: string | null;
  tunnelEnabled: boolean;
  tunnelPublicUrl: string;
  tunnelName: string;
  localPort: number;
  updatedAt: string | null;
}

interface WorkerStoredStripeConfig {
  enabled: boolean;
  mode: StripeMode;
  publishableKey: string;
  secretKeyEnc: string | null;
  webhookSecretEnc: string | null;
  issuer: ReceiptIssuerInfo;
  updatedAt: string | null;
}

interface WorkerPaymentRow {
  id: string;
  survey_id: string;
  response_id: string;
  provider: string;
  stripe_session_id: string | null;
  stripe_payment_intent_id: string | null;
  receipt_number: string;
  amount: number;
  currency: string;
  tax_rate_percent: number;
  item_name: string;
  customer_name: string | null;
  customer_email: string | null;
  status: SurveyPaymentStatus;
  paid_at: string | null;
  receipt_email_sent_at: string | null;
  created_at: string;
  updated_at: string;
}

const DEFAULT_WORKER_CF_CONFIG: WorkerStoredCloudflareConfig = {
  turnstileEnabled: false,
  turnstileSiteKey: '',
  turnstileSecretKeyEnc: null,
  tunnelEnabled: false,
  tunnelPublicUrl: '',
  tunnelName: 'kikuform-tunnel',
  localPort: 3000,
  updatedAt: null,
};

const DEFAULT_WORKER_ISSUER: ReceiptIssuerInfo = {
  name: '関原賢樹　集計システム',
  address: '',
  phone: '',
  registrationNumber: '',
};

const DEFAULT_WORKER_STRIPE_CONFIG: WorkerStoredStripeConfig = {
  enabled: false,
  mode: 'test',
  publishableKey: '',
  secretKeyEnc: null,
  webhookSecretEnc: null,
  issuer: { ...DEFAULT_WORKER_ISSUER },
  updatedAt: null,
};

async function loadWorkerCloudflareConfig(db: D1Database): Promise<WorkerStoredCloudflareConfig> {
  const row = await db
    .prepare('SELECT value, updated_at FROM admin_config WHERE key = ?')
    .bind('cloudflare_config')
    .first<{ value: string; updated_at: string }>();
  if (!row?.value) return { ...DEFAULT_WORKER_CF_CONFIG };
  try {
    const parsed = JSON.parse(row.value) as Partial<WorkerStoredCloudflareConfig>;
    return {
      turnstileEnabled: Boolean(parsed.turnstileEnabled),
      turnstileSiteKey: typeof parsed.turnstileSiteKey === 'string' ? parsed.turnstileSiteKey.trim() : '',
      turnstileSecretKeyEnc:
        typeof parsed.turnstileSecretKeyEnc === 'string' ? parsed.turnstileSecretKeyEnc : null,
      tunnelEnabled: Boolean(parsed.tunnelEnabled),
      tunnelPublicUrl: typeof parsed.tunnelPublicUrl === 'string' ? parsed.tunnelPublicUrl.trim() : '',
      tunnelName:
        typeof parsed.tunnelName === 'string' && parsed.tunnelName.trim()
          ? parsed.tunnelName.trim()
          : 'kikuform-tunnel',
      localPort:
        typeof parsed.localPort === 'number' && parsed.localPort >= 1 && parsed.localPort <= 65535
          ? Math.trunc(parsed.localPort)
          : 3000,
      updatedAt: row.updated_at || parsed.updatedAt || null,
    };
  } catch {
    return { ...DEFAULT_WORKER_CF_CONFIG };
  }
}

function normalizeWorkerTurnstileKey(raw: unknown): string {
  if (typeof raw !== 'string') return '';
  let trimmed = sanitizeHeaderLine(raw).trim();
  if (
    (trimmed.startsWith('"') && trimmed.endsWith('"')) ||
    (trimmed.startsWith("'") && trimmed.endsWith("'"))
  ) {
    trimmed = trimmed.slice(1, -1).trim();
  }
  return trimmed.slice(0, 200);
}

function describeWorkerTurnstileError(errorCodes?: string[]): {
  message: string;
  status: 400 | 502;
} {
  const codes = Array.isArray(errorCodes) ? errorCodes : [];
  if (codes.includes('missing-input-response')) {
    return { status: 400, message: 'Cloudflare Turnstile の認証を完了してから送信してください。' };
  }
  if (codes.includes('timeout-or-duplicate')) {
    return {
      status: 400,
      message: 'セキュリティ認証の有効期限が切れたか、既に使用されています。もう一度認証してから送信してください。',
    };
  }
  if (codes.includes('invalid-input-secret') || codes.includes('missing-input-secret')) {
    return {
      status: 400,
      message: 'セキュリティ認証の設定（Secret Key）に誤りがあります。管理者にお問い合わせください。',
    };
  }
  if (codes.includes('invalid-input-response')) {
    return {
      status: 400,
      message: 'セキュリティ認証トークンが無効です。もう一度認証をやり直してください。',
    };
  }
  if (codes.includes('bad-request')) {
    return {
      status: 400,
      message: 'セキュリティ認証のリクエストが不正でした。ページを再読み込みして再度お試しください。',
    };
  }
  if (
    codes.includes('timeout-error') ||
    codes.includes('network-error') ||
    codes.includes('internal-error') ||
    codes.some((c) => c.startsWith('http-'))
  ) {
    return {
      status: 502,
      message: 'Cloudflare 認証サーバーとの通信に失敗しました。しばらく待ってから再度お試しください。',
    };
  }
  return {
    status: 400,
    message: 'Cloudflare Turnstile の認証に失敗しました。もう一度認証してから送信してください。',
  };
}

async function resolveWorkerEffectiveTurnstileKeys(
  env: Env,
  cfg: WorkerStoredCloudflareConfig
) {
  const envSite = normalizeWorkerTurnstileKey(env.TURNSTILE_SITE_KEY);
  const envSecret = normalizeWorkerTurnstileKey(env.TURNSTILE_SECRET_KEY);
  const savedSite = normalizeWorkerTurnstileKey(cfg.turnstileSiteKey);
  const dec = await decryptWebSecretResult(env, cfg.turnstileSecretKeyEnc);
  const savedSecret = dec.ok ? normalizeWorkerTurnstileKey(dec.value) : '';
  const hasUnreadableSavedSecret = Boolean(cfg.turnstileSecretKeyEnc && !dec.ok);

  let siteKey = '';
  let siteKeySource: 'saved' | 'env' | 'none' = 'none';
  if (savedSite) {
    siteKey = savedSite;
    siteKeySource = 'saved';
  } else if (envSite) {
    siteKey = envSite;
    siteKeySource = 'env';
  }

  let secretKey = '';
  let secretKeySource: 'saved' | 'env' | 'none' = 'none';
  if (savedSecret) {
    secretKey = savedSecret;
    secretKeySource = 'saved';
  } else if (!hasUnreadableSavedSecret && envSecret) {
    secretKey = envSecret;
    secretKeySource = 'env';
  }

  const keySourceMismatch =
    (siteKeySource === 'saved' && secretKeySource === 'env') ||
    (siteKeySource === 'env' && secretKeySource === 'saved');

  const envConfigured = Boolean(envSite && envSecret);
  const enabled = cfg.turnstileEnabled || (!cfg.updatedAt && envConfigured);
  return {
    enabled,
    siteKey,
    secretKey,
    envConfigured,
    secretUnreadable: hasUnreadableSavedSecret,
    keySourceMismatch,
    siteKeySource,
    secretKeySource,
  };
}

function resolveWorkerTunnelOrigin(env: Env, cfg: WorkerStoredCloudflareConfig): string | null {
  const envOrigin = normalizePublicOrigin(env.CLOUDFLARE_TUNNEL_PUBLIC_URL?.trim());
  if (cfg.tunnelEnabled && cfg.tunnelPublicUrl) {
    return normalizePublicOrigin(cfg.tunnelPublicUrl);
  }
  if (!cfg.updatedAt && envOrigin) {
    return envOrigin;
  }
  return null;
}

async function resolveWorkerPublicOriginWithTunnel(
  env: Env,
  request: Request,
  url: URL,
  trustBrowserOrigin = false
): Promise<string> {
  const cfCfg = await loadWorkerCloudflareConfig(env.DB);
  const tunnelOrigin = resolveWorkerTunnelOrigin(env, cfCfg);
  if (tunnelOrigin) return tunnelOrigin;
  return resolveWorkerPublicOrigin(request, url, trustBrowserOrigin);
}

async function toWorkerCloudflareSettingsView(
  env: Env,
  cfg: WorkerStoredCloudflareConfig
): Promise<CloudflareSettingsView> {
  const eff = await resolveWorkerEffectiveTurnstileKeys(env, cfg);
  const envTunnel = normalizePublicOrigin(env.CLOUDFLARE_TUNNEL_PUBLIC_URL?.trim()) || '';
  return {
    turnstileEnabled: eff.enabled,
    turnstileSiteKey: eff.siteKey,
    hasTurnstileSecretKey: Boolean(cfg.turnstileSecretKeyEnc || env.TURNSTILE_SECRET_KEY?.trim()),
    turnstileSecretUnreadable: eff.secretUnreadable,
    turnstileEnvConfigured: eff.envConfigured,
    turnstileKeySourceMismatch: eff.keySourceMismatch,
    tunnelEnabled: cfg.tunnelEnabled || (!cfg.updatedAt && Boolean(envTunnel)),
    tunnelPublicUrl: cfg.tunnelPublicUrl || envTunnel,
    tunnelName: cfg.tunnelName || 'kikuform-tunnel',
    localPort: cfg.localPort || 3000,
    tunnelEnvConfigured: Boolean(envTunnel),
    updatedAt: cfg.updatedAt,
  };
}

async function loadWorkerStripeConfig(db: D1Database): Promise<WorkerStoredStripeConfig> {
  const row = await db
    .prepare('SELECT value, updated_at FROM admin_config WHERE key = ?')
    .bind('stripe_config')
    .first<{ value: string; updated_at: string }>();
  if (!row?.value) {
    return { ...DEFAULT_WORKER_STRIPE_CONFIG, issuer: { ...DEFAULT_WORKER_ISSUER } };
  }
  try {
    const parsed = JSON.parse(row.value) as Partial<WorkerStoredStripeConfig>;
    const rawIssuer: Partial<ReceiptIssuerInfo> =
      parsed.issuer && typeof parsed.issuer === 'object' ? parsed.issuer : {};
    return {
      enabled: Boolean(parsed.enabled),
      mode: parsed.mode === 'live' ? 'live' : 'test',
      publishableKey: typeof parsed.publishableKey === 'string' ? parsed.publishableKey.trim() : '',
      secretKeyEnc: typeof parsed.secretKeyEnc === 'string' ? parsed.secretKeyEnc : null,
      webhookSecretEnc: typeof parsed.webhookSecretEnc === 'string' ? parsed.webhookSecretEnc : null,
      issuer: {
        name:
          typeof rawIssuer.name === 'string' && rawIssuer.name.trim()
            ? rawIssuer.name.trim()
            : DEFAULT_WORKER_ISSUER.name,
        address: typeof rawIssuer.address === 'string' ? rawIssuer.address.trim() : '',
        phone: typeof rawIssuer.phone === 'string' ? rawIssuer.phone.trim() : '',
        registrationNumber:
          typeof rawIssuer.registrationNumber === 'string'
            ? rawIssuer.registrationNumber.trim()
            : '',
      },
      updatedAt: row.updated_at || parsed.updatedAt || null,
    };
  } catch {
    return { ...DEFAULT_WORKER_STRIPE_CONFIG, issuer: { ...DEFAULT_WORKER_ISSUER } };
  }
}

async function resolveWorkerEffectiveStripeKeys(
  env: Env,
  cfg: WorkerStoredStripeConfig
) {
  const envPk = env.STRIPE_PUBLISHABLE_KEY?.trim() || '';
  const envSk = env.STRIPE_SECRET_KEY?.trim() || '';
  const envWh = env.STRIPE_WEBHOOK_SECRET?.trim() || '';
  const decSk = await decryptWebSecretResult(env, cfg.secretKeyEnc);
  const decWh = await decryptWebSecretResult(env, cfg.webhookSecretEnc);
  const publishableKey = cfg.publishableKey || envPk;
  const secretKey = decSk.ok && decSk.value ? decSk.value : envSk;
  const webhookSecret = decWh.ok && decWh.value ? decWh.value : envWh;
  const envConfigured = Boolean(envSk);
  const enabled = cfg.enabled || (!cfg.updatedAt && envConfigured);
  const mode: StripeMode =
    secretKey.startsWith('sk_live_') || publishableKey.startsWith('pk_live_')
      ? 'live'
      : cfg.mode;
  return {
    enabled,
    mode,
    publishableKey,
    secretKey,
    webhookSecret,
    envConfigured,
    secretKeyUnreadable: Boolean(cfg.secretKeyEnc && !decSk.ok && !envSk),
    webhookSecretUnreadable: Boolean(cfg.webhookSecretEnc && !decWh.ok && !envWh),
  };
}

async function toWorkerStripeSettingsView(
  env: Env,
  cfg: WorkerStoredStripeConfig
): Promise<StripeSettingsView> {
  const eff = await resolveWorkerEffectiveStripeKeys(env, cfg);
  return {
    enabled: eff.enabled,
    mode: eff.mode,
    publishableKey: eff.publishableKey,
    hasSecretKey: Boolean(cfg.secretKeyEnc || env.STRIPE_SECRET_KEY?.trim()),
    secretKeyUnreadable: eff.secretKeyUnreadable,
    hasWebhookSecret: Boolean(cfg.webhookSecretEnc || env.STRIPE_WEBHOOK_SECRET?.trim()),
    webhookSecretUnreadable: eff.webhookSecretUnreadable,
    envConfigured: eff.envConfigured,
    issuer: cfg.issuer,
    updatedAt: cfg.updatedAt,
  };
}

function mapWorkerPaymentRow(
  row: WorkerPaymentRow,
  issuer?: ReceiptIssuerInfo | null
): ResponsePaymentSummary {
  return {
    id: row.id,
    status: row.status,
    amount: Number(row.amount),
    currency: row.currency === 'usd' ? 'usd' : 'jpy',
    taxRatePercent: Number(row.tax_rate_percent ?? 10),
    itemName: row.item_name || '',
    receiptNumber: row.receipt_number,
    customerName: row.customer_name ?? null,
    customerEmail: row.customer_email ?? null,
    stripeSessionId: row.stripe_session_id ?? null,
    stripePaymentIntentId: row.stripe_payment_intent_id ?? null,
    paidAt: row.paid_at ?? null,
    receiptEmailSentAt: row.receipt_email_sent_at ?? null,
    issuer: issuer ?? null,
  };
}

async function createWorkerStripePaymentIntent(params: {
  secretKey: string;
  amount: number;
  currency: 'jpy' | 'usd';
  itemName: string;
  surveyTitle: string;
  surveyId: string;
  responseId: string;
  receiptNumber: string;
  customerEmail?: string | null;
}): Promise<{ id: string; clientSecret: string }> {
  const unitAmount = params.currency === 'usd' ? Math.round(params.amount * 100) : Math.round(params.amount);
  const form = new URLSearchParams();
  form.set('amount', String(unitAmount));
  form.set('currency', params.currency);
  form.set('automatic_payment_methods[enabled]', 'true');
  form.set(
    'description',
    `${params.itemName || params.surveyTitle} / ${params.surveyTitle} (領収書番号: ${params.receiptNumber})`
  );
  if (params.customerEmail && STRICT_EMAIL_RE.test(params.customerEmail)) {
    form.set('receipt_email', params.customerEmail);
  }
  form.set('metadata[survey_id]', params.surveyId);
  form.set('metadata[response_id]', params.responseId);
  form.set('metadata[receipt_number]', params.receiptNumber);

  const res = await fetch('https://api.stripe.com/v1/payment_intents', {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${params.secretKey}`,
      'Content-Type': 'application/x-www-form-urlencoded',
    },
    body: form.toString(),
  });
  const data = (await res.json()) as {
    id?: string;
    client_secret?: string;
    error?: { message?: string };
  };
  if (!res.ok || !data.id || !data.client_secret) {
    throw new Error(data?.error?.message || 'Stripe PaymentIntent の作成に失敗しました。');
  }
  return { id: data.id, clientSecret: data.client_secret };
}

async function retrieveWorkerStripePaymentIntent(
  secretKey: string,
  paymentIntentId: string
): Promise<{
  id: string;
  status: string;
  amount: number;
  currency: string;
  receiptEmail: string | null;
  metadata: Record<string, string>;
}> {
  const res = await fetch(
    `https://api.stripe.com/v1/payment_intents/${encodeURIComponent(paymentIntentId)}`,
    {
      method: 'GET',
      headers: { Authorization: `Bearer ${secretKey}` },
    }
  );
  const data = (await res.json()) as {
    id?: string;
    status?: string;
    amount?: number;
    currency?: string;
    receipt_email?: string | null;
    metadata?: Record<string, string>;
    error?: { message?: string };
  };
  if (!res.ok || !data.id) {
    throw new Error(data?.error?.message || 'Stripe PaymentIntent の取得に失敗しました。');
  }
  return {
    id: data.id,
    status: data.status ?? 'unknown',
    amount: Number(data.amount ?? 0),
    currency: (data.currency ?? '').toLowerCase(),
    receiptEmail: data.receipt_email ?? null,
    metadata: data.metadata ?? {},
  };
}

async function verifyWorkerTurnstileToken(
  secretKey: string,
  token: string,
  remoteIp?: string | null
): Promise<{ success: boolean; errorCodes?: string[] }> {
  const cleanSecret = normalizeWorkerTurnstileKey(secretKey);
  const cleanToken = typeof token === 'string' ? token.trim() : '';
  if (!cleanSecret) return { success: false, errorCodes: ['missing-input-secret'] };
  if (!cleanToken || cleanToken.length > 4096) {
    return { success: false, errorCodes: ['missing-input-response'] };
  }
  const params = new URLSearchParams();
  params.set('secret', cleanSecret);
  params.set('response', cleanToken);
  if (remoteIp && remoteIp.trim()) params.set('remoteip', remoteIp.trim());

  let res: Response;
  try {
    res = await fetch('https://challenges.cloudflare.com/turnstile/v0/siteverify', {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: params.toString(),
      signal: AbortSignal.timeout(8000),
    });
  } catch (err) {
    const isTimeout = err instanceof Error && (err.name === 'TimeoutError' || err.name === 'AbortError');
    return { success: false, errorCodes: [isTimeout ? 'timeout-error' : 'network-error'] };
  }
  let data: { success?: boolean; 'error-codes'?: string[] } | null = null;
  try {
    data = (await res.json()) as { success?: boolean; 'error-codes'?: string[] };
  } catch {
    data = null;
  }
  const codes = Array.isArray(data?.['error-codes']) ? data['error-codes'] : [];
  if (!res.ok) {
    return {
      success: false,
      errorCodes: codes.length > 0 ? codes : [`http-${res.status}`],
    };
  }
  if (!data) {
    return { success: false, errorCodes: ['internal-error'] };
  }
  return {
    success: Boolean(data.success),
    errorCodes: codes.length > 0 ? codes : undefined,
  };
}

async function verifyWorkerStripeSignature(
  rawBody: string,
  sigHeader: string,
  webhookSecret: string
): Promise<boolean> {
  if (!sigHeader || !webhookSecret) return false;
  const parts = sigHeader.split(',').map((p) => p.trim());
  let timestamp = '';
  const v1Sigs: string[] = [];
  for (const part of parts) {
    const eq = part.indexOf('=');
    if (eq <= 0) continue;
    const k = part.slice(0, eq);
    const v = part.slice(eq + 1);
    if (k === 't') timestamp = v;
    else if (k === 'v1') v1Sigs.push(v);
  }
  const tsNum = Number(timestamp);
  if (!Number.isFinite(tsNum) || v1Sigs.length === 0) return false;
  if (Math.abs(Math.floor(Date.now() / 1000) - tsNum) > 300) return false;

  const key = await crypto.subtle.importKey(
    'raw',
    encoder.encode(webhookSecret),
    { name: 'HMAC', hash: 'SHA-256' },
    false,
    ['sign']
  );
  const mac = new Uint8Array(
    await crypto.subtle.sign('HMAC', key, encoder.encode(`${timestamp}.${rawBody}`))
  );
  const expectedHex = Array.from(mac, (b) => b.toString(16).padStart(2, '0')).join('');
  return v1Sigs.some((sig) =>
    timingSafeEqualBytes(encoder.encode(sig.toLowerCase()), encoder.encode(expectedHex))
  );
}

async function signWorkerReceiptToken(
  secret: string,
  claims: { responseId: string; surveyId: string },
  ttlMs = 24 * 60 * 60 * 1000
): Promise<string> {
  const payload = toBase64Url(
    encoder.encode(
      JSON.stringify({
        typ: 'receipt',
        responseId: claims.responseId,
        surveyId: claims.surveyId,
        exp: Date.now() + ttlMs,
      })
    )
  );
  const key = await crypto.subtle.importKey(
    'raw',
    encoder.encode(secret),
    { name: 'HMAC', hash: 'SHA-256' },
    false,
    ['sign']
  );
  const sig = new Uint8Array(await crypto.subtle.sign('HMAC', key, encoder.encode(payload)));
  return `${payload}.${toBase64Url(sig)}`;
}

async function verifyWorkerReceiptToken(
  secret: string,
  token: string
): Promise<{ responseId: string; surveyId: string } | null> {
  const dot = token.indexOf('.');
  if (dot <= 0) return null;
  const payload = token.slice(0, dot);
  const sig = token.slice(dot + 1);
  const key = await crypto.subtle.importKey(
    'raw',
    encoder.encode(secret),
    { name: 'HMAC', hash: 'SHA-256' },
    false,
    ['sign']
  );
  const expected = toBase64Url(
    new Uint8Array(await crypto.subtle.sign('HMAC', key, encoder.encode(payload)))
  );
  if (!timingSafeEqualBytes(encoder.encode(sig), encoder.encode(expected))) return null;
  try {
    const decoded = JSON.parse(new TextDecoder().decode(fromBase64Url(payload))) as {
      typ?: string;
      responseId?: string;
      surveyId?: string;
      exp?: number;
    };
    if (decoded.typ !== 'receipt' || !decoded.responseId || !decoded.surveyId) return null;
    if (typeof decoded.exp === 'number' && decoded.exp < Date.now()) return null;
    return { responseId: decoded.responseId, surveyId: decoded.surveyId };
  } catch {
    return null;
  }
}

function generateWorkerReceiptNumber(now = new Date()): string {
  const y = now.getFullYear();
  const m = String(now.getMonth() + 1).padStart(2, '0');
  const d = String(now.getDate()).padStart(2, '0');
  const rand = Array.from(crypto.getRandomValues(new Uint8Array(3)), (b) =>
    b.toString(16).padStart(2, '0')
  )
    .join('')
    .toUpperCase();
  return `REC-${y}${m}${d}-${rand}`;
}

async function dispatchWorkerSurveyEmail(
  env: Env,
  survey: Survey,
  responseId: string,
  submittedAt: string,
  answers: Record<string, AnswerValue>,
  publicOrigin?: string | null
): Promise<void> {
  const cfg = await loadD1SmtpConfig(env.DB);
  if (!cfg.enabled || !cfg.host || !cfg.fromEmail) return;
  if (survey.notification && survey.notification.enabled === false) return;
  const recipients =
    survey.notification?.recipientEmails && survey.notification.recipientEmails.length > 0
      ? survey.notification.recipientEmails
      : cfg.defaultRecipients;
  if (recipients.length === 0) return;

  const dec = await decryptWebSecretResult(env, cfg.passwordEnc);
  if (!dec.ok) {
    throw new Error('保存済みSMTPパスワードを復号できませんでした。SMTP設定画面からパスワードを再入力してください。');
  }
  if (cfg.username && !dec.value) {
    throw new Error('SMTPユーザー名が指定されていますがパスワードが未設定です。SMTP設定画面からパスワードを入力してください。');
  }
  const { subject, text, html, attachments } = buildPlainTextNotificationEmail(
    survey,
    responseId,
    submittedAt,
    answers,
    publicOrigin
  );
  const effectiveFormat: EmailFormat =
    survey.notification?.emailFormat === 'html' || survey.notification?.emailFormat === 'plain'
      ? survey.notification.emailFormat
      : cfg.emailFormat;
  await sendSmtpViaWorkerSocket(
    cfg,
    dec.value,
    recipients,
    subject,
    text,
    attachments,
    effectiveFormat === 'html' ? html : undefined
  );
  await clearD1SmtpLastError(env.DB);
}

async function dispatchWorkerRespondentCopyEmail(
  env: Env,
  survey: Survey,
  responseId: string,
  submittedAt: string,
  answers: Record<string, AnswerValue>,
  recipientEmail: string,
  publicOrigin?: string | null
): Promise<void> {
  const cfg = await loadD1SmtpConfig(env.DB);
  if (!cfg.enabled || !cfg.host || !cfg.fromEmail) return;
  const dec = await decryptWebSecretResult(env, cfg.passwordEnc);
  if (!dec.ok || (cfg.username && !dec.value)) return;
  const { subject, text, html } = buildRespondentCopyEmail(
    survey,
    responseId,
    submittedAt,
    answers,
    publicOrigin
  );
  const effectiveFormat: EmailFormat =
    survey.notification?.emailFormat === 'html' || survey.notification?.emailFormat === 'plain'
      ? survey.notification.emailFormat
      : cfg.emailFormat;
  await sendSmtpViaWorkerSocket(
    cfg,
    dec.value,
    [recipientEmail],
    subject,
    text,
    [],
    effectiveFormat === 'html' ? html : undefined
  );
}

async function dispatchWorkerShareNotificationEmail(
  env: Env,
  params: {
    recipientEmail: string;
    surveyTitle: string;
    surveySlug: string;
    inviterName: string;
    inviterEmail: string;
    editorUrl: string;
    publicOrigin?: string | null;
  }
): Promise<{ emailSent: boolean; emailNote?: string }> {
  const cfg = await loadD1SmtpConfig(env.DB);
  if (!cfg.enabled || !cfg.host || !cfg.fromEmail) {
    return {
      emailSent: false,
      emailNote: 'SMTP設定が未有効のため通知メールは送信されませんでした。',
    };
  }
  try {
    const dec = await decryptWebSecretResult(env, cfg.passwordEnc);
    if (!dec.ok || (cfg.username && !dec.value)) {
      return {
        emailSent: false,
        emailNote: 'SMTPパスワード設定を確認してください。',
      };
    }
    const { subject, text, html } = buildShareNotificationEmail(params);
    await sendSmtpViaWorkerSocket(
      cfg,
      dec.value,
      [params.recipientEmail],
      subject,
      text,
      [],
      cfg.emailFormat === 'html' ? html : undefined
    );
    return { emailSent: true };
  } catch (err) {
    return {
      emailSent: false,
      emailNote: `通知メールの送信に失敗しました: ${formatWorkerSmtpError(err)}`,
    };
  }
}

async function dispatchWorkerPaymentReceiptEmail(
  env: Env,
  params: {
    survey: Survey;
    paymentRow: WorkerPaymentRow;
    responseId: string;
    issuer?: ReceiptIssuerInfo | null;
    publicOrigin?: string | null;
    overrideRecipientEmail?: string | null;
    forceSend?: boolean;
  }
): Promise<{ sent: boolean; recipientEmail?: string; reason?: string }> {
  const { survey, paymentRow, responseId, issuer, publicOrigin } = params;
  const recipient = (params.overrideRecipientEmail || paymentRow.customer_email || '')
    .trim()
    .toLowerCase();
  if (!recipient || !STRICT_EMAIL_RE.test(recipient)) {
    return { sent: false, reason: '有効な送付先メールアドレスがありません。' };
  }

  const cfg = await loadD1SmtpConfig(env.DB);
  if (!cfg.enabled || !cfg.host || !cfg.fromEmail) {
    return { sent: false, reason: 'SMTPメール送信設定が有効になっていません。' };
  }
  const dec = await decryptWebSecretResult(env, cfg.passwordEnc);
  if (!dec.ok || (cfg.username && !dec.value)) {
    return { sent: false, reason: 'SMTPパスワード設定を確認してください。' };
  }

  const nowIso = new Date().toISOString();
  if (!params.forceSend) {
    const claim = await env.DB.prepare(
      `UPDATE survey_payments SET receipt_email_sent_at = ?, updated_at = ?
       WHERE id = ? AND receipt_email_sent_at IS NULL`
    )
      .bind(nowIso, nowIso, paymentRow.id)
      .run();
    if ((claim.meta.changes ?? 0) === 0) {
      return { sent: false, recipientEmail: recipient, reason: '既に領収書メールを送信済みです。' };
    }
  }

  try {
    const mappedPay = mapWorkerPaymentRow(paymentRow, issuer);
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
      publicOrigin,
    });
    const mail = buildPaymentReceiptEmail({
      surveyTitle: survey.title,
      surveySlug: survey.slug,
      responseId,
      payment: mappedPay,
      issuer,
      publicOrigin,
    });
    const effectiveFormat: EmailFormat =
      survey.notification?.emailFormat === 'html' || survey.notification?.emailFormat === 'plain'
        ? survey.notification.emailFormat
        : cfg.emailFormat;

    await sendSmtpViaWorkerSocket(
      cfg,
      dec.value,
      [recipient],
      mail.subject,
      mail.text,
      [
        {
          filename: `receipt-${mappedPay.receiptNumber}.pdf`,
          contentType: 'application/pdf',
          base64Content: uint8ArrayToBase64(pdfBytes),
        },
      ],
      effectiveFormat === 'html' ? mail.html : undefined
    );

    if (params.forceSend) {
      await env.DB.prepare(
        'UPDATE survey_payments SET receipt_email_sent_at = ?, customer_email = COALESCE(customer_email, ?), updated_at = ? WHERE id = ?'
      )
        .bind(nowIso, recipient, nowIso, paymentRow.id)
        .run();
    }
    await clearD1SmtpLastError(env.DB);
    return { sent: true, recipientEmail: recipient };
  } catch (err) {
    if (!params.forceSend) {
      await env.DB.prepare('UPDATE survey_payments SET receipt_email_sent_at = NULL WHERE id = ?')
        .bind(paymentRow.id)
        .run()
        .catch(() => undefined);
    }
    const msg = formatWorkerSmtpError(err);
    await saveD1SmtpLastError(env.DB, msg).catch(() => undefined);
    return { sent: false, recipientEmail: recipient, reason: msg };
  }
}

function captureWorkerLegacySnapshot(row: SurveyRow): PublishedSurveySnapshot {
  const { formMode, sections, questions, notification, payment, security } = deserializeSurveyPayload(
    row.questions_json
  );
  return {
    slug: row.slug,
    title: row.title,
    description: row.description ?? '',
    formMode,
    sections,
    questions,
    notification,
    payment,
    security,
    status: row.status,
    closesAt: row.closes_at ?? null,
    publishedAt: row.updated_at,
  };
}

function resolveWorkerLiveSurvey(row: SurveyRow): Survey {
  const payload = deserializeSurveyPayload(row.questions_json);
  if (payload.publishedSnapshot === null) {
    return {
      id: row.id,
      slug: row.slug,
      title: row.title,
      description: '',
      formMode: payload.formMode,
      sections: [],
      questions: [],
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
      sections: ps.sections,
      questions: ps.questions,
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
    sections: payload.sections,
    questions: payload.questions,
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
  const { formMode, sections, questions, notification, payment, security, publishedSnapshot, draftSlug } =
    deserializeSurveyPayload(row.questions_json);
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
      sections,
      questions,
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
    sections,
    questions,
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
    responseCount: typeof row.response_count === 'number' ? row.response_count : undefined,
    collaboratorCount:
      typeof row.collaborator_count === 'number' ? row.collaborator_count : undefined,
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

async function allocateUniqueSlug(db: D1Database, requested?: string): Promise<string> {
  if (requested && requested.trim()) {
    return requested.trim().toLowerCase();
  }
  for (let i = 0; i < 10; i++) {
    const candidate = generateRandomSlug(8);
    const exists = await db
      .prepare('SELECT id FROM surveys WHERE slug = ?')
      .bind(candidate)
      .first<{ id: string }>();
    if (!exists) return candidate;
  }
  return `${generateRandomSlug(6)}-${Date.now().toString(36).slice(-4)}`;
}

async function parseJsonBody(request: Request): Promise<Record<string, unknown> | null> {
  try {
    const body = await request.json();
    if (!body || typeof body !== 'object' || Array.isArray(body)) return null;
    return body as Record<string, unknown>;
  } catch {
    return null;
  }
}

export default {
  async fetch(request: Request, env: Env, ctx?: ExecutionContext): Promise<Response> {
    const url = new URL(request.url);
    const { pathname } = url;

    if (!pathname.startsWith('/api/')) {
      if (env.ASSETS) {
        const assetResponse = await env.ASSETS.fetch(request);
        const lastSegment = pathname.split('/').pop() || '';
        const looksLikeFile = lastSegment.includes('.');
        if (assetResponse.status !== 404 || looksLikeFile) {
          return assetResponse;
        }
        const indexUrl = new URL('/index.html', url.origin);
        return env.ASSETS.fetch(
          new Request(indexUrl.toString(), {
            method: 'GET',
            headers: request.headers,
          })
        );
      }
      return new Response('Not Found', { status: 404 });
    }

    try {
      await ensureD1Schema(env.DB);
      // -----------------------------------------------------------------------
      // Auth Routes
      // -----------------------------------------------------------------------
      if (pathname === '/api/auth/status' && request.method === 'GET') {
        const auth = await getAuthContext(request, env);
        return json({
          configured: auth.configured,
          authenticated: auth.authenticated,
          authMode: auth.authMode,
          userEmail: auth.userEmail,
          userRole: auth.userRole,
          displayName: auth.displayName,
          initialEmail: auth.initialEmail,
          storageMode: 'd1',
          storageWarning: null,
          realtimeCollab: false,
        });
      }

      if (pathname === '/api/auth/setup' && request.method === 'POST') {
        const auth = await getAuthContext(request, env);
        if (auth.configured) {
          return json({ error: '管理者アカウントは既に設定済みです。' }, 409);
        }
        const body = await parseJsonBody(request);
        const emailRaw =
          typeof body?.email === 'string' && body.email.trim()
            ? body.email.trim().toLowerCase()
            : INITIAL_ADMIN_EMAIL;
        if (!STRICT_EMAIL_RE.test(emailRaw)) {
          return json({ error: '有効なメールアドレスを入力してください。' }, 400);
        }
        const displayName =
          typeof body?.displayName === 'string' && body.displayName.trim()
            ? sanitizeHeaderLine(body.displayName).slice(0, 80)
            : INITIAL_ADMIN_NAME;
        const password = typeof body?.password === 'string' ? body.password : '';
        if (password.length < 8 || password.length > 128) {
          return json({ error: 'パスワードは8〜128文字で入力してください。' }, 400);
        }
        const hashed = await hashPasswordPbkdf2(password);
        const now = new Date().toISOString();
        const userId = crypto.randomUUID();
        const result = await env.DB.prepare(
          `INSERT OR IGNORE INTO admin_users (id, email, display_name, password_hash, role, is_active, created_at, updated_at, last_login_at)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`
        )
          .bind(userId, emailRaw, displayName, hashed, 'owner', 1, now, now, now)
          .run();
        if (!result.meta.changes) {
          return json({ error: '管理者アカウントは既に設定済みです。' }, 409);
        }
        await env.DB.prepare(
          'INSERT OR IGNORE INTO admin_config (key, value, updated_at) VALUES (?, ?, ?)'
        )
          .bind('admin_password_hash', hashed, now)
          .run();
        const secret = await getSessionSecret(env);
        const token = await signAdminToken(secret, { id: userId, email: emailRaw, role: 'owner' });
        return json({ token, authMode: 'claimed', userEmail: emailRaw, userRole: 'owner' }, 201);
      }

      if (pathname === '/api/auth/login' && request.method === 'POST') {
        const auth = await getAuthContext(request, env);
        if (!auth.configured) {
          return json({ error: '先に管理者アカウントの初期設定を行ってください。' }, 400);
        }
        if (auth.authMode === 'cf-access' && auth.adminUser) {
          const secret = await getSessionSecret(env);
          const token = await signAdminToken(secret, {
            id: auth.adminUser.id,
            email: auth.adminUser.email,
            role: auth.adminUser.role,
          });
          return json({
            token,
            authMode: 'cf-access',
            userEmail: auth.adminUser.email,
            userRole: auth.adminUser.role,
          });
        }
        const body = await parseJsonBody(request);
        const email = typeof body?.email === 'string' ? body.email.trim().toLowerCase() : '';
        const password = typeof body?.password === 'string' ? body.password : '';
        if (!email || !STRICT_EMAIL_RE.test(email)) {
          return json({ error: '有効なメールアドレスを入力してください。' }, 400);
        }
        if (!password) {
          return json({ error: 'パスワードを入力してください。' }, 400);
        }

        const userRow = await env.DB.prepare('SELECT * FROM admin_users WHERE email = ?')
          .bind(email)
          .first<AdminUserRow>();
        if (userRow) {
          if (Number(userRow.is_active) !== 1) {
            return json({ error: 'このアカウントは現在無効化されています。' }, 403);
          }
          let valid = await verifyPasswordPbkdf2(password, userRow.password_hash);
          if (!valid && email === INITIAL_ADMIN_EMAIL && auth.envPass) {
            const overridden = await env.DB.prepare('SELECT value FROM admin_config WHERE key = ?')
              .bind('initial_admin_password_overridden')
              .first<{ value: string }>();
            if (
              !overridden?.value &&
              timingSafeEqualBytes(encoder.encode(password), encoder.encode(auth.envPass))
            ) {
              valid = true;
              const syncedHash = await hashPasswordPbkdf2(auth.envPass);
              await env.DB.prepare('UPDATE admin_users SET password_hash = ?, updated_at = ? WHERE id = ?')
                .bind(syncedHash, new Date().toISOString(), userRow.id)
                .run();
            }
          }
          if (valid) {
            await env.DB.prepare('UPDATE admin_users SET last_login_at = ? WHERE id = ?')
              .bind(new Date().toISOString(), userRow.id)
              .run();
            const secret = await getSessionSecret(env);
            const token = await signAdminToken(secret, {
              id: userRow.id,
              email: userRow.email,
              role: userRow.role === 'owner' ? 'owner' : 'admin',
            });
            return json({
              token,
              authMode: auth.authMode,
              userEmail: userRow.email,
              userRole: userRow.role,
            });
          }
        }
        return json({ error: 'メールアドレスまたはパスワードが正しくありません。' }, 401);
      }

      // -----------------------------------------------------------------------
      // Public Respondent Routes (permalink-only)
      // -----------------------------------------------------------------------
      const publicSurveyMatch = pathname.match(/^\/api\/s\/([a-z0-9-]+)$/);
      if (publicSurveyMatch && request.method === 'GET') {
        const slug = publicSurveyMatch[1];
        const row = await env.DB.prepare(
          `SELECT id, slug, title, description, questions_json, status, closes_at, created_at, updated_at
           FROM surveys WHERE slug = ?`
        )
          .bind(slug)
          .first<SurveyRow>();

        if (!row) {
          return json({ error: '指定されたアンケートが見つかりませんでした。' }, 404);
        }

        const mapped = resolveWorkerLiveSurvey(row);
        const expired = isSurveyExpired(mapped.closesAt);
        let reason: 'ok' | 'draft' | 'closed' | 'expired' = 'ok';
        if (mapped.status === 'draft') reason = 'draft';
        else if (mapped.status === 'closed') reason = 'closed';
        else if (expired) reason = 'expired';

        let turnstileSiteKey: string | null = null;
        let paymentOut:
          | (NonNullable<Survey['payment']> & {
              stripeConfigured: boolean;
              publishableKey?: string | null;
              payerRequired?: boolean;
            })
          | null = null;
        if (reason === 'ok') {
          const needStripe = Boolean(mapped.payment?.enabled && mapped.payment.amount > 0);
          const [cfCfg, stripeCfg] = await Promise.all([
            loadWorkerCloudflareConfig(env.DB),
            needStripe ? loadWorkerStripeConfig(env.DB) : Promise.resolve(null),
          ]);
          const tsEff = await resolveWorkerEffectiveTurnstileKeys(env, cfCfg);
          const tsMode = mapped.security?.turnstileMode ?? 'default';
          if (
            (tsMode === 'required' || (tsMode === 'default' && tsEff.enabled)) &&
            tsEff.siteKey &&
            tsEff.secretKey
          ) {
            turnstileSiteKey = tsEff.siteKey;
          }
          if (needStripe && mapped.payment && stripeCfg) {
            const stripeEff = await resolveWorkerEffectiveStripeKeys(env, stripeCfg);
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

        return json({
          available: reason === 'ok',
          reason,
          survey: {
            id: mapped.id,
            slug: mapped.slug,
            title: mapped.title,
            description: mapped.description,
            formMode: mapped.formMode ?? 'survey',
            status: mapped.status,
            closesAt: mapped.closesAt,
            sections: reason === 'ok' ? mapped.sections ?? [] : [],
            questions: reason === 'ok' ? mapped.questions : [],
            allowRespondentCopy: reason === 'ok' ? Boolean(mapped.notification?.sendRespondentCopy) : false,
            turnstileSiteKey,
            payment: paymentOut,
          },
        });
      }

      const submitMatch = pathname.match(/^\/api\/s\/([a-z0-9-]+)\/responses$/);
      if (submitMatch && request.method === 'POST') {
        const slug = submitMatch[1];
        const row = await env.DB.prepare(
          `SELECT id, slug, title, description, questions_json, status, closes_at, created_at, updated_at
           FROM surveys WHERE slug = ?`
        )
          .bind(slug)
          .first<SurveyRow>();

        if (!row) {
          return json({ error: 'アンケートが見つかりませんでした。' }, 404);
        }

        const survey = resolveWorkerLiveSurvey(row);
        if (survey.status !== 'published') {
          return json({ error: 'このアンケートは現在回答を受け付けていません。' }, 403);
        }
        if (isSurveyExpired(survey.closesAt)) {
          return json({ error: 'このアンケートの回答期限は終了しました。' }, 403);
        }

        const body = await parseJsonBody(request);
        if (!body) {
          return json({ error: 'リクエスト形式が不正です。' }, 400);
        }

        const cfCfg = await loadWorkerCloudflareConfig(env.DB);
        const tsEff = await resolveWorkerEffectiveTurnstileKeys(env, cfCfg);
        const tsMode = survey.security?.turnstileMode ?? 'default';
        const tsRequired =
          (tsMode === 'required' || (tsMode === 'default' && tsEff.enabled)) &&
          Boolean(tsEff.siteKey && tsEff.secretKey);
        if (tsRequired) {
          const tsToken = typeof body.turnstileToken === 'string' ? body.turnstileToken.trim() : '';
          const remoteIp = request.headers.get('CF-Connecting-IP');
          const verified = await verifyWorkerTurnstileToken(tsEff.secretKey, tsToken, remoteIp);
          if (!verified.success) {
            const errorCodes = verified.errorCodes ?? [];
            const mappedErr = describeWorkerTurnstileError(errorCodes);
            return json({ error: mappedErr.message, turnstileErrorCodes: errorCodes }, mappedErr.status);
          }
        }

        const validation = validateSubmittedAnswers(survey.questions, body.answers, survey.sections);
        if (!validation.valid) {
          return json(
            { error: '未入力の必須項目、または不正な回答があります。', fieldErrors: validation.fieldErrors },
            400
          );
        }

        let validCopyEmail: string | null = null;
        if (typeof body.copyEmail === 'string' && body.copyEmail.trim()) {
          const copyEmailRaw = body.copyEmail.trim().toLowerCase();
          if (!survey.notification?.sendRespondentCopy) {
            return json({ error: 'このアンケートでは回答コピーの送信が有効になっていません。' }, 400);
          }
          if (copyEmailRaw.length > 254 || !STRICT_EMAIL_RE.test(copyEmailRaw)) {
            return json(
              {
                error: '回答コピー送信先のメールアドレス形式が不正です。',
                fieldErrors: { copyEmail: '有効なメールアドレス（name@example.com）を入力してください。' },
              },
              400
            );
          }
          validCopyEmail = copyEmailRaw;
        }

        const rawPayer =
          body.payer && typeof body.payer === 'object' ? (body.payer as Record<string, unknown>) : null;
        const payerNameRaw =
          typeof rawPayer?.name === 'string' ? sanitizeHeaderLine(rawPayer.name).slice(0, 100) : '';
        const payerEmailRaw =
          typeof rawPayer?.email === 'string' ? rawPayer.email.trim().toLowerCase() : '';
        if (payerEmailRaw && (payerEmailRaw.length > 254 || !STRICT_EMAIL_RE.test(payerEmailRaw))) {
          return json(
            {
              error: '領収書・決済通知先メールアドレスの形式が不正です。',
              fieldErrors: { payerEmail: '有効なメールアドレス（name@example.com）を入力してください。' },
            },
            400
          );
        }

        const responseId = crypto.randomUUID();
        const submittedAt = new Date().toISOString();
        const ua = (request.headers.get('User-Agent') ?? '').slice(0, 240);
        const cfCountry = request.headers.get('CF-IPCountry') ?? '';
        const meta = cfCountry ? `${cfCountry} | ${ua}` : ua;
        const secret = await getSessionSecret(env);
        const receiptToken = await signWorkerReceiptToken(secret, { responseId, surveyId: survey.id });
        const publicOrigin = await resolveWorkerPublicOriginWithTunnel(env, request, url, true);

        const paymentCfg = survey.payment;
        if (paymentCfg?.enabled && paymentCfg.amount > 0) {
          const stripeCfg = await loadWorkerStripeConfig(env.DB);
          const stripeEff = await resolveWorkerEffectiveStripeKeys(env, stripeCfg);
          if (
            !stripeEff.secretKey ||
            !stripeEff.publishableKey ||
            (!stripeEff.enabled && !stripeEff.envConfigured)
          ) {
            return json(
              {
                error:
                  'Stripe の公開可能キーおよびシークレットキーが設定されていません。管理画面の「設定」→「Stripe決済」をご確認ください。',
              },
              400
            );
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
            return json(
              {
                error: '領収書メール送付のため、お支払い者メールアドレスを入力してください。',
                fieldErrors: { payerEmail: 'メールアドレスを入力してください。' },
              },
              400
            );
          }

          const paymentId = crypto.randomUUID();
          const receiptNumber = generateWorkerReceiptNumber();

          await env.DB.prepare(
            `INSERT INTO responses (id, survey_id, answers_json, submitted_at, user_agent_or_meta)
             VALUES (?, ?, ?, ?, ?)`
          )
            .bind(responseId, survey.id, JSON.stringify(validation.answers), submittedAt, meta || null)
            .run();

          await env.DB.prepare(
            `INSERT INTO survey_payments (
              id, survey_id, response_id, provider, stripe_session_id, stripe_payment_intent_id,
              receipt_number, amount, currency, tax_rate_percent, item_name, customer_name, customer_email,
              status, paid_at, created_at, updated_at
            ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
          )
            .bind(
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
              submittedAt
            )
            .run();

          try {
            const intent = await createWorkerStripePaymentIntent({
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

            await env.DB.prepare(
              'UPDATE survey_payments SET stripe_payment_intent_id = ?, updated_at = ? WHERE id = ?'
            )
              .bind(intent.id, new Date().toISOString(), paymentId)
              .run();
            const paymentRow = await env.DB.prepare('SELECT * FROM survey_payments WHERE id = ?')
              .bind(paymentId)
              .first<WorkerPaymentRow>();

            return json(
              {
                id: responseId,
                surveyId: survey.id,
                submittedAt,
                copyRequested: Boolean(validCopyEmail),
                paymentRequired: true,
                clientSecret: intent.clientSecret,
                publishableKey: stripeEff.publishableKey,
                receiptToken,
                payment: paymentRow ? mapWorkerPaymentRow(paymentRow, stripeCfg.issuer) : null,
              },
              201
            );
          } catch (err) {
            await env.DB.prepare('UPDATE survey_payments SET status = ?, updated_at = ? WHERE id = ?')
              .bind('failed', new Date().toISOString(), paymentId)
              .run();
            return json(
              {
                error:
                  err instanceof Error
                    ? err.message
                    : 'Stripe PaymentIntent の作成に失敗しました。設定をご確認ください。',
              },
              502
            );
          }
        }

        await env.DB.prepare(
          `INSERT INTO responses (id, survey_id, answers_json, submitted_at, user_agent_or_meta)
           VALUES (?, ?, ?, ?, ?)`
        )
          .bind(responseId, survey.id, JSON.stringify(validation.answers), submittedAt, meta || null)
          .run();

        const emailTasks: Promise<unknown>[] = [
          dispatchWorkerSurveyEmail(
            env,
            survey,
            responseId,
            submittedAt,
            validation.answers,
            publicOrigin
          ).catch(async (err) => {
            const msg = formatWorkerSmtpError(err);
            await saveD1SmtpLastError(env.DB, msg).catch(() => undefined);
            console.warn(`Survey email notification deferred/failed for ${survey.id}: ${msg}`);
          }),
        ];
        if (validCopyEmail) {
          emailTasks.push(
            dispatchWorkerRespondentCopyEmail(
              env,
              survey,
              responseId,
              submittedAt,
              validation.answers,
              validCopyEmail,
              publicOrigin
            ).catch((err) => {
              console.warn(
                `Respondent copy email deferred/failed for ${survey.id}: ${formatWorkerSmtpError(err)}`
              );
            })
          );
        }
        const combinedEmails = Promise.allSettled(emailTasks);
        if (ctx?.waitUntil) ctx.waitUntil(combinedEmails);
        else void combinedEmails;

        return json(
          {
            id: responseId,
            surveyId: survey.id,
            submittedAt,
            copyRequested: Boolean(validCopyEmail),
            receiptToken,
          },
          201
        );
      }

      const paymentConfirmMatch = pathname.match(/^\/api\/s\/([a-z0-9-]+)\/payment-confirm$/);
      if (paymentConfirmMatch && request.method === 'POST') {
        const slug = paymentConfirmMatch[1];
        const body = await parseJsonBody(request);
        if (!body) return json({ error: 'リクエスト形式が不正です。' }, 400);

        const responseId = typeof body.responseId === 'string' ? body.responseId.trim() : '';
        const paymentIntentId =
          typeof body.paymentIntentId === 'string' ? body.paymentIntentId.trim() : '';
        const receiptToken = typeof body.receiptToken === 'string' ? body.receiptToken.trim() : '';
        const customerNameOverride =
          typeof body.customerName === 'string'
            ? sanitizeHeaderLine(body.customerName).slice(0, 100)
            : '';
        const customerEmailOverrideRaw =
          typeof body.customerEmail === 'string' ? body.customerEmail.trim().toLowerCase() : '';
        const customerEmailOverride =
          customerEmailOverrideRaw && STRICT_EMAIL_RE.test(customerEmailOverrideRaw)
            ? customerEmailOverrideRaw
            : null;

        if (!responseId || !paymentIntentId || !receiptToken) {
          return json({ error: '決済確認に必要なパラメータが不足しています。' }, 400);
        }

        const secret = await getSessionSecret(env);
        const claims = await verifyWorkerReceiptToken(secret, receiptToken);
        if (!claims || claims.responseId !== responseId) {
          return json({ error: '決済確認トークンが無効または期限切れです。' }, 403);
        }

        const [row, responseRow, paymentRow, stripeCfg] = await Promise.all([
          env.DB.prepare(
            `SELECT id, slug, title, description, questions_json, status, closes_at, created_at, updated_at
             FROM surveys WHERE slug = ?`
          )
            .bind(slug)
            .first<SurveyRow>(),
          env.DB.prepare('SELECT * FROM responses WHERE id = ? AND survey_id = ?')
            .bind(responseId, claims.surveyId)
            .first<ResponseRow>(),
          env.DB.prepare('SELECT * FROM survey_payments WHERE response_id = ? AND survey_id = ?')
            .bind(responseId, claims.surveyId)
            .first<WorkerPaymentRow>(),
          loadWorkerStripeConfig(env.DB),
        ]);

        if (!row || row.id !== claims.surveyId) {
          return json({ error: '対象のフォームが見つかりませんでした。' }, 404);
        }
        if (!responseRow || !paymentRow) {
          return json({ error: '該当する決済レコードが見つかりませんでした。' }, 404);
        }

        const survey = resolveWorkerLiveSurvey(row);
        const stripeEff = await resolveWorkerEffectiveStripeKeys(env, stripeCfg);
        if (!stripeEff.secretKey) {
          return json({ error: 'Stripe シークレットキーが設定されていません。' }, 400);
        }
        if (
          paymentRow.stripe_payment_intent_id &&
          paymentRow.stripe_payment_intent_id !== paymentIntentId
        ) {
          return json({ error: '決済IDが一致しません。' }, 400);
        }

        const pi = await retrieveWorkerStripePaymentIntent(stripeEff.secretKey, paymentIntentId);
        const expectedUnitAmount =
          paymentRow.currency === 'usd'
            ? Math.round(Number(paymentRow.amount) * 100)
            : Math.round(Number(paymentRow.amount));
        if (pi.metadata?.response_id && pi.metadata.response_id !== responseId) {
          return json({ error: '決済メタデータが受付番号と一致しません。' }, 403);
        }
        if (pi.currency !== paymentRow.currency || pi.amount !== expectedUnitAmount) {
          return json({ error: '決済金額または通貨の検証に失敗しました。' }, 400);
        }
        if (pi.status !== 'succeeded') {
          return json(
            {
              error: `お支払いがまだ完了していません（状態: ${pi.status}）。カード情報をご確認のうえ再度お試しください。`,
              status: pi.status,
            },
            400
          );
        }

        const now = new Date().toISOString();
        const upd = await env.DB.prepare(
          `UPDATE survey_payments
           SET status = 'paid',
               stripe_payment_intent_id = COALESCE(stripe_payment_intent_id, ?),
               customer_name = COALESCE(NULLIF(customer_name, ''), ?),
               customer_email = COALESCE(NULLIF(customer_email, ''), ?),
               paid_at = COALESCE(paid_at, ?),
               updated_at = ?
           WHERE id = ? AND status != 'paid'`
        )
          .bind(
            pi.id,
            customerNameOverride || null,
            customerEmailOverride || pi.receiptEmail || null,
            now,
            now,
            paymentRow.id
          )
          .run();

        const latestPaymentRow =
          (await env.DB.prepare('SELECT * FROM survey_payments WHERE id = ?')
            .bind(paymentRow.id)
            .first<WorkerPaymentRow>()) ?? paymentRow;
        const mappedResp = mapResponseRow(responseRow);
        const publicOrigin = await resolveWorkerPublicOriginWithTunnel(env, request, url, false);

        let receiptEmailSent = Boolean(latestPaymentRow.receipt_email_sent_at);
        if ((upd.meta.changes ?? 0) > 0) {
          const notifTask = dispatchWorkerSurveyEmail(
            env,
            survey,
            mappedResp.id,
            mappedResp.submittedAt,
            mappedResp.answers,
            publicOrigin
          ).catch(() => undefined);
          let receiptTask: Promise<void> = Promise.resolve();
          if (survey.payment?.issueReceipt !== false && survey.payment?.sendReceiptEmail !== false) {
            receiptTask = dispatchWorkerPaymentReceiptEmail(env, {
              survey,
              paymentRow: latestPaymentRow,
              responseId: mappedResp.id,
              issuer: stripeCfg.issuer,
              publicOrigin,
            })
              .then((r) => {
                if (r.sent) receiptEmailSent = true;
              })
              .catch(() => undefined);
          }
          const combined = Promise.allSettled([notifTask, receiptTask]);
          if (ctx?.waitUntil) ctx.waitUntil(combined);
          else await combined;
        }

        return json({
          status: latestPaymentRow.status,
          payment: mapWorkerPaymentRow(latestPaymentRow, stripeCfg.issuer),
          response: mappedResp,
          receiptEmailSent,
        });
      }

      const paymentStatusMatch = pathname.match(/^\/api\/s\/([a-z0-9-]+)\/payment-status$/);
      if (paymentStatusMatch && request.method === 'GET') {
        const slug = paymentStatusMatch[1];
        const responseId = (url.searchParams.get('response_id') ?? '').trim();
        const sessionId = (url.searchParams.get('session_id') ?? '').trim();
        const receiptToken = (url.searchParams.get('receipt_token') ?? '').trim();
        if (!responseId || !receiptToken) {
          return json({ error: '確認パラメータが不足しています。' }, 400);
        }
        const secret = await getSessionSecret(env);
        const claims = await verifyWorkerReceiptToken(secret, receiptToken);
        if (!claims || claims.responseId !== responseId) {
          return json({ error: '控え・領収書の閲覧トークンが無効または期限切れです。' }, 403);
        }
        const row = await env.DB.prepare(
          `SELECT id, slug, title, description, questions_json, status, closes_at, created_at, updated_at
           FROM surveys WHERE slug = ?`
        )
          .bind(slug)
          .first<SurveyRow>();
        if (!row || row.id !== claims.surveyId) {
          return json({ error: 'アンケートが見つかりませんでした。' }, 404);
        }
        const survey = resolveWorkerLiveSurvey(row);
        const responseRow = await env.DB.prepare(
          'SELECT * FROM responses WHERE id = ? AND survey_id = ?'
        )
          .bind(responseId, survey.id)
          .first<ResponseRow>();
        if (!responseRow) {
          return json({ error: '該当する回答記録が見つかりません。' }, 404);
        }
        let paymentRow = await env.DB.prepare(
          'SELECT * FROM survey_payments WHERE response_id = ? AND survey_id = ?'
        )
          .bind(responseId, survey.id)
          .first<WorkerPaymentRow>();
        const stripeCfg = await loadWorkerStripeConfig(env.DB);
        const stripeEff = await resolveWorkerEffectiveStripeKeys(env, stripeCfg);

        if (
          paymentRow &&
          paymentRow.status !== 'paid' &&
          sessionId &&
          paymentRow.stripe_session_id === sessionId &&
          stripeEff.secretKey
        ) {
          const checkRes = await fetch(
            `https://api.stripe.com/v1/checkout/sessions/${encodeURIComponent(sessionId)}`,
            { headers: { Authorization: `Bearer ${stripeEff.secretKey}` } }
          );
          if (checkRes.ok) {
            const sess = (await checkRes.json()) as {
              payment_status?: string;
              payment_intent?: string | { id?: string } | null;
              customer_details?: { name?: string | null; email?: string | null };
            };
            if (sess.payment_status === 'paid') {
              const now = new Date().toISOString();
              const piId =
                typeof sess.payment_intent === 'string'
                  ? sess.payment_intent
                  : sess.payment_intent?.id ?? null;
              const upd = await env.DB.prepare(
                `UPDATE survey_payments
                 SET status = 'paid',
                     stripe_payment_intent_id = COALESCE(?, stripe_payment_intent_id),
                     customer_name = COALESCE(customer_name, ?),
                     customer_email = COALESCE(customer_email, ?),
                     paid_at = COALESCE(paid_at, ?),
                     updated_at = ?
                 WHERE id = ? AND status != 'paid'`
              )
                .bind(
                  piId,
                  sess.customer_details?.name ?? null,
                  sess.customer_details?.email ?? null,
                  now,
                  now,
                  paymentRow.id
                )
                .run();
              paymentRow = await env.DB.prepare('SELECT * FROM survey_payments WHERE id = ?')
                .bind(paymentRow.id)
                .first<WorkerPaymentRow>();
              if ((upd.meta.changes ?? 0) > 0 && paymentRow) {
                const mappedResp = mapResponseRow(responseRow);
                const publicOrigin = await resolveWorkerPublicOriginWithTunnel(env, request, url, false);
                const tasks: Promise<unknown>[] = [
                  dispatchWorkerSurveyEmail(
                    env,
                    survey,
                    mappedResp.id,
                    mappedResp.submittedAt,
                    mappedResp.answers,
                    publicOrigin
                  ).catch(() => undefined),
                ];
                if (survey.payment?.issueReceipt !== false && survey.payment?.sendReceiptEmail !== false) {
                  tasks.push(
                    dispatchWorkerPaymentReceiptEmail(env, {
                      survey,
                      paymentRow,
                      responseId: mappedResp.id,
                      issuer: stripeCfg.issuer,
                      publicOrigin,
                    }).catch(() => undefined)
                  );
                }
                const combined = Promise.allSettled(tasks);
                if (ctx?.waitUntil) ctx.waitUntil(combined);
              }
            }
          }
        }

        return json({
          status: paymentRow?.status ?? 'paid',
          payment: paymentRow ? mapWorkerPaymentRow(paymentRow, stripeCfg.issuer) : null,
          response: mapResponseRow(responseRow),
        });
      }

      if (pathname === '/api/stripe/webhook' && request.method === 'POST') {
        const stripeCfg = await loadWorkerStripeConfig(env.DB);
        const stripeEff = await resolveWorkerEffectiveStripeKeys(env, stripeCfg);
        if (!stripeEff.webhookSecret) {
          return json({ error: 'Stripe Webhook シークレットが設定されていません。' }, 400);
        }
        const rawBody = await request.text();
        const sigHeader = request.headers.get('stripe-signature') || '';
        const validSig = await verifyWorkerStripeSignature(rawBody, sigHeader, stripeEff.webhookSecret);
        if (!validSig) {
          return json({ error: 'Stripe Webhook 署名の検証に失敗しました。' }, 400);
        }
        const event = JSON.parse(rawBody) as {
          type?: string;
          data?: {
            object?: {
              id?: string;
              payment_status?: string;
              payment_intent?: string | null;
              receipt_email?: string | null;
              customer_details?: { name?: string | null; email?: string | null };
            };
          };
        };
        const obj = event?.data?.object;
        if (event?.type === 'payment_intent.succeeded' && obj?.id) {
          const paymentRow = await env.DB.prepare(
            'SELECT * FROM survey_payments WHERE stripe_payment_intent_id = ?'
          )
            .bind(obj.id)
            .first<WorkerPaymentRow>();
          if (paymentRow) {
            const now = new Date().toISOString();
            const upd = await env.DB.prepare(
              `UPDATE survey_payments
               SET status = 'paid',
                   customer_email = COALESCE(NULLIF(customer_email, ''), ?),
                   paid_at = COALESCE(paid_at, ?),
                   updated_at = ?
               WHERE id = ? AND status != 'paid'`
            )
              .bind(obj.receipt_email ?? null, now, now, paymentRow.id)
              .run();
            const refreshedPayment =
              (await env.DB.prepare('SELECT * FROM survey_payments WHERE id = ?')
                .bind(paymentRow.id)
                .first<WorkerPaymentRow>()) ?? paymentRow;
            const [sRow, rRow] = await Promise.all([
              env.DB.prepare('SELECT * FROM surveys WHERE id = ?')
                .bind(paymentRow.survey_id)
                .first<SurveyRow>(),
              env.DB.prepare('SELECT * FROM responses WHERE id = ?')
                .bind(paymentRow.response_id)
                .first<ResponseRow>(),
            ]);
            if (sRow && rRow) {
              const liveSurvey = resolveWorkerLiveSurvey(sRow);
              const mappedResp = mapResponseRow(rRow);
              const publicOrigin = await resolveWorkerPublicOriginWithTunnel(env, request, url, false);
              const tasks: Promise<unknown>[] = [];
              if ((upd.meta.changes ?? 0) > 0) {
                tasks.push(
                  dispatchWorkerSurveyEmail(
                    env,
                    liveSurvey,
                    mappedResp.id,
                    mappedResp.submittedAt,
                    mappedResp.answers,
                    publicOrigin
                  ).catch(() => undefined)
                );
              }
              if (
                liveSurvey.payment?.issueReceipt !== false &&
                liveSurvey.payment?.sendReceiptEmail !== false
              ) {
                tasks.push(
                  dispatchWorkerPaymentReceiptEmail(env, {
                    survey: liveSurvey,
                    paymentRow: refreshedPayment,
                    responseId: mappedResp.id,
                    issuer: stripeCfg.issuer,
                    publicOrigin,
                  }).catch(() => undefined)
                );
              }
              if (tasks.length > 0) {
                const combined = Promise.allSettled(tasks);
                if (ctx?.waitUntil) ctx.waitUntil(combined);
                else await combined;
              }
            }
          }
        } else if (event?.type === 'payment_intent.payment_failed' && obj?.id) {
          await env.DB.prepare(
            `UPDATE survey_payments SET status = 'failed', updated_at = ?
             WHERE stripe_payment_intent_id = ? AND status = 'pending'`
          )
            .bind(new Date().toISOString(), obj.id)
            .run();
        } else if (event?.type === 'checkout.session.completed' && obj?.id && obj.payment_status === 'paid') {
          const paymentRow = await env.DB.prepare(
            'SELECT * FROM survey_payments WHERE stripe_session_id = ?'
          )
            .bind(obj.id)
            .first<WorkerPaymentRow>();
          if (paymentRow) {
            const now = new Date().toISOString();
            const upd = await env.DB.prepare(
              `UPDATE survey_payments
               SET status = 'paid',
                   stripe_payment_intent_id = COALESCE(?, stripe_payment_intent_id),
                   customer_name = COALESCE(customer_name, ?),
                   customer_email = COALESCE(customer_email, ?),
                   paid_at = COALESCE(paid_at, ?),
                   updated_at = ?
               WHERE id = ? AND status != 'paid'`
            )
              .bind(
                typeof obj.payment_intent === 'string' ? obj.payment_intent : null,
                obj.customer_details?.name ?? null,
                obj.customer_details?.email ?? null,
                now,
                now,
                paymentRow.id
              )
              .run();
            const refreshedPayment =
              (await env.DB.prepare('SELECT * FROM survey_payments WHERE id = ?')
                .bind(paymentRow.id)
                .first<WorkerPaymentRow>()) ?? paymentRow;
            const [sRow, rRow] = await Promise.all([
              env.DB.prepare('SELECT * FROM surveys WHERE id = ?')
                .bind(paymentRow.survey_id)
                .first<SurveyRow>(),
              env.DB.prepare('SELECT * FROM responses WHERE id = ?')
                .bind(paymentRow.response_id)
                .first<ResponseRow>(),
            ]);
            if (sRow && rRow) {
              const liveSurvey = resolveWorkerLiveSurvey(sRow);
              const mappedResp = mapResponseRow(rRow);
              const publicOrigin = await resolveWorkerPublicOriginWithTunnel(env, request, url, false);
              const tasks: Promise<unknown>[] = [];
              if ((upd.meta.changes ?? 0) > 0) {
                tasks.push(
                  dispatchWorkerSurveyEmail(
                    env,
                    liveSurvey,
                    mappedResp.id,
                    mappedResp.submittedAt,
                    mappedResp.answers,
                    publicOrigin
                  ).catch(() => undefined)
                );
              }
              if (
                liveSurvey.payment?.issueReceipt !== false &&
                liveSurvey.payment?.sendReceiptEmail !== false
              ) {
                tasks.push(
                  dispatchWorkerPaymentReceiptEmail(env, {
                    survey: liveSurvey,
                    paymentRow: refreshedPayment,
                    responseId: mappedResp.id,
                    issuer: stripeCfg.issuer,
                    publicOrigin,
                  }).catch(() => undefined)
                );
              }
              if (tasks.length > 0) {
                const combined = Promise.allSettled(tasks);
                if (ctx?.waitUntil) ctx.waitUntil(combined);
                else await combined;
              }
            }
          }
        } else if (event?.type === 'checkout.session.expired' && obj?.id) {
          await env.DB.prepare(
            `UPDATE survey_payments SET status = 'cancelled', updated_at = ?
             WHERE stripe_session_id = ? AND status = 'pending'`
          )
            .bind(new Date().toISOString(), obj.id)
            .run();
        }
        return json({ received: true });
      }

      // -----------------------------------------------------------------------
      // Protected Admin Routes
      // -----------------------------------------------------------------------
      if (pathname.startsWith('/api/admin/')) {
        const auth = await getAuthContext(request, env);
        if (!auth.authenticated || !auth.adminUser) {
          return json({ error: '管理者認証が必要です。' }, 401);
        }

        if (pathname === '/api/admin/users' && request.method === 'GET') {
          const { results } = await env.DB.prepare(
            "SELECT * FROM admin_users ORDER BY CASE WHEN role = 'owner' THEN 0 ELSE 1 END, created_at ASC"
          ).all<AdminUserRow>();
          return json({
            users: results.map(mapAdminUserRow),
            currentUserId: auth.adminUser.id,
            currentUserEmail: auth.adminUser.email,
          });
        }

        if (pathname === '/api/admin/users' && request.method === 'POST') {
          const body = await parseJsonBody(request);
          if (!body) return json({ error: 'JSONボディが不正です。' }, 400);
          const email = typeof body.email === 'string' ? body.email.trim().toLowerCase() : '';
          const displayName =
            typeof body.displayName === 'string' && body.displayName.trim()
              ? sanitizeHeaderLine(body.displayName).slice(0, 80)
              : email;
          const password = typeof body.password === 'string' ? body.password : '';
          const requestedRole: AdminUserRole = body.role === 'owner' ? 'owner' : 'admin';

          if (!email || !STRICT_EMAIL_RE.test(email)) {
            return json({ error: '有効なメールアドレスを入力してください。' }, 400);
          }
          if (password.length < 8 || password.length > 128) {
            return json({ error: 'パスワードは8〜128文字で入力してください。' }, 400);
          }
          if (requestedRole === 'owner' && auth.adminUser.role !== 'owner') {
            return json({ error: 'オーナー権限ユーザーの追加はオーナーのみ実行できます。' }, 403);
          }
          const existing = await env.DB.prepare('SELECT id FROM admin_users WHERE email = ?')
            .bind(email)
            .first<{ id: string }>();
          if (existing) {
            return json({ error: 'このメールアドレスは既に登録されています。' }, 409);
          }
          const id = crypto.randomUUID();
          const now = new Date().toISOString();
          const passwordHash = await hashPasswordPbkdf2(password);
          await env.DB.prepare(
            `INSERT INTO admin_users (id, email, display_name, password_hash, role, is_active, created_at, updated_at, last_login_at)
             VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`
          )
            .bind(id, email, displayName, passwordHash, requestedRole, 1, now, now, null)
            .run();
          const created = await env.DB.prepare('SELECT * FROM admin_users WHERE id = ?')
            .bind(id)
            .first<AdminUserRow>();
          return json({ user: mapAdminUserRow(created!) }, 201);
        }

        const userItemMatch = pathname.match(/^\/api\/admin\/users\/([^/]+)$/);
        if (userItemMatch && request.method === 'PATCH') {
          const targetId = decodeURIComponent(userItemMatch[1]);
          const target = await env.DB.prepare('SELECT * FROM admin_users WHERE id = ?')
            .bind(targetId)
            .first<AdminUserRow>();
          if (!target) return json({ error: '対象ユーザーが見つかりませんでした。' }, 404);
          const body = await parseJsonBody(request);
          if (!body) return json({ error: 'JSONボディが不正です。' }, 400);
          const targetIsSelf =
            auth.adminUser.id === target.id || auth.adminUser.email === target.email;
          if (target.role === 'owner' && auth.adminUser.role !== 'owner') {
            return json({ error: 'オーナーアカウントはオーナーのみ変更できます。' }, 403);
          }
          let nextDisplayName = target.display_name;
          if (typeof body.displayName === 'string') {
            const cleaned = sanitizeHeaderLine(body.displayName).slice(0, 80);
            if (!cleaned) return json({ error: '表示名を入力してください。' }, 400);
            nextDisplayName = cleaned;
          }
          let nextRole: AdminUserRole = target.role === 'owner' ? 'owner' : 'admin';
          if (body.role === 'owner' || body.role === 'admin') {
            if (body.role === 'owner' && auth.adminUser.role !== 'owner') {
              return json({ error: 'オーナー権限の付与はオーナーのみ実行できます。' }, 403);
            }
            nextRole = body.role;
          }
          let nextIsActive = Number(target.is_active) === 1;
          if (typeof body.isActive === 'boolean') {
            if (targetIsSelf && !body.isActive) {
              return json({ error: '現在ログイン中の自分自身のアカウントは無効化できません。' }, 400);
            }
            nextIsActive = body.isActive;
          }
          if (target.role === 'owner' && (nextRole !== 'owner' || !nextIsActive)) {
            const activeOwners = await env.DB.prepare(
              'SELECT COUNT(*) AS count FROM admin_users WHERE role = ? AND is_active = 1 AND id != ?'
            )
              .bind('owner', target.id)
              .first<{ count: number }>();
            if (Number(activeOwners?.count ?? 0) === 0) {
              return json(
                { error: '最後の有効なオーナーアカウントは停止または権限変更できません。' },
                400
              );
            }
          }
          let nextHash = target.password_hash;
          let passwordChanged = false;
          if (typeof body.password === 'string' && body.password.length > 0) {
            if (body.password.length < 8 || body.password.length > 128) {
              return json({ error: 'パスワードは8〜128文字で入力してください。' }, 400);
            }
            nextHash = await hashPasswordPbkdf2(body.password);
            passwordChanged = true;
          }
          const now = new Date().toISOString();
          await env.DB.prepare(
            `UPDATE admin_users SET display_name = ?, role = ?, is_active = ?, password_hash = ?, updated_at = ? WHERE id = ?`
          )
            .bind(nextDisplayName, nextRole, nextIsActive ? 1 : 0, nextHash, now, target.id)
            .run();
          if (passwordChanged && target.email === INITIAL_ADMIN_EMAIL) {
            await env.DB.prepare(
              `INSERT INTO admin_config (key, value, updated_at) VALUES (?, ?, ?)
               ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at`
            )
              .bind('initial_admin_password_overridden', '1', now)
              .run();
          }
          const updated = await env.DB.prepare('SELECT * FROM admin_users WHERE id = ?')
            .bind(target.id)
            .first<AdminUserRow>();
          return json({ user: mapAdminUserRow(updated!) });
        }

        if (userItemMatch && request.method === 'DELETE') {
          const targetId = decodeURIComponent(userItemMatch[1]);
          const target = await env.DB.prepare('SELECT * FROM admin_users WHERE id = ?')
            .bind(targetId)
            .first<AdminUserRow>();
          if (!target) return json({ error: '対象ユーザーが見つかりませんでした。' }, 404);
          if (auth.adminUser.id === target.id || auth.adminUser.email === target.email) {
            return json({ error: '現在ログイン中の自分自身のアカウントは削除できません。' }, 400);
          }
          if (target.role === 'owner') {
            if (auth.adminUser.role !== 'owner') {
              return json({ error: 'オーナーアカウントはオーナーのみ削除できます。' }, 403);
            }
            const otherOwners = await env.DB.prepare(
              'SELECT COUNT(*) AS count FROM admin_users WHERE role = ? AND is_active = 1 AND id != ?'
            )
              .bind('owner', target.id)
              .first<{ count: number }>();
            if (Number(otherOwners?.count ?? 0) === 0) {
              return json({ error: '最後のオーナーアカウントは削除できません。' }, 400);
            }
          }
          await env.DB.prepare('DELETE FROM admin_users WHERE id = ?').bind(target.id).run();
          return json({ deleted: true });
        }

        if (pathname === '/api/admin/smtp' && request.method === 'GET') {
          const cfg = await loadD1SmtpConfig(env.DB);
          return json({ settings: await toSmtpSettingsView(env, cfg) });
        }

        if (pathname === '/api/admin/smtp' && request.method === 'PUT') {
          const body = await parseJsonBody(request);
          if (!body) return json({ error: 'JSONボディが不正です。' }, 400);
          const existing = await loadD1SmtpConfig(env.DB);
          const check = await validateD1SmtpPayload(env, body, existing, false);
          if (!check.valid || !check.config) {
            return json({ error: check.error || 'SMTP設定が不正です。' }, 400);
          }
          const now = check.config.updatedAt || new Date().toISOString();
          await env.DB.prepare(
            `INSERT INTO admin_config (key, value, updated_at)
             VALUES (?, ?, ?)
             ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at`
          )
            .bind('smtp_config', JSON.stringify(check.config), now)
            .run();
          await clearD1SmtpLastError(env.DB);
          return json({ settings: await toSmtpSettingsView(env, check.config) });
        }

        if (pathname === '/api/admin/smtp/test' && request.method === 'POST') {
          const body = await parseJsonBody(request);
          if (!body) return json({ error: 'JSONボディが不正です。' }, 400);
          const testRecipient =
            typeof body.testRecipient === 'string' ? body.testRecipient.trim().toLowerCase() : '';
          if (!testRecipient || !STRICT_EMAIL_RE.test(testRecipient)) {
            return json({ error: '有効なテスト送信先メールアドレスを入力してください。' }, 400);
          }
          const existing = await loadD1SmtpConfig(env.DB);
          const check = await validateD1SmtpPayload(env, body, existing, true);
          if (!check.valid || !check.config) {
            return json({ error: check.error || 'SMTP設定が不正です。' }, 400);
          }
          try {
            const dec = await decryptWebSecretResult(env, check.config.passwordEnc);
            if (!dec.ok) {
              return json({ error: '保存済みSMTPパスワードを復号できませんでした。再度パスワードを入力してください。' }, 400);
            }
            if (check.config.username && !dec.value) {
              return json({ error: 'SMTPユーザー名に対するパスワードを入力してください。' }, 400);
            }
            const nowJa = new Date().toLocaleString('ja-JP', { timeZone: 'Asia/Tokyo', hour12: false });
            await sendSmtpViaWorkerSocket(
              check.config,
              dec.value,
              [testRecipient],
              '【テスト送信】関原賢樹　集計システム SMTP連携確認',
              [
                'このメールは「関原賢樹　集計システム」のSMTP設定テスト送信です。',
                '',
                `送信日時: ${nowJa}`,
                `SMTPホスト: ${check.config.host}:${check.config.port}`,
                `暗号化方式: ${check.config.security.toUpperCase()}`,
                '',
                '回答受信時にはこの形式でプレーンテキスト本文と添付ファイルが送信されます。',
              ].join('\r\n'),
              []
            );
            await clearD1SmtpLastError(env.DB);
            return json({ sent: true, recipient: testRecipient });
          } catch (err) {
            const msg = formatWorkerSmtpError(err);
            return json({ error: `SMTPテスト送信に失敗しました: ${msg}` }, 502);
          }
        }

        if (pathname === '/api/admin/cloudflare' && request.method === 'GET') {
          const cfg = await loadWorkerCloudflareConfig(env.DB);
          return json({ settings: await toWorkerCloudflareSettingsView(env, cfg) });
        }

        if (pathname === '/api/admin/cloudflare' && request.method === 'PUT') {
          const body = await parseJsonBody(request);
          if (!body) return json({ error: 'JSONボディが不正です。' }, 400);
          const existing = await loadWorkerCloudflareConfig(env.DB);
          const turnstileEnabled = Boolean(body.turnstileEnabled);
          const turnstileSiteKey = normalizeWorkerTurnstileKey(body.turnstileSiteKey).slice(0, 120);
          const tunnelEnabled = Boolean(body.tunnelEnabled);
          const rawTunnelUrl =
            typeof body.tunnelPublicUrl === 'string' ? body.tunnelPublicUrl.trim() : '';
          const tunnelNameRaw =
            typeof body.tunnelName === 'string' ? sanitizeHeaderLine(body.tunnelName).slice(0, 64) : '';
          const tunnelName = /^[a-zA-Z0-9._-]+$/.test(tunnelNameRaw) ? tunnelNameRaw : 'kikuform-tunnel';
          const portNum = Number(body.localPort ?? 3000);
          const localPort =
            Number.isInteger(portNum) && portNum >= 1 && portNum <= 65535 ? portNum : 3000;

          let nextSecretEnc = existing.turnstileSecretKeyEnc;
          const rawInputSecret = normalizeWorkerTurnstileKey(body.turnstileSecretKey);
          if (body.clearTurnstileSecretKey === true) {
            nextSecretEnc = null;
          } else if (rawInputSecret) {
            nextSecretEnc = await encryptWebSecretAesGcm(env, rawInputSecret);
          }

          let tunnelPublicUrl = '';
          if (rawTunnelUrl) {
            const norm = normalizePublicOrigin(rawTunnelUrl);
            if (!norm) {
              return json({ error: 'Cloudflare Tunnel 公開URLは https://example.com の形式で入力してください。' }, 400);
            }
            tunnelPublicUrl = norm;
          }
          if (tunnelEnabled && !tunnelPublicUrl) {
            return json({ error: 'Cloudflare Tunnel を有効にする場合は公開ドメイン URL を入力してください。' }, 400);
          }
          if (turnstileEnabled) {
            const effSite = turnstileSiteKey || normalizeWorkerTurnstileKey(env.TURNSTILE_SITE_KEY);
            const dec = await decryptWebSecretResult(env, nextSecretEnc);
            const savedSecret = dec.ok ? normalizeWorkerTurnstileKey(dec.value) : '';
            const hasUnreadableSavedSecret = Boolean(nextSecretEnc && !dec.ok);
            const hasSecret = Boolean(savedSecret || (!hasUnreadableSavedSecret && normalizeWorkerTurnstileKey(env.TURNSTILE_SECRET_KEY)));
            if (!effSite || !hasSecret) {
              return json({ error: 'Turnstile を有効にする場合は Site Key と Secret Key を両方設定してください。' }, 400);
            }
            if (turnstileSiteKey && !savedSecret && hasUnreadableSavedSecret) {
              return json({ error: '保存済み Secret Key を復号できません。Secret Key を再入力してください。' }, 400);
            }
          }

          const now = new Date().toISOString();
          const nextCfg: WorkerStoredCloudflareConfig = {
            turnstileEnabled,
            turnstileSiteKey,
            turnstileSecretKeyEnc: nextSecretEnc,
            tunnelEnabled,
            tunnelPublicUrl,
            tunnelName,
            localPort,
            updatedAt: now,
          };
          await env.DB.prepare(
            `INSERT INTO admin_config (key, value, updated_at) VALUES (?, ?, ?)
             ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at`
          )
            .bind('cloudflare_config', JSON.stringify(nextCfg), now)
            .run();
          return json({ settings: await toWorkerCloudflareSettingsView(env, nextCfg) });
        }

        if (pathname === '/api/admin/cloudflare/test-turnstile' && request.method === 'POST') {
          const body = (await parseJsonBody(request)) ?? {};
          const cfg = await loadWorkerCloudflareConfig(env.DB);
          const eff = await resolveWorkerEffectiveTurnstileKeys(env, cfg);
          const inputSite = normalizeWorkerTurnstileKey(body.turnstileSiteKey);
          const inputSecret = normalizeWorkerTurnstileKey(body.turnstileSecretKey);
          const siteKeyToCheck = inputSite || eff.siteKey;
          const secretKeyToCheck = inputSecret || eff.secretKey;
          const secretKeySource: 'saved' | 'input' | 'env' | 'none' = inputSecret
            ? 'input'
            : eff.secretKeySource;
          const siteKeyFormatOk = Boolean(siteKeyToCheck && /^[0-9]x[A-Za-z0-9_-]{12,}$/.test(siteKeyToCheck));
          if (!secretKeyToCheck) {
            return json({
              ok: false,
              message: 'Secret Key が設定されていません。',
              errorCodes: ['missing-input-secret'],
              siteKeyFormatOk,
              secretKeySource,
            });
          }
          const verify = await verifyWorkerTurnstileToken(secretKeyToCheck, 'dummy-connectivity-probe', null);
          const codes = verify.errorCodes ?? [];
          if (codes.includes('invalid-input-secret') || codes.includes('missing-input-secret')) {
            return json({
              ok: false,
              message: 'Secret Key が無効です。Cloudflare ダッシュボードの値を再確認してください（Site Key と入れ違えていないかもご確認ください）。',
              errorCodes: codes,
              siteKeyFormatOk,
              secretKeySource,
            });
          }
          if (verify.success || codes.includes('invalid-input-response')) {
            return json({
              ok: true,
              message: 'Cloudflare との疎通および Secret Key の有効性を確認しました。',
              errorCodes: codes,
              siteKeyFormatOk,
              secretKeySource,
            });
          }
          return json({
            ok: false,
            message: `確認時に想定外の応答が返されました（${codes.join(', ') || 'unknown'}）。`,
            errorCodes: codes,
            siteKeyFormatOk,
            secretKeySource,
          });
        }

        if (pathname === '/api/admin/stripe' && request.method === 'GET') {
          const cfg = await loadWorkerStripeConfig(env.DB);
          return json({ settings: await toWorkerStripeSettingsView(env, cfg) });
        }

        const buildWorkerStripeCfgFromBody = async (
          body: Record<string, unknown>,
          existing: WorkerStoredStripeConfig
        ): Promise<{ valid: boolean; config?: WorkerStoredStripeConfig; error?: string }> => {
          const enabled = Boolean(body.enabled);
          const mode: StripeMode = body.mode === 'live' ? 'live' : 'test';
          const publishableKey =
            typeof body.publishableKey === 'string'
              ? sanitizeHeaderLine(body.publishableKey).slice(0, 200)
              : '';
          if (publishableKey && !/^pk_(test|live)_[A-Za-z0-9]+$/.test(publishableKey)) {
            return {
              valid: false,
              error: '公開可能キー（Publishable Key）は pk_test_... または pk_live_... の形式で入力してください。',
            };
          }
          let nextSkEnc = existing.secretKeyEnc;
          if (body.clearSecretKey === true) nextSkEnc = null;
          else if (typeof body.secretKey === 'string' && body.secretKey.trim()) {
            const sk = body.secretKey.trim();
            if (!/^(sk|rk)_(test|live)_[A-Za-z0-9]+$/.test(sk)) {
              return { valid: false, error: 'シークレットキーは sk_test_... / sk_live_... の形式で入力してください。' };
            }
            nextSkEnc = await encryptWebSecretAesGcm(env, sk);
          }
          let nextWhEnc = existing.webhookSecretEnc;
          if (body.clearWebhookSecret === true) nextWhEnc = null;
          else if (typeof body.webhookSecret === 'string' && body.webhookSecret.trim()) {
            const wh = body.webhookSecret.trim();
            if (!/^whsec_[A-Za-z0-9_]+$/.test(wh)) {
              return { valid: false, error: 'Webhook シークレットは whsec_... の形式で入力してください。' };
            }
            nextWhEnc = await encryptWebSecretAesGcm(env, wh);
          }
          const rawIssuer =
            body.issuer && typeof body.issuer === 'object' ? (body.issuer as Record<string, unknown>) : {};
          const regNumRaw =
            typeof rawIssuer.registrationNumber === 'string'
              ? sanitizeHeaderLine(rawIssuer.registrationNumber).toUpperCase().slice(0, 20)
              : '';
          if (regNumRaw && !/^T\d{13}$/.test(regNumRaw)) {
            return {
              valid: false,
              error: '適格請求書発行事業者登録番号は「T」＋13桁の数字（例: T1234567890123）で入力してください。',
            };
          }
          if (enabled) {
            const dec = await decryptWebSecretResult(env, nextSkEnc);
            if (!(dec.ok && dec.value) && !env.STRIPE_SECRET_KEY?.trim()) {
              return { valid: false, error: 'Stripe 決済を有効にする場合はシークレットキーを設定してください。' };
            }
          }
          return {
            valid: true,
            config: {
              enabled,
              mode,
              publishableKey,
              secretKeyEnc: nextSkEnc,
              webhookSecretEnc: nextWhEnc,
              issuer: {
                name:
                  typeof rawIssuer.name === 'string' && sanitizeHeaderLine(rawIssuer.name)
                    ? sanitizeHeaderLine(rawIssuer.name).slice(0, 120)
                    : DEFAULT_WORKER_ISSUER.name,
                address:
                  typeof rawIssuer.address === 'string'
                    ? sanitizeHeaderLine(rawIssuer.address).slice(0, 200)
                    : '',
                phone:
                  typeof rawIssuer.phone === 'string' ? sanitizeHeaderLine(rawIssuer.phone).slice(0, 40) : '',
                registrationNumber: regNumRaw,
              },
              updatedAt: new Date().toISOString(),
            },
          };
        };

        if (pathname === '/api/admin/stripe' && request.method === 'PUT') {
          const body = await parseJsonBody(request);
          if (!body) return json({ error: 'JSONボディが不正です。' }, 400);
          const existing = await loadWorkerStripeConfig(env.DB);
          const check = await buildWorkerStripeCfgFromBody(body, existing);
          if (!check.valid || !check.config) {
            return json({ error: check.error || 'Stripe設定が不正です。' }, 400);
          }
          const now = check.config.updatedAt || new Date().toISOString();
          await env.DB.prepare(
            `INSERT INTO admin_config (key, value, updated_at) VALUES (?, ?, ?)
             ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at`
          )
            .bind('stripe_config', JSON.stringify(check.config), now)
            .run();
          return json({ settings: await toWorkerStripeSettingsView(env, check.config) });
        }

        if (pathname === '/api/admin/stripe/test' && request.method === 'POST') {
          const body = await parseJsonBody(request);
          if (!body) return json({ error: 'JSONボディが不正です。' }, 400);
          const existing = await loadWorkerStripeConfig(env.DB);
          const check = await buildWorkerStripeCfgFromBody(body, existing);
          if (!check.valid || !check.config) {
            return json({ error: check.error || 'Stripe設定が不正です。' }, 400);
          }
          const eff = await resolveWorkerEffectiveStripeKeys(env, check.config);
          if (!eff.secretKey) {
            return json({ error: 'シークレットキーが設定されていません。' }, 400);
          }
          const res = await fetch('https://api.stripe.com/v1/account', {
            headers: { Authorization: `Bearer ${eff.secretKey}` },
          });
          const data = (await res.json()) as {
            id?: string;
            business_profile?: { name?: string };
            settings?: { dashboard?: { display_name?: string } };
            error?: { message?: string };
          };
          if (!res.ok) {
            return json({ error: data?.error?.message || `Stripe API エラー (${res.status})` }, 400);
          }
          return json({
            ok: true,
            accountId: data.id,
            displayName: data.settings?.dashboard?.display_name || data.business_profile?.name || data.id,
            livemode: eff.secretKey.startsWith('sk_live_'),
          });
        }

        if (pathname === '/api/admin/surveys/check-slug' && request.method === 'GET') {
          const rawSlug = url.searchParams.get('slug') ?? '';
          const excludeId = url.searchParams.get('excludeId') ?? '';
          const fmt = validateSlugFormat(rawSlug);
          if (!fmt.valid) {
            return json({
              valid: false,
              available: false,
              normalized: fmt.normalized,
              reason: fmt.reason,
            });
          }
          const existing = await env.DB.prepare('SELECT id FROM surveys WHERE slug = ?')
            .bind(fmt.normalized)
            .first<{ id: string }>();
          const available = !existing || (excludeId !== '' && existing.id === excludeId);
          return json({
            valid: true,
            available,
            normalized: fmt.normalized,
            reason: available ? undefined : 'このパーマリンクは別のアンケートで既に使用されています。',
          });
        }

        if (pathname === '/api/admin/surveys' && request.method === 'GET') {
          const { results } = await env.DB.prepare(
            `SELECT s.*,
                    (SELECT COUNT(*) FROM responses r WHERE r.survey_id = s.id) AS response_count,
                    (SELECT COUNT(*) FROM survey_collaborators sc WHERE sc.survey_id = s.id) AS collaborator_count
             FROM surveys s
             ORDER BY s.updated_at DESC`
          ).all<SurveyRow>();

          if (auth.adminUser.role === 'owner') {
            return json({ surveys: results.map(mapSurveyRow) });
          }

          const { results: memberships } = await env.DB.prepare(
            'SELECT survey_id, role FROM survey_collaborators WHERE user_id = ?'
          )
            .bind(auth.adminUser.id)
            .all<{ survey_id: string; role: 'owner' | 'editor' }>();
          const memberRoleMap = new Map(memberships.map((m) => [m.survey_id, m.role]));
          const accessible = results
            .filter((r) => memberRoleMap.has(r.id) || Number(r.collaborator_count ?? 0) === 0)
            .map((r) => ({
              ...mapSurveyRow(r),
              myCollaboratorRole: memberRoleMap.get(r.id) ?? 'owner',
            }));
          return json({ surveys: accessible });
        }

        if (pathname === '/api/admin/surveys' && request.method === 'POST') {
          const body = await parseJsonBody(request);
          if (!body) return json({ error: 'JSONボディが不正です。' }, 400);

          const title = typeof body.title === 'string' ? body.title.trim() : '';
          if (!title) return json({ error: 'アンケートタイトルを入力してください。' }, 400);
          const description = typeof body.description === 'string' ? body.description.trim() : '';
          const formMode: SurveyFormMode = body.formMode === 'payment_only' ? 'payment_only' : 'survey';

          const status: SurveyStatus =
            body.status === 'draft' || body.status === 'closed' ? body.status : 'published';
          let closesAt: string | null = null;
          if (typeof body.closesAt === 'string' && body.closesAt.trim()) {
            const parsedClose = new Date(body.closesAt);
            if (Number.isNaN(parsedClose.getTime())) {
              return json({ error: '回答締め切り日時の形式が正しくありません。' }, 400);
            }
            closesAt = parsedClose.toISOString();
          }

          const sections = validateSurveySections(body.sections);
          const qCheck = validateSurveyQuestions(body.questions ?? [], sections);
          if (!qCheck.valid) return json({ error: qCheck.error }, 400);
          if (formMode === 'survey' && qCheck.sanitized.length === 0) {
            return json({ error: '最低1つ以上の質問を追加してください。' }, 400);
          }
          const notifCheck = validateSurveyNotification(body.notification);
          if (!notifCheck.valid) return json({ error: notifCheck.error }, 400);
          const paymentCheck = validateSurveyPayment(body.payment);
          if (!paymentCheck.valid || !paymentCheck.payment) {
            return json({ error: paymentCheck.error ?? '決済設定が正しくありません。' }, 400);
          }
          if (formMode === 'payment_only' && (!paymentCheck.payment.enabled || paymentCheck.payment.amount <= 0)) {
            return json({ error: '決済専用ページでは決済を有効にし、1以上の金額を設定してください。' }, 400);
          }
          const securityCheck = validateSurveySecurity(body.security);

          let slug: string;
          if (typeof body.slug === 'string' && body.slug.trim()) {
            const fmt = validateSlugFormat(body.slug);
            if (!fmt.valid) return json({ error: fmt.reason }, 400);
            const dup = await env.DB.prepare('SELECT id FROM surveys WHERE slug = ?')
              .bind(fmt.normalized)
              .first<{ id: string }>();
            if (dup) return json({ error: 'このパーマリンクは既に使用されています。' }, 409);
            slug = fmt.normalized;
          } else {
            slug = await allocateUniqueSlug(env.DB);
          }

          const id = crypto.randomUUID();
          const now = new Date().toISOString();
          const explicitPublish =
            typeof body.publish === 'boolean' ? body.publish : status !== 'draft';
          const liveStatus: SurveyStatus =
            explicitPublish && status === 'draft' ? 'published' : status;
          const initialPublishedSnapshot: PublishedSurveySnapshot | null = explicitPublish
            ? {
                slug,
                title,
                description,
                formMode,
                sections,
                questions: qCheck.sanitized,
                notification: notifCheck.notification,
                payment: paymentCheck.payment,
                security: securityCheck.security,
                status: liveStatus,
                closesAt,
                publishedAt: now,
              }
            : null;
          const insertRes = await env.DB.prepare(
            `INSERT INTO surveys (id, slug, title, description, questions_json, status, closes_at, created_at, updated_at)
             VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`
          )
            .bind(
              id,
              slug,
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
                formMode
              ),
              explicitPublish ? liveStatus : status,
              closesAt,
              now,
              now
            )
            .run();

          if (!insertRes.success) {
            return json({ error: 'D1データベースへの保存に失敗しました。' }, 500);
          }

          if (auth.adminUser.id !== 'legacy-env' && auth.adminUser.id !== 'cf-access') {
            await env.DB.prepare(
              `INSERT OR IGNORE INTO survey_collaborators (id, survey_id, user_id, role, invited_by_user_id, created_at)
               VALUES (?, ?, ?, ?, ?, ?)`
            )
              .bind(crypto.randomUUID(), id, auth.adminUser.id, 'owner', auth.adminUser.id, now)
              .run();
          }

          const created = await env.DB.prepare('SELECT * FROM surveys WHERE id = ?')
            .bind(id)
            .first<SurveyRow>();
          return json(
            {
              survey: created
                ? mapSurveyRow({ ...created, response_count: 0 })
                : {
                    id,
                    slug,
                    title,
                    description,
                    formMode,
                    sections,
                    questions: qCheck.sanitized,
                    notification: notifCheck.notification,
                    payment: paymentCheck.payment,
                    security: securityCheck.security,
                    status,
                    closesAt,
                    createdAt: now,
                    updatedAt: now,
                    responseCount: 0,
                  },
            },
            201
          );
        }

        const collabCollectionMatch = pathname.match(
          /^\/api\/admin\/surveys\/([^/]+)\/collaborators$/
        );
        if (collabCollectionMatch) {
          const surveyId = decodeURIComponent(collabCollectionMatch[1]);
          const access = await canWorkerUserAccessSurvey(env.DB, auth.adminUser, surveyId);
          if (!access.allowed) {
            return json({ error: 'このアンケートの共有情報にアクセスする権限がありません。' }, 403);
          }

          if (request.method === 'GET') {
            const exists = await env.DB.prepare('SELECT id FROM surveys WHERE id = ?')
              .bind(surveyId)
              .first<{ id: string }>();
            if (!exists) return json({ error: 'アンケートが見つかりませんでした。' }, 404);

            const { results: collabRows } = await env.DB.prepare(
              `SELECT sc.id, sc.survey_id, sc.user_id, sc.role, sc.created_at, u.email, u.display_name
               FROM survey_collaborators sc
               INNER JOIN admin_users u ON u.id = sc.user_id
               WHERE sc.survey_id = ?
               ORDER BY CASE WHEN sc.role = 'owner' THEN 0 ELSE 1 END, sc.created_at ASC`
            )
              .bind(surveyId)
              .all<{
                id: string;
                survey_id: string;
                user_id: string;
                role: 'owner' | 'editor';
                created_at: string;
                email: string;
                display_name: string;
              }>();

            const { results: availableRows } = await env.DB.prepare(
              'SELECT id, email, display_name, role FROM admin_users WHERE is_active = 1 ORDER BY email ASC'
            ).all<{
              id: string;
              email: string;
              display_name: string;
              role: AdminUserRole;
            }>();

            const collaborators: SurveyCollaboratorView[] = collabRows.map((c) => ({
              id: c.id,
              surveyId: c.survey_id,
              userId: c.user_id,
              email: c.email,
              displayName: c.display_name || c.email,
              role: c.role === 'owner' ? 'owner' : 'editor',
              permissions: getPermissionsForRolePreset(c.role === 'owner' ? 'owner' : 'editor'),
              createdAt: c.created_at,
            }));

            return json({
              collaborators,
              canManage: access.isSurveyOwner,
              availableUsers: availableRows.map((u) => ({
                id: u.id,
                email: u.email,
                displayName: u.display_name || u.email,
                role: u.role === 'owner' ? 'owner' : 'admin',
              })),
            });
          }

          if (request.method === 'POST') {
            if (!access.isSurveyOwner) {
              return json({ error: 'このアンケートに共有メンバーを追加する権限がありません。' }, 403);
            }
            const surveyRow = await env.DB.prepare('SELECT * FROM surveys WHERE id = ?')
              .bind(surveyId)
              .first<SurveyRow>();
            if (!surveyRow) return json({ error: 'アンケートが見つかりませんでした。' }, 404);

            const body = await parseJsonBody(request);
            if (!body) return json({ error: 'JSONボディが不正です。' }, 400);
            const targetEmail = typeof body.email === 'string' ? body.email.trim().toLowerCase() : '';
            const targetUserId = typeof body.userId === 'string' ? body.userId.trim() : '';

            let targetUser: AdminUserRow | null = null;
            if (targetUserId) {
              targetUser = await env.DB.prepare(
                'SELECT * FROM admin_users WHERE id = ? AND is_active = 1'
              )
                .bind(targetUserId)
                .first<AdminUserRow>();
            } else if (targetEmail) {
              if (!STRICT_EMAIL_RE.test(targetEmail)) {
                return json({ error: '有効なメールアドレス（name@example.com）を入力してください。' }, 400);
              }
              targetUser = await env.DB.prepare(
                'SELECT * FROM admin_users WHERE email = ? AND is_active = 1'
              )
                .bind(targetEmail)
                .first<AdminUserRow>();
            } else {
              return json({ error: '共有相手のメールアドレスを入力してください。' }, 400);
            }

            if (!targetUser) {
              return json(
                {
                  error:
                    '指定されたメールアドレスの有効な管理ユーザーが見つかりません。先に「ユーザー管理」からアカウントを登録してください。',
                },
                404
              );
            }

            const existingCollab = await env.DB.prepare(
              'SELECT id FROM survey_collaborators WHERE survey_id = ? AND user_id = ?'
            )
              .bind(surveyId, targetUser.id)
              .first<{ id: string }>();
            if (existingCollab) {
              return json({ error: 'このユーザーは既に共有メンバーに追加されています。' }, 409);
            }

            const now = new Date().toISOString();
            if (
              auth.adminUser.id !== 'legacy-env' &&
              auth.adminUser.id !== 'cf-access' &&
              auth.adminUser.id !== targetUser.id
            ) {
              await env.DB.prepare(
                `INSERT OR IGNORE INTO survey_collaborators (id, survey_id, user_id, role, invited_by_user_id, created_at)
                 VALUES (?, ?, ?, ?, ?, ?)`
              )
                .bind(crypto.randomUUID(), surveyId, auth.adminUser.id, 'owner', auth.adminUser.id, now)
                .run();
            }

            const collabId = crypto.randomUUID();
            await env.DB.prepare(
              `INSERT INTO survey_collaborators (id, survey_id, user_id, role, invited_by_user_id, created_at)
               VALUES (?, ?, ?, ?, ?, ?)`
            )
              .bind(collabId, surveyId, targetUser.id, 'editor', auth.adminUser.id, now)
              .run();

            const publicOrigin = await resolveWorkerPublicOriginWithTunnel(env, request, url, true);
            const editorUrl = `${publicOrigin}/admin/surveys/${surveyRow.id}/edit`;
            const mailResult = await dispatchWorkerShareNotificationEmail(env, {
              recipientEmail: targetUser.email,
              surveyTitle: surveyRow.title,
              surveySlug: surveyRow.slug,
              inviterName: auth.adminUser.displayName,
              inviterEmail: auth.adminUser.email,
              editorUrl,
              publicOrigin,
            });

            return json(
              {
                collaborator: {
                  id: collabId,
                  surveyId,
                  userId: targetUser.id,
                  email: targetUser.email,
                  displayName: targetUser.display_name || targetUser.email,
                  role: 'editor',
                  permissions: getPermissionsForRolePreset('editor'),
                  createdAt: now,
                } satisfies SurveyCollaboratorView,
                emailSent: mailResult.emailSent,
                emailNote: mailResult.emailNote,
              },
              201
            );
          }
        }

        const collabDeleteMatch = pathname.match(
          /^\/api\/admin\/surveys\/([^/]+)\/collaborators\/([^/]+)$/
        );
        if (collabDeleteMatch && request.method === 'DELETE') {
          const surveyId = decodeURIComponent(collabDeleteMatch[1]);
          const targetUserId = decodeURIComponent(collabDeleteMatch[2]);
          const access = await canWorkerUserAccessSurvey(env.DB, auth.adminUser, surveyId);
          if (!access.allowed || !access.isSurveyOwner) {
            return json({ error: '共有メンバーを削除する権限がありません。' }, 403);
          }
          const target = await env.DB.prepare(
            'SELECT id, role FROM survey_collaborators WHERE survey_id = ? AND user_id = ?'
          )
            .bind(surveyId, targetUserId)
            .first<{ id: string; role: string }>();
          if (!target) {
            return json({ error: '対象の共有メンバーが見つかりませんでした。' }, 404);
          }
          if (target.role === 'owner' && targetUserId === auth.adminUser.id) {
            return json({ error: 'オーナー自身を共有から外すことはできません。' }, 400);
          }
          await env.DB.prepare('DELETE FROM survey_collaborators WHERE survey_id = ? AND user_id = ?')
            .bind(surveyId, targetUserId)
            .run();
          return json({ deleted: true });
        }

        const singleMatch = pathname.match(/^\/api\/admin\/surveys\/([^/]+)$/);
        if (singleMatch) {
          const surveyId = decodeURIComponent(singleMatch[1]);
          const access = await canWorkerUserAccessSurvey(env.DB, auth.adminUser, surveyId);
          if (!access.allowed) {
            return json({ error: 'このアンケートへのアクセス権限がありません。' }, 403);
          }

          if (request.method === 'GET') {
            const row = await env.DB.prepare(
              `SELECT s.*,
                      (SELECT COUNT(*) FROM responses r WHERE r.survey_id = s.id) AS response_count,
                      (SELECT COUNT(*) FROM survey_collaborators sc WHERE sc.survey_id = s.id) AS collaborator_count
               FROM surveys s
               WHERE s.id = ?`
            )
              .bind(surveyId)
              .first<SurveyRow>();
            if (!row) return json({ error: 'アンケートが見つかりませんでした。' }, 404);
            return json({
              survey: {
                ...mapSurveyRow(row),
                myCollaboratorRole: access.isSurveyOwner ? 'owner' : 'editor',
              },
            });
          }

          if (request.method === 'PUT') {
            const existing = await env.DB.prepare('SELECT * FROM surveys WHERE id = ?')
              .bind(surveyId)
              .first<SurveyRow>();
            if (!existing) return json({ error: 'アンケートが見つかりませんでした。' }, 404);
            const existingPayload = deserializeSurveyPayload(existing.questions_json);

            const body = await parseJsonBody(request);
            if (!body) return json({ error: 'JSONボディが不正です。' }, 400);
            const doPublish = body.publish === true;

            const title = typeof body.title === 'string' ? body.title.trim() : '';
            if (!title) return json({ error: 'アンケートタイトルを入力してください。' }, 400);
            const description = typeof body.description === 'string' ? body.description.trim() : '';
            const formMode: SurveyFormMode =
              body.formMode === 'payment_only'
                ? 'payment_only'
                : body.formMode === 'survey'
                  ? 'survey'
                  : existingPayload.formMode;
            let status: SurveyStatus =
              body.status === 'published' || body.status === 'closed' || body.status === 'draft'
                ? body.status
                : existing.status;
            let closesAt: string | null = null;
            if (typeof body.closesAt === 'string' && body.closesAt.trim()) {
              const parsedClose = new Date(body.closesAt);
              if (Number.isNaN(parsedClose.getTime())) {
                return json({ error: '回答締め切り日時の形式が正しくありません。' }, 400);
              }
              closesAt = parsedClose.toISOString();
            }

            const sections = validateSurveySections(body.sections);
            const qCheck = validateSurveyQuestions(body.questions ?? [], sections);
            if (!qCheck.valid) return json({ error: qCheck.error }, 400);
            if (formMode === 'survey' && qCheck.sanitized.length === 0) {
              return json({ error: '最低1つ以上の質問を追加してください。' }, 400);
            }
            const notifCheck = validateSurveyNotification(body.notification);
            if (!notifCheck.valid) return json({ error: notifCheck.error }, 400);
            const paymentCheck = validateSurveyPayment(body.payment ?? existingPayload.payment);
            if (!paymentCheck.valid || !paymentCheck.payment) {
              return json({ error: paymentCheck.error ?? '決済設定が正しくありません。' }, 400);
            }
            if (formMode === 'payment_only' && (!paymentCheck.payment.enabled || paymentCheck.payment.amount <= 0)) {
              return json({ error: '決済専用ページでは決済を有効にし、1以上の金額を設定してください。' }, 400);
            }
            const securityCheck = validateSurveySecurity(body.security ?? existingPayload.security);

            let requestedSlug = existingPayload.draftSlug || existing.slug;
            if (typeof body.slug === 'string') {
              const fmt = validateSlugFormat(body.slug);
              if (!fmt.valid) return json({ error: fmt.reason }, 400);
              if (fmt.normalized !== existing.slug) {
                const dup = await env.DB.prepare('SELECT id FROM surveys WHERE slug = ? AND id != ?')
                  .bind(fmt.normalized, surveyId)
                  .first<{ id: string }>();
                if (dup) return json({ error: 'このパーマリンクは既に使用されています。' }, 409);
              }
              requestedSlug = fmt.normalized;
            }

            const now = new Date().toISOString();
            let dbSlug = existing.slug;
            let nextDraftSlug: string | undefined = undefined;
            let nextPublishedSnapshot: PublishedSurveySnapshot | null;

            if (doPublish) {
              if (status === 'draft') status = 'published';
              dbSlug = requestedSlug;
              nextPublishedSnapshot = {
                slug: dbSlug,
                title,
                description,
                formMode,
                sections,
                questions: qCheck.sanitized,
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
                  : captureWorkerLegacySnapshot(existing);
              if (nextPublishedSnapshot === null) {
                dbSlug = requestedSlug;
              } else {
                dbSlug = existing.slug;
                nextDraftSlug = requestedSlug !== existing.slug ? requestedSlug : undefined;
              }
            }

            await env.DB.prepare(
              `UPDATE surveys
               SET slug = ?, title = ?, description = ?, questions_json = ?, status = ?, closes_at = ?, updated_at = ?
               WHERE id = ?`
            )
              .bind(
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
                  formMode
                ),
                status,
                closesAt,
                now,
                surveyId
              )
              .run();

            const updated = await env.DB.prepare(
              `SELECT s.*, COUNT(r.id) AS response_count
               FROM surveys s LEFT JOIN responses r ON r.survey_id = s.id
               WHERE s.id = ? GROUP BY s.id`
            )
              .bind(surveyId)
              .first<SurveyRow>();
            return json({ survey: updated ? mapSurveyRow(updated) : null });
          }

          if (request.method === 'DELETE') {
            if (!access.isSurveyOwner) {
              return json({ error: 'アンケートを削除する権限がありません。' }, 403);
            }
            const res = await env.DB.prepare('DELETE FROM surveys WHERE id = ?')
              .bind(surveyId)
              .run();
            if (!res.meta.changes) {
              return json({ error: 'アンケートが見つかりませんでした。' }, 404);
            }
            return json({ deleted: true });
          }
        }

        const publishMatch = pathname.match(/^\/api\/admin\/surveys\/([^/]+)\/publish$/);
        if (publishMatch && request.method === 'POST') {
          const surveyId = decodeURIComponent(publishMatch[1]);
          const access = await canWorkerUserAccessSurvey(env.DB, auth.adminUser, surveyId);
          if (!access.allowed) {
            return json({ error: 'このアンケートを公開する権限がありません。' }, 403);
          }
          const existing = await env.DB.prepare('SELECT * FROM surveys WHERE id = ?')
            .bind(surveyId)
            .first<SurveyRow>();
          if (!existing) return json({ error: 'アンケートが見つかりませんでした。' }, 404);
          const body = (await parseJsonBody(request)) ?? {};
          const existingPayload = deserializeSurveyPayload(existing.questions_json);
          const targetSlug = existingPayload.draftSlug || existing.slug;
          if (targetSlug !== existing.slug) {
            const dup = await env.DB.prepare('SELECT id FROM surveys WHERE slug = ? AND id != ?')
              .bind(targetSlug, surveyId)
              .first<{ id: string }>();
            if (dup) {
              return json({ error: 'このパーマリンクは既に使用されています。' }, 409);
            }
          }
          const nextStatus: SurveyStatus =
            body.status === 'closed' || body.status === 'published'
              ? body.status
              : existing.status === 'draft'
                ? 'published'
                : existing.status;
          const now = new Date().toISOString();
          const publishedSnapshot: PublishedSurveySnapshot = {
            slug: targetSlug,
            title: existing.title,
            description: existing.description ?? '',
            formMode: existingPayload.formMode,
            sections: existingPayload.sections,
            questions: existingPayload.questions,
            notification: existingPayload.notification,
            payment: existingPayload.payment,
            security: existingPayload.security,
            status: nextStatus,
            closesAt: existing.closes_at ?? null,
            publishedAt: now,
          };
          await env.DB.prepare(
            'UPDATE surveys SET slug = ?, questions_json = ?, status = ?, updated_at = ? WHERE id = ?'
          )
            .bind(
              targetSlug,
              serializeSurveyPayload(
                existingPayload.questions,
                existingPayload.sections,
                existingPayload.notification,
                publishedSnapshot,
                undefined,
                existingPayload.payment,
                existingPayload.security,
                existingPayload.formMode
              ),
              nextStatus,
              now,
              surveyId
            )
            .run();
          const updated = await env.DB.prepare(
            `SELECT s.*, COUNT(r.id) AS response_count
             FROM surveys s LEFT JOIN responses r ON r.survey_id = s.id
             WHERE s.id = ? GROUP BY s.id`
          )
            .bind(surveyId)
            .first<SurveyRow>();
          return json({ survey: updated ? mapSurveyRow(updated) : null });
        }

        const discardMatch = pathname.match(/^\/api\/admin\/surveys\/([^/]+)\/discard-draft$/);
        if (discardMatch && request.method === 'POST') {
          const surveyId = decodeURIComponent(discardMatch[1]);
          const access = await canWorkerUserAccessSurvey(env.DB, auth.adminUser, surveyId);
          if (!access.allowed) {
            return json({ error: 'このアンケートの変更を取り消す権限がありません。' }, 403);
          }
          const existing = await env.DB.prepare('SELECT * FROM surveys WHERE id = ?')
            .bind(surveyId)
            .first<SurveyRow>();
          if (!existing) return json({ error: 'アンケートが見つかりませんでした。' }, 404);
          const existingPayload = deserializeSurveyPayload(existing.questions_json);
          const snap = existingPayload.publishedSnapshot;
          if (!snap || typeof snap !== 'object') {
            return json({ error: '公開済みのバージョンがありません。' }, 400);
          }
          const now = new Date().toISOString();
          await env.DB.prepare(
            `UPDATE surveys
             SET slug = ?, title = ?, description = ?, questions_json = ?, status = ?, closes_at = ?, updated_at = ?
             WHERE id = ?`
          )
            .bind(
              snap.slug || existing.slug,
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
                snap.formMode
              ),
              snap.status,
              snap.closesAt ?? null,
              now,
              surveyId
            )
            .run();
          const updated = await env.DB.prepare(
            `SELECT s.*, COUNT(r.id) AS response_count
             FROM surveys s LEFT JOIN responses r ON r.survey_id = s.id
             WHERE s.id = ? GROUP BY s.id`
          )
            .bind(surveyId)
            .first<SurveyRow>();
          return json({ survey: updated ? mapSurveyRow(updated) : null });
        }

        const statusMatch = pathname.match(/^\/api\/admin\/surveys\/([^/]+)\/status$/);
        if (statusMatch && request.method === 'PATCH') {
          const surveyId = decodeURIComponent(statusMatch[1]);
          const access = await canWorkerUserAccessSurvey(env.DB, auth.adminUser, surveyId);
          if (!access.allowed) {
            return json({ error: 'このアンケートを変更する権限がありません。' }, 403);
          }
          const body = await parseJsonBody(request);
          const status = body?.status;
          if (status !== 'draft' && status !== 'published' && status !== 'closed') {
            return json({ error: 'ステータス値が不正です。' }, 400);
          }
          const existing = await env.DB.prepare('SELECT * FROM surveys WHERE id = ?')
            .bind(surveyId)
            .first<SurveyRow>();
          if (!existing) return json({ error: 'アンケートが見つかりませんでした。' }, 404);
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
              sections: existingPayload.sections,
              questions: existingPayload.questions,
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
                  existingPayload.formMode
                )
              : existing.questions_json;
          await env.DB.prepare(
            'UPDATE surveys SET status = ?, questions_json = ?, updated_at = ? WHERE id = ?'
          )
            .bind(status, nextQuestionsJson, now, surveyId)
            .run();
          return json({ id: surveyId, status, updatedAt: now });
        }

        const responsesMatch = pathname.match(/^\/api\/admin\/surveys\/([^/]+)\/responses$/);
        if (responsesMatch && request.method === 'GET') {
          const surveyId = decodeURIComponent(responsesMatch[1]);
          const access = await canWorkerUserAccessSurvey(env.DB, auth.adminUser, surveyId);
          if (!access.allowed) {
            return json({ error: 'このアンケートの集計結果を見る権限がありません。' }, 403);
          }
          const [surveyRow, respRes, payRes, stripeCfg] = await Promise.all([
            env.DB.prepare('SELECT * FROM surveys WHERE id = ?').bind(surveyId).first<SurveyRow>(),
            env.DB.prepare('SELECT * FROM responses WHERE survey_id = ? ORDER BY submitted_at DESC')
              .bind(surveyId)
              .all<ResponseRow>(),
            env.DB.prepare('SELECT * FROM survey_payments WHERE survey_id = ?')
              .bind(surveyId)
              .all<WorkerPaymentRow>(),
            loadWorkerStripeConfig(env.DB),
          ]);
          if (!surveyRow) return json({ error: 'アンケートが見つかりませんでした。' }, 404);
          const results = respRes.results;
          const paymentRows = payRes.results;

          const paymentByResponseId = new Map<string, ResponsePaymentSummary>();
          let paidCount = 0;
          const totalPaidByCurrency: Partial<Record<SupportedCurrency, number>> = {};
          for (const pr of paymentRows) {
            const mappedPay = mapWorkerPaymentRow(pr, stripeCfg.issuer);
            paymentByResponseId.set(pr.response_id, mappedPay);
            if (mappedPay.status === 'paid') {
              paidCount += 1;
              totalPaidByCurrency[mappedPay.currency] =
                (totalPaidByCurrency[mappedPay.currency] ?? 0) + mappedPay.amount;
            }
          }

          const survey = mapSurveyRow({ ...surveyRow, response_count: results.length });
          const responses: SurveyResponseRecord[] = results.map((r) => ({
            ...mapResponseRow(r),
            payment: paymentByResponseId.get(r.id) ?? null,
          }));
          const questions = buildSurveyAnalytics(survey, responses);
          const dailyTrend = buildDailyTrend(responses);

          return json({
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
          });
        }

        const sendReceiptMatch = pathname.match(
          /^\/api\/admin\/surveys\/([^/]+)\/payments\/([^/]+)\/send-receipt$/
        );
        if (sendReceiptMatch && request.method === 'POST') {
          const surveyId = decodeURIComponent(sendReceiptMatch[1]);
          const paymentId = decodeURIComponent(sendReceiptMatch[2]);
          const access = await canWorkerUserAccessSurvey(env.DB, auth.adminUser, surveyId);
          if (!access.allowed) {
            return json({ error: 'このアンケートの領収書を送信する権限がありません。' }, 403);
          }
          const body = (await parseJsonBody(request)) ?? {};
          const customEmailRaw = typeof body.email === 'string' ? body.email.trim().toLowerCase() : '';
          if (customEmailRaw && (customEmailRaw.length > 254 || !STRICT_EMAIL_RE.test(customEmailRaw))) {
            return json({ error: '有効なメールアドレス（name@example.com）を入力してください。' }, 400);
          }
          const [surveyRow, paymentRow, stripeCfg] = await Promise.all([
            env.DB.prepare('SELECT * FROM surveys WHERE id = ?').bind(surveyId).first<SurveyRow>(),
            env.DB.prepare('SELECT * FROM survey_payments WHERE id = ? AND survey_id = ?')
              .bind(paymentId, surveyId)
              .first<WorkerPaymentRow>(),
            loadWorkerStripeConfig(env.DB),
          ]);
          if (!surveyRow || !paymentRow) {
            return json({ error: '対象の決済レコードが見つかりませんでした。' }, 404);
          }
          if (paymentRow.status !== 'paid') {
            return json({ error: '決済が完了（paid）している取引のみ領収書をメール送付できます。' }, 400);
          }
          const liveSurvey = resolveWorkerLiveSurvey(surveyRow);
          const publicOrigin = await resolveWorkerPublicOriginWithTunnel(env, request, url, true);
          const result = await dispatchWorkerPaymentReceiptEmail(env, {
            survey: liveSurvey,
            paymentRow,
            responseId: paymentRow.response_id,
            issuer: stripeCfg.issuer,
            publicOrigin,
            overrideRecipientEmail: customEmailRaw || null,
            forceSend: true,
          });
          if (!result.sent) {
            return json({ error: result.reason || '領収書メールの送信に失敗しました。' }, 400);
          }
          const refreshed = await env.DB.prepare('SELECT * FROM survey_payments WHERE id = ?')
            .bind(paymentId)
            .first<WorkerPaymentRow>();
          return json({
            sent: true,
            recipientEmail: result.recipientEmail,
            payment: refreshed ? mapWorkerPaymentRow(refreshed, stripeCfg.issuer) : null,
          });
        }

        const csvMatch = pathname.match(/^\/api\/admin\/surveys\/([^/]+)\/export\.csv$/);
        if (csvMatch && request.method === 'GET') {
          const surveyId = decodeURIComponent(csvMatch[1]);
          const access = await canWorkerUserAccessSurvey(env.DB, auth.adminUser, surveyId);
          if (!access.allowed) {
            return json({ error: 'エクスポートする権限がありません。' }, 403);
          }
          const surveyRow = await env.DB.prepare('SELECT * FROM surveys WHERE id = ?')
            .bind(surveyId)
            .first<SurveyRow>();
          if (!surveyRow) return json({ error: 'アンケートが見つかりませんでした。' }, 404);

          const { results } = await env.DB.prepare(
            'SELECT * FROM responses WHERE survey_id = ? ORDER BY submitted_at DESC'
          )
            .bind(surveyId)
            .all<ResponseRow>();
          const { results: paymentRows } = await env.DB.prepare(
            'SELECT * FROM survey_payments WHERE survey_id = ?'
          )
            .bind(surveyId)
            .all<WorkerPaymentRow>();
          const paymentByResponseId = new Map(
            paymentRows.map((pr) => [pr.response_id, mapWorkerPaymentRow(pr)])
          );

          const survey = mapSurveyRow(surveyRow);
          const responses = results.map((r) => ({
            ...mapResponseRow(r),
            payment: paymentByResponseId.get(r.id) ?? null,
          }));
          const csv = buildSurveyCsv(survey, responses);
          const safeFilename = survey.slug.replace(/[^a-z0-9-_]/gi, '_') || 'survey';

          return new Response(csv, {
            status: 200,
            headers: {
              'Content-Type': 'text/csv; charset=utf-8',
              'Content-Disposition': `attachment; filename="${safeFilename}-responses.csv"`,
              'Cache-Control': 'no-store',
            },
          });
        }

        const xlsxMatch = pathname.match(/^\/api\/admin\/surveys\/([^/]+)\/export\.xlsx$/);
        if (xlsxMatch && request.method === 'GET') {
          const surveyId = decodeURIComponent(xlsxMatch[1]);
          const access = await canWorkerUserAccessSurvey(env.DB, auth.adminUser, surveyId);
          if (!access.allowed) {
            return json({ error: 'エクスポートする権限がありません。' }, 403);
          }
          const surveyRow = await env.DB.prepare('SELECT * FROM surveys WHERE id = ?')
            .bind(surveyId)
            .first<SurveyRow>();
          if (!surveyRow) return json({ error: 'アンケートが見つかりませんでした。' }, 404);

          const { results } = await env.DB.prepare(
            'SELECT * FROM responses WHERE survey_id = ? ORDER BY submitted_at DESC'
          )
            .bind(surveyId)
            .all<ResponseRow>();
          const { results: paymentRows } = await env.DB.prepare(
            'SELECT * FROM survey_payments WHERE survey_id = ?'
          )
            .bind(surveyId)
            .all<WorkerPaymentRow>();
          const paymentByResponseId = new Map(
            paymentRows.map((pr) => [pr.response_id, mapWorkerPaymentRow(pr)])
          );

          const survey = mapSurveyRow(surveyRow);
          const responses = results.map((r) => ({
            ...mapResponseRow(r),
            payment: paymentByResponseId.get(r.id) ?? null,
          }));
          const xlsxBytes = buildSurveyXlsx(survey, responses);
          const safeFilename = survey.slug.replace(/[^a-z0-9-_]/gi, '_') || 'survey';

          return new Response(xlsxBytes as unknown as BodyInit, {
            status: 200,
            headers: {
              'Content-Type':
                'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
              'Content-Disposition': `attachment; filename="${safeFilename}-report.xlsx"`,
              'Cache-Control': 'no-store',
            },
          });
        }
      }

      return json({ error: 'エンドポイントが見つかりません。' }, 404);
    } catch (error) {
      console.error('Worker API error:', error);
      return json({ error: 'サーバー内部エラーが発生しました。' }, 500);
    }
  },
};
