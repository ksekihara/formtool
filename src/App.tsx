import { lazy, Suspense, useCallback, useEffect, useRef, useState } from 'react';
import { MotionConfig } from 'motion/react';
import { AccountProfileModal } from './components/AccountProfileModal';
import { AdminAuthGate } from './components/AdminAuthGate';
import type { AdminSettingsTab } from './components/AdminSettingsPage';
import { UserAvatar } from './components/UserAvatar';
import {
  AdminAuthSkeleton,
  AdminDashboardSkeleton,
  RespondentSurveySkeleton,
  SurveyEditorSkeleton,
  SurveyResultsSkeleton,
} from './components/Skeletons';
import { api } from './lib/api';
import {
  applyAppearanceToDocument,
  applyBrandColorToDocument,
  readCachedAppearance,
  readCachedFormThemeColor,
  writeCachedAppearance,
} from './lib/theme';
import type { AppearanceSettingsView, AuthStatus, SurveyFormMode } from './types/survey';

const AdminDashboardPage = lazy(() =>
  import('./components/AdminDashboardPage').then((m) => ({ default: m.AdminDashboardPage }))
);
const AdminSettingsPage = lazy(() =>
  import('./components/AdminSettingsPage').then((m) => ({ default: m.AdminSettingsPage }))
);
const RespondentSurveyPage = lazy(() =>
  import('./components/RespondentSurveyPage').then((m) => ({ default: m.RespondentSurveyPage }))
);
const SurveyEditorPage = lazy(() =>
  import('./components/SurveyEditorPage').then((m) => ({ default: m.SurveyEditorPage }))
);
const SurveyResultsPage = lazy(() =>
  import('./components/SurveyResultsPage').then((m) => ({ default: m.SurveyResultsPage }))
);
const QrVerifyPage = lazy(() =>
  import('./components/QrVerifyPage').then((m) => ({ default: m.QrVerifyPage }))
);
const PersonalMailPage = lazy(() =>
  import('./components/PersonalMailPage').then((m) => ({ default: m.PersonalMailPage }))
);
const PersonalCalendarPage = lazy(() =>
  import('./components/PersonalCalendarPage').then((m) => ({ default: m.PersonalCalendarPage }))
);

const VALID_SETTINGS_TABS: AdminSettingsTab[] = [
  'appearance',
  'stripe',
  'seal',
  'smtp',
  'cloudflare',
  'api',
  'users',
  'profile',
];

function parseSettingsTab(raw: string | null | undefined): AdminSettingsTab {
  if (raw && VALID_SETTINGS_TABS.includes(raw as AdminSettingsTab)) {
    return raw as AdminSettingsTab;
  }
  return 'appearance';
}

type RouteMatch =
  | { view: 'permalink_required' }
  | { view: 'not_found' }
  | { view: 'public_survey'; slug: string }
  | { view: 'admin_list' }
  | { view: 'admin_new'; formMode: SurveyFormMode }
  | { view: 'admin_settings'; tab: AdminSettingsTab }
  | { view: 'admin_verify'; code?: string }
  | { view: 'admin_mail' }
  | { view: 'admin_calendar' }
  | { view: 'admin_edit'; id: string }
  | { view: 'admin_results'; id: string };

function matchRoute(locationPath: string): RouteMatch {
  const [rawPath, rawQuery = ''] = locationPath.split('?');
  const clean = (rawPath || '/').replace(/\/+$/, '') || '/';
  if (clean === '/') return { view: 'permalink_required' };

  const publicMatch = clean.match(/^\/s\/([^/]+)$/);
  if (publicMatch) {
    return { view: 'public_survey', slug: decodeURIComponent(publicMatch[1]).toLowerCase() };
  }

  if (clean === '/admin') return { view: 'admin_list' };
  if (clean === '/admin/new') {
    const modeParam = new URLSearchParams(rawQuery).get('mode');
    return {
      view: 'admin_new',
      formMode: modeParam === 'payment' ? 'payment_only' : 'survey',
    };
  }
  if (clean === '/admin/settings') {
    const tab = parseSettingsTab(new URLSearchParams(rawQuery).get('tab'));
    return { view: 'admin_settings', tab };
  }
  if (clean === '/admin/verify') {
    const code = new URLSearchParams(rawQuery).get('code')?.trim() || undefined;
    return { view: 'admin_verify', code };
  }
  if (clean === '/admin/mail') return { view: 'admin_mail' };
  if (clean === '/admin/calendar') return { view: 'admin_calendar' };

  const editMatch = clean.match(/^\/admin\/surveys\/([^/]+)\/edit$/);
  if (editMatch) return { view: 'admin_edit', id: decodeURIComponent(editMatch[1]) };

  const resultsMatch = clean.match(/^\/admin\/surveys\/([^/]+)\/results$/);
  if (resultsMatch) return { view: 'admin_results', id: decodeURIComponent(resultsMatch[1]) };

  return { view: 'not_found' };
}

