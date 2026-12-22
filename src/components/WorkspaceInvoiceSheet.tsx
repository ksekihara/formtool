import { formatYen } from '../lib/workspaceApi';
import type { PrintCopyLabel } from '../lib/uiPreferences';
import type {
  WorkspaceInvoiceLineItem,
  WorkspaceInvoiceRecord,
  WorkspaceTaxMode,
  WorkspaceTaxRounding,
} from '../types/workspace';

type PrintableInvoice = Omit<WorkspaceInvoiceRecord, 'shareToken' | 'shareEnabled'>;

export interface InvoicePrintOptions {
  showSeal?: boolean;
  showNotes?: boolean;
  showBankInfo?: boolean;
  showTaxBreakdown?: boolean;
  copiesLabel?: PrintCopyLabel;
  monochrome?: boolean;
  forPreviewModal?: boolean;
}

function formatJapaneseDate(ymd: string): string {
  if (!ymd) return '';
  const [y, m, d] = ymd.split('-');
  if (!y || !m || !d) return ymd;
  return `${y}年${Number(m)}月${Number(d)}日`;
}

function isSafeSealDataUrl(url: string | null | undefined): url is string {
  if (!url) return false;
  return /^data:image\/(png|jpe?g|webp|gif);base64,[A-Za-z0-9+/=]+$/i.test(url);
}

export function applyTaxRounding(value: number, rounding: WorkspaceTaxRounding = 'floor'): number {
  if (rounding === 'ceil') return Math.ceil(value);
  if (rounding === 'round') return Math.round(value);
  return Math.floor(value);
}

export function computeInvoiceBreakdown(
  items: WorkspaceInvoiceLineItem[] = [],
  taxMode: WorkspaceTaxMode = 'exclusive',
  taxRounding: WorkspaceTaxRounding = 'floor'
) {
  let raw10 = 0;
  let raw8 = 0;
  let raw0 = 0;
  for (const item of items) {
    const lineAmt = Math.round((Number(item.quantity) || 0) * (Number(item.unitPrice) || 0));
    if (item.taxRate === 10) raw10 += lineAmt;
    else if (item.taxRate === 8) raw8 += lineAmt;
    else raw0 += lineAmt;
  }

  if (taxMode === 'inclusive') {
    const tax10 = applyTaxRounding((raw10 * 10) / 110, taxRounding);
    const tax8 = applyTaxRounding((raw8 * 8) / 108, taxRounding);
    const total = raw10 + raw8 + raw0;
    const subtotal = total - tax10 - tax8;
    return {
      raw10,
      raw8,
      raw0,
      net10: raw10 - tax10,
      net8: raw8 - tax8,
      tax10,
      tax8,
      subtotal,
      total,
    };
  }

  const tax10 = applyTaxRounding(raw10 * 0.1, taxRounding);
  const tax8 = applyTaxRounding(raw8 * 0.08, taxRounding);
  const subtotal = raw10 + raw8 + raw0;
  const total = subtotal + tax10 + tax8;
  return {
    raw10,
    raw8,
    raw0,
    net10: raw10,
    net8: raw8,
    tax10,
    tax8,
    subtotal,
    total,
  };
}

function copyBadgeText(label: PrintCopyLabel | undefined): string | null {
  if (label === 'original') return '原本';
  if (label === 'copy') return '控';
  if (label === 'draft') return '下書き';
  return null;
}

