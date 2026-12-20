import {
  degrees,
  PDFDocument,
  rgb,
  setLineWidth,
  setStrokingColor,
  setTextRenderingMode,
  TextRenderingMode,
  type PDFFont,
  type PDFImage,
  type PDFPage,
} from 'pdf-lib';
import fontkit from '@pdf-lib/fontkit';
import QRCode from 'qrcode';
import type {
  PdfSignatureSlot,
  ReceiptIssuerInfo,
  ReferenceSealPosition,
  SignedPdfSignaturePlacement,
  SupportedCurrency,
} from '../types/survey.js';

export const A4_WIDTH = 595.28;
export const A4_HEIGHT = 841.89;
export const MARGIN_X = 46;
export const CONTENT_W = A4_WIDTH - MARGIN_X * 2;
export const TOP_Y = 48;
export const FOOTER_H = 44;
export const MAX_TOP_Y = A4_HEIGHT - FOOTER_H - 18;

export const COLOR_BLACK = rgb(0, 0, 0);
export const COLOR_DARK = rgb(0.14, 0.14, 0.14);
export const COLOR_MUTED = rgb(0.38, 0.38, 0.38);
export const COLOR_BORDER = rgb(0.68, 0.68, 0.68);
export const COLOR_HAIRLINE = rgb(0.84, 0.84, 0.84);
export const COLOR_TINT = rgb(0.95, 0.95, 0.95);
export const COLOR_BAR_TRACK = rgb(0.91, 0.91, 0.91);
export const COLOR_BAR_FILL = rgb(0.16, 0.16, 0.16);
export const COLOR_WHITE = rgb(1, 1, 1);

export interface PdfFontBuffers {
  regular: Uint8Array;
}

export interface EmbeddedPdfFonts {
  regular: PDFFont;
  regularChars: Set<number>;
}

export async function createMonochromePdfDoc(fonts: PdfFontBuffers): Promise<{
  doc: PDFDocument;
  fonts: EmbeddedPdfFonts;
}> {
  const doc = await PDFDocument.create();
  doc.registerFontkit(fontkit);
  // IMPORTANT: subset: false avoids @pdf-lib/fontkit CJK CID/GID corruption (tofu boxes)
  const regular = await doc.embedFont(fonts.regular, { subset: false });
  return {
    doc,
    fonts: {
      regular,
      regularChars: new Set(regular.getCharacterSet()),
    },
  };
}

export function sanitizeTextForFont(text: string, supportedChars?: Set<number>): string {
  const normalized = (text || '')
    .replace(/\r\n/g, '\n')
    .replace(/\r/g, '\n')
    .replace(/\t/g, ' ');
  let out = '';
  for (const ch of Array.from(normalized)) {
    if (ch === '\n') {
      out += ch;
      continue;
    }
    const cp = ch.codePointAt(0);
    if (cp === undefined || cp < 0x20) {
      out += ' ';
      continue;
    }
    if (supportedChars && !supportedChars.has(cp)) {
      out += ' ';
      continue;
    }
    out += ch;
  }
  return out;
}

export function measureTextWidth(
  text: string,
  font: PDFFont,
  size: number,
  chars?: Set<number>
): number {
  const safe = sanitizeTextForFont(text, chars).replace(/\n/g, ' ');
  if (!safe) return 0;
  try {
    return font.widthOfTextAtSize(safe, size);
  } catch {
    return safe.length * size * 0.7;
  }
}

export function fitFontSizeToWidth(
  text: string,
  preferredSize: number,
  maxWidth: number,
  font: PDFFont,
  chars?: Set<number>,
  minSize = 7
): number {
  let size = preferredSize;
  while (size > minSize && measureTextWidth(text, font, size, chars) > maxWidth) {
    size = Math.max(minSize, Number((size - 0.5).toFixed(2)));
  }
  return size;
}

export function wrapTextLines(
  text: string,
  maxWidth: number,
  font: PDFFont,
  size: number,
  chars?: Set<number>
): string[] {
  const safe = sanitizeTextForFont(text, chars);
  const rawLines = safe.split('\n');
  const out: string[] = [];

  for (const rawLine of rawLines) {
    if (!rawLine) {
      out.push('');
      continue;
    }
    let current = '';
    for (const ch of Array.from(rawLine)) {
      const candidate = current + ch;
      if (measureTextWidth(candidate, font, size, chars) > maxWidth && current.length > 0) {
        out.push(current);
        current = ch;
      } else {
        current = candidate;
      }
    }
    if (current) out.push(current);
  }
  return out.length > 0 ? out : [''];
}

