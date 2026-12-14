export interface PdfViewerTab {
  id: string;
  title: string;
  filename: string;
  blobUrl: string;
  createdAt: number;
}

export interface PdfViewerState {
  open: boolean;
  tabs: PdfViewerTab[];
  activeTabId: string | null;
}

type PdfViewerListener = (state: PdfViewerState) => void;

const listeners = new Set<PdfViewerListener>();

let state: PdfViewerState = {
  open: false,
  tabs: [],
  activeTabId: null,
};

function emit() {
  for (const listener of listeners) {
    listener(state);
  }
}

export function subscribePdfViewer(listener: PdfViewerListener): () => void {
  listeners.add(listener);
  listener(state);
  return () => {
    listeners.delete(listener);
  };
}

export function openPdfInSiteViewer(params: {
  bytes: Uint8Array;
  filename: string;
  title?: string;
}): void {
  const copy = new Uint8Array(params.bytes.byteLength);
  copy.set(params.bytes);
  const blob = new Blob([copy.buffer], { type: 'application/pdf' });
  const blobUrl = URL.createObjectURL(blob);
  const tabTitle = (params.title || params.filename).trim();

  const existing = state.tabs.find((t) => t.filename === params.filename);
  if (existing) {
    URL.revokeObjectURL(existing.blobUrl);
    const updatedTab: PdfViewerTab = {
      ...existing,
      title: tabTitle,
      blobUrl,
      createdAt: Date.now(),
    };
    state = {
      open: true,
      tabs: state.tabs.map((t) => (t.id === existing.id ? updatedTab : t)),
      activeTabId: existing.id,
    };
    emit();
    return;
  }

  const newTab: PdfViewerTab = {
    id: `pdf_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 7)}`,
    title: tabTitle,
    filename: params.filename,
    blobUrl,
    createdAt: Date.now(),
  };

  state = {
    open: true,
    tabs: [...state.tabs, newTab],
    activeTabId: newTab.id,
  };
  emit();
}

export function selectPdfViewerTab(tabId: string): void {
  if (!state.tabs.some((t) => t.id === tabId)) return;
  state = {
    ...state,
    open: true,
    activeTabId: tabId,
  };
  emit();
}

export function closePdfViewerTab(tabId: string): void {
  const target = state.tabs.find((t) => t.id === tabId);
  if (target) {
    URL.revokeObjectURL(target.blobUrl);
  }
  const remaining = state.tabs.filter((t) => t.id !== tabId);
  const nextActive =
    state.activeTabId === tabId
      ? remaining[remaining.length - 1]?.id ?? null
      : state.activeTabId;

  state = {
    open: remaining.length > 0,
    tabs: remaining,
    activeTabId: nextActive,
  };
  emit();
}

export function closePdfViewer(): void {
  for (const tab of state.tabs) {
    URL.revokeObjectURL(tab.blobUrl);
  }
  state = {
    open: false,
    tabs: [],
    activeTabId: null,
  };
  emit();
}
