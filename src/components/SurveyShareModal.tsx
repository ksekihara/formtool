import { useEffect, useMemo, useRef, useState } from 'react';
import { AnimatePresence, motion } from 'motion/react';
import {
  AlertCircle,
  Check,
  ChevronDown,
  Clock,
  Globe,
  Link2,
  Loader2,
  Lock,
  RotateCcw,
  Search,
  SlidersHorizontal,
  Trash2,
  UserPlus,
  X,
} from 'lucide-react';
import { api } from '../lib/api';
import {
  formatCollaboratorRoleLabel,
  getPermissionsForRolePreset,
  resolveRoleFromPermissions,
} from '../lib/surveyUtils';
import type {
  AdminUserRole,
  SurveyCollaboratorPermissions,
  SurveyCollaboratorRole,
  SurveyCollaboratorView,
  SurveyStatus,
} from '../types/survey';
import { UserAvatar } from './UserAvatar';

interface SurveyShareModalProps {
  open: boolean;
  token: string | null;
  surveyId: string;
  surveyTitle: string;
  surveySlug?: string;
  surveyStatus?: SurveyStatus;
  currentUserEmail?: string;
  onClose: () => void;
  onCollaboratorsChanged?: () => void;
}

interface AvailableAdminUser {
  id: string;
  email: string;
  displayName: string;
  avatarUrl?: string | null;
  role: AdminUserRole;
}

interface PendingAddition {
  userId?: string;
  email: string;
  displayName: string;
  avatarUrl?: string | null;
  permissions: SurveyCollaboratorPermissions;
}

const EASE_OUT_EXPO: [number, number, number, number] = [0.16, 1, 0.3, 1];
const STRICT_EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

const ROLE_PRESET_OPTIONS: {
  value: Exclude<SurveyCollaboratorRole, 'owner' | 'custom'>;
  label: string;
  desc: string;
}[] = [
  { value: 'manager', label: '共同管理者', desc: '編集・集計閲覧・共有管理' },
  { value: 'editor', label: '編集者', desc: '設問編集・集計閲覧' },
  { value: 'editor_only', label: '編集のみ', desc: '設問の編集のみ' },
  { value: 'viewer', label: '閲覧のみ', desc: '集計結果の閲覧のみ' },
];

function permissionsEqual(
  a: SurveyCollaboratorPermissions,
  b: SurveyCollaboratorPermissions
): boolean {
  return (
    a.canEdit === b.canEdit &&
    a.canViewResults === b.canViewResults &&
    a.canManageShare === b.canManageShare
  );
}

