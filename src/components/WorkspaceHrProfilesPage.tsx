import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Award,
  Briefcase,
  Building2,
  Calendar,
  Camera,
  Check,
  Copy,
  Crop,
  Download,
  Edit3,
  LayoutGrid,
  List,
  Lock,
  Mail,
  MapPin,
  Maximize2,
  Menu,
  MessageSquare,
  Minimize2,
  Phone,
  Plus,
  Printer,
  Search,
  Star,
  Trash2,
  UserPlus,
  Users,
  X,
} from 'lucide-react';
import { ImageCropModal } from './ImageCropModal';
import { TopLoadingTrigger } from './TopLoadingBar';
import { UserAvatar } from './UserAvatar';
import { useContextMenu } from './AppContextMenu';
import { openPrintDialog } from './PrintDialog';
import { useUiPreferences } from '../lib/uiPreferences';
import { workspaceApi } from '../lib/workspaceApi';
import type {
  HrCareerEntry,
  HrEmploymentStatus,
  HrEmploymentType,
  HrProfileRecord,
  WorkspaceCollaboratorUser,
} from '../types/workspace';

interface WorkspaceHrProfilesPageProps {
  token: string | null;
  currentUserId?: string;
  initialProfileId?: string | null;
}

const EMPLOYMENT_TYPE_LABELS: Record<HrEmploymentType, string> = {
  full_time: '正社員',
  contract: '契約社員',
  part_time: 'パート・アルバイト',
  contractor: '業務委託',
  executive: '役員',
};

const STATUS_LABELS: Record<HrEmploymentStatus, string> = {
  active: '在籍',
  leave: '休職',
  retired: '退職',
};

const STATUS_STYLES: Record<HrEmploymentStatus, string> = {
  active: 'bg-[#E6F4EC] text-[#0F6B3E] border-[#B7DFC7]',
  leave: 'bg-[#FEF6E0] text-[#8C5B00] border-[#F0D890]',
  retired: 'bg-[#F3F4F6] text-[#555555] border-[#D1D5DB]',
};

const EMPTY_DRAFT = {
  linkedUserId: '' as string,
  employeeCode: '',
  fullName: '',
  fullNameKana: '',
  fullNameEn: '',
  avatarUrl: null as string | null,
  department: '',
  jobTitle: '',
  employmentType: 'full_time' as HrEmploymentType,
  status: 'active' as HrEmploymentStatus,
  hireDate: '',
  birthDate: '',
  workLocation: '',
  managerName: '',
  email: '',
  phone: '',
  chatHandle: '',
  emergencyContact: '',
  bio: '',
  skills: [] as string[],
  certifications: [] as string[],
  careerHistory: [] as HrCareerEntry[],
  privateHrNote: '',
  isStarred: false,
};

type ProfileDraft = typeof EMPTY_DRAFT;
type SmartFilter = 'all' | 'active' | 'leave' | 'retired' | 'starred';

function profileToDraft(p: HrProfileRecord): ProfileDraft {
  return {
    linkedUserId: p.linkedUserId || '',
    employeeCode: p.employeeCode || '',
    fullName: p.fullName || '',
    fullNameKana: p.fullNameKana || '',
    fullNameEn: p.fullNameEn || '',
    avatarUrl: p.avatarUrl ?? null,
    department: p.department || '',
    jobTitle: p.jobTitle || '',
    employmentType: p.employmentType || 'full_time',
    status: p.status || 'active',
    hireDate: p.hireDate || '',
    birthDate: p.birthDate || '',
    workLocation: p.workLocation || '',
    managerName: p.managerName || '',
    email: p.email || '',
    phone: p.phone || '',
    chatHandle: p.chatHandle || '',
    emergencyContact: p.emergencyContact || '',
    bio: p.bio || '',
    skills: [...(p.skills || [])],
    certifications: [...(p.certifications || [])],
    careerHistory: (p.careerHistory || []).map((c) => ({ ...c })),
    privateHrNote: p.privateHrNote || '',
    isStarred: Boolean(p.isStarred),
  };
}

function csvCell(value: string): string {
  const safe = /^[=+\-@\t\r]/.test(value) ? `'${value}` : value;
  return `"${safe.replace(/"/g, '""')}"`;
}

function calcTenure(hireDate: string): string {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(hireDate)) return '';
  const start = new Date(`${hireDate}T00:00:00`);
  if (Number.isNaN(start.getTime())) return '';
  const now = new Date();
  let months = (now.getFullYear() - start.getFullYear()) * 12 + (now.getMonth() - start.getMonth());
  if (now.getDate() < start.getDate()) months -= 1;
  if (months < 0) return '';
  const y = Math.floor(months / 12);
  const m = months % 12;
  if (y === 0) return `${m}か月`;
  if (m === 0) return `${y}年`;
  return `${y}年${m}か月`;
}

