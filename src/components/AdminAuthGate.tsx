import { useEffect, useState, type FormEvent } from 'react';
import {
  browserSupportsWebAuthn,
  startAuthentication,
  type PublicKeyCredentialRequestOptionsJSON,
} from '@simplewebauthn/browser';
import { ExternalLink, Fingerprint, KeyRound } from 'lucide-react';
import { api } from '../lib/api';
import type { AuthStatus } from '../types/survey';

interface AdminAuthGateProps {
  authStatus: AuthStatus;
  initError?: string | null;
  onRetryInit?: () => void;
  onAuthenticated: (token: string) => void;
}

type GateMode = 'login' | 'reset_request' | 'reset_confirm';

const STRICT_EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

export function AdminAuthGate({
  authStatus,
  initError,
  onRetryInit,
  onAuthenticated,
}: AdminAuthGateProps) {
  const isSetup = authStatus.authMode === 'unclaimed';
  const defaultInitialEmail = authStatus.initialEmail || 'sekihara@sekihara-k.jp';

  const [mode, setMode] = useState<GateMode>('login');
  const [email, setEmail] = useState(() => (isSetup ? defaultInitialEmail : ''));
  const [displayName, setDisplayName] = useState('関原 賢樹');
  const [password, setPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [resetCode, setResetCode] = useState('');
  const [newPassword, setNewPassword] = useState('');
  const [newPasswordConfirm, setNewPasswordConfirm] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const [passkeyLoading, setPasskeyLoading] = useState(false);
  const [platformBioAvailable, setPlatformBioAvailable] = useState(false);
  const [passkeyIframeBlocked, setPasskeyIframeBlocked] = useState(false);

  const webAuthnSupported = typeof window !== 'undefined' && browserSupportsWebAuthn();
  const isInIframe = (() => {
    if (typeof window === 'undefined') return false;
    try {
      return window.self !== window.top;
    } catch {
      return true;
    }
  })();

  useEffect(() => {
    if (!webAuthnSupported) return;
    const pkc = window.PublicKeyCredential;
    if (pkc && typeof pkc.isUserVerifyingPlatformAuthenticatorAvailable === 'function') {
      pkc
        .isUserVerifyingPlatformAuthenticatorAvailable()
        .then((ok) => setPlatformBioAvailable(Boolean(ok)))
        .catch(() => setPlatformBioAvailable(false));
    }
  }, [webAuthnSupported]);

  const handlePasskeyLogin = async (mode: 'biometric' | 'any' = 'any') => {
    setError(null);
    setNotice(null);
    setPasskeyIframeBlocked(false);
    if (!webAuthnSupported) {
      setError('お使いのブラウザは生体認証・パスキー（WebAuthn）に対応していません。');
      return;
    }

    setPasskeyLoading(true);
    try {
      const normalizedEmail = email.trim().toLowerCase();
      const { challengeId, options } = await api.getPasskeyLoginOptions(
        normalizedEmail && STRICT_EMAIL_RE.test(normalizedEmail) ? normalizedEmail : undefined,
        mode
      );
      const assertion = await startAuthentication({
        optionsJSON: options as unknown as PublicKeyCredentialRequestOptionsJSON,
      });
      const res = await api.verifyPasskeyLogin({
        challengeId,
        response: assertion,
      });
      onAuthenticated(res.token);
    } catch (err) {
      if (err instanceof Error && err.name === 'NotAllowedError') {
        if (isInIframe) {
          setPasskeyIframeBlocked(true);
          setError(
            'この埋め込み表示ではブラウザの制限により生体認証を起動できませんでした。新しいタブで開いてお試しください。'
          );
        } else {
          setError(
            '生体認証がキャンセルされたか、この端末に登録済みの生体認証が見つかりません。'
          );
        }
      } else if (err instanceof Error && (err.name === 'SecurityError' || err.name === 'NotSupportedError')) {
        setError(
          'お使いのブラウザまたは接続環境では生体認証を利用できません（HTTPS接続・対応ブラウザが必要です）。'
        );
      } else {
        setError(err instanceof Error ? err.message : '生体認証ログインに失敗しました。');
      }
    } finally {
      setPasskeyLoading(false);
    }
  };

  const handleSubmitLoginOrSetup = async (e: FormEvent) => {
    e.preventDefault();
    setError(null);
    setNotice(null);

    const normalizedEmail = email.trim().toLowerCase();
    if (!normalizedEmail || !STRICT_EMAIL_RE.test(normalizedEmail)) {
      setError('有効なメールアドレスを入力してください。');
      return;
    }

    if (isSetup) {
      if (password.length < 8) {
        setError('パスワードは8文字以上で設定してください。');
        return;
      }
      if (password !== confirmPassword) {
        setError('確認用パスワードが一致しません。');
        return;
      }
      setSubmitting(true);
      try {
        const res = await api.setupAdminAccount({
          email: normalizedEmail,
          displayName: displayName.trim() || undefined,
          password,
        });
        onAuthenticated(res.token);
      } catch (err) {
        setError(err instanceof Error ? err.message : '初期設定に失敗しました。');
      } finally {
        setSubmitting(false);
      }
      return;
    }

    if (!password) {
      setError('パスワードを入力してください。');
      return;
    }
    setSubmitting(true);
    try {
      const res = await api.loginAdmin(normalizedEmail, password);
      onAuthenticated(res.token);
    } catch (err) {
      setError(err instanceof Error ? err.message : '認証に失敗しました。');
    } finally {
      setSubmitting(false);
    }
  };

  const handleRequestResetCode = async (e?: FormEvent) => {
    e?.preventDefault();
    setError(null);
    setNotice(null);

    const normalizedEmail = email.trim().toLowerCase();
    if (!normalizedEmail || !STRICT_EMAIL_RE.test(normalizedEmail)) {
      setError('有効なメールアドレスを入力してください。');
      return;
    }

    setSubmitting(true);
    try {
      const res = await api.requestPasswordResetCode(normalizedEmail);
      setNotice(res.message);
      setResetCode('');
      setMode('reset_confirm');
    } catch (err) {
      setError(err instanceof Error ? err.message : '確認コードの送信に失敗しました。');
    } finally {
      setSubmitting(false);
    }
  };

  const handleConfirmReset = async (e: FormEvent) => {
    e.preventDefault();
    setError(null);
    setNotice(null);

    const normalizedEmail = email.trim().toLowerCase();
    const cleanedCode = resetCode.trim();
    if (!normalizedEmail || !STRICT_EMAIL_RE.test(normalizedEmail)) {
      setError('有効なメールアドレスを入力してください。');
      return;
    }
    if (!/^\d{6}$/.test(cleanedCode)) {
      setError('メールで届いた6桁の確認コードを入力してください。');
      return;
    }
    if (newPassword.length < 8) {
      setError('新しいパスワードは8文字以上で設定してください。');
      return;
    }
    if (newPassword !== newPasswordConfirm) {
      setError('確認用パスワードが一致しません。');
      return;
    }

    setSubmitting(true);
    try {
      const res = await api.confirmPasswordReset({
        email: normalizedEmail,
        code: cleanedCode,
        newPassword,
      });
      setPassword('');
      setResetCode('');
      setNewPassword('');
      setNewPasswordConfirm('');
      setNotice(res.message);
      setMode('login');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'パスワードの再設定に失敗しました。');
    } finally {
      setSubmitting(false);
    }
  };

  const headingTitle = isSetup
    ? '初期管理者アカウント設定'
    : mode === 'reset_request' || mode === 'reset_confirm'
      ? 'パスワードの再設定'
      : '管理画面ログイン';

  return (
    <main className="max-w-md mx-auto px-3 sm:px-6 py-6 sm:py-16">
      <div className="bg-white rounded-[3px] border border-[#9FB0A8] overflow-hidden">
        <div className="px-4 sm:px-6 py-3 sm:py-3.5 bg-[var(--brand)] text-white">
          <h1 className="text-[17px] sm:text-[18px] font-bold">{headingTitle}</h1>
        </div>
        <div className="p-4 sm:p-6">
          {initError && (
            <div
              role="alert"
              className="mb-4 rounded-[3px] border border-[#C83232] bg-white px-3.5 py-3 text-[13px] text-[#B02020] space-y-2"
            >
              <div className="font-bold leading-relaxed">{initError}</div>
              {onRetryInit && (
                <button
                  type="button"
                  onClick={onRetryInit}
                  className="px-3 py-1.5 rounded-[3px] text-[12px] font-bold text-[#B02020] bg-white border border-[#C83232] hover:bg-[#FDF2F2] cursor-pointer"
                >
                  接続を再確認する
                </button>
              )}
            </div>
          )}

          {notice && (
            <p
              role="status"
              className="mb-4 rounded-[3px] text-[13px] font-semibold text-[#116446] bg-[#EEF8F4] border border-[#9FD4BE] px-3 py-2.5 leading-relaxed"
            >
              {notice}
            </p>
          )}

          {!isSetup && mode === 'reset_request' ? (
            <form onSubmit={handleRequestResetCode} className="space-y-4">
              <p className="text-[13px] text-[#222222] leading-relaxed">
                ご登録のメールアドレスを入力してください。パスワード再設定用の6桁の確認コードを送信します。
              </p>

              <div>
                <label
                  htmlFor="reset-email"
                  className="block text-[13px] font-bold text-[#222222] mb-1.5"
                >
                  メールアドレス
                </label>
                <input
                  id="reset-email"
                  type="email"
                  autoFocus
                  autoComplete="email"
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                  placeholder="name@example.com"
                  className="glass-input w-full h-10 px-3 text-[14px] text-[#222222] placeholder:text-[#99A5A0]"
                />
              </div>

              {error && (
                <p
                  role="alert"
                  className="rounded-[3px] text-[13px] font-bold text-[#B02020] bg-white border border-[#C83232] px-3 py-2.5"
                >
                  {error}
                </p>
              )}

              <button
                type="submit"
                disabled={submitting}
                className="w-full h-11 rounded-[3px] text-[14px] font-bold text-white bg-[var(--brand)] hover:bg-[var(--brand-dark)] disabled:opacity-60 cursor-pointer transition-colors"
              >
                {submitting ? '送信中...' : '確認コードを送信する'}
              </button>

              <div className="pt-2 border-t border-[#DCE3DF] text-center">
                <button
                  type="button"
                  onClick={() => {
                    setError(null);
                    setNotice(null);
                    setMode('login');
                  }}
                  className="text-[13px] font-semibold text-[var(--brand-link)] underline cursor-pointer"
                >
                  ログイン画面に戻る
                </button>
              </div>
            </form>
          ) : !isSetup && mode === 'reset_confirm' ? (
            <form onSubmit={handleConfirmReset} className="space-y-4">
              <p className="text-[13px] text-[#222222] leading-relaxed">
                メールで届いた6桁の確認コードと、新しいパスワード（8文字以上）を入力してください。
              </p>

              <div>
                <label
                  htmlFor="reset-confirm-email"
                  className="block text-[13px] font-bold text-[#222222] mb-1.5"
                >
                  メールアドレス
                </label>
                <input
                  id="reset-confirm-email"
                  type="email"
                  autoComplete="email"
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                  placeholder="name@example.com"
                  className="glass-input w-full h-10 px-3 text-[14px] text-[#222222] placeholder:text-[#99A5A0]"
                />
              </div>

              <div>
                <label
                  htmlFor="reset-code-input"
                  className="block text-[13px] font-bold text-[#222222] mb-1.5"
                >
                  確認コード（6桁）
                </label>
                <input
                  id="reset-code-input"
                  type="text"
                  inputMode="numeric"
                  autoFocus
                  autoComplete="one-time-code"
                  maxLength={6}
                  value={resetCode}
                  onChange={(e) => setResetCode(e.target.value.replace(/\D/g, '').slice(0, 6))}
                  placeholder="123456"
                  className="glass-input w-full h-10 px-3 text-[16px] font-bold tracking-[0.25em] text-[#222222] tabular-nums placeholder:tracking-normal placeholder:font-normal placeholder:text-[#99A5A0]"
                />
              </div>

              <div>
                <div className="flex items-center justify-between mb-1.5">
                  <label
                    htmlFor="reset-new-password"
                    className="text-[13px] font-bold text-[#222222]"
                  >
                    新しいパスワード（8文字以上）
                  </label>
                  <button
                    type="button"
                    onClick={() => setShowPassword((prev) => !prev)}
                    className="text-[12px] font-semibold text-[var(--brand-link)] underline cursor-pointer"
                  >
                    {showPassword ? '隠す' : '表示'}
                  </button>
                </div>
                <input
                  id="reset-new-password"
                  type={showPassword ? 'text' : 'password'}
                  autoComplete="new-password"
                  value={newPassword}
                  onChange={(e) => setNewPassword(e.target.value)}
                  placeholder="8文字以上の新しいパスワード"
                  className="glass-input w-full h-10 px-3 text-[14px] text-[#222222] placeholder:text-[#99A5A0]"
                />
              </div>

              <div>
                <label
                  htmlFor="reset-new-password-confirm"
                  className="block text-[13px] font-bold text-[#222222] mb-1.5"
                >
                  新しいパスワード（確認用）
                </label>
                <input
                  id="reset-new-password-confirm"
                  type={showPassword ? 'text' : 'password'}
                  autoComplete="new-password"
                  value={newPasswordConfirm}
                  onChange={(e) => setNewPasswordConfirm(e.target.value)}
                  placeholder="同じパスワードを再入力"
                  className="glass-input w-full h-10 px-3 text-[14px] text-[#222222] placeholder:text-[#99A5A0]"
                />
              </div>

              {error && (
                <p
                  role="alert"
                  className="rounded-[3px] text-[13px] font-bold text-[#B02020] bg-white border border-[#C83232] px-3 py-2.5"
                >
                  {error}
                </p>
              )}

              <button
                type="submit"
                disabled={submitting}
                className="w-full h-11 rounded-[3px] text-[14px] font-bold text-white bg-[var(--brand)] hover:bg-[var(--brand-dark)] disabled:opacity-60 cursor-pointer transition-colors"
              >
                {submitting ? '更新中...' : 'パスワードを再設定する'}
              </button>

              <div className="pt-2 border-t border-[#DCE3DF] flex items-center justify-between gap-2 text-[12px]">
                <button
                  type="button"
                  disabled={submitting}
                  onClick={() => void handleRequestResetCode()}
                  className="font-semibold text-[var(--brand-link)] underline cursor-pointer disabled:opacity-50"
                >
                  コードを再送信
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setError(null);
                    setNotice(null);
                    setMode('login');
                  }}
                  className="font-semibold text-[#222222] underline cursor-pointer"
                >
                  ログイン画面に戻る
                </button>
              </div>
            </form>
          ) : (
            <>
              <p className="text-[13px] text-[#222222] leading-relaxed">
                {isSetup
                  ? '最初にログインするオーナーアカウントのメールアドレスとパスワード（8文字以上）を設定してください。'
                  : '登録済みのメールアドレスとパスワード、またはパスキーでログインしてください。'}
              </p>

              <form onSubmit={handleSubmitLoginOrSetup} className="mt-5 space-y-4">
                <div>
                  <label
                    htmlFor="admin-email"
                    className="block text-[13px] font-bold text-[#222222] mb-1.5"
                  >
                    メールアドレス
                  </label>
                  <input
                    id="admin-email"
                    type="email"
                    autoFocus
                    autoComplete="email webauthn"
                    value={email}
                    onChange={(e) => setEmail(e.target.value)}
                    placeholder="name@example.com"
                    className="glass-input w-full h-10 px-3 text-[14px] text-[#222222] placeholder:text-[#99A5A0]"
                  />
                </div>

                {isSetup && (
                  <div>
                    <label
                      htmlFor="admin-display-name"
                      className="block text-[13px] font-bold text-[#222222] mb-1.5"
                    >
                      表示名
                    </label>
                    <input
                      id="admin-display-name"
                      type="text"
                      autoComplete="name"
                      value={displayName}
                      onChange={(e) => setDisplayName(e.target.value)}
                      placeholder="関原 賢樹"
                      className="glass-input w-full h-10 px-3 text-[14px] text-[#222222] placeholder:text-[#99A5A0]"
                    />
                  </div>
                )}

                <div>
                  <div className="flex items-center justify-between mb-1.5">
                    <label
                      htmlFor="admin-password"
                      className="text-[13px] font-bold text-[#222222]"
                    >
                      {isSetup ? 'パスワード（8文字以上）' : 'パスワード'}
                    </label>
                    <button
                      type="button"
                      onClick={() => setShowPassword((prev) => !prev)}
                      className="text-[12px] font-semibold text-[var(--brand-link)] underline cursor-pointer"
                    >
                      {showPassword ? 'パスワードを隠す' : 'パスワードを表示'}
                    </button>
                  </div>
                  <input
                    id="admin-password"
                    type={showPassword ? 'text' : 'password'}
                    autoComplete={isSetup ? 'new-password' : 'current-password'}
                    value={password}
                    onChange={(e) => setPassword(e.target.value)}
                    placeholder="パスワードを入力"
                    className="glass-input w-full h-10 px-3 text-[14px] text-[#222222] placeholder:text-[#99A5A0]"
                  />
                </div>

                {isSetup && (
                  <div>
                    <label
                      htmlFor="admin-password-confirm"
                      className="block text-[13px] font-bold text-[#222222] mb-1.5"
                    >
                      パスワード（確認用）
                    </label>
                    <input
                      id="admin-password-confirm"
                      type={showPassword ? 'text' : 'password'}
                      autoComplete="new-password"
                      value={confirmPassword}
                      onChange={(e) => setConfirmPassword(e.target.value)}
                      placeholder="同じパスワードを再入力"
                      className="glass-input w-full h-10 px-3 text-[14px] text-[#222222] placeholder:text-[#99A5A0]"
                    />
                  </div>
                )}

                {error && (
                  <p
                    role="alert"
                    className="rounded-[3px] text-[13px] font-bold text-[#B02020] bg-white border border-[#C83232] px-3 py-2.5"
                  >
                    {error}
                  </p>
                )}

                <button
                  type="submit"
                  disabled={submitting || passkeyLoading}
                  className="w-full h-11 rounded-[3px] text-[14px] font-bold text-white bg-[var(--brand)] hover:bg-[var(--brand-dark)] disabled:opacity-60 cursor-pointer transition-colors"
                >
                  {submitting
                    ? '確認中...'
                    : isSetup
                      ? 'オーナーアカウントを作成してログイン'
                      : 'ログイン'}
                </button>
              </form>

              {!isSetup && (
                <div className="mt-4 space-y-3">
                  <div className="flex items-center gap-3 text-[11px] text-[#777777]">
                    <span className="flex-1 border-t border-[#DCE3DF]" />
                    <span>または</span>
                    <span className="flex-1 border-t border-[#DCE3DF]" />
                  </div>

                  <button
                    type="button"
                    disabled={passkeyLoading || submitting || !webAuthnSupported}
                    onClick={() =>
                      void handlePasskeyLogin(platformBioAvailable ? 'biometric' : 'any')
                    }
                    className="w-full h-11 rounded-[3px] text-[13px] font-bold text-[var(--brand)] bg-white border border-[var(--brand)] hover:bg-[var(--brand-tint)] disabled:opacity-50 cursor-pointer transition-colors inline-flex items-center justify-center gap-2"
                  >
                    <Fingerprint className="w-4 h-4 shrink-0" />
                    <span>
                      {passkeyLoading
                        ? '生体認証を確認中...'
                        : platformBioAvailable
                          ? '生体認証（指紋・顔認証）でログイン'
                          : '生体認証・パスキーでログイン'}
                    </span>
                  </button>

                  {webAuthnSupported && platformBioAvailable && (
                    <div className="flex flex-col items-center gap-1.5">
                      <p className="text-[11px] text-[#666666] text-center">
                        Touch ID / Face ID / Windows Hello 等でパスワードなしログイン
                      </p>
                      <button
                        type="button"
                        disabled={passkeyLoading || submitting}
                        onClick={() => void handlePasskeyLogin('any')}
                        className="text-[11.5px] font-semibold text-[#555555] hover:text-[var(--brand)] inline-flex items-center gap-1 cursor-pointer disabled:opacity-50"
                      >
                        <KeyRound className="w-3 h-3" />
                        <span>セキュリティキー・他のパスキーを使う</span>
                      </button>
                    </div>
                  )}

                  {passkeyIframeBlocked && typeof window !== 'undefined' && (
                    <div className="text-center">
                      <a
                        href={window.location.href}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="inline-flex items-center gap-1 text-[12px] font-bold text-[var(--brand-link)] underline"
                      >
                        <ExternalLink className="w-3.5 h-3.5" />
                        <span>新しいタブで開いて生体認証を使う</span>
                      </a>
                    </div>
                  )}

                  {!webAuthnSupported && (
                    <p className="text-[11px] text-[#666666] text-center">
                      お使いのブラウザは生体認証・パスキーに対応していません。
                    </p>
                  )}

                  <div className="pt-2 border-t border-[#DCE3DF] text-center">
                    <button
                      type="button"
                      onClick={() => {
                        setError(null);
                        setNotice(null);
                        setMode('reset_request');
                      }}
                      className="text-[12px] font-semibold text-[var(--brand-link)] underline cursor-pointer"
                    >
                      パスワードをお忘れの方はこちら（メール認証で再設定）
                    </button>
                  </div>
                </div>
              )}
            </>
          )}
        </div>
      </div>
    </main>
  );
}
