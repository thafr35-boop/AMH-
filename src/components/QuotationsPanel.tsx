import { useMemo, useState } from 'react';
import {
  AlertTriangle,
  ArrowLeftCircle,
  FileText,
  MessageCircle,
  Plus,
  Printer,
  Search,
  Trash2,
  X,
} from 'lucide-react';
import { openInstalledWhatsAppApp } from '../lib/whatsapp';
import { printHtmlDocument } from '../lib/htmlPrint';
import { resolveLatestSellingPriceInCurrency } from '../lib/pricing';
import {
  addDaysISO,
  ALL_CURRENCIES,
  CURRENCY_NAMES,
  CurrencyCode,
  formatMoney,
  getEffectiveRates,
  Invoice,
  InvoiceItem,
  Party,
  Product,
  Quotation,
  QUOTATION_STATUS_LABELS,
  QuotationStatus,
  todayISO,
  WorkspaceSettings,
} from '../types/amh';

interface Props {
  quotations: Quotation[];
  invoices?: Invoice[];
  products: Product[];
  parties: Party[];
  settings: WorkspaceSettings;
  canDelete?: boolean;
  onCreateQuotation: (input: {
    partyId?: string;
    partyName: string;
    partyPhone?: string;
    currency: CurrencyCode;
    exchangeRate?: number;
    items: InvoiceItem[];
    discount: number;
    taxRate: number;
    validUntil: string;
    notes?: string;
    date?: string;
  }) => Promise<Quotation | null>;
  onDeleteQuotation: (quotation: Quotation) => Promise<void>;
  onConvertToInvoice: (quotation: Quotation) => void;
}