export function SurveyShareModal({
  open,
  token,
  surveyId,
  surveyTitle,
  surveySlug,
  surveyStatus,
  currentUserEmail,
  onClose,
  onCollaboratorsChanged,
}: SurveyShareModalProps) {
  const [collaborators, setCollaborators] = useState<SurveyCollaboratorView[]>([]);
  const [canManage, setCanManage] = useState(false);
  const [availableUsers, setAvailableUsers] = useState<AvailableAdminUser[]>([]);
  const [loading, setLoading] = useState(false);
  const [saving, setSaving] = useState(false);

  const [query, setQuery] = useState('');
  const [dropdownOpen, setDropdownOpen] = useState(false);
  const [newInvitePreset, setNewInvitePreset] =
    useState<Exclude<SurveyCollaboratorRole, 'owner' | 'custom'>>('editor');

  const [pendingAdds, setPendingAdds] = useState<PendingAddition[]>([]);
  const [pendingUpdates, setPendingUpdates] = useState<
    Record<string, SurveyCollaboratorPermissions>
  >({});
  const [pendingRemovals, setPendingRemovals] = useState<string[]>([]);
  const [expandedUserKey, setExpandedUserKey] = useState<string | null>(null);

  const [copiedTarget, setCopiedTarget] = useState<'editor' | 'respondent' | null>(null);
  const [error, setError] = useState<string | null>(null);
  const searchAreaRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    if (!dropdownOpen) return;
    const onPointerDown = (e: MouseEvent) => {
      if (searchAreaRef.current && !searchAreaRef.current.contains(e.target as Node)) {
        setDropdownOpen(false);
      }
    };
    window.addEventListener('mousedown', onPointerDown);
    return () => window.removeEventListener('mousedown', onPointerDown);
  }, [dropdownOpen]);

  const loadCollaborators = () => {
    if (!surveyId) return;
    setLoading(true);
    setError(null);
    api
      .getSurveyCollaborators(token, surveyId)
      .then((res) => {
        setCollaborators(res.collaborators);
        setCanManage(res.canManage);
        setAvailableUsers(res.availableUsers);
      })
      .catch((err) => {
        setError(err instanceof Error ? err.message : '共有情報の読み込みに失敗しました。');
      })
      .finally(() => setLoading(false));
  };

  useEffect(() => {
    if (!open || !surveyId) return;
    setError(null);
    setQuery('');
    setDropdownOpen(false);
    setNewInvitePreset('editor');
    setPendingAdds([]);
    setPendingUpdates({});
    setPendingRemovals([]);
    setExpandedUserKey(null);
    loadCollaborators();
  }, [open, surveyId, token]);

  const unsharedUsers = useMemo(
    () =>
      availableUsers.filter(
        (u) =>
          !collaborators.some((c) => c.userId === u.id || c.email === u.email) &&
          !pendingAdds.some((p) => p.userId === u.id || p.email === u.email)
      ),
    [availableUsers, collaborators, pendingAdds]
  );

  const filteredSuggestions = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return unsharedUsers;
    return unsharedUsers.filter(
      (u) => u.displayName.toLowerCase().includes(q) || u.email.toLowerCase().includes(q)
    );
  }, [unsharedUsers, query]);

  const stageUserAddition = (user: AvailableAdminUser) => {
    setError(null);
    setPendingAdds((prev) => {
      if (prev.some((p) => p.userId === user.id || p.email === user.email)) return prev;
      return [
        ...prev,
        {
          userId: user.id,
          email: user.email,
          displayName: user.displayName,
          avatarUrl: user.avatarUrl ?? null,
          permissions: getPermissionsForRolePreset(newInvitePreset),
        },
      ];
    });
    setQuery('');
    setDropdownOpen(false);
  };

  const stageFromSearchInput = () => {
    const raw = query.trim().toLowerCase();
    if (!raw) return;

    const exact = unsharedUsers.find((u) => u.email.toLowerCase() === raw);
    if (exact) {
      stageUserAddition(exact);
      return;
    }

    if (filteredSuggestions.length === 1) {
      stageUserAddition(filteredSuggestions[0]);
      return;
    }

    if (!STRICT_EMAIL_RE.test(raw)) {
      setError('追加するユーザーを候補から選択するか、登録済みアドレスを入力してください。');
      return;
    }

    const existingMember = collaborators.find((c) => c.email.toLowerCase() === raw);
    const alreadyStaged = pendingAdds.find((p) => p.email.toLowerCase() === raw);
    if (existingMember || alreadyStaged) {
      setError('このユーザーは既に共有リストに含まれています。');
      return;
    }

    const knownUser = availableUsers.find((u) => u.email.toLowerCase() === raw);
    if (!knownUser) {
      setError(
        '該当する有効な管理ユーザーが見つかりません。先に「ユーザー管理」からアカウントを登録してください。'
      );
      return;
    }
    stageUserAddition(knownUser);
  };

  const updateExistingPermissions = (
    collab: SurveyCollaboratorView,
    nextPerms: SurveyCollaboratorPermissions
  ) => {
    if (!nextPerms.canEdit && !nextPerms.canViewResults && !nextPerms.canManageShare) {
      setError('少なくとも1つの権限を有効にしてください。');
      return;
    }
    setError(null);
    setPendingUpdates((prev) => {
      const copy = { ...prev };
      if (permissionsEqual(nextPerms, collab.permissions)) {
        delete copy[collab.userId];
      } else {
        copy[collab.userId] = nextPerms;
      }
      return copy;
    });
  };

  const updatePendingPermissions = (
    email: string,
    nextPerms: SurveyCollaboratorPermissions
  ) => {
    if (!nextPerms.canEdit && !nextPerms.canViewResults && !nextPerms.canManageShare) {
      setError('少なくとも1つの権限を有効にしてください。');
      return;
    }
    setError(null);
    setPendingAdds((prev) =>
      prev.map((p) => (p.email === email ? { ...p, permissions: nextPerms } : p))
    );
  };

  const toggleRemoval = (userId: string) => {
    setError(null);
    setPendingRemovals((prev) =>
      prev.includes(userId) ? prev.filter((id) => id !== userId) : [...prev, userId]
    );
  };

  const effectiveUpdatesList = useMemo(
    () =>
      Object.entries(pendingUpdates)
        .filter(([userId]) => !pendingRemovals.includes(userId))
        .map(([userId, permissions]) => ({ userId, permissions })),
    [pendingUpdates, pendingRemovals]
  );

  const hasPendingChanges =
    pendingAdds.length > 0 ||
    effectiveUpdatesList.length > 0 ||
    pendingRemovals.length > 0;

  const handleDone = async () => {
    if (!canManage || !hasPendingChanges) {
      onClose();
      return;
    }
    setSaving(true);
    setError(null);
    try {
      await api.syncSurveyCollaborators(token, surveyId, {
        additions: pendingAdds.map((p) => ({
          userId: p.userId,
          email: p.email,
          permissions: p.permissions,
        })),
        updates: effectiveUpdatesList,
        removals: pendingRemovals,
      });
      onCollaboratorsChanged?.();
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : '共有設定の反映に失敗しました。');
    } finally {
      setSaving(false);
    }
  };

  const handleCopy = async (kind: 'editor' | 'respondent') => {
    const url =
      kind === 'editor'
        ? `${window.location.origin}/admin/surveys/${surveyId}/edit`
        : `${window.location.origin}/s/${surveySlug ?? ''}`;
    try {
      await navigator.clipboard.writeText(url);
      setCopiedTarget(kind);
      setTimeout(() => setCopiedTarget(null), 1800);
    } catch {
      // ignore clipboard errors
    }
  };

  const isPublished = surveyStatus === 'published';
  const totalDisplayedMembers =
    collaborators.filter((c) => !pendingRemovals.includes(c.userId)).length +
    pendingAdds.length;

  return (
    <AnimatePresence>
      {open && (
        <motion.div
          initial={{ opacity: 0 }}
          animate={{ opacity: 1 }}
          exit={{ opacity: 0 }}
          transition={{ duration: 0.16 }}
          className="fixed inset-0 z-50 bg-slate-900/45 backdrop-blur-xs flex items-end sm:items-center justify-center sm:p-4"
          role="dialog"
          aria-modal="true"
          aria-labelledby="survey-share-modal-title"
          onClick={(e) => {
            if (e.target === e.currentTarget && !saving) onClose();
          }}
        >
          <motion.div
            initial={{ opacity: 0, y: 24, scale: 0.98 }}
            animate={{ opacity: 1, y: 0, scale: 1 }}
            exit={{ opacity: 0, y: 18, scale: 0.98 }}
            transition={{ duration: 0.24, ease: EASE_OUT_EXPO }}
            className="bg-white rounded-t-3xl sm:rounded-2xl border border-slate-200 shadow-2xl max-w-2xl w-full max-h-[94dvh] flex flex-col overflow-hidden"
          >
            <div className="pt-2.5 pb-0.5 flex justify-center sm:hidden shrink-0">
              <div className="w-10 h-1 rounded-full bg-slate-300" />
            </div>

            {/* Header */}
            <div className="px-4 sm:px-6 py-3.5 sm:py-4 border-b border-slate-200 flex items-center justify-between gap-3 bg-white shrink-0">
              <div className="min-w-0 flex-1">
                <h2
                  id="survey-share-modal-title"
                  className="text-base sm:text-lg font-bold text-slate-900 break-words [overflow-wrap:anywhere]"
                >
                  「{surveyTitle || '無題のアンケート'}」を共有
                </h2>
                <p className="text-xs text-slate-600 mt-0.5 leading-relaxed">
                  メンバーの権限設定・追加を行い、「完了」を押すと権限付与と招待メールが送信されます。
                </p>
              </div>
              <button
                type="button"
                disabled={saving}
                onClick={onClose}
                aria-label="閉じる"
                className="min-w-[44px] min-h-[44px] sm:w-9 sm:h-9 sm:min-w-0 sm:min-h-0 inline-flex items-center justify-center rounded-xl text-slate-500 hover:text-slate-900 hover:bg-slate-100 cursor-pointer shrink-0 transition-colors"
              >
                <X className="w-5 h-5" aria-hidden="true" />
              </button>
            </div>

            <div className="px-4 sm:px-6 py-4 sm:py-5 overflow-y-auto space-y-5 flex-1 bg-slate-50/40">
              {error && (
                <div
                  role="alert"
                  className="p-3 rounded-xl border border-rose-300 bg-rose-50 text-xs sm:text-sm font-semibold text-rose-800 flex items-center gap-2"
                >
                  <AlertCircle className="w-4 h-4 shrink-0" aria-hidden="true" />
                  <span>{error}</span>
                </div>
              )}

              {/* Search & stage people bar (no <form>, autoComplete off to suppress browser email autofill) */}
              {canManage && (
                <div ref={searchAreaRef} className="relative">
                  <div className="flex flex-col sm:flex-row items-stretch gap-2">
                    <div className="relative flex-1">
                      <Search
                        className="w-4 h-4 text-slate-400 absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none"
                        aria-hidden="true"
                      />
                      <input
                        id="share-recipient-lookup"
                        name="share_recipient_lookup"
                        type="search"
                        value={query}
                        autoComplete="off"
                        autoCorrect="off"
                        autoCapitalize="none"
                        spellCheck={false}
                        data-1p-ignore="true"
                        data-lpignore="true"
                        data-form-type="other"
                        onFocus={() => setDropdownOpen(true)}
                        onKeyDown={(e) => {
                          if (e.key === 'Enter') {
                            e.preventDefault();
                            stageFromSearchInput();
                          } else if (e.key === 'Escape') {
                            setDropdownOpen(false);
                          }
                        }}
                        onChange={(e) => {
                          setQuery(e.target.value);
                          setDropdownOpen(true);
                          setError(null);
                        }}
                        placeholder="ユーザー名・アカウントで検索して追加..."
                        className="glass-input w-full h-11 pl-10 pr-3 rounded-xl text-sm font-notosans text-slate-900 placeholder:text-slate-400"
                      />
                    </div>

                    <div className="flex items-stretch gap-2">
                      <div className="relative flex-1 sm:flex-initial shrink-0">
                        <select
                          aria-label="追加時の初期権限"
                          value={newInvitePreset}
                          onChange={(e) =>
                            setNewInvitePreset(
                              e.target.value as Exclude<SurveyCollaboratorRole, 'owner' | 'custom'>
                            )
                          }
                          className="glass-input appearance-none w-full h-11 pl-3 pr-8 rounded-xl text-xs sm:text-sm font-semibold text-slate-800 cursor-pointer"
                        >
                          {ROLE_PRESET_OPTIONS.map((opt) => (
                            <option key={opt.value} value={opt.value}>
                              {opt.label}
                            </option>
                          ))}
                        </select>
                        <ChevronDown
                          className="w-4 h-4 text-slate-500 absolute right-2.5 top-1/2 -translate-y-1/2 pointer-events-none"
                          aria-hidden="true"
                        />
                      </div>

                      <button
                        type="button"
                        disabled={!query.trim()}
                        onClick={stageFromSearchInput}
                        className="min-h-[44px] px-4 rounded-xl bg-blue-600 hover:bg-blue-700 disabled:bg-slate-200 disabled:text-slate-500 text-white text-xs sm:text-sm font-bold inline-flex items-center justify-center gap-1.5 cursor-pointer shrink-0 transition-colors"
                      >
                        <UserPlus className="w-4 h-4" aria-hidden="true" />
                        <span>追加</span>
                      </button>
                    </div>
                  </div>

                  {dropdownOpen && filteredSuggestions.length > 0 && (
                    <div className="absolute left-0 right-0 mt-1.5 bg-white border border-slate-200 rounded-xl shadow-xl z-20 max-h-60 overflow-y-auto divide-y divide-slate-100">
                      {filteredSuggestions.map((u) => (
                        <button
                          key={u.id}
                          type="button"
                          onClick={() => stageUserAddition(u)}
                          className="w-full min-h-[52px] px-3.5 py-2.5 flex items-center justify-between gap-3 text-left hover:bg-blue-50/80 transition-colors cursor-pointer"
                        >
                          <div className="flex items-center gap-3 min-w-0 flex-1">
                            <UserAvatar
                              displayName={u.displayName}
                              email={u.email}
                              avatarUrl={u.avatarUrl}
                              size="sm"
                            />
                            <div className="min-w-0 flex-1">
                              <div className="text-sm font-semibold text-slate-900 break-words [overflow-wrap:anywhere]">
                                {u.displayName}
                              </div>
                              <div className="text-xs text-slate-500 font-notosans break-words [overflow-wrap:anywhere]">
                                {u.email}
                              </div>
                            </div>
                          </div>
                          <span className="text-xs font-semibold text-blue-700 shrink-0">
                            追加
                          </span>
                        </button>
                      ))}
                    </div>
                  )}
                </div>
              )}

              {/* People with access */}
              <section className="space-y-2.5">
                <div className="flex items-center justify-between gap-2">
                  <h3 className="text-xs font-bold uppercase tracking-wider text-slate-600">
                    アクセスできるユーザー（{totalDisplayedMembers}名）
                  </h3>
                  {hasPendingChanges && (
                    <span className="inline-flex items-center gap-1 text-xs font-semibold text-blue-700">
                      <Clock className="w-3.5 h-3.5" aria-hidden="true" />
                      未適用の変更あり（完了で反映）
                    </span>
                  )}
                </div>

                {loading ? (
                  <div className="py-8 flex items-center justify-center gap-2 text-sm text-slate-600 bg-white border border-slate-200 rounded-xl">
                    <Loader2 className="w-4 h-4 animate-spin" aria-hidden="true" />
                    <span>読み込み中...</span>
                  </div>
                ) : collaborators.length === 0 && pendingAdds.length === 0 ? (
                  <div className="border border-slate-200 rounded-xl bg-white px-4 py-3.5 text-sm text-slate-600">
                    システムオーナーおよび作成者がアクセスできます。上の欄から共同編集者を追加してください。
                  </div>
                ) : (
                  <div className="divide-y divide-slate-200/80 border border-slate-200 rounded-xl bg-white overflow-hidden shadow-xs">
                    {collaborators.map((collab) => {
                      const isSelf =
                        currentUserEmail &&
                        collab.email.toLowerCase() === currentUserEmail.toLowerCase();
                      const isRemoved = pendingRemovals.includes(collab.userId);
                      const effectivePerms =
                        pendingUpdates[collab.userId] ?? collab.permissions;
                      const effectiveRole = resolveRoleFromPermissions(
                        collab.role === 'owner' ? 'owner' : 'editor',
                        effectivePerms
                      );
                      const isModified = Boolean(pendingUpdates[collab.userId]);
                      const isExpanded = expandedUserKey === collab.userId;

                      return (
                        <div
                          key={collab.id}
                          className={`px-3.5 sm:px-4 py-3.5 sm:py-3 transition-colors ${
                            isRemoved ? 'bg-rose-50/50 opacity-70' : 'hover:bg-slate-50/60'
                          }`}
                        >
                          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2.5 sm:gap-3">
                            <div className="flex items-start sm:items-center gap-3 min-w-0 flex-1">
                              <UserAvatar
                                displayName={collab.displayName}
                                email={collab.email}
                                avatarUrl={collab.avatarUrl}
                                size="md"
                              />
                              <div className="min-w-0 flex-1">
                                <div className="flex items-center gap-1.5 flex-wrap min-w-0">
                                  <span
                                    className={`text-sm font-bold break-words [overflow-wrap:anywhere] min-w-0 ${
                                      isRemoved
                                        ? 'line-through text-slate-500'
                                        : 'text-slate-900'
                                    }`}
                                  >
                                    {collab.displayName}
                                  </span>
                                  {isSelf && (
                                    <span className="text-xs font-medium text-slate-500 shrink-0">
                                      (あなた)
                                    </span>
                                  )}
                                  {isModified && !isRemoved && (
                                    <span className="text-[11px] font-semibold text-blue-700 bg-blue-50 border border-blue-200 px-1.5 py-0.5 rounded-md">
                                      権限変更予定
                                    </span>
                                  )}
                                  {isRemoved && (
                                    <span className="text-[11px] font-semibold text-rose-700 bg-rose-100 border border-rose-200 px-1.5 py-0.5 rounded-md">
                                      完了で解除
                                    </span>
                                  )}
                                </div>
                                <div className="text-xs font-notosans text-slate-500 break-words [overflow-wrap:anywhere]">
                                  {collab.email}
                                </div>
                              </div>
                            </div>

                            <div className="flex items-center gap-2 shrink-0 w-full sm:w-auto pt-2 sm:pt-0 border-t border-slate-100 sm:border-t-0">
                              {collab.role === 'owner' ? (
                                <span className="px-2.5 py-1 text-xs font-semibold rounded-lg border border-blue-200 bg-blue-50 text-blue-800 ml-auto sm:ml-0">
                                  オーナー
                                </span>
                              ) : isRemoved ? (
                                <button
                                  type="button"
                                  onClick={() => toggleRemoval(collab.userId)}
                                  className="min-h-[40px] sm:min-h-0 sm:h-8 px-3 sm:px-2.5 inline-flex items-center justify-center gap-1 rounded-lg border border-slate-300 bg-white hover:bg-slate-50 text-xs font-semibold text-slate-700 cursor-pointer ml-auto sm:ml-0"
                                >
                                  <RotateCcw className="w-3.5 h-3.5" aria-hidden="true" />
                                  <span>取り消す</span>
                                </button>
                              ) : canManage ? (
                                <>
                                  <div className="relative flex-1 sm:flex-initial">
                                    <select
                                      aria-label={`${collab.displayName} の権限`}
                                      value={effectiveRole}
                                      onChange={(e) => {
                                        const val = e.target.value;
                                        if (val === 'custom') {
                                          setExpandedUserKey(collab.userId);
                                          return;
                                        }
                                        updateExistingPermissions(
                                          collab,
                                          getPermissionsForRolePreset(
                                            val as Exclude<
                                              SurveyCollaboratorRole,
                                              'owner' | 'custom'
                                            >
                                          )
                                        );
                                      }}
                                      className="glass-input appearance-none w-full h-10 sm:h-8 pl-2.5 pr-7 rounded-lg text-xs font-semibold text-slate-800 cursor-pointer"
                                    >
                                      {ROLE_PRESET_OPTIONS.map((opt) => (
                                        <option key={opt.value} value={opt.value}>
                                          {opt.label}
                                        </option>
                                      ))}
                                      {effectiveRole === 'custom' && (
                                        <option value="custom">カスタム</option>
                                      )}
                                    </select>
                                    <ChevronDown
                                      className="w-3.5 h-3.5 text-slate-500 absolute right-2 top-1/2 -translate-y-1/2 pointer-events-none"
                                      aria-hidden="true"
                                    />
                                  </div>

                                  <button
                                    type="button"
                                    onClick={() =>
                                      setExpandedUserKey((prev) =>
                                        prev === collab.userId ? null : collab.userId
                                      )
                                    }
                                    title="詳細権限をカスタマイズ"
                                    aria-expanded={isExpanded}
                                    className={`min-h-[40px] px-2.5 sm:px-0 sm:w-8 sm:h-8 sm:min-h-0 inline-flex items-center justify-center gap-1 rounded-lg border transition-colors cursor-pointer text-xs font-semibold ${
                                      isExpanded
                                        ? 'border-blue-300 bg-blue-50 text-blue-700'
                                        : 'border-slate-200 bg-white text-slate-600 hover:text-slate-900 hover:bg-slate-100'
                                    }`}
                                  >
                                    <SlidersHorizontal className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
                                    <span className="sm:hidden">詳細権限</span>
                                  </button>

                                  <button
                                    type="button"
                                    onClick={() => toggleRemoval(collab.userId)}
                                    title="アクセス権を削除"
                                    aria-label={`${collab.displayName} のアクセス権を削除`}
                                    className="min-w-[40px] min-h-[40px] sm:min-w-0 sm:min-h-0 sm:w-8 sm:h-8 inline-flex items-center justify-center rounded-lg text-slate-500 hover:text-rose-700 hover:bg-rose-50 cursor-pointer transition-colors"
                                  >
                                    <Trash2 className="w-4 h-4" aria-hidden="true" />
                                  </button>
                                </>
                              ) : (
                                <span className="px-2.5 py-1 text-xs font-semibold rounded-lg border border-slate-200 bg-slate-50 text-slate-700 ml-auto sm:ml-0">
                                  {formatCollaboratorRoleLabel(collab.role, collab.permissions)}
                                </span>
                              )}
                            </div>
                          </div>

                          {canManage && collab.role !== 'owner' && !isRemoved && isExpanded && (
                            <div className="mt-2.5 pt-2.5 border-t border-slate-100 pl-0 sm:pl-12 grid grid-cols-1 sm:flex sm:flex-wrap sm:items-center gap-2">
                              <span className="text-[11px] font-semibold text-slate-500 sm:mr-1">
                                詳細権限:
                              </span>
                              {(
                                [
                                  ['canEdit', '設問の編集'],
                                  ['canViewResults', '集計・回答の閲覧'],
                                  ['canManageShare', '共有メンバー管理'],
                                ] as const
                              ).map(([permKey, permLabel]) => {
                                const checked = effectivePerms[permKey];
                                return (
                                  <button
                                    key={permKey}
                                    type="button"
                                    onClick={() =>
                                      updateExistingPermissions(collab, {
                                        ...effectivePerms,
                                        [permKey]: !checked,
                                      })
                                    }
                                    className={`min-h-[42px] sm:min-h-0 px-3 py-2 sm:px-2.5 sm:py-1 w-full sm:w-auto rounded-lg border text-xs font-semibold inline-flex items-center justify-between sm:justify-start gap-2 sm:gap-1.5 transition-colors cursor-pointer ${
                                      checked
                                        ? 'border-blue-300 bg-blue-50 text-blue-800'
                                        : 'border-slate-200 bg-white text-slate-600 hover:bg-slate-50'
                                    }`}
                                  >
                                    <span className="inline-flex items-center gap-2">
                                      <span
                                        className={`w-4 h-4 sm:w-3.5 sm:h-3.5 rounded flex items-center justify-center border shrink-0 ${
                                          checked
                                            ? 'bg-blue-600 border-blue-600 text-white'
                                            : 'border-slate-300 bg-white'
                                        }`}
                                      >
                                        {checked && <Check className="w-2.5 h-2.5" />}
                                      </span>
                                      <span>{permLabel}</span>
                                    </span>
                                  </button>
                                );
                              })}
                            </div>
                          )}
                        </div>
                      );
                    })}

                    {/* Pending new additions (staged until Done is clicked) */}
                    {pendingAdds.map((pending) => {
                      const pendingRole = resolveRoleFromPermissions(
                        'editor',
                        pending.permissions
                      );
                      const isExpanded = expandedUserKey === `pending:${pending.email}`;
                      return (
                        <div
                          key={`pending-${pending.email}`}
                          className="px-3.5 sm:px-4 py-3.5 sm:py-3 bg-blue-50/40"
                        >
                          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2.5 sm:gap-3">
                            <div className="flex items-start sm:items-center gap-3 min-w-0 flex-1">
                              <UserAvatar
                                displayName={pending.displayName}
                                email={pending.email}
                                avatarUrl={pending.avatarUrl}
                                size="md"
                              />
                              <div className="min-w-0 flex-1">
                                <div className="flex items-center gap-1.5 flex-wrap min-w-0">
                                  <span className="text-sm font-bold text-slate-900 break-words [overflow-wrap:anywhere] min-w-0">
                                    {pending.displayName}
                                  </span>
                                  <span className="text-[11px] font-semibold text-blue-700 bg-blue-100/80 border border-blue-200 px-1.5 py-0.5 rounded-md">
                                    追加予定・完了で招待メール送信
                                  </span>
                                </div>
                                <div className="text-xs font-notosans text-slate-500 break-words [overflow-wrap:anywhere]">
                                  {pending.email}
                                </div>
                              </div>
                            </div>

                            <div className="flex items-center gap-2 shrink-0 w-full sm:w-auto pt-2 sm:pt-0 border-t border-blue-200/60 sm:border-t-0">
                              <div className="relative flex-1 sm:flex-initial">
                                <select
                                  aria-label={`${pending.displayName} の招待権限`}
                                  value={pendingRole}
                                  onChange={(e) => {
                                    const val = e.target.value;
                                    if (val === 'custom') {
                                      setExpandedUserKey(`pending:${pending.email}`);
                                      return;
                                    }
                                    updatePendingPermissions(
                                      pending.email,
                                      getPermissionsForRolePreset(
                                        val as Exclude<SurveyCollaboratorRole, 'owner' | 'custom'>
                                      )
                                    );
                                  }}
                                  className="glass-input appearance-none w-full h-10 sm:h-8 pl-2.5 pr-7 rounded-lg text-xs font-semibold text-slate-800 cursor-pointer"
                                >
                                  {ROLE_PRESET_OPTIONS.map((opt) => (
                                    <option key={opt.value} value={opt.value}>
                                      {opt.label}
                                    </option>
                                  ))}
                                  {pendingRole === 'custom' && (
                                    <option value="custom">カスタム</option>
                                  )}
                                </select>
                                <ChevronDown
                                  className="w-3.5 h-3.5 text-slate-500 absolute right-2 top-1/2 -translate-y-1/2 pointer-events-none"
                                  aria-hidden="true"
                                />
                              </div>

                              <button
                                type="button"
                                onClick={() =>
                                  setExpandedUserKey((prev) =>
                                    prev === `pending:${pending.email}`
                                      ? null
                                      : `pending:${pending.email}`
                                  )
                                }
                                title="詳細権限をカスタマイズ"
                                aria-expanded={isExpanded}
                                className={`min-h-[40px] px-2.5 sm:px-0 sm:w-8 sm:h-8 sm:min-h-0 inline-flex items-center justify-center gap-1 rounded-lg border transition-colors cursor-pointer text-xs font-semibold ${
                                  isExpanded
                                    ? 'border-blue-300 bg-blue-50 text-blue-700'
                                    : 'border-slate-200 bg-white text-slate-600 hover:text-slate-900 hover:bg-slate-100'
                                }`}
                              >
                                <SlidersHorizontal className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
                                <span className="sm:hidden">詳細権限</span>
                              </button>

                              <button
                                type="button"
                                onClick={() =>
                                  setPendingAdds((prev) =>
                                    prev.filter((p) => p.email !== pending.email)
                                  )
                                }
                                title="追加予定を取り消す"
                                aria-label={`${pending.displayName} の追加予定を取り消す`}
                                className="min-w-[40px] min-h-[40px] sm:min-w-0 sm:min-h-0 sm:w-8 sm:h-8 inline-flex items-center justify-center rounded-lg text-slate-500 hover:text-rose-700 hover:bg-rose-50 cursor-pointer transition-colors"
                              >
                                <X className="w-4 h-4" aria-hidden="true" />
                              </button>
                            </div>
                          </div>

                          {isExpanded && (
                            <div className="mt-2.5 pt-2.5 border-t border-blue-200/70 pl-0 sm:pl-12 grid grid-cols-1 sm:flex sm:flex-wrap sm:items-center gap-2">
                              <span className="text-[11px] font-semibold text-slate-500 sm:mr-1">
                                詳細権限:
                              </span>
                              {(
                                [
                                  ['canEdit', '設問の編集'],
                                  ['canViewResults', '集計・回答の閲覧'],
                                  ['canManageShare', '共有メンバー管理'],
                                ] as const
                              ).map(([permKey, permLabel]) => {
                                const checked = pending.permissions[permKey];
                                return (
                                  <button
                                    key={permKey}
                                    type="button"
                                    onClick={() =>
                                      updatePendingPermissions(pending.email, {
                                        ...pending.permissions,
                                        [permKey]: !checked,
                                      })
                                    }
                                    className={`min-h-[42px] sm:min-h-0 px-3 py-2 sm:px-2.5 sm:py-1 w-full sm:w-auto rounded-lg border text-xs font-semibold inline-flex items-center justify-between sm:justify-start gap-2 sm:gap-1.5 transition-colors cursor-pointer ${
                                      checked
                                        ? 'border-blue-300 bg-blue-50 text-blue-800'
                                        : 'border-slate-200 bg-white text-slate-600 hover:bg-slate-50'
                                    }`}
                                  >
                                    <span className="inline-flex items-center gap-2">
                                      <span
                                        className={`w-4 h-4 sm:w-3.5 sm:h-3.5 rounded flex items-center justify-center border shrink-0 ${
                                          checked
                                            ? 'bg-blue-600 border-blue-600 text-white'
                                            : 'border-slate-300 bg-white'
                                        }`}
                                      >
                                        {checked && <Check className="w-2.5 h-2.5" />}
                                      </span>
                                      <span>{permLabel}</span>
                                    </span>
                                  </button>
                                );
                              })}
                            </div>
                          )}
                        </div>
                      );
                    })}
                  </div>
                )}
              </section>

              {/* General access section (clean card) */}
              <section className="space-y-2">
                <h3 className="text-xs font-bold uppercase tracking-wider text-slate-600">
                  一般的なアクセス
                </h3>
                <div className="border border-slate-200 rounded-xl bg-white px-4 py-3.5 flex items-center gap-3.5 shadow-xs">
                  <div
                    className={`w-9 h-9 rounded-full shrink-0 aspect-square flex items-center justify-center ${
                      isPublished
                        ? 'bg-emerald-100 text-emerald-700'
                        : 'bg-slate-100 text-slate-700'
                    }`}
                  >
                    {isPublished ? (
                      <Globe className="w-4 h-4" aria-hidden="true" />
                    ) : (
                      <Lock className="w-4 h-4" aria-hidden="true" />
                    )}
                  </div>
                  <div className="min-w-0 flex-1">
                    <div className="text-sm font-bold text-slate-900">
                      {isPublished
                        ? 'リンクを知っている全員が回答可能'
                        : surveyStatus === 'closed'
                          ? '回答受付終了（閲覧・編集は招待メンバーのみ）'
                          : '制限付き（下書き・招待された共同編集者のみ）'}
                    </div>
                    {surveySlug && (
                      <div className="text-xs font-notosans text-slate-500 break-words [overflow-wrap:anywhere] mt-0.5">
                        回答URL: /s/{surveySlug}
                      </div>
                    )}
                  </div>
                </div>
              </section>
            </div>

            {/* Footer actions */}
            <div className="px-4 sm:px-6 py-3.5 sm:py-4 pb-safe border-t border-slate-200 bg-white flex flex-col sm:flex-row sm:items-center justify-between gap-2.5 shrink-0">
              <div className="grid grid-cols-2 sm:flex sm:flex-wrap items-center gap-2">
                <button
                  type="button"
                  onClick={() => handleCopy('editor')}
                  className="min-h-[44px] sm:min-h-[40px] px-3 sm:px-3.5 rounded-xl border border-slate-300 bg-white hover:bg-slate-50 text-xs sm:text-sm font-semibold text-blue-700 inline-flex items-center justify-center gap-1.5 cursor-pointer transition-colors"
                >
                  {copiedTarget === 'editor' ? (
                    <>
                      <Check className="w-4 h-4 text-emerald-700 shrink-0" aria-hidden="true" />
                      <span className="text-emerald-700 truncate">管理URL済</span>
                    </>
                  ) : (
                    <>
                      <Link2 className="w-4 h-4 shrink-0" aria-hidden="true" />
                      <span className="truncate">管理リンク</span>
                    </>
                  )}
                </button>
                {surveySlug && (
                  <button
                    type="button"
                    onClick={() => handleCopy('respondent')}
                    className="min-h-[44px] sm:min-h-[40px] px-3 sm:px-3.5 rounded-xl border border-slate-300 bg-white hover:bg-slate-50 text-xs sm:text-sm font-semibold text-slate-700 inline-flex items-center justify-center gap-1.5 cursor-pointer transition-colors"
                  >
                    {copiedTarget === 'respondent' ? (
                      <>
                        <Check className="w-4 h-4 text-emerald-700 shrink-0" aria-hidden="true" />
                        <span className="text-emerald-700 truncate">回答URL済</span>
                      </>
                    ) : (
                      <>
                        <Globe className="w-4 h-4 text-slate-500 shrink-0" aria-hidden="true" />
                        <span className="truncate">回答URLコピー</span>
                      </>
                    )}
                  </button>
                )}
              </div>

              <div className="flex items-center justify-end gap-2 w-full sm:w-auto sm:ml-auto">
                {hasPendingChanges && (
                  <button
                    type="button"
                    disabled={saving}
                    onClick={onClose}
                    className="min-h-[44px] sm:min-h-[40px] flex-1 sm:flex-initial px-4 rounded-xl border border-slate-300 bg-white hover:bg-slate-50 text-sm font-semibold text-slate-700 cursor-pointer transition-colors"
                  >
                    キャンセル
                  </button>
                )}
                <button
                  type="button"
                  disabled={saving}
                  onClick={handleDone}
                  className="min-h-[44px] sm:min-h-[40px] flex-1 sm:flex-initial px-6 rounded-xl bg-blue-600 hover:bg-blue-700 disabled:bg-blue-400 text-white text-sm font-bold inline-flex items-center justify-center gap-1.5 cursor-pointer transition-colors"
                >
                  {saving && <Loader2 className="w-4 h-4 animate-spin" aria-hidden="true" />}
                  <span>完了</span>
                </button>
              </div>
            </div>
          </motion.div>
        </motion.div>
      )}
    </AnimatePresence>
  );
}
