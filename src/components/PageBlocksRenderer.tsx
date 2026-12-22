import type { PageBlock } from '../types/workspace';

export function isSafePageImageUrl(url: string | undefined): url is string {
  if (!url) return false;
  const trimmed = url.trim();
  if (/^https?:\/\//i.test(trimmed)) return true;
  return /^data:image\/(png|jpe?g|webp|gif);base64,[A-Za-z0-9+/=]+$/i.test(trimmed);
}

interface PageBlocksRendererProps {
  title: string;
  coverColor?: string;
  blocks: PageBlock[];
  updatedAt?: string;
  interactiveTodos?: boolean;
  onToggleTodo?: (blockId: string, checked: boolean) => void;
}

export function PageBlocksRenderer({
  title,
  coverColor = '',
  blocks,
  updatedAt,
  interactiveTodos = false,
  onToggleTodo,
}: PageBlocksRendererProps) {
  let numberedCounter = 0;

  return (
    <article className="bg-white text-[#1A1A1A]">
      {coverColor && (
        <div
          className="h-24 sm:h-32 w-full border-b border-[#E5E9E7]"
          style={{ backgroundColor: coverColor }}
          aria-hidden="true"
        />
      )}
      <div className="max-w-[760px] mx-auto px-5 sm:px-10 py-8 sm:py-12 space-y-5">
        <header className="space-y-1.5">
          <h1 className="text-[26px] sm:text-[34px] font-bold leading-tight tracking-tight text-[#111111] break-words">
            {title || '無題のページ'}
          </h1>
          {updatedAt && (
            <p className="text-[11.5px] text-[#777777] tabular-nums">
              最終更新: {new Date(updatedAt).toLocaleString('ja-JP')}
            </p>
          )}
        </header>

        <div className="space-y-2.5 text-[15px] leading-[1.75]">
          {blocks.map((block) => {
            if (block.type === 'numbered') {
              numberedCounter += 1;
            } else {
              numberedCounter = 0;
            }

            if (block.type === 'h1') {
              return (
                <h2
                  key={block.id}
                  className="text-[22px] sm:text-[24px] font-bold text-[#111111] pt-5 pb-1 leading-snug break-words"
                >
                  {block.text}
                </h2>
              );
            }
            if (block.type === 'h2') {
              return (
                <h3
                  key={block.id}
                  className="text-[18.5px] sm:text-[20px] font-bold text-[#111111] pt-4 pb-0.5 leading-snug break-words"
                >
                  {block.text}
                </h3>
              );
            }
            if (block.type === 'h3') {
              return (
                <h4
                  key={block.id}
                  className="text-[16px] sm:text-[17px] font-bold text-[#222222] pt-3 leading-snug break-words"
                >
                  {block.text}
                </h4>
              );
            }
            if (block.type === 'bullet') {
              return (
                <div key={block.id} className="flex items-start gap-2.5 pl-1.5">
                  <span className="mt-[0.68em] w-1.5 h-1.5 rounded-full bg-[#333333] shrink-0" />
                  <p className="flex-1 min-w-0 whitespace-pre-wrap break-words">{block.text}</p>
                </div>
              );
            }
            if (block.type === 'numbered') {
              return (
                <div key={block.id} className="flex items-start gap-2 pl-1">
                  <span className="min-w-[1.3em] text-right font-semibold text-[#444444] tabular-nums shrink-0">
                    {numberedCounter}.
                  </span>
                  <p className="flex-1 min-w-0 whitespace-pre-wrap break-words">{block.text}</p>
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
                    {block.text}
                  </span>
                </label>
              );
            }
            if (block.type === 'quote') {
              return (
                <blockquote
                  key={block.id}
                  className="border-l-[3px] border-[#111111] pl-4 py-0.5 text-[#333333] whitespace-pre-wrap break-words my-2"
                >
                  {block.text}
                </blockquote>
              );
            }
            if (block.type === 'callout') {
              return (
                <div
                  key={block.id}
                  className="rounded-[3px] bg-[#F4F6F5] border border-[#DCE3DF] px-4 py-3 text-[14px] text-[#222222] whitespace-pre-wrap break-words my-2"
                >
                  {block.text}
                </div>
              );
            }
            if (block.type === 'code') {
              return (
                <pre
                  key={block.id}
                  className="rounded-[3px] bg-[#F4F5F6] border border-[#DCDFE1] px-4 py-3 text-[13px] font-mono overflow-x-auto whitespace-pre-wrap break-words text-[#111111] my-2"
                >
                  {block.text}
                </pre>
              );
            }
            if (block.type === 'divider') {
              return <hr key={block.id} className="border-0 border-t border-[#DCE3DF] my-4" />;
            }
            if (block.type === 'image') {
              if (!isSafePageImageUrl(block.url)) return null;
              return (
                <figure key={block.id} className="my-3 space-y-1.5">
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
            if (!block.text) {
              return <div key={block.id} className="h-3" aria-hidden="true" />;
            }
            return (
              <p key={block.id} className="whitespace-pre-wrap break-words text-[#222222]">
                {block.text}
              </p>
            );
          })}
        </div>
      </div>
    </article>
  );
}
