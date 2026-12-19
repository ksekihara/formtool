import { useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle,
  Check,
  ChevronDown,
  Copy,
  ExternalLink,
  Link2,
  Plus,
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
    <main className="max-w-6xl mx-auto px-0 sm:px-6 py-0 sm:py-6 bg-white sm:bg-transparent">
      {/* Page Title & Action Bar */}
      <div className="px-4 pt-4 sm:px-0 sm:pt-0 flex flex-col lg:flex-row lg:items-end justify-between gap-3 pb-4 border-b border-slate-300">
        <div>
          <h1 className="text-xl font-bold text-[#1a1f26]">フォーム・決済管理一覧</h1>
          <div className="mt-1 flex flex-wrap items-center gap-x-3 gap-y-0.5 text-xs text-[#4b5563] tabular-nums">
            <span>登録数: <strong className="text-[#1a1f26] font-semibold">{surveys.length}</strong>件</span>
            <span aria-hidden="true">/</span>
            <span>公開中: <strong className="text-[#1a1f26] font-semibold">{publishedCount}</strong>件</span>
            <span aria-hidden="true">/</span>
            <span>累計回答・受付: <strong className="text-[#1a1f26] font-semibold">{totalResponsesAll}</strong>件</span>
          </div>
        </div>

        <div className="grid grid-cols-2 sm:flex sm:flex-wrap items-center gap-2 shrink-0 w-full lg:w-auto">
          <button
            type="button"
            onClick={() => onNavigate('/admin/verify')}
            title="領収書・受付控えのQRコード照合"
            className="min-h-[38px] px-3 inline-flex items-center justify-center text-xs sm:text-[13px] font-semibold text-[#1a1f26] bg-white border border-slate-300 rounded hover:bg-slate-50 cursor-pointer whitespace-nowrap md:hidden"
          >
            QR照合
          </button>
          <button
            type="button"
            onClick={() => setFilesOpen(true)}
            title="収集ファイル一覧"
            className="min-h-[38px] px-3 inline-flex items-center justify-center text-xs sm:text-[13px] font-semibold text-[#1a1f26] bg-white border border-slate-300 rounded hover:bg-slate-50 cursor-pointer whitespace-nowrap"
          >
            収集ファイル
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
            className="min-h-[38px] px-3 inline-flex items-center justify-center gap-1.5 text-xs sm:text-[13px] font-semibold text-[#1a1f26] bg-white border border-slate-300 rounded hover:bg-slate-50 cursor-pointer whitespace-nowrap md:hidden"
          >
            <span>システム設定</span>
            {(smtpStatus?.lastDeliveryError || smtpStatus?.passwordUnreadable) && (
              <AlertTriangle className="w-3.5 h-3.5 text-amber-700 shrink-0" aria-label="要確認" />
            )}
          </button>
          <button
            type="button"
            onClick={() => onNavigate('/admin/new?mode=payment')}
            className="min-h-[38px] px-3.5 inline-flex items-center justify-center text-xs sm:text-[13px] font-semibold text-[#003f73] bg-white border border-[#003f73] rounded hover:bg-[#eef3f8] cursor-pointer whitespace-nowrap"
          >
            新規決済ページ作成
          </button>
          <button
            type="button"
            onClick={() => onNavigate('/admin/new')}
            className="min-h-[38px] px-3.5 inline-flex items-center justify-center gap-1 text-xs sm:text-[13px] font-semibold text-white bg-[#003f73] border border-[#003f73] rounded hover:bg-[#002d54] cursor-pointer whitespace-nowrap"
          >
            <Plus className="w-4 h-4 shrink-0" aria-hidden="true" />
            <span>新規アンケート作成</span>
          </button>
        </div>
      </div>

      {/* Filter & search bar */}
      <div className="px-4 sm:px-0 mt-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div className="relative flex-1 sm:max-w-sm">
          <Search
            className="w-4 h-4 text-slate-500 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none"
            aria-hidden="true"
          />
          <input
            type="search"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="フォーム名・スラッグで検索"
            className="glass-input w-full h-10 pl-9 pr-3 rounded text-sm text-[#1a1f26] placeholder:text-slate-400"
          />
        </div>

        <div className="grid grid-cols-2 sm:inline-flex items-center border border-slate-300 rounded overflow-hidden bg-white">
          {(
            [
              ['all', 'すべて'],
              ['published', '公開中'],
              ['draft', '下書き'],
              ['closed', '受付終了'],
            ] as const
          ).map(([val, label], idx) => {
            const active = statusFilter === val;
            return (
              <button
                key={val}
                type="button"
                onClick={() => setStatusFilter(val)}
                className={`min-h-[38px] px-3.5 text-xs sm:text-[13px] font-semibold cursor-pointer whitespace-nowrap transition-colors ${
                  idx > 0 ? 'sm:border-l border-slate-300' : ''
                } ${
                  idx === 1 || idx === 3 ? 'border-l border-slate-300' : ''
                } ${
                  idx >= 2 ? 'border-t sm:border-t-0 border-slate-300' : ''
                } ${
                  active
                    ? 'bg-[#003f73] text-white'
                    : 'bg-white text-[#334155] hover:bg-slate-100'
                }`}
              >
                {label}
              </button>
            );
          })}
        </div>
      </div>

      {error && (
        <div
          role="alert"
          className="mx-4 sm:mx-0 mt-4 px-3.5 py-2.5 rounded border border-red-300 bg-red-50 text-sm font-semibold text-red-900"
        >
          {error}
        </div>
      )}

      {authStatus?.storageWarning && (
        <div
          role="alert"
          className="mx-4 sm:mx-0 mt-4 px-3.5 py-2.5 rounded border border-amber-300 bg-amber-50 text-sm font-semibold text-amber-950 flex items-start gap-2"
        >
          <AlertTriangle className="w-4 h-4 text-amber-700 shrink-0 mt-0.5" aria-hidden="true" />
          <span>{authStatus.storageWarning}</span>
        </div>
      )}

      {(smtpStatus?.passwordUnreadable || smtpStatus?.lastDeliveryError) && (
        <div
          role="alert"
          className="mx-4 sm:mx-0 mt-4 px-3.5 py-2.5 rounded border border-amber-300 bg-amber-50 text-sm text-amber-950 flex flex-col sm:flex-row sm:items-center justify-between gap-3"
        >
          <div className="flex items-start gap-2 font-semibold">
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
            className="min-h-[36px] px-3 text-xs font-semibold text-amber-950 bg-white border border-amber-400 rounded hover:bg-amber-100 cursor-pointer shrink-0"
          >
            設定ページで確認
          </button>
        </div>
      )}

      {filteredSurveys.length === 0 ? (
        <section className="mt-4 bg-white border-y sm:border border-slate-300 rounded-none sm:rounded p-8 text-center space-y-3">
          <p className="text-sm font-bold text-[#1a1f26]">一致するフォーム・決済ページがありません</p>
          <div className="flex flex-wrap items-center justify-center gap-2">
            <button
              type="button"
              onClick={() => onNavigate('/admin/new?mode=payment')}
              className="min-h-[38px] px-4 text-xs sm:text-sm font-semibold text-[#003f73] bg-white border border-[#003f73] rounded hover:bg-[#eef3f8] cursor-pointer whitespace-nowrap"
            >
              新規決済ページを作成
            </button>
            <button
              type="button"
              onClick={() => onNavigate('/admin/new')}
              className="min-h-[38px] px-4 text-xs sm:text-sm font-semibold text-white bg-[#003f73] rounded hover:bg-[#002d54] cursor-pointer whitespace-nowrap"
            >
              新規アンケートを作成
            </button>
          </div>
        </section>
      ) : (
        <>
          {/* Mobile flat border-divided list */}
          <section className="mt-4 md:hidden bg-white border-y border-slate-300 divide-y divide-slate-200 overflow-hidden">
            {filteredSurveys.map((s) => {
              const canEdit = s.myPermissions?.canEdit ?? true;
              const canViewResults = s.myPermissions?.canViewResults ?? true;
              const canDelete = s.myPermissions?.canDelete ?? true;
              const liveSlug = s.publishedSlug || s.slug;
              const slugDiffers = Boolean(s.publishedSlug && s.publishedSlug !== s.slug);
              const isPaymentOnly = s.formMode === 'payment_only';
              return (
                <article key={s.id} className="p-4 space-y-2.5 bg-white">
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
                        className="group max-w-full inline-flex items-start text-left text-[15px] font-bold text-[#003f73] leading-snug cursor-pointer"
                      >
                        <span className="min-w-0 break-words [overflow-wrap:anywhere] group-hover:underline underline-offset-2">
                          {s.title}
                        </span>
                      </button>

                      <div className="mt-1.5 flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-[#334155] tabular-nums">
                        <span className="font-semibold text-[#1a1f26]">
                          {isPaymentOnly ? '決済専用' : 'アンケート'}
                        </span>
                        <StatusLabel status={s.publishedStatus ?? s.status} closesAt={s.closesAt} />
                        {s.hasUnpublishedChanges && (
                          <span className="font-semibold text-amber-800">未公開の変更あり</span>
                        )}
                      </div>

                      <div className="mt-1 flex flex-wrap items-center gap-x-2 gap-y-0.5 text-xs text-[#4b5563] tabular-nums">
                        {isPaymentOnly ? (
                          <span>
                            金額 {s.payment?.amount ?? 0} {(s.payment?.currency || 'jpy').toUpperCase()}
                          </span>
                        ) : (
                          <span>質問 {s.questions.length}問</span>
                        )}
                        <span aria-hidden="true">/</span>
                        <span>受付 {s.responseCount ?? 0}件</span>
                        <span aria-hidden="true">/</span>
                        <span>更新 {formatJaDateTime(s.updatedAt)}</span>
                      </div>
                    </div>

                    {canDelete && (
                      <button
                        type="button"
                        onClick={() => setConfirmDelete(s)}
                        title="削除"
                        aria-label={`${s.title} を削除`}
                        className="min-w-[40px] min-h-[40px] -mr-2 -mt-1 flex items-center justify-center rounded text-slate-600 hover:text-red-700 hover:bg-red-50 cursor-pointer shrink-0"
                      >
                        <Trash2 className="w-4 h-4" />
                      </button>
                    )}
                  </div>

                  <div className="flex items-center justify-between gap-2 pt-2 border-t border-slate-200">
                    <div className="min-w-0 flex-1">
                      <code className="block font-notosans text-xs text-[#334155] break-words [overflow-wrap:anywhere]">
                        /s/{liveSlug}
                      </code>
                      {slugDiffers && (
                        <div className="text-[11px] font-notosans text-amber-800 break-words [overflow-wrap:anywhere]">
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
                          className="min-w-[38px] min-h-[38px] inline-flex items-center justify-center rounded text-slate-700 hover:text-[#003f73] hover:bg-slate-100 cursor-pointer"
                        >
                          <Link2 className="w-4 h-4" />
                        </button>
                      )}
                      <button
                        type="button"
                        onClick={() => handleCopyPermalink(s)}
                        title="URLをコピー"
                        aria-label="URLをコピー"
                        className="min-w-[38px] min-h-[38px] inline-flex items-center justify-center rounded text-slate-700 hover:bg-slate-100 cursor-pointer"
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
                        className="min-w-[38px] min-h-[38px] inline-flex items-center justify-center rounded text-slate-700 hover:text-[#003f73] hover:bg-slate-100 cursor-pointer"
                      >
                        <ExternalLink className="w-4 h-4" />
                      </button>
                    </div>
                  </div>

                  <div className="flex flex-wrap items-center gap-2">
                    {canEdit ? (
                      <div className="relative flex-1 min-w-[110px]">
                        <select
                          aria-label={`${s.title} のステータスを変更`}
                          value={s.publishedStatus ?? s.status}
                          onChange={(e) => handleStatusChange(s, e.target.value as SurveyStatus)}
                          className="glass-input appearance-none w-full h-10 pl-3 pr-7 rounded text-xs font-semibold text-[#1a1f26] cursor-pointer"
                        >
                          <option value="draft">下書き</option>
                          <option value="published">公開中</option>
                          <option value="closed">受付終了</option>
                        </select>
                        <ChevronDown
                          className="w-3.5 h-3.5 text-slate-600 absolute right-2 top-1/2 -translate-y-1/2 pointer-events-none"
                          aria-hidden="true"
                        />
                      </div>
                    ) : (
                      <div className="flex-1 min-w-[96px] h-10 px-2.5 rounded border border-slate-300 bg-slate-50 flex items-center justify-center text-xs font-semibold text-[#334155]">
                        閲覧のみ
                      </div>
                    )}
                    {canViewResults && (
                      <button
                        type="button"
                        onClick={() => onNavigate(`/admin/surveys/${s.id}/results`)}
                        className="flex-1 min-w-[84px] min-h-[40px] inline-flex items-center justify-center text-xs font-semibold text-[#003f73] bg-white border border-[#003f73] rounded hover:bg-[#eef3f8] cursor-pointer"
                      >
                        集計
                      </button>
                    )}
                    {canEdit && (
                      <button
                        type="button"
                        onClick={() => onNavigate(`/admin/surveys/${s.id}/edit`)}
                        className="flex-1 min-w-[84px] min-h-[40px] inline-flex items-center justify-center text-xs font-semibold text-[#1a1f26] bg-white border border-slate-300 rounded hover:bg-slate-50 cursor-pointer"
                      >
                        編集
                      </button>
                    )}
                  </div>
                </article>
              );
            })}
          </section>

          {/* Desktop Enterprise Data Table */}
          <section className="mt-4 hidden md:block bg-white border border-slate-300 rounded overflow-x-auto">
            <table className="w-full border-collapse text-left text-sm">
              <thead>
                <tr className="bg-[#f1f5f9] border-b border-slate-300 text-xs font-bold text-[#334155]">
                  <th className="py-2.5 px-3 border-r border-slate-200 whitespace-nowrap w-[86px]">
                    種別
                  </th>
                  <th className="py-2.5 px-3 border-r border-slate-200 min-w-[260px]">
                    フォーム名・公開URL
                  </th>
                  <th className="py-2.5 px-3 border-r border-slate-200 whitespace-nowrap w-[132px]">
                    ステータス
                  </th>
                  <th className="py-2.5 px-3 border-r border-slate-200 whitespace-nowrap text-right w-[104px]">
                    内容
                  </th>
                  <th className="py-2.5 px-3 border-r border-slate-200 whitespace-nowrap text-right w-[88px]">
                    受付件数
                  </th>
                  <th className="py-2.5 px-3 border-r border-slate-200 whitespace-nowrap w-[132px]">
                    最終更新
                  </th>
                  <th className="py-2.5 px-3 whitespace-nowrap text-right w-[176px]">
                    操作
                  </th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-200">
                {filteredSurveys.map((s) => {
                  const canEdit = s.myPermissions?.canEdit ?? true;
                  const canViewResults = s.myPermissions?.canViewResults ?? true;
                  const canDelete = s.myPermissions?.canDelete ?? true;
                  const liveSlug = s.publishedSlug || s.slug;
                  const slugDiffers = Boolean(s.publishedSlug && s.publishedSlug !== s.slug);
                  const isPaymentOnly = s.formMode === 'payment_only';

                  return (
                    <tr
                      key={s.id}
                      className="hover:bg-[#f4f6f8] transition-colors align-middle"
                    >
                      <td className="py-3 px-3 border-r border-slate-200 whitespace-nowrap text-xs font-semibold text-[#334155]">
                        {isPaymentOnly ? '決済専用' : 'アンケート'}
                      </td>

                      <td className="py-3 px-3 border-r border-slate-200 min-w-0">
                        <div className="flex flex-col gap-1 min-w-0">
                          <div className="flex items-center gap-2 flex-wrap">
                            <button
                              type="button"
                              onClick={() =>
                                onNavigate(
                                  canEdit
                                    ? `/admin/surveys/${s.id}/edit`
                                    : `/admin/surveys/${s.id}/results`
                                )
                              }
                              className="text-left font-bold text-sm text-[#003f73] hover:underline underline-offset-2 cursor-pointer break-words [overflow-wrap:anywhere]"
                            >
                              {s.title}
                            </button>
                            {s.hasUnpublishedChanges && (
                              <span className="text-[11px] font-semibold text-amber-800 bg-amber-50 border border-amber-300 px-1.5 py-0.5 rounded-sm whitespace-nowrap">
                                未公開の変更
                              </span>
                            )}
                          </div>

                          <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5 text-xs text-[#4b5563]">
                            <code className="font-notosans text-[#334155] break-all">
                              /s/{liveSlug}
                            </code>
                            {slugDiffers && (
                              <span className="text-[11px] text-amber-800">
                                (下書き: /s/{s.slug})
                              </span>
                            )}
                            <span className="inline-flex items-center gap-1 ml-1">
                              {canEdit && (
                                <button
                                  type="button"
                                  onClick={() => {
                                    setEditingSlugSurvey(s);
                                    setSlugDraft(s.slug);
                                    setSlugError(null);
                                  }}
                                  className="px-1.5 py-0.5 text-[11px] font-medium text-[#003f73] hover:underline cursor-pointer"
                                >
                                  URL変更
                                </button>
                              )}
                              <button
                                type="button"
                                onClick={() => handleCopyPermalink(s)}
                                className="px-1.5 py-0.5 text-[11px] font-medium text-[#334155] hover:underline cursor-pointer"
                              >
                                {copiedId === s.id ? 'コピー済' : 'コピー'}
                              </button>
                              <button
                                type="button"
                                onClick={() => onNavigate(`/s/${liveSlug}`)}
                                className="px-1.5 py-0.5 text-[11px] font-medium text-[#334155] hover:text-[#003f73] hover:underline inline-flex items-center gap-0.5 cursor-pointer"
                              >
                                <span>表示</span>
                                <ExternalLink className="w-3 h-3" aria-hidden="true" />
                              </button>
                            </span>
                          </div>
                        </div>
                      </td>

                      <td className="py-3 px-3 border-r border-slate-200 whitespace-nowrap">
                        {canEdit ? (
                          <div className="relative">
                            <select
                              aria-label={`${s.title} のステータスを変更`}
                              value={s.publishedStatus ?? s.status}
                              onChange={(e) => handleStatusChange(s, e.target.value as SurveyStatus)}
                              className="glass-input appearance-none w-full h-8 pl-2.5 pr-6 rounded text-xs font-semibold text-[#1a1f26] cursor-pointer"
                            >
                              <option value="draft">下書き</option>
                              <option value="published">公開中</option>
                              <option value="closed">受付終了</option>
                            </select>
                            <ChevronDown
                              className="w-3.5 h-3.5 text-slate-600 absolute right-1.5 top-1/2 -translate-y-1/2 pointer-events-none"
                              aria-hidden="true"
                            />
                          </div>
                        ) : (
                          <StatusLabel status={s.publishedStatus ?? s.status} closesAt={s.closesAt} />
                        )}
                      </td>

                      <td className="py-3 px-3 border-r border-slate-200 whitespace-nowrap text-right text-xs text-[#334155] tabular-nums">
                        {isPaymentOnly
                          ? `${(s.payment?.amount ?? 0).toLocaleString()} ${(s.payment?.currency || 'jpy').toUpperCase()}`
                          : `${s.questions.length}問`}
                      </td>

                      <td className="py-3 px-3 border-r border-slate-200 whitespace-nowrap text-right text-sm font-semibold text-[#1a1f26] tabular-nums">
                        {s.responseCount ?? 0}件
                      </td>

                      <td className="py-3 px-3 border-r border-slate-200 whitespace-nowrap text-xs text-[#4b5563] tabular-nums">
                        <div>{formatJaDateTime(s.updatedAt)}</div>
                        {(s.collaboratorCount ?? 0) > 1 && (
                          <div className="text-[11px] text-[#003f73] mt-0.5">
                            共有 {s.collaboratorCount}名
                          </div>
                        )}
                      </td>

                      <td className="py-3 px-3 whitespace-nowrap text-right">
                        <div className="inline-flex items-center gap-1.5">
                          {canViewResults && (
                            <button
                              type="button"
                              onClick={() => onNavigate(`/admin/surveys/${s.id}/results`)}
                              className="h-8 px-2.5 text-xs font-semibold text-[#003f73] bg-white border border-[#003f73] rounded hover:bg-[#eef3f8] cursor-pointer whitespace-nowrap"
                            >
                              集計
                            </button>
                          )}
                          {canEdit && (
                            <button
                              type="button"
                              onClick={() => onNavigate(`/admin/surveys/${s.id}/edit`)}
                              className="h-8 px-2.5 text-xs font-semibold text-[#1a1f26] bg-white border border-slate-300 rounded hover:bg-slate-100 cursor-pointer whitespace-nowrap"
                            >
                              編集
                            </button>
                          )}
                          {canDelete && (
                            <button
                              type="button"
                              onClick={() => setConfirmDelete(s)}
                              title="削除する"
                              aria-label={`${s.title} を削除`}
                              className="w-8 h-8 inline-flex items-center justify-center rounded border border-transparent text-slate-600 hover:text-red-700 hover:border-red-300 hover:bg-red-50 cursor-pointer"
                            >
                              <Trash2 className="w-3.5 h-3.5" />
                            </button>
                          )}
                        </div>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </section>
        </>
      )}

      {/* Quick Permalink Change Modal */}
      {editingSlugSurvey && (
        <div
          className="fixed inset-0 z-50 bg-slate-900/50 flex items-end sm:items-center justify-center sm:p-4"
          role="dialog"
          aria-modal="true"
          aria-labelledby="permalink-modal-title"
        >
          <div className="bg-white border border-slate-300 shadow-sm rounded-t sm:rounded max-w-md w-full p-5 sm:p-6 pb-safe space-y-4">
            <h2 id="permalink-modal-title" className="text-base font-bold text-[#1a1f26] pb-2 border-b border-slate-200">
              回答・手続き用URLを変更
            </h2>
            <p className="text-sm text-[#334155] leading-relaxed">
              「{editingSlugSurvey.title}」のパーマリンクを変更します。URLを変更しても過去の受付データは維持されます。
            </p>
            <div>
              <label
                htmlFor="quick-slug-input"
                className="block text-xs font-bold text-[#1a1f26] mb-1.5"
              >
                新しいスラッグ（半角英小文字・数字・ハイフン）
              </label>
              <div className="glass-input flex items-center rounded overflow-hidden">
                <span className="px-3 text-sm font-notosans text-[#334155] bg-[#f4f6f8] border-r border-slate-300 select-none h-10 inline-flex items-center">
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
                  className="flex-1 h-10 px-3 bg-transparent font-notosans text-sm text-[#1a1f26] focus:outline-none"
                />
              </div>
              {editingSlugSurvey.hasUnpublishedChanges && (
                <p className="mt-2 text-xs font-semibold text-amber-900 bg-amber-50 border border-amber-300 rounded px-3 py-2">
                  未公開の変更があるため、下書きURLのみ更新されます。本番URLへ反映するには編集画面で「変更を公開」を押してください。
                </p>
              )}
              {slugError && <p className="mt-2 text-xs font-semibold text-red-800">{slugError}</p>}
            </div>

            <div className="flex items-center justify-end gap-2 pt-2 border-t border-slate-200">
              <button
                type="button"
                onClick={() => setEditingSlugSurvey(null)}
                className="min-h-[38px] px-4 text-sm font-semibold text-[#1a1f26] bg-white border border-slate-300 rounded hover:bg-slate-50 cursor-pointer"
              >
                キャンセル
              </button>
              <button
                type="button"
                onClick={handleSaveQuickSlug}
                disabled={savingSlug}
                className="min-h-[38px] px-4 text-sm font-semibold text-white bg-[#003f73] rounded hover:bg-[#002d54] disabled:opacity-60 cursor-pointer"
              >
                {savingSlug ? '更新中...' : 'URLを更新する'}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Delete Confirmation Modal */}
      {confirmDelete && (
        <div
          className="fixed inset-0 z-50 bg-slate-900/50 flex items-end sm:items-center justify-center sm:p-4"
          role="dialog"
          aria-modal="true"
          aria-labelledby="delete-modal-title"
        >
          <div className="bg-white border border-slate-300 shadow-sm rounded-t sm:rounded max-w-md w-full p-5 sm:p-6 pb-safe space-y-4">
            <h2 id="delete-modal-title" className="text-base font-bold text-[#1a1f26] pb-2 border-b border-slate-200">
              アンケート・決済ページを削除しますか？
            </h2>
            <p className="text-sm text-[#334155] leading-relaxed">
              「{confirmDelete.title}」および受付データ（{confirmDelete.responseCount ?? 0}件）が完全に削除されます。この操作は取り消せません。
            </p>
            <div className="flex items-center justify-end gap-2 pt-2 border-t border-slate-200">
              <button
                type="button"
                onClick={() => setConfirmDelete(null)}
                className="min-h-[38px] px-4 text-sm font-semibold text-[#1a1f26] bg-white border border-slate-300 rounded hover:bg-slate-50 cursor-pointer"
              >
                キャンセル
              </button>
              <button
                type="button"
                onClick={handleDelete}
                disabled={deleting}
                className="min-h-[38px] px-4 text-sm font-semibold text-white bg-red-700 rounded hover:bg-red-800 disabled:opacity-60 cursor-pointer"
              >
                {deleting ? '削除中...' : '完全に削除する'}
              </button>
            </div>
          </div>
        </div>
      )}

      <CollectedFilesModal
        open={filesOpen}
        token={token}
        onClose={() => setFilesOpen(false)}
        onNavigate={onNavigate}
      />
    </main>
  );
}
