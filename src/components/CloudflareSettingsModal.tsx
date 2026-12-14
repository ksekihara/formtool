import { useEffect, useState, type FormEvent } from 'react';
import { AnimatePresence, motion } from 'motion/react';
import {
  AlertCircle,
  Check,
  CheckCircle2,
  Copy,
  Eye,
  EyeOff,
  Globe,
  KeyRound,
  Loader2,
  ShieldCheck,
  Terminal,
  X,
} from 'lucide-react';
import { api } from '../lib/api';
import type { CloudflareSettingsView } from '../types/survey';

export interface CloudflareSettingsPanelProps {
  active?: boolean;
  token: string | null;
  onClose?: () => void;
  onStatusUpdated?: (summary?: CloudflareSettingsView) => void;
}

export function CloudflareSettingsPanel({
  active = true,
  token,
  onClose,
  onStatusUpdated,
}: CloudflareSettingsPanelProps) {
  const [loading, setLoading] = useState(false);
  const [saving, setSaving] = useState(false);

  const [turnstileEnabled, setTurnstileEnabled] = useState(false);
  const [turnstileSiteKey, setTurnstileSiteKey] = useState('');
  const [turnstileSecretKey, setTurnstileSecretKey] = useState('');
  const [showSecretKey, setShowSecretKey] = useState(false);
  const [hasTurnstileSecretKey, setHasTurnstileSecretKey] = useState(false);
  const [turnstileSecretUnreadable, setTurnstileSecretUnreadable] = useState(false);
  const [turnstileEnvConfigured, setTurnstileEnvConfigured] = useState(false);
  const [clearTurnstileSecretKey, setClearTurnstileSecretKey] = useState(false);

  const [tunnelEnabled, setTunnelEnabled] = useState(false);
  const [tunnelPublicUrl, setTunnelPublicUrl] = useState('');
  const [tunnelName, setTunnelName] = useState('kikuform-tunnel');
  const [localPort, setLocalPort] = useState('3000');
  const [tunnelEnvConfigured, setTunnelEnvConfigured] = useState(false);

  const [copiedSnippet, setCopiedSnippet] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  useEffect(() => {
    if (!active) return;
    let mounted = true;
    setLoading(true);
    setError(null);
    setNotice(null);
    setTurnstileSecretKey('');
    setShowSecretKey(false);
    setClearTurnstileSecretKey(false);

    api
      .getCloudflareSettings(token)
      .then((res) => {
        if (!mounted) return;
        const s: CloudflareSettingsView = res.settings;
        setTurnstileEnabled(s.turnstileEnabled);
        setTurnstileSiteKey(s.turnstileSiteKey);
        setHasTurnstileSecretKey(s.hasTurnstileSecretKey);
        setTurnstileSecretUnreadable(Boolean(s.turnstileSecretUnreadable));
        setTurnstileEnvConfigured(Boolean(s.turnstileEnvConfigured));
        setTunnelEnabled(s.tunnelEnabled);
        setTunnelPublicUrl(s.tunnelPublicUrl);
        setTunnelName(s.tunnelName || 'kikuform-tunnel');
        setLocalPort(String(s.localPort || 3000));
        setTunnelEnvConfigured(Boolean(s.tunnelEnvConfigured));
        onStatusUpdated?.(s);
      })
      .catch((err) => {
        if (mounted) {
          setError(err instanceof Error ? err.message : 'Cloudflare 設定の読み込みに失敗しました。');
        }
      })
      .finally(() => {
        if (mounted) setLoading(false);
      });

    return () => {
      mounted = false;
    };
  }, [active, token]);

  const handleSave = async (e: FormEvent) => {
    e.preventDefault();
    setError(null);
    setNotice(null);
    setSaving(true);
    try {
      const res = await api.saveCloudflareSettings(token, {
        turnstileEnabled,
        turnstileSiteKey: turnstileSiteKey.trim(),
        turnstileSecretKey: turnstileSecretKey.trim() || undefined,
        clearTurnstileSecretKey,
        tunnelEnabled,
        tunnelPublicUrl: tunnelPublicUrl.trim(),
        tunnelName: tunnelName.trim() || 'kikuform-tunnel',
        localPort: Number(localPort) || 3000,
      });
      const s = res.settings;
      setHasTurnstileSecretKey(s.hasTurnstileSecretKey);
      setTurnstileSecretUnreadable(Boolean(s.turnstileSecretUnreadable));
      setTurnstileSecretKey('');
      setShowSecretKey(false);
      setClearTurnstileSecretKey(false);
      setNotice('Cloudflare Turnstile / Tunnel 設定を暗号化して保存しました。');
      onStatusUpdated?.(s);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Cloudflare 設定の保存に失敗しました。');
    } finally {
      setSaving(false);
    }
  };

  const handleCopyText = async (id: string, text: string) => {
    try {
      await navigator.clipboard.writeText(text);
      setCopiedSnippet(id);
      setTimeout(() => setCopiedSnippet(null), 1600);
    } catch {
      // ignore clipboard errors
    }
  };

  const portNum = Number(localPort) || 3000;
  const cleanTunnelName = tunnelName.trim() || 'kikuform-tunnel';
  const cleanHost = (() => {
    if (!tunnelPublicUrl.trim()) return 'survey.example.com';
    try {
      return new URL(tunnelPublicUrl.trim()).hostname || 'survey.example.com';
    } catch {
      return 'survey.example.com';
    }
  })();

  const quickTunnelCmd = `cloudflared tunnel --url http://localhost:${portNum}`;
  const namedTunnelYml = `tunnel: ${cleanTunnelName}\ningress:\n  - hostname: ${cleanHost}\n    service: http://localhost:${portNum}\n  - service: http_status:404`;
  const webhookUrl = `${tunnelPublicUrl.trim().replace(/\/+$/, '') || (typeof window !== 'undefined' ? window.location.origin : 'https://survey.example.com')}/api/stripe/webhook`;

  return (
    <div className="space-y-5">
      <div className="flex items-center justify-between gap-3 pb-4 border-b border-slate-200">
        <div className="flex items-center gap-3 min-w-0">
          <span className="w-10 h-10 rounded-xl bg-orange-50 border border-orange-200 flex items-center justify-center text-orange-600 shrink-0">
            <ShieldCheck className="w-5 h-5" aria-hidden="true" />
          </span>
          <div className="min-w-0">
            <h2 id="cf-modal-title" className="text-lg font-bold text-slate-900">
              Cloudflare API・Tunnel 連携
            </h2>
            <p className="text-[13px] text-slate-700">
              ボット対策の Turnstile 検証と Cloudflare Tunnel の公開URL・Webhook連携設定を管理します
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
                {turnstileSecretUnreadable && (
                  <div
                    role="alert"
                    className="p-3.5 rounded-xl border border-amber-300 bg-amber-50 text-sm font-semibold text-amber-950 flex items-start gap-2.5"
                  >
                    <AlertCircle className="w-4 h-4 text-amber-700 shrink-0 mt-0.5" />
                    <span>保存済み Turnstile Secret Key を復号できませんでした。再度入力して保存してください。</span>
                  </div>
                )}

                {/* Section 1: Cloudflare Turnstile */}
                <section className="glass-subcard rounded-2xl p-4 sm:p-5 space-y-4">
                  <div className="flex items-start justify-between gap-3">
                    <div>
                      <h3 className="text-[15px] font-bold text-slate-900 flex items-center gap-2">
                        <ShieldCheck className="w-4 h-4 text-orange-600" aria-hidden="true" />
                        <span>Cloudflare Turnstile（ボット対策）</span>
                      </h3>
                      <p className="text-xs text-slate-600 mt-0.5">
                        回答送信前に人間確認を行い、自動送信スパムをサーバー側で遮断します
                      </p>
                    </div>
                    <input
                      type="checkbox"
                      checked={turnstileEnabled}
                      onChange={(e) => setTurnstileEnabled(e.target.checked)}
                      aria-label="Cloudflare Turnstile を有効にする"
                      className="w-5 h-5 accent-blue-600 rounded cursor-pointer shrink-0 mt-0.5"
                    />
                  </div>

                  {turnstileEnvConfigured && (
                    <div className="p-2.5 rounded-lg bg-blue-50 border border-blue-200 text-xs font-medium text-blue-900">
                      環境変数（TURNSTILE_SITE_KEY / TURNSTILE_SECRET_KEY）が検出されています。上書きしない場合はそのまま有効化できます。
                    </div>
                  )}

                  <div className="space-y-3">
                    <div>
                      <label htmlFor="cf-ts-site" className="block text-xs font-bold text-slate-800 mb-1">
                        サイトキー（Site Key）
                      </label>
                      <input
                        id="cf-ts-site"
                        type="text"
                        value={turnstileSiteKey}
                        onChange={(e) => setTurnstileSiteKey(e.target.value)}
                        placeholder="例: 0x4AAAAAAA..."
                        className="glass-input w-full h-11 px-3.5 rounded-xl text-sm text-slate-900 font-notosans"
                      />
                    </div>

                    <div>
                      <div className="flex items-center justify-between gap-2 mb-1">
                        <label htmlFor="cf-ts-secret" className="text-xs font-bold text-slate-800">
                          シークレットキー（Secret Key）
                        </label>
                        {hasTurnstileSecretKey && !clearTurnstileSecretKey && (
                          <button
                            type="button"
                            onClick={() => {
                              setClearTurnstileSecretKey(true);
                              setTurnstileSecretKey('');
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
                          id="cf-ts-secret"
                          type={showSecretKey ? 'text' : 'password'}
                          value={turnstileSecretKey}
                          onChange={(e) => {
                            setTurnstileSecretKey(e.target.value);
                            if (e.target.value) setClearTurnstileSecretKey(false);
                          }}
                          placeholder={
                            clearTurnstileSecretKey
                              ? '削除予定（保存で反映）'
                              : hasTurnstileSecretKey
                                ? '••••••••（変更する場合のみ入力）'
                                : '例: 0x4AAAAAAA...'
                          }
                          className="glass-input w-full h-11 pl-10 pr-12 rounded-xl text-sm text-slate-900 font-notosans"
                        />
                        <button
                          type="button"
                          onClick={() => setShowSecretKey((v) => !v)}
                          aria-label={showSecretKey ? 'シークレットキーを隠す' : 'シークレットキーを表示'}
                          className="absolute right-1 top-1/2 -translate-y-1/2 min-w-[40px] min-h-[40px] flex items-center justify-center text-slate-600 hover:text-slate-900 cursor-pointer"
                        >
                          {showSecretKey ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                        </button>
                      </div>
                    </div>
                  </div>
                </section>

                {/* Section 2: Cloudflare Tunnel */}
                <section className="glass-subcard rounded-2xl p-4 sm:p-5 space-y-4">
                  <div className="flex items-start justify-between gap-3">
                    <div>
                      <h3 className="text-[15px] font-bold text-slate-900 flex items-center gap-2">
                        <Globe className="w-4 h-4 text-blue-700" aria-hidden="true" />
                        <span>Cloudflare Tunnel（外部公開URL / Webhook連携）</span>
                      </h3>
                      <p className="text-xs text-slate-600 mt-0.5">
                        有効化するとメール内のリンクや Stripe 決済完了リダイレクト先に Tunnel の公開URLが使用されます
                      </p>
                    </div>
                    <input
                      type="checkbox"
                      checked={tunnelEnabled}
                      onChange={(e) => setTunnelEnabled(e.target.checked)}
                      aria-label="Cloudflare Tunnel 公開URLを使用する"
                      className="w-5 h-5 accent-blue-600 rounded cursor-pointer shrink-0 mt-0.5"
                    />
                  </div>

                  {tunnelEnvConfigured && (
                    <div className="p-2.5 rounded-lg bg-blue-50 border border-blue-200 text-xs font-medium text-blue-900">
                      環境変数 CLOUDFLARE_TUNNEL_PUBLIC_URL が設定されています。
                    </div>
                  )}

                  <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                    <div className="sm:col-span-3">
                      <label htmlFor="cf-tunnel-url" className="block text-xs font-bold text-slate-800 mb-1">
                        Tunnel 公開URL（HTTPS）
                      </label>
                      <input
                        id="cf-tunnel-url"
                        type="url"
                        value={tunnelPublicUrl}
                        onChange={(e) => setTunnelPublicUrl(e.target.value)}
                        placeholder="https://survey.yourdomain.com"
                        className="glass-input w-full h-11 px-3.5 rounded-xl text-sm text-slate-900 font-notosans"
                      />
                    </div>
                    <div className="sm:col-span-2">
                      <label htmlFor="cf-tunnel-name" className="block text-xs font-bold text-slate-800 mb-1">
                        Tunnel 名（構成メモ）
                      </label>
                      <input
                        id="cf-tunnel-name"
                        type="text"
                        value={tunnelName}
                        onChange={(e) => setTunnelName(e.target.value)}
                        placeholder="kikuform-tunnel"
                        className="glass-input w-full h-11 px-3.5 rounded-xl text-sm text-slate-900 font-notosans"
                      />
                    </div>
                    <div>
                      <label htmlFor="cf-tunnel-port" className="block text-xs font-bold text-slate-800 mb-1">
                        ローカルポート
                      </label>
                      <input
                        id="cf-tunnel-port"
                        type="number"
                        min={1}
                        max={65535}
                        value={localPort}
                        onChange={(e) => setLocalPort(e.target.value)}
                        className="glass-input w-full h-11 px-3.5 rounded-xl text-sm text-slate-900 font-notosans tabular-nums"
                      />
                    </div>
                  </div>

                  <div className="space-y-2.5 pt-1">
                    <div className="p-3 rounded-xl bg-slate-900 text-slate-100 space-y-2">
                      <div className="flex items-center justify-between gap-2 text-xs text-slate-300">
                        <span className="inline-flex items-center gap-1.5 font-semibold">
                          <Terminal className="w-3.5 h-3.5 text-orange-400" />
                          <span>クイック起動コマンド（cloudflared）</span>
                        </span>
                        <button
                          type="button"
                          onClick={() => handleCopyText('cmd', quickTunnelCmd)}
                          className="inline-flex items-center gap-1 px-2 py-1 rounded bg-slate-800 hover:bg-slate-700 text-xs font-semibold text-white cursor-pointer"
                        >
                          {copiedSnippet === 'cmd' ? (
                            <>
                              <Check className="w-3.5 h-3.5 text-emerald-400" />
                              <span>コピー済み</span>
                            </>
                          ) : (
                            <>
                              <Copy className="w-3.5 h-3.5" />
                              <span>コピー</span>
                            </>
                          )}
                        </button>
                      </div>
                      <pre className="text-xs font-notosans overflow-x-auto whitespace-pre-wrap break-all text-emerald-300">
                        {quickTunnelCmd}
                      </pre>
                    </div>

                    <div className="p-3 rounded-xl bg-slate-900 text-slate-100 space-y-2">
                      <div className="flex items-center justify-between gap-2 text-xs text-slate-300">
                        <span className="font-semibold">名前付き Tunnel config.yml 例</span>
                        <button
                          type="button"
                          onClick={() => handleCopyText('yml', namedTunnelYml)}
                          className="inline-flex items-center gap-1 px-2 py-1 rounded bg-slate-800 hover:bg-slate-700 text-xs font-semibold text-white cursor-pointer"
                        >
                          {copiedSnippet === 'yml' ? (
                            <>
                              <Check className="w-3.5 h-3.5 text-emerald-400" />
                              <span>コピー済み</span>
                            </>
                          ) : (
                            <>
                              <Copy className="w-3.5 h-3.5" />
                              <span>コピー</span>
                            </>
                          )}
                        </button>
                      </div>
                      <pre className="text-xs font-notosans overflow-x-auto whitespace-pre-wrap break-all text-sky-300">
                        {namedTunnelYml}
                      </pre>
                    </div>

                    <div className="p-3 rounded-xl bg-white border border-slate-200 flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                      <div className="min-w-0">
                        <div className="text-xs font-bold text-slate-700">Stripe Webhook エンドポイント URL</div>
                        <div className="text-xs font-notosans text-slate-900 break-all mt-0.5">
                          {webhookUrl}
                        </div>
                      </div>
                      <button
                        type="button"
                        onClick={() => handleCopyText('webhook', webhookUrl)}
                        className="min-h-[38px] px-3 text-xs font-semibold text-slate-800 glass-subcard rounded-lg hover:bg-slate-100 inline-flex items-center justify-center gap-1.5 cursor-pointer shrink-0"
                      >
                        {copiedSnippet === 'webhook' ? (
                          <Check className="w-3.5 h-3.5 text-emerald-700" />
                        ) : (
                          <Copy className="w-3.5 h-3.5" />
                        )}
                        <span>{copiedSnippet === 'webhook' ? 'コピー済み' : 'URLをコピー'}</span>
                      </button>
                    </div>
                  </div>
                </section>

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

                <div className="flex flex-col-reverse sm:flex-row items-stretch sm:items-center justify-end gap-2.5 pt-2">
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
                    className="min-h-[44px] px-6 text-sm font-bold text-white bg-[#005aa0] rounded-lg hover:bg-[#004a80] disabled:opacity-60 inline-flex items-center justify-center gap-2 cursor-pointer shadow-xs"
                  >
                    {saving && <Loader2 className="w-4 h-4 animate-spin" />}
                    <span>{saving ? '保存中...' : '設定を暗号化して保存'}</span>
                  </motion.button>
                </div>
              </form>
            )}
    </div>
  );
}

interface CloudflareSettingsModalProps {
  open: boolean;
  token: string | null;
  onClose: () => void;
  onStatusUpdated?: () => void;
}

const EASE_OUT_EXPO: [number, number, number, number] = [0.16, 1, 0.3, 1];

export function CloudflareSettingsModal({
  open,
  token,
  onClose,
  onStatusUpdated,
}: CloudflareSettingsModalProps) {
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
          aria-labelledby="cf-modal-title"
        >
          <motion.div
            initial={{ opacity: 0, y: 36, scale: 0.98 }}
            animate={{ opacity: 1, y: 0, scale: 1 }}
            exit={{ opacity: 0, y: 28, scale: 0.98 }}
            transition={{ duration: 0.28, ease: EASE_OUT_EXPO }}
            className="bg-white border border-gray-200 shadow-xl rounded-t-2xl sm:rounded-xl max-w-2xl w-full max-h-[90dvh] overflow-y-auto p-5 sm:p-7 pb-safe"
          >
            <CloudflareSettingsPanel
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
