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
  return trimmed.startsWith('/api/public/shared/');
}

export function getSafeEmbedUrl(raw: string | undefined): string | null {
  if (!raw || !isSafeHttpUrl(raw)) return null;
  try {
    const u = new URL(raw, typeof window !== 'undefined' ? window.location.origin : 'https://example.com');
    const host = u.hostname.toLowerCase();
    // YouTube
    if (host.includes('youtube.com')) {
      const v = u.searchParams.get('v');
      if (v && /^[a-zA-Z0-9_-]{6,20}$/.test(v)) return `https://www.youtube-nocookie.com/embed/${v}`;
      if (u.pathname.startsWith('/embed/')) return u.toString();
    }
    if (host === 'youtu.be') {
      const id = u.pathname.slice(1).split('/')[0];
      if (id && /^[a-zA-Z0-9_-]{6,20}$/.test(id)) return `https://www.youtube-nocookie.com/embed/${id}`;
    }
    // Vimeo
    if (host.includes('vimeo.com')) {
      const id = u.pathname.split('/').filter(Boolean).pop();
      if (id && /^\d+$/.test(id)) return `https://player.vimeo.com/video/${id}`;
    }
    // Google Maps embed
    if (host.includes('google.com') && u.pathname.startsWith('/maps/embed')) {
      return u.toString();
    }
    return null;
  } catch {
    return null;
  }
}

/**
 * Safe inline markdown-like rich text renderer (NO dangerouslySetInnerHTML).
 * Supports: **bold**, *italic*, ~~strike~~, `code`, [label](https://...)
 */
export function renderRichInline(text: string): ReactNode {
  if (!text) return null;
  const pattern = /(\*\*[^*]+\*\*|~~[^~]+~~|`[^`]+`|\*[^*\n]+\*|\[[^\]]+\]\(https?:\/\/[^)\s]+\))/g;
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
      const m = token.match(/^\[([^\]]+)\]\((https?:\/\/[^)\s]+)\)$/);
      if (m) {
        parts.push(
          <a
            key={key++}
            href={m[2]}
            target="_blank"
            rel="noopener noreferrer"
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
              const inner = (
                <div className="p-3 rounded-[3px] border border-[#C4D0CA] hover:border-[var(--brand)] bg-[#FBFDFC] flex items-center justify-between gap-3">
                  <div className="flex items-center gap-2.5 min-w-0">
                    <Paperclip className="w-4 h-4 text-[var(--brand)] shrink-0" />
                    <span className="text-[13.5px] font-bold text-[#111111] truncate">
                      {block.text || block.url}
                    </span>
                  </div>
                  <ExternalLink className="w-3.5 h-3.5 text-[#777777] shrink-0" />
                </div>
              );
              return safe ? (
                <a
                  key={block.id}
                  href={block.url}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="block my-2"
                >
                  {inner}
                </a>
              ) : (
                <div key={block.id} className="my-2">{inner}</div>
              );
            }
            if (block.type === 'embed') {
              const embedUrl = getSafeEmbedUrl(block.url);
              if (embedUrl) {
                return (
                  <div key={block.id} className="my-4 space-y-1.5">
                    <div className="aspect-video w-full rounded-[3px] overflow-hidden border border-[#C4D0CA] bg-[#111111]">
                      <iframe
                        src={embedUrl}
                        title={block.text || '埋め込みコンテンツ'}
                        sandbox="allow-scripts allow-same-origin allow-presentation"
                        allowFullScreen
                        className="w-full h-full border-0"
                      />
                    </div>
                    {block.text && (
                      <div className="text-center text-[12px] text-[#666666]">{block.text}</div>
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
