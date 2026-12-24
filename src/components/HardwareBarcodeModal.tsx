import { FormEvent, useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertCircle,
  Barcode,
  Camera,
  CheckCircle2,
  Package,
  Plus,
  ScanBarcode,
  ShoppingCart,
  Smartphone,
  Volume2,
  VolumeX,
  Wrench,
  X,
} from 'lucide-react';
import {
  CATEGORY_LABELS,
  formatMoney,
  ImeiRecord,
  Product,
  RepairCard,
  WAREHOUSE_LABELS,
  WorkspaceSettings,
} from '../types/amh';
import {
  normalizeScannedBarcode,
  playBarcodeBeep,
  useHardwareBarcodeScanner,
} from '../hooks/useHardwareBarcodeScanner';
import {
  CameraBarcodeScannerModal,
  ScanDetectionFeedback,
} from './CameraBarcodeScannerModal';

export interface ScannedLookupResult {
  code: string;
  timestamp: string;
  kind: 'product' | 'imei' | 'repair' | 'not_found';
  product?: Product;
  imei?: ImeiRecord;
  repair?: RepairCard;
}

interface Props {
  open: boolean;
  initialCode?: string;
  initialNonce?: number;
  products: Product[];
  imeis: ImeiRecord[];
  repairs: RepairCard[];
  settings: WorkspaceSettings;
  globalAutoScan: boolean;
  onToggleGlobalAutoScan: (enabled: boolean) => void;
  onClose: () => void;
  onAddToInvoice: (code: string, kind: 'sale' | 'purchase') => void;
  onOpenInInventory: (code: string, mode: 'search' | 'create') => void;
  onOpenInMaintenance: (ticketNo: string) => void;
}