export function drawTextTop(
  page: PDFPage,
  text: string,
  x: number,
  topBaselineY: number,
  options: {
    font: PDFFont;
    size: number;
    color?: ReturnType<typeof rgb>;
    chars?: Set<number>;
    bold?: boolean;
  }
): void {
  const safe = sanitizeTextForFont(text, options.chars).replace(/\n/g, ' ');
  if (!safe) return;
  const color = options.color ?? COLOR_BLACK;
  if (options.bold) {
    page.pushOperators(
      setTextRenderingMode(TextRenderingMode.FillAndOutline),
      setLineWidth(Math.max(0.18, Number((options.size * 0.025).toFixed(3)))),
      setStrokingColor(color)
    );
  }
  page.drawText(safe, {
    x,
    y: A4_HEIGHT - topBaselineY,
    size: options.size,
    font: options.font,
    color,
  });
  if (options.bold) {
    page.pushOperators(setTextRenderingMode(TextRenderingMode.Fill));
  }
}

export function drawLineTop(
  page: PDFPage,
  x1: number,
  topY1: number,
  x2: number,
  topY2: number,
  thickness = 0.6,
  color = COLOR_BORDER
): void {
  page.drawLine({
    start: { x: x1, y: A4_HEIGHT - topY1 },
    end: { x: x2, y: A4_HEIGHT - topY2 },
    thickness,
    color,
  });
}

export function drawRectTop(
  page: PDFPage,
  x: number,
  topY: number,
  width: number,
  height: number,
  options?: {
    color?: ReturnType<typeof rgb>;
    borderColor?: ReturnType<typeof rgb>;
    borderWidth?: number;
  }
): void {
  page.drawRectangle({
    x,
    y: A4_HEIGHT - topY - height,
    width,
    height,
    color: options?.color,
    borderColor: options?.borderColor,
    borderWidth: options?.borderWidth,
  });
}

export function decodeImageDataUrl(
  dataUrl: string | null | undefined
): { mime: 'image/png' | 'image/jpeg'; bytes: Uint8Array } | null {
  if (!dataUrl || typeof dataUrl !== 'string') return null;
  const match = dataUrl.match(/^data:(image\/(?:png|jpeg|jpg));base64,([A-Za-z0-9+/=\s]+)$/i);
  if (!match) return null;
  const rawMime = match[1].toLowerCase();
  const mime: 'image/png' | 'image/jpeg' = rawMime === 'image/png' ? 'image/png' : 'image/jpeg';
  try {
    const bin = atob(match[2].replace(/\s+/g, ''));
    const bytes = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) {
      bytes[i] = bin.charCodeAt(i);
    }
    return bytes.byteLength > 0 ? { mime, bytes } : null;
  } catch {
    return null;
  }
}

export async function embedSealImageInPdf(
  doc: PDFDocument,
  sealDataUrl: string | null | undefined
): Promise<PDFImage | null> {
  const decoded = decodeImageDataUrl(sealDataUrl);
  if (!decoded) return null;
  try {
    return decoded.mime === 'image/png'
      ? await doc.embedPng(decoded.bytes)
      : await doc.embedJpg(decoded.bytes);
  } catch {
    return null;
  }
}

export function drawVectorQrCodePdfCoords(
  page: PDFPage,
  value: string,
  x: number,
  bottomY: number,
  sizePt: number
): void {
  const cleanValue = (value || '').trim();
  if (!cleanValue) return;

  const qr = QRCode.create(cleanValue, { errorCorrectionLevel: 'M' });
  const moduleCount = qr.modules.size;
  const quiet = 2;
  const totalUnits = moduleCount + quiet * 2;
  const cellSize = sizePt / totalUnits;

  page.drawRectangle({
    x,
    y: bottomY,
    width: sizePt,
    height: sizePt,
    color: COLOR_WHITE,
    borderColor: COLOR_BORDER,
    borderWidth: 0.5,
  });

  for (let row = 0; row < moduleCount; row++) {
    let col = 0;
    while (col < moduleCount) {
      if (!qr.modules.get(row, col)) {
        col++;
        continue;
      }
      let runEnd = col + 1;
      while (runEnd < moduleCount && qr.modules.get(row, runEnd)) {
        runEnd++;
      }
      const rx = x + (col + quiet) * cellSize;
      const ry = bottomY + sizePt - (row + quiet + 1) * cellSize;
      const rw = (runEnd - col) * cellSize;
      page.drawRectangle({
        x: rx,
        y: ry,
        width: rw,
        height: cellSize,
        color: COLOR_BLACK,
      });
      col = runEnd;
    }
  }
}

