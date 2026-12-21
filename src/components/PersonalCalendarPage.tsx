import { useCallback, useEffect, useMemo, useState, type FormEvent } from 'react';
import {
  Calendar as CalendarIcon,
  ChevronLeft,
  ChevronRight,
  Download,
  List,
  MapPin,
  Plus,
  Trash2,
  X,
} from 'lucide-react';
import { api } from '../lib/api';
import type { CalendarEventItem, CalendarFormDeadline } from '../types/survey';

interface PersonalCalendarPageProps {
  token: string | null;
  onNavigate: (path: string) => void;
}

type CalendarViewMode = 'month' | 'week' | 'list';

const WEEKDAYS_JA = ['日', '月', '火', '水', '木', '金', '土'];

const EVENT_COLORS: Array<{ hex: string; label: string }> = [
  { hex: '#004B34', label: '濃緑' },
  { hex: '#003366', label: '濃紺' },
  { hex: '#1B4965', label: '藍鉄' },
  { hex: '#7A1F2B', label: '臙脂' },
  { hex: '#3F2A56', label: '深紫' },
  { hex: '#2F3A40', label: '墨グレー' },
  { hex: '#B45309', label: '琥珀' },
];

function pad2(n: number): string {
  return String(n).padStart(2, '0');
}

function toYmd(date: Date): string {
  return `${date.getFullYear()}-${pad2(date.getMonth() + 1)}-${pad2(date.getDate())}`;
}

function toLocalDateTimeInput(iso: string): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '';
  return `${toYmd(d)}T${pad2(d.getHours())}:${pad2(d.getMinutes())}`;
}

function formatTimeHm(iso: string): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '';
  return `${pad2(d.getHours())}:${pad2(d.getMinutes())}`;
}

function getEventDaySpan(ev: CalendarEventItem): { startYmd: string; endYmd: string } {
  if (ev.allDay) {
    return { startYmd: ev.startAt.slice(0, 10), endYmd: ev.endAt.slice(0, 10) };
  }
  const s = new Date(ev.startAt);
  const e = new Date(ev.endAt);
  if (Number.isNaN(s.getTime()) || Number.isNaN(e.getTime())) {
    return { startYmd: ev.startAt.slice(0, 10), endYmd: ev.endAt.slice(0, 10) };
  }
  return { startYmd: toYmd(s), endYmd: toYmd(e) };
}

function startOfWeek(date: Date): Date {
  const d = new Date(date.getFullYear(), date.getMonth(), date.getDate());
  d.setDate(d.getDate() - d.getDay());
  return d;
}

