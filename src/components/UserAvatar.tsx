import React from 'react';

const AVATAR_COLOR_POOL = [
  '#006B50',
  '#1d4ed8',
  '#0f766e',
  '#4338ca',
  '#D4A44B',
  '#be123c',
  '#475569',
];

export const AVATAR_PRESET_COLORS = [
  { label: 'グリーン', value: 'preset:#006b50', hex: '#006B50' },
  { label: 'ブルー', value: 'preset:#1d4ed8', hex: '#1d4ed8' },
  { label: 'ティール', value: 'preset:#0f766e', hex: '#0f766e' },
  { label: 'インディゴ', value: 'preset:#4338ca', hex: '#4338ca' },
  { label: 'アンバー', value: 'preset:#D4A44B', hex: '#D4A44B' },
  { label: 'ローズ', value: 'preset:#be123c', hex: '#be123c' },
  { label: 'スレート', value: 'preset:#475569', hex: '#475569' },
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
  sm: 'w-7 h-7 text-xs',
  md: 'w-8 h-8 text-xs',
  lg: 'w-10 h-10 text-sm',
  xl: 'w-14 h-14 text-lg',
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
      className={`inline-flex align-middle shrink-0 aspect-square leading-none items-center justify-center rounded-full border-2 overflow-hidden font-bold text-white select-none shadow-[0_1px_2px_rgba(0,0,0,0.08)] ${SIZE_CLASSES[size]} ${className}`}
      style={{
        backgroundColor: isImageData ? '#eef1f0' : bgColor,
        borderColor: ringColor || '#ffffff',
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
