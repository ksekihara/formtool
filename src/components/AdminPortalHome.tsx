import { useEffect, useMemo, useState } from 'react';
import {
  ArrowRight,
  CalendarDays,
  CreditCard,
  FilePlus2,
  FileText,
  FolderKanban,
  HardDrive,
  Mail,
  Presentation,
  QrCode,
  ReceiptText,
  Settings,
  Table2,
  UserCog,
} from 'lucide-react';
import { api } from '../lib/api';
import type {
  AuthStatus,
  CalendarEventItem,
  Survey,
} from '../types/survey';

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
  description: string;
  path: string;
  icon: typeof Mail;
  stat?: string;
}

export function AdminPortalHome({
  token,
  authStatus,
  onNavigate,
}: AdminPortalHomeProps) {
  const [surveys, setSurveys] = useState<Survey[]>([]);
  const [unreadMailCount, setUnreadMailCount] = useState<number | null>(null);
  const [mailConnected, setMailConnected] = useState<boolean>(false);
  const [events, setEvents] = useState<CalendarEventItem[]>([]);
  const [loading, setLoading] = useState(true);

  const todayYmd = useMemo(() => toYmd(new Date()), []);

  useEffect(() => {
    let active = true;
    Promise.all([
      api.listAdminSurveys(token).catch(() => ({ surveys: [] as Survey[] })),
      api.getMailAccount(token).catch(() => null),
      api
        .getMailMessages(token, 'inbox', { limit: 1 })
        .catch(() => null),
      api
        .getCalendarEvents(token)
        .catch(() => ({ events: [] as CalendarEventItem[], formDeadlines: [] })),
    ])
      .then(([surveyRes, mailAccountRes, mailMsgRes, calRes]) => {
        if (!active) return;
        setSurveys(surveyRes.surveys || []);
        setMailConnected(Boolean(mailAccountRes?.account?.imapConfigured));
        setUnreadMailCount(
          mailMsgRes ? mailMsgRes.counts.inboxUnread : null
        );
        setEvents(calRes.events || []);
      })
      .finally(() => {
        if (active) setLoading(false);
      });

    return () => {
      active = false;
    };
  }, [token]);

  const publishedCount = surveys.filter((s) => s.status === 'published').length;
  const totalResponses = surveys.reduce((sum, s) => sum + (s.responseCount ?? 0), 0);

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
      description: '受信・送信・検索・添付プレビュー・印刷',
      path: '/admin/mail',
      icon: Mail,
      stat:
        !loading && unreadMailCount !== null && unreadMailCount > 0
          ? `未読 ${unreadMailCount}件`
          : undefined,
    },
    {
      title: 'カレンダー',
      description: '月・週・日・一覧表示、ドラッグ作成・印刷',
      path: '/admin/calendar',
      icon: CalendarDays,
      stat:
        !loading && todayEvents.length > 0
          ? `本日 ${todayEvents.length}件`
          : undefined,
    },
    {
      title: 'ドキュメント',
      description: 'Web文書作成・書式編集・共有リンク・印刷',
      path: '/admin/docs',
      icon: FileText,
    },
    {
      title: 'スプレッドシート',
      description: '数式計算・CSV出力・共有リンク・印刷',
      path: '/admin/sheets',
      icon: Table2,
    },
    {
      title: 'スライド',
      description: 'プレゼン資料作成・全画面発表・PDF印刷',
      path: '/admin/slides',
      icon: Presentation,
    },
    {
      title: '請求書・領収書',
      description: 'インボイス制度・電子印鑑・一発変換・印刷',
      path: '/admin/invoices',
      icon: ReceiptText,
    },
    {
      title: 'ファイル管理・共有',
      description: 'フォルダ整理・パスワード／期限付き共有',
      path: '/admin/files',
      icon: HardDrive,
    },
    {
      title: 'フォーム・決済一覧',
      description: 'アンケートと決済ページの管理・集計レポート',
      path: '/admin/forms',
      icon: FolderKanban,
      stat: !loading ? `全 ${surveys.length}件` : undefined,
    },
    {
      title: '新規アンケート作成',
      description: '設問設計・条件分岐・自動通知フォーム作成',
      path: '/admin/new',
      icon: FilePlus2,
    },
    {
      title: '新規決済ページ作成',
      description: 'カード決済専用の請求・受付ページを作成',
      path: '/admin/new?mode=payment',
      icon: CreditCard,
    },
    {
      title: 'PDF・QRコード照合',
      description: '発行書類や電子印鑑の真贋確認',
      path: '/admin/verify',
      icon: QrCode,
    },
    {
      title: 'システム設定',
      description: '外観・決済・電子印鑑・SMTP・管理者設定',
      path: '/admin/settings',
      icon: Settings,
    },
    {
      title: 'マイアカウント',
      description: '表示名・プロフィール画像・パスキー管理',
      path: '/admin/settings?tab=profile',
      icon: UserCog,
    },
  ];

  const statusText = (status: Survey['status']) => {
    if (status === 'published') return '公開中';
    if (status === 'draft') return '下書き';
    return '受付終了';
  };

  return (
    <main className="max-w-6xl mx-auto px-4 sm:px-6 lg:px-8 py-5 sm:py-8 space-y-6 sm:space-y-8 bg-white">
      {/* Clean Header */}
      <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-2 pb-4 border-b border-[#DCE3DF]">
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
      </div>

      {/* Flat Hairline Live Summary Strip */}
      <section aria-label="概要" className="grid grid-cols-2 lg:grid-cols-4 border border-[#C4D0CA] rounded-[3px] bg-white overflow-hidden">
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
          onClick={() => onNavigate('/admin/forms')}
          className="p-4 text-left hover:bg-[#F5F8F6] transition-colors cursor-pointer border-r border-[#DCE3DF]"
        >
          <div className="text-[11.5px] font-semibold text-[#555555]">公開中フォーム</div>
          <div className="mt-1 text-[22px] sm:text-[24px] font-bold text-[var(--brand)] tabular-nums">
            {loading ? '—' : `${publishedCount}件`}
          </div>
        </button>

        <button
          type="button"
          onClick={() => onNavigate('/admin/forms')}
          className="p-4 text-left hover:bg-[#F5F8F6] transition-colors cursor-pointer"
        >
          <div className="text-[11.5px] font-semibold text-[#555555]">累計回答件数</div>
          <div className="mt-1 text-[22px] sm:text-[24px] font-bold text-[#111111] tabular-nums">
            {loading ? '—' : `${totalResponses}件`}
          </div>
        </button>
      </section>

      {/* Primary Comprehensive Menu Grid */}
      <section aria-label="機能一覧" className="space-y-3">
        <h2 className="text-[14px] font-bold text-[#222222]">業務機能</h2>
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
          {menuTiles.map((tile) => {
            const Icon = tile.icon;
            return (
              <button
                key={tile.path + tile.title}
                type="button"
                onClick={() => onNavigate(tile.path)}
                className="group min-h-[108px] p-4 rounded-[3px] border border-[#C4D0CA] hover:border-[var(--brand)] bg-white hover:bg-[#F7FAF8] text-left flex flex-col justify-between gap-3 cursor-pointer transition-colors"
              >
                <div className="flex items-start justify-between gap-2">
                  <div className="w-9 h-9 rounded-full bg-[var(--brand-tint)] text-[var(--brand)] flex items-center justify-center shrink-0">
                    <Icon className="w-[18px] h-[18px]" />
                  </div>
                  <ArrowRight className="w-4 h-4 text-[#9AA6A0] group-hover:text-[var(--brand)] transition-colors shrink-0 mt-1" />
                </div>
                <div className="space-y-1 min-w-0">
                  <div className="flex items-baseline justify-between gap-2">
                    <span className="text-[14px] font-bold text-[#111111] truncate">
                      {tile.title}
                    </span>
                    {tile.stat && (
                      <span className="text-[11px] font-semibold text-[var(--brand)] tabular-nums shrink-0">
                        {tile.stat}
                      </span>
                    )}
                  </div>
                  <p className="text-[12px] text-[#555555] leading-snug line-clamp-2">
                    {tile.description}
                  </p>
                </div>
              </button>
            );
          })}
        </div>
      </section>

      {/* Live Preview Split: Upcoming Schedule & Recent Forms */}
      <section className="grid grid-cols-1 lg:grid-cols-2 gap-6">
        <div className="space-y-2.5">
          <div className="flex items-center justify-between pb-2 border-b border-[#DCE3DF]">
            <h2 className="text-[14px] font-bold text-[#222222]">直近の予定</h2>
            <button
              type="button"
              onClick={() => onNavigate('/admin/calendar')}
              className="text-[12px] font-semibold text-[var(--brand)] hover:underline cursor-pointer"
            >
              カレンダーを開く
            </button>
          </div>
          {upcomingEvents.length === 0 ? (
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
          )}
        </div>

        <div className="space-y-2.5">
          <div className="flex items-center justify-between pb-2 border-b border-[#DCE3DF]">
            <h2 className="text-[14px] font-bold text-[#222222]">最近のフォーム・決済</h2>
            <button
              type="button"
              onClick={() => onNavigate('/admin/forms')}
              className="text-[12px] font-semibold text-[var(--brand)] hover:underline cursor-pointer"
            >
              一覧を見る
            </button>
          </div>
          {recentSurveys.length === 0 ? (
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
          )}
        </div>
      </section>
    </main>
  );
}
