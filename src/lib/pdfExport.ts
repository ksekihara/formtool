import { jsPDF } from 'jspdf';
import type {
  Question,
  ReceiptIssuerInfo,
  ResponsePaymentSummary,
  SignatureAnswerValue,
  SurveyAnalyticsPayload,
  SurveyResponseRecord,
} from '../types/survey';
import { formatAnswerDisplay, formatCurrencyAmount, toCanonicalType } from './surveyUtils';

const PAGE_W = 1240;
const PAGE_H = 1754;
const MARGIN_X = 82;
const CONTENT_W = PAGE_W - MARGIN_X * 2;
const TOP_Y = 76;
const FOOTER_H = 74;
const MAX_Y = PAGE_H - FOOTER_H - 22;

const FONT_JP = '"Meiryo", "メイリオ", "Noto Sans JP", "Noto Sans", "Hiragino Kaku Gothic ProN", "Yu Gothic", sans-serif';
const FONT_MONO = '"Noto Sans", "JetBrains Mono", monospace';

interface PageState {
  canvas: HTMLCanvasElement;
  ctx: CanvasRenderingContext2D;
}

class A4PdfComposer {
  private pages: PageState[] = [];
  private y = TOP_Y;
  private docSubtitle: string;

  constructor(docSubtitle: string) {
    this.docSubtitle = docSubtitle;
    this.addPage();
  }

  get ctx(): CanvasRenderingContext2D {
    return this.pages[this.pages.length - 1].ctx;
  }

  get cursorY(): number {
    return this.y;
  }

  set cursorY(val: number) {
    this.y = val;
  }

  addPage(): void {
    const canvas = document.createElement('canvas');
    canvas.width = PAGE_W;
    canvas.height = PAGE_H;
    const ctx = canvas.getContext('2d');
    if (!ctx) {
      throw new Error('PDF描画用キャンバスの初期化に失敗しました。');
    }

    // Crisp white paper background
    ctx.fillStyle = '#ffffff';
    ctx.fillRect(0, 0, PAGE_W, PAGE_H);

    // Top HARP Navy header bar
    ctx.fillStyle = '#0b4a8b';
    ctx.fillRect(0, 0, PAGE_W, 12);

    this.pages.push({ canvas, ctx });
    this.y = TOP_Y;

    if (this.pages.length > 1) {
      ctx.fillStyle = '#64748b';
      ctx.font = `500 18px ${FONT_JP}`;
      ctx.fillText(this.docSubtitle, MARGIN_X, 50);
      ctx.strokeStyle = '#e2e8f0';
      ctx.lineWidth = 1.5;
      ctx.beginPath();
      ctx.moveTo(MARGIN_X, 64);
      ctx.lineTo(PAGE_W - MARGIN_X, 64);
      ctx.stroke();
      this.y = 92;
    }
  }

  ensureSpace(heightNeeded: number): void {
    if (this.y + heightNeeded > MAX_Y) {
      this.addPage();
    }
  }

  drawRoundRect(
    x: number,
    y: number,
    w: number,
    h: number,
    r: number,
    fillStyle?: string,
    strokeStyle?: string,
    lineWidth = 1.5
  ): void {
    const ctx = this.ctx;
    ctx.save();
    ctx.beginPath();
    ctx.roundRect(x, y, w, h, r);
    if (fillStyle) {
      ctx.fillStyle = fillStyle;
      ctx.fill();
    }
    if (strokeStyle) {
      ctx.strokeStyle = strokeStyle;
      ctx.lineWidth = lineWidth;
      ctx.stroke();
    }
    ctx.restore();
  }

  wrapText(text: string, maxWidth: number, font: string): string[] {
    const ctx = this.ctx;
    ctx.save();
    ctx.font = font;
    const rawLines = (text || '').split(/\r?\n/);
    const out: string[] = [];

    for (const rawLine of rawLines) {
      if (!rawLine) {
        out.push('');
        continue;
      }
      let current = '';
      for (const ch of Array.from(rawLine)) {
        const candidate = current + ch;
        if (ctx.measureText(candidate).width > maxWidth && current.length > 0) {
          out.push(current);
          current = ch;
        } else {
          current = candidate;
        }
      }
      if (current) out.push(current);
    }

    ctx.restore();
    return out.length > 0 ? out : [''];
  }

