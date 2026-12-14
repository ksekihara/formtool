import { lazy, Suspense, useCallback, useEffect, useRef, useState } from 'react';
import { AnimatePresence, motion, MotionConfig } from 'motion/react';
import { Link2, LogOut, QrCode, Settings, UserCog } from 'lucide-react';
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
import { UserAvatar } from './components/UserAvatar';
import { PdfViewerOverlay } from './components/PdfViewerOverlay';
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

const EASE_OUT_EXPO: [number, number, number, number] = [0.16, 1, 0.3, 1];
const SYSTEM_TITLE = '関原賢樹　統計システム';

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
    <MotionConfig reducedMotion="user">
      <div className="min-h-dvh flex flex-col text-black">
        {isAdminRoute ? (
          <header className="glass-header sticky top-0 z-30">
            <div className="h-1 bg-gradient-to-r from-[#005aa0] to-[#00a0e9]" aria-hidden="true" />
            <div className="max-w-6xl mx-auto px-4 sm:px-6 h-14 sm:h-16 flex items-center justify-between gap-3 sm:gap-8">
              <a
                href="/admin"
                onClick={(e) => {
                  e.preventDefault();
                  navigate('/admin');
                }}
                className="min-w-0 flex-1 flex items-center gap-2.5 text-base sm:text-lg font-bold tracking-tight text-[#005aa0] hover:text-[#004a80] transition-colors whitespace-nowrap truncate"
              >
                <span className="truncate">{SYSTEM_TITLE}</span>
              </a>

              {isAdminAuthenticated && (
                <div className="flex items-center shrink-0">
                  <div ref={accountMenuRef} className="relative flex items-center shrink-0">
                    <button
                      type="button"
                      onClick={() => setAccountMenuOpen((prev) => !prev)}
                      aria-label="ログイン中のアカウントメニュー"
                      aria-expanded={accountMenuOpen}
                      className="flex items-center justify-center shrink-0 w-9 h-9 aspect-square leading-none rounded-full p-0 ring-1 ring-slate-300 hover:ring-2 hover:ring-[#005aa0] focus-visible:ring-2 focus-visible:ring-[#005aa0] transition-all cursor-pointer"
                      title={authStatus?.displayName || authStatus?.userEmail || 'アカウント'}
                    >
                      <UserAvatar
                        displayName={authStatus?.displayName}
                        email={authStatus?.userEmail}
                        avatarUrl={authStatus?.avatarUrl}
                        size="md"
                      />
                    </button>

                    {accountMenuOpen && (
                      <div className="absolute right-0 top-full mt-1.5 w-64 max-w-[calc(100vw-2rem)] bg-white border border-slate-300 shadow-lg rounded-md z-50 overflow-hidden text-black">
                        <div className="px-4 py-3 border-b border-slate-200 bg-slate-50 flex items-center gap-3 min-w-0">
                          <UserAvatar
                            displayName={authStatus?.displayName}
                            email={authStatus?.userEmail}
                            avatarUrl={authStatus?.avatarUrl}
                            size="md"
                          />
                          <div className="min-w-0">
                            <div className="text-sm font-bold text-black truncate">
                              {authStatus?.displayName || authStatus?.userEmail}
                            </div>
                            <div className="text-xs text-black font-notosans truncate">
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
                            className="w-full px-4 py-2.5 text-left text-sm font-medium text-black hover:bg-slate-100 inline-flex items-center gap-2.5 cursor-pointer"
                          >
                            <QrCode className="w-4 h-4 text-[#005aa0] shrink-0" aria-hidden="true" />
                            <span>QRコード照合</span>
                          </button>
                          <button
                            type="button"
                            onClick={() => {
                              setAccountMenuOpen(false);
                              navigate('/admin/settings');
                            }}
                            className="w-full px-4 py-2.5 text-left text-sm font-medium text-black hover:bg-slate-100 inline-flex items-center gap-2.5 cursor-pointer"
                          >
                            <Settings className="w-4 h-4 text-[#005aa0] shrink-0" aria-hidden="true" />
                            <span>システム設定</span>
                          </button>
                          <button
                            type="button"
                            onClick={() => {
                              setAccountMenuOpen(false);
                              setProfileModalOpen(true);
                            }}
                            className="w-full px-4 py-2.5 text-left text-sm font-medium text-black hover:bg-slate-100 inline-flex items-center gap-2.5 cursor-pointer"
                          >
                            <UserCog className="w-4 h-4 text-[#005aa0] shrink-0" aria-hidden="true" />
                            <span>アカウント・アイコン設定</span>
                          </button>
                          <button
                            type="button"
                            onClick={() => {
                              setAccountMenuOpen(false);
                              handleLogout();
                            }}
                            className="w-full px-4 py-2.5 text-left text-sm font-medium text-rose-700 hover:bg-rose-50 inline-flex items-center gap-2.5 cursor-pointer border-t border-slate-200"
                          >
                            <LogOut className="w-4 h-4 shrink-0" aria-hidden="true" />
                            <span>ログアウト</span>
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
            <div className="h-1 bg-gradient-to-r from-[#005aa0] to-[#00a0e9]" aria-hidden="true" />
            <div className="max-w-3xl mx-auto px-4 sm:px-6 h-14 flex items-center justify-between gap-4">
              <span className="min-w-0 flex-1 text-base sm:text-lg font-bold tracking-tight text-[#005aa0] whitespace-nowrap truncate">
                {SYSTEM_TITLE}
              </span>
            </div>
          </header>
        )}

        <div className="flex-1 min-w-0 w-full">
          <AnimatePresence mode="wait">
            {(route.view === 'permalink_required' || route.view === 'not_found') && (
              <motion.div
                key={route.view}
                initial={{ opacity: 0 }}
                animate={{ opacity: 1 }}
                exit={{ opacity: 0 }}
                transition={{ duration: 0.14 }}
              >
                <main className="max-w-lg mx-auto px-0 sm:px-6 py-0 sm:py-24">
                  <div className="bg-white border-0 sm:border sm:border-gray-200 rounded-none sm:rounded-lg shadow-none sm:shadow-sm p-6 sm:p-9 text-center space-y-4">
                    <div className="w-12 h-12 rounded-md bg-[#f0f7ff] border border-[#cce3f8] flex items-center justify-center mx-auto text-[#005aa0]">
                      <Link2 className="w-5 h-5" aria-hidden="true" />
                    </div>
                    <h1 className="text-xl font-bold text-black [text-wrap:balance]">
                      専用の回答・お手続きURLからアクセスしてください
                    </h1>
                    <p className="text-[15px] text-black leading-relaxed">
                      ご回答またはお支払い手続きを行うには、案内された専用リンクを直接開いてください。
                    </p>
                  </div>
                </main>
              </motion.div>
            )}

            {route.view === 'public_survey' && (
              <motion.div
                key={`survey-${route.slug}`}
                initial={{ opacity: 0 }}
                animate={{ opacity: 1 }}
                exit={{ opacity: 0 }}
                transition={{ duration: 0.14 }}
              >
                <Suspense fallback={<RespondentSurveySkeleton />}>
                  <RespondentSurveyPage slug={route.slug} />
                </Suspense>
              </motion.div>
            )}

            {isAdminRoute && !isAdminAuthenticated && (
              <motion.div
                key="admin-auth"
                initial={{ opacity: 0 }}
                animate={{ opacity: 1 }}
                exit={{ opacity: 0 }}
                transition={{ duration: 0.14 }}
              >
                {!authStatus ? (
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
                )}
              </motion.div>
            )}

            {isAdminRoute && isAdminAuthenticated && (
              <motion.div
                key={
                  route.view === 'admin_new' ||
                  (route.view === 'admin_edit' && route.id === inPlaceCreatedId)
                    ? `admin-editor-new-${newEditorNonce}`
                    : `admin-${route.view}-${'id' in route ? route.id : ''}`
                }
                initial={{ opacity: 0, y: 6 }}
                animate={{ opacity: 1, y: 0 }}
                exit={{ opacity: 0 }}
                transition={{ duration: 0.16, ease: EASE_OUT_EXPO }}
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
              </motion.div>
            )}
          </AnimatePresence>
        </div>

        <footer className="bg-[#333333] text-gray-200 py-5 px-4 sm:px-6 text-center text-xs sm:text-sm">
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

        <PdfViewerOverlay />
      </div>
    </MotionConfig>
  );
}