export function HardwareBarcodeModal({
  open,
  initialCode,
  initialNonce,
  products,
  imeis,
  repairs,
  settings,
  globalAutoScan,
  onToggleGlobalAutoScan,
  onClose,
  onAddToInvoice,
  onOpenInInventory,
  onOpenInMaintenance,
}: Props) {
  const [scanInput, setScanInput] = useState('');
  const [history, setHistory] = useState<ScannedLookupResult[]>([]);
  const [cameraOpen, setCameraOpen] = useState(false);
  const [muted, setMuted] = useState<boolean>(() => {
    try {
      return window.localStorage.getItem('amh_barcode_beep_muted') === '1';
    } catch {
      return false;
    }
  });

  const inputRef = useRef<HTMLInputElement | null>(null);

  const lookupCode = (raw: string): ScannedLookupResult => {
    const code = normalizeScannedBarcode(raw);
    const q = code.toLowerCase();
    const timestamp = new Date().toLocaleTimeString('ar-SA', {
      hour: '2-digit',
      minute: '2-digit',
      second: '2-digit',
    });

    // 1. Repair ticket match
    const matchedRepair = repairs.find(
      (r) =>
        String(r?.ticketNo || '').trim().toLowerCase() === q ||
        (r?.imei && String(r.imei).trim().toLowerCase() === q)
    );
    if (matchedRepair && String(matchedRepair.ticketNo || '').trim().toLowerCase() === q) {
      return { code, timestamp, kind: 'repair', repair: matchedRepair };
    }

    // 2. IMEI record match
    const matchedImei = imeis.find(
      (im) =>
        String(im?.imei || '').trim().toLowerCase() === q ||
        String(im?.imei2 || '').trim().toLowerCase() === q
    );
    if (matchedImei) {
      const linkedProduct = products.find((p) => p.id === matchedImei.productId);
      return {
        code,
        timestamp,
        kind: 'imei',
        imei: matchedImei,
        product: linkedProduct,
      };
    }

    // 3. Product exact barcode or SKU match
    const matchedProduct = products.find(
      (p) =>
        (String(p?.barcode || '').trim().toLowerCase() === q &&
          String(p?.barcode || '').trim() !== '') ||
        String(p?.sku || '').trim().toLowerCase() === q
    );
    if (matchedProduct) {
      return { code, timestamp, kind: 'product', product: matchedProduct };
    }

    // 4. Repair by IMEI fallback
    if (matchedRepair) {
      return { code, timestamp, kind: 'repair', repair: matchedRepair };
    }

    return { code, timestamp, kind: 'not_found' };
  };

  const handleScanCode = (raw: string, shouldBeep = true) => {
    const cleaned = normalizeScannedBarcode(raw);
    if (!cleaned) return;
    const res = lookupCode(cleaned);
    if (shouldBeep) {
      playBarcodeBeep(res.kind === 'not_found' ? 'warning' : 'success');
    }
    setHistory((prev) => [res, ...prev.slice(0, 14)]);
    setScanInput('');
    window.setTimeout(() => inputRef.current?.focus(), 30);
  };

  useEffect(() => {
    if (!open) return;
    window.setTimeout(() => inputRef.current?.focus(), 60);
  }, [open]);

  useEffect(() => {
    if (!open || !initialCode) return;
    handleScanCode(initialCode, false);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, initialCode, initialNonce]);

  // Also listen for hardware barcode scans if user clicked outside the input inside the modal
  useHardwareBarcodeScanner({
    enabled: open && !cameraOpen,
    onScan: (code) => {
      handleScanCode(code, true);
    },
  });

  const toggleMute = () => {
    const next = !muted;
    setMuted(next);
    try {
      window.localStorage.setItem('amh_barcode_beep_muted', next ? '1' : '0');
    } catch {
      // Ignore storage error
    }
  };

  const latest = useMemo(() => history[0] || null, [history]);

  if (!open) return null;

  const onSubmit = (e: FormEvent) => {
    e.preventDefault();
    handleScanCode(scanInput, true);
  };

  const handleCameraDetect = (code: string): ScanDetectionFeedback => {
    const res = lookupCode(code);
    setHistory((prev) => [res, ...prev.slice(0, 14)]);
    setCameraOpen(false);
    if (res.kind === 'product' && res.product) {
      return { status: 'success', code: res.code, message: `تم العثور على الصنف: ${res.product.name}` };
    }
    if (res.kind === 'imei' && res.imei) {
      return { status: 'success', code: res.code, message: `تم العثور على IMEI: ${res.imei.productName}` };
    }
    if (res.kind === 'repair' && res.repair) {
      return { status: 'success', code: res.code, message: `كرت صيانة: ${res.repair.ticketNo}` };
    }
    return { status: 'warning', code: res.code, message: 'الرمز غير مسجل — يمكنك إضافته كصنف جديد' };
  };

  return (
    <div
      className="fixed inset-0 z-50 bg-slate-900/60 backdrop-blur-[1px] flex items-center justify-center p-3 sm:p-5 no-print"
      dir="rtl"
    >
      <div className="w-full max-w-2xl bg-white border border-slate-200 rounded-2xl shadow-2xl overflow-hidden flex flex-col max-h-[92dvh]">
        {/* Header */}
        <div className="px-5 py-4 border-b border-slate-200 bg-slate-900 text-white flex items-center justify-between gap-3">
          <div className="flex items-center gap-3 min-w-0">
            <div className="w-10 h-10 rounded-xl bg-emerald-500/20 border border-emerald-400/40 text-emerald-300 flex items-center justify-center shrink-0">
              <ScanBarcode className="w-5 h-5" />
            </div>
            <div className="min-w-0">
              <h2 className="font-display text-base font-bold truncate">
                قارئ الباركود الفوري (جهاز USB / بلوتوث)
              </h2>
              <p className="text-[11px] text-slate-300 truncate">
                وجّه جهاز الباركود واضغط الزناد مباشرة — يعمل تلقائياً حتى مع لوحة المفاتيح العربية
              </p>
            </div>
          </div>
          <div className="flex items-center gap-1.5 shrink-0">
            <button
              type="button"
              onClick={toggleMute}
              title={muted ? 'تشغيل صوت البيب' : 'كتم صوت البيب'}
              className="p-2 rounded-lg bg-slate-800 hover:bg-slate-700 text-slate-200"
            >
              {muted ? <VolumeX className="w-4 h-4" /> : <Volume2 className="w-4 h-4" />}
            </button>
            <button
              type="button"
              onClick={onClose}
              className="p-2 rounded-lg bg-slate-800 hover:bg-slate-700 text-slate-200"
              aria-label="إغلاق"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        </div>

        {/* Body */}
        <div className="p-4 sm:p-5 space-y-4 overflow-y-auto flex-1">
          {/* Ready Input Bar */}
          <form onSubmit={onSubmit} className="space-y-2.5">
            <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
              <div className="inline-flex items-center gap-2 text-emerald-800 bg-emerald-50 border border-emerald-200 px-2.5 py-1 rounded-lg font-semibold">
                <span className="w-2 h-2 rounded-full bg-emerald-500 animate-pulse" />
                <span>جهاز الباركود جاهز للاستقبال الفوري</span>
              </div>
              <label className="inline-flex items-center gap-2 text-slate-600 cursor-pointer select-none">
                <input
                  type="checkbox"
                  checked={globalAutoScan}
                  onChange={(e) => onToggleGlobalAutoScan(e.target.checked)}
                  className="rounded border-slate-300 text-sky-700 focus:ring-sky-500"
                />
                <span>التقاط تلقائي للباركود من أي شاشة في النظام</span>
              </label>
            </div>

            <div className="flex gap-2">
              <div className="relative flex-1">
                <Barcode className="w-4 h-4 text-slate-400 absolute right-3 top-1/2 -translate-y-1/2 pointer-events-none" />
                <input
                  ref={inputRef}
                  data-barcode-input="true"
                  type="text"
                  dir="ltr"
                  value={scanInput}
                  onChange={(e) => setScanInput(e.target.value)}
                  placeholder="امسح الباركود أو IMEI أو رقم كرت الصيانة بجهازك واضغط Enter..."
                  className="w-full pr-9 pl-3 py-3 text-sm font-mono-num bg-slate-50 border-2 border-sky-400 rounded-xl focus:outline-none focus:bg-white focus:border-sky-600 text-left"
                />
              </div>
              <button
                type="submit"
                disabled={!scanInput.trim()}
                className="px-4 py-2.5 text-xs font-bold bg-sky-700 hover:bg-sky-800 disabled:opacity-50 text-white rounded-xl whitespace-nowrap"
              >
                فحص الآن
              </button>
              <button
                type="button"
                onClick={() => setCameraOpen(true)}
                className="px-3 py-2.5 text-xs font-semibold bg-slate-100 hover:bg-slate-200 text-slate-800 border border-slate-300 rounded-xl inline-flex items-center gap-1.5 whitespace-nowrap"
                title="مسح بكاميرا الجهاز"
              >
                <Camera className="w-4 h-4" />
                <span className="hidden sm:inline">الكاميرا</span>
              </button>
            </div>
          </form>

          {/* Latest Scanned Result Card */}
          {latest ? (
            <div
              className={`rounded-xl border-2 p-4 space-y-3 ${
                latest.kind === 'not_found'
                  ? 'bg-amber-50/70 border-amber-300'
                  : 'bg-emerald-50/60 border-emerald-300'
              }`}
            >
              <div className="flex flex-wrap items-start justify-between gap-2">
                <div className="flex items-center gap-2">
                  {latest.kind === 'not_found' ? (
                    <AlertCircle className="w-5 h-5 text-amber-700 shrink-0" />
                  ) : (
                    <CheckCircle2 className="w-5 h-5 text-emerald-700 shrink-0" />
                  )}
                  <div>
                    <div className="text-xs font-bold text-slate-900">
                      {latest.kind === 'product' && 'تمت مطابقة صنف بالمخزون'}
                      {latest.kind === 'imei' && 'تمت مطابقة جهاز برقم IMEI'}
                      {latest.kind === 'repair' && 'تمت مطابقة بطاقة صيانة'}
                      {latest.kind === 'not_found' && 'باركود جديد غير مسجّل في المخزون'}
                    </div>
                    <div className="font-mono-num text-xs text-slate-600" dir="ltr">
                      {latest.code}
                    </div>
                  </div>
                </div>
                <span className="text-[11px] text-slate-500">{latest.timestamp}</span>
              </div>

              {latest.kind === 'product' && latest.product && (
                <div className="bg-white rounded-xl border border-emerald-200 p-3.5 space-y-3">
                  <div className="flex flex-wrap items-start justify-between gap-2">
                    <div>
                      <div className="text-sm font-bold text-slate-900">{latest.product.name}</div>
                      <div className="text-[11px] text-slate-500 mt-0.5">
                        {CATEGORY_LABELS[latest.product.category]} · {WAREHOUSE_LABELS[latest.product.warehouse]} · SKU:{' '}
                        <span className="font-mono-num">{latest.product.sku}</span>
                      </div>
                    </div>
                    <div className="text-left">
                      <div className="text-sm font-bold font-mono-num text-sky-800">
                        {formatMoney(latest.product.retailPrice, settings.baseCurrency)}
                      </div>
                      <div className="text-[11px] text-slate-500">
                        المتاح بالمخزون:{' '}
                        <strong
                          className={
                            latest.product.stockQty <= latest.product.minStock
                              ? 'text-red-700'
                              : 'text-emerald-700'
                          }
                        >
                          {latest.product.stockQty}
                        </strong>
                      </div>
                    </div>
                  </div>
                  <div className="flex flex-wrap gap-2">
                    <button
                      type="button"
                      onClick={() => {
                        onAddToInvoice(latest.code, 'sale');
                        onClose();
                      }}
                      className="px-3.5 py-2 text-xs font-bold bg-sky-700 hover:bg-sky-800 text-white rounded-lg inline-flex items-center gap-1.5"
                    >
                      <ShoppingCart className="w-3.5 h-3.5" />
                      <span>بيع فوري (فاتورة مبيعات)</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        onAddToInvoice(latest.code, 'purchase');
                        onClose();
                      }}
                      className="px-3 py-2 text-xs font-semibold bg-amber-50 hover:bg-amber-100 text-amber-900 border border-amber-300 rounded-lg inline-flex items-center gap-1.5"
                    >
                      <Plus className="w-3.5 h-3.5" />
                      <span>إضافة لفاتورة مشتريات</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        onOpenInInventory(latest.code, 'search');
                        onClose();
                      }}
                      className="px-3 py-2 text-xs font-semibold bg-slate-100 hover:bg-slate-200 text-slate-800 border border-slate-300 rounded-lg inline-flex items-center gap-1.5"
                    >
                      <Package className="w-3.5 h-3.5" />
                      <span>عرض / تعديل بالمخزون</span>
                    </button>
                  </div>
                </div>
              )}

              {latest.kind === 'imei' && latest.imei && (
                <div className="bg-white rounded-xl border border-emerald-200 p-3.5 space-y-3">
                  <div className="flex flex-wrap items-start justify-between gap-2">
                    <div>
                      <div className="text-sm font-bold text-slate-900 flex items-center gap-1.5">
                        <Smartphone className="w-4 h-4 text-sky-700" />
                        <span>{latest.imei.productName}</span>
                      </div>
                      <div className="text-[11px] text-slate-500 mt-0.5 font-mono-num">
                        IMEI: {latest.imei.imei} · الحالة: {latest.imei.status}
                      </div>
                    </div>
                    {latest.product && (
                      <div className="text-sm font-bold font-mono-num text-sky-800">
                        {formatMoney(latest.product.retailPrice, settings.baseCurrency)}
                      </div>
                    )}
                  </div>
                  <div className="flex flex-wrap gap-2">
                    <button
                      type="button"
                      onClick={() => {
                        onAddToInvoice(latest.imei!.imei, 'sale');
                        onClose();
                      }}
                      className="px-3.5 py-2 text-xs font-bold bg-sky-700 hover:bg-sky-800 text-white rounded-lg inline-flex items-center gap-1.5"
                    >
                      <ShoppingCart className="w-3.5 h-3.5" />
                      <span>إدراج الجهاز في فاتورة مبيعات</span>
                    </button>
                  </div>
                </div>
              )}

              {latest.kind === 'repair' && latest.repair && (
                <div className="bg-white rounded-xl border border-emerald-200 p-3.5 space-y-3">
                  <div className="flex flex-wrap items-start justify-between gap-2">
                    <div>
                      <div className="text-sm font-bold text-slate-900 flex items-center gap-1.5">
                        <Wrench className="w-4 h-4 text-indigo-700" />
                        <span>
                          {latest.repair.ticketNo} — {latest.repair.customerName}
                        </span>
                      </div>
                      <div className="text-[11px] text-slate-500 mt-0.5">
                        {latest.repair.deviceModel} · العطل: {latest.repair.reportedFault}
                      </div>
                    </div>
                    <div className="text-sm font-bold font-mono-num text-indigo-800">
                      {formatMoney(latest.repair.totalCost, latest.repair.currency || settings.baseCurrency)}
                    </div>
                  </div>
                  <button
                    type="button"
                    onClick={() => {
                      onOpenInMaintenance(latest.repair!.ticketNo);
                      onClose();
                    }}
                    className="px-3.5 py-2 text-xs font-bold bg-indigo-700 hover:bg-indigo-800 text-white rounded-lg inline-flex items-center gap-1.5"
                  >
                    <Wrench className="w-3.5 h-3.5" />
                    <span>فتح بطاقة الصيانة</span>
                  </button>
                </div>
              )}

              {latest.kind === 'not_found' && (
                <div className="bg-white rounded-xl border border-amber-200 p-3.5 space-y-2.5">
                  <p className="text-xs text-slate-700">
                    هذا الباركود (<strong className="font-mono-num">{latest.code}</strong>) غير مربوط بأي صنف حالياً.
                    يمكنك تسجيله فوراً في المخزون بالباركود جاهزاً:
                  </p>
                  <button
                    type="button"
                    onClick={() => {
                      onOpenInInventory(latest.code, 'create');
                      onClose();
                    }}
                    className="px-4 py-2 text-xs font-bold bg-amber-600 hover:bg-amber-700 text-white rounded-lg inline-flex items-center gap-1.5"
                  >
                    <Plus className="w-3.5 h-3.5" />
                    <span>إضافة صنف جديد بهذا الباركود الآن</span>
                  </button>
                </div>
              )}
            </div>
          ) : (
            <div className="rounded-xl border border-dashed border-slate-300 bg-slate-50 p-6 text-center space-y-2">
              <ScanBarcode className="w-9 h-9 text-slate-400 mx-auto" />
              <div className="text-sm font-bold text-slate-800">
                امسح أي منتج أو رقم IMEI أو ملصق صيانة بجهاز الباركود الآن
              </div>
              <p className="text-xs text-slate-500 max-w-md mx-auto">
                يدعم جميع أجهزة الباركود USB واللاسلكية والبلوتوث تلقائياً. كما يمكنك المسح مباشرة
                أثناء وجودك داخل شاشة الفواتير لإضافة الأصناف للفاتورة فوراً، أو داخل شاشة المخزون لإضافة باركود الصنف.
              </p>
            </div>
          )}

          {/* Recent Scans History */}
          {history.length > 1 && (
            <div className="space-y-1.5">
              <div className="text-[11px] font-bold text-slate-500">آخر عمليات المسح:</div>
              <div className="divide-y divide-slate-100 border border-slate-200 rounded-xl overflow-hidden bg-white">
                {history.slice(1, 7).map((item, idx) => (
                  <button
                    key={`${item.code}_${idx}`}
                    type="button"
                    onClick={() => handleScanCode(item.code, false)}
                    className="w-full px-3 py-2 text-right hover:bg-slate-50 flex items-center justify-between gap-2 text-xs"
                  >
                    <div className="min-w-0 truncate">
                      <span className="font-semibold text-slate-800">
                        {item.product?.name ||
                          item.repair?.ticketNo ||
                          item.imei?.productName ||
                          'رمز غير مسجل'}
                      </span>
                      <span className="mx-2 font-mono-num text-[11px] text-slate-500">
                        {item.code}
                      </span>
                    </div>
                    <span className="text-[10px] text-slate-400 shrink-0">{item.timestamp}</span>
                  </button>
                ))}
              </div>
            </div>
          )}
        </div>
      </div>

      {cameraOpen && (
        <CameraBarcodeScannerModal
          title="مسح باركود / IMEI بالكاميرا"
          onClose={() => setCameraOpen(false)}
          onDetect={handleCameraDetect}
        />
      )}
    </div>
  );
}