export function PersonalCalendarPage({ token, onNavigate }: PersonalCalendarPageProps) {
  const todayYmd = useMemo(() => toYmd(new Date()), []);
  const [viewMode, setViewMode] = useState<CalendarViewMode>('month');
  const [cursorDate, setCursorDate] = useState<Date>(() => new Date());
  const [events, setEvents] = useState<CalendarEventItem[]>([]);
  const [deadlines, setDeadlines] = useState<CalendarFormDeadline[]>([]);
  const [showDeadlines, setShowDeadlines] = useState(true);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  // Event modal state
  const [modalOpen, setModalOpen] = useState(false);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [formTitle, setFormTitle] = useState('');
  const [formAllDay, setFormAllDay] = useState(false);
  const [formStartDate, setFormStartDate] = useState(todayYmd);
  const [formEndDate, setFormEndDate] = useState(todayYmd);
  const [formStartTime, setFormStartTime] = useState('09:00');
  const [formEndTime, setFormEndTime] = useState('10:00');
  const [formLocation, setFormLocation] = useState('');
  const [formDescription, setFormDescription] = useState('');
  const [formColor, setFormColor] = useState('#004B34');
  const [formSourceMailId, setFormSourceMailId] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [modalError, setModalError] = useState<string | null>(null);

  // Delete confirmation modal
  const [deleteTarget, setDeleteTarget] = useState<CalendarEventItem | null>(null);
  const [deleting, setDeleting] = useState(false);

  const loadData = useCallback(async () => {
    const res = await api.getCalendarEvents(token);
    setEvents(res.events);
    setDeadlines(res.formDeadlines);
  }, [token]);

  useEffect(() => {
    let active = true;
    setLoading(true);
    loadData()
      .catch((err) => {
        if (!active) return;
        setError(err instanceof Error ? err.message : 'カレンダー情報の取得に失敗しました。');
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, [loadData]);

  // Check if navigated here from PersonalMailPage "予定に追加"
  useEffect(() => {
    try {
      const raw = window.sessionStorage.getItem('kikuform_calendar_prefill');
      if (!raw) return;
      window.sessionStorage.removeItem('kikuform_calendar_prefill');
      const parsed = JSON.parse(raw) as {
        title?: string;
        description?: string;
        startAt?: string;
        endAt?: string;
        sourceMailId?: string;
      };
      const startLocal = parsed.startAt ? toLocalDateTimeInput(parsed.startAt) : '';
      const endLocal = parsed.endAt ? toLocalDateTimeInput(parsed.endAt) : '';
      setEditingId(null);
      setFormTitle((parsed.title || '').slice(0, 120));
      setFormDescription((parsed.description || '').slice(0, 4000));
      setFormLocation('');
      setFormAllDay(false);
      setFormStartDate(startLocal ? startLocal.slice(0, 10) : todayYmd);
      setFormEndDate(endLocal ? endLocal.slice(0, 10) : todayYmd);
      setFormStartTime(startLocal ? startLocal.slice(11, 16) : '09:00');
      setFormEndTime(endLocal ? endLocal.slice(11, 16) : '10:00');
      setFormColor('#004B34');
      setFormSourceMailId(parsed.sourceMailId || null);
      setModalError(null);
      setModalOpen(true);
    } catch {
      // ignore invalid prefill
    }
  }, [todayYmd]);

  const openNewEventModal = (dateYmd: string) => {
    setEditingId(null);
    setFormTitle('');
    setFormAllDay(false);
    setFormStartDate(dateYmd);
    setFormEndDate(dateYmd);
    setFormStartTime('09:00');
    setFormEndTime('10:00');
    setFormLocation('');
    setFormDescription('');
    setFormColor('#004B34');
    setFormSourceMailId(null);
    setModalError(null);
    setModalOpen(true);
  };

  const openEditEventModal = (ev: CalendarEventItem) => {
    setEditingId(ev.id);
    setFormTitle(ev.title);
    setFormAllDay(ev.allDay);
    if (ev.allDay) {
      setFormStartDate(ev.startAt.slice(0, 10));
      setFormEndDate(ev.endAt.slice(0, 10));
      setFormStartTime('09:00');
      setFormEndTime('10:00');
    } else {
      const s = toLocalDateTimeInput(ev.startAt);
      const e = toLocalDateTimeInput(ev.endAt);
      setFormStartDate(s ? s.slice(0, 10) : todayYmd);
      setFormStartTime(s ? s.slice(11, 16) : '09:00');
      setFormEndDate(e ? e.slice(0, 10) : todayYmd);
      setFormEndTime(e ? e.slice(11, 16) : '10:00');
    }
    setFormLocation(ev.location || '');
    setFormDescription(ev.description || '');
    setFormColor(ev.color || '#004B34');
    setFormSourceMailId(ev.sourceMailId || null);
    setModalError(null);
    setModalOpen(true);
  };

  const handleSaveEvent = async (e: FormEvent) => {
    e.preventDefault();
    setModalError(null);
    const trimmedTitle = formTitle.trim();
    if (!trimmedTitle) {
      setModalError('予定のタイトルを入力してください。');
      return;
    }

    const startAt = formAllDay
      ? formStartDate
      : new Date(`${formStartDate}T${formStartTime || '00:00'}:00`).toISOString();
    const endAt = formAllDay
      ? formEndDate || formStartDate
      : new Date(`${formEndDate || formStartDate}T${formEndTime || '23:59'}:00`).toISOString();

    setSaving(true);
    try {
      const payload = {
        title: trimmedTitle,
        description: formDescription.trim(),
        location: formLocation.trim(),
        startAt,
        endAt,
        allDay: formAllDay,
        color: formColor,
        sourceMailId: formSourceMailId,
      };
      if (editingId) {
        await api.updateCalendarEvent(token, editingId, payload);
        setNotice('予定を更新しました。');
      } else {
        await api.createCalendarEvent(token, payload);
        setNotice('予定を追加しました。');
      }
      setModalOpen(false);
      await loadData();
    } catch (err) {
      setModalError(err instanceof Error ? err.message : '予定の保存に失敗しました。');
    } finally {
      setSaving(false);
    }
  };

  const handleConfirmDelete = async () => {
    if (!deleteTarget) return;
    setDeleting(true);
    try {
      await api.deleteCalendarEvent(token, deleteTarget.id);
      setDeleteTarget(null);
      setModalOpen(false);
      setNotice('予定を削除しました。');
      await loadData();
    } catch (err) {
      setError(err instanceof Error ? err.message : '予定の削除に失敗しました。');
    } finally {
      setDeleting(false);
    }
  };

  const handlePrev = () => {
    setCursorDate((prev) => {
      const next = new Date(prev);
      if (viewMode === 'week') next.setDate(next.getDate() - 7);
      else next.setMonth(next.getMonth() - 1);
      return next;
    });
  };

  const handleNext = () => {
    setCursorDate((prev) => {
      const next = new Date(prev);
      if (viewMode === 'week') next.setDate(next.getDate() + 7);
      else next.setMonth(next.getMonth() + 1);
      return next;
    });
  };

  const monthCells = useMemo(() => {
    const first = new Date(cursorDate.getFullYear(), cursorDate.getMonth(), 1);
    const gridStart = startOfWeek(first);
    const cells: Array<{ date: Date; ymd: string; inMonth: boolean }> = [];
    for (let i = 0; i < 42; i++) {
      const d = new Date(gridStart);
      d.setDate(gridStart.getDate() + i);
      cells.push({
        date: d,
        ymd: toYmd(d),
        inMonth: d.getMonth() === cursorDate.getMonth(),
      });
    }
    return cells;
  }, [cursorDate]);

  const weekDays = useMemo(() => {
    const start = startOfWeek(cursorDate);
    const list: Array<{ date: Date; ymd: string }> = [];
    for (let i = 0; i < 7; i++) {
      const d = new Date(start);
      d.setDate(start.getDate() + i);
      list.push({ date: d, ymd: toYmd(d) });
    }
    return list;
  }, [cursorDate]);

  const getEventsForDay = (ymd: string) =>
    events.filter((ev) => {
      const { startYmd, endYmd } = getEventDaySpan(ev);
      return ymd >= startYmd && ymd <= endYmd;
    });

  const getDeadlinesForDay = (ymd: string) => {
    if (!showDeadlines) return [];
    return deadlines.filter((dl) => {
      const d = new Date(dl.closesAt);
      if (Number.isNaN(d.getTime())) return false;
      return toYmd(d) === ymd;
    });
  };

  const headingText =
    viewMode === 'week'
      ? `${weekDays[0].date.getFullYear()}年${weekDays[0].date.getMonth() + 1}月${weekDays[0].date.getDate()}日 〜 ${weekDays[6].date.getMonth() + 1}月${weekDays[6].date.getDate()}日`
      : `${cursorDate.getFullYear()}年${cursorDate.getMonth() + 1}月`;

  return (
    <main className="max-w-6xl mx-auto px-4 sm:px-6 lg:px-8 py-5 sm:py-6 bg-white space-y-5">
      {/* Header */}
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3 pb-4 border-b border-[#C4D0CA]">
        <div className="min-w-0">
          <h1 className="text-[20px] sm:text-[22px] font-bold text-[#222222] tracking-tight border-l-4 border-[var(--brand)] pl-3">
            カレンダー
          </h1>
          <p className="mt-1 pl-3 text-[12px] text-[#222222]">
            個人のスケジュール管理およびフォーム受付期限の確認ができます。
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2 shrink-0">
          <button
            type="button"
            onClick={() => openNewEventModal(todayYmd)}
            className="h-9 px-3.5 rounded-[3px] bg-[var(--brand)] hover:bg-[var(--brand-dark)] text-white text-[12px] font-bold inline-flex items-center gap-1.5 cursor-pointer whitespace-nowrap"
          >
            <Plus className="w-3.5 h-3.5 shrink-0" />
            <span>予定を追加</span>
          </button>
          <button
            type="button"
            onClick={() => {
              api.downloadCalendarIcs(token).catch((err) => {
                setError(err instanceof Error ? err.message : '書き出しに失敗しました。');
              });
            }}
            className="h-9 px-3.5 rounded-[3px] border border-[#9FB0A8] bg-white hover:bg-[var(--brand-tint-soft)] text-[12px] font-bold text-[#222222] inline-flex items-center gap-1.5 cursor-pointer whitespace-nowrap"
          >
            <Download className="w-3.5 h-3.5 shrink-0" />
            <span>.ics書き出し</span>
          </button>
        </div>
      </div>

      {error && (
        <div
          role="alert"
          className="px-3.5 py-2.5 rounded-[3px] border border-[#C83232] bg-white text-[13px] font-bold text-[#B02020] flex items-center justify-between gap-3"
        >
          <span>{error}</span>
          <button
            type="button"
            onClick={() => setError(null)}
            className="text-[#B02020] cursor-pointer px-1"
            aria-label="閉じる"
          >
            ×
          </button>
        </div>
      )}

      {notice && (
        <div
          role="status"
          className="px-3.5 py-2.5 rounded-[3px] border border-[var(--brand)] bg-[var(--brand-tint)] text-[13px] font-bold text-[var(--brand)] flex items-center justify-between gap-3"
        >
          <span>{notice}</span>
          <button
            type="button"
            onClick={() => setNotice(null)}
            className="text-[var(--brand)] cursor-pointer px-1"
            aria-label="閉じる"
          >
            ×
          </button>
        </div>
      )}

      {/* Toolbar */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={() => setCursorDate(new Date())}
            className="h-9 px-3 rounded-[3px] border border-[#9FB0A8] bg-white hover:bg-[#F5F6F6] text-[12px] font-bold text-[#222222] cursor-pointer"
          >
            今日
          </button>
          <div className="inline-flex border border-[#9FB0A8] rounded-[3px] overflow-hidden bg-white">
            <button
              type="button"
              onClick={handlePrev}
              aria-label="前へ"
              className="h-9 w-9 inline-flex items-center justify-center hover:bg-[#F5F6F6] text-[#222222] cursor-pointer"
            >
              <ChevronLeft className="w-4 h-4" />
            </button>
            <button
              type="button"
              onClick={handleNext}
              aria-label="次へ"
              className="h-9 w-9 border-l border-[#9FB0A8] inline-flex items-center justify-center hover:bg-[#F5F6F6] text-[#222222] cursor-pointer"
            >
              <ChevronRight className="w-4 h-4" />
            </button>
          </div>
          <h2 className="text-[16px] sm:text-[18px] font-bold text-[#222222] pl-1 tabular-nums">
            {headingText}
          </h2>
        </div>

        <div className="flex flex-wrap items-center gap-3">
          <label className="inline-flex items-center gap-2 text-[12px] font-semibold text-[#222222] cursor-pointer">
            <input
              type="checkbox"
              checked={showDeadlines}
              onChange={(e) => setShowDeadlines(e.target.checked)}
              className="w-4 h-4 accent-[var(--brand)]"
            />
            フォーム受付期限を表示
          </label>

          <div
            role="group"
            aria-label="カレンダー表示切替"
            className="inline-flex border border-[#9FB0A8] rounded-[3px] overflow-hidden bg-white"
          >
            {(
              [
                { key: 'month', label: '月' },
                { key: 'week', label: '週' },
                { key: 'list', label: '一覧' },
              ] as Array<{ key: CalendarViewMode; label: string }>
            ).map((opt, idx) => (
              <button
                key={opt.key}
                type="button"
                onClick={() => setViewMode(opt.key)}
                className={`h-9 px-3 text-[12px] font-bold cursor-pointer inline-flex items-center gap-1 ${
                  idx > 0 ? 'border-l border-[#9FB0A8]' : ''
                } ${
                  viewMode === opt.key
                    ? 'bg-[var(--brand)] text-white'
                    : 'bg-white text-[#222222] hover:bg-[#F5F6F6]'
                }`}
              >
                {opt.key === 'list' ? <List className="w-3.5 h-3.5" /> : null}
                <span>{opt.label}</span>
              </button>
            ))}
          </div>
        </div>
      </div>

      {/* Calendar Body */}
      {loading ? (
        <div className="border border-[#C4D0CA] rounded-[3px] p-6 space-y-3 bg-white">
          <div className="h-6 w-48 skeleton-glass" />
          <div className="h-64 w-full skeleton-glass" />
        </div>
      ) : viewMode === 'month' ? (
        <div className="border border-[#C4D0CA] rounded-[3px] overflow-x-auto bg-white">
          <div className="min-w-[680px]">
            <div className="grid grid-cols-7 border-b border-[#C4D0CA] bg-[var(--brand-tint-header)]">
              {WEEKDAYS_JA.map((w, idx) => (
                <div
                  key={w}
                  className={`py-2 px-2 text-center text-[12px] font-bold ${
                    idx > 0 ? 'border-l border-[#C4D0CA]' : ''
                  } ${
                    idx === 0 ? 'text-[#B02020]' : idx === 6 ? 'text-[#1B4965]' : 'text-[#222222]'
                  }`}
                >
                  {w}
                </div>
              ))}
            </div>
            <div className="grid grid-cols-7 divide-y divide-[#DCE3DF]">
              {monthCells.map((cell, i) => {
                const dayEvents = getEventsForDay(cell.ymd);
                const dayDeadlines = getDeadlinesForDay(cell.ymd);
                const isToday = cell.ymd === todayYmd;
                const dow = cell.date.getDay();
                return (
                  <div
                    key={cell.ymd}
                    onClick={() => openNewEventModal(cell.ymd)}
                    className={`min-h-[104px] p-1.5 space-y-1 cursor-pointer transition-colors hover:bg-[#F8FAF9] ${
                      i % 7 > 0 ? 'border-l border-[#DCE3DF]' : ''
                    } ${cell.inMonth ? 'bg-white' : 'bg-[#F5F6F6]'}`}
                  >
                    <div className="flex items-center justify-between">
                      <span
                        className={`inline-flex items-center justify-center min-w-[22px] h-[22px] px-1 rounded-[3px] text-[12px] font-bold tabular-nums ${
                          isToday
                            ? 'bg-[var(--brand)] text-white'
                            : dow === 0
                              ? 'text-[#B02020]'
                              : dow === 6
                                ? 'text-[#1B4965]'
                                : 'text-[#222222]'
                        } ${!cell.inMonth && !isToday ? 'opacity-50' : ''}`}
                      >
                        {cell.date.getDate()}
                      </span>
                    </div>

                    <div className="space-y-1">
                      {dayEvents.slice(0, 3).map((ev) => (
                        <button
                          key={ev.id}
                          type="button"
                          onClick={(e) => {
                            e.stopPropagation();
                            openEditEventModal(ev);
                          }}
                          className="w-full text-left px-1.5 py-0.5 rounded-[3px] text-[11px] font-semibold text-white truncate block cursor-pointer hover:brightness-110"
                          style={{ backgroundColor: ev.color }}
                          title={ev.title}
                        >
                          {!ev.allDay && (
                            <span className="mr-1 tabular-nums opacity-90">
                              {formatTimeHm(ev.startAt)}
                            </span>
                          )}
                          {ev.title}
                        </button>
                      ))}
                      {dayDeadlines.slice(0, 2).map((dl) => (
                        <button
                          key={dl.surveyId}
                          type="button"
                          onClick={(e) => {
                            e.stopPropagation();
                            onNavigate(`/admin/surveys/${dl.surveyId}/edit`);
                          }}
                          className="w-full text-left px-1.5 py-0.5 rounded-[3px] border border-[#C83232] bg-white text-[11px] font-bold text-[#B02020] truncate block cursor-pointer hover:bg-[#FDF2F2]"
                          title={`受付期限: ${dl.title}`}
                        >
                          締切: {dl.title}
                        </button>
                      ))}
                      {dayEvents.length + dayDeadlines.length > 5 && (
                        <div className="text-[10px] font-semibold text-[#222222] px-1">
                          他 {dayEvents.length + dayDeadlines.length - 5} 件
                        </div>
                      )}
                    </div>
                  </div>
                );
              })}
            </div>
          </div>
        </div>
      ) : viewMode === 'week' ? (
        <div className="border border-[#C4D0CA] rounded-[3px] overflow-x-auto bg-white">
          <div className="min-w-[680px] grid grid-cols-7 divide-x divide-[#C4D0CA]">
            {weekDays.map((day) => {
              const dayEvents = getEventsForDay(day.ymd);
              const dayDeadlines = getDeadlinesForDay(day.ymd);
              const isToday = day.ymd === todayYmd;
              const dow = day.date.getDay();
              return (
                <div key={day.ymd} className="flex flex-col min-h-[320px]">
                  <div
                    className={`p-2 border-b border-[#C4D0CA] text-center ${
                      isToday ? 'bg-[var(--brand)] text-white' : 'bg-[var(--brand-tint-header)]'
                    }`}
                  >
                    <div
                      className={`text-[11px] font-bold ${
                        isToday
                          ? 'text-white'
                          : dow === 0
                            ? 'text-[#B02020]'
                            : dow === 6
                              ? 'text-[#1B4965]'
                              : 'text-[#222222]'
                      }`}
                    >
                      {WEEKDAYS_JA[dow]}
                    </div>
                    <div className="text-[16px] font-bold tabular-nums">{day.date.getDate()}</div>
                  </div>
                  <div
                    onClick={() => openNewEventModal(day.ymd)}
                    className="flex-1 p-1.5 space-y-1.5 cursor-pointer hover:bg-[#F8FAF9]"
                  >
                    {dayEvents.map((ev) => (
                      <button
                        key={ev.id}
                        type="button"
                        onClick={(e) => {
                          e.stopPropagation();
                          openEditEventModal(ev);
                        }}
                        className="w-full text-left p-2 rounded-[3px] text-[11px] text-white space-y-0.5 cursor-pointer hover:brightness-110"
                        style={{ backgroundColor: ev.color }}
                      >
                        <div className="font-bold tabular-nums opacity-95">
                          {ev.allDay ? '終日' : `${formatTimeHm(ev.startAt)} - ${formatTimeHm(ev.endAt)}`}
                        </div>
                        <div className="font-semibold break-words">{ev.title}</div>
                      </button>
                    ))}
                    {dayDeadlines.map((dl) => (
                      <button
                        key={dl.surveyId}
                        type="button"
                        onClick={(e) => {
                          e.stopPropagation();
                          onNavigate(`/admin/surveys/${dl.surveyId}/edit`);
                        }}
                        className="w-full text-left p-1.5 rounded-[3px] border border-[#C83232] bg-white text-[11px] font-bold text-[#B02020] cursor-pointer hover:bg-[#FDF2F2]"
                      >
                        締切: {dl.title}
                      </button>
                    ))}
                  </div>
                </div>
              );
            })}
          </div>
        </div>
      ) : (
        <div className="border border-[#C4D0CA] rounded-[3px] bg-white divide-y divide-[#DCE3DF]">
          {events.length === 0 && (!showDeadlines || deadlines.length === 0) ? (
            <div className="p-10 text-center space-y-2">
              <CalendarIcon className="w-7 h-7 mx-auto text-[#8B9793]" />
              <p className="text-[13px] font-bold text-[#222222]">登録されている予定はありません</p>
              <p className="text-[12px] text-[#666666]">「予定を追加」ボタンから登録できます。</p>
            </div>
          ) : (
            <>
              {events.map((ev) => (
                <div
                  key={ev.id}
                  onClick={() => openEditEventModal(ev)}
                  role="button"
                  tabIndex={0}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter' || e.key === ' ') {
                      e.preventDefault();
                      openEditEventModal(ev);
                    }
                  }}
                  className="p-3.5 sm:px-5 flex flex-wrap items-center justify-between gap-3 hover:bg-[#F8FAF9] cursor-pointer"
                >
                  <div className="flex items-start gap-3 min-w-0">
                    <span
                      className="w-3 h-3 rounded-[3px] shrink-0 mt-1"
                      style={{ backgroundColor: ev.color }}
                      aria-hidden="true"
                    />
                    <div className="min-w-0">
                      <div className="text-[14px] font-bold text-[#222222] break-words">
                        {ev.title}
                      </div>
                      <div className="text-[12px] text-[#222222] tabular-nums mt-0.5">
                        {ev.allDay
                          ? `${ev.startAt.slice(0, 10)}${ev.endAt.slice(0, 10) !== ev.startAt.slice(0, 10) ? ` 〜 ${ev.endAt.slice(0, 10)}` : ''}（終日）`
                          : `${toLocalDateTimeInput(ev.startAt).replace('T', ' ')} 〜 ${toLocalDateTimeInput(ev.endAt).replace('T', ' ')}`}
                      </div>
                      {ev.location && (
                        <div className="inline-flex items-center gap-1 text-[12px] text-[#666666] mt-0.5">
                          <MapPin className="w-3.5 h-3.5 shrink-0" />
                          <span>{ev.location}</span>
                        </div>
                      )}
                    </div>
                  </div>
                  <span className="text-[12px] font-bold text-[var(--brand)] shrink-0">編集</span>
                </div>
              ))}
              {showDeadlines &&
                deadlines.map((dl) => (
                  <div
                    key={dl.surveyId}
                    onClick={() => onNavigate(`/admin/surveys/${dl.surveyId}/edit`)}
                    role="button"
                    tabIndex={0}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter' || e.key === ' ') {
                        e.preventDefault();
                        onNavigate(`/admin/surveys/${dl.surveyId}/edit`);
                      }
                    }}
                    className="p-3.5 sm:px-5 flex flex-wrap items-center justify-between gap-3 hover:bg-[#FDF2F2] cursor-pointer"
                  >
                    <div className="flex items-start gap-3 min-w-0">
                      <span className="px-1.5 py-0.5 rounded-[3px] border border-[#C83232] bg-white text-[10px] font-bold text-[#B02020] shrink-0">
                        フォーム締切
                      </span>
                      <div className="min-w-0">
                        <div className="text-[14px] font-bold text-[#222222] break-words">
                          {dl.title}
                        </div>
                        <div className="text-[12px] text-[#B02020] tabular-nums mt-0.5">
                          受付期限: {toLocalDateTimeInput(dl.closesAt).replace('T', ' ')}
                        </div>
                      </div>
                    </div>
                    <span className="text-[12px] font-bold text-[#B02020] shrink-0">
                      フォームを開く
                    </span>
                  </div>
                ))}
            </>
          )}
        </div>
      )}

      {/* Create / Edit Event Modal */}
      {modalOpen && (
        <div
          role="dialog"
          aria-modal="true"
          aria-label={editingId ? '予定を編集' : '予定を追加'}
          className="fixed inset-0 z-50 bg-black/45 flex items-end sm:items-center justify-center sm:p-4"
        >
          <form
            onSubmit={handleSaveEvent}
            className="w-full sm:max-w-lg bg-white border border-[#9FB0A8] rounded-[3px] flex flex-col max-h-[92dvh] overflow-hidden"
          >
            <div className="h-12 px-4 border-b border-[#C4D0CA] bg-white flex items-center justify-between shrink-0">
              <span className="text-[14px] font-bold text-[#222222]">
                {editingId ? '予定を編集' : '新しい予定を追加'}
              </span>
              <button
                type="button"
                onClick={() => setModalOpen(false)}
                className="h-8 w-8 inline-flex items-center justify-center rounded-[3px] hover:bg-[#F5F6F6] text-[#222222] cursor-pointer"
                aria-label="閉じる"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="p-4 space-y-3.5 overflow-y-auto flex-1">
              {modalError && (
                <div
                  role="alert"
                  className="px-3 py-2 rounded-[3px] border border-[#C83232] bg-white text-[12px] font-bold text-[#B02020]"
                >
                  {modalError}
                </div>
              )}

              <div className="space-y-1">
                <label htmlFor="ev-title" className="block text-[12px] font-bold text-[#222222]">
                  タイトル
                </label>
                <input
                  id="ev-title"
                  type="text"
                  maxLength={120}
                  value={formTitle}
                  onChange={(e) => setFormTitle(e.target.value)}
                  placeholder="会議・打ち合わせ・締切など"
                  className="glass-input w-full h-9 px-3 text-[13px] text-[#222222]"
                />
              </div>

              <label className="inline-flex items-center gap-2 text-[12px] font-semibold text-[#222222] cursor-pointer">
                <input
                  type="checkbox"
                  checked={formAllDay}
                  onChange={(e) => setFormAllDay(e.target.checked)}
                  className="w-4 h-4 accent-[var(--brand)]"
                />
                終日
              </label>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div className="space-y-1">
                  <label htmlFor="ev-start-date" className="block text-[12px] font-bold text-[#222222]">
                    開始日
                  </label>
                  <input
                    id="ev-start-date"
                    type="date"
                    value={formStartDate}
                    onChange={(e) => {
                      const val = e.target.value;
                      setFormStartDate(val);
                      if (!formEndDate || formEndDate < val) setFormEndDate(val);
                    }}
                    className="glass-input w-full h-9 px-3 text-[13px] text-[#222222]"
                  />
                </div>
                {!formAllDay && (
                  <div className="space-y-1">
                    <label htmlFor="ev-start-time" className="block text-[12px] font-bold text-[#222222]">
                      開始時刻
                    </label>
                    <input
                      id="ev-start-time"
                      type="time"
                      value={formStartTime}
                      onChange={(e) => setFormStartTime(e.target.value)}
                      className="glass-input w-full h-9 px-3 text-[13px] text-[#222222]"
                    />
                  </div>
                )}
                <div className="space-y-1">
                  <label htmlFor="ev-end-date" className="block text-[12px] font-bold text-[#222222]">
                    終了日
                  </label>
                  <input
                    id="ev-end-date"
                    type="date"
                    value={formEndDate}
                    onChange={(e) => setFormEndDate(e.target.value)}
                    className="glass-input w-full h-9 px-3 text-[13px] text-[#222222]"
                  />
                </div>
                {!formAllDay && (
                  <div className="space-y-1">
                    <label htmlFor="ev-end-time" className="block text-[12px] font-bold text-[#222222]">
                      終了時刻
                    </label>
                    <input
                      id="ev-end-time"
                      type="time"
                      value={formEndTime}
                      onChange={(e) => setFormEndTime(e.target.value)}
                      className="glass-input w-full h-9 px-3 text-[13px] text-[#222222]"
                    />
                  </div>
                )}
              </div>

              <div className="space-y-1.5">
                <div className="text-[12px] font-bold text-[#222222]">ラベルカラー</div>
                <div className="flex flex-wrap gap-2">
                  {EVENT_COLORS.map((c) => {
                    const selected = formColor.toUpperCase() === c.hex.toUpperCase();
                    return (
                      <button
                        key={c.hex}
                        type="button"
                        onClick={() => setFormColor(c.hex)}
                        className={`h-8 px-2.5 rounded-[3px] border text-[11px] font-semibold inline-flex items-center gap-1.5 cursor-pointer ${
                          selected
                            ? 'border-[#222222] bg-[#F4F6F5] text-[#222222]'
                            : 'border-[#C4D0CA] bg-white text-[#222222]'
                        }`}
                      >
                        <span
                          className="w-3.5 h-3.5 rounded-[3px]"
                          style={{ backgroundColor: c.hex }}
                          aria-hidden="true"
                        />
                        <span>{c.label}</span>
                      </button>
                    );
                  })}
                </div>
              </div>

              <div className="space-y-1">
                <label htmlFor="ev-location" className="block text-[12px] font-bold text-[#222222]">
                  場所・会議URL（任意）
                </label>
                <input
                  id="ev-location"
                  type="text"
                  maxLength={200}
                  value={formLocation}
                  onChange={(e) => setFormLocation(e.target.value)}
                  className="glass-input w-full h-9 px-3 text-[13px] text-[#222222]"
                />
              </div>

              <div className="space-y-1">
                <label htmlFor="ev-desc" className="block text-[12px] font-bold text-[#222222]">
                  メモ・詳細（任意）
                </label>
                <textarea
                  id="ev-desc"
                  rows={4}
                  maxLength={4000}
                  value={formDescription}
                  onChange={(e) => setFormDescription(e.target.value)}
                  className="glass-input w-full px-3 py-2 text-[13px] text-[#222222]"
                />
              </div>
            </div>

            <div className="p-3.5 border-t border-[#C4D0CA] bg-[#F8FAF9] flex flex-wrap items-center justify-between gap-2 shrink-0">
              <div>
                {editingId && (
                  <button
                    type="button"
                    onClick={() => {
                      const found = events.find((item) => item.id === editingId);
                      if (found) setDeleteTarget(found);
                    }}
                    className="h-9 px-3 rounded-[3px] border border-[#C83232] bg-white hover:bg-[#FDF2F2] text-[12px] font-bold text-[#B02020] inline-flex items-center gap-1 cursor-pointer"
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                    削除
                  </button>
                )}
              </div>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => setModalOpen(false)}
                  className="h-9 px-3.5 rounded-[3px] border border-[#9FB0A8] bg-white text-[12px] font-bold text-[#222222] cursor-pointer"
                >
                  キャンセル
                </button>
                <button
                  type="submit"
                  disabled={saving}
                  className="h-9 px-5 rounded-[3px] bg-[var(--brand)] hover:bg-[var(--brand-dark)] text-white text-[12px] font-bold cursor-pointer disabled:opacity-60"
                >
                  {saving ? '保存中...' : editingId ? '更新する' : '登録する'}
                </button>
              </div>
            </div>
          </form>
        </div>
      )}

      {/* Delete Event Confirmation Modal */}
      {deleteTarget && (
        <div
          role="dialog"
          aria-modal="true"
          aria-label="予定削除の確認"
          className="fixed inset-0 z-[60] bg-black/45 flex items-center justify-center p-4"
        >
          <div className="w-full max-w-md bg-white border border-[#9FB0A8] rounded-[3px] p-5 space-y-4">
            <h3 className="text-[15px] font-bold text-[#222222]">この予定を削除しますか？</h3>
            <p className="text-[13px] text-[#222222] leading-relaxed">
              「{deleteTarget.title}」を削除します。この操作は取り消せません。
            </p>
            <div className="flex justify-end gap-2">
              <button
                type="button"
                disabled={deleting}
                onClick={() => setDeleteTarget(null)}
                className="h-9 px-3.5 rounded-[3px] border border-[#9FB0A8] bg-white text-[12px] font-bold text-[#222222] cursor-pointer"
              >
                キャンセル
              </button>
              <button
                type="button"
                disabled={deleting}
                onClick={() => void handleConfirmDelete()}
                className="h-9 px-4 rounded-[3px] bg-[#B02020] hover:bg-[#8E1919] text-white text-[12px] font-bold cursor-pointer disabled:opacity-60"
              >
                {deleting ? '削除中...' : '削除する'}
              </button>
            </div>
          </div>
        </div>
      )}
    </main>
  );
}
