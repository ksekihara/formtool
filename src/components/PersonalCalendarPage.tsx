import { useCallback, useEffect, useMemo, useRef, useState, type FormEvent, type PointerEvent as ReactPointerEvent } from 'react';
import { TopLoadingTrigger } from './TopLoadingBar';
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
  Printer,
  Repeat,
  Search,
  Trash2,
  Upload,
  X,
} from 'lucide-react';
import { openPrintDialog } from './PrintDialog';
import { api } from '../lib/api';
import { useUiPreferences } from '../lib/uiPreferences';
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

const GRID_START_HOUR = 6;
const GRID_END_HOUR = 23; // 06:00 .. 23:00
const HOUR_HEIGHT_PX = 48; // 24px per 30 minutes
const SNAP_MINUTES = 30;
const DAY_HOURS = Array.from({ length: GRID_END_HOUR - GRID_START_HOUR }, (_, i) => i + GRID_START_HOUR);
const GRID_START_MIN = GRID_START_HOUR * 60;
const GRID_END_MIN = GRID_END_HOUR * 60;
const GRID_TOTAL_HEIGHT = DAY_HOURS.length * HOUR_HEIGHT_PX;

function minutesToHm(totalMinutes: number): string {
  const clamped = Math.max(0, Math.min(24 * 60 - 1, Math.round(totalMinutes)));
  const hh = Math.floor(clamped / 60);
  const mm = clamped % 60;
  return `${pad2(hh)}:${pad2(mm)}`;
}

function hmToMinutes(hm: string): number {
  const [hStr, mStr] = hm.split(':');
  const h = Number(hStr);
  const m = Number(mStr);
  if (Number.isNaN(h) || Number.isNaN(m)) return 9 * 60;
  return h * 60 + m;
}

function formatDurationJa(minutes: number): string {
  const m = Math.max(0, Math.round(minutes));
  const h = Math.floor(m / 60);
  const r = m % 60;
  if (h > 0 && r > 0) return `${h}時間${r}分`;
  if (h > 0) return `${h}時間`;
  return `${r}分`;
}

function snapMinutesFloor(rawMin: number): number {
  const clamped = Math.max(GRID_START_MIN, Math.min(GRID_END_MIN - SNAP_MINUTES, rawMin));
  return Math.floor(clamped / SNAP_MINUTES) * SNAP_MINUTES;
}

function snapMinutesRound(rawMin: number): number {
  const clamped = Math.max(GRID_START_MIN, Math.min(GRID_END_MIN, rawMin));
  return Math.round(clamped / SNAP_MINUTES) * SNAP_MINUTES;
}

function yOffsetToMinutes(offsetY: number): number {
  const raw = GRID_START_MIN + (offsetY / HOUR_HEIGHT_PX) * 60;
  return snapMinutesFloor(raw);
}

interface PositionedTimedOcc {
  occ: ExpandedOccurrence;
  startMin: number;
  endMin: number;
  col: number;
  totalCols: number;
}

function computeOverlapLayout(occs: ExpandedOccurrence[]): PositionedTimedOcc[] {
  const items = occs
    .map((occ) => {
      const startMin = hmToMinutes(occ.startTimeHm);
      let endMin = hmToMinutes(occ.endTimeHm);
      if (occ.endYmd > occ.startYmd) endMin = 24 * 60;
      if (endMin <= startMin) endMin = startMin + 30;
      return { occ, startMin, endMin };
    })
    .filter((it) => it.endMin > GRID_START_MIN && it.startMin < GRID_END_MIN)
    .sort((a, b) => a.startMin - b.startMin || b.endMin - a.endMin);

  const clusters: Array<Array<{ occ: ExpandedOccurrence; startMin: number; endMin: number }>> = [];
  let currentCluster: Array<{ occ: ExpandedOccurrence; startMin: number; endMin: number }> = [];
  let clusterEnd = -1;

  for (const item of items) {
    if (currentCluster.length === 0 || item.startMin < clusterEnd) {
      currentCluster.push(item);
      clusterEnd = Math.max(clusterEnd, item.endMin);
    } else {
      clusters.push(currentCluster);
      currentCluster = [item];
      clusterEnd = item.endMin;
    }
  }
  if (currentCluster.length > 0) clusters.push(currentCluster);

  const result: PositionedTimedOcc[] = [];
  for (const cluster of clusters) {
    const colEnds: number[] = [];
    const placed: Array<{ occ: ExpandedOccurrence; startMin: number; endMin: number; col: number }> = [];
    for (const item of cluster) {
      let col = colEnds.findIndex((end) => end <= item.startMin);
      if (col === -1) {
        col = colEnds.length;
        colEnds.push(item.endMin);
      } else {
        colEnds[col] = item.endMin;
      }
      placed.push({ ...item, col });
    }
    const totalCols = Math.max(1, colEnds.length);
    for (const p of placed) {
      result.push({ ...p, totalCols });
    }
  }
  return result;
}

type TimeDragState =
  | {
      kind: 'create';
      ymd: string;
      anchorMin: number;
      currentMin: number;
      startY: number;
      moved: boolean;
    }
  | {
      kind: 'move';
      event: CalendarEventItem;
      originYmd: string;
      targetYmd: string;
      grabOffsetMin: number;
      durationMin: number;
      targetStartMin: number;
      startX: number;
      startY: number;
      moved: boolean;
    }
  | {
      kind: 'resize';
      event: CalendarEventItem;
      ymd: string;
      startMin: number;
      targetEndMin: number;
      moved: boolean;
    };

