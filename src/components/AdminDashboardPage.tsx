import { useEffect, useMemo, useState } from 'react';
import { AnimatePresence, motion } from 'motion/react';
import {
  AlertTriangle,
  Check,
  ChevronDown,
  Copy,
  ExternalLink,
  Link2,
  Plus,
  QrCode,
  Search,
  Trash2,
} from 'lucide-react';
import { api } from '../lib/api';
import { normalizeSlug, validateSlugFormat } from '../lib/surveyUtils';
import type { AuthStatus, SmtpSettingsView, Survey, SurveyStatus } from '../types/survey';
import { CollectedFilesModal } from './CollectedFilesModal';
import { AdminDashboardSkeleton } from './Skeletons';
import { formatJaDateTime, StatusLabel } from './StatusLabel';

interface AdminDashboardPageProps {
  token: string | null;
  authStatus: AuthStatus | null;
  onNavigate: (path: string) => void;
}

const EASE_OUT_EXPO: [number, number, number, number] = [0.16, 1, 0.3, 1];

export function AdminDashboardPage({
  token,
  authStatus,
  onNavigate,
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
  const [smtpStatus, setSmtpStatus] = useState<SmtpSettingsView | null>(null);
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
        formMode: editingSlugSurvey.formMode,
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
    <main className="max-w-6xl mx-auto px-0 sm:px-6 py-0 sm:py-8 bg-white sm:bg-transparent">
      <div className="px-4 pt-4 sm:px-0 sm:pt-0 flex flex-col lg:flex-row lg:items-center justify-between gap-3.5 sm:gap-4 pb-4 sm:pb-5 border-b border-gray-200">
        <div>
          <h1 className="text-xl sm:text-2xl font-bold text-black">フォーム・決済管理一覧</h1>
          <div className="mt-1.5 flex flex-wrap items-center gap-2 text-sm text-black tabular-nums">
            <span>登録数 {surveys.length} 件</span>
            <span aria-hidden="true">·</span>
            <span>公開中 {publishedCount} 件</span>
            <span aria-hidden="true">·</span>
            <span>累計回答・受付 {totalResponsesAll} 件</span>
          </div>
        </div>

        <div className="grid grid-cols-2 sm:flex sm:flex-wrap items-center gap-2 shrink-0 w-full lg:w-auto">
          <button
            type="button"
            onClick={() => onNavigate('/admin/verify')}
            title="領収書・受付控えのQRコード照合"
            aria-label="領収書・受付控えのQRコード照合"
            className="min-h-[44px] px-2.5 sm:px-3.5 inline-flex items-center justify-center gap-1.5 text-xs sm:text-sm font-semibold text-black glass-subcard rounded-md hover:bg-slate-50 cursor-pointer shrink-0 whitespace-nowrap"
          >
            <QrCode className="w-4 h-4 text-[#005aa0] shrink-0" aria-hidden="true" />
            <span>QR照合</span>
          </button>
          <button
            type="button"
            onClick={() => setFilesOpen(true)}
            title="収集ファイル一覧"
            aria-label="収集ファイル一覧"
            className="min-h-[44px] px-2.5 sm:px-3.5 inline-flex items-center justify-center text-xs sm:text-sm font-semibold text-black glass-subcard rounded-md hover:bg-slate-50 cursor-pointer shrink-0 whitespace-nowrap"
          >
            <span>収集ファイル</span>
          </button>
          <button
            type="button"
            onClick={() =>
              onNavigate(
                smtpStatus?.lastDeliveryError || smtpStatus?.passwordUnreadable
                  ? '/admin/settings?tab=smtp'
                  : '/admin/settings'
              )
            }
            title="設定（カード決済・メール・Cloudflare・API・ユーザー）"
            aria-label="システム設定ページを開く"
            className="relative min-h-[44px] px-2.5 sm:px-3.5 inline-flex items-center justify-center gap-1.5 text-xs sm:text-sm font-semibold text-black glass-subcard rounded-md hover:bg-slate-50 cursor-pointer shrink-0 whitespace-nowrap"
          >
            <span>設定</span>
            {(smtpStatus?.lastDeliveryError || smtpStatus?.passwordUnreadable) && (
              <AlertTriangle className="w-3.5 h-3.5 text-amber-600 shrink-0" aria-label="要確認" />
            )}
          </button>
          <button
            type="button"
            onClick={() => onNavigate('/admin/new?mode=payment')}
            className="min-h-[44px] px-2.5 sm:px-4 inline-flex items-center justify-center text-xs sm:text-sm font-bold text-[#005aa0] bg-[#f0f7ff] border border-[#cce3f8] rounded-md hover:bg-[#e1effd] transition-colors cursor-pointer whitespace-nowrap"
          >
            <span>新規決済ページ作成</span>
          </button>
          <button
            type="button"
            onClick={() => onNavigate('/admin/new')}
            className="min-h-[44px] px-2.5 sm:px-4 inline-flex items-center justify-center gap-1 text-xs sm:text-sm font-bold text-white bg-[#005aa0] rounded-md hover:bg-[#004a80] transition-colors cursor-pointer whitespace-nowrap shadow-xs"
          >
            <Plus className="w-4 h-4 shrink-0" aria-hidden="true" />
            <span>新規アンケート作成</span>
          </button>
        </div>
      </div>

      {/* Filter & search bar */}
      <div className="px-4 sm:px-0 mt-4 sm:mt-5 flex flex-col sm:flex-row sm:items-center justify-between gap-3 sm:gap-4">
        <div className="relative flex-1 sm:max-w-sm">
          <Search
            className="w-4 h-4 text-black absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none"
            aria-hidden="true"
          />
          <input
            type="search"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="アンケート名やスラッグで検索..."
            className="glass-input w-full h-11 sm:h-12 pl-10 pr-4 rounded-md text-sm text-black placeholder:text-gray-500"
          />
        </div>

        <div className="glass-segmented grid grid-cols-2 sm:inline-flex items-center gap-1 p-1 rounded-md">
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
                className={`relative min-h-[42px] sm:min-h-[40px] px-2.5 sm:px-3.5 text-xs sm:text-sm font-semibold rounded transition-colors cursor-pointer whitespace-nowrap ${
                  active ? 'text-[#005aa0] font-bold' : 'text-black hover:text-[#005aa0]'
                }`}
              >
                {active && (
                  <motion.span
                    layoutId="admin-status-filter-indicator"
                    transition={{ type: 'spring', stiffness: 420, damping: 32 }}
                    className="absolute inset-0 bg-white rounded shadow-xs"
                  />
                )}
                <span className="relative z-10">{label}</span>
              </button>
            );
          })}
        </div>
      </div>

      {error && (
        <div className="mx-4 sm:mx-0 mt-4 p-4 rounded-md border border-red-300 bg-red-50 text-sm font-semibold text-red-800">
          {error}
        </div>
      )}

      {authStatus?.storageWarning && (
        <div
          role="alert"
          className="mx-4 sm:mx-0 mt-4 p-4 rounded-md border border-amber-300 bg-amber-50/90 text-sm font-semibold text-amber-950 flex items-start gap-2.5"
        >
          <AlertTriangle className="w-4 h-4 text-amber-700 shrink-0 mt-0.5" aria-hidden="true" />
          <span>{authStatus.storageWarning}</span>
        </div>
      )}

      {(smtpStatus?.passwordUnreadable || smtpStatus?.lastDeliveryError) && (
        <div
          role="alert"
          className="mx-4 sm:mx-0 mt-4 p-4 rounded-md border border-amber-300 bg-amber-50/90 text-sm text-amber-950 flex flex-col sm:flex-row sm:items-center justify-between gap-3"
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
            onClick={() => onNavigate('/admin/settings?tab=smtp')}
            className="min-h-[40px] px-3.5 text-sm font-bold text-amber-950 bg-white border border-amber-300 rounded-md hover:bg-amber-100 cursor-pointer shrink-0"
          >
            設定ページで確認
          </button>
        </div>
      )}

      {filteredSurveys.length === 0 ? (
        <section className="mt-5 bg-white border-y sm:border border-gray-200 rounded-none sm:rounded-lg shadow-none sm:shadow-sm p-8 sm:p-10 text-center space-y-4">
          <p className="text-base font-bold text-black">一致するフォーム・決済ページがありません</p>
          <div className="flex flex-wrap items-center justify-center gap-2.5">
            <button
              type="button"
              onClick={() => onNavigate('/admin/new?mode=payment')}
              className="min-h-[44px] px-4 sm:px-5 text-sm font-bold text-[#005aa0] bg-[#f0f7ff] border border-[#cce3f8] rounded-md hover:bg-[#e1effd] cursor-pointer whitespace-nowrap"
            >
              新規決済ページを作成
            </button>
            <button
              type="button"
              onClick={() => onNavigate('/admin/new')}
              className="min-h-[44px] px-4 sm:px-5 text-sm font-bold text-white bg-[#005aa0] rounded-md hover:bg-[#004a80] cursor-pointer whitespace-nowrap"
            >
              新規アンケートを作成
            </button>
          </div>
        </section>
      ) : (
        <>
          {/* Mobile clean structured list (zero outer gray margins, full-width white canvas) */}
          <section className="mt-4 md:hidden bg-white border-y border-gray-200 divide-y divide-gray-200 overflow-hidden">
            {filteredSurveys.map((s) => {
              const canEdit = s.myPermissions?.canEdit ?? true;
              const canViewResults = s.myPermissions?.canViewResults ?? true;
              const canDelete = s.myPermissions?.canDelete ?? true;
              const liveSlug = s.publishedSlug || s.slug;
              const slugDiffers = Boolean(s.publishedSlug && s.publishedSlug !== s.slug);
              const isPaymentOnly = s.formMode === 'payment_only';
              return (
                <article key={s.id} className="p-4 space-y-3 bg-white">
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
                        className="group max-w-full inline-flex items-start text-left text-base font-bold text-black hover:text-[#005aa0] leading-snug cursor-pointer"
                      >
                        <span className="min-w-0 break-words [overflow-wrap:anywhere] group-hover:underline underline-offset-4">
                          {s.title}
                        </span>
                      </button>

                      <div className="mt-1.5 flex flex-wrap items-center gap-x-2 gap-y-0.5 text-xs font-medium text-black tabular-nums">
                        <span className="font-bold text-[#005aa0]">
                          {isPaymentOnly ? '決済専用' : 'アンケート'}
                        </span>
                        <span aria-hidden="true">·</span>
                        <StatusLabel status={s.publishedStatus ?? s.status} closesAt={s.closesAt} />
                        {s.hasUnpublishedChanges && (
                          <>
                            <span aria-hidden="true">·</span>
                            <span className="font-bold text-amber-700">未公開の変更あり</span>
                          </>
                        )}
                      </div>

                      <div className="mt-1 flex flex-wrap items-center gap-x-2 gap-y-0.5 text-[13px] font-medium text-black tabular-nums">
                        {isPaymentOnly ? (
                          <span>
                            金額 {s.payment?.amount ?? 0} {(s.payment?.currency || 'jpy').toUpperCase()}
                          </span>
                        ) : (
                          <span>質問 {s.questions.length} 問</span>
                        )}
                        <span aria-hidden="true">·</span>
                        <span>受付 {s.responseCount ?? 0} 件</span>
                        {(s.collaboratorCount ?? 0) > 1 && (
                          <>
                            <span aria-hidden="true">·</span>
                            <span className="text-[#005aa0] font-semibold">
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
                        className="min-w-[44px] min-h-[44px] -mr-2 -mt-1 flex items-center justify-center rounded-md text-black hover:text-red-700 hover:bg-red-50 cursor-pointer shrink-0"
                      >
                        <Trash2 className="w-4 h-4" />
                      </button>
                    )}
                  </div>

                  {/* URL bar */}
                  <div className="flex items-center justify-between gap-2 pt-2 border-t border-slate-200/70">
                    <div className="min-w-0 flex-1">
                      <code className="block font-notosans text-[13px] font-semibold text-black break-words [overflow-wrap:anywhere]">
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
                          className="min-w-[44px] min-h-[44px] inline-flex items-center justify-center rounded-md text-black hover:text-[#005aa0] hover:bg-blue-50 cursor-pointer"
                        >
                          <Link2 className="w-4 h-4" />
                        </button>
                      )}
                      <button
                        type="button"
                        onClick={() => handleCopyPermalink(s)}
                        title="URLをコピー"
                        aria-label="URLをコピー"
                        className="min-w-[44px] min-h-[44px] inline-flex items-center justify-center rounded-md text-black hover:bg-slate-100 cursor-pointer"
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
                        className="min-w-[44px] min-h-[44px] inline-flex items-center justify-center rounded-md text-black hover:text-[#005aa0] hover:bg-blue-50 cursor-pointer"
                      >
                        <ExternalLink className="w-4 h-4" />
                      </button>
                    </div>
                  </div>

                  {/* Mobile Actions */}
                  <div className="flex flex-wrap items-center gap-2">
                    {canEdit ? (
                      <div className="relative flex-1 min-w-[110px]">
                        <select
                          aria-label={`${s.title} のステータスを変更`}
                          value={s.publishedStatus ?? s.status}
                          onChange={(e) => handleStatusChange(s, e.target.value as SurveyStatus)}
                          className="glass-input appearance-none w-full h-11 pl-3 pr-7 rounded-md text-xs font-semibold text-black cursor-pointer"
                        >
                          <option value="draft">下書き</option>
                          <option value="published">公開中</option>
                          <option value="closed">受付終了</option>
                        </select>
                        <ChevronDown
                          className="w-3.5 h-3.5 text-black absolute right-2 top-1/2 -translate-y-1/2 pointer-events-none"
                          aria-hidden="true"
                        />
                      </div>
                    ) : (
                      <div className="flex-1 min-w-[96px] h-11 px-2.5 rounded-md border border-slate-200 bg-slate-50 flex items-center justify-center text-xs font-semibold text-black">
                        閲覧のみ
                      </div>
                    )}
                    {canViewResults && (
                      <button
                        type="button"
                        onClick={() => onNavigate(`/admin/surveys/${s.id}/results`)}
                        className="flex-1 min-w-[84px] min-h-[44px] inline-flex items-center justify-center text-[13px] font-bold text-[#005aa0] bg-blue-50/80 border border-blue-200/80 rounded-md hover:bg-blue-100/80 cursor-pointer"
                      >
                        <span>集計</span>
                      </button>
                    )}
                    {canEdit && (
                      <button
                        type="button"
                        onClick={() => onNavigate(`/admin/surveys/${s.id}/edit`)}
                        className="flex-1 min-w-[84px] min-h-[44px] inline-flex items-center justify-center text-[13px] font-bold text-black bg-white border border-slate-300 rounded-md hover:bg-slate-50 cursor-pointer"
                      >
                        <span>編集</span>
                      </button>
                    )}
                  </div>
                </article>
              );
            })}
          </section>

          {/* Desktop clean structured list (zero horizontal clipping or table overflow) */}
          <section className="mt-6 hidden md:block bg-white border border-gray-200 rounded-lg shadow-sm divide-y divide-gray-200 overflow-hidden">
            {filteredSurveys.map((s) => {
              const canEdit = s.myPermissions?.canEdit ?? true;
              const canViewResults = s.myPermissions?.canViewResults ?? true;
              const canDelete = s.myPermissions?.canDelete ?? true;
              const liveSlug = s.publishedSlug || s.slug;
              const slugDiffers = Boolean(s.publishedSlug && s.publishedSlug !== s.slug);
              const isPaymentOnly = s.formMode === 'payment_only';

              return (
                <article
                  key={s.id}
                  className="px-6 py-4.5 flex items-center justify-between gap-6 hover:bg-slate-50/70 transition-colors"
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
                        className="group inline-flex items-center max-w-full text-left font-bold text-base text-black hover:text-[#005aa0] cursor-pointer transition-colors min-w-0"
                      >
                        <span className="break-words [overflow-wrap:anywhere] group-hover:underline underline-offset-4">
                          {s.title}
                        </span>
                      </button>

                      <div className="flex items-center gap-2 shrink-0 text-xs">
                        <span className="font-bold text-[#005aa0]">
                          {isPaymentOnly ? '決済専用' : 'アンケート'}
                        </span>
                        <span aria-hidden="true" className="text-black">·</span>
                        <StatusLabel status={s.publishedStatus ?? s.status} closesAt={s.closesAt} />
                        {s.hasUnpublishedChanges && (
                          <span className="font-bold text-amber-700">
                            · 未公開の変更あり
                          </span>
                        )}
                      </div>
                    </div>

                    <div className="flex flex-wrap items-center gap-x-2.5 gap-y-1 text-[13px] text-black tabular-nums">
                      {isPaymentOnly ? (
                        <span>
                          請求額 {s.payment?.amount ?? 0} {(s.payment?.currency || 'jpy').toUpperCase()}
                        </span>
                      ) : (
                        <span>質問 {s.questions.length} 問</span>
                      )}
                      {!isPaymentOnly && s.sections && s.sections.length > 1 && (
                        <>
                          <span aria-hidden="true">·</span>
                          <span>{s.sections.length} セクション</span>
                        </>
                      )}
                      <span aria-hidden="true">·</span>
                      <span className="font-semibold text-black">
                        受付 {s.responseCount ?? 0} 件
                      </span>
                      {(s.collaboratorCount ?? 0) > 1 && (
                        <>
                          <span aria-hidden="true">·</span>
                          <span className="text-[#005aa0] font-semibold">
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
                      <span>更新 {formatJaDateTime(s.updatedAt)}</span>
                    </div>

                    <div className="flex flex-wrap items-center gap-x-2 gap-y-1 pt-0.5 text-[13px]">
                      <code className="font-notosans font-semibold text-black break-words [overflow-wrap:anywhere]">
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
                            className="min-h-[32px] px-2 inline-flex items-center gap-1 rounded text-xs font-semibold text-black hover:text-[#005aa0] hover:bg-blue-50 cursor-pointer"
                          >
                            <Link2 className="w-3.5 h-3.5" />
                            <span>URL変更</span>
                          </button>
                        )}
                        <button
                          type="button"
                          onClick={() => handleCopyPermalink(s)}
                          title="URLをコピー"
                          className="min-h-[32px] px-2 inline-flex items-center gap-1 rounded text-xs font-semibold text-black hover:bg-slate-100 cursor-pointer"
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
                          className="min-w-[32px] min-h-[32px] inline-flex items-center justify-center rounded text-black hover:text-[#005aa0] hover:bg-blue-50 cursor-pointer"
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
                          className="glass-input appearance-none h-10 pl-3 pr-8 rounded-md text-[13px] font-semibold text-black cursor-pointer"
                        >
                          <option value="draft">下書き</option>
                          <option value="published">公開中</option>
                          <option value="closed">受付終了</option>
                        </select>
                        <ChevronDown
                          className="w-3.5 h-3.5 text-black absolute right-2.5 top-1/2 -translate-y-1/2 pointer-events-none"
                          aria-hidden="true"
                        />
                      </div>
                    )}
                    {canViewResults && (
                      <motion.button
                        type="button"
                        whileTap={{ scale: 0.96 }}
                        onClick={() => onNavigate(`/admin/surveys/${s.id}/results`)}
                        className="min-h-[40px] inline-flex items-center px-3.5 text-[13px] font-bold text-[#005aa0] bg-blue-50/90 border border-blue-200 rounded-md hover:bg-blue-100/90 cursor-pointer whitespace-nowrap"
                      >
                        <span>集計を見る</span>
                      </motion.button>
                    )}
                    {canEdit && (
                      <motion.button
                        type="button"
                        whileTap={{ scale: 0.96 }}
                        onClick={() => onNavigate(`/admin/surveys/${s.id}/edit`)}
                        className="min-h-[40px] inline-flex items-center px-3.5 text-[13px] font-bold text-black bg-white border border-slate-300 rounded-md hover:bg-slate-50 cursor-pointer whitespace-nowrap"
                      >
                        <span>編集</span>
                      </motion.button>
                    )}
                    {canDelete && (
                      <button
                        type="button"
                        onClick={() => setConfirmDelete(s)}
                        title="削除する"
                        aria-label={`${s.title} を削除`}
                        className="min-w-[40px] min-h-[40px] flex items-center justify-center rounded-md text-black hover:text-red-700 hover:bg-red-50 cursor-pointer"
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
            className="fixed inset-0 z-50 bg-slate-900/50 flex items-end sm:items-center justify-center sm:p-4"
            role="dialog"
            aria-modal="true"
            aria-labelledby="permalink-modal-title"
          >
            <motion.div
              initial={{ opacity: 0, y: 40, scale: 0.98 }}
              animate={{ opacity: 1, y: 0, scale: 1 }}
              exit={{ opacity: 0, y: 32, scale: 0.98 }}
              transition={{ duration: 0.24, ease: EASE_OUT_EXPO }}
              className="bg-white border border-gray-200 shadow-lg rounded-t-lg sm:rounded-lg max-w-md w-full p-6 pb-safe space-y-4"
            >
              <div className="w-10 h-1 bg-slate-300 rounded mx-auto sm:hidden" />
              <div className="flex items-center gap-2 text-black">
                <Link2 className="w-5 h-5 text-[#005aa0]" aria-hidden="true" />
                <h2 id="permalink-modal-title" className="text-lg font-bold">
                  回答・手続き用URLを変更
                </h2>
              </div>
              <p className="text-sm text-black leading-relaxed">
                「{editingSlugSurvey.title}」のパーマリンクを変更します。URLを変更しても過去の受付データはすべて維持されます。
              </p>
              <div>
                <label
                  htmlFor="quick-slug-input"
                  className="block text-sm font-semibold text-black mb-1.5"
                >
                  新しいスラッグ（半角英小文字・数字・ハイフン）
                </label>
                <div className="glass-input flex items-center rounded-md overflow-hidden">
                  <span className="px-3 text-sm font-notosans text-black border-r border-slate-300 select-none">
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
                    className="flex-1 h-12 px-3 bg-transparent font-notosans text-sm text-black focus:outline-none"
                  />
                </div>
                {editingSlugSurvey.hasUnpublishedChanges && (
                  <p className="mt-2 text-xs font-semibold text-amber-800 bg-amber-50 border border-amber-200 rounded-md px-3 py-2">
                    このページには未公開の変更があるため、下書きURLのみ更新されます。本番URLへ反映するには編集画面で「変更を公開」を押してください。
                  </p>
                )}
                {slugError && <p className="mt-2 text-sm font-semibold text-red-700">{slugError}</p>}
              </div>

              <div className="flex items-center justify-end gap-2.5 pt-2">
                <button
                  type="button"
                  onClick={() => setEditingSlugSurvey(null)}
                  className="min-h-[44px] px-4 text-sm font-semibold text-black glass-subcard rounded-md hover:bg-slate-50 cursor-pointer"
                >
                  キャンセル
                </button>
                <button
                  type="button"
                  onClick={handleSaveQuickSlug}
                  disabled={savingSlug}
                  className="min-h-[44px] px-5 text-sm font-bold text-white bg-[#005aa0] rounded-md hover:bg-[#004a80] disabled:opacity-60 cursor-pointer"
                >
                  {savingSlug ? '更新中...' : 'URLを更新する'}
                </button>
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
            transition={{ duration: 0.16 }}
            className="fixed inset-0 z-50 bg-slate-900/50 flex items-end sm:items-center justify-center sm:p-4"
            role="dialog"
            aria-modal="true"
            aria-labelledby="delete-modal-title"
          >
            <motion.div
              initial={{ opacity: 0, y: 40, scale: 0.98 }}
              animate={{ opacity: 1, y: 0, scale: 1 }}
              exit={{ opacity: 0, y: 32, scale: 0.98 }}
              transition={{ duration: 0.24, ease: EASE_OUT_EXPO }}
              className="bg-white border border-gray-200 shadow-lg rounded-t-lg sm:rounded-lg max-w-md w-full p-6 pb-safe space-y-4"
            >
              <div className="w-10 h-1 bg-slate-300 rounded mx-auto sm:hidden" />
              <h2 id="delete-modal-title" className="text-lg font-bold text-black">
                アンケート・決済ページを削除しますか？
              </h2>
              <p className="text-sm text-black leading-relaxed">
                「{confirmDelete.title}」およびこれまでに集まった受付データ（{confirmDelete.responseCount ?? 0}件）が完全に削除されます。この操作は取り消せません。
              </p>
              <div className="flex items-center justify-end gap-2.5 pt-2">
                <button
                  type="button"
                  onClick={() => setConfirmDelete(null)}
                  className="min-h-[44px] px-4 text-sm font-semibold text-black glass-subcard rounded-md hover:bg-slate-50 cursor-pointer"
                >
                  キャンセル
                </button>
                <button
                  type="button"
                  onClick={handleDelete}
                  disabled={deleting}
                  className="min-h-[44px] px-5 text-sm font-bold text-white bg-red-600 rounded-md hover:bg-red-700 disabled:opacity-60 cursor-pointer"
                >
                  {deleting ? '削除中...' : '完全に削除する'}
                </button>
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
    </main>
  );
}
