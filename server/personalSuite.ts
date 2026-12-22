import crypto from 'node:crypto';
import dns from 'node:dns/promises';
import type express from 'express';
import { ImapFlow } from 'imapflow';
import { simpleParser, type AddressObject } from 'mailparser';
import nodemailer, { type Transporter } from 'nodemailer';
import type sanitizeHtmlType from 'sanitize-html';
import type { DbAdapter } from './db.js';
import type { AuthenticatedAdmin } from './security.js';

let cachedSanitizeHtml: typeof sanitizeHtmlType | null = null;
async function loadSanitizeHtml(): Promise<typeof sanitizeHtmlType> {
  if (!cachedSanitizeHtml) {
    const mod = await import('sanitize-html');
    cachedSanitizeHtml = (mod.default ?? mod) as typeof sanitizeHtmlType;
  }
  return cachedSanitizeHtml;
}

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

type MailFolder = 'inbox' | 'sent' | 'drafts' | 'archive' | 'trash';
type MailFolderQuery = MailFolder | 'starred' | 'unread';
type MailSecurityMode = 'tls' | 'starttls' | 'none';
type CalendarRepeatRule = 'none' | 'daily' | 'weekly' | 'monthly' | 'yearly';

const EMAIL_RE = /^[^\s@<>]+@[^\s@<>]+\.[^\s@<>]+$/;
const HEX_COLOR_RE = /^#[0-9A-Fa-f]{6}$/;
const HOSTNAME_RE = /^[a-zA-Z0-9.-]{1,253}$/;
const MAX_OUTGOING_ATTACHMENT_BYTES = 5 * 1024 * 1024; // 5MB total cap

const ALLOWED_EVENT_COLORS = new Set([
  '#004B34',
  '#003366',
  '#1B4965',
  '#7A1F2B',
  '#3F2A56',
  '#2F3A40',
  '#B45309',
]);

const ALLOWED_REPEAT_RULES = new Set<CalendarRepeatRule>([
  'none',
  'daily',
  'weekly',
  'monthly',
  'yearly',
]);

const VALID_FOLDERS = new Set<MailFolder>(['inbox', 'sent', 'drafts', 'archive', 'trash']);

function toHalfWidthAscii(raw: string): string {
  return raw
    .replace(/\u3000/g, ' ')
    .replace(/[\uFF01-\uFF5E]/g, (ch) => String.fromCharCode(ch.charCodeAt(0) - 0xfee0));
}

function isGmailHost(host: string): boolean {
  const h = host.trim().toLowerCase();
  return h === 'imap.gmail.com' || h === 'smtp.gmail.com' || h === 'imap.googlemail.com' || h === 'smtp.googlemail.com';
}

function isAppPasswordHost(host: string): boolean {
  const h = host.trim().toLowerCase();
  return (
    isGmailHost(h) ||
    h.endsWith('.mail.me.com') ||
    h.includes('yahoo.co.jp') ||
    h.includes('mail.yahoo.com') ||
    h.includes('office365.com') ||
    h.includes('outlook.com')
  );
}

function normalizeMailUser(raw: string, host?: string): string {
  let clean = toHalfWidthAscii(raw).trim();
  if (clean.includes('@') || (host && isGmailHost(host))) {
    clean = clean.replace(/\s+/g, '');
  }
  if (host && isGmailHost(host)) {
    clean = clean.toLowerCase();
  }
  return clean;
}

function normalizeMailPassword(raw: string, host?: string): string {
  const trimmed = toHalfWidthAscii(raw).trim();
  if (!trimmed) return '';
  const isGroupedAppPass = /^[a-z0-9]{4}(?:\s+[a-z0-9]{4}){3}$/i.test(trimmed);
  if (isGroupedAppPass || (host && isAppPasswordHost(host))) {
    return trimmed.replace(/\s+/g, '');
  }
  return trimmed;
}

