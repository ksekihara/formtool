import { useEffect, useMemo, useState, type ReactNode } from 'react';
import {
  AlertTriangle,
  BadgeCheck,
  Lock,
  Shield,
  ShieldAlert,
  ShieldCheck,
} from 'lucide-react';
import type { PersonalMailAuthStatus, PersonalMailSecurityMeta } from '../types/survey';

const AVATAR_PALETTE = [
  '#2E5C4E',
  '#2E4A6B',
  '#5A4670',
  '#7A3E3E',
  '#3B5962',
  '#6B532E',
  '#425849',
];

export function getAvatarBg(seed: string): string {
  let hash = 0;
  for (let i = 0; i < seed.length; i++) {
    hash = (hash * 31 + seed.charCodeAt(i)) >>> 0;
  }
  return AVATAR_PALETTE[hash % AVATAR_PALETTE.length];
}

export function getInitial(name: string, email: string): string {
  const src = (name || email || '?').trim();
  return src.charAt(0).toUpperCase();
}

function isSafeBimiImageUrl(url: string | undefined): url is string {
  if (!url) return false;
  if (/^https:\/\//i.test(url)) return true;
  if (/^data:image\/(svg\+xml|png|jpe?g|webp);base64,[A-Za-z0-9+/=]+$/i.test(url)) return true;
  return false;
}

interface SenderAvatarProps {
  name: string;
  email: string;
  seed?: string;
  securityMeta?: PersonalMailSecurityMeta | null;
  size?: 'sm' | 'md' | 'lg';
}

export function SenderAvatar({
  name,
  email,
  seed,
  securityMeta,
  size = 'md',
}: SenderAvatarProps) {
  const [imgFailed, setImgFailed] = useState(false);
  const logoUrl = securityMeta?.bimi?.logoUrl;
  useEffect(() => {
    setImgFailed(false);
  }, [logoUrl]);
  const showLogo = isSafeBimiImageUrl(logoUrl) && !imgFailed;
  const bimiVerified = Boolean(securityMeta?.bimi?.verified);
  const smimeBadge = Boolean(securityMeta?.smime?.signed || securityMeta?.smime?.encrypted);

  const dimClass =
    size === 'sm'
      ? 'w-8 h-8 text-[12px]'
      : size === 'lg'
        ? 'w-11 h-11 text-[16px]'
        : 'w-9 h-9 text-[13px]';
  const badgeDim =
    size === 'lg' ? 'w-4.5 h-4.5 -right-0.5 -bottom-0.5' : 'w-4 h-4 -right-0.5 -bottom-0.5';

  return (
    <div
      className={`relative shrink-0 ${dimClass} rounded-full select-none`}
      aria-hidden="true"
    >
      {showLogo ? (
        <div
          className="w-full h-full rounded-full bg-white border border-[#C4D0CA] overflow-hidden flex items-center justify-center p-[2px]"
          title={
            bimiVerified
              ? 'BIMI / VMC 認証済みブランドロゴ'
              : 'BIMI ブランドロゴ'
          }
        >
          <img
            src={logoUrl}
            alt=""
            referrerPolicy="no-referrer"
            onError={() => setImgFailed(true)}
            className="w-full h-full rounded-full object-contain"
          />
        </div>
      ) : (
        <div
          className="w-full h-full rounded-full text-white font-bold flex items-center justify-center"
          style={{ backgroundColor: getAvatarBg(seed || email || name || 'mail') }}
        >
          {getInitial(name, email)}
        </div>
      )}

      {bimiVerified && (
        <span
          className={`absolute ${badgeDim} rounded-full bg-white flex items-center justify-center shadow-sm`}
          title="BIMI認証済み送信元"
        >
          <BadgeCheck className="w-3.5 h-3.5 text-[#1A73E8] fill-[#E8F0FE]" />
        </span>
      )}
      {!bimiVerified && smimeBadge && (
        <span
          className={`absolute ${badgeDim} rounded-full bg-white flex items-center justify-center shadow-sm`}
          title={securityMeta?.smime?.encrypted ? 'S/MIME暗号化' : 'S/MIME署名付き'}
        >
          <ShieldCheck className="w-3.5 h-3.5 text-[#0F7B4D]" />
        </span>
      )}
    </div>
  );
}

// Safely linkify plain text URLs and email addresses without innerHTML
const URL_OR_EMAIL_RE =
  /(https?:\/\/[^\s<>"'`（）「」『』【】、。，．]+|[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,})/g;

function trimTrailingPunctuation(raw: string): { url: string; trailing: string } {
  let url = raw;
  let trailing = '';
  while (url.length > 0 && /[.,;:!?)'"」』）\]]$/.test(url)) {
    const ch = url.charAt(url.length - 1);
    if (ch === ')' && (url.match(/\(/g)?.length ?? 0) >= (url.match(/\)/g)?.length ?? 0)) {
      break;
    }
    trailing = ch + trailing;
    url = url.slice(0, -1);
  }
  return { url, trailing };
}

export function LinkifiedPlainText({
  text,
  zoomPercent = 100,
  onEmailClick,
}: {
  text: string;
  zoomPercent?: number;
  onEmailClick?: (email: string) => void;
}) {
  const nodes = useMemo<ReactNode[]>(() => {
    if (!text) return ['（本文なし）'];
    const result: ReactNode[] = [];
    let lastIdx = 0;
    URL_OR_EMAIL_RE.lastIndex = 0;
    let match: RegExpExecArray | null;
    let key = 0;
    while ((match = URL_OR_EMAIL_RE.exec(text)) !== null) {
      if (match.index > lastIdx) {
        result.push(text.slice(lastIdx, match.index));
      }
      const raw = match[0];
      if (raw.startsWith('http://') || raw.startsWith('https://')) {
        const { url, trailing } = trimTrailingPunctuation(raw);
        let safeHref: string | null = null;
        try {
          const parsed = new URL(url);
          if (parsed.protocol === 'http:' || parsed.protocol === 'https:') {
            safeHref = parsed.toString();
          }
        } catch {
          safeHref = null;
        }
        if (safeHref) {
          result.push(
            <a
              key={`lnk-${key++}`}
              href={safeHref}
              target="_blank"
              rel="noopener noreferrer nofollow"
              className="text-[#0B57D0] hover:text-[#0842A0] underline underline-offset-2 break-all"
            >
              {url}
            </a>
          );
          if (trailing) result.push(trailing);
        } else {
          result.push(raw);
        }
      } else if (onEmailClick) {
        result.push(
          <button
            key={`em-${key++}`}
            type="button"
            onClick={() => onEmailClick(raw)}
            title="クリックしてコピー・メール作成・検索・連絡先登録"
            className="inline text-[#0B57D0] hover:text-[#0842A0] underline underline-offset-2 break-all cursor-pointer bg-transparent border-0 p-0 font-inherit"
          >
            {raw}
          </button>
        );
      } else {
        result.push(
          <a
            key={`em-${key++}`}
            href={`mailto:${raw}`}
            className="text-[#0B57D0] hover:text-[#0842A0] underline underline-offset-2 break-all"
          >
            {raw}
          </a>
        );
      }
      lastIdx = match.index + raw.length;
    }
    if (lastIdx < text.length) {
      result.push(text.slice(lastIdx));
    }
    return result;
  }, [text, onEmailClick]);

  const fontSizePx = Math.max(11, Math.round((14 * zoomPercent) / 100));
  return (
    <div
      className="whitespace-pre-wrap break-words [overflow-wrap:anywhere] text-[#222222] leading-[1.8]"
      style={{ fontSize: `${fontSizePx}px` }}
    >
      {nodes}
    </div>
  );
}

// Defensive client-side cleanup before placing inside a script-disabled sandboxed iframe
function defenseInDepthCleanHtml(rawHtml: string): string {
  return rawHtml
    .replace(/<script[\s\S]*?<\/script>/gi, '')
    .replace(/<iframe[\s\S]*?<\/iframe>/gi, '')
    .replace(/<object[\s\S]*?<\/object>/gi, '')
    .replace(/<embed[^>]*>/gi, '')
    .replace(/<meta[^>]*http-equiv[^>]*>/gi, '')
    .replace(/\son[a-z]+\s*=\s*("[^"]*"|'[^']*'|[^\s>]+)/gi, '');
}

interface SafeHtmlEmailFrameProps {
  html: string;
  allowExternalImages: boolean;
  zoomPercent?: number;
  title?: string;
}

export function SafeHtmlEmailFrame({
  html,
  allowExternalImages,
  zoomPercent = 100,
  title = 'HTMLメール本文',
}: SafeHtmlEmailFrameProps) {
  const srcDoc = useMemo(() => {
    const cleaned = defenseInDepthCleanHtml(html);
    const imgPolicy = allowExternalImages ? 'https: http: data:' : 'data:';
    const csp = `default-src 'none'; img-src ${imgPolicy}; style-src 'unsafe-inline'; font-src 'none'; script-src 'none'; object-src 'none'; frame-src 'none'; form-action 'none';`;
    const scale = Math.max(0.75, Math.min(2.5, zoomPercent / 100));
    return `<!doctype html>
<html lang="ja">
<head>
<meta charset="utf-8" />
<meta name="viewport" content="width=device-width, initial-scale=1" />
<meta http-equiv="Content-Security-Policy" content="${csp}" />
<base target="_blank" />
<style>
  *, *::before, *::after { box-sizing: border-box; }
  html, body {
    margin: 0;
    padding: 0;
    background: #ffffff;
    color: #222222;
    font-family: -apple-system, BlinkMacSystemFont, "Hiragino Sans", "Hiragino Kaku Gothic ProN", "Yu Gothic", "Noto Sans JP", "Meiryo", sans-serif;
    font-size: 14px;
    line-height: 1.72;
    overflow-wrap: anywhere;
    word-break: break-word;
    overflow-x: auto;
  }
  body {
    padding: 16px 20px 32px;
    zoom: ${scale};
  }
  a {
    color: #0b57d0;
    text-decoration: underline;
    text-underline-offset: 2px;
  }
  a:hover {
    color: #0842a0;
  }
  img {
    max-width: 100%;
    height: auto;
  }
  table {
    max-width: 100%;
  }
  pre {
    white-space: pre-wrap;
    overflow-x: auto;
    background: #f6f8f7;
    padding: 10px 12px;
    border: 1px solid #dce3df;
    border-radius: 3px;
  }
  blockquote {
    margin: 10px 0;
    padding-left: 12px;
    border-left: 3px solid #c4d0ca;
    color: #555555;
  }
  hr {
    border: none;
    border-top: 1px solid #dce3df;
    margin: 16px 0;
  }
</style>
</head>
<body>${cleaned}</body>
</html>`;
  }, [html, allowExternalImages, zoomPercent]);

  return (
    <iframe
      title={title}
      srcDoc={srcDoc}
      sandbox="allow-popups allow-popups-to-escape-sandbox"
      referrerPolicy="no-referrer"
      className="w-full flex-1 min-h-[380px] border-0 bg-white block"
    />
  );
}

function statusLabelJa(status: PersonalMailAuthStatus): { text: string; tone: 'ok' | 'warn' | 'err' | 'muted' } {
  switch (status) {
    case 'pass':
      return { text: 'PASS（認証成功）', tone: 'ok' };
    case 'fail':
      return { text: 'FAIL（認証失敗）', tone: 'err' };
    case 'softfail':
      return { text: 'SOFTFAIL（注意）', tone: 'warn' };
    case 'neutral':
      return { text: 'NEUTRAL（中立）', tone: 'muted' };
    case 'skipped':
      return { text: 'SKIPPED（対象外）', tone: 'muted' };
    default:
      return { text: '情報なし', tone: 'muted' };
  }
}

function toneTextClass(tone: 'ok' | 'warn' | 'err' | 'muted'): string {
  if (tone === 'ok') return 'text-[#0F7B4D] font-bold';
  if (tone === 'err') return 'text-[#B02020] font-bold';
  if (tone === 'warn') return 'text-[#B45309] font-bold';
  return 'text-[#666666]';
}

export function MailSecurityBadges({
  meta,
  expanded,
  onToggle,
}: {
  meta: PersonalMailSecurityMeta | null | undefined;
  expanded: boolean;
  onToggle: () => void;
}) {
  if (!meta) return null;
  const hasFail = meta.spf === 'fail' || meta.dkim === 'fail' || meta.dmarc === 'fail';
  const hasSmime = meta.smime.signed || meta.smime.encrypted;
  const hasPgp = meta.pgp.signed || meta.pgp.encrypted;
  const bimiVerified = meta.bimi.verified;
  const hasBimiLogo = Boolean(meta.bimi.logoUrl);

  return (
    <div className="flex flex-wrap items-center gap-1.5">
      {bimiVerified && (
        <button
          type="button"
          onClick={onToggle}
          className="h-5 px-1.5 rounded-[3px] border border-[#93C5FD] bg-[#EFF6FF] text-[#1D4ED8] text-[10px] font-bold inline-flex items-center gap-0.5 cursor-pointer"
          title="BIMI認証済み（クリックで詳細）"
        >
          <BadgeCheck className="w-3 h-3" />
          BIMI認証済み
        </button>
      )}
      {!bimiVerified && hasBimiLogo && (
        <button
          type="button"
          onClick={onToggle}
          className="h-5 px-1.5 rounded-[3px] border border-[#C4D0CA] bg-[#F8FAF9] text-[#222222] text-[10px] font-semibold inline-flex items-center gap-0.5 cursor-pointer"
          title="BIMIロゴあり（クリックで詳細）"
        >
          <Shield className="w-3 h-3 text-[#666666]" />
          BIMI
        </button>
      )}
      {hasSmime && (
        <button
          type="button"
          onClick={onToggle}
          className="h-5 px-1.5 rounded-[3px] border border-[#86EFAC] bg-[#F0FDF4] text-[#0F7B4D] text-[10px] font-bold inline-flex items-center gap-0.5 cursor-pointer"
          title="S/MIME電子署名・暗号化（クリックで詳細）"
        >
          <ShieldCheck className="w-3 h-3" />
          {meta.smime.signed && meta.smime.encrypted
            ? 'S/MIME署名・暗号化'
            : meta.smime.encrypted
              ? 'S/MIME暗号化'
              : 'S/MIME署名'}
        </button>
      )}
      {hasPgp && (
        <button
          type="button"
          onClick={onToggle}
          className="h-5 px-1.5 rounded-[3px] border border-[#86EFAC] bg-[#F0FDF4] text-[#0F7B4D] text-[10px] font-bold inline-flex items-center gap-0.5 cursor-pointer"
        >
          <ShieldCheck className="w-3 h-3" />
          {meta.pgp.encrypted ? 'PGP暗号化' : 'PGP署名'}
        </button>
      )}
      {hasFail && (
        <button
          type="button"
          onClick={onToggle}
          className="h-5 px-1.5 rounded-[3px] border border-[#FCA5A5] bg-[#FEF2F2] text-[#B02020] text-[10px] font-bold inline-flex items-center gap-0.5 cursor-pointer"
          title="送信元認証に失敗した項目があります"
        >
          <ShieldAlert className="w-3 h-3" />
          認証注意
        </button>
      )}
      {!hasFail && meta.tls.encrypted && (
        <button
          type="button"
          onClick={onToggle}
          className={`h-5 px-1.5 rounded-[3px] border text-[10px] font-semibold inline-flex items-center gap-0.5 cursor-pointer ${
            expanded
              ? 'border-[var(--brand)] bg-[var(--brand-tint)] text-[var(--brand)]'
              : 'border-[#DCE3DF] bg-[#F8FAF9] text-[#555555] hover:bg-[#EFF3F1]'
          }`}
          title="TLS暗号化と認証情報（クリックで詳細）"
        >
          <Lock className="w-2.5 h-2.5" />
          {meta.tls.version ? `TLS (${meta.tls.version})` : 'TLS暗号化'}
        </button>
      )}
      {!hasFail && !bimiVerified && !hasBimiLogo && !hasSmime && !hasPgp && !meta.tls.encrypted && (
        <button
          type="button"
          onClick={onToggle}
          className="text-[11px] font-semibold text-[#666666] hover:underline cursor-pointer"
        >
          認証情報
        </button>
      )}
    </div>
  );
}

export function MailSecurityDetailCard({
  meta,
}: {
  meta: PersonalMailSecurityMeta;
}) {
  const spf = statusLabelJa(meta.spf);
  const dkim = statusLabelJa(meta.dkim);
  const dmarc = statusLabelJa(meta.dmarc);
  const bimi = statusLabelJa(meta.bimi.status);
  const hasFail = meta.spf === 'fail' || meta.dkim === 'fail' || meta.dmarc === 'fail';

  return (
    <div className="mt-2 p-3 rounded-[3px] border border-[#DCE3DF] bg-[#F8FAF9] text-[11px] text-[#222222] space-y-1.5">
      <div className="flex items-center gap-1.5 font-bold text-[#222222] pb-1 border-b border-[#DCE3DF]">
        {hasFail ? (
          <AlertTriangle className="w-3.5 h-3.5 text-[#B02020]" />
        ) : (
          <ShieldCheck className="w-3.5 h-3.5 text-[#0F7B4D]" />
        )}
        <span>送信元認証・暗号化（BIMI / S/MIME / TLS）</span>
      </div>
      <div className="grid grid-cols-[110px_1fr] gap-y-1 gap-x-2">
        {meta.mailedBy && (
          <>
            <span className="text-[#666666]">送信元ドメイン</span>
            <span className="font-mono break-all">{meta.mailedBy}</span>
          </>
        )}
        {meta.signedBy && (
          <>
            <span className="text-[#666666]">署名ドメイン</span>
            <span className="font-mono break-all">{meta.signedBy}</span>
          </>
        )}
        <span className="text-[#666666]">SPF</span>
        <span className={toneTextClass(spf.tone)}>
          {spf.text}
          {meta.spfDomain ? ` (${meta.spfDomain})` : ''}
        </span>
        <span className="text-[#666666]">DKIM</span>
        <span className={toneTextClass(dkim.tone)}>
          {dkim.text}
          {meta.dkimDomain ? ` (${meta.dkimDomain})` : ''}
        </span>
        <span className="text-[#666666]">DMARC</span>
        <span className={toneTextClass(dmarc.tone)}>
          {dmarc.text}
          {meta.dmarcDomain ? ` (${meta.dmarcDomain})` : ''}
        </span>
        <span className="text-[#666666]">BIMI / VMC</span>
        <span className="flex flex-wrap items-center gap-1.5">
          <span className={meta.bimi.verified ? 'text-[#1D4ED8] font-bold' : toneTextClass(bimi.tone)}>
            {meta.bimi.verified
              ? '認証済みブランドロゴ'
              : meta.bimi.logoUrl
                ? 'ロゴ検出（未認証）'
                : bimi.text}
          </span>
          {meta.bimi.hasVmc && (
            <span className="px-1 py-0.5 rounded-[2px] border border-[#93C5FD] bg-[#EFF6FF] text-[#1D4ED8] text-[10px] font-bold">
              VMCあり
            </span>
          )}
        </span>
        <span className="text-[#666666]">S/MIME</span>
        <span className={meta.smime.signed || meta.smime.encrypted ? 'text-[#0F7B4D] font-bold' : 'text-[#666666]'}>
          {meta.smime.signed && meta.smime.encrypted
            ? '電子署名付き・暗号化（PKCS#7）'
            : meta.smime.encrypted
              ? '暗号化メッセージ（PKCS#7）'
              : meta.smime.signed
                ? '電子署名付き（PKCS#7 ※証明書の信頼性検証は受信端末側で実施）'
                : 'なし'}
        </span>
        {(meta.pgp.signed || meta.pgp.encrypted) && (
          <>
            <span className="text-[#666666]">PGP/MIME</span>
            <span className="text-[#0F7B4D] font-bold">
              {meta.pgp.signed && meta.pgp.encrypted
                ? '署名・暗号化'
                : meta.pgp.encrypted
                  ? '暗号化'
                  : '署名付き'}
            </span>
          </>
        )}
        <span className="text-[#666666]">通信暗号化（TLS）</span>
        <span className={meta.tls.encrypted ? 'text-[#0F7B4D] font-semibold' : 'text-[#666666]'}>
          {meta.tls.encrypted
            ? `暗号化済み${meta.tls.version ? `（${meta.tls.version}）` : ''}`
            : '情報なし'}
        </span>
      </div>
    </div>
  );
}

// Utility to convert compose textarea with [表示テキスト](https://...) and bare URLs into safe HTML & plain text
function escapeHtml(raw: string): string {
  return raw
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

export function isValidHyperlinkUrl(raw: string): boolean {
  const trimmed = raw.trim();
  if (!trimmed) return false;
  try {
    const parsed = new URL(trimmed);
    return parsed.protocol === 'https:' || parsed.protocol === 'http:' || parsed.protocol === 'mailto:';
  } catch {
    return false;
  }
}

export function buildOutgoingMailContent(rawText: string, includeHtml: boolean): {
  bodyText: string;
  bodyHtml: string;
} {
  // Plain text version converts [label](url) -> label (url)
  const mdLinkRe = /\[([^\]\n]+)\]\((https?:\/\/[^\s)]+|mailto:[^\s)]+)\)/g;
  const plainText = rawText.replace(mdLinkRe, (_m, label: string, url: string) =>
    label.trim() === url.trim() ? url.trim() : `${label.trim()} (${url.trim()})`
  );

  if (!includeHtml) {
    return { bodyText: plainText, bodyHtml: '' };
  }

  // Build safe HTML version escaping all text and allowing only verified http/https/mailto links
  const parts: string[] = [];
  let last = 0;
  mdLinkRe.lastIndex = 0;
  const linkifyChunk = (chunk: string): string => {
    const urlRe = /(https?:\/\/[^\s<>"'`（）「」『』【】、。，．]+)/g;
    let out = '';
    let idx = 0;
    let match: RegExpExecArray | null;
    while ((match = urlRe.exec(chunk)) !== null) {
      if (match.index > idx) {
        out += escapeHtml(chunk.slice(idx, match.index));
      }
      const rawUrl = match[0];
      const { url, trailing } = trimTrailingPunctuation(rawUrl);
      if (isValidHyperlinkUrl(url)) {
        const safeUrl = escapeHtml(url);
        out += `<a href="${safeUrl}" target="_blank" rel="noopener noreferrer" style="color:#0b57d0;text-decoration:underline;">${safeUrl}</a>${escapeHtml(trailing)}`;
      } else {
        out += escapeHtml(rawUrl);
      }
      idx = match.index + rawUrl.length;
    }
    if (idx < chunk.length) {
      out += escapeHtml(chunk.slice(idx));
    }
    return out;
  };

  let m: RegExpExecArray | null;
  while ((m = mdLinkRe.exec(rawText)) !== null) {
    if (m.index > last) {
      parts.push(linkifyChunk(rawText.slice(last, m.index)));
    }
    const label = m[1];
    const url = m[2];
    if (isValidHyperlinkUrl(url)) {
      parts.push(
        `<a href="${escapeHtml(url)}" target="_blank" rel="noopener noreferrer" style="color:#0b57d0;text-decoration:underline;">${escapeHtml(label)}</a>`
      );
    } else {
      parts.push(escapeHtml(m[0]));
    }
    last = m.index + m[0].length;
  }
  if (last < rawText.length) {
    parts.push(linkifyChunk(rawText.slice(last)));
  }

  const bodyHtml = `<div style="font-family:-apple-system,BlinkMacSystemFont,'Hiragino Sans','Yu Gothic','Noto Sans JP',sans-serif;font-size:14px;line-height:1.75;color:#222222;">${parts
    .join('')
    .replace(/\r\n/g, '\n')
    .replace(/\n/g, '<br />\n')}</div>`;

  return { bodyText: plainText, bodyHtml };
}

function isSafePrintImgSrc(raw: string | null, allowExternal: boolean): string | null {
  if (!raw) return null;
  const trimmed = raw.trim();
  if (/^data:image\/(png|jpe?g|gif|webp|bmp);base64,[A-Za-z0-9+/=]+$/i.test(trimmed)) {
    return trimmed;
  }
  if (allowExternal && /^https?:\/\//i.test(trimmed)) {
    return trimmed;
  }
  return null;
}

const PRINT_BLOCKED_TAGS = new Set([
  'script',
  'style',
  'iframe',
  'object',
  'embed',
  'meta',
  'link',
  'head',
  'title',
  'noscript',
  'svg',
  'form',
  'input',
  'button',
  'textarea',
  'select',
]);

function domNodeToReact(node: Node, key: string, allowExternalImages: boolean, depth: number): ReactNode {
  if (depth > 28) return null;
  if (node.nodeType === Node.TEXT_NODE) {
    return node.textContent;
  }
  if (node.nodeType !== Node.ELEMENT_NODE) {
    return null;
  }
  const el = node as Element;
  const tag = el.tagName.toLowerCase();
  if (PRINT_BLOCKED_TAGS.has(tag)) return null;

  if (tag === 'br') return <br key={key} />;
  if (tag === 'hr') return <hr key={key} className="my-3 border-[#C4D0CA]" />;
  if (tag === 'img') {
    const src = isSafePrintImgSrc(el.getAttribute('src'), allowExternalImages);
    if (!src) return null;
    return (
      <img
        key={key}
        src={src}
        alt={el.getAttribute('alt') || ''}
        referrerPolicy="no-referrer"
        className="max-w-full h-auto my-2 inline-block"
      />
    );
  }

  const children = Array.from(el.childNodes).map((child, i) =>
    domNodeToReact(child, `${key}-${i}`, allowExternalImages, depth + 1)
  );

  switch (tag) {
    case 'a': {
      const href = el.getAttribute('href') || '';
      if (isValidHyperlinkUrl(href)) {
        return (
          <a key={key} href={href} className="text-[#0B57D0] underline break-all">
            {children}
          </a>
        );
      }
      return <span key={key}>{children}</span>;
    }
    case 'p':
      return (
        <p key={key} className="my-2 leading-[1.7] break-words">
          {children}
        </p>
      );
    case 'h1':
      return (
        <h1 key={key} className="text-[18pt] font-bold my-2 text-[#111111]">
          {children}
        </h1>
      );
    case 'h2':
      return (
        <h2 key={key} className="text-[15pt] font-bold my-2 text-[#111111]">
          {children}
        </h2>
      );
    case 'h3':
    case 'h4':
    case 'h5':
    case 'h6':
      return (
        <h3 key={key} className="text-[12pt] font-bold my-1.5 text-[#111111]">
          {children}
        </h3>
      );
    case 'ul':
      return (
        <ul key={key} className="list-disc pl-5 my-2 space-y-1">
          {children}
        </ul>
      );
    case 'ol':
      return (
        <ol key={key} className="list-decimal pl-5 my-2 space-y-1">
          {children}
        </ol>
      );
    case 'li':
      return <li key={key}>{children}</li>;
    case 'blockquote':
      return (
        <blockquote
          key={key}
          className="my-2 pl-3 border-l border-[#9FB0A8] text-[#444444]"
        >
          {children}
        </blockquote>
      );
    case 'strong':
    case 'b':
      return (
        <strong key={key} className="font-bold">
          {children}
        </strong>
      );
    case 'em':
    case 'i':
      return (
        <em key={key} className="italic">
          {children}
        </em>
      );
    case 'u':
      return (
        <u key={key} className="underline">
          {children}
        </u>
      );
    case 'pre':
      return (
        <pre key={key} className="my-2 p-2 bg-[#F4F6F5] text-[9pt] whitespace-pre-wrap break-all font-mono">
          {children}
        </pre>
      );
    case 'code':
      return (
        <code key={key} className="font-mono text-[9.5pt]">
          {children}
        </code>
      );
    case 'table':
      return (
        <table key={key} className="w-full border-collapse my-2 text-[10pt]">
          {children}
        </table>
      );
    case 'thead':
      return <thead key={key}>{children}</thead>;
    case 'tbody':
      return <tbody key={key}>{children}</tbody>;
    case 'tr':
      return <tr key={key}>{children}</tr>;
    case 'th':
      return (
        <th
          key={key}
          className="border border-[#C4D0CA] px-2 py-1 text-left font-bold bg-[#F4F6F5] align-top"
        >
          {children}
        </th>
      );
    case 'td':
      return (
        <td key={key} className="border border-[#C4D0CA] px-2 py-1 align-top break-words">
          {children}
        </td>
      );
    case 'span':
    case 'small':
    case 'font':
      return <span key={key}>{children}</span>;
    default:
      return (
        <div key={key} className="break-words">
          {children}
        </div>
      );
  }
}

export function SafePrintableHtmlContent({
  html,
  allowExternalImages,
}: {
  html: string;
  allowExternalImages: boolean;
}) {
  const rendered = useMemo<ReactNode>(() => {
    if (typeof window === 'undefined' || !html) return null;
    try {
      const cleaned = defenseInDepthCleanHtml(html);
      const parser = new DOMParser();
      const doc = parser.parseFromString(cleaned, 'text/html');
      return Array.from(doc.body.childNodes).map((child, i) =>
        domNodeToReact(child, `p-${i}`, allowExternalImages, 0)
      );
    } catch {
      return null;
    }
  }, [html, allowExternalImages]);

  return <div className="text-[10.5pt] leading-[1.65] text-[#111111]">{rendered}</div>;
}
