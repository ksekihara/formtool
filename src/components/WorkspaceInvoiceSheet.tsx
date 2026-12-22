import { formatYen } from '../lib/workspaceApi';
import type { WorkspaceInvoiceRecord } from '../types/workspace';

type PrintableInvoice = Omit<WorkspaceInvoiceRecord, 'shareToken' | 'shareEnabled'>;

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

export function WorkspaceInvoiceSheet({ invoice }: { invoice: PrintableInvoice }) {
  const isReceipt = invoice.invoiceType === 'receipt';
  const docTitle = isReceipt ? '領 収 書' : '請 求 書';

  let sub10 = 0;
  let sub8 = 0;
  let sub0 = 0;
  for (const item of invoice.items || []) {
    const lineAmt = Math.round((Number(item.quantity) || 0) * (Number(item.unitPrice) || 0));
    if (item.taxRate === 10) sub10 += lineAmt;
    else if (item.taxRate === 8) sub8 += lineAmt;
    else sub0 += lineAmt;
  }
  const tax10 = Math.floor(sub10 * 0.1);
  const tax8 = Math.floor(sub8 * 0.08);
  const subtotal = sub10 + sub8 + sub0;
  const total = subtotal + tax10 + tax8;

  return (
    <div className="bg-white border border-[#C4D0CA] print:border-0 p-6 sm:p-10 text-[#111111] space-y-6 print:p-6 print-avoid-break">
      {/* Header Row */}
      <div className="flex flex-col sm:flex-row sm:items-start justify-between gap-4 border-b-2 border-[#1A2B24] pb-4">
        <div className="space-y-1">
          <h2 className="text-[24px] sm:text-[28px] font-bold tracking-[0.2em] text-[#111111]">
            {docTitle}
          </h2>
          {invoice.subject && (
            <p className="text-[13px] text-[#333333] pt-1">
              <span className="font-semibold">件名：</span>
              {invoice.subject}
            </p>
          )}
        </div>
        <div className="text-[12px] text-[#333333] sm:text-right space-y-0.5 tabular-nums shrink-0">
          <div>
            <span className="text-[#666666]">{isReceipt ? '領収書番号：' : '請求書番号：'}</span>
            <span className="font-bold">{invoice.docNumber}</span>
          </div>
          <div>
            <span className="text-[#666666]">発行日：</span>
            <span>{formatJapaneseDate(invoice.issueDate)}</span>
          </div>
          {!isReceipt && invoice.dueDate && (
            <div>
              <span className="text-[#666666]">お支払期限：</span>
              <span className="font-semibold">{formatJapaneseDate(invoice.dueDate)}</span>
            </div>
          )}
        </div>
      </div>

      {/* Recipient & Issuer */}
      <div className="grid grid-cols-1 sm:grid-cols-2 gap-6">
        <div className="space-y-1.5">
          <div className="text-[18px] font-bold border-b border-[#222222] pb-1 inline-block min-w-[200px] max-w-full break-words">
            {invoice.recipientName || '＿＿＿＿＿＿＿＿'}{' '}
            <span className="text-[14px] font-normal">御中</span>
          </div>
          {invoice.recipientAddress && (
            <p className="text-[12px] text-[#444444] whitespace-pre-wrap leading-relaxed pt-1">
              {invoice.recipientAddress}
            </p>
          )}
          <p className="text-[12px] text-[#444444] pt-2">
            {isReceipt
              ? '上記の金額を正に領収いたしました。'
              : '下記の通りご請求申し上げます。'}
          </p>
        </div>

        <div className="relative sm:text-right text-[12px] text-[#333333] space-y-0.5 leading-relaxed">
          {isSafeSealDataUrl(invoice.sealDataUrl) && (
            <img
              src={invoice.sealDataUrl}
              alt="電子印鑑"
              className="w-16 h-16 object-contain opacity-90 sm:absolute sm:right-0 sm:top-4 pointer-events-none select-none mix-blend-multiply"
            />
          )}
          <div className="relative z-10 pr-0 sm:pr-2 space-y-0.5">
            <div className="text-[14.5px] font-bold text-[#111111]">
              {invoice.issuerName || '発行元未設定'}
            </div>
            {invoice.issuerAddress && (
              <div className="whitespace-pre-wrap text-[#444444]">{invoice.issuerAddress}</div>
            )}
            {invoice.issuerPhone && <div>TEL: {invoice.issuerPhone}</div>}
            {invoice.issuerRegNumber && (
              <div className="font-semibold tabular-nums pt-0.5">
                登録番号: {invoice.issuerRegNumber}
              </div>
            )}
          </div>
        </div>
      </div>

      {/* Total Highlight Box */}
      <div className="border-y-2 border-[#1A2B24] py-3 px-4 bg-[#F7FAF8] flex flex-wrap items-baseline justify-between gap-2">
        <span className="text-[13.5px] font-bold text-[#222222]">
          {isReceipt ? '領収金額（税込）' : 'ご請求金額（税込）'}
        </span>
        <span className="text-[26px] sm:text-[30px] font-bold text-[#111111] tabular-nums">
          {formatYen(total)}
          <span className="text-[13px] font-semibold ml-1 text-[#555555]">-</span>
        </span>
      </div>

      {isReceipt && (invoice.proviso || invoice.paymentMethod) && (
        <div className="text-[12.5px] text-[#333333] space-y-1 border-b border-[#DCE3DF] pb-3">
          {invoice.proviso && (
            <div>
              <span className="font-semibold">但し書き：</span>
              {invoice.proviso}
            </div>
          )}
          {invoice.paymentMethod && (
            <div>
              <span className="font-semibold">受領方法：</span>
              {invoice.paymentMethod}
            </div>
          )}
        </div>
      )}

      {/* Line Items Table */}
      <div className="overflow-x-auto">
        <table className="w-full border-collapse text-[12.5px] min-w-[460px]">
          <thead>
            <tr className="bg-[#EEF2F0] border-y border-[#9FB0A8] text-[#222222]">
              <th className="py-2 px-2.5 text-left font-bold">品目・内容</th>
              <th className="py-2 px-2 text-right font-bold w-16">数量</th>
              <th className="py-2 px-2 text-center font-bold w-14">単位</th>
              <th className="py-2 px-2 text-right font-bold w-24">単価</th>
              <th className="py-2 px-2 text-center font-bold w-14">税率</th>
              <th className="py-2 px-2.5 text-right font-bold w-28">金額（税抜）</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-[#DCE3DF]">
            {(invoice.items || []).map((item) => {
              const amt = Math.round((Number(item.quantity) || 0) * (Number(item.unitPrice) || 0));
              return (
                <tr key={item.id}>
                  <td className="py-2 px-2.5 text-[#111111] break-words">
                    {item.description || '—'}
                    {item.taxRate === 8 && (
                      <span className="ml-1 text-[10.5px] text-[#555555]">※</span>
                    )}
                  </td>
                  <td className="py-2 px-2 text-right tabular-nums">{item.quantity}</td>
                  <td className="py-2 px-2 text-center text-[#555555]">{item.unit}</td>
                  <td className="py-2 px-2 text-right tabular-nums">{formatYen(item.unitPrice)}</td>
                  <td className="py-2 px-2 text-center tabular-nums text-[#555555]">
                    {item.taxRate}%
                  </td>
                  <td className="py-2 px-2.5 text-right font-semibold tabular-nums">
                    {formatYen(amt)}
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>

      {/* Tax Breakdown & Totals */}
      <div className="flex flex-col sm:flex-row justify-between gap-4 pt-2">
        <div className="text-[11.5px] text-[#444444] space-y-1 flex-1">
          <div className="font-bold text-[#222222] pb-0.5">税率別内訳（インボイス制度対応）</div>
          <div className="tabular-nums">10%対象：{formatYen(sub10)}（消費税 {formatYen(tax10)}）</div>
          {sub8 > 0 && (
            <div className="tabular-nums">
              ※8%対象（軽減税率）：{formatYen(sub8)}（消費税 {formatYen(tax8)}）
            </div>
          )}
          {sub0 > 0 && <div className="tabular-nums">非課税（0%）：{formatYen(sub0)}</div>}
        </div>

        <div className="w-full sm:w-[260px] text-[12.5px] divide-y divide-[#DCE3DF] border border-[#C4D0CA] rounded-[2px] shrink-0">
          <div className="px-3 py-1.5 flex justify-between tabular-nums">
            <span className="text-[#555555]">小計（税抜）</span>
            <span className="font-semibold">{formatYen(subtotal)}</span>
          </div>
          <div className="px-3 py-1.5 flex justify-between tabular-nums">
            <span className="text-[#555555]">消費税（10%）</span>
            <span>{formatYen(tax10)}</span>
          </div>
          {tax8 > 0 && (
            <div className="px-3 py-1.5 flex justify-between tabular-nums">
              <span className="text-[#555555]">消費税（8%）</span>
              <span>{formatYen(tax8)}</span>
            </div>
          )}
          <div className="px-3 py-2 flex justify-between bg-[#F4F8F6] font-bold text-[14px] tabular-nums">
            <span>合計（税込）</span>
            <span>{formatYen(total)}</span>
          </div>
        </div>
      </div>

      {/* Bank Info & Notes */}
      {(!isReceipt && invoice.bankInfo) || invoice.notes ? (
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 pt-4 border-t border-[#DCE3DF] text-[12px]">
          {!isReceipt && invoice.bankInfo && (
            <div className="space-y-1">
              <div className="font-bold text-[#222222]">お振込先</div>
              <p className="whitespace-pre-wrap text-[#333333] leading-relaxed">{invoice.bankInfo}</p>
            </div>
          )}
          {invoice.notes && (
            <div className="space-y-1">
              <div className="font-bold text-[#222222]">備考</div>
              <p className="whitespace-pre-wrap text-[#333333] leading-relaxed">{invoice.notes}</p>
            </div>
          )}
        </div>
      ) : null}
    </div>
  );
}