function getInitialPathname(): string {
  if (typeof window === 'undefined') return '/';
  const { pathname, search, hash } = window.location;
  if ((pathname === '/' || pathname === '/index.html') && hash.startsWith('#/')) {
    const hashPath = hash.slice(1).split('?')[0] || '/';
    window.history.replaceState({}, '', hashPath);
    return hashPath;
  }
  return `${pathname}${search}`;
}

const ADMIN_TOKEN_STORAGE_KEY = 'kikuform_admin_token';

function readStoredAdminToken(): string | null {
  if (typeof window === 'undefined') return null;
  try {
    return window.localStorage.getItem(ADMIN_TOKEN_STORAGE_KEY);
  } catch {
    return null;
  }
}

function writeStoredAdminToken(token: string | null) {
  if (typeof window === 'undefined') return;
  try {
    if (token) {
      window.localStorage.setItem(ADMIN_TOKEN_STORAGE_KEY, token);
    } else {
      window.localStorage.removeItem(ADMIN_TOKEN_STORAGE_KEY);
    }
  } catch {
    // ignore storage errors
  }
}

const SETTINGS_SUB_ITEMS: Array<{ tab: AdminSettingsTab; label: string }> = [
  { tab: 'appearance', label: '外観・テーマ設定' },
  { tab: 'stripe', label: 'カード決済（Stripe）' },
  { tab: 'seal', label: '発行元・電子印鑑' },
  { tab: 'smtp', label: 'メール通知（SMTP）' },
  { tab: 'cloudflare', label: 'Cloudflare連携' },
  { tab: 'api', label: 'API・Webhook情報' },
  { tab: 'users', label: '管理者ユーザー' },
  { tab: 'profile', label: 'マイアカウント' },
];

