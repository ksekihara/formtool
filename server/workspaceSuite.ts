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
type InvoiceType = 'invoice' | 'receipt';
type InvoiceStatus = 'draft' | 'issued' | 'paid' | 'cancelled';

const VALID_DOC_TYPES = new Set<DocType>(['doc', 'sheet', 'slide']);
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

function computeInvoiceTotals(
  rawItems: unknown[]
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
  const items = rawItems.slice(0, 200).map((raw, idx) => {
    const obj = raw && typeof raw === 'object' ? (raw as Record<string, unknown>) : {};
    const quantity = Number.isFinite(Number(obj.quantity)) ? Math.max(0, Number(obj.quantity)) : 0;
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
  const subtotalAmount = sub0 + sub8 + sub10;
  const tax8Amount = Math.floor(sub8 * 0.08);
  const tax10Amount = Math.floor(sub10 * 0.1);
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

export function registerWorkspaceSuiteRoutes(
  app: express.Express,
  deps: WorkspaceSuiteDeps
): void {
  const { getDb, requireAdmin, loadIssuerDefaults } = deps;
  const ensuredDbs = new WeakSet<DbAdapter>();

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
        share_token TEXT,
        share_enabled INTEGER NOT NULL DEFAULT 0,
        share_password_hash TEXT,
        share_expires_at TEXT,
        download_count INTEGER NOT NULL DEFAULT 0,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL
      )
    `);
    ensuredDbs.add(db);
  }

  function mapDocRow(row: Record<string, unknown>, includeContent = false) {
    const base = {
      id: String(row.id),
      docType: (VALID_DOC_TYPES.has(String(row.doc_type) as DocType)
        ? String(row.doc_type)
        : 'doc') as DocType,
      title: String(row.title ?? '無題'),
      isStarred: Boolean(Number(row.is_starred)),
      shareToken: row.share_token ? String(row.share_token) : null,
      shareEnabled: Boolean(Number(row.share_enabled)),
      createdAt: String(row.created_at),
      updatedAt: String(row.updated_at),
    };
    if (includeContent) {
      return { ...base, contentJson: String(row.content_json ?? '{}') };
    }
    return base;
  }

  function mapInvoiceRow(row: Record<string, unknown>, includeShare = true) {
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
      subtotalAmount: Number(row.subtotal_amount ?? 0),
      tax8Amount: Number(row.tax_8_amount ?? 0),
      tax10Amount: Number(row.tax_10_amount ?? 0),
      totalAmount: Number(row.total_amount ?? 0),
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

  function mapFileRow(row: Record<string, unknown>) {
    return {
      id: String(row.id),
      folderId: row.folder_id ? String(row.folder_id) : null,
      filename: String(row.filename ?? 'file'),
      contentType: String(row.content_type ?? 'application/octet-stream'),
      sizeBytes: Number(row.size_bytes ?? 0),
      shareToken: row.share_token ? String(row.share_token) : null,
      shareEnabled: Boolean(Number(row.share_enabled)),
      hasSharePassword: Boolean(row.share_password_hash),
      shareExpiresAt: row.share_expires_at ? String(row.share_expires_at) : null,
      downloadCount: Number(row.download_count ?? 0),
      createdAt: String(row.created_at),
      updatedAt: String(row.updated_at),
    };
  }

  // ===================== DOCS / SHEETS / SLIDES =====================

  app.get('/api/admin/workspace/documents', requireAdmin, async (req, res) => {
    const db = await getDb();
    await ensureTables(db);
    const caller = getCaller(req);
    const rawType = String(req.query.type ?? '');
    if (VALID_DOC_TYPES.has(rawType as DocType)) {
      const rows = await db.queryAll<Record<string, unknown>>(
        `SELECT id, owner_user_id, doc_type, title, is_starred, share_token, share_enabled, created_at, updated_at
         FROM workspace_documents
         WHERE owner_user_id = ? AND doc_type = ?
         ORDER BY is_starred DESC, updated_at DESC`,
        [caller.id, rawType]
      );
      res.json({ documents: rows.map((r) => mapDocRow(r, false)) });
      return;
    }
    const rows = await db.queryAll<Record<string, unknown>>(
      `SELECT id, owner_user_id, doc_type, title, is_starred, share_token, share_enabled, created_at, updated_at
       FROM workspace_documents
       WHERE owner_user_id = ?
       ORDER BY is_starred DESC, updated_at DESC`,
      [caller.id]
    );
    res.json({ documents: rows.map((r) => mapDocRow(r, false)) });
  });

  app.get('/api/admin/workspace/documents/:id', requireAdmin, async (req, res) => {
    const db = await getDb();
    await ensureTables(db);
    const caller = getCaller(req);
    const row = await db.queryOne<Record<string, unknown>>(
      'SELECT * FROM workspace_documents WHERE id = ? AND owner_user_id = ? LIMIT 1',
      [String(req.params.id), caller.id]
    );
    if (!row) {
      res.status(404).json({ error: 'ドキュメントが見つかりません。' });
      return;
    }
    res.json({ document: mapDocRow(row, true) });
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
      typeof body.contentJson === 'string' && body.contentJson.length < 5_000_000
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
    res.status(201).json({ document: mapDocRow(created!, true) });
  });

  app.put('/api/admin/workspace/documents/:id', requireAdmin, async (req, res) => {
    const db = await getDb();
    await ensureTables(db);
    const caller = getCaller(req);
    const id = String(req.params.id);
    const existing = await db.queryOne<Record<string, unknown>>(
      'SELECT * FROM workspace_documents WHERE id = ? AND owner_user_id = ? LIMIT 1',
      [id, caller.id]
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
        ? body.contentJson.slice(0, 5_000_000)
        : String(existing.content_json);
    const isStarred =
      typeof body.isStarred === 'boolean' ? (body.isStarred ? 1 : 0) : Number(existing.is_starred);
    let shareToken = existing.share_token ? String(existing.share_token) : null;
    let shareEnabled = Number(existing.share_enabled);
    if (typeof body.shareEnabled === 'boolean') {
      shareEnabled = body.shareEnabled ? 1 : 0;
      if (body.shareEnabled && !shareToken) {
        shareToken = genShareToken();
      }
    }
    if (body.regenerateShareToken === true) {
      shareToken = genShareToken();
    }
    const now = new Date().toISOString();
    await db.execute(
      `UPDATE workspace_documents
       SET title = ?, content_json = ?, is_starred = ?, share_token = ?, share_enabled = ?, updated_at = ?
       WHERE id = ? AND owner_user_id = ?`,
      [title, contentJson, isStarred, shareToken, shareEnabled, now, id, caller.id]
    );
    const updated = await db.queryOne<Record<string, unknown>>(
      'SELECT * FROM workspace_documents WHERE id = ?',
      [id]
    );
    res.json({ document: mapDocRow(updated!, true) });
  });

  app.delete('/api/admin/workspace/documents/:id', requireAdmin, async (req, res) => {
    const db = await getDb();
    await ensureTables(db);
    const caller = getCaller(req);
    await db.execute(
      'DELETE FROM workspace_documents WHERE id = ? AND owner_user_id = ?',
      [String(req.params.id), caller.id]
    );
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
    if (VALID_INVOICE_TYPES.has(rawType as InvoiceType)) {
      const rows = await db.queryAll<Record<string, unknown>>(
        `SELECT * FROM workspace_invoices
         WHERE owner_user_id = ? AND invoice_type = ?
         ORDER BY issue_date DESC, created_at DESC`,
        [caller.id, rawType]
      );
      res.json({ invoices: rows.map((r) => mapInvoiceRow(r, true)) });
      return;
    }
    const rows = await db.queryAll<Record<string, unknown>>(
      `SELECT * FROM workspace_invoices
       WHERE owner_user_id = ?
       ORDER BY issue_date DESC, created_at DESC`,
      [caller.id]
    );
    res.json({ invoices: rows.map((r) => mapInvoiceRow(r, true)) });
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
    const totals = computeInvoiceTotals(Array.isArray(body.items) ? body.items : []);
    const issuerDefaults = await loadIssuerDefaults(db);

    const id = `winv_${crypto.randomUUID()}`;
    const now = new Date().toISOString();
    await db.execute(
      `INSERT INTO workspace_invoices (
        id, owner_user_id, invoice_type, doc_number, status, issue_date, due_date,
        recipient_name, recipient_address, recipient_email, subject, items_json,
        notes, bank_info, issuer_name, issuer_address, issuer_phone, issuer_reg_number,
        seal_data_url, payment_method, proviso,
        subtotal_amount, tax_8_amount, tax_10_amount, total_amount,
        share_token, share_enabled, created_at, updated_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, NULL, 0, ?, ?)`,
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
    res.status(201).json({ invoice: mapInvoiceRow(created!, true) });
  });

  app.put('/api/admin/workspace/invoices/:id', requireAdmin, async (req, res) => {
    const db = await getDb();
    await ensureTables(db);
    const caller = getCaller(req);
    const id = String(req.params.id);
    const existing = await db.queryOne<Record<string, unknown>>(
      'SELECT * FROM workspace_invoices WHERE id = ? AND owner_user_id = ? LIMIT 1',
      [id, caller.id]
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
    const totals = computeInvoiceTotals(rawItems);
    let shareToken = existing.share_token ? String(existing.share_token) : null;
    let shareEnabled = Number(existing.share_enabled);
    if (typeof body.shareEnabled === 'boolean') {
      shareEnabled = body.shareEnabled ? 1 : 0;
      if (body.shareEnabled && !shareToken) shareToken = genShareToken();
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
           seal_data_url = ?, payment_method = ?, proviso = ?,
           subtotal_amount = ?, tax_8_amount = ?, tax_10_amount = ?, total_amount = ?,
           share_token = ?, share_enabled = ?, updated_at = ?
       WHERE id = ? AND owner_user_id = ?`,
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
        totals.subtotalAmount,
        totals.tax8Amount,
        totals.tax10Amount,
        totals.totalAmount,
        shareToken,
        shareEnabled,
        now,
        id,
        caller.id,
      ]
    );
    const updated = await db.queryOne<Record<string, unknown>>(
      'SELECT * FROM workspace_invoices WHERE id = ?',
      [id]
    );
    res.json({ invoice: mapInvoiceRow(updated!, true) });
  });

  app.delete('/api/admin/workspace/invoices/:id', requireAdmin, async (req, res) => {
    const db = await getDb();
    await ensureTables(db);
    const caller = getCaller(req);
    await db.execute(
      'DELETE FROM workspace_invoices WHERE id = ? AND owner_user_id = ?',
      [String(req.params.id), caller.id]
    );
    res.json({ ok: true });
  });

  // ===================== FILE MANAGER & SHARING =====================

  app.get('/api/admin/workspace/files', requireAdmin, async (req, res) => {
    const db = await getDb();
    await ensureTables(db);
    const caller = getCaller(req);
    const folders = await db.queryAll<Record<string, unknown>>(
      'SELECT * FROM workspace_folders WHERE owner_user_id = ? ORDER BY name ASC',
      [caller.id]
    );
    const files = await db.queryAll<Record<string, unknown>>(
      `SELECT id, owner_user_id, folder_id, filename, content_type, size_bytes,
              share_token, share_enabled, share_password_hash, share_expires_at,
              download_count, created_at, updated_at
       FROM workspace_files
       WHERE owner_user_id = ?
       ORDER BY created_at DESC`,
      [caller.id]
    );
    res.json({
      folders: folders.map((f) => ({
        id: String(f.id),
        name: String(f.name),
        parentId: f.parent_id ? String(f.parent_id) : null,
        createdAt: String(f.created_at),
        updatedAt: String(f.updated_at),
      })),
      files: files.map(mapFileRow),
    });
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
    const id = `wfld_${crypto.randomUUID()}`;
    const now = new Date().toISOString();
    await db.execute(
      'INSERT INTO workspace_folders (id, owner_user_id, name, parent_id, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?)',
      [id, caller.id, name, parentId, now, now]
    );
    res.status(201).json({ folder: { id, name, parentId, createdAt: now, updatedAt: now } });
  });

  app.patch('/api/admin/workspace/folders/:id', requireAdmin, async (req, res) => {
    const db = await getDb();
    await ensureTables(db);
    const caller = getCaller(req);
    const body = req.body && typeof req.body === 'object' ? (req.body as Record<string, unknown>) : {};
    const name = typeof body.name === 'string' ? body.name.trim().slice(0, 100) : '';
    if (!name) {
      res.status(400).json({ error: 'フォルダ名を入力してください。' });
      return;
    }
    const now = new Date().toISOString();
    await db.execute(
      'UPDATE workspace_folders SET name = ?, updated_at = ? WHERE id = ? AND owner_user_id = ?',
      [name, now, String(req.params.id), caller.id]
    );
    res.json({ ok: true });
  });

  app.delete('/api/admin/workspace/folders/:id', requireAdmin, async (req, res) => {
    const db = await getDb();
    await ensureTables(db);
    const caller = getCaller(req);
    const folderId = String(req.params.id);
    // Move contained files and child folders up to root instead of deleting user data unexpectedly
    await db.execute(
      'UPDATE workspace_files SET folder_id = NULL WHERE folder_id = ? AND owner_user_id = ?',
      [folderId, caller.id]
    );
    await db.execute(
      'UPDATE workspace_folders SET parent_id = NULL WHERE parent_id = ? AND owner_user_id = ?',
      [folderId, caller.id]
    );
    await db.execute(
      'DELETE FROM workspace_folders WHERE id = ? AND owner_user_id = ?',
      [folderId, caller.id]
    );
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
        share_token, share_enabled, share_password_hash, share_expires_at, download_count,
        created_at, updated_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, NULL, 0, NULL, NULL, 0, ?, ?)`,
      [id, caller.id, folderId, filename, contentType, buf.length, buf.toString('base64'), now, now]
    );
    const created = await db.queryOne<Record<string, unknown>>(
      `SELECT id, owner_user_id, folder_id, filename, content_type, size_bytes,
              share_token, share_enabled, share_password_hash, share_expires_at,
              download_count, created_at, updated_at
       FROM workspace_files WHERE id = ?`,
      [id]
    );
    res.status(201).json({ file: mapFileRow(created!) });
  });

  app.get('/api/admin/workspace/files/:id/content', requireAdmin, async (req, res) => {
    const db = await getDb();
    await ensureTables(db);
    const caller = getCaller(req);
    const row = await db.queryOne<Record<string, unknown>>(
      'SELECT filename, content_type, content_base64 FROM workspace_files WHERE id = ? AND owner_user_id = ? LIMIT 1',
      [String(req.params.id), caller.id]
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
    const existing = await db.queryOne<Record<string, unknown>>(
      'SELECT * FROM workspace_files WHERE id = ? AND owner_user_id = ? LIMIT 1',
      [id, caller.id]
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
    let shareToken = existing.share_token ? String(existing.share_token) : null;
    let shareEnabled = Number(existing.share_enabled);
    if (typeof body.shareEnabled === 'boolean') {
      shareEnabled = body.shareEnabled ? 1 : 0;
      if (body.shareEnabled && !shareToken) shareToken = genShareToken();
    }
    if (body.regenerateShareToken === true) shareToken = genShareToken();
    let sharePasswordHash = existing.share_password_hash ? String(existing.share_password_hash) : null;
    if (body.clearSharePassword === true) {
      sharePasswordHash = null;
    } else if (typeof body.sharePassword === 'string' && body.sharePassword.trim()) {
      sharePasswordHash = hashSharePassword(body.sharePassword.trim().slice(0, 128));
    }
    const shareExpiresAt =
      body.shareExpiresAt === null || body.shareExpiresAt === ''
        ? null
        : typeof body.shareExpiresAt === 'string'
          ? body.shareExpiresAt.slice(0, 40)
          : existing.share_expires_at
            ? String(existing.share_expires_at)
            : null;
    const now = new Date().toISOString();
    await db.execute(
      `UPDATE workspace_files
       SET filename = ?, folder_id = ?, share_token = ?, share_enabled = ?,
           share_password_hash = ?, share_expires_at = ?, updated_at = ?
       WHERE id = ? AND owner_user_id = ?`,
      [filename, folderId, shareToken, shareEnabled, sharePasswordHash, shareExpiresAt, now, id, caller.id]
    );
    const updated = await db.queryOne<Record<string, unknown>>(
      `SELECT id, owner_user_id, folder_id, filename, content_type, size_bytes,
              share_token, share_enabled, share_password_hash, share_expires_at,
              download_count, created_at, updated_at
       FROM workspace_files WHERE id = ?`,
      [id]
    );
    res.json({ file: mapFileRow(updated!) });
  });

  app.delete('/api/admin/workspace/files/:id', requireAdmin, async (req, res) => {
    const db = await getDb();
    await ensureTables(db);
    const caller = getCaller(req);
    await db.execute(
      'DELETE FROM workspace_files WHERE id = ? AND owner_user_id = ?',
      [String(req.params.id), caller.id]
    );
    res.json({ ok: true });
  });

  // ===================== PUBLIC SHARED VIEW ENDPOINTS =====================

  app.get('/api/public/shared/:token', async (req, res) => {
    const db = await getDb();
    await ensureTables(db);
    const token = String(req.params.token ?? '').trim();
    if (!token || token.length < 16) {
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
       FROM workspace_files WHERE share_token = ? AND share_enabled = 1 LIMIT 1`,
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

  app.get('/api/public/shared/:token/download', async (req, res) => {
    const db = await getDb();
    await ensureTables(db);
    const token = String(req.params.token ?? '').trim();
    const row = await db.queryOne<Record<string, unknown>>(
      `SELECT id, filename, content_type, content_base64, share_password_hash, share_expires_at, download_count
       FROM workspace_files WHERE share_token = ? AND share_enabled = 1 LIMIT 1`,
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
}
