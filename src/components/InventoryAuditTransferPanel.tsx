import { useMemo, useState } from 'react';
import {
  AlertTriangle,
  ArrowLeftRight,
  Barcode,
  Camera,
  CheckCircle2,
  ClipboardList,
  Minus,
  Plus,
  Printer,
  RotateCcw,
  Search,
  Trash2,
} from 'lucide-react';
import { CameraBarcodeScannerModal, ScanDetectionFeedback } from './CameraBarcodeScannerModal';
import { printStockTransferThermalBixolon } from '../lib/bixolonThermalPrinter';
import { printHtmlDocument } from '../lib/htmlPrint';
import { matchesProductWordTokens } from '../lib/productSearch';
import {
  formatMoney,
  getStockTransferTitle,
  normalizeWarehouseCode,
  Product,
  StockTransferSlip,
  todayISO,
  WAREHOUSE_LABELS,
  WarehouseCode,
  WorkspaceSettings,
} from '../types/amh';

interface Props {
  mode: 'audit' | 'transfer';
  products: Product[];
  settings: WorkspaceSettings;
  canViewCost?: boolean;
  onCommitStocktake: (input: {
    items: { productId: string; actualQty: number }[];
    note?: string;
  }) => Promise<{ updatedCount: number; varianceValue: number; voucherNo: string } | null>;
  onTransferStock: (input: {
    productId: string;
    toWarehouse: WarehouseCode;
    qty: number;
    note?: string;
  }) => Promise<{
    transferRef: string;
    productName: string;
    fromWarehouse: WarehouseCode;
    toWarehouse: WarehouseCode;
    qty: number;
  } | null>;
  onTransferStockBatch?: (input: {
    fromWarehouse: WarehouseCode;
    toWarehouse: WarehouseCode;
    items: { productId: string; qty: number }[];
    note?: string;
  }) => Promise<StockTransferSlip | null>;
}

const WAREHOUSES: WarehouseCode[] = ['main', 'mohsen'];