function normalizeMailHost(
  raw: string,
  kind?: 'imap' | 'smtp'
): { host: string; extractedPort: number | null; extractedScheme: string | null; autoFixNote?: string } {
  let s = toHalfWidthAscii(raw).trim();
  let extractedScheme: string | null = null;
  let extractedPort: number | null = null;
  const schemeMatch = s.match(/^(imaps?|smtps?|https?):\/\//i);
  if (schemeMatch) {
    extractedScheme = schemeMatch[1].toLowerCase();
    s = s.slice(schemeMatch[0].length);
  }
  s = s.split('/')[0].split('?')[0].split('#')[0].trim();
  const portMatch = s.match(/^([^:]+):(\d{1,5})$/);
  if (portMatch) {
    const p = Number(portMatch[2]);
    if (Number.isInteger(p) && p >= 1 && p <= 65535) {
      s = portMatch[1].trim();
      extractedPort = p;
    }
  }
  s = s.toLowerCase().replace(/^\[|\]$/g, '').replace(/\.+$/, '');
  let autoFixNote: string | undefined;
  if (kind === 'imap' && (s === 'smtp.gmail.com' || s === 'smtp.googlemail.com')) {
    s = 'imap.gmail.com';
    autoFixNote = 'IMAPサーバーに「smtp.gmail.com」が入力されていたため「imap.gmail.com」に自動補正しました。';
  } else if (kind === 'smtp' && (s === 'imap.gmail.com' || s === 'imap.googlemail.com')) {
    s = 'smtp.gmail.com';
    autoFixNote = 'SMTPサーバーに「imap.gmail.com」が入力されていたため「smtp.gmail.com」に自動補正しました。';
  }
  return { host: s, extractedPort, extractedScheme, autoFixNote };
}

function isBlockedHost(rawHost: string): boolean {
  const host = rawHost.trim().toLowerCase().replace(/^\[|\]$/g, '');
  if (!host || !HOSTNAME_RE.test(host) || !host.includes('.')) {
    // Require FQDN or valid IPv4 (no bare internal names like "metadata" or "localhost")
    if (!host.match(/^\d{1,3}(\.\d{1,3}){3}$/)) {
      return true;
    }
  }
  if (
    host === 'localhost' ||
    host.endsWith('.localhost') ||
    host.endsWith('.local') ||
    host.endsWith('.internal') ||
    host === 'metadata.google.internal' ||
    host === '0.0.0.0' ||
    host === '::1' ||
    host.startsWith('fe80:') ||
    host.startsWith('fc00:') ||
    host.startsWith('fd')
  ) {
    return true;
  }
  const ipv4 = host.match(/^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/);
  if (ipv4) {
    const parts = [Number(ipv4[1]), Number(ipv4[2]), Number(ipv4[3]), Number(ipv4[4])];
    if (parts.some((n) => n < 0 || n > 255)) return true;
    const [a, b] = parts;
    if (
      a === 0 ||
      a === 10 ||
      a === 127 ||
      (a === 100 && b >= 64 && b <= 127) ||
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

function parseSecurityMode(raw: unknown, fallback: MailSecurityMode): MailSecurityMode {
  if (raw === 'tls' || raw === 'starttls' || raw === 'none') return raw;
  return fallback;
}

function resolveImapConnection(
  rawPort: unknown,
  rawSecurity: unknown,
  rawSecureFlag: unknown,
  extractedPort: number | null,
  extractedScheme: string | null
): { port: number; security: MailSecurityMode; secure: boolean; doSTARTTLS?: boolean; note?: string } {
  const defaultPort = extractedScheme === 'imap' ? 143 : 993;
  const port = extractedPort ?? parsePort(rawPort, defaultPort);
  let security: MailSecurityMode;
  if (rawSecurity === 'tls' || rawSecurity === 'starttls' || rawSecurity === 'none') {
    security = rawSecurity;
  } else if (rawSecureFlag === true) {
    security = 'tls';
  } else if (rawSecureFlag === false) {
    security = port === 993 ? 'tls' : 'starttls';
  } else {
    security = port === 143 ? 'starttls' : 'tls';
  }

  let note: string | undefined;
  if (port === 143 && security === 'tls') {
    security = 'starttls';
    note = 'ポート143のため、暗号化方式をSTARTTLSに自動調整しました。';
  } else if (port === 993 && security !== 'tls') {
    security = 'tls';
    note = 'ポート993のため、暗号化方式をSSL/TLSに自動調整しました。';
  }

  return {
    port,
    security,
    secure: security === 'tls',
    doSTARTTLS: security === 'starttls' ? true : undefined,
    note,
  };
}

function resolveSmtpConnection(
  rawPort: unknown,
  rawSecurity: unknown,
  rawSecureFlag: unknown,
  extractedPort: number | null,
  extractedScheme: string | null
): { port: number; security: MailSecurityMode; secure: boolean; note?: string } {
  const defaultPort = extractedScheme === 'smtps' ? 465 : 587;
  const port = extractedPort ?? parsePort(rawPort, defaultPort);
  let security: MailSecurityMode;
  if (rawSecurity === 'tls' || rawSecurity === 'starttls' || rawSecurity === 'none') {
    security = rawSecurity;
  } else if (rawSecureFlag === true) {
    security = 'tls';
  } else if (rawSecureFlag === false) {
    security = port === 465 ? 'tls' : 'starttls';
  } else {
    security = port === 465 ? 'tls' : 'starttls';
  }

  let note: string | undefined;
  if (port === 465 && security !== 'tls') {
    security = 'tls';
    note = 'ポート465のため、暗号化方式をSSL/TLSに自動調整しました。';
  } else if ((port === 587 || port === 2525) && security === 'tls') {
    security = 'starttls';
    note = `ポート${port}のため、暗号化方式をSTARTTLSに自動調整しました。`;
  }

  return { port, security, secure: security === 'tls', note };
}

function parseEmailList(raw: unknown): string[] {
  const parts: string[] = [];
  const pushFrom = (text: string) => {
    for (const sub of text.split(/[,;\n、]+/)) {
      let clean = sub.trim();
      const angle = clean.match(/<([^<>]+)>/);
      if (angle) clean = angle[1].trim();
      clean = clean.toLowerCase();
      if (clean) parts.push(clean);
    }
  };
  if (Array.isArray(raw)) {
    for (const item of raw) {
      if (typeof item === 'string') pushFrom(item);
    }
  } else if (typeof raw === 'string') {
    pushFrom(raw);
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

function htmlToSafePlainText(html: string): string {
  return html
    .replace(/<style[\s\S]*?<\/style>/gi, '')
    .replace(/<script[\s\S]*?<\/script>/gi, '')
    .replace(/<head[\s\S]*?<\/head>/gi, '')
    .replace(/<!--[\s\S]*?-->/g, '')
    .replace(/<\s*br\s*\/?>/gi, '\n')
    .replace(/<\/\s*(p|div|tr|li|h[1-6]|blockquote)\s*>/gi, '\n')
    .replace(/<\s*li[^>]*>/gi, '・')
    .replace(/<[^>]+>/g, '')
    .replace(/&nbsp;/gi, ' ')
    .replace(/&amp;/gi, '&')
    .replace(/&lt;/gi, '<')
    .replace(/&gt;/gi, '>')
    .replace(/&quot;/gi, '"')
    .replace(/&#39;/gi, "'")
    .replace(/&#(\d+);/g, (_m, code) => {
      const n = Number(code);
      return Number.isFinite(n) && n > 0 && n < 65536 ? String.fromCharCode(n) : '';
    })
    .replace(/\r\n/g, '\n')
    .replace(/[ \t]+\n/g, '\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

function makeSnippet(text: string): string {
  const collapsed = text.replace(/\s+/g, ' ').trim();
  return collapsed.length > 140 ? `${collapsed.slice(0, 140)}…` : collapsed;
}

type MailAuthStatus = 'pass' | 'fail' | 'softfail' | 'neutral' | 'skipped' | 'none';

interface MailSecurityMeta {
  spf: MailAuthStatus;
  spfDomain?: string;
  dkim: MailAuthStatus;
  dkimDomain?: string;
  dmarc: MailAuthStatus;
  dmarcDomain?: string;
  arc: MailAuthStatus;
  bimi: {
    status: MailAuthStatus;
    logoUrl?: string;
    authorityUrl?: string;
    selector?: string;
    verified: boolean;
    hasVmc: boolean;
    domain?: string;
  };
  smime: {
    signed: boolean;
    encrypted: boolean;
    protocol?: string;
  };
  pgp: {
    signed: boolean;
    encrypted: boolean;
  };
  tls: {
    encrypted: boolean;
    version?: string;
  };
  mailedBy?: string;
  signedBy?: string;
}

function validateSafeHttpsUrl(raw: string): string | undefined {
  const trimmed = raw.trim().replace(/^<|>$/g, '');
  if (!trimmed || trimmed.length > 512) return undefined;
  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol !== 'https:') return undefined;
    if (isBlockedHost(parsed.hostname)) return undefined;
    return parsed.toString();
  } catch {
    return undefined;
  }
}

async function sanitizeEmailHtml(rawHtml: string): Promise<string> {
  if (!rawHtml || typeof rawHtml !== 'string') return '';
  const trimmed = rawHtml.slice(0, 450000);
  const sanitizeHtml = await loadSanitizeHtml();
  return sanitizeHtml(trimmed, {
    allowedTags: [
      'html', 'body', 'div', 'span', 'p', 'br', 'hr',
      'h1', 'h2', 'h3', 'h4', 'h5', 'h6',
      'a', 'img', 'table', 'thead', 'tbody', 'tfoot', 'tr', 'th', 'td', 'caption', 'colgroup', 'col',
      'ul', 'ol', 'li', 'dl', 'dt', 'dd',
      'strong', 'b', 'em', 'i', 'u', 's', 'strike', 'del', 'ins',
      'sub', 'sup', 'small', 'big', 'mark', 'code', 'pre', 'blockquote',
      'font', 'center', 'header', 'footer', 'main', 'section', 'article', 'figure', 'figcaption',
    ],
    allowedAttributes: {
      a: ['href', 'title', 'target', 'rel', 'style'],
      img: ['src', 'alt', 'title', 'width', 'height', 'style', 'border', 'align'],
      table: ['width', 'height', 'border', 'cellpadding', 'cellspacing', 'align', 'valign', 'bgcolor', 'style', 'role'],
      thead: ['align', 'valign', 'bgcolor', 'style'],
      tbody: ['align', 'valign', 'bgcolor', 'style'],
      tfoot: ['align', 'valign', 'bgcolor', 'style'],
      tr: ['align', 'valign', 'bgcolor', 'height', 'style'],
      th: ['width', 'height', 'colspan', 'rowspan', 'align', 'valign', 'bgcolor', 'style', 'scope'],
      td: ['width', 'height', 'colspan', 'rowspan', 'align', 'valign', 'bgcolor', 'style'],
      col: ['width', 'span', 'style'],
      colgroup: ['width', 'span', 'style'],
      font: ['color', 'size', 'face', 'style'],
      hr: ['color', 'size', 'width', 'align', 'style'],
      '*': ['style', 'align', 'valign', 'dir', 'lang', 'bgcolor', 'width', 'height', 'class'],
    },
    allowedSchemes: ['http', 'https', 'mailto', 'tel'],
    allowedSchemesByTag: {
      a: ['http', 'https', 'mailto', 'tel'],
      img: ['http', 'https', 'data'],
    },
    allowedSchemesAppliedToAttributes: ['href', 'src'],
    allowProtocolRelative: false,
    allowedStyles: {
      '*': {
        color: [/^#[0-9a-f]{3,8}$/i, /^rgb\([\d\s.,%]+\)$/i, /^rgba\([\d\s.,%]+\)$/i, /^[a-z]+$/i],
        'background-color': [/^#[0-9a-f]{3,8}$/i, /^rgb\([\d\s.,%]+\)$/i, /^rgba\([\d\s.,%]+\)$/i, /^[a-z]+$/i, /^transparent$/i],
        background: [/^#[0-9a-f]{3,8}$/i, /^rgb\([\d\s.,%]+\)$/i, /^rgba\([\d\s.,%]+\)$/i, /^[a-z]+$/i, /^transparent$/i, /^none$/i],
        'text-align': [/^(left|right|center|justify)$/i],
        'text-decoration': [/^(none|underline|line-through|overline)$/i],
        'text-transform': [/^(none|uppercase|lowercase|capitalize)$/i],
        'font-size': [/^\d+(\.\d+)?(px|em|rem|pt|%)$/i, /^(small|medium|large|x-small|x-large|xx-large|smaller|larger)$/i],
        'font-weight': [/^(normal|bold|bolder|lighter|[1-9]00)$/i],
        'font-style': [/^(normal|italic|oblique)$/i],
        'font-family': [/^[a-z0-9\s,'"_-]+$/i],
        'line-height': [/^\d+(\.\d+)?(px|em|rem|pt|%)?$/i, /^normal$/i],
        'letter-spacing': [/^-?\d+(\.\d+)?(px|em|rem|pt)$/i, /^normal$/i],
        padding: [/^[\d.\spxemrt%auto-]+$/i],
        'padding-top': [/^[\d.]+(px|em|rem|pt|%)$/i],
        'padding-right': [/^[\d.]+(px|em|rem|pt|%)$/i],
        'padding-bottom': [/^[\d.]+(px|em|rem|pt|%)$/i],
        'padding-left': [/^[\d.]+(px|em|rem|pt|%)$/i],
        margin: [/^[\d.\spxemrt%auto-]+$/i],
        'margin-top': [/^-?[\d.]+(px|em|rem|pt|%|auto)$/i],
        'margin-right': [/^-?[\d.]+(px|em|rem|pt|%|auto)$/i],
        'margin-bottom': [/^-?[\d.]+(px|em|rem|pt|%|auto)$/i],
        'margin-left': [/^-?[\d.]+(px|em|rem|pt|%|auto)$/i],
        border: [/^[\w\s#(),.%-]+$/i],
        'border-top': [/^[\w\s#(),.%-]+$/i],
        'border-right': [/^[\w\s#(),.%-]+$/i],
        'border-bottom': [/^[\w\s#(),.%-]+$/i],
        'border-left': [/^[\w\s#(),.%-]+$/i],
        'border-color': [/^#[0-9a-f]{3,8}$/i, /^rgb\([\d\s.,%]+\)$/i, /^rgba\([\d\s.,%]+\)$/i, /^[a-z\s]+$/i],
        'border-width': [/^[\d.\spxemrt]+$/i],
        'border-style': [/^(none|solid|dashed|dotted|double)$/i],
        'border-radius': [/^[\d.\spxemrt%]+$/i],
        'border-collapse': [/^(collapse|separate)$/i],
        'border-spacing': [/^[\d.\spxemrt]+$/i],
        width: [/^(\d+(\.\d+)?(px|em|rem|pt|%)|auto)$/i],
        'max-width': [/^(\d+(\.\d+)?(px|em|rem|pt|%)|none)$/i],
        'min-width': [/^(\d+(\.\d+)?(px|em|rem|pt|%)|auto)$/i],
        height: [/^(\d+(\.\d+)?(px|em|rem|pt|%)|auto)$/i],
        'max-height': [/^(\d+(\.\d+)?(px|em|rem|pt|%)|none)$/i],
        display: [/^(block|inline|inline-block|table|table-row|table-cell|flex|inline-flex|none)$/i],
        'vertical-align': [/^(top|middle|bottom|baseline|sub|super|text-top|text-bottom)$/i],
        'white-space': [/^(normal|nowrap|pre|pre-wrap|pre-line)$/i],
        'word-break': [/^(normal|break-all|break-word|keep-all)$/i],
        'overflow-wrap': [/^(normal|break-word|anywhere)$/i],
        'table-layout': [/^(auto|fixed)$/i],
        float: [/^(left|right|none)$/i],
        clear: [/^(left|right|both|none)$/i],
        'list-style-type': [/^(none|disc|circle|square|decimal)$/i],
        opacity: [/^(0(\.\d+)?|1(\.0+)?)$/],
      },
    },
    transformTags: {
      a: (tagName, attribs) => {
        const href = (attribs.href || '').trim();
        const isSafe = /^(https?:|mailto:|tel:)/i.test(href);
        if (!isSafe) {
          const fallbackAttribs: Record<string, string> = {};
          if (attribs.style) fallbackAttribs.style = attribs.style;
          return { tagName: 'span', attribs: fallbackAttribs };
        }
        return {
          tagName,
          attribs: {
            ...attribs,
            href,
            target: '_blank',
            rel: 'noopener noreferrer nofollow',
          },
        };
      },
      img: (tagName, attribs) => {
        const src = (attribs.src || '').trim();
        const isSafeHttp = /^https?:\/\//i.test(src);
        const isSafeData = /^data:image\/(png|jpe?g|gif|webp|bmp);base64,[A-Za-z0-9+/=]+$/i.test(src);
        if (!isSafeHttp && !isSafeData) {
          return { tagName: 'span', attribs: {} };
        }
        return {
          tagName,
          attribs: {
            ...attribs,
            src,
            referrerpolicy: 'no-referrer',
            loading: 'lazy',
          },
        };
      },
    },
    disallowedTagsMode: 'discard',
  }).slice(0, 350000);
}

function replaceInlineCidImages(
  html: string,
  attachments: Array<{ cid?: string; contentType?: string; content?: Buffer; size?: number }>
): string {
  if (!html || !attachments?.length) return html;
  const cidMap = new Map<string, string>();
  for (const att of attachments) {
    if (!att.cid || !att.content || !att.contentType) continue;
    if (att.content.length > 260 * 1024) continue;
    if (!/^image\/(png|jpe?g|gif|webp|bmp)$/i.test(att.contentType)) continue;
    const key = att.cid.replace(/^<|>$/g, '').trim().toLowerCase();
    cidMap.set(key, `data:${att.contentType};base64,${att.content.toString('base64')}`);
  }
  if (cidMap.size === 0) return html;
  return html.replace(/src=(["'])cid:([^"']+)\1/gi, (match, quote, rawCid) => {
    const key = String(rawCid).replace(/^<|>$/g, '').trim().toLowerCase();
    const dataUrl = cidMap.get(key);
    return dataUrl ? `src=${quote}${dataUrl}${quote}` : match;
  });
}

function normalizeAuthStatus(raw: string | undefined): MailAuthStatus {
  const v = (raw || '').toLowerCase();
  if (v === 'pass') return 'pass';
  if (v === 'fail' || v === 'hardfail' || v === 'temperror' || v === 'permerror') return 'fail';
  if (v === 'softfail') return 'softfail';
  if (v === 'neutral') return 'neutral';
  if (v === 'skipped') return 'skipped';
  return 'none';
}

const bimiDnsCache = new Map<string, { expires: number; logoUrl?: string; authorityUrl?: string }>();

async function lookupBimiDns(domain: string, selector = 'default'): Promise<{ logoUrl?: string; authorityUrl?: string }> {
  const cleanDomain = domain.trim().toLowerCase();
  const cleanSel = selector.trim().toLowerCase().replace(/[^a-z0-9_-]/g, '') || 'default';
  if (!cleanDomain || !cleanDomain.includes('.') || isBlockedHost(cleanDomain)) return {};
  const cacheKey = `${cleanSel}._bimi.${cleanDomain}`;
  const cached = bimiDnsCache.get(cacheKey);
  if (cached && cached.expires > Date.now()) {
    return { logoUrl: cached.logoUrl, authorityUrl: cached.authorityUrl };
  }
  try {
    const records = await Promise.race([
      dns.resolveTxt(cacheKey),
      new Promise<string[][]>((_res, rej) => setTimeout(() => rej(new Error('dns timeout')), 1500)),
    ]);
    for (const chunks of records) {
      const txt = chunks.join('');
      if (!/v=BIMI1/i.test(txt)) continue;
      const lMatch = txt.match(/\bl\s*=\s*([^;\s]+)/i);
      const aMatch = txt.match(/\ba\s*=\s*([^;\s]+)/i);
      const logoUrl = lMatch ? validateSafeHttpsUrl(lMatch[1]) : undefined;
      const authorityUrl = aMatch ? validateSafeHttpsUrl(aMatch[1]) : undefined;
      bimiDnsCache.set(cacheKey, { expires: Date.now() + 30 * 60 * 1000, logoUrl, authorityUrl });
      return { logoUrl, authorityUrl };
    }
    bimiDnsCache.set(cacheKey, { expires: Date.now() + 10 * 60 * 1000 });
    return {};
  } catch {
    bimiDnsCache.set(cacheKey, { expires: Date.now() + 5 * 60 * 1000 });
    return {};
  }
}

async function extractSecurityMeta(input: {
  headers?: unknown;
  headerLines?: readonly { key: string; line: string }[];
  fromEmail: string;
}): Promise<MailSecurityMeta> {
  const meta: MailSecurityMeta = {
    spf: 'none',
    dkim: 'none',
    dmarc: 'none',
    arc: 'none',
    bimi: {
      status: 'none',
      verified: false,
      hasVmc: false,
    },
    smime: {
      signed: false,
      encrypted: false,
    },
    pgp: {
      signed: false,
      encrypted: false,
    },
    tls: {
      encrypted: false,
    },
  };

  const lines = input.headerLines || [];
  const getAllLines = (key: string): string[] => {
    const lk = key.toLowerCase();
    return lines
      .filter((h) => h.key.toLowerCase() === lk)
      .map((h) => h.line.replace(/^[^:]+:\s*/, '').replace(/\r?\n[ \t]+/g, ' ').trim());
  };

  const authResults = [
    ...getAllLines('authentication-results'),
    ...getAllLines('arc-authentication-results'),
  ];
  const combinedAuth = authResults.join(' ; ');

  if (combinedAuth) {
    const spfMatch = combinedAuth.match(/\bspf=(pass|fail|softfail|neutral|temperror|permerror|none)/i);
    if (spfMatch) meta.spf = normalizeAuthStatus(spfMatch[1]);
    const spfDomainMatch = combinedAuth.match(/\bsmtp\.mailfrom=([^\s;<>]+@)?([^\s;<>]+)/i);
    if (spfDomainMatch) meta.spfDomain = spfDomainMatch[2].replace(/[)>]+$/, '').toLowerCase();

    const dkimMatch = combinedAuth.match(/\bdkim=(pass|fail|neutral|temperror|permerror|none)/i);
    if (dkimMatch) meta.dkim = normalizeAuthStatus(dkimMatch[1]);
    const dkimDomainMatch = combinedAuth.match(/\bheader\.d=([^\s;<>]+)/i) || combinedAuth.match(/\bheader\.i=@([^\s;<>]+)/i);
    if (dkimDomainMatch) meta.dkimDomain = dkimDomainMatch[1].replace(/[)>]+$/, '').toLowerCase();

    const dmarcMatch = combinedAuth.match(/\bdmarc=(pass|fail|bestguesspass|temperror|permerror|none)/i);
    if (dmarcMatch) {
      meta.dmarc = dmarcMatch[1].toLowerCase() === 'bestguesspass' ? 'neutral' : normalizeAuthStatus(dmarcMatch[1]);
    }
    const dmarcDomainMatch = combinedAuth.match(/\bheader\.from=([^\s;<>]+)/i);
    if (dmarcDomainMatch) meta.dmarcDomain = dmarcDomainMatch[1].replace(/[)>]+$/, '').toLowerCase();

    const arcMatch = combinedAuth.match(/\barc=(pass|fail|none)/i);
    if (arcMatch) meta.arc = normalizeAuthStatus(arcMatch[1]);

    const bimiMatch = combinedAuth.match(/\bbimi=(pass|fail|skipped|neutral|temperror|permerror|none)/i);
    if (bimiMatch) meta.bimi.status = normalizeAuthStatus(bimiMatch[1]);
    const bimiDomainMatch = combinedAuth.match(/\bbimi=[^\n;]*header\.d=([^\s;<>]+)/i);
    if (bimiDomainMatch) meta.bimi.domain = bimiDomainMatch[1].replace(/[)>]+$/, '').toLowerCase();
  }

  // Fallback header map reads for SPF/return-path
  const returnPath = getHeaderString(input.headers, 'return-path');
  if (!meta.spfDomain && returnPath.includes('@')) {
    meta.spfDomain = returnPath.split('@')[1].replace(/[>\s]/g, '').toLowerCase();
  }
  const fromDomain = (input.fromEmail || '').split('@')[1]?.toLowerCase() || '';
  meta.mailedBy = meta.spfDomain || fromDomain || undefined;
  meta.signedBy = meta.dkimDomain || undefined;

  // BIMI headers (BIMI-Location / BIMI-Selector / BIMI-Indicator)
  const bimiLoc = getAllLines('bimi-location')[0] || getHeaderString(input.headers, 'bimi-location');
  if (bimiLoc) {
    const lMatch = bimiLoc.match(/\bl\s*=\s*([^;\s]+)/i);
    const aMatch = bimiLoc.match(/\ba\s*=\s*([^;\s]+)/i);
    if (lMatch) meta.bimi.logoUrl = validateSafeHttpsUrl(lMatch[1]);
    if (aMatch) meta.bimi.authorityUrl = validateSafeHttpsUrl(aMatch[1]);
    if (meta.bimi.authorityUrl) meta.bimi.hasVmc = true;
  }
  const bimiSel = getAllLines('bimi-selector')[0] || getHeaderString(input.headers, 'bimi-selector');
  if (bimiSel) {
    const sMatch = bimiSel.match(/\bs\s*=\s*([^;\s]+)/i);
    if (sMatch) meta.bimi.selector = sMatch[1].trim().slice(0, 40);
  }
  const bimiInd = getAllLines('bimi-indicator')[0] || getHeaderString(input.headers, 'bimi-indicator');
  if (!meta.bimi.logoUrl && bimiInd && bimiInd.length < 48000) {
    const compact = bimiInd.replace(/\s+/g, '');
    if (/^[A-Za-z0-9+/=]+$/.test(compact)) {
      meta.bimi.logoUrl = `data:image/svg+xml;base64,${compact}`;
    }
  }

  // If DMARC passed and no BIMI header URL was attached, perform a quick DNS TXT lookup for default._bimi.<domain>
  const bimiTargetDomain = meta.bimi.domain || meta.dmarcDomain || fromDomain;
  if (!meta.bimi.logoUrl && bimiTargetDomain && (meta.dmarc === 'pass' || meta.bimi.status === 'pass')) {
    const dnsRes = await lookupBimiDns(bimiTargetDomain, meta.bimi.selector || 'default');
    if (dnsRes.logoUrl) meta.bimi.logoUrl = dnsRes.logoUrl;
    if (dnsRes.authorityUrl) {
      meta.bimi.authorityUrl = dnsRes.authorityUrl;
      meta.bimi.hasVmc = true;
    }
    if (meta.bimi.logoUrl && !meta.bimi.domain) meta.bimi.domain = bimiTargetDomain;
  }

  if (meta.bimi.status === 'pass' || (meta.bimi.hasVmc && meta.dmarc === 'pass' && Boolean(meta.bimi.logoUrl))) {
    meta.bimi.verified = true;
  }

  // S/MIME & PGP/MIME detection from top-level Content-Type
  const contentTypeLines = getAllLines('content-type').join(' ; ').toLowerCase();
  if (/application\/(x-)?pkcs7-signature/i.test(contentTypeLines) || /smime-type\s*=\s*signed-data/i.test(contentTypeLines)) {
    meta.smime.signed = true;
    meta.smime.protocol = 'S/MIME (PKCS#7)';
  }
  if (/application\/(x-)?pkcs7-mime/i.test(contentTypeLines) && /smime-type\s*=\s*enveloped-data/i.test(contentTypeLines)) {
    meta.smime.encrypted = true;
    meta.smime.protocol = 'S/MIME (PKCS#7)';
  }
  if (/application\/pgp-signature/i.test(contentTypeLines)) {
    meta.pgp.signed = true;
  }
  if (/application\/pgp-encrypted/i.test(contentTypeLines)) {
    meta.pgp.encrypted = true;
  }

  // TLS transport encryption detection from Received headers
  const receivedLines = getAllLines('received').join(' ; ');
  const tlsVerMatch = receivedLines.match(/\b(TLSv1\.[23]|TLS1_[23])\b/i);
  if (tlsVerMatch || /\bwith\s+ESMTPSA?\b/i.test(receivedLines)) {
    meta.tls.encrypted = true;
    if (tlsVerMatch) {
      meta.tls.version = tlsVerMatch[1].replace('1_', 'v1.');
    }
  }

  return meta;
}

function safeJsonSecurityMeta(raw: string | null | undefined): MailSecurityMeta | null {
  if (!raw || raw === '{}') return null;
  try {
    const parsed = JSON.parse(raw);
    if (!parsed || typeof parsed !== 'object') return null;
    if (!('spf' in parsed) && !('bimi' in parsed) && !('smime' in parsed)) return null;
    return parsed as MailSecurityMeta;
  } catch {
    return null;
  }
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

function sanitizeLabels(raw: unknown): string[] {
  if (!Array.isArray(raw)) return [];
  const out: string[] = [];
  for (const item of raw) {
    if (typeof item !== 'string') continue;
    const clean = item.trim().slice(0, 24);
    if (clean && !out.includes(clean)) out.push(clean);
    if (out.length >= 10) break;
  }
  return out;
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

function collectErrorDiagnostics(err: unknown): {
  code: string;
  serverResponseCode: string;
  responseText: string;
  response: string;
  message: string;
  authFailed: boolean;
  reason: string;
} {
  const e = err && typeof err === 'object' ? (err as Record<string, unknown>) : {};
  const cause = e.cause && typeof e.cause === 'object' ? (e.cause as Record<string, unknown>) : {};
  const code = String(e.code || cause.code || '').trim();
  const serverResponseCode = String(e.serverResponseCode || e.responseCode || '').trim();
  const responseText = String(e.responseText || '').trim();
  const response = String(e.response || '').trim();
  const message =
    err instanceof Error ? err.message : typeof e.message === 'string' ? e.message : String(err ?? '');
  const reason = String(e.reason || cause.reason || '').trim();
  const authFailed = Boolean(e.authenticationFailed);
  return { code, serverResponseCode, responseText, response, message, authFailed, reason };
}

function formatGmailAuthHint(kind: 'IMAP' | 'SMTP'): string {
  return `Gmailでは通常のログインパスワードは使用できません。次の3ステップで「アプリパスワード」を発行して入力してください：(1) Googleアカウントの「2段階認証プロセス」を有効化 → (2) 「アプリパスワード」（16桁）を作成 → (3) 16桁を貼り付け（空白は自動除去されます）。ユーザー名は @gmail.com まで含む全メールアドレスです。${kind === 'IMAP' ? 'また、Gmail設定の「メール転送と POP/IMAP」でIMAPが有効か確認してください。' : ''}`;
}

function formatImapError(err: unknown, host?: string, port?: number): string {
  const d = collectErrorDiagnostics(err);
  const combined = `${d.code} ${d.serverResponseCode} ${d.responseText} ${d.response} ${d.reason} ${d.message}`.toLowerCase();
  const hostInfo = host ? `${host}${port ? `:${port}` : ''}` : '';
  const gmail = Boolean(host && isGmailHost(host));

  if (
    gmail &&
    (combined.includes('application-specific password') ||
      combined.includes('invalid credentials') ||
      combined.includes('authenticationfailed') ||
      combined.includes('badcredentials') ||
      combined.includes('webalert') ||
      d.authFailed)
  ) {
    if (combined.includes('webalert')) {
      return `Gmail側で追加の本人確認（WEBALERT）が求められています。${formatGmailAuthHint('IMAP')}`;
    }
    if (combined.includes('imap') && (combined.includes('disabled') || combined.includes('not enabled'))) {
      return `GmailでIMAPアクセスが無効になっています。Gmailの「設定 → すべての設定を表示 → メール転送と POP/IMAP」で「IMAPを有効にする」を選択・保存してから再試行してください。`;
    }
    return `GmailのIMAP認証に失敗しました（${hostInfo || 'imap.gmail.com:993'}）。${formatGmailAuthHint('IMAP')}`;
  }
  if (gmail && combined.includes('imap') && (combined.includes('disabled') || combined.includes('not enabled'))) {
    return `GmailでIMAPアクセスが無効になっています。Gmailの「設定 → すべての設定を表示 → メール転送と POP/IMAP」で「IMAPを有効にする」を選択・保存してから再試行してください。`;
  }
  if (
    d.authFailed ||
    combined.includes('authenticationfailed') ||
    combined.includes('authentication failed') ||
    combined.includes('invalid credentials') ||
    combined.includes('login failed') ||
    combined.includes('bad login') ||
    combined.includes('application-specific password') ||
    combined.includes('app password')
  ) {
    return `IMAP認証に失敗しました${hostInfo ? `（${hostInfo}）` : ''}。ユーザー名（通常はメールアドレス全体）とパスワードを確認してください。Gmail・Yahoo!・iCloud等の場合は「アプリパスワード」が必要です。${d.responseText ? ` [詳細: ${d.responseText.slice(0, 100)}]` : ''}`;
  }
  if (
    combined.includes('err_tls_cert_altname_invalid') ||
    combined.includes('hostname/ip does not match') ||
    combined.includes('altnames')
  ) {
    return `IMAPサーバーのSSL証明書とホスト名（${host || '指定ホスト'}）が一致しません。レンタルサーバー（Xserver・さくら等）の場合は、独自ドメインではなくサーバー公式の初期ホスト名（例: svXXXX.xserver.jp / XXX.sakura.ne.jp）を入力してください。`;
  }
  if (
    combined.includes('self signed') ||
    combined.includes('self_signed') ||
    combined.includes('unable to verify') ||
    combined.includes('certificate')
  ) {
    return `IMAPのSSL/TLS証明書検証に失敗しました${hostInfo ? `（${hostInfo}）` : ''}。公式メールサーバーホスト名とポート設定（SSL/TLS: 993 / STARTTLS: 143）を確認してください。${d.code ? ` [${d.code}]` : ''}`;
  }
  if (
    combined.includes('wrong version number') ||
    combined.includes('ssl3_get_record') ||
    combined.includes('packet length too long') ||
    combined.includes('eproto')
  ) {
    return `ポート番号と暗号化方式の組み合わせが一致しません${hostInfo ? `（${hostInfo}）` : ''}。ポート993では「SSL/TLS」、ポート143では「STARTTLS」を選択してください。`;
  }
  if (combined.includes('enotfound') || combined.includes('eai_again') || combined.includes('getaddrinfo')) {
    return `IMAPサーバーのホスト名が見つかりません${host ? `（${host}）` : ''}。スペルや「imap://」等の余計な文字がないか確認してください。`;
  }
  if (combined.includes('etimedout') || combined.includes('timeout')) {
    return `IMAPサーバーへの接続がタイムアウトしました${hostInfo ? `（${hostInfo}）` : ''}。ホスト名・ポート番号・暗号化方式（993 SSL/TLS または 143 STARTTLS）を確認してください。サーバー側のファイアウォールや海外IP制限（Xserver・さくら等の「IMAP海外アクセス制限」等）が有効になっていないかもご確認ください。`;
  }
  if (combined.includes('econnrefused')) {
    return `IMAPサーバーへの接続が拒否されました${hostInfo ? `（${hostInfo}）` : ''}。ポート番号（通常993または143）とIMAP有効化設定を確認してください。`;
  }
  if (combined.includes('econnreset') || combined.includes('socket closed') || combined.includes('connection closed')) {
    return `IMAPサーバーとの接続が途中で切断されました${hostInfo ? `（${hostInfo}）` : ''}。暗号化方式（SSL/TLS ↔ STARTTLS）を切り替えるか、サーバー側のIMAP接続許可・海外IP制限をご確認ください。`;
  }
  if (combined.includes('mailbox') && combined.includes('not')) {
    return `指定したIMAPフォルダが見つかりませんでした。フォルダ名を「INBOX」にして再試行してください。`;
  }
  const detail = d.responseText || d.message || d.code;
  return detail ? `IMAP接続エラー: ${detail.slice(0, 180)}` : 'IMAP接続に失敗しました。';
}

function createImapClient(opts: {
  host: string;
  port: number;
  security: MailSecurityMode;
  user: string;
  pass: string;
}): ImapFlow {
  const isTls = opts.security === 'tls';
  const client = new ImapFlow({
    host: opts.host,
    port: opts.port,
    secure: isTls,
    doSTARTTLS: opts.security === 'starttls' ? true : undefined,
    auth: { user: opts.user, pass: opts.pass },
    logger: false,
    disableAutoIdle: true,
    tls:
      opts.security === 'none'
        ? undefined
        : {
            minVersion: 'TLSv1.2',
            rejectUnauthorized: true,
            servername: opts.host,
          },
    connectionTimeout: 20000,
    greetingTimeout: 20000,
    socketTimeout: 30000,
  });
  // Prevent unhandled EventEmitter errors from crashing the process on network reset
  client.on('error', () => {
    // Handled via try/catch on awaited operations
  });
  return client;
}

function formatEnhancedSmtpError(err: unknown, baseFormatter: (e: unknown) => string, host?: string, port?: number): string {
  const d = collectErrorDiagnostics(err);
  const combined = `${d.code} ${d.serverResponseCode} ${d.responseText} ${d.response} ${d.reason} ${d.message}`.toLowerCase();
  const gmail = Boolean(host && isGmailHost(host));
  if (
    gmail &&
    (d.code === 'EAUTH' ||
      d.serverResponseCode === '534' ||
      d.serverResponseCode === '535' ||
      combined.includes('application-specific password') ||
      combined.includes('username and password not accepted') ||
      combined.includes('badcredentials') ||
      combined.includes('invalid credentials') ||
      combined.includes('authentication failed'))
  ) {
    return `GmailのSMTP認証に失敗しました（${host || 'smtp.gmail.com'}${port ? `:${port}` : ''}）。${formatGmailAuthHint('SMTP')}`;
  }
  if (combined.includes('err_tls_cert_altname_invalid') || combined.includes('hostname/ip does not match')) {
    return `SMTPサーバーのSSL証明書とホスト名（${host || '指定ホスト'}）が一致しません。レンタルサーバー公式の初期ホスト名（例: svXXXX.xserver.jp / XXX.sakura.ne.jp）を入力してください。`;
  }
  if (combined.includes('etimedout') || combined.includes('econnreset')) {
    return `SMTPサーバーへの接続がタイムアウトまたは切断されました${host ? `（${host}${port ? `:${port}` : ''}）` : ''}。ポート番号（465 SSL/TLS または 587 STARTTLS）およびメールサーバー側の送信制限をご確認ください。`;
  }
  return baseFormatter(err);
}

function escapeIcsText(value: string): string {
  return value
    .replace(/\\/g, '\\\\')
    .replace(/\r\n|\r|\n/g, '\\n')
    .replace(/,/g, '\\,')
    .replace(/;/g, '\\;');
}

function unescapeIcsText(value: string): string {
  return value
    .replace(/\\n/gi, '\n')
    .replace(/\\,/g, ',')
    .replace(/\\;/g, ';')
    .replace(/\\\\/g, '\\');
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

function parseIcsDateValue(raw: string): { value: string; allDay: boolean } | null {
  const clean = raw.trim();
  const dateOnly = clean.match(/^(\d{4})(\d{2})(\d{2})$/);
  if (dateOnly) {
    return { value: `${dateOnly[1]}-${dateOnly[2]}-${dateOnly[3]}`, allDay: true };
  }
  const dtMatch = clean.match(/^(\d{4})(\d{2})(\d{2})T(\d{2})(\d{2})(\d{2})(Z?)$/);
  if (dtMatch) {
    const iso = `${dtMatch[1]}-${dtMatch[2]}-${dtMatch[3]}T${dtMatch[4]}:${dtMatch[5]}:${dtMatch[6]}${dtMatch[7] || ''}`;
    const d = new Date(iso);
    if (!Number.isNaN(d.getTime())) {
      return { value: d.toISOString(), allDay: false };
    }
  }
  return null;
}

interface ParsedIcsEvent {
  title: string;
  description: string;
  location: string;
  startAt: string;
  endAt: string;
  allDay: boolean;
  repeatRule: CalendarRepeatRule;
  repeatUntil: string | null;
}

function parseIcsContent(rawIcs: string): ParsedIcsEvent[] {
  // Unfold RFC 5545 folded lines
  const unfolded = rawIcs.replace(/\r\n[ \t]/g, '').replace(/\n[ \t]/g, '').replace(/\r\n/g, '\n');
  const lines = unfolded.split('\n');
  const results: ParsedIcsEvent[] = [];
  let current: Record<string, string> | null = null;

  for (const line of lines) {
    if (line === 'BEGIN:VEVENT') {
      current = {};
      continue;
    }
    if (line === 'END:VEVENT' && current) {
      const title = unescapeIcsText(current.SUMMARY || '').trim().slice(0, 120);
      const rawStart = current.DTSTART || '';
      const rawEnd = current.DTEND || '';
      const parsedStart = parseIcsDateValue(rawStart);
      if (title && parsedStart) {
        let endAt = parsedStart.value;
        const parsedEnd = rawEnd ? parseIcsDateValue(rawEnd) : null;
        if (parsedEnd) {
          if (parsedStart.allDay && parsedEnd.allDay && parsedEnd.value > parsedStart.value) {
            // RFC 5545 all-day DTEND is exclusive
            endAt = addDaysYmd(parsedEnd.value, -1);
          } else {
            endAt = parsedEnd.value;
          }
        } else if (!parsedStart.allDay) {
          endAt = new Date(Date.parse(parsedStart.value) + 60 * 60 * 1000).toISOString();
        }

        let repeatRule: CalendarRepeatRule = 'none';
        let repeatUntil: string | null = null;
        if (current.RRULE) {
          const freqMatch = current.RRULE.match(/FREQ=(DAILY|WEEKLY|MONTHLY|YEARLY)/i);
          if (freqMatch) {
            repeatRule = freqMatch[1].toLowerCase() as CalendarRepeatRule;
          }
          const untilMatch = current.RRULE.match(/UNTIL=([0-9TZ]+)/i);
          if (untilMatch) {
            const parsedUntil = parseIcsDateValue(untilMatch[1]);
            if (parsedUntil) repeatUntil = parsedUntil.value.slice(0, 10);
          }
        }

        results.push({
          title,
          description: unescapeIcsText(current.DESCRIPTION || '').trim().slice(0, 4000),
          location: unescapeIcsText(current.LOCATION || '').trim().slice(0, 200),
          startAt: parsedStart.value,
          endAt,
          allDay: parsedStart.allDay,
          repeatRule,
          repeatUntil,
        });
      }
      current = null;
      continue;
    }
    if (!current) continue;
    const colonIdx = line.indexOf(':');
    if (colonIdx <= 0) continue;
    const keyPart = line.slice(0, colonIdx);
    const valPart = line.slice(colonIdx + 1);
    const keyName = keyPart.split(';')[0].toUpperCase();
    current[keyName] = valPart;
  }
  return results.slice(0, 300);
}

interface MailAccountRow {
  user_id: string;
  display_name: string;
  email_address: string;
  imap_host: string;
  imap_port: number;
  imap_secure: number;
  imap_security?: string;
  imap_mailbox?: string;
  imap_user: string;
  imap_pass_enc: string;
  smtp_use_system: number;
  smtp_host: string;
  smtp_port: number;
  smtp_secure: number;
  smtp_security?: string;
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
  body_html?: string;
  snippet: string;
  attachments_json: string;
  labels_json?: string;
  inbox_category?: string;
  security_meta_json?: string;
  is_read: number;
  is_starred: number;
  sent_at: string;
  created_at: string;
  updated_at: string;
}

type MailInboxCategory = 'primary' | 'updates';

const VALID_INBOX_CATEGORIES = new Set<MailInboxCategory>(['primary', 'updates']);

const AUTOMATED_LOCAL_PART_RE =
  /^(no[-_.]?reply|do[-_.]?not[-_.]?reply|donotreply|reply[-_.]?no|mailer[-_.]?daemon|postmaster|bounces?|notifications?|notify|alerts?|updates?|news(letter)?|magazine|mailmag|melmaga|digest|promo(tions?)?|marketing|campaign|billing|invoice|receipts?|statements?|orders?|shipping|delivery|deliver|confirm(ation)?|automated?|auto[-_.]?(mail|reply|send|notify)?|system|daemon|robot|bot|security|accounts?|calendar[-_.]?notification|comments[-_.]?noreply|forum|community|send[-_.]?only|info[-_.]?noreply|support[-_.]?noreply|news[-_.]?letter|noreply[-_+].*)$/i;

const BULK_DOMAIN_RE =
  /(^|\.)(mailchimp\.com|sendgrid\.net|amazonses\.com|mailgun\.org|mandrillapp\.com|sparkpostmail\.com|postmarkapp\.com|klaviyo\.com|marketo\.com|hubspotemail\.net|constantcontact\.com|campaign-archive\.com|bounces?\.|em\d*\.|email\.|mail\.|news\.|mkt\.|notify\.|notifications?\.|noreply\.|accounts\.google\.com|facebookmail\.com|linkedin\.com|github\.com|gitlab\.com|stripe\.com|paypal\.com|paypal\.co\.jp|amazon\.co\.jp|amazon\.com|rakuten\.co\.jp|mercari\.jp|yahoo\.co\.jp|x\.com|twitter\.com|slack\.com|notion\.so|zoom\.us|dropbox\.com|apple\.com|id\.apple\.com|microsoft\.com|microsoftonline\.com|atlassian\.net|figma\.com|vercel\.com|cloudflare\.com|netlify\.com|linear\.app|trello\.com|asana\.com|zendesk\.com|intercom-mail\.com|salesforce\.com|shopify\.com|square\.com|squareup\.com|freee\.co\.jp|moneyforward\.com|note\.com|connpass\.com|peatix\.com|prtimes\.jp|wantedly\.com|indeed\.com|doda\.jp|rikunabi\.com|mynavi\.jp|hotpepper\.jp|tabelog\.com|jalan\.net|booking\.com|expedia\.co\.jp|airbnb\.com|uber\.com|ana\.co\.jp|jal\.co\.jp|jreast\.co\.jp|sagawa-exp\.co\.jp|kuronekoyamato\.co\.jp|post\.japanpost\.jp)$/i;

const AUTOMATED_SUBJECT_RE =
  /(【\s*(自動送信|配信専用|送信専用|お知らせ|ご案内|メルマガ|重要なお知らせ|新着|通知|決済|領収書|注文確認|発送|認証|確認)\s*】|\[(?:auto|no-?reply|newsletter|digest|alert|notification|github|gitlab|jira|slack|notion)\]|認証コード|確認コード|ワンタイムパスワード|ログイン通知|セキュリティ通知|パスワード(の)?(再設定|変更|リセット)|お支払い(完了|確認)|決済完了|領収書|請求書発行|ご?注文(確認|ありがとう|完了)|発送のお知らせ|配送完了|ご利用明細|メールマガジン|メルマガ|配信停止|verification code|one[- ]time password|security alert|sign[- ]in attempt|password reset|your receipt|your invoice|order confirmation|weekly digest|daily digest|monthly newsletter|unsubscribe|release notes|new comment on|mentioned you in)/i;

const AUTOMATED_BODY_RE =
  /(unsubscribe|manage (your )?(email )?preferences|notification settings|opt[- ]?out|this (is an )?automated (message|email)|do not reply to this email|配信停止|配信解除|購読解除|メールの配信設定|受信設定の変更|このメールは送信専用|自動(で)?送信(されてい)?ます|ご返信いただいてもお答えできません|返信できません)/i;

const REPLY_SUBJECT_RE = /^\s*((re|fwd?|返信|転送)\s*[:：]|\[fwd)/i;

function getHeaderString(headers: unknown, key: string): string {
  if (!headers || typeof (headers as Map<string, unknown>).get !== 'function') return '';
  const val = (headers as Map<string, unknown>).get(key.toLowerCase());
  if (!val) return '';
  if (typeof val === 'string') return val;
  if (Array.isArray(val)) return val.map((x) => String(x)).join(' ');
  if (typeof val === 'object' && 'value' in (val as Record<string, unknown>)) {
    const inner = (val as Record<string, unknown>).value;
    if (typeof inner === 'string') return inner;
  }
  return String(val);
}

function classifyInboxCategory(input: {
  fromEmail: string;
  fromName?: string;
  subject: string;
  bodyText: string;
  inReplyTo?: string | null;
  headers?: unknown;
  contactEmails?: Set<string>;
}): MailInboxCategory {
  const email = (input.fromEmail || '').trim().toLowerCase();
  const atIdx = email.indexOf('@');
  const localPart = atIdx >= 0 ? email.slice(0, atIdx) : email;
  const domain = atIdx >= 0 ? email.slice(atIdx + 1) : '';
  const subject = input.subject || '';
  const bodySample = (input.bodyText || '').slice(0, 6000);
  const nameLower = (input.fromName || '').toLowerCase();

  // 1. Definite automated local-part (even if replied to or saved)
  if (AUTOMATED_LOCAL_PART_RE.test(localPart)) {
    return 'updates';
  }

  // 2. Strong automated RFC headers from IMAP sync
  if (input.headers) {
    const listUnsub = getHeaderString(input.headers, 'list-unsubscribe');
    const listId = getHeaderString(input.headers, 'list-id');
    const precedence = getHeaderString(input.headers, 'precedence').toLowerCase();
    const autoSubmitted = getHeaderString(input.headers, 'auto-submitted').toLowerCase();
    const autoSuppress = getHeaderString(input.headers, 'x-auto-response-suppress');
    const feedbackId = getHeaderString(input.headers, 'feedback-id');
    const campaignId =
      getHeaderString(input.headers, 'x-campaign-id') ||
      getHeaderString(input.headers, 'x-mailchimp-id') ||
      getHeaderString(input.headers, 'x-mc-user') ||
      getHeaderString(input.headers, 'x-sg-eid');
    const xMailer = getHeaderString(input.headers, 'x-mailer').toLowerCase();

    if (
      listUnsub ||
      listId ||
      /\b(bulk|list|junk)\b/.test(precedence) ||
      (autoSubmitted && autoSubmitted !== 'no') ||
      autoSuppress ||
      feedbackId ||
      campaignId ||
      /(mailchimp|sendgrid|marketo|hubspot|klaviyo|constant contact|campaign monitor|mailerlite|brevo|sendinblue)/.test(
        xMailer
      )
    ) {
      return 'updates';
    }
  }

  // 3. Direct saved contact -> strongly human (Primary)
  if (email && input.contactEmails?.has(email)) {
    return 'primary';
  }

  // 4. Direct reply thread -> strongly human (Primary), unless known bulk/automated body
  const isReplyOrFwd = Boolean(input.inReplyTo) || REPLY_SUBJECT_RE.test(subject);
  if (isReplyOrFwd && !BULK_DOMAIN_RE.test(domain) && !AUTOMATED_BODY_RE.test(bodySample)) {
    return 'primary';
  }

  // 5. Known bulk/automated ESP or notification sender domain
  if (domain && BULK_DOMAIN_RE.test(domain)) {
    // Allow direct reply threads from normal mail providers like yahoo.co.jp unless automated cues exist
    const isPersonalYahoo = domain === 'yahoo.co.jp';
    if (!isPersonalYahoo || AUTOMATED_SUBJECT_RE.test(subject) || AUTOMATED_BODY_RE.test(bodySample)) {
      return 'updates';
    }
  }

  // 6. Display name hints (e.g. "運営事務局", "配信", "Notification", "No-Reply")
  if (
    /(no[- ]?reply|notification|mailer|メールマガジン|メルマガ|自動送信|配信専用|サポートセンター|カスタマーサポート|運営事務局|カスタマーサービス)/.test(
      nameLower
    )
  ) {
    return 'updates';
  }

  // 7. Subject & body automated/newsletter cues
  if (AUTOMATED_SUBJECT_RE.test(subject)) {
    return 'updates';
  }
  if (AUTOMATED_BODY_RE.test(bodySample)) {
    return 'updates';
  }

  return 'primary';
}

function normalizeInboxCategory(raw: unknown): MailInboxCategory {
  return raw === 'updates' ? 'updates' : 'primary';
}

interface ContactRow {
  id: string;
  owner_user_id: string;
  name: string;
  email: string;
  company: string;
  note: string;
  created_at: string;
  updated_at: string;
}

interface MailTemplateRow {
  id: string;
  owner_user_id: string;
  title: string;
  subject: string;
  body_text: string;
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
  category?: string;
  repeat_rule?: string;
  repeat_until?: string | null;
  reminder_minutes?: number | null;
  source_mail_id: string | null;
  created_at: string;
  updated_at: string;
}

function mapMailMessageRow(row: MailMessageRow) {
  return {
    id: row.id,
    folder: row.folder,
    inboxCategory: normalizeInboxCategory(row.inbox_category),
    messageId: row.message_id,
    inReplyTo: row.in_reply_to,
    fromName: row.from_name || '',
    fromEmail: row.from_email || '',
    toEmails: safeJsonStringArray(row.to_emails_json),
    ccEmails: safeJsonStringArray(row.cc_emails_json),
    bccEmails: safeJsonStringArray(row.bcc_emails_json),
    subject: row.subject || '(件名なし)',
    bodyText: row.body_text || '',
    bodyHtml: row.body_html || '',
    snippet: row.snippet || '',
    attachments: safeJsonAttachments(row.attachments_json),
    labels: safeJsonStringArray(row.labels_json),
    securityMeta: safeJsonSecurityMeta(row.security_meta_json),
    isRead: Boolean(Number(row.is_read)),
    isStarred: Boolean(Number(row.is_starred)),
    sentAt: row.sent_at,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

function mapCalendarEventRow(row: CalendarEventRow) {
  const rawRepeat = String(row.repeat_rule || 'none') as CalendarRepeatRule;
  return {
    id: row.id,
    title: row.title,
    description: row.description || '',
    location: row.location || '',
    startAt: row.start_at,
    endAt: row.end_at,
    allDay: Boolean(Number(row.all_day)),
    color: HEX_COLOR_RE.test(row.color || '') ? row.color.toUpperCase() : '#004B34',
    category: row.category || '',
    repeatRule: ALLOWED_REPEAT_RULES.has(rawRepeat) ? rawRepeat : 'none',
    repeatUntil: row.repeat_until || null,
    reminderMinutes:
      row.reminder_minutes !== null && row.reminder_minutes !== undefined
        ? Number(row.reminder_minutes)
        : null,
    sourceMailId: row.source_mail_id || null,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

function mapContactRow(row: ContactRow) {
  return {
    id: row.id,
    name: row.name || '',
    email: row.email,
    company: row.company || '',
    note: row.note || '',
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

function mapTemplateRow(row: MailTemplateRow) {
  return {
    id: row.id,
    title: row.title,
    subject: row.subject || '',
    bodyText: row.body_text || '',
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
        imapSecurity: 'tls' as MailSecurityMode,
        imapMailbox: 'INBOX',
        imapUser: caller.email || '',
        hasImapPassword: false,
        smtpUseSystem: true,
        smtpHost: '',
        smtpPort: 587,
        smtpSecure: false,
        smtpSecurity: 'starttls' as MailSecurityMode,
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
    const imapPort = Number(row.imap_port) || 993;
    const imapSecurity = parseSecurityMode(
      row.imap_security,
      Number(row.imap_secure) ? 'tls' : imapPort === 993 ? 'tls' : 'starttls'
    );
    const smtpPort = Number(row.smtp_port) || 587;
    const smtpSecurity = parseSecurityMode(
      row.smtp_security,
      Number(row.smtp_secure) ? 'tls' : smtpPort === 465 ? 'tls' : 'starttls'
    );
    const imapConfigured = Boolean(row.imap_host && row.imap_user && row.imap_pass_enc);
    const smtpEffectiveUser = row.smtp_user || row.imap_user || '';
    const smtpEffectivePass = row.smtp_pass_enc || row.imap_pass_enc || '';
    const smtpConfigured = row.smtp_use_system
      ? systemSmtpReady
      : Boolean(row.smtp_host && smtpEffectiveUser && smtpEffectivePass);
    return {
      displayName: row.display_name || caller.displayName || '',
      emailAddress: row.email_address || caller.email || '',
      imapHost: row.imap_host || '',
      imapPort,
      imapSecure: imapSecurity === 'tls',
      imapSecurity,
      imapMailbox: (row.imap_mailbox || 'INBOX').trim() || 'INBOX',
      imapUser: row.imap_user || '',
      hasImapPassword: Boolean(row.imap_pass_enc),
      smtpUseSystem: Boolean(Number(row.smtp_use_system)),
      smtpHost: row.smtp_host || '',
      smtpPort,
      smtpSecure: smtpSecurity === 'tls',
      smtpSecurity,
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
        ? toHalfWidthAscii(body.emailAddress).replace(/\s+/g, '').toLowerCase()
        : existing?.email_address ?? caller.email ?? '';
    if (emailAddress && !EMAIL_RE.test(emailAddress)) {
      res.status(400).json({ error: '送信元メールアドレスの形式が正しくありません。' });
      return;
    }

    const rawImapHost =
      typeof body.imapHost === 'string' ? body.imapHost : existing?.imap_host ?? '';
    const normImap = normalizeMailHost(rawImapHost, 'imap');
    if (normImap.host && isBlockedHost(normImap.host)) {
      res.status(400).json({
        error: 'IMAPサーバーホスト名が不正です。ドメイン形式（例: imap.example.jp）で入力してください。',
      });
      return;
    }
    const imapConn = resolveImapConnection(
      body.imapPort ?? existing?.imap_port ?? 993,
      body.imapSecurity,
      body.imapSecure,
      normImap.extractedPort,
      normImap.extractedScheme
    );
    const imapMailbox =
      typeof body.imapMailbox === 'string' && body.imapMailbox.trim()
        ? sanitizeHeaderLine(body.imapMailbox).slice(0, 120)
        : existing?.imap_mailbox || 'INBOX';
    const imapUser =
      typeof body.imapUser === 'string'
        ? sanitizeHeaderLine(normalizeMailUser(body.imapUser, normImap.host)).slice(0, 160)
        : existing?.imap_user ?? '';

    let imapPassEnc = existing?.imap_pass_enc ?? '';
    if (body.clearImapPassword === true) {
      imapPassEnc = '';
    } else if (typeof body.imapPassword === 'string' && body.imapPassword.length > 0) {
      const normalizedImapPass = normalizeMailPassword(body.imapPassword, normImap.host);
      if (normalizedImapPass) {
        imapPassEnc = encryptSecret(sessionSecret, normalizedImapPass);
      }
    }

    const smtpUseSystem =
      body.smtpUseSystem === undefined
        ? existing
          ? Boolean(Number(existing.smtp_use_system))
          : true
        : Boolean(body.smtpUseSystem);
    const rawSmtpHost =
      typeof body.smtpHost === 'string' ? body.smtpHost : existing?.smtp_host ?? '';
    const normSmtp = normalizeMailHost(rawSmtpHost, 'smtp');
    if (!smtpUseSystem && normSmtp.host && isBlockedHost(normSmtp.host)) {
      res.status(400).json({
        error: 'SMTPサーバーホスト名が不正です。ドメイン形式（例: smtp.example.jp）で入力してください。',
      });
      return;
    }
    const smtpConn = resolveSmtpConnection(
      body.smtpPort ?? existing?.smtp_port ?? 587,
      body.smtpSecurity,
      body.smtpSecure,
      normSmtp.extractedPort,
      normSmtp.extractedScheme
    );
    const rawSmtpUser =
      typeof body.smtpUser === 'string'
        ? sanitizeHeaderLine(normalizeMailUser(body.smtpUser, normSmtp.host)).slice(0, 160)
        : existing?.smtp_user ?? '';
    const shareImapCreds = Boolean(body.useImapCredentialsForSmtp);
    const smtpUser = rawSmtpUser || (shareImapCreds ? imapUser : '');

    let smtpPassEnc = existing?.smtp_pass_enc ?? '';
    if (body.clearSmtpPassword === true) {
      smtpPassEnc = '';
    } else if (typeof body.smtpPassword === 'string' && body.smtpPassword.length > 0) {
      const normalizedSmtpPass = normalizeMailPassword(body.smtpPassword, normSmtp.host);
      if (normalizedSmtpPass) {
        smtpPassEnc = encryptSecret(sessionSecret, normalizedSmtpPass);
      }
    } else if (shareImapCreds && imapPassEnc) {
      smtpPassEnc = imapPassEnc;
    }

    const signature =
      typeof body.signature === 'string'
        ? body.signature.slice(0, 2000)
        : existing?.signature ?? '';

    const now = new Date().toISOString();
    await db.execute(
      `INSERT INTO personal_mail_accounts (
        user_id, display_name, email_address,
        imap_host, imap_port, imap_secure, imap_security, imap_mailbox, imap_user, imap_pass_enc,
        smtp_use_system, smtp_host, smtp_port, smtp_secure, smtp_security, smtp_user, smtp_pass_enc,
        signature, last_synced_at, last_sync_error, updated_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      ON CONFLICT(user_id) DO UPDATE SET
        display_name = excluded.display_name,
        email_address = excluded.email_address,
        imap_host = excluded.imap_host,
        imap_port = excluded.imap_port,
        imap_secure = excluded.imap_secure,
        imap_security = excluded.imap_security,
        imap_mailbox = excluded.imap_mailbox,
        imap_user = excluded.imap_user,
        imap_pass_enc = excluded.imap_pass_enc,
        smtp_use_system = excluded.smtp_use_system,
        smtp_host = excluded.smtp_host,
        smtp_port = excluded.smtp_port,
        smtp_secure = excluded.smtp_secure,
        smtp_security = excluded.smtp_security,
        smtp_user = excluded.smtp_user,
        smtp_pass_enc = excluded.smtp_pass_enc,
        signature = excluded.signature,
        updated_at = excluded.updated_at`,
      [
        caller.id,
        displayName,
        emailAddress,
        normImap.host,
        imapConn.port,
        imapConn.secure ? 1 : 0,
        imapConn.security,
        imapMailbox,
        imapUser,
        imapPassEnc,
        smtpUseSystem ? 1 : 0,
        normSmtp.host,
        smtpConn.port,
        smtpConn.secure ? 1 : 0,
        smtpConn.security,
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
      note:
        [normImap.autoFixNote, normSmtp.autoFixNote, imapConn.note, smtpConn.note]
          .filter(Boolean)
          .join(' ') || undefined,
    });
  });

  app.post('/api/admin/mail/account/test-imap', requireAdmin, async (req, res) => {
    const db = await getDb();
    const caller = getCaller(req);
    const sessionSecret = await resolveSessionSecret(db);
    const existing = await loadAccountRow(db, caller.id);
    const body =
      req.body && typeof req.body === 'object' ? (req.body as Record<string, unknown>) : {};

    const rawHost =
      typeof body.imapHost === 'string' && body.imapHost.trim()
        ? body.imapHost
        : existing?.imap_host ?? '';
    const norm = normalizeMailHost(rawHost, 'imap');
    const conn = resolveImapConnection(
      body.imapPort ?? existing?.imap_port ?? 993,
      body.imapSecurity,
      body.imapSecure ?? (existing ? Boolean(Number(existing.imap_secure)) : undefined),
      norm.extractedPort,
      norm.extractedScheme
    );
    const user =
      typeof body.imapUser === 'string' && body.imapUser.trim()
        ? normalizeMailUser(body.imapUser, norm.host)
        : normalizeMailUser(existing?.imap_user ?? '', norm.host);
    const mailbox =
      typeof body.imapMailbox === 'string' && body.imapMailbox.trim()
        ? sanitizeHeaderLine(body.imapMailbox).slice(0, 120)
        : existing?.imap_mailbox || 'INBOX';

    let pass = '';
    if (typeof body.imapPassword === 'string' && body.imapPassword.length > 0) {
      pass = normalizeMailPassword(body.imapPassword, norm.host);
    } else if (existing?.imap_pass_enc) {
      const dec = decryptSecret(sessionSecret, existing.imap_pass_enc);
      if (!dec.ok) {
        res.status(400).json({ error: '保存済みIMAPパスワードを復号できませんでした。再入力してください。' });
        return;
      }
      pass = normalizeMailPassword(dec.value, norm.host);
    }

    const gmail = isGmailHost(norm.host);
    if (!norm.host || !user || !pass) {
      res.status(400).json({
        error: gmail
          ? 'Gmailアドレスと16桁の「アプリパスワード」を入力してください。'
          : 'IMAPホスト・ユーザー名・パスワードをすべて入力してください。',
      });
      return;
    }
    if (isBlockedHost(norm.host)) {
      res.status(400).json({
        error: '許可されていないIMAPホスト名です。ドメイン形式（例: imap.example.jp）で入力してください。',
      });
      return;
    }

    const client = createImapClient({
      host: norm.host,
      port: conn.port,
      security: conn.security,
      user,
      pass,
    });

    const steps: Array<{ label: string; ok: boolean; detail?: string }> = [];
    try {
      await client.connect();
      steps.push({ label: 'IMAPサーバー接続・認証', ok: true, detail: `${norm.host}:${conn.port} (${conn.security.toUpperCase()})` });
      let mailboxes: string[] = ['INBOX'];
      try {
        const list = await client.list();
        const names = list.map((m) => m.path).filter(Boolean);
        if (names.length > 0) mailboxes = Array.from(new Set(names)).slice(0, 40);
      } catch {
        // Ignore list failures on restricted IMAP servers
      }
      const targetMailbox = mailboxes.includes(mailbox) ? mailbox : 'INBOX';
      const lock = await client.getMailboxLock(targetMailbox);
      const total = client.mailbox ? client.mailbox.exists : 0;
      lock.release();
      steps.push({ label: `フォルダ取得（${targetMailbox}）`, ok: true, detail: `${total}件` });
      await client.logout();
      const noteText = [norm.autoFixNote, conn.note].filter(Boolean).join(' ') || undefined;
      res.json({
        ok: true,
        isGmail: gmail,
        messageCount: total,
        mailboxes,
        resolvedHost: norm.host,
        resolvedPort: conn.port,
        resolvedSecurity: conn.security,
        note: noteText,
        steps,
      });
    } catch (err) {
      try {
        client.close();
      } catch {
        // ignore
      }
      const errMsg = formatImapError(err, norm.host, conn.port);
      steps.push({ label: 'IMAPサーバー接続・認証', ok: false, detail: errMsg });
      res.status(400).json({ error: errMsg, isGmail: gmail, steps });
    }
  });

  app.post('/api/admin/mail/account/test-smtp', requireAdmin, async (req, res) => {
    const db = await getDb();
    const caller = getCaller(req);
    const sessionSecret = await resolveSessionSecret(db);
    const existing = await loadAccountRow(db, caller.id);
    const body =
      req.body && typeof req.body === 'object' ? (req.body as Record<string, unknown>) : {};

    const useSystem =
      body.smtpUseSystem === undefined
        ? !existing || Boolean(Number(existing.smtp_use_system))
        : Boolean(body.smtpUseSystem);

    if (useSystem) {
      const sysCfg = await loadSystemSmtpConfig(db);
      if (!sysCfg.enabled || !sysCfg.host || !sysCfg.fromEmail) {
        res.status(400).json({
          error:
            'システム共通SMTPがまだ設定されていません。「各種設定 → メール通知（SMTP）」を設定するか、「個人用SMTPサーバーを指定」を選んでください。',
        });
        return;
      }
      try {
        const transporter = buildSystemTransport(sessionSecret, sysCfg);
        await transporter.verify();
        res.json({
          ok: true,
          mode: 'system',
          isGmail: isGmailHost(sysCfg.host),
          host: sysCfg.host,
          port: sysCfg.port,
          steps: [{ label: 'システム共通SMTP接続・認証', ok: true, detail: `${sysCfg.host}:${sysCfg.port}` }],
        });
      } catch (err) {
        const errMsg = formatEnhancedSmtpError(err, formatSmtpError, sysCfg.host, sysCfg.port);
        res.status(400).json({
          error: errMsg,
          isGmail: isGmailHost(sysCfg.host),
          steps: [{ label: 'システム共通SMTP接続・認証', ok: false, detail: errMsg }],
        });
      }
      return;
    }

    const rawHost =
      typeof body.smtpHost === 'string' && body.smtpHost.trim()
        ? body.smtpHost
        : existing?.smtp_host ?? '';
    const norm = normalizeMailHost(rawHost, 'smtp');
    const conn = resolveSmtpConnection(
      body.smtpPort ?? existing?.smtp_port ?? 587,
      body.smtpSecurity,
      body.smtpSecure ?? (existing ? Boolean(Number(existing.smtp_secure)) : undefined),
      norm.extractedPort,
      norm.extractedScheme
    );
    const gmail = isGmailHost(norm.host);
    const rawUser =
      typeof body.smtpUser === 'string' && body.smtpUser.trim()
        ? body.smtpUser
        : existing?.smtp_user || (typeof body.imapUser === 'string' && body.imapUser.trim() ? body.imapUser : existing?.imap_user ?? '');
    const user = normalizeMailUser(rawUser, norm.host);

    let pass = '';
    if (typeof body.smtpPassword === 'string' && body.smtpPassword.length > 0) {
      pass = normalizeMailPassword(body.smtpPassword, norm.host);
    } else if (body.useImapCredentialsForSmtp && typeof body.imapPassword === 'string' && body.imapPassword.length > 0) {
      pass = normalizeMailPassword(body.imapPassword, norm.host);
    } else if (existing?.smtp_pass_enc) {
      const dec = decryptSecret(sessionSecret, existing.smtp_pass_enc);
      if (!dec.ok) {
        res.status(400).json({ error: '保存済みSMTPパスワードを復号できませんでした。再入力してください。' });
        return;
      }
      pass = normalizeMailPassword(dec.value, norm.host);
    } else if (typeof body.imapPassword === 'string' && body.imapPassword.length > 0) {
      pass = normalizeMailPassword(body.imapPassword, norm.host);
    } else if (existing?.imap_pass_enc) {
      const dec = decryptSecret(sessionSecret, existing.imap_pass_enc);
      if (dec.ok && dec.value) {
        pass = normalizeMailPassword(dec.value, norm.host);
      }
    }

    if (!norm.host || !user || !pass) {
      res.status(400).json({
        error: gmail
          ? 'Gmail送信サーバー（smtp.gmail.com）・メールアドレス・16桁の「アプリパスワード」を入力してください。'
          : 'SMTPホスト・ユーザー名・パスワードをすべて入力してください。',
      });
      return;
    }
    if (isBlockedHost(norm.host)) {
      res.status(400).json({
        error: '許可されていないSMTPホスト名です。ドメイン形式（例: smtp.example.jp）で入力してください。',
      });
      return;
    }

    const transporter = nodemailer.createTransport({
      host: norm.host,
      port: conn.port,
      secure: conn.security === 'tls',
      requireTLS: conn.security === 'starttls',
      ignoreTLS: conn.security === 'none',
      tls: { minVersion: 'TLSv1.2', rejectUnauthorized: true, servername: norm.host },
      auth: { user, pass },
      connectionTimeout: 15000,
      greetingTimeout: 15000,
      socketTimeout: 20000,
    });

    try {
      await transporter.verify();
      const noteText = [norm.autoFixNote, conn.note].filter(Boolean).join(' ') || undefined;
      res.json({
        ok: true,
        mode: 'personal',
        isGmail: gmail,
        host: norm.host,
        port: conn.port,
        security: conn.security,
        note: noteText,
        steps: [{ label: 'SMTPサーバー接続・認証', ok: true, detail: `${norm.host}:${conn.port} (${conn.security.toUpperCase()})` }],
      });
    } catch (err) {
      const errMsg = formatEnhancedSmtpError(err, formatSmtpError, norm.host, conn.port);
      res.status(400).json({
        error: errMsg,
        isGmail: gmail,
        steps: [{ label: 'SMTPサーバー接続・認証', ok: false, detail: errMsg }],
      });
    }
  });

  // --- Mail Sync (Real IMAP Fetch — supports recent, older batch, and full history) ---
  app.post('/api/admin/mail/sync', requireAdmin, async (req, res) => {
    const db = await getDb();
    const caller = getCaller(req);
    const sessionSecret = await resolveSessionSecret(db);
    const account = await loadAccountRow(db, caller.id);
    if (!account || !account.imap_host || !account.imap_user || !account.imap_pass_enc) {
      res.status(400).json({ error: '受信メール（IMAP）設定が未完了です。「メール設定」から登録してください。' });
      return;
    }
    const norm = normalizeMailHost(account.imap_host, 'imap');
    if (isBlockedHost(norm.host)) {
      res.status(400).json({ error: '許可されていないIMAPホスト名です。' });
      return;
    }
    const dec = decryptSecret(sessionSecret, account.imap_pass_enc);
    if (!dec.ok || !dec.value) {
      res.status(400).json({ error: '保存済みIMAPパスワードを復号できませんでした。再入力してください。' });
      return;
    }

    const body =
      req.body && typeof req.body === 'object' ? (req.body as Record<string, unknown>) : {};
    const mailbox =
      typeof body.mailbox === 'string' && body.mailbox.trim()
        ? sanitizeHeaderLine(body.mailbox).slice(0, 120)
        : account.imap_mailbox || 'INBOX';
    const rawMode = String(body.mode ?? 'recent');
    const mode: 'recent' | 'older' | 'all' =
      rawMode === 'older' || rawMode === 'all' ? rawMode : 'recent';
    const rawBatchSize = Number(body.batchSize);
    const batchSize =
      Number.isFinite(rawBatchSize) && rawBatchSize > 0
        ? Math.min(300, Math.max(20, Math.floor(rawBatchSize)))
        : 100;
    const rawBeforeUid = Number(body.beforeUid);
    const requestedBeforeUid =
      Number.isFinite(rawBeforeUid) && rawBeforeUid > 1 ? Math.floor(rawBeforeUid) : null;

    const conn = resolveImapConnection(
      account.imap_port,
      account.imap_security,
      Boolean(Number(account.imap_secure)),
      norm.extractedPort,
      norm.extractedScheme
    );

    const client = createImapClient({
      host: norm.host,
      port: conn.port,
      security: conn.security,
      user: normalizeMailUser(account.imap_user, norm.host),
      pass: normalizeMailPassword(dec.value, norm.host),
    });

    let imported = 0;
    let updated = 0;
    let skippedErrors = 0;
    let totalInMailbox = 0;
    let oldestSyncedUid: number | null = null;
    let hasMoreOlder = false;
    const now = new Date().toISOString();

    try {
      await client.connect();
      const lock = await client.getMailboxLock(mailbox);
      try {
        const contactRows = await db.queryAll<{ email: string }>(
          'SELECT email FROM personal_contacts WHERE owner_user_id = ?',
          [caller.id]
        );
        const contactEmails = new Set(
          contactRows.map((c) => (c.email || '').trim().toLowerCase()).filter(Boolean)
        );
        const exists = client.mailbox ? client.mailbox.exists : 0;
        totalInMailbox = exists;

        const minUidRow = await db.queryOne<{ min_uid: number | null }>(
          'SELECT MIN(imap_uid) AS min_uid FROM personal_mail_messages WHERE owner_user_id = ? AND imap_uid IS NOT NULL',
          [caller.id]
        );
        let dbMinUid =
          minUidRow && typeof minUidRow.min_uid === 'number' && minUidRow.min_uid > 0
            ? minUidRow.min_uid
            : null;
        if (dbMinUid === null && minUidRow && minUidRow.min_uid !== null) {
          const parsedMin = Number(minUidRow.min_uid);
          if (Number.isFinite(parsedMin) && parsedMin > 0) dbMinUid = parsedMin;
        }

        if (exists > 0) {
          let fetchTarget: string | { uid: number[] } | null = null;
          let fetchByUid = false;

          if (mode === 'all') {
            fetchTarget = `1:${exists}`;
            fetchByUid = false;
          } else if (mode === 'older') {
            const upperUid = requestedBeforeUid ?? dbMinUid;
            if (upperUid && upperUid > 1) {
              let olderUids: number[] = [];
              try {
                const searchRes = await client.search(
                  { uid: `1:${upperUid - 1}` },
                  { uid: true }
                );
                if (Array.isArray(searchRes)) {
                  olderUids = searchRes
                    .filter((u): u is number => typeof u === 'number' && u < upperUid)
                    .sort((a, b) => a - b);
                }
              } catch {
                olderUids = [];
              }
              if (olderUids.length > 0) {
                const sliceStart = Math.max(0, olderUids.length - batchSize);
                const targetUids = olderUids.slice(sliceStart);
                fetchTarget = targetUids.join(',');
                fetchByUid = true;
                hasMoreOlder = sliceStart > 0;
                oldestSyncedUid = targetUids[0] ?? dbMinUid;
              } else {
                fetchTarget = null;
                hasMoreOlder = false;
                oldestSyncedUid = dbMinUid;
              }
            } else if (upperUid === 1) {
              fetchTarget = null;
              hasMoreOlder = false;
              oldestSyncedUid = 1;
            } else {
              // No UIDs synced yet — grab latest batch
              const startSeq = Math.max(1, exists - batchSize + 1);
              fetchTarget = `${startSeq}:${exists}`;
              fetchByUid = false;
              hasMoreOlder = startSeq > 1;
            }
          } else {
            // 'recent' mode: fetch latest batchSize (100 by default)
            const startSeq = Math.max(1, exists - batchSize + 1);
            fetchTarget = `${startSeq}:${exists}`;
            fetchByUid = false;
          }

          if (fetchTarget) {
            let batchMinUid: number | null = null;
            for await (const msg of client.fetch(
              fetchTarget,
              {
                uid: true,
                flags: true,
                source: true,
                internalDate: true,
              },
              fetchByUid ? { uid: true } : undefined
            )) {
              try {
                if (typeof msg.uid === 'number' && msg.uid > 0) {
                  if (batchMinUid === null || msg.uid < batchMinUid) {
                    batchMinUid = msg.uid;
                  }
                }
                if (!msg.source) continue;
                const parsed = await simpleParser(msg.source);
                const messageId = (parsed.messageId || '').trim().slice(0, 300) || null;
                const uid = typeof msg.uid === 'number' ? msg.uid : null;

                let existingDup: { id: string; body_html?: string; security_meta_json?: string } | undefined;
                if (messageId) {
                  existingDup = await db.queryOne<{ id: string; body_html?: string; security_meta_json?: string }>(
                    'SELECT id, body_html, security_meta_json FROM personal_mail_messages WHERE owner_user_id = ? AND message_id = ? LIMIT 1',
                    [caller.id, messageId]
                  );
                } else if (uid !== null) {
                  existingDup = await db.queryOne<{ id: string; body_html?: string; security_meta_json?: string }>(
                    'SELECT id, body_html, security_meta_json FROM personal_mail_messages WHERE owner_user_id = ? AND imap_uid = ? LIMIT 1',
                    [caller.id, uid]
                  );
                }

                const rawAtts = (parsed.attachments || []).slice(0, 20);
                const fromList = extractAddresses(parsed.from);
                const fromEntry = fromList[0] ?? { name: '', address: '' };
                const rawHtmlWithCid =
                  typeof parsed.html === 'string' && parsed.html.trim()
                    ? replaceInlineCidImages(parsed.html, rawAtts)
                    : '';
                const bodyHtml = rawHtmlWithCid ? await sanitizeEmailHtml(rawHtmlWithCid) : '';

                // Backfill HTML body, BIMI/S-MIME/TLS metadata, and attachments on already-synced messages
                if (existingDup) {
                  let didUpdate = false;
                  const needsHtml = !existingDup.body_html && Boolean(bodyHtml);
                  const needsSecMeta = !existingDup.security_meta_json || existingDup.security_meta_json === '{}';
                  if (needsHtml || needsSecMeta) {
                    const secMeta = await extractSecurityMeta({
                      headers: parsed.headers,
                      headerLines: parsed.headerLines,
                      fromEmail: fromEntry.address,
                    });
                    await db.execute(
                      `UPDATE personal_mail_messages
                       SET body_html = CASE WHEN ? != '' THEN ? ELSE body_html END,
                           security_meta_json = ?,
                           imap_uid = CASE WHEN imap_uid IS NULL AND ? IS NOT NULL THEN ? ELSE imap_uid END,
                           updated_at = ?
                       WHERE id = ? AND owner_user_id = ?`,
                      [
                        needsHtml ? bodyHtml : '',
                        needsHtml ? bodyHtml : '',
                        JSON.stringify(secMeta),
                        uid,
                        uid,
                        now,
                        existingDup.id,
                        caller.id,
                      ]
                    );
                    didUpdate = true;
                  }
                  if (rawAtts.length > 0) {
                    await ensureAttachmentsTable(db);
                    const existingAtt = await db.queryOne<{ id: string }>(
                      'SELECT id FROM personal_mail_attachments WHERE message_id = ? AND owner_user_id = ? LIMIT 1',
                      [existingDup.id, caller.id]
                    );
                    if (!existingAtt) {
                      await saveParsedAttachments(db, caller.id, existingDup.id, rawAtts, now);
                      didUpdate = true;
                    }
                  }
                  if (didUpdate) updated += 1;
                  continue;
                }

                const toEmails = extractAddresses(parsed.to).map((a) => a.address);
                const ccEmails = extractAddresses(parsed.cc).map((a) => a.address);
                const subject = (parsed.subject || '').trim().slice(0, 300) || '(件名なし)';
                const rawText = (parsed.text || '').replace(/\r\n/g, '\n').trim();
                const bodyText = (
                  rawText ||
                  (typeof parsed.html === 'string' ? htmlToSafePlainText(parsed.html) : '')
                ).slice(0, 200000);
                const snippet = makeSnippet(bodyText || subject);
                const attachments = rawAtts.map((att) => ({
                  filename: (att.filename || 'attachment').slice(0, 200),
                  contentType: (att.contentType || 'application/octet-stream').slice(0, 120),
                  size: typeof att.size === 'number' ? att.size : (att.content?.length ?? 0),
                }));

                const flags = msg.flags instanceof Set ? msg.flags : new Set<string>();
                const isRead = flags.has('\\Seen') ? 1 : 0;
                const isStarred = flags.has('\\Flagged') ? 1 : 0;
                const rawDate = parsed.date || msg.internalDate;
                const sentAt =
                  rawDate instanceof Date && !Number.isNaN(rawDate.getTime())
                    ? rawDate.toISOString()
                    : now;

                const inReplyToStr =
                  typeof parsed.inReplyTo === 'string' ? parsed.inReplyTo.slice(0, 300) : null;
                const refs = Array.isArray(parsed.references)
                  ? parsed.references.join(' ').slice(0, 500)
                  : typeof parsed.references === 'string'
                    ? parsed.references.slice(0, 500)
                    : null;

                const inboxCategory = classifyInboxCategory({
                  fromEmail: fromEntry.address,
                  fromName: fromEntry.name,
                  subject,
                  bodyText,
                  inReplyTo: inReplyToStr,
                  headers: parsed.headers,
                  contactEmails,
                });

                const secMeta = await extractSecurityMeta({
                  headers: parsed.headers,
                  headerLines: parsed.headerLines,
                  fromEmail: fromEntry.address,
                });

                const newMailRowId = `mail_${crypto.randomUUID()}`;
                await db.execute(
                  `INSERT INTO personal_mail_messages (
                    id, owner_user_id, folder, message_id, imap_uid,
                    in_reply_to, references_header,
                    from_name, from_email, to_emails_json, cc_emails_json, bcc_emails_json,
                    subject, body_text, body_html, snippet, attachments_json, labels_json, inbox_category,
                    security_meta_json, is_read, is_starred, sent_at, created_at, updated_at
                  ) VALUES (?, ?, 'inbox', ?, ?, ?, ?, ?, ?, ?, ?, '[]', ?, ?, ?, ?, ?, '[]', ?, ?, ?, ?, ?, ?, ?)`,
                  [
                    newMailRowId,
                    caller.id,
                    messageId,
                    uid,
                    inReplyToStr,
                    refs,
                    fromEntry.name.slice(0, 160),
                    fromEntry.address.slice(0, 200),
                    JSON.stringify(toEmails),
                    JSON.stringify(ccEmails),
                    subject,
                    bodyText,
                    bodyHtml,
                    snippet,
                    JSON.stringify(attachments),
                    inboxCategory,
                    JSON.stringify(secMeta),
                    isRead,
                    isStarred,
                    sentAt,
                    now,
                    now,
                  ]
                );
                if (rawAtts.length > 0) {
                  await saveParsedAttachments(db, caller.id, newMailRowId, rawAtts, now);
                }
                imported += 1;
              } catch {
                skippedErrors += 1;
              }
            }

            if (mode !== 'older') {
              const afterMinRow = await db.queryOne<{ min_uid: number | null }>(
                'SELECT MIN(imap_uid) AS min_uid FROM personal_mail_messages WHERE owner_user_id = ? AND imap_uid IS NOT NULL',
                [caller.id]
              );
              const afterMin = afterMinRow?.min_uid ? Number(afterMinRow.min_uid) : batchMinUid;
              oldestSyncedUid =
                afterMin && Number.isFinite(afterMin) && afterMin > 0 ? afterMin : batchMinUid;
              if (mode === 'all') {
                hasMoreOlder = false;
              } else if (oldestSyncedUid && oldestSyncedUid > 1) {
                try {
                  const olderCheck = await client.search(
                    { uid: `1:${oldestSyncedUid - 1}` },
                    { uid: true }
                  );
                  hasMoreOlder = Array.isArray(olderCheck) && olderCheck.some((u) => u < oldestSyncedUid!);
                } catch {
                  hasMoreOlder = exists > batchSize;
                }
              } else {
                hasMoreOlder = false;
              }
            } else if (batchMinUid !== null) {
              oldestSyncedUid =
                oldestSyncedUid === null ? batchMinUid : Math.min(oldestSyncedUid, batchMinUid);
            }
          }
        }
      } finally {
        lock.release();
      }
      await client.logout();

      const syncedCountRow = await db.queryOne<{ cnt: number }>(
        'SELECT COUNT(*) AS cnt FROM personal_mail_messages WHERE owner_user_id = ? AND folder != \'trash\' AND imap_uid IS NOT NULL',
        [caller.id]
      );
      const syncedCount = Number(syncedCountRow?.cnt ?? 0);

      await db.execute(
        'UPDATE personal_mail_accounts SET last_synced_at = ?, last_sync_error = NULL, updated_at = ? WHERE user_id = ?',
        [now, now, caller.id]
      );
      res.json({
        ok: true,
        imported,
        updated,
        skippedErrors,
        syncedAt: now,
        mailbox,
        totalInMailbox,
        oldestSyncedUid,
        hasMoreOlder,
        syncedCount,
      });
    } catch (err) {
      try {
        client.close();
      } catch {
        // ignore
      }
      const msg = formatImapError(err, norm.host, conn.port);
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
      rawFolder === 'archive' ||
      rawFolder === 'trash' ||
      rawFolder === 'starred' ||
      rawFolder === 'unread'
        ? rawFolder
        : 'inbox';
    const q = typeof req.query.q === 'string' ? req.query.q.trim().toLowerCase() : '';
    const labelFilter = typeof req.query.label === 'string' ? req.query.label.trim() : '';
    const hasAttachmentOnly = req.query.hasAttachment === '1' || req.query.hasAttachment === 'true';
    const unreadOnly = req.query.unreadOnly === '1' || req.query.unreadOnly === 'true';
    const rawInboxTab = String(req.query.inboxTab ?? 'all');
    const inboxTab: 'primary' | 'updates' | 'all' =
      rawInboxTab === 'primary' || rawInboxTab === 'updates' ? rawInboxTab : 'all';
    const rawLimit = String(req.query.limit ?? '500');
    const loadAllRows = rawLimit === 'all';
    const parsedLimit = Number(rawLimit);
    const limit = loadAllRows
      ? 10000
      : Number.isFinite(parsedLimit) && parsedLimit > 0
        ? Math.min(10000, Math.floor(parsedLimit))
        : 500;
    const rawOffset = Number(req.query.offset ?? '0');
    const offset = Number.isFinite(rawOffset) && rawOffset > 0 ? Math.floor(rawOffset) : 0;

    // Retroactively auto-classify any previously-synced messages with empty inbox_category
    const unclassifiedRows = await db.queryAll<
      Pick<MailMessageRow, 'id' | 'folder' | 'from_email' | 'from_name' | 'subject' | 'body_text' | 'in_reply_to'>
    >(
      `SELECT id, folder, from_email, from_name, subject, body_text, in_reply_to
       FROM personal_mail_messages
       WHERE owner_user_id = ? AND (inbox_category IS NULL OR inbox_category = '')`,
      [caller.id]
    );
    if (unclassifiedRows.length > 0) {
      const contactRows = await db.queryAll<{ email: string }>(
        'SELECT email FROM personal_contacts WHERE owner_user_id = ?',
        [caller.id]
      );
      const contactEmails = new Set(
        contactRows.map((c) => (c.email || '').trim().toLowerCase()).filter(Boolean)
      );
      for (const u of unclassifiedRows) {
        const cat: MailInboxCategory =
          u.folder === 'sent' || u.folder === 'drafts'
            ? 'primary'
            : classifyInboxCategory({
                fromEmail: u.from_email,
                fromName: u.from_name,
                subject: u.subject,
                bodyText: u.body_text,
                inReplyTo: u.in_reply_to,
                contactEmails,
              });
        await db.execute(
          'UPDATE personal_mail_messages SET inbox_category = ? WHERE id = ? AND owner_user_id = ?',
          [cat, u.id, caller.id]
        );
      }
    }

    let rows: MailMessageRow[];
    if (folder === 'starred') {
      rows = await db.queryAll<MailMessageRow>(
        `SELECT * FROM personal_mail_messages
         WHERE owner_user_id = ? AND is_starred = 1 AND folder != 'trash'
         ORDER BY sent_at DESC`,
        [caller.id]
      );
    } else if (folder === 'unread') {
      rows = await db.queryAll<MailMessageRow>(
        `SELECT * FROM personal_mail_messages
         WHERE owner_user_id = ? AND is_read = 0 AND folder != 'trash'
         ORDER BY sent_at DESC`,
        [caller.id]
      );
    } else {
      rows = await db.queryAll<MailMessageRow>(
        `SELECT * FROM personal_mail_messages
         WHERE owner_user_id = ? AND folder = ?
         ORDER BY sent_at DESC`,
        [caller.id, folder]
      );
    }

    if (folder === 'inbox' && !labelFilter && inboxTab !== 'all') {
      rows = rows.filter((r) => normalizeInboxCategory(r.inbox_category) === inboxTab);
    }
    if (q) {
      rows = rows.filter((r) => {
        const hay = `${r.subject} ${r.from_name} ${r.from_email} ${r.to_emails_json} ${r.body_text} ${r.labels_json || ''}`.toLowerCase();
        return hay.includes(q);
      });
    }
    if (labelFilter) {
      rows = rows.filter((r) => safeJsonStringArray(r.labels_json).includes(labelFilter));
    }
    if (hasAttachmentOnly) {
      rows = rows.filter((r) => safeJsonAttachments(r.attachments_json).length > 0);
    }
    if (unreadOnly) {
      rows = rows.filter((r) => !Number(r.is_read));
    }

    const totalMatched = rows.length;
    const pagedRows = loadAllRows ? rows : rows.slice(offset, offset + limit);
    const hasMore = !loadAllRows && offset + pagedRows.length < totalMatched;

    const allMetaRows = await db.queryAll<{
      folder: string;
      is_read: number;
      is_starred: number;
      labels_json: string | null;
      inbox_category: string | null;
      imap_uid: number | null;
    }>(
      `SELECT folder, is_read, is_starred, labels_json, inbox_category, imap_uid
       FROM personal_mail_messages
       WHERE owner_user_id = ?`,
      [caller.id]
    );

    const counts = {
      inbox: 0,
      inboxUnread: 0,
      inboxPrimary: 0,
      inboxPrimaryUnread: 0,
      inboxUpdates: 0,
      inboxUpdatesUnread: 0,
      unreadTotal: 0,
      sent: 0,
      drafts: 0,
      archive: 0,
      trash: 0,
      starred: 0,
    };
    const labelCounts: Record<string, number> = {};
    let oldestSyncedUid: number | null = null;
    for (const r of allMetaRows) {
      if (typeof r.imap_uid === 'number' && r.imap_uid > 0) {
        if (oldestSyncedUid === null || r.imap_uid < oldestSyncedUid) {
          oldestSyncedUid = r.imap_uid;
        }
      }
      const isUnread = !Number(r.is_read);
      const isStar = Boolean(Number(r.is_starred));
      if (r.folder === 'inbox') {
        counts.inbox += 1;
        if (isUnread) counts.inboxUnread += 1;
        const cat = normalizeInboxCategory(r.inbox_category);
        if (cat === 'primary') {
          counts.inboxPrimary += 1;
          if (isUnread) counts.inboxPrimaryUnread += 1;
        } else {
          counts.inboxUpdates += 1;
          if (isUnread) counts.inboxUpdatesUnread += 1;
        }
      } else if (r.folder === 'sent') {
        counts.sent += 1;
      } else if (r.folder === 'drafts') {
        counts.drafts += 1;
      } else if (r.folder === 'archive') {
        counts.archive += 1;
      } else if (r.folder === 'trash') {
        counts.trash += 1;
      }
      if (r.folder !== 'trash') {
        if (isStar) counts.starred += 1;
        if (isUnread) counts.unreadTotal += 1;
        for (const lbl of safeJsonStringArray(r.labels_json)) {
          labelCounts[lbl] = (labelCounts[lbl] || 0) + 1;
        }
      }
    }

    res.json({
      messages: pagedRows.map(mapMailMessageRow),
      counts,
      labelCounts,
      totalMatched,
      hasMore,
      oldestSyncedUid,
    });
  });

  // --- Re-classify Inbox Messages into Primary (human) vs Updates (automated) ---
  app.post('/api/admin/mail/reclassify', requireAdmin, async (req, res) => {
    const db = await getDb();
    const caller = getCaller(req);
    const contactRows = await db.queryAll<{ email: string }>(
      'SELECT email FROM personal_contacts WHERE owner_user_id = ?',
      [caller.id]
    );
    const contactEmails = new Set(
      contactRows.map((c) => (c.email || '').trim().toLowerCase()).filter(Boolean)
    );
    const inboxRows = await db.queryAll<
      Pick<
        MailMessageRow,
        'id' | 'from_email' | 'from_name' | 'subject' | 'body_text' | 'in_reply_to' | 'inbox_category'
      >
    >(
      `SELECT id, from_email, from_name, subject, body_text, in_reply_to, inbox_category
       FROM personal_mail_messages
       WHERE owner_user_id = ? AND folder = 'inbox'`,
      [caller.id]
    );
    const now = new Date().toISOString();
    let changed = 0;
    let primary = 0;
    let updates = 0;
    for (const row of inboxRows) {
      const nextCat = classifyInboxCategory({
        fromEmail: row.from_email,
        fromName: row.from_name,
        subject: row.subject,
        bodyText: row.body_text,
        inReplyTo: row.in_reply_to,
        contactEmails,
      });
      if (nextCat === 'primary') primary += 1;
      else updates += 1;
      if (row.inbox_category !== nextCat) {
        await db.execute(
          'UPDATE personal_mail_messages SET inbox_category = ?, updated_at = ? WHERE id = ? AND owner_user_id = ?',
          [nextCat, now, row.id, caller.id]
        );
        changed += 1;
      }
    }
    res.json({ ok: true, changed, primary, updates });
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

  // --- Bulk Message Actions ---
  app.post('/api/admin/mail/messages/bulk', requireAdmin, async (req, res) => {
    const db = await getDb();
    const caller = getCaller(req);
    const body =
      req.body && typeof req.body === 'object' ? (req.body as Record<string, unknown>) : {};
    const ids = Array.isArray(body.ids)
      ? Array.from(new Set(body.ids.filter((x): x is string => typeof x === 'string' && x.length > 0))).slice(0, 200)
      : [];
    const action = String(body.action ?? '');
    if (ids.length === 0) {
      res.status(400).json({ error: '対象のメールが選択されていません。' });
      return;
    }
    const now = new Date().toISOString();
    let affected = 0;

    if (action === 'mark_read' || action === 'mark_unread') {
      const val = action === 'mark_read' ? 1 : 0;
      for (const id of ids) {
        const r = await db.execute(
          'UPDATE personal_mail_messages SET is_read = ?, updated_at = ? WHERE id = ? AND owner_user_id = ?',
          [val, now, id, caller.id]
        );
        affected += r.changes;
      }
    } else if (action === 'star' || action === 'unstar') {
      const val = action === 'star' ? 1 : 0;
      for (const id of ids) {
        const r = await db.execute(
          'UPDATE personal_mail_messages SET is_starred = ?, updated_at = ? WHERE id = ? AND owner_user_id = ?',
          [val, now, id, caller.id]
        );
        affected += r.changes;
      }
    } else if (action === 'move' && VALID_FOLDERS.has(body.folder as MailFolder)) {
      const target = body.folder as MailFolder;
      for (const id of ids) {
        const r = await db.execute(
          'UPDATE personal_mail_messages SET folder = ?, updated_at = ? WHERE id = ? AND owner_user_id = ?',
          [target, now, id, caller.id]
        );
        affected += r.changes;
      }
    } else if (action === 'set_category' && VALID_INBOX_CATEGORIES.has(body.inboxCategory as MailInboxCategory)) {
      const cat = body.inboxCategory as MailInboxCategory;
      for (const id of ids) {
        const r = await db.execute(
          'UPDATE personal_mail_messages SET inbox_category = ?, updated_at = ? WHERE id = ? AND owner_user_id = ?',
          [cat, now, id, caller.id]
        );
        affected += r.changes;
      }
    } else if (action === 'add_label' && typeof body.label === 'string' && body.label.trim()) {
      const cleanLabel = body.label.trim().slice(0, 24);
      for (const id of ids) {
        const row = await db.queryOne<{ labels_json: string | null }>(
          'SELECT labels_json FROM personal_mail_messages WHERE id = ? AND owner_user_id = ?',
          [id, caller.id]
        );
        if (!row) continue;
        const cur = safeJsonStringArray(row.labels_json);
        if (!cur.includes(cleanLabel)) {
          const next = [...cur, cleanLabel].slice(0, 10);
          await db.execute(
            'UPDATE personal_mail_messages SET labels_json = ?, updated_at = ? WHERE id = ? AND owner_user_id = ?',
            [JSON.stringify(next), now, id, caller.id]
          );
          affected += 1;
        }
      }
    } else if (action === 'delete_permanent') {
      await ensureAttachmentsTable(db);
      for (const id of ids) {
        await db.execute(
          'DELETE FROM personal_mail_attachments WHERE message_id = ? AND owner_user_id = ?',
          [id, caller.id]
        );
        const r = await db.execute(
          'DELETE FROM personal_mail_messages WHERE id = ? AND owner_user_id = ?',
          [id, caller.id]
        );
        affected += r.changes;
      }
    } else {
      res.status(400).json({ error: '不正な一括操作です。' });
      return;
    }

    res.json({ ok: true, affected });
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
    const bodyHtml = typeof body.bodyHtml === 'string' && body.bodyHtml.trim() ? await sanitizeEmailHtml(body.bodyHtml) : '';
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
               subject = ?, body_text = ?, body_html = ?, snippet = ?, in_reply_to = ?, updated_at = ?
           WHERE id = ? AND owner_user_id = ?`,
          [
            JSON.stringify(toEmails),
            JSON.stringify(ccEmails),
            JSON.stringify(bccEmails),
            subject,
            bodyText,
            bodyHtml,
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
        subject, body_text, body_html, snippet, attachments_json, labels_json,
        is_read, is_starred, sent_at, created_at, updated_at
      ) VALUES (?, ?, 'drafts', NULL, NULL, ?, NULL, ?, ?, ?, ?, ?, ?, ?, ?, ?, '[]', '[]', 1, 0, ?, ?, ?)`,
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
        bodyHtml,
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

  // --- Send Email (Real SMTP via Personal or System SMTP + optional attachments) ---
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
    const bodyHtml = typeof body.bodyHtml === 'string' && body.bodyHtml.trim() ? await sanitizeEmailHtml(body.bodyHtml) : '';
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

    // Validate optional outgoing attachments (max 5 files, 5MB total)
    const smtpAttachments: Array<{ filename: string; content: Buffer; contentType: string }> = [];
    const attachmentMeta: Array<{ filename: string; contentType: string; size: number }> = [];
    if (Array.isArray(body.attachments)) {
      let totalBytes = 0;
      for (const rawAtt of body.attachments.slice(0, 5)) {
        if (!rawAtt || typeof rawAtt !== 'object') continue;
        const a = rawAtt as Record<string, unknown>;
        const filename = sanitizeHeaderLine(String(a.filename || 'attachment')).replace(/[/\\]/g, '_').slice(0, 120);
        const contentType = sanitizeHeaderLine(String(a.contentType || 'application/octet-stream')).slice(0, 100);
        const base64Data = typeof a.contentBase64 === 'string' ? a.contentBase64.replace(/^data:[^;]+;base64,/, '') : '';
        if (!base64Data) continue;
        const buf = Buffer.from(base64Data, 'base64');
        totalBytes += buf.length;
        if (totalBytes > MAX_OUTGOING_ATTACHMENT_BYTES) {
          res.status(400).json({ error: '添付ファイルの合計サイズは5MB以下にしてください。' });
          return;
        }
        smtpAttachments.push({ filename, content: buf, contentType });
        attachmentMeta.push({ filename, contentType, size: buf.length });
      }
    }

    const account = await loadAccountRow(db, caller.id);
    const useSystem = !account || Boolean(Number(account.smtp_use_system));
    const displayName = sanitizeHeaderLine(account?.display_name || caller.displayName || '').replace(/"/g, '');
    const userEmail = account?.email_address || caller.email;

    let transporter: Transporter;
    let fromHeader: string;
    let fromEmail: string;
    let replyTo: string | undefined;
    let resolvedHost: string | undefined;
    let resolvedPort: number | undefined;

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
      resolvedHost = sysCfg.host;
      resolvedPort = sysCfg.port;
      fromHeader = displayName ? `"${displayName}" <${sysCfg.fromEmail}>` : sysCfg.fromEmail;
      if (userEmail && userEmail.toLowerCase() !== sysCfg.fromEmail.toLowerCase()) {
        replyTo = userEmail;
      }
    } else {
      const effectiveSmtpUserEnc = account?.smtp_user || account?.imap_user || '';
      const effectiveSmtpPassEnc = account?.smtp_pass_enc || account?.imap_pass_enc || '';
      if (!account?.smtp_host || !effectiveSmtpUserEnc || !effectiveSmtpPassEnc) {
        res.status(400).json({ error: '個人SMTP設定が未完了です。「メール設定」で入力してください。' });
        return;
      }
      const norm = normalizeMailHost(account.smtp_host, 'smtp');
      if (isBlockedHost(norm.host)) {
        res.status(400).json({ error: '許可されていないSMTPホスト名です。' });
        return;
      }
      const dec = decryptSecret(sessionSecret, effectiveSmtpPassEnc);
      if (!dec.ok || !dec.value) {
        res.status(400).json({ error: '保存済みSMTPパスワードを復号できませんでした。再入力してください。' });
        return;
      }
      const conn = resolveSmtpConnection(
        account.smtp_port,
        account.smtp_security,
        Boolean(Number(account.smtp_secure)),
        norm.extractedPort,
        norm.extractedScheme
      );
      resolvedHost = norm.host;
      resolvedPort = conn.port;
      transporter = nodemailer.createTransport({
        host: norm.host,
        port: conn.port,
        secure: conn.security === 'tls',
        requireTLS: conn.security === 'starttls',
        ignoreTLS: conn.security === 'none',
        tls: { minVersion: 'TLSv1.2', rejectUnauthorized: true, servername: norm.host },
        auth: {
          user: normalizeMailUser(effectiveSmtpUserEnc, norm.host),
          pass: normalizeMailPassword(dec.value, norm.host),
        },
        connectionTimeout: 15000,
        greetingTimeout: 15000,
        socketTimeout: 25000,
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
        html: bodyHtml || undefined,
        inReplyTo: inReplyTo || undefined,
        references: inReplyTo || undefined,
        attachments: smtpAttachments.length > 0 ? smtpAttachments : undefined,
      });

      const now = new Date().toISOString();
      const newId = `mail_${crypto.randomUUID()}`;
      const messageId = typeof info.messageId === 'string' ? info.messageId.slice(0, 300) : null;

      await db.execute(
        `INSERT INTO personal_mail_messages (
          id, owner_user_id, folder, message_id, imap_uid, in_reply_to, references_header,
          from_name, from_email, to_emails_json, cc_emails_json, bcc_emails_json,
          subject, body_text, body_html, snippet, attachments_json, labels_json,
          is_read, is_starred, sent_at, created_at, updated_at
        ) VALUES (?, ?, 'sent', ?, NULL, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, '[]', 1, 0, ?, ?, ?)`,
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
          bodyHtml,
          makeSnippet(bodyText || subject),
          JSON.stringify(attachmentMeta),
          now,
          now,
          now,
        ]
      );

      if (smtpAttachments.length > 0) {
        await saveParsedAttachments(
          db,
          caller.id,
          newId,
          smtpAttachments.map((a) => ({
            filename: a.filename,
            contentType: a.contentType,
            size: a.content.length,
            content: a.content,
          })),
          now
        );
      }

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
      res.status(400).json({ error: formatEnhancedSmtpError(err, formatSmtpError, resolvedHost, resolvedPort) });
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
    const nextFolder: MailFolder =
      VALID_FOLDERS.has(body.folder as MailFolder) ? (body.folder as MailFolder) : existing.folder;
    const nextLabels =
      body.labels === undefined ? safeJsonStringArray(existing.labels_json) : sanitizeLabels(body.labels);
    const nextInboxCategory: MailInboxCategory = VALID_INBOX_CATEGORIES.has(
      body.inboxCategory as MailInboxCategory
    )
      ? (body.inboxCategory as MailInboxCategory)
      : normalizeInboxCategory(existing.inbox_category);

    const now = new Date().toISOString();
    await db.execute(
      `UPDATE personal_mail_messages
       SET is_read = ?, is_starred = ?, folder = ?, labels_json = ?, inbox_category = ?, updated_at = ?
       WHERE id = ? AND owner_user_id = ?`,
      [nextRead, nextStarred, nextFolder, JSON.stringify(nextLabels), nextInboxCategory, now, id, caller.id]
    );

    const updated = await db.queryOne<MailMessageRow>(
      'SELECT * FROM personal_mail_messages WHERE id = ? AND owner_user_id = ?',
      [id, caller.id]
    );
    res.json({ message: updated ? mapMailMessageRow(updated) : null });
  });

  app.delete('/api/admin/mail/messages/:id', requireAdmin, async (req, res) => {
    try {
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
      await ensureAttachmentsTable(db);
      await db.execute(
        'DELETE FROM personal_mail_attachments WHERE message_id = ? AND owner_user_id = ?',
        [id, caller.id]
      );
      await db.execute('DELETE FROM personal_mail_messages WHERE id = ? AND owner_user_id = ?', [
        id,
        caller.id,
      ]);
      res.json({ ok: true });
    } catch (err) {
      console.error('Delete mail message failed:', err);
      res.status(500).json({ error: 'メールの削除中にエラーが発生しました。' });
    }
  });

  // --- Attachment Preview / Download (Auth + Strict MIME Allowlist + On-Demand IMAP Fallback) ---
  const INLINE_SAFE_MIME_TYPES = new Set([
    'image/png',
    'image/jpeg',
    'image/jpg',
    'image/gif',
    'image/webp',
    'image/bmp',
    'application/pdf',
    'text/plain',
    'text/csv',
  ]);

  const MAX_STORED_ATTACHMENT_BYTES = 10 * 1024 * 1024;

  const ensuredAttachmentDbs = new WeakSet<DbAdapter>();

  async function ensureAttachmentsTable(db: DbAdapter): Promise<void> {
    if (ensuredAttachmentDbs.has(db)) return;
    const fkSuffix =
      db.mode === 'postgres'
        ? `message_id TEXT NOT NULL REFERENCES personal_mail_messages(id) ON DELETE CASCADE,
           owner_user_id TEXT NOT NULL REFERENCES admin_users(id) ON DELETE CASCADE,`
        : `message_id TEXT NOT NULL,
           owner_user_id TEXT NOT NULL,`;
    const fkTrailing =
      db.mode === 'postgres'
        ? ''
        : `, FOREIGN KEY (message_id) REFERENCES personal_mail_messages(id) ON DELETE CASCADE,
             FOREIGN KEY (owner_user_id) REFERENCES admin_users(id) ON DELETE CASCADE`;
    try {
      await db.execute(`
        CREATE TABLE IF NOT EXISTS personal_mail_attachments (
          id TEXT PRIMARY KEY,
          ${fkSuffix}
          att_index INTEGER NOT NULL,
          filename TEXT NOT NULL,
          content_type TEXT NOT NULL DEFAULT 'application/octet-stream',
          file_size INTEGER NOT NULL DEFAULT 0,
          data_base64 TEXT NOT NULL,
          created_at TEXT NOT NULL,
          UNIQUE(message_id, att_index)${fkTrailing}
        )
      `);
      await db.execute(
        'CREATE INDEX IF NOT EXISTS idx_personal_mail_att_msg ON personal_mail_attachments(message_id, owner_user_id)'
      );
      ensuredAttachmentDbs.add(db);
    } catch {
      // Ignore if table already exists or user lacks DDL privilege; caller query will report any real issue
    }
  }

  async function saveParsedAttachments(
    db: DbAdapter,
    ownerUserId: string,
    mailRowId: string,
    atts: Array<{ filename?: string; contentType?: string; size?: number; content?: Buffer }>,
    now: string
  ) {
    await ensureAttachmentsTable(db);
    for (let i = 0; i < Math.min(atts.length, 20); i++) {
      const att = atts[i];
      if (!att.content || att.content.length === 0) continue;
      if (att.content.length > MAX_STORED_ATTACHMENT_BYTES) continue;
      const cleanName = sanitizeHeaderLine(att.filename || `attachment-${i + 1}`)
        .replace(/[/\\]/g, '_')
        .slice(0, 200);
      const cleanType = sanitizeHeaderLine(att.contentType || 'application/octet-stream')
        .split(';')[0]
        .trim()
        .toLowerCase()
        .slice(0, 120);
      const existing = await db.queryOne<{ id: string }>(
        'SELECT id FROM personal_mail_attachments WHERE message_id = ? AND att_index = ? AND owner_user_id = ?',
        [mailRowId, i, ownerUserId]
      );
      if (existing) continue;
      await db.execute(
        `INSERT INTO personal_mail_attachments
          (id, message_id, owner_user_id, att_index, filename, content_type, file_size, data_base64, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        [
          `matt_${crypto.randomUUID()}`,
          mailRowId,
          ownerUserId,
          i,
          cleanName,
          cleanType || 'application/octet-stream',
          att.content.length,
          att.content.toString('base64'),
          now,
        ]
      );
    }
  }

  app.get('/api/admin/mail/messages/:id/attachments/:index', requireAdmin, async (req, res) => {
    try {
      const db = await getDb();
      await ensureAttachmentsTable(db);
      const caller = getCaller(req);
      const mailRowId = String(req.params.id ?? '');
      const index = Number(req.params.index);
      const forceDownload = req.query.download === '1' || req.query.download === 'true';

      if (!Number.isInteger(index) || index < 0 || index >= 20) {
        res.status(400).json({ error: '添付ファイルの指定が不正です。' });
        return;
      }

      const msgRow = await db.queryOne<MailMessageRow>(
        'SELECT * FROM personal_mail_messages WHERE id = ? AND owner_user_id = ?',
        [mailRowId, caller.id]
      );
      if (!msgRow) {
        res.status(404).json({ error: 'メールが見つかりませんでした。' });
        return;
      }

      interface StoredAttRow {
        filename: string;
        content_type: string;
        file_size: number;
        data_base64: string;
      }

      let attRow = await db.queryOne<StoredAttRow>(
        `SELECT filename, content_type, file_size, data_base64
         FROM personal_mail_attachments
         WHERE message_id = ? AND owner_user_id = ? AND att_index = ?`,
        [mailRowId, caller.id, index]
      );

      // On-demand IMAP fetch if attachment wasn't cached during an earlier sync
      if (!attRow && msgRow.imap_uid) {
        const account = await loadAccountRow(db, caller.id);
        if (account?.imap_host && account.imap_user && account.imap_pass_enc) {
          const norm = normalizeMailHost(account.imap_host, 'imap');
          if (!isBlockedHost(norm.host)) {
            const sessionSecret = await resolveSessionSecret(db);
            const dec = decryptSecret(sessionSecret, account.imap_pass_enc);
            if (dec.ok && dec.value) {
              const conn = resolveImapConnection(
                account.imap_port,
                account.imap_security,
                Boolean(Number(account.imap_secure)),
                norm.extractedPort,
                norm.extractedScheme
              );
              const client = createImapClient({
                host: norm.host,
                port: conn.port,
                security: conn.security,
                user: normalizeMailUser(account.imap_user, norm.host),
                pass: normalizeMailPassword(dec.value, norm.host),
              });
              try {
                await client.connect();
                const lock = await client.getMailboxLock(account.imap_mailbox || 'INBOX');
                try {
                  const fetched = await client.fetchOne(
                    String(msgRow.imap_uid),
                    { source: true, uid: true },
                    { uid: true }
                  );
                  if (fetched && fetched.source) {
                    const parsed = await simpleParser(fetched.source);
                    const rawAtts = (parsed.attachments || []).slice(0, 20);
                    if (rawAtts.length > 0) {
                      await saveParsedAttachments(db, caller.id, mailRowId, rawAtts, new Date().toISOString());
                    }
                  }
                } finally {
                  lock.release();
                }
                await client.logout();
              } catch {
                try {
                  client.close();
                } catch {
                  // ignore
                }
              }
              attRow = await db.queryOne<StoredAttRow>(
                `SELECT filename, content_type, file_size, data_base64
                 FROM personal_mail_attachments
                 WHERE message_id = ? AND owner_user_id = ? AND att_index = ?`,
                [mailRowId, caller.id, index]
              );
            }
          }
        }
      }

      if (!attRow) {
        res.status(404).json({
          error: '添付ファイル本体が見つかりませんでした。受信トレイの「受信同期」を実行してから再度お試しください。',
        });
        return;
      }

      const buf = Buffer.from(attRow.data_base64 || '', 'base64');
      const rawMime = (attRow.content_type || 'application/octet-stream').split(';')[0].trim().toLowerCase();
      const isSafeInline = !forceDownload && INLINE_SAFE_MIME_TYPES.has(rawMime);
      const responseMime = isSafeInline
        ? rawMime === 'image/jpg'
          ? 'image/jpeg'
          : rawMime
        : forceDownload && INLINE_SAFE_MIME_TYPES.has(rawMime)
          ? rawMime
          : 'application/octet-stream';

      const safeFileName = (attRow.filename || 'attachment').replace(/[\r\n"]/g, '_').slice(0, 200);
      const asciiFallback = safeFileName.replace(/[^\x20-\x7E]/g, '_') || 'attachment';
      const disposition = isSafeInline ? 'inline' : 'attachment';

      res.setHeader('X-Content-Type-Options', 'nosniff');
      res.setHeader('Cache-Control', 'private, no-store');
      res.setHeader('Content-Type', responseMime);
      res.setHeader(
        'Content-Disposition',
        `${disposition}; filename="${asciiFallback}"; filename*=UTF-8''${encodeURIComponent(safeFileName)}`
      );
      res.setHeader('Content-Length', String(buf.length));
      res.send(buf);
    } catch (err) {
      console.error('Mail attachment fetch failed:', err);
      if (!res.headersSent) {
        res.status(500).json({ error: '添付ファイルの取得中にエラーが発生しました。' });
      }
    }
  });

  // --- Personal Contacts (Address Book) ---
  app.get('/api/admin/mail/contacts', requireAdmin, async (req, res) => {
    const db = await getDb();
    const caller = getCaller(req);
    const rows = await db.queryAll<ContactRow>(
      'SELECT * FROM personal_contacts WHERE owner_user_id = ? ORDER BY name ASC, email ASC',
      [caller.id]
    );
    res.json({ contacts: rows.map(mapContactRow) });
  });

  app.post('/api/admin/mail/contacts', requireAdmin, async (req, res) => {
    const db = await getDb();
    const caller = getCaller(req);
    const body =
      req.body && typeof req.body === 'object' ? (req.body as Record<string, unknown>) : {};
    const email = typeof body.email === 'string' ? body.email.trim().toLowerCase() : '';
    const name = typeof body.name === 'string' ? body.name.trim().slice(0, 80) : '';
    const company = typeof body.company === 'string' ? body.company.trim().slice(0, 120) : '';
    const note = typeof body.note === 'string' ? body.note.trim().slice(0, 500) : '';
    if (!email || !EMAIL_RE.test(email)) {
      res.status(400).json({ error: '有効なメールアドレスを入力してください。' });
      return;
    }
    const now = new Date().toISOString();
    const existing = await db.queryOne<ContactRow>(
      'SELECT * FROM personal_contacts WHERE owner_user_id = ? AND email = ?',
      [caller.id, email]
    );
    if (existing) {
      await db.execute(
        'UPDATE personal_contacts SET name = ?, company = ?, note = ?, updated_at = ? WHERE id = ? AND owner_user_id = ?',
        [name || existing.name, company, note, now, existing.id, caller.id]
      );
      const updated = await db.queryOne<ContactRow>(
        'SELECT * FROM personal_contacts WHERE id = ? AND owner_user_id = ?',
        [existing.id, caller.id]
      );
      res.json({ contact: updated ? mapContactRow(updated) : null });
      return;
    }
    const id = `cnt_${crypto.randomUUID()}`;
    await db.execute(
      `INSERT INTO personal_contacts (id, owner_user_id, name, email, company, note, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
      [id, caller.id, name, email, company, note, now, now]
    );
    const created = await db.queryOne<ContactRow>(
      'SELECT * FROM personal_contacts WHERE id = ? AND owner_user_id = ?',
      [id, caller.id]
    );
    res.status(201).json({ contact: created ? mapContactRow(created) : null });
  });

  app.delete('/api/admin/mail/contacts/:id', requireAdmin, async (req, res) => {
    const db = await getDb();
    const caller = getCaller(req);
    const id = String(req.params.id ?? '');
    await db.execute('DELETE FROM personal_contacts WHERE id = ? AND owner_user_id = ?', [
      id,
      caller.id,
    ]);
    res.json({ ok: true });
  });

  // --- Personal Mail Templates ---
  app.get('/api/admin/mail/templates', requireAdmin, async (req, res) => {
    const db = await getDb();
    const caller = getCaller(req);
    const rows = await db.queryAll<MailTemplateRow>(
      'SELECT * FROM personal_mail_templates WHERE owner_user_id = ? ORDER BY updated_at DESC',
      [caller.id]
    );
    res.json({ templates: rows.map(mapTemplateRow) });
  });

  app.post('/api/admin/mail/templates', requireAdmin, async (req, res) => {
    const db = await getDb();
    const caller = getCaller(req);
    const body =
      req.body && typeof req.body === 'object' ? (req.body as Record<string, unknown>) : {};
    const title = typeof body.title === 'string' ? body.title.trim().slice(0, 80) : '';
    const subject = typeof body.subject === 'string' ? body.subject.trim().slice(0, 200) : '';
    const bodyText = typeof body.bodyText === 'string' ? body.bodyText.slice(0, 20000) : '';
    if (!title) {
      res.status(400).json({ error: 'テンプレート名を入力してください。' });
      return;
    }
    const id = `tpl_${crypto.randomUUID()}`;
    const now = new Date().toISOString();
    await db.execute(
      `INSERT INTO personal_mail_templates (id, owner_user_id, title, subject, body_text, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?)`,
      [id, caller.id, title, subject, bodyText, now, now]
    );
    const created = await db.queryOne<MailTemplateRow>(
      'SELECT * FROM personal_mail_templates WHERE id = ? AND owner_user_id = ?',
      [id, caller.id]
    );
    res.status(201).json({ template: created ? mapTemplateRow(created) : null });
  });

  app.delete('/api/admin/mail/templates/:id', requireAdmin, async (req, res) => {
    const db = await getDb();
    const caller = getCaller(req);
    const id = String(req.params.id ?? '');
    await db.execute('DELETE FROM personal_mail_templates WHERE id = ? AND owner_user_id = ?', [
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
    const category = typeof body.category === 'string' ? body.category.trim().slice(0, 40) : '';
    const rawRepeat = String(body.repeatRule || 'none') as CalendarRepeatRule;
    const repeatRule: CalendarRepeatRule = ALLOWED_REPEAT_RULES.has(rawRepeat) ? rawRepeat : 'none';
    const repeatUntil =
      typeof body.repeatUntil === 'string' && /^\d{4}-\d{2}-\d{2}/.test(body.repeatUntil.trim())
        ? body.repeatUntil.trim().slice(0, 10)
        : null;
    const reminderMinutes =
      body.reminderMinutes !== undefined && body.reminderMinutes !== null && body.reminderMinutes !== ''
        ? Math.max(0, Math.min(10080, Math.round(Number(body.reminderMinutes))))
        : null;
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
        start_at, end_at, all_day, color, category, repeat_rule, repeat_until, reminder_minutes,
        source_mail_id, created_at, updated_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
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
        category,
        repeatRule,
        repeatUntil,
        Number.isFinite(reminderMinutes) ? reminderMinutes : null,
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
    const category =
      typeof body.category === 'string' ? body.category.trim().slice(0, 40) : existing.category || '';
    const rawRepeat = String(body.repeatRule ?? existing.repeat_rule ?? 'none') as CalendarRepeatRule;
    const repeatRule: CalendarRepeatRule = ALLOWED_REPEAT_RULES.has(rawRepeat) ? rawRepeat : 'none';
    const repeatUntil =
      body.repeatUntil === null
        ? null
        : typeof body.repeatUntil === 'string' && /^\d{4}-\d{2}-\d{2}/.test(body.repeatUntil.trim())
          ? body.repeatUntil.trim().slice(0, 10)
          : existing.repeat_until ?? null;
    const reminderMinutes =
      body.reminderMinutes === null
        ? null
        : body.reminderMinutes !== undefined && body.reminderMinutes !== ''
          ? Math.max(0, Math.min(10080, Math.round(Number(body.reminderMinutes))))
          : existing.reminder_minutes ?? null;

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
           start_at = ?, end_at = ?, all_day = ?, color = ?,
           category = ?, repeat_rule = ?, repeat_until = ?, reminder_minutes = ?,
           updated_at = ?
       WHERE id = ? AND owner_user_id = ?`,
      [
        title,
        description,
        location,
        normStart,
        normEnd,
        allDay ? 1 : 0,
        color,
        category,
        repeatRule,
        repeatUntil,
        Number.isFinite(reminderMinutes) ? reminderMinutes : null,
        now,
        id,
        caller.id,
      ]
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

  // --- ICS Import ---
  app.post('/api/admin/calendar/import-ics', requireAdmin, async (req, res) => {
    const db = await getDb();
    const caller = getCaller(req);
    const body =
      req.body && typeof req.body === 'object' ? (req.body as Record<string, unknown>) : {};
    const content = typeof body.icsContent === 'string' ? body.icsContent : '';
    if (!content.trim() || !content.includes('BEGIN:VEVENT')) {
      res.status(400).json({ error: '有効なiCalendar（.ics）データが見つかりませんでした。' });
      return;
    }
    const parsed = parseIcsContent(content.slice(0, 2 * 1024 * 1024));
    if (parsed.length === 0) {
      res.status(400).json({ error: '読み込める予定がありませんでした。' });
      return;
    }

    const now = new Date().toISOString();
    let imported = 0;
    let skipped = 0;
    for (const ev of parsed) {
      const dup = await db.queryOne<{ id: string }>(
        'SELECT id FROM calendar_events WHERE owner_user_id = ? AND title = ? AND start_at = ? LIMIT 1',
        [caller.id, ev.title, ev.startAt]
      );
      if (dup) {
        skipped += 1;
        continue;
      }
      await db.execute(
        `INSERT INTO calendar_events (
          id, owner_user_id, title, description, location,
          start_at, end_at, all_day, color, category, repeat_rule, repeat_until, reminder_minutes,
          source_mail_id, created_at, updated_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, '#003366', 'インポート', ?, ?, NULL, NULL, ?, ?)`,
        [
          `evt_${crypto.randomUUID()}`,
          caller.id,
          ev.title,
          ev.description,
          ev.location,
          ev.startAt,
          ev.endAt,
          ev.allDay ? 1 : 0,
          ev.repeatRule,
          ev.repeatUntil,
          now,
          now,
        ]
      );
      imported += 1;
    }
    res.json({ ok: true, imported, skipped });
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
      const repeat = String(ev.repeat_rule || 'none') as CalendarRepeatRule;
      if (repeat !== 'none' && ALLOWED_REPEAT_RULES.has(repeat)) {
        let rrule = `RRULE:FREQ=${repeat.toUpperCase()}`;
        if (ev.repeat_until && /^\d{4}-\d{2}-\d{2}/.test(ev.repeat_until)) {
          rrule += `;UNTIL=${formatIcsDateOnly(ev.repeat_until)}T235959Z`;
        }
        lines.push(rrule);
      }
      lines.push(`SUMMARY:${escapeIcsText(ev.title)}`);
      if (ev.description) lines.push(`DESCRIPTION:${escapeIcsText(ev.description)}`);
      if (ev.location) lines.push(`LOCATION:${escapeIcsText(ev.location)}`);
      if (ev.category) lines.push(`CATEGORIES:${escapeIcsText(ev.category)}`);
      lines.push('END:VEVENT');
    }
    lines.push('END:VCALENDAR');

    res.setHeader('Content-Type', 'text/calendar; charset=utf-8');
    res.setHeader('Content-Disposition', 'attachment; filename="personal-calendar.ics"');
    res.setHeader('Cache-Control', 'no-store');
    res.send(`${lines.join('\r\n')}\r\n`);
  });
}
