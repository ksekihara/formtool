import React from 'react';

const AVATAR_COLOR_POOL = [
  '#003366',
  '#334155',
  '#475569',
  '#1e3a5f',
  '#4b5563',
];

export const AVATAR_PRESET_COLORS = [
  { label: '濃紺', value: 'preset:#003366', hex: '#003366' },
  { label: '紺', value: 'preset:#1e3a5f', hex: '#1e3a5f' },
  { label: '濃灰', value: 'preset:#334155', hex: '#334155' },
  { label: '灰', value: 'preset:#4b5563', hex: '#4b5563' },
  { label: '黒', value: 'preset:#1f2937', hex: '#1f2937' },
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
      className={`inline-flex align-middle shrink-0 aspect-square leading-none items-center justify-center rounded-none border overflow-hidden font-bold text-white select-none ${SIZE_CLASSES[size]} ${className}`}
      style={{
        backgroundColor: isImageData ? '#e5e5e5' : bgColor,
        borderColor: ringColor || '#888888',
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
