import { lazy, Suspense, useCallback, useEffect, useRef, useState } from 'react';
import { MotionConfig } from 'motion/react';
import {
  CalendarDays,
  Camera,
  Check,
  Copy,
  Fingerprint,
  Home,
  LogOut,
  Mail,
  Menu,
  Printer,
  QrCode,
  Settings,
  X,
} from 'lucide-react';
import { AccountProfileModal } from './components/AccountProfileModal';
import { AdminAuthGate } from './components/AdminAuthGate';
import { ContextMenuProvider } from './components/AppContextMenu';
import { openPrintDialog, PrintDialogHost } from './components/PrintDialog';
import { GlobalTopLoadingBar } from './components/TopLoadingBar';
import type { AdminSettingsTab } from './components/AdminSettingsPage';
import { UserAvatar } from './components/UserAvatar';
import { useUiPreferences } from './lib/uiPreferences';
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
  normalizeLogoHeight,
  normalizeLogoUrl,
  readCachedAppearance,
  readCachedFormThemeColor,
  writeCachedAppearance,
} from './lib/theme';
import type { AppearanceSettingsView, AuthStatus, SurveyFormMode } from './types/survey';

const AdminPortalHome = lazy(() =>
  import('./components/AdminPortalHome').then((m) => ({ default: m.AdminPortalHome }))
);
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
const WorkspaceTasksPage = lazy(() =>
  import('./components/WorkspaceTasksPage').then((m) => ({ default: m.WorkspaceTasksPage }))
);
const WorkspacePagesPage = lazy(() =>
  import('./components/WorkspacePagesPage').then((m) => ({ default: m.WorkspacePagesPage }))
);
const WorkspaceWikiPage = lazy(() =>
  import('./components/WorkspaceWikiPage').then((m) => ({ default: m.WorkspaceWikiPage }))
);
const WorkspaceHrProfilesPage = lazy(() =>
  import('./components/WorkspaceHrProfilesPage').then((m) => ({
    default: m.WorkspaceHrProfilesPage,
  }))
);
const WorkspacePdfSharePage = lazy(() =>
  import('./components/WorkspacePdfSharePage').then((m) => ({ default: m.WorkspacePdfSharePage }))
);
const WorkspaceInvoicesPage = lazy(() =>
  import('./components/WorkspaceInvoicesPage').then((m) => ({ default: m.WorkspaceInvoicesPage }))
);
const WorkspaceFilesPage = lazy(() =>
  import('./components/WorkspaceFilesPage').then((m) => ({ default: m.WorkspaceFilesPage }))
);
const PublicSharedViewPage = lazy(() =>
  import('./components/PublicSharedViewPage').then((m) => ({ default: m.PublicSharedViewPage }))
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
  | { view: 'shared_view'; token: string }
  | { view: 'admin_home' }
  | { view: 'admin_list' }
  | { view: 'admin_new'; formMode: SurveyFormMode }
  | { view: 'admin_settings'; tab: AdminSettingsTab }
  | { view: 'admin_verify'; code?: string }
  | { view: 'admin_mail' }
  | { view: 'admin_calendar' }
  | { view: 'admin_tasks' }
  | { view: 'admin_pages'; id?: string; fromWiki?: boolean }
  | { view: 'admin_wiki'; id?: string }
  | { view: 'admin_hr'; id?: string }
  | { view: 'admin_pdfs' }
  | { view: 'admin_invoices' }
  | { view: 'admin_files' }
  | { view: 'admin_edit'; id: string }
  | { view: 'admin_results'; id: string };

function matchRoute(locationPath: string): RouteMatch {
  const [rawPath, rawQuery = ''] = locationPath.split('?');
  const clean = (rawPath || '/').replace(/\/+$/, '') || '/';
  if (clean === '/' || clean === '/index.html') return { view: 'permalink_required' };

  const publicMatch = clean.match(/^\/s\/([^/]+)$/);
  if (publicMatch) {
    return { view: 'public_survey', slug: decodeURIComponent(publicMatch[1]).toLowerCase() };
  }

  const sharedMatch = clean.match(/^\/shared\/([^/]+)$/);
  if (sharedMatch) {
    return { view: 'shared_view', token: decodeURIComponent(sharedMatch[1]) };
  }

  if (clean === '/admin') return { view: 'admin_home' };
  if (clean === '/admin/forms') return { view: 'admin_list' };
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
  if (clean === '/admin/tasks') return { view: 'admin_tasks' };
  if (clean === '/admin/pages') {
    const params = new URLSearchParams(rawQuery);
    const id = params.get('id')?.trim() || undefined;
    const fromWiki = params.get('from') === 'wiki';
    return { view: 'admin_pages', id, fromWiki };
  }
  if (clean === '/admin/wiki') {
    const id = new URLSearchParams(rawQuery).get('id')?.trim() || undefined;
    return { view: 'admin_wiki', id };
  }
  if (clean === '/admin/hr') {
    const id = new URLSearchParams(rawQuery).get('id')?.trim() || undefined;
    return { view: 'admin_hr', id };
  }
  if (clean === '/admin/pdfs') return { view: 'admin_pdfs' };
  if (clean === '/admin/invoices') return { view: 'admin_invoices' };
  if (clean === '/admin/files') return { view: 'admin_files' };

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
  const [accountIdCopied, setAccountIdCopied] = useState(false);
  const [profileModalOpen, setProfileModalOpen] = useState(false);
  const [profileModalSection, setProfileModalSection] = useState<'profile' | 'biometric'>('profile');
  const [sidebarOpen, setSidebarOpen] = useState(false);
  const [sharedChrome, setSharedChrome] = useState<{ hideHeader: boolean; hideFooter: boolean }>({
    hideHeader: false,
    hideFooter: false,
  });
  const handleSharedChromeChange = useCallback(
    (opts: { hideHeader: boolean; hideFooter: boolean }) => {
      setSharedChrome((prev) =>
        prev.hideHeader === opts.hideHeader && prev.hideFooter === opts.hideFooter ? prev : opts
      );
    },
    []
  );
  const [prefs, updatePrefs] = useUiPreferences();
  const desktopSidebarCollapsed = prefs.desktopSidebarCollapsed;
  const settingsExpanded = prefs.sidebarGroups.settings;
  const formsExpanded = prefs.sidebarGroups.forms;
  const setFormsExpanded = useCallback(
    (updater: boolean | ((prev: boolean) => boolean)) => {
      updatePrefs((prev) => ({
        sidebarGroups: {
          ...prev.sidebarGroups,
          forms: typeof updater === 'function' ? updater(prev.sidebarGroups.forms) : updater,
        },
      }));
    },
    [updatePrefs]
  );
  const setSettingsExpanded = useCallback(
    (updater: boolean | ((prev: boolean) => boolean)) => {
      updatePrefs((prev) => ({
        sidebarGroups: {
          ...prev.sidebarGroups,
          settings: typeof updater === 'function' ? updater(prev.sidebarGroups.settings) : updater,
        },
      }));
    },
    [updatePrefs]
  );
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

  const toggleDesktopSidebar = useCallback(() => {
    updatePrefs((prev) => ({ desktopSidebarCollapsed: !prev.desktopSidebarCollapsed }));
  }, [updatePrefs]);

  const handleCopyAccountEmail = useCallback(async (email: string) => {
    if (!email) return;
    try {
      await navigator.clipboard.writeText(email);
    } catch {
      const ta = document.createElement('textarea');
      ta.value = email;
      ta.className = 'sr-only';
      document.body.appendChild(ta);
      ta.select();
      document.execCommand('copy');
      ta.remove();
    }
    setAccountIdCopied(true);
    window.setTimeout(() => setAccountIdCopied(false), 1800);
  }, []);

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
    if (route.view !== 'shared_view') {
      setSharedChrome((prev) =>
        prev.hideHeader || prev.hideFooter ? { hideHeader: false, hideFooter: false } : prev
      );
    }
  }, [route.view]);

  useEffect(() => {
    if (!accountMenuOpen) return;
    const onPointerDown = (e: PointerEvent) => {
      if (accountMenuRef.current && !accountMenuRef.current.contains(e.target as Node)) {
        setAccountMenuOpen(false);
      }
    };
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setAccountMenuOpen(false);
      }
    };
    window.addEventListener('pointerdown', onPointerDown);
    window.addEventListener('keydown', onKeyDown);
    return () => {
      window.removeEventListener('pointerdown', onPointerDown);
      window.removeEventListener('keydown', onKeyDown);
    };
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
    route.view === 'admin_home' ||
    route.view === 'admin_list' ||
    route.view === 'admin_new' ||
    route.view === 'admin_settings' ||
    route.view === 'admin_verify' ||
    route.view === 'admin_mail' ||
    route.view === 'admin_calendar' ||
    route.view === 'admin_tasks' ||
    route.view === 'admin_pages' ||
    route.view === 'admin_wiki' ||
    route.view === 'admin_hr' ||
    route.view === 'admin_pdfs' ||
    route.view === 'admin_invoices' ||
    route.view === 'admin_files' ||
    route.view === 'admin_edit' ||
    route.view === 'admin_results';

  const isFullViewportTool =
    route.view === 'admin_mail' ||
    route.view === 'admin_calendar' ||
    route.view === 'admin_tasks' ||
    route.view === 'admin_pages' ||
    route.view === 'admin_wiki' ||
    route.view === 'admin_hr' ||
    route.view === 'admin_pdfs' ||
    route.view === 'admin_invoices' ||
    route.view === 'admin_files';

  const adminTokenRef = useRef<string | null>(adminToken);
  useEffect(() => {
    adminTokenRef.current = adminToken;
  }, [adminToken]);
  const authCheckSeqRef = useRef(0);

  const refreshAuthStatus = useCallback((tokenOverride?: string | null) => {
    const seq = ++authCheckSeqRef.current;
    const effectiveToken = tokenOverride !== undefined ? tokenOverride : adminTokenRef.current;
    return api
      .getAuthStatus(effectiveToken)
      .then((status) => {
        if (seq !== authCheckSeqRef.current) return null;
        setAuthLoadError(null);
        if (!status.authenticated && effectiveToken) {
          adminTokenRef.current = null;
          writeStoredAdminToken(null);
          setAdminToken(null);
        }
        setAuthStatus(status);
        return status;
      })
      .catch((err) => {
        if (seq !== authCheckSeqRef.current) return null;
        setAuthLoadError(
          err instanceof Error
            ? err.message
            : 'データベースまたはサーバーへの接続に失敗しました。'
        );
        setAuthStatus({ configured: true, authenticated: false, authMode: 'env' });
        return null;
      });
  }, []);

  const skipNextAdminAuthRef = useRef(false);

  useEffect(() => {
    if (isAdminRoute) {
      if (skipNextAdminAuthRef.current) {
        skipNextAdminAuthRef.current = false;
        return;
      }
      refreshAuthStatus();
    } else if (route.view === 'permalink_required') {
      void refreshAuthStatus().then((status) => {
        const currentClean = (window.location.pathname || '/').replace(/\/+$/, '') || '/';
        if (
          status?.authenticated &&
          (currentClean === '/' || currentClean === '/index.html')
        ) {
          skipNextAdminAuthRef.current = true;
          window.history.replaceState({}, '', '/admin');
          setPathname('/admin');
        }
      });
    }
  }, [isAdminRoute, route.view, refreshAuthStatus]);

  // Reactive fallback redirect if auth status is already authenticated when landing on / or /index.html
  useEffect(() => {
    if (route.view === 'permalink_required' && authStatus?.authenticated) {
      skipNextAdminAuthRef.current = true;
      window.history.replaceState({}, '', '/admin');
      setPathname('/admin');
    }
  }, [route.view, authStatus?.authenticated]);

  const handleAuthenticated = (token: string) => {
    authCheckSeqRef.current += 1;
    adminTokenRef.current = token;
    writeStoredAdminToken(token);
    setAdminToken(token);
    refreshAuthStatus(token);
  };

  const handleLogout = useCallback(() => {
    authCheckSeqRef.current += 1;
    adminTokenRef.current = null;
    writeStoredAdminToken(null);
    setAdminToken(null);
    setSidebarOpen(false);
    setAccountMenuOpen(false);
    setProfileModalOpen(false);
    setAuthStatus((prev) => (prev ? { ...prev, authenticated: false } : { configured: true, authenticated: false, authMode: 'env' }));
    void api.logoutAdmin().catch(() => undefined);
  }, []);

  const isAdminAuthenticated = Boolean(authStatus?.authenticated);
  const systemTitle = appearance.pageTitle;
  const headerLogoUrl = normalizeLogoUrl(appearance.logoUrl);
  const headerLogoHeight = normalizeLogoHeight(appearance.logoHeight);

  const triggerRoutePrint = useCallback(() => {
    if (route.view === 'admin_invoices') {
      window.dispatchEvent(new CustomEvent('kikuform:request-invoice-print'));
      return;
    }
    if (route.view === 'admin_pages' || route.view === 'admin_wiki') {
      openPrintDialog({ kind: 'page' });
      return;
    }
    if (route.view === 'admin_calendar') {
      openPrintDialog({ kind: 'calendar' });
      return;
    }
    if (route.view === 'admin_mail') {
      openPrintDialog({ kind: 'mail' });
      return;
    }
    openPrintDialog({ kind: 'generic' });
  }, [route.view]);

  useEffect(() => {
    if (!isAdminAuthenticated) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'p') {
        e.preventDefault();
        triggerRoutePrint();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [isAdminAuthenticated, triggerRoutePrint]);

  const renderSidebarContent = (showMobileHeader = false) => (
    <nav aria-label="管理メニュー" className="flex flex-col h-full text-white">
      {showMobileHeader && (
        <div className="h-11 bg-[var(--brand-dark)] border-b border-[var(--brand-divider)] px-3.5 flex items-center justify-between text-[12px] text-[var(--brand-subtext)] font-semibold shrink-0">
          <span>業務メニュー</span>
          <button
            type="button"
            onClick={() => setSidebarOpen(false)}
            className="h-9 w-9 inline-flex items-center justify-center rounded-full hover:bg-white/10 text-white cursor-pointer"
            aria-label="メニューを閉じる"
          >
            <X className="w-5 h-5" />
          </button>
        </div>
      )}

      <div className="flex-1 overflow-y-auto touch-scroll-y divide-y divide-[var(--brand-divider)]">
        <button
          type="button"
          onClick={() => navigate('/admin')}
          className={`w-full px-4 py-3 text-left text-[13px] flex items-center gap-2 cursor-pointer transition-colors ${
            route.view === 'admin_home'
              ? 'bg-[var(--brand-active)] font-bold text-white'
              : 'hover:bg-[var(--brand-hover-item)] text-[#F1F6F3] font-medium'
          }`}
        >
          <Home className="w-4 h-4 shrink-0" />
          <span>総合メニュー</span>
        </button>

        <div>
          <button
            type="button"
            onClick={() => setFormsExpanded((prev) => !prev)}
            className={`w-full px-4 py-3 text-left text-[13px] flex items-center justify-between cursor-pointer transition-colors ${
              route.view === 'admin_list' ||
              route.view === 'admin_new' ||
              route.view === 'admin_edit' ||
              route.view === 'admin_results' ||
              route.view === 'admin_verify'
                ? 'bg-[var(--brand-hover-item)] font-bold text-white'
                : 'hover:bg-[var(--brand-hover-item)] text-[#F1F6F3] font-medium'
            }`}
          >
            <span>アンケート・決済</span>
            <span
              className={`text-[11px] text-[var(--brand-subtext)] transition-transform duration-200 inline-block ${
                formsExpanded ? 'rotate-90' : ''
              }`}
              aria-hidden="true"
            >
              »
            </span>
          </button>

          {formsExpanded && (
            <div className="bg-[var(--brand-dark)] divide-y divide-[var(--brand-divider)] anim-collapse-enter">
              <button
                type="button"
                onClick={() => navigate('/admin/forms')}
                className={`w-full pl-6 pr-3 py-2.5 text-left text-[12px] flex items-center justify-between cursor-pointer transition-colors ${
                  route.view === 'admin_list'
                    ? 'bg-[var(--brand-active)] font-bold text-white'
                    : 'text-[#DCEBE4] hover:bg-[var(--brand-hover-item)]'
                }`}
              >
                <span className="truncate">一覧・管理</span>
              </button>
              <button
                type="button"
                onClick={() => navigate('/admin/new')}
                className={`w-full pl-6 pr-3 py-2.5 text-left text-[12px] flex items-center justify-between cursor-pointer transition-colors ${
                  route.view === 'admin_new' && route.formMode === 'survey'
                    ? 'bg-[var(--brand-active)] font-bold text-white'
                    : 'text-[#DCEBE4] hover:bg-[var(--brand-hover-item)]'
                }`}
              >
                <span className="truncate">新規アンケート作成</span>
              </button>
              <button
                type="button"
                onClick={() => navigate('/admin/new?mode=payment')}
                className={`w-full pl-6 pr-3 py-2.5 text-left text-[12px] flex items-center justify-between cursor-pointer transition-colors ${
                  route.view === 'admin_new' && route.formMode === 'payment_only'
                    ? 'bg-[var(--brand-active)] font-bold text-white'
                    : 'text-[#DCEBE4] hover:bg-[var(--brand-hover-item)]'
                }`}
              >
                <span className="truncate">新規決済ページ作成</span>
              </button>
              <button
                type="button"
                onClick={() => navigate('/admin/verify')}
                className={`w-full pl-6 pr-3 py-2.5 text-left text-[12px] flex items-center justify-between cursor-pointer transition-colors ${
                  route.view === 'admin_verify'
                    ? 'bg-[var(--brand-active)] font-bold text-white'
                    : 'text-[#DCEBE4] hover:bg-[var(--brand-hover-item)]'
                }`}
              >
                <span className="truncate">PDF・QRコード照合</span>
              </button>
            </div>
          )}
        </div>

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
          onClick={() => navigate('/admin/mail')}
          className={`w-full px-4 py-3 text-left text-[13px] flex items-center justify-between cursor-pointer transition-colors ${
            route.view === 'admin_mail'
              ? 'bg-[var(--brand-active)] font-bold text-white'
              : 'hover:bg-[var(--brand-hover-item)] text-[#F1F6F3] font-medium'
          }`}
        >
          <span>メール</span>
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

        <button
          type="button"
          onClick={() => navigate('/admin/tasks')}
          className={`w-full px-4 py-3 text-left text-[13px] flex items-center justify-between cursor-pointer transition-colors ${
            route.view === 'admin_tasks'
              ? 'bg-[var(--brand-active)] font-bold text-white'
              : 'hover:bg-[var(--brand-hover-item)] text-[#F1F6F3] font-medium'
          }`}
        >
          <span>タスク管理</span>
        </button>

        <button
          type="button"
          onClick={() => navigate('/admin/pages')}
          className={`w-full px-4 py-3 text-left text-[13px] flex items-center justify-between cursor-pointer transition-colors ${
            route.view === 'admin_pages'
              ? 'bg-[var(--brand-active)] font-bold text-white'
              : 'hover:bg-[var(--brand-hover-item)] text-[#F1F6F3] font-medium'
          }`}
        >
          <span>ページ</span>
        </button>

        <button
          type="button"
          onClick={() => navigate('/admin/wiki')}
          className={`w-full px-4 py-3 text-left text-[13px] flex items-center justify-between cursor-pointer transition-colors ${
            route.view === 'admin_wiki'
              ? 'bg-[var(--brand-active)] font-bold text-white'
              : 'hover:bg-[var(--brand-hover-item)] text-[#F1F6F3] font-medium'
          }`}
        >
          <span>社内WIKI</span>
        </button>

        <button
          type="button"
          onClick={() => navigate('/admin/hr')}
          className={`w-full px-4 py-3 text-left text-[13px] flex items-center justify-between cursor-pointer transition-colors ${
            route.view === 'admin_hr'
              ? 'bg-[var(--brand-active)] font-bold text-white'
              : 'hover:bg-[var(--brand-hover-item)] text-[#F1F6F3] font-medium'
          }`}
        >
          <span>人事プロフィール</span>
        </button>

        <button
          type="button"
          onClick={() => navigate('/admin/pdfs')}
          className={`w-full px-4 py-3 text-left text-[13px] flex items-center justify-between cursor-pointer transition-colors ${
            route.view === 'admin_pdfs'
              ? 'bg-[var(--brand-active)] font-bold text-white'
              : 'hover:bg-[var(--brand-hover-item)] text-[#F1F6F3] font-medium'
          }`}
        >
          <span>PDF共有</span>
        </button>

        <button
          type="button"
          onClick={() => navigate('/admin/invoices')}
          className={`w-full px-4 py-3 text-left text-[13px] flex items-center justify-between cursor-pointer transition-colors ${
            route.view === 'admin_invoices'
              ? 'bg-[var(--brand-active)] font-bold text-white'
              : 'hover:bg-[var(--brand-hover-item)] text-[#F1F6F3] font-medium'
          }`}
        >
          <span>請求書・領収書</span>
        </button>

        <button
          type="button"
          onClick={() => navigate('/admin/files')}
          className={`w-full px-4 py-3 text-left text-[13px] flex items-center justify-between cursor-pointer transition-colors ${
            route.view === 'admin_files'
              ? 'bg-[var(--brand-active)] font-bold text-white'
              : 'hover:bg-[var(--brand-hover-item)] text-[#F1F6F3] font-medium'
          }`}
        >
          <span>ファイル管理・共有</span>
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
            <span
              className={`text-[11px] text-[var(--brand-subtext)] transition-transform duration-200 inline-block ${
                settingsExpanded ? 'rotate-90' : ''
              }`}
              aria-hidden="true"
            >
              »
            </span>
          </button>

          {settingsExpanded && (
            <div className="bg-[var(--brand-dark)] divide-y divide-[var(--brand-divider)] anim-collapse-enter">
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
      label: '総合メニュー',
      path: '/admin',
      active: route.view === 'admin_home',
    },
    {
      label: 'アンケート・決済',
      path: '/admin/forms',
      active:
        route.view === 'admin_list' ||
        route.view === 'admin_new' ||
        route.view === 'admin_edit' ||
        route.view === 'admin_results',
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
      label: 'ページ',
      path: '/admin/pages',
      active: route.view === 'admin_pages',
    },
    {
      label: '社内WIKI',
      path: '/admin/wiki',
      active: route.view === 'admin_wiki',
    },
    {
      label: '各種設定',
      path: '/admin/settings',
      active: route.view === 'admin_settings',
    },
  ];

  const currentRouteLabel = (() => {
    switch (route.view) {
      case 'admin_home':
        return '総合メニュー';
      case 'admin_list':
        return 'アンケート・決済一覧';
      case 'admin_new':
        return route.formMode === 'payment_only' ? '新規決済ページ作成' : '新規アンケート作成';
      case 'admin_edit':
        return 'フォーム・設問編集';
      case 'admin_results':
        return '集計・回答管理レポート';
      case 'admin_verify':
        return 'PDF・QRコード照合';
      case 'admin_mail':
        return 'メール';
      case 'admin_calendar':
        return 'カレンダー';
      case 'admin_tasks':
        return 'タスク管理';
      case 'admin_pages':
        return 'ページ';
      case 'admin_wiki':
        return '社内WIKI';
      case 'admin_hr':
        return '人事プロフィール';
      case 'admin_pdfs':
        return 'PDF共有';
      case 'admin_invoices':
        return '請求書・領収書';
      case 'admin_files':
        return 'ファイル管理・共有';
      case 'admin_settings':
        return '各種設定';
      default:
        return '管理ポータル';
    }
  })();

  return (
    <MotionConfig reducedMotion="user">
      <GlobalTopLoadingBar />
      <ContextMenuProvider
        isAdminAuthenticated={isAdminAuthenticated}
        desktopSidebarCollapsed={desktopSidebarCollapsed}
        onToggleDesktopSidebar={toggleDesktopSidebar}
        onNavigate={navigate}
        onOpenPrint={triggerRoutePrint}
      >
        <div className={`min-h-dvh flex flex-col text-[#222222] ${route.view === 'public_survey' ? 'font-form ' : ''}${isAdminRoute && isAdminAuthenticated ? 'bg-white' : 'bg-[#F4F6F5]'}`}>
        {isAdminRoute ? (
          <header className="sticky top-0 z-40 bg-[#FFFFFF] border-b border-[#C4D0CA] h-14 px-3 sm:px-4 flex items-center justify-between gap-3 no-print">
            {/* Single unified left brand area (spacious without hamburger squeezing title) */}
            <div className="flex-1 min-w-0 flex items-center gap-2 sm:gap-2.5">

              <a
                href="/admin"
                onClick={(e) => {
                  e.preventDefault();
                  navigate('/admin');
                }}
                className="min-w-0 h-14 inline-flex items-center gap-2.5 text-[14px] sm:text-[15.5px] font-bold text-[#1A2B24] hover:text-[var(--brand)] whitespace-nowrap tracking-tight"
              >
                {headerLogoUrl && (
                  <img
                    src={headerLogoUrl}
                    alt={systemTitle}
                    style={{ height: `${headerLogoHeight}px` }}
                    className="w-auto max-w-[140px] sm:max-w-[180px] object-contain shrink-0"
                  />
                )}
                <span className="truncate">{systemTitle}</span>
              </a>
            </div>

            {/* Right Operator Info & Account Avatar */}
            <div className="shrink-0 flex items-center gap-3">
              {isAdminAuthenticated ? (
                <div className="hidden md:flex flex-col items-end justify-center leading-tight max-w-[220px]">
                  <span className="text-[11px] font-semibold text-[var(--brand)] truncate">
                    管理ポータル
                  </span>
                  <span className="text-[13px] font-bold text-[#222222] truncate">
                    {authStatus?.displayName || authStatus?.userEmail} 様
                  </span>
                </div>
              ) : (
                <span className="hidden sm:inline text-[12px] font-medium text-[#222222] whitespace-nowrap">
                  管理者ログイン
                </span>
              )}

              {isAdminAuthenticated && (
                <div className="flex items-center gap-2 shrink-0">
                  {/* Google-style Circular Account Avatar Trigger & Popover */}
                  <div ref={accountMenuRef} className="relative flex items-center shrink-0">
                    <button
                      type="button"
                      onClick={() => setAccountMenuOpen((prev) => !prev)}
                      aria-expanded={accountMenuOpen}
                      aria-label={`アカウント: ${authStatus?.displayName || authStatus?.userEmail || ''}`}
                      title={`${authStatus?.displayName || ''}${authStatus?.userEmail ? ` (${authStatus.userEmail})` : ''}`}
                      className={`w-10 h-10 inline-flex items-center justify-center rounded-full transition-colors cursor-pointer ${
                        accountMenuOpen
                          ? 'bg-[var(--brand-tint)] ring-2 ring-[var(--brand)]/30'
                          : 'hover:bg-[#EFF3F1]'
                      }`}
                    >
                      <UserAvatar
                        displayName={authStatus?.displayName || authStatus?.userEmail}
                        email={authStatus?.userEmail}
                        avatarUrl={authStatus?.avatarUrl ?? null}
                        size="md"
                      />
                    </button>

                    {accountMenuOpen && (
                      <div className="anim-popover-enter absolute right-0 top-full mt-2 w-[328px] max-w-[calc(100vw-1rem)] bg-[#EEF2F0] rounded-[24px] border border-[#D5DED9] shadow-[0_8px_28px_rgba(0,0,0,0.16)] z-50 text-[#1F1F1F] p-4 space-y-3">
                        {/* Top email + close row */}
                        <div className="relative flex items-center justify-center min-h-[28px] px-8">
                          <div className="flex items-center justify-center gap-1 min-w-0">
                            <span className="text-[12.5px] font-medium text-[#1F1F1F] truncate">
                              {authStatus?.userEmail}
                            </span>
                            {authStatus?.userEmail && (
                              <button
                                type="button"
                                onClick={() => void handleCopyAccountEmail(authStatus.userEmail || '')}
                                title="メールアドレスをコピー"
                                aria-label="メールアドレスをコピー"
                                className="w-6 h-6 rounded-full hover:bg-black/5 inline-flex items-center justify-center shrink-0 cursor-pointer text-[#555555]"
                              >
                                {accountIdCopied ? (
                                  <Check className="w-3.5 h-3.5 text-[#0F7B4D]" />
                                ) : (
                                  <Copy className="w-3.5 h-3.5" />
                                )}
                              </button>
                            )}
                          </div>
                          <button
                            type="button"
                            onClick={() => setAccountMenuOpen(false)}
                            aria-label="閉じる"
                            className="absolute right-0 top-1/2 -translate-y-1/2 w-7 h-7 rounded-full hover:bg-black/5 inline-flex items-center justify-center text-[#444746] cursor-pointer"
                          >
                            <X className="w-4 h-4" />
                          </button>
                        </div>

                        {/* Centered Google-style Avatar + Greeting + CTA Pill */}
                        <div className="flex flex-col items-center text-center pt-1 pb-2">
                          <button
                            type="button"
                            onClick={() => {
                              setAccountMenuOpen(false);
                              setProfileModalSection('profile');
                              setProfileModalOpen(true);
                            }}
                            title="プロフィール画像・表示名を変更"
                            aria-label="プロフィール画像・表示名を変更"
                            className="relative group cursor-pointer rounded-full focus-visible:outline-2 focus-visible:outline-[var(--brand)]"
                          >
                            <UserAvatar
                              displayName={authStatus?.displayName || authStatus?.userEmail}
                              email={authStatus?.userEmail}
                              avatarUrl={authStatus?.avatarUrl ?? null}
                              size="xl"
                              className="!w-[76px] !h-[76px] !text-[26px]"
                            />
                            <span className="absolute -bottom-0.5 -right-0.5 w-7 h-7 rounded-full bg-white border border-[#D5DED9] shadow-sm inline-flex items-center justify-center text-[#1F1F1F] group-hover:bg-[var(--brand-tint)] group-hover:text-[var(--brand)] transition-colors">
                              <Camera className="w-3.5 h-3.5" />
                            </span>
                          </button>

                          <div className="mt-3 text-[18px] font-medium text-[#1F1F1F] truncate max-w-full tracking-tight">
                            こんにちは、{authStatus?.displayName || authStatus?.userEmail}さん
                          </div>

                          <button
                            type="button"
                            onClick={() => {
                              setAccountMenuOpen(false);
                              setProfileModalSection('profile');
                              setProfileModalOpen(true);
                            }}
                            className="mt-3 h-9 px-5 rounded-full border border-[#747775]/45 bg-transparent hover:bg-white text-[13px] font-medium text-[var(--brand)] inline-flex items-center justify-center cursor-pointer transition-colors"
                          >
                            アカウントを管理
                          </button>
                        </div>

                        {/* Rounded white action group */}
                        <div className="rounded-[20px] bg-white overflow-hidden divide-y divide-[#EEF2F0]">
                          <button
                            type="button"
                            onClick={() => {
                              setAccountMenuOpen(false);
                              navigate('/admin/mail');
                            }}
                            className="w-full px-4 py-2.5 text-left text-[13px] font-medium text-[#1F1F1F] hover:bg-[#F5F8F6] inline-flex items-center gap-3 cursor-pointer transition-colors"
                          >
                            <Mail className="w-4 h-4 text-[#444746] shrink-0" />
                            <span>メール</span>
                          </button>
                          <button
                            type="button"
                            onClick={() => {
                              setAccountMenuOpen(false);
                              navigate('/admin/calendar');
                            }}
                            className="w-full px-4 py-2.5 text-left text-[13px] font-medium text-[#1F1F1F] hover:bg-[#F5F8F6] inline-flex items-center gap-3 cursor-pointer transition-colors"
                          >
                            <CalendarDays className="w-4 h-4 text-[#444746] shrink-0" />
                            <span>カレンダー</span>
                          </button>
                          <button
                            type="button"
                            onClick={() => {
                              setAccountMenuOpen(false);
                              navigate('/admin/verify');
                            }}
                            className="w-full px-4 py-2.5 text-left text-[13px] font-medium text-[#1F1F1F] hover:bg-[#F5F8F6] inline-flex items-center gap-3 cursor-pointer transition-colors"
                          >
                            <QrCode className="w-4 h-4 text-[#444746] shrink-0" />
                            <span>QR照合</span>
                          </button>
                          <button
                            type="button"
                            onClick={() => {
                              setAccountMenuOpen(false);
                              triggerRoutePrint();
                            }}
                            className="w-full px-4 py-2.5 text-left text-[13px] font-medium text-[#1F1F1F] hover:bg-[#F5F8F6] inline-flex items-center gap-3 cursor-pointer transition-colors"
                          >
                            <Printer className="w-4 h-4 text-[#444746] shrink-0" />
                            <span>印刷メニュー（Ctrl+P）</span>
                          </button>
                          <button
                            type="button"
                            onClick={() => {
                              setAccountMenuOpen(false);
                              setProfileModalSection('biometric');
                              setProfileModalOpen(true);
                            }}
                            className="w-full px-4 py-2.5 text-left text-[13px] font-medium text-[#1F1F1F] hover:bg-[#F5F8F6] inline-flex items-center gap-3 cursor-pointer transition-colors"
                          >
                            <Fingerprint className="w-4 h-4 text-[#444746] shrink-0" />
                            <span>生体認証・パスキー設定</span>
                          </button>
                          <button
                            type="button"
                            onClick={() => {
                              setAccountMenuOpen(false);
                              navigate('/admin/settings');
                            }}
                            className="w-full px-4 py-2.5 text-left text-[13px] font-medium text-[#1F1F1F] hover:bg-[#F5F8F6] inline-flex items-center gap-3 cursor-pointer transition-colors"
                          >
                            <Settings className="w-4 h-4 text-[#444746] shrink-0" />
                            <span>システム設定</span>
                          </button>
                        </div>

                        {/* Bottom sign-out card */}
                        <button
                          type="button"
                          onClick={() => {
                            setAccountMenuOpen(false);
                            handleLogout();
                          }}
                          className="w-full h-11 px-4 rounded-[20px] bg-white hover:bg-[#FCE8E6] text-[13px] font-medium text-[#B3261E] inline-flex items-center justify-center gap-2 cursor-pointer transition-colors"
                        >
                          <LogOut className="w-4 h-4 shrink-0" />
                          <span>ログアウト</span>
                        </button>
                      </div>
                    )}
                  </div>
                </div>
              )}
            </div>
          </header>
        ) : !(route.view === 'shared_view' && sharedChrome.hideHeader) ? (
          <header className="sticky top-0 z-40 bg-[#FFFFFF] border-b border-[#C4D0CA] h-14 flex items-center no-print">
            <div className="h-full px-3 sm:px-4 flex items-center gap-2.5 min-w-0">
              {headerLogoUrl && appearance.showLogoOnPublic !== false && (
                <img
                  src={headerLogoUrl}
                  alt={systemTitle}
                  style={{ height: `${headerLogoHeight}px` }}
                  className="w-auto max-w-[180px] object-contain shrink-0"
                />
              )}
              <span className="min-w-0 text-[14px] sm:text-[15px] font-bold text-[#1A2B24] whitespace-nowrap truncate tracking-tight">
                {systemTitle}
              </span>
            </div>
          </header>
        ) : null}

        {/* Row 2: Dedicated Menu Toggle Bar (Hamburger 3-line icon moved one row down) + Process Step Bar */}
        {isAdminRoute && isAdminAuthenticated && (
          <div className="sticky top-14 z-30 h-10 lg:h-9 w-full flex items-stretch select-none no-print">
            {/* Hamburger trigger cell (aligned seamlessly with colored left sidebar on lg+) */}
            <div
              className={`shrink-0 flex items-stretch bg-[var(--brand-dark)] border-r border-[var(--brand-divider)] border-b border-b-[var(--brand-divider)] transition-[width] duration-200 ease-out ${
                desktopSidebarCollapsed ? 'w-auto' : 'w-auto lg:w-[224px]'
              }`}
            >
              <button
                type="button"
                onClick={() => setSidebarOpen(true)}
                aria-label="メニューを開く"
                className="lg:hidden h-full w-11 inline-flex items-center justify-center text-white hover:bg-[var(--brand-hover-item)] cursor-pointer"
              >
                <Menu className="w-5 h-5" />
              </button>
              <button
                type="button"
                onClick={toggleDesktopSidebar}
                aria-label={desktopSidebarCollapsed ? '左メニューを表示' : '左メニューを折りたたむ'}
                title={desktopSidebarCollapsed ? '左メニューを表示（元の幅に戻す）' : '左メニューを折りたたんで作業領域を広げる'}
                className={`hidden lg:inline-flex h-full items-center text-white hover:bg-[var(--brand-hover-item)] cursor-pointer ${
                  desktopSidebarCollapsed ? 'w-11 justify-center' : 'w-full px-3 gap-2 text-[12px] font-bold'
                }`}
              >
                <Menu className="w-4 h-4 shrink-0" />
                {!desktopSidebarCollapsed && (
                  <span className="truncate text-[var(--brand-subtext)] font-semibold">
                    業務メニュー
                  </span>
                )}
              </button>
            </div>

            {/* Right area of Row 2: slanted step bar on non-full-viewport tools, clean section title elsewhere */}
            {!isFullViewportTool ? (
              <>
                <div className="hidden md:flex flex-1 min-w-0 h-full bg-[#9AA39F] border-b border-[#C4D0CA] overflow-x-auto no-scrollbar">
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
                <div className="flex md:hidden flex-1 min-w-0 items-center px-3 bg-white border-b border-[#C4D0CA]">
                  <span className="text-[13px] font-bold text-[#1A2B24] truncate">
                    {currentRouteLabel}
                  </span>
                </div>
              </>
            ) : (
              <div className="flex-1 min-w-0 flex items-center px-3 sm:px-4 bg-[#F4F6F5] border-b border-[#C4D0CA]">
                <span className="text-[12.5px] font-bold text-[#1A2B24] truncate">
                  {currentRouteLabel}
                </span>
              </div>
            )}
          </div>
        )}

        {/* Authenticated Admin Shell: Dynamic Theme Left Sidebar + White Workspace */}
        {isAdminRoute && isAdminAuthenticated ? (
          <div className="flex-1 flex min-w-0 w-full print-reset-height">
            {/* Desktop collapsible left sidebar */}
            <aside
              aria-hidden={desktopSidebarCollapsed}
              className={`hidden lg:block shrink-0 bg-[var(--brand)] border-[var(--brand-dark)] transition-[width,border-color] duration-200 ease-out no-print ${
                desktopSidebarCollapsed
                  ? 'w-0 border-r-0 overflow-hidden pointer-events-none'
                  : 'w-[224px] border-r overflow-x-clip'
              }`}
            >
              <div className="sticky top-[5.75rem] h-[calc(100dvh-5.75rem)] w-[224px]">
                {renderSidebarContent(false)}
              </div>
            </aside>

            {/* Mobile / Tablet slide-over drawer */}
            {sidebarOpen && (
              <div className="fixed inset-0 z-50 lg:hidden flex no-print">
                <div
                  className="fixed inset-0 bg-black/45 anim-backdrop-enter"
                  onClick={() => setSidebarOpen(false)}
                  aria-hidden="true"
                />
                <aside className="relative z-10 w-[272px] max-w-[82vw] h-full bg-[var(--brand)] shadow-2xl anim-drawer-enter">
                  {renderSidebarContent(true)}
                </aside>
              </div>
            )}

            {/* Right Main Column */}
            <div
              className={`flex-1 min-w-0 flex flex-col bg-white print-reset-height ${
                isFullViewportTool
                  ? 'md:h-[calc(100dvh-6rem)] lg:h-[calc(100dvh-5.75rem)] md:overflow-hidden'
                  : ''
              }`}
            >
              <div
                key={
                  route.view === 'admin_new' ||
                  (route.view === 'admin_edit' && route.id === inPlaceCreatedId)
                    ? `admin-editor-new-${newEditorNonce}`
                    : `admin-${route.view}-${'id' in route ? route.id || '' : ''}`
                }
                className={`flex-1 min-w-0 w-full overflow-x-clip bg-white print-reset-height anim-page-enter ${
                  isFullViewportTool
                    ? 'md:min-h-0 md:flex md:flex-col md:overflow-hidden'
                    : ''
                }`}
              >
                {route.view === 'admin_home' && (
                  <Suspense fallback={<AdminDashboardSkeleton />}>
                    <AdminPortalHome
                      token={adminToken}
                      authStatus={authStatus}
                      onNavigate={navigate}
                    />
                  </Suspense>
                )}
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
                {route.view === 'admin_tasks' && (
                  <Suspense fallback={<AdminDashboardSkeleton />}>
                    <WorkspaceTasksPage token={adminToken} currentUserId={authStatus?.userId} />
                  </Suspense>
                )}
                {route.view === 'admin_pages' && (
                  <Suspense fallback={<AdminDashboardSkeleton />}>
                    <WorkspacePagesPage
                      token={adminToken}
                      initialPageId={route.id ?? null}
                      onBackToWiki={route.fromWiki ? () => navigate('/admin/wiki') : undefined}
                    />
                  </Suspense>
                )}
                {route.view === 'admin_wiki' && (
                  <Suspense fallback={<AdminDashboardSkeleton />}>
                    <WorkspaceWikiPage
                      token={adminToken}
                      initialArticleId={route.id ?? null}
                      onEditInPages={(pageId) =>
                        navigate(`/admin/pages?id=${encodeURIComponent(pageId)}&from=wiki`)
                      }
                    />
                  </Suspense>
                )}
                {route.view === 'admin_hr' && (
                  <Suspense fallback={<AdminDashboardSkeleton />}>
                    <WorkspaceHrProfilesPage
                      token={adminToken}
                      currentUserId={authStatus?.userId}
                      initialProfileId={route.id ?? null}
                    />
                  </Suspense>
                )}
                {route.view === 'admin_pdfs' && (
                  <Suspense fallback={<AdminDashboardSkeleton />}>
                    <WorkspacePdfSharePage token={adminToken} />
                  </Suspense>
                )}
                {route.view === 'admin_invoices' && (
                  <Suspense fallback={<AdminDashboardSkeleton />}>
                    <WorkspaceInvoicesPage token={adminToken} />
                  </Suspense>
                )}
                {route.view === 'admin_files' && (
                  <Suspense fallback={<AdminDashboardSkeleton />}>
                    <WorkspaceFilesPage token={adminToken} onNavigate={navigate} />
                  </Suspense>
                )}
                {route.view === 'admin_results' && (
                  <Suspense fallback={<SurveyResultsSkeleton />}>
                    <SurveyResultsPage token={adminToken} surveyId={route.id} onNavigate={navigate} />
                  </Suspense>
                )}
              </div>
            </div>
          </div>
        ) : (
          <>
            <div className="flex-1 min-w-0 w-full overflow-x-clip">
              {route.view === 'permalink_required' && authStatus === null ? (
                <div className="min-h-[40vh]" aria-busy="true" />
              ) : (route.view === 'permalink_required' || route.view === 'not_found') && (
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

              {route.view === 'shared_view' && (
                <Suspense fallback={<AdminDashboardSkeleton />}>
                  <PublicSharedViewPage
                    key={`shared-${route.token}`}
                    shareToken={route.token}
                    onChromeVisibilityChange={handleSharedChromeChange}
                  />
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

            {appearance.footerText.trim() && !isAdminRoute && !(route.view === 'shared_view' && sharedChrome.hideFooter) && (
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
            initialSection={profileModalSection}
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
        <PrintDialogHost />
      </ContextMenuProvider>
    </MotionConfig>
  );
}