interface MonthRangeDragState {
  anchorYmd: string;
  currentYmd: string;
  moved: boolean;
}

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
  const [prefs, updatePrefs] = useUiPreferences();
  const todayYmd = useMemo(() => toYmd(new Date()), []);
  const viewMode = prefs.calendarViewMode;
  const setViewMode = (val: CalendarViewMode) => updatePrefs(() => ({ calendarViewMode: val }));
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

  // Google Calendar-style drag-to-create / move / resize
  const [timeDrag, setTimeDrag] = useState<TimeDragState | null>(null);
  const timeDragRef = useRef<TimeDragState | null>(null);
  timeDragRef.current = timeDrag;
  const [monthRangeDrag, setMonthRangeDrag] = useState<MonthRangeDragState | null>(null);
  const monthRangeDragRef = useRef<MonthRangeDragState | null>(null);
  monthRangeDragRef.current = monthRangeDrag;
  const timeGridScrollRef = useRef<HTMLDivElement | null>(null);
  const weekGridBodyRef = useRef<HTMLDivElement | null>(null);
  const dayGridBodyRef = useRef<HTMLDivElement | null>(null);
  const titleInputRef = useRef<HTMLInputElement | null>(null);
  const longPressTimerRef = useRef<number | null>(null);
  const suppressNextClickRef = useRef(false);

  // Live current time indicator
  const [nowMinutes, setNowMinutes] = useState<number>(() => {
    const d = new Date();
    return d.getHours() * 60 + d.getMinutes();
  });
  useEffect(() => {
    const id = window.setInterval(() => {
      const d = new Date();
      setNowMinutes(d.getHours() * 60 + d.getMinutes());
    }, 60000);
    return () => window.clearInterval(id);
  }, []);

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

  // Smooth directional slide animation + touch swipe navigation (tablet & mobile)
  const [slideState, setSlideState] = useState<{ dir: 'next' | 'prev' | 'fade'; nonce: number }>({
    dir: 'fade',
    nonce: 0,
  });
  const touchSwipeStartRef = useRef<{ x: number; y: number; time: number } | null>(null);
  const touchLongPressStartRef = useRef<{ x: number; y: number } | null>(null);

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

  const openNewEventModal = useCallback(
    (
      dateYmd: string,
      opts?: {
        startHour?: number;
        startTime?: string;
        endTime?: string;
        endDate?: string;
        allDay?: boolean;
      }
    ) => {
      const allDay = Boolean(opts?.allDay);
      const startTime =
        opts?.startTime ??
        (opts?.startHour !== undefined ? `${pad2(opts.startHour)}:00` : '09:00');
      const endTime =
        opts?.endTime ??
        (opts?.startHour !== undefined
          ? `${pad2(Math.min(23, opts.startHour + 1))}:00`
          : '10:00');
      setEditingId(null);
      setFormTitle('');
      setFormAllDay(allDay);
      setFormStartDate(dateYmd);
      setFormEndDate(opts?.endDate || dateYmd);
      setFormStartTime(startTime);
      setFormEndTime(endTime);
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
      window.setTimeout(() => titleInputRef.current?.focus(), 40);
    },
    []
  );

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

  const handlePrev = useCallback(() => {
    setSlideState((prev) => ({ dir: 'prev', nonce: prev.nonce + 1 }));
    setCursorDate((prev) => {
      const next = new Date(prev);
      if (viewMode === 'day') next.setDate(next.getDate() - 1);
      else if (viewMode === 'week') next.setDate(next.getDate() - 7);
      else next.setMonth(next.getMonth() - 1);
      setSelectedYmd(toYmd(next));
      return next;
    });
  }, [viewMode]);

  const handleNext = useCallback(() => {
    setSlideState((prev) => ({ dir: 'next', nonce: prev.nonce + 1 }));
    setCursorDate((prev) => {
      const next = new Date(prev);
      if (viewMode === 'day') next.setDate(next.getDate() + 1);
      else if (viewMode === 'week') next.setDate(next.getDate() + 7);
      else next.setMonth(next.getMonth() + 1);
      setSelectedYmd(toYmd(next));
      return next;
    });
  }, [viewMode]);

  const handleGoToday = () => {
    const now = new Date();
    setSlideState((prev) => ({ dir: 'fade', nonce: prev.nonce + 1 }));
    setCursorDate(now);
    setSelectedYmd(toYmd(now));
  };

  const handleCanvasTouchStart = (e: React.TouchEvent<HTMLElement>) => {
    if (e.touches.length !== 1 || timeDrag || monthRangeDrag || draggingEventId) {
      touchSwipeStartRef.current = null;
      return;
    }
    const t = e.touches[0];
    touchSwipeStartRef.current = { x: t.clientX, y: t.clientY, time: Date.now() };
  };

  const handleCanvasTouchEnd = (e: React.TouchEvent<HTMLElement>) => {
    const start = touchSwipeStartRef.current;
    touchSwipeStartRef.current = null;
    if (!start || viewMode === 'list' || timeDrag || monthRangeDrag || draggingEventId) return;
    if (e.changedTouches.length !== 1) return;
    const t = e.changedTouches[0];
    const dx = t.clientX - start.x;
    const dy = t.clientY - start.y;
    const elapsed = Date.now() - start.time;
    if (elapsed > 650) return;
    if (Math.abs(dx) >= 56 && Math.abs(dx) > Math.abs(dy) * 1.4) {
      if (dx < 0) handleNext();
      else handlePrev();
    }
  };

  // Auto-scroll time grid to ~08:30 when switching into week or day view
  useEffect(() => {
    if (viewMode === 'week' || viewMode === 'day') {
      const el = timeGridScrollRef.current;
      if (el) {
        const target = Math.max(0, (8 - GRID_START_HOUR) * HOUR_HEIGHT_PX - 12);
        el.scrollTop = target;
      }
    }
  }, [viewMode]);

  // Helper to update an event's start/end time optimistically and persist
  const commitEventSchedule = useCallback(
    async (ev: CalendarEventItem, startDateYmd: string, startMin: number, endMin: number) => {
      const clampedStart = Math.max(0, Math.min(24 * 60 - 30, startMin));
      const clampedEnd = Math.max(clampedStart + 30, Math.min(24 * 60 - 1, endMin));
      const newStartAt = new Date(`${startDateYmd}T${minutesToHm(clampedStart)}:00`).toISOString();
      const newEndAt = new Date(`${startDateYmd}T${minutesToHm(clampedEnd)}:00`).toISOString();
      setEvents((prev) =>
        prev.map((item) =>
          item.id === ev.id ? { ...item, startAt: newStartAt, endAt: newEndAt } : item
        )
      );
      try {
        await api.updateCalendarEvent(token, ev.id, { startAt: newStartAt, endAt: newEndAt });
        setNotice(
          `「${ev.title}」を ${startDateYmd.slice(5)} ${minutesToHm(clampedStart)}〜${minutesToHm(clampedEnd)} へ変更しました。`
        );
      } catch (err) {
        setError(err instanceof Error ? err.message : '予定の更新に失敗しました。');
        await loadData();
      }
    },
    [token, loadData]
  );

  // Global pointer tracking for time-grid drag-to-create / move / resize
  useEffect(() => {
    if (!timeDrag) return;
    const onPointerMove = (e: PointerEvent) => {
      const cur = timeDragRef.current;
      if (!cur) return;
      const container =
        viewMode === 'week' ? weekGridBodyRef.current : dayGridBodyRef.current;
      if (!container) return;
      const rect = container.getBoundingClientRect();
      const relY = e.clientY - rect.top;

      if (cur.kind === 'create') {
        const nextMin = yOffsetToMinutes(relY);
        const moved = cur.moved || Math.abs(e.clientY - cur.startY) > 6 || nextMin !== cur.anchorMin;
        setTimeDrag({ ...cur, currentMin: nextMin, moved });
      } else if (cur.kind === 'resize') {
        const rawEnd = GRID_START_MIN + (relY / HOUR_HEIGHT_PX) * 60;
        const snappedEnd = Math.max(cur.startMin + 30, snapMinutesRound(rawEnd));
        setTimeDrag({ ...cur, targetEndMin: snappedEnd, moved: true });
      } else if (cur.kind === 'move') {
        const rawStart = GRID_START_MIN + (relY / HOUR_HEIGHT_PX) * 60 - cur.grabOffsetMin;
        const snappedStart = Math.max(
          GRID_START_MIN,
          Math.min(GRID_END_MIN - cur.durationMin, snapMinutesFloor(rawStart))
        );
        let targetYmd = cur.originYmd;
        if (viewMode === 'week') {
          const dayEls = container.querySelectorAll<HTMLElement>('[data-day-ymd]');
          dayEls.forEach((el) => {
            const r = el.getBoundingClientRect();
            if (e.clientX >= r.left && e.clientX <= r.right) {
              const attr = el.getAttribute('data-day-ymd');
              if (attr) targetYmd = attr;
            }
          });
        }
        const moved =
          cur.moved ||
          Math.abs(e.clientY - cur.startY) > 5 ||
          Math.abs(e.clientX - cur.startX) > 5;
        setTimeDrag({ ...cur, targetYmd, targetStartMin: snappedStart, moved });
      }
    };

    const onPointerUp = () => {
      const cur = timeDragRef.current;
      setTimeDrag(null);
      if (!cur) return;

      if (cur.kind === 'create') {
        const startMin = Math.min(cur.anchorMin, cur.currentMin);
        const endMin = cur.moved
          ? Math.max(cur.anchorMin, cur.currentMin) + SNAP_MINUTES
          : startMin + 60;
        openNewEventModal(cur.ymd, {
          startTime: minutesToHm(startMin),
          endTime: minutesToHm(Math.min(24 * 60 - 1, endMin)),
        });
      } else if (cur.kind === 'resize') {
        if (cur.moved) {
          suppressNextClickRef.current = true;
          void commitEventSchedule(cur.event, cur.ymd, cur.startMin, cur.targetEndMin);
        }
      } else if (cur.kind === 'move') {
        if (cur.moved) {
          suppressNextClickRef.current = true;
          const origStartMin = hmToMinutes(formatTimeHm(cur.event.startAt));
          if (cur.targetYmd !== cur.originYmd || cur.targetStartMin !== origStartMin) {
            void commitEventSchedule(
              cur.event,
              cur.targetYmd,
              cur.targetStartMin,
              cur.targetStartMin + cur.durationMin
            );
          }
        }
      }
    };

    window.addEventListener('pointermove', onPointerMove);
    window.addEventListener('pointerup', onPointerUp);
    window.addEventListener('pointercancel', onPointerUp);
    return () => {
      window.removeEventListener('pointermove', onPointerMove);
      window.removeEventListener('pointerup', onPointerUp);
      window.removeEventListener('pointercancel', onPointerUp);
    };
  }, [timeDrag, viewMode, openNewEventModal, commitEventSchedule]);

  // Global pointer tracking for Month view multi-day drag-to-create
  useEffect(() => {
    if (!monthRangeDrag) return;
    const onPointerMove = (e: PointerEvent) => {
      const target = document.elementFromPoint(e.clientX, e.clientY) as HTMLElement | null;
      const cellEl = target?.closest<HTMLElement>('[data-month-ymd]');
      const hoverYmd = cellEl?.getAttribute('data-month-ymd');
      if (!hoverYmd) return;
      const cur = monthRangeDragRef.current;
      if (!cur || cur.currentYmd === hoverYmd) return;
      setMonthRangeDrag({ ...cur, currentYmd: hoverYmd, moved: true });
    };
    const onPointerUp = () => {
      const cur = monthRangeDragRef.current;
      setMonthRangeDrag(null);
      if (!cur) return;
      const [startYmd, endYmd] =
        cur.anchorYmd <= cur.currentYmd
          ? [cur.anchorYmd, cur.currentYmd]
          : [cur.currentYmd, cur.anchorYmd];
      if (startYmd === endYmd) {
        openNewEventModal(startYmd);
      } else {
        openNewEventModal(startYmd, { endDate: endYmd, allDay: true });
      }
    };
    window.addEventListener('pointermove', onPointerMove);
    window.addEventListener('pointerup', onPointerUp);
    window.addEventListener('pointercancel', onPointerUp);
    return () => {
      window.removeEventListener('pointermove', onPointerMove);
      window.removeEventListener('pointerup', onPointerUp);
      window.removeEventListener('pointercancel', onPointerUp);
    };
  }, [monthRangeDrag, openNewEventModal]);

  const cancelLongPress = () => {
    if (longPressTimerRef.current !== null) {
      window.clearTimeout(longPressTimerRef.current);
      longPressTimerRef.current = null;
    }
    touchLongPressStartRef.current = null;
  };

  const handleTimeColumnPointerMove = (e: ReactPointerEvent<HTMLDivElement>) => {
    if (e.pointerType !== 'touch' || !touchLongPressStartRef.current) {
      cancelLongPress();
      return;
    }
    const dx = Math.abs(e.clientX - touchLongPressStartRef.current.x);
    const dy = Math.abs(e.clientY - touchLongPressStartRef.current.y);
    if (dx > 8 || dy > 8) {
      cancelLongPress();
    }
  };

  const handleTimeColumnPointerDown = (
    e: ReactPointerEvent<HTMLDivElement>,
    ymd: string
  ) => {
    if (e.target !== e.currentTarget && !(e.target as HTMLElement).hasAttribute('data-slot-bg')) {
      return;
    }
    const rect = e.currentTarget.getBoundingClientRect();
    const relY = e.clientY - rect.top;
    const anchorMin = yOffsetToMinutes(relY);

    if (e.pointerType === 'mouse') {
      if (e.button !== 0) return;
      e.preventDefault();
      setTimeDrag({
        kind: 'create',
        ymd,
        anchorMin,
        currentMin: anchorMin,
        startY: e.clientY,
        moved: false,
      });
    } else if (e.pointerType === 'touch') {
      const startY = e.clientY;
      cancelLongPress();
      touchLongPressStartRef.current = { x: e.clientX, y: e.clientY };
      longPressTimerRef.current = window.setTimeout(() => {
        longPressTimerRef.current = null;
        touchLongPressStartRef.current = null;
        setTimeDrag({
          kind: 'create',
          ymd,
          anchorMin,
          currentMin: anchorMin,
          startY,
          moved: true,
        });
      }, 260);
    } else {
      e.preventDefault();
      setTimeDrag({
        kind: 'create',
        ymd,
        anchorMin,
        currentMin: anchorMin,
        startY: e.clientY,
        moved: false,
      });
    }
  };

  const handleEventPointerDown = (
    e: ReactPointerEvent<HTMLElement>,
    occ: ExpandedOccurrence,
    startMin: number,
    endMin: number
  ) => {
    e.stopPropagation();
    if (e.pointerType === 'mouse' && e.button !== 0) return;
    if (occ.isRecurringInstance) return;
    const colEl = (e.currentTarget.closest('[data-day-ymd]') ||
      e.currentTarget.parentElement) as HTMLElement | null;
    if (!colEl) return;
    const colRect = colEl.getBoundingClientRect();
    const pointerMin = GRID_START_MIN + ((e.clientY - colRect.top) / HOUR_HEIGHT_PX) * 60;
    const grabOffsetMin = Math.max(0, pointerMin - startMin);
    setTimeDrag({
      kind: 'move',
      event: occ.event,
      originYmd: occ.startYmd,
      targetYmd: occ.startYmd,
      grabOffsetMin,
      durationMin: Math.max(30, endMin - startMin),
      targetStartMin: startMin,
      startX: e.clientX,
      startY: e.clientY,
      moved: false,
    });
  };

  const handleResizePointerDown = (
    e: ReactPointerEvent<HTMLDivElement>,
    occ: ExpandedOccurrence,
    startMin: number,
    endMin: number
  ) => {
    e.stopPropagation();
    e.preventDefault();
    if (occ.isRecurringInstance) return;
    setTimeDrag({
      kind: 'resize',
      event: occ.event,
      ymd: occ.startYmd,
      startMin,
      targetEndMin: endMin,
      moved: false,
    });
  };

  const monthDragBounds = useMemo(() => {
    if (!monthRangeDrag) return null;
    return monthRangeDrag.anchorYmd <= monthRangeDrag.currentYmd
      ? { start: monthRangeDrag.anchorYmd, end: monthRangeDrag.currentYmd }
      : { start: monthRangeDrag.currentYmd, end: monthRangeDrag.anchorYmd };
  }, [monthRangeDrag]);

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
    <main className="w-full flex flex-col bg-white lg:h-full lg:min-h-0 lg:overflow-hidden print-reset-height">
      {/* Compact Single-Row Toolbar */}
      <div className="shrink-0 px-2.5 sm:px-4 py-2 sm:py-2.5 border-b border-[#C4D0CA] bg-white flex flex-wrap lg:flex-nowrap items-center gap-1.5 sm:gap-2 no-print">
        <div className="flex items-center gap-1.5 shrink-0">
          <button
            type="button"
            onClick={handleGoToday}
            className="h-10 lg:h-9 px-3 lg:px-2.5 rounded-[3px] border border-[#9FB0A8] bg-white hover:bg-[#F5F6F6] text-[12.5px] lg:text-[12px] font-bold text-[#222222] cursor-pointer"
          >
            今日
          </button>
          <div className="inline-flex border border-[#9FB0A8] rounded-[3px] overflow-hidden bg-white">
            <button
              type="button"
              onClick={handlePrev}
              aria-label="前へ"
              className="h-10 w-10 lg:h-9 lg:w-8 inline-flex items-center justify-center hover:bg-[#F5F6F6] text-[#222222] cursor-pointer"
            >
              <ChevronLeft className="w-5 h-5 lg:w-4 lg:h-4" />
            </button>
            <button
              type="button"
              onClick={handleNext}
              aria-label="次へ"
              className="h-10 w-10 lg:h-9 lg:w-8 border-l border-[#9FB0A8] inline-flex items-center justify-center hover:bg-[#F5F6F6] text-[#222222] cursor-pointer"
            >
              <ChevronRight className="w-5 h-5 lg:w-4 lg:h-4" />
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
                onClick={() => {
                  setSlideState((prev) => ({ dir: 'fade', nonce: prev.nonce + 1 }));
                  setViewMode(opt.key);
                }}
                className={`h-10 lg:h-9 px-3.5 lg:px-2.5 text-[12.5px] lg:text-[12px] font-bold cursor-pointer inline-flex items-center gap-1 ${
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
            className={`lg:hidden h-10 w-10 rounded-[3px] border inline-flex items-center justify-center cursor-pointer ${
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
            className="hidden sm:inline-flex h-10 w-10 lg:h-9 lg:w-auto lg:px-2.5 rounded-[3px] border border-[#9FB0A8] bg-white hover:bg-[var(--brand-tint-soft)] text-[12px] font-bold text-[#222222] items-center justify-center gap-1 cursor-pointer"
            title=".icsファイルを読み込み"
            aria-label=".ics取込"
          >
            <Upload className="w-4 h-4 lg:w-3.5 lg:h-3.5 shrink-0" />
            <span className="hidden xl:inline">取込</span>
          </button>
          <button
            type="button"
            onClick={() => {
              api.downloadCalendarIcs(token).catch((err) => {
                setError(err instanceof Error ? err.message : '書き出しに失敗しました。');
              });
            }}
            className="hidden sm:inline-flex h-10 w-10 lg:h-9 lg:w-auto lg:px-2.5 rounded-[3px] border border-[#9FB0A8] bg-white hover:bg-[var(--brand-tint-soft)] text-[12px] font-bold text-[#222222] items-center justify-center gap-1 cursor-pointer"
            title=".icsファイルを書き出し"
            aria-label=".ics書出"
          >
            <Download className="w-4 h-4 lg:w-3.5 lg:h-3.5 shrink-0" />
            <span className="hidden xl:inline">書出</span>
          </button>

          <button
            type="button"
            onClick={() => openPrintDialog({ kind: 'calendar' })}
            className="hidden sm:inline-flex h-10 w-10 lg:h-9 lg:w-auto lg:px-2.5 rounded-[3px] border border-[#9FB0A8] bg-white hover:bg-[var(--brand-tint-soft)] text-[12px] font-bold text-[#222222] items-center justify-center gap-1 cursor-pointer"
            title="カレンダーを印刷"
            aria-label="カレンダーを印刷"
          >
            <Printer className="w-4 h-4 lg:w-3.5 lg:h-3.5 shrink-0" />
            <span className="hidden xl:inline">印刷</span>
          </button>

          <button
            type="button"
            onClick={() => openNewEventModal(activeMobileDay)}
            className="hidden sm:inline-flex h-10 lg:h-9 px-3.5 lg:px-3 rounded-[3px] bg-[var(--brand)] hover:bg-[var(--brand-dark)] text-white text-[12.5px] lg:text-[12px] font-bold items-center gap-1 cursor-pointer whitespace-nowrap"
          >
            <Plus className="w-4 h-4 lg:w-3.5 lg:h-3.5 shrink-0" />
            <span>予定</span>
          </button>
        </div>
      </div>

      {/* Collapsible Mobile Filter & Quick Add Bar */}
      {mobileFiltersOpen && (
        <div className="lg:hidden shrink-0 px-3 py-3 border-b border-[#C4D0CA] bg-[#F8FAF9] space-y-3 no-print anim-collapse-enter">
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
            <button
              type="button"
              onClick={() => openPrintDialog({ kind: 'calendar' })}
              className="h-9 px-3 rounded-[3px] border border-[#9FB0A8] bg-white text-[12px] font-bold text-[#222222] inline-flex items-center justify-center gap-1 cursor-pointer"
              aria-label="カレンダーを印刷"
            >
              <Printer className="w-3.5 h-3.5" />
              印刷
            </button>
          </div>
        </div>
      )}

      {/* Slim Status Strip */}
      {(error || notice) && (
        <div className="shrink-0 px-3 sm:px-4 py-1.5 border-b border-[#DCE3DF] bg-[#F8FAF9] space-y-1 no-print anim-toast-enter">
          {error && (
            <div
              role="alert"
              className="px-3 py-1.5 rounded-[3px] border border-[#C83232] bg-white text-[12px] font-bold text-[#B02020] flex items-center justify-between gap-2"
            >
              <span>{error}</span>
              <button type="button" onClick={() => setError(null)} className="cursor-pointer px-2 py-1">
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
              <button type="button" onClick={() => setNotice(null)} className="cursor-pointer px-2 py-1">
                ×
              </button>
            </div>
          )}
        </div>
      )}

      {/* Main 2-Pane Split (Desktop: exact viewport-fit, Mobile: zero horizontal scroll) */}
      <div className="flex-1 min-h-0 flex flex-col lg:flex-row lg:overflow-hidden bg-white no-print">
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

        {/* Main Calendar Canvas (supports tablet/mobile left-right swipe navigation) */}
        <section
          className="flex-1 min-w-0 lg:min-h-0 flex flex-col lg:overflow-hidden bg-white"
          onTouchStart={handleCanvasTouchStart}
          onTouchEnd={handleCanvasTouchEnd}
        >
          {loading ? (
            <TopLoadingTrigger />
          ) : viewMode === 'month' ? (
            <div
              key={`cal-month-${slideState.nonce}`}
              className={`flex-1 min-h-0 flex flex-col lg:overflow-hidden ${
                slideState.dir === 'next'
                  ? 'anim-slide-next'
                  : slideState.dir === 'prev'
                    ? 'anim-slide-prev'
                    : 'anim-page-enter'
              }`}
            >
              {/* Desktop/Tablet: Equal-height 6-row viewport-fit Month Grid with multi-day drag-to-create */}
              <div className="hidden sm:flex flex-1 min-h-0 flex-col overflow-hidden select-none">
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
                    const inMonthRange = Boolean(
                      monthDragBounds &&
                        cell.ymd >= monthDragBounds.start &&
                        cell.ymd <= monthDragBounds.end
                    );
                    const isRangeStart = monthDragBounds?.start === cell.ymd;
                    const isRangeEnd = monthDragBounds?.end === cell.ymd;
                    const rangeDays = monthDragBounds
                      ? diffDaysYmd(monthDragBounds.start, monthDragBounds.end) + 1
                      : 0;
                    const dow = cell.date.getDay();
                    const totalItems = dayOccs.length + dayDeadlines.length;
                    return (
                      <div
                        key={cell.ymd}
                        data-month-ymd={cell.ymd}
                        onPointerDown={(e) => {
                          // On touch devices (tablets), allow smooth swipe & scrolling instead of forcing range drag
                          if (e.pointerType === 'touch') return;
                          if (e.pointerType === 'mouse' && e.button !== 0) return;
                          if (e.target !== e.currentTarget && !(e.target as HTMLElement).hasAttribute('data-month-cell-bg')) {
                            return;
                          }
                          e.preventDefault();
                          setMonthRangeDrag({
                            anchorYmd: cell.ymd,
                            currentYmd: cell.ymd,
                            moved: false,
                          });
                        }}
                        onClick={(e) => {
                          if (monthRangeDrag) return;
                          if (e.target !== e.currentTarget && !(e.target as HTMLElement).hasAttribute('data-month-cell-bg')) {
                            return;
                          }
                          // Touch tap directly opens new event modal for that date
                          if (window.matchMedia('(pointer: coarse)').matches) {
                            setSelectedYmd(cell.ymd);
                            setCursorDate(cell.date);
                            openNewEventModal(cell.ymd);
                          }
                        }}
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
                        className={`relative min-h-[96px] lg:min-h-0 p-1.5 lg:p-1 overflow-hidden flex flex-col gap-0.5 cursor-pointer transition-colors border-b border-[#DCE3DF] active:bg-[var(--brand-tint)] ${
                          i % 7 > 0 ? 'border-l border-[#DCE3DF]' : ''
                        } ${
                          inMonthRange
                            ? 'bg-[var(--brand-tint)] outline-2 outline-dashed outline-[var(--brand)] -outline-offset-2'
                            : isDragTarget
                              ? 'bg-[var(--brand-tint)] outline-2 outline-dashed outline-[var(--brand)] -outline-offset-2'
                              : cell.inMonth
                                ? 'bg-white hover:bg-[#F8FAF9]'
                                : 'bg-[#F5F6F6] hover:bg-[#ECEFED]'
                        }`}
                      >
                        <div data-month-cell-bg="1" className="shrink-0 flex items-center justify-between">
                          <span
                            data-month-cell-bg="1"
                            className={`inline-flex items-center justify-center min-w-[24px] h-[24px] lg:min-w-[20px] lg:h-[20px] px-1 rounded-[3px] text-[12px] lg:text-[11px] font-bold tabular-nums ${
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
                          {inMonthRange && (isRangeEnd || isRangeStart) && rangeDays > 1 ? (
                            <span className="px-1 rounded-[2px] bg-[var(--brand)] text-white text-[9px] font-bold tabular-nums">
                              {isRangeStart && isRangeEnd ? '新規' : isRangeEnd ? `${rangeDays}日間` : '開始'}
                            </span>
                          ) : totalItems > 3 ? (
                            <span className="text-[10px] font-bold text-[#666666] tabular-nums pr-0.5">
                              +{totalItems - 3}
                            </span>
                          ) : null}
                        </div>
                        <div data-month-cell-bg="1" className="flex-1 min-h-0 overflow-hidden space-y-1 lg:space-y-0.5">
                          {dayOccs.slice(0, 3).map((occ) => (
                            <button
                              key={occ.occKey}
                              type="button"
                              draggable={!occ.isRecurringInstance}
                              onPointerDown={(e) => e.stopPropagation()}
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
                              className="w-full text-left px-1.5 lg:px-1 py-1 lg:py-0.5 rounded-[3px] lg:rounded-[2px] text-[11px] lg:text-[10px] leading-tight font-semibold text-white truncate block cursor-pointer hover:brightness-110"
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
                              onPointerDown={(e) => e.stopPropagation()}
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
                <div className="shrink-0 px-3 py-1 border-t border-[#DCE3DF] bg-[#F8FAF9] flex items-center justify-between text-[10px] text-[#666666]">
                  <span className="lg:hidden">左右スワイプで月切替 ／ 日付タップで予定追加</span>
                  <span className="hidden lg:inline">日付をクリックで予定作成 ／ 複数の日付をなぞって連続予定を作成</span>
                  <span className="hidden lg:inline">既存の予定はドラッグして別の日へ移動可能</span>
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
                      className="h-9 sm:h-8 px-3 sm:px-2.5 rounded-[3px] border border-[var(--brand)] text-[var(--brand)] text-[12px] font-bold inline-flex items-center gap-1 cursor-pointer whitespace-nowrap"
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
            <div
              key={`cal-week-${slideState.nonce}`}
              className={`flex-1 min-h-0 flex flex-col lg:overflow-hidden ${
                slideState.dir === 'next'
                  ? 'anim-slide-next'
                  : slideState.dir === 'prev'
                    ? 'anim-slide-prev'
                    : 'anim-page-enter'
              }`}
            >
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
                      className="h-9 sm:h-8 px-3 sm:px-2.5 rounded-[3px] border border-[var(--brand)] text-[var(--brand)] text-[12px] font-bold inline-flex items-center gap-1 cursor-pointer whitespace-nowrap"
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

              {/* Desktop/Tablet: Fixed Header + All-day + Google Calendar-style Time Grid */}
              <div className="hidden sm:flex flex-1 min-h-0 flex-col overflow-hidden select-none">
                <div className="shrink-0 grid grid-cols-[52px_repeat(7,minmax(0,1fr))] border-b border-[#C4D0CA] bg-[var(--brand-tint-header)]">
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
                          className={`text-[11px] font-bold inline-flex items-center justify-center gap-1 ${
                            dow === 0 ? 'text-[#B02020]' : dow === 6 ? 'text-[#1B4965]' : 'text-[#222222]'
                          }`}
                        >
                          <span>{WEEKDAYS_JA[dow]}</span>
                          <span
                            className={`inline-flex items-center justify-center min-w-[20px] h-[20px] px-1 rounded-[3px] tabular-nums ${
                              isToday ? 'bg-[var(--brand)] text-white' : ''
                            }`}
                          >
                            {day.date.getDate()}
                          </span>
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

                <div ref={timeGridScrollRef} className="flex-1 min-h-0 overflow-y-auto touch-scroll-y relative">
                  <div
                    ref={weekGridBodyRef}
                    className="grid grid-cols-[52px_repeat(7,minmax(0,1fr))] relative"
                    style={{ height: `${GRID_TOTAL_HEIGHT}px` }}
                  >
                    {/* Left Hour Labels */}
                    <div className="relative bg-[#F8FAF9] border-r border-[#DCE3DF]">
                      {DAY_HOURS.map((hour, idx) => (
                        <div
                          key={hour}
                          className="absolute right-1.5 text-[10px] text-[#666666] tabular-nums -translate-y-1/2"
                          style={{ top: `${idx === 0 ? 8 : idx * HOUR_HEIGHT_PX}px` }}
                        >
                          {pad2(hour)}:00
                        </div>
                      ))}
                    </div>

                    {/* 7 Day Columns */}
                    {weekDays.map((day) => {
                      const isToday = day.ymd === todayYmd;
                      const timedOccs = getOccurrencesForDay(day.ymd).filter(
                        (occ) => !occ.event.allDay
                      );
                      const laidOut = computeOverlapLayout(timedOccs);
                      const createPreview =
                        timeDrag?.kind === 'create' && timeDrag.ymd === day.ymd
                          ? {
                              startMin: Math.min(timeDrag.anchorMin, timeDrag.currentMin),
                              endMin: timeDrag.moved
                                ? Math.max(timeDrag.anchorMin, timeDrag.currentMin) + SNAP_MINUTES
                                : Math.min(timeDrag.anchorMin, timeDrag.currentMin) + 60,
                            }
                          : null;
                      const moveGhost =
                        timeDrag?.kind === 'move' &&
                        timeDrag.moved &&
                        timeDrag.targetYmd === day.ymd
                          ? {
                              event: timeDrag.event,
                              startMin: timeDrag.targetStartMin,
                              endMin: timeDrag.targetStartMin + timeDrag.durationMin,
                            }
                          : null;
                      const showNowLine =
                        isToday && nowMinutes >= GRID_START_MIN && nowMinutes <= GRID_END_MIN;
                      const nowTopPx = ((nowMinutes - GRID_START_MIN) / 60) * HOUR_HEIGHT_PX;

                      return (
                        <div
                          key={day.ymd}
                          data-day-ymd={day.ymd}
                          onPointerDown={(e) => handleTimeColumnPointerDown(e, day.ymd)}
                          onPointerMove={handleTimeColumnPointerMove}
                          onPointerUp={cancelLongPress}
                          onPointerCancel={cancelLongPress}
                          style={{ touchAction: timeDrag ? 'none' : 'pan-y' }}
                          className={`relative border-l border-[#DCE3DF] cursor-crosshair ${
                            isToday ? 'bg-[#FAFDFB]' : 'bg-white'
                          }`}
                        >
                          {/* Hour & half-hour grid lines */}
                          {DAY_HOURS.map((hour, idx) => (
                            <div
                              key={hour}
                              data-slot-bg="1"
                              className="absolute inset-x-0 border-t border-[#DCE3DF]"
                              style={{
                                top: `${idx * HOUR_HEIGHT_PX}px`,
                                height: `${HOUR_HEIGHT_PX}px`,
                              }}
                            >
                              <div
                                data-slot-bg="1"
                                className="absolute inset-x-0 border-t border-dashed border-[#EDF1EE]"
                                style={{ top: `${HOUR_HEIGHT_PX / 2}px` }}
                              />
                            </div>
                          ))}

                          {/* Current time line */}
                          {showNowLine && (
                            <div
                              className="pointer-events-none absolute inset-x-0 z-20 flex items-center"
                              style={{ top: `${nowTopPx}px` }}
                            >
                              <span className="w-2 h-2 rounded-full bg-[#C83232] -ml-1 shrink-0" />
                              <span className="flex-1 h-[2px] bg-[#C83232]" />
                            </div>
                          )}

                          {/* Positioned timed events */}
                          {laidOut.map((item) => {
                            const isResizing =
                              timeDrag?.kind === 'resize' &&
                              timeDrag.event.id === item.occ.event.id;
                            const isMoving =
                              timeDrag?.kind === 'move' &&
                              timeDrag.moved &&
                              timeDrag.event.id === item.occ.event.id;
                            const dispStartMin = Math.max(GRID_START_MIN, item.startMin);
                            const dispEndMin = Math.min(
                              GRID_END_MIN,
                              isResizing ? timeDrag.targetEndMin : item.endMin
                            );
                            const topPx = ((dispStartMin - GRID_START_MIN) / 60) * HOUR_HEIGHT_PX;
                            const heightPx = Math.max(
                              20,
                              ((dispEndMin - dispStartMin) / 60) * HOUR_HEIGHT_PX - 1
                            );
                            const widthPct = 100 / item.totalCols;
                            const leftPct = item.col * widthPct;

                            return (
                              <div
                                key={item.occ.occKey}
                                onPointerDown={(e) =>
                                  handleEventPointerDown(e, item.occ, item.startMin, item.endMin)
                                }
                                onClick={(e) => {
                                  e.stopPropagation();
                                  if (suppressNextClickRef.current) {
                                    suppressNextClickRef.current = false;
                                    return;
                                  }
                                  openEditEventModal(item.occ.event);
                                }}
                                style={{
                                  top: `${topPx}px`,
                                  height: `${heightPx}px`,
                                  left: `calc(${leftPct}% + 1px)`,
                                  width: `calc(${widthPct}% - 3px)`,
                                  backgroundColor: item.occ.event.color,
                                }}
                                title={`${item.occ.event.title}（${minutesToHm(dispStartMin)}〜${minutesToHm(dispEndMin)}）`}
                                className={`absolute z-10 rounded-[2px] px-1.5 py-0.5 text-white overflow-hidden cursor-pointer border border-white/25 transition-opacity ${
                                  isMoving ? 'opacity-35' : 'hover:brightness-110'
                                }`}
                              >
                                <div className="text-[10px] font-bold leading-tight truncate">
                                  {item.occ.event.repeatRule !== 'none' ? '↻ ' : ''}
                                  {item.occ.event.title}
                                </div>
                                {heightPx >= 32 && (
                                  <div className="text-[9px] leading-tight opacity-90 tabular-nums truncate">
                                    {minutesToHm(dispStartMin)}〜{minutesToHm(dispEndMin)}
                                  </div>
                                )}
                                {!item.occ.isRecurringInstance && (
                                  <div
                                    onPointerDown={(e) =>
                                      handleResizePointerDown(e, item.occ, item.startMin, item.endMin)
                                    }
                                    title="下端をドラッグして時間を変更"
                                    className="calendar-resize-handle absolute inset-x-0 bottom-0 h-2.5 cursor-ns-resize hover:bg-white/25 flex items-end justify-center pb-0.5"
                                  >
                                    <span className="w-6 h-[2px] rounded-full bg-white/60 pointer-events-none" />
                                  </div>
                                )}
                              </div>
                            );
                          })}

                          {/* Drag-to-move Ghost Preview */}
                          {moveGhost && (
                            <div
                              className="pointer-events-none absolute inset-x-1 z-30 rounded-[2px] px-1.5 py-0.5 text-white border-2 border-white shadow-md opacity-90"
                              style={{
                                top: `${((moveGhost.startMin - GRID_START_MIN) / 60) * HOUR_HEIGHT_PX}px`,
                                height: `${Math.max(22, ((moveGhost.endMin - moveGhost.startMin) / 60) * HOUR_HEIGHT_PX)}px`,
                                backgroundColor: moveGhost.event.color,
                              }}
                            >
                              <div className="text-[10px] font-bold truncate">
                                {moveGhost.event.title}
                              </div>
                              <div className="text-[9px] tabular-nums">
                                {minutesToHm(moveGhost.startMin)}〜{minutesToHm(moveGhost.endMin)}
                              </div>
                            </div>
                          )}

                          {/* Drag-to-create Preview Block */}
                          {createPreview && (
                            <div
                              className="pointer-events-none absolute inset-x-1 z-30 rounded-[3px] border-2 border-dashed border-[var(--brand)] bg-[var(--brand-tint)]/90 px-1.5 py-1 text-[var(--brand)] shadow-sm"
                              style={{
                                top: `${((createPreview.startMin - GRID_START_MIN) / 60) * HOUR_HEIGHT_PX}px`,
                                height: `${Math.max(22, ((createPreview.endMin - createPreview.startMin) / 60) * HOUR_HEIGHT_PX)}px`,
                              }}
                            >
                              <div className="text-[10px] font-bold leading-tight truncate">
                                （新規予定）
                              </div>
                              <div className="text-[10px] font-semibold tabular-nums leading-tight truncate">
                                {minutesToHm(createPreview.startMin)}〜{minutesToHm(createPreview.endMin)}
                                {createPreview.endMin - createPreview.startMin >= 30 && (
                                  <span className="ml-1 opacity-80">
                                    ({formatDurationJa(createPreview.endMin - createPreview.startMin)})
                                  </span>
                                )}
                              </div>
                            </div>
                          )}
                        </div>
                      );
                    })}
                  </div>
                </div>
                <div className="shrink-0 px-3 py-1 border-t border-[#DCE3DF] bg-[#F8FAF9] flex items-center justify-between text-[10px] text-[#666666]">
                  <span className="lg:hidden">左右スワイプで週切替 ／ 空き時間長押しで予定作成</span>
                  <span className="hidden lg:inline">空き時間を上下になぞって予定を作成（30分単位）</span>
                  <span className="hidden lg:inline">予定をドラッグで移動 ／ 下端をドラッグして時間変更</span>
                </div>
              </div>
            </div>
          ) : viewMode === 'day' ? (
            <div
              key={`cal-day-${slideState.nonce}`}
              className={`flex-1 min-h-0 flex flex-col lg:overflow-hidden select-none ${
                slideState.dir === 'next'
                  ? 'anim-slide-next'
                  : slideState.dir === 'prev'
                    ? 'anim-slide-prev'
                    : 'anim-page-enter'
              }`}
            >
              <div className="shrink-0 px-3 sm:px-4 py-2 border-b border-[#C4D0CA] bg-[var(--brand-tint-header)] flex items-center justify-between gap-2">
                <div className="min-w-0">
                  <span className="text-[13px] font-bold text-[#222222] tabular-nums">
                    {cursorDate.getFullYear()}年{cursorDate.getMonth() + 1}月{cursorDate.getDate()}日（
                    {WEEKDAYS_JA[cursorDate.getDay()]}）
                  </span>
                  <span className="hidden sm:inline ml-2 text-[11px] text-[#666666]">
                    時間帯をなぞって予定作成
                  </span>
                </div>
                <button
                  type="button"
                  onClick={() => openNewEventModal(cursorYmd)}
                  className="h-8 px-2.5 rounded-[3px] border border-[var(--brand)] bg-white text-[12px] font-bold text-[var(--brand)] cursor-pointer shrink-0"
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

              <div
                ref={timeGridScrollRef}
                className="flex-1 min-h-0 overflow-y-auto touch-scroll-y relative pb-20 lg:pb-0"
              >
                {(() => {
                  const timedOccs = getOccurrencesForDay(cursorYmd).filter(
                    (occ) => !occ.event.allDay
                  );
                  const laidOut = computeOverlapLayout(timedOccs);
                  const createPreview =
                    timeDrag?.kind === 'create' && timeDrag.ymd === cursorYmd
                      ? {
                          startMin: Math.min(timeDrag.anchorMin, timeDrag.currentMin),
                          endMin: timeDrag.moved
                            ? Math.max(timeDrag.anchorMin, timeDrag.currentMin) + SNAP_MINUTES
                            : Math.min(timeDrag.anchorMin, timeDrag.currentMin) + 60,
                        }
                      : null;
                  const moveGhost =
                    timeDrag?.kind === 'move' &&
                    timeDrag.moved &&
                    timeDrag.targetYmd === cursorYmd
                      ? {
                          event: timeDrag.event,
                          startMin: timeDrag.targetStartMin,
                          endMin: timeDrag.targetStartMin + timeDrag.durationMin,
                        }
                      : null;
                  const showNowLine =
                    cursorYmd === todayYmd &&
                    nowMinutes >= GRID_START_MIN &&
                    nowMinutes <= GRID_END_MIN;
                  const nowTopPx = ((nowMinutes - GRID_START_MIN) / 60) * HOUR_HEIGHT_PX;

                  return (
                    <div
                      ref={dayGridBodyRef}
                      className="grid grid-cols-[58px_1fr] relative"
                      style={{ height: `${GRID_TOTAL_HEIGHT}px` }}
                    >
                      <div className="relative bg-[#F8FAF9] border-r border-[#DCE3DF]">
                        {DAY_HOURS.map((hour, idx) => (
                          <div
                            key={hour}
                            className="absolute right-2 text-[11px] text-[#666666] tabular-nums -translate-y-1/2"
                            style={{ top: `${idx === 0 ? 8 : idx * HOUR_HEIGHT_PX}px` }}
                          >
                            {pad2(hour)}:00
                          </div>
                        ))}
                      </div>

                      <div
                        data-day-ymd={cursorYmd}
                        onPointerDown={(e) => handleTimeColumnPointerDown(e, cursorYmd)}
                        onPointerMove={handleTimeColumnPointerMove}
                        onPointerUp={cancelLongPress}
                        onPointerCancel={cancelLongPress}
                        style={{ touchAction: timeDrag ? 'none' : 'pan-y' }}
                        className={`relative cursor-crosshair ${
                          cursorYmd === todayYmd ? 'bg-[#FAFDFB]' : 'bg-white'
                        }`}
                      >
                        {DAY_HOURS.map((hour, idx) => (
                          <div
                            key={hour}
                            data-slot-bg="1"
                            className="absolute inset-x-0 border-t border-[#DCE3DF]"
                            style={{
                              top: `${idx * HOUR_HEIGHT_PX}px`,
                              height: `${HOUR_HEIGHT_PX}px`,
                            }}
                          >
                            <div
                              data-slot-bg="1"
                              className="absolute inset-x-0 border-t border-dashed border-[#EDF1EE]"
                              style={{ top: `${HOUR_HEIGHT_PX / 2}px` }}
                            />
                          </div>
                        ))}

                        {showNowLine && (
                          <div
                            className="pointer-events-none absolute inset-x-0 z-20 flex items-center"
                            style={{ top: `${nowTopPx}px` }}
                          >
                            <span className="w-2.5 h-2.5 rounded-full bg-[#C83232] -ml-1.5 shrink-0" />
                            <span className="flex-1 h-[2px] bg-[#C83232]" />
                          </div>
                        )}

                        {laidOut.map((item) => {
                          const isResizing =
                            timeDrag?.kind === 'resize' &&
                            timeDrag.event.id === item.occ.event.id;
                          const isMoving =
                            timeDrag?.kind === 'move' &&
                            timeDrag.moved &&
                            timeDrag.event.id === item.occ.event.id;
                          const dispStartMin = Math.max(GRID_START_MIN, item.startMin);
                          const dispEndMin = Math.min(
                            GRID_END_MIN,
                            isResizing ? timeDrag.targetEndMin : item.endMin
                          );
                          const topPx = ((dispStartMin - GRID_START_MIN) / 60) * HOUR_HEIGHT_PX;
                          const heightPx = Math.max(
                            24,
                            ((dispEndMin - dispStartMin) / 60) * HOUR_HEIGHT_PX - 1
                          );
                          const widthPct = 100 / item.totalCols;
                          const leftPct = item.col * widthPct;

                          return (
                            <div
                              key={item.occ.occKey}
                              onPointerDown={(e) =>
                                handleEventPointerDown(e, item.occ, item.startMin, item.endMin)
                              }
                              onClick={(e) => {
                                e.stopPropagation();
                                if (suppressNextClickRef.current) {
                                  suppressNextClickRef.current = false;
                                  return;
                                }
                                openEditEventModal(item.occ.event);
                              }}
                              style={{
                                top: `${topPx}px`,
                                height: `${heightPx}px`,
                                left: `calc(${leftPct}% + 4px)`,
                                width: `calc(${widthPct}% - 8px)`,
                                backgroundColor: item.occ.event.color,
                              }}
                              className={`absolute z-10 rounded-[3px] px-2.5 py-1 text-white overflow-hidden cursor-pointer border border-white/25 flex flex-col justify-between transition-opacity ${
                                isMoving ? 'opacity-35' : 'hover:brightness-110'
                              }`}
                            >
                              <div className="flex items-center justify-between gap-2 min-w-0">
                                <span className="text-[12px] font-bold truncate">
                                  {item.occ.event.repeatRule !== 'none' ? '↻ ' : ''}
                                  {item.occ.event.title}
                                </span>
                                <span className="text-[11px] tabular-nums opacity-90 shrink-0">
                                  {minutesToHm(dispStartMin)}〜{minutesToHm(dispEndMin)}
                                </span>
                              </div>
                              {heightPx >= 42 && item.occ.event.location && (
                                <span className="text-[11px] opacity-90 truncate">
                                  {item.occ.event.location}
                                </span>
                              )}
                              {!item.occ.isRecurringInstance && (
                                <div
                                  onPointerDown={(e) =>
                                    handleResizePointerDown(e, item.occ, item.startMin, item.endMin)
                                  }
                                  title="下端をドラッグして時間を変更"
                                  className="calendar-resize-handle absolute inset-x-0 bottom-0 h-3 cursor-ns-resize hover:bg-white/25 flex items-end justify-center pb-0.5"
                                >
                                  <span className="w-10 h-[2px] rounded-full bg-white/60 pointer-events-none" />
                                </div>
                              )}
                            </div>
                          );
                        })}

                        {moveGhost && (
                          <div
                            className="pointer-events-none absolute inset-x-1.5 z-30 rounded-[3px] px-2.5 py-1 text-white border-2 border-white shadow-md opacity-90"
                            style={{
                              top: `${((moveGhost.startMin - GRID_START_MIN) / 60) * HOUR_HEIGHT_PX}px`,
                              height: `${Math.max(24, ((moveGhost.endMin - moveGhost.startMin) / 60) * HOUR_HEIGHT_PX)}px`,
                              backgroundColor: moveGhost.event.color,
                            }}
                          >
                            <div className="text-[12px] font-bold truncate">
                              {moveGhost.event.title}
                            </div>
                            <div className="text-[11px] tabular-nums">
                              {minutesToHm(moveGhost.startMin)}〜{minutesToHm(moveGhost.endMin)}
                            </div>
                          </div>
                        )}

                        {createPreview && (
                          <div
                            className="pointer-events-none absolute inset-x-1.5 z-30 rounded-[3px] border-2 border-dashed border-[var(--brand)] bg-[var(--brand-tint)]/90 px-2.5 py-1.5 text-[var(--brand)] shadow-sm"
                            style={{
                              top: `${((createPreview.startMin - GRID_START_MIN) / 60) * HOUR_HEIGHT_PX}px`,
                              height: `${Math.max(24, ((createPreview.endMin - createPreview.startMin) / 60) * HOUR_HEIGHT_PX)}px`,
                            }}
                          >
                            <div className="text-[12px] font-bold">（新規予定）</div>
                            <div className="text-[11px] font-semibold tabular-nums">
                              {minutesToHm(createPreview.startMin)}〜{minutesToHm(createPreview.endMin)}
                              <span className="ml-1.5 opacity-80">
                                ({formatDurationJa(createPreview.endMin - createPreview.startMin)})
                              </span>
                            </div>
                          </div>
                        )}
                      </div>
                    </div>
                  );
                })()}
              </div>
              <div className="shrink-0 px-3 py-1 border-t border-[#DCE3DF] bg-[#F8FAF9] text-[10px] text-[#666666] flex items-center justify-between">
                <span>
                  <span className="hidden lg:inline">空き時間をなぞって予定作成（30分単位）</span>
                  <span className="lg:hidden">左右スワイプで日切替 ／ 空き時間長押しで予定作成</span>
                </span>
                <span className="hidden sm:inline">予定をドラッグで時間移動 ／ 下端で長さ変更</span>
              </div>
            </div>
          ) : (
            /* List / Agenda View */
            <div
              key={`cal-list-${slideState.nonce}`}
              className="flex-1 min-h-0 overflow-y-auto touch-scroll-y p-3 sm:p-4 space-y-4 pb-24 lg:pb-6 anim-page-enter"
            >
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

      {/* Dedicated Clean Printable Calendar View (Month grid or Schedule list) */}
      <section className="hidden print:block w-full bg-white text-[#111111] space-y-3">
        <div className="pb-2 border-b-2 border-[#111111] flex items-baseline justify-between gap-4">
          <h1 className="text-[16pt] font-bold">{headingText} カレンダー</h1>
          <span className="text-[8.5pt] text-[#555555] tabular-nums">
            表示: {viewMode === 'month' ? '月間' : viewMode === 'week' ? '週間' : viewMode === 'day' ? '日間' : '一覧'}
          </span>
        </div>

        {viewMode === 'month' ? (
          <table className="w-full border-collapse table-fixed text-[8.5pt]">
            <thead>
              <tr>
                {WEEKDAYS_JA.map((w, idx) => (
                  <th
                    key={w}
                    className={`border border-[#8E9B95] py-1 text-center font-bold bg-[#E8F0ED] ${
                      idx === 0 ? 'text-[#B02020]' : idx === 6 ? 'text-[#1B4965]' : 'text-[#111111]'
                    }`}
                  >
                    {w}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {Array.from({ length: 6 }, (_, weekIdx) => (
                <tr key={weekIdx}>
                  {monthCells.slice(weekIdx * 7, weekIdx * 7 + 7).map((cell) => {
                    const dayOccs = getOccurrencesForDay(cell.ymd);
                    const dayDeadlines = getDeadlinesForDay(cell.ymd);
                    return (
                      <td
                        key={cell.ymd}
                        className={`border border-[#B8C4BE] align-top p-1 h-[24mm] ${
                          cell.inMonth ? 'bg-white' : 'bg-[#F5F7F6] text-[#777777]'
                        }`}
                      >
                        <div className="font-bold text-[8.5pt] tabular-nums mb-0.5">
                          {cell.date.getDate()}
                        </div>
                        <div className="space-y-0.5">
                          {dayOccs.map((occ) => (
                            <div
                              key={occ.occKey}
                              className="px-1 py-0.5 rounded-[2px] text-[7pt] leading-tight text-white break-words"
                              style={{ backgroundColor: occ.event.color || '#004B34' }}
                            >
                              {!occ.event.allDay && (
                                <span className="tabular-nums mr-0.5">{occ.startTimeHm}</span>
                              )}
                              {occ.event.title}
                            </div>
                          ))}
                          {dayDeadlines.map((dl) => (
                            <div
                              key={`pdl-${dl.surveyId}`}
                              className="px-1 py-0.5 rounded-[2px] border border-[#C83232] text-[#B02020] text-[7pt] leading-tight break-words"
                            >
                              締切: {dl.title}
                            </div>
                          ))}
                        </div>
                      </td>
                    );
                  })}
                </tr>
              ))}
            </tbody>
          </table>
        ) : (
          <div className="space-y-2">
            {(viewMode === 'week'
              ? weekDays.map((wd) => wd.ymd)
              : viewMode === 'day'
                ? [cursorYmd]
                : listGrouped.map(([ymd]) => ymd)
            ).map((ymd) => {
              const d = parseYmd(ymd);
              const dayOccs = getOccurrencesForDay(ymd);
              const dayDls = getDeadlinesForDay(ymd);
              if (viewMode === 'list' && dayOccs.length === 0 && dayDls.length === 0) return null;
              return (
                <div key={`pr-${ymd}`} className="border-b border-[#C4D0CA] pb-1.5 print-avoid-break">
                  <div className="font-bold text-[10pt] mb-1 tabular-nums">
                    {d.getFullYear()}年{d.getMonth() + 1}月{d.getDate()}日（{WEEKDAYS_JA[d.getDay()]}）
                  </div>
                  {dayOccs.length === 0 && dayDls.length === 0 ? (
                    <div className="text-[8.5pt] text-[#777777] pl-2">予定なし</div>
                  ) : (
                    <div className="space-y-1 pl-2">
                      {dayOccs.map((occ) => (
                        <div key={`pro-${occ.occKey}`} className="flex items-baseline gap-2 text-[9pt]">
                          <span
                            className="inline-block w-2 h-2 rounded-full shrink-0"
                            style={{ backgroundColor: occ.event.color || '#004B34' }}
                          />
                          <span className="tabular-nums font-semibold w-24 shrink-0">
                            {occ.event.allDay ? '終日' : `${occ.startTimeHm}〜${occ.endTimeHm}`}
                          </span>
                          <span className="font-bold">{occ.event.title}</span>
                          {occ.event.location && (
                            <span className="text-[8pt] text-[#555555]">({occ.event.location})</span>
                          )}
                        </div>
                      ))}
                      {dayDls.map((dl) => (
                        <div key={`prdl-${dl.surveyId}`} className="text-[9pt] text-[#B02020] font-bold">
                          フォーム受付締切: {dl.title}
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        )}
      </section>

      {/* Mobile Floating Add Event Button */}
      {!modalOpen && (
        <button
          type="button"
          onClick={() => openNewEventModal(activeMobileDay)}
          aria-label="予定を追加"
          className="sm:hidden fixed bottom-[max(1rem,env(safe-area-inset-bottom))] right-4 z-30 h-12 px-4 rounded-full bg-[var(--brand)] hover:bg-[var(--brand-dark)] text-white text-[13px] font-bold shadow-lg inline-flex items-center gap-1.5 cursor-pointer no-print"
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
          className="fixed inset-0 z-50 bg-black/45 flex items-center justify-center sm:p-4 anim-backdrop-enter"
          onPointerDown={(e) => {
            if (e.target === e.currentTarget) setModalOpen(false);
          }}
        >
          <form
            onSubmit={handleSaveEvent}
            className="w-full h-dvh sm:h-auto sm:max-w-lg sm:max-h-[90dvh] bg-white sm:border border-[#9FB0A8] sm:rounded-[3px] flex flex-col overflow-hidden anim-modal-enter shadow-2xl"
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
                  ref={titleInputRef}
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
          className="fixed inset-0 z-50 bg-black/45 flex items-center justify-center p-4 anim-backdrop-enter"
          onPointerDown={(e) => {
            if (e.target === e.currentTarget && !deleting) setDeleteTarget(null);
          }}
        >
          <div className="w-full max-w-md bg-white border border-[#9FB0A8] rounded-[3px] p-5 space-y-4 anim-modal-enter shadow-2xl">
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
