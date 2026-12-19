import { lazy, Suspense, useCallback, useEffect, useRef, useState } from 'react';
import { MotionConfig } from 'motion/react';
import { AccountProfileModal } from './components/AccountProfileModal';
import { AdminAuthGate } from './components/AdminAuthGate';
import type { AdminSettingsTab } from './components/AdminSettingsPage';
import {
  AdminAuthSkeleton,
  AdminDashboardSkeleton,
  RespondentSurveySkeleton,
  SurveyEditorSkeleton,
  SurveyResultsSkeleton,
} from './components/Skeletons';
import { api } from './lib/api';
import type { AuthStatus, SurveyFormMode } from './types/survey';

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

const VALID_SETTINGS_TABS: AdminSettingsTab[] = [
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
  return 'stripe';
}

type RouteMatch =
  | { view: 'permalink_required' }
  | { view: 'not_found' }
  | { view: 'public_survey'; slug: string }
  | { view: 'admin_list' }
  | { view: 'admin_new'; formMode: SurveyFormMode }
  | { view: 'admin_settings'; tab: AdminSettingsTab }
  | { view: 'admin_verify'; code?: string }
  | { view: 'admin_edit'; id: string }
  | { view: 'admin_results'; id: string };

const SYSTEM_TITLE = '関原賢樹　集計システム';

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

