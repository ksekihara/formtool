import { useCallback, useEffect, useMemo, useRef, useState, type FormEvent } from 'react';
import {
  Bell,
  Calendar as CalendarIcon,
  ChevronLeft,
  ChevronRight,
  Copy,
  Download,
  Filter,
  List,
  Mail,
  MapPin,
  Plus,
  Repeat,
  Search,
  Trash2,
  Upload,
  X,
} from 'lucide-react';
import { api } from '../lib/api';
import type {
  CalendarEventItem,
  CalendarFormDeadline,
  CalendarRepeatRule,
} from '../types/survey';

interface PersonalCalendarPageProps {
  token: string | null;
  onNavigate: (path: string) => void;
}

type CalendarViewMode = 'month' | 'week' | 'day' | 'list';

interface ExpandedOccurrence {
  event: CalendarEventItem;
  occKey: string;
  startYmd: string;
  endYmd: string;
  startTimeHm: string;
  endTimeHm: string;
  isRecurringInstance: boolean;
}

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

const REPEAT_OPTIONS: Array<{ value: CalendarRepeatRule; label: string }> = [
  { value: 'none', label: '繰り返しなし' },
  { value: 'daily', label: '毎日' },
  { value: 'weekly', label: '毎週' },
  { value: 'monthly', label: '毎月' },
  { value: 'yearly', label: '毎年' },
];

const REMINDER_OPTIONS: Array<{ value: string; label: string }> = [
  { value: '', label: 'なし' },
  { value: '10', label: '10分前' },
  { value: '30', label: '30分前' },
  { value: '60', label: '1時間前' },
  { value: '1440', label: '1日前' },
];

const CATEGORY_PRESETS = ['会議', '打ち合わせ', '締切', '出張・外出', '研修', '個人'];

const DAY_HOURS = Array.from({ length: 16 }, (_, i) => i + 7); // 07:00..22:00

function pad2(n: number): string {
  return String(n).padStart(2, '0');
}

function toYmd(date: Date): string {
  return `${date.getFullYear()}-${pad2(date.getMonth() + 1)}-${pad2(date.getDate())}`;
}

function parseYmd(ymd: string): Date {
  const [y, m, d] = ymd.slice(0, 10).split('-').map(Number);
  return new Date(y, (m || 1) - 1, d || 1);
}

function addDaysToYmd(ymd: string, days: number): string {
  const d = parseYmd(ymd);
  d.setDate(d.getDate() + days);
  return toYmd(d);
}

