import crypto from 'node:crypto';
import { isIP } from 'node:net';
import {
  normalizePublicOrigin,
  sanitizeHeaderLine,
  STRICT_EMAIL_RE,
} from '../src/lib/surveyUtils.js';
import type {
  CloudflareSettingsView,
  DocumentSealSettingsView,
  ReceiptIssuerInfo,
  ResponsePaymentSummary,
  SealPosition,
  StripeMode,
  StripeSettingsView,
  SupportedCurrency,
  SurveyPaymentStatus,
} from '../src/types/survey.js';
import type { DbAdapter } from './db.js';
import { timingSafeCompareText } from './security.js';

export interface StoredCloudflareConfig {
  turnstileEnabled: boolean;
  turnstileSiteKey: string;
  turnstileSecretKeyEnc: string | null;
  tunnelEnabled: boolean;
  tunnelPublicUrl: string;
  tunnelName: string;
  localPort: number;
  updatedAt: string | null;
}

export interface StoredStripeConfig {
  enabled: boolean;
  mode: StripeMode;
  publishableKey: string;
  secretKeyEnc: string | null;
  webhookSecretEnc: string | null;
  issuer: ReceiptIssuerInfo;
  updatedAt: string | null;
}

export interface SurveyPaymentRow {
  id: string;
  survey_id: string;
  response_id: string;
  provider: string;
  stripe_session_id: string | null;
  stripe_payment_intent_id: string | null;
  receipt_number: string;
  amount: number | string;
  currency: string;
  tax_rate_percent: number | string;
  item_name: string;
  customer_name: string | null;
  customer_email: string | null;
  status: SurveyPaymentStatus;
  paid_at: string | null;
  receipt_email_sent_at?: string | null;
  created_at: string;
  updated_at: string;
}

const DEFAULT_CLOUDFLARE_CONFIG: StoredCloudflareConfig = {
  turnstileEnabled: false,
  turnstileSiteKey: '',
  turnstileSecretKeyEnc: null,
  tunnelEnabled: false,
  tunnelPublicUrl: '',
  tunnelName: 'kikuform-tunnel',
  localPort: 3000,
  updatedAt: null,
};

const DEFAULT_ISSUER: ReceiptIssuerInfo = {
  name: '関原賢樹　集計システム',
  address: '',
  phone: '',
  registrationNumber: '',
  sealImageDataUrl: null,
  signatureImageDataUrl: null,
  sealPosition: 'bottom-right',
};

export function validateSealImageDataUrl(raw: unknown): {
  valid: boolean;
  value: string | null;
  error?: string;
} {
  if (raw === undefined || raw === null || raw === '') {
    return { valid: true, value: null };
  }
  if (typeof raw !== 'string') {
    return { valid: false, value: null, error: '電子印鑑画像の形式が不正です。' };
  }
  const trimmed = raw.trim();
  if (!trimmed) return { valid: true, value: null };
  const match = trimmed.match(/^data:(image\/(?:png|jpeg|jpg));base64,([A-Za-z0-9+/=\s]+)$/i);
  if (!match) {
    return {
      valid: false,
      value: null,
      error: '電子印鑑は PNG または JPEG 画像のみアップロードできます。',
    };
  }
  const rawMime = match[1].toLowerCase();
  const normalizedMime = rawMime === 'image/png' ? 'image/png' : 'image/jpeg';
  const b64 = match[2].replace(/\s+/g, '');
  let buf: Buffer;
  try {
    buf = Buffer.from(b64, 'base64');
  } catch {
    return { valid: false, value: null, error: '電子印鑑画像データのデコードに失敗しました。' };
  }
  if (buf.byteLength === 0 || buf.byteLength > 512 * 1024) {
    return {
      valid: false,
      value: null,
      error: '電子印鑑画像サイズは 512KB 以内にしてください。',
    };
  }
  const isPng =
    buf.byteLength >= 8 &&
    buf[0] === 0x89 &&
    buf[1] === 0x50 &&
    buf[2] === 0x4e &&
    buf[3] === 0x47;
  const isJpeg =
    buf.byteLength >= 3 && buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff;
  if ((normalizedMime === 'image/png' && !isPng) || (normalizedMime === 'image/jpeg' && !isJpeg)) {
    return {
      valid: false,
      value: null,
      error: 'アップロードされたファイルの画像ヘッダー（PNG/JPEG）が一致しません。',
    };
  }
  return {
    valid: true,
    value: `data:${normalizedMime};base64,${buf.toString('base64')}`,
  };
}

const DEFAULT_STRIPE_CONFIG: StoredStripeConfig = {
  enabled: false,
  mode: 'test',
  publishableKey: '',
  secretKeyEnc: null,
  webhookSecretEnc: null,
  issuer: { ...DEFAULT_ISSUER },
  updatedAt: null,
};

