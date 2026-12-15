import type {
  Question,
  ReceiptIssuerInfo,
  ResponsePaymentSummary,
  SignatureAnswerValue,
  SurveyAnalyticsPayload,
  SurveyReferenceFile,
  SurveyResponseRecord,
} from '../types/survey.js';
import { formatAnswerDisplay, formatCurrencyAmount, toCanonicalType } from './surveyUtils.js';
import {
  A4_HEIGHT,
  A4_WIDTH,
  buildReceiptPdfBytes,
  COLOR_BAR_FILL,
  COLOR_BAR_TRACK,
  COLOR_BLACK,
  COLOR_BORDER,
  COLOR_DARK,
  COLOR_HAIRLINE,
  COLOR_MUTED,
  COLOR_TINT,
  COLOR_WHITE,
  CONTENT_W,
  createMonochromePdfDoc,
  drawLineTop,
  drawRectTop,
  drawTextTop,
  drawVectorQrCodeTop,
  embedSealImageInPdf,
  fitFontSizeToWidth,
  FOOTER_H,
  formatDateTimeJa,
  MARGIN_X,
  MAX_TOP_Y,
  measureTextWidth,
  MonochromeVectorComposer,
  type PdfFontBuffers,
  wrapTextLines,
} from './pdfCore.js';

let cachedBrowserFonts: Promise<PdfFontBuffers> | null = null;

async function fetchFontBytes(url: string): Promise<Uint8Array> {
  const res = await fetch(url);
  if (!res.ok) {
    throw new Error(`PDF用フォントの読み込みに失敗しました (${res.status})`);
  }
  const buf = await res.arrayBuffer();
  return new Uint8Array(buf);
}

async function loadBrowserFontBuffers(): Promise<PdfFontBuffers> {
  if (!cachedBrowserFonts) {
    cachedBrowserFonts = fetchFontBytes('/fonts/BIZUDPGothic-Regular.ttf')
      .then((regular) => ({ regular }))
      .catch((err) => {
        cachedBrowserFonts = null;
        throw err;
      });
  }
  return cachedBrowserFonts;
}

export function preloadPdfFonts(): void {
  void loadBrowserFontBuffers().catch(() => undefined);
}

export function createPdfBlobUrl(bytes: Uint8Array): string {
  const copy = new Uint8Array(bytes.byteLength);
  copy.set(bytes);
  const blob = new Blob([copy.buffer], { type: 'application/pdf' });
  return URL.createObjectURL(blob);
}

function presentPdf(
  bytes: Uint8Array,
  filename: string,
  _title: string,
  mode: 'new_tab' | 'download' = 'new_tab'
): void {
  const url = createPdfBlobUrl(bytes);
  const a = document.createElement('a');
  a.href = url;
  if (mode === 'download') {
    a.download = filename;
  } else {
    a.target = '_blank';
    a.rel = 'noopener noreferrer';
  }
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), mode === 'download' ? 10_000 : 15 * 60 * 1000);
}

function dataUrlToUint8Array(dataUrl: string): Uint8Array | null {
  if (!dataUrl || !dataUrl.startsWith('data:image/png;base64,')) return null;
  try {
    const b64 = dataUrl.slice('data:image/png;base64,'.length);
    const bin = atob(b64);
    const bytes = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) {
      bytes[i] = bin.charCodeAt(i);
    }
    return bytes;
  } catch {
    return null;
  }
}

