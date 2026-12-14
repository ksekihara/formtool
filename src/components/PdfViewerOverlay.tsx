import { useEffect, useRef, useState } from 'react';
import { AnimatePresence, motion } from 'motion/react';
import { Download, ExternalLink, FileText, Printer, X } from 'lucide-react';
import {
  closePdfViewer,
  closePdfViewerTab,
  type PdfViewerState,
  selectPdfViewerTab,
  subscribePdfViewer,
} from '../lib/pdfViewer';

const EASE_OUT_EXPO: [number, number, number, number] = [0.16, 1, 0.3, 1];

export function PdfViewerOverlay() {
  const [viewer, setViewer] = useState<PdfViewerState>({
    open: false,
    tabs: [],
    activeTabId: null,
  });
  const iframeRef = useRef<HTMLIFrameElement | null>(null);

  useEffect(() => {
    return subscribePdfViewer(setViewer);
  }, []);

  useEffect(() => {
    if (!viewer.open) return;
    const prevOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';

    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        closePdfViewer();
      }
    };
    window.addEventListener('keydown', onKeyDown);

    return () => {
      document.body.style.overflow = prevOverflow;
      window.removeEventListener('keydown', onKeyDown);
    };
  }, [viewer.open]);

  const activeTab =
    viewer.tabs.find((t) => t.id === viewer.activeTabId) ?? viewer.tabs[0] ?? null;

  const handlePrint = () => {
    try {
      iframeRef.current?.contentWindow?.focus();
      iframeRef.current?.contentWindow?.print();
    } catch {
      // Fallback: browser iframe print restrictions vary by viewer
    }
  };

  return (
    <AnimatePresence>
      {viewer.open && activeTab && (
        <motion.div
          key="in-site-pdf-viewer"
          initial={{ opacity: 0 }}
          animate={{ opacity: 1 }}
          exit={{ opacity: 0 }}
          transition={{ duration: 0.16, ease: EASE_OUT_EXPO }}
          className="fixed inset-0 z-50 bg-black/55 flex flex-col"
          role="dialog"
          aria-modal="true"
          aria-label={`PDF表示: ${activeTab.title}`}
        >
          <motion.div
            initial={{ opacity: 0, y: 12 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0, y: 10 }}
            transition={{ duration: 0.2, ease: EASE_OUT_EXPO }}
            className="flex-1 flex flex-col w-full h-full sm:p-4 md:p-6 min-h-0"
          >
            <div className="flex-1 flex flex-col bg-white sm:border sm:border-gray-300 sm:rounded-lg shadow-xl overflow-hidden min-h-0">
              {/* Top Viewer Header */}
              <div className="px-3 sm:px-5 py-2.5 bg-white border-b border-gray-200 flex flex-wrap items-center justify-between gap-2.5 shrink-0">
                <div className="flex items-center gap-2 min-w-0 flex-1">
                  <FileText className="w-5 h-5 text-[#005aa0] shrink-0" aria-hidden="true" />
                  <span className="text-sm sm:text-base font-bold text-black truncate">
                    {activeTab.title}
                  </span>
                </div>

                <div className="flex flex-wrap items-center gap-2 shrink-0">
                  <a
                    href={activeTab.blobUrl}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="min-h-[40px] px-3 inline-flex items-center justify-center gap-1.5 text-xs sm:text-sm font-bold text-[#005aa0] bg-[#f0f7ff] border border-[#cce3f8] rounded-md hover:bg-[#e1effd] whitespace-nowrap"
                  >
                    <ExternalLink className="w-4 h-4 shrink-0" aria-hidden="true" />
                    <span>別タブで開く</span>
                  </a>

                  <button
                    type="button"
                    onClick={handlePrint}
                    className="hidden sm:inline-flex min-h-[40px] px-3 items-center justify-center gap-1.5 text-xs sm:text-sm font-bold text-black bg-white border border-gray-300 rounded-md hover:bg-gray-50 cursor-pointer whitespace-nowrap"
                  >
                    <Printer className="w-4 h-4 shrink-0" aria-hidden="true" />
                    <span>印刷</span>
                  </button>

                  <a
                    href={activeTab.blobUrl}
                    download={activeTab.filename}
                    className="min-h-[40px] px-3 inline-flex items-center justify-center gap-1.5 text-xs sm:text-sm font-bold text-black bg-white border border-gray-300 rounded-md hover:bg-gray-50 whitespace-nowrap"
                  >
                    <Download className="w-4 h-4 shrink-0" aria-hidden="true" />
                    <span>保存</span>
                  </a>

                  <button
                    type="button"
                    onClick={closePdfViewer}
                    aria-label="PDF表示を閉じる"
                    className="min-h-[40px] px-3.5 inline-flex items-center justify-center gap-1.5 text-xs sm:text-sm font-bold text-white bg-[#005aa0] rounded-md hover:bg-[#004a80] cursor-pointer whitespace-nowrap"
                  >
                    <X className="w-4 h-4 shrink-0" aria-hidden="true" />
                    <span>閉じる</span>
                  </button>
                </div>
              </div>

              {/* In-site Tab Bar */}
              <div className="px-3 sm:px-4 pt-2 bg-slate-100 border-b border-gray-200 flex items-center gap-1.5 overflow-x-auto shrink-0">
                {viewer.tabs.map((tab) => {
                  const isActive = tab.id === activeTab.id;
                  return (
                    <div
                      key={tab.id}
                      className={`inline-flex items-center max-w-[240px] rounded-t-md border-x border-t text-xs sm:text-sm transition-colors shrink-0 ${
                        isActive
                          ? 'bg-white border-gray-300 text-black font-bold -mb-px pb-2 pt-2'
                          : 'bg-slate-200/75 border-transparent text-black font-medium hover:bg-slate-200 py-1.5'
                      }`}
                    >
                      <button
                        type="button"
                        onClick={() => selectPdfViewerTab(tab.id)}
                        className="pl-3 pr-1.5 py-0.5 truncate text-left cursor-pointer"
                        title={tab.title}
                      >
                        {tab.title}
                      </button>
                      <button
                        type="button"
                        onClick={() => closePdfViewerTab(tab.id)}
                        aria-label={`${tab.title} のタブを閉じる`}
                        className="mr-1.5 p-1 rounded hover:bg-slate-200 text-black cursor-pointer shrink-0"
                      >
                        <X className="w-3.5 h-3.5" aria-hidden="true" />
                      </button>
                    </div>
                  );
                })}
              </div>

              {/* Embedded PDF Viewport */}
              <div className="flex-1 min-h-0 bg-slate-200 relative">
                <iframe
                  ref={iframeRef}
                  key={activeTab.id}
                  src={`${activeTab.blobUrl}#view=FitH`}
                  title={activeTab.title}
                  className="w-full h-full border-0 bg-slate-200"
                />
              </div>
            </div>
          </motion.div>
        </motion.div>
      )}
    </AnimatePresence>
  );
}
