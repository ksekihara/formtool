import { useCallback, useEffect, useState } from 'react';
import {
  AlertTriangle,
  ArrowLeft,
  Check,
  Copy,
  ExternalLink,
} from 'lucide-react';
import { api } from '../lib/api';
import type {
  AuthStatus,
  CloudflareSettingsView,
  DocumentSealSettingsView,
  SmtpSettingsView,
  StripeSettingsView,
} from '../types/survey';
import { AccountProfilePanel } from './AccountProfileModal';
import { CloudflareSettingsPanel } from './CloudflareSettingsModal';
import { SealSettingsPanel } from './SealSettingsModal';
import { SmtpSettingsPanel } from './SmtpSettingsModal';
import { StripeSettingsPanel } from './StripeSettingsModal';
import { UserManagementPanel } from './UserManagementModal';

export type AdminSettingsTab =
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
}

const VALID_TABS: AdminSettingsTab[] = [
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
  return 'stripe';
}

export function AdminSettingsPage({
  token,
  authStatus,
  initialTab,
  onNavigate,
  onAuthRefresh,
  onProfileSaved,
}: AdminSettingsPageProps) {
  const [activeTab, setActiveTab] = useState<AdminSettingsTab>(() => {
    if (initialTab) return initialTab;
    if (typeof window !== 'undefined') {
      const q = new URLSearchParams(window.location.search).get('tab');
      return parseSettingsTab(q);
    }
    return 'stripe';
  });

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
      meta: '表示名・アイコン',
    },
  ];

  const webhookEndpoint = `${activeOrigin}/api/stripe/webhook`;
  const publicBaseUrl = `${activeOrigin}/s/`;
  const healthEndpoint = `${activeOrigin}/api/health`;

  return (
    <main className="max-w-6xl mx-auto px-0 sm:px-6 py-0 sm:py-6 bg-white sm:bg-transparent">
      <div className="px-4 pt-4 sm:px-0 sm:pt-0 pb-4 border-b border-slate-300 space-y-2">
        <button
          type="button"
          onClick={() => onNavigate('/admin')}
          className="inline-flex items-center gap-1.5 text-xs font-semibold text-[#003f73] hover:underline cursor-pointer whitespace-nowrap"
        >
          <ArrowLeft className="w-3.5 h-3.5" aria-hidden="true" />
          <span>フォーム一覧に戻る</span>
        </button>

        <h1 className="text-xl font-bold text-[#1a1f26]">システム設定</h1>
      </div>

      {/* Mobile horizontal tab navigation */}
      <nav
        aria-label="設定メニュー"
        className="mt-3 px-4 sm:px-0 lg:hidden flex items-center gap-1.5 overflow-x-auto pb-2"
      >
        {navItems.map((item) => {
          const isSelected = activeTab === item.id;
          return (
            <button
              key={item.id}
              type="button"
              onClick={() => handleSelectTab(item.id)}
              className={`min-h-[38px] px-3 py-1.5 rounded text-xs font-semibold inline-flex items-center gap-1.5 whitespace-nowrap shrink-0 cursor-pointer border ${
                isSelected
                  ? 'bg-[#003f73] text-white border-[#003f73]'
                  : 'bg-white text-[#1a1f26] border-slate-300 hover:bg-slate-50'
              }`}
            >
              <span>{item.label}</span>
              {item.alert && (
                <AlertTriangle
                  className={`w-3.5 h-3.5 shrink-0 ${isSelected ? 'text-amber-300' : 'text-amber-700'}`}
                  aria-label="要確認"
                />
              )}
            </button>
          );
        })}
      </nav>

      {/* Main 2-column workspace */}
      <div className="mt-3 sm:mt-5 flex flex-col lg:flex-row lg:items-start gap-5">
        <aside className="hidden lg:block w-60 shrink-0 sticky top-20">
          <nav aria-label="設定カテゴリ" className="bg-white border border-slate-300 rounded divide-y divide-slate-200 overflow-hidden">
            {navItems.map((item) => {
              const isSelected = activeTab === item.id;
              return (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => handleSelectTab(item.id)}
                  className={`w-full px-3.5 py-2.5 text-left flex items-center gap-2.5 transition-colors cursor-pointer ${
                    isSelected
                      ? 'bg-[#eef3f8] text-[#003f73]'
                      : 'bg-white text-[#1a1f26] hover:bg-[#f4f6f8]'
                  }`}
                >
                  <div className="min-w-0 flex-1">
                    <div className="text-[13px] font-bold truncate">{item.label}</div>
                    <div
                      className={`text-[11px] truncate mt-0.5 ${
                        item.alert
                          ? 'text-amber-800 font-semibold'
                          : isSelected
                            ? 'text-[#003f73]'
                            : 'text-[#4b5563]'
                      }`}
                    >
                      {item.meta}
                    </div>
                  </div>
                  {item.alert && (
                    <AlertTriangle className="w-4 h-4 text-amber-700 shrink-0" aria-label="要確認" />
                  )}
                </button>
              );
            })}
          </nav>
        </aside>

        <section className="flex-1 min-w-0 bg-white border-y sm:border border-slate-300 rounded-none sm:rounded p-4 sm:p-6">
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
              <div className="pb-3 border-b border-slate-200">
                <h2 className="text-base font-bold text-[#1a1f26]">API・Webhook エンドポイント情報</h2>
              </div>

              <div className="border border-slate-300 rounded overflow-hidden overflow-x-auto">
                <table className="w-full border-collapse text-sm text-left">
                  <thead>
                    <tr className="bg-[#f1f5f9] border-b border-slate-300 text-xs font-bold text-[#334155]">
                      <th className="py-2 px-3 border-r border-slate-200">連携項目</th>
                      <th className="py-2 px-3 border-r border-slate-200">状態</th>
                      <th className="py-2 px-3 text-right">設定</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-200 text-xs">
                    <tr>
                      <td className="py-2.5 px-3 border-r border-slate-200 font-semibold text-[#1a1f26]">
                        決済API（Stripe）
                      </td>
                      <td className="py-2.5 px-3 border-r border-slate-200 text-[#334155]">
                        {stripeSummary?.enabled
                          ? `${stripeSummary.mode === 'live' ? '本番環境' : 'テスト環境'} / キー${stripeSummary.hasSecretKey ? '設定済' : '未設定'}`
                          : '無効'}
                      </td>
                      <td className="py-2.5 px-3 text-right">
                        <button
                          type="button"
                          onClick={() => handleSelectTab('stripe')}
                          className="text-[#003f73] font-semibold hover:underline cursor-pointer"
                        >
                          変更
                        </button>
                      </td>
                    </tr>
                    <tr>
                      <td className="py-2.5 px-3 border-r border-slate-200 font-semibold text-[#1a1f26]">
                        SMTP メール配信
                      </td>
                      <td className="py-2.5 px-3 border-r border-slate-200 text-[#334155]">
                        {smtpSummary?.enabled
                          ? `${smtpSummary.host || '設定済'} / ${smtpSummary.emailFormat === 'plain' ? 'テキスト' : 'HTML'}`
                          : '停止中'}
                      </td>
                      <td className="py-2.5 px-3 text-right">
                        <button
                          type="button"
                          onClick={() => handleSelectTab('smtp')}
                          className="text-[#003f73] font-semibold hover:underline cursor-pointer"
                        >
                          変更
                        </button>
                      </td>
                    </tr>
                    <tr>
                      <td className="py-2.5 px-3 border-r border-slate-200 font-semibold text-[#1a1f26]">
                        Cloudflare 連携
                      </td>
                      <td className="py-2.5 px-3 border-r border-slate-200 text-[#334155]">
                        Turnstile: {cfSummary?.turnstileEnabled ? '有効' : '無効'} / Tunnel:{' '}
                        {cfSummary?.tunnelEnabled && cfSummary.tunnelPublicUrl
                          ? cfSummary.tunnelPublicUrl
                          : '無効'}
                      </td>
                      <td className="py-2.5 px-3 text-right">
                        <button
                          type="button"
                          onClick={() => handleSelectTab('cloudflare')}
                          className="text-[#003f73] font-semibold hover:underline cursor-pointer"
                        >
                          変更
                        </button>
                      </td>
                    </tr>
                  </tbody>
                </table>
              </div>

              <div className="space-y-2.5">
                <h3 className="text-sm font-bold text-[#1a1f26]">外部サービス登録用URL</h3>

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
                    className="p-3 rounded border border-slate-300 bg-white flex flex-col sm:flex-row sm:items-center justify-between gap-2"
                  >
                    <div className="min-w-0">
                      <div className="text-xs font-bold text-[#1a1f26]">{ep.label}</div>
                      <code className="block mt-1 text-xs font-notosans text-[#334155] break-all">
                        {ep.url}
                      </code>
                    </div>
                    <div className="flex items-center gap-1.5 shrink-0">
                      <button
                        type="button"
                        onClick={() => handleCopy(ep.id, ep.url)}
                        className="min-h-[34px] px-2.5 text-xs font-semibold text-[#1a1f26] bg-white border border-slate-300 rounded hover:bg-slate-50 inline-flex items-center gap-1 cursor-pointer"
                      >
                        {copiedId === ep.id ? (
                          <>
                            <Check className="w-3.5 h-3.5 text-emerald-700" />
                            <span className="text-emerald-800">コピー済</span>
                          </>
                        ) : (
                          <>
                            <Copy className="w-3.5 h-3.5" />
                            <span>コピー</span>
                          </>
                        )}
                      </button>
                      {ep.id === 'health' && (
                        <a
                          href="/api/health"
                          target="_blank"
                          rel="noopener noreferrer"
                          aria-label="ヘルスチェックを開く"
                          className="min-w-[34px] min-h-[34px] inline-flex items-center justify-center text-[#1a1f26] bg-white border border-slate-300 rounded hover:bg-slate-50"
                        >
                          <ExternalLink className="w-3.5 h-3.5" />
                        </a>
                      )}
                    </div>
                  </div>
                ))}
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
              <div className="pb-3 border-b border-slate-200">
                <h2 className="text-base font-bold text-[#1a1f26]">マイアカウント設定</h2>
                <p className="text-xs text-[#4b5563] mt-0.5 font-notosans break-words [overflow-wrap:anywhere]">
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
            </div>
          )}
        </section>
      </div>
    </main>
  );
}