export async function generateAnalyticsSummaryPdfBytes(
  payload: SurveyAnalyticsPayload,
  fontBuffers: PdfFontBuffers
): Promise<Uint8Array> {
  const { survey, totalResponses, lastSubmittedAt, questions, paymentStats } = payload;
  const { doc, fonts } = await createMonochromePdfDoc(fontBuffers);
  doc.setTitle(`集計結果レポート — ${survey.title}`);
  doc.setSubject(survey.id);
  doc.setKeywords([`kikuform-qr:${survey.id}`, 'kikuform-type:report']);
  const composer = new MonochromeVectorComposer(
    doc,
    fonts,
    `集計結果レポート — ${survey.title}`
  );

  // Header block (monochrome + QR code for survey ID)
  const qrSize = 54;
  const qrX = A4_WIDTH - MARGIN_X - qrSize;
  const textMaxW = CONTENT_W - qrSize - 18;
  const titleLines = wrapTextLines(
    survey.title || 'アンケート集計結果',
    textMaxW,
    fonts.regular,
    16,
    fonts.regularChars
  );
  const descLines = survey.description
    ? wrapTextLines(survey.description, textMaxW, fonts.regular, 9, fonts.regularChars).slice(0, 2)
    : [];

  drawTextTop(composer.page, '関原賢樹　統計システム  ｜  集計結果レポート', MARGIN_X, 46, {
    font: fonts.regular,
    size: 8.5,
    color: COLOR_MUTED,
    chars: fonts.regularChars,
  });

  drawVectorQrCodeTop(composer.page, survey.id, qrX, 40, qrSize, '管理番号QR', {
    font: fonts.regular,
    chars: fonts.regularChars,
  });

  let y = 66;
  for (const line of titleLines) {
    drawTextTop(composer.page, line, MARGIN_X, y, {
      font: fonts.regular,
      size: 16,
      color: COLOR_BLACK,
      chars: fonts.regularChars,
      bold: true,
    });
    y += 21;
  }
  for (const dl of descLines) {
    drawTextTop(composer.page, dl, MARGIN_X, y + 2, {
      font: fonts.regular,
      size: 9,
      color: COLOR_MUTED,
      chars: fonts.regularChars,
    });
    y += 13;
  }

  const headerBottomY = Math.max(y + 10, 40 + qrSize + 18);
  drawLineTop(composer.page, MARGIN_X, headerBottomY, A4_WIDTH - MARGIN_X, headerBottomY, 0.8, COLOR_BLACK);
  composer.cursorY = headerBottomY + 14;

  // KPI strip (simple monochrome bordered cells)
  const hasRevenue = Boolean(paymentStats && paymentStats.paidCount > 0);
  const revenueText =
    hasRevenue && paymentStats
      ? Object.entries(paymentStats.totalPaidByCurrency)
          .filter(([, v]) => typeof v === 'number' && v > 0)
          .map(([cur, v]) => formatCurrencyAmount(v as number, cur === 'usd' ? 'usd' : 'jpy'))
          .join(' / ') || '¥0'
      : '';

  const kpis = [
    { label: '総回答数', value: `${totalResponses} 件` },
    { label: '設問数', value: `${survey.questions.length} 問` },
    { label: '最終回答日時', value: formatDateTimeJa(lastSubmittedAt) },
    ...(hasRevenue ? [{ label: `決済完了 (${paymentStats?.paidCount ?? 0}件)`, value: revenueText }] : []),
  ];

  const kpiH = 44;
  composer.ensureSpace(kpiH + 14);
  const colW = CONTENT_W / kpis.length;
  drawRectTop(composer.page, MARGIN_X, composer.cursorY, CONTENT_W, kpiH, {
    color: COLOR_TINT,
    borderColor: COLOR_BORDER,
    borderWidth: 0.6,
  });
  kpis.forEach((kpi, idx) => {
    const cx = MARGIN_X + idx * colW;
    if (idx > 0) {
      drawLineTop(composer.page, cx, composer.cursorY, cx, composer.cursorY + kpiH, 0.5, COLOR_BORDER);
    }
    const labelSize = fitFontSizeToWidth(
      kpi.label,
      8,
      colW - 16,
      fonts.regular,
      fonts.regularChars,
      6.5
    );
    drawTextTop(composer.page, kpi.label, cx + 10, composer.cursorY + 15, {
      font: fonts.regular,
      size: labelSize,
      color: COLOR_MUTED,
      chars: fonts.regularChars,
      bold: true,
    });
    const valSize = fitFontSizeToWidth(
      kpi.value,
      idx === 2 ? 10 : 12.5,
      colW - 18,
      fonts.regular,
      fonts.regularChars,
      7.5
    );
    drawTextTop(composer.page, kpi.value, cx + 10, composer.cursorY + 34, {
      font: fonts.regular,
      size: valSize,
      color: COLOR_BLACK,
      chars: fonts.regularChars,
      bold: true,
    });
  });
  composer.cursorY += kpiH + 18;

  // Per-question monochrome blocks
  questions.forEach((qa, qIndex) => {
    const labelLines = wrapTextLines(
      `${qIndex + 1}. ${qa.label}`,
      CONTENT_W - 85,
      fonts.regular,
      10.5,
      fonts.regularChars
    );
    const countLabel = `回答: ${qa.answeredCount} 件`;
    const countW = measureTextWidth(countLabel, fonts.regular, 8.5, fonts.regularChars);

    if (qa.choiceCounts) {
      const rows = qa.choiceCounts;
      const blockH = 22 + labelLines.length * 14 + rows.length * 20 + 10;
      composer.ensureSpace(Math.min(blockH, 320));
      const p = composer.page;
      const startY = composer.cursorY;

      drawLineTop(p, MARGIN_X, startY, A4_WIDTH - MARGIN_X, startY, 0.7, COLOR_BLACK);
      let cy = startY + 16;
      drawTextTop(p, countLabel, A4_WIDTH - MARGIN_X - countW, cy, {
        font: fonts.regular,
        size: 8.5,
        color: COLOR_MUTED,
        chars: fonts.regularChars,
      });
      for (const l of labelLines) {
        drawTextTop(p, l, MARGIN_X, cy, {
          font: fonts.regular,
          size: 10.5,
          color: COLOR_BLACK,
          chars: fonts.regularChars,
          bold: true,
        });
        cy += 14;
      }
      cy += 4;

      const labelColW = 148;
      const barX = MARGIN_X + labelColW + 8;
      const barMaxW = CONTENT_W - labelColW - 96;
      for (const choice of rows) {
        if (cy + 22 > MAX_TOP_Y) {
          composer.addPage();
          cy = composer.cursorY;
        }
        const curPage = composer.page;
        const optText =
          wrapTextLines(choice.label, labelColW, fonts.regular, 9, fonts.regularChars)[0] || '';
        drawTextTop(curPage, optText, MARGIN_X + 4, cy + 11, {
          font: fonts.regular,
          size: 9,
          color: COLOR_DARK,
          chars: fonts.regularChars,
        });

        drawRectTop(curPage, barX, cy + 3, barMaxW, 8, {
          color: COLOR_BAR_TRACK,
          borderColor: COLOR_HAIRLINE,
          borderWidth: 0.4,
        });
        const barW = Math.max(0, Math.min(barMaxW, (choice.percentage / 100) * barMaxW));
        if (barW > 0) {
          drawRectTop(curPage, barX, cy + 3, Math.max(2, barW), 8, {
            color: COLOR_BAR_FILL,
          });
        }

        const statText = `${choice.count} (${choice.percentage.toFixed(1)}%)`;
        drawTextTop(curPage, statText, barX + barMaxW + 10, cy + 11, {
          font: fonts.regular,
          size: 8.5,
          color: COLOR_BLACK,
          chars: fonts.regularChars,
        });
        cy += 20;
      }
      composer.cursorY = cy + 10;
      return;
    }

    if (qa.ratingDistribution) {
      const rows = qa.ratingDistribution;
      const blockH = 42 + labelLines.length * 14 + rows.length * 18 + 10;
      composer.ensureSpace(Math.min(blockH, 320));
      const p = composer.page;
      const startY = composer.cursorY;

      drawLineTop(p, MARGIN_X, startY, A4_WIDTH - MARGIN_X, startY, 0.7, COLOR_BLACK);
      let cy = startY + 16;
      for (const l of labelLines) {
        drawTextTop(p, l, MARGIN_X, cy, {
          font: fonts.regular,
          size: 10.5,
          color: COLOR_BLACK,
          chars: fonts.regularChars,
          bold: true,
        });
        cy += 14;
      }
      const avgText =
        qa.ratingAverage !== null && qa.ratingAverage !== undefined
          ? qa.ratingAverage.toFixed(2)
          : '—';
      drawTextTop(
        p,
        `平均: ${avgText}   ｜   中央値: ${qa.ratingMedian ?? '—'}   ｜   回答: ${qa.answeredCount} 件`,
        MARGIN_X + 4,
        cy + 4,
        {
          font: fonts.regular,
          size: 9,
          color: COLOR_DARK,
          chars: fonts.regularChars,
          bold: true,
        }
      );
      cy += 18;

      const barX = MARGIN_X + 38;
      const barMaxW = CONTENT_W - 130;
      for (const item of rows) {
        if (cy + 20 > MAX_TOP_Y) {
          composer.addPage();
          cy = composer.cursorY;
        }
        const curPage = composer.page;
        drawTextTop(curPage, `${item.value}`, MARGIN_X + 8, cy + 10, {
          font: fonts.regular,
          size: 9,
          color: COLOR_BLACK,
          chars: fonts.regularChars,
          bold: true,
        });
        drawRectTop(curPage, barX, cy + 3, barMaxW, 8, {
          color: COLOR_BAR_TRACK,
          borderColor: COLOR_HAIRLINE,
          borderWidth: 0.4,
        });
        const barW = Math.max(0, Math.min(barMaxW, (item.percentage / 100) * barMaxW));
        if (barW > 0) {
          drawRectTop(curPage, barX, cy + 3, Math.max(2, barW), 8, {
            color: COLOR_BAR_FILL,
          });
        }
        drawTextTop(
          curPage,
          `${item.count}件 (${item.percentage.toFixed(1)}%)`,
          barX + barMaxW + 10,
          cy + 10,
          {
            font: fonts.regular,
            size: 8.5,
            color: COLOR_BLACK,
            chars: fonts.regularChars,
          }
        );
        cy += 18;
      }
      composer.cursorY = cy + 10;
      return;
    }

    if (qa.gridStats) {
      const blockH = 26 + labelLines.length * 14 + qa.gridStats.length * 28;
      composer.ensureSpace(Math.min(blockH, 320));
      const p = composer.page;
      const startY = composer.cursorY;

      drawLineTop(p, MARGIN_X, startY, A4_WIDTH - MARGIN_X, startY, 0.7, COLOR_BLACK);
      let cy = startY + 16;
      drawTextTop(p, countLabel, A4_WIDTH - MARGIN_X - countW, cy, {
        font: fonts.regular,
        size: 8.5,
        color: COLOR_MUTED,
        chars: fonts.regularChars,
      });
      for (const l of labelLines) {
        drawTextTop(p, l, MARGIN_X, cy, {
          font: fonts.regular,
          size: 10.5,
          color: COLOR_BLACK,
          chars: fonts.regularChars,
          bold: true,
        });
        cy += 14;
      }
      cy += 4;
      for (const r of qa.gridStats) {
        const cells = r.cells
          .map((c) => `${c.columnLabel}: ${c.count}件(${c.percentage.toFixed(0)}%)`)
          .join(' / ');
        const wrappedCells = wrapTextLines(cells, CONTENT_W - 14, fonts.regular, 8.5, fonts.regularChars).slice(0, 2);
        const rowNeeded = 16 + wrappedCells.length * 12 + 4;
        if (cy + rowNeeded > MAX_TOP_Y) {
          composer.addPage();
          cy = composer.cursorY;
        }
        const curPage = composer.page;
        drawTextTop(curPage, r.rowLabel, MARGIN_X + 4, cy + 9, {
          font: fonts.regular,
          size: 9,
          color: COLOR_BLACK,
          chars: fonts.regularChars,
          bold: true,
        });
        cy += 21;
        for (const cl of wrappedCells) {
          drawTextTop(curPage, cl, MARGIN_X + 10, cy, {
            font: fonts.regular,
            size: 8.5,
            color: COLOR_MUTED,
            chars: fonts.regularChars,
          });
          cy += 12;
        }
        cy += 3;
      }
      composer.cursorY = cy + 8;
      return;
    }

    // Text / File / Signature answers
    const items = (qa.textAnswers ?? []).slice(0, 8).map((t) => t.value);
    const fileItems = (qa.fileAnswers ?? [])
      .slice(0, 8)
      .map((f) => f.files.map((item) => item.name).join(', '));
    const sigItems = (qa.signatureAnswers ?? []).slice(0, 8).map((s) => {
      const modeLabel = s.signature.mode === 'type' ? `文字署名: ${s.signature.typedText || ''}` : '手書き署名';
      return `${modeLabel}（${formatDateTimeJa(s.signature.signedAt || s.submittedAt)}）`;
    });
    const displaySamples = items.length > 0 ? items : fileItems.length > 0 ? fileItems : sigItems;
    const sampleLines: string[] = [];
    for (const s of displaySamples) {
      const wrapped = wrapTextLines(`・${s}`, CONTENT_W - 14, fonts.regular, 8.8, fonts.regularChars);
      sampleLines.push(...wrapped.slice(0, 2));
    }
    if (sampleLines.length === 0) {
      sampleLines.push('（回答データはありません）');
    }

    const blockH = 26 + labelLines.length * 14 + sampleLines.length * 13 + 10;
    composer.ensureSpace(Math.min(blockH, 320));
    const p = composer.page;
    const startY = composer.cursorY;

    drawLineTop(p, MARGIN_X, startY, A4_WIDTH - MARGIN_X, startY, 0.7, COLOR_BLACK);
    let cy = startY + 16;
    drawTextTop(p, countLabel, A4_WIDTH - MARGIN_X - countW, cy, {
      font: fonts.regular,
      size: 8.5,
      color: COLOR_MUTED,
      chars: fonts.regularChars,
    });
    for (const l of labelLines) {
      drawTextTop(p, l, MARGIN_X, cy, {
        font: fonts.regular,
        size: 10.5,
        color: COLOR_BLACK,
        chars: fonts.regularChars,
        bold: true,
      });
      cy += 14;
    }
    cy += 4;
    for (const sl of sampleLines) {
      if (cy + 14 > MAX_TOP_Y) {
        composer.addPage();
        cy = composer.cursorY;
      }
      drawTextTop(composer.page, sl, MARGIN_X + 6, cy + 6, {
        font: fonts.regular,
        size: 8.8,
        color: COLOR_DARK,
        chars: fonts.regularChars,
      });
      cy += 13;
    }
    composer.cursorY = cy + 10;
  });

  return composer.finalizeBytes();
}

