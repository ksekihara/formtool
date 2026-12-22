import { useEffect, useState } from 'react';

type Listener = (active: boolean) => void;

let activeCount = 0;
const listeners = new Set<Listener>();

function notify() {
  const isActive = activeCount > 0;
  for (const listener of listeners) {
    listener(isActive);
  }
}

export function beginGlobalLoading(): () => void {
  activeCount += 1;
  notify();
  let ended = false;
  return () => {
    if (ended) return;
    ended = true;
    activeCount = Math.max(0, activeCount - 1);
    notify();
  };
}

export function useReportLoading(active: boolean): void {
  useEffect(() => {
    if (!active) return;
    const end = beginGlobalLoading();
    return end;
  }, [active]);
}

export function TopLoadingTrigger(): null {
  useReportLoading(true);
  return null;
}

export function GlobalTopLoadingBar() {
  const [visible, setVisible] = useState(activeCount > 0);

  useEffect(() => {
    const onChange: Listener = (active) => {
      setVisible(active);
    };
    listeners.add(onChange);
    setVisible(activeCount > 0);
    return () => {
      listeners.delete(onChange);
    };
  }, []);

  if (!visible) return null;

  return (
    <div
      className="fixed top-0 left-0 right-0 z-[300] h-[3px] overflow-hidden bg-[var(--brand-tint)] pointer-events-none no-print"
      role="progressbar"
      aria-label="読み込み中"
    >
      <div className="top-bar-indeterminate-1 bg-[var(--brand)]" />
      <div className="top-bar-indeterminate-2 bg-[var(--brand)]" />
    </div>
  );
}
