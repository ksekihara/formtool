import { useEffect, useState, type FormEvent } from 'react';
import { api } from '../lib/api';
import type { CloudflareSettingsView, TurnstileKeyTestResult } from '../types/survey';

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
  const [turnstileKeySourceMismatch, setTurnstileKeySourceMismatch] = useState(false);
  const [clearTurnstileSecretKey, setClearTurnstileSecretKey] = useState(false);
  const [testingTurnstile, setTestingTurnstile] = useState(false);
  const [turnstileTestResult, setTurnstileTestResult] = useState<TurnstileKeyTestResult | null>(null);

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
        setTurnstileKeySourceMismatch(Boolean(s.turnstileKeySourceMismatch));
        setTurnstileTestResult(null);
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
      setTurnstileKeySourceMismatch(Boolean(s.turnstileKeySourceMismatch));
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

  const handleTestTurnstile = async () => {
    setTestingTurnstile(true);
    setTurnstileTestResult(null);
    setError(null);
    try {
      const res = await api.testTurnstileSecretKey(token, {
        turnstileSiteKey: turnstileSiteKey.trim() || undefined,
        turnstileSecretKey: turnstileSecretKey.trim() || undefined,
      });
      setTurnstileTestResult(res);
    } catch (err) {
      setTurnstileTestResult({
        ok: false,
        message: err instanceof Error ? err.message : 'Turnstile 疎通テストに失敗しました。',
      });
    } finally {
      setTestingTurnstile(false);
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
      <div className="flex items-center justify-between gap-3 pb-3 border-b border-[#BCC6C2]">
        <h2 id="cf-modal-title" className="text-[16px] font-bold text-[#222222]">
          Cloudflare API・Tunnel 連携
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
          {turnstileSecretUnreadable && (
            <div
              role="alert"
              className="px-3.5 py-2.5 rounded-[3px] border border-[#E5C98B] bg-[#FFF9EE] text-[13px] font-bold text-[#8A5A00]"
            >
              保存済み Turnstile Secret Key を復号できませんでした。再度入力して保存してください。
            </div>
          )}

          {/* Section 1: Cloudflare Turnstile */}
          <section className="border border-[#A8B3AF] bg-white rounded-[3px] p-4 space-y-4">
            <div className="flex items-center justify-between gap-3 pb-2 border-b border-[#D9DEDC]">
              <h3 className="text-[14px] font-bold text-[#222222] border-l-4 border-[var(--brand)] pl-2">
                Cloudflare Turnstile（ボット対策）
              </h3>
              <label className="inline-flex items-center gap-2 text-[12px] font-bold text-[#222222] cursor-pointer select-none">
                <input
                  type="checkbox"
                  checked={turnstileEnabled}
                  onChange={(e) => setTurnstileEnabled(e.target.checked)}
                  aria-label="Cloudflare Turnstile を有効にする"
                  className="w-4 h-4 accent-[var(--brand)] rounded-[3px] cursor-pointer shrink-0"
                />
                <span>有効</span>
              </label>
            </div>

            {turnstileEnvConfigured && (
              <div className="px-3 py-2 rounded-[3px] bg-[var(--brand-tint)] border border-[#9fb3c8] text-[12px] text-[var(--brand)]">
                環境変数（TURNSTILE_SITE_KEY / TURNSTILE_SECRET_KEY）が検出されています。上書きしない場合はそのまま有効化できます。
              </div>
            )}

            {turnstileKeySourceMismatch && (
              <div
                role="alert"
                className="px-3 py-2 rounded-[3px] border border-[#E5C98B] bg-[#FFF9EE] text-[12px] font-bold text-[#8A5A00]"
              >
                Site Key と Secret Key の取得元（管理画面保存値／環境変数）が混在しています。同じペアのキーを両方に設定して保存してください。
              </div>
            )}

            <div className="px-3 py-2 rounded-[3px] bg-[#F9FAFA] border border-[#D9DEDC] flex flex-col sm:flex-row sm:items-center justify-between gap-2 text-[12px]">
              <div className="min-w-0">
                <span className="font-bold text-[#222222]">許可ドメイン確認用（現在のホスト名）: </span>
                <span className="text-[#333333] break-all">
                  {typeof window !== 'undefined' ? window.location.hostname : ''}
                </span>
              </div>
              <button
                type="button"
                onClick={() =>
                  handleCopyText(
                    'host',
                    typeof window !== 'undefined' ? window.location.hostname : ''
                  )
                }
                className="h-7 px-2.5 text-[11px] font-bold text-[#222222] bg-white border border-[#8B9793] rounded-[3px] hover:bg-[#ECEFEE] cursor-pointer shrink-0 self-start sm:self-center"
              >
                {copiedSnippet === 'host' ? 'コピー済み' : 'コピー'}
              </button>
            </div>

            <div className="space-y-3">
              <div>
                <label htmlFor="cf-ts-site" className="block text-[12px] font-bold text-[#222222] mb-1">
                  サイトキー（Site Key）
                </label>
                <input
                  id="cf-ts-site"
                  type="text"
                  value={turnstileSiteKey}
                  onChange={(e) => setTurnstileSiteKey(e.target.value)}
                  placeholder="例: 0x4AAAAAAA..."
                  className="glass-input w-full h-9 px-3 rounded-[3px] text-[13px] text-[#222222] placeholder:text-[#666666] font-notosans"
                />
              </div>

              <div>
                <div className="flex items-center justify-between gap-2 mb-1">
                  <label htmlFor="cf-ts-secret" className="text-[12px] font-bold text-[#222222]">
                    シークレットキー（Secret Key）
                  </label>
                  {hasTurnstileSecretKey && !clearTurnstileSecretKey && (
                    <button
                      type="button"
                      onClick={() => {
                        setClearTurnstileSecretKey(true);
                        setTurnstileSecretKey('');
                      }}
                      className="text-[12px] font-bold text-[#B42323] hover:underline cursor-pointer"
                    >
                      保存済みキーを削除
                    </button>
                  )}
                </div>
                <div className="flex gap-1.5">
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

              <div className="flex flex-wrap items-center gap-2 pt-0.5">
                <button
                  type="button"
                  onClick={handleTestTurnstile}
                  disabled={testingTurnstile}
                  className="h-8 px-3 rounded-[3px] border border-[#8B9793] bg-white text-[12px] font-bold text-[#222222] hover:bg-[#ECEFEE] disabled:opacity-60 cursor-pointer"
                >
                  {testingTurnstile ? '確認中...' : 'Secret Key 疎通テスト'}
                </button>
                {turnstileTestResult && (
                  <span
                    className={`text-[12px] font-bold ${
                      turnstileTestResult.ok ? 'text-[#16835B]' : 'text-[#B42323]'
                    }`}
                  >
                    {turnstileTestResult.message}
                    {turnstileTestResult.siteKeyFormatOk === false && '（Site Key の形式もご確認ください）'}
                  </span>
                )}
              </div>
            </div>
          </section>

          {/* Section 2: Cloudflare Tunnel */}
          <section className="border border-[#A8B3AF] bg-white rounded-[3px] p-4 space-y-4">
            <div className="flex items-center justify-between gap-3 pb-2 border-b border-[#D9DEDC]">
              <h3 className="text-[14px] font-bold text-[#222222] border-l-4 border-[var(--brand)] pl-2">
                Cloudflare Tunnel（外部公開URL / Webhook連携）
              </h3>
              <label className="inline-flex items-center gap-2 text-[12px] font-bold text-[#222222] cursor-pointer select-none">
                <input
                  type="checkbox"
                  checked={tunnelEnabled}
                  onChange={(e) => setTunnelEnabled(e.target.checked)}
                  aria-label="Cloudflare Tunnel 公開URLを使用する"
                  className="w-4 h-4 accent-[var(--brand)] rounded-[3px] cursor-pointer shrink-0"
                />
                <span>有効</span>
              </label>
            </div>

            {tunnelEnvConfigured && (
              <div className="px-3 py-2 rounded-[3px] bg-[var(--brand-tint)] border border-[#9fb3c8] text-[12px] text-[var(--brand)]">
                環境変数 CLOUDFLARE_TUNNEL_PUBLIC_URL が設定されています。
              </div>
            )}

            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
              <div className="sm:col-span-3">
                <label htmlFor="cf-tunnel-url" className="block text-[12px] font-bold text-[#222222] mb-1">
                  Tunnel 公開URL（HTTPS）
                </label>
                <input
                  id="cf-tunnel-url"
                  type="url"
                  value={tunnelPublicUrl}
                  onChange={(e) => setTunnelPublicUrl(e.target.value)}
                  placeholder="https://survey.yourdomain.com"
                  className="glass-input w-full h-9 px-3 rounded-[3px] text-[13px] text-[#222222] placeholder:text-[#666666] font-notosans"
                />
              </div>
              <div className="sm:col-span-2">
                <label htmlFor="cf-tunnel-name" className="block text-[12px] font-bold text-[#222222] mb-1">
                  Tunnel 名（構成メモ）
                </label>
                <input
                  id="cf-tunnel-name"
                  type="text"
                  value={tunnelName}
                  onChange={(e) => setTunnelName(e.target.value)}
                  placeholder="kikuform-tunnel"
                  className="glass-input w-full h-9 px-3 rounded-[3px] text-[13px] text-[#222222] placeholder:text-[#666666] font-notosans"
                />
              </div>
              <div>
                <label htmlFor="cf-tunnel-port" className="block text-[12px] font-bold text-[#222222] mb-1">
                  ローカルポート
                </label>
                <input
                  id="cf-tunnel-port"
                  type="number"
                  min={1}
                  max={65535}
                  value={localPort}
                  onChange={(e) => setLocalPort(e.target.value)}
                  className="glass-input w-full h-9 px-3 rounded-[3px] text-[13px] text-[#222222] font-notosans tabular-nums"
                />
              </div>
            </div>

            <div className="space-y-2.5 pt-1">
              <div className="p-3 rounded-[3px] bg-[#222222] text-white space-y-2 border border-[#4A5250]">
                <div className="flex items-center justify-between gap-2 text-[12px]">
                  <span className="font-bold">クイック起動コマンド（cloudflared）</span>
                  <button
                    type="button"
                    onClick={() => handleCopyText('cmd', quickTunnelCmd)}
                    className="h-8 px-2.5 rounded-[3px] border border-[#A8B3AF] bg-[#333333] hover:bg-[#4A5250] text-[11px] font-bold text-white cursor-pointer"
                  >
                    {copiedSnippet === 'cmd' ? 'コピー済み' : 'コピー'}
                  </button>
                </div>
                <pre className="text-[12px] font-notosans overflow-x-auto whitespace-pre-wrap break-all text-[#e5e7eb]">
                  {quickTunnelCmd}
                </pre>
              </div>

              <div className="p-3 rounded-[3px] bg-[#222222] text-white space-y-2 border border-[#4A5250]">
                <div className="flex items-center justify-between gap-2 text-[12px]">
                  <span className="font-bold">名前付き Tunnel config.yml 例</span>
                  <button
                    type="button"
                    onClick={() => handleCopyText('yml', namedTunnelYml)}
                    className="h-8 px-2.5 rounded-[3px] border border-[#A8B3AF] bg-[#333333] hover:bg-[#4A5250] text-[11px] font-bold text-white cursor-pointer"
                  >
                    {copiedSnippet === 'yml' ? 'コピー済み' : 'コピー'}
                  </button>
                </div>
                <pre className="text-[12px] font-notosans overflow-x-auto whitespace-pre-wrap break-all text-[#e5e7eb]">
                  {namedTunnelYml}
                </pre>
              </div>

              <div className="p-3 rounded-[3px] bg-[#F9FAFA] border border-[#D9DEDC] flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                <div className="min-w-0">
                  <div className="text-[12px] font-bold text-[#222222]">Webhook エンドポイント URL</div>
                  <div className="text-[12px] font-notosans text-[#333333] break-all mt-0.5">
                    {webhookUrl}
                  </div>
                </div>
                <button
                  type="button"
                  onClick={() => handleCopyText('webhook', webhookUrl)}
                  className="h-8 px-3 text-[12px] font-bold text-[#222222] bg-white border border-[#8B9793] rounded-[3px] hover:bg-[#ECEFEE] cursor-pointer shrink-0 whitespace-nowrap"
                >
                  {copiedSnippet === 'webhook' ? 'コピー済み' : 'URLをコピー'}
                </button>
              </div>
            </div>
          </section>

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

          <div className="flex flex-col-reverse sm:flex-row items-stretch sm:items-center justify-end gap-2 pt-1">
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
              className="h-9 px-5 text-[13px] font-bold text-white bg-[var(--brand)] rounded-[3px] hover:bg-[var(--brand-dark)] disabled:opacity-60 cursor-pointer shadow-none"
            >
              {saving ? '保存中...' : '設定を暗号化して保存'}
            </button>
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

export function CloudflareSettingsModal({
  open,
  token,
  onClose,
  onStatusUpdated,
}: CloudflareSettingsModalProps) {
  if (!open) return null;
  return (
    <div
      className="fixed inset-0 z-50 bg-black/45 flex items-end sm:items-center justify-center sm:p-4"
      role="dialog"
      aria-modal="true"
      aria-labelledby="cf-modal-title"
      onMouseDown={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div className="bg-white border border-[#D9DEDC] shadow-[0_8px_24px_rgba(0,0,0,0.12)] rounded-[3px] max-w-2xl w-full max-h-[90dvh] overflow-y-auto p-4 sm:p-6 pb-safe">
        <CloudflareSettingsPanel
          active={open}
          token={token}
          onClose={onClose}
          onStatusUpdated={() => onStatusUpdated?.()}
        />
      </div>
    </div>
  );
}
