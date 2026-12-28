import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { Transform } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import type express from 'express';
import type { DbAdapter } from './db.js';
import type { AuthenticatedAdmin } from './security.js';

export interface WorkspaceIssuerDefaults {
  name: string;
  address: string;
  phone: string;
  registrationNumber: string;
  sealImageDataUrl: string | null;
}

export interface WorkspaceSuiteDeps {
  getDb: () => Promise<DbAdapter>;
  requireAdmin: express.RequestHandler;
  loadIssuerDefaults: (db: DbAdapter) => Promise<WorkspaceIssuerDefaults>;
}

type DocType = 'doc' | 'sheet' | 'slide';
type ResourceType = 'doc' | 'invoice' | 'file' | 'folder' | 'task' | 'page';
type AccessRole = 'owner' | 'editor' | 'viewer';
type InvoiceType = 'invoice' | 'receipt';
type InvoiceStatus = 'draft' | 'issued' | 'paid' | 'cancelled';
type TaxMode = 'exclusive' | 'inclusive';
type TaxRounding = 'floor' | 'round' | 'ceil';
type TaskStatus = 'todo' | 'doing' | 'done';
type TaskPriority = 'high' | 'medium' | 'low';

const VALID_DOC_TYPES = new Set<DocType>(['doc', 'sheet', 'slide']);
const VALID_RESOURCE_TYPES = new Set<ResourceType>(['doc', 'invoice', 'file', 'folder', 'task', 'page']);
const VALID_PAGE_BLOCK_TYPES = new Set([
  'paragraph',
  'h1',
  'h2',
  'h3',
  'bullet',
  'numbered',
  'todo',
  'toggle',
  'quote',
  'callout',
  'code',
  'divider',
  'image',
  'table',
  'columns2',
  'bookmark',
  'file',
  'embed',
  'html',
  'button',
  'toc',
]);
const VALID_TASK_STATUSES = new Set<TaskStatus>(['todo', 'doing', 'done']);
const VALID_TASK_PRIORITIES = new Set<TaskPriority>(['high', 'medium', 'low']);
const VALID_INVOICE_TYPES = new Set<InvoiceType>(['invoice', 'receipt']);
const VALID_INVOICE_STATUSES = new Set<InvoiceStatus>(['draft', 'issued', 'paid', 'cancelled']);
const MAX_UPLOAD_BYTES = 15 * 1024 * 1024; // 15 MB legacy base64 endpoint cap
const MAX_LARGE_UPLOAD_BYTES = 10 * 1024 * 1024 * 1024; // 10 GiB resumable upload cap
const RESUMABLE_GRANULARITY_BYTES = 256 * 1024; // 256 KiB (Google Drive resumable spec)
const INITIAL_UPLOAD_CHUNK_BYTES = 512 * 1024; // 512 KiB initial (safe under strict reverse proxies)
const MIN_UPLOAD_CHUNK_BYTES = 256 * 1024; // 256 KiB minimum adaptive chunk
const MAX_UPLOAD_CHUNK_BYTES = 4 * 1024 * 1024; // 4 MiB maximum adaptive chunk (safe under 4.5-5MB proxy caps)
const MAX_SINGLE_PUT_BYTES = 16 * 1024 * 1024; // 16 MiB server hard limit per chunk request
const STALE_SESSION_MS = 7 * 24 * 60 * 60 * 1000; // 7-day resumable session lifetime (matches Google Drive)

const UPLOAD_ROOT_DIR = path.resolve(
  process.env.VERCEL ? '/tmp/kikuform-workspace-uploads' : path.join(process.cwd(), 'data', 'workspace_uploads')
);
const UPLOAD_TMP_DIR = path.join(UPLOAD_ROOT_DIR, '.tmp');
const SAFE_STORAGE_NAME_RE = /^[a-zA-Z0-9][a-zA-Z0-9._-]{4,120}$/;

function ensureUploadDirs(): void {
  fs.mkdirSync(UPLOAD_ROOT_DIR, { recursive: true });
  fs.mkdirSync(UPLOAD_TMP_DIR, { recursive: true });
}

function resolveSafePathInDir(baseDir: string, filename: unknown): string | null {
  if (typeof filename !== 'string') return null;
  const trimmed = filename.trim();
  if (!trimmed || !SAFE_STORAGE_NAME_RE.test(trimmed) || trimmed.includes('..')) {
    return null;
  }
  const resolved = path.resolve(baseDir, trimmed);
  if (!resolved.startsWith(baseDir + path.sep)) {
    return null;
  }
  return resolved;
}

function resolveSafeUploadPath(storagePath: unknown): string | null {
  return resolveSafePathInDir(UPLOAD_ROOT_DIR, storagePath);
}

function resolveSafeTmpPath(tempFilename: unknown): string | null {
  return resolveSafePathInDir(UPLOAD_TMP_DIR, tempFilename);
}

async function safeUnlinkPath(baseDir: string, filename: unknown): Promise<void> {
  const resolved = resolveSafePathInDir(baseDir, filename);
  if (!resolved) return;
  try {
    await fs.promises.unlink(resolved);
  } catch {
    // ignore missing file
  }
}

async function safeUnlinkUpload(storagePath: unknown): Promise<void> {
  await safeUnlinkPath(UPLOAD_ROOT_DIR, storagePath);
}

async function safeUnlinkTmp(tempFilename: unknown): Promise<void> {
  await safeUnlinkPath(UPLOAD_TMP_DIR, tempFilename);
}

function parseByteRange(
  rangeHeader: string | undefined,
  totalSize: number
): { start: number; end: number } | 'unsatisfiable' | null {
  if (!rangeHeader || totalSize <= 0) return null;
  const m = /^bytes=(\d*)-(\d*)$/i.exec(rangeHeader.trim());
  if (!m) return null;
  const [, rawStart, rawEnd] = m;
  if (!rawStart && !rawEnd) return null;
  if (!rawStart && rawEnd) {
    const suffixLen = Number(rawEnd);
    if (!Number.isInteger(suffixLen) || suffixLen <= 0) return 'unsatisfiable';
    const start = Math.max(0, totalSize - suffixLen);
    return { start, end: totalSize - 1 };
  }
  const start = Number(rawStart);
  const end = rawEnd ? Number(rawEnd) : totalSize - 1;
  if (
    !Number.isInteger(start) ||
    !Number.isInteger(end) ||
    start < 0 ||
    start >= totalSize ||
    end < start
  ) {
    return 'unsatisfiable';
  }
  return { start, end: Math.min(end, totalSize - 1) };
}

function streamWorkspaceFileResponse(
  req: express.Request,
  res: express.Response,
  row: Record<string, unknown>,
  wantInline: boolean
): void {
  const contentType = String(row.content_type ?? 'application/octet-stream');
  const filename = String(row.filename ?? 'file');
  const storagePath = typeof row.storage_path === 'string' && row.storage_path.trim() ? row.storage_path.trim() : null;

  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('Content-Type', wantInline ? contentType : 'application/octet-stream');
  res.setHeader('Content-Disposition', buildContentDisposition(filename, wantInline));

  if (storagePath) {
    const resolved = resolveSafeUploadPath(storagePath);
    if (!resolved || !fs.existsSync(resolved)) {
      res.status(404).type('text/plain').send('ファイルデータが見つかりません。');
      return;
    }
    const stat = fs.statSync(resolved);
    const totalSize = stat.size;
    res.setHeader('Accept-Ranges', 'bytes');

    const range = parseByteRange(req.headers.range, totalSize);
    if (range === 'unsatisfiable') {
      res.setHeader('Content-Range', `bytes */${totalSize}`);
      res.status(416).end();
      return;
    }
    if (range) {
      const chunkLen = range.end - range.start + 1;
      res.status(206);
      res.setHeader('Content-Range', `bytes ${range.start}-${range.end}/${totalSize}`);
      res.setHeader('Content-Length', String(chunkLen));
      const stream = fs.createReadStream(resolved, { start: range.start, end: range.end });
      stream.on('error', () => {
        if (!res.headersSent) res.status(500).end();
        else res.destroy();
      });
      res.on('close', () => stream.destroy());
      stream.pipe(res);
      return;
    }

    res.setHeader('Content-Length', String(totalSize));
    if (totalSize === 0) {
      res.status(200).end();
      return;
    }
    const stream = fs.createReadStream(resolved);
    stream.on('error', () => {
      if (!res.headersSent) res.status(500).end();
      else res.destroy();
    });
    res.on('close', () => stream.destroy());
    stream.pipe(res);
    return;
  }

  // Legacy base64 fallback for small files uploaded before disk storage
  const buf = Buffer.from(String(row.content_base64 ?? ''), 'base64');
  res.setHeader('Content-Length', String(buf.length));
  res.send(buf);
}

const INLINE_SAFE_MIME_PREFIXES = [
  'image/png',
  'image/jpeg',
  'image/jpg',
  'image/gif',
  'image/webp',
  'image/bmp',
  'application/pdf',
  'text/plain',
  'text/csv',
];

function isSafeInlineMime(mime: string): boolean {
  const clean = (mime || '').split(';')[0].trim().toLowerCase();
  if (clean === 'image/svg+xml' || clean === 'text/html' || clean === 'application/xhtml+xml') {
    return false;
  }
  return INLINE_SAFE_MIME_PREFIXES.some((p) => clean === p);
}

function getCaller(req: express.Request): AuthenticatedAdmin {
  return (req as express.Request & { adminUser: AuthenticatedAdmin }).adminUser;
}

function genShareToken(): string {
  return crypto.randomBytes(24).toString('base64url');
}

function hashSharePassword(password: string): string {
  const salt = crypto.randomBytes(16).toString('hex');
  const derived = crypto.scryptSync(password, salt, 32).toString('hex');
  return `${salt}:${derived}`;
}

function verifySharePassword(password: string, stored: string): boolean {
  const parts = stored.split(':');
  if (parts.length !== 2) return false;
  const [salt, hex] = parts;
  if (!salt || !hex) return false;
  try {
    const expected = Buffer.from(hex, 'hex');
    const actual = crypto.scryptSync(password, salt, 32);
    if (expected.length !== actual.length) return false;
    return crypto.timingSafeEqual(expected, actual);
  } catch {
    return false;
  }
}

function sanitizeFilename(raw: string): string {
  const base = raw
    .replace(/[\r\n\t\x00-\x1f]/g, '')
    .replace(/[/\\]+/g, '_')
    .trim();
  return (base || 'file').slice(0, 180);
}

