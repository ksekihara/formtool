import { useEffect, useMemo, useState } from 'react';
import {
  ArrowRight,
  BookOpen,
  CalendarDays,
  CheckSquare,
  ChevronDown,
  ChevronRight,
  Copy,
  ExternalLink,
  FileText,
  FolderKanban,
  HardDrive,
  LayoutGrid,
  List,
  Mail,
  NotebookPen,
  Printer,
  QrCode,
  ReceiptText,
  Settings,
  UserCog,
  Users,
} from 'lucide-react';
import { api } from '../lib/api';
import { useUiPreferences } from '../lib/uiPreferences';
import { workspaceApi } from '../lib/workspaceApi';
import type {
  AuthStatus,
  CalendarEventItem,
  Survey,
} from '../types/survey';
import { useContextMenu } from './AppContextMenu';
import { openPrintDialog } from './PrintDialog';

interface AdminPortalHomeProps {
  token: string | null;
  authStatus: AuthStatus | null;
  onNavigate: (path: string) => void;
}

const WEEKDAYS_JA = ['日', '月', '火', '水', '木', '金', '土'];

function formatTodayHeader(): string {
  const now = new Date();
  return `${now.getFullYear()}年${now.getMonth() + 1}月${now.getDate()}日（${WEEKDAYS_JA[now.getDay()]}）`;
}

function toYmd(date: Date): string {
  const p = (n: number) => String(n).padStart(2, '0');
  return `${date.getFullYear()}-${p(date.getMonth() + 1)}-${p(date.getDate())}`;
}

function formatShortTime(iso: string): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '';
  const p = (n: number) => String(n).padStart(2, '0');
  return `${p(d.getHours())}:${p(d.getMinutes())}`;
}

function formatMonthDay(iso: string): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '';
  return `${d.getMonth() + 1}/${d.getDate()}`;
}

interface MenuTile {
  title: string;
  path: string;
  icon: typeof Mail;
  stat?: string;
}

