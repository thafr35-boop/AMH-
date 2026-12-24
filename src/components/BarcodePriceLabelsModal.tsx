import { useEffect, useMemo, useState } from 'react';
import { createPortal } from 'react-dom';
import { Barcode, Minus, Plus, Printer, Search, Wand2, X } from 'lucide-react';
import {
  ALL_CURRENCIES,
  convertBaseToForeign,
  CURRENCY_NAMES,
  CurrencyCode,
  formatMoney,
  getEffectiveRates,
  Product,
  WorkspaceSettings,
} from '../types/amh';

interface Props {
  products: Product[];
  initialProduct?: Product | null;
  settings: WorkspaceSettings;
  onUpdateProduct?: (
    id: string,
    patch: Partial<Omit<Product, 'id' | 'ownerId' | 'createdAt'>>
  ) => Promise<void>;
  onClose: () => void;
}

type LabelSize = 'thermal_50x30' | 'thermal_40x25' | 'a4_sheet';

// Standard ISO/IEC 15417 Code-128 bar/space width patterns (codes 0..106)
const CODE128_PATTERNS: string[] = [
  '212222','222122','222221','121223','121322','131222','122213','122312','132212','221213',
  '221312','231212','112232','122132','122231','113222','123122','123221','223211','221132',
  '221231','213212','223112','312131','311222','321122','321221','312212','322112','322211',
  '212123','212321','232121','111323','131123','131321','112313','132113','132311','211313',
  '231113','231311','112133','112331','132131','113123','113321','133121','313121','211331',
  '231131','213113','213311','213131','311123','311321','331121','312113','312311','332111',
  '314111','221411','431111','111224','111422','121124','121421','141122','141221','112214',
  '112412','122114','122411','142112','142211','241211','221114','413111','241112','134111',
  '111242','121142','121241','114212','124112','124211','411212','421112','421211','212141',
  '214121','412121','111143','111341','131141','114113','114311','411113','411311','113141',
  '114131','311141','411131','211412','211214','211232','2331112',
];

function encodeCode128B(raw: string): { rects: { x: number; w: number }[]; width: number } {
  const clean = (raw || 'AMH0001')
    .trim()
    .replace(/[^\x20-\x7E]/g, '')
    .slice(0, 32) || 'AMH0001';

  const codes: number[] = [104]; // Start Code B
  let checksum = 104;
  for (let i = 0; i < clean.length; i++) {
    const val = clean.charCodeAt(i) - 32;
    codes.push(val);
    checksum += val * (i + 1);
  }
  codes.push(checksum % 103);
  codes.push(106); // Stop pattern

  const quiet = 10;
  let x = quiet;
  const rects: { x: number; w: number }[] = [];

  for (const code of codes) {
    const pattern = CODE128_PATTERNS[code];
    if (!pattern) continue;
    for (let i = 0; i < pattern.length; i++) {
      const w = Number(pattern[i]);
      if (i % 2 === 0) {
        rects.push({ x, w });
      }
      x += w;
    }
  }

  return { rects, width: x + quiet };
}

/**
 * Genuine ISO/IEC 15417 Code-128B SVG barcode — scannable by USB laser scanners & phone cameras.
 */
function Code128BarcodeSvg({ code }: { code: string }) {
  const { rects, width } = useMemo(() => encodeCode128B(code), [code]);
  return (
    <svg
      viewBox={`0 0 ${width} 38`}
      className="w-full h-10 max-w-[180px] mx-auto block"
      preserveAspectRatio="none"
      shapeRendering="crispEdges"
      aria-label={`باركود ${code}`}
    >
      <rect x="0" y="0" width={width} height="38" fill="#ffffff" />
      {rects.map((r, idx) => (
        <rect key={idx} x={r.x} y="2" width={r.w} height="34" fill="#000000" />
      ))}
    </svg>
  );
}

