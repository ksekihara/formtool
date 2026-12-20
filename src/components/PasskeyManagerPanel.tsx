import { useCallback, useEffect, useState } from 'react';
import {
  browserSupportsWebAuthn,
  startRegistration,
  type PublicKeyCredentialCreationOptionsJSON,
} from '@simplewebauthn/browser';
import { api, ApiError } from '../lib/api';
import type { AdminPasskeyView } from '../types/survey';

function formatJaDateTime(iso: string | null | undefined): string {
  if (!iso) return '未使用';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso;
  return d.toLocaleString('ja-JP', {
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
  });
}

function getDefaultDeviceName(): string {
  if (typeof navigator === 'undefined') return 'この端末のパスキー';
  const ua = navigator.userAgent || '';
  if (/iPhone/i.test(ua)) return 'iPhone';
  if (/iPad/i.test(ua)) return 'iPad';
  if (/Macintosh|Mac OS X/i.test(ua)) return 'Mac（Touch ID）';
  if (/Windows/i.test(ua)) return 'Windows Hello';
  if (/Android/i.test(ua)) return 'Android端末';
  return 'この端末のパスキー';
}

interface PasskeyManagerPanelProps {
  token: string | null;
}

export function PasskeyManagerPanel({ token }: PasskeyManagerPanelProps) {
  const [passkeys, setPasskeys] = useState<AdminPasskeyView[]>([]);
  const [loading, setLoading] = useState(true);
  const [deviceName, setDeviceName] = useState(() => getDefaultDeviceName());
  const [registering, setRegistering] = useState(false);
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);
  const [deletingId, setDeletingId] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const supported = typeof window !== 'undefined' && browserSupportsWebAuthn();

  const loadPasskeys = useCallback(async () => {
    setLoading(true);
    try {
      const res = await api.listMyPasskeys(token);
      setPasskeys(res.passkeys);
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'パスキー一覧の取得に失敗しました。');
    } finally {
      setLoading(false);
    }
  }, [token]);

  useEffect(() => {
    void loadPasskeys();
  }, [loadPasskeys]);

  const handleRegister = async () => {
    setError(null);
    setNotice(null);
    if (!supported) {
      setError('お使いのブラウザはパスキー（WebAuthn）に対応していません。');
      return;
    }

    setRegistering(true);
    try {
      const { challengeId, options } = await api.getPasskeyRegisterOptions(token);
      const attResp = await startRegistration({
        optionsJSON: options as unknown as PublicKeyCredentialCreationOptionsJSON,
      });
      const verified = await api.verifyPasskeyRegistration(token, {
        challengeId,
        response: attResp,
        deviceName: deviceName.trim() || getDefaultDeviceName(),
      });
      setPasskeys((prev) => [verified.passkey, ...prev]);
      setNotice('パスキーを登録しました。次回からログイン画面で「パスキーでログイン」を利用できます。');
    } catch (err) {
      if (err instanceof Error && err.name === 'NotAllowedError') {
        setError('パスキー登録がキャンセルされたか、この画面では許可されていません。');
      } else if (err instanceof ApiError) {
        setError(err.message);
      } else if (err instanceof Error) {
        setError(`パスキー登録に失敗しました: ${err.message}`);
      } else {
        setError('パスキー登録に失敗しました。');
      }
    } finally {
      setRegistering(false);
    }
  };

  const handleDelete = async (id: string) => {
    setError(null);
    setNotice(null);
    setDeletingId(id);
    try {
      await api.deleteMyPasskey(token, id);
      setPasskeys((prev) => prev.filter((p) => p.id !== id));
      setConfirmDeleteId(null);
      setNotice('パスキーを削除しました。');
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'パスキーの削除に失敗しました。');
    } finally {
      setDeletingId(null);
    }
  };

  return (
    <div className="pt-5 border-t border-[#D9DEDC] space-y-4">
      <div>
        <h3 className="flex items-center gap-2 text-[14px] font-bold text-[#222222]">
          <span className="bank-section-marker" aria-hidden="true" />
          <span>パスキー設定（生体認証・セキュリティキー）</span>
        </h3>
        <p className="mt-1 text-[12px] text-[#555555] leading-relaxed">
          Touch ID、Face ID、Windows Hello、またはセキュリティキーを登録すると、パスワードなしで安全にログインできます。
        </p>
      </div>

      {notice && (
        <div
          role="status"
          className="px-3.5 py-2.5 rounded-[2px] border border-[#9FD4BE] bg-[#EEF8F4] text-[12px] font-bold text-[#116446]"
        >
          {notice}
        </div>
      )}

      {error && (
        <div
          role="alert"
          className="px-3.5 py-2.5 rounded-[2px] border border-[#C83232] bg-[#FDF2F2] text-[12px] font-bold text-[#B02020]"
        >
          {error}
        </div>
      )}

      <div className="flex flex-col sm:flex-row sm:items-end gap-2">
        <div className="flex-1 min-w-0">
          <label
            htmlFor="passkey-device-name"
            className="block text-[12px] font-bold text-[#222222] mb-1"
          >
            端末・キーの名前（識別用）
          </label>
          <input
            id="passkey-device-name"
            type="text"
            maxLength={80}
            value={deviceName}
            onChange={(e) => setDeviceName(e.target.value)}
            placeholder="例：MacBook Touch ID"
            className="glass-input w-full h-9 px-3 text-[13px] text-[#222222] placeholder:text-[#99A5A0]"
          />
        </div>
        <button
          type="button"
          disabled={registering || !supported}
          onClick={() => void handleRegister()}
          className="h-9 px-4 rounded-[2px] text-[12px] font-bold text-white bg-[var(--brand)] hover:bg-[var(--brand-dark)] disabled:opacity-50 cursor-pointer whitespace-nowrap shrink-0"
        >
          {registering ? '登録中...' : 'パスキーを追加'}
        </button>
      </div>

      {!supported && (
        <p className="text-[12px] text-[#8A5A00]">
          ※ お使いのブラウザまたは接続環境はパスキー（WebAuthn）に対応していません。
        </p>
      )}

      <div className="border border-[#C4D0CA] bg-white rounded-[2px] overflow-hidden">
        <div className="px-3 py-2 bg-[var(--brand-tint)] border-b border-[#C4D0CA] text-[12px] font-bold text-[#222222]">
          登録済みパスキー（{passkeys.length}件）
        </div>
        {loading ? (
          <div className="px-3 py-4 text-[12px] text-[#666666]">読み込み中...</div>
        ) : passkeys.length === 0 ? (
          <div className="px-3 py-4 text-[12px] text-[#666666]">
            登録されているパスキーはまだありません。
          </div>
        ) : (
          <ul className="divide-y divide-[#DCE3DF]">
            {passkeys.map((pk) => (
              <li
                key={pk.id}
                className="px-3 py-2.5 flex flex-wrap items-center justify-between gap-2 text-[12px]"
              >
                <div className="min-w-0 flex-1">
                  <div className="font-bold text-[#222222] break-words">{pk.deviceName}</div>
                  <div className="text-[11px] text-[#666666] tabular-nums mt-0.5">
                    登録: {formatJaDateTime(pk.createdAt)} / 最終利用: {formatJaDateTime(pk.lastUsedAt)}
                  </div>
                </div>
                {confirmDeleteId === pk.id ? (
                  <div className="flex items-center gap-1.5 shrink-0">
                    <button
                      type="button"
                      disabled={deletingId === pk.id}
                      onClick={() => void handleDelete(pk.id)}
                      className="h-7 px-2.5 rounded-[2px] text-[11px] font-bold text-white bg-[#C83232] hover:bg-[#A62626] cursor-pointer disabled:opacity-50"
                    >
                      {deletingId === pk.id ? '削除中...' : '削除する'}
                    </button>
                    <button
                      type="button"
                      onClick={() => setConfirmDeleteId(null)}
                      className="h-7 px-2.5 rounded-[2px] text-[11px] font-semibold text-[#222222] bg-white border border-[#9FB0A8] hover:bg-[#F4F6F5] cursor-pointer"
                    >
                      取消
                    </button>
                  </div>
                ) : (
                  <button
                    type="button"
                    onClick={() => setConfirmDeleteId(pk.id)}
                    className="h-7 px-2.5 rounded-[2px] text-[11px] font-semibold text-[#C83232] bg-white border border-[#D8A3A3] hover:bg-[#FDF2F2] cursor-pointer shrink-0"
                  >
                    削除
                  </button>
                )}
              </li>
            ))}
          </ul>
        )}
      </div>
    </div>
  );
}
