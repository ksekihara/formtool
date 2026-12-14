import { useEffect, useState, type FormEvent } from 'react';
import { AnimatePresence, motion } from 'motion/react';
import {
  AlertCircle,
  Building2,
  CheckCircle2,
  CreditCard,
  Eye,
  EyeOff,
  KeyRound,
  Loader2,
  PlugZap,
  X,
} from 'lucide-react';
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
    name: '関原賢樹　統計システム',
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
          name: s.issuer?.name || '関原賢樹　統計システム',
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
      name: issuer.name.trim() || '関原賢樹　統計システム',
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
      <div className="flex items-center justify-between gap-3 pb-4 border-b border-slate-200">
        <div className="flex items-center gap-3 min-w-0">
          <span className="w-10 h-10 rounded-xl bg-indigo-50 border border-indigo-200 flex items-center justify-center text-indigo-700 shrink-0">
            <CreditCard className="w-5 h-5" aria-hidden="true" />
          </span>
          <div className="min-w-0">
            <h2 id="stripe-modal-title" className="text-lg font-bold text-slate-900">
              カード決済・領収書設定（Stripe API）
            </h2>
            <p className="text-[13px] text-slate-700">
              ドメイン内で完結するカード決済（PaymentElement）と決済完了後のPDF領収書自動メール送付・発行元情報を設定します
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
              <form onSubmit={handleSave} className="space-y-5">
                {(secretKeyUnreadable || webhookSecretUnreadable) && (
                  <div
                    role="alert"
                    className="p-3.5 rounded-xl border border-amber-300 bg-amber-50 text-sm font-semibold text-amber-950 flex items-start gap-2.5"
                  >
                    <AlertCircle className="w-4 h-4 text-amber-700 shrink-0 mt-0.5" />
                    <span>保存済みシークレットキーの一部を復号できませんでした。再入力して保存してください。</span>
                  </div>
                )}

                <label className="glass-subcard rounded-xl p-4 flex items-center justify-between gap-3 cursor-pointer">
                  <div>
                    <div className="text-[15px] font-bold text-slate-900">
                      Stripe 決済連携を有効にする
                    </div>
                    <div className="text-xs text-slate-600 mt-0.5">
                      有料フォームや決済専用ページで、外部サイトへ遷移せずドメイン内で直接カード決済を行います
                    </div>
                  </div>
                  <input
                    type="checkbox"
                    checked={enabled}
                    onChange={(e) => setEnabled(e.target.checked)}
                    className="w-5 h-5 accent-[#005aa0] rounded cursor-pointer shrink-0"
                  />
                </label>

                {envConfigured && (
                  <div className="p-3 rounded-xl bg-blue-50 border border-blue-200 text-xs font-medium text-blue-900">
                    環境変数（STRIPE_SECRET_KEY など）が検出されています。画面側で上書きしない場合はそのまま接続テスト・利用が可能です。
                  </div>
                )}

                {/* Mode & API Keys */}
                <div className="glass-subcard rounded-2xl p-4 sm:p-5 space-y-4">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <span className="text-sm font-bold text-slate-900">API キー設定</span>
                    <div className="glass-segmented inline-flex p-1 rounded-xl gap-1">
                      {(['test', 'live'] as const).map((m) => (
                        <button
                          key={m}
                          type="button"
                          onClick={() => setMode(m)}
                          className={`min-h-[34px] px-3 text-xs font-bold rounded-lg transition-colors cursor-pointer ${
                            mode === m
                              ? 'bg-white text-slate-900 shadow-xs'
                              : 'text-slate-600 hover:text-slate-900'
                          }`}
                        >
                          {m === 'test' ? 'テスト環境' : '本番環境'}
                        </button>
                      ))}
                    </div>
                  </div>

                  <div>
                    <label htmlFor="stripe-pk" className="block text-xs font-bold text-slate-800 mb-1">
                      公開可能キー（Publishable Key / ドメイン内決済に必須）
                    </label>
                    <input
                      id="stripe-pk"
                      type="text"
                      value={publishableKey}
                      onChange={(e) => setPublishableKey(e.target.value)}
                      placeholder={mode === 'live' ? 'pk_live_...' : 'pk_test_...'}
                      className="glass-input w-full h-11 px-3.5 rounded-md text-sm text-slate-900 font-notosans"
                    />
                    <p className="mt-1 text-[11px] text-slate-600">
                      シークレットキーと公開可能キーの両方を設定すると、画面遷移なしでカード決済フォームが組み込まれます。
                    </p>
                  </div>

                  <div>
                    <div className="flex items-center justify-between gap-2 mb-1">
                      <label htmlFor="stripe-sk" className="text-xs font-bold text-slate-800">
                        シークレットキー（Secret Key）
                      </label>
                      {hasSecretKey && !clearSecretKey && (
                        <button
                          type="button"
                          onClick={() => {
                            setClearSecretKey(true);
                            setSecretKey('');
                          }}
                          className="text-xs font-semibold text-red-700 hover:underline cursor-pointer"
                        >
                          保存済みキーを削除
                        </button>
                      )}
                    </div>
                    <div className="relative">
                      <KeyRound
                        className="w-4 h-4 text-slate-500 absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none"
                        aria-hidden="true"
                      />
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
                        className="glass-input w-full h-11 pl-10 pr-12 rounded-xl text-sm text-slate-900 font-notosans"
                      />
                      <button
                        type="button"
                        onClick={() => setShowSecretKey((v) => !v)}
                        aria-label={showSecretKey ? '隠す' : '表示'}
                        className="absolute right-1 top-1/2 -translate-y-1/2 min-w-[40px] min-h-[40px] flex items-center justify-center text-slate-600 hover:text-slate-900 cursor-pointer"
                      >
                        {showSecretKey ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                      </button>
                    </div>
                  </div>

                  <div>
                    <div className="flex items-center justify-between gap-2 mb-1">
                      <label htmlFor="stripe-wh" className="text-xs font-bold text-slate-800">
                        Webhook 署名シークレット（whsec_...）
                      </label>
                      {hasWebhookSecret && !clearWebhookSecret && (
                        <button
                          type="button"
                          onClick={() => {
                            setClearWebhookSecret(true);
                            setWebhookSecret('');
                          }}
                          className="text-xs font-semibold text-red-700 hover:underline cursor-pointer"
                        >
                          保存済みキーを削除
                        </button>
                      )}
                    </div>
                    <div className="relative">
                      <KeyRound
                        className="w-4 h-4 text-slate-500 absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none"
                        aria-hidden="true"
                      />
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
                        className="glass-input w-full h-11 pl-10 pr-12 rounded-xl text-sm text-slate-900 font-notosans"
                      />
                      <button
                        type="button"
                        onClick={() => setShowWebhookSecret((v) => !v)}
                        aria-label={showWebhookSecret ? '隠す' : '表示'}
                        className="absolute right-1 top-1/2 -translate-y-1/2 min-w-[40px] min-h-[40px] flex items-center justify-center text-slate-600 hover:text-slate-900 cursor-pointer"
                      >
                        {showWebhookSecret ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                      </button>
                    </div>
                    <p className="mt-1 text-[11px] text-slate-600 font-notosans break-all">
                      Webhook 先 URL: {effectiveOrigin}/api/stripe/webhook
                    </p>
                  </div>
                </div>

                {/* Receipt Issuer Info */}
                <div className="glass-subcard rounded-2xl p-4 sm:p-5 space-y-3.5">
                  <div className="flex items-center gap-2">
                    <Building2 className="w-4 h-4 text-indigo-700" aria-hidden="true" />
                    <h3 className="text-sm font-bold text-slate-900">領収書（PDF）発行元情報</h3>
                  </div>

                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                    <div className="sm:col-span-2">
                      <label htmlFor="issuer-name" className="block text-xs font-bold text-slate-800 mb-1">
                        発行事業者名 / 屋号
                      </label>
                      <input
                        id="issuer-name"
                        type="text"
                        value={issuer.name}
                        onChange={(e) => setIssuer((p) => ({ ...p, name: e.target.value }))}
                        placeholder="例: 関原賢樹　統計システム"
                        className="glass-input w-full h-11 px-3.5 rounded-xl text-sm text-slate-900"
                      />
                    </div>
                    <div className="sm:col-span-2">
                      <label htmlFor="issuer-addr" className="block text-xs font-bold text-slate-800 mb-1">
                        所在地・住所（任意）
                      </label>
                      <input
                        id="issuer-addr"
                        type="text"
                        value={issuer.address}
                        onChange={(e) => setIssuer((p) => ({ ...p, address: e.target.value }))}
                        placeholder="例: 東京都千代田区..."
                        className="glass-input w-full h-11 px-3.5 rounded-xl text-sm text-slate-900"
                      />
                    </div>
                    <div>
                      <label htmlFor="issuer-phone" className="block text-xs font-bold text-slate-800 mb-1">
                        電話番号（任意）
                      </label>
                      <input
                        id="issuer-phone"
                        type="text"
                        value={issuer.phone || ''}
                        onChange={(e) => setIssuer((p) => ({ ...p, phone: e.target.value }))}
                        placeholder="03-0000-0000"
                        className="glass-input w-full h-11 px-3.5 rounded-xl text-sm text-slate-900 font-notosans"
                      />
                    </div>
                    <div>
                      <label htmlFor="issuer-reg" className="block text-xs font-bold text-slate-800 mb-1">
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
                        className="glass-input w-full h-11 px-3.5 rounded-xl text-sm text-slate-900 font-notosans"
                      />
                    </div>
                  </div>
                </div>

                {error && (
                  <div
                    role="alert"
                    className="p-3.5 rounded-xl border border-red-300 bg-red-50 text-sm font-semibold text-red-800 flex items-start gap-2"
                  >
                    <AlertCircle className="w-4 h-4 text-red-700 shrink-0 mt-0.5" />
                    <span>{error}</span>
                  </div>
                )}

                {notice && (
                  <div
                    role="status"
                    className="p-3.5 rounded-xl border border-emerald-300 bg-emerald-50 text-sm font-semibold text-emerald-900 flex items-start gap-2"
                  >
                    <CheckCircle2 className="w-4 h-4 text-emerald-700 shrink-0 mt-0.5" />
                    <span>{notice}</span>
                  </div>
                )}

                <div className="flex flex-col-reverse sm:flex-row sm:items-center justify-between gap-2.5 pt-2">
                  <motion.button
                    type="button"
                    whileTap={{ scale: 0.97 }}
                    onClick={handleTest}
                    disabled={testing || saving}
                    className="min-h-[44px] px-4 text-sm font-semibold text-indigo-800 bg-indigo-50 border border-indigo-200 rounded-xl hover:bg-indigo-100 disabled:opacity-60 inline-flex items-center justify-center gap-2 cursor-pointer"
                  >
                    {testing ? (
                      <Loader2 className="w-4 h-4 animate-spin" />
                    ) : (
                      <PlugZap className="w-4 h-4" />
                    )}
                    <span>{testing ? '接続確認中...' : 'Stripe 接続テスト'}</span>
                  </motion.button>

                  <div className="flex flex-col-reverse sm:flex-row items-stretch sm:items-center gap-2.5">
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
                      disabled={saving || testing}
                      className="min-h-[44px] px-6 text-sm font-bold text-white bg-[#005aa0] rounded-lg hover:bg-[#004a80] disabled:opacity-60 inline-flex items-center justify-center gap-2 cursor-pointer shadow-xs"
                    >
                      {saving && <Loader2 className="w-4 h-4 animate-spin" />}
                      <span>{saving ? '保存中...' : '設定を暗号化して保存'}</span>
                    </motion.button>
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

const EASE_OUT_EXPO: [number, number, number, number] = [0.16, 1, 0.3, 1];

export function StripeSettingsModal({
  open,
  token,
  onClose,
  onStatusUpdated,
}: StripeSettingsModalProps) {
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
          aria-labelledby="stripe-modal-title"
        >
          <motion.div
            initial={{ opacity: 0, y: 36, scale: 0.98 }}
            animate={{ opacity: 1, y: 0, scale: 1 }}
            exit={{ opacity: 0, y: 28, scale: 0.98 }}
            transition={{ duration: 0.28, ease: EASE_OUT_EXPO }}
            className="bg-white border border-gray-200 shadow-xl rounded-t-2xl sm:rounded-xl max-w-2xl w-full max-h-[90dvh] overflow-y-auto p-5 sm:p-7 pb-safe"
          >
            <StripeSettingsPanel
              active={open}
              token={token}
              onClose={onClose}
              onStatusUpdated={() => onStatusUpdated?.()}
            />
          </motion.div>
        </motion.div>
      )}
    </AnimatePresence>
  );
}
