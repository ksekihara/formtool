import { useCallback, useEffect, useRef, useState } from 'react';
import { AnimatePresence, motion, MotionConfig } from 'motion/react';
import { ChevronDown, Link2, LogOut, Shield, UserCog } from 'lucide-react';
import { AccountProfileModal } from './components/AccountProfileModal';
import { AdminAuthGate } from './components/AdminAuthGate';
import { AdminDashboardPage } from './components/AdminDashboardPage';
import { RespondentSurveyPage } from './components/RespondentSurveyPage';
import { AdminAuthSkeleton, PermalinkNoticeSkeleton } from './components/Skeletons';
import { SurveyEditorPage } from './components/SurveyEditorPage';
import { SurveyResultsPage } from './components/SurveyResultsPage';
import { UserAvatar } from './components/UserAvatar';
import { api } from './lib/api';
import type { AuthStatus } from './types/survey';

type RouteMatch =
  | { view: 'permalink_required' }
  | { view: 'public_survey'; slug: string }
  | { view: 'admin_list' }
  | { view: 'admin_new' }
  | { view: 'admin_edit'; id: string }
  | { view: 'admin_results'; id: string };

const EASE_OUT_EXPO: [number, number, number, number] = [0.16, 1, 0.3, 1];
const SYSTEM_TITLE = '関原賢樹　統計システム';

function matchRoute(pathname: string): RouteMatch {
  const clean = pathname.replace(/\/+$/, '') || '/';
  if (clean === '/') return { view: 'permalink_required' };

  const publicMatch = clean.match(/^\/s\/([^/]+)$/);
  if (publicMatch) {
    return { view: 'public_survey', slug: decodeURIComponent(publicMatch[1]).toLowerCase() };
  }

  if (clean === '/admin') return { view: 'admin_list' };
  if (clean === '/admin/new') return { view: 'admin_new' };

  const editMatch = clean.match(/^\/admin\/surveys\/([^/]+)\/edit$/);
  if (editMatch) return { view: 'admin_edit', id: decodeURIComponent(editMatch[1]) };

  const resultsMatch = clean.match(/^\/admin\/surveys\/([^/]+)\/results$/);
  if (resultsMatch) return { view: 'admin_results', id: decodeURIComponent(resultsMatch[1]) };

  if (clean.startsWith('/admin/')) return { view: 'admin_list' };

  return { view: 'permalink_required' };
}

