import { useEffect, useState, type FormEvent } from 'react';
import { AnimatePresence, motion } from 'motion/react';
import {
  AlertCircle,
  CheckCircle2,
  Eye,
  EyeOff,
  KeyRound,
  Loader2,
  Mail,
  Send,
  ShieldCheck,
  X,
} from 'lucide-react';
import { api } from '../lib/api';
import type { EmailFormat, SmtpSecurityMode, SmtpSettingsView } from '../types/survey';

export interface SmtpSettingsPanelProps {
  active?: boolean;
  token: string | null;
  onClose?: () => void;
  onStatusUpdated?: () => void;
}

export function SmtpSettingsPanel({
  active = true,
  token,
  onClose,
  onStatusUpdated,
}: SmtpSettingsPanelProps) {
  const [loading, setLoading] = useState(false);
  const [saving, setSaving] = useState(false);
  const [testing, setTesting] = useState(false);

  const [enabled, setEnabled] = useState(false);
  const [host, setHost] = useState('');
  const [port, setPort] = useState('587');
  const [security, setSecurity] = useState<SmtpSecurityMode>('starttls');
  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [hasPassword, setHasPassword] = useState(false);
  const [passwordUnreadable, setPasswordUnreadable] = useState(false);
  const [lastDeliveryError, setLastDeliveryError] = useState<{
    message: string;
    occurredAt: string;
  } | null>(null);
  const [clearPassword, setClearPassword] = useState(false);
  const [fromEmail, setFromEmail] = useState('');
  const [fromName, setFromName] = useState('関原賢樹　統計システム');
  const [recipientsText, setRecipientsText] = useState('');
  const [emailFormat, setEmailFormat] = useState<EmailFormat>('html');
  const [testRecipient, setTestRecipient] = useState('');

  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  useEffect(() => {
    if (!active) return;
    let mounted = true;
    setLoading(true);
    setError(null);
    setNotice(null);
    setPassword('');
    setShowPassword(false);
    setClearPassword(false);

    api
      .getSmtpSettings(token)
      .then((res) => {
        if (!mounted) return;
        const s: SmtpSettingsView = res.settings;
        setEnabled(s.enabled);
        setHost(s.host);
        setPort(String(s.port || 587));
        setSecurity(s.security);
        setUsername(s.username);
        setHasPassword(s.hasPassword);
        setPasswordUnreadable(Boolean(s.passwordUnreadable));
        setLastDeliveryError(s.lastDeliveryError ?? null);
        setFromEmail(s.fromEmail);
        setFromName(s.fromName || '関原賢樹　統計システム');
        setRecipientsText(s.defaultRecipients.join(', '));
        setEmailFormat(s.emailFormat === 'plain' ? 'plain' : 'html');
        setTestRecipient((prev) => prev || s.defaultRecipients[0] || s.fromEmail || '');
      })
      .catch((err) => {
        if (mounted) {
          setError(err instanceof Error ? err.message : 'SMTP設定の読み込みに失敗しました。');
        }
      })
      .finally(() => {
        if (mounted) setLoading(false);
      });

    return () => {
      mounted = false;
    };
  }, [active, token]);

  const buildPayload = () => ({
    enabled,
    host: host.trim(),
    port: Number(port) || (security === 'tls' ? 465 : 587),
    security,
    username: username.trim(),
    password: password || undefined,
    clearPassword,
    fromEmail: fromEmail.trim(),
    fromName: fromName.trim() || '関原賢樹　統計システム',
    defaultRecipients: recipientsText
      .split(/[,;\n\r\s]+/)
      .map((item) => item.trim())
      .filter(Boolean),
    emailFormat,
  });

  const handleSave = async (e: FormEvent) => {
    e.preventDefault();
    setError(null);
    setNotice(null);
    setSaving(true);
    try {
      const res = await api.saveSmtpSettings(token, buildPayload());
      setPort(String(res.settings.port));
      setSecurity(res.settings.security);
      setHasPassword(res.settings.hasPassword);
      setPasswordUnreadable(Boolean(res.settings.passwordUnreadable));
      setLastDeliveryError(res.settings.lastDeliveryError ?? null);
      setPassword('');
      setShowPassword(false);
      setClearPassword(false);
      setNotice(
        res.settings.enabled
          ? 'SMTP接続・認証を確認し、設定を暗号化して保存しました。'
          : 'SMTP設定を暗号化して保存しました。'
      );
      onStatusUpdated?.();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'SMTP設定の保存に失敗しました。');
    } finally {
      setSaving(false);
    }
  };

  const handleTestSend = async () => {
    setError(null);
    setNotice(null);
    const target = testRecipient.trim() || recipientsText.split(/[,;\s]+/)[0]?.trim() || '';
    if (!target) {
      setError('テスト送信先のメールアドレスを入力してください。');
      return;
    }
    setTesting(true);
    try {
      const res = await api.testSmtpSettings(token, {
        ...buildPayload(),
        testRecipient: target,
      });
      setLastDeliveryError(null);
      setNotice(
        `${res.recipient} 宛にテストメール（${emailFormat === 'plain' ? 'プレーンテキスト' : 'HTMLメール'}）を送信しました。`
      );
      onStatusUpdated?.();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'テスト送信に失敗しました。');
    } finally {
      setTesting(false);
    }
  };

  return (
    <div className="space-y-5">
      <div className="flex items-center justify-between gap-3 pb-4 border-b border-slate-200">
        <div className="flex items-center gap-3 min-w-0">
          <span className="w-10 h-10 rounded-xl bg-blue-50 border border-blue-200 flex items-center justify-center text-blue-700 shrink-0">
            <Mail className="w-5 h-5" aria-hidden="true" />
          </span>
          <div className="min-w-0">
            <h2 id="smtp-modal-title" className="text-lg font-bold text-slate-900">
              メール通知設定（SMTP）
            </h2>
            <p className="text-[13px] text-slate-700">
              回答受信時や共有招待時の通知メール設定と形式（HTML / プレーンテキスト）を管理します
            </p>
          </div>
        </div>
        {onClose && (
          <button
            type="button"
            onClick={onClose}
            aria-label="閉じる"
            className="min-w-[44px] min-h-[44px] flex items-center justify-center rounded-xl text-slate-600 hover:text-slate-900 hover:bg-slate-100 cursor-pointer shrink-0"
          >
            <X className="w-5 h-5" />
          </button>
        )}
      </div>

            {loading ? (
              <div className="py-12 flex items-center justify-center gap-2 text-sm font-semibold text-slate-700">
                <Loader2 className="w-5 h-5 animate-spin text-blue-700" aria-hidden="true" />
                <span>読み込み中...</span>
              </div>
            ) : (
              <form onSubmit={handleSave} className="space-y-4">
                {(passwordUnreadable || lastDeliveryError) && (
                  <div
                    role="alert"
                    className="p-3.5 rounded-xl border border-amber-300 bg-amber-50 text-sm font-semibold text-amber-950 flex items-start gap-2.5"
                  >
                    <AlertCircle className="w-4 h-4 text-amber-700 shrink-0 mt-0.5" aria-hidden="true" />
                    <div className="space-y-1">
                      {passwordUnreadable && (
                        <p>
                          保存済みSMTPパスワードを復号できませんでした。セキュリティ維持のため、SMTPパスワードを再入力して保存してください。
                        </p>
                      )}
                      {lastDeliveryError && (
                        <p>
                          前回の回答メール通知でエラーが発生しました: {lastDeliveryError.message}
                        </p>
                      )}
                    </div>
                  </div>
                )}

                <label className="glass-subcard rounded-xl p-4 flex items-center justify-between gap-3 cursor-pointer">
                  <div>
                    <div className="text-[15px] font-bold text-slate-900">
                      SMTP自動メール送信を有効にする
                    </div>
                    <div className="text-[13px] text-slate-700">
                      有効にすると、保存時に接続・認証を確認したうえで回答受信時にメール通知を送ります
                    </div>
                  </div>
                  <input
                    type="checkbox"
                    checked={enabled}
                    onChange={(e) => setEnabled(e.target.checked)}
                    className="w-5 h-5 rounded text-blue-600 shrink-0"
                  />
                </label>

                <div className="grid grid-cols-1 sm:grid-cols-12 gap-3">
                  <div className="sm:col-span-6">
                    <label
                      htmlFor="smtp-host"
                      className="block text-sm font-semibold text-slate-800 mb-1"
                    >
                      SMTPサーバー（ホスト名）
                    </label>
                    <input
                      id="smtp-host"
                      type="text"
                      value={host}
                      onChange={(e) => setHost(e.target.value)}
                      placeholder="例: smtp.gmail.com"
                      className="glass-input w-full h-11 px-3.5 rounded-xl text-sm font-notosans text-slate-900"
                    />
                  </div>
                  <div className="sm:col-span-3">
                    <label
                      htmlFor="smtp-security"
                      className="block text-sm font-semibold text-slate-800 mb-1"
                    >
                      通信暗号化
                    </label>
                    <select
                      id="smtp-security"
                      value={security}
                      onChange={(e) => {
                        const mode = e.target.value as SmtpSecurityMode;
                        setSecurity(mode);
                        if (mode === 'tls' && (port === '587' || port === '2525' || port === '25')) {
                          setPort('465');
                        } else if (mode === 'starttls' && port === '465') {
                          setPort('587');
                        } else if (mode === 'none' && port === '465') {
                          setPort('25');
                        }
                      }}
                      className="glass-input w-full h-11 px-3 rounded-xl text-sm font-semibold text-slate-900"
                    >
                      <option value="starttls">STARTTLS (TLS 1.2+)</option>
                      <option value="tls">SSL / TLS (TLS 1.2+)</option>
                      <option value="none">暗号化なし</option>
                    </select>
                  </div>
                  <div className="sm:col-span-3">
                    <label
                      htmlFor="smtp-port"
                      className="block text-sm font-semibold text-slate-800 mb-1"
                    >
                      ポート
                    </label>
                    <input
                      id="smtp-port"
                      type="number"
                      min={1}
                      max={65535}
                      value={port}
                      onChange={(e) => {
                        const nextPort = e.target.value;
                        setPort(nextPort);
                        const trimmed = nextPort.trim();
                        if (trimmed === '465') {
                          setSecurity('tls');
                        } else if (
                          (trimmed === '587' || trimmed === '2525') &&
                          security !== 'starttls'
                        ) {
                          setSecurity('starttls');
                        }
                      }}
                      className="glass-input w-full h-11 px-3 rounded-xl text-sm font-notosans tabular-nums text-slate-900"
                    />
                  </div>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <div>
                    <label
                      htmlFor="smtp-user"
                      className="block text-sm font-semibold text-slate-800 mb-1"
                    >
                      SMTPユーザー名
                    </label>
                    <input
                      id="smtp-user"
                      type="text"
                      autoComplete="off"
                      value={username}
                      onChange={(e) => setUsername(e.target.value)}
                      placeholder="name@example.com"
                      className="glass-input w-full h-11 px-3.5 rounded-xl text-sm font-notosans text-slate-900"
                    />
                  </div>
                  <div>
                    <div className="flex items-center justify-between mb-1">
                      <label
                        htmlFor="smtp-password"
                        className="text-sm font-semibold text-slate-800 flex items-center gap-1"
                      >
                        <KeyRound className="w-3.5 h-3.5 text-slate-600" aria-hidden="true" />
                        <span>SMTPパスワード</span>
                      </label>
                      {hasPassword && !clearPassword && (
                        <button
                          type="button"
                          onClick={() => {
                            setClearPassword(true);
                            setPassword('');
                          }}
                          className="text-[12px] font-semibold text-red-700 hover:underline cursor-pointer"
                        >
                          保存済みパスワードを削除
                        </button>
                      )}
                    </div>
                    <div className="relative">
                      <input
                        id="smtp-password"
                        type={showPassword ? 'text' : 'password'}
                        autoComplete="new-password"
                        value={password}
                        onChange={(e) => {
                          setPassword(e.target.value);
                          if (e.target.value) setClearPassword(false);
                        }}
                        placeholder={
                          clearPassword
                            ? 'パスワードは削除されます'
                            : passwordUnreadable
                              ? '再入力が必要です'
                              : hasPassword
                                ? '暗号化保存済み（変更時のみ入力）'
                                : 'SMTPパスワードを入力'
                        }
                        className="glass-input w-full h-11 pl-3.5 pr-11 rounded-xl text-sm text-slate-900"
                      />
                      <button
                        type="button"
                        onClick={() => setShowPassword((prev) => !prev)}
                        aria-label={showPassword ? 'パスワードを隠す' : 'パスワードを表示'}
                        className="absolute right-1.5 top-1/2 -translate-y-1/2 min-w-[36px] min-h-[36px] flex items-center justify-center rounded-xl text-slate-600 hover:text-slate-900 hover:bg-slate-100 cursor-pointer"
                      >
                        {showPassword ? (
                          <EyeOff className="w-4 h-4" aria-hidden="true" />
                        ) : (
                          <Eye className="w-4 h-4" aria-hidden="true" />
                        )}
                      </button>
                    </div>
                  </div>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <div>
                    <label
                      htmlFor="smtp-from-email"
                      className="block text-sm font-semibold text-slate-800 mb-1"
                    >
                      送信元メールアドレス
                    </label>
                    <input
                      id="smtp-from-email"
                      type="email"
                      value={fromEmail}
                      onChange={(e) => setFromEmail(e.target.value)}
                      placeholder="name@example.com"
                      className="glass-input w-full h-11 px-3.5 rounded-xl text-sm text-slate-900"
                    />
                  </div>
                  <div>
                    <label
                      htmlFor="smtp-from-name"
                      className="block text-sm font-semibold text-slate-800 mb-1"
                    >
                      送信元表示名
                    </label>
                    <input
                      id="smtp-from-name"
                      type="text"
                      value={fromName}
                      onChange={(e) => setFromName(e.target.value)}
                      placeholder="関原賢樹　統計システム"
                      className="glass-input w-full h-11 px-3.5 rounded-xl text-sm text-slate-900"
                    />
                  </div>
                </div>

                <div>
                  <label
                    htmlFor="smtp-recipients"
                    className="block text-sm font-semibold text-slate-800 mb-1"
                  >
                    通知先メールアドレス（複数指定時はカンマ区切り）
                  </label>
                  <input
                    id="smtp-recipients"
                    type="text"
                    value={recipientsText}
                    onChange={(e) => setRecipientsText(e.target.value)}
                    placeholder="name@example.com"
                    className="glass-input w-full h-11 px-3.5 rounded-xl text-sm font-notosans text-slate-900"
                  />
                </div>

                <div>
                  <span className="block text-sm font-semibold text-slate-800 mb-1.5">
                    送信メール形式
                  </span>
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                    {(
                      [
                        {
                          value: 'html' as const,
                          title: 'HTMLメール（デザイン付き）',
                          desc: '見やすいレイアウト＋テキスト代替を送信',
                        },
                        {
                          value: 'plain' as const,
                          title: 'プレーンテキスト',
                          desc: '装飾なしのシンプルなテキストのみを送信',
                        },
                      ]
                    ).map((opt) => {
                      const active = emailFormat === opt.value;
                      return (
                        <button
                          key={opt.value}
                          type="button"
                          onClick={() => setEmailFormat(opt.value)}
                          className={`p-3 rounded-lg border text-left transition-all cursor-pointer ${
                            active
                              ? 'border-[#005aa0] bg-[#f0f7ff] ring-1 ring-[#005aa0]/30'
                              : 'border-gray-200 bg-white hover:border-gray-300'
                          }`}
                        >
                          <div className="flex items-center gap-2">
                            <span
                              className={`w-4 h-4 rounded-full border flex items-center justify-center shrink-0 ${
                                active ? 'border-[#005aa0] bg-[#005aa0]' : 'border-gray-300 bg-white'
                              }`}
                            >
                              {active && <span className="w-1.5 h-1.5 rounded-full bg-white" />}
                            </span>
                            <span
                              className={`text-sm font-bold ${
                                active ? 'text-[#005aa0]' : 'text-slate-900'
                              }`}
                            >
                              {opt.title}
                            </span>
                          </div>
                          <p className="mt-1 pl-6 text-xs text-slate-600">{opt.desc}</p>
                        </button>
                      );
                    })}
                  </div>
                </div>

                <div className="glass-subcard rounded-xl p-4 space-y-2.5">
                  <div className="flex items-center gap-1.5 text-sm font-bold text-slate-900">
                    <ShieldCheck className="w-4 h-4 text-emerald-700" aria-hidden="true" />
                    <span>暗号化保護 ＆ テスト送信</span>
                  </div>
                  <div className="flex flex-col sm:flex-row gap-2">
                    <input
                      type="email"
                      value={testRecipient}
                      onChange={(e) => setTestRecipient(e.target.value)}
                      placeholder="name@example.com"
                      aria-label="テスト送信先メールアドレス"
                      className="glass-input flex-1 h-11 px-3.5 rounded-xl text-sm text-slate-900"
                    />
                    <button
                      type="button"
                      onClick={handleTestSend}
                      disabled={testing || saving}
                      className="min-h-[44px] px-4 rounded-xl text-sm font-bold text-slate-800 glass-subcard bg-white hover:bg-slate-50 inline-flex items-center justify-center gap-1.5 disabled:opacity-60 cursor-pointer whitespace-nowrap"
                    >
                      {testing ? (
                        <Loader2 className="w-4 h-4 animate-spin" aria-hidden="true" />
                      ) : (
                        <Send className="w-4 h-4 text-blue-700" aria-hidden="true" />
                      )}
                      <span>{testing ? '送信中...' : 'テストメール送信'}</span>
                    </button>
                  </div>
                </div>

                {error && (
                  <div
                    role="alert"
                    className="p-3.5 rounded-xl border border-red-300 bg-red-50 text-sm font-semibold text-red-800 flex items-center gap-2"
                  >
                    <AlertCircle className="w-4 h-4 shrink-0" aria-hidden="true" />
                    <span>{error}</span>
                  </div>
                )}

                {notice && (
                  <div
                    role="status"
                    className="p-3.5 rounded-xl border border-emerald-300 bg-emerald-50 text-sm font-semibold text-emerald-900 flex items-center gap-2"
                  >
                    <CheckCircle2 className="w-4 h-4 shrink-0" aria-hidden="true" />
                    <span>{notice}</span>
                  </div>
                )}

                <div className="flex items-center justify-end gap-2.5 pt-2 border-t border-slate-200">
                  {onClose && (
                    <button
                      type="button"
                      onClick={onClose}
                      className="min-h-[44px] px-4 text-sm font-semibold text-slate-800 glass-subcard rounded-xl hover:bg-white cursor-pointer"
                    >
                      閉じる
                    </button>
                  )}
                  <motion.button
                    type="submit"
                    whileTap={{ scale: 0.97 }}
                    disabled={saving}
                    className="min-h-[44px] px-5 text-sm font-bold text-white bg-[#005aa0] rounded-lg hover:bg-[#004a80] disabled:opacity-60 cursor-pointer"
                  >
                    {saving ? '暗号化して保存中...' : 'SMTP設定を保存する'}
                  </motion.button>
                </div>
              </form>
            )}
    </div>
  );
}