function deriveKey(sessionSecret: string): Buffer {
  const custom = process.env.SMTP_ENCRYPTION_KEY?.trim();
  const base = custom && custom.length >= 16 ? custom : sessionSecret;
  return crypto.createHash('sha256').update(`kikuform-integ:${base}`).digest();
}

export function encryptIntegrationSecret(sessionSecret: string, plaintext: string): string {
  const key = deriveKey(sessionSecret);
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv('aes-256-gcm', key, iv);
  const encrypted = Buffer.concat([cipher.update(plaintext, 'utf-8'), cipher.final()]);
  const tag = cipher.getAuthTag();
  return `aes256gcm$${iv.toString('base64url')}$${tag.toString('base64url')}$${encrypted.toString('base64url')}`;
}

export function decryptIntegrationSecret(
  sessionSecret: string,
  stored: string | null | undefined
): { ok: boolean; value: string } {
  if (!stored) return { ok: true, value: '' };
  const parts = stored.split('$');
  if (parts.length !== 4 || parts[0] !== 'aes256gcm') {
    return { ok: false, value: '' };
  }
  try {
    const key = deriveKey(sessionSecret);
    const iv = Buffer.from(parts[1], 'base64url');
    const tag = Buffer.from(parts[2], 'base64url');
    const encrypted = Buffer.from(parts[3], 'base64url');
    const decipher = crypto.createDecipheriv('aes-256-gcm', key, iv);
    decipher.setAuthTag(tag);
    const plain = Buffer.concat([decipher.update(encrypted), decipher.final()]).toString('utf-8');
    return { ok: true, value: plain };
  } catch {
    return { ok: false, value: '' };
  }
}

export async function loadCloudflareConfig(db: DbAdapter): Promise<StoredCloudflareConfig> {
  const row = await db.queryOne<{ value: string; updated_at: string }>(
    'SELECT value, updated_at FROM admin_config WHERE key = ?',
    ['cloudflare_config']
  );
  if (!row?.value) return { ...DEFAULT_CLOUDFLARE_CONFIG };
  try {
    const parsed = JSON.parse(row.value) as Partial<StoredCloudflareConfig>;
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
    return { ...DEFAULT_CLOUDFLARE_CONFIG };
  }
}

