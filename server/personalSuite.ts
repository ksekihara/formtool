import crypto from 'node:crypto';
import type express from 'express';
import { ImapFlow } from 'imapflow';
import { simpleParser, type AddressObject } from 'mailparser';
import nodemailer, { type Transporter } from 'nodemailer';
import type { DbAdapter } from './db.js';
import type { AuthenticatedAdmin } from './security.js';

export interface SystemSmtpConfigBase {
  enabled: boolean;
  host: string;
  port: number;
  security: 'tls' | 'starttls' | 'none';
  username: string;
  passwordEnc: string | null;
  fromEmail: string;
  fromName: string;
}

export interface PersonalSuiteDeps<TSmtp extends SystemSmtpConfigBase = SystemSmtpConfigBase> {
  getDb: () => Promise<DbAdapter>;
  requireAdmin: express.RequestHandler;
  resolveSessionSecret: (db: DbAdapter) => Promise<string>;
  encryptSecret: (sessionSecret: string, plaintext: string) => string;
  decryptSecret: (
    sessionSecret: string,
    stored: string | null | undefined
  ) => { ok: boolean; value: string; reason?: string };
  loadSystemSmtpConfig: (db: DbAdapter) => Promise<TSmtp>;
  buildSystemTransport: (sessionSecret: string, cfg: TSmtp) => Transporter;
  sanitizeHeaderLine: (value: string) => string;
  formatSmtpError: (err: unknown) => string;
}

type MailFolder = 'inbox' | 'sent' | 'drafts' | 'trash';
type MailFolderQuery = MailFolder | 'starred';

const EMAIL_RE = /^[^\s@<>]+@[^\s@<>]+\.[^\s@<>]+$/;
const HEX_COLOR_RE = /^#[0-9A-Fa-f]{6}$/;
const HOSTNAME_RE = /^[a-zA-Z0-9.-]+$/;

const ALLOWED_EVENT_COLORS = new Set([
  '#004B34',
  '#003366',
  '#1B4965',
  '#7A1F2B',
  '#3F2A56',
  '#2F3A40',
  '#B45309',
]);

function isBlockedHost(rawHost: string): boolean {
  const host = rawHost.trim().toLowerCase().replace(/^\[|\]$/g, '');
  if (!host || !HOSTNAME_RE.test(host)) return true;
  if (
    host === 'localhost' ||
    host.endsWith('.localhost') ||
    host.endsWith('.local') ||
    host === 'metadata.google.internal' ||
    host === '0.0.0.0' ||
    host === '::1'
  ) {
    return true;
  }
  const ipv4 = host.match(/^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/);
  if (ipv4) {
    const a = Number(ipv4[1]);
    const b = Number(ipv4[2]);
    if (
      a === 0 ||
      a === 10 ||
      a === 127 ||
      (a === 169 && b === 254) ||
      (a === 172 && b >= 16 && b <= 31) ||
      (a === 192 && b === 168) ||
      a >= 224
    ) {
      return true;
    }
  }
  return false;
}

function parsePort(raw: unknown, fallback: number): number {
  const n = Number(raw);
  if (!Number.isInteger(n) || n < 1 || n > 65535) return fallback;
  return n;
}

function parseEmailList(raw: unknown): string[] {
  const parts: string[] = [];
  if (Array.isArray(raw)) {
    for (const item of raw) {
      if (typeof item === 'string') {
        for (const sub of item.split(/[,;\n]+/)) {
          const clean = sub.trim().toLowerCase();
          if (clean) parts.push(clean);
        }
      }
    }
  } else if (typeof raw === 'string') {
    for (const sub of raw.split(/[,;\n]+/)) {
      const clean = sub.trim().toLowerCase();
      if (clean) parts.push(clean);
    }
  }
  return Array.from(new Set(parts));
}

function extractAddresses(
  addr: AddressObject | AddressObject[] | undefined
): Array<{ name: string; address: string }> {
  if (!addr) return [];
  const list = Array.isArray(addr) ? addr : [addr];
  const out: Array<{ name: string; address: string }> = [];
  for (const item of list) {
    for (const v of item.value || []) {
      const email = (v.address || '').trim();
      if (email) {
        out.push({ name: (v.name || '').trim(), address: email });
      }
    }
  }
  return out;
}

function makeSnippet(text: string): string {
  const collapsed = text.replace(/\s+/g, ' ').trim();
  return collapsed.length > 140 ? `${collapsed.slice(0, 140)}…` : collapsed;
}

function safeJsonStringArray(raw: string | null | undefined): string[] {
  if (!raw) return [];
  try {
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed.filter((x): x is string => typeof x === 'string') : [];
  } catch {
    return [];
  }
}

function safeJsonAttachments(
  raw: string | null | undefined
): Array<{ filename: string; contentType: string; size: number }> {
  if (!raw) return [];
  try {
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return parsed
      .filter((x) => x && typeof x === 'object')
      .map((x) => ({
        filename: String(x.filename || 'attachment'),
        contentType: String(x.contentType || 'application/octet-stream'),
        size: Number.isFinite(Number(x.size)) ? Number(x.size) : 0,
      }));
  } catch {
    return [];
  }
}

function formatImapError(err: unknown): string {
  const raw = err instanceof Error ? err.message : String(err ?? '');
  const lower = raw.toLowerCase();
  if (lower.includes('authentication') || lower.includes('invalid credentials') || lower.includes('login')) {
    return 'IMAP認証に失敗しました。ユーザー名とパスワード（アプリパスワード等）を確認してください。';
  }
  if (lower.includes('enotfound') || lower.includes('getaddrinfo')) {
    return 'IMAPサーバーのホスト名が見つかりません。接続先を確認してください。';
  }
  if (lower.includes('timeout') || lower.includes('etimedout')) {
    return 'IMAPサーバーへの接続がタイムアウトしました。ホスト名・ポート・SSL設定を確認してください。';
  }
  if (lower.includes('econnrefused')) {
    return 'IMAPサーバーへの接続が拒否されました。ポート番号とTLS設定を確認してください。';
  }
  if (lower.includes('certificate') || lower.includes('tls')) {
    return 'IMAPのTLS/SSL証明書検証に失敗しました。ポートとSSL設定を確認してください。';
  }
  return raw ? `IMAP接続エラー: ${raw.slice(0, 180)}` : 'IMAP接続に失敗しました。';
}

function escapeIcsText(value: string): string {
  return value
    .replace(/\\/g, '\\\\')
    .replace(/\r\n|\r|\n/g, '\\n')
    .replace(/,/g, '\\,')
    .replace(/;/g, '\\;');
}

