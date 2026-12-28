import { useCallback, useEffect, useMemo, useRef, useState, type DragEvent, type FormEvent } from 'react';
import { TopLoadingTrigger } from './TopLoadingBar';
import {
  Archive,
  ArrowLeft,
  BadgeCheck,
  Bell,
  BookOpen,
  CalendarPlus,
  Check,
  CheckCheck,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  ChevronUp,
  Code2,
  Columns2,
  Copy,
  Download,
  ExternalLink,
  Eye,
  EyeOff,
  File,
  FileText,
  Forward,
  GripVertical,
  History,
  Image as ImageIcon,
  ImageOff,
  Inbox,
  LayoutList,
  Link2,
  Mail,
  MailOpen,
  Maximize2,
  Minimize2,
  PanelLeftClose,
  PanelLeftOpen,
  Paperclip,
  PenSquare,
  Plus,
  Printer,
  RefreshCw,
  Reply,
  ReplyAll,
  RotateCcw,
  Rows2,
  Search,
  Send,
  Settings,
  ShieldCheck,
  SlidersHorizontal,
  Star,
  Tag,
  Trash2,
  Undo2,
  User,
  UserPlus,
  X,
  ZoomIn,
  ZoomOut,
} from 'lucide-react';
import { openPrintDialog } from './PrintDialog';
import { api } from '../lib/api';
import {
  LinkifiedPlainText,
  MailSecurityBadges,
  MailSecurityDetailCard,
  SafeHtmlEmailFrame,
  SafePrintableHtmlContent,
  SenderAvatar,
  buildOutgoingMailContent,
  getAvatarBg,
  getInitial,
  isValidHyperlinkUrl,
} from './MailRichContent';
import {
  MailAttachmentPreviewModal,
  canPreviewAttachment,
  formatAttachmentBytes,
  isTextPreviewAttachment,
  type MailAttachmentPreviewState,
} from './MailAttachmentPreviewModal';
import { MailRecipientChipsInput } from './MailRecipientChipsInput';
import type {
  MailSecurityMode,
  PersonalContact,
  PersonalMailAccountView,
  PersonalMailCounts,
  PersonalMailFolder,
  PersonalMailInboxCategory,
  PersonalMailInboxTab,
  PersonalMailMessage,
  PersonalMailOutgoingAttachment,
  PersonalMailStorageFolder,
  PersonalMailTemplate,
} from '../types/survey';

interface PersonalMailPageProps {
  token: string | null;
  onNavigate: (path: string) => void;
}

interface DiagnosticStep {
  label: string;
  ok: boolean;
  detail?: string;
}

const FOLDER_ITEMS: Array<{ key: PersonalMailFolder; label: string }> = [
  { key: 'inbox', label: '受信トレイ' },
  { key: 'unread', label: '未読' },
  { key: 'starred', label: 'スター' },
  { key: 'sent', label: '送信済み' },
  { key: 'drafts', label: '下書き' },
  { key: 'archive', label: 'アーカイブ' },
  { key: 'trash', label: 'ゴミ箱' },
];

const PRESET_LABELS = ['重要', '要返信', '請求・経理', '会議', '保留'];

const MAIL_PROVIDERS: Array<{
  id: string;
  label: string;
  imapHost: string;
  imapPort: number;
  imapSecurity: MailSecurityMode;
  smtpHost: string;
  smtpPort: number;
  smtpSecurity: MailSecurityMode;
  hint: string;
}> = [
  {
    id: 'gmail',
    label: 'Gmail / Workspace',
    imapHost: 'imap.gmail.com',
    imapPort: 993,
    imapSecurity: 'tls',
    smtpHost: 'smtp.gmail.com',
    smtpPort: 465,
    smtpSecurity: 'tls',
    hint: 'Googleアカウントで2段階認証を有効にし、16桁の「アプリパスワード」を発行して入力してください。',
  },
  {
    id: 'outlook',
    label: 'Outlook / M365',
    imapHost: 'outlook.office365.com',
    imapPort: 993,
    imapSecurity: 'tls',
    smtpHost: 'smtp.office365.com',
    smtpPort: 587,
    smtpSecurity: 'starttls',
    hint: '認証方式にIMAP/SMTPが許可されているアカウントでご利用ください。',
  },
  {
    id: 'xserver',
    label: 'エックスサーバー',
    imapHost: '',
    imapPort: 993,
    imapSecurity: 'tls',
    smtpHost: '',
    smtpPort: 465,
    smtpSecurity: 'tls',
    hint: 'ホスト名は「svXXXX.xserver.jp」の公式ホスト名を入力し、サーバーパネルの「IMAP海外アクセス制限」をOFFにしてください。',
  },
  {
    id: 'sakura',
    label: 'さくらインターネット',
    imapHost: '',
    imapPort: 993,
    imapSecurity: 'tls',
    smtpHost: '',
    smtpPort: 587,
    smtpSecurity: 'starttls',
    hint: 'ホスト名は初期ドメイン「XXXX.sakura.ne.jp」を入力してください（独自ドメインだとSSL証明書エラーになる場合があります）。',
  },
  {
    id: 'lolipop',
    label: 'ロリポップ!',
    imapHost: 'imap.lolipop.jp',
    imapPort: 993,
    imapSecurity: 'tls',
    smtpHost: 'smtp.lolipop.jp',
    smtpPort: 465,
    smtpSecurity: 'tls',
    hint: 'ユーザー名はメールアドレス全体を入力してください。',
  },
  {
    id: 'yahoo',
    label: 'Yahoo!メール',
    imapHost: 'imap.mail.yahoo.co.jp',
    imapPort: 993,
    imapSecurity: 'tls',
    smtpHost: 'smtp.mail.yahoo.co.jp',
    smtpPort: 465,
    smtpSecurity: 'tls',
    hint: 'Yahoo!メール設定で「IMAP/POP/SMTPアクセス」を有効にしてご利用ください。',
  },
  {
    id: 'icloud',
    label: 'iCloud Mail',
    imapHost: 'imap.mail.me.com',
    imapPort: 993,
    imapSecurity: 'tls',
    smtpHost: 'smtp.mail.me.com',
    smtpPort: 587,
    smtpSecurity: 'starttls',
    hint: 'Apple Accountの「アプリ用パスワード」を生成して入力してください。',
  },
];

const EMPTY_COUNTS: PersonalMailCounts = {
  inbox: 0,
  inboxUnread: 0,
  inboxPrimary: 0,
  inboxPrimaryUnread: 0,
  inboxUpdates: 0,
  inboxUpdatesUnread: 0,
  unreadTotal: 0,
  sent: 0,
  drafts: 0,
  archive: 0,
  trash: 0,
  starred: 0,
};


const QUICK_STARTER_TEMPLATES = [
  {
    title: '受領連絡',
    subject: 'ご連絡ありがとうございます',
    bodyText:
      'お世話になっております。\nご連絡いただき誠にありがとうございます。\n\n内容を拝見し、確認のうえ改めてご連絡いたします。\n引き続きよろしくお願いいたします。',
  },
  {
    title: '日程調整',
    subject: 'お打ち合わせ日程のご相談',
    bodyText:
      'お世話になっております。\nお打ち合わせの件につきまして、下記候補日のご都合はいかがでしょうか。\n\n・候補1：\n・候補2：\n・候補3：\n\nご都合のよい日時をお知らせいただけますと幸いです。\nよろしくお願いいたします。',
  },
];

function stripSpaces(raw: string): string {
  return raw.replace(/[\s\u3000]+/g, '');
}

function toHalfWidthAscii(raw: string): string {
  return raw
    .replace(/\u3000/g, ' ')
    .replace(/[\uFF01-\uFF5E]/g, (ch) => String.fromCharCode(ch.charCodeAt(0) - 0xfee0));
}