  savePdf(filename: string): void {
    const totalPages = this.pages.length;
    const pdf = new jsPDF({
      orientation: 'portrait',
      unit: 'mm',
      format: 'a4',
      compress: true,
    });

    this.pages.forEach((page, idx) => {
      const { canvas, ctx } = page;
      const footerY = PAGE_H - FOOTER_H;

      ctx.save();
      ctx.strokeStyle = '#e2e8f0';
      ctx.lineWidth = 1.5;
      ctx.beginPath();
      ctx.moveTo(MARGIN_X, footerY);
      ctx.lineTo(PAGE_W - MARGIN_X, footerY);
      ctx.stroke();

      ctx.fillStyle = '#64748b';
      ctx.font = `500 17px ${FONT_MONO}`;
      ctx.fillText('©Kenki Sekihara All Rights Reserved', MARGIN_X, footerY + 34);

      const pageLabel = `${idx + 1} / ${totalPages}`;
      const labelW = ctx.measureText(pageLabel).width;
      ctx.fillText(pageLabel, PAGE_W - MARGIN_X - labelW, footerY + 34);
      ctx.restore();

      const imgData = canvas.toDataURL('image/jpeg', 0.94);
      if (idx > 0) {
        pdf.addPage('a4', 'portrait');
      }
      pdf.addImage(imgData, 'JPEG', 0, 0, 210, 297);
    });

    pdf.save(filename);
  }
}

async function prepareFonts(): Promise<void> {
  if (typeof document !== 'undefined' && document.fonts?.ready) {
    try {
      await document.fonts.ready;
    } catch {
      // ignore font loading failures
    }
  }
}

function loadSignatureImage(dataUrl: string): Promise<HTMLImageElement | null> {
  return new Promise((resolve) => {
    if (!dataUrl || !dataUrl.startsWith('data:image/')) {
      resolve(null);
      return;
    }
    const img = new Image();
    img.onload = () => resolve(img);
    img.onerror = () => resolve(null);
    img.src = dataUrl;
  });
}

function formatDateTimeJa(iso: string | null | undefined): string {
  if (!iso) return '—';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso;
  return d.toLocaleString('ja-JP', {
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    hour12: false,
  });
}

function safeFileSlug(slug: string, fallback = 'survey'): string {
  const cleaned = (slug || fallback).replace(/[^a-zA-Z0-9-_]/g, '_');
  return cleaned || fallback;
}

function computeTaxBreakdown(
  grossAmount: number,
  taxRatePercent: number
): { netAmount: number; taxAmount: number; rate: number } {
  if (!taxRatePercent || taxRatePercent <= 0) {
    return { netAmount: grossAmount, taxAmount: 0, rate: 0 };
  }
  const taxAmount = Math.floor((grossAmount * taxRatePercent) / (100 + taxRatePercent));
  const netAmount = grossAmount - taxAmount;
  return { netAmount, taxAmount, rate: taxRatePercent };
}