function safeFileSlug(slug: string, fallback = 'survey'): string {
  const cleaned = (slug || fallback).replace(/[^a-zA-Z0-9-_]/g, '_');
  return cleaned || fallback;
}

export async function downloadAnalyticsSummaryPdf(
  payload: SurveyAnalyticsPayload,
  mode: 'new_tab' | 'download' = 'new_tab'
): Promise<void> {
  const fontBuffers = await loadBrowserFontBuffers();
  const outBytes = await generateAnalyticsSummaryPdfBytes(payload, fontBuffers);
  presentPdf(
    outBytes,
    `${safeFileSlug(payload.survey.slug)}-analytics.pdf`,
    `集計レポート — ${payload.survey.title}`,
    mode
  );
}

export async function generateResponseCopyPdfBytes(
  params: {
    survey: {
      title: string;
      slug: string;
      questions: Question[];
      referenceFiles?: SurveyReferenceFile[];
    };
    response: SurveyResponseRecord;
    payment?: ResponsePaymentSummary | null;
    issuer?: ReceiptIssuerInfo | null;
    referenceFiles?: SurveyReferenceFile[];
  },
  fontBuffers: PdfFontBuffers
): Promise<Uint8Array> {
  const { survey, response } = params;
  const payment = params.payment ?? response.payment ?? null;
  const issuer = params.issuer ?? payment?.issuer ?? null;
  const refFiles = params.referenceFiles ?? survey.referenceFiles ?? [];
  const { doc, fonts } = await createMonochromePdfDoc(fontBuffers);
  doc.setTitle(`ご回答内容の控え — ${survey.title}`);
  doc.setSubject(response.id);
  doc.setKeywords([`kikuform-qr:${response.id}`, 'kikuform-type:response']);
  const composer = new MonochromeVectorComposer(
    doc,
    fonts,
    `ご回答内容の控え — ${survey.title}`
  );

  // Header + QR Code for Response Number (受付番号)
  const qrSize = 58;
  const qrX = A4_WIDTH - MARGIN_X - qrSize;
  const textMaxW = CONTENT_W - qrSize - 18;
  const titleLines = wrapTextLines(
    survey.title || 'ご回答内容の控え',
    textMaxW,
    fonts.regular,
    15.5,
    fonts.regularChars
  );

  drawTextTop(composer.page, 'ご回答内容の控え  ｜  関原賢樹　統計システム', MARGIN_X, 46, {
    font: fonts.regular,
    size: 8.5,
    color: COLOR_MUTED,
    chars: fonts.regularChars,
  });

  drawVectorQrCodeTop(composer.page, response.id, qrX, 40, qrSize, '受付番号QR', {
    font: fonts.regular,
    chars: fonts.regularChars,
  });

  let y = 66;
  for (const line of titleLines) {
    drawTextTop(composer.page, line, MARGIN_X, y, {
      font: fonts.regular,
      size: 15.5,
      color: COLOR_BLACK,
      chars: fonts.regularChars,
      bold: true,
    });
    y += 20;
  }

  const metaTopY = Math.max(y + 10, 40 + qrSize + 18);
  const metaRowsRaw: Array<{ label: string; value: string }> = [
    { label: '受付番号', value: response.id },
    { label: '回答日時', value: formatDateTimeJa(response.submittedAt) },
    { label: '対象URL', value: `/s/${survey.slug}` },
  ];
  if (payment) {
    const payStatusLabel =
      payment.status === 'paid'
        ? 'お支払い完了'
        : payment.status === 'pending'
          ? '決済待ち'
          : payment.status === 'cancelled'
            ? 'キャンセル'
            : payment.status;
    metaRowsRaw.push({
      label: '決済・領収書',
      value: `${formatCurrencyAmount(payment.amount, payment.currency)}（${payStatusLabel} / ${payment.receiptNumber}）`,
    });
  }
  if (refFiles.length > 0) {
    metaRowsRaw.push({
      label: '参照・添付書類',
      value: refFiles.map((rf) => rf.fileName).join('、'),
    });
  }

  const metaValMaxW = CONTENT_W - 118;
  const metaRows = metaRowsRaw.map((mr) => {
    const lines = wrapTextLines(mr.value, metaValMaxW, fonts.regular, 9, fonts.regularChars).slice(0, 2);
    const height = Math.max(21, 9 + lines.length * 12);
    return { label: mr.label, lines, height };
  });
  const metaBoxH = metaRows.reduce((sum, r) => sum + r.height, 0);

  drawRectTop(composer.page, MARGIN_X, metaTopY, CONTENT_W, metaBoxH, {
    color: COLOR_TINT,
    borderColor: COLOR_BORDER,
    borderWidth: 0.6,
  });

  let mY = metaTopY;
  metaRows.forEach((mr, idx) => {
    drawTextTop(composer.page, mr.label, MARGIN_X + 12, mY + 14, {
      font: fonts.regular,
      size: 8.5,
      color: COLOR_MUTED,
      chars: fonts.regularChars,
      bold: true,
    });
    mr.lines.forEach((line, lIdx) => {
      drawTextTop(composer.page, line, MARGIN_X + 105, mY + 14 + lIdx * 12, {
        font: fonts.regular,
        size: 9,
        color: COLOR_BLACK,
        chars: fonts.regularChars,
      });
    });
    if (idx < metaRows.length - 1) {
      drawLineTop(
        composer.page,
        MARGIN_X,
        mY + mr.height,
        A4_WIDTH - MARGIN_X,
        mY + mr.height,
        0.4,
        COLOR_HAIRLINE
      );
    }
    mY += mr.height;
  });

  composer.cursorY = metaTopY + metaBoxH + 18;

  // Embed signature PNG images cleanly
  const sigPngCache = new Map<string, Awaited<ReturnType<typeof doc.embedPng>>>();
  for (const q of survey.questions) {
    if (toCanonicalType(q.type) === 'signature') {
      const val = response.answers[q.id];
      if (val && typeof val === 'object' && !Array.isArray(val) && 'imageDataUrl' in val) {
        const pngBytes = dataUrlToUint8Array((val as SignatureAnswerValue).imageDataUrl);
        if (pngBytes) {
          try {
            const embedded = await doc.embedPng(pngBytes);
            sigPngCache.set(q.id, embedded);
          } catch {
            // skip invalid png
          }
        }
      }
    }
  }

  // Q&A list (clean monochrome rules)
  survey.questions.forEach((q, idx) => {
    const cType = toCanonicalType(q.type);
    const sigImg = cType === 'signature' ? sigPngCache.get(q.id) ?? null : null;
    const answerText = formatAnswerDisplay(q, response.answers[q.id]) || '（未回答）';
    const qLines = wrapTextLines(
      `${idx + 1}. ${q.label}`,
      CONTENT_W - 12,
      fonts.regular,
      10,
      fonts.regularChars
    );
    const aLines = wrapTextLines(answerText, CONTENT_W - 16, fonts.regular, 9.5, fonts.regularChars);
    const sigAreaW = Math.min(CONTENT_W - 24, 340);
    const sigBlockH = sigImg ? 124 : 0;
    const blockH = 18 + qLines.length * 14 + aLines.length * 14 + sigBlockH + 12;

    composer.ensureSpace(Math.min(blockH, 360));
    const p = composer.page;
    const startY = composer.cursorY;

    drawLineTop(p, MARGIN_X, startY, A4_WIDTH - MARGIN_X, startY, 0.6, COLOR_BORDER);
    let cy = startY + 15;
    for (const ql of qLines) {
      if (cy + 16 > MAX_TOP_Y) {
        composer.addPage();
        cy = composer.cursorY + 6;
      }
      drawTextTop(composer.page, ql, MARGIN_X + 2, cy, {
        font: fonts.regular,
        size: 10,
        color: COLOR_BLACK,
        chars: fonts.regularChars,
        bold: true,
      });
      cy += 14;
    }
    cy += 3;
    for (const al of aLines) {
      if (cy + 16 > MAX_TOP_Y) {
        composer.addPage();
        cy = composer.cursorY + 6;
      }
      drawTextTop(composer.page, al, MARGIN_X + 10, cy, {
        font: fonts.regular,
        size: 9.5,
        color: COLOR_DARK,
        chars: fonts.regularChars,
      });
      cy += 14;
    }

    if (sigImg) {
      const maxImgW = sigAreaW - 12;
      const maxImgH = 100;
      if (cy + sigBlockH > MAX_TOP_Y) {
        composer.addPage();
        cy = composer.cursorY + 6;
      }
      const curPage = composer.page;
      const ratio = Math.min(maxImgW / sigImg.width, maxImgH / sigImg.height);
      const drawW = sigImg.width * ratio;
      const drawH = sigImg.height * ratio;
      const lineX1 = MARGIN_X + 14;
      const lineX2 = lineX1 + sigAreaW;
      const baseLineTopY = cy + maxImgH + 4;

      drawLineTop(curPage, lineX1, baseLineTopY, lineX2, baseLineTopY, 0.7, COLOR_BORDER);

      const imgTopY = baseLineTopY - drawH - 3;
      curPage.drawImage(sigImg, {
        x: lineX1 + (sigAreaW - drawW) / 2,
        y: A4_HEIGHT - imgTopY - drawH,
        width: drawW,
        height: drawH,
        opacity: 0.96,
      });

      drawTextTop(curPage, 'ご署名', lineX1 + 2, baseLineTopY + 11, {
        font: fonts.regular,
        size: 7.2,
        color: COLOR_MUTED,
        chars: fonts.regularChars,
      });
      cy += sigBlockH;
    }

    composer.cursorY = cy + 10;
  });

  if (issuer && (issuer.sealImageDataUrl || issuer.signatureImageDataUrl || issuer.name)) {
    const [sealImg, sigImg] = await Promise.all([
      embedSealImageInPdf(doc, issuer.sealImageDataUrl),
      embedSealImageInPdf(doc, issuer.signatureImageDataUrl),
    ]);
    if (sealImg || sigImg || issuer.name) {
      const hasStamp = Boolean(sealImg || sigImg);
      const sigZoneW = sigImg ? 162 : 0;
      const sealReserve = sealImg ? 70 : 14;
      const boxW =
        sealImg && sigImg
          ? Math.min(CONTENT_W, 440)
          : sigImg
            ? 372
            : sealImg
              ? 276
              : 220;
      const boxH = sigImg ? 108 : hasStamp ? 84 : 54;
      composer.ensureSpace(boxH + 14);
      const boxX = A4_WIDTH - MARGIN_X - boxW;
      const boxTopY = Math.min(A4_HEIGHT - FOOTER_H - 18 - boxH, composer.cursorY + 6);
      const curPage = composer.page;
      drawRectTop(curPage, boxX, boxTopY, boxW, boxH, {
        color: COLOR_WHITE,
        borderColor: COLOR_BORDER,
        borderWidth: 0.7,
      });
      drawTextTop(curPage, '発行・受付印', boxX + 14, boxTopY + 18, {
        font: fonts.regular,
        size: 7.8,
        color: COLOR_MUTED,
        chars: fonts.regularChars,
        bold: true,
      });
      const textMax = sigImg
        ? Math.max(116, boxW - sigZoneW - sealReserve - 20)
        : sealImg
          ? boxW - sealReserve - 24
          : boxW - 28;
      const issuerNameLines = wrapTextLines(
        (issuer.name || '関原賢樹　統計システム').trim(),
        textMax,
        fonts.regular,
        9.2,
        fonts.regularChars
      ).slice(0, 3);
      issuerNameLines.forEach((line, i) => {
        drawTextTop(curPage, line, boxX + 14, boxTopY + 35 + i * 14, {
          font: fonts.regular,
          size: 9.2,
          color: COLOR_BLACK,
          chars: fonts.regularChars,
          bold: i === 0,
        });
      });
      if (sealImg) {
        const maxSealDim = 54;
        const ratio = Math.min(maxSealDim / sealImg.width, maxSealDim / sealImg.height);
        const drawW = sealImg.width * ratio;
        const drawH = sealImg.height * ratio;
        const sealX = boxX + boxW - drawW - 14;
        const sealTopY =
          issuer.sealPosition === 'top-right'
            ? boxTopY + 12
            : boxTopY + Math.max(12, (boxH - drawH) / 2);
        curPage.drawImage(sealImg, {
          x: sealX,
          y: A4_HEIGHT - sealTopY - drawH,
          width: drawW,
          height: drawH,
          opacity: 0.9,
        });
      }
      if (sigImg) {
        const zoneRight = boxX + boxW - sealReserve;
        const zoneLeft = zoneRight - sigZoneW;
        const sigLineTopY = boxTopY + boxH - 20;
        drawLineTop(curPage, zoneLeft + 4, sigLineTopY, zoneRight - 4, sigLineTopY, 0.6, COLOR_BORDER);

        const sigCaption = '署名';
        const capW = measureTextWidth(sigCaption, fonts.regular, 6.8, fonts.regularChars);
        drawTextTop(curPage, sigCaption, zoneLeft + (sigZoneW - capW) / 2, sigLineTopY + 11, {
          font: fonts.regular,
          size: 6.8,
          color: COLOR_MUTED,
          chars: fonts.regularChars,
        });

        const maxSigW = 152;
        const maxSigH = Math.max(54, boxH - 34);
        const ratio = Math.min(maxSigW / sigImg.width, maxSigH / sigImg.height);
        const drawW = sigImg.width * ratio;
        const drawH = sigImg.height * ratio;
        const sigX = zoneLeft + (sigZoneW - drawW) / 2;
        const sigTopY = Math.max(boxTopY + 10, sigLineTopY - drawH - 3);
        curPage.drawImage(sigImg, {
          x: sigX,
          y: A4_HEIGHT - sigTopY - drawH,
          width: drawW,
          height: drawH,
          opacity: 0.94,
        });
      }
      composer.cursorY = boxTopY + boxH + 10;
    }
  }

  return composer.finalizeBytes();
}