export function QuotationsPanel({
  quotations,
  invoices = [],
  products,
  parties,
  settings,
  canDelete = true,
  onCreateQuotation,
  onDeleteQuotation,
  onConvertToInvoice,
}: Props) {
  const baseCur = settings.baseCurrency || 'YER';
  const [search, setSearch] = useState('');
  const [statusFilter, setStatusFilter] = useState<'all' | QuotationStatus>('all');
  const [createOpen, setCreateOpen] = useState(false);
  const [deleteTarget, setDeleteTarget] = useState<Quotation | null>(null);
  const [deleting, setDeleting] = useState(false);

  // Create form state
  const [partyId, setPartyId] = useState('');
  const [partyName, setPartyName] = useState('');
  const [partyPhone, setPartyPhone] = useState('');
  const [currency, setCurrency] = useState<CurrencyCode>(baseCur);
  const [validUntil, setValidUntil] = useState(() => addDaysISO(todayISO(), 7));
  const [discount, setDiscount] = useState('0');
  const [taxRate, setTaxRate] = useState(String(settings.taxRate || 0));
  const [notes, setNotes] = useState('');
  const [items, setItems] = useState<InvoiceItem[]>([]);
  const [pickerProductId, setPickerProductId] = useState('');
  const [customItemName, setCustomItemName] = useState('');
  const [customItemPrice, setCustomItemPrice] = useState('');
  const [saving, setSaving] = useState(false);

  const customers = useMemo(
    () => parties.filter((p) => p.partyType === 'customer' || p.partyType === 'both'),
    [parties]
  );

  const filteredQuotations = useMemo(() => {
    const q = search.trim().toLowerCase();
    return quotations.filter((quo) => {
      if (statusFilter !== 'all' && quo.status !== statusFilter) return false;
      if (!q) return true;
      return (
        quo.quotationNo.toLowerCase().includes(q) ||
        quo.partyName.toLowerCase().includes(q) ||
        (quo.partyPhone || '').toLowerCase().includes(q)
      );
    });
  }, [quotations, search, statusFilter]);

  const subtotal = useMemo(
    () => Number(items.reduce((s, i) => s + i.qty * i.unitPrice, 0).toFixed(2)),
    [items]
  );
  const discountNum = Math.min(subtotal, Math.max(0, Number(discount) || 0));
  const taxNum = Number((((subtotal - discountNum) * (Number(taxRate) || 0)) / 100).toFixed(2));
  const grandTotal = Number((subtotal - discountNum + taxNum).toFixed(2));

  const handleSelectCustomer = (id: string) => {
    setPartyId(id);
    const found = customers.find((c) => c.id === id);
    if (found) {
      setPartyName(found.name);
      setPartyPhone(found.phone || '');
    }
  };

  const handleAddProductItem = () => {
    const prod = products.find((p) => p.id === pickerProductId);
    if (!prod) return;
    const rates = getEffectiveRates(settings);
    const activeParty = parties.find((p) => p.id === partyId);
    const latestPrice = resolveLatestSellingPriceInCurrency(
      prod,
      invoices,
      settings,
      currency,
      currency === baseCur ? 1 : rates[currency] || 1,
      activeParty?.priceTier || 'retail'
    );
    setItems((prev) => {
      const idx = prev.findIndex((i) => i.productId === prod.id);
      if (idx >= 0) {
        const copy = [...prev];
        const nextQty = copy[idx].qty + 1;
        copy[idx] = {
          ...copy[idx],
          qty: nextQty,
          total: Number((nextQty * copy[idx].unitPrice).toFixed(2)),
        };
        return copy;
      }
      return [
        ...prev,
        {
          productId: prod.id,
          name: prod.name,
          sku: prod.sku || '',
          qty: 1,
          unitPrice: latestPrice,
          costPrice: prod.costPrice || 0,
          total: latestPrice,
        },
      ];
    });
    setPickerProductId('');
  };

  const handleAddCustomItem = () => {
    if (!customItemName.trim()) return;
    const price = Math.max(0, Number(customItemPrice) || 0);
    setItems((prev) => [
      ...prev,
      {
        productId: '',
        name: customItemName.trim(),
        sku: '',
        qty: 1,
        unitPrice: price,
        costPrice: 0,
        total: price,
      },
    ]);
    setCustomItemName('');
    setCustomItemPrice('');
  };

  const handleSaveQuotation = async (e: React.FormEvent) => {
    e.preventDefault();
    if (items.length === 0) return;
    setSaving(true);
    try {
      const created = await onCreateQuotation({
        partyId: partyId || undefined,
        partyName: partyName.trim() || 'عميل نقدي',
        partyPhone: partyPhone.trim() || undefined,
        currency,
        items,
        discount: discountNum,
        taxRate: Number(taxRate) || 0,
        validUntil,
        notes: notes.trim() || undefined,
      });
      if (created) {
        setCreateOpen(false);
        setPartyId('');
        setPartyName('');
        setPartyPhone('');
        setItems([]);
        setDiscount('0');
        setNotes('');
      }
    } finally {
      setSaving(false);
    }
  };

  const handleSendQuotationWhatsApp = (q: Quotation) => {
    const phone =
      q.partyPhone || settings.whatsappFallbackPhone || settings.companyPhone || '+967771418679';
    const itemLines = q.items.map(
      (it, idx) =>
        `${idx + 1}. ${it.name} (${it.qty}×${formatMoney(it.unitPrice, q.currency)}=${formatMoney(
          it.total,
          q.currency
        )})`
    );
    const extras = [
      q.discount > 0 ? `خصم: ${formatMoney(q.discount, q.currency)}` : '',
      q.tax > 0 ? `ضريبة: ${formatMoney(q.tax, q.currency)}` : '',
    ]
      .filter(Boolean)
      .join(' | ');
    const text = [
      `*عرض سعر #${q.quotationNo}* | ${q.date} | ${settings.companyName || 'AMH'}`,
      `العميل: ${q.partyName} | صالح حتى: ${q.validUntil}`,
      ...itemLines,
      `الإجمالي: *${formatMoney(q.total, q.currency)}*${extras ? ` (${extras})` : ''}`,
      q.notes ? `ملاحظة: ${q.notes}` : '',
    ]
      .filter(Boolean)
      .join('\n');
    openInstalledWhatsAppApp(phone, text, settings.whatsappCountryCode);
  };

  const handlePrintQuotation = (q: Quotation) => {
    const rowsHtml = q.items
      .map(
        (it, idx) => `<tr>
        <td>${idx + 1}</td>
        <td>${it.name}</td>
        <td>${it.qty}</td>
        <td>${formatMoney(it.unitPrice, q.currency)}</td>
        <td><strong>${formatMoney(it.total, q.currency)}</strong></td>
      </tr>`
      )
      .join('');
    printHtmlDocument(`<!DOCTYPE html><html lang="ar" dir="rtl"><head><meta charset="utf-8"/>
      <title>عرض سعر ${q.quotationNo}</title>
      <style>
        body{font-family:Tahoma,Arial,sans-serif;padding:28px;color:#0f172a;background:#fff}
        .hdr{display:flex;justify-content:space-between;border-bottom:2px solid #0369a1;padding-bottom:12px;margin-bottom:16px}
        table{width:100%;border-collapse:collapse;font-size:13px;margin-top:14px}
        th,td{border:1px solid #cbd5e1;padding:8px;text-align:right}
        th{background:#f1f5f9}
        .sum{margin-top:16px;margin-right:auto;width:280px;font-size:13px}
        .sum div{display:flex;justify-content:space-between;padding:5px 0;border-bottom:1px solid #e2e8f0}
        .grand{font-size:15px;font-weight:700;color:#0369a1;border-bottom:none!important}
      </style></head><body>
      <div class="hdr">
        <div>
          <h2 style="margin:0">${settings.companyName || 'AMH للمحاسبة'}</h2>
          <div style="font-size:12px;color:#475569">${settings.companyAddress || ''} | ${settings.companyPhone || ''}</div>
        </div>
        <div style="text-align:left">
          <div style="font-size:18px;font-weight:700;color:#0369a1">عرض سعر (Quotation)</div>
          <div style="font-size:13px;font-weight:700">${q.quotationNo}</div>
        </div>
      </div>
      <div style="font-size:13px;margin-bottom:10px">
        <strong>العميل:</strong> ${q.partyName} ${q.partyPhone ? `(${q.partyPhone})` : ''} &nbsp;|&nbsp;
        <strong>التاريخ:</strong> ${q.date} &nbsp;|&nbsp;
        <strong>صالح حتى:</strong> ${q.validUntil}
      </div>
      <table>
        <thead><tr><th>#</th><th>الصنف / البيان</th><th>الكمية</th><th>سعر الوحدة</th><th>الإجمالي</th></tr></thead>
        <tbody>${rowsHtml}</tbody>
      </table>
      <div class="sum">
        <div><span>المجموع الفرعي</span><span>${formatMoney(q.subtotal, q.currency)}</span></div>
        ${q.discount > 0 ? `<div><span>الخصم</span><span>-${formatMoney(q.discount, q.currency)}</span></div>` : ''}
        ${q.tax > 0 ? `<div><span>الضريبة (${q.taxRate}%)</span><span>${formatMoney(q.tax, q.currency)}</span></div>` : ''}
        <div class="grand"><span>الإجمالي النهائي</span><span>${formatMoney(q.total, q.currency)}</span></div>
      </div>
      ${q.notes ? `<p style="font-size:12px;color:#334155;margin-top:18px">ملاحظات: ${q.notes}</p>` : ''}
    </body></html>`);
  };

  const handleConfirmDelete = async () => {
    if (!deleteTarget) return;
    setDeleting(true);
    try {
      await onDeleteQuotation(deleteTarget);
      setDeleteTarget(null);
    } finally {
      setDeleting(false);
    }
  };

  return (
    <div className="space-y-4">
      {/* Toolbar */}
      <div className="bg-white border border-slate-200 rounded-xl p-4 flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-2 flex-1 min-w-[220px]">
          <div className="relative flex-1 min-w-[200px]">
            <Search className="w-4 h-4 text-slate-400 absolute right-3 top-2.5" />
            <input
              type="text"
              placeholder="بحث برقم العرض أو اسم العميل أو الهاتف..."
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              className="w-full text-xs border border-slate-300 rounded-lg pr-9 pl-3 py-2"
            />
          </div>
          <select
            value={statusFilter}
            onChange={(e) => setStatusFilter(e.target.value as 'all' | QuotationStatus)}
            className="text-xs border border-slate-300 rounded-lg px-2.5 py-2 bg-white"
          >
            <option value="all">كل الحالات</option>
            <option value="open">ساري / مفتوح</option>
            <option value="converted">تم تحويله لفاتورة</option>
            <option value="expired">منتهي الصلاحية</option>
          </select>
        </div>

        <button
          type="button"
          onClick={() => setCreateOpen(true)}
          className="px-4 py-2 bg-sky-600 hover:bg-sky-700 text-white text-xs font-bold rounded-xl shadow-sm inline-flex items-center gap-1.5"
        >
          <Plus className="w-4 h-4" />
          إنشاء عرض سعر جديد
        </button>
      </div>

      {/* Quotations Table */}
      <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
        {filteredQuotations.length === 0 ? (
          <div className="p-10 text-center space-y-2">
            <FileText className="w-8 h-8 text-slate-300 mx-auto" />
            <p className="text-xs text-slate-500">
              لا توجد عروض أسعار مسجلة بعد — اضغط «إنشاء عرض سعر جديد» لتقديم تسعيرة احترافية للعميل.
            </p>
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-xs">
              <thead>
                <tr className="bg-slate-50 text-slate-600 border-b border-slate-200">
                  <th className="text-right py-2.5 px-3">رقم العرض</th>
                  <th className="text-right py-2.5 px-3">العميل</th>
                  <th className="text-right py-2.5 px-3">التاريخ / الصلاحية</th>
                  <th className="text-right py-2.5 px-3">عدد الأصناف</th>
                  <th className="text-right py-2.5 px-3">الإجمالي</th>
                  <th className="text-right py-2.5 px-3">الحالة</th>
                  <th className="text-right py-2.5 px-3">إجراءات</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {filteredQuotations.map((q) => (
                  <tr key={q.id} className="hover:bg-slate-50/70">
                    <td className="py-2.5 px-3 font-mono font-bold text-sky-700">
                      {q.quotationNo}
                    </td>
                    <td className="py-2.5 px-3">
                      <div className="font-semibold text-slate-900">{q.partyName}</div>
                      {q.partyPhone && (
                        <div className="text-[11px] font-mono text-slate-500">{q.partyPhone}</div>
                      )}
                    </td>
                    <td className="py-2.5 px-3 text-slate-600">
                      <div>{q.date}</div>
                      <div className="text-[11px] text-slate-400">حتى {q.validUntil}</div>
                    </td>
                    <td className="py-2.5 px-3 font-mono">{q.items.length}</td>
                    <td className="py-2.5 px-3 font-mono font-bold text-slate-900">
                      {formatMoney(q.total, q.currency)}
                    </td>
                    <td className="py-2.5 px-3">
                      <span
                        className={`px-2 py-0.5 rounded text-[11px] font-semibold ${
                          q.status === 'converted'
                            ? 'bg-emerald-50 text-emerald-700'
                            : q.status === 'open'
                            ? 'bg-sky-50 text-sky-700'
                            : 'bg-slate-100 text-slate-600'
                        }`}
                      >
                        {QUOTATION_STATUS_LABELS[q.status]}
                        {q.convertedInvoiceNo ? ` (${q.convertedInvoiceNo})` : ''}
                      </span>
                    </td>
                    <td className="py-2.5 px-3">
                      <div className="flex flex-wrap items-center gap-1.5">
                        <button
                          type="button"
                          onClick={() => onConvertToInvoice(q)}
                          className="px-2.5 py-1 bg-emerald-600 hover:bg-emerald-700 text-white rounded-lg text-[11px] font-bold inline-flex items-center gap-1"
                          title="تحويل إلى فاتورة بيع"
                        >
                          <ArrowLeftCircle className="w-3.5 h-3.5" />
                          تحويل لفاتورة
                        </button>
                        <button
                          type="button"
                          onClick={() => handlePrintQuotation(q)}
                          className="p-1.5 text-slate-600 hover:text-sky-700 hover:bg-sky-50 rounded"
                          title="معاينة / طباعة A4"
                        >
                          <Printer className="w-3.5 h-3.5" />
                        </button>
                        <button
                          type="button"
                          onClick={() => handleSendQuotationWhatsApp(q)}
                          className="p-1.5 text-emerald-600 hover:bg-emerald-50 rounded"
                          title="إرسال عبر واتساب"
                        >
                          <MessageCircle className="w-3.5 h-3.5" />
                        </button>
                        {canDelete && (
                          <button
                            type="button"
                            onClick={() => setDeleteTarget(q)}
                            className="p-1.5 text-rose-600 hover:bg-rose-50 rounded"
                            title="حذف عرض السعر"
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                          </button>
                        )}
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>

      {/* Create Quotation Modal */}
      {createOpen && (
        <div className="fixed inset-0 z-50 bg-slate-900/60 flex items-center justify-center p-4 overflow-y-auto">
          <form
            onSubmit={handleSaveQuotation}
            className="bg-white rounded-2xl max-w-3xl w-full p-5 space-y-4 shadow-xl border border-slate-200 my-auto max-h-[90dvh] overflow-y-auto"
          >
            <div className="flex items-center justify-between border-b border-slate-200 pb-3">
              <h3 className="text-base font-bold text-slate-900">إنشاء عرض سعر جديد</h3>
              <button
                type="button"
                onClick={() => setCreateOpen(false)}
                className="p-1.5 text-slate-400 hover:text-slate-700 rounded-lg"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
              <div>
                <label className="block text-xs font-medium text-slate-600 mb-1">
                  اختيار عميل مسجل
                </label>
                <select
                  value={partyId}
                  onChange={(e) => handleSelectCustomer(e.target.value)}
                  className="w-full text-xs border border-slate-300 rounded-lg px-2.5 py-2 bg-white"
                >
                  <option value="">-- عميل جديد / نقدي --</option>
                  {customers.map((c) => (
                    <option key={c.id} value={c.id}>
                      {c.name}
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-600 mb-1">اسم العميل</label>
                <input
                  type="text"
                  required
                  placeholder="اسم العميل أو الجهة..."
                  value={partyName}
                  onChange={(e) => setPartyName(e.target.value)}
                  className="w-full text-xs border border-slate-300 rounded-lg px-2.5 py-2"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-600 mb-1">رقم الواتساب</label>
                <input
                  type="tel"
                  placeholder="+967..."
                  value={partyPhone}
                  onChange={(e) => setPartyPhone(e.target.value)}
                  className="w-full text-xs font-mono border border-slate-300 rounded-lg px-2.5 py-2"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-600 mb-1">العملة</label>
                <select
                  value={currency}
                  onChange={(e) => setCurrency(e.target.value as CurrencyCode)}
                  className="w-full text-xs border border-slate-300 rounded-lg px-2.5 py-2 bg-white"
                >
                  {ALL_CURRENCIES.map((c) => (
                    <option key={c} value={c}>
                      {CURRENCY_NAMES[c]}
                    </option>
                  ))}
                </select>
              </div>
            </div>

            {/* Add items */}
            <div className="p-3 bg-slate-50 border border-slate-200 rounded-xl space-y-2.5">
              <div className="flex flex-wrap gap-2">
                <select
                  value={pickerProductId}
                  onChange={(e) => setPickerProductId(e.target.value)}
                  className="flex-1 min-w-[200px] text-xs border border-slate-300 rounded-lg px-2.5 py-2 bg-white"
                >
                  <option value="">-- اختر صنف من المخزون لإضافته --</option>
                  {products.map((p) => {
                    const rates = getEffectiveRates(settings);
                    const pCurPrice = resolveLatestSellingPriceInCurrency(
                      p,
                      invoices,
                      settings,
                      currency,
                      currency === baseCur ? 1 : rates[currency] || 1,
                      parties.find((pt) => pt.id === partyId)?.priceTier || 'retail'
                    );
                    return (
                      <option key={p.id} value={p.id}>
                        {p.name} ({formatMoney(pCurPrice, currency)})
                      </option>
                    );
                  })}
                </select>
                <button
                  type="button"
                  onClick={handleAddProductItem}
                  disabled={!pickerProductId}
                  className="px-3 py-2 text-xs font-bold bg-sky-600 text-white rounded-lg hover:bg-sky-700 disabled:opacity-50"
                >
                  + إضافة الصنف
                </button>
              </div>

              <div className="flex flex-wrap gap-2">
                <input
                  type="text"
                  placeholder="أو أضف بند/خدمة حرة..."
                  value={customItemName}
                  onChange={(e) => setCustomItemName(e.target.value)}
                  className="flex-1 min-w-[180px] text-xs border border-slate-300 rounded-lg px-2.5 py-1.5 bg-white"
                />
                <input
                  type="number"
                  step="any"
                  placeholder="السعر"
                  value={customItemPrice}
                  onChange={(e) => setCustomItemPrice(e.target.value)}
                  className="w-28 text-xs font-mono border border-slate-300 rounded-lg px-2.5 py-1.5 bg-white"
                />
                <button
                  type="button"
                  onClick={handleAddCustomItem}
                  disabled={!customItemName.trim()}
                  className="px-3 py-1.5 text-xs font-medium border border-slate-300 bg-white rounded-lg hover:bg-slate-100 disabled:opacity-50"
                >
                  + بند حر
                </button>
              </div>
            </div>

            {/* Items list */}
            {items.length > 0 && (
              <div className="border border-slate-200 rounded-xl overflow-hidden">
                <table className="w-full text-xs">
                  <thead>
                    <tr className="bg-slate-50 text-slate-600 border-b border-slate-200">
                      <th className="text-right py-2 px-3">الصنف</th>
                      <th className="text-right py-2 px-3 w-20">الكمية</th>
                      <th className="text-right py-2 px-3 w-28">السعر</th>
                      <th className="text-right py-2 px-3 w-28">الإجمالي</th>
                      <th className="w-10"></th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {items.map((it, idx) => (
                      <tr key={`${it.productId || 'custom'}_${idx}`}>
                        <td className="py-2 px-3 font-medium text-slate-900">{it.name}</td>
                        <td className="py-2 px-3">
                          <input
                            type="number"
                            min={1}
                            value={it.qty}
                            onChange={(e) => {
                              const q = Math.max(1, Number(e.target.value) || 1);
                              setItems((prev) =>
                                prev.map((row, i) =>
                                  i === idx
                                    ? { ...row, qty: q, total: Number((q * row.unitPrice).toFixed(2)) }
                                    : row
                                )
                              );
                            }}
                            className="w-16 text-center font-mono border border-slate-300 rounded py-1"
                          />
                        </td>
                        <td className="py-2 px-3">
                          <input
                            type="number"
                            step="any"
                            min={0}
                            value={it.unitPrice}
                            onChange={(e) => {
                              const pr = Math.max(0, Number(e.target.value) || 0);
                              setItems((prev) =>
                                prev.map((row, i) =>
                                  i === idx
                                    ? { ...row, unitPrice: pr, total: Number((row.qty * pr).toFixed(2)) }
                                    : row
                                )
                              );
                            }}
                            className="w-24 font-mono border border-slate-300 rounded px-2 py-1"
                          />
                        </td>
                        <td className="py-2 px-3 font-mono font-bold">
                          {formatMoney(it.total, currency)}
                        </td>
                        <td className="py-2 px-2">
                          <button
                            type="button"
                            onClick={() => setItems((prev) => prev.filter((_, i) => i !== idx))}
                            className="text-rose-500 hover:text-rose-700 p-1"
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                          </button>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}

            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
              <div>
                <label className="block text-xs font-medium text-slate-600 mb-1">صالح حتى تاريخ</label>
                <input
                  type="date"
                  value={validUntil}
                  onChange={(e) => setValidUntil(e.target.value)}
                  className="w-full text-xs border border-slate-300 rounded-lg px-2.5 py-2"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-600 mb-1">الخصم</label>
                <input
                  type="number"
                  step="any"
                  min={0}
                  value={discount}
                  onChange={(e) => setDiscount(e.target.value)}
                  className="w-full text-xs font-mono border border-slate-300 rounded-lg px-2.5 py-2"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-600 mb-1">الضريبة %</label>
                <input
                  type="number"
                  step="any"
                  min={0}
                  value={taxRate}
                  onChange={(e) => setTaxRate(e.target.value)}
                  className="w-full text-xs font-mono border border-slate-300 rounded-lg px-2.5 py-2"
                />
              </div>
            </div>

            <input
              type="text"
              placeholder="ملاحظات وشروط عرض السعر..."
              value={notes}
              onChange={(e) => setNotes(e.target.value)}
              className="w-full text-xs border border-slate-300 rounded-lg px-3 py-2"
            />

            <div className="flex items-center justify-between pt-3 border-t border-slate-200">
              <div className="text-sm font-bold text-sky-700">
                الإجمالي: {formatMoney(grandTotal, currency)}
              </div>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => setCreateOpen(false)}
                  className="px-4 py-2 text-xs font-medium text-slate-700 border border-slate-300 rounded-lg hover:bg-slate-50"
                >
                  إلغاء
                </button>
                <button
                  type="submit"
                  disabled={saving || items.length === 0}
                  className="px-5 py-2 text-xs font-bold text-white bg-sky-600 hover:bg-sky-700 rounded-lg disabled:opacity-50"
                >
                  {saving ? 'جارٍ الحفظ...' : 'حفظ عرض السعر'}
                </button>
              </div>
            </div>
          </form>
        </div>
      )}

      {/* Delete Warning Modal */}
      {deleteTarget && (
        <div className="fixed inset-0 z-50 bg-slate-900/60 flex items-center justify-center p-4">
          <div className="bg-white rounded-2xl max-w-md w-full p-5 space-y-4 shadow-xl border border-rose-200">
            <div className="flex items-start gap-3">
              <div className="p-2.5 bg-rose-100 text-rose-700 rounded-xl shrink-0">
                <AlertTriangle className="w-5 h-5" />
              </div>
              <div>
                <h3 className="text-base font-bold text-slate-900">
                  تحذير: حذف عرض السعر ({deleteTarget.quotationNo})
                </h3>
                <p className="text-xs text-slate-600 mt-1">
                  هل أنت متأكد من حذف عرض السعر الخاص بالعميل {deleteTarget.partyName}؟ لا يمكن
                  التراجع عن الحذف.
                </p>
              </div>
            </div>
            <div className="flex items-center justify-end gap-2 pt-2 border-t border-slate-100">
              <button
                type="button"
                onClick={() => setDeleteTarget(null)}
                className="px-4 py-2 text-xs font-medium text-slate-700 border border-slate-300 rounded-lg hover:bg-slate-50"
              >
                إلغاء
              </button>
              <button
                type="button"
                disabled={deleting}
                onClick={() => void handleConfirmDelete()}
                className="px-4 py-2 text-xs font-bold text-white bg-rose-600 hover:bg-rose-700 rounded-lg disabled:opacity-60"
              >
                {deleting ? 'جارٍ الحذف...' : 'نعم، احذف عرض السعر'}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