export function drawVectorQrCodeTop(
  page: PDFPage,
  value: string,
  x: number,
  topY: number,
  sizePt: number,
  caption?: string,
  captionFont?: { font: PDFFont; chars?: Set<number> }
): void {
  const cleanValue = (value || '').trim();
  if (!cleanValue) return;

  drawVectorQrCodePdfCoords(page, cleanValue, x, A4_HEIGHT - topY - sizePt, sizePt);

  if (caption && captionFont) {
    const capSize = 6.8;
    const w = measureTextWidth(caption, captionFont.font, capSize, captionFont.chars);
    const cx = x + Math.max(0, (sizePt - w) / 2);
    drawTextTop(page, caption, cx, topY + sizePt + 9, {
      font: captionFont.font,
      size: capSize,
      color: COLOR_MUTED,
      chars: captionFont.chars,
    });
  }
}

export class MonochromeVectorComposer {
  readonly doc: PDFDocument;
  readonly fonts: EmbeddedPdfFonts;
  readonly pages: PDFPage[] = [];
  private readonly docSubtitle: string;
  cursorY = TOP_Y;

  constructor(doc: PDFDocument, fonts: EmbeddedPdfFonts, docSubtitle: string) {
    this.doc = doc;
    this.fonts = fonts;
    this.docSubtitle = docSubtitle;
    this.addPage();
  }

  get page(): PDFPage {
    return this.pages[this.pages.length - 1];
  }

  addPage(): void {
    const page = this.doc.addPage([A4_WIDTH, A4_HEIGHT]);
    this.pages.push(page);

    if (this.pages.length === 1) {
      drawLineTop(page, MARGIN_X, 28, A4_WIDTH - MARGIN_X, 28, 1.4, COLOR_BLACK);
      this.cursorY = TOP_Y;
    } else {
      drawLineTop(page, MARGIN_X, 28, A4_WIDTH - MARGIN_X, 28, 0.8, COLOR_BLACK);
      drawTextTop(page, this.docSubtitle, MARGIN_X, 42, {
        font: this.fonts.regular,
        size: 8.5,
        color: COLOR_MUTED,
        chars: this.fonts.regularChars,
      });
      drawLineTop(page, MARGIN_X, 48, A4_WIDTH - MARGIN_X, 48, 0.5, COLOR_HAIRLINE);
      this.cursorY = 66;
    }
  }

  ensureSpace(heightNeeded: number): void {
    if (this.cursorY + heightNeeded > MAX_TOP_Y) {
      this.addPage();
    }
  }

  async finalizeBytes(): Promise<Uint8Array> {
    const total = this.pages.length;
    const footerLineY = A4_HEIGHT - FOOTER_H;
    const footerTextY = footerLineY + 18;

    this.pages.forEach((p, idx) => {
      drawLineTop(p, MARGIN_X, footerLineY, A4_WIDTH - MARGIN_X, footerLineY, 0.5, COLOR_BORDER);
      drawTextTop(p, '©Kenki Sekihara All Rights Reserved.', MARGIN_X, footerTextY, {
        font: this.fonts.regular,
        size: 8,
        color: COLOR_MUTED,
        chars: this.fonts.regularChars,
      });
      const pageLabel = `${idx + 1} / ${total}`;
      const labelW = measureTextWidth(pageLabel, this.fonts.regular, 8, this.fonts.regularChars);
      drawTextTop(p, pageLabel, A4_WIDTH - MARGIN_X - labelW, footerTextY, {
        font: this.fonts.regular,
        size: 8,
        color: COLOR_MUTED,
        chars: this.fonts.regularChars,
      });
    });

    return this.doc.save();
  }
}

export function formatCurrencySimple(amount: number, currency: SupportedCurrency): string {
  const safe = Number.isFinite(amount) ? Math.max(0, Math.round(amount)) : 0;
  if (currency === 'usd') {
    return `$${safe.toLocaleString('en-US')}`;
  }
  return `¥${safe.toLocaleString('en-US')}`;
}

export function formatDateYmdJa(iso: string | null | undefined): string {
  if (!iso) return '—';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso.slice(0, 10) || '—';
  return d.toLocaleDateString('ja-JP', {
    timeZone: 'Asia/Tokyo',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  });
}

export function formatDateTimeJa(iso: string | null | undefined): string {
  if (!iso) return '—';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso;
  return d.toLocaleString('ja-JP', {
    timeZone: 'Asia/Tokyo',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    hour12: false,
  });
}

export function computeTaxBreakdown(
  grossAmount: number,
  taxRatePercent: number
): { netAmount: number; taxAmount: number; rate: number } {
  if (!taxRatePercent || taxRatePercent <= 0) {
    return { netAmount: grossAmount, taxAmount: 0, rate: 0 };
  }
  const taxAmount = Math.floor((grossAmount * taxRatePercent) / (100 + taxRatePercent));
  return {
    netAmount: grossAmount - taxAmount,
    taxAmount,
    rate: taxRatePercent,
  };
}

