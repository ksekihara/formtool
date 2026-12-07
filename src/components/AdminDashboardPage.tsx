import { useEffect, useMemo, useState } from 'react';
import { AnimatePresence, motion } from 'motion/react';
import {
  AlertTriangle,
  BarChart3,
  Check,
  ChevronDown,
  Copy,
  CreditCard,
  ExternalLink,
  FolderOpen,
  Link2,
  Mail,
  Pencil,
  Plus,
  Search,
  ShieldCheck,
  Trash2,
  Users,
} from 'lucide-react';
import { api } from '../lib/api';
import { normalizeSlug, validateSlugFormat } from '../lib/surveyUtils';
import type { AuthStatus, SmtpSettingsView, Survey, SurveyStatus } from '../types/survey';
import { CloudflareSettingsModal } from './CloudflareSettingsModal';
import { CollectedFilesModal } from './CollectedFilesModal';
import { AdminDashboardSkeleton } from './Skeletons';
import { SmtpSettingsModal } from './SmtpSettingsModal';
import { formatJaDateTime, StatusLabel } from './StatusLabel';
import { StripeSettingsModal } from './StripeSettingsModal';
import { UserManagementModal } from './UserManagementModal';

interface AdminDashboardPageProps {
  token: string | null;
  authStatus: AuthStatus | null;
  onNavigate: (path: string) => void;
  onAuthRefresh?: () => void;
}

const EASE_OUT_EXPO: [number, number, number, number] = [0.16, 1, 0.3, 1];