function formatIcsDateOnly(dateStr: string): string {
  return dateStr.slice(0, 10).replace(/-/g, '');
}

function formatIcsUtcTimestamp(isoStr: string): string {
  const d = new Date(isoStr);
  if (Number.isNaN(d.getTime())) return '';
  return d.toISOString().replace(/[-:]/g, '').replace(/\.\d{3}Z$/, 'Z');
}

function addDaysYmd(ymd: string, days: number): string {
  const d = new Date(`${ymd.slice(0, 10)}T00:00:00Z`);
  if (Number.isNaN(d.getTime())) return ymd.slice(0, 10);
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
}

interface MailAccountRow {
  user_id: string;
  display_name: string;
  email_address: string;
  imap_host: string;
  imap_port: number;
  imap_secure: number;
  imap_user: string;
  imap_pass_enc: string;
  smtp_use_system: number;
  smtp_host: string;
  smtp_port: number;
  smtp_secure: number;
  smtp_user: string;
  smtp_pass_enc: string;
  signature: string;
  last_synced_at: string | null;
  last_sync_error: string | null;
  updated_at: string;
}

interface MailMessageRow {
  id: string;
  owner_user_id: string;
  folder: MailFolder;
  message_id: string | null;
  imap_uid: number | null;
  in_reply_to: string | null;
  references_header: string | null;
  from_name: string;
  from_email: string;
  to_emails_json: string;
  cc_emails_json: string;
  bcc_emails_json: string;
  subject: string;
  body_text: string;
  snippet: string;
  attachments_json: string;
  is_read: number;
  is_starred: number;
  sent_at: string;
  created_at: string;
  updated_at: string;
}

interface CalendarEventRow {
  id: string;
  owner_user_id: string;
  title: string;
  description: string;
  location: string;
  start_at: string;
  end_at: string;
  all_day: number;
  color: string;
  source_mail_id: string | null;
  created_at: string;
  updated_at: string;
}

