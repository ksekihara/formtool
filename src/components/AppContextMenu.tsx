import React, {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
} from 'react';
import {
  ArrowLeft,
  CheckSquare,
  Copy,
  FileText,
  HardDrive,
  Home,
  LayoutGrid,
  Mail,
  NotebookPen,
  PanelLeft,
  Printer,
  ReceiptText,
  RefreshCw,
  Settings,
  CalendarDays,
} from 'lucide-react';

export interface ContextMenuItem {
  id?: string;
  label?: string;
  icon?: React.ComponentType<{ className?: string }>;
  shortcut?: string;
  danger?: boolean;
  disabled?: boolean;
  divider?: boolean;
  header?: boolean;
  checked?: boolean;
  onClick?: () => void;
}

interface ActiveMenuState {
  x: number;
  y: number;
  title?: string;
  items: ContextMenuItem[];
}

interface ContextMenuContextValue {
  openMenu: (
    event: React.MouseEvent | MouseEvent,
    items: ContextMenuItem[],
    title?: string
  ) => void;
  closeMenu: () => void;
}

const ContextMenuContext = createContext<ContextMenuContextValue | null>(null);

export function useContextMenu() {
  const ctx = useContext(ContextMenuContext);
  if (!ctx) {
    return {
      openMenu: () => undefined,
      closeMenu: () => undefined,
    };
  }
  return ctx;
}

interface ContextMenuProviderProps {
  children: React.ReactNode;
  isAdminAuthenticated?: boolean;
  desktopSidebarCollapsed?: boolean;
  onToggleDesktopSidebar?: () => void;
  onNavigate?: (path: string) => void;
  onOpenPrint?: () => void;
}

