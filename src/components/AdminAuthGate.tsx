import { useState, type FormEvent } from 'react';
import { AnimatePresence, motion } from 'motion/react';
import { AlertCircle, KeyRound, ShieldCheck } from 'lucide-react';
import { api } from '../lib/api';
import type { AuthStatus } from '../types/survey';

interface AdminAuthGateProps {
  authStatus: AuthStatus;
  onAuthenticated: (token: string) => void;
}

const EASE_OUT_EXPO: [number, number, number, number] = [0.16, 1, 0.3, 1];

export function AdminAuthGate({ authStatus, onAuthenticated }: AdminAuthGateProps) {
  const [password, setPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);

  const isSetup = authStatus.authMode === 'unclaimed';

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault();
    setError(null);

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
        const res = await api.setupAdminPassword(password);
        onAuthenticated(res.token);
      } catch (err) {
        setError(err instanceof Error ? err.message : '初期設定に失敗しました。');
      } finally {
        setSubmitting(false);
      }
      return;
    }

    if (!password) {
      setError('管理者パスワードを入力してください。');
      return;
    }
    setSubmitting(true);
    try {
      const res = await api.loginAdmin(password);
      onAuthenticated(res.token);
    } catch (err) {
      setError(err instanceof Error ? err.message : '認証に失敗しました。');
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <main className="max-w-md mx-auto px-4 sm:px-6 py-12 sm:py-20">
      <motion.div
        initial={{ opacity: 0, y: 16, scale: 0.98 }}
        animate={{ opacity: 1, y: 0, scale: 1 }}
        transition={{ duration: 0.35, ease: EASE_OUT_EXPO }}
        className="glass-card rounded-3xl p-6 sm:p-8"
      >
        <div className="w-12 h-12 rounded-2xl bg-blue-50 border border-blue-200 flex items-center justify-center text-blue-700">
          {isSetup ? (
            <ShieldCheck className="w-6 h-6" aria-hidden="true" />
          ) : (
            <KeyRound className="w-6 h-6" aria-hidden="true" />
          )}
        </div>

        <h1 className="mt-4 text-xl font-bold text-slate-900">
          {isSetup ? '管理者パスワードの初期設定' : '管理画面へのログイン'}
        </h1>
        {isSetup && (
          <p className="mt-2 text-sm text-slate-700 leading-relaxed">
            最初に使用する管理者パスワードを8文字以上で設定してください。
          </p>
        )}

        <form onSubmit={handleSubmit} className="mt-6 space-y-4">
          <div>
            <label
              htmlFor="admin-password"
              className="block text-sm font-semibold text-slate-800 mb-1.5"
            >
              {isSetup ? '新しい管理者パスワード（8文字以上）' : '管理者パスワード'}
            </label>
            <input
              id="admin-password"
              type="password"
              autoFocus
              autoComplete={isSetup ? 'new-password' : 'current-password'}
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              placeholder="パスワードを入力"
              className="glass-input w-full h-12 px-4 rounded-xl text-[15px] text-slate-900 placeholder:text-slate-500"
            />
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
                type="password"
                autoComplete="new-password"
                value={confirmPassword}
                onChange={(e) => setConfirmPassword(e.target.value)}
                placeholder="同じパスワードを再入力"
                className="glass-input w-full h-12 px-4 rounded-xl text-[15px] text-slate-900 placeholder:text-slate-500"
              />
            </div>
          )}

          <AnimatePresence>
            {error && (
              <motion.p
                initial={{ opacity: 0, y: -4 }}
                animate={{ opacity: 1, y: 0 }}
                exit={{ opacity: 0, y: -4 }}
                transition={{ duration: 0.18 }}
                className="text-sm font-semibold text-red-700 flex items-center gap-2 bg-red-50 border border-red-200 rounded-xl px-3.5 py-2.5"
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
            className="w-full h-12 text-[15px] font-bold text-white bg-blue-600 rounded-2xl hover:bg-blue-700 disabled:opacity-60 transition-colors cursor-pointer shadow-sm"
          >
            {submitting
              ? '確認中...'
              : isSetup
                ? 'パスワードを設定してログイン'
                : 'ログインする'}
          </motion.button>
        </form>
      </motion.div>
    </main>
  );
}