function mapMailMessageRow(row: MailMessageRow) {
  return {
    id: row.id,
    folder: row.folder,
    messageId: row.message_id,
    inReplyTo: row.in_reply_to,
    fromName: row.from_name || '',
    fromEmail: row.from_email || '',
    toEmails: safeJsonStringArray(row.to_emails_json),
    ccEmails: safeJsonStringArray(row.cc_emails_json),
    bccEmails: safeJsonStringArray(row.bcc_emails_json),
    subject: row.subject || '(件名なし)',
    bodyText: row.body_text || '',
    snippet: row.snippet || '',
    attachments: safeJsonAttachments(row.attachments_json),
    isRead: Boolean(Number(row.is_read)),
    isStarred: Boolean(Number(row.is_starred)),
    sentAt: row.sent_at,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

function mapCalendarEventRow(row: CalendarEventRow) {
  return {
    id: row.id,
    title: row.title,
    description: row.description || '',
    location: row.location || '',
    startAt: row.start_at,
    endAt: row.end_at,
    allDay: Boolean(Number(row.all_day)),
    color: HEX_COLOR_RE.test(row.color || '') ? row.color.toUpperCase() : '#004B34',
    sourceMailId: row.source_mail_id || null,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

export function registerPersonalSuiteRoutes<TSmtp extends SystemSmtpConfigBase>(
  app: express.Express,
  deps: PersonalSuiteDeps<TSmtp>
) {
  const {
    getDb,
    requireAdmin,
    resolveSessionSecret,
    encryptSecret,
    decryptSecret,
    loadSystemSmtpConfig,
    buildSystemTransport,
    sanitizeHeaderLine,
    formatSmtpError,
  } = deps;

  const getCaller = (req: express.Request): AuthenticatedAdmin =>
    (req as express.Request & { adminUser: AuthenticatedAdmin }).adminUser;

  const loadAccountRow = async (db: DbAdapter, userId: string): Promise<MailAccountRow | null> => {
    return (
      (await db.queryOne<MailAccountRow>(
        'SELECT * FROM personal_mail_accounts WHERE user_id = ?',
        [userId]
      )) ?? null
    );
  };

  const toAccountView = (
    caller: AuthenticatedAdmin,
    row: MailAccountRow | null,
    systemSmtpReady: boolean,
    systemFromEmail: string
  ) => {
    if (!row) {
      return {
        displayName: caller.displayName || '',
        emailAddress: caller.email || '',
        imapHost: '',
        imapPort: 993,
        imapSecure: true,
        imapUser: caller.email || '',
        hasImapPassword: false,
        smtpUseSystem: true,
        smtpHost: '',
        smtpPort: 587,
        smtpSecure: false,
        smtpUser: caller.email || '',
        hasSmtpPassword: false,
        signature: '',
        lastSyncedAt: null,
        lastSyncError: null,
        updatedAt: null,
        systemSmtpReady,
        systemFromEmail,
        imapConfigured: false,
        smtpConfigured: systemSmtpReady,
      };
    }
    const imapConfigured = Boolean(row.imap_host && row.imap_user && row.imap_pass_enc);
    const smtpConfigured = row.smtp_use_system
      ? systemSmtpReady
      : Boolean(row.smtp_host && row.smtp_user && row.smtp_pass_enc);
    return {
      displayName: row.display_name || caller.displayName || '',
      emailAddress: row.email_address || caller.email || '',
      imapHost: row.imap_host || '',
      imapPort: Number(row.imap_port) || 993,
      imapSecure: Boolean(Number(row.imap_secure)),
      imapUser: row.imap_user || '',
      hasImapPassword: Boolean(row.imap_pass_enc),
      smtpUseSystem: Boolean(Number(row.smtp_use_system)),
      smtpHost: row.smtp_host || '',
      smtpPort: Number(row.smtp_port) || 587,
      smtpSecure: Boolean(Number(row.smtp_secure)),
      smtpUser: row.smtp_user || '',
      hasSmtpPassword: Boolean(row.smtp_pass_enc),
      signature: row.signature || '',
      lastSyncedAt: row.last_synced_at || null,
      lastSyncError: row.last_sync_error || null,
      updatedAt: row.updated_at || null,
      systemSmtpReady,
      systemFromEmail,
      imapConfigured,
      smtpConfigured,
    };
  };

  // --- Mail Account Routes ---
  app.get('/api/admin/mail/account', requireAdmin, async (req, res) => {
    const db = await getDb();
    const caller = getCaller(req);
    const [row, sysSmtp] = await Promise.all([
      loadAccountRow(db, caller.id),
      loadSystemSmtpConfig(db),
    ]);
    const sysReady = Boolean(sysSmtp.enabled && sysSmtp.host && sysSmtp.fromEmail);
    res.json({
      account: toAccountView(caller, row, sysReady, sysSmtp.fromEmail || ''),
    });
  });

  app.put('/api/admin/mail/account', requireAdmin, async (req, res) => {
    const db = await getDb();
    const caller = getCaller(req);
    const sessionSecret = await resolveSessionSecret(db);
    const existing = await loadAccountRow(db, caller.id);
    const body =
      req.body && typeof req.body === 'object' ? (req.body as Record<string, unknown>) : {};

    const displayName =
      typeof body.displayName === 'string'
        ? sanitizeHeaderLine(body.displayName).slice(0, 80)
        : existing?.display_name ?? caller.displayName ?? '';
    const emailAddress =
      typeof body.emailAddress === 'string'
        ? body.emailAddress.trim().toLowerCase()
        : existing?.email_address ?? caller.email ?? '';
    if (emailAddress && !EMAIL_RE.test(emailAddress)) {
      res.status(400).json({ error: '送信元メールアドレスの形式が正しくありません。' });
      return;
    }

    const imapHost =
      typeof body.imapHost === 'string' ? body.imapHost.trim() : existing?.imap_host ?? '';
    if (imapHost && isBlockedHost(imapHost)) {
      res.status(400).json({ error: 'IMAPサーバーホスト名が不正、または許可されていない接続先です。' });
      return;
    }
    const imapPort = parsePort(body.imapPort ?? existing?.imap_port ?? 993, 993);
    const imapSecure =
      body.imapSecure === undefined
        ? existing
          ? Boolean(Number(existing.imap_secure))
          : true
        : Boolean(body.imapSecure);
    const imapUser =
      typeof body.imapUser === 'string'
        ? sanitizeHeaderLine(body.imapUser).slice(0, 160)
        : existing?.imap_user ?? '';

    let imapPassEnc = existing?.imap_pass_enc ?? '';
    if (body.clearImapPassword === true) {
      imapPassEnc = '';
    } else if (typeof body.imapPassword === 'string' && body.imapPassword.length > 0) {
      imapPassEnc = encryptSecret(sessionSecret, body.imapPassword);
    }

    const smtpUseSystem =
      body.smtpUseSystem === undefined
        ? existing
          ? Boolean(Number(existing.smtp_use_system))
          : true
        : Boolean(body.smtpUseSystem);
    const smtpHost =
      typeof body.smtpHost === 'string' ? body.smtpHost.trim() : existing?.smtp_host ?? '';
    if (!smtpUseSystem && smtpHost && isBlockedHost(smtpHost)) {
      res.status(400).json({ error: 'SMTPサーバーホスト名が不正、または許可されていない接続先です。' });
      return;
    }
    const smtpPort = parsePort(body.smtpPort ?? existing?.smtp_port ?? 587, 587);
    const smtpSecure =
      body.smtpSecure === undefined
        ? existing
          ? Boolean(Number(existing.smtp_secure))
          : false
        : Boolean(body.smtpSecure);
    const smtpUser =
      typeof body.smtpUser === 'string'
        ? sanitizeHeaderLine(body.smtpUser).slice(0, 160)
        : existing?.smtp_user ?? '';

    let smtpPassEnc = existing?.smtp_pass_enc ?? '';
    if (body.clearSmtpPassword === true) {
      smtpPassEnc = '';
    } else if (typeof body.smtpPassword === 'string' && body.smtpPassword.length > 0) {
      smtpPassEnc = encryptSecret(sessionSecret, body.smtpPassword);
    }

    const signature =
      typeof body.signature === 'string'
        ? body.signature.slice(0, 2000)
        : existing?.signature ?? '';

    const now = new Date().toISOString();
    await db.execute(
      `INSERT INTO personal_mail_accounts (
        user_id, display_name, email_address,
        imap_host, imap_port, imap_secure, imap_user, imap_pass_enc,
        smtp_use_system, smtp_host, smtp_port, smtp_secure, smtp_user, smtp_pass_enc,
        signature, last_synced_at, last_sync_error, updated_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      ON CONFLICT(user_id) DO UPDATE SET
        display_name = excluded.display_name,
        email_address = excluded.email_address,
        imap_host = excluded.imap_host,
        imap_port = excluded.imap_port,
        imap_secure = excluded.imap_secure,
        imap_user = excluded.imap_user,
        imap_pass_enc = excluded.imap_pass_enc,
        smtp_use_system = excluded.smtp_use_system,
        smtp_host = excluded.smtp_host,
        smtp_port = excluded.smtp_port,
        smtp_secure = excluded.smtp_secure,
        smtp_user = excluded.smtp_user,
        smtp_pass_enc = excluded.smtp_pass_enc,
        signature = excluded.signature,
        updated_at = excluded.updated_at`,
      [
        caller.id,
        displayName,
        emailAddress,
        imapHost,
        imapPort,
        imapSecure ? 1 : 0,
        imapUser,
        imapPassEnc,
        smtpUseSystem ? 1 : 0,
        smtpHost,
        smtpPort,
        smtpSecure ? 1 : 0,
        smtpUser,
        smtpPassEnc,
        signature,
        existing?.last_synced_at ?? null,
        existing?.last_sync_error ?? null,
        now,
      ]
    );

    const [updated, sysSmtp] = await Promise.all([
      loadAccountRow(db, caller.id),
      loadSystemSmtpConfig(db),
    ]);
    const sysReady = Boolean(sysSmtp.enabled && sysSmtp.host && sysSmtp.fromEmail);
    res.json({
      account: toAccountView(caller, updated, sysReady, sysSmtp.fromEmail || ''),
    });
  });

  app.post('/api/admin/mail/account/test-imap', requireAdmin, async (req, res) => {
    const db = await getDb();
    const caller = getCaller(req);
    const sessionSecret = await resolveSessionSecret(db);
    const existing = await loadAccountRow(db, caller.id);
    const body =
      req.body && typeof req.body === 'object' ? (req.body as Record<string, unknown>) : {};

    const host =
      typeof body.imapHost === 'string' && body.imapHost.trim()
        ? body.imapHost.trim()
        : existing?.imap_host ?? '';
    const port = parsePort(body.imapPort ?? existing?.imap_port ?? 993, 993);
    const secure =
      body.imapSecure === undefined
        ? existing
          ? Boolean(Number(existing.imap_secure))
          : true
        : Boolean(body.imapSecure);
    const user =
      typeof body.imapUser === 'string' && body.imapUser.trim()
        ? body.imapUser.trim()
        : existing?.imap_user ?? '';

    let pass = '';
    if (typeof body.imapPassword === 'string' && body.imapPassword.length > 0) {
      pass = body.imapPassword;
    } else if (existing?.imap_pass_enc) {
      const dec = decryptSecret(sessionSecret, existing.imap_pass_enc);
      if (!dec.ok) {
        res.status(400).json({ error: '保存済みIMAPパスワードを復号できませんでした。再入力してください。' });
        return;
      }
      pass = dec.value;
    }

    if (!host || !user || !pass) {
      res.status(400).json({ error: 'IMAPホスト・ユーザー名・パスワードをすべて入力してください。' });
      return;
    }
    if (isBlockedHost(host)) {
      res.status(400).json({ error: '許可されていないIMAPホスト名です。' });
      return;
    }

    const client = new ImapFlow({
      host,
      port,
      secure,
      auth: { user, pass },
      logger: false,
      tls: { minVersion: 'TLSv1.2', rejectUnauthorized: true },
      connectionTimeout: 12000,
      greetingTimeout: 12000,
      socketTimeout: 15000,
    });

    try {
      await client.connect();
      const lock = await client.getMailboxLock('INBOX');
      const total = client.mailbox ? client.mailbox.exists : 0;
      lock.release();
      await client.logout();
      res.json({ ok: true, messageCount: total });
    } catch (err) {
      try {
        client.close();
      } catch {
        // ignore
      }
      res.status(400).json({ error: formatImapError(err) });
    }
  });

  // --- Mail Sync (Real IMAP Fetch) ---
  app.post('/api/admin/mail/sync', requireAdmin, async (req, res) => {
    const db = await getDb();
    const caller = getCaller(req);
    const sessionSecret = await resolveSessionSecret(db);
    const account = await loadAccountRow(db, caller.id);
    if (!account || !account.imap_host || !account.imap_user || !account.imap_pass_enc) {
      res.status(400).json({ error: '受信メール（IMAP）設定が未完了です。「メール設定」から登録してください。' });
      return;
    }
    if (isBlockedHost(account.imap_host)) {
      res.status(400).json({ error: '許可されていないIMAPホスト名です。' });
      return;
    }
    const dec = decryptSecret(sessionSecret, account.imap_pass_enc);
    if (!dec.ok || !dec.value) {
      res.status(400).json({ error: '保存済みIMAPパスワードを復号できませんでした。再入力してください。' });
      return;
    }

    const client = new ImapFlow({
      host: account.imap_host,
      port: Number(account.imap_port) || 993,
      secure: Boolean(Number(account.imap_secure)),
      auth: { user: account.imap_user, pass: dec.value },
      logger: false,
      tls: { minVersion: 'TLSv1.2', rejectUnauthorized: true },
      connectionTimeout: 12000,
      greetingTimeout: 12000,
      socketTimeout: 25000,
    });

    let imported = 0;
    const now = new Date().toISOString();

    try {
      await client.connect();
      const lock = await client.getMailboxLock('INBOX');
      try {
        const exists = client.mailbox ? client.mailbox.exists : 0;
        if (exists > 0) {
          const fetchLimit = 40;
          const startSeq = Math.max(1, exists - fetchLimit + 1);
          const range = `${startSeq}:${exists}`;

          for await (const msg of client.fetch(range, {
            uid: true,
            flags: true,
            source: true,
            internalDate: true,
          })) {
            if (!msg.source) continue;
            const parsed = await simpleParser(msg.source);
            const messageId = (parsed.messageId || '').trim().slice(0, 300) || null;
            const uid = typeof msg.uid === 'number' ? msg.uid : null;

            // Deduplicate by message_id or imap_uid for this user
            if (messageId) {
              const dup = await db.queryOne<{ id: string }>(
                'SELECT id FROM personal_mail_messages WHERE owner_user_id = ? AND message_id = ? LIMIT 1',
                [caller.id, messageId]
              );
              if (dup) continue;
            } else if (uid !== null) {
              const dup = await db.queryOne<{ id: string }>(
                'SELECT id FROM personal_mail_messages WHERE owner_user_id = ? AND imap_uid = ? LIMIT 1',
                [caller.id, uid]
              );
              if (dup) continue;
            }

            const fromList = extractAddresses(parsed.from);
            const fromEntry = fromList[0] ?? { name: '', address: '' };
            const toEmails = extractAddresses(parsed.to).map((a) => a.address);
            const ccEmails = extractAddresses(parsed.cc).map((a) => a.address);
            const subject = (parsed.subject || '').trim().slice(0, 300) || '(件名なし)';
            const bodyText = (parsed.text || '').replace(/\r\n/g, '\n').slice(0, 200000);
            const snippet = makeSnippet(bodyText || subject);
            const attachments = (parsed.attachments || []).slice(0, 20).map((att) => ({
              filename: (att.filename || 'attachment').slice(0, 200),
              contentType: (att.contentType || 'application/octet-stream').slice(0, 120),
              size: typeof att.size === 'number' ? att.size : 0,
            }));

            const flags = msg.flags instanceof Set ? msg.flags : new Set<string>();
            const isRead = flags.has('\\Seen') ? 1 : 0;
            const isStarred = flags.has('\\Flagged') ? 1 : 0;
            const rawDate = parsed.date || msg.internalDate;
            const sentAt =
              rawDate instanceof Date && !Number.isNaN(rawDate.getTime())
                ? rawDate.toISOString()
                : now;

            const refs = Array.isArray(parsed.references)
              ? parsed.references.join(' ').slice(0, 500)
              : typeof parsed.references === 'string'
                ? parsed.references.slice(0, 500)
                : null;

            await db.execute(
              `INSERT INTO personal_mail_messages (
                id, owner_user_id, folder, message_id, imap_uid,
                in_reply_to, references_header,
                from_name, from_email, to_emails_json, cc_emails_json, bcc_emails_json,
                subject, body_text, snippet, attachments_json,
                is_read, is_starred, sent_at, created_at, updated_at
              ) VALUES (?, ?, 'inbox', ?, ?, ?, ?, ?, ?, ?, ?, '[]', ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
              [
                `mail_${crypto.randomUUID()}`,
                caller.id,
                messageId,
                uid,
                typeof parsed.inReplyTo === 'string' ? parsed.inReplyTo.slice(0, 300) : null,
                refs,
                fromEntry.name.slice(0, 160),
                fromEntry.address.slice(0, 200),
                JSON.stringify(toEmails),
                JSON.stringify(ccEmails),
                subject,
                bodyText,
                snippet,
                JSON.stringify(attachments),
                isRead,
                isStarred,
                sentAt,
                now,
                now,
              ]
            );
            imported += 1;
          }
        }
      } finally {
        lock.release();
      }
      await client.logout();

      await db.execute(
        'UPDATE personal_mail_accounts SET last_synced_at = ?, last_sync_error = NULL, updated_at = ? WHERE user_id = ?',
        [now, now, caller.id]
      );
      res.json({ ok: true, imported, syncedAt: now });
    } catch (err) {
      try {
        client.close();
      } catch {
        // ignore
      }
      const msg = formatImapError(err);
      await db.execute(
        'UPDATE personal_mail_accounts SET last_sync_error = ?, updated_at = ? WHERE user_id = ?',
        [msg, now, caller.id]
      );
      res.status(400).json({ error: msg });
    }
  });

  // --- Mail Messages List & Counts ---
  app.get('/api/admin/mail/messages', requireAdmin, async (req, res) => {
    const db = await getDb();
    const caller = getCaller(req);
    const rawFolder = String(req.query.folder ?? 'inbox');
    const folder: MailFolderQuery =
      rawFolder === 'sent' ||
      rawFolder === 'drafts' ||
      rawFolder === 'trash' ||
      rawFolder === 'starred'
        ? rawFolder
        : 'inbox';
    const q = typeof req.query.q === 'string' ? req.query.q.trim().toLowerCase() : '';

    let rows: MailMessageRow[];
    if (folder === 'starred') {
      rows = await db.queryAll<MailMessageRow>(
        `SELECT * FROM personal_mail_messages
         WHERE owner_user_id = ? AND is_starred = 1 AND folder != 'trash'
         ORDER BY sent_at DESC LIMIT 200`,
        [caller.id]
      );
    } else {
      rows = await db.queryAll<MailMessageRow>(
        `SELECT * FROM personal_mail_messages
         WHERE owner_user_id = ? AND folder = ?
         ORDER BY sent_at DESC LIMIT 200`,
        [caller.id, folder]
      );
    }

    if (q) {
      rows = rows.filter((r) => {
        const hay = `${r.subject} ${r.from_name} ${r.from_email} ${r.to_emails_json} ${r.body_text}`.toLowerCase();
        return hay.includes(q);
      });
    }

    const countRows = await db.queryAll<{
      folder: string;
      cnt: number | string;
      unread_cnt: number | string;
      starred_cnt: number | string;
    }>(
      `SELECT folder,
              COUNT(*) AS cnt,
              SUM(CASE WHEN is_read = 0 THEN 1 ELSE 0 END) AS unread_cnt,
              SUM(CASE WHEN is_starred = 1 THEN 1 ELSE 0 END) AS starred_cnt
       FROM personal_mail_messages
       WHERE owner_user_id = ?
       GROUP BY folder`,
      [caller.id]
    );

    const counts = {
      inbox: 0,
      inboxUnread: 0,
      sent: 0,
      drafts: 0,
      trash: 0,
      starred: 0,
    };
    for (const cr of countRows) {
      const n = Number(cr.cnt) || 0;
      const u = Number(cr.unread_cnt) || 0;
      const s = Number(cr.starred_cnt) || 0;
      if (cr.folder === 'inbox') {
        counts.inbox = n;
        counts.inboxUnread = u;
        counts.starred += s;
      } else if (cr.folder === 'sent') {
        counts.sent = n;
        counts.starred += s;
      } else if (cr.folder === 'drafts') {
        counts.drafts = n;
        counts.starred += s;
      } else if (cr.folder === 'trash') {
        counts.trash = n;
      }
    }

    res.json({
      messages: rows.map(mapMailMessageRow),
      counts,
    });
  });

  app.get('/api/admin/mail/messages/:id', requireAdmin, async (req, res) => {
    const db = await getDb();
    const caller = getCaller(req);
    const id = String(req.params.id ?? '');
    const row = await db.queryOne<MailMessageRow>(
      'SELECT * FROM personal_mail_messages WHERE id = ? AND owner_user_id = ?',
      [id, caller.id]
    );
    if (!row) {
      res.status(404).json({ error: 'メールが見つかりませんでした。' });
      return;
    }
    res.json({ message: mapMailMessageRow(row) });
  });

  // --- Save Draft ---
  app.post('/api/admin/mail/messages/draft', requireAdmin, async (req, res) => {
    const db = await getDb();
    const caller = getCaller(req);
    const body =
      req.body && typeof req.body === 'object' ? (req.body as Record<string, unknown>) : {};
    const draftId = typeof body.draftId === 'string' && body.draftId.trim() ? body.draftId.trim() : null;
    const toEmails = parseEmailList(body.to);
    const ccEmails = parseEmailList(body.cc);
    const bccEmails = parseEmailList(body.bcc);
    const subject = typeof body.subject === 'string' ? sanitizeHeaderLine(body.subject).slice(0, 300) : '';
    const bodyText = typeof body.bodyText === 'string' ? body.bodyText.slice(0, 200000) : '';
    const inReplyTo = typeof body.inReplyTo === 'string' ? body.inReplyTo.trim().slice(0, 300) : null;
    const snippet = makeSnippet(bodyText || subject);
    const now = new Date().toISOString();

    const account = await loadAccountRow(db, caller.id);
    const fromName = account?.display_name || caller.displayName || '';
    const fromEmail = account?.email_address || caller.email || '';

    if (draftId) {
      const existing = await db.queryOne<MailMessageRow>(
        `SELECT * FROM personal_mail_messages WHERE id = ? AND owner_user_id = ? AND folder = 'drafts'`,
        [draftId, caller.id]
      );
      if (existing) {
        await db.execute(
          `UPDATE personal_mail_messages
           SET to_emails_json = ?, cc_emails_json = ?, bcc_emails_json = ?,
               subject = ?, body_text = ?, snippet = ?, in_reply_to = ?, updated_at = ?
           WHERE id = ? AND owner_user_id = ?`,
          [
            JSON.stringify(toEmails),
            JSON.stringify(ccEmails),
            JSON.stringify(bccEmails),
            subject,
            bodyText,
            snippet,
            inReplyTo,
            now,
            draftId,
            caller.id,
          ]
        );
        const updated = await db.queryOne<MailMessageRow>(
          'SELECT * FROM personal_mail_messages WHERE id = ? AND owner_user_id = ?',
          [draftId, caller.id]
        );
        res.json({ message: updated ? mapMailMessageRow(updated) : null });
        return;
      }
    }

    const newId = `mail_${crypto.randomUUID()}`;
    await db.execute(
      `INSERT INTO personal_mail_messages (
        id, owner_user_id, folder, message_id, imap_uid, in_reply_to, references_header,
        from_name, from_email, to_emails_json, cc_emails_json, bcc_emails_json,
        subject, body_text, snippet, attachments_json,
        is_read, is_starred, sent_at, created_at, updated_at
      ) VALUES (?, ?, 'drafts', NULL, NULL, ?, NULL, ?, ?, ?, ?, ?, ?, ?, ?, '[]', 1, 0, ?, ?, ?)`,
      [
        newId,
        caller.id,
        inReplyTo,
        fromName,
        fromEmail,
        JSON.stringify(toEmails),
        JSON.stringify(ccEmails),
        JSON.stringify(bccEmails),
        subject,
        bodyText,
        snippet,
        now,
        now,
        now,
      ]
    );
    const created = await db.queryOne<MailMessageRow>(
      'SELECT * FROM personal_mail_messages WHERE id = ? AND owner_user_id = ?',
      [newId, caller.id]
    );
    res.status(201).json({ message: created ? mapMailMessageRow(created) : null });
  });

  // --- Send Email (Real SMTP via Personal or System SMTP) ---
  app.post('/api/admin/mail/messages/send', requireAdmin, async (req, res) => {
    const db = await getDb();
    const caller = getCaller(req);
    const sessionSecret = await resolveSessionSecret(db);
    const body =
      req.body && typeof req.body === 'object' ? (req.body as Record<string, unknown>) : {};

    const toEmails = parseEmailList(body.to);
    const ccEmails = parseEmailList(body.cc);
    const bccEmails = parseEmailList(body.bcc);
    const subject = typeof body.subject === 'string' ? sanitizeHeaderLine(body.subject).slice(0, 300) : '';
    const bodyText = typeof body.bodyText === 'string' ? body.bodyText.slice(0, 200000) : '';
    const inReplyTo = typeof body.inReplyTo === 'string' ? body.inReplyTo.trim().slice(0, 300) : undefined;
    const draftId = typeof body.draftId === 'string' && body.draftId.trim() ? body.draftId.trim() : null;

    if (toEmails.length === 0) {
      res.status(400).json({ error: '宛先（To）を1件以上入力してください。' });
      return;
    }
    const allAddrs = [...toEmails, ...ccEmails, ...bccEmails];
    const invalid = allAddrs.find((a) => !EMAIL_RE.test(a));
    if (invalid) {
      res.status(400).json({ error: `メールアドレスの形式が正しくありません: ${invalid}` });
      return;
    }
    if (!subject) {
      res.status(400).json({ error: '件名を入力してください。' });
      return;
    }

    const account = await loadAccountRow(db, caller.id);
    const useSystem = !account || Boolean(Number(account.smtp_use_system));
    const displayName = sanitizeHeaderLine(account?.display_name || caller.displayName || '').replace(/"/g, '');
    const userEmail = account?.email_address || caller.email;

    let transporter: Transporter;
    let fromHeader: string;
    let fromEmail: string;
    let replyTo: string | undefined;

    if (useSystem) {
      const sysCfg = await loadSystemSmtpConfig(db);
      if (!sysCfg.enabled || !sysCfg.host || !sysCfg.fromEmail) {
        res.status(400).json({
          error:
            '送信SMTPが設定されていません。「各種設定 → メール通知（SMTP）」または「メール設定」で個人SMTPを登録してください。',
        });
        return;
      }
      transporter = buildSystemTransport(sessionSecret, sysCfg);
      fromEmail = sysCfg.fromEmail;
      fromHeader = displayName ? `"${displayName}" <${sysCfg.fromEmail}>` : sysCfg.fromEmail;
      if (userEmail && userEmail.toLowerCase() !== sysCfg.fromEmail.toLowerCase()) {
        replyTo = userEmail;
      }
    } else {
      if (!account?.smtp_host || !account.smtp_user || !account.smtp_pass_enc) {
        res.status(400).json({ error: '個人SMTP設定が未完了です。「メール設定」で入力してください。' });
        return;
      }
      if (isBlockedHost(account.smtp_host)) {
        res.status(400).json({ error: '許可されていないSMTPホスト名です。' });
        return;
      }
      const dec = decryptSecret(sessionSecret, account.smtp_pass_enc);
      if (!dec.ok || !dec.value) {
        res.status(400).json({ error: '保存済みSMTPパスワードを復号できませんでした。再入力してください。' });
        return;
      }
      transporter = nodemailer.createTransport({
        host: account.smtp_host,
        port: Number(account.smtp_port) || 587,
        secure: Boolean(Number(account.smtp_secure)),
        requireTLS: !Boolean(Number(account.smtp_secure)),
        tls: { minVersion: 'TLSv1.2', rejectUnauthorized: true },
        auth: { user: account.smtp_user, pass: dec.value },
        connectionTimeout: 12000,
        greetingTimeout: 12000,
        socketTimeout: 20000,
      });
      fromEmail = userEmail;
      fromHeader = displayName ? `"${displayName}" <${userEmail}>` : userEmail;
    }

    try {
      const info = await transporter.sendMail({
        from: fromHeader,
        replyTo,
        to: toEmails.join(', '),
        cc: ccEmails.length > 0 ? ccEmails.join(', ') : undefined,
        bcc: bccEmails.length > 0 ? bccEmails.join(', ') : undefined,
        subject,
        text: bodyText,
        inReplyTo: inReplyTo || undefined,
        references: inReplyTo || undefined,
      });

      const now = new Date().toISOString();
      const newId = `mail_${crypto.randomUUID()}`;
      const messageId = typeof info.messageId === 'string' ? info.messageId.slice(0, 300) : null;

      await db.execute(
        `INSERT INTO personal_mail_messages (
          id, owner_user_id, folder, message_id, imap_uid, in_reply_to, references_header,
          from_name, from_email, to_emails_json, cc_emails_json, bcc_emails_json,
          subject, body_text, snippet, attachments_json,
          is_read, is_starred, sent_at, created_at, updated_at
        ) VALUES (?, ?, 'sent', ?, NULL, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, '[]', 1, 0, ?, ?, ?)`,
        [
          newId,
          caller.id,
          messageId,
          inReplyTo ?? null,
          inReplyTo ?? null,
          displayName,
          fromEmail,
          JSON.stringify(toEmails),
          JSON.stringify(ccEmails),
          JSON.stringify(bccEmails),
          subject,
          bodyText,
          makeSnippet(bodyText || subject),
          now,
          now,
          now,
        ]
      );

      if (draftId) {
        await db.execute(
          `DELETE FROM personal_mail_messages WHERE id = ? AND owner_user_id = ? AND folder = 'drafts'`,
          [draftId, caller.id]
        );
      }

      const created = await db.queryOne<MailMessageRow>(
        'SELECT * FROM personal_mail_messages WHERE id = ? AND owner_user_id = ?',
        [newId, caller.id]
      );
      res.json({ ok: true, message: created ? mapMailMessageRow(created) : null });
    } catch (err) {
      res.status(400).json({ error: formatSmtpError(err) });
    }
  });

  app.patch('/api/admin/mail/messages/:id', requireAdmin, async (req, res) => {
    const db = await getDb();
    const caller = getCaller(req);
    const id = String(req.params.id ?? '');
    const existing = await db.queryOne<MailMessageRow>(
      'SELECT * FROM personal_mail_messages WHERE id = ? AND owner_user_id = ?',
      [id, caller.id]
    );
    if (!existing) {
      res.status(404).json({ error: 'メールが見つかりませんでした。' });
      return;
    }

    const body =
      req.body && typeof req.body === 'object' ? (req.body as Record<string, unknown>) : {};
    const nextRead = body.isRead === undefined ? Number(existing.is_read) : body.isRead ? 1 : 0;
    const nextStarred =
      body.isStarred === undefined ? Number(existing.is_starred) : body.isStarred ? 1 : 0;
    let nextFolder: MailFolder = existing.folder;
    if (
      body.folder === 'inbox' ||
      body.folder === 'sent' ||
      body.folder === 'drafts' ||
      body.folder === 'trash'
    ) {
      nextFolder = body.folder;
    }

    const now = new Date().toISOString();
    await db.execute(
      `UPDATE personal_mail_messages
       SET is_read = ?, is_starred = ?, folder = ?, updated_at = ?
       WHERE id = ? AND owner_user_id = ?`,
      [nextRead, nextStarred, nextFolder, now, id, caller.id]
    );

    const updated = await db.queryOne<MailMessageRow>(
      'SELECT * FROM personal_mail_messages WHERE id = ? AND owner_user_id = ?',
      [id, caller.id]
    );
    res.json({ message: updated ? mapMailMessageRow(updated) : null });
  });

  app.delete('/api/admin/mail/messages/:id', requireAdmin, async (req, res) => {
    const db = await getDb();
    const caller = getCaller(req);
    const id = String(req.params.id ?? '');
    const existing = await db.queryOne<{ id: string }>(
      'SELECT id FROM personal_mail_messages WHERE id = ? AND owner_user_id = ?',
      [id, caller.id]
    );
    if (!existing) {
      res.status(404).json({ error: 'メールが見つかりませんでした。' });
      return;
    }
    await db.execute('DELETE FROM personal_mail_messages WHERE id = ? AND owner_user_id = ?', [
      id,
      caller.id,
    ]);
    res.json({ ok: true });
  });

  // --- Personal Calendar Routes ---
  app.get('/api/admin/calendar/events', requireAdmin, async (req, res) => {
    const db = await getDb();
    const caller = getCaller(req);
    const rows = await db.queryAll<CalendarEventRow>(
      'SELECT * FROM calendar_events WHERE owner_user_id = ? ORDER BY start_at ASC',
      [caller.id]
    );

    // Optional read-only survey deadlines accessible to the user
    const surveyRows =
      caller.role === 'owner'
        ? await db.queryAll<{ id: string; title: string; status: string; closes_at: string }>(
            `SELECT id, title, status, closes_at FROM surveys WHERE closes_at IS NOT NULL ORDER BY closes_at ASC`
          )
        : await db.queryAll<{ id: string; title: string; status: string; closes_at: string }>(
            `SELECT s.id, s.title, s.status, s.closes_at
             FROM surveys s
             LEFT JOIN survey_collaborators sc ON sc.survey_id = s.id AND sc.user_id = ?
             WHERE s.closes_at IS NOT NULL AND (sc.user_id IS NOT NULL)
             ORDER BY s.closes_at ASC`,
            [caller.id]
          );

    res.json({
      events: rows.map(mapCalendarEventRow),
      formDeadlines: surveyRows.map((s) => ({
        surveyId: s.id,
        title: s.title,
        status: s.status,
        closesAt: s.closes_at,
      })),
    });
  });

  app.post('/api/admin/calendar/events', requireAdmin, async (req, res) => {
    const db = await getDb();
    const caller = getCaller(req);
    const body =
      req.body && typeof req.body === 'object' ? (req.body as Record<string, unknown>) : {};

    const title = typeof body.title === 'string' ? body.title.trim().slice(0, 120) : '';
    const description =
      typeof body.description === 'string' ? body.description.trim().slice(0, 4000) : '';
    const location = typeof body.location === 'string' ? body.location.trim().slice(0, 200) : '';
    const allDay = Boolean(body.allDay);
    const startAt = typeof body.startAt === 'string' ? body.startAt.trim() : '';
    const endAt = typeof body.endAt === 'string' ? body.endAt.trim() : startAt;
    const rawColor = typeof body.color === 'string' ? body.color.trim().toUpperCase() : '#004B34';
    const color = ALLOWED_EVENT_COLORS.has(rawColor) ? rawColor : '#004B34';
    const sourceMailId =
      typeof body.sourceMailId === 'string' && body.sourceMailId.trim()
        ? body.sourceMailId.trim().slice(0, 120)
        : null;

    if (!title) {
      res.status(400).json({ error: '予定のタイトルを入力してください。' });
      return;
    }
    if (!startAt || !endAt) {
      res.status(400).json({ error: '開始日時・終了日時を指定してください。' });
      return;
    }

    const startMs = allDay ? Date.parse(`${startAt.slice(0, 10)}T00:00:00Z`) : Date.parse(startAt);
    const endMs = allDay ? Date.parse(`${endAt.slice(0, 10)}T00:00:00Z`) : Date.parse(endAt);
    if (Number.isNaN(startMs) || Number.isNaN(endMs)) {
      res.status(400).json({ error: '日時の形式が正しくありません。' });
      return;
    }
    if (endMs < startMs) {
      res.status(400).json({ error: '終了日時は開始日時以降に設定してください。' });
      return;
    }

    const normStart = allDay ? startAt.slice(0, 10) : new Date(startMs).toISOString();
    const normEnd = allDay ? endAt.slice(0, 10) : new Date(endMs).toISOString();
    const id = `evt_${crypto.randomUUID()}`;
    const now = new Date().toISOString();

    await db.execute(
      `INSERT INTO calendar_events (
        id, owner_user_id, title, description, location,
        start_at, end_at, all_day, color, source_mail_id, created_at, updated_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [
        id,
        caller.id,
        title,
        description,
        location,
        normStart,
        normEnd,
        allDay ? 1 : 0,
        color,
        sourceMailId,
        now,
        now,
      ]
    );

    const created = await db.queryOne<CalendarEventRow>(
      'SELECT * FROM calendar_events WHERE id = ? AND owner_user_id = ?',
      [id, caller.id]
    );
    res.status(201).json({ event: created ? mapCalendarEventRow(created) : null });
  });

  app.put('/api/admin/calendar/events/:id', requireAdmin, async (req, res) => {
    const db = await getDb();
    const caller = getCaller(req);
    const id = String(req.params.id ?? '');
    const existing = await db.queryOne<CalendarEventRow>(
      'SELECT * FROM calendar_events WHERE id = ? AND owner_user_id = ?',
      [id, caller.id]
    );
    if (!existing) {
      res.status(404).json({ error: '予定が見つかりませんでした。' });
      return;
    }

    const body =
      req.body && typeof req.body === 'object' ? (req.body as Record<string, unknown>) : {};
    const title = typeof body.title === 'string' ? body.title.trim().slice(0, 120) : existing.title;
    const description =
      typeof body.description === 'string'
        ? body.description.trim().slice(0, 4000)
        : existing.description;
    const location =
      typeof body.location === 'string' ? body.location.trim().slice(0, 200) : existing.location;
    const allDay = body.allDay === undefined ? Boolean(Number(existing.all_day)) : Boolean(body.allDay);
    const startAt = typeof body.startAt === 'string' ? body.startAt.trim() : existing.start_at;
    const endAt = typeof body.endAt === 'string' ? body.endAt.trim() : existing.end_at;
    const rawColor =
      typeof body.color === 'string' ? body.color.trim().toUpperCase() : existing.color;
    const color = ALLOWED_EVENT_COLORS.has(rawColor) ? rawColor : '#004B34';

    if (!title) {
      res.status(400).json({ error: '予定のタイトルを入力してください。' });
      return;
    }

    const startMs = allDay ? Date.parse(`${startAt.slice(0, 10)}T00:00:00Z`) : Date.parse(startAt);
    const endMs = allDay ? Date.parse(`${endAt.slice(0, 10)}T00:00:00Z`) : Date.parse(endAt);
    if (Number.isNaN(startMs) || Number.isNaN(endMs)) {
      res.status(400).json({ error: '日時の形式が正しくありません。' });
      return;
    }
    if (endMs < startMs) {
      res.status(400).json({ error: '終了日時は開始日時以降に設定してください。' });
      return;
    }

    const normStart = allDay ? startAt.slice(0, 10) : new Date(startMs).toISOString();
    const normEnd = allDay ? endAt.slice(0, 10) : new Date(endMs).toISOString();
    const now = new Date().toISOString();

    await db.execute(
      `UPDATE calendar_events
       SET title = ?, description = ?, location = ?,
           start_at = ?, end_at = ?, all_day = ?, color = ?, updated_at = ?
       WHERE id = ? AND owner_user_id = ?`,
      [title, description, location, normStart, normEnd, allDay ? 1 : 0, color, now, id, caller.id]
    );

    const updated = await db.queryOne<CalendarEventRow>(
      'SELECT * FROM calendar_events WHERE id = ? AND owner_user_id = ?',
      [id, caller.id]
    );
    res.json({ event: updated ? mapCalendarEventRow(updated) : null });
  });

  app.delete('/api/admin/calendar/events/:id', requireAdmin, async (req, res) => {
    const db = await getDb();
    const caller = getCaller(req);
    const id = String(req.params.id ?? '');
    const existing = await db.queryOne<{ id: string }>(
      'SELECT id FROM calendar_events WHERE id = ? AND owner_user_id = ?',
      [id, caller.id]
    );
    if (!existing) {
      res.status(404).json({ error: '予定が見つかりませんでした。' });
      return;
    }
    await db.execute('DELETE FROM calendar_events WHERE id = ? AND owner_user_id = ?', [
      id,
      caller.id,
    ]);
    res.json({ ok: true });
  });

  app.get('/api/admin/calendar/export.ics', requireAdmin, async (req, res) => {
    const db = await getDb();
    const caller = getCaller(req);
    const rows = await db.queryAll<CalendarEventRow>(
      'SELECT * FROM calendar_events WHERE owner_user_id = ? ORDER BY start_at ASC',
      [caller.id]
    );
    const stamp = formatIcsUtcTimestamp(new Date().toISOString());
    const lines: string[] = [
      'BEGIN:VCALENDAR',
      'VERSION:2.0',
      'PRODID:-//Sekihara Portal//Personal Calendar//JA',
      'CALSCALE:GREGORIAN',
      'METHOD:PUBLISH',
    ];
    for (const ev of rows) {
      lines.push('BEGIN:VEVENT');
      lines.push(`UID:${ev.id}@sekihara-portal`);
      lines.push(`DTSTAMP:${stamp}`);
      if (Number(ev.all_day)) {
        lines.push(`DTSTART;VALUE=DATE:${formatIcsDateOnly(ev.start_at)}`);
        lines.push(`DTEND;VALUE=DATE:${formatIcsDateOnly(addDaysYmd(ev.end_at, 1))}`);
      } else {
        lines.push(`DTSTART:${formatIcsUtcTimestamp(ev.start_at)}`);
        lines.push(`DTEND:${formatIcsUtcTimestamp(ev.end_at)}`);
      }
      lines.push(`SUMMARY:${escapeIcsText(ev.title)}`);
      if (ev.description) lines.push(`DESCRIPTION:${escapeIcsText(ev.description)}`);
      if (ev.location) lines.push(`LOCATION:${escapeIcsText(ev.location)}`);
      lines.push('END:VEVENT');
    }
    lines.push('END:VCALENDAR');

    res.setHeader('Content-Type', 'text/calendar; charset=utf-8');
    res.setHeader('Content-Disposition', 'attachment; filename="personal-calendar.ics"');
    res.setHeader('Cache-Control', 'no-store');
    res.send(`${lines.join('\r\n')}\r\n`);
  });
}