export function InventoryAuditTransferPanel({
  mode,
  products,
  settings,
  canViewCost = true,
  onCommitStocktake,
  onTransferStock,
  onTransferStockBatch,
}: Props) {
  const baseCur = settings.baseCurrency || 'YER';

  // --- AUDIT STATE ---
  const [scanInput, setScanInput] = useState('');
  const [cameraOpen, setCameraOpen] = useState(false);
  const [auditWarehouse, setAuditWarehouse] = useState<'all' | WarehouseCode>('all');
  const [countedMap, setCountedMap] = useState<Record<string, number>>({});
  const [auditNote, setAuditNote] = useState('');
  const [auditFeedback, setAuditFeedback] = useState<string | null>(null);
  const [auditConfirmOpen, setAuditConfirmOpen] = useState(false);
  const [committingAudit, setCommittingAudit] = useState(false);
  const [auditSuccess, setAuditSuccess] = useState<{
    updatedCount: number;
    varianceValue: number;
    voucherNo: string;
  } | null>(null);

  // --- TRANSFER STATE (Main <-> Mohsen) ---
  // Default: صرف مخزني (من المستودع الرئيسي إلى مخزن محسن)
  const [fromWarehouse, setFromWarehouse] = useState<WarehouseCode>('main');
  const toWarehouse: WarehouseCode = fromWarehouse === 'main' ? 'mohsen' : 'main';
  const transferTitle = getStockTransferTitle(fromWarehouse, toWarehouse);

  const [transferSearch, setTransferSearch] = useState('');
  const [selectedProdId, setSelectedProdId] = useState('');
  const [transferQty, setTransferQty] = useState('1');
  const [transferCart, setTransferCart] = useState<{ productId: string; qty: number }[]>([]);
  const [transferNote, setTransferNote] = useState('');
  const [transferring, setTransferring] = useState(false);
  const [transferFeedback, setTransferFeedback] = useState<{
    ok: boolean;
    message: string;
  } | null>(null);
  const [lastTransfer, setLastTransfer] = useState<StockTransferSlip | null>(null);

  const findProductByCodeOrQuery = (raw: string): Product | undefined => {
    const clean = raw.trim().toLowerCase();
    if (!clean) return undefined;
    return (
      products.find(
        (p) =>
          (p.barcode && p.barcode.trim().toLowerCase() === clean) ||
          (p.sku && p.sku.trim().toLowerCase() === clean)
      ) ||
      products.find((p) => matchesProductWordTokens(raw, p.name, p.sku, p.barcode, p.brand))
    );
  };

  const handleScanCode = (code: string): ScanDetectionFeedback => {
    const prod = findProductByCodeOrQuery(code);
    if (!prod) {
      setAuditFeedback(`لم يتم العثور على صنف بالباركود: ${code}`);
      return {
        status: 'error',
        code,
        message: `لا يوجد صنف مسجل بالباركود ${code}`,
      };
    }
    setCountedMap((prev) => ({
      ...prev,
      [prod.id]: (prev[prod.id] ?? 0) + 1,
    }));
    const nextCount = (countedMap[prod.id] ?? 0) + 1;
    setAuditFeedback(`تم عدّ: ${prod.name} (الجرد الحالي: ${nextCount} | الدفتري: ${prod.stockQty})`);
    return {
      status: 'success',
      code,
      message: `${prod.name} — الجرد: ${nextCount} / دفتري: ${prod.stockQty}`,
    };
  };

  const handleLoadWarehouseForAudit = () => {
    const next: Record<string, number> = { ...countedMap };
    for (const p of products) {
      const pWh = normalizeWarehouseCode(p.warehouse);
      if (auditWarehouse !== 'all' && pWh !== auditWarehouse) continue;
      if (next[p.id] === undefined) {
        next[p.id] = p.stockQty;
      }
    }
    setCountedMap(next);
  };

  const auditRows = useMemo(() => {
    return Object.entries(countedMap)
      .map(([productId, actualQty]) => {
        const prod = products.find((p) => p.id === productId);
        if (!prod) return null;
        const diff = actualQty - prod.stockQty;
        const valueDiff = Number((diff * (prod.costPrice || 0)).toFixed(2));
        return { prod, actualQty, diff, valueDiff };
      })
      .filter((r): r is NonNullable<typeof r> => r !== null);
  }, [countedMap, products]);

  const auditSummary = useMemo(() => {
    const changed = auditRows.filter((r) => r.diff !== 0);
    const netValueDiff = Number(changed.reduce((s, r) => s + r.valueDiff, 0).toFixed(2));
    return {
      totalAudited: auditRows.length,
      changedCount: changed.length,
      netValueDiff,
    };
  }, [auditRows]);

  const handleCommitAudit = async () => {
    const changedItems = auditRows
      .filter((r) => r.diff !== 0)
      .map((r) => ({ productId: r.prod.id, actualQty: r.actualQty }));
    if (changedItems.length === 0) return;
    setCommittingAudit(true);
    try {
      const res = await onCommitStocktake({ items: changedItems, note: auditNote });
      if (res) {
        setAuditSuccess(res);
        setCountedMap({});
        setAuditNote('');
        setAuditConfirmOpen(false);
      }
    } finally {
      setCommittingAudit(false);
    }
  };

  // --- TRANSFER HELPERS ---
  const transferableProducts = useMemo(() => {
    return products.filter((p) => {
      if (p.stockQty <= 0) return false;
      if (normalizeWarehouseCode(p.warehouse) !== fromWarehouse) return false;
      return matchesProductWordTokens(transferSearch, p.name, p.barcode, p.sku, p.brand);
    });
  }, [products, fromWarehouse, transferSearch]);

  const selectedProduct = useMemo(
    () => products.find((p) => p.id === selectedProdId) || null,
    [products, selectedProdId]
  );

  const handleSwitchDirection = (nextFrom: WarehouseCode) => {
    if (nextFrom === fromWarehouse) return;
    setFromWarehouse(nextFrom);
    setSelectedProdId('');
    setTransferCart([]);
    setTransferQty('1');
    setTransferFeedback(null);
  };

  const handleSelectTransferProduct = (pid: string) => {
    setSelectedProdId(pid);
    setTransferQty('1');
  };

  const handleAddToTransferCart = (prodOverride?: Product, qtyOverride?: number) => {
    const prod = prodOverride || selectedProduct;
    if (!prod) return;
    const rawQty = Math.floor(Number(qtyOverride ?? transferQty) || 0);
    if (rawQty <= 0) return;

    setTransferCart((prev) => {
      const existing = prev.find((it) => it.productId === prod.id);
      const nextQty = Math.min(
        Math.max(1, Math.floor(prod.stockQty)),
        (existing?.qty || 0) + rawQty
      );
      if (existing) {
        return prev.map((it) => (it.productId === prod.id ? { ...it, qty: nextQty } : it));
      }
      return [...prev, { productId: prod.id, qty: nextQty }];
    });
    if (!prodOverride) {
      setSelectedProdId('');
      setTransferQty('1');
    }
    setTransferFeedback(null);
  };

  const resolvedCartItems = useMemo(() => {
    return transferCart
      .map((item) => {
        const prod = products.find((p) => p.id === item.productId);
        if (!prod) return null;
        return { prod, qty: Math.min(item.qty, Math.max(1, Math.floor(prod.stockQty))) };
      })
      .filter((r): r is NonNullable<typeof r> => r !== null);
  }, [transferCart, products]);

  const buildPendingItemsPayload = (): { productId: string; qty: number }[] => {
    const merged = new Map<string, number>();
    for (const item of resolvedCartItems) {
      merged.set(item.prod.id, (merged.get(item.prod.id) || 0) + item.qty);
    }
    if (selectedProduct) {
      const q = Math.floor(Number(transferQty) || 0);
      if (q > 0 && q <= selectedProduct.stockQty) {
        const prevQty = merged.get(selectedProduct.id) || 0;
        merged.set(
          selectedProduct.id,
          Math.min(Math.floor(selectedProduct.stockQty), prevQty + q)
        );
      }
    }
    return Array.from(merged.entries()).map(([productId, qty]) => ({ productId, qty }));
  };

  const executeTransfer = async (withThermalPrint: boolean) => {
    const itemsPayload = buildPendingItemsPayload();
    if (itemsPayload.length === 0) return;

    setTransferring(true);
    setTransferFeedback(null);
    try {
      let slip: StockTransferSlip | null = null;
      if (onTransferStockBatch) {
        slip = await onTransferStockBatch({
          fromWarehouse,
          toWarehouse,
          items: itemsPayload,
          note: transferNote.trim() || undefined,
        });
      } else if (itemsPayload.length === 1) {
        const first = itemsPayload[0];
        const prod = products.find((p) => p.id === first.productId);
        const singleRes = await onTransferStock({
          productId: first.productId,
          toWarehouse,
          qty: first.qty,
          note: transferNote.trim() || undefined,
        });
        if (singleRes && prod) {
          slip = {
            transferRef: singleRes.transferRef,
            transferTitle: getStockTransferTitle(singleRes.fromWarehouse, singleRes.toWarehouse),
            fromWarehouse: singleRes.fromWarehouse,
            toWarehouse: singleRes.toWarehouse,
            date: todayISO(),
            note: transferNote.trim() || undefined,
            items: [
              {
                productId: prod.id,
                productName: prod.name,
                sku: prod.sku,
                barcode: prod.barcode,
                unit: prod.unit || 'قطعة',
                qty: singleRes.qty,
                costPrice: Number(prod.costPrice) || 0,
                retailPrice: Number(prod.retailPrice) || 0,
              },
            ],
            totalQty: singleRes.qty,
            totalCostValue: Number((singleRes.qty * (prod.costPrice || 0)).toFixed(2)),
          };
        }
      }

      if (slip) {
        setLastTransfer(slip);
        setSelectedProdId('');
        setTransferCart([]);
        setTransferQty('1');
        setTransferNote('');

        if (withThermalPrint) {
          try {
            const printRes = await printStockTransferThermalBixolon(slip, settings, {
              allowBrowserDialogFallback: true,
            });
            setTransferFeedback({ ok: printRes.ok, message: printRes.message });
          } catch {
            setTransferFeedback({
              ok: false,
              message: `تم تنفيذ ${slip.transferTitle} (${slip.transferRef}) بنجاح — تعذر الإرسال التلقائي للطابعة، استخدم زر الطباعة الحرارية.`,
            });
          }
        } else {
          setTransferFeedback({
            ok: true,
            message: `تم اعتماد ${slip.transferTitle} رقم ${slip.transferRef} بنجاح (${slip.totalQty} قطعة).`,
          });
        }
      }
    } finally {
      setTransferring(false);
    }
  };

  const handleTransferSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    await executeTransfer(true);
  };

  const handlePrintTransferSlipA4 = (trf: StockTransferSlip) => {
    const rowsHtml = trf.items
      .map(
        (it, idx) => `
          <tr>
            <td>${idx + 1}</td>
            <td><strong>${it.productName}</strong>${it.sku || it.barcode ? `<div style="font-size:11px;color:#64748b">${[it.barcode, it.sku].filter(Boolean).join(' · ')}</div>` : ''}</td>
            <td style="font-weight:700">${it.qty}</td>
            <td>${it.unit || 'قطعة'}</td>
          </tr>`
      )
      .join('');
    printHtmlDocument(`<!DOCTYPE html><html lang="ar" dir="rtl"><head><meta charset="utf-8"/>
      <title>${trf.transferTitle} ${trf.transferRef}</title>
      <style>
        body{font-family:Tahoma,Arial,sans-serif;padding:24px;color:#0f172a}
        .box{border:1px solid #cbd5e1;border-radius:10px;padding:18px}
        table{width:100%;border-collapse:collapse;margin-top:14px;font-size:13px}
        th,td{border:1px solid #cbd5e1;padding:8px;text-align:right}
        th{background:#f1f5f9}
      </style></head><body>
      <div class="box">
        <h2 style="margin:0 0 6px">${settings.companyName || 'AMH للمحاسبة'}</h2>
        <div style="font-size:15px;font-weight:700;color:#0369a1">سند ${trf.transferTitle} رقم: ${trf.transferRef}</div>
        <div style="font-size:12px;color:#475569;margin-top:4px">
          التاريخ: ${trf.date} · من: <strong>${WAREHOUSE_LABELS[trf.fromWarehouse]}</strong> · إلى: <strong>${WAREHOUSE_LABELS[trf.toWarehouse]}</strong>
        </div>
        <table>
          <thead><tr><th>م</th><th>الصنف</th><th>الكمية المحوّلة</th><th>الوحدة</th></tr></thead>
          <tbody>${rowsHtml}</tbody>
        </table>
        <div style="margin-top:10px;font-size:13px;font-weight:700">إجمالي الأصناف: ${trf.items.length} | إجمالي الكميات: ${trf.totalQty}</div>
        ${trf.note ? `<p style="font-size:12px;margin-top:10px">ملاحظات: ${trf.note}</p>` : ''}
        <div style="display:flex;justify-content:space-between;margin-top:36px;font-size:12px">
          <div>توقيع أمين المخزن المُسلِّم: ________________</div>
          <div>توقيع المستلم: ________________</div>
        </div>
      </div>
    </body></html>`);
  };

  if (mode === 'transfer') {
    const canSubmitTransfer =
      (resolvedCartItems.length > 0 ||
        Boolean(
          selectedProduct &&
            Math.floor(Number(transferQty) || 0) > 0 &&
            Math.floor(Number(transferQty) || 0) <= selectedProduct.stockQty
        )) &&
      !transferring;

    return (
      <div className="space-y-5">
        {lastTransfer && (
          <div className="bg-emerald-50 border border-emerald-200 rounded-xl p-4 flex flex-wrap items-center justify-between gap-3">
            <div className="flex items-center gap-2 text-xs sm:text-sm font-medium text-emerald-900">
              <CheckCircle2 className="w-5 h-5 text-emerald-600 shrink-0" />
              <span>
                تم اعتماد <strong>{lastTransfer.transferTitle}</strong> رقم{' '}
                <strong className="font-mono">{lastTransfer.transferRef}</strong> —{' '}
                <strong>{lastTransfer.items.length}</strong> صنف (إجمالي{' '}
                <strong>{lastTransfer.totalQty}</strong> قطعة) من{' '}
                <strong>{WAREHOUSE_LABELS[lastTransfer.fromWarehouse]}</strong> إلى{' '}
                <strong>{WAREHOUSE_LABELS[lastTransfer.toWarehouse]}</strong>
              </span>
            </div>
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={() => {
                  void printStockTransferThermalBixolon(lastTransfer, settings, {
                    allowBrowserDialogFallback: true,
                  }).then((r) => setTransferFeedback({ ok: r.ok, message: r.message }));
                }}
                className="px-3 py-1.5 text-xs font-bold bg-slate-900 text-amber-300 border border-amber-500/40 rounded-lg hover:bg-slate-800 inline-flex items-center gap-1.5"
              >
                <Printer className="w-3.5 h-3.5" />
                طباعة حرارية ({lastTransfer.transferTitle})
              </button>
              <button
                type="button"
                onClick={() => handlePrintTransferSlipA4(lastTransfer)}
                className="px-3 py-1.5 text-xs font-medium bg-white border border-slate-300 rounded-lg hover:bg-slate-50 inline-flex items-center gap-1.5"
              >
                <Printer className="w-3.5 h-3.5" />
                طباعة A4
              </button>
            </div>
          </div>
        )}

        {transferFeedback && (
          <div
            className={`rounded-xl px-3.5 py-2.5 text-xs font-semibold border ${
              transferFeedback.ok
                ? 'bg-sky-50 border-sky-200 text-sky-900'
                : 'bg-amber-50 border-amber-200 text-amber-900'
            }`}
          >
            {transferFeedback.message}
          </div>
        )}

        <form
          onSubmit={handleTransferSubmit}
          className="bg-white border border-slate-200 rounded-xl p-5 space-y-4"
        >
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="flex items-center gap-2">
              <ArrowLeftRight className="w-5 h-5 text-sky-600" />
              <div>
                <h3 className="text-sm font-bold text-slate-900">
                  التحويل المخزني المستقل (المستودع الرئيسي ⇄ مخزن محسن)
                </h3>
                <p className="text-xs text-slate-500">
                  مخزن محسن مستقل ولا يدخل في البيع أو الشراء — يُطبع السند حرارياً باسم «قبض مخزني» أو «صرف مخزني»
                </p>
              </div>
            </div>

            {/* Direction Toggle: صرف مخزني vs قبض مخزني */}
            <div className="inline-flex rounded-xl border border-slate-200 bg-slate-100 p-1 gap-1">
              <button
                type="button"
                onClick={() => handleSwitchDirection('main')}
                className={`px-3 py-1.5 rounded-lg text-xs font-bold transition-all ${
                  fromWarehouse === 'main'
                    ? 'bg-amber-600 text-white shadow-sm'
                    : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                صرف مخزني (الرئيسي ← محسن)
              </button>
              <button
                type="button"
                onClick={() => handleSwitchDirection('mohsen')}
                className={`px-3 py-1.5 rounded-lg text-xs font-bold transition-all ${
                  fromWarehouse === 'mohsen'
                    ? 'bg-emerald-600 text-white shadow-sm'
                    : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                قبض مخزني (محسن ← الرئيسي)
              </button>
            </div>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            <div className="space-y-2">
              <label className="block text-xs font-semibold text-slate-700">
                بحث واختيار الصنف المتوفر في {WAREHOUSE_LABELS[fromWarehouse]}
              </label>
              <div className="relative">
                <Search className="w-4 h-4 text-slate-400 absolute right-3 top-2.5" />
                <input
                  type="text"
                  placeholder="ابحث بالاسم أو امسح الباركود لإضافته فوراً..."
                  value={transferSearch}
                  onChange={(e) => setTransferSearch(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter' && transferSearch.trim()) {
                      e.preventDefault();
                      const clean = transferSearch.trim().toLowerCase();
                      const exact = transferableProducts.find(
                        (p) =>
                          (p.barcode && p.barcode.trim().toLowerCase() === clean) ||
                          (p.sku && p.sku.trim().toLowerCase() === clean)
                      );
                      if (exact) {
                        handleAddToTransferCart(exact, 1);
                        setTransferSearch('');
                      } else if (transferableProducts.length === 1) {
                        handleSelectTransferProduct(transferableProducts[0].id);
                      }
                    }
                  }}
                  className="w-full text-xs border border-slate-300 rounded-lg pr-9 pl-3 py-2"
                />
              </div>
              <select
                value={selectedProdId}
                onChange={(e) => handleSelectTransferProduct(e.target.value)}
                className="w-full text-xs border border-slate-300 rounded-lg px-3 py-2.5 bg-white"
              >
                <option value="">
                  -- اختر الصنف ({transferableProducts.length} متوفر في {WAREHOUSE_LABELS[fromWarehouse]}) --
                </option>
                {transferableProducts.map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.name} — (المتوفر: {p.stockQty})
                  </option>
                ))}
              </select>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1">
                  نوع السند والحركة
                </label>
                <input
                  type="text"
                  readOnly
                  value={`${transferTitle}: ${WAREHOUSE_LABELS[fromWarehouse]} ← ${WAREHOUSE_LABELS[toWarehouse]}`}
                  className={`w-full text-xs font-bold border rounded-lg px-3 py-2.5 ${
                    transferTitle === 'قبض مخزني'
                      ? 'border-emerald-200 bg-emerald-50 text-emerald-800'
                      : 'border-amber-200 bg-amber-50 text-amber-800'
                  }`}
                />
              </div>
              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1">
                  إلى المخزن (الوجهة)
                </label>
                <input
                  type="text"
                  readOnly
                  value={WAREHOUSE_LABELS[toWarehouse]}
                  className="w-full text-xs font-bold border border-slate-200 bg-slate-50 rounded-lg px-3 py-2.5 text-slate-700"
                />
              </div>
              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1">
                  الكمية المحوّلة {selectedProduct ? `(الحد الأقصى ${selectedProduct.stockQty})` : ''}
                </label>
                <div className="flex items-center gap-1.5">
                  <input
                    type="number"
                    min={1}
                    max={selectedProduct?.stockQty || 1}
                    value={transferQty}
                    onChange={(e) => setTransferQty(e.target.value)}
                    className="w-full text-sm font-mono font-bold border border-slate-300 rounded-lg px-3 py-2"
                  />
                  <button
                    type="button"
                    disabled={!selectedProduct || (Number(transferQty) || 0) <= 0}
                    onClick={() => handleAddToTransferCart()}
                    title="إضافة الصنف لقائمة التحويل الجماعي"
                    className="px-3 py-2 text-xs font-bold bg-slate-100 hover:bg-slate-200 border border-slate-300 text-slate-800 rounded-lg whitespace-nowrap disabled:opacity-45"
                  >
                    + إضافة للسند
                  </button>
                </div>
              </div>
              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1">
                  ملاحظة السند (اختياري)
                </label>
                <input
                  type="text"
                  placeholder={`مثال: ${transferTitle} بتاريخ اليوم...`}
                  value={transferNote}
                  onChange={(e) => setTransferNote(e.target.value)}
                  className="w-full text-xs border border-slate-300 rounded-lg px-3 py-2"
                />
              </div>
            </div>
          </div>

          {/* Multi-item transfer slip basket */}
          {resolvedCartItems.length > 0 && (
            <div className="border border-slate-200 rounded-xl overflow-hidden">
              <div className="px-3.5 py-2 bg-slate-50 border-b border-slate-200 flex items-center justify-between text-xs font-bold text-slate-700">
                <span>
                  الأصناف المضافة في سند {transferTitle} ({resolvedCartItems.length})
                </span>
                <button
                  type="button"
                  onClick={() => setTransferCart([])}
                  className="text-rose-600 hover:underline text-[11px]"
                >
                  تفريغ القائمة
                </button>
              </div>
              <table className="w-full text-xs">
                <thead className="bg-slate-50/60 text-slate-600 border-b border-slate-200">
                  <tr>
                    <th className="text-right py-2 px-3">الصنف</th>
                    <th className="text-center py-2 px-3">المتوفر</th>
                    <th className="text-center py-2 px-3">الكمية المحوّلة</th>
                    <th className="text-center py-2 px-2 w-12">حذف</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {resolvedCartItems.map(({ prod, qty }) => (
                    <tr key={prod.id}>
                      <td className="py-2 px-3 font-semibold text-slate-800">{prod.name}</td>
                      <td className="py-2 px-3 text-center font-mono text-slate-500">
                        {prod.stockQty}
                      </td>
                      <td className="py-2 px-3 text-center">
                        <input
                          type="number"
                          min={1}
                          max={Math.max(1, Math.floor(prod.stockQty))}
                          value={qty}
                          onChange={(e) => {
                            const val = Math.min(
                              Math.max(1, Math.floor(prod.stockQty)),
                              Math.max(1, Math.floor(Number(e.target.value) || 1))
                            );
                            setTransferCart((prev) =>
                              prev.map((c) =>
                                c.productId === prod.id ? { ...c, qty: val } : c
                              )
                            );
                          }}
                          className="w-16 text-center font-mono font-bold border border-slate-300 rounded py-1"
                        />
                      </td>
                      <td className="py-2 px-2 text-center">
                        <button
                          type="button"
                          onClick={() =>
                            setTransferCart((prev) => prev.filter((c) => c.productId !== prod.id))
                          }
                          className="p-1 text-rose-600 hover:bg-rose-50 rounded"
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

          <div className="flex flex-wrap items-center justify-end gap-2 pt-2 border-t border-slate-100">
            <button
              type="button"
              disabled={!canSubmitTransfer}
              onClick={() => void executeTransfer(false)}
              className="px-4 py-2.5 bg-white hover:bg-slate-50 text-slate-800 border border-slate-300 text-xs font-bold rounded-xl disabled:opacity-50 inline-flex items-center gap-1.5"
            >
              <ArrowLeftRight className="w-4 h-4" />
              تنفيذ فقط ({transferTitle})
            </button>
            <button
              type="submit"
              disabled={!canSubmitTransfer}
              className="px-5 py-2.5 bg-sky-600 hover:bg-sky-700 text-white text-xs font-bold rounded-xl shadow-sm disabled:opacity-50 inline-flex items-center gap-2"
            >
              <Printer className="w-4 h-4" />
              {transferring
                ? 'جارٍ التحويل والطباعة...'
                : `تنفيذ وطباعة حرارية (${transferTitle})`}
            </button>
          </div>
        </form>
      </div>
    );
  }

  // --- STOCKTAKE AUDIT MODE ---
  return (
    <div className="space-y-5">
      {auditSuccess && (
        <div className="bg-emerald-50 border border-emerald-200 rounded-xl p-4 flex items-center gap-2 text-xs sm:text-sm font-medium text-emerald-900">
          <CheckCircle2 className="w-5 h-5 text-emerald-600 shrink-0" />
          <span>
            تم اعتماد الجرد وتحديث كميات <strong>{auditSuccess.updatedCount}</strong> صنف بنجاح
            {auditSuccess.voucherNo ? ` — قيد تسوية رقم ${auditSuccess.voucherNo}` : ''}
          </span>
        </div>
      )}

      {/* Scanner & Controls Bar */}
      <div className="bg-white border border-slate-200 rounded-xl p-4 space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <ClipboardList className="w-5 h-5 text-sky-600" />
            <div>
              <h3 className="text-sm font-bold text-slate-900">جرد المخزون الفعلي بالباركود</h3>
              <p className="text-xs text-slate-500">
                امسح باركود الصنف بقارئ USB أو بالكاميرا لزيادة العدد الفعلي تلقائياً ومقارنته بالرصيد الدفتري
              </p>
            </div>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <select
              value={auditWarehouse}
              onChange={(e) => setAuditWarehouse(e.target.value as 'all' | WarehouseCode)}
              className="text-xs border border-slate-300 rounded-lg px-2.5 py-1.5 bg-white"
            >
              <option value="all">جميع المستودعات</option>
              {WAREHOUSES.map((w) => (
                <option key={w} value={w}>
                  {WAREHOUSE_LABELS[w]}
                </option>
              ))}
            </select>
            <button
              type="button"
              onClick={handleLoadWarehouseForAudit}
              className="px-3 py-1.5 text-xs font-medium border border-slate-300 rounded-lg hover:bg-slate-50"
            >
              تحميل أصناف المستودع للجرد
            </button>
            {auditRows.length > 0 && (
              <button
                type="button"
                onClick={() => setCountedMap({})}
                className="px-2.5 py-1.5 text-xs text-rose-600 border border-rose-200 rounded-lg hover:bg-rose-50 inline-flex items-center gap-1"
              >
                <RotateCcw className="w-3.5 h-3.5" />
                تصفير القائمة
              </button>
            )}
          </div>
        </div>

        <form
          onSubmit={(e) => {
            e.preventDefault();
            if (!scanInput.trim()) return;
            handleScanCode(scanInput);
            setScanInput('');
          }}
          className="flex flex-wrap gap-2"
        >
          <div className="relative flex-1 min-w-[220px]">
            <Barcode className="w-4 h-4 text-slate-400 absolute right-3 top-2.5" />
            <input
              type="text"
              placeholder="امسح الباركود هنا (أو اكتب اسم/رمز الصنف واضغط Enter)..."
              value={scanInput}
              onChange={(e) => setScanInput(e.target.value)}
              className="w-full text-sm border border-slate-300 rounded-xl pr-9 pl-3 py-2 focus:ring-2 focus:ring-sky-500"
            />
          </div>
          <button
            type="submit"
            className="px-4 py-2 text-xs font-bold bg-slate-900 text-white rounded-xl hover:bg-slate-800"
          >
            + عدّ الصنف
          </button>
          <button
            type="button"
            onClick={() => setCameraOpen(true)}
            className="px-4 py-2 text-xs font-bold bg-sky-600 text-white rounded-xl hover:bg-sky-700 inline-flex items-center gap-1.5"
          >
            <Camera className="w-4 h-4" />
            جرد بالكاميرا (متواصل)
          </button>
        </form>

        {auditFeedback && (
          <div className="text-xs font-medium text-sky-800 bg-sky-50 border border-sky-200 rounded-lg px-3 py-2">
            {auditFeedback}
          </div>
        )}
      </div>

      {/* Audited Items Table */}
      <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
        <div className="p-3.5 border-b border-slate-200 flex flex-wrap items-center justify-between gap-2 bg-slate-50/70">
          <div className="text-xs text-slate-700">
            تم جرد: <strong>{auditSummary.totalAudited}</strong> صنف | أصناف بها فروقات:{' '}
            <strong className="text-amber-700">{auditSummary.changedCount}</strong>
            {canViewCost && auditSummary.changedCount > 0 && (
              <>
                {' '}
                | صافي قيمة الفرق:{' '}
                <strong
                  className={auditSummary.netValueDiff >= 0 ? 'text-emerald-700' : 'text-rose-700'}
                >
                  {formatMoney(auditSummary.netValueDiff, baseCur)}
                </strong>
              </>
            )}
          </div>
        </div>

        {auditRows.length === 0 ? (
          <div className="p-10 text-center text-xs text-slate-500">
            ابدأ بمسح الباركود أو اضغط «تحميل أصناف المستودع للجرد» لعرض جدول المطابقة.
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-xs">
              <thead>
                <tr className="bg-slate-50 text-slate-600 border-b border-slate-200">
                  <th className="text-right py-2.5 px-3">الصنف</th>
                  <th className="text-right py-2.5 px-3">المستودع</th>
                  <th className="text-right py-2.5 px-3">الباركود</th>
                  <th className="text-right py-2.5 px-3">الرصيد الدفتري</th>
                  <th className="text-right py-2.5 px-3">الجرد الفعلي</th>
                  <th className="text-right py-2.5 px-3">الفرق</th>
                  {canViewCost && <th className="text-right py-2.5 px-3">قيمة الفرق</th>}
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {auditRows.map(({ prod, actualQty, diff, valueDiff }) => (
                  <tr key={prod.id} className={diff !== 0 ? 'bg-amber-50/40' : ''}>
                    <td className="py-2.5 px-3 font-semibold text-slate-900">{prod.name}</td>
                    <td className="py-2.5 px-3 text-slate-600">
                      {WAREHOUSE_LABELS[normalizeWarehouseCode(prod.warehouse)]}
                    </td>
                    <td className="py-2.5 px-3 font-mono text-slate-500">
                      {prod.barcode || prod.sku || '—'}
                    </td>
                    <td className="py-2.5 px-3 font-mono font-bold text-slate-700">
                      {prod.stockQty}
                    </td>
                    <td className="py-2.5 px-3">
                      <div className="inline-flex items-center gap-1">
                        <button
                          type="button"
                          onClick={() =>
                            setCountedMap((prev) => ({
                              ...prev,
                              [prod.id]: Math.max(0, (prev[prod.id] ?? 0) - 1),
                            }))
                          }
                          className="p-1 border border-slate-300 rounded hover:bg-slate-100"
                        >
                          <Minus className="w-3 h-3" />
                        </button>
                        <input
                          type="number"
                          min={0}
                          value={actualQty}
                          onChange={(e) =>
                            setCountedMap((prev) => ({
                              ...prev,
                              [prod.id]: Math.max(0, Math.round(Number(e.target.value) || 0)),
                            }))
                          }
                          className="w-16 text-center font-mono font-bold border border-slate-300 rounded py-1"
                        />
                        <button
                          type="button"
                          onClick={() =>
                            setCountedMap((prev) => ({
                              ...prev,
                              [prod.id]: (prev[prod.id] ?? 0) + 1,
                            }))
                          }
                          className="p-1 border border-slate-300 rounded hover:bg-slate-100"
                        >
                          <Plus className="w-3 h-3" />
                        </button>
                      </div>
                    </td>
                    <td className="py-2.5 px-3 font-mono font-bold">
                      {diff === 0 ? (
                        <span className="text-emerald-700">مطابق</span>
                      ) : diff > 0 ? (
                        <span className="text-amber-700">+{diff} (زيادة)</span>
                      ) : (
                        <span className="text-rose-700">{diff} (عجز)</span>
                      )}
                    </td>
                    {canViewCost && (
                      <td className="py-2.5 px-3 font-mono">
                        {diff === 0 ? '—' : formatMoney(valueDiff, baseCur)}
                      </td>
                    )}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}

        {auditSummary.changedCount > 0 && (
          <div className="p-4 border-t border-slate-200 bg-slate-50/70 flex flex-col sm:flex-row items-center justify-between gap-3">
            <input
              type="text"
              placeholder="ملاحظة محضر الجرد (اختياري)..."
              value={auditNote}
              onChange={(e) => setAuditNote(e.target.value)}
              className="flex-1 w-full text-xs border border-slate-300 rounded-lg px-3 py-2 bg-white"
            />
            <button
              type="button"
              onClick={() => setAuditConfirmOpen(true)}
              className="px-5 py-2.5 bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-bold rounded-xl shadow-sm shrink-0"
            >
              اعتماد الجرد وتسوية ({auditSummary.changedCount}) صنف
            </button>
          </div>
        )}
      </div>

      {/* Camera Scanner Modal */}
      {cameraOpen && (
        <CameraBarcodeScannerModal
          title="جرد المخزون بالكاميرا"
          subtitle="وجّه الكاميرا نحو باركود الصنف ليتم احتسابه تلقائياً"
          allowContinuous
          defaultContinuous
          onDetect={handleScanCode}
          onClose={() => setCameraOpen(false)}
        />
      )}

      {/* Commit Stocktake Confirmation Modal */}
      {auditConfirmOpen && (
        <div className="fixed inset-0 z-50 bg-slate-900/60 flex items-center justify-center p-4">
          <div className="bg-white rounded-2xl max-w-md w-full p-5 space-y-4 shadow-xl border border-slate-200">
            <div className="flex items-start gap-3">
              <div className="p-2.5 bg-amber-100 text-amber-700 rounded-xl shrink-0">
                <AlertTriangle className="w-5 h-5" />
              </div>
              <div>
                <h3 className="text-base font-bold text-slate-900">تأكيد اعتماد الجرد المخزني</h3>
                <p className="text-xs text-slate-600 mt-1">
                  سيتم تحديث كميات <strong>{auditSummary.changedCount}</strong> صنف لتطابق الجرد
                  الفعلي وترحيل قيد تسوية فروقات المخزون تلقائياً. هل تريد المتابعة؟
                </p>
              </div>
            </div>
            <div className="flex items-center justify-end gap-2 pt-2 border-t border-slate-100">
              <button
                type="button"
                onClick={() => setAuditConfirmOpen(false)}
                className="px-4 py-2 text-xs font-medium text-slate-700 border border-slate-300 rounded-lg hover:bg-slate-50"
              >
                إلغاء
              </button>
              <button
                type="button"
                disabled={committingAudit}
                onClick={() => void handleCommitAudit()}
                className="px-4 py-2 text-xs font-bold text-white bg-emerald-600 hover:bg-emerald-700 rounded-lg disabled:opacity-60"
              >
                {committingAudit ? 'جارٍ الاعتماد...' : 'تأكيد واعتماد الجرد'}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
