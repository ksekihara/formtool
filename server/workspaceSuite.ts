import crypto from 'node:crypto';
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
const MAX_UPLOAD_BYTES = 15 * 1024 * 1024; // 15 MB per file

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
        size_bytes INTEGER NOT NULL DEFAULT 0,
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

    // Safe forward migrations for existing installations
    await tryAddColumn(db, "ALTER TABLE workspace_invoices ADD COLUMN tax_mode TEXT NOT NULL DEFAULT 'exclusive'");
    await tryAddColumn(db, "ALTER TABLE workspace_invoices ADD COLUMN tax_rounding TEXT NOT NULL DEFAULT 'floor'");
    await tryAddColumn(db, 'ALTER TABLE workspace_folders ADD COLUMN is_starred INTEGER NOT NULL DEFAULT 0');
    await tryAddColumn(db, "ALTER TABLE workspace_folders ADD COLUMN color TEXT NOT NULL DEFAULT ''");
    await tryAddColumn(db, 'ALTER TABLE workspace_folders ADD COLUMN deleted_at TEXT');
    await tryAddColumn(db, 'ALTER TABLE workspace_files ADD COLUMN is_starred INTEGER NOT NULL DEFAULT 0');
    await tryAddColumn(db, "ALTER TABLE workspace_files ADD COLUMN memo TEXT NOT NULL DEFAULT ''");
    await tryAddColumn(db, 'ALTER TABLE workspace_files ADD COLUMN deleted_at TEXT');
    await tryAddColumn(db, "ALTER TABLE workspace_pages ADD COLUMN icon TEXT NOT NULL DEFAULT ''");
    await tryAddColumn(db, "ALTER TABLE workspace_pages ADD COLUMN cover_image TEXT NOT NULL DEFAULT ''");
    await tryAddColumn(db, 'ALTER TABLE workspace_pages ADD COLUMN cover_position INTEGER NOT NULL DEFAULT 50');
    await tryAddColumn(db, "ALTER TABLE workspace_pages ADD COLUMN settings_json TEXT NOT NULL DEFAULT '{}'");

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
      res.status(400).json({ error: 'ファイルサイズは15MB以下にしてください。' });
      return;
    }
    const folderId =
      typeof body.folderId === 'string' && body.folderId.trim() ? body.folderId.trim() : null;
    const id = `wfile_${crypto.randomUUID()}`;
    const now = new Date().toISOString();
    await db.execute(
      `INSERT INTO workspace_files (
        id, owner_user_id, folder_id, filename, content_type, size_bytes, content_base64,
        is_starred, memo, share_token, share_enabled, share_password_hash, share_expires_at,
        download_count, created_at, updated_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, 0, '', NULL, 0, NULL, NULL, 0, ?, ?)`,
      [id, caller.id, folderId, filename, contentType, buf.length, buf.toString('base64'), now, now]
    );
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
        await db.execute(
          "DELETE FROM workspace_collaborators WHERE resource_type = 'file' AND resource_id = ?",
          [id]
        );
        await db.execute('DELETE FROM workspace_files WHERE id = ?', [id]);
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
    const trashedFiles = await db.queryAll<{ id: string }>(
      `SELECT id FROM workspace_files WHERE deleted_at IS NOT NULL AND ${whereOwner}`,
      params
    );
    for (const f of trashedFiles) {
      await db.execute("DELETE FROM workspace_collaborators WHERE resource_type = 'file' AND resource_id = ?", [f.id]);
      await db.execute('DELETE FROM workspace_files WHERE id = ?', [f.id]);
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
    const now = new Date().toISOString();
    await db.execute(
      `INSERT INTO workspace_files (
        id, owner_user_id, folder_id, filename, content_type, size_bytes, content_base64,
        is_starred, memo, deleted_at, share_token, share_enabled, share_password_hash, share_expires_at,
        download_count, created_at, updated_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, 0, ?, NULL, NULL, 0, NULL, NULL, 0, ?, ?)`,
      [
        newId,
        caller.id,
        src.folder_id ?? null,
        sanitizeFilename(copyName),
        String(src.content_type ?? 'application/octet-stream'),
        Number(src.size_bytes ?? 0),
        String(src.content_base64 ?? ''),
        String(src.memo ?? ''),
        now,
        now,
      ]
    );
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
      'SELECT filename, content_type, content_base64 FROM workspace_files WHERE id = ? LIMIT 1',
      [id]
    );
    if (!row) {
      res.status(404).json({ error: 'ファイルが見つかりません。' });
      return;
    }
    const contentType = String(row.content_type ?? 'application/octet-stream');
    const filename = String(row.filename ?? 'file');
    const wantInline = req.query.inline === '1' && isSafeInlineMime(contentType);
    const buf = Buffer.from(String(row.content_base64 ?? ''), 'base64');
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Content-Type', wantInline ? contentType : 'application/octet-stream');
    res.setHeader('Content-Disposition', buildContentDisposition(filename, wantInline));
    res.send(buf);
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
      await db.execute(
        "DELETE FROM workspace_collaborators WHERE resource_type = 'file' AND resource_id = ?",
        [id]
      );
      await db.execute('DELETE FROM workspace_files WHERE id = ?', [id]);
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
      `SELECT id, filename, content_type, content_base64, share_password_hash, share_expires_at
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
    await db.execute(
      'UPDATE workspace_files SET download_count = download_count + 1 WHERE id = ?',
      [String(row.id)]
    );
    const contentType = String(row.content_type ?? 'application/octet-stream');
    const filename = String(row.filename ?? 'document.pdf');
    const inlineOk = isSafeInlineMime(contentType);
    const buf = Buffer.from(String(row.content_base64 ?? ''), 'base64');
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Content-Type', inlineOk ? contentType : 'application/octet-stream');
    res.setHeader('Content-Disposition', buildContentDisposition(filename, inlineOk));
    res.send(buf);
  });

  app.get('/api/public/shared/:token/download', async (req, res) => {
    const db = await getDb();
    await ensureTables(db);
    const token = String(req.params.token ?? '').trim();
    const row = await db.queryOne<Record<string, unknown>>(
      `SELECT id, filename, content_type, content_base64, share_password_hash, share_expires_at, download_count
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
    await db.execute(
      'UPDATE workspace_files SET download_count = download_count + 1 WHERE id = ?',
      [String(row.id)]
    );
    const contentType = String(row.content_type ?? 'application/octet-stream');
    const filename = String(row.filename ?? 'file');
    const wantInline = req.query.inline === '1' && isSafeInlineMime(contentType);
    const buf = Buffer.from(String(row.content_base64 ?? ''), 'base64');
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Content-Type', wantInline ? contentType : 'application/octet-stream');
    res.setHeader('Content-Disposition', buildContentDisposition(filename, wantInline));
    res.send(buf);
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
}