interface SmtpSettingsModalProps {
  open: boolean;
  token: string | null;
  onClose: () => void;
  onStatusUpdated?: () => void;
}

const EASE_OUT_EXPO: [number, number, number, number] = [0.16, 1, 0.3, 1];

export function SmtpSettingsModal({
  open,
  token,
  onClose,
  onStatusUpdated,
}: SmtpSettingsModalProps) {
  return (
    <AnimatePresence>
      {open && (
        <motion.div
          initial={{ opacity: 0 }}
          animate={{ opacity: 1 }}
          exit={{ opacity: 0 }}
          transition={{ duration: 0.18 }}
          className="fixed inset-0 z-50 bg-slate-900/50 flex items-end sm:items-center justify-center sm:p-4"
          role="dialog"
          aria-modal="true"
          aria-labelledby="smtp-modal-title"
        >
          <motion.div
            initial={{ opacity: 0, y: 36, scale: 0.98 }}
            animate={{ opacity: 1, y: 0, scale: 1 }}
            exit={{ opacity: 0, y: 28, scale: 0.98 }}
            transition={{ duration: 0.28, ease: EASE_OUT_EXPO }}
            className="bg-white border border-gray-200 shadow-xl rounded-t-2xl sm:rounded-xl max-w-2xl w-full max-h-[90dvh] overflow-y-auto p-5 sm:p-7 pb-safe"
          >
            <SmtpSettingsPanel
              active={open}
              token={token}
              onClose={onClose}
              onStatusUpdated={onStatusUpdated}
            />
          </motion.div>
        </motion.div>
      )}
    </AnimatePresence>
  );
}
