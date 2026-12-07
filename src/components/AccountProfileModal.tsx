import React, { useRef, useState } from 'react';
import { Camera, Check, Loader2, RotateCcw, Upload, X } from 'lucide-react';
import { api, ApiError } from '../lib/api';
import { AVATAR_PRESET_COLORS, UserAvatar } from './UserAvatar';

interface AccountProfileModalProps {
  token: string | null;
  initialDisplayName: string;
  userEmail: string;
  initialAvatarUrl: string | null;
  onClose: () => void;
  onSaved: (updated: { displayName: string; avatarUrl: string | null }) => void;
}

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
        <div className="bg-emerald-50 border border-emerald-300 rounded-xl px-4 py-3 text-sm font-semibold text-emerald-900">
          {notice}
        </div>
      )}
      {error && (
        <div className="bg-rose-50 border border-rose-300 rounded-xl px-4 py-3 text-sm font-semibold text-rose-800">
          {error}
        </div>
      )}

          {/* Avatar preview & upload */}
          <div className="flex items-center gap-4">
            <div className="relative flex items-center justify-center shrink-0 aspect-square w-16 h-16">
              <UserAvatar
                displayName={displayName}
                email={userEmail}
                avatarUrl={avatarUrl}
                size="xl"
              />
              <button
                type="button"
                onClick={() => fileInputRef.current?.click()}
                disabled={processingImage}
                className="absolute -bottom-1 -right-1 w-7 h-7 rounded-full bg-blue-600 hover:bg-blue-700 text-white border-2 border-white inline-flex items-center justify-center shadow-sm transition-colors"
                title="画像をアップロード"
              >
                {processingImage ? (
                  <Loader2 className="w-3.5 h-3.5 animate-spin" />
                ) : (
                  <Camera className="w-3.5 h-3.5" />
                )}
              </button>
            </div>
            <div className="flex-1 min-w-0 space-y-2">
              <div className="text-xs font-semibold text-slate-800">プロフィールアイコン</div>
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
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-slate-300 bg-white hover:bg-slate-50 text-xs font-semibold text-slate-800 transition-colors"
                >
                  <Upload className="w-3.5 h-3.5 text-blue-600" />
                  画像をアップロード
                </button>
                {avatarUrl && (
                  <button
                    type="button"
                    onClick={() => setAvatarUrl(null)}
                    className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg border border-slate-300 bg-white hover:bg-slate-50 text-xs font-medium text-slate-600 transition-colors"
                  >
                    <RotateCcw className="w-3.5 h-3.5" />
                    初期状態に戻す
                  </button>
                )}
              </div>
              <p className="text-[11px] text-slate-500">
                PNG / JPEG / WebP（正方形に自動調整されます）
              </p>
            </div>
          </div>

          {/* Color preset picker */}
          <div>
            <div className="text-xs font-semibold text-slate-700 mb-2">
              カラーアイコンから選択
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
                    className={`w-7 h-7 rounded-full inline-flex items-center justify-center transition-transform ${
                      selected ? 'ring-2 ring-offset-2 ring-blue-600 scale-110' : 'hover:scale-105'
                    }`}
                    style={{ backgroundColor: preset.hex }}
                  >
                    {selected && <Check className="w-3.5 h-3.5 text-white" />}
                  </button>
                );
              })}
            </div>
          </div>

          {/* Display name */}
          <div>
            <label htmlFor="profile-display-name" className="block text-xs font-semibold text-slate-700 mb-1.5">
              表示名
            </label>
            <input
              id="profile-display-name"
              type="text"
              value={displayName}
              onChange={(e) => setDisplayName(e.target.value)}
              maxLength={80}
              required
              className="w-full glass-input rounded-lg px-3 py-2 text-sm text-slate-900"
              placeholder="表示名を入力"
            />
          </div>

          <div className="flex items-center justify-end gap-2 pt-2 border-t border-slate-200">
            {onClose && (
              <button
                type="button"
                onClick={onClose}
                className="min-h-[42px] px-4 py-2 rounded-xl border border-slate-300 bg-white hover:bg-slate-50 text-xs font-semibold text-slate-700 transition-colors cursor-pointer"
              >
                キャンセル
              </button>
            )}
            <button
              type="submit"
              disabled={saving || processingImage}
              className="min-h-[42px] inline-flex items-center gap-1.5 px-5 py-2 rounded-xl bg-blue-600 hover:bg-blue-700 disabled:bg-blue-300 text-white text-xs sm:text-sm font-bold transition-colors cursor-pointer"
            >
              {saving && <Loader2 className="w-4 h-4 animate-spin" />}
              保存する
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
      className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/45 backdrop-blur-xs p-4"
      role="dialog"
      aria-modal="true"
      aria-labelledby="account-profile-title"
    >
      <div className="bg-white w-full max-w-md rounded-2xl border border-slate-200 shadow-2xl overflow-hidden">
        <div className="flex items-center justify-between gap-3 px-6 py-4 border-b border-slate-200 bg-slate-50">
          <div className="min-w-0 flex-1">
            <h2 id="account-profile-title" className="text-base font-bold text-slate-900">
              アカウント・アイコン設定
            </h2>
            <p className="text-xs text-slate-600 mt-0.5 font-notosans break-words [overflow-wrap:anywhere]">
              {userEmail}
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="w-8 h-8 inline-flex items-center justify-center rounded-lg text-slate-500 hover:text-slate-900 hover:bg-slate-200 transition-colors shrink-0 cursor-pointer"
            aria-label="閉じる"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="p-6">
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