export async function downloadAnalyticsSummaryPdf(
  payload: SurveyAnalyticsPayload
): Promise<void> {
  await prepareFonts();
  const { survey, totalResponses, lastSubmittedAt, questions, paymentStats } = payload;
  const doc = new A4PdfComposer(`集計結果レポート — ${survey.title}`);
  const ctx = () => doc.ctx;

  // Report Header
  const titleFont = `700 34px ${FONT_JP}`;
  const titleLines = doc.wrapText(survey.title || 'アンケート集計結果', CONTENT_W - 20, titleFont);
  const headerH = 56 + titleLines.length * 44 + (survey.description ? 36 : 0) + 26;
  doc.drawRoundRect(MARGIN_X, doc.cursorY, CONTENT_W, headerH, 14, '#f8fafc', '#cbd5e1', 1.5);

  let y = doc.cursorY + 38;
  ctx().fillStyle = '#0b4a8b';
  ctx().font = `700 18px ${FONT_JP}`;
  ctx().fillText('関原賢樹　統計システム  ｜  集計結果サマリーレポート', MARGIN_X + 26, y);
  y += 38;

  ctx().fillStyle = '#0f172a';
  ctx().font = titleFont;
  for (const line of titleLines) {
    ctx().fillText(line, MARGIN_X + 26, y);
    y += 44;
  }

  if (survey.description) {
    ctx().fillStyle = '#475569';
    ctx().font = `400 19px ${FONT_JP}`;
    const descLines = doc.wrapText(survey.description, CONTENT_W - 52, `400 19px ${FONT_JP}`);
    ctx().fillText(descLines[0] + (descLines.length > 1 ? '…' : ''), MARGIN_X + 26, y + 2);
  }

  doc.cursorY += headerH + 22;

  // KPI cards row
  const hasRevenue = Boolean(paymentStats && paymentStats.paidCount > 0);
  const kpiCols = hasRevenue ? 4 : 3;
  const gap = 16;
  const cardW = (CONTENT_W - gap * (kpiCols - 1)) / kpiCols;
  const kpiH = 104;

  const revenueText = hasRevenue && paymentStats
    ? Object.entries(paymentStats.totalPaidByCurrency)
        .filter(([, v]) => typeof v === 'number' && v > 0)
        .map(([cur, v]) => formatCurrencyAmount(v as number, cur === 'usd' ? 'usd' : 'jpy'))
        .join(' / ') || '¥0'
    : '';

  const kpis = [
    { label: '総回答数', value: `${totalResponses} 件`, accent: '#0b4a8b' },
    { label: '設問数', value: `${survey.questions.length} 問`, accent: '#0f172a' },
    { label: '最終回答日時', value: formatDateTimeJa(lastSubmittedAt), accent: '#0f172a', small: true },
    ...(hasRevenue
      ? [
          {
            label: `決済完了 (${paymentStats?.paidCount ?? 0}件)`,
            value: revenueText,
            accent: '#059669',
          },
        ]
      : []),
  ];

  doc.ensureSpace(kpiH + 24);
  kpis.forEach((kpi, idx) => {
    const x = MARGIN_X + idx * (cardW + gap);
    doc.drawRoundRect(x, doc.cursorY, cardW, kpiH, 12, '#ffffff', '#e2e8f0', 1.5);
    ctx().fillStyle = '#64748b';
    ctx().font = `600 17px ${FONT_JP}`;
    ctx().fillText(kpi.label, x + 20, doc.cursorY + 34);
    ctx().fillStyle = kpi.accent;
    ctx().font = kpi.small ? `700 20px ${FONT_MONO}` : `700 30px ${FONT_JP}`;
    ctx().fillText(kpi.value, x + 20, doc.cursorY + 76);
  });

  doc.cursorY += kpiH + 28;

  // Per-question blocks
  questions.forEach((qa, qIndex) => {
    const labelFont = `700 22px ${FONT_JP}`;
    const labelLines = doc.wrapText(`${qIndex + 1}. ${qa.label}`, CONTENT_W - 140, labelFont);

    if (qa.choiceCounts) {
      const rows = qa.choiceCounts;
      const cardHeight = 64 + labelLines.length * 30 + rows.length * 46 + 18;
      doc.ensureSpace(Math.min(cardHeight, 560));

      const startY = doc.cursorY;
      doc.drawRoundRect(MARGIN_X, startY, CONTENT_W, cardHeight, 12, '#ffffff', '#e2e8f0', 1.5);
      let cy = startY + 36;
      ctx().fillStyle = '#0f172a';
      ctx().font = labelFont;
      for (const l of labelLines) {
        ctx().fillText(l, MARGIN_X + 24, cy);
        cy += 30;
      }
      ctx().fillStyle = '#64748b';
      ctx().font = `600 17px ${FONT_JP}`;
      ctx().fillText(`回答: ${qa.answeredCount} 件`, PAGE_W - MARGIN_X - 135, startY + 36);
      cy += 16;

      for (const choice of rows) {
        const barMaxW = CONTENT_W - 440;
        const barW = Math.max(0, Math.min(barMaxW, (choice.percentage / 100) * barMaxW));
        ctx().fillStyle = '#1e293b';
        ctx().font = `500 18px ${FONT_JP}`;
        const optText = choice.label.length > 22 ? `${choice.label.slice(0, 21)}…` : choice.label;
        ctx().fillText(optText, MARGIN_X + 24, cy + 20);

        const barX = MARGIN_X + 290;
        doc.drawRoundRect(barX, cy + 4, barMaxW, 18, 9, '#f1f5f9');
        if (barW > 0) {
          doc.drawRoundRect(barX, cy + 4, Math.max(12, barW), 18, 9, '#2563eb');
        }

        ctx().fillStyle = '#334155';
        ctx().font = `600 17px ${FONT_MONO}`;
        ctx().fillText(
          `${choice.count} (${choice.percentage.toFixed(1)}%)`,
          barX + barMaxW + 18,
          cy + 20
        );
        cy += 46;
      }

      doc.cursorY = startY + cardHeight + 20;
      return;
    }

    if (qa.ratingDistribution) {
      const rows = qa.ratingDistribution;
      const cardHeight = 110 + labelLines.length * 30 + rows.length * 40;
      doc.ensureSpace(cardHeight);
      const startY = doc.cursorY;
      doc.drawRoundRect(MARGIN_X, startY, CONTENT_W, cardHeight, 12, '#ffffff', '#e2e8f0', 1.5);
      let cy = startY + 36;
      ctx().fillStyle = '#0f172a';
      ctx().font = labelFont;
      for (const l of labelLines) {
        ctx().fillText(l, MARGIN_X + 24, cy);
        cy += 30;
      }
      ctx().fillStyle = '#2563eb';
      ctx().font = `700 20px ${FONT_JP}`;
      ctx().fillText(
        `平均 ${qa.ratingAverage !== null && qa.ratingAverage !== undefined ? qa.ratingAverage.toFixed(2) : '—'}   ｜   中央値 ${qa.ratingMedian ?? '—'}   ｜   回答 ${qa.answeredCount} 件`,
        MARGIN_X + 24,
        cy + 14
      );
      cy += 48;

      for (const item of rows) {
        const barMaxW = CONTENT_W - 280;
        const barW = Math.max(0, Math.min(barMaxW, (item.percentage / 100) * barMaxW));
        ctx().fillStyle = '#1e293b';
        ctx().font = `700 18px ${FONT_MONO}`;
        ctx().fillText(`${item.value}`, MARGIN_X + 32, cy + 18);

        const barX = MARGIN_X + 95;
        doc.drawRoundRect(barX, cy + 4, barMaxW, 16, 8, '#f1f5f9');
        if (barW > 0) {
          doc.drawRoundRect(barX, cy + 4, Math.max(10, barW), 16, 8, '#2563eb');
        }
        ctx().fillStyle = '#334155';
        ctx().font = `600 16px ${FONT_MONO}`;
        ctx().fillText(
          `${item.count}件 (${item.percentage.toFixed(1)}%)`,
          barX + barMaxW + 16,
          cy + 18
        );
        cy += 40;
      }

      doc.cursorY = startY + cardHeight + 20;
      return;
    }

    if (qa.gridStats) {
      const cardHeight = 68 + labelLines.length * 30 + qa.gridStats.length * 54;
      doc.ensureSpace(cardHeight);
      const startY = doc.cursorY;
      doc.drawRoundRect(MARGIN_X, startY, CONTENT_W, cardHeight, 12, '#ffffff', '#e2e8f0', 1.5);
      let cy = startY + 36;
      ctx().fillStyle = '#0f172a';
      ctx().font = labelFont;
      for (const l of labelLines) {
        ctx().fillText(l, MARGIN_X + 24, cy);
        cy += 30;
      }
      cy += 14;
      for (const r of qa.gridStats) {
        ctx().fillStyle = '#1e293b';
        ctx().font = `700 18px ${FONT_JP}`;
        ctx().fillText(r.rowLabel, MARGIN_X + 24, cy + 16);
        const topCells = r.cells
          .map((c) => `${c.columnLabel}: ${c.count}件(${c.percentage.toFixed(0)}%)`)
          .join('  /  ');
        ctx().fillStyle = '#475569';
        ctx().font = `400 16px ${FONT_JP}`;
        ctx().fillText(topCells.slice(0, 74), MARGIN_X + 24, cy + 40);
        cy += 54;
      }
      doc.cursorY = startY + cardHeight + 20;
      return;
    }

    // Text, File, or Signature summary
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
      const wrapped = doc.wrapText(`・${s}`, CONTENT_W - 60, `400 17px ${FONT_JP}`);
      sampleLines.push(...wrapped.slice(0, 2));
    }
    if (sampleLines.length === 0) {
      sampleLines.push('（回答データはありません）');
    }

    const cardHeight = 68 + labelLines.length * 30 + sampleLines.length * 28 + 18;
    doc.ensureSpace(Math.min(cardHeight, 500));
    const startY = doc.cursorY;
    doc.drawRoundRect(MARGIN_X, startY, CONTENT_W, cardHeight, 12, '#ffffff', '#e2e8f0', 1.5);
    let cy = startY + 36;
    ctx().fillStyle = '#0f172a';
    ctx().font = labelFont;
    for (const l of labelLines) {
      ctx().fillText(l, MARGIN_X + 24, cy);
      cy += 30;
    }
    ctx().fillStyle = '#64748b';
    ctx().font = `600 17px ${FONT_JP}`;
    ctx().fillText(`回答: ${qa.answeredCount} 件`, PAGE_W - MARGIN_X - 135, startY + 36);
    cy += 14;
    ctx().fillStyle = '#334155';
    ctx().font = `400 17px ${FONT_JP}`;
    for (const sl of sampleLines) {
      ctx().fillText(sl, MARGIN_X + 24, cy + 16);
      cy += 28;
    }
    doc.cursorY = startY + cardHeight + 20;
  });

  doc.savePdf(`${safeFileSlug(survey.slug)}-analytics.pdf`);
}

