import { useState, type FormEvent } from 'react';
import { api } from '../lib/api';
import type { AuthStatus } from '../types/survey';

interface AdminAuthGateProps {
  authStatus: AuthStatus;
  initError?: string | null;
  onRetryInit?: () => void;
  onAuthenticated: (token: string) => void;
}

const STRICT_EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

export function AdminAuthGate({
  authStatus,
  initError,
  onRetryInit,
  onAuthenticated,
}: AdminAuthGateProps) {
  const isSetup = authStatus.authMode === 'unclaimed';
  const defaultInitialEmail = authStatus.initialEmail || 'sekihara@sekihara-k.jp';

  const [email, setEmail] = useState(() => (isSetup ? defaultInitialEmail : ''));
  const [displayName, setDisplayName] = useState('関原 賢樹');
  const [password, setPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault();
    setError(null);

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

  return (
    <main className="max-w-md mx-auto px-0 sm:px-6 py-0 sm:py-14">
      <div className="bg-white border-y sm:border border-[#999999]">
        <div className="px-5 py-3 bg-[#f2f2f2] border-b border-[#cccccc]">
          <h1 className="text-base font-bold text-[#222222]">
            {isSetup ? '初期管理者アカウント設定' : '管理画面ログイン'}
          </h1>
        </div>
        <div className="p-5 sm:p-6">
          <p className="text-xs text-[#444444] leading-relaxed">
            {isSetup
              ? '最初にログインするオーナーアカウントのメールアドレスとパスワード（8文字以上）を設定してください。'
              : '登録済みのメールアドレスとパスワードを入力してください。'}
          </p>

          {initError && (
            <div
              role="alert"
              className="mt-4 border border-[#991b1b] bg-[#fef2f2] px-3 py-2.5 text-xs text-[#7f1d1d] space-y-2"
            >
              <div className="font-bold leading-relaxed">{initError}</div>
              {onRetryInit && (
                <button
                  type="button"
                  onClick={onRetryInit}
                  className="px-2.5 py-1 text-xs font-semibold text-[#7f1d1d] bg-white border border-[#991b1b] hover:bg-[#fee2e2] cursor-pointer"
                >
                  接続を再確認する
                </button>
              )}
            </div>
          )}

          <form onSubmit={handleSubmit} className="mt-4 space-y-3.5">
            <div>
              <label
                htmlFor="admin-email"
                className="block text-xs font-bold text-[#222222] mb-1"
              >
                メールアドレス
              </label>
              <input
                id="admin-email"
                type="email"
                autoFocus
                autoComplete="email"
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                placeholder="name@example.com"
                className="glass-input w-full h-9 px-2.5 text-sm text-[#222222] placeholder:text-[#888888]"
              />
            </div>

            {isSetup && (
              <div>
                <label
                  htmlFor="admin-display-name"
                  className="block text-xs font-bold text-[#222222] mb-1"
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
                  className="glass-input w-full h-9 px-2.5 text-sm text-[#222222] placeholder:text-[#888888]"
                />
              </div>
            )}

            <div>
              <div className="flex items-center justify-between mb-1">
                <label
                  htmlFor="admin-password"
                  className="text-xs font-bold text-[#222222]"
                >
                  {isSetup ? 'パスワード（8文字以上）' : 'パスワード'}
                </label>
                <button
                  type="button"
                  onClick={() => setShowPassword((prev) => !prev)}
                  className="text-[11px] font-semibold text-[#003366] hover:underline cursor-pointer"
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
                className="glass-input w-full h-9 px-2.5 text-sm text-[#222222] placeholder:text-[#888888]"
              />
            </div>

            {isSetup && (
              <div>
                <label
                  htmlFor="admin-password-confirm"
                  className="block text-xs font-bold text-[#222222] mb-1"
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
                  className="glass-input w-full h-9 px-2.5 text-sm text-[#222222] placeholder:text-[#888888]"
                />
              </div>
            )}

            {error && (
              <p
                role="alert"
                className="text-xs font-bold text-[#7f1d1d] bg-[#fef2f2] border border-[#991b1b] px-3 py-2"
              >
                {error}
              </p>
            )}

            <button
              type="submit"
              disabled={submitting}
              className="w-full h-9 text-sm font-bold text-white bg-[#003366] border border-[#003366] hover:bg-[#002244] disabled:opacity-60 cursor-pointer"
            >
              {submitting
                ? '確認中...'
                : isSetup
                  ? 'オーナーアカウントを作成してログイン'
                  : 'ログイン'}
            </button>
          </form>
        </div>
      </div>
    </main>
  );
}
