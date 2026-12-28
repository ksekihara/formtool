import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Check,
  Copy,
  Globe,
  RefreshCw,
  Search,
  Trash2,
  UserPlus,
  Users,
  X,
} from 'lucide-react';
import { UserAvatar } from './UserAvatar';
import { TopLoadingTrigger } from './TopLoadingBar';
import { buildShareUrl, workspaceApi } from '../lib/workspaceApi';
import type {
  WorkspaceCollaboratorUser,
  WorkspaceCollaboratorView,
  WorkspaceResourceType,
} from '../types/workspace';

interface WorkspaceShareModalProps {
  token?: string | null;
  resourceType?: WorkspaceResourceType;
  resourceId?: string;
  title: string;
  shareEnabled: boolean;
  shareToken: string | null;
  busy?: boolean;
  initialTab?: 'portal' | 'external';
  hideExternalTab?: boolean;
  // Optional file-specific external share options
  hasSharePassword?: boolean;
  shareExpiresAt?: string | null;
  downloadCount?: number;
  onUpdateFileShare?: (patch: {
    sharePassword?: string;
    clearSharePassword?: boolean;
    shareExpiresAt?: string | null;
  }) => Promise<void>;
  onClose: () => void;
  onToggleEnabled: (enabled: boolean) => Promise<void>;
  onRegenerate?: () => Promise<void>;
  onUpdateCustomSlug?: (slug: string) => Promise<void>;
  onCollaboratorsChanged?: (count: number) => void;
}

