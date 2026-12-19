import { useEffect, useMemo, useState } from 'react';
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
    <main className="max-w-6xl mx-auto px-0 sm:px-6 py-0 sm:py-5 bg-white sm:bg-transparent">
      {/* Title & Action Bar */}
      <div className="px-4 pt-4 sm:px-0 sm:pt-0 flex flex-col lg:flex-row lg:items-end justify-between gap-3 pb-3 border-b border-[#888888]">
        <div>
          <h1 className="text-lg font-bold text-[#222222]">フォーム・決済管理一覧</h1>
          <div className="mt-1 flex flex-wrap items-center gap-x-3 gap-y-0.5 text-xs text-[#444444] tabular-nums">
            <span>登録数: <strong className="text-[#222222]">{surveys.length}</strong>件</span>
            <span>公開中: <strong className="text-[#222222]">{publishedCount}</strong>件</span>
            <span>累計回答・受付: <strong className="text-[#222222]">{totalResponsesAll}</strong>件</span>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-1.5 shrink-0">
          <button
            type="button"
            onClick={() => onNavigate('/admin/verify')}
            className="h-8 px-3 text-xs font-semibold text-[#222222] bg-white border border-[#777777] hover:bg-[#f0f0f0] cursor-pointer whitespace-nowrap md:hidden"
          >
            QR照合
          </button>
          <button
            type="button"
            onClick={() => setFilesOpen(true)}
            className="h-8 px-3 text-xs font-semibold text-[#222222] bg-white border border-[#777777] hover:bg-[#f0f0f0] cursor-pointer whitespace-nowrap"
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
            className="h-8 px-3 text-xs font-semibold text-[#222222] bg-white border border-[#777777] hover:bg-[#f0f0f0] cursor-pointer whitespace-nowrap md:hidden"
          >
            {smtpStatus?.lastDeliveryError || smtpStatus?.passwordUnreadable
              ? 'システム設定（要確認）'
              : 'システム設定'}
          </button>
          <button
            type="button"
            onClick={() => onNavigate('/admin/new?mode=payment')}
            className="h-8 px-3 text-xs font-bold text-[#003366] bg-white border border-[#003366] hover:bg-[#f0f3f7] cursor-pointer whitespace-nowrap"
          >
            新規決済ページ作成
          </button>
          <button
            type="button"
            onClick={() => onNavigate('/admin/new')}
            className="h-8 px-3.5 text-xs font-bold text-white bg-[#003366] border border-[#003366] hover:bg-[#002244] cursor-pointer whitespace-nowrap"
          >
            新規アンケート作成
          </button>
        </div>
      </div>

      {/* Filter & Search Bar */}
      <div className="px-4 sm:px-0 mt-3 flex flex-col sm:flex-row sm:items-center justify-between gap-2.5">
        <div className="flex items-center gap-2 flex-1 sm:max-w-md">
          <label htmlFor="survey-search" className="text-xs font-bold text-[#333333] whitespace-nowrap">
            検索
          </label>
          <input
            id="survey-search"
            type="search"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="フォーム名・スラッグ"
            className="glass-input flex-1 h-8 px-2.5 text-xs text-[#222222] placeholder:text-[#888888]"
          />
        </div>

        <div className="inline-flex items-center border border-[#888888] bg-white">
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
                className={`h-8 px-3 text-xs font-bold cursor-pointer whitespace-nowrap ${
                  idx > 0 ? 'border-l border-[#888888]' : ''
                } ${
                  active
                    ? 'bg-[#003366] text-white'
                    : 'bg-white text-[#333333] hover:bg-[#eeeeee]'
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
          className="mx-4 sm:mx-0 mt-3 px-3 py-2 border border-[#991b1b] bg-[#fef2f2] text-xs font-bold text-[#7f1d1d]"
        >
          {error}
        </div>
      )}

      {authStatus?.storageWarning && (
        <div
          role="alert"
          className="mx-4 sm:mx-0 mt-3 px-3 py-2 border border-[#b45309] bg-[#fffbeb] text-xs font-semibold text-[#78350f]"
        >
          注意: {authStatus.storageWarning}
        </div>
      )}

      {(smtpStatus?.passwordUnreadable || smtpStatus?.lastDeliveryError) && (
        <div
          role="alert"
          className="mx-4 sm:mx-0 mt-3 px-3 py-2 border border-[#b45309] bg-[#fffbeb] text-xs text-[#78350f] flex flex-col sm:flex-row sm:items-center justify-between gap-2"
        >
          <span className="font-semibold">
            {smtpStatus.passwordUnreadable
              ? '要確認: 保存済みSMTPパスワードを復号できませんでした。SMTP設定を再保存してください。'
              : `要確認: SMTPメール通知エラー（${smtpStatus.lastDeliveryError?.message}）`}
          </span>
          <button
            type="button"
            onClick={() => onNavigate('/admin/settings?tab=smtp')}
            className="h-7 px-2.5 text-xs font-bold text-[#78350f] bg-white border border-[#b45309] hover:bg-[#fef3c7] cursor-pointer shrink-0"
          >
            設定ページで確認
          </button>
        </div>
      )}

      {filteredSurveys.length === 0 ? (
        <section className="mt-3 bg-white border-y sm:border border-[#999999] p-6 text-center space-y-3">
          <p className="text-sm font-bold text-[#222222]">該当するフォーム・決済ページがありません。</p>
          <div className="flex flex-wrap items-center justify-center gap-2">
            <button
              type="button"
              onClick={() => onNavigate('/admin/new?mode=payment')}
              className="h-8 px-3 text-xs font-bold text-[#003366] bg-white border border-[#003366] hover:bg-[#f0f3f7] cursor-pointer"
            >
              新規決済ページ作成
            </button>
            <button
              type="button"
              onClick={() => onNavigate('/admin/new')}
              className="h-8 px-3 text-xs font-bold text-white bg-[#003366] border border-[#003366] hover:bg-[#002244] cursor-pointer"
            >
              新規アンケート作成
            </button>
          </div>
        </section>
      ) : (
        <>
          {/* Mobile Flat Bordered List */}
          <section className="mt-3 md:hidden bg-white border-y border-[#999999] divide-y divide-[#cccccc]">
            {filteredSurveys.map((s) => {
              const canEdit = s.myPermissions?.canEdit ?? true;
              const canViewResults = s.myPermissions?.canViewResults ?? true;
              const canDelete = s.myPermissions?.canDelete ?? true;
              const liveSlug = s.publishedSlug || s.slug;
              const slugDiffers = Boolean(s.publishedSlug && s.publishedSlug !== s.slug);
              const isPaymentOnly = s.formMode === 'payment_only';
              return (
                <article key={s.id} className="p-3.5 space-y-2 bg-white">
                  <div className="flex items-start justify-between gap-2">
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
                        className="text-left text-sm font-bold text-[#003366] hover:underline cursor-pointer break-words [overflow-wrap:anywhere]"
                      >
                        {s.title}
                      </button>

                      <div className="mt-1 flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-[#333333]">
                        <span>{isPaymentOnly ? '決済専用' : 'アンケート'}</span>
                        <StatusLabel status={s.publishedStatus ?? s.status} closesAt={s.closesAt} />
                        {s.hasUnpublishedChanges && (
                          <span className="text-[11px] font-bold text-[#78350f]">未公開変更あり</span>
                        )}
                      </div>

                      <div className="mt-1 text-[11px] text-[#555555] tabular-nums">
                        {isPaymentOnly
                          ? `金額 ${(s.payment?.amount ?? 0).toLocaleString()} ${(s.payment?.currency || 'jpy').toUpperCase()}`
                          : `質問 ${s.questions.length}問`}
                        {' / '}受付 {s.responseCount ?? 0}件
                        {' / '}更新 {formatJaDateTime(s.updatedAt)}
                      </div>
                    </div>
                  </div>

                  <div className="flex flex-wrap items-center justify-between gap-2 pt-1.5 border-t border-[#e0e0e0] text-xs">
                    <code className="font-notosans text-[#333333] break-all">/s/{liveSlug}</code>
                    <div className="flex items-center gap-2 shrink-0">
                      {canEdit && (
                        <button
                          type="button"
                          onClick={() => {
                            setEditingSlugSurvey(s);
                            setSlugDraft(s.slug);
                            setSlugError(null);
                          }}
                          className="text-[#003366] hover:underline font-medium cursor-pointer"
                        >
                          URL変更
                        </button>
                      )}
                      <button
                        type="button"
                        onClick={() => handleCopyPermalink(s)}
                        className="text-[#333333] hover:underline font-medium cursor-pointer"
                      >
                        {copiedId === s.id ? 'コピー済' : 'コピー'}
                      </button>
                      <button
                        type="button"
                        onClick={() => onNavigate(`/s/${liveSlug}`)}
                        className="text-[#333333] hover:underline font-medium cursor-pointer"
                      >
                        表示
                      </button>
                    </div>
                  </div>
                  {slugDiffers && (
                    <div className="text-[11px] text-[#78350f]">下書きURL: /s/{s.slug}</div>
                  )}

                  <div className="flex flex-wrap items-center gap-1.5 pt-1">
                    {canEdit ? (
                      <select
                        aria-label={`${s.title} のステータスを変更`}
                        value={s.publishedStatus ?? s.status}
                        onChange={(e) => handleStatusChange(s, e.target.value as SurveyStatus)}
                        className="glass-input h-8 px-2 text-xs font-semibold text-[#222222] cursor-pointer"
                      >
                        <option value="draft">下書き</option>
                        <option value="published">公開中</option>
                        <option value="closed">受付終了</option>
                      </select>
                    ) : (
                      <span className="h-8 px-2 border border-[#cccccc] bg-[#f4f4f4] inline-flex items-center text-xs text-[#444444]">
                        閲覧のみ
                      </span>
                    )}
                    {canViewResults && (
                      <button
                        type="button"
                        onClick={() => onNavigate(`/admin/surveys/${s.id}/results`)}
                        className="h-8 px-3 text-xs font-bold text-[#003366] bg-white border border-[#003366] cursor-pointer"
                      >
                        集計
                      </button>
                    )}
                    {canEdit && (
                      <button
                        type="button"
                        onClick={() => onNavigate(`/admin/surveys/${s.id}/edit`)}
                        className="h-8 px-3 text-xs font-semibold text-[#222222] bg-white border border-[#777777] cursor-pointer"
                      >
                        編集
                      </button>
                    )}
                    {canDelete && (
                      <button
                        type="button"
                        onClick={() => setConfirmDelete(s)}
                        className="h-8 px-3 text-xs font-semibold text-[#991b1b] bg-white border border-[#991b1b] cursor-pointer"
                      >
                        削除
                      </button>
                    )}
                  </div>
                </article>
              );
            })}
          </section>

          {/* Desktop Megabank Grid-Bordered Data Table */}
          <section className="mt-3 hidden md:block bg-white border border-[#888888] overflow-x-auto">
            <table className="w-full border-collapse text-left text-xs">
              <thead>
                <tr className="bg-[#e9ecef] border-b border-[#888888] font-bold text-[#222222]">
                  <th className="py-2 px-2.5 border-r border-[#bbbbbb] whitespace-nowrap w-[80px]">
                    種別
                  </th>
                  <th className="py-2 px-3 border-r border-[#bbbbbb] min-w-[260px]">
                    フォーム名・公開URL
                  </th>
                  <th className="py-2 px-2.5 border-r border-[#bbbbbb] whitespace-nowrap w-[112px]">
                    状態
                  </th>
                  <th className="py-2 px-2.5 border-r border-[#bbbbbb] whitespace-nowrap text-right w-[96px]">
                    内容
                  </th>
                  <th className="py-2 px-2.5 border-r border-[#bbbbbb] whitespace-nowrap text-right w-[78px]">
                    受付件数
                  </th>
                  <th className="py-2 px-2.5 border-r border-[#bbbbbb] whitespace-nowrap w-[132px]">
                    最終更新日時
                  </th>
                  <th className="py-2 px-2.5 whitespace-nowrap text-center w-[168px]">
                    操作
                  </th>
                </tr>
              </thead>
              <tbody>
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
                      className="border-b border-[#cccccc] last:border-b-0 hover:bg-[#f7f7f7] align-middle"
                    >
                      <td className="py-2 px-2.5 border-r border-[#cccccc] whitespace-nowrap text-[#333333]">
                        {isPaymentOnly ? '決済専用' : 'アンケート'}
                      </td>

                      <td className="py-2 px-3 border-r border-[#cccccc] min-w-0">
                        <div className="space-y-0.5 min-w-0">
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
                              className="text-left font-bold text-[13px] text-[#003366] hover:underline cursor-pointer break-words [overflow-wrap:anywhere]"
                            >
                              {s.title}
                            </button>
                            {s.hasUnpublishedChanges && (
                              <span className="text-[10px] font-bold text-[#6b4400] bg-[#fbf5e6] border border-[#c9a959] px-1 py-0.5 whitespace-nowrap">
                                未公開変更
                              </span>
                            )}
                          </div>

                          <div className="flex flex-wrap items-center gap-x-2 text-[11px] text-[#555555]">
                            <code className="font-notosans text-[#444444] break-all">
                              /s/{liveSlug}
                            </code>
                            {slugDiffers && (
                              <span className="text-[#78350f]">（下書き: /s/{s.slug}）</span>
                            )}
                            {canEdit && (
                              <button
                                type="button"
                                onClick={() => {
                                  setEditingSlugSurvey(s);
                                  setSlugDraft(s.slug);
                                  setSlugError(null);
                                }}
                                className="text-[#003366] hover:underline cursor-pointer"
                              >
                                URL変更
                              </button>
                            )}
                            <button
                              type="button"
                              onClick={() => handleCopyPermalink(s)}
                              className="text-[#333333] hover:underline cursor-pointer"
                            >
                              {copiedId === s.id ? 'コピー済' : 'コピー'}
                            </button>
                            <button
                              type="button"
                              onClick={() => onNavigate(`/s/${liveSlug}`)}
                              className="text-[#333333] hover:underline cursor-pointer"
                            >
                              表示
                            </button>
                          </div>
                        </div>
                      </td>

                      <td className="py-2 px-2.5 border-r border-[#cccccc] whitespace-nowrap">
                        {canEdit ? (
                          <select
                            aria-label={`${s.title} のステータスを変更`}
                            value={s.publishedStatus ?? s.status}
                            onChange={(e) => handleStatusChange(s, e.target.value as SurveyStatus)}
                            className="glass-input w-full h-7 px-1.5 text-xs font-semibold text-[#222222] cursor-pointer"
                          >
                            <option value="draft">下書き</option>
                            <option value="published">公開中</option>
                            <option value="closed">受付終了</option>
                          </select>
                        ) : (
                          <StatusLabel status={s.publishedStatus ?? s.status} closesAt={s.closesAt} />
                        )}
                      </td>

                      <td className="py-2 px-2.5 border-r border-[#cccccc] whitespace-nowrap text-right text-[#333333] tabular-nums">
                        {isPaymentOnly
                          ? `${(s.payment?.amount ?? 0).toLocaleString()} ${(s.payment?.currency || 'jpy').toUpperCase()}`
                          : `${s.questions.length}問`}
                      </td>

                      <td className="py-2 px-2.5 border-r border-[#cccccc] whitespace-nowrap text-right font-bold text-[#222222] tabular-nums">
                        {s.responseCount ?? 0}件
                      </td>

                      <td className="py-2 px-2.5 border-r border-[#cccccc] whitespace-nowrap text-[#444444] tabular-nums">
                        <div>{formatJaDateTime(s.updatedAt)}</div>
                        {(s.collaboratorCount ?? 0) > 1 && (
                          <div className="text-[11px] text-[#003366]">
                            共有 {s.collaboratorCount}名
                          </div>
                        )}
                      </td>

                      <td className="py-2 px-2.5 whitespace-nowrap text-center">
                        <div className="inline-flex items-center gap-1">
                          {canViewResults && (
                            <button
                              type="button"
                              onClick={() => onNavigate(`/admin/surveys/${s.id}/results`)}
                              className="h-7 px-2 text-xs font-bold text-[#003366] bg-white border border-[#003366] hover:bg-[#f0f3f7] cursor-pointer"
                            >
                              集計
                            </button>
                          )}
                          {canEdit && (
                            <button
                              type="button"
                              onClick={() => onNavigate(`/admin/surveys/${s.id}/edit`)}
                              className="h-7 px-2 text-xs font-semibold text-[#222222] bg-white border border-[#777777] hover:bg-[#eeeeee] cursor-pointer"
                            >
                              編集
                            </button>
                          )}
                          {canDelete && (
                            <button
                              type="button"
                              onClick={() => setConfirmDelete(s)}
                              className="h-7 px-2 text-xs font-semibold text-[#991b1b] bg-white border border-[#991b1b] hover:bg-[#fef2f2] cursor-pointer"
                            >
                              削除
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
          className="fixed inset-0 z-50 bg-black/50 flex items-center justify-center p-4"
          role="dialog"
          aria-modal="true"
          aria-labelledby="permalink-modal-title"
        >
          <div className="bg-white border border-[#666666] max-w-md w-full">
            <div className="px-4 py-2.5 bg-[#f2f2f2] border-b border-[#cccccc]">
              <h2 id="permalink-modal-title" className="text-sm font-bold text-[#222222]">
                回答・手続き用URLを変更
              </h2>
            </div>
            <div className="p-4 space-y-3">
              <p className="text-xs text-[#333333] leading-relaxed">
                「{editingSlugSurvey.title}」のパーマリンクを変更します。URLを変更しても過去の受付データは維持されます。
              </p>
              <div>
                <label
                  htmlFor="quick-slug-input"
                  className="block text-xs font-bold text-[#222222] mb-1"
                >
                  新しいスラッグ（半角英小文字・数字・ハイフン）
                </label>
                <div className="glass-input flex items-center">
                  <span className="px-2.5 text-xs font-notosans text-[#333333] bg-[#f2f2f2] border-r border-[#888888] h-8 inline-flex items-center select-none">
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
                    className="flex-1 h-8 px-2.5 bg-transparent font-notosans text-xs text-[#222222] focus:outline-none"
                  />
                </div>
                {editingSlugSurvey.hasUnpublishedChanges && (
                  <p className="mt-2 text-[11px] font-semibold text-[#78350f] bg-[#fffbeb] border border-[#b45309] px-2.5 py-1.5">
                    未公開の変更があるため、下書きURLのみ更新されます。本番URLへ反映するには編集画面で「変更を公開」を押してください。
                  </p>
                )}
                {slugError && <p className="mt-1.5 text-xs font-bold text-[#991b1b]">{slugError}</p>}
              </div>

              <div className="flex items-center justify-end gap-2 pt-3 border-t border-[#cccccc]">
                <button
                  type="button"
                  onClick={() => setEditingSlugSurvey(null)}
                  className="h-8 px-3.5 text-xs font-semibold text-[#222222] bg-white border border-[#777777] hover:bg-[#eeeeee] cursor-pointer"
                >
                  キャンセル
                </button>
                <button
                  type="button"
                  onClick={handleSaveQuickSlug}
                  disabled={savingSlug}
                  className="h-8 px-3.5 text-xs font-bold text-white bg-[#003366] border border-[#003366] hover:bg-[#002244] disabled:opacity-60 cursor-pointer"
                >
                  {savingSlug ? '更新中...' : 'URLを更新する'}
                </button>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* Delete Confirmation Modal */}
      {confirmDelete && (
        <div
          className="fixed inset-0 z-50 bg-black/50 flex items-center justify-center p-4"
          role="dialog"
          aria-modal="true"
          aria-labelledby="delete-modal-title"
        >
          <div className="bg-white border border-[#666666] max-w-md w-full">
            <div className="px-4 py-2.5 bg-[#f2f2f2] border-b border-[#cccccc]">
              <h2 id="delete-modal-title" className="text-sm font-bold text-[#222222]">
                アンケート・決済ページの削除確認
              </h2>
            </div>
            <div className="p-4 space-y-3">
              <p className="text-xs text-[#333333] leading-relaxed">
                「{confirmDelete.title}」および受付データ（{confirmDelete.responseCount ?? 0}件）が完全に削除されます。この操作は取り消せません。
              </p>
              <div className="flex items-center justify-end gap-2 pt-3 border-t border-[#cccccc]">
                <button
                  type="button"
                  onClick={() => setConfirmDelete(null)}
                  className="h-8 px-3.5 text-xs font-semibold text-[#222222] bg-white border border-[#777777] hover:bg-[#eeeeee] cursor-pointer"
                >
                  キャンセル
                </button>
                <button
                  type="button"
                  onClick={handleDelete}
                  disabled={deleting}
                  className="h-8 px-3.5 text-xs font-bold text-white bg-[#991b1b] border border-[#991b1b] hover:bg-[#7f1d1d] disabled:opacity-60 cursor-pointer"
                >
                  {deleting ? '削除中...' : '削除する'}
                </button>
              </div>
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
