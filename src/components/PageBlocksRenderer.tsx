import { Fragment, useState, type ReactNode } from 'react';
import {
  ChevronDown,
  ChevronRight,
  ExternalLink,
  FileText,
  Globe,
  Paperclip,
} from 'lucide-react';
import type { PageBlock, PageSettings } from '../types/workspace';

export function isSafePageImageUrl(url: string | undefined): url is string {
  if (!url) return false;
  const trimmed = url.trim();
  if (/^https?:\/\//i.test(trimmed)) return true;
  return /^data:image\/(png|jpe?g|webp|gif);base64,[A-Za-z0-9+/=]+$/i.test(trimmed);
}

export function isSafeHttpUrl(url: string | undefined): url is string {
  if (!url) return false;
  const trimmed = url.trim();
  if (/^https?:\/\//i.test(trimmed)) return true;
  return (
    trimmed.startsWith('/api/public/shared/') ||
    trimmed.startsWith('/api/admin/workspace/files/')
  );
}

export interface EmbedInfo {
  provider: string;
  kind: 'iframe' | 'twitter' | 'map_shortlink';
  src?: string;
  tweetUrl?: string;
  openUrl?: string;
  defaultHeight?: number;
  aspectVideo?: boolean;
  isGoogleMaps?: boolean;
}

function escapeHtmlAttr(val: string): string {
  return val
    .replace(/&/g, '&amp;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;');
}

function decodeHtmlEntities(val: string): string {
  return val
    .replace(/&amp;/g, '&')
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>');
}

function extractIframeSrc(raw: string): string {
  const m = raw.match(/<iframe[^>]+src\s*=\s*["']([^"']+)["']/i);
  if (m) return decodeHtmlEntities(m[1].trim());
  const unquoted = raw.match(/<iframe[^>]+src\s*=\s*([^\s>]+)/i);
  return unquoted ? decodeHtmlEntities(unquoted[1].trim()) : raw.trim();
}

export function isGoogleMapsShortLink(raw: string | undefined): boolean {
  if (!raw) return false;
  try {
    const u = new URL(raw.trim());
    const h = u.hostname.toLowerCase();
    return (
      u.protocol === 'https:' &&
      (h === 'maps.app.goo.gl' || (h === 'goo.gl' && u.pathname.startsWith('/maps')))
    );
  } catch {
    return false;
  }
}

export function getSafeEmbedInfo(raw: string | undefined): EmbedInfo | null {
  if (!raw) return null;
  const candidate = extractIframeSrc(raw);
  if (!isSafeHttpUrl(candidate)) return null;
  try {
    const u = new URL(
      candidate,
      typeof window !== 'undefined' ? window.location.origin : 'https://example.com'
    );
    const host = u.hostname.toLowerCase();

    // YouTube (standard, shorts, youtu.be, embed)
    if (host.includes('youtube.com') || host.includes('youtube-nocookie.com')) {
      const v = u.searchParams.get('v');
      if (v && /^[a-zA-Z0-9_-]{6,20}$/.test(v)) {
        return {
          provider: 'YouTube',
          kind: 'iframe',
          src: `https://www.youtube-nocookie.com/embed/${v}`,
          aspectVideo: true,
        };
      }
      const shorts = u.pathname.match(/^\/shorts\/([a-zA-Z0-9_-]{6,20})/);
      if (shorts) {
        return {
          provider: 'YouTube Shorts',
          kind: 'iframe',
          src: `https://www.youtube-nocookie.com/embed/${shorts[1]}`,
          defaultHeight: 540,
        };
      }
      if (u.pathname.startsWith('/embed/')) {
        return { provider: 'YouTube', kind: 'iframe', src: u.toString(), aspectVideo: true };
      }
    }
    if (host === 'youtu.be') {
      const id = u.pathname.slice(1).split('/')[0];
      if (id && /^[a-zA-Z0-9_-]{6,20}$/.test(id)) {
        return {
          provider: 'YouTube',
          kind: 'iframe',
          src: `https://www.youtube-nocookie.com/embed/${id}`,
          aspectVideo: true,
        };
      }
    }

    // Vimeo
    if (host.includes('vimeo.com')) {
      const id = u.pathname.split('/').filter(Boolean).pop();
      if (id && /^\d+$/.test(id)) {
        return {
          provider: 'Vimeo',
          kind: 'iframe',
          src: `https://player.vimeo.com/video/${id}`,
          aspectVideo: true,
        };
      }
    }

    // X / Twitter
    if (host === 'x.com' || host === 'twitter.com' || host === 'www.twitter.com' || host === 'www.x.com') {
      const tw = u.pathname.match(/^\/([^/]+)\/status\/(\d+)/);
      if (tw) {
        return {
          provider: 'X (Twitter)',
          kind: 'twitter',
          tweetUrl: `https://twitter.com/${tw[1]}/status/${tw[2]}`,
          defaultHeight: 460,
        };
      }
    }

    // Instagram
    if (host.includes('instagram.com')) {
      const ig = u.pathname.match(/^\/(p|reel|tv)\/([a-zA-Z0-9_-]+)/);
      if (ig) {
        return {
          provider: 'Instagram',
          kind: 'iframe',
          src: `https://www.instagram.com/${ig[1]}/${ig[2]}/embed`,
          defaultHeight: 540,
        };
      }
    }

    // TikTok
    if (host.includes('tiktok.com')) {
      const tt = u.pathname.match(/\/video\/(\d+)/);
      if (tt) {
        return {
          provider: 'TikTok',
          kind: 'iframe',
          src: `https://www.tiktok.com/embed/v2/${tt[1]}`,
          defaultHeight: 580,
        };
      }
    }

    // Spotify
    if (host === 'open.spotify.com') {
      const sp = u.pathname.match(/^\/(track|album|playlist|episode|show)\/([a-zA-Z0-9]+)/);
      if (sp) {
        return {
          provider: 'Spotify',
          kind: 'iframe',
          src: `https://open.spotify.com/embed/${sp[1]}/${sp[2]}`,
          defaultHeight: sp[1] === 'track' || sp[1] === 'episode' ? 160 : 380,
        };
      }
    }

    // Google Maps short links (maps.app.goo.gl / goo.gl/maps)
    if (host === 'maps.app.goo.gl' || (host === 'goo.gl' && u.pathname.startsWith('/maps'))) {
      return {
        provider: 'Google マップ（短縮リンク）',
        kind: 'map_shortlink',
        openUrl: u.toString(),
        defaultHeight: 400,
        isGoogleMaps: true,
      };
    }

    // Google Maps (all country domains, embed URLs, place URLs, search URLs, coords, output=embed)
    const isGoogleHost = /^((www|maps)\.)?google\.(com|co\.jp|[a-z]{2,3}|com?\.[a-z]{2})$/.test(host);
    const isMapsPath =
      host.startsWith('maps.google.') ||
      u.pathname === '/maps' ||
      u.pathname.startsWith('/maps/');
    if (isGoogleHost && isMapsPath) {
      // Official embed URL or already output=embed
      if (u.pathname.startsWith('/maps/embed') || u.searchParams.get('output') === 'embed') {
        const cleanOpen = u.pathname.startsWith('/maps/embed')
          ? undefined
          : (() => {
              const c = new URL(u.toString());
              c.searchParams.delete('output');
              return c.toString();
            })();
        return {
          provider: 'Google マップ',
          kind: 'iframe',
          src: u.toString(),
          openUrl: cleanOpen,
          defaultHeight: 400,
          isGoogleMaps: true,
        };
      }

      // Extract zoom if present (@lat,lng,15z)
      const atMatch = u.pathname.match(/@(-?\d+(?:\.\d+)?),(-?\d+(?:\.\d+)?)(?:,(\d+(?:\.\d+)?)z)?/);
      const zoom = atMatch?.[3] ? String(Math.min(20, Math.max(3, Math.round(Number(atMatch[3]))))) : '15';

      // Extract query from place / search / dir / ?q= / ?query= / coords
      let query = '';
      const qParam = u.searchParams.get('q') || u.searchParams.get('query') || u.searchParams.get('ll');
      if (qParam) {
        query = qParam.trim();
      } else if (u.pathname.startsWith('/maps/place/')) {
        const rest = u.pathname.slice('/maps/place/'.length).split('/')[0] || '';
        if (rest) {
          query = decodeURIComponent(rest.replace(/\+/g, ' ')).trim();
        }
      } else if (u.pathname.startsWith('/maps/search/')) {
        const rest = u.pathname.slice('/maps/search/'.length).split('/')[0] || '';
        if (rest) {
          query = decodeURIComponent(rest.replace(/\+/g, ' ')).trim();
        }
      } else if (u.pathname.startsWith('/maps/dir/')) {
        const parts = u.pathname
          .slice('/maps/dir/'.length)
          .split('/')
          .filter((seg) => seg && !seg.startsWith('@') && seg !== 'data=' && !seg.startsWith('data='));
        if (parts.length > 0) {
          query = decodeURIComponent(parts[parts.length - 1].replace(/\+/g, ' ')).trim();
        }
      }
      if (!query && atMatch) {
        query = `${atMatch[1]},${atMatch[2]}`;
      }

      if (query) {
        const embedParams = new URLSearchParams({
          q: query,
          z: zoom,
          hl: 'ja',
          output: 'embed',
        });
        return {
          provider: 'Google マップ',
          kind: 'iframe',
          src: `https://maps.google.com/maps?${embedParams.toString()}`,
          openUrl: u.toString(),
          defaultHeight: 400,
          isGoogleMaps: true,
        };
      }
    }

    // Google Docs / Sheets / Slides / Forms
    if (host === 'docs.google.com') {
      return { provider: 'Google ドキュメント', kind: 'iframe', src: u.toString(), defaultHeight: 480 };
    }

    // If user pasted an actual <iframe src="..."> tag, treat as generic safe HTTPS embed
    if (/<iframe/i.test(raw) && /^https:\/\//i.test(candidate)) {
      return { provider: host, kind: 'iframe', src: candidate, defaultHeight: 400 };
    }

    return null;
  } catch {
    return null;
  }
}

export function getSafeEmbedUrl(raw: string | undefined): string | null {
  const info = getSafeEmbedInfo(raw);
  return info?.kind === 'iframe' ? info.src || null : null;
}

function buildSandboxedHtmlDoc(rawHtml: string): string {
  const content = rawHtml || '';
  if (/<!doctype\s+html/i.test(content) || /<html[\s>]/i.test(content)) {
    return content;
  }
  return `<!DOCTYPE html><html lang="ja"><head><meta charset="utf-8" /><meta name="viewport" content="width=device-width,initial-scale=1" /><style>html,body{margin:0;padding:8px;font-family:-apple-system,BlinkMacSystemFont,"Noto Sans JP",sans-serif;color:#111;background:#fff;box-sizing:border-box;}*,*::before,*::after{box-sizing:inherit;}img,video,iframe{max-width:100%;}</style></head><body>${content}</body></html>`;
}

function buildTwitterEmbedDoc(tweetUrl: string): string {
  const safeUrl = escapeHtmlAttr(tweetUrl);
  return `<!DOCTYPE html><html lang="ja"><head><meta charset="utf-8" /><meta name="viewport" content="width=device-width,initial-scale=1" /><style>body{margin:0;padding:8px;display:flex;justify-content:center;font-family:sans-serif;background:#fff;}</style></head><body><blockquote class="twitter-tweet" data-lang="ja"><a href="${safeUrl}">${safeUrl}</a></blockquote><script async src="https://platform.twitter.com/widgets.js" charset="utf-8"></script></body></html>`;
}

function formatBytesShort(bytes: number | undefined): string {
  if (!bytes || bytes <= 0) return '';
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

/**
 * Safe inline markdown-like rich text renderer (NO dangerouslySetInnerHTML).
 * Supports: **bold**, *italic*, ~~strike~~, `code`, [label](https://... | /api/... | #...)
 */
export function renderRichInline(text: string): ReactNode {
  if (!text) return null;
  const pattern = /(\*\*[^*]+\*\*|~~[^~]+~~|`[^`]+`|\*[^*\n]+\*|\[[^\]]+\]\((?:https?:\/\/|\/api\/public\/shared\/|\/api\/admin\/workspace\/files\/|#)[^)\s]+\))/g;
  const parts: ReactNode[] = [];
  let lastIndex = 0;
  let match: RegExpExecArray | null;
  let key = 0;

  while ((match = pattern.exec(text)) !== null) {
    if (match.index > lastIndex) {
      parts.push(text.slice(lastIndex, match.index));
    }
    const token = match[0];
    if (token.startsWith('**') && token.endsWith('**')) {
      parts.push(
        <strong key={key++} className="font-bold text-[#111111]">
          {token.slice(2, -2)}
        </strong>
      );
    } else if (token.startsWith('~~') && token.endsWith('~~')) {
      parts.push(
        <del key={key++} className="line-through text-[#666666]">
          {token.slice(2, -2)}
        </del>
      );
    } else if (token.startsWith('`') && token.endsWith('`')) {
      parts.push(
        <code
          key={key++}
          className="px-1.5 py-0.5 mx-0.5 rounded-[2px] bg-[#F1F3F2] border border-[#DCE3DF] text-[0.9em] font-mono text-[#B02A2A]"
        >
          {token.slice(1, -1)}
        </code>
      );
    } else if (token.startsWith('*') && token.endsWith('*')) {
      parts.push(
        <em key={key++} className="italic">
          {token.slice(1, -1)}
        </em>
      );
    } else if (token.startsWith('[')) {
      const m = token.match(/^\[([^\]]+)\]\(((?:https?:\/\/|\/api\/public\/shared\/|\/api\/admin\/workspace\/files\/|#)[^)\s]+)\)$/);
      if (m) {
        const isAnchor = m[2].startsWith('#');
        parts.push(
          <a
            key={key++}
            href={m[2]}
            target={isAnchor ? undefined : '_blank'}
            rel={isAnchor ? undefined : 'noopener noreferrer'}
            className="text-[var(--brand)] underline underline-offset-2 hover:opacity-80"
          >
            {m[1]}
          </a>
        );
      } else {
        parts.push(token);
      }
    } else {
      parts.push(token);
    }
    lastIndex = match.index + token.length;
  }

  if (lastIndex < text.length) {
    parts.push(text.slice(lastIndex));
  }
  return parts.map((p, i) => <Fragment key={i}>{p}</Fragment>);
}

interface PageBlocksRendererProps {
  title: string;
  icon?: string;
  coverColor?: string;
  coverImage?: string;
  coverPosition?: number;
  settings?: Partial<PageSettings>;
  blocks: PageBlock[];
  updatedAt?: string;
  interactiveTodos?: boolean;
  onToggleTodo?: (blockId: string, checked: boolean) => void;
  subPages?: Array<{ id: string; title: string; icon?: string; onClick: () => void }>;
}

function ToggleBlockView({ block }: { block: PageBlock }) {
  const [open, setOpen] = useState(Boolean(block.open));
  return (
    <div className="my-1.5 rounded-[3px] border border-[#E5E9E7] bg-[#FBFDFC]">
      <button
        type="button"
        onClick={() => setOpen((v) => !v)}
        className="w-full px-3 py-2 flex items-center gap-2 text-left font-semibold text-[#111111] hover:bg-[#F2F6F4] cursor-pointer"
      >
        {open ? (
          <ChevronDown className="w-4 h-4 text-[#555555] shrink-0" />
        ) : (
          <ChevronRight className="w-4 h-4 text-[#555555] shrink-0" />
        )}
        <span className="flex-1 min-w-0 break-words">{renderRichInline(block.text || 'トグル項目')}</span>
      </button>
      {open && block.body && (
        <div className="px-9 pb-3 pt-1 text-[0.95em] text-[#333333] whitespace-pre-wrap break-words leading-[1.7] border-t border-[#ECEFED]">
          {renderRichInline(block.body)}
        </div>
      )}
    </div>
  );
}

export function PageBlocksRenderer({
  title,
  icon = '',
  coverColor = '',
  coverImage = '',
  coverPosition = 50,
  settings,
  blocks,
  updatedAt,
  interactiveTodos = false,
  onToggleTodo,
  subPages = [],
}: PageBlocksRendererProps) {
  const font = settings?.font || 'sans';
  const width = settings?.width || 'standard';
  const smallText = Boolean(settings?.smallText);

  const fontCls =
    font === 'serif'
      ? 'font-serif'
      : font === 'mono'
        ? 'font-mono'
        : '';

  const containerWidthCls =
    width === 'full'
      ? 'max-w-none'
      : width === 'wide'
        ? 'max-w-[1080px]'
        : 'max-w-[780px]';

  const hasCoverImg = isSafePageImageUrl(coverImage);
  const hasCoverColor = Boolean(coverColor && !hasCoverImg);
  const hasAnyCover = hasCoverImg || hasCoverColor;

  const headings = blocks.filter(
    (b) => (b.type === 'h1' || b.type === 'h2' || b.type === 'h3') && b.text.trim()
  );

  let numberedCounter = 0;

  return (
    <article className={`bg-white text-[#1A1A1A] ${fontCls}`}>
      {/* Header / Cover Banner */}
      {hasCoverImg && (
        <div className="w-full h-48 sm:h-64 md:h-72 bg-[#E9EEEC] overflow-hidden border-b border-[#E5E9E7]">
          <img
            src={coverImage}
            alt=""
            className="w-full h-full object-cover select-none"
            style={{ objectPosition: `center ${Math.max(0, Math.min(100, coverPosition))}%` }}
          />
        </div>
      )}
      {hasCoverColor && (
        <div
          className="w-full h-28 sm:h-36 md:h-44 border-b border-[#E5E9E7]"
          style={{ background: coverColor }}
          aria-hidden="true"
        />
      )}

      <div className={`${containerWidthCls} mx-auto px-5 sm:px-10 pb-14 ${hasAnyCover ? 'pt-0' : 'pt-8 sm:pt-12'} space-y-5`}>
        {/* Icon & Title */}
        <header className="space-y-2">
          {icon && (
            <div
              className={`inline-flex items-center justify-center rounded-[4px] select-none ${
                hasAnyCover
                  ? '-mt-9 sm:-mt-11 w-[72px] h-[72px] sm:w-[84px] sm:h-[84px] text-[42px] sm:text-[48px] bg-white border border-[#E5E9E7] shadow-sm'
                  : 'text-[44px] leading-none pt-1'
              }`}
              aria-hidden="true"
            >
              {icon}
            </div>
          )}
          <h1
            className={`font-bold leading-tight tracking-tight text-[#111111] break-words ${
              hasAnyCover && !icon ? 'pt-7 sm:pt-9' : 'pt-2'
            } ${smallText ? 'text-[24px] sm:text-[30px]' : 'text-[28px] sm:text-[38px]'}`}
          >
            {title || '無題のページ'}
          </h1>
          {updatedAt && (
            <p className="text-[11.5px] text-[#777777] tabular-nums">
              最終更新: {new Date(updatedAt).toLocaleString('ja-JP')}
            </p>
          )}
        </header>

        {/* Body Blocks */}
        <div className={`space-y-2.5 leading-[1.78] ${smallText ? 'text-[13.5px]' : 'text-[15.5px]'}`}>
          {blocks.map((block) => {
            if (block.type === 'numbered') numberedCounter += 1;
            else numberedCounter = 0;

            if (block.type === 'h1') {
              return (
                <h2
                  key={block.id}
                  id={`page-h-${block.id}`}
                  className="text-[1.45em] font-bold text-[#111111] pt-6 pb-1 border-b border-[#ECEFED] leading-snug break-words scroll-mt-16"
                >
                  {renderRichInline(block.text)}
                </h2>
              );
            }
            if (block.type === 'h2') {
              return (
                <h3
                  key={block.id}
                  id={`page-h-${block.id}`}
                  className="text-[1.25em] font-bold text-[#111111] pt-4 pb-0.5 leading-snug break-words scroll-mt-16"
                >
                  {renderRichInline(block.text)}
                </h3>
              );
            }
            if (block.type === 'h3') {
              return (
                <h4
                  key={block.id}
                  id={`page-h-${block.id}`}
                  className="text-[1.08em] font-bold text-[#222222] pt-3 leading-snug break-words scroll-mt-16"
                >
                  {renderRichInline(block.text)}
                </h4>
              );
            }
            if (block.type === 'toc') {
              return (
                <nav
                  key={block.id}
                  aria-label="目次"
                  className="my-3 p-4 rounded-[3px] bg-[#F7FAF8] border border-[#DCE3DF] space-y-1.5"
                >
                  <div className="text-[12px] font-bold text-[#444444] pb-1 border-b border-[#E5E9E7]">
                    目次
                  </div>
                  {headings.length === 0 ? (
                    <div className="text-[12px] text-[#777777]">見出しがありません</div>
                  ) : (
                    <ul className="space-y-1">
                      {headings.map((h) => (
                        <li
                          key={h.id}
                          style={{ paddingLeft: h.type === 'h1' ? '0px' : h.type === 'h2' ? '14px' : '28px' }}
                        >
                          <a
                            href={`#page-h-${h.id}`}
                            className="text-[13px] text-[var(--brand)] hover:underline break-words"
                          >
                            {h.text}
                          </a>
                        </li>
                      ))}
                    </ul>
                  )}
                </nav>
              );
            }
            if (block.type === 'bullet') {
              return (
                <div key={block.id} className="flex items-start gap-2.5 pl-1.5">
                  <span className="mt-[0.72em] w-1.5 h-1.5 rounded-full bg-[#333333] shrink-0" />
                  <p className="flex-1 min-w-0 whitespace-pre-wrap break-words">
                    {renderRichInline(block.text)}
                  </p>
                </div>
              );
            }
            if (block.type === 'numbered') {
              return (
                <div key={block.id} className="flex items-start gap-2 pl-1">
                  <span className="min-w-[1.4em] text-right font-semibold text-[#444444] tabular-nums shrink-0">
                    {numberedCounter}.
                  </span>
                  <p className="flex-1 min-w-0 whitespace-pre-wrap break-words">
                    {renderRichInline(block.text)}
                  </p>
                </div>
              );
            }
            if (block.type === 'todo') {
              return (
                <label
                  key={block.id}
                  className={`flex items-start gap-2.5 pl-1 ${interactiveTodos ? 'cursor-pointer' : ''}`}
                >
                  <input
                    type="checkbox"
                    checked={Boolean(block.checked)}
                    disabled={!interactiveTodos}
                    onChange={(e) => onToggleTodo?.(block.id, e.target.checked)}
                    className="mt-1.5 w-4 h-4 accent-[var(--brand)] shrink-0"
                  />
                  <span
                    className={`flex-1 min-w-0 whitespace-pre-wrap break-words ${
                      block.checked ? 'line-through text-[#888888]' : ''
                    }`}
                  >
                    {renderRichInline(block.text)}
                  </span>
                </label>
              );
            }
            if (block.type === 'toggle') {
              return <ToggleBlockView key={block.id} block={block} />;
            }
            if (block.type === 'quote') {
              return (
                <blockquote
                  key={block.id}
                  className="border-l-[3px] border-[#111111] pl-4 py-1 text-[#333333] whitespace-pre-wrap break-words my-2.5"
                >
                  {renderRichInline(block.text)}
                </blockquote>
              );
            }
            if (block.type === 'callout') {
              return (
                <div
                  key={block.id}
                  className="rounded-[3px] bg-[#F4F7F5] border border-[#D4DFD9] px-4 py-3 text-[0.94em] text-[#222222] whitespace-pre-wrap break-words my-2.5"
                >
                  {renderRichInline(block.text)}
                </div>
              );
            }
            if (block.type === 'code') {
              return (
                <pre
                  key={block.id}
                  className="rounded-[3px] bg-[#F4F5F6] border border-[#DCDFE1] px-4 py-3 text-[13px] font-mono overflow-x-auto whitespace-pre-wrap break-words text-[#111111] my-2.5"
                >
                  {block.text}
                </pre>
              );
            }
            if (block.type === 'divider') {
              return <hr key={block.id} className="border-0 border-t border-[#DCE3DF] my-5" />;
            }
            if (block.type === 'columns2') {
              return (
                <div key={block.id} className="grid grid-cols-1 sm:grid-cols-2 gap-4 my-3">
                  <div className="p-3.5 rounded-[3px] border border-[#ECEFED] bg-[#FBFDFC] whitespace-pre-wrap break-words">
                    {renderRichInline(block.text)}
                  </div>
                  <div className="p-3.5 rounded-[3px] border border-[#ECEFED] bg-[#FBFDFC] whitespace-pre-wrap break-words">
                    {renderRichInline(block.rightText || '')}
                  </div>
                </div>
              );
            }
            if (block.type === 'table') {
              const rows = block.rows || [];
              if (rows.length === 0) return null;
              return (
                <div key={block.id} className="my-3 overflow-x-auto border border-[#C4D0CA] rounded-[3px]">
                  <table className="w-full border-collapse text-[0.9em] min-w-[360px]">
                    <thead>
                      <tr className="bg-[#F2F6F4] border-b border-[#C4D0CA]">
                        {rows[0].map((cell, ci) => (
                          <th
                            key={ci}
                            className="py-2 px-3 text-left font-bold text-[#111111] border-r last:border-r-0 border-[#DCE3DF]"
                          >
                            {renderRichInline(cell)}
                          </th>
                        ))}
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-[#DCE3DF]">
                      {rows.slice(1).map((row, ri) => (
                        <tr key={ri}>
                          {row.map((cell, ci) => (
                            <td
                              key={ci}
                              className="py-2 px-3 text-[#222222] border-r last:border-r-0 border-[#ECEFED] break-words"
                            >
                              {renderRichInline(cell)}
                            </td>
                          ))}
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              );
            }
            if (block.type === 'image') {
              if (!isSafePageImageUrl(block.url)) return null;
              return (
                <figure key={block.id} className="my-4 space-y-1.5">
                  <img
                    src={block.url}
                    alt={block.text || ''}
                    className="max-w-full rounded-[3px] border border-[#E5E9E7] block mx-auto"
                  />
                  {block.text && (
                    <figcaption className="text-center text-[12px] text-[#666666]">
                      {block.text}
                    </figcaption>
                  )}
                </figure>
              );
            }
            if (block.type === 'bookmark') {
              const safe = isSafeHttpUrl(block.url);
              if (!safe && !block.text) return null;
              const inner = (
                <div className="p-3.5 rounded-[3px] border border-[#C4D0CA] hover:border-[var(--brand)] bg-white hover:bg-[#F7FAF8] flex items-center justify-between gap-3 transition-colors">
                  <div className="min-w-0 space-y-0.5">
                    <div className="text-[14px] font-bold text-[#111111] truncate flex items-center gap-1.5">
                      <Globe className="w-4 h-4 text-[var(--brand)] shrink-0" />
                      {block.text || block.url}
                    </div>
                    {block.description && (
                      <div className="text-[12px] text-[#555555] line-clamp-2">{block.description}</div>
                    )}
                    {block.url && (
                      <div className="text-[11px] text-[#888888] truncate">{block.url}</div>
                    )}
                  </div>
                  <ExternalLink className="w-4 h-4 text-[#888888] shrink-0" />
                </div>
              );
              return safe ? (
                <a
                  key={block.id}
                  href={block.url}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="block my-2.5"
                >
                  {inner}
                </a>
              ) : (
                <div key={block.id} className="my-2.5">{inner}</div>
              );
            }
            if (block.type === 'file') {
              const safe = isSafeHttpUrl(block.url);
              if (!safe && !block.text) return null;
              const mime = (block.fileMime || '').toLowerCase();
              const lowerUrl = (block.url || '').toLowerCase();
              const lowerName = (block.text || '').toLowerCase();
              const isPdf = mime.includes('pdf') || lowerUrl.endsWith('.pdf') || lowerName.endsWith('.pdf');
              const isImg = mime.startsWith('image/') || /\.(png|jpe?g|webp|gif)(\?|$)/.test(lowerUrl);
              const isAudio = mime.startsWith('audio/') || /\.(mp3|wav|m4a|ogg)(\?|$)/.test(lowerUrl);
              const isVideo = mime.startsWith('video/') || /\.(mp4|webm|mov)(\?|$)/.test(lowerUrl);
              const sizeStr = formatBytesShort(block.fileSize);
              const embedHeight = block.height || 460;

              return (
                <div key={block.id} className="my-3 rounded-[3px] border border-[#C4D0CA] bg-[#FBFDFC] overflow-hidden">
                  <div className="px-3 py-2.5 flex items-center justify-between gap-3">
                    <div className="flex items-center gap-2.5 min-w-0">
                      <Paperclip className="w-4 h-4 text-[var(--brand)] shrink-0" />
                      <div className="min-w-0">
                        <div className="text-[13.5px] font-bold text-[#111111] truncate">
                          {block.text || block.url}
                        </div>
                        {sizeStr && (
                          <div className="text-[11px] text-[#666666] tabular-nums">{sizeStr}</div>
                        )}
                      </div>
                    </div>
                    {safe && (
                      <a
                        href={block.url}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="h-7 px-2.5 rounded-[3px] border border-[#C4D0CA] bg-white hover:bg-[#F2F6F4] text-[11.5px] font-semibold text-[#222222] inline-flex items-center gap-1 shrink-0"
                      >
                        開く
                        <ExternalLink className="w-3 h-3" />
                      </a>
                    )}
                  </div>
                  {safe && isPdf && (
                    <iframe
                      src={block.url}
                      title={block.text || 'PDFプレビュー'}
                      style={{ height: `${embedHeight}px` }}
                      className="w-full border-t border-[#DCE3DF] bg-white block"
                    />
                  )}
                  {safe && isImg && (
                    <div className="border-t border-[#DCE3DF] bg-white p-3">
                      <img src={block.url} alt={block.text || ''} className="max-w-full rounded-[2px] mx-auto block" />
                    </div>
                  )}
                  {safe && isVideo && (
                    <div className="border-t border-[#DCE3DF] bg-black">
                      <video src={block.url} controls className="w-full max-h-[520px] block" />
                    </div>
                  )}
                  {safe && isAudio && (
                    <div className="border-t border-[#DCE3DF] bg-white px-3 py-2.5">
                      <audio src={block.url} controls className="w-full" />
                    </div>
                  )}
                </div>
              );
            }
            if (block.type === 'html') {
              const rawHtml = block.body || '';
              if (!rawHtml.trim()) return null;
              const h = block.height || 320;
              return (
                <div key={block.id} className="my-3 space-y-1">
                  <div className="w-full rounded-[3px] border border-[#DCE3DF] bg-white overflow-hidden">
                    <iframe
                      title={block.text || '埋め込みHTML'}
                      sandbox="allow-scripts"
                      srcDoc={buildSandboxedHtmlDoc(rawHtml)}
                      style={{ height: `${h}px` }}
                      className="w-full border-0 block"
                    />
                  </div>
                  {block.text && (
                    <div className="text-center text-[11.5px] text-[#666666]">{block.text}</div>
                  )}
                </div>
              );
            }
            if (block.type === 'embed') {
              const info = getSafeEmbedInfo(block.url);
              if (info?.kind === 'twitter' && info.tweetUrl) {
                const h = block.height || info.defaultHeight || 460;
                return (
                  <div key={block.id} className="my-4 space-y-1.5">
                    <div className="w-full max-w-[560px] mx-auto rounded-[3px] border border-[#DCE3DF] bg-white overflow-hidden">
                      <iframe
                        title={block.text || 'X投稿の埋め込み'}
                        sandbox="allow-scripts allow-popups allow-popups-to-escape-sandbox"
                        srcDoc={buildTwitterEmbedDoc(info.tweetUrl)}
                        style={{ height: `${h}px` }}
                        className="w-full border-0 block"
                      />
                    </div>
                    <div className="text-center">
                      <a
                        href={info.tweetUrl}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="text-[11.5px] text-[var(--brand)] hover:underline inline-flex items-center gap-1"
                      >
                        {block.text || 'X (Twitter) で元の投稿を開く'}
                        <ExternalLink className="w-3 h-3" />
                      </a>
                    </div>
                  </div>
                );
              }
              if (info?.kind === 'iframe' && info.src) {
                const h = block.height || info.defaultHeight || 400;
                return (
                  <div key={block.id} className="my-4 space-y-1.5">
                    <div
                      className={`w-full rounded-[3px] overflow-hidden border border-[#C4D0CA] ${
                        info.isGoogleMaps ? 'bg-white' : 'bg-[#111111]'
                      } ${info.aspectVideo && !block.height ? 'aspect-video' : ''}`}
                    >
                      {info.isGoogleMaps ? (
                        <iframe
                          src={info.src}
                          title={block.text || 'Google マップ'}
                          allowFullScreen
                          loading="lazy"
                          referrerPolicy="no-referrer-when-downgrade"
                          style={{ height: `${h}px` }}
                          className="w-full border-0 bg-white block"
                        />
                      ) : (
                        <iframe
                          src={info.src}
                          title={block.text || `${info.provider} 埋め込み`}
                          sandbox="allow-scripts allow-same-origin allow-presentation allow-popups"
                          allowFullScreen
                          loading="lazy"
                          style={!info.aspectVideo || block.height ? { height: `${h}px` } : undefined}
                          className="w-full h-full border-0 bg-white block"
                        />
                      )}
                    </div>
                    {(block.text || (info.isGoogleMaps && info.openUrl)) && (
                      <div className="flex flex-wrap items-center justify-center gap-3 text-[12px] text-[#666666]">
                        {block.text && <span>{block.text}</span>}
                        {info.isGoogleMaps && info.openUrl && isSafeHttpUrl(info.openUrl) && (
                          <a
                            href={info.openUrl}
                            target="_blank"
                            rel="noopener noreferrer"
                            className="text-[var(--brand)] hover:underline inline-flex items-center gap-1"
                          >
                            Google マップで開く
                            <ExternalLink className="w-3 h-3" />
                          </a>
                        )}
                      </div>
                    )}
                  </div>
                );
              }
              if (!isSafeHttpUrl(block.url)) return null;
              return (
                <a
                  key={block.id}
                  href={block.url}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="my-2.5 p-3 rounded-[3px] border border-[#C4D0CA] hover:border-[var(--brand)] flex items-center justify-between gap-2 text-[13.5px] text-[var(--brand)] font-semibold"
                >
                  <span className="truncate">{block.text || block.url}</span>
                  <ExternalLink className="w-4 h-4 shrink-0" />
                </a>
              );
            }
            if (block.type === 'button') {
              const safe = isSafeHttpUrl(block.url);
              const alignCls =
                block.align === 'center'
                  ? 'justify-center'
                  : block.align === 'right'
                    ? 'justify-end'
                    : 'justify-start';
              const btnCls =
                block.variant === 'outline'
                  ? 'border border-[var(--brand)] text-[var(--brand)] bg-white hover:bg-[var(--brand-tint)]'
                  : 'bg-[var(--brand)] hover:bg-[var(--brand-dark)] text-white';
              return (
                <div key={block.id} className={`flex ${alignCls} my-3`}>
                  {safe ? (
                    <a
                      href={block.url}
                      target="_blank"
                      rel="noopener noreferrer"
                      className={`h-10 px-5 rounded-[3px] text-[13.5px] font-bold inline-flex items-center gap-1.5 transition-colors ${btnCls}`}
                    >
                      {block.text || '詳しく見る'}
                      <ExternalLink className="w-3.5 h-3.5" />
                    </a>
                  ) : (
                    <span
                      className={`h-10 px-5 rounded-[3px] text-[13.5px] font-bold inline-flex items-center opacity-70 ${btnCls}`}
                    >
                      {block.text || 'ボタン'}
                    </span>
                  )}
                </div>
              );
            }
            if (!block.text) {
              return <div key={block.id} className="h-3" aria-hidden="true" />;
            }
            return (
              <p key={block.id} className="whitespace-pre-wrap break-words text-[#222222]">
                {renderRichInline(block.text)}
              </p>
            );
          })}
        </div>

        {/* Sub-pages quick links */}
        {subPages.length > 0 && (
          <section className="pt-6 border-t border-[#E5E9E7] space-y-2 no-print">
            <div className="text-[11.5px] font-bold text-[#777777]">サブページ</div>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
              {subPages.map((sp) => (
                <button
                  key={sp.id}
                  type="button"
                  onClick={sp.onClick}
                  className="px-3 py-2 rounded-[3px] border border-[#DCE3DF] hover:border-[var(--brand)] bg-[#FBFDFC] hover:bg-[#F2F6F4] flex items-center gap-2 text-left text-[13px] font-semibold text-[#111111] cursor-pointer"
                >
                  {sp.icon ? (
                    <span className="text-[15px]">{sp.icon}</span>
                  ) : (
                    <FileText className="w-4 h-4 text-[var(--brand)] shrink-0" />
                  )}
                  <span className="truncate">{sp.title || '無題のページ'}</span>
                </button>
              ))}
            </div>
          </section>
        )}
      </div>
    </article>
  );
}