export function WorkspaceInvoiceSheet({
  invoice,
  printOptions,
}: {
  invoice: PrintableInvoice;
  printOptions?: InvoicePrintOptions;
}) {
  const isReceipt = invoice.invoiceType === 'receipt';
  const taxMode: WorkspaceTaxMode = invoice.taxMode === 'inclusive' ? 'inclusive' : 'exclusive';
  const taxRounding: WorkspaceTaxRounding =
    invoice.taxRounding === 'ceil' || invoice.taxRounding === 'round'
      ? invoice.taxRounding
      : 'floor';

  const showSeal = printOptions?.showSeal ?? true;
  const showNotes = printOptions?.showNotes ?? true;
  const showBankInfo = printOptions?.showBankInfo ?? true;
  const showTaxBreakdown = printOptions?.showTaxBreakdown ?? true;
  const monochrome = printOptions?.monochrome ?? false;
  const badge = copyBadgeText(printOptions?.copiesLabel);

  const calc = computeInvoiceBreakdown(invoice.items || [], taxMode, taxRounding);
  const roundingLabel =
    taxRounding === 'ceil' ? '切上げ' : taxRounding === 'round' ? '四捨五入' : '切捨て';

  if (isReceipt) {
    const namedItems = (invoice.items || []).filter((it) => it.description?.trim());
    return (
      <div
        className={`a4-sheet bg-white text-[#000000] relative ${
          printOptions?.forPreviewModal
            ? 'w-[210mm] min-h-[297mm] px-[18mm] py-[18mm]'
            : 'w-full max-w-[210mm] mx-auto px-6 py-8 sm:px-14 sm:py-14 print:w-full print:max-w-none print:min-h-0 print:px-[16mm] print:py-[16mm]'
        } space-y-6 ${monochrome ? 'grayscale' : ''} print-avoid-break`}
      >
        {badge && (
          <div className="absolute top-6 right-8 print:top-[12mm] print:right-[16mm] text-[12px] font-bold tracking-[0.2em] text-[#000000] border border-[#000000] px-2.5 py-0.5">
            {badge}
          </div>
        )}

        {/* Top Meta & Title */}
        <div className="space-y-4">
          <div className="flex justify-end text-[11.5px] text-[#222222] tabular-nums">
            <div className="space-y-0.5 text-right">
              <div>No. {invoice.docNumber || '—'}</div>
              <div>発行日：{formatJapaneseDate(invoice.issueDate) || '—'}</div>
            </div>
          </div>
          <div className="text-center">
            <h2 className="text-[24px] sm:text-[28px] font-bold tracking-[0.45em] text-[#000000] pl-[0.45em]">
              領収書
            </h2>
          </div>
        </div>

        {/* Recipient */}
        <div className="pt-2">
          <div className="inline-block border-b border-[#000000] pb-1 pr-6 min-w-[220px] max-w-full">
            <span className="text-[18px] sm:text-[20px] font-bold text-[#000000] break-words">
              {invoice.recipientName || '＿＿＿＿＿＿＿＿'}
            </span>
            <span className="ml-2 text-[14px] text-[#000000]">様</span>
          </div>
          {invoice.recipientAddress && (
            <p className="text-[11.5px] text-[#333333] whitespace-pre-wrap pt-1.5 leading-relaxed">
              {invoice.recipientAddress}
            </p>
          )}
        </div>

        {/* Amount Box (pure B&W) */}
        <div className="border-y-2 border-[#000000] py-4 px-2 sm:px-4 flex flex-wrap items-baseline justify-between gap-2 bg-white">
          <span className="text-[13.5px] font-bold text-[#000000]">
            金額
            <span className="ml-1.5 text-[11px] font-normal text-[#333333]">（税込）</span>
          </span>
          <span className="text-[28px] sm:text-[34px] font-bold text-[#000000] tabular-nums tracking-tight">
            {formatYen(calc.total)}
            <span className="ml-1 text-[16px] font-normal">-</span>
          </span>
        </div>

        {/* Proviso & Confirmation */}
        <div className="space-y-2 text-[13px] text-[#000000]">
          <div className="border-b border-[#CCCCCC] pb-1.5">
            <span className="font-bold mr-2">但し</span>
            <span>{invoice.proviso || invoice.subject || 'お品代として'}</span>
          </div>
          <p className="text-[12.5px] text-[#111111] pt-1">
            上記正に領収いたしました。
          </p>
        </div>

        {/* Optional Simple Monochrome Items */}
        {namedItems.length > 0 && (
          <div className="pt-1 overflow-x-auto">
            <table className="w-full border-collapse text-[12px] min-w-[360px]">
              <thead>
                <tr className="border-y border-[#000000] text-[#000000]">
                  <th className="py-1.5 px-2 text-left font-bold">内容</th>
                  <th className="py-1.5 px-2 text-right font-bold w-16">数量</th>
                  <th className="py-1.5 px-2 text-right font-bold w-24">金額</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#DDDDDD]">
                {namedItems.map((item) => {
                  const amt = Math.round((Number(item.quantity) || 0) * (Number(item.unitPrice) || 0));
                  return (
                    <tr key={item.id}>
                      <td className="py-1.5 px-2 text-[#000000] break-words">
                        {item.description}
                        {item.taxRate === 8 && <span className="ml-1 text-[10px]">※</span>}
                      </td>
                      <td className="py-1.5 px-2 text-right tabular-nums text-[#222222]">
                        {item.quantity}
                        {item.unit ? ` ${item.unit}` : ''}
                      </td>
                      <td className="py-1.5 px-2 text-right tabular-nums text-[#000000]">
                        {formatYen(amt)}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}

        {/* Bottom Split: Tax Breakdown (Left) & Issuer (Right) */}
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-6 pt-5 border-t border-[#000000] text-[11.5px] text-[#111111]">
          <div className="space-y-1 tabular-nums">
            {showTaxBreakdown && (
              <>
                <div className="font-bold text-[#000000] pb-0.5">内訳</div>
                <div className="flex justify-between max-w-[240px] border-b border-[#E0E0E0] py-0.5">
                  <span>税抜金額</span>
                  <span>{formatYen(calc.subtotal)}</span>
                </div>
                {calc.raw10 > 0 && (
                  <div className="flex justify-between max-w-[240px] border-b border-[#E0E0E0] py-0.5">
                    <span>消費税（10%）</span>
                    <span>{formatYen(calc.tax10)}</span>
                  </div>
                )}
                {calc.raw8 > 0 && (
                  <div className="flex justify-between max-w-[240px] border-b border-[#E0E0E0] py-0.5">
                    <span>※消費税（8%）</span>
                    <span>{formatYen(calc.tax8)}</span>
                  </div>
                )}
              </>
            )}
            {invoice.paymentMethod && (
              <div className="pt-2 text-[#222222]">
                <span className="font-bold">受領方法：</span>
                {invoice.paymentMethod}
              </div>
            )}
            {showNotes && invoice.notes && (
              <div className="pt-1 text-[#333333] whitespace-pre-wrap leading-relaxed">
                {invoice.notes}
              </div>
            )}
          </div>

          <div className="relative sm:text-right space-y-0.5 leading-relaxed">
            {showSeal && isSafeSealDataUrl(invoice.sealDataUrl) && (
              <img
                src={invoice.sealDataUrl}
                alt="印鑑"
                className="w-14 h-14 object-contain grayscale opacity-80 sm:absolute sm:right-0 sm:top-0 pointer-events-none select-none mix-blend-multiply"
              />
            )}
            <div className="relative z-10 pr-0 sm:pr-2 space-y-0.5">
              <div className="text-[14px] font-bold text-[#000000]">
                {invoice.issuerName || '発行元未設定'}
              </div>
              {invoice.issuerAddress && (
                <div className="whitespace-pre-wrap text-[#222222]">{invoice.issuerAddress}</div>
              )}
              {invoice.issuerPhone && <div className="text-[#222222]">TEL: {invoice.issuerPhone}</div>}
              {invoice.issuerRegNumber && (
                <div className="tabular-nums pt-0.5 text-[#000000]">
                  登録番号: {invoice.issuerRegNumber}
                </div>
              )}
            </div>
          </div>
        </div>
      </div>
    );
  }

  // Ultra-minimal A4 Invoice: NO borders, lines, or shaded boxes anywhere except the line-item table.
  return (
    <div
      className={`a4-sheet bg-white text-[#111111] relative flex flex-col justify-between ${
        printOptions?.forPreviewModal
          ? 'w-[210mm] min-h-[297mm] px-[18mm] py-[18mm]'
          : 'w-full max-w-[210mm] min-h-[297mm] mx-auto px-6 py-8 sm:px-14 sm:py-16 print:w-full print:max-w-none print:min-h-[270mm] print:px-[16mm] print:py-[16mm]'
      } ${monochrome ? 'grayscale' : ''} print-avoid-break`}
    >
      <div className="space-y-9">
        {/* Title & Document Meta (no lines/boxes) */}
        <div className="flex flex-col sm:flex-row sm:items-start justify-between gap-4">
          <div className="space-y-2">
            <div className="flex items-center gap-3">
              <h2 className="text-[26px] sm:text-[30px] font-bold tracking-[0.28em] text-[#111111]">
                請求書
              </h2>
              {badge && (
                <span className="text-[11px] font-bold tracking-[0.15em] text-[#333333]">
                  ［{badge}］
                </span>
              )}
            </div>
            {invoice.subject && (
              <p className="text-[13px] text-[#333333]">
                {invoice.subject}
              </p>
            )}
          </div>
          <div className="text-[11.5px] text-[#333333] sm:text-right space-y-1 tabular-nums shrink-0 leading-relaxed">
            <div>No. {invoice.docNumber || '—'}</div>
            <div>発行日　{formatJapaneseDate(invoice.issueDate) || '—'}</div>
            {invoice.dueDate && (
              <div>お支払期限　{formatJapaneseDate(invoice.dueDate)}</div>
            )}
          </div>
        </div>

        {/* Recipient & Issuer (pure whitespace separation, zero lines/boxes) */}
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-8 items-start">
          <div className="space-y-2">
            <div className="text-[18px] sm:text-[20px] font-bold text-[#111111] break-words">
              {invoice.recipientName || '＿＿＿＿＿＿＿＿'}
              <span className="ml-2 text-[14px] font-normal">御中</span>
            </div>
            {invoice.recipientAddress && (
              <p className="text-[11.5px] text-[#444444] whitespace-pre-wrap leading-relaxed">
                {invoice.recipientAddress}
              </p>
            )}
            <p className="text-[12px] text-[#444444] pt-4">
              下記の通りご請求申し上げます。
            </p>
          </div>

          <div className="relative sm:text-right text-[11.5px] text-[#333333] space-y-0.5 leading-relaxed">
            {showSeal && isSafeSealDataUrl(invoice.sealDataUrl) && (
              <img
                src={invoice.sealDataUrl}
                alt="電子印鑑"
                className="w-16 h-16 object-contain opacity-90 sm:absolute sm:right-0 sm:top-2 pointer-events-none select-none mix-blend-multiply"
              />
            )}
            <div className="relative z-10 pr-0 sm:pr-2 space-y-0.5">
              <div className="text-[14px] font-bold text-[#111111]">
                {invoice.issuerName || '発行元未設定'}
              </div>
              {invoice.issuerAddress && (
                <div className="whitespace-pre-wrap text-[#444444]">{invoice.issuerAddress}</div>
              )}
              {invoice.issuerPhone && <div>TEL {invoice.issuerPhone}</div>}
              {invoice.issuerRegNumber && (
                <div className="tabular-nums pt-0.5">
                  登録番号 {invoice.issuerRegNumber}
                </div>
              )}
            </div>
          </div>
        </div>

        {/* Grand Total Amount (no box, no border, no background) */}
        <div className="pt-2 flex flex-wrap items-baseline gap-x-6 gap-y-1">
          <span className="text-[12.5px] text-[#444444]">
            ご請求金額（税込{taxMode === 'inclusive' ? '・内税' : ''}）
          </span>
          <span className="text-[30px] sm:text-[36px] font-bold text-[#111111] tabular-nums tracking-tight">
            {formatYen(calc.total)}
          </span>
        </div>

        {/* Line Items Table (the ONLY bordered element on the page) */}
        <div className="overflow-x-auto">
          <table className="w-full border-collapse text-[12px] min-w-[440px] border border-[#222222]">
            <thead>
              <tr className="border-b border-[#222222] text-[#111111]">
                <th className="py-2 px-3 text-left font-bold border-r border-[#CCCCCC]">
                  品目・内容
                </th>
                <th className="py-2 px-2 text-right font-bold w-16 border-r border-[#CCCCCC]">
                  数量
                </th>
                <th className="py-2 px-2 text-center font-bold w-14 border-r border-[#CCCCCC]">
                  単位
                </th>
                <th className="py-2 px-2.5 text-right font-bold w-24 border-r border-[#CCCCCC]">
                  単価
                </th>
                <th className="py-2 px-2 text-center font-bold w-14 border-r border-[#CCCCCC]">
                  税率
                </th>
                <th className="py-2 px-3 text-right font-bold w-28">
                  {taxMode === 'inclusive' ? '金額（税込）' : '金額（税抜）'}
                </th>
              </tr>
            </thead>
            <tbody>
              {(invoice.items || []).map((item) => {
                const amt = Math.round((Number(item.quantity) || 0) * (Number(item.unitPrice) || 0));
                return (
                  <tr key={item.id} className="border-b border-[#CCCCCC] last:border-b-0">
                    <td className="py-2.5 px-3 text-[#111111] border-r border-[#CCCCCC] break-words">
                      {item.description || '—'}
                      {item.taxRate === 8 && (
                        <span className="ml-1 text-[10px] text-[#555555]">※</span>
                      )}
                    </td>
                    <td className="py-2.5 px-2 text-right tabular-nums border-r border-[#CCCCCC]">
                      {item.quantity}
                    </td>
                    <td className="py-2.5 px-2 text-center text-[#555555] border-r border-[#CCCCCC]">
                      {item.unit}
                    </td>
                    <td className="py-2.5 px-2.5 text-right tabular-nums border-r border-[#CCCCCC]">
                      {formatYen(item.unitPrice)}
                    </td>
                    <td className="py-2.5 px-2 text-center tabular-nums text-[#555555] border-r border-[#CCCCCC]">
                      {item.taxRate}%
                    </td>
                    <td className="py-2.5 px-3 text-right tabular-nums text-[#111111]">
                      {formatYen(amt)}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>

        {/* Totals & Tax Breakdown (pure text layout, zero boxes or divider lines) */}
        <div className="flex flex-col sm:flex-row justify-between gap-6 items-start">
          <div className="text-[11px] text-[#555555] space-y-1 flex-1 leading-relaxed">
            {showTaxBreakdown && (
              <>
                <div className="text-[#333333] font-semibold">
                  税率別内訳（{taxMode === 'inclusive' ? '内税' : '外税'}・端数{roundingLabel}）
                </div>
                {calc.raw10 > 0 && (
                  <div className="tabular-nums">
                    10%対象（{taxMode === 'inclusive' ? '税込' : '税抜'}）{' '}
                    {formatYen(taxMode === 'inclusive' ? calc.raw10 : calc.net10)}
                    　消費税 {formatYen(calc.tax10)}
                  </div>
                )}
                {calc.raw8 > 0 && (
                  <div className="tabular-nums">
                    ※8%対象（軽減税率・{taxMode === 'inclusive' ? '税込' : '税抜'}）{' '}
                    {formatYen(taxMode === 'inclusive' ? calc.raw8 : calc.net8)}
                    　消費税 {formatYen(calc.tax8)}
                  </div>
                )}
                {calc.raw0 > 0 && (
                  <div className="tabular-nums">非課税（0%） {formatYen(calc.raw0)}</div>
                )}
                {calc.raw10 === 0 && calc.raw8 === 0 && calc.raw0 === 0 && (
                  <div className="tabular-nums">10%対象 ¥0　消費税 ¥0</div>
                )}
              </>
            )}
          </div>

          <div className="w-full sm:w-[240px] text-[12.5px] space-y-1.5 shrink-0 tabular-nums">
            <div className="flex justify-between">
              <span className="text-[#555555]">小計（税抜）</span>
              <span>{formatYen(calc.subtotal)}</span>
            </div>
            <div className="flex justify-between">
              <span className="text-[#555555]">
                {taxMode === 'inclusive' ? '内消費税（10%）' : '消費税（10%）'}
              </span>
              <span>{formatYen(calc.tax10)}</span>
            </div>
            {calc.tax8 > 0 && (
              <div className="flex justify-between">
                <span className="text-[#555555]">
                  {taxMode === 'inclusive' ? '内消費税（8%）' : '消費税（8%）'}
                </span>
                <span>{formatYen(calc.tax8)}</span>
              </div>
            )}
            <div className="flex justify-between pt-2 font-bold text-[15px] text-[#111111]">
              <span>合計（税込）</span>
              <span>{formatYen(calc.total)}</span>
            </div>
          </div>
        </div>
      </div>

      {/* Footer: Bank Info & Notes (zero divider lines, zero boxes) */}
      {(showBankInfo && invoice.bankInfo) || (showNotes && invoice.notes) ? (
        <div className="pt-12 grid grid-cols-1 sm:grid-cols-2 gap-8 text-[11.5px] leading-relaxed">
          {showBankInfo && invoice.bankInfo && (
            <div className="space-y-1">
              <div className="font-bold text-[#222222]">お振込先</div>
              <p className="whitespace-pre-wrap text-[#333333]">{invoice.bankInfo}</p>
            </div>
          )}
          {showNotes && invoice.notes && (
            <div className="space-y-1">
              <div className="font-bold text-[#222222]">備考</div>
              <p className="whitespace-pre-wrap text-[#333333]">{invoice.notes}</p>
            </div>
          )}
        </div>
      ) : null}
    </div>
  );
}
