import { useEffect, useMemo, useState } from 'react';
import { BarChart3, ChevronDown, ChevronRight, Copy, Edit3, Link2, Printer, Trash2 } from 'lucide-react';
import { api } from '../lib/api';
import { normalizeSlug, validateSlugFormat } from '../lib/surveyUtils';
import { useUiPreferences } from '../lib/uiPreferences';
import type { AuthStatus, SmtpSettingsView, Survey, SurveyStatus } from '../types/survey';
import { useContextMenu } from './AppContextMenu';
import { CollectedFilesModal } from './CollectedFilesModal';
import { openPrintDialog } from './PrintDialog';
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
  const [prefs, updatePrefs] = useUiPreferences();
  const { openMenu } = useContextMenu();

  const [surveys, setSurveys] = useState<Survey[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const [query, setQuery] = useState('');
  const statusFilter = prefs.dashboardStatusFilter;
  const modeFilter = prefs.dashboardModeFilter;
  const showSummary = prefs.dashboardShowSummary;
  const setStatusFilter = (val: 'all' | SurveyStatus) =>
    updatePrefs(() => ({ dashboardStatusFilter: val }));
  const setModeFilter = (val: 'all' | 'survey' | 'payment_only') =>
    updatePrefs(() => ({ dashboardModeFilter: val }));
  const toggleSummary = () =>
    updatePrefs((prev) => ({ dashboardShowSummary: !prev.dashboardShowSummary }));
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
      if (modeFilter === 'payment_only' && s.formMode !== 'payment_only') return false;
      if (modeFilter === 'survey' && s.formMode === 'payment_only') return false;
      if (statusFilter !== 'all' && s.status !== statusFilter) return false;
      if (!q) return true;
      return (
        s.title.toLowerCase().includes(q) ||
        s.slug.toLowerCase().includes(q) ||
        s.description.toLowerCase().includes(q)
      );
    });
  }, [surveys, query, statusFilter, modeFilter]);

  const surveyOnlyCount = useMemo(
    () => surveys.filter((s) => s.formMode !== 'payment_only').length,
    [surveys]
  );
  const paymentOnlyCount = useMemo(
    () => surveys.filter((s) => s.formMode === 'payment_only').length,
    [surveys]
  );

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

  const handleSurveyContextMenu = (e: React.MouseEvent, s: Survey) => {
    const canEdit = s.myPermissions?.canEdit ?? true;
    const canViewResults = s.myPermissions?.canViewResults ?? true;
    const canDelete = s.myPermissions?.canDelete ?? true;
    openMenu(
      e,
      [
        ...(canViewResults
          ? [
              {
                label: '集計を見る',
                icon: BarChart3,
                onClick: () => onNavigate(`/admin/surveys/${s.id}/results`),
              },
            ]
          : []),
        ...(canEdit
          ? [
              {
                label: '編集',
                icon: Edit3,
                onClick: () => onNavigate(`/admin/surveys/${s.id}/edit`),
              },
              {
                label: '公開URLを変更',
                icon: Link2,
                onClick: () => {
                  setEditingSlugSurvey(s);
                  setSlugDraft(s.slug);
                  setSlugError(null);
                },
              },
            ]
          : []),
        {
          label: '公開URLをコピー',
          icon: Copy,
          onClick: () => void handleCopyPermalink(s),
        },
        {
          label: '印刷メニューを開く…',
          icon: Printer,
          onClick: () => openPrintDialog({ kind: 'generic' }),
        },
        ...(canDelete
          ? [
              { divider: true },
              {
                label: '削除',
                icon: Trash2,
                danger: true,
                onClick: () => setConfirmDelete(s),
              },
            ]
          : []),
      ],
      s.title
    );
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
  const draftCount = surveys.filter((s) => s.status === 'draft').length;
  const closedCount = surveys.filter((s) => s.status === 'closed').length;
  const unpublishedChangesCount = surveys.filter((s) => s.hasUnpublishedChanges).length;

  const statusLabelMap: Record<'all' | SurveyStatus, string> = {
    all: 'すべて',
    published: '公開中',
    draft: '下書き',
    closed: '受付終了',
  };

  const smtpAlert = Boolean(smtpStatus?.passwordUnreadable || smtpStatus?.lastDeliveryError);
  const hasAnyFilter = statusFilter !== 'all' || query.trim().length > 0;

  return (
    <main className="max-w-6xl mx-auto px-4 sm:px-6 lg:px-8 py-5 sm:py-6 space-y-6 bg-white">
      {/* Page Title */}
      <div className="pb-3 border-b border-[#C4D0CA]">
        <h1 className="text-[22px] sm:text-[24px] font-bold text-[#222222] tracking-tight border-l-4 border-[var(--brand)] pl-3">
          アンケート・決済
        </h1>
      </div>

      {/* Important Notices (red bordered box inspired by megabank alert strips) */}
      {error && (
        <div
          role="alert"
          className="px-4 py-3 border border-[#C83232] bg-white text-[13px] font-bold text-[#B02020] flex flex-wrap items-center justify-between gap-2 rounded-[3px]"
        >
          <span>{error}</span>
          <button
            type="button"
            onClick={() => setError(null)}
            className="text-[12px] font-semibold text-[#C83232] underline cursor-pointer shrink-0"
          >
            閉じる
          </button>
        </div>
      )}

      {authStatus?.storageWarning && (
        <div
          role="alert"
          className="px-4 py-3 border border-[#C83232] bg-white text-[13px] font-semibold text-[#B02020] rounded-[3px]"
        >
          重要なお知らせ: {authStatus.storageWarning}
        </div>
      )}

      {smtpAlert && (
        <div
          role="alert"
          className="px-4 py-3 border border-[#C83232] bg-white text-[13px] text-[#B02020] flex flex-col sm:flex-row sm:items-center justify-between gap-2.5 rounded-[3px]"
        >
          <span className="font-bold">
            {smtpStatus?.passwordUnreadable
              ? '要確認: 保存済みSMTPパスワードを復号できませんでした。SMTP設定を再保存してください。'
              : `要確認: SMTPメール通知エラー（${smtpStatus?.lastDeliveryError?.message}）`}
          </span>
          <button
            type="button"
            onClick={() => onNavigate('/admin/settings?tab=smtp')}
            className="h-8 px-3 rounded-[3px] text-[12px] font-bold text-[#B02020] bg-white border border-[#C83232] hover:bg-[#FDF2F2] cursor-pointer shrink-0"
          >
            くわしくはこちら
          </button>
        </div>
      )}

      {/* 4-column Solid Deep-Green Corporate Action Buttons Row (SMBC Web21 style) */}
      <section aria-label="主要操作" className="grid grid-cols-1 min-[340px]:grid-cols-2 lg:grid-cols-4 gap-2 sm:gap-3.5">
        <button
          type="button"
          onClick={() => onNavigate('/admin/new')}
          className="h-11 px-2.5 sm:px-4 rounded-[3px] bg-[var(--brand)] hover:bg-[var(--brand-dark)] text-white text-[12px] sm:text-[13px] font-bold cursor-pointer transition-colors whitespace-nowrap"
        >
          新規アンケート作成
        </button>
        <button
          type="button"
          onClick={() => onNavigate('/admin/new?mode=payment')}
          className="h-11 px-2.5 sm:px-4 rounded-[3px] bg-[var(--brand)] hover:bg-[var(--brand-dark)] text-white text-[12px] sm:text-[13px] font-bold cursor-pointer transition-colors whitespace-nowrap"
        >
          新規決済ページ作成
        </button>
        <button
          type="button"
          onClick={() => setFilesOpen(true)}
          className="h-11 px-2.5 sm:px-4 rounded-[3px] bg-[var(--brand)] hover:bg-[var(--brand-dark)] text-white text-[12px] sm:text-[13px] font-bold cursor-pointer transition-colors whitespace-nowrap"
        >
          収集ファイル一覧
        </button>
        <button
          type="button"
          onClick={() => onNavigate('/admin/verify')}
          className="h-11 px-2.5 sm:px-4 rounded-[3px] bg-[var(--brand)] hover:bg-[var(--brand-dark)] text-white text-[12px] sm:text-[13px] font-bold cursor-pointer transition-colors whitespace-nowrap"
        >
          PDF・QRコード照合
        </button>
      </section>

      {/* Compact Bordered Summary Table (collapsible & persisted) */}
      <section className="space-y-2.5">
        <button
          type="button"
          onClick={toggleSummary}
          className="inline-flex items-center gap-1.5 text-[15px] font-bold text-[#222222] hover:text-[var(--brand)] cursor-pointer"
        >
          {showSummary ? (
            <ChevronDown className="w-4 h-4" />
          ) : (
            <ChevronRight className="w-4 h-4" />
          )}
          <span>登録データ件数</span>
        </button>

        {showSummary && (
          <>
            {/* Mobile zero-scroll summary grid */}
            <div className="sm:hidden grid grid-cols-2 border border-[#B8C6BF] rounded-[3px] overflow-hidden bg-white">
              {(
                [
                  ['all', 'すべて', surveys.length, 'text-[var(--brand)]'],
                  ['published', '公開中', publishedCount, 'text-[#16835B]'],
                  ['draft', '下書き', draftCount, unpublishedChangesCount > 0 ? 'text-[#8A5A00]' : 'text-[#222222]'],
                  ['closed', '受付終了', closedCount, 'text-[#222222]'],
                ] as const
              ).map(([val, label, count, colorCls], idx) => (
                <button
                  key={val}
                  type="button"
                  onClick={() => setStatusFilter(val)}
                  className={`px-3 py-2.5 flex items-center justify-between gap-2 text-left border-b border-[#D6DFDB] cursor-pointer ${
                    idx % 2 === 0 ? 'border-r' : ''
                  } ${statusFilter === val ? 'bg-[var(--brand-tint-soft)]' : 'bg-white'}`}
                >
                  <span className="text-[12px] font-bold text-[#333333] whitespace-nowrap">{label}</span>
                  <span className={`text-[14px] font-bold tabular-nums whitespace-nowrap ${colorCls}`}>
                    {count}件
                  </span>
                </button>
              ))}
              <div className="col-span-2 px-3 py-2.5 flex items-center justify-between bg-[var(--brand-tint-soft)]">
                <span className="text-[12px] font-bold text-[#222222] whitespace-nowrap">累計受付件数</span>
                <span className="text-[15px] font-bold text-[var(--brand)] tabular-nums whitespace-nowrap">
                  {totalResponsesAll}件
                </span>
              </div>
            </div>

            {/* Tablet/Desktop corporate bordered summary table */}
            <div className="hidden sm:block max-w-3xl border border-[#B8C6BF] rounded-[3px] overflow-x-auto bg-white">
              <table className="w-full border-collapse text-[13px]">
                <thead>
                  <tr className="bg-[var(--brand-tint)] border-b border-[#B8C6BF] text-[#222222] font-bold">
                    <th className="py-2 px-3 border-r border-[#C9D3CE] text-center whitespace-nowrap w-[20%]">すべて</th>
                    <th className="py-2 px-3 border-r border-[#C9D3CE] text-center whitespace-nowrap w-[20%]">公開中</th>
                    <th className="py-2 px-3 border-r border-[#C9D3CE] text-center whitespace-nowrap w-[20%]">下書き</th>
                    <th className="py-2 px-3 border-r border-[#C9D3CE] text-center whitespace-nowrap w-[20%]">受付終了</th>
                    <th className="py-2 px-3 text-center whitespace-nowrap w-[20%]">累計受付件数</th>
                  </tr>
                </thead>
                <tbody>
                  <tr className="bg-white">
                    {(
                      [
                        ['all', surveys.length, 'text-[var(--brand)]'],
                        ['published', publishedCount, 'text-[#16835B]'],
                        ['draft', draftCount, unpublishedChangesCount > 0 ? 'text-[#8A5A00]' : 'text-[#222222]'],
                        ['closed', closedCount, 'text-[#222222]'],
                      ] as const
                    ).map(([val, count, colorCls]) => (
                      <td
                        key={val}
                        className={`py-2.5 px-3 border-r border-[#D6DFDB] text-right tabular-nums ${
                          statusFilter === val ? 'bg-[var(--brand-tint-soft)]' : ''
                        }`}
                      >
                        <button
                          type="button"
                          onClick={() => setStatusFilter(val)}
                          className={`font-bold text-[14px] hover:underline cursor-pointer ${colorCls}`}
                        >
                          {count}件
                        </button>
                      </td>
                    ))}
                    <td className="py-2.5 px-3 text-right tabular-nums font-bold text-[14px] text-[var(--brand)] bg-[var(--brand-tint-soft)]">
                      {totalResponsesAll}件
                    </td>
                  </tr>
                </tbody>
              </table>
            </div>
          </>
        )}
        {showSummary && unpublishedChangesCount > 0 && (
          <p className="text-[12px] font-semibold text-[#8A5A00]">
            ※ 下書きに未公開の変更があるフォームが {unpublishedChangesCount}件 あります。
          </p>
        )}
      </section>

      {/* Data List Section */}
      <section className="space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h2 className="text-[15px] font-bold text-[#222222]">
            <span>一覧</span>
          </h2>
          <div className="w-full sm:w-auto inline-flex border border-[#C4D0CA] rounded-[3px] overflow-hidden bg-white">
            {(
              [
                ['all', `すべて (${surveys.length})`],
                ['survey', `アンケート (${surveyOnlyCount})`],
                ['payment_only', `決済 (${paymentOnlyCount})`],
              ] as const
            ).map(([val, label]) => (
              <button
                key={val}
                type="button"
                onClick={() => setModeFilter(val)}
                className={`flex-1 sm:flex-none h-9 sm:h-8 px-2.5 sm:px-3 text-[12px] font-bold cursor-pointer transition-colors whitespace-nowrap ${
                  modeFilter === val
                    ? 'bg-[var(--brand)] text-white'
                    : 'bg-white text-[#333333] hover:bg-[#F2F6F4]'
                }`}
              >
                {label}
              </button>
            ))}
          </div>
        </div>

        {/* Filter & Search Bar + 表示条件 Strip */}
        <div className="flex flex-col lg:flex-row lg:items-center gap-2.5">
          <div className="flex flex-wrap items-center gap-2">
            <label htmlFor="survey-search" className="sr-only">
              フォーム名・スラッグで検索
            </label>
            <input
              id="survey-search"
              type="search"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="フォーム名・スラッグで絞り込み"
              className="glass-input w-full sm:w-64 h-9 px-3 text-[13px] text-[#222222] placeholder:text-[#88948F]"
            />

            <select
              aria-label="ステータスで絞り込み"
              value={statusFilter}
              onChange={(e) => setStatusFilter(e.target.value as 'all' | SurveyStatus)}
              className="glass-input flex-1 min-w-[120px] sm:flex-none h-9 px-2.5 text-[13px] font-semibold text-[#222222] cursor-pointer"
            >
              <option value="all">すべて</option>
              <option value="published">公開中</option>
              <option value="draft">下書き</option>
              <option value="closed">受付終了</option>
            </select>

            <button
              type="button"
              onClick={() => {
                setQuery('');
                setStatusFilter('all');
              }}
              disabled={!hasAnyFilter}
              className="h-9 min-w-[72px] px-3 rounded-[3px] text-[12px] font-bold text-white bg-[var(--brand)] hover:bg-[var(--brand-dark)] disabled:opacity-45 cursor-pointer whitespace-nowrap"
            >
              解除
            </button>
          </div>

          <div className="lg:ml-auto flex-1 lg:flex-none lg:min-w-[280px] border border-[#C4D0CA] bg-[#F8FAF9] px-3 py-1.5 text-[12px] text-[#333333] flex items-center gap-2 flex-wrap rounded-[3px]">
            <span className="font-bold text-[var(--brand)]">表示条件</span>
            <span>状態：{statusLabelMap[statusFilter]}</span>
            {query.trim() && <span>検索：「{query.trim()}」</span>}
          </div>
        </div>

        {/* Summary count row above table */}
        <div className="flex flex-wrap items-center justify-between gap-2 text-[12px] text-[#333333] pt-1">
          <div className="font-semibold tabular-nums">総件数：{filteredSurveys.length}件</div>
          <div className="hidden sm:flex items-center gap-2 text-[12px]">
            {(
              [
                ['all', 'すべて'],
                ['published', '公開中'],
                ['draft', '下書き'],
                ['closed', '受付終了'],
              ] as const
            ).map(([val, label], idx) => (
              <span key={val} className="inline-flex items-center gap-2">
                {idx > 0 && <span className="text-[#9FB0A8]" aria-hidden="true">/</span>}
                <button
                  type="button"
                  onClick={() => setStatusFilter(val)}
                  className={`cursor-pointer ${
                    statusFilter === val
                      ? 'font-bold text-[#222222]'
                      : 'text-[var(--brand)] underline hover:text-[var(--brand)]'
                  }`}
                >
                  {label}
                </button>
              </span>
            ))}
          </div>
        </div>

        {filteredSurveys.length === 0 ? (
          <div className="bg-white border border-[#C4D0CA] p-8 text-center space-y-3 rounded-[3px]">
            <p className="text-[14px] font-bold text-[#222222]">該当するフォーム・決済ページがありません。</p>
            <div className="flex flex-wrap items-center justify-center gap-2">
              <button
                type="button"
                onClick={() => onNavigate('/admin/new?mode=payment')}
                className="h-9 px-4 rounded-[3px] text-[13px] font-bold text-[var(--brand)] bg-white border border-[var(--brand)] hover:bg-[var(--brand-tint)] cursor-pointer"
              >
                新規決済ページ作成
              </button>
              <button
                type="button"
                onClick={() => onNavigate('/admin/new')}
                className="h-9 px-4 rounded-[3px] text-[13px] font-bold text-white bg-[var(--brand)] hover:bg-[var(--brand-dark)] cursor-pointer"
              >
                新規アンケート作成
              </button>
            </div>
          </div>
        ) : (
          <>
            {/* Mobile Clean List */}
            <div className="md:hidden border border-[#C4D0CA] divide-y divide-[#D1DAD5] bg-white rounded-[3px]">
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
                    onContextMenu={(e) => handleSurveyContextMenu(e, s)}
                    className="p-4 space-y-2.5 bg-white"
                  >
                    <div className="min-w-0">
                      <button
                        type="button"
                        onClick={() =>
                          onNavigate(
                            canEdit
                              ? `/admin/surveys/${s.id}/edit`
                              : `/admin/surveys/${s.id}/results`
                          )
                        }
                        className="text-left text-[15px] font-bold text-[var(--brand-link)] underline hover:text-[var(--brand-dark)] cursor-pointer break-words [overflow-wrap:anywhere]"
                      >
                        {s.title}
                      </button>

                      <div className="mt-1.5 flex flex-wrap items-center gap-x-2 gap-y-1 text-[12px] text-[#222222]">
                        <span className="font-semibold text-[#333333]">
                          {isPaymentOnly ? '決済専用' : 'アンケート'}
                        </span>
                        <StatusLabel status={s.publishedStatus ?? s.status} closesAt={s.closesAt} />
                        {s.hasUnpublishedChanges && (
                          <span className="text-[11px] font-bold text-[#8A5A00]">未公開変更あり</span>
                        )}
                      </div>

                      <div className="mt-1 text-[12px] text-[#222222] tabular-nums">
                        {isPaymentOnly ? (
                          <>
                            金額{' '}
                            <span className="font-bold text-[#C83232]">
                              {(s.payment?.amount ?? 0).toLocaleString()} {(s.payment?.currency || 'jpy').toUpperCase()}
                            </span>
                          </>
                        ) : (
                          `質問 ${s.questions.length}問`
                        )}
                        {' / '}受付 {s.responseCount ?? 0}件
                        {' / '}更新 {formatJaDateTime(s.updatedAt)}
                      </div>
                    </div>

                    <div className="flex flex-wrap items-center justify-between gap-2 pt-2 border-t border-[#E2E9E5] text-[12px]">
                      <code className="font-notosans text-[#222222] break-all">/s/{liveSlug}</code>
                      <div className="flex items-center gap-2.5 shrink-0">
                        {canEdit && (
                          <button
                            type="button"
                            onClick={() => {
                              setEditingSlugSurvey(s);
                              setSlugDraft(s.slug);
                              setSlugError(null);
                            }}
                            className="text-[var(--brand-link)] underline font-semibold cursor-pointer"
                          >
                            URL変更
                          </button>
                        )}
                        <button
                          type="button"
                          onClick={() => handleCopyPermalink(s)}
                          className="text-[#333333] underline cursor-pointer"
                        >
                          {copiedId === s.id ? 'コピー済' : 'コピー'}
                        </button>
                        <a
                          href={`/s/${liveSlug}`}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="text-[#333333] underline hover:text-[var(--brand)] cursor-pointer"
                        >
                          表示
                        </a>
                      </div>
                    </div>
                    {slugDiffers && (
                      <div className="text-[11px] text-[#8A5A00]">下書きURL: /s/{s.slug}</div>
                    )}

                    <div className="flex flex-wrap items-center gap-1.5 pt-1">
                      {canEdit ? (
                        <select
                          aria-label={`${s.title} のステータスを変更`}
                          value={s.publishedStatus ?? s.status}
                          onChange={(e) => handleStatusChange(s, e.target.value as SurveyStatus)}
                          className="glass-input h-9 px-2 text-[12px] font-semibold text-[#222222] cursor-pointer"
                        >
                          <option value="draft">下書き</option>
                          <option value="published">公開中</option>
                          <option value="closed">受付終了</option>
                        </select>
                      ) : (
                        <span className="h-9 px-2.5 rounded-[3px] border border-[#C4D0CA] bg-[#F4F6F5] inline-flex items-center text-[12px] text-[#666666]">
                          閲覧のみ
                        </span>
                      )}
                      {canViewResults && (
                        <button
                          type="button"
                          onClick={() => onNavigate(`/admin/surveys/${s.id}/results`)}
                          className="h-9 px-3.5 rounded-[3px] text-[12px] font-bold text-white bg-[var(--brand)] hover:bg-[var(--brand-dark)] cursor-pointer whitespace-nowrap"
                        >
                          集計
                        </button>
                      )}
                      {canEdit && (
                        <button
                          type="button"
                          onClick={() => onNavigate(`/admin/surveys/${s.id}/edit`)}
                          className="h-9 px-3.5 rounded-[3px] text-[12px] font-semibold text-[#222222] bg-white border border-[#9FB0A8] hover:bg-[var(--brand-tint-soft)] cursor-pointer whitespace-nowrap"
                        >
                          編集
                        </button>
                      )}
                      {canDelete && (
                        <button
                          type="button"
                          onClick={() => setConfirmDelete(s)}
                          className="h-9 px-3.5 rounded-[3px] text-[12px] font-semibold text-[#C83232] bg-white border border-[#D8A3A3] hover:bg-[#FDF2F2] cursor-pointer whitespace-nowrap"
                        >
                          削除
                        </button>
                      )}
                    </div>
                  </article>
                );
              })}
            </div>

            {/* Desktop Corporate Banking Data Table (Image 1 style) */}
            <div className="hidden md:block border border-[#B8C6BF] overflow-x-auto bg-white rounded-[3px]">
              <table className="w-full border-collapse text-left text-[13px]">
                <thead>
                  <tr className="bg-[var(--brand-tint-header)] border-b border-[#B8C6BF] font-bold text-[#222222]">
                    <th className="py-2.5 px-2.5 xl:px-3 border-r border-[#C9D3CE] whitespace-nowrap w-[80px] xl:w-[88px]">
                      種別
                    </th>
                    <th className="py-2.5 px-2.5 xl:px-3 border-r border-[#C9D3CE] min-w-[180px]">
                      フォーム名・公開URL
                    </th>
                    <th className="py-2.5 px-2.5 xl:px-3 border-r border-[#C9D3CE] whitespace-nowrap w-[104px] xl:w-[116px]">
                      状態
                    </th>
                    <th className="py-2.5 px-2.5 xl:px-3 border-r border-[#C9D3CE] whitespace-nowrap text-right w-[78px] xl:w-[104px]">
                      内容
                    </th>
                    <th className="py-2.5 px-2.5 xl:px-3 border-r border-[#C9D3CE] whitespace-nowrap text-right w-[76px] xl:w-[84px]">
                      受付件数
                    </th>
                    <th className="hidden xl:table-cell py-2.5 px-3 border-r border-[#C9D3CE] whitespace-nowrap w-[136px]">
                      最終更新日時
                    </th>
                    <th className="py-2.5 px-2.5 xl:px-3 whitespace-nowrap text-center w-[156px] xl:w-[176px]">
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
                        onContextMenu={(e) => handleSurveyContextMenu(e, s)}
                        className="border-b border-[#D1DAD5] last:border-b-0 hover:bg-[#F4F8F6] align-middle"
                      >
                        <td className="py-2.5 px-3 border-r border-[#DCE3DF] whitespace-nowrap text-[#333333]">
                          {isPaymentOnly ? '決済専用' : 'アンケート'}
                        </td>

                        <td className="py-2.5 px-3 border-r border-[#DCE3DF] min-w-0">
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
                                className="text-left font-bold text-[13px] text-[var(--brand-link)] hover:underline cursor-pointer break-words [overflow-wrap:anywhere]"
                              >
                                {s.title}
                              </button>
                              {s.hasUnpublishedChanges && (
                                <span className="inline-flex items-center rounded-[3px] text-[10px] font-bold text-[#8A5A00] bg-[#FFF9EE] border border-[#D9B96E] px-1.5 py-0.5 whitespace-nowrap">
                                  未公開変更
                                </span>
                              )}
                            </div>

                            <div className="flex flex-wrap items-center gap-x-2.5 text-[11px] text-[#222222]">
                              <code className="font-notosans text-[#4A5550] break-all">
                                /s/{liveSlug}
                              </code>
                              {slugDiffers && (
                                <span className="text-[#8A5A00]">（下書き: /s/{s.slug}）</span>
                              )}
                              {canEdit && (
                                <button
                                  type="button"
                                  onClick={() => {
                                    setEditingSlugSurvey(s);
                                    setSlugDraft(s.slug);
                                    setSlugError(null);
                                  }}
                                  className="text-[var(--brand-link)] underline hover:text-[var(--brand-dark)] cursor-pointer"
                                >
                                  URL変更
                                </button>
                              )}
                              <button
                                type="button"
                                onClick={() => handleCopyPermalink(s)}
                                className="text-[#333333] underline hover:text-[var(--brand)] cursor-pointer"
                              >
                                {copiedId === s.id ? 'コピー済' : 'コピー'}
                              </button>
                              <a
                                href={`/s/${liveSlug}`}
                                target="_blank"
                                rel="noopener noreferrer"
                                className="text-[#333333] underline hover:text-[var(--brand)] cursor-pointer"
                              >
                                表示
                              </a>
                              <span className="xl:hidden text-[#666666] tabular-nums">
                                更新 {formatJaDateTime(s.updatedAt)}
                              </span>
                            </div>
                          </div>
                        </td>

                        <td className="py-2.5 px-2 xl:px-3 border-r border-[#DCE3DF] whitespace-nowrap">
                          {canEdit ? (
                            <select
                              aria-label={`${s.title} のステータスを変更`}
                              value={s.publishedStatus ?? s.status}
                              onChange={(e) => handleStatusChange(s, e.target.value as SurveyStatus)}
                              className="glass-input w-full min-w-[82px] h-8 px-1.5 xl:px-2 text-xs font-semibold text-[#222222] cursor-pointer"
                            >
                              <option value="draft">下書き</option>
                              <option value="published">公開中</option>
                              <option value="closed">受付終了</option>
                            </select>
                          ) : (
                            <StatusLabel status={s.publishedStatus ?? s.status} closesAt={s.closesAt} />
                          )}
                        </td>

                        <td className="py-2.5 px-2 xl:px-3 border-r border-[#DCE3DF] whitespace-nowrap text-right text-[#333333] tabular-nums">
                          {isPaymentOnly ? (
                            <span className="font-bold text-[#C83232]">
                              {(s.payment?.amount ?? 0).toLocaleString()} {(s.payment?.currency || 'jpy').toUpperCase()}
                            </span>
                          ) : (
                            `${s.questions.length}問`
                          )}
                        </td>

                        <td className="py-2.5 px-2 xl:px-3 border-r border-[#DCE3DF] whitespace-nowrap text-right font-bold text-[var(--brand)] tabular-nums">
                          {s.responseCount ?? 0}件
                        </td>

                        <td className="hidden xl:table-cell py-2.5 px-3 border-r border-[#DCE3DF] whitespace-nowrap text-[#222222] tabular-nums">
                          <div>{formatJaDateTime(s.updatedAt)}</div>
                          {(s.collaboratorCount ?? 0) > 1 && (
                            <div className="text-[11px] text-[var(--brand-link)] font-semibold">
                              共有 {s.collaboratorCount}名
                            </div>
                          )}
                        </td>

                        <td className="py-2.5 px-2 xl:px-3 whitespace-nowrap text-center">
                          <div className="inline-flex items-center gap-1 xl:gap-1.5">
                            {canViewResults && (
                              <button
                                type="button"
                                onClick={() => onNavigate(`/admin/surveys/${s.id}/results`)}
                                className="h-8 px-2 xl:px-2.5 rounded-[3px] text-[12px] font-bold text-white bg-[var(--brand)] hover:bg-[var(--brand-dark)] cursor-pointer"
                              >
                                集計
                              </button>
                            )}
                            {canEdit && (
                              <button
                                type="button"
                                onClick={() => onNavigate(`/admin/surveys/${s.id}/edit`)}
                                className="h-8 px-2 xl:px-2.5 rounded-[3px] text-[12px] font-semibold text-[#222222] bg-white border border-[#9FB0A8] hover:bg-[var(--brand-tint-soft)] cursor-pointer"
                              >
                                編集
                              </button>
                            )}
                            {canDelete && (
                              <button
                                type="button"
                                onClick={() => setConfirmDelete(s)}
                                className="h-8 px-2 xl:px-2.5 rounded-[3px] text-[12px] font-semibold text-[#C83232] bg-white border border-[#D8A3A3] hover:bg-[#FDF2F2] cursor-pointer"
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
            </div>

            <div className="text-[12px] font-semibold text-[#333333] tabular-nums">
              総件数：{filteredSurveys.length}件
            </div>
          </>
        )}
      </section>

      {/* Bottom Solid Deep-Green Utility Action Bar (matches Image 1 bottom strip) */}
      <section className="hidden md:grid grid-cols-3 gap-3.5 pt-4 border-t border-[#D1DAD5]">
        <button
          type="button"
          onClick={() => onNavigate('/admin/settings')}
          className="h-10 px-4 rounded-[3px] bg-[var(--brand)] hover:bg-[var(--brand-dark)] text-white text-[13px] font-bold cursor-pointer transition-colors"
        >
          各種設定
        </button>
        <button
          type="button"
          onClick={() => onNavigate('/admin/verify')}
          className="h-10 px-4 rounded-[3px] bg-[var(--brand)] hover:bg-[var(--brand-dark)] text-white text-[13px] font-bold cursor-pointer transition-colors"
        >
          QRコード照合
        </button>
        <button
          type="button"
          onClick={() => setFilesOpen(true)}
          className="h-10 px-4 rounded-[3px] bg-[var(--brand)] hover:bg-[var(--brand-dark)] text-white text-[13px] font-bold cursor-pointer transition-colors"
        >
          収集ファイル
        </button>
      </section>

      {/* Quick Permalink Change Modal */}
      {editingSlugSurvey && (
        <div
          className="fixed inset-0 z-50 bg-black/50 flex items-center justify-center p-4"
          role="dialog"
          aria-modal="true"
          aria-labelledby="permalink-modal-title"
          onMouseDown={(e) => {
            if (e.target === e.currentTarget && !savingSlug) setEditingSlugSurvey(null);
          }}
        >
          <div className="bg-white rounded-[3px] border border-[#9FB0A8] shadow-[0_8px_24px_rgba(0,0,0,0.16)] max-w-md w-full overflow-hidden">
            <div className="px-5 py-3 bg-[var(--brand)] text-white">
              <h2 id="permalink-modal-title" className="text-[15px] font-bold">
                回答・手続き用URLを変更
              </h2>
            </div>
            <div className="p-5 space-y-4">
              <p className="text-[13px] text-[#444444] leading-relaxed">
                「{editingSlugSurvey.title}」のパーマリンクを変更します。URLを変更しても過去の受付データは維持されます。
              </p>
              <div>
                <label
                  htmlFor="quick-slug-input"
                  className="block text-[13px] font-bold text-[#222222] mb-1.5"
                >
                  新しいスラッグ（半角英小文字・数字・ハイフン）
                </label>
                <div className="glass-input flex items-center overflow-hidden">
                  <span className="px-2.5 text-[13px] font-notosans text-[#222222] bg-[var(--brand-tint)] border-r border-[#C4D0CA] h-9 inline-flex items-center select-none">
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
                    className="flex-1 h-9 px-2.5 bg-transparent font-notosans text-[13px] text-[#222222] focus:outline-none"
                  />
                </div>
                {editingSlugSurvey.hasUnpublishedChanges && (
                  <p className="mt-2 rounded-[3px] text-[12px] font-medium text-[#8A5A00] bg-[#FFF9EE] border border-[#D9B96E] px-3 py-2">
                    未公開の変更があるため、下書きURLのみ更新されます。本番URLへ反映するには編集画面で「変更を公開」を押してください。
                  </p>
                )}
                {slugError && <p className="mt-1.5 text-[13px] font-medium text-[#C83232]">{slugError}</p>}
              </div>

              <div className="flex items-center justify-end gap-2 pt-3 border-t border-[#DCE3DF]">
                <button
                  type="button"
                  onClick={() => setEditingSlugSurvey(null)}
                  className="h-9 px-4 rounded-[3px] text-[13px] font-semibold text-[#222222] bg-white border border-[#9FB0A8] hover:bg-[var(--brand-tint-soft)] cursor-pointer"
                >
                  キャンセル
                </button>
                <button
                  type="button"
                  onClick={handleSaveQuickSlug}
                  disabled={savingSlug}
                  className="h-9 px-4 rounded-[3px] text-[13px] font-bold text-white bg-[var(--brand)] hover:bg-[var(--brand-dark)] disabled:opacity-60 cursor-pointer"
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
          className="fixed inset-0 z-50 bg-black/45 flex items-center justify-center p-4"
          role="dialog"
          aria-modal="true"
          aria-labelledby="delete-modal-title"
          onMouseDown={(e) => {
            if (e.target === e.currentTarget && !deleting) setConfirmDelete(null);
          }}
        >
          <div className="bg-white rounded-[3px] border border-[#9FB0A8] shadow-[0_8px_24px_rgba(0,0,0,0.16)] max-w-md w-full overflow-hidden">
            <div className="px-5 py-3 bg-[#C83232] text-white">
              <h2 id="delete-modal-title" className="text-[15px] font-bold">
                アンケート・決済ページの削除確認
              </h2>
            </div>
            <div className="p-5 space-y-4">
              <p className="text-[13px] text-[#444444] leading-relaxed">
                「{confirmDelete.title}」および受付データ（{confirmDelete.responseCount ?? 0}件）が完全に削除されます。この操作は取り消せません。
              </p>
              <div className="flex items-center justify-end gap-2 pt-3 border-t border-[#DCE3DF]">
                <button
                  type="button"
                  onClick={() => setConfirmDelete(null)}
                  className="h-9 px-4 rounded-[3px] text-[13px] font-semibold text-[#222222] bg-white border border-[#9FB0A8] hover:bg-[var(--brand-tint-soft)] cursor-pointer"
                >
                  キャンセル
                </button>
                <button
                  type="button"
                  onClick={handleDelete}
                  disabled={deleting}
                  className="h-9 px-4 rounded-[3px] text-[13px] font-bold text-white bg-[#C83232] hover:bg-[#A62828] disabled:opacity-60 cursor-pointer"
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
