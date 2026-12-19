import React, { useRef, useState } from 'react';
import { api, ApiError } from '../lib/api';
import { AVATAR_PRESET_COLORS, UserAvatar } from './UserAvatar';

async function compressImageToAvatarDataUrl(file: File): Promise<string> {
  if (!/^image\/(png|jpeg|jpg|webp|gif)$/i.test(file.type)) {
    throw new Error('PNG、JPEG、WebP、GIF形式の画像ファイルを選択してください。');
  }
  const size = 160;
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d');
  if (!ctx) {
    throw new Error('画像処理コンテキストを取得できませんでした。');
  }

  let bitmap: ImageBitmap | null = null;
  if (typeof createImageBitmap === 'function') {
    try {
      bitmap = await createImageBitmap(file, { imageOrientation: 'from-image' });
    } catch {
      bitmap = null;
    }
  }

  if (bitmap) {
    try {
      const srcSide = Math.min(bitmap.width, bitmap.height);
      const sx = Math.max(0, (bitmap.width - srcSide) / 2);
      const sy = Math.max(0, (bitmap.height - srcSide) / 2);
      ctx.fillStyle = '#ffffff';
      ctx.fillRect(0, 0, size, size);
      ctx.drawImage(bitmap, sx, sy, srcSide, srcSide, 0, 0, size, size);
    } finally {
      bitmap.close();
    }
  } else {
    const objectUrl = URL.createObjectURL(file);
    try {
      const img = await new Promise<HTMLImageElement>((resolve, reject) => {
        const el = new Image();
        el.onload = () => resolve(el);
        el.onerror = () => reject(new Error('画像の読み込みに失敗しました。'));
        el.src = objectUrl;
      });
      const width = img.naturalWidth || img.width;
      const height = img.naturalHeight || img.height;
      const srcSide = Math.min(width, height);
      const sx = Math.max(0, (width - srcSide) / 2);
      const sy = Math.max(0, (height - srcSide) / 2);
      ctx.fillStyle = '#ffffff';
      ctx.fillRect(0, 0, size, size);
      ctx.drawImage(img, sx, sy, srcSide, srcSide, 0, 0, size, size);
    } finally {
      URL.revokeObjectURL(objectUrl);
    }
  }

  const pngUrl = canvas.toDataURL('image/png');
  if (pngUrl.length <= 180_000) {
    return pngUrl;
  }
  const jpegUrl = canvas.toDataURL('image/jpeg', 0.85);
  if (jpegUrl.length <= 180_000) {
    return jpegUrl;
  }
  return canvas.toDataURL('image/jpeg', 0.72);
}

export interface AccountProfilePanelProps {
  token: string | null;
  initialDisplayName: string;
  userEmail: string;
  initialAvatarUrl: string | null;
  onClose?: () => void;
  onSaved: (updated: { displayName: string; avatarUrl: string | null }) => void;
}