export function WorkspaceShareModal({
  token = null,
  resourceType,
  resourceId,
  title,
  shareEnabled,
  shareToken,
  busy = false,
  initialTab = 'portal',
  hideExternalTab = false,
  hasSharePassword,
  shareExpiresAt,
  downloadCount,
  onUpdateFileShare,
  onClose,
  onToggleEnabled,
  onRegenerate,
  onUpdateCustomSlug,
  onCollaboratorsChanged,
}: WorkspaceShareModalProps) {
  const canUsePortalTab = Boolean(resourceType && resourceId);
  const [tab, setTab] = useState<'portal' | 'external'>(
    canUsePortalTab ? initialTab : 'external'
  );
  const [copied, setCopied] = useState(false);
  const [customSlug, setCustomSlug] = useState(shareToken || '');
  const [slugError, setSlugError] = useState<string | null>(null);
  const [slugSaved, setSlugSaved] = useState(false);

  // Portal collaborators state
  const [loadingCollabs, setLoadingCollabs] = useState(false);
  const [collaborators, setCollaborators] = useState<WorkspaceCollaboratorView[]>([]);
  const [availableUsers, setAvailableUsers] = useState<WorkspaceCollaboratorUser[]>([]);
  const [canManage, setCanManage] = useState(true);
  const [ownerUserId, setOwnerUserId] = useState<string | null>(null);
  const [userSearch, setUserSearch] = useState('');
  const [addRole, setAddRole] = useState<'editor' | 'viewer'>('editor');
  const [collabBusy, setCollabBusy] = useState(false);
  const [collabError, setCollabError] = useState<string | null>(null);

  // File external share fields
  const [pwInput, setPwInput] = useState('');
  const [expiryInput, setExpiryInput] = useState(
    shareExpiresAt ? shareExpiresAt.slice(0, 10) : ''
  );

  useEffect(() => {
    setExpiryInput(shareExpiresAt ? shareExpiresAt.slice(0, 10) : '');
  }, [shareExpiresAt]);

  useEffect(() => {
    setCustomSlug(shareToken || '');
  }, [shareToken]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose]);

  const onCollaboratorsChangedRef = useRef(onCollaboratorsChanged);
  useEffect(() => {
    onCollaboratorsChangedRef.current = onCollaboratorsChanged;
  }, [onCollaboratorsChanged]);

  const lastReportedCountRef = useRef<number | null>(null);
  const loadedKeyRef = useRef<string>('');

  const loadCollaborators = useCallback(async () => {
    if (!resourceType || !resourceId) return;
    const key = `${resourceType}:${resourceId}`;
    const isInitialForKey = loadedKeyRef.current !== key;
    if (isInitialForKey) setLoadingCollabs(true);
    setCollabError(null);
    try {
      const res = await workspaceApi.getCollaborators(token, resourceType, resourceId);
      const list = res.collaborators || [];
      loadedKeyRef.current = key;
      setCollaborators(list);
      setAvailableUsers(res.availableUsers || []);
      setCanManage(res.canManage);
      setOwnerUserId(res.ownerUserId);
      if (lastReportedCountRef.current !== list.length) {
        lastReportedCountRef.current = list.length;
        onCollaboratorsChangedRef.current?.(list.length);
      }
    } catch (err) {
      setCollabError(err instanceof Error ? err.message : '共有メンバーの読み込みに失敗しました。');
    } finally {
      if (isInitialForKey) setLoadingCollabs(false);
    }
  }, [token, resourceType, resourceId]);

  useEffect(() => {
    lastReportedCountRef.current = null;
    if (canUsePortalTab) {
      void loadCollaborators();
    }
  }, [canUsePortalTab, loadCollaborators]);

  const ownerUser = useMemo(
    () => availableUsers.find((u) => u.id === ownerUserId) || null,
    [availableUsers, ownerUserId]
  );

  const candidateUsers = useMemo(() => {
    const existingIds = new Set(collaborators.map((c) => c.userId));
    if (ownerUserId) existingIds.add(ownerUserId);
    const q = userSearch.trim().toLowerCase();
    return availableUsers
      .filter((u) => !existingIds.has(u.id))
      .filter((u) =>
        q
          ? u.displayName.toLowerCase().includes(q) || u.email.toLowerCase().includes(q)
          : true
      );
  }, [availableUsers, collaborators, ownerUserId, userSearch]);

  const handleAddCollaborator = async (userId: string) => {
    if (!resourceType || !resourceId) return;
    setCollabBusy(true);
    setCollabError(null);
    try {
      const res = await workspaceApi.addCollaborator(token, resourceType, resourceId, {
        userId,
        role: addRole,
      });
      setCollaborators((prev) => {
        const next = prev.some((c) => c.userId === userId)
          ? prev.map((c) => (c.userId === userId ? res.collaborator : c))
          : [...prev, res.collaborator];
        lastReportedCountRef.current = next.length;
        onCollaboratorsChangedRef.current?.(next.length);
        return next;
      });
      setUserSearch('');
    } catch (err) {
      setCollabError(err instanceof Error ? err.message : '追加に失敗しました。');
    } finally {
      setCollabBusy(false);
    }
  };

  const handleRoleChange = async (userId: string, role: 'editor' | 'viewer') => {
    if (!resourceType || !resourceId) return;
    setCollabBusy(true);
    try {
      await workspaceApi.updateCollaboratorRole(token, resourceType, resourceId, userId, role);
      setCollaborators((prev) =>
        prev.map((c) => (c.userId === userId ? { ...c, role } : c))
      );
    } catch (err) {
      setCollabError(err instanceof Error ? err.message : '権限の変更に失敗しました。');
    } finally {
      setCollabBusy(false);
    }
  };

  const handleRemoveCollaborator = async (userId: string) => {
    if (!resourceType || !resourceId) return;
    setCollabBusy(true);
    try {
      await workspaceApi.removeCollaborator(token, resourceType, resourceId, userId);
      setCollaborators((prev) => {
        const next = prev.filter((c) => c.userId !== userId);
        lastReportedCountRef.current = next.length;
        onCollaboratorsChangedRef.current?.(next.length);
        return next;
      });
    } catch (err) {
      setCollabError(err instanceof Error ? err.message : '解除に失敗しました。');
    } finally {
      setCollabBusy(false);
    }
  };

  const url = shareToken ? buildShareUrl(shareToken) : '';

  const handleCopy = async () => {
    if (!url) return;
    try {
      await navigator.clipboard.writeText(url);
    } catch {
      const ta = document.createElement('textarea');
      ta.value = url;
      ta.className = 'sr-only';
      document.body.appendChild(ta);
      ta.select();
      document.execCommand('copy');
      ta.remove();
    }
    setCopied(true);
    window.setTimeout(() => setCopied(false), 1800);
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center p-3 sm:p-4 bg-black/45 no-print"
      onMouseDown={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-label="共有設定"
        className="w-full max-w-lg max-h-[90dvh] flex flex-col bg-white rounded-[3px] border border-[#9FB0A8] shadow-[0_14px_38px_rgba(0,0,0,0.22)] overflow-hidden"
      >
        {/* Header */}
        <div className="shrink-0 px-4 py-3 border-b border-[#DCE3DF] flex items-center justify-between gap-2 bg-[#F4F8F6]">
          <div className="min-w-0">
            <h2 className="text-[14.5px] font-bold text-[#111111] truncate">
              「{title}」を共有
            </h2>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="閉じる"
            className="w-8 h-8 rounded-full hover:bg-[#E2E8E5] inline-flex items-center justify-center text-[#333333] shrink-0 cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Tabs */}
        {canUsePortalTab && !hideExternalTab && (
          <div className="shrink-0 flex border-b border-[#DCE3DF] bg-white">
            <button
              type="button"
              onClick={() => setTab('portal')}
              className={`flex-1 h-10 text-[12.5px] font-bold inline-flex items-center justify-center gap-1.5 border-b-2 transition-colors cursor-pointer ${
                tab === 'portal'
                  ? 'border-[var(--brand)] text-[var(--brand)] bg-[#F7FAF8]'
                  : 'border-transparent text-[#555555] hover:bg-[#F5F8F6]'
              }`}
            >
              <Users className="w-4 h-4" />
              ポータル内ユーザーと共有
              {collaborators.length > 0 && (
                <span className="text-[11px] tabular-nums opacity-80">({collaborators.length})</span>
              )}
            </button>
            <button
              type="button"
              onClick={() => setTab('external')}
              className={`flex-1 h-10 text-[12.5px] font-bold inline-flex items-center justify-center gap-1.5 border-b-2 transition-colors cursor-pointer ${
                tab === 'external'
                  ? 'border-[var(--brand)] text-[var(--brand)] bg-[#F7FAF8]'
                  : 'border-transparent text-[#555555] hover:bg-[#F5F8F6]'
              }`}
            >
              <Globe className="w-4 h-4" />
              外部共有リンク
            </button>
          </div>
        )}

        {/* Body */}
        <div className="flex-1 overflow-y-auto p-4 sm:p-5 space-y-4 min-h-[260px]">
          {tab === 'portal' && canUsePortalTab ? (
            <>
              {collabError && (
                <div className="px-3 py-2 rounded-[3px] border border-[#E5B8B8] bg-[#FDF2F2] text-[12px] text-[#A82020]">
                  {collabError}
                </div>
              )}

              {/* Add user picker */}
              {canManage && (
                <div className="space-y-2">
                  <div className="flex items-center gap-2">
                    <div className="relative flex-1 min-w-0">
                      <Search className="w-3.5 h-3.5 text-[#7A8781] absolute left-2.5 top-1/2 -translate-y-1/2 pointer-events-none" />
                      <input
                        type="search"
                        value={userSearch}
                        onChange={(e) => setUserSearch(e.target.value)}
                        placeholder="ポータルユーザーを名前・メールで検索"
                        className="w-full h-9 pl-8 pr-2.5 rounded-[3px] border border-[#C4D0CA] text-[12.5px] focus:outline-none focus:border-[var(--brand)]"
                      />
                    </div>
                    <select
                      aria-label="追加する権限"
                      value={addRole}
                      onChange={(e) => setAddRole(e.target.value as 'editor' | 'viewer')}
                      className="h-9 px-2 rounded-[3px] border border-[#C4D0CA] bg-white text-[12px] font-semibold shrink-0 cursor-pointer"
                    >
                      <option value="editor">編集可能</option>
                      <option value="viewer">閲覧のみ</option>
                    </select>
                  </div>

                  {candidateUsers.length > 0 && (
                    <div className="border border-[#DCE3DF] rounded-[3px] divide-y divide-[#EEF2F0] max-h-40 overflow-y-auto">
                      {candidateUsers.map((u) => (
                        <div
                          key={u.id}
                          className="px-3 py-2 flex items-center justify-between gap-2 hover:bg-[#F5F8F6]"
                        >
                          <div className="flex items-center gap-2.5 min-w-0">
                            <UserAvatar
                              displayName={u.displayName}
                              email={u.email}
                              avatarUrl={u.avatarUrl}
                              size="xs"
                            />
                            <div className="min-w-0">
                              <div className="text-[12.5px] font-semibold text-[#111111] truncate">
                                {u.displayName}
                              </div>
                              <div className="text-[11px] text-[#666666] truncate">{u.email}</div>
                            </div>
                          </div>
                          <button
                            type="button"
                            disabled={collabBusy}
                            onClick={() => void handleAddCollaborator(u.id)}
                            className="h-7 px-2.5 rounded-[3px] bg-[var(--brand)] hover:bg-[var(--brand-dark)] text-white text-[11.5px] font-bold inline-flex items-center gap-1 shrink-0 cursor-pointer disabled:opacity-50"
                          >
                            <UserPlus className="w-3 h-3" />
                            追加
                          </button>
                        </div>
                      ))}
                    </div>
                  )}
                  {!loadingCollabs && candidateUsers.length === 0 && availableUsers.length > 1 && (
                    <p className="text-[11.5px] text-[#666666]">
                      {userSearch
                        ? '一致するユーザーはいません。'
                        : 'すべての有効なポータルユーザーが追加済みです。'}
                    </p>
                  )}
                  {!loadingCollabs && availableUsers.length <= 1 && (
                    <p className="text-[11.5px] text-[#666666]">
                      共有できる他のポータルユーザーがいません。「各種設定 → 管理者ユーザー」から追加できます。
                    </p>
                  )}
                </div>
              )}

              {/* Current Members */}
              <div className="space-y-1.5">
                <div className="text-[12px] font-bold text-[#444444]">アクセスできるユーザー</div>
                {loadingCollabs ? (
                  <TopLoadingTrigger />
                ) : (
                  <div className="border border-[#DCE3DF] rounded-[3px] divide-y divide-[#EEF2F0]">
                    {ownerUser && (
                      <div className="px-3 py-2.5 flex items-center justify-between gap-2 bg-[#FBFDFC]">
                        <div className="flex items-center gap-2.5 min-w-0">
                          <UserAvatar
                            displayName={ownerUser.displayName}
                            email={ownerUser.email}
                            avatarUrl={ownerUser.avatarUrl}
                            size="sm"
                          />
                          <div className="min-w-0">
                            <div className="text-[12.5px] font-bold text-[#111111] truncate">
                              {ownerUser.displayName}
                            </div>
                            <div className="text-[11px] text-[#666666] truncate">
                              {ownerUser.email}
                            </div>
                          </div>
                        </div>
                        <span className="text-[11.5px] font-bold text-[#555555] shrink-0">
                          オーナー
                        </span>
                      </div>
                    )}
                    {collaborators.length === 0 ? (
                      <div className="px-3 py-4 text-center text-[12px] text-[#666666]">
                        まだ他のポータルユーザーとは共有されていません。
                      </div>
                    ) : (
                      collaborators.map((c) => (
                        <div
                          key={c.userId}
                          className="px-3 py-2.5 flex items-center justify-between gap-2"
                        >
                          <div className="flex items-center gap-2.5 min-w-0">
                            <UserAvatar
                              displayName={c.displayName}
                              email={c.email}
                              avatarUrl={c.avatarUrl}
                              size="sm"
                            />
                            <div className="min-w-0">
                              <div className="text-[12.5px] font-semibold text-[#111111] truncate">
                                {c.displayName}
                              </div>
                              <div className="text-[11px] text-[#666666] truncate">{c.email}</div>
                            </div>
                          </div>
                          <div className="flex items-center gap-1.5 shrink-0">
                            {canManage ? (
                              <>
                                <select
                                  aria-label={`${c.displayName}の権限`}
                                  value={c.role}
                                  disabled={collabBusy}
                                  onChange={(e) =>
                                    void handleRoleChange(
                                      c.userId,
                                      e.target.value as 'editor' | 'viewer'
                                    )
                                  }
                                  className="h-8 px-2 rounded-[3px] border border-[#C4D0CA] bg-white text-[11.5px] font-semibold cursor-pointer"
                                >
                                  <option value="editor">編集可能</option>
                                  <option value="viewer">閲覧のみ</option>
                                </select>
                                <button
                                  type="button"
                                  disabled={collabBusy}
                                  aria-label="共有解除"
                                  onClick={() => void handleRemoveCollaborator(c.userId)}
                                  className="h-8 w-8 rounded-full hover:bg-[#FDF2F2] text-[#888888] hover:text-[#C83232] inline-flex items-center justify-center cursor-pointer"
                                >
                                  <Trash2 className="w-3.5 h-3.5" />
                                </button>
                              </>
                            ) : (
                              <span className="text-[11.5px] font-semibold text-[#555555]">
                                {c.role === 'editor' ? '編集可能' : '閲覧のみ'}
                              </span>
                            )}
                          </div>
                        </div>
                      ))
                    )}
                  </div>
                )}
              </div>
            </>
          ) : (
            <>
              <p className="text-[12.5px] text-[#555555] leading-relaxed">
                外部向けの閲覧専用リンクを発行できます。リンクを知っている人はログインなしで閲覧・印刷できます。
              </p>

              <label className="flex items-center justify-between gap-3 p-3 rounded-[3px] border border-[#C4D0CA] bg-[#FBFDFC] cursor-pointer">
                <span className="text-[13px] font-bold text-[#111111]">外部共有リンクを有効にする</span>
                <input
                  type="checkbox"
                  checked={shareEnabled}
                  disabled={busy || (canUsePortalTab && !canManage)}
                  onChange={(e) => void onToggleEnabled(e.target.checked)}
                  className="w-4 h-4 accent-[var(--brand)] cursor-pointer"
                />
              </label>

              {shareEnabled && shareToken && (
                <div className="space-y-3">
                  <div className="flex items-stretch gap-2">
                    <input
                      type="text"
                      readOnly
                      value={url}
                      onFocus={(e) => e.currentTarget.select()}
                      className="flex-1 min-w-0 h-10 px-2.5 rounded-[3px] border border-[#C4D0CA] bg-[#F4F6F5] text-[12px] text-[#222222]"
                    />
                    <button
                      type="button"
                      onClick={() => void handleCopy()}
                      className="h-10 px-3 rounded-[3px] bg-[var(--brand)] hover:bg-[var(--brand-dark)] text-white text-[12px] font-bold inline-flex items-center gap-1.5 shrink-0 cursor-pointer"
                    >
                      {copied ? (
                        <>
                          <Check className="w-3.5 h-3.5" />
                          済
                        </>
                      ) : (
                        <>
                          <Copy className="w-3.5 h-3.5" />
                          コピー
                        </>
                      )}
                    </button>
                  </div>

                  {/* Optional Custom Link Slug (Pages) */}
                  {onUpdateCustomSlug && (!canUsePortalTab || canManage) && (
                    <div className="space-y-1.5 pt-2 border-t border-[#E7ECE9]">
                      <label className="text-[12px] font-bold text-[#333333] block">
                        リンクURLを任意設定（半角英小文字・数字・ハイフン・アンダースコア / 3〜64文字）
                      </label>
                      <div className="flex items-stretch gap-1.5">
                        <span className="h-9 px-2 rounded-[3px] border border-[#DCE3DF] bg-[#F4F6F5] text-[12px] text-[#555555] inline-flex items-center shrink-0">
                          /shared/
                        </span>
                        <input
                          type="text"
                          value={customSlug}
                          onChange={(e) => {
                            setCustomSlug(e.target.value);
                            setSlugError(null);
                            setSlugSaved(false);
                          }}
                          placeholder="例: company-guide"
                          className="flex-1 min-w-0 h-9 px-2.5 rounded-[3px] border border-[#C4D0CA] text-[12.5px] font-mono focus:outline-none focus:border-[var(--brand)]"
                        />
                        <button
                          type="button"
                          disabled={busy || !customSlug.trim() || customSlug.trim().toLowerCase() === (shareToken || '').toLowerCase()}
                          onClick={async () => {
                            const cleaned = customSlug.trim().toLowerCase();
                            if (!/^[a-z0-9][a-z0-9_-]{2,63}$/.test(cleaned)) {
                              setSlugError('半角英小文字・数字で始まり、3〜64文字の英小文字・数字・-・_のみ使えます。');
                              return;
                            }
                            setSlugError(null);
                            try {
                              await onUpdateCustomSlug(cleaned);
                              setSlugSaved(true);
                              window.setTimeout(() => setSlugSaved(false), 2000);
                            } catch (err) {
                              setSlugError(
                                err instanceof Error ? err.message : 'リンクURLの変更に失敗しました。'
                              );
                            }
                          }}
                          className="h-9 px-3 rounded-[3px] border border-[var(--brand)] text-[var(--brand)] hover:bg-[var(--brand-tint)] text-[12px] font-bold shrink-0 cursor-pointer disabled:opacity-40"
                        >
                          {slugSaved ? '変更済' : '設定'}
                        </button>
                      </div>
                      {slugError && (
                        <p className="text-[11.5px] text-[#C83232]">{slugError}</p>
                      )}
                    </div>
                  )}

                  {/* Optional Password / Expiry for files */}
                  {onUpdateFileShare && (
                    <div className="space-y-3 pt-2 border-t border-[#E7ECE9]">
                      <div className="space-y-1.5">
                        <div className="flex items-center justify-between">
                          <label className="text-[12px] font-bold text-[#333333]">
                            閲覧パスワード（任意）
                          </label>
                          {hasSharePassword && (
                            <button
                              type="button"
                              disabled={busy}
                              onClick={() => void onUpdateFileShare({ clearSharePassword: true })}
                              className="text-[11px] font-semibold text-[#C83232] hover:underline cursor-pointer"
                            >
                              解除する
                            </button>
                          )}
                        </div>
                        <div className="flex gap-2">
                          <input
                            type="password"
                            value={pwInput}
                            onChange={(e) => setPwInput(e.target.value)}
                            placeholder={
                              hasSharePassword
                                ? '設定済（変更する場合のみ入力）'
                                : 'パスワードを設定'
                            }
                            className="flex-1 h-9 px-2.5 rounded-[3px] border border-[#C4D0CA] text-[12.5px]"
                          />
                          <button
                            type="button"
                            disabled={busy || !pwInput.trim()}
                            onClick={async () => {
                              await onUpdateFileShare({ sharePassword: pwInput.trim() });
                              setPwInput('');
                            }}
                            className="h-9 px-3 rounded-[3px] border border-[var(--brand)] text-[var(--brand)] text-[12px] font-bold disabled:opacity-40 cursor-pointer"
                          >
                            設定
                          </button>
                        </div>
                      </div>

                      <div className="space-y-1.5">
                        <div className="flex items-center justify-between">
                          <label className="text-[12px] font-bold text-[#333333]">
                            有効期限（任意）
                          </label>
                          {shareExpiresAt && (
                            <button
                              type="button"
                              disabled={busy}
                              onClick={async () => {
                                setExpiryInput('');
                                await onUpdateFileShare({ shareExpiresAt: null });
                              }}
                              className="text-[11px] font-semibold text-[#666666] hover:underline cursor-pointer"
                            >
                              無期限にする
                            </button>
                          )}
                        </div>
                        <div className="flex gap-2">
                          <input
                            type="date"
                            value={expiryInput}
                            onChange={(e) => setExpiryInput(e.target.value)}
                            className="flex-1 h-9 px-2.5 rounded-[3px] border border-[#C4D0CA] text-[12.5px] tabular-nums"
                          />
                          <button
                            type="button"
                            disabled={busy || !expiryInput}
                            onClick={() =>
                              void onUpdateFileShare({
                                shareExpiresAt: `${expiryInput}T23:59:59.000Z`,
                              })
                            }
                            className="h-9 px-3 rounded-[3px] border border-[var(--brand)] text-[var(--brand)] text-[12px] font-bold disabled:opacity-40 cursor-pointer"
                          >
                            保存
                          </button>
                        </div>
                      </div>

                      {typeof downloadCount === 'number' && (
                        <div className="text-[11.5px] text-[#555555] tabular-nums">
                          ダウンロード回数：{downloadCount}回
                        </div>
                      )}
                    </div>
                  )}

                  {onRegenerate && (!canUsePortalTab || canManage) && (
                    <button
                      type="button"
                      disabled={busy}
                      onClick={() => void onRegenerate()}
                      className="h-8 px-2.5 rounded-[3px] border border-[#C4D0CA] hover:bg-[#F5F8F6] text-[11.5px] font-semibold text-[#444444] inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-50"
                    >
                      <RefreshCw className="w-3.5 h-3.5" />
                      リンクURLを再発行（旧URLは無効化）
                    </button>
                  )}
                </div>
              )}
            </>
          )}
        </div>

        {/* Footer */}
        <div className="shrink-0 px-4 py-3 border-t border-[#DCE3DF] bg-[#FBFDFC] flex justify-end">
          <button
            type="button"
            onClick={onClose}
            className="h-9 px-4 rounded-[3px] bg-[var(--brand)] hover:bg-[var(--brand-dark)] text-white text-[12.5px] font-bold cursor-pointer"
          >
            完了
          </button>
        </div>
      </div>
    </div>
  );
}
