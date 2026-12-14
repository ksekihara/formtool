import type { ReceiptIssuerInfo, SupportedCurrency } from '../types/survey.js';

export interface ServerReceiptPdfInput {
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

const utf8Encoder = new TextEncoder();

function encodeUtf16BeHex(text: string): string {
  let hex = '<';
  for (let i = 0; i < text.length; i++) {
    const code = text.charCodeAt(i);
    // Normalize half-width katakana or unexpected control chars safely
    const safe = code < 0x20 ? 0x20 : code;
    hex += safe.toString(16).toUpperCase().padStart(4, '0');
  }
  hex += '>';
  return hex;
}

function escapePdfAscii(text: string): string {
  return text
    .replace(/[^\x20-\x7e]/g, '?')
    .replace(/\\/g, '\\\\')
    .replace(/\(/g, '\\(')
    .replace(/\)/g, '\\)');
}

function formatMoneyAscii(amount: number, currency: SupportedCurrency): string {
  const safe = Number.isFinite(amount) ? Math.max(0, Math.round(amount)) : 0;
  if (currency === 'usd') {
    return `$${safe.toLocaleString('en-US')}`;
  }
  return `JPY ${safe.toLocaleString('en-US')}-`;
}

function formatMoneyJa(amount: number, currency: SupportedCurrency): string {
  const safe = Number.isFinite(amount) ? Math.max(0, Math.round(amount)) : 0;
  if (currency === 'usd') {
    return `$${safe.toLocaleString('en-US')}`;
  }
  return `￥${safe.toLocaleString('en-US')}-`;
}

function formatDateYmd(iso: string): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso.slice(0, 10) || '-';
  return d.toLocaleDateString('ja-JP', {
    timeZone: 'Asia/Tokyo',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  });
}

function wrapByWidth(text: string, maxUnits: number): string[] {
  const cleaned = text.replace(/[\r\n]+/g, ' ').trim();
  if (!cleaned) return [''];
  const lines: string[] = [];
  let cur = '';
  let curWidth = 0;
  for (const ch of Array.from(cleaned)) {
    const w = ch.charCodeAt(0) <= 0x7f ? 0.55 : 1;
    if (curWidth + w > maxUnits && cur.length > 0) {
      lines.push(cur);
      cur = ch;
      curWidth = w;
    } else {
      cur += ch;
      curWidth += w;
    }
  }
  if (cur) lines.push(cur);
  return lines;
}

