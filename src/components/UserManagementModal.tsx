import { useEffect, useState, type FormEvent } from 'react';
import { api } from '../lib/api';
import type { AdminUserRole, AdminUserView } from '../types/survey';
import { formatJaDateTime } from './StatusLabel';
import { UserAvatar } from './UserAvatar';
import { TopLoadingTrigger } from './TopLoadingBar';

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
      <div className="flex items-center justify-between gap-3 pb-3 border-b border-[#BCC6C2]">
        <h2 id="user-mgmt-modal-title" className="text-[16px] font-bold text-[#222222]">
          管理者ユーザー管理
        </h2>
        {onClose && (
          <button
            type="button"
            onClick={onClose}
            aria-label="閉じる"
            className="h-8 px-3 rounded-[3px] border border-[#8B9793] bg-white text-[12px] font-bold text-[#222222] hover:bg-[#ECEFEE] cursor-pointer shrink-0"
          >
            閉じる
          </button>
        )}
      </div>

      {error && (
        <div
          role="alert"
          className="px-3.5 py-2.5 rounded-[3px] border border-[#C83232] bg-[#FDF2F2] text-[13px] font-bold text-[#B42323]"
        >
          {error}
        </div>
      )}

      {notice && (
        <div
          role="status"
          className="px-3.5 py-2.5 rounded-[3px] border border-[#16835B] bg-[#EEF8F4] text-[13px] font-bold text-[#16835B]"
        >
          {notice}
        </div>
      )}

      {/* Existing users list */}
      <section className="space-y-2.5">
        <h3 className="text-[13px] font-bold text-[#222222] border-l-4 border-[var(--brand)] pl-2">
          登録済みユーザー（{users.length} 名）
        </h3>

        {loading ? (
          <TopLoadingTrigger />
        ) : (
          <div className="border border-[#A8B3AF] divide-y divide-[#D9DEDC] rounded-[3px]">
            {users.map((user) => {
              const self = isSelfUser(user);
              const isLastActiveOwner =
                user.role === 'owner' && user.isActive && activeOwnerCount <= 1;
              const lockedOwnerForNonOwner = user.role === 'owner' && !callerIsOwner;
              const rowBusy = busyId === user.id;

              return (
                <div key={user.id} className="bg-white p-3.5 space-y-3">
                  <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                    <div className="min-w-0 flex items-start gap-2.5">
                      <UserAvatar
                        displayName={user.displayName}
                        email={user.email}
                        avatarUrl={user.avatarUrl}
                        size="md"
                        className="mt-0.5"
                      />
                      <div className="min-w-0 flex-1 space-y-0.5">
                        <div className="flex flex-wrap items-center gap-1.5 min-w-0">
                          <span className="text-[14px] font-bold text-[#222222] break-words [overflow-wrap:anywhere] min-w-0">
                            {user.displayName}
                          </span>
                          <span
                            className={`inline-block px-1.5 py-0.5 rounded-[3px] text-[11px] font-bold border ${
                              user.role === 'owner'
                                ? 'bg-[var(--brand-tint)] text-[var(--brand)] border-[#9fb3c8]'
                                : 'bg-[#F5F6F6] text-[#333333] border-[#CDD4D1]'
                            }`}
                          >
                            {user.role === 'owner' ? 'オーナー' : '管理者'}
                          </span>
                          <span
                            className={`inline-block px-1.5 py-0.5 rounded-[3px] text-[11px] font-bold border ${
                              user.isActive
                                ? 'bg-[#EEF8F4] text-[#16835B] border-[#7fb091]'
                                : 'bg-[#FFF9EE] text-[#8A5A00] border-[#E5C98B]'
                            }`}
                          >
                            {user.isActive ? '有効' : '停止中'}
                          </span>
                          {self && (
                            <span className="inline-block px-1.5 py-0.5 rounded-[3px] text-[11px] font-bold bg-[#333333] text-white border border-[#333333]">
                              ログイン中
                            </span>
                          )}
                        </div>
                        <div className="text-[13px] text-[#222222] break-words [overflow-wrap:anywhere]">
                          {user.email}
                        </div>
                        <div className="text-[12px] text-[#222222] tabular-nums">
                          最終ログイン:{' '}
                          {user.lastLoginAt ? formatJaDateTime(user.lastLoginAt) : '未ログイン'}
                        </div>
                      </div>
                    </div>

                    <div className="flex flex-wrap items-center gap-1.5 shrink-0 w-full sm:w-auto">
                      {callerIsOwner && !lockedOwnerForNonOwner && (
                        <select
                          aria-label={`${user.email} の権限`}
                          value={user.role}
                          disabled={rowBusy || isLastActiveOwner}
                          onChange={(e) =>
                            handleChangeRole(user, e.target.value as AdminUserRole)
                          }
                          className="glass-input h-8 px-2 rounded-[3px] text-[12px] text-[#222222] disabled:opacity-50 cursor-pointer"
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
                        className="h-8 px-2.5 rounded-[3px] text-[12px] font-bold text-[#222222] bg-white border border-[#8B9793] hover:bg-[#ECEFEE] disabled:opacity-50 cursor-pointer whitespace-nowrap"
                      >
                        パスワード変更
                      </button>

                      <button
                        type="button"
                        disabled={rowBusy || self || isLastActiveOwner || lockedOwnerForNonOwner}
                        onClick={() => handleToggleActive(user)}
                        className="h-8 px-2.5 rounded-[3px] text-[12px] font-bold text-[#222222] bg-white border border-[#8B9793] hover:bg-[#ECEFEE] disabled:opacity-45 disabled:cursor-not-allowed cursor-pointer whitespace-nowrap"
                      >
                        {user.isActive ? '停止する' : '有効化する'}
                      </button>

                      <button
                        type="button"
                        disabled={rowBusy || self || isLastActiveOwner || lockedOwnerForNonOwner}
                        onClick={() => setConfirmDeleteUser(user)}
                        aria-label={`${user.email} を削除`}
                        className="h-8 px-2.5 rounded-[3px] text-[12px] font-bold text-[#B42323] bg-white border border-[#C83232] hover:bg-[#FDF2F2] disabled:opacity-35 disabled:cursor-not-allowed cursor-pointer whitespace-nowrap"
                      >
                        削除
                      </button>
                    </div>
                  </div>

                  {resetTargetId === user.id && (
                    <div className="pt-3 border-t border-[#D9DEDC] flex flex-col sm:flex-row gap-2">
                      <div className="flex flex-1 gap-1.5">
                        <input
                          type={showResetPassword ? 'text' : 'password'}
                          autoComplete="new-password"
                          value={resetPassword}
                          onChange={(e) => setResetPassword(e.target.value)}
                          placeholder="新しいパスワード（8文字以上）"
                          className="glass-input flex-1 h-8 px-3 rounded-[3px] text-[13px] text-[#222222] placeholder:text-[#666666]"
                        />
                        <button
                          type="button"
                          onClick={() => setShowResetPassword((p) => !p)}
                          className="h-8 px-2.5 rounded-[3px] border border-[#8B9793] bg-white text-[12px] font-bold text-[#222222] hover:bg-[#ECEFEE] cursor-pointer whitespace-nowrap"
                        >
                          {showResetPassword ? '隠す' : '表示'}
                        </button>
                      </div>
                      <div className="flex items-center gap-1.5">
                        <button
                          type="button"
                          onClick={() => {
                            setResetTargetId(null);
                            setResetPassword('');
                          }}
                          className="h-8 px-3 text-[12px] font-bold text-[#222222] bg-white border border-[#8B9793] rounded-[3px] hover:bg-[#ECEFEE] cursor-pointer"
                        >
                          キャンセル
                        </button>
                        <button
                          type="button"
                          disabled={rowBusy}
                          onClick={() => handleSaveResetPassword(user)}
                          className="h-8 px-3.5 text-[12px] font-bold text-white bg-[var(--brand)] rounded-[3px] hover:bg-[var(--brand-dark)] disabled:opacity-60 cursor-pointer"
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
        <div className="p-3.5 rounded-[3px] border border-[#C83232] bg-[#FDF2F2] space-y-3">
          <p className="text-[13px] font-bold text-[#B42323]">
            「{confirmDeleteUser.email}」を削除しますか？この操作は取り消せません。
          </p>
          <div className="flex items-center justify-end gap-2">
            <button
              type="button"
              onClick={() => setConfirmDeleteUser(null)}
              className="h-8 px-3.5 text-[12px] font-bold text-[#222222] bg-white border border-[#8B9793] rounded-[3px] hover:bg-[#ECEFEE] cursor-pointer"
            >
              キャンセル
            </button>
            <button
              type="button"
              disabled={busyId === confirmDeleteUser.id}
              onClick={handleDeleteUser}
              className="h-8 px-4 text-[12px] font-bold text-white bg-[#B42323] rounded-[3px] hover:bg-[#800000] disabled:opacity-60 cursor-pointer"
            >
              {busyId === confirmDeleteUser.id ? '削除中...' : '削除を実行'}
            </button>
          </div>
        </div>
      )}

      {/* Add new admin user form */}
      <form
        onSubmit={handleCreateUser}
        className="border border-[#A8B3AF] bg-[#F9FAFA] rounded-[3px] p-4 space-y-3.5"
      >
        <h3 className="text-[13px] font-bold text-[#222222] border-l-4 border-[var(--brand)] pl-2">
          新規ユーザーを追加
        </h3>

        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
          <div>
            <label
              htmlFor="new-user-email"
              className="block text-[12px] font-bold text-[#222222] mb-1"
            >
              メールアドレス（必須）
            </label>
            <input
              id="new-user-email"
              type="email"
              value={newEmail}
              onChange={(e) => setNewEmail(e.target.value)}
              placeholder="name@example.com"
              className="glass-input w-full h-9 px-3 rounded-[3px] text-[13px] text-[#222222] placeholder:text-[#666666]"
            />
          </div>

          <div>
            <label
              htmlFor="new-user-name"
              className="block text-[12px] font-bold text-[#222222] mb-1"
            >
              表示名
            </label>
            <input
              id="new-user-name"
              type="text"
              value={newDisplayName}
              onChange={(e) => setNewDisplayName(e.target.value)}
              placeholder="例: 担当者名"
              className="glass-input w-full h-9 px-3 rounded-[3px] text-[13px] text-[#222222] placeholder:text-[#666666]"
            />
          </div>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-12 gap-3">
          <div className="sm:col-span-4">
            <label
              htmlFor="new-user-role"
              className="block text-[12px] font-bold text-[#222222] mb-1"
            >
              権限
            </label>
            <select
              id="new-user-role"
              value={callerIsOwner ? newRole : 'admin'}
              disabled={!callerIsOwner}
              onChange={(e) => setNewRole(e.target.value as AdminUserRole)}
              className="glass-input w-full h-9 px-2.5 rounded-[3px] text-[13px] text-[#222222]"
            >
              <option value="admin">管理者</option>
              {callerIsOwner && <option value="owner">オーナー</option>}
            </select>
          </div>

          <div className="sm:col-span-8">
            <label
              htmlFor="new-user-password"
              className="block text-[12px] font-bold text-[#222222] mb-1"
            >
              初期パスワード（8文字以上・必須）
            </label>
            <div className="flex gap-1.5">
              <input
                id="new-user-password"
                type={showNewPassword ? 'text' : 'password'}
                autoComplete="new-password"
                value={newPassword}
                onChange={(e) => setNewPassword(e.target.value)}
                placeholder="8文字以上で入力"
                className="glass-input flex-1 h-9 px-3 rounded-[3px] text-[13px] text-[#222222] placeholder:text-[#666666]"
              />
              <button
                type="button"
                onClick={() => setShowNewPassword((p) => !p)}
                className="h-9 px-3 rounded-[3px] border border-[#8B9793] bg-white text-[12px] font-bold text-[#222222] hover:bg-[#ECEFEE] cursor-pointer whitespace-nowrap"
              >
                {showNewPassword ? '隠す' : '表示'}
              </button>
            </div>
          </div>
        </div>

        <div className="flex items-center justify-end gap-2 pt-1">
          {onClose && (
            <button
              type="button"
              onClick={onClose}
              className="h-9 px-4 text-[13px] font-bold text-[#222222] bg-white border border-[#8B9793] rounded-[3px] hover:bg-[#ECEFEE] cursor-pointer"
            >
              閉じる
            </button>
          )}
          <button
            type="submit"
            disabled={creating}
            className="h-9 px-5 text-[13px] font-bold text-white bg-[var(--brand)] rounded-[3px] hover:bg-[var(--brand-dark)] disabled:opacity-60 cursor-pointer"
          >
            {creating ? '追加中...' : 'ユーザーを追加する'}
          </button>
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

export function UserManagementModal({
  open,
  token,
  currentUserEmail,
  currentUserRole = 'admin',
  onClose,
  onUsersUpdated,
}: UserManagementModalProps) {
  if (!open) return null;

  return (
    <div
      className="fixed inset-0 z-50 bg-black/45 flex items-end sm:items-center justify-center sm:p-4"
      role="dialog"
      aria-modal="true"
      aria-labelledby="user-mgmt-modal-title"
      onMouseDown={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div className="bg-white border border-[#D9DEDC] shadow-[0_8px_24px_rgba(0,0,0,0.12)] rounded-[3px] max-w-3xl w-full max-h-[92dvh] overflow-y-auto p-4 sm:p-6 pb-safe">
        <UserManagementPanel
          active={open}
          token={token}
          currentUserEmail={currentUserEmail}
          currentUserRole={currentUserRole}
          onClose={onClose}
          onUsersUpdated={onUsersUpdated}
        />
      </div>
    </div>
  );
}
