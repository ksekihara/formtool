import { useCallback, useEffect, useState } from 'react';

export type PaperSize = 'A4' | 'A5' | 'B5' | 'Letter';
export type PrintOrientation = 'portrait' | 'landscape';
export type PrintMargins = 'none' | 'narrow' | 'standard' | 'wide';
export type PrintColorMode = 'color' | 'mono';
export type PrintCopyLabel = 'none' | 'original' | 'copy' | 'draft';

export interface PrintSettings {
  paperSize: PaperSize;
  orientation: PrintOrientation;
  margins: PrintMargins;
  scale: 100 | 95 | 90 | 85 | 75;
  colorMode: PrintColorMode;
  showSeal: boolean;
  showNotes: boolean;
  showBankInfo: boolean;
  showTaxBreakdown: boolean;
  showHeaderFooter: boolean;
  showDateStamp: boolean;
  copiesLabel: PrintCopyLabel;
  headerNote: string;
  footerNote: string;
}

export const DEFAULT_PRINT_SETTINGS: PrintSettings = {
  paperSize: 'A4',
  orientation: 'portrait',
  margins: 'standard',
  scale: 100,
  colorMode: 'color',
  showSeal: true,
  showNotes: true,
  showBankInfo: true,
  showTaxBreakdown: true,
  showHeaderFooter: false,
  showDateStamp: false,
  copiesLabel: 'none',
  headerNote: '',
  footerNote: '',
};

export interface PortalSectionsState {
  summary: boolean;
  modules: boolean;
  upcoming: boolean;
  recent: boolean;
}

export interface UiPreferences {
  desktopSidebarCollapsed: boolean;
  sidebarGroups: {
    forms: boolean;
    settings: boolean;
  };
  portalViewMode: 'tile' | 'bar';
  portalSections: PortalSectionsState;
  dashboardModeFilter: 'all' | 'survey' | 'payment_only';
  dashboardStatusFilter: 'all' | 'published' | 'draft' | 'closed';
  dashboardShowSummary: boolean;
  invoicesViewMode: 'edit' | 'preview' | 'split';
  invoicesFilterType: 'all' | 'invoice' | 'receipt';
  invoicesScopeFilter: 'all' | 'mine' | 'shared';
  invoicesListOpen: boolean;
  pagesSidebarOpen: boolean;
  pagesOutlineOpen: boolean;
  pagesViewMode: 'edit' | 'preview';
  pagesExpandedIds: string[];
  wikiSidebarOpen: boolean;
  wikiViewMode: 'grid' | 'list';
  hrSidebarOpen: boolean;
  hrViewMode: 'grid' | 'list';
  tasksViewMode: 'list' | 'board';
  tasksSmartView: string;
  tasksPrioFilter: 'all' | 'high' | 'medium' | 'low';
  tasksSortKey: 'due' | 'priority' | 'updated' | 'title';
  filesLayoutMode: 'grid' | 'list';
  filesInspectorOpen: boolean;
  calendarViewMode: 'month' | 'week' | 'day' | 'list';
  printSettings: PrintSettings;
}

const STORAGE_KEY = 'kikuform_ui_prefs_v1';
const CHANGE_EVENT = 'kikuform:ui-prefs-changed';

export function getDefaultUiPreferences(): UiPreferences {
  const isWide = typeof window !== 'undefined' ? window.innerWidth >= 1280 : true;
  const isLg = typeof window !== 'undefined' ? window.innerWidth >= 1024 : true;
  return {
    desktopSidebarCollapsed:
      typeof window !== 'undefined'
        ? (() => {
            try {
              return window.localStorage.getItem('kikuform_admin_sidebar_collapsed') === '1';
            } catch {
              return false;
            }
          })()
        : false,
    sidebarGroups: {
      forms: false,
      settings: false,
    },
    portalViewMode: 'tile',
    portalSections: {
      summary: true,
      modules: true,
      upcoming: true,
      recent: true,
    },
    dashboardModeFilter: 'all',
    dashboardStatusFilter: 'all',
    dashboardShowSummary: true,
    invoicesViewMode: isWide ? 'split' : 'edit',
    invoicesFilterType: 'all',
    invoicesScopeFilter: 'all',
    invoicesListOpen: true,
    pagesSidebarOpen: isLg,
    pagesOutlineOpen: false,
    pagesViewMode: 'edit',
    pagesExpandedIds: [],
    wikiSidebarOpen: isLg,
    wikiViewMode: 'grid',
    hrSidebarOpen: isLg,
    hrViewMode: 'grid',
    tasksViewMode: 'list',
    tasksSmartView: 'active',
    tasksPrioFilter: 'all',
    tasksSortKey: 'due',
    filesLayoutMode: 'list',
    filesInspectorOpen: isWide,
    calendarViewMode: 'month',
    printSettings: { ...DEFAULT_PRINT_SETTINGS },
  };
}

