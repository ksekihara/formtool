import { useMemo, useRef, useState } from 'react';
import { X } from 'lucide-react';
import { getAvatarBg, getInitial } from './MailRichContent';

export interface RecipientSuggestionItem {
  name: string;
  email: string;
}

const SIMPLE_EMAIL_RE = /^[^\s@<>]+@[^\s@<>]+\.[^\s@<>]+$/;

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
}

export function MailRecipientChipsInput({
  id,
  label,
  value,
  onChange,
  suggestions,
  placeholder = 'メールアドレスを入力してEnter',
  rightSlot,
}: MailRecipientChipsInputProps) {
  const [draft, setDraft] = useState('');
  const [focused, setFocused] = useState(false);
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

  const commitTokens = (raw: string) => {
    const added = parseTokens(raw);
    if (added.length === 0) return;
    const next = Array.from(new Set([...tokens, ...added]));
    onChange(next.join(', '));
    setDraft('');
  };

  const removeToken = (target: string) => {
    const next = tokens.filter((t) => t !== target);
    onChange(next.join(', '));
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
        className={`glass-input min-h-10 px-2 py-1.5 flex flex-wrap items-center gap-1.5 cursor-text transition-colors ${
          focused ? 'border-[var(--brand)] ring-1 ring-[var(--brand)]/25' : ''
        }`}
      >
        {tokens.map((email) => {
          const valid = SIMPLE_EMAIL_RE.test(email);
          const displayName = nameByEmail.get(email.toLowerCase());
          return (
            <span
              key={email}
              title={email}
              className={`inline-flex items-center gap-1.5 pl-0.5 pr-1.5 py-0.5 rounded-full border text-[12px] max-w-full ${
                valid
                  ? 'border-[#C4D0CA] bg-[#F4F8F6] text-[#111111]'
                  : 'border-[#C83232] bg-[#FEF2F2] text-[#B02020]'
              }`}
            >
              <span
                className="w-5 h-5 rounded-full text-white text-[10px] font-bold flex items-center justify-center shrink-0"
                style={{ backgroundColor: valid ? getAvatarBg(email) : '#B02020' }}
                aria-hidden="true"
              >
                {getInitial(displayName || '', email)}
              </span>
              <span className="truncate max-w-[180px] font-medium">
                {displayName || email}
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
            if ((e.key === 'Enter' || e.key === 'Tab') && draft.trim()) {
              e.preventDefault();
              commitTokens(draft);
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
        <div className="absolute left-0 right-0 top-full mt-1 bg-white border border-[#9FB0A8] rounded-[3px] shadow-lg z-30 divide-y divide-[#DCE3DF] overflow-hidden">
          {filteredSuggestions.map((s) => (
            <button
              key={s.email}
              type="button"
              onMouseDown={(e) => {
                e.preventDefault();
                commitTokens(s.email);
                inputRef.current?.focus();
              }}
              className="w-full px-3 py-2 text-left text-[12px] text-[#222222] hover:bg-[var(--brand-tint)] flex items-center gap-2.5 cursor-pointer"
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