function diffDaysYmd(a: string, b: string): number {
  const msA = Date.UTC(
    Number(a.slice(0, 4)),
    Number(a.slice(5, 7)) - 1,
    Number(a.slice(8, 10))
  );
  const msB = Date.UTC(
    Number(b.slice(0, 4)),
    Number(b.slice(5, 7)) - 1,
    Number(b.slice(8, 10))
  );
  return Math.round((msB - msA) / 86400000);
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

function expandEventsForRange(
  events: CalendarEventItem[],
  rangeStartYmd: string,
  rangeEndYmd: string
): ExpandedOccurrence[] {
  const out: ExpandedOccurrence[] = [];
  for (const ev of events) {
    const baseSpan = getEventDaySpan(ev);
    const durationDays = Math.max(0, diffDaysYmd(baseSpan.startYmd, baseSpan.endYmd));
    const startTimeHm = ev.allDay ? '' : formatTimeHm(ev.startAt);
    const endTimeHm = ev.allDay ? '' : formatTimeHm(ev.endAt);

    const rule = ev.repeatRule || 'none';
    if (rule === 'none') {
      if (baseSpan.endYmd >= rangeStartYmd && baseSpan.startYmd <= rangeEndYmd) {
        out.push({
          event: ev,
          occKey: ev.id,
          startYmd: baseSpan.startYmd,
          endYmd: baseSpan.endYmd,
          startTimeHm,
          endTimeHm,
          isRecurringInstance: false,
        });
      }
      continue;
    }

    const untilYmd = ev.repeatUntil || addDaysToYmd(rangeEndYmd, 365);
    const hardEnd = untilYmd < rangeEndYmd ? untilYmd : rangeEndYmd;
    const cur = parseYmd(baseSpan.startYmd);
    let safety = 0;
    while (safety < 400) {
      safety += 1;
      const curStartYmd = toYmd(cur);
      if (curStartYmd > hardEnd) break;
      const curEndYmd = addDaysToYmd(curStartYmd, durationDays);
      if (curEndYmd >= rangeStartYmd && curStartYmd <= rangeEndYmd) {
        out.push({
          event: ev,
          occKey: `${ev.id}_${curStartYmd}`,
          startYmd: curStartYmd,
          endYmd: curEndYmd,
          startTimeHm,
          endTimeHm,
          isRecurringInstance: curStartYmd !== baseSpan.startYmd,
        });
      }
      if (rule === 'daily') cur.setDate(cur.getDate() + 1);
      else if (rule === 'weekly') cur.setDate(cur.getDate() + 7);
      else if (rule === 'monthly') cur.setMonth(cur.getMonth() + 1);
      else if (rule === 'yearly') cur.setFullYear(cur.getFullYear() + 1);
      else break;
    }
  }
  return out.sort((a, b) => {
    if (a.startYmd !== b.startYmd) return a.startYmd.localeCompare(b.startYmd);
    if (a.event.allDay !== b.event.allDay) return a.event.allDay ? -1 : 1;
    return a.startTimeHm.localeCompare(b.startTimeHm);
  });
}

function parseQuickAddJapanese(
  raw: string,
  baseDate: Date
): {
  title: string;
  startDate: string;
  endDate: string;
  startTime: string;
  endTime: string;
  allDay: boolean;
} | null {
  const input = raw.trim();
  if (!input) return null;

  let text = input;
  let targetDate = new Date(baseDate.getFullYear(), baseDate.getMonth(), baseDate.getDate());

  if (text.includes('今日')) {
    targetDate = new Date();
    text = text.replace('今日', '');
  } else if (text.includes('明日')) {
    targetDate = new Date();
    targetDate.setDate(targetDate.getDate() + 1);
    text = text.replace('明日', '');
  } else if (text.includes('明後日')) {
    targetDate = new Date();
    targetDate.setDate(targetDate.getDate() + 2);
    text = text.replace('明後日', '');
  } else {
    const fullDate = text.match(/(\d{4})[年/.-](\d{1,2})[月/.-](\d{1,2})日?/);
    if (fullDate) {
      targetDate = new Date(Number(fullDate[1]), Number(fullDate[2]) - 1, Number(fullDate[3]));
      text = text.replace(fullDate[0], '');
    } else {
      const mdDate = text.match(/(\d{1,2})[月/](\d{1,2})日?/);
      if (mdDate) {
        targetDate = new Date(baseDate.getFullYear(), Number(mdDate[1]) - 1, Number(mdDate[2]));
        text = text.replace(mdDate[0], '');
      }
    }
  }

  let allDay = false;
  let startTime = '09:00';
  let endTime = '10:00';
  if (text.includes('終日')) {
    allDay = true;
    text = text.replace('終日', '');
  } else {
    const rangeMatch = text.match(/(\d{1,2}):(\d{2})\s*[-〜~–]\s*(\d{1,2}):(\d{2})/);
    if (rangeMatch) {
      startTime = `${pad2(Number(rangeMatch[1]))}:${rangeMatch[2]}`;
      endTime = `${pad2(Number(rangeMatch[3]))}:${rangeMatch[4]}`;
      text = text.replace(rangeMatch[0], '');
    } else {
      const singleTime = text.match(/(\d{1,2}):(\d{2})/);
      if (singleTime) {
        const hh = Number(singleTime[1]);
        const mm = Number(singleTime[2]);
        startTime = `${pad2(hh)}:${pad2(mm)}`;
        endTime = `${pad2(Math.min(23, hh + 1))}:${pad2(mm)}`;
        text = text.replace(singleTime[0], '');
      } else {
        allDay = true;
      }
    }
  }

  const title = text.replace(/\s+/g, ' ').trim();
  if (!title) return null;
  const ymd = toYmd(targetDate);
  return { title, startDate: ymd, endDate: ymd, startTime, endTime, allDay };
}

export function PersonalCalendarPage({ token, onNavigate }: PersonalCalendarPageProps) {
  const todayYmd = useMemo(() => toYmd(new Date()), []);
  const [viewMode, setViewMode] = useState<CalendarViewMode>('month');
  const [cursorDate, setCursorDate] = useState<Date>(() => new Date());
  const [selectedYmd, setSelectedYmd] = useState<string>(() => toYmd(new Date()));
  const [events, setEvents] = useState<CalendarEventItem[]>([]);
  const [deadlines, setDeadlines] = useState<CalendarFormDeadline[]>([]);
  const [showDeadlines, setShowDeadlines] = useState(true);
  const [activeColors, setActiveColors] = useState<string[]>([]);
  const [searchQuery, setSearchQuery] = useState('');
  const [quickAddText, setQuickAddText] = useState('');
  const [quickAdding, setQuickAdding] = useState(false);
  const [mobileFiltersOpen, setMobileFiltersOpen] = useState(false);

  const [draggingEventId, setDraggingEventId] = useState<string | null>(null);
  const [dragOverYmd, setDragOverYmd] = useState<string | null>(null);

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
  const [formCategory, setFormCategory] = useState('');
  const [formRepeatRule, setFormRepeatRule] = useState<CalendarRepeatRule>('none');
  const [formRepeatUntil, setFormRepeatUntil] = useState('');
  const [formReminderMinutes, setFormReminderMinutes] = useState('');
  const [formSourceMailId, setFormSourceMailId] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [modalError, setModalError] = useState<string | null>(null);

  // Delete confirmation modal
  const [deleteTarget, setDeleteTarget] = useState<CalendarEventItem | null>(null);
  const [deleting, setDeleting] = useState(false);

  const icsInputRef = useRef<HTMLInputElement | null>(null);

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

  // Check prefill from PersonalMailPage "予定に追加"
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
      setFormCategory('会議');
      setFormRepeatRule('none');
      setFormRepeatUntil('');
      setFormReminderMinutes('30');
      setFormSourceMailId(parsed.sourceMailId || null);
      setModalError(null);
      setModalOpen(true);
    } catch {
      // ignore invalid prefill
    }
  }, [todayYmd]);

  const openNewEventModal = (dateYmd: string, startHour?: number) => {
    const startH = startHour !== undefined ? pad2(startHour) : '09';
    const endH = startHour !== undefined ? pad2(Math.min(23, startHour + 1)) : '10';
    setEditingId(null);
    setFormTitle('');
    setFormAllDay(false);
    setFormStartDate(dateYmd);
    setFormEndDate(dateYmd);
    setFormStartTime(`${startH}:00`);
    setFormEndTime(`${endH}:00`);
    setFormLocation('');
    setFormDescription('');
    setFormColor('#004B34');
    setFormCategory('');
    setFormRepeatRule('none');
    setFormRepeatUntil('');
    setFormReminderMinutes('');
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
    setFormCategory(ev.category || '');
    setFormRepeatRule(ev.repeatRule || 'none');
    setFormRepeatUntil(ev.repeatUntil || '');
    setFormReminderMinutes(
      ev.reminderMinutes !== null && ev.reminderMinutes !== undefined
        ? String(ev.reminderMinutes)
        : ''
    );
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
        category: formCategory.trim(),
        repeatRule: formRepeatRule,
        repeatUntil: formRepeatRule !== 'none' && formRepeatUntil ? formRepeatUntil : null,
        reminderMinutes: formReminderMinutes ? Number(formReminderMinutes) : null,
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

  const handleQuickAdd = async (e: FormEvent) => {
    e.preventDefault();
    const parsed = parseQuickAddJapanese(quickAddText, cursorDate);
    if (!parsed) {
      setError('例: 「明日 14:00-15:00 定例会議」や「12/25 終日 研修」と入力してください。');
      return;
    }
    setQuickAdding(true);
    setError(null);
    try {
      const startAt = parsed.allDay
        ? parsed.startDate
        : new Date(`${parsed.startDate}T${parsed.startTime}:00`).toISOString();
      const endAt = parsed.allDay
        ? parsed.endDate
        : new Date(`${parsed.endDate}T${parsed.endTime}:00`).toISOString();
      await api.createCalendarEvent(token, {
        title: parsed.title,
        description: '',
        location: '',
        startAt,
        endAt,
        allDay: parsed.allDay,
        color: '#004B34',
        repeatRule: 'none',
      });
      setQuickAddText('');
      setCursorDate(parseYmd(parsed.startDate));
      setSelectedYmd(parsed.startDate);
      setNotice(`「${parsed.title}」を ${parsed.startDate} に追加しました。`);
      await loadData();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'クイック登録に失敗しました。');
    } finally {
      setQuickAdding(false);
    }
  };

  const handleDropOnDay = async (targetYmd: string) => {
    setDragOverYmd(null);
    if (!draggingEventId) return;
    const ev = events.find((item) => item.id === draggingEventId);
    setDraggingEventId(null);
    if (!ev) return;

    const span = getEventDaySpan(ev);
    const deltaDays = diffDaysYmd(span.startYmd, targetYmd);
    if (deltaDays === 0) return;

    const newStartYmd = addDaysToYmd(span.startYmd, deltaDays);
    const newEndYmd = addDaysToYmd(span.endYmd, deltaDays);
    const newStartAt = ev.allDay
      ? newStartYmd
      : new Date(new Date(ev.startAt).getTime() + deltaDays * 86400000).toISOString();
    const newEndAt = ev.allDay
      ? newEndYmd
      : new Date(new Date(ev.endAt).getTime() + deltaDays * 86400000).toISOString();

    setEvents((prev) =>
      prev.map((item) =>
        item.id === ev.id ? { ...item, startAt: newStartAt, endAt: newEndAt } : item
      )
    );
    try {
      await api.updateCalendarEvent(token, ev.id, { startAt: newStartAt, endAt: newEndAt });
      setNotice(`「${ev.title}」を ${newStartYmd} へ移動しました。`);
    } catch (err) {
      setError(err instanceof Error ? err.message : '予定の移動に失敗しました。');
      await loadData();
    }
  };

  const handleDuplicateEvent = () => {
    setEditingId(null);
    setFormTitle((prev) => `${prev}（コピー）`.slice(0, 120));
    setNotice('予定を複製して編集中です。「保存」を押すと新規登録されます。');
  };

  const handleShareByMail = () => {
    const timeStr = formAllDay
      ? `${formStartDate}${formEndDate && formEndDate !== formStartDate ? ` 〜 ${formEndDate}` : ''}（終日）`
      : `${formStartDate} ${formStartTime} 〜 ${formEndDate} ${formEndTime}`;
    try {
      window.sessionStorage.setItem(
        'kikuform_mail_prefill',
        JSON.stringify({
          subject: `【予定のご案内】${formTitle}`,
          bodyText: `下記の日程にて予定をご案内いたします。\n\n件名：${formTitle}\n日時：${timeStr}${formLocation ? `\n場所：${formLocation}` : ''}${formDescription ? `\n\n${formDescription}` : ''}\n\nよろしくお願いいたします。`,
        })
      );
    } catch {
      // ignore
    }
    onNavigate('/admin/mail');
  };

  const handleImportIcsFile = async (file: File | null) => {
    if (!file) return;
    setError(null);
    try {
      const text = await file.text();
      const res = await api.importCalendarIcs(token, text);
      setNotice(`.icsを読み込みました（新規 ${res.imported} 件／重複スキップ ${res.skipped} 件）。`);
      await loadData();
    } catch (err) {
      setError(err instanceof Error ? err.message : '.icsの読み込みに失敗しました。');
    } finally {
      if (icsInputRef.current) icsInputRef.current.value = '';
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
      if (viewMode === 'day') next.setDate(next.getDate() - 1);
      else if (viewMode === 'week') next.setDate(next.getDate() - 7);
      else next.setMonth(next.getMonth() - 1);
      setSelectedYmd(toYmd(next));
      return next;
    });
  };

  const handleNext = () => {
    setCursorDate((prev) => {
      const next = new Date(prev);
      if (viewMode === 'day') next.setDate(next.getDate() + 1);
      else if (viewMode === 'week') next.setDate(next.getDate() + 7);
      else next.setMonth(next.getMonth() + 1);
      setSelectedYmd(toYmd(next));
      return next;
    });
  };

  const handleGoToday = () => {
    const now = new Date();
    setCursorDate(now);
    setSelectedYmd(toYmd(now));
  };

  const filteredEvents = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return events.filter((ev) => {
      if (activeColors.length > 0 && !activeColors.includes(ev.color.toUpperCase())) return false;
      if (q) {
        const hay = `${ev.title} ${ev.location} ${ev.description} ${ev.category}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
  }, [events, activeColors, searchQuery]);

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
    return Array.from({ length: 7 }, (_, i) => {
      const d = new Date(start);
      d.setDate(start.getDate() + i);
      return { date: d, ymd: toYmd(d) };
    });
  }, [cursorDate]);

  const expandedRangeOccurrences = useMemo(() => {
    const rangeStart =
      viewMode === 'list' ? addDaysToYmd(todayYmd, -30) : monthCells[0].ymd;
    const rangeEnd =
      viewMode === 'list' ? addDaysToYmd(todayYmd, 180) : monthCells[41].ymd;
    return expandEventsForRange(filteredEvents, rangeStart, rangeEnd);
  }, [filteredEvents, monthCells, viewMode, todayYmd]);

  const upcoming7Days = useMemo(() => {
    return expandEventsForRange(filteredEvents, todayYmd, addDaysToYmd(todayYmd, 7)).slice(0, 8);
  }, [filteredEvents, todayYmd]);

  const getOccurrencesForDay = (ymd: string) =>
    expandedRangeOccurrences.filter((occ) => ymd >= occ.startYmd && ymd <= occ.endYmd);

  const getDeadlinesForDay = (ymd: string) => {
    if (!showDeadlines) return [];
    return deadlines.filter((dl) => {
      const d = new Date(dl.closesAt);
      if (Number.isNaN(d.getTime())) return false;
      return toYmd(d) === ymd;
    });
  };

  const cursorYmd = toYmd(cursorDate);
  const activeMobileDay = selectedYmd || cursorYmd;
  const activeMobileDayDate = parseYmd(activeMobileDay);
  const activeMobileOccs = getOccurrencesForDay(activeMobileDay);
  const activeMobileDeadlines = getDeadlinesForDay(activeMobileDay);

  const headingText =
    viewMode === 'day'
      ? `${cursorDate.getFullYear()}年${cursorDate.getMonth() + 1}月${cursorDate.getDate()}日（${WEEKDAYS_JA[cursorDate.getDay()]}）`
      : viewMode === 'week'
        ? `${weekDays[0].date.getMonth() + 1}/${weekDays[0].date.getDate()}〜${weekDays[6].date.getMonth() + 1}/${weekDays[6].date.getDate()}`
        : `${cursorDate.getFullYear()}年${cursorDate.getMonth() + 1}月`;

  const listGrouped = useMemo(() => {
    const map = new Map<string, { occs: ExpandedOccurrence[]; dls: CalendarFormDeadline[] }>();
    for (const occ of expandedRangeOccurrences) {
      if (!map.has(occ.startYmd)) map.set(occ.startYmd, { occs: [], dls: [] });
      map.get(occ.startYmd)!.occs.push(occ);
    }
    if (showDeadlines) {
      for (const dl of deadlines) {
        const d = new Date(dl.closesAt);
        if (Number.isNaN(d.getTime())) continue;
        const ymd = toYmd(d);
        if (!map.has(ymd)) map.set(ymd, { occs: [], dls: [] });
        map.get(ymd)!.dls.push(dl);
      }
    }
    return Array.from(map.entries()).sort((a, b) => a[0].localeCompare(b[0]));
  }, [expandedRangeOccurrences, deadlines, showDeadlines]);

  const toggleColorFilter = (hex: string) => {
    const upper = hex.toUpperCase();
    setActiveColors((prev) =>
      prev.includes(upper) ? prev.filter((c) => c !== upper) : [...prev, upper]
    );
  };

  const renderFilterControls = () => (
    <div className="space-y-2.5">
      <label className="inline-flex items-center gap-2 text-[12px] font-semibold text-[#222222] cursor-pointer">
        <input
          type="checkbox"
          checked={showDeadlines}
          onChange={(e) => setShowDeadlines(e.target.checked)}
          className="w-4 h-4 accent-[var(--brand)]"
        />
        フォーム受付期限を表示
      </label>
      <div className="space-y-1.5">
        <div className="text-[11px] font-bold text-[#666666]">カラーで絞り込み</div>
        <div className="flex flex-wrap gap-1">
          {EVENT_COLORS.map((c) => {
            const selected = activeColors.includes(c.hex.toUpperCase());
            return (
              <button
                key={c.hex}
                type="button"
                onClick={() => toggleColorFilter(c.hex)}
                className={`h-7 px-2 rounded-[3px] border text-[11px] font-semibold inline-flex items-center gap-1 cursor-pointer ${
                  selected
                    ? 'border-[#222222] bg-[#EEF2F0] text-[#222222]'
                    : 'border-[#C4D0CA] bg-white text-[#222222]'
                }`}
              >
                <span
                  className="w-2.5 h-2.5 rounded-[2px]"
                  style={{ backgroundColor: c.hex }}
                  aria-hidden="true"
                />
                <span>{c.label}</span>
              </button>
            );
          })}
          {activeColors.length > 0 && (
            <button
              type="button"
              onClick={() => setActiveColors([])}
              className="h-7 px-2 rounded-[3px] text-[11px] font-semibold text-[var(--brand)] cursor-pointer hover:underline"
            >
              解除
            </button>
          )}
        </div>
      </div>
    </div>
  );

  const renderAgendaCard = (occ: ExpandedOccurrence) => (
    <button
      key={occ.occKey}
      type="button"
      onClick={() => openEditEventModal(occ.event)}
      className="w-full text-left p-2.5 rounded-[3px] border border-[#C4D0CA] bg-white hover:bg-[#F8FAF9] flex items-start gap-2.5 cursor-pointer"
    >
      <span
        className="w-2.5 h-2.5 rounded-[2px] mt-1 shrink-0"
        style={{ backgroundColor: occ.event.color }}
        aria-hidden="true"
      />
      <div className="min-w-0 flex-1 space-y-0.5">
        <div className="flex items-center gap-1.5 flex-wrap">
          <span className="text-[13px] font-bold text-[#222222] break-words">
            {occ.event.title}
          </span>
          {occ.event.category && (
            <span className="px-1.5 py-0.5 rounded-[3px] border border-[#C4D0CA] bg-[#F8FAF9] text-[10px] font-semibold text-[#222222]">
              {occ.event.category}
            </span>
          )}
        </div>
        <div className="flex flex-wrap items-center gap-x-2.5 gap-y-0.5 text-[11px] text-[#666666] tabular-nums">
          <span>
            {occ.event.allDay ? '終日' : `${occ.startTimeHm}〜${occ.endTimeHm}`}
          </span>
          {occ.event.location && (
            <span className="inline-flex items-center gap-0.5 text-[#222222]">
              <MapPin className="w-3 h-3" />
              {occ.event.location}
            </span>
          )}
          {occ.event.repeatRule !== 'none' && (
            <span className="inline-flex items-center gap-0.5">
              <Repeat className="w-3 h-3" />
              {REPEAT_OPTIONS.find((o) => o.value === occ.event.repeatRule)?.label}
            </span>
          )}
          {occ.event.reminderMinutes !== null && (
            <span className="inline-flex items-center gap-0.5">
              <Bell className="w-3 h-3" />
              通知
            </span>
          )}
        </div>
      </div>
    </button>
  );

  return (
    <main className="w-full flex flex-col bg-white lg:h-full lg:min-h-0 lg:overflow-hidden">
      {/* Compact Single-Row Toolbar */}
      <div className="shrink-0 px-3 sm:px-4 py-2.5 border-b border-[#C4D0CA] bg-white flex flex-wrap lg:flex-nowrap items-center gap-2">
        <div className="flex items-center gap-1.5 shrink-0">
          <button
            type="button"
            onClick={handleGoToday}
            className="h-9 px-2.5 rounded-[3px] border border-[#9FB0A8] bg-white hover:bg-[#F5F6F6] text-[12px] font-bold text-[#222222] cursor-pointer"
          >
            今日
          </button>
          <div className="inline-flex border border-[#9FB0A8] rounded-[3px] overflow-hidden bg-white">
            <button
              type="button"
              onClick={handlePrev}
              aria-label="前へ"
              className="h-9 w-8 inline-flex items-center justify-center hover:bg-[#F5F6F6] text-[#222222] cursor-pointer"
            >
              <ChevronLeft className="w-4 h-4" />
            </button>
            <button
              type="button"
              onClick={handleNext}
              aria-label="次へ"
              className="h-9 w-8 border-l border-[#9FB0A8] inline-flex items-center justify-center hover:bg-[#F5F6F6] text-[#222222] cursor-pointer"
            >
              <ChevronRight className="w-4 h-4" />
            </button>
          </div>
          <h1 className="text-[15px] sm:text-[17px] font-bold text-[#222222] pl-1 tabular-nums whitespace-nowrap">
            {headingText}
          </h1>
        </div>

        {/* Inline Quick-Add on xl+ */}
        <form
          onSubmit={handleQuickAdd}
          className="hidden xl:flex items-center gap-1.5 flex-1 min-w-[240px] max-w-[380px] ml-2"
        >
          <input
            type="text"
            value={quickAddText}
            onChange={(e) => setQuickAddText(e.target.value)}
            placeholder="クイック追加（例: 明日 14:00 会議）"
            className="glass-input flex-1 h-9 px-2.5 text-[12px] text-[#222222]"
          />
          <button
            type="submit"
            disabled={quickAdding || !quickAddText.trim()}
            className="h-9 px-2.5 rounded-[3px] border border-[var(--brand)] bg-white hover:bg-[var(--brand-tint)] text-[12px] font-bold text-[var(--brand)] cursor-pointer disabled:opacity-50 shrink-0"
          >
            追加
          </button>
        </form>

        <div className="flex items-center gap-1.5 ml-auto shrink-0">
          <div className="relative hidden md:block">
            <Search className="w-3.5 h-3.5 text-[#666666] absolute left-2.5 top-1/2 -translate-y-1/2 pointer-events-none" />
            <input
              type="text"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder="予定を検索"
              className="glass-input h-9 w-36 pl-8 pr-2 text-[12px] text-[#222222]"
            />
          </div>

          <div
            role="group"
            aria-label="カレンダー表示切替"
            className="inline-flex border border-[#9FB0A8] rounded-[3px] overflow-hidden bg-white"
          >
            {(
              [
                { key: 'month', label: '月' },
                { key: 'week', label: '週' },
                { key: 'day', label: '日' },
                { key: 'list', label: '一覧' },
              ] as Array<{ key: CalendarViewMode; label: string }>
            ).map((opt, idx) => (
              <button
                key={opt.key}
                type="button"
                onClick={() => setViewMode(opt.key)}
                className={`h-9 px-2.5 text-[12px] font-bold cursor-pointer inline-flex items-center gap-1 ${
                  idx > 0 ? 'border-l border-[#9FB0A8]' : ''
                } ${
                  viewMode === opt.key
                    ? 'bg-[var(--brand)] text-white'
                    : 'bg-white text-[#222222] hover:bg-[#F5F6F6]'
                }`}
              >
                {opt.key === 'list' ? <List className="w-3.5 h-3.5 hidden sm:block" /> : null}
                <span>{opt.label}</span>
              </button>
            ))}
          </div>

          <button
            type="button"
            onClick={() => setMobileFiltersOpen((v) => !v)}
            className={`lg:hidden h-9 w-9 rounded-[3px] border inline-flex items-center justify-center cursor-pointer ${
              mobileFiltersOpen || activeColors.length > 0 || searchQuery
                ? 'border-[var(--brand)] bg-[var(--brand-tint)] text-[var(--brand)]'
                : 'border-[#9FB0A8] bg-white text-[#222222]'
            }`}
            aria-label="フィルタ・検索"
            title="フィルタ・検索"
          >
            <Filter className="w-4 h-4" />
          </button>

          <input
            ref={icsInputRef}
            type="file"
            accept=".ics,text/calendar"
            className="hidden"
            onChange={(e) => void handleImportIcsFile(e.target.files?.[0] || null)}
          />
          <button
            type="button"
            onClick={() => icsInputRef.current?.click()}
            className="hidden sm:inline-flex h-9 w-9 lg:w-auto lg:px-2.5 rounded-[3px] border border-[#9FB0A8] bg-white hover:bg-[var(--brand-tint-soft)] text-[12px] font-bold text-[#222222] items-center justify-center gap-1 cursor-pointer"
            title=".icsファイルを読み込み"
            aria-label=".ics取込"
          >
            <Upload className="w-3.5 h-3.5 shrink-0" />
            <span className="hidden xl:inline">取込</span>
          </button>
          <button
            type="button"
            onClick={() => {
              api.downloadCalendarIcs(token).catch((err) => {
                setError(err instanceof Error ? err.message : '書き出しに失敗しました。');
              });
            }}
            className="hidden sm:inline-flex h-9 w-9 lg:w-auto lg:px-2.5 rounded-[3px] border border-[#9FB0A8] bg-white hover:bg-[var(--brand-tint-soft)] text-[12px] font-bold text-[#222222] items-center justify-center gap-1 cursor-pointer"
            title=".icsファイルを書き出し"
            aria-label=".ics書出"
          >
            <Download className="w-3.5 h-3.5 shrink-0" />
            <span className="hidden xl:inline">書出</span>
          </button>

          <button
            type="button"
            onClick={() => openNewEventModal(activeMobileDay)}
            className="hidden sm:inline-flex h-9 px-3 rounded-[3px] bg-[var(--brand)] hover:bg-[var(--brand-dark)] text-white text-[12px] font-bold items-center gap-1 cursor-pointer whitespace-nowrap"
          >
            <Plus className="w-3.5 h-3.5 shrink-0" />
            <span>予定</span>
          </button>
        </div>
      </div>

      {/* Collapsible Mobile Filter & Quick Add Bar */}
      {mobileFiltersOpen && (
        <div className="lg:hidden shrink-0 px-3 py-3 border-b border-[#C4D0CA] bg-[#F8FAF9] space-y-3">
          <form onSubmit={handleQuickAdd} className="flex items-center gap-1.5">
            <input
              type="text"
              value={quickAddText}
              onChange={(e) => setQuickAddText(e.target.value)}
              placeholder="例: 明日 14:00 定例会議"
              className="glass-input flex-1 h-9 px-2.5 text-[12px] text-[#222222]"
            />
            <button
              type="submit"
              disabled={quickAdding || !quickAddText.trim()}
              className="h-9 px-3 rounded-[3px] bg-[var(--brand)] text-white text-[12px] font-bold cursor-pointer disabled:opacity-50"
            >
              追加
            </button>
          </form>
          <div className="relative md:hidden">
            <Search className="w-3.5 h-3.5 text-[#666666] absolute left-2.5 top-1/2 -translate-y-1/2 pointer-events-none" />
            <input
              type="text"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder="予定を検索"
              className="glass-input w-full h-9 pl-8 pr-2.5 text-[12px] text-[#222222]"
            />
          </div>
          {renderFilterControls()}
          <div className="flex sm:hidden items-center gap-2 pt-1">
            <button
              type="button"
              onClick={() => icsInputRef.current?.click()}
              className="flex-1 h-9 rounded-[3px] border border-[#9FB0A8] bg-white text-[12px] font-bold text-[#222222] inline-flex items-center justify-center gap-1 cursor-pointer"
            >
              <Upload className="w-3.5 h-3.5" />
              .ics取込
            </button>
            <button
              type="button"
              onClick={() => {
                api.downloadCalendarIcs(token).catch((err) => {
                  setError(err instanceof Error ? err.message : '書き出しに失敗しました。');
                });
              }}
              className="flex-1 h-9 rounded-[3px] border border-[#9FB0A8] bg-white text-[12px] font-bold text-[#222222] inline-flex items-center justify-center gap-1 cursor-pointer"
            >
              <Download className="w-3.5 h-3.5" />
              .ics書出
            </button>
          </div>
        </div>
      )}

      {/* Slim Status Strip */}
      {(error || notice) && (
        <div className="shrink-0 px-3 sm:px-4 py-1.5 border-b border-[#DCE3DF] bg-[#F8FAF9] space-y-1">
          {error && (
            <div
              role="alert"
              className="px-3 py-1.5 rounded-[3px] border border-[#C83232] bg-white text-[12px] font-bold text-[#B02020] flex items-center justify-between gap-2"
            >
              <span>{error}</span>
              <button type="button" onClick={() => setError(null)} className="cursor-pointer px-1">
                ×
              </button>
            </div>
          )}
          {notice && (
            <div
              role="status"
              className="px-3 py-1.5 rounded-[3px] border border-[var(--brand)] bg-[var(--brand-tint)] text-[12px] font-bold text-[var(--brand)] flex items-center justify-between gap-2"
            >
              <span>{notice}</span>
              <button type="button" onClick={() => setNotice(null)} className="cursor-pointer px-1">
                ×
              </button>
            </div>
          )}
        </div>
      )}

      {/* Main 2-Pane Split (Desktop: exact viewport-fit, Mobile: zero horizontal scroll) */}
      <div className="flex-1 min-h-0 flex flex-col lg:flex-row lg:overflow-hidden bg-white">
        {/* Left Sidebar (Desktop) */}
        <aside className="hidden lg:flex w-[224px] shrink-0 border-r border-[#C4D0CA] bg-[#F8FAF9] flex-col overflow-y-auto p-3 space-y-4">
          {/* Mini Month Calendar */}
          <div className="border border-[#C4D0CA] rounded-[3px] bg-white p-2.5 space-y-1.5">
            <div className="text-[12px] font-bold text-[#222222] text-center tabular-nums">
              {cursorDate.getFullYear()}年{cursorDate.getMonth() + 1}月
            </div>
            <div className="grid grid-cols-7 gap-0.5 text-center text-[10px] font-bold text-[#666666]">
              {WEEKDAYS_JA.map((w) => (
                <div key={w}>{w}</div>
              ))}
            </div>
            <div className="grid grid-cols-7 gap-0.5">
              {monthCells.map((cell) => {
                const isToday = cell.ymd === todayYmd;
                const isSelected = cell.ymd === selectedYmd;
                const hasAny = getOccurrencesForDay(cell.ymd).length > 0;
                return (
                  <button
                    key={cell.ymd}
                    type="button"
                    onClick={() => {
                      setCursorDate(cell.date);
                      setSelectedYmd(cell.ymd);
                      if (viewMode === 'list') setViewMode('day');
                    }}
                    className={`h-6 rounded-[3px] text-[10px] tabular-nums flex flex-col items-center justify-center cursor-pointer ${
                      isToday
                        ? 'bg-[var(--brand)] text-white font-bold'
                        : isSelected
                          ? 'bg-[var(--brand-tint)] text-[var(--brand)] font-bold'
                          : cell.inMonth
                            ? 'text-[#222222] hover:bg-[#F5F6F6]'
                            : 'text-[#8B9793]'
                    }`}
                  >
                    <span>{cell.date.getDate()}</span>
                    {hasAny && !isToday && (
                      <span className="w-1 h-1 rounded-full bg-[var(--brand)] -mt-0.5" />
                    )}
                  </button>
                );
              })}
            </div>
          </div>

          {/* Filter Panel */}
          <div className="border border-[#C4D0CA] rounded-[3px] bg-white p-2.5">
            {renderFilterControls()}
          </div>

          {/* Upcoming 7 Days */}
          <div className="space-y-2">
            <div className="text-[11px] font-bold text-[#222222] px-0.5">直近7日間の予定</div>
            {upcoming7Days.length === 0 ? (
              <div className="text-[11px] text-[#666666] px-0.5">予定はありません。</div>
            ) : (
              <div className="space-y-1.5">
                {upcoming7Days.map((occ) => (
                  <button
                    key={occ.occKey}
                    type="button"
                    onClick={() => openEditEventModal(occ.event)}
                    className="w-full text-left p-2 rounded-[3px] border border-[#DCE3DF] bg-white hover:bg-[#EEF2F0] space-y-0.5 cursor-pointer"
                  >
                    <div className="flex items-center gap-1.5">
                      <span
                        className="w-2 h-2 rounded-[2px] shrink-0"
                        style={{ backgroundColor: occ.event.color }}
                      />
                      <span className="text-[11px] font-bold text-[#222222] truncate">
                        {occ.event.title}
                      </span>
                    </div>
                    <div className="text-[10px] text-[#666666] tabular-nums pl-3.5">
                      {occ.startYmd.slice(5)} {occ.event.allDay ? '終日' : occ.startTimeHm}
                    </div>
                  </button>
                ))}
              </div>
            )}
          </div>
        </aside>

        {/* Main Calendar Canvas */}
        <section className="flex-1 min-w-0 lg:min-h-0 flex flex-col lg:overflow-hidden bg-white">
          {loading ? (
            <div className="p-6 space-y-3">
              <div className="h-6 w-48 skeleton-glass" />
              <div className="h-72 w-full skeleton-glass" />
            </div>
          ) : viewMode === 'month' ? (
            <div className="flex-1 min-h-0 flex flex-col lg:overflow-hidden">
              {/* Desktop/Tablet: Equal-height 6-row viewport-fit Month Grid */}
              <div className="hidden sm:flex flex-1 min-h-0 flex-col overflow-hidden">
                <div className="shrink-0 grid grid-cols-7 border-b border-[#C4D0CA] bg-[var(--brand-tint-header)]">
                  {WEEKDAYS_JA.map((w, idx) => (
                    <div
                      key={w}
                      className={`py-1.5 px-2 text-center text-[11px] font-bold ${
                        idx > 0 ? 'border-l border-[#C4D0CA]' : ''
                      } ${
                        idx === 0 ? 'text-[#B02020]' : idx === 6 ? 'text-[#1B4965]' : 'text-[#222222]'
                      }`}
                    >
                      {w}
                    </div>
                  ))}
                </div>
                <div className="flex-1 min-h-0 grid grid-cols-7 grid-rows-6">
                  {monthCells.map((cell, i) => {
                    const dayOccs = getOccurrencesForDay(cell.ymd);
                    const dayDeadlines = getDeadlinesForDay(cell.ymd);
                    const isToday = cell.ymd === todayYmd;
                    const isDragTarget = dragOverYmd === cell.ymd;
                    const dow = cell.date.getDay();
                    const totalItems = dayOccs.length + dayDeadlines.length;
                    return (
                      <div
                        key={cell.ymd}
                        onClick={() => openNewEventModal(cell.ymd)}
                        onDragOver={(e) => {
                          e.preventDefault();
                          if (dragOverYmd !== cell.ymd) setDragOverYmd(cell.ymd);
                        }}
                        onDragLeave={() => {
                          if (dragOverYmd === cell.ymd) setDragOverYmd(null);
                        }}
                        onDrop={(e) => {
                          e.preventDefault();
                          void handleDropOnDay(cell.ymd);
                        }}
                        className={`min-h-[82px] lg:min-h-0 p-1 overflow-hidden flex flex-col gap-0.5 cursor-pointer transition-colors border-b border-[#DCE3DF] ${
                          i % 7 > 0 ? 'border-l border-[#DCE3DF]' : ''
                        } ${
                          isDragTarget
                            ? 'bg-[var(--brand-tint)] outline-2 outline-dashed outline-[var(--brand)] -outline-offset-2'
                            : cell.inMonth
                              ? 'bg-white hover:bg-[#F8FAF9]'
                              : 'bg-[#F5F6F6] hover:bg-[#ECEFED]'
                        }`}
                      >
                        <div className="shrink-0 flex items-center justify-between">
                          <span
                            className={`inline-flex items-center justify-center min-w-[20px] h-[20px] px-1 rounded-[3px] text-[11px] font-bold tabular-nums ${
                              isToday
                                ? 'bg-[var(--brand)] text-white'
                                : dow === 0
                                  ? 'text-[#B02020]'
                                  : dow === 6
                                    ? 'text-[#1B4965]'
                                    : 'text-[#222222]'
                            } ${!cell.inMonth && !isToday ? 'opacity-45' : ''}`}
                          >
                            {cell.date.getDate()}
                          </span>
                          {totalItems > 3 && (
                            <span className="text-[10px] font-bold text-[#666666] tabular-nums pr-0.5">
                              +{totalItems - 3}
                            </span>
                          )}
                        </div>
                        <div className="flex-1 min-h-0 overflow-hidden space-y-0.5">
                          {dayOccs.slice(0, 3).map((occ) => (
                            <button
                              key={occ.occKey}
                              type="button"
                              draggable={!occ.isRecurringInstance}
                              onDragStart={(e) => {
                                e.stopPropagation();
                                setDraggingEventId(occ.event.id);
                              }}
                              onDragEnd={() => {
                                setDraggingEventId(null);
                                setDragOverYmd(null);
                              }}
                              onClick={(e) => {
                                e.stopPropagation();
                                openEditEventModal(occ.event);
                              }}
                              className="w-full text-left px-1 py-0.5 rounded-[2px] text-[10px] leading-tight font-semibold text-white truncate block cursor-pointer hover:brightness-110"
                              style={{ backgroundColor: occ.event.color }}
                              title={`${occ.event.title}${occ.event.repeatRule !== 'none' ? '（繰り返し）' : ''}`}
                            >
                              {!occ.event.allDay && (
                                <span className="mr-1 tabular-nums opacity-90">
                                  {occ.startTimeHm}
                                </span>
                              )}
                              {occ.event.repeatRule !== 'none' ? '↻ ' : ''}
                              {occ.event.title}
                            </button>
                          ))}
                          {dayDeadlines.slice(0, Math.max(0, 3 - dayOccs.length)).map((dl) => (
                            <button
                              key={dl.surveyId}
                              type="button"
                              onClick={(e) => {
                                e.stopPropagation();
                                onNavigate(`/admin/surveys/${dl.surveyId}/edit`);
                              }}
                              className="w-full text-left px-1 py-0.5 rounded-[2px] border border-[#C83232] bg-white text-[10px] leading-tight font-bold text-[#B02020] truncate block cursor-pointer"
                              title={`受付期限: ${dl.title}`}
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

              {/* Mobile (< sm): Compact Dot Month Grid + Selected-Day Agenda (ZERO horizontal scroll) */}
              <div className="sm:hidden flex flex-col">
                <div className="grid grid-cols-7 border-b border-[#C4D0CA] bg-[var(--brand-tint-header)]">
                  {WEEKDAYS_JA.map((w, idx) => (
                    <div
                      key={w}
                      className={`py-1.5 text-center text-[11px] font-bold ${
                        idx === 0 ? 'text-[#B02020]' : idx === 6 ? 'text-[#1B4965]' : 'text-[#222222]'
                      }`}
                    >
                      {w}
                    </div>
                  ))}
                </div>
                <div className="grid grid-cols-7 border-b border-[#C4D0CA]">
                  {monthCells.map((cell, i) => {
                    const dayOccs = getOccurrencesForDay(cell.ymd);
                    const dayDls = getDeadlinesForDay(cell.ymd);
                    const isToday = cell.ymd === todayYmd;
                    const isSelected = cell.ymd === activeMobileDay;
                    const dow = cell.date.getDay();
                    return (
                      <button
                        key={cell.ymd}
                        type="button"
                        onClick={() => {
                          setSelectedYmd(cell.ymd);
                          setCursorDate(cell.date);
                        }}
                        className={`h-12 flex flex-col items-center justify-center gap-0.5 border-b border-[#EEF2F0] cursor-pointer ${
                          i % 7 > 0 ? 'border-l border-[#EEF2F0]' : ''
                        } ${
                          isSelected
                            ? 'bg-[var(--brand-tint)]'
                            : cell.inMonth
                              ? 'bg-white'
                              : 'bg-[#F5F6F6]'
                        }`}
                      >
                        <span
                          className={`w-6 h-6 rounded-[3px] text-[12px] font-bold tabular-nums inline-flex items-center justify-center ${
                            isToday
                              ? 'bg-[var(--brand)] text-white'
                              : isSelected
                                ? 'border border-[var(--brand)] text-[var(--brand)]'
                                : dow === 0
                                  ? 'text-[#B02020]'
                                  : dow === 6
                                    ? 'text-[#1B4965]'
                                    : 'text-[#222222]'
                          } ${!cell.inMonth && !isToday ? 'opacity-40' : ''}`}
                        >
                          {cell.date.getDate()}
                        </span>
                        <div className="flex items-center gap-0.5 h-1.5">
                          {dayOccs.slice(0, 3).map((o) => (
                            <span
                              key={o.occKey}
                              className="w-1.5 h-1.5 rounded-full"
                              style={{ backgroundColor: o.event.color }}
                            />
                          ))}
                          {dayDls.length > 0 && (
                            <span className="w-1.5 h-1.5 rounded-full bg-[#B02020]" />
                          )}
                        </div>
                      </button>
                    );
                  })}
                </div>

                {/* Selected Day Agenda */}
                <div className="p-3 space-y-2.5 pb-24">
                  <div className="flex items-center justify-between gap-2">
                    <h2 className="text-[14px] font-bold text-[#222222] tabular-nums">
                      {activeMobileDayDate.getMonth() + 1}月{activeMobileDayDate.getDate()}日（
                      {WEEKDAYS_JA[activeMobileDayDate.getDay()]}）
                    </h2>
                    <button
                      type="button"
                      onClick={() => openNewEventModal(activeMobileDay)}
                      className="h-8 px-2.5 rounded-[3px] border border-[var(--brand)] text-[var(--brand)] text-[12px] font-bold inline-flex items-center gap-1 cursor-pointer"
                    >
                      <Plus className="w-3.5 h-3.5" />
                      追加
                    </button>
                  </div>
                  {activeMobileOccs.length === 0 && activeMobileDeadlines.length === 0 ? (
                    <div className="py-5 text-center text-[12px] text-[#666666] border border-dashed border-[#C4D0CA] rounded-[3px]">
                      この日の予定はありません
                    </div>
                  ) : (
                    <div className="space-y-2">
                      {activeMobileOccs.map(renderAgendaCard)}
                      {activeMobileDeadlines.map((dl) => (
                        <button
                          key={dl.surveyId}
                          type="button"
                          onClick={() => onNavigate(`/admin/surveys/${dl.surveyId}/edit`)}
                          className="w-full text-left p-2.5 rounded-[3px] border border-[#C83232] bg-white text-[12px] font-bold text-[#B02020] cursor-pointer"
                        >
                          フォーム締切: {dl.title}
                        </button>
                      ))}
                    </div>
                  )}
                </div>
              </div>
            </div>
          ) : viewMode === 'week' ? (
            <div className="flex-1 min-h-0 flex flex-col lg:overflow-hidden">
              {/* Mobile (< sm): 7-day Strip + Day Agenda */}
              <div className="sm:hidden flex flex-col pb-24">
                <div className="grid grid-cols-7 border-b border-[#C4D0CA] bg-[#F8FAF9]">
                  {weekDays.map((day) => {
                    const isSelected = day.ymd === activeMobileDay;
                    const isToday = day.ymd === todayYmd;
                    const hasAny =
                      getOccurrencesForDay(day.ymd).length > 0 ||
                      getDeadlinesForDay(day.ymd).length > 0;
                    const dow = day.date.getDay();
                    return (
                      <button
                        key={day.ymd}
                        type="button"
                        onClick={() => {
                          setSelectedYmd(day.ymd);
                          setCursorDate(day.date);
                        }}
                        className={`py-2 flex flex-col items-center gap-1 cursor-pointer ${
                          isSelected ? 'bg-[var(--brand)] text-white' : 'text-[#222222]'
                        }`}
                      >
                        <span
                          className={`text-[10px] font-bold ${
                            isSelected
                              ? 'text-white'
                              : dow === 0
                                ? 'text-[#B02020]'
                                : dow === 6
                                  ? 'text-[#1B4965]'
                                  : 'text-[#666666]'
                          }`}
                        >
                          {WEEKDAYS_JA[dow]}
                        </span>
                        <span
                          className={`text-[13px] font-bold tabular-nums ${
                            isToday && !isSelected ? 'text-[var(--brand)] underline' : ''
                          }`}
                        >
                          {day.date.getDate()}
                        </span>
                        <span
                          className={`w-1.5 h-1.5 rounded-full ${
                            hasAny ? (isSelected ? 'bg-white' : 'bg-[var(--brand)]') : 'bg-transparent'
                          }`}
                        />
                      </button>
                    );
                  })}
                </div>
                <div className="p-3 space-y-2">
                  <div className="flex items-center justify-between">
                    <span className="text-[13px] font-bold text-[#222222] tabular-nums">
                      {activeMobileDayDate.getMonth() + 1}月{activeMobileDayDate.getDate()}日の予定
                    </span>
                    <button
                      type="button"
                      onClick={() => openNewEventModal(activeMobileDay)}
                      className="h-8 px-2.5 rounded-[3px] border border-[var(--brand)] text-[var(--brand)] text-[12px] font-bold inline-flex items-center gap-1 cursor-pointer"
                    >
                      <Plus className="w-3.5 h-3.5" />
                      追加
                    </button>
                  </div>
                  {activeMobileOccs.length === 0 && activeMobileDeadlines.length === 0 ? (
                    <div className="py-6 text-center text-[12px] text-[#666666] border border-dashed border-[#C4D0CA] rounded-[3px]">
                      予定はありません
                    </div>
                  ) : (
                    <>
                      {activeMobileOccs.map(renderAgendaCard)}
                      {activeMobileDeadlines.map((dl) => (
                        <button
                          key={dl.surveyId}
                          type="button"
                          onClick={() => onNavigate(`/admin/surveys/${dl.surveyId}/edit`)}
                          className="w-full text-left p-2.5 rounded-[3px] border border-[#C83232] bg-white text-[12px] font-bold text-[#B02020] cursor-pointer"
                        >
                          フォーム締切: {dl.title}
                        </button>
                      ))}
                    </>
                  )}
                </div>
              </div>

              {/* Desktop/Tablet: Fixed Header + All-day + Scrollable Hourly Grid */}
              <div className="hidden sm:flex flex-1 min-h-0 flex-col overflow-hidden">
                <div className="shrink-0 grid grid-cols-[48px_repeat(7,minmax(0,1fr))] border-b border-[#C4D0CA] bg-[var(--brand-tint-header)]">
                  <div className="p-1.5 text-[10px] font-bold text-[#666666] flex items-end justify-center">
                    終日
                  </div>
                  {weekDays.map((day) => {
                    const isToday = day.ymd === todayYmd;
                    const dow = day.date.getDay();
                    return (
                      <div
                        key={day.ymd}
                        onDragOver={(e) => {
                          e.preventDefault();
                          setDragOverYmd(day.ymd);
                        }}
                        onDrop={(e) => {
                          e.preventDefault();
                          void handleDropOnDay(day.ymd);
                        }}
                        className={`p-1.5 border-l border-[#C4D0CA] text-center ${
                          isToday ? 'bg-[var(--brand-tint)]' : ''
                        }`}
                      >
                        <div
                          className={`text-[11px] font-bold ${
                            dow === 0 ? 'text-[#B02020]' : dow === 6 ? 'text-[#1B4965]' : 'text-[#222222]'
                          }`}
                        >
                          {WEEKDAYS_JA[dow]} {day.date.getDate()}
                        </div>
                        <div className="mt-0.5 space-y-0.5">
                          {getOccurrencesForDay(day.ymd)
                            .filter((o) => o.event.allDay)
                            .map((occ) => (
                              <button
                                key={occ.occKey}
                                type="button"
                                onClick={() => openEditEventModal(occ.event)}
                                className="w-full text-left px-1 py-0.5 rounded-[2px] text-[10px] font-semibold text-white truncate block cursor-pointer"
                                style={{ backgroundColor: occ.event.color }}
                              >
                                {occ.event.title}
                              </button>
                            ))}
                          {getDeadlinesForDay(day.ymd).map((dl) => (
                            <button
                              key={dl.surveyId}
                              type="button"
                              onClick={() => onNavigate(`/admin/surveys/${dl.surveyId}/edit`)}
                              className="w-full text-left px-1 py-0.5 rounded-[2px] border border-[#C83232] bg-white text-[10px] font-bold text-[#B02020] truncate block cursor-pointer"
                            >
                              締切: {dl.title}
                            </button>
                          ))}
                        </div>
                      </div>
                    );
                  })}
                </div>

                <div className="flex-1 min-h-0 overflow-y-auto divide-y divide-[#DCE3DF]">
                  {DAY_HOURS.map((hour) => (
                    <div key={hour} className="grid grid-cols-[48px_repeat(7,minmax(0,1fr))] min-h-[46px]">
                      <div className="pr-1.5 pt-1 text-right text-[10px] text-[#666666] tabular-nums bg-[#F8FAF9]">
                        {pad2(hour)}:00
                      </div>
                      {weekDays.map((day) => {
                        const slotOccs = getOccurrencesForDay(day.ymd).filter((occ) => {
                          if (occ.event.allDay) return false;
                          const h = Number(occ.startTimeHm.slice(0, 2));
                          return h === hour;
                        });
                        return (
                          <div
                            key={`${day.ymd}-${hour}`}
                            onClick={() => openNewEventModal(day.ymd, hour)}
                            onDragOver={(e) => e.preventDefault()}
                            onDrop={(e) => {
                              e.preventDefault();
                              void handleDropOnDay(day.ymd);
                            }}
                            className="border-l border-[#DCE3DF] p-0.5 space-y-0.5 hover:bg-[#F8FAF9] cursor-pointer"
                          >
                            {slotOccs.map((occ) => (
                              <button
                                key={occ.occKey}
                                type="button"
                                draggable={!occ.isRecurringInstance}
                                onDragStart={(e) => {
                                  e.stopPropagation();
                                  setDraggingEventId(occ.event.id);
                                }}
                                onClick={(e) => {
                                  e.stopPropagation();
                                  openEditEventModal(occ.event);
                                }}
                                className="w-full text-left px-1.5 py-0.5 rounded-[2px] text-[10px] font-semibold text-white truncate block cursor-pointer"
                                style={{ backgroundColor: occ.event.color }}
                              >
                                {occ.startTimeHm} {occ.event.title}
                              </button>
                            ))}
                          </div>
                        );
                      })}
                    </div>
                  ))}
                </div>
              </div>
            </div>
          ) : viewMode === 'day' ? (
            <div className="flex-1 min-h-0 flex flex-col lg:overflow-hidden">
              <div className="shrink-0 px-3 sm:px-4 py-2 border-b border-[#C4D0CA] bg-[var(--brand-tint-header)] flex items-center justify-between gap-2">
                <span className="text-[13px] font-bold text-[#222222] tabular-nums">
                  {cursorDate.getFullYear()}年{cursorDate.getMonth() + 1}月{cursorDate.getDate()}日（
                  {WEEKDAYS_JA[cursorDate.getDay()]}）
                </span>
                <button
                  type="button"
                  onClick={() => openNewEventModal(cursorYmd)}
                  className="h-8 px-2.5 rounded-[3px] border border-[var(--brand)] bg-white text-[12px] font-bold text-[var(--brand)] cursor-pointer"
                >
                  + 予定追加
                </button>
              </div>
              {/* All-day row */}
              {(getOccurrencesForDay(cursorYmd).some((o) => o.event.allDay) ||
                getDeadlinesForDay(cursorYmd).length > 0) && (
                <div className="shrink-0 px-3 py-2 border-b border-[#DCE3DF] bg-[#F8FAF9] flex flex-wrap gap-1.5">
                  <span className="text-[11px] font-bold text-[#666666] mr-1">終日:</span>
                  {getOccurrencesForDay(cursorYmd)
                    .filter((o) => o.event.allDay)
                    .map((occ) => (
                      <button
                        key={occ.occKey}
                        type="button"
                        onClick={() => openEditEventModal(occ.event)}
                        className="px-2 py-0.5 rounded-[3px] text-[11px] font-bold text-white cursor-pointer"
                        style={{ backgroundColor: occ.event.color }}
                      >
                        {occ.event.title}
                      </button>
                    ))}
                  {getDeadlinesForDay(cursorYmd).map((dl) => (
                    <button
                      key={dl.surveyId}
                      type="button"
                      onClick={() => onNavigate(`/admin/surveys/${dl.surveyId}/edit`)}
                      className="px-2 py-0.5 rounded-[3px] border border-[#C83232] bg-white text-[11px] font-bold text-[#B02020] cursor-pointer"
                    >
                      締切: {dl.title}
                    </button>
                  ))}
                </div>
              )}
              <div className="flex-1 min-h-0 overflow-y-auto divide-y divide-[#DCE3DF] pb-20 lg:pb-0">
                {DAY_HOURS.map((hour) => {
                  const slotOccs = getOccurrencesForDay(cursorYmd).filter((occ) => {
                    if (occ.event.allDay) return false;
                    return Number(occ.startTimeHm.slice(0, 2)) === hour;
                  });
                  return (
                    <div
                      key={hour}
                      onClick={() => openNewEventModal(cursorYmd, hour)}
                      className="grid grid-cols-[58px_1fr] min-h-[50px] hover:bg-[#F8FAF9] cursor-pointer"
                    >
                      <div className="pr-2 pt-1.5 text-right text-[11px] text-[#666666] tabular-nums bg-[#F8FAF9] border-r border-[#DCE3DF]">
                        {pad2(hour)}:00
                      </div>
                      <div className="p-1.5 space-y-1">
                        {slotOccs.map((occ) => (
                          <button
                            key={occ.occKey}
                            type="button"
                            onClick={(e) => {
                              e.stopPropagation();
                              openEditEventModal(occ.event);
                            }}
                            className="w-full text-left px-2.5 py-1.5 rounded-[3px] text-[12px] font-bold text-white flex items-center justify-between gap-2 cursor-pointer"
                            style={{ backgroundColor: occ.event.color }}
                          >
                            <span className="truncate">
                              {occ.startTimeHm}〜{occ.endTimeHm} {occ.event.title}
                            </span>
                            {occ.event.location && (
                              <span className="text-[11px] opacity-90 shrink-0 truncate max-w-[40%]">
                                {occ.event.location}
                              </span>
                            )}
                          </button>
                        ))}
                      </div>
                    </div>
                  );
                })}
              </div>
            </div>
          ) : (
            /* List / Agenda View */
            <div className="flex-1 min-h-0 overflow-y-auto p-3 sm:p-4 space-y-4 pb-24 lg:pb-6">
              {listGrouped.length === 0 ? (
                <div className="py-12 text-center space-y-2 border border-dashed border-[#C4D0CA] rounded-[3px]">
                  <CalendarIcon className="w-7 h-7 mx-auto text-[#8B9793]" />
                  <p className="text-[13px] font-bold text-[#222222]">表示する予定がありません</p>
                  <p className="text-[12px] text-[#666666]">
                    「+ 予定」ボタンやクイック追加から予定を登録できます。
                  </p>
                </div>
              ) : (
                listGrouped.map(([ymd, group]) => {
                  const d = parseYmd(ymd);
                  const isToday = ymd === todayYmd;
                  return (
                    <div key={ymd} className="space-y-2">
                      <div className="flex items-center gap-2 pb-1 border-b border-[#DCE3DF]">
                        <span
                          className={`text-[13px] font-bold tabular-nums ${
                            isToday ? 'text-[var(--brand)]' : 'text-[#222222]'
                          }`}
                        >
                          {d.getFullYear()}年{d.getMonth() + 1}月{d.getDate()}日（
                          {WEEKDAYS_JA[d.getDay()]}）
                        </span>
                        {isToday && (
                          <span className="px-1.5 py-0.5 rounded-[3px] bg-[var(--brand)] text-white text-[10px] font-bold">
                            今日
                          </span>
                        )}
                      </div>
                      <div className="space-y-1.5">
                        {group.occs.map(renderAgendaCard)}
                        {group.dls.map((dl) => (
                          <button
                            key={dl.surveyId}
                            type="button"
                            onClick={() => onNavigate(`/admin/surveys/${dl.surveyId}/edit`)}
                            className="w-full text-left p-2.5 rounded-[3px] border border-[#C83232] bg-white text-[12px] font-bold text-[#B02020] cursor-pointer"
                          >
                            フォーム締切: {dl.title}
                          </button>
                        ))}
                      </div>
                    </div>
                  );
                })
              )}
            </div>
          )}
        </section>
      </div>

      {/* Mobile Floating Add Event Button */}
      {!modalOpen && (
        <button
          type="button"
          onClick={() => openNewEventModal(activeMobileDay)}
          aria-label="予定を追加"
          className="sm:hidden fixed bottom-5 right-5 z-30 h-12 px-4 rounded-[3px] bg-[var(--brand)] hover:bg-[var(--brand-dark)] text-white text-[13px] font-bold shadow-lg inline-flex items-center gap-1.5 cursor-pointer"
        >
          <Plus className="w-4 h-4" />
          <span>予定</span>
        </button>
      )}

      {/* Event Create/Edit Modal (Full-screen on mobile) */}
      {modalOpen && (
        <div
          role="dialog"
          aria-modal="true"
          aria-label={editingId ? '予定の編集' : '予定の作成'}
          className="fixed inset-0 z-50 bg-black/45 flex items-center justify-center sm:p-4"
        >
          <form
            onSubmit={handleSaveEvent}
            className="w-full h-dvh sm:h-auto sm:max-w-lg sm:max-h-[90dvh] bg-white sm:border border-[#9FB0A8] sm:rounded-[3px] flex flex-col overflow-hidden"
          >
            <div className="h-12 px-4 border-b border-[#C4D0CA] bg-white flex items-center justify-between gap-2 shrink-0">
              <span className="text-[14px] font-bold text-[#222222]">
                {editingId ? '予定を編集' : '新しい予定を追加'}
              </span>
              <button
                type="button"
                onClick={() => setModalOpen(false)}
                className="h-9 w-9 inline-flex items-center justify-center rounded-[3px] hover:bg-[#F5F6F6] text-[#222222] cursor-pointer"
                aria-label="閉じる"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="p-4 space-y-3.5 overflow-y-auto flex-1 min-h-0">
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
                  required
                  value={formTitle}
                  onChange={(e) => setFormTitle(e.target.value)}
                  placeholder="例: 定例ミーティング"
                  className="glass-input w-full h-10 sm:h-9 px-3 text-[13px] text-[#222222]"
                />
              </div>

              <label className="inline-flex items-center gap-2 text-[12px] font-semibold text-[#222222] cursor-pointer">
                <input
                  type="checkbox"
                  checked={formAllDay}
                  onChange={(e) => setFormAllDay(e.target.checked)}
                  className="w-4 h-4 accent-[var(--brand)]"
                />
                <span>終日の予定</span>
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
                      const v = e.target.value;
                      setFormStartDate(v);
                      if (!formEndDate || formEndDate < v) setFormEndDate(v);
                    }}
                    className="glass-input w-full h-10 sm:h-9 px-2.5 text-[13px] text-[#222222]"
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
                      className="glass-input w-full h-10 sm:h-9 px-2.5 text-[13px] text-[#222222]"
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
                    className="glass-input w-full h-10 sm:h-9 px-2.5 text-[13px] text-[#222222]"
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
                      className="glass-input w-full h-10 sm:h-9 px-2.5 text-[13px] text-[#222222]"
                    />
                  </div>
                )}
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div className="space-y-1">
                  <label htmlFor="ev-repeat" className="block text-[12px] font-bold text-[#222222]">
                    繰り返し
                  </label>
                  <select
                    id="ev-repeat"
                    value={formRepeatRule}
                    onChange={(e) => setFormRepeatRule(e.target.value as CalendarRepeatRule)}
                    className="glass-input w-full h-10 sm:h-9 px-2.5 text-[13px] text-[#222222]"
                  >
                    {REPEAT_OPTIONS.map((o) => (
                      <option key={o.value} value={o.value}>
                        {o.label}
                      </option>
                    ))}
                  </select>
                </div>
                <div className="space-y-1">
                  <label htmlFor="ev-reminder" className="block text-[12px] font-bold text-[#222222]">
                    通知（リマインダー）
                  </label>
                  <select
                    id="ev-reminder"
                    value={formReminderMinutes}
                    onChange={(e) => setFormReminderMinutes(e.target.value)}
                    className="glass-input w-full h-10 sm:h-9 px-2.5 text-[13px] text-[#222222]"
                  >
                    {REMINDER_OPTIONS.map((o) => (
                      <option key={o.value} value={o.value}>
                        {o.label}
                      </option>
                    ))}
                  </select>
                </div>
              </div>

              {formRepeatRule !== 'none' && (
                <div className="space-y-1">
                  <label htmlFor="ev-repeat-until" className="block text-[12px] font-bold text-[#222222]">
                    繰り返し終了日（任意）
                  </label>
                  <input
                    id="ev-repeat-until"
                    type="date"
                    value={formRepeatUntil}
                    onChange={(e) => setFormRepeatUntil(e.target.value)}
                    className="glass-input w-full h-10 sm:h-9 px-2.5 text-[13px] text-[#222222]"
                  />
                </div>
              )}

              <div className="space-y-1">
                <label htmlFor="ev-location" className="block text-[12px] font-bold text-[#222222]">
                  場所・オンラインURL
                </label>
                <input
                  id="ev-location"
                  type="text"
                  value={formLocation}
                  onChange={(e) => setFormLocation(e.target.value)}
                  placeholder="例: 本社3F会議室 / Zoom"
                  className="glass-input w-full h-10 sm:h-9 px-3 text-[13px] text-[#222222]"
                />
              </div>

              <div className="space-y-1.5">
                <span className="block text-[12px] font-bold text-[#222222]">カテゴリ</span>
                <div className="flex flex-wrap gap-1.5">
                  {CATEGORY_PRESETS.map((cat) => (
                    <button
                      key={cat}
                      type="button"
                      onClick={() => setFormCategory((prev) => (prev === cat ? '' : cat))}
                      className={`h-7 px-2 rounded-[3px] border text-[11px] font-semibold cursor-pointer ${
                        formCategory === cat
                          ? 'border-[var(--brand)] bg-[var(--brand)] text-white'
                          : 'border-[#C4D0CA] bg-white text-[#222222]'
                      }`}
                    >
                      {cat}
                    </button>
                  ))}
                </div>
              </div>

              <div className="space-y-1.5">
                <span className="block text-[12px] font-bold text-[#222222]">ラベルカラー</span>
                <div className="flex flex-wrap gap-1.5">
                  {EVENT_COLORS.map((c) => (
                    <button
                      key={c.hex}
                      type="button"
                      onClick={() => setFormColor(c.hex)}
                      aria-label={c.label}
                      className={`h-8 px-2 rounded-[3px] border text-[11px] font-semibold inline-flex items-center gap-1.5 cursor-pointer ${
                        formColor.toUpperCase() === c.hex.toUpperCase()
                          ? 'border-[#222222] bg-[#EEF2F0] text-[#222222]'
                          : 'border-[#C4D0CA] bg-white text-[#222222]'
                      }`}
                    >
                      <span
                        className="w-3 h-3 rounded-[2px]"
                        style={{ backgroundColor: c.hex }}
                        aria-hidden="true"
                      />
                      {c.label}
                    </button>
                  ))}
                </div>
              </div>

              <div className="space-y-1">
                <label htmlFor="ev-desc" className="block text-[12px] font-bold text-[#222222]">
                  メモ
                </label>
                <textarea
                  id="ev-desc"
                  rows={3}
                  value={formDescription}
                  onChange={(e) => setFormDescription(e.target.value)}
                  className="glass-input w-full px-3 py-2 text-[13px] text-[#222222]"
                />
              </div>
            </div>

            <div className="p-3 border-t border-[#C4D0CA] bg-[#F8FAF9] flex flex-wrap items-center justify-between gap-2 shrink-0">
              <div className="flex items-center gap-1.5">
                {editingId && (
                  <>
                    <button
                      type="button"
                      onClick={() => {
                        const target = events.find((item) => item.id === editingId);
                        if (target) setDeleteTarget(target);
                      }}
                      className="h-10 sm:h-9 px-2.5 rounded-[3px] border border-[#C83232] bg-white text-[12px] font-bold text-[#B02020] inline-flex items-center gap-1 cursor-pointer"
                      aria-label="削除"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                      <span className="hidden sm:inline">削除</span>
                    </button>
                    <button
                      type="button"
                      onClick={handleDuplicateEvent}
                      className="h-10 sm:h-9 px-2.5 rounded-[3px] border border-[#9FB0A8] bg-white text-[12px] font-bold text-[#222222] inline-flex items-center gap-1 cursor-pointer"
                      aria-label="複製"
                    >
                      <Copy className="w-3.5 h-3.5" />
                      <span className="hidden sm:inline">複製</span>
                    </button>
                  </>
                )}
                {formTitle.trim() && (
                  <button
                    type="button"
                    onClick={handleShareByMail}
                    className="h-10 sm:h-9 px-2.5 rounded-[3px] border border-[#9FB0A8] bg-white text-[12px] font-bold text-[#222222] inline-flex items-center gap-1 cursor-pointer"
                    aria-label="メールで共有"
                  >
                    <Mail className="w-3.5 h-3.5" />
                    <span className="hidden sm:inline">メール共有</span>
                  </button>
                )}
              </div>

              <div className="flex items-center gap-1.5 ml-auto">
                <button
                  type="button"
                  disabled={saving}
                  onClick={() => setModalOpen(false)}
                  className="h-10 sm:h-9 px-3 rounded-[3px] border border-[#9FB0A8] bg-white text-[12px] font-bold text-[#222222] cursor-pointer"
                >
                  閉じる
                </button>
                <button
                  type="submit"
                  disabled={saving}
                  className="h-10 sm:h-9 px-4 rounded-[3px] bg-[var(--brand)] hover:bg-[var(--brand-dark)] text-white text-[12px] font-bold cursor-pointer disabled:opacity-60"
                >
                  {saving ? '保存中...' : editingId ? '更新する' : '追加する'}
                </button>
              </div>
            </div>
          </form>
        </div>
      )}

      {/* Confirm Delete Modal */}
      {deleteTarget && (
        <div
          role="dialog"
          aria-modal="true"
          aria-label="予定削除の確認"
          className="fixed inset-0 z-50 bg-black/45 flex items-center justify-center p-4"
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
