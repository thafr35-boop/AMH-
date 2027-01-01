import { useEffect, useMemo, useRef, useState } from 'react';
import { useDebouncedValue } from '../../hooks/useDebouncedValue';
import { useVirtualWindow, VirtualTableSpacerRow } from '../ui/VirtualRows';
import {
  matchesProductWordTokens,
  toUpperEnglishProductName,
} from '../../lib/productSearch';
import {
  AlertTriangle,
  ArrowDown,
  ArrowUp,
  ArrowUpDown,
  Barcode,
  Camera,
  Check,
  CheckCircle2,
  ChevronLeft,
  ChevronRight,
  Copy,
  Download,
  Edit3,
  FileUp,
  Pencil,
  Percent,
  Plus,
  RefreshCw,
  Search,
  ShoppingCart,
  Trash2,
  X,
} from 'lucide-react';
import {
  CATEGORY_LABELS,
  exportToCsv,
  formatExactCost,
  formatMoney,
  normalizeWarehouseCode,
  Party,
  Product,
  ProductCategory,
  StaffActionPermissions,
  StockTransferSlip,
  todayISO,
  WAREHOUSE_LABELS,
  WarehouseCode,
  WorkspaceSettings,
} from '../../types/amh';
import { BarcodePriceLabelsModal } from '../BarcodePriceLabelsModal';
import { BulkPriceUpdateModal } from '../BulkPriceUpdateModal';
import {
  CameraBarcodeScannerModal,
  ScanDetectionFeedback,
} from '../CameraBarcodeScannerModal';
import { InventoryAuditTransferPanel } from '../InventoryAuditTransferPanel';
import { PdfProductImportModal } from '../PdfProductImportModal';
import { downloadTableReportPdf } from '../../lib/universalTablePdf';
import { SearchableSelect } from '../SearchableSelect';
import { OperationTimeBadge } from '../OperationTimeBadge';
import {
  normalizeScannedBarcode,
  playBarcodeBeep,
  useHardwareBarcodeScanner,
} from '../../hooks/useHardwareBarcodeScanner';
import { useMobileBackHandler } from '../../lib/mobileBackRegistry';

