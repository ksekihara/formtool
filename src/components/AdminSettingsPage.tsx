import { useCallback, useEffect, useState } from 'react';
import { api } from '../lib/api';
import type {
  AppearanceSettingsView,
  AuthStatus,
  CloudflareSettingsView,
  DocumentSealSettingsView,
  SmtpSettingsView,
  StripeSettingsView,
} from '../types/survey';
import { AccountProfilePanel } from './AccountProfileModal';
import { AppearanceSettingsPanel } from './AppearanceSettingsPanel';
import { PasskeyManagerPanel } from './PasskeyManagerPanel';
import { CloudflareSettingsPanel } from './CloudflareSettingsModal';
import { SealSettingsPanel } from './SealSettingsModal';
import { SmtpSettingsPanel } from './SmtpSettingsModal';
import { StripeSettingsPanel } from './StripeSettingsModal';
import { UserManagementPanel } from './UserManagementModal';

export type AdminSettingsTab =
  | 'appearance'
  | 'stripe'
  | 'seal'
  | 'smtp'
  | 'cloudflare'
  | 'api'
  | 'users'
  | 'profile';

interface AdminSettingsPageProps {
  token: string | null;
  authStatus: AuthStatus | null;
  initialTab?: AdminSettingsTab;
  onNavigate: (path: string) => void;
  onAuthRefresh?: () => void;
  onProfileSaved?: (updated: { displayName: string; avatarUrl: string | null }) => void;
  onAppearanceSaved?: (updated: AppearanceSettingsView) => void;
}

const VALID_TABS: AdminSettingsTab[] = [
  'appearance',
  'stripe',
  'seal',
  'smtp',
  'cloudflare',
  'api',
  'users',
  'profile',
];

export function parseSettingsTab(raw: string | null | undefined): AdminSettingsTab {
  if (raw && VALID_TABS.includes(raw as AdminSettingsTab)) {
    return raw as AdminSettingsTab;
  }
  return 'appearance';
}