export default function App() {
  const [pathname, setPathname] = useState(getInitialPathname);
  const [adminToken, setAdminToken] = useState<string | null>(readStoredAdminToken);
  const [authStatus, setAuthStatus] = useState<AuthStatus | null>(null);
  const [authLoadError, setAuthLoadError] = useState<string | null>(null);
  const [inPlaceCreatedId, setInPlaceCreatedId] = useState<string | null>(null);
  const [newEditorNonce, setNewEditorNonce] = useState(0);
  const [accountMenuOpen, setAccountMenuOpen] = useState(false);
  const [profileModalOpen, setProfileModalOpen] = useState(false);
  const accountMenuRef = useRef<HTMLDivElement | null>(null);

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

  const route = matchRoute(pathname);
  const isAdminRoute =
    route.view === 'admin_list' ||
    route.view === 'admin_new' ||
    route.view === 'admin_settings' ||
    route.view === 'admin_verify' ||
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
    setAuthStatus((prev) => (prev ? { ...prev, authenticated: false } : null));
    void api.logoutAdmin().catch(() => undefined);
  }, []);

  const isAdminAuthenticated = Boolean(authStatus?.authenticated);

  return (
    <MotionConfig reducedMotion="always">
      <div className="min-h-dvh flex flex-col text-[#222222]">
        {isAdminRoute ? (
          <header className="glass-header sticky top-0 z-30">
            <div className="max-w-6xl mx-auto px-4 sm:px-6 h-12 flex items-center justify-between gap-4 sm:gap-8">
              <a
                href="/admin"
                onClick={(e) => {
                  e.preventDefault();
                  navigate('/admin');
                }}
                className="min-w-0 text-[15px] sm:text-base font-bold text-[#003366] hover:text-[#002244] whitespace-nowrap truncate shrink-0"
              >
                {SYSTEM_TITLE}
              </a>

              {isAdminAuthenticated && (
                <nav
                  aria-label="管理メニュー"
                  className="hidden md:flex items-center gap-6 text-[13px] h-full"
                >
                  {(
                    [
                      ['一覧', '/admin', route.view === 'admin_list'],
                      ['QR照合', '/admin/verify', route.view === 'admin_verify'],
                      ['システム設定', '/admin/settings', route.view === 'admin_settings'],
                    ] as const
                  ).map(([label, path, active]) => (
                    <a
                      key={path}
                      href={path}
                      onClick={(e) => {
                        e.preventDefault();
                        navigate(path);
                      }}
                      className={`h-full inline-flex items-center border-b-2 font-bold whitespace-nowrap shrink-0 ${
                        active
                          ? 'border-[#003366] text-[#003366]'
                          : 'border-transparent text-[#333333] hover:text-[#003366]'
                      }`}
                    >
                      {label}
                    </a>
                  ))}
                </nav>
              )}

              {isAdminAuthenticated && (
                <div className="flex items-center shrink-0">
                  <div ref={accountMenuRef} className="relative flex items-center shrink-0">
                    <button
                      type="button"
                      onClick={() => setAccountMenuOpen((prev) => !prev)}
                      aria-expanded={accountMenuOpen}
                      className="h-8 px-2.5 border border-[#999999] bg-white hover:bg-[#f0f0f0] text-xs font-semibold text-[#222222] whitespace-nowrap cursor-pointer"
                    >
                      <span className="inline-block max-w-[140px] truncate align-middle">
                        {authStatus?.displayName || authStatus?.userEmail || 'アカウント'}
                      </span>
                      <span className="ml-1.5 text-[10px] text-[#555555]" aria-hidden="true">
                        ▼
                      </span>
                    </button>

                    {accountMenuOpen && (
                      <div className="absolute right-0 top-full mt-px w-60 max-w-[calc(100vw-2rem)] bg-white border border-[#888888] z-50 text-[#222222]">
                        <div className="px-3 py-2.5 border-b border-[#cccccc] bg-[#f4f4f4]">
                          <div className="text-xs font-bold text-[#222222] truncate">
                            {authStatus?.displayName || authStatus?.userEmail}
                          </div>
                          <div className="text-[11px] text-[#555555] font-notosans truncate mt-0.5">
                            {authStatus?.userEmail}
                          </div>
                        </div>

                        <div className="divide-y divide-[#e5e5e5]">
                          <button
                            type="button"
                            onClick={() => {
                              setAccountMenuOpen(false);
                              navigate('/admin/verify');
                            }}
                            className="w-full px-3 py-2 text-left text-xs font-medium text-[#222222] hover:bg-[#f0f3f7] cursor-pointer"
                          >
                            QRコード照合
                          </button>
                          <button
                            type="button"
                            onClick={() => {
                              setAccountMenuOpen(false);
                              navigate('/admin/settings');
                            }}
                            className="w-full px-3 py-2 text-left text-xs font-medium text-[#222222] hover:bg-[#f0f3f7] cursor-pointer"
                          >
                            システム設定
                          </button>
                          <button
                            type="button"
                            onClick={() => {
                              setAccountMenuOpen(false);
                              setProfileModalOpen(true);
                            }}
                            className="w-full px-3 py-2 text-left text-xs font-medium text-[#222222] hover:bg-[#f0f3f7] cursor-pointer"
                          >
                            アカウント設定
                          </button>
                          <button
                            type="button"
                            onClick={() => {
                              setAccountMenuOpen(false);
                              handleLogout();
                            }}
                            className="w-full px-3 py-2 text-left text-xs font-semibold text-[#991b1b] hover:bg-[#fef2f2] cursor-pointer"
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
          <header className="glass-header sticky top-0 z-30">
            <div className="max-w-3xl mx-auto px-4 sm:px-6 h-12 flex items-center justify-between gap-4">
              <span className="min-w-0 flex-1 text-[15px] sm:text-base font-bold text-[#003366] whitespace-nowrap truncate">
                {SYSTEM_TITLE}
              </span>
            </div>
          </header>
        )}

        <div className="flex-1 min-w-0 w-full">
          {(route.view === 'permalink_required' || route.view === 'not_found') && (
            <main className="max-w-lg mx-auto px-0 sm:px-6 py-0 sm:py-16">
              <div className="bg-white border-y sm:border border-[#bbbbbb] p-6 sm:p-8 space-y-3">
                <h1 className="text-base font-bold text-[#222222] pb-2 border-b border-[#cccccc]">
                  専用の回答・お手続きURLからアクセスしてください
                </h1>
                <p className="text-sm text-[#444444] leading-relaxed">
                  ご回答またはお支払い手続きを行うには、案内された専用リンクを直接開いてください。
                </p>
              </div>
            </main>
          )}

          {route.view === 'public_survey' && (
            <Suspense fallback={<RespondentSurveySkeleton />}>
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

          {isAdminRoute && isAdminAuthenticated && (
            <div
              key={
                route.view === 'admin_new' ||
                (route.view === 'admin_edit' && route.id === inPlaceCreatedId)
                  ? `admin-editor-new-${newEditorNonce}`
                  : `admin-${route.view}-${'id' in route ? route.id : ''}`
              }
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
              {route.view === 'admin_results' && (
                <Suspense fallback={<SurveyResultsSkeleton />}>
                  <SurveyResultsPage token={adminToken} surveyId={route.id} onNavigate={navigate} />
                </Suspense>
              )}
            </div>
          )}
        </div>

        <footer className="bg-[#333333] border-t border-[#222222] text-[#e5e5e5] py-3.5 px-4 sm:px-6 text-center text-xs">
          ©Kenki Sekihara All Rights Reserved
        </footer>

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
