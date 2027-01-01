import { useDeferredValue, useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  FileDown,
  Plus,
  Search,
  ShieldCheck,
  Wrench,
  X,
} from 'lucide-react';
import { downloadTableReportPdf } from '../../lib/universalTablePdf';
import {
  convertToBase,
  formatMoney,
  IMEI_STATUS_LABELS,
  ImeiRecord,
  ImeiStatus,
  Invoice,
  Product,
  REPAIR_STATUS_LABELS,
  RepairCard,
  todayISO,
  WorkspaceSettings,
} from '../../types/amh';
import { SearchableSelect } from '../SearchableSelect';
import { OperationTimeBadge } from '../OperationTimeBadge';

interface Props {
  imeis: ImeiRecord[];
  products: Product[];
  invoices?: Invoice[];
  repairs?: RepairCard[];
  settings: WorkspaceSettings;
  onAddImei: (input: {
    imei: string;
    imei2?: string;
    productId: string;
    productName: string;
    brand?: string;
    color?: string;
    storage?: string;
    supplierName?: string;
    purchaseInvoiceNo?: string;
    purchasePrice: number;
    notes?: string;
  }) => Promise<void>;
  onUpdateImeiStatus: (id: string, patch: Partial<ImeiRecord>) => Promise<void>;
}

