import React from 'react';

const AVATAR_COLOR_POOL = [
  '#2563eb',
  '#059669',
  '#d97706',
  '#7c3aed',
  '#db2777',
  '#0284c7',
  '#0f172a',
  '#4f46e5',
  '#be123c',
  '#0d9488',
];

export const AVATAR_PRESET_COLORS = [
  { label: 'ブルー', value: 'preset:#2563eb', hex: '#2563eb' },
  { label: 'インディゴ', value: 'preset:#4f46e5', hex: '#4f46e5' },
  { label: 'スカイ', value: 'preset:#0284c7', hex: '#0284c7' },
  { label: 'ティール', value: 'preset:#0d9488', hex: '#0d9488' },
  { label: 'エメラルド', value: 'preset:#059669', hex: '#059669' },
  { label: 'アンバー', value: 'preset:#d97706', hex: '#d97706' },
  { label: 'パープル', value: 'preset:#7c3aed', hex: '#7c3aed' },
  { label: 'ピンク', value: 'preset:#db2777', hex: '#db2777' },
  { label: 'ローズ', value: 'preset:#be123c', hex: '#be123c' },
  { label: 'スレート', value: 'preset:#0f172a', hex: '#0f172a' },
];

export function pickAvatarColor(seed: string): string {
  let hash = 0;
  for (let i = 0; i < seed.length; i++) {
    hash = (hash * 31 + seed.charCodeAt(i)) >>> 0;
  }
  return AVATAR_COLOR_POOL[hash % AVATAR_COLOR_POOL.length];
}

export function getAvatarInitials(displayName?: string, email?: string): string {
  const source = (displayName || email || 'U').trim();
  if (!source) return 'U';
  // Use first visible character (supports Japanese kanji/kana and ASCII)
  const chars = Array.from(source);
  return chars[0].toUpperCase();
}

interface UserAvatarProps {
  displayName?: string;
  email?: string;
  avatarUrl?: string | null;
  ringColor?: string;
  size?: 'xs' | 'sm' | 'md' | 'lg' | 'xl';
  className?: string;
  title?: string;
}

const SIZE_CLASSES: Record<NonNullable<UserAvatarProps['size']>, string> = {
  xs: 'w-6 h-6 text-[11px]',
  sm: 'w-8 h-8 text-xs',
  md: 'w-9 h-9 text-sm',
  lg: 'w-11 h-11 text-base',
  xl: 'w-16 h-16 text-xl',
};

export const UserAvatar: React.FC<UserAvatarProps> = ({
  displayName,
  email,
  avatarUrl,
  ringColor,
  size = 'sm',
  className = '',
  title,
}) => {
  const isImageData =
    typeof avatarUrl === 'string' && /^data:image\/(png|jpeg|jpg|webp|gif);base64,/i.test(avatarUrl);
  const presetHex =
    typeof avatarUrl === 'string' && avatarUrl.toLowerCase().startsWith('preset:#')
      ? avatarUrl.slice('preset:'.length)
      : null;
  const bgColor = presetHex || pickAvatarColor(email || displayName || 'user');
  const initials = getAvatarInitials(displayName, email);

  return (
    <span
      title={title}
      className={`inline-flex align-middle shrink-0 aspect-square leading-none items-center justify-center rounded-full overflow-hidden font-bold text-white select-none ${SIZE_CLASSES[size]} ${className}`}
      style={{
        backgroundColor: isImageData ? '#e2e8f0' : bgColor,
        boxShadow: ringColor ? `0 0 0 2px #ffffff, 0 0 0 4px ${ringColor}` : undefined,
      }}
    >
      {isImageData ? (
        <img
          src={avatarUrl!}
          alt={displayName || email || 'User avatar'}
          className="block w-full h-full object-cover object-center"
        />
      ) : (
        <span className="flex w-full h-full items-center justify-center leading-none">
          {initials}
        </span>
      )}
    </span>
  );
};
