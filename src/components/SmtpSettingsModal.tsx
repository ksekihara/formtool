import { useEffect, useState, type FormEvent } from 'react';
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
  const [fromName, setFromName] = useState('関原賢樹　集計システム');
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
        setFromName(s.fromName || '関原賢樹　集計システム');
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
    fromName: fromName.trim() || '関原賢樹　集計システム',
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
      <div className="flex items-center justify-between gap-3 pb-3 border-b border-[#BCC6C2]">
        <h2 id="smtp-modal-title" className="text-[16px] font-bold text-[#222222]">
          メール通知設定（SMTP）
        </h2>
        {onClose && (
          <button
            type="button"
            onClick={onClose}
            aria-label="閉じる"
            className="h-8 px-3 rounded-[3px] border border-[#8B9793] bg-white text-[12px] font-bold text-[#222222] hover:bg-[#ECEFEE] cursor-pointer shrink-0"
          >
            閉じる
          </button>
        )}
      </div>

      {loading ? (
        <div className="py-12 text-center text-[13px] text-[#4A5250]">
          読み込み中...
        </div>
      ) : (
        <form onSubmit={handleSave} className="space-y-4">
          {(passwordUnreadable || lastDeliveryError) && (
            <div
              role="alert"
              className="px-3.5 py-2.5 rounded-[3px] border border-[#E5C98B] bg-[#FFF9EE] text-[13px] font-bold text-[#8A5A00] space-y-1"
            >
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
          )}

          <label className="border border-[#A8B3AF] bg-[#F9FAFA] rounded-[3px] px-4 py-3 flex items-center justify-between gap-3 cursor-pointer">
            <span className="text-[13px] font-bold text-[#222222]">
              SMTP自動メール送信を有効にする
            </span>
            <input
              type="checkbox"
              checked={enabled}
              onChange={(e) => setEnabled(e.target.checked)}
              className="w-4 h-4 accent-[var(--brand)] rounded-[3px] shrink-0"
            />
          </label>

          <div className="grid grid-cols-1 sm:grid-cols-12 gap-3">
            <div className="sm:col-span-6">
              <label htmlFor="smtp-host" className="block text-[12px] font-bold text-[#222222] mb-1">
                SMTPサーバー（ホスト名）
              </label>
              <input
                id="smtp-host"
                type="text"
                value={host}
                onChange={(e) => setHost(e.target.value)}
                placeholder="例: smtp.gmail.com"
                className="glass-input w-full h-9 px-3 rounded-[3px] text-[13px] font-notosans text-[#222222] placeholder:text-[#666666]"
              />
            </div>
            <div className="sm:col-span-3">
              <label htmlFor="smtp-security" className="block text-[12px] font-bold text-[#222222] mb-1">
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
                className="glass-input w-full h-9 px-2.5 rounded-[3px] text-[13px] text-[#222222]"
              >
                <option value="starttls">STARTTLS (TLS 1.2+)</option>
                <option value="tls">SSL / TLS (TLS 1.2+)</option>
                <option value="none">暗号化なし</option>
              </select>
            </div>
            <div className="sm:col-span-3">
              <label htmlFor="smtp-port" className="block text-[12px] font-bold text-[#222222] mb-1">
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
                className="glass-input w-full h-9 px-3 rounded-[3px] text-[13px] font-notosans tabular-nums text-[#222222]"
              />
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <label htmlFor="smtp-user" className="block text-[12px] font-bold text-[#222222] mb-1">
                SMTPユーザー名
              </label>
              <input
                id="smtp-user"
                type="text"
                autoComplete="off"
                value={username}
                onChange={(e) => setUsername(e.target.value)}
                placeholder="name@example.com"
                className="glass-input w-full h-9 px-3 rounded-[3px] text-[13px] font-notosans text-[#222222] placeholder:text-[#666666]"
              />
            </div>
            <div>
              <div className="flex items-center justify-between mb-1">
                <label htmlFor="smtp-password" className="text-[12px] font-bold text-[#222222]">
                  SMTPパスワード
                </label>
                {hasPassword && !clearPassword && (
                  <button
                    type="button"
                    onClick={() => {
                      setClearPassword(true);
                      setPassword('');
                    }}
                    className="text-[12px] font-bold text-[#B42323] hover:underline cursor-pointer"
                  >
                    保存済みパスワードを削除
                  </button>
                )}
              </div>
              <div className="flex gap-1.5">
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
                  className="glass-input flex-1 h-9 px-3 rounded-[3px] text-[13px] text-[#222222] placeholder:text-[#666666]"
                />
                <button
                  type="button"
                  onClick={() => setShowPassword((prev) => !prev)}
                  className="h-9 px-3 rounded-[3px] border border-[#8B9793] bg-white text-[12px] font-bold text-[#222222] hover:bg-[#ECEFEE] cursor-pointer whitespace-nowrap"
                >
                  {showPassword ? '隠す' : '表示'}
                </button>
              </div>
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <label htmlFor="smtp-from-email" className="block text-[12px] font-bold text-[#222222] mb-1">
                送信元メールアドレス
              </label>
              <input
                id="smtp-from-email"
                type="email"
                value={fromEmail}
                onChange={(e) => setFromEmail(e.target.value)}
                placeholder="name@example.com"
                className="glass-input w-full h-9 px-3 rounded-[3px] text-[13px] text-[#222222] placeholder:text-[#666666]"
              />
            </div>
            <div>
              <label htmlFor="smtp-from-name" className="block text-[12px] font-bold text-[#222222] mb-1">
                送信元表示名
              </label>
              <input
                id="smtp-from-name"
                type="text"
                value={fromName}
                onChange={(e) => setFromName(e.target.value)}
                placeholder="関原賢樹　集計システム"
                className="glass-input w-full h-9 px-3 rounded-[3px] text-[13px] text-[#222222] placeholder:text-[#666666]"
              />
            </div>
          </div>

          <div>
            <label htmlFor="smtp-recipients" className="block text-[12px] font-bold text-[#222222] mb-1">
              通知先メールアドレス（複数指定時はカンマ区切り）
            </label>
            <input
              id="smtp-recipients"
              type="text"
              value={recipientsText}
              onChange={(e) => setRecipientsText(e.target.value)}
              placeholder="name@example.com"
              className="glass-input w-full h-9 px-3 rounded-[3px] text-[13px] font-notosans text-[#222222] placeholder:text-[#666666]"
            />
          </div>

          <div>
            <span className="block text-[12px] font-bold text-[#222222] mb-1.5">
              送信メール形式
            </span>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
              {(
                [
                  { value: 'html' as const, title: 'HTMLメール（デザイン付き）' },
                  { value: 'plain' as const, title: 'プレーンテキスト' },
                ]
              ).map((opt) => {
                const active = emailFormat === opt.value;
                return (
                  <button
                    key={opt.value}
                    type="button"
                    onClick={() => setEmailFormat(opt.value)}
                    className={`p-3 rounded-[3px] border text-left cursor-pointer ${
                      active
                        ? 'border-[var(--brand)] bg-[var(--brand-tint)]'
                        : 'border-[#BCC6C2] bg-white hover:bg-[#F9FAFA]'
                    }`}
                  >
                    <div className="flex items-center gap-2">
                      <span
                        className={`w-4 h-4 rounded-full border flex items-center justify-center shrink-0 ${
                          active ? 'border-[var(--brand)] bg-[var(--brand)]' : 'border-[#8B9793] bg-white'
                        }`}
                      >
                        {active && <span className="w-1.5 h-1.5 rounded-full bg-white" />}
                      </span>
                      <span className={`text-[13px] font-bold ${active ? 'text-[var(--brand)]' : 'text-[#222222]'}`}>
                        {opt.title}
                      </span>
                    </div>
                  </button>
                );
              })}
            </div>
          </div>

          <div className="border border-[#A8B3AF] bg-[#F9FAFA] rounded-[3px] p-4 space-y-2.5">
            <div className="text-[13px] font-bold text-[#222222] border-l-4 border-[var(--brand)] pl-2">
              暗号化保護・テスト送信
            </div>
            <div className="flex flex-col sm:flex-row gap-2">
              <input
                type="email"
                value={testRecipient}
                onChange={(e) => setTestRecipient(e.target.value)}
                placeholder="name@example.com"
                aria-label="テスト送信先メールアドレス"
                className="glass-input flex-1 h-9 px-3 rounded-[3px] text-[13px] text-[#222222] placeholder:text-[#666666]"
              />
              <button
                type="button"
                onClick={handleTestSend}
                disabled={testing || saving}
                className="h-9 px-4 rounded-[3px] text-[12px] font-bold text-[#222222] bg-white border border-[#8B9793] hover:bg-[#ECEFEE] disabled:opacity-60 cursor-pointer whitespace-nowrap"
              >
                {testing ? '送信中...' : 'テストメール送信'}
              </button>
            </div>
          </div>

          {error && (
            <div
              role="alert"
              className="px-3.5 py-2.5 rounded-[3px] border border-[#C83232] bg-[#FDF2F2] text-[13px] font-bold text-[#B42323]"
            >
              {error}
            </div>
          )}

          {notice && (
            <div
              role="status"
              className="px-3.5 py-2.5 rounded-[3px] border border-[#16835B] bg-[#EEF8F4] text-[13px] font-bold text-[#16835B]"
            >
              {notice}
            </div>
          )}

          <div className="flex items-center justify-end gap-2 pt-3 border-t border-[#D9DEDC]">
            {onClose && (
              <button
                type="button"
                onClick={onClose}
                className="h-9 px-4 text-[13px] font-bold text-[#222222] bg-white border border-[#8B9793] rounded-[3px] hover:bg-[#ECEFEE] cursor-pointer"
              >
                閉じる
              </button>
            )}
            <button
              type="submit"
              disabled={saving}
              className="h-9 px-5 text-[13px] font-bold text-white bg-[var(--brand)] rounded-[3px] hover:bg-[var(--brand-dark)] disabled:opacity-60 cursor-pointer"
            >
              {saving ? '暗号化して保存中...' : 'SMTP設定を保存する'}
            </button>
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

export function SmtpSettingsModal({
  open,
  token,
  onClose,
  onStatusUpdated,
}: SmtpSettingsModalProps) {
  if (!open) return null;
  return (
    <div
      className="fixed inset-0 z-50 bg-black/45 flex items-end sm:items-center justify-center sm:p-4"
      role="dialog"
      aria-modal="true"
      aria-labelledby="smtp-modal-title"
      onMouseDown={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div className="bg-white border border-[#D9DEDC] shadow-[0_8px_24px_rgba(0,0,0,0.12)] rounded-[3px] max-w-2xl w-full max-h-[90dvh] overflow-y-auto p-4 sm:p-6 pb-safe">
        <SmtpSettingsPanel
          active={open}
          token={token}
          onClose={onClose}
          onStatusUpdated={onStatusUpdated}
        />
      </div>
    </div>
  );
}
