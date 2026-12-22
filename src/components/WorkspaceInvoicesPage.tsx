import { useCallback, useEffect, useMemo, useState } from 'react';
import {
  ChevronLeft,
  Copy,
  FileCheck2,
  Plus,
  Printer,
  ReceiptText,
  Save,
  Search,
  Share2,
  Trash2,
} from 'lucide-react';
import { WorkspaceInvoiceSheet } from './WorkspaceInvoiceSheet';
import { WorkspaceShareModal } from './WorkspaceShareModal';
import { formatYen, workspaceApi } from '../lib/workspaceApi';
import type {
  WorkspaceInvoiceLineItem,
  WorkspaceInvoiceRecord,
  WorkspaceInvoiceStatus,
  WorkspaceInvoiceType,
  WorkspaceTaxRate,
} from '../types/workspace';

interface WorkspaceInvoicesPageProps {
  token: string | null;
}

const STATUS_LABELS: Record<WorkspaceInvoiceStatus, string> = {
  draft: '下書き',
  issued: '発行済',
  paid: '入金済',
  cancelled: '取消',
};

const STATUS_STYLES: Record<WorkspaceInvoiceStatus, string> = {
  draft: 'text-[#555555] bg-[#F1F3F2] border-[#C4D0CA]',
  issued: 'text-[#1D4E89] bg-[#EDF4FB] border-[#B6CBE4]',
  paid: 'text-[#1E5B43] bg-[#EAF4EE] border-[#B7D6C5]',
  cancelled: 'text-[#8F2D2D] bg-[#FBEFEF] border-[#E3BABA]',
};

function todayYmd(): string {
  const d = new Date();
  const p = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`;
}

function makeLineItem(): WorkspaceInvoiceLineItem {
  return {
    id: `it-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
    description: '',
    quantity: 1,
    unit: '式',
    unitPrice: 0,
    taxRate: 10,
  };
}

function computeTotals(items: WorkspaceInvoiceLineItem[]) {
  let sub10 = 0;
  let sub8 = 0;
  let sub0 = 0;
  for (const item of items) {
    const amt = Math.round((Number(item.quantity) || 0) * (Number(item.unitPrice) || 0));
    if (item.taxRate === 10) sub10 += amt;
    else if (item.taxRate === 8) sub8 += amt;
    else sub0 += amt;
  }
  const tax10 = Math.floor(sub10 * 0.1);
  const tax8 = Math.floor(sub8 * 0.08);
  return {
    subtotalAmount: sub10 + sub8 + sub0,
    tax8Amount: tax8,
    tax10Amount: tax10,
    totalAmount: sub10 + sub8 + sub0 + tax8 + tax10,
  };
}