export function ContextMenuProvider({
  children,
  isAdminAuthenticated = false,
  desktopSidebarCollapsed = false,
  onToggleDesktopSidebar,
  onNavigate,
  onOpenPrint,
}: ContextMenuProviderProps) {
  const [menu, setMenu] = useState<ActiveMenuState | null>(null);
  const [pos, setPos] = useState<{ left: number; top: number }>({ left: 0, top: 0 });
  const [activeIndex, setActiveIndex] = useState<number>(-1);
  const menuRef = useRef<HTMLDivElement | null>(null);

  const closeMenu = useCallback(() => {
    setMenu(null);
    setActiveIndex(-1);
  }, []);

  const openMenu = useCallback(
    (
      event: React.MouseEvent | MouseEvent,
      items: ContextMenuItem[],
      title?: string
    ) => {
      event.preventDefault();
      event.stopPropagation();
      const filtered = items.filter(Boolean);
      if (filtered.length === 0) return;
      setMenu({
        x: event.clientX,
        y: event.clientY,
        title,
        items: filtered,
      });
      setPos({ left: event.clientX, top: event.clientY });
      setActiveIndex(-1);
    },
    []
  );

  useLayoutEffect(() => {
    if (!menu || !menuRef.current) return;
    const rect = menuRef.current.getBoundingClientRect();
    const pad = 8;
    const vw = window.innerWidth;
    const vh = window.innerHeight;
    let left = menu.x;
    let top = menu.y;
    if (left + rect.width + pad > vw) {
      left = Math.max(pad, vw - rect.width - pad);
    }
    if (top + rect.height + pad > vh) {
      top = Math.max(pad, vh - rect.height - pad);
    }
    setPos({ left, top });
  }, [menu]);

  // Global fallback context menu for blank areas and general navigation
  useEffect(() => {
    const handleGlobalContextMenu = (e: MouseEvent) => {
      if (e.defaultPrevented) return;
      const target = e.target as HTMLElement | null;
      if (target) {
        const tag = target.tagName.toLowerCase();
        // Keep native browser menu on editable fields so copy/paste/spellcheck work smoothly
        if (
          tag === 'input' ||
          tag === 'textarea' ||
          tag === 'select' ||
          target.isContentEditable
        ) {
          return;
        }
      }

      if (!isAdminAuthenticated) return;

      const selectedText = window.getSelection?.()?.toString().trim() || '';
      const items: ContextMenuItem[] = [];

      if (selectedText) {
        items.push({
          label: '選択テキストをコピー',
          icon: Copy,
          shortcut: 'Ctrl+C',
          onClick: () => {
            void navigator.clipboard?.writeText(selectedText).catch(() => undefined);
          },
        });
        items.push({ divider: true });
      }

      if (onOpenPrint) {
        items.push({
          label: '印刷メニューを開く…',
          icon: Printer,
          shortcut: 'Ctrl+P',
          onClick: onOpenPrint,
        });
      }

      if (onToggleDesktopSidebar) {
        items.push({
          label: desktopSidebarCollapsed ? '左メニューを表示' : '左メニューを折りたたむ',
          icon: PanelLeft,
          onClick: onToggleDesktopSidebar,
        });
      }

      items.push({
        label: '前の画面へ戻る',
        icon: ArrowLeft,
        onClick: () => window.history.back(),
      });
      items.push({
        label: 'ページを再読み込み',
        icon: RefreshCw,
        onClick: () => window.location.reload(),
      });

      if (onNavigate) {
        items.push({ divider: true });
        items.push({ header: true, label: 'クイック移動' });
        items.push({ label: '総合メニュー', icon: Home, onClick: () => onNavigate('/admin') });
        items.push({ label: 'メール', icon: Mail, onClick: () => onNavigate('/admin/mail') });
        items.push({
          label: 'カレンダー',
          icon: CalendarDays,
          onClick: () => onNavigate('/admin/calendar'),
        });
        items.push({
          label: 'タスク管理',
          icon: CheckSquare,
          onClick: () => onNavigate('/admin/tasks'),
        });
        items.push({ label: 'ページ', icon: NotebookPen, onClick: () => onNavigate('/admin/pages') });
        items.push({
          label: '請求書・領収書',
          icon: ReceiptText,
          onClick: () => onNavigate('/admin/invoices'),
        });
        items.push({ label: 'PDF共有', icon: FileText, onClick: () => onNavigate('/admin/pdfs') });
        items.push({
          label: 'ファイル管理・共有',
          icon: HardDrive,
          onClick: () => onNavigate('/admin/files'),
        });
        items.push({
          label: 'アンケート・決済',
          icon: LayoutGrid,
          onClick: () => onNavigate('/admin/forms'),
        });
        items.push({
          label: 'システム設定',
          icon: Settings,
          onClick: () => onNavigate('/admin/settings'),
        });
      }

      openMenu(e, items);
    };

    window.addEventListener('contextmenu', handleGlobalContextMenu);
    return () => window.removeEventListener('contextmenu', handleGlobalContextMenu);
  }, [
    isAdminAuthenticated,
    desktopSidebarCollapsed,
    onToggleDesktopSidebar,
    onNavigate,
    onOpenPrint,
    openMenu,
  ]);

  useEffect(() => {
    if (!menu) return;
    const onPointerDown = (e: PointerEvent) => {
      if (menuRef.current && !menuRef.current.contains(e.target as Node)) {
        closeMenu();
      }
    };
    const onScroll = () => closeMenu();
    const onResize = () => closeMenu();
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        closeMenu();
        return;
      }
      const actionable = menu.items
        .map((it, idx) => ({ it, idx }))
        .filter(({ it }) => !it.divider && !it.header && !it.disabled);
      if (actionable.length === 0) return;
      if (e.key === 'ArrowDown') {
        e.preventDefault();
        const curPos = actionable.findIndex((a) => a.idx === activeIndex);
        const nextPos = curPos < 0 ? 0 : (curPos + 1) % actionable.length;
        setActiveIndex(actionable[nextPos].idx);
      } else if (e.key === 'ArrowUp') {
        e.preventDefault();
        const curPos = actionable.findIndex((a) => a.idx === activeIndex);
        const nextPos = curPos <= 0 ? actionable.length - 1 : curPos - 1;
        setActiveIndex(actionable[nextPos].idx);
      } else if (e.key === 'Enter' && activeIndex >= 0) {
        const target = menu.items[activeIndex];
        if (target && !target.disabled && target.onClick) {
          e.preventDefault();
          closeMenu();
          target.onClick();
        }
      }
    };

    window.addEventListener('pointerdown', onPointerDown);
    window.addEventListener('scroll', onScroll, true);
    window.addEventListener('resize', onResize);
    window.addEventListener('keydown', onKeyDown);
    return () => {
      window.removeEventListener('pointerdown', onPointerDown);
      window.removeEventListener('scroll', onScroll, true);
      window.removeEventListener('resize', onResize);
      window.removeEventListener('keydown', onKeyDown);
    };
  }, [menu, activeIndex, closeMenu]);

  return (
    <ContextMenuContext.Provider value={{ openMenu, closeMenu }}>
      {children}
      {menu && (
        <div
          ref={menuRef}
          role="menu"
          style={{ left: `${pos.left}px`, top: `${pos.top}px` }}
          className="fixed z-[120] min-w-[216px] max-w-[300px] max-h-[82vh] overflow-y-auto bg-white border border-[#9FB0A8] rounded-[4px] shadow-[0_12px_32px_rgba(0,0,0,0.18)] py-1 text-[#111111] select-none no-print"
        >
          {menu.title && (
            <div className="px-3 py-1.5 text-[11px] font-bold text-[#555555] border-b border-[#E6ECE9] truncate">
              {menu.title}
            </div>
          )}
          {menu.items.map((item, idx) => {
            if (item.divider) {
              return (
                <div
                  key={item.id || `div-${idx}`}
                  role="separator"
                  className="my-1 border-t border-[#E6ECE9]"
                />
              );
            }
            if (item.header) {
              return (
                <div
                  key={item.id || `hdr-${idx}`}
                  className="px-3 pt-1.5 pb-0.5 text-[10.5px] font-bold text-[#666666] tracking-wide"
                >
                  {item.label}
                </div>
              );
            }
            const Icon = item.icon;
            const isHighlighted = activeIndex === idx;
            return (
              <button
                key={item.id || `item-${idx}`}
                type="button"
                role="menuitem"
                disabled={item.disabled}
                onMouseEnter={() => setActiveIndex(idx)}
                onClick={() => {
                  if (item.disabled) return;
                  closeMenu();
                  item.onClick?.();
                }}
                className={`w-full px-3 py-1.5 text-left text-[12.5px] flex items-center justify-between gap-3 transition-colors cursor-pointer disabled:opacity-40 disabled:cursor-not-allowed ${
                  item.danger
                    ? isHighlighted
                      ? 'bg-[#FDF2F2] text-[#B82020]'
                      : 'text-[#C83232] hover:bg-[#FDF2F2]'
                    : isHighlighted
                      ? 'bg-[var(--brand-tint)] text-[var(--brand)] font-semibold'
                      : 'text-[#222222] hover:bg-[var(--brand-tint-soft)]'
                }`}
              >
                <span className="flex items-center gap-2 min-w-0">
                  {Icon ? (
                    <Icon className="w-3.5 h-3.5 shrink-0 opacity-80" />
                  ) : (
                    <span className="w-3.5 shrink-0 text-[11px] font-bold text-[var(--brand)] text-center">
                      {item.checked ? '✓' : ''}
                    </span>
                  )}
                  <span className="truncate">{item.label}</span>
                </span>
                {item.shortcut && (
                  <span className="text-[10.5px] text-[#777777] font-mono shrink-0">
                    {item.shortcut}
                  </span>
                )}
              </button>
            );
          })}
        </div>
      )}
    </ContextMenuContext.Provider>
  );
}
