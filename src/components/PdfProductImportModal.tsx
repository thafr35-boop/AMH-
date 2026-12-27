import { Fragment, useMemo, useRef, useState } from 'react';
import {
  AlertCircle,
  Check,
  CheckSquare,
  ChevronDown,
  ChevronUp,
  FileSpreadsheet,
  FileText,
  FileUp,
  Layers,
  Plus,
  RefreshCw,
  Settings2,
  Sparkles,
  Square,
  Trash2,
  X,
} from 'lucide-react';
import {
  ColumnMappingOverride,
  DetectedTableColumn,
  ParsedFileResult,
  ParsedImportedItem,
  parseProductFile,
  parseStructuredLinesDetailed,
} from '../lib/pdfProductParser';
import {
  analyzePdfProductsAndInvoicesSmart,
  formatFriendlyPdfFetchError,
  SmartDetectedInvoiceHeader,
  SmartDetectedProductItem,
} from '../lib/smartPdfAccounts';
import { computeWeightedAverageCost } from '../lib/weightedAverageCost';
import { toUpperEnglishProductName } from '../lib/productSearch';
import {
  CATEGORY_LABELS,
  convertToBase,
  CurrencyCode,
  formatMoney,
  InvoiceType,
  PaymentMethod,
  Product,
  ProductCategory,
  WAREHOUSE_LABELS,
  WarehouseCode,
} from '../types/amh';

function normalizeProductMatchKey(name: string): string {
  return (name || '')
    .trim()
    .toLowerCase()
    .replace(/[أإآ]/g, 'ا')
    .replace(/ة/g, 'ه')
    .replace(/ى/g, 'ي')
    .replace(/[^\p{L}\p{N}]+/gu, '');
}

export interface InvoiceImportedLinePayload {
  productId: string;
  name: string;
  sku: string;
  qty: number;
  unitPrice: number;
  costPrice: number;
  imei?: string;
  discountPercent?: number;
  discountAmount?: number;
  notes?: string;
  unit?: string;
  createdNewProduct?: boolean;
}

interface Props {
  mode: 'inventory' | 'invoice';
  invoiceType?: InvoiceType;
  currency: CurrencyCode;
  baseCurrency?: CurrencyCode;
  exchangeRate?: number;
  exchangeRatesByCurrency?: Record<CurrencyCode, number>;
  defaultWarehouse: WarehouseCode;
  products: Product[];
  onCreateProduct: (
    input: Omit<Product, 'id' | 'ownerId' | 'createdAt' | 'updatedAt'>
  ) => Promise<Product | null>;
  onUpdateProduct?: (
    productId: string,
    patch: Partial<Omit<Product, 'id' | 'ownerId' | 'createdAt' | 'updatedAt'>>
  ) => Promise<void>;
  onConfirmInvoiceItems?: (
    items: InvoiceImportedLinePayload[],
    detectedHeader?: SmartDetectedInvoiceHeader | null
  ) => void;
  onClose: () => void;
}

