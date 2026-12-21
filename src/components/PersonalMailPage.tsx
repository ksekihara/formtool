import { useCallback, useEffect, useMemo, useRef, useState, type DragEvent, type FormEvent } from 'react';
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
  ChevronUp,
  Code2,
  ExternalLink,
  Eye,
  EyeOff,
  FileText,
  Forward,
  GripVertical,
  Image as ImageIcon,
  ImageOff,
  Inbox,
  Link2,
  Mail,
  MailOpen,
  Maximize2,
  Minimize2,
  Paperclip,
  PenSquare,
  Plus,
  RefreshCw,
  Reply,
  ReplyAll,
  Search,
  Send,
  Settings,
  ShieldCheck,
  Star,
  Tag,
  Trash2,
  Undo2,
  User,
  UserPlus,
  X,
} from 'lucide-react';
import { api } from '../lib/api';
import {
  LinkifiedPlainText,
  MailSecurityBadges,
  MailSecurityDetailCard,
  SafeHtmlEmailFrame,
  SenderAvatar,
  buildOutgoingMailContent,
  isValidHyperlinkUrl,
} from './MailRichContent';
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

function formatBytes(size: number): string {
  if (size < 1024) return `${size} B`;
  if (size < 1024 * 1024) return `${(size / 1024).toFixed(1)} KB`;
  return `${(size / (1024 * 1024)).toFixed(1)} MB`;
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
  const [showRecipientSuggest, setShowRecipientSuggest] = useState(false);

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
  const initialDoneRef = useRef(false);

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
      }
    ) => {
      const res = await api.getMailMessages(token, targetFolder, opts);
      setMessages(res.messages);
      setCounts(res.counts);
      setLabelCounts(res.labelCounts || {});
      setSelectedId((prev) => (prev && res.messages.some((m) => m.id === prev) ? prev : null));
      setCheckedIds((prev) => prev.filter((id) => res.messages.some((m) => m.id === id)));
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

  const selectedMessage = messages.find((m) => m.id === selectedId) ?? null;

  const handleSelectMessage = useCallback(
    async (msg: PersonalMailMessage) => {
      setSelectedId(msg.id);
      setShowFullHeaders(false);
      setShowSecurityDetails(false);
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
      const res = await api.syncMailInbox(token, account?.imapMailbox || 'INBOX');
      const skipNote = res.skippedErrors ? `（解析スキップ ${res.skippedErrors} 件）` : '';
      const updatedNote = res.updated ? `・HTML/認証情報更新 ${res.updated} 件` : '';
      setNotice(
        res.imported > 0 || (res.updated ?? 0) > 0
          ? `受信トレイを同期しました（新着 ${res.imported} 件${updatedNote}）${skipNote}。`
          : `受信トレイは最新です（新着なし）${skipNote}。`
      );
      await Promise.all([loadAccount(), refreshCurrent()]);
    } catch (err) {
      setError(err instanceof Error ? err.message : '受信トレイの同期に失敗しました。');
      await loadAccount().catch(() => undefined);
    } finally {
      setSyncing(false);
    }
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
        if (deleteTarget) setDeleteTarget(null);
        else if (composeOpen) setComposeOpen(false);
        else if (contactsOpen) setContactsOpen(false);
        else if (templatesOpen) setTemplatesOpen(false);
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
    const query = composeTo.split(/[,;]+/).pop()?.trim().toLowerCase() || '';
    const map = new Map<string, { name: string; email: string }>();
    for (const c of contacts) map.set(c.email.toLowerCase(), { name: c.name, email: c.email });
    for (const m of messages) {
      if (m.fromEmail && !map.has(m.fromEmail.toLowerCase())) {
        map.set(m.fromEmail.toLowerCase(), { name: m.fromName, email: m.fromEmail });
      }
    }
    return Array.from(map.values())
      .filter(
        (item) =>
          !query || item.email.toLowerCase().includes(query) || item.name.toLowerCase().includes(query)
      )
      .slice(0, 6);
  }, [composeTo, contacts, messages]);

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
  const hasAnyBanner = Boolean(
    error ||
      notice ||
      (!loading && account?.lastSyncError && !settingsOpen) ||
      (!loading && account && !account.imapConfigured && !settingsOpen)
  );

  return (
    <main className="w-full flex flex-col bg-white lg:h-full lg:min-h-0 lg:overflow-hidden">
      {/* Compact Single-Row Top Toolbar */}
      <div className="shrink-0 px-3 sm:px-4 py-2.5 border-b border-[#C4D0CA] bg-white flex flex-wrap lg:flex-nowrap items-center gap-2 sm:gap-3">
        <div className="flex items-center gap-2 shrink-0 min-w-0">
          <h1 className="text-[16px] sm:text-[18px] font-bold text-[#222222] tracking-tight whitespace-nowrap">
            個人メール
          </h1>
          <span
            className={`hidden sm:inline-flex items-center h-6 px-2 rounded-[3px] border text-[11px] font-semibold whitespace-nowrap ${
              account?.imapConfigured && account?.smtpConfigured
                ? 'border-[var(--brand)] bg-[var(--brand-tint-soft)] text-[var(--brand)]'
                : 'border-[#C4D0CA] bg-[#F8FAF9] text-[#222222]'
            }`}
            title={account?.emailAddress || '未設定'}
          >
            {account?.imapConfigured && account?.smtpConfigured
              ? '接続済み'
              : account?.imapConfigured
                ? '受信のみ'
                : account?.smtpConfigured
                  ? '送信のみ'
                  : '未接続'}
          </span>
        </div>

        {/* Inline search bar on desktop */}
        {!settingsOpen && (
          <form
            onSubmit={(e) => {
              e.preventDefault();
              setSearchQuery(searchInput.trim());
            }}
            className="hidden lg:flex items-center gap-1.5 flex-1 min-w-[200px] max-w-[460px]"
          >
            <div className="relative flex-1 min-w-0">
              <Search className="w-3.5 h-3.5 text-[#666666] absolute left-2.5 top-1/2 -translate-y-1/2 pointer-events-none" />
              <input
                ref={searchInputRef}
                type="text"
                value={searchInput}
                onChange={(e) => setSearchInput(e.target.value)}
                placeholder="件名・差出人・本文を検索（/ キー）"
                className="glass-input w-full h-9 pl-8 pr-7 text-[12px] text-[#222222]"
              />
              {(searchInput || searchQuery) && (
                <button
                  type="button"
                  aria-label="検索をクリア"
                  onClick={() => {
                    setSearchInput('');
                    setSearchQuery('');
                  }}
                  className="absolute right-2 top-1/2 -translate-y-1/2 text-[#666666] hover:text-[#222222] cursor-pointer"
                >
                  ×
                </button>
              )}
            </div>
            <button
              type="submit"
              className="h-9 px-3 rounded-[3px] border border-[#9FB0A8] bg-white hover:bg-[#F5F6F6] text-[12px] font-bold text-[#222222] cursor-pointer shrink-0"
            >
              検索
            </button>
          </form>
        )}

        <div className="flex items-center gap-1.5 ml-auto shrink-0">
          <button
            type="button"
            onClick={openComposeNew}
            className="hidden sm:inline-flex h-9 px-3 rounded-[3px] bg-[var(--brand)] hover:bg-[var(--brand-dark)] text-white text-[12px] font-bold items-center gap-1.5 cursor-pointer whitespace-nowrap"
          >
            <PenSquare className="w-3.5 h-3.5 shrink-0" />
            <span>新規作成</span>
          </button>
          <button
            type="button"
            disabled={syncing}
            onClick={() => void handleSync()}
            className="h-9 px-2.5 sm:px-3 rounded-[3px] border border-[#9FB0A8] bg-white hover:bg-[var(--brand-tint-soft)] text-[12px] font-bold text-[#222222] inline-flex items-center gap-1.5 cursor-pointer whitespace-nowrap disabled:opacity-60"
            title={account?.lastSyncedAt ? `最終同期: ${formatMailDateTime(account.lastSyncedAt)}` : '受信同期'}
          >
            <RefreshCw className={`w-3.5 h-3.5 shrink-0 ${syncing ? 'animate-spin' : ''}`} />
            <span className="hidden sm:inline">{syncing ? '同期中' : '受信同期'}</span>
          </button>
          <button
            type="button"
            onClick={() => setContactsOpen(true)}
            className="h-9 px-2.5 rounded-[3px] border border-[#9FB0A8] bg-white hover:bg-[var(--brand-tint-soft)] text-[12px] font-bold text-[#222222] inline-flex items-center gap-1 cursor-pointer whitespace-nowrap"
            aria-label="連絡先"
            title="連絡先"
          >
            <BookOpen className="w-3.5 h-3.5 shrink-0" />
            <span className="hidden xl:inline">連絡先</span>
          </button>
          <button
            type="button"
            onClick={() => setTemplatesOpen(true)}
            className="h-9 px-2.5 rounded-[3px] border border-[#9FB0A8] bg-white hover:bg-[var(--brand-tint-soft)] text-[12px] font-bold text-[#222222] inline-flex items-center gap-1 cursor-pointer whitespace-nowrap"
            aria-label="定型文"
            title="定型文"
          >
            <FileText className="w-3.5 h-3.5 shrink-0" />
            <span className="hidden xl:inline">定型文</span>
          </button>
          <button
            type="button"
            onClick={() => setSettingsOpen((prev) => !prev)}
            className={`h-9 px-2.5 sm:px-3 rounded-[3px] border text-[12px] font-bold inline-flex items-center gap-1 cursor-pointer whitespace-nowrap ${
              settingsOpen
                ? 'border-[var(--brand)] bg-[var(--brand-tint)] text-[var(--brand)]'
                : 'border-[#9FB0A8] bg-white hover:bg-[var(--brand-tint-soft)] text-[#222222]'
            }`}
          >
            <Settings className="w-3.5 h-3.5 shrink-0" />
            <span className="hidden sm:inline">設定</span>
          </button>
        </div>
      </div>

      {/* Slim Status / Alert Strip */}
      {hasAnyBanner && (
        <div className="shrink-0 px-3 sm:px-4 py-2 border-b border-[#DCE3DF] bg-[#F8FAF9] space-y-1.5">
          {error && (
            <div
              role="alert"
              className="px-3 py-2 rounded-[3px] border border-[#C83232] bg-white text-[12px] font-bold text-[#B02020] flex items-start justify-between gap-2"
            >
              <span className="leading-relaxed">{error}</span>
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

          {notice && (
            <div
              role="status"
              className="px-3 py-1.5 rounded-[3px] border border-[var(--brand)] bg-[var(--brand-tint)] text-[12px] font-bold text-[var(--brand)] flex items-center justify-between gap-2"
            >
              <span className="min-w-0 flex-1">{notice}</span>
              <div className="flex items-center gap-2 shrink-0">
                {undoAction && (
                  <button
                    type="button"
                    onClick={() => void undoAction.run()}
                    className="h-6 px-2 rounded-[3px] border border-[var(--brand)] bg-white hover:bg-[var(--brand-tint-soft)] text-[11px] font-bold text-[var(--brand)] inline-flex items-center gap-1 cursor-pointer"
                  >
                    <Undo2 className="w-3 h-3" />
                    {undoAction.label}
                  </button>
                )}
                <button
                  type="button"
                  onClick={() => {
                    setNotice(null);
                    setUndoAction(null);
                  }}
                  className="text-[var(--brand)] cursor-pointer px-1 shrink-0"
                  aria-label="閉じる"
                >
                  ×
                </button>
              </div>
            </div>
          )}

          {!loading && account?.lastSyncError && !settingsOpen && (
            <div className="px-3 py-2 rounded-[3px] border border-[#C83232] bg-white flex flex-wrap items-center justify-between gap-2 text-[12px] text-[#222222]">
              <div className="min-w-0 flex-1">
                <span className="font-bold text-[#B02020] mr-1.5">前回の同期エラー:</span>
                <span>{account.lastSyncError}</span>
              </div>
              <button
                type="button"
                onClick={() => setSettingsOpen(true)}
                className="h-8 px-3 rounded-[3px] border border-[#C83232] text-[#B02020] bg-white hover:bg-[#FDF2F2] text-[12px] font-bold cursor-pointer whitespace-nowrap"
              >
                設定を修正
              </button>
            </div>
          )}

          {!loading && account && !account.imapConfigured && !settingsOpen && (
            <div className="px-3 py-2 rounded-[3px] border border-[#C4D0CA] bg-white flex flex-wrap items-center justify-between gap-2 text-[12px] text-[#222222]">
              <span>
                Gmailや独自ドメインメールを受信するには、<strong>「設定」</strong>からアカウントを接続してください。
              </span>
              <button
                type="button"
                onClick={() => setSettingsOpen(true)}
                className="h-8 px-3 rounded-[3px] bg-[var(--brand)] hover:bg-[var(--brand-dark)] text-white text-[12px] font-bold cursor-pointer whitespace-nowrap"
              >
                Gmail・メールを接続
              </button>
            </div>
          )}
        </div>
      )}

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
        /* MAIN 3-PANE WORKSPACE (Desktop: exact viewport-fit, Mobile: clean single-pane drilldown) */
        <div className="flex-1 min-h-0 flex flex-col lg:flex-row lg:overflow-hidden bg-white">
          {/* Left Folder Rail (Desktop) / Horizontal Scroll Tabs (Mobile) */}
          <aside className="shrink-0 lg:w-[196px] border-b lg:border-b-0 lg:border-r border-[#C4D0CA] bg-[#F8FAF9] lg:flex lg:flex-col lg:overflow-y-auto">
            <div className="flex lg:flex-col gap-1 p-2 overflow-x-auto lg:overflow-visible">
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
                return (
                  <button
                    key={item.key}
                    type="button"
                    onClick={() => {
                      setFolder(item.key);
                      setActiveLabel('');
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
                      void handleDropOnFolder(e, item.key);
                    }}
                    className={`h-9 px-3 rounded-[3px] text-[12px] font-bold flex items-center justify-between gap-2 whitespace-nowrap cursor-pointer shrink-0 transition-colors ${
                      isDropTarget
                        ? 'bg-[var(--brand-tint)] text-[var(--brand)] outline-2 outline-dashed outline-[var(--brand)] -outline-offset-2'
                        : active
                          ? 'bg-[var(--brand)] text-white'
                          : 'text-[#222222] hover:bg-[var(--brand-tint)]'
                    }`}
                  >
                    <span className="inline-flex items-center gap-2">
                      {getFolderIcon(item.key)}
                      <span>{item.label}</span>
                    </span>
                    {badge > 0 && (
                      <span
                        className={`text-[11px] tabular-nums px-1.5 rounded-[3px] ${
                          active && !isDropTarget ? 'bg-white/20 text-white' : 'text-[#222222]'
                        }`}
                      >
                        {badge}
                      </span>
                    )}
                  </button>
                );
              })}

              {/* Mobile label dropdown inline with folder tabs */}
              <select
                aria-label="ラベルで絞り込み"
                value={activeLabel}
                onChange={(e) => {
                  setActiveLabel(e.target.value);
                  setSelectedId(null);
                }}
                className="lg:hidden h-9 px-2 rounded-[3px] border border-[#C4D0CA] bg-white text-[12px] font-semibold text-[#222222] shrink-0"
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

            <div className="hidden lg:block px-2 pt-2 pb-3 border-t border-[#DCE3DF] space-y-1">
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

            <div className="hidden lg:block mt-auto px-3 py-2.5 border-t border-[#DCE3DF] space-y-1.5 text-[10px] text-[#666666]">
              <div>行を左のフォルダ・ラベルや上タブへドラッグ＆ドロップで整理できます</div>
              {account?.lastSyncedAt && (
                <div className="tabular-nums">最終同期: {formatMailDateTime(account.lastSyncedAt)}</div>
              )}
            </div>
          </aside>

          {/* Center Message List Pane */}
          <section
            className={`lg:w-[356px] xl:w-[412px] shrink-0 lg:min-h-0 lg:border-r border-[#C4D0CA] flex flex-col min-w-0 bg-white ${
              selectedMessage ? 'hidden lg:flex' : 'flex flex-1 lg:flex-none'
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

            {/* Mobile Search + Filters */}
            <div className="shrink-0 p-2.5 border-b border-[#DCE3DF] space-y-2">
              <form
                onSubmit={(e) => {
                  e.preventDefault();
                  setSearchQuery(searchInput.trim());
                }}
                className="flex lg:hidden items-center gap-1.5"
              >
                <div className="relative flex-1 min-w-0">
                  <Search className="w-3.5 h-3.5 text-[#666666] absolute left-2.5 top-1/2 -translate-y-1/2 pointer-events-none" />
                  <input
                    type="text"
                    value={searchInput}
                    onChange={(e) => setSearchInput(e.target.value)}
                    placeholder="件名・差出人・本文を検索"
                    className="glass-input w-full h-10 pl-8 pr-7 text-[13px] text-[#222222]"
                  />
                  {(searchInput || searchQuery) && (
                    <button
                      type="button"
                      aria-label="検索をクリア"
                      onClick={() => {
                        setSearchInput('');
                        setSearchQuery('');
                      }}
                      className="absolute right-2 top-1/2 -translate-y-1/2 text-[#666666] p-1 cursor-pointer"
                    >
                      ×
                    </button>
                  )}
                </div>
                <button
                  type="submit"
                  className="h-10 px-3 rounded-[3px] border border-[#9FB0A8] bg-white text-[12px] font-bold text-[#222222] cursor-pointer shrink-0"
                >
                  検索
                </button>
              </form>

              <div className="flex flex-wrap items-center justify-between gap-1.5">
                <label className="inline-flex items-center gap-1.5 text-[11px] font-semibold text-[#222222] cursor-pointer">
                  <input
                    type="checkbox"
                    checked={allChecked}
                    onChange={(e) =>
                      setCheckedIds(e.target.checked ? messages.map((m) => m.id) : [])
                    }
                    className="w-3.5 h-3.5 accent-[var(--brand)]"
                  />
                  全選択
                  <span className="text-[#666666] tabular-nums">({messages.length})</span>
                </label>
                <div className="flex items-center gap-1">
                  {folder === 'inbox' && !activeLabel && (
                    <button
                      type="button"
                      disabled={reclassifying}
                      onClick={() => void handleReclassifyInbox()}
                      className="h-7 px-2 rounded-[3px] border border-[#C4D0CA] bg-white hover:bg-[#F5F6F6] text-[11px] font-semibold text-[#222222] cursor-pointer disabled:opacity-60"
                      title="人が送ったメールだけ「メイン」、自動送信・通知は「新着・通知」へ再分類します"
                    >
                      {reclassifying ? '振分中...' : '自動振分'}
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={() => setFilterUnread((v) => !v)}
                    className={`h-7 px-2 rounded-[3px] border text-[11px] font-semibold cursor-pointer ${
                      filterUnread
                        ? 'border-[var(--brand)] bg-[var(--brand-tint)] text-[var(--brand)]'
                        : 'border-[#C4D0CA] bg-white text-[#222222]'
                    }`}
                  >
                    未読
                  </button>
                  <button
                    type="button"
                    onClick={() => setFilterAttachment((v) => !v)}
                    className={`h-7 px-2 rounded-[3px] border text-[11px] font-semibold inline-flex items-center gap-1 cursor-pointer ${
                      filterAttachment
                        ? 'border-[var(--brand)] bg-[var(--brand-tint)] text-[var(--brand)]'
                        : 'border-[#C4D0CA] bg-white text-[#222222]'
                    }`}
                  >
                    <Paperclip className="w-3 h-3" />
                    添付
                  </button>
                </div>
              </div>

              {folder === 'inbox' && !activeLabel && (
                <div className="text-[10px] text-[#666666] leading-snug">
                  {inboxTab === 'primary'
                    ? '人からの直接のメールのみ表示しています。自動送信やメルマガは「新着・通知」タブに分かれます。'
                    : inboxTab === 'updates'
                      ? '自動送信・メルマガ・通知メールです。重要な差出人はドラッグして「メイン」へ移動できます。'
                      : '受信トレイのすべてのメールを表示しています。'}
                </div>
              )}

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
                <div className="p-4 space-y-3">
                  {[1, 2, 3, 4, 5].map((n) => (
                    <div key={n} className="space-y-1.5">
                      <div className="h-4 w-1/2 skeleton-glass" />
                      <div className="h-4 w-5/6 skeleton-glass" />
                      <div className="h-3 w-2/3 skeleton-glass" />
                    </div>
                  ))}
                </div>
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
                      className={`group relative px-2.5 sm:px-3 py-3 cursor-pointer transition-colors flex gap-2 border-l-[3px] ${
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
                        <GripVertical
                          className="hidden sm:block w-3.5 h-3.5 text-[#C4D0CA] group-hover:text-[#666666] cursor-grab"
                          aria-hidden="true"
                        />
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
                        size="md"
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
                        <div className="mt-0.5 text-[12px] text-[#666666] line-clamp-1">
                          {msg.snippet}
                        </div>
                        <div className="mt-1 flex flex-wrap items-center gap-1">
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
            </div>
          </section>

          {/* Right Reading Pane */}
          <section
            className={`flex-1 min-w-0 lg:min-h-0 flex flex-col bg-white lg:overflow-hidden ${
              selectedMessage ? 'flex' : 'hidden lg:flex'
            }`}
          >
            {!selectedMessage ? (
              <div className="flex-1 flex flex-col items-center justify-center p-8 text-center text-[13px] text-[#666666] space-y-2">
                <Mail className="w-8 h-8 text-[#9FB0A8]" />
                <div>一覧からメールを選択すると内容が表示されます。</div>
                <div className="text-[11px] text-[#666666]">
                  ショートカット: c 新規 / r 返信 / s スター / a アーカイブ / j・k 移動 / / 検索
                </div>
              </div>
            ) : (
              <div className="flex-1 min-h-0 flex flex-col lg:overflow-hidden">
                {/* Action Bar + Header */}
                <div className="shrink-0 p-3 sm:p-4 border-b border-[#DCE3DF] space-y-3 bg-white">
                  <div className="flex flex-wrap items-center gap-1.5">
                    <button
                      type="button"
                      onClick={() => setSelectedId(null)}
                      className="lg:hidden h-10 px-3 rounded-[3px] border border-[#9FB0A8] text-[12px] font-bold text-[#222222] bg-white inline-flex items-center gap-1 cursor-pointer"
                    >
                      <ArrowLeft className="w-4 h-4" />
                      一覧へ戻る
                    </button>

                    <div className="flex flex-wrap items-center gap-1.5 lg:ml-0 ml-auto">
                      {selectedMessage.folder === 'drafts' ? (
                        <button
                          type="button"
                          onClick={() => openComposeFromDraft(selectedMessage)}
                          className="h-9 px-3 rounded-[3px] bg-[var(--brand)] text-white text-[12px] font-bold inline-flex items-center gap-1 cursor-pointer"
                        >
                          <PenSquare className="w-3.5 h-3.5" />
                          編集を続ける
                        </button>
                      ) : (
                        <>
                          <button
                            type="button"
                            onClick={() => openComposeReply(selectedMessage, false)}
                            className="h-9 px-2.5 rounded-[3px] border border-[#9FB0A8] bg-white hover:bg-[var(--brand-tint-soft)] text-[12px] font-bold text-[#222222] inline-flex items-center gap-1 cursor-pointer"
                          >
                            <Reply className="w-3.5 h-3.5" />
                            返信
                          </button>
                          <button
                            type="button"
                            onClick={() => openComposeReply(selectedMessage, true)}
                            className="hidden sm:inline-flex h-9 px-2.5 rounded-[3px] border border-[#9FB0A8] bg-white hover:bg-[var(--brand-tint-soft)] text-[12px] font-bold text-[#222222] items-center gap-1 cursor-pointer"
                          >
                            <ReplyAll className="w-3.5 h-3.5" />
                            全員
                          </button>
                          <button
                            type="button"
                            onClick={() => openComposeForward(selectedMessage)}
                            className="hidden sm:inline-flex h-9 px-2.5 rounded-[3px] border border-[#9FB0A8] bg-white hover:bg-[var(--brand-tint-soft)] text-[12px] font-bold text-[#222222] items-center gap-1 cursor-pointer"
                          >
                            <Forward className="w-3.5 h-3.5" />
                            転送
                          </button>
                        </>
                      )}
                      <button
                        type="button"
                        onClick={() => handleAddToCalendar(selectedMessage)}
                        className="h-9 px-2.5 rounded-[3px] border border-[#9FB0A8] bg-white hover:bg-[var(--brand-tint-soft)] text-[12px] font-bold text-[#222222] inline-flex items-center gap-1 cursor-pointer"
                        title="予定に追加"
                      >
                        <CalendarPlus className="w-3.5 h-3.5" />
                        <span className="hidden sm:inline">予定化</span>
                      </button>
                      <button
                        type="button"
                        onClick={() => setShowLabelEditor((v) => !v)}
                        className={`h-9 px-2.5 rounded-[3px] border text-[12px] font-bold inline-flex items-center gap-1 cursor-pointer ${
                          showLabelEditor
                            ? 'border-[var(--brand)] bg-[var(--brand-tint)] text-[var(--brand)]'
                            : 'border-[#9FB0A8] bg-white hover:bg-[#F5F6F6] text-[#222222]'
                        }`}
                        title="ラベル編集"
                      >
                        <Tag className="w-3.5 h-3.5" />
                        <span className="hidden sm:inline">ラベル</span>
                      </button>
                      <button
                        type="button"
                        onClick={() => void handleToggleRead(selectedMessage)}
                        className="hidden md:inline-flex h-9 px-2.5 rounded-[3px] border border-[#9FB0A8] bg-white hover:bg-[#F5F6F6] text-[12px] font-bold text-[#222222] items-center cursor-pointer"
                      >
                        {selectedMessage.isRead ? '未読' : '既読'}
                      </button>
                      {selectedMessage.folder !== 'archive' && selectedMessage.folder !== 'trash' && (
                        <button
                          type="button"
                          onClick={() => void handleMoveFolder(selectedMessage, 'archive')}
                          className="h-9 px-2.5 rounded-[3px] border border-[#9FB0A8] bg-white hover:bg-[#F5F6F6] text-[12px] font-bold text-[#222222] inline-flex items-center gap-1 cursor-pointer"
                          title="アーカイブ"
                        >
                          <Archive className="w-3.5 h-3.5" />
                          <span className="hidden md:inline">保管</span>
                        </button>
                      )}
                      {selectedMessage.folder === 'trash' ? (
                        <>
                          <button
                            type="button"
                            onClick={() => void handleMoveFolder(selectedMessage, 'inbox')}
                            className="h-9 px-2.5 rounded-[3px] border border-[#9FB0A8] bg-white hover:bg-[#F5F6F6] text-[12px] font-bold text-[#222222] cursor-pointer"
                          >
                            戻す
                          </button>
                          <button
                            type="button"
                            onClick={() => setDeleteTarget(selectedMessage)}
                            className="h-9 px-2.5 rounded-[3px] border border-[#C83232] bg-white hover:bg-[#FDF2F2] text-[12px] font-bold text-[#B02020] cursor-pointer"
                          >
                            完全削除
                          </button>
                        </>
                      ) : (
                        <button
                          type="button"
                          onClick={() => void handleMoveFolder(selectedMessage, 'trash')}
                          className="h-9 px-2.5 rounded-[3px] border border-[#9FB0A8] bg-white hover:bg-[#FDF2F2] hover:border-[#C83232] hover:text-[#B02020] text-[12px] font-bold text-[#222222] inline-flex items-center gap-1 cursor-pointer"
                          title="削除"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                          <span className="hidden md:inline">削除</span>
                        </button>
                      )}
                    </div>
                  </div>

                  <div className="flex items-start justify-between gap-3 pb-2.5 border-b border-[#E7ECE9]">
                    <h2 className="text-[20px] sm:text-[23px] font-bold leading-[1.35] text-[#111111] tracking-[-0.01em] break-words [overflow-wrap:anywhere] flex-1 min-w-0">
                      {selectedMessage.subject}
                    </h2>
                    <button
                      type="button"
                      onClick={() => void handleToggleStar(selectedMessage)}
                      aria-label={selectedMessage.isStarred ? 'スター解除' : 'スターを付ける'}
                      className="h-9 w-9 rounded-full hover:bg-[#F5F6F6] inline-flex items-center justify-center shrink-0 cursor-pointer"
                    >
                      <Star
                        className={`w-5 h-5 ${
                          selectedMessage.isStarred
                            ? 'fill-[#D97706] text-[#D97706]'
                            : 'text-[#9FB0A8]'
                        }`}
                      />
                    </button>
                  </div>

                  <div className="flex items-start gap-3">
                    <SenderAvatar
                      name={selectedMessage.fromName}
                      email={selectedMessage.fromEmail}
                      seed={selectedMessage.fromEmail || selectedMessage.fromName || 'mail'}
                      securityMeta={selectedMessage.securityMeta}
                      size="lg"
                    />
                    <div className="min-w-0 flex-1 space-y-1 text-[12px] text-[#222222]">
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <div className="flex flex-wrap items-center gap-1.5 min-w-0">
                          <span className="font-bold text-[13px] text-[#111111] break-all">
                            {selectedMessage.fromName || selectedMessage.fromEmail || '（不明）'}
                          </span>
                          {selectedMessage.fromName && selectedMessage.fromEmail && (
                            <span className="text-[11px] text-[#666666] break-all">
                              &lt;{selectedMessage.fromEmail}&gt;
                            </span>
                          )}
                        </div>
                        <span className="text-[#666666] tabular-nums shrink-0 text-[12px]">
                          {formatMailDateTime(selectedMessage.sentAt)}
                        </span>
                      </div>

                      <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-[#222222]">
                        <span className="truncate max-w-full text-[12px] text-[#555555]">
                          宛先: {selectedMessage.toEmails.join(', ') || '（なし）'}
                        </span>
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
                            className={`px-1.5 py-0.5 rounded-[3px] border text-[10px] font-bold cursor-pointer ${
                              selectedMessage.inboxCategory === 'primary'
                                ? 'border-[var(--brand)] bg-[var(--brand-tint-soft)] text-[var(--brand)]'
                                : 'border-[#C4D0CA] bg-[#F5F6F6] text-[#222222]'
                            }`}
                            title="クリックでメイン／新着・通知を切り替え"
                          >
                            {selectedMessage.inboxCategory === 'primary'
                              ? 'メイン → 新着へ移動'
                              : '新着・通知 → メインへ移動'}
                          </button>
                        )}
                        <button
                          type="button"
                          onClick={() => setShowFullHeaders((v) => !v)}
                          className="text-[11px] font-semibold text-[var(--brand)] hover:underline cursor-pointer"
                        >
                          {showFullHeaders ? '詳細を隠す' : 'ヘッダー'}
                        </button>
                        {selectedMessage.fromEmail && (
                          <button
                            type="button"
                            onClick={() =>
                              void handleQuickAddContact(
                                selectedMessage.fromName,
                                selectedMessage.fromEmail
                              )
                            }
                            className="text-[11px] font-semibold text-[var(--brand)] hover:underline inline-flex items-center gap-0.5 cursor-pointer"
                          >
                            <UserPlus className="w-3 h-3" />
                            連絡先登録
                          </button>
                        )}
                      </div>

                      {selectedMessage.labels.length > 0 && !showLabelEditor && (
                        <div className="flex flex-wrap gap-1 pt-0.5">
                          {selectedMessage.labels.map((lbl) => (
                            <span
                              key={lbl}
                              className="px-1.5 py-0.5 rounded-[3px] border border-[#C4D0CA] bg-[#F8FAF9] text-[10px] font-semibold text-[#222222]"
                            >
                              {lbl}
                            </span>
                          ))}
                        </div>
                      )}

                      {showSecurityDetails && selectedMessage.securityMeta && (
                        <MailSecurityDetailCard meta={selectedMessage.securityMeta} />
                      )}

                      {showFullHeaders && (
                        <div className="mt-1 p-2 rounded-[3px] border border-[#DCE3DF] bg-[#F8FAF9] text-[11px] text-[#222222] space-y-0.5">
                          {selectedMessage.ccEmails.length > 0 && (
                            <div className="break-all">CC: {selectedMessage.ccEmails.join(', ')}</div>
                          )}
                          {selectedMessage.messageId && (
                            <div className="break-all">Message-ID: {selectedMessage.messageId}</div>
                          )}
                          <div>フォルダ: {selectedMessage.folder}</div>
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

                {selectedMessage.attachments.length > 0 && (
                  <div className="shrink-0 px-4 py-2 border-b border-[#DCE3DF] bg-[#F8FAF9] flex flex-wrap items-center gap-1.5">
                    <span className="text-[11px] font-bold text-[#222222] mr-1">
                      添付（{selectedMessage.attachments.length}）:
                    </span>
                    {selectedMessage.attachments.map((att, idx) => (
                      <span
                        key={`${att.filename}-${idx}`}
                        className="px-2 py-0.5 rounded-[3px] border border-[#C4D0CA] bg-white text-[11px] text-[#222222] inline-flex items-center gap-1"
                      >
                        <Paperclip className="w-3 h-3" />
                        {att.filename}（{formatBytes(att.size)}）
                      </span>
                    ))}
                  </div>
                )}

                {selectedMessage.bodyHtml && (
                  <div className="shrink-0 px-4 py-1.5 border-b border-[#DCE3DF] bg-[#F8FAF9] flex flex-wrap items-center justify-between gap-2 text-[11px]">
                    <div className="inline-flex items-center rounded-[3px] border border-[#C4D0CA] bg-white overflow-hidden">
                      <button
                        type="button"
                        onClick={() => setViewHtmlMode('html')}
                        className={`h-6 px-2.5 font-bold inline-flex items-center gap-1 cursor-pointer ${
                          viewHtmlMode === 'html'
                            ? 'bg-[var(--brand)] text-white'
                            : 'text-[#222222] hover:bg-[#F5F6F6]'
                        }`}
                      >
                        <Code2 className="w-3 h-3" />
                        HTML表示
                      </button>
                      <button
                        type="button"
                        onClick={() => setViewHtmlMode('text')}
                        className={`h-6 px-2.5 font-bold border-l border-[#C4D0CA] cursor-pointer ${
                          viewHtmlMode === 'text'
                            ? 'bg-[var(--brand)] text-white'
                            : 'text-[#222222] hover:bg-[#F5F6F6]'
                        }`}
                      >
                        テキスト
                      </button>
                    </div>
                    {viewHtmlMode === 'html' && (
                      <button
                        type="button"
                        onClick={() => setAllowExternalImages((v) => !v)}
                        className="h-6 px-2 rounded-[3px] border border-[#C4D0CA] bg-white hover:bg-[#F5F6F6] text-[11px] font-semibold text-[#222222] inline-flex items-center gap-1 cursor-pointer"
                      >
                        {allowExternalImages ? (
                          <>
                            <ImageOff className="w-3 h-3 text-[#666666]" />
                            外部画像を隠す
                          </>
                        ) : (
                          <>
                            <ImageIcon className="w-3 h-3 text-[var(--brand)]" />
                            外部画像を表示
                          </>
                        )}
                      </button>
                    )}
                  </div>
                )}

                {selectedMessage.bodyHtml && viewHtmlMode === 'html' ? (
                  <div className="flex-1 min-h-0 flex flex-col bg-white overflow-hidden">
                    <SafeHtmlEmailFrame
                      html={selectedMessage.bodyHtml}
                      allowExternalImages={allowExternalImages}
                      title={selectedMessage.subject}
                    />
                  </div>
                ) : (
                  <div className="flex-1 min-h-0 p-4 sm:p-6 overflow-y-auto pb-20 lg:pb-6">
                    <LinkifiedPlainText text={selectedMessage.bodyText} />
                  </div>
                )}
              </div>
            )}
          </section>
        </div>
      )}

      {/* Mobile Floating Compose Button */}
      {!settingsOpen && !composeOpen && (
        <button
          type="button"
          onClick={openComposeNew}
          aria-label="新規メール作成"
          className="sm:hidden fixed bottom-5 right-5 z-30 h-12 px-4 rounded-[3px] bg-[var(--brand)] hover:bg-[var(--brand-dark)] text-white text-[13px] font-bold shadow-lg inline-flex items-center gap-1.5 cursor-pointer"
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

              <div className="shrink-0 space-y-1 relative">
                <div className="flex items-center justify-between">
                  <label htmlFor="compose-to" className="text-[12px] font-bold text-[#222222]">
                    宛先（To）
                  </label>
                  <button
                    type="button"
                    onClick={() => setShowCcBcc((prev) => !prev)}
                    className="text-[12px] font-semibold text-[var(--brand)] hover:underline cursor-pointer"
                  >
                    {showCcBcc ? 'CC/BCCを隠す' : 'CC/BCCを追加'}
                  </button>
                </div>
                <input
                  id="compose-to"
                  type="text"
                  value={composeTo}
                  onFocus={() => setShowRecipientSuggest(true)}
                  onBlur={() => setTimeout(() => setShowRecipientSuggest(false), 180)}
                  onChange={(e) => {
                    setComposeTo(e.target.value);
                    setShowRecipientSuggest(true);
                  }}
                  placeholder="name@example.jp（複数の場合はカンマ区切り）"
                  className="glass-input w-full h-10 sm:h-10 px-3 text-[13px] text-[#222222]"
                />
                {showRecipientSuggest && recipientSuggestions.length > 0 && (
                  <div className="absolute left-0 right-0 top-full mt-1 bg-white border border-[#9FB0A8] rounded-[3px] shadow-md z-20 divide-y divide-[#DCE3DF]">
                    {recipientSuggestions.map((s) => (
                      <button
                        key={s.email}
                        type="button"
                        onMouseDown={(e) => {
                          e.preventDefault();
                          const parts = composeTo
                            .split(/[,;]+/)
                            .map((p) => p.trim())
                            .filter(Boolean);
                          parts.pop();
                          parts.push(s.email);
                          setComposeTo(Array.from(new Set(parts)).join(', ') + ', ');
                          setShowRecipientSuggest(false);
                        }}
                        className="w-full px-3 py-2 text-left text-[12px] text-[#222222] hover:bg-[var(--brand-tint)] flex items-center justify-between gap-2 cursor-pointer"
                      >
                        <span className="font-bold truncate">{s.name || s.email}</span>
                        <span className="text-[#666666] truncate">{s.email}</span>
                      </button>
                    ))}
                  </div>
                )}
              </div>

              {showCcBcc && (
                <div className="shrink-0 grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <div className="space-y-1">
                    <label htmlFor="compose-cc" className="block text-[12px] font-bold text-[#222222]">
                      CC
                    </label>
                    <input
                      id="compose-cc"
                      type="text"
                      value={composeCc}
                      onChange={(e) => setComposeCc(e.target.value)}
                      className="glass-input w-full h-10 px-3 text-[13px] text-[#222222]"
                    />
                  </div>
                  <div className="space-y-1">
                    <label htmlFor="compose-bcc" className="block text-[12px] font-bold text-[#222222]">
                      BCC
                    </label>
                    <input
                      id="compose-bcc"
                      type="text"
                      value={composeBcc}
                      onChange={(e) => setComposeBcc(e.target.value)}
                      className="glass-input w-full h-10 px-3 text-[13px] text-[#222222]"
                    />
                  </div>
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
                  {composeAttachments.map((att, idx) => (
                    <span
                      key={`${att.filename}-${idx}`}
                      className="px-2 py-1 rounded-[3px] border border-[#C4D0CA] bg-[#F8FAF9] text-[11px] text-[#222222] inline-flex items-center gap-1.5"
                    >
                      <Paperclip className="w-3 h-3" />
                      <span>{att.filename}</span>
                      <button
                        type="button"
                        onClick={() =>
                          setComposeAttachments((prev) => prev.filter((_, i) => i !== idx))
                        }
                        className="text-[#B02020] cursor-pointer font-bold"
                        aria-label="添付解除"
                      >
                        ×
                      </button>
                    </span>
                  ))}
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
    </main>
  );
}