export function BarcodePriceLabelsModal({
  products,
  initialProduct,
  settings,
  onUpdateProduct,
  onClose,
}: Props) {
  const [labelSize, setLabelSize] = useState<LabelSize>('thermal_50x30');
  const [displayCurrency, setDisplayCurrency] = useState<CurrencyCode>(settings.baseCurrency);
  const [priceField, setPriceField] = useState<'retailPrice' | 'wholesalePrice'>('retailPrice');
  const [showCompanyName, setShowCompanyName] = useState(true);
  const [showPrice, setShowPrice] = useState(true);
  const [showSku, setShowSku] = useState(true);
  const [search, setSearch] = useState('');
  const [generatingBarcodes, setGeneratingBarcodes] = useState(false);

  const missingBarcodeProducts = useMemo(
    () => products.filter((p) => !p.barcode || !p.barcode.trim()),
    [products]
  );

  const handleAutoAssignMissingBarcodes = async () => {
    if (!onUpdateProduct || missingBarcodeProducts.length === 0) return;
    setGeneratingBarcodes(true);
    try {
      const basePrefix = '200';
      for (let i = 0; i < missingBarcodeProducts.length; i++) {
        const p = missingBarcodeProducts[i];
        const numericSeed = `${Date.now().toString().slice(-6)}${String(i + 1).padStart(3, '0')}`;
        const generated = `${basePrefix}${numericSeed}`;
        await onUpdateProduct(p.id, { barcode: generated });
      }
    } finally {
      setGeneratingBarcodes(false);
    }
  };

  const [copiesById, setCopiesById] = useState<Record<string, number>>(() => {
    if (initialProduct) {
      return { [initialProduct.id]: 1 };
    }
    const init: Record<string, number> = {};
    products.slice(0, 6).forEach((p) => {
      init[p.id] = 1;
    });
    return init;
  });

  useEffect(() => {
    document.body.classList.add('amh-modal-print');
    return () => {
      document.body.classList.remove('amh-modal-print');
    };
  }, []);

  const rates = useMemo(() => getEffectiveRates(settings), [settings]);

  const filteredProducts = useMemo(() => {
    const q = search.trim().toLowerCase();
    if (!q) return products;
    return products.filter(
      (p) =>
        p.name.toLowerCase().includes(q) ||
        p.sku.toLowerCase().includes(q) ||
        (p.barcode || '').toLowerCase().includes(q) ||
        (p.brand || '').toLowerCase().includes(q)
    );
  }, [products, search]);

  const labelsToPrint = useMemo(() => {
    const out: { key: string; product: Product; code: string; price: number }[] = [];
    const fx = displayCurrency === settings.baseCurrency ? 1 : rates[displayCurrency] || 1;

    for (const p of products) {
      const count = copiesById[p.id] || 0;
      if (count <= 0) continue;
      const basePrice =
        priceField === 'wholesalePrice' ? p.wholesalePrice || p.retailPrice : p.retailPrice;
      const converted =
        displayCurrency === settings.baseCurrency
          ? Number(basePrice.toFixed(2))
          : convertBaseToForeign(basePrice, fx);
      const code = (p.barcode || p.sku || p.id.slice(-8)).trim();
      for (let i = 0; i < count; i++) {
        out.push({
          key: `${p.id}-${i}`,
          product: p,
          code,
          price: converted,
        });
      }
    }
    return out;
  }, [products, copiesById, displayCurrency, settings.baseCurrency, rates, priceField]);

  const setCopies = (id: string, next: number) => {
    const safe = Math.max(0, Math.min(200, Math.floor(next) || 0));
    setCopiesById((prev) => {
      const copy = { ...prev };
      if (safe === 0) delete copy[id];
      else copy[id] = safe;
      return copy;
    });
  };

  const sizeClass =
    labelSize === 'thermal_40x25'
      ? 'w-[40mm] min-h-[25mm] p-1.5 text-[9px]'
      : labelSize === 'thermal_50x30'
      ? 'w-[50mm] min-h-[30mm] p-2 text-[10px]'
      : 'w-full min-h-[32mm] p-2.5 text-[11px]';

  return createPortal(
    <div
      className="amh-print-portal fixed inset-0 z-50 bg-slate-900/60 flex items-center justify-center p-4 overflow-y-auto"
      dir="rtl"
    >
      <div className="bg-white border border-slate-200 rounded-xl w-full max-w-5xl max-h-[92dvh] flex flex-col overflow-hidden shadow-2xl print:border-0 print:rounded-none print:shadow-none print:max-w-none print:max-h-none">
        {/* Header (no-print) */}
        <div className="no-print px-5 py-3.5 border-b border-slate-200 bg-slate-50 flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-2.5">
            <div className="w-9 h-9 rounded-lg bg-slate-900 text-white flex items-center justify-center shrink-0">
              <Barcode className="w-5 h-5" />
            </div>
            <div>
              <h3 className="font-display text-sm font-bold text-slate-900">
                طباعة ملصقات الباركود القياسية (Code-128B) والأسعار
              </h3>
              <p className="text-[11px] text-slate-500">
                باركود قياسي حقيقي قابل للمسح بقارئ الليزر والكاميرا — لطابعات الملصقات الحرارية أو ورق A4
              </p>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            {onUpdateProduct && missingBarcodeProducts.length > 0 && (
              <button
                type="button"
                disabled={generatingBarcodes}
                onClick={() => void handleAutoAssignMissingBarcodes()}
                className="px-3 py-2 text-xs font-semibold bg-amber-600 hover:bg-amber-700 text-white rounded-lg inline-flex items-center gap-1.5 disabled:opacity-50 whitespace-nowrap"
              >
                <Wand2 className="w-3.5 h-3.5" />
                <span>
                  {generatingBarcodes
                    ? 'جارٍ التوليد...'
                    : `توليد باركود تلقائي (${missingBarcodeProducts.length})`}
                </span>
              </button>
            )}
            <button
              type="button"
              disabled={labelsToPrint.length === 0}
              onClick={() => window.print()}
              className="px-4 py-2 text-xs font-semibold bg-sky-700 hover:bg-sky-800 text-white rounded-lg inline-flex items-center gap-1.5 disabled:opacity-40 whitespace-nowrap"
            >
              <Printer className="w-4 h-4" />
              <span>طباعة ({labelsToPrint.length} ملصق)</span>
            </button>
            <button
              type="button"
              onClick={onClose}
              aria-label="إغلاق"
              className="p-2 text-slate-500 hover:text-slate-900 rounded-lg hover:bg-slate-200/70"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        </div>

        {/* Settings Controls (no-print) */}
        <div className="no-print px-5 py-3 bg-white border-b border-slate-200 grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3 text-xs">
          <div>
            <label className="block text-[11px] font-medium text-slate-600 mb-1">مقاس الملصق</label>
            <select
              value={labelSize}
              onChange={(e) => setLabelSize(e.target.value as LabelSize)}
              className="w-full px-2.5 py-1.5 border border-slate-300 rounded-lg bg-white"
            >
              <option value="thermal_50x30">ملصق حراري 50×30 mm (قياسي)</option>
              <option value="thermal_40x25">ملصق حراري صغير 40×25 mm</option>
              <option value="a4_sheet">ورقة A4 متعددة الملصقات (3 أعمدة)</option>
            </select>
          </div>

          <div>
            <label className="block text-[11px] font-medium text-slate-600 mb-1">عملة السعر المطبوع</label>
            <select
              value={displayCurrency}
              onChange={(e) => setDisplayCurrency(e.target.value as CurrencyCode)}
              className="w-full px-2.5 py-1.5 border border-slate-300 rounded-lg bg-white"
            >
              {ALL_CURRENCIES.map((c) => (
                <option key={c} value={c}>
                  {CURRENCY_NAMES[c]}
                </option>
              ))}
            </select>
          </div>

          <div>
            <label className="block text-[11px] font-medium text-slate-600 mb-1">السعر المعروض</label>
            <select
              value={priceField}
              onChange={(e) => setPriceField(e.target.value as 'retailPrice' | 'wholesalePrice')}
              className="w-full px-2.5 py-1.5 border border-slate-300 rounded-lg bg-white"
            >
              <option value="retailPrice">سعر البيع المفرق (قطاعي)</option>
              <option value="wholesalePrice">سعر الجملة</option>
            </select>
          </div>

          <div className="flex flex-wrap items-center gap-3 pt-4">
            <label className="inline-flex items-center gap-1.5 cursor-pointer">
              <input
                type="checkbox"
                checked={showCompanyName}
                onChange={(e) => setShowCompanyName(e.target.checked)}
                className="accent-sky-700"
              />
              <span>اسم المحل</span>
            </label>
            <label className="inline-flex items-center gap-1.5 cursor-pointer">
              <input
                type="checkbox"
                checked={showPrice}
                onChange={(e) => setShowPrice(e.target.checked)}
                className="accent-sky-700"
              />
              <span>السعر</span>
            </label>
            <label className="inline-flex items-center gap-1.5 cursor-pointer">
              <input
                type="checkbox"
                checked={showSku}
                onChange={(e) => setShowSku(e.target.checked)}
                className="accent-sky-700"
              />
              <span>الكود</span>
            </label>
          </div>
        </div>

        {/* Split body: Product selector (no-print) + Print Preview */}
        <div className="print-scroll-body flex-1 overflow-y-auto grid grid-cols-1 lg:grid-cols-12 print:block">
          {/* Left: Product picker */}
          <div className="no-print lg:col-span-5 border-l border-slate-200 p-4 space-y-3 bg-slate-50/50">
            <div className="flex items-center justify-between gap-2">
              <span className="text-xs font-bold text-slate-800">اختر الأصناف وعدد النسخ</span>
              <div className="flex items-center gap-1.5">
                <button
                  type="button"
                  onClick={() => {
                    const next: Record<string, number> = {};
                    filteredProducts.forEach((p) => {
                      if (p.stockQty > 0) next[p.id] = Math.min(20, p.stockQty);
                    });
                    setCopiesById(next);
                  }}
                  className="text-[11px] font-medium text-sky-700 hover:underline"
                >
                  حسب كمية المخزون
                </button>
                <span className="text-slate-300">|</span>
                <button
                  type="button"
                  onClick={() => setCopiesById({})}
                  className="text-[11px] font-medium text-slate-500 hover:text-red-600"
                >
                  تفريغ الكل
                </button>
              </div>
            </div>

            <div className="relative">
              <Search className="w-3.5 h-3.5 text-slate-400 absolute right-2.5 top-1/2 -translate-y-1/2" />
              <input
                type="text"
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder="بحث بالاسم أو الباركود أو SKU..."
                className="w-full pr-8 pl-3 py-1.5 text-xs bg-white border border-slate-300 rounded-lg"
              />
            </div>

            <div className="max-h-[420px] overflow-y-auto divide-y divide-slate-200 bg-white border border-slate-200 rounded-lg">
              {filteredProducts.map((p) => {
                const count = copiesById[p.id] || 0;
                return (
                  <div
                    key={p.id}
                    className={`p-2.5 flex items-center justify-between gap-2 text-xs ${
                      count > 0 ? 'bg-sky-50/50' : ''
                    }`}
                  >
                    <div className="min-w-0">
                      <div className="font-semibold text-slate-900 truncate">{p.name}</div>
                      <div className="text-[11px] text-slate-500 font-mono-num">
                        {p.barcode || p.sku} · {formatMoney(p.retailPrice, settings.baseCurrency)}
                      </div>
                    </div>
                    <div className="flex items-center gap-1 shrink-0">
                      <button
                        type="button"
                        onClick={() => setCopies(p.id, count - 1)}
                        className="w-6 h-6 rounded border border-slate-300 bg-white hover:bg-slate-100 flex items-center justify-center"
                      >
                        <Minus className="w-3 h-3" />
                      </button>
                      <input
                        type="number"
                        min={0}
                        max={200}
                        value={count}
                        onChange={(e) => setCopies(p.id, Number(e.target.value))}
                        className="w-11 text-center py-0.5 text-xs font-mono-num border border-slate-300 rounded bg-white"
                      />
                      <button
                        type="button"
                        onClick={() => setCopies(p.id, count + 1)}
                        className="w-6 h-6 rounded border border-slate-300 bg-white hover:bg-slate-100 flex items-center justify-center"
                      >
                        <Plus className="w-3 h-3" />
                      </button>
                    </div>
                  </div>
                );
              })}
            </div>
          </div>

          {/* Right: Printable Labels Sheet */}
          <div className="lg:col-span-7 p-5 bg-slate-100/70 print:bg-white print:p-0">
            <div className="no-print text-xs font-semibold text-slate-700 mb-3">
              معاينة الملصقات الجاهزة للطباعة ({labelsToPrint.length} ملصق)
            </div>

            {labelsToPrint.length === 0 ? (
              <div className="no-print p-10 text-center text-xs text-slate-500 bg-white border border-dashed border-slate-300 rounded-xl">
                اختر صنفاً واحداً على الأقل من القائمة لإنشاء ملصقات الباركود والأسعار.
              </div>
            ) : (
              <div
                className={
                  labelSize === 'a4_sheet'
                    ? 'grid grid-cols-2 sm:grid-cols-3 gap-2.5 print:grid-cols-3 print:gap-2'
                    : 'flex flex-wrap gap-2.5 print:block'
                }
              >
                {labelsToPrint.map((lbl) => (
                  <div
                    key={lbl.key}
                    className={`${sizeClass} print-avoid-break bg-white border border-slate-900 rounded-md flex flex-col justify-between text-center print:rounded-none print:mb-1.5 print:mx-auto`}
                  >
                    {showCompanyName && (
                      <div className="font-bold text-slate-900 truncate border-b border-slate-300 pb-0.5 mb-0.5">
                        {settings.companyName}
                      </div>
                    )}
                    <div className="font-semibold text-slate-900 leading-tight line-clamp-2 mb-1">
                      {lbl.product.name}
                    </div>
                    <Code128BarcodeSvg code={lbl.code} />
                    <div className="mt-0.5 flex items-center justify-between gap-1 pt-0.5 border-t border-slate-200">
                      {showSku ? (
                        <span className="font-mono-num text-[9px] text-slate-700 truncate" dir="ltr">
                          {lbl.code}
                        </span>
                      ) : (
                        <span />
                      )}
                      {showPrice && (
                        <span
                          className="font-mono-num font-extrabold text-slate-950 whitespace-nowrap"
                          dir="ltr"
                        >
                          {formatMoney(lbl.price, displayCurrency)}
                        </span>
                      )}
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>
      </div>
    </div>,
    document.body
  );
}
