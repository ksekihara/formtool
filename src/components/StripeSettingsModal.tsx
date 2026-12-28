import { useEffect, useState, type FormEvent } from 'react';
import { api } from '../lib/api';
import type { ReceiptIssuerInfo, StripeMode, StripeSettingsView } from '../types/survey';

export interface StripeSettingsPanelProps {
  active?: boolean;
  token: string | null;
  publicOriginHint?: string;
  onClose?: () => void;
  onStatusUpdated?: (summary?: StripeSettingsView) => void;
}

export function StripeSettingsPanel({
  active = true,
  token,
  publicOriginHint,
  onClose,
  onStatusUpdated,
}: StripeSettingsPanelProps) {
  const [loading, setLoading] = useState(false);
  const [saving, setSaving] = useState(false);
  const [testing, setTesting] = useState(false);

  const [enabled, setEnabled] = useState(false);
  const [mode, setMode] = useState<StripeMode>('test');
  const [publishableKey, setPublishableKey] = useState('');
  const [secretKey, setSecretKey] = useState('');
  const [showSecretKey, setShowSecretKey] = useState(false);
  const [hasSecretKey, setHasSecretKey] = useState(false);
  const [secretKeyUnreadable, setSecretKeyUnreadable] = useState(false);
  const [clearSecretKey, setClearSecretKey] = useState(false);

  const [webhookSecret, setWebhookSecret] = useState('');
  const [showWebhookSecret, setShowWebhookSecret] = useState(false);
  const [hasWebhookSecret, setHasWebhookSecret] = useState(false);
  const [webhookSecretUnreadable, setWebhookSecretUnreadable] = useState(false);
  const [clearWebhookSecret, setClearWebhookSecret] = useState(false);
  const [envConfigured, setEnvConfigured] = useState(false);

  const [issuer, setIssuer] = useState<ReceiptIssuerInfo>({
    name: '関原賢樹　集計システム',
    address: '',
    phone: '',
    registrationNumber: '',
  });

  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  useEffect(() => {
    if (!active) return;
    let mounted = true;
    setLoading(true);
    setError(null);
    setNotice(null);
    setSecretKey('');
    setWebhookSecret('');
    setShowSecretKey(false);
    setShowWebhookSecret(false);
    setClearSecretKey(false);
    setClearWebhookSecret(false);

    api
      .getStripeSettings(token)
      .then((res) => {
        if (!mounted) return;
        const s: StripeSettingsView = res.settings;
        setEnabled(s.enabled);
        setMode(s.mode);
        setPublishableKey(s.publishableKey);
        setHasSecretKey(s.hasSecretKey);
        setSecretKeyUnreadable(Boolean(s.secretKeyUnreadable));
        setHasWebhookSecret(s.hasWebhookSecret);
        setWebhookSecretUnreadable(Boolean(s.webhookSecretUnreadable));
        setEnvConfigured(Boolean(s.envConfigured));
        setIssuer({
          name: s.issuer?.name || '関原賢樹　集計システム',
          address: s.issuer?.address || '',
          phone: s.issuer?.phone || '',
          registrationNumber: s.issuer?.registrationNumber || '',
        });
        onStatusUpdated?.(s);
      })
      .catch((err) => {
        if (mounted) {
          setError(err instanceof Error ? err.message : 'Stripe 設定の読み込みに失敗しました。');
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
    mode,
    publishableKey: publishableKey.trim(),
    secretKey: secretKey.trim() || undefined,
    clearSecretKey,
    webhookSecret: webhookSecret.trim() || undefined,
    clearWebhookSecret,
    issuer: {
      name: issuer.name.trim() || '関原賢樹　集計システム',
      address: issuer.address.trim(),
      phone: issuer.phone?.trim() || '',
      registrationNumber: issuer.registrationNumber?.trim().toUpperCase() || '',
    },
  });

  const handleSave = async (e: FormEvent) => {
    e.preventDefault();
    setError(null);
    setNotice(null);
    setSaving(true);
    try {
      const res = await api.saveStripeSettings(token, buildPayload());
      const s = res.settings;
      setHasSecretKey(s.hasSecretKey);
      setSecretKeyUnreadable(Boolean(s.secretKeyUnreadable));
      setHasWebhookSecret(s.hasWebhookSecret);
      setWebhookSecretUnreadable(Boolean(s.webhookSecretUnreadable));
      setSecretKey('');
      setWebhookSecret('');
      setClearSecretKey(false);
      setClearWebhookSecret(false);
      setNotice('Stripe 決済設定と領収書発行元情報を暗号化して保存しました。');
      onStatusUpdated?.(s);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Stripe 設定の保存に失敗しました。');
    } finally {
      setSaving(false);
    }
  };

  const handleTest = async () => {
    setError(null);
    setNotice(null);
    setTesting(true);
    try {
      const res = await api.testStripeSettings(token, buildPayload());
      setNotice(
        `Stripe 接続確認成功（アカウント: ${res.displayName || res.accountId} / ${res.livemode ? '本番モード' : 'テストモード'}）`
      );
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Stripe API の接続テストに失敗しました。');
    } finally {
      setTesting(false);
    }
  };

  const effectiveOrigin =
    publicOriginHint?.trim().replace(/\/+$/, '') ||
    (typeof window !== 'undefined' ? window.location.origin : '');

  return (
    <div className="space-y-5">
      <div className="flex items-center justify-between gap-3 pb-3 border-b border-[#BCC6C2]">
        <h2 id="stripe-modal-title" className="text-[16px] font-bold text-[#222222]">
          カード決済・領収書設定（Stripe API）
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
        <form onSubmit={handleSave} className="space-y-5">
          {(secretKeyUnreadable || webhookSecretUnreadable) && (
            <div
              role="alert"
              className="px-3.5 py-2.5 rounded-[3px] border border-[#E5C98B] bg-[#FFF9EE] text-[13px] font-bold text-[#8A5A00]"
            >
              保存済みシークレットキーの一部を復号できませんでした。再入力して保存してください。
            </div>
          )}

          <label className="border border-[#A8B3AF] bg-[#F9FAFA] rounded-[3px] px-4 py-3 flex items-center justify-between gap-3 cursor-pointer">
            <span className="text-[13px] font-bold text-[#222222]">
              Stripe 決済連携を有効にする
            </span>
            <input
              type="checkbox"
              checked={enabled}
              onChange={(e) => setEnabled(e.target.checked)}
              className="w-4 h-4 accent-[var(--brand)] rounded-[3px] cursor-pointer shrink-0"
            />
          </label>

          {envConfigured && (
            <div className="px-3 py-2 rounded-[3px] bg-[var(--brand-tint)] border border-[#9fb3c8] text-[12px] text-[var(--brand)]">
              環境変数（STRIPE_SECRET_KEY など）が検出されています。画面側で上書きしない場合はそのまま接続テスト・利用が可能です。
            </div>
          )}

          {/* Mode & API Keys */}
          <div className="border border-[#A8B3AF] bg-white rounded-[3px] p-4 space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-2 pb-2 border-b border-[#D9DEDC]">
              <h3 className="text-[14px] font-bold text-[#222222] border-l-4 border-[var(--brand)] pl-2">
                API キー設定
              </h3>
              <div className="glass-segmented inline-flex p-1 rounded-[3px] gap-1">
                {(['test', 'live'] as const).map((m) => (
                  <button
                    key={m}
                    type="button"
                    onClick={() => setMode(m)}
                    className={`h-8 px-3 text-[12px] font-bold rounded-[3px] cursor-pointer ${
                      mode === m
                        ? 'bg-[var(--brand)] text-white'
                        : 'text-[#222222] hover:bg-[#ECEFEE]'
                    }`}
                  >
                    {m === 'test' ? 'テスト環境' : '本番環境'}
                  </button>
                ))}
              </div>
            </div>

            <div>
              <label htmlFor="stripe-pk" className="block text-[12px] font-bold text-[#222222] mb-1">
                公開可能キー（Publishable Key）
              </label>
              <input
                id="stripe-pk"
                type="text"
                value={publishableKey}
                onChange={(e) => setPublishableKey(e.target.value)}
                placeholder={mode === 'live' ? 'pk_live_...' : 'pk_test_...'}
                className="glass-input w-full h-9 px-3 rounded-[3px] text-[13px] text-[#222222] placeholder:text-[#666666] font-notosans"
              />
            </div>

            <div>
              <div className="flex items-center justify-between gap-2 mb-1">
                <label htmlFor="stripe-sk" className="text-[12px] font-bold text-[#222222]">
                  シークレットキー（Secret Key）
                </label>
                {hasSecretKey && !clearSecretKey && (
                  <button
                    type="button"
                    onClick={() => {
                      setClearSecretKey(true);
                      setSecretKey('');
                    }}
                    className="text-[12px] font-bold text-[#B42323] hover:underline cursor-pointer"
                  >
                    保存済みキーを削除
                  </button>
                )}
              </div>
              <div className="flex gap-1.5">
                <input
                  id="stripe-sk"
                  type={showSecretKey ? 'text' : 'password'}
                  value={secretKey}
                  onChange={(e) => {
                    setSecretKey(e.target.value);
                    if (e.target.value) setClearSecretKey(false);
                  }}
                  placeholder={
                    clearSecretKey
                      ? '削除予定（保存で反映）'
                      : hasSecretKey
                        ? '••••••••（変更する場合のみ入力）'
                        : mode === 'live'
                          ? 'sk_live_...'
                          : 'sk_test_...'
                  }
                  className="glass-input flex-1 h-9 px-3 rounded-[3px] text-[13px] text-[#222222] placeholder:text-[#666666] font-notosans"
                />
                <button
                  type="button"
                  onClick={() => setShowSecretKey((v) => !v)}
                  className="h-9 px-3 rounded-[3px] border border-[#8B9793] bg-white text-[12px] font-bold text-[#222222] hover:bg-[#ECEFEE] cursor-pointer whitespace-nowrap"
                >
                  {showSecretKey ? '隠す' : '表示'}
                </button>
              </div>
            </div>

            <div>
              <div className="flex items-center justify-between gap-2 mb-1">
                <label htmlFor="stripe-wh" className="text-[12px] font-bold text-[#222222]">
                  Webhook 署名シークレット（whsec_...）
                </label>
                {hasWebhookSecret && !clearWebhookSecret && (
                  <button
                    type="button"
                    onClick={() => {
                      setClearWebhookSecret(true);
                      setWebhookSecret('');
                    }}
                    className="text-[12px] font-bold text-[#B42323] hover:underline cursor-pointer"
                  >
                    保存済みキーを削除
                  </button>
                )}
              </div>
              <div className="flex gap-1.5">
                <input
                  id="stripe-wh"
                  type={showWebhookSecret ? 'text' : 'password'}
                  value={webhookSecret}
                  onChange={(e) => {
                    setWebhookSecret(e.target.value);
                    if (e.target.value) setClearWebhookSecret(false);
                  }}
                  placeholder={
                    clearWebhookSecret
                      ? '削除予定（保存で反映）'
                      : hasWebhookSecret
                        ? '••••••••（変更する場合のみ入力）'
                        : 'whsec_...'
                  }
                  className="glass-input flex-1 h-9 px-3 rounded-[3px] text-[13px] text-[#222222] placeholder:text-[#666666] font-notosans"
                />
                <button
                  type="button"
                  onClick={() => setShowWebhookSecret((v) => !v)}
                  className="h-9 px-3 rounded-[3px] border border-[#8B9793] bg-white text-[12px] font-bold text-[#222222] hover:bg-[#ECEFEE] cursor-pointer whitespace-nowrap"
                >
                  {showWebhookSecret ? '隠す' : '表示'}
                </button>
              </div>
              <p className="mt-1.5 text-[12px] text-[#4A5250] font-notosans break-all">
                Webhook URL: {effectiveOrigin}/api/stripe/webhook
              </p>
            </div>
          </div>

          {/* Receipt Issuer Info */}
          <div className="border border-[#A8B3AF] bg-white rounded-[3px] p-4 space-y-3.5">
            <div className="flex flex-wrap items-center justify-between gap-2 pb-2 border-b border-[#D9DEDC]">
              <h3 className="text-[14px] font-bold text-[#222222] border-l-4 border-[var(--brand)] pl-2">
                領収書（PDF）発行元情報
              </h3>
              <span className="text-[11px] text-[#222222]">
                電子印鑑・電子サインは「発行元・電子印鑑」タブから設定できます
              </span>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div className="sm:col-span-2">
                <label htmlFor="issuer-name" className="block text-[12px] font-bold text-[#222222] mb-1">
                  発行事業者名 / 屋号
                </label>
                <input
                  id="issuer-name"
                  type="text"
                  value={issuer.name}
                  onChange={(e) => setIssuer((p) => ({ ...p, name: e.target.value }))}
                  placeholder="例: 関原賢樹　集計システム"
                  className="glass-input w-full h-9 px-3 rounded-[3px] text-[13px] text-[#222222] placeholder:text-[#666666]"
                />
              </div>
              <div className="sm:col-span-2">
                <label htmlFor="issuer-addr" className="block text-[12px] font-bold text-[#222222] mb-1">
                  所在地・住所（任意）
                </label>
                <input
                  id="issuer-addr"
                  type="text"
                  value={issuer.address}
                  onChange={(e) => setIssuer((p) => ({ ...p, address: e.target.value }))}
                  placeholder="例: 東京都千代田区..."
                  className="glass-input w-full h-9 px-3 rounded-[3px] text-[13px] text-[#222222] placeholder:text-[#666666]"
                />
              </div>
              <div>
                <label htmlFor="issuer-phone" className="block text-[12px] font-bold text-[#222222] mb-1">
                  電話番号（任意）
                </label>
                <input
                  id="issuer-phone"
                  type="text"
                  value={issuer.phone || ''}
                  onChange={(e) => setIssuer((p) => ({ ...p, phone: e.target.value }))}
                  placeholder="03-0000-0000"
                  className="glass-input w-full h-9 px-3 rounded-[3px] text-[13px] text-[#222222] placeholder:text-[#666666] font-notosans"
                />
              </div>
              <div>
                <label htmlFor="issuer-reg" className="block text-[12px] font-bold text-[#222222] mb-1">
                  インボイス登録番号（任意）
                </label>
                <input
                  id="issuer-reg"
                  type="text"
                  value={issuer.registrationNumber || ''}
                  onChange={(e) =>
                    setIssuer((p) => ({ ...p, registrationNumber: e.target.value }))
                  }
                  placeholder="T1234567890123"
                  className="glass-input w-full h-9 px-3 rounded-[3px] text-[13px] text-[#222222] placeholder:text-[#666666] font-notosans"
                />
              </div>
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

          <div className="flex flex-col-reverse sm:flex-row sm:items-center justify-between gap-2 pt-2 border-t border-[#D9DEDC]">
            <button
              type="button"
              onClick={handleTest}
              disabled={testing || saving}
              className="h-9 px-4 text-[12px] font-bold text-[var(--brand)] bg-[var(--brand-tint)] border border-[var(--brand)] rounded-[3px] hover:bg-[#e2e8f0] disabled:opacity-60 cursor-pointer"
            >
              {testing ? '接続確認中...' : 'Stripe 接続テスト'}
            </button>

            <div className="flex flex-col-reverse sm:flex-row items-stretch sm:items-center gap-2">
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
                disabled={saving || testing}
                className="h-9 px-5 text-[13px] font-bold text-white bg-[var(--brand)] rounded-[3px] hover:bg-[var(--brand-dark)] disabled:opacity-60 cursor-pointer shadow-none"
              >
                {saving ? '保存中...' : '設定を暗号化して保存'}
              </button>
            </div>
          </div>
        </form>
      )}
    </div>
  );
}

interface StripeSettingsModalProps {
  open: boolean;
  token: string | null;
  onClose: () => void;
  onStatusUpdated?: () => void;
}

export function StripeSettingsModal({
  open,
  token,
  onClose,
  onStatusUpdated,
}: StripeSettingsModalProps) {
  if (!open) return null;
  return (
    <div
      className="fixed inset-0 z-50 bg-black/45 flex items-end sm:items-center justify-center sm:p-4"
      role="dialog"
      aria-modal="true"
      aria-labelledby="stripe-modal-title"
      onMouseDown={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div className="bg-white border border-[#D9DEDC] shadow-[0_8px_24px_rgba(0,0,0,0.12)] rounded-[3px] max-w-2xl w-full max-h-[90dvh] overflow-y-auto p-4 sm:p-6 pb-safe">
        <StripeSettingsPanel
          active={open}
          token={token}
          onClose={onClose}
          onStatusUpdated={() => onStatusUpdated?.()}
        />
      </div>
    </div>
  );
}