export async function buildAnalyticsSummaryPdfBlobUrl(
  payload: SurveyAnalyticsPayload
): Promise<string> {
  const fontBuffers = await loadBrowserFontBuffers();
  const outBytes = await generateAnalyticsSummaryPdfBytes(payload, fontBuffers);
  return createPdfBlobUrl(outBytes);
}

export async function buildResponseCopyPdfBlobUrl(params: {
  survey: {
    title: string;
    slug: string;
    questions: Question[];
    referenceFiles?: SurveyReferenceFile[];
  };
  response: SurveyResponseRecord;
  payment?: ResponsePaymentSummary | null;
  issuer?: ReceiptIssuerInfo | null;
  referenceFiles?: SurveyReferenceFile[];
}): Promise<string> {
  const fontBuffers = await loadBrowserFontBuffers();
  const outBytes = await generateResponseCopyPdfBytes(params, fontBuffers);
  return createPdfBlobUrl(outBytes);
}

export async function buildReceiptPdfBlobUrl(params: {
  surveyTitle: string;
  responseId: string;
  submittedAt: string;
  payment: ResponsePaymentSummary;
  issuer?: ReceiptIssuerInfo | null;
  customAddressee?: string | null;
}): Promise<string> {
  const { surveyTitle, responseId, submittedAt, payment } = params;
  const addressee =
    (params.customAddressee && params.customAddressee.trim()) ||
    payment.customerName?.trim() ||
    'お客様';

  const fontBuffers = await loadBrowserFontBuffers();
  const bytes = await buildReceiptPdfBytes(
    {
      receiptNumber: payment.receiptNumber,
      issueDateIso: payment.paidAt || submittedAt,
      addressee,
      amount: payment.amount,
      currency: payment.currency,
      taxRatePercent: payment.taxRatePercent,
      itemName: payment.itemName || surveyTitle,
      surveyTitle,
      responseId,
      paymentIntentId: payment.stripePaymentIntentId,
      issuer: params.issuer ?? payment.issuer,
    },
    fontBuffers
  );

  return createPdfBlobUrl(bytes);
}

