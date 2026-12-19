import { useState, type FormEvent } from 'react';
import { Eye, EyeOff, RefreshCw } from 'lucide-react';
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
    <main className="max-w-md mx-auto px-0 sm:px-6 py-0 sm:py-16">
      <div className="bg-white border-y sm:border border-slate-300 rounded-none sm:rounded overflow-hidden">
        <div className="h-[3px] bg-[#003f73] w-full" />
        <div className="p-5 sm:p-8">
          <div className="pb-4 border-b border-slate-200">
            <h1 className="text-lg font-bold text-[#1a1f26]">
              {isSetup ? '初期管理者アカウント設定' : '管理画面ログイン'}
            </h1>
            <p className="mt-1.5 text-xs text-[#4b5563] leading-relaxed">
              {isSetup
                ? '最初にログインするオーナーアカウントのメールアドレスとパスワード（8文字以上）を設定してください。'
                : '登録済みのメールアドレスとパスワードを入力してください。'}
            </p>
          </div>

          {initError && (
            <div
              role="alert"
              className="mt-4 rounded border border-red-300 bg-red-50 px-3.5 py-3 text-sm text-red-900 space-y-2"
            >
              <div className="font-semibold leading-relaxed">{initError}</div>
              {onRetryInit && (
                <button
                  type="button"
                  onClick={onRetryInit}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold text-red-900 bg-white border border-red-300 rounded hover:bg-red-100 cursor-pointer"
                >
                  <RefreshCw className="w-3.5 h-3.5" aria-hidden="true" />
                  接続を再確認する
                </button>
              )}
            </div>
          )}

          <form onSubmit={handleSubmit} className="mt-5 space-y-4">
            <div>
              <label
                htmlFor="admin-email"
                className="block text-sm font-semibold text-[#1a1f26] mb-1.5"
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
                className="glass-input w-full h-11 px-3 rounded text-sm text-[#1a1f26] placeholder:text-slate-400"
              />
            </div>

            {isSetup && (
              <div>
                <label
                  htmlFor="admin-display-name"
                  className="block text-sm font-semibold text-[#1a1f26] mb-1.5"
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
                  className="glass-input w-full h-11 px-3 rounded text-sm text-[#1a1f26] placeholder:text-slate-400"
                />
              </div>
            )}

            <div>
              <label
                htmlFor="admin-password"
                className="block text-sm font-semibold text-[#1a1f26] mb-1.5"
              >
                {isSetup ? 'パスワード（8文字以上）' : 'パスワード'}
              </label>
              <div className="relative">
                <input
                  id="admin-password"
                  type={showPassword ? 'text' : 'password'}
                  autoComplete={isSetup ? 'new-password' : 'current-password'}
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  placeholder="パスワードを入力"
                  className="glass-input w-full h-11 pl-3 pr-11 rounded text-sm text-[#1a1f26] placeholder:text-slate-400"
                />
                <button
                  type="button"
                  onClick={() => setShowPassword((prev) => !prev)}
                  aria-label={showPassword ? 'パスワードを隠す' : 'パスワードを表示'}
                  className="absolute right-1 top-1/2 -translate-y-1/2 min-w-[36px] min-h-[36px] flex items-center justify-center rounded text-[#334155] hover:bg-slate-100 cursor-pointer"
                >
                  {showPassword ? (
                    <EyeOff className="w-4 h-4" aria-hidden="true" />
                  ) : (
                    <Eye className="w-4 h-4" aria-hidden="true" />
                  )}
                </button>
              </div>
            </div>

            {isSetup && (
              <div>
                <label
                  htmlFor="admin-password-confirm"
                  className="block text-sm font-semibold text-[#1a1f26] mb-1.5"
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
                  className="glass-input w-full h-11 px-3 rounded text-sm text-[#1a1f26] placeholder:text-slate-400"
                />
              </div>
            )}

            {error && (
              <p
                role="alert"
                className="text-sm font-semibold text-red-800 bg-red-50 border border-red-300 rounded px-3 py-2.5"
              >
                {error}
              </p>
            )}

            <button
              type="submit"
              disabled={submitting}
              className="w-full h-11 text-sm font-bold text-white bg-[#003f73] rounded hover:bg-[#002d54] disabled:opacity-60 transition-colors cursor-pointer"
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
