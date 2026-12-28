import { useCallback, useEffect, useMemo, useState } from 'react';
import { TopLoadingTrigger } from './TopLoadingBar';
import {
  Calendar,
  Check,
  CheckCircle2,
  CheckSquare,
  Circle,
  Clock,
  Columns3,
  ListTodo,
  Lock,
  Menu,
  PanelRightClose,
  Plus,
  Search,
  Share2,
  Star,
  Tag,
  Trash2,
  Users,
  X,
} from 'lucide-react';
import { useContextMenu } from './AppContextMenu';
import { UserAvatar } from './UserAvatar';
import { WorkspaceShareModal } from './WorkspaceShareModal';
import { useUiPreferences } from '../lib/uiPreferences';
import { workspaceApi } from '../lib/workspaceApi';
import type {
  TaskPriority,
  TaskStatus,
  WorkspaceCollaboratorUser,
  WorkspaceTaskRecord,
} from '../types/workspace';

interface WorkspaceTasksPageProps {
  token: string | null;
  currentUserId?: string;
}

type SmartView = 'active' | 'all' | 'today' | 'overdue' | 'mine' | 'starred' | 'shared' | 'done';
type SortKey = 'due' | 'priority' | 'updated';

const STATUS_LABELS: Record<TaskStatus, string> = {
  todo: '未着手',
  doing: '進行中',
  done: '完了',
};

const PRIORITY_LABELS: Record<TaskPriority, string> = {
  high: '高',
  medium: '中',
  low: '低',
};

const PRIORITY_COLORS: Record<TaskPriority, string> = {
  high: 'text-[#B91C1C] bg-[#FEE2E2] border-[#FECACA]',
  medium: 'text-[#9A6700] bg-[#FEF3C7] border-[#FDE68A]',
  low: 'text-[#475569] bg-[#F1F5F9] border-[#CBD5E1]',
};

const PRIORITY_RANK: Record<TaskPriority, number> = {
  high: 0,
  medium: 1,
  low: 2,
};

function todayYmd(): string {
  const d = new Date();
  const p = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`;
}

function addDaysYmd(days: number): string {
  const d = new Date();
  d.setDate(d.getDate() + days);
  const p = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`;
}

function formatDueShort(ymd: string): string {
  if (!ymd) return '';
  const today = todayYmd();
  if (ymd === today) return '今日';
  if (ymd === addDaysYmd(1)) return '明日';
  const parts = ymd.split('-');
  if (parts.length !== 3) return ymd;
  return `${Number(parts[1])}/${Number(parts[2])}`;
}