export async function downloadResponseCopyPdf(params: {
  survey: { title: string; slug: string; questions: Question[] };
  response: SurveyResponseRecord;
  payment?: ResponsePaymentSummary | null;
}): Promise<void> {
  await prepareFonts();
  const { survey, response } = params;
  const payment = params.payment ?? response.payment ?? null;
  const doc = new A4PdfComposer(`回答内容の控え — ${survey.title}`);
  const ctx = () => doc.ctx;

  // Title Card
  const titleFont = `700 32px ${FONT_JP}`;
  const titleLines = doc.wrapText(survey.title || '回答控え', CONTENT_W - 52, titleFont);
  const metaRows = 3 + (payment ? 1 : 0);
  const headerH = 74 + titleLines.length * 42 + metaRows * 34;

  doc.drawRoundRect(MARGIN_X, doc.cursorY, CONTENT_W, headerH, 14, '#f8fafc', '#cbd5e1', 1.5);
  let y = doc.cursorY + 38;
  ctx().fillStyle = '#0b4a8b';
  ctx().font = `700 18px ${FONT_JP}`;
  ctx().fillText('ご回答内容の控え  ｜  関原賢樹　統計システム', MARGIN_X + 26, y);
  y += 38;

  ctx().fillStyle = '#0f172a';
  ctx().font = titleFont;
  for (const line of titleLines) {
    ctx().fillText(line, MARGIN_X + 26, y);
    y += 42;
  }
  y += 10;

  const drawMetaLine = (label: string, val: string, mono = false) => {
    ctx().fillStyle = '#64748b';
    ctx().font = `600 17px ${FONT_JP}`;
    ctx().fillText(label, MARGIN_X + 26, y);
    ctx().fillStyle = '#0f172a';
    ctx().font = mono ? `600 17px ${FONT_MONO}` : `500 18px ${FONT_JP}`;
    ctx().fillText(val, MARGIN_X + 210, y);
    y += 34;
  };

  drawMetaLine('受付番号', response.id, true);
  drawMetaLine('回答日時', formatDateTimeJa(response.submittedAt), true);
  drawMetaLine('パーマリンク', `/s/${survey.slug}`, true);
  if (payment) {
    const payStatusLabel =
      payment.status === 'paid'
        ? 'お支払い完了'
        : payment.status === 'pending'
          ? '決済待ち'
          : payment.status === 'cancelled'
            ? 'キャンセル'
            : payment.status;
    drawMetaLine(
      '決済情報',
      `${formatCurrencyAmount(payment.amount, payment.currency)} (${payStatusLabel} / ${payment.receiptNumber})`,
      false
    );
  }

  doc.cursorY += headerH + 26;

  // Preload signature PNG images
  const sigImageCache = new Map<string, HTMLImageElement | null>();
  for (const q of survey.questions) {
    if (toCanonicalType(q.type) === 'signature') {
      const val = response.answers[q.id];
      if (val && typeof val === 'object' && !Array.isArray(val) && 'imageDataUrl' in val) {
        const img = await loadSignatureImage((val as SignatureAnswerValue).imageDataUrl);
        sigImageCache.set(q.id, img);
      }
    }
  }

  // Q&A Cards
  survey.questions.forEach((q, idx) => {
    const cType = toCanonicalType(q.type);
    const sigImg = cType === 'signature' ? sigImageCache.get(q.id) ?? null : null;
    const answerText = formatAnswerDisplay(q, response.answers[q.id]) || '（未回答）';
    const qFont = `700 19px ${FONT_JP}`;
    const aFont = `400 19px ${FONT_JP}`;
    const qLines = doc.wrapText(`${idx + 1}. ${q.label}`, CONTENT_W - 48, qFont);
    const aLines = doc.wrapText(answerText, CONTENT_W - 48, aFont);
    const sigHeight = sigImg ? 156 : 0;
    const boxH = 38 + qLines.length * 28 + 12 + aLines.length * 29 + sigHeight + 20;

    doc.ensureSpace(Math.min(boxH, 760));
    const startY = doc.cursorY;
    doc.drawRoundRect(MARGIN_X, startY, CONTENT_W, boxH, 10, '#ffffff', '#e2e8f0', 1.5);

    let cy = startY + 34;
    ctx().fillStyle = '#0b4a8b';
    ctx().font = qFont;
    for (const ql of qLines) {
      ctx().fillText(ql, MARGIN_X + 24, cy);
      cy += 28;
    }
    cy += 10;
    ctx().fillStyle = '#0f172a';
    ctx().font = aFont;
    for (const al of aLines) {
      ctx().fillText(al, MARGIN_X + 24, cy);
      cy += 29;
    }

    if (sigImg) {
      const boxW = 420;
      const boxImgH = 134;
      doc.drawRoundRect(MARGIN_X + 24, cy + 6, boxW, boxImgH, 8, '#ffffff', '#cbd5e1', 1.5);
      const ratio = Math.min((boxW - 16) / sigImg.width, (boxImgH - 16) / sigImg.height);
      const drawW = sigImg.width * ratio;
      const drawH = sigImg.height * ratio;
      ctx().drawImage(
        sigImg,
        MARGIN_X + 24 + (boxW - drawW) / 2,
        cy + 6 + (boxImgH - drawH) / 2,
        drawW,
        drawH
      );
    }

    doc.cursorY = startY + boxH + 16;
  });

  doc.savePdf(`${safeFileSlug(survey.slug)}-response-${response.id.slice(0, 8)}.pdf`);
}

