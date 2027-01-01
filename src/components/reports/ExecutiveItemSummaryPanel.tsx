import { useMemo, useState } from 'react';
import * as XLSX from 'xlsx';
import { Download, Package, Search } from 'lucide-react';
import {
  ALL_CURRENCIES,
  CATEGORY_LABELS,
  CURRENCY_NAMES,
  CurrencyCode,
  formatMoney,
  Invoice,
  Product,
  ProductCategory,
  todayISO,
  WAREHOUSE_LABELS,
  WarehouseCode,
} from '../../types/amh';

interface Props {
  invoices: Invoice[];
  products: Product[];
  baseCurrency: CurrencyCode;
}

const normAr = (raw?: string) =>
  String(raw || '')
    .trim()
    .toLowerCase()
    .replace(/[\u064B-\u065F\u0670\u0640]/g, '')
    .replace(/[أإآٱ]/g, 'ا')
    .replace(/ة/g, 'ه')
    .replace(/ى/g, 'ي')
    .replace(/\s+/g, ' ');

export function ExecutiveItemSummaryPanel({ invoices, products, baseCurrency }: Props) {
  const [fromDate, setFromDate] = useState('');
  const [toDate, setToDate] = useState('');
  const [employeeFilter, setEmployeeFilter] = useState('ALL');
  const [warehouseFilter, setWarehouseFilter] = useState<'ALL' | WarehouseCode>('ALL');
  const [categoryFilter, setCategoryFilter] = useState<'ALL' | ProductCategory>('ALL');
  const [currencyFilter, setCurrencyFilter] = useState<'ALL' | CurrencyCode>('ALL');
  const [sideFilter, setSideFilter] = useState<'sale' | 'purchase'>('sale');
  const [search, setSearch] = useState('');

  const productById = useMemo(() => {
    const m = new Map<string, Product>();
    for (const p of products) m.set(p.id, p);
    return m;
  }, [products]);

  const employees = useMemo(() => {
    const s = new Set<string>();
    for (const inv of invoices) {
      if (inv.recordedBy && inv.recordedBy.trim()) s.add(inv.recordedBy.trim());
    }
    return Array.from(s).sort((a, b) => a.localeCompare(b, 'ar'));
  }, [invoices]);

  const summary = useMemo(() => {
    const qNorm = normAr(search);
    const map = new Map<
      string,
      {
        key: string;
        name: string;
        category: string;
        warehouse: string;
        currency: CurrencyCode;
        grossQty: number;
        grossValue: number;
        returnedQty: number;
        returnedValue: number;
        netQty: number;
        netValue: number;
        invoiceCount: number;
      }
    >();

    for (const inv of invoices) {
      if (!inv || inv.status === 'cancelled' || (inv as { isDeleted?: boolean }).isDeleted === true) continue;
      if (sideFilter === 'sale' && inv.invoiceType !== 'sale' && inv.invoiceType !== 'sale_return') continue;
      if (sideFilter === 'purchase' && inv.invoiceType !== 'purchase' && inv.invoiceType !== 'purchase_return') continue;
      if (fromDate && inv.date < fromDate) continue;
      if (toDate && inv.date > toDate) continue;
      if (employeeFilter !== 'ALL' && (inv.recordedBy || '').trim() !== employeeFilter) continue;
      if (warehouseFilter !== 'ALL' && inv.warehouse !== warehouseFilter) continue;
      const cur: CurrencyCode = inv.currency || baseCurrency;
      if (currencyFilter !== 'ALL' && cur !== currencyFilter) continue;

      const isReturn = inv.invoiceType === 'sale_return' || inv.invoiceType === 'purchase_return';

      for (const it of inv.items || []) {
        if (!it || !it.name) continue;
        const prod = it.productId ? productById.get(it.productId) : undefined;
        const cat: ProductCategory = prod?.category || 'smartphone';
        if (categoryFilter !== 'ALL' && cat !== categoryFilter) continue;
        if (qNorm && !normAr(it.name).includes(qNorm) && !normAr(it.sku || prod?.sku || '').includes(qNorm)) continue;

        const key = `${normAr(it.name)}::${cur}`;
        const qty = Number(it.qty) || 0;
        const val = Number(it.total) || Number((qty * (Number(it.unitPrice) || 0)).toFixed(2));
        const existing = map.get(key) || {
          key,
          name: it.name,
          category: CATEGORY_LABELS[cat] || cat,
          warehouse: WAREHOUSE_LABELS[inv.warehouse] || inv.warehouse || '—',
          currency: cur,
          grossQty: 0,
          grossValue: 0,
          returnedQty: 0,
          returnedValue: 0,
          netQty: 0,
          netValue: 0,
          invoiceCount: 0,
        };
        if (isReturn) {
          existing.returnedQty = Number((existing.returnedQty + qty).toFixed(2));
          existing.returnedValue = Number((existing.returnedValue + val).toFixed(2));
        } else {
          existing.grossQty = Number((existing.grossQty + qty).toFixed(2));
          existing.grossValue = Number((existing.grossValue + val).toFixed(2));
        }
        existing.netQty = Number((existing.grossQty - existing.returnedQty).toFixed(2));
        existing.netValue = Number((existing.grossValue - existing.returnedValue).toFixed(2));
        existing.invoiceCount += 1;
        map.set(key, existing);
      }
    }

    const rows = Array.from(map.values()).sort((a, b) => {
      if (a.currency !== b.currency) return a.currency.localeCompare(b.currency);
      return b.netValue - a.netValue;
    });

    const totalsByCur = new Map<CurrencyCode, { grossQty: number; grossValue: number; returnedQty: number; returnedValue: number; netQty: number; netValue: number }>();
    for (const r of rows) {
      const t = totalsByCur.get(r.currency) || { grossQty: 0, grossValue: 0, returnedQty: 0, returnedValue: 0, netQty: 0, netValue: 0 };
      t.grossQty = Number((t.grossQty + r.grossQty).toFixed(2));
      t.grossValue = Number((t.grossValue + r.grossValue).toFixed(2));
      t.returnedQty = Number((t.returnedQty + r.returnedQty).toFixed(2));
      t.returnedValue = Number((t.returnedValue + r.returnedValue).toFixed(2));
      t.netQty = Number((t.netQty + r.netQty).toFixed(2));
      t.netValue = Number((t.netValue + r.netValue).toFixed(2));
      totalsByCur.set(r.currency, t);
    }

    return { rows, totalsByCur: Array.from(totalsByCur.entries()) };
  }, [invoices, productById, sideFilter, fromDate, toDate, employeeFilter, warehouseFilter, categoryFilter, currencyFilter, search, baseCurrency]);

  const grossLabel = sideFilter === 'sale' ? 'المبيوع' : 'المشترى';

  const handleExportExcel = () => {
    const sheetRows = summary.rows.map((r) => ({
      الصنف: r.name,
      الكتالوج: r.category,
      المستودع: r.warehouse,
      العملة: r.currency,
      [`${grossLabel} (كمية)`]: r.grossQty,
      [`${grossLabel} (قيمة)`]: r.grossValue,
      'المرتجع (كمية)': r.returnedQty,
      'المرتجع (قيمة)': r.returnedValue,
      'الصافي (كمية)': r.netQty,
      'الصافي (قيمة)': r.netValue,
    }));
    const ws = XLSX.utils.json_to_sheet(sheetRows);
    const wb = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(wb, ws, 'إجمالي حركات الأصناف');
    XLSX.writeFile(wb, `AMH_Items_Summary_${sideFilter}_${todayISO()}.xlsx`);
  };

  return (
    <div className="space-y-4 amh-report-scope amh-executive-reports">
      <div className="no-print bg-white border border-indigo-200 rounded-2xl p-4 space-y-3 text-xs">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2 font-bold text-indigo-950">
            <Package className="w-4 h-4 text-teal-700" />
            <span>تقرير إجمالي حركات الأصناف ({grossLabel} / المرتجع / الصافي)</span>
            <div className="inline-flex bg-slate-100 rounded-lg p-0.5 mr-2">
              <button
                type="button"
                onClick={() => setSideFilter('sale')}
                className={`px-2.5 py-1 rounded-md font-bold ${sideFilter === 'sale' ? 'bg-teal-700 text-white' : 'text-slate-600'}`}
              >
                المبيعات
              </button>
              <button
                type="button"
                onClick={() => setSideFilter('purchase')}
                className={`px-2.5 py-1 rounded-md font-bold ${sideFilter === 'purchase' ? 'bg-indigo-700 text-white' : 'text-slate-600'}`}
              >
                المشتريات
              </button>
            </div>
          </div>
          <button
            type="button"
            onClick={handleExportExcel}
            disabled={summary.rows.length === 0}
            className="px-3.5 py-2 rounded-xl bg-emerald-700 hover:bg-emerald-800 text-white font-bold inline-flex items-center gap-1.5 disabled:opacity-50"
          >
            <Download className="w-3.5 h-3.5" />
            <span>تصدير Excel (.xlsx)</span>
          </button>
        </div>

        <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-2">
          <input
            type="date"
            value={fromDate}
            onChange={(e) => setFromDate(e.target.value)}
            className="px-2 py-1.5 rounded-lg border border-slate-200 bg-slate-50"
            title="من تاريخ"
          />
          <input
            type="date"
            value={toDate}
            onChange={(e) => setToDate(e.target.value)}
            className="px-2 py-1.5 rounded-lg border border-slate-200 bg-slate-50"
            title="إلى تاريخ"
          />
          <select
            value={employeeFilter}
            onChange={(e) => setEmployeeFilter(e.target.value)}
            className="px-2 py-1.5 rounded-lg border border-slate-200 bg-slate-50 font-semibold"
          >
            <option value="ALL">جميع الموظفين</option>
            {employees.map((emp) => (
              <option key={emp} value={emp}>{emp}</option>
            ))}
          </select>
          <select
            value={warehouseFilter}
            onChange={(e) => setWarehouseFilter(e.target.value as 'ALL' | WarehouseCode)}
            className="px-2 py-1.5 rounded-lg border border-slate-200 bg-slate-50 font-semibold"
          >
            <option value="ALL">جميع المستودعات</option>
            {Object.entries(WAREHOUSE_LABELS).map(([k, lbl]) => (
              <option key={k} value={k}>{lbl}</option>
            ))}
          </select>
          <select
            value={categoryFilter}
            onChange={(e) => setCategoryFilter(e.target.value as 'ALL' | ProductCategory)}
            className="px-2 py-1.5 rounded-lg border border-slate-200 bg-slate-50 font-semibold"
          >
            <option value="ALL">جميع الكتالوجات</option>
            {Object.entries(CATEGORY_LABELS).map(([k, lbl]) => (
              <option key={k} value={k}>{lbl}</option>
            ))}
          </select>
          <select
            value={currencyFilter}
            onChange={(e) => setCurrencyFilter(e.target.value as 'ALL' | CurrencyCode)}
            className="px-2 py-1.5 rounded-lg border border-slate-200 bg-slate-50 font-semibold"
          >
            <option value="ALL">كل العملات (معزولة)</option>
            {ALL_CURRENCIES.map((c) => (
              <option key={c} value={c}>{CURRENCY_NAMES[c]}</option>
            ))}
          </select>
        </div>
        <div className="relative max-w-sm">
          <Search className="w-3.5 h-3.5 text-slate-400 absolute right-2.5 top-1/2 -translate-y-1/2" />
          <input
            type="text"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="بحث باسم الصنف أو SKU..."
            className="w-full pr-8 pl-2.5 py-1.5 rounded-lg border border-slate-200 bg-slate-50"
          />
        </div>
      </div>

      <div className="bg-white border border-slate-200 rounded-2xl overflow-hidden">
        {summary.rows.length === 0 ? (
          <div className="p-10 text-center text-xs text-slate-500">لا توجد حركات أصناف مطابقة للفلاتر المحددة.</div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-xs text-right border-collapse min-w-[820px]">
              <thead>
                <tr>
                  <th className="py-2.5 px-3">#</th>
                  <th className="py-2.5 px-3">الصنف</th>
                  <th className="py-2.5 px-2 text-center">الكتالوج</th>
                  <th className="py-2.5 px-2 text-center">العملة</th>
                  <th className="py-2.5 px-2 text-center">{grossLabel} (كمية)</th>
                  <th className="py-2.5 px-3 text-left">{grossLabel} (قيمة)</th>
                  <th className="py-2.5 px-2 text-center">المرتجع (كمية)</th>
                  <th className="py-2.5 px-3 text-left">المرتجع (قيمة)</th>
                  <th className="py-2.5 px-2 text-center">الصافي (كمية)</th>
                  <th className="py-2.5 px-3 text-left">الصافي (قيمة)</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {summary.rows.map((r, i) => (
                  <tr key={r.key}>
                    <td className="py-2 px-3 font-mono-num text-slate-500">{i + 1}</td>
                    <td className="py-2 px-3 font-bold text-slate-900">{r.name}</td>
                    <td className="py-2 px-2 text-center text-slate-600">{r.category}</td>
                    <td className="py-2 px-2 text-center font-bold">{r.currency}</td>
                    <td className="py-2 px-2 text-center font-mono-num font-bold text-emerald-700">{r.grossQty}</td>
                    <td className="py-2 px-3 text-left font-mono-num text-emerald-800" dir="ltr">{formatMoney(r.grossValue, r.currency)}</td>
                    <td className="py-2 px-2 text-center font-mono-num font-bold text-rose-700">{r.returnedQty}</td>
                    <td className="py-2 px-3 text-left font-mono-num text-rose-800" dir="ltr">{formatMoney(r.returnedValue, r.currency)}</td>
                    <td className="py-2 px-2 text-center font-mono-num font-extrabold text-indigo-950">{r.netQty}</td>
                    <td className="py-2 px-3 text-left font-mono-num font-extrabold text-indigo-950" dir="ltr">{formatMoney(r.netValue, r.currency)}</td>
                  </tr>
                ))}
              </tbody>
              <tfoot>
                {summary.totalsByCur.map(([cur, t]) => (
                  <tr key={`tot_${cur}`}>
                    <td colSpan={3} className="py-2.5 px-3">إجمالي ({CURRENCY_NAMES[cur]})</td>
                    <td className="py-2.5 px-2 text-center">{cur}</td>
                    <td className="py-2.5 px-2 text-center font-mono-num">{t.grossQty}</td>
                    <td className="py-2.5 px-3 text-left font-mono-num" dir="ltr">{formatMoney(t.grossValue, cur)}</td>
                    <td className="py-2.5 px-2 text-center font-mono-num">{t.returnedQty}</td>
                    <td className="py-2.5 px-3 text-left font-mono-num" dir="ltr">{formatMoney(t.returnedValue, cur)}</td>
                    <td className="py-2.5 px-2 text-center font-mono-num">{t.netQty}</td>
                    <td className="py-2.5 px-3 text-left font-mono-num" dir="ltr">{formatMoney(t.netValue, cur)}</td>
                  </tr>
                ))}
              </tfoot>
            </table>
          </div>
        )}
      </div>
    </div>
  );
}
