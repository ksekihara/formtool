import { useCallback, useEffect, useState } from 'react';
import {
  browserSupportsWebAuthn,
  startRegistration,
  type PublicKeyCredentialCreationOptionsJSON,
} from '@simplewebauthn/browser';
import { ExternalLink, Fingerprint, KeyRound } from 'lucide-react';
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
  const [platformAvailable, setPlatformAvailable] = useState(false);
  const [iframeBlocked, setIframeBlocked] = useState(false);

  const supported = typeof window !== 'undefined' && browserSupportsWebAuthn();
  const isInIframe = (() => {
    if (typeof window === 'undefined') return false;
    try {
      return window.self !== window.top;
    } catch {
      return true;
    }
  })();

  useEffect(() => {
    if (!supported) return;
    const pkc = window.PublicKeyCredential;
    if (pkc && typeof pkc.isUserVerifyingPlatformAuthenticatorAvailable === 'function') {
      pkc
        .isUserVerifyingPlatformAuthenticatorAvailable()
        .then((ok) => setPlatformAvailable(Boolean(ok)))
        .catch(() => setPlatformAvailable(false));
    }
  }, [supported]);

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

  const handleRegister = async (mode: 'platform' | 'any' = 'platform') => {
    setError(null);
    setNotice(null);
    setIframeBlocked(false);
    if (!supported) {
      setError('お使いのブラウザは生体認証・パスキー（WebAuthn）に対応していません。');
      return;
    }

    setRegistering(true);
    try {
      const { challengeId, options } = await api.getPasskeyRegisterOptions(token, mode);
      const attResp = await startRegistration({
        optionsJSON: options as unknown as PublicKeyCredentialCreationOptionsJSON,
      });
      const verified = await api.verifyPasskeyRegistration(token, {
        challengeId,
        response: attResp,
        deviceName: deviceName.trim() || getDefaultDeviceName(),
      });
      setPasskeys((prev) => [verified.passkey, ...prev]);
      setNotice(
        mode === 'platform'
          ? 'この端末の生体認証を登録しました。次回からログイン画面で「生体認証（指紋・顔認証）でログイン」を利用できます。'
          : 'パスキーを登録しました。次回からログイン画面で利用できます。'
      );
    } catch (err) {
      if (err instanceof Error && err.name === 'NotAllowedError') {
        if (isInIframe) {
          setIframeBlocked(true);
          setError(
            'この埋め込み表示ではブラウザの制限により生体認証の登録が許可されていません。新しいタブで開いてお試しください。'
          );
        } else {
          setError('生体認証の登録がキャンセルされたか、この画面では許可されていません。');
        }
      } else if (err instanceof Error && err.name === 'InvalidStateError') {
        setError('この端末の生体認証・パスキーはすでに登録されています。');
      } else if (err instanceof ApiError) {
        setError(err.message);
      } else if (err instanceof Error) {
        setError(`登録に失敗しました: ${err.message}`);
      } else {
        setError('登録に失敗しました。');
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
        <h3 className="text-[14px] font-bold text-[#222222] inline-flex items-center gap-1.5">
          <Fingerprint className="w-4 h-4 text-[var(--brand)]" />
          <span>端末の生体認証・パスキー設定</span>
        </h3>
        <p className="mt-1 text-[12px] text-[#222222] leading-relaxed">
          Touch ID、Face ID、Windows Hello、Androidの指紋・顔認証、またはセキュリティキーを登録すると、次回からパスワードなしで安全にログインできます。
        </p>
      </div>

      {notice && (
        <div
          role="status"
          className="px-3.5 py-2.5 rounded-[3px] border border-[#9FD4BE] bg-[#EEF8F4] text-[12px] font-bold text-[#116446]"
        >
          {notice}
        </div>
      )}

      {error && (
        <div
          role="alert"
          className="px-3.5 py-2.5 rounded-[3px] border border-[#C83232] bg-[#FDF2F2] text-[12px] font-bold text-[#B02020] space-y-1.5"
        >
          <div>{error}</div>
          {iframeBlocked && typeof window !== 'undefined' && (
            <a
              href={window.location.href}
              target="_blank"
              rel="noopener noreferrer"
              className="inline-flex items-center gap-1 text-[12px] underline text-[var(--brand-link)]"
            >
              <ExternalLink className="w-3.5 h-3.5" />
              <span>新しいタブで開く</span>
            </a>
          )}
        </div>
      )}

      <div className="space-y-2.5">
        <div>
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
        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            disabled={registering || !supported}
            onClick={() => void handleRegister(platformAvailable ? 'platform' : 'any')}
            className="h-9 px-4 rounded-[3px] text-[12px] font-bold text-white bg-[var(--brand)] hover:bg-[var(--brand-dark)] disabled:opacity-50 cursor-pointer whitespace-nowrap inline-flex items-center gap-1.5"
          >
            <Fingerprint className="w-4 h-4 shrink-0" />
            <span>
              {registering
                ? '登録中...'
                : platformAvailable
                  ? 'この端末の生体認証を登録'
                  : '生体認証・パスキーを登録'}
            </span>
          </button>
          {platformAvailable && (
            <button
              type="button"
              disabled={registering || !supported}
              onClick={() => void handleRegister('any')}
              className="h-9 px-3 rounded-[3px] text-[12px] font-semibold text-[#222222] bg-white border border-[#C4D0CA] hover:bg-[#F2F6F4] disabled:opacity-50 cursor-pointer whitespace-nowrap inline-flex items-center gap-1.5"
            >
              <KeyRound className="w-3.5 h-3.5 shrink-0" />
              <span>セキュリティキー等を追加</span>
            </button>
          )}
        </div>
      </div>

      {!supported && (
        <p className="text-[12px] text-[#8A5A00]">
          ※ お使いのブラウザまたは接続環境は生体認証・パスキー（WebAuthn）に対応していません。
        </p>
      )}

      <div className="border border-[#C4D0CA] bg-white rounded-[3px] overflow-hidden">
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
                      className="h-8 px-2.5 rounded-[3px] text-[11px] font-bold text-white bg-[#C83232] hover:bg-[#A62626] cursor-pointer disabled:opacity-50"
                    >
                      {deletingId === pk.id ? '削除中...' : '削除する'}
                    </button>
                    <button
                      type="button"
                      onClick={() => setConfirmDeleteId(null)}
                      className="h-8 px-2.5 rounded-[3px] text-[11px] font-semibold text-[#222222] bg-white border border-[#9FB0A8] hover:bg-[#F4F6F5] cursor-pointer"
                    >
                      取消
                    </button>
                  </div>
                ) : (
                  <button
                    type="button"
                    onClick={() => setConfirmDeleteId(pk.id)}
                    className="h-8 px-2.5 rounded-[3px] text-[11px] font-semibold text-[#C83232] bg-white border border-[#D8A3A3] hover:bg-[#FDF2F2] cursor-pointer shrink-0"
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