function getInitialPathname(): string {
  if (typeof window === 'undefined') return '/';
  const { pathname, hash } = window.location;
  if ((pathname === '/' || pathname === '/index.html') && hash.startsWith('#/')) {
    const hashPath = hash.slice(1).split('?')[0] || '/';
    window.history.replaceState({}, '', hashPath);
    return hashPath;
  }
  return pathname;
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
  const [noticeReady, setNoticeReady] = useState(false);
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
    if (nextPath === '/admin/new') {
      setNewEditorNonce((n) => n + 1);
    }
    if (window.location.pathname !== nextPath) {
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
    const onPopState = () => setPathname(window.location.pathname);
    window.addEventListener('popstate', onPopState);
    return () => window.removeEventListener('popstate', onPopState);
  }, []);

  const route = matchRoute(pathname);
  const isAdminRoute =
    route.view === 'admin_list' ||
    route.view === 'admin_new' ||
    route.view === 'admin_edit' ||
    route.view === 'admin_results';

  useEffect(() => {
    if (route.view === 'permalink_required') {
      setNoticeReady(false);
      const timer = setTimeout(() => setNoticeReady(true), 160);
      return () => clearTimeout(timer);
    }
    setNoticeReady(true);
  }, [route.view]);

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
      <div className="min-h-dvh flex flex-col text-slate-900">
        {isAdminRoute ? (
          <header className="glass-header sticky top-0 z-30">
            <div className="max-w-6xl mx-auto px-4 sm:px-6 h-14 sm:h-16 flex items-center justify-between gap-4 sm:gap-8">
              <a
                href="/admin"
                onClick={(e) => {
                  e.preventDefault();
                  navigate('/admin');
                }}
                className="text-base sm:text-lg font-bold tracking-tight text-slate-900 whitespace-nowrap truncate"
              >
                {SYSTEM_TITLE}
              </a>

              {isAdminAuthenticated && (
                <div className="flex items-center gap-3 sm:gap-5">
                  <nav className="hidden sm:flex items-center gap-5 text-sm font-medium text-slate-700">
                    <a
                      href="/admin"
                      onClick={(e) => {
                        e.preventDefault();
                        navigate('/admin');
                      }}
                      className={`min-h-[44px] inline-flex items-center hover:text-blue-700 transition-colors whitespace-nowrap shrink-0 ${
                        route.view === 'admin_list'
                          ? 'text-blue-700 font-bold underline underline-offset-4'
                          : ''
                      }`}
                    >
                      アンケート一覧
                    </a>
                  </nav>

                  <motion.button
                    type="button"
                    whileTap={{ scale: 0.97 }}
                    onClick={() => navigate('/admin/new')}
                    className="min-h-[40px] sm:min-h-[44px] px-3 sm:px-4 py-2 text-xs sm:text-sm font-semibold text-white bg-blue-600 rounded-none hover:bg-blue-700 transition-colors cursor-pointer whitespace-nowrap shrink-0 shadow-xs"
                  >
                    新規アンケート作成
                  </motion.button>

                  {/* Top-right logged-in user icon & dropdown */}
                  <div ref={accountMenuRef} className="relative shrink-0">
                    <button
                      type="button"
                      onClick={() => setAccountMenuOpen((prev) => !prev)}
                      aria-label="ログイン中のアカウントメニュー"
                      aria-expanded={accountMenuOpen}
                      className="inline-flex items-center gap-1.5 p-1 pr-2 rounded-none border border-slate-300 bg-white hover:bg-slate-50 transition-colors cursor-pointer"
                      title={authStatus?.displayName || authStatus?.userEmail || 'アカウント'}
                    >
                      <UserAvatar
                        displayName={authStatus?.displayName}
                        email={authStatus?.userEmail}
                        avatarUrl={authStatus?.avatarUrl}
                        size="sm"
                      />
                      <ChevronDown className="w-3.5 h-3.5 text-slate-600" aria-hidden="true" />
                    </button>

                    {accountMenuOpen && (
                      <div className="absolute right-0 mt-1.5 w-64 bg-white border border-slate-300 shadow-xl rounded-none z-50 overflow-hidden">
                        <div className="px-4 py-3 border-b border-slate-200 bg-slate-50 flex items-center gap-3">
                          <UserAvatar
                            displayName={authStatus?.displayName}
                            email={authStatus?.userEmail}
                            avatarUrl={authStatus?.avatarUrl}
                            size="md"
                          />
                          <div className="min-w-0">
                            <div className="text-sm font-bold text-slate-900 truncate">
                              {authStatus?.displayName || authStatus?.userEmail}
                            </div>
                            <div className="text-xs text-slate-600 font-mono truncate">
                              {authStatus?.userEmail}
                            </div>
                          </div>
                        </div>

                        <div className="py-1">
                          <button
                            type="button"
                            onClick={() => {
                              setAccountMenuOpen(false);
                              setProfileModalOpen(true);
                            }}
                            className="w-full px-4 py-2.5 text-left text-sm font-medium text-slate-800 hover:bg-slate-100 inline-flex items-center gap-2.5 cursor-pointer"
                          >
                            <UserCog className="w-4 h-4 text-blue-600 shrink-0" aria-hidden="true" />
                            <span>アカウント・アイコン設定</span>
                          </button>
                          <button
                            type="button"
                            onClick={() => {
                              setAccountMenuOpen(false);
                              handleLogout();
                            }}
                            className="w-full px-4 py-2.5 text-left text-sm font-medium text-rose-700 hover:bg-rose-50 inline-flex items-center gap-2.5 cursor-pointer border-t border-slate-100"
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
            <div className="max-w-3xl mx-auto px-4 sm:px-6 h-14 flex items-center justify-between gap-4">
              <span className="text-base sm:text-lg font-bold tracking-tight text-slate-900 whitespace-nowrap truncate">
                {SYSTEM_TITLE}
              </span>
              <a
                href="/admin"
                onClick={(e) => {
                  e.preventDefault();
                  navigate('/admin');
                }}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs sm:text-sm font-semibold text-slate-800 bg-white border border-slate-300 rounded-none hover:bg-slate-100 transition-colors whitespace-nowrap shrink-0"
              >
                <Shield className="w-3.5 h-3.5 text-blue-600" aria-hidden="true" />
                <span>管理画面</span>
              </a>
            </div>
          </header>
        )}

        <div className="flex-1">
          <AnimatePresence mode="wait">
            {route.view === 'permalink_required' && (
              <motion.div
                key="permalink-required"
                initial={{ opacity: 0 }}
                animate={{ opacity: 1 }}
                exit={{ opacity: 0 }}
                transition={{ duration: 0.18 }}
              >
                {!noticeReady ? (
                  <PermalinkNoticeSkeleton />
                ) : (
                  <main className="max-w-lg mx-auto px-4 sm:px-6 py-16 sm:py-24">
                    <motion.div
                      initial={{ opacity: 0, y: 14, scale: 0.98 }}
                      animate={{ opacity: 1, y: 0, scale: 1 }}
                      transition={{ duration: 0.35, ease: EASE_OUT_EXPO }}
                      className="glass-card rounded-none p-7 sm:p-9 text-center space-y-4"
                    >
                      <div className="w-12 h-12 rounded-none bg-blue-50 border border-blue-200 flex items-center justify-center mx-auto text-blue-700">
                        <Link2 className="w-5 h-5" aria-hidden="true" />
                      </div>
                      <h1 className="text-xl font-bold text-slate-900 [text-wrap:balance]">
                        専用の回答URLからアクセスしてください
                      </h1>
                      <p className="text-[15px] text-slate-700 leading-relaxed">
                        ご回答いただくには、案内された専用パーマリンク（<code className="font-mono text-slate-900 bg-slate-100 px-1.5 py-0.5 rounded-none">/s/スラッグ</code>）を直接開いてください。
                      </p>
                    </motion.div>
                  </main>
                )}
              </motion.div>
            )}

            {route.view === 'public_survey' && (
              <motion.div
                key={`survey-${route.slug}`}
                initial={{ opacity: 0 }}
                animate={{ opacity: 1 }}
                exit={{ opacity: 0 }}
                transition={{ duration: 0.18 }}
              >
                <RespondentSurveyPage slug={route.slug} />
              </motion.div>
            )}

            {isAdminRoute && !isAdminAuthenticated && (
              <motion.div
                key="admin-auth"
                initial={{ opacity: 0 }}
                animate={{ opacity: 1 }}
                exit={{ opacity: 0 }}
                transition={{ duration: 0.18 }}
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
                initial={{ opacity: 0, y: 8 }}
                animate={{ opacity: 1, y: 0 }}
                exit={{ opacity: 0 }}
                transition={{ duration: 0.22, ease: EASE_OUT_EXPO }}
              >
                {route.view === 'admin_list' && (
                  <AdminDashboardPage
                    token={adminToken}
                    authStatus={authStatus}
                    onNavigate={navigate}
                    onLogout={handleLogout}
                    onAuthRefresh={() => refreshAuthStatus()}
                  />
                )}
                {(route.view === 'admin_new' || route.view === 'admin_edit') && (
                  <SurveyEditorPage
                    token={adminToken}
                    surveyId={route.view === 'admin_edit' ? route.id : undefined}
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
                )}
                {route.view === 'admin_results' && (
                  <SurveyResultsPage token={adminToken} surveyId={route.id} onNavigate={navigate} />
                )}
              </motion.div>
            )}
          </AnimatePresence>
        </div>

        <footer className="border-t border-slate-300/80 bg-white/95 py-4 px-4 sm:px-6 text-center text-xs sm:text-sm text-slate-700">
          🄫Kenki Sekihara All Rights Reserved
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