function buildContentDisposition(filename: string, inline: boolean): string {
  const safe = sanitizeFilename(filename);
  const asciiFallback = safe.replace(/[^\x20-\x7e]/g, '_').replace(/["\\]/g, '_');
  const encoded = encodeURIComponent(safe);
  return `${inline ? 'inline' : 'attachment'}; filename="${asciiFallback}"; filename*=UTF-8''${encoded}`;
}

function applyRounding(value: number, rounding: TaxRounding): number {
  if (rounding === 'round') return Math.round(value);
  if (rounding === 'ceil') return Math.ceil(value);
  return Math.floor(value);
}

function computeInvoiceTotals(
  rawItems: unknown[],
  taxMode: TaxMode = 'exclusive',
  taxRounding: TaxRounding = 'floor'
): {
  items: Array<{
    id: string;
    description: string;
    quantity: number;
    unit: string;
    unitPrice: number;
    taxRate: 10 | 8 | 0;
  }>;
  subtotalAmount: number;
  tax8Amount: number;
  tax10Amount: number;
  totalAmount: number;
} {
  let sub8 = 0;
  let sub10 = 0;
  let sub0 = 0;
  const items = rawItems.slice(0, 300).map((raw, idx) => {
    const obj = raw && typeof raw === 'object' ? (raw as Record<string, unknown>) : {};
    const quantity = Number.isFinite(Number(obj.quantity)) ? Number(obj.quantity) : 0;
    const unitPrice = Number.isFinite(Number(obj.unitPrice))
      ? Math.round(Number(obj.unitPrice))
      : 0;
    const rawRate = Number(obj.taxRate);
    const taxRate: 10 | 8 | 0 = rawRate === 8 ? 8 : rawRate === 0 ? 0 : 10;
    const lineTotal = Math.round(quantity * unitPrice);
    if (taxRate === 8) sub8 += lineTotal;
    else if (taxRate === 10) sub10 += lineTotal;
    else sub0 += lineTotal;
    return {
      id: typeof obj.id === 'string' && obj.id.trim() ? obj.id.trim().slice(0, 64) : `row_${idx + 1}`,
      description: typeof obj.description === 'string' ? obj.description.slice(0, 300) : '',
      quantity,
      unit: typeof obj.unit === 'string' ? obj.unit.slice(0, 24) : '',
      unitPrice,
      taxRate,
    };
  });

  if (taxMode === 'inclusive') {
    const tax8Amount = applyRounding((sub8 * 8) / 108, taxRounding);
    const tax10Amount = applyRounding((sub10 * 10) / 110, taxRounding);
    const totalAmount = sub0 + sub8 + sub10;
    const subtotalAmount = totalAmount - tax8Amount - tax10Amount;
    return { items, subtotalAmount, tax8Amount, tax10Amount, totalAmount };
  }

  const subtotalAmount = sub0 + sub8 + sub10;
  const tax8Amount = applyRounding(sub8 * 0.08, taxRounding);
  const tax10Amount = applyRounding(sub10 * 0.1, taxRounding);
  const totalAmount = subtotalAmount + tax8Amount + tax10Amount;
  return { items, subtotalAmount, tax8Amount, tax10Amount, totalAmount };
}

function isSafeSealDataUrl(raw: unknown): string | null {
  if (typeof raw !== 'string') return null;
  const trimmed = raw.trim();
  if (!trimmed) return null;
  if (/^data:image\/(png|jpe?g|webp|gif);base64,[A-Za-z0-9+/=]+$/i.test(trimmed)) {
    return trimmed;
  }
  return null;
}

function mapUrlKindToResourceType(raw: string): ResourceType | null {
  const k = raw.trim().toLowerCase();
  if (k === 'doc' || k === 'docs' || k === 'documents' || k === 'document') return 'doc';
  if (k === 'invoice' || k === 'invoices') return 'invoice';
  if (k === 'file' || k === 'files') return 'file';
  if (k === 'folder' || k === 'folders') return 'folder';
  if (k === 'task' || k === 'tasks') return 'task';
  if (k === 'page' || k === 'pages') return 'page';
  return VALID_RESOURCE_TYPES.has(k as ResourceType) ? (k as ResourceType) : null;
}

export function registerWorkspaceSuiteRoutes(
  app: express.Express,
  deps: WorkspaceSuiteDeps
): void {
  const { getDb, requireAdmin, loadIssuerDefaults } = deps;
  const ensuredDbs = new WeakSet<DbAdapter>();

  async function tryAddColumn(db: DbAdapter, sql: string): Promise<void> {
    try {
      await db.execute(sql);
    } catch {
      // Column already exists
    }
  }

  async function ensureTables(db: DbAdapter): Promise<void> {
    if (ensuredDbs.has(db)) return;
    await db.execute(`
      CREATE TABLE IF NOT EXISTS workspace_documents (
        id TEXT PRIMARY KEY,
        owner_user_id TEXT NOT NULL,
        doc_type TEXT NOT NULL,
        title TEXT NOT NULL,
        content_json TEXT NOT NULL,
        is_starred INTEGER NOT NULL DEFAULT 0,
        folder_id TEXT,
        share_token TEXT,
        share_enabled INTEGER NOT NULL DEFAULT 0,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL
      )
    `);
    await db.execute(`
      CREATE TABLE IF NOT EXISTS workspace_invoices (
        id TEXT PRIMARY KEY,
        owner_user_id TEXT NOT NULL,
        invoice_type TEXT NOT NULL,
        doc_number TEXT NOT NULL,
        status TEXT NOT NULL DEFAULT 'draft',
        issue_date TEXT NOT NULL,
        due_date TEXT NOT NULL DEFAULT '',
        recipient_name TEXT NOT NULL DEFAULT '',
        recipient_address TEXT NOT NULL DEFAULT '',
        recipient_email TEXT NOT NULL DEFAULT '',
        subject TEXT NOT NULL DEFAULT '',
        items_json TEXT NOT NULL,
        notes TEXT NOT NULL DEFAULT '',
        bank_info TEXT NOT NULL DEFAULT '',
        issuer_name TEXT NOT NULL DEFAULT '',
        issuer_address TEXT NOT NULL DEFAULT '',
        issuer_phone TEXT NOT NULL DEFAULT '',
        issuer_reg_number TEXT NOT NULL DEFAULT '',
        seal_data_url TEXT,
        payment_method TEXT NOT NULL DEFAULT '',
        proviso TEXT NOT NULL DEFAULT '',
        tax_mode TEXT NOT NULL DEFAULT 'exclusive',
        tax_rounding TEXT NOT NULL DEFAULT 'floor',
        subtotal_amount INTEGER NOT NULL DEFAULT 0,
        tax_8_amount INTEGER NOT NULL DEFAULT 0,
        tax_10_amount INTEGER NOT NULL DEFAULT 0,
        total_amount INTEGER NOT NULL DEFAULT 0,
        share_token TEXT,
        share_enabled INTEGER NOT NULL DEFAULT 0,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL
      )
    `);
    await db.execute(`
      CREATE TABLE IF NOT EXISTS workspace_folders (
        id TEXT PRIMARY KEY,
        owner_user_id TEXT NOT NULL,
        name TEXT NOT NULL,
        parent_id TEXT,
        is_starred INTEGER NOT NULL DEFAULT 0,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL
      )
    `);
    await db.execute(`
      CREATE TABLE IF NOT EXISTS workspace_files (
        id TEXT PRIMARY KEY,
        owner_user_id TEXT NOT NULL,
        folder_id TEXT,
        filename TEXT NOT NULL,
        content_type TEXT NOT NULL,
        size_bytes BIGINT NOT NULL DEFAULT 0,
        content_base64 TEXT NOT NULL,
        is_starred INTEGER NOT NULL DEFAULT 0,
        memo TEXT NOT NULL DEFAULT '',
        share_token TEXT,
        share_enabled INTEGER NOT NULL DEFAULT 0,
        share_password_hash TEXT,
        share_expires_at TEXT,
        download_count INTEGER NOT NULL DEFAULT 0,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL
      )
    `);
    await db.execute(`
      CREATE TABLE IF NOT EXISTS workspace_collaborators (
        id TEXT PRIMARY KEY,
        resource_type TEXT NOT NULL,
        resource_id TEXT NOT NULL,
        user_id TEXT NOT NULL,
        role TEXT NOT NULL DEFAULT 'editor',
        invited_by_user_id TEXT,
        created_at TEXT NOT NULL,
        UNIQUE(resource_type, resource_id, user_id)
      )
    `);
    await db.execute(`
      CREATE TABLE IF NOT EXISTS workspace_tasks (
        id TEXT PRIMARY KEY,
        owner_user_id TEXT NOT NULL,
        assignee_user_id TEXT,
        title TEXT NOT NULL,
        description TEXT NOT NULL DEFAULT '',
        status TEXT NOT NULL DEFAULT 'todo',
        priority TEXT NOT NULL DEFAULT 'medium',
        due_date TEXT NOT NULL DEFAULT '',
        tags_json TEXT NOT NULL DEFAULT '[]',
        subtasks_json TEXT NOT NULL DEFAULT '[]',
        is_starred INTEGER NOT NULL DEFAULT 0,
        sort_order INTEGER NOT NULL DEFAULT 0,
        completed_at TEXT,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL
      )
    `);
    await db.execute(`
      CREATE TABLE IF NOT EXISTS workspace_pages (
        id TEXT PRIMARY KEY,
        owner_user_id TEXT NOT NULL,
        parent_id TEXT,
        title TEXT NOT NULL DEFAULT '無題のページ',
        cover_color TEXT NOT NULL DEFAULT '',
        blocks_json TEXT NOT NULL DEFAULT '[]',
        is_starred INTEGER NOT NULL DEFAULT 0,
        sort_order INTEGER NOT NULL DEFAULT 0,
        share_token TEXT,
        share_enabled INTEGER NOT NULL DEFAULT 0,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL
      )
    `);

    await db.execute(`
      CREATE TABLE IF NOT EXISTS workspace_upload_sessions (
        id TEXT PRIMARY KEY,
        owner_user_id TEXT NOT NULL,
        folder_id TEXT,
        filename TEXT NOT NULL,
        content_type TEXT NOT NULL,
        total_size_bytes BIGINT NOT NULL DEFAULT 0,
        chunk_size INTEGER NOT NULL,
        total_chunks INTEGER NOT NULL DEFAULT 0,
        uploaded_chunks_json TEXT NOT NULL DEFAULT '[]',
        temp_filename TEXT NOT NULL,
        status TEXT NOT NULL DEFAULT 'uploading',
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL
      )
    `);

    await db.execute(`
      CREATE TABLE IF NOT EXISTS workspace_hr_profiles (
        id TEXT PRIMARY KEY,
        owner_user_id TEXT NOT NULL,
        linked_user_id TEXT,
        employee_code TEXT NOT NULL DEFAULT '',
        full_name TEXT NOT NULL DEFAULT '',
        full_name_kana TEXT NOT NULL DEFAULT '',
        full_name_en TEXT NOT NULL DEFAULT '',
        avatar_url TEXT,
        department TEXT NOT NULL DEFAULT '',
        job_title TEXT NOT NULL DEFAULT '',
        employment_type TEXT NOT NULL DEFAULT 'full_time',
        status TEXT NOT NULL DEFAULT 'active',
        hire_date TEXT NOT NULL DEFAULT '',
        birth_date TEXT NOT NULL DEFAULT '',
        work_location TEXT NOT NULL DEFAULT '',
        manager_name TEXT NOT NULL DEFAULT '',
        email TEXT NOT NULL DEFAULT '',
        phone TEXT NOT NULL DEFAULT '',
        chat_handle TEXT NOT NULL DEFAULT '',
        emergency_contact TEXT NOT NULL DEFAULT '',
        bio TEXT NOT NULL DEFAULT '',
        skills_json TEXT NOT NULL DEFAULT '[]',
        certifications_json TEXT NOT NULL DEFAULT '[]',
        career_history_json TEXT NOT NULL DEFAULT '[]',
        private_hr_note TEXT NOT NULL DEFAULT '',
        is_starred INTEGER NOT NULL DEFAULT 0,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL
      )
    `);

    // Safe forward migrations for existing installations
    await tryAddColumn(db, "ALTER TABLE workspace_invoices ADD COLUMN tax_mode TEXT NOT NULL DEFAULT 'exclusive'");
    await tryAddColumn(db, "ALTER TABLE workspace_invoices ADD COLUMN tax_rounding TEXT NOT NULL DEFAULT 'floor'");
    await tryAddColumn(db, 'ALTER TABLE workspace_folders ADD COLUMN is_starred INTEGER NOT NULL DEFAULT 0');
    await tryAddColumn(db, "ALTER TABLE workspace_folders ADD COLUMN color TEXT NOT NULL DEFAULT ''");
    await tryAddColumn(db, 'ALTER TABLE workspace_folders ADD COLUMN deleted_at TEXT');
    await tryAddColumn(db, 'ALTER TABLE workspace_files ADD COLUMN is_starred INTEGER NOT NULL DEFAULT 0');
    await tryAddColumn(db, "ALTER TABLE workspace_files ADD COLUMN memo TEXT NOT NULL DEFAULT ''");
    await tryAddColumn(db, 'ALTER TABLE workspace_files ADD COLUMN deleted_at TEXT');
    await tryAddColumn(db, 'ALTER TABLE workspace_files ADD COLUMN storage_path TEXT');
    await tryAddColumn(db, "ALTER TABLE workspace_pages ADD COLUMN icon TEXT NOT NULL DEFAULT ''");
    await tryAddColumn(db, "ALTER TABLE workspace_pages ADD COLUMN cover_image TEXT NOT NULL DEFAULT ''");
    await tryAddColumn(db, 'ALTER TABLE workspace_pages ADD COLUMN cover_position INTEGER NOT NULL DEFAULT 50');
    await tryAddColumn(db, "ALTER TABLE workspace_pages ADD COLUMN settings_json TEXT NOT NULL DEFAULT '{}'");
    await tryAddColumn(db, 'ALTER TABLE workspace_upload_sessions ADD COLUMN received_bytes BIGINT NOT NULL DEFAULT 0');
    await tryAddColumn(db, "ALTER TABLE workspace_upload_sessions ADD COLUMN client_fingerprint TEXT NOT NULL DEFAULT ''");
    await tryAddColumn(db, 'ALTER TABLE workspace_upload_sessions ADD COLUMN expires_at TEXT');
    // Ensure 64-bit integer columns on existing PostgreSQL databases (>2GB uploads)
    await tryAddColumn(db, 'ALTER TABLE workspace_files ALTER COLUMN size_bytes TYPE BIGINT');
    await tryAddColumn(db, 'ALTER TABLE workspace_upload_sessions ALTER COLUMN total_size_bytes TYPE BIGINT');
    await tryAddColumn(db, 'ALTER TABLE workspace_upload_sessions ALTER COLUMN received_bytes TYPE BIGINT');
    await tryAddColumn(db, "ALTER TABLE workspace_hr_profiles ADD COLUMN full_name_en TEXT NOT NULL DEFAULT ''");

    ensureUploadDirs();
    ensuredDbs.add(db);
  }

  async function loadUserNameMap(db: DbAdapter): Promise<Map<string, string>> {
    try {
      const users = await db.queryAll<{ id: string; email: string; display_name: string }>(
        'SELECT id, email, display_name FROM admin_users'
      );
      return new Map(users.map((u) => [u.id, u.display_name || u.email]));
    } catch {
      return new Map();
    }
  }

  async function loadCollabCounts(db: DbAdapter, resourceType: ResourceType): Promise<Map<string, number>> {
    const rows = await db.queryAll<{ resource_id: string; cnt: number }>(
      'SELECT resource_id, COUNT(*) AS cnt FROM workspace_collaborators WHERE resource_type = ? GROUP BY resource_id',
      [resourceType]
    );
    return new Map(rows.map((r) => [String(r.resource_id), Number(r.cnt || 0)]));
  }

  async function getResourceOwner(
    db: DbAdapter,
    resourceType: ResourceType,
    resourceId: string
  ): Promise<{ ownerUserId: string; folderId?: string | null; title: string } | null> {
    if (resourceType === 'doc') {
      const r = await db.queryOne<{ owner_user_id: string; title: string }>(
        'SELECT owner_user_id, title FROM workspace_documents WHERE id = ? LIMIT 1',
        [resourceId]
      );
      return r ? { ownerUserId: r.owner_user_id, title: r.title } : null;
    }
    if (resourceType === 'invoice') {
      const r = await db.queryOne<{ owner_user_id: string; doc_number: string }>(
        'SELECT owner_user_id, doc_number FROM workspace_invoices WHERE id = ? LIMIT 1',
        [resourceId]
      );
      return r ? { ownerUserId: r.owner_user_id, title: r.doc_number } : null;
    }
    if (resourceType === 'file') {
      const r = await db.queryOne<{ owner_user_id: string; folder_id: string | null; filename: string }>(
        'SELECT owner_user_id, folder_id, filename FROM workspace_files WHERE id = ? LIMIT 1',
        [resourceId]
      );
      return r ? { ownerUserId: r.owner_user_id, folderId: r.folder_id, title: r.filename } : null;
    }
    if (resourceType === 'folder') {
      const r = await db.queryOne<{ owner_user_id: string; parent_id: string | null; name: string }>(
        'SELECT owner_user_id, parent_id, name FROM workspace_folders WHERE id = ? LIMIT 1',
        [resourceId]
      );
      return r ? { ownerUserId: r.owner_user_id, folderId: r.parent_id, title: r.name } : null;
    }
    if (resourceType === 'task') {
      const r = await db.queryOne<{ owner_user_id: string; title: string; assignee_user_id: string | null }>(
        'SELECT owner_user_id, title, assignee_user_id FROM workspace_tasks WHERE id = ? LIMIT 1',
        [resourceId]
      );
      return r ? { ownerUserId: r.owner_user_id, folderId: r.assignee_user_id, title: r.title } : null;
    }
    if (resourceType === 'page') {
      const r = await db.queryOne<{ owner_user_id: string; title: string }>(
        'SELECT owner_user_id, title FROM workspace_pages WHERE id = ? LIMIT 1',
        [resourceId]
      );
      return r ? { ownerUserId: r.owner_user_id, title: r.title } : null;
    }
    return null;
  }

  async function resolveAccess(
    db: DbAdapter,
    caller: AuthenticatedAdmin,
    resourceType: ResourceType,
    resourceId: string
  ): Promise<{ allowed: boolean; role: AccessRole | null; ownerUserId: string | null }> {
    const info = await getResourceOwner(db, resourceType, resourceId);
    if (!info) return { allowed: false, role: null, ownerUserId: null };
    if (info.ownerUserId === caller.id || caller.role === 'owner') {
      return { allowed: true, role: 'owner', ownerUserId: info.ownerUserId };
    }
    // Task assignees can edit their assigned task
    if (resourceType === 'task' && info.folderId && info.folderId === caller.id) {
      return { allowed: true, role: 'editor', ownerUserId: info.ownerUserId };
    }
    const direct = await db.queryOne<{ role: string }>(
      `SELECT role FROM workspace_collaborators
       WHERE resource_type = ? AND resource_id = ? AND user_id = ? LIMIT 1`,
      [resourceType, resourceId, caller.id]
    );
    if (direct) {
      return {
        allowed: true,
        role: direct.role === 'viewer' ? 'viewer' : 'editor',
        ownerUserId: info.ownerUserId,
      };
    }
    // Files inherit access from shared parent folders
    if (resourceType === 'file' && info.folderId) {
      let curFolder: string | null = info.folderId;
      const seen = new Set<string>();
      while (curFolder && !seen.has(curFolder)) {
        seen.add(curFolder);
        const fc = await db.queryOne<{ role: string }>(
          `SELECT role FROM workspace_collaborators
           WHERE resource_type = 'folder' AND resource_id = ? AND user_id = ? LIMIT 1`,
          [curFolder, caller.id]
        );
        if (fc) {
          return {
            allowed: true,
            role: fc.role === 'viewer' ? 'viewer' : 'editor',
            ownerUserId: info.ownerUserId,
          };
        }
        const pf: { parent_id: string | null } | undefined = await db.queryOne<{ parent_id: string | null }>(
          'SELECT parent_id FROM workspace_folders WHERE id = ? LIMIT 1',
          [curFolder]
        );
        curFolder = pf?.parent_id ?? null;
      }
    }
    return { allowed: false, role: null, ownerUserId: info.ownerUserId };
  }

  function mapDocRow(
    row: Record<string, unknown>,
    includeContent: boolean,
    meta?: { myAccess: AccessRole; ownerName?: string; sharedWithCount?: number }
  ) {
    const ownerUserId = String(row.owner_user_id ?? '');
    const base = {
      id: String(row.id),
      docType: (VALID_DOC_TYPES.has(String(row.doc_type) as DocType)
        ? String(row.doc_type)
        : 'doc') as DocType,
      title: String(row.title ?? '無題'),
      isStarred: Boolean(Number(row.is_starred)),
      shareToken: row.share_token ? String(row.share_token) : null,
      shareEnabled: Boolean(Number(row.share_enabled)),
      ownerUserId,
      ownerName: meta?.ownerName ?? '',
      myAccess: meta?.myAccess ?? 'owner',
      isSharedWithMe: meta ? meta.myAccess !== 'owner' : false,
      sharedWithCount: meta?.sharedWithCount ?? 0,
      createdAt: String(row.created_at),
      updatedAt: String(row.updated_at),
    };
    if (includeContent) {
      return { ...base, contentJson: String(row.content_json ?? '{}') };
    }
    return base;
  }

  function mapInvoiceRow(
    row: Record<string, unknown>,
    includeShare = true,
    meta?: { myAccess: AccessRole; ownerName?: string; sharedWithCount?: number }
  ) {
    let items: unknown[] = [];
    try {
      const parsed = JSON.parse(String(row.items_json ?? '[]'));
      if (Array.isArray(parsed)) items = parsed;
    } catch {
      items = [];
    }
    const base = {
      id: String(row.id),
      invoiceType: (String(row.invoice_type) === 'receipt' ? 'receipt' : 'invoice') as InvoiceType,
      docNumber: String(row.doc_number ?? ''),
      status: (VALID_INVOICE_STATUSES.has(String(row.status) as InvoiceStatus)
        ? String(row.status)
        : 'draft') as InvoiceStatus,
      issueDate: String(row.issue_date ?? ''),
      dueDate: String(row.due_date ?? ''),
      recipientName: String(row.recipient_name ?? ''),
      recipientAddress: String(row.recipient_address ?? ''),
      recipientEmail: String(row.recipient_email ?? ''),
      subject: String(row.subject ?? ''),
      items,
      notes: String(row.notes ?? ''),
      bankInfo: String(row.bank_info ?? ''),
      issuerName: String(row.issuer_name ?? ''),
      issuerAddress: String(row.issuer_address ?? ''),
      issuerPhone: String(row.issuer_phone ?? ''),
      issuerRegNumber: String(row.issuer_reg_number ?? ''),
      sealDataUrl: row.seal_data_url ? String(row.seal_data_url) : null,
      paymentMethod: String(row.payment_method ?? ''),
      proviso: String(row.proviso ?? ''),
      taxMode: (String(row.tax_mode) === 'inclusive' ? 'inclusive' : 'exclusive') as TaxMode,
      taxRounding: (['floor', 'round', 'ceil'].includes(String(row.tax_rounding))
        ? String(row.tax_rounding)
        : 'floor') as TaxRounding,
      subtotalAmount: Number(row.subtotal_amount ?? 0),
      tax8Amount: Number(row.tax_8_amount ?? 0),
      tax10Amount: Number(row.tax_10_amount ?? 0),
      totalAmount: Number(row.total_amount ?? 0),
      ownerUserId: String(row.owner_user_id ?? ''),
      ownerName: meta?.ownerName ?? '',
      myAccess: meta?.myAccess ?? 'owner',
      isSharedWithMe: meta ? meta.myAccess !== 'owner' : false,
      sharedWithCount: meta?.sharedWithCount ?? 0,
      createdAt: String(row.created_at),
      updatedAt: String(row.updated_at),
    };
    if (!includeShare) return base;
    return {
      ...base,
      shareToken: row.share_token ? String(row.share_token) : null,
      shareEnabled: Boolean(Number(row.share_enabled)),
    };
  }

  function mapFileRow(
    row: Record<string, unknown>,
    meta?: { myAccess: AccessRole; ownerName?: string; sharedWithCount?: number }
  ) {
    return {
      id: String(row.id),
      folderId: row.folder_id ? String(row.folder_id) : null,
      filename: String(row.filename ?? 'file'),
      contentType: String(row.content_type ?? 'application/octet-stream'),
      sizeBytes: Number(row.size_bytes ?? 0),
      isStarred: Boolean(Number(row.is_starred ?? 0)),
      memo: String(row.memo ?? ''),
      deletedAt: row.deleted_at ? String(row.deleted_at) : null,
      shareToken: row.share_token ? String(row.share_token) : null,
      shareEnabled: Boolean(Number(row.share_enabled)),
      hasSharePassword: Boolean(row.share_password_hash),
      shareExpiresAt: row.share_expires_at ? String(row.share_expires_at) : null,
      downloadCount: Number(row.download_count ?? 0),
      ownerUserId: String(row.owner_user_id ?? ''),
      ownerName: meta?.ownerName ?? '',
      myAccess: meta?.myAccess ?? 'owner',
      isSharedWithMe: meta ? meta.myAccess !== 'owner' : false,
      sharedWithCount: meta?.sharedWithCount ?? 0,
      createdAt: String(row.created_at),
      updatedAt: String(row.updated_at),
    };
  }

  function mapTaskRow(
    row: Record<string, unknown>,
    meta?: { myAccess: AccessRole; ownerName?: string; assigneeName?: string; sharedWithCount?: number }
  ) {
    let tags: string[] = [];
    let subtasks: Array<{ id: string; title: string; done: boolean }> = [];
    try {
      const p = JSON.parse(String(row.tags_json ?? '[]'));
      if (Array.isArray(p)) tags = p.filter((x): x is string => typeof x === 'string' && Boolean(x.trim())).slice(0, 20);
    } catch {
      tags = [];
    }
    try {
      const p = JSON.parse(String(row.subtasks_json ?? '[]'));
      if (Array.isArray(p)) {
        subtasks = p
          .filter((x) => x && typeof x === 'object')
          .slice(0, 100)
          .map((x: Record<string, unknown>, idx: number) => ({
            id: typeof x.id === 'string' && x.id.trim() ? x.id.trim().slice(0, 64) : `st_${idx + 1}`,
            title: typeof x.title === 'string' ? x.title.slice(0, 300) : '',
            done: Boolean(x.done),
          }));
      }
    } catch {
      subtasks = [];
    }
    const statusRaw = String(row.status ?? 'todo');
    const prioRaw = String(row.priority ?? 'medium');
    return {
      id: String(row.id),
      title: String(row.title ?? ''),
      description: String(row.description ?? ''),
      status: (VALID_TASK_STATUSES.has(statusRaw as TaskStatus) ? statusRaw : 'todo') as TaskStatus,
      priority: (VALID_TASK_PRIORITIES.has(prioRaw as TaskPriority) ? prioRaw : 'medium') as TaskPriority,
      dueDate: String(row.due_date ?? ''),
      assigneeUserId: row.assignee_user_id ? String(row.assignee_user_id) : null,
      assigneeName: meta?.assigneeName ?? '',
      tags,
      subtasks,
      isStarred: Boolean(Number(row.is_starred ?? 0)),
      sortOrder: Number(row.sort_order ?? 0),
      completedAt: row.completed_at ? String(row.completed_at) : null,
      ownerUserId: String(row.owner_user_id ?? ''),
      ownerName: meta?.ownerName ?? '',
      myAccess: meta?.myAccess ?? 'owner',
      isSharedWithMe: meta ? meta.myAccess !== 'owner' : false,
      sharedWithCount: meta?.sharedWithCount ?? 0,
      createdAt: String(row.created_at),
      updatedAt: String(row.updated_at),
    };
  }

  // ===================== TASK MANAGEMENT =====================

  app.get('/api/admin/workspace/tasks', requireAdmin, async (req, res) => {
    const db = await getDb();
    await ensureTables(db);
    const caller = getCaller(req);
    const [allTasks, userNames, collabCounts, myCollabs] = await Promise.all([
      db.queryAll<Record<string, unknown>>(
        'SELECT * FROM workspace_tasks ORDER BY sort_order ASC, updated_at DESC'
      ),
      loadUserNameMap(db),
      loadCollabCounts(db, 'task'),
      db.queryAll<{ resource_id: string; role: string }>(
        "SELECT resource_id, role FROM workspace_collaborators WHERE resource_type = 'task' AND user_id = ?",
        [caller.id]
      ),
    ]);
    const myCollabMap = new Map(
      myCollabs.map((c) => [String(c.resource_id), (c.role === 'viewer' ? 'viewer' : 'editor') as AccessRole])
    );

    const tasks = allTasks
      .filter((t) => {
        const oid = String(t.owner_user_id);
        const aid = t.assignee_user_id ? String(t.assignee_user_id) : null;
        return (
          oid === caller.id ||
          caller.role === 'owner' ||
          aid === caller.id ||
          myCollabMap.has(String(t.id))
        );
      })
      .map((t) => {
        const id = String(t.id);
        const oid = String(t.owner_user_id);
        const aid = t.assignee_user_id ? String(t.assignee_user_id) : null;
        const myAccess: AccessRole =
          oid === caller.id || caller.role === 'owner'
            ? 'owner'
            : aid === caller.id
              ? 'editor'
              : myCollabMap.get(id) || 'viewer';
        return mapTaskRow(t, {
          myAccess,
          ownerName: userNames.get(oid) || '',
          assigneeName: aid ? userNames.get(aid) || '' : '',
          sharedWithCount: collabCounts.get(id) || 0,
        });
      });

    res.json({ tasks });
  });

  app.post('/api/admin/workspace/tasks', requireAdmin, async (req, res) => {
    const db = await getDb();
    await ensureTables(db);
    const caller = getCaller(req);
    const body = req.body && typeof req.body === 'object' ? (req.body as Record<string, unknown>) : {};
    const title = typeof body.title === 'string' ? body.title.trim().slice(0, 240) : '';
    if (!title) {
      res.status(400).json({ error: 'タスク名を入力してください。' });
      return;
    }
    const status: TaskStatus = VALID_TASK_STATUSES.has(String(body.status) as TaskStatus)
      ? (String(body.status) as TaskStatus)
      : 'todo';
    const priority: TaskPriority = VALID_TASK_PRIORITIES.has(String(body.priority) as TaskPriority)
      ? (String(body.priority) as TaskPriority)
      : 'medium';
    const dueDate =
      typeof body.dueDate === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(body.dueDate)
        ? body.dueDate
        : '';
    const assigneeUserId =
      typeof body.assigneeUserId === 'string' && body.assigneeUserId.trim()
        ? body.assigneeUserId.trim()
        : null;
    const tags = Array.isArray(body.tags)
      ? body.tags.filter((x): x is string => typeof x === 'string' && Boolean(x.trim())).map((s) => s.trim().slice(0, 40)).slice(0, 20)
      : [];
    const subtasks = Array.isArray(body.subtasks)
      ? body.subtasks
          .filter((x): x is Record<string, unknown> => Boolean(x && typeof x === 'object'))
          .slice(0, 100)
          .map((x, idx) => ({
            id: typeof x.id === 'string' && x.id.trim() ? x.id.trim().slice(0, 64) : `st_${Date.now()}_${idx}`,
            title: typeof x.title === 'string' ? x.title.slice(0, 300) : '',
            done: Boolean(x.done),
          }))
      : [];
    const id = `wtask_${crypto.randomUUID()}`;
    const now = new Date().toISOString();
    const completedAt = status === 'done' ? now : null;
    await db.execute(
      `INSERT INTO workspace_tasks (
        id, owner_user_id, assignee_user_id, title, description, status, priority,
        due_date, tags_json, subtasks_json, is_starred, sort_order, completed_at, created_at, updated_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0, ?, ?, ?)`,
      [
        id,
        caller.id,
        assigneeUserId,
        title,
        typeof body.description === 'string' ? body.description.slice(0, 10000) : '',
        status,
        priority,
        dueDate,
        JSON.stringify(tags),
        JSON.stringify(subtasks),
        body.isStarred ? 1 : 0,
        completedAt,
        now,
        now,
      ]
    );
    const [created, userNames] = await Promise.all([
      db.queryOne<Record<string, unknown>>('SELECT * FROM workspace_tasks WHERE id = ?', [id]),
      loadUserNameMap(db),
    ]);
    res.status(201).json({
      task: mapTaskRow(created!, {
        myAccess: 'owner',
        ownerName: caller.displayName || caller.email,
        assigneeName: assigneeUserId ? userNames.get(assigneeUserId) || '' : '',
        sharedWithCount: 0,
      }),
    });
  });

  app.patch('/api/admin/workspace/tasks/:id', requireAdmin, async (req, res) => {
    const db = await getDb();
    await ensureTables(db);
    const caller = getCaller(req);
    const id = String(req.params.id);
    const access = await resolveAccess(db, caller, 'task', id);
    if (!access.allowed || !access.role) {
      res.status(404).json({ error: 'タスクが見つかりません。' });
      return;
    }
    if (access.role === 'viewer') {
      res.status(403).json({ error: '閲覧権限のみのため編集できません。' });
      return;
    }
    const existing = await db.queryOne<Record<string, unknown>>(
      'SELECT * FROM workspace_tasks WHERE id = ? LIMIT 1',
      [id]
    );
    if (!existing) {
      res.status(404).json({ error: 'タスクが見つかりません。' });
      return;
    }
    const body = req.body && typeof req.body === 'object' ? (req.body as Record<string, unknown>) : {};
    const title =
      typeof body.title === 'string' && body.title.trim()
        ? body.title.trim().slice(0, 240)
        : String(existing.title);
    const description =
      typeof body.description === 'string'
        ? body.description.slice(0, 10000)
        : String(existing.description ?? '');
    const status: TaskStatus = VALID_TASK_STATUSES.has(String(body.status) as TaskStatus)
      ? (String(body.status) as TaskStatus)
      : (String(existing.status) as TaskStatus);
    const priority: TaskPriority = VALID_TASK_PRIORITIES.has(String(body.priority) as TaskPriority)
      ? (String(body.priority) as TaskPriority)
      : (String(existing.priority) as TaskPriority);
    const dueDate =
      body.dueDate === '' || body.dueDate === null
        ? ''
        : typeof body.dueDate === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(body.dueDate)
          ? body.dueDate
          : String(existing.due_date ?? '');
    const assigneeUserId =
      body.assigneeUserId === null || body.assigneeUserId === ''
        ? null
        : typeof body.assigneeUserId === 'string'
          ? body.assigneeUserId.trim() || null
          : existing.assignee_user_id
            ? String(existing.assignee_user_id)
            : null;
    const tagsJson = Array.isArray(body.tags)
      ? JSON.stringify(
          body.tags
            .filter((x): x is string => typeof x === 'string' && Boolean(x.trim()))
            .map((s) => s.trim().slice(0, 40))
            .slice(0, 20)
        )
      : String(existing.tags_json ?? '[]');
    const subtasksJson = Array.isArray(body.subtasks)
      ? JSON.stringify(
          body.subtasks
            .filter((x): x is Record<string, unknown> => Boolean(x && typeof x === 'object'))
            .slice(0, 100)
            .map((x, idx) => ({
              id: typeof x.id === 'string' && x.id.trim() ? x.id.trim().slice(0, 64) : `st_${Date.now()}_${idx}`,
              title: typeof x.title === 'string' ? x.title.slice(0, 300) : '',
              done: Boolean(x.done),
            }))
        )
      : String(existing.subtasks_json ?? '[]');
    const isStarred =
      typeof body.isStarred === 'boolean' ? (body.isStarred ? 1 : 0) : Number(existing.is_starred ?? 0);
    const sortOrder =
      typeof body.sortOrder === 'number' && Number.isFinite(body.sortOrder)
        ? Math.round(body.sortOrder)
        : Number(existing.sort_order ?? 0);
    const now = new Date().toISOString();
    const wasDone = String(existing.status) === 'done';
    const completedAt =
      status === 'done'
        ? wasDone && existing.completed_at
          ? String(existing.completed_at)
          : now
        : null;

    await db.execute(
      `UPDATE workspace_tasks
       SET assignee_user_id = ?, title = ?, description = ?, status = ?, priority = ?,
           due_date = ?, tags_json = ?, subtasks_json = ?, is_starred = ?, sort_order = ?,
           completed_at = ?, updated_at = ?
       WHERE id = ?`,
      [
        assigneeUserId,
        title,
        description,
        status,
        priority,
        dueDate,
        tagsJson,
        subtasksJson,
        isStarred,
        sortOrder,
        completedAt,
        now,
        id,
      ]
    );
    const [updated, userNames, collabCounts] = await Promise.all([
      db.queryOne<Record<string, unknown>>('SELECT * FROM workspace_tasks WHERE id = ?', [id]),
      loadUserNameMap(db),
      loadCollabCounts(db, 'task'),
    ]);
    res.json({
      task: mapTaskRow(updated!, {
        myAccess: access.role,
        ownerName: userNames.get(String(updated!.owner_user_id)) || '',
        assigneeName: assigneeUserId ? userNames.get(assigneeUserId) || '' : '',
        sharedWithCount: collabCounts.get(id) || 0,
      }),
    });
  });

  app.delete('/api/admin/workspace/tasks/:id', requireAdmin, async (req, res) => {
    const db = await getDb();
    await ensureTables(db);
    const caller = getCaller(req);
    const id = String(req.params.id);
    const access = await resolveAccess(db, caller, 'task', id);
    if (!access.allowed || (access.role !== 'owner' && access.role !== 'editor')) {
      res.status(403).json({ error: '削除権限がありません。' });
      return;
    }
    await db.execute(
      "DELETE FROM workspace_collaborators WHERE resource_type = 'task' AND resource_id = ?",
      [id]
    );
    await db.execute('DELETE FROM workspace_tasks WHERE id = ?', [id]);
    res.json({ ok: true });
  });

  // ===================== PAGES (NOTION-STYLE WEB PAGES) =====================

  function sanitizeSafeImageUrl(raw: unknown): string {
    if (typeof raw !== 'string') return '';
    const trimmed = raw.trim();
    if (!trimmed) return '';
    if (/^https?:\/\//i.test(trimmed)) return trimmed.slice(0, 2000);
    if (/^data:image\/(png|jpe?g|webp|gif);base64,[A-Za-z0-9+/=]+$/i.test(trimmed)) {
      return trimmed.length <= 4_000_000 ? trimmed : '';
    }
    return '';
  }

  function sanitizeSafeHttpUrl(raw: unknown): string {
    if (typeof raw !== 'string') return '';
    const trimmed = raw.trim();
    if (!trimmed) return '';
    if (/^https?:\/\//i.test(trimmed)) return trimmed.slice(0, 2000);
    if (
      trimmed.startsWith('/api/public/shared/') ||
      trimmed.startsWith('/api/admin/workspace/files/')
    ) {
      return trimmed.slice(0, 2000);
    }
    return '';
  }

  function sanitizePageSettings(raw: unknown): {
    font: 'sans' | 'serif' | 'mono';
    width: 'standard' | 'wide' | 'full';
    smallText: boolean;
    locked: boolean;
    hideSiteHeader?: boolean;
    hideSiteFooter?: boolean;
    isWiki?: boolean;
    wikiCategory?: string;
    wikiTags?: string[];
    wikiPinned?: boolean;
    wikiStatus?: 'draft' | 'published' | 'archived';
    wikiVerifiedAt?: string;
  } {
    const obj = raw && typeof raw === 'object' ? (raw as Record<string, unknown>) : {};
    const font = obj.font === 'serif' || obj.font === 'mono' ? obj.font : 'sans';
    const width = obj.width === 'wide' || obj.width === 'full' ? obj.width : 'standard';
    const wikiTags = Array.isArray(obj.wikiTags)
      ? Array.from(
          new Set(
            obj.wikiTags
              .map((t) => String(t ?? '').trim().slice(0, 32))
              .filter(Boolean)
          )
        ).slice(0, 15)
      : [];
    const wikiStatus =
      obj.wikiStatus === 'draft' || obj.wikiStatus === 'archived' || obj.wikiStatus === 'published'
        ? obj.wikiStatus
        : 'published';
    const wikiVerifiedAt =
      typeof obj.wikiVerifiedAt === 'string' && /^\d{4}-\d{2}-\d{2}/.test(obj.wikiVerifiedAt)
        ? obj.wikiVerifiedAt.slice(0, 32)
        : '';
    return {
      font,
      width,
      smallText: Boolean(obj.smallText),
      locked: Boolean(obj.locked),
      hideSiteHeader: Boolean(obj.hideSiteHeader),
      hideSiteFooter: Boolean(obj.hideSiteFooter),
      isWiki: Boolean(obj.isWiki),
      wikiCategory: typeof obj.wikiCategory === 'string' ? obj.wikiCategory.trim().slice(0, 40) : '',
      wikiTags,
      wikiPinned: Boolean(obj.wikiPinned),
      wikiStatus,
      ...(wikiVerifiedAt ? { wikiVerifiedAt } : {}),
    };
  }

  function extractPlainTextFromBlocks(blocksJson: string): string {
    try {
      const parsed = JSON.parse(blocksJson || '[]');
      if (!Array.isArray(parsed)) return '';
      const chunks: string[] = [];
      for (const b of parsed) {
        if (!b || typeof b !== 'object') continue;
        const rec = b as Record<string, unknown>;
        if (typeof rec.text === 'string' && rec.text.trim()) chunks.push(rec.text.trim());
        if (typeof rec.rightText === 'string' && rec.rightText.trim()) chunks.push(rec.rightText.trim());
        if (typeof rec.description === 'string' && rec.description.trim()) chunks.push(rec.description.trim());
        if (typeof rec.body === 'string' && rec.type !== 'html' && rec.body.trim()) chunks.push(rec.body.trim());
        if (Array.isArray(rec.rows)) {
          for (const row of rec.rows) {
            if (Array.isArray(row)) {
              for (const cell of row) {
                const s = String(cell ?? '').trim();
                if (s) chunks.push(s);
              }
            }
          }
        }
      }
      return chunks.join(' ').replace(/\s+/g, ' ').trim();
    } catch {
      return '';
    }
  }

  const RESERVED_SHARE_SLUGS = new Set([
    'admin',
    'api',
    'shared',
    'new',
    'edit',
    'login',
    'logout',
    'settings',
    'wiki',
    'pages',
    'mail',
    'calendar',
    'files',
    'pdfs',
    'invoices',
    'tasks',
    'forms',
    'verify',
  ]);

  function sanitizeCustomShareSlug(raw: unknown): string | null {
    if (typeof raw !== 'string') return null;
    const cleaned = raw.trim().toLowerCase();
    if (!cleaned) return null;
    if (!/^[a-z0-9][a-z0-9_-]{2,63}$/.test(cleaned)) return null;
    if (RESERVED_SHARE_SLUGS.has(cleaned)) return null;
    return cleaned;
  }

  interface SanitizedPageBlock {
    id: string;
    type: string;
    text: string;
    checked?: boolean;
    url?: string;
    body?: string;
    open?: boolean;
    rightText?: string;
    description?: string;
    rows?: string[][];
    variant?: 'primary' | 'outline';
    align?: 'left' | 'center' | 'right';
    height?: number;
    fileMime?: string;
    fileSize?: number;
  }

  function sanitizePageBlocks(raw: unknown): SanitizedPageBlock[] {
    if (!Array.isArray(raw)) return [{ id: 'blk_1', type: 'paragraph', text: '' }];
    const items = raw
      .filter((x): x is Record<string, unknown> => Boolean(x && typeof x === 'object'))
      .slice(0, 600)
      .map((x, idx) => {
        const rawType = String(x.type ?? 'paragraph');
        const type = VALID_PAGE_BLOCK_TYPES.has(rawType) ? rawType : 'paragraph';
        const id =
          typeof x.id === 'string' && x.id.trim()
            ? x.id.trim().slice(0, 64)
            : `blk_${Date.now()}_${idx}`;
        const text = typeof x.text === 'string' ? x.text.slice(0, 20000) : '';
        const out: SanitizedPageBlock = { id, type, text };
        if (type === 'todo') out.checked = Boolean(x.checked);
        if (type === 'image') out.url = sanitizeSafeImageUrl(x.url);
        if (type === 'toggle') {
          out.body = typeof x.body === 'string' ? x.body.slice(0, 20000) : '';
          out.open = Boolean(x.open);
        }
        if (type === 'columns2') {
          out.rightText = typeof x.rightText === 'string' ? x.rightText.slice(0, 20000) : '';
        }
        if (type === 'bookmark' || type === 'file' || type === 'embed') {
          out.url = sanitizeSafeHttpUrl(x.url);
          out.description = typeof x.description === 'string' ? x.description.slice(0, 500) : '';
          if (x.height !== undefined && Number.isFinite(Number(x.height))) {
            out.height = Math.max(120, Math.min(1200, Math.round(Number(x.height))));
          }
          if (type === 'file') {
            if (typeof x.fileMime === 'string' && x.fileMime.trim()) {
              out.fileMime = x.fileMime.trim().slice(0, 120);
            }
            if (x.fileSize !== undefined && Number.isFinite(Number(x.fileSize))) {
              out.fileSize = Math.max(0, Math.round(Number(x.fileSize)));
            }
          }
        }
        if (type === 'html') {
          out.body = typeof x.body === 'string' ? x.body.slice(0, 100000) : '';
          out.height =
            x.height !== undefined && Number.isFinite(Number(x.height))
              ? Math.max(120, Math.min(1200, Math.round(Number(x.height))))
              : 320;
        }
        if (type === 'button') {
          out.url = sanitizeSafeHttpUrl(x.url);
          out.variant = x.variant === 'outline' ? 'outline' : 'primary';
          out.align = x.align === 'center' || x.align === 'right' ? x.align : 'left';
        }
        if (type === 'table' && Array.isArray(x.rows)) {
          out.rows = x.rows
            .slice(0, 40)
            .map((r) =>
              Array.isArray(r)
                ? r.slice(0, 12).map((cell) => String(cell ?? '').slice(0, 500))
                : []
            )
            .filter((r) => r.length > 0);
          if (out.rows.length === 0) {
            out.rows = [
              ['見出し1', '見出し2', '見出し3'],
              ['', '', ''],
            ];
          }
        }
        return out;
      });
    return items.length > 0 ? items : [{ id: 'blk_1', type: 'paragraph', text: '' }];
  }

  function mapPageRow(
    row: Record<string, unknown>,
    includeBlocks = true,
    meta?: { myAccess: AccessRole; ownerName?: string; sharedWithCount?: number }
  ) {
    let blocks: SanitizedPageBlock[] = [];
    if (includeBlocks) {
      try {
        blocks = sanitizePageBlocks(JSON.parse(String(row.blocks_json ?? '[]')));
      } catch {
        blocks = [{ id: 'blk_1', type: 'paragraph', text: '' }];
      }
    }
    let settings = sanitizePageSettings({});
    try {
      settings = sanitizePageSettings(JSON.parse(String(row.settings_json ?? '{}')));
    } catch {
      settings = sanitizePageSettings({});
    }
    const rawPos = Number(row.cover_position ?? 50);
    const coverPosition = Number.isFinite(rawPos) ? Math.max(0, Math.min(100, Math.round(rawPos))) : 50;
    return {
      id: String(row.id),
      parentId: row.parent_id ? String(row.parent_id) : null,
      title: String(row.title ?? '無題のページ'),
      icon: String(row.icon ?? '').slice(0, 16),
      coverColor: String(row.cover_color ?? ''),
      coverImage: String(row.cover_image ?? ''),
      coverPosition,
      settings,
      blocks,
      isStarred: Boolean(Number(row.is_starred ?? 0)),
      sortOrder: Number(row.sort_order ?? 0),
      shareToken: row.share_token ? String(row.share_token) : null,
      shareEnabled: Boolean(Number(row.share_enabled ?? 0)),
      ownerUserId: String(row.owner_user_id ?? ''),
      ownerName: meta?.ownerName ?? '',
      myAccess: meta?.myAccess ?? 'owner',
      isSharedWithMe: meta ? meta.myAccess !== 'owner' : false,
      sharedWithCount: meta?.sharedWithCount ?? 0,
      createdAt: String(row.created_at),
      updatedAt: String(row.updated_at),
    };
  }

  app.get('/api/admin/workspace/pages', requireAdmin, async (req, res) => {
    const db = await getDb();
    await ensureTables(db);
    const caller = getCaller(req);
    const [allRows, userNames, collabCounts, myCollabs] = await Promise.all([
      db.queryAll<Record<string, unknown>>(
        `SELECT id, owner_user_id, parent_id, title, icon, cover_color, cover_position, settings_json,
                is_starred, sort_order, share_token, share_enabled, created_at, updated_at
         FROM workspace_pages
         ORDER BY is_starred DESC, sort_order ASC, updated_at DESC`
      ),
      loadUserNameMap(db),
      loadCollabCounts(db, 'page'),
      db.queryAll<{ resource_id: string; role: string }>(
        "SELECT resource_id, role FROM workspace_collaborators WHERE resource_type = 'page' AND user_id = ?",
        [caller.id]
      ),
    ]);
    const myCollabMap = new Map(
      myCollabs.map((c) => [String(c.resource_id), (c.role === 'viewer' ? 'viewer' : 'editor') as AccessRole])
    );
    const pages = allRows
      .filter((r) => {
        const oid = String(r.owner_user_id);
        return oid === caller.id || caller.role === 'owner' || myCollabMap.has(String(r.id));
      })
      .map((r) => {
        const id = String(r.id);
        const oid = String(r.owner_user_id);
        const myAccess: AccessRole =
          oid === caller.id || caller.role === 'owner' ? 'owner' : myCollabMap.get(id) || 'viewer';
        return mapPageRow(r, false, {
          myAccess,
          ownerName: userNames.get(oid) || '',
          sharedWithCount: collabCounts.get(id) || 0,
        });
      });
    res.json({ pages });
  });

  // Internal Wiki listing (visible to all authenticated portal users)
  app.get('/api/admin/workspace/wiki', requireAdmin, async (req, res) => {
    const db = await getDb();
    await ensureTables(db);
    const caller = getCaller(req);
    const [allRows, userNames, collabCounts, myCollabs] = await Promise.all([
      db.queryAll<Record<string, unknown>>(
        `SELECT id, owner_user_id, parent_id, title, icon, cover_color, cover_position, settings_json,
                blocks_json, is_starred, sort_order, share_token, share_enabled, created_at, updated_at
         FROM workspace_pages
         ORDER BY updated_at DESC`
      ),
      loadUserNameMap(db),
      loadCollabCounts(db, 'page'),
      db.queryAll<{ resource_id: string; role: string }>(
        "SELECT resource_id, role FROM workspace_collaborators WHERE resource_type = 'page' AND user_id = ?",
        [caller.id]
      ),
    ]);
    const myCollabMap = new Map(
      myCollabs.map((c) => [String(c.resource_id), (c.role === 'viewer' ? 'viewer' : 'editor') as AccessRole])
    );
    const articles = allRows
      .map((r) => {
        const id = String(r.id);
        const oid = String(r.owner_user_id);
        let parsedSettings = sanitizePageSettings({});
        try {
          parsedSettings = sanitizePageSettings(JSON.parse(String(r.settings_json ?? '{}')));
        } catch {
          parsedSettings = sanitizePageSettings({});
        }
        if (!parsedSettings.isWiki) return null;
        const myAccess: AccessRole =
          oid === caller.id || caller.role === 'owner'
            ? 'owner'
            : myCollabMap.get(id) || 'viewer';
        const plainText = extractPlainTextFromBlocks(String(r.blocks_json ?? '[]'));
        const mapped = mapPageRow(r, false, {
          myAccess,
          ownerName: userNames.get(oid) || '',
          sharedWithCount: collabCounts.get(id) || 0,
        });
        return {
          ...mapped,
          excerpt: plainText.slice(0, 140),
          searchText: plainText.slice(0, 2000).toLowerCase(),
        };
      })
      .filter((x): x is NonNullable<typeof x> => Boolean(x))
      .sort((a, b) => {
        const pinA = a.settings.wikiPinned ? 1 : 0;
        const pinB = b.settings.wikiPinned ? 1 : 0;
        if (pinA !== pinB) return pinB - pinA;
        return b.updatedAt.localeCompare(a.updatedAt);
      });
    res.json({ articles });
  });

  app.get('/api/admin/workspace/pages/:id', requireAdmin, async (req, res) => {
    const db = await getDb();
    await ensureTables(db);
    const caller = getCaller(req);
    const id = String(req.params.id);
    const row = await db.queryOne<Record<string, unknown>>(
      'SELECT * FROM workspace_pages WHERE id = ? LIMIT 1',
      [id]
    );
    if (!row) {
      res.status(404).json({ error: 'ページが見つかりません。' });
      return;
    }
    let parsedSettings = sanitizePageSettings({});
    try {
      parsedSettings = sanitizePageSettings(JSON.parse(String(row.settings_json ?? '{}')));
    } catch {
      parsedSettings = sanitizePageSettings({});
    }
    const access = await resolveAccess(db, caller, 'page', id);
    const effectiveRole: AccessRole | null = access.allowed && access.role
      ? access.role
      : parsedSettings.isWiki
        ? 'viewer'
        : null;
    if (!effectiveRole) {
      res.status(404).json({ error: 'ページが見つかりません。' });
      return;
    }
    const [userNames, collabCounts] = await Promise.all([
      loadUserNameMap(db),
      loadCollabCounts(db, 'page'),
    ]);
    res.json({
      page: mapPageRow(row, true, {
        myAccess: effectiveRole,
        ownerName: userNames.get(String(row.owner_user_id)) || '',
        sharedWithCount: collabCounts.get(id) || 0,
      }),
    });
  });

  app.post('/api/admin/workspace/pages', requireAdmin, async (req, res) => {
    const db = await getDb();
    await ensureTables(db);
    const caller = getCaller(req);
    const body = req.body && typeof req.body === 'object' ? (req.body as Record<string, unknown>) : {};
    const title = (typeof body.title === 'string' && body.title.trim() ? body.title.trim() : '無題のページ').slice(0, 200);
    const icon = typeof body.icon === 'string' ? body.icon.trim().slice(0, 16) : '';
    const parentId =
      typeof body.parentId === 'string' && body.parentId.trim() ? body.parentId.trim() : null;
    const coverColor =
      typeof body.coverColor === 'string' &&
      (/^#[0-9a-fA-F]{6}$/.test(body.coverColor) || /^linear-gradient\([a-z0-9#(),.\s%-]+\)$/i.test(body.coverColor))
        ? body.coverColor.slice(0, 160)
        : '';
    const coverImage = sanitizeSafeImageUrl(body.coverImage);
    const coverPosition = Number.isFinite(Number(body.coverPosition))
      ? Math.max(0, Math.min(100, Math.round(Number(body.coverPosition))))
      : 50;
    const settings = sanitizePageSettings(body.settings);
    const blocks = sanitizePageBlocks(body.blocks);
    const id = `wpage_${crypto.randomUUID()}`;
    const now = new Date().toISOString();
    await db.execute(
      `INSERT INTO workspace_pages (
        id, owner_user_id, parent_id, title, icon, cover_color, cover_image, cover_position,
        settings_json, blocks_json, is_starred, sort_order, share_token, share_enabled, created_at, updated_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0, NULL, 0, ?, ?)`,
      [
        id,
        caller.id,
        parentId,
        title,
        icon,
        coverColor,
        coverImage,
        coverPosition,
        JSON.stringify(settings),
        JSON.stringify(blocks),
        body.isStarred ? 1 : 0,
        now,
        now,
      ]
    );
    const created = await db.queryOne<Record<string, unknown>>(
      'SELECT * FROM workspace_pages WHERE id = ? LIMIT 1',
      [id]
    );
    res.status(201).json({
      page: mapPageRow(created!, true, {
        myAccess: 'owner',
        ownerName: caller.displayName || caller.email,
        sharedWithCount: 0,
      }),
    });
  });

  app.put('/api/admin/workspace/pages/:id', requireAdmin, async (req, res) => {
    const db = await getDb();
    await ensureTables(db);
    const caller = getCaller(req);
    const id = String(req.params.id);
    const access = await resolveAccess(db, caller, 'page', id);
    if (!access.allowed || !access.role) {
      res.status(404).json({ error: 'ページが見つかりません。' });
      return;
    }
    if (access.role === 'viewer') {
      res.status(403).json({ error: '閲覧権限のみのため編集できません。' });
      return;
    }
    const existing = await db.queryOne<Record<string, unknown>>(
      'SELECT * FROM workspace_pages WHERE id = ? LIMIT 1',
      [id]
    );
    if (!existing) {
      res.status(404).json({ error: 'ページが見つかりません。' });
      return;
    }
    const body = req.body && typeof req.body === 'object' ? (req.body as Record<string, unknown>) : {};
    const title =
      typeof body.title === 'string'
        ? (body.title.trim() || '無題のページ').slice(0, 200)
        : String(existing.title);
    const icon =
      typeof body.icon === 'string' ? body.icon.trim().slice(0, 16) : String(existing.icon ?? '');
    const parentId =
      body.parentId === null
        ? null
        : typeof body.parentId === 'string'
          ? body.parentId === id
            ? null
            : body.parentId.trim() || null
          : existing.parent_id
            ? String(existing.parent_id)
            : null;
    const coverColor =
      typeof body.coverColor === 'string'
        ? /^#[0-9a-fA-F]{6}$/.test(body.coverColor) || /^linear-gradient\([a-z0-9#(),.\s%-]+\)$/i.test(body.coverColor)
          ? body.coverColor.slice(0, 160)
          : ''
        : String(existing.cover_color ?? '');
    const coverImage =
      typeof body.coverImage === 'string'
        ? sanitizeSafeImageUrl(body.coverImage)
        : String(existing.cover_image ?? '');
    const coverPosition =
      body.coverPosition !== undefined && Number.isFinite(Number(body.coverPosition))
        ? Math.max(0, Math.min(100, Math.round(Number(body.coverPosition))))
        : Number(existing.cover_position ?? 50);
    let prevSettings = sanitizePageSettings({});
    try {
      prevSettings = sanitizePageSettings(JSON.parse(String(existing.settings_json ?? '{}')));
    } catch {
      prevSettings = sanitizePageSettings({});
    }
    const nextSettings =
      body.settings && typeof body.settings === 'object'
        ? sanitizePageSettings({ ...prevSettings, ...(body.settings as Record<string, unknown>) })
        : prevSettings;
    const blocksJson = Array.isArray(body.blocks)
      ? JSON.stringify(sanitizePageBlocks(body.blocks))
      : String(existing.blocks_json ?? '[]');
    const isStarred =
      typeof body.isStarred === 'boolean' ? (body.isStarred ? 1 : 0) : Number(existing.is_starred ?? 0);
    const sortOrder =
      typeof body.sortOrder === 'number' && Number.isFinite(body.sortOrder)
        ? Math.round(body.sortOrder)
        : Number(existing.sort_order ?? 0);

    let shareToken = existing.share_token ? String(existing.share_token) : null;
    let shareEnabled = Number(existing.share_enabled ?? 0);
    if (access.role === 'owner') {
      if (typeof body.customShareToken === 'string') {
        const slug = sanitizeCustomShareSlug(body.customShareToken);
        if (!slug) {
          res.status(400).json({
            error: 'リンクURLは半角英小文字・数字・ハイフン・アンダースコア（3〜64文字、英数字開始）で入力してください。予約語は使用できません。',
          });
          return;
        }
        const [dupPage, dupInv, dupFile, dupDoc] = await Promise.all([
          db.queryOne<{ id: string }>(
            'SELECT id FROM workspace_pages WHERE share_token = ? AND id != ? LIMIT 1',
            [slug, id]
          ),
          db.queryOne<{ id: string }>(
            'SELECT id FROM workspace_invoices WHERE share_token = ? LIMIT 1',
            [slug]
          ),
          db.queryOne<{ id: string }>(
            'SELECT id FROM workspace_files WHERE share_token = ? LIMIT 1',
            [slug]
          ),
          db.queryOne<{ id: string }>(
            'SELECT id FROM workspace_documents WHERE share_token = ? LIMIT 1',
            [slug]
          ),
        ]);
        if (dupPage || dupInv || dupFile || dupDoc) {
          res.status(409).json({
            error: 'このリンクURLは既に使用されています。別の文字列を入力してください。',
          });
          return;
        }
        shareToken = slug;
      }
      if (typeof body.shareEnabled === 'boolean') {
        shareEnabled = body.shareEnabled ? 1 : 0;
        if (body.shareEnabled && !shareToken) shareToken = genShareToken();
      }
      if (body.regenerateShareToken === true) shareToken = genShareToken();
    }
    const now = new Date().toISOString();
    await db.execute(
      `UPDATE workspace_pages
       SET parent_id = ?, title = ?, icon = ?, cover_color = ?, cover_image = ?, cover_position = ?,
           settings_json = ?, blocks_json = ?, is_starred = ?, sort_order = ?, share_token = ?,
           share_enabled = ?, updated_at = ?
       WHERE id = ?`,
      [
        parentId,
        title,
        icon,
        coverColor,
        coverImage,
        coverPosition,
        JSON.stringify(nextSettings),
        blocksJson,
        isStarred,
        sortOrder,
        shareToken,
        shareEnabled,
        now,
        id,
      ]
    );
    const [updated, userNames, collabCounts] = await Promise.all([
      db.queryOne<Record<string, unknown>>('SELECT * FROM workspace_pages WHERE id = ? LIMIT 1', [id]),
      loadUserNameMap(db),
      loadCollabCounts(db, 'page'),
    ]);
    res.json({
      page: mapPageRow(updated!, true, {
        myAccess: access.role,
        ownerName: userNames.get(String(updated!.owner_user_id)) || '',
        sharedWithCount: collabCounts.get(id) || 0,
      }),
    });
  });

  app.delete('/api/admin/workspace/pages/:id', requireAdmin, async (req, res) => {
    const db = await getDb();
    await ensureTables(db);
    const caller = getCaller(req);
    const id = String(req.params.id);
    const access = await resolveAccess(db, caller, 'page', id);
    if (!access.allowed || access.role !== 'owner') {
      res.status(403).json({ error: '削除権限がありません。' });
      return;
    }
    // Promote child pages to root so they aren't orphaned
    await db.execute('UPDATE workspace_pages SET parent_id = NULL WHERE parent_id = ?', [id]);
    await db.execute(
      "DELETE FROM workspace_collaborators WHERE resource_type = 'page' AND resource_id = ?",
      [id]
    );
    await db.execute('DELETE FROM workspace_pages WHERE id = ?', [id]);
    res.json({ ok: true });
  });

  // ===================== PORTAL COLLABORATORS (INTERNAL SHARING) =====================

  app.get('/api/admin/workspace/portal-users', requireAdmin, async (_req, res) => {
    const db = await getDb();
    await ensureTables(db);
    const rows = await db.queryAll<{
      id: string;
      email: string;
      display_name: string;
      avatar_url: string | null;
      role: string;
    }>('SELECT id, email, display_name, avatar_url, role FROM admin_users WHERE is_active = 1 ORDER BY email ASC');
    res.json({
      users: rows.map((u) => ({
        id: u.id,
        email: u.email,
        displayName: u.display_name || u.email,
        avatarUrl: u.avatar_url ?? null,
        role: u.role === 'owner' ? 'owner' : 'admin',
      })),
    });
  });

  app.get('/api/admin/workspace/:kind/:id/collaborators', requireAdmin, async (req, res) => {
    const db = await getDb();
    await ensureTables(db);
    const caller = getCaller(req);
    const resourceType = mapUrlKindToResourceType(String(req.params.kind ?? ''));
    const resourceId = String(req.params.id ?? '');
    if (!resourceType) {
      res.status(400).json({ error: '不正なリソース種別です。' });
      return;
    }
    const access = await resolveAccess(db, caller, resourceType, resourceId);
    if (!access.allowed) {
      res.status(403).json({ error: 'この項目の共有情報にアクセスする権限がありません。' });
      return;
    }
    const collabRows = await db.queryAll<{
      id: string;
      resource_type: string;
      resource_id: string;
      user_id: string;
      role: string;
      created_at: string;
      email: string;
      display_name: string;
      avatar_url: string | null;
    }>(
      `SELECT wc.id, wc.resource_type, wc.resource_id, wc.user_id, wc.role, wc.created_at,
              u.email, u.display_name, u.avatar_url
       FROM workspace_collaborators wc
       INNER JOIN admin_users u ON u.id = wc.user_id
       WHERE wc.resource_type = ? AND wc.resource_id = ?
       ORDER BY wc.created_at ASC`,
      [resourceType, resourceId]
    );
    const availableRows = await db.queryAll<{
      id: string;
      email: string;
      display_name: string;
      avatar_url: string | null;
      role: string;
    }>('SELECT id, email, display_name, avatar_url, role FROM admin_users WHERE is_active = 1 ORDER BY email ASC');

    res.json({
      collaborators: collabRows.map((c) => ({
        id: c.id,
        resourceType: c.resource_type as ResourceType,
        resourceId: c.resource_id,
        userId: c.user_id,
        email: c.email,
        displayName: c.display_name || c.email,
        avatarUrl: c.avatar_url ?? null,
        role: c.role === 'viewer' ? 'viewer' : 'editor',
        createdAt: c.created_at,
      })),
      canManage: access.role === 'owner',
      ownerUserId: access.ownerUserId,
      availableUsers: availableRows.map((u) => ({
        id: u.id,
        email: u.email,
        displayName: u.display_name || u.email,
        avatarUrl: u.avatar_url ?? null,
        role: u.role === 'owner' ? 'owner' : 'admin',
      })),
    });
  });

  app.post('/api/admin/workspace/:kind/:id/collaborators', requireAdmin, async (req, res) => {
    const db = await getDb();
    await ensureTables(db);
    const caller = getCaller(req);
    const resourceType = mapUrlKindToResourceType(String(req.params.kind ?? ''));
    const resourceId = String(req.params.id ?? '');
    if (!resourceType) {
      res.status(400).json({ error: '不正なリソース種別です。' });
      return;
    }
    const access = await resolveAccess(db, caller, resourceType, resourceId);
    if (!access.allowed || access.role !== 'owner') {
      res.status(403).json({ error: '共有メンバーを追加する権限がありません。' });
      return;
    }
    const body = req.body && typeof req.body === 'object' ? (req.body as Record<string, unknown>) : {};
    const targetUserId = typeof body.userId === 'string' ? body.userId.trim() : '';
    const role: 'editor' | 'viewer' = body.role === 'viewer' ? 'viewer' : 'editor';
    if (!targetUserId) {
      res.status(400).json({ error: '共有先ユーザーを選択してください。' });
      return;
    }
    const targetUser = await db.queryOne<{
      id: string;
      email: string;
      display_name: string;
      avatar_url: string | null;
    }>('SELECT id, email, display_name, avatar_url FROM admin_users WHERE id = ? AND is_active = 1 LIMIT 1', [
      targetUserId,
    ]);
    if (!targetUser) {
      res.status(404).json({ error: '指定されたユーザーが見つかりません。' });
      return;
    }
    const existing = await db.queryOne<{ id: string }>(
      'SELECT id FROM workspace_collaborators WHERE resource_type = ? AND resource_id = ? AND user_id = ? LIMIT 1',
      [resourceType, resourceId, targetUserId]
    );
    const now = new Date().toISOString();
    let rowId: string;
    if (existing) {
      rowId = existing.id;
      await db.execute(
        'UPDATE workspace_collaborators SET role = ? WHERE id = ?',
        [role, existing.id]
      );
    } else {
      rowId = `wcol_${crypto.randomUUID()}`;
      await db.execute(
        `INSERT INTO workspace_collaborators (id, resource_type, resource_id, user_id, role, invited_by_user_id, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?)`,
        [rowId, resourceType, resourceId, targetUserId, role, caller.id, now]
      );
    }
    res.status(201).json({
      collaborator: {
        id: rowId,
        resourceType,
        resourceId,
        userId: targetUser.id,
        email: targetUser.email,
        displayName: targetUser.display_name || targetUser.email,
        avatarUrl: targetUser.avatar_url ?? null,
        role,
        createdAt: now,
      },
    });
  });

  app.patch('/api/admin/workspace/:kind/:id/collaborators/:userId', requireAdmin, async (req, res) => {
    const db = await getDb();
    await ensureTables(db);
    const caller = getCaller(req);
    const resourceType = mapUrlKindToResourceType(String(req.params.kind ?? ''));
    const resourceId = String(req.params.id ?? '');
    const targetUserId = String(req.params.userId ?? '');
    if (!resourceType) {
      res.status(400).json({ error: '不正なリソース種別です。' });
      return;
    }
    const access = await resolveAccess(db, caller, resourceType, resourceId);
    if (!access.allowed || access.role !== 'owner') {
      res.status(403).json({ error: '権限を変更する権限がありません。' });
      return;
    }
    const body = req.body && typeof req.body === 'object' ? (req.body as Record<string, unknown>) : {};
    const role: 'editor' | 'viewer' = body.role === 'viewer' ? 'viewer' : 'editor';
    await db.execute(
      'UPDATE workspace_collaborators SET role = ? WHERE resource_type = ? AND resource_id = ? AND user_id = ?',
      [role, resourceType, resourceId, targetUserId]
    );
    res.json({ ok: true, role });
  });

  app.delete('/api/admin/workspace/:kind/:id/collaborators/:userId', requireAdmin, async (req, res) => {
    const db = await getDb();
    await ensureTables(db);
    const caller = getCaller(req);
    const resourceType = mapUrlKindToResourceType(String(req.params.kind ?? ''));
    const resourceId = String(req.params.id ?? '');
    const targetUserId = String(req.params.userId ?? '');
    if (!resourceType) {
      res.status(400).json({ error: '不正なリソース種別です。' });
      return;
    }
    const access = await resolveAccess(db, caller, resourceType, resourceId);
    if (!access.allowed || (access.role !== 'owner' && caller.id !== targetUserId)) {
      res.status(403).json({ error: '共有を解除する権限がありません。' });
      return;
    }
    await db.execute(
      'DELETE FROM workspace_collaborators WHERE resource_type = ? AND resource_id = ? AND user_id = ?',
      [resourceType, resourceId, targetUserId]
    );
    res.json({ ok: true });
  });

  // ===================== DOCS / SHEETS / SLIDES =====================

  app.get('/api/admin/workspace/documents', requireAdmin, async (req, res) => {
    const db = await getDb();
    await ensureTables(db);
    const caller = getCaller(req);
    const rawType = String(req.query.type ?? '');
    const [userNames, collabCounts, myCollabs] = await Promise.all([
      loadUserNameMap(db),
      loadCollabCounts(db, 'doc'),
      db.queryAll<{ resource_id: string; role: string }>(
        "SELECT resource_id, role FROM workspace_collaborators WHERE resource_type = 'doc' AND user_id = ?",
        [caller.id]
      ),
    ]);
    const myCollabMap = new Map(
      myCollabs.map((c) => [String(c.resource_id), (c.role === 'viewer' ? 'viewer' : 'editor') as AccessRole])
    );

    const rows = VALID_DOC_TYPES.has(rawType as DocType)
      ? await db.queryAll<Record<string, unknown>>(
          `SELECT id, owner_user_id, doc_type, title, is_starred, share_token, share_enabled, created_at, updated_at
           FROM workspace_documents
           WHERE doc_type = ?
           ORDER BY is_starred DESC, updated_at DESC`,
          [rawType]
        )
      : await db.queryAll<Record<string, unknown>>(
          `SELECT id, owner_user_id, doc_type, title, is_starred, share_token, share_enabled, created_at, updated_at
           FROM workspace_documents
           ORDER BY is_starred DESC, updated_at DESC`
        );

    const accessible = rows
      .filter((r) => {
        const oid = String(r.owner_user_id);
        return oid === caller.id || caller.role === 'owner' || myCollabMap.has(String(r.id));
      })
      .map((r) => {
        const id = String(r.id);
        const oid = String(r.owner_user_id);
        const myAccess: AccessRole =
          oid === caller.id || caller.role === 'owner' ? 'owner' : myCollabMap.get(id) || 'viewer';
        return mapDocRow(r, false, {
          myAccess,
          ownerName: userNames.get(oid) || '',
          sharedWithCount: collabCounts.get(id) || 0,
        });
      });

    res.json({ documents: accessible });
  });

  app.get('/api/admin/workspace/documents/:id', requireAdmin, async (req, res) => {
    const db = await getDb();
    await ensureTables(db);
    const caller = getCaller(req);
    const id = String(req.params.id);
    const access = await resolveAccess(db, caller, 'doc', id);
    if (!access.allowed || !access.role) {
      res.status(404).json({ error: 'ドキュメントが見つかりません。' });
      return;
    }
    const row = await db.queryOne<Record<string, unknown>>(
      'SELECT * FROM workspace_documents WHERE id = ? LIMIT 1',
      [id]
    );
    if (!row) {
      res.status(404).json({ error: 'ドキュメントが見つかりません。' });
      return;
    }
    const [userNames, collabCounts] = await Promise.all([loadUserNameMap(db), loadCollabCounts(db, 'doc')]);
    res.json({
      document: mapDocRow(row, true, {
        myAccess: access.role,
        ownerName: userNames.get(String(row.owner_user_id)) || '',
        sharedWithCount: collabCounts.get(id) || 0,
      }),
    });
  });

  app.post('/api/admin/workspace/documents', requireAdmin, async (req, res) => {
    const db = await getDb();
    await ensureTables(db);
    const caller = getCaller(req);
    const body = req.body && typeof req.body === 'object' ? (req.body as Record<string, unknown>) : {};
    const docType = String(body.docType ?? 'doc') as DocType;
    if (!VALID_DOC_TYPES.has(docType)) {
      res.status(400).json({ error: '不正なドキュメント種別です。' });
      return;
    }
    const title = (typeof body.title === 'string' && body.title.trim() ? body.title.trim() : '無題').slice(0, 200);
    const contentJson =
      typeof body.contentJson === 'string' && body.contentJson.length < 15_000_000
        ? body.contentJson
        : '{}';
    const id = `wdoc_${crypto.randomUUID()}`;
    const now = new Date().toISOString();
    await db.execute(
      `INSERT INTO workspace_documents (
        id, owner_user_id, doc_type, title, content_json, is_starred, share_token, share_enabled, created_at, updated_at
      ) VALUES (?, ?, ?, ?, ?, 0, NULL, 0, ?, ?)`,
      [id, caller.id, docType, title, contentJson, now, now]
    );
    const created = await db.queryOne<Record<string, unknown>>(
      'SELECT * FROM workspace_documents WHERE id = ?',
      [id]
    );
    res.status(201).json({
      document: mapDocRow(created!, true, {
        myAccess: 'owner',
        ownerName: caller.displayName || caller.email,
        sharedWithCount: 0,
      }),
    });
  });

  app.put('/api/admin/workspace/documents/:id', requireAdmin, async (req, res) => {
    const db = await getDb();
    await ensureTables(db);
    const caller = getCaller(req);
    const id = String(req.params.id);
    const access = await resolveAccess(db, caller, 'doc', id);
    if (!access.allowed || !access.role) {
      res.status(404).json({ error: 'ドキュメントが見つかりません。' });
      return;
    }
    if (access.role === 'viewer') {
      res.status(403).json({ error: '閲覧権限のみのため編集できません。' });
      return;
    }
    const existing = await db.queryOne<Record<string, unknown>>(
      'SELECT * FROM workspace_documents WHERE id = ? LIMIT 1',
      [id]
    );
    if (!existing) {
      res.status(404).json({ error: 'ドキュメントが見つかりません。' });
      return;
    }
    const body = req.body && typeof req.body === 'object' ? (req.body as Record<string, unknown>) : {};
    const title =
      typeof body.title === 'string' && body.title.trim()
        ? body.title.trim().slice(0, 200)
        : String(existing.title);
    const contentJson =
      typeof body.contentJson === 'string'
        ? body.contentJson.slice(0, 15_000_000)
        : String(existing.content_json);
    const isStarred =
      typeof body.isStarred === 'boolean' ? (body.isStarred ? 1 : 0) : Number(existing.is_starred);
    let shareToken = existing.share_token ? String(existing.share_token) : null;
    let shareEnabled = Number(existing.share_enabled);
    if (access.role === 'owner') {
      if (typeof body.shareEnabled === 'boolean') {
        shareEnabled = body.shareEnabled ? 1 : 0;
        if (body.shareEnabled && !shareToken) shareToken = genShareToken();
      }
      if (body.regenerateShareToken === true) shareToken = genShareToken();
    }
    const now = new Date().toISOString();
    await db.execute(
      `UPDATE workspace_documents
       SET title = ?, content_json = ?, is_starred = ?, share_token = ?, share_enabled = ?, updated_at = ?
       WHERE id = ?`,
      [title, contentJson, isStarred, shareToken, shareEnabled, now, id]
    );
    const [updated, userNames, collabCounts] = await Promise.all([
      db.queryOne<Record<string, unknown>>('SELECT * FROM workspace_documents WHERE id = ?', [id]),
      loadUserNameMap(db),
      loadCollabCounts(db, 'doc'),
    ]);
    res.json({
      document: mapDocRow(updated!, true, {
        myAccess: access.role,
        ownerName: userNames.get(String(updated!.owner_user_id)) || '',
        sharedWithCount: collabCounts.get(id) || 0,
      }),
    });
  });

  app.delete('/api/admin/workspace/documents/:id', requireAdmin, async (req, res) => {
    const db = await getDb();
    await ensureTables(db);
    const caller = getCaller(req);
    const id = String(req.params.id);
    const access = await resolveAccess(db, caller, 'doc', id);
    if (!access.allowed || access.role !== 'owner') {
      res.status(403).json({ error: '削除権限がありません。' });
      return;
    }
    await db.execute(
      "DELETE FROM workspace_collaborators WHERE resource_type = 'doc' AND resource_id = ?",
      [id]
    );
    await db.execute('DELETE FROM workspace_documents WHERE id = ?', [id]);
    res.json({ ok: true });
  });

  // ===================== INVOICES & RECEIPTS =====================

  app.get('/api/admin/workspace/invoices/defaults', requireAdmin, async (_req, res) => {
    const db = await getDb();
    await ensureTables(db);
    const issuer = await loadIssuerDefaults(db);
    res.json({ issuer });
  });

  app.get('/api/admin/workspace/invoices', requireAdmin, async (req, res) => {
    const db = await getDb();
    await ensureTables(db);
    const caller = getCaller(req);
    const rawType = String(req.query.type ?? '');
    const [userNames, collabCounts, myCollabs] = await Promise.all([
      loadUserNameMap(db),
      loadCollabCounts(db, 'invoice'),
      db.queryAll<{ resource_id: string; role: string }>(
        "SELECT resource_id, role FROM workspace_collaborators WHERE resource_type = 'invoice' AND user_id = ?",
        [caller.id]
      ),
    ]);
    const myCollabMap = new Map(
      myCollabs.map((c) => [String(c.resource_id), (c.role === 'viewer' ? 'viewer' : 'editor') as AccessRole])
    );

    const rows = VALID_INVOICE_TYPES.has(rawType as InvoiceType)
      ? await db.queryAll<Record<string, unknown>>(
          'SELECT * FROM workspace_invoices WHERE invoice_type = ? ORDER BY issue_date DESC, created_at DESC',
          [rawType]
        )
      : await db.queryAll<Record<string, unknown>>(
          'SELECT * FROM workspace_invoices ORDER BY issue_date DESC, created_at DESC'
        );

    const accessible = rows
      .filter((r) => {
        const oid = String(r.owner_user_id);
        return oid === caller.id || caller.role === 'owner' || myCollabMap.has(String(r.id));
      })
      .map((r) => {
        const id = String(r.id);
        const oid = String(r.owner_user_id);
        const myAccess: AccessRole =
          oid === caller.id || caller.role === 'owner' ? 'owner' : myCollabMap.get(id) || 'viewer';
        return mapInvoiceRow(r, true, {
          myAccess,
          ownerName: userNames.get(oid) || '',
          sharedWithCount: collabCounts.get(id) || 0,
        });
      });

    res.json({ invoices: accessible });
  });

  app.post('/api/admin/workspace/invoices', requireAdmin, async (req, res) => {
    const db = await getDb();
    await ensureTables(db);
    const caller = getCaller(req);
    const body = req.body && typeof req.body === 'object' ? (req.body as Record<string, unknown>) : {};
    const invoiceType: InvoiceType = body.invoiceType === 'receipt' ? 'receipt' : 'invoice';
    const year = new Date().getFullYear();
    const prefix = invoiceType === 'receipt' ? 'RCP' : 'INV';
    const countRow = await db.queryOne<{ cnt: number }>(
      'SELECT COUNT(*) AS cnt FROM workspace_invoices WHERE owner_user_id = ? AND invoice_type = ?',
      [caller.id, invoiceType]
    );
    const nextSeq = Number(countRow?.cnt ?? 0) + 1;
    const docNumber =
      typeof body.docNumber === 'string' && body.docNumber.trim()
        ? body.docNumber.trim().slice(0, 60)
        : `${prefix}-${year}-${String(nextSeq).padStart(4, '0')}`;
    const status: InvoiceStatus = VALID_INVOICE_STATUSES.has(String(body.status) as InvoiceStatus)
      ? (String(body.status) as InvoiceStatus)
      : invoiceType === 'receipt'
        ? 'issued'
        : 'draft';
    const issueDate =
      typeof body.issueDate === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(body.issueDate)
        ? body.issueDate
        : new Date().toISOString().slice(0, 10);
    const dueDate =
      typeof body.dueDate === 'string' && (/^\d{4}-\d{2}-\d{2}$/.test(body.dueDate) || body.dueDate === '')
        ? body.dueDate
        : '';
    const taxMode: TaxMode = body.taxMode === 'inclusive' ? 'inclusive' : 'exclusive';
    const taxRounding: TaxRounding = ['floor', 'round', 'ceil'].includes(String(body.taxRounding))
      ? (String(body.taxRounding) as TaxRounding)
      : 'floor';
    const totals = computeInvoiceTotals(Array.isArray(body.items) ? body.items : [], taxMode, taxRounding);
    const issuerDefaults = await loadIssuerDefaults(db);

    const id = `winv_${crypto.randomUUID()}`;
    const now = new Date().toISOString();
    await db.execute(
      `INSERT INTO workspace_invoices (
        id, owner_user_id, invoice_type, doc_number, status, issue_date, due_date,
        recipient_name, recipient_address, recipient_email, subject, items_json,
        notes, bank_info, issuer_name, issuer_address, issuer_phone, issuer_reg_number,
        seal_data_url, payment_method, proviso, tax_mode, tax_rounding,
        subtotal_amount, tax_8_amount, tax_10_amount, total_amount,
        share_token, share_enabled, created_at, updated_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, NULL, 0, ?, ?)`,
      [
        id,
        caller.id,
        invoiceType,
        docNumber,
        status,
        issueDate,
        dueDate,
        typeof body.recipientName === 'string' ? body.recipientName.slice(0, 200) : '',
        typeof body.recipientAddress === 'string' ? body.recipientAddress.slice(0, 400) : '',
        typeof body.recipientEmail === 'string' ? body.recipientEmail.slice(0, 200) : '',
        typeof body.subject === 'string' ? body.subject.slice(0, 240) : '',
        JSON.stringify(totals.items),
        typeof body.notes === 'string' ? body.notes.slice(0, 2000) : '',
        typeof body.bankInfo === 'string' ? body.bankInfo.slice(0, 600) : '',
        typeof body.issuerName === 'string' ? body.issuerName.slice(0, 200) : issuerDefaults.name,
        typeof body.issuerAddress === 'string' ? body.issuerAddress.slice(0, 400) : issuerDefaults.address,
        typeof body.issuerPhone === 'string' ? body.issuerPhone.slice(0, 60) : issuerDefaults.phone,
        typeof body.issuerRegNumber === 'string'
          ? body.issuerRegNumber.slice(0, 40)
          : issuerDefaults.registrationNumber,
        body.sealDataUrl === null
          ? null
          : isSafeSealDataUrl(body.sealDataUrl) ?? issuerDefaults.sealImageDataUrl,
        typeof body.paymentMethod === 'string' ? body.paymentMethod.slice(0, 120) : '',
        typeof body.proviso === 'string' ? body.proviso.slice(0, 240) : '上記、正に領収いたしました。',
        taxMode,
        taxRounding,
        totals.subtotalAmount,
        totals.tax8Amount,
        totals.tax10Amount,
        totals.totalAmount,
        now,
        now,
      ]
    );
    const created = await db.queryOne<Record<string, unknown>>(
      'SELECT * FROM workspace_invoices WHERE id = ?',
      [id]
    );
    res.status(201).json({
      invoice: mapInvoiceRow(created!, true, {
        myAccess: 'owner',
        ownerName: caller.displayName || caller.email,
        sharedWithCount: 0,
      }),
    });
  });

  app.put('/api/admin/workspace/invoices/:id', requireAdmin, async (req, res) => {
    const db = await getDb();
    await ensureTables(db);
    const caller = getCaller(req);
    const id = String(req.params.id);
    const access = await resolveAccess(db, caller, 'invoice', id);
    if (!access.allowed || !access.role) {
      res.status(404).json({ error: 'データが見つかりません。' });
      return;
    }
    if (access.role === 'viewer') {
      res.status(403).json({ error: '閲覧権限のみのため編集できません。' });
      return;
    }
    const existing = await db.queryOne<Record<string, unknown>>(
      'SELECT * FROM workspace_invoices WHERE id = ? LIMIT 1',
      [id]
    );
    if (!existing) {
      res.status(404).json({ error: 'データが見つかりません。' });
      return;
    }
    const body = req.body && typeof req.body === 'object' ? (req.body as Record<string, unknown>) : {};
    const invoiceType: InvoiceType =
      body.invoiceType === 'receipt' || body.invoiceType === 'invoice'
        ? body.invoiceType
        : String(existing.invoice_type) === 'receipt'
          ? 'receipt'
          : 'invoice';
    const docNumber =
      typeof body.docNumber === 'string' && body.docNumber.trim()
        ? body.docNumber.trim().slice(0, 60)
        : String(existing.doc_number);
    const status: InvoiceStatus = VALID_INVOICE_STATUSES.has(String(body.status) as InvoiceStatus)
      ? (String(body.status) as InvoiceStatus)
      : (String(existing.status) as InvoiceStatus);
    const issueDate =
      typeof body.issueDate === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(body.issueDate)
        ? body.issueDate
        : String(existing.issue_date);
    const dueDate =
      typeof body.dueDate === 'string' ? body.dueDate.slice(0, 20) : String(existing.due_date ?? '');
    const taxMode: TaxMode =
      body.taxMode === 'inclusive' || body.taxMode === 'exclusive'
        ? body.taxMode
        : String(existing.tax_mode) === 'inclusive'
          ? 'inclusive'
          : 'exclusive';
    const taxRounding: TaxRounding = ['floor', 'round', 'ceil'].includes(String(body.taxRounding))
      ? (String(body.taxRounding) as TaxRounding)
      : ['floor', 'round', 'ceil'].includes(String(existing.tax_rounding))
        ? (String(existing.tax_rounding) as TaxRounding)
        : 'floor';
    const rawItems = Array.isArray(body.items)
      ? body.items
      : (() => {
          try {
            const p = JSON.parse(String(existing.items_json ?? '[]'));
            return Array.isArray(p) ? p : [];
          } catch {
            return [];
          }
        })();
    const totals = computeInvoiceTotals(rawItems, taxMode, taxRounding);
    let shareToken = existing.share_token ? String(existing.share_token) : null;
    let shareEnabled = Number(existing.share_enabled);
    if (access.role === 'owner') {
      if (typeof body.shareEnabled === 'boolean') {
        shareEnabled = body.shareEnabled ? 1 : 0;
        if (body.shareEnabled && !shareToken) shareToken = genShareToken();
      }
      if (body.regenerateShareToken === true) shareToken = genShareToken();
    }
    const sealDataUrl =
      body.sealDataUrl === null
        ? null
        : body.sealDataUrl !== undefined
          ? isSafeSealDataUrl(body.sealDataUrl)
          : existing.seal_data_url
            ? String(existing.seal_data_url)
            : null;
    const now = new Date().toISOString();
    await db.execute(
      `UPDATE workspace_invoices
       SET invoice_type = ?, doc_number = ?, status = ?, issue_date = ?, due_date = ?,
           recipient_name = ?, recipient_address = ?, recipient_email = ?, subject = ?,
           items_json = ?, notes = ?, bank_info = ?,
           issuer_name = ?, issuer_address = ?, issuer_phone = ?, issuer_reg_number = ?,
           seal_data_url = ?, payment_method = ?, proviso = ?, tax_mode = ?, tax_rounding = ?,
           subtotal_amount = ?, tax_8_amount = ?, tax_10_amount = ?, total_amount = ?,
           share_token = ?, share_enabled = ?, updated_at = ?
       WHERE id = ?`,
      [
        invoiceType,
        docNumber,
        status,
        issueDate,
        dueDate,
        typeof body.recipientName === 'string' ? body.recipientName.slice(0, 200) : String(existing.recipient_name ?? ''),
        typeof body.recipientAddress === 'string' ? body.recipientAddress.slice(0, 400) : String(existing.recipient_address ?? ''),
        typeof body.recipientEmail === 'string' ? body.recipientEmail.slice(0, 200) : String(existing.recipient_email ?? ''),
        typeof body.subject === 'string' ? body.subject.slice(0, 240) : String(existing.subject ?? ''),
        JSON.stringify(totals.items),
        typeof body.notes === 'string' ? body.notes.slice(0, 2000) : String(existing.notes ?? ''),
        typeof body.bankInfo === 'string' ? body.bankInfo.slice(0, 600) : String(existing.bank_info ?? ''),
        typeof body.issuerName === 'string' ? body.issuerName.slice(0, 200) : String(existing.issuer_name ?? ''),
        typeof body.issuerAddress === 'string' ? body.issuerAddress.slice(0, 400) : String(existing.issuer_address ?? ''),
        typeof body.issuerPhone === 'string' ? body.issuerPhone.slice(0, 60) : String(existing.issuer_phone ?? ''),
        typeof body.issuerRegNumber === 'string' ? body.issuerRegNumber.slice(0, 40) : String(existing.issuer_reg_number ?? ''),
        sealDataUrl,
        typeof body.paymentMethod === 'string' ? body.paymentMethod.slice(0, 120) : String(existing.payment_method ?? ''),
        typeof body.proviso === 'string' ? body.proviso.slice(0, 240) : String(existing.proviso ?? ''),
        taxMode,
        taxRounding,
        totals.subtotalAmount,
        totals.tax8Amount,
        totals.tax10Amount,
        totals.totalAmount,
        shareToken,
        shareEnabled,
        now,
        id,
      ]
    );
    const [updated, userNames, collabCounts] = await Promise.all([
      db.queryOne<Record<string, unknown>>('SELECT * FROM workspace_invoices WHERE id = ?', [id]),
      loadUserNameMap(db),
      loadCollabCounts(db, 'invoice'),
    ]);
    res.json({
      invoice: mapInvoiceRow(updated!, true, {
        myAccess: access.role,
        ownerName: userNames.get(String(updated!.owner_user_id)) || '',
        sharedWithCount: collabCounts.get(id) || 0,
      }),
    });
  });

  app.delete('/api/admin/workspace/invoices/:id', requireAdmin, async (req, res) => {
    const db = await getDb();
    await ensureTables(db);
    const caller = getCaller(req);
    const id = String(req.params.id);
    const access = await resolveAccess(db, caller, 'invoice', id);
    if (!access.allowed || access.role !== 'owner') {
      res.status(403).json({ error: '削除権限がありません。' });
      return;
    }
    await db.execute(
      "DELETE FROM workspace_collaborators WHERE resource_type = 'invoice' AND resource_id = ?",
      [id]
    );
    await db.execute('DELETE FROM workspace_invoices WHERE id = ?', [id]);
    res.json({ ok: true });
  });

  // ===================== FILE MANAGER & SHARING =====================

  app.get('/api/admin/workspace/files', requireAdmin, async (req, res) => {
    const db = await getDb();
    await ensureTables(db);
    const caller = getCaller(req);
    const [userNames, fileCollabCounts, folderCollabCounts, myFileCollabs, myFolderCollabs] =
      await Promise.all([
        loadUserNameMap(db),
        loadCollabCounts(db, 'file'),
        loadCollabCounts(db, 'folder'),
        db.queryAll<{ resource_id: string; role: string }>(
          "SELECT resource_id, role FROM workspace_collaborators WHERE resource_type = 'file' AND user_id = ?",
          [caller.id]
        ),
        db.queryAll<{ resource_id: string; role: string }>(
          "SELECT resource_id, role FROM workspace_collaborators WHERE resource_type = 'folder' AND user_id = ?",
          [caller.id]
        ),
      ]);

    const myFileMap = new Map(
      myFileCollabs.map((c) => [String(c.resource_id), (c.role === 'viewer' ? 'viewer' : 'editor') as AccessRole])
    );
    const myFolderMap = new Map(
      myFolderCollabs.map((c) => [String(c.resource_id), (c.role === 'viewer' ? 'viewer' : 'editor') as AccessRole])
    );

    const [allFolders, allFiles] = await Promise.all([
      db.queryAll<Record<string, unknown>>('SELECT * FROM workspace_folders ORDER BY name ASC'),
      db.queryAll<Record<string, unknown>>(
        `SELECT id, owner_user_id, folder_id, filename, content_type, size_bytes, is_starred, memo,
                deleted_at, share_token, share_enabled, share_password_hash, share_expires_at,
                download_count, created_at, updated_at
         FROM workspace_files
         ORDER BY created_at DESC`
      ),
    ]);

    const parentMap = new Map(
      allFolders.map((f) => [String(f.id), f.parent_id ? String(f.parent_id) : null])
    );
    const inheritedFolderRole = (fid: string | null): AccessRole | null => {
      let cur = fid;
      const seen = new Set<string>();
      while (cur && !seen.has(cur)) {
        seen.add(cur);
        if (myFolderMap.has(cur)) return myFolderMap.get(cur)!;
        cur = parentMap.get(cur) ?? null;
      }
      return null;
    };

    const folders = allFolders
      .filter((f) => {
        const oid = String(f.owner_user_id);
        return oid === caller.id || caller.role === 'owner' || inheritedFolderRole(String(f.id)) !== null;
      })
      .map((f) => {
        const id = String(f.id);
        const oid = String(f.owner_user_id);
        const myAccess: AccessRole =
          oid === caller.id || caller.role === 'owner'
            ? 'owner'
            : inheritedFolderRole(id) || 'viewer';
        return {
          id,
          name: String(f.name),
          parentId: f.parent_id ? String(f.parent_id) : null,
          color: String(f.color ?? ''),
          isStarred: Boolean(Number(f.is_starred ?? 0)),
          deletedAt: f.deleted_at ? String(f.deleted_at) : null,
          ownerUserId: oid,
          ownerName: userNames.get(oid) || '',
          myAccess,
          isSharedWithMe: myAccess !== 'owner',
          sharedWithCount: folderCollabCounts.get(id) || 0,
          createdAt: String(f.created_at),
          updatedAt: String(f.updated_at),
        };
      });

    const files = allFiles
      .filter((f) => {
        const oid = String(f.owner_user_id);
        if (oid === caller.id || caller.role === 'owner') return true;
        if (myFileMap.has(String(f.id))) return true;
        return inheritedFolderRole(f.folder_id ? String(f.folder_id) : null) !== null;
      })
      .map((f) => {
        const id = String(f.id);
        const oid = String(f.owner_user_id);
        const myAccess: AccessRole =
          oid === caller.id || caller.role === 'owner'
            ? 'owner'
            : myFileMap.get(id) || inheritedFolderRole(f.folder_id ? String(f.folder_id) : null) || 'viewer';
        return mapFileRow(f, {
          myAccess,
          ownerName: userNames.get(oid) || '',
          sharedWithCount: fileCollabCounts.get(id) || 0,
        });
      });

    res.json({ folders, files });
  });

  app.post('/api/admin/workspace/folders', requireAdmin, async (req, res) => {
    const db = await getDb();
    await ensureTables(db);
    const caller = getCaller(req);
    const body = req.body && typeof req.body === 'object' ? (req.body as Record<string, unknown>) : {};
    const name = typeof body.name === 'string' ? body.name.trim().slice(0, 100) : '';
    if (!name) {
      res.status(400).json({ error: 'フォルダ名を入力してください。' });
      return;
    }
    const parentId = typeof body.parentId === 'string' && body.parentId.trim() ? body.parentId.trim() : null;
    const color = typeof body.color === 'string' ? body.color.trim().slice(0, 24) : '';
    const id = `wfld_${crypto.randomUUID()}`;
    const now = new Date().toISOString();
    await db.execute(
      'INSERT INTO workspace_folders (id, owner_user_id, name, parent_id, color, is_starred, deleted_at, created_at, updated_at) VALUES (?, ?, ?, ?, ?, 0, NULL, ?, ?)',
      [id, caller.id, name, parentId, color, now, now]
    );
    res.status(201).json({
      folder: {
        id,
        name,
        parentId,
        color,
        isStarred: false,
        deletedAt: null,
        ownerUserId: caller.id,
        ownerName: caller.displayName || caller.email,
        myAccess: 'owner',
        isSharedWithMe: false,
        sharedWithCount: 0,
        createdAt: now,
        updatedAt: now,
      },
    });
  });

  app.patch('/api/admin/workspace/folders/:id', requireAdmin, async (req, res) => {
    const db = await getDb();
    await ensureTables(db);
    const caller = getCaller(req);
    const id = String(req.params.id);
    const access = await resolveAccess(db, caller, 'folder', id);
    if (!access.allowed || access.role === 'viewer') {
      res.status(403).json({ error: 'フォルダを編集する権限がありません。' });
      return;
    }
    const existing = await db.queryOne<Record<string, unknown>>(
      'SELECT * FROM workspace_folders WHERE id = ? LIMIT 1',
      [id]
    );
    if (!existing) {
      res.status(404).json({ error: 'フォルダが見つかりません。' });
      return;
    }
    const body = req.body && typeof req.body === 'object' ? (req.body as Record<string, unknown>) : {};
    const name =
      typeof body.name === 'string' && body.name.trim()
        ? body.name.trim().slice(0, 100)
        : String(existing.name);
    const isStarred =
      typeof body.isStarred === 'boolean' ? (body.isStarred ? 1 : 0) : Number(existing.is_starred ?? 0);
    const color =
      typeof body.color === 'string' ? body.color.trim().slice(0, 24) : String(existing.color ?? '');
    const parentId =
      body.parentId === null
        ? null
        : typeof body.parentId === 'string'
          ? body.parentId.trim() === id
            ? (existing.parent_id ? String(existing.parent_id) : null)
            : body.parentId.trim() || null
          : existing.parent_id
            ? String(existing.parent_id)
            : null;
    const now = new Date().toISOString();
    await db.execute(
      'UPDATE workspace_folders SET name = ?, parent_id = ?, color = ?, is_starred = ?, updated_at = ? WHERE id = ?',
      [name, parentId, color, isStarred, now, id]
    );
    res.json({ ok: true });
  });

  app.post('/api/admin/workspace/folders/:id/restore', requireAdmin, async (req, res) => {
    const db = await getDb();
    await ensureTables(db);
    const caller = getCaller(req);
    const folderId = String(req.params.id);
    const access = await resolveAccess(db, caller, 'folder', folderId);
    if (!access.allowed || access.role === 'viewer') {
      res.status(403).json({ error: '復元権限がありません。' });
      return;
    }
    const now = new Date().toISOString();
    await db.execute('UPDATE workspace_folders SET deleted_at = NULL, updated_at = ? WHERE id = ?', [
      now,
      folderId,
    ]);
    await db.execute('UPDATE workspace_files SET deleted_at = NULL, updated_at = ? WHERE folder_id = ?', [
      now,
      folderId,
    ]);
    res.json({ ok: true });
  });

  app.delete('/api/admin/workspace/folders/:id', requireAdmin, async (req, res) => {
    const db = await getDb();
    await ensureTables(db);
    const caller = getCaller(req);
    const folderId = String(req.params.id);
    const access = await resolveAccess(db, caller, 'folder', folderId);
    if (!access.allowed || access.role !== 'owner') {
      res.status(403).json({ error: '削除権限がありません。' });
      return;
    }
    const permanent = req.query.permanent === '1';
    if (permanent) {
      await db.execute('UPDATE workspace_files SET folder_id = NULL WHERE folder_id = ?', [folderId]);
      await db.execute('UPDATE workspace_folders SET parent_id = NULL WHERE parent_id = ?', [folderId]);
      await db.execute(
        "DELETE FROM workspace_collaborators WHERE resource_type = 'folder' AND resource_id = ?",
        [folderId]
      );
      await db.execute('DELETE FROM workspace_folders WHERE id = ?', [folderId]);
    } else {
      const now = new Date().toISOString();
      await db.execute('UPDATE workspace_folders SET deleted_at = ?, updated_at = ? WHERE id = ?', [
        now,
        now,
        folderId,
      ]);
      await db.execute('UPDATE workspace_files SET deleted_at = ?, updated_at = ? WHERE folder_id = ?', [
        now,
        now,
        folderId,
      ]);
    }
    res.json({ ok: true });
  });

  // Per-session mutex to serialize concurrent PUTs/status checks against the same .part file
  const uploadSessionLocks = new Map<string, Promise<unknown>>();
  function withUploadSessionLock<T>(uploadId: string, fn: () => Promise<T>): Promise<T> {
    const prev = uploadSessionLocks.get(uploadId) ?? Promise.resolve();
    const next = prev.catch(() => undefined).then(fn);
    uploadSessionLocks.set(uploadId, next);
    void next.finally(() => {
      if (uploadSessionLocks.get(uploadId) === next) {
        uploadSessionLocks.delete(uploadId);
      }
    });
    return next;
  }

  function sanitizeFingerprint(raw: unknown): string {
    if (typeof raw !== 'string') return '';
    return raw.trim().replace(/[^a-zA-Z0-9._:-]/g, '').slice(0, 128);
  }

  function setIncompleteRangeHeaders(res: express.Response, receivedBytes: number): void {
    // Use HTTP 200 (never 308 Permanent Redirect) so reverse proxies & browsers never mishandle incomplete responses.
    if (receivedBytes > 0) {
      res.setHeader('Range', `bytes=0-${receivedBytes - 1}`);
    }
    res.setHeader('X-Upload-Status', 'incomplete');
    res.setHeader('X-Upload-Received-Bytes', String(receivedBytes));
    res.setHeader('X-Resumable-Granularity', String(RESUMABLE_GRANULARITY_BYTES));
    res.setHeader('X-Resumable-Protocol', 'drive-compatible-v2');
  }

  function parseContentRangeHeader(
    raw: string | undefined,
    totalSize: number
  ):
    | { kind: 'query'; total: number | null }
    | { kind: 'chunk'; start: number; end: number; total: number | null }
    | { kind: 'invalid' } {
    if (!raw || !raw.trim()) {
      if (totalSize === 0) return { kind: 'chunk', start: 0, end: -1, total: 0 };
      return { kind: 'chunk', start: 0, end: totalSize - 1, total: totalSize };
    }
    const trimmed = raw.trim();
    const qMatch = /^bytes\s+\*\/(\d+|\*)$/i.exec(trimmed);
    if (qMatch) {
      const total = qMatch[1] === '*' ? null : Number(qMatch[1]);
      if (total !== null && (!Number.isInteger(total) || total < 0)) return { kind: 'invalid' };
      return { kind: 'query', total };
    }
    const cMatch = /^bytes\s+(\d+)-(\d+)\/(\d+|\*)$/i.exec(trimmed);
    if (!cMatch) return { kind: 'invalid' };
    const start = Number(cMatch[1]);
    const end = Number(cMatch[2]);
    const total = cMatch[3] === '*' ? null : Number(cMatch[3]);
    if (
      !Number.isInteger(start) ||
      !Number.isInteger(end) ||
      start < 0 ||
      end < start ||
      (total !== null && (!Number.isInteger(total) || total < 0))
    ) {
      return { kind: 'invalid' };
    }
    return { kind: 'chunk', start, end, total };
  }

  function parseUploadRange(
    req: express.Request,
    totalSize: number
  ):
    | { kind: 'query'; total: number | null }
    | { kind: 'chunk'; start: number; end: number; total: number | null }
    | { kind: 'invalid' } {
    // 1. Standard Google Drive Content-Range header
    const contentRange = req.header('content-range');
    if (contentRange && contentRange.trim()) {
      return parseContentRangeHeader(contentRange, totalSize);
    }
    // 2. Fallback header (in case a proxy strips Content-Range)
    const altRange = req.header('x-upload-content-range');
    if (altRange && altRange.trim()) {
      return parseContentRangeHeader(altRange, totalSize);
    }
    // 3. Fallback query params (?start=&end=&total=)
    const qStartRaw = typeof req.query.start === 'string' ? req.query.start.trim() : '';
    const qEndRaw = typeof req.query.end === 'string' ? req.query.end.trim() : '';
    const qTotalRaw = typeof req.query.total === 'string' ? req.query.total.trim() : '';
    if (qStartRaw !== '' && qEndRaw !== '') {
      const start = Number(qStartRaw);
      const end = Number(qEndRaw);
      const total = qTotalRaw !== '' ? Number(qTotalRaw) : null;
      if (
        !Number.isInteger(start) ||
        !Number.isInteger(end) ||
        start < 0 ||
        end < start ||
        (total !== null && (!Number.isInteger(total) || total < 0))
      ) {
        return { kind: 'invalid' };
      }
      return { kind: 'chunk', start, end, total };
    }
    if (totalSize === 0) return { kind: 'chunk', start: 0, end: -1, total: 0 };
    // Allow headerless single-request upload only when Content-Length is known and matches totalSize
    const contentLengthHeader = req.header('content-length');
    if (contentLengthHeader !== undefined) {
      const cl = Number(contentLengthHeader);
      if (Number.isInteger(cl) && cl > 0 && cl <= totalSize) {
        return { kind: 'chunk', start: 0, end: cl - 1, total: totalSize };
      }
    }
    return { kind: 'chunk', start: 0, end: totalSize - 1, total: totalSize };
  }

  async function destroyStreamAndWait(ws: fs.WriteStream): Promise<void> {
    await new Promise<void>((resolve) => {
      if (ws.closed || ws.destroyed) {
        resolve();
        return;
      }
      const timer = setTimeout(resolve, 1000);
      const done = () => {
        clearTimeout(timer);
        resolve();
      };
      ws.once('close', done);
      ws.once('error', done);
      ws.destroy();
    });
  }

  async function getActualPartSize(tempPath: string): Promise<number> {
    try {
      const stat = await fs.promises.stat(tempPath);
      return Number.isFinite(stat.size) && stat.size >= 0 ? stat.size : 0;
    } catch {
      return -1;
    }
  }

  async function drainRequestSafely(req: express.Request): Promise<void> {
    if (req.readableEnded || req.complete || req.destroyed) return;
    await new Promise<void>((resolve) => {
      const timer = setTimeout(() => {
        req.removeListener('end', done);
        req.removeListener('error', done);
        req.removeListener('close', done);
        resolve();
      }, 2000);
      const done = () => {
        clearTimeout(timer);
        resolve();
      };
      req.once('end', done);
      req.once('error', done);
      req.once('close', done);
      req.resume();
    });
  }

  async function finalizeResumableSession(
    db: DbAdapter,
    caller: AuthenticatedAdmin,
    session: Record<string, unknown>,
    tempPath: string,
    totalSize: number
  ): Promise<Record<string, unknown>> {
    const uploadId = String(session.id);
    const id = `wfile_${crypto.randomUUID()}`;
    const storageFilename = `${id}.bin`;
    const finalPath = resolveSafeUploadPath(storageFilename);
    if (!finalPath) {
      throw new Error('保存パスの生成に失敗しました。');
    }

    ensureUploadDirs();
    await fs.promises.rename(tempPath, finalPath);

    const now = new Date().toISOString();
    try {
      await db.execute(
        `INSERT INTO workspace_files (
          id, owner_user_id, folder_id, filename, content_type, size_bytes, content_base64, storage_path,
          is_starred, memo, share_token, share_enabled, share_password_hash, share_expires_at,
          download_count, created_at, updated_at
        ) VALUES (?, ?, ?, ?, ?, ?, '', ?, 0, '', NULL, 0, NULL, NULL, 0, ?, ?)`,
        [
          id,
          caller.id,
          session.folder_id ?? null,
          String(session.filename ?? 'file'),
          String(session.content_type ?? 'application/octet-stream'),
          totalSize,
          storageFilename,
          now,
          now,
        ]
      );
      await db.execute('DELETE FROM workspace_upload_sessions WHERE id = ?', [uploadId]);
    } catch (err) {
      await safeUnlinkUpload(storageFilename);
      throw err;
    }

    const created = await db.queryOne<Record<string, unknown>>(
      `SELECT id, owner_user_id, folder_id, filename, content_type, size_bytes, is_starred, memo,
              deleted_at, share_token, share_enabled, share_password_hash, share_expires_at,
              download_count, created_at, updated_at
       FROM workspace_files WHERE id = ?`,
      [id]
    );
    return mapFileRow(created!, {
      myAccess: 'owner',
      ownerName: caller.displayName || caller.email,
      sharedWithCount: 0,
    });
  }

  // Clean up expired resumable upload sessions older than 7 days
  async function cleanupStaleUploadSessions(db: DbAdapter): Promise<void> {
    try {
      const nowIso = new Date().toISOString();
      const cutoff = new Date(Date.now() - STALE_SESSION_MS).toISOString();
      const stale = await db.queryAll<{ id: string; temp_filename: string }>(
        `SELECT id, temp_filename FROM workspace_upload_sessions
         WHERE status = 'uploading' AND (
           (expires_at IS NOT NULL AND expires_at != '' AND expires_at < ?)
           OR updated_at < ?
         )`,
        [nowIso, cutoff]
      );
      for (const s of stale) {
        await safeUnlinkTmp(s.temp_filename);
        await db.execute('DELETE FROM workspace_upload_sessions WHERE id = ?', [s.id]);
      }
    } catch {
      // non-fatal cleanup
    }
  }

  // ===================== GOOGLE DRIVE-STYLE RESUMABLE UPLOAD (UP TO 10GB) =====================

  const handleInitResumableUpload: express.RequestHandler = async (req, res) => {
    const db = await getDb();
    await ensureTables(db);
    void cleanupStaleUploadSessions(db);
    const caller = getCaller(req);
    const body = req.body && typeof req.body === 'object' ? (req.body as Record<string, unknown>) : {};
    const filename = sanitizeFilename(typeof body.filename === 'string' ? body.filename : 'file');
    const contentType =
      typeof body.contentType === 'string' && body.contentType.trim()
        ? body.contentType.trim().slice(0, 120)
        : filename.toLowerCase().endsWith('.pdf')
          ? 'application/pdf'
          : 'application/octet-stream';
    const fileSize = Number(body.fileSize);
    if (!Number.isInteger(fileSize) || fileSize < 0) {
      res.status(400).json({ error: 'ファイルサイズが不正です。' });
      return;
    }
    if (fileSize > MAX_LARGE_UPLOAD_BYTES) {
      res.status(413).json({ error: 'ファイルサイズは最大10GBまでアップロードできます。' });
      return;
    }
    const folderId =
      typeof body.folderId === 'string' && body.folderId.trim() ? body.folderId.trim() : null;
    const clientFingerprint = sanitizeFingerprint(body.clientFingerprint);
    const forceNew = Boolean(body.forceNew);

    // Resume existing active session for the same user & file fingerprint (Google Drive behavior)
    if (clientFingerprint && !forceNew && fileSize > 0) {
      const existing = await db.queryOne<Record<string, unknown>>(
        `SELECT * FROM workspace_upload_sessions
         WHERE owner_user_id = ? AND client_fingerprint = ? AND total_size_bytes = ? AND status = 'uploading'
         ORDER BY updated_at DESC LIMIT 1`,
        [caller.id, clientFingerprint, fileSize]
      );
      if (existing) {
        const existingTempPath = resolveSafeTmpPath(existing.temp_filename);
        const actualSize = existingTempPath ? await getActualPartSize(existingTempPath) : -1;
        if (existingTempPath && actualSize >= 0 && actualSize <= fileSize) {
          const uploadId = String(existing.id);
          const sessionUri = `/api/admin/workspace/files/upload/resumable/${encodeURIComponent(uploadId)}`;
          const newExpiresAt = new Date(Date.now() + STALE_SESSION_MS).toISOString();
          const now = new Date().toISOString();
          await db.execute(
            'UPDATE workspace_upload_sessions SET received_bytes = ?, expires_at = ?, updated_at = ? WHERE id = ?',
            [actualSize, newExpiresAt, now, uploadId]
          );
          if (actualSize === fileSize) {
            const fileRecord = await withUploadSessionLock(uploadId, () =>
              finalizeResumableSession(db, caller, existing, existingTempPath, fileSize)
            );
            res.status(201).json({
              uploadId,
              sessionUri,
              receivedBytes: fileSize,
              totalBytes: fileSize,
              status: 'complete',
              resumed: true,
              file: fileRecord,
            });
            return;
          }
          res.setHeader('Location', sessionUri);
          res.setHeader('X-Upload-Content-Length', String(fileSize));
          res.setHeader('X-Resumable-Granularity', String(RESUMABLE_GRANULARITY_BYTES));
          if (actualSize > 0) {
            res.setHeader('Range', `bytes=0-${actualSize - 1}`);
          }
          res.status(200).json({
            uploadId,
            sessionUri,
            receivedBytes: actualSize,
            totalBytes: fileSize,
            chunkSize: INITIAL_UPLOAD_CHUNK_BYTES,
            minChunkSize: MIN_UPLOAD_CHUNK_BYTES,
            maxChunkSize: MAX_UPLOAD_CHUNK_BYTES,
            granularity: RESUMABLE_GRANULARITY_BYTES,
            totalChunks: Math.ceil(fileSize / INITIAL_UPLOAD_CHUNK_BYTES),
            expiresAt: newExpiresAt,
            resumed: true,
            maxBytes: MAX_LARGE_UPLOAD_BYTES,
          });
          return;
        }
        // Clean up orphaned DB session whose .part file disappeared
        await db.execute('DELETE FROM workspace_upload_sessions WHERE id = ?', [String(existing.id)]);
      }
    }

    // Free disk space check (Node 18.15+)
    try {
      ensureUploadDirs();
      const statfsFn = (
        fs.promises as unknown as { statfs?: (p: string) => Promise<{ bavail: number; bsize: number }> }
      ).statfs;
      if (typeof statfsFn === 'function') {
        const s = await statfsFn(UPLOAD_ROOT_DIR);
        const freeBytes = Number(s.bavail) * Number(s.bsize);
        if (
          Number.isFinite(freeBytes) &&
          freeBytes > 0 &&
          fileSize > 0 &&
          freeBytes < fileSize + 64 * 1024 * 1024
        ) {
          res.status(507).json({ error: 'サーバーの空き容量が不足しているためアップロードできません。' });
          return;
        }
      }
    } catch {
      // ignore statfs unsupported environments
    }

    const uploadId = `wup_${crypto.randomUUID()}`;
    const tempFilename = `${uploadId}.part`;
    const tempPath = resolveSafeTmpPath(tempFilename);
    if (!tempPath) {
      res.status(500).json({ error: 'アップロード領域の確保に失敗しました。' });
      return;
    }

    try {
      ensureUploadDirs();
      const fh = await fs.promises.open(tempPath, 'w');
      await fh.close();
    } catch {
      res.status(500).json({ error: '一時ファイルの作成に失敗しました。' });
      return;
    }

    const now = new Date().toISOString();
    const expiresAt = new Date(Date.now() + STALE_SESSION_MS).toISOString();
    const totalChunks = fileSize === 0 ? 0 : Math.ceil(fileSize / INITIAL_UPLOAD_CHUNK_BYTES);
    await db.execute(
      `INSERT INTO workspace_upload_sessions (
        id, owner_user_id, folder_id, filename, content_type, total_size_bytes,
        chunk_size, total_chunks, uploaded_chunks_json, received_bytes,
        client_fingerprint, temp_filename, status, expires_at, created_at, updated_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, '[]', 0, ?, ?, 'uploading', ?, ?, ?)`,
      [
        uploadId,
        caller.id,
        folderId,
        filename,
        contentType,
        fileSize,
        INITIAL_UPLOAD_CHUNK_BYTES,
        totalChunks,
        clientFingerprint,
        tempFilename,
        expiresAt,
        now,
        now,
      ]
    );

    const sessionUri = `/api/admin/workspace/files/upload/resumable/${encodeURIComponent(uploadId)}`;

    // Fast-path: finalize zero-byte files in a single round-trip
    if (fileSize === 0) {
      const sessionRow = await db.queryOne<Record<string, unknown>>(
        'SELECT * FROM workspace_upload_sessions WHERE id = ? LIMIT 1',
        [uploadId]
      );
      if (sessionRow) {
        const fileRecord = await withUploadSessionLock(uploadId, () =>
          finalizeResumableSession(db, caller, sessionRow, tempPath, 0)
        );
        res.status(201).json({
          uploadId,
          sessionUri,
          receivedBytes: 0,
          totalBytes: 0,
          status: 'complete',
          resumed: false,
          file: fileRecord,
        });
        return;
      }
    }

    res.setHeader('Location', sessionUri);
    res.setHeader('X-Upload-Content-Length', String(fileSize));
    res.setHeader('X-Resumable-Granularity', String(RESUMABLE_GRANULARITY_BYTES));
    res.setHeader('X-Resumable-Protocol', 'drive-compatible-v2');
    res.status(201).json({
      uploadId,
      sessionUri,
      receivedBytes: 0,
      totalBytes: fileSize,
      chunkSize: INITIAL_UPLOAD_CHUNK_BYTES,
      minChunkSize: MIN_UPLOAD_CHUNK_BYTES,
      maxChunkSize: MAX_UPLOAD_CHUNK_BYTES,
      granularity: RESUMABLE_GRANULARITY_BYTES,
      totalChunks,
      expiresAt,
      resumed: false,
      maxBytes: MAX_LARGE_UPLOAD_BYTES,
    });
  };

  app.post('/api/admin/workspace/files/upload/resumable', requireAdmin, handleInitResumableUpload);
  // Keep /init alias for backward compatibility
  app.post('/api/admin/workspace/files/upload/init', requireAdmin, handleInitResumableUpload);

  // List caller's active incomplete resumable upload sessions
  app.get('/api/admin/workspace/files/upload/resumable', requireAdmin, async (req, res) => {
    const db = await getDb();
    await ensureTables(db);
    void cleanupStaleUploadSessions(db);
    const caller = getCaller(req);
    const rows = await db.queryAll<Record<string, unknown>>(
      `SELECT id, folder_id, filename, content_type, total_size_bytes, received_bytes,
              client_fingerprint, temp_filename, expires_at, created_at, updated_at
       FROM workspace_upload_sessions
       WHERE owner_user_id = ? AND status = 'uploading'
       ORDER BY updated_at DESC LIMIT 20`,
      [caller.id]
    );
    const sessions: Array<Record<string, unknown>> = [];
    for (const r of rows) {
      const tp = resolveSafeTmpPath(r.temp_filename);
      const actualSize = tp ? await getActualPartSize(tp) : -1;
      if (actualSize < 0) {
        await db.execute('DELETE FROM workspace_upload_sessions WHERE id = ?', [String(r.id)]);
        continue;
      }
      sessions.push({
        uploadId: String(r.id),
        folderId: r.folder_id ? String(r.folder_id) : null,
        filename: String(r.filename ?? 'file'),
        contentType: String(r.content_type ?? 'application/octet-stream'),
        totalBytes: Number(r.total_size_bytes ?? 0),
        receivedBytes: actualSize,
        clientFingerprint: String(r.client_fingerprint ?? ''),
        expiresAt: r.expires_at ? String(r.expires_at) : null,
        createdAt: String(r.created_at ?? ''),
        updatedAt: String(r.updated_at ?? ''),
      });
    }
    res.json({ sessions });
  });

  // Query resumable session status (exact byte offset persisted on disk)
  app.get('/api/admin/workspace/files/upload/resumable/:uploadId', requireAdmin, async (req, res) => {
    const db = await getDb();
    await ensureTables(db);
    const caller = getCaller(req);
    const uploadId = String(req.params.uploadId ?? '').trim();
    const session = await db.queryOne<Record<string, unknown>>(
      'SELECT * FROM workspace_upload_sessions WHERE id = ? LIMIT 1',
      [uploadId]
    );
    if (!session || String(session.status) !== 'uploading') {
      res.status(404).json({ error: 'アップロードセッションが見つかりません。' });
      return;
    }
    if (String(session.owner_user_id) !== caller.id && caller.role !== 'owner') {
      res.status(403).json({ error: 'このアップロードを参照する権限がありません。' });
      return;
    }
    const tempPath = resolveSafeTmpPath(session.temp_filename);
    const actualSize = tempPath ? await getActualPartSize(tempPath) : -1;
    if (!tempPath || actualSize < 0) {
      res.status(404).json({ error: '一時ファイルが見つかりません。' });
      return;
    }
    const totalSize = Number(session.total_size_bytes ?? 0);
    setIncompleteRangeHeaders(res, actualSize);
    res.json({
      uploadId,
      status: actualSize >= totalSize && totalSize > 0 ? 'ready' : 'incomplete',
      receivedBytes: actualSize,
      totalBytes: totalSize,
      nextOffset: actualSize,
      expiresAt: session.expires_at ? String(session.expires_at) : null,
    });
  });

  // Core Google Drive-compatible resumable chunk handler:
  // Supports PUT, PATCH, and POST, Content-Range / X-Upload-Content-Range / query params,
  // status probes (bytes */TOTAL), and returns proxy-safe HTTP 200 (not 308) with Range headers.
  const handleResumableChunkUpload: express.RequestHandler = async (req, res) => {
    const db = await getDb();
    await ensureTables(db);
    const caller = getCaller(req);
    const uploadId = String(req.params.uploadId ?? '').trim();
    if (!uploadId) {
      res.status(400).json({ error: 'セッションIDが不正です。' });
      return;
    }

    await withUploadSessionLock(uploadId, async () => {
      const session = await db.queryOne<Record<string, unknown>>(
        'SELECT * FROM workspace_upload_sessions WHERE id = ? LIMIT 1',
        [uploadId]
      );
      if (!session || String(session.status) !== 'uploading') {
        await drainRequestSafely(req);
        res.status(404).json({ error: 'アップロードセッションが見つかりません。' });
        return;
      }
      if (String(session.owner_user_id) !== caller.id && caller.role !== 'owner') {
        await drainRequestSafely(req);
        res.status(403).json({ error: 'このアップロードを操作する権限がありません。' });
        return;
      }

      const tempPath = resolveSafeTmpPath(session.temp_filename);
      if (!tempPath) {
        await drainRequestSafely(req);
        res.status(500).json({ error: '一時ファイルパスが不正です。' });
        return;
      }
      ensureUploadDirs();
      const actualSize = await getActualPartSize(tempPath);
      if (actualSize < 0) {
        await drainRequestSafely(req);
        res.status(404).json({ error: '一時ファイルが見つかりません。' });
        return;
      }

      const totalSize = Number(session.total_size_bytes ?? 0);
      const parsedRange = parseUploadRange(req, totalSize);
      if (parsedRange.kind === 'invalid') {
        await drainRequestSafely(req);
        res.status(400).json({ error: '送信範囲（Content-Range）が不正です。' });
        return;
      }

      // Status probe: PUT with Content-Range: bytes */TOTAL
      if (parsedRange.kind === 'query') {
        await drainRequestSafely(req);
        if (parsedRange.total !== null && parsedRange.total !== totalSize) {
          res.status(400).json({ error: 'ファイルサイズが一致しません。' });
          return;
        }
        if (actualSize === totalSize) {
          const fileRecord = await finalizeResumableSession(db, caller, session, tempPath, totalSize);
          res.status(201).json({
            status: 'complete',
            receivedBytes: totalSize,
            totalBytes: totalSize,
            file: fileRecord,
          });
          return;
        }
        setIncompleteRangeHeaders(res, actualSize);
        res.status(200).json({
          status: 'incomplete',
          receivedBytes: actualSize,
          totalBytes: totalSize,
          nextOffset: actualSize,
          expiresAt: session.expires_at ? String(session.expires_at) : null,
        });
        return;
      }

      // Zero-byte file completion
      if (totalSize === 0) {
        await drainRequestSafely(req);
        const fileRecord = await finalizeResumableSession(db, caller, session, tempPath, 0);
        res.status(201).json({
          status: 'complete',
          receivedBytes: 0,
          totalBytes: 0,
          file: fileRecord,
        });
        return;
      }

      const { start, end, total } = parsedRange;
      if (total !== null && total !== totalSize) {
        await drainRequestSafely(req);
        res.status(400).json({ error: 'ファイルサイズが一致しません。' });
        return;
      }
      if (end >= totalSize) {
        await drainRequestSafely(req);
        res.status(400).json({ error: '送信範囲がファイルサイズを超えています。' });
        return;
      }
      const chunkLen = end - start + 1;
      if (chunkLen > MAX_SINGLE_PUT_BYTES) {
        await drainRequestSafely(req);
        res.status(413).json({
          error: '1回の送信サイズが上限を超えています。小さいチャンクで再送信してください。',
        });
        return;
      }

      // Idempotent retry: entire range already durably written on disk
      if (end + 1 <= actualSize) {
        await drainRequestSafely(req);
        if (actualSize === totalSize) {
          const fileRecord = await finalizeResumableSession(db, caller, session, tempPath, totalSize);
          res.status(201).json({
            status: 'complete',
            receivedBytes: totalSize,
            totalBytes: totalSize,
            file: fileRecord,
          });
          return;
        }
        setIncompleteRangeHeaders(res, actualSize);
        res.status(200).json({
          status: 'incomplete',
          receivedBytes: actualSize,
          totalBytes: totalSize,
          nextOffset: actualSize,
        });
        return;
      }

      // Gap detected: tell client exact committed offset so it resyncs cleanly
      if (start > actualSize) {
        await drainRequestSafely(req);
        setIncompleteRangeHeaders(res, actualSize);
        res.status(200).json({
          status: 'incomplete',
          receivedBytes: actualSize,
          totalBytes: totalSize,
          nextOffset: actualSize,
          resyncRequired: true,
        });
        return;
      }

      // Contiguous append (skipping any already-written overlap prefix safely)
      const skipPrefixBytes = Math.max(0, actualSize - start);
      const expectedAppendBytes = chunkLen - skipPrefixBytes;
      let totalReceived = 0;
      let appendedBytes = 0;

      const ws = fs.createWriteStream(tempPath, {
        flags: 'r+',
        start: actualSize,
        autoClose: true,
      });

      const limiter = new Transform({
        transform(chunk: Buffer, _encoding, callback) {
          const nextTotal = totalReceived + chunk.length;
          if (nextTotal > chunkLen) {
            callback(Object.assign(new Error('CHUNK_TOO_LARGE'), { statusCode: 413 }));
            return;
          }
          const prevTotal = totalReceived;
          totalReceived = nextTotal;
          if (nextTotal <= skipPrefixBytes) {
            callback();
            return;
          }
          const sliceFrom = prevTotal < skipPrefixBytes ? skipPrefixBytes - prevTotal : 0;
          const out = sliceFrom > 0 ? chunk.subarray(sliceFrom) : chunk;
          appendedBytes += out.length;
          callback(null, out);
        },
      });

      try {
        await pipeline(req, limiter, ws);
      } catch (err) {
        // Ensure write stream is completely closed before truncating back to actualSize
        await destroyStreamAndWait(ws);
        await fs.promises.truncate(tempPath, actualSize).catch(() => undefined);
        const statusCode = (err as { statusCode?: number })?.statusCode;
        if (!res.headersSent) {
          if (statusCode === 413) {
            res.status(413).json({ error: '送信チャンクが指定サイズを超えています。' });
          } else {
            setIncompleteRangeHeaders(res, actualSize);
            res.status(503).json({
              error: '通信が一時中断されたため、直前の位置から自動再開します。',
              receivedBytes: actualSize,
              totalBytes: totalSize,
              nextOffset: actualSize,
            });
          }
        }
        return;
      }

      if (totalReceived !== chunkLen || appendedBytes !== expectedAppendBytes) {
        await destroyStreamAndWait(ws);
        await fs.promises.truncate(tempPath, actualSize).catch(() => undefined);
        setIncompleteRangeHeaders(res, actualSize);
        res.status(503).json({
          error: '受信データが不足したため、直前の位置から自動再開します。',
          receivedBytes: actualSize,
          totalBytes: totalSize,
          nextOffset: actualSize,
        });
        return;
      }

      const newSize = actualSize + appendedBytes;
      const now = new Date().toISOString();
      const newExpiresAt = new Date(Date.now() + STALE_SESSION_MS).toISOString();

      if (newSize >= totalSize) {
        const finalStatSize = await getActualPartSize(tempPath);
        if (finalStatSize !== totalSize) {
          await fs.promises.truncate(tempPath, actualSize).catch(() => undefined);
          setIncompleteRangeHeaders(res, actualSize);
          res.status(503).json({
            error: 'ファイルサイズの確認に失敗したため、再送信します。',
            receivedBytes: actualSize,
            totalBytes: totalSize,
            nextOffset: actualSize,
          });
          return;
        }
        const fileRecord = await finalizeResumableSession(db, caller, session, tempPath, totalSize);
        res.status(201).json({
          status: 'complete',
          receivedBytes: totalSize,
          totalBytes: totalSize,
          file: fileRecord,
        });
        return;
      }

      await db.execute(
        'UPDATE workspace_upload_sessions SET received_bytes = ?, expires_at = ?, updated_at = ? WHERE id = ?',
        [newSize, newExpiresAt, now, uploadId]
      );

      // Proxy-safe HTTP 200 response with Range header + committed offset
      setIncompleteRangeHeaders(res, newSize);
      res.status(200).json({
        status: 'incomplete',
        receivedBytes: newSize,
        totalBytes: totalSize,
        nextOffset: newSize,
        expiresAt: newExpiresAt,
      });
    });
  };

  app.put('/api/admin/workspace/files/upload/resumable/:uploadId', requireAdmin, handleResumableChunkUpload);
  app.patch('/api/admin/workspace/files/upload/resumable/:uploadId', requireAdmin, handleResumableChunkUpload);
  app.post('/api/admin/workspace/files/upload/resumable/:uploadId', requireAdmin, handleResumableChunkUpload);

  // Explicit cancel / discard resumable session
  const handleCancelResumableUpload: express.RequestHandler = async (req, res) => {
    const db = await getDb();
    await ensureTables(db);
    const caller = getCaller(req);
    const uploadId = String(req.params.uploadId ?? '').trim();
    const session = await db.queryOne<Record<string, unknown>>(
      'SELECT id, owner_user_id, temp_filename FROM workspace_upload_sessions WHERE id = ? LIMIT 1',
      [uploadId]
    );
    if (!session) {
      res.json({ ok: true });
      return;
    }
    if (String(session.owner_user_id) !== caller.id && caller.role !== 'owner') {
      res.status(403).json({ error: 'キャンセル権限がありません。' });
      return;
    }
    await safeUnlinkTmp(session.temp_filename);
    await db.execute('DELETE FROM workspace_upload_sessions WHERE id = ?', [uploadId]);
    res.json({ ok: true });
  };

  app.delete('/api/admin/workspace/files/upload/resumable/:uploadId', requireAdmin, handleCancelResumableUpload);
  app.delete('/api/admin/workspace/files/upload/:uploadId', requireAdmin, handleCancelResumableUpload);

  // Legacy small base64 upload endpoint (now stores on disk for uniform streaming)
  app.post('/api/admin/workspace/files', requireAdmin, async (req, res) => {
    const db = await getDb();
    await ensureTables(db);
    const caller = getCaller(req);
    const body = req.body && typeof req.body === 'object' ? (req.body as Record<string, unknown>) : {};
    const filename = sanitizeFilename(typeof body.filename === 'string' ? body.filename : 'file');
    const contentType =
      typeof body.contentType === 'string' && body.contentType.trim()
        ? body.contentType.trim().slice(0, 120)
        : 'application/octet-stream';
    const rawBase64 = typeof body.contentBase64 === 'string' ? body.contentBase64 : '';
    const cleaned = rawBase64.includes(',') ? rawBase64.split(',').pop() || '' : rawBase64;
    if (!cleaned) {
      res.status(400).json({ error: 'ファイルデータが空です。' });
      return;
    }
    const buf = Buffer.from(cleaned, 'base64');
    if (buf.length > MAX_UPLOAD_BYTES) {
      res.status(400).json({ error: 'この形式では15MB以下のみ対応しています。大容量アップロードをご利用ください。' });
      return;
    }
    const folderId =
      typeof body.folderId === 'string' && body.folderId.trim() ? body.folderId.trim() : null;
    const id = `wfile_${crypto.randomUUID()}`;
    const storageFilename = `${id}.bin`;
    const finalPath = resolveSafeUploadPath(storageFilename);
    if (!finalPath) {
      res.status(500).json({ error: '保存パスの生成に失敗しました。' });
      return;
    }
    ensureUploadDirs();
    await fs.promises.writeFile(finalPath, buf);
    const now = new Date().toISOString();
    try {
      await db.execute(
        `INSERT INTO workspace_files (
          id, owner_user_id, folder_id, filename, content_type, size_bytes, content_base64, storage_path,
          is_starred, memo, share_token, share_enabled, share_password_hash, share_expires_at,
          download_count, created_at, updated_at
        ) VALUES (?, ?, ?, ?, ?, ?, '', ?, 0, '', NULL, 0, NULL, NULL, 0, ?, ?)`,
        [id, caller.id, folderId, filename, contentType, buf.length, storageFilename, now, now]
      );
    } catch (err) {
      await safeUnlinkUpload(storageFilename);
      throw err;
    }
    const created = await db.queryOne<Record<string, unknown>>(
      `SELECT id, owner_user_id, folder_id, filename, content_type, size_bytes, is_starred, memo,
              deleted_at, share_token, share_enabled, share_password_hash, share_expires_at,
              download_count, created_at, updated_at
       FROM workspace_files WHERE id = ?`,
      [id]
    );
    res.status(201).json({
      file: mapFileRow(created!, {
        myAccess: 'owner',
        ownerName: caller.displayName || caller.email,
        sharedWithCount: 0,
      }),
    });
  });

  app.post('/api/admin/workspace/files/bulk', requireAdmin, async (req, res) => {
    const db = await getDb();
    await ensureTables(db);
    const caller = getCaller(req);
    const body = req.body && typeof req.body === 'object' ? (req.body as Record<string, unknown>) : {};
    const action = String(body.action ?? '');
    const ids = Array.isArray(body.fileIds)
      ? body.fileIds.filter((x): x is string => typeof x === 'string' && Boolean(x.trim())).slice(0, 200)
      : [];
    if (ids.length === 0) {
      res.status(400).json({ error: '対象ファイルを選択してください。' });
      return;
    }
    const now = new Date().toISOString();
    for (const id of ids) {
      const access = await resolveAccess(db, caller, 'file', id);
      if (!access.allowed) continue;
      if (action === 'move' && access.role !== 'viewer') {
        const folderId =
          body.folderId === null
            ? null
            : typeof body.folderId === 'string' && body.folderId.trim()
              ? body.folderId.trim()
              : null;
        await db.execute('UPDATE workspace_files SET folder_id = ?, updated_at = ? WHERE id = ?', [
          folderId,
          now,
          id,
        ]);
      } else if (action === 'star' && access.role !== 'viewer') {
        await db.execute('UPDATE workspace_files SET is_starred = ?, updated_at = ? WHERE id = ?', [
          body.starred ? 1 : 0,
          now,
          id,
        ]);
      } else if (action === 'trash' && access.role !== 'viewer') {
        await db.execute('UPDATE workspace_files SET deleted_at = ?, updated_at = ? WHERE id = ?', [
          now,
          now,
          id,
        ]);
      } else if (action === 'restore' && access.role !== 'viewer') {
        await db.execute('UPDATE workspace_files SET deleted_at = NULL, updated_at = ? WHERE id = ?', [
          now,
          id,
        ]);
      } else if (action === 'delete' && access.role === 'owner') {
        const frow = await db.queryOne<{ storage_path: string | null }>(
          'SELECT storage_path FROM workspace_files WHERE id = ? LIMIT 1',
          [id]
        );
        await db.execute(
          "DELETE FROM workspace_collaborators WHERE resource_type = 'file' AND resource_id = ?",
          [id]
        );
        await db.execute('DELETE FROM workspace_files WHERE id = ?', [id]);
        if (frow?.storage_path) await safeUnlinkUpload(frow.storage_path);
      }
    }
    res.json({ ok: true });
  });

  app.delete('/api/admin/workspace/files/trash/empty', requireAdmin, async (req, res) => {
    const db = await getDb();
    await ensureTables(db);
    const caller = getCaller(req);
    const whereOwner = caller.role === 'owner' ? '1=1' : 'owner_user_id = ?';
    const params = caller.role === 'owner' ? [] : [caller.id];
    const trashedFiles = await db.queryAll<{ id: string; storage_path: string | null }>(
      `SELECT id, storage_path FROM workspace_files WHERE deleted_at IS NOT NULL AND ${whereOwner}`,
      params
    );
    for (const f of trashedFiles) {
      await db.execute("DELETE FROM workspace_collaborators WHERE resource_type = 'file' AND resource_id = ?", [f.id]);
      await db.execute('DELETE FROM workspace_files WHERE id = ?', [f.id]);
      if (f.storage_path) await safeUnlinkUpload(f.storage_path);
    }
    const trashedFolders = await db.queryAll<{ id: string }>(
      `SELECT id FROM workspace_folders WHERE deleted_at IS NOT NULL AND ${whereOwner}`,
      params
    );
    for (const fo of trashedFolders) {
      await db.execute('UPDATE workspace_files SET folder_id = NULL WHERE folder_id = ?', [fo.id]);
      await db.execute('UPDATE workspace_folders SET parent_id = NULL WHERE parent_id = ?', [fo.id]);
      await db.execute("DELETE FROM workspace_collaborators WHERE resource_type = 'folder' AND resource_id = ?", [fo.id]);
      await db.execute('DELETE FROM workspace_folders WHERE id = ?', [fo.id]);
    }
    res.json({ ok: true });
  });

  app.post('/api/admin/workspace/files/:id/copy', requireAdmin, async (req, res) => {
    const db = await getDb();
    await ensureTables(db);
    const caller = getCaller(req);
    const id = String(req.params.id);
    const access = await resolveAccess(db, caller, 'file', id);
    if (!access.allowed) {
      res.status(404).json({ error: 'ファイルが見つかりません。' });
      return;
    }
    const src = await db.queryOne<Record<string, unknown>>(
      'SELECT * FROM workspace_files WHERE id = ? LIMIT 1',
      [id]
    );
    if (!src) {
      res.status(404).json({ error: 'ファイルが見つかりません。' });
      return;
    }
    const origName = String(src.filename ?? 'file');
    const dot = origName.lastIndexOf('.');
    const copyName =
      dot > 0 ? `${origName.slice(0, dot)}_コピー${origName.slice(dot)}` : `${origName}_コピー`;
    const newId = `wfile_${crypto.randomUUID()}`;
    const srcStorage =
      typeof src.storage_path === 'string' && src.storage_path.trim()
        ? src.storage_path.trim()
        : null;
    let newStoragePath: string | null = null;
    if (srcStorage) {
      const srcPath = resolveSafeUploadPath(srcStorage);
      const dstName = `${newId}.bin`;
      const dstPath = resolveSafeUploadPath(dstName);
      if (!srcPath || !dstPath || !fs.existsSync(srcPath)) {
        res.status(404).json({ error: 'コピー元のファイルデータが見つかりません。' });
        return;
      }
      ensureUploadDirs();
      await fs.promises.copyFile(srcPath, dstPath);
      newStoragePath = dstName;
    }
    const now = new Date().toISOString();
    try {
      await db.execute(
        `INSERT INTO workspace_files (
          id, owner_user_id, folder_id, filename, content_type, size_bytes, content_base64, storage_path,
          is_starred, memo, deleted_at, share_token, share_enabled, share_password_hash, share_expires_at,
          download_count, created_at, updated_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, 0, ?, NULL, NULL, 0, NULL, NULL, 0, ?, ?)`,
        [
          newId,
          caller.id,
          src.folder_id ?? null,
          sanitizeFilename(copyName),
          String(src.content_type ?? 'application/octet-stream'),
          Number(src.size_bytes ?? 0),
          newStoragePath ? '' : String(src.content_base64 ?? ''),
          newStoragePath,
          String(src.memo ?? ''),
          now,
          now,
        ]
      );
    } catch (err) {
      if (newStoragePath) await safeUnlinkUpload(newStoragePath);
      throw err;
    }
    const created = await db.queryOne<Record<string, unknown>>(
      `SELECT id, owner_user_id, folder_id, filename, content_type, size_bytes, is_starred, memo,
              deleted_at, share_token, share_enabled, share_password_hash, share_expires_at,
              download_count, created_at, updated_at
       FROM workspace_files WHERE id = ?`,
      [newId]
    );
    res.status(201).json({
      file: mapFileRow(created!, {
        myAccess: 'owner',
        ownerName: caller.displayName || caller.email,
        sharedWithCount: 0,
      }),
    });
  });

  app.post('/api/admin/workspace/files/:id/restore', requireAdmin, async (req, res) => {
    const db = await getDb();
    await ensureTables(db);
    const caller = getCaller(req);
    const id = String(req.params.id);
    const access = await resolveAccess(db, caller, 'file', id);
    if (!access.allowed || access.role === 'viewer') {
      res.status(403).json({ error: '復元権限がありません。' });
      return;
    }
    const now = new Date().toISOString();
    await db.execute('UPDATE workspace_files SET deleted_at = NULL, updated_at = ? WHERE id = ?', [
      now,
      id,
    ]);
    const [updated, userNames, collabCounts] = await Promise.all([
      db.queryOne<Record<string, unknown>>(
        `SELECT id, owner_user_id, folder_id, filename, content_type, size_bytes, is_starred, memo,
                deleted_at, share_token, share_enabled, share_password_hash, share_expires_at,
                download_count, created_at, updated_at
         FROM workspace_files WHERE id = ?`,
        [id]
      ),
      loadUserNameMap(db),
      loadCollabCounts(db, 'file'),
    ]);
    res.json({
      file: mapFileRow(updated!, {
        myAccess: access.role || 'owner',
        ownerName: userNames.get(String(updated!.owner_user_id)) || '',
        sharedWithCount: collabCounts.get(id) || 0,
      }),
    });
  });

  app.get('/api/admin/workspace/files/:id/content', requireAdmin, async (req, res) => {
    const db = await getDb();
    await ensureTables(db);
    const caller = getCaller(req);
    const id = String(req.params.id);
    const access = await resolveAccess(db, caller, 'file', id);
    if (!access.allowed) {
      res.status(404).json({ error: 'ファイルが見つかりません。' });
      return;
    }
    const row = await db.queryOne<Record<string, unknown>>(
      'SELECT filename, content_type, content_base64, storage_path FROM workspace_files WHERE id = ? LIMIT 1',
      [id]
    );
    if (!row) {
      res.status(404).json({ error: 'ファイルが見つかりません。' });
      return;
    }
    const contentType = String(row.content_type ?? 'application/octet-stream');
    const wantInline = req.query.inline === '1' && isSafeInlineMime(contentType);
    streamWorkspaceFileResponse(req, res, row, wantInline);
  });

  app.patch('/api/admin/workspace/files/:id', requireAdmin, async (req, res) => {
    const db = await getDb();
    await ensureTables(db);
    const caller = getCaller(req);
    const id = String(req.params.id);
    const access = await resolveAccess(db, caller, 'file', id);
    if (!access.allowed || !access.role) {
      res.status(404).json({ error: 'ファイルが見つかりません。' });
      return;
    }
    if (access.role === 'viewer') {
      res.status(403).json({ error: '閲覧権限のみのため編集できません。' });
      return;
    }
    const existing = await db.queryOne<Record<string, unknown>>(
      'SELECT * FROM workspace_files WHERE id = ? LIMIT 1',
      [id]
    );
    if (!existing) {
      res.status(404).json({ error: 'ファイルが見つかりません。' });
      return;
    }
    const body = req.body && typeof req.body === 'object' ? (req.body as Record<string, unknown>) : {};
    const filename =
      typeof body.filename === 'string' && body.filename.trim()
        ? sanitizeFilename(body.filename)
        : String(existing.filename);
    const folderId =
      body.folderId === null
        ? null
        : typeof body.folderId === 'string'
          ? body.folderId.trim() || null
          : existing.folder_id
            ? String(existing.folder_id)
            : null;
    const isStarred =
      typeof body.isStarred === 'boolean' ? (body.isStarred ? 1 : 0) : Number(existing.is_starred ?? 0);
    const memo =
      typeof body.memo === 'string' ? body.memo.slice(0, 1000) : String(existing.memo ?? '');
    let shareToken = existing.share_token ? String(existing.share_token) : null;
    let shareEnabled = Number(existing.share_enabled);
    let sharePasswordHash = existing.share_password_hash ? String(existing.share_password_hash) : null;
    let shareExpiresAt = existing.share_expires_at ? String(existing.share_expires_at) : null;
    if (access.role === 'owner') {
      if (typeof body.shareEnabled === 'boolean') {
        shareEnabled = body.shareEnabled ? 1 : 0;
        if (body.shareEnabled && !shareToken) shareToken = genShareToken();
      }
      if (body.regenerateShareToken === true) shareToken = genShareToken();
      if (body.clearSharePassword === true) {
        sharePasswordHash = null;
      } else if (typeof body.sharePassword === 'string' && body.sharePassword.trim()) {
        sharePasswordHash = hashSharePassword(body.sharePassword.trim().slice(0, 128));
      }
      if (body.shareExpiresAt === null || body.shareExpiresAt === '') {
        shareExpiresAt = null;
      } else if (typeof body.shareExpiresAt === 'string') {
        shareExpiresAt = body.shareExpiresAt.slice(0, 40);
      }
    }
    const now = new Date().toISOString();
    await db.execute(
      `UPDATE workspace_files
       SET filename = ?, folder_id = ?, is_starred = ?, memo = ?, share_token = ?, share_enabled = ?,
           share_password_hash = ?, share_expires_at = ?, updated_at = ?
       WHERE id = ?`,
      [filename, folderId, isStarred, memo, shareToken, shareEnabled, sharePasswordHash, shareExpiresAt, now, id]
    );
    const [updated, userNames, collabCounts] = await Promise.all([
      db.queryOne<Record<string, unknown>>(
        `SELECT id, owner_user_id, folder_id, filename, content_type, size_bytes, is_starred, memo,
                deleted_at, share_token, share_enabled, share_password_hash, share_expires_at,
                download_count, created_at, updated_at
         FROM workspace_files WHERE id = ?`,
        [id]
      ),
      loadUserNameMap(db),
      loadCollabCounts(db, 'file'),
    ]);
    res.json({
      file: mapFileRow(updated!, {
        myAccess: access.role,
        ownerName: userNames.get(String(updated!.owner_user_id)) || '',
        sharedWithCount: collabCounts.get(id) || 0,
      }),
    });
  });

  app.delete('/api/admin/workspace/files/:id', requireAdmin, async (req, res) => {
    const db = await getDb();
    await ensureTables(db);
    const caller = getCaller(req);
    const id = String(req.params.id);
    const access = await resolveAccess(db, caller, 'file', id);
    if (!access.allowed || access.role === 'viewer') {
      res.status(403).json({ error: '削除権限がありません。' });
      return;
    }
    const permanent = req.query.permanent === '1';
    if (permanent) {
      if (access.role !== 'owner') {
        res.status(403).json({ error: '完全削除権限がありません。' });
        return;
      }
      const frow = await db.queryOne<{ storage_path: string | null }>(
        'SELECT storage_path FROM workspace_files WHERE id = ? LIMIT 1',
        [id]
      );
      await db.execute(
        "DELETE FROM workspace_collaborators WHERE resource_type = 'file' AND resource_id = ?",
        [id]
      );
      await db.execute('DELETE FROM workspace_files WHERE id = ?', [id]);
      if (frow?.storage_path) await safeUnlinkUpload(frow.storage_path);
    } else {
      const now = new Date().toISOString();
      await db.execute('UPDATE workspace_files SET deleted_at = ?, updated_at = ? WHERE id = ?', [
        now,
        now,
        id,
      ]);
    }
    res.json({ ok: true });
  });

  // ===================== PUBLIC SHARED VIEW ENDPOINTS =====================

  app.get('/api/public/shared/:token', async (req, res) => {
    const db = await getDb();
    await ensureTables(db);
    const token = String(req.params.token ?? '').trim();
    if (!token || token.length < 3 || token.length > 128) {
      res.status(404).json({ error: '共有リンクが見つかりません。' });
      return;
    }

    const docRow = await db.queryOne<Record<string, unknown>>(
      'SELECT doc_type, title, content_json, updated_at FROM workspace_documents WHERE share_token = ? AND share_enabled = 1 LIMIT 1',
      [token]
    );
    if (docRow) {
      res.json({
        kind: 'doc',
        title: String(docRow.title),
        docType: String(docRow.doc_type),
        contentJson: String(docRow.content_json),
        updatedAt: String(docRow.updated_at),
      });
      return;
    }

    const pageRow = await db.queryOne<Record<string, unknown>>(
      'SELECT title, icon, cover_color, cover_image, cover_position, settings_json, blocks_json, updated_at FROM workspace_pages WHERE share_token = ? AND share_enabled = 1 LIMIT 1',
      [token]
    );
    if (pageRow) {
      let blocks: SanitizedPageBlock[] = [];
      try {
        blocks = sanitizePageBlocks(JSON.parse(String(pageRow.blocks_json ?? '[]')));
      } catch {
        blocks = [];
      }
      let settings = sanitizePageSettings({});
      try {
        settings = sanitizePageSettings(JSON.parse(String(pageRow.settings_json ?? '{}')));
      } catch {
        settings = sanitizePageSettings({});
      }
      res.json({
        kind: 'page',
        page: {
          title: String(pageRow.title ?? '無題のページ'),
          icon: String(pageRow.icon ?? ''),
          coverColor: String(pageRow.cover_color ?? ''),
          coverImage: String(pageRow.cover_image ?? ''),
          coverPosition: Number.isFinite(Number(pageRow.cover_position))
            ? Math.max(0, Math.min(100, Math.round(Number(pageRow.cover_position))))
            : 50,
          settings,
          blocks,
          updatedAt: String(pageRow.updated_at),
        },
      });
      return;
    }

    const invRow = await db.queryOne<Record<string, unknown>>(
      'SELECT * FROM workspace_invoices WHERE share_token = ? AND share_enabled = 1 LIMIT 1',
      [token]
    );
    if (invRow) {
      res.json({ kind: 'invoice', invoice: mapInvoiceRow(invRow, false) });
      return;
    }

    const fileRow = await db.queryOne<Record<string, unknown>>(
      `SELECT filename, content_type, size_bytes, share_password_hash, share_expires_at, download_count, created_at
       FROM workspace_files WHERE share_token = ? AND share_enabled = 1 AND deleted_at IS NULL LIMIT 1`,
      [token]
    );
    if (fileRow) {
      if (fileRow.share_expires_at && new Date(String(fileRow.share_expires_at)).getTime() < Date.now()) {
        res.status(410).json({ error: 'この共有リンクの有効期限が切れています。' });
        return;
      }
      const pwHash = fileRow.share_password_hash ? String(fileRow.share_password_hash) : null;
      const suppliedPw = String(req.header('x-share-password') || '').trim();
      if (pwHash && !verifySharePassword(suppliedPw, pwHash)) {
        res.json({ kind: 'locked', title: String(fileRow.filename), resourceType: 'file' });
        return;
      }
      res.json({
        kind: 'file',
        file: {
          filename: String(fileRow.filename),
          contentType: String(fileRow.content_type),
          sizeBytes: Number(fileRow.size_bytes ?? 0),
          downloadCount: Number(fileRow.download_count ?? 0),
          shareExpiresAt: fileRow.share_expires_at ? String(fileRow.share_expires_at) : null,
          createdAt: String(fileRow.created_at),
        },
      });
      return;
    }

    res.status(404).json({ error: '共有リンクが無効か、削除されています。' });
  });

  // Direct browser-native inline PDF route (no custom viewer wrapper!)
  app.get('/api/public/shared/:token/pdf', async (req, res) => {
    const db = await getDb();
    await ensureTables(db);
    const token = String(req.params.token ?? '').trim();
    const row = await db.queryOne<Record<string, unknown>>(
      `SELECT id, filename, content_type, content_base64, storage_path, share_password_hash, share_expires_at
       FROM workspace_files WHERE share_token = ? AND share_enabled = 1 AND deleted_at IS NULL LIMIT 1`,
      [token]
    );
    if (!row) {
      res.status(404).type('text/plain').send('共有PDFが見つかりません。');
      return;
    }
    if (row.share_expires_at && new Date(String(row.share_expires_at)).getTime() < Date.now()) {
      res.status(410).type('text/plain').send('この共有リンクの有効期限が切れています。');
      return;
    }
    const pwHash = row.share_password_hash ? String(row.share_password_hash) : null;
    const suppliedPw = String(req.header('x-share-password') || req.query.pw || '').trim();
    if (pwHash && !verifySharePassword(suppliedPw, pwHash)) {
      res.redirect(302, `/shared/${encodeURIComponent(token)}`);
      return;
    }
    if (!req.headers.range || req.headers.range.startsWith('bytes=0-')) {
      await db.execute(
        'UPDATE workspace_files SET download_count = download_count + 1 WHERE id = ?',
        [String(row.id)]
      );
    }
    const contentType = String(row.content_type ?? 'application/octet-stream');
    const inlineOk = isSafeInlineMime(contentType);
    streamWorkspaceFileResponse(req, res, row, inlineOk);
  });

  app.get('/api/public/shared/:token/download', async (req, res) => {
    const db = await getDb();
    await ensureTables(db);
    const token = String(req.params.token ?? '').trim();
    const row = await db.queryOne<Record<string, unknown>>(
      `SELECT id, filename, content_type, content_base64, storage_path, share_password_hash, share_expires_at, download_count
       FROM workspace_files WHERE share_token = ? AND share_enabled = 1 AND deleted_at IS NULL LIMIT 1`,
      [token]
    );
    if (!row) {
      res.status(404).json({ error: '共有ファイルが見つかりません。' });
      return;
    }
    if (row.share_expires_at && new Date(String(row.share_expires_at)).getTime() < Date.now()) {
      res.status(410).json({ error: 'この共有リンクの有効期限が切れています。' });
      return;
    }
    const pwHash = row.share_password_hash ? String(row.share_password_hash) : null;
    const suppliedPw = String(req.header('x-share-password') || req.query.pw || '').trim();
    if (pwHash && !verifySharePassword(suppliedPw, pwHash)) {
      res.status(401).json({ error: 'パスワードが正しくありません。' });
      return;
    }
    if (!req.headers.range || req.headers.range.startsWith('bytes=0-')) {
      await db.execute(
        'UPDATE workspace_files SET download_count = download_count + 1 WHERE id = ?',
        [String(row.id)]
      );
    }
    const contentType = String(row.content_type ?? 'application/octet-stream');
    const wantInline = req.query.inline === '1' && isSafeInlineMime(contentType);
    streamWorkspaceFileResponse(req, res, row, wantInline);
  });

  // Resolve Google Maps short links (maps.app.goo.gl / goo.gl/maps) safely server-side
  app.post('/api/admin/workspace/pages/resolve-map', requireAdmin, async (req, res) => {
    const body = req.body && typeof req.body === 'object' ? (req.body as Record<string, unknown>) : {};
    const rawUrl = typeof body.url === 'string' ? body.url.trim() : '';
    if (!rawUrl) {
      res.status(400).json({ error: 'URLが空です。' });
      return;
    }

    const isAllowedMapHost = (hostname: string): boolean => {
      const h = hostname.toLowerCase();
      return (
        h === 'maps.app.goo.gl' ||
        h === 'goo.gl' ||
        /^((www|maps)\.)?google\.(com|co\.jp|[a-z]{2,3}|com?\.[a-z]{2})$/.test(h)
      );
    };

    try {
      let currentUrl = rawUrl;
      const firstParsed = new URL(currentUrl);
      if (firstParsed.protocol !== 'https:' || !isAllowedMapHost(firstParsed.hostname)) {
        res.status(400).json({ error: 'Google マップの共有URLのみ変換できます。' });
        return;
      }

      for (let hop = 0; hop < 4; hop += 1) {
        const parsed = new URL(currentUrl);
        if (parsed.protocol !== 'https:' || !isAllowedMapHost(parsed.hostname)) {
          break;
        }
        const h = parsed.hostname.toLowerCase();
        if (h !== 'maps.app.goo.gl' && h !== 'goo.gl') {
          res.json({ resolvedUrl: currentUrl });
          return;
        }
        if (h === 'goo.gl' && !parsed.pathname.startsWith('/maps')) {
          res.status(400).json({ error: 'Google マップの短縮URLのみ変換できます。' });
          return;
        }
        const response = await fetch(currentUrl, {
          method: 'GET',
          redirect: 'manual',
          headers: { 'User-Agent': 'Mozilla/5.0' },
          signal: AbortSignal.timeout(5000),
        });
        const location = response.headers.get('location');
        if (!location) {
          break;
        }
        currentUrl = new URL(location, currentUrl).toString();
      }

      const finalParsed = new URL(currentUrl);
      if (
        finalParsed.protocol === 'https:' &&
        /^((www|maps)\.)?google\.(com|co\.jp|[a-z]{2,3}|com?\.[a-z]{2})$/.test(
          finalParsed.hostname.toLowerCase()
        )
      ) {
        res.json({ resolvedUrl: currentUrl });
        return;
      }

      res.status(422).json({ error: '地図URLを展開できませんでした。' });
    } catch {
      res.status(422).json({ error: '地図URLを展開できませんでした。' });
    }
  });

  // ===================== HR PROFILES (人事プロフィール) =====================

  const VALID_HR_EMPLOYMENT_TYPES = new Set([
    'full_time',
    'contract',
    'part_time',
    'contractor',
    'executive',
  ]);
  const VALID_HR_STATUSES = new Set(['active', 'leave', 'retired']);

  const sanitizeStringList = (raw: unknown, maxItems = 40, maxLen = 60): string[] => {
    if (!Array.isArray(raw)) return [];
    const seen = new Set<string>();
    const out: string[] = [];
    for (const item of raw) {
      if (typeof item !== 'string') continue;
      const trimmed = item.trim().slice(0, maxLen);
      if (!trimmed || seen.has(trimmed)) continue;
      seen.add(trimmed);
      out.push(trimmed);
      if (out.length >= maxItems) break;
    }
    return out;
  };

  const sanitizeCareerHistory = (raw: unknown) => {
    if (!Array.isArray(raw)) return [];
    return raw
      .slice(0, 80)
      .map((item, idx) => {
        const obj = item && typeof item === 'object' ? (item as Record<string, unknown>) : {};
        return {
          id:
            typeof obj.id === 'string' && obj.id.trim()
              ? obj.id.trim().slice(0, 64)
              : `ch_${idx + 1}`,
          date: typeof obj.date === 'string' ? obj.date.trim().slice(0, 20) : '',
          category: typeof obj.category === 'string' ? obj.category.trim().slice(0, 40) : '',
          description: typeof obj.description === 'string' ? obj.description.trim().slice(0, 400) : '',
        };
      })
      .filter((entry) => entry.date || entry.category || entry.description);
  };

  const sanitizeHrAvatarUrl = (raw: unknown): string | null => {
    if (typeof raw !== 'string') return null;
    const trimmed = raw.trim();
    if (!trimmed || trimmed.length > 2_000_000) return null;
    return isSafeSealDataUrl(trimmed);
  };

  const parseJsonArraySafe = <T,>(raw: unknown, fallback: T[]): T[] => {
    try {
      const parsed = JSON.parse(String(raw ?? '[]'));
      return Array.isArray(parsed) ? (parsed as T[]) : fallback;
    } catch {
      return fallback;
    }
  };

  const mapHrProfileRow = (
    row: Record<string, unknown>,
    caller: AuthenticatedAdmin
  ) => {
    const isOwner = caller.role === 'owner';
    const isSelf =
      (row.linked_user_id && String(row.linked_user_id) === caller.id) ||
      String(row.owner_user_id) === caller.id;
    const canViewPrivate = isOwner || Boolean(isSelf);
    const canEdit = isOwner || Boolean(isSelf);
    const canDelete = isOwner || (!row.linked_user_id && String(row.owner_user_id) === caller.id);
    const empType = String(row.employment_type ?? 'full_time');
    const st = String(row.status ?? 'active');
    return {
      id: String(row.id),
      ownerUserId: String(row.owner_user_id ?? ''),
      linkedUserId: row.linked_user_id ? String(row.linked_user_id) : null,
      employeeCode: String(row.employee_code ?? ''),
      fullName: String(row.full_name ?? ''),
      fullNameKana: String(row.full_name_kana ?? ''),
      fullNameEn: String(row.full_name_en ?? ''),
      avatarUrl: sanitizeHrAvatarUrl(row.avatar_url),
      department: String(row.department ?? ''),
      jobTitle: String(row.job_title ?? ''),
      employmentType: VALID_HR_EMPLOYMENT_TYPES.has(empType) ? empType : 'full_time',
      status: VALID_HR_STATUSES.has(st) ? st : 'active',
      hireDate: String(row.hire_date ?? ''),
      birthDate: canViewPrivate ? String(row.birth_date ?? '') : '',
      workLocation: String(row.work_location ?? ''),
      managerName: String(row.manager_name ?? ''),
      email: String(row.email ?? ''),
      phone: String(row.phone ?? ''),
      chatHandle: String(row.chat_handle ?? ''),
      emergencyContact: canViewPrivate ? String(row.emergency_contact ?? '') : '',
      bio: String(row.bio ?? ''),
      skills: sanitizeStringList(parseJsonArraySafe<string>(row.skills_json, [])),
      certifications: sanitizeStringList(parseJsonArraySafe<string>(row.certifications_json, [])),
      careerHistory: sanitizeCareerHistory(parseJsonArraySafe<unknown>(row.career_history_json, [])),
      privateHrNote: isOwner ? String(row.private_hr_note ?? '') : '',
      isStarred: Boolean(Number(row.is_starred ?? 0)),
      canEdit,
      canDelete,
      canViewPrivate,
      canEditHrNote: isOwner,
      createdAt: String(row.created_at ?? ''),
      updatedAt: String(row.updated_at ?? ''),
    };
  };

  app.get('/api/admin/workspace/hr-profiles', requireAdmin, async (req, res) => {
    const db = await getDb();
    await ensureTables(db);
    const caller = getCaller(req);
    const [rows, portalUsers] = await Promise.all([
      db.queryAll<Record<string, unknown>>(
        `SELECT * FROM workspace_hr_profiles ORDER BY is_starred DESC, employee_code ASC, full_name_kana ASC, full_name ASC`
      ),
      db
        .queryAll<{
          id: string;
          email: string;
          display_name: string;
          avatar_url: string | null;
          role: string;
        }>(
          'SELECT id, email, display_name, avatar_url, role FROM admin_users WHERE is_active = 1 ORDER BY email ASC'
        )
        .catch(() => []),
    ]);

    res.json({
      profiles: rows.map((r) => mapHrProfileRow(r, caller)),
      portalUsers: portalUsers.map((u) => ({
        id: String(u.id),
        email: String(u.email),
        displayName: String(u.display_name || u.email),
        avatarUrl: sanitizeHrAvatarUrl(u.avatar_url),
        role: u.role === 'owner' ? 'owner' : 'admin',
      })),
      isOwner: caller.role === 'owner',
    });
  });

  app.post('/api/admin/workspace/hr-profiles', requireAdmin, async (req, res) => {
    const db = await getDb();
    await ensureTables(db);
    const caller = getCaller(req);
    const isOwner = caller.role === 'owner';
    const body = req.body && typeof req.body === 'object' ? (req.body as Record<string, unknown>) : {};

    const fullName = typeof body.fullName === 'string' ? body.fullName.trim().slice(0, 80) : '';
    if (!fullName) {
      res.status(400).json({ error: '氏名を入力してください。' });
      return;
    }

    const linkedUserId = isOwner
      ? typeof body.linkedUserId === 'string' && body.linkedUserId.trim()
        ? body.linkedUserId.trim().slice(0, 80)
        : null
      : caller.id;

    if (!isOwner) {
      const existingSelf = await db.queryOne<{ id: string }>(
        'SELECT id FROM workspace_hr_profiles WHERE linked_user_id = ? LIMIT 1',
        [caller.id]
      );
      if (existingSelf) {
        res.status(409).json({ error: 'ご自身のプロフィールは既に登録されています。編集画面から更新してください。' });
        return;
      }
    }

    const employmentType =
      typeof body.employmentType === 'string' && VALID_HR_EMPLOYMENT_TYPES.has(body.employmentType)
        ? body.employmentType
        : 'full_time';
    const status =
      isOwner && typeof body.status === 'string' && VALID_HR_STATUSES.has(body.status)
        ? body.status
        : 'active';

    let avatarUrl: string | null = null;
    if (typeof body.avatarUrl === 'string' && body.avatarUrl.trim()) {
      avatarUrl = sanitizeHrAvatarUrl(body.avatarUrl);
      if (!avatarUrl) {
        res.status(400).json({ error: 'プロフィール画像は1.5MB以下のPNG/JPEG/WebP/GIF形式のみ指定できます。' });
        return;
      }
    }

    const id = `whr_${crypto.randomUUID()}`;
    const now = new Date().toISOString();
    await db.execute(
      `INSERT INTO workspace_hr_profiles (
        id, owner_user_id, linked_user_id, employee_code, full_name, full_name_kana, full_name_en, avatar_url,
        department, job_title, employment_type, status, hire_date, birth_date, work_location,
        manager_name, email, phone, chat_handle, emergency_contact, bio, skills_json,
        certifications_json, career_history_json, private_hr_note, is_starred, created_at, updated_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [
        id,
        caller.id,
        linkedUserId,
        typeof body.employeeCode === 'string' ? body.employeeCode.trim().slice(0, 40) : '',
        fullName,
        typeof body.fullNameKana === 'string' ? body.fullNameKana.trim().slice(0, 80) : '',
        typeof body.fullNameEn === 'string' ? body.fullNameEn.trim().slice(0, 100) : '',
        avatarUrl,
        typeof body.department === 'string' ? body.department.trim().slice(0, 80) : '',
        typeof body.jobTitle === 'string' ? body.jobTitle.trim().slice(0, 80) : '',
        employmentType,
        status,
        typeof body.hireDate === 'string' ? body.hireDate.trim().slice(0, 20) : '',
        typeof body.birthDate === 'string' ? body.birthDate.trim().slice(0, 20) : '',
        typeof body.workLocation === 'string' ? body.workLocation.trim().slice(0, 80) : '',
        typeof body.managerName === 'string' ? body.managerName.trim().slice(0, 80) : '',
        typeof body.email === 'string' ? body.email.trim().slice(0, 120) : '',
        typeof body.phone === 'string' ? body.phone.trim().slice(0, 60) : '',
        typeof body.chatHandle === 'string' ? body.chatHandle.trim().slice(0, 80) : '',
        typeof body.emergencyContact === 'string' ? body.emergencyContact.trim().slice(0, 200) : '',
        typeof body.bio === 'string' ? body.bio.trim().slice(0, 2000) : '',
        JSON.stringify(sanitizeStringList(body.skills)),
        JSON.stringify(sanitizeStringList(body.certifications)),
        JSON.stringify(sanitizeCareerHistory(body.careerHistory)),
        isOwner && typeof body.privateHrNote === 'string' ? body.privateHrNote.slice(0, 4000) : '',
        body.isStarred ? 1 : 0,
        now,
        now,
      ]
    );
    const created = await db.queryOne<Record<string, unknown>>(
      'SELECT * FROM workspace_hr_profiles WHERE id = ? LIMIT 1',
      [id]
    );
    res.status(201).json({ profile: mapHrProfileRow(created!, caller) });
  });

  app.put('/api/admin/workspace/hr-profiles/:id', requireAdmin, async (req, res) => {
    const db = await getDb();
    await ensureTables(db);
    const caller = getCaller(req);
    const isOwner = caller.role === 'owner';
    const id = String(req.params.id ?? '').trim();
    const existing = await db.queryOne<Record<string, unknown>>(
      'SELECT * FROM workspace_hr_profiles WHERE id = ? LIMIT 1',
      [id]
    );
    if (!existing) {
      res.status(404).json({ error: 'プロフィールが見つかりません。' });
      return;
    }
    const isSelf =
      (existing.linked_user_id && String(existing.linked_user_id) === caller.id) ||
      String(existing.owner_user_id) === caller.id;
    if (!isOwner && !isSelf) {
      res.status(403).json({ error: 'このプロフィールを編集する権限がありません。' });
      return;
    }

    const body = req.body && typeof req.body === 'object' ? (req.body as Record<string, unknown>) : {};
    const fullName =
      body.fullName !== undefined
        ? typeof body.fullName === 'string'
          ? body.fullName.trim().slice(0, 80)
          : ''
        : String(existing.full_name ?? '');
    if (!fullName) {
      res.status(400).json({ error: '氏名を入力してください。' });
      return;
    }

    let avatarUrl = sanitizeHrAvatarUrl(existing.avatar_url);
    if (body.avatarUrl === null || body.avatarUrl === '') {
      avatarUrl = null;
    } else if (body.avatarUrl !== undefined) {
      const checked = sanitizeHrAvatarUrl(body.avatarUrl);
      if (!checked) {
        res.status(400).json({ error: 'プロフィール画像は1.5MB以下のPNG/JPEG/WebP/GIF形式のみ指定できます。' });
        return;
      }
      avatarUrl = checked;
    }

    const linkedUserId = isOwner
      ? body.linkedUserId === null || body.linkedUserId === ''
        ? null
        : typeof body.linkedUserId === 'string'
          ? body.linkedUserId.trim().slice(0, 80)
          : existing.linked_user_id
            ? String(existing.linked_user_id)
            : null
      : existing.linked_user_id
        ? String(existing.linked_user_id)
        : null;

    const employeeCode =
      isOwner && typeof body.employeeCode === 'string'
        ? body.employeeCode.trim().slice(0, 40)
        : String(existing.employee_code ?? '');
    const employmentType =
      isOwner &&
      typeof body.employmentType === 'string' &&
      VALID_HR_EMPLOYMENT_TYPES.has(body.employmentType)
        ? body.employmentType
        : String(existing.employment_type ?? 'full_time');
    const status =
      isOwner && typeof body.status === 'string' && VALID_HR_STATUSES.has(body.status)
        ? body.status
        : String(existing.status ?? 'active');
    const hireDate =
      isOwner && typeof body.hireDate === 'string'
        ? body.hireDate.trim().slice(0, 20)
        : String(existing.hire_date ?? '');
    const privateHrNote =
      isOwner && typeof body.privateHrNote === 'string'
        ? body.privateHrNote.slice(0, 4000)
        : String(existing.private_hr_note ?? '');

    const now = new Date().toISOString();
    await db.execute(
      `UPDATE workspace_hr_profiles
       SET linked_user_id = ?, employee_code = ?, full_name = ?, full_name_kana = ?, full_name_en = ?, avatar_url = ?,
           department = ?, job_title = ?, employment_type = ?, status = ?, hire_date = ?,
           birth_date = ?, work_location = ?, manager_name = ?, email = ?, phone = ?,
           chat_handle = ?, emergency_contact = ?, bio = ?, skills_json = ?,
           certifications_json = ?, career_history_json = ?, private_hr_note = ?,
           is_starred = ?, updated_at = ?
       WHERE id = ?`,
      [
        linkedUserId,
        employeeCode,
        fullName,
        body.fullNameKana !== undefined && typeof body.fullNameKana === 'string'
          ? body.fullNameKana.trim().slice(0, 80)
          : String(existing.full_name_kana ?? ''),
        body.fullNameEn !== undefined && typeof body.fullNameEn === 'string'
          ? body.fullNameEn.trim().slice(0, 100)
          : String(existing.full_name_en ?? ''),
        avatarUrl,
        body.department !== undefined && typeof body.department === 'string'
          ? body.department.trim().slice(0, 80)
          : String(existing.department ?? ''),
        body.jobTitle !== undefined && typeof body.jobTitle === 'string'
          ? body.jobTitle.trim().slice(0, 80)
          : String(existing.job_title ?? ''),
        employmentType,
        status,
        hireDate,
        body.birthDate !== undefined && typeof body.birthDate === 'string'
          ? body.birthDate.trim().slice(0, 20)
          : String(existing.birth_date ?? ''),
        body.workLocation !== undefined && typeof body.workLocation === 'string'
          ? body.workLocation.trim().slice(0, 80)
          : String(existing.work_location ?? ''),
        body.managerName !== undefined && typeof body.managerName === 'string'
          ? body.managerName.trim().slice(0, 80)
          : String(existing.manager_name ?? ''),
        body.email !== undefined && typeof body.email === 'string'
          ? body.email.trim().slice(0, 120)
          : String(existing.email ?? ''),
        body.phone !== undefined && typeof body.phone === 'string'
          ? body.phone.trim().slice(0, 60)
          : String(existing.phone ?? ''),
        body.chatHandle !== undefined && typeof body.chatHandle === 'string'
          ? body.chatHandle.trim().slice(0, 80)
          : String(existing.chat_handle ?? ''),
        body.emergencyContact !== undefined && typeof body.emergencyContact === 'string'
          ? body.emergencyContact.trim().slice(0, 200)
          : String(existing.emergency_contact ?? ''),
        body.bio !== undefined && typeof body.bio === 'string'
          ? body.bio.trim().slice(0, 2000)
          : String(existing.bio ?? ''),
        body.skills !== undefined
          ? JSON.stringify(sanitizeStringList(body.skills))
          : String(existing.skills_json ?? '[]'),
        body.certifications !== undefined
          ? JSON.stringify(sanitizeStringList(body.certifications))
          : String(existing.certifications_json ?? '[]'),
        body.careerHistory !== undefined
          ? JSON.stringify(sanitizeCareerHistory(body.careerHistory))
          : String(existing.career_history_json ?? '[]'),
        privateHrNote,
        typeof body.isStarred === 'boolean'
          ? body.isStarred
            ? 1
            : 0
          : Number(existing.is_starred ?? 0),
        now,
        id,
      ]
    );

    const updated = await db.queryOne<Record<string, unknown>>(
      'SELECT * FROM workspace_hr_profiles WHERE id = ? LIMIT 1',
      [id]
    );
    res.json({ profile: mapHrProfileRow(updated!, caller) });
  });

  app.delete('/api/admin/workspace/hr-profiles/:id', requireAdmin, async (req, res) => {
    const db = await getDb();
    await ensureTables(db);
    const caller = getCaller(req);
    const id = String(req.params.id ?? '').trim();
    const existing = await db.queryOne<Record<string, unknown>>(
      'SELECT id, owner_user_id, linked_user_id FROM workspace_hr_profiles WHERE id = ? LIMIT 1',
      [id]
    );
    if (!existing) {
      res.status(404).json({ error: 'プロフィールが見つかりません。' });
      return;
    }
    const canDelete =
      caller.role === 'owner' ||
      (!existing.linked_user_id && String(existing.owner_user_id) === caller.id);
    if (!canDelete) {
      res.status(403).json({ error: '削除権限がありません。' });
      return;
    }
    await db.execute('DELETE FROM workspace_hr_profiles WHERE id = ?', [id]);
    res.json({ ok: true });
  });
}
