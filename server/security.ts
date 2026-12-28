import crypto from 'node:crypto';
import type express from 'express';
import { parseStoredCollaboratorPermissions } from '../src/lib/surveyUtils.js';
import type {
  AdminUserRole,
  SurveyCollaboratorPermissions,
  SurveyCollaboratorRole,
} from '../src/types/survey.js';
import type { DbAdapter } from './db.js';

export const TOKEN_TTL_MS = 12 * 60 * 60 * 1000;
export const ADMIN_SESSION_COOKIE = 'kikuform_admin_session';
export const INITIAL_ADMIN_EMAIL = 'sekihara@sekihara-k.jp';
export const INITIAL_ADMIN_NAME = '関原 賢樹';

function isHttpsRequest(req: express.Request): boolean {
  const xfProto = req.header('x-forwarded-proto')?.split(',')[0]?.trim().toLowerCase();
  if (xfProto === 'https') return true;
  return Boolean(req.secure);
}

export function extractCookieValue(req: express.Request, name: string): string | undefined {
  const rawCookie = req.header('cookie');
  if (!rawCookie) return undefined;
  const parts = rawCookie.split(';');
  for (const part of parts) {
    const eq = part.indexOf('=');
    if (eq <= 0) continue;
    const key = part.slice(0, eq).trim();
    if (key === name) {
      const rawVal = part.slice(eq + 1).trim();
      try {
        return decodeURIComponent(rawVal);
      } catch {
        return rawVal;
      }
    }
  }
  return undefined;
}

export function buildAdminSessionCookieHeader(token: string, req: express.Request): string {
  const maxAgeSec = Math.floor(TOKEN_TTL_MS / 1000);
  const https = isHttpsRequest(req);
  const parts = [
    `${ADMIN_SESSION_COOKIE}=${encodeURIComponent(token)}`,
    'Path=/',
    'HttpOnly',
    `Max-Age=${maxAgeSec}`,
    https ? 'SameSite=None' : 'SameSite=Lax',
  ];
  if (https) {
    parts.push('Secure');
  }
  return parts.join('; ');
}

export function buildClearAdminSessionCookieHeader(req: express.Request): string {
  const https = isHttpsRequest(req);
  const parts = [
    `${ADMIN_SESSION_COOKIE}=`,
    'Path=/',
    'HttpOnly',
    'Max-Age=0',
    'Expires=Thu, 01 Jan 1970 00:00:00 GMT',
    https ? 'SameSite=None' : 'SameSite=Lax',
  ];
  if (https) {
    parts.push('Secure');
  }
  return parts.join('; ');
}

export interface AdminUserRow {
  id: string;
  email: string;
  display_name: string;
  avatar_url?: string | null;
  password_hash: string;
  role: AdminUserRole;
  is_active: number | boolean;
  created_at: string;
  updated_at: string;
  last_login_at: string | null;
}

export interface AuthenticatedAdmin {
  id: string;
  email: string;
  displayName: string;
  avatarUrl?: string | null;
  role: AdminUserRole;
}

export function hashPasswordScrypt(password: string, existingSalt?: string): string {
  const salt = existingSalt || crypto.randomBytes(16).toString('hex');
  const derived = crypto.scryptSync(password, salt, 64).toString('hex');
  return `scrypt$${salt}$${derived}`;
}

export function verifyPasswordScrypt(password: string, stored: string): boolean {
  if (typeof stored !== 'string' || !stored) return false;
  const parts = stored.split('$');
  if (parts.length !== 3 || parts[0] !== 'scrypt') return false;
  const candidate = hashPasswordScrypt(password, parts[1]);
  const a = Buffer.from(candidate, 'utf-8');
  const b = Buffer.from(stored, 'utf-8');
  return a.length === b.length && crypto.timingSafeEqual(a, b);
}

export function timingSafeCompareText(a: string, b: string): boolean {
  const bufA = crypto.createHash('sha256').update(a).digest();
  const bufB = crypto.createHash('sha256').update(b).digest();
  return crypto.timingSafeEqual(bufA, bufB);
}

let cachedSessionSecret: string | null = null;

export async function resolveSessionSecret(db: DbAdapter): Promise<string> {
  const fromEnv = process.env.SESSION_SECRET?.trim();
  if (fromEnv && fromEnv.length >= 16) return fromEnv;
  if (cachedSessionSecret) return cachedSessionSecret;

  const existing = await db.queryOne<{ value: string }>(
    'SELECT value FROM admin_config WHERE key = ?',
    ['session_secret']
  );
  if (existing?.value) {
    cachedSessionSecret = existing.value;
    return existing.value;
  }

  const generated = crypto.randomBytes(32).toString('hex');
  await db.execute(
    `INSERT INTO admin_config (key, value, updated_at)
     VALUES (?, ?, ?)
     ON CONFLICT (key) DO NOTHING`,
    ['session_secret', generated, new Date().toISOString()]
  );
  const stored = await db.queryOne<{ value: string }>(
    'SELECT value FROM admin_config WHERE key = ?',
    ['session_secret']
  );
  cachedSessionSecret = stored?.value ?? generated;
  return cachedSessionSecret;
}