export function normalizeTurnstileKey(raw: unknown): string {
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

export function normalizeTurnstileRemoteIp(rawIp: string | null | undefined): string | null {
  if (!rawIp || typeof rawIp !== 'string') return null;
  let candidate = rawIp.split(',')[0]?.trim() || '';
  if (!candidate) return null;
  if (candidate.toLowerCase().startsWith('::ffff:')) {
    const v4 = candidate.slice(7);
    if (isIP(v4) === 4) candidate = v4;
  }
  return isIP(candidate) > 0 ? candidate : null;
}

export function describeTurnstileVerifyError(errorCodes?: string[]): {
  message: string;
  status: 400 | 502;
} {
  const codes = Array.isArray(errorCodes) ? errorCodes : [];
  if (codes.includes('missing-input-response')) {
    return {
      status: 400,
      message: 'Cloudflare Turnstile の認証を完了してから送信してください。',
    };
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

export function resolveEffectiveTurnstileKeys(
  sessionSecret: string,
  cfg: StoredCloudflareConfig
): {
  enabled: boolean;
  siteKey: string;
  secretKey: string;
  envConfigured: boolean;
  secretUnreadable: boolean;
  keySourceMismatch: boolean;
  siteKeySource: 'saved' | 'env' | 'none';
  secretKeySource: 'saved' | 'env' | 'none';
} {
  const envSite = normalizeTurnstileKey(process.env.TURNSTILE_SITE_KEY);
  const envSecret = normalizeTurnstileKey(process.env.TURNSTILE_SECRET_KEY);
  const savedSite = normalizeTurnstileKey(cfg.turnstileSiteKey);
  const dec = decryptIntegrationSecret(sessionSecret, cfg.turnstileSecretKeyEnc);
  const savedSecret = dec.ok ? normalizeTurnstileKey(dec.value) : '';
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

  // Prevent silently pairing a saved DB key with a completely different environment variable key.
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

export function resolveEffectiveTunnelOrigin(cfg: StoredCloudflareConfig): string | null {
  const envOrigin = normalizePublicOrigin(process.env.CLOUDFLARE_TUNNEL_PUBLIC_URL?.trim());
  if (cfg.tunnelEnabled && cfg.tunnelPublicUrl) {
    return normalizePublicOrigin(cfg.tunnelPublicUrl);
  }
  if (!cfg.updatedAt && envOrigin) {
    return envOrigin;
  }
  return null;
}

export function toCloudflareSettingsView(
  sessionSecret: string,
  cfg: StoredCloudflareConfig
): CloudflareSettingsView {
  const eff = resolveEffectiveTurnstileKeys(sessionSecret, cfg);
  const envTunnel = normalizePublicOrigin(process.env.CLOUDFLARE_TUNNEL_PUBLIC_URL?.trim()) || '';
  return {
    turnstileEnabled: eff.enabled,
    turnstileSiteKey: eff.siteKey,
    hasTurnstileSecretKey: Boolean(cfg.turnstileSecretKeyEnc || process.env.TURNSTILE_SECRET_KEY?.trim()),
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

export function validateCloudflarePayload(
  sessionSecret: string,
  rawBody: Record<string, unknown>,
  existing: StoredCloudflareConfig
): { valid: boolean; config?: StoredCloudflareConfig; error?: string } {
  const turnstileEnabled = Boolean(rawBody.turnstileEnabled);
  const turnstileSiteKey = normalizeTurnstileKey(rawBody.turnstileSiteKey).slice(0, 120);
  const tunnelEnabled = Boolean(rawBody.tunnelEnabled);
  const rawTunnelUrl =
    typeof rawBody.tunnelPublicUrl === 'string' ? rawBody.tunnelPublicUrl.trim() : '';
  const tunnelNameRaw =
    typeof rawBody.tunnelName === 'string' ? sanitizeHeaderLine(rawBody.tunnelName).slice(0, 64) : '';
  const tunnelName = /^[a-zA-Z0-9._-]+$/.test(tunnelNameRaw) ? tunnelNameRaw : 'kikuform-tunnel';
  const portNum = Number(rawBody.localPort ?? 3000);
  const localPort =
    Number.isInteger(portNum) && portNum >= 1 && portNum <= 65535 ? portNum : 3000;

  let nextSecretEnc = existing.turnstileSecretKeyEnc;
  const rawInputSecret = normalizeTurnstileKey(rawBody.turnstileSecretKey);
  if (rawBody.clearTurnstileSecretKey === true) {
    nextSecretEnc = null;
  } else if (rawInputSecret) {
    nextSecretEnc = encryptIntegrationSecret(sessionSecret, rawInputSecret);
  }

  let tunnelPublicUrl = '';
  if (rawTunnelUrl) {
    const norm = normalizePublicOrigin(rawTunnelUrl);
    if (!norm) {
      return {
        valid: false,
        error: 'Cloudflare Tunnel 公開URLは https://example.com の形式で入力してください。',
      };
    }
    tunnelPublicUrl = norm;
  }

  if (tunnelEnabled && !tunnelPublicUrl) {
    return {
      valid: false,
      error: 'Cloudflare Tunnel を有効にする場合は公開ドメイン URL を入力してください。',
    };
  }

  if (turnstileEnabled) {
    const envSite = normalizeTurnstileKey(process.env.TURNSTILE_SITE_KEY);
    const envSecret = normalizeTurnstileKey(process.env.TURNSTILE_SECRET_KEY);
    const effSite = turnstileSiteKey || envSite;
    const dec = decryptIntegrationSecret(sessionSecret, nextSecretEnc);
    const savedSecret = dec.ok ? normalizeTurnstileKey(dec.value) : '';
    const hasUnreadableSavedSecret = Boolean(nextSecretEnc && !dec.ok);
    const hasSecret = Boolean(savedSecret || (!hasUnreadableSavedSecret && envSecret));
    if (!effSite || !hasSecret) {
      return {
        valid: false,
        error: 'Turnstile を有効にする場合は Site Key と Secret Key を両方設定してください。',
      };
    }
    if (turnstileSiteKey && !savedSecret && hasUnreadableSavedSecret) {
      return {
        valid: false,
        error: '保存済み Secret Key を復号できません。Secret Key を再入力してください。',
      };
    }
  }

  return {
    valid: true,
    config: {
      turnstileEnabled,
      turnstileSiteKey,
      turnstileSecretKeyEnc: nextSecretEnc,
      tunnelEnabled,
      tunnelPublicUrl,
      tunnelName,
      localPort,
      updatedAt: new Date().toISOString(),
    },
  };
}

export async function verifyTurnstileToken(
  secretKey: string,
  token: string,
  remoteIp?: string | null
): Promise<{ success: boolean; errorCodes?: string[]; hostname?: string }> {
  const cleanSecret = normalizeTurnstileKey(secretKey);
  const cleanToken = typeof token === 'string' ? token.trim() : '';
  if (!cleanSecret) {
    return { success: false, errorCodes: ['missing-input-secret'] };
  }
  if (!cleanToken || cleanToken.length > 4096) {
    return { success: false, errorCodes: ['missing-input-response'] };
  }

  const params = new URLSearchParams();
  params.set('secret', cleanSecret);
  params.set('response', cleanToken);
  const normalizedIp = normalizeTurnstileRemoteIp(remoteIp);
  if (normalizedIp) params.set('remoteip', normalizedIp);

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

  let data: {
    success?: boolean;
    'error-codes'?: string[];
    hostname?: string;
  } | null = null;
  try {
    data = (await res.json()) as {
      success?: boolean;
      'error-codes'?: string[];
      hostname?: string;
    };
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
    hostname: typeof data.hostname === 'string' ? data.hostname : undefined,
  };
}

export async function probeTurnstileSecretKey(
  secretKey: string
): Promise<{ ok: boolean; errorCodes?: string[]; message: string }> {
  const cleanSecret = normalizeTurnstileKey(secretKey);
  if (!cleanSecret) {
    return {
      ok: false,
      errorCodes: ['missing-input-secret'],
      message: 'Secret Key が設定されていません。',
    };
  }

  const params = new URLSearchParams();
  params.set('secret', cleanSecret);
  params.set('response', 'dummy-connectivity-probe');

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
    return {
      ok: false,
      errorCodes: [isTimeout ? 'timeout-error' : 'network-error'],
      message: 'Cloudflare 認証サーバーへの接続に失敗しました。ネットワーク環境をご確認ください。',
    };
  }

  let data: { success?: boolean; 'error-codes'?: string[] } | null = null;
  try {
    data = (await res.json()) as { success?: boolean; 'error-codes'?: string[] };
  } catch {
    data = null;
  }

  const codes = Array.isArray(data?.['error-codes']) ? data['error-codes'] : [];
  if (codes.includes('invalid-input-secret') || codes.includes('missing-input-secret')) {
    return {
      ok: false,
      errorCodes: codes,
      message: 'Secret Key が無効です。Cloudflare ダッシュボードの値を再確認してください（Site Key と入れ違えていないかもご確認ください）。',
    };
  }
  if (data?.success || codes.includes('invalid-input-response')) {
    return {
      ok: true,
      errorCodes: codes,
      message: 'Cloudflare との疎通および Secret Key の有効性を確認しました。',
    };
  }
  if (!res.ok) {
    return {
      ok: false,
      errorCodes: codes.length > 0 ? codes : [`http-${res.status}`],
      message: `Cloudflare 認証サーバーからエラー応答（HTTP ${res.status}）が返されました。`,
    };
  }
  if (!data) {
    return {
      ok: false,
      errorCodes: ['internal-error'],
      message: 'Cloudflare からの応答を解析できませんでした。',
    };
  }
  return {
    ok: false,
    errorCodes: codes,
    message: `確認時に想定外の応答が返されました（${codes.join(', ') || 'unknown'}）。`,
  };
}

export async function loadStripeConfig(db: DbAdapter): Promise<StoredStripeConfig> {
  const row = await db.queryOne<{ value: string; updated_at: string }>(
    'SELECT value, updated_at FROM admin_config WHERE key = ?',
    ['stripe_config']
  );
  if (!row?.value) return { ...DEFAULT_STRIPE_CONFIG, issuer: { ...DEFAULT_ISSUER } };
  try {
    const parsed = JSON.parse(row.value) as Partial<StoredStripeConfig>;
    const rawIssuer: Partial<ReceiptIssuerInfo> =
      parsed.issuer && typeof parsed.issuer === 'object' ? parsed.issuer : {};
      const sealCheck = validateSealImageDataUrl(rawIssuer.sealImageDataUrl);
      const sigCheck = validateSealImageDataUrl(rawIssuer.signatureImageDataUrl);
      const sealPosition: SealPosition =
        rawIssuer.sealPosition === 'top-right' ? 'top-right' : 'bottom-right';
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
              : DEFAULT_ISSUER.name,
          address: typeof rawIssuer.address === 'string' ? rawIssuer.address.trim() : '',
          phone: typeof rawIssuer.phone === 'string' ? rawIssuer.phone.trim() : '',
          registrationNumber:
            typeof rawIssuer.registrationNumber === 'string'
              ? rawIssuer.registrationNumber.trim()
              : '',
          sealImageDataUrl: sealCheck.valid ? sealCheck.value : null,
          signatureImageDataUrl: sigCheck.valid ? sigCheck.value : null,
          sealPosition,
        },
        updatedAt: row.updated_at || parsed.updatedAt || null,
      };
    } catch {
      return { ...DEFAULT_STRIPE_CONFIG, issuer: { ...DEFAULT_ISSUER } };
    }
}

export function resolveEffectiveStripeKeys(
  sessionSecret: string,
  cfg: StoredStripeConfig
): {
  enabled: boolean;
  mode: StripeMode;
  publishableKey: string;
  secretKey: string;
  webhookSecret: string;
  envConfigured: boolean;
  secretKeyUnreadable: boolean;
  webhookSecretUnreadable: boolean;
} {
  const envPk = process.env.STRIPE_PUBLISHABLE_KEY?.trim() || '';
  const envSk = process.env.STRIPE_SECRET_KEY?.trim() || '';
  const envWh = process.env.STRIPE_WEBHOOK_SECRET?.trim() || '';

  const decSk = decryptIntegrationSecret(sessionSecret, cfg.secretKeyEnc);
  const decWh = decryptIntegrationSecret(sessionSecret, cfg.webhookSecretEnc);

  const publishableKey = cfg.publishableKey || envPk;
  const secretKey = decSk.ok && decSk.value ? decSk.value : envSk;
  const webhookSecret = decWh.ok && decWh.value ? decWh.value : envWh;
  const envConfigured = Boolean(envSk);
  const enabled = cfg.enabled || (!cfg.updatedAt && Boolean(envSk));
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

export function toStripeSettingsView(
  sessionSecret: string,
  cfg: StoredStripeConfig
): StripeSettingsView {
  const eff = resolveEffectiveStripeKeys(sessionSecret, cfg);
  return {
    enabled: eff.enabled,
    mode: eff.mode,
    publishableKey: eff.publishableKey,
    hasSecretKey: Boolean(cfg.secretKeyEnc || process.env.STRIPE_SECRET_KEY?.trim()),
    secretKeyUnreadable: eff.secretKeyUnreadable,
    hasWebhookSecret: Boolean(cfg.webhookSecretEnc || process.env.STRIPE_WEBHOOK_SECRET?.trim()),
    webhookSecretUnreadable: eff.webhookSecretUnreadable,
    envConfigured: eff.envConfigured,
    issuer: cfg.issuer,
    updatedAt: cfg.updatedAt,
  };
}

export function validateStripePayload(
  sessionSecret: string,
  rawBody: Record<string, unknown>,
  existing: StoredStripeConfig
): { valid: boolean; config?: StoredStripeConfig; error?: string } {
  const enabled = Boolean(rawBody.enabled);
  const mode: StripeMode = rawBody.mode === 'live' ? 'live' : 'test';
  const publishableKey =
    typeof rawBody.publishableKey === 'string'
      ? sanitizeHeaderLine(rawBody.publishableKey).slice(0, 200)
      : '';

  if (publishableKey && !/^pk_(test|live)_[A-Za-z0-9]+$/.test(publishableKey)) {
    return {
      valid: false,
      error: '公開可能キー（Publishable Key）は pk_test_... または pk_live_... の形式で入力してください。',
    };
  }

  let nextSecretKeyEnc = existing.secretKeyEnc;
  if (rawBody.clearSecretKey === true) {
    nextSecretKeyEnc = null;
  } else if (typeof rawBody.secretKey === 'string' && rawBody.secretKey.trim()) {
    const sk = rawBody.secretKey.trim();
    if (!/^(sk|rk)_(test|live)_[A-Za-z0-9]+$/.test(sk)) {
      return {
        valid: false,
        error: 'シークレットキーは sk_test_... / sk_live_... / rk_... の形式で入力してください。',
      };
    }
    nextSecretKeyEnc = encryptIntegrationSecret(sessionSecret, sk);
  }

  let nextWebhookEnc = existing.webhookSecretEnc;
  if (rawBody.clearWebhookSecret === true) {
    nextWebhookEnc = null;
  } else if (typeof rawBody.webhookSecret === 'string' && rawBody.webhookSecret.trim()) {
    const wh = rawBody.webhookSecret.trim();
    if (!/^whsec_[A-Za-z0-9_]+$/.test(wh)) {
      return {
        valid: false,
        error: 'Webhook シークレットは whsec_... の形式で入力してください。',
      };
    }
    nextWebhookEnc = encryptIntegrationSecret(sessionSecret, wh);
  }

  const rawIssuer =
    rawBody.issuer && typeof rawBody.issuer === 'object'
      ? (rawBody.issuer as Record<string, unknown>)
      : {};
  const issuerName =
    typeof rawIssuer.name === 'string' && sanitizeHeaderLine(rawIssuer.name)
      ? sanitizeHeaderLine(rawIssuer.name).slice(0, 120)
      : DEFAULT_ISSUER.name;
  const issuerAddress =
    typeof rawIssuer.address === 'string' ? sanitizeHeaderLine(rawIssuer.address).slice(0, 200) : '';
  const issuerPhone =
    typeof rawIssuer.phone === 'string' ? sanitizeHeaderLine(rawIssuer.phone).slice(0, 40) : '';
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

  let nextSealImageDataUrl: string | null = existing.issuer.sealImageDataUrl ?? null;
  if (Object.prototype.hasOwnProperty.call(rawIssuer, 'sealImageDataUrl')) {
    const sealCheck = validateSealImageDataUrl(rawIssuer.sealImageDataUrl);
    if (!sealCheck.valid) {
      return { valid: false, error: sealCheck.error };
    }
    nextSealImageDataUrl = sealCheck.value;
  }
  let nextSignatureImageDataUrl: string | null = existing.issuer.signatureImageDataUrl ?? null;
  if (Object.prototype.hasOwnProperty.call(rawIssuer, 'signatureImageDataUrl')) {
    const sigCheck = validateSealImageDataUrl(rawIssuer.signatureImageDataUrl);
    if (!sigCheck.valid) {
      return { valid: false, error: sigCheck.error };
    }
    nextSignatureImageDataUrl = sigCheck.value;
  }
  const nextSealPosition: SealPosition =
    rawIssuer.sealPosition === 'top-right'
      ? 'top-right'
      : rawIssuer.sealPosition === 'bottom-right'
        ? 'bottom-right'
        : existing.issuer.sealPosition === 'top-right'
          ? 'top-right'
          : 'bottom-right';

  if (enabled) {
    const decSk = decryptIntegrationSecret(sessionSecret, nextSecretKeyEnc);
    const hasSecret = Boolean((decSk.ok && decSk.value) || process.env.STRIPE_SECRET_KEY?.trim());
    if (!hasSecret) {
      return {
        valid: false,
        error: 'Stripe 決済を有効にする場合はシークレットキーを設定してください。',
      };
    }
  }

  return {
    valid: true,
    config: {
      enabled,
      mode,
      publishableKey,
      secretKeyEnc: nextSecretKeyEnc,
      webhookSecretEnc: nextWebhookEnc,
      issuer: {
        name: issuerName,
        address: issuerAddress,
        phone: issuerPhone,
        registrationNumber: regNumRaw,
        sealImageDataUrl: nextSealImageDataUrl,
        signatureImageDataUrl: nextSignatureImageDataUrl,
        sealPosition: nextSealPosition,
      },
      updatedAt: new Date().toISOString(),
    },
  };
}

export function toDocumentSealSettingsView(cfg: StoredStripeConfig): DocumentSealSettingsView {
  const sealPos: SealPosition =
    cfg.issuer.sealPosition === 'top-right' ? 'top-right' : 'bottom-right';
  const sealImg = cfg.issuer.sealImageDataUrl ?? null;
  const sigImg = cfg.issuer.signatureImageDataUrl ?? null;
  return {
    sealImageDataUrl: sealImg,
    signatureImageDataUrl: sigImg,
    sealPosition: sealPos,
    issuer: {
      name: cfg.issuer.name,
      address: cfg.issuer.address,
      phone: cfg.issuer.phone,
      registrationNumber: cfg.issuer.registrationNumber,
      sealImageDataUrl: sealImg,
      signatureImageDataUrl: sigImg,
      sealPosition: sealPos,
    },
    updatedAt: cfg.updatedAt,
  };
}

export function validateDocumentSealPayload(
  rawBody: Record<string, unknown>,
  existing: StoredStripeConfig
): { valid: boolean; config?: StoredStripeConfig; error?: string } {
  const rawIssuer =
    rawBody.issuer && typeof rawBody.issuer === 'object'
      ? (rawBody.issuer as Record<string, unknown>)
      : rawBody;
  const issuerName =
    typeof rawIssuer.name === 'string' && sanitizeHeaderLine(rawIssuer.name)
      ? sanitizeHeaderLine(rawIssuer.name).slice(0, 120)
      : existing.issuer.name || DEFAULT_ISSUER.name;
  const issuerAddress =
    typeof rawIssuer.address === 'string'
      ? sanitizeHeaderLine(rawIssuer.address).slice(0, 200)
      : existing.issuer.address;
  const issuerPhone =
    typeof rawIssuer.phone === 'string'
      ? sanitizeHeaderLine(rawIssuer.phone).slice(0, 40)
      : existing.issuer.phone;
  const regNumRaw =
    typeof rawIssuer.registrationNumber === 'string'
      ? sanitizeHeaderLine(rawIssuer.registrationNumber).toUpperCase().slice(0, 20)
      : existing.issuer.registrationNumber;
  if (regNumRaw && !/^T\d{13}$/.test(regNumRaw)) {
    return {
      valid: false,
      error: '適格請求書発行事業者登録番号は「T」＋13桁の数字（例: T1234567890123）で入力してください。',
    };
  }

  let nextSeal = existing.issuer.sealImageDataUrl ?? null;
  if (rawBody.clearSealImage === true) {
    nextSeal = null;
  } else if (Object.prototype.hasOwnProperty.call(rawBody, 'sealImageDataUrl')) {
    const sealCheck = validateSealImageDataUrl(rawBody.sealImageDataUrl);
    if (!sealCheck.valid) {
      return { valid: false, error: sealCheck.error };
    }
    nextSeal = sealCheck.value;
  }

  let nextSig = existing.issuer.signatureImageDataUrl ?? null;
  if (rawBody.clearSignatureImage === true) {
    nextSig = null;
  } else if (Object.prototype.hasOwnProperty.call(rawBody, 'signatureImageDataUrl')) {
    const sigCheck = validateSealImageDataUrl(rawBody.signatureImageDataUrl);
    if (!sigCheck.valid) {
      return { valid: false, error: sigCheck.error };
    }
    nextSig = sigCheck.value;
  }

  const nextSealPosition: SealPosition =
    rawBody.sealPosition === 'top-right'
      ? 'top-right'
      : rawBody.sealPosition === 'bottom-right'
        ? 'bottom-right'
        : existing.issuer.sealPosition === 'top-right'
          ? 'top-right'
          : 'bottom-right';

  return {
    valid: true,
    config: {
      ...existing,
      issuer: {
        name: issuerName,
        address: issuerAddress,
        phone: issuerPhone,
        registrationNumber: regNumRaw,
        sealImageDataUrl: nextSeal,
        signatureImageDataUrl: nextSig,
        sealPosition: nextSealPosition,
      },
      updatedAt: new Date().toISOString(),
    },
  };
}

export async function testStripeAccountConnection(
  secretKey: string
): Promise<{ ok: boolean; accountId?: string; displayName?: string; livemode?: boolean; error?: string }> {
  const res = await fetch('https://api.stripe.com/v1/account', {
    method: 'GET',
    headers: {
      Authorization: `Bearer ${secretKey}`,
    },
    signal: AbortSignal.timeout(8000),
  });
  const data = (await res.json()) as {
    id?: string;
    business_profile?: { name?: string };
    settings?: { dashboard?: { display_name?: string } };
    charges_enabled?: boolean;
    error?: { message?: string };
  };
  if (!res.ok) {
    return {
      ok: false,
      error: data?.error?.message || `Stripe API エラー (${res.status})`,
    };
  }
  return {
    ok: true,
    accountId: data.id,
    displayName: data.settings?.dashboard?.display_name || data.business_profile?.name || data.id,
    livemode: secretKey.startsWith('sk_live_'),
  };
}

export async function createStripeCheckoutSession(params: {
  secretKey: string;
  amount: number;
  currency: SupportedCurrency;
  itemName: string;
  surveyTitle: string;
  surveyId: string;
  responseId: string;
  receiptNumber: string;
  customerEmail?: string | null;
  successUrl: string;
  cancelUrl: string;
}): Promise<{ id: string; url: string }> {
  const unitAmount =
    params.currency === 'usd'
      ? Math.round(params.amount * 100)
      : Math.round(params.amount);

  const form = new URLSearchParams();
  form.set('mode', 'payment');
  form.set('success_url', params.successUrl);
  form.set('cancel_url', params.cancelUrl);
  form.set('line_items[0][quantity]', '1');
  form.set('line_items[0][price_data][currency]', params.currency);
  form.set('line_items[0][price_data][unit_amount]', String(unitAmount));
  form.set(
    'line_items[0][price_data][product_data][name]',
    params.itemName || params.surveyTitle
  );
  form.set(
    'line_items[0][price_data][product_data][description]',
    `${params.surveyTitle} (領収書番号: ${params.receiptNumber})`
  );
  if (params.customerEmail && STRICT_EMAIL_RE.test(params.customerEmail)) {
    form.set('customer_email', params.customerEmail);
  }
  form.set('metadata[survey_id]', params.surveyId);
  form.set('metadata[response_id]', params.responseId);
  form.set('metadata[receipt_number]', params.receiptNumber);

  const res = await fetch('https://api.stripe.com/v1/checkout/sessions', {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${params.secretKey}`,
      'Content-Type': 'application/x-www-form-urlencoded',
    },
    body: form.toString(),
    signal: AbortSignal.timeout(10000),
  });

  const data = (await res.json()) as {
    id?: string;
    url?: string;
    error?: { message?: string };
  };
  if (!res.ok || !data.id || !data.url) {
    throw new Error(data?.error?.message || `Stripe Checkout セッションの作成に失敗しました (${res.status})。`);
  }
  return { id: data.id, url: data.url };
}

export async function retrieveStripeCheckoutSession(
  secretKey: string,
  sessionId: string
): Promise<{
  id: string;
  paymentStatus: string;
  status: string;
  paymentIntentId: string | null;
  customerEmail: string | null;
  customerName: string | null;
  metadata: Record<string, string>;
}> {
  const res = await fetch(
    `https://api.stripe.com/v1/checkout/sessions/${encodeURIComponent(sessionId)}`,
    {
      method: 'GET',
      headers: {
        Authorization: `Bearer ${secretKey}`,
      },
      signal: AbortSignal.timeout(10000),
    }
  );
  const data = (await res.json()) as {
    id?: string;
    payment_status?: string;
    status?: string;
    payment_intent?: string | { id?: string } | null;
    customer_details?: { email?: string; name?: string };
    metadata?: Record<string, string>;
    error?: { message?: string };
  };
  if (!res.ok || !data.id) {
    throw new Error(data?.error?.message || `Stripe セッション確認に失敗しました (${res.status})。`);
  }
  const paymentIntentId =
    typeof data.payment_intent === 'string'
      ? data.payment_intent
      : data.payment_intent?.id ?? null;
  return {
    id: data.id,
    paymentStatus: data.payment_status ?? 'unpaid',
    status: data.status ?? 'open',
    paymentIntentId,
    customerEmail: data.customer_details?.email ?? null,
    customerName: data.customer_details?.name ?? null,
    metadata: data.metadata ?? {},
  };
}

export async function createStripePaymentIntent(params: {
  secretKey: string;
  amount: number;
  currency: SupportedCurrency;
  itemName: string;
  surveyTitle: string;
  surveyId: string;
  responseId: string;
  receiptNumber: string;
  customerEmail?: string | null;
}): Promise<{ id: string; clientSecret: string; amount: number; currency: SupportedCurrency }> {
  const unitAmount =
    params.currency === 'usd'
      ? Math.round(params.amount * 100)
      : Math.round(params.amount);

  const form = new URLSearchParams();
  form.set('amount', String(unitAmount));
  form.set('currency', params.currency);
  form.set('automatic_payment_methods[enabled]', 'true');
  form.set(
    'description',
    `${params.itemName || params.surveyTitle} (${params.surveyTitle} / ${params.receiptNumber})`.slice(0, 220)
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
    signal: AbortSignal.timeout(10000),
  });

  const data = (await res.json()) as {
    id?: string;
    client_secret?: string;
    amount?: number;
    currency?: string;
    error?: { message?: string };
  };
  if (!res.ok || !data.id || !data.client_secret) {
    throw new Error(data?.error?.message || `Stripe PaymentIntent の作成に失敗しました (${res.status})。`);
  }
  return {
    id: data.id,
    clientSecret: data.client_secret,
    amount: Number(data.amount ?? unitAmount),
    currency: (data.currency === 'usd' ? 'usd' : 'jpy') as SupportedCurrency,
  };
}

export async function retrieveStripePaymentIntent(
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
      headers: {
        Authorization: `Bearer ${secretKey}`,
      },
      signal: AbortSignal.timeout(10000),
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
    throw new Error(data?.error?.message || `Stripe 決済ステータスの取得に失敗しました (${res.status})。`);
  }
  return {
    id: data.id,
    status: data.status ?? 'requires_payment_method',
    amount: Number(data.amount ?? 0),
    currency: String(data.currency ?? '').toLowerCase(),
    receiptEmail: data.receipt_email ?? null,
    metadata: data.metadata ?? {},
  };
}

export function verifyStripeWebhookSignature(
  rawBody: Buffer | string,
  signatureHeader: string,
  webhookSecret: string,
  toleranceSeconds = 300
): boolean {
  if (!signatureHeader || !webhookSecret) return false;
  const parts = signatureHeader.split(',').map((p) => p.trim());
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
  const ageSec = Math.abs(Math.floor(Date.now() / 1000) - tsNum);
  if (ageSec > toleranceSeconds) return false;

  const payloadStr = Buffer.isBuffer(rawBody) ? rawBody.toString('utf8') : rawBody;
  const expected = crypto
    .createHmac('sha256', webhookSecret)
    .update(`${timestamp}.${payloadStr}`)
    .digest('hex');

  return v1Sigs.some((sig) => timingSafeCompareText(sig, expected));
}

export function generateReceiptNumber(now = new Date()): string {
  const y = now.getFullYear();
  const m = String(now.getMonth() + 1).padStart(2, '0');
  const d = String(now.getDate()).padStart(2, '0');
  const suffix = crypto.randomBytes(3).toString('hex').toUpperCase();
  return `REC-${y}${m}${d}-${suffix}`;
}

export function signReceiptToken(
  sessionSecret: string,
  claims: { responseId: string; surveyId: string },
  ttlMs = 24 * 60 * 60 * 1000
): string {
  const payload = Buffer.from(
    JSON.stringify({
      typ: 'receipt',
      responseId: claims.responseId,
      surveyId: claims.surveyId,
      exp: Date.now() + ttlMs,
    })
  ).toString('base64url');
  const sig = crypto.createHmac('sha256', sessionSecret).update(payload).digest('base64url');
  return `${payload}.${sig}`;
}

export function verifyReceiptToken(
  sessionSecret: string,
  token: string
): { responseId: string; surveyId: string } | null {
  if (!token || !token.includes('.')) return null;
  const parts = token.split('.');
  if (parts.length !== 2) return null;
  const [payload, sig] = parts;
  const expected = crypto.createHmac('sha256', sessionSecret).update(payload).digest('base64url');
  if (!timingSafeCompareText(sig, expected)) return null;
  try {
    const decoded = JSON.parse(Buffer.from(payload, 'base64url').toString('utf8')) as {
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

export function mapPaymentRow(
  row: SurveyPaymentRow,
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
