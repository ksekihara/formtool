import { useCallback, useEffect, useState } from 'react';
import {
  AlertTriangle,
  ArrowLeft,
  Check,
  Copy,
  CreditCard,
  ExternalLink,
  Globe,
  Mail,
  ShieldCheck,
  UserCog,
  Users,
  Webhook,
} from 'lucide-react';
import { api } from '../lib/api';
import type {
  AuthStatus,
  CloudflareSettingsView,
  SmtpSettingsView,
  StripeSettingsView,
} from '../types/survey';
import { AccountProfilePanel } from './AccountProfileModal';
import { CloudflareSettingsPanel } from './CloudflareSettingsModal';
import { SmtpSettingsPanel } from './SmtpSettingsModal';
import { StripeSettingsPanel } from './StripeSettingsModal';
import { UserManagementPanel } from './UserManagementModal';

export type AdminSettingsTab =
  | 'stripe'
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
    icon: typeof CreditCard;
    iconColor: string;
  }> = [
    {
      id: 'stripe',
      label: 'カード決済（Stripe）',
      meta: stripeSummary
        ? stripeSummary.enabled
          ? `${stripeSummary.mode === 'live' ? '本番' : 'テスト'} · 有効`
          : '無効 · 領収書設定'
        : '決済・インボイス番号',
      icon: CreditCard,
      iconColor: 'text-indigo-700',
    },
    {
      id: 'smtp',
      label: 'メール通知（SMTP）',
      meta: smtpNeedsAttention
        ? 'エラー要確認'
        : smtpSummary
          ? smtpSummary.enabled
            ? `有効 · ${smtpSummary.emailFormat === 'plain' ? 'テキスト' : 'HTML'}`
            : '停止中'
          : '配信サーバー設定',
      alert: smtpNeedsAttention,
      icon: Mail,
      iconColor: 'text-blue-700',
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
            .join(' · ') || '未設定'
        : 'Turnstile · Tunnel',
      icon: ShieldCheck,
      iconColor: 'text-orange-600',
    },
    {
      id: 'api',
      label: 'API・Webhook情報',
      meta: '連携URL・稼働状況',
      icon: Webhook,
      iconColor: 'text-emerald-700',
    },
    {
      id: 'users',
      label: '管理者ユーザー',
      meta: '権限・アカウント管理',
      icon: Users,
      iconColor: 'text-slate-700',
    },
    {
      id: 'profile',
      label: 'マイアカウント',
      meta: '表示名・アイコン',
      icon: UserCog,
      iconColor: 'text-blue-700',
    },
  ];

  const webhookEndpoint = `${activeOrigin}/api/stripe/webhook`;
  const publicBaseUrl = `${activeOrigin}/s/`;
  const healthEndpoint = `${activeOrigin}/api/health`;

  return (
    <main className="max-w-6xl mx-auto px-4 sm:px-6 py-6 sm:py-8">
      {/* Page Header */}
      <div className="pb-5 border-b border-slate-300/70 space-y-3">
        <button
          type="button"
          onClick={() => onNavigate('/admin')}
          className="inline-flex items-center gap-1.5 text-sm font-semibold text-slate-700 hover:text-blue-700 cursor-pointer whitespace-nowrap"
        >
          <ArrowLeft className="w-4 h-4" aria-hidden="true" />
          <span>アンケート管理一覧に戻る</span>
        </button>

        <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-2">
          <div>
            <h1 className="text-xl sm:text-2xl font-bold text-slate-900">システム設定</h1>
            <p className="mt-1 text-sm text-slate-700">
              カード決済（Stripe）・メール通知（SMTP）・Cloudflare連携・外部API・管理者ユーザーを一括管理します
            </p>
          </div>
        </div>
      </div>

      {/* Mobile horizontal tab navigation */}
      <nav
        aria-label="設定メニュー"
        className="mt-5 lg:hidden flex items-center gap-1.5 overflow-x-auto pb-2 -mx-1 px-1"
      >
        {navItems.map((item) => {
          const Icon = item.icon;
          const isSelected = activeTab === item.id;
          return (
            <button
              key={item.id}
              type="button"
              onClick={() => handleSelectTab(item.id)}
              className={`min-h-[44px] px-3.5 py-2 rounded-md text-sm font-bold inline-flex items-center gap-2 whitespace-nowrap shrink-0 cursor-pointer transition-colors border ${
                isSelected
                  ? 'bg-[#0b4a8b] text-white border-[#0b4a8b] shadow-xs'
                  : 'bg-white text-slate-800 border-slate-300 hover:bg-slate-50'
              }`}
            >
              <Icon
                className={`w-4 h-4 shrink-0 ${isSelected ? 'text-white' : item.iconColor}`}
                aria-hidden="true"
              />
              <span>{item.label}</span>
              {item.alert && (
                <AlertTriangle
                  className={`w-3.5 h-3.5 shrink-0 ${isSelected ? 'text-amber-300' : 'text-amber-600'}`}
                  aria-label="要確認"
                />
              )}
            </button>
          );
        })}
      </nav>

      {/* Main 2-column workspace */}
      <div className="mt-5 lg:mt-6 flex flex-col lg:flex-row lg:items-start gap-6">
        {/* Desktop Sidebar */}
        <aside className="hidden lg:block w-64 shrink-0 sticky top-24">
          <nav aria-label="設定カテゴリ" className="glass-card rounded-lg p-2 space-y-1">
            {navItems.map((item) => {
              const Icon = item.icon;
              const isSelected = activeTab === item.id;
              return (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => handleSelectTab(item.id)}
                  className={`w-full min-h-[52px] px-3.5 py-2.5 rounded-md text-left flex items-center gap-3 transition-colors cursor-pointer ${
                    isSelected
                      ? 'bg-[#0b4a8b]/10 text-[#083769] ring-1 ring-[#0b4a8b]/30'
                      : 'text-slate-800 hover:bg-slate-100'
                  }`}
                >
                  <Icon
                    className={`w-4.5 h-4.5 shrink-0 ${
                      isSelected ? 'text-[#0b4a8b]' : item.iconColor
                    }`}
                    aria-hidden="true"
                  />
                  <div className="min-w-0 flex-1">
                    <div className="text-sm font-bold truncate">{item.label}</div>
                    <div
                      className={`text-xs truncate ${
                        item.alert
                          ? 'text-amber-700 font-semibold'
                          : isSelected
                            ? 'text-[#0b4a8b]'
                            : 'text-slate-600'
                      }`}
                    >
                      {item.meta}
                    </div>
                  </div>
                </button>
              );
            })}
          </nav>
        </aside>

        {/* Active Setting Panel */}
        <section className="flex-1 min-w-0 glass-card rounded-lg p-5 sm:p-7">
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
            <div className="space-y-6">
              <div className="flex items-center gap-3 pb-4 border-b border-slate-200">
                <span className="w-10 h-10 rounded-xl bg-emerald-50 border border-emerald-200 flex items-center justify-center text-emerald-700 shrink-0">
                  <Webhook className="w-5 h-5" aria-hidden="true" />
                </span>
                <div className="min-w-0">
                  <h2 className="text-lg font-bold text-slate-900">API・Webhook エンドポイント情報</h2>
                  <p className="text-[13px] text-slate-700">
                    外部サービス連携用のエンドポイントURLおよび各API機能の連携状況を確認できます
                  </p>
                </div>
              </div>

              {/* Integration Summary Table */}
              <div className="divide-y divide-slate-200 border border-slate-200 rounded-xl bg-white/80 overflow-hidden">
                <div className="px-4 py-3.5 flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                  <div>
                    <div className="text-sm font-bold text-slate-900">Stripe 決済 API</div>
                    <div className="text-xs text-slate-600 mt-0.5">
                      {stripeSummary?.enabled
                        ? `${stripeSummary.mode === 'live' ? '本番環境 (Live)' : 'テスト環境 (Test)'} · シークレットキー ${stripeSummary.hasSecretKey ? '設定済み' : '未設定'}`
                        : '無効（設定画面からAPIキーを登録できます）'}
                    </div>
                  </div>
                  <button
                    type="button"
                    onClick={() => handleSelectTab('stripe')}
                    className="min-h-[38px] px-3.5 text-xs font-bold text-blue-700 bg-blue-50 border border-blue-200 rounded-lg hover:bg-blue-100 cursor-pointer shrink-0 self-start sm:self-center"
                  >
                    カード決済設定へ
                  </button>
                </div>

                <div className="px-4 py-3.5 flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                  <div>
                    <div className="text-sm font-bold text-slate-900">SMTP メール配信</div>
                    <div className="text-xs text-slate-600 mt-0.5">
                      {smtpSummary?.enabled
                        ? `${smtpSummary.host || '設定済み'} · ${smtpSummary.emailFormat === 'plain' ? 'プレーンテキスト' : 'HTMLメール'}`
                        : '停止中'}
                    </div>
                  </div>
                  <button
                    type="button"
                    onClick={() => handleSelectTab('smtp')}
                    className="min-h-[38px] px-3.5 text-xs font-bold text-blue-700 bg-blue-50 border border-blue-200 rounded-lg hover:bg-blue-100 cursor-pointer shrink-0 self-start sm:self-center"
                  >
                    メール設定へ
                  </button>
                </div>

                <div className="px-4 py-3.5 flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                  <div>
                    <div className="text-sm font-bold text-slate-900">
                      Cloudflare Turnstile / Tunnel
                    </div>
                    <div className="text-xs text-slate-600 mt-0.5">
                      Turnstile: {cfSummary?.turnstileEnabled ? '有効' : '無効'} · Tunnel:{' '}
                      {cfSummary?.tunnelEnabled && cfSummary.tunnelPublicUrl
                        ? cfSummary.tunnelPublicUrl
                        : '無効（現在のアクセス元URLを使用）'}
                    </div>
                  </div>
                  <button
                    type="button"
                    onClick={() => handleSelectTab('cloudflare')}
                    className="min-h-[38px] px-3.5 text-xs font-bold text-blue-700 bg-blue-50 border border-blue-200 rounded-lg hover:bg-blue-100 cursor-pointer shrink-0 self-start sm:self-center"
                  >
                    Cloudflare設定へ
                  </button>
                </div>
              </div>

              {/* Copyable API & Webhook Endpoints */}
              <div className="space-y-3">
                <h3 className="text-sm font-bold text-slate-900 flex items-center gap-2">
                  <Globe className="w-4 h-4 text-blue-700" aria-hidden="true" />
                  <span>外部サービス登録用 URL 一覧</span>
                </h3>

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
                    className="p-3.5 rounded-xl border border-slate-200 bg-white flex flex-col sm:flex-row sm:items-center justify-between gap-2.5"
                  >
                    <div className="min-w-0">
                      <div className="text-xs font-bold text-slate-700">{ep.label}</div>
                      <code className="block mt-1 text-xs font-notosans text-slate-900 break-all">
                        {ep.url}
                      </code>
                    </div>
                    <div className="flex items-center gap-1.5 shrink-0">
                      <button
                        type="button"
                        onClick={() => handleCopy(ep.id, ep.url)}
                        className="min-h-[38px] px-3 text-xs font-semibold text-slate-800 glass-subcard rounded-lg hover:bg-slate-100 inline-flex items-center gap-1.5 cursor-pointer"
                      >
                        {copiedId === ep.id ? (
                          <>
                            <Check className="w-3.5 h-3.5 text-emerald-700" />
                            <span className="text-emerald-700">コピー済み</span>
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
                          aria-label="ヘルスチェックを新しいタブで開く"
                          className="min-w-[38px] min-h-[38px] inline-flex items-center justify-center text-slate-700 glass-subcard rounded-lg hover:bg-slate-100"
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
            <div className="space-y-5">
              <div className="flex items-center gap-3 pb-4 border-b border-slate-200">
                <span className="w-10 h-10 rounded-xl bg-blue-50 border border-blue-200 flex items-center justify-center text-blue-700 shrink-0">
                  <UserCog className="w-5 h-5" aria-hidden="true" />
                </span>
                <div className="min-w-0">
                  <h2 className="text-lg font-bold text-slate-900">マイアカウント設定</h2>
                  <p className="text-xs text-slate-600 mt-0.5 font-notosans break-words [overflow-wrap:anywhere]">
                    {authStatus.userEmail}
                  </p>
                </div>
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