export interface ReceiptPdfPayload {
  receiptNumber: string;
  issueDateIso: string;
  addressee: string;
  amount: number;
  currency: SupportedCurrency;
  taxRatePercent: number;
  itemName: string;
  surveyTitle: string;
  responseId: string;
  paymentIntentId?: string | null;
  issuer?: ReceiptIssuerInfo | null;
}

export async function buildReceiptPdfBytes(
  input: ReceiptPdfPayload,
  fontBuffers: PdfFontBuffers
): Promise<Uint8Array> {
  const { doc, fonts } = await createMonochromePdfDoc(fontBuffers);
  doc.setTitle(`領収書 — ${input.receiptNumber}`);
  doc.setSubject(input.receiptNumber);
  doc.setKeywords([`kikuform-qr:${input.receiptNumber}`, 'kikuform-type:receipt']);
  const composer = new MonochromeVectorComposer(
    doc,
    fonts,
    `領収書 — ${input.receiptNumber}`
  );
  const page = composer.page;
  const issuer = input.issuer ?? {
    name: '関原賢樹　集計システム',
    address: '',
    phone: '',
    registrationNumber: '',
  };
  const issuerDisplayName = (issuer.name || '関原賢樹　集計システム').trim();
  const breakdown = computeTaxBreakdown(input.amount, input.taxRatePercent);
  const issueDateStr = formatDateYmdJa(input.issueDateIso);

  // Subtitle row
  drawTextTop(page, `${issuerDisplayName}  ｜  電子領収書`, MARGIN_X, 46, {
    font: fonts.regular,
    size: 8.5,
    color: COLOR_MUTED,
    chars: fonts.regularChars,
  });
  drawLineTop(page, MARGIN_X, 54, A4_WIDTH - MARGIN_X, 54, 0.5, COLOR_HAIRLINE);

  // Title + Right-aligned No./Date + QR Code for Receipt Number
  const qrSize = 60;
  const qrX = A4_WIDTH - MARGIN_X - qrSize;
  const qrTopY = 70;
  drawVectorQrCodeTop(page, input.receiptNumber, qrX, qrTopY, qrSize, '領収書番号QR', {
    font: fonts.regular,
    chars: fonts.regularChars,
  });

  const titleText = '領　収　書';
  drawTextTop(page, titleText, MARGIN_X, 98, {
    font: fonts.regular,
    size: 22,
    color: COLOR_BLACK,
    chars: fonts.regularChars,
    bold: true,
  });
  const titleRight = MARGIN_X + measureTextWidth(titleText, fonts.regular, 22, fonts.regularChars);
  const metaMaxW = Math.max(120, qrX - 16 - (titleRight + 16));

  const noText = `No. ${input.receiptNumber}`;
  const dateText = `発行日: ${issueDateStr}`;
  const noSize = fitFontSizeToWidth(noText, 9.5, metaMaxW, fonts.regular, fonts.regularChars, 7);
  const dateSize = fitFontSizeToWidth(dateText, 9, metaMaxW, fonts.regular, fonts.regularChars, 7);
  const noW = measureTextWidth(noText, fonts.regular, noSize, fonts.regularChars);
  const dateW = measureTextWidth(dateText, fonts.regular, dateSize, fonts.regularChars);
  drawTextTop(page, noText, qrX - 12 - noW, 84, {
    font: fonts.regular,
    size: noSize,
    color: COLOR_BLACK,
    chars: fonts.regularChars,
    bold: true,
  });
  drawTextTop(page, dateText, qrX - 12 - dateW, 100, {
    font: fonts.regular,
    size: dateSize,
    color: COLOR_DARK,
    chars: fonts.regularChars,
  });

  // Addressee (宛名)
  const addresseeTopY = 162;
  const rawAddressee = (input.addressee || '').trim().slice(0, 48);
  const addresseeText = rawAddressee ? `${rawAddressee}　様` : 'お客様　様';
  const addrSize = fitFontSizeToWidth(
    addresseeText,
    14,
    CONTENT_W - 24,
    fonts.regular,
    fonts.regularChars,
    10
  );
  drawTextTop(page, addresseeText, MARGIN_X, addresseeTopY, {
    font: fonts.regular,
    size: addrSize,
    color: COLOR_BLACK,
    chars: fonts.regularChars,
    bold: true,
  });
  const addrW = measureTextWidth(addresseeText, fonts.regular, addrSize, fonts.regularChars);
  const underlineEnd = Math.min(A4_WIDTH - MARGIN_X, Math.max(MARGIN_X + 240, MARGIN_X + addrW + 24));
  drawLineTop(page, MARGIN_X, addresseeTopY + 8, underlineEnd, addresseeTopY + 8, 1, COLOR_BLACK);

  // Amount Box (純白黒・シンプル)
  const amtBoxTop = 194;
  const amtBoxH = 66;
  drawRectTop(page, MARGIN_X, amtBoxTop, CONTENT_W, amtBoxH, {
    color: COLOR_TINT,
    borderColor: COLOR_BLACK,
    borderWidth: 1.2,
  });
  drawTextTop(page, '領収金額（税込）', MARGIN_X + 18, amtBoxTop + 26, {
    font: fonts.regular,
    size: 10,
    color: COLOR_DARK,
    chars: fonts.regularChars,
    bold: true,
  });
  const formattedAmount = `${formatCurrencySimple(input.amount, input.currency)}-`;
  const amtSize = fitFontSizeToWidth(
    formattedAmount,
    24,
    CONTENT_W - 160,
    fonts.regular,
    fonts.regularChars,
    14
  );
  const amtTextW = measureTextWidth(formattedAmount, fonts.regular, amtSize, fonts.regularChars);
  drawTextTop(page, formattedAmount, A4_WIDTH - MARGIN_X - 20 - amtTextW, amtBoxTop + 48, {
    font: fonts.regular,
    size: amtSize,
    color: COLOR_BLACK,
    chars: fonts.regularChars,
    bold: true,
  });

  // Tadashigaki (但し書き)
  let curY = amtBoxTop + amtBoxH + 26;
  const tadashiLines = wrapTextLines(
    `但し、${input.itemName || input.surveyTitle || 'オンライン申請・利用料'} として`,
    CONTENT_W - 8,
    fonts.regular,
    10.5,
    fonts.regularChars
  ).slice(0, 2);
  for (const line of tadashiLines) {
    drawTextTop(page, line, MARGIN_X + 4, curY, {
      font: fonts.regular,
      size: 10.5,
      color: COLOR_BLACK,
      chars: fonts.regularChars,
    });
    curY += 16;
  }
  drawTextTop(page, '上記正に領収いたしました。', MARGIN_X + 4, curY + 2, {
    font: fonts.regular,
    size: 9.5,
    color: COLOR_MUTED,
    chars: fonts.regularChars,
  });
  curY += 26;

  // Details table (純白黒罫線)
  const valColW = CONTENT_W - 148;
  const details: Array<{ label: string; value: string }> = [
    {
      label: '対象フォーム',
      value:
        wrapTextLines(
          input.surveyTitle || 'オンラインフォーム',
          valColW,
          fonts.regular,
          9.5,
          fonts.regularChars
        )[0] || '',
    },
    {
      label: '税抜金額',
      value: formatCurrencySimple(breakdown.netAmount, input.currency),
    },
    {
      label: `消費税等 (${breakdown.rate}%)`,
      value: formatCurrencySimple(breakdown.taxAmount, input.currency),
    },
    {
      label: '決済方法',
      value: 'クレジットカード / オンライン決済',
    },
    {
      label: '受付番号',
      value: input.responseId,
    },
    {
      label: '取引ID',
      value: input.paymentIntentId || input.receiptNumber,
    },
  ];

  const rowH = 25;
  const tableH = details.length * rowH;
  drawRectTop(page, MARGIN_X, curY, CONTENT_W, tableH, {
    color: COLOR_WHITE,
    borderColor: COLOR_BORDER,
    borderWidth: 0.7,
  });

  details.forEach((row, idx) => {
    const rTop = curY + idx * rowH;
    const textBase = rTop + 16;
    drawTextTop(page, row.label, MARGIN_X + 14, textBase, {
      font: fonts.regular,
      size: 9,
      color: COLOR_MUTED,
      chars: fonts.regularChars,
      bold: true,
    });
    const valSize = fitFontSizeToWidth(
      row.value,
      9.5,
      valColW,
      fonts.regular,
      fonts.regularChars,
      7.2
    );
    drawTextTop(page, row.value, MARGIN_X + 135, textBase, {
      font: fonts.regular,
      size: valSize,
      color: COLOR_BLACK,
      chars: fonts.regularChars,
    });
    if (idx < details.length - 1) {
      drawLineTop(page, MARGIN_X, rTop + rowH, MARGIN_X + CONTENT_W, rTop + rowH, 0.4, COLOR_HAIRLINE);
    }
  });

  curY += tableH + 18;
  drawTextTop(
    page,
    '※ 本領収書は電子決済に基づき電子的記録として発行されたものであり、印紙税は課税されません。',
    MARGIN_X,
    curY,
    {
      font: fonts.regular,
      size: 8.2,
      color: COLOR_MUTED,
      chars: fonts.regularChars,
    }
  );

  // Issuer block (bottom-right monochrome box) + optional Electronic Seal & Signature stamp
  const [sealImg, sigImg] = await Promise.all([
    embedSealImageInPdf(doc, issuer.sealImageDataUrl),
    embedSealImageInPdf(doc, issuer.signatureImageDataUrl),
  ]);
  const hasStampVisual = Boolean(sealImg || sigImg);
  const sigZoneW = sigImg ? 166 : 0;
  const sealReserve = sealImg ? 74 : 14;
  const issuerBoxW =
    sealImg && sigImg
      ? Math.min(CONTENT_W, 446)
      : sigImg
        ? 382
        : sealImg
          ? 294
          : 264;
  const issuerBoxX = A4_WIDTH - MARGIN_X - issuerBoxW;
  const textWrapMaxW = sigImg
    ? Math.max(120, issuerBoxW - sigZoneW - sealReserve - 20)
    : sealImg
      ? issuerBoxW - sealReserve - 24
      : issuerBoxW - 28;
  const issuerLines: string[] = [issuerDisplayName];
  if (issuer.address) {
    issuerLines.push(
      ...wrapTextLines(issuer.address, textWrapMaxW, fonts.regular, 8.8, fonts.regularChars).slice(0, 2)
    );
  }
  if (issuer.phone) issuerLines.push(`TEL: ${issuer.phone}`);
  if (issuer.registrationNumber) {
    issuerLines.push(`登録番号: ${issuer.registrationNumber}`);
  }
  const issuerBoxH = Math.max(sigImg ? 110 : hasStampVisual ? 86 : 0, 34 + issuerLines.length * 15);
  const issuerTopY = Math.min(A4_HEIGHT - FOOTER_H - 20 - issuerBoxH, curY + 30);

  drawRectTop(page, issuerBoxX, issuerTopY, issuerBoxW, issuerBoxH, {
    color: COLOR_WHITE,
    borderColor: COLOR_BORDER,
    borderWidth: 0.7,
  });
  drawTextTop(page, '発行元', issuerBoxX + 14, issuerTopY + 18, {
    font: fonts.regular,
    size: 8,
    color: COLOR_MUTED,
    chars: fonts.regularChars,
    bold: true,
  });
  let iy = issuerTopY + 35;
  issuerLines.forEach((line, idx) => {
    const lineSize =
      idx === 0
        ? fitFontSizeToWidth(line, 10.5, textWrapMaxW, fonts.regular, fonts.regularChars, 8.5)
        : 8.8;
    drawTextTop(page, line, issuerBoxX + 14, iy, {
      font: fonts.regular,
      size: lineSize,
      color: idx === 0 ? COLOR_BLACK : COLOR_DARK,
      chars: fonts.regularChars,
      bold: idx === 0,
    });
    iy += 15;
  });

  if (sealImg) {
    const maxSealDim = 56;
    const ratio = Math.min(maxSealDim / sealImg.width, maxSealDim / sealImg.height);
    const drawW = sealImg.width * ratio;
    const drawH = sealImg.height * ratio;
    const sealX = issuerBoxX + issuerBoxW - drawW - 14;
    const sealTopY =
      issuer.sealPosition === 'top-right'
        ? issuerTopY + 12
        : issuerTopY + Math.max(12, (issuerBoxH - drawH) / 2);
    page.drawImage(sealImg, {
      x: sealX,
      y: A4_HEIGHT - sealTopY - drawH,
      width: drawW,
      height: drawH,
      opacity: 0.9,
    });
  }

  if (sigImg) {
    const zoneRight = issuerBoxX + issuerBoxW - sealReserve;
    const zoneLeft = zoneRight - sigZoneW;
    const sigLineTopY = issuerTopY + issuerBoxH - 21;
    drawLineTop(page, zoneLeft + 4, sigLineTopY, zoneRight - 4, sigLineTopY, 0.6, COLOR_BORDER);

    const sigCaption = '署名';
    const capW = measureTextWidth(sigCaption, fonts.regular, 6.8, fonts.regularChars);
    drawTextTop(page, sigCaption, zoneLeft + (sigZoneW - capW) / 2, sigLineTopY + 11, {
      font: fonts.regular,
      size: 6.8,
      color: COLOR_MUTED,
      chars: fonts.regularChars,
    });

    const maxSigW = 156;
    const maxSigH = Math.max(54, issuerBoxH - 36);
    const ratio = Math.min(maxSigW / sigImg.width, maxSigH / sigImg.height);
    const drawW = sigImg.width * ratio;
    const drawH = sigImg.height * ratio;
    const sigX = zoneLeft + (sigZoneW - drawW) / 2;
    const sigTopY = Math.max(issuerTopY + 10, sigLineTopY - drawH - 3);
    page.drawImage(sigImg, {
      x: sigX,
      y: A4_HEIGHT - sigTopY - drawH,
      width: drawW,
      height: drawH,
      opacity: 0.94,
    });
  }

  return composer.finalizeBytes();
}