export const AccountProfilePanel: React.FC<AccountProfilePanelProps> = ({
  token,
  initialDisplayName,
  userEmail,
  initialAvatarUrl,
  onClose,
  onSaved,
}) => {
  const [displayName, setDisplayName] = useState(initialDisplayName || userEmail);
  const [avatarUrl, setAvatarUrl] = useState<string | null>(initialAvatarUrl ?? null);
  const [saving, setSaving] = useState(false);
  const [processingImage, setProcessingImage] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  const handleFileChange = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    setError('');
    setNotice('');
    setProcessingImage(true);
    try {
      const dataUrl = await compressImageToAvatarDataUrl(file);
      setAvatarUrl(dataUrl);
    } catch (err) {
      setError(err instanceof Error ? err.message : '画像の処理に失敗しました。');
    } finally {
      setProcessingImage(false);
    }
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    const cleanedName = displayName.trim();
    if (!cleanedName) {
      setError('表示名を入力してください。');
      return;
    }
    setError('');
    setNotice('');
    setSaving(true);
    try {
      const res = await api.updateMyProfile(token, {
        displayName: cleanedName,
        avatarUrl,
      });
      onSaved({
        displayName: res.user.displayName,
        avatarUrl: res.user.avatarUrl ?? null,
      });
      if (onClose) {
        onClose();
      } else {
        setNotice('プロフィールとアイコンを保存しました。');
      }
    } catch (err) {
      setError(
        err instanceof ApiError ? err.message : 'アカウント設定の保存に失敗しました。'
      );
    } finally {
      setSaving(false);
    }
  };

  return (
    <form onSubmit={handleSubmit} className="space-y-5">
      {notice && (
        <div className="bg-emerald-50 border border-emerald-300 rounded-none px-4 py-3 text-sm font-semibold text-emerald-900">
          {notice}
        </div>
      )}
      {error && (
        <div className="bg-rose-50 border border-rose-300 rounded-none px-4 py-3 text-sm font-semibold text-rose-800">
          {error}
        </div>
      )}

      {/* Avatar preview & upload */}
      <div className="flex items-center gap-4">
        <div className="relative flex items-center justify-center shrink-0 aspect-square w-14 h-14">
          <UserAvatar
            displayName={displayName}
            email={userEmail}
            avatarUrl={avatarUrl}
            size="xl"
          />
        </div>
        <div className="flex-1 min-w-0 space-y-2">
          <div className="text-[12px] font-bold text-[#222222]">表示アイコン</div>
          <div className="flex flex-wrap gap-2">
            <input
              ref={fileInputRef}
              type="file"
              accept="image/png,image/jpeg,image/webp,image/gif"
              onChange={handleFileChange}
              className="hidden"
            />
            <button
              type="button"
              onClick={() => fileInputRef.current?.click()}
              disabled={processingImage}
              className="h-8 px-3 rounded-none border border-[#777777] bg-white hover:bg-[#eeeeee] text-[12px] font-bold text-[#222222] cursor-pointer disabled:opacity-50"
            >
              {processingImage ? '処理中...' : '画像をアップロード'}
            </button>
            {avatarUrl && (
              <button
                type="button"
                onClick={() => setAvatarUrl(null)}
                className="h-8 px-3 rounded-none border border-[#777777] bg-white hover:bg-[#eeeeee] text-[12px] font-bold text-[#222222] cursor-pointer"
              >
                初期状態に戻す
              </button>
            )}
          </div>
        </div>
      </div>

      {/* Color preset picker */}
      <div>
        <div className="text-[12px] font-bold text-[#222222] mb-2">
          背景色から選択
        </div>
        <div className="flex flex-wrap gap-2">
          {AVATAR_PRESET_COLORS.map((preset) => {
            const selected = avatarUrl?.toLowerCase() === preset.value;
            return (
              <button
                key={preset.value}
                type="button"
                onClick={() => setAvatarUrl(preset.value)}
                title={preset.label}
                aria-label={`${preset.label}を選択`}
                className={`w-7 h-7 rounded-none inline-flex items-center justify-center cursor-pointer text-[11px] font-bold text-white border ${
                  selected ? 'border-[#111111] outline-2 outline-[#003366] outline-offset-1' : 'border-[#888888]'
                }`}
                style={{ backgroundColor: preset.hex }}
              >
                {selected ? '済' : ''}
              </button>
            );
          })}
        </div>
      </div>

      {/* Display name */}
      <div>
        <label htmlFor="profile-display-name" className="block text-xs font-semibold text-black mb-1.5">
          表示名
        </label>
        <input
          id="profile-display-name"
          type="text"
          value={displayName}
          onChange={(e) => setDisplayName(e.target.value)}
          maxLength={80}
          required
          className="w-full glass-input rounded-none px-3 py-2 text-sm text-black placeholder:text-gray-500"
          placeholder="表示名を入力"
        />
      </div>

      <div className="flex items-center justify-end gap-2 pt-3 border-t border-[#cccccc]">
        {onClose && (
          <button
            type="button"
            onClick={onClose}
            className="h-9 px-4 rounded-none border border-[#777777] bg-white hover:bg-[#eeeeee] text-[13px] font-bold text-[#222222] cursor-pointer"
          >
            キャンセル
          </button>
        )}
        <button
          type="submit"
          disabled={saving || processingImage}
          className="h-9 px-5 rounded-none bg-[#003366] hover:bg-[#002244] disabled:opacity-60 text-white text-[13px] font-bold cursor-pointer"
        >
          {saving ? '保存中...' : '保存する'}
        </button>
      </div>
    </form>
  );
};

interface AccountProfileModalProps {
  token: string | null;
  initialDisplayName: string;
  userEmail: string;
  initialAvatarUrl: string | null;
  onClose: () => void;
  onSaved: (updated: { displayName: string; avatarUrl: string | null }) => void;
}

export const AccountProfileModal: React.FC<AccountProfileModalProps> = ({
  token,
  initialDisplayName,
  userEmail,
  initialAvatarUrl,
  onClose,
  onSaved,
}) => {
  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 p-3 sm:p-4"
      role="dialog"
      aria-modal="true"
      aria-labelledby="account-profile-title"
    >
      <div className="bg-white w-full max-w-md max-h-[92dvh] rounded-none border border-[#666666] shadow-none overflow-hidden flex flex-col">
        <div className="flex items-center justify-between gap-3 px-4 sm:px-5 py-3 border-b border-[#999999] bg-[#f2f2f2] shrink-0">
          <div className="min-w-0 flex-1">
            <h2 id="account-profile-title" className="text-[15px] font-bold text-[#111111]">
              アカウント・表示設定
            </h2>
            <p className="text-[12px] text-[#444444] mt-0.5 font-notosans break-words [overflow-wrap:anywhere]">
              {userEmail}
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="h-8 px-3 rounded-none border border-[#777777] bg-white text-[12px] font-bold text-[#222222] hover:bg-[#eeeeee] shrink-0 cursor-pointer"
            aria-label="閉じる"
          >
            閉じる
          </button>
        </div>

        <div className="p-4 sm:p-5 overflow-y-auto flex-1 min-h-0 pb-safe">
          <AccountProfilePanel
            token={token}
            initialDisplayName={initialDisplayName}
            userEmail={userEmail}
            initialAvatarUrl={initialAvatarUrl}
            onClose={onClose}
            onSaved={onSaved}
          />
        </div>
      </div>
    </div>
  );
};