export default function App() {
  const [pathname, setPathname] = useState(getInitialPathname);
  const [adminToken, setAdminToken] = useState<string | null>(readStoredAdminToken);
  const [authStatus, setAuthStatus] = useState<AuthStatus | null>(null);
  const [authLoadError, setAuthLoadError] = useState<string | null>(null);
  const [inPlaceCreatedId, setInPlaceCreatedId] = useState<string | null>(null);
  const [newEditorNonce, setNewEditorNonce] = useState(0);
  const [accountMenuOpen, setAccountMenuOpen] = useState(false);
  const [profileModalOpen, setProfileModalOpen] = useState(false);
  const [sidebarOpen, setSidebarOpen] = useState(false);
  const [settingsExpanded, setSettingsExpanded] = useState(true);
  const [appearance, setAppearance] = useState<AppearanceSettingsView>(() => {
    const cached = readCachedAppearance();
    const initRoute = matchRoute(getInitialPathname());
    const initFormColor =
      initRoute.view === 'public_survey' ? readCachedFormThemeColor(initRoute.slug) : null;
    applyAppearanceToDocument(cached, { preserveBrandColor: Boolean(initFormColor) });
    if (initFormColor) applyBrandColorToDocument(initFormColor);
    return cached;
  });
  const accountMenuRef = useRef<HTMLDivElement | null>(null);

  const route = matchRoute(pathname);
  const activeCachedFormTheme =
    route.view === 'public_survey' ? readCachedFormThemeColor(route.slug) : null;

  useEffect(() => {
    let active = true;
    api
      .getPublicAppearance()
      .then((res) => {
        if (!active) return;
        setAppearance(res.settings);
        const currentRoute = matchRoute(`${window.location.pathname}${window.location.search}`);
        const formOverride =
          currentRoute.view === 'public_survey'
            ? readCachedFormThemeColor(currentRoute.slug)
            : null;
        applyAppearanceToDocument(res.settings, { preserveBrandColor: Boolean(formOverride) });
        if (formOverride) applyBrandColorToDocument(formOverride);
        writeCachedAppearance(res.settings);
      })
      .catch(() => undefined);
    return () => {
      active = false;
    };
  }, []);

  useEffect(() => {
    if (route.view === 'public_survey') {
      const formColor = readCachedFormThemeColor(route.slug);
      applyBrandColorToDocument(formColor || appearance.themeColor);
    } else {
      applyBrandColorToDocument(appearance.themeColor);
    }
  }, [route.view, route.view === 'public_survey' ? route.slug : '', appearance.themeColor]);

  const handleAppearanceSaved = useCallback((updated: AppearanceSettingsView) => {
    setAppearance(updated);
    const currentRoute = matchRoute(`${window.location.pathname}${window.location.search}`);
    const formOverride =
      currentRoute.view === 'public_survey' ? readCachedFormThemeColor(currentRoute.slug) : null;
    applyAppearanceToDocument(updated, { preserveBrandColor: Boolean(formOverride) });
    if (formOverride) applyBrandColorToDocument(formOverride);
    writeCachedAppearance(updated);
  }, []);

  useEffect(() => {
    if (!accountMenuOpen) return;
    const onPointerDown = (e: MouseEvent) => {
      if (accountMenuRef.current && !accountMenuRef.current.contains(e.target as Node)) {
        setAccountMenuOpen(false);
      }
    };
    window.addEventListener('mousedown', onPointerDown);
    return () => window.removeEventListener('mousedown', onPointerDown);
  }, [accountMenuOpen]);

  const navigate = useCallback((nextPath: string) => {
    if (typeof window === 'undefined') return;
    setInPlaceCreatedId(null);
    setSidebarOpen(false);
    if (nextPath.startsWith('/admin/new')) {
      setNewEditorNonce((n) => n + 1);
    }
    const currentFull = `${window.location.pathname}${window.location.search}`;
    if (currentFull !== nextPath) {
      window.history.pushState({}, '', nextPath);
    }
    setPathname(nextPath);
    window.scrollTo({ top: 0 });
  }, []);

  const handleSurveyCreatedInPlace = useCallback((createdId: string) => {
    if (typeof window === 'undefined') return;
    const editPath = `/admin/surveys/${createdId}/edit`;
    if (window.location.pathname !== editPath) {
      window.history.replaceState({}, '', editPath);
    }
    setInPlaceCreatedId(createdId);
    setPathname(editPath);
  }, []);

  useEffect(() => {
    const onPopState = () =>
      setPathname(`${window.location.pathname}${window.location.search}`);
    window.addEventListener('popstate', onPopState);
    return () => window.removeEventListener('popstate', onPopState);
  }, []);

  const isAdminRoute =
    route.view === 'admin_list' ||
    route.view === 'admin_new' ||
    route.view === 'admin_settings' ||
    route.view === 'admin_verify' ||
    route.view === 'admin_mail' ||
    route.view === 'admin_calendar' ||
    route.view === 'admin_edit' ||
    route.view === 'admin_results';

  const refreshAuthStatus = useCallback(
    (tokenOverride?: string | null) => {
      const effectiveToken = tokenOverride !== undefined ? tokenOverride : adminToken;
      return api
        .getAuthStatus(effectiveToken)
        .then((status) => {
          setAuthLoadError(null);
          if (!status.authenticated && effectiveToken) {
            writeStoredAdminToken(null);
            setAdminToken(null);
          }
          setAuthStatus(status);
          return status;
        })
        .catch((err) => {
          setAuthLoadError(
            err instanceof Error
              ? err.message
              : 'データベースまたはサーバーへの接続に失敗しました。'
          );
          setAuthStatus({ configured: true, authenticated: false, authMode: 'env' });
          return null;
        });
    },
    [adminToken]
  );

  useEffect(() => {
    if (isAdminRoute) {
      refreshAuthStatus();
    }
  }, [isAdminRoute, refreshAuthStatus]);

  const handleAuthenticated = (token: string) => {
    writeStoredAdminToken(token);
    setAdminToken(token);
    refreshAuthStatus(token);
  };

  const handleLogout = useCallback(() => {
    writeStoredAdminToken(null);
    setAdminToken(null);
    setSidebarOpen(false);
    setAuthStatus((prev) => (prev ? { ...prev, authenticated: false } : null));
    void api.logoutAdmin().catch(() => undefined);
  }, []);

  const isAdminAuthenticated = Boolean(authStatus?.authenticated);
  const systemTitle = appearance.pageTitle;

  const renderSidebarContent = () => (
    <nav aria-label="管理メニュー" className="flex flex-col h-full text-white">
      <div className="h-8 bg-[var(--brand-dark)] border-b border-[var(--brand-divider)] px-3 flex items-center justify-between text-[11px] text-[var(--brand-subtext)] font-semibold">
        <span>業務メニュー</span>
        <button
          type="button"
          onClick={() => setSidebarOpen(false)}
          className="lg:hidden text-white px-1.5 py-0.5 cursor-pointer"
          aria-label="メニューを閉じる"
        >
          ×
        </button>
      </div>

      <div className="flex-1 overflow-y-auto divide-y divide-[var(--brand-divider)]">
        <button
          type="button"
          onClick={() => navigate('/admin')}
          className={`w-full px-4 py-3 text-left text-[13px] flex items-center justify-between cursor-pointer transition-colors ${
            route.view === 'admin_list'
              ? 'bg-[var(--brand-active)] font-bold text-white'
              : 'hover:bg-[var(--brand-hover-item)] text-[#F1F6F3] font-medium'
          }`}
        >
          <span>フォーム・決済一覧</span>
        </button>

        <button
          type="button"
          onClick={() => navigate('/admin/new')}
          className={`w-full px-4 py-3 text-left text-[13px] flex items-center justify-between cursor-pointer transition-colors ${
            route.view === 'admin_new' && route.formMode === 'survey'
              ? 'bg-[var(--brand-active)] font-bold text-white'
              : 'hover:bg-[var(--brand-hover-item)] text-[#F1F6F3] font-medium'
          }`}
        >
          <span>新規アンケート作成</span>
        </button>

        <button
          type="button"
          onClick={() => navigate('/admin/new?mode=payment')}
          className={`w-full px-4 py-3 text-left text-[13px] flex items-center justify-between cursor-pointer transition-colors ${
            route.view === 'admin_new' && route.formMode === 'payment_only'
              ? 'bg-[var(--brand-active)] font-bold text-white'
              : 'hover:bg-[var(--brand-hover-item)] text-[#F1F6F3] font-medium'
          }`}
        >
          <span>新規決済ページ作成</span>
        </button>

        {route.view === 'admin_edit' && (
          <div className="w-full px-4 py-3 text-left text-[13px] bg-[var(--brand-active)] font-bold text-white">
            フォーム・設問編集
          </div>
        )}

        {route.view === 'admin_results' && (
          <div className="w-full px-4 py-3 text-left text-[13px] bg-[var(--brand-active)] font-bold text-white">
            集計・回答管理レポート
          </div>
        )}

        <button
          type="button"
          onClick={() => navigate('/admin/verify')}
          className={`w-full px-4 py-3 text-left text-[13px] flex items-center justify-between cursor-pointer transition-colors ${
            route.view === 'admin_verify'
              ? 'bg-[var(--brand-active)] font-bold text-white'
              : 'hover:bg-[var(--brand-hover-item)] text-[#F1F6F3] font-medium'
          }`}
        >
          <span>PDF・QRコード照合</span>
        </button>

        <button
          type="button"
          onClick={() => navigate('/admin/mail')}
          className={`w-full px-4 py-3 text-left text-[13px] flex items-center justify-between cursor-pointer transition-colors ${
            route.view === 'admin_mail'
              ? 'bg-[var(--brand-active)] font-bold text-white'
              : 'hover:bg-[var(--brand-hover-item)] text-[#F1F6F3] font-medium'
          }`}
        >
          <span>個人メール</span>
        </button>

        <button
          type="button"
          onClick={() => navigate('/admin/calendar')}
          className={`w-full px-4 py-3 text-left text-[13px] flex items-center justify-between cursor-pointer transition-colors ${
            route.view === 'admin_calendar'
              ? 'bg-[var(--brand-active)] font-bold text-white'
              : 'hover:bg-[var(--brand-hover-item)] text-[#F1F6F3] font-medium'
          }`}
        >
          <span>カレンダー</span>
        </button>

        <div>
          <button
            type="button"
            onClick={() => setSettingsExpanded((prev) => !prev)}
            className={`w-full px-4 py-3 text-left text-[13px] flex items-center justify-between cursor-pointer transition-colors ${
              route.view === 'admin_settings'
                ? 'bg-[var(--brand-hover-item)] font-bold text-white'
                : 'hover:bg-[var(--brand-hover-item)] text-[#F1F6F3] font-medium'
            }`}
          >
            <span>各種設定</span>
            <span className="text-[11px] text-[var(--brand-subtext)]" aria-hidden="true">
              {settingsExpanded ? '▼' : '»'}
            </span>
          </button>

          {settingsExpanded && (
            <div className="bg-[var(--brand-dark)] divide-y divide-[var(--brand-divider)]">
              {SETTINGS_SUB_ITEMS.map((sub) => {
                const subActive = route.view === 'admin_settings' && route.tab === sub.tab;
                return (
                  <button
                    key={sub.tab}
                    type="button"
                    onClick={() => navigate(`/admin/settings?tab=${sub.tab}`)}
                    className={`w-full pl-6 pr-3 py-2.5 text-left text-[12px] flex items-center justify-between cursor-pointer transition-colors ${
                      subActive
                        ? 'bg-[var(--brand-active)] font-bold text-white'
                        : 'text-[#DCEBE4] hover:bg-[var(--brand-hover-item)]'
                    }`}
                  >
                    <span className="truncate">{sub.label}</span>
                  </button>
                );
              })}
            </div>
          )}
        </div>
      </div>

      <div className="border-t border-[var(--brand-divider)] bg-[var(--brand-darker)] p-3">
        <button
          type="button"
          onClick={handleLogout}
          className="w-full h-9 rounded-[3px] border border-white/30 bg-transparent hover:bg-[var(--brand-hover-item)] text-[12px] font-bold text-white cursor-pointer transition-colors"
        >
          ログアウト
        </button>
      </div>
    </nav>
  );

  const stepItems: Array<{ label: string; path: string; active: boolean }> = [
    {
      label: 'フォーム一覧',
      path: '/admin',
      active: route.view === 'admin_list',
    },
    {
      label: 'アンケート作成・編集',
      path: '/admin/new',
      active:
        (route.view === 'admin_new' && route.formMode === 'survey') ||
        route.view === 'admin_edit',
    },
    {
      label: '決済ページ作成',
      path: '/admin/new?mode=payment',
      active: route.view === 'admin_new' && route.formMode === 'payment_only',
    },
    {
      label: '集計レポート',
      path: route.view === 'admin_results' ? pathname : '/admin',
      active: route.view === 'admin_results',
    },
    {
      label: 'QR照合',
      path: '/admin/verify',
      active: route.view === 'admin_verify',
    },
    {
      label: 'メール',
      path: '/admin/mail',
      active: route.view === 'admin_mail',
    },
    {
      label: 'カレンダー',
      path: '/admin/calendar',
      active: route.view === 'admin_calendar',
    },
    {
      label: '各種設定',
      path: '/admin/settings',
      active: route.view === 'admin_settings',
    },
  ];

  return (
    <MotionConfig reducedMotion="always">
      <div className={`min-h-dvh flex flex-col text-[#222222] ${route.view === 'public_survey' ? 'font-form ' : ''}${isAdminRoute && isAdminAuthenticated ? 'bg-white' : 'bg-[#F4F6F5]'}`}>
        {isAdminRoute ? (
          <header className="sticky top-0 z-40 bg-[#FFFFFF] border-b border-[#C4D0CA] h-14 flex items-center">
            {/* Left Brand Column aligned with Sidebar (no icon next to title) */}
            <div className="h-full px-3 sm:px-4 lg:w-[224px] lg:shrink-0 lg:border-r lg:border-[#DCE3DF] flex items-center gap-2.5 min-w-0">
              {isAdminAuthenticated && (
                <button
                  type="button"
                  onClick={() => setSidebarOpen(true)}
                  aria-label="メニューを開く"
                  className="lg:hidden h-8 w-8 rounded-[3px] border border-[var(--brand)] bg-[var(--brand)] text-white inline-flex flex-col items-center justify-center gap-1 shrink-0 cursor-pointer"
                >
                  <span className="w-4 h-[1.5px] bg-white block" />
                  <span className="w-4 h-[1.5px] bg-white block" />
                  <span className="w-4 h-[1.5px] bg-white block" />
                </button>
              )}

              <a
                href="/admin"
                onClick={(e) => {
                  e.preventDefault();
                  navigate('/admin');
                }}
                className="min-w-0 text-[14px] sm:text-[15px] font-bold text-[#1A2B24] hover:text-[var(--brand)] whitespace-nowrap truncate tracking-tight"
              >
                {systemTitle}
              </a>
            </div>

            {/* Center Operator Info & Right Utility Area */}
            <div className="flex-1 min-w-0 h-full px-3 sm:px-5 flex items-center justify-between gap-3">
              <div className="hidden sm:flex flex-col justify-center leading-tight min-w-0">
                {isAdminAuthenticated ? (
                  <>
                    <span className="text-[11px] font-semibold text-[var(--brand)] truncate">
                      管理ポータル
                    </span>
                    <span className="text-[13px] font-bold text-[#222222] truncate">
                      {authStatus?.displayName || authStatus?.userEmail} 様
                    </span>
                  </>
                ) : (
                  <span className="text-[12px] font-medium text-[#222222] truncate">
                    管理者ログイン
                  </span>
                )}
              </div>

              {isAdminAuthenticated && (
                <div className="ml-auto flex items-center gap-2 sm:gap-2.5 shrink-0">
                  <button
                    type="button"
                    onClick={() => navigate('/admin/settings')}
                    className="hidden md:inline-flex h-8 px-3 rounded-[3px] border border-[var(--brand)] bg-[var(--brand)] hover:bg-[var(--brand-dark)] text-[12px] font-bold text-white items-center whitespace-nowrap cursor-pointer transition-colors"
                  >
                    システム設定
                  </button>

                  <div ref={accountMenuRef} className="relative flex items-center shrink-0">
                    <button
                      type="button"
                      onClick={() => setAccountMenuOpen((prev) => !prev)}
                      aria-expanded={accountMenuOpen}
                      className="h-9 pl-1.5 pr-2.5 inline-flex items-center gap-2 rounded-[3px] border border-[#B8C6BF] bg-white hover:bg-[var(--brand-tint-soft)] text-[12px] font-semibold text-[#222222] whitespace-nowrap cursor-pointer transition-colors"
                    >
                      <UserAvatar
                        displayName={authStatus?.displayName || authStatus?.userEmail}
                        email={authStatus?.userEmail}
                        avatarUrl={authStatus?.avatarUrl ?? null}
                        size="xs"
                      />
                      <span className="hidden sm:inline-block max-w-[128px] truncate align-middle">
                        {authStatus?.displayName || authStatus?.userEmail || 'アカウント'}
                      </span>
                      <span className="text-[10px] text-[#222222]" aria-hidden="true">
                        ▼
                      </span>
                    </button>

                    {accountMenuOpen && (
                      <div className="absolute right-0 top-full mt-1 w-64 max-w-[calc(100vw-2rem)] bg-white rounded-[3px] border border-[#9FB0A8] shadow-[0_6px_18px_rgba(0,0,0,0.12)] z-50 text-[#222222] overflow-hidden">
                        <div className="px-3.5 py-3 border-b border-[#D6DFDB] bg-[var(--brand-tint)] flex items-center gap-2.5">
                          <UserAvatar
                            displayName={authStatus?.displayName || authStatus?.userEmail}
                            email={authStatus?.userEmail}
                            avatarUrl={authStatus?.avatarUrl ?? null}
                            size="sm"
                          />
                          <div className="min-w-0 flex-1">
                            <div className="text-[13px] font-bold text-[#222222] truncate">
                              {authStatus?.displayName || authStatus?.userEmail}
                            </div>
                            <div className="text-[11px] text-[#222222] font-notosans truncate mt-0.5">
                              {authStatus?.userEmail}
                            </div>
                          </div>
                        </div>

                        <div className="py-1">
                          <button
                            type="button"
                            onClick={() => {
                              setAccountMenuOpen(false);
                              navigate('/admin/verify');
                            }}
                            className="w-full px-3.5 py-2.5 text-left text-[13px] font-medium text-[#222222] hover:bg-[var(--brand-tint)] hover:text-[var(--brand)] cursor-pointer"
                          >
                            QRコード照合
                          </button>
                          <button
                            type="button"
                            onClick={() => {
                              setAccountMenuOpen(false);
                              navigate('/admin/settings');
                            }}
                            className="w-full px-3.5 py-2.5 text-left text-[13px] font-medium text-[#222222] hover:bg-[var(--brand-tint)] hover:text-[var(--brand)] cursor-pointer"
                          >
                            システム設定
                          </button>
                          <button
                            type="button"
                            onClick={() => {
                              setAccountMenuOpen(false);
                              setProfileModalOpen(true);
                            }}
                            className="w-full px-3.5 py-2.5 text-left text-[13px] font-medium text-[#222222] hover:bg-[var(--brand-tint)] hover:text-[var(--brand)] cursor-pointer"
                          >
                            アカウント設定
                          </button>
                          <div className="my-1 border-t border-[#DCE3DF]" />
                          <button
                            type="button"
                            onClick={() => {
                              setAccountMenuOpen(false);
                              handleLogout();
                            }}
                            className="w-full px-3.5 py-2.5 text-left text-[13px] font-bold text-[#C83232] hover:bg-[#FDF2F2] cursor-pointer"
                          >
                            ログアウト
                          </button>
                        </div>
                      </div>
                    )}
                  </div>
                </div>
              )}
            </div>
          </header>
        ) : (
          <header className="sticky top-0 z-40 bg-[#FFFFFF] border-b border-[#C4D0CA] h-14 flex items-center">
            <div className="h-full px-3 sm:px-4 flex items-center min-w-0">
              <span className="min-w-0 text-[14px] sm:text-[15px] font-bold text-[#1A2B24] whitespace-nowrap truncate tracking-tight">
                {systemTitle}
              </span>
            </div>
          </header>
        )}

        {/* Authenticated Admin Shell: Dynamic Theme Left Sidebar + Process Step Bar + White Workspace */}
        {isAdminRoute && isAdminAuthenticated ? (
          <div className="flex-1 flex min-w-0 w-full">
            {/* Desktop fixed left sidebar */}
            <aside className="hidden lg:block w-[224px] shrink-0 bg-[var(--brand)] border-r border-[var(--brand-dark)]">
              <div className="sticky top-14 h-[calc(100dvh-3.5rem)]">
                {renderSidebarContent()}
              </div>
            </aside>

            {/* Mobile slide-over drawer */}
            {sidebarOpen && (
              <div className="fixed inset-0 z-50 lg:hidden flex">
                <div
                  className="fixed inset-0 bg-black/45"
                  onClick={() => setSidebarOpen(false)}
                  aria-hidden="true"
                />
                <aside className="relative z-10 w-[260px] max-w-[82vw] h-full bg-[var(--brand)] shadow-xl">
                  {renderSidebarContent()}
                </aside>
              </div>
            )}

            {/* Right Main Column */}
            <div
              className={`flex-1 min-w-0 flex flex-col bg-white ${
                route.view === 'admin_mail' || route.view === 'admin_calendar'
                  ? 'lg:h-[calc(100dvh-3.5rem)] lg:overflow-hidden'
                  : ''
              }`}
            >
              {/* Slanted Corporate Banking Process Bar */}
              <div className="hidden sm:flex shrink-0 h-8 bg-[#9AA39F] border-b border-[#87918C] overflow-x-auto select-none">
                {stepItems.map((step) => (
                  <button
                    key={step.label}
                    type="button"
                    onClick={() => navigate(step.path)}
                    className={`bank-step-item cursor-pointer transition-colors ${
                      step.active
                        ? 'bg-[var(--brand-mid)] z-10'
                        : 'bg-[#8F9995] hover:bg-[#7A8480]'
                    }`}
                  >
                    {step.label}
                  </button>
                ))}
              </div>

              <div
                key={
                  route.view === 'admin_new' ||
                  (route.view === 'admin_edit' && route.id === inPlaceCreatedId)
                    ? `admin-editor-new-${newEditorNonce}`
                    : `admin-${route.view}-${'id' in route ? route.id : ''}`
                }
                className={`flex-1 min-w-0 w-full overflow-x-clip bg-white ${
                  route.view === 'admin_mail' || route.view === 'admin_calendar'
                    ? 'lg:min-h-0 lg:flex lg:flex-col lg:overflow-hidden'
                    : ''
                }`}
              >
                {route.view === 'admin_list' && (
                  <Suspense fallback={<AdminDashboardSkeleton />}>
                    <AdminDashboardPage
                      token={adminToken}
                      authStatus={authStatus}
                      onNavigate={navigate}
                    />
                  </Suspense>
                )}
                {route.view === 'admin_settings' && (
                  <Suspense fallback={<AdminDashboardSkeleton />}>
                    <AdminSettingsPage
                      token={adminToken}
                      authStatus={authStatus}
                      initialTab={route.tab}
                      onNavigate={navigate}
                      onAuthRefresh={() => refreshAuthStatus()}
                      onAppearanceSaved={handleAppearanceSaved}
                      onProfileSaved={(updated) => {
                        setAuthStatus((prev) =>
                          prev
                            ? {
                                ...prev,
                                displayName: updated.displayName,
                                avatarUrl: updated.avatarUrl,
                              }
                            : prev
                        );
                        refreshAuthStatus();
                      }}
                    />
                  </Suspense>
                )}
                {(route.view === 'admin_new' || route.view === 'admin_edit') && (
                  <Suspense fallback={<SurveyEditorSkeleton />}>
                    <SurveyEditorPage
                      token={adminToken}
                      surveyId={route.view === 'admin_edit' ? route.id : undefined}
                      initialFormMode={route.view === 'admin_new' ? route.formMode : undefined}
                      realtimeCollab={authStatus?.realtimeCollab !== false}
                      storageWarning={authStatus?.storageWarning}
                      currentUser={
                        authStatus?.userEmail
                          ? {
                              userId: authStatus.userId,
                              email: authStatus.userEmail,
                              displayName: authStatus.displayName || authStatus.userEmail,
                              avatarUrl: authStatus.avatarUrl ?? null,
                            }
                          : undefined
                      }
                      onNavigate={navigate}
                      onSurveyCreated={handleSurveyCreatedInPlace}
                      onAuthExpired={handleLogout}
                    />
                  </Suspense>
                )}
                {route.view === 'admin_verify' && (
                  <Suspense fallback={<AdminDashboardSkeleton />}>
                    <QrVerifyPage
                      token={adminToken}
                      initialCode={route.code}
                      onNavigate={navigate}
                    />
                  </Suspense>
                )}
                {route.view === 'admin_mail' && (
                  <Suspense fallback={<AdminDashboardSkeleton />}>
                    <PersonalMailPage token={adminToken} onNavigate={navigate} />
                  </Suspense>
                )}
                {route.view === 'admin_calendar' && (
                  <Suspense fallback={<AdminDashboardSkeleton />}>
                    <PersonalCalendarPage token={adminToken} onNavigate={navigate} />
                  </Suspense>
                )}
                {route.view === 'admin_results' && (
                  <Suspense fallback={<SurveyResultsSkeleton />}>
                    <SurveyResultsPage token={adminToken} surveyId={route.id} onNavigate={navigate} />
                  </Suspense>
                )}
              </div>

              {appearance.footerText.trim() && (
                <footer
                  className={`relative z-20 shrink-0 bg-[#FFFFFF] border-t border-[#D1DAD5] text-[#666666] px-4 sm:px-6 text-center text-[11px] ${
                    route.view === 'admin_mail' || route.view === 'admin_calendar'
                      ? 'py-2'
                      : 'py-3.5'
                  }`}
                >
                  {appearance.footerText.trim()}
                </footer>
              )}
            </div>
          </div>
        ) : (
          <>
            <div className="flex-1 min-w-0 w-full overflow-x-clip">
              {(route.view === 'permalink_required' || route.view === 'not_found') && (
                <main className="max-w-lg mx-auto px-4 sm:px-6 py-10 sm:py-16">
                  <div className="bg-white rounded-[3px] border border-[#C4D0CA] p-6 sm:p-8 space-y-3">
                    <h1 className="text-[17px] font-bold text-[#222222] pb-3 border-b border-[#DCE3DF] flex items-center gap-2">
                      <span>お手続きURLからアクセスしてください</span>
                    </h1>
                    <p className="text-[14px] text-[#222222] leading-relaxed">
                      ご回答またはお支払い手続きを行うには、案内された専用リンクを直接開いてください。
                    </p>
                  </div>
                </main>
              )}

              {route.view === 'public_survey' && (
                <Suspense fallback={<RespondentSurveySkeleton themeColor={activeCachedFormTheme} />}>
                  <RespondentSurveyPage key={`survey-${route.slug}`} slug={route.slug} />
                </Suspense>
              )}

              {isAdminRoute && !isAdminAuthenticated && (
                !authStatus ? (
                  <AdminAuthSkeleton />
                ) : (
                  <AdminAuthGate
                    authStatus={authStatus}
                    initError={authLoadError}
                    onRetryInit={() => {
                      setAuthStatus(null);
                      refreshAuthStatus();
                    }}
                    onAuthenticated={handleAuthenticated}
                  />
                )
              )}
            </div>

            {appearance.footerText.trim() && (
              <footer className="relative z-20 bg-[#FFFFFF] border-t border-[#D1DAD5] text-[#222222] py-3.5 px-4 sm:px-6 text-center text-[12px]">
                {appearance.footerText.trim()}
              </footer>
            )}
          </>
        )}

        {profileModalOpen && authStatus?.userEmail && (
          <AccountProfileModal
            token={adminToken}
            initialDisplayName={authStatus.displayName || authStatus.userEmail}
            userEmail={authStatus.userEmail}
            initialAvatarUrl={authStatus.avatarUrl ?? null}
            onClose={() => setProfileModalOpen(false)}
            onSaved={(updated) => {
              setAuthStatus((prev) =>
                prev
                  ? {
                      ...prev,
                      displayName: updated.displayName,
                      avatarUrl: updated.avatarUrl,
                    }
                  : prev
              );
              refreshAuthStatus();
            }}
          />
        )}
      </div>
    </MotionConfig>
  );
}