export function WorkspaceInvoicesPage({ token }: WorkspaceInvoicesPageProps) {
  const [invoices, setInvoices] = useState<WorkspaceInvoiceRecord[]>([]);
  const [issuerDefaults, setIssuerDefaults] = useState({
    name: '',
    address: '',
    phone: '',
    registrationNumber: '',
    sealImageDataUrl: null as string | null,
  });
  const [filterType, setFilterType] = useState<'all' | WorkspaceInvoiceType>('all');
  const [search, setSearch] = useState('');
  const [loading, setLoading] = useState(true);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [draft, setDraft] = useState<WorkspaceInvoiceRecord | null>(null);
  const [mobileShowEditor, setMobileShowEditor] = useState(false);
  const [viewMode, setViewMode] = useState<'edit' | 'preview'>('edit');
  const [saving, setSaving] = useState(false);
  const [statusMsg, setStatusMsg] = useState<string | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [shareOpen, setShareOpen] = useState(false);
  const [shareBusy, setShareBusy] = useState(false);
  const [deleteConfirmId, setDeleteConfirmId] = useState<string | null>(null);

  const loadAll = useCallback(async () => {
    setLoading(true);
    try {
      const [listRes, defRes] = await Promise.all([
        workspaceApi.listInvoices(token),
        workspaceApi.getInvoiceDefaults(token).catch(() => null),
      ]);
      setInvoices(listRes.invoices || []);
      if (defRes?.issuer) setIssuerDefaults(defRes.issuer);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'データの読み込みに失敗しました。');
    } finally {
      setLoading(false);
    }
  }, [token]);

  useEffect(() => {
    void loadAll();
  }, [loadAll]);

  const handleSelect = (inv: WorkspaceInvoiceRecord) => {
    setSelectedId(inv.id);
    setDraft(structuredClone(inv));
    setMobileShowEditor(true);
    setViewMode('edit');
    setStatusMsg(null);
    setErrorMsg(null);
  };

  const handleCreateNew = async (invoiceType: WorkspaceInvoiceType) => {
    setErrorMsg(null);
    setSaving(true);
    try {
      const res = await workspaceApi.createInvoice(token, {
        invoiceType,
        status: 'draft',
        issueDate: todayYmd(),
        dueDate: '',
        recipientName: '',
        subject: '',
        items: [makeLineItem()],
        issuerName: issuerDefaults.name,
        issuerAddress: issuerDefaults.address,
        issuerPhone: issuerDefaults.phone,
        issuerRegNumber: issuerDefaults.registrationNumber,
        sealDataUrl: issuerDefaults.sealImageDataUrl,
        proviso: invoiceType === 'receipt' ? 'お品代として' : '',
        paymentMethod: invoiceType === 'receipt' ? '銀行振込' : '',
      });
      setInvoices((prev) => [res.invoice, ...prev]);
      handleSelect(res.invoice);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : '作成に失敗しました。');
    } finally {
      setSaving(false);
    }
  };

  const handleSave = async () => {
    if (!draft) return;
    setSaving(true);
    setErrorMsg(null);
    try {
      const res = await workspaceApi.updateInvoice(token, draft.id, {
        invoiceType: draft.invoiceType,
        docNumber: draft.docNumber,
        status: draft.status,
        issueDate: draft.issueDate,
        dueDate: draft.dueDate,
        recipientName: draft.recipientName,
        recipientAddress: draft.recipientAddress,
        recipientEmail: draft.recipientEmail,
        subject: draft.subject,
        items: draft.items,
        notes: draft.notes,
        bankInfo: draft.bankInfo,
        issuerName: draft.issuerName,
        issuerAddress: draft.issuerAddress,
        issuerPhone: draft.issuerPhone,
        issuerRegNumber: draft.issuerRegNumber,
        sealDataUrl: draft.sealDataUrl,
        paymentMethod: draft.paymentMethod,
        proviso: draft.proviso,
      });
      setInvoices((prev) => prev.map((i) => (i.id === res.invoice.id ? res.invoice : i)));
      setDraft(res.invoice);
      setStatusMsg('保存しました');
      window.setTimeout(() => setStatusMsg(null), 1800);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : '保存に失敗しました。');
    } finally {
      setSaving(false);
    }
  };

  const handleConvertToReceipt = async (source: WorkspaceInvoiceRecord) => {
    setErrorMsg(null);
    setSaving(true);
    try {
      const res = await workspaceApi.createInvoice(token, {
        invoiceType: 'receipt',
        status: 'paid',
        issueDate: todayYmd(),
        recipientName: source.recipientName,
        recipientAddress: source.recipientAddress,
        recipientEmail: source.recipientEmail,
        subject: source.subject,
        items: source.items.map((it) => ({ ...it, id: makeLineItem().id })),
        notes: `請求書 ${source.docNumber} 分`,
        issuerName: source.issuerName || issuerDefaults.name,
        issuerAddress: source.issuerAddress || issuerDefaults.address,
        issuerPhone: source.issuerPhone || issuerDefaults.phone,
        issuerRegNumber: source.issuerRegNumber || issuerDefaults.registrationNumber,
        sealDataUrl: source.sealDataUrl ?? issuerDefaults.sealImageDataUrl,
        proviso: source.subject ? `${source.subject}として` : 'お品代として',
        paymentMethod: '銀行振込',
      });
      setInvoices((prev) => [res.invoice, ...prev]);
      handleSelect(res.invoice);
      setStatusMsg('領収書を作成しました');
      window.setTimeout(() => setStatusMsg(null), 2200);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : '領収書の作成に失敗しました。');
    } finally {
      setSaving(false);
    }
  };

  const handleDuplicate = async (source: WorkspaceInvoiceRecord) => {
    setSaving(true);
    try {
      const res = await workspaceApi.createInvoice(token, {
        invoiceType: source.invoiceType,
        status: 'draft',
        issueDate: todayYmd(),
        dueDate: source.dueDate,
        recipientName: source.recipientName,
        recipientAddress: source.recipientAddress,
        recipientEmail: source.recipientEmail,
        subject: source.subject,
        items: source.items.map((it) => ({ ...it, id: makeLineItem().id })),
        notes: source.notes,
        bankInfo: source.bankInfo,
        issuerName: source.issuerName,
        issuerAddress: source.issuerAddress,
        issuerPhone: source.issuerPhone,
        issuerRegNumber: source.issuerRegNumber,
        sealDataUrl: source.sealDataUrl,
        proviso: source.proviso,
        paymentMethod: source.paymentMethod,
      });
      setInvoices((prev) => [res.invoice, ...prev]);
      handleSelect(res.invoice);
    } finally {
      setSaving(false);
    }
  };

  const handleDelete = async (id: string) => {
    try {
      await workspaceApi.deleteInvoice(token, id);
      setInvoices((prev) => prev.filter((i) => i.id !== id));
      setDeleteConfirmId(null);
      if (selectedId === id) {
        setSelectedId(null);
        setDraft(null);
        setMobileShowEditor(false);
      }
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : '削除に失敗しました。');
    }
  };

  const updateItem = (itemId: string, patch: Partial<WorkspaceInvoiceLineItem>) => {
    setDraft((prev) => {
      if (!prev) return prev;
      const items = prev.items.map((it) => (it.id === itemId ? { ...it, ...patch } : it));
      return { ...prev, items, ...computeTotals(items) };
    });
  };

  const addItem = () => {
    setDraft((prev) => {
      if (!prev) return prev;
      const items = [...prev.items, makeLineItem()];
      return { ...prev, items, ...computeTotals(items) };
    });
  };

  const removeItem = (itemId: string) => {
    setDraft((prev) => {
      if (!prev || prev.items.length <= 1) return prev;
      const items = prev.items.filter((it) => it.id !== itemId);
      return { ...prev, items, ...computeTotals(items) };
    });
  };

  const handleToggleShare = async (enabled: boolean) => {
    if (!draft) return;
    setShareBusy(true);
    try {
      const res = await workspaceApi.updateInvoice(token, draft.id, { shareEnabled: enabled });
      setInvoices((prev) => prev.map((i) => (i.id === res.invoice.id ? res.invoice : i)));
      setDraft(res.invoice);
    } finally {
      setShareBusy(false);
    }
  };

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    return invoices.filter((inv) => {
      if (filterType !== 'all' && inv.invoiceType !== filterType) return false;
      if (!q) return true;
      return (
        inv.docNumber.toLowerCase().includes(q) ||
        inv.recipientName.toLowerCase().includes(q) ||
        inv.subject.toLowerCase().includes(q)
      );
    });
  }, [invoices, filterType, search]);

  const summary = useMemo(() => {
    let issuedTotal = 0;
    let paidTotal = 0;
    for (const inv of invoices) {
      if (inv.invoiceType === 'invoice' && inv.status === 'issued') issuedTotal += inv.totalAmount;
      if (inv.status === 'paid') paidTotal += inv.totalAmount;
    }
    return { issuedTotal, paidTotal, count: invoices.length };
  }, [invoices]);

  return (
    <div className="flex-1 flex min-h-0 bg-white print-reset-height">
      {/* Left List */}
      <aside
        className={`${
          mobileShowEditor ? 'hidden lg:flex' : 'flex'
        } w-full lg:w-[320px] xl:w-[348px] shrink-0 flex-col border-r border-[#DCE3DF] bg-[#FBFDFC] no-print`}
      >
        <div className="p-3 border-b border-[#DCE3DF] space-y-2.5">
          <div className="flex items-center justify-between gap-2">
            <h1 className="text-[15px] font-bold text-[#111111] flex items-center gap-1.5">
              <ReceiptText className="w-4 h-4 text-[var(--brand)]" />
              請求書・領収書
            </h1>
            <div className="flex items-center gap-1">
              <button
                type="button"
                disabled={saving}
                onClick={() => void handleCreateNew('invoice')}
                className="h-8 px-2 rounded-[3px] bg-[var(--brand)] hover:bg-[var(--brand-dark)] text-white text-[11.5px] font-bold inline-flex items-center gap-1 cursor-pointer"
              >
                <Plus className="w-3 h-3" />
                請求書
              </button>
              <button
                type="button"
                disabled={saving}
                onClick={() => void handleCreateNew('receipt')}
                className="h-8 px-2 rounded-[3px] border border-[var(--brand)] text-[var(--brand)] hover:bg-[var(--brand-tint)] text-[11.5px] font-bold inline-flex items-center gap-1 cursor-pointer"
              >
                <Plus className="w-3 h-3" />
                領収書
              </button>
            </div>
          </div>

          <div className="grid grid-cols-2 border border-[#DCE3DF] rounded-[3px] bg-white divide-x divide-[#DCE3DF] text-center">
            <div className="py-1.5 px-2">
              <div className="text-[10px] text-[#666666]">請求中</div>
              <div className="text-[13px] font-bold text-[#1D4E89] tabular-nums">
                {formatYen(summary.issuedTotal)}
              </div>
            </div>
            <div className="py-1.5 px-2">
              <div className="text-[10px] text-[#666666]">入金済</div>
              <div className="text-[13px] font-bold text-[var(--brand)] tabular-nums">
                {formatYen(summary.paidTotal)}
              </div>
            </div>
          </div>

          <div className="flex items-center gap-1">
            {(['all', 'invoice', 'receipt'] as const).map((t) => (
              <button
                key={t}
                type="button"
                onClick={() => setFilterType(t)}
                className={`flex-1 h-7 rounded-[3px] text-[11.5px] font-bold border cursor-pointer transition-colors ${
                  filterType === t
                    ? 'bg-[var(--brand)] text-white border-[var(--brand)]'
                    : 'bg-white text-[#444444] border-[#C4D0CA] hover:bg-[#F2F6F4]'
                }`}
              >
                {t === 'all' ? 'すべて' : t === 'invoice' ? '請求書' : '領収書'}
              </button>
            ))}
          </div>

          <div className="relative">
            <Search className="w-3.5 h-3.5 text-[#7A8781] absolute left-2.5 top-1/2 -translate-y-1/2 pointer-events-none" />
            <input
              type="search"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="番号・宛先・件名で検索"
              className="w-full h-9 pl-8 pr-2.5 rounded-[3px] border border-[#C4D0CA] bg-white text-[12.5px] focus:outline-none focus:border-[var(--brand)]"
            />
          </div>
        </div>

        <div className="flex-1 overflow-y-auto divide-y divide-[#E7ECE9]">
          {loading ? (
            <div className="p-4 text-[12.5px] text-[#666666]">読み込み中...</div>
          ) : filtered.length === 0 ? (
            <div className="p-5 text-center text-[12.5px] text-[#666666]">
              該当する書類はありません。
            </div>
          ) : (
            filtered.map((inv) => {
              const active = inv.id === selectedId;
              return (
                <div
                  key={inv.id}
                  onClick={() => handleSelect(inv)}
                  className={`group px-3 py-2.5 space-y-1 cursor-pointer transition-colors ${
                    active ? 'bg-[var(--brand-tint)]' : 'hover:bg-[#F2F6F4]'
                  }`}
                >
                  <div className="flex items-center justify-between gap-2">
                    <div className="flex items-center gap-1.5 min-w-0">
                      <span className="text-[11px] font-bold text-[#666666] tabular-nums shrink-0">
                        {inv.docNumber}
                      </span>
                      <span className={`px-1.5 py-0.5 rounded-[2px] border text-[10px] font-bold shrink-0 ${STATUS_STYLES[inv.status]}`}>
                        {STATUS_LABELS[inv.status]}
                      </span>
                    </div>
                    <span className="text-[13px] font-bold text-[#111111] tabular-nums shrink-0">
                      {formatYen(inv.totalAmount)}
                    </span>
                  </div>
                  <div className="flex items-center justify-between gap-2">
                    <div className="text-[12.5px] font-semibold text-[#111111] truncate">
                      {inv.recipientName || '宛先未入力'}
                      {inv.subject ? ` — ${inv.subject}` : ''}
                    </div>
                    {deleteConfirmId === inv.id ? (
                      <div className="flex items-center gap-1 shrink-0" onClick={(e) => e.stopPropagation()}>
                        <button
                          type="button"
                          onClick={() => void handleDelete(inv.id)}
                          className="h-5 px-1.5 rounded-[2px] bg-[#C83232] text-white text-[10px] font-bold cursor-pointer"
                        >
                          削除
                        </button>
                        <button
                          type="button"
                          onClick={() => setDeleteConfirmId(null)}
                          className="h-5 px-1.5 rounded-[2px] border border-[#C4D0CA] bg-white text-[10px] cursor-pointer"
                        >
                          戻す
                        </button>
                      </div>
                    ) : (
                      <button
                        type="button"
                        aria-label="削除"
                        onClick={(e) => {
                          e.stopPropagation();
                          setDeleteConfirmId(inv.id);
                        }}
                        className="p-0.5 rounded-full text-[#9AA6A0] hover:text-[#C83232] opacity-100 md:opacity-0 md:group-hover:opacity-100 cursor-pointer shrink-0"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    )}
                  </div>
                  <div className="text-[11px] text-[#666666] tabular-nums flex items-center gap-2">
                    <span>{inv.invoiceType === 'receipt' ? '領収書' : '請求書'}</span>
                    <span>{inv.issueDate}</span>
                    {inv.shareEnabled && <span className="text-[var(--brand)] font-semibold">共有中</span>}
                  </div>
                </div>
              );
            })
          )}
        </div>
      </aside>

      {/* Right Editor / Preview */}
      <section
        className={`${
          mobileShowEditor ? 'flex' : 'hidden lg:flex'
        } flex-1 min-w-0 flex-col bg-white print-reset-height`}
      >
        {!draft ? (
          <div className="flex-1 flex flex-col items-center justify-center p-6 text-center space-y-3 no-print">
            <div className="w-12 h-12 rounded-full bg-[var(--brand-tint)] text-[var(--brand)] flex items-center justify-center">
              <ReceiptText className="w-6 h-6" />
            </div>
            <div className="space-y-1">
              <p className="text-[15px] font-bold text-[#111111]">請求書・領収書作成管理</p>
              <p className="text-[12.5px] text-[#666666]">
                インボイス制度（10% / 8% / 非課税）・電子印鑑・請求書から領収書への一発変換に対応しています。
              </p>
            </div>
            <div className="flex flex-wrap justify-center gap-2">
              <button
                type="button"
                onClick={() => void handleCreateNew('invoice')}
                className="h-10 px-4 rounded-[3px] bg-[var(--brand)] hover:bg-[var(--brand-dark)] text-white text-[13px] font-bold inline-flex items-center gap-1.5 cursor-pointer"
              >
                <Plus className="w-4 h-4" />
                請求書を作成
              </button>
              <button
                type="button"
                onClick={() => void handleCreateNew('receipt')}
                className="h-10 px-4 rounded-[3px] border border-[var(--brand)] text-[var(--brand)] hover:bg-[var(--brand-tint)] text-[13px] font-bold inline-flex items-center gap-1.5 cursor-pointer"
              >
                <Plus className="w-4 h-4" />
                領収書を作成
              </button>
            </div>
          </div>
        ) : (
          <>
            {/* Top Bar */}
            <div className="shrink-0 px-3 sm:px-4 py-2 border-b border-[#DCE3DF] flex flex-wrap items-center justify-between gap-2 no-print">
              <div className="flex items-center gap-2 min-w-0">
                <button
                  type="button"
                  onClick={() => setMobileShowEditor(false)}
                  aria-label="一覧に戻る"
                  className="lg:hidden h-9 w-9 rounded-full hover:bg-[#F2F6F4] inline-flex items-center justify-center shrink-0 cursor-pointer"
                >
                  <ChevronLeft className="w-5 h-5" />
                </button>
                <span className="text-[14px] font-bold text-[#111111] tabular-nums truncate">
                  {draft.docNumber}
                </span>
                <div className="inline-flex border border-[#C4D0CA] rounded-[3px] overflow-hidden shrink-0">
                  <button
                    type="button"
                    onClick={() => setViewMode('edit')}
                    className={`h-8 px-2.5 text-[12px] font-bold cursor-pointer ${
                      viewMode === 'edit' ? 'bg-[var(--brand)] text-white' : 'bg-white text-[#333333]'
                    }`}
                  >
                    編集
                  </button>
                  <button
                    type="button"
                    onClick={() => setViewMode('preview')}
                    className={`h-8 px-2.5 text-[12px] font-bold cursor-pointer ${
                      viewMode === 'preview' ? 'bg-[var(--brand)] text-white' : 'bg-white text-[#333333]'
                    }`}
                  >
                    プレビュー
                  </button>
                </div>
              </div>

              <div className="flex items-center gap-1.5 shrink-0">
                {statusMsg && (
                  <span className="hidden sm:inline text-[11.5px] font-semibold text-[var(--brand)]">
                    {statusMsg}
                  </span>
                )}
                {draft.invoiceType === 'invoice' && (
                  <button
                    type="button"
                    onClick={() => void handleConvertToReceipt(draft)}
                    title="この内容で領収書を発行"
                    className="h-9 px-2.5 rounded-[3px] border border-[var(--brand)] text-[var(--brand)] hover:bg-[var(--brand-tint)] text-[12px] font-bold inline-flex items-center gap-1 cursor-pointer"
                  >
                    <FileCheck2 className="w-3.5 h-3.5" />
                    <span className="hidden sm:inline">領収書を発行</span>
                  </button>
                )}
                <button
                  type="button"
                  onClick={() => void handleDuplicate(draft)}
                  title="複製"
                  aria-label="複製"
                  className="h-9 w-9 rounded-full border border-[#C4D0CA] hover:bg-[#F5F8F6] inline-flex items-center justify-center cursor-pointer"
                >
                  <Copy className="w-4 h-4" />
                </button>
                <button
                  type="button"
                  onClick={() => void handleSave()}
                  disabled={saving}
                  className="h-9 px-3 rounded-[3px] bg-[var(--brand)] hover:bg-[var(--brand-dark)] text-white text-[12px] font-bold inline-flex items-center gap-1 cursor-pointer disabled:opacity-60"
                >
                  <Save className="w-3.5 h-3.5" />
                  <span className="hidden sm:inline">保存</span>
                </button>
                <button
                  type="button"
                  onClick={() => window.print()}
                  title="A4印刷 / PDF保存"
                  aria-label="印刷"
                  className="h-9 w-9 rounded-full border border-[#C4D0CA] hover:bg-[#F5F8F6] inline-flex items-center justify-center cursor-pointer"
                >
                  <Printer className="w-4 h-4" />
                </button>
                <button
                  type="button"
                  onClick={() => setShareOpen(true)}
                  title="共有"
                  aria-label="共有"
                  className={`h-9 w-9 rounded-full border inline-flex items-center justify-center cursor-pointer ${
                    draft.shareEnabled
                      ? 'border-[var(--brand)] bg-[var(--brand-tint)] text-[var(--brand)]'
                      : 'border-[#C4D0CA] hover:bg-[#F5F8F6]'
                  }`}
                >
                  <Share2 className="w-4 h-4" />
                </button>
              </div>
            </div>

            {errorMsg && (
              <div className="shrink-0 px-4 py-2 bg-[#FDF2F2] border-b border-[#E5B8B8] text-[12px] text-[#A82020] no-print">
                {errorMsg}
              </div>
            )}

            {/* Content Area */}
            <div className="flex-1 overflow-y-auto bg-[#F0F3F1] p-3 sm:p-5 no-print">
              {viewMode === 'preview' ? (
                <div className="max-w-[820px] mx-auto shadow-[0_2px_10px_rgba(0,0,0,0.06)]">
                  <WorkspaceInvoiceSheet invoice={draft} />
                </div>
              ) : (
                <div className="max-w-[880px] mx-auto bg-white border border-[#C4D0CA] rounded-[3px] p-4 sm:p-6 space-y-5">
                  <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
                    <div>
                      <label className="block text-[11.5px] font-bold text-[#444444] mb-1">種別</label>
                      <select
                        value={draft.invoiceType}
                        onChange={(e) =>
                          setDraft({ ...draft, invoiceType: e.target.value as WorkspaceInvoiceType })
                        }
                        className="w-full h-9 px-2 rounded-[3px] border border-[#C4D0CA] text-[13px] bg-white"
                      >
                        <option value="invoice">請求書</option>
                        <option value="receipt">領収書</option>
                      </select>
                    </div>
                    <div>
                      <label className="block text-[11.5px] font-bold text-[#444444] mb-1">書類番号</label>
                      <input
                        type="text"
                        value={draft.docNumber}
                        onChange={(e) => setDraft({ ...draft, docNumber: e.target.value })}
                        className="w-full h-9 px-2.5 rounded-[3px] border border-[#C4D0CA] text-[13px] tabular-nums"
                      />
                    </div>
                    <div>
                      <label className="block text-[11.5px] font-bold text-[#444444] mb-1">ステータス</label>
                      <select
                        value={draft.status}
                        onChange={(e) =>
                          setDraft({ ...draft, status: e.target.value as WorkspaceInvoiceStatus })
                        }
                        className="w-full h-9 px-2 rounded-[3px] border border-[#C4D0CA] text-[13px] bg-white"
                      >
                        <option value="draft">下書き</option>
                        <option value="issued">発行済</option>
                        <option value="paid">入金済</option>
                        <option value="cancelled">取消</option>
                      </select>
                    </div>
                    <div>
                      <label className="block text-[11.5px] font-bold text-[#444444] mb-1">発行日</label>
                      <input
                        type="date"
                        value={draft.issueDate}
                        onChange={(e) => setDraft({ ...draft, issueDate: e.target.value })}
                        className="w-full h-9 px-2 rounded-[3px] border border-[#C4D0CA] text-[13px] tabular-nums"
                      />
                    </div>
                  </div>

                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                    <div>
                      <label className="block text-[11.5px] font-bold text-[#444444] mb-1">宛先名</label>
                      <input
                        type="text"
                        value={draft.recipientName}
                        onChange={(e) => setDraft({ ...draft, recipientName: e.target.value })}
                        placeholder="株式会社〇〇"
                        className="w-full h-9 px-2.5 rounded-[3px] border border-[#C4D0CA] text-[13px]"
                      />
                    </div>
                    <div>
                      <label className="block text-[11.5px] font-bold text-[#444444] mb-1">
                        {draft.invoiceType === 'receipt' ? '受領方法' : 'お支払期限'}
                      </label>
                      {draft.invoiceType === 'receipt' ? (
                        <input
                          type="text"
                          value={draft.paymentMethod}
                          onChange={(e) => setDraft({ ...draft, paymentMethod: e.target.value })}
                          placeholder="銀行振込 / クレジットカード / 現金"
                          className="w-full h-9 px-2.5 rounded-[3px] border border-[#C4D0CA] text-[13px]"
                        />
                      ) : (
                        <input
                          type="date"
                          value={draft.dueDate}
                          onChange={(e) => setDraft({ ...draft, dueDate: e.target.value })}
                          className="w-full h-9 px-2 rounded-[3px] border border-[#C4D0CA] text-[13px] tabular-nums"
                        />
                      )}
                    </div>
                    <div className="sm:col-span-2">
                      <label className="block text-[11.5px] font-bold text-[#444444] mb-1">件名</label>
                      <input
                        type="text"
                        value={draft.subject}
                        onChange={(e) => setDraft({ ...draft, subject: e.target.value })}
                        placeholder="業務委託料（〇月分）"
                        className="w-full h-9 px-2.5 rounded-[3px] border border-[#C4D0CA] text-[13px]"
                      />
                    </div>
                    <div className="sm:col-span-2">
                      <label className="block text-[11.5px] font-bold text-[#444444] mb-1">宛先住所</label>
                      <input
                        type="text"
                        value={draft.recipientAddress}
                        onChange={(e) => setDraft({ ...draft, recipientAddress: e.target.value })}
                        className="w-full h-9 px-2.5 rounded-[3px] border border-[#C4D0CA] text-[13px]"
                      />
                    </div>
                    {draft.invoiceType === 'receipt' && (
                      <div className="sm:col-span-2">
                        <label className="block text-[11.5px] font-bold text-[#444444] mb-1">但し書き</label>
                        <input
                          type="text"
                          value={draft.proviso}
                          onChange={(e) => setDraft({ ...draft, proviso: e.target.value })}
                          placeholder="お品代として"
                          className="w-full h-9 px-2.5 rounded-[3px] border border-[#C4D0CA] text-[13px]"
                        />
                      </div>
                    )}
                  </div>

                  {/* Line Items */}
                  <div className="space-y-2">
                    <div className="flex items-center justify-between">
                      <h2 className="text-[13px] font-bold text-[#222222]">明細行</h2>
                      <button
                        type="button"
                        onClick={addItem}
                        className="h-8 px-2.5 rounded-[3px] border border-[var(--brand)] text-[var(--brand)] hover:bg-[var(--brand-tint)] text-[12px] font-bold inline-flex items-center gap-1 cursor-pointer"
                      >
                        <Plus className="w-3.5 h-3.5" />
                        行を追加
                      </button>
                    </div>
                    <div className="space-y-2">
                      {draft.items.map((item) => (
                        <div
                          key={item.id}
                          className="p-2.5 rounded-[3px] border border-[#DCE3DF] bg-[#FBFDFC] grid grid-cols-12 gap-2 items-center"
                        >
                          <input
                            type="text"
                            value={item.description}
                            onChange={(e) => updateItem(item.id, { description: e.target.value })}
                            placeholder="品目・内容"
                            className="col-span-12 sm:col-span-5 h-9 px-2 rounded-[3px] border border-[#C4D0CA] bg-white text-[12.5px]"
                          />
                          <input
                            type="number"
                            step="any"
                            value={item.quantity}
                            onChange={(e) => updateItem(item.id, { quantity: Number(e.target.value) })}
                            aria-label="数量"
                            className="col-span-3 sm:col-span-1 h-9 px-1.5 rounded-[3px] border border-[#C4D0CA] bg-white text-[12.5px] text-right tabular-nums"
                          />
                          <input
                            type="text"
                            value={item.unit}
                            onChange={(e) => updateItem(item.id, { unit: e.target.value })}
                            placeholder="式"
                            aria-label="単位"
                            className="col-span-3 sm:col-span-1 h-9 px-1.5 rounded-[3px] border border-[#C4D0CA] bg-white text-[12.5px] text-center"
                          />
                          <input
                            type="number"
                            value={item.unitPrice}
                            onChange={(e) => updateItem(item.id, { unitPrice: Number(e.target.value) })}
                            aria-label="単価"
                            className="col-span-6 sm:col-span-2 h-9 px-2 rounded-[3px] border border-[#C4D0CA] bg-white text-[12.5px] text-right tabular-nums"
                          />
                          <select
                            value={item.taxRate}
                            onChange={(e) =>
                              updateItem(item.id, { taxRate: Number(e.target.value) as WorkspaceTaxRate })
                            }
                            aria-label="税率"
                            className="col-span-5 sm:col-span-2 h-9 px-1.5 rounded-[3px] border border-[#C4D0CA] bg-white text-[12px]"
                          >
                            <option value={10}>10%</option>
                            <option value={8}>8%（軽減）</option>
                            <option value={0}>非課税</option>
                          </select>
                          <div className="col-span-7 sm:col-span-1 flex items-center justify-end gap-1">
                            <button
                              type="button"
                              disabled={draft.items.length <= 1}
                              onClick={() => removeItem(item.id)}
                              aria-label="行削除"
                              className="h-8 w-8 rounded-full hover:bg-[#FDF2F2] text-[#9AA6A0] hover:text-[#C83232] inline-flex items-center justify-center disabled:opacity-30 cursor-pointer"
                            >
                              <Trash2 className="w-3.5 h-3.5" />
                            </button>
                          </div>
                        </div>
                      ))}
                    </div>

                    <div className="flex justify-end pt-2">
                      <div className="w-full sm:w-[280px] border border-[#C4D0CA] rounded-[3px] divide-y divide-[#DCE3DF] text-[12.5px]">
                        <div className="px-3 py-1.5 flex justify-between tabular-nums">
                          <span className="text-[#555555]">小計（税抜）</span>
                          <span>{formatYen(draft.subtotalAmount)}</span>
                        </div>
                        <div className="px-3 py-1.5 flex justify-between tabular-nums">
                          <span className="text-[#555555]">消費税（10%）</span>
                          <span>{formatYen(draft.tax10Amount)}</span>
                        </div>
                        {draft.tax8Amount > 0 && (
                          <div className="px-3 py-1.5 flex justify-between tabular-nums">
                            <span className="text-[#555555]">消費税（8%）</span>
                            <span>{formatYen(draft.tax8Amount)}</span>
                          </div>
                        )}
                        <div className="px-3 py-2 flex justify-between bg-[#F4F8F6] font-bold text-[15px] tabular-nums">
                          <span>合計（税込）</span>
                          <span>{formatYen(draft.totalAmount)}</span>
                        </div>
                      </div>
                    </div>
                  </div>

                  {/* Bank / Notes / Issuer */}
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 pt-3 border-t border-[#DCE3DF]">
                    {draft.invoiceType === 'invoice' && (
                      <div>
                        <label className="block text-[11.5px] font-bold text-[#444444] mb-1">お振込先</label>
                        <textarea
                          rows={3}
                          value={draft.bankInfo}
                          onChange={(e) => setDraft({ ...draft, bankInfo: e.target.value })}
                          placeholder="〇〇銀行 〇〇支店 普通 1234567"
                          className="w-full p-2 rounded-[3px] border border-[#C4D0CA] text-[12.5px]"
                        />
                      </div>
                    )}
                    <div className={draft.invoiceType === 'receipt' ? 'sm:col-span-2' : ''}>
                      <label className="block text-[11.5px] font-bold text-[#444444] mb-1">備考</label>
                      <textarea
                        rows={3}
                        value={draft.notes}
                        onChange={(e) => setDraft({ ...draft, notes: e.target.value })}
                        className="w-full p-2 rounded-[3px] border border-[#C4D0CA] text-[12.5px]"
                      />
                    </div>
                  </div>

                  <div className="pt-3 border-t border-[#DCE3DF] space-y-3">
                    <div className="flex items-center justify-between">
                      <h2 className="text-[13px] font-bold text-[#222222]">発行元情報（インボイス登録番号・電子印鑑）</h2>
                      {issuerDefaults.sealImageDataUrl && (
                        <label className="inline-flex items-center gap-1.5 text-[12px] text-[#333333] cursor-pointer">
                          <input
                            type="checkbox"
                            checked={Boolean(draft.sealDataUrl)}
                            onChange={(e) =>
                              setDraft({
                                ...draft,
                                sealDataUrl: e.target.checked ? issuerDefaults.sealImageDataUrl : null,
                              })
                            }
                            className="accent-[var(--brand)]"
                          />
                          電子印鑑を押印
                        </label>
                      )}
                    </div>
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                      <input
                        type="text"
                        value={draft.issuerName}
                        onChange={(e) => setDraft({ ...draft, issuerName: e.target.value })}
                        placeholder="発行元名称"
                        className="h-9 px-2.5 rounded-[3px] border border-[#C4D0CA] text-[12.5px]"
                      />
                      <input
                        type="text"
                        value={draft.issuerRegNumber}
                        onChange={(e) => setDraft({ ...draft, issuerRegNumber: e.target.value })}
                        placeholder="登録番号（例: T1234567890123）"
                        className="h-9 px-2.5 rounded-[3px] border border-[#C4D0CA] text-[12.5px] tabular-nums"
                      />
                      <input
                        type="text"
                        value={draft.issuerAddress}
                        onChange={(e) => setDraft({ ...draft, issuerAddress: e.target.value })}
                        placeholder="発行元住所"
                        className="h-9 px-2.5 rounded-[3px] border border-[#C4D0CA] text-[12.5px]"
                      />
                      <input
                        type="text"
                        value={draft.issuerPhone}
                        onChange={(e) => setDraft({ ...draft, issuerPhone: e.target.value })}
                        placeholder="電話番号"
                        className="h-9 px-2.5 rounded-[3px] border border-[#C4D0CA] text-[12.5px] tabular-nums"
                      />
                    </div>
                  </div>
                </div>
              )}
            </div>

            {/* Clean A4 Printable Sheet */}
            <div className="hidden print:block bg-white">
              <WorkspaceInvoiceSheet invoice={draft} />
            </div>
          </>
        )}
      </section>

      {shareOpen && draft && (
        <WorkspaceShareModal
          title={`${draft.docNumber}（${draft.recipientName || '宛先未入力'}）`}
          shareEnabled={draft.shareEnabled}
          shareToken={draft.shareToken}
          busy={shareBusy}
          onClose={() => setShareOpen(false)}
          onToggleEnabled={handleToggleShare}
        />
      )}
    </div>
  );
}