export function signAdminToken(
  sessionSecret: string,
  user: { id: string; email: string; role: AdminUserRole }
): string {
  const payload = Buffer.from(
    JSON.stringify({
      role: 'admin',
      sub: user.id,
      email: user.email,
      userRole: user.role,
      iat: Date.now(),
      exp: Date.now() + TOKEN_TTL_MS,
    }),
    'utf-8'
  ).toString('base64url');
  const sig = crypto.createHmac('sha256', sessionSecret).update(payload).digest('base64url');
  return `${payload}.${sig}`;
}

export function verifyAdminTokenSignature(
  sessionSecret: string,
  token: string
): { sub?: string; email?: string; userRole?: AdminUserRole } | null {
  const dot = token.indexOf('.');
  if (dot <= 0) return null;
  const payload = token.slice(0, dot);
  const sig = token.slice(dot + 1);
  const expected = crypto.createHmac('sha256', sessionSecret).update(payload).digest('base64url');
  const a = Buffer.from(sig, 'utf-8');
  const b = Buffer.from(expected, 'utf-8');
  if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) return null;
  try {
    const parsed = JSON.parse(Buffer.from(payload, 'base64url').toString('utf-8')) as {
      role?: string;
      sub?: string;
      email?: string;
      userRole?: AdminUserRole;
      exp?: number;
    };
    if (parsed.role !== 'admin' || typeof parsed.exp !== 'number' || parsed.exp <= Date.now()) {
      return null;
    }
    return {
      sub: typeof parsed.sub === 'string' ? parsed.sub : undefined,
      email: typeof parsed.email === 'string' ? parsed.email : undefined,
      userRole: parsed.userRole === 'owner' ? 'owner' : 'admin',
    };
  } catch {
    return null;
  }
}

export interface UploadTokenClaims {
  fileId: string;
  surveyId: string;
  questionId: string;
  size: number;
}

export function signUploadToken(sessionSecret: string, claims: UploadTokenClaims): string {
  const payload = Buffer.from(
    JSON.stringify({
      typ: 'upload',
      fileId: claims.fileId,
      surveyId: claims.surveyId,
      questionId: claims.questionId,
      size: claims.size,
      exp: Date.now() + 2 * 60 * 60 * 1000,
    }),
    'utf-8'
  ).toString('base64url');
  const sig = crypto.createHmac('sha256', sessionSecret).update(payload).digest('base64url');
  return `${payload}.${sig}`;
}

export function verifyUploadToken(sessionSecret: string, token: string): UploadTokenClaims | null {
  const dot = token.indexOf('.');
  if (dot <= 0) return null;
  const payload = token.slice(0, dot);
  const sig = token.slice(dot + 1);
  const expected = crypto.createHmac('sha256', sessionSecret).update(payload).digest('base64url');
  const a = Buffer.from(sig, 'utf-8');
  const b = Buffer.from(expected, 'utf-8');
  if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) return null;
  try {
    const parsed = JSON.parse(Buffer.from(payload, 'base64url').toString('utf-8')) as {
      typ?: string;
      fileId?: string;
      surveyId?: string;
      questionId?: string;
      size?: number;
      exp?: number;
    };
    if (
      parsed.typ !== 'upload' ||
      typeof parsed.fileId !== 'string' ||
      typeof parsed.surveyId !== 'string' ||
      typeof parsed.questionId !== 'string' ||
      typeof parsed.size !== 'number' ||
      typeof parsed.exp !== 'number' ||
      parsed.exp <= Date.now()
    ) {
      return null;
    }
    return {
      fileId: parsed.fileId,
      surveyId: parsed.surveyId,
      questionId: parsed.questionId,
      size: parsed.size,
    };
  } catch {
    return null;
  }
}