interface Props {
  products: Product[];
  parties: Party[];
  settings: WorkspaceSettings;
  scannedInventoryAction?: { code: string; mode: 'search' | 'create'; nonce: number } | null;
  staffPermissions?: StaffActionPermissions;
  onCreateProduct: (
    input: Omit<Product, 'id' | 'ownerId' | 'createdAt' | 'updatedAt'>
  ) => Promise<Product | null>;
  onUpdateProduct: (
    id: string,
    patch: Partial<Omit<Product, 'id' | 'ownerId' | 'createdAt'>>
  ) => Promise<void>;
  onDeleteProduct: (id: string) => Promise<void>;
  onCommitStocktake?: (input: {
    items: { productId: string; actualQty: number }[];
    note?: string;
  }) => Promise<{ updatedCount: number; varianceValue: number; voucherNo: string } | null>;
  onTransferStock?: (input: {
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
  onQuickReorder: (product: Product) => void;
  onRecalculateWeightedAverageCost?: () => Promise<{
    updatedCount: number;
    totalChecked: number;
    changes: { productId: string; productName: string; oldCost: number; newCost: number }[];
  }>;
}

export function InventoryView({
  products,
  parties,
  settings,
  scannedInventoryAction,
  staffPermissions,
  onCreateProduct,
  onUpdateProduct,
  onDeleteProduct,
  onCommitStocktake,
  onTransferStock,
  onTransferStockBatch,
  onQuickReorder,
  onRecalculateWeightedAverageCost,
}: Props) {
  const canDelete = staffPermissions?.canDelete ?? true;
  const canViewCost = staffPermissions?.canViewCostAndProfit ?? true;

  const [viewMode, setViewMode] = useState<'list' | 'audit' | 'transfer'>('list');
  const [pendingDeleteProduct, setPendingDeleteProduct] = useState<Product | null>(null);
  const [deletingProduct, setDeletingProduct] = useState(false);
  const [filterTab, setFilterTab] = useState<'all' | 'low_stock' | ProductCategory>('all');
  const [warehouseFilter, setWarehouseFilter] = useState<'all' | WarehouseCode>('all');
  const [sortBy, setSortBy] = useState<'default' | 'qty' | 'retail_price' | 'cost_price' | 'name' | 'category'>('default');
  const [sortDir, setSortDir] = useState<'asc' | 'desc'>('desc');
  const [dupModalOpen, setDupModalOpen] = useState(false);
  const [search, setSearch] = useState('');
  const [modalOpen, setModalOpen] = useState(false);
  const [editing, setEditing] = useState<Product | null>(null);
  const [saving, setSaving] = useState(false);
  const [formError, setFormError] = useState<string | null>(null);
  const [inlinePriceEditId, setInlinePriceEditId] = useState<string | null>(null);
  const [inlinePriceValue, setInlinePriceValue] = useState<string>('');
  const [savingInlinePriceId, setSavingInlinePriceId] = useState<string | null>(null);
  const [bulkPriceOpen, setBulkPriceOpen] = useState(false);
  const [pdfImportOpen, setPdfImportOpen] = useState(false);
  const [recalculatingWac, setRecalculatingWac] = useState(false);
  const [wacNotice, setWacNotice] = useState<string | null>(null);
  const [labelsModalProduct, setLabelsModalProduct] = useState<Product | null | undefined>(
    undefined
  );
  const [cameraScannerTarget, setCameraScannerTarget] = useState<
    'search' | 'product_barcode' | null
  >(null);

  useMobileBackHandler(Boolean(cameraScannerTarget), () => setCameraScannerTarget(null), 26);
  useMobileBackHandler(Boolean(pendingDeleteProduct), () => setPendingDeleteProduct(null), 24);
  useMobileBackHandler(labelsModalProduct !== undefined, () => setLabelsModalProduct(undefined), 22);
  useMobileBackHandler(bulkPriceOpen, () => setBulkPriceOpen(false), 20);
  useMobileBackHandler(pdfImportOpen, () => setPdfImportOpen(false), 20);
  useMobileBackHandler(modalOpen, () => {
    setModalOpen(false);
    setEditing(null);
  }, 20);
  useMobileBackHandler(viewMode !== 'list', () => setViewMode('list'), 8);
  const [scanNotice, setScanNotice] = useState<{
    code: string;
    matchedCount: number;
    exactProduct?: Product;
  } | null>(null);

  // Form fields
  const [sku, setSku] = useState('');
  const [barcode, setBarcode] = useState('');
  const [name, setName] = useState('');
  const [category, setCategory] = useState<ProductCategory>('smartphone');
  const [brand, setBrand] = useState('');
  const [warehouse, setWarehouse] = useState<WarehouseCode>('main');
  const [unit, setUnit] = useState('جهاز');
  const [supplierId, setSupplierId] = useState('');
  const [requiresImei, setRequiresImei] = useState(true);
  const [costPrice, setCostPrice] = useState(0);
  const [retailPrice, setRetailPrice] = useState(0);
  const [semiWholesalePrice, setSemiWholesalePrice] = useState(0);
  const [wholesalePrice, setWholesalePrice] = useState(0);
  const [stockQty, setStockQty] = useState(0);
  const [minStock, setMinStock] = useState(3);
  const [warrantyMonths, setWarrantyMonths] = useState(12);

  const orderedParties = useMemo(() => {
    const rank = (t: Party['partyType']) => (t === 'supplier' ? 0 : t === 'both' ? 1 : 2);
    return [...parties].sort((a, b) => rank(a.partyType) - rank(b.partyType));
  }, [parties]);

  const lowStockCount = useMemo(
    () => products.filter((p) => p.stockQty <= p.minStock).length,
    [products]
  );

  const totalStockValue = useMemo(
    () => products.reduce((s, p) => s + p.stockQty * p.costPrice, 0),
    [products]
  );

  const debouncedSearch = useDebouncedValue(search, 180);
  const initialProductPageSize =
    typeof window !== 'undefined' && window.innerWidth < 1024 ? 40 : 100;
  const [visibleProductsCount, setVisibleProductsCount] = useState<number>(initialProductPageSize);

  useEffect(() => {
    setVisibleProductsCount(initialProductPageSize);
  }, [debouncedSearch, filterTab, warehouseFilter, sortBy, sortDir, initialProductPageSize]);

  const filtered = useMemo(() => {
    const base = products.filter((p) => {
      if (filterTab === 'low_stock' && p.stockQty > p.minStock) return false;
      if (filterTab !== 'all' && filterTab !== 'low_stock' && p.category !== filterTab) return false;
      if (warehouseFilter !== 'all' && p.warehouse !== warehouseFilter) return false;
      if (!debouncedSearch.trim()) return true;
      return matchesProductWordTokens(
        debouncedSearch,
        p.name,
        p.sku,
        p.barcode,
        p.brand,
        p.supplierName
      );
    });
    if (sortBy === 'default') return base;
    const dir = sortDir === 'asc' ? 1 : -1;
    return [...base].sort((a, b) => {
      if (sortBy === 'qty') {
        const diff = (Number(a.stockQty) || 0) - (Number(b.stockQty) || 0);
        return diff !== 0 ? diff * dir : a.name.localeCompare(b.name, 'ar');
      }
      if (sortBy === 'retail_price') {
        const diff = (Number(a.retailPrice) || 0) - (Number(b.retailPrice) || 0);
        return diff !== 0 ? diff * dir : a.name.localeCompare(b.name, 'ar');
      }
      if (sortBy === 'cost_price') {
        const diff = (Number(a.costPrice) || 0) - (Number(b.costPrice) || 0);
        return diff !== 0 ? diff * dir : a.name.localeCompare(b.name, 'ar');
      }
      if (sortBy === 'category') {
        const catA = `${CATEGORY_LABELS[a.category] || a.category} ${a.brand || ''}`.trim();
        const catB = `${CATEGORY_LABELS[b.category] || b.category} ${b.brand || ''}`.trim();
        const cmp = catA.localeCompare(catB, 'ar');
        return cmp !== 0 ? cmp * dir : a.name.localeCompare(b.name, 'ar');
      }
      return a.name.localeCompare(b.name, 'ar') * dir;
    });
  }, [products, filterTab, warehouseFilter, debouncedSearch, sortBy, sortDir]);

  const duplicateGroups = useMemo(() => {
    const normalizeKey = (raw?: string) =>
      String(raw || '')
        .trim()
        .toLowerCase()
        .replace(/[\u064B-\u065F\u0670\u0640]/g, '')
        .replace(/[أإآٱ]/g, 'ا')
        .replace(/ة/g, 'ه')
        .replace(/ى/g, 'ي')
        .replace(/\s+/g, ' ');

    const groups: Array<{
      id: string;
      reason: 'اسم مكرر' | 'باركود مكرر' | 'كود SKU مكرر';
      keyLabel: string;
      items: Product[];
    }> = [];

    const buckets: Array<{
      reason: 'اسم مكرر' | 'باركود مكرر' | 'كود SKU مكرر';
      map: Map<string, Product[]>;
      extract: (p: Product) => string;
    }> = [
      { reason: 'اسم مكرر', map: new Map(), extract: (p) => normalizeKey(p.name) },
      { reason: 'باركود مكرر', map: new Map(), extract: (p) => String(p.barcode || '').trim().toLowerCase() },
      { reason: 'كود SKU مكرر', map: new Map(), extract: (p) => String(p.sku || '').trim().toLowerCase() },
    ];

    for (const p of products) {
      for (const b of buckets) {
        const k = b.extract(p);
        if (!k || k.length < 2) continue;
        const arr = b.map.get(k);
        if (arr) arr.push(p);
        else b.map.set(k, [p]);
      }
    }

    for (const b of buckets) {
      for (const [k, items] of b.map.entries()) {
        if (items.length > 1) {
          groups.push({
            id: `${b.reason}:${k}`,
            reason: b.reason,
            keyLabel: b.reason === 'اسم مكرر' ? items[0].name : k,
            items,
          });
        }
      }
    }
    return groups;
  }, [products]);

  const tableScrollRef = useRef<HTMLDivElement | null>(null);
  const virtualProducts = useVirtualWindow({
    itemCount: filtered.length,
    estimatedRowHeight: 56,
    overscan: 14,
    scrollContainerRef: tableScrollRef,
  });

  const openCreateModal = (prefillBarcode = '') => {
    setEditing(null);
    setSku(`AMH-${Date.now().toString().slice(-5)}`);
    setBarcode(prefillBarcode.trim());
    setName('');
    setCategory('smartphone');
    setBrand('');
    setWarehouse('main');
    setUnit('جهاز');
    setSupplierId(orderedParties[0]?.id || '');
    setRequiresImei(true);
    setCostPrice(0);
    setRetailPrice(0);
    setSemiWholesalePrice(0);
    setWholesalePrice(0);
    setStockQty(0);
    setMinStock(3);
    setWarrantyMonths(12);
    setModalOpen(true);
  };

  const handleInventoryCameraDetect = (code: string): ScanDetectionFeedback => {
    const trimmed = code.trim();
    const q = trimmed.toLowerCase();

    if (cameraScannerTarget === 'product_barcode') {
      setBarcode(trimmed);
      return {
        status: 'success',
        code: trimmed,
        message: 'تم إدراج الباركود في بطاقة الصنف بنجاح',
      };
    }

    // Search mode: reset category/warehouse filters so the scanned item is always visible
    setFilterTab('all');
    setWarehouseFilter('all');
    setSearch(trimmed);

    const exactMatch = products.find(
      (p) =>
        (String(p?.barcode || '').trim().toLowerCase() === q &&
          String(p?.barcode || '').trim() !== '') ||
        String(p?.sku || '').trim().toLowerCase() === q
    );
    const matches = products.filter((p) =>
      matchesProductWordTokens(trimmed, p?.name, p?.sku, p?.barcode, p?.brand)
    );

    setScanNotice({
      code: trimmed,
      matchedCount: matches.length,
      exactProduct: exactMatch || (matches.length === 1 ? matches[0] : undefined),
    });

    if (matches.length > 0) {
      const label = exactMatch
        ? `تم العثور على الصنف: ${exactMatch.name}`
        : `تم العثور على (${matches.length}) صنف مطابق`;
      return {
        status: 'success',
        code: trimmed,
        message: label,
      };
    }

    return {
      status: 'warning',
      code: trimmed,
      message: `لم يتم العثور على صنف مسجل بالباركود "${trimmed}"`,
      actionLabel: 'تسجيل كمنتج جديد',
      onAction: () => {
        setCameraScannerTarget(null);
        openCreateModal(trimmed);
      },
    };
  };

  // Support physical USB / Bluetooth HID barcode scanners anywhere inside Inventory
  useHardwareBarcodeScanner({
    enabled: !pdfImportOpen && !bulkPriceOpen && !cameraScannerTarget,
    onScan: (rawCode) => {
      const cleaned = normalizeScannedBarcode(rawCode);
      if (!cleaned) return;
      if (modalOpen) {
        setBarcode(cleaned);
        playBarcodeBeep('success');
        return;
      }
      const res = handleInventoryCameraDetect(cleaned);
      playBarcodeBeep(res.status === 'success' ? 'success' : 'warning');
    },
  });

  // Handle handoff from the global Hardware Barcode Scanner modal
  useEffect(() => {
    if (!scannedInventoryAction?.code) return;
    const cleaned = normalizeScannedBarcode(scannedInventoryAction.code);
    if (!cleaned) return;
    if (scannedInventoryAction.mode === 'create') {
      openCreateModal(cleaned);
    } else {
      handleInventoryCameraDetect(cleaned);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [scannedInventoryAction?.nonce]);

  const openEditModal = (prod: Product) => {
    setFormError(null);
    setEditing(prod);
    setSku(prod.sku);
    setBarcode(prod.barcode || '');
    setName(toUpperEnglishProductName(prod.name));
    setCategory(prod.category);
    setBrand(prod.brand || '');
    setWarehouse(normalizeWarehouseCode(prod.warehouse));
    setUnit(prod.unit || 'قطعة');
    setSupplierId(prod.supplierId || '');
    setRequiresImei(prod.requiresImei);
    setCostPrice(prod.costPrice);
    setRetailPrice(prod.retailPrice);
    setSemiWholesalePrice(prod.semiWholesalePrice || 0);
    setWholesalePrice(prod.wholesalePrice || 0);
    setStockQty(prod.stockQty);
    setMinStock(prod.minStock);
    setWarrantyMonths(prod.warrantyMonths || 0);
    setModalOpen(true);
  };

  const editNavList = useMemo(() => {
    if (!editing) return filtered;
    if (filtered.some((p) => p.id === editing.id)) return filtered;
    return products;
  }, [editing, filtered, products]);

  const editingIndex = useMemo(() => {
    if (!editing) return -1;
    return editNavList.findIndex((p) => p.id === editing.id);
  }, [editing, editNavList]);

  const prevProduct = editingIndex > 0 ? editNavList[editingIndex - 1] : null;
  const nextProduct =
    editingIndex >= 0 && editingIndex < editNavList.length - 1
      ? editNavList[editingIndex + 1]
      : null;

  const hasUnsavedProductChanges = useMemo(() => {
    if (!editing) return false;
    return (
      toUpperEnglishProductName(name.trim()) !== toUpperEnglishProductName(editing.name) ||
      sku.trim() !== (editing.sku || '').trim() ||
      barcode.trim() !== (editing.barcode || '').trim() ||
      category !== editing.category ||
      brand.trim() !== (editing.brand || '').trim() ||
      warehouse !== normalizeWarehouseCode(editing.warehouse) ||
      (unit.trim() || 'قطعة') !== (editing.unit || 'قطعة') ||
      (supplierId || '') !== (editing.supplierId || '') ||
      requiresImei !== editing.requiresImei ||
      (Number(costPrice) || 0) !== (Number(editing.costPrice) || 0) ||
      (Number(retailPrice) || 0) !== (Number(editing.retailPrice) || 0) ||
      (Number(semiWholesalePrice) || 0) !== (Number(editing.semiWholesalePrice) || 0) ||
      (Number(wholesalePrice) || 0) !== (Number(editing.wholesalePrice) || 0) ||
      (Number(stockQty) || 0) !== (Number(editing.stockQty) || 0) ||
      (Number(minStock) || 0) !== (Number(editing.minStock) || 0) ||
      (Number(warrantyMonths) || 0) !== (Number(editing.warrantyMonths) || 0)
    );
  }, [
    editing,
    name,
    sku,
    barcode,
    category,
    brand,
    warehouse,
    unit,
    supplierId,
    requiresImei,
    costPrice,
    retailPrice,
    semiWholesalePrice,
    wholesalePrice,
    stockQty,
    minStock,
    warrantyMonths,
  ]);

  const saveCurrentProduct = async (): Promise<boolean> => {
    const cleanName = name.trim();
    if (!cleanName) {
      setFormError('يرجى إدخال اسم الصنف / المنتج أولاً.');
      return false;
    }
    const numCost = Number(costPrice) || 0;
    const numRetail = Number(retailPrice) || 0;
    const numSemi = Number(semiWholesalePrice) || 0;
    const numWholesale = Number(wholesalePrice) || 0;
    const numMinStock = Number(minStock) || 0;
    const numWarranty = Number(warrantyMonths) || 0;
    if (
      numCost < 0 ||
      numRetail < 0 ||
      numSemi < 0 ||
      numWholesale < 0 ||
      numMinStock < 0 ||
      numWarranty < 0
    ) {
      setFormError('الأسعار والحد الأدنى ومدة الضمان لا يمكن أن تكون قيماً سالبة.');
      return false;
    }
    const effectiveSku = sku.trim() || `AMH-${Date.now().toString().slice(-5)}`;
    const dupSku = products.find(
      (p) =>
        p.id !== editing?.id &&
        (p.sku || '').trim().toLowerCase() === effectiveSku.toLowerCase()
    );
    if (dupSku) {
      setFormError(`رمز الصنف (SKU) «${effectiveSku}» مستخدم مسبقاً للصنف «${dupSku.name}».`);
      return false;
    }
    setSaving(true);
    setFormError(null);
    const chosenSup = parties.find((s) => s.id === supplierId);
    const payload = {
      sku: effectiveSku,
      barcode: barcode.trim(),
      name: toUpperEnglishProductName(cleanName),
      category,
      brand: brand.trim(),
      warehouse,
      unit: unit.trim() || 'قطعة',
      supplierId: chosenSup?.id || '',
      supplierName: chosenSup?.name || '',
      requiresImei,
      costPrice: numCost,
      retailPrice: numRetail,
      semiWholesalePrice: numSemi,
      wholesalePrice: numWholesale,
      stockQty: Number(stockQty) || 0,
      minStock: numMinStock,
      warrantyMonths: numWarranty,
    };

    try {
      if (editing) {
        await onUpdateProduct(editing.id, payload);
      } else {
        const created = await onCreateProduct(payload);
        if (!created) {
          setFormError('تعذر إضافة الصنف إلى قاعدة البيانات المحلية — تأكد من تسجيل الدخول وحاول مرة أخرى.');
          return false;
        }
      }
      return true;
    } catch (err) {
      setFormError(err instanceof Error ? err.message : 'تعذر حفظ بيانات الصنف — يرجى المحاولة مرة أخرى.');
      return false;
    } finally {
      setSaving(false);
    }
  };

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    const ok = await saveCurrentProduct();
    if (ok) {
      setModalOpen(false);
    }
  };

  const handleNavigateProduct = async (target: Product | null) => {
    if (!target || saving) return;
    if (editing && hasUnsavedProductChanges) {
      const ok = await saveCurrentProduct();
      if (!ok) return;
    }
    openEditModal(target);
  };

  const handleExport = () => {
    exportToCsv(
      `AMH-Inventory-${todayISO()}.csv`,
      ['الكود', 'اسم الصنف', 'الفئة', 'المستودع', 'المورد', 'الكمية', 'الحد الأدنى', 'سعر الشراء', 'سعر البيع مفرق'],
      filtered.map((p) => [
        p.sku,
        p.name,
        CATEGORY_LABELS[p.category],
        WAREHOUSE_LABELS[p.warehouse],
        p.supplierName || '—',
        p.stockQty,
        p.minStock,
        p.costPrice,
        p.retailPrice,
      ])
    );
  };

  return (
    <div className="space-y-3.5">
      {/* Header & Unified Toolbar */}
      <div className="amh-card border rounded-2xl p-4 flex flex-wrap items-center justify-between gap-3">
        <div className="min-w-0">
          <div className="flex flex-wrap items-center gap-2.5">
            <h1 className="font-display text-lg sm:text-xl font-bold text-[#F0CF65]">
              إدارة المخزون والمستودعات
            </h1>
            <div className="amh-seg-track amh-seg-scroll">
              <button
                type="button"
                onClick={() => setViewMode('list')}
                className={`amh-seg-btn-base transition-colors ${
                  viewMode === 'list' ? 'amh-seg-btn-active' : 'amh-seg-btn'
                }`}
              >
                قائمة الأصناف ({products.length})
              </button>
              {onCommitStocktake && (
                <button
                  type="button"
                  onClick={() => setViewMode('audit')}
                  className={`amh-seg-btn-base transition-colors ${
                    viewMode === 'audit' ? 'amh-seg-btn-active' : 'amh-seg-btn'
                  }`}
                >
                  جرد بالباركود
                </button>
              )}
              {onTransferStock && (
                <button
                  type="button"
                  onClick={() => setViewMode('transfer')}
                  className={`amh-seg-btn-base transition-colors ${
                    viewMode === 'transfer' ? 'amh-seg-btn-active' : 'amh-seg-btn'
                  }`}
                >
                  تحويل بين المخازن
                </button>
              )}
            </div>
          </div>
          <p className="text-xs text-slate-500 mt-1">
            {products.length} صنف مسجل
            {canViewCost && (
              <>
                {' '}
                · إجمالي قيمة المخزون:{' '}
                <span className="font-mono-num text-slate-800 font-semibold" dir="ltr">
                  {formatMoney(totalStockValue, settings.baseCurrency)}
                </span>
              </>
            )}{' '}
            · تنبيهات النقص: <strong className="text-amber-700 font-mono-num">{lowStockCount}</strong>
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-1.5">
          <button
            type="button"
            data-amh-write="true"
            onClick={() => openCreateModal()}
            className="px-3.5 py-1.5 text-xs font-semibold bg-slate-900 hover:bg-slate-800 text-[#F4D87B] rounded-lg hover:bg-sky-800 flex items-center gap-1.5 whitespace-nowrap"
          >
            <Plus className="w-3.5 h-3.5" />
            <span>تسجيل منتج جديد</span>
          </button>
          <button
            type="button"
            data-amh-write="true"
            onClick={() => setPdfImportOpen(true)}
            className="px-3 py-1.5 text-xs font-semibold bg-emerald-600 text-white rounded-lg hover:bg-emerald-700 flex items-center gap-1.5 whitespace-nowrap shadow-xs"
          >
            <FileUp className="w-3.5 h-3.5" />
            <span>استيراد أصناف من PDF</span>
          </button>
          <button
            type="button"
            data-amh-write="true"
            onClick={() => setBulkPriceOpen(true)}
            className="px-2.5 py-1.5 text-xs font-semibold bg-amber-50 border border-amber-200 text-amber-900 rounded-lg hover:bg-amber-100 flex items-center gap-1.5 whitespace-nowrap"
          >
            <Percent className="w-3.5 h-3.5" />
            <span>تحديث الأسعار</span>
          </button>
          {onRecalculateWeightedAverageCost && canViewCost && (
            <button
              type="button"
              data-amh-write="true"
              disabled={recalculatingWac}
              onClick={async () => {
                setRecalculatingWac(true);
                setWacNotice(null);
                try {
                  const res = await onRecalculateWeightedAverageCost();
                  setWacNotice(
                    res.updatedCount > 0
                      ? `تم تطبيق متوسط التكلفة المرجح بنجاح على ${res.updatedCount} صنف من أصل ${res.totalChecked}.`
                      : `جميع الأصناف (${res.totalChecked}) متوازنة بالفعل وفق متوسط التكلفة المرجح.`
                  );
                } finally {
                  setRecalculatingWac(false);
                }
              }}
              className="px-2.5 py-1.5 text-xs font-semibold bg-indigo-50 border border-indigo-200 text-indigo-900 rounded-lg hover:bg-indigo-100 disabled:opacity-50 flex items-center gap-1.5 whitespace-nowrap"
              title="احتساب وتطبيق متوسط السعر (القديم مع الجديد) على جميع الأصناف السابقة واللاحقة"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${recalculatingWac ? 'animate-spin' : ''}`} />
              <span>{recalculatingWac ? 'جارٍ الاحتساب...' : 'معادلة متوسط السعر'}</span>
            </button>
          )}
          <button
            type="button"
            onClick={() => setLabelsModalProduct(null)}
            className="px-2.5 py-1.5 text-xs font-semibold bg-slate-900 text-white rounded-lg hover:bg-slate-800 flex items-center gap-1.5 whitespace-nowrap"
          >
            <Barcode className="w-3.5 h-3.5" />
            <span>ملصقات الباركود</span>
          </button>
          <button
            type="button"
            onClick={async () => {
              await downloadTableReportPdf(
                {
                  title: 'تقرير جرد المخزون والأصناف',
                  subtitle: `عدد الأصناف: ${filtered.length}`,
                  filename: `جرد-المخزون-${todayISO()}.pdf`,
                  orientation: 'landscape',
                  columns: [
                    { label: 'الكود', width: 1.0, align: 'center', mono: true },
                    { label: 'اسم الصنف', width: 2.6, align: 'right', tone: 'bold' },
                    { label: 'الفئة', width: 1.0, align: 'center' },
                    { label: 'المستودع', width: 1.0, align: 'center' },
                    { label: 'الكمية', width: 0.7, align: 'center', mono: true, tone: 'bold' },
                    { label: 'الحد الأدنى', width: 0.7, align: 'center', mono: true },
                    { label: 'سعر الشراء', width: 1.0, align: 'left', mono: true },
                    { label: 'سعر البيع', width: 1.0, align: 'left', mono: true, tone: 'credit' },
                  ],
                  rows: filtered.map((p) => [
                    p.sku,
                    p.name,
                    CATEGORY_LABELS[p.category],
                    WAREHOUSE_LABELS[p.warehouse],
                    p.stockQty,
                    p.minStock,
                    formatMoney(p.costPrice, settings.baseCurrency),
                    formatMoney(p.retailPrice, settings.baseCurrency),
                  ]),
                },
                settings
              );
            }}
            className="px-2.5 py-1.5 text-xs font-bold bg-rose-700 hover:bg-rose-800 text-white rounded-lg flex items-center gap-1.5 whitespace-nowrap"
            title="تحميل تقرير المخزون PDF"
          >
            <Download className="w-3.5 h-3.5" />
            <span>تحميل PDF</span>
          </button>
          <button
            type="button"
            onClick={handleExport}
            className="px-2.5 py-1.5 text-xs font-medium bg-white border border-slate-300 text-slate-700 rounded-lg hover:bg-slate-50 flex items-center gap-1.5 whitespace-nowrap"
          >
            <Download className="w-3.5 h-3.5" />
            <span>تصدير CSV</span>
          </button>
        </div>
      </div>

      {wacNotice && (
        <div className="bg-emerald-50 border border-emerald-200 text-emerald-900 rounded-lg px-3.5 py-2 flex items-center justify-between gap-2 text-xs font-semibold">
          <div className="flex items-center gap-2">
            <CheckCircle2 className="w-4 h-4 text-emerald-600 shrink-0" />
            <span>{wacNotice}</span>
          </div>
          <button
            type="button"
            onClick={() => setWacNotice(null)}
            className="p-1 text-emerald-700 hover:bg-emerald-100 rounded"
          >
            <X className="w-3.5 h-3.5" />
          </button>
        </div>
      )}

      {viewMode !== 'list' && onCommitStocktake && onTransferStock ? (
        <InventoryAuditTransferPanel
          mode={viewMode}
          products={products}
          settings={settings}
          canViewCost={canViewCost}
          onCommitStocktake={onCommitStocktake}
          onTransferStock={onTransferStock}
          onTransferStockBatch={onTransferStockBatch}
        />
      ) : (
        <>
      {/* Low Stock Threshold Alert Strip */}
      {lowStockCount > 0 && (
        <div className="bg-amber-50/80 border border-amber-200 rounded-lg px-3.5 py-2 flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2 text-xs text-amber-900">
            <AlertTriangle className="w-4 h-4 text-amber-700 shrink-0" />
            <span>
              يوجد <strong className="font-mono-num">{lowStockCount}</strong> صنف وصل إلى الحد الأدنى
              للمخزون أو أقل. يمكنك طلب التوريد مباشرة من المورد المعين لكل منتج.
            </span>
          </div>
          <button
            type="button"
            onClick={() => setFilterTab(filterTab === 'low_stock' ? 'all' : 'low_stock')}
            className="text-xs font-semibold text-amber-900 underline whitespace-nowrap"
          >
            {filterTab === 'low_stock' ? 'عرض جميع المنتجات' : 'تصفية النواقص فقط'}
          </button>
        </div>
      )}

      {/* Filter & Search Bar */}
      <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
        <div className="p-3 border-b border-slate-200 flex flex-wrap items-center justify-between gap-2.5">
          <div className="flex flex-wrap items-center gap-1 p-0.5 bg-slate-100 rounded-lg">
            {(
              [
                ['all', 'الكل'],
                ['smartphone', 'هواتف ذكية'],
                ['electronics', 'إلكترونيات'],
                ['spare_part', 'قطع غيار'],
                ['accessory', 'إكسسوارات'],
                ['low_stock', `نواقص (${lowStockCount})`],
              ] as const
            ).map(([k, label]) => (
              <button
                key={k}
                type="button"
                onClick={() => setFilterTab(k)}
                className={`px-2.5 py-1 text-xs font-medium rounded-md transition-colors whitespace-nowrap ${
                  filterTab === k
                    ? 'bg-white text-slate-900 shadow-xs'
                    : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                {label}
              </button>
            ))}
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <select
              value={warehouseFilter}
              onChange={(e) => setWarehouseFilter(e.target.value as 'all' | WarehouseCode)}
              className="px-2.5 py-1.5 text-xs bg-slate-50 border border-slate-200 rounded-lg"
            >
              <option value="all">جميع المستودعات</option>
              {Object.entries(WAREHOUSE_LABELS).map(([k, v]) => (
                <option key={k} value={k}>
                  {v}
                </option>
              ))}
            </select>

            <div className="inline-flex items-center gap-1 bg-slate-50 border border-slate-200 rounded-lg px-1 py-0.5">
              <ArrowUpDown className="w-3.5 h-3.5 text-slate-500 mr-1" />
              <select
                value={sortBy}
                onChange={(e) => {
                  const v = e.target.value as typeof sortBy;
                  setSortBy(v);
                  setSortDir(v === 'name' || v === 'category' ? 'asc' : 'desc');
                }}
                aria-label="الفرز حسب"
                className="py-1 px-1 text-xs bg-transparent font-medium text-slate-800 focus:outline-none"
              >
                <option value="default">فرز: الافتراضي</option>
                <option value="qty">فرز: الكمية / العدد</option>
                <option value="retail_price">فرز: سعر البيع</option>
                {canViewCost && <option value="cost_price">فرز: سعر الشراء</option>}
                <option value="name">فرز: اسم الصنف (أ-ي)</option>
                <option value="category">فرز: الكتالوج / الفئة</option>
              </select>
              {sortBy !== 'default' && (
                <button
                  type="button"
                  onClick={() => setSortDir((d) => (d === 'asc' ? 'desc' : 'asc'))}
                  title={sortDir === 'asc' ? 'تصاعدي — اضغط للتنازلي' : 'تنازلي — اضغط للتصاعدي'}
                  className="p-1 rounded hover:bg-slate-200 text-slate-700"
                >
                  {sortDir === 'asc' ? (
                    <ArrowUp className="w-3.5 h-3.5" />
                  ) : (
                    <ArrowDown className="w-3.5 h-3.5" />
                  )}
                </button>
              )}
            </div>

            <button
              type="button"
              onClick={() => setDupModalOpen(true)}
              className={`px-2.5 py-1.5 text-xs font-bold rounded-lg border inline-flex items-center gap-1.5 whitespace-nowrap transition-colors ${
                duplicateGroups.length > 0
                  ? 'bg-amber-50 border-amber-300 text-amber-900 hover:bg-amber-100'
                  : 'bg-emerald-50 border-emerald-200 text-emerald-800 hover:bg-emerald-100'
              }`}
            >
              <Copy className="w-3.5 h-3.5" />
              <span>
                فحص المكرر{duplicateGroups.length > 0 ? ` (${duplicateGroups.length})` : ''}
              </span>
            </button>

            <div className="relative w-56 sm:w-64">
              <Search className="w-3.5 h-3.5 text-slate-400 absolute right-3 top-1/2 -translate-y-1/2" />
              <input
                type="text"
                value={search}
                onChange={(e) => {
                  setSearch(e.target.value);
                  if (!e.target.value.trim()) setScanNotice(null);
                }}
                placeholder="بحث بالاسم، الباركود، الكود، الماركة..."
                className="w-full pr-8 pl-7 py-1.5 text-xs bg-slate-50 border border-slate-200 rounded-lg focus:outline-none focus:bg-white focus:ring-2 focus:ring-[#D9B23B]/60"
              />
              {search && (
                <button
                  type="button"
                  onClick={() => {
                    setSearch('');
                    setScanNotice(null);
                  }}
                  aria-label="مسح البحث"
                  className="absolute left-2 top-1/2 -translate-y-1/2 p-0.5 text-slate-400 hover:text-slate-700"
                >
                  <X className="w-3.5 h-3.5" />
                </button>
              )}
            </div>

            <button
              type="button"
              onClick={() => setCameraScannerTarget('search')}
              title="البحث عن صنف بمسح الباركود عبر الكاميرا"
              className="px-2.5 py-1.5 text-xs font-semibold bg-slate-900 text-white rounded-lg hover:bg-slate-800 inline-flex items-center gap-1.5 whitespace-nowrap"
            >
              <Camera className="w-3.5 h-3.5 text-sky-300" />
              <span>مسح بالكاميرا</span>
            </button>
          </div>
        </div>

        {/* Camera Scan Result Banner */}
        {scanNotice && (
          <div
            className={`px-4 py-2.5 border-b flex flex-wrap items-center justify-between gap-2 text-xs ${
              scanNotice.matchedCount > 0
                ? 'bg-emerald-50/80 border-emerald-200 text-emerald-900'
                : 'bg-amber-50/90 border-amber-200 text-amber-950'
            }`}
          >
            <div className="flex items-center gap-2">
              {scanNotice.matchedCount > 0 ? (
                <CheckCircle2 className="w-4 h-4 text-emerald-600 shrink-0" />
              ) : (
                <AlertTriangle className="w-4 h-4 text-amber-600 shrink-0" />
              )}
              <span>
                {scanNotice.matchedCount > 0 ? (
                  <>
                    تمت قراءة الباركود{' '}
                    <strong className="font-mono-num" dir="ltr">
                      {scanNotice.code}
                    </strong>{' '}
                    — تم العثور على <strong className="font-mono-num">{scanNotice.matchedCount}</strong>{' '}
                    صنف مطابق.
                  </>
                ) : (
                  <>
                    لا يوجد صنف مسجل بالباركود{' '}
                    <strong className="font-mono-num" dir="ltr">
                      {scanNotice.code}
                    </strong>{' '}
                    في المخزون حالياً.
                  </>
                )}
              </span>
            </div>
            <div className="flex flex-wrap items-center gap-1.5">
              {scanNotice.exactProduct && (
                <button
                  type="button"
                  onClick={() => openEditModal(scanNotice.exactProduct!)}
                  className="px-2.5 py-1 text-[11px] font-semibold bg-emerald-700 hover:bg-emerald-800 text-white rounded-md inline-flex items-center gap-1"
                >
                  <Edit3 className="w-3 h-3" />
                  <span>فتح بطاقة الصنف</span>
                </button>
              )}
              {scanNotice.matchedCount === 0 && (
                <button
                  type="button"
                  onClick={() => openCreateModal(scanNotice.code)}
                  className="px-2.5 py-1 text-[11px] font-semibold bg-slate-900 hover:bg-slate-800 text-[#F4D87B] rounded-md inline-flex items-center gap-1"
                >
                  <Plus className="w-3.5 h-3.5" />
                  <span>تسجيل هذا الباركود كمنتج جديد</span>
                </button>
              )}
              <button
                type="button"
                onClick={() => setCameraScannerTarget('search')}
                className="px-2.5 py-1 text-[11px] font-medium bg-white border border-slate-300 text-slate-700 rounded-md hover:bg-slate-50 inline-flex items-center gap-1"
              >
                <Camera className="w-3 h-3" />
                <span>مسح آخر</span>
              </button>
              <button
                type="button"
                onClick={() => {
                  setSearch('');
                  setScanNotice(null);
                }}
                className="px-2 py-1 text-[11px] font-medium text-slate-600 hover:text-slate-900"
              >
                عرض الكل
              </button>
            </div>
          </div>
        )}

        {/* Inventory Grid */}
        {filtered.length === 0 ? (
          <div className="p-10 text-center space-y-2">
            <p className="text-sm font-medium text-slate-700">لا توجد منتجات في هذا التصنيف</p>
            <p className="text-xs text-slate-500">
              ابدأ بتسجيل الهواتف الذكية، الإلكترونيات، أو قطع الغيار وتعيين الموردين والحد الأدنى.
            </p>
          </div>
        ) : (
          <div
            ref={tableScrollRef}
            className="overflow-x-auto overflow-y-auto max-h-[72dvh] min-h-[340px]"
          >
            <table className="w-full text-xs border-collapse border border-[#252E40]">
              <thead className="sticky top-0 z-10">
                <tr className="bg-[#141925] text-[#F0CF65]">
                  <th className="py-2 px-1.5 text-center font-bold border border-[#252E40] w-8 text-[11px]">م</th>
                  <th className="py-2 px-3 text-right font-bold border border-[#252E40] min-w-[280px] sm:min-w-[340px] text-sm">اسم الصنف</th>
                  <th className="py-2 px-2 text-right font-bold border border-[#252E40] w-28 text-[11px]">الباركود / الكود</th>
                  <th className="py-2 px-1.5 text-center font-bold border border-[#252E40] w-14 text-[11px]">الوحدة</th>
                  <th className="py-2 px-2 text-center font-bold border border-[#252E40] w-28 text-sm">الكمية</th>
                  {canViewCost && (
                    <th className="py-2 px-2.5 text-left font-bold border border-[#252E40] w-32 text-sm">سعر الشراء</th>
                  )}
                  <th className="py-2 px-2.5 text-left font-bold border border-[#252E40] w-36 text-sm">سعر البيع</th>
                  <th className="py-2 px-2 text-right font-bold border border-[#252E40] w-28 text-[11px]">المخزن / الفئة</th>
                  <th className="py-2 px-2 text-center font-bold border border-[#252E40] w-24 text-[11px]">إجراء</th>
                </tr>
              </thead>
              <tbody>
                <VirtualTableSpacerRow heightPx={virtualProducts.topSpacerPx} colSpan={canViewCost ? 9 : 8} />
                {filtered.slice(virtualProducts.startIndex, virtualProducts.endIndex).map((p, localIdx) => {
                  const idx = virtualProducts.startIndex + localIdx;
                  const isLow = p.stockQty <= p.minStock;
                  const isOut = p.stockQty <= 0;
                  return (
                    <tr
                      key={p.id}
                      className={`${
                        idx % 2 === 1 ? 'bg-[#151B28]' : 'bg-[#11151E]'
                      } hover:bg-[#D4AF37]/10 transition-colors`}
                    >
                      <td className="py-2 px-1.5 text-center font-mono-num font-bold text-[#F0CF65] border border-[#252E40] text-[11px]">
                        {idx + 1}
                      </td>
                      <td className="py-2 px-3 border border-[#252E40]">
                        <div className="font-bold text-sm text-[#F3EFE6]">{p.name}</div>
                        {(p.brand || p.supplierName || p.requiresImei) && (
                          <div className="text-[10px] text-[#8B95A8] mt-0.5">
                            {[p.brand, p.supplierName, p.requiresImei ? 'IMEI' : '']
                              .filter(Boolean)
                              .join(' · ')}
                          </div>
                        )}
                        <OperationTimeBadge
                          createdAt={p.createdAt}
                          updatedAt={p.updatedAt}
                          tone="dark"
                          className="mt-1"
                        />
                      </td>
                      <td className="py-2 px-2 border border-[#252E40] font-mono-num text-[11px] text-[#C2C9D6]" dir="ltr">
                        <div>{p.barcode || p.sku}</div>
                        {p.barcode && p.barcode !== p.sku && (
                          <div className="text-[10px] text-[#8B95A8]">{p.sku}</div>
                        )}
                      </td>
                      <td className="py-2 px-1.5 text-center text-[11px] text-[#C2C9D6] border border-[#252E40]">
                        {p.unit || 'حبة'}
                      </td>
                      <td className="py-2 px-2 text-center border border-[#252E40]">
                        <div className="font-mono-num font-extrabold text-base">
                          <span
                            className={
                              isOut
                                ? 'text-rose-400'
                                : isLow
                                ? 'text-amber-400'
                                : 'text-emerald-400'
                            }
                          >
                            {p.stockQty}
                          </span>
                          <span className="text-[#8B95A8] font-normal text-[10px]"> / {p.minStock}</span>
                        </div>
                      </td>
                      {canViewCost && (
                        <td className="py-2 px-2.5 text-left font-mono-num font-bold text-sm text-[#C2C9D6] border border-[#252E40]" dir="ltr">
                          {formatExactCost(p.costPrice, settings.baseCurrency, 6)}
                        </td>
                      )}
                      <td className="py-2 px-2.5 text-left font-mono-num border border-[#252E40]" dir="ltr">
                        {inlinePriceEditId === p.id ? (
                          <div className="flex items-center gap-1" dir="ltr">
                            <input
                              type="number"
                              min={0}
                              step="0.01"
                              autoFocus
                              value={inlinePriceValue}
                              onChange={(e) => setInlinePriceValue(e.target.value)}
                              onKeyDown={(e) => {
                                if (e.key === 'Enter') {
                                  e.preventDefault();
                                  e.stopPropagation();
                                  const nextPrice = Math.max(0, Number(inlinePriceValue) || 0);
                                  setSavingInlinePriceId(p.id);
                                  void onUpdateProduct(p.id, { retailPrice: nextPrice }).finally(() => {
                                    setSavingInlinePriceId(null);
                                    setInlinePriceEditId(null);
                                  });
                                } else if (e.key === 'Escape') {
                                  e.preventDefault();
                                  setInlinePriceEditId(null);
                                }
                              }}
                              className="w-24 px-1.5 py-0.5 text-sm font-mono-num font-extrabold bg-[#0D1119] text-[#F0CF65] border border-[#D4AF37] rounded focus:outline-none"
                            />
                            <button
                              type="button"
                              disabled={savingInlinePriceId === p.id}
                              onClick={() => {
                                const nextPrice = Math.max(0, Number(inlinePriceValue) || 0);
                                setSavingInlinePriceId(p.id);
                                void onUpdateProduct(p.id, { retailPrice: nextPrice }).finally(() => {
                                  setSavingInlinePriceId(null);
                                  setInlinePriceEditId(null);
                                });
                              }}
                              title="حفظ سعر البيع"
                              className="p-1 bg-emerald-600 hover:bg-emerald-500 text-white rounded shrink-0 disabled:opacity-50"
                            >
                              <Check className="w-3 h-3" />
                            </button>
                            <button
                              type="button"
                              onClick={() => setInlinePriceEditId(null)}
                              title="إلغاء"
                              className="p-1 bg-[#1C2333] hover:bg-rose-500/20 text-[#C2C9D6] hover:text-rose-300 border border-[#252E40] rounded shrink-0"
                            >
                              <X className="w-3 h-3" />
                            </button>
                          </div>
                        ) : (
                          <div className="inline-flex items-center gap-1.5">
                            <span className="font-extrabold text-base text-[#F0CF65]">
                              {formatMoney(p.retailPrice, settings.baseCurrency)}
                            </span>
                            <button
                              type="button"
                              onClick={() => {
                                setInlinePriceEditId(p.id);
                                setInlinePriceValue(String(p.retailPrice ?? 0));
                              }}
                              title="تعديل سعر البيع مباشرة"
                              className="p-1 text-[#C2C9D6] hover:text-[#F0CF65] bg-[#161C28] hover:bg-[#D4AF37]/20 border border-[#252E40] hover:border-[#D4AF37] rounded transition-colors shrink-0"
                            >
                              <Pencil className="w-3 h-3" />
                            </button>
                          </div>
                        )}
                        {p.wholesalePrice ? (
                          <div className="text-[10px] text-[#8B95A8] mt-0.5">
                            جملة: {formatMoney(p.wholesalePrice, settings.baseCurrency)}
                          </div>
                        ) : null}
                      </td>
                      <td className="py-2 px-2 border border-[#252E40] text-[11px] text-[#C2C9D6]">
                        <div className="truncate flex items-center gap-1">
                          <span>{WAREHOUSE_LABELS[normalizeWarehouseCode(p.warehouse)]}</span>
                          {normalizeWarehouseCode(p.warehouse) === 'mohsen' && (
                            <span className="px-1 py-0 rounded bg-amber-500/15 text-amber-300 border border-amber-500/35 text-[9px] font-bold">
                              تحويل فقط
                            </span>
                          )}
                        </div>
                        <div className="text-[10px] text-[#8B95A8] truncate">
                          {CATEGORY_LABELS[p.category]}
                        </div>
                      </td>
                      <td className="py-1.5 px-1.5 border border-[#252E40]">
                        <div className="flex items-center justify-center gap-1">
                          {isLow && (
                            <button
                              type="button"
                              onClick={() => onQuickReorder(p)}
                              title="إنشاء فاتورة شراء"
                              className="p-1 text-amber-400 bg-amber-500/10 border border-amber-500/35 rounded hover:bg-amber-500/20"
                            >
                              <ShoppingCart className="w-3.5 h-3.5" />
                            </button>
                          )}
                          <button
                            type="button"
                            onClick={() => setLabelsModalProduct(p)}
                            title="طباعة ملصق باركود"
                            className="p-1 text-[#F0CF65] border border-[#252E40] rounded hover:border-[#D4AF37]"
                          >
                            <Barcode className="w-3.5 h-3.5" />
                          </button>
                          <button
                            type="button"
                            onClick={() => openEditModal(p)}
                            title="تعديل الصنف"
                            className="p-1 text-[#C2C9D6] hover:text-[#F0CF65] border border-[#252E40] rounded hover:border-[#D4AF37]"
                          >
                            <Edit3 className="w-3.5 h-3.5" />
                          </button>
                          {canDelete && (
                            <button
                              type="button"
                              onClick={() => setPendingDeleteProduct(p)}
                              title="حذف الصنف"
                              className="p-1 text-rose-400 hover:bg-rose-500/15 border border-rose-500/35 rounded"
                            >
                              <Trash2 className="w-3.5 h-3.5" />
                            </button>
                          )}
                        </div>
                      </td>
                    </tr>
                  );
                })}
                <VirtualTableSpacerRow heightPx={virtualProducts.bottomSpacerPx} colSpan={canViewCost ? 9 : 8} />
              </tbody>
            </table>
            {filtered.length > 80 && (
              <div className="px-3.5 py-2 flex items-center justify-between border-t border-[#252E40] bg-[#151B28] text-[11px] text-[#C2C9D6]">
                <span>إجمالي الأصناف المطابقة: <strong className="tabular-nums text-[#F0CF65]">{filtered.length}</strong></span>
                <span className="text-[#8B95A8]">تمرير افتراضي فوري نشط</span>
              </div>
            )}
          </div>
        )}
      </div>

      {/* Create / Edit Product Modal */}
      {modalOpen && (
        <div className="fixed inset-0 z-50 bg-slate-900/50 flex items-center justify-center p-3 sm:p-4 overflow-y-auto">
          <form
            onSubmit={handleSave}
            className="bg-white border border-slate-200 rounded-xl w-full max-w-2xl max-h-[92dvh] flex flex-col overflow-hidden my-auto shadow-2xl"
          >
            <div className="px-5 py-3.5 border-b border-slate-200 flex items-center justify-between gap-2 shrink-0">
              <div className="flex items-center gap-2 min-w-0">
                <h3 className="font-display text-base font-bold text-slate-900 truncate">
                  {editing ? 'تحديث بطاقة المنتج والأسعار والمورد' : 'تسجيل منتج جديد في المخزون'}
                </h3>
                {editing && editingIndex >= 0 && (
                  <span className="px-2 py-0.5 rounded-md bg-slate-100 border border-slate-200 text-[11px] font-bold text-slate-700 tabular-nums shrink-0">
                    {editingIndex + 1} / {editNavList.length}
                  </span>
                )}
              </div>
              <button
                type="button"
                onClick={() => {
                  setFormError(null);
                  setModalOpen(false);
                }}
                aria-label="إغلاق"
                className="p-2 min-w-[36px] min-h-[36px] flex items-center justify-center text-slate-500 hover:text-slate-900 rounded-lg hover:bg-slate-100"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            {formError && (
              <div className="mx-5 mt-3 p-2.5 rounded-lg bg-rose-50 border border-rose-200 text-rose-900 text-xs font-bold shrink-0">
                {formError}
              </div>
            )}

            <div className="p-5 grid grid-cols-1 sm:grid-cols-2 gap-4 text-xs flex-1 overflow-y-auto">
              <div className="sm:col-span-2">
                <label className="block font-medium text-slate-700 mb-1">اسم المنتج *</label>
                <input
                  type="text"
                  required
                  value={name}
                  onChange={(e) => setName(toUpperEnglishProductName(e.target.value))}
                  placeholder="مثال: iPhone 16 Pro Max 256GB أو شاشة OLED أصلية"
                  className="w-full px-3 py-2 border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-[#D9B23B]/60"
                />
              </div>

              <div>
                <label className="block font-medium text-slate-700 mb-1">رمز الصنف (SKU) *</label>
                <input
                  type="text"
                  required
                  dir="ltr"
                  value={sku}
                  onChange={(e) => setSku(e.target.value)}
                  className="w-full px-3 py-2 font-mono-num border border-slate-300 rounded-lg"
                />
              </div>

              <div>
                <label className="block font-medium text-slate-700 mb-1">الباركود</label>
                <div className="flex gap-1.5">
                  <input
                    data-barcode-input="true"
                    type="text"
                    dir="ltr"
                    value={barcode}
                    onChange={(e) => setBarcode(e.target.value)}
                    placeholder="امسح بجهاز الباركود USB/بلوتوث أو اكتب الرقم"
                    className="w-full px-3 py-2 font-mono-num border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-[#D9B23B]/60"
                  />
                  <button
                    type="button"
                    onClick={() => setCameraScannerTarget('product_barcode')}
                    title="قراءة الباركود بالكاميرا"
                    className="px-2.5 py-2 bg-slate-900 hover:bg-slate-800 text-white rounded-lg shrink-0 inline-flex items-center justify-center"
                  >
                    <Camera className="w-4 h-4 text-sky-300" />
                  </button>
                </div>
              </div>

              <div>
                <label className="block font-medium text-slate-700 mb-1">الفئة</label>
                <select
                  value={category}
                  onChange={(e) => {
                    const val = e.target.value as ProductCategory;
                    setCategory(val);
                    setRequiresImei(val === 'smartphone' || val === 'electronics');
                  }}
                  className="w-full px-3 py-2 border border-slate-300 rounded-lg"
                >
                  {Object.entries(CATEGORY_LABELS).map(([k, v]) => (
                    <option key={k} value={k}>
                      {v}
                    </option>
                  ))}
                </select>
              </div>

              <div>
                <label className="block font-medium text-slate-700 mb-1">العلامة التجارية</label>
                <input
                  type="text"
                  value={brand}
                  onChange={(e) => setBrand(e.target.value)}
                  placeholder="Apple, Samsung, Xiaomi, Anker..."
                  className="w-full px-3 py-2 border border-slate-300 rounded-lg"
                />
              </div>

              <div>
                <label className="block font-medium text-slate-700 mb-1">المستودع</label>
                <select
                  value={warehouse}
                  onChange={(e) => setWarehouse(e.target.value as WarehouseCode)}
                  className="w-full px-3 py-2 border border-slate-300 rounded-lg"
                >
                  {Object.entries(WAREHOUSE_LABELS).map(([k, v]) => (
                    <option key={k} value={k}>
                      {k === 'mohsen' ? `${v} (مستقل — تحويل فقط بدون بيع أو شراء)` : v}
                    </option>
                  ))}
                </select>
              </div>

              <div>
                <label className="block font-medium text-slate-700 mb-1">
                  المورد / العميل المرتبط بالصنف (بحث بالاسم أو الهاتف)
                </label>
                <SearchableSelect
                  options={orderedParties.map((s) => ({
                    value: s.id,
                    label: s.name,
                    subLabel: s.phone || s.email || undefined,
                    meta:
                      s.partyType === 'supplier'
                        ? 'مورد'
                        : s.partyType === 'both'
                        ? 'عميل ومورد'
                        : 'عميل',
                    keywords: `${s.name} ${s.phone || ''} ${s.email || ''}`,
                  }))}
                  value={supplierId}
                  onChange={setSupplierId}
                  emptyOptionLabel="بدون مورد أو عميل محدد"
                  searchPlaceholder="ابحث عن المورد أو العميل بالاسم أو رقم الهاتف..."
                />
              </div>

              <div>
                <label className="block font-medium text-slate-700 mb-1">سعر الشراء (التكلفة)</label>
                <input
                  type="number"
                  min={0}
                  step="any"
                  value={costPrice}
                  onChange={(e) => setCostPrice(Number(e.target.value) || 0)}
                  className="w-full px-3 py-2 font-mono-num border border-slate-300 rounded-lg"
                />
              </div>

              <div>
                <label className="block font-medium text-slate-700 mb-1">سعر البيع (مفرق)</label>
                <input
                  type="number"
                  min={0}
                  step="any"
                  value={retailPrice}
                  onChange={(e) => setRetailPrice(Number(e.target.value) || 0)}
                  className="w-full px-3 py-2 font-mono-num border border-slate-300 rounded-lg"
                />
              </div>

              <div>
                <label className="block font-medium text-slate-700 mb-1">سعر نصف الجملة</label>
                <input
                  type="number"
                  min={0}
                  step="any"
                  value={semiWholesalePrice}
                  onChange={(e) => setSemiWholesalePrice(Number(e.target.value) || 0)}
                  className="w-full px-3 py-2 font-mono-num border border-slate-300 rounded-lg"
                />
              </div>

              <div>
                <label className="block font-medium text-slate-700 mb-1">سعر الجملة</label>
                <input
                  type="number"
                  min={0}
                  step="any"
                  value={wholesalePrice}
                  onChange={(e) => setWholesalePrice(Number(e.target.value) || 0)}
                  className="w-full px-3 py-2 font-mono-num border border-slate-300 rounded-lg"
                />
              </div>

              <div>
                <label className="block font-medium text-slate-700 mb-1">الكمية المتوفرة حالياً</label>
                <input
                  type="number"
                  value={stockQty}
                  onChange={(e) => setStockQty(Number(e.target.value) || 0)}
                  className="w-full px-3 py-2 font-mono-num border border-slate-300 rounded-lg"
                />
              </div>

              <div>
                <label className="block font-medium text-slate-700 mb-1">
                  الحد الأدنى للتنبيه (إعادة الطلب)
                </label>
                <input
                  type="number"
                  min={0}
                  value={minStock}
                  onChange={(e) => setMinStock(Math.max(0, Number(e.target.value) || 0))}
                  className="w-full px-3 py-2 font-mono-num border border-slate-300 rounded-lg"
                />
              </div>

              <div>
                <label className="block font-medium text-slate-700 mb-1">مدة الكفالة (بالأشهر)</label>
                <input
                  type="number"
                  min={0}
                  value={warrantyMonths}
                  onChange={(e) => setWarrantyMonths(Math.max(0, Number(e.target.value) || 0))}
                  className="w-full px-3 py-2 font-mono-num border border-slate-300 rounded-lg"
                />
              </div>

              <div className="flex items-center gap-2 pt-5">
                <input
                  id="req-imei"
                  type="checkbox"
                  checked={requiresImei}
                  onChange={(e) => setRequiresImei(e.target.checked)}
                  className="w-4 h-4 accent-sky-700"
                />
                <label htmlFor="req-imei" className="text-slate-700 font-medium cursor-pointer">
                  تفعيل تتبع الرقم التسلسلي (IMEI / Serial)
                </label>
              </div>
            </div>

            <div className="px-5 py-3.5 border-t border-slate-200 bg-slate-50 flex flex-wrap items-center justify-between gap-2 shrink-0">
              {editing ? (
                <div className="flex items-center gap-1.5">
                  <button
                    type="button"
                    disabled={!prevProduct || saving}
                    onClick={() => void handleNavigateProduct(prevProduct)}
                    title={prevProduct ? `الانتقال إلى: ${prevProduct.name}` : 'لا يوجد منتج سابق'}
                    className="px-3 py-2 text-xs font-semibold bg-white border border-slate-300 text-slate-700 rounded-lg hover:bg-slate-100 disabled:opacity-40 disabled:cursor-not-allowed inline-flex items-center gap-1"
                  >
                    <ChevronRight className="w-3.5 h-3.5" />
                    المنتج السابق
                  </button>
                  <button
                    type="button"
                    disabled={!nextProduct || saving}
                    onClick={() => void handleNavigateProduct(nextProduct)}
                    title={nextProduct ? `الانتقال إلى: ${nextProduct.name}` : 'لا يوجد منتج تالٍ'}
                    className="px-3 py-2 text-xs font-semibold bg-amber-50 border border-amber-300 text-amber-900 rounded-lg hover:bg-amber-100 disabled:opacity-40 disabled:cursor-not-allowed inline-flex items-center gap-1"
                  >
                    تعديل المنتج التالي
                    <ChevronLeft className="w-3.5 h-3.5" />
                  </button>
                </div>
              ) : (
                <span />
              )}
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => setModalOpen(false)}
                  className="px-4 py-2 text-xs font-medium bg-white border border-slate-300 text-slate-700 rounded-lg hover:bg-slate-100"
                >
                  إلغاء
                </button>
                <button
                  type="submit"
                  disabled={saving}
                  className="px-4 py-2 text-xs font-semibold bg-slate-900 hover:bg-slate-800 text-[#F4D87B] rounded-lg disabled:opacity-50"
                >
                  {saving ? 'جارٍ الحفظ...' : editing ? 'حفظ التعديلات' : 'إضافة المنتج للمخزون'}
                </button>
              </div>
            </div>
          </form>
        </div>
      )}

      {/* Crystal Bulk Price Updater Modal */}
      {bulkPriceOpen && (
        <BulkPriceUpdateModal
          products={products}
          settings={settings}
          onUpdateProduct={onUpdateProduct}
          onClose={() => setBulkPriceOpen(false)}
        />
      )}

      {/* Crystal Barcode & Price Labels Printer Modal */}
      {labelsModalProduct !== undefined && (
        <BarcodePriceLabelsModal
          products={products}
          initialProduct={labelsModalProduct}
          settings={settings}
          onUpdateProduct={onUpdateProduct}
          onClose={() => setLabelsModalProduct(undefined)}
        />
      )}

      {/* Delete Product Warning Confirmation Modal */}
      {pendingDeleteProduct && (
        <div className="fixed inset-0 z-50 bg-slate-900/60 flex items-center justify-center p-4">
          <div className="bg-white rounded-2xl max-w-md w-full p-5 space-y-4 shadow-xl border border-rose-200">
            <div className="flex items-start gap-3">
              <div className="p-2.5 bg-rose-100 text-rose-700 rounded-xl shrink-0">
                <AlertTriangle className="w-5 h-5" />
              </div>
              <div>
                <h3 className="text-base font-bold text-slate-900">
                  تحذير: حذف الصنف من المخزون
                </h3>
                <p className="text-xs text-slate-600 mt-1">
                  هل أنت متأكد من حذف الصنف <strong>{pendingDeleteProduct.name}</strong>؟ لا يمكن
                  التراجع عن هذا الإجراء.
                </p>
              </div>
            </div>
            <div className="flex items-center justify-end gap-2 pt-2 border-t border-slate-100">
              <button
                type="button"
                onClick={() => setPendingDeleteProduct(null)}
                className="px-4 py-2 text-xs font-medium text-slate-700 border border-slate-300 rounded-lg hover:bg-slate-50"
              >
                إلغاء
              </button>
              <button
                type="button"
                disabled={deletingProduct}
                onClick={async () => {
                  setDeletingProduct(true);
                  try {
                    await onDeleteProduct(pendingDeleteProduct.id);
                    setPendingDeleteProduct(null);
                  } finally {
                    setDeletingProduct(false);
                  }
                }}
                className="px-4 py-2 text-xs font-bold text-white bg-rose-600 hover:bg-rose-700 rounded-lg disabled:opacity-60"
              >
                {deletingProduct ? 'جارٍ الحذف...' : 'نعم، احذف الصنف'}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Precision PDF / Excel / CSV Products Importer Modal */}
      {pdfImportOpen && (
        <PdfProductImportModal
          mode="inventory"
          currency={settings.baseCurrency}
          defaultWarehouse={warehouseFilter === 'all' ? 'main' : warehouseFilter}
          products={products}
          onCreateProduct={onCreateProduct}
          onUpdateProduct={onUpdateProduct}
          onClose={() => setPdfImportOpen(false)}
        />
      )}

      {/* Camera Barcode Scanner Modal */}
      {cameraScannerTarget && (
        <CameraBarcodeScannerModal
          title={
            cameraScannerTarget === 'search'
              ? 'البحث في المخزون عبر الكاميرا'
              : 'مسح باركود الصنف عبر الكاميرا'
          }
          subtitle={
            cameraScannerTarget === 'search'
              ? 'وجّه الكاميرا نحو باركود المنتج للبحث الفوري في المخزون أو تسجيله'
              : 'وجّه الكاميرا نحو باركود العبوة لإدراجه مباشرة في بطاقة الصنف'
          }
          allowContinuous={false}
          onDetect={handleInventoryCameraDetect}
          onClose={() => setCameraScannerTarget(null)}
        />
      )}

      {/* Read-only Duplicate Products Check Modal */}
      {dupModalOpen && (
        <div className="fixed inset-0 z-[75] bg-slate-900/60 flex items-center justify-center p-3 sm:p-4 overflow-y-auto">
          <div className="bg-white border border-slate-200 rounded-2xl w-full max-w-3xl max-h-[90dvh] flex flex-col overflow-hidden shadow-2xl my-auto">
            <div className="px-5 py-3.5 border-b border-slate-200 bg-slate-50 flex items-center justify-between shrink-0">
              <div className="flex items-center gap-2">
                <Copy className="w-4 h-4 text-amber-600" />
                <h3 className="font-display text-base font-bold text-slate-900">
                  تقرير فحص الأصناف المكررة (قراءة فقط — لا يعدّل المخزون)
                </h3>
              </div>
              <button
                type="button"
                onClick={() => setDupModalOpen(false)}
                aria-label="إغلاق"
                className="p-2 rounded-lg text-slate-500 hover:bg-slate-200/70 hover:text-slate-900"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <div className="p-5 overflow-y-auto space-y-4 text-xs flex-1">
              {duplicateGroups.length === 0 ? (
                <div className="py-10 text-center space-y-2">
                  <CheckCircle2 className="w-10 h-10 text-emerald-500 mx-auto" />
                  <div className="text-sm font-bold text-emerald-900">
                    ممتاز! لا توجد أصناف مكررة بالاسم أو الباركود أو الكود (SKU).
                  </div>
                </div>
              ) : (
                <>
                  <div className="p-3 rounded-xl border border-amber-200 bg-amber-50 text-amber-950 font-semibold">
                    تم اكتشاف <span className="font-extrabold">{duplicateGroups.length}</span> مجموعة تكرار. هذا الفحص للعرض والمراجعة فقط ولا يقوم بدمج أو حذف أي صنف تلقائياً لحماية الأرصدة والمخزون.
                  </div>
                  <div className="space-y-3">
                    {duplicateGroups.map((g) => (
                      <div key={g.id} className="rounded-xl border border-slate-200 overflow-hidden">
                        <div className="px-3 py-2 bg-slate-100 border-b border-slate-200 flex items-center justify-between gap-2">
                          <span className="font-bold text-slate-900">{g.keyLabel}</span>
                          <span className="px-2 py-0.5 rounded-full text-[11px] font-bold bg-amber-200/70 text-amber-950">
                            {g.reason} · {g.items.length} أصناف
                          </span>
                        </div>
                        <div className="divide-y divide-slate-100">
                          {g.items.map((item) => (
                            <div key={item.id} className="px-3 py-2 flex flex-wrap items-center justify-between gap-2 hover:bg-slate-50">
                              <div>
                                <div className="font-bold text-slate-900">{item.name}</div>
                                <div className="text-[11px] text-slate-500 font-mono-num">
                                  SKU: {item.sku || '—'} · Barcode: {item.barcode || '—'} · {WAREHOUSE_LABELS[item.warehouse] || item.warehouse} · {CATEGORY_LABELS[item.category] || item.category}
                                </div>
                              </div>
                              <div className="flex items-center gap-3">
                                <span className="font-mono-num font-bold text-slate-800">
                                  الكمية: {item.stockQty}
                                </span>
                                <span className="font-mono-num text-emerald-800 font-semibold">
                                  البيع: {formatMoney(item.retailPrice, settings.baseCurrency)}
                                </span>
                                {(staffPermissions?.canEditPosted ?? true) && (
                                  <button
                                    type="button"
                                    onClick={() => {
                                      setDupModalOpen(false);
                                      openEditModal(item);
                                    }}
                                    className="px-2 py-1 rounded-md border border-slate-300 bg-white hover:bg-slate-100 text-slate-800 font-semibold"
                                  >
                                    مراجعة
                                  </button>
                                )}
                              </div>
                            </div>
                          ))}
                        </div>
                      </div>
                    ))}
                  </div>
                </>
              )}
            </div>
            <div className="px-5 py-3 border-t border-slate-200 bg-slate-50 flex justify-end shrink-0">
              <button
                type="button"
                onClick={() => setDupModalOpen(false)}
                className="px-4 py-2 text-xs font-bold bg-slate-900 text-white rounded-lg hover:bg-slate-800"
              >
                إغلاق التقرير
              </button>
            </div>
          </div>
        </div>
      )}
        </>
      )}
    </div>
  );
}