export function WorkspaceTasksPage({ token, currentUserId }: WorkspaceTasksPageProps) {
  const [prefs, updatePrefs] = useUiPreferences();
  const { openMenu } = useContextMenu();

  const [tasks, setTasks] = useState<WorkspaceTaskRecord[]>([]);
  const [portalUsers, setPortalUsers] = useState<WorkspaceCollaboratorUser[]>([]);
  const [loading, setLoading] = useState(true);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [toast, setToast] = useState<string | null>(null);

  const smartView = (prefs.tasksSmartView as SmartView) || 'active';
  const [selectedTag, setSelectedTag] = useState<string | null>(null);
  const viewMode = prefs.tasksViewMode;
  const [search, setSearch] = useState('');
  const prioFilter = prefs.tasksPrioFilter;
  const sortKey = prefs.tasksSortKey as SortKey;
  const setSmartView = (val: SmartView) => updatePrefs(() => ({ tasksSmartView: val }));
  const setViewMode = (val: 'list' | 'board') => updatePrefs(() => ({ tasksViewMode: val }));
  const setPrioFilter = (val: 'all' | TaskPriority) => updatePrefs(() => ({ tasksPrioFilter: val }));
  const setSortKey = (val: SortKey) => updatePrefs(() => ({ tasksSortKey: val as 'due' | 'priority' | 'updated' | 'title' }));

  const [quickTitle, setQuickTitle] = useState('');
  const [quickBoardTitles, setQuickBoardTitles] = useState<Record<TaskStatus, string>>({
    todo: '',
    doing: '',
    done: '',
  });
  const [mobileNavOpen, setMobileNavOpen] = useState(false);

  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [newSubtaskTitle, setNewSubtaskTitle] = useState('');
  const [newTagInput, setNewTagInput] = useState('');
  const [shareOpen, setShareOpen] = useState(false);
  const [deleteConfirmId, setDeleteConfirmId] = useState<string | null>(null);

  const [dragTaskId, setDragTaskId] = useState<string | null>(null);
  const [dropCol, setDropCol] = useState<TaskStatus | null>(null);

  const today = useMemo(() => todayYmd(), []);

  const flashToast = (msg: string) => {
    setToast(msg);
    window.setTimeout(() => setToast((cur) => (cur === msg ? null : cur)), 2000);
  };

  const loadAll = useCallback(async () => {
    setLoading(true);
    try {
      const [taskRes, userRes] = await Promise.all([
        workspaceApi.listTasks(token),
        workspaceApi.listPortalUsers(token).catch(() => ({ users: [] as WorkspaceCollaboratorUser[] })),
      ]);
      setTasks(taskRes.tasks || []);
      setPortalUsers(userRes.users || []);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'タスクの読み込みに失敗しました。');
    } finally {
      setLoading(false);
    }
  }, [token]);

  useEffect(() => {
    void loadAll();
  }, [loadAll]);

  const selectedTask = useMemo(
    () => tasks.find((t) => t.id === selectedId) || null,
    [tasks, selectedId]
  );

  const allTags = useMemo(() => {
    const counts = new Map<string, number>();
    for (const t of tasks) {
      for (const tag of t.tags) {
        counts.set(tag, (counts.get(tag) || 0) + 1);
      }
    }
    return Array.from(counts.entries()).sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0], 'ja'));
  }, [tasks]);

  const userById = useMemo(() => new Map(portalUsers.map((u) => [u.id, u])), [portalUsers]);

  const counts = useMemo(() => {
    let active = 0;
    let todayCnt = 0;
    let overdue = 0;
    let mine = 0;
    let starred = 0;
    let shared = 0;
    let done = 0;
    for (const t of tasks) {
      if (t.status === 'done') {
        done++;
      } else {
        active++;
        if (t.dueDate === today) todayCnt++;
        if (t.dueDate && t.dueDate < today) overdue++;
      }
      if (currentUserId && t.assigneeUserId === currentUserId && t.status !== 'done') mine++;
      if (t.isStarred && t.status !== 'done') starred++;
      if (t.isSharedWithMe || (t.sharedWithCount || 0) > 0) shared++;
    }
    return { all: tasks.length, active, today: todayCnt, overdue, mine, starred, shared, done };
  }, [tasks, today, currentUserId]);

  const filteredTasks = useMemo(() => {
    const q = search.trim().toLowerCase();
    const list = tasks.filter((t) => {
      if (selectedTag && !t.tags.includes(selectedTag)) return false;
      if (prioFilter !== 'all' && t.priority !== prioFilter) return false;
      if (smartView === 'active' && t.status === 'done') return false;
      if (smartView === 'done' && t.status !== 'done') return false;
      if (smartView === 'today' && (t.status === 'done' || t.dueDate !== today)) return false;
      if (smartView === 'overdue' && (t.status === 'done' || !t.dueDate || t.dueDate >= today)) {
        return false;
      }
      if (smartView === 'mine' && (!currentUserId || t.assigneeUserId !== currentUserId || t.status === 'done')) {
        return false;
      }
      if (smartView === 'starred' && !t.isStarred) return false;
      if (smartView === 'shared' && !t.isSharedWithMe && (t.sharedWithCount || 0) === 0) {
        return false;
      }
      if (q) {
        const hit =
          t.title.toLowerCase().includes(q) ||
          t.description.toLowerCase().includes(q) ||
          t.tags.some((tg) => tg.toLowerCase().includes(q));
        if (!hit) return false;
      }
      return true;
    });

    return [...list].sort((a, b) => {
      if (sortKey === 'priority') {
        const diff = PRIORITY_RANK[a.priority] - PRIORITY_RANK[b.priority];
        if (diff !== 0) return diff;
      }
      if (sortKey === 'due') {
        if (a.dueDate && !b.dueDate) return -1;
        if (!a.dueDate && b.dueDate) return 1;
        if (a.dueDate !== b.dueDate) return a.dueDate.localeCompare(b.dueDate);
      }
      return (b.updatedAt || '').localeCompare(a.updatedAt || '');
    });
  }, [tasks, smartView, selectedTag, prioFilter, search, sortKey, today, currentUserId]);

  const handleCreateTask = async (titleRaw: string, status: TaskStatus = 'todo') => {
    const title = titleRaw.trim();
    if (!title) return;
    setErrorMsg(null);
    try {
      const res = await workspaceApi.createTask(token, {
        title,
        status,
        priority: prioFilter !== 'all' ? prioFilter : 'medium',
        dueDate: smartView === 'today' ? today : '',
        assigneeUserId: smartView === 'mine' && currentUserId ? currentUserId : null,
        tags: selectedTag ? [selectedTag] : [],
        isStarred: smartView === 'starred',
      });
      setTasks((prev) => [res.task, ...prev]);
      flashToast('タスクを追加しました');
      return res.task;
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'タスクの作成に失敗しました。');
      return undefined;
    }
  };

  const handleUpdateTask = async (
    id: string,
    patch: Parameters<typeof workspaceApi.updateTask>[2]
  ) => {
    setErrorMsg(null);
    try {
      const res = await workspaceApi.updateTask(token, id, patch);
      setTasks((prev) => prev.map((t) => (t.id === id ? res.task : t)));
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : '更新に失敗しました。');
    }
  };

  const handleDeleteTask = async (id: string) => {
    setErrorMsg(null);
    try {
      await workspaceApi.deleteTask(token, id);
      setTasks((prev) => prev.filter((t) => t.id !== id));
      if (selectedId === id) setSelectedId(null);
      setDeleteConfirmId(null);
      flashToast('タスクを削除しました');
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : '削除に失敗しました。');
    }
  };

  const toggleDone = (task: WorkspaceTaskRecord) => {
    if (task.myAccess === 'viewer') return;
    const next: TaskStatus = task.status === 'done' ? 'todo' : 'done';
    void handleUpdateTask(task.id, { status: next });
  };

  const navItems: Array<{ key: SmartView; label: string; icon: typeof ListTodo; count: number; alert?: boolean }> = [
    { key: 'active', label: '未完了タスク', icon: ListTodo, count: counts.active },
    { key: 'today', label: '今日が期限', icon: Calendar, count: counts.today },
    { key: 'overdue', label: '期限切れ', icon: Clock, count: counts.overdue, alert: counts.overdue > 0 },
    { key: 'mine', label: '自分の担当', icon: CheckSquare, count: counts.mine },
    { key: 'starred', label: 'スター付き', icon: Star, count: counts.starred },
    { key: 'shared', label: '共有・依頼', icon: Users, count: counts.shared },
    { key: 'done', label: '完了済み', icon: CheckCircle2, count: counts.done },
    { key: 'all', label: 'すべて表示', icon: ListTodo, count: counts.all },
  ];

  const renderSidebar = () => (
    <div className="flex flex-col h-full p-3 gap-3 bg-[#FBFDFC]">
      <button
        type="button"
        onClick={async () => {
          const created = await handleCreateTask('新しいタスク');
          if (created) setSelectedId(created.id);
          setMobileNavOpen(false);
        }}
        className="w-full h-10 px-3 rounded-[3px] bg-[var(--brand)] hover:bg-[var(--brand-dark)] text-white text-[13px] font-bold inline-flex items-center justify-center gap-1.5 cursor-pointer"
      >
        <Plus className="w-4 h-4" />
        新規タスク
      </button>

      <nav className="flex-1 overflow-y-auto space-y-0.5">
        {navItems.map(({ key, label, icon: Icon, count, alert }) => {
          const active = !selectedTag && smartView === key;
          return (
            <button
              key={key}
              type="button"
              onClick={() => {
                setSelectedTag(null);
                setSmartView(key);
                setMobileNavOpen(false);
              }}
              className={`w-full px-2.5 h-9 rounded-[3px] text-[12.5px] font-semibold flex items-center justify-between gap-2 cursor-pointer transition-colors ${
                active
                  ? 'bg-[var(--brand-tint)] text-[var(--brand)] font-bold'
                  : 'text-[#333333] hover:bg-[#EEF2F0]'
              }`}
            >
              <span className="flex items-center gap-2 truncate">
                <Icon className={`w-4 h-4 shrink-0 ${alert && !active ? 'text-[#C83232]' : ''}`} />
                <span className="truncate">{label}</span>
              </span>
              {count > 0 && (
                <span
                  className={`text-[11px] tabular-nums shrink-0 ${
                    alert ? 'font-bold text-[#C83232]' : 'text-[#666666]'
                  }`}
                >
                  {count}
                </span>
              )}
            </button>
          );
        })}

        {allTags.length > 0 && (
          <div className="pt-3 mt-2 border-t border-[#DCE3DF] space-y-0.5">
            <div className="px-2.5 pb-1 text-[11px] font-bold text-[#666666]">タグ</div>
            {allTags.map(([tag, cnt]) => {
              const active = selectedTag === tag;
              return (
                <button
                  key={tag}
                  type="button"
                  onClick={() => {
                    setSelectedTag(active ? null : tag);
                    setSmartView('all');
                    setMobileNavOpen(false);
                  }}
                  className={`w-full px-2.5 h-8 rounded-[3px] text-[12px] font-semibold flex items-center justify-between gap-2 cursor-pointer ${
                    active
                      ? 'bg-[var(--brand-tint)] text-[var(--brand)] font-bold'
                      : 'text-[#444444] hover:bg-[#EEF2F0]'
                  }`}
                >
                  <span className="flex items-center gap-1.5 truncate">
                    <Tag className="w-3.5 h-3.5 shrink-0" />
                    <span className="truncate">{tag}</span>
                  </span>
                  <span className="text-[10.5px] text-[#666666] tabular-nums shrink-0">{cnt}</span>
                </button>
              );
            })}
          </div>
        )}
      </nav>
    </div>
  );

  const renderDetailPanel = (task: WorkspaceTaskRecord) => {
    const readOnly = task.myAccess === 'viewer';
    const doneSub = task.subtasks.filter((s) => s.done).length;
    return (
      <div className="flex flex-col h-full bg-[#FBFDFC]">
        <div className="shrink-0 px-3.5 py-2.5 border-b border-[#DCE3DF] flex items-center justify-between gap-2 bg-white">
          <div className="flex items-center gap-1.5">
            <button
              type="button"
              onClick={() => toggleDone(task)}
              disabled={readOnly}
              className={`h-7 px-2.5 rounded-[3px] border text-[11.5px] font-bold inline-flex items-center gap-1 cursor-pointer disabled:opacity-50 ${
                task.status === 'done'
                  ? 'border-[var(--brand)] bg-[var(--brand)] text-white'
                  : 'border-[#C4D0CA] bg-white hover:bg-[#F2F6F4] text-[#222222]'
              }`}
            >
              <Check className="w-3.5 h-3.5" />
              {task.status === 'done' ? '完了済' : '完了にする'}
            </button>
          </div>
          <div className="flex items-center gap-1">
            <button
              type="button"
              onClick={() => setShareOpen(true)}
              title="ポータル内共有"
              aria-label="共有"
              className={`h-8 w-8 rounded-full border inline-flex items-center justify-center cursor-pointer ${
                (task.sharedWithCount || 0) > 0
                  ? 'border-[var(--brand)] bg-[var(--brand-tint)] text-[var(--brand)]'
                  : 'border-[#C4D0CA] hover:bg-[#F2F6F4]'
              }`}
            >
              <Share2 className="w-3.5 h-3.5" />
            </button>
            <button
              type="button"
              onClick={() => setSelectedId(null)}
              aria-label="閉じる"
              className="h-8 w-8 rounded-full hover:bg-[#E7ECE9] inline-flex items-center justify-center cursor-pointer"
            >
              <PanelRightClose className="w-4 h-4 text-[#555555]" />
            </button>
          </div>
        </div>

        <div className="flex-1 overflow-y-auto p-4 space-y-4">
          {readOnly && (
            <div className="px-3 py-2 rounded-[3px] border border-[#C4D0CA] bg-[#F4F6F5] text-[12px] text-[#444444] flex items-center gap-1.5">
              <Lock className="w-3.5 h-3.5 shrink-0" />
              閲覧のみで共有されています。
            </div>
          )}

          {/* Title */}
          <input
            type="text"
            key={task.id + '-title'}
            defaultValue={task.title}
            disabled={readOnly}
            onBlur={(e) => {
              const v = e.target.value.trim();
              if (v && v !== task.title) void handleUpdateTask(task.id, { title: v });
            }}
            onKeyDown={(e) => {
              if (e.key === 'Enter') e.currentTarget.blur();
            }}
            className="w-full text-[16px] font-bold text-[#111111] bg-transparent border-b border-transparent focus:border-[var(--brand)] pb-1 focus:outline-none disabled:opacity-80"
          />

          {/* Status / Priority / Due / Assignee */}
          <div className="space-y-3 text-[12px]">
            <div className="grid grid-cols-2 gap-2">
              <div>
                <label className="block text-[11px] font-bold text-[#555555] mb-1">ステータス</label>
                <select
                  disabled={readOnly}
                  value={task.status}
                  onChange={(e) =>
                    void handleUpdateTask(task.id, { status: e.target.value as TaskStatus })
                  }
                  className="w-full h-8 px-2 rounded-[3px] border border-[#C4D0CA] bg-white font-semibold cursor-pointer disabled:bg-[#F5F7F6]"
                >
                  <option value="todo">未着手</option>
                  <option value="doing">進行中</option>
                  <option value="done">完了</option>
                </select>
              </div>
              <div>
                <label className="block text-[11px] font-bold text-[#555555] mb-1">優先度</label>
                <select
                  disabled={readOnly}
                  value={task.priority}
                  onChange={(e) =>
                    void handleUpdateTask(task.id, { priority: e.target.value as TaskPriority })
                  }
                  className="w-full h-8 px-2 rounded-[3px] border border-[#C4D0CA] bg-white font-semibold cursor-pointer disabled:bg-[#F5F7F6]"
                >
                  <option value="high">高</option>
                  <option value="medium">中</option>
                  <option value="low">低</option>
                </select>
              </div>
            </div>

            <div>
              <label className="block text-[11px] font-bold text-[#555555] mb-1">期限日</label>
              <input
                type="date"
                disabled={readOnly}
                value={task.dueDate}
                onChange={(e) => void handleUpdateTask(task.id, { dueDate: e.target.value })}
                className="w-full h-8 px-2 rounded-[3px] border border-[#C4D0CA] bg-white tabular-nums disabled:bg-[#F5F7F6]"
              />
              {!readOnly && (
                <div className="flex items-center gap-1 mt-1">
                  <button
                    type="button"
                    onClick={() => void handleUpdateTask(task.id, { dueDate: today })}
                    className="h-6 px-2 rounded-[2px] border border-[#C4D0CA] bg-white hover:bg-[#EAF4EE] text-[10.5px] font-semibold cursor-pointer"
                  >
                    今日
                  </button>
                  <button
                    type="button"
                    onClick={() => void handleUpdateTask(task.id, { dueDate: addDaysYmd(1) })}
                    className="h-6 px-2 rounded-[2px] border border-[#C4D0CA] bg-white hover:bg-[#EAF4EE] text-[10.5px] font-semibold cursor-pointer"
                  >
                    明日
                  </button>
                  <button
                    type="button"
                    onClick={() => void handleUpdateTask(task.id, { dueDate: addDaysYmd(7) })}
                    className="h-6 px-2 rounded-[2px] border border-[#C4D0CA] bg-white hover:bg-[#EAF4EE] text-[10.5px] font-semibold cursor-pointer"
                  >
                    1週間後
                  </button>
                  {task.dueDate && (
                    <button
                      type="button"
                      onClick={() => void handleUpdateTask(task.id, { dueDate: '' })}
                      className="h-6 px-2 text-[10.5px] text-[#666666] hover:underline cursor-pointer"
                    >
                      解除
                    </button>
                  )}
                </div>
              )}
            </div>

            <div>
              <label className="block text-[11px] font-bold text-[#555555] mb-1">担当者</label>
              <select
                disabled={readOnly}
                value={task.assigneeUserId || ''}
                onChange={(e) =>
                  void handleUpdateTask(task.id, {
                    assigneeUserId: e.target.value || null,
                  })
                }
                className="w-full h-8 px-2 rounded-[3px] border border-[#C4D0CA] bg-white cursor-pointer disabled:bg-[#F5F7F6]"
              >
                <option value="">未割り当て</option>
                {portalUsers.map((u) => (
                  <option key={u.id} value={u.id}>
                    {u.displayName}（{u.email}）
                  </option>
                ))}
              </select>
            </div>
          </div>

          {/* Tags */}
          <div className="space-y-1.5 pt-3 border-t border-[#DCE3DF]">
            <div className="text-[11px] font-bold text-[#555555]">タグ</div>
            <div className="flex flex-wrap gap-1.5">
              {task.tags.map((tg) => (
                <span
                  key={tg}
                  className="inline-flex items-center gap-1 px-2 py-0.5 rounded-[2px] border border-[#C4D0CA] bg-white text-[11px] font-semibold"
                >
                  {tg}
                  {!readOnly && (
                    <button
                      type="button"
                      onClick={() =>
                        void handleUpdateTask(task.id, {
                          tags: task.tags.filter((x) => x !== tg),
                        })
                      }
                      aria-label={`${tg}を削除`}
                      className="text-[#888888] hover:text-[#C83232] cursor-pointer"
                    >
                      <X className="w-3 h-3" />
                    </button>
                  )}
                </span>
              ))}
            </div>
            {!readOnly && (
              <form
                onSubmit={(e) => {
                  e.preventDefault();
                  const v = newTagInput.trim();
                  if (!v || task.tags.includes(v)) return;
                  void handleUpdateTask(task.id, { tags: [...task.tags, v] });
                  setNewTagInput('');
                }}
                className="flex gap-1.5"
              >
                <input
                  type="text"
                  value={newTagInput}
                  onChange={(e) => setNewTagInput(e.target.value)}
                  placeholder="タグを追加..."
                  className="flex-1 h-7 px-2 rounded-[3px] border border-[#C4D0CA] bg-white text-[11.5px]"
                />
                <button
                  type="submit"
                  className="h-7 px-2.5 rounded-[3px] border border-[#C4D0CA] bg-white hover:bg-[#F2F6F4] text-[11px] font-bold cursor-pointer"
                >
                  追加
                </button>
              </form>
            )}
          </div>

          {/* Subtasks */}
          <div className="space-y-2 pt-3 border-t border-[#DCE3DF]">
            <div className="flex items-center justify-between text-[11.5px] font-bold text-[#444444]">
              <span>チェックリスト</span>
              {task.subtasks.length > 0 && (
                <span className="tabular-nums text-[#666666]">
                  {doneSub}/{task.subtasks.length}
                </span>
              )}
            </div>
            <div className="space-y-1.5">
              {task.subtasks.map((st) => (
                <div key={st.id} className="flex items-center gap-2 text-[12.5px]">
                  <input
                    type="checkbox"
                    checked={st.done}
                    disabled={readOnly}
                    onChange={() =>
                      void handleUpdateTask(task.id, {
                        subtasks: task.subtasks.map((x) =>
                          x.id === st.id ? { ...x, done: !x.done } : x
                        ),
                      })
                    }
                    className="accent-[var(--brand)] cursor-pointer shrink-0"
                  />
                  <span className={`flex-1 min-w-0 break-words ${st.done ? 'line-through text-[#888888]' : ''}`}>
                    {st.title}
                  </span>
                  {!readOnly && (
                    <button
                      type="button"
                      aria-label="削除"
                      onClick={() =>
                        void handleUpdateTask(task.id, {
                          subtasks: task.subtasks.filter((x) => x.id !== st.id),
                        })
                      }
                      className="text-[#9AA6A0] hover:text-[#C83232] cursor-pointer shrink-0"
                    >
                      <X className="w-3.5 h-3.5" />
                    </button>
                  )}
                </div>
              ))}
            </div>
            {!readOnly && (
              <form
                onSubmit={(e) => {
                  e.preventDefault();
                  const v = newSubtaskTitle.trim();
                  if (!v) return;
                  void handleUpdateTask(task.id, {
                    subtasks: [
                      ...task.subtasks,
                      { id: `st_${Date.now()}`, title: v, done: false },
                    ],
                  });
                  setNewSubtaskTitle('');
                }}
                className="flex gap-1.5"
              >
                <input
                  type="text"
                  value={newSubtaskTitle}
                  onChange={(e) => setNewSubtaskTitle(e.target.value)}
                  placeholder="サブタスクを追加..."
                  className="flex-1 h-8 px-2 rounded-[3px] border border-[#C4D0CA] bg-white text-[12px]"
                />
                <button
                  type="submit"
                  className="h-8 px-2.5 rounded-[3px] border border-[var(--brand)] text-[var(--brand)] text-[11.5px] font-bold cursor-pointer"
                >
                  追加
                </button>
              </form>
            )}
          </div>

          {/* Notes */}
          <div className="space-y-1.5 pt-3 border-t border-[#DCE3DF]">
            <label className="block text-[11px] font-bold text-[#555555]">詳細・メモ</label>
            <textarea
              key={task.id + '-desc'}
              rows={5}
              disabled={readOnly}
              defaultValue={task.description}
              onBlur={(e) => {
                if (e.target.value !== task.description) {
                  void handleUpdateTask(task.id, { description: e.target.value });
                }
              }}
              placeholder="手順・参考リンク・引き継ぎメモなど..."
              className="w-full p-2.5 rounded-[3px] border border-[#C4D0CA] bg-white text-[12.5px] leading-relaxed disabled:bg-[#F5F7F6]"
            />
          </div>

          {/* Footer Delete */}
          {!readOnly && (
            <div className="pt-3 border-t border-[#DCE3DF] flex items-center justify-between text-[11px] text-[#666666]">
              <span>作成：{task.ownerName || '自分'}</span>
              {deleteConfirmId === task.id ? (
                <div className="flex items-center gap-1.5">
                  <button
                    type="button"
                    onClick={() => void handleDeleteTask(task.id)}
                    className="h-7 px-2.5 rounded-[3px] bg-[#C83232] text-white font-bold cursor-pointer"
                  >
                    削除する
                  </button>
                  <button
                    type="button"
                    onClick={() => setDeleteConfirmId(null)}
                    className="h-7 px-2 rounded-[3px] border border-[#C4D0CA] bg-white cursor-pointer"
                  >
                    戻す
                  </button>
                </div>
              ) : (
                <button
                  type="button"
                  onClick={() => setDeleteConfirmId(task.id)}
                  className="inline-flex items-center gap-1 text-[#C83232] hover:underline font-semibold cursor-pointer"
                >
                  <Trash2 className="w-3.5 h-3.5" />
                  タスクを削除
                </button>
              )}
            </div>
          )}
        </div>
      </div>
    );
  };

  return (
    <div className="flex-1 flex min-h-0 bg-white overflow-hidden relative">
      {/* Left Sidebar */}
      <aside className="hidden md:flex w-[220px] shrink-0 flex-col border-r border-[#DCE3DF]">
        {renderSidebar()}
      </aside>

      {/* Mobile Drawer */}
      {mobileNavOpen && (
        <div className="fixed inset-0 z-40 md:hidden flex">
          <div className="fixed inset-0 bg-black/40" onClick={() => setMobileNavOpen(false)} />
          <aside className="relative z-10 w-[240px] max-w-[80vw] h-full bg-[#FBFDFC] border-r border-[#DCE3DF] shadow-2xl">
            <div className="px-3 py-2 border-b border-[#DCE3DF] flex items-center justify-between">
              <span className="text-[13px] font-bold">タスク管理</span>
              <button
                type="button"
                onClick={() => setMobileNavOpen(false)}
                aria-label="閉じる"
                className="w-8 h-8 rounded-full hover:bg-[#E7ECE9] inline-flex items-center justify-center cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            {renderSidebar()}
          </aside>
        </div>
      )}

      {/* Main Content */}
      <section className="flex-1 min-w-0 flex flex-col overflow-hidden bg-white">
        {/* Toolbar */}
        <div className="shrink-0 px-3 sm:px-4 py-2 border-b border-[#DCE3DF] flex flex-wrap items-center gap-2 bg-white">
          <button
            type="button"
            onClick={() => setMobileNavOpen(true)}
            aria-label="メニュー"
            className="md:hidden h-9 w-9 rounded-full hover:bg-[#F2F6F4] inline-flex items-center justify-center cursor-pointer shrink-0"
          >
            <Menu className="w-4 h-4" />
          </button>

          <div className="relative flex-1 min-w-[150px] max-w-[360px]">
            <Search className="w-4 h-4 text-[#7A8781] absolute left-2.5 top-1/2 -translate-y-1/2 pointer-events-none" />
            <input
              type="search"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="タスク・タグを検索"
              className="w-full h-9 pl-9 pr-2.5 rounded-[3px] border border-[#C4D0CA] bg-[#F7FAF8] focus:bg-white text-[12.5px] focus:outline-none focus:border-[var(--brand)]"
            />
          </div>

          <select
            aria-label="優先度フィルタ"
            value={prioFilter}
            onChange={(e) => setPrioFilter(e.target.value as 'all' | TaskPriority)}
            className="h-9 min-w-[108px] flex-1 sm:flex-none px-2 rounded-[3px] border border-[#C4D0CA] bg-white text-[12px] font-semibold cursor-pointer"
          >
            <option value="all">優先度: すべて</option>
            <option value="high">高</option>
            <option value="medium">中</option>
            <option value="low">低</option>
          </select>

          <select
            aria-label="並び替え"
            value={sortKey}
            onChange={(e) => setSortKey(e.target.value as SortKey)}
            className="h-9 min-w-[104px] flex-1 sm:flex-none px-2 rounded-[3px] border border-[#C4D0CA] bg-white text-[12px] font-semibold cursor-pointer"
          >
            <option value="due">期限日順</option>
            <option value="priority">優先度順</option>
            <option value="updated">更新日順</option>
          </select>

          <div className="inline-flex border border-[#C4D0CA] rounded-[3px] overflow-hidden shrink-0">
            <button
              type="button"
              onClick={() => setViewMode('list')}
              className={`h-9 px-2.5 text-[11.5px] font-bold inline-flex items-center gap-1 cursor-pointer ${
                viewMode === 'list' ? 'bg-[var(--brand)] text-white' : 'bg-white text-[#444444]'
              }`}
            >
              <ListTodo className="w-3.5 h-3.5" />
              リスト
            </button>
            <button
              type="button"
              onClick={() => setViewMode('board')}
              className={`h-9 px-2.5 text-[11.5px] font-bold inline-flex items-center gap-1 border-l border-[#C4D0CA] cursor-pointer ${
                viewMode === 'board' ? 'bg-[var(--brand)] text-white' : 'bg-white text-[#444444]'
              }`}
            >
              <Columns3 className="w-3.5 h-3.5" />
              ボード
            </button>
          </div>
        </div>

        {/* Quick add bar (List view) */}
        {viewMode === 'list' && (
          <form
            onSubmit={async (e) => {
              e.preventDefault();
              if (!quickTitle.trim()) return;
              const t = quickTitle;
              setQuickTitle('');
              await handleCreateTask(t, 'todo');
            }}
            className="shrink-0 px-3 sm:px-4 py-2 border-b border-[#E7ECE9] bg-[#FBFDFC] flex items-center gap-2"
          >
            <Plus className="w-4 h-4 text-[var(--brand)] shrink-0" />
            <input
              type="text"
              value={quickTitle}
              onChange={(e) => setQuickTitle(e.target.value)}
              placeholder="タスクを入力して Enter で素早く追加..."
              className="flex-1 min-w-0 h-8 bg-transparent text-[13px] focus:outline-none"
            />
            {quickTitle.trim() && (
              <button
                type="submit"
                className="h-9 sm:h-7 px-3.5 sm:px-3 rounded-[3px] bg-[var(--brand)] text-white text-[12px] sm:text-[11.5px] font-bold cursor-pointer shrink-0 whitespace-nowrap"
              >
                追加
              </button>
            )}
          </form>
        )}

        {errorMsg && (
          <div className="shrink-0 px-4 py-2 border-b border-[#E5B8B8] bg-[#FDF2F2] text-[12px] text-[#A82020] flex items-center justify-between gap-2">
            <span>{errorMsg}</span>
            <button type="button" onClick={() => setErrorMsg(null)} className="cursor-pointer">
              <X className="w-4 h-4" />
            </button>
          </div>
        )}

        {/* Body */}
        <div className="flex-1 overflow-auto p-3 sm:p-4">
          {loading ? (
            <TopLoadingTrigger />
          ) : viewMode === 'board' ? (
            <div className="grid grid-cols-1 md:grid-cols-3 gap-3 min-h-[420px] items-start">
              {(['todo', 'doing', 'done'] as TaskStatus[]).map((colStatus) => {
                const colTasks =
                  colStatus === 'done' && smartView === 'active'
                    ? tasks.filter((t) => t.status === 'done')
                    : filteredTasks.filter((t) => t.status === colStatus);
                const isDrop = dropCol === colStatus;
                return (
                  <div
                    key={colStatus}
                    onDragOver={(e) => {
                      if (dragTaskId) {
                        e.preventDefault();
                        setDropCol(colStatus);
                      }
                    }}
                    onDragLeave={() => setDropCol(null)}
                    onDrop={(e) => {
                      e.preventDefault();
                      if (dragTaskId) {
                        void handleUpdateTask(dragTaskId, { status: colStatus });
                      }
                      setDragTaskId(null);
                      setDropCol(null);
                    }}
                    className={`rounded-[3px] border p-2.5 space-y-2 min-h-[360px] transition-colors ${
                      isDrop
                        ? 'border-[var(--brand)] bg-[var(--brand-tint)]'
                        : 'border-[#DCE3DF] bg-[#F5F8F6]'
                    }`}
                  >
                    <div className="flex items-center justify-between px-1 pb-1">
                      <span className="text-[12.5px] font-bold text-[#222222]">
                        {STATUS_LABELS[colStatus]}
                      </span>
                      <span className="text-[11px] font-semibold text-[#666666] tabular-nums">
                        {colTasks.length}
                      </span>
                    </div>

                    <div className="space-y-2">
                      {colTasks.map((task) => {
                        const overdue = task.status !== 'done' && task.dueDate && task.dueDate < today;
                        const assignee = task.assigneeUserId
                          ? userById.get(task.assigneeUserId)
                          : null;
                        const subDone = task.subtasks.filter((s) => s.done).length;
                        return (
                          <div
                            key={task.id}
                            draggable={task.myAccess !== 'viewer'}
                            onDragStart={() => setDragTaskId(task.id)}
                            onDragEnd={() => {
                              setDragTaskId(null);
                              setDropCol(null);
                            }}
                            onClick={() => setSelectedId(task.id)}
                            onContextMenu={(e) => {
                              const readOnly = task.myAccess === 'viewer';
                              openMenu(
                                e,
                                [
                                  {
                                    label: '詳細を開く',
                                    icon: CheckSquare,
                                    onClick: () => setSelectedId(task.id),
                                  },
                                  ...(!readOnly
                                    ? [
                                        {
                                          label: task.status === 'done' ? '未完了に戻す' : '完了にする',
                                          icon: task.status === 'done' ? Circle : CheckCircle2,
                                          onClick: () =>
                                            void handleUpdateTask(task.id, {
                                              status: task.status === 'done' ? 'todo' : 'done',
                                            }),
                                        },
                                        {
                                          label: task.isStarred ? 'スターを外す' : 'スターを付ける',
                                          icon: Star,
                                          onClick: () =>
                                            void handleUpdateTask(task.id, {
                                              isStarred: !task.isStarred,
                                            }),
                                        },
                                        { divider: true },
                                        { header: true, label: '優先度' },
                                        {
                                          label: '高',
                                          checked: task.priority === 'high',
                                          onClick: () =>
                                            void handleUpdateTask(task.id, { priority: 'high' }),
                                        },
                                        {
                                          label: '中',
                                          checked: task.priority === 'medium',
                                          onClick: () =>
                                            void handleUpdateTask(task.id, { priority: 'medium' }),
                                        },
                                        {
                                          label: '低',
                                          checked: task.priority === 'low',
                                          onClick: () =>
                                            void handleUpdateTask(task.id, { priority: 'low' }),
                                        },
                                        { divider: true },
                                        {
                                          label: '削除',
                                          icon: Trash2,
                                          danger: true,
                                          onClick: () => setDeleteConfirmId(task.id),
                                        },
                                      ]
                                    : []),
                                ],
                                task.title
                              );
                            }}
                            className={`p-3 rounded-[3px] border bg-white cursor-pointer space-y-2 transition-colors ${
                              selectedId === task.id
                                ? 'border-[var(--brand)] ring-1 ring-[var(--brand)]'
                                : 'border-[#C4D0CA] hover:border-[var(--brand)]'
                            }`}
                          >
                            <div className="flex items-start justify-between gap-2">
                              <span
                                className={`text-[13px] font-semibold leading-snug break-words ${
                                  task.status === 'done'
                                    ? 'line-through text-[#888888]'
                                    : 'text-[#111111]'
                                }`}
                              >
                                {task.title}
                              </span>
                              <button
                                type="button"
                                aria-label="スター"
                                onClick={(e) => {
                                  e.stopPropagation();
                                  void handleUpdateTask(task.id, { isStarred: !task.isStarred });
                                }}
                                className={`shrink-0 cursor-pointer ${
                                  task.isStarred ? 'text-[#C88A00]' : 'text-[#D0D7D3]'
                                }`}
                              >
                                <Star
                                  className="w-3.5 h-3.5"
                                  fill={task.isStarred ? 'currentColor' : 'none'}
                                />
                              </button>
                            </div>
                            <div className="flex flex-wrap items-center justify-between gap-1.5 text-[10.5px]">
                              <div className="flex flex-wrap items-center gap-1">
                                <span
                                  className={`px-1.5 py-0.5 rounded-[2px] border font-bold ${PRIORITY_COLORS[task.priority]}`}
                                >
                                  {PRIORITY_LABELS[task.priority]}
                                </span>
                                {task.dueDate && (
                                  <span
                                    className={`tabular-nums font-semibold ${
                                      overdue ? 'text-[#C83232]' : 'text-[#555555]'
                                    }`}
                                  >
                                    {formatDueShort(task.dueDate)}
                                  </span>
                                )}
                                {task.subtasks.length > 0 && (
                                  <span className="text-[#666666] tabular-nums">
                                    ✓ {subDone}/{task.subtasks.length}
                                  </span>
                                )}
                                {(task.sharedWithCount || 0) > 0 && (
                                  <Users className="w-3 h-3 text-[var(--brand)]" />
                                )}
                              </div>
                              {assignee && (
                                <UserAvatar
                                  displayName={assignee.displayName}
                                  email={assignee.email}
                                  avatarUrl={assignee.avatarUrl}
                                  size="xs"
                                />
                              )}
                            </div>
                          </div>
                        );
                      })}
                    </div>

                    <form
                      onSubmit={async (e) => {
                        e.preventDefault();
                        const val = quickBoardTitles[colStatus].trim();
                        if (!val) return;
                        setQuickBoardTitles((p) => ({ ...p, [colStatus]: '' }));
                        await handleCreateTask(val, colStatus);
                      }}
                      className="pt-1"
                    >
                      <input
                        type="text"
                        value={quickBoardTitles[colStatus]}
                        onChange={(e) =>
                          setQuickBoardTitles((p) => ({ ...p, [colStatus]: e.target.value }))
                        }
                        placeholder="+ カードを追加"
                        className="w-full h-8 px-2 rounded-[3px] border border-dashed border-[#C4D0CA] bg-white/70 focus:bg-white text-[12px] focus:outline-none focus:border-[var(--brand)]"
                      />
                    </form>
                  </div>
                );
              })}
            </div>
          ) : filteredTasks.length === 0 ? (
            <div className="py-14 text-center space-y-2 text-[#666666]">
              <CheckCircle2 className="w-8 h-8 mx-auto text-[#B8C4BE]" />
              <p className="text-[13.5px] font-semibold">該当するタスクはありません。</p>
            </div>
          ) : (
            <div className="border border-[#DCE3DF] rounded-[3px] divide-y divide-[#E7ECE9] bg-white">
              {filteredTasks.map((task) => {
                const overdue = task.status !== 'done' && task.dueDate && task.dueDate < today;
                const assignee = task.assigneeUserId ? userById.get(task.assigneeUserId) : null;
                const subDone = task.subtasks.filter((s) => s.done).length;
                return (
                  <div
                    key={task.id}
                    onClick={() => setSelectedId(task.id)}
                    onContextMenu={(e) => {
                      const readOnly = task.myAccess === 'viewer';
                      openMenu(
                        e,
                        [
                          {
                            label: '詳細を開く',
                            icon: CheckSquare,
                            onClick: () => setSelectedId(task.id),
                          },
                          ...(!readOnly
                            ? [
                                {
                                  label: task.status === 'done' ? '未完了に戻す' : '完了にする',
                                  icon: task.status === 'done' ? Circle : CheckCircle2,
                                  onClick: () =>
                                    void handleUpdateTask(task.id, {
                                      status: task.status === 'done' ? 'todo' : 'done',
                                    }),
                                },
                                {
                                  label: task.isStarred ? 'スターを外す' : 'スターを付ける',
                                  icon: Star,
                                  onClick: () =>
                                    void handleUpdateTask(task.id, {
                                      isStarred: !task.isStarred,
                                    }),
                                },
                                { divider: true },
                                { header: true, label: '優先度' },
                                {
                                  label: '高',
                                  checked: task.priority === 'high',
                                  onClick: () =>
                                    void handleUpdateTask(task.id, { priority: 'high' }),
                                },
                                {
                                  label: '中',
                                  checked: task.priority === 'medium',
                                  onClick: () =>
                                    void handleUpdateTask(task.id, { priority: 'medium' }),
                                },
                                {
                                  label: '低',
                                  checked: task.priority === 'low',
                                  onClick: () =>
                                    void handleUpdateTask(task.id, { priority: 'low' }),
                                },
                                { divider: true },
                                {
                                  label: '削除',
                                  icon: Trash2,
                                  danger: true,
                                  onClick: () => setDeleteConfirmId(task.id),
                                },
                              ]
                            : []),
                        ],
                        task.title
                      );
                    }}
                    className={`px-3 py-2.5 flex items-center gap-2.5 cursor-pointer transition-colors ${
                      selectedId === task.id ? 'bg-[var(--brand-tint)]' : 'hover:bg-[#F7FAF8]'
                    }`}
                  >
                    <button
                      type="button"
                      disabled={task.myAccess === 'viewer'}
                      onClick={(e) => {
                        e.stopPropagation();
                        toggleDone(task);
                      }}
                      aria-label="完了切替"
                      className="shrink-0 cursor-pointer disabled:opacity-50"
                    >
                      {task.status === 'done' ? (
                        <CheckCircle2 className="w-5 h-5 text-[var(--brand)]" />
                      ) : (
                        <Circle className="w-5 h-5 text-[#9AA6A0] hover:text-[var(--brand)]" />
                      )}
                    </button>

                    <div className="flex-1 min-w-0">
                      <div className="flex items-center gap-2 min-w-0">
                        <span
                          className={`text-[13.5px] font-semibold truncate ${
                            task.status === 'done' ? 'line-through text-[#888888]' : 'text-[#111111]'
                          }`}
                        >
                          {task.title}
                        </span>
                        {task.status === 'doing' && (
                          <span className="px-1.5 py-0.5 rounded-[2px] bg-[#EDF4FB] border border-[#B6CBE4] text-[#1D4E89] text-[10px] font-bold shrink-0">
                            進行中
                          </span>
                        )}
                      </div>
                      <div className="mt-0.5 flex flex-wrap items-center gap-x-2.5 gap-y-0.5 text-[11px] text-[#666666]">
                        {task.tags.map((tg) => (
                          <span key={tg} className="text-[var(--brand)] font-semibold">
                            #{tg}
                          </span>
                        ))}
                        {task.subtasks.length > 0 && (
                          <span className="tabular-nums">
                            サブ {subDone}/{task.subtasks.length}
                          </span>
                        )}
                        {(task.isSharedWithMe || (task.sharedWithCount || 0) > 0) && (
                          <span className="inline-flex items-center gap-0.5 text-[#1D4E89] font-semibold">
                            <Users className="w-3 h-3" />
                            {task.isSharedWithMe ? '共有' : `${task.sharedWithCount}人`}
                          </span>
                        )}
                      </div>
                    </div>

                    <span
                      className={`hidden sm:inline-block px-1.5 py-0.5 rounded-[2px] border text-[10.5px] font-bold shrink-0 ${PRIORITY_COLORS[task.priority]}`}
                    >
                      {PRIORITY_LABELS[task.priority]}
                    </span>

                    {task.dueDate && (
                      <span
                        className={`text-[11.5px] tabular-nums font-semibold shrink-0 ${
                          overdue ? 'text-[#C83232]' : 'text-[#555555]'
                        }`}
                      >
                        {formatDueShort(task.dueDate)}
                      </span>
                    )}

                    {assignee && (
                      <span className="hidden sm:inline-flex shrink-0" title={assignee.displayName}>
                        <UserAvatar
                          displayName={assignee.displayName}
                          email={assignee.email}
                          avatarUrl={assignee.avatarUrl}
                          size="xs"
                        />
                      </span>
                    )}

                    <button
                      type="button"
                      aria-label="スター"
                      onClick={(e) => {
                        e.stopPropagation();
                        void handleUpdateTask(task.id, { isStarred: !task.isStarred });
                      }}
                      className={`shrink-0 cursor-pointer ${
                        task.isStarred ? 'text-[#C88A00]' : 'text-[#D0D7D3] hover:text-[#C88A00]'
                      }`}
                    >
                      <Star
                        className="w-4 h-4"
                        fill={task.isStarred ? 'currentColor' : 'none'}
                      />
                    </button>
                  </div>
                );
              })}
            </div>
          )}
        </div>
      </section>

      {/* Desktop Right Inspector */}
      {selectedTask && (
        <aside className="hidden lg:flex w-[320px] xl:w-[350px] shrink-0 flex-col border-l border-[#DCE3DF]">
          {renderDetailPanel(selectedTask)}
        </aside>
      )}

      {/* Mobile Detail Sheet */}
      {selectedTask && (
        <div className="fixed inset-0 z-40 lg:hidden flex justify-end">
          <div className="fixed inset-0 bg-black/40" onClick={() => setSelectedId(null)} />
          <aside className="relative z-10 w-full max-w-[380px] h-full bg-white shadow-2xl border-l border-[#DCE3DF]">
            {renderDetailPanel(selectedTask)}
          </aside>
        </div>
      )}

      {shareOpen && selectedTask && (
        <WorkspaceShareModal
          token={token}
          resourceType="task"
          resourceId={selectedTask.id}
          title={selectedTask.title}
          initialTab="portal"
          hideExternalTab
          shareEnabled={false}
          shareToken={null}
          onClose={() => setShareOpen(false)}
          onToggleEnabled={async () => {}}
          onCollaboratorsChanged={(count) => {
            setTasks((prev) =>
              prev.map((t) => (t.id === selectedTask.id ? { ...t, sharedWithCount: count } : t))
            );
          }}
        />
      )}

      {toast && (
        <div className="fixed bottom-4 left-1/2 -translate-x-1/2 z-50 px-4 py-2 rounded-[3px] bg-[#1A2B24] text-white text-[12.5px] font-semibold shadow-lg">
          {toast}
        </div>
      )}
    </div>
  );
}