export async function downloadResponseCopyPdf(params: {
  survey: {
    title: string;
    slug: string;
    questions: Question[];
    referenceFiles?: SurveyReferenceFile[];
  };
  response: SurveyResponseRecord;
  payment?: ResponsePaymentSummary | null;
  issuer?: ReceiptIssuerInfo | null;
  referenceFiles?: SurveyReferenceFile[];
  mode?: 'new_tab' | 'download';
}): Promise<void> {
  const fontBuffers = await loadBrowserFontBuffers();
  const outBytes = await generateResponseCopyPdfBytes(params, fontBuffers);
  presentPdf(
    outBytes,
    `${safeFileSlug(params.survey.slug)}-response-${params.response.id.slice(0, 8)}.pdf`,
    `回答控え — ${params.survey.title}`,
    params.mode ?? 'new_tab'
  );
}

export async function downloadReceiptPdf(params: {
  surveyTitle: string;
  responseId: string;
  submittedAt: string;
  payment: ResponsePaymentSummary;
  issuer?: ReceiptIssuerInfo | null;
  customAddressee?: string | null;
  mode?: 'new_tab' | 'download';
}): Promise<void> {
  const { surveyTitle, responseId, submittedAt, payment } = params;
  const addressee =
    (params.customAddressee && params.customAddressee.trim()) ||
    payment.customerName?.trim() ||
    'お客様';

  const fontBuffers = await loadBrowserFontBuffers();
  const bytes = await buildReceiptPdfBytes(
    {
      receiptNumber: payment.receiptNumber,
      issueDateIso: payment.paidAt || submittedAt,
      addressee,
      amount: payment.amount,
      currency: payment.currency,
      taxRatePercent: payment.taxRatePercent,
      itemName: payment.itemName || surveyTitle,
      surveyTitle,
      responseId,
      paymentIntentId: payment.stripePaymentIntentId,
      issuer: params.issuer ?? payment.issuer,
    },
    fontBuffers
  );

  presentPdf(
    bytes,
    `receipt-${payment.receiptNumber}.pdf`,
    `領収書（${payment.receiptNumber}）`,
    params.mode ?? 'new_tab'
  );
}