let memoryCache: UiPreferences | null = null;

function mergePrefs(base: UiPreferences, raw: unknown): UiPreferences {
  if (!raw || typeof raw !== 'object') return base;
  const obj = raw as Partial<UiPreferences>;
  return {
    ...base,
    ...obj,
    sidebarGroups: {
      ...base.sidebarGroups,
      ...(obj.sidebarGroups && typeof obj.sidebarGroups === 'object' ? obj.sidebarGroups : {}),
    },
    portalSections: {
      ...base.portalSections,
      ...(obj.portalSections && typeof obj.portalSections === 'object' ? obj.portalSections : {}),
    },
    pagesExpandedIds: Array.isArray(obj.pagesExpandedIds)
      ? obj.pagesExpandedIds.filter((v): v is string => typeof v === 'string').slice(0, 500)
      : base.pagesExpandedIds,
    printSettings: {
      ...base.printSettings,
      ...(obj.printSettings && typeof obj.printSettings === 'object' ? obj.printSettings : {}),
    },
  };
}

export function readUiPreferences(): UiPreferences {
  if (memoryCache) return memoryCache;
  const defaults = getDefaultUiPreferences();
  if (typeof window === 'undefined') {
    memoryCache = defaults;
    return defaults;
  }
  try {
    const raw = window.localStorage.getItem(STORAGE_KEY);
    if (!raw) {
      memoryCache = defaults;
      return defaults;
    }
    const parsed = JSON.parse(raw);
    memoryCache = mergePrefs(defaults, parsed);
    return memoryCache;
  } catch {
    memoryCache = defaults;
    return defaults;
  }
}

export function updateUiPreferences(
  updater: (prev: UiPreferences) => Partial<UiPreferences> | UiPreferences
): UiPreferences {
  const prev = readUiPreferences();
  const patch = updater(prev);
  const next: UiPreferences = mergePrefs(prev, patch);
  memoryCache = next;
  if (typeof window !== 'undefined') {
    try {
      window.localStorage.setItem(STORAGE_KEY, JSON.stringify(next));
      window.localStorage.setItem(
        'kikuform_admin_sidebar_collapsed',
        next.desktopSidebarCollapsed ? '1' : '0'
      );
    } catch {
      // ignore storage quota errors
    }
    window.dispatchEvent(new CustomEvent(CHANGE_EVENT, { detail: next }));
  }
  return next;
}

export function resetUiPreferences(): UiPreferences {
  const defaults = getDefaultUiPreferences();
  defaults.desktopSidebarCollapsed = false;
  memoryCache = defaults;
  if (typeof window !== 'undefined') {
    try {
      window.localStorage.removeItem(STORAGE_KEY);
      window.localStorage.setItem('kikuform_admin_sidebar_collapsed', '0');
    } catch {
      // ignore storage errors
    }
    window.dispatchEvent(new CustomEvent(CHANGE_EVENT, { detail: defaults }));
  }
  return defaults;
}

export function useUiPreferences(): [
  UiPreferences,
  (updater: (prev: UiPreferences) => Partial<UiPreferences> | UiPreferences) => void,
] {
  const [prefs, setPrefs] = useState<UiPreferences>(() => readUiPreferences());

  useEffect(() => {
    const handleChange = (e: Event) => {
      const custom = e as CustomEvent<UiPreferences>;
      if (custom.detail) {
        setPrefs(custom.detail);
      } else {
        setPrefs(readUiPreferences());
      }
    };
    const handleStorage = (e: StorageEvent) => {
      if (e.key === STORAGE_KEY) {
        memoryCache = null;
        setPrefs(readUiPreferences());
      }
    };
    window.addEventListener(CHANGE_EVENT, handleChange);
    window.addEventListener('storage', handleStorage);
    return () => {
      window.removeEventListener(CHANGE_EVENT, handleChange);
      window.removeEventListener('storage', handleStorage);
    };
  }, []);

  const update = useCallback(
    (updater: (prev: UiPreferences) => Partial<UiPreferences> | UiPreferences) => {
      updateUiPreferences(updater);
    },
    []
  );

  return [prefs, update];
}
