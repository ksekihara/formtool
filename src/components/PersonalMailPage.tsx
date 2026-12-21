import { useCallback, useEffect, useState, type FormEvent } from 'react';
import {
  CalendarPlus,
  Forward,
  Inbox,
  Mail,
  PenSquare,
  RefreshCw,
  Reply,
  Search,
  Send,
  Settings,
  Star,
  Trash2,
  X,
} from 'lucide-react';
import { api } from '../lib/api';
import type {
  PersonalMailAccountView,
  PersonalMailCounts,
  PersonalMailFolder,
  PersonalMailMessage,
} from '../types/survey';

interface PersonalMailPageProps {
  token: string | null;
  onNavigate: (path: string) => void;
}

const FOLDER_ITEMS: Array<{ key: PersonalMailFolder; label: string }> = [
  { key: 'inbox', label: '受信トレイ' },
  { key: 'starred', label: 'スター付き' },
  { key: 'sent', label: '送信済み' },
  { key: 'drafts', label: '下書き' },
  { key: 'trash', label: 'ゴミ箱' },
];

const EMPTY_COUNTS: PersonalMailCounts = {
  inbox: 0,
  inboxUnread: 0,
  sent: 0,
  drafts: 0,
  trash: 0,
  starred: 0,
};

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

export function PersonalMailPage({ token, onNavigate }: PersonalMailPageProps) {
  const [account, setAccount] = useState<PersonalMailAccountView | null>(null);
  const [folder, setFolder] = useState<PersonalMailFolder>('inbox');
  const [searchInput, setSearchInput] = useState('');
  const [searchQuery, setSearchQuery] = useState('');
  const [messages, setMessages] = useState<PersonalMailMessage[]>([]);
  const [counts, setCounts] = useState<PersonalMailCounts>(EMPTY_COUNTS);
  const [selectedId, setSelectedId] = useState<string | null>(null);

  const [loading, setLoading] = useState(true);
  const [syncing, setSyncing] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  // Settings panel state
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [savingSettings, setSavingSettings] = useState(false);
  const [testingImap, setTestingImap] = useState(false);
  const [settingsMsg, setSettingsMsg] = useState<{ type: 'ok' | 'err'; text: string } | null>(null);
  const [cfgDisplayName, setCfgDisplayName] = useState('');
  const [cfgEmail, setCfgEmail] = useState('');
  const [cfgImapHost, setCfgImapHost] = useState('');
  const [cfgImapPort, setCfgImapPort] = useState('993');
  const [cfgImapSecure, setCfgImapSecure] = useState(true);
  const [cfgImapUser, setCfgImapUser] = useState('');
  const [cfgImapPass, setCfgImapPass] = useState('');
  const [cfgSmtpUseSystem, setCfgSmtpUseSystem] = useState(true);
  const [cfgSmtpHost, setCfgSmtpHost] = useState('');
  const [cfgSmtpPort, setCfgSmtpPort] = useState('587');
  const [cfgSmtpSecure, setCfgSmtpSecure] = useState(false);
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
  const [sending, setSending] = useState(false);
  const [savingDraft, setSavingDraft] = useState(false);
  const [composeError, setComposeError] = useState<string | null>(null);

  // Permanent delete confirm modal
  const [deleteTarget, setDeleteTarget] = useState<PersonalMailMessage | null>(null);
  const [deleting, setDeleting] = useState(false);

  const hydrateAccountForm = useCallback((acc: PersonalMailAccountView) => {
    setCfgDisplayName(acc.displayName || '');
    setCfgEmail(acc.emailAddress || '');
    setCfgImapHost(acc.imapHost || '');
    setCfgImapPort(String(acc.imapPort || 993));
    setCfgImapSecure(acc.imapSecure);
    setCfgImapUser(acc.imapUser || '');
    setCfgImapPass('');
    setCfgSmtpUseSystem(acc.smtpUseSystem);
    setCfgSmtpHost(acc.smtpHost || '');
    setCfgSmtpPort(String(acc.smtpPort || 587));
    setCfgSmtpSecure(acc.smtpSecure);
    setCfgSmtpUser(acc.smtpUser || '');
    setCfgSmtpPass('');
    setCfgSignature(acc.signature || '');
  }, []);

  const loadAccount = useCallback(async () => {
    const res = await api.getMailAccount(token);
    setAccount(res.account);
    hydrateAccountForm(res.account);
  }, [token, hydrateAccountForm]);

  const loadMessages = useCallback(
    async (targetFolder: PersonalMailFolder, query: string) => {
      const res = await api.getMailMessages(token, targetFolder, query);
      setMessages(res.messages);
      setCounts(res.counts);
      setSelectedId((prev) =>
        prev && res.messages.some((m) => m.id === prev) ? prev : null
      );
    },
    [token]
  );

  useEffect(() => {
    let active = true;
    setLoading(true);
    setError(null);
    Promise.all([loadAccount(), loadMessages(folder, searchQuery)])
      .catch((err) => {
        if (!active) return;
        setError(err instanceof Error ? err.message : 'メール情報の取得に失敗しました。');
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, []); // initial load

  useEffect(() => {
    if (loading) return;
    loadMessages(folder, searchQuery).catch((err) => {
      setError(err instanceof Error ? err.message : 'メール一覧の取得に失敗しました。');
    });
  }, [folder, searchQuery, loadMessages]);

  const selectedMessage = messages.find((m) => m.id === selectedId) ?? null;

  const handleSelectMessage = async (msg: PersonalMailMessage) => {
    setSelectedId(msg.id);
    setSettingsOpen(false);
    if (!msg.isRead) {
      try {
        await api.updateMailMessage(token, msg.id, { isRead: true });
        setMessages((prev) =>
          prev.map((item) => (item.id === msg.id ? { ...item, isRead: true } : item))
        );
        if (msg.folder === 'inbox') {
          setCounts((prev) => ({ ...prev, inboxUnread: Math.max(0, prev.inboxUnread - 1) }));
        }
      } catch {
        // ignore read update failure
      }
    }
  };

  const handleToggleStar = async (msg: PersonalMailMessage) => {
    const nextStar = !msg.isStarred;
    try {
      await api.updateMailMessage(token, msg.id, { isStarred: nextStar });
      await loadMessages(folder, searchQuery);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'スターの更新に失敗しました。');
    }
  };

  const handleToggleRead = async (msg: PersonalMailMessage) => {
    const nextRead = !msg.isRead;
    try {
      await api.updateMailMessage(token, msg.id, { isRead: nextRead });
      await loadMessages(folder, searchQuery);
    } catch (err) {
      setError(err instanceof Error ? err.message : '既読状態の更新に失敗しました。');
    }
  };

  const handleMoveFolder = async (
    msg: PersonalMailMessage,
    target: 'inbox' | 'sent' | 'drafts' | 'trash'
  ) => {
    try {
      await api.updateMailMessage(token, msg.id, { folder: target });
      setNotice(target === 'trash' ? 'ゴミ箱へ移動しました。' : 'フォルダを移動しました。');
      setSelectedId(null);
      await loadMessages(folder, searchQuery);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'メールの移動に失敗しました。');
    }
  };

  const handleConfirmPermanentDelete = async () => {
    if (!deleteTarget) return;
    setDeleting(true);
    try {
      await api.deleteMailMessage(token, deleteTarget.id);
      setDeleteTarget(null);
      setSelectedId(null);
      setNotice('メールを完全に削除しました。');
      await loadMessages(folder, searchQuery);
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
      const res = await api.syncMailInbox(token);
      setNotice(
        res.imported > 0
          ? `受信トレイを同期しました（新着 ${res.imported} 件）。`
          : '受信トレイは最新です（新着なし）。'
      );
      await Promise.all([loadAccount(), loadMessages(folder, searchQuery)]);
    } catch (err) {
      setError(err instanceof Error ? err.message : '受信トレイの同期に失敗しました。');
      await loadAccount().catch(() => undefined);
    } finally {
      setSyncing(false);
    }
  };

  const openComposeNew = () => {
    const sig = account?.signature?.trim() ? `\n\n--\n${account.signature.trim()}` : '';
    setComposeDraftId(undefined);
    setComposeInReplyTo(undefined);
    setComposeTo('');
    setComposeCc('');
    setComposeBcc('');
    setShowCcBcc(false);
    setComposeSubject('');
    setComposeBody(sig);
    setComposeError(null);
    setComposeOpen(true);
  };

  const openComposeReply = (msg: PersonalMailMessage) => {
    const sig = account?.signature?.trim() ? `\n\n--\n${account.signature.trim()}` : '';
    const subject = /^re:/i.test(msg.subject) ? msg.subject : `Re: ${msg.subject}`;
    const quoted = msg.bodyText
      .split('\n')
      .map((line) => `> ${line}`)
      .join('\n');
    setComposeDraftId(undefined);
    setComposeInReplyTo(msg.messageId || undefined);
    setComposeTo(msg.fromEmail);
    setComposeCc('');
    setComposeBcc('');
    setShowCcBcc(false);
    setComposeSubject(subject);
    setComposeBody(`${sig}\n\n${formatMailDateTime(msg.sentAt)} ${msg.fromEmail}:\n${quoted}`);
    setComposeError(null);
    setComposeOpen(true);
  };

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
    setComposeError(null);
    setComposeOpen(true);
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
      });
      setComposeOpen(false);
      setNotice('メールを送信しました。');
      await loadMessages(folder, searchQuery);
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
      await loadMessages(folder, searchQuery);
    } catch (err) {
      setComposeError(err instanceof Error ? err.message : '下書きの保存に失敗しました。');
    } finally {
      setSavingDraft(false);
    }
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
        imapSecure: cfgImapSecure,
        imapUser: cfgImapUser,
        imapPassword: cfgImapPass || undefined,
        smtpUseSystem: cfgSmtpUseSystem,
        smtpHost: cfgSmtpHost,
        smtpPort: Number(cfgSmtpPort) || 587,
        smtpSecure: cfgSmtpSecure,
        smtpUser: cfgSmtpUser,
        smtpPassword: cfgSmtpPass || undefined,
        signature: cfgSignature,
      });
      setAccount(res.account);
      hydrateAccountForm(res.account);
      setSettingsMsg({ type: 'ok', text: 'メールアカウント設定を保存しました。' });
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
        imapSecure: cfgImapSecure,
        imapUser: cfgImapUser,
        imapPassword: cfgImapPass || undefined,
      });
      setSettingsMsg({
        type: 'ok',
        text: `IMAP接続に成功しました（受信トレイ: ${res.messageCount} 件）。`,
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

  const handleAddToCalendar = (msg: PersonalMailMessage) => {
    try {
      const now = new Date();
      now.setMinutes(0, 0, 0);
      now.setHours(now.getHours() + 1);
      const end = new Date(now.getTime() + 60 * 60 * 1000);
      window.sessionStorage.setItem(
        'kikuform_calendar_prefill',
        JSON.stringify({
          title: msg.subject,
          description: `差出人: ${msg.fromName ? `${msg.fromName} <${msg.fromEmail}>` : msg.fromEmail}\n\n${msg.snippet}`,
          startAt: now.toISOString(),
          endAt: end.toISOString(),
          sourceMailId: msg.id,
        })
      );
    } catch {
      // ignore storage errors
    }
    onNavigate('/admin/calendar');
  };

  const getFolderCount = (key: PersonalMailFolder): number => {
    if (key === 'inbox') return counts.inboxUnread;
    if (key === 'starred') return counts.starred;
    if (key === 'sent') return counts.sent;
    if (key === 'drafts') return counts.drafts;
    return counts.trash;
  };

  const getFolderIcon = (key: PersonalMailFolder) => {
    if (key === 'inbox') return <Inbox className="w-4 h-4 shrink-0" />;
    if (key === 'starred') return <Star className="w-4 h-4 shrink-0" />;
    if (key === 'sent') return <Send className="w-4 h-4 shrink-0" />;
    if (key === 'drafts') return <PenSquare className="w-4 h-4 shrink-0" />;
    return <Trash2 className="w-4 h-4 shrink-0" />;
  };

  return (
    <main className="max-w-6xl mx-auto px-4 sm:px-6 lg:px-8 py-5 sm:py-6 bg-white space-y-5">
      {/* Header */}
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3 pb-4 border-b border-[#C4D0CA]">
        <div className="min-w-0">
          <h1 className="text-[20px] sm:text-[22px] font-bold text-[#222222] tracking-tight border-l-4 border-[var(--brand)] pl-3">
            個人メール
          </h1>
          <p className="mt-1 pl-3 text-[12px] text-[#222222]">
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
          <div className="flex items-center justify-between gap-3 pb-3 border-b border-[#DCE3DF]">
            <h2 className="text-[15px] font-bold text-[#222222]">
              個人メールアカウント設定（IMAP / SMTP）
            </h2>
            <button
              type="button"
              onClick={() => setSettingsOpen(false)}
              className="h-8 px-2.5 rounded-[3px] border border-[#9FB0A8] text-[12px] font-bold text-[#222222] bg-white hover:bg-[#F5F6F6] cursor-pointer"
            >
              閉じる
            </button>
          </div>

          {settingsMsg && (
            <div
              role="status"
              className={`px-3.5 py-2.5 rounded-[3px] border text-[13px] font-bold ${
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
          <div className="space-y-3 pt-2 border-t border-[#DCE3DF]">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h3 className="text-[13px] font-bold text-[#222222]">受信サーバー（IMAP）</h3>
              <button
                type="button"
                disabled={testingImap}
                onClick={() => void handleTestImap()}
                className="h-8 px-3 rounded-[3px] border border-[#9FB0A8] bg-white hover:bg-[#F5F6F6] text-[12px] font-bold text-[#222222] cursor-pointer disabled:opacity-60"
              >
                {testingImap ? '接続テスト中...' : 'IMAP接続テスト'}
              </button>
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-12 gap-3">
              <div className="sm:col-span-6 space-y-1">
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
              <div className="sm:col-span-3 space-y-1">
                <label htmlFor="imap-port" className="block text-[12px] font-semibold text-[#222222]">
                  ポート
                </label>
                <input
                  id="imap-port"
                  type="number"
                  value={cfgImapPort}
                  onChange={(e) => setCfgImapPort(e.target.value)}
                  className="glass-input w-full h-9 px-3 text-[13px] text-[#222222] tabular-nums"
                />
              </div>
              <div className="sm:col-span-3 flex items-end pb-1.5">
                <label className="inline-flex items-center gap-2 text-[12px] font-semibold text-[#222222] cursor-pointer">
                  <input
                    type="checkbox"
                    checked={cfgImapSecure}
                    onChange={(e) => setCfgImapSecure(e.target.checked)}
                    className="w-4 h-4 accent-[var(--brand)]"
                  />
                  SSL/TLSを使用
                </label>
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
                  placeholder="通常はメールアドレス"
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
          <div className="space-y-3 pt-2 border-t border-[#DCE3DF]">
            <h3 className="text-[13px] font-bold text-[#222222]">送信サーバー（SMTP）</h3>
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
                <div className="sm:col-span-6 space-y-1">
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
                <div className="sm:col-span-3 space-y-1">
                  <label htmlFor="personal-smtp-port" className="block text-[12px] font-semibold text-[#222222]">
                    ポート
                  </label>
                  <input
                    id="personal-smtp-port"
                    type="number"
                    value={cfgSmtpPort}
                    onChange={(e) => setCfgSmtpPort(e.target.value)}
                    className="glass-input w-full h-9 px-3 text-[13px] text-[#222222] tabular-nums"
                  />
                </div>
                <div className="sm:col-span-3 flex items-end pb-1.5">
                  <label className="inline-flex items-center gap-2 text-[12px] font-semibold text-[#222222] cursor-pointer">
                    <input
                      type="checkbox"
                      checked={cfgSmtpSecure}
                      onChange={(e) => setCfgSmtpSecure(e.target.checked)}
                      className="w-4 h-4 accent-[var(--brand)]"
                    />
                    SSL (465) を使用
                  </label>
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
                    placeholder={account?.hasSmtpPassword ? '••••••••' : 'パスワード'}
                    autoComplete="new-password"
                    className="glass-input w-full h-9 px-3 text-[13px] text-[#222222]"
                  />
                </div>
              </div>
            )}
          </div>

          {/* Signature */}
          <div className="space-y-1.5 pt-2 border-t border-[#DCE3DF]">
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
      <div className="border border-[#C4D0CA] rounded-[3px] bg-white overflow-hidden grid grid-cols-1 lg:grid-cols-12 min-h-[520px]">
        {/* Folder Nav */}
        <aside className="lg:col-span-2 border-b lg:border-b-0 lg:border-r border-[#C4D0CA] bg-[#F8FAF9] p-2">
          <div className="flex lg:flex-col gap-1 overflow-x-auto lg:overflow-visible">
            {FOLDER_ITEMS.map((item) => {
              const active = folder === item.key;
              const badge = getFolderCount(item.key);
              return (
                <button
                  key={item.key}
                  type="button"
                  onClick={() => {
                    setFolder(item.key);
                    setSelectedId(null);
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
        </aside>

        {/* Message List */}
        <section
          className={`lg:col-span-4 border-b lg:border-b-0 lg:border-r border-[#C4D0CA] flex flex-col min-w-0 ${
            selectedMessage ? 'hidden lg:flex' : 'flex'
          }`}
        >
          <form
            onSubmit={(e) => {
              e.preventDefault();
              setSearchQuery(searchInput.trim());
            }}
            className="p-2.5 border-b border-[#DCE3DF] flex items-center gap-1.5"
          >
            <div className="relative flex-1 min-w-0">
              <Search className="w-3.5 h-3.5 text-[#666666] absolute left-2.5 top-1/2 -translate-y-1/2 pointer-events-none" />
              <input
                type="text"
                value={searchInput}
                onChange={(e) => setSearchInput(e.target.value)}
                placeholder="件名・差出人・本文で検索"
                className="glass-input w-full h-9 pl-8 pr-2.5 text-[12px] text-[#222222]"
              />
            </div>
            <button
              type="submit"
              className="h-9 px-3 rounded-[3px] border border-[#9FB0A8] bg-white hover:bg-[#F5F6F6] text-[12px] font-bold text-[#222222] cursor-pointer shrink-0"
            >
              検索
            </button>
          </form>

          <div className="flex-1 overflow-y-auto divide-y divide-[#DCE3DF]">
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
                    className={`p-3 cursor-pointer transition-colors ${
                      isSelected
                        ? 'bg-[var(--brand-tint)]'
                        : !msg.isRead
                          ? 'bg-white hover:bg-[#F8FAF9]'
                          : 'bg-white hover:bg-[#F8FAF9]'
                    }`}
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span
                        className={`text-[12px] truncate ${
                          !msg.isRead ? 'font-bold text-[#222222]' : 'font-medium text-[#222222]'
                        }`}
                      >
                        {displayParty}
                      </span>
                      <div className="flex items-center gap-1.5 shrink-0">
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
            <div className="flex-1 flex flex-col items-center justify-center p-8 text-center text-[13px] text-[#666666]">
              <Mail className="w-8 h-8 mb-2 text-[#9FB0A8]" />
              一覧からメールを選択すると内容が表示されます。
            </div>
          ) : (
            <div className="flex-1 flex flex-col min-h-0">
              <div className="p-3 sm:p-4 border-b border-[#DCE3DF] space-y-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <button
                    type="button"
                    onClick={() => setSelectedId(null)}
                    className="lg:hidden h-8 px-2.5 rounded-[3px] border border-[#9FB0A8] text-[12px] font-bold text-[#222222] bg-white cursor-pointer"
                  >
                    一覧へ戻る
                  </button>
                  <div className="flex flex-wrap items-center gap-1.5 ml-auto">
                    {selectedMessage.folder === 'drafts' ? (
                      <button
                        type="button"
                        onClick={() => openComposeFromDraft(selectedMessage)}
                        className="h-8 px-2.5 rounded-[3px] bg-[var(--brand)] text-white text-[12px] font-bold inline-flex items-center gap-1 cursor-pointer"
                      >
                        <PenSquare className="w-3.5 h-3.5" />
                        編集を続ける
                      </button>
                    ) : (
                      <>
                        <button
                          type="button"
                          onClick={() => openComposeReply(selectedMessage)}
                          className="h-8 px-2.5 rounded-[3px] border border-[#9FB0A8] bg-white hover:bg-[var(--brand-tint-soft)] text-[12px] font-bold text-[#222222] inline-flex items-center gap-1 cursor-pointer"
                        >
                          <Reply className="w-3.5 h-3.5" />
                          返信
                        </button>
                        <button
                          type="button"
                          onClick={() => openComposeForward(selectedMessage)}
                          className="h-8 px-2.5 rounded-[3px] border border-[#9FB0A8] bg-white hover:bg-[var(--brand-tint-soft)] text-[12px] font-bold text-[#222222] inline-flex items-center gap-1 cursor-pointer"
                        >
                          <Forward className="w-3.5 h-3.5" />
                          転送
                        </button>
                      </>
                    )}
                    <button
                      type="button"
                      onClick={() => handleAddToCalendar(selectedMessage)}
                      className="h-8 px-2.5 rounded-[3px] border border-[#9FB0A8] bg-white hover:bg-[var(--brand-tint-soft)] text-[12px] font-bold text-[#222222] inline-flex items-center gap-1 cursor-pointer"
                    >
                      <CalendarPlus className="w-3.5 h-3.5" />
                      予定に追加
                    </button>
                    <button
                      type="button"
                      onClick={() => void handleToggleRead(selectedMessage)}
                      className="h-8 px-2.5 rounded-[3px] border border-[#9FB0A8] bg-white hover:bg-[#F5F6F6] text-[12px] font-bold text-[#222222] cursor-pointer"
                    >
                      {selectedMessage.isRead ? '未読にする' : '既読にする'}
                    </button>
                    {selectedMessage.folder === 'trash' ? (
                      <>
                        <button
                          type="button"
                          onClick={() => void handleMoveFolder(selectedMessage, 'inbox')}
                          className="h-8 px-2.5 rounded-[3px] border border-[#9FB0A8] bg-white hover:bg-[#F5F6F6] text-[12px] font-bold text-[#222222] cursor-pointer"
                        >
                          受信トレイへ戻す
                        </button>
                        <button
                          type="button"
                          onClick={() => setDeleteTarget(selectedMessage)}
                          className="h-8 px-2.5 rounded-[3px] border border-[#C83232] bg-white hover:bg-[#FDF2F2] text-[12px] font-bold text-[#B02020] cursor-pointer"
                        >
                          完全削除
                        </button>
                      </>
                    ) : (
                      <button
                        type="button"
                        onClick={() => void handleMoveFolder(selectedMessage, 'trash')}
                        className="h-8 px-2.5 rounded-[3px] border border-[#9FB0A8] bg-white hover:bg-[#FDF2F2] hover:border-[#C83232] hover:text-[#B02020] text-[12px] font-bold text-[#222222] cursor-pointer"
                      >
                        削除
                      </button>
                    )}
                  </div>
                </div>

                <h2 className="text-[17px] font-bold text-[#222222] break-words [overflow-wrap:anywhere]">
                  {selectedMessage.subject}
                </h2>
                <div className="space-y-1 text-[12px] text-[#222222]">
                  <div>
                    <span className="font-bold mr-2">差出人:</span>
                    <span>
                      {selectedMessage.fromName
                        ? `${selectedMessage.fromName} <${selectedMessage.fromEmail}>`
                        : selectedMessage.fromEmail || '（不明）'}
                    </span>
                  </div>
                  <div>
                    <span className="font-bold mr-2">宛先:</span>
                    <span>{selectedMessage.toEmails.join(', ') || '（なし）'}</span>
                  </div>
                  {selectedMessage.ccEmails.length > 0 && (
                    <div>
                      <span className="font-bold mr-2">CC:</span>
                      <span>{selectedMessage.ccEmails.join(', ')}</span>
                    </div>
                  )}
                  <div className="text-[#666666]">
                    {formatMailDateTime(selectedMessage.sentAt)}
                  </div>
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
                        className="px-2 py-1 rounded-[3px] border border-[#C4D0CA] bg-white text-[11px] text-[#222222]"
                      >
                        {att.filename}（{formatBytes(att.size)}）
                      </span>
                    ))}
                  </div>
                </div>
              )}

              <div className="flex-1 p-4 sm:p-5 overflow-y-auto whitespace-pre-wrap break-words [overflow-wrap:anywhere] text-[14px] text-[#222222] leading-[1.7]">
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

              <div className="space-y-1">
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
                  onChange={(e) => setComposeTo(e.target.value)}
                  placeholder="name@example.jp（複数の場合はカンマ区切り）"
                  className="glass-input w-full h-9 px-3 text-[13px] text-[#222222]"
                />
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
              「{deleteTarget.subject}」を完全に削除します。この操作は取り消せません。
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
