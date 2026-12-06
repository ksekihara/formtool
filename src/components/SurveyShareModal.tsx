import { useEffect, useMemo, useState, type FormEvent } from 'react';
import { AnimatePresence, motion } from 'motion/react';
import {
  AlertCircle,
  Check,
  CheckCircle2,
  Globe,
  Link2,
  Loader2,
  Lock,
  Search,
  Trash2,
  UserPlus,
  X,
} from 'lucide-react';
import { api } from '../lib/api';
import type { AdminUserRole, SurveyCollaboratorView, SurveyStatus } from '../types/survey';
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

const EASE_OUT_EXPO: [number, number, number, number] = [0.16, 1, 0.3, 1];
const STRICT_EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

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
  const [availableUsers, setAvailableUsers] = useState<
    { id: string; email: string; displayName: string; avatarUrl?: string | null; role: AdminUserRole }[]
  >([]);
  const [loading, setLoading] = useState(false);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const [query, setQuery] = useState('');
  const [dropdownOpen, setDropdownOpen] = useState(false);
  const [copiedTarget, setCopiedTarget] = useState<'editor' | 'respondent' | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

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
    setNotice(null);
    setError(null);
    setQuery('');
    setDropdownOpen(false);
    loadCollaborators();
  }, [open, surveyId, token]);

  const unsharedUsers = useMemo(
    () =>
      availableUsers.filter(
        (u) => !collaborators.some((c) => c.userId === u.id || c.email === u.email)
      ),
    [availableUsers, collaborators]
  );

  const filteredSuggestions = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return unsharedUsers;
    return unsharedUsers.filter(
      (u) =>
        u.displayName.toLowerCase().includes(q) || u.email.toLowerCase().includes(q)
    );
  }, [unsharedUsers, query]);

  const inviteByEmail = async (email: string) => {
    const normalized = email.trim().toLowerCase();
    if (!normalized || !STRICT_EMAIL_RE.test(normalized)) {
      setError('有効なメールアドレス（name@example.com）を入力してください。');
      return;
    }

    setError(null);
    setNotice(null);
    setSubmitting(true);
    try {
      const res = await api.addSurveyCollaborator(token, surveyId, { email: normalized });
      setCollaborators((prev) => [...prev, res.collaborator]);
      setQuery('');
      setDropdownOpen(false);
      setNotice(
        res.emailSent
          ? `${res.collaborator.displayName}（${res.collaborator.email}）を追加し、招待メールを送信しました。`
          : `${res.collaborator.displayName}（${res.collaborator.email}）を追加しました。`
      );
      onCollaboratorsChanged?.();
    } catch (err) {
      setError(err instanceof Error ? err.message : '共有メンバーの追加に失敗しました。');
    } finally {
      setSubmitting(false);
    }
  };

  const handleFormSubmit = async (e: FormEvent) => {
    e.preventDefault();
    await inviteByEmail(query);
  };

  const handleRemoveCollaborator = async (collab: SurveyCollaboratorView) => {
    setError(null);
    setNotice(null);
    setBusyId(collab.userId);
    try {
      await api.removeSurveyCollaborator(token, surveyId, collab.userId);
      setCollaborators((prev) => prev.filter((c) => c.userId !== collab.userId));
      setNotice(`${collab.displayName} の共有アクセスを削除しました。`);
      onCollaboratorsChanged?.();
    } catch (err) {
      setError(err instanceof Error ? err.message : '共有の解除に失敗しました。');
    } finally {
      setBusyId(null);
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
            if (e.target === e.currentTarget) onClose();
          }}
        >
          <motion.div
            initial={{ opacity: 0, y: 24, scale: 0.98 }}
            animate={{ opacity: 1, y: 0, scale: 1 }}
            exit={{ opacity: 0, y: 18, scale: 0.98 }}
            transition={{ duration: 0.24, ease: EASE_OUT_EXPO }}
            className="bg-white rounded-2xl border border-slate-200 shadow-2xl max-w-xl w-full max-h-[90dvh] flex flex-col overflow-hidden"
          >
            {/* Google-style clean header */}
            <div className="px-6 py-4 border-b border-slate-200 flex items-center justify-between gap-3">
              <div className="min-w-0">
                <h2
                  id="survey-share-modal-title"
                  className="text-lg font-bold text-slate-900 truncate"
                >
                  「{surveyTitle || '無題のアンケート'}」を共有
                </h2>
              </div>
              <button
                type="button"
                onClick={onClose}
                aria-label="閉じる"
                className="w-9 h-9 inline-flex items-center justify-center rounded-xl text-slate-500 hover:text-slate-900 hover:bg-slate-100 cursor-pointer shrink-0 transition-colors"
              >
                <X className="w-5 h-5" aria-hidden="true" />
              </button>
            </div>

            <div className="px-6 py-5 overflow-y-auto space-y-5 flex-1">
              {error && (
                <div
                  role="alert"
                  className="p-3 rounded-xl border border-red-300 bg-red-50 text-xs sm:text-sm font-semibold text-red-800 flex items-center gap-2"
                >
                  <AlertCircle className="w-4 h-4 shrink-0" aria-hidden="true" />
                  <span>{error}</span>
                </div>
              )}

              {notice && (
                <div
                  role="status"
                  className="p-3 rounded-xl border border-emerald-300 bg-emerald-50 text-xs sm:text-sm font-semibold text-emerald-900 flex items-center gap-2"
                >
                  <CheckCircle2 className="w-4 h-4 shrink-0" aria-hidden="true" />
                  <span>{notice}</span>
                </div>
              )}

              {/* Search & add people bar (Google Docs style) */}
              {canManage && (
                <form onSubmit={handleFormSubmit} className="relative">
                  <div className="flex items-stretch gap-2">
                    <div className="relative flex-1">
                      <Search
                        className="w-4 h-4 text-slate-400 absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none"
                        aria-hidden="true"
                      />
                      <input
                        type="text"
                        value={query}
                        onFocus={() => setDropdownOpen(true)}
                        onChange={(e) => {
                          setQuery(e.target.value);
                          setDropdownOpen(true);
                          setError(null);
                        }}
                        placeholder="ユーザー名またはメールアドレスを追加..."
                        className="glass-input w-full h-11 pl-10 pr-3 rounded-xl text-sm text-slate-900 placeholder:text-slate-500"
                      />
                    </div>
                    <button
                      type="submit"
                      disabled={submitting || !query.trim()}
                      className="h-11 px-4 rounded-xl bg-blue-600 hover:bg-blue-700 disabled:bg-slate-200 disabled:text-slate-500 text-white text-xs sm:text-sm font-bold inline-flex items-center gap-1.5 cursor-pointer shrink-0 transition-colors"
                    >
                      {submitting ? (
                        <Loader2 className="w-4 h-4 animate-spin" aria-hidden="true" />
                      ) : (
                        <UserPlus className="w-4 h-4" aria-hidden="true" />
                      )}
                      <span>追加</span>
                    </button>
                  </div>

                  {dropdownOpen && filteredSuggestions.length > 0 && (
                    <div className="absolute left-0 right-0 mt-1 bg-white border border-slate-200 rounded-xl shadow-xl z-20 max-h-52 overflow-y-auto divide-y divide-slate-100">
                      {filteredSuggestions.map((u) => (
                        <button
                          key={u.id}
                          type="button"
                          disabled={submitting}
                          onClick={() => inviteByEmail(u.email)}
                          className="w-full px-3.5 py-2.5 flex items-center justify-between gap-3 text-left hover:bg-blue-50 transition-colors cursor-pointer"
                        >
                          <div className="flex items-center gap-3 min-w-0">
                            <UserAvatar
                              displayName={u.displayName}
                              email={u.email}
                              avatarUrl={u.avatarUrl}
                              size="sm"
                            />
                            <div className="min-w-0">
                              <div className="text-sm font-semibold text-slate-900 truncate">
                                {u.displayName}
                              </div>
                              <div className="text-xs text-slate-600 font-mono truncate">
                                {u.email}
                              </div>
                            </div>
                          </div>
                          <span className="text-xs font-bold text-blue-700 shrink-0">
                            編集者として招待
                          </span>
                        </button>
                      ))}
                    </div>
                  )}
                </form>
              )}

              {/* People with access */}
              <section className="space-y-2.5">
                <h3 className="text-xs font-bold uppercase tracking-wider text-slate-600">
                  アクセスできるユーザー（{collaborators.length}名）
                </h3>

                {loading ? (
                  <div className="py-6 flex items-center justify-center gap-2 text-sm text-slate-600">
                    <Loader2 className="w-4 h-4 animate-spin" aria-hidden="true" />
                    <span>読み込み中...</span>
                  </div>
                ) : collaborators.length === 0 ? (
                  <div className="border border-slate-200 bg-slate-50 px-4 py-3 text-sm text-slate-700">
                    システムオーナーおよび作成者がアクセスできます。上の欄から共同編集者を追加してください。
                  </div>
                ) : (
                  <div className="divide-y divide-slate-200 border border-slate-200 rounded-xl bg-white overflow-hidden">
                    {collaborators.map((collab) => {
                      const isSelf =
                        currentUserEmail &&
                        collab.email.toLowerCase() === currentUserEmail.toLowerCase();
                      return (
                        <div
                          key={collab.id}
                          className="px-4 py-3 flex items-center justify-between gap-3 hover:bg-slate-50/70"
                        >
                          <div className="flex items-center gap-3 min-w-0">
                            <UserAvatar
                              displayName={collab.displayName}
                              email={collab.email}
                              avatarUrl={collab.avatarUrl}
                              size="md"
                            />
                            <div className="min-w-0">
                              <div className="flex items-center gap-1.5">
                                <span className="text-sm font-bold text-slate-900 truncate">
                                  {collab.displayName}
                                </span>
                                {isSelf && (
                                  <span className="text-xs font-medium text-slate-500 shrink-0">
                                    (あなた)
                                  </span>
                                )}
                              </div>
                              <div className="text-xs font-mono text-slate-600 truncate">
                                {collab.email}
                              </div>
                            </div>
                          </div>

                          <div className="flex items-center gap-2 shrink-0">
                            <span
                              className={`px-2.5 py-1 text-xs font-semibold border ${
                                collab.role === 'owner'
                                  ? 'border-blue-200 bg-blue-50 text-blue-800'
                                  : 'border-slate-300 bg-slate-50 text-slate-800'
                              }`}
                            >
                              {collab.role === 'owner' ? 'オーナー' : '編集者'}
                            </span>
                            {canManage && collab.role !== 'owner' && (
                              <button
                                type="button"
                                disabled={busyId === collab.userId}
                                onClick={() => handleRemoveCollaborator(collab)}
                                title="アクセス権を削除"
                                className="w-8 h-8 inline-flex items-center justify-center rounded-xl text-slate-500 hover:text-rose-700 hover:bg-rose-50 disabled:opacity-50 cursor-pointer transition-colors"
                              >
                                {busyId === collab.userId ? (
                                  <Loader2 className="w-4 h-4 animate-spin" />
                                ) : (
                                  <Trash2 className="w-4 h-4" />
                                )}
                              </button>
                            )}
                          </div>
                        </div>
                      );
                    })}
                  </div>
                )}
              </section>

              {/* General access section (Google Docs style) */}
              <section className="space-y-2.5">
                <h3 className="text-xs font-bold uppercase tracking-wider text-slate-600">
                  一般的なアクセス
                </h3>
                <div className="border border-slate-200 rounded-xl bg-slate-50 px-4 py-3 flex items-center gap-3">
                  <div
                    className={`w-9 h-9 rounded-full flex items-center justify-center shrink-0 ${
                      isPublished
                        ? 'bg-emerald-100 text-emerald-700'
                        : 'bg-slate-200 text-slate-700'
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
                      <div className="text-xs font-mono text-slate-600 truncate mt-0.5">
                        回答URL: /s/{surveySlug}
                      </div>
                    )}
                  </div>
                </div>
              </section>
            </div>

            {/* Footer actions */}
            <div className="px-6 py-4 border-t border-slate-200 bg-slate-50 flex flex-wrap items-center justify-between gap-2.5">
              <div className="flex flex-wrap items-center gap-2">
                <button
                  type="button"
                  onClick={() => handleCopy('editor')}
                  className="min-h-[40px] px-3.5 rounded-xl border border-blue-600 bg-white hover:bg-blue-50 text-xs sm:text-sm font-bold text-blue-700 inline-flex items-center gap-1.5 cursor-pointer transition-colors"
                >
                  {copiedTarget === 'editor' ? (
                    <>
                      <Check className="w-4 h-4 text-emerald-700" aria-hidden="true" />
                      <span className="text-emerald-700">共同編集リンクをコピー済み</span>
                    </>
                  ) : (
                    <>
                      <Link2 className="w-4 h-4" aria-hidden="true" />
                      <span>共同編集リンクをコピー</span>
                    </>
                  )}
                </button>
                {surveySlug && (
                  <button
                    type="button"
                    onClick={() => handleCopy('respondent')}
                    className="min-h-[40px] px-3.5 rounded-xl border border-slate-300 bg-white hover:bg-slate-100 text-xs sm:text-sm font-semibold text-slate-800 inline-flex items-center gap-1.5 cursor-pointer transition-colors"
                  >
                    {copiedTarget === 'respondent' ? (
                      <>
                        <Check className="w-4 h-4 text-emerald-700" aria-hidden="true" />
                        <span className="text-emerald-700">回答URLコピー済み</span>
                      </>
                    ) : (
                      <>
                        <Globe className="w-4 h-4 text-slate-600" aria-hidden="true" />
                        <span>回答URLをコピー</span>
                      </>
                    )}
                  </button>
                )}
              </div>

              <button
                type="button"
                onClick={onClose}
                className="min-h-[40px] px-6 rounded-xl bg-blue-600 hover:bg-blue-700 text-white text-sm font-bold cursor-pointer transition-colors ml-auto"
              >
                完了
              </button>
            </div>
          </motion.div>
        </motion.div>
      )}
    </AnimatePresence>
  );
}
