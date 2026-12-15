import { GlobalWorkerOptions, getDocument, type PDFDocumentProxy, type RenderTask } from 'pdfjs-dist';
import pdfWorkerUrl from 'pdfjs-dist/build/pdf.worker.min.mjs?url';

let workerConfigured = false;

export function ensurePdfJsWorker(): void {
  if (workerConfigured) return;
  workerConfigured = true;
  if (typeof pdfWorkerUrl === 'string' && pdfWorkerUrl) {
    GlobalWorkerOptions.workerSrc = pdfWorkerUrl;
  } else {
    GlobalWorkerOptions.workerSrc = new URL(
      'pdfjs-dist/build/pdf.worker.min.mjs',
      import.meta.url
    ).toString();
  }
}

export async function loadPdfDocumentFromBytes(bytes: Uint8Array): Promise<PDFDocumentProxy> {
  ensurePdfJsWorker();
  // Pass a copy so pdf.js worker transfer doesn't detach caller's buffer if reused
  const copy = new Uint8Array(bytes);
  const loadingTask = getDocument({ data: copy });
  return await loadingTask.promise;
}

export async function destroyPdfDocument(doc: PDFDocumentProxy | null | undefined): Promise<void> {
  if (!doc) return;
  try {
    await doc.cleanup();
  } catch {
    // ignore cleanup error
  }
  const maybeDestroy = (doc as unknown as { destroy?: () => Promise<void> }).destroy;
  if (typeof maybeDestroy === 'function') {
    try {
      await maybeDestroy.call(doc);
    } catch {
      // ignore destroy error
    }
  }
}

export async function renderPdfPageToCanvas(params: {
  pdfDoc: PDFDocumentProxy;
  pageIndex: number; // 0-based
  canvas: HTMLCanvasElement;
  targetCssWidth: number;
  activeRenderTaskRef?: { current: RenderTask | null };
}): Promise<{ width: number; height: number } | null> {
  const { pdfDoc, pageIndex, canvas, targetCssWidth, activeRenderTaskRef } = params;
  if (pageIndex < 0 || pageIndex >= pdfDoc.numPages) return null;

  if (activeRenderTaskRef?.current) {
    try {
      activeRenderTaskRef.current.cancel();
    } catch {
      // ignore cancellation error
    }
    activeRenderTaskRef.current = null;
  }

  const page = await pdfDoc.getPage(pageIndex + 1);
  const baseViewport = page.getViewport({ scale: 1 });
  const cssScale = Math.max(0.25, targetCssWidth / Math.max(1, baseViewport.width));
  const cssViewport = page.getViewport({ scale: cssScale });
  const dpr = Math.min(window.devicePixelRatio || 1, 2.25);
  const renderViewport = page.getViewport({ scale: cssScale * dpr });

  canvas.width = Math.max(1, Math.round(renderViewport.width));
  canvas.height = Math.max(1, Math.round(renderViewport.height));
  canvas.style.width = `${Math.round(cssViewport.width)}px`;
  canvas.style.height = `${Math.round(cssViewport.height)}px`;

  const ctx = canvas.getContext('2d');
  if (!ctx) return null;
  ctx.clearRect(0, 0, canvas.width, canvas.height);

  const renderTask = page.render({
    canvasContext: ctx,
    canvas,
    viewport: renderViewport,
  });

  if (activeRenderTaskRef) {
    activeRenderTaskRef.current = renderTask;
  }

  try {
    await renderTask.promise;
  } catch (err) {
    const name = err instanceof Error ? err.name : '';
    if (name === 'RenderingCancelledException') return null;
    throw err;
  } finally {
    if (activeRenderTaskRef?.current === renderTask) {
      activeRenderTaskRef.current = null;
    }
  }

  return {
    width: Math.round(cssViewport.width),
    height: Math.round(cssViewport.height),
  };
}