export function AdminPortalHome({
  token,
  authStatus,
  onNavigate,
}: AdminPortalHomeProps) {
  const [prefs, updatePrefs] = useUiPreferences();
  const { openMenu } = useContextMenu();

  const [surveys, setSurveys] = useState<Survey[]>([]);
  const [unreadMailCount, setUnreadMailCount] = useState<number | null>(null);
  const [mailConnected, setMailConnected] = useState<boolean>(false);
  const [events, setEvents] = useState<CalendarEventItem[]>([]);
  const [activeTaskCount, setActiveTaskCount] = useState<number | null>(null);
  const [loading, setLoading] = useState(true);

  const viewMode = prefs.portalViewMode;
  const sections = prefs.portalSections;

  const toggleSection = (key: keyof typeof sections) => {
    updatePrefs((prev) => ({
      portalSections: {
        ...prev.portalSections,
        [key]: !prev.portalSections[key],
      },
    }));
  };

  const todayYmd = useMemo(() => toYmd(new Date()), []);

  useEffect(() => {
    let active = true;
    Promise.all([
      api.listAdminSurveys(token).catch(() => ({ surveys: [] as Survey[] })),
      api.getMailAccount(token).catch(() => null),
      api.getMailMessages(token, 'inbox', { limit: 1 }).catch(() => null),
      api
        .getCalendarEvents(token)
        .catch(() => ({ events: [] as CalendarEventItem[], formDeadlines: [] })),
      workspaceApi.listTasks(token).catch(() => ({ tasks: [] })),
    ])
      .then(([surveyRes, mailAccountRes, mailMsgRes, calRes, taskRes]) => {
        if (!active) return;
        setSurveys(surveyRes.surveys || []);
        setMailConnected(Boolean(mailAccountRes?.account?.imapConfigured));
        setUnreadMailCount(mailMsgRes ? mailMsgRes.counts.inboxUnread : null);
        setEvents(calRes.events || []);
        setActiveTaskCount(
          (taskRes.tasks || []).filter((t) => t.status !== 'done').length
        );
      })
      .finally(() => {
        if (active) setLoading(false);
      });

    return () => {
      active = false;
    };
  }, [token]);

  const publishedCount = surveys.filter((s) => s.status === 'published').length;

  const todayEvents = useMemo(() => {
    return events.filter((ev) => {
      const s = ev.startAt.slice(0, 10);
      const e = (ev.endAt || ev.startAt).slice(0, 10);
      return todayYmd >= s && todayYmd <= e;
    });
  }, [events, todayYmd]);

  const upcomingEvents = useMemo(() => {
    return [...events]
      .filter((ev) => (ev.endAt || ev.startAt).slice(0, 10) >= todayYmd)
      .sort((a, b) => a.startAt.localeCompare(b.startAt))
      .slice(0, 4);
  }, [events, todayYmd]);

  const recentSurveys = useMemo(() => {
    return [...surveys]
      .sort((a, b) => (b.updatedAt || '').localeCompare(a.updatedAt || ''))
      .slice(0, 4);
  }, [surveys]);

  const operatorName = authStatus?.displayName || authStatus?.userEmail || '';

  const menuTiles: MenuTile[] = [
    {
      title: 'メール',
      path: '/admin/mail',
      icon: Mail,
      stat:
        !loading && unreadMailCount !== null && unreadMailCount > 0
          ? `未読 ${unreadMailCount}`
          : undefined,
    },
    {
      title: 'カレンダー',
      path: '/admin/calendar',
      icon: CalendarDays,
      stat: !loading && todayEvents.length > 0 ? `本日 ${todayEvents.length}` : undefined,
    },
    {
      title: 'タスク管理',
      path: '/admin/tasks',
      icon: CheckSquare,
      stat:
        !loading && activeTaskCount !== null && activeTaskCount > 0
          ? `残 ${activeTaskCount}`
          : undefined,
    },
    {
      title: 'ページ',
      path: '/admin/pages',
      icon: NotebookPen,
    },
    {
      title: '社内WIKI',
      path: '/admin/wiki',
      icon: BookOpen,
    },
    {
      title: '人事プロフィール',
      path: '/admin/hr',
      icon: Users,
    },
    {
      title: '請求書・領収書',
      path: '/admin/invoices',
      icon: ReceiptText,
    },
    {
      title: 'PDF共有',
      path: '/admin/pdfs',
      icon: FileText,
    },
    {
      title: 'ファイル管理・共有',
      path: '/admin/files',
      icon: HardDrive,
    },
    {
      title: 'アンケート・決済',
      path: '/admin/forms',
      icon: FolderKanban,
      stat: !loading ? `${surveys.length}件` : undefined,
    },
    {
      title: 'PDF・QRコード照合',
      path: '/admin/verify',
      icon: QrCode,
    },
    {
      title: 'システム設定',
      path: '/admin/settings',
      icon: Settings,
    },
    {
      title: 'マイアカウント',
      path: '/admin/settings?tab=profile',
      icon: UserCog,
    },
  ];

  const statusText = (status: Survey['status']) => {
    if (status === 'published') return '公開中';
    if (status === 'draft') return '下書き';
    return '受付終了';
  };

  const handleTileContextMenu = (e: React.MouseEvent, tile: MenuTile) => {
    const fullUrl = `${window.location.origin}${tile.path}`;
    openMenu(
      e,
      [
        {
          label: `「${tile.title}」を開く`,
          icon: ExternalLink,
          onClick: () => onNavigate(tile.path),
        },
        {
          label: 'URLをコピー',
          icon: Copy,
          onClick: () => {
            void navigator.clipboard?.writeText(fullUrl).catch(() => undefined);
          },
        },
        { divider: true },
        {
          label: viewMode === 'tile' ? 'バー表示に切替' : 'タイル表示に切替',
          icon: viewMode === 'tile' ? List : LayoutGrid,
          onClick: () =>
            updatePrefs(() => ({
              portalViewMode: viewMode === 'tile' ? 'bar' : 'tile',
            })),
        },
        {
          label: '印刷メニューを開く…',
          icon: Printer,
          onClick: () => openPrintDialog({ kind: 'generic' }),
        },
      ],
      tile.title
    );
  };

  return (
    <main className="max-w-6xl mx-auto px-4 sm:px-6 lg:px-8 py-5 sm:py-8 space-y-6 bg-white">
      {/* Header */}
      <div className="flex flex-wrap items-end justify-between gap-3 pb-4 border-b border-[#DCE3DF]">
        <div className="space-y-1">
          <h1 className="text-[22px] sm:text-[26px] font-bold text-[#111111] tracking-tight">
            総合メニュー
          </h1>
          <p className="text-[12.5px] sm:text-[13px] text-[#555555]">
            <span>{formatTodayHeader()}</span>
            {operatorName && (
              <>
                <span className="mx-2 text-[#B8C4BE]" aria-hidden="true">·</span>
                <span>{operatorName} 様</span>
              </>
            )}
          </p>
        </div>

        {/* Persisted Tile / Bar View Toggle */}
        <div className="inline-flex border border-[#C4D0CA] rounded-[3px] overflow-hidden bg-white shrink-0">
          <button
            type="button"
            onClick={() => updatePrefs(() => ({ portalViewMode: 'tile' }))}
            aria-pressed={viewMode === 'tile'}
            className={`h-9 sm:h-8 px-3 text-[12px] font-bold inline-flex items-center gap-1.5 cursor-pointer transition-colors whitespace-nowrap ${
              viewMode === 'tile'
                ? 'bg-[var(--brand)] text-white'
                : 'bg-white text-[#333333] hover:bg-[#F2F6F4]'
            }`}
          >
            <LayoutGrid className="w-3.5 h-3.5" />
            タイル
          </button>
          <button
            type="button"
            onClick={() => updatePrefs(() => ({ portalViewMode: 'bar' }))}
            aria-pressed={viewMode === 'bar'}
            className={`h-9 sm:h-8 px-3 text-[12px] font-bold inline-flex items-center gap-1.5 border-l border-[#C4D0CA] cursor-pointer transition-colors whitespace-nowrap ${
              viewMode === 'bar'
                ? 'bg-[var(--brand)] text-white'
                : 'bg-white text-[#333333] hover:bg-[#F2F6F4]'
            }`}
          >
            <List className="w-3.5 h-3.5" />
            バー
          </button>
        </div>
      </div>

      {/* Collapsible Live Summary Strip */}
      <section aria-label="概要" className="space-y-2">
        <button
          type="button"
          onClick={() => toggleSection('summary')}
          className="inline-flex items-center gap-1.5 text-[13px] font-bold text-[#444444] hover:text-[var(--brand)] cursor-pointer"
        >
          {sections.summary ? (
            <ChevronDown className="w-4 h-4" />
          ) : (
            <ChevronRight className="w-4 h-4" />
          )}
          <span>概要</span>
        </button>

        {sections.summary && (
          <div className="grid grid-cols-2 lg:grid-cols-4 border border-[#C4D0CA] rounded-[3px] bg-white overflow-hidden">
            <button
              type="button"
              onClick={() => onNavigate('/admin/mail')}
              className="p-4 text-left hover:bg-[#F5F8F6] transition-colors cursor-pointer border-b lg:border-b-0 border-r border-[#DCE3DF]"
            >
              <div className="text-[11.5px] font-semibold text-[#555555]">未読メール</div>
              <div className="mt-1 text-[22px] sm:text-[24px] font-bold text-[#111111] tabular-nums">
                {loading
                  ? '—'
                  : !mailConnected && (unreadMailCount === null || unreadMailCount === 0)
                    ? '未接続'
                    : `${unreadMailCount ?? 0}件`}
              </div>
            </button>

            <button
              type="button"
              onClick={() => onNavigate('/admin/calendar')}
              className="p-4 text-left hover:bg-[#F5F8F6] transition-colors cursor-pointer border-b lg:border-b-0 lg:border-r border-[#DCE3DF]"
            >
              <div className="text-[11.5px] font-semibold text-[#555555]">本日の予定</div>
              <div className="mt-1 text-[22px] sm:text-[24px] font-bold text-[#111111] tabular-nums">
                {loading ? '—' : `${todayEvents.length}件`}
              </div>
            </button>

            <button
              type="button"
              onClick={() => onNavigate('/admin/tasks')}
              className="p-4 text-left hover:bg-[#F5F8F6] transition-colors cursor-pointer border-r border-[#DCE3DF]"
            >
              <div className="text-[11.5px] font-semibold text-[#555555]">未完了タスク</div>
              <div className="mt-1 text-[22px] sm:text-[24px] font-bold text-[var(--brand)] tabular-nums">
                {loading ? '—' : `${activeTaskCount ?? 0}件`}
              </div>
            </button>

            <button
              type="button"
              onClick={() => onNavigate('/admin/forms')}
              className="p-4 text-left hover:bg-[#F5F8F6] transition-colors cursor-pointer"
            >
              <div className="text-[11.5px] font-semibold text-[#555555]">公開中フォーム</div>
              <div className="mt-1 text-[22px] sm:text-[24px] font-bold text-[#111111] tabular-nums">
                {loading ? '—' : `${publishedCount}件`}
              </div>
            </button>
          </div>
        )}
      </section>

      {/* Clean Business Menu (Tile or Bar, NO descriptions) */}
      <section aria-label="機能一覧" className="space-y-2.5">
        <button
          type="button"
          onClick={() => toggleSection('modules')}
          className="inline-flex items-center gap-1.5 text-[14px] font-bold text-[#222222] hover:text-[var(--brand)] cursor-pointer"
        >
          {sections.modules ? (
            <ChevronDown className="w-4 h-4" />
          ) : (
            <ChevronRight className="w-4 h-4" />
          )}
          <span>業務機能</span>
        </button>

        {sections.modules &&
          (viewMode === 'bar' ? (
            <div className="border border-[#C4D0CA] rounded-[3px] divide-y divide-[#DCE3DF] bg-white overflow-hidden anim-collapse-enter">
              {menuTiles.map((tile) => {
                const Icon = tile.icon;
                return (
                  <button
                    key={tile.path + tile.title}
                    type="button"
                    onClick={() => onNavigate(tile.path)}
                    onContextMenu={(e) => handleTileContextMenu(e, tile)}
                    className="group w-full px-4 py-3.5 sm:py-3 flex items-center justify-between gap-3 text-left hover:bg-[#F7FAF8] cursor-pointer"
                  >
                    <div className="flex items-center gap-3 min-w-0">
                      <div className="w-9 h-9 sm:w-8 sm:h-8 rounded-full bg-[var(--brand-tint)] text-[var(--brand)] flex items-center justify-center shrink-0 transition-transform duration-150 group-hover:scale-105">
                        <Icon className="w-4 h-4" />
                      </div>
                      <span className="text-[14px] font-bold text-[#111111] truncate">
                        {tile.title}
                      </span>
                    </div>
                    <div className="flex items-center gap-3 shrink-0">
                      {tile.stat && (
                        <span className="text-[11.5px] font-semibold text-[var(--brand)] tabular-nums">
                          {tile.stat}
                        </span>
                      )}
                      <ArrowRight className="w-4 h-4 text-[#9AA6A0] group-hover:text-[var(--brand)] transition-transform duration-150 group-hover:translate-x-0.5" />
                    </div>
                  </button>
                );
              })}
            </div>
          ) : (
            <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-4 gap-2.5 sm:gap-3 anim-collapse-enter">
              {menuTiles.map((tile) => {
                const Icon = tile.icon;
                return (
                  <button
                    key={tile.path + tile.title}
                    type="button"
                    onClick={() => onNavigate(tile.path)}
                    onContextMenu={(e) => handleTileContextMenu(e, tile)}
                    className="group p-3.5 sm:p-4 rounded-[3px] border border-[#C4D0CA] hover:border-[var(--brand)] bg-white hover:bg-[#F7FAF8] hover:shadow-[0_4px_14px_rgba(0,0,0,0.06)] hover:-translate-y-0.5 text-left flex flex-col justify-between gap-2.5 sm:gap-3 cursor-pointer"
                  >
                    <div className="flex items-center justify-between gap-2">
                      <div className="w-9 h-9 rounded-full bg-[var(--brand-tint)] text-[var(--brand)] flex items-center justify-center shrink-0 transition-transform duration-150 group-hover:scale-105">
                        <Icon className="w-[18px] h-[18px]" />
                      </div>
                      <ArrowRight className="w-4 h-4 text-[#9AA6A0] group-hover:text-[var(--brand)] transition-transform duration-150 group-hover:translate-x-0.5 shrink-0" />
                    </div>
                    <div className="flex items-baseline justify-between gap-1.5 sm:gap-2 min-w-0">
                      <span className="text-[13px] sm:text-[14px] font-bold text-[#111111] truncate">
                        {tile.title}
                      </span>
                      {tile.stat && (
                        <span className="text-[10.5px] sm:text-[11px] font-semibold text-[var(--brand)] tabular-nums shrink-0">
                          {tile.stat}
                        </span>
                      )}
                    </div>
                  </button>
                );
              })}
            </div>
          ))}
      </section>

      {/* Collapsible Live Preview Split */}
      <section className="grid grid-cols-1 lg:grid-cols-2 gap-6">
        <div className="space-y-2.5">
          <div className="flex items-center justify-between pb-2 border-b border-[#DCE3DF]">
            <button
              type="button"
              onClick={() => toggleSection('upcoming')}
              className="inline-flex items-center gap-1.5 text-[14px] font-bold text-[#222222] hover:text-[var(--brand)] cursor-pointer"
            >
              {sections.upcoming ? (
                <ChevronDown className="w-4 h-4" />
              ) : (
                <ChevronRight className="w-4 h-4" />
              )}
              <span>直近の予定</span>
            </button>
            <button
              type="button"
              onClick={() => onNavigate('/admin/calendar')}
              className="text-[12px] font-semibold text-[var(--brand)] hover:underline cursor-pointer"
            >
              カレンダーを開く
            </button>
          </div>
          {sections.upcoming &&
            (upcomingEvents.length === 0 ? (
              <div className="py-6 text-[12.5px] text-[#666666]">
                直近2週間の予定は登録されていません。
              </div>
            ) : (
              <ul className="divide-y divide-[#E7ECE9]">
                {upcomingEvents.map((ev) => (
                  <li key={ev.id}>
                    <button
                      type="button"
                      onClick={() => onNavigate('/admin/calendar')}
                      className="w-full py-2.5 px-1.5 text-left hover:bg-[#F7FAF8] flex items-center justify-between gap-3 cursor-pointer transition-colors"
                    >
                      <div className="flex items-center gap-2.5 min-w-0">
                        <span
                          className="w-2.5 h-2.5 rounded-full shrink-0"
                          style={{ backgroundColor: ev.color || 'var(--brand)' }}
                          aria-hidden="true"
                        />
                        <span className="text-[13px] font-semibold text-[#111111] truncate">
                          {ev.title}
                        </span>
                      </div>
                      <span className="text-[11.5px] text-[#555555] tabular-nums whitespace-nowrap shrink-0">
                        {formatMonthDay(ev.startAt)}
                        {ev.allDay ? ' · 終日' : ` · ${formatShortTime(ev.startAt)}`}
                      </span>
                    </button>
                  </li>
                ))}
              </ul>
            ))}
        </div>

        <div className="space-y-2.5">
          <div className="flex items-center justify-between pb-2 border-b border-[#DCE3DF]">
            <button
              type="button"
              onClick={() => toggleSection('recent')}
              className="inline-flex items-center gap-1.5 text-[14px] font-bold text-[#222222] hover:text-[var(--brand)] cursor-pointer"
            >
              {sections.recent ? (
                <ChevronDown className="w-4 h-4" />
              ) : (
                <ChevronRight className="w-4 h-4" />
              )}
              <span>最近のフォーム・決済</span>
            </button>
            <button
              type="button"
              onClick={() => onNavigate('/admin/forms')}
              className="text-[12px] font-semibold text-[var(--brand)] hover:underline cursor-pointer"
            >
              一覧を見る
            </button>
          </div>
          {sections.recent &&
            (recentSurveys.length === 0 ? (
              <div className="py-6 text-[12.5px] text-[#666666]">
                まだフォームは作成されていません。
              </div>
            ) : (
              <ul className="divide-y divide-[#E7ECE9]">
                {recentSurveys.map((s) => (
                  <li key={s.id}>
                    <button
                      type="button"
                      onClick={() => onNavigate(`/admin/surveys/${s.id}/results`)}
                      onContextMenu={(e) =>
                        openMenu(
                          e,
                          [
                            {
                              label: '集計を見る',
                              onClick: () => onNavigate(`/admin/surveys/${s.id}/results`),
                            },
                            {
                              label: '編集',
                              onClick: () => onNavigate(`/admin/surveys/${s.id}/edit`),
                            },
                            {
                              label: '公開URLをコピー',
                              icon: Copy,
                              onClick: () => {
                                void navigator.clipboard
                                  ?.writeText(`${window.location.origin}/s/${s.publishedSlug || s.slug}`)
                                  .catch(() => undefined);
                              },
                            },
                          ],
                          s.title
                        )
                      }
                      className="w-full py-2.5 px-1.5 text-left hover:bg-[#F7FAF8] flex items-center justify-between gap-3 cursor-pointer transition-colors"
                    >
                      <span className="text-[13px] font-semibold text-[#111111] truncate min-w-0">
                        {s.title}
                      </span>
                      <span className="text-[11.5px] text-[#555555] tabular-nums whitespace-nowrap shrink-0">
                        <span>{statusText(s.status)}</span>
                        <span className="mx-1.5 text-[#B8C4BE]" aria-hidden="true">·</span>
                        <span>{s.responseCount ?? 0}件</span>
                      </span>
                    </button>
                  </li>
                ))}
              </ul>
            ))}
        </div>
      </section>
    </main>
  );
}