export function AdminSettingsPage({
  token,
  authStatus,
  initialTab,
  onNavigate,
  onAuthRefresh,
  onProfileSaved,
  onAppearanceSaved,
}: AdminSettingsPageProps) {
  const [activeTab, setActiveTab] = useState<AdminSettingsTab>(() => {
    if (initialTab) return initialTab;
    if (typeof window !== 'undefined') {
      const q = new URLSearchParams(window.location.search).get('tab');
      return parseSettingsTab(q);
    }
    return 'appearance';
  });

  const [appearanceSummary, setAppearanceSummary] = useState<AppearanceSettingsView | null>(null);
  const [stripeSummary, setStripeSummary] = useState<StripeSettingsView | null>(null);
  const [sealSummary, setSealSummary] = useState<DocumentSealSettingsView | null>(null);
  const [smtpSummary, setSmtpSummary] = useState<SmtpSettingsView | null>(null);
  const [cfSummary, setCfSummary] = useState<CloudflareSettingsView | null>(null);
  const [copiedId, setCopiedId] = useState<string | null>(null);

  useEffect(() => {
    if (initialTab) {
      setActiveTab(initialTab);
    }
  }, [initialTab]);

  const refreshSummaries = useCallback(() => {
    api
      .getAppearanceSettings(token)
      .then((res) => setAppearanceSummary(res.settings))
      .catch(() => undefined);
    api
      .getStripeSettings(token)
      .then((res) => setStripeSummary(res.settings))
      .catch(() => undefined);
    api
      .getSealSettings(token)
      .then((res) => setSealSummary(res.settings))
      .catch(() => undefined);
    api
      .getSmtpSettings(token)
      .then((res) => setSmtpSummary(res.settings))
      .catch(() => undefined);
    api
      .getCloudflareSettings(token)
      .then((res) => setCfSummary(res.settings))
      .catch(() => undefined);
  }, [token]);

  useEffect(() => {
    refreshSummaries();
  }, [refreshSummaries]);

  const handleSelectTab = (tab: AdminSettingsTab) => {
    setActiveTab(tab);
    if (typeof window !== 'undefined') {
      const nextUrl = `/admin/settings?tab=${tab}`;
      if (window.location.pathname + window.location.search !== nextUrl) {
        window.history.replaceState({}, '', nextUrl);
      }
    }
  };

  const handleCopy = async (id: string, value: string) => {
    try {
      await navigator.clipboard.writeText(value);
      setCopiedId(id);
      setTimeout(() => setCopiedId(null), 1600);
    } catch {
      // ignore clipboard errors
    }
  };

  const activeOrigin =
    (cfSummary?.tunnelEnabled && cfSummary.tunnelPublicUrl
      ? cfSummary.tunnelPublicUrl.replace(/\/+$/, '')
      : '') || (typeof window !== 'undefined' ? window.location.origin : '');

  const smtpNeedsAttention = Boolean(
    smtpSummary?.lastDeliveryError || smtpSummary?.passwordUnreadable
  );

  const navItems: Array<{
    id: AdminSettingsTab;
    label: string;
    meta: string;
    alert?: boolean;
  }> = [
    {
      id: 'appearance',
      label: 'テーマ・タイトル設定',
      meta: appearanceSummary
        ? `${appearanceSummary.themeColor} / 表示名`
        : 'テーマカラー・ページタイトル',
    },
    {
      id: 'stripe',
      label: 'カード決済（Stripe）',
      meta: stripeSummary
        ? stripeSummary.enabled
          ? `${stripeSummary.mode === 'live' ? '本番' : 'テスト'} / 有効`
          : '無効 / 領収書設定'
        : '決済・インボイス番号',
    },
    {
      id: 'seal',
      label: '発行元・電子印鑑',
      meta: sealSummary
        ? [
            sealSummary.sealImageDataUrl ? '印鑑設定済' : null,
            sealSummary.signatureImageDataUrl ? 'サイン設定済' : null,
          ]
            .filter(Boolean)
            .join(' / ') || '印鑑・サイン未設定'
        : '電子印鑑・署名登録',
    },
    {
      id: 'smtp',
      label: 'メール通知（SMTP）',
      meta: smtpNeedsAttention
        ? 'エラー要確認'
        : smtpSummary
          ? smtpSummary.enabled
            ? `有効 / ${smtpSummary.emailFormat === 'plain' ? 'テキスト' : 'HTML'}`
            : '停止中'
          : '配信サーバー設定',
      alert: smtpNeedsAttention,
    },
    {
      id: 'cloudflare',
      label: 'Cloudflare連携',
      meta: cfSummary
        ? [
            cfSummary.turnstileEnabled ? 'Turnstile' : null,
            cfSummary.tunnelEnabled ? 'Tunnel' : null,
          ]
            .filter(Boolean)
            .join(' / ') || '未設定'
        : 'Turnstile / Tunnel',
    },
    {
      id: 'api',
      label: 'API・Webhook情報',
      meta: '連携URL・稼働状況',
    },
    {
      id: 'users',
      label: '管理者ユーザー',
      meta: '権限・アカウント管理',
    },
    {
      id: 'profile',
      label: 'マイアカウント',
      meta: '表示名・アイコン・パスキー',
    },
  ];

  const webhookEndpoint = `${activeOrigin}/api/stripe/webhook`;
  const publicBaseUrl = `${activeOrigin}/s/`;
  const healthEndpoint = `${activeOrigin}/api/health`;

  return (
    <main className="max-w-6xl mx-auto px-4 sm:px-6 lg:px-8 py-5 sm:py-6 bg-white space-y-4">
      <div className="pb-3.5 border-b border-[#C4D0CA] space-y-1.5">
        <button
          type="button"
          onClick={() => onNavigate('/admin')}
          className="text-[12px] font-bold text-[var(--brand-link)] hover:underline cursor-pointer"
        >
          ← フォーム一覧に戻る
        </button>

        <h1 className="text-[22px] sm:text-[24px] font-bold text-[#222222] tracking-tight border-l-4 border-[var(--brand)] pl-3">
          システム設定
        </h1>
      </div>

      {/* Mobile horizontal tab bar */}
      <nav
        aria-label="設定メニュー"
        className="lg:hidden flex items-center gap-1.5 overflow-x-auto pb-2 border-b border-[#DCE3DF]"
      >
        {navItems.map((item) => {
          const isSelected = activeTab === item.id;
          return (
            <button
              key={item.id}
              type="button"
              onClick={() => handleSelectTab(item.id)}
              className={`h-8 px-3 rounded-[2px] text-[12px] font-bold whitespace-nowrap shrink-0 cursor-pointer border transition-colors ${
                isSelected
                  ? 'bg-[var(--brand)] text-white border-[var(--brand)]'
                  : 'bg-[var(--brand-tint)] text-[#222222] border-[#C4D0CA] hover:bg-[var(--brand-tint-hover)]'
              }`}
            >
              {item.label}
              {item.alert ? '（要確認）' : ''}
            </button>
          );
        })}
      </nav>

      {/* Main 2-column layout */}
      <div className="flex flex-col lg:flex-row lg:items-start gap-5">
        <aside className="hidden lg:block w-56 shrink-0 sticky top-[6.5rem]">
          <nav
            aria-label="設定カテゴリ"
            className="bg-white border border-[#B8C6BF] border-t-2 border-t-[var(--brand)] divide-y divide-[#DCE3DF] overflow-hidden"
          >
            {navItems.map((item) => {
              const isSelected = activeTab === item.id;
              return (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => handleSelectTab(item.id)}
                  className={`w-full px-3.5 py-2.5 text-left cursor-pointer transition-colors ${
                    isSelected
                      ? 'bg-[var(--brand)] text-white'
                      : 'bg-white text-[#222222] hover:bg-[var(--brand-tint-soft)]'
                  }`}
                >
                  <div className="text-[13px] font-bold truncate">
                    {item.label}
                    {item.alert ? '（要確認）' : ''}
                  </div>
                  <div
                    className={`text-[11px] truncate mt-0.5 ${
                      isSelected
                        ? 'text-[var(--brand-subtext)]'
                        : item.alert
                          ? 'text-[#8A5A00] font-semibold'
                          : 'text-[#666666]'
                    }`}
                  >
                    {item.meta}
                  </div>
                </button>
              );
            })}
          </nav>
        </aside>

        <section className="flex-1 min-w-0 bg-white border border-[#C4D0CA] p-4 sm:p-6">
          {activeTab === 'appearance' && (
            <AppearanceSettingsPanel
              active={activeTab === 'appearance'}
              token={token}
              onStatusUpdated={(s) => {
                setAppearanceSummary(s);
                onAppearanceSaved?.(s);
              }}
            />
          )}

          {activeTab === 'stripe' && (
            <StripeSettingsPanel
              active={activeTab === 'stripe'}
              token={token}
              publicOriginHint={activeOrigin}
              onStatusUpdated={(s) => {
                if (s) setStripeSummary(s);
              }}
            />
          )}

          {activeTab === 'seal' && (
            <SealSettingsPanel
              active={activeTab === 'seal'}
              token={token}
              onStatusUpdated={(s) => {
                if (s) setSealSummary(s);
                refreshSummaries();
              }}
            />
          )}

          {activeTab === 'smtp' && (
            <SmtpSettingsPanel
              active={activeTab === 'smtp'}
              token={token}
              onStatusUpdated={refreshSummaries}
            />
          )}

          {activeTab === 'cloudflare' && (
            <CloudflareSettingsPanel
              active={activeTab === 'cloudflare'}
              token={token}
              onStatusUpdated={(s) => {
                if (s) setCfSummary(s);
              }}
            />
          )}

          {activeTab === 'api' && (
            <div className="space-y-5">
              <div className="pb-2.5 border-b border-[#C4D0CA]">
                <h2 className="text-[15px] font-bold text-[#222222] flex items-center gap-2">
                  <span className="bank-section-marker" aria-hidden="true" />
                  <span>API・Webhook エンドポイント情報</span>
                </h2>
              </div>

              <div className="border border-[#B8C6BF] border-t-2 border-t-[var(--brand)] overflow-x-auto">
                <table className="w-full border-collapse text-[13px] text-left">
                  <thead>
                    <tr className="bg-[var(--brand-tint-header)] border-b border-[#B8C6BF] font-bold text-[#222222]">
                      <th className="py-2.5 px-3.5 border-r border-[#C9D3CE]">連携項目</th>
                      <th className="py-2.5 px-3.5 border-r border-[#C9D3CE]">状態</th>
                      <th className="py-2.5 px-3.5 text-center w-[76px]">操作</th>
                    </tr>
                  </thead>
                  <tbody>
                    <tr className="border-b border-[#DCE3DF]">
                      <td className="py-2.5 px-3.5 border-r border-[#DCE3DF] font-bold text-[#222222]">
                        決済API（Stripe）
                      </td>
                      <td className="py-2.5 px-3.5 border-r border-[#DCE3DF] text-[#333333]">
                        {stripeSummary?.enabled
                          ? `${stripeSummary.mode === 'live' ? '本番環境' : 'テスト環境'} / キー${stripeSummary.hasSecretKey ? '設定済' : '未設定'}`
                          : '無効'}
                      </td>
                      <td className="py-2.5 px-3.5 text-center">
                        <button
                          type="button"
                          onClick={() => handleSelectTab('stripe')}
                          className="text-[var(--brand-link)] font-bold underline cursor-pointer"
                        >
                          変更
                        </button>
                      </td>
                    </tr>
                    <tr className="border-b border-[#DCE3DF]">
                      <td className="py-2.5 px-3.5 border-r border-[#DCE3DF] font-bold text-[#222222]">
                        SMTP メール配信
                      </td>
                      <td className="py-2.5 px-3.5 border-r border-[#DCE3DF] text-[#333333]">
                        {smtpSummary?.enabled
                          ? `${smtpSummary.host || '設定済'} / ${smtpSummary.emailFormat === 'plain' ? 'テキスト' : 'HTML'}`
                          : '停止中'}
                      </td>
                      <td className="py-2.5 px-3.5 text-center">
                        <button
                          type="button"
                          onClick={() => handleSelectTab('smtp')}
                          className="text-[var(--brand-link)] font-bold underline cursor-pointer"
                        >
                          変更
                        </button>
                      </td>
                    </tr>
                    <tr>
                      <td className="py-2.5 px-3.5 border-r border-[#DCE3DF] font-bold text-[#222222]">
                        Cloudflare 連携
                      </td>
                      <td className="py-2.5 px-3.5 border-r border-[#DCE3DF] text-[#333333]">
                        Turnstile: {cfSummary?.turnstileEnabled ? '有効' : '無効'} / Tunnel:{' '}
                        {cfSummary?.tunnelEnabled && cfSummary.tunnelPublicUrl
                          ? cfSummary.tunnelPublicUrl
                          : '無効'}
                      </td>
                      <td className="py-2.5 px-3.5 text-center">
                        <button
                          type="button"
                          onClick={() => handleSelectTab('cloudflare')}
                          className="text-[var(--brand-link)] font-bold underline cursor-pointer"
                        >
                          変更
                        </button>
                      </td>
                    </tr>
                  </tbody>
                </table>
              </div>

              <div className="space-y-2.5">
                <h3 className="text-[13px] font-bold text-[#222222] flex items-center gap-2">
                  <span className="bank-section-marker" aria-hidden="true" />
                  <span>外部サービス登録用URL</span>
                </h3>
                <div className="border border-[#B8C6BF] divide-y divide-[#DCE3DF]">
                  {[
                    {
                      id: 'webhook',
                      label: 'Stripe Webhook 受信 URL（payment_intent.succeeded / checkout.session.completed）',
                      url: webhookEndpoint,
                    },
                    {
                      id: 'public-base',
                      label: '公開アンケート ベース URL',
                      url: publicBaseUrl,
                    },
                    {
                      id: 'health',
                      label: 'システム死活監視エンドポイント（GET）',
                      url: healthEndpoint,
                    },
                  ].map((ep) => (
                    <div
                      key={ep.id}
                      className="px-4 py-3 bg-white flex flex-col sm:flex-row sm:items-center justify-between gap-2.5"
                    >
                      <div className="min-w-0">
                        <div className="text-[13px] font-bold text-[#222222]">{ep.label}</div>
                        <code className="block mt-1 text-[12px] font-notosans text-[#555555] break-all">
                          {ep.url}
                        </code>
                      </div>
                      <div className="flex items-center gap-1.5 shrink-0">
                        <button
                          type="button"
                          onClick={() => handleCopy(ep.id, ep.url)}
                          className="h-8 px-3 rounded-[2px] text-[12px] font-bold text-white bg-[var(--brand)] hover:bg-[var(--brand-dark)] cursor-pointer"
                        >
                          {copiedId === ep.id ? 'コピー済' : 'コピー'}
                        </button>
                        {ep.id === 'health' && (
                          <a
                            href="/api/health"
                            target="_blank"
                            rel="noopener noreferrer"
                            className="h-8 px-3 rounded-[2px] text-[12px] font-bold text-[var(--brand)] bg-white border border-[var(--brand)] hover:bg-[var(--brand-tint)] inline-flex items-center"
                          >
                            開く
                          </a>
                        )}
                      </div>
                    </div>
                  ))}
                </div>
              </div>
            </div>
          )}

          {activeTab === 'users' && (
            <UserManagementPanel
              active={activeTab === 'users'}
              token={token}
              currentUserEmail={authStatus?.userEmail}
              currentUserRole={authStatus?.userRole}
              onUsersUpdated={onAuthRefresh}
            />
          )}

          {activeTab === 'profile' && authStatus?.userEmail && (
            <div className="space-y-4">
              <div className="pb-2 border-b border-[#D9DEDC]">
                <h2 className="text-sm font-bold text-[#222222]">マイアカウント設定</h2>
                <p className="text-xs text-[#555555] mt-0.5 font-notosans break-words [overflow-wrap:anywhere]">
                  {authStatus.userEmail}
                </p>
              </div>

              <AccountProfilePanel
                token={token}
                initialDisplayName={authStatus.displayName || authStatus.userEmail}
                userEmail={authStatus.userEmail}
                initialAvatarUrl={authStatus.avatarUrl ?? null}
                onSaved={(updated) => {
                  onProfileSaved?.(updated);
                }}
              />

              <PasskeyManagerPanel token={token} />
            </div>
          )}
        </section>
      </div>
    </main>
  );
}