export function PdfProductImportModal({
  mode,
  invoiceType = 'purchase',
  currency,
  baseCurrency = currency,
  exchangeRate = 1,
  exchangeRatesByCurrency,
  defaultWarehouse,
  products,
  onCreateProduct,
  onUpdateProduct,
  onConfirmInvoiceItems,
  onClose,
}: Props) {
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  const [selectedFile, setSelectedFile] = useState<File | null>(null);
  const [parsing, setParsing] = useState(false);
  const [smartAnalyzing, setSmartAnalyzing] = useState(false);
  const [aiDetectedSummary, setAiDetectedSummary] = useState<string>('');
  const [detectedInvoiceHeader, setDetectedInvoiceHeader] =
    useState<SmartDetectedInvoiceHeader | null>(null);
  const [openingStockMode, setOpeningStockMode] = useState<'replace_opening' | 'add_to_stock'>(
    'replace_opening'
  );
  const [importing, setImporting] = useState(false);
  const [errorMsg, setErrorMsg] = useState('');
  const [parsedMeta, setParsedMeta] = useState<Omit<ParsedFileResult, 'items'> | null>(null);
  const [items, setItems] = useState<ParsedImportedItem[]>([]);
  const [reverseArabic, setReverseArabic] = useState(false);
  const [detectedColumns, setDetectedColumns] = useState<DetectedTableColumn[]>([]);
  const [columnOverride, setColumnOverride] = useState<ColumnMappingOverride>({
    nameCol: null,
    qtyCol: null,
    priceCol: null,
  });
  const [ignoredLinesCount, setIgnoredLinesCount] = useState(0);
  const [defaultMarkup, setDefaultMarkup] = useState<number>(0);
  const [bulkWarehouse, setBulkWarehouse] = useState<WarehouseCode>(defaultWarehouse);
  const [expandedRowId, setExpandedRowId] = useState<string | null>(null);
  const [showRawLines, setShowRawLines] = useState(false);
  const [importSuccessText, setImportSuccessText] = useState('');

  const isPurchaseInvoice =
    mode === 'invoice' &&
    ((detectedInvoiceHeader?.invoiceType || invoiceType) === 'purchase' ||
      (detectedInvoiceHeader?.invoiceType || invoiceType) === 'purchase_return');

  const convertSmartItemsToParsedRows = (
    smartItems: SmartDetectedProductItem[]
  ): ParsedImportedItem[] => {
    const normalizeCat = (rawCat: string, fallback?: ProductCategory): ProductCategory => {
      const c = (rawCat || '').toLowerCase();
      if (c === 'smartphone' || c === 'smartphones') return 'smartphone';
      if (c === 'accessory' || c === 'accessories') return 'accessory';
      if (c === 'spare_part' || c === 'spare_parts') return 'spare_part';
      if (c === 'electronics') return 'electronics';
      return fallback || 'electronics';
    };
    const markupFactor = 1 + Math.max(0, defaultMarkup) / 100;

    return smartItems.map((si, idx) => {
      const cleanName = toUpperEnglishProductName((si.name || '').trim());
      const normName = normalizeProductMatchKey(cleanName);
      const cleanBarcode = (si.barcode || '').trim();
      const cleanSku = (si.sku || '').trim();

      let matchedProd: Product | undefined;
      let matchConfidence: 'none' | 'exact' | 'similar' = 'none';

      if (cleanBarcode) {
        matchedProd = products.find(
          (p) => p.barcode && p.barcode.trim().toLowerCase() === cleanBarcode.toLowerCase()
        );
        if (matchedProd) matchConfidence = 'exact';
      }
      if (!matchedProd && cleanSku) {
        matchedProd = products.find(
          (p) => p.sku && p.sku.trim().toLowerCase() === cleanSku.toLowerCase()
        );
        if (matchedProd) matchConfidence = 'exact';
      }
      if (!matchedProd && normName) {
        matchedProd = products.find((p) => normalizeProductMatchKey(p.name) === normName);
        if (matchedProd) matchConfidence = 'exact';
      }
      if (!matchedProd && normName.length >= 4) {
        matchedProd = products.find((p) => {
          const pk = normalizeProductMatchKey(p.name);
          return pk.length >= 4 && (pk.includes(normName) || normName.includes(pk));
        });
        if (matchedProd) matchConfidence = 'similar';
      }

      const rawQtyNum = Number(si.qty);
      const qty = si.imei
        ? 1
        : Number.isFinite(rawQtyNum) && rawQtyNum > 0
        ? Math.max(0.001, Number(rawQtyNum.toFixed(4)))
        : 1;
      const rawUnitPrice = Math.max(0, Number(si.unitPrice) || 0);
      const rawCostPrice = Math.max(0, Number(si.costPrice) || rawUnitPrice);
      const rawRetailPrice = Math.max(
        0,
        Number(si.retailPrice) || Number((rawCostPrice * markupFactor).toFixed(2)) || rawUnitPrice
      );
      const discountAmount = Math.max(0, Number(si.discountAmount) || 0);
      const unitPrice = rawUnitPrice > 0 ? rawUnitPrice : rawCostPrice || rawRetailPrice;
      const lineTotal = Number(Math.max(0, qty * unitPrice - discountAmount).toFixed(2));
      const cat = normalizeCat(si.category, matchedProd?.category);

      return {
        rowId: `ai_${Date.now()}_${idx}`,
        selected: true,
        sourceLine: `${cleanName} | كمية: ${qty} | سعر: ${unitPrice}`,
        pageNumber: 1,
        name: cleanName,
        sku: matchedProd?.sku || cleanSku,
        barcode: matchedProd?.barcode || cleanBarcode,
        qty,
        unitPrice,
        costPrice: rawCostPrice > 0 ? rawCostPrice : matchedProd?.costPrice || unitPrice,
        retailPrice: rawRetailPrice > 0 ? rawRetailPrice : matchedProd?.retailPrice || unitPrice,
        semiWholesalePrice: matchedProd?.semiWholesalePrice || rawRetailPrice || unitPrice,
        wholesalePrice: matchedProd?.wholesalePrice || rawRetailPrice || unitPrice,
        discountPercent: 0,
        discountAmount,
        lineTotal,
        category: cat,
        brand: si.brand || matchedProd?.brand || '',
        unit: si.unit || matchedProd?.unit || 'قطعة',
        warehouse:
          mode === 'invoice'
            ? 'main'
            : matchedProd?.warehouse === 'mohsen'
            ? 'mohsen'
            : bulkWarehouse,
        imei: si.imei || '',
        requiresImei: Boolean(si.imei) || Boolean(matchedProd?.requiresImei),
        minStock: matchedProd?.minStock ?? 2,
        warrantyMonths: matchedProd?.warrantyMonths ?? 0,
        notes: si.notes || '',
        matchedProductId: matchedProd?.id || '',
        matchedProductName: matchedProd?.name || '',
        matchConfidence,
        actionMode: matchedProd ? 'match_existing' : 'create_new',
        updateCatalogPrices: true,
      };
    });
  };

  const handleSmartAiAnalyze = async (fileToAnalyze?: File | null, rawTextHint?: string) => {
    const targetFile = fileToAnalyze || selectedFile;
    const rawLinesText =
      rawTextHint ??
      (parsedMeta?.rawLines?.length
        ? parsedMeta.rawLines.map((l) => l.text).join('\n')
        : '');

    if (!targetFile && !rawLinesText.trim()) {
      setErrorMsg('يرجى اختيار ورفع ملف PDF أولاً لتشغيل التحليل الذكي.');
      return;
    }

    setErrorMsg('');
    setImportSuccessText('');
    setSmartAnalyzing(true);
    try {
      const aiRes = await analyzePdfProductsAndInvoicesSmart({
        file: targetFile,
        pastedText: rawLinesText,
        mode,
        defaultCurrency: currency,
        existingProducts: products,
      });

      const mappedRows = convertSmartItemsToParsedRows(aiRes.items);
      if (mappedRows.length > 0) {
        setItems(mappedRows);
      }
      setAiDetectedSummary(aiRes.detectedSummary);
      if (aiRes.invoiceHeader) {
        setDetectedInvoiceHeader(aiRes.invoiceHeader);
      }
      if (!parsedMeta && targetFile) {
        setParsedMeta({
          fileName: targetFile.name,
          fileType: 'pdf',
          pageCount: 1,
          rawLines: rawLinesText
            ? rawLinesText.split('\n').map((t) => ({ page: 1, text: t, cells: [t] }))
            : [],
          detectedReverseArabic: false,
          detectedColumns: [],
          activeMapping: { nameCol: null, qtyCol: null, priceCol: null },
          ignoredLinesCount: 0,
        });
      }
      if (mappedRows.length === 0) {
        setErrorMsg(
          'لم يتمكن التحليل الذكي من استخراج أصناف واضحة من الملف. يمكنك إضافة أو تعديل السطور يدوياً أدناه.'
        );
      }
    } catch (err) {
      setErrorMsg(
        formatFriendlyPdfFetchError(
          err instanceof Error ? err.message : 'تعذر إجراء التحليل الذكي لملف PDF.'
        )
      );
    } finally {
      setSmartAnalyzing(false);
    }
  };

  const handleFileSelected = async (file: File | undefined) => {
    if (!file) return;
    setSelectedFile(file);
    setErrorMsg('');
    setImportSuccessText('');
    setAiDetectedSummary('');
    setParsing(true);
    try {
      const result = await parseProductFile(file, products, {
        defaultWarehouse: bulkWarehouse,
        defaultMarkupPercent: defaultMarkup,
      });
      setParsedMeta({
        fileName: result.fileName,
        fileType: result.fileType,
        pageCount: result.pageCount,
        rawLines: result.rawLines,
        detectedReverseArabic: result.detectedReverseArabic,
        detectedColumns: result.detectedColumns,
        activeMapping: result.activeMapping,
        ignoredLinesCount: result.ignoredLinesCount,
      });
      setReverseArabic(result.detectedReverseArabic);
      setDetectedColumns(result.detectedColumns);
      setColumnOverride(result.activeMapping);
      setIgnoredLinesCount(result.ignoredLinesCount);
      setItems(result.items);
      if (result.items.length === 0) {
        if (result.fileType === 'pdf' || file.name.toLowerCase().endsWith('.pdf')) {
          // Automatically run Google Gemini Smart AI analysis when local regex finds 0 items!
          const rawText = result.rawLines.map((l) => l.text).join('\n');
          await handleSmartAiAnalyze(file, rawText);
        } else {
          setShowRawLines(true);
          setErrorMsg(
            'تمت قراءة الملف لكن لم يتم رصد صفوف جدول أصناف تلقائياً — جرّب زر التحليل الذكي AI أو ضبط أعمدة الجدول أدناه.'
          );
        }
      }
    } catch (err) {
      const lowerName = (file.name || '').toLowerCase();
      if (lowerName.endsWith('.pdf') || file.type === 'application/pdf') {
        await handleSmartAiAnalyze(file, '');
      } else {
        setErrorMsg(
          err instanceof Error
            ? `تعذر قراءة الملف: ${err.message}`
            : 'تعذر قراءة الملف. تأكد أنه ملف PDF أو Excel/CSV صالح.'
        );
      }
    } finally {
      setParsing(false);
      if (fileInputRef.current) fileInputRef.current.value = '';
    }
  };

  const reparseWithOptions = (
    nextReverse: boolean,
    nextOverride: ColumnMappingOverride | null
  ) => {
    if (!parsedMeta) return;
    const detailed = parseStructuredLinesDetailed(parsedMeta.rawLines, products, {
      reverseArabic: nextReverse,
      defaultWarehouse: bulkWarehouse,
      defaultMarkupPercent: defaultMarkup,
      columnOverride: nextOverride,
    });
    setDetectedColumns(detailed.detectedColumns);
    setColumnOverride(detailed.activeMapping);
    setIgnoredLinesCount(detailed.ignoredLinesCount);
    setItems(detailed.items);
  };

  const handleToggleReverseArabic = (nextVal: boolean) => {
    setReverseArabic(nextVal);
    reparseWithOptions(nextVal, null);
  };

  const handleColumnMappingChange = (
    field: keyof ColumnMappingOverride,
    rawValue: string
  ) => {
    const parsedVal = rawValue === '' ? null : Number(rawValue);
    const nextOverride: ColumnMappingOverride = {
      ...columnOverride,
      [field]: Number.isFinite(parsedVal) ? parsedVal : null,
    };
    setColumnOverride(nextOverride);
    reparseWithOptions(reverseArabic, nextOverride);
  };

  const updateRow = (rowId: string, patch: Partial<ParsedImportedItem>) => {
    setItems((prev) =>
      prev.map((row) => {
        if (row.rowId !== rowId) return row;
        const next = { ...row, ...patch };
        // Recompute lineTotal accurately whenever qty, unitPrice, or discount changes
        const gross = Math.max(0, Number(next.qty) || 0) * Math.max(0, Number(next.unitPrice) || 0);
        const discFromPct =
          next.discountPercent > 0 ? Number(((gross * next.discountPercent) / 100).toFixed(2)) : 0;
        const effectiveDisc =
          patch.discountPercent !== undefined
            ? discFromPct
            : patch.discountAmount !== undefined
            ? Math.max(0, Number(patch.discountAmount) || 0)
            : next.discountAmount;
        next.discountAmount = Number(effectiveDisc.toFixed(2));
        next.lineTotal = Number(Math.max(0, gross - next.discountAmount).toFixed(2));
        return next;
      })
    );
  };

  const handleBindExistingProduct = (rowId: string, productId: string) => {
    const prod = products.find((p) => p.id === productId);
    if (!prod) {
      updateRow(rowId, {
        matchedProductId: '',
        matchedProductName: '',
        matchConfidence: 'none',
        actionMode: 'create_new',
      });
      return;
    }
    updateRow(rowId, {
      matchedProductId: prod.id,
      matchedProductName: prod.name,
      matchConfidence: 'exact',
      actionMode: 'match_existing',
      sku: prod.sku,
      barcode: prod.barcode || '',
      category: prod.category,
      brand: prod.brand || '',
      warehouse: mode === 'invoice' ? 'main' : prod.warehouse,
      unit: prod.unit || 'قطعة',
      costPrice: prod.costPrice,
      retailPrice: prod.retailPrice,
      semiWholesalePrice: prod.semiWholesalePrice ?? prod.retailPrice,
      wholesalePrice: prod.wholesalePrice ?? prod.retailPrice,
      unitPrice:
        mode === 'invoice'
          ? isPurchaseInvoice
            ? items.find((i) => i.rowId === rowId)?.unitPrice || prod.costPrice
            : items.find((i) => i.rowId === rowId)?.unitPrice || prod.retailPrice
          : prod.retailPrice,
    });
  };

  const handleAddFromRawLine = (rawText: string, page: number) => {
    const newRow: ParsedImportedItem = {
      rowId: `raw_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
      selected: true,
      sourceLine: rawText,
      pageNumber: page,
      name: rawText.slice(0, 160),
      sku: '',
      barcode: '',
      qty: 1,
      unitPrice: 0,
      costPrice: 0,
      retailPrice: 0,
      semiWholesalePrice: 0,
      wholesalePrice: 0,
      discountPercent: 0,
      discountAmount: 0,
      lineTotal: 0,
      category: 'electronics',
      brand: '',
      unit: 'قطعة',
      warehouse: mode === 'invoice' ? 'main' : bulkWarehouse,
      imei: '',
      requiresImei: false,
      minStock: 2,
      warrantyMonths: 0,
      notes: '',
      matchedProductId: '',
      matchedProductName: '',
      matchConfidence: 'none',
      actionMode: 'create_new',
      updateCatalogPrices: false,
    };
    setItems((prev) => [newRow, ...prev]);
    setExpandedRowId(newRow.rowId);
  };

  const handleAddBlankRow = () => {
    handleAddFromRawLine('صنف جديد مستورد', 1);
  };

  const applyBulkMarkup = () => {
    const factor = 1 + Math.max(0, defaultMarkup) / 100;
    setItems((prev) =>
      prev.map((row) => {
        if (!row.selected) return row;
        const baseCost = row.costPrice > 0 ? row.costPrice : row.unitPrice;
        const nextRetail = Number((baseCost * factor).toFixed(2));
        return {
          ...row,
          costPrice: baseCost,
          retailPrice: nextRetail,
          semiWholesalePrice: Number((baseCost + (nextRetail - baseCost) * 0.65).toFixed(2)),
          wholesalePrice: Number((baseCost + (nextRetail - baseCost) * 0.4).toFixed(2)),
          warehouse: mode === 'invoice' ? 'main' : bulkWarehouse,
        };
      })
    );
  };

  const selectedItems = useMemo(() => items.filter((i) => i.selected && i.name.trim()), [items]);
  const allSelected = items.length > 0 && items.every((i) => i.selected);

  const summary = useMemo(() => {
    const totalQty = selectedItems.reduce((s, i) => s + (Number(i.qty) || 0), 0);
    const totalVal = selectedItems.reduce((s, i) => s + (Number(i.lineTotal) || 0), 0);
    const newCount = selectedItems.filter((i) => i.actionMode === 'create_new' || !i.matchedProductId).length;
    const matchedCount = selectedItems.length - newCount;
    return {
      totalQty: Number(totalQty.toFixed(2)),
      totalVal: Number(totalVal.toFixed(2)),
      newCount,
      matchedCount,
    };
  }, [selectedItems]);

  const handleConfirmImport = async () => {
    if (selectedItems.length === 0) {
      setErrorMsg('يرجى تحديد صنف واحد على الأقل للاستيراد.');
      return;
    }
    setErrorMsg('');
    setImporting(true);
    try {
      const invoicePayload: InvoiceImportedLinePayload[] = [];
      let createdCount = 0;
      let updatedCount = 0;
      let failedCount = 0;
      const failedNames: string[] = [];

      const effectiveImportCurrency: CurrencyCode =
        mode === 'invoice' && detectedInvoiceHeader?.currency
          ? detectedInvoiceHeader.currency
          : currency;
      const fxToBase =
        effectiveImportCurrency === baseCurrency
          ? 1
          : effectiveImportCurrency === currency && Number(exchangeRate) > 0
          ? Number(exchangeRate)
          : Number(exchangeRatesByCurrency?.[effectiveImportCurrency]) > 0
          ? Number(exchangeRatesByCurrency?.[effectiveImportCurrency])
          : 1;

      for (const row of selectedItems) {
        const cleanName = row.name.trim().slice(0, 160);
        const effQty = Math.max(1, Number(row.qty) || 1);
        const effUnitPrice = Math.max(0, Number(row.unitPrice) || 0);
        const netUnitPriceInInv =
          row.discountAmount > 0
            ? Number((Math.max(0, effUnitPrice * effQty - row.discountAmount) / effQty).toFixed(2))
            : effUnitPrice;
        const effCostRaw = Math.max(
          0,
          Number(isPurchaseInvoice && netUnitPriceInInv > 0 ? netUnitPriceInInv : row.costPrice || netUnitPriceInInv) || 0
        );
        const effCost =
          mode === 'inventory'
            ? effCostRaw
            : convertToBase(effCostRaw, fxToBase);
        const effRetailRaw = Math.max(
          0,
          Number(
            !isPurchaseInvoice && mode === 'invoice' && netUnitPriceInInv > 0
              ? netUnitPriceInInv
              : row.retailPrice || effCostRaw
          ) || 0
        );
        const effRetail =
          mode === 'inventory'
            ? effRetailRaw
            : convertToBase(effRetailRaw, fxToBase);
        const effSemiWholesale =
          mode === 'inventory'
            ? Math.max(0, Number(row.semiWholesalePrice) || effRetail)
            : convertToBase(Math.max(0, Number(row.semiWholesalePrice) || effRetailRaw), fxToBase);
        const effWholesale =
          mode === 'inventory'
            ? Math.max(0, Number(row.wholesalePrice) || effRetail)
            : convertToBase(Math.max(0, Number(row.wholesalePrice) || effRetailRaw), fxToBase);

        let targetProductId = row.actionMode === 'match_existing' ? row.matchedProductId : '';
        let targetSku = row.sku.trim();
        let createdNew = false;

        if (!targetProductId) {
          // Create new product in Firestore catalog (all catalog prices are stored in baseCurrency)
          const created = await onCreateProduct({
            name: toUpperEnglishProductName(cleanName),
            sku: targetSku || `PDF-${Date.now().toString().slice(-5)}-${Math.floor(Math.random() * 90 + 10)}`,
            barcode: row.barcode.trim(),
            category: row.category,
            brand: row.brand.trim(),
            warehouse: row.warehouse,
            unit: row.unit.trim() || 'قطعة',
            requiresImei: row.requiresImei,
            costPrice: effCost,
            retailPrice: effRetail,
            semiWholesalePrice: effSemiWholesale,
            wholesalePrice: effWholesale,
            stockQty: mode === 'inventory' ? Math.max(0, Number(row.qty) || 0) : 0,
            minStock: Math.max(0, Number(row.minStock) || 2),
            warrantyMonths: Math.max(0, Number(row.warrantyMonths) || 0),
          });
          if (created) {
            targetProductId = created.id;
            targetSku = created.sku;
            createdNew = true;
            createdCount += 1;
          } else {
            failedCount += 1;
            if (failedNames.length < 3) failedNames.push(cleanName);
          }
        } else if (onUpdateProduct && (mode === 'inventory' || row.updateCatalogPrices)) {
          const existing = products.find((p) => p.id === targetProductId);
          if (existing) {
            const importedQty = Math.max(0, Number(row.qty) || 0);
            const nextStockQty =
              mode === 'inventory'
                ? openingStockMode === 'replace_opening'
                  ? importedQty
                  : existing.stockQty + importedQty
                : existing.stockQty;

            const nextCostPrice =
              mode === 'inventory'
                ? openingStockMode === 'replace_opening'
                  ? effCost > 0
                    ? effCost
                    : existing.costPrice
                  : effCost > 0 && importedQty > 0
                  ? computeWeightedAverageCost(
                      existing.stockQty,
                      existing.costPrice,
                      importedQty,
                      importedQty * effCost
                    )
                  : existing.costPrice
                : isPurchaseInvoice
                ? existing.costPrice
                : effCost > 0
                ? effCost
                : existing.costPrice;

            await onUpdateProduct(targetProductId, {
              costPrice: nextCostPrice,
              retailPrice: effRetail > 0 ? effRetail : existing.retailPrice,
              semiWholesalePrice:
                row.semiWholesalePrice > 0 ? effSemiWholesale : existing.semiWholesalePrice,
              wholesalePrice:
                row.wholesalePrice > 0 ? effWholesale : existing.wholesalePrice,
              ...(mode === 'inventory' ? { stockQty: nextStockQty } : {}),
            });
            updatedCount += 1;
          }
        }

        if (mode === 'invoice' && targetProductId) {
          const existingProd = products.find((p) => p.id === targetProductId);
          const resolvedBaseCost =
            isPurchaseInvoice && existingProd
              ? existingProd.costPrice
              : existingProd && existingProd.costPrice > 0
              ? existingProd.costPrice
              : effCost;

          invoicePayload.push({
            productId: targetProductId,
            name: cleanName,
            sku: targetSku,
            qty: effQty,
            unitPrice: netUnitPriceInInv,
            costPrice: resolvedBaseCost,
            imei: String(row.imei || '').trim() || undefined,
            discountPercent: row.discountPercent,
            discountAmount: row.discountAmount,
            notes: String(row.notes || '').trim() || undefined,
            unit: String(row.unit || '').trim() || 'قطعة',
            createdNewProduct: createdNew,
          });
        }
      }

      if (mode === 'invoice' && onConfirmInvoiceItems) {
        if (invoicePayload.length === 0 && failedCount > 0) {
          setErrorMsg(
            `تعذر إنشاء ${failedCount} صنف في قاعدة البيانات المحلية (${failedNames.join('، ')}). يرجى التأكد من تسجيل الدخول والمحاولة مجدداً.`
          );
          return;
        }
        if (failedCount > 0) {
          setErrorMsg(
            `تم إدراج ${invoicePayload.length} صنف وتعذر إنشاء ${failedCount} صنف (${failedNames.join('، ')}).`
          );
        }
        onConfirmInvoiceItems(invoicePayload, detectedInvoiceHeader);
        if (failedCount === 0) onClose();
      } else {
        if (createdCount === 0 && updatedCount === 0 && failedCount > 0) {
          setErrorMsg(
            `تعذر حفظ ${failedCount} صنف جديد (${failedNames.join('، ')}) — تأكد من تسجيل الدخول وحاول مرة أخرى.`
          );
          return;
        }
        if (failedCount > 0) {
          setErrorMsg(
            `تعذر حفظ ${failedCount} صنف (${failedNames.join('، ')}) بينما تم استيراد ${createdCount + updatedCount} صنف.`
          );
        }
        setImportSuccessText(
          `تم الاستيراد بنجاح: إضافة ${createdCount} صنف افتتاحي جديد${updatedCount > 0 ? ` وتحديث رصيد ${updatedCount} صنف موجود` : ''}${failedCount > 0 ? ` (فشل ${failedCount} صنف)` : ''}.`
        );
        if (failedCount === 0) {
          setTimeout(() => {
            onClose();
          }, 1200);
        }
      }
    } catch (err) {
      setErrorMsg(
        err instanceof Error ? err.message : 'حدث خطأ أثناء حفظ الأصناف المستوردة.'
      );
    } finally {
      setImporting(false);
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 bg-slate-900/60 flex items-center justify-center p-2 sm:p-4 overflow-y-auto"
      dir="rtl"
    >
      <div className="bg-white border border-slate-200 rounded-xl w-full max-w-6xl max-h-[94dvh] flex flex-col overflow-hidden shadow-2xl">
        {/* Header */}
        <div className="px-5 py-4 border-b border-slate-200 bg-slate-50 flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-3">
            <div className="w-10 h-10 rounded-xl bg-sky-100 border border-sky-200 flex items-center justify-center shrink-0">
              <Sparkles className="w-5 h-5 text-sky-700" />
            </div>
            <div>
              <h2 className="font-display text-base font-bold text-slate-900">
                {mode === 'inventory'
                  ? 'إضافة الأصناف الافتتاحية وتحديث المخزون من ملف PDF / Excel (مع تحليل ذكي AI)'
                  : `استيراد الفاتورة والأصناف من ملف PDF / Excel (مع تحليل ذكي AI) إلى ${
                      isPurchaseInvoice ? 'فاتورة الشراء' : 'فاتورة البيع'
                    }`}
              </h2>
              <p className="text-[11px] text-slate-500 mt-0.5">
                يدعم التحليل الذكي عبر Google Gemini لقراءة قوائم الجرد والأصناف الافتتاحية والفواتير النصية والمصورة (Scan) واستخراج الأصناف والأسعار وبيانات الفاتورة تلقائياً
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="p-1.5 text-slate-500 hover:text-slate-900 rounded-lg hover:bg-slate-200/70"
            aria-label="إغلاق"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {/* Upload & Precision Controls Bar */}
        <div className="px-5 py-3.5 border-b border-slate-200 bg-white space-y-3 text-xs">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="flex flex-wrap items-center gap-2">
              <input
                ref={fileInputRef}
                type="file"
                accept=".pdf,.xlsx,.xls,.csv,.txt,application/pdf"
                onChange={(e) => void handleFileSelected(e.target.files?.[0])}
                className="hidden"
              />
              <button
                type="button"
                disabled={parsing || smartAnalyzing}
                onClick={() => fileInputRef.current?.click()}
                className="px-4 py-2 text-xs font-semibold bg-sky-700 text-white rounded-lg hover:bg-sky-800 disabled:opacity-50 inline-flex items-center gap-2 whitespace-nowrap"
              >
                {parsing ? (
                  <RefreshCw className="w-4 h-4 animate-spin" />
                ) : (
                  <FileText className="w-4 h-4" />
                )}
                <span>
                  {parsing
                    ? 'جارٍ قراءة وتحليل الملف...'
                    : parsedMeta
                    ? 'اختيار ملف PDF / Excel آخر'
                    : 'رفع وقراءة ملف PDF / Excel / CSV'}
                </span>
              </button>

              <button
                type="button"
                disabled={smartAnalyzing || parsing || (!selectedFile && !parsedMeta)}
                onClick={() => void handleSmartAiAnalyze()}
                className="px-4 py-2 text-xs font-bold bg-amber-600 hover:bg-amber-700 text-white rounded-lg disabled:opacity-50 inline-flex items-center gap-1.5 whitespace-nowrap shadow-xs"
              >
                {smartAnalyzing ? (
                  <>
                    <RefreshCw className="w-4 h-4 animate-spin" />
                    <span>جارٍ التحليل الذكي عبر Google Gemini...</span>
                  </>
                ) : (
                  <>
                    <Sparkles className="w-4 h-4" />
                    <span>
                      {mode === 'inventory'
                        ? 'تحليل ذكي للأصناف الافتتاحية (Google Gemini AI)'
                        : 'تحليل ذكي للفاتورة والأصناف (Google Gemini AI)'}
                    </span>
                  </>
                )}
              </button>

              <button
                type="button"
                onClick={handleAddBlankRow}
                className="px-3 py-2 text-xs font-medium bg-white border border-slate-300 text-slate-700 rounded-lg hover:bg-slate-50 inline-flex items-center gap-1.5 whitespace-nowrap"
              >
                <Plus className="w-3.5 h-3.5" />
                <span>إضافة سطر يدوي</span>
              </button>

              {parsedMeta && (
                <div className="px-3 py-1.5 bg-slate-100 border border-slate-200 rounded-lg text-[11px] text-slate-700 inline-flex items-center gap-2">
                  <FileSpreadsheet className="w-3.5 h-3.5 text-sky-700" />
                  <span className="font-semibold truncate max-w-[200px]" dir="ltr">
                    {parsedMeta.fileName}
                  </span>
                  <span className="text-slate-400">·</span>
                  <span>{parsedMeta.pageCount} صفحة</span>
                  <span className="text-slate-400">·</span>
                  <span className="font-bold text-sky-800">{items.length} صنف مستخرج</span>
                </div>
              )}
            </div>

            {/* Bulk Precision Helpers */}
            <div className="flex flex-wrap items-center gap-2">
              {parsedMeta && parsedMeta.fileType === 'pdf' && (
                <label className="px-2.5 py-1.5 bg-amber-50 border border-amber-200 text-amber-900 rounded-lg inline-flex items-center gap-1.5 cursor-pointer text-[11px] font-medium">
                  <input
                    type="checkbox"
                    checked={reverseArabic}
                    onChange={(e) => handleToggleReverseArabic(e.target.checked)}
                    className="w-3.5 h-3.5 accent-amber-700"
                  />
                  <span>إصلاح النص العربي المقلوب (PDF)</span>
                </label>
              )}

              <div className="flex items-center gap-1.5 bg-slate-50 border border-slate-200 rounded-lg px-2 py-1">
                <span className="text-[11px] text-slate-600">هامش البيع %:</span>
                <input
                  type="number"
                  min={0}
                  max={300}
                  value={defaultMarkup}
                  onChange={(e) => setDefaultMarkup(Number(e.target.value) || 0)}
                  className="w-14 px-1.5 py-0.5 font-mono-num text-xs bg-white border border-slate-300 rounded"
                />
                <select
                  value={mode === 'invoice' ? 'main' : bulkWarehouse}
                  disabled={mode === 'invoice'}
                  onChange={(e) => setBulkWarehouse(e.target.value as WarehouseCode)}
                  className="px-1.5 py-0.5 text-[11px] bg-white border border-slate-300 rounded disabled:opacity-75"
                >
                  {Object.entries(WAREHOUSE_LABELS)
                    .filter(([k]) => mode !== 'invoice' || k === 'main')
                    .map(([k, v]) => (
                      <option key={k} value={k}>
                        {v}
                      </option>
                    ))}
                </select>
                <button
                  type="button"
                  onClick={applyBulkMarkup}
                  className="px-2 py-0.5 text-[11px] font-semibold bg-slate-800 text-white rounded hover:bg-slate-900 whitespace-nowrap"
                >
                  تطبيق للمحدد
                </button>
              </div>
            </div>
          </div>

          {/* Opening Stock Mode Selector for Inventory Mode */}
          {mode === 'inventory' && (
            <div className="p-2.5 bg-sky-50/80 border border-sky-200 rounded-lg flex flex-wrap items-center justify-between gap-2 text-[11px]">
              <div className="font-bold text-sky-950 flex items-center gap-1.5">
                <Sparkles className="w-3.5 h-3.5 text-sky-700 shrink-0" />
                <span>طريقة تحديث رصيد الأصناف الافتتاحية للأصناف الموجودة مسبقاً بالمخزون:</span>
              </div>
              <div className="flex flex-wrap items-center gap-1.5">
                <button
                  type="button"
                  onClick={() => setOpeningStockMode('replace_opening')}
                  className={`px-3 py-1 rounded-md font-bold border transition-colors ${
                    openingStockMode === 'replace_opening'
                      ? 'bg-sky-700 text-white border-sky-800'
                      : 'bg-white text-slate-700 border-sky-300 hover:bg-sky-100'
                  }`}
                >
                  1) تحديث كرصيد افتتاحي للصنف (استبدال الكمية بالملف)
                </button>
                <button
                  type="button"
                  onClick={() => setOpeningStockMode('add_to_stock')}
                  className={`px-3 py-1 rounded-md font-bold border transition-colors ${
                    openingStockMode === 'add_to_stock'
                      ? 'bg-emerald-600 text-white border-emerald-700'
                      : 'bg-white text-slate-700 border-sky-300 hover:bg-sky-100'
                  }`}
                >
                  2) إضافة وجمع الكمية فوق المخزون الحالي
                </button>
              </div>
            </div>
          )}

          {/* AI Detection Summary Banner */}
          {aiDetectedSummary && (
            <div className="p-2.5 bg-amber-50 border border-amber-300 rounded-lg flex flex-wrap items-center justify-between gap-2 text-xs text-amber-950">
              <div className="flex items-center gap-1.5 font-bold">
                <Sparkles className="w-4 h-4 text-amber-600 shrink-0" />
                <span>نتيجة التحليل الذكي (Google Gemini AI): {aiDetectedSummary}</span>
              </div>
              <span className="px-2 py-0.5 text-[10px] font-bold bg-white border border-amber-300 rounded-full text-amber-800">
                تحليل ذكي AI
              </span>
            </div>
          )}

          {/* Editable AI-Detected Invoice Header Card (in Invoice Mode) */}
          {mode === 'invoice' && detectedInvoiceHeader && (
            <div className="p-3 bg-indigo-50/70 border border-indigo-200 rounded-lg space-y-2 text-xs">
              <div className="flex items-center justify-between gap-2">
                <div className="font-bold text-indigo-950 flex items-center gap-1.5">
                  <Sparkles className="w-4 h-4 text-indigo-600" />
                  <span>بيانات رأس الفاتورة المستخرجة بالتحليل الذكي (ستُطبق تلقائياً على الفاتورة):</span>
                </div>
                <button
                  type="button"
                  onClick={() => setDetectedInvoiceHeader(null)}
                  className="text-[11px] text-slate-500 hover:text-red-600"
                >
                  تجاهل بيانات الرأس
                </button>
              </div>
              <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-2 text-[11px]">
                <div>
                  <label className="block font-semibold text-slate-600 mb-0.5">نوع الفاتورة</label>
                  <select
                    value={detectedInvoiceHeader.invoiceType}
                    onChange={(e) =>
                      setDetectedInvoiceHeader((prev) =>
                        prev ? { ...prev, invoiceType: e.target.value as InvoiceType } : prev
                      )
                    }
                    className="w-full px-2 py-1 bg-white border border-indigo-300 rounded font-bold"
                  >
                    <option value="purchase">فاتورة مشتريات</option>
                    <option value="sale">فاتورة مبيعات</option>
                    <option value="purchase_return">مرتجع مشتريات</option>
                    <option value="sale_return">مرتجع مبيعات</option>
                  </select>
                </div>
                <div>
                  <label className="block font-semibold text-slate-600 mb-0.5">طريقة الدفع</label>
                  <select
                    value={detectedInvoiceHeader.paymentMethod}
                    onChange={(e) =>
                      setDetectedInvoiceHeader((prev) =>
                        prev ? { ...prev, paymentMethod: e.target.value as PaymentMethod } : prev
                      )
                    }
                    className="w-full px-2 py-1 bg-white border border-indigo-300 rounded font-bold"
                  >
                    <option value="credit">آجل (ذمم)</option>
                    <option value="cash">نقداً</option>
                    <option value="transfer">حوالة</option>
                    <option value="card">شبكة / بنك</option>
                  </select>
                </div>
                <div>
                  <label className="block font-semibold text-slate-600 mb-0.5">اسم العميل / المورد</label>
                  <input
                    type="text"
                    value={detectedInvoiceHeader.partyName}
                    onChange={(e) =>
                      setDetectedInvoiceHeader((prev) =>
                        prev ? { ...prev, partyName: e.target.value } : prev
                      )
                    }
                    placeholder="اسم الطرف"
                    className="w-full px-2 py-1 bg-white border border-indigo-300 rounded font-bold"
                  />
                </div>
                <div>
                  <label className="block font-semibold text-slate-600 mb-0.5">العملة</label>
                  <select
                    value={detectedInvoiceHeader.currency}
                    onChange={(e) =>
                      setDetectedInvoiceHeader((prev) =>
                        prev ? { ...prev, currency: e.target.value as CurrencyCode } : prev
                      )
                    }
                    className="w-full px-2 py-1 bg-white border border-indigo-300 rounded font-bold"
                  >
                    <option value="YER">ريال يمني (YER)</option>
                    <option value="SAR">ريال سعودي (SAR)</option>
                    <option value="USD">دولار أمريكي (USD)</option>
                  </select>
                </div>
                <div>
                  <label className="block font-semibold text-slate-600 mb-0.5">التاريخ</label>
                  <input
                    type="date"
                    value={detectedInvoiceHeader.date}
                    onChange={(e) =>
                      setDetectedInvoiceHeader((prev) =>
                        prev ? { ...prev, date: e.target.value } : prev
                      )
                    }
                    className="w-full px-2 py-1 bg-white border border-indigo-300 rounded font-mono-num"
                  />
                </div>
                <div>
                  <label className="block font-semibold text-slate-600 mb-0.5">خصم الفاتورة</label>
                  <input
                    type="number"
                    min={0}
                    step="any"
                    dir="ltr"
                    value={detectedInvoiceHeader.discount}
                    onChange={(e) =>
                      setDetectedInvoiceHeader((prev) =>
                        prev
                          ? { ...prev, discount: Math.max(0, Number(e.target.value) || 0) }
                          : prev
                      )
                    }
                    className="w-full px-2 py-1 bg-white border border-indigo-300 rounded font-mono-num text-left"
                  />
                </div>
              </div>
            </div>
          )}

          {/* Strict 3-Column Table Mapping Bar (Name / Qty / Price ONLY) */}
          {parsedMeta && (
            <div className="p-2.5 bg-emerald-50/70 border border-emerald-200 rounded-lg flex flex-wrap items-center justify-between gap-2.5">
              <div className="flex flex-wrap items-center gap-2 text-[11px] text-emerald-950 font-semibold">
                <Check className="w-3.5 h-3.5 text-emerald-700 shrink-0" />
                <span>الاستيراد الصافي من الجدول (اسم الصنف + العدد + السعر فقط)</span>
                {ignoredLinesCount > 0 && (
                  <span className="px-2 py-0.5 bg-white border border-emerald-200 text-emerald-800 rounded text-[10px]">
                    تم إلغاء {ignoredLinesCount} سطر/عمود غير صنف تلقائياً
                  </span>
                )}
              </div>

              {detectedColumns.length > 0 && (
                <div className="flex flex-wrap items-center gap-2 text-[11px]">
                  <label className="inline-flex items-center gap-1 text-slate-700">
                    <span className="font-semibold">عمود الصنف:</span>
                    <select
                      value={columnOverride.nameCol === null ? '' : String(columnOverride.nameCol)}
                      onChange={(e) => handleColumnMappingChange('nameCol', e.target.value)}
                      className="px-2 py-1 bg-white border border-emerald-300 rounded text-[11px] font-semibold text-slate-900"
                    >
                      <option value="">-- غير محدد --</option>
                      {detectedColumns.map((col) => (
                        <option key={`name-${col.colIndex}`} value={String(col.colIndex)}>
                          {col.label}
                        </option>
                      ))}
                    </select>
                  </label>

                  <label className="inline-flex items-center gap-1 text-slate-700">
                    <span className="font-semibold">عمود العدد:</span>
                    <select
                      value={columnOverride.qtyCol === null ? '' : String(columnOverride.qtyCol)}
                      onChange={(e) => handleColumnMappingChange('qtyCol', e.target.value)}
                      className="px-2 py-1 bg-white border border-emerald-300 rounded text-[11px] font-semibold text-slate-900"
                    >
                      <option value="">تلقائي (1)</option>
                      {detectedColumns.map((col) => (
                        <option key={`qty-${col.colIndex}`} value={String(col.colIndex)}>
                          {col.label}
                        </option>
                      ))}
                    </select>
                  </label>

                  <label className="inline-flex items-center gap-1 text-slate-700">
                    <span className="font-semibold">عمود السعر:</span>
                    <select
                      value={columnOverride.priceCol === null ? '' : String(columnOverride.priceCol)}
                      onChange={(e) => handleColumnMappingChange('priceCol', e.target.value)}
                      className="px-2 py-1 bg-white border border-emerald-300 rounded text-[11px] font-semibold text-slate-900"
                    >
                      <option value="">-- غير محدد --</option>
                      {detectedColumns.map((col) => (
                        <option key={`price-${col.colIndex}`} value={String(col.colIndex)}>
                          {col.label}
                        </option>
                      ))}
                    </select>
                  </label>
                </div>
              )}
            </div>
          )}

          {errorMsg && (
            <div className="p-2.5 bg-amber-50 border border-amber-200 text-amber-900 rounded-lg flex items-center gap-2 text-xs">
              <AlertCircle className="w-4 h-4 shrink-0 text-amber-700" />
              <span>{errorMsg}</span>
            </div>
          )}

          {importSuccessText && (
            <div className="p-2.5 bg-emerald-50 border border-emerald-200 text-emerald-900 rounded-lg flex items-center gap-2 text-xs font-semibold">
              <Check className="w-4 h-4 shrink-0 text-emerald-700" />
              <span>{importSuccessText}</span>
            </div>
          )}
        </div>

        {/* Body */}
        <div className="flex-1 overflow-y-auto p-4 sm:p-5 space-y-4 bg-slate-50/60">
          {items.length === 0 && !parsedMeta ? (
            <div
              onClick={() => fileInputRef.current?.click()}
              className="border-2 border-dashed border-slate-300 hover:border-sky-500 bg-white rounded-xl p-10 text-center cursor-pointer transition-colors space-y-3"
            >
              <div className="w-14 h-14 mx-auto rounded-2xl bg-sky-50 border border-sky-200 flex items-center justify-center">
                <FileUp className="w-7 h-7 text-sky-700" />
              </div>
              <div className="font-display text-base font-bold text-slate-900">
                اضغط هنا لاختيار ملف PDF أو Excel أو CSV لقراءة الأصناف تلقائياً
              </div>
              <p className="text-xs text-slate-500 max-w-xl mx-auto leading-relaxed">
                يقرأ النظام جدول الأصناف في ملفات <strong>PDF</strong> و<strong>Excel (.xlsx / .xls)</strong> و<strong>CSV</strong> بدقة متناهية بحيث يضع{' '}
                <strong>اسم الصنف</strong> في مكانه و<strong>العدد</strong> في مكانه و<strong>السعر</strong> في مكانه، ويلغي تلقائياً أي ترويسات أو إجماليات أو أعمدة أو نصوص أخرى خارج الجدول.
              </p>
            </div>
          ) : (
            <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
              {/* Table Top Strip */}
              <div className="px-4 py-2.5 bg-slate-100/80 border-b border-slate-200 flex flex-wrap items-center justify-between gap-2 text-xs">
                <div className="flex items-center gap-3">
                  <button
                    type="button"
                    onClick={() =>
                      setItems((prev) => prev.map((r) => ({ ...r, selected: !allSelected })))
                    }
                    className="inline-flex items-center gap-1.5 font-semibold text-slate-800 hover:text-sky-700"
                  >
                    {allSelected ? (
                      <CheckSquare className="w-4 h-4 text-sky-700" />
                    ) : (
                      <Square className="w-4 h-4 text-slate-400" />
                    )}
                    <span>تحديد الكل ({selectedItems.length} / {items.length})</span>
                  </button>
                  <span className="text-[11px] text-slate-500">
                    مطابق بالمخزون: <strong className="text-emerald-700">{summary.matchedCount}</strong> · أصناف جديدة:{' '}
                    <strong className="text-sky-700">{summary.newCount}</strong>
                  </span>
                </div>

                {parsedMeta && (
                  <button
                    type="button"
                    onClick={() => setShowRawLines((v) => !v)}
                    className="px-2.5 py-1 text-[11px] font-medium bg-white border border-slate-300 text-slate-700 rounded-md hover:bg-slate-50 inline-flex items-center gap-1"
                  >
                    <Layers className="w-3.5 h-3.5" />
                    <span>
                      {showRawLines
                        ? 'إخفاء السطور الخام للملف'
                        : `عرض السطور الخام المستخرجة (${parsedMeta.rawLines.length})`}
                    </span>
                  </button>
                )}
              </div>

              {/* Editable Extracted Products Table with Per-Item Options */}
              <div className="overflow-x-auto">
                <table className="w-full text-xs">
                  <thead>
                    <tr className="bg-slate-50 border-b border-slate-200 text-slate-600">
                      <th className="py-2.5 px-2 text-center w-9">تحديد</th>
                      <th className="py-2.5 px-2 text-right min-w-[210px]">اسم الصنف</th>
                      <th className="py-2.5 px-2 text-right min-w-[165px]">الربط بالمخزون</th>
                      <th className="py-2.5 px-2 text-center w-20">العدد</th>
                      <th className="py-2.5 px-2 text-left w-28">
                        {mode === 'inventory' ? 'السعر (التكلفة)' : 'السعر'}
                      </th>
                      <th className="py-2.5 px-2 text-left w-28">
                        {mode === 'inventory' ? 'سعر البيع' : 'خصم الصنف'}
                      </th>
                      <th className="py-2.5 px-2 text-left w-28">الإجمالي</th>
                      <th className="py-2.5 px-2 text-center w-28">خيارات</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {items.map((row) => {
                      const isExpanded = expandedRowId === row.rowId;
                      return (
                        <Fragment key={row.rowId}>
                          <tr
                            className={`${
                              row.selected ? 'bg-white' : 'bg-slate-50/70 opacity-60'
                            } hover:bg-sky-50/30`}
                          >
                            <td className="py-2 px-2 text-center">
                              <input
                                type="checkbox"
                                checked={row.selected}
                                onChange={(e) => updateRow(row.rowId, { selected: e.target.checked })}
                                className="w-4 h-4 accent-sky-700"
                              />
                            </td>

                            <td className="py-2 px-2">
                              <input
                                type="text"
                                value={row.name}
                                onChange={(e) =>
                                  updateRow(row.rowId, {
                                    name: toUpperEnglishProductName(e.target.value),
                                  })
                                }
                                className="w-full px-2 py-1.5 text-xs font-semibold text-slate-900 border border-slate-300 rounded-md focus:outline-none focus:ring-2 focus:ring-sky-600"
                              />
                              <div className="flex flex-wrap items-center gap-1.5 mt-1 text-[10px] text-slate-500">
                                <span className="px-1.5 py-0.5 bg-slate-100 rounded">
                                  {CATEGORY_LABELS[row.category]}
                                </span>
                                {row.brand && (
                                  <span className="px-1.5 py-0.5 bg-sky-50 text-sky-800 rounded">
                                    {row.brand}
                                  </span>
                                )}
                                {row.imei && (
                                  <span className="font-mono-num px-1.5 py-0.5 bg-indigo-50 text-indigo-800 rounded" dir="ltr">
                                    IMEI: {row.imei}
                                  </span>
                                )}
                                {row.notes && (
                                  <span className="text-amber-700 truncate max-w-[140px]">
                                    ملاحظة: {row.notes}
                                  </span>
                                )}
                              </div>
                            </td>

                            <td className="py-2 px-2">
                              <select
                                value={
                                  row.actionMode === 'match_existing' ? row.matchedProductId : '__NEW__'
                                }
                                onChange={(e) => {
                                  if (e.target.value === '__NEW__') {
                                    handleBindExistingProduct(row.rowId, '');
                                  } else {
                                    handleBindExistingProduct(row.rowId, e.target.value);
                                  }
                                }}
                                className={`w-full px-2 py-1.5 text-[11px] border rounded-md ${
                                  row.actionMode === 'match_existing' && row.matchedProductId
                                    ? 'bg-emerald-50 border-emerald-300 text-emerald-900 font-semibold'
                                    : 'bg-sky-50 border-sky-300 text-sky-900 font-semibold'
                                }`}
                              >
                                <option value="__NEW__">+ إنشاء كصنف جديد بالمخزون</option>
                                {products.map((p) => (
                                  <option key={p.id} value={p.id}>
                                    ربط بـ: {p.name} ({p.sku})
                                  </option>
                                ))}
                              </select>
                              {row.matchConfidence !== 'none' && row.matchedProductId && (
                                <div className="text-[10px] text-emerald-700 mt-0.5">
                                  {row.matchConfidence === 'exact'
                                    ? 'مطابقة دقيقة تلقائية'
                                    : 'مطابقة متشابهة مقترحة'}
                                </div>
                              )}
                            </td>

                            <td className="py-2 px-2">
                              <input
                                type="number"
                                min={1}
                                step="any"
                                value={row.qty}
                                onChange={(e) =>
                                  updateRow(row.rowId, { qty: Math.max(1, Number(e.target.value) || 1) })
                                }
                                className="w-full px-2 py-1.5 font-mono-num text-center border border-slate-300 rounded-md"
                              />
                            </td>

                            <td className="py-2 px-2">
                              <input
                                type="number"
                                min={0}
                                step="any"
                                value={mode === 'inventory' ? row.costPrice : row.unitPrice}
                                onChange={(e) => {
                                  const val = Math.max(0, Number(e.target.value) || 0);
                                  if (mode === 'inventory') {
                                    updateRow(row.rowId, { costPrice: val, unitPrice: val });
                                  } else {
                                    updateRow(row.rowId, {
                                      unitPrice: val,
                                      ...(isPurchaseInvoice ? { costPrice: val } : {}),
                                    });
                                  }
                                }}
                                className="w-full px-2 py-1.5 font-mono-num text-left border border-slate-300 rounded-md"
                                dir="ltr"
                              />
                            </td>

                            <td className="py-2 px-2">
                              {mode === 'inventory' ? (
                                <input
                                  type="number"
                                  min={0}
                                  step="any"
                                  value={row.retailPrice}
                                  onChange={(e) =>
                                    updateRow(row.rowId, {
                                      retailPrice: Math.max(0, Number(e.target.value) || 0),
                                    })
                                  }
                                  className="w-full px-2 py-1.5 font-mono-num text-left border border-slate-300 rounded-md"
                                  dir="ltr"
                                />
                              ) : (
                                <input
                                  type="number"
                                  min={0}
                                  step="any"
                                  value={row.discountAmount}
                                  onChange={(e) =>
                                    updateRow(row.rowId, {
                                      discountPercent: 0,
                                      discountAmount: Math.max(0, Number(e.target.value) || 0),
                                    })
                                  }
                                  placeholder="0"
                                  className="w-full px-2 py-1.5 font-mono-num text-left border border-slate-300 rounded-md"
                                  dir="ltr"
                                />
                              )}
                            </td>

                            <td className="py-2 px-2 text-left font-mono-num font-bold text-slate-900 whitespace-nowrap" dir="ltr">
                              {formatMoney(row.lineTotal, currency)}
                            </td>

                            <td className="py-2 px-2 text-center">
                              <div className="inline-flex items-center gap-1">
                                <button
                                  type="button"
                                  onClick={() =>
                                    setExpandedRowId(isExpanded ? null : row.rowId)
                                  }
                                  className={`px-2 py-1 text-[11px] font-semibold rounded-md border inline-flex items-center gap-1 transition-colors ${
                                    isExpanded
                                      ? 'bg-sky-700 text-white border-sky-700'
                                      : 'bg-slate-50 text-slate-700 border-slate-300 hover:bg-sky-50 hover:text-sky-800'
                                  }`}
                                  title="خيارات تفصيلية لهذا الصنف"
                                >
                                  <Settings2 className="w-3.5 h-3.5" />
                                  <span>خيارات</span>
                                  {isExpanded ? (
                                    <ChevronUp className="w-3 h-3" />
                                  ) : (
                                    <ChevronDown className="w-3 h-3" />
                                  )}
                                </button>
                                <button
                                  type="button"
                                  onClick={() =>
                                    setItems((prev) => prev.filter((r) => r.rowId !== row.rowId))
                                  }
                                  className="p-1 text-slate-400 hover:text-red-600 rounded"
                                  title="حذف السطر"
                                >
                                  <Trash2 className="w-3.5 h-3.5" />
                                </button>
                              </div>
                            </td>
                          </tr>

                          {/* Expandable Per-Item Detailed Options Panel */}
                          {isExpanded && (
                            <tr key={`${row.rowId}-opts`} className="bg-sky-50/50 border-b border-sky-200">
                              <td colSpan={8} className="p-3.5">
                                <div className="grid grid-cols-2 sm:grid-cols-4 lg:grid-cols-6 gap-2.5 text-[11px]">
                                  <div>
                                    <label className="block font-semibold text-slate-700 mb-1">
                                      التصنيف
                                    </label>
                                    <select
                                      value={row.category}
                                      onChange={(e) =>
                                        updateRow(row.rowId, {
                                          category: e.target.value as ProductCategory,
                                        })
                                      }
                                      className="w-full px-2 py-1.5 bg-white border border-slate-300 rounded-md"
                                    >
                                      {Object.entries(CATEGORY_LABELS).map(([k, v]) => (
                                        <option key={k} value={k}>
                                          {v}
                                        </option>
                                      ))}
                                    </select>
                                  </div>

                                  <div>
                                    <label className="block font-semibold text-slate-700 mb-1">
                                      المستودع
                                    </label>
                                    <select
                                      value={mode === 'invoice' ? 'main' : row.warehouse}
                                      disabled={mode === 'invoice'}
                                      onChange={(e) =>
                                        updateRow(row.rowId, {
                                          warehouse: e.target.value as WarehouseCode,
                                        })
                                      }
                                      className="w-full px-2 py-1.5 bg-white border border-slate-300 rounded-md disabled:opacity-75"
                                    >
                                      {Object.entries(WAREHOUSE_LABELS)
                                        .filter(([k]) => mode !== 'invoice' || k === 'main')
                                        .map(([k, v]) => (
                                          <option key={k} value={k}>
                                            {v}
                                          </option>
                                        ))}
                                    </select>
                                  </div>

                                  <div>
                                    <label className="block font-semibold text-slate-700 mb-1">
                                      الماركة
                                    </label>
                                    <input
                                      type="text"
                                      value={row.brand}
                                      onChange={(e) => updateRow(row.rowId, { brand: e.target.value })}
                                      placeholder="Apple / Samsung..."
                                      className="w-full px-2 py-1.5 bg-white border border-slate-300 rounded-md"
                                    />
                                  </div>

                                  <div>
                                    <label className="block font-semibold text-slate-700 mb-1">
                                      SKU / رمز الصنف
                                    </label>
                                    <input
                                      type="text"
                                      dir="ltr"
                                      value={row.sku}
                                      onChange={(e) => updateRow(row.rowId, { sku: e.target.value })}
                                      placeholder="تلقائي إذا فارغ"
                                      className="w-full px-2 py-1.5 font-mono-num bg-white border border-slate-300 rounded-md"
                                    />
                                  </div>

                                  <div>
                                    <label className="block font-semibold text-slate-700 mb-1">
                                      الباركود
                                    </label>
                                    <input
                                      type="text"
                                      dir="ltr"
                                      value={row.barcode}
                                      onChange={(e) => updateRow(row.rowId, { barcode: e.target.value })}
                                      placeholder="اختياري"
                                      className="w-full px-2 py-1.5 font-mono-num bg-white border border-slate-300 rounded-md"
                                    />
                                  </div>

                                  <div>
                                    <label className="block font-semibold text-slate-700 mb-1">
                                      الوحدة
                                    </label>
                                    <input
                                      type="text"
                                      value={row.unit}
                                      onChange={(e) => updateRow(row.rowId, { unit: e.target.value })}
                                      placeholder="قطعة / حبة / كرتون"
                                      className="w-full px-2 py-1.5 bg-white border border-slate-300 rounded-md"
                                    />
                                  </div>

                                  <div>
                                    <label className="block font-semibold text-slate-700 mb-1">
                                      سعر التكلفة
                                    </label>
                                    <input
                                      type="number"
                                      min={0}
                                      step="any"
                                      dir="ltr"
                                      value={row.costPrice}
                                      onChange={(e) =>
                                        updateRow(row.rowId, {
                                          costPrice: Math.max(0, Number(e.target.value) || 0),
                                        })
                                      }
                                      className="w-full px-2 py-1.5 font-mono-num bg-white border border-slate-300 rounded-md"
                                    />
                                  </div>

                                  <div>
                                    <label className="block font-semibold text-slate-700 mb-1">
                                      سعر التجزئة (قطاعي)
                                    </label>
                                    <input
                                      type="number"
                                      min={0}
                                      step="any"
                                      dir="ltr"
                                      value={row.retailPrice}
                                      onChange={(e) =>
                                        updateRow(row.rowId, {
                                          retailPrice: Math.max(0, Number(e.target.value) || 0),
                                        })
                                      }
                                      className="w-full px-2 py-1.5 font-mono-num bg-white border border-slate-300 rounded-md"
                                    />
                                  </div>

                                  <div>
                                    <label className="block font-semibold text-slate-700 mb-1">
                                      سعر نصف الجملة
                                    </label>
                                    <input
                                      type="number"
                                      min={0}
                                      step="any"
                                      dir="ltr"
                                      value={row.semiWholesalePrice}
                                      onChange={(e) =>
                                        updateRow(row.rowId, {
                                          semiWholesalePrice: Math.max(0, Number(e.target.value) || 0),
                                        })
                                      }
                                      className="w-full px-2 py-1.5 font-mono-num bg-white border border-slate-300 rounded-md"
                                    />
                                  </div>

                                  <div>
                                    <label className="block font-semibold text-slate-700 mb-1">
                                      سعر الجملة
                                    </label>
                                    <input
                                      type="number"
                                      min={0}
                                      step="any"
                                      dir="ltr"
                                      value={row.wholesalePrice}
                                      onChange={(e) =>
                                        updateRow(row.rowId, {
                                          wholesalePrice: Math.max(0, Number(e.target.value) || 0),
                                        })
                                      }
                                      className="w-full px-2 py-1.5 font-mono-num bg-white border border-slate-300 rounded-md"
                                    />
                                  </div>

                                  <div>
                                    <label className="block font-semibold text-slate-700 mb-1">
                                      خصم بالنسبة (%)
                                    </label>
                                    <input
                                      type="number"
                                      min={0}
                                      max={100}
                                      step="any"
                                      dir="ltr"
                                      value={row.discountPercent}
                                      onChange={(e) =>
                                        updateRow(row.rowId, {
                                          discountPercent: Math.min(
                                            100,
                                            Math.max(0, Number(e.target.value) || 0)
                                          ),
                                        })
                                      }
                                      className="w-full px-2 py-1.5 font-mono-num bg-white border border-slate-300 rounded-md"
                                    />
                                  </div>

                                  <div>
                                    <label className="block font-semibold text-slate-700 mb-1">
                                      رقم IMEI / تسلسلي
                                    </label>
                                    <input
                                      type="text"
                                      dir="ltr"
                                      value={row.imei}
                                      onChange={(e) => updateRow(row.rowId, { imei: e.target.value })}
                                      placeholder="15 رقم اختياري"
                                      className="w-full px-2 py-1.5 font-mono-num bg-white border border-slate-300 rounded-md"
                                    />
                                  </div>

                                  <div>
                                    <label className="block font-semibold text-slate-700 mb-1">
                                      الحد الأدنى للمخزون
                                    </label>
                                    <input
                                      type="number"
                                      min={0}
                                      dir="ltr"
                                      value={row.minStock}
                                      onChange={(e) =>
                                        updateRow(row.rowId, {
                                          minStock: Math.max(0, Number(e.target.value) || 0),
                                        })
                                      }
                                      className="w-full px-2 py-1.5 font-mono-num bg-white border border-slate-300 rounded-md"
                                    />
                                  </div>

                                  <div>
                                    <label className="block font-semibold text-slate-700 mb-1">
                                      الضمان (أشهر)
                                    </label>
                                    <input
                                      type="number"
                                      min={0}
                                      dir="ltr"
                                      value={row.warrantyMonths}
                                      onChange={(e) =>
                                        updateRow(row.rowId, {
                                          warrantyMonths: Math.max(0, Number(e.target.value) || 0),
                                        })
                                      }
                                      className="w-full px-2 py-1.5 font-mono-num bg-white border border-slate-300 rounded-md"
                                    />
                                  </div>

                                  <div className="col-span-2">
                                    <label className="block font-semibold text-slate-700 mb-1">
                                      ملاحظة / مواصفات الصنف
                                    </label>
                                    <input
                                      type="text"
                                      value={row.notes}
                                      onChange={(e) => updateRow(row.rowId, { notes: e.target.value })}
                                      placeholder="اللون، السعة، شرط خاص..."
                                      className="w-full px-2 py-1.5 bg-white border border-slate-300 rounded-md"
                                    />
                                  </div>

                                  <div className="col-span-2 flex flex-wrap items-end gap-3 pb-1">
                                    <label className="inline-flex items-center gap-1.5 cursor-pointer text-slate-800 font-medium">
                                      <input
                                        type="checkbox"
                                        checked={row.requiresImei}
                                        onChange={(e) =>
                                          updateRow(row.rowId, { requiresImei: e.target.checked })
                                        }
                                        className="w-3.5 h-3.5 accent-sky-700"
                                      />
                                      <span>يتطلب تتبع IMEI</span>
                                    </label>

                                    {mode === 'invoice' && row.matchedProductId && (
                                      <label className="inline-flex items-center gap-1.5 cursor-pointer text-emerald-900 font-medium">
                                        <input
                                          type="checkbox"
                                          checked={row.updateCatalogPrices}
                                          onChange={(e) =>
                                            updateRow(row.rowId, {
                                              updateCatalogPrices: e.target.checked,
                                            })
                                          }
                                          className="w-3.5 h-3.5 accent-emerald-700"
                                        />
                                        <span>تحديث سعر الصنف في المخزون</span>
                                      </label>
                                    )}
                                  </div>
                                </div>
                                <div className="mt-2 pt-2 border-t border-sky-200/70 text-[10px] text-slate-500 flex items-center justify-between gap-2">
                                  <span className="truncate">
                                    السطر الأصلي من الملف (ص {row.pageNumber}): {row.sourceLine}
                                  </span>
                                </div>
                              </td>
                            </tr>
                          )}
                        </Fragment>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            </div>
          )}

          {/* Raw Extracted Lines Inspector (Guarantees 100% Precision) */}
          {showRawLines && parsedMeta && (
            <div className="bg-white border border-slate-200 rounded-xl p-4 space-y-2.5 text-xs">
              <div className="flex items-center justify-between">
                <h3 className="font-bold text-slate-900 flex items-center gap-1.5">
                  <Sparkles className="w-4 h-4 text-amber-600" />
                  <span>
                    السطور الخام المقروءة من الملف ({parsedMeta.rawLines.length}) — يمكنك إضافة أي سطر كصنف بنقرة واحدة
                  </span>
                </h3>
                <button
                  type="button"
                  onClick={() => setShowRawLines(false)}
                  className="text-[11px] text-slate-500 hover:text-slate-900"
                >
                  إخفاء
                </button>
              </div>
              <div className="max-h-56 overflow-y-auto divide-y divide-slate-100 border border-slate-200 rounded-lg">
                {parsedMeta.rawLines.slice(0, 200).map((rl, idx) => (
                  <div
                    key={idx}
                    className="px-3 py-1.5 flex items-center justify-between gap-2 hover:bg-slate-50"
                  >
                    <div className="min-w-0 flex-1 text-[11px] text-slate-700 truncate">
                      <span className="font-mono-num text-slate-400 ml-2">ص{rl.page}</span>
                      <span>{rl.text}</span>
                    </div>
                    <button
                      type="button"
                      onClick={() => handleAddFromRawLine(rl.text, rl.page)}
                      className="px-2 py-0.5 text-[10px] font-semibold bg-sky-50 text-sky-800 border border-sky-200 rounded hover:bg-sky-100 whitespace-nowrap shrink-0"
                    >
                      + إضافة كصنف
                    </button>
                  </div>
                ))}
              </div>
            </div>
          )}
        </div>

        {/* Footer Summary & Confirm Button */}
        <div className="px-5 py-3.5 border-t border-slate-200 bg-white flex flex-wrap items-center justify-between gap-3">
          <div className="flex flex-wrap items-center gap-4 text-xs">
            <div>
              الأصناف المحددة:{' '}
              <strong className="font-mono-num text-slate-900">{selectedItems.length}</strong>
            </div>
            <div>
              إجمالي الكميات:{' '}
              <strong className="font-mono-num text-slate-900">{summary.totalQty}</strong>
            </div>
            <div>
              إجمالي القيمة:{' '}
              <strong className="font-mono-num text-sky-800" dir="ltr">
                {formatMoney(summary.totalVal, currency)}
              </strong>
            </div>
          </div>

          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={onClose}
              className="px-4 py-2 text-xs font-medium bg-white border border-slate-300 text-slate-700 rounded-lg hover:bg-slate-50"
            >
              إلغاء
            </button>
            <button
              type="button"
              disabled={importing || selectedItems.length === 0}
              onClick={() => void handleConfirmImport()}
              className="px-5 py-2 text-xs font-semibold bg-emerald-600 text-white rounded-lg hover:bg-emerald-700 disabled:opacity-50 inline-flex items-center gap-1.5 whitespace-nowrap"
            >
              <Check className="w-4 h-4" />
              <span>
                {importing
                  ? 'جارٍ التنفيذ...'
                  : mode === 'inventory'
                  ? `حفظ وإضافة (${selectedItems.length}) صنف إلى المخزون`
                  : `إدراج (${selectedItems.length}) صنف في ${
                      isPurchaseInvoice ? 'فاتورة الشراء' : 'فاتورة البيع'
                    }`}
              </span>
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