export function ImeiView({
  imeis,
  products,
  invoices = [],
  repairs = [],
  settings,
  onAddImei,
  onUpdateImeiStatus,
}: Props) {
  const [search, setSearch] = useState('');
  const deferredSearch = useDeferredValue(search);
  const [statusFilter, setStatusFilter] = useState<'all' | ImeiStatus>('all');
  const [visibleCount, setVisibleCount] = useState(80);
  const [modalOpen, setModalOpen] = useState(false);
  const [saving, setSaving] = useState(false);
  const [formError, setFormError] = useState<string | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);

  const [imei, setImei] = useState('');
  const [imei2, setImei2] = useState('');
  const [productId, setProductId] = useState('');
  const [color, setColor] = useState('');
  const [storage, setStorage] = useState('256GB');
  const [purchasePrice, setPurchasePrice] = useState(0);
  const [notes, setNotes] = useState('');

  useEffect(() => {
    setVisibleCount(80);
  }, [deferredSearch, statusFilter]);

  const serialProducts = useMemo(
    () => products.filter((p) => p.requiresImei || p.category === 'smartphone' || p.category === 'electronics'),
    [products]
  );

  const filtered = useMemo(() => {
    const q = deferredSearch.trim().toLowerCase();
    return imeis.filter((r) => {
      if (statusFilter !== 'all' && r.status !== statusFilter) return false;
      if (!q) return true;
      return (
        r.imei.toLowerCase().includes(q) ||
        (r.imei2 || '').toLowerCase().includes(q) ||
        r.productName.toLowerCase().includes(q) ||
        (r.customerName || '').toLowerCase().includes(q) ||
        (r.supplierName || '').toLowerCase().includes(q)
      );
    });
  }, [imeis, statusFilter, deferredSearch]);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    const prod = products.find((p) => p.id === productId);
    if (!prod || imei.trim().length < 4) {
      setFormError('يرجى اختيار الصنف وإدخال رقم IMEI صحيح (4 أحرف على الأقل).');
      return;
    }
    setSaving(true);
    setFormError(null);
    try {
      await onAddImei({
        imei: imei.trim(),
        imei2: imei2.trim(),
        productId: prod.id,
        productName: prod.name,
        brand: prod.brand,
        color: color.trim(),
        storage: storage.trim(),
        supplierName: prod.supplierName,
        purchasePrice: Number(purchasePrice) || prod.costPrice,
        notes: notes.trim(),
      });
      setModalOpen(false);
      setImei('');
      setImei2('');
      setColor('');
      setNotes('');
    } catch (err) {
      setFormError(err instanceof Error ? err.message : 'تعذر تسجيل الرقم التسلسلي.');
    } finally {
      setSaving(false);
    }
  };

  const today = todayISO();
  const [warrantyScanQuery, setWarrantyScanQuery] = useState('');

  const trackedLifecycle = useMemo(() => {
    const q = warrantyScanQuery.trim().toLowerCase();
    if (q.length < 4) return null;

    const rec =
      imeis.find(
        (r) =>
          String(r?.imei || '').trim().toLowerCase() === q ||
          String(r?.imei2 || '').trim().toLowerCase() === q
      ) ||
      imeis.find(
        (r) =>
          String(r?.imei || '').toLowerCase().includes(q) ||
          String(r?.imei2 || '').toLowerCase().includes(q)
      );

    const recImeiLower = String(rec?.imei || '').trim().toLowerCase();
    const linkedInvoices = invoices.filter(
      (inv) =>
        inv &&
        (inv as { isDeleted?: boolean }).isDeleted !== true &&
        inv.status !== 'cancelled' &&
        (inv.items || []).some(
          (it) =>
            String(it?.imei || '').trim().toLowerCase() === q ||
            (recImeiLower && String(it?.imei || '').trim().toLowerCase() === recImeiLower)
        )
    );
    const saleInv = linkedInvoices.find((i) => i.invoiceType === 'sale');
    const purchaseInv = linkedInvoices.find((i) => i.invoiceType === 'purchase');

    const linkedRepairs = repairs.filter(
      (rep) =>
        rep &&
        (rep as { isDeleted?: boolean }).isDeleted !== true &&
        (String(rep?.imei || '').trim().toLowerCase() === q ||
          (recImeiLower && String(rep?.imei || '').trim().toLowerCase() === recImeiLower))
    );

    if (!rec && linkedInvoices.length === 0 && linkedRepairs.length === 0) {
      return { notFound: true as const };
    }

    const warrantyExpiry = rec?.warrantyExpiry || '';
    let warrantyDaysLeft: number | null = null;
    if (warrantyExpiry) {
      const todayMs = new Date(`${today}T00:00:00`).getTime();
      const expMs = new Date(`${warrantyExpiry}T00:00:00`).getTime();
      warrantyDaysLeft = Math.ceil((expMs - todayMs) / 86400000);
    }

    const saleItem = saleInv?.items.find(
      (it) =>
        (it.imei || '').trim().toLowerCase() === (rec?.imei || q).trim().toLowerCase()
    );
    const salePriceBase =
      saleInv && saleItem
        ? convertToBase(saleItem.unitPrice, saleInv.exchangeRate)
        : null;
    const costBase = rec?.purchasePrice ?? saleItem?.costPrice ?? 0;
    const profitBase =
      salePriceBase !== null ? Number((salePriceBase - costBase).toFixed(2)) : null;

    return {
      notFound: false as const,
      rec,
      saleInv,
      purchaseInv,
      linkedRepairs,
      warrantyExpiry,
      warrantyDaysLeft,
      salePriceBase,
      costBase,
      profitBase,
    };
  }, [warrantyScanQuery, imeis, invoices, repairs, today]);

  return (
    <div className="space-y-6">
      {actionError && (
        <div className="p-3 rounded-xl border border-rose-200 bg-rose-50 text-rose-900 text-xs font-bold flex items-center justify-between gap-2">
          <span>{actionError}</span>
          <button type="button" onClick={() => setActionError(null)} className="p-1 rounded hover:bg-black/10">
            <X className="w-3.5 h-3.5" />
          </button>
        </div>
      )}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="font-display text-2xl font-bold text-slate-900">
            سجل الأرقام التسلسلية والكفالات (IMEI / Serial)
          </h1>
          <p className="text-xs text-slate-500 mt-0.5">
            تتبع كامل لدورة حياة كل هاتف ذكي: المورد، فاتورة الشراء، العميل، فاتورة البيع، فحص الكفالة وسجل الصيانة
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={async () => {
              await downloadTableReportPdf(
                {
                  title: 'سجل الأرقام التسلسلية والكفالات (IMEI)',
                  subtitle: `عدد الأجهزة: ${filtered.length}`,
                  filename: `سجل-IMEI-${todayISO()}.pdf`,
                  orientation: 'landscape',
                  columns: [
                    { label: 'IMEI / Serial', width: 1.6, align: 'center', mono: true },
                    { label: 'الصنف / الجهاز', width: 2.0, align: 'right', tone: 'bold' },
                    { label: 'الحالة', width: 1.0, align: 'center' },
                    { label: 'العميل', width: 1.4, align: 'right' },
                    { label: 'المورد', width: 1.3, align: 'right' },
                    { label: 'سعر الشراء', width: 1.0, align: 'left', mono: true },
                    { label: 'تاريخ الشراء', width: 1.0, align: 'center', mono: true },
                  ],
                  rows: filtered.map((r) => [
                    r.imei,
                    r.productName,
                    IMEI_STATUS_LABELS[r.status],
                    r.customerName || '—',
                    r.supplierName || '—',
                    formatMoney(r.purchasePrice || 0, settings.baseCurrency),
                    r.purchaseDate || '—',
                  ]),
                },
                settings
              );
            }}
            className="px-3.5 py-2 text-xs font-bold bg-rose-700 hover:bg-rose-800 text-white rounded-lg flex items-center gap-1.5 whitespace-nowrap"
          >
            <FileDown className="w-3.5 h-3.5" />
            <span>تحميل PDF</span>
          </button>
          <button
            type="button"
            data-amh-write="true"
            onClick={() => {
              const first = serialProducts[0];
              setProductId(first?.id || '');
              setPurchasePrice(first?.costPrice || 0);
              setModalOpen(true);
            }}
            className="px-4 py-2 text-xs font-semibold bg-slate-900 hover:bg-slate-800 text-[#F4D87B] rounded-lg flex items-center gap-1.5 whitespace-nowrap"
          >
            <Plus className="w-4 h-4" />
            <span>تسجيل رقم IMEI جديد</span>
          </button>
        </div>
      </div>

      {/* Crystal Instant IMEI / Warranty & Lifecycle Checker */}
      <div className="bg-gradient-to-l from-sky-50/80 to-white border border-sky-200 rounded-xl p-4 space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <ShieldCheck className="w-5 h-5 text-sky-700" />
            <div>
              <h2 className="font-display text-sm font-bold text-slate-900">
                فاحص الكفالة وتتبع السيريال الفوري (نظام كريستال لمحلات الجوالات)
              </h2>
              <p className="text-[11px] text-slate-600">
                امسح بالباركود أو اكتب رقم الـ IMEI لمعرفة المورد، فاتورة البيع، صلاحية الكفالة بالأيام، وسجل الصيانة فوراً
              </p>
            </div>
          </div>
          {warrantyScanQuery && (
            <button
              type="button"
              onClick={() => setWarrantyScanQuery('')}
              className="text-[11px] font-medium text-slate-500 hover:text-slate-900"
            >
              مسح الفحص
            </button>
          )}
        </div>

        <div className="relative">
          <Search className="w-4 h-4 text-sky-600 absolute right-3 top-1/2 -translate-y-1/2" />
          <input
            type="text"
            dir="ltr"
            value={warrantyScanQuery}
            onChange={(e) => setWarrantyScanQuery(e.target.value)}
            placeholder="امسح أو أدخل رقم الـ IMEI (مثال: 35849209...) لفحص الكفالة وسجل الجهاز..."
            className="w-full pr-10 pl-3 py-2.5 text-xs font-mono-num bg-white border border-sky-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-[#D9B23B]/60"
          />
        </div>

        {trackedLifecycle && trackedLifecycle.notFound && (
          <div className="p-3 bg-amber-50 border border-amber-200 rounded-lg text-xs text-amber-900 flex items-center gap-2">
            <AlertTriangle className="w-4 h-4 text-amber-700 shrink-0" />
            <span>لم يتم العثور على أي سجل أو فاتورة أو صيانة مرتبطة برقم السيريال "{warrantyScanQuery}".</span>
          </div>
        )}

        {trackedLifecycle && !trackedLifecycle.notFound && (
          <div className="bg-white border border-slate-200 rounded-xl p-4 space-y-3 text-xs">
            <div className="flex flex-wrap items-center justify-between gap-2 pb-3 border-b border-slate-200">
              <div>
                <div className="font-bold text-sm text-slate-900">
                  {trackedLifecycle.rec?.productName ||
                    trackedLifecycle.linkedRepairs[0]?.deviceModel ||
                    'جهاز مسجل'}
                </div>
                <div className="font-mono-num text-[11px] text-slate-500" dir="ltr">
                  IMEI: {trackedLifecycle.rec?.imei || warrantyScanQuery}
                  {trackedLifecycle.rec?.imei2 ? ` · IMEI2: ${trackedLifecycle.rec.imei2}` : ''}
                </div>
              </div>
              <div className="flex flex-wrap items-center gap-2">
                {trackedLifecycle.rec && (
                  <span className="px-2.5 py-1 rounded-md font-semibold bg-slate-100 text-slate-800 border border-slate-200">
                    الحالة: {IMEI_STATUS_LABELS[trackedLifecycle.rec.status]}
                  </span>
                )}
                {trackedLifecycle.warrantyDaysLeft !== null ? (
                  trackedLifecycle.warrantyDaysLeft >= 0 ? (
                    <span className="px-2.5 py-1 rounded-md font-bold bg-emerald-100 text-emerald-900 border border-emerald-200 inline-flex items-center gap-1">
                      <CheckCircle2 className="w-3.5 h-3.5" />
                      <span>
                        الكفالة سارية — متبقي {trackedLifecycle.warrantyDaysLeft} يوم (حتى{' '}
                        {trackedLifecycle.warrantyExpiry})
                      </span>
                    </span>
                  ) : (
                    <span className="px-2.5 py-1 rounded-md font-bold bg-red-100 text-red-900 border border-red-200 inline-flex items-center gap-1">
                      <AlertTriangle className="w-3.5 h-3.5" />
                      <span>
                        الكفالة منتهية منذ {Math.abs(trackedLifecycle.warrantyDaysLeft)} يوم (انتهت{' '}
                        {trackedLifecycle.warrantyExpiry})
                      </span>
                    </span>
                  )
                ) : (
                  <span className="px-2.5 py-1 rounded-md bg-slate-100 text-slate-600">
                    الكفالة تبدأ عند البيع
                  </span>
                )}
              </div>
            </div>

            <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
              <div className="p-3 bg-slate-50 border border-slate-200 rounded-lg space-y-1">
                <div className="font-bold text-slate-800">1) التوريد والمورد</div>
                <div>المورد: {trackedLifecycle.rec?.supplierName || trackedLifecycle.purchaseInv?.partyName || '—'}</div>
                <div className="font-mono-num text-slate-600">
                  فاتورة الشراء: {trackedLifecycle.rec?.purchaseInvoiceNo || trackedLifecycle.purchaseInv?.invoiceNo || '—'}
                </div>
                <div className="font-mono-num text-slate-700" dir="ltr">
                  التكلفة: {formatMoney(trackedLifecycle.costBase, settings.baseCurrency)}
                </div>
              </div>

              <div className="p-3 bg-sky-50/60 border border-sky-200 rounded-lg space-y-1">
                <div className="font-bold text-sky-950">2) البيع والعميل</div>
                <div>العميل: {trackedLifecycle.rec?.customerName || trackedLifecycle.saleInv?.partyName || 'لم يُبع بعد'}</div>
                <div className="font-mono-num text-slate-600">
                  فاتورة البيع: {trackedLifecycle.rec?.saleInvoiceNo || trackedLifecycle.saleInv?.invoiceNo || '—'}
                  {(trackedLifecycle.rec?.saleDate || trackedLifecycle.saleInv?.date)
                    ? ` · ${trackedLifecycle.rec?.saleDate || trackedLifecycle.saleInv?.date}`
                    : ''}
                </div>
                {trackedLifecycle.salePriceBase !== null && (
                  <div className="font-mono-num text-emerald-700 font-semibold" dir="ltr">
                    البيع: {formatMoney(trackedLifecycle.salePriceBase, settings.baseCurrency)}
                    {trackedLifecycle.profitBase !== null
                      ? ` (ربح: ${formatMoney(trackedLifecycle.profitBase, settings.baseCurrency)})`
                      : ''}
                  </div>
                )}
              </div>

              <div className="p-3 bg-amber-50/60 border border-amber-200 rounded-lg space-y-1">
                <div className="font-bold text-amber-950 inline-flex items-center gap-1">
                  <Wrench className="w-3.5 h-3.5" />
                  <span>3) سجل الصيانة ({trackedLifecycle.linkedRepairs.length})</span>
                </div>
                {trackedLifecycle.linkedRepairs.length === 0 ? (
                  <div className="text-slate-500">لم يدخل هذا الجهاز الصيانة من قبل.</div>
                ) : (
                  <div className="space-y-1 max-h-20 overflow-y-auto">
                    {trackedLifecycle.linkedRepairs.map((rep) => (
                      <div key={rep.id} className="text-[11px] border-b border-amber-200/70 pb-1 last:border-0">
                        <span className="font-mono-num font-bold text-amber-900">{rep.ticketNo}</span> —{' '}
                        <span>{rep.reportedFault}</span> ({REPAIR_STATUS_LABELS[rep.status]})
                      </div>
                    ))}
                  </div>
                )}
              </div>
            </div>
          </div>
        )}
      </div>

      {/* Search & Status Tabs */}
      <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
        <div className="p-4 border-b border-slate-200 flex flex-wrap items-center justify-between gap-3">
          <div className="flex flex-wrap items-center gap-1 p-1 bg-slate-100 rounded-lg">
            {(
              [
                ['all', `الكل (${imeis.length})`],
                ['in_stock', 'بالمخزون'],
                ['sold', 'مباع'],
                ['in_repair', 'في الصيانة'],
                ['returned', 'مرتجع'],
                ['defective', 'تالف'],
              ] as const
            ).map(([key, label]) => (
              <button
                key={key}
                type="button"
                onClick={() => setStatusFilter(key)}
                className={`px-3 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap ${
                  statusFilter === key
                    ? 'bg-white text-slate-900 shadow-xs'
                    : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                {label}
              </button>
            ))}
          </div>

          <div className="relative w-full sm:w-80">
            <Search className="w-4 h-4 text-slate-400 absolute right-3 top-1/2 -translate-y-1/2" />
            <input
              type="text"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="امسح أو اكتب رقم IMEI للبحث الفوري..."
              className="w-full pr-9 pl-3 py-2 text-xs bg-slate-50 border border-slate-200 rounded-lg focus:outline-none focus:bg-white focus:ring-2 focus:ring-[#D9B23B]/60"
            />
          </div>
        </div>

        {filtered.length === 0 ? (
          <div className="p-10 text-center text-xs text-slate-500">
            لا توجد أرقام IMEI مطابقة للبحث الحالي.
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-xs">
              <thead>
                <tr className="bg-slate-50 border-b border-slate-200 text-slate-600">
                  <th className="py-3 px-4 text-right font-medium">IMEI 1 / 2</th>
                  <th className="py-3 px-3 text-right font-medium">الجهاز والمواصفات</th>
                  <th className="py-3 px-3 text-right font-medium">التوريد (المورد)</th>
                  <th className="py-3 px-3 text-right font-medium">البيع والعميل</th>
                  <th className="py-3 px-3 text-right font-medium">الكفالة</th>
                  <th className="py-3 px-4 text-right font-medium">الحالة</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {filtered.slice(0, visibleCount).map((rec) => {
                  const warrantyValid = rec.warrantyExpiry && rec.warrantyExpiry >= today;
                  return (
                    <tr key={rec.id} className="hover:bg-slate-50/70">
                      <td className="py-3 px-4 font-mono-num" dir="ltr">
                        <div className="font-semibold text-slate-900">{rec.imei}</div>
                        {rec.imei2 && <div className="text-[11px] text-slate-500">{rec.imei2}</div>}
                        <OperationTimeBadge
                          createdAt={rec.createdAt}
                          updatedAt={rec.updatedAt}
                          stacked
                          className="mt-1"
                        />
                      </td>
                      <td className="py-3 px-3">
                        <div className="font-medium text-slate-900">{rec.productName}</div>
                        <div className="text-[11px] text-slate-500">
                          {[rec.brand, rec.storage, rec.color].filter(Boolean).join(' · ') || '—'}
                        </div>
                      </td>
                      <td className="py-3 px-3">
                        <div className="text-slate-800">{rec.supplierName || '—'}</div>
                        <div className="text-[11px] text-slate-500 font-mono-num">
                          {formatMoney(rec.purchasePrice, settings.baseCurrency)}
                          {rec.purchaseInvoiceNo ? ` · ${rec.purchaseInvoiceNo}` : ''}
                        </div>
                      </td>
                      <td className="py-3 px-3">
                        {rec.customerName ? (
                          <>
                            <div className="font-medium text-slate-900">{rec.customerName}</div>
                            <div className="text-[11px] text-slate-500 font-mono-num">
                              {rec.saleInvoiceNo} · {rec.saleDate}
                            </div>
                          </>
                        ) : (
                          <span className="text-slate-400">لم يُبع بعد</span>
                        )}
                      </td>
                      <td className="py-3 px-3">
                        {rec.warrantyExpiry ? (
                          <div className="flex items-center gap-1">
                            <ShieldCheck
                              className={`w-3.5 h-3.5 ${
                                warrantyValid ? 'text-emerald-600' : 'text-slate-400'
                              }`}
                            />
                            <span
                              className={`font-mono-num ${
                                warrantyValid ? 'text-emerald-700 font-medium' : 'text-slate-500'
                              }`}
                            >
                              {rec.warrantyExpiry}
                            </span>
                          </div>
                        ) : (
                          <span className="text-slate-400">تبدأ عند البيع</span>
                        )}
                      </td>
                      <td className="py-3 px-4">
                        <select
                          value={rec.status}
                          onChange={(e) => {
                            const nextStatus = e.target.value as ImeiStatus;
                            setActionError(null);
                            void onUpdateImeiStatus(rec.id, { status: nextStatus }).catch((err) => {
                              setActionError(
                                err instanceof Error ? err.message : 'تعذر تحديث حالة الرقم التسلسلي.'
                              );
                            });
                          }}
                          className={`text-xs font-medium bg-transparent border border-slate-200 rounded-md px-2 py-1 ${
                            rec.status === 'in_stock'
                              ? 'text-emerald-700'
                              : rec.status === 'sold'
                              ? 'text-sky-700'
                              : rec.status === 'in_repair'
                              ? 'text-amber-700'
                              : 'text-red-700'
                          }`}
                        >
                          {Object.entries(IMEI_STATUS_LABELS).map(([k, v]) => (
                            <option key={k} value={k}>
                              {v}
                            </option>
                          ))}
                        </select>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
            {filtered.length > visibleCount && (
              <div className="px-4 py-3 border-t border-slate-200 bg-slate-50/70 flex flex-wrap items-center justify-between gap-2 text-xs">
                <span className="text-slate-600 font-mono-num">
                  معروض {Math.min(visibleCount, filtered.length)} من أصل {filtered.length} سجل
                </span>
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={() => setVisibleCount((prev) => prev + 80)}
                    className="px-3 py-1.5 rounded-lg bg-slate-900 text-[#F4D87B] font-semibold hover:bg-slate-800 transition-colors"
                  >
                    عرض +80 سجل إضافي
                  </button>
                  <button
                    type="button"
                    onClick={() => setVisibleCount(filtered.length)}
                    className="px-3 py-1.5 rounded-lg border border-slate-300 text-slate-700 font-medium hover:bg-slate-100 transition-colors"
                  >
                    عرض الكل ({filtered.length})
                  </button>
                </div>
              </div>
            )}
          </div>
        )}
      </div>

      {/* Add IMEI Modal */}
      {modalOpen && (
        <div className="fixed inset-0 z-50 bg-slate-900/50 flex items-center justify-center p-4">
          <form
            onSubmit={handleSubmit}
            className="bg-white border border-slate-200 rounded-xl w-full max-w-lg overflow-hidden"
          >
            <div className="px-5 py-4 border-b border-slate-200 flex items-center justify-between">
              <h3 className="font-display text-base font-bold text-slate-900">
                تسجيل رقم IMEI جديد
              </h3>
              <button
                type="button"
                onClick={() => {
                  setFormError(null);
                  setModalOpen(false);
                }}
                className="p-1 text-slate-500 hover:text-slate-900"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            {formError && (
              <div className="mx-5 mt-4 p-2.5 rounded-lg bg-rose-50 border border-rose-200 text-rose-900 text-xs font-bold">
                {formError}
              </div>
            )}

            <div className="p-5 grid grid-cols-1 sm:grid-cols-2 gap-4 text-xs">
              <div className="sm:col-span-2">
                <label className="block font-medium text-slate-700 mb-1">
                  بحث واختيار الجهاز / الصنف المرتبط *
                </label>
                <SearchableSelect
                  options={products.map((p) => ({
                    value: p.id,
                    label: p.name,
                    subLabel: [p.sku, p.brand].filter(Boolean).join(' · '),
                    meta: `متوفر: ${p.stockQty}`,
                    keywords: `${p.name} ${p.sku} ${p.barcode || ''} ${p.brand || ''}`,
                  }))}
                  value={productId}
                  onChange={(nextId) => {
                    setProductId(nextId);
                    const p = products.find((x) => x.id === nextId);
                    if (p) setPurchasePrice(p.costPrice);
                  }}
                  placeholder="ابحث واختر جهازاً..."
                  searchPlaceholder="ابحث باسم الجهاز، SKU، الباركود، أو الماركة..."
                />
              </div>

              <div>
                <label className="block font-medium text-slate-700 mb-1">الرقم التسلسلي IMEI 1 *</label>
                <input
                  type="text"
                  required
                  dir="ltr"
                  value={imei}
                  onChange={(e) => setImei(e.target.value)}
                  placeholder="358492091234567"
                  className="w-full px-3 py-2 font-mono-num border border-slate-300 rounded-lg"
                />
              </div>

              <div>
                <label className="block font-medium text-slate-700 mb-1">IMEI 2 (اختياري)</label>
                <input
                  type="text"
                  dir="ltr"
                  value={imei2}
                  onChange={(e) => setImei2(e.target.value)}
                  className="w-full px-3 py-2 font-mono-num border border-slate-300 rounded-lg"
                />
              </div>

              <div>
                <label className="block font-medium text-slate-700 mb-1">السعة التخزينية</label>
                <input
                  type="text"
                  value={storage}
                  onChange={(e) => setStorage(e.target.value)}
                  placeholder="256GB / 512GB"
                  className="w-full px-3 py-2 border border-slate-300 rounded-lg"
                />
              </div>

              <div>
                <label className="block font-medium text-slate-700 mb-1">اللون</label>
                <input
                  type="text"
                  value={color}
                  onChange={(e) => setColor(e.target.value)}
                  placeholder="تيتانيوم / أسود"
                  className="w-full px-3 py-2 border border-slate-300 rounded-lg"
                />
              </div>

              <div>
                <label className="block font-medium text-slate-700 mb-1">سعر الشراء</label>
                <input
                  type="number"
                  min={0}
                  step="0.01"
                  value={purchasePrice}
                  onChange={(e) => setPurchasePrice(Number(e.target.value) || 0)}
                  className="w-full px-3 py-2 font-mono-num border border-slate-300 rounded-lg"
                />
              </div>

              <div>
                <label className="block font-medium text-slate-700 mb-1">ملاحظات</label>
                <input
                  type="text"
                  value={notes}
                  onChange={(e) => setNotes(e.target.value)}
                  className="w-full px-3 py-2 border border-slate-300 rounded-lg"
                />
              </div>
            </div>

            <div className="px-5 py-3.5 border-t border-slate-200 bg-slate-50 flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setModalOpen(false)}
                className="px-4 py-2 text-xs font-medium bg-white border border-slate-300 text-slate-700 rounded-lg"
              >
                إلغاء
              </button>
              <button
                type="submit"
                disabled={saving}
                className="px-4 py-2 text-xs font-semibold bg-slate-900 hover:bg-slate-800 text-[#F4D87B] rounded-lg hover:bg-sky-800 disabled:opacity-50"
              >
                {saving ? 'جارٍ التسجيل...' : 'حفظ الرقم التسلسلي'}
              </button>
            </div>
          </form>
        </div>
      )}
    </div>
  );
}