export function WorkspaceHrProfilesPage({
  token,
  currentUserId,
  initialProfileId,
}: WorkspaceHrProfilesPageProps) {
  const [prefs, updatePrefs] = useUiPreferences();
  const { openMenu } = useContextMenu();

  const [profiles, setProfiles] = useState<HrProfileRecord[]>([]);
  const [portalUsers, setPortalUsers] = useState<WorkspaceCollaboratorUser[]>([]);
  const [isOwner, setIsOwner] = useState(false);
  const [loading, setLoading] = useState(true);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [toast, setToast] = useState<string | null>(null);

  const [smartFilter, setSmartFilter] = useState<SmartFilter>('active');
  const [deptFilter, setDeptFilter] = useState<string>('all');
  const [empTypeFilter, setEmpTypeFilter] = useState<HrEmploymentType | 'all'>('all');
  const [search, setSearch] = useState('');
  const [mobileNavOpen, setMobileNavOpen] = useState(false);

  const [selectedId, setSelectedId] = useState<string | null>(initialProfileId ?? null);
  const [editing, setEditing] = useState(false);
  const [creating, setCreating] = useState(false);
  const [draft, setDraft] = useState<ProfileDraft>(EMPTY_DRAFT);
  const [skillInput, setSkillInput] = useState('');
  const [certInput, setCertInput] = useState('');
  const [saving, setSaving] = useState(false);
  const [deleteTarget, setDeleteTarget] = useState<HrProfileRecord | null>(null);
  const [copiedKey, setCopiedKey] = useState<string | null>(null);
  const [cropSrc, setCropSrc] = useState<string | null>(null);
  const [isFullscreen, setIsFullscreen] = useState(false);
  const [lightboxProfile, setLightboxProfile] = useState<HrProfileRecord | null>(null);

  const avatarInputRef = useRef<HTMLInputElement | null>(null);
  const sidebarOpen = prefs.hrSidebarOpen;
  const viewMode = prefs.hrViewMode;

  const flashToast = useCallback((msg: string) => {
    setToast(msg);
    window.setTimeout(() => setToast((cur) => (cur === msg ? null : cur)), 2400);
  }, []);

  const loadAll = useCallback(async () => {
    setLoading(true);
    setErrorMsg(null);
    try {
      const res = await workspaceApi.listHrProfiles(token);
      setProfiles(res.profiles || []);
      setPortalUsers(res.portalUsers || []);
      setIsOwner(Boolean(res.isOwner));
      if (initialProfileId && (res.profiles || []).some((p) => p.id === initialProfileId)) {
        setSelectedId(initialProfileId);
      }
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : '人事プロフィールの読み込みに失敗しました。');
    } finally {
      setLoading(false);
    }
  }, [token, initialProfileId]);

  useEffect(() => {
    void loadAll();
  }, [loadAll]);

  useEffect(() => {
    if (!deleteTarget && !lightboxProfile && !isFullscreen) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return;
      if (lightboxProfile) {
        setLightboxProfile(null);
      } else if (deleteTarget) {
        setDeleteTarget(null);
      } else if (isFullscreen && !cropSrc) {
        setIsFullscreen(false);
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [deleteTarget, lightboxProfile, isFullscreen, cropSrc]);

  const myProfile = useMemo(
    () =>
      currentUserId
        ? profiles.find((p) => p.linkedUserId === currentUserId) || null
        : null,
    [profiles, currentUserId]
  );

  const unlinkedPortalUsers = useMemo(() => {
    const linked = new Set(profiles.map((p) => p.linkedUserId).filter(Boolean) as string[]);
    return portalUsers.filter((u) => !linked.has(u.id));
  }, [profiles, portalUsers]);

  const departments = useMemo(() => {
    const counts = new Map<string, number>();
    for (const p of profiles) {
      if (smartFilter === 'active' && p.status !== 'active') continue;
      if (smartFilter === 'leave' && p.status !== 'leave') continue;
      if (smartFilter === 'retired' && p.status !== 'retired') continue;
      if (smartFilter === 'starred' && !p.isStarred) continue;
      const d = p.department.trim() || '未設定';
      counts.set(d, (counts.get(d) || 0) + 1);
    }
    return [...counts.entries()].sort((a, b) => {
      if (a[0] === '未設定') return 1;
      if (b[0] === '未設定') return -1;
      return a[0].localeCompare(b[0], 'ja');
    });
  }, [profiles, smartFilter]);

  const counts = useMemo(() => {
    return {
      all: profiles.length,
      active: profiles.filter((p) => p.status === 'active').length,
      leave: profiles.filter((p) => p.status === 'leave').length,
      retired: profiles.filter((p) => p.status === 'retired').length,
      starred: profiles.filter((p) => p.isStarred).length,
    };
  }, [profiles]);

  const filteredProfiles = useMemo(() => {
    const q = search.trim().toLowerCase();
    return profiles.filter((p) => {
      if (smartFilter === 'active' && p.status !== 'active') return false;
      if (smartFilter === 'leave' && p.status !== 'leave') return false;
      if (smartFilter === 'retired' && p.status !== 'retired') return false;
      if (smartFilter === 'starred' && !p.isStarred) return false;
      if (deptFilter !== 'all') {
        const d = p.department.trim() || '未設定';
        if (d !== deptFilter) return false;
      }
      if (empTypeFilter !== 'all' && p.employmentType !== empTypeFilter) return false;
      if (q) {
        const hay = [
          p.fullName,
          p.fullNameKana,
          p.fullNameEn,
          p.employeeCode,
          p.department,
          p.jobTitle,
          p.email,
          p.phone,
          p.workLocation,
          p.managerName,
          p.chatHandle,
          ...p.skills,
          ...p.certifications,
        ]
          .join(' ')
          .toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
  }, [profiles, smartFilter, deptFilter, empTypeFilter, search]);

  const selectedProfile = useMemo(
    () => (selectedId ? profiles.find((p) => p.id === selectedId) || null : null),
    [profiles, selectedId]
  );

  const handleCopyText = async (value: string, key: string, label: string) => {
    if (!value) return;
    try {
      await navigator.clipboard.writeText(value);
    } catch {
      const ta = document.createElement('textarea');
      ta.value = value;
      ta.className = 'sr-only';
      document.body.appendChild(ta);
      ta.select();
      document.execCommand('copy');
      ta.remove();
    }
    setCopiedKey(key);
    flashToast(`${label}をコピーしました`);
    window.setTimeout(() => setCopiedKey((c) => (c === key ? null : c)), 1800);
  };

  const startCreate = (prefillUser?: WorkspaceCollaboratorUser) => {
    setErrorMsg(null);
    setSelectedId(null);
    setCreating(true);
    setEditing(true);
    setSkillInput('');
    setCertInput('');
    setDraft({
      ...EMPTY_DRAFT,
      linkedUserId: prefillUser ? prefillUser.id : !isOwner && currentUserId ? currentUserId : '',
      fullName: prefillUser ? prefillUser.displayName : '',
      email: prefillUser ? prefillUser.email : '',
      avatarUrl: prefillUser ? prefillUser.avatarUrl : null,
    });
    setMobileNavOpen(false);
  };

  const startEdit = (profile: HrProfileRecord) => {
    setErrorMsg(null);
    setSelectedId(profile.id);
    setCreating(false);
    setEditing(true);
    setSkillInput('');
    setCertInput('');
    setDraft(profileToDraft(profile));
  };

  const cancelEdit = () => {
    setEditing(false);
    setCreating(false);
    setErrorMsg(null);
  };

  const handleAvatarSelected = (file: File | null) => {
    if (!file) return;
    if (!/^image\/(png|jpe?g|webp|gif)$/i.test(file.type || '')) {
      setErrorMsg('画像はPNG / JPEG / WebP / GIF形式を選択してください。');
      return;
    }
    if (file.size > 20 * 1024 * 1024) {
      setErrorMsg('画像は20MB以下のファイルを選択してください。');
      return;
    }
    const reader = new FileReader();
    reader.onload = () => {
      const url = typeof reader.result === 'string' ? reader.result : '';
      if (/^data:image\/(png|jpe?g|webp|gif);base64,/i.test(url)) {
        setCropSrc(url);
        setErrorMsg(null);
      }
      if (avatarInputRef.current) avatarInputRef.current.value = '';
    };
    reader.readAsDataURL(file);
  };

  const handleSave = async () => {
    if (!draft.fullName.trim()) {
      setErrorMsg('氏名を入力してください。');
      return;
    }
    setSaving(true);
    setErrorMsg(null);
    try {
      const payload = {
        linkedUserId: draft.linkedUserId || null,
        employeeCode: draft.employeeCode.trim(),
        fullName: draft.fullName.trim(),
        fullNameKana: draft.fullNameKana.trim(),
        fullNameEn: draft.fullNameEn.trim(),
        avatarUrl: draft.avatarUrl,
        department: draft.department.trim(),
        jobTitle: draft.jobTitle.trim(),
        employmentType: draft.employmentType,
        status: draft.status,
        hireDate: draft.hireDate,
        birthDate: draft.birthDate,
        workLocation: draft.workLocation.trim(),
        managerName: draft.managerName.trim(),
        email: draft.email.trim(),
        phone: draft.phone.trim(),
        chatHandle: draft.chatHandle.trim(),
        emergencyContact: draft.emergencyContact.trim(),
        bio: draft.bio.trim(),
        skills: draft.skills,
        certifications: draft.certifications,
        careerHistory: draft.careerHistory.filter(
          (c) => c.date.trim() || c.category.trim() || c.description.trim()
        ),
        privateHrNote: draft.privateHrNote,
        isStarred: draft.isStarred,
      };
      if (creating) {
        const res = await workspaceApi.createHrProfile(token, payload);
        setProfiles((prev) => [res.profile, ...prev]);
        setSelectedId(res.profile.id);
        setCreating(false);
        setEditing(false);
        flashToast('プロフィールを登録しました');
      } else if (selectedProfile) {
        const res = await workspaceApi.updateHrProfile(token, selectedProfile.id, payload);
        setProfiles((prev) => prev.map((p) => (p.id === res.profile.id ? res.profile : p)));
        setEditing(false);
        flashToast('プロフィールを保存しました');
      }
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : '保存に失敗しました。');
    } finally {
      setSaving(false);
    }
  };

  const handleToggleStar = async (profile: HrProfileRecord) => {
    if (!profile.canEdit) return;
    try {
      const res = await workspaceApi.updateHrProfile(token, profile.id, {
        isStarred: !profile.isStarred,
      });
      setProfiles((prev) => prev.map((p) => (p.id === res.profile.id ? res.profile : p)));
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : '更新に失敗しました。');
    }
  };

  const handleConfirmDelete = async () => {
    if (!deleteTarget) return;
    try {
      await workspaceApi.deleteHrProfile(token, deleteTarget.id);
      setProfiles((prev) => prev.filter((p) => p.id !== deleteTarget.id));
      if (selectedId === deleteTarget.id) {
        setSelectedId(null);
        setEditing(false);
      }
      setDeleteTarget(null);
      flashToast('プロフィールを削除しました');
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : '削除に失敗しました。');
    }
  };

  const handleExportCsv = () => {
    const header = [
      '社員番号',
      '氏名',
      'ふりがな',
      'アルファベット表記',
      '部署',
      '役職',
      '雇用形態',
      '在籍状況',
      '入社日',
      '勤務地',
      '上長',
      'メール',
      '電話',
      'スキル',
      '保有資格',
    ];
    const rows = filteredProfiles.map((p) =>
      [
        p.employeeCode,
        p.fullName,
        p.fullNameKana,
        p.fullNameEn,
        p.department,
        p.jobTitle,
        EMPLOYMENT_TYPE_LABELS[p.employmentType],
        STATUS_LABELS[p.status],
        p.hireDate,
        p.workLocation,
        p.managerName,
        p.email,
        p.phone,
        p.skills.join(' / '),
        p.certifications.join(' / '),
      ]
        .map((v) => csvCell(v || ''))
        .join(',')
    );
    const csv = `\uFEFF${[header.map(csvCell).join(','), ...rows].join('\r\n')}`;
    const blob = new Blob([csv], { type: 'text/csv;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `人事プロフィール一覧_${new Date().toISOString().slice(0, 10)}.csv`;
    document.body.appendChild(a);
    a.click();
    a.remove();
    URL.revokeObjectURL(url);
    flashToast('CSVを出力しました');
  };

  const addChip = (kind: 'skills' | 'certifications', raw: string) => {
    const trimmed = raw.trim();
    if (!trimmed) return;
    setDraft((prev) =>
      prev[kind].includes(trimmed)
        ? prev
        : { ...prev, [kind]: [...prev[kind], trimmed] }
    );
    if (kind === 'skills') setSkillInput('');
    else setCertInput('');
  };

  const addCareerRow = () => {
    setDraft((prev) => ({
      ...prev,
      careerHistory: [
        ...prev.careerHistory,
        {
          id: `ch_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
          date: new Date().toISOString().slice(0, 10),
          category: '異動',
          description: '',
        },
      ],
    }));
  };

  const handleCardContextMenu = (e: React.MouseEvent, p: HrProfileRecord) => {
    openMenu(
      e,
      [
        {
          label: '詳細を表示',
          icon: Users,
          onClick: () => {
            setSelectedId(p.id);
            setEditing(false);
            setCreating(false);
          },
        },
        ...(p.email
          ? [
              {
                label: 'メールアドレスをコピー',
                icon: Copy,
                onClick: () => void handleCopyText(p.email, `ctx-${p.id}`, 'メールアドレス'),
              },
            ]
          : []),
        ...(p.canEdit
          ? [
              { divider: true as const },
              {
                label: 'プロフィールを編集',
                icon: Edit3,
                onClick: () => startEdit(p),
              },
              {
                label: p.isStarred ? 'お気に入りを解除' : 'お気に入りに追加',
                icon: Star,
                onClick: () => void handleToggleStar(p),
              },
            ]
          : []),
        {
          label: '印刷する…',
          icon: Printer,
          onClick: () => {
            setSelectedId(p.id);
            setEditing(false);
            window.setTimeout(() => openPrintDialog({ kind: 'generic' }), 80);
          },
        },
        ...(p.canDelete
          ? [
              { divider: true as const },
              {
                label: '削除…',
                icon: Trash2,
                danger: true,
                onClick: () => setDeleteTarget(p),
              },
            ]
          : []),
      ],
      p.fullName
    );
  };

  const renderSidebar = () => (
    <div className="flex flex-col h-full bg-[#FBFDFC] text-[#222222]">
      <div className="p-3 border-b border-[#DCE3DF] space-y-2">
        {(isOwner || !myProfile) && (
          <button
            type="button"
            onClick={() => startCreate()}
            className="w-full h-9 rounded-[3px] bg-[var(--brand)] hover:bg-[var(--brand-dark)] text-white text-[12.5px] font-bold inline-flex items-center justify-center gap-1.5 cursor-pointer transition-colors"
          >
            <UserPlus className="w-4 h-4" />
            <span>{isOwner ? 'メンバーを登録' : '自分のプロフィールを作成'}</span>
          </button>
        )}
        {myProfile && (
          <button
            type="button"
            onClick={() => {
              setSelectedId(myProfile.id);
              setEditing(false);
              setCreating(false);
              setMobileNavOpen(false);
            }}
            className="w-full h-8 px-2.5 rounded-[3px] border border-[#C4D0CA] bg-white hover:bg-[#F2F6F4] text-[12px] font-semibold text-[#222222] inline-flex items-center gap-2 cursor-pointer"
          >
            <UserAvatar
              displayName={myProfile.fullName}
              email={myProfile.email}
              avatarUrl={myProfile.avatarUrl}
              size="sm"
              className="!w-5 !h-5 !text-[10px]"
            />
            <span className="truncate">自分のプロフィール</span>
          </button>
        )}
      </div>

      <div className="flex-1 overflow-y-auto p-2.5 space-y-4">
        <div className="space-y-0.5">
          <div className="px-2 pb-1 text-[10.5px] font-bold text-[#6B7771] tracking-wider">
            表示フィルタ
          </div>
          {(
            [
              { key: 'active', label: '在籍中', count: counts.active },
              { key: 'all', label: 'すべて', count: counts.all },
              { key: 'starred', label: 'お気に入り', count: counts.starred },
              { key: 'leave', label: '休職中', count: counts.leave },
              { key: 'retired', label: '退職', count: counts.retired },
            ] as Array<{ key: SmartFilter; label: string; count: number }>
          ).map((item) => (
            <button
              key={item.key}
              type="button"
              onClick={() => {
                setSmartFilter(item.key);
                setDeptFilter('all');
                setMobileNavOpen(false);
              }}
              className={`w-full h-8 px-2.5 rounded-[3px] flex items-center justify-between text-[12.5px] cursor-pointer transition-colors ${
                smartFilter === item.key && deptFilter === 'all'
                  ? 'bg-[var(--brand-tint)] text-[var(--brand)] font-bold'
                  : 'text-[#333333] hover:bg-[#EFF4F1]'
              }`}
            >
              <span>{item.label}</span>
              <span className="text-[11px] tabular-nums text-[#666666]">{item.count}</span>
            </button>
          ))}
        </div>

        <div className="space-y-0.5">
          <div className="px-2 pb-1 text-[10.5px] font-bold text-[#6B7771] tracking-wider flex items-center gap-1">
            <Building2 className="w-3 h-3" />
            <span>部署</span>
          </div>
          <button
            type="button"
            onClick={() => {
              setDeptFilter('all');
              setMobileNavOpen(false);
            }}
            className={`w-full h-8 px-2.5 rounded-[3px] flex items-center justify-between text-[12.5px] cursor-pointer transition-colors ${
              deptFilter === 'all'
                ? 'bg-[#E9F0EC] text-[#111111] font-bold'
                : 'text-[#333333] hover:bg-[#EFF4F1]'
            }`}
          >
            <span>全部署</span>
          </button>
          {departments.map(([dept, cnt]) => (
            <button
              key={dept}
              type="button"
              onClick={() => {
                setDeptFilter(dept);
                setMobileNavOpen(false);
              }}
              className={`w-full h-8 px-2.5 rounded-[3px] flex items-center justify-between gap-2 text-[12.5px] cursor-pointer transition-colors ${
                deptFilter === dept
                  ? 'bg-[var(--brand-tint)] text-[var(--brand)] font-bold'
                  : 'text-[#333333] hover:bg-[#EFF4F1]'
              }`}
            >
              <span className="truncate">{dept}</span>
              <span className="text-[11px] tabular-nums text-[#666666] shrink-0">{cnt}</span>
            </button>
          ))}
        </div>

        <div className="space-y-1">
          <label
            htmlFor="hr-emp-type-filter"
            className="block px-2 text-[10.5px] font-bold text-[#6B7771] tracking-wider"
          >
            雇用形態
          </label>
          <select
            id="hr-emp-type-filter"
            value={empTypeFilter}
            onChange={(e) => setEmpTypeFilter(e.target.value as HrEmploymentType | 'all')}
            className="glass-input w-full h-8 px-2 text-[12px] bg-white"
          >
            <option value="all">すべて</option>
            {(Object.keys(EMPLOYMENT_TYPE_LABELS) as HrEmploymentType[]).map((k) => (
              <option key={k} value={k}>
                {EMPLOYMENT_TYPE_LABELS[k]}
              </option>
            ))}
          </select>
        </div>

        {isOwner && unlinkedPortalUsers.length > 0 && (
          <div className="space-y-1 pt-2 border-t border-[#DCE3DF]">
            <div className="px-2 text-[10.5px] font-bold text-[#6B7771] tracking-wider">
              未登録のポータル利用者
            </div>
            <div className="space-y-1">
              {unlinkedPortalUsers.slice(0, 6).map((u) => (
                <button
                  key={u.id}
                  type="button"
                  onClick={() => startCreate(u)}
                  className="w-full px-2 py-1.5 rounded-[3px] border border-dashed border-[#C4D0CA] bg-white hover:border-[var(--brand)] hover:bg-[#F5FAF7] text-left flex items-center justify-between gap-2 cursor-pointer"
                >
                  <div className="min-w-0">
                    <div className="text-[11.5px] font-semibold text-[#222222] truncate">
                      {u.displayName}
                    </div>
                    <div className="text-[10.5px] text-[#666666] truncate">{u.email}</div>
                  </div>
                  <Plus className="w-3.5 h-3.5 text-[var(--brand)] shrink-0" />
                </button>
              ))}
            </div>
          </div>
        )}
      </div>
    </div>
  );

  const renderEditor = () => (
    <div className="h-full flex flex-col bg-white overflow-hidden">
      <div className="shrink-0 h-12 px-4 border-b border-[#DCE3DF] flex items-center justify-between gap-2 bg-white">
        <div className="text-[14px] font-bold text-[#111111] truncate">
          {creating ? '人事プロフィールの新規登録' : `プロフィール編集：${selectedProfile?.fullName || ''}`}
        </div>
        <div className="flex items-center gap-2 shrink-0">
          <button
            type="button"
            onClick={cancelEdit}
            className="h-8 px-3 rounded-[3px] border border-[#C4D0CA] bg-white hover:bg-[#F2F6F4] text-[12px] font-semibold text-[#333333] cursor-pointer"
          >
            キャンセル
          </button>
          <button
            type="button"
            disabled={saving}
            onClick={() => void handleSave()}
            className="h-8 px-4 rounded-[3px] bg-[var(--brand)] hover:bg-[var(--brand-dark)] text-white text-[12px] font-bold cursor-pointer disabled:opacity-60"
          >
            {saving ? '保存中…' : '保存'}
          </button>
        </div>
      </div>

      <div className="flex-1 overflow-y-auto p-4 sm:p-6">
        <div className="max-w-3xl mx-auto space-y-6">
          {/* Avatar + Name */}
          <div className="flex flex-col sm:flex-row gap-5 items-start pb-5 border-b border-[#DCE3DF]">
            <div className="flex flex-col items-center gap-2 shrink-0">
              <input
                ref={avatarInputRef}
                type="file"
                accept="image/png,image/jpeg,image/webp,image/gif"
                className="hidden"
                onChange={(e) => handleAvatarSelected(e.target.files?.[0] ?? null)}
              />
              <button
                type="button"
                onClick={() => avatarInputRef.current?.click()}
                className="relative group rounded-[6px] cursor-pointer overflow-hidden border border-[#C4D0CA] bg-[#F2F6F4]"
                title="プロフィール画像を変更・トリミング"
              >
                {draft.avatarUrl ? (
                  <img
                    src={draft.avatarUrl}
                    alt={draft.fullName || 'プロフィール画像'}
                    className="w-36 h-48 object-cover object-top block"
                  />
                ) : (
                  <div className="w-36 h-48 flex items-center justify-center bg-[var(--brand-tint)] text-[var(--brand)] text-[44px] font-bold">
                    {(draft.fullName || '新').slice(0, 1)}
                  </div>
                )}
                <span className="absolute bottom-1.5 right-1.5 w-8 h-8 rounded-full bg-white/95 border border-[#C4D0CA] shadow-sm inline-flex items-center justify-center text-[#222222] group-hover:text-[var(--brand)]">
                  <Camera className="w-4 h-4" />
                </span>
              </button>
              <div className="flex items-center gap-2.5 text-[11px]">
                {draft.avatarUrl && (
                  <button
                    type="button"
                    onClick={() => setCropSrc(draft.avatarUrl)}
                    className="text-[var(--brand)] font-semibold hover:underline inline-flex items-center gap-1 cursor-pointer"
                  >
                    <Crop className="w-3 h-3" />
                    トリミング
                  </button>
                )}
                {draft.avatarUrl && (
                  <button
                    type="button"
                    onClick={() => setDraft((prev) => ({ ...prev, avatarUrl: null }))}
                    className="text-[#A82020] hover:underline cursor-pointer"
                  >
                    削除
                  </button>
                )}
              </div>
            </div>

            <div className="flex-1 w-full grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div className="space-y-1">
                <label className="block text-[11.5px] font-bold text-[#333333]">
                  氏名 <span className="text-[#B91C1C]">*</span>
                </label>
                <input
                  type="text"
                  value={draft.fullName}
                  onChange={(e) => setDraft((prev) => ({ ...prev, fullName: e.target.value }))}
                  placeholder="例：山田 太郎"
                  className="glass-input w-full h-9 px-2.5 text-[13px]"
                />
              </div>
              <div className="space-y-1">
                <label className="block text-[11.5px] font-bold text-[#333333]">ふりがな</label>
                <input
                  type="text"
                  value={draft.fullNameKana}
                  onChange={(e) => setDraft((prev) => ({ ...prev, fullNameKana: e.target.value }))}
                  placeholder="例：やまだ たろう"
                  className="glass-input w-full h-9 px-2.5 text-[13px]"
                />
              </div>
              <div className="space-y-1 sm:col-span-2">
                <label className="block text-[11.5px] font-bold text-[#333333]">
                  アルファベット表記
                </label>
                <input
                  type="text"
                  value={draft.fullNameEn}
                  onChange={(e) => setDraft((prev) => ({ ...prev, fullNameEn: e.target.value }))}
                  placeholder="例：Taro Yamada"
                  className="glass-input w-full h-9 px-2.5 text-[13px]"
                />
              </div>
              {isOwner && (
                <div className="space-y-1">
                  <label className="block text-[11.5px] font-bold text-[#333333]">社員番号</label>
                  <input
                    type="text"
                    value={draft.employeeCode}
                    onChange={(e) => setDraft((prev) => ({ ...prev, employeeCode: e.target.value }))}
                    placeholder="例：EMP-001"
                    className="glass-input w-full h-9 px-2.5 text-[13px] font-mono"
                  />
                </div>
              )}
              {isOwner && (
                <div className="space-y-1">
                  <label className="block text-[11.5px] font-bold text-[#333333]">
                    ポータルアカウント連携
                  </label>
                  <select
                    value={draft.linkedUserId}
                    onChange={(e) => {
                      const uid = e.target.value;
                      const matched = portalUsers.find((u) => u.id === uid);
                      setDraft((prev) => ({
                        ...prev,
                        linkedUserId: uid,
                        email: prev.email || matched?.email || '',
                        fullName: prev.fullName || matched?.displayName || '',
                        avatarUrl: prev.avatarUrl || matched?.avatarUrl || null,
                      }));
                    }}
                    className="glass-input w-full h-9 px-2.5 text-[12.5px] bg-white"
                  >
                    <option value="">（連携なし）</option>
                    {portalUsers.map((u) => (
                      <option key={u.id} value={u.id}>
                        {u.displayName} ({u.email})
                      </option>
                    ))}
                  </select>
                </div>
              )}
            </div>
          </div>

          {/* Organization */}
          <section className="space-y-3">
            <h3 className="text-[13px] font-bold text-[#111111] pb-1.5 border-b border-[#E7ECE9]">
              所属・勤務情報
            </h3>
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3">
              <div className="space-y-1">
                <label className="block text-[11.5px] font-bold text-[#333333]">部署</label>
                <input
                  type="text"
                  value={draft.department}
                  onChange={(e) => setDraft((prev) => ({ ...prev, department: e.target.value }))}
                  placeholder="例：総務部"
                  className="glass-input w-full h-9 px-2.5 text-[13px]"
                />
              </div>
              <div className="space-y-1">
                <label className="block text-[11.5px] font-bold text-[#333333]">役職</label>
                <input
                  type="text"
                  value={draft.jobTitle}
                  onChange={(e) => setDraft((prev) => ({ ...prev, jobTitle: e.target.value }))}
                  placeholder="例：マネージャー"
                  className="glass-input w-full h-9 px-2.5 text-[13px]"
                />
              </div>
              <div className="space-y-1">
                <label className="block text-[11.5px] font-bold text-[#333333]">勤務地・拠点</label>
                <input
                  type="text"
                  value={draft.workLocation}
                  onChange={(e) => setDraft((prev) => ({ ...prev, workLocation: e.target.value }))}
                  placeholder="例：東京本社 / リモート"
                  className="glass-input w-full h-9 px-2.5 text-[13px]"
                />
              </div>
              <div className="space-y-1">
                <label className="block text-[11.5px] font-bold text-[#333333]">上長・報告先</label>
                <input
                  type="text"
                  value={draft.managerName}
                  onChange={(e) => setDraft((prev) => ({ ...prev, managerName: e.target.value }))}
                  placeholder="例：関原 賢樹"
                  className="glass-input w-full h-9 px-2.5 text-[13px]"
                />
              </div>
              {isOwner && (
                <>
                  <div className="space-y-1">
                    <label className="block text-[11.5px] font-bold text-[#333333]">雇用形態</label>
                    <select
                      value={draft.employmentType}
                      onChange={(e) =>
                        setDraft((prev) => ({
                          ...prev,
                          employmentType: e.target.value as HrEmploymentType,
                        }))
                      }
                      className="glass-input w-full h-9 px-2.5 text-[13px] bg-white"
                    >
                      {(Object.keys(EMPLOYMENT_TYPE_LABELS) as HrEmploymentType[]).map((k) => (
                        <option key={k} value={k}>
                          {EMPLOYMENT_TYPE_LABELS[k]}
                        </option>
                      ))}
                    </select>
                  </div>
                  <div className="space-y-1">
                    <label className="block text-[11.5px] font-bold text-[#333333]">在籍状況</label>
                    <select
                      value={draft.status}
                      onChange={(e) =>
                        setDraft((prev) => ({
                          ...prev,
                          status: e.target.value as HrEmploymentStatus,
                        }))
                      }
                      className="glass-input w-full h-9 px-2.5 text-[13px] bg-white"
                    >
                      {(Object.keys(STATUS_LABELS) as HrEmploymentStatus[]).map((k) => (
                        <option key={k} value={k}>
                          {STATUS_LABELS[k]}
                        </option>
                      ))}
                    </select>
                  </div>
                  <div className="space-y-1">
                    <label className="block text-[11.5px] font-bold text-[#333333]">入社日</label>
                    <input
                      type="date"
                      value={draft.hireDate}
                      onChange={(e) => setDraft((prev) => ({ ...prev, hireDate: e.target.value }))}
                      className="glass-input w-full h-9 px-2.5 text-[13px]"
                    />
                  </div>
                </>
              )}
              <div className="space-y-1">
                <label className="block text-[11.5px] font-bold text-[#333333]">
                  生年月日（本人・管理者限定）
                </label>
                <input
                  type="date"
                  value={draft.birthDate}
                  onChange={(e) => setDraft((prev) => ({ ...prev, birthDate: e.target.value }))}
                  className="glass-input w-full h-9 px-2.5 text-[13px]"
                />
              </div>
            </div>
          </section>

          {/* Contacts */}
          <section className="space-y-3">
            <h3 className="text-[13px] font-bold text-[#111111] pb-1.5 border-b border-[#E7ECE9]">
              連絡先
            </h3>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div className="space-y-1">
                <label className="block text-[11.5px] font-bold text-[#333333]">
                  社内メールアドレス
                </label>
                <input
                  type="email"
                  value={draft.email}
                  onChange={(e) => setDraft((prev) => ({ ...prev, email: e.target.value }))}
                  placeholder="example@company.jp"
                  className="glass-input w-full h-9 px-2.5 text-[13px]"
                />
              </div>
              <div className="space-y-1">
                <label className="block text-[11.5px] font-bold text-[#333333]">電話番号・内線</label>
                <input
                  type="text"
                  value={draft.phone}
                  onChange={(e) => setDraft((prev) => ({ ...prev, phone: e.target.value }))}
                  placeholder="03-0000-0000 / 内線101"
                  className="glass-input w-full h-9 px-2.5 text-[13px]"
                />
              </div>
              <div className="space-y-1">
                <label className="block text-[11.5px] font-bold text-[#333333]">
                  チャットID（Slack / Teams等）
                </label>
                <input
                  type="text"
                  value={draft.chatHandle}
                  onChange={(e) => setDraft((prev) => ({ ...prev, chatHandle: e.target.value }))}
                  placeholder="@taro.yamada"
                  className="glass-input w-full h-9 px-2.5 text-[13px]"
                />
              </div>
              <div className="space-y-1">
                <label className="block text-[11.5px] font-bold text-[#333333]">
                  緊急連絡先（本人・管理者限定）
                </label>
                <input
                  type="text"
                  value={draft.emergencyContact}
                  onChange={(e) =>
                    setDraft((prev) => ({ ...prev, emergencyContact: e.target.value }))
                  }
                  placeholder="続柄・氏名・電話番号"
                  className="glass-input w-full h-9 px-2.5 text-[13px]"
                />
              </div>
            </div>
          </section>

          {/* Bio / Skills / Certifications */}
          <section className="space-y-3">
            <h3 className="text-[13px] font-bold text-[#111111] pb-1.5 border-b border-[#E7ECE9]">
              担当業務・スキル・資格
            </h3>
            <div className="space-y-1">
              <label className="block text-[11.5px] font-bold text-[#333333]">
                自己紹介・担当業務
              </label>
              <textarea
                rows={4}
                value={draft.bio}
                onChange={(e) => setDraft((prev) => ({ ...prev, bio: e.target.value }))}
                placeholder="現在の担当領域や経歴、相談できるテーマなどを記入してください。"
                className="glass-input w-full p-2.5 text-[13px] leading-relaxed"
              />
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
              <div className="space-y-1.5">
                <label className="block text-[11.5px] font-bold text-[#333333]">
                  スキル・専門分野
                </label>
                <div className="flex gap-1.5">
                  <input
                    type="text"
                    value={skillInput}
                    onChange={(e) => setSkillInput(e.target.value)}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter') {
                        e.preventDefault();
                        addChip('skills', skillInput);
                      }
                    }}
                    placeholder="入力してEnter"
                    className="glass-input flex-1 h-8 px-2.5 text-[12.5px]"
                  />
                  <button
                    type="button"
                    onClick={() => addChip('skills', skillInput)}
                    className="h-8 px-2.5 rounded-[3px] border border-[#C4D0CA] bg-white hover:bg-[#F2F6F4] text-[12px] font-semibold cursor-pointer"
                  >
                    追加
                  </button>
                </div>
                <div className="flex flex-wrap gap-1.5">
                  {draft.skills.map((s) => (
                    <span
                      key={s}
                      className="inline-flex items-center gap-1 px-2 py-0.5 rounded-[3px] bg-[var(--brand-tint)] border border-[var(--brand-border-soft)] text-[11.5px] text-[var(--brand)] font-medium"
                    >
                      <span>{s}</span>
                      <button
                        type="button"
                        onClick={() =>
                          setDraft((prev) => ({
                            ...prev,
                            skills: prev.skills.filter((x) => x !== s),
                          }))
                        }
                        className="hover:text-[#A82020] cursor-pointer"
                        aria-label={`${s}を削除`}
                      >
                        ×
                      </button>
                    </span>
                  ))}
                </div>
              </div>

              <div className="space-y-1.5">
                <label className="block text-[11.5px] font-bold text-[#333333]">保有資格</label>
                <div className="flex gap-1.5">
                  <input
                    type="text"
                    value={certInput}
                    onChange={(e) => setCertInput(e.target.value)}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter') {
                        e.preventDefault();
                        addChip('certifications', certInput);
                      }
                    }}
                    placeholder="入力してEnter"
                    className="glass-input flex-1 h-8 px-2.5 text-[12.5px]"
                  />
                  <button
                    type="button"
                    onClick={() => addChip('certifications', certInput)}
                    className="h-8 px-2.5 rounded-[3px] border border-[#C4D0CA] bg-white hover:bg-[#F2F6F4] text-[12px] font-semibold cursor-pointer"
                  >
                    追加
                  </button>
                </div>
                <div className="flex flex-wrap gap-1.5">
                  {draft.certifications.map((c) => (
                    <span
                      key={c}
                      className="inline-flex items-center gap-1 px-2 py-0.5 rounded-[3px] bg-[#F4F6F5] border border-[#C4D0CA] text-[11.5px] text-[#333333] font-medium"
                    >
                      <span>{c}</span>
                      <button
                        type="button"
                        onClick={() =>
                          setDraft((prev) => ({
                            ...prev,
                            certifications: prev.certifications.filter((x) => x !== c),
                          }))
                        }
                        className="hover:text-[#A82020] cursor-pointer"
                        aria-label={`${c}を削除`}
                      >
                        ×
                      </button>
                    </span>
                  ))}
                </div>
              </div>
            </div>
          </section>

          {/* Career History */}
          <section className="space-y-3">
            <div className="flex items-center justify-between pb-1.5 border-b border-[#E7ECE9]">
              <h3 className="text-[13px] font-bold text-[#111111]">経歴・異動履歴</h3>
              <button
                type="button"
                onClick={addCareerRow}
                className="h-7 px-2.5 rounded-[3px] border border-[#C4D0CA] bg-white hover:bg-[#F2F6F4] text-[11.5px] font-semibold inline-flex items-center gap-1 cursor-pointer"
              >
                <Plus className="w-3.5 h-3.5" />
                行を追加
              </button>
            </div>
            {draft.careerHistory.length === 0 ? (
              <p className="text-[12px] text-[#666666]">まだ履歴は登録されていません。</p>
            ) : (
              <div className="space-y-2">
                {draft.careerHistory.map((row) => (
                  <div
                    key={row.id}
                    className="grid grid-cols-1 sm:grid-cols-[140px_110px_1fr_32px] gap-2 items-center"
                  >
                    <input
                      type="date"
                      value={row.date}
                      onChange={(e) =>
                        setDraft((prev) => ({
                          ...prev,
                          careerHistory: prev.careerHistory.map((r) =>
                            r.id === row.id ? { ...r, date: e.target.value } : r
                          ),
                        }))
                      }
                      className="glass-input h-8 px-2 text-[12px]"
                    />
                    <input
                      type="text"
                      value={row.category}
                      onChange={(e) =>
                        setDraft((prev) => ({
                          ...prev,
                          careerHistory: prev.careerHistory.map((r) =>
                            r.id === row.id ? { ...r, category: e.target.value } : r
                          ),
                        }))
                      }
                      placeholder="種別"
                      className="glass-input h-8 px-2 text-[12px]"
                    />
                    <input
                      type="text"
                      value={row.description}
                      onChange={(e) =>
                        setDraft((prev) => ({
                          ...prev,
                          careerHistory: prev.careerHistory.map((r) =>
                            r.id === row.id ? { ...r, description: e.target.value } : r
                          ),
                        }))
                      }
                      placeholder="内容（例：営業部へ異動、リーダー就任）"
                      className="glass-input h-8 px-2 text-[12px]"
                    />
                    <button
                      type="button"
                      onClick={() =>
                        setDraft((prev) => ({
                          ...prev,
                          careerHistory: prev.careerHistory.filter((r) => r.id !== row.id),
                        }))
                      }
                      aria-label="履歴を削除"
                      className="h-8 w-8 rounded-[3px] hover:bg-[#FDF2F2] text-[#777777] hover:text-[#A82020] inline-flex items-center justify-center cursor-pointer"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                    </button>
                  </div>
                ))}
              </div>
            )}
          </section>

          {/* Owner-only Private HR Note */}
          {isOwner && (
            <section className="space-y-2 p-3.5 rounded-[3px] border border-[#E5D3B3] bg-[#FFFBF2]">
              <div className="flex items-center gap-1.5 text-[12.5px] font-bold text-[#7A5200]">
                <Lock className="w-3.5 h-3.5" />
                <span>人事管理メモ（オーナー専用・一般メンバーには非表示）</span>
              </div>
              <textarea
                rows={4}
                value={draft.privateHrNote}
                onChange={(e) =>
                  setDraft((prev) => ({ ...prev, privateHrNote: e.target.value }))
                }
                placeholder="契約更新時期、評価メモ、配慮事項など管理者専用の記録"
                className="glass-input w-full p-2.5 text-[12.5px] bg-white leading-relaxed"
              />
            </section>
          )}
        </div>
      </div>
    </div>
  );

  const renderDetail = (p: HrProfileRecord) => {
    const tenure = calcTenure(p.hireDate);
    return (
      <div className="h-full flex flex-col bg-white overflow-hidden">
        <div className="shrink-0 h-12 px-4 border-b border-[#DCE3DF] flex items-center justify-between gap-2 bg-white no-print">
          <button
            type="button"
            onClick={() => setSelectedId(null)}
            className="h-8 px-2.5 rounded-[3px] border border-[#C4D0CA] bg-white hover:bg-[#F2F6F4] text-[12px] font-semibold text-[#333333] cursor-pointer"
          >
            ← 一覧へ戻る
          </button>
          <div className="flex items-center gap-1.5 shrink-0">
            {p.canEdit && (
              <button
                type="button"
                onClick={() => void handleToggleStar(p)}
                title={p.isStarred ? 'お気に入りを解除' : 'お気に入りに追加'}
                className="h-8 w-8 rounded-[3px] border border-[#C4D0CA] bg-white hover:bg-[#F2F6F4] inline-flex items-center justify-center cursor-pointer"
              >
                <Star
                  className={`w-4 h-4 ${
                    p.isStarred ? 'fill-[#D99B00] text-[#D99B00]' : 'text-[#666666]'
                  }`}
                />
              </button>
            )}
            <button
              type="button"
              onClick={() => setIsFullscreen((prev) => !prev)}
              title={isFullscreen ? '全画面表示を終了（Esc）' : '全画面表示'}
              className="h-8 px-2.5 rounded-[3px] border border-[#C4D0CA] bg-white hover:bg-[#F2F6F4] text-[12px] font-semibold text-[#222222] inline-flex items-center gap-1 cursor-pointer"
            >
              {isFullscreen ? (
                <Minimize2 className="w-3.5 h-3.5" />
              ) : (
                <Maximize2 className="w-3.5 h-3.5" />
              )}
              <span className="hidden sm:inline">{isFullscreen ? '元に戻す' : '全画面'}</span>
            </button>
            <button
              type="button"
              onClick={() => openPrintDialog({ kind: 'generic' })}
              className="h-8 px-2.5 rounded-[3px] border border-[#C4D0CA] bg-white hover:bg-[#F2F6F4] text-[12px] font-semibold text-[#222222] inline-flex items-center gap-1 cursor-pointer"
            >
              <Printer className="w-3.5 h-3.5" />
              <span className="hidden sm:inline">印刷</span>
            </button>
            {p.canEdit && (
              <button
                type="button"
                onClick={() => startEdit(p)}
                className="h-8 px-3 rounded-[3px] bg-[var(--brand)] hover:bg-[var(--brand-dark)] text-white text-[12px] font-bold inline-flex items-center gap-1 cursor-pointer"
              >
                <Edit3 className="w-3.5 h-3.5" />
                <span>編集</span>
              </button>
            )}
            {p.canDelete && (
              <button
                type="button"
                onClick={() => setDeleteTarget(p)}
                aria-label="削除"
                className="h-8 w-8 rounded-[3px] border border-[#E5B8B8] bg-white hover:bg-[#FDF2F2] text-[#A82020] inline-flex items-center justify-center cursor-pointer"
              >
                <Trash2 className="w-3.5 h-3.5" />
              </button>
            )}
          </div>
        </div>

        <div className="flex-1 overflow-y-auto p-4 sm:p-8 lg:p-10">
          <article
            className={`${
              isFullscreen ? 'max-w-7xl' : 'max-w-5xl'
            } mx-auto flex flex-col md:flex-row items-start gap-7 lg:gap-10`}
          >
            {/* Left Column: Large Vertical Portrait */}
            <aside
              className={`w-full max-w-[340px] mx-auto md:mx-0 shrink-0 md:sticky md:top-0 ${
                isFullscreen ? 'md:w-[340px] lg:w-[400px]' : 'md:w-[270px] lg:w-[320px]'
              }`}
            >
              {p.avatarUrl ? (
                <button
                  type="button"
                  onClick={() => setLightboxProfile(p)}
                  title="クリックして顔写真を拡大表示"
                  className="group block w-full aspect-[3/4] rounded-[6px] overflow-hidden border border-[#C4D0CA] bg-[#F2F6F4] cursor-zoom-in shadow-sm"
                >
                  <img
                    src={p.avatarUrl}
                    alt={p.fullName}
                    className="w-full h-full object-cover object-top block transition-transform duration-200 group-hover:scale-[1.03]"
                  />
                </button>
              ) : (
                <div className="w-full aspect-[3/4] rounded-[6px] border border-[#C4D0CA] bg-[var(--brand-tint)] text-[var(--brand)] font-bold text-[88px] flex items-center justify-center select-none">
                  {(p.fullName || '?').slice(0, 1)}
                </div>
              )}
            </aside>

            {/* Right Column: Profile Details */}
            <div className="flex-1 min-w-0 w-full space-y-6">
              {/* Name & Role Header */}
              <header className="space-y-2 pb-5 border-b border-[#C4D0CA]">
                <div className="flex flex-wrap items-center gap-2">
                  <span
                    className={`px-2 py-0.5 text-[11px] font-bold border rounded-[3px] ${STATUS_STYLES[p.status]}`}
                  >
                    {STATUS_LABELS[p.status]}
                  </span>
                  <span className="px-2 py-0.5 text-[11px] font-semibold border border-[#C4D0CA] bg-[#F8FAF9] text-[#333333] rounded-[3px]">
                    {EMPLOYMENT_TYPE_LABELS[p.employmentType]}
                  </span>
                  {p.employeeCode && (
                    <span className="text-[11.5px] font-mono text-[#666666]">
                      #{p.employeeCode}
                    </span>
                  )}
                </div>
                <div className="space-y-0.5 pt-1">
                  {p.fullNameKana && (
                    <div className="text-[12.5px] text-[#666666]">{p.fullNameKana}</div>
                  )}
                  <h1
                    className={`font-bold text-[#111111] tracking-tight ${
                      isFullscreen ? 'text-[32px] sm:text-[40px]' : 'text-[28px] sm:text-[32px]'
                    }`}
                  >
                    {p.fullName}
                  </h1>
                  {p.fullNameEn && (
                    <div
                      className={`font-medium text-[#4B5852] tracking-wide ${
                        isFullscreen ? 'text-[17px] sm:text-[20px]' : 'text-[15px] sm:text-[16.5px]'
                      }`}
                    >
                      {p.fullNameEn}
                    </div>
                  )}
                </div>
                <div className="text-[14.5px] font-semibold text-[#333333] flex flex-wrap items-center gap-x-3 gap-y-1 pt-1">
                  {p.department && <span>{p.department}</span>}
                  {p.department && p.jobTitle && (
                    <span className="text-[#B8C4BE]" aria-hidden="true">
                      /
                    </span>
                  )}
                  {p.jobTitle && <span>{p.jobTitle}</span>}
                </div>
              </header>

              {/* Info Grid */}
              <section className="grid grid-cols-1 lg:grid-cols-2 gap-6">
                <div className="space-y-2.5">
                  <h2 className="text-[12.5px] font-bold text-[#444444] pb-1.5 border-b border-[#E7ECE9]">
                    所属・基本情報
                  </h2>
                  <dl className="space-y-2 text-[13px]">
                    {p.hireDate && (
                      <div className="flex items-start gap-2.5">
                        <Calendar className="w-4 h-4 text-[#666666] mt-0.5 shrink-0" />
                        <div>
                          <dt className="text-[11px] text-[#666666]">入社日</dt>
                          <dd className="font-medium text-[#111111] tabular-nums">
                            {p.hireDate}
                            {tenure ? `（勤続 ${tenure}）` : ''}
                          </dd>
                        </div>
                      </div>
                    )}
                    {p.workLocation && (
                      <div className="flex items-start gap-2.5">
                        <MapPin className="w-4 h-4 text-[#666666] mt-0.5 shrink-0" />
                        <div>
                          <dt className="text-[11px] text-[#666666]">勤務地・拠点</dt>
                          <dd className="font-medium text-[#111111]">{p.workLocation}</dd>
                        </div>
                      </div>
                    )}
                    {p.managerName && (
                      <div className="flex items-start gap-2.5">
                        <Briefcase className="w-4 h-4 text-[#666666] mt-0.5 shrink-0" />
                        <div>
                          <dt className="text-[11px] text-[#666666]">上長・報告先</dt>
                          <dd className="font-medium text-[#111111]">{p.managerName}</dd>
                        </div>
                      </div>
                    )}
                    {p.canViewPrivate && p.birthDate && (
                      <div className="flex items-start gap-2.5">
                        <Lock className="w-4 h-4 text-[#8C5B00] mt-0.5 shrink-0" />
                        <div>
                          <dt className="text-[11px] text-[#8C5B00]">生年月日（非公開）</dt>
                          <dd className="font-medium text-[#111111] tabular-nums">{p.birthDate}</dd>
                        </div>
                      </div>
                    )}
                  </dl>
                </div>

                <div className="space-y-2.5">
                  <h2 className="text-[12.5px] font-bold text-[#444444] pb-1.5 border-b border-[#E7ECE9]">
                    連絡先
                  </h2>
                  <dl className="space-y-2 text-[13px]">
                    {p.email && (
                      <div className="flex items-start justify-between gap-2">
                        <div className="flex items-start gap-2.5 min-w-0">
                          <Mail className="w-4 h-4 text-[#666666] mt-0.5 shrink-0" />
                          <div className="min-w-0">
                            <dt className="text-[11px] text-[#666666]">メール</dt>
                            <dd className="font-medium text-[#111111] break-all">{p.email}</dd>
                          </div>
                        </div>
                        <button
                          type="button"
                          onClick={() => void handleCopyText(p.email, `mail-${p.id}`, 'メールアドレス')}
                          className="p-1 rounded-[3px] hover:bg-[#EFF4F1] text-[#666666] cursor-pointer shrink-0 no-print"
                          title="コピー"
                        >
                          {copiedKey === `mail-${p.id}` ? (
                            <Check className="w-3.5 h-3.5 text-[#0F6B3E]" />
                          ) : (
                            <Copy className="w-3.5 h-3.5" />
                          )}
                        </button>
                      </div>
                    )}
                    {p.phone && (
                      <div className="flex items-start gap-2.5">
                        <Phone className="w-4 h-4 text-[#666666] mt-0.5 shrink-0" />
                        <div>
                          <dt className="text-[11px] text-[#666666]">電話・内線</dt>
                          <dd className="font-medium text-[#111111] tabular-nums">{p.phone}</dd>
                        </div>
                      </div>
                    )}
                    {p.chatHandle && (
                      <div className="flex items-start gap-2.5">
                        <MessageSquare className="w-4 h-4 text-[#666666] mt-0.5 shrink-0" />
                        <div>
                          <dt className="text-[11px] text-[#666666]">チャットID</dt>
                          <dd className="font-medium text-[#111111]">{p.chatHandle}</dd>
                        </div>
                      </div>
                    )}
                    {p.canViewPrivate && p.emergencyContact && (
                      <div className="flex items-start gap-2.5">
                        <Lock className="w-4 h-4 text-[#8C5B00] mt-0.5 shrink-0" />
                        <div>
                          <dt className="text-[11px] text-[#8C5B00]">緊急連絡先（非公開）</dt>
                          <dd className="font-medium text-[#111111]">{p.emergencyContact}</dd>
                        </div>
                      </div>
                    )}
                  </dl>
                </div>
              </section>

              {/* Bio */}
              {p.bio && (
                <section className="space-y-2">
                  <h2 className="text-[12.5px] font-bold text-[#444444] pb-1.5 border-b border-[#E7ECE9]">
                    自己紹介・担当業務
                  </h2>
                  <p className="text-[13.5px] text-[#222222] leading-relaxed whitespace-pre-wrap">
                    {p.bio}
                  </p>
                </section>
              )}

              {/* Skills & Certifications */}
              {(p.skills.length > 0 || p.certifications.length > 0) && (
                <section className="grid grid-cols-1 lg:grid-cols-2 gap-6">
                  {p.skills.length > 0 && (
                    <div className="space-y-2">
                      <h2 className="text-[12.5px] font-bold text-[#444444] pb-1.5 border-b border-[#E7ECE9]">
                        スキル・専門分野
                      </h2>
                      <div className="flex flex-wrap gap-1.5">
                        {p.skills.map((s) => (
                          <span
                            key={s}
                            className="px-2.5 py-0.5 rounded-[3px] bg-[var(--brand-tint)] border border-[var(--brand-border-soft)] text-[12px] text-[var(--brand)] font-medium"
                          >
                            {s}
                          </span>
                        ))}
                      </div>
                    </div>
                  )}
                  {p.certifications.length > 0 && (
                    <div className="space-y-2">
                      <h2 className="text-[12.5px] font-bold text-[#444444] pb-1.5 border-b border-[#E7ECE9] flex items-center gap-1.5">
                        <Award className="w-3.5 h-3.5" />
                        <span>保有資格</span>
                      </h2>
                      <ul className="space-y-1 text-[13px] text-[#222222]">
                        {p.certifications.map((c) => (
                          <li key={c} className="flex items-center gap-2">
                            <span className="w-1.5 h-1.5 rounded-full bg-[var(--brand)] shrink-0" />
                            <span>{c}</span>
                          </li>
                        ))}
                      </ul>
                    </div>
                  )}
                </section>
              )}

              {/* Career Timeline */}
              {p.careerHistory.length > 0 && (
                <section className="space-y-2.5">
                  <h2 className="text-[12.5px] font-bold text-[#444444] pb-1.5 border-b border-[#E7ECE9]">
                    経歴・異動履歴
                  </h2>
                  <div className="divide-y divide-[#E7ECE9]">
                    {[...p.careerHistory]
                      .sort((a, b) => (b.date || '').localeCompare(a.date || ''))
                      .map((entry) => (
                        <div
                          key={entry.id}
                          className="py-2.5 flex flex-col sm:flex-row sm:items-baseline gap-1 sm:gap-4 text-[13px]"
                        >
                          <span className="text-[12px] text-[#666666] tabular-nums w-24 shrink-0">
                            {entry.date || '—'}
                          </span>
                          {entry.category && (
                            <span className="px-1.5 py-0.5 text-[11px] font-semibold bg-[#F4F6F5] border border-[#DCE3DF] rounded-[3px] text-[#333333] w-fit shrink-0">
                              {entry.category}
                            </span>
                          )}
                          <span className="text-[#111111] flex-1">{entry.description}</span>
                        </div>
                      ))}
                  </div>
                </section>
              )}

              {/* Owner-only private HR note */}
              {p.canEditHrNote && p.privateHrNote && (
                <section className="space-y-2 p-4 rounded-[3px] border border-[#E5D3B3] bg-[#FFFBF2] no-print">
                  <div className="flex items-center gap-1.5 text-[12px] font-bold text-[#7A5200]">
                    <Lock className="w-3.5 h-3.5" />
                    <span>人事管理メモ（オーナー専用）</span>
                  </div>
                  <p className="text-[13px] text-[#333333] leading-relaxed whitespace-pre-wrap">
                    {p.privateHrNote}
                  </p>
                </section>
              )}
            </div>
          </article>
        </div>
      </div>
    );
  };

  return (
    <div
      className={
        isFullscreen
          ? 'fixed inset-0 z-50 flex min-h-0 bg-white overflow-hidden'
          : 'flex-1 flex min-h-0 bg-white overflow-hidden relative'
      }
    >
      {/* Desktop Sidebar */}
      {sidebarOpen && (
        <aside className="hidden md:flex w-[240px] shrink-0 flex-col border-r border-[#DCE3DF]">
          {renderSidebar()}
        </aside>
      )}

      {/* Mobile Drawer */}
      {mobileNavOpen && (
        <div className="fixed inset-0 z-40 md:hidden flex">
          <div className="fixed inset-0 bg-black/40" onClick={() => setMobileNavOpen(false)} />
          <aside className="relative z-10 w-[260px] max-w-[82vw] h-full bg-[#FBFDFC] border-r border-[#DCE3DF] shadow-2xl flex flex-col">
            <div className="px-3 py-2 border-b border-[#DCE3DF] flex items-center justify-between">
              <span className="text-[13px] font-bold">人事プロフィール</span>
              <button
                type="button"
                onClick={() => setMobileNavOpen(false)}
                className="w-8 h-8 rounded-full hover:bg-[#E7ECE9] inline-flex items-center justify-center cursor-pointer"
                aria-label="閉じる"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <div className="flex-1 min-h-0 overflow-hidden">{renderSidebar()}</div>
          </aside>
        </div>
      )}

      {/* Main Content */}
      <main className="flex-1 min-w-0 flex flex-col bg-white overflow-hidden">
        {editing ? (
          <>
            {errorMsg && (
              <div className="shrink-0 px-4 py-2 border-b border-[#E5B8B8] bg-[#FDF2F2] text-[12px] text-[#A82020] flex items-center justify-between gap-2">
                <span>{errorMsg}</span>
                <button type="button" onClick={() => setErrorMsg(null)} className="cursor-pointer">
                  <X className="w-4 h-4" />
                </button>
              </div>
            )}
            <div className="flex-1 min-h-0 overflow-hidden">{renderEditor()}</div>
          </>
        ) : selectedProfile ? (
          <div className="flex-1 min-h-0 overflow-hidden">{renderDetail(selectedProfile)}</div>
        ) : (
          <>
            {/* Top Toolbar */}
            <div className="shrink-0 px-3 sm:px-5 py-2.5 border-b border-[#DCE3DF] flex flex-wrap items-center justify-between gap-2 bg-white">
              <div className="flex items-center gap-2 min-w-0">
                <button
                  type="button"
                  onClick={() => setMobileNavOpen(true)}
                  aria-label="フィルタを開く"
                  className="md:hidden h-9 w-9 rounded-[3px] border border-[#C4D0CA] inline-flex items-center justify-center cursor-pointer"
                >
                  <Menu className="w-4 h-4" />
                </button>
                <button
                  type="button"
                  onClick={() =>
                    updatePrefs((prev) => ({ hrSidebarOpen: !prev.hrSidebarOpen }))
                  }
                  aria-label="左サイドバーを表示・非表示"
                  className="hidden md:inline-flex h-9 w-9 rounded-[3px] border border-[#C4D0CA] hover:bg-[#F2F6F4] items-center justify-center cursor-pointer"
                >
                  <Menu className="w-4 h-4" />
                </button>
                <h1 className="text-[16px] font-bold text-[#111111] truncate">
                  人事プロフィール
                </h1>
                <span className="text-[12px] text-[#666666] tabular-nums shrink-0">
                  {filteredProfiles.length}名
                </span>
              </div>

              <div className="flex flex-wrap items-center gap-2">
                <div className="relative">
                  <Search className="w-3.5 h-3.5 text-[#666666] absolute left-2.5 top-1/2 -translate-y-1/2 pointer-events-none" />
                  <input
                    type="text"
                    value={search}
                    onChange={(e) => setSearch(e.target.value)}
                    placeholder="氏名・部署・スキルで検索"
                    className="glass-input h-9 pl-8 pr-7 w-52 sm:w-64 text-[12.5px]"
                  />
                  {search && (
                    <button
                      type="button"
                      onClick={() => setSearch('')}
                      aria-label="検索をクリア"
                      className="absolute right-2 top-1/2 -translate-y-1/2 text-[#666666] cursor-pointer"
                    >
                      ×
                    </button>
                  )}
                </div>

                <div className="inline-flex border border-[#C4D0CA] rounded-[3px] overflow-hidden bg-white">
                  <button
                    type="button"
                    onClick={() => updatePrefs(() => ({ hrViewMode: 'grid' }))}
                    aria-label="カード表示"
                    aria-pressed={viewMode === 'grid'}
                    className={`h-9 w-9 inline-flex items-center justify-center cursor-pointer ${
                      viewMode === 'grid'
                        ? 'bg-[var(--brand)] text-white'
                        : 'text-[#444444] hover:bg-[#F2F6F4]'
                    }`}
                  >
                    <LayoutGrid className="w-4 h-4" />
                  </button>
                  <button
                    type="button"
                    onClick={() => updatePrefs(() => ({ hrViewMode: 'list' }))}
                    aria-label="リスト表示"
                    aria-pressed={viewMode === 'list'}
                    className={`h-9 w-9 border-l border-[#C4D0CA] inline-flex items-center justify-center cursor-pointer ${
                      viewMode === 'list'
                        ? 'bg-[var(--brand)] text-white'
                        : 'text-[#444444] hover:bg-[#F2F6F4]'
                    }`}
                  >
                    <List className="w-4 h-4" />
                  </button>
                </div>

                <button
                  type="button"
                  onClick={() => setIsFullscreen((prev) => !prev)}
                  title={isFullscreen ? '全画面表示を終了（Esc）' : '全画面表示'}
                  aria-label={isFullscreen ? '全画面表示を終了' : '全画面表示'}
                  className="h-9 px-3 rounded-[3px] border border-[#C4D0CA] bg-white hover:bg-[#F2F6F4] text-[12px] font-semibold text-[#222222] inline-flex items-center gap-1.5 cursor-pointer"
                >
                  {isFullscreen ? (
                    <Minimize2 className="w-3.5 h-3.5" />
                  ) : (
                    <Maximize2 className="w-3.5 h-3.5" />
                  )}
                  <span className="hidden sm:inline">{isFullscreen ? '元に戻す' : '全画面'}</span>
                </button>

                <button
                  type="button"
                  onClick={handleExportCsv}
                  disabled={filteredProfiles.length === 0}
                  className="h-9 px-3 rounded-[3px] border border-[#C4D0CA] bg-white hover:bg-[#F2F6F4] text-[12px] font-semibold text-[#222222] inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-50"
                >
                  <Download className="w-3.5 h-3.5" />
                  <span className="hidden sm:inline">CSV出力</span>
                </button>
              </div>
            </div>

            {errorMsg && (
              <div className="shrink-0 px-4 py-2 border-b border-[#E5B8B8] bg-[#FDF2F2] text-[12px] text-[#A82020] flex items-center justify-between gap-2">
                <span>{errorMsg}</span>
                <button type="button" onClick={() => setErrorMsg(null)} className="cursor-pointer">
                  <X className="w-4 h-4" />
                </button>
              </div>
            )}

            {/* Directory Body */}
            <div className="flex-1 overflow-y-auto p-3 sm:p-5">
              {loading ? (
                <TopLoadingTrigger />
              ) : filteredProfiles.length === 0 ? (
                <div className="h-full min-h-[260px] flex flex-col items-center justify-center text-center border-2 border-dashed border-[#DCE3DF] rounded-[3px] p-8 space-y-3">
                  <Users className="w-10 h-10 text-[#9AA6A0]" />
                  <div className="text-[14px] font-bold text-[#333333]">
                    該当する人事プロフィールがありません
                  </div>
                  {(isOwner || !myProfile) && (
                    <button
                      type="button"
                      onClick={() => startCreate()}
                      className="h-9 px-4 rounded-[3px] bg-[var(--brand)] hover:bg-[var(--brand-dark)] text-white text-[12.5px] font-bold inline-flex items-center gap-1.5 cursor-pointer"
                    >
                      <UserPlus className="w-4 h-4" />
                      <span>{isOwner ? 'メンバーを登録' : '自分のプロフィールを作成'}</span>
                    </button>
                  )}
                </div>
              ) : viewMode === 'grid' ? (
                <div
                  className={`grid gap-4 ${
                    isFullscreen
                      ? 'grid-cols-2 sm:grid-cols-3 lg:grid-cols-4 xl:grid-cols-5'
                      : 'grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4'
                  }`}
                >
                  {filteredProfiles.map((p) => (
                    <button
                      key={p.id}
                      type="button"
                      onClick={() => {
                        setSelectedId(p.id);
                        setEditing(false);
                        setCreating(false);
                      }}
                      onContextMenu={(e) => handleCardContextMenu(e, p)}
                      className="group rounded-[3px] border border-[#C4D0CA] hover:border-[var(--brand)] bg-white hover:bg-[#F8FBF9] text-left flex flex-col overflow-hidden cursor-pointer transition-colors"
                    >
                      {/* Large Vertical Face Portrait Header */}
                      <div className="relative w-full aspect-[3/4] bg-[#EEF3F0] border-b border-[#E7ECE9] overflow-hidden">
                        {p.avatarUrl ? (
                          <img
                            src={p.avatarUrl}
                            alt={p.fullName}
                            className="w-full h-full object-cover object-top block transition-transform duration-200 group-hover:scale-[1.03]"
                          />
                        ) : (
                          <div className="w-full h-full flex items-center justify-center bg-[var(--brand-tint)] text-[var(--brand)] text-[56px] font-bold select-none">
                            {(p.fullName || '?').slice(0, 1)}
                          </div>
                        )}
                        <div className="absolute top-2 right-2 flex items-center gap-1">
                          {p.isStarred && (
                            <span className="w-6 h-6 rounded-[3px] bg-white/95 border border-[#DCE3DF] inline-flex items-center justify-center shadow-sm">
                              <Star className="w-3.5 h-3.5 fill-[#D99B00] text-[#D99B00]" />
                            </span>
                          )}
                          <span
                            className={`px-1.5 py-0.5 text-[10.5px] font-bold border rounded-[3px] shadow-sm ${STATUS_STYLES[p.status]}`}
                          >
                            {STATUS_LABELS[p.status]}
                          </span>
                        </div>
                      </div>

                      <div className="p-3.5 flex flex-col gap-2">
                        <div className="min-w-0 space-y-0.5">
                          <div className="text-[15.5px] font-bold text-[#111111] truncate group-hover:text-[var(--brand)]">
                            {p.fullName}
                          </div>
                          {p.fullNameEn && (
                            <div className="text-[11.5px] font-medium text-[#5A6761] truncate">
                              {p.fullNameEn}
                            </div>
                          )}
                          <div className="text-[12px] text-[#444444] truncate pt-0.5">
                            {[p.department, p.jobTitle].filter(Boolean).join(' · ') || '所属未設定'}
                          </div>
                        </div>
                        {(p.email || p.workLocation) && (
                          <div className="space-y-0.5 text-[11.5px] text-[#666666] border-t border-[#E7ECE9] pt-2">
                            {p.email && <div className="truncate">{p.email}</div>}
                            {p.workLocation && <div className="truncate">{p.workLocation}</div>}
                          </div>
                        )}
                        {p.skills.length > 0 && (
                          <div className="flex flex-wrap gap-1">
                            {p.skills.slice(0, 3).map((s) => (
                              <span
                                key={s}
                                className="px-1.5 py-0.5 rounded-[3px] bg-[#F2F6F4] text-[10.5px] text-[#333333]"
                              >
                                {s}
                              </span>
                            ))}
                            {p.skills.length > 3 && (
                              <span className="text-[10.5px] text-[#777777] self-center">
                                +{p.skills.length - 3}
                              </span>
                            )}
                          </div>
                        )}
                      </div>
                    </button>
                  ))}
                </div>
              ) : (
                <div className="border border-[#C4D0CA] rounded-[3px] overflow-x-auto bg-white">
                  <table className="w-full text-left border-collapse text-[12.5px]">
                    <thead>
                      <tr className="bg-[#F4F6F5] border-b border-[#C4D0CA] text-[11.5px] text-[#444444]">
                        <th className="py-2.5 px-3 font-bold">氏名</th>
                        <th className="py-2.5 px-3 font-bold">部署 / 役職</th>
                        <th className="py-2.5 px-3 font-bold">雇用形態</th>
                        <th className="py-2.5 px-3 font-bold">状況</th>
                        <th className="py-2.5 px-3 font-bold hidden lg:table-cell">連絡先</th>
                        <th className="py-2.5 px-3 font-bold hidden xl:table-cell">勤務地</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-[#E7ECE9]">
                      {filteredProfiles.map((p) => (
                        <tr
                          key={p.id}
                          onClick={() => {
                            setSelectedId(p.id);
                            setEditing(false);
                            setCreating(false);
                          }}
                          onContextMenu={(e) => handleCardContextMenu(e, p)}
                          className="hover:bg-[#F7FAF8] cursor-pointer"
                        >
                          <td className="py-2.5 px-3">
                            <div className="flex items-center gap-3 min-w-0">
                              {p.avatarUrl ? (
                                <img
                                  src={p.avatarUrl}
                                  alt={p.fullName}
                                  className="w-12 h-12 rounded-[4px] object-cover object-top border border-[#DCE3DF] shrink-0 block"
                                />
                              ) : (
                                <div className="w-12 h-12 rounded-[4px] bg-[var(--brand-tint)] text-[var(--brand)] border border-[#DCE3DF] font-bold text-[18px] flex items-center justify-center shrink-0">
                                  {(p.fullName || '?').slice(0, 1)}
                                </div>
                              )}
                              <div className="min-w-0">
                                <div className="font-bold text-[13.5px] text-[#111111] truncate flex items-center gap-1">
                                  <span>{p.fullName}</span>
                                  {p.isStarred && (
                                    <Star className="w-3 h-3 fill-[#D99B00] text-[#D99B00]" />
                                  )}
                                </div>
                                {p.fullNameEn && (
                                  <div className="text-[11px] text-[#5A6761] truncate">
                                    {p.fullNameEn}
                                  </div>
                                )}
                                {p.employeeCode && (
                                  <div className="text-[10.5px] font-mono text-[#666666]">
                                    #{p.employeeCode}
                                  </div>
                                )}
                              </div>
                            </div>
                          </td>
                          <td className="py-2.5 px-3 text-[#333333]">
                            {[p.department, p.jobTitle].filter(Boolean).join(' / ') || '—'}
                          </td>
                          <td className="py-2.5 px-3 text-[#444444] whitespace-nowrap">
                            {EMPLOYMENT_TYPE_LABELS[p.employmentType]}
                          </td>
                          <td className="py-2.5 px-3 whitespace-nowrap">
                            <span
                              className={`px-1.5 py-0.5 text-[10.5px] font-bold border rounded-[3px] ${STATUS_STYLES[p.status]}`}
                            >
                              {STATUS_LABELS[p.status]}
                            </span>
                          </td>
                          <td className="py-2.5 px-3 text-[#555555] hidden lg:table-cell">
                            {p.email || p.phone || '—'}
                          </td>
                          <td className="py-2.5 px-3 text-[#555555] hidden xl:table-cell">
                            {p.workLocation || '—'}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </div>
          </>
        )}
      </main>

      {/* Delete Confirmation Modal */}
      {deleteTarget && (
        <div
          role="dialog"
          aria-modal="true"
          aria-label="プロフィール削除確認"
          className="fixed inset-0 z-50 bg-black/45 flex items-center justify-center p-4"
          onClick={() => setDeleteTarget(null)}
        >
          <div
            className="w-full max-w-sm bg-white border border-[#9FB0A8] rounded-[3px] shadow-xl p-5 space-y-4"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="text-[15px] font-bold text-[#111111]">
              プロフィールを削除しますか？
            </div>
            <p className="text-[13px] text-[#444444] leading-relaxed">
              「{deleteTarget.fullName}」の人事プロフィールを完全に削除します。この操作は取り消せません。
            </p>
            <div className="flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setDeleteTarget(null)}
                className="h-9 px-3.5 rounded-[3px] border border-[#C4D0CA] bg-white hover:bg-[#F2F6F4] text-[12.5px] font-semibold cursor-pointer"
              >
                キャンセル
              </button>
              <button
                type="button"
                onClick={() => void handleConfirmDelete()}
                className="h-9 px-4 rounded-[3px] bg-[#B3261E] hover:bg-[#931C16] text-white text-[12.5px] font-bold cursor-pointer"
              >
                削除する
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Image Crop Modal (3:4 Vertical Portrait) */}
      {cropSrc && (
        <ImageCropModal
          imageSrc={cropSrc}
          title="プロフィール画像のトリミング（縦長）"
          outputSize={800}
          aspectRatio={3 / 4}
          shape="square"
          onCancel={() => setCropSrc(null)}
          onApply={(cropped) => {
            setDraft((prev) => ({ ...prev, avatarUrl: cropped }));
            setCropSrc(null);
            setErrorMsg(null);
          }}
        />
      )}

      {/* Portrait Lightbox Modal */}
      {lightboxProfile && lightboxProfile.avatarUrl && (
        <div
          role="dialog"
          aria-modal="true"
          aria-label={`${lightboxProfile.fullName}の顔写真`}
          className="fixed inset-0 z-[70] bg-black/80 flex flex-col items-center justify-center p-4 gap-3"
          onClick={() => setLightboxProfile(null)}
        >
          <button
            type="button"
            onClick={() => setLightboxProfile(null)}
            aria-label="閉じる"
            className="absolute top-4 right-4 w-10 h-10 rounded-full bg-white/15 hover:bg-white/25 text-white inline-flex items-center justify-center cursor-pointer"
          >
            <X className="w-5 h-5" />
          </button>
          <img
            src={lightboxProfile.avatarUrl}
            alt={lightboxProfile.fullName}
            onClick={(e) => e.stopPropagation()}
            className="max-w-[90vw] max-h-[80vh] object-contain rounded-[6px] shadow-2xl bg-white"
          />
          <div className="text-center text-white">
            <div className="text-[16px] font-bold">{lightboxProfile.fullName}</div>
            {lightboxProfile.fullNameEn && (
              <div className="text-[13px] text-white/80">{lightboxProfile.fullNameEn}</div>
            )}
          </div>
        </div>
      )}

      {/* Toast */}
      {toast && (
        <div
          role="status"
          className="fixed bottom-5 right-5 z-50 px-4 py-2.5 rounded-[3px] bg-[#1A2B24] text-white text-[12.5px] font-semibold shadow-lg no-print"
        >
          {toast}
        </div>
      )}
    </div>
  );
}
