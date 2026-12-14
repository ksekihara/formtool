import { useState, type FormEvent } from 'react';
import { AnimatePresence, motion } from 'motion/react';
import { AlertCircle, Eye, EyeOff, KeyRound, Mail, RefreshCw, ShieldCheck, User } from 'lucide-react';
import { api } from '../lib/api';
import type { AuthStatus } from '../types/survey';

interface AdminAuthGateProps {
  authStatus: AuthStatus;
  initError?: string | null;
  onRetryInit?: () => void;
  onAuthenticated: (token: string) => void;
}

const EASE_OUT_EXPO: [number, number, number, number] = [0.16, 1, 0.3, 1];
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
      <motion.div
        initial={{ opacity: 0, y: 16, scale: 0.98 }}
        animate={{ opacity: 1, y: 0, scale: 1 }}
        transition={{ duration: 0.35, ease: EASE_OUT_EXPO }}
        className="bg-white border-0 sm:border sm:border-gray-200 rounded-none sm:rounded-xl shadow-none sm:shadow-sm overflow-hidden"
      >
        <div className="h-2 bg-[#005aa0] w-full" />
        <div className="p-5 sm:p-8">
          <div className="w-12 h-12 rounded-lg bg-[#f0f7ff] border border-[#cce3f8] flex items-center justify-center text-[#005aa0]">
            {isSetup ? (
              <ShieldCheck className="w-6 h-6" aria-hidden="true" />
            ) : (
              <KeyRound className="w-6 h-6" aria-hidden="true" />
            )}
          </div>

          <h1 className="mt-4 text-xl font-bold text-slate-900">
            {isSetup ? '初期管理者アカウント設定' : '管理画面へのログイン'}
          </h1>
          {isSetup ? (
            <p className="mt-2 text-sm text-slate-700 leading-relaxed">
              最初にログインするオーナーアカウントのメールアドレスとパスワード（8文字以上）を設定してください。
            </p>
          ) : (
            <p className="mt-2 text-sm text-slate-700 leading-relaxed">
              登録済みのメールアドレスとパスワードを入力してサインインしてください。
            </p>
          )}

          {initError && (
            <div
              role="alert"
              className="mt-4 rounded-lg border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-800 space-y-2"
            >
              <div className="flex items-start gap-2 font-semibold">
                <AlertCircle className="w-4 h-4 shrink-0 mt-0.5 text-red-600" aria-hidden="true" />
                <span className="leading-relaxed">{initError}</span>
              </div>
              {onRetryInit && (
                <button
                  type="button"
                  onClick={onRetryInit}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold text-red-800 bg-white border border-red-200 rounded-md hover:bg-red-100/70 transition-colors cursor-pointer"
                >
                  <RefreshCw className="w-3.5 h-3.5" aria-hidden="true" />
                  接続を再確認する
                </button>
              )}
            </div>
          )}

          <form onSubmit={handleSubmit} className="mt-6 space-y-4">
            <div>
              <label
                htmlFor="admin-email"
                className="block text-sm font-semibold text-slate-800 mb-1.5"
              >
                メールアドレス
              </label>
              <div className="relative">
                <Mail
                  className="w-4 h-4 text-slate-600 absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none"
                  aria-hidden="true"
                />
                <input
                  id="admin-email"
                  type="email"
                  autoFocus
                  autoComplete="email"
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                  placeholder="name@example.com"
                  className="glass-input w-full h-12 pl-10 pr-4 rounded-lg text-[15px] text-slate-900 placeholder:text-slate-500"
                />
              </div>
            </div>

            {isSetup && (
              <div>
                <label
                  htmlFor="admin-display-name"
                  className="block text-sm font-semibold text-slate-800 mb-1.5"
                >
                  表示名
                </label>
                <div className="relative">
                  <User
                    className="w-4 h-4 text-slate-600 absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none"
                    aria-hidden="true"
                  />
                  <input
                    id="admin-display-name"
                    type="text"
                    autoComplete="name"
                    value={displayName}
                    onChange={(e) => setDisplayName(e.target.value)}
                    placeholder="関原 賢樹"
                    className="glass-input w-full h-12 pl-10 pr-4 rounded-lg text-[15px] text-slate-900 placeholder:text-slate-500"
                  />
                </div>
              </div>
            )}

            <div>
              <label
                htmlFor="admin-password"
                className="block text-sm font-semibold text-slate-800 mb-1.5"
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
                  className="glass-input w-full h-12 pl-4 pr-12 rounded-lg text-[15px] text-slate-900 placeholder:text-slate-500"
                />
                <button
                  type="button"
                  onClick={() => setShowPassword((prev) => !prev)}
                  aria-label={showPassword ? 'パスワードを隠す' : 'パスワードを表示'}
                  className="absolute right-1.5 top-1/2 -translate-y-1/2 min-w-[38px] min-h-[38px] flex items-center justify-center rounded-md text-slate-600 hover:text-slate-900 hover:bg-slate-100 cursor-pointer"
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
                  className="block text-sm font-semibold text-slate-800 mb-1.5"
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
                  className="glass-input w-full h-12 px-4 rounded-lg text-[15px] text-slate-900 placeholder:text-slate-500"
                />
              </div>
            )}

            <AnimatePresence>
              {error && (
                <motion.p
                  role="alert"
                  initial={{ opacity: 0, y: -4 }}
                  animate={{ opacity: 1, y: 0 }}
                  exit={{ opacity: 0, y: -4 }}
                  transition={{ duration: 0.18 }}
                  className="text-sm font-semibold text-red-700 flex items-center gap-2 bg-red-50 border border-red-200 rounded-lg px-3.5 py-2.5"
                >
                  <AlertCircle className="w-4 h-4 shrink-0" aria-hidden="true" />
                  <span>{error}</span>
                </motion.p>
              )}
            </AnimatePresence>

            <motion.button
              type="submit"
              disabled={submitting}
              whileTap={{ scale: 0.98 }}
              className="w-full h-12 text-[15px] font-bold text-white bg-[#005aa0] rounded-lg hover:bg-[#004a80] disabled:opacity-60 transition-colors cursor-pointer shadow-xs"
            >
              {submitting
                ? '確認中...'
                : isSetup
                  ? 'オーナーアカウントを作成してログイン'
                  : 'ログインする'}
            </motion.button>
          </form>
        </div>
      </motion.div>
    </main>
  );
}
