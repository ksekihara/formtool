import { useEffect, useState, type FormEvent } from 'react';
import { AnimatePresence, motion } from 'motion/react';
import {
  AlertCircle,
  CheckCircle2,
  Eye,
  EyeOff,
  KeyRound,
  Loader2,
  Mail,
  Shield,
  Trash2,
  UserPlus,
  Users,
  X,
} from 'lucide-react';
import { api } from '../lib/api';
import type { AdminUserRole, AdminUserView } from '../types/survey';
import { formatJaDateTime } from './StatusLabel';
import { UserAvatar } from './UserAvatar';

export interface UserManagementPanelProps {
  active?: boolean;
  token: string | null;
  currentUserEmail?: string;
  currentUserRole?: AdminUserRole;
  onClose?: () => void;
  onUsersUpdated?: () => void;
}

const STRICT_EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

export function UserManagementPanel({
  active = true,
  token,
  currentUserEmail,
  currentUserRole = 'admin',
  onClose,
  onUsersUpdated,
}: UserManagementPanelProps) {
  const [users, setUsers] = useState<AdminUserView[]>([]);
  const [resolvedCurrentId, setResolvedCurrentId] = useState<string | null>(null);
  const [resolvedCurrentEmail, setResolvedCurrentEmail] = useState<string | null>(
    currentUserEmail ?? null
  );
  const [loading, setLoading] = useState(false);
  const [busyId, setBusyId] = useState<string | null>(null);

  const [newEmail, setNewEmail] = useState('');
  const [newDisplayName, setNewDisplayName] = useState('');
  const [newRole, setNewRole] = useState<AdminUserRole>('admin');
  const [newPassword, setNewPassword] = useState('');
  const [showNewPassword, setShowNewPassword] = useState(false);
  const [creating, setCreating] = useState(false);

  const [resetTargetId, setResetTargetId] = useState<string | null>(null);
  const [resetPassword, setResetPassword] = useState('');
  const [showResetPassword, setShowResetPassword] = useState(false);

  const [confirmDeleteUser, setConfirmDeleteUser] = useState<AdminUserView | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const loadUsers = async () => {
    setLoading(true);
    setError(null);
    try {
      const res = await api.listAdminUsers(token);
      setUsers(res.users);
      setResolvedCurrentId(res.currentUserId);
      setResolvedCurrentEmail(res.currentUserEmail || currentUserEmail || null);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'ユーザー一覧の読み込みに失敗しました。');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    if (!active) return;
    setNotice(null);
    setError(null);
    setResetTargetId(null);
    setResetPassword('');
    setConfirmDeleteUser(null);
    setNewEmail('');
    setNewDisplayName('');
    setNewRole('admin');
    setNewPassword('');
    setShowNewPassword(false);
    void loadUsers();
  }, [active, token]);

  const activeOwnerCount = users.filter((u) => u.role === 'owner' && u.isActive).length;
  const callerIsOwner =
    currentUserRole === 'owner' ||
    users.some(
      (u) =>
        (u.id === resolvedCurrentId || u.email === resolvedCurrentEmail) && u.role === 'owner'
    );

  const isSelfUser = (u: AdminUserView) =>
    (resolvedCurrentId !== null && u.id === resolvedCurrentId) ||
    (resolvedCurrentEmail !== null &&
      u.email.toLowerCase() === resolvedCurrentEmail.toLowerCase());

  const handleCreateUser = async (e: FormEvent) => {
    e.preventDefault();
    setError(null);
    setNotice(null);

    const normalizedEmail = newEmail.trim().toLowerCase();
    if (!normalizedEmail || !STRICT_EMAIL_RE.test(normalizedEmail)) {
      setError('追加するユーザーの有効なメールアドレスを入力してください。');
      return;
    }
    if (newPassword.length < 8) {
      setError('初期パスワードは8文字以上で入力してください。');
      return;
    }

    setCreating(true);
    try {
      const res = await api.createAdminUser(token, {
        email: normalizedEmail,
        displayName: newDisplayName.trim() || undefined,
        role: callerIsOwner ? newRole : 'admin',
        password: newPassword,
      });
      setUsers((prev) => [...prev, res.user]);
      setNewEmail('');
      setNewDisplayName('');
      setNewRole('admin');
      setNewPassword('');
      setShowNewPassword(false);
      setNotice(`${res.user.email} を追加しました。`);
      onUsersUpdated?.();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'ユーザーの追加に失敗しました。');
    } finally {
      setCreating(false);
    }
  };

  const handleToggleActive = async (user: AdminUserView) => {
    setError(null);
    setNotice(null);
    setBusyId(user.id);
    try {
      const res = await api.updateAdminUser(token, user.id, { isActive: !user.isActive });
      setUsers((prev) => prev.map((u) => (u.id === user.id ? res.user : u)));
      setNotice(
        `${res.user.email} を${res.user.isActive ? '有効化' : '停止'}しました。`
      );
      onUsersUpdated?.();
    } catch (err) {
      setError(err instanceof Error ? err.message : '状態の更新に失敗しました。');
    } finally {
      setBusyId(null);
    }
  };

  const handleChangeRole = async (user: AdminUserView, nextRole: AdminUserRole) => {
    if (user.role === nextRole) return;
    setError(null);
    setNotice(null);
    setBusyId(user.id);
    try {
      const res = await api.updateAdminUser(token, user.id, { role: nextRole });
      setUsers((prev) => prev.map((u) => (u.id === user.id ? res.user : u)));
      setNotice(
        `${res.user.email} の権限を「${nextRole === 'owner' ? 'オーナー' : '管理者'}」に変更しました。`
      );
      onUsersUpdated?.();
    } catch (err) {
      setError(err instanceof Error ? err.message : '権限の変更に失敗しました。');
    } finally {
      setBusyId(null);
    }
  };

  const handleSaveResetPassword = async (user: AdminUserView) => {
    setError(null);
    setNotice(null);
    if (resetPassword.length < 8) {
      setError('新しいパスワードは8文字以上で入力してください。');
      return;
    }
    setBusyId(user.id);
    try {
      const res = await api.updateAdminUser(token, user.id, { password: resetPassword });
      setUsers((prev) => prev.map((u) => (u.id === user.id ? res.user : u)));
      setResetTargetId(null);
      setResetPassword('');
      setShowResetPassword(false);
      setNotice(`${res.user.email} のパスワードを更新しました。`);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'パスワードの更新に失敗しました。');
    } finally {
      setBusyId(null);
    }
  };

  const handleDeleteUser = async () => {
    if (!confirmDeleteUser) return;
    setError(null);
    setNotice(null);
    setBusyId(confirmDeleteUser.id);
    try {
      await api.deleteAdminUser(token, confirmDeleteUser.id);
      setUsers((prev) => prev.filter((u) => u.id !== confirmDeleteUser.id));
      setNotice(`${confirmDeleteUser.email} を削除しました。`);
      setConfirmDeleteUser(null);
      onUsersUpdated?.();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'ユーザーの削除に失敗しました。');
    } finally {
      setBusyId(null);
    }
  };

  return (
    <div className="space-y-5">
      <div className="flex items-center justify-between gap-3 pb-4 border-b border-slate-200">
        <div className="flex items-center gap-3 min-w-0">
          <span className="w-10 h-10 rounded-xl bg-blue-50 border border-blue-200 flex items-center justify-center text-blue-700 shrink-0">
            <Users className="w-5 h-5" aria-hidden="true" />
          </span>
          <div className="min-w-0">
            <h2 id="user-mgmt-modal-title" className="text-lg font-bold text-slate-900">
              管理者ユーザー管理
            </h2>
            <p className="text-[13px] text-slate-700">
              管理画面へログインできるユーザーの追加・権限管理・パスワード変更を行えます
            </p>
          </div>
        </div>
        {onClose && (
          <button
            type="button"
            onClick={onClose}
            aria-label="閉じる"
            className="min-w-[44px] min-h-[44px] flex items-center justify-center rounded-xl text-slate-600 hover:text-slate-900 hover:bg-slate-100 cursor-pointer shrink-0"
          >
            <X className="w-5 h-5" />
          </button>
        )}
      </div>

            {error && (
              <div
                role="alert"
                className="p-3.5 rounded-xl border border-red-300 bg-red-50 text-sm font-semibold text-red-800 flex items-center gap-2"
              >
                <AlertCircle className="w-4 h-4 shrink-0" aria-hidden="true" />
                <span>{error}</span>
              </div>
            )}

            {notice && (
              <div
                role="status"
                className="p-3.5 rounded-xl border border-emerald-300 bg-emerald-50 text-sm font-semibold text-emerald-900 flex items-center gap-2"
              >
                <CheckCircle2 className="w-4 h-4 shrink-0" aria-hidden="true" />
                <span>{notice}</span>
              </div>
            )}

            {/* Existing users list */}
            <section className="space-y-3">
              <div className="flex items-center justify-between">
                <h3 className="text-sm font-bold text-slate-900">
                  登録済みユーザー（{users.length} 名）
                </h3>
              </div>

              {loading ? (
                <div className="py-10 flex items-center justify-center gap-2 text-sm font-semibold text-slate-700">
                  <Loader2 className="w-5 h-5 animate-spin text-blue-700" aria-hidden="true" />
                  <span>読み込み中...</span>
                </div>
              ) : (
                <div className="space-y-3">
                  {users.map((user) => {
                    const self = isSelfUser(user);
                    const isLastActiveOwner =
                      user.role === 'owner' && user.isActive && activeOwnerCount <= 1;
                    const lockedOwnerForNonOwner = user.role === 'owner' && !callerIsOwner;
                    const rowBusy = busyId === user.id;

                    return (
                      <div
                        key={user.id}
                        className="glass-subcard rounded-xl p-4 space-y-3 border border-slate-200/80"
                      >
                        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                          <div className="min-w-0 flex items-start gap-3">
                            <UserAvatar
                              displayName={user.displayName}
                              email={user.email}
                              avatarUrl={user.avatarUrl}
                              size="md"
                              className="mt-0.5"
                            />
                            <div className="min-w-0 flex-1 space-y-1">
                              <div className="flex flex-wrap items-center gap-2 min-w-0">
                                <span className="text-[15px] font-bold text-slate-900 break-words [overflow-wrap:anywhere] min-w-0">
                                  {user.displayName}
                                </span>
                              <span
                                className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-lg text-xs font-bold ${
                                  user.role === 'owner'
                                    ? 'bg-blue-50 text-blue-800 border border-blue-200'
                                    : 'bg-slate-100 text-slate-800 border border-slate-200'
                                }`}
                              >
                                <Shield className="w-3 h-3" aria-hidden="true" />
                                {user.role === 'owner' ? 'オーナー' : '管理者'}
                              </span>
                              <span
                                className={`inline-flex items-center px-2 py-0.5 rounded-lg text-xs font-bold ${
                                  user.isActive
                                    ? 'bg-emerald-50 text-emerald-800 border border-emerald-200'
                                    : 'bg-amber-50 text-amber-900 border border-amber-200'
                                }`}
                              >
                                {user.isActive ? '有効' : '停止中'}
                              </span>
                              {self && (
                                <span className="inline-flex items-center px-2 py-0.5 rounded-lg text-xs font-bold bg-slate-900 text-white">
                                  ログイン中
                                </span>
                              )}
                            </div>

                            <div className="text-sm font-notosans text-slate-800 break-words [overflow-wrap:anywhere]">
                              {user.email}
                            </div>
                              <div className="text-xs text-slate-600 tabular-nums">
                                最終ログイン:{' '}
                                {user.lastLoginAt ? formatJaDateTime(user.lastLoginAt) : '未ログイン'}
                              </div>
                            </div>
                          </div>

                          <div className="grid grid-cols-2 sm:flex sm:flex-wrap items-center gap-2 shrink-0 w-full sm:w-auto">
                            {callerIsOwner && !lockedOwnerForNonOwner && (
                              <select
                                aria-label={`${user.email} の権限`}
                                value={user.role}
                                disabled={rowBusy || isLastActiveOwner}
                                onChange={(e) =>
                                  handleChangeRole(user, e.target.value as AdminUserRole)
                                }
                                className="glass-input h-10 sm:h-9 px-2.5 rounded-lg text-xs font-semibold text-slate-800 disabled:opacity-50 cursor-pointer"
                              >
                                <option value="owner">オーナー</option>
                                <option value="admin">管理者</option>
                              </select>
                            )}

                            <button
                              type="button"
                              disabled={rowBusy || lockedOwnerForNonOwner}
                              onClick={() => {
                                if (resetTargetId === user.id) {
                                  setResetTargetId(null);
                                  setResetPassword('');
                                } else {
                                  setResetTargetId(user.id);
                                  setResetPassword('');
                                  setShowResetPassword(false);
                                }
                              }}
                              className="min-h-[40px] sm:min-h-[36px] px-2 sm:px-3 inline-flex items-center justify-center gap-1 rounded-lg text-[11px] sm:text-xs font-semibold text-slate-800 bg-white border border-slate-200 hover:bg-slate-50 disabled:opacity-50 cursor-pointer whitespace-nowrap"
                            >
                              <KeyRound className="w-3.5 h-3.5 text-[#005aa0] shrink-0" aria-hidden="true" />
                              <span>パスワード変更</span>
                            </button>

                            <button
                              type="button"
                              disabled={rowBusy || self || isLastActiveOwner || lockedOwnerForNonOwner}
                              onClick={() => handleToggleActive(user)}
                              className="min-h-[40px] sm:min-h-[36px] px-3 rounded-lg text-xs font-semibold text-slate-800 bg-white border border-slate-200 hover:bg-slate-50 disabled:opacity-45 disabled:cursor-not-allowed cursor-pointer"
                            >
                              {user.isActive ? '停止する' : '有効化する'}
                            </button>

                            <button
                              type="button"
                              disabled={rowBusy || self || isLastActiveOwner || lockedOwnerForNonOwner}
                              onClick={() => setConfirmDeleteUser(user)}
                              aria-label={`${user.email} を削除`}
                              className="min-w-[40px] min-h-[40px] sm:min-w-[36px] sm:min-h-[36px] flex items-center justify-center rounded-lg text-slate-600 hover:text-red-700 hover:bg-red-50 disabled:opacity-35 disabled:cursor-not-allowed cursor-pointer justify-self-end"
                            >
                              <Trash2 className="w-4 h-4" />
                            </button>
                          </div>
                        </div>

                        {resetTargetId === user.id && (
                          <div className="pt-3 border-t border-slate-200 flex flex-col sm:flex-row gap-2">
                            <div className="relative flex-1">
                              <input
                                type={showResetPassword ? 'text' : 'password'}
                                autoComplete="new-password"
                                value={resetPassword}
                                onChange={(e) => setResetPassword(e.target.value)}
                                placeholder="新しいパスワード（8文字以上）"
                                className="glass-input w-full h-10 pl-3.5 pr-10 rounded-lg text-sm text-slate-900"
                              />
                              <button
                                type="button"
                                onClick={() => setShowResetPassword((p) => !p)}
                                aria-label={showResetPassword ? 'パスワードを隠す' : 'パスワードを表示'}
                                className="absolute right-1.5 top-1/2 -translate-y-1/2 min-w-[32px] min-h-[32px] flex items-center justify-center rounded-lg text-slate-600 hover:text-slate-900 cursor-pointer"
                              >
                                {showResetPassword ? (
                                  <EyeOff className="w-4 h-4" />
                                ) : (
                                  <Eye className="w-4 h-4" />
                                )}
                              </button>
                            </div>
                            <div className="flex items-center gap-2">
                              <button
                                type="button"
                                onClick={() => {
                                  setResetTargetId(null);
                                  setResetPassword('');
                                }}
                                className="min-h-[40px] px-3.5 text-xs font-semibold text-slate-700 bg-white border border-slate-200 rounded-lg hover:bg-slate-50 cursor-pointer"
                              >
                                キャンセル
                              </button>
                              <button
                                type="button"
                                disabled={rowBusy}
                                onClick={() => handleSaveResetPassword(user)}
                                className="min-h-[40px] px-4 text-xs font-bold text-white bg-[#005aa0] rounded-lg hover:bg-[#004a80] disabled:opacity-60 cursor-pointer"
                              >
                                {rowBusy ? '更新中...' : 'パスワードを更新'}
                              </button>
                            </div>
                          </div>
                        )}
                      </div>
                    );
                  })}
                </div>
              )}
            </section>

            {confirmDeleteUser && (
              <div className="p-4 rounded-xl border border-red-300 bg-red-50 space-y-3">
                <p className="text-sm font-bold text-red-900">
                  「{confirmDeleteUser.email}」を削除しますか？この操作は取り消せません。
                </p>
                <div className="flex items-center justify-end gap-2">
                  <button
                    type="button"
                    onClick={() => setConfirmDeleteUser(null)}
                    className="min-h-[38px] px-3.5 text-xs font-semibold text-slate-800 bg-white border border-slate-200 rounded-xl hover:bg-slate-50 cursor-pointer"
                  >
                    キャンセル
                  </button>
                  <button
                    type="button"
                    disabled={busyId === confirmDeleteUser.id}
                    onClick={handleDeleteUser}
                    className="min-h-[38px] px-4 text-xs font-bold text-white bg-red-600 rounded-xl hover:bg-red-700 disabled:opacity-60 cursor-pointer"
                  >
                    {busyId === confirmDeleteUser.id ? '削除中...' : '削除を実行'}
                  </button>
                </div>
              </div>
            )}

            {/* Add new admin user form */}
            <form onSubmit={handleCreateUser} className="glass-subcard rounded-xl p-4 sm:p-5 space-y-3.5">
              <div className="flex items-center gap-2 text-sm font-bold text-slate-900">
                <UserPlus className="w-4 h-4 text-blue-700" aria-hidden="true" />
                <span>新規ユーザーを追加</span>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label
                    htmlFor="new-user-email"
                    className="block text-xs font-semibold text-slate-800 mb-1"
                  >
                    メールアドレス（必須）
                  </label>
                  <div className="relative">
                    <Mail
                      className="w-4 h-4 text-slate-500 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none"
                      aria-hidden="true"
                    />
                    <input
                      id="new-user-email"
                      type="email"
                      value={newEmail}
                      onChange={(e) => setNewEmail(e.target.value)}
                      placeholder="name@example.com"
                      className="glass-input w-full h-11 pl-9 pr-3.5 rounded-xl text-sm text-slate-900"
                    />
                  </div>
                </div>

                <div>
                  <label
                    htmlFor="new-user-name"
                    className="block text-xs font-semibold text-slate-800 mb-1"
                  >
                    表示名
                  </label>
                  <input
                    id="new-user-name"
                    type="text"
                    value={newDisplayName}
                    onChange={(e) => setNewDisplayName(e.target.value)}
                    placeholder="例: 担当者名"
                    className="glass-input w-full h-11 px-3.5 rounded-xl text-sm text-slate-900"
                  />
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-12 gap-3">
                <div className="sm:col-span-4">
                  <label
                    htmlFor="new-user-role"
                    className="block text-xs font-semibold text-slate-800 mb-1"
                  >
                    権限
                  </label>
                  <select
                    id="new-user-role"
                    value={callerIsOwner ? newRole : 'admin'}
                    disabled={!callerIsOwner}
                    onChange={(e) => setNewRole(e.target.value as AdminUserRole)}
                    className="glass-input w-full h-11 px-3 rounded-xl text-sm font-semibold text-slate-900"
                  >
                    <option value="admin">管理者</option>
                    {callerIsOwner && <option value="owner">オーナー</option>}
                  </select>
                </div>

                <div className="sm:col-span-8">
                  <label
                    htmlFor="new-user-password"
                    className="block text-xs font-semibold text-slate-800 mb-1"
                  >
                    初期パスワード（8文字以上・必須）
                  </label>
                  <div className="relative">
                    <input
                      id="new-user-password"
                      type={showNewPassword ? 'text' : 'password'}
                      autoComplete="new-password"
                      value={newPassword}
                      onChange={(e) => setNewPassword(e.target.value)}
                      placeholder="8文字以上で入力"
                      className="glass-input w-full h-11 pl-3.5 pr-11 rounded-xl text-sm text-slate-900"
                    />
                    <button
                      type="button"
                      onClick={() => setShowNewPassword((p) => !p)}
                      aria-label={showNewPassword ? 'パスワードを隠す' : 'パスワードを表示'}
                      className="absolute right-1.5 top-1/2 -translate-y-1/2 min-w-[36px] min-h-[36px] flex items-center justify-center rounded-xl text-slate-600 hover:text-slate-900 cursor-pointer"
                    >
                      {showNewPassword ? (
                        <EyeOff className="w-4 h-4" />
                      ) : (
                        <Eye className="w-4 h-4" />
                      )}
                    </button>
                  </div>
                </div>
              </div>

              <div className="flex items-center justify-end gap-2.5 pt-2">
                {onClose && (
                  <button
                    type="button"
                    onClick={onClose}
                    className="min-h-[44px] px-4 text-sm font-semibold text-slate-800 bg-white border border-slate-200 rounded-xl hover:bg-slate-50 cursor-pointer"
                  >
                    閉じる
                  </button>
                )}
                <motion.button
                  type="submit"
                  whileTap={{ scale: 0.97 }}
                  disabled={creating}
                  className="min-h-[44px] px-5 text-sm font-bold text-white bg-[#005aa0] rounded-lg hover:bg-[#004a80] disabled:opacity-60 cursor-pointer"
                >
                  {creating ? '追加中...' : 'ユーザーを追加する'}
                </motion.button>
              </div>
            </form>
    </div>
  );
}

interface UserManagementModalProps {
  open: boolean;
  token: string | null;
  currentUserEmail?: string;
  currentUserRole?: AdminUserRole;
  onClose: () => void;
  onUsersUpdated?: () => void;
}

const EASE_OUT_EXPO: [number, number, number, number] = [0.16, 1, 0.3, 1];

export function UserManagementModal({
  open,
  token,
  currentUserEmail,
  currentUserRole = 'admin',
  onClose,
  onUsersUpdated,
}: UserManagementModalProps) {
  return (
    <AnimatePresence>
      {open && (
        <motion.div
          initial={{ opacity: 0 }}
          animate={{ opacity: 1 }}
          exit={{ opacity: 0 }}
          transition={{ duration: 0.18 }}
          className="fixed inset-0 z-50 bg-slate-900/50 flex items-end sm:items-center justify-center sm:p-4"
          role="dialog"
          aria-modal="true"
          aria-labelledby="user-mgmt-modal-title"
        >
          <motion.div
            initial={{ opacity: 0, y: 36, scale: 0.98 }}
            animate={{ opacity: 1, y: 0, scale: 1 }}
            exit={{ opacity: 0, y: 28, scale: 0.98 }}
            transition={{ duration: 0.28, ease: EASE_OUT_EXPO }}
            className="bg-white border border-gray-200 shadow-xl rounded-t-2xl sm:rounded-xl max-w-3xl w-full max-h-[92dvh] overflow-y-auto p-4 sm:p-7 pb-safe"
          >
            <div className="w-10 h-1 bg-slate-300 rounded-full mx-auto mb-3 sm:hidden" />
            <UserManagementPanel
              active={open}
              token={token}
              currentUserEmail={currentUserEmail}
              currentUserRole={currentUserRole}
              onClose={onClose}
              onUsersUpdated={onUsersUpdated}
            />
          </motion.div>
        </motion.div>
      )}
    </AnimatePresence>
  );
}