function drawImageInVisualSlot(
  page: PDFPage,
  img: PDFImage,
  slot: {
    xRatio: number;
    yRatio: number;
    widthRatio: number;
    heightRatio: number;
  },
  options?: {
    opacity?: number;
    alignBottom?: boolean;
  }
): void {
  const crop = typeof page.getCropBox === 'function' ? page.getCropBox() : page.getMediaBox();
  const cx = crop.x ?? 0;
  const cy = crop.y ?? 0;
  const rawW = crop.width || page.getSize().width;
  const rawH = crop.height || page.getSize().height;
  const rot = ((page.getRotation().angle % 360) + 360) % 360;

  const visW = rot === 90 || rot === 270 ? rawH : rawW;
  const visH = rot === 90 || rot === 270 ? rawW : rawH;

  const boxVisW = Math.max(12, slot.widthRatio * visW);
  const boxVisH = Math.max(10, slot.heightRatio * visH);
  const ratio = Math.min(boxVisW / Math.max(1, img.width), boxVisH / Math.max(1, img.height));
  const drawVisW = img.width * ratio;
  const drawVisH = img.height * ratio;

  const vx = slot.xRatio * visW + (boxVisW - drawVisW) / 2;
  const vyTop =
    slot.yRatio * visH +
    (options?.alignBottom ? Math.max(0, boxVisH - drawVisH) : (boxVisH - drawVisH) / 2);
  const opacity = options?.opacity ?? 0.96;

  if (rot === 0) {
    page.drawImage(img, {
      x: cx + vx,
      y: cy + visH - vyTop - drawVisH,
      width: drawVisW,
      height: drawVisH,
      opacity,
    });
    return;
  }

  if (rot === 90) {
    // Viewer rotates +90 CW: visual +x -> raw +y, visual +y -> raw +x
    page.drawImage(img, {
      x: cx + vyTop + drawVisH,
      y: cy + vx,
      width: drawVisW,
      height: drawVisH,
      rotate: degrees(90),
      opacity,
    });
    return;
  }

  if (rot === 180) {
    page.drawImage(img, {
      x: cx + visW - vx,
      y: cy + vyTop + drawVisH,
      width: drawVisW,
      height: drawVisH,
      rotate: degrees(180),
      opacity,
    });
    return;
  }

  // rot === 270
  page.drawImage(img, {
    x: cx + visH - vyTop - drawVisH,
    y: cy + visW - vx,
    width: drawVisW,
    height: drawVisH,
    rotate: degrees(270),
    opacity,
  });
}