function computeTaxBreakdown(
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

export function generateReceiptPdfBytes(input: ServerReceiptPdfInput): Uint8Array {
  const issuer = input.issuer ?? {
    name: '関原賢樹　統計システム',
    address: '',
    phone: '',
    registrationNumber: '',
  };
  const breakdown = computeTaxBreakdown(input.amount, input.taxRatePercent);
  const issueDateStr = formatDateYmd(input.issueDateIso);
  const addresseeText = `${(input.addressee || 'お客様').slice(0, 48)}　様`;

  const ops: string[] = [];
  const drawJp = (x: number, y: number, size: number, text: string, rgb = '0.06 0.09 0.16') => {
    ops.push(`BT ${rgb} rg /F1 ${size} Tf 1 0 0 1 ${x} ${y} Tm ${encodeUtf16BeHex(text)} Tj ET`);
  };
  const drawAscii = (
    x: number,
    y: number,
    size: number,
    text: string,
    bold = false,
    rgb = '0.06 0.09 0.16'
  ) => {
    const font = bold ? '/F3' : '/F2';
    ops.push(`BT ${rgb} rg ${font} ${size} Tf 1 0 0 1 ${x} ${y} Tm (${escapePdfAscii(text)}) Tj ET`);
  };
  const drawLine = (x1: number, y1: number, x2: number, y2: number, width = 1, rgb = '0.79 0.84 0.88') => {
    ops.push(`q ${width} w ${rgb} RG ${x1} ${y1} m ${x2} ${y2} l S Q`);
  };
  const drawRect = (
    x: number,
    y: number,
    w: number,
    h: number,
    fillRgb?: string,
    strokeRgb?: string,
    lineWidth = 1
  ) => {
    ops.push('q');
    if (fillRgb) ops.push(`${fillRgb} rg`);
    if (strokeRgb) ops.push(`${lineWidth} w ${strokeRgb} RG`);
    const mode = fillRgb && strokeRgb ? 'B' : fillRgb ? 'f' : 'S';
    ops.push(`${x} ${y} ${w} ${h} re ${mode} Q`);
  };

  // Top HARP Navy header bar (A4 = 595 x 842 pt)
  drawRect(0, 834, 595, 8, '0.043 0.290 0.545');
  drawJp(46, 804, 9.5, '関原賢樹　統計システム  ｜  電子領収書', '0.043 0.290 0.545');
  drawLine(46, 792, 549, 792, 0.8, '0.79 0.84 0.88');

  // Document Title + Receipt No. / Issue Date
  drawJp(46, 748, 22, '領　収　書', '0.06 0.09 0.16');
  drawAscii(365, 764, 9.5, `No. ${input.receiptNumber}`, true, '0.28 0.34 0.42');
  drawJp(365, 748, 9.5, `発行日: ${issueDateStr}`, '0.28 0.34 0.42');

  // Addressee (宛名)
  drawJp(46, 694, 15, addresseeText, '0.06 0.09 0.16');
  drawLine(46, 684, 340, 684, 1.2, '0.06 0.09 0.16');

  // Amount highlight box (金額)
  drawRect(46, 592, 503, 72, '0.949 0.961 0.973', '0.043 0.290 0.545', 1.4);
  drawJp(62, 642, 10.5, '領収金額（税込）', '0.28 0.34 0.42');
  drawJp(235, 608, 24, formatMoneyJa(input.amount, input.currency), '0.06 0.09 0.16');

  // Tadashigaki (但し書き)
  const itemLines = wrapByWidth(
    `但し、${input.itemName || input.surveyTitle || 'オンライン申請・利用料'} として`,
    44
  ).slice(0, 2);
  let ty = 562;
  for (const line of itemLines) {
    drawJp(48, ty, 11, line, '0.12 0.16 0.23');
    ty -= 17;
  }
  drawJp(48, ty - 2, 10, '上記正に領収いたしました。', '0.28 0.34 0.42');

  // Tax & Payment breakdown box
  const boxTop = 502;
  const boxH = 178;
  drawRect(46, boxTop - boxH, 503, boxH, '1 1 1', '0.79 0.84 0.88', 1);

  const detailRows: { label: string; value: string; ascii?: boolean }[] = [
    {
      label: '対象フォーム',
      value: wrapByWidth(input.surveyTitle || 'オンラインフォーム', 32)[0] || '',
    },
    {
      label: '税抜金額',
      value: formatMoneyAscii(breakdown.netAmount, input.currency),
      ascii: true,
    },
    {
      label: `消費税等 (${breakdown.rate}%)`,
      value: formatMoneyAscii(breakdown.taxAmount, input.currency),
      ascii: true,
    },
    {
      label: '決済方法',
      value: 'クレジットカード / オンライン決済（Stripe）',
    },
    {
      label: '受付番号',
      value: input.responseId,
      ascii: true,
    },
    {
      label: '取引ID',
      value: input.paymentIntentId || input.receiptNumber,
      ascii: true,
    },
  ];

  let rowY = boxTop - 25;
  for (let i = 0; i < detailRows.length; i++) {
    const r = detailRows[i];
    drawJp(62, rowY, 9.5, r.label, '0.35 0.42 0.51');
    if (r.ascii) {
      drawAscii(185, rowY, 9.5, r.value, false, '0.06 0.09 0.16');
    } else {
      drawJp(185, rowY, 9.5, r.value, '0.06 0.09 0.16');
    }
    if (i < detailRows.length - 1) {
      drawLine(58, rowY - 8, 537, rowY - 8, 0.5, '0.90 0.93 0.95');
    }
    rowY -= 25;
  }

  drawJp(
    46,
    298,
    8.5,
    '※ 本領収書は電子決済に基づき電子的記録として発行されたものであり、印紙税は課税されません。',
    '0.39 0.45 0.55'
  );

  // Issuer block (発行元)
  const issuerLines: string[] = [issuer.name || '関原賢樹　統計システム'];
  if (issuer.address) {
    issuerLines.push(...wrapByWidth(issuer.address, 26).slice(0, 2));
  }
  if (issuer.phone) issuerLines.push(`TEL: ${issuer.phone}`);
  if (issuer.registrationNumber) {
    issuerLines.push(`登録番号: ${issuer.registrationNumber}`);
  }

  const issuerBoxH = 34 + issuerLines.length * 16;
  const issuerBottomY = Math.max(96, 266 - issuerBoxH);
  drawRect(275, issuerBottomY, 274, issuerBoxH, '0.973 0.980 0.988', '0.79 0.84 0.88', 1);
  drawJp(291, issuerBottomY + issuerBoxH - 18, 8.5, '発行元', '0.39 0.45 0.55');
  let iy = issuerBottomY + issuerBoxH - 36;
  issuerLines.forEach((line, idx) => {
    drawJp(
      291,
      iy,
      idx === 0 ? 11 : 9,
      line,
      idx === 0 ? '0.06 0.09 0.16' : '0.22 0.28 0.36'
    );
    iy -= 16;
  });

  // Footer
  drawLine(46, 62, 549, 62, 0.8, '0.79 0.84 0.88');
  drawAscii(46, 44, 8.5, '(C) Kenki Sekihara All Rights Reserved', false, '0.39 0.45 0.55');
  drawAscii(515, 44, 8.5, '1 / 1', false, '0.39 0.45 0.55');

  const contentStream = ops.join('\n');
  const contentBytes = utf8Encoder.encode(contentStream);

  const objects: string[] = [
    '1 0 obj\n<< /Type /Catalog /Pages 2 0 R >>\nendobj\n',
    '2 0 obj\n<< /Type /Pages /Kids [3 0 R] /Count 1 >>\nendobj\n',
    '3 0 obj\n<< /Type /Page /Parent 2 0 R /MediaBox [0 0 595 842] /Resources << /Font << /F1 4 0 R /F2 5 0 R /F3 6 0 R >> >> /Contents 7 0 R >>\nendobj\n',
    '4 0 obj\n<< /Type /Font /Subtype /Type0 /BaseFont /HeiseiKakuGo-W5 /Encoding /UniJIS-UTF16-H /DescendantFonts [8 0 R] >>\nendobj\n',
    '5 0 obj\n<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>\nendobj\n',
    '6 0 obj\n<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica-Bold >>\nendobj\n',
    `7 0 obj\n<< /Length ${contentBytes.byteLength} >>\nstream\n${contentStream}\nendstream\nendobj\n`,
    '8 0 obj\n<< /Type /Font /Subtype /CIDFontType0 /BaseFont /HeiseiKakuGo-W5 /CIDSystemInfo << /Registry (Adobe) /Ordering (Japan1) /Supplement 2 >> /FontDescriptor 9 0 R /DW 1000 /W [ 1 95 500 231 632 500 ] >>\nendobj\n',
    '9 0 obj\n<< /Type /FontDescriptor /FontName /HeiseiKakuGo-W5 /Flags 6 /FontBBox [-92 -250 1010 922] /ItalicAngle 0 /Ascent 720 /Descent -280 /CapHeight 720 /StemV 80 >>\nendobj\n',
  ];

  const header = '%PDF-1.4\n';
  const chunks: Uint8Array[] = [utf8Encoder.encode(header)];
  let offset = chunks[0].byteLength;
  const offsets: number[] = [0];

  for (const obj of objects) {
    offsets.push(offset);
    const bytes = utf8Encoder.encode(obj);
    chunks.push(bytes);
    offset += bytes.byteLength;
  }

  const xrefOffset = offset;
  const xrefLines = [`xref\n0 ${objects.length + 1}\n0000000000 65535 f \n`];
  for (let i = 1; i < offsets.length; i++) {
    xrefLines.push(`${String(offsets[i]).padStart(10, '0')} 00000 n \n`);
  }
  const trailer = `trailer\n<< /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${xrefOffset}\n%%EOF\n`;
  chunks.push(utf8Encoder.encode(xrefLines.join('') + trailer));

  const totalLen = chunks.reduce((acc, c) => acc + c.byteLength, 0);
  const out = new Uint8Array(totalLen);
  let pos = 0;
  for (const c of chunks) {
    out.set(c, pos);
    pos += c.byteLength;
  }
  return out;
}
