import { useEffect, useState, type FormEvent } from 'react';
import { AnimatePresence, motion } from 'motion/react';
import {
  AlertCircle,
  Check,
  CheckCircle2,
  Copy,
  Loader2,
  Mail,
  Share2,
  Trash2,
  UserPlus,
  Users,
  X,
} from 'lucide-react';
import { api } from '../lib/api';
import type { AdminUserRole, SurveyCollaboratorView } from '../types/survey';

interface SurveyShareModalProps {
  open: boolean;
  token: string | null;
  surveyId: string;
  surveyTitle: string;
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
  onClose,
  onCollaboratorsChanged,
}: SurveyShareModalProps) {
  const [collaborators, setCollaborators] = useState<SurveyCollaboratorView[]>([]);
  const [canManage, setCanManage] = useState(false);
  const [availableUsers, setAvailableUsers] = useState<
    { id: string; email: string; displayName: string; role: AdminUserRole }[]
  >([]);
  const [loading, setLoading] = useState(false);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const [emailInput, setEmailInput] = useState('');
  const [copiedUrl, setCopiedUrl] = useState(false);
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
    setEmailInput('');
    loadCollaborators();
  }, [open, surveyId, token]);

  const unsharedUsers = availableUsers.filter(
    (u) => !collaborators.some((c) => c.userId === u.id || c.email === u.email)
  );

  const handleAddCollaborator = async (e: FormEvent) => {
    e.preventDefault();
    setError(null);
    setNotice(null);

    const normalized = emailInput.trim().toLowerCase();
    if (!normalized || !STRICT_EMAIL_RE.test(normalized)) {
      setError('有効なメールアドレス（name@example.com）を入力してください。');
      return;
    }

    setSubmitting(true);
    try {
      const res = await api.addSurveyCollaborator(token, surveyId, { email: normalized });
      setCollaborators((prev) => [...prev, res.collaborator]);
      setEmailInput('');
      setNotice(
        res.emailSent
          ? `${res.collaborator.email} を共同編集メンバーに追加し、通知メールを送信しました。`
          : `${res.collaborator.email} を共同編集メンバーに追加しました。${res.emailNote ? `（${res.emailNote}）` : ''}`
      );
      onCollaboratorsChanged?.();
    } catch (err) {
      setError(err instanceof Error ? err.message : '共有メンバーの追加に失敗しました。');
    } finally {
      setSubmitting(false);
    }
  };

  const handleRemoveCollaborator = async (collab: SurveyCollaboratorView) => {
    setError(null);
    setNotice(null);
    setBusyId(collab.userId);
    try {
      await api.removeSurveyCollaborator(token, surveyId, collab.userId);
      setCollaborators((prev) => prev.filter((c) => c.userId !== collab.userId));
      setNotice(`${collab.email} の共有を解除しました。`);
      onCollaboratorsChanged?.();
    } catch (err) {
      setError(err instanceof Error ? err.message : '共有の解除に失敗しました。');
    } finally {
      setBusyId(null);
    }
  };

  const handleCopyEditorUrl = async () => {
    const editorUrl = `${window.location.origin}/admin/surveys/${surveyId}/edit`;
    try {
      await navigator.clipboard.writeText(editorUrl);
      setCopiedUrl(true);
      setTimeout(() => setCopiedUrl(false), 1800);
    } catch {
      // ignore clipboard errors
    }
  };

  return (
    <AnimatePresence>
      {open && (
        <motion.div
          initial={{ opacity: 0 }}
          animate={{ opacity: 1 }}
          exit={{ opacity: 0 }}
          transition={{ duration: 0.18 }}
          className="fixed inset-0 z-50 bg-slate-900/40 backdrop-blur-xs flex items-end sm:items-center justify-center sm:p-4"
          role="dialog"
          aria-modal="true"
          aria-labelledby="survey-share-modal-title"
        >
          <motion.div
            initial={{ opacity: 0, y: 36, scale: 0.98 }}
            animate={{ opacity: 1, y: 0, scale: 1 }}
            exit={{ opacity: 0, y: 28, scale: 0.98 }}
            transition={{ duration: 0.28, ease: EASE_OUT_EXPO }}
            className="glass-card rounded-t-3xl sm:rounded-3xl max-w-2xl w-full max-h-[90dvh] overflow-y-auto p-5 sm:p-7 pb-safe space-y-5"
          >
            <div className="flex items-center justify-between gap-3 pb-3 border-b border-slate-200">
              <div className="flex items-center gap-2.5 min-w-0">
                <span className="w-10 h-10 rounded-xl bg-blue-50 border border-blue-200 flex items-center justify-center text-blue-700 shrink-0">
                  <Share2 className="w-5 h-5" aria-hidden="true" />
                </span>
                <div className="min-w-0">
                  <h2 id="survey-share-modal-title" className="text-lg font-bold text-slate-900 truncate">
                    共有・同時共同編集
                  </h2>
                  <p className="text-[13px] text-slate-700 truncate">
                    「{surveyTitle || '無題のアンケート'}」を他ユーザーとリアルタイム共同編集します
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={onClose}
                aria-label="閉じる"
                className="min-w-[44px] min-h-[44px] flex items-center justify-center rounded-xl text-slate-600 hover:text-slate-900 hover:bg-slate-100 cursor-pointer shrink-0"
              >
                <X className="w-5 h-5" aria-hidden="true" />
              </button>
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

            {/* Direct editor link copy */}
            <div className="glass-subcard rounded-2xl p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
              <div className="min-w-0">
                <div className="text-xs font-bold text-slate-800">共同編集ページのURL</div>
                <div className="mt-0.5 font-mono text-xs text-slate-700 truncate">
                  {typeof window !== 'undefined'
                    ? `${window.location.origin}/admin/surveys/${surveyId}/edit`
                    : `/admin/surveys/${surveyId}/edit`}
                </div>
              </div>
              <button
                type="button"
                onClick={handleCopyEditorUrl}
                className="min-h-[40px] px-3.5 rounded-xl bg-white border border-slate-200 hover:bg-slate-50 text-xs font-bold text-slate-800 inline-flex items-center justify-center gap-1.5 cursor-pointer shrink-0"
              >
                {copiedUrl ? (
                  <>
                    <Check className="w-3.5 h-3.5 text-emerald-700" aria-hidden="true" />
                    <span className="text-emerald-700">コピー済み</span>
                  </>
                ) : (
                  <>
                    <Copy className="w-3.5 h-3.5" aria-hidden="true" />
                    <span>URLをコピー</span>
                  </>
                )}
              </button>
            </div>

            {/* Collaborator list */}
            <section className="space-y-2.5">
              <div className="flex items-center justify-between">
                <div className="flex items-center gap-1.5 text-sm font-bold text-slate-900">
                  <Users className="w-4 h-4 text-blue-700" aria-hidden="true" />
                  <span>アクセス可能なメンバー（{collaborators.length}名）</span>
                </div>
              </div>

              {loading ? (
                <div className="py-6 flex items-center justify-center gap-2 text-sm text-slate-600">
                  <Loader2 className="w-4 h-4 animate-spin" aria-hidden="true" />
                  <span>読み込み中...</span>
                </div>
              ) : collaborators.length === 0 ? (
                <div className="glass-subcard rounded-2xl p-4 text-sm text-slate-700">
                  共有メンバーはまだ追加されていません（システムオーナーおよび作成者がアクセスできます）。
                </div>
              ) : (
                <div className="space-y-2">
                  {collaborators.map((collab) => (
                    <div
                      key={collab.id}
                      className="glass-subcard rounded-2xl px-4 py-3 flex items-center justify-between gap-3"
                    >
                      <div className="min-w-0">
                        <div className="flex flex-wrap items-center gap-2">
                          <span className="text-sm font-bold text-slate-900 truncate">
                            {collab.displayName}
                          </span>
                          <span
                            className={`inline-flex items-center px-2 py-0.5 rounded-md text-[11px] font-bold ${
                              collab.role === 'owner'
                                ? 'bg-blue-50 text-blue-800 border border-blue-200'
                                : 'bg-emerald-50 text-emerald-800 border border-emerald-200'
                            }`}
                          >
                            {collab.role === 'owner' ? '作成者 / オーナー' : '共同編集者'}
                          </span>
                        </div>
                        <div className="mt-0.5 font-mono text-xs text-slate-700 truncate">
                          {collab.email}
                        </div>
                      </div>

                      {canManage && collab.role !== 'owner' && (
                        <button
                          type="button"
                          disabled={busyId === collab.userId}
                          onClick={() => handleRemoveCollaborator(collab)}
                          className="min-h-[38px] px-3 rounded-xl text-xs font-semibold text-red-700 bg-white border border-red-200 hover:bg-red-50 inline-flex items-center gap-1 disabled:opacity-60 cursor-pointer shrink-0"
                        >
                          <Trash2 className="w-3.5 h-3.5" aria-hidden="true" />
                          <span>{busyId === collab.userId ? '解除中...' : '共有解除'}</span>
                        </button>
                      )}
                    </div>
                  ))}
                </div>
              )}
            </section>

            {/* Invite / Share Form */}
            {canManage && (
              <form
                onSubmit={handleAddCollaborator}
                className="glass-subcard rounded-2xl p-4 sm:p-5 space-y-3.5"
              >
                <div className="flex items-center gap-2 text-sm font-bold text-slate-900">
                  <UserPlus className="w-4 h-4 text-blue-700" aria-hidden="true" />
                  <span>共同編集者を追加してメール通知</span>
                </div>

                {unsharedUsers.length > 0 && (
                  <div>
                    <label
                      htmlFor="share-user-preset"
                      className="block text-xs font-semibold text-slate-800 mb-1"
                    >
                      登録済みユーザーから選択
                    </label>
                    <select
                      id="share-user-preset"
                      value={unsharedUsers.some((u) => u.email === emailInput) ? emailInput : ''}
                      onChange={(e) => {
                        if (e.target.value) {
                          setEmailInput(e.target.value);
                          setError(null);
                        }
                      }}
                      className="glass-input w-full h-11 px-3 rounded-xl text-sm text-slate-900 cursor-pointer"
                    >
                      <option value="">一覧からユーザーを選択...</option>
                      {unsharedUsers.map((u) => (
                        <option key={u.id} value={u.email}>
                          {u.displayName} ({u.email})
                        </option>
                      ))}
                    </select>
                  </div>
                )}

                <div>
                  <label
                    htmlFor="share-user-email"
                    className="block text-xs font-semibold text-slate-800 mb-1"
                  >
                    共有相手のメールアドレス（登録済みユーザー）
                  </label>
                  <div className="relative">
                    <Mail
                      className="w-4 h-4 text-slate-500 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none"
                      aria-hidden="true"
                    />
                    <input
                      id="share-user-email"
                      type="email"
                      value={emailInput}
                      onChange={(e) => {
                        setEmailInput(e.target.value);
                        setError(null);
                      }}
                      placeholder="name@example.com"
                      className="glass-input w-full h-11 pl-9 pr-3.5 rounded-xl text-sm text-slate-900 placeholder:text-slate-500"
                    />
                  </div>
                  <p className="mt-1.5 text-xs text-slate-700 leading-relaxed">
                    追加すると、共有相手にリアルタイム編集リンク付きの案内メールが送信されます。
                  </p>
                </div>

                <div className="flex items-center justify-end gap-2.5 pt-1">
                  <button
                    type="button"
                    onClick={onClose}
                    className="min-h-[44px] px-4 text-sm font-semibold text-slate-800 bg-white border border-slate-200 rounded-xl hover:bg-slate-50 cursor-pointer"
                  >
                    閉じる
                  </button>
                  <motion.button
                    type="submit"
                    disabled={submitting}
                    whileTap={{ scale: 0.97 }}
                    className="min-h-[44px] px-5 text-sm font-bold text-white bg-blue-600 rounded-xl hover:bg-blue-700 inline-flex items-center gap-1.5 disabled:opacity-60 cursor-pointer shadow-sm"
                  >
                    {submitting ? (
                      <Loader2 className="w-4 h-4 animate-spin" aria-hidden="true" />
                    ) : (
                      <Share2 className="w-4 h-4" aria-hidden="true" />
                    )}
                    <span>{submitting ? '共有中...' : '共有して通知を送る'}</span>
                  </motion.button>
                </div>
              </form>
            )}

            {!canManage && (
              <div className="flex justify-end">
                <button
                  type="button"
                  onClick={onClose}
                  className="min-h-[44px] px-4 text-sm font-semibold text-slate-800 bg-white border border-slate-200 rounded-xl hover:bg-slate-50 cursor-pointer"
                >
                  閉じる
                </button>
              </div>
            )}
          </motion.div>
        </motion.div>
      )}
    </AnimatePresence>
  );
}