export async function stampContractPdfBytes(
  pdfBytes: Uint8Array,
  options: {
    fileId: string;
    qrValue?: string;
    sealImageDataUrl?: string | null;
    signatureImageDataUrl?: string | null;
    stampSeal?: boolean;
    sealPosition?: ReferenceSealPosition;
    signatureSlots?: PdfSignatureSlot[];
    respondentSignatures?: SignedPdfSignaturePlacement[];
  }
): Promise<Uint8Array> {
  try {
    const doc = await PDFDocument.load(pdfBytes, { ignoreEncryption: true });
    const pages = doc.getPages();
    if (pages.length === 0) return pdfBytes;

    const qrCodeValue = (options.qrValue || options.fileId || '').trim();
    doc.setSubject(qrCodeValue);
    doc.setKeywords([`kikuform-qr:${qrCodeValue}`, 'kikuform-type:contract']);

    // Always draw compact verification QR code on bottom-left of page 1
    const firstPage = pages[0];
    const firstSize = firstPage.getSize();
    const qrDim = Math.min(34, Math.max(24, firstSize.width * 0.06));
    drawVectorQrCodePdfCoords(firstPage, qrCodeValue, 16, 16, qrDim);

    const customSlots = Array.isArray(options.signatureSlots) ? options.signatureSlots : [];
    const customIssuerSealSlots = customSlots.filter((s) => s.kind === 'issuer_seal');
    const customIssuerSigSlots = customSlots.filter((s) => s.kind === 'issuer_signature');

    if (options.stampSeal && (options.sealImageDataUrl || options.signatureImageDataUrl)) {
      const [sealImg, sigImg] = await Promise.all([
        embedSealImageInPdf(doc, options.sealImageDataUrl),
        embedSealImageInPdf(doc, options.signatureImageDataUrl),
      ]);

      // 1) Draw issuer seal: use custom placed slots if configured, otherwise fallback corner preset
      if (sealImg) {
        if (customIssuerSealSlots.length > 0) {
          for (const slot of customIssuerSealSlots) {
            const p = pages[slot.pageIndex];
            if (!p) continue;
            drawImageInVisualSlot(p, sealImg, slot, { opacity: 0.9 });
          }
        }
      }

      // 2) Draw issuer signature: use custom placed slots if configured
      if (sigImg && customIssuerSigSlots.length > 0) {
        for (const slot of customIssuerSigSlots) {
          const p = pages[slot.pageIndex];
          if (!p) continue;
          drawImageInVisualSlot(p, sigImg, slot, { opacity: 0.95, alignBottom: true });
        }
      }

      // 3) Fallback corner preset for whichever issuer visual does not have custom slots
      const needFallbackSeal = Boolean(sealImg && customIssuerSealSlots.length === 0);
      const needFallbackSig = Boolean(sigImg && customIssuerSigSlots.length === 0);
      if (needFallbackSeal || needFallbackSig) {
        const position: ReferenceSealPosition = options.sealPosition ?? 'last-page-bottom-right';
        const targetIndices: number[] =
          position === 'all-pages-bottom-right'
            ? pages.map((_, idx) => idx)
            : position === 'first-page-top-right'
              ? [0]
              : [pages.length - 1];

        for (const pageIdx of targetIndices) {
          const p = pages[pageIdx];
          if (!p) continue;
          const { width, height } = p.getSize();
          const margin = 28;
          const minLeftX =
            pageIdx === 0 && position !== 'first-page-top-right' ? margin + qrDim + 12 : margin;
          let sealLeftX = width - margin;
          let sealBottomY =
            position === 'first-page-top-right' ? Math.max(margin, height - margin - 72) : margin;
          let sealH = 0;

          if (needFallbackSeal && sealImg) {
            const maxSealDim = Math.min(68, Math.max(44, width * 0.115));
            const ratio = Math.min(maxSealDim / sealImg.width, maxSealDim / sealImg.height);
            const drawW = sealImg.width * ratio;
            const drawH = sealImg.height * ratio;
            sealH = drawH;
            const x = Math.max(minLeftX, width - drawW - margin);
            const y =
              position === 'first-page-top-right'
                ? Math.max(margin, height - drawH - margin)
                : margin;
            sealBottomY = y;
            p.drawImage(sealImg, {
              x,
              y,
              width: drawW,
              height: drawH,
              opacity: 0.9,
            });
            sealLeftX = x - 14;
          }

          if (needFallbackSig && sigImg) {
            const maxSigW = Math.min(220, Math.max(130, width * 0.3));
            const maxSigH = Math.min(78, Math.max(48, height * 0.095));
            const ratio = Math.min(maxSigW / sigImg.width, maxSigH / sigImg.height);
            const drawW = sigImg.width * ratio;
            const drawH = sigImg.height * ratio;
            const lineW = Math.min(Math.max(drawW + 24, 150), Math.max(110, sealLeftX - minLeftX));
            const lineX2 = sealLeftX;
            const lineX1 = Math.max(minLeftX, lineX2 - lineW);
            const baseLineY =
              position === 'first-page-top-right'
                ? Math.max(margin, Math.min(sealBottomY, height - drawH - margin - 6))
                : margin + 4;

            p.drawLine({
              start: { x: lineX1, y: baseLineY },
              end: { x: lineX2, y: baseLineY },
              thickness: 0.65,
              color: COLOR_BORDER,
            });

            const sigX = lineX1 + Math.max(0, (lineX2 - lineX1 - drawW) / 2);
            const sigY = needFallbackSeal && sealH > drawH ? baseLineY + 3 : baseLineY + 3;
            p.drawImage(sigImg, {
              x: sigX,
              y: sigY,
              width: drawW,
              height: drawH,
              opacity: 0.94,
            });
          }
        }
      }
    }

    // 4) Stamp respondent direct PDF signatures cleanly onto exact target pages/slots
    if (Array.isArray(options.respondentSignatures) && options.respondentSignatures.length > 0) {
      const embeddedCache = new Map<string, PDFImage | null>();
      for (const sigPlacement of options.respondentSignatures) {
        const p = pages[sigPlacement.pageIndex];
        if (!p) continue;
        let embedded = embeddedCache.get(sigPlacement.imageDataUrl);
        if (embedded === undefined) {
          embedded = await embedSealImageInPdf(doc, sigPlacement.imageDataUrl);
          embeddedCache.set(sigPlacement.imageDataUrl, embedded);
        }
        if (!embedded) continue;
        drawImageInVisualSlot(p, embedded, sigPlacement, {
          opacity: 0.98,
          alignBottom: false,
        });
      }
    }

    return await doc.save();
  } catch {
    return pdfBytes;
  }
}
