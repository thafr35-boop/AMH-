import { useMemo, useState } from 'react';
import { Percent, TrendingUp, X } from 'lucide-react';
import {
  CATEGORY_LABELS,
  formatMoney,
  Product,
  ProductCategory,
  WAREHOUSE_LABELS,
  WarehouseCode,
  WorkspaceSettings,
} from '../types/amh';

interface Props {
  products: Product[];
  settings: WorkspaceSettings;
  onUpdateProduct: (
    id: string,
    patch: Partial<Omit<Product, 'id' | 'ownerId' | 'createdAt'>>
  ) => Promise<void>;
  onClose: () => void;
}

type TargetPriceField =
  | 'retailPrice'
  | 'wholesalePrice'
  | 'semiWholesalePrice'
  | 'costPrice'
  | 'all_sale_prices';

type AdjustmentMode = 'percent' | 'fixed' | 'markup_from_cost';

export function BulkPriceUpdateModal({
  products,
  settings,
  onUpdateProduct,
  onClose,
}: Props) {
  const [categoryFilter, setCategoryFilter] = useState<'all' | ProductCategory>('all');
  const [warehouseFilter, setWarehouseFilter] = useState<'all' | WarehouseCode>('all');
  const [brandFilter, setBrandFilter] = useState('');
  const [targetField, setTargetField] = useState<TargetPriceField>('retailPrice');
  const [mode, setMode] = useState<AdjustmentMode>('percent');
  const [value, setValue] = useState<number>(5);
  const [roundTo, setRoundTo] = useState<number>(100);
  const [applying, setApplying] = useState(false);
  const [doneCount, setDoneCount] = useState<number | null>(null);

  const affectedProducts = useMemo(() => {
    const q = brandFilter.trim().toLowerCase();
    return products.filter((p) => {
      if (categoryFilter !== 'all' && p.category !== categoryFilter) return false;
      if (warehouseFilter !== 'all' && p.warehouse !== warehouseFilter) return false;
      if (q && !(p.brand || '').toLowerCase().includes(q) && !p.name.toLowerCase().includes(q)) {
        return false;
      }
      return true;
    });
  }, [products, categoryFilter, warehouseFilter, brandFilter]);

  const roundPrice = (raw: number): number => {
    const safe = Math.max(0, raw);
    if (!roundTo || roundTo <= 1) return Number(safe.toFixed(2));
    return Math.round(safe / roundTo) * roundTo;
  };

  const calcNewPrice = (baseVal: number, costVal: number): number => {
    if (mode === 'percent') {
      return roundPrice(baseVal * (1 + (Number(value) || 0) / 100));
    }
    if (mode === 'fixed') {
      return roundPrice(baseVal + (Number(value) || 0));
    }
    // markup_from_cost
    return roundPrice(costVal * (1 + (Number(value) || 0) / 100));
  };

  const previews = useMemo(() => {
    return affectedProducts.map((p) => {
      const patch: Partial<Omit<Product, 'id' | 'ownerId' | 'createdAt'>> = {};
      if (targetField === 'all_sale_prices') {
        patch.retailPrice = calcNewPrice(p.retailPrice, p.costPrice);
        patch.semiWholesalePrice = calcNewPrice(p.semiWholesalePrice || p.retailPrice, p.costPrice);
        patch.wholesalePrice = calcNewPrice(p.wholesalePrice || p.retailPrice, p.costPrice);
      } else if (targetField === 'retailPrice') {
        patch.retailPrice = calcNewPrice(p.retailPrice, p.costPrice);
      } else if (targetField === 'wholesalePrice') {
        patch.wholesalePrice = calcNewPrice(p.wholesalePrice || p.retailPrice, p.costPrice);
      } else if (targetField === 'semiWholesalePrice') {
        patch.semiWholesalePrice = calcNewPrice(
          p.semiWholesalePrice || p.retailPrice,
          p.costPrice
        );
      } else {
        patch.costPrice = calcNewPrice(p.costPrice, p.costPrice);
      }

      const oldShown =
        targetField === 'costPrice'
          ? p.costPrice
          : targetField === 'wholesalePrice'
          ? p.wholesalePrice || p.retailPrice
          : targetField === 'semiWholesalePrice'
          ? p.semiWholesalePrice || p.retailPrice
          : p.retailPrice;

      const newShown =
        targetField === 'costPrice'
          ? patch.costPrice ?? oldShown
          : targetField === 'wholesalePrice'
          ? patch.wholesalePrice ?? oldShown
          : targetField === 'semiWholesalePrice'
          ? patch.semiWholesalePrice ?? oldShown
          : patch.retailPrice ?? oldShown;

      return { product: p, patch, oldShown, newShown };
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [affectedProducts, targetField, mode, value, roundTo]);

  const handleApply = async () => {
    if (previews.length === 0) return;
    setApplying(true);
    try {
      for (const row of previews) {
        await onUpdateProduct(row.product.id, row.patch);
      }
      setDoneCount(previews.length);
    } finally {
      setApplying(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 bg-slate-900/50 flex items-center justify-center p-4 overflow-y-auto">
      <div className="bg-white border border-slate-200 rounded-xl w-full max-w-3xl max-h-[90dvh] flex flex-col overflow-hidden shadow-xl">
        {/* Header */}
        <div className="px-5 py-4 border-b border-slate-200 bg-sky-50/70 flex items-center justify-between gap-2">
          <div className="flex items-center gap-2.5">
            <div className="w-9 h-9 rounded-lg bg-sky-700 text-white flex items-center justify-center shrink-0">
              <Percent className="w-5 h-5" />
            </div>
            <div>
              <h3 className="font-display text-sm font-bold text-slate-900">
                تحديث الأسعار الجماعي السريع (كريستال)
              </h3>
              <p className="text-[11px] text-slate-600">
                عدّل أسعار المفرق أو الجملة أو التكلفة لمجموعة أصناف دفعة واحدة عند تغير الصرف أو السوق
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="إغلاق"
            className="p-1.5 text-slate-500 hover:text-slate-900 rounded-lg hover:bg-white/70"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Body */}
        <div className="p-5 overflow-y-auto space-y-4 text-xs">
          {/* Scope Filters */}
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
            <div>
              <label className="block font-medium text-slate-700 mb-1">الفئة المستهدفة</label>
              <select
                value={categoryFilter}
                onChange={(e) => setCategoryFilter(e.target.value as 'all' | ProductCategory)}
                className="w-full px-3 py-2 border border-slate-300 rounded-lg bg-white"
              >
                <option value="all">جميع الأصناف ({products.length})</option>
                {Object.entries(CATEGORY_LABELS).map(([k, v]) => (
                  <option key={k} value={k}>
                    {v}
                  </option>
                ))}
              </select>
            </div>
            <div>
              <label className="block font-medium text-slate-700 mb-1">المستودع</label>
              <select
                value={warehouseFilter}
                onChange={(e) => setWarehouseFilter(e.target.value as 'all' | WarehouseCode)}
                className="w-full px-3 py-2 border border-slate-300 rounded-lg bg-white"
              >
                <option value="all">جميع المستودعات</option>
                {Object.entries(WAREHOUSE_LABELS).map(([k, v]) => (
                  <option key={k} value={k}>
                    {v}
                  </option>
                ))}
              </select>
            </div>
            <div>
              <label className="block font-medium text-slate-700 mb-1">تصفية بالماركة أو الاسم</label>
              <input
                type="text"
                value={brandFilter}
                onChange={(e) => setBrandFilter(e.target.value)}
                placeholder="مثال: Apple أو Samsung..."
                className="w-full px-3 py-2 border border-slate-300 rounded-lg"
              />
            </div>
          </div>

          {/* Adjustment Rule */}
          <div className="p-3.5 bg-slate-50 border border-slate-200 rounded-xl grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
            <div>
              <label className="block font-medium text-slate-700 mb-1">السعر المراد تعديله</label>
              <select
                value={targetField}
                onChange={(e) => setTargetField(e.target.value as TargetPriceField)}
                className="w-full px-2.5 py-2 border border-slate-300 rounded-lg bg-white"
              >
                <option value="retailPrice">سعر البيع مفرق (قطاعي)</option>
                <option value="wholesalePrice">سعر الجملة</option>
                <option value="semiWholesalePrice">سعر نصف الجملة</option>
                <option value="all_sale_prices">جميع أسعار البيع معاً</option>
                <option value="costPrice">سعر التكلفة / الشراء</option>
              </select>
            </div>

            <div>
              <label className="block font-medium text-slate-700 mb-1">طريقة التعديل</label>
              <select
                value={mode}
                onChange={(e) => setMode(e.target.value as AdjustmentMode)}
                className="w-full px-2.5 py-2 border border-slate-300 rounded-lg bg-white"
              >
                <option value="percent">نسبة مئوية (+% أو -%)</option>
                <option value="fixed">مبلغ ثابت (+ أو -)</option>
                <option value="markup_from_cost">من التكلفة + هامش ربح (%)</option>
              </select>
            </div>

            <div>
              <label className="block font-medium text-slate-700 mb-1">
                {mode === 'fixed'
                  ? `القيمة (${settings.baseCurrency})`
                  : mode === 'markup_from_cost'
                  ? 'نسبة الربح فوق التكلفة (%)'
                  : 'النسبة (+ زيادة / - خصم) %'}
              </label>
              <input
                type="number"
                step="0.5"
                value={value}
                onChange={(e) => setValue(Number(e.target.value) || 0)}
                className="w-full px-3 py-2 font-mono-num bg-white border border-slate-300 rounded-lg"
              />
            </div>

            <div>
              <label className="block font-medium text-slate-700 mb-1">تقريب السعر لأقرب</label>
              <select
                value={roundTo}
                onChange={(e) => setRoundTo(Number(e.target.value))}
                className="w-full px-2.5 py-2 border border-slate-300 rounded-lg bg-white"
              >
                <option value={0}>بدون تقريب</option>
                <option value={10}>أقرب 10</option>
                <option value={50}>أقرب 50</option>
                <option value={100}>أقرب 100</option>
                <option value={500}>أقرب 500</option>
                <option value={1000}>أقرب 1,000</option>
              </select>
            </div>
          </div>

          {doneCount !== null && (
            <div className="p-3 bg-emerald-50 border border-emerald-200 rounded-lg text-emerald-900 font-semibold">
              تم تحديث أسعار {doneCount} صنف بنجاح ومزامنتها في قاعدة البيانات!
            </div>
          )}

          {/* Live Preview Table */}
          <div className="border border-slate-200 rounded-xl overflow-hidden">
            <div className="px-4 py-2.5 bg-slate-50 border-b border-slate-200 flex items-center justify-between">
              <span className="font-semibold text-slate-800">
                معاينة قبل التطبيق ({previews.length} صنف سيتأثر)
              </span>
              {previews.length > 25 && (
                <span className="text-[11px] text-slate-500">عرض أول 25 صنف في المعاينة</span>
              )}
            </div>
            {previews.length === 0 ? (
              <div className="p-6 text-center text-slate-500">لا توجد أصناف مطابقة للتصفية.</div>
            ) : (
              <div className="max-h-64 overflow-y-auto">
                <table className="w-full text-xs">
                  <thead>
                    <tr className="bg-white border-b border-slate-200 text-slate-500 sticky top-0">
                      <th className="py-2 px-3 text-right font-medium">الصنف</th>
                      <th className="py-2 px-3 text-left font-medium">التكلفة</th>
                      <th className="py-2 px-3 text-left font-medium">السعر الحالي</th>
                      <th className="py-2 px-3 text-left font-medium">السعر الجديد</th>
                      <th className="py-2 px-3 text-left font-medium">الفرق</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {previews.slice(0, 25).map((r) => {
                      const diff = r.newShown - r.oldShown;
                      return (
                        <tr key={r.product.id}>
                          <td className="py-2 px-3 font-medium text-slate-900">
                            {r.product.name}
                          </td>
                          <td className="py-2 px-3 text-left font-mono-num text-slate-500" dir="ltr">
                            {formatMoney(r.product.costPrice, settings.baseCurrency)}
                          </td>
                          <td className="py-2 px-3 text-left font-mono-num text-slate-700" dir="ltr">
                            {formatMoney(r.oldShown, settings.baseCurrency)}
                          </td>
                          <td
                            className="py-2 px-3 text-left font-mono-num font-bold text-sky-700"
                            dir="ltr"
                          >
                            {formatMoney(r.newShown, settings.baseCurrency)}
                          </td>
                          <td
                            className={`py-2 px-3 text-left font-mono-num font-semibold ${
                              diff > 0
                                ? 'text-emerald-700'
                                : diff < 0
                                ? 'text-red-600'
                                : 'text-slate-400'
                            }`}
                            dir="ltr"
                          >
                            {diff > 0 ? '+' : ''}
                            {formatMoney(diff, settings.baseCurrency)}
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            )}
          </div>
        </div>

        {/* Footer */}
        <div className="px-5 py-3.5 border-t border-slate-200 bg-slate-50 flex items-center justify-end gap-2">
          <button
            type="button"
            disabled={applying}
            onClick={onClose}
            className="px-4 py-2 text-xs font-medium bg-white border border-slate-300 text-slate-700 rounded-lg hover:bg-slate-100"
          >
            إغلاق
          </button>
          <button
            type="button"
            disabled={applying || previews.length === 0}
            onClick={() => void handleApply()}
            className="px-4 py-2 text-xs font-semibold bg-sky-700 hover:bg-sky-800 text-white rounded-lg inline-flex items-center gap-1.5 disabled:opacity-50"
          >
            <TrendingUp className="w-3.5 h-3.5" />
            <span>
              {applying ? 'جارٍ التحديث...' : `تطبيق التعديل على (${previews.length}) صنف`}
            </span>
          </button>
        </div>
      </div>
    </div>
  );
}