function formatMailDate(iso: string): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '';
  const now = new Date();
  const sameDay =
    d.getFullYear() === now.getFullYear() &&
    d.getMonth() === now.getMonth() &&
    d.getDate() === now.getDate();
  if (sameDay) {
    return `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
  }
  if (d.getFullYear() === now.getFullYear()) {
    return `${d.getMonth() + 1}/${d.getDate()}`;
  }
  return `${d.getFullYear()}/${String(d.getMonth() + 1).padStart(2, '0')}/${String(
    d.getDate()
  ).padStart(2, '0')}`;
}

function formatMailDateTime(iso: string): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '';
  return `${d.getFullYear()}年${d.getMonth() + 1}月${d.getDate()}日 ${String(
    d.getHours()
  ).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
}

const LAYOUT_STORAGE_KEY = 'kikuform_mail_layout_v1';
const ZOOM_STEPS = [80, 90, 100, 115, 130, 150, 175, 200, 225, 250] as const;

type MailLayoutMode = 'split' | 'stacked' | 'list';
type MailListDensity = 'compact' | 'normal' | 'comfortable';

interface MailLayoutPrefs {
  sidebarCollapsed: boolean;
  layoutMode: MailLayoutMode;
  listPaneWidth: number;
  listPaneHeightPct: number;
  listDensity: MailListDensity;
  readZoom: number;
}

const DEFAULT_LAYOUT_PREFS: MailLayoutPrefs = {
  sidebarCollapsed: false,
  layoutMode: 'split',
  listPaneWidth: 376,
  listPaneHeightPct: 42,
  listDensity: 'normal',
  readZoom: 100,
};

function loadLayoutPrefs(): MailLayoutPrefs {
  try {
    const raw = window.localStorage.getItem(LAYOUT_STORAGE_KEY);
    if (!raw) return DEFAULT_LAYOUT_PREFS;
    const parsed = JSON.parse(raw) as Partial<MailLayoutPrefs>;
    const mode: MailLayoutMode =
      parsed.layoutMode === 'stacked' || parsed.layoutMode === 'list' ? parsed.layoutMode : 'split';
    const density: MailListDensity =
      parsed.listDensity === 'compact' || parsed.listDensity === 'comfortable'
        ? parsed.listDensity
        : 'normal';
    const widthNum = Number(parsed.listPaneWidth);
    const listPaneWidth = Number.isFinite(widthNum)
      ? Math.min(620, Math.max(260, Math.round(widthNum)))
      : DEFAULT_LAYOUT_PREFS.listPaneWidth;
    const heightNum = Number(parsed.listPaneHeightPct);
    const listPaneHeightPct = Number.isFinite(heightNum)
      ? Math.min(72, Math.max(24, Math.round(heightNum)))
      : DEFAULT_LAYOUT_PREFS.listPaneHeightPct;
    const zoomNum = Number(parsed.readZoom);
    const readZoom = Number.isFinite(zoomNum)
      ? Math.min(250, Math.max(80, Math.round(zoomNum)))
      : 100;
    return {
      sidebarCollapsed: Boolean(parsed.sidebarCollapsed),
      layoutMode: mode,
      listPaneWidth,
      listPaneHeightPct,
      listDensity: density,
      readZoom,
    };
  } catch {
    return DEFAULT_LAYOUT_PREFS;
  }
}

function formatBytes(size: number): string {
  return formatAttachmentBytes(size);
}

function extractSuggestedEventDate(text: string): { startAt: string; endAt: string } {
  const now = new Date();
  const fallbackStart = new Date(now);
  fallbackStart.setMinutes(0, 0, 0);
  fallbackStart.setHours(fallbackStart.getHours() + 1);
  const fallbackEnd = new Date(fallbackStart.getTime() + 60 * 60 * 1000);

  const full = text.match(/(\d{4})[年/.-](\d{1,2})[月/.-](\d{1,2})日?(?:\s*(\d{1,2}):(\d{2}))?/);
  if (full) {
    const y = Number(full[1]);
    const m = Number(full[2]) - 1;
    const d = Number(full[3]);
    const hh = full[4] ? Number(full[4]) : 10;
    const mm = full[5] ? Number(full[5]) : 0;
    const start = new Date(y, m, d, hh, mm, 0);
    if (!Number.isNaN(start.getTime())) {
      const end = new Date(start.getTime() + 60 * 60 * 1000);
      return { startAt: start.toISOString(), endAt: end.toISOString() };
    }
  }
  const md = text.match(/(\d{1,2})[月/](\d{1,2})日?(?:\s*(\d{1,2}):(\d{2}))?/);
  if (md) {
    const m = Number(md[1]) - 1;
    const d = Number(md[2]);
    if (m >= 0 && m <= 11 && d >= 1 && d <= 31) {
      const hh = md[3] ? Number(md[3]) : 10;
      const mm = md[4] ? Number(md[4]) : 0;
      const start = new Date(now.getFullYear(), m, d, hh, mm, 0);
      if (!Number.isNaN(start.getTime())) {
        const end = new Date(start.getTime() + 60 * 60 * 1000);
        return { startAt: start.toISOString(), endAt: end.toISOString() };
      }
    }
  }
  return { startAt: fallbackStart.toISOString(), endAt: fallbackEnd.toISOString() };
}


export function PersonalMailPage({ token, onNavigate }: PersonalMailPageProps) {
  const [account, setAccount] = useState<PersonalMailAccountView | null>(null);
  const [folder, setFolder] = useState<PersonalMailFolder>('inbox');
  const [inboxTab, setInboxTab] = useState<PersonalMailInboxTab>('primary');
  const [activeLabel, setActiveLabel] = useState<string>('');
  const [filterUnread, setFilterUnread] = useState(false);
  const [filterAttachment, setFilterAttachment] = useState(false);
  const [searchInput, setSearchInput] = useState('');
  const [searchQuery, setSearchQuery] = useState('');

  const [messages, setMessages] = useState<PersonalMailMessage[]>([]);
  const [counts, setCounts] = useState<PersonalMailCounts>(EMPTY_COUNTS);
  const [labelCounts, setLabelCounts] = useState<Record<string, number>>({});
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [checkedIds, setCheckedIds] = useState<string[]>([]);
  const [showFullHeaders, setShowFullHeaders] = useState(false);
  const [showSecurityDetails, setShowSecurityDetails] = useState(false);
  const [viewHtmlMode, setViewHtmlMode] = useState<'html' | 'text'>('html');
  const [allowExternalImages, setAllowExternalImages] = useState(true);
  const [showLabelEditor, setShowLabelEditor] = useState(false);
  const [customLabelInput, setCustomLabelInput] = useState('');

  // Drag-and-drop state
  const [draggingIds, setDraggingIds] = useState<string[]>([]);
  const [dropTargetKey, setDropTargetKey] = useState<string | null>(null);
  const [composeFileDragOver, setComposeFileDragOver] = useState(false);

  // Undo action state for notice toast
  const [undoAction, setUndoAction] = useState<{
    label: string;
    run: () => Promise<void>;
  } | null>(null);
  const [reclassifying, setReclassifying] = useState(false);

  const [contacts, setContacts] = useState<PersonalContact[]>([]);
  const [templates, setTemplates] = useState<PersonalMailTemplate[]>([]);

  const [loading, setLoading] = useState(true);
  const [syncing, setSyncing] = useState(false);
  const [totalMatched, setTotalMatched] = useState(0);
  const [hasMoreLocal, setHasMoreLocal] = useState(false);
  const [loadingMoreLocal, setLoadingMoreLocal] = useState(false);
  const [oldestSyncedUid, setOldestSyncedUid] = useState<number | null>(null);
  const [hasMoreOlderServer, setHasMoreOlderServer] = useState(true);
  const [loadingOlder, setLoadingOlder] = useState(false);
  const [syncAllProgress, setSyncAllProgress] = useState<{
    fetched: number;
    total: number;
  } | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [availableMailboxes, setAvailableMailboxes] = useState<string[]>(['INBOX']);

  // Settings panel state
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [showAdvancedSettings, setShowAdvancedSettings] = useState(false);
  const [providerHint, setProviderHint] = useState<string | null>(null);
  const [savingSettings, setSavingSettings] = useState(false);
  const [testingImap, setTestingImap] = useState(false);
  const [testingSmtp, setTestingSmtp] = useState(false);
  const [settingsMsg, setSettingsMsg] = useState<{ type: 'ok' | 'err'; text: string } | null>(null);
  const [smtpTestMsg, setSmtpTestMsg] = useState<{ type: 'ok' | 'err'; text: string } | null>(null);
  const [diagSteps, setDiagSteps] = useState<DiagnosticStep[]>([]);

  // Gmail Quick Connect state
  const [gmailAddress, setGmailAddress] = useState('');
  const [gmailAppPassword, setGmailAppPassword] = useState('');
  const [showGmailPass, setShowGmailPass] = useState(false);
  const [gmailConnecting, setGmailConnecting] = useState(false);
  const [gmailSteps, setGmailSteps] = useState<DiagnosticStep[]>([]);

  // Account form state
  const [cfgDisplayName, setCfgDisplayName] = useState('');
  const [cfgEmail, setCfgEmail] = useState('');
  const [cfgImapHost, setCfgImapHost] = useState('');
  const [cfgImapPort, setCfgImapPort] = useState('993');
  const [cfgImapSecurity, setCfgImapSecurity] = useState<MailSecurityMode>('tls');
  const [cfgImapMailbox, setCfgImapMailbox] = useState('INBOX');
  const [cfgImapUser, setCfgImapUser] = useState('');
  const [cfgImapPass, setCfgImapPass] = useState('');
  const [cfgShowImapPass, setCfgShowImapPass] = useState(false);
  const [cfgSmtpUseSystem, setCfgSmtpUseSystem] = useState(true);
  const [cfgUseImapCredsForSmtp, setCfgUseImapCredsForSmtp] = useState(true);
  const [cfgSmtpHost, setCfgSmtpHost] = useState('');
  const [cfgSmtpPort, setCfgSmtpPort] = useState('587');
  const [cfgSmtpSecurity, setCfgSmtpSecurity] = useState<MailSecurityMode>('starttls');
  const [cfgSmtpUser, setCfgSmtpUser] = useState('');
  const [cfgSmtpPass, setCfgSmtpPass] = useState('');
  const [cfgSignature, setCfgSignature] = useState('');

  // Compose modal state
  const [composeOpen, setComposeOpen] = useState(false);
  const [composeDraftId, setComposeDraftId] = useState<string | undefined>(undefined);
  const [composeInReplyTo, setComposeInReplyTo] = useState<string | undefined>(undefined);
  const [composeTo, setComposeTo] = useState('');
  const [composeCc, setComposeCc] = useState('');
  const [composeBcc, setComposeBcc] = useState('');
  const [showCcBcc, setShowCcBcc] = useState(false);
  const [composeSubject, setComposeSubject] = useState('');
  const [composeBody, setComposeBody] = useState('');
  const [composeIncludeHtml, setComposeIncludeHtml] = useState(true);
  const [composePreview, setComposePreview] = useState(false);
  const [composeExpanded, setComposeExpanded] = useState(false);
  const [linkPopoverOpen, setLinkPopoverOpen] = useState(false);
  const [linkTextInput, setLinkTextInput] = useState('');
  const [linkUrlInput, setLinkUrlInput] = useState('https://');
  const [linkError, setLinkError] = useState<string | null>(null);
  const [composeAttachments, setComposeAttachments] = useState<PersonalMailOutgoingAttachment[]>([]);
  const [sending, setSending] = useState(false);
  const [savingDraft, setSavingDraft] = useState(false);
  const [composeError, setComposeError] = useState<string | null>(null);

  // Flexible layout & zoom preferences (persisted in localStorage)
  const [layoutPrefs, setLayoutPrefs] = useState<MailLayoutPrefs>(() => loadLayoutPrefs());
  const [readingFullscreen, setReadingFullscreen] = useState(false);
  const [layoutMenuOpen, setLayoutMenuOpen] = useState(false);
  const [accountPopoverOpen, setAccountPopoverOpen] = useState(false);
  const [copiedKey, setCopiedKey] = useState<string | null>(null);
  const [idCardTarget, setIdCardTarget] = useState<{
    name: string;
    email: string;
    role: 'from' | 'to' | 'cc';
  } | null>(null);
  const [attachmentPreview, setAttachmentPreview] = useState<MailAttachmentPreviewState | null>(
    null
  );
  const [downloadingAttKey, setDownloadingAttKey] = useState<string | null>(null);

  // Contacts & Templates modals
  const [contactsOpen, setContactsOpen] = useState(false);
  const [newContactName, setNewContactName] = useState('');
  const [newContactEmail, setNewContactEmail] = useState('');
  const [newContactCompany, setNewContactCompany] = useState('');
  const [templatesOpen, setTemplatesOpen] = useState(false);
  const [newTplTitle, setNewTplTitle] = useState('');
  const [newTplSubject, setNewTplSubject] = useState('');
  const [newTplBody, setNewTplBody] = useState('');

  // Permanent delete confirm modal
  const [deleteTarget, setDeleteTarget] = useState<PersonalMailMessage | 'bulk' | null>(null);
  const [deleting, setDeleting] = useState(false);

  const searchInputRef = useRef<HTMLInputElement | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const composeTextareaRef = useRef<HTMLTextAreaElement | null>(null);
  const workspaceRef = useRef<HTMLDivElement | null>(null);
  const listPaneRef = useRef<HTMLElement | null>(null);
  const layoutMenuRef = useRef<HTMLDivElement | null>(null);
  const accountMenuRef = useRef<HTMLDivElement | null>(null);
  const idCardRef = useRef<HTMLDivElement | null>(null);
  const initialDoneRef = useRef(false);
  const stopSyncAllRef = useRef(false);

  // Persist layout preferences
  useEffect(() => {
    try {
      window.localStorage.setItem(LAYOUT_STORAGE_KEY, JSON.stringify(layoutPrefs));
    } catch {
      // ignore storage quota errors
    }
  }, [layoutPrefs]);

  // Apply resizable list pane width & stacked height via CSS custom properties (responsive on md+)
  useEffect(() => {
    if (listPaneRef.current) {
      listPaneRef.current.style.setProperty('--mail-list-w', `${layoutPrefs.listPaneWidth}px`);
      listPaneRef.current.style.setProperty('--mail-list-h', `${layoutPrefs.listPaneHeightPct}%`);
    }
  }, [
    layoutPrefs.listPaneWidth,
    layoutPrefs.listPaneHeightPct,
    layoutPrefs.layoutMode,
    readingFullscreen,
    settingsOpen,
  ]);

  // Close popovers on outside click
  useEffect(() => {
    const onPointerDown = (e: PointerEvent) => {
      const target = e.target as Node;
      if (layoutMenuOpen && layoutMenuRef.current && !layoutMenuRef.current.contains(target)) {
        setLayoutMenuOpen(false);
      }
      if (accountPopoverOpen && accountMenuRef.current && !accountMenuRef.current.contains(target)) {
        setAccountPopoverOpen(false);
      }
      if (idCardTarget && idCardRef.current && !idCardRef.current.contains(target)) {
        setIdCardTarget(null);
      }
    };
    window.addEventListener('pointerdown', onPointerDown);
    return () => window.removeEventListener('pointerdown', onPointerDown);
  }, [layoutMenuOpen, accountPopoverOpen, idCardTarget]);

  const copyTextWithFeedback = useCallback(async (text: string, key: string) => {
    if (!text) return;
    try {
      await navigator.clipboard.writeText(text);
    } catch {
      const ta = document.createElement('textarea');
      ta.value = text;
      ta.className = 'sr-only';
      document.body.appendChild(ta);
      ta.select();
      document.execCommand('copy');
      ta.remove();
    }
    setCopiedKey(key);
    window.setTimeout(() => {
      setCopiedKey((prev) => (prev === key ? null : prev));
    }, 1800);
  }, []);

  const handleResetLayout = useCallback(() => {
    setLayoutPrefs(DEFAULT_LAYOUT_PREFS);
    setReadingFullscreen(false);
    setNotice('表示レイアウト・文字サイズを初期設定に戻しました。');
  }, []);

  const adjustReadZoom = useCallback((dir: -1 | 1 | 0) => {
    setLayoutPrefs((prev) => {
      if (dir === 0) return { ...prev, readZoom: 100 };
      const idx = ZOOM_STEPS.findIndex((z) => z >= prev.readZoom);
      if (dir === 1) {
        const nextStep =
          ZOOM_STEPS.find((z) => z > prev.readZoom) ?? ZOOM_STEPS[ZOOM_STEPS.length - 1];
        return { ...prev, readZoom: nextStep };
      }
      const lowerSteps = ZOOM_STEPS.filter((z) => z < prev.readZoom);
      const prevStep =
        lowerSteps.length > 0
          ? lowerSteps[lowerSteps.length - 1]
          : idx === 0
            ? ZOOM_STEPS[0]
            : ZOOM_STEPS[0];
      return { ...prev, readZoom: prevStep };
    });
  }, []);

  const handleStartListResize = useCallback(
    (e: React.PointerEvent<HTMLDivElement>) => {
      e.preventDefault();
      const startX = e.clientX;
      const startWidth = layoutPrefs.listPaneWidth;
      const prevCursor = document.body.style.cursor;
      const prevSelect = document.body.style.userSelect;
      document.body.style.cursor = 'col-resize';
      document.body.style.userSelect = 'none';

      const onMove = (ev: PointerEvent) => {
        const maxAllowed = Math.min(620, Math.max(280, Math.floor(window.innerWidth * 0.54)));
        const nextWidth = Math.min(
          maxAllowed,
          Math.max(260, Math.round(startWidth + (ev.clientX - startX)))
        );
        if (listPaneRef.current) {
          listPaneRef.current.style.setProperty('--mail-list-w', `${nextWidth}px`);
        }
        setLayoutPrefs((prev) => ({ ...prev, listPaneWidth: nextWidth }));
      };

      const onUp = () => {
        document.body.style.cursor = prevCursor;
        document.body.style.userSelect = prevSelect;
        window.removeEventListener('pointermove', onMove);
        window.removeEventListener('pointerup', onUp);
      };

      window.addEventListener('pointermove', onMove);
      window.addEventListener('pointerup', onUp);
    },
    [layoutPrefs.listPaneWidth]
  );

  const handleStartStackedResize = useCallback(
    (e: React.PointerEvent<HTMLDivElement>) => {
      e.preventDefault();
      const startY = e.clientY;
      const startPct = layoutPrefs.listPaneHeightPct;
      const containerHeight = Math.max(
        320,
        workspaceRef.current?.getBoundingClientRect().height || window.innerHeight - 160
      );
      const prevCursor = document.body.style.cursor;
      const prevSelect = document.body.style.userSelect;
      document.body.style.cursor = 'row-resize';
      document.body.style.userSelect = 'none';

      const onMove = (ev: PointerEvent) => {
        const deltaPct = ((ev.clientY - startY) / containerHeight) * 100;
        const nextPct = Math.min(72, Math.max(24, Math.round(startPct + deltaPct)));
        if (listPaneRef.current) {
          listPaneRef.current.style.setProperty('--mail-list-h', `${nextPct}%`);
        }
        setLayoutPrefs((prev) => ({ ...prev, listPaneHeightPct: nextPct }));
      };

      const onUp = () => {
        document.body.style.cursor = prevCursor;
        document.body.style.userSelect = prevSelect;
        window.removeEventListener('pointermove', onMove);
        window.removeEventListener('pointerup', onUp);
      };

      window.addEventListener('pointermove', onMove);
      window.addEventListener('pointerup', onUp);
    },
    [layoutPrefs.listPaneHeightPct]
  );

  const handleCloseAttachmentPreview = useCallback(() => {
    setAttachmentPreview((prev) => {
      if (prev?.blobUrl) URL.revokeObjectURL(prev.blobUrl);
      return null;
    });
  }, []);

  const handleDownloadAttachment = useCallback(
    async (messageId: string, index: number, filename: string) => {
      const key = `${messageId}:${index}`;
      setDownloadingAttKey(key);
      try {
        const { blob, filename: serverFilename } = await api.fetchMailAttachmentBlob(
          token,
          messageId,
          index,
          { download: true }
        );
        const url = URL.createObjectURL(blob);
        const a = document.createElement('a');
        a.href = url;
        a.download = serverFilename || filename || `attachment-${index + 1}`;
        document.body.appendChild(a);
        a.click();
        a.remove();
        window.setTimeout(() => URL.revokeObjectURL(url), 1000);
      } catch (err) {
        setError(err instanceof Error ? err.message : '添付ファイルのダウンロードに失敗しました。');
      } finally {
        setDownloadingAttKey(null);
      }
    },
    [token]
  );

  const handleDownloadAllAttachments = useCallback(
    async (msg: PersonalMailMessage) => {
      for (let i = 0; i < msg.attachments.length; i++) {
        await handleDownloadAttachment(msg.id, i, msg.attachments[i].filename);
      }
    },
    [handleDownloadAttachment]
  );

  const handlePreviewAttachment = useCallback(
    async (
      messageId: string,
      index: number,
      att: { filename: string; contentType: string; size: number }
    ) => {
      if (!canPreviewAttachment(att.contentType, att.filename)) {
        await handleDownloadAttachment(messageId, index, att.filename);
        return;
      }
      setAttachmentPreview((prev) => {
        if (prev?.blobUrl) URL.revokeObjectURL(prev.blobUrl);
        return {
          messageId,
          index,
          filename: att.filename,
          contentType: att.contentType,
          size: att.size,
          blobUrl: null,
          textContent: null,
          loading: true,
          error: null,
        };
      });
      try {
        const { blob, contentType, filename } = await api.fetchMailAttachmentBlob(
          token,
          messageId,
          index,
          { download: false }
        );
        const mime = (contentType || att.contentType || '').split(';')[0].trim().toLowerCase();
        const isText = isTextPreviewAttachment(mime, filename || att.filename);
        if (isText) {
          const textContent = await blob.text();
          setAttachmentPreview((prev) =>
            prev && prev.messageId === messageId && prev.index === index
              ? {
                  ...prev,
                  filename: filename || att.filename,
                  contentType: mime || att.contentType,
                  textContent,
                  loading: false,
                }
              : prev
          );
        } else {
          const blobUrl = URL.createObjectURL(blob);
          setAttachmentPreview((prev) =>
            prev && prev.messageId === messageId && prev.index === index
              ? {
                  ...prev,
                  filename: filename || att.filename,
                  contentType: mime || att.contentType,
                  blobUrl,
                  loading: false,
                }
              : prev
          );
        }
      } catch (err) {
        setAttachmentPreview((prev) =>
          prev && prev.messageId === messageId && prev.index === index
            ? {
                ...prev,
                loading: false,
                error: err instanceof Error ? err.message : '添付ファイルのプレビューに失敗しました。',
              }
            : prev
        );
      }
    },
    [token, handleDownloadAttachment]
  );

  const base64ToBlob = useCallback((base64: string, contentType: string): Blob => {
    const bin = window.atob(base64);
    const bytes = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) {
      bytes[i] = bin.charCodeAt(i);
    }
    return new Blob([bytes], { type: contentType || 'application/octet-stream' });
  }, []);

  const handleDownloadComposeAttachment = useCallback(
    (att: PersonalMailOutgoingAttachment) => {
      const blob = base64ToBlob(att.contentBase64, att.contentType);
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = att.filename || 'attachment';
      document.body.appendChild(a);
      a.click();
      a.remove();
      window.setTimeout(() => URL.revokeObjectURL(url), 1000);
    },
    [base64ToBlob]
  );

  const handlePreviewComposeAttachment = useCallback(
    async (att: PersonalMailOutgoingAttachment, idx: number) => {
      const blob = base64ToBlob(att.contentBase64, att.contentType);
      if (!canPreviewAttachment(att.contentType, att.filename)) {
        handleDownloadComposeAttachment(att);
        return;
      }
      const isText = isTextPreviewAttachment(att.contentType, att.filename);
      if (isText) {
        const textContent = await blob.text();
        setAttachmentPreview((prev) => {
          if (prev?.blobUrl) URL.revokeObjectURL(prev.blobUrl);
          return {
            messageId: '__compose__',
            index: idx,
            filename: att.filename,
            contentType: att.contentType,
            size: blob.size,
            blobUrl: null,
            textContent,
            loading: false,
            error: null,
            isLocalDraft: true,
          };
        });
      } else {
        const blobUrl = URL.createObjectURL(blob);
        setAttachmentPreview((prev) => {
          if (prev?.blobUrl) URL.revokeObjectURL(prev.blobUrl);
          return {
            messageId: '__compose__',
            index: idx,
            filename: att.filename,
            contentType: att.contentType,
            size: blob.size,
            blobUrl,
            textContent: null,
            loading: false,
            error: null,
            isLocalDraft: true,
          };
        });
      }
    },
    [base64ToBlob, handleDownloadComposeAttachment]
  );

  const handleMoveRecipientChip = useCallback(
    (email: string, fromId: string, toId: string) => {
      if (fromId === toId) return;
      const removeFrom = (raw: string) =>
        raw
          .split(/[,;\n、]+/)
          .map((s) => s.trim())
          .filter((s) => {
            if (!s) return false;
            const m = s.match(/<([^<>]+)>/);
            const clean = (m ? m[1] : s).trim().toLowerCase();
            return clean !== email.toLowerCase();
          })
          .join(', ');
      const addTo = (raw: string) => {
        const existing = raw
          .split(/[,;\n、]+/)
          .map((s) => s.trim())
          .filter(Boolean);
        if (existing.some((s) => s.toLowerCase() === email.toLowerCase())) {
          return existing.join(', ');
        }
        return [...existing, email].join(', ');
      };
      if (fromId === 'compose-to') setComposeTo((prev) => removeFrom(prev));
      else if (fromId === 'compose-cc') setComposeCc((prev) => removeFrom(prev));
      else if (fromId === 'compose-bcc') setComposeBcc((prev) => removeFrom(prev));

      if (toId === 'compose-to') setComposeTo((prev) => addTo(prev));
      else if (toId === 'compose-cc') setComposeCc((prev) => addTo(prev));
      else if (toId === 'compose-bcc') setComposeBcc((prev) => addTo(prev));
    },
    []
  );

  const hydrateAccountForm = useCallback((acc: PersonalMailAccountView) => {
    setCfgDisplayName(acc.displayName || '');
    setCfgEmail(acc.emailAddress || '');
    setCfgImapHost(acc.imapHost || '');
    setCfgImapPort(String(acc.imapPort || 993));
    setCfgImapSecurity(acc.imapSecurity || (acc.imapSecure ? 'tls' : 'starttls'));
    setCfgImapMailbox(acc.imapMailbox || 'INBOX');
    setCfgImapUser(acc.imapUser || '');
    setCfgImapPass('');
    setCfgSmtpUseSystem(acc.smtpUseSystem);
    setCfgSmtpHost(acc.smtpHost || '');
    setCfgSmtpPort(String(acc.smtpPort || 587));
    setCfgSmtpSecurity(acc.smtpSecurity || (acc.smtpSecure ? 'tls' : 'starttls'));
    setCfgSmtpUser(acc.smtpUser || '');
    setCfgSmtpPass('');
    setCfgUseImapCredsForSmtp(
      !acc.smtpUser || !acc.imapUser || acc.smtpUser.toLowerCase() === acc.imapUser.toLowerCase()
    );
    setCfgSignature(acc.signature || '');
    const emailLower = (acc.emailAddress || '').toLowerCase();
    const userLower = (acc.imapUser || '').toLowerCase();
    if (acc.imapHost === 'imap.gmail.com' && userLower) {
      setGmailAddress(acc.imapUser);
    } else if (emailLower.endsWith('@gmail.com') || emailLower.endsWith('@googlemail.com')) {
      setGmailAddress(acc.emailAddress);
    }
  }, []);

  const loadAccount = useCallback(async () => {
    const res = await api.getMailAccount(token);
    setAccount(res.account);
    hydrateAccountForm(res.account);
  }, [token, hydrateAccountForm]);

  const loadExtras = useCallback(async () => {
    const [cRes, tRes] = await Promise.all([
      api.getMailContacts(token).catch(() => ({ contacts: [] })),
      api.getMailTemplates(token).catch(() => ({ templates: [] })),
    ]);
    setContacts(cRes.contacts);
    setTemplates(tRes.templates);
  }, [token]);

  const loadMessages = useCallback(
    async (
      targetFolder: PersonalMailFolder,
      opts: {
        q: string;
        label: string;
        unreadOnly: boolean;
        hasAttachment: boolean;
        inboxTab: PersonalMailInboxTab;
        limit?: number | 'all';
        offset?: number;
        append?: boolean;
      }
    ) => {
      const { append, ...queryOpts } = opts;
      const res = await api.getMailMessages(token, targetFolder, {
        ...queryOpts,
        limit: queryOpts.limit ?? 500,
      });
      if (append) {
        setMessages((prev) => {
          const seen = new Set(prev.map((m) => m.id));
          return [...prev, ...res.messages.filter((m) => !seen.has(m.id))];
        });
      } else {
        setMessages(res.messages);
        setSelectedId((prev) => (prev && res.messages.some((m) => m.id === prev) ? prev : null));
        setCheckedIds((prev) => prev.filter((id) => res.messages.some((m) => m.id === id)));
      }
      setCounts(res.counts);
      setLabelCounts(res.labelCounts || {});
      setTotalMatched(res.totalMatched ?? res.messages.length);
      setHasMoreLocal(Boolean(res.hasMore));
      if (res.oldestSyncedUid !== undefined) {
        setOldestSyncedUid(res.oldestSyncedUid ?? null);
      }
    },
    [token]
  );

  useEffect(() => {
    let active = true;
    setLoading(true);
    setError(null);
    Promise.all([
      loadAccount(),
      loadMessages(folder, {
        q: searchQuery,
        label: activeLabel,
        unreadOnly: filterUnread,
        hasAttachment: filterAttachment,
        inboxTab,
      }),
      loadExtras(),
    ])
      .catch((err) => {
        if (!active) return;
        setError(err instanceof Error ? err.message : 'メール情報の取得に失敗しました。');
      })
      .finally(() => {
        if (active) {
          initialDoneRef.current = true;
          setLoading(false);
        }
      });
    return () => {
      active = false;
    };
  }, [loadAccount, loadExtras]);

  useEffect(() => {
    if (!initialDoneRef.current) return;
    loadMessages(folder, {
      q: searchQuery,
      label: activeLabel,
      unreadOnly: filterUnread,
      hasAttachment: filterAttachment,
      inboxTab,
    }).catch((err) => {
      setError(err instanceof Error ? err.message : 'メール一覧の取得に失敗しました。');
    });
  }, [folder, inboxTab, searchQuery, activeLabel, filterUnread, filterAttachment, loadMessages]);

  // Check if navigated from calendar "メールで共有"
  useEffect(() => {
    try {
      const raw = window.sessionStorage.getItem('kikuform_mail_prefill');
      if (!raw) return;
      window.sessionStorage.removeItem('kikuform_mail_prefill');
      const parsed = JSON.parse(raw) as { to?: string; subject?: string; bodyText?: string };
      setComposeDraftId(undefined);
      setComposeInReplyTo(undefined);
      setComposeTo(parsed.to || '');
      setComposeCc('');
      setComposeBcc('');
      setShowCcBcc(false);
      setComposeSubject(parsed.subject || '');
      setComposeBody(parsed.bodyText || '');
      setComposeAttachments([]);
      setComposeError(null);
      setComposeOpen(true);
    } catch {
      // ignore invalid prefill
    }
  }, []);

  const refreshCurrent = useCallback(() => {
    return loadMessages(folder, {
      q: searchQuery,
      label: activeLabel,
      unreadOnly: filterUnread,
      hasAttachment: filterAttachment,
      inboxTab,
    });
  }, [folder, inboxTab, searchQuery, activeLabel, filterUnread, filterAttachment, loadMessages]);

  const selectedMessageIndex = useMemo(
    () => (selectedId ? messages.findIndex((m) => m.id === selectedId) : -1),
    [messages, selectedId]
  );
  const selectedMessage = selectedMessageIndex >= 0 ? messages[selectedMessageIndex] : null;
  const contactEmailSet = useMemo(
    () => new Set(contacts.map((c) => c.email.toLowerCase())),
    [contacts]
  );

  const handleSelectMessage = useCallback(
    async (msg: PersonalMailMessage) => {
      setSelectedId(msg.id);
      setShowFullHeaders(false);
      setShowSecurityDetails(false);
      setIdCardTarget(null);
      setViewHtmlMode(msg.bodyHtml ? 'html' : 'text');
      setShowLabelEditor(false);
      setSettingsOpen(false);
      if (!msg.isRead) {
        try {
          await api.updateMailMessage(token, msg.id, { isRead: true });
          setMessages((prev) =>
            prev.map((item) => (item.id === msg.id ? { ...item, isRead: true } : item))
          );
          setCounts((prev) => ({
            ...prev,
            inboxUnread:
              msg.folder === 'inbox' ? Math.max(0, prev.inboxUnread - 1) : prev.inboxUnread,
            inboxPrimaryUnread:
              msg.folder === 'inbox' && msg.inboxCategory === 'primary'
                ? Math.max(0, prev.inboxPrimaryUnread - 1)
                : prev.inboxPrimaryUnread,
            inboxUpdatesUnread:
              msg.folder === 'inbox' && msg.inboxCategory === 'updates'
                ? Math.max(0, prev.inboxUpdatesUnread - 1)
                : prev.inboxUpdatesUnread,
            unreadTotal: Math.max(0, prev.unreadTotal - 1),
          }));
        } catch {
          // ignore
        }
      }
    },
    [token]
  );

  const handleToggleStar = useCallback(
    async (msg: PersonalMailMessage) => {
      try {
        await api.updateMailMessage(token, msg.id, { isStarred: !msg.isStarred });
        await refreshCurrent();
      } catch (err) {
        setError(err instanceof Error ? err.message : 'スターの更新に失敗しました。');
      }
    },
    [token, refreshCurrent]
  );

  const handleToggleRead = async (msg: PersonalMailMessage) => {
    try {
      await api.updateMailMessage(token, msg.id, { isRead: !msg.isRead });
      await refreshCurrent();
    } catch (err) {
      setError(err instanceof Error ? err.message : '既読状態の更新に失敗しました。');
    }
  };

  const handleMoveFolder = useCallback(
    async (msg: PersonalMailMessage, target: PersonalMailStorageFolder) => {
      const prevFolder = msg.folder;
      try {
        await api.updateMailMessage(token, msg.id, { folder: target });
        const msgLabel =
          target === 'trash'
            ? 'ゴミ箱へ移動しました。'
            : target === 'archive'
              ? 'アーカイブへ移動しました。'
              : '受信トレイへ移動しました。';
        setNotice(msgLabel);
        setUndoAction({
          label: '元に戻す',
          run: async () => {
            await api.updateMailMessage(token, msg.id, { folder: prevFolder });
            setNotice('元のフォルダに戻しました。');
            setUndoAction(null);
            await refreshCurrent();
          },
        });
        if (selectedId === msg.id) setSelectedId(null);
        await refreshCurrent();
      } catch (err) {
        setError(err instanceof Error ? err.message : 'メールの移動に失敗しました。');
      }
    },
    [token, selectedId, refreshCurrent]
  );

  const handleMoveCategory = useCallback(
    async (ids: string[], category: PersonalMailInboxCategory) => {
      if (ids.length === 0) return;
      const targetItems = messages.filter((m) => ids.includes(m.id));
      const prevCategoryMap = new Map<string, PersonalMailInboxCategory>();
      targetItems.forEach((m) => prevCategoryMap.set(m.id, m.inboxCategory));
      try {
        await api.bulkMailAction(token, {
          ids,
          action: 'set_category',
          inboxCategory: category,
        });
        setCheckedIds([]);
        const label = category === 'primary' ? 'メイン' : '新着・通知';
        setNotice(`${ids.length} 件のメールを「${label}」へ移動しました。`);
        setUndoAction({
          label: '元に戻す',
          run: async () => {
            for (const [id, prevCat] of prevCategoryMap.entries()) {
              await api.updateMailMessage(token, id, { inboxCategory: prevCat });
            }
            setNotice('分類を元に戻しました。');
            setUndoAction(null);
            await refreshCurrent();
          },
        });
        if (selectedId && ids.includes(selectedId) && folder === 'inbox' && inboxTab !== 'all' && inboxTab !== category) {
          setSelectedId(null);
        }
        await refreshCurrent();
      } catch (err) {
        setError(err instanceof Error ? err.message : '分類の移動に失敗しました。');
      }
    },
    [token, messages, selectedId, folder, inboxTab, refreshCurrent]
  );

  const handleReclassifyInbox = async () => {
    setReclassifying(true);
    setError(null);
    try {
      const res = await api.reclassifyMailInbox(token);
      setNotice(
        `受信トレイを自動振り分けしました（メイン ${res.primary} 件 ／ 新着・通知 ${res.updates} 件${res.changed > 0 ? ` ・ ${res.changed} 件更新` : ''}）。`
      );
      setUndoAction(null);
      await refreshCurrent();
    } catch (err) {
      setError(err instanceof Error ? err.message : '自動振り分けに失敗しました。');
    } finally {
      setReclassifying(false);
    }
  };

  const handleToggleLabel = async (msg: PersonalMailMessage, label: string) => {
    const clean = label.trim().slice(0, 24);
    if (!clean) return;
    const exists = msg.labels.includes(clean);
    const nextLabels = exists
      ? msg.labels.filter((l) => l !== clean)
      : [...msg.labels, clean].slice(0, 10);
    try {
      await api.updateMailMessage(token, msg.id, { labels: nextLabels });
      setCustomLabelInput('');
      await refreshCurrent();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'ラベルの更新に失敗しました。');
    }
  };

  const handleBulkAction = useCallback(
    async (
      action:
        | 'mark_read'
        | 'mark_unread'
        | 'star'
        | 'unstar'
        | 'move'
        | 'set_category'
        | 'add_label',
      opts?: {
        ids?: string[];
        folder?: PersonalMailStorageFolder;
        inboxCategory?: PersonalMailInboxCategory;
        label?: string;
      }
    ) => {
      const targetIds = opts?.ids ?? checkedIds;
      if (targetIds.length === 0) return;
      try {
        const res = await api.bulkMailAction(token, {
          ids: targetIds,
          action,
          folder: opts?.folder,
          inboxCategory: opts?.inboxCategory,
          label: opts?.label,
        });
        setCheckedIds([]);
        if (action === 'move' && opts?.folder) {
          const fname =
            opts.folder === 'archive'
              ? 'アーカイブ'
              : opts.folder === 'trash'
                ? 'ゴミ箱'
                : '受信トレイ';
          setNotice(`${res.affected} 件のメールを「${fname}」へ移動しました。`);
        } else if (action === 'add_label' && opts?.label) {
          setNotice(`${targetIds.length} 件のメールにラベル「${opts.label}」を付けました。`);
        } else if (action === 'star') {
          setNotice(`${res.affected} 件にスターを付けました。`);
        } else if (action === 'mark_unread') {
          setNotice(`${res.affected} 件を未読にしました。`);
        } else {
          setNotice(`${res.affected} 件のメールを更新しました。`);
        }
        setUndoAction(null);
        await refreshCurrent();
      } catch (err) {
        setError(err instanceof Error ? err.message : '一括操作に失敗しました。');
      }
    },
    [token, checkedIds, refreshCurrent]
  );

  // Drag-and-drop helpers
  const startMessageDrag = (e: DragEvent, msg: PersonalMailMessage) => {
    const ids = checkedIds.includes(msg.id) ? checkedIds : [msg.id];
    setDraggingIds(ids);
    e.dataTransfer.effectAllowed = 'move';
    e.dataTransfer.setData('application/x-kikuform-mail-ids', JSON.stringify(ids));
    e.dataTransfer.setData('text/plain', ids.join(','));
    // Clean custom drag badge
    const ghost = document.createElement('div');
    ghost.textContent =
      ids.length > 1 ? `メール ${ids.length} 件を移動` : `移動: ${(msg.subject || '').slice(0, 22)}`;
    ghost.style.cssText =
      'position:fixed;top:-9999px;left:-9999px;padding:6px 12px;border-radius:3px;background:#222222;color:#fff;font-size:12px;font-weight:700;white-space:nowrap;pointer-events:none;box-shadow:0 4px 12px rgba(0,0,0,0.2);';
    document.body.appendChild(ghost);
    e.dataTransfer.setDragImage(ghost, 14, 14);
    setTimeout(() => ghost.remove(), 0);
  };

  const endMessageDrag = () => {
    setDraggingIds([]);
    setDropTargetKey(null);
  };

  const extractDraggedIds = (e: DragEvent): string[] => {
    if (draggingIds.length > 0) return draggingIds;
    try {
      const raw = e.dataTransfer.getData('application/x-kikuform-mail-ids');
      if (raw) {
        const parsed = JSON.parse(raw);
        if (Array.isArray(parsed)) return parsed.filter((x): x is string => typeof x === 'string');
      }
    } catch {
      // ignore
    }
    return [];
  };

  const handleDropOnFolder = async (e: DragEvent, targetKey: PersonalMailFolder) => {
    e.preventDefault();
    setDropTargetKey(null);
    const ids = extractDraggedIds(e);
    setDraggingIds([]);
    if (ids.length === 0) return;

    if (targetKey === 'unread') {
      await handleBulkAction('mark_unread', { ids });
    } else if (targetKey === 'starred') {
      await handleBulkAction('star', { ids });
    } else if (
      targetKey === 'inbox' ||
      targetKey === 'archive' ||
      targetKey === 'trash' ||
      targetKey === 'drafts' ||
      targetKey === 'sent'
    ) {
      await handleBulkAction('move', { ids, folder: targetKey });
      if (selectedId && ids.includes(selectedId) && targetKey !== folder) {
        setSelectedId(null);
      }
    }
  };

  const handleDropOnLabel = async (e: DragEvent, label: string) => {
    e.preventDefault();
    setDropTargetKey(null);
    const ids = extractDraggedIds(e);
    setDraggingIds([]);
    if (ids.length === 0) return;
    await handleBulkAction('add_label', { ids, label });
  };

  const handleDropOnCategoryTab = async (
    e: DragEvent,
    category: PersonalMailInboxCategory
  ) => {
    e.preventDefault();
    setDropTargetKey(null);
    const ids = extractDraggedIds(e);
    setDraggingIds([]);
    if (ids.length === 0) return;
    await handleMoveCategory(ids, category);
  };

  const handleConfirmPermanentDelete = async () => {
    if (!deleteTarget) return;
    setDeleting(true);
    try {
      if (deleteTarget === 'bulk') {
        const res = await api.bulkMailAction(token, {
          ids: checkedIds,
          action: 'delete_permanent',
        });
        setCheckedIds([]);
        setNotice(`${res.affected} 件のメールを完全に削除しました。`);
      } else {
        await api.deleteMailMessage(token, deleteTarget.id);
        setNotice('メールを完全に削除しました。');
      }
      setDeleteTarget(null);
      setSelectedId(null);
      await refreshCurrent();
    } catch (err) {
      setError(err instanceof Error ? err.message : '削除に失敗しました。');
    } finally {
      setDeleting(false);
    }
  };

  const handleSync = async () => {
    setSyncing(true);
    setError(null);
    setNotice(null);
    try {
      const res = await api.syncMailInbox(token, {
        mailbox: account?.imapMailbox || 'INBOX',
        mode: 'recent',
        batchSize: 100,
      });
      if (res.oldestSyncedUid !== undefined) {
        setOldestSyncedUid(res.oldestSyncedUid ?? null);
      }
      if (res.hasMoreOlder !== undefined) {
        setHasMoreOlderServer(Boolean(res.hasMoreOlder));
      }
      await Promise.all([loadAccount(), refreshCurrent()]);
    } catch (err) {
      setError(err instanceof Error ? err.message : '受信トレイの同期に失敗しました。');
      await loadAccount().catch(() => undefined);
    } finally {
      setSyncing(false);
    }
  };

  const handleLoadMoreLocal = async () => {
    if (loadingMoreLocal) return;
    setLoadingMoreLocal(true);
    try {
      await loadMessages(folder, {
        q: searchQuery,
        label: activeLabel,
        unreadOnly: filterUnread,
        hasAttachment: filterAttachment,
        inboxTab,
        limit: 500,
        offset: messages.length,
        append: true,
      });
    } catch (err) {
      setError(err instanceof Error ? err.message : 'メールの追加読み込みに失敗しました。');
    } finally {
      setLoadingMoreLocal(false);
    }
  };

  const handleLoadAllLocal = async () => {
    if (loadingMoreLocal) return;
    setLoadingMoreLocal(true);
    try {
      await loadMessages(folder, {
        q: searchQuery,
        label: activeLabel,
        unreadOnly: filterUnread,
        hasAttachment: filterAttachment,
        inboxTab,
        limit: 'all',
      });
    } catch (err) {
      setError(err instanceof Error ? err.message : '全件読み込みに失敗しました。');
    } finally {
      setLoadingMoreLocal(false);
    }
  };

  const handleSyncOlderBatch = async () => {
    if (loadingOlder || syncing) return;
    setLoadingOlder(true);
    setError(null);
    try {
      const res = await api.syncMailInbox(token, {
        mailbox: account?.imapMailbox || 'INBOX',
        mode: 'older',
        batchSize: 100,
        beforeUid: oldestSyncedUid,
      });
      if (res.oldestSyncedUid !== undefined) {
        setOldestSyncedUid(res.oldestSyncedUid ?? null);
      }
      setHasMoreOlderServer(Boolean(res.hasMoreOlder));
      await loadMessages(folder, {
        q: searchQuery,
        label: activeLabel,
        unreadOnly: filterUnread,
        hasAttachment: filterAttachment,
        inboxTab,
        limit: Math.max(500, messages.length + (res.imported || 0)),
      });
    } catch (err) {
      setError(err instanceof Error ? err.message : '過去のメール取得に失敗しました。');
    } finally {
      setLoadingOlder(false);
    }
  };

  const handleSyncAllHistory = async () => {
    if (loadingOlder || syncing || !account?.imapConfigured) return;
    stopSyncAllRef.current = false;
    setLoadingOlder(true);
    setError(null);
    let cursorUid = oldestSyncedUid;
    let totalImported = 0;
    try {
      for (let round = 0; round < 200; round++) {
        if (stopSyncAllRef.current) break;
        const res = await api.syncMailInbox(token, {
          mailbox: account.imapMailbox || 'INBOX',
          mode: cursorUid === null ? 'recent' : 'older',
          batchSize: 150,
          beforeUid: cursorUid,
        });
        totalImported += res.imported || 0;
        const total = res.totalInMailbox ?? 0;
        const synced = res.syncedCount ?? totalImported;
        setSyncAllProgress({ fetched: synced, total });
        const nextUid = res.oldestSyncedUid ?? null;
        const madeUidProgress = nextUid !== null && (cursorUid === null || nextUid < cursorUid);
        cursorUid = nextUid;
        setOldestSyncedUid(nextUid);
        setHasMoreOlderServer(Boolean(res.hasMoreOlder));
        if (!res.hasMoreOlder || !madeUidProgress) {
          break;
        }
      }
      await loadMessages(folder, {
        q: searchQuery,
        label: activeLabel,
        unreadOnly: filterUnread,
        hasAttachment: filterAttachment,
        inboxTab,
        limit: 'all',
      });
    } catch (err) {
      setError(err instanceof Error ? err.message : '過去メールの全件取得に失敗しました。');
    } finally {
      setSyncAllProgress(null);
      setLoadingOlder(false);
      stopSyncAllRef.current = false;
    }
  };

  const handleStopSyncAll = () => {
    stopSyncAllRef.current = true;
  };

  const handlePrintSelectedMessage = () => {
    if (!selectedMessage) return;
    openPrintDialog({ kind: 'mail' });
  };

  const openComposeNew = useCallback(() => {
    const sig = account?.signature?.trim() ? `\n\n--\n${account.signature.trim()}` : '';
    setComposeDraftId(undefined);
    setComposeInReplyTo(undefined);
    setComposeTo('');
    setComposeCc('');
    setComposeBcc('');
    setShowCcBcc(false);
    setComposeSubject('');
    setComposeBody(sig);
    setComposeIncludeHtml(true);
    setComposePreview(false);
    setLinkPopoverOpen(false);
    setLinkError(null);
    setComposeAttachments([]);
    setComposeError(null);
    setComposeOpen(true);
  }, [account?.signature]);

  const openComposeReply = useCallback(
    (msg: PersonalMailMessage, replyAll = false) => {
      const sig = account?.signature?.trim() ? `\n\n--\n${account.signature.trim()}` : '';
      const subject = /^re:/i.test(msg.subject) ? msg.subject : `Re: ${msg.subject}`;
      const quoted = msg.bodyText
        .split('\n')
        .map((line) => `> ${line}`)
        .join('\n');
      const selfEmail = (account?.emailAddress || '').toLowerCase();
      const ccList = replyAll
        ? Array.from(new Set([...msg.toEmails, ...msg.ccEmails])).filter(
            (addr) =>
              addr.toLowerCase() !== selfEmail &&
              addr.toLowerCase() !== msg.fromEmail.toLowerCase()
          )
        : [];
      setComposeDraftId(undefined);
      setComposeInReplyTo(msg.messageId || undefined);
      setComposeTo(msg.fromEmail);
      setComposeCc(ccList.join(', '));
      setComposeBcc('');
      setShowCcBcc(ccList.length > 0);
      setComposeSubject(subject);
      setComposeBody(`${sig}\n\n${formatMailDateTime(msg.sentAt)} ${msg.fromEmail}:\n${quoted}`);
      setComposeAttachments([]);
      setComposeError(null);
      setComposeOpen(true);
    },
    [account?.signature, account?.emailAddress]
  );

  const openComposeForward = (msg: PersonalMailMessage) => {
    const sig = account?.signature?.trim() ? `\n\n--\n${account.signature.trim()}` : '';
    const subject = /^fwd?:/i.test(msg.subject) ? msg.subject : `Fwd: ${msg.subject}`;
    setComposeDraftId(undefined);
    setComposeInReplyTo(undefined);
    setComposeTo('');
    setComposeCc('');
    setComposeBcc('');
    setShowCcBcc(false);
    setComposeSubject(subject);
    setComposeBody(
      `${sig}\n\n---------- 転送メッセージ ----------\n差出人: ${msg.fromName ? `${msg.fromName} <${msg.fromEmail}>` : msg.fromEmail}\n日時: ${formatMailDateTime(msg.sentAt)}\n件名: ${msg.subject}\n\n${msg.bodyText}`
    );
    setComposeAttachments([]);
    setComposeError(null);
    setComposeOpen(true);
  };

  const openComposeFromDraft = (msg: PersonalMailMessage) => {
    setComposeDraftId(msg.id);
    setComposeInReplyTo(msg.inReplyTo || undefined);
    setComposeTo(msg.toEmails.join(', '));
    setComposeCc(msg.ccEmails.join(', '));
    setComposeBcc(msg.bccEmails.join(', '));
    setShowCcBcc(msg.ccEmails.length > 0 || msg.bccEmails.length > 0);
    setComposeSubject(msg.subject === '(件名なし)' ? '' : msg.subject);
    setComposeBody(msg.bodyText);
    setComposeAttachments([]);
    setComposeError(null);
    setComposeOpen(true);
  };

  // Keyboard shortcuts
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        if (attachmentPreview) handleCloseAttachmentPreview();
        else if (deleteTarget) setDeleteTarget(null);
        else if (composeOpen) setComposeOpen(false);
        else if (contactsOpen) setContactsOpen(false);
        else if (templatesOpen) setTemplatesOpen(false);
        else if (idCardTarget) setIdCardTarget(null);
        else if (layoutMenuOpen) setLayoutMenuOpen(false);
        else if (accountPopoverOpen) setAccountPopoverOpen(false);
        else if (readingFullscreen) setReadingFullscreen(false);
        return;
      }
      const tag = (e.target as HTMLElement | null)?.tagName;
      if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT' || composeOpen || settingsOpen) {
        return;
      }
      if (e.key === '/') {
        e.preventDefault();
        searchInputRef.current?.focus();
      } else if (e.key === 'c') {
        e.preventDefault();
        openComposeNew();
      } else if (e.key === 'r' && selectedMessage && selectedMessage.folder !== 'drafts') {
        e.preventDefault();
        openComposeReply(selectedMessage);
      } else if (e.key === 's' && selectedMessage) {
        e.preventDefault();
        void handleToggleStar(selectedMessage);
      } else if (e.key === 'a' && selectedMessage && selectedMessage.folder !== 'archive') {
        e.preventDefault();
        void handleMoveFolder(selectedMessage, 'archive');
      } else if (e.key === 'j' && messages.length > 0) {
        e.preventDefault();
        const idx = messages.findIndex((m) => m.id === selectedId);
        const next = messages[Math.min(messages.length - 1, idx + 1)];
        if (next) void handleSelectMessage(next);
      } else if (e.key === 'k' && messages.length > 0) {
        e.preventDefault();
        const idx = messages.findIndex((m) => m.id === selectedId);
        const next = messages[Math.max(0, idx <= 0 ? 0 : idx - 1)];
        if (next) void handleSelectMessage(next);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [
    attachmentPreview,
    handleCloseAttachmentPreview,
    idCardTarget,
    layoutMenuOpen,
    accountPopoverOpen,
    readingFullscreen,
    composeOpen,
    contactsOpen,
    templatesOpen,
    settingsOpen,
    deleteTarget,
    selectedMessage,
    selectedId,
    messages,
    openComposeNew,
    openComposeReply,
    handleToggleStar,
    handleMoveFolder,
    handleSelectMessage,
  ]);

  const handleAttachFiles = async (fileList: FileList | null) => {
    if (!fileList || fileList.length === 0) return;
    setComposeError(null);
    const next: PersonalMailOutgoingAttachment[] = [...composeAttachments];
    for (const file of Array.from(fileList)) {
      if (next.length >= 5) {
        setComposeError('添付ファイルは最大5件までです。');
        break;
      }
      if (file.size > 5 * 1024 * 1024) {
        setComposeError(`「${file.name}」は5MBを超えています。`);
        continue;
      }
      const dataUrl = await new Promise<string>((resolve, reject) => {
        const reader = new FileReader();
        reader.onload = () => resolve(String(reader.result || ''));
        reader.onerror = () => reject(new Error('ファイル読み込みに失敗しました'));
        reader.readAsDataURL(file);
      });
      next.push({
        filename: file.name,
        contentType: file.type || 'application/octet-stream',
        contentBase64: dataUrl,
      });
    }
    setComposeAttachments(next);
    if (fileInputRef.current) fileInputRef.current.value = '';
  };

  const handleOpenLinkPopover = () => {
    setLinkError(null);
    const el = composeTextareaRef.current;
    if (el && el.selectionEnd > el.selectionStart) {
      const selected = composeBody.slice(el.selectionStart, el.selectionEnd).trim();
      if (/^https?:\/\//i.test(selected)) {
        setLinkUrlInput(selected);
        setLinkTextInput('');
      } else {
        setLinkTextInput(selected);
        setLinkUrlInput('https://');
      }
    } else {
      setLinkTextInput('');
      setLinkUrlInput('https://');
    }
    setLinkPopoverOpen(true);
  };

  const handleInsertHyperlink = () => {
    const rawUrl = linkUrlInput.trim();
    if (!isValidHyperlinkUrl(rawUrl)) {
      setLinkError('https:// または http:// で始まる正しいURLを入力してください。');
      return;
    }
    const label = linkTextInput.trim() || rawUrl;
    const tokenText = `[${label}](${rawUrl})`;
    const el = composeTextareaRef.current;
    if (el) {
      const start = el.selectionStart ?? composeBody.length;
      const end = el.selectionEnd ?? composeBody.length;
      const next = `${composeBody.slice(0, start)}${tokenText}${composeBody.slice(end)}`;
      setComposeBody(next);
      setTimeout(() => {
        el.focus();
        const pos = start + tokenText.length;
        el.setSelectionRange(pos, pos);
      }, 0);
    } else {
      setComposeBody((prev) => (prev ? `${prev}\n${tokenText}` : tokenText));
    }
    setComposeIncludeHtml(true);
    setLinkPopoverOpen(false);
    setLinkError(null);
  };

  const handleSendMail = async (e: FormEvent) => {
    e.preventDefault();
    setComposeError(null);
    setSending(true);
    try {
      const content = buildOutgoingMailContent(composeBody, composeIncludeHtml);
      await api.sendMailMessage(token, {
        to: composeTo,
        cc: composeCc || undefined,
        bcc: composeBcc || undefined,
        subject: composeSubject.trim(),
        bodyText: content.bodyText,
        bodyHtml: content.bodyHtml || undefined,
        inReplyTo: composeInReplyTo,
        draftId: composeDraftId,
        attachments: composeAttachments.length > 0 ? composeAttachments : undefined,
      });
      setComposeOpen(false);
      setComposeAttachments([]);
      setComposePreview(false);
      setLinkPopoverOpen(false);
      setNotice('メールを送信しました。');
      await refreshCurrent();
    } catch (err) {
      setComposeError(err instanceof Error ? err.message : 'メールの送信に失敗しました。');
    } finally {
      setSending(false);
    }
  };

  const handleSaveDraft = async () => {
    setComposeError(null);
    setSavingDraft(true);
    try {
      const content = buildOutgoingMailContent(composeBody, composeIncludeHtml);
      const res = await api.saveMailDraft(token, {
        draftId: composeDraftId,
        to: composeTo,
        cc: composeCc || undefined,
        bcc: composeBcc || undefined,
        subject: composeSubject.trim(),
        bodyText: content.bodyText,
        bodyHtml: content.bodyHtml || undefined,
        inReplyTo: composeInReplyTo,
      });
      if (res.message) setComposeDraftId(res.message.id);
      setNotice('下書きを保存しました。');
      await refreshCurrent();
    } catch (err) {
      setComposeError(err instanceof Error ? err.message : '下書きの保存に失敗しました。');
    } finally {
      setSavingDraft(false);
    }
  };

  // One-click Gmail Quick Connect (IMAP test -> SMTP test -> Save)
  const handleGmailQuickConnect = async (e: FormEvent) => {
    e.preventDefault();
    const cleanEmail = stripSpaces(toHalfWidthAscii(gmailAddress)).toLowerCase();
    const cleanPass = stripSpaces(toHalfWidthAscii(gmailAppPassword));

    if (!cleanEmail || !cleanEmail.includes('@')) {
      setSettingsMsg({ type: 'err', text: 'Gmailアドレス（@gmail.com 等）を正しく入力してください。' });
      return;
    }
    if (!cleanPass && !account?.hasImapPassword) {
      setSettingsMsg({
        type: 'err',
        text: '16桁の「アプリパスワード」を入力してください（通常のGoogleログインパスワードは利用できません）。',
      });
      return;
    }

    setGmailConnecting(true);
    setSettingsMsg(null);
    setSmtpTestMsg(null);
    const steps: DiagnosticStep[] = [];
    setGmailSteps([]);

    try {
      const imapRes = await api.testMailImap(token, {
        imapHost: 'imap.gmail.com',
        imapPort: 993,
        imapSecurity: 'tls',
        imapSecure: true,
        imapMailbox: 'INBOX',
        imapUser: cleanEmail,
        imapPassword: cleanPass || undefined,
      });
      steps.push({
        label: '受信サーバー（IMAP）接続・認証',
        ok: true,
        detail: `imap.gmail.com:993（INBOX ${imapRes.messageCount} 件）`,
      });
      setGmailSteps([...steps]);
      if (imapRes.mailboxes?.length) setAvailableMailboxes(imapRes.mailboxes);
    } catch (err) {
      const detail = err instanceof Error ? err.message : 'GmailのIMAP接続に失敗しました。';
      steps.push({ label: '受信サーバー（IMAP）接続・認証', ok: false, detail });
      setGmailSteps([...steps]);
      setSettingsMsg({ type: 'err', text: detail });
      setGmailConnecting(false);
      return;
    }

    try {
      await api.testMailSmtp(token, {
        smtpUseSystem: false,
        smtpHost: 'smtp.gmail.com',
        smtpPort: 465,
        smtpSecurity: 'tls',
        smtpSecure: true,
        smtpUser: cleanEmail,
        smtpPassword: cleanPass || undefined,
        imapUser: cleanEmail,
        imapPassword: cleanPass || undefined,
        useImapCredentialsForSmtp: true,
      });
      steps.push({
        label: '送信サーバー（SMTP）接続・認証',
        ok: true,
        detail: 'smtp.gmail.com:465（SSL/TLS）',
      });
      setGmailSteps([...steps]);
    } catch (err) {
      const detail = err instanceof Error ? err.message : 'GmailのSMTP接続に失敗しました。';
      steps.push({ label: '送信サーバー（SMTP）接続・認証', ok: false, detail });
      setGmailSteps([...steps]);
      setSettingsMsg({ type: 'err', text: detail });
      setGmailConnecting(false);
      return;
    }

    try {
      const saveRes = await api.saveMailAccount(token, {
        displayName: cfgDisplayName || account?.displayName || '',
        emailAddress: cleanEmail,
        imapHost: 'imap.gmail.com',
        imapPort: 993,
        imapSecurity: 'tls',
        imapSecure: true,
        imapMailbox: 'INBOX',
        imapUser: cleanEmail,
        imapPassword: cleanPass || undefined,
        smtpUseSystem: false,
        smtpHost: 'smtp.gmail.com',
        smtpPort: 465,
        smtpSecurity: 'tls',
        smtpSecure: true,
        smtpUser: cleanEmail,
        smtpPassword: cleanPass || undefined,
        useImapCredentialsForSmtp: true,
        signature: cfgSignature,
      });
      setAccount(saveRes.account);
      hydrateAccountForm(saveRes.account);
      setGmailAppPassword('');
      steps.push({ label: 'アカウント設定を暗号化保存', ok: true, detail: cleanEmail });
      setGmailSteps([...steps]);
      setSettingsMsg({
        type: 'ok',
        text: `Gmail（${cleanEmail}）の送受信接続に成功し、設定を保存しました。右上の「受信同期」または下のボタンから受信を開始できます。`,
      });
    } catch (err) {
      const detail = err instanceof Error ? err.message : '設定の保存に失敗しました。';
      steps.push({ label: 'アカウント設定を保存', ok: false, detail });
      setGmailSteps([...steps]);
      setSettingsMsg({ type: 'err', text: detail });
    } finally {
      setGmailConnecting(false);
    }
  };

  const applyProviderPreset = (presetId: string) => {
    const preset = MAIL_PROVIDERS.find((p) => p.id === presetId);
    if (!preset) return;
    if (preset.imapHost) setCfgImapHost(preset.imapHost);
    setCfgImapPort(String(preset.imapPort));
    setCfgImapSecurity(preset.imapSecurity);
    setCfgSmtpUseSystem(false);
    setCfgUseImapCredsForSmtp(true);
    if (preset.smtpHost) setCfgSmtpHost(preset.smtpHost);
    setCfgSmtpPort(String(preset.smtpPort));
    setCfgSmtpSecurity(preset.smtpSecurity);
    if (presetId === 'gmail') {
      const targetGmail = gmailAddress || (cfgEmail.toLowerCase().includes('gmail') ? cfgEmail : '');
      if (targetGmail) {
        setCfgEmail(targetGmail);
        setCfgImapUser(targetGmail);
        setCfgSmtpUser(targetGmail);
      }
    } else {
      if (!cfgImapUser && cfgEmail) setCfgImapUser(cfgEmail);
      if (!cfgSmtpUser && cfgEmail) setCfgSmtpUser(cfgEmail);
    }
    setProviderHint(preset.hint);
    setSettingsMsg(null);
    setSmtpTestMsg(null);
    setDiagSteps([]);
  };

  const handleSaveSettings = async (e: FormEvent) => {
    e.preventDefault();
    setSavingSettings(true);
    setSettingsMsg(null);
    try {
      const res = await api.saveMailAccount(token, {
        displayName: cfgDisplayName,
        emailAddress: cfgEmail,
        imapHost: cfgImapHost,
        imapPort: Number(cfgImapPort) || 993,
        imapSecurity: cfgImapSecurity,
        imapSecure: cfgImapSecurity === 'tls',
        imapMailbox: cfgImapMailbox || 'INBOX',
        imapUser: cfgImapUser,
        imapPassword: cfgImapPass || undefined,
        smtpUseSystem: cfgSmtpUseSystem,
        smtpHost: cfgSmtpHost,
        smtpPort: Number(cfgSmtpPort) || 587,
        smtpSecurity: cfgSmtpSecurity,
        smtpSecure: cfgSmtpSecurity === 'tls',
        smtpUser: cfgUseImapCredsForSmtp ? cfgImapUser : cfgSmtpUser,
        smtpPassword: cfgUseImapCredsForSmtp ? (cfgImapPass || undefined) : (cfgSmtpPass || undefined),
        useImapCredentialsForSmtp: cfgUseImapCredsForSmtp,
        signature: cfgSignature,
      });
      setAccount(res.account);
      hydrateAccountForm(res.account);
      setSettingsMsg({
        type: 'ok',
        text: res.note
          ? `メール設定を保存しました。${res.note}`
          : 'メールアカウント設定を保存しました。',
      });
    } catch (err) {
      setSettingsMsg({
        type: 'err',
        text: err instanceof Error ? err.message : '設定の保存に失敗しました。',
      });
    } finally {
      setSavingSettings(false);
    }
  };

  const handleTestImap = async () => {
    setTestingImap(true);
    setSettingsMsg(null);
    setDiagSteps([]);
    try {
      const res = await api.testMailImap(token, {
        imapHost: cfgImapHost,
        imapPort: Number(cfgImapPort) || 993,
        imapSecurity: cfgImapSecurity,
        imapSecure: cfgImapSecurity === 'tls',
        imapMailbox: cfgImapMailbox || 'INBOX',
        imapUser: cfgImapUser,
        imapPassword: cfgImapPass || undefined,
      });
      if (res.resolvedHost) setCfgImapHost(res.resolvedHost);
      if (res.resolvedPort) setCfgImapPort(String(res.resolvedPort));
      if (res.resolvedSecurity) setCfgImapSecurity(res.resolvedSecurity);
      if (res.mailboxes?.length) setAvailableMailboxes(res.mailboxes);
      if (res.steps) setDiagSteps(res.steps);
      setSettingsMsg({
        type: 'ok',
        text: `IMAP接続に成功しました（${res.resolvedHost}:${res.resolvedPort} ／ ${res.messageCount} 件）。${res.note ? ` ${res.note}` : ''}`,
      });
    } catch (err) {
      setSettingsMsg({
        type: 'err',
        text: err instanceof Error ? err.message : 'IMAP接続テストに失敗しました。',
      });
    } finally {
      setTestingImap(false);
    }
  };

  const handleTestSmtp = async () => {
    setTestingSmtp(true);
    setSmtpTestMsg(null);
    try {
      const res = await api.testMailSmtp(token, {
        smtpUseSystem: cfgSmtpUseSystem,
        smtpHost: cfgSmtpHost,
        smtpPort: Number(cfgSmtpPort) || 587,
        smtpSecurity: cfgSmtpSecurity,
        smtpSecure: cfgSmtpSecurity === 'tls',
        smtpUser: cfgUseImapCredsForSmtp ? cfgImapUser : cfgSmtpUser,
        smtpPassword: cfgUseImapCredsForSmtp ? (cfgImapPass || undefined) : (cfgSmtpPass || undefined),
        imapUser: cfgImapUser,
        imapPassword: cfgImapPass || undefined,
        useImapCredentialsForSmtp: cfgUseImapCredsForSmtp,
      });
      if (res.security) setCfgSmtpSecurity(res.security);
      setSmtpTestMsg({
        type: 'ok',
        text: `SMTP接続に成功しました（${res.mode === 'system' ? 'システム共通' : '個人SMTP'}: ${res.host}:${res.port}）。${res.note ? ` ${res.note}` : ''}`,
      });
    } catch (err) {
      setSmtpTestMsg({
        type: 'err',
        text: err instanceof Error ? err.message : 'SMTP接続テストに失敗しました。',
      });
    } finally {
      setTestingSmtp(false);
    }
  };

  const handleQuickAddContact = async (name: string, email: string) => {
    try {
      await api.saveMailContact(token, { name, email });
      await loadExtras();
      setNotice(`${name || email} を連絡先に追加しました。`);
    } catch (err) {
      setError(err instanceof Error ? err.message : '連絡先の追加に失敗しました。');
    }
  };

  const handleCreateContact = async (e: FormEvent) => {
    e.preventDefault();
    try {
      await api.saveMailContact(token, {
        name: newContactName,
        email: newContactEmail,
        company: newContactCompany,
      });
      setNewContactName('');
      setNewContactEmail('');
      setNewContactCompany('');
      await loadExtras();
    } catch (err) {
      setError(err instanceof Error ? err.message : '連絡先の保存に失敗しました。');
    }
  };

  const handleCreateTemplate = async (e: FormEvent) => {
    e.preventDefault();
    try {
      await api.saveMailTemplate(token, {
        title: newTplTitle,
        subject: newTplSubject,
        bodyText: newTplBody,
      });
      setNewTplTitle('');
      setNewTplSubject('');
      setNewTplBody('');
      await loadExtras();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'テンプレートの保存に失敗しました。');
    }
  };

  const handleAddToCalendar = (msg: PersonalMailMessage) => {
    const suggested = extractSuggestedEventDate(`${msg.subject}\n${msg.bodyText}`);
    try {
      window.sessionStorage.setItem(
        'kikuform_calendar_prefill',
        JSON.stringify({
          title: msg.subject,
          description: `差出人: ${msg.fromName ? `${msg.fromName} <${msg.fromEmail}>` : msg.fromEmail}\n\n${msg.snippet}`,
          startAt: suggested.startAt,
          endAt: suggested.endAt,
          sourceMailId: msg.id,
        })
      );
    } catch {
      // ignore storage errors
    }
    onNavigate('/admin/calendar');
  };

  const allLabels = useMemo(() => {
    const set = new Set<string>(PRESET_LABELS);
    Object.keys(labelCounts).forEach((l) => set.add(l));
    return Array.from(set);
  }, [labelCounts]);

  const recipientSuggestions = useMemo(() => {
    const map = new Map<string, { name: string; email: string }>();
    for (const c of contacts) {
      if (c.email) map.set(c.email.toLowerCase(), { name: c.name, email: c.email });
    }
    for (const m of messages) {
      if (m.fromEmail && !map.has(m.fromEmail.toLowerCase())) {
        map.set(m.fromEmail.toLowerCase(), { name: m.fromName, email: m.fromEmail });
      }
      for (const toAddr of m.toEmails || []) {
        if (toAddr && !map.has(toAddr.toLowerCase())) {
          map.set(toAddr.toLowerCase(), { name: '', email: toAddr });
        }
      }
    }
    return Array.from(map.values());
  }, [contacts, messages]);

  const getFolderCount = (key: PersonalMailFolder): number => {
    if (key === 'inbox') return counts.inboxUnread;
    if (key === 'unread') return counts.unreadTotal;
    if (key === 'starred') return counts.starred;
    if (key === 'sent') return counts.sent;
    if (key === 'drafts') return counts.drafts;
    if (key === 'archive') return counts.archive;
    return counts.trash;
  };

  const getFolderIcon = (key: PersonalMailFolder) => {
    if (key === 'inbox') return <Inbox className="w-4 h-4 shrink-0" />;
    if (key === 'unread') return <MailOpen className="w-4 h-4 shrink-0" />;
    if (key === 'starred') return <Star className="w-4 h-4 shrink-0" />;
    if (key === 'sent') return <Send className="w-4 h-4 shrink-0" />;
    if (key === 'drafts') return <PenSquare className="w-4 h-4 shrink-0" />;
    if (key === 'archive') return <Archive className="w-4 h-4 shrink-0" />;
    return <Trash2 className="w-4 h-4 shrink-0" />;
  };

  const allChecked = messages.length > 0 && checkedIds.length === messages.length;
  const cleanedGmailPassLen = stripSpaces(toHalfWidthAscii(gmailAppPassword)).length;

  return (
    <main className="w-full flex flex-col bg-white md:h-full md:min-h-0 md:overflow-hidden print-reset-height">
      {/* Sleek Single-Row Minimal Icon Toolbar (44px) */}
      <div className="shrink-0 min-h-12 sm:h-11 px-2 sm:px-3 py-1 sm:py-0 border-b border-[#DCE3DF] bg-[#FAFBFB] flex items-center gap-1.5 sm:gap-2 no-print">
        <button
          type="button"
          onClick={openComposeNew}
          title="新規メール作成（c）"
          aria-label="新規メール作成"
          className="h-9 sm:h-8 px-3 rounded-full bg-[var(--brand)] hover:bg-[var(--brand-dark)] text-white text-[12px] font-bold inline-flex items-center gap-1.5 cursor-pointer whitespace-nowrap shrink-0 shadow-[0_1px_2px_rgba(0,0,0,0.08)] transition-colors"
        >
          <PenSquare className="w-3.5 h-3.5 shrink-0" />
          <span className="hidden sm:inline">作成</span>
        </button>

        {/* Sleek Search Input (Enter submits directly; no bulky submit button) */}
        {!settingsOpen ? (
          <form
            onSubmit={(e) => {
              e.preventDefault();
              setSearchQuery(searchInput.trim());
            }}
            className="flex items-center flex-1 min-w-0 max-w-[440px]"
          >
            <div className="relative flex-1 min-w-0">
              <Search className="w-3.5 h-3.5 text-[#666666] absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
              <input
                ref={searchInputRef}
                type="text"
                value={searchInput}
                onChange={(e) => setSearchInput(e.target.value)}
                placeholder="メールを検索（/）"
                className="w-full h-9 sm:h-8 pl-8 pr-7 rounded-full border border-[#D4DDD8] bg-white focus:border-[var(--brand)] focus:outline-none text-[12px] text-[#222222] transition-colors"
              />
              {(searchInput || searchQuery) && (
                <button
                  type="button"
                  aria-label="検索をクリア"
                  onClick={() => {
                    setSearchInput('');
                    setSearchQuery('');
                  }}
                  className="absolute right-2 top-1/2 -translate-y-1/2 w-5 h-5 sm:w-4 sm:h-4 rounded-full hover:bg-[#EEF2F0] text-[#666666] hover:text-[#111111] inline-flex items-center justify-center cursor-pointer"
                >
                  <X className="w-3 h-3" />
                </button>
              )}
            </div>
          </form>
        ) : (
          <span className="text-[13px] font-bold text-[#111111] truncate">メールアカウント設定</span>
        )}

        {/* Icon-Only Stylish Utility Controls */}
        <div className="flex items-center gap-0.5 sm:gap-1 ml-auto shrink-0">
          <button
            type="button"
            disabled={syncing}
            onClick={() => void handleSync()}
            aria-label={syncing ? '同期中' : '受信同期'}
            title={
              syncing
                ? '同期中...'
                : account?.lastSyncedAt
                  ? `受信同期（最終: ${formatMailDateTime(account.lastSyncedAt)}）`
                  : '受信同期'
            }
            className="h-9 w-9 sm:h-8 sm:w-8 rounded-full hover:bg-[#E9EFEA] text-[#333333] hover:text-[#111111] inline-flex items-center justify-center cursor-pointer disabled:opacity-50 transition-colors"
          >
            <RefreshCw className={`w-4 h-4 ${syncing ? 'animate-spin text-[var(--brand)]' : ''}`} />
          </button>
          <button
            type="button"
            onClick={() => setContactsOpen(true)}
            aria-label="連絡先"
            title="連絡先帳"
            className="hidden sm:inline-flex h-8 w-8 rounded-full hover:bg-[#E9EFEA] text-[#333333] hover:text-[#111111] items-center justify-center cursor-pointer transition-colors"
          >
            <BookOpen className="w-4 h-4" />
          </button>
          <button
            type="button"
            onClick={() => setTemplatesOpen(true)}
            aria-label="定型文"
            title="定型文管理"
            className="hidden sm:inline-flex h-8 w-8 rounded-full hover:bg-[#E9EFEA] text-[#333333] hover:text-[#111111] items-center justify-center cursor-pointer transition-colors"
          >
            <FileText className="w-4 h-4" />
          </button>

          {/* Layout / Density / Zoom Popover Trigger (Icon-Only) */}
          {!settingsOpen && (
            <div ref={layoutMenuRef} className="relative hidden sm:block">
              <button
                type="button"
                onClick={() => {
                  setLayoutMenuOpen((v) => !v);
                  setAccountPopoverOpen(false);
                }}
                aria-expanded={layoutMenuOpen}
                aria-label="表示と配置の設定"
                title="表示・配置・拡大率をカスタマイズ"
                className={`h-8 w-8 rounded-full inline-flex items-center justify-center cursor-pointer transition-colors ${
                  layoutMenuOpen
                    ? 'bg-[var(--brand-tint)] text-[var(--brand)]'
                    : 'hover:bg-[#E9EFEA] text-[#333333] hover:text-[#111111]'
                }`}
              >
                <SlidersHorizontal className="w-4 h-4" />
              </button>

              {layoutMenuOpen && (
                <div className="absolute right-0 top-full mt-1.5 w-[290px] max-w-[calc(100vw-1.5rem)] bg-white border border-[#9FB0A8] rounded-[3px] shadow-xl z-40 p-3 space-y-3 text-[12px] text-[#222222]">
                  <div className="flex items-center justify-between pb-1.5 border-b border-[#DCE3DF]">
                    <span className="font-bold text-[#111111]">表示と配置のカスタマイズ</span>
                    <button
                      type="button"
                      onClick={handleResetLayout}
                      className="text-[11px] font-semibold text-[var(--brand)] hover:underline inline-flex items-center gap-1 cursor-pointer"
                    >
                      <RotateCcw className="w-3 h-3" />
                      配置をリセット
                    </button>
                  </div>

                  <div className="space-y-1.5">
                    <div className="text-[11px] font-bold text-[#555555]">画面配置（PC・タブレット）</div>
                    <div className="grid grid-cols-3 gap-1">
                      {(
                        [
                          { key: 'split' as const, label: '左右分割', icon: Columns2 },
                          { key: 'stacked' as const, label: '上下分割', icon: Rows2 },
                          { key: 'list' as const, label: 'リスト優先', icon: LayoutList },
                        ]
                      ).map((opt) => {
                        const Icon = opt.icon;
                        const active = layoutPrefs.layoutMode === opt.key;
                        return (
                          <button
                            key={opt.key}
                            type="button"
                            onClick={() =>
                              setLayoutPrefs((p) => ({ ...p, layoutMode: opt.key }))
                            }
                            className={`py-1.5 px-1 rounded-[3px] border text-[11px] font-bold flex flex-col items-center gap-0.5 cursor-pointer ${
                              active
                                ? 'border-[var(--brand)] bg-[var(--brand-tint)] text-[var(--brand)]'
                                : 'border-[#C4D0CA] bg-white hover:bg-[#F5F6F6] text-[#222222]'
                            }`}
                          >
                            <Icon className="w-3.5 h-3.5" />
                            <span>{opt.label}</span>
                          </button>
                        );
                      })}
                    </div>
                  </div>

                  {layoutPrefs.layoutMode === 'split' && (
                    <div className="hidden md:block space-y-1">
                      <div className="flex items-center justify-between text-[11px] font-bold text-[#555555]">
                        <span>一覧ペインの幅（手動調整）</span>
                        <span className="tabular-nums text-[#111111]">{layoutPrefs.listPaneWidth}px</span>
                      </div>
                      <input
                        type="range"
                        min={260}
                        max={600}
                        step={8}
                        value={layoutPrefs.listPaneWidth}
                        onChange={(e) =>
                          setLayoutPrefs((p) => ({ ...p, listPaneWidth: Number(e.target.value) }))
                        }
                        aria-label="メール一覧ペインの幅"
                        className="w-full accent-[var(--brand)] cursor-pointer"
                      />
                    </div>
                  )}

                  {layoutPrefs.layoutMode === 'stacked' && (
                    <div className="hidden md:block space-y-1">
                      <div className="flex items-center justify-between text-[11px] font-bold text-[#555555]">
                        <span>一覧ペインの高さ（手動調整）</span>
                        <span className="tabular-nums text-[#111111]">{layoutPrefs.listPaneHeightPct}%</span>
                      </div>
                      <input
                        type="range"
                        min={24}
                        max={72}
                        step={2}
                        value={layoutPrefs.listPaneHeightPct}
                        onChange={(e) =>
                          setLayoutPrefs((p) => ({
                            ...p,
                            listPaneHeightPct: Number(e.target.value),
                          }))
                        }
                        aria-label="メール一覧ペインの高さ"
                        className="w-full accent-[var(--brand)] cursor-pointer"
                      />
                    </div>
                  )}

                  <div className="space-y-1.5">
                    <div className="text-[11px] font-bold text-[#555555]">一覧の表示密度</div>
                    <div className="grid grid-cols-3 gap-1">
                      {(
                        [
                          { key: 'compact' as const, label: 'コンパクト' },
                          { key: 'normal' as const, label: '標準' },
                          { key: 'comfortable' as const, label: 'ゆったり' },
                        ]
                      ).map((opt) => (
                        <button
                          key={opt.key}
                          type="button"
                          onClick={() =>
                            setLayoutPrefs((p) => ({ ...p, listDensity: opt.key }))
                          }
                          className={`h-8 rounded-[3px] border text-[11px] font-bold cursor-pointer ${
                            layoutPrefs.listDensity === opt.key
                              ? 'border-[var(--brand)] bg-[var(--brand-tint)] text-[var(--brand)]'
                              : 'border-[#C4D0CA] bg-white hover:bg-[#F5F6F6] text-[#222222]'
                          }`}
                        >
                          {opt.label}
                        </button>
                      ))}
                    </div>
                  </div>

                  <div className="space-y-1.5">
                    <div className="flex items-center justify-between text-[11px] font-bold text-[#555555]">
                      <span>本文の拡大率</span>
                      <span className="tabular-nums text-[#111111]">{layoutPrefs.readZoom}%</span>
                    </div>
                    <input
                      type="range"
                      min={80}
                      max={250}
                      step={5}
                      value={layoutPrefs.readZoom}
                      onChange={(e) =>
                        setLayoutPrefs((p) => ({ ...p, readZoom: Number(e.target.value) }))
                      }
                      aria-label="本文の拡大率スライダー"
                      className="w-full accent-[var(--brand)] cursor-pointer"
                    />
                    <div className="grid grid-cols-3 gap-1">
                      <button
                        type="button"
                        onClick={() => adjustReadZoom(-1)}
                        className="h-8 rounded-[3px] border border-[#C4D0CA] bg-white hover:bg-[#F5F6F6] font-bold inline-flex items-center justify-center gap-1 cursor-pointer"
                      >
                        <ZoomOut className="w-3.5 h-3.5" />
                        A-
                      </button>
                      <button
                        type="button"
                        onClick={() => adjustReadZoom(0)}
                        className="h-8 rounded-[3px] border border-[#C4D0CA] bg-white hover:bg-[#F5F6F6] font-bold tabular-nums cursor-pointer"
                      >
                        100%
                      </button>
                      <button
                        type="button"
                        onClick={() => adjustReadZoom(1)}
                        className="h-8 rounded-[3px] border border-[#C4D0CA] bg-white hover:bg-[#F5F6F6] font-bold inline-flex items-center justify-center gap-1 cursor-pointer"
                      >
                        <ZoomIn className="w-3.5 h-3.5" />
                        A+
                      </button>
                    </div>
                  </div>

                  <div className="hidden md:flex items-center justify-between pt-2 border-t border-[#DCE3DF]">
                    <span className="text-[11px] font-bold text-[#555555]">フォルダサイドバー</span>
                    <button
                      type="button"
                      onClick={() =>
                        setLayoutPrefs((p) => ({
                          ...p,
                          sidebarCollapsed: !p.sidebarCollapsed,
                        }))
                      }
                      className="h-7 px-2.5 rounded-[3px] border border-[#9FB0A8] bg-white hover:bg-[#F5F6F6] text-[11px] font-bold inline-flex items-center gap-1 cursor-pointer"
                    >
                      {layoutPrefs.sidebarCollapsed ? (
                        <>
                          <PanelLeftOpen className="w-3.5 h-3.5" />
                          展開する
                        </>
                      ) : (
                        <>
                          <PanelLeftClose className="w-3.5 h-3.5" />
                          折りたたむ
                        </>
                      )}
                    </button>
                  </div>

                  {account?.imapConfigured && (
                    <div className="pt-2 border-t border-[#DCE3DF] space-y-1">
                      <button
                        type="button"
                        disabled={loadingOlder || syncing}
                        onClick={() => {
                          setLayoutMenuOpen(false);
                          void handleSyncAllHistory();
                        }}
                        className="w-full h-8 px-2.5 rounded-[3px] border border-[#C4D0CA] bg-white hover:bg-[var(--brand-tint-soft)] text-[11px] font-bold text-[#222222] inline-flex items-center justify-center gap-1.5 cursor-pointer disabled:opacity-50"
                      >
                        <History className="w-3.5 h-3.5 text-[var(--brand)]" />
                        <span>過去メールをすべて同期</span>
                      </button>
                    </div>
                  )}
                </div>
              )}
            </div>
          )}

          <button
            type="button"
            onClick={() => setSettingsOpen((prev) => !prev)}
            aria-label="メール接続設定"
            title={
              account?.imapConfigured && account?.smtpConfigured
                ? 'メール設定（接続済み）'
                : 'メール設定（未接続・クリックして設定）'
            }
            className={`relative h-8 w-8 rounded-full inline-flex items-center justify-center cursor-pointer transition-colors ${
              settingsOpen
                ? 'bg-[var(--brand-tint)] text-[var(--brand)]'
                : 'hover:bg-[#E9EFEA] text-[#333333] hover:text-[#111111]'
            }`}
          >
            <Settings className="w-4 h-4" />
            {!(account?.imapConfigured && account?.smtpConfigured) && (
              <span
                aria-hidden="true"
                className="absolute top-1.5 right-1.5 w-1.5 h-1.5 rounded-full bg-[#D97706]"
              />
            )}
          </button>

          {/* Gmail-like Circular Account Avatar Chip & Quick Popover */}
          <div ref={accountMenuRef} className="relative ml-0.5">
            <button
              type="button"
              onClick={() => {
                setAccountPopoverOpen((v) => !v);
                setLayoutMenuOpen(false);
              }}
              aria-label="メールアカウント情報"
              title={
                account?.emailAddress
                  ? `${account.emailAddress}${account.imapConfigured ? '（接続済み）' : ''}`
                  : 'アカウント情報'
              }
              className={`w-8 h-8 rounded-full text-white text-[12px] font-bold flex items-center justify-center cursor-pointer transition-shadow ${
                accountPopoverOpen ? 'ring-2 ring-[var(--brand)] ring-offset-1' : 'hover:opacity-90'
              }`}
              style={{
                backgroundColor: getAvatarBg(account?.emailAddress || account?.displayName || 'mail'),
              }}
            >
              {getInitial(account?.displayName || '', account?.emailAddress || 'M')}
            </button>

            {accountPopoverOpen && (
              <div className="absolute right-0 top-full mt-1.5 w-[280px] bg-white border border-[#9FB0A8] rounded-[3px] shadow-xl z-40 p-3.5 space-y-3 text-[12px] text-[#222222]">
                <div className="flex items-center gap-3 pb-3 border-b border-[#DCE3DF]">
                  <div
                    className="w-11 h-11 rounded-full text-white text-[16px] font-bold flex items-center justify-center shrink-0"
                    style={{
                      backgroundColor: getAvatarBg(
                        account?.emailAddress || account?.displayName || 'mail'
                      ),
                    }}
                    aria-hidden="true"
                  >
                    {getInitial(account?.displayName || '', account?.emailAddress || 'M')}
                  </div>
                  <div className="min-w-0 flex-1 space-y-0.5">
                    <div className="font-bold text-[13px] text-[#111111] truncate">
                      {account?.displayName || 'メールアカウント'}
                    </div>
                    <div className="text-[11px] text-[#555555] truncate">
                      {account?.emailAddress || '未設定'}
                    </div>
                    <div className="text-[10px] font-semibold text-[var(--brand)]">
                      {account?.imapConfigured && account?.smtpConfigured
                        ? 'IMAP / SMTP 接続済み'
                        : account?.imapConfigured
                          ? 'IMAP 受信のみ接続済み'
                          : account?.smtpConfigured
                            ? 'SMTP 送信のみ接続済み'
                            : '未接続'}
                    </div>
                  </div>
                </div>

                {account?.emailAddress && (
                  <button
                    type="button"
                    onClick={() => void copyTextWithFeedback(account.emailAddress, 'account-email')}
                    className="w-full h-8 px-2.5 rounded-[3px] border border-[#C4D0CA] bg-[#F8FAF9] hover:bg-[#EEF2F0] text-[12px] font-semibold text-[#222222] inline-flex items-center justify-between gap-2 cursor-pointer"
                  >
                    <span className="truncate">{account.emailAddress}</span>
                    {copiedKey === 'account-email' ? (
                      <Check className="w-3.5 h-3.5 text-[#0F7B4D] shrink-0" />
                    ) : (
                      <Copy className="w-3.5 h-3.5 text-[#555555] shrink-0" />
                    )}
                  </button>
                )}

                <div className="grid grid-cols-2 gap-1.5">
                  <button
                    type="button"
                    disabled={syncing}
                    onClick={() => {
                      setAccountPopoverOpen(false);
                      void handleSync();
                    }}
                    className="h-8 px-2 rounded-[3px] border border-[#C4D0CA] bg-white hover:bg-[var(--brand-tint-soft)] text-[11px] font-bold inline-flex items-center justify-center gap-1 cursor-pointer disabled:opacity-60"
                  >
                    <RefreshCw className={`w-3.5 h-3.5 ${syncing ? 'animate-spin' : ''}`} />
                    受信同期
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setAccountPopoverOpen(false);
                      setContactsOpen(true);
                    }}
                    className="h-8 px-2 rounded-[3px] border border-[#C4D0CA] bg-white hover:bg-[var(--brand-tint-soft)] text-[11px] font-bold inline-flex items-center justify-center gap-1 cursor-pointer"
                  >
                    <BookOpen className="w-3.5 h-3.5" />
                    連絡先
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setAccountPopoverOpen(false);
                      setTemplatesOpen(true);
                    }}
                    className="h-8 px-2 rounded-[3px] border border-[#C4D0CA] bg-white hover:bg-[var(--brand-tint-soft)] text-[11px] font-bold inline-flex items-center justify-center gap-1 cursor-pointer"
                  >
                    <FileText className="w-3.5 h-3.5" />
                    定型文
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setAccountPopoverOpen(false);
                      setSettingsOpen(true);
                    }}
                    className="h-8 px-2 rounded-[3px] border border-[#C4D0CA] bg-white hover:bg-[var(--brand-tint-soft)] text-[11px] font-bold inline-flex items-center justify-center gap-1 cursor-pointer"
                  >
                    <Settings className="w-3.5 h-3.5" />
                    メール設定
                  </button>
                </div>

                {account?.imapConfigured && (
                  <button
                    type="button"
                    disabled={loadingOlder || syncing}
                    onClick={() => {
                      setAccountPopoverOpen(false);
                      void handleSyncAllHistory();
                    }}
                    className="w-full h-8 px-2 rounded-[3px] border border-[#C4D0CA] bg-white hover:bg-[var(--brand-tint-soft)] text-[11px] font-bold inline-flex items-center justify-center gap-1.5 cursor-pointer disabled:opacity-50"
                  >
                    <History className="w-3.5 h-3.5 text-[var(--brand)]" />
                    <span>過去メールをすべて同期</span>
                  </button>
                )}

                {account?.lastSyncedAt && (
                  <div className="pt-1.5 border-t border-[#DCE3DF] text-[10px] text-[#666666] tabular-nums">
                    最終同期: {formatMailDateTime(account.lastSyncedAt)}
                  </div>
                )}
              </div>
            )}
          </div>
        </div>
      </div>

      {/* Top notice/notification bar intentionally removed per user preference */}

      {/* SETTINGS VIEW (replaces main workspace smoothly) */}
      {settingsOpen ? (
        <div className="flex-1 min-h-0 overflow-y-auto p-3 sm:p-5 bg-[#F8FAF9]">
          <div className="max-w-3xl mx-auto space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <button
                type="button"
                onClick={() => setSettingsOpen(false)}
                className="h-9 px-3 rounded-[3px] border border-[#9FB0A8] bg-white hover:bg-[#F5F6F6] text-[12px] font-bold text-[#222222] inline-flex items-center gap-1.5 cursor-pointer"
              >
                <ArrowLeft className="w-4 h-4" />
                <span>メール一覧へ戻る</span>
              </button>
              {account?.emailAddress && (
                <span className="text-[12px] text-[#222222]">
                  現在のアドレス: <strong>{account.emailAddress}</strong>
                </span>
              )}
            </div>

            {settingsMsg && (
              <div
                role="status"
                className={`px-3.5 py-2.5 rounded-[3px] border text-[13px] font-bold leading-relaxed ${
                  settingsMsg.type === 'ok'
                    ? 'border-[var(--brand)] bg-[var(--brand-tint)] text-[var(--brand)]'
                    : 'border-[#C83232] bg-white text-[#B02020]'
                }`}
              >
                <div>{settingsMsg.text}</div>
                {settingsMsg.type === 'ok' && (
                  <div className="mt-2 flex flex-wrap gap-2">
                    <button
                      type="button"
                      onClick={() => {
                        setSettingsOpen(false);
                        void handleSync();
                      }}
                      className="h-8 px-3 rounded-[3px] bg-[var(--brand)] text-white text-[12px] font-bold inline-flex items-center gap-1 cursor-pointer"
                    >
                      <RefreshCw className="w-3.5 h-3.5" />
                      今すぐ受信同期する
                    </button>
                  </div>
                )}
              </div>
            )}

            {/* GMAIL QUICK CONNECT CARD */}
            <form
              onSubmit={handleGmailQuickConnect}
              className="border border-[#C4D0CA] rounded-[3px] bg-white p-4 sm:p-5 space-y-4"
            >
              <div className="flex flex-wrap items-start justify-between gap-2 pb-3 border-b border-[#DCE3DF]">
                <div>
                  <h2 className="text-[15px] font-bold text-[#222222]">
                    Gmail で簡単接続（推奨）
                  </h2>
                  <p className="mt-1 text-[12px] text-[#222222] leading-relaxed">
                    Gmailアドレスと16桁の「アプリパスワード」だけで受信（IMAP）・送信（SMTP）を同時に接続・テストできます。
                  </p>
                </div>
                <a
                  href="https://myaccount.google.com/apppasswords"
                  target="_blank"
                  rel="noopener noreferrer"
                  className="h-8 px-2.5 rounded-[3px] border border-[var(--brand)] bg-white hover:bg-[var(--brand-tint)] text-[11px] font-bold text-[var(--brand)] inline-flex items-center gap-1 whitespace-nowrap shrink-0"
                >
                  <span>アプリパスワードを作成</span>
                  <ExternalLink className="w-3 h-3" />
                </a>
              </div>

              {/* 3-Step Visual Guide */}
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-2 text-[12px] text-[#222222]">
                <div className="p-2.5 rounded-[3px] border border-[#DCE3DF] bg-[#F8FAF9]">
                  <div className="font-bold text-[var(--brand)]">ステップ 1</div>
                  <div className="mt-0.5 leading-snug">
                    Googleアカウントの「2段階認証プロセス」を有効にする
                  </div>
                </div>
                <div className="p-2.5 rounded-[3px] border border-[#DCE3DF] bg-[#F8FAF9]">
                  <div className="font-bold text-[var(--brand)]">ステップ 2</div>
                  <div className="mt-0.5 leading-snug">
                    「アプリパスワード」を作成し、表示される16桁をコピー
                  </div>
                </div>
                <div className="p-2.5 rounded-[3px] border border-[#DCE3DF] bg-[#F8FAF9]">
                  <div className="font-bold text-[var(--brand)]">ステップ 3</div>
                  <div className="mt-0.5 leading-snug">
                    下に貼り付けて「接続テストして保存」（空白は自動除去）
                  </div>
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div className="space-y-1">
                  <label htmlFor="gmail-quick-email" className="block text-[12px] font-bold text-[#222222]">
                    Gmailアドレス
                  </label>
                  <input
                    id="gmail-quick-email"
                    type="email"
                    value={gmailAddress}
                    onChange={(e) => setGmailAddress(e.target.value)}
                    placeholder="example@gmail.com"
                    autoComplete="username"
                    className="glass-input w-full h-10 sm:h-9 px-3 text-[13px] text-[#222222]"
                  />
                </div>
                <div className="space-y-1">
                  <label htmlFor="gmail-quick-pass" className="flex items-center justify-between text-[12px] font-bold text-[#222222]">
                    <span>
                      アプリパスワード（16桁）
                      {account?.imapHost === 'imap.gmail.com' && account?.hasImapPassword ? '（設定済み）' : ''}
                    </span>
                    {cleanedGmailPassLen > 0 && (
                      <span
                        className={`text-[11px] font-semibold tabular-nums ${
                          cleanedGmailPassLen === 16 ? 'text-[var(--brand)]' : 'text-[#666666]'
                        }`}
                      >
                        {cleanedGmailPassLen}文字
                      </span>
                    )}
                  </label>
                  <div className="relative">
                    <input
                      id="gmail-quick-pass"
                      type={showGmailPass ? 'text' : 'password'}
                      value={gmailAppPassword}
                      onChange={(e) => setGmailAppPassword(e.target.value)}
                      placeholder="abcd efgh ijkl mnop（空白そのまま可）"
                      autoComplete="new-password"
                      className="glass-input w-full h-10 sm:h-9 pl-3 pr-9 text-[13px] text-[#222222]"
                    />
                    <button
                      type="button"
                      onClick={() => setShowGmailPass((v) => !v)}
                      aria-label={showGmailPass ? 'パスワードを隠す' : 'パスワードを表示'}
                      className="absolute right-2 top-1/2 -translate-y-1/2 text-[#666666] hover:text-[#222222] cursor-pointer p-1"
                    >
                      {showGmailPass ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                    </button>
                  </div>
                </div>
              </div>

              <div className="text-[11px] text-[#666666] leading-relaxed">
                ※ 通常のGoogleログインパスワードでは接続できません。Google Workspace等でIMAPが無効な場合は、Gmailの「設定 → メール転送と POP/IMAP」でIMAPを有効にしてください。
              </div>

              {gmailSteps.length > 0 && (
                <div className="border border-[#DCE3DF] rounded-[3px] divide-y divide-[#DCE3DF] bg-[#F8FAF9]">
                  {gmailSteps.map((st, idx) => (
                    <div key={`${st.label}-${idx}`} className="px-3 py-2 flex items-start gap-2 text-[12px]">
                      <span
                        className={`mt-0.5 w-4 h-4 rounded-[3px] inline-flex items-center justify-center shrink-0 text-white ${
                          st.ok ? 'bg-[var(--brand)]' : 'bg-[#B02020]'
                        }`}
                      >
                        {st.ok ? <Check className="w-3 h-3" /> : <X className="w-3 h-3" />}
                      </span>
                      <div className="min-w-0 flex-1">
                        <div className={`font-bold ${st.ok ? 'text-[#222222]' : 'text-[#B02020]'}`}>
                          {st.label}
                        </div>
                        {st.detail && (
                          <div className="text-[11px] text-[#222222] mt-0.5 leading-relaxed break-words">
                            {st.detail}
                          </div>
                        )}
                      </div>
                    </div>
                  ))}
                </div>
              )}

              <div className="flex flex-wrap items-center justify-end gap-2">
                <button
                  type="submit"
                  disabled={gmailConnecting}
                  className="w-full sm:w-auto h-10 sm:h-9 px-5 rounded-[3px] bg-[var(--brand)] hover:bg-[var(--brand-dark)] text-white text-[13px] sm:text-[12px] font-bold cursor-pointer disabled:opacity-60"
                >
                  {gmailConnecting ? '接続を確認しています...' : '接続テストして保存'}
                </button>
              </div>
            </form>

            {/* OTHER PROVIDERS / MANUAL IMAP & SMTP SETTINGS */}
            <form
              onSubmit={handleSaveSettings}
              className="border border-[#C4D0CA] rounded-[3px] bg-white overflow-hidden"
            >
              <button
                type="button"
                onClick={() => setShowAdvancedSettings((v) => !v)}
                className="w-full px-4 sm:px-5 py-3.5 flex items-center justify-between gap-2 text-left bg-white hover:bg-[#F8FAF9] cursor-pointer"
              >
                <div>
                  <div className="text-[14px] font-bold text-[#222222]">
                    その他のメールサービス / 詳細設定（IMAP・SMTP・署名）
                  </div>
                  <div className="text-[11px] text-[#666666] mt-0.5">
                    独自ドメイン・エックスサーバー・さくら・Outlook・Yahoo!・iCloud・署名設定
                  </div>
                </div>
                {showAdvancedSettings ? (
                  <ChevronUp className="w-4 h-4 text-[#222222] shrink-0" />
                ) : (
                  <ChevronDown className="w-4 h-4 text-[#222222] shrink-0" />
                )}
              </button>

              {showAdvancedSettings && (
                <div className="px-4 sm:px-5 pb-5 pt-3 border-t border-[#DCE3DF] space-y-5">
                  {/* Provider Presets */}
                  <div className="space-y-2">
                    <div className="text-[12px] font-bold text-[#222222]">
                      サービス別プリセット
                    </div>
                    <div className="flex flex-wrap gap-1.5">
                      {MAIL_PROVIDERS.map((p) => (
                        <button
                          key={p.id}
                          type="button"
                          onClick={() => applyProviderPreset(p.id)}
                          className="h-9 px-3 rounded-[3px] border border-[#C4D0CA] bg-white hover:border-[var(--brand)] hover:bg-[var(--brand-tint-soft)] text-[12px] font-semibold text-[#222222] cursor-pointer"
                        >
                          {p.label}
                        </button>
                      ))}
                    </div>
                    {providerHint && (
                      <div className="px-3 py-2 rounded-[3px] border border-[#C4D0CA] bg-[#F8FAF9] text-[12px] text-[#222222] leading-relaxed">
                        {providerHint}
                      </div>
                    )}
                  </div>

                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                    <div className="space-y-1">
                      <label htmlFor="mail-display-name" className="block text-[12px] font-bold text-[#222222]">
                        差出人名
                      </label>
                      <input
                        id="mail-display-name"
                        type="text"
                        value={cfgDisplayName}
                        onChange={(e) => setCfgDisplayName(e.target.value)}
                        className="glass-input w-full h-9 px-3 text-[13px] text-[#222222]"
                        placeholder="関原 賢樹"
                      />
                    </div>
                    <div className="space-y-1">
                      <label htmlFor="mail-email-addr" className="block text-[12px] font-bold text-[#222222]">
                        メールアドレス
                      </label>
                      <input
                        id="mail-email-addr"
                        type="email"
                        value={cfgEmail}
                        onChange={(e) => setCfgEmail(e.target.value)}
                        className="glass-input w-full h-9 px-3 text-[13px] text-[#222222]"
                        placeholder="example@domain.jp"
                      />
                    </div>
                  </div>

                  {/* IMAP */}
                  <div className="space-y-3 pt-3 border-t border-[#DCE3DF]">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <h3 className="text-[13px] font-bold text-[#222222]">受信サーバー（IMAP）</h3>
                      <button
                        type="button"
                        disabled={testingImap}
                        onClick={() => void handleTestImap()}
                        className="h-9 px-3 rounded-[3px] border border-[var(--brand)] bg-white hover:bg-[var(--brand-tint)] text-[12px] font-bold text-[var(--brand)] cursor-pointer disabled:opacity-60"
                      >
                        {testingImap ? 'テスト中...' : 'IMAP接続テスト'}
                      </button>
                    </div>
                    {diagSteps.length > 0 && (
                      <div className="border border-[#DCE3DF] rounded-[3px] bg-[#F8FAF9] px-3 py-2 space-y-1 text-[12px]">
                        {diagSteps.map((st, idx) => (
                          <div key={idx} className="flex items-center gap-1.5">
                            <span className={st.ok ? 'text-[var(--brand)] font-bold' : 'text-[#B02020] font-bold'}>
                              {st.ok ? '✓' : '×'}
                            </span>
                            <span className="text-[#222222]">{st.label}</span>
                            {st.detail && <span className="text-[#666666]">({st.detail})</span>}
                          </div>
                        ))}
                      </div>
                    )}
                    <div className="grid grid-cols-1 sm:grid-cols-12 gap-3">
                      <div className="sm:col-span-5 space-y-1">
                        <label htmlFor="imap-host" className="block text-[12px] font-semibold text-[#222222]">
                          IMAPホスト
                        </label>
                        <input
                          id="imap-host"
                          type="text"
                          value={cfgImapHost}
                          onChange={(e) => setCfgImapHost(e.target.value)}
                          placeholder="imap.example.jp"
                          className="glass-input w-full h-9 px-3 text-[13px] text-[#222222]"
                        />
                      </div>
                      <div className="sm:col-span-2 space-y-1">
                        <label htmlFor="imap-port" className="block text-[12px] font-semibold text-[#222222]">
                          ポート
                        </label>
                        <input
                          id="imap-port"
                          type="number"
                          value={cfgImapPort}
                          onChange={(e) => {
                            const v = e.target.value;
                            setCfgImapPort(v);
                            if (v === '993') setCfgImapSecurity('tls');
                            else if (v === '143') setCfgImapSecurity('starttls');
                          }}
                          className="glass-input w-full h-9 px-3 text-[13px] text-[#222222] tabular-nums"
                        />
                      </div>
                      <div className="sm:col-span-3 space-y-1">
                        <label htmlFor="imap-security" className="block text-[12px] font-semibold text-[#222222]">
                          暗号化方式
                        </label>
                        <select
                          id="imap-security"
                          value={cfgImapSecurity}
                          onChange={(e) => {
                            const mode = e.target.value as MailSecurityMode;
                            setCfgImapSecurity(mode);
                            if (mode === 'tls' && cfgImapPort === '143') setCfgImapPort('993');
                            if (mode === 'starttls' && cfgImapPort === '993') setCfgImapPort('143');
                          }}
                          className="glass-input w-full h-9 px-2.5 text-[13px] text-[#222222]"
                        >
                          <option value="tls">SSL / TLS (993)</option>
                          <option value="starttls">STARTTLS (143)</option>
                          <option value="none">暗号化なし</option>
                        </select>
                      </div>
                      <div className="sm:col-span-2 space-y-1">
                        <label htmlFor="imap-mailbox" className="block text-[12px] font-semibold text-[#222222]">
                          同期フォルダ
                        </label>
                        <select
                          id="imap-mailbox"
                          value={cfgImapMailbox}
                          onChange={(e) => setCfgImapMailbox(e.target.value)}
                          className="glass-input w-full h-9 px-2 text-[13px] text-[#222222]"
                        >
                          {Array.from(new Set(['INBOX', cfgImapMailbox, ...availableMailboxes])).map((box) => (
                            <option key={box} value={box}>
                              {box}
                            </option>
                          ))}
                        </select>
                      </div>
                      <div className="sm:col-span-6 space-y-1">
                        <label htmlFor="imap-user" className="block text-[12px] font-semibold text-[#222222]">
                          IMAPユーザー名
                        </label>
                        <input
                          id="imap-user"
                          type="text"
                          value={cfgImapUser}
                          onChange={(e) => setCfgImapUser(e.target.value)}
                          placeholder="通常はメールアドレス全体"
                          className="glass-input w-full h-9 px-3 text-[13px] text-[#222222]"
                        />
                      </div>
                      <div className="sm:col-span-6 space-y-1">
                        <label htmlFor="imap-pass" className="block text-[12px] font-semibold text-[#222222]">
                          IMAPパスワード {account?.hasImapPassword ? '（設定済み）' : ''}
                        </label>
                        <div className="relative">
                          <input
                            id="imap-pass"
                            type={cfgShowImapPass ? 'text' : 'password'}
                            value={cfgImapPass}
                            onChange={(e) => setCfgImapPass(e.target.value)}
                            placeholder={account?.hasImapPassword ? '変更時のみ入力' : 'パスワード / アプリパスワード'}
                            autoComplete="new-password"
                            className="glass-input w-full h-9 pl-3 pr-9 text-[13px] text-[#222222]"
                          />
                          <button
                            type="button"
                            onClick={() => setCfgShowImapPass((v) => !v)}
                            className="absolute right-2 top-1/2 -translate-y-1/2 text-[#666666] p-1 cursor-pointer"
                            aria-label="表示切替"
                          >
                            {cfgShowImapPass ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                          </button>
                        </div>
                      </div>
                    </div>
                  </div>

                  {/* SMTP */}
                  <div className="space-y-3 pt-3 border-t border-[#DCE3DF]">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <h3 className="text-[13px] font-bold text-[#222222]">送信サーバー（SMTP）</h3>
                      <button
                        type="button"
                        disabled={testingSmtp}
                        onClick={() => void handleTestSmtp()}
                        className="h-9 px-3 rounded-[3px] border border-[var(--brand)] bg-white hover:bg-[var(--brand-tint)] text-[12px] font-bold text-[var(--brand)] cursor-pointer disabled:opacity-60"
                      >
                        {testingSmtp ? 'テスト中...' : 'SMTP接続テスト'}
                      </button>
                    </div>

                    {smtpTestMsg && (
                      <div
                        role="status"
                        className={`px-3 py-2 rounded-[3px] border text-[12px] font-bold leading-relaxed ${
                          smtpTestMsg.type === 'ok'
                            ? 'border-[var(--brand)] bg-[var(--brand-tint)] text-[var(--brand)]'
                            : 'border-[#C83232] bg-white text-[#B02020]'
                        }`}
                      >
                        {smtpTestMsg.text}
                      </div>
                    )}

                    <div className="flex flex-wrap gap-4 text-[12px] text-[#222222]">
                      <label className="inline-flex items-center gap-2 cursor-pointer">
                        <input
                          type="radio"
                          name="smtp-mode"
                          checked={cfgSmtpUseSystem}
                          onChange={() => setCfgSmtpUseSystem(true)}
                          className="accent-[var(--brand)]"
                        />
                        <span>
                          システム共通SMTP{account?.systemFromEmail ? `（${account.systemFromEmail}）` : ''}
                        </span>
                      </label>
                      <label className="inline-flex items-center gap-2 cursor-pointer">
                        <input
                          type="radio"
                          name="smtp-mode"
                          checked={!cfgSmtpUseSystem}
                          onChange={() => setCfgSmtpUseSystem(false)}
                          className="accent-[var(--brand)]"
                        />
                        <span>個人用SMTPサーバー</span>
                      </label>
                    </div>

                    {!cfgSmtpUseSystem && (
                      <div className="space-y-3">
                        <div className="grid grid-cols-1 sm:grid-cols-12 gap-3">
                          <div className="sm:col-span-5 space-y-1">
                            <label htmlFor="personal-smtp-host" className="block text-[12px] font-semibold text-[#222222]">
                              SMTPホスト
                            </label>
                            <input
                              id="personal-smtp-host"
                              type="text"
                              value={cfgSmtpHost}
                              onChange={(e) => setCfgSmtpHost(e.target.value)}
                              placeholder="smtp.example.jp"
                              className="glass-input w-full h-9 px-3 text-[13px] text-[#222222]"
                            />
                          </div>
                          <div className="sm:col-span-2 space-y-1">
                            <label htmlFor="personal-smtp-port" className="block text-[12px] font-semibold text-[#222222]">
                              ポート
                            </label>
                            <input
                              id="personal-smtp-port"
                              type="number"
                              value={cfgSmtpPort}
                              onChange={(e) => {
                                const v = e.target.value;
                                setCfgSmtpPort(v);
                                if (v === '465') setCfgSmtpSecurity('tls');
                                else if (v === '587' || v === '2525') setCfgSmtpSecurity('starttls');
                              }}
                              className="glass-input w-full h-9 px-3 text-[13px] text-[#222222] tabular-nums"
                            />
                          </div>
                          <div className="sm:col-span-5 space-y-1">
                            <label htmlFor="personal-smtp-security" className="block text-[12px] font-semibold text-[#222222]">
                              暗号化方式
                            </label>
                            <select
                              id="personal-smtp-security"
                              value={cfgSmtpSecurity}
                              onChange={(e) => {
                                const mode = e.target.value as MailSecurityMode;
                                setCfgSmtpSecurity(mode);
                                if (mode === 'tls' && cfgSmtpPort === '587') setCfgSmtpPort('465');
                                if (mode === 'starttls' && cfgSmtpPort === '465') setCfgSmtpPort('587');
                              }}
                              className="glass-input w-full h-9 px-2.5 text-[13px] text-[#222222]"
                            >
                              <option value="tls">SSL / TLS (465)</option>
                              <option value="starttls">STARTTLS (587)</option>
                              <option value="none">暗号化なし</option>
                            </select>
                          </div>
                        </div>

                        <label className="inline-flex items-center gap-2 text-[12px] font-semibold text-[#222222] cursor-pointer">
                          <input
                            type="checkbox"
                            checked={cfgUseImapCredsForSmtp}
                            onChange={(e) => setCfgUseImapCredsForSmtp(e.target.checked)}
                            className="w-4 h-4 accent-[var(--brand)]"
                          />
                          <span>受信（IMAP）と同じユーザー名・パスワードを使う</span>
                        </label>

                        {!cfgUseImapCredsForSmtp && (
                          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                            <div className="space-y-1">
                              <label htmlFor="personal-smtp-user" className="block text-[12px] font-semibold text-[#222222]">
                                SMTPユーザー名
                              </label>
                              <input
                                id="personal-smtp-user"
                                type="text"
                                value={cfgSmtpUser}
                                onChange={(e) => setCfgSmtpUser(e.target.value)}
                                className="glass-input w-full h-9 px-3 text-[13px] text-[#222222]"
                              />
                            </div>
                            <div className="space-y-1">
                              <label htmlFor="personal-smtp-pass" className="block text-[12px] font-semibold text-[#222222]">
                                SMTPパスワード {account?.hasSmtpPassword ? '（設定済み）' : ''}
                              </label>
                              <input
                                id="personal-smtp-pass"
                                type="password"
                                value={cfgSmtpPass}
                                onChange={(e) => setCfgSmtpPass(e.target.value)}
                                placeholder={account?.hasSmtpPassword ? '変更時のみ入力' : 'パスワード'}
                                autoComplete="new-password"
                                className="glass-input w-full h-9 px-3 text-[13px] text-[#222222]"
                              />
                            </div>
                          </div>
                        )}
                      </div>
                    )}
                  </div>

                  {/* Signature */}
                  <div className="space-y-1.5 pt-3 border-t border-[#DCE3DF]">
                    <label htmlFor="mail-signature" className="block text-[12px] font-bold text-[#222222]">
                      署名（新規作成・返信時に自動挿入）
                    </label>
                    <textarea
                      id="mail-signature"
                      rows={3}
                      value={cfgSignature}
                      onChange={(e) => setCfgSignature(e.target.value)}
                      placeholder="署名を入力（任意）"
                      className="glass-input w-full px-3 py-2 text-[13px] text-[#222222]"
                    />
                  </div>

                  <div className="flex justify-end gap-2">
                    <button
                      type="submit"
                      disabled={savingSettings}
                      className="w-full sm:w-auto h-10 sm:h-9 px-5 rounded-[3px] bg-[var(--brand)] hover:bg-[var(--brand-dark)] text-white text-[12px] font-bold cursor-pointer disabled:opacity-60"
                    >
                      {savingSettings ? '保存中...' : '詳細設定を保存'}
                    </button>
                  </div>
                </div>
              )}
            </form>
          </div>
        </div>
      ) : (
        /* MAIN 3-PANE WORKSPACE (Responsive from md+, manual split/stacked/list modes, resizable split bars) */
        <div
          ref={workspaceRef}
          className={`flex-1 min-h-0 flex flex-col md:overflow-hidden bg-white print-reset-height ${
            layoutPrefs.layoutMode === 'stacked' ? 'md:flex-col' : 'md:flex-row'
          }`}
        >
          {/* Left Folder Rail (Desktop/Tablet collapsible full/icon-only, Mobile horizontal tabs) */}
          {!(readingFullscreen && selectedMessage) && (
            <aside
              className={`shrink-0 border-b border-[#C4D0CA] bg-[#F8FAF9] md:flex md:flex-col md:overflow-y-auto transition-[width] duration-150 no-print ${
                layoutPrefs.layoutMode === 'stacked'
                  ? 'md:border-b md:border-r-0 md:w-full'
                  : `md:border-b-0 md:border-r ${
                      layoutPrefs.sidebarCollapsed ? 'md:w-[58px]' : 'md:w-[172px] xl:w-[196px]'
                    }`
              }`}
            >
              <div
                className={`flex gap-1 p-2 overflow-x-auto snap-x no-scrollbar md:overflow-visible ${
                  layoutPrefs.layoutMode === 'stacked' ? 'md:flex-row md:items-center' : 'md:flex-col'
                }`}
              >
                {layoutPrefs.layoutMode !== 'stacked' && (
                  <button
                    type="button"
                    onClick={() =>
                      setLayoutPrefs((p) => ({ ...p, sidebarCollapsed: !p.sidebarCollapsed }))
                    }
                    title={layoutPrefs.sidebarCollapsed ? 'サイドバーを展開' : 'サイドバーを折りたたむ'}
                    aria-label={
                      layoutPrefs.sidebarCollapsed ? 'サイドバーを展開' : 'サイドバーを折りたたむ'
                    }
                    className={`hidden md:flex h-8 rounded-[3px] text-[#555555] hover:bg-[#E8ECEA] hover:text-[#111111] items-center cursor-pointer mb-0.5 ${
                      layoutPrefs.sidebarCollapsed ? 'justify-center px-0' : 'justify-between px-2.5'
                    }`}
                  >
                    {!layoutPrefs.sidebarCollapsed && (
                      <span className="text-[11px] font-bold">フォルダ</span>
                    )}
                    {layoutPrefs.sidebarCollapsed ? (
                      <PanelLeftOpen className="w-4 h-4 shrink-0" />
                    ) : (
                      <PanelLeftClose className="w-4 h-4 shrink-0" />
                    )}
                  </button>
                )}

                {FOLDER_ITEMS.map((item) => {
                  const active = folder === item.key && !activeLabel;
                  const badge = getFolderCount(item.key);
                  const dropKey = `folder:${item.key}`;
                  const isDropTarget = dropTargetKey === dropKey;
                  const canDrop =
                    item.key === 'inbox' ||
                    item.key === 'unread' ||
                    item.key === 'starred' ||
                    item.key === 'archive' ||
                    item.key === 'trash';
                  const iconOnly =
                    layoutPrefs.sidebarCollapsed && layoutPrefs.layoutMode !== 'stacked';
                  return (
                    <button
                      key={item.key}
                      type="button"
                      title={iconOnly ? `${item.label}${badge > 0 ? ` (${badge})` : ''}` : undefined}
                      onClick={() => {
                        setFolder(item.key);
                        setActiveLabel('');
                        setSelectedId(null);
                        setCheckedIds([]);
                        setReadingFullscreen(false);
                      }}
                      onDragOver={(e) => {
                        if (!canDrop || draggingIds.length === 0) return;
                        e.preventDefault();
                        e.dataTransfer.dropEffect = 'move';
                        if (dropTargetKey !== dropKey) setDropTargetKey(dropKey);
                      }}
                      onDragLeave={() => {
                        if (dropTargetKey === dropKey) setDropTargetKey(null);
                      }}
                      onDrop={(e) => {
                        if (!canDrop) return;
                        void handleDropOnFolder(e, item.key);
                      }}
                      className={`relative h-9 rounded-[3px] text-[12px] font-bold flex items-center gap-2 whitespace-nowrap cursor-pointer shrink-0 transition-colors ${
                        iconOnly ? 'md:justify-center md:px-0 px-3' : 'justify-between px-3'
                      } ${
                        isDropTarget
                          ? 'bg-[var(--brand-tint)] text-[var(--brand)] outline-2 outline-dashed outline-[var(--brand)] -outline-offset-2'
                          : active
                            ? 'bg-[var(--brand)] text-white'
                            : 'text-[#222222] hover:bg-[var(--brand-tint)]'
                      }`}
                    >
                      <span className="inline-flex items-center gap-2">
                        {getFolderIcon(item.key)}
                        <span className={iconOnly ? 'md:hidden' : ''}>{item.label}</span>
                      </span>
                      {badge > 0 && (
                        <span
                          className={`text-[11px] tabular-nums px-1.5 rounded-[3px] ${
                            iconOnly ? 'md:hidden' : ''
                          } ${active && !isDropTarget ? 'bg-white/20 text-white' : 'text-[#222222]'}`}
                        >
                          {badge}
                        </span>
                      )}
                      {badge > 0 && iconOnly && (
                        <span
                          aria-hidden="true"
                          className={`hidden md:block absolute top-1 right-1 w-2 h-2 rounded-full ${
                            active ? 'bg-white' : 'bg-[var(--brand)]'
                          }`}
                        />
                      )}
                    </button>
                  );
                })}

                {/* Label dropdown on mobile and stacked desktop bar */}
                <select
                  aria-label="ラベルで絞り込み"
                  value={activeLabel}
                  onChange={(e) => {
                    setActiveLabel(e.target.value);
                    setSelectedId(null);
                  }}
                  className={`h-9 px-2 rounded-[3px] border border-[#C4D0CA] bg-white text-[12px] font-semibold text-[#222222] shrink-0 ${
                    layoutPrefs.layoutMode === 'stacked' ? 'md:ml-auto' : 'md:hidden'
                  }`}
                >
                  <option value="">ラベル: すべて</option>
                  {allLabels.map((lbl) => (
                    <option key={lbl} value={lbl}>
                      {lbl}
                      {labelCounts[lbl] ? ` (${labelCounts[lbl]})` : ''}
                    </option>
                  ))}
                </select>
              </div>

              {!layoutPrefs.sidebarCollapsed && layoutPrefs.layoutMode !== 'stacked' && (
                <div className="hidden md:block px-2 pt-2 pb-3 border-t border-[#DCE3DF] space-y-1">
                  <div className="px-2 pb-1 text-[11px] font-bold text-[#666666] flex items-center justify-between">
                    <span className="inline-flex items-center gap-1">
                      <Tag className="w-3 h-3" />
                      ラベル
                    </span>
                    {draggingIds.length > 0 && (
                      <span className="text-[10px] font-bold text-[var(--brand)]">ドロップ可</span>
                    )}
                  </div>
                  {allLabels.map((lbl) => {
                    const active = activeLabel === lbl;
                    const cnt = labelCounts[lbl] || 0;
                    const dropKey = `label:${lbl}`;
                    const isDropTarget = dropTargetKey === dropKey;
                    return (
                      <button
                        key={lbl}
                        type="button"
                        onClick={() => {
                          setActiveLabel(active ? '' : lbl);
                          setSelectedId(null);
                        }}
                        onDragOver={(e) => {
                          if (draggingIds.length === 0) return;
                          e.preventDefault();
                          e.dataTransfer.dropEffect = 'copy';
                          if (dropTargetKey !== dropKey) setDropTargetKey(dropKey);
                        }}
                        onDragLeave={() => {
                          if (dropTargetKey === dropKey) setDropTargetKey(null);
                        }}
                        onDrop={(e) => void handleDropOnLabel(e, lbl)}
                        className={`w-full h-8 px-2.5 rounded-[3px] text-[12px] font-semibold flex items-center justify-between cursor-pointer transition-colors ${
                          isDropTarget
                            ? 'bg-[var(--brand-tint)] text-[var(--brand)] font-bold outline-2 outline-dashed outline-[var(--brand)] -outline-offset-2'
                            : active
                              ? 'bg-[var(--brand-tint)] text-[var(--brand)] font-bold'
                              : 'text-[#222222] hover:bg-[#EEF2F0]'
                        }`}
                      >
                        <span className="truncate">{lbl}</span>
                        {cnt > 0 && <span className="text-[11px] tabular-nums">{cnt}</span>}
                      </button>
                    );
                  })}
                </div>
              )}

              {!layoutPrefs.sidebarCollapsed && layoutPrefs.layoutMode !== 'stacked' && (
                <div className="hidden md:block mt-auto px-3 py-2.5 border-t border-[#DCE3DF] space-y-1.5 text-[10px] text-[#666666]">
                  <div>行を左のフォルダ・ラベルや上タブへドラッグ＆ドロップで整理できます</div>
                  {account?.lastSyncedAt && (
                    <div className="tabular-nums">最終同期: {formatMailDateTime(account.lastSyncedAt)}</div>
                  )}
                </div>
              )}
            </aside>
          )}

          {/* Center Message List Pane */}
          <section
            ref={listPaneRef}
            className={`shrink-0 md:min-h-0 flex flex-col min-w-0 bg-white ${
              readingFullscreen && selectedMessage
                ? 'hidden'
                : layoutPrefs.layoutMode === 'stacked'
                  ? selectedMessage
                    ? 'hidden md:flex md:h-[var(--mail-list-h,42%)] md:border-b border-[#C4D0CA]'
                    : 'flex flex-1 md:h-auto'
                  : layoutPrefs.layoutMode === 'list'
                    ? selectedMessage
                      ? 'hidden'
                      : 'flex flex-1'
                    : selectedMessage
                      ? 'hidden md:flex md:w-[min(var(--mail-list-w,376px),46vw)] md:border-r border-[#C4D0CA]'
                      : 'flex flex-1 md:flex-none md:w-[min(var(--mail-list-w,376px),46vw)] md:border-r border-[#C4D0CA]'
            }`}
          >
            {/* Gmail-style Main / Updates / All Tabs for Inbox */}
            {folder === 'inbox' && !activeLabel && (
              <div
                role="tablist"
                aria-label="受信トレイの分類"
                className="shrink-0 grid grid-cols-3 border-b border-[#C4D0CA] bg-[#F8FAF9]"
              >
                {(
                  [
                    {
                      key: 'primary' as const,
                      label: 'メイン',
                      hint: '人から届いたメール',
                      unread: counts.inboxPrimaryUnread,
                      total: counts.inboxPrimary,
                    },
                    {
                      key: 'updates' as const,
                      label: '新着・通知',
                      hint: '自動送信・メルマガ・通知',
                      unread: counts.inboxUpdatesUnread,
                      total: counts.inboxUpdates,
                    },
                    {
                      key: 'all' as const,
                      label: 'すべて',
                      hint: '受信トレイ全体',
                      unread: counts.inboxUnread,
                      total: counts.inbox,
                    },
                  ]
                ).map((tab, idx) => {
                  const active = inboxTab === tab.key;
                  const dropKey = `tab:${tab.key}`;
                  const isDropTarget = dropTargetKey === dropKey;
                  const canDrop = tab.key === 'primary' || tab.key === 'updates';
                  return (
                    <button
                      key={tab.key}
                      type="button"
                      role="tab"
                      aria-selected={active}
                      title={tab.hint}
                      onClick={() => {
                        setInboxTab(tab.key);
                        setSelectedId(null);
                        setCheckedIds([]);
                      }}
                      onDragOver={(e) => {
                        if (!canDrop || draggingIds.length === 0) return;
                        e.preventDefault();
                        e.dataTransfer.dropEffect = 'move';
                        if (dropTargetKey !== dropKey) setDropTargetKey(dropKey);
                      }}
                      onDragLeave={() => {
                        if (dropTargetKey === dropKey) setDropTargetKey(null);
                      }}
                      onDrop={(e) => {
                        if (!canDrop) return;
                        void handleDropOnCategoryTab(e, tab.key);
                      }}
                      className={`relative px-2 py-2.5 text-[12px] font-bold flex items-center justify-center gap-1.5 cursor-pointer transition-colors ${
                        idx > 0 ? 'border-l border-[#DCE3DF]' : ''
                      } ${
                        isDropTarget
                          ? 'bg-[var(--brand-tint)] text-[var(--brand)] outline-2 outline-dashed outline-[var(--brand)] -outline-offset-2'
                          : active
                            ? 'bg-white text-[var(--brand)] border-b-2 border-b-[var(--brand)]'
                            : 'bg-[#F8FAF9] text-[#222222] hover:bg-[#EEF2F0]'
                      }`}
                    >
                      {tab.key === 'primary' ? (
                        <User className="w-3.5 h-3.5 shrink-0" />
                      ) : tab.key === 'updates' ? (
                        <Bell className="w-3.5 h-3.5 shrink-0" />
                      ) : (
                        <Inbox className="w-3.5 h-3.5 shrink-0" />
                      )}
                      <span className="truncate">{tab.label}</span>
                      {tab.unread > 0 ? (
                        <span
                          className={`px-1.5 min-w-[18px] h-[18px] rounded-[3px] text-[10px] font-bold tabular-nums inline-flex items-center justify-center ${
                            active
                              ? 'bg-[var(--brand)] text-white'
                              : 'bg-[#DCE3DF] text-[#222222]'
                          }`}
                        >
                          {tab.unread}
                        </span>
                      ) : tab.total > 0 ? (
                        <span className="hidden sm:inline text-[10px] font-semibold text-[#666666] tabular-nums">
                          {tab.total}
                        </span>
                      ) : null}
                    </button>
                  );
                })}
              </div>
            )}

            {/* Compact List Filter Row */}
            <div className="shrink-0 px-2.5 py-1.5 border-b border-[#E5EAE7] bg-[#FAFBFB] space-y-1.5">
              <div className="flex items-center justify-between gap-1.5">
                <label className="inline-flex items-center gap-1.5 text-[11px] font-semibold text-[#444444] cursor-pointer">
                  <input
                    type="checkbox"
                    checked={allChecked}
                    onChange={(e) =>
                      setCheckedIds(e.target.checked ? messages.map((m) => m.id) : [])
                    }
                    className="w-3.5 h-3.5 accent-[var(--brand)]"
                  />
                  <span className="tabular-nums text-[#666666]">{messages.length}件</span>
                </label>
                <div className="flex items-center gap-1.5 sm:gap-1">
                  {folder === 'inbox' && !activeLabel && (
                    <button
                      type="button"
                      disabled={reclassifying}
                      onClick={() => void handleReclassifyInbox()}
                      className="h-8 sm:h-6 px-2.5 sm:px-2 rounded-full border border-[#DCE3DF] bg-white hover:bg-[#E9EFEA] text-[11px] font-semibold text-[#333333] cursor-pointer disabled:opacity-60 transition-colors whitespace-nowrap"
                      title="人が送ったメールだけ「メイン」、自動送信・通知は「新着・通知」へ再分類します"
                    >
                      {reclassifying ? '振分中...' : '自動振分'}
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={() => setFilterUnread((v) => !v)}
                    className={`h-8 sm:h-6 px-2.5 sm:px-2 rounded-full border text-[11px] font-semibold cursor-pointer transition-colors whitespace-nowrap ${
                      filterUnread
                        ? 'border-[var(--brand)] bg-[var(--brand-tint)] text-[var(--brand)]'
                        : 'border-[#DCE3DF] bg-white hover:bg-[#E9EFEA] text-[#333333]'
                    }`}
                  >
                    未読
                  </button>
                  <button
                    type="button"
                    onClick={() => setFilterAttachment((v) => !v)}
                    title="添付ファイルありのみ表示"
                    aria-label="添付ファイルありのみ表示"
                    className={`h-8 sm:h-6 px-2.5 sm:px-2 rounded-full border text-[11px] font-semibold inline-flex items-center gap-1 cursor-pointer transition-colors whitespace-nowrap ${
                      filterAttachment
                        ? 'border-[var(--brand)] bg-[var(--brand-tint)] text-[var(--brand)]'
                        : 'border-[#DCE3DF] bg-white hover:bg-[#E9EFEA] text-[#333333]'
                    }`}
                  >
                    <Paperclip className="w-3 h-3" />
                    <span className="hidden sm:inline">添付</span>
                  </button>
                </div>
              </div>

              {checkedIds.length > 0 && (
                <div className="p-1.5 rounded-[3px] border border-[var(--brand)] bg-[var(--brand-tint-soft)] flex flex-wrap items-center gap-1">
                  <span className="text-[11px] font-bold text-[var(--brand)] px-1 tabular-nums">
                    {checkedIds.length}件
                  </span>
                  <button
                    type="button"
                    onClick={() => void handleBulkAction('mark_read')}
                    className="h-7 px-2 rounded-[3px] border border-[#9FB0A8] bg-white text-[11px] font-bold text-[#222222] inline-flex items-center gap-1 cursor-pointer"
                  >
                    <CheckCheck className="w-3 h-3" />
                    既読
                  </button>
                  {folder === 'inbox' && (
                    <button
                      type="button"
                      onClick={() =>
                        void handleMoveCategory(
                          checkedIds,
                          inboxTab === 'updates' ? 'primary' : 'updates'
                        )
                      }
                      className="h-7 px-2 rounded-[3px] border border-[#9FB0A8] bg-white text-[11px] font-bold text-[#222222] cursor-pointer"
                    >
                      {inboxTab === 'updates' ? 'メインへ' : '新着へ'}
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={() => void handleBulkAction('star')}
                    className="h-7 px-2 rounded-[3px] border border-[#9FB0A8] bg-white text-[11px] font-bold text-[#222222] cursor-pointer"
                  >
                    スター
                  </button>
                  <button
                    type="button"
                    onClick={() => void handleBulkAction('move', { folder: 'archive' })}
                    className="h-7 px-2 rounded-[3px] border border-[#9FB0A8] bg-white text-[11px] font-bold text-[#222222] cursor-pointer"
                  >
                    保管
                  </button>
                  {folder === 'trash' ? (
                    <button
                      type="button"
                      onClick={() => setDeleteTarget('bulk')}
                      className="h-7 px-2 rounded-[3px] border border-[#C83232] bg-white text-[11px] font-bold text-[#B02020] cursor-pointer"
                    >
                      完全削除
                    </button>
                  ) : (
                    <button
                      type="button"
                      onClick={() => void handleBulkAction('move', { folder: 'trash' })}
                      className="h-7 px-2 rounded-[3px] border border-[#C83232] bg-white text-[11px] font-bold text-[#B02020] cursor-pointer"
                    >
                      削除
                    </button>
                  )}
                </div>
              )}
            </div>

            <div className="flex-1 min-h-0 overflow-y-auto divide-y divide-[#DCE3DF] pb-20 lg:pb-0">
              {loading ? (
                <TopLoadingTrigger />
              ) : messages.length === 0 ? (
                <div className="p-8 text-center space-y-2.5">
                  <Mail className="w-7 h-7 mx-auto text-[#8B9793]" />
                  <p className="text-[13px] font-bold text-[#222222]">
                    {folder === 'inbox' && !activeLabel && inboxTab === 'primary'
                      ? 'メインのメールはありません'
                      : folder === 'inbox' && !activeLabel && inboxTab === 'updates'
                        ? '新着・通知メールはありません'
                        : 'メールはありません'}
                  </p>
                  <p className="text-[12px] text-[#666666]">
                    {folder === 'inbox' && !activeLabel && inboxTab === 'primary'
                      ? '自動送信やメルマガは「新着・通知」タブに振り分けられています。'
                      : folder === 'inbox'
                        ? '「受信同期」または「新規作成」をご利用ください。'
                        : '条件に一致するメールはありません。'}
                  </p>
                  {folder === 'inbox' && !activeLabel && inboxTab === 'primary' && counts.inboxUpdates > 0 && (
                    <button
                      type="button"
                      onClick={() => setInboxTab('updates')}
                      className="h-8 px-3 rounded-[3px] border border-[var(--brand)] bg-white text-[12px] font-bold text-[var(--brand)] cursor-pointer"
                    >
                      新着・通知を見る（{counts.inboxUpdates}件）
                    </button>
                  )}
                </div>
              ) : (
                messages.map((msg) => {
                  const isSelected = msg.id === selectedId;
                  const isChecked = checkedIds.includes(msg.id);
                  const isBeingDragged = draggingIds.includes(msg.id);
                  const displayParty =
                    folder === 'sent' || folder === 'drafts'
                      ? msg.toEmails.join(', ') || '(宛先未設定)'
                      : msg.fromName || msg.fromEmail || '(差出人不明)';
                  const avatarSeed =
                    folder === 'sent' || folder === 'drafts'
                      ? msg.toEmails[0] || displayParty
                      : msg.fromEmail || displayParty;
                  return (
                    <div
                      key={msg.id}
                      draggable
                      onDragStart={(e) => startMessageDrag(e, msg)}
                      onDragEnd={endMessageDrag}
                      onClick={() => void handleSelectMessage(msg)}
                      role="button"
                      tabIndex={0}
                      onKeyDown={(e) => {
                        if (e.key === 'Enter' || e.key === ' ') {
                          e.preventDefault();
                          void handleSelectMessage(msg);
                        }
                      }}
                      className={`group relative px-2.5 sm:px-3 cursor-pointer transition-colors flex gap-2 border-l-[3px] ${
                        layoutPrefs.listDensity === 'compact'
                          ? 'py-1.5'
                          : layoutPrefs.listDensity === 'comfortable'
                            ? 'py-3.5'
                            : 'py-2.5'
                      } ${
                        isBeingDragged
                          ? 'opacity-45 bg-[#EEF2F0] border-l-[var(--brand)]'
                          : isSelected
                            ? 'bg-[var(--brand-tint)] border-l-[var(--brand)]'
                            : !msg.isRead
                              ? 'bg-[#F4F8F6] hover:bg-[#ECF3EF] border-l-[var(--brand)]'
                              : 'bg-white hover:bg-[#F8FAF9] border-l-transparent'
                      }`}
                    >
                      <div className="flex flex-col items-center gap-1.5 pt-0.5 shrink-0">
                        <input
                          type="checkbox"
                          checked={isChecked}
                          aria-label={`${msg.subject}を選択`}
                          onClick={(e) => e.stopPropagation()}
                          onChange={(e) => {
                            setCheckedIds((prev) =>
                              e.target.checked
                                ? [...prev, msg.id]
                                : prev.filter((id) => id !== msg.id)
                            );
                          }}
                          className="w-4 h-4 sm:w-3.5 sm:h-3.5 accent-[var(--brand)] cursor-pointer"
                        />
                        {layoutPrefs.listDensity !== 'compact' && (
                          <GripVertical
                            className="hidden sm:block w-3.5 h-3.5 text-[#C4D0CA] group-hover:text-[#666666] cursor-grab"
                            aria-hidden="true"
                          />
                        )}
                      </div>

                      <SenderAvatar
                        name={folder === 'sent' || folder === 'drafts' ? displayParty : msg.fromName}
                        email={
                          folder === 'sent' || folder === 'drafts'
                            ? msg.toEmails[0] || ''
                            : msg.fromEmail
                        }
                        seed={avatarSeed}
                        securityMeta={folder === 'sent' || folder === 'drafts' ? null : msg.securityMeta}
                        size={layoutPrefs.listDensity === 'compact' ? 'sm' : 'md'}
                      />

                      <div className="min-w-0 flex-1">
                        <div className="flex items-center justify-between gap-2">
                          <span
                            className={`text-[12px] truncate inline-flex items-center gap-1 min-w-0 ${
                              !msg.isRead ? 'font-bold text-[#111111]' : 'font-normal text-[#555555]'
                            }`}
                          >
                            <span className="truncate">{displayParty}</span>
                            {msg.securityMeta?.bimi?.verified && (
                              <BadgeCheck
                                className="w-3.5 h-3.5 text-[#1A73E8] shrink-0"
                                aria-label="BIMI認証済み"
                              />
                            )}
                            {(msg.securityMeta?.smime?.signed || msg.securityMeta?.smime?.encrypted) && (
                              <ShieldCheck
                                className="w-3.5 h-3.5 text-[#0F7B4D] shrink-0"
                                aria-label="S/MIME対応"
                              />
                            )}
                          </span>
                          <div className="flex items-center gap-1 shrink-0 group-hover:opacity-0 sm:group-hover:opacity-0 transition-opacity">
                            {msg.attachments.length > 0 && (
                              <Paperclip className="w-3 h-3 text-[#666666]" aria-label="添付ファイルあり" />
                            )}
                            <span
                              className={`text-[11px] tabular-nums ${
                                !msg.isRead ? 'font-bold text-[#222222]' : 'text-[#666666]'
                              }`}
                            >
                              {formatMailDate(msg.sentAt)}
                            </span>
                            <button
                              type="button"
                              onClick={(e) => {
                                e.stopPropagation();
                                void handleToggleStar(msg);
                              }}
                              aria-label={msg.isStarred ? 'スター解除' : 'スターを付ける'}
                              className="p-0.5 cursor-pointer"
                            >
                              <Star
                                className={`w-3.5 h-3.5 ${
                                  msg.isStarred
                                    ? 'fill-[#D97706] text-[#D97706]'
                                    : 'text-[#9FB0A8]'
                                }`}
                              />
                            </button>
                          </div>
                        </div>
                        <div
                          className={`mt-0.5 text-[14px] leading-[1.35] truncate ${
                            !msg.isRead
                              ? 'font-bold text-[#111111]'
                              : 'font-semibold text-[#222222]'
                          }`}
                        >
                          {msg.subject}
                        </div>
                        {layoutPrefs.listDensity !== 'compact' && (
                          <div className="mt-0.5 text-[12px] text-[#666666] line-clamp-1">
                            {msg.snippet}
                          </div>
                        )}
                        <div className={`${layoutPrefs.listDensity === 'compact' ? 'mt-0.5' : 'mt-1'} flex flex-wrap items-center gap-1`}>
                          {folder === 'inbox' && inboxTab === 'all' && (
                            <span
                              className={`px-1.5 py-0.5 rounded-[3px] border text-[10px] font-bold ${
                                msg.inboxCategory === 'primary'
                                  ? 'border-[var(--brand)] bg-[var(--brand-tint-soft)] text-[var(--brand)]'
                                  : 'border-[#C4D0CA] bg-[#F5F6F6] text-[#666666]'
                              }`}
                            >
                              {msg.inboxCategory === 'primary' ? 'メイン' : '新着'}
                            </span>
                          )}
                          {msg.bodyHtml && (
                            <span className="px-1.5 py-0.5 rounded-[3px] border border-[#DCE3DF] bg-[#F8FAF9] text-[10px] font-semibold text-[#555555]">
                              HTML
                            </span>
                          )}
                          {msg.labels.map((lbl) => (
                            <span
                              key={lbl}
                              className="px-1.5 py-0.5 rounded-[3px] border border-[#C4D0CA] bg-[#F8FAF9] text-[10px] font-semibold text-[#222222]"
                            >
                              {lbl}
                            </span>
                          ))}
                        </div>
                      </div>

                      {/* Desktop Hover Quick Actions */}
                      <div
                        className="hidden sm:flex opacity-0 group-hover:opacity-100 focus-within:opacity-100 transition-opacity absolute right-2 top-2 items-center gap-0.5 bg-white/95 border border-[#C4D0CA] rounded-[3px] p-0.5 shadow-sm"
                        onClick={(e) => e.stopPropagation()}
                      >
                        <button
                          type="button"
                          onClick={() => void handleToggleStar(msg)}
                          title={msg.isStarred ? 'スター解除' : 'スター'}
                          aria-label={msg.isStarred ? 'スター解除' : 'スター'}
                          className="h-7 w-7 rounded-[2px] hover:bg-[#F5F6F6] inline-flex items-center justify-center cursor-pointer"
                        >
                          <Star
                            className={`w-3.5 h-3.5 ${
                              msg.isStarred ? 'fill-[#D97706] text-[#D97706]' : 'text-[#222222]'
                            }`}
                          />
                        </button>
                        {folder === 'inbox' && (
                          <button
                            type="button"
                            onClick={() =>
                              void handleMoveCategory(
                                [msg.id],
                                msg.inboxCategory === 'primary' ? 'updates' : 'primary'
                              )
                            }
                            title={
                              msg.inboxCategory === 'primary'
                                ? '新着・通知へ移動'
                                : 'メインへ移動'
                            }
                            aria-label={
                              msg.inboxCategory === 'primary'
                                ? '新着・通知へ移動'
                                : 'メインへ移動'
                            }
                            className="h-7 px-1.5 rounded-[2px] hover:bg-[#F5F6F6] text-[10px] font-bold text-[#222222] cursor-pointer whitespace-nowrap"
                          >
                            {msg.inboxCategory === 'primary' ? '新着' : 'メイン'}
                          </button>
                        )}
                        <button
                          type="button"
                          onClick={() => void handleToggleRead(msg)}
                          title={msg.isRead ? '未読にする' : '既読にする'}
                          aria-label={msg.isRead ? '未読にする' : '既読にする'}
                          className="h-7 w-7 rounded-[2px] hover:bg-[#F5F6F6] inline-flex items-center justify-center text-[#222222] cursor-pointer"
                        >
                          {msg.isRead ? (
                            <Mail className="w-3.5 h-3.5" />
                          ) : (
                            <MailOpen className="w-3.5 h-3.5" />
                          )}
                        </button>
                        {msg.folder !== 'archive' && msg.folder !== 'trash' && (
                          <button
                            type="button"
                            onClick={() => void handleMoveFolder(msg, 'archive')}
                            title="アーカイブ"
                            aria-label="アーカイブ"
                            className="h-7 w-7 rounded-[2px] hover:bg-[#F5F6F6] inline-flex items-center justify-center text-[#222222] cursor-pointer"
                          >
                            <Archive className="w-3.5 h-3.5" />
                          </button>
                        )}
                        {msg.folder !== 'trash' && (
                          <button
                            type="button"
                            onClick={() => void handleMoveFolder(msg, 'trash')}
                            title="ゴミ箱へ"
                            aria-label="ゴミ箱へ"
                            className="h-7 w-7 rounded-[2px] hover:bg-[#FDF2F2] hover:text-[#B02020] inline-flex items-center justify-center text-[#222222] cursor-pointer"
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                          </button>
                        )}
                      </div>
                    </div>
                  );
                })
              )}

              {/* Bottom-of-list history loaders: load more stored / load ALL past emails from IMAP */}
              {!loading && (hasMoreLocal || (folder === 'inbox' && account?.imapConfigured)) && (
                <div className="p-2.5 border-t border-[#E5EAE7] bg-[#FAFBFB] flex flex-col gap-1.5 pb-20 md:pb-3">
                  {hasMoreLocal && (
                    <div className="flex items-center gap-1.5">
                      <button
                        type="button"
                        disabled={loadingMoreLocal}
                        onClick={() => void handleLoadMoreLocal()}
                        className="flex-1 h-8 px-2.5 rounded-[3px] border border-[#C4D0CA] bg-white hover:bg-[#EEF2F0] text-[11px] font-bold text-[#222222] cursor-pointer disabled:opacity-50"
                      >
                        {loadingMoreLocal
                          ? '読み込み中...'
                          : `さらに読み込む（残り ${Math.max(0, totalMatched - messages.length)}件）`}
                      </button>
                      <button
                        type="button"
                        disabled={loadingMoreLocal}
                        onClick={() => void handleLoadAllLocal()}
                        className="h-8 px-2.5 rounded-[3px] border border-[var(--brand)] bg-white hover:bg-[var(--brand-tint)] text-[11px] font-bold text-[var(--brand)] cursor-pointer whitespace-nowrap disabled:opacity-50"
                      >
                        すべて表示
                      </button>
                    </div>
                  )}

                  {folder === 'inbox' && account?.imapConfigured && (
                    <div className="flex flex-col gap-1">
                      {syncAllProgress ? (
                        <div className="flex items-center justify-between gap-2 px-2 py-1.5 rounded-[3px] border border-[var(--brand)] bg-[var(--brand-tint-soft)] text-[11px] text-[var(--brand)] font-semibold">
                          <span className="inline-flex items-center gap-1.5 min-w-0 truncate tabular-nums">
                            <RefreshCw className="w-3 h-3 animate-spin shrink-0" />
                            取得中: {syncAllProgress.fetched}
                            {syncAllProgress.total > 0 ? ` / ${syncAllProgress.total}通` : '通'}
                          </span>
                          <button
                            type="button"
                            onClick={handleStopSyncAll}
                            className="px-2 py-0.5 rounded-[3px] bg-white border border-[var(--brand)] text-[10.5px] font-bold cursor-pointer shrink-0"
                          >
                            停止
                          </button>
                        </div>
                      ) : hasMoreOlderServer ? (
                        <div className="flex items-center gap-1.5">
                          <button
                            type="button"
                            disabled={loadingOlder || syncing}
                            onClick={() => void handleSyncOlderBatch()}
                            className="flex-1 h-8 px-2.5 rounded-[3px] border border-[#C4D0CA] bg-white hover:bg-[#EEF2F0] text-[11px] font-bold text-[#222222] inline-flex items-center justify-center gap-1 cursor-pointer disabled:opacity-50"
                          >
                            <History className="w-3.5 h-3.5 shrink-0" />
                            <span>{loadingOlder ? '読込中...' : '過去のメールを読込'}</span>
                          </button>
                          <button
                            type="button"
                            disabled={loadingOlder || syncing}
                            onClick={() => void handleSyncAllHistory()}
                            title="サーバー上の過去メールを最後まで一括で読み込みます"
                            className="h-8 px-2.5 rounded-[3px] border border-[var(--brand)] bg-white hover:bg-[var(--brand-tint)] text-[11px] font-bold text-[var(--brand)] cursor-pointer whitespace-nowrap disabled:opacity-50"
                          >
                            全件読込
                          </button>
                        </div>
                      ) : (
                        <div className="text-center text-[10.5px] text-[#666666] py-0.5 tabular-nums">
                          過去のメールをすべて読み込み済み（{messages.length}件表示）
                        </div>
                      )}
                    </div>
                  )}
                </div>
              )}
            </div>
          </section>

          {/* Manual Vertical Drag Resizer (Split Mode md+) */}
          {layoutPrefs.layoutMode === 'split' && !(readingFullscreen && selectedMessage) && (
            <div
              role="separator"
              aria-orientation="vertical"
              aria-label="メール一覧の幅を調整"
              title="左右にドラッグして一覧と本文の幅を調整"
              onPointerDown={handleStartListResize}
              className="hidden md:flex w-[8px] -ml-[4px] -mr-[4px] z-10 shrink-0 cursor-col-resize items-center justify-center group hover:bg-[var(--brand)]/20 active:bg-[var(--brand)]/35 transition-colors no-print"
            >
              <div className="w-[2px] h-12 rounded-full bg-[#C4D0CA] group-hover:bg-[var(--brand)] transition-colors" />
            </div>
          )}

          {/* Manual Horizontal Drag Resizer (Stacked Mode md+) */}
          {layoutPrefs.layoutMode === 'stacked' &&
            selectedMessage &&
            !(readingFullscreen && selectedMessage) && (
              <div
                role="separator"
                aria-orientation="horizontal"
                aria-label="メール一覧の高さを調整"
                title="上下にドラッグして一覧と本文の高さを調整"
                onPointerDown={handleStartStackedResize}
                className="hidden md:flex h-[8px] -mt-[4px] -mb-[4px] z-10 shrink-0 cursor-row-resize items-center justify-center group hover:bg-[var(--brand)]/20 active:bg-[var(--brand)]/35 transition-colors"
              >
                <div className="h-[2px] w-14 rounded-full bg-[#C4D0CA] group-hover:bg-[var(--brand)] transition-colors" />
              </div>
            )}

          {/* Right Reading Pane (expands to full-viewport overlay on ALL screens when 拡大表示 is active) */}
          <section
            className={
              readingFullscreen && selectedMessage
                ? 'flex-1 min-w-0 md:min-h-0 flex flex-col bg-white md:overflow-hidden print-reset-height'
                : `flex-1 min-w-0 md:min-h-0 flex flex-col bg-white md:overflow-hidden print-reset-height ${
                    layoutPrefs.layoutMode === 'list'
                      ? selectedMessage
                        ? 'flex'
                        : 'hidden'
                      : selectedMessage
                        ? 'flex'
                        : 'hidden md:flex'
                  }`
            }
          >
            {!selectedMessage ? (
              <div className="flex-1 flex flex-col items-center justify-center p-8 text-center text-[13px] text-[#666666] space-y-2 no-print">
                <Mail className="w-8 h-8 text-[#9FB0A8]" />
                <div>一覧からメールを選択すると内容が表示されます。</div>
                <div className="text-[11px] text-[#666666]">
                  ショートカット: c 新規 / r 返信 / s スター / a アーカイブ / j・k 移動 / / 検索
                </div>
              </div>
            ) : (
              <div className="flex-1 min-h-0 flex flex-col overflow-hidden print-reset-height">
                {/* Ultra-Slim Single-Row Icon-Only Action Bar (40px — zero wrapping!) */}
                <div className="shrink-0 h-10 px-2 sm:px-3 border-b border-[#E5EAE7] bg-[#FAFBFB] flex items-center gap-0.5 overflow-x-auto no-scrollbar no-print">
                  <button
                    type="button"
                    onClick={() => {
                      if (readingFullscreen) {
                        setReadingFullscreen(false);
                      } else {
                        setSelectedId(null);
                      }
                    }}
                    aria-label={readingFullscreen ? '通常表示へ戻る' : '一覧へ戻る'}
                    title={readingFullscreen ? '通常表示へ戻る（Esc）' : '一覧へ戻る'}
                    className={`h-8 w-8 rounded-full hover:bg-[#E9EFEA] text-[#333333] hover:text-[#111111] items-center justify-center cursor-pointer shrink-0 transition-colors ${
                      layoutPrefs.layoutMode === 'list' || readingFullscreen
                        ? 'inline-flex'
                        : 'inline-flex md:hidden'
                    }`}
                  >
                    <ArrowLeft className="w-4 h-4" />
                  </button>

                  {selectedMessage.folder === 'drafts' ? (
                    <button
                      type="button"
                      onClick={() => openComposeFromDraft(selectedMessage)}
                      title="下書きの編集を続ける"
                      className="h-7 px-2.5 rounded-full bg-[var(--brand)] hover:bg-[var(--brand-dark)] text-white text-[11px] font-bold inline-flex items-center gap-1 cursor-pointer shrink-0"
                    >
                      <PenSquare className="w-3.5 h-3.5" />
                      <span>編集</span>
                    </button>
                  ) : (
                    <>
                      <button
                        type="button"
                        onClick={() => openComposeReply(selectedMessage, false)}
                        aria-label="返信"
                        title="返信（r）"
                        className="h-8 w-8 rounded-full hover:bg-[#E9EFEA] text-[#333333] hover:text-[var(--brand)] inline-flex items-center justify-center cursor-pointer shrink-0 transition-colors"
                      >
                        <Reply className="w-4 h-4" />
                      </button>
                      <button
                        type="button"
                        onClick={() => openComposeReply(selectedMessage, true)}
                        aria-label="全員に返信"
                        title="全員に返信"
                        className="h-8 w-8 rounded-full hover:bg-[#E9EFEA] text-[#333333] hover:text-[var(--brand)] inline-flex items-center justify-center cursor-pointer shrink-0 transition-colors"
                      >
                        <ReplyAll className="w-4 h-4" />
                      </button>
                      <button
                        type="button"
                        onClick={() => openComposeForward(selectedMessage)}
                        aria-label="転送"
                        title="転送"
                        className="h-8 w-8 rounded-full hover:bg-[#E9EFEA] text-[#333333] hover:text-[var(--brand)] inline-flex items-center justify-center cursor-pointer shrink-0 transition-colors"
                      >
                        <Forward className="w-4 h-4" />
                      </button>
                    </>
                  )}

                  <span className="w-px h-4 bg-[#DCE3DF] mx-1 shrink-0" aria-hidden="true" />

                  {selectedMessage.folder !== 'archive' && selectedMessage.folder !== 'trash' && (
                    <button
                      type="button"
                      onClick={() => void handleMoveFolder(selectedMessage, 'archive')}
                      aria-label="アーカイブ"
                      title="アーカイブ（a）"
                      className="h-8 w-8 rounded-full hover:bg-[#E9EFEA] text-[#333333] hover:text-[#111111] inline-flex items-center justify-center cursor-pointer shrink-0 transition-colors"
                    >
                      <Archive className="w-4 h-4" />
                    </button>
                  )}
                  {selectedMessage.folder === 'trash' ? (
                    <>
                      <button
                        type="button"
                        onClick={() => void handleMoveFolder(selectedMessage, 'inbox')}
                        aria-label="受信トレイへ戻す"
                        title="受信トレイへ戻す"
                        className="h-8 w-8 rounded-full hover:bg-[#E9EFEA] text-[#333333] hover:text-[#111111] inline-flex items-center justify-center cursor-pointer shrink-0 transition-colors"
                      >
                        <Undo2 className="w-4 h-4" />
                      </button>
                      <button
                        type="button"
                        onClick={() => setDeleteTarget(selectedMessage)}
                        aria-label="完全削除"
                        title="完全に削除"
                        className="h-8 w-8 rounded-full hover:bg-[#FDF2F2] text-[#B02020] inline-flex items-center justify-center cursor-pointer shrink-0 transition-colors"
                      >
                        <Trash2 className="w-4 h-4" />
                      </button>
                    </>
                  ) : (
                    <button
                      type="button"
                      onClick={() => void handleMoveFolder(selectedMessage, 'trash')}
                      aria-label="ゴミ箱へ移動"
                      title="ゴミ箱へ移動"
                      className="h-8 w-8 rounded-full hover:bg-[#FDF2F2] text-[#333333] hover:text-[#B02020] inline-flex items-center justify-center cursor-pointer shrink-0 transition-colors"
                    >
                      <Trash2 className="w-4 h-4" />
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={() => void handleToggleRead(selectedMessage)}
                    aria-label={selectedMessage.isRead ? '未読にする' : '既読にする'}
                    title={selectedMessage.isRead ? '未読にする' : '既読にする'}
                    className="h-8 w-8 rounded-full hover:bg-[#E9EFEA] text-[#333333] hover:text-[#111111] inline-flex items-center justify-center cursor-pointer shrink-0 transition-colors"
                  >
                    {selectedMessage.isRead ? (
                      <Mail className="w-4 h-4" />
                    ) : (
                      <MailOpen className="w-4 h-4" />
                    )}
                  </button>
                  <button
                    type="button"
                    onClick={() => void handleToggleStar(selectedMessage)}
                    aria-label={selectedMessage.isStarred ? 'スター解除' : 'スターを付ける'}
                    title={selectedMessage.isStarred ? 'スター解除（s）' : 'スターを付ける（s）'}
                    className="h-8 w-8 rounded-full hover:bg-[#E9EFEA] inline-flex items-center justify-center cursor-pointer shrink-0 transition-colors"
                  >
                    <Star
                      className={`w-4 h-4 ${
                        selectedMessage.isStarred
                          ? 'fill-[#D97706] text-[#D97706]'
                          : 'text-[#666666]'
                      }`}
                    />
                  </button>
                  <button
                    type="button"
                    onClick={() => setShowLabelEditor((v) => !v)}
                    aria-label="ラベル編集"
                    title="ラベルを編集"
                    className={`h-8 w-8 rounded-full inline-flex items-center justify-center cursor-pointer shrink-0 transition-colors ${
                      showLabelEditor
                        ? 'bg-[var(--brand-tint)] text-[var(--brand)]'
                        : 'hover:bg-[#E9EFEA] text-[#333333] hover:text-[#111111]'
                    }`}
                  >
                    <Tag className="w-4 h-4" />
                  </button>
                  <button
                    type="button"
                    onClick={() => handleAddToCalendar(selectedMessage)}
                    aria-label="カレンダーに予定追加"
                    title="このメールから予定を作成"
                    className="h-8 w-8 rounded-full hover:bg-[#E9EFEA] text-[#333333] hover:text-[#111111] inline-flex items-center justify-center cursor-pointer shrink-0 transition-colors"
                  >
                    <CalendarPlus className="w-4 h-4" />
                  </button>

                  {/* Right Group: HTML/Image icons + Compact Zoom + Expand + Prev/Next */}
                  <div className="flex items-center gap-0.5 ml-auto shrink-0 pl-2">
                    {selectedMessage.bodyHtml && (
                      <>
                        <button
                          type="button"
                          onClick={() =>
                            setViewHtmlMode((m) => (m === 'html' ? 'text' : 'html'))
                          }
                          aria-label={viewHtmlMode === 'html' ? 'テキスト表示に切替' : 'HTML表示に切替'}
                          title={
                            viewHtmlMode === 'html'
                              ? 'HTML表示中（クリックでテキスト表示）'
                              : 'テキスト表示中（クリックでHTML表示）'
                          }
                          className={`h-7 w-7 rounded-full inline-flex items-center justify-center cursor-pointer transition-colors ${
                            viewHtmlMode === 'html'
                              ? 'bg-[var(--brand-tint)] text-[var(--brand)]'
                              : 'hover:bg-[#E9EFEA] text-[#555555]'
                          }`}
                        >
                          <Code2 className="w-3.5 h-3.5" />
                        </button>
                        {viewHtmlMode === 'html' && (
                          <button
                            type="button"
                            onClick={() => setAllowExternalImages((v) => !v)}
                            aria-label={allowExternalImages ? '外部画像を隠す' : '外部画像を表示'}
                            title={allowExternalImages ? '外部画像を隠す' : '外部画像を表示'}
                            className="h-7 w-7 rounded-full hover:bg-[#E9EFEA] text-[#555555] hover:text-[#111111] inline-flex items-center justify-center cursor-pointer transition-colors"
                          >
                            {allowExternalImages ? (
                              <ImageIcon className="w-3.5 h-3.5 text-[var(--brand)]" />
                            ) : (
                              <ImageOff className="w-3.5 h-3.5" />
                            )}
                          </button>
                        )}
                        <span className="w-px h-4 bg-[#DCE3DF] mx-0.5 shrink-0" aria-hidden="true" />
                      </>
                    )}

                    <div
                      className="inline-flex items-center rounded-full bg-white border border-[#DCE3DF] h-7 px-0.5"
                      role="group"
                      aria-label="本文の文字サイズ・拡大率"
                    >
                      <button
                        type="button"
                        onClick={() => adjustReadZoom(-1)}
                        disabled={layoutPrefs.readZoom <= 80}
                        aria-label="縮小"
                        title="縮小"
                        className="h-6 w-6 rounded-full inline-flex items-center justify-center text-[#333333] hover:bg-[#EEF2F0] disabled:opacity-35 cursor-pointer"
                      >
                        <ZoomOut className="w-3 h-3" />
                      </button>
                      <button
                        type="button"
                        onClick={() => adjustReadZoom(0)}
                        title="100%にリセット"
                        className="px-1 text-[10.5px] font-bold tabular-nums text-[#333333] hover:text-[var(--brand)] cursor-pointer"
                      >
                        {layoutPrefs.readZoom}%
                      </button>
                      <button
                        type="button"
                        onClick={() => adjustReadZoom(1)}
                        disabled={layoutPrefs.readZoom >= 250}
                        aria-label="拡大"
                        title="拡大（最大250%）"
                        className="h-6 w-6 rounded-full inline-flex items-center justify-center text-[#333333] hover:bg-[#EEF2F0] disabled:opacity-35 cursor-pointer"
                      >
                        <ZoomIn className="w-3 h-3" />
                      </button>
                    </div>

                    <button
                      type="button"
                      onClick={handlePrintSelectedMessage}
                      aria-label="このメールを印刷"
                      title="このメールを印刷"
                      className="h-8 w-8 rounded-full hover:bg-[#E9EFEA] text-[#333333] hover:text-[#111111] inline-flex items-center justify-center cursor-pointer transition-colors"
                    >
                      <Printer className="w-4 h-4" />
                    </button>

                    <button
                      type="button"
                      onClick={() => setReadingFullscreen((v) => !v)}
                      aria-label={readingFullscreen ? '元の表示に戻す' : '画面いっぱいに拡大表示'}
                      title={readingFullscreen ? '元の表示に戻す（Esc）' : '画面いっぱいに拡大表示'}
                      className={`h-8 w-8 rounded-full inline-flex items-center justify-center cursor-pointer transition-colors ${
                        readingFullscreen
                          ? 'bg-[var(--brand)] text-white'
                          : 'hover:bg-[#E9EFEA] text-[#333333] hover:text-[#111111]'
                      }`}
                    >
                      {readingFullscreen ? (
                        <Minimize2 className="w-4 h-4" />
                      ) : (
                        <Maximize2 className="w-4 h-4" />
                      )}
                    </button>

                    {messages.length > 1 && selectedMessageIndex >= 0 && (
                      <>
                        <span className="w-px h-4 bg-[#DCE3DF] mx-0.5 shrink-0" aria-hidden="true" />
                        <button
                          type="button"
                          disabled={selectedMessageIndex <= 0}
                          onClick={() => {
                            const prevMsg = messages[selectedMessageIndex - 1];
                            if (prevMsg) void handleSelectMessage(prevMsg);
                          }}
                          aria-label="前のメール"
                          title="前のメール（k）"
                          className="h-7 w-7 rounded-full inline-flex items-center justify-center text-[#333333] hover:bg-[#E9EFEA] disabled:opacity-30 cursor-pointer"
                        >
                          <ChevronLeft className="w-4 h-4" />
                        </button>
                        <button
                          type="button"
                          disabled={selectedMessageIndex >= messages.length - 1}
                          onClick={() => {
                            const nextMsg = messages[selectedMessageIndex + 1];
                            if (nextMsg) void handleSelectMessage(nextMsg);
                          }}
                          aria-label="次のメール"
                          title="次のメール（j）"
                          className="h-7 w-7 rounded-full inline-flex items-center justify-center text-[#333333] hover:bg-[#E9EFEA] disabled:opacity-30 cursor-pointer"
                        >
                          <ChevronRight className="w-4 h-4" />
                        </button>
                      </>
                    )}
                  </div>
                </div>

                {/* Compact Airy Email Subject + Sender Header (hidden in print; replaced by print sheet below) */}
                <div className="shrink-0 px-3.5 sm:px-5 py-2.5 border-b border-[#E7ECE9] space-y-2 bg-white no-print">
                  <div className="flex items-center justify-between gap-2">
                    <h2 className="text-[17px] sm:text-[19px] font-bold leading-[1.3] text-[#111111] tracking-[-0.01em] break-words [overflow-wrap:anywhere] flex-1 min-w-0">
                      {selectedMessage.subject}
                    </h2>
                    {selectedMessage.labels.length > 0 && !showLabelEditor && (
                      <div className="hidden sm:flex items-center gap-1 shrink-0">
                        {selectedMessage.labels.slice(0, 3).map((lbl) => (
                          <span
                            key={lbl}
                            className="px-1.5 py-0.5 rounded-[3px] border border-[#DCE3DF] bg-[#F8FAF9] text-[10px] font-semibold text-[#444444]"
                          >
                            {lbl}
                          </span>
                        ))}
                      </div>
                    )}
                  </div>

                  <div className="flex items-start gap-2.5 relative" ref={idCardRef}>
                    <button
                      type="button"
                      onClick={() => {
                        if (!selectedMessage.fromEmail) return;
                        setIdCardTarget((prev) =>
                          prev && prev.role === 'from' && prev.email === selectedMessage.fromEmail
                            ? null
                            : {
                                name: selectedMessage.fromName,
                                email: selectedMessage.fromEmail,
                                role: 'from',
                              }
                        );
                      }}
                      title="差出人IDの詳細を開く"
                      className="rounded-full shrink-0 cursor-pointer hover:opacity-90 mt-0.5"
                    >
                      <SenderAvatar
                        name={selectedMessage.fromName}
                        email={selectedMessage.fromEmail}
                        seed={selectedMessage.fromEmail || selectedMessage.fromName || 'mail'}
                        securityMeta={selectedMessage.securityMeta}
                        size="md"
                      />
                    </button>
                    <div className="min-w-0 flex-1 space-y-0.5 text-[12px] text-[#222222]">
                      <div className="flex items-center justify-between gap-2">
                        <button
                          type="button"
                          onClick={() => {
                            if (!selectedMessage.fromEmail) return;
                            setIdCardTarget((prev) =>
                              prev &&
                              prev.role === 'from' &&
                              prev.email === selectedMessage.fromEmail
                                ? null
                                : {
                                    name: selectedMessage.fromName,
                                    email: selectedMessage.fromEmail,
                                    role: 'from',
                                  }
                            );
                          }}
                          className="inline-flex items-baseline gap-1.5 text-left rounded-full px-1.5 py-0.5 -ml-1.5 hover:bg-[#EEF2F0] cursor-pointer min-w-0 truncate"
                          title="クリックしてコピー・返信・検索・連絡先追加"
                        >
                          <span className="font-bold text-[13px] text-[#111111] truncate">
                            {selectedMessage.fromName || selectedMessage.fromEmail || '（不明）'}
                          </span>
                          {selectedMessage.fromName && selectedMessage.fromEmail && (
                            <span className="hidden sm:inline text-[11px] text-[#666666] truncate">
                              &lt;{selectedMessage.fromEmail}&gt;
                            </span>
                          )}
                        </button>
                        <span className="text-[#666666] tabular-nums shrink-0 text-[11px]">
                          {formatMailDateTime(selectedMessage.sentAt)}
                        </span>
                      </div>

                      <div className="flex flex-wrap items-center gap-x-1.5 gap-y-1 text-[#555555]">
                        <span className="text-[11px] shrink-0">宛先:</span>
                        {selectedMessage.toEmails.length > 0 ? (
                          <>
                            {selectedMessage.toEmails.slice(0, 2).map((toEmail) => (
                              <button
                                key={toEmail}
                                type="button"
                                onClick={() =>
                                  setIdCardTarget((prev) =>
                                    prev && prev.role === 'to' && prev.email === toEmail
                                      ? null
                                      : { name: '', email: toEmail, role: 'to' }
                                  )
                                }
                                className="px-1.5 py-0.2 rounded-full bg-[#F3F6F4] hover:bg-[var(--brand-tint-soft)] text-[11px] text-[#222222] max-w-[180px] truncate cursor-pointer"
                                title={toEmail}
                              >
                                {toEmail}
                              </button>
                            ))}
                            {selectedMessage.toEmails.length > 2 && (
                              <button
                                type="button"
                                onClick={() => setShowFullHeaders(true)}
                                className="text-[10.5px] text-[#666666] hover:underline cursor-pointer"
                              >
                                他{selectedMessage.toEmails.length - 2}件
                              </button>
                            )}
                          </>
                        ) : (
                          <span className="text-[11px]">（なし）</span>
                        )}

                        {selectedMessage.ccEmails.length > 0 && (
                          <>
                            <span className="text-[11px] shrink-0 ml-1">CC:</span>
                            {selectedMessage.ccEmails.slice(0, 2).map((ccEmail) => (
                              <button
                                key={ccEmail}
                                type="button"
                                onClick={() =>
                                  setIdCardTarget((prev) =>
                                    prev && prev.role === 'cc' && prev.email === ccEmail
                                      ? null
                                      : { name: '', email: ccEmail, role: 'cc' }
                                  )
                                }
                                className="px-1.5 py-0.2 rounded-full bg-[#F3F6F4] hover:bg-[var(--brand-tint-soft)] text-[11px] text-[#222222] max-w-[160px] truncate cursor-pointer"
                                title={ccEmail}
                              >
                                {ccEmail}
                              </button>
                            ))}
                            {selectedMessage.ccEmails.length > 2 && (
                              <button
                                type="button"
                                onClick={() => setShowFullHeaders(true)}
                                className="text-[10.5px] text-[#666666] hover:underline cursor-pointer"
                              >
                                他{selectedMessage.ccEmails.length - 2}件
                              </button>
                            )}
                          </>
                        )}

                        <button
                          type="button"
                          onClick={() => setShowFullHeaders((v) => !v)}
                          aria-expanded={showFullHeaders}
                          aria-label="詳細ヘッダーを表示"
                          title="詳細ヘッダー・Message-IDを表示"
                          className="h-5 w-5 rounded-full hover:bg-[#E9EFEA] text-[#555555] inline-flex items-center justify-center cursor-pointer"
                        >
                          {showFullHeaders ? (
                            <ChevronUp className="w-3.5 h-3.5" />
                          ) : (
                            <ChevronDown className="w-3.5 h-3.5" />
                          )}
                        </button>

                        <MailSecurityBadges
                          meta={selectedMessage.securityMeta}
                          expanded={showSecurityDetails}
                          onToggle={() => setShowSecurityDetails((v) => !v)}
                        />

                        {selectedMessage.folder === 'inbox' && (
                          <button
                            type="button"
                            onClick={() =>
                              void handleMoveCategory(
                                [selectedMessage.id],
                                selectedMessage.inboxCategory === 'primary' ? 'updates' : 'primary'
                              )
                            }
                            className={`px-1.5 py-0.5 rounded-full text-[10px] font-bold cursor-pointer transition-colors ${
                              selectedMessage.inboxCategory === 'primary'
                                ? 'bg-[var(--brand-tint-soft)] text-[var(--brand)] hover:bg-[var(--brand-tint)]'
                                : 'bg-[#EEF2F0] text-[#555555] hover:bg-[#E2E8E5]'
                            }`}
                            title={
                              selectedMessage.inboxCategory === 'primary'
                                ? 'クリックで「新着・通知」タブへ移動'
                                : 'クリックで「メイン」タブへ移動'
                            }
                          >
                            {selectedMessage.inboxCategory === 'primary' ? 'メイン' : '新着・通知'}
                          </button>
                        )}
                      </div>

                      {/* Gmail-like ID Quick Card Popover */}
                      {idCardTarget && (
                        <div className="mt-1.5 p-3 rounded-[3px] border border-[#9FB0A8] bg-white shadow-lg max-w-sm space-y-2.5 z-20 relative">
                          <div className="flex items-start gap-2.5">
                            <SenderAvatar
                              name={idCardTarget.name}
                              email={idCardTarget.email}
                              seed={idCardTarget.email}
                              size="md"
                            />
                            <div className="min-w-0 flex-1">
                              <div className="flex items-center gap-1.5 flex-wrap">
                                <span className="text-[13px] font-bold text-[#111111] truncate">
                                  {idCardTarget.name || idCardTarget.email}
                                </span>
                                {contactEmailSet.has(idCardTarget.email.toLowerCase()) && (
                                  <span className="px-1.5 py-0.5 rounded-full border border-[#86EFAC] bg-[#F0FDF4] text-[#0F7B4D] text-[10px] font-bold shrink-0">
                                    連絡先登録済
                                  </span>
                                )}
                              </div>
                              <div className="text-[11px] text-[#555555] break-all">
                                {idCardTarget.email}
                              </div>
                            </div>
                            <button
                              type="button"
                              onClick={() => setIdCardTarget(null)}
                              aria-label="閉じる"
                              className="p-1 text-[#666666] hover:text-[#111111] cursor-pointer"
                            >
                              <X className="w-3.5 h-3.5" />
                            </button>
                          </div>
                          <div className="grid grid-cols-2 gap-1.5">
                            <button
                              type="button"
                              onClick={() =>
                                void copyTextWithFeedback(
                                  idCardTarget.email,
                                  `id-${idCardTarget.email}`
                                )
                              }
                              className="h-8 px-2 rounded-[3px] border border-[#C4D0CA] bg-[#F8FAF9] hover:bg-[#EEF2F0] text-[11px] font-bold text-[#222222] inline-flex items-center justify-center gap-1 cursor-pointer"
                            >
                              {copiedKey === `id-${idCardTarget.email}` ? (
                                <>
                                  <Check className="w-3.5 h-3.5 text-[#0F7B4D]" />
                                  コピー済み
                                </>
                              ) : (
                                <>
                                  <Copy className="w-3.5 h-3.5" />
                                  アドレスコピー
                                </>
                              )}
                            </button>
                            <button
                              type="button"
                              onClick={() => {
                                const targetEmail = idCardTarget.email;
                                setIdCardTarget(null);
                                openComposeNew();
                                setComposeTo(targetEmail);
                              }}
                              className="h-8 px-2 rounded-[3px] bg-[var(--brand)] hover:bg-[var(--brand-dark)] text-white text-[11px] font-bold inline-flex items-center justify-center gap-1 cursor-pointer"
                            >
                              <PenSquare className="w-3.5 h-3.5" />
                              メールを作成
                            </button>
                            <button
                              type="button"
                              onClick={() => {
                                const targetEmail = idCardTarget.email;
                                setIdCardTarget(null);
                                setSearchInput(targetEmail);
                                setSearchQuery(targetEmail);
                                setSelectedId(null);
                                setReadingFullscreen(false);
                              }}
                              className="h-8 px-2 rounded-[3px] border border-[#C4D0CA] bg-white hover:bg-[#F5F6F6] text-[11px] font-bold text-[#222222] inline-flex items-center justify-center gap-1 cursor-pointer"
                            >
                              <Search className="w-3.5 h-3.5" />
                              このIDを検索
                            </button>
                            <button
                              type="button"
                              disabled={contactEmailSet.has(idCardTarget.email.toLowerCase())}
                              onClick={() => {
                                const { name, email } = idCardTarget;
                                setIdCardTarget(null);
                                void handleQuickAddContact(name, email);
                              }}
                              className="h-8 px-2 rounded-[3px] border border-[#C4D0CA] bg-white hover:bg-[#F5F6F6] disabled:opacity-55 text-[11px] font-bold text-[#222222] inline-flex items-center justify-center gap-1 cursor-pointer"
                            >
                              {contactEmailSet.has(idCardTarget.email.toLowerCase()) ? (
                                <>
                                  <Check className="w-3.5 h-3.5 text-[#0F7B4D]" />
                                  登録済み
                                </>
                              ) : (
                                <>
                                  <UserPlus className="w-3.5 h-3.5" />
                                  連絡先に登録
                                </>
                              )}
                            </button>
                          </div>
                        </div>
                      )}

                      {showSecurityDetails && selectedMessage.securityMeta && (
                        <MailSecurityDetailCard meta={selectedMessage.securityMeta} />
                      )}

                      {showFullHeaders && (
                        <div className="mt-1 p-2.5 rounded-[3px] border border-[#DCE3DF] bg-[#F8FAF9] text-[11px] text-[#222222]">
                          <dl className="grid grid-cols-[76px_1fr] gap-x-2 gap-y-1.5 items-baseline">
                            <dt className="font-bold text-[#555555] text-right">差出人:</dt>
                            <dd className="break-all">
                              {selectedMessage.fromName
                                ? `${selectedMessage.fromName} <${selectedMessage.fromEmail}>`
                                : selectedMessage.fromEmail || '（不明）'}
                            </dd>
                            <dt className="font-bold text-[#555555] text-right">宛先:</dt>
                            <dd className="break-all">
                              {selectedMessage.toEmails.join(', ') || '（なし）'}
                            </dd>
                            {selectedMessage.ccEmails.length > 0 && (
                              <>
                                <dt className="font-bold text-[#555555] text-right">CC:</dt>
                                <dd className="break-all">{selectedMessage.ccEmails.join(', ')}</dd>
                              </>
                            )}
                            <dt className="font-bold text-[#555555] text-right">日時:</dt>
                            <dd className="tabular-nums">{formatMailDateTime(selectedMessage.sentAt)}</dd>
                            {selectedMessage.messageId && (
                              <>
                                <dt className="font-bold text-[#555555] text-right">Message-ID:</dt>
                                <dd className="flex items-center gap-1.5 flex-wrap break-all">
                                  <span className="font-mono text-[10px] text-[#333333] break-all">
                                    {selectedMessage.messageId}
                                  </span>
                                  <button
                                    type="button"
                                    onClick={() =>
                                      void copyTextWithFeedback(
                                        selectedMessage.messageId || '',
                                        `msgid-${selectedMessage.id}`
                                      )
                                    }
                                    className="px-1.5 py-0.5 rounded-[3px] border border-[#C4D0CA] bg-white hover:bg-[#EEF2F0] text-[10px] font-bold inline-flex items-center gap-0.5 cursor-pointer shrink-0"
                                  >
                                    {copiedKey === `msgid-${selectedMessage.id}` ? (
                                      <>
                                        <Check className="w-2.5 h-2.5 text-[#0F7B4D]" />
                                        コピー済み
                                      </>
                                    ) : (
                                      <>
                                        <Copy className="w-2.5 h-2.5" />
                                        コピー
                                      </>
                                    )}
                                  </button>
                                </dd>
                              </>
                            )}
                            <dt className="font-bold text-[#555555] text-right">フォルダ:</dt>
                            <dd>{selectedMessage.folder}</dd>
                          </dl>
                        </div>
                      )}
                    </div>
                  </div>

                  {showLabelEditor && (
                    <div className="flex flex-wrap items-center gap-1.5 pt-2 border-t border-[#DCE3DF]">
                      {allLabels.map((lbl) => {
                        const active = selectedMessage.labels.includes(lbl);
                        return (
                          <button
                            key={lbl}
                            type="button"
                            onClick={() => void handleToggleLabel(selectedMessage, lbl)}
                            className={`h-7 px-2 rounded-[3px] border text-[11px] font-semibold cursor-pointer ${
                              active
                                ? 'border-[var(--brand)] bg-[var(--brand)] text-white'
                                : 'border-[#C4D0CA] bg-white text-[#222222] hover:bg-[#F5F6F6]'
                            }`}
                          >
                            {lbl}
                          </button>
                        );
                      })}
                      <form
                        onSubmit={(e) => {
                          e.preventDefault();
                          if (customLabelInput.trim()) {
                            void handleToggleLabel(selectedMessage, customLabelInput);
                          }
                        }}
                        className="inline-flex items-center gap-1"
                      >
                        <input
                          type="text"
                          value={customLabelInput}
                          onChange={(e) => setCustomLabelInput(e.target.value)}
                          placeholder="追加ラベル"
                          maxLength={24}
                          className="glass-input h-7 w-24 px-2 text-[11px] text-[#222222]"
                        />
                        <button
                          type="submit"
                          aria-label="ラベル追加"
                          className="h-7 w-7 rounded-[3px] border border-[#9FB0A8] bg-white inline-flex items-center justify-center text-[#222222] cursor-pointer"
                        >
                          <Plus className="w-3 h-3" />
                        </button>
                      </form>
                    </div>
                  )}
                </div>

                {/* Compact Single-Row Horizontal Attachment Chip Strip */}
                {selectedMessage.attachments.length > 0 && (
                  <div className="shrink-0 px-3 sm:px-4 py-1.5 border-b border-[#E7ECE9] bg-[#FAFBFB] flex items-center gap-1.5 overflow-x-auto no-print">
                    <Paperclip className="w-3.5 h-3.5 text-[var(--brand)] shrink-0" aria-hidden="true" />
                    {selectedMessage.attachments.map((att, idx) => {
                      const previewable = canPreviewAttachment(att.contentType, att.filename);
                      const isDownloading = downloadingAttKey === `${selectedMessage.id}:${idx}`;
                      const mime = (att.contentType || '').split(';')[0].trim().toLowerCase();
                      const ext = (att.filename || '').split('.').pop()?.toLowerCase() || '';
                      const isImg =
                        (mime.startsWith('image/') && mime !== 'image/svg+xml') ||
                        ['png', 'jpg', 'jpeg', 'gif', 'webp', 'bmp'].includes(ext);
                      const isDoc =
                        mime === 'application/pdf' ||
                        ext === 'pdf' ||
                        isTextPreviewAttachment(mime, att.filename);
                      return (
                        <div
                          key={`${att.filename}-${idx}`}
                          className="h-7 rounded-full border border-[#D4DDD8] hover:border-[var(--brand)] bg-white pl-2 pr-1 flex items-center gap-1.5 shrink-0 transition-colors"
                        >
                          <button
                            type="button"
                            onClick={() =>
                              previewable
                                ? void handlePreviewAttachment(selectedMessage.id, idx, att)
                                : void handleDownloadAttachment(
                                    selectedMessage.id,
                                    idx,
                                    att.filename
                                  )
                            }
                            title={
                              previewable
                                ? `${att.filename}（${formatBytes(att.size)}）をプレビュー`
                                : `${att.filename}（${formatBytes(att.size)}）をダウンロード`
                            }
                            className="inline-flex items-center gap-1.5 text-left cursor-pointer group"
                          >
                            {isImg ? (
                              <ImageIcon className="w-3.5 h-3.5 text-[var(--brand)] shrink-0" />
                            ) : isDoc ? (
                              <FileText className="w-3.5 h-3.5 text-[var(--brand)] shrink-0" />
                            ) : (
                              <File className="w-3.5 h-3.5 text-[#666666] shrink-0" />
                            )}
                            <span className="text-[11.5px] font-semibold text-[#111111] group-hover:text-[var(--brand)] truncate max-w-[140px] sm:max-w-[190px]">
                              {att.filename}
                            </span>
                            <span className="text-[10px] text-[#666666] tabular-nums shrink-0">
                              {formatBytes(att.size)}
                            </span>
                          </button>
                          <button
                            type="button"
                            disabled={isDownloading}
                            onClick={() =>
                              void handleDownloadAttachment(
                                selectedMessage.id,
                                idx,
                                att.filename
                              )
                            }
                            aria-label={`${att.filename}をダウンロード`}
                            title="ダウンロード"
                            className="h-5 w-5 rounded-full hover:bg-[#E9EFEA] text-[#555555] hover:text-[#111111] inline-flex items-center justify-center cursor-pointer disabled:opacity-50"
                          >
                            <Download className="w-3 h-3" />
                          </button>
                        </div>
                      );
                    })}
                    {selectedMessage.attachments.length >= 2 && (
                      <button
                        type="button"
                        onClick={() => void handleDownloadAllAttachments(selectedMessage)}
                        title="すべての添付ファイルをダウンロード"
                        aria-label="すべて保存"
                        className="h-7 px-2 rounded-full border border-[#D4DDD8] bg-white hover:bg-[var(--brand-tint-soft)] text-[10.5px] font-bold text-[#222222] inline-flex items-center gap-1 cursor-pointer shrink-0 ml-auto"
                      >
                        <Download className="w-3 h-3" />
                        <span>一括保存</span>
                      </button>
                    )}
                  </div>
                )}

                {selectedMessage.bodyHtml && viewHtmlMode === 'html' ? (
                  <div className="flex-1 min-h-0 flex flex-col bg-white overflow-hidden no-print">
                    <SafeHtmlEmailFrame
                      html={selectedMessage.bodyHtml}
                      allowExternalImages={allowExternalImages}
                      title={selectedMessage.subject}
                      zoomPercent={layoutPrefs.readZoom}
                    />
                  </div>
                ) : (
                  <div className="flex-1 min-h-0 p-4 sm:p-6 overflow-y-auto pb-20 md:pb-6 no-print">
                    <LinkifiedPlainText
                      text={selectedMessage.bodyText}
                      zoomPercent={layoutPrefs.readZoom}
                      onEmailClick={(email) =>
                        setIdCardTarget({ name: '', email, role: 'to' })
                      }
                    />
                  </div>
                )}

                {/* Dedicated Clean Multi-Page Print Sheet (XSS-safe React rendering) */}
                <article className="hidden print:block w-full bg-white text-[#111111] space-y-4">
                  <div className="pb-3 border-b-2 border-[#111111] space-y-2">
                    <h1 className="text-[16pt] font-bold leading-snug break-words">
                      {selectedMessage.subject}
                    </h1>
                    <dl className="grid grid-cols-[64px_1fr] gap-x-2 gap-y-1 text-[9.5pt] text-[#222222]">
                      <dt className="font-bold text-[#555555]">差出人</dt>
                      <dd className="break-all">
                        {selectedMessage.fromName
                          ? `${selectedMessage.fromName} <${selectedMessage.fromEmail}>`
                          : selectedMessage.fromEmail || '（不明）'}
                      </dd>
                      <dt className="font-bold text-[#555555]">日時</dt>
                      <dd className="tabular-nums">{formatMailDateTime(selectedMessage.sentAt)}</dd>
                      <dt className="font-bold text-[#555555]">宛先</dt>
                      <dd className="break-all">{selectedMessage.toEmails.join(', ') || '（なし）'}</dd>
                      {selectedMessage.ccEmails.length > 0 && (
                        <>
                          <dt className="font-bold text-[#555555]">CC</dt>
                          <dd className="break-all">{selectedMessage.ccEmails.join(', ')}</dd>
                        </>
                      )}
                      {selectedMessage.attachments.length > 0 && (
                        <>
                          <dt className="font-bold text-[#555555]">添付</dt>
                          <dd className="break-words">
                            {selectedMessage.attachments
                              .map((a) => `${a.filename} (${formatBytes(a.size)})`)
                              .join('、')}
                          </dd>
                        </>
                      )}
                    </dl>
                  </div>
                  <div className="pt-1">
                    {selectedMessage.bodyHtml && viewHtmlMode === 'html' ? (
                      <SafePrintableHtmlContent
                        html={selectedMessage.bodyHtml}
                        allowExternalImages={allowExternalImages}
                      />
                    ) : (
                      <div className="text-[10.5pt] leading-[1.7] whitespace-pre-wrap break-words">
                        {selectedMessage.bodyText || '（本文なし）'}
                      </div>
                    )}
                  </div>
                </article>
              </div>
            )}
          </section>
        </div>
      )}

      {/* Non-intrusive Bottom-Left Floating Toast (errors & undo only — zero top banner!) */}
      {(error || (undoAction && notice)) && (
        <div className="fixed bottom-4 left-4 z-40 max-w-[min(380px,calc(100vw-2rem))] space-y-2 no-print">
          {error && (
            <div
              role="alert"
              className="px-3.5 py-2.5 rounded-[3px] border border-[#C83232] bg-white shadow-lg text-[12px] font-bold text-[#B02020] flex items-start justify-between gap-2"
            >
              <span className="leading-snug">{error}</span>
              <button
                type="button"
                onClick={() => setError(null)}
                className="text-[#B02020] cursor-pointer px-1 shrink-0"
                aria-label="閉じる"
              >
                ×
              </button>
            </div>
          )}
          {undoAction && notice && (
            <div
              role="status"
              className="px-3.5 py-2 rounded-[3px] bg-[#222222] text-white shadow-lg text-[12px] font-semibold flex items-center gap-3"
            >
              <span className="truncate min-w-0">{notice}</span>
              <button
                type="button"
                onClick={() => void undoAction.run()}
                className="text-[#9EE6C4] hover:underline font-bold cursor-pointer whitespace-nowrap shrink-0"
              >
                {undoAction.label}
              </button>
              <button
                type="button"
                onClick={() => {
                  setNotice(null);
                  setUndoAction(null);
                }}
                className="text-white/70 hover:text-white cursor-pointer shrink-0"
                aria-label="閉じる"
              >
                ×
              </button>
            </div>
          )}
        </div>
      )}

      {/* Mobile Floating Compose Button (hidden while reading a message on mobile) */}
      {!settingsOpen && !composeOpen && !selectedMessage && (
        <button
          type="button"
          onClick={openComposeNew}
          aria-label="新規メール作成"
          className="sm:hidden fixed bottom-[max(1rem,env(safe-area-inset-bottom))] right-4 z-30 h-12 px-4 rounded-full bg-[var(--brand)] hover:bg-[var(--brand-dark)] text-white text-[13px] font-bold shadow-lg inline-flex items-center gap-1.5 cursor-pointer no-print"
        >
          <PenSquare className="w-4 h-4" />
          <span>作成</span>
        </button>
      )}

      {/* Compose Modal (Large desktop workspace, Full-screen on mobile) */}
      {composeOpen && (
        <div
          role="dialog"
          aria-modal="true"
          aria-label="メール作成"
          className="fixed inset-0 z-50 bg-black/50 flex items-center justify-center sm:p-3"
          onMouseDown={(e) => {
            if (e.target === e.currentTarget && !sending) setComposeOpen(false);
          }}
        >
          <form
            onSubmit={handleSendMail}
            onDragOver={(e) => {
              if (e.dataTransfer.types.includes('Files')) {
                e.preventDefault();
                setComposeFileDragOver(true);
              }
            }}
            onDragLeave={(e) => {
              if (e.currentTarget === e.target) setComposeFileDragOver(false);
            }}
            onDrop={(e) => {
              if (e.dataTransfer.files?.length) {
                e.preventDefault();
                setComposeFileDragOver(false);
                void handleAttachFiles(e.dataTransfer.files);
              }
            }}
            className={`w-full h-dvh bg-white sm:border sm:rounded-[3px] flex flex-col overflow-hidden relative shadow-2xl ${
              composeExpanded
                ? 'sm:w-[calc(100vw-20px)] sm:h-[calc(100dvh-20px)] sm:max-w-none'
                : 'sm:w-[min(95vw,1080px)] sm:h-[min(92dvh,860px)] sm:max-w-none'
            } ${
              composeFileDragOver ? 'border-2 border-dashed border-[var(--brand)]' : 'border-[#9FB0A8]'
            }`}
          >
            {composeFileDragOver && (
              <div className="pointer-events-none absolute inset-0 z-30 bg-[var(--brand-tint)]/85 flex items-center justify-center">
                <div className="px-4 py-2 rounded-[3px] border border-[var(--brand)] bg-white text-[13px] font-bold text-[var(--brand)] inline-flex items-center gap-2">
                  <Paperclip className="w-4 h-4" />
                  ここにドロップしてファイルを添付
                </div>
              </div>
            )}
            <div className="h-12 px-4 sm:px-5 border-b border-[#C4D0CA] bg-[#F8FAF9] flex items-center justify-between gap-2 shrink-0">
              <div className="flex items-center gap-2 min-w-0">
                <PenSquare className="w-4 h-4 text-[var(--brand)] shrink-0" />
                <span className="text-[14px] font-bold text-[#111111] truncate">
                  {composeDraftId ? '下書きの編集' : '新規メール作成'}
                </span>
              </div>
              <div className="flex items-center gap-1 shrink-0">
                <button
                  type="button"
                  onClick={() => setComposeExpanded((v) => !v)}
                  className="hidden sm:inline-flex h-9 w-9 items-center justify-center rounded-[3px] hover:bg-[#E8ECEA] text-[#222222] cursor-pointer"
                  aria-label={composeExpanded ? '標準サイズに戻す' : '画面いっぱいに拡大'}
                  title={composeExpanded ? '標準サイズ' : '最大化'}
                >
                  {composeExpanded ? (
                    <Minimize2 className="w-4 h-4" />
                  ) : (
                    <Maximize2 className="w-4 h-4" />
                  )}
                </button>
                <button
                  type="button"
                  onClick={() => setComposeOpen(false)}
                  className="h-9 w-9 inline-flex items-center justify-center rounded-[3px] hover:bg-[#E8ECEA] text-[#222222] cursor-pointer"
                  aria-label="閉じる"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>
            </div>

            <div className="p-4 sm:p-5 flex flex-col gap-3 flex-1 min-h-0 overflow-y-auto">
              {composeError && (
                <div
                  role="alert"
                  className="shrink-0 px-3 py-2 rounded-[3px] border border-[#C83232] bg-white text-[12px] font-bold text-[#B02020]"
                >
                  {composeError}
                </div>
              )}

              <div className="shrink-0">
                <MailRecipientChipsInput
                  id="compose-to"
                  label="宛先（To）"
                  value={composeTo}
                  onChange={setComposeTo}
                  suggestions={recipientSuggestions}
                  placeholder="name@example.jp（Enter・カンマで確定）"
                  onReceiveDroppedChip={(email, fromId) =>
                    handleMoveRecipientChip(email, fromId, 'compose-to')
                  }
                  rightSlot={
                    <button
                      type="button"
                      onClick={() => setShowCcBcc((prev) => !prev)}
                      className="text-[12px] font-semibold text-[var(--brand)] hover:underline cursor-pointer"
                    >
                      {showCcBcc ? 'CC/BCCを隠す' : 'CC/BCCを追加'}
                    </button>
                  }
                />
              </div>

              {showCcBcc && (
                <div className="shrink-0 grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <MailRecipientChipsInput
                    id="compose-cc"
                    label="CC"
                    value={composeCc}
                    onChange={setComposeCc}
                    suggestions={recipientSuggestions}
                    placeholder="CCメールアドレス"
                    onReceiveDroppedChip={(email, fromId) =>
                      handleMoveRecipientChip(email, fromId, 'compose-cc')
                    }
                  />
                  <MailRecipientChipsInput
                    id="compose-bcc"
                    label="BCC"
                    value={composeBcc}
                    onChange={setComposeBcc}
                    suggestions={recipientSuggestions}
                    placeholder="BCCメールアドレス"
                    onReceiveDroppedChip={(email, fromId) =>
                      handleMoveRecipientChip(email, fromId, 'compose-bcc')
                    }
                  />
                </div>
              )}

              <div className="shrink-0 space-y-1">
                <label htmlFor="compose-subject" className="block text-[12px] font-bold text-[#222222]">
                  件名
                </label>
                <input
                  id="compose-subject"
                  type="text"
                  value={composeSubject}
                  onChange={(e) => setComposeSubject(e.target.value)}
                  placeholder="件名を入力"
                  className="glass-input w-full h-11 px-3 text-[15px] font-bold text-[#111111]"
                />
              </div>

              {/* Toolbar: Hyperlink insertion, HTML toggle, Preview, Templates */}
              <div className="shrink-0 flex flex-wrap items-center justify-between gap-2 px-2.5 py-2 rounded-[3px] border border-[#DCE3DF] bg-[#F8FAF9]">
                <div className="flex flex-wrap items-center gap-1.5">
                  <button
                    type="button"
                    onClick={handleOpenLinkPopover}
                    className="h-8 px-2.5 rounded-[3px] border border-[#9FB0A8] bg-white hover:bg-[var(--brand-tint-soft)] text-[12px] font-bold text-[#222222] inline-flex items-center gap-1 cursor-pointer"
                  >
                    <Link2 className="w-3.5 h-3.5 text-[var(--brand)]" />
                    リンク挿入
                  </button>
                  <button
                    type="button"
                    onClick={() => setComposePreview((v) => !v)}
                    className={`h-8 px-2.5 rounded-[3px] border text-[12px] font-bold inline-flex items-center gap-1 cursor-pointer ${
                      composePreview
                        ? 'border-[var(--brand)] bg-[var(--brand)] text-white'
                        : 'border-[#9FB0A8] bg-white hover:bg-[#F5F6F6] text-[#222222]'
                    }`}
                  >
                    <Eye className="w-3.5 h-3.5" />
                    {composePreview ? '編集に戻る' : 'プレビュー'}
                  </button>
                  <label className="h-8 px-2 rounded-[3px] inline-flex items-center gap-1.5 text-[11px] font-semibold text-[#222222] cursor-pointer select-none">
                    <input
                      type="checkbox"
                      checked={composeIncludeHtml}
                      onChange={(e) => setComposeIncludeHtml(e.target.checked)}
                      className="w-3.5 h-3.5 accent-[var(--brand)] cursor-pointer"
                    />
                    HTML送信（リンク有効）
                  </label>
                </div>
                <div className="flex flex-wrap items-center gap-1">
                  <span className="text-[11px] font-bold text-[#666666]">定型文:</span>
                  {[...QUICK_STARTER_TEMPLATES, ...templates].slice(0, 5).map((tpl, idx) => (
                    <button
                      key={`${tpl.title}-${idx}`}
                      type="button"
                      onClick={() => {
                        if (!composeSubject && tpl.subject) setComposeSubject(tpl.subject);
                        setComposeBody((prev) => (prev ? `${tpl.bodyText}\n\n${prev}` : tpl.bodyText));
                      }}
                      className="h-7 px-2 rounded-[3px] border border-[#C4D0CA] bg-white hover:bg-[var(--brand-tint-soft)] text-[11px] font-semibold text-[#222222] cursor-pointer"
                    >
                      {tpl.title}
                    </button>
                  ))}
                </div>
              </div>

              {linkPopoverOpen && (
                <div className="shrink-0 p-3 rounded-[3px] border border-[var(--brand)] bg-[var(--brand-tint-soft)] space-y-2">
                  <div className="flex items-center justify-between">
                    <span className="text-[12px] font-bold text-[#111111] inline-flex items-center gap-1">
                      <Link2 className="w-3.5 h-3.5 text-[var(--brand)]" />
                      ハイパーリンクを挿入
                    </span>
                    <button
                      type="button"
                      onClick={() => setLinkPopoverOpen(false)}
                      className="text-[#666666] hover:text-[#222222] cursor-pointer"
                      aria-label="閉じる"
                    >
                      <X className="w-3.5 h-3.5" />
                    </button>
                  </div>
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                    <input
                      type="text"
                      value={linkTextInput}
                      onChange={(e) => setLinkTextInput(e.target.value)}
                      placeholder="表示テキスト（例: こちらをクリック）"
                      className="glass-input h-9 px-2.5 text-[12px] text-[#222222] bg-white"
                    />
                    <input
                      type="url"
                      value={linkUrlInput}
                      onChange={(e) => {
                        setLinkUrlInput(e.target.value);
                        setLinkError(null);
                      }}
                      placeholder="https://example.jp"
                      className="glass-input h-9 px-2.5 text-[12px] text-[#222222] bg-white"
                    />
                  </div>
                  {linkError && (
                    <div className="text-[11px] font-bold text-[#B02020]">{linkError}</div>
                  )}
                  <div className="flex items-center justify-end gap-2">
                    <button
                      type="button"
                      onClick={() => setLinkPopoverOpen(false)}
                      className="h-8 px-3 rounded-[3px] border border-[#9FB0A8] bg-white text-[12px] font-semibold text-[#222222] cursor-pointer"
                    >
                      キャンセル
                    </button>
                    <button
                      type="button"
                      onClick={handleInsertHyperlink}
                      className="h-8 px-3 rounded-[3px] bg-[var(--brand)] text-white text-[12px] font-bold cursor-pointer"
                    >
                      本文に挿入
                    </button>
                  </div>
                </div>
              )}

              <div className="flex-1 min-h-[260px] flex flex-col gap-1">
                <div className="flex items-center justify-between">
                  <label htmlFor="compose-body" className="text-[12px] font-bold text-[#222222]">
                    {composePreview ? '送信プレビュー（HTML）' : '本文'}
                  </label>
                  <span className="text-[11px] text-[#666666]">
                    URLは自動でリンク化／「リンク挿入」で表示テキスト付きリンクを作成可能
                  </span>
                </div>
                {composePreview ? (
                  <div className="flex-1 min-h-[260px] border border-[#9FB0A8] rounded-[3px] bg-white overflow-hidden flex flex-col">
                    <SafeHtmlEmailFrame
                      html={buildOutgoingMailContent(composeBody, true).bodyHtml}
                      allowExternalImages={true}
                      title="送信メールプレビュー"
                    />
                  </div>
                ) : (
                  <textarea
                    ref={composeTextareaRef}
                    id="compose-body"
                    value={composeBody}
                    onChange={(e) => setComposeBody(e.target.value)}
                    placeholder="本文を入力してください（ファイルをここにドラッグ＆ドロップして添付できます）"
                    className="glass-input flex-1 min-h-[260px] w-full px-3.5 py-3 text-[14px] text-[#222222] leading-[1.75] resize-none"
                  />
                )}
              </div>

              <div className="shrink-0 space-y-1.5">
                <input
                  ref={fileInputRef}
                  type="file"
                  multiple
                  className="hidden"
                  onChange={(e) => void handleAttachFiles(e.target.files)}
                />
                <div className="flex flex-wrap items-center gap-2">
                  <button
                    type="button"
                    onClick={() => fileInputRef.current?.click()}
                    className="h-9 px-3 rounded-[3px] border border-[#9FB0A8] bg-white hover:bg-[#F5F6F6] text-[12px] font-bold text-[#222222] inline-flex items-center gap-1.5 cursor-pointer"
                  >
                    <Paperclip className="w-3.5 h-3.5" />
                    ファイルを添付（最大5件・5MB）
                  </button>
                  {composeAttachments.map((att, idx) => {
                    const previewable = canPreviewAttachment(att.contentType, att.filename);
                    return (
                      <span
                        key={`${att.filename}-${idx}`}
                        className="px-2 py-1 rounded-[3px] border border-[#C4D0CA] bg-[#F8FAF9] text-[11px] text-[#222222] inline-flex items-center gap-1.5"
                      >
                        <button
                          type="button"
                          onClick={() => void handlePreviewComposeAttachment(att, idx)}
                          title={previewable ? '送信前にプレビュー' : 'ダウンロードして確認'}
                          className="inline-flex items-center gap-1 hover:text-[var(--brand)] cursor-pointer font-semibold"
                        >
                          {previewable ? (
                            <Eye className="w-3 h-3 text-[var(--brand)]" />
                          ) : (
                            <Paperclip className="w-3 h-3" />
                          )}
                          <span className="max-w-[180px] truncate">{att.filename}</span>
                        </button>
                        <button
                          type="button"
                          onClick={() =>
                            setComposeAttachments((prev) => prev.filter((_, i) => i !== idx))
                          }
                          className="text-[#B02020] cursor-pointer font-bold pl-0.5"
                          aria-label="添付解除"
                        >
                          ×
                        </button>
                      </span>
                    );
                  })}
                </div>
              </div>
            </div>

            <div className="p-3 sm:px-5 border-t border-[#C4D0CA] bg-[#F8FAF9] flex items-center justify-end gap-2 shrink-0">
              <button
                type="button"
                disabled={savingDraft || sending}
                onClick={() => void handleSaveDraft()}
                className="h-10 sm:h-9 px-3.5 rounded-[3px] border border-[#9FB0A8] bg-white hover:bg-[#F5F6F6] text-[12px] font-bold text-[#222222] cursor-pointer disabled:opacity-60"
              >
                {savingDraft ? '保存中...' : '下書き保存'}
              </button>
              <button
                type="button"
                disabled={sending}
                onClick={() => setComposeOpen(false)}
                className="h-10 sm:h-9 px-3.5 rounded-[3px] border border-[#9FB0A8] bg-white hover:bg-[#F5F6F6] text-[12px] font-bold text-[#222222] cursor-pointer"
              >
                閉じる
              </button>
              <button
                type="submit"
                disabled={sending || savingDraft}
                className="h-10 sm:h-9 px-6 rounded-[3px] bg-[var(--brand)] hover:bg-[var(--brand-dark)] text-white text-[13px] font-bold inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-60"
              >
                <Send className="w-3.5 h-3.5" />
                <span>{sending ? '送信中...' : '送信する'}</span>
              </button>
            </div>
          </form>
        </div>
      )}

      {/* Contacts Modal */}
      {contactsOpen && (
        <div
          role="dialog"
          aria-modal="true"
          aria-label="連絡先帳"
          className="fixed inset-0 z-50 bg-black/45 flex items-center justify-center sm:p-4"
          onMouseDown={(e) => {
            if (e.target === e.currentTarget) setContactsOpen(false);
          }}
        >
          <div className="w-full h-dvh sm:h-auto sm:max-w-xl sm:max-h-[88dvh] bg-white sm:border border-[#9FB0A8] sm:rounded-[3px] flex flex-col overflow-hidden">
            <div className="h-12 px-4 border-b border-[#C4D0CA] flex items-center justify-between shrink-0">
              <span className="text-[14px] font-bold text-[#222222]">連絡先帳</span>
              <button
                type="button"
                onClick={() => setContactsOpen(false)}
                className="h-9 w-9 inline-flex items-center justify-center hover:bg-[#F5F6F6] rounded-[3px] cursor-pointer"
                aria-label="閉じる"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <div className="p-4 space-y-4 overflow-y-auto flex-1 min-h-0">
              <form onSubmit={handleCreateContact} className="grid grid-cols-1 sm:grid-cols-12 gap-2">
                <input
                  type="text"
                  value={newContactName}
                  onChange={(e) => setNewContactName(e.target.value)}
                  placeholder="氏名"
                  className="glass-input sm:col-span-3 h-10 sm:h-9 px-2.5 text-[12px] text-[#222222]"
                />
                <input
                  type="email"
                  required
                  value={newContactEmail}
                  onChange={(e) => setNewContactEmail(e.target.value)}
                  placeholder="メールアドレス"
                  className="glass-input sm:col-span-4 h-10 sm:h-9 px-2.5 text-[12px] text-[#222222]"
                />
                <input
                  type="text"
                  value={newContactCompany}
                  onChange={(e) => setNewContactCompany(e.target.value)}
                  placeholder="所属（任意）"
                  className="glass-input sm:col-span-3 h-10 sm:h-9 px-2.5 text-[12px] text-[#222222]"
                />
                <button
                  type="submit"
                  className="sm:col-span-2 h-10 sm:h-9 rounded-[3px] bg-[var(--brand)] text-white text-[12px] font-bold cursor-pointer"
                >
                  追加
                </button>
              </form>

              <div className="divide-y divide-[#DCE3DF] border border-[#C4D0CA] rounded-[3px]">
                {contacts.length === 0 ? (
                  <div className="p-6 text-center text-[12px] text-[#666666]">
                    登録された連絡先はありません。
                  </div>
                ) : (
                  contacts.map((c) => (
                    <div key={c.id} className="p-3 flex items-center justify-between gap-3">
                      <div className="min-w-0">
                        <div className="text-[13px] font-bold text-[#222222] truncate">
                          {c.name || c.email}
                          {c.company && (
                            <span className="ml-2 text-[11px] font-normal text-[#666666]">
                              {c.company}
                            </span>
                          )}
                        </div>
                        <div className="text-[12px] text-[#666666] truncate">{c.email}</div>
                      </div>
                      <div className="flex items-center gap-1.5 shrink-0">
                        <button
                          type="button"
                          onClick={() => {
                            setContactsOpen(false);
                            setComposeTo(c.email);
                            setComposeSubject('');
                            setComposeBody(
                              account?.signature?.trim() ? `\n\n--\n${account.signature.trim()}` : ''
                            );
                            setComposeDraftId(undefined);
                            setComposeInReplyTo(undefined);
                            setComposeAttachments([]);
                            setComposeOpen(true);
                          }}
                          className="h-8 px-2.5 rounded-[3px] border border-[var(--brand)] text-[var(--brand)] text-[11px] font-bold cursor-pointer"
                        >
                          作成
                        </button>
                        <button
                          type="button"
                          onClick={() => {
                            api.deleteMailContact(token, c.id).then(loadExtras).catch(() => undefined);
                          }}
                          className="h-8 px-2 rounded-[3px] border border-[#C83232] text-[#B02020] text-[11px] font-bold cursor-pointer"
                        >
                          削除
                        </button>
                      </div>
                    </div>
                  ))
                )}
              </div>
            </div>
          </div>
        </div>
      )}

      {/* Templates Modal */}
      {templatesOpen && (
        <div
          role="dialog"
          aria-modal="true"
          aria-label="定型文管理"
          className="fixed inset-0 z-50 bg-black/45 flex items-center justify-center sm:p-4"
          onMouseDown={(e) => {
            if (e.target === e.currentTarget) setTemplatesOpen(false);
          }}
        >
          <div className="w-full h-dvh sm:h-auto sm:max-w-xl sm:max-h-[88dvh] bg-white sm:border border-[#9FB0A8] sm:rounded-[3px] flex flex-col overflow-hidden">
            <div className="h-12 px-4 border-b border-[#C4D0CA] flex items-center justify-between shrink-0">
              <span className="text-[14px] font-bold text-[#222222]">メール定型文の管理</span>
              <button
                type="button"
                onClick={() => setTemplatesOpen(false)}
                className="h-9 w-9 inline-flex items-center justify-center hover:bg-[#F5F6F6] rounded-[3px] cursor-pointer"
                aria-label="閉じる"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <div className="p-4 space-y-4 overflow-y-auto flex-1 min-h-0">
              <form onSubmit={handleCreateTemplate} className="space-y-2 border-b border-[#DCE3DF] pb-4">
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                  <input
                    type="text"
                    required
                    value={newTplTitle}
                    onChange={(e) => setNewTplTitle(e.target.value)}
                    placeholder="テンプレート名（例: ご請求案内）"
                    className="glass-input h-10 sm:h-9 px-2.5 text-[12px] text-[#222222]"
                  />
                  <input
                    type="text"
                    value={newTplSubject}
                    onChange={(e) => setNewTplSubject(e.target.value)}
                    placeholder="既定の件名（任意）"
                    className="glass-input h-10 sm:h-9 px-2.5 text-[12px] text-[#222222]"
                  />
                </div>
                <textarea
                  rows={4}
                  value={newTplBody}
                  onChange={(e) => setNewTplBody(e.target.value)}
                  placeholder="本文テンプレート"
                  className="glass-input w-full px-2.5 py-2 text-[12px] text-[#222222]"
                />
                <div className="flex justify-end">
                  <button
                    type="submit"
                    className="h-10 sm:h-9 px-4 rounded-[3px] bg-[var(--brand)] text-white text-[12px] font-bold cursor-pointer"
                  >
                    定型文を保存
                  </button>
                </div>
              </form>

              <div className="space-y-2">
                {templates.length === 0 ? (
                  <div className="text-center text-[12px] text-[#666666] py-3">
                    カスタム定型文はまだ登録されていません。
                  </div>
                ) : (
                  templates.map((t) => (
                    <div
                      key={t.id}
                      className="p-3 rounded-[3px] border border-[#C4D0CA] bg-[#F8FAF9] space-y-1"
                    >
                      <div className="flex items-center justify-between gap-2">
                        <span className="text-[13px] font-bold text-[#222222]">{t.title}</span>
                        <button
                          type="button"
                          onClick={() => {
                            api.deleteMailTemplate(token, t.id).then(loadExtras).catch(() => undefined);
                          }}
                          className="text-[11px] font-bold text-[#B02020] cursor-pointer"
                        >
                          削除
                        </button>
                      </div>
                      <div className="text-[12px] text-[#666666] whitespace-pre-wrap line-clamp-3">
                        {t.bodyText}
                      </div>
                    </div>
                  ))
                )}
              </div>
            </div>
          </div>
        </div>
      )}

      {/* Confirm Permanent Delete Modal */}
      {deleteTarget && (
        <div
          role="dialog"
          aria-modal="true"
          aria-label="メール完全削除の確認"
          className="fixed inset-0 z-50 bg-black/45 flex items-center justify-center p-4"
          onMouseDown={(e) => {
            if (e.target === e.currentTarget && !deleting) setDeleteTarget(null);
          }}
        >
          <div className="w-full max-w-md bg-white border border-[#9FB0A8] rounded-[3px] p-5 space-y-4">
            <h3 className="text-[15px] font-bold text-[#222222]">メールを完全に削除しますか？</h3>
            <p className="text-[13px] text-[#222222] leading-relaxed">
              {deleteTarget === 'bulk'
                ? `選択中の ${checkedIds.length} 件のメールを完全に削除します。この操作は取り消せません。`
                : `「${deleteTarget.subject}」を完全に削除します。この操作は取り消せません。`}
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
                onClick={() => void handleConfirmPermanentDelete()}
                className="h-9 px-4 rounded-[3px] bg-[#B02020] hover:bg-[#8E1919] text-white text-[12px] font-bold cursor-pointer disabled:opacity-60"
              >
                {deleting ? '削除中...' : '完全に削除'}
              </button>
            </div>
          </div>
        </div>
      )}
      {/* Attachment Preview Modal */}
      {attachmentPreview && (
        <MailAttachmentPreviewModal
          preview={attachmentPreview}
          totalCount={
            attachmentPreview.isLocalDraft
              ? composeAttachments.length
              : selectedMessage && selectedMessage.id === attachmentPreview.messageId
                ? selectedMessage.attachments.length
                : undefined
          }
          currentIndex={attachmentPreview.index}
          onNavigateIndex={(nextIdx) => {
            if (attachmentPreview.isLocalDraft) {
              const nextAtt = composeAttachments[nextIdx];
              if (nextAtt) void handlePreviewComposeAttachment(nextAtt, nextIdx);
            } else if (selectedMessage && selectedMessage.id === attachmentPreview.messageId) {
              const nextAtt = selectedMessage.attachments[nextIdx];
              if (nextAtt) void handlePreviewAttachment(selectedMessage.id, nextIdx, nextAtt);
            }
          }}
          onClose={handleCloseAttachmentPreview}
          onDownload={(msgId, idx, fname) => {
            if (attachmentPreview.isLocalDraft) {
              const localAtt = composeAttachments[idx];
              if (localAtt) handleDownloadComposeAttachment(localAtt);
            } else {
              void handleDownloadAttachment(msgId, idx, fname);
            }
          }}
        />
      )}
    </main>
  );
}
