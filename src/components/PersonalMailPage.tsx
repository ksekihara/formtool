import { useCallback, useEffect, useMemo, useRef, useState, type FormEvent } from 'react';
import {
  Archive,
  BookOpen,
  CalendarPlus,
  CheckCheck,
  FileText,
  Forward,
  Inbox,
  Mail,
  MailOpen,
  Paperclip,
  PenSquare,
  Plus,
  RefreshCw,
  Reply,
  ReplyAll,
  Search,
  Send,
  Settings,
  Star,
  Tag,
  Trash2,
  UserPlus,
  X,
} from 'lucide-react';
import { api } from '../lib/api';
import type {
  MailSecurityMode,
  PersonalContact,
  PersonalMailAccountView,
  PersonalMailCounts,
  PersonalMailFolder,
  PersonalMailMessage,
  PersonalMailOutgoingAttachment,
  PersonalMailStorageFolder,
  PersonalMailTemplate,
} from '../types/survey';

interface PersonalMailPageProps {
  token: string | null;
  onNavigate: (path: string) => void;
}

const FOLDER_ITEMS: Array<{ key: PersonalMailFolder; label: string }> = [
  { key: 'inbox', label: '受信トレイ' },
  { key: 'unread', label: '未読' },
  { key: 'starred', label: 'スター付き' },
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
    hint: 'Googleアカウントで2段階認証を有効にし、「アプリパスワード」を発行して入力してください。',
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

  // Try matching YYYY年M月D日 HH:MM or M/D HH:MM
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

function getInitial(name: string, email: string): string {
  const src = (name || email || '?').trim();
  return src.charAt(0).toUpperCase();
}

export function PersonalMailPage({ token, onNavigate }: PersonalMailPageProps) {
  const [account, setAccount] = useState<PersonalMailAccountView | null>(null);
  const [folder, setFolder] = useState<PersonalMailFolder>('inbox');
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
  const [customLabelInput, setCustomLabelInput] = useState('');

  const [contacts, setContacts] = useState<PersonalContact[]>([]);
  const [templates, setTemplates] = useState<PersonalMailTemplate[]>([]);

  const [loading, setLoading] = useState(true);
  const [syncing, setSyncing] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [availableMailboxes, setAvailableMailboxes] = useState<string[]>(['INBOX']);

  // Settings panel state
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [providerHint, setProviderHint] = useState<string | null>(null);
  const [savingSettings, setSavingSettings] = useState(false);
  const [testingImap, setTestingImap] = useState(false);
  const [testingSmtp, setTestingSmtp] = useState(false);
  const [settingsMsg, setSettingsMsg] = useState<{ type: 'ok' | 'err'; text: string } | null>(null);
  const [smtpTestMsg, setSmtpTestMsg] = useState<{ type: 'ok' | 'err'; text: string } | null>(null);

  const [cfgDisplayName, setCfgDisplayName] = useState('');
  const [cfgEmail, setCfgEmail] = useState('');
  const [cfgImapHost, setCfgImapHost] = useState('');
  const [cfgImapPort, setCfgImapPort] = useState('993');
  const [cfgImapSecurity, setCfgImapSecurity] = useState<MailSecurityMode>('tls');
  const [cfgImapMailbox, setCfgImapMailbox] = useState('INBOX');
  const [cfgImapUser, setCfgImapUser] = useState('');
  const [cfgImapPass, setCfgImapPass] = useState('');
  const [cfgSmtpUseSystem, setCfgSmtpUseSystem] = useState(true);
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
    setCfgSignature(acc.signature || '');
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
      opts: { q: string; label: string; unreadOnly: boolean; hasAttachment: boolean }
    ) => {
      const res = await api.getMailMessages(token, targetFolder, opts);
      setMessages(res.messages);
      setCounts(res.counts);
      setLabelCounts(res.labelCounts || {});
      setSelectedId((prev) =>
        prev && res.messages.some((m) => m.id === prev) ? prev : null
      );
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
    }).catch((err) => {
      setError(err instanceof Error ? err.message : 'メール一覧の取得に失敗しました。');
    });
  }, [folder, searchQuery, activeLabel, filterUnread, filterAttachment, loadMessages]);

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
    });
  }, [folder, searchQuery, activeLabel, filterUnread, filterAttachment, loadMessages]);

  const selectedMessage = messages.find((m) => m.id === selectedId) ?? null;

  const handleSelectMessage = useCallback(
    async (msg: PersonalMailMessage) => {
      setSelectedId(msg.id);
      setShowFullHeaders(false);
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
      try {
        await api.updateMailMessage(token, msg.id, { folder: target });
        const msgLabel =
          target === 'trash'
            ? 'ゴミ箱へ移動しました。'
            : target === 'archive'
              ? 'アーカイブへ移動しました。'
              : 'フォルダを移動しました。';
        setNotice(msgLabel);
        setSelectedId(null);
        await refreshCurrent();
      } catch (err) {
        setError(err instanceof Error ? err.message : 'メールの移動に失敗しました。');
      }
    },
    [token, refreshCurrent]
  );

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

  const handleBulkAction = async (
    action: 'mark_read' | 'mark_unread' | 'star' | 'unstar' | 'move',
    targetFolder?: PersonalMailStorageFolder
  ) => {
    if (checkedIds.length === 0) return;
    try {
      const res = await api.bulkMailAction(token, {
        ids: checkedIds,
        action,
        folder: targetFolder,
      });
      setCheckedIds([]);
      setNotice(`${res.affected} 件のメールを更新しました。`);
      await refreshCurrent();
    } catch (err) {
      setError(err instanceof Error ? err.message : '一括操作に失敗しました。');
    }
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
      setNotice(
        res.imported > 0
          ? `受信トレイを同期しました（新着 ${res.imported} 件）${skipNote}。`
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

  const handleSendMail = async (e: FormEvent) => {
    e.preventDefault();
    setComposeError(null);
    setSending(true);
    try {
      await api.sendMailMessage(token, {
        to: composeTo,
        cc: composeCc || undefined,
        bcc: composeBcc || undefined,
        subject: composeSubject.trim(),
        bodyText: composeBody,
        inReplyTo: composeInReplyTo,
        draftId: composeDraftId,
        attachments: composeAttachments.length > 0 ? composeAttachments : undefined,
      });
      setComposeOpen(false);
      setComposeAttachments([]);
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
      const res = await api.saveMailDraft(token, {
        draftId: composeDraftId,
        to: composeTo,
        cc: composeCc || undefined,
        bcc: composeBcc || undefined,
        subject: composeSubject.trim(),
        bodyText: composeBody,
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

  const applyProviderPreset = (presetId: string) => {
    const preset = MAIL_PROVIDERS.find((p) => p.id === presetId);
    if (!preset) return;
    if (preset.imapHost) setCfgImapHost(preset.imapHost);
    setCfgImapPort(String(preset.imapPort));
    setCfgImapSecurity(preset.imapSecurity);
    setCfgSmtpUseSystem(false);
    if (preset.smtpHost) setCfgSmtpHost(preset.smtpHost);
    setCfgSmtpPort(String(preset.smtpPort));
    setCfgSmtpSecurity(preset.smtpSecurity);
    if (!cfgImapUser && cfgEmail) setCfgImapUser(cfgEmail);
    if (!cfgSmtpUser && cfgEmail) setCfgSmtpUser(cfgEmail);
    setProviderHint(preset.hint);
    setSettingsMsg(null);
    setSmtpTestMsg(null);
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
        smtpUser: cfgSmtpUser,
        smtpPassword: cfgSmtpPass || undefined,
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
        smtpUser: cfgSmtpUser,
        smtpPassword: cfgSmtpPass || undefined,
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
      .filter((item) => !query || item.email.toLowerCase().includes(query) || item.name.toLowerCase().includes(query))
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

  return (
    <main className="max-w-[1400px] mx-auto px-4 sm:px-6 lg:px-8 py-5 sm:py-6 bg-white space-y-4">
      {/* Header */}
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3 pb-4 border-b border-[#C4D0CA]">
        <div className="min-w-0">
          <h1 className="text-[20px] sm:text-[22px] font-bold text-[#222222] tracking-tight">
            個人メール
          </h1>
          <p className="mt-1 text-[12px] text-[#222222]">
            {account?.emailAddress || 'メールアドレス未設定'}
            {account?.lastSyncedAt && (
              <span className="ml-2 text-[#666666]">
                最終同期: {formatMailDateTime(account.lastSyncedAt)}
              </span>
            )}
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2 shrink-0">
          <button
            type="button"
            onClick={openComposeNew}
            className="h-9 px-3.5 rounded-[3px] bg-[var(--brand)] hover:bg-[var(--brand-dark)] text-white text-[12px] font-bold inline-flex items-center gap-1.5 cursor-pointer whitespace-nowrap"
          >
            <PenSquare className="w-3.5 h-3.5 shrink-0" />
            <span>新規作成</span>
          </button>
          <button
            type="button"
            disabled={syncing}
            onClick={() => void handleSync()}
            className="h-9 px-3.5 rounded-[3px] border border-[#9FB0A8] bg-white hover:bg-[var(--brand-tint-soft)] text-[12px] font-bold text-[#222222] inline-flex items-center gap-1.5 cursor-pointer whitespace-nowrap disabled:opacity-60"
          >
            <RefreshCw className={`w-3.5 h-3.5 shrink-0 ${syncing ? 'animate-spin' : ''}`} />
            <span>{syncing ? '同期中...' : '受信同期'}</span>
          </button>
          <button
            type="button"
            onClick={() => setContactsOpen(true)}
            className="h-9 px-3 rounded-[3px] border border-[#9FB0A8] bg-white hover:bg-[var(--brand-tint-soft)] text-[12px] font-bold text-[#222222] inline-flex items-center gap-1.5 cursor-pointer whitespace-nowrap"
          >
            <BookOpen className="w-3.5 h-3.5 shrink-0" />
            <span>連絡先</span>
          </button>
          <button
            type="button"
            onClick={() => setTemplatesOpen(true)}
            className="h-9 px-3 rounded-[3px] border border-[#9FB0A8] bg-white hover:bg-[var(--brand-tint-soft)] text-[12px] font-bold text-[#222222] inline-flex items-center gap-1.5 cursor-pointer whitespace-nowrap"
          >
            <FileText className="w-3.5 h-3.5 shrink-0" />
            <span>定型文</span>
          </button>
          <button
            type="button"
            onClick={() => setSettingsOpen((prev) => !prev)}
            className={`h-9 px-3.5 rounded-[3px] border text-[12px] font-bold inline-flex items-center gap-1.5 cursor-pointer whitespace-nowrap ${
              settingsOpen
                ? 'border-[var(--brand)] bg-[var(--brand-tint)] text-[var(--brand)]'
                : 'border-[#9FB0A8] bg-white hover:bg-[var(--brand-tint-soft)] text-[#222222]'
            }`}
          >
            <Settings className="w-3.5 h-3.5 shrink-0" />
            <span>メール設定</span>
          </button>
        </div>
      </div>

      {error && (
        <div
          role="alert"
          className="px-3.5 py-2.5 rounded-[3px] border border-[#C83232] bg-white text-[13px] font-bold text-[#B02020] flex items-start justify-between gap-3"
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
          className="px-3.5 py-2.5 rounded-[3px] border border-[var(--brand)] bg-[var(--brand-tint)] text-[13px] font-bold text-[var(--brand)] flex items-center justify-between gap-3"
        >
          <span>{notice}</span>
          <button
            type="button"
            onClick={() => setNotice(null)}
            className="text-[var(--brand)] cursor-pointer px-1 shrink-0"
            aria-label="閉じる"
          >
            ×
          </button>
        </div>
      )}

      {/* Persistent Last Sync Error Banner */}
      {!loading && account?.lastSyncError && !settingsOpen && (
        <div className="px-4 py-3 rounded-[3px] border border-[#C83232] bg-white flex flex-wrap items-center justify-between gap-3 text-[13px] text-[#222222]">
          <div className="min-w-0 flex-1">
            <div className="font-bold text-[#B02020]">前回の受信同期で接続エラーが発生しました</div>
            <div className="mt-0.5 text-[12px] text-[#222222] leading-relaxed">{account.lastSyncError}</div>
          </div>
          <button
            type="button"
            onClick={() => setSettingsOpen(true)}
            className="h-9 px-3 rounded-[3px] border border-[#C83232] text-[#B02020] bg-white hover:bg-[#FDF2F2] text-[12px] font-bold cursor-pointer whitespace-nowrap"
          >
            設定を修正
          </button>
        </div>
      )}

      {/* Unconfigured hint */}
      {!loading && account && !account.imapConfigured && !settingsOpen && (
        <div className="px-4 py-3 rounded-[3px] border border-[#C4D0CA] bg-white flex flex-wrap items-center justify-between gap-3 text-[13px] text-[#222222]">
          <div>
            外部メールを受信するには、<strong>「メール設定」</strong>からIMAPサーバー情報を登録してください。
            {account.smtpConfigured
              ? '（送信は現在利用できます）'
              : '（送信にはSMTP設定も必要です）'}
          </div>
          <button
            type="button"
            onClick={() => setSettingsOpen(true)}
            className="h-9 px-3 rounded-[3px] border border-[var(--brand)] text-[var(--brand)] bg-white hover:bg-[var(--brand-tint)] text-[12px] font-bold cursor-pointer whitespace-nowrap"
          >
            設定を開く
          </button>
        </div>
      )}

      {/* Mail Account Settings Panel */}
      {settingsOpen && (
        <form
          onSubmit={handleSaveSettings}
          className="border border-[#C4D0CA] rounded-[3px] bg-white p-4 sm:p-6 space-y-5"
        >
          <div className="flex flex-wrap items-center justify-between gap-3 pb-3 border-b border-[#DCE3DF]">
            <h2 className="text-[15px] font-bold text-[#222222]">
              個人メールアカウント設定（IMAP / SMTP）
            </h2>
            <button
              type="button"
              onClick={() => setSettingsOpen(false)}
              className="h-9 px-3 rounded-[3px] border border-[#9FB0A8] text-[12px] font-bold text-[#222222] bg-white hover:bg-[#F5F6F6] cursor-pointer"
            >
              閉じる
            </button>
          </div>

          {/* Provider Presets */}
          <div className="space-y-2">
            <div className="text-[12px] font-bold text-[#222222]">
              よく使うメールサービスから自動入力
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

          {settingsMsg && (
            <div
              role="status"
              className={`px-3.5 py-2.5 rounded-[3px] border text-[13px] font-bold leading-relaxed ${
                settingsMsg.type === 'ok'
                  ? 'border-[var(--brand)] bg-[var(--brand-tint)] text-[var(--brand)]'
                  : 'border-[#C83232] bg-white text-[#B02020]'
              }`}
            >
              {settingsMsg.text}
            </div>
          )}

          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            <div className="space-y-1.5">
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
            <div className="space-y-1.5">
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
                className="h-9 px-3.5 rounded-[3px] border border-[var(--brand)] bg-white hover:bg-[var(--brand-tint)] text-[12px] font-bold text-[var(--brand)] cursor-pointer disabled:opacity-60"
              >
                {testingImap ? '接続テスト中...' : 'IMAP接続テスト'}
              </button>
            </div>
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
                  <option value="tls">SSL / TLS（通常 993）</option>
                  <option value="starttls">STARTTLS（通常 143）</option>
                  <option value="none">暗号化なし（非推奨）</option>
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
                  IMAPパスワード {account?.hasImapPassword ? '（設定済み・変更時のみ入力）' : ''}
                </label>
                <input
                  id="imap-pass"
                  type="password"
                  value={cfgImapPass}
                  onChange={(e) => setCfgImapPass(e.target.value)}
                  placeholder={account?.hasImapPassword ? '••••••••' : 'パスワードまたはアプリパスワード'}
                  autoComplete="new-password"
                  className="glass-input w-full h-9 px-3 text-[13px] text-[#222222]"
                />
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
                className="h-9 px-3.5 rounded-[3px] border border-[var(--brand)] bg-white hover:bg-[var(--brand-tint)] text-[12px] font-bold text-[var(--brand)] cursor-pointer disabled:opacity-60"
              >
                {testingSmtp ? '接続テスト中...' : 'SMTP接続テスト'}
              </button>
            </div>

            {smtpTestMsg && (
              <div
                role="status"
                className={`px-3.5 py-2.5 rounded-[3px] border text-[13px] font-bold leading-relaxed ${
                  smtpTestMsg.type === 'ok'
                    ? 'border-[var(--brand)] bg-[var(--brand-tint)] text-[var(--brand)]'
                    : 'border-[#C83232] bg-white text-[#B02020]'
                }`}
              >
                {smtpTestMsg.text}
              </div>
            )}

            <div className="flex flex-wrap gap-4 text-[13px] text-[#222222]">
              <label className="inline-flex items-center gap-2 cursor-pointer">
                <input
                  type="radio"
                  name="smtp-mode"
                  checked={cfgSmtpUseSystem}
                  onChange={() => setCfgSmtpUseSystem(true)}
                  className="accent-[var(--brand)]"
                />
                <span>
                  システム共通SMTPを使用
                  {account?.systemFromEmail ? `（${account.systemFromEmail}）` : ''}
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
                <span>個人用SMTPサーバーを指定</span>
              </label>
            </div>

            {!cfgSmtpUseSystem && (
              <div className="grid grid-cols-1 sm:grid-cols-12 gap-3 pt-1">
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
                    <option value="tls">SSL / TLS（通常 465）</option>
                    <option value="starttls">STARTTLS（通常 587）</option>
                    <option value="none">暗号化なし（非推奨）</option>
                  </select>
                </div>
                <div className="sm:col-span-6 space-y-1">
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
                <div className="sm:col-span-6 space-y-1">
                  <label htmlFor="personal-smtp-pass" className="block text-[12px] font-semibold text-[#222222]">
                    SMTPパスワード {account?.hasSmtpPassword ? '（設定済み・変更時のみ入力）' : ''}
                  </label>
                  <input
                    id="personal-smtp-pass"
                    type="password"
                    value={cfgSmtpPass}
                    onChange={(e) => setCfgSmtpPass(e.target.value)}
                    placeholder={account?.hasSmtpPassword ? '••••••••' : 'パスワードまたはアプリパスワード'}
                    autoComplete="new-password"
                    className="glass-input w-full h-9 px-3 text-[13px] text-[#222222]"
                  />
                </div>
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

          <div className="flex justify-end gap-2 pt-2">
            <button
              type="submit"
              disabled={savingSettings}
              className="h-9 px-5 rounded-[3px] bg-[var(--brand)] hover:bg-[var(--brand-dark)] text-white text-[12px] font-bold cursor-pointer disabled:opacity-60"
            >
              {savingSettings ? '保存中...' : '設定を保存'}
            </button>
          </div>
        </form>
      )}

      {/* Main Mail Workspace */}
      <div className="border border-[#C4D0CA] rounded-[3px] bg-white overflow-hidden grid grid-cols-1 lg:grid-cols-12 min-h-[600px]">
        {/* Folder + Label Nav */}
        <aside className="lg:col-span-2 border-b lg:border-b-0 lg:border-r border-[#C4D0CA] bg-[#F8FAF9] p-2 space-y-4">
          <div className="flex lg:flex-col gap-1 overflow-x-auto lg:overflow-visible">
            {FOLDER_ITEMS.map((item) => {
              const active = folder === item.key && !activeLabel;
              const badge = getFolderCount(item.key);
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
                  className={`h-9 px-3 rounded-[3px] text-[12px] font-bold flex items-center justify-between gap-2 whitespace-nowrap cursor-pointer shrink-0 transition-colors ${
                    active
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
                        active ? 'bg-white/20 text-white' : 'text-[#222222]'
                      }`}
                    >
                      {badge}
                    </span>
                  )}
                </button>
              );
            })}
          </div>

          <div className="hidden lg:block pt-3 border-t border-[#DCE3DF] space-y-1">
            <div className="px-2 pb-1 text-[11px] font-bold text-[#666666] inline-flex items-center gap-1">
              <Tag className="w-3 h-3" />
              ラベル
            </div>
            {allLabels.map((lbl) => {
              const active = activeLabel === lbl;
              const cnt = labelCounts[lbl] || 0;
              return (
                <button
                  key={lbl}
                  type="button"
                  onClick={() => {
                    setActiveLabel(active ? '' : lbl);
                    setSelectedId(null);
                  }}
                  className={`w-full h-8 px-2.5 rounded-[3px] text-[12px] font-semibold flex items-center justify-between cursor-pointer ${
                    active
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
        </aside>

        {/* Message List */}
        <section
          className={`lg:col-span-4 border-b lg:border-b-0 lg:border-r border-[#C4D0CA] flex flex-col min-w-0 ${
            selectedMessage ? 'hidden lg:flex' : 'flex'
          }`}
        >
          <div className="p-2.5 border-b border-[#DCE3DF] space-y-2">
            <form
              onSubmit={(e) => {
                e.preventDefault();
                setSearchQuery(searchInput.trim());
              }}
              className="flex items-center gap-1.5"
            >
              <div className="relative flex-1 min-w-0">
                <Search className="w-3.5 h-3.5 text-[#666666] absolute left-2.5 top-1/2 -translate-y-1/2 pointer-events-none" />
                <input
                  ref={searchInputRef}
                  type="text"
                  value={searchInput}
                  onChange={(e) => setSearchInput(e.target.value)}
                  placeholder="検索（/ キー）"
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

            {/* Quick filter chips + select all */}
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
              </label>
              <div className="flex items-center gap-1">
                <button
                  type="button"
                  onClick={() => setFilterUnread((v) => !v)}
                  className={`h-7 px-2 rounded-[3px] border text-[11px] font-semibold cursor-pointer ${
                    filterUnread
                      ? 'border-[var(--brand)] bg-[var(--brand-tint)] text-[var(--brand)]'
                      : 'border-[#C4D0CA] bg-white text-[#222222]'
                  }`}
                >
                  未読のみ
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
                  添付あり
                </button>
              </div>
            </div>

            {/* Bulk actions bar */}
            {checkedIds.length > 0 && (
              <div className="p-1.5 rounded-[3px] border border-[var(--brand)] bg-[var(--brand-tint-soft)] flex flex-wrap items-center gap-1">
                <span className="text-[11px] font-bold text-[var(--brand)] px-1 tabular-nums">
                  {checkedIds.length}件選択
                </span>
                <button
                  type="button"
                  onClick={() => void handleBulkAction('mark_read')}
                  className="h-7 px-2 rounded-[3px] border border-[#9FB0A8] bg-white text-[11px] font-bold text-[#222222] inline-flex items-center gap-1 cursor-pointer"
                >
                  <CheckCheck className="w-3 h-3" />
                  既読
                </button>
                <button
                  type="button"
                  onClick={() => void handleBulkAction('star')}
                  className="h-7 px-2 rounded-[3px] border border-[#9FB0A8] bg-white text-[11px] font-bold text-[#222222] cursor-pointer"
                >
                  スター
                </button>
                <button
                  type="button"
                  onClick={() => void handleBulkAction('move', 'archive')}
                  className="h-7 px-2 rounded-[3px] border border-[#9FB0A8] bg-white text-[11px] font-bold text-[#222222] cursor-pointer"
                >
                  アーカイブ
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
                    onClick={() => void handleBulkAction('move', 'trash')}
                    className="h-7 px-2 rounded-[3px] border border-[#C83232] bg-white text-[11px] font-bold text-[#B02020] cursor-pointer"
                  >
                    削除
                  </button>
                )}
              </div>
            )}
          </div>

          <div className="flex-1 overflow-y-auto divide-y divide-[#DCE3DF] max-h-[640px]">
            {loading ? (
              <div className="p-4 space-y-3">
                {[1, 2, 3, 4].map((n) => (
                  <div key={n} className="space-y-1.5">
                    <div className="h-4 w-1/2 skeleton-glass" />
                    <div className="h-4 w-5/6 skeleton-glass" />
                    <div className="h-3 w-2/3 skeleton-glass" />
                  </div>
                ))}
              </div>
            ) : messages.length === 0 ? (
              <div className="p-8 text-center space-y-2">
                <Mail className="w-7 h-7 mx-auto text-[#8B9793]" />
                <p className="text-[13px] font-bold text-[#222222]">メールはありません</p>
                <p className="text-[12px] text-[#666666]">
                  {folder === 'inbox'
                    ? '「受信同期」または「新規作成」をご利用ください。'
                    : '条件に一致するメールはありません。'}
                </p>
              </div>
            ) : (
              messages.map((msg) => {
                const isSelected = msg.id === selectedId;
                const isChecked = checkedIds.includes(msg.id);
                const displayParty =
                  folder === 'sent' || folder === 'drafts'
                    ? msg.toEmails.join(', ') || '(宛先未設定)'
                    : msg.fromName || msg.fromEmail || '(差出人不明)';
                return (
                  <div
                    key={msg.id}
                    onClick={() => void handleSelectMessage(msg)}
                    role="button"
                    tabIndex={0}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter' || e.key === ' ') {
                        e.preventDefault();
                        void handleSelectMessage(msg);
                      }
                    }}
                    className={`p-3 cursor-pointer transition-colors flex gap-2.5 ${
                      isSelected ? 'bg-[var(--brand-tint)]' : 'bg-white hover:bg-[#F8FAF9]'
                    }`}
                  >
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
                      className="w-3.5 h-3.5 mt-1 shrink-0 accent-[var(--brand)] cursor-pointer"
                    />
                    <div className="min-w-0 flex-1">
                      <div className="flex items-center justify-between gap-2">
                        <span
                          className={`text-[12px] truncate ${
                            !msg.isRead ? 'font-bold text-[#222222]' : 'font-medium text-[#222222]'
                          }`}
                        >
                          {displayParty}
                        </span>
                        <div className="flex items-center gap-1 shrink-0">
                          {msg.attachments.length > 0 && (
                            <Paperclip className="w-3 h-3 text-[#666666]" aria-label="添付ファイルあり" />
                          )}
                          <span className="text-[11px] text-[#666666] tabular-nums">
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
                        className={`mt-1 text-[13px] truncate ${
                          !msg.isRead ? 'font-bold text-[#222222]' : 'font-normal text-[#222222]'
                        }`}
                      >
                        {!msg.isRead && (
                          <span
                            className="inline-block w-2 h-2 rounded-full bg-[var(--brand)] mr-1.5 align-middle"
                            aria-label="未読"
                          />
                        )}
                        {msg.subject}
                      </div>
                      <div className="mt-0.5 text-[12px] text-[#666666] truncate">{msg.snippet}</div>
                      {msg.labels.length > 0 && (
                        <div className="mt-1 flex flex-wrap gap-1">
                          {msg.labels.map((lbl) => (
                            <span
                              key={lbl}
                              className="px-1.5 py-0.5 rounded-[3px] border border-[#C4D0CA] bg-[#F8FAF9] text-[10px] font-semibold text-[#222222]"
                            >
                              {lbl}
                            </span>
                          ))}
                        </div>
                      )}
                    </div>
                  </div>
                );
              })
            )}
          </div>
        </section>

        {/* Detail Pane */}
        <section
          className={`lg:col-span-6 flex flex-col min-w-0 bg-white ${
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
            <div className="flex-1 flex flex-col min-h-0">
              <div className="p-3 sm:p-4 border-b border-[#DCE3DF] space-y-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <button
                    type="button"
                    onClick={() => setSelectedId(null)}
                    className="lg:hidden h-9 px-3 rounded-[3px] border border-[#9FB0A8] text-[12px] font-bold text-[#222222] bg-white cursor-pointer"
                  >
                    一覧へ戻る
                  </button>
                  <div className="flex flex-wrap items-center gap-1.5 ml-auto">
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
                          className="h-9 px-2.5 rounded-[3px] border border-[#9FB0A8] bg-white hover:bg-[var(--brand-tint-soft)] text-[12px] font-bold text-[#222222] inline-flex items-center gap-1 cursor-pointer"
                        >
                          <ReplyAll className="w-3.5 h-3.5" />
                          全員返信
                        </button>
                        <button
                          type="button"
                          onClick={() => openComposeForward(selectedMessage)}
                          className="h-9 px-2.5 rounded-[3px] border border-[#9FB0A8] bg-white hover:bg-[var(--brand-tint-soft)] text-[12px] font-bold text-[#222222] inline-flex items-center gap-1 cursor-pointer"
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
                    >
                      <CalendarPlus className="w-3.5 h-3.5" />
                      予定に追加
                    </button>
                    <button
                      type="button"
                      onClick={() => void handleToggleRead(selectedMessage)}
                      className="h-9 px-2.5 rounded-[3px] border border-[#9FB0A8] bg-white hover:bg-[#F5F6F6] text-[12px] font-bold text-[#222222] cursor-pointer"
                    >
                      {selectedMessage.isRead ? '未読' : '既読'}
                    </button>
                    {selectedMessage.folder !== 'archive' && selectedMessage.folder !== 'trash' && (
                      <button
                        type="button"
                        onClick={() => void handleMoveFolder(selectedMessage, 'archive')}
                        className="h-9 px-2.5 rounded-[3px] border border-[#9FB0A8] bg-white hover:bg-[#F5F6F6] text-[12px] font-bold text-[#222222] inline-flex items-center gap-1 cursor-pointer"
                      >
                        <Archive className="w-3.5 h-3.5" />
                        保管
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
                        className="h-9 px-2.5 rounded-[3px] border border-[#9FB0A8] bg-white hover:bg-[#FDF2F2] hover:border-[#C83232] hover:text-[#B02020] text-[12px] font-bold text-[#222222] cursor-pointer"
                      >
                        削除
                      </button>
                    )}
                  </div>
                </div>

                <h2 className="text-[17px] font-bold text-[#222222] break-words [overflow-wrap:anywhere]">
                  {selectedMessage.subject}
                </h2>

                <div className="flex items-start gap-3">
                  <div
                    className="w-9 h-9 rounded-[3px] bg-[var(--brand)] text-white text-[14px] font-bold flex items-center justify-center shrink-0"
                    aria-hidden="true"
                  >
                    {getInitial(selectedMessage.fromName, selectedMessage.fromEmail)}
                  </div>
                  <div className="min-w-0 flex-1 space-y-0.5 text-[12px] text-[#222222]">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <span className="font-bold">
                        {selectedMessage.fromName
                          ? `${selectedMessage.fromName} <${selectedMessage.fromEmail}>`
                          : selectedMessage.fromEmail || '（不明）'}
                      </span>
                      <span className="text-[#666666] tabular-nums">
                        {formatMailDateTime(selectedMessage.sentAt)}
                      </span>
                    </div>
                    <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-[#222222]">
                      <span className="truncate">
                        宛先: {selectedMessage.toEmails.join(', ') || '（なし）'}
                      </span>
                      <button
                        type="button"
                        onClick={() => setShowFullHeaders((v) => !v)}
                        className="text-[11px] font-semibold text-[var(--brand)] hover:underline cursor-pointer"
                      >
                        {showFullHeaders ? '詳細を隠す' : 'ヘッダー詳細'}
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
                          連絡先に追加
                        </button>
                      )}
                    </div>
                    {showFullHeaders && (
                      <div className="mt-1 p-2 rounded-[3px] border border-[#DCE3DF] bg-[#F8FAF9] text-[11px] text-[#222222] space-y-0.5">
                        {selectedMessage.ccEmails.length > 0 && (
                          <div>CC: {selectedMessage.ccEmails.join(', ')}</div>
                        )}
                        {selectedMessage.messageId && (
                          <div className="break-all">Message-ID: {selectedMessage.messageId}</div>
                        )}
                        <div>フォルダ: {selectedMessage.folder}</div>
                      </div>
                    )}
                  </div>
                </div>

                {/* Label Editor */}
                <div className="flex flex-wrap items-center gap-1.5 pt-1">
                  <span className="text-[11px] font-bold text-[#666666] inline-flex items-center gap-1 mr-1">
                    <Tag className="w-3 h-3" />
                    ラベル:
                  </span>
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
              </div>

              {selectedMessage.attachments.length > 0 && (
                <div className="px-4 py-2.5 border-b border-[#DCE3DF] bg-[#F8FAF9] space-y-1">
                  <div className="text-[11px] font-bold text-[#222222]">
                    添付ファイル（{selectedMessage.attachments.length}件）
                  </div>
                  <div className="flex flex-wrap gap-2">
                    {selectedMessage.attachments.map((att, idx) => (
                      <span
                        key={`${att.filename}-${idx}`}
                        className="px-2 py-1 rounded-[3px] border border-[#C4D0CA] bg-white text-[11px] text-[#222222] inline-flex items-center gap-1"
                      >
                        <Paperclip className="w-3 h-3" />
                        {att.filename}（{formatBytes(att.size)}）
                      </span>
                    ))}
                  </div>
                </div>
              )}

              <div className="flex-1 p-4 sm:p-5 overflow-y-auto whitespace-pre-wrap break-words [overflow-wrap:anywhere] text-[14px] text-[#222222] leading-[1.75]">
                {selectedMessage.bodyText || '（本文なし）'}
              </div>
            </div>
          )}
        </section>
      </div>

      {/* Compose Modal */}
      {composeOpen && (
        <div
          role="dialog"
          aria-modal="true"
          aria-label="メール作成"
          className="fixed inset-0 z-50 bg-black/45 flex items-end sm:items-center justify-center sm:p-4"
        >
          <form
            onSubmit={handleSendMail}
            className="w-full sm:max-w-2xl bg-white border border-[#9FB0A8] rounded-[3px] flex flex-col max-h-[92dvh] overflow-hidden"
          >
            <div className="h-12 px-4 border-b border-[#C4D0CA] bg-white flex items-center justify-between gap-2 shrink-0">
              <span className="text-[14px] font-bold text-[#222222]">
                {composeDraftId ? '下書きの編集' : '新規メール作成'}
              </span>
              <button
                type="button"
                onClick={() => setComposeOpen(false)}
                className="h-8 w-8 inline-flex items-center justify-center rounded-[3px] hover:bg-[#F5F6F6] text-[#222222] cursor-pointer"
                aria-label="閉じる"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="p-4 space-y-3 overflow-y-auto flex-1">
              {composeError && (
                <div
                  role="alert"
                  className="px-3 py-2 rounded-[3px] border border-[#C83232] bg-white text-[12px] font-bold text-[#B02020]"
                >
                  {composeError}
                </div>
              )}

              <div className="space-y-1 relative">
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
                  className="glass-input w-full h-9 px-3 text-[13px] text-[#222222]"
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
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <div className="space-y-1">
                    <label htmlFor="compose-cc" className="block text-[12px] font-bold text-[#222222]">
                      CC
                    </label>
                    <input
                      id="compose-cc"
                      type="text"
                      value={composeCc}
                      onChange={(e) => setComposeCc(e.target.value)}
                      className="glass-input w-full h-9 px-3 text-[13px] text-[#222222]"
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
                      className="glass-input w-full h-9 px-3 text-[13px] text-[#222222]"
                    />
                  </div>
                </div>
              )}

              <div className="space-y-1">
                <label htmlFor="compose-subject" className="block text-[12px] font-bold text-[#222222]">
                  件名
                </label>
                <input
                  id="compose-subject"
                  type="text"
                  value={composeSubject}
                  onChange={(e) => setComposeSubject(e.target.value)}
                  className="glass-input w-full h-9 px-3 text-[13px] text-[#222222]"
                />
              </div>

              {/* Quick Template Insert */}
              <div className="flex flex-wrap items-center gap-1.5">
                <span className="text-[11px] font-bold text-[#666666]">定型文挿入:</span>
                {[...QUICK_STARTER_TEMPLATES, ...templates].slice(0, 6).map((tpl, idx) => (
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

              <div className="space-y-1">
                <label htmlFor="compose-body" className="block text-[12px] font-bold text-[#222222]">
                  本文
                </label>
                <textarea
                  id="compose-body"
                  rows={10}
                  value={composeBody}
                  onChange={(e) => setComposeBody(e.target.value)}
                  className="glass-input w-full px-3 py-2 text-[13px] text-[#222222] leading-relaxed"
                />
              </div>

              {/* Outgoing Attachments */}
              <div className="space-y-1.5">
                <div className="flex flex-wrap items-center gap-2">
                  <input
                    ref={fileInputRef}
                    type="file"
                    multiple
                    className="hidden"
                    onChange={(e) => void handleAttachFiles(e.target.files)}
                  />
                  <button
                    type="button"
                    onClick={() => fileInputRef.current?.click()}
                    className="h-8 px-2.5 rounded-[3px] border border-[#9FB0A8] bg-white hover:bg-[#F5F6F6] text-[12px] font-bold text-[#222222] inline-flex items-center gap-1 cursor-pointer"
                  >
                    <Paperclip className="w-3.5 h-3.5" />
                    ファイルを添付（最大5件・5MB）
                  </button>
                </div>
                {composeAttachments.length > 0 && (
                  <div className="flex flex-wrap gap-1.5">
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
                )}
              </div>
            </div>

            <div className="p-3.5 border-t border-[#C4D0CA] bg-[#F8FAF9] flex flex-wrap items-center justify-end gap-2 shrink-0">
              <button
                type="button"
                disabled={savingDraft || sending}
                onClick={() => void handleSaveDraft()}
                className="h-9 px-3.5 rounded-[3px] border border-[#9FB0A8] bg-white hover:bg-[#F5F6F6] text-[12px] font-bold text-[#222222] cursor-pointer disabled:opacity-60"
              >
                {savingDraft ? '保存中...' : '下書き保存'}
              </button>
              <button
                type="button"
                disabled={sending}
                onClick={() => setComposeOpen(false)}
                className="h-9 px-3.5 rounded-[3px] border border-[#9FB0A8] bg-white hover:bg-[#F5F6F6] text-[12px] font-bold text-[#222222] cursor-pointer"
              >
                キャンセル
              </button>
              <button
                type="submit"
                disabled={sending || savingDraft}
                className="h-9 px-5 rounded-[3px] bg-[var(--brand)] hover:bg-[var(--brand-dark)] text-white text-[12px] font-bold inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-60"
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
          className="fixed inset-0 z-50 bg-black/45 flex items-center justify-center p-4"
        >
          <div className="w-full max-w-xl bg-white border border-[#9FB0A8] rounded-[3px] flex flex-col max-h-[88dvh] overflow-hidden">
            <div className="h-12 px-4 border-b border-[#C4D0CA] flex items-center justify-between shrink-0">
              <span className="text-[14px] font-bold text-[#222222]">連絡先帳</span>
              <button
                type="button"
                onClick={() => setContactsOpen(false)}
                className="h-8 w-8 inline-flex items-center justify-center hover:bg-[#F5F6F6] rounded-[3px] cursor-pointer"
                aria-label="閉じる"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <div className="p-4 space-y-4 overflow-y-auto">
              <form onSubmit={handleCreateContact} className="grid grid-cols-1 sm:grid-cols-12 gap-2">
                <input
                  type="text"
                  value={newContactName}
                  onChange={(e) => setNewContactName(e.target.value)}
                  placeholder="氏名"
                  className="glass-input sm:col-span-3 h-9 px-2.5 text-[12px] text-[#222222]"
                />
                <input
                  type="email"
                  required
                  value={newContactEmail}
                  onChange={(e) => setNewContactEmail(e.target.value)}
                  placeholder="メールアドレス"
                  className="glass-input sm:col-span-4 h-9 px-2.5 text-[12px] text-[#222222]"
                />
                <input
                  type="text"
                  value={newContactCompany}
                  onChange={(e) => setNewContactCompany(e.target.value)}
                  placeholder="所属（任意）"
                  className="glass-input sm:col-span-3 h-9 px-2.5 text-[12px] text-[#222222]"
                />
                <button
                  type="submit"
                  className="sm:col-span-2 h-9 rounded-[3px] bg-[var(--brand)] text-white text-[12px] font-bold cursor-pointer"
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
          className="fixed inset-0 z-50 bg-black/45 flex items-center justify-center p-4"
        >
          <div className="w-full max-w-xl bg-white border border-[#9FB0A8] rounded-[3px] flex flex-col max-h-[88dvh] overflow-hidden">
            <div className="h-12 px-4 border-b border-[#C4D0CA] flex items-center justify-between shrink-0">
              <span className="text-[14px] font-bold text-[#222222]">メール定型文の管理</span>
              <button
                type="button"
                onClick={() => setTemplatesOpen(false)}
                className="h-8 w-8 inline-flex items-center justify-center hover:bg-[#F5F6F6] rounded-[3px] cursor-pointer"
                aria-label="閉じる"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <div className="p-4 space-y-4 overflow-y-auto">
              <form onSubmit={handleCreateTemplate} className="space-y-2 border-b border-[#DCE3DF] pb-4">
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                  <input
                    type="text"
                    required
                    value={newTplTitle}
                    onChange={(e) => setNewTplTitle(e.target.value)}
                    placeholder="テンプレート名（例: ご請求案内）"
                    className="glass-input h-9 px-2.5 text-[12px] text-[#222222]"
                  />
                  <input
                    type="text"
                    value={newTplSubject}
                    onChange={(e) => setNewTplSubject(e.target.value)}
                    placeholder="既定の件名（任意）"
                    className="glass-input h-9 px-2.5 text-[12px] text-[#222222]"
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
                    className="h-9 px-4 rounded-[3px] bg-[var(--brand)] text-white text-[12px] font-bold cursor-pointer"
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
