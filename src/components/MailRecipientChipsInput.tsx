import { useEffect, useMemo, useRef, useState } from 'react';
import { Check, X } from 'lucide-react';
import { getAvatarBg, getInitial } from './MailRichContent';

export interface RecipientSuggestionItem {
  name: string;
  email: string;
}

const SIMPLE_EMAIL_RE = /^[^\s@<>]+@[^\s@<>]+\.[^\s@<>]+$/;
const CHIP_DRAG_MIME = 'application/x-kikuform-recipient';

function parseTokens(value: string): string[] {
  return Array.from(
    new Set(
      value
        .split(/[,;\n、]+/)
        .map((s) => {
          const clean = s.trim();
          const m = clean.match(/<([^<>]+)>/);
          return (m ? m[1] : clean).trim();
        })
        .filter(Boolean)
    )
  );
}

interface MailRecipientChipsInputProps {
  id: string;
  label: string;
  value: string;
  onChange: (nextValue: string) => void;
  suggestions: RecipientSuggestionItem[];
  placeholder?: string;
  rightSlot?: React.ReactNode;
  onReceiveDroppedChip?: (email: string, fromId: string) => void;
}

export function MailRecipientChipsInput({
  id,
  label,
  value,
  onChange,
  suggestions,
  placeholder = 'メールアドレスを入力してEnter',
  rightSlot,
  onReceiveDroppedChip,
}: MailRecipientChipsInputProps) {
  const [draft, setDraft] = useState('');
  const [focused, setFocused] = useState(false);
  const [activeIdx, setActiveIdx] = useState(-1);
  const [copiedEmail, setCopiedEmail] = useState<string | null>(null);
  const [dragOverField, setDragOverField] = useState(false);
  const inputRef = useRef<HTMLInputElement | null>(null);

  const tokens = useMemo(() => parseTokens(value), [value]);

  const nameByEmail = useMemo(() => {
    const map = new Map<string, string>();
    for (const s of suggestions) {
      if (s.name) map.set(s.email.toLowerCase(), s.name);
    }
    return map;
  }, [suggestions]);

  const filteredSuggestions = useMemo(() => {
    const q = draft.trim().toLowerCase();
    const existingLower = new Set(tokens.map((t) => t.toLowerCase()));
    return suggestions
      .filter((s) => !existingLower.has(s.email.toLowerCase()))
      .filter(
        (s) =>
          !q ||
          s.email.toLowerCase().includes(q) ||
          (s.name && s.name.toLowerCase().includes(q))
      )
      .slice(0, 6);
  }, [draft, tokens, suggestions]);

  useEffect(() => {
    setActiveIdx(-1);
  }, [draft, focused]);

  const commitTokens = (raw: string) => {
    const added = parseTokens(raw);
    if (added.length === 0) return;
    const next = Array.from(new Set([...tokens, ...added]));
    onChange(next.join(', '));
    setDraft('');
    setActiveIdx(-1);
  };

  const removeToken = (target: string) => {
    const next = tokens.filter((t) => t !== target);
    onChange(next.join(', '));
  };

  const handleCopyChip = (email: string) => {
    if (navigator.clipboard?.writeText) {
      void navigator.clipboard.writeText(email).catch(() => undefined);
    }
    setCopiedEmail(email);
    window.setTimeout(() => {
      setCopiedEmail((prev) => (prev === email ? null : prev));
    }, 1400);
  };

  const handleEditChip = (email: string) => {
    removeToken(email);
    setDraft(email);
    window.setTimeout(() => {
      inputRef.current?.focus();
      inputRef.current?.select();
    }, 0);
  };

  return (
    <div className="space-y-1 relative">
      <div className="flex items-center justify-between gap-2">
        <label htmlFor={id} className="text-[12px] font-bold text-[#222222]">
          {label}
        </label>
        {rightSlot}
      </div>

      <div
        onClick={() => inputRef.current?.focus()}
        onDragOver={(e) => {
          if (e.dataTransfer.types.includes(CHIP_DRAG_MIME)) {
            e.preventDefault();
            e.dataTransfer.dropEffect = 'move';
            if (!dragOverField) setDragOverField(true);
          }
        }}
        onDragLeave={() => {
          if (dragOverField) setDragOverField(false);
        }}
        onDrop={(e) => {
          const raw = e.dataTransfer.getData(CHIP_DRAG_MIME);
          setDragOverField(false);
          if (!raw) return;
          e.preventDefault();
          e.stopPropagation();
          try {
            const payload = JSON.parse(raw) as { email?: string; fromId?: string };
            if (!payload.email) return;
            if (payload.fromId === id) return;
            if (onReceiveDroppedChip && payload.fromId) {
              onReceiveDroppedChip(payload.email, payload.fromId);
            } else {
              commitTokens(payload.email);
            }
          } catch {
            // ignore malformed payload
          }
        }}
        className={`glass-input min-h-10 px-2 py-1.5 flex flex-wrap items-center gap-1.5 cursor-text transition-colors ${
          dragOverField
            ? 'border-[var(--brand)] bg-[var(--brand-tint-soft)] ring-2 ring-[var(--brand)]/35'
            : focused
              ? 'border-[var(--brand)] ring-1 ring-[var(--brand)]/25'
              : ''
        }`}
      >
        {tokens.map((email) => {
          const valid = SIMPLE_EMAIL_RE.test(email);
          const displayName = nameByEmail.get(email.toLowerCase());
          const isCopied = copiedEmail === email;
          return (
            <span
              key={email}
              draggable
              onDragStart={(e) => {
                e.stopPropagation();
                e.dataTransfer.effectAllowed = 'move';
                e.dataTransfer.setData(CHIP_DRAG_MIME, JSON.stringify({ email, fromId: id }));
                e.dataTransfer.setData('text/plain', email);
              }}
              onClick={(e) => {
                e.stopPropagation();
                handleCopyChip(email);
              }}
              onDoubleClick={(e) => {
                e.stopPropagation();
                handleEditChip(email);
              }}
              title={`${email}（クリックでコピー／ダブルクリックで編集／ドラッグで宛先移動）`}
              className={`inline-flex items-center gap-1.5 pl-0.5 pr-1.5 py-0.5 rounded-full border text-[12px] max-w-full cursor-grab active:cursor-grabbing select-none transition-colors ${
                isCopied
                  ? 'border-[#0F7B4D] bg-[#ECFDF5] text-[#0F7B4D]'
                  : valid
                    ? 'border-[#C4D0CA] bg-[#F4F8F6] hover:bg-[#E9F1ED] text-[#111111]'
                    : 'border-[#C83232] bg-[#FEF2F2] text-[#B02020]'
              }`}
            >
              <span
                className="w-5 h-5 rounded-full text-white text-[10px] font-bold flex items-center justify-center shrink-0"
                style={{ backgroundColor: isCopied ? '#0F7B4D' : valid ? getAvatarBg(email) : '#B02020' }}
                aria-hidden="true"
              >
                {isCopied ? <Check className="w-3 h-3" /> : getInitial(displayName || '', email)}
              </span>
              <span className="truncate max-w-[180px] font-medium">
                {isCopied ? 'コピー済' : displayName || email}
              </span>
              <button
                type="button"
                onClick={(e) => {
                  e.stopPropagation();
                  removeToken(email);
                }}
                aria-label={`${email}を削除`}
                className="w-4 h-4 rounded-full hover:bg-black/10 inline-flex items-center justify-center text-[#555555] cursor-pointer shrink-0"
              >
                <X className="w-3 h-3" />
              </button>
            </span>
          );
        })}

        <input
          ref={inputRef}
          id={id}
          type="text"
          value={draft}
          onFocus={() => setFocused(true)}
          onBlur={() => {
            if (draft.trim()) {
              commitTokens(draft);
            }
            setTimeout(() => setFocused(false), 160);
          }}
          onChange={(e) => {
            const val = e.target.value;
            if (/[,;\n、]/.test(val)) {
              commitTokens(val);
            } else {
              setDraft(val);
            }
          }}
          onKeyDown={(e) => {
            if (e.key === 'ArrowDown' && focused && filteredSuggestions.length > 0) {
              e.preventDefault();
              setActiveIdx((prev) => (prev + 1) % filteredSuggestions.length);
            } else if (e.key === 'ArrowUp' && focused && filteredSuggestions.length > 0) {
              e.preventDefault();
              setActiveIdx((prev) =>
                prev <= 0 ? filteredSuggestions.length - 1 : prev - 1
              );
            } else if (e.key === 'Escape') {
              setFocused(false);
              setActiveIdx(-1);
            } else if (e.key === 'Enter' || e.key === 'Tab') {
              if (activeIdx >= 0 && activeIdx < filteredSuggestions.length) {
                e.preventDefault();
                commitTokens(filteredSuggestions[activeIdx].email);
              } else if (draft.trim()) {
                e.preventDefault();
                commitTokens(draft);
              }
            } else if (e.key === 'Backspace' && !draft && tokens.length > 0) {
              removeToken(tokens[tokens.length - 1]);
            }
          }}
          onPaste={(e) => {
            const text = e.clipboardData.getData('text');
            if (/[,;\n、]/.test(text)) {
              e.preventDefault();
              commitTokens(`${draft} ${text}`);
            }
          }}
          placeholder={tokens.length === 0 ? placeholder : ''}
          className="flex-1 min-w-[140px] h-7 px-1 text-[13px] text-[#222222] bg-transparent outline-none"
        />
      </div>

      {focused && filteredSuggestions.length > 0 && (
        <div
          role="listbox"
          className="absolute left-0 right-0 top-full mt-1 bg-white border border-[#9FB0A8] rounded-[3px] shadow-lg z-30 divide-y divide-[#DCE3DF] overflow-hidden"
        >
          {filteredSuggestions.map((s, idx) => (
            <button
              key={s.email}
              type="button"
              role="option"
              aria-selected={idx === activeIdx}
              onMouseEnter={() => setActiveIdx(idx)}
              onMouseDown={(e) => {
                e.preventDefault();
                commitTokens(s.email);
                inputRef.current?.focus();
              }}
              className={`w-full px-3 py-2 text-left text-[12px] text-[#222222] flex items-center gap-2.5 cursor-pointer ${
                idx === activeIdx ? 'bg-[var(--brand-tint)]' : 'hover:bg-[var(--brand-tint)]'
              }`}
            >
              <span
                className="w-7 h-7 rounded-full text-white text-[11px] font-bold flex items-center justify-center shrink-0"
                style={{ backgroundColor: getAvatarBg(s.email) }}
                aria-hidden="true"
              >
                {getInitial(s.name, s.email)}
              </span>
              <span className="min-w-0 flex-1">
                <span className="block font-bold truncate text-[#111111]">
                  {s.name || s.email}
                </span>
                {s.name && (
                  <span className="block text-[11px] text-[#666666] truncate">{s.email}</span>
                )}
              </span>
            </button>
          ))}
        </div>
      )}
    </div>
  );
}