export async function downloadReceiptPdf(params: {
  surveyTitle: string;
  responseId: string;
  submittedAt: string;
  payment: ResponsePaymentSummary;
  issuer?: ReceiptIssuerInfo | null;
  customAddressee?: string | null;
}): Promise<void> {
  await prepareFonts();
  const { surveyTitle, responseId, submittedAt, payment } = params;
  const issuer = params.issuer ?? payment.issuer ?? {
    name: '関原賢樹　統計システム',
    address: '',
    phone: '',
    registrationNumber: '',
  };

  const doc = new A4PdfComposer(`領収書 — ${payment.receiptNumber}`);
  const ctx = () => doc.ctx;

  // Top Header Title & Number
  const startY = doc.cursorY + 12;
  ctx().fillStyle = '#0f172a';
  ctx().font = `700 44px ${FONT_JP}`;
  ctx().fillText('領　収　書', MARGIN_X, startY + 24);

  const issueDateStr = formatDateTimeJa(payment.paidAt || submittedAt).slice(0, 10);
  ctx().fillStyle = '#475569';
  ctx().font = `600 18px ${FONT_MONO}`;
  const noText = `No. ${payment.receiptNumber}`;
  const dateText = `発行日: ${issueDateStr}`;
  ctx().fillText(noText, PAGE_W - MARGIN_X - ctx().measureText(noText).width, startY);
  ctx().fillText(dateText, PAGE_W - MARGIN_X - ctx().measureText(dateText).width, startY + 30);

  // Addressee line (宛名)
  let y = startY + 110;
  const addressee =
    (params.customAddressee && params.customAddressee.trim()) ||
    payment.customerName?.trim() ||
    payment.customerEmail?.trim() ||
    'お客様';
  const addresseeText = `${addressee}　様`;
  ctx().fillStyle = '#0f172a';
  ctx().font = `700 28px ${FONT_JP}`;
  ctx().fillText(addresseeText, MARGIN_X, y);
  ctx().strokeStyle = '#0f172a';
  ctx().lineWidth = 2;
  ctx().beginPath();
  ctx().moveTo(MARGIN_X, y + 14);
  ctx().lineTo(MARGIN_X + Math.min(640, Math.max(380, ctx().measureText(addresseeText).width + 40)), y + 14);
  ctx().stroke();

  // Amount Box (金額)
  y += 62;
  const amountBoxH = 148;
  doc.drawRoundRect(MARGIN_X, y, CONTENT_W, amountBoxH, 12, '#f8fafc', '#0f172a', 2.5);

  ctx().fillStyle = '#475569';
  ctx().font = `700 20px ${FONT_JP}`;
  ctx().fillText('領収金額（税込）', MARGIN_X + 34, y + 44);

  const formattedAmt = `${formatCurrencyAmount(payment.amount, payment.currency)}-`;
  ctx().fillStyle = '#0f172a';
  ctx().font = `700 54px ${FONT_MONO}`;
  const amtW = ctx().measureText(formattedAmt).width;
  ctx().fillText(formattedAmt, PAGE_W - MARGIN_X - 40 - amtW, y + 102);

  // Tadashigaki (但し書き)
  y += amountBoxH + 34;
  const itemText = payment.itemName || surveyTitle || 'オンラインアンケート回答・利用料';
  ctx().fillStyle = '#1e293b';
  ctx().font = `600 21px ${FONT_JP}`;
  ctx().fillText(`但し、${itemText} として`, MARGIN_X + 8, y);

  ctx().fillStyle = '#475569';
  ctx().font = `500 18px ${FONT_JP}`;
  ctx().fillText('上記正に領収いたしました。', MARGIN_X + 8, y + 36);

  // Tax & Payment Details Box
  y += 74;
  const breakdown = computeTaxBreakdown(payment.amount, payment.taxRatePercent);
  const detailsBoxH = 264;
  doc.drawRoundRect(MARGIN_X, y, CONTENT_W, detailsBoxH, 12, '#ffffff', '#cbd5e1', 1.5);

  let dy = y + 40;
  const drawDetailRow = (k: string, v: string, mono = false) => {
    ctx().fillStyle = '#64748b';
    ctx().font = `600 18px ${FONT_JP}`;
    ctx().fillText(k, MARGIN_X + 28, dy);
    ctx().fillStyle = '#0f172a';
    ctx().font = mono ? `600 18px ${FONT_MONO}` : `600 18px ${FONT_JP}`;
    ctx().fillText(v, MARGIN_X + 270, dy);
    dy += 40;
  };

  drawDetailRow('対象フォーム', surveyTitle);
  drawDetailRow(
    '税抜金額',
    formatCurrencyAmount(breakdown.netAmount, payment.currency),
    true
  );
  drawDetailRow(
    `消費税等 (${breakdown.rate}%)`,
    formatCurrencyAmount(breakdown.taxAmount, payment.currency),
    true
  );
  drawDetailRow('決済方法', 'クレジットカード / オンライン決済（Stripe）');
  drawDetailRow('受付番号 / 取引ID', `${responseId.slice(0, 12)}... / ${payment.stripePaymentIntentId || payment.receiptNumber}`, true);

  ctx().fillStyle = '#64748b';
  ctx().font = `400 16px ${FONT_JP}`;
  ctx().fillText(
    '※ 本領収書は電子決済に基づき電子的記録として発行されたものであり、印紙税は課税されません。',
    MARGIN_X + 28,
    y + detailsBoxH - 22
  );

  // Issuer Box (発行元情報)
  y += detailsBoxH + 54;
  const issuerBoxX = PAGE_W - MARGIN_X - 540;
  const issuerLines: string[] = [issuer.name || '関原賢樹　統計システム'];
  if (issuer.address) issuerLines.push(issuer.address);
  if (issuer.phone) issuerLines.push(`TEL: ${issuer.phone}`);
  if (issuer.registrationNumber) {
    issuerLines.push(`適格請求書発行事業者登録番号: ${issuer.registrationNumber}`);
  }
  const issuerBoxH = 54 + issuerLines.length * 32;
  doc.drawRoundRect(issuerBoxX, y, 540, issuerBoxH, 12, '#f8fafc', '#cbd5e1', 1.5);

  ctx().fillStyle = '#64748b';
  ctx().font = `700 16px ${FONT_JP}`;
  ctx().fillText('発行元', issuerBoxX + 24, y + 32);

  let iy = y + 66;
  issuerLines.forEach((line, i) => {
    ctx().fillStyle = i === 0 ? '#0f172a' : '#334155';
    ctx().font = i === 0 ? `700 22px ${FONT_JP}` : `500 17px ${FONT_JP}`;
    ctx().fillText(line, issuerBoxX + 24, iy);
    iy += 32;
  });

  doc.savePdf(`receipt-${payment.receiptNumber}.pdf`);
}