export async function resolveAuthenticatedAdmin(
  db: DbAdapter,
  sessionSecret: string,
  options: { cfEmailRaw?: string; bearerToken?: string }
): Promise<AuthenticatedAdmin | null> {
  const cfEmail = options.cfEmailRaw?.trim().toLowerCase();
  if (cfEmail) {
    const matched = await db.queryOne<AdminUserRow>(
      'SELECT * FROM admin_users WHERE email = ?',
      [cfEmail]
    );
    if (matched) {
      return {
        id: matched.id,
        email: matched.email,
        displayName: matched.display_name || matched.email,
        avatarUrl: matched.avatar_url ?? null,
        role: matched.role === 'owner' ? 'owner' : 'admin',
      };
    }
    return {
      id: 'cf-access',
      email: cfEmail,
      displayName: cfEmail,
      avatarUrl: null,
      role: cfEmail === INITIAL_ADMIN_EMAIL ? 'owner' : 'admin',
    };
  }

  const token = options.bearerToken?.trim();
  if (!token) return null;

  const claims = verifyAdminTokenSignature(sessionSecret, token);
  if (!claims) return null;

  if (claims.sub && claims.sub !== 'legacy-env') {
    const userRow = await db.queryOne<AdminUserRow>('SELECT * FROM admin_users WHERE id = ?', [
      claims.sub,
    ]);
    if (userRow && (Number(userRow.is_active) === 1 || userRow.is_active === true)) {
      return {
        id: userRow.id,
        email: userRow.email,
        displayName: userRow.display_name || userRow.email,
        avatarUrl: userRow.avatar_url ?? null,
        role: userRow.role === 'owner' ? 'owner' : 'admin',
      };
    }
    return null;
  }

  if (claims.email) {
    return {
      id: claims.sub || 'legacy-env',
      email: claims.email,
      displayName: claims.email,
      avatarUrl: null,
      role: claims.userRole || 'owner',
    };
  }
  return null;
}

export async function getAuthState(db: DbAdapter, req: express.Request) {
  const sessionSecret = await resolveSessionSecret(db);
  const cfEmailRaw = req.header('Cf-Access-Authenticated-User-Email')?.trim().toLowerCase();
  const envPass = process.env.ADMIN_PASSCODE?.trim() ?? null;

  const userCountRow = await db.queryOne<{ count: number | string }>(
    'SELECT COUNT(*) AS count FROM admin_users WHERE is_active = 1'
  );
  const activeUserCount = Number(userCountRow?.count ?? 0);

  const authMode: 'env' | 'claimed' | 'cf-access' | 'unclaimed' = cfEmailRaw
    ? 'cf-access'
    : activeUserCount > 0
      ? envPass
        ? 'env'
        : 'claimed'
      : envPass
        ? 'env'
        : 'unclaimed';

  const authHeader = req.header('Authorization') ?? '';
  const bearerToken = authHeader.startsWith('Bearer ')
    ? authHeader.slice(7).trim()
    : extractCookieValue(req, ADMIN_SESSION_COOKIE);

  const adminUser = await resolveAuthenticatedAdmin(db, sessionSecret, {
    cfEmailRaw,
    bearerToken,
  });

  return {
    configured: authMode !== 'unclaimed',
    authenticated: Boolean(adminUser),
    authMode,
    adminUser,
    userId: adminUser?.id,
    userEmail: adminUser?.email ?? cfEmailRaw ?? undefined,
    userRole: adminUser?.role,
    displayName: adminUser?.displayName,
    avatarUrl: adminUser?.avatarUrl ?? null,
    initialEmail: INITIAL_ADMIN_EMAIL,
    envPass,
    sessionSecret,
    storageMode: db.mode,
    storageWarning: db.storageWarning,
  };
}

export interface SurveyAccessResult {
  allowed: boolean;
  isSurveyOwner: boolean;
  collaboratorRole: SurveyCollaboratorRole;
  permissions: SurveyCollaboratorPermissions & { canDelete: boolean };
}

export async function canUserAccessSurvey(
  db: DbAdapter,
  user: AuthenticatedAdmin,
  surveyId: string
): Promise<SurveyAccessResult> {
  if (user.role === 'owner') {
    return {
      allowed: true,
      isSurveyOwner: true,
      collaboratorRole: 'owner',
      permissions: {
        canEdit: true,
        canViewResults: true,
        canManageShare: true,
        canDelete: true,
      },
    };
  }

  const membership = await db.queryOne<{ role: string; permissions_json?: string | null }>(
    'SELECT role, permissions_json FROM survey_collaborators WHERE survey_id = ? AND user_id = ?',
    [surveyId, user.id]
  );
  if (membership) {
    const parsed = parseStoredCollaboratorPermissions(membership.role, membership.permissions_json);
    const isOwner = parsed.role === 'owner';
    return {
      allowed: true,
      isSurveyOwner: isOwner,
      collaboratorRole: parsed.role,
      permissions: {
        ...parsed.permissions,
        canDelete: isOwner,
      },
    };
  }

  // Legacy surveys with zero collaborator entries are accessible to existing admins
  const countRow = await db.queryOne<{ count: number | string }>(
    'SELECT COUNT(*) AS count FROM survey_collaborators WHERE survey_id = ?',
    [surveyId]
  );
  if (Number(countRow?.count ?? 0) === 0) {
    return {
      allowed: true,
      isSurveyOwner: true,
      collaboratorRole: 'owner',
      permissions: {
        canEdit: true,
        canViewResults: true,
        canManageShare: true,
        canDelete: true,
      },
    };
  }

  return {
    allowed: false,
    isSurveyOwner: false,
    collaboratorRole: 'viewer',
    permissions: {
      canEdit: false,
      canViewResults: false,
      canManageShare: false,
      canDelete: false,
    },
  };
}
