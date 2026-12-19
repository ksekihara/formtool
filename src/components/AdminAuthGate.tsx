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
    <main className="max-w-md mx-auto px-4 sm:px-6 py-10 sm:py-16">
      <div className="bg-white rounded-[3px] border border-[#9FB0A8] overflow-hidden">
        <div className="px-6 py-3.5 bg-[var(--brand)] text-white">
          <h1 className="text-[18px] font-bold">
            {isSetup ? '初期管理者アカウント設定' : '管理画面ログイン'}
          </h1>
        </div>
        <div className="p-6">
          <p className="text-[13px] text-[#555555] leading-relaxed">
            {isSetup
              ? '最初にログインするオーナーアカウントのメールアドレスとパスワード（8文字以上）を設定してください。'
              : '登録済みのメールアドレスとパスワードを入力してください。'}
          </p>

          {initError && (
            <div
              role="alert"
              className="mt-4 rounded-[2px] border border-[#C83232] bg-white px-3.5 py-3 text-[13px] text-[#B02020] space-y-2"
            >
              <div className="font-bold leading-relaxed">{initError}</div>
              {onRetryInit && (
                <button
                  type="button"
                  onClick={onRetryInit}
                  className="px-3 py-1.5 rounded-[2px] text-[12px] font-bold text-[#B02020] bg-white border border-[#C83232] hover:bg-[#FDF2F2] cursor-pointer"
                >
                  接続を再確認する
                </button>
              )}
            </div>
          )}

          <form onSubmit={handleSubmit} className="mt-5 space-y-4">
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
                autoComplete="email"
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
                className="rounded-[2px] text-[13px] font-bold text-[#B02020] bg-white border border-[#C83232] px-3 py-2.5"
              >
                {error}
              </p>
            )}

            <button
              type="submit"
              disabled={submitting}
              className="w-full h-11 rounded-[3px] text-[14px] font-bold text-white bg-[var(--brand)] hover:bg-[var(--brand-dark)] disabled:opacity-60 cursor-pointer transition-colors"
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