export function AdminDashboardPage({
  token,
  authStatus,
  onNavigate,
  onAuthRefresh,
}: AdminDashboardPageProps) {
  const [surveys, setSurveys] = useState<Survey[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const [query, setQuery] = useState('');
  const [statusFilter, setStatusFilter] = useState<'all' | SurveyStatus>('all');
  const [copiedId, setCopiedId] = useState<string | null>(null);

  const [editingSlugSurvey, setEditingSlugSurvey] = useState<Survey | null>(null);
  const [slugDraft, setSlugDraft] = useState('');
  const [slugError, setSlugError] = useState<string | null>(null);
  const [savingSlug, setSavingSlug] = useState(false);

  const [confirmDelete, setConfirmDelete] = useState<Survey | null>(null);
  const [deleting, setDeleting] = useState(false);
  const [smtpOpen, setSmtpOpen] = useState(false);
  const [smtpStatus, setSmtpStatus] = useState<SmtpSettingsView | null>(null);
  const [cloudflareOpen, setCloudflareOpen] = useState(false);
  const [stripeOpen, setStripeOpen] = useState(false);
  const [usersOpen, setUsersOpen] = useState(false);
  const [filesOpen, setFilesOpen] = useState(false);

  const refreshSmtpStatus = () => {
    api
      .getSmtpSettings(token)
      .then((res) => setSmtpStatus(res.settings))
      .catch(() => undefined);
  };

  const fetchSurveys = () => {
    setLoading(true);
    api
      .listAdminSurveys(token)
      .then((res) => {
        setSurveys(res.surveys);
        setError(null);
      })
      .catch((err) => {
        setError(err instanceof Error ? err.message : '一覧の取得に失敗しました。');
      })
      .finally(() => setLoading(false));
  };

  useEffect(() => {
    fetchSurveys();
    refreshSmtpStatus();
  }, [token]);

  const filteredSurveys = useMemo(() => {
    const q = query.trim().toLowerCase();
    return surveys.filter((s) => {
      if (statusFilter !== 'all' && s.status !== statusFilter) return false;
      if (!q) return true;
      return (
        s.title.toLowerCase().includes(q) ||
        s.slug.toLowerCase().includes(q) ||
        s.description.toLowerCase().includes(q)
      );
    });
  }, [surveys, query, statusFilter]);

  const handleCopyPermalink = async (survey: Survey) => {
    const url = `${window.location.origin}/s/${survey.slug}`;
    try {
      await navigator.clipboard.writeText(url);
      setCopiedId(survey.id);
      setTimeout(() => setCopiedId(null), 1800);
    } catch {
      // ignore clipboard error
    }
  };

  const handleStatusChange = async (survey: Survey, nextStatus: SurveyStatus) => {
    try {
      await api.updateSurveyStatus(token, survey.id, nextStatus);
      setSurveys((prev) =>
        prev.map((item) =>
          item.id === survey.id
            ? {
                ...item,
                status: nextStatus,
                publishedStatus: nextStatus,
                updatedAt: new Date().toISOString(),
              }
            : item
        )
      );
    } catch (err) {
      setError(err instanceof Error ? err.message : 'ステータス変更に失敗しました。');
    }
  };

  const handleSaveQuickSlug = async () => {
    if (!editingSlugSurvey) return;
    const fmt = validateSlugFormat(slugDraft);
    if (!fmt.valid) {
      setSlugError(fmt.reason || '無効なスラッグです。');
      return;
    }
    setSavingSlug(true);
    setSlugError(null);
    try {
      const check = await api.checkSlugAvailability(token, fmt.normalized, editingSlugSurvey.id);
      if (!check.available) {
        setSlugError(check.reason || 'このパーマリンクは既に使用されています。');
        setSavingSlug(false);
        return;
      }
      const shouldPublish =
        !editingSlugSurvey.hasUnpublishedChanges &&
        editingSlugSurvey.publishedStatus !== 'draft';
      const res = await api.updateSurvey(token, editingSlugSurvey.id, {
        title: editingSlugSurvey.title,
        description: editingSlugSurvey.description,
        slug: fmt.normalized,
        status: editingSlugSurvey.status,
        closesAt: editingSlugSurvey.closesAt,
        sections: editingSlugSurvey.sections,
        questions: editingSlugSurvey.questions,
        notification: editingSlugSurvey.notification,
        payment: editingSlugSurvey.payment,
        security: editingSlugSurvey.security,
        publish: shouldPublish,
      });
      setSurveys((prev) =>
        prev.map((item) => (item.id === editingSlugSurvey.id ? res.survey : item))
      );
      setEditingSlugSurvey(null);
    } catch (err) {
      setSlugError(err instanceof Error ? err.message : 'スラッグ更新に失敗しました。');
    } finally {
      setSavingSlug(false);
    }
  };

  const handleDelete = async () => {
    if (!confirmDelete) return;
    setDeleting(true);
    try {
      await api.deleteSurvey(token, confirmDelete.id);
      setSurveys((prev) => prev.filter((item) => item.id !== confirmDelete.id));
      setConfirmDelete(null);
    } catch (err) {
      setError(err instanceof Error ? err.message : '削除に失敗しました。');
    } finally {
      setDeleting(false);
    }
  };

  if (loading) {
    return <AdminDashboardSkeleton />;
  }

  const totalResponsesAll = surveys.reduce((sum, s) => sum + (s.responseCount ?? 0), 0);
  const publishedCount = surveys.filter((s) => s.status === 'published').length;

  return (
    <main className="max-w-6xl mx-auto px-4 sm:px-6 py-6 sm:py-8">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 pb-5 border-b border-slate-300/70">
        <div>
          <h1 className="text-xl sm:text-2xl font-bold text-slate-900">アンケート管理一覧</h1>
          <div className="mt-1.5 flex flex-wrap items-center gap-2 text-sm text-slate-700 tabular-nums">
            <span>登録数 {surveys.length} 件</span>
            <span aria-hidden="true">·</span>
            <span>公開中 {publishedCount} 件</span>
            <span aria-hidden="true">·</span>
            <span>累計回答 {totalResponsesAll} 件</span>
          </div>
        </div>

        <div className="flex flex-col sm:flex-row sm:items-center gap-2.5 shrink-0 w-full sm:w-auto">
          <div className="flex items-center gap-2">
            <motion.button
              type="button"
              whileTap={{ scale: 0.96 }}
              onClick={() => setFilesOpen(true)}
              title="収集ファイル一覧"
              aria-label="収集ファイル一覧"
              className="w-11 h-11 inline-flex items-center justify-center text-slate-800 glass-subcard rounded-xl hover:bg-white cursor-pointer shrink-0"
            >
              <FolderOpen className="w-5 h-5 text-blue-700" aria-hidden="true" />
            </motion.button>
            <motion.button
              type="button"
              whileTap={{ scale: 0.96 }}
              onClick={() => setUsersOpen(true)}
              title="ユーザー管理"
              aria-label="ユーザー管理"
              className="w-11 h-11 inline-flex items-center justify-center text-slate-800 glass-subcard rounded-xl hover:bg-white cursor-pointer shrink-0"
            >
              <Users className="w-5 h-5 text-blue-700" aria-hidden="true" />
            </motion.button>
            <motion.button
              type="button"
              whileTap={{ scale: 0.96 }}
              onClick={() => setSmtpOpen(true)}
              title="SMTP・メール通知設定"
              aria-label="SMTP・メール通知設定"
              className="relative w-11 h-11 inline-flex items-center justify-center text-slate-800 glass-subcard rounded-xl hover:bg-white cursor-pointer shrink-0"
            >
              <Mail className="w-5 h-5 text-blue-700" aria-hidden="true" />
              {(smtpStatus?.lastDeliveryError || smtpStatus?.passwordUnreadable) && (
                <span
                  className="absolute top-2 right-2 w-2.5 h-2.5 rounded-full bg-amber-500 ring-2 ring-white"
                  aria-label="要確認"
                />
              )}
            </motion.button>
            <motion.button
              type="button"
              whileTap={{ scale: 0.96 }}
              onClick={() => setCloudflareOpen(true)}
              title="Cloudflare Turnstile / Tunnel 設定"
              aria-label="Cloudflare Turnstile / Tunnel 設定"
              className="w-11 h-11 inline-flex items-center justify-center text-slate-800 glass-subcard rounded-xl hover:bg-white cursor-pointer shrink-0"
            >
              <ShieldCheck className="w-5 h-5 text-orange-600" aria-hidden="true" />
            </motion.button>
            <motion.button
              type="button"
              whileTap={{ scale: 0.96 }}
              onClick={() => setStripeOpen(true)}
              title="Stripe 決済・領収書設定"
              aria-label="Stripe 決済・領収書設定"
              className="w-11 h-11 inline-flex items-center justify-center text-slate-800 glass-subcard rounded-xl hover:bg-white cursor-pointer shrink-0"
            >
              <CreditCard className="w-5 h-5 text-indigo-700" aria-hidden="true" />
            </motion.button>
          </div>
          <motion.button
            type="button"
            whileTap={{ scale: 0.97 }}
            onClick={() => onNavigate('/admin/new')}
            className="min-h-[44px] w-full sm:w-auto inline-flex items-center justify-center gap-1.5 px-5 text-sm font-bold text-white bg-blue-600 rounded-xl hover:bg-blue-700 transition-colors cursor-pointer whitespace-nowrap shadow-sm"
          >
            <Plus className="w-4 h-4" aria-hidden="true" />
            <span>新しくアンケートを作る</span>
          </motion.button>
        </div>
      </div>

      {/* Filter & search bar */}
      <div className="mt-5 flex flex-col sm:flex-row sm:items-center justify-between gap-3 sm:gap-4">
        <div className="relative flex-1 sm:max-w-sm">
          <Search
            className="w-4 h-4 text-slate-600 absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none"
            aria-hidden="true"
          />
          <input
            type="search"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="アンケート名やスラッグで検索..."
            className="glass-input w-full h-12 pl-10 pr-4 rounded-xl text-sm text-slate-900 placeholder:text-slate-600"
          />
        </div>

        <div className="glass-segmented grid grid-cols-4 sm:inline-flex items-center gap-1 p-1 rounded-xl">
          {(
            [
              ['all', 'すべて'],
              ['published', '公開中'],
              ['draft', '下書き'],
              ['closed', '受付終了'],
            ] as const
          ).map(([val, label]) => {
            const active = statusFilter === val;
            return (
              <button
                key={val}
                type="button"
                onClick={() => setStatusFilter(val)}
                className={`relative min-h-[40px] px-3.5 text-sm font-semibold rounded-lg transition-colors cursor-pointer whitespace-nowrap ${
                  active ? 'text-slate-900' : 'text-slate-700 hover:text-slate-900'
                }`}
              >
                {active && (
                  <motion.span
                    layoutId="admin-status-filter-indicator"
                    transition={{ type: 'spring', stiffness: 420, damping: 32 }}
                    className="absolute inset-0 bg-white rounded-lg shadow-xs"
                  />
                )}
                <span className="relative z-10">{label}</span>
              </button>
            );
          })}
        </div>
      </div>

      {error && (
        <div className="mt-4 p-4 rounded-xl border border-red-300 bg-red-50 text-sm font-semibold text-red-800">
          {error}
        </div>
      )}

      {authStatus?.storageWarning && (
        <div
          role="alert"
          className="mt-4 p-4 rounded-xl border border-amber-300 bg-amber-50/90 text-sm font-semibold text-amber-950 flex items-start gap-2.5"
        >
          <AlertTriangle className="w-4 h-4 text-amber-700 shrink-0 mt-0.5" aria-hidden="true" />
          <span>{authStatus.storageWarning}</span>
        </div>
      )}

      {(smtpStatus?.passwordUnreadable || smtpStatus?.lastDeliveryError) && (
        <div
          role="alert"
          className="mt-4 p-4 rounded-xl border border-amber-300 bg-amber-50/90 text-sm text-amber-950 flex flex-col sm:flex-row sm:items-center justify-between gap-3"
        >
          <div className="flex items-start gap-2.5 font-semibold">
            <AlertTriangle className="w-4 h-4 text-amber-700 shrink-0 mt-0.5" aria-hidden="true" />
            <span>
              {smtpStatus.passwordUnreadable
                ? '保存済みSMTPパスワードを復号できませんでした。SMTP設定を開いてパスワードを再保存してください。'
                : `SMTPメール通知エラー: ${smtpStatus.lastDeliveryError?.message}`}
            </span>
          </div>
          <button
            type="button"
            onClick={() => setSmtpOpen(true)}
            className="min-h-[40px] px-3.5 text-sm font-bold text-amber-950 bg-white border border-amber-300 rounded-xl hover:bg-amber-100 cursor-pointer shrink-0"
          >
            SMTP設定を確認
          </button>
        </div>
      )}

      {filteredSurveys.length === 0 ? (
        <motion.section
          initial={{ opacity: 0, y: 10 }}
          animate={{ opacity: 1, y: 0 }}
          className="mt-6 glass-card rounded-2xl p-10 text-center space-y-3"
        >
          <p className="text-base font-bold text-slate-900">一致するアンケートがありません</p>
          <p className="text-sm text-slate-700">
            検索条件を変更するか、右上のボタンから新しいアンケートを作成してください。
          </p>
          <motion.button
            type="button"
            whileTap={{ scale: 0.97 }}
            onClick={() => onNavigate('/admin/new')}
            className="mt-2 min-h-[44px] px-5 text-sm font-bold text-white bg-blue-600 rounded-xl hover:bg-blue-700 cursor-pointer"
          >
            新規アンケートを作成する
          </motion.button>
        </motion.section>
      ) : (
        <>
          {/* Mobile clean structured list (no nested card borders, crisp full-width touch targets) */}
          <section className="mt-5 md:hidden glass-card rounded-2xl divide-y divide-slate-200 overflow-hidden">
            {filteredSurveys.map((s) => {
              const canEdit = s.myPermissions?.canEdit ?? true;
              const canViewResults = s.myPermissions?.canViewResults ?? true;
              const canDelete = s.myPermissions?.canDelete ?? true;
              const liveSlug = s.publishedSlug || s.slug;
              const slugDiffers = Boolean(s.publishedSlug && s.publishedSlug !== s.slug);
              return (
                <article key={s.id} className="p-4 space-y-3 bg-white/60">
                  <div className="flex items-start justify-between gap-3">
                    <div className="min-w-0 flex-1">
                      <button
                        type="button"
                        onClick={() =>
                          onNavigate(
                            canEdit
                              ? `/admin/surveys/${s.id}/edit`
                              : `/admin/surveys/${s.id}/results`
                          )
                        }
                        className="group max-w-full inline-flex items-start gap-1.5 text-left text-base font-bold text-slate-900 hover:text-blue-700 leading-snug cursor-pointer"
                      >
                        <span className="min-w-0 break-words [overflow-wrap:anywhere] group-hover:underline underline-offset-4">
                          {s.title}
                        </span>
                        {canEdit && (
                          <Pencil
                            className="w-3.5 h-3.5 mt-1 text-blue-600/75 shrink-0"
                            aria-hidden="true"
                          />
                        )}
                      </button>

                      <div className="mt-1.5 flex flex-wrap items-center gap-x-2 gap-y-0.5 text-xs font-medium text-slate-700 tabular-nums">
                        <StatusLabel status={s.publishedStatus ?? s.status} closesAt={s.closesAt} />
                        {s.hasUnpublishedChanges && (
                          <>
                            <span aria-hidden="true">·</span>
                            <span className="font-bold text-amber-700">未公開の変更あり</span>
                          </>
                        )}
                      </div>

                      <div className="mt-1 flex flex-wrap items-center gap-x-2 gap-y-0.5 text-[13px] font-medium text-slate-600 tabular-nums">
                        <span>質問 {s.questions.length} 問</span>
                        <span aria-hidden="true">·</span>
                        <span>回答 {s.responseCount ?? 0} 件</span>
                        {(s.collaboratorCount ?? 0) > 1 && (
                          <>
                            <span aria-hidden="true">·</span>
                            <span className="text-blue-700 font-semibold">
                              共有 {s.collaboratorCount}名
                            </span>
                          </>
                        )}
                        <span aria-hidden="true">·</span>
                        <span>更新 {formatJaDateTime(s.updatedAt)}</span>
                      </div>
                    </div>

                    {canDelete && (
                      <button
                        type="button"
                        onClick={() => setConfirmDelete(s)}
                        title="削除する"
                        aria-label={`${s.title} を削除`}
                        className="min-w-[44px] min-h-[44px] -mr-2 -mt-1 flex items-center justify-center rounded-xl text-slate-500 hover:text-red-700 hover:bg-red-50 cursor-pointer shrink-0"
                      >
                        <Trash2 className="w-4 h-4" />
                      </button>
                    )}
                  </div>

                  {/* URL bar */}
                  <div className="flex items-center justify-between gap-2 pt-2 border-t border-slate-200/70">
                    <div className="min-w-0 flex-1">
                      <code className="block font-notosans text-[13px] font-semibold text-slate-800 break-words [overflow-wrap:anywhere]">
                        /s/{liveSlug}
                      </code>
                      {slugDiffers && (
                        <div className="text-[11px] font-notosans text-amber-700 break-words [overflow-wrap:anywhere]">
                          下書きURL: /s/{s.slug}
                        </div>
                      )}
                    </div>
                    <div className="flex items-center gap-1 shrink-0">
                      {canEdit && (
                        <button
                          type="button"
                          onClick={() => {
                            setEditingSlugSurvey(s);
                            setSlugDraft(s.slug);
                            setSlugError(null);
                          }}
                          title="URL変更"
                          aria-label="回答用URLを変更"
                          className="min-w-[44px] min-h-[44px] inline-flex items-center justify-center rounded-xl text-slate-700 hover:text-blue-700 hover:bg-blue-50 cursor-pointer"
                        >
                          <Link2 className="w-4 h-4" />
                        </button>
                      )}
                      <button
                        type="button"
                        onClick={() => handleCopyPermalink(s)}
                        title="URLをコピー"
                        aria-label="URLをコピー"
                        className="min-w-[44px] min-h-[44px] inline-flex items-center justify-center rounded-xl text-slate-700 hover:text-slate-900 hover:bg-slate-100 cursor-pointer"
                      >
                        {copiedId === s.id ? (
                          <Check className="w-4 h-4 text-emerald-700" />
                        ) : (
                          <Copy className="w-4 h-4" />
                        )}
                      </button>
                      <button
                        type="button"
                        onClick={() => onNavigate(`/s/${liveSlug}`)}
                        title="回答画面を開く"
                        aria-label="回答画面を開く"
                        className="min-w-[44px] min-h-[44px] inline-flex items-center justify-center rounded-xl text-slate-700 hover:text-blue-700 hover:bg-blue-50 cursor-pointer"
                      >
                        <ExternalLink className="w-4 h-4" />
                      </button>
                    </div>
                  </div>

                  {/* Mobile Actions */}
                  <div className="grid grid-cols-3 gap-2">
                    {canEdit ? (
                      <div className="relative">
                        <select
                          aria-label={`${s.title} のステータスを変更`}
                          value={s.publishedStatus ?? s.status}
                          onChange={(e) => handleStatusChange(s, e.target.value as SurveyStatus)}
                          className="glass-input appearance-none w-full h-11 pl-3 pr-7 rounded-xl text-xs font-semibold text-slate-800 cursor-pointer"
                        >
                          <option value="draft">下書き</option>
                          <option value="published">公開中</option>
                          <option value="closed">受付終了</option>
                        </select>
                        <ChevronDown
                          className="w-3.5 h-3.5 text-slate-500 absolute right-2 top-1/2 -translate-y-1/2 pointer-events-none"
                          aria-hidden="true"
                        />
                      </div>
                    ) : (
                      <div className="h-11 px-2 rounded-xl border border-slate-200 bg-slate-50 flex items-center justify-center text-xs font-semibold text-slate-500">
                        閲覧のみ
                      </div>
                    )}
                    {canViewResults && (
                      <button
                        type="button"
                        onClick={() => onNavigate(`/admin/surveys/${s.id}/results`)}
                        className="min-h-[44px] inline-flex items-center justify-center gap-1 text-[13px] font-bold text-blue-800 bg-blue-50/80 border border-blue-200/80 rounded-xl hover:bg-blue-100/80 cursor-pointer"
                      >
                        <BarChart3 className="w-4 h-4 shrink-0" aria-hidden="true" />
                        <span>集計</span>
                      </button>
                    )}
                    {canEdit && (
                      <button
                        type="button"
                        onClick={() => onNavigate(`/admin/surveys/${s.id}/edit`)}
                        className="min-h-[44px] inline-flex items-center justify-center gap-1 text-[13px] font-bold text-slate-900 bg-white border border-slate-200 rounded-xl hover:bg-slate-50 cursor-pointer"
                      >
                        <Pencil className="w-4 h-4 shrink-0" aria-hidden="true" />
                        <span>編集</span>
                      </button>
                    )}
                  </div>
                </article>
              );
            })}
          </section>

          {/* Desktop clean structured list (zero horizontal clipping or table overflow) */}
          <section className="mt-6 hidden md:block glass-card rounded-2xl divide-y divide-slate-200 overflow-hidden">
            {filteredSurveys.map((s) => {
              const canEdit = s.myPermissions?.canEdit ?? true;
              const canViewResults = s.myPermissions?.canViewResults ?? true;
              const canDelete = s.myPermissions?.canDelete ?? true;
              const liveSlug = s.publishedSlug || s.slug;
              const slugDiffers = Boolean(s.publishedSlug && s.publishedSlug !== s.slug);

              return (
                <article
                  key={s.id}
                  className="px-6 py-4.5 flex items-center justify-between gap-6 hover:bg-white/75 transition-colors"
                >
                  <div className="min-w-0 flex-1 space-y-1.5">
                    <div className="flex flex-wrap items-center gap-x-3 gap-y-1 min-w-0">
                      <button
                        type="button"
                        onClick={() =>
                          onNavigate(
                            canEdit
                              ? `/admin/surveys/${s.id}/edit`
                              : `/admin/surveys/${s.id}/results`
                          )
                        }
                        className="group inline-flex items-center gap-1.5 max-w-full text-left font-bold text-base text-slate-900 hover:text-blue-700 cursor-pointer transition-colors min-w-0"
                      >
                        <span className="break-words [overflow-wrap:anywhere] group-hover:underline underline-offset-4">
                          {s.title}
                        </span>
                        {canEdit && (
                          <Pencil
                            className="w-3.5 h-3.5 text-blue-600/70 shrink-0 opacity-70 group-hover:opacity-100 group-hover:translate-x-0.5 transition-all"
                            aria-hidden="true"
                          />
                        )}
                      </button>

                      <div className="flex items-center gap-2 shrink-0">
                        <StatusLabel status={s.publishedStatus ?? s.status} closesAt={s.closesAt} />
                        {s.hasUnpublishedChanges && (
                          <span className="text-xs font-bold text-amber-700">
                            · 未公開の変更あり
                          </span>
                        )}
                      </div>
                    </div>

                    <div className="flex flex-wrap items-center gap-x-2.5 gap-y-1 text-[13px] text-slate-700 tabular-nums">
                      <span>質問 {s.questions.length} 問</span>
                      {s.sections && s.sections.length > 1 && (
                        <>
                          <span aria-hidden="true">·</span>
                          <span>{s.sections.length} セクション</span>
                        </>
                      )}
                      <span aria-hidden="true">·</span>
                      <span className="font-semibold text-slate-900">
                        回答 {s.responseCount ?? 0} 件
                      </span>
                      {(s.collaboratorCount ?? 0) > 1 && (
                        <>
                          <span aria-hidden="true">·</span>
                          <span className="text-blue-700 font-semibold">
                            共有 {s.collaboratorCount}名
                          </span>
                        </>
                      )}
                      {s.closesAt && (
                        <>
                          <span aria-hidden="true">·</span>
                          <span>期限 {formatJaDateTime(s.closesAt)}</span>
                        </>
                      )}
                      <span aria-hidden="true">·</span>
                      <span className="text-slate-600">更新 {formatJaDateTime(s.updatedAt)}</span>
                    </div>

                    <div className="flex flex-wrap items-center gap-x-2 gap-y-1 pt-0.5 text-[13px]">
                      <code className="font-notosans font-semibold text-slate-800 break-words [overflow-wrap:anywhere]">
                        /s/{liveSlug}
                      </code>
                      {slugDiffers && (
                        <span className="font-notosans text-xs text-amber-700">
                          (下書きURL: /s/{s.slug})
                        </span>
                      )}
                      <div className="inline-flex items-center gap-1">
                        {canEdit && (
                          <button
                            type="button"
                            onClick={() => {
                              setEditingSlugSurvey(s);
                              setSlugDraft(s.slug);
                              setSlugError(null);
                            }}
                            title="パーマリンクを変更"
                            className="min-h-[32px] px-2 inline-flex items-center gap-1 rounded-lg text-xs font-semibold text-slate-600 hover:text-blue-700 hover:bg-blue-50 cursor-pointer"
                          >
                            <Link2 className="w-3.5 h-3.5" />
                            <span>URL変更</span>
                          </button>
                        )}
                        <button
                          type="button"
                          onClick={() => handleCopyPermalink(s)}
                          title="URLをコピー"
                          className="min-h-[32px] px-2 inline-flex items-center gap-1 rounded-lg text-xs font-semibold text-slate-600 hover:text-slate-900 hover:bg-slate-100 cursor-pointer"
                        >
                          {copiedId === s.id ? (
                            <>
                              <Check className="w-3.5 h-3.5 text-emerald-700" />
                              <span className="text-emerald-700 font-bold">コピー済</span>
                            </>
                          ) : (
                            <>
                              <Copy className="w-3.5 h-3.5" />
                              <span>コピー</span>
                            </>
                          )}
                        </button>
                        <button
                          type="button"
                          onClick={() => onNavigate(`/s/${liveSlug}`)}
                          title="回答画面を開く"
                          aria-label={`${s.title} の回答画面を開く`}
                          className="min-w-[32px] min-h-[32px] inline-flex items-center justify-center rounded-lg text-slate-600 hover:text-blue-700 hover:bg-blue-50 cursor-pointer"
                        >
                          <ExternalLink className="w-3.5 h-3.5" />
                        </button>
                      </div>
                    </div>
                  </div>

                  <div className="flex items-center gap-2 shrink-0">
                    {canEdit && (
                      <div className="relative">
                        <select
                          aria-label={`${s.title} のステータスを変更`}
                          value={s.publishedStatus ?? s.status}
                          onChange={(e) => handleStatusChange(s, e.target.value as SurveyStatus)}
                          className="glass-input appearance-none h-10 pl-3 pr-8 rounded-xl text-[13px] font-semibold text-slate-800 cursor-pointer"
                        >
                          <option value="draft">下書き</option>
                          <option value="published">公開中</option>
                          <option value="closed">受付終了</option>
                        </select>
                        <ChevronDown
                          className="w-3.5 h-3.5 text-slate-500 absolute right-2.5 top-1/2 -translate-y-1/2 pointer-events-none"
                          aria-hidden="true"
                        />
                      </div>
                    )}
                    {canViewResults && (
                      <motion.button
                        type="button"
                        whileTap={{ scale: 0.96 }}
                        onClick={() => onNavigate(`/admin/surveys/${s.id}/results`)}
                        className="min-h-[40px] inline-flex items-center gap-1.5 px-3.5 text-[13px] font-bold text-blue-800 bg-blue-50/90 border border-blue-200 rounded-xl hover:bg-blue-100/90 cursor-pointer whitespace-nowrap"
                      >
                        <BarChart3 className="w-4 h-4" aria-hidden="true" />
                        <span>集計を見る</span>
                      </motion.button>
                    )}
                    {canEdit && (
                      <motion.button
                        type="button"
                        whileTap={{ scale: 0.96 }}
                        onClick={() => onNavigate(`/admin/surveys/${s.id}/edit`)}
                        className="min-h-[40px] inline-flex items-center gap-1.5 px-3.5 text-[13px] font-bold text-slate-800 bg-white border border-slate-200 rounded-xl hover:bg-slate-50 cursor-pointer whitespace-nowrap"
                      >
                        <Pencil className="w-4 h-4" aria-hidden="true" />
                        <span>編集</span>
                      </motion.button>
                    )}
                    {canDelete && (
                      <button
                        type="button"
                        onClick={() => setConfirmDelete(s)}
                        title="削除する"
                        aria-label={`${s.title} を削除`}
                        className="min-w-[40px] min-h-[40px] flex items-center justify-center rounded-xl text-slate-500 hover:text-red-700 hover:bg-red-50 cursor-pointer"
                      >
                        <Trash2 className="w-4 h-4" />
                      </button>
                    )}
                  </div>
                </article>
              );
            })}
          </section>
        </>
      )}

      {/* Quick Permalink Change Bottom Sheet / Modal */}
      <AnimatePresence>
        {editingSlugSurvey && (
          <motion.div
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            transition={{ duration: 0.18 }}
            className="fixed inset-0 z-50 bg-slate-900/40 backdrop-blur-xs flex items-end sm:items-center justify-center sm:p-4"
            role="dialog"
            aria-modal="true"
            aria-labelledby="permalink-modal-title"
          >
            <motion.div
              initial={{ opacity: 0, y: 40, scale: 0.98 }}
              animate={{ opacity: 1, y: 0, scale: 1 }}
              exit={{ opacity: 0, y: 32, scale: 0.98 }}
              transition={{ duration: 0.28, ease: EASE_OUT_EXPO }}
              className="glass-card rounded-2xl max-w-md w-full p-6 pb-safe space-y-4"
            >
              <div className="w-10 h-1.5 bg-slate-300 rounded-full mx-auto sm:hidden" />
              <div className="flex items-center gap-2 text-slate-900">
                <Link2 className="w-5 h-5 text-blue-700" aria-hidden="true" />
                <h2 id="permalink-modal-title" className="text-lg font-bold">
                  回答用URLを変更
                </h2>
              </div>
              <p className="text-sm text-slate-700 leading-relaxed">
                「{editingSlugSurvey.title}」のパーマリンクを変更します。URLを変更しても過去の回答データはすべて維持されます。
              </p>
              <div>
                <label
                  htmlFor="quick-slug-input"
                  className="block text-sm font-semibold text-slate-800 mb-1.5"
                >
                  新しいスラッグ（半角英小文字・数字・ハイフン）
                </label>
                <div className="glass-input flex items-center rounded-xl overflow-hidden">
                  <span className="px-3 text-sm font-notosans text-slate-700 border-r border-slate-300 select-none">
                    /s/
                  </span>
                  <input
                    id="quick-slug-input"
                    type="text"
                    value={slugDraft}
                    onChange={(e) => {
                      setSlugDraft(e.target.value.toLowerCase());
                      setSlugError(null);
                    }}
                    onBlur={() => setSlugDraft((prev) => normalizeSlug(prev) || prev)}
                    className="flex-1 h-12 px-3 bg-transparent font-notosans text-sm text-slate-900 focus:outline-none"
                  />
                </div>
                {editingSlugSurvey.hasUnpublishedChanges && (
                  <p className="mt-2 text-xs font-semibold text-amber-800 bg-amber-50 border border-amber-200 rounded-lg px-3 py-2">
                    このアンケートには未公開の変更があるため、下書きURLのみ更新されます。本番URLへ反映するには編集画面で「変更を公開」を押してください。
                  </p>
                )}
                {slugError && <p className="mt-2 text-sm font-semibold text-red-700">{slugError}</p>}
              </div>

              <div className="flex items-center justify-end gap-2.5 pt-2">
                <button
                  type="button"
                  onClick={() => setEditingSlugSurvey(null)}
                  className="min-h-[44px] px-4 text-sm font-semibold text-slate-800 glass-subcard rounded-xl hover:bg-white cursor-pointer"
                >
                  キャンセル
                </button>
                <motion.button
                  type="button"
                  whileTap={{ scale: 0.97 }}
                  onClick={handleSaveQuickSlug}
                  disabled={savingSlug}
                  className="min-h-[44px] px-5 text-sm font-bold text-white bg-blue-600 rounded-xl hover:bg-blue-700 disabled:opacity-60 cursor-pointer"
                >
                  {savingSlug ? '更新中...' : 'URLを更新する'}
                </motion.button>
              </div>
            </motion.div>
          </motion.div>
        )}
      </AnimatePresence>

      {/* Delete Confirmation Bottom Sheet / Modal */}
      <AnimatePresence>
        {confirmDelete && (
          <motion.div
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            transition={{ duration: 0.18 }}
            className="fixed inset-0 z-50 bg-slate-900/40 backdrop-blur-xs flex items-end sm:items-center justify-center sm:p-4"
            role="dialog"
            aria-modal="true"
            aria-labelledby="delete-modal-title"
          >
            <motion.div
              initial={{ opacity: 0, y: 40, scale: 0.98 }}
              animate={{ opacity: 1, y: 0, scale: 1 }}
              exit={{ opacity: 0, y: 32, scale: 0.98 }}
              transition={{ duration: 0.28, ease: EASE_OUT_EXPO }}
              className="glass-card rounded-2xl max-w-md w-full p-6 pb-safe space-y-4"
            >
              <div className="w-10 h-1.5 bg-slate-300 rounded-full mx-auto sm:hidden" />
              <h2 id="delete-modal-title" className="text-lg font-bold text-slate-900">
                アンケートを削除しますか？
              </h2>
              <p className="text-sm text-slate-700 leading-relaxed">
                「{confirmDelete.title}」およびこれまでに集まった回答データ（{confirmDelete.responseCount ?? 0}件）が完全に削除されます。この操作は取り消せません。
              </p>
              <div className="flex items-center justify-end gap-2.5 pt-2">
                <button
                  type="button"
                  onClick={() => setConfirmDelete(null)}
                  className="min-h-[44px] px-4 text-sm font-semibold text-slate-800 glass-subcard rounded-xl hover:bg-white cursor-pointer"
                >
                  キャンセル
                </button>
                <motion.button
                  type="button"
                  whileTap={{ scale: 0.97 }}
                  onClick={handleDelete}
                  disabled={deleting}
                  className="min-h-[44px] px-5 text-sm font-bold text-white bg-red-600 rounded-xl hover:bg-red-700 disabled:opacity-60 cursor-pointer"
                >
                  {deleting ? '削除中...' : '完全に削除する'}
                </motion.button>
              </div>
            </motion.div>
          </motion.div>
        )}
      </AnimatePresence>
      <CollectedFilesModal
        open={filesOpen}
        token={token}
        onClose={() => setFilesOpen(false)}
        onNavigate={onNavigate}
      />
      <SmtpSettingsModal
        open={smtpOpen}
        token={token}
        onClose={() => setSmtpOpen(false)}
        onStatusUpdated={refreshSmtpStatus}
      />
      <CloudflareSettingsModal
        open={cloudflareOpen}
        token={token}
        onClose={() => setCloudflareOpen(false)}
      />
      <StripeSettingsModal
        open={stripeOpen}
        token={token}
        onClose={() => setStripeOpen(false)}
      />
      <UserManagementModal
        open={usersOpen}
        token={token}
        currentUserEmail={authStatus?.userEmail}
        currentUserRole={authStatus?.userRole}
        onClose={() => setUsersOpen(false)}
        onUsersUpdated={onAuthRefresh}
      />
    </main>
  );
}
