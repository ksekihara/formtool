import type {
  Question,
  ReceiptIssuerInfo,
  ResponsePaymentSummary,
  SupportedCurrency,
  SurveyReferenceFile,
  SurveyResponseRecord,
} from '../types/survey.js';
import { buildReceiptPdfBytes, type PdfFontBuffers } from './pdfCore.js';
import { generateResponseCopyPdfBytes } from './pdfExport.js';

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
  publicOrigin?: string | null;
}

const FONT_FALLBACK_URL =
  'https://fonts.gstatic.com/s/bizudpgothic/v16/hES36X5pHAIBjmS84VL0Bue83nU.ttf';

let cachedFontBuffers: Promise<PdfFontBuffers> | null = null;

async function readFontFromNodeDisk(fileName: string): Promise<Uint8Array | null> {
  if (typeof process === 'undefined' || !process.versions?.node) {
    return null;
  }
  try {
    const fs = await import('node:fs/promises');
    const path = await import('node:path');
    const candidates = [
      path.resolve(process.cwd(), 'public', 'fonts', fileName),
      path.resolve(process.cwd(), 'dist', 'fonts', fileName),
    ];
    for (const candidate of candidates) {
      try {
        const buf = await fs.readFile(candidate);
        return new Uint8Array(buf.buffer, buf.byteOffset, buf.byteLength);
      } catch {
        // try next
      }
    }
  } catch {
    // not in Node runtime
  }
  return null;
}

async function fetchFontFromUrls(urls: string[]): Promise<Uint8Array> {
  let lastErr: unknown = null;
  for (const url of urls) {
    try {
      const res = await fetch(url);
      if (res.ok) {
        return new Uint8Array(await res.arrayBuffer());
      }
      lastErr = new Error(`HTTP ${res.status}`);
    } catch (err) {
      lastErr = err;
    }
  }
  throw lastErr instanceof Error ? lastErr : new Error('PDFフォントの取得に失敗しました。');
}

export async function loadServerFontBuffers(publicOrigin?: string | null): Promise<PdfFontBuffers> {
  if (!cachedFontBuffers) {
    cachedFontBuffers = (async () => {
      const diskReg = await readFontFromNodeDisk('BIZUDPGothic-Regular.ttf');
      if (diskReg) {
        return { regular: diskReg };
      }

      const cleanOrigin = publicOrigin ? publicOrigin.replace(/\/+$/, '') : '';
      const regUrls = [
        ...(cleanOrigin ? [`${cleanOrigin}/fonts/BIZUDPGothic-Regular.ttf`] : []),
        FONT_FALLBACK_URL,
      ];
      const regular = await fetchFontFromUrls(regUrls);
      return { regular };
    })().catch((err) => {
      cachedFontBuffers = null;
      throw err;
    });
  }
  return cachedFontBuffers;
}

export async function generateReceiptPdfBytes(input: ServerReceiptPdfInput): Promise<Uint8Array> {
  const fonts = await loadServerFontBuffers(input.publicOrigin);
  return buildReceiptPdfBytes(input, fonts);
}

export async function generateServerResponseCopyPdfBytes(params: {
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
  publicOrigin?: string | null;
}): Promise<Uint8Array> {
  const fonts = await loadServerFontBuffers(params.publicOrigin);
  return generateResponseCopyPdfBytes(
    {
      survey: params.survey,
      response: params.response,
      payment: params.payment,
      issuer: params.issuer,
      referenceFiles: params.referenceFiles,
    },
    fonts
  );
}
